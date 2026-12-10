// Relevé d'une session (session-stats.ts) : tokens comptés une fois par réponse, outils, modèles, coût, relecture du
// manifeste, fusion de deux transcripts.
import { describe, expect, it } from 'vitest';
import { applyAssistant, applyCost, applyLine, mainModel, mergeStats, newStats, readStats } from '../src/session-stats.ts';

const usage = { input_tokens: 10, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000, output_tokens: 5 };
const reply = (id: string, model = 'claude-opus-4-5', content: unknown[] = []): Record<string, unknown> => ({ id, model, usage, content });

describe('applyAssistant', () => {
  it('une réponse écrite en plusieurs lignes est comptée une fois ; chaque appel d\'outil compte', () => {
    const s = newStats();
    applyAssistant(s, reply('m1', 'claude-opus-4-5', [{ type: 'text', text: 'x' }]));
    applyAssistant(s, reply('m1', 'claude-opus-4-5', [{ type: 'tool_use', name: 'Read' }, { type: 'tool_use', name: 'Bash' }]));
    applyAssistant(s, reply('m2', 'claude-haiku-4-5'));
    expect(s).toMatchObject({ ti: 20, tw: 200, tr: 2000, to: 10, tools: 2, m: { 'claude-opus-4-5': 5, 'claude-haiku-4-5': 5 } });
  });
  it('sans identifiant, sans usage, modèle synthétique ou entrée mal formée : rien n\'est compté', () => {
    const s = newStats();
    for (const m of [null, 'texte', { model: 'claude-opus-4-5', usage }, { id: 'a', model: 'claude-opus-4-5' }, { id: 'b', model: '<synthetic>', usage }, { id: 'c', usage }]) applyAssistant(s, m);
    expect(s).toEqual(newStats());
  });
  it('au plus six modèles gardés : le plus petit sort, jamais celui qu\'on vient de compter', () => {
    const s = newStats();
    for (let i = 0; i < 7; i++) applyAssistant(s, { id: 'm' + i, model: 'modele-' + i, usage: { ...usage, output_tokens: 10 - i } });
    expect(Object.keys(s.m)).toHaveLength(6);
    expect(s.m).toHaveProperty('modele-6');
    expect(s.to).toBe(10 + 9 + 8 + 7 + 6 + 5 + 4);
  });
});

describe('coût, relecture et fusion', () => {
  it('applyCost garde le dernier relevé', () => {
    const s = newStats();
    applyCost(s, { usd: 1, apiMs: 10, added: 1, removed: 2 });
    applyCost(s, { usd: 2.5, apiMs: 20, added: 3, removed: 4 });
    expect(s).toMatchObject({ usd: 2.5, api: 20, add: 3, del: 4 });
  });
  it('applyLine : durée active = écarts de moins de 5 min entre lignes datées ; turn_duration ne compte que les tours', () => {
    const s = newStats(), uuid = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
    const at = (min: number, more: Record<string, unknown> = {}): string => JSON.stringify({ parentUuid: 'p', type: 'user', message: { content: 'x' }, uuid, timestamp: new Date(Date.UTC(2026, 10, 18, 8, min)).toISOString(), ...more });
    const turn = (min: number, ms: number): string => JSON.stringify({ parentUuid: 'p', type: 'system', subtype: 'turn_duration', durationMs: ms, timestamp: new Date(Date.UTC(2026, 10, 18, 8, min)).toISOString(), uuid });
    applyLine(s, at(0)); applyLine(s, at(2)); applyLine(s, at(5));        // 2 + 3 min
    applyLine(s, turn(30, 36 * 3600 * 1000));                              // 25 min de silence : rien, malgré ses 36 h
    applyLine(s, at(31)); applyLine(s, at(10));                             // + 1 min ; une ligne plus ancienne n'ajoute rien
    applyLine(s, '{"type":"pr-link","timestamp":"2026-11-18T08:33:00.000Z"}');   // sans uuid : pas datée
    applyLine(s, JSON.stringify({ type: 'user', message: { content: 'le champ "timestamp":"2026-11-18T08:32:00.000Z" cité' }, uuid, timestamp: 'pas une date' }));
    expect(s).toMatchObject({ w: 6 * 60000, turns: 1, lt: Date.UTC(2026, 10, 18, 8, 31) });
  });
  it('readStats relit le manifeste ; ce qui ne se lit pas prend zéro, un relevé illisible rend null', () => {
    expect(readStats({ ti: 5, to: 'x', m: { a: 3, b: -1 }, usd: 1.5, ids: ['m1', 7] })).toMatchObject({ ti: 5, to: 0, m: { a: 3, b: 0 }, usd: 1.5, ids: ['m1'] });
    expect(readStats({})!.usd).toBe(-1);
    expect(readStats({ w: 1200, lt: 99, turns: 2 })).toMatchObject({ w: 1200, lt: 99, turns: 2 });
    expect(readStats({})).toMatchObject({ w: 0, turns: 0 });   // relevé d'avant la durée active
    expect([readStats(null), readStats([]), readStats('x')]).toEqual([null, null, null]);
  });
  it('mergeStats additionne les compteurs et garde le coût le plus haut ; mainModel : celui qui a le plus écrit', () => {
    const a = { ...newStats(), ti: 1, to: 2, u: 1, m: { x: 2 }, usd: 3, add: 1, w: 100, lt: 5, turns: 1 };
    const b = { ...newStats(), ti: 4, to: 8, u: 2, m: { x: 1, y: 7 }, usd: -1, w: 50, lt: 9, turns: 2 };
    const m = mergeStats(a, b);
    expect(m).toMatchObject({ ti: 5, to: 10, u: 3, m: { x: 3, y: 7 }, usd: 3, add: 1, w: 150, lt: 9, turns: 3 });
    expect(mainModel(m)).toBe('y');
    expect(mainModel(newStats())).toBe('');
  });
});
