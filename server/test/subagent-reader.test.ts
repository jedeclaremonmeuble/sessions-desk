// Lecteur de sous-agent : le serveur lit `subagents/agent-<id>.jsonl` à côté du transcript de la session
// (/api/transcript?agent=), la page en dessine l'en-tête et replie les longues réponses dans le fil.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { readTranscript, subagentFile, subagentMeta, transcriptLine, type Item } from '../src/transcript.ts';
import { pageSource } from './page-source.ts';

const dir = mkdtempSync(join(tmpdir(), 'sd-agv-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const SID = '11111111-2222-3333-4444-555555555555';

describe('transcript d\'un sous-agent', () => {
  test('le fichier est à côté de celui de la session ; rien ne sort du dossier', () => {
    const f = join(dir, SID + '.jsonl');
    expect(subagentFile(f, 'a1488f64ca9d8911f')).toBe(join(dir, SID, 'subagents', 'agent-a1488f64ca9d8911f.jsonl'));
    for (const bad of ['', '../x', 'a/b', 'a\\b', 'a.b', 'x'.repeat(65)]) expect(subagentFile(f, bad)).toBeNull();
    expect(subagentFile(join(dir, 'session.txt'), 'abc')).toBeNull();
  });
  test('les lignes du sous-agent ne sont lues qu\'à sa demande', () => {
    const l = JSON.stringify({ type: 'assistant', isSidechain: true, timestamp: '2026-12-05T10:00:00Z', message: { content: [{ type: 'text', text: 'Fait.' }] } });
    const a: Item[] = [], b: Item[] = [];
    transcriptLine(l, a); transcriptLine(l, b, true);
    expect(a).toEqual([]);
    expect(b).toEqual([{ at: '2026-12-05T10:00:00Z', r: 'assistant', t: 'Fait.' }]);
  });
  test('un appel Agent porte son identifiant, que la page relie au sous-agent ; les autres outils non', () => {
    const out: Item[] = [];
    transcriptLine(JSON.stringify({ type: 'assistant', timestamp: '2026-12-05T10:00:00Z', message: { content: [
      { type: 'tool_use', id: 'toolu_01AB', name: 'Agent', input: { description: 'Chercher', prompt: 'Cherche foo' } },
      { type: 'tool_use', id: 'toolu_01CD', name: 'Read', input: { file_path: 'a.ts' } },
      { type: 'tool_use', id: 'mauvais id !', name: 'Task', input: { description: 'x' } }] } }), out);
    expect(out.map(m => m.u)).toEqual(['toolu_01AB', undefined, undefined]);
  });
  test('lecture : consigne, outil, résultat, réponse ; et ce que dit le .meta.json', () => {
    const sub = join(dir, SID, 'subagents'); mkdirSync(sub, { recursive: true });
    const f = join(sub, 'agent-abc123.jsonl'), at = '2026-12-05T10:00:00Z';
    writeFileSync(f, [
      { type: 'user', isSidechain: true, timestamp: at, message: { role: 'user', content: 'Cherche les appels à foo.' } },
      { type: 'assistant', isSidechain: true, timestamp: at, message: { content: [{ type: 'tool_use', id: 't1', name: 'Grep', input: { pattern: 'foo' } }] } },
      { type: 'user', isSidechain: true, timestamp: at, message: { content: [{ type: 'tool_use_id', tool_use_id: 't1' }, { type: 'tool_result', content: 'src/a.ts:3' }] } },
      { type: 'assistant', isSidechain: true, timestamp: at, message: { content: [{ type: 'text', text: 'Un appel, dans src/a.ts.' }] } },
    ].map(o => JSON.stringify(o)).join('\n') + '\n');
    const r = readTranscript(f, null, null, true) as { items: Item[]; start: number };
    expect(r.start).toBe(0);
    expect(r.items.map(m => m.r)).toEqual(['user', 'tool', 'result', 'assistant']);
    expect(r.items[0]!.t).toBe('Cherche les appels à foo.');
    expect(subagentMeta(f)).toEqual({});
    writeFileSync(join(sub, 'agent-abc123.meta.json'), JSON.stringify({ agentType: 'Explore', description: 'Appels à foo', model: 'claude-haiku-5-5', requestShape: 'background', finished: true }));
    expect(subagentMeta(f)).toEqual({ type: 'Explore', description: 'Appels à foo', model: 'claude-haiku-5-5', background: true, finished: true });
  });
});

describe('page : lecteur de sous-agent', () => {
  const js = pageSource().replace(/\r\n/g, '\n');
  const cut = (name: string): string => { const m = new RegExp(`\\nfunction ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js); if (!m) throw new Error(`${name} introuvable dans la page`); return m[0]; };
  const names = ['indicDur', 'agentState', 'agentLine', 'agvHead', 'taskLong', 'agvNavRows', 'agentOfCall', 'agentCallView', 'agentCost'];
  const page = new Function(names.map(cut).join('\n') + `\nreturn { ${names.join(', ')} };`)() as Record<string, (...a: any[]) => any>;
  const NOW = Date.UTC(2026, 11, 5, 9, 0);

  test('une longue réponse se replie dans le fil', () => {
    expect(page.taskLong!('court')).toBe(false);
    expect(page.taskLong!('x'.repeat(1801))).toBe(true);
    expect(page.taskLong!(Array(25).fill('l').join('\n'))).toBe(true);
    expect(page.taskLong!(null)).toBe(false);
  });
  test('en-tête : les chiffres des indicateurs, sinon le .meta.json', () => {
    const a = { id: 'a1', type: 'Explore', description: 'Chercher', model: 'claude-haiku-5-5', background: false, finished: true, depth: 1, startedAt: NOW - 64_000, lastAt: NOW, tools: 8, tokens: 91_000 };
    expect(page.agvHead!({}, a, 'autre', NOW, true)).toEqual({ title: 'Chercher', line: '✓ Explore · 1 min 04 · 8 outils · 91k tokens · haiku-5-5' });
    expect(page.agvHead!({ type: 'general-purpose', description: 'Simulateur', model: 'claude-opus-5-5', background: true, finished: true }, null, '', NOW, true))
      .toEqual({ title: 'Simulateur', line: '✓ general-purpose · opus-5-5 · arrière-plan' });
    expect(page.agvHead!({ finished: false }, null, 'Nom de la notification', NOW, true)).toEqual({ title: 'Nom de la notification', line: 'sous-agent · fin non notée' });
    expect(page.agvHead!(null, null, '', NOW, true)).toEqual({ title: 'sous-agent', line: 'sous-agent' });
  });
  const ag = (o: Record<string, unknown> = {}) => ({ id: 'a1', type: 'Explore', description: 'Chercher', model: null, background: false, finished: true, depth: 1, startedAt: NOW - 120_000, lastAt: NOW - 60_000, tools: 3, tokens: null, toolUseId: 'toolu_1', steps: [], ...o });
  test('colonne du lecteur : ceux qui travaillent d\'abord, puis du plus récent au plus ancien', () => {
    const rows = page.agvNavRows!([ag({ id: 'old', startedAt: NOW - 600_000 }), ag({ id: 'run', finished: false, lastAt: NOW - 1000 }), ag({ id: 'new', description: null }), ag({ id: '../x' })], NOW, true);
    expect(rows.map((r: { id: string }) => r.id)).toEqual(['run', 'new', 'old']);
    expect(rows[0]).toMatchObject({ title: 'Chercher', state: 'running' });
    expect(rows[1]).toMatchObject({ title: 'Explore', state: 'done', line: '✓ Explore · 1 min · 3 outils' });
    expect(page.agvNavRows!(null, NOW, true)).toEqual([]);
    // Avec sa part de la session et le coût relevé : le coût estimé suit la ligne.
    expect(page.agvNavRows!([ag({ share: 0.25 })], NOW, true, 8)[0]).toMatchObject({ line: '✓ Explore · 1 min · 3 outils', cost: '≈ 2,00 $ · 25 % de la session' });
    expect(page.agvNavRows!([ag()], NOW, true, 8)[0].cost).toBeNull();
  });
  test('coût estimé d\'un sous-agent : sa part de la session, et la même part du coût relevé', () => {
    expect(page.agentCost!(ag({ share: 0.4213 }), 12.5)).toBe('≈ 5,27 $ · 42 % de la session');
    expect(page.agentCost!(ag({ share: 0.4213 }), null)).toBe('≈ 42 % de la session');
    expect(page.agentCost!(ag({ share: 0.004 }), 0)).toBe('≈ < 1 % de la session');
    expect(page.agentCost!(ag({ share: 0.0004 }), 10)).toBe('≈ < 0,01 $ · < 1 % de la session');
    for (const share of [0, null, undefined]) expect(page.agentCost!(ag({ share }), 10)).toBeNull();
    expect(page.agentCost!(null, 10)).toBeNull();
  });
  test('un appel Agent retrouve son sous-agent ; sa ligne montre le bilan et les trois dernières étapes', () => {
    const call = { r: 'tool', n: 'Agent', t: 'Chercher les appels\nCherche foo partout', u: 'toolu_1' };
    expect(page.agentOfCall!(call, [ag({ toolUseId: 'toolu_2' }), ag()])).toMatchObject({ toolUseId: 'toolu_1' });
    expect(page.agentOfCall!(call, [ag({ toolUseId: 'toolu_2' })])).toBeNull();
    expect(page.agentOfCall!({ ...call, u: undefined }, [ag()])).toBeNull();
    expect(page.agentOfCall!(call, null)).toBeNull();
    const v = page.agentCallView!(ag({ description: null, steps: ['Read a.ts', 'Grep foo', 'Bash npm test', 'Edit b.ts'] }), call, NOW, true);
    expect(v).toEqual({ title: 'Chercher les appels', line: '✓ Explore · 1 min · 3 outils', steps: ['Grep foo', 'Bash npm test', 'Edit b.ts'], state: 'done' });
    expect(page.agentCallView!(ag({ finished: false, lastAt: NOW - 1000, steps: undefined }), call, NOW, true)).toMatchObject({ title: 'Chercher', steps: [], state: 'running' });
    expect(page.agentCallView!(ag({ share: 0.5 }), call, NOW, true, 3).line).toBe('✓ Explore · 1 min · 3 outils · ≈ 1,50 $ · 50 % de la session');
  });
});
