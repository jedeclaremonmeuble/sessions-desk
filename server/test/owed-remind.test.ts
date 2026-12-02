// Rappel d'une réponse attendue (src/owed-remind.ts) : qui est rappelé, quand, et ce qui l'empêche.
import { describe, expect, test } from 'vitest';
import { owedReminders } from '../src/owed-remind.ts';
import { parseDelays } from '../src/modules.ts';
import type { Session } from '../src/state.ts';

const NOW = 1_800_000_000_000, MIN = 60_000, DELAY = 120 * MIN;
const SID = '11111111-1111-1111-1111-111111111111';
/** Tour fini il y a 2 h pile, lue, dernier message qui demande quelque chose. */
const sess = (o: Partial<Session> & Record<string, unknown> = {}): Session => ({
  pid: 101, sessionId: SID, title: 'Chantier A', status: 'idle', headless: false, done: false, askVerdict: { v: true },
  statusSince: NOW - DELAY, reply: 'Je lance ?', name: null, cwd: null, ...o,
}) as Session;
const due = (s: Session, o: { seen?: Map<string, number>; off?: Map<string, number>; snoozed?: Set<string>; delay?: number; prev?: number; now?: number } = {}) =>
  owedReminders([s], o.seen ?? new Map(), o.off ?? new Map(), o.snoozed ?? new Set(), o.delay ?? DELAY, o.prev ?? NOW - 2000, o.now ?? NOW).length === 1;

describe('owedReminders', () => {
  test('échéance franchie entre deux passes : rappelée, une seule fois', () => {
    expect(due(sess())).toBe(true);
    expect(due(sess(), { prev: NOW, now: NOW + 2000 })).toBe(false);          // passe suivante : déjà partie
    expect(due(sess({ statusSince: NOW - DELAY + 5000 }))).toBe(false);       // pas encore
  });
  test('première passe après un démarrage, ou réglage éteint : rien', () => {
    expect(due(sess(), { prev: 0 })).toBe(false);
    expect(due(sess(), { delay: 0 })).toBe(false);
  });
  test('le délai repart de la dernière lecture', () => {
    const seen = new Map([[SID, NOW - 10 * MIN]]);
    expect(due(sess(), { seen })).toBe(false);
    expect(due(sess(), { seen, prev: NOW + 110 * MIN - 2000, now: NOW + 110 * MIN })).toBe(true);
  });
  test('non lue, au travail, automate, verdict « non » ou pas encore rendu, sans juge : rien', () => {
    for (const o of [{ done: true }, { status: 'busy' }, { headless: true }, { askVerdict: { v: false } }, { askVerdict: null }]) expect(due(sess(o)), JSON.stringify(o)).toBe(false);
    const { askVerdict: _v, ...bare } = sess() as Session & { askVerdict?: unknown };
    expect(due(bare as Session)).toBe(false);
  });
  test('réponse écartée à la main, ou session remise à plus tard : rien', () => {
    expect(due(sess(), { off: new Map([[SID, NOW - MIN]]) })).toBe(false);
    expect(due(sess(), { snoozed: new Set([SID]) })).toBe(false);
  });
});

describe('réglage delays.notifyOwedAfterMinutes', () => {
  test('de 0 à 7 jours ; hors bornes : ignoré', () => {
    expect(parseDelays({ delays: { notifyOwedAfterMinutes: 120 } })).toEqual({ notifyOwedAfterMinutes: 120 });
    expect(parseDelays({ delays: { notifyOwedAfterMinutes: 0 } })).toEqual({ notifyOwedAfterMinutes: 0 });
    for (const v of [-1, 7 * 24 * 60 + 1, '60', null]) expect(parseDelays({ delays: { notifyOwedAfterMinutes: v } })).toEqual({});
  });
});
