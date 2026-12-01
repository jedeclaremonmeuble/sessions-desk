// La mise en production qu'un point attend (src/point-prod.ts) : quand une attente parle de production, de quelle
// pull request il s'agit, son état par rapport à la production en clair, quand le point est prêt, et l'annonce. Avec
// le module « deployments » (src/deployments.ts) pour ce qu'il dit d'une pull request. Aucune commande n'est lancée.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { Deployments } from '../src/deployments.ts';
import { prodAlerts, prodAwaitView, prodPrUrl, prodPrUrls, prodStatus, speaksOfProd, speaksOfRelease, type ProdSeen } from '../src/point-prod.ts';
import type { PrSeen } from '../src/point-prs.ts';
import type { Awaiting } from '../src/point-tickets.ts';
import type { Dashboard } from '../src/state.ts';

const dir = mkdtempSync(join(tmpdir(), 'sd-point-prod-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const REPO = 'https://github.com/acme/shop', OWN = REPO + '/pull/40';
const SID = '11111111-1111-1111-1111-111111111111';
const prs = (m: Record<string, PrSeen>) => (url: string): PrSeen | null => m[url] ?? null;
const prod = (m: Record<string, ProdSeen>) => (url: string): ProdSeen | null => m[url] ?? null;
const MERGED: PrSeen = { state: 'MERGED', mergedAt: 500 };

describe('une attente qui parle de production', () => {
  test('mise en production, déploiement, release ; pas un merge ni un mot qui leur ressemble', () => {
    for (const w of ['mise en production', 'après le déploiement', 'quand #42 sera déployée', 'passage en prod', 'deployed to production', 'release de la PR #42', 'mise en service du lanceur', 'fin du rollout'])
      expect(speaksOfProd(w), w).toBe(true);
    for (const w of ['merge de la PR #42', 'fin du ticket HD-111111', 'le produit livré', 'reproduction du bug', '', 'la fiche déverrouillée']) expect(speaksOfProd(w), w).toBe(false);
  });
  test('la PR : celle que l\'attente cite, même par « #n » seul ; sinon celle de la session', () => {
    expect(prodPrUrl('mise en production de la PR #42', REPO, OWN)).toBe(REPO + '/pull/42');
    // Un « #42 » seul n'est pas compté comme une PR ; mais l'attente vise quelque chose de précis : pas la PR de la session non plus.
    expect(prodPrUrl('quand #42 sera déployée', REPO, OWN)).toBeNull();
    expect(prodPrUrls('mise en production de la carte #10297', REPO, OWN)).toEqual([]);
    expect(prodPrUrl('quand la PR #42 puis #43 seront déployées', REPO, OWN)).toBe(REPO + '/pull/42');
    expect(prodPrUrl('déploiement de https://github.com/acme/api/pull/7', REPO, OWN)).toBe('https://github.com/acme/api/pull/7');
    expect(prodPrUrl('après la mise en production', REPO, OWN)).toBe(OWN);
    expect(prodPrUrl('après la mise en production', REPO, null)).toBeNull();
    expect(prodPrUrl('après la mise en production', null, 'pas une adresse')).toBeNull();
    expect(prodPrUrl('merge de la PR #42', REPO, OWN)).toBeNull();   // pas une mise en production
  });
  test('la PR de la session n’est prise que si l’attente parle d’une MISE en production, pas d’un simple « en prod »', () => {
    for (const w of ['après la mise en production', 'une fois déployée', 'après le déploiement', 'quand ce sera en prod', 'passage en production', 'mise en service', 'mise en ligne du correctif',
      'after the release', 'once deployed', 'when it reaches production', 'fin du rollout']) {
      expect(speaksOfRelease(w), w).toBe(true);
      expect(prodPrUrl(w, REPO, OWN), w).toBe(OWN);
    }
    // « prod » y dit où une AUTRE chose se passe : ce n'est pas la PR de la session que le point attend.
    for (const w of ['relance réussie du script SQL en prod', 'le test en production', 'premier appel réel en prod', 'vérification des données de production', 'a check in production']) {
      expect(speaksOfProd(w), w).toBe(true);
      expect(speaksOfRelease(w), w).toBe(false);
      expect(prodPrUrls(w, REPO, OWN), w).toEqual([]);
    }
    // Une PR citée reste suivie par rapport à la production, quelle que soit la tournure.
    expect(prodPrUrl('la PR #42 en prod', REPO, OWN)).toBe(REPO + '/pull/42');
  });
});

describe('état', () => {
  test('en attente, en bascule, arrivée : seule l\'arrivée après le point est ce qu\'il attendait', () => {
    expect(prodStatus(MERGED, { stage: 'pending', at: 900 }, 400)).toEqual({ status: 'mergée, pas encore en production', done: false });
    expect(prodStatus(MERGED, { stage: 'rolling', at: 900 }, 400)).toEqual({ status: 'en cours de mise en production', done: false });
    expect(prodStatus(MERGED, { stage: 'deployed', at: 900 }, 400)).toEqual({ status: 'en production', done: true });
    expect(prodStatus(MERGED, { stage: 'deployed', at: 900 })).toEqual({ status: 'en production', done: true });
    expect(prodStatus(MERGED, { stage: 'deployed', at: 900 }, 1000)).toEqual({ status: 'en production avant ce point — est-ce la bonne PR ?', done: false });
  });
  test('ni en attente ni dans l\'historique : pas mergée, ou en production sans arrivée constatée', () => {
    const absent: ProdSeen = { stage: 'absent', at: 900, sure: true };
    expect(prodStatus({ state: 'OPEN' }, absent, 400)).toEqual({ status: 'pas encore mergée', done: false });
    expect(prodStatus({ state: 'CLOSED' }, absent, 400)).toEqual({ status: 'fermée sans merge', done: false });
    expect(prodStatus(null, absent, 400)).toEqual({ status: '', done: false });
    // Mergée après le point, et plus en attente au relevé qui suit : elle est en production.
    expect(prodStatus(MERGED, absent, 400)).toEqual({ status: 'en production', done: true });
    // Mergée avant le point : elle y était déjà.
    expect(prodStatus(MERGED, absent, 600)).toEqual({ status: 'déjà en production — est-ce la bonne PR ?', done: false });
    // Rien n'est conclu : relevé plus ancien que le merge, composant d'état inconnu, date de merge pas encore lue.
    expect(prodStatus(MERGED, { stage: 'absent', at: 450, sure: true }, 400)).toEqual({ status: 'mergée', done: false });
    expect(prodStatus(MERGED, { stage: 'absent', at: 900, sure: false }, 400)).toEqual({ status: 'mergée', done: false });
    expect(prodStatus({ state: 'MERGED' }, absent, 400)).toEqual({ status: 'mergée', done: false });
  });
  test('production non suivie pour ce dépôt : l\'état de merge, dit comme tel, jamais prêt', () => {
    expect(prodStatus(MERGED, null, 400)).toEqual({ status: 'mergée — mise en production non suivie', done: false });
    expect(prodStatus({ state: 'OPEN' }, null)).toEqual({ status: 'pas encore mergée — mise en production non suivie', done: false });
    expect(prodStatus(null, null)).toEqual({ status: '', done: false });
  });
  test('ce que l\'état porte sur le point', () => {
    const seen = prs({ [OWN]: MERGED, [REPO + '/pull/42']: { state: 'OPEN' } });
    const where = prod({ [OWN]: { stage: 'deployed', at: 900 }, [REPO + '/pull/42']: { stage: 'absent', at: 900, sure: true } });
    expect(prodAwaitView('après la mise en production', REPO, OWN, seen, where, 400)).toEqual({ ref: 'PR #40', status: 'en production', done: true, at: 900 });
    expect(prodAwaitView('mise en production de la PR #42', REPO, OWN, seen, where, 400)).toEqual({ ref: 'PR #42', status: 'pas encore mergée', done: false, at: 900 });
    expect(prodAwaitView('après la mise en production', null, OWN, seen, where, 400)?.ref).toBe('PR #40');
    expect(prodAwaitView('après la mise en production', REPO, OWN, seen, () => null, 400)).toEqual({ ref: 'PR #40', status: 'mergée — mise en production non suivie', done: false, at: null });
    expect(prodAwaitView('merge de la PR #42', REPO, OWN, seen, where, 400)).toBeNull();
    expect(prodAwaitView('après la mise en production', REPO, null, seen, where, 400)).toBeNull();
  });
});

describe('plusieurs pull requests pour un même point', () => {
  test('toutes celles que l\'attente cite, sinon celle de la session ; prêt quand toutes sont en production', () => {
    expect(prodPrUrls('quand les PR #42 et #43 seront en production', REPO, OWN)).toEqual([REPO + '/pull/42', REPO + '/pull/43']);
    expect(prodPrUrls('après la mise en production', REPO, OWN)).toEqual([OWN]);
    expect(prodPrUrls('après la mise en production', REPO, null)).toEqual([]);
    expect(prodPrUrls('merge of PRs #42 and #43', REPO, OWN)).toEqual([]);
    const seen = prs({ [REPO + '/pull/42']: MERGED, [REPO + '/pull/43']: MERGED });
    const half = prod({ [REPO + '/pull/42']: { stage: 'deployed', at: 900 }, [REPO + '/pull/43']: { stage: 'pending', at: 950 } });
    expect(prodAwaitView('quand les PR #42 et #43 seront en production', REPO, OWN, seen, half, 400)).toEqual({ ref: 'PR #42, #43', status: '1 sur 2 en production', done: false, at: 950,
      parts: [{ ref: 'PR #42', status: 'en production', done: true }, { ref: 'PR #43', status: 'mergée, pas encore en production', done: false }] });
    const all = prod({ [REPO + '/pull/42']: { stage: 'deployed', at: 900 }, [REPO + '/pull/43']: { stage: 'deployed', at: 990 } });
    expect(prodAwaitView('quand les PR #42 et #43 seront en production', REPO, OWN, seen, all, 400)).toMatchObject({ status: 'toutes en production', done: true, at: 990 });
    const aw: Awaiting[] = [{ sessionId: SID, pointId: 'p1', text: 'Allumer le réglage', wait: 'quand les PR #42 et #43 seront en production', since: 400 }];
    expect(prodAlerts(aw, () => REPO, () => OWN, seen, half, () => 'Boutique')).toEqual([]);
    expect(prodAlerts(aw, () => REPO, () => OWN, seen, all, () => 'Boutique').map((x) => [x.key, x.alert.title])).toEqual([[`${SID}|p1|prod|${REPO}/pull/42,${REPO}/pull/43`, '📌 PR #42, #43 : toutes en production — Boutique']]);
  });
});

describe('annonce', () => {
  test('les points dont la PR est en production, avec une clé à eux ; pas ceux qui attendent d\'abord un ticket', () => {
    const aw: Awaiting[] = [
      { sessionId: SID, pointId: 'p1', text: 'Vérifier la requête', wait: 'après la mise en production', since: 400 },
      { sessionId: SID, pointId: 'p2', text: 'Allumer le réglage', wait: 'quand #42 sera déployée', since: 400 },
      { sessionId: SID, pointId: 'p3', text: 'Relancer la carte', wait: 'fin du ticket HD-111111 puis mise en production', since: 400 },
      { sessionId: SID, pointId: 'p4', text: 'Purger', wait: 'merge de la PR #40', since: 400 },
    ];
    const items = prodAlerts(aw, () => REPO, () => OWN, prs({ [OWN]: MERGED, [REPO + '/pull/42']: MERGED }),
      prod({ [OWN]: { stage: 'deployed', at: 900 }, [REPO + '/pull/42']: { stage: 'pending', at: 900 } }), () => 'Boutique', (a) => a.wait.includes('HD-'));
    expect(items).toEqual([{ key: `${SID}|p1|prod|${OWN}`, alert: { sessionId: SID, ref: 'PR #40', title: '📌 PR #40 : en production — Boutique', text: 'Un point peut être repris : Vérifier la requête' } }]);
  });
});

describe('ce que le module « deployments » dit d\'une pull request', () => {
  const at = 1_795_000_000;   // secondes
  const dep = (name: string, reading: unknown, kept?: unknown): Deployments => {
    const file = join(dir, `${name}.json`), state = join(dir, `${name}-state.json`);
    writeFileSync(file, JSON.stringify(reading));
    if (kept) writeFileSync(state, JSON.stringify(kept));
    return new Deployments({ cfg: { modules: { deployments: { file } }, ui: { prUrl: '' }, suffix: '' }, sf: () => state } as unknown as Dashboard);
  };
  const reading = (o: Record<string, unknown> = {}) => ({ at, repo: REPO, components: [{ name: 'api', sha: 'aaaaaaa', rolledOut: true, pending: 1 }],
    pending: [{ sha: 'bbbbbbb', title: 'feat: x (#42)', pr: 42 }], ...o });
  const kept = { at: at * 1000 - 60_000, pending: [], rolling: [{ sha: 'ccccccc', title: 'fix: y (#43)', pr: 43, components: [] }],
    recent: [{ sha: 'ddddddd', title: 'fix: z (#40)', pr: 40, components: [], deployedAt: (at - 3600) * 1000 }] };
  test('en attente, arrivée, absente ; rien pour un autre dépôt', () => {
    const d = dep('a', reading({ at: at - 120 }), kept);   // relevé pas plus récent que l'état gardé : rien ne bouge
    expect(d.stageOf(REPO + '/pull/42')).toEqual({ stage: 'pending', at: (at - 120) * 1000 });
    expect(d.stageOf(REPO + '/pull/43')).toEqual({ stage: 'rolling', at: (at - 120) * 1000 });
    expect(d.stageOf(OWN)).toEqual({ stage: 'deployed', at: (at - 3600) * 1000 });
    expect(d.stageOf(REPO + '/pull/7')).toEqual({ stage: 'absent', at: (at - 120) * 1000, sure: true });
    expect(d.stageOf('https://github.com/acme/api/pull/42')).toBeNull();
    expect(d.stageOf(REPO)).toBeNull();
  });
  test('un composant d\'état inconnu : une absence ne prouve rien ; relevé en erreur ou sans liste : rien', () => {
    expect(dep('b', reading({ components: [{ name: 'api', sha: 'aaaaaaa', rolledOut: true, pending: null }] })).stageOf(REPO + '/pull/7')).toMatchObject({ stage: 'absent', sure: false });
    expect(dep('c', reading({ error: 'lecture impossible' })).stageOf(REPO + '/pull/42')).toBeNull();
    expect(dep('d', { at, repo: REPO, components: [{ name: 'api', sha: 'aaaaaaa', rolledOut: true, pending: 0 }] }).stageOf(REPO + '/pull/42')).toBeNull();
  });
});
