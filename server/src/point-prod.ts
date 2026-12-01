// LA MISE EN PRODUCTION QU'UN POINT ATTEND — « vérifier la requête après la mise en production », « quand #42 sera
// déployée » : après le ticket (point-tickets.ts) et le merge d'une pull request (point-prs.ts), le troisième
// événement qu'un point resté ouvert attend souvent. Quand ce dont il dépend (`wait`, points.ts) parle de production
// ou de déploiement, le point porte l'état de SA pull request par rapport à la production, et il est annoncé UNE
// fois quand elle y est.
//
// Quelle pull request : celle que l'attente cite (adresse, « PR #42 » — un « #42 » seul ne compte pas, point-prs.ts),
// sinon celle de la session elle-même (« après la mise en production », sans numéro, c'est la sienne) — seulement
// quand l'attente parle bien d'une MISE en production : « relance du script en prod » attend autre chose.
// D'où vient l'état : du module « deployments » (deployments.ts), qui sait pour un dépôt ce qui attend la
// production, ce qui y bascule, et ce qui vient d'y arriver. Rien n'est lu ici. Une pull request d'un autre dépôt
// que celui du relevé, ou un poste sans ce module : le point dit son état de merge et que la production n'est pas
// suivie, et n'est jamais tenu pour prêt.
//
// Ce qui vaut « prêt » : la pull request est arrivée en production APRÈS que le point a été noté. Arrivée avant, ce
// n'est pas ce qu'il attendait (même garde que pour le merge). Arrivée que le serveur n'a pas constatée (elle n'est
// ni en attente ni dans l'historique) : elle est en production ; c'est prêt si elle a été mergée après le point.
import { T } from './i18n.ts';
import { awaitedPrList, awaitedPrUrls, joinAwaits, looseNumber, prShort, repoOfPr, type PrSeen } from './point-prs.ts';
import type { AwaitAlert, AwaitView, Awaiting } from './point-tickets.ts';

/** Où en est une pull request par rapport à la production, d'après le relevé (Deployments.stageOf) :
 *  `pending` — mergée, pas encore en production ; `rolling` — en cours de bascule ; `deployed` — arrivée constatée à
 *  `at` ; `absent` — ni en attente ni dans l'historique, relevé de `at` (`sure` faux : un composant d'état inconnu). */
export interface ProdSeen { stage: 'pending' | 'rolling' | 'deployed' | 'absent'; at: number; sure?: boolean }

const PROD = /(?<![\p{L}\d])(?:prod(?:uction)?|déploy\p{L}*|deploy\p{L}*|déploiements?|deployments?|mises? en (?:service|ligne)|mis en (?:service|ligne)|release[ds]?|rollout|go[- ]live)(?![\p{L}\d])/iu;
/** L'attente parle-t-elle d'une mise en production ? Pur : testé. */
export const speaksOfProd = (wait: string): boolean => PROD.test(wait);
/** L'attente parle-t-elle d'une MISE en production — l'événement, pas le lieu ? « après la mise en production »,
 *  « une fois déployée », « quand ce sera en prod » : oui. « relance du script SQL en prod », « le test en
 *  production » : non, « prod » y dit seulement où une autre chose se passe. C'est ce qui permet de prendre la PR de
 *  la session quand l'attente n'en cite aucune. Pur : testé. */
const RELEASE = /(?<![\p{L}\d])(?:(?:mises?|mis|passages?|passée?s?|arrivée?s?|livraisons?|livrée?s?|sera|seront) en prod(?:uction)?|mises? en (?:service|ligne)|mis en (?:service|ligne)|déploy\p{L}*|deploy\p{L}*|déploiements?|deployments?|release[ds]?|rollout|go[- ]live|(?:reach(?:es|ed)?|goes to|released to|shipped to|live in) prod(?:uction)?)(?![\p{L}\d])/iu;
export const speaksOfRelease = (wait: string): boolean => RELEASE.test(wait);

/** La pull request dont un point attend la mise en production : celle que l'attente cite, sinon celle de la
 *  session ; null si l'attente ne parle pas de production, ou sans pull request connue. Pur : testé. */
export function prodPrUrl(wait: string, repo: string | null, ownPr: string | null): string | null { return prodPrUrls(wait, repo, ownPr)[0] ?? null; }
/** Toutes celles que l'attente cite (« quand les PR #42 et #43 seront en production »), sinon celle de la session —
 *  mais celle-ci seulement quand l'attente parle d'une MISE en production (speaksOfRelease) : « relance du script en
 *  prod » attend autre chose que la PR de la session. Et jamais si l'attente porte un « #n » seul, qui ne compte pas
 *  comme une PR (point-prs.ts) mais dit qu'elle vise quelque chose de précis : rien n'est alors suivi, plutôt que la
 *  mauvaise PR. Pur : testé. */
