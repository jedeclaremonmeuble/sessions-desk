// Instructions chargées et filiation d'une session : relevé du transcript (session-context.ts), réponse de
// /api/indicators (IndicatorReader, avec la date sur disque) et affichage (contextRows, indicSummary, PURES,
// extraites d'app.js).
import { appendFileSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { IndicatorReader } from '../src/indicators.ts';
import { applyDerivedLine, contextView, newContext, scanContext } from '../src/session-context.ts';
import { pageSource } from './page-source.ts';

const dir = mkdtempSync(join(tmpdir(), 'sd-contexte-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const AT = '2026-11-20T09:00:00.000Z', T0 = Date.parse(AT), LATER = '2026-11-20T11:00:00.000Z';
const SELF = '0a1b2c3d-0000-4000-8000-00000000000a', OTHER = '0a1b2c3d-0000-4000-8000-00000000000b';
type F = { path: string; type: string; content?: string };
const instructions = (files: F[], at = AT, over: object = {}): string => JSON.stringify({ parentUuid: 'x', isSidechain: false, attachment: { type: 'instructions', files: files.map((f) => ({ path: f.path, type: f.type, content: f.content ?? '# règles\n"entre guillemets"' })) },
  type: 'attachment', uuid: 'u', timestamp: at, rendered: [{ content: 'tout le contenu, encore' }], ...over }) + '\n';
const nested = (path: string, at = AT): string => JSON.stringify({ parentUuid: 'x', isSidechain: false, attachment: { type: 'nested_memory', path, content: { path, type: 'Project', content: '# règles du dossier', contentDiffersFromDisk: false }, displayPath: 'CLAUDE.md' },
  type: 'attachment', uuid: 'u', timestamp: at }) + '\n';
const derived = (sessions: unknown[], sessionId = SELF): string => JSON.stringify({ type: 'derived-from', v: 1, sessionId, sessions }) + '\n';
const said = (text: string): string => JSON.stringify({ parentUuid: 'x', isSidechain: false, type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } }) + '\n';
const scan = (text: string) => { const acc = newContext(); scanContext(Buffer.from(text), 0, acc); return acc; };
const none = (): undefined => undefined;

describe('fichiers chargés', () => {
  test('chemin, sorte et heure ; jamais le contenu', () => {
    const acc = scan(instructions([{ path: 'C:\\code\\CLAUDE.md', type: 'Project' }, { path: '/home/alex/.claude/CLAUDE.md', type: 'User' }, { path: 'C:\\code\\memory\\MEMORY.md', type: 'AutoMem' }]));
    expect(contextView(acc, none)).toEqual({ filesHidden: 0, from: [], files: [
      { path: '/home/alex/.claude/CLAUDE.md', kind: 'User', at: T0, nested: false, changed: false, gone: false },
      { path: 'C:\\code\\CLAUDE.md', kind: 'Project', at: T0, nested: false, changed: false, gone: false },
      { path: 'C:\\code\\memory\\MEMORY.md', kind: 'AutoMem', at: T0, nested: false, changed: false, gone: false }] });
    expect(JSON.stringify([...acc.files.values()])).not.toContain('règles');
  });
  test('rechargé après une compaction : l’heure du dernier chargement ; un chemin Windows ne compte qu’une fois', () => {
    const acc = scan(instructions([{ path: 'C:\\code\\CLAUDE.md', type: 'Project' }]) + instructions([{ path: 'c:\\Code\\claude.md', type: 'Project' }], LATER));
    expect(contextView(acc, none)!.files).toMatchObject([{ path: 'c:\\Code\\claude.md', at: Date.parse(LATER) }]);
  });
  test('découvert en chemin : marqué, et rangé après les autres', () => {
    const acc = scan(nested('C:\\code\\sous\\CLAUDE.md') + instructions([{ path: 'C:\\code\\CLAUDE.md', type: 'Project' }]));
    expect(contextView(acc, none)!.files.map((f) => [f.path, f.nested])).toEqual([['C:\\code\\CLAUDE.md', false], ['C:\\code\\sous\\CLAUDE.md', true]]);
  });
  test('texte cité dans un message, ligne d’un sous-agent : ignorés', () => {
    expect(contextView(scan(said(instructions([{ path: 'C:\\x\\CLAUDE.md', type: 'Project' }]))), none)).toBeNull();
    expect(contextView(scan(instructions([{ path: 'C:\\x\\CLAUDE.md', type: 'Project' }], AT, { isSidechain: true })), none)).toBeNull();
    // Un contenu qui cite la forme d'un fichier chargé : ses guillemets sont échappés dans la ligne.
    const acc = scan(instructions([{ path: 'C:\\code\\CLAUDE.md', type: 'Project', content: '{"path":"C:\\\\faux\\\\CLAUDE.md","type":"Project","content":"x"}' }]));
    expect(contextView(acc, none)!.files.map((f) => f.path)).toEqual(['C:\\code\\CLAUDE.md']);
  });
  test('modifié sur disque après son chargement, ou disparu', () => {
    const acc = scan(instructions([{ path: 'a.md', type: 'User' }, { path: 'b.md', type: 'User' }, { path: 'c.md', type: 'User' }, { path: 'd.md', type: 'User' }]));
    const v = contextView(acc, (p) => ({ 'a.md': T0 - 5000, 'b.md': T0 + 60_000, 'c.md': null, 'd.md': T0 + 1000 } as Record<string, number | null>)[p]);
    expect(v!.files.map((f) => [f.path, f.changed, f.gone])).toEqual([['a.md', false, false], ['b.md', true, false], ['c.md', false, true], ['d.md', false, false]]);
  });
  test('au-delà de quarante fichiers : les autres comptés', () => {
    const acc = scan(instructions(Array.from({ length: 45 }, (_, i) => ({ path: `f${String(i).padStart(2, '0')}.md`, type: 'Project' }))));
    expect(contextView(acc, none)).toMatchObject({ filesHidden: 5 });
  });
});

describe('filiation', () => {
  test('une autre session : gardée avec la façon ; la session elle-même : écartée', () => {
    const acc = scan(derived([{ type: 'claude_code_session', id: SELF, via: 'compact' }]) + derived([{ type: 'claude_code_session', id: OTHER, via: 'fork' }, { type: 'claude_code_session', id: SELF, via: 'resume' }]));
    expect(contextView(acc, none)).toEqual({ files: [], filesHidden: 0, from: [{ id: OTHER, via: 'fork' }] });
  });
  test('seulement elle-même : rien ; ligne illisible ou identifiant mal formé : ignorés', () => {
    expect(contextView(scan(derived([{ id: SELF, via: 'resume' }])), none)).toBeNull();
    const acc = newContext();
    applyDerivedLine('{"type":"derived-from"', acc);
    applyDerivedLine(derived([{ id: 'pas-un-id', via: 'fork' }, null, { id: OTHER, via: 'Mot Étrange' }]).trim(), acc);
    expect([...acc.from]).toEqual([[OTHER, '']]);
  });
});

describe('relevé', () => {
  test('ligne coupée par la fin du tampon : relue à la tranche suivante, comptée une fois', () => {
    const whole = Buffer.from(instructions([{ path: 'a.md', type: 'User' }]) + derived([{ id: OTHER, via: 'fork' }]) + nested('b.md') + said('fin'));
    for (const cutAt of [70, 330, Buffer.byteLength(instructions([{ path: 'a.md', type: 'User' }])) + 40]) {
      const acc = newContext(), next = scanContext(whole.subarray(0, cutAt), 0, acc);
      expect(next).toBeLessThanOrEqual(cutAt);
      scanContext(whole.subarray(next), next, acc);
      expect([acc.files.size, acc.from.size], `coupe à ${cutAt}`).toEqual([2, 1]);
    }
  });
});

describe('/api/indicators', () => {
  const SID = '0a1b2c3d-0000-4000-8000-000000000005', file = join(dir, SID + '.jsonl');
  test('absent tant que le transcript ne dit rien ; puis la date sur disque dit ce qui a changé', async () => {
    const kept = join(dir, 'CLAUDE.md'), touched = join(dir, 'MEMORY.md'), missing = join(dir, 'absent.md');
    writeFileSync(kept, 'x'); writeFileSync(touched, 'x');
    utimesSync(kept, new Date(T0 - 3600_000), new Date(T0 - 3600_000));
    utimesSync(touched, new Date(T0 + 3600_000), new Date(T0 + 3600_000));
    writeFileSync(file, said('a'));
    const r = new IndicatorReader();
    expect(await r.read(SID, file)).not.toHaveProperty('context');
    appendFileSync(file, instructions([{ path: kept, type: 'Project' }, { path: touched, type: 'AutoMem' }, { path: missing, type: 'Project' }]) + derived([{ id: OTHER, via: 'fork' }], SID));
    const c = (await r.read(SID, file)).context!;
    expect(c.from).toEqual([{ id: OTHER, via: 'fork' }]);
    expect(c.files.map((f) => [f.path, f.changed, f.gone])).toEqual([[missing, false, true], [kept, false, false], [touched, true, false]]);   // projet (par chemin), puis mémoire
  });
});

describe('page', () => {
  const js = pageSource().replace(/\r\n/g, '\n');
  const cut = (name: string): string => { const m = new RegExp(`\\nfunction ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js); if (!m) throw new Error(`${name} introuvable dans la page`); return m[0]; };
  const names = ['indicDur', 'agentState', 'contextRows', 'indicSummary'];
  const page = new Function(names.map(cut).join('\n') + `\nreturn { ${names.join(', ')} };`)() as Record<string, (...a: any[]) => any>;
  const ind = (o: object = {}) => ({ workedMs: 60_000, turns: 1, longestMs: 60_000, agents: [], agentsHidden: 0, ...o });
  const f = (o: object) => ({ path: 'C:\\code\\CLAUDE.md', kind: 'Project', at: null, nested: false, changed: false, gone: false, ...o });
  const C = { filesHidden: 2, from: [{ id: OTHER, via: 'fork' }, { id: SELF, via: 'autre' }],
    files: [f({ path: 'C:\\u\\CLAUDE.md', kind: 'User' }), f({ changed: true }), f({ path: 'C:\\code\\MEMORY.md', kind: 'AutoMem', gone: true }), f({ path: 'C:\\code\\sous\\CLAUDE.md', nested: true }), f({ path: 'x.md', kind: 'Nouveau' })] };

  test('résumé : seulement les instructions qui ont changé depuis leur chargement', () => {
    expect(page.indicSummary!(ind({ context: C }), 0, true)).toBe('⏱ 1 min de travail · 1 tour · ✎ 2 instructions modifiées depuis');
    expect(page.indicSummary!(ind({ context: { files: [f({ gone: true })], filesHidden: 0, from: [] } }), 0, true)).toBe('⏱ 1 min de travail · 1 tour · ✎ 1 instruction modifiée depuis');
    expect(page.indicSummary!(ind({ context: { files: [f({})], filesHidden: 0, from: [] } }), 0, true)).toBe('⏱ 1 min de travail · 1 tour');
    expect(page.indicSummary!(ind({ context: { files: [], filesHidden: 0, from: [{ id: OTHER, via: 'fork' }] } }), 0, true)).not.toContain('📜');
  });
  test('lignes : la filiation, puis les fichiers', () => {
    const rows = page.contextRows!(C);
    expect(rows.map((r: { text: string }) => r.text)).toEqual([
      '↳ issue de la session 0a1b2c3d (duplication)',
      '↳ issue de la session 0a1b2c3d (autre)',
      '📜 personnel · C:\\u\\CLAUDE.md',
      '📜 projet · C:\\code\\CLAUDE.md — modifié depuis son chargement',
      '📜 mémoire · C:\\code\\MEMORY.md — supprimé depuis',
      '📜 projet, lu en chemin · C:\\code\\sous\\CLAUDE.md',
      '📜 Nouveau · x.md',
      '… et 2 autre(s) fichier(s) d’instructions']);
    expect(rows.map((r: { bad: boolean }) => r.bad)).toEqual([false, false, false, true, true, false, false, false]);
    expect(rows[3].tip).toContain('version d’avant');
  });
  test('pas de relevé : rien', () => {
    expect(page.contextRows!(null)).toEqual([]);
    expect(page.contextRows!({})).toEqual([]);
  });
});
