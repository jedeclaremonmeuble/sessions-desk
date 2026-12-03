// La pull request qu'un point attend (src/point-prs.ts) : quelle PR cite ce dont un point dépend, dans quel dépôt la
// chercher, son état en clair, ce que l'état porte sur le point, et l'annonce — une seule fois, avec la mémoire des
// tickets — quand elle est mergée. Aucune commande n'est lancée : l'état des PR est fourni par le test.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { awaitedPr, awaitedPrList, awaitedPrUrl, awaitedPrUrls, looseNumber, MAX_PRS, prAlerts, prAwaitView, prStatus, repoOfPr, type PrSeen } from '../src/point-prs.ts';
import { PointTickets, type Awaiting } from '../src/point-tickets.ts';
import { prRefreshDue } from '../src/gitpr.ts';

const dir = mkdtempSync(join(tmpdir(), 'sd-point-prs-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const REPO = 'https://github.com/acme/shop';
const SID = '11111111-1111-1111-1111-111111111111';
const seenAs = (m: Record<string, PrSeen>) => (url: string): PrSeen | null => m[url] ?? null;

describe('la PR que cite une attente', () => {
  test('par son adresse ou par son numéro après le mot — pas par « #n » seul, même quand l\'attente parle de merge', () => {
    expect(awaitedPr('merge de https://github.com/acme/api/pull/42 par une autre session')).toEqual({ url: 'https://github.com/acme/api/pull/42' });
    for (const w of ['merge de la PR #42', 'la PR 42 mergée', 'PR#42', 'pull request n° 42', 'relecture de la pull-request 42', 'the PRs #42 and #43 merged']) expect(awaitedPr(w), w).toEqual({ number: 42 });
  });
  test('un « #n » seul ne compte que s’il suit une PR dans une énumération', () => {
    // Seul, même quand l'attente parle de merge : il désigne trop souvent autre chose.
    for (const w of ['après le merge de #42', '#42 fusionnée', 'merges of #42 and #43', 'merge de la branche puis #42']) expect(awaitedPrList(w), w).toEqual([]);
    // À la suite d'une PR : il en est une.
    expect(awaitedPrList('merge des PR #42 et #43')).toEqual([{ number: 42 }, { number: 43 }]);
    expect(awaitedPrList('PR #42, #43 puis #44')).toEqual([{ number: 42 }, { number: 43 }, { number: 44 }]);
    expect(awaitedPrList('the PRs #42 and #43 merged')).toEqual([{ number: 42 }, { number: 43 }]);
    expect(awaitedPrList('merge de https://github.com/acme/api/pull/7 / #43')).toEqual([{ url: 'https://github.com/acme/api/pull/7' }, { number: 43 }]);
    // Un seul mot entre « PR » et le « #n » — le nom du dépôt — reste une PR ; plusieurs mots, non.
    expect(awaitedPrList('merge de la PR shop #42')).toEqual([{ number: 42 }]);
    expect(awaitedPrList('merge des PR acme-api #42 et #43')).toEqual([{ number: 42 }, { number: 43 }]);
    expect(awaitedPrList('sessions des PR fusionnées juste avant #42')).toEqual([]);
    expect(awaitedPrList('PR shop 42')).toEqual([]);   // sans « # », un mot puis un nombre ne dit rien
    // Dès qu'autre chose s'intercale, l'énumération est finie.
    expect(awaitedPrList('la PR #42 puis la carte #10297')).toEqual([{ number: 42 }]);
    expect(awaitedPrList('PR #42 mergée, et #43 relue')).toEqual([{ number: 42 }]);
    expect(awaitedPrList('PR #42 (voir #43)')).toEqual([{ number: 42 }]);
    // Ce que la mise en production en retient : un « #n » laissé de côté.
    expect(looseNumber('quand #42 sera déployée')).toBe(true);
    expect(looseNumber('la PR #42 puis la carte #10297')).toBe(true);
    expect(looseNumber('merge des PR #42 et #43')).toBe(false);
    expect(looseNumber('après la mise en production')).toBe(false);
  });
  test('un numéro qui n\'est pas une PR ne compte pas', () => {
    for (const w of ['la carte #10297 relancée', 'fin du ticket HD-111111', 'la fiche déverrouillée', '', 'le SPRINT 42', 'APR 42', 'merge de la branche', 'PR #1234567']) expect(awaitedPr(w), w).toBeNull();
  });
  test('son adresse : telle quelle, ou dans le dépôt de la session ; sans dépôt connu, rien', () => {
    expect(awaitedPrUrl('merge de https://github.com/acme/api/pull/42', REPO)).toBe('https://github.com/acme/api/pull/42');
    expect(awaitedPrUrl('merge de la PR #42', REPO)).toBe(REPO + '/pull/42');
    expect(awaitedPrUrl('merge de la PR #42', null)).toBeNull();
    expect(awaitedPrUrl('merge de la PR #42', 'https://example.com/acme/shop')).toBeNull();
    expect(awaitedPrUrl('la fiche déverrouillée', REPO)).toBeNull();
    expect(repoOfPr(REPO + '/pull/7')).toBe(REPO);
    for (const u of [null, undefined, '', REPO, REPO + '/issues/7']) expect(repoOfPr(u), String(u)).toBeNull();
  });
});

describe('état', () => {
  test('en clair ; seule une PR mergée est ce que le point attendait', () => {
    expect(prStatus({ state: 'MERGED', mergedAt: 500 })).toEqual({ status: 'mergée', done: true });
    expect(prStatus({ state: 'MERGED', mergedAt: 500 }, 400)).toEqual({ status: 'mergée', done: true });
    // Mergée avant que le point soit noté : ce n'est pas ce qu'il attendait (un numéro cherché dans le mauvais dépôt).
    expect(prStatus({ state: 'MERGED', mergedAt: 500 }, 600)).toEqual({ status: 'mergée avant ce point — est-ce la bonne PR ?', done: false });
    // Date de merge pas encore lue : l'état se montre, rien n'est conclu.
    expect(prStatus({ state: 'MERGED' }, 400)).toEqual({ status: 'mergée', done: false });
    expect(prStatus({ state: 'MERGED', mergedAt: null })).toEqual({ status: 'mergée', done: false });
    expect(prStatus({ state: 'open', draft: false })).toEqual({ status: 'ouverte', done: false });
    expect(prStatus({ state: 'OPEN', draft: true })).toEqual({ status: 'brouillon', done: false });
    expect(prStatus({ state: 'CLOSED' })).toEqual({ status: 'fermée sans merge', done: false });
    for (const s of [null, undefined, {}, { state: null }]) expect(prStatus(s)).toEqual({ status: '', done: false });
  });
  test('ce que l\'état porte sur le point : la référence courte dans le dépôt de la session, longue ailleurs', () => {
    const seen = seenAs({ [REPO + '/pull/42']: { state: 'OPEN' }, 'https://github.com/acme/api/pull/7': { state: 'MERGED', mergedAt: 500 } });
    expect(prAwaitView('merge de la PR #42', REPO, seen)).toEqual({ ref: 'PR #42', status: 'ouverte', done: false, at: null });
    expect(prAwaitView('merge de https://github.com/acme/api/pull/7', REPO, seen)).toEqual({ ref: 'PR acme/api#7', status: 'mergée', done: true, at: null });
    expect(prAwaitView('merge de https://github.com/acme/api/pull/7', null, seen)).toEqual({ ref: 'PR acme/api#7', status: 'mergée', done: true, at: null });
    expect(prAwaitView('merge de la PR #43', REPO, seen)).toEqual({ ref: 'PR #43', status: '', done: false, at: null });   // pas encore lue
    expect(prAwaitView('merge de la PR #42', null, seen)).toBeNull();
    expect(prAwaitView('la fiche déverrouillée', REPO, seen)).toBeNull();
  });
});

describe('plusieurs pull requests pour un même point', () => {
  test('toutes celles que l\'attente cite, dans l\'ordre, sans doublon, six au plus', () => {
    expect(awaitedPrList('merge of PRs #42 and #43')).toEqual([{ number: 42 }, { number: 43 }]);
    expect(awaitedPrList('merge des PR #43, #42 puis de la PR 42')).toEqual([{ number: 43 }, { number: 42 }]);
    expect(awaitedPrList('merge de https://github.com/acme/api/pull/7 et de la PR #42')).toEqual([{ url: 'https://github.com/acme/api/pull/7' }, { number: 42 }]);
    expect(awaitedPrList('la carte #10297 et la fiche #5')).toEqual([]);
    expect(awaitedPrList('merge des PR ' + Array.from({ length: 9 }, (_, i) => `#${i + 1}`).join(', '))).toHaveLength(MAX_PRS);
    expect(awaitedPrList('')).toEqual([]);
  });
  test('leurs adresses : un numéro sans dépôt connu tombe, une adresse reste', () => {
    expect(awaitedPrUrls('merge of PRs #42 and #43', REPO)).toEqual([REPO + '/pull/42', REPO + '/pull/43']);
    expect(awaitedPrUrls('merge de https://github.com/acme/api/pull/7 et de la PR #42', null)).toEqual(['https://github.com/acme/api/pull/7']);
    expect(awaitedPrUrls(`merge de la PR #42 (${REPO}/pull/42)`, REPO)).toEqual([REPO + '/pull/42']);
    expect(awaitedPrUrls('la fiche déverrouillée', REPO)).toEqual([]);
  });
  test('le point porte l\'état de chacune ; il est prêt quand toutes sont mergées après lui', () => {
    const seen = seenAs({ [REPO + '/pull/42']: { state: 'MERGED', mergedAt: 500 }, [REPO + '/pull/43']: { state: 'OPEN' } });
    expect(prAwaitView('merge of PRs #42 and #43', REPO, seen, 400)).toEqual({ ref: 'PR #42, #43', status: '1 sur 2 mergées', done: false, at: null,
      parts: [{ ref: 'PR #42', status: 'mergée', done: true }, { ref: 'PR #43', status: 'ouverte', done: false }] });
    const both = seenAs({ [REPO + '/pull/42']: { state: 'MERGED', mergedAt: 500 }, [REPO + '/pull/43']: { state: 'MERGED', mergedAt: 700 } });
    expect(prAwaitView('merge of PRs #42 and #43', REPO, both, 400)).toMatchObject({ ref: 'PR #42, #43', status: 'toutes mergées', done: true });
    // L'une d'elles mergée avant le point : pas prêt.
    expect(prAwaitView('merge of PRs #42 and #43', REPO, both, 600)).toMatchObject({ status: '1 sur 2 mergées', done: false });
    // Une seule PR : la vue d'avant, sans parties.
    expect(prAwaitView('merge de la PR #42', REPO, both, 400)).toEqual({ ref: 'PR #42', status: 'mergée', done: true, at: null });
  });
  test('une seule annonce, quand la dernière est mergée', () => {
    const aw: Awaiting[] = [{ sessionId: SID, pointId: 'p1', text: 'Vérifier le bandeau', wait: 'merge of PRs #42 and #43', since: 400 }];
    const one = seenAs({ [REPO + '/pull/42']: { state: 'MERGED', mergedAt: 500 }, [REPO + '/pull/43']: { state: 'OPEN' } });
    expect(prAlerts(aw, () => REPO, one, () => 'Boutique')).toEqual([]);
    const both = seenAs({ [REPO + '/pull/42']: { state: 'MERGED', mergedAt: 500 }, [REPO + '/pull/43']: { state: 'MERGED', mergedAt: 700 } });
    expect(prAlerts(aw, () => REPO, both, () => 'Boutique')).toEqual([{ key: `${SID}|p1|${REPO}/pull/42,${REPO}/pull/43`,
      alert: { sessionId: SID, ref: 'PR #42, #43', title: '📌 PR #42, #43 : toutes mergées — Boutique', text: 'Un point peut être repris : Vérifier le bandeau' } }]);
  });
});

describe('annonce', () => {
  const aw: Awaiting[] = [
    { sessionId: SID, pointId: 'p1', text: 'Ré-appliquer le réglage', wait: 'merge de la PR #42' },
    { sessionId: SID, pointId: 'p2', text: 'Purger le worktree', wait: 'merge de la PR #43' },
    { sessionId: SID, pointId: 'p3', text: 'Relancer la carte', wait: 'fin du ticket HD-111111 puis merge de la PR #42' },
    { sessionId: '22222222-2222-2222-2222-222222222222', pointId: 'p4', text: 'Sans dépôt', wait: 'merge de la PR #42' },
  ];
  const repoOf = (id: string): string | null => (id === SID ? REPO : null);
  const title = (id: string): string | null => (id === SID ? 'Boutique' : null);
  test('les points dont la PR est mergée, hors ceux qui attendent d\'abord un ticket ou dont le dépôt n\'est pas connu', () => {
    const items = prAlerts(aw, repoOf, seenAs({ [REPO + '/pull/42']: { state: 'MERGED', mergedAt: 500 }, [REPO + '/pull/43']: { state: 'OPEN' } }), title, (a) => a.wait.includes('HD-'));
    expect(items).toEqual([{ key: `${SID}|p1|${REPO}/pull/42`, alert: { sessionId: SID, ref: 'PR #42', title: '📌 PR #42 : mergée — Boutique', text: 'Un point peut être repris : Ré-appliquer le réglage' } }]);
    expect(prAlerts(aw, repoOf, seenAs({}), title)).toEqual([]);
    // Une PR mergée avant que le point soit noté, ou dont la date de merge n'est pas encore lue, n'est pas annoncée.
    const merged = seenAs({ [REPO + '/pull/42']: { state: 'MERGED', mergedAt: 500 } });
    expect(prAlerts([{ ...aw[0]!, since: 600 }], repoOf, merged, title)).toEqual([]);
    expect(prAlerts([{ ...aw[0]!, since: 400 }], repoOf, merged, title)).toHaveLength(1);
    expect(prAlerts([{ ...aw[0]!, since: 400 }], repoOf, seenAs({ [REPO + '/pull/42']: { state: 'MERGED' } }), title)).toEqual([]);
  });
  test('une PR attendue déjà mergée est redemandée une fois, pour sa date de merge ; les autres états définitifs jamais', () => {
    expect(prRefreshDue(undefined, false)).toBe(true);
    expect(prRefreshDue({ state: 'OPEN' }, false)).toBe(true);
    expect(prRefreshDue({ state: 'CLOSED', title: 'x' }, true)).toBe(false);
    expect(prRefreshDue({ state: 'MERGED', title: 'x' }, false)).toBe(false);
    expect(prRefreshDue({ state: 'MERGED' }, true)).toBe(true);
    expect(prRefreshDue({ state: 'MERGED', mergedAt: null }, true)).toBe(true);
    expect(prRefreshDue({ state: 'merged', mergedAt: 500, title: null }, true)).toBe(false);
  });
  test('chaque point une seule fois, même après un redémarrage', () => {
    const file = join(dir, 'told.json'), seen = seenAs({ [REPO + '/pull/42']: { state: 'MERGED', mergedAt: 500 } });
    const items = prAlerts(aw.slice(0, 2), repoOf, seen, title);
    const t = new PointTickets(file);
    expect(t.once(5, items).map((a) => a.ref)).toEqual(['PR #42']);
    expect(t.once(6, items)).toEqual([]);
    expect(new PointTickets(file).once(7, items)).toEqual([]);
  });
});
