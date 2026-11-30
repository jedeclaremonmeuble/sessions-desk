// Hooks d'une session : relevé du transcript (session-hooks.ts), réponse de /api/indicators (IndicatorReader) et
// affichage (hookRows, indicSummary, PURES, extraites d'app.js).
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { IndicatorReader } from '../src/indicators.ts';
import { applyHookLine, hookCommand, hooksView, newHooks, scanHooks } from '../src/session-hooks.ts';
import { pageSource } from './page-source.ts';

const dir = mkdtempSync(join(tmpdir(), 'sd-hooks-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const AT = '2026-11-20T09:00:00.000Z';
const line = (attachment: object, over: object = {}): string => JSON.stringify({ parentUuid: 'x', isSidechain: false, attachment, type: 'attachment', uuid: 'u', timestamp: AT, ...over }) + '\n';
const ok = (event: string, command: string, ms: number, tool = 'Bash'): string => line({ type: 'hook_success', hookName: `${event}:${tool}`, toolUseID: 't', hookEvent: event, content: '', stdout: '{}\r\n', stderr: '', exitCode: 0, command, durationMs: ms });
const failed = (stderr: string): string => line({ type: 'hook_non_blocking_error', hookName: 'Stop', toolUseID: 't', hookEvent: 'Stop', stderr, stdout: '', exitCode: 0 });
const cancelled = (): string => line({ type: 'hook_cancelled', hookName: 'PostToolUse:Bash', toolUseID: 't', hookEvent: 'PostToolUse' });
const context = (): string => line({ type: 'hook_additional_context', content: ['une note'], hookName: 'tool.call', toolUseID: 't', hookEvent: 'PostToolUse' });
const said = (text: string): string => JSON.stringify({ parentUuid: 'x', isSidechain: false, type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } }) + '\n';

describe('commande montrée', () => {
  test('une ligne, sans identifiants ni paramètres d’adresse', () => {
    expect(hookCommand('python3 "${CLAUDE_PLUGIN_ROOT}/hooks/pre.py"')).toBe('python3 "${CLAUDE_PLUGIN_ROOT}/hooks/pre.py"');
    expect(hookCommand('https://alex:secret@example.com/hook?token=abc#x')).toBe('https://example.com/hook');
    expect(hookCommand('a\r\nb\tc')).toBe('a b c');
    expect(hookCommand('x'.repeat(400))).toHaveLength(160);
    for (const v of [null, 12, undefined, {}]) expect(hookCommand(v)).toBe('');
  });
});

describe('relevé du transcript', () => {
  test('par événement et commande : nombre, durée cumulée, plus longue', () => {
    const acc = newHooks(), text = said('bonjour') + ok('PreToolUse', 'python3 pre.py', 300) + ok('PreToolUse', 'python3 pre.py', 500, 'Edit') + ok('PostToolUse', 'python3 post.py', 2000) + context();
    expect(scanHooks(Buffer.from(text), 0, acc)).toBe(Buffer.byteLength(text));
    expect(hooksView(acc)).toEqual({ n: 3, ms: 2800, rowsHidden: 0, cancelled: 0, errors: [], errorsN: 0,
      rows: [{ event: 'PostToolUse', command: 'python3 post.py', n: 1, ms: 2000, maxMs: 2000 }, { event: 'PreToolUse', command: 'python3 pre.py', n: 2, ms: 800, maxMs: 500 }] });
  });
  test('erreurs et interruptions : comptées à part, les dernières erreurs gardées, la plus récente d’abord', () => {
    const acc = newHooks();
    scanHooks(Buffer.from(Array.from({ length: 10 }, (_, i) => failed(`échec ${i}`)).join('') + cancelled() + cancelled()), 0, acc);
    const v = hooksView(acc)!;
    expect(v).toMatchObject({ n: 0, ms: 0, rows: [], cancelled: 2, errorsN: 10 });
    expect(v.errors).toHaveLength(8);
    expect(v.errors[0]).toEqual({ event: 'Stop', command: '', text: 'échec 9', at: Date.parse(AT) });
  });
  test('aucun hook : rien', () => {
    const acc = newHooks();
    scanHooks(Buffer.from(said('bonjour') + context()), 0, acc);
    expect(hooksView(acc)).toBeNull();
  });
  test('ligne coupée par la fin du tampon : relue à la tranche suivante, comptée une fois', () => {
    const text = ok('PreToolUse', 'a', 100) + ok('PreToolUse', 'a', 200) + said('fin');
    const whole = Buffer.from(text);
    for (const cutAt of [40, 150, Buffer.byteLength(ok('PreToolUse', 'a', 100)) + 60]) {
      const acc = newHooks();
      const next = scanHooks(whole.subarray(0, cutAt), 0, acc);
      expect(next).toBeLessThanOrEqual(cutAt);
      scanHooks(whole.subarray(next), next, acc);
      expect(hooksView(acc), `coupe à ${cutAt}`).toMatchObject({ n: 2, ms: 300 });
    }
  });
  test('texte cité dans un message, ligne illisible, sous-agent, durée absurde : ignorés ou bornés', () => {
    const acc = newHooks();
    applyHookLine(said(ok('PreToolUse', 'a', 100)).trim(), acc);
    applyHookLine('{"attachment":{"type":"hook_success"', acc);
    applyHookLine(line({ type: 'hook_success', hookEvent: 'Stop', command: 'a', durationMs: 50 }, { isSidechain: true }).trim(), acc);
    expect(hooksView(acc)).toBeNull();
    applyHookLine(ok('Stop', 'a', -5).trim(), acc);
    applyHookLine(line({ type: 'hook_success', hookName: 'Stop', command: 'a', durationMs: 'x' }).trim(), acc);
    expect(hooksView(acc)).toMatchObject({ n: 2, ms: 0, rows: [{ event: 'Stop', command: 'a', n: 2, ms: 0, maxMs: 0 }] });
  });
  test('au-delà de huit commandes : les plus coûteuses, les autres comptées', () => {
    const acc = newHooks();
    scanHooks(Buffer.from(Array.from({ length: 11 }, (_, i) => ok('PreToolUse', `c${i}`, (i + 1) * 10)).join('')), 0, acc);
    const v = hooksView(acc)!;
    expect(v.rows.map((r) => r.command)).toEqual(['c10', 'c9', 'c8', 'c7', 'c6', 'c5', 'c4', 'c3']);
    expect(v).toMatchObject({ n: 11, rowsHidden: 3 });
  });
});

describe('/api/indicators', () => {
  const SID = '0a1b2c3d-0000-4000-8000-000000000002', file = join(dir, SID + '.jsonl');
  test('absent sans hook ; puis le transcript grandit : seule la suite est relue', async () => {
    writeFileSync(file, said('a'));
    const r = new IndicatorReader();
    expect(await r.read(SID, file)).not.toHaveProperty('hooks');
    appendFileSync(file, ok('PreToolUse', 'a', 100));
    expect((await r.read(SID, file)).hooks).toMatchObject({ n: 1, ms: 100 });
    appendFileSync(file, ok('PreToolUse', 'a', 250) + failed('pas de réponse'));
    expect((await r.read(SID, file)).hooks).toMatchObject({ n: 2, ms: 350, errorsN: 1 });
    expect((await r.read(SID, file)).hooks).toMatchObject({ n: 2, ms: 350, errorsN: 1 });
  });
});

describe('page', () => {
  const js = pageSource().replace(/\r\n/g, '\n');
  const cut = (name: string): string => { const m = new RegExp(`\\nfunction ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js); if (!m) throw new Error(`${name} introuvable dans la page`); return m[0]; };
  const names = ['indicDur', 'agentState', 'hookRows', 'indicSummary'];
  const page = new Function(names.map(cut).join('\n') + `\nreturn { ${names.join(', ')} };`)() as Record<string, (...a: any[]) => any>;
  const NOW = Date.UTC(2026, 10, 20, 9, 0);
  const hooks = (o: object = {}) => ({ n: 1840, ms: 602_000, rowsHidden: 0, cancelled: 0, errors: [], errorsN: 0, rows: [{ event: 'PreToolUse', command: 'python3 pre.py', n: 1840, ms: 602_000, maxMs: 9757 }], ...o });
  const ind = (o: object = {}) => ({ workedMs: 7_200_000, turns: 12, longestMs: 900_000, agents: [], agentsHidden: 0, ...o });

  test('résumé : les hooks seulement quand ils pèsent (10 % du temps de travail) ou sont en erreur', () => {
    expect(page.indicSummary!(ind({ hooks: hooks() }), NOW, true)).toBe('⏱ 2 h 00 de travail · 12 tours (le plus long 15 min)');   // 8 % : rien sur la ligne
    expect(page.indicSummary!(ind({ hooks: hooks({ ms: 900_000 }) }), NOW, true)).toBe('⏱ 2 h 00 de travail · 12 tours (le plus long 15 min) · 🪝 hooks 13 %');
    expect(page.indicSummary!(ind({ hooks: hooks({ ms: 30_000, errorsN: 2 }) }), NOW, true)).toBe('⏱ 2 h 00 de travail · 12 tours (le plus long 15 min) · ⚠ 2 hooks en erreur');
    expect(page.indicSummary!(ind({ workedMs: 0, turns: 0, hooks: hooks({ n: 0, ms: 0, rows: [], errorsN: 1 }) }), NOW, true)).toBe('⚠ 1 hook en erreur');
    expect(page.indicSummary!(ind(), NOW, true)).not.toContain('🪝');
    expect(page.indicSummary!(ind({ hooks: hooks({ n: 0, ms: 0, rows: [], cancelled: 3 }) }), NOW, true)).not.toContain('🪝');
  });
  test('lignes : erreurs d’abord, puis les hooks du plus coûteux au moins coûteux', () => {
    const rows = page.hookRows!(hooks({ errorsN: 3, cancelled: 2, rowsHidden: 4, errors: [{ event: 'Stop', command: 'http://localhost/hook', text: 'pas de réponse', at: null }] }));
    expect(rows.map((r: { text: string }) => r.text)).toEqual([
      '⚠ Stop · http://localhost/hook — en erreur : pas de réponse',
      '… et 2 erreur(s) plus ancienne(s)',
      '🪝 hooks : 10 min 02 au total · 1840 ×',
      '🪝 PreToolUse · python3 pre.py — 1840 × · 10 min 02 · moy. 327 ms · max 9,8 s',
      '… et 4 autre(s) hook(s), moins coûteux',
      '2 hook(s) interrompu(s)']);
    expect(rows.map((r: { bad: boolean }) => r.bad)).toEqual([true, true, false, false, false, false]);
  });
  test('plusieurs hooks : une ligne de total avant eux, avec sa part du temps de travail quand il est connu', () => {
    const two = hooks({ n: 1845, ms: 603_500, rows: [{ event: 'PreToolUse', command: 'python3 pre.py', n: 1840, ms: 602_000, maxMs: 9757 }, { event: 'Stop', command: 'stop', n: 5, ms: 1500, maxMs: 400 }] });
    expect(page.hookRows!(two, 7_200_000).map((r: { text: string }) => r.text)[0]).toBe('🪝 hooks : 10 min 04 au total · 1845 × · 8 % du temps de travail');
    expect(page.hookRows!(two).map((r: { text: string }) => r.text)[0]).toBe('🪝 hooks : 10 min 04 au total · 1845 ×');
    expect(page.hookRows!(two, 7_200_000)).toHaveLength(3);
  });
  test('un seul passage : ni moyenne ni maximum ; pas de relevé : rien', () => {
    expect(page.hookRows!(hooks({ rows: [{ event: 'Stop', command: '', n: 1, ms: 241, maxMs: 241 }] }))[0].text).toBe('🪝 Stop — 1 × · 241 ms');
    expect(page.hookRows!(null)).toEqual([]);
    expect(page.hookRows!(undefined)).toEqual([]);
  });
});
