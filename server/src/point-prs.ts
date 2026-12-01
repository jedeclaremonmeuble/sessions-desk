// LA PULL REQUEST QU'UN POINT ATTEND — « ré-appliquer le réglage après le merge de la PR #42 » : comme pour un ticket
// (point-tickets.ts), le point reste ouvert et personne ne regarde la PR. Quand ce dont un point resté ouvert dépend
// (`wait`, points.ts) cite une pull request, son état est joint au point, et le point est annoncé UNE fois quand elle
// est mergée.
//
// Rien n'est lu ici : l'état des PR est celui que le serveur tient déjà (`Dashboard.prState`, relu par `gh` toutes
// les 5 minutes — gitpr.ts) ; les PR attendues s'ajoutent à celles des sessions. GitHub seulement, comme lui.
// Une PR citée par son adresse est prise telle quelle. Citée par son numéro (« PR #42 », « #42 » quand l'attente
// parle de merge ou de PR), elle est cherchée dans le dépôt de la session : celui de sa propre PR, sinon celui du
// dossier où elle travaille. Sans dépôt connu, le point n'attend rien de lisible. Un ticket cité dans la même attente
// passe devant.
import { T } from './i18n.ts';
import type { AwaitAlert, AwaitView, Awaiting } from './point-tickets.ts';

/** L'état d'une PR tel que le serveur le tient (`PrInfo`, state.ts) : ce qu'il faut ici. */
export interface PrSeen { state?: string | null; draft?: boolean | null; mergedAt?: number | null }

const PR_URL = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/(\d+)/i;
const REPO_URL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/i;
/** Un numéro précédé du mot : « PR #42 », « PR 42 », « pull request n° 42 », « la PR#42 ». */
const PR_WORD = /(?<![\p{L}\d])(?:PRs?|pull[ -]requests?)\s*(?:n[°o]\s*)?#?(\d{1,6})(?!\d)/iu;
/** Un numéro seul, « #42 » : compté seulement quand l'attente parle de merge ou de PR. */
const BARE = /(?<![\w#])#(\d{1,6})(?!\d)/;
const ABOUT_PR = /merg|fusion|(?<![\p{L}\d])PRs?(?![\p{L}\d])|pull[ -]request/iu;

/** La PR que cite ce dont un point dépend : son adresse, ou son numéro (à chercher dans le dépôt de la session) ;
 *  null si elle n'en cite aucune. Pur : testé. */
export function awaitedPr(wait: string, bare = false): { url: string } | { number: number } | null {
  const u = PR_URL.exec(wait); if (u) return { url: u[0] };
  const w = PR_WORD.exec(wait); if (w) return { number: Number(w[1]) };
  const b = bare || ABOUT_PR.test(wait) ? BARE.exec(wait) : null;   // `bare` : l'appelant sait déjà qu'on parle d'une PR (une mise en production, point-prod.ts)
  return b ? { number: Number(b[1]) } : null;
}
/** L'adresse de la PR attendue ; `repo` : l'adresse du dépôt de la session (« https://github.com/org/depot »), null
 *  s'il n'est pas connu. Pur : testé. */
export function awaitedPrUrl(wait: string, repo: string | null, bare = false): string | null {
  const p = awaitedPr(wait, bare); if (!p) return null;
  if ('url' in p) return p.url;
  return repo && REPO_URL.test(repo) && p.number > 0 ? `${repo}/pull/${p.number}` : null;
}
/** L'adresse du dépôt d'une PR (« …/pull/42 » → « https://github.com/org/depot ») ; null si ce n'en est pas une. Pur. */
export function repoOfPr(url: string | null | undefined): string | null {
  const m = /^(https:\/\/github\.com\/[\w.-]+\/[\w.-]+)\/pull\/\d+$/i.exec(url ?? '');
  return m ? m[1]! : null;
}
/** L'état d'une PR en clair ('' : pas encore lu) ; mergée = ce que le point attendait. Pur : testé. */
export function prStatus(seen: PrSeen | null | undefined, since = 0): { status: string; done: boolean } {
  const s = String(seen?.state ?? '').toUpperCase();
  if (s === 'MERGED') {
    // Mergée AVANT que le point soit noté : ce n'est pas ce qu'il attendait — un numéro cherché dans le mauvais dépôt
    // tombe ainsi sur une vieille PR. Date de merge pas encore lue : on ne conclut pas (elle arrive à la passe suivante).
    const at = typeof seen?.mergedAt === 'number' ? seen.mergedAt : null;
    if (at === null) return { status: T('mergée', 'merged'), done: false };
    if (since > 0 && at < since) return { status: T('mergée avant ce point — est-ce la bonne PR ?', 'merged before this point — is it the right PR?'), done: false };
    return { status: T('mergée', 'merged'), done: true };
  }
  if (s === 'CLOSED') return { status: T('fermée sans merge', 'closed without merging'), done: false };
  if (s === 'OPEN') return { status: seen?.draft ? T('brouillon', 'draft') : T('ouverte', 'open'), done: false };
  return { status: '', done: false };
}
/** Ce que la page reçoit pour un point qui attend une PR ; null s'il n'en attend aucune (ou sans dépôt connu). Pur : testé. */
export function prAwaitView(wait: string, repo: string | null, seen: (url: string) => PrSeen | null | undefined, since = 0): AwaitView | null {
  const url = awaitedPrUrl(wait, repo); if (!url) return null;
  const n = /\/pull\/(\d+)$/.exec(url)![1]!, same = repo !== null && repoOfPr(url)?.toLowerCase() === repo.toLowerCase();
  const ref = 'PR ' + (same ? `#${n}` : `${url.replace(/^https:\/\/github\.com\//i, '').replace(/\/pull\/\d+$/, '')}#${n}`);
  return { ref, ...prStatus(seen(url), since), at: null };
}
/** Les points dont la PR attendue est mergée, avec la clé qui les fait annoncer une seule fois (PointTickets.once).
 *  `skip` : ce point attend d'abord un ticket. Pur : testé. */
export function prAlerts(awaiting: readonly Awaiting[], repoOf: (sessionId: string) => string | null, seen: (url: string) => PrSeen | null | undefined,
    titleOf: (sessionId: string) => string | null, skip: (a: Awaiting) => boolean = () => false): { key: string; alert: AwaitAlert }[] {
  const out: { key: string; alert: AwaitAlert }[] = [];
  for (const a of awaiting) {
    if (skip(a)) continue;
    const repo = repoOf(a.sessionId), url = awaitedPrUrl(a.wait, repo); if (!url) continue;
    const v = prAwaitView(a.wait, repo, seen, a.since ?? 0); if (!v || !v.done) continue;
    const label = titleOf(a.sessionId) ?? a.sessionId.slice(0, 8);
    out.push({ key: `${a.sessionId}|${a.pointId}|${url}`, alert: { sessionId: a.sessionId, ref: v.ref, title: `📌 ${v.ref} : ${v.status} — ${label}`, text: T(`Un point peut être repris : ${a.text}`, `A point can be resumed: ${a.text}`) } });
  }
  return out;
}
