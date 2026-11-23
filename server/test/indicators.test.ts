// Indicateurs d'une session : lecture côté serveur (indicators.ts : durées de tour du transcript, sous-agents du
// dossier voisin, relecture à partir de l'octet déjà lu) et affichage (fonctions pures d'app.js, exécutées seules).
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { agentRun, IndicatorReader, scanTurns, type TurnScan } from '../src/indicators.ts';
import { PAGE_DIR } from './helpers.ts';

const dir = mkdtempSync(join(tmpdir(), 'sd-indicateurs-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const SID = '0a1b2c3d-0000-4000-8000-000000000001';
const turn = (ms: number): string => `{"parentUuid":"x","isSidechain":false,"type":"system","subtype":"turn_duration","durationMs":${ms},"messageCount":4,"timestamp":"2026-11-20T09:00:00.000Z"}\n`;
const said = (text: string): string => JSON.stringify({ parentUuid: 'x', isSidechain: false, type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } }) + '\n';
const fresh = (): TurnScan => ({ offset: 0, workedMs: 0, turns: 0, longestMs: 0 });

describe('durées de tour', () => {
  test('somme, nombre et plus long tour', () => {
    const acc = fresh(), buf = Buffer.from(said('bonjour') + turn(34_932) + said('suite') + turn(408_809));
    const next = scanTurns(buf, 0, acc);
    expect(next).toBeLessThanOrEqual(buf.length);           // la fin est relue : un début de ligne peut s'y trouver
    expect(next).toBeGreaterThan(buf.length - 60);
    expect(acc).toMatchObject({ workedMs: 443_741, turns: 2, longestMs: 408_809 });
  });
  test('la même ligne citée dans un message (guillemets échappés) ne compte pas', () => {
    const acc = fresh();
    scanTurns(Buffer.from(said(turn(999_000)) + turn(1000)), 0, acc);
    expect(acc).toMatchObject({ workedMs: 1000, turns: 1 });
  });
  test('tampon coupé au milieu d\'une ligne : rien de perdu, rien de compté deux fois', () => {
    const whole = Buffer.from(said('a') + turn(12_345) + said('b') + turn(678) + said('c'));
    for (let cutAt = 1; cutAt < whole.length; cutAt++) {
      const acc = fresh();
      const next = scanTurns(whole.subarray(0, cutAt), 0, acc);
      expect(next).toBeLessThanOrEqual(cutAt);
      scanTurns(whole.subarray(next), next, acc);
      expect(acc, `coupe à ${cutAt}`).toMatchObject({ workedMs: 13_023, turns: 2, longestMs: 12_345 });
    }
  });
});

describe('un sous-agent', () => {
  const line = (o: Record<string, unknown>): string => JSON.stringify({ parentUuid: 'p', isSidechain: true, agentId: 'a1', ...o }) + '\n';
  const use = (id: string, usage: Record<string, number>): string => line({
    timestamp: '2026-11-20T09:01:04.000Z', type: 'assistant',
    message: { model: 'claude-haiku-5-5', role: 'assistant', content: [{ type: 'tool_use', id, name: 'Read', input: {} }], usage },
  });
  const text = line({ timestamp: '2026-11-20T09:00:00.000Z', type: 'user', message: { role: 'user', content: 'cherche' } })
    + use('toolu_01A', { input_tokens: 2, cache_creation_input_tokens: 100, cache_read_input_tokens: 0, output_tokens: 10 })
    + use('toolu_01A', { input_tokens: 2, cache_creation_input_tokens: 100, cache_read_input_tokens: 0, output_tokens: 10 })   // même message, écrit par bloc
    + use('toolu_01B', { input_tokens: 2, cache_creation_input_tokens: 20_777, cache_read_input_tokens: 66_465, output_tokens: 3756 });

  test('type, description et fin viennent du .meta.json ; durée, outils et tokens du transcript', () => {
    expect(agentRun('a1', text, { agentType: 'Explore', description: 'Chercher les appels', requestShape: 'background', spawnDepth: 2, finished: true })).toEqual({
      id: 'a1', type: 'Explore', description: 'Chercher les appels', model: 'claude-haiku-5-5', background: true, finished: true, depth: 2,
      startedAt: Date.parse('2026-11-20T09:00:00.000Z'), lastAt: Date.parse('2026-11-20T09:01:04.000Z'), tools: 2, tokens: 91_000,
    });
  });
  test('sans .meta.json, ou illisible : le transcript seul', () => {
    for (const meta of [null, 'x', [], { agentType: 3, spawnDepth: 'a' }])
      expect(agentRun('a1', text, meta)).toMatchObject({ type: null, description: null, background: false, finished: false, depth: 1, tools: 2 });
    expect(agentRun('a1', '', null)).toMatchObject({ startedAt: null, lastAt: null, tools: 0, tokens: null, model: null });
  });
  test('le modèle demandé au lancement l\'emporte', () => {
    expect(agentRun('a1', text, { model: 'claude-opus-5-5' }).model).toBe('claude-opus-5-5');
  });
});

describe('lecture d\'une session', () => {
  const file = join(dir, SID + '.jsonl'), sub = join(dir, SID, 'subagents');
  const agentText = (at: string): string => `{"parentUuid":null,"isSidechain":true,"agentId":"a","timestamp":"${at}","type":"user","message":{"role":"user","content":"x"}}\n`;

  test('sans sous-agent, puis le transcript grandit : seule la suite est relue', async () => {
    writeFileSync(file, said('a') + turn(1000));
    const r = new IndicatorReader();
    expect(await r.read(SID, file)).toEqual({ workedMs: 1000, turns: 1, longestMs: 1000, agents: [], agentsHidden: 0 });
    appendFileSync(file, said('b') + turn(2500));
    expect(await r.read(SID, file)).toMatchObject({ workedMs: 3500, turns: 2, longestMs: 2500 });
    expect(await r.read(SID, file)).toMatchObject({ workedMs: 3500, turns: 2 });
  });
  test('transcript réécrit plus court : recompté depuis le début', async () => {
    const r = new IndicatorReader();
    writeFileSync(file, said('long message '.repeat(50)) + turn(1000) + turn(2000));
    expect(await r.read(SID, file)).toMatchObject({ workedMs: 3000, turns: 2 });
    writeFileSync(file, turn(700));
    expect(await r.read(SID, file)).toMatchObject({ workedMs: 700, turns: 1 });
  });
  test('sous-agents : dans l\'ordre de lancement, relus quand leur fichier change', async () => {
    mkdirSync(sub, { recursive: true });
    writeFileSync(join(sub, 'agent-b2.jsonl'), agentText('2026-11-20T10:00:00.000Z'));
    writeFileSync(join(sub, 'agent-b2.meta.json'), JSON.stringify({ agentType: 'general-purpose', description: 'Second', requestShape: 'foreground' }));
    writeFileSync(join(sub, 'agent-a1.jsonl'), agentText('2026-11-20T09:00:00.000Z'));
    writeFileSync(join(sub, 'agent-a1.meta.json'), JSON.stringify({ agentType: 'Explore', description: 'Premier', finished: true }));
    writeFileSync(join(sub, 'agent-a1.forked-skill.json'), '{}');
    writeFileSync(join(sub, 'notes.txt'), 'x');
    const r = new IndicatorReader();
    const one = await r.read(SID, file);
    expect(one.agents.map((a) => [a.id, a.type, a.description, a.finished])).toEqual([['a1', 'Explore', 'Premier', true], ['b2', 'general-purpose', 'Second', false]]);
    writeFileSync(join(sub, 'agent-b2.meta.json'), JSON.stringify({ agentType: 'general-purpose', description: 'Second', finished: true }));
    appendFileSync(join(sub, 'agent-b2.jsonl'), agentText('2026-11-20T10:05:00.000Z'));
    const two = await r.read(SID, file);
    expect(two.agents[1]).toMatchObject({ id: 'b2', finished: true, lastAt: Date.parse('2026-11-20T10:05:00.000Z') });
    expect(two.agents[0]).toBe(one.agents[0]);              // inchangé : pas relu
  });
  test('transcript absent : zéro, sans erreur', async () => {
    expect(await new IndicatorReader().read(SID, join(dir, 'absent.jsonl'))).toEqual({ workedMs: 0, turns: 0, longestMs: 0, agents: [], agentsHidden: 0 });
  });
});

describe('page : ce qui s\'affiche', () => {
  const js = readFileSync(join(PAGE_DIR, 'app.js'), 'utf8').replace(/\r\n/g, '\n');
  const cut = (name: string): string => { const m = new RegExp(`\\nfunction ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js); if (!m) throw new Error(`${name} introuvable dans la page`); return m[0]; };
  const names = ['indicDur', 'agentState', 'agentLine', 'indicSummary'];
  const page = new Function(names.map(cut).join('\n') + `\nreturn { ${names.join(', ')} };`)() as Record<string, (...a: any[]) => any>;
  const NOW = Date.UTC(2026, 10, 20, 9, 0), MIN = 60_000;
  const agent = (o: Record<string, unknown> = {}) => ({ id: 'a1', type: 'Explore', description: 'Chercher', model: 'claude-haiku-5-5', background: false, finished: true, depth: 1, startedAt: NOW - 10 * MIN, lastAt: NOW - 10 * MIN + 64_000, tools: 8, tokens: 91_000, ...o });

  test('durées', () => {
    expect([0, 34_932, 60_000, 64_704, 3_599_000, 3_600_000, 4_330_000].map(page.indicDur!)).toEqual(['0 s', '35 s', '1 min', '1 min 05', '59 min 59', '1 h 00', '1 h 12']);
  });
  test('état d\'un sous-agent', () => {
    expect(page.agentState!(agent(), NOW, true)).toBe('done');
    expect(page.agentState!(agent({ finished: false, lastAt: NOW - MIN }), NOW, true)).toBe('running');
    expect(page.agentState!(agent({ finished: false, lastAt: NOW - MIN }), NOW, false)).toBe('stopped');   // session fermée
    expect(page.agentState!(agent({ finished: false, lastAt: NOW - 31 * MIN }), NOW, true)).toBe('stopped');
  });
  test('ligne d\'un sous-agent', () => {
    expect(page.agentLine!(agent(), NOW, true)).toBe('✓ Explore · 1 min 04 · 8 outils · 91k tokens · haiku-5-5');
    expect(page.agentLine!(agent({ finished: false, background: true, lastAt: NOW - MIN, tools: 1, tokens: 800, model: null }), NOW, true)).toBe('⏳ Explore · en cours · 10 min · 1 outil · 800 tokens · arrière-plan');
    expect(page.agentLine!(agent({ type: null, finished: false, startedAt: null, lastAt: null, tools: 0, tokens: null, model: null }), NOW, true)).toBe('◌ sous-agent · fin non notée');
  });
  test('résumé', () => {
    expect(page.indicSummary!({ workedMs: 4_330_000, turns: 44, longestMs: 720_000, agents: [agent(), agent({ finished: false, lastAt: NOW })], agentsHidden: 0 }, NOW, true))
      .toBe('⏱ 1 h 12 de travail · 44 tours (le plus long 12 min) · 🤖 2 sous-agents, 1 en cours');
    expect(page.indicSummary!({ workedMs: 35_000, turns: 1, longestMs: 35_000, agents: [], agentsHidden: 0 }, NOW, true)).toBe('⏱ 35 s de travail · 1 tour');
    expect(page.indicSummary!({ workedMs: 0, turns: 0, longestMs: 0, agents: [agent()], agentsHidden: 3 }, NOW, false)).toBe('🤖 4 sous-agents');
    expect(page.indicSummary!({ workedMs: 0, turns: 0, longestMs: 0, agents: [], agentsHidden: 0 }, NOW, true)).toBe('');
  });
});