export function prodPrUrls(wait: string, repo: string | null, ownPr: string | null): string[] {
  if (!speaksOfProd(wait)) return [];
  const cited = awaitedPrUrls(wait, repo);
  if (cited.length) return cited;
  return speaksOfRelease(wait) && !looseNumber(wait) && !awaitedPrList(wait).length && repoOfPr(ownPr) ? [ownPr!] : [];
}
/** L'état en clair, et si le point peut être repris. `prod` null : production non suivie pour ce dépôt. Pur : testé. */
export function prodStatus(pr: PrSeen | null | undefined, prod: ProdSeen | null | undefined, since = 0): { status: string; done: boolean } {
  const state = String(pr?.state ?? '').toUpperCase(), merged = typeof pr?.mergedAt === 'number' ? pr.mergedAt : null;
  if (!prod) {
    const base = state === 'MERGED' ? T('mergée', 'merged') : state === 'OPEN' ? T('pas encore mergée', 'not merged yet') : state === 'CLOSED' ? T('fermée sans merge', 'closed without merging') : '';
    return { status: base ? base + T(' — mise en production non suivie', ' — production not followed') : '', done: false };
  }
  if (prod.stage === 'pending') return { status: T('mergée, pas encore en production', 'merged, not in production yet'), done: false };
  if (prod.stage === 'rolling') return { status: T('en cours de mise en production', 'being rolled out'), done: false };
  if (prod.stage === 'deployed') {
    if (since > 0 && prod.at < since) return { status: T('en production avant ce point — est-ce la bonne PR ?', 'in production before this point — is it the right PR?'), done: false };
    return { status: T('en production', 'in production'), done: true };
  }
  // Ni en attente ni dans l'historique : pas mergée (elle n'est sur la branche principale nulle part), ou en
  // production sans que son arrivée ait été constatée.
  if (state === 'OPEN') return { status: T('pas encore mergée', 'not merged yet'), done: false };
  if (state === 'CLOSED') return { status: T('fermée sans merge', 'closed without merging'), done: false };
  if (state !== 'MERGED' || merged === null || prod.sure === false || merged >= prod.at) return { status: state === 'MERGED' ? T('mergée', 'merged') : '', done: false };
  if (since > 0 && merged < since) return { status: T('déjà en production — est-ce la bonne PR ?', 'already in production — is it the right PR?'), done: false };
  return { status: T('en production', 'in production'), done: true };
}
/** Ce que la page reçoit pour un point qui attend une mise en production ; null s'il n'en attend pas (ou sans pull
 *  request connue). Pur : testé. */
export function prodAwaitView(wait: string, repo: string | null, ownPr: string | null, seen: (url: string) => PrSeen | null | undefined,
    prodOf: (url: string) => ProdSeen | null | undefined, since = 0): AwaitView | null {
  const urls = prodPrUrls(wait, repo, ownPr), home = repo ?? repoOfPr(ownPr), shorts = urls.map((u) => prShort(u, home));
  const stages = urls.map((u) => prodOf(u)), at = stages.reduce<number | null>((m, s) => (s && (m === null || s.at > m) ? s.at : m), null);
  return joinAwaits(urls.map((u, i) => ({ ref: 'PR ' + shorts[i], ...prodStatus(seen(u), stages[i], since) })), shorts, at,
    T('toutes en production', 'all in production'), (k, n) => T(`${k} sur ${n} en production`, `${k} of ${n} in production`));
}
/** Les points dont la pull request est en production, avec la clé qui les fait annoncer une seule fois
 *  (PointTickets.once). `skip` : ce point attend d'abord un ticket. Pur : testé. */
export function prodAlerts(awaiting: readonly Awaiting[], repoOf: (sessionId: string) => string | null, ownPrOf: (sessionId: string) => string | null,
    seen: (url: string) => PrSeen | null | undefined, prodOf: (url: string) => ProdSeen | null | undefined,
    titleOf: (sessionId: string) => string | null, skip: (a: Awaiting) => boolean = () => false): { key: string; alert: AwaitAlert }[] {
  const out: { key: string; alert: AwaitAlert }[] = [];
  for (const a of awaiting) {
    if (skip(a)) continue;
    const repo = repoOf(a.sessionId), own = ownPrOf(a.sessionId), urls = prodPrUrls(a.wait, repo, own); if (!urls.length) continue;
    const v = prodAwaitView(a.wait, repo, own, seen, prodOf, a.since ?? 0); if (!v || !v.done) continue;
    const label = titleOf(a.sessionId) ?? a.sessionId.slice(0, 8);
    out.push({ key: `${a.sessionId}|${a.pointId}|prod|${urls.join(',')}`, alert: { sessionId: a.sessionId, ref: v.ref, title: `📌 ${v.ref} : ${v.status} — ${label}`, text: T(`Un point peut être repris : ${a.text}`, `A point can be resumed: ${a.text}`) } });
  }
  return out;
}
