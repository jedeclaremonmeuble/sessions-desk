// Session remise à plus tard (src/snooze.ts) : le sort d'une remise, l'heure de retour admise, la liste gardée sur
// disque, la passe du serveur. Sans serveur ni pilote.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import type { Session } from '../src/state.ts';
import { SNOOZE_MAX_MS, Snoozes, snoozePass, snoozeStep, snoozeUntil } from '../src/snooze.ts';

const NOW = 1_800_000_000_000, MIN = 60_000;
const SID = '11111111-1111-1111-1111-111111111111', SID2 = '22222222-2222-2222-2222-222222222222';
const dir = mkdtempSync(join(tmpdir(), 'sd-snooze-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const SINCE = NOW - 20 * MIN;
const sess = (o: Partial<Session> & Record<string, unknown> = {}): Session => ({
  pid: 101, sessionId: SID, title: 'Chantier A', status: 'idle', headless: false, statusSince: SINCE, reply: null, name: null, cwd: null, ...o,
}) as Session;

describe('snoozeStep', () => {
  test('au repos, pas bougée : gardée jusqu’à l’heure, réveillée ensuite', () => {
    expect(snoozeStep({ until: NOW + MIN, since: SINCE }, sess(), NOW)).toBe('keep');
    expect(snoozeStep({ until: NOW, since: SINCE }, sess(), NOW)).toBe('wake');
    expect(snoozeStep({ until: NOW - MIN, since: SINCE }, sess(), NOW)).toBe('wake');
  });
  test('fermée, au travail, automate, ou tour suivant déjà fini : la remise tombe', () => {
    const z = { until: NOW + MIN, since: SINCE };
    expect(snoozeStep(z, undefined, NOW)).toBe('drop');
    expect(snoozeStep(z, sess({ status: 'busy' }), NOW)).toBe('drop');
    expect(snoozeStep(z, sess({ headless: true }), NOW)).toBe('drop');
    expect(snoozeStep(z, sess({ statusSince: SINCE + MIN }), NOW)).toBe('drop');
  });
});

describe('snoozeUntil', () => {
  test('après maintenant, à 14 jours au plus', () => {
    expect(snoozeUntil(NOW + MIN, NOW)).toBe(NOW + MIN);
    expect(snoozeUntil(NOW + SNOOZE_MAX_MS, NOW)).toBe(NOW + SNOOZE_MAX_MS);
    for (const u of [NOW, NOW - 1, NOW + SNOOZE_MAX_MS + 1, '5', null, NaN]) expect(snoozeUntil(u, NOW), String(u)).toBeNull();
  });
});

describe('Snoozes', () => {
  test('posée, relue du disque, retirée ; identifiant mal formé refusé', () => {
    const file = join(dir, 'a.json'), a = new Snoozes(file);
    expect(a.set(SID, { until: NOW + MIN, since: SINCE })).toBe(true);
    expect(a.set('pas-un-id', { until: NOW + MIN, since: SINCE })).toBe(false);
    expect(new Snoozes(file).view()).toEqual({ [SID]: { until: NOW + MIN } });
    expect(a.drop(SID)).toBe(true); expect(a.drop(SID)).toBe(false);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({});
  });
  test('fichier abîmé : les entrées valides seulement', () => {
    const file = join(dir, 'b.json');
    writeFileSync(file, JSON.stringify({ [SID]: { until: NOW, since: SINCE }, [SID2]: { until: 'demain' }, x: { until: 1, since: 1 } }));
    expect(Object.keys(new Snoozes(file).view())).toEqual([SID]);
  });
});

describe('snoozePass', () => {
  test('réveille celles dont l’heure est passée, laisse tomber celles qui ont bougé, garde les autres', () => {
    const SID3 = '33333333-3333-3333-3333-333333333333';
    const r = snoozePass([[SID, { until: NOW - 1, since: SINCE }], [SID2, { until: NOW + MIN, since: SINCE }], [SID3, { until: NOW + MIN, since: SINCE }]],
      [sess(), sess({ sessionId: SID2 }), sess({ sessionId: SID3, status: 'busy' })], NOW);
    expect(r.wake.map((s) => s.sessionId)).toEqual([SID]);
    expect(r.drop).toEqual([SID3]);
  });
});
