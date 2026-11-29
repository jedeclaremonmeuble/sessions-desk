// Outils refusés à une session : relevé du transcript (session-denials.ts), réponse de /api/indicators
// (IndicatorReader) et affichage (denialRows, indicSummary, PURES, extraites d'app.js).
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { IndicatorReader } from '../src/indicators.ts';
import { denialOf, denialText, denialWhy, denialsView, newDenials, scanDenials } from '../src/session-denials.ts';
import { pageSource } from './page-source.ts';

const dir = mkdtempSync(join(tmpdir(), 'sd-refus-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const AT = '2026-11-20T09:00:00.000Z', T0 = Date.parse(AT);
const result = (text: string, pd: object, over: object = {}): string => JSON.stringify({ parentUuid: 'x', isSidechain: false, type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: text, is_error: true, tool_use_id: 't' }] },
  uuid: 'u', timestamp: AT, toolUseResult: 'Error: ' + text, toolDenialKind: 'k', permissionDecision: pd, ...over }) + '\n';
const byHook = (): string => result('Permission to use Bash denied by plugin garde: appel refusé.', { decision: 'reject', source: 'config', reasonType: 'hook', reasonCode: 'hook:tool.check' });
const byMode = (): string => result("Permission to use Monitor has been denied because Claude Code is running in don't ask mode. IMPORTANT: You *may* attempt to accomplish this action using other tools.", { decision: 'reject', source: 'config', reasonType: 'mode', reasonCode: 'mode:dontAsk' });
const accepted = (): string => result('ok', { decision: 'accept', source: 'config', reasonType: 'mode' });
const said = (text: string): string => JSON.stringify({ parentUuid: 'x', isSidechain: false, type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } }) + '\n';

describe('d’où vient un refus', () => {
  test('règle, mode, hook, classifieur, contrôle de sécurité, la personne ; le reste : autre', () => {
    expect(denialWhy({ source: 'config', reasonType: 'rule', reasonCode: 'rule:flagSettings' })).toBe('rule');
    expect(denialWhy({ source: 'config', reasonType: 'subcommandResults', reasonCode: 'rule:flagSettings' })).toBe('rule');
    expect(denialWhy({ source: 'config', reasonType: 'mode', reasonCode: 'mode:dontAsk' })).toBe('mode');
    expect(denialWhy({ source: 'hook', reasonType: 'hook', reasonCode: 'hook:PreToolUse' })).toBe('hook');
    expect(denialWhy({ source: 'config', reasonType: 'classifier', reasonCode: 'classifier:auto-mode' })).toBe('classifier');
    expect(denialWhy({ source: 'config', reasonType: 'safetyCheck', reasonCode: 'safetyCheck' })).toBe('safety');
    expect(denialWhy({ source: 'user_temporary', reasonCode: 'x' })).toBe('user');
    expect(denialWhy({ source: 'config', reasonCode: 'bashMiss:too-complex' })).toBe('other');
    expect(denialWhy({})).toBe('other');
  });
});

describe('ligne du transcript', () => {
  test('refus : l’outil, d’où il vient, son code, ce qui a été dit au modèle', () => {
    expect(denialOf(byHook().trim())).toEqual({ at: T0, tool: 'Bash', why: 'hook', code: 'hook:tool.check', text: 'Permission to use Bash denied by plugin garde: appel refusé.' });
    expect(denialOf(byMode().trim())).toMatchObject({ tool: 'Monitor', why: 'mode', text: "Permission to use Monitor has been denied because Claude Code is running in don't ask mode." });
  });
  test('texte : sans préfixe d’erreur ni consigne générale, borné', () => {
    expect(denialText('Error: refusé.  IMPORTANT: You *may* attempt to accomplish this otherwise.')).toBe('refusé.');
    expect(denialText('x'.repeat(900))).toHaveLength(240);
    expect(denialText(null)).toBe('');
  });
  test('pas un refus : accord, texte cité, sous-agent, ligne illisible', () => {
    expect(denialOf(accepted().trim())).toBeNull();
    expect(denialOf(said(byHook()).trim())).toBeNull();
    expect(denialOf(result('Permission to use Bash denied', { decision: 'reject', source: 'hook' }, { isSidechain: true }).trim())).toBeNull();
    expect(denialOf('{"permissionDecision":{"decision":"reject"')).toBeNull();
  });
  test('résultat sans texte lisible : le refus compte quand même', () => {
    expect(denialOf(JSON.stringify({ type: 'user', message: { content: 'x' }, permissionDecision: { decision: 'reject', source: 'config', reasonType: 'safetyCheck', reasonCode: 'safetyCheck' } }))).toEqual({ at: null, tool: '', why: 'safety', code: 'safetyCheck', text: '' });
  });
});

