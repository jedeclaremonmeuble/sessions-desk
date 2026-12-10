// Relevé d'une session (session-stats.ts) : tokens comptés une fois par réponse, outils, modèles, coût, relecture du
// manifeste, fusion de deux transcripts.
import { describe, expect, it } from 'vitest';
import { applyAssistant, applyCost, applyTurn, mainModel, mergeStats, newStats, readStats } from '../src/session-stats.ts';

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
  it('applyTurn additionne les tours terminés ; une durée illisible ou absurde est ignorée', () => {
    const s = newStats();
    const turn = (ms: unknown): string => JSON.stringify({ parentUuid: 'p', isSidechain: false, type: 'system', subtype: 'turn_duration', durationMs: ms, messageCount: 4 });
    applyTurn(s, turn(60000)); applyTurn(s, turn(5000));
    applyTurn(s, turn('x')); applyTurn(s, turn(-3)); applyTurn(s, turn(40 * 24 * 3600 * 1000)); applyTurn(s, '{"type":"system"}');
    expect(s).toMatchObject({ w: 65000, turns: 2 });
  });
  it('readStats relit le manifeste ; ce qui ne se lit pas prend zéro, un relevé illisible rend null', () => {
    expect(readStats({ ti: 5, to: 'x', m: { a: 3, b: -1 }, usd: 1.5, ids: ['m1', 7] })).toMatchObject({ ti: 5, to: 0, m: { a: 3, b: 0 }, usd: 1.5, ids: ['m1'] });
    expect(readStats({})!.usd).toBe(-1);
    expect(readStats({ w: 1200, turns: 2 })).toMatchObject({ w: 1200, turns: 2 });
    expect(readStats({})).toMatchObject({ w: 0, turns: 0 });   // relevé d'avant la durée active
    expect([readStats(null), readStats([]), readStats('x')]).toEqual([null, null, null]);
  });
  it('mergeStats additionne les compteurs et garde le coût le plus haut ; mainModel : celui qui a le plus écrit', () => {
    const a = { ...newStats(), ti: 1, to: 2, u: 1, m: { x: 2 }, usd: 3, add: 1, w: 100, turns: 1 };
    const b = { ...newStats(), ti: 4, to: 8, u: 2, m: { x: 1, y: 7 }, usd: -1, w: 50, turns: 2 };
    const m = mergeStats(a, b);
    expect(m).toMatchObject({ ti: 5, to: 10, u: 3, m: { x: 3, y: 7 }, usd: 3, add: 1, w: 150, turns: 3 });
    expect(mainModel(m)).toBe('y');
    expect(mainModel(newStats())).toBe('');
  });
});
