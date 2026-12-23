// Session qu'on n'atteint plus (src/reach.ts) : process jumeaux d'une même session, envois refusés en boucle.
import { describe, expect, test } from 'vitest';
import { UNREACHABLE_AFTER, noteSend, reachAlerts, twinPids } from '../src/reach.ts';
import type { Session } from '../src/state.ts';

const NOW = 1_800_000_000_000;
const A = '11111111-1111-1111-1111-111111111111', B = '22222222-2222-2222-2222-222222222222';
const sess = (o: Partial<Session> & Record<string, unknown> = {}): Session => ({
  pid: 101, sessionId: A, title: 'Chantier A', status: 'idle', headless: false, statusSince: NOW, reply: null, name: null, cwd: null, ...o,
}) as Session;

describe('noteSend', () => {
  test('un refus « console inaccessible » ouvre la série, les suivants l’allongent sans changer son début', () => {
    const one = noteSend(undefined, 2, NOW);
    expect(one).toEqual({ n: 1, since: NOW, at: NOW });
    expect(noteSend(one!, 2, NOW + 120_000)).toEqual({ n: 2, since: NOW, at: NOW + 120_000 });
  });
  test('parti, ou invite non vide : la console a répondu, la série est close', () => {
    const run = { n: 7, since: NOW, at: NOW };
    expect(noteSend(run, 0, NOW + 1)).toBeNull();
    expect(noteSend(run, 5, NOW + 1)).toBeNull();
  });
});

describe('twinPids', () => {
  test('deux process pour une session : chacun nomme l’autre', () => {
    const t = twinPids([{ pid: 300, sessionId: A }, { pid: 200, sessionId: A }, { pid: 400, sessionId: B }]);
    expect(t.get(300)).toEqual([200]);
    expect(t.get(200)).toEqual([300]);
    expect(t.has(400)).toBe(false);
  });
  test('ni une tâche sans terminal, ni une session sans identifiant', () => {
    expect(twinPids([{ pid: 1, sessionId: A }, { pid: 2, sessionId: A, headless: true }]).size).toBe(0);
    expect(twinPids([{ pid: 1, sessionId: '' }, { pid: 2, sessionId: '' }]).size).toBe(0);
  });
});

describe('reachAlerts', () => {
  test('doublon : une annonce par session, qui nomme les pid, et pas deux fois', () => {
    const both = [sess({ pid: 300, twins: [200] }), sess({ pid: 200, twins: [300] })];
    const first = reachAlerts(both, new Map());
    expect(first.alerts).toHaveLength(1);
    expect(first.alerts[0]!.title).toBe('Chantier A : 2 process pour la même session');
    expect(first.alerts[0]!.text).toContain('pid 200, 300');
    expect(reachAlerts(both, first.said).alerts).toHaveLength(0);
  });
  test('doublon disparu puis revenu : redit', () => {
    const both = [sess({ pid: 300, twins: [200] }), sess({ pid: 200, twins: [300] })];
    const gone = reachAlerts([sess({ pid: 300 })], reachAlerts(both, new Map()).said);
    expect(gone.alerts).toHaveLength(0);
    expect(reachAlerts(both, gone.said).alerts).toHaveLength(1);
  });
  test('envois refusés : annoncés au seuil, une fois par série', () => {
    const under = reachAlerts([sess({ unreachable: { n: UNREACHABLE_AFTER - 1, since: NOW } })], new Map());
    expect(under.alerts).toHaveLength(0);
    const at = reachAlerts([sess({ unreachable: { n: UNREACHABLE_AFTER, since: NOW } })], under.said);
    expect(at.alerts).toHaveLength(1);
    expect(at.alerts[0]!.title).toBe('Chantier A : console injoignable');
    expect(reachAlerts([sess({ unreachable: { n: 517, since: NOW } })], at.said).alerts).toHaveLength(0);
    expect(reachAlerts([sess({ unreachable: { n: UNREACHABLE_AFTER, since: NOW + 3_600_000 } })], at.said).alerts).toHaveLength(1);   // nouvelle série
  });
  test('une tâche sans terminal n’est jamais annoncée', () => {
    expect(reachAlerts([sess({ headless: true, twins: [200], unreachable: { n: 9, since: NOW } })], new Map()).alerts).toHaveLength(0);
  });
});