describe('relevé', () => {
  test('tous comptés, par origine, les huit derniers gardés, le plus récent d’abord', () => {
    const acc = newDenials(), text = accepted() + Array.from({ length: 9 }, () => byHook()).join('') + said('x') + byMode();
    expect(scanDenials(Buffer.from(text), 0, acc)).toBe(Buffer.byteLength(text));
    const v = denialsView(acc)!;
    expect(v).toMatchObject({ n: 10, by: [{ why: 'hook', n: 9 }, { why: 'mode', n: 1 }] });
    expect(v.last).toHaveLength(8);
    expect(v.last[0]).toMatchObject({ tool: 'Monitor', why: 'mode' });
  });
  test('aucun refus : rien', () => {
    const acc = newDenials();
    scanDenials(Buffer.from(accepted() + said('bonjour')), 0, acc);
    expect(denialsView(acc)).toBeNull();
  });
  test('ligne coupée par la fin du tampon : relue à la tranche suivante, comptée une fois', () => {
    const whole = Buffer.from(byHook() + byMode() + said('fin'));
    for (const cutAt of [80, 300, Buffer.byteLength(byHook()) + 250]) {
      const acc = newDenials(), next = scanDenials(whole.subarray(0, cutAt), 0, acc);
      expect(next).toBeLessThanOrEqual(cutAt);
      scanDenials(whole.subarray(next), next, acc);
      expect(acc.n, `coupe à ${cutAt}`).toBe(2);
    }
  });
});

describe('/api/indicators', () => {
  const SID = '0a1b2c3d-0000-4000-8000-000000000004', file = join(dir, SID + '.jsonl');
  test('absent sans refus ; puis le transcript grandit', async () => {
    writeFileSync(file, said('a') + accepted());
    const r = new IndicatorReader();
    expect(await r.read(SID, file)).not.toHaveProperty('denials');
    appendFileSync(file, byHook());
    expect((await r.read(SID, file)).denials).toMatchObject({ n: 1, by: [{ why: 'hook', n: 1 }] });
    appendFileSync(file, byMode());
    expect((await r.read(SID, file)).denials).toMatchObject({ n: 2 });
  });
});

describe('page', () => {
  const js = pageSource().replace(/\r\n/g, '\n');
  const cut = (name: string): string => { const m = new RegExp(`\\nfunction ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js); if (!m) throw new Error(`${name} introuvable dans la page`); return m[0]; };
  const names = ['indicDur', 'agentState', 'denialRows', 'indicSummary'];
  const page = new Function(names.map(cut).join('\n') + `\nreturn { ${names.join(', ')} };`)() as Record<string, (...a: any[]) => any>;
  const ind = (o: object = {}) => ({ workedMs: 60_000, turns: 1, longestMs: 60_000, agents: [], agentsHidden: 0, ...o });
  const D = { n: 11, by: [{ why: 'hook', n: 9 }, { why: 'safety', n: 2 }], last: [
    { at: null, tool: 'Bash', why: 'hook', code: 'hook:tool.check', text: 'Permission to use Bash denied by plugin garde: appel refusé.' },
    { at: null, tool: '', why: 'other', code: 'bashMiss:too-complex', text: '' },
    { at: null, tool: 'Monitor', why: 'mode', code: 'mode:dontAsk', text: '' }] };

  test('résumé : le nombre de refus', () => {
    expect(page.indicSummary!(ind({ denials: D }), 0, true)).toBe('⏱ 1 min de travail · 1 tour · ⛔ 11 refus');
    expect(page.indicSummary!(ind(), 0, true)).not.toContain('⛔');
  });
  test('lignes : les origines, puis les derniers refus', () => {
    expect(page.denialRows!(D).map((r: { text: string }) => r.text)).toEqual([
      'refusés par : un hook × 9 · un contrôle de sécurité × 2',
      '⛔ Bash — refusé par un hook (tool.check) : denied by plugin garde: appel refusé.',
      '⛔ outil — refusé par autre chose (bashMiss:too-complex)',
      '⛔ Monitor — refusé par le mode de permission',
      '… et 8 refus plus ancien(s)']);
    expect(page.denialRows!(D)[1].tip).toBe('Permission to use Bash denied by plugin garde: appel refusé.');
  });
  test('une seule origine : pas de ligne de répartition ; pas de relevé : rien', () => {
    expect(page.denialRows!({ n: 1, by: [{ why: 'user', n: 1 }], last: [{ at: null, tool: 'Edit', why: 'user', code: '', text: '' }] }).map((r: { text: string }) => r.text)).toEqual(['⛔ Edit — refusé par toi']);
    expect(page.denialRows!(null)).toEqual([]);
    expect(page.denialRows!({ n: 0, by: [], last: [] })).toEqual([]);
  });
});
