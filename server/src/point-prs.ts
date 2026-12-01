// LA PULL REQUEST QU'UN POINT ATTEND — « ré-appliquer le réglage après le merge de la PR #42 » : comme pour un ticket
// (point-tickets.ts), le point reste ouvert et personne ne regarde la PR. Quand ce dont un point resté ouvert dépend
// (`wait`, points.ts) cite une pull request, son état est joint au point, et le point est annoncé UNE fois quand elle
// est mergée.
//
// Rien n'est lu ici : l'état des PR est celui que le serveur tient déjà (`Dashboard.prState`, relu par `gh` toutes
// les 5 minutes — gitpr.ts) ; les PR attendues s'ajoutent à celles des sessions. GitHub seulement, comme lui.
// Une PR citée par son adresse est prise telle quelle. Citée par son numéro (« PR #42 » ; un « #43 » seul ne compte
// que s'il en suit une : « PR #42 et #43 »), elle est cherchée dans le dépôt de la session : celui de sa propre PR,
// sinon celui du dossier où elle travaille. Sans dépôt connu, le point n'attend rien de lisible. Un ticket cité dans la même attente
// passe devant.
import { T } from './i18n.ts';
import type { AwaitAlert, AwaitPart, AwaitView, Awaiting } from './point-tickets.ts';

/** L'état d'une PR tel que le serveur le tient (`PrInfo`, state.ts) : ce qu'il faut ici. */
export interface PrSeen { state?: string | null; draft?: boolean | null; mergedAt?: number | null }

const PR_URL = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/(\d+)/i;
const REPO_URL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/i;
/** Un numéro précédé du mot : « PR #42 », « PR 42 », « pull request n° 42 », « la PR#42 » — et, avec le « # », un seul
 *  mot entre les deux, le nom du dépôt le plus souvent : « PR shop #42 ». */
const PR_WORD = /(?<![\p{L}\d])(?:PRs?|pull[ -]requests?)(?:\s*(?:n[°o]\s*)?#?|\s+[\w.-]{1,40}\s+#)(\d{1,6})(?!\d)/iu;
/** Un numéro seul, « #42 » : il ne compte que s'il SUIT une PR dans une énumération (« PR #42 et #43 »,
 *  « PR #42, #43 puis #44 »). Seul, il désigne trop souvent autre chose (une carte, une fiche, une ligne). */
const BARE = /(?<![\w#])#(\d{1,6})(?!\d)/;
/** Ce qui peut séparer deux PR d'une énumération : ponctuation, « et », « puis », « ou », un article. */
const LINK = /^[\s,;/&+]*(?:(?:et|and|puis|then|ou|or)\s+)?(?:(?:de|des|du|of|la|les|the)\s+)?$/i;

/** Pas plus de PR suivies pour un même point. */
export const MAX_PRS = 6;
/** TOUTES les PR que cite une attente (« merge des PR #42 et #43 », « PR #42, PR #43 »), dans l'ordre où elles sont
 *  citées, sans doublon, 6 au plus : adresses, numéros après le mot, et « #n » seuls qui en suivent une. Pur : testé. */
export function awaitedPrList(wait: string): ({ url: string } | { number: number })[] { return scan(wait).list; }
function scan(wait: string): { list: ({ url: string } | { number: number })[]; skipped: number } {
  const found: { at: number; end: number; url?: string; number?: number; bare?: boolean }[] = [];
  for (const m of wait.matchAll(new RegExp(PR_URL.source, 'gi'))) found.push({ at: m.index, end: m.index + m[0].length, url: m[0] });
  const inside = (i: number): boolean => found.some((f) => i >= f.at && i < f.end);
  for (const m of wait.matchAll(new RegExp(PR_WORD.source, 'giu'))) if (!inside(m.index)) found.push({ at: m.index, end: m.index + m[0].length, number: Number(m[1]) });
  for (const m of wait.matchAll(new RegExp(BARE.source, 'g'))) if (!inside(m.index)) found.push({ at: m.index, end: m.index + m[0].length, number: Number(m[1]), bare: true });
  const out: ({ url: string } | { number: number })[] = [], seen = new Set<string>();
  let last: number | null = null, skipped = 0;   // fin de la dernière PR comptée : un « #n » seul doit la suivre
  for (const f of found.sort((a, b) => a.at - b.at)) {
    if (f.bare && (last === null || !LINK.test(wait.slice(last, f.at)))) { skipped++; continue; }
    if (f.url === undefined && !(f.number! > 0)) continue;
    last = f.end;
    const k = f.url !== undefined ? f.url.toLowerCase() : `#${f.number}`;
    if (seen.has(k) || out.length >= MAX_PRS) continue;
    seen.add(k); out.push(f.url !== undefined ? { url: f.url } : { number: f.number! });
  }
  return { list: out, skipped };
}
/** L'attente porte un « #n » seul qui ne suit aucune PR : il n'est pas compté, mais il dit qu'elle vise quelque
 *  chose de précis, qui n'est pas forcément la PR de la session (point-prod.ts). Pur : testé. */
export function looseNumber(wait: string): boolean { return scan(wait).skipped > 0; }
/** La première (voir awaitedPrList) ; null si l'attente n'en cite aucune. Pur : testé. */
export function awaitedPr(wait: string): { url: string } | { number: number } | null { return awaitedPrList(wait)[0] ?? null; }
/** Leurs adresses : un numéro est placé dans le dépôt de la session, et tombe quand ce dépôt n'est pas connu. Pur : testé. */
export function awaitedPrUrls(wait: string, repo: string | null): string[] {
  const out: string[] = [];
  for (const p of awaitedPrList(wait)) {
    const u = 'url' in p ? p.url : repo && REPO_URL.test(repo) ? `${repo}/pull/${p.number}` : null;
    if (u && !out.some((x) => x.toLowerCase() === u.toLowerCase())) out.push(u);
  }
  return out;
}
/** La référence d'une PR telle qu'on la montre : « #42 » dans le dépôt de la session, « org/depot#42 » ailleurs. Pur. */
export function prShort(url: string, repo: string | null): string {
  const n = /\/pull\/(\d+)$/.exec(url)?.[1] ?? '', same = repo !== null && repoOfPr(url)?.toLowerCase() === repo.toLowerCase();
  return same ? `#${n}` : `${url.replace(/^https:\/\/github\.com\//i, '').replace(/\/pull\/\d+$/, '')}#${n}`;
}
/** Plusieurs états en un : prêt quand tous le sont. `all`, `some` : comment le dire (« toutes mergées »,
 *  « 1 sur 2 mergées »). Une seule partie : elle-même, sans `parts`. Pur : testé. */
export function joinAwaits(parts: readonly AwaitPart[], shorts: readonly string[], at: number | null, all: string, some: (k: number, n: number) => string): AwaitView | null {
  if (!parts.length) return null;
  if (parts.length === 1) return { ...parts[0]!, at };
  const k = parts.filter((p) => p.done).length;
  return { ref: 'PR ' + shorts.join(', '), status: k === parts.length ? all : some(k, parts.length), done: k === parts.length, at, parts: [...parts] };
}
/** L'adresse de la PR attendue ; `repo` : l'adresse du dépôt de la session (« https://github.com/org/depot »), null
 *  s'il n'est pas connu. Pur : testé. */
export function awaitedPrUrl(wait: string, repo: string | null): string | null {
  const p = awaitedPr(wait); if (!p) return null;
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
  const urls = awaitedPrUrls(wait, repo), shorts = urls.map((u) => prShort(u, repo));
  return joinAwaits(urls.map((u, i) => ({ ref: 'PR ' + shorts[i], ...prStatus(seen(u), since) })), shorts, null,
    T('toutes mergées', 'all merged'), (k, n) => T(`${k} sur ${n} mergées`, `${k} of ${n} merged`));
}
/** Les points dont la PR attendue est mergée, avec la clé qui les fait annoncer une seule fois (PointTickets.once).
 *  `skip` : ce point attend d'abord un ticket. Pur : testé. */
export function prAlerts(awaiting: readonly Awaiting[], repoOf: (sessionId: string) => string | null, seen: (url: string) => PrSeen | null | undefined,
    titleOf: (sessionId: string) => string | null, skip: (a: Awaiting) => boolean = () => false): { key: string; alert: AwaitAlert }[] {
  const out: { key: string; alert: AwaitAlert }[] = [];
  for (const a of awaiting) {
    if (skip(a)) continue;
    const repo = repoOf(a.sessionId), urls = awaitedPrUrls(a.wait, repo); if (!urls.length) continue;
    const v = prAwaitView(a.wait, repo, seen, a.since ?? 0); if (!v || !v.done) continue;
    const label = titleOf(a.sessionId) ?? a.sessionId.slice(0, 8);
    out.push({ key: `${a.sessionId}|${a.pointId}|${urls.join(',')}`, alert: { sessionId: a.sessionId, ref: v.ref, title: `📌 ${v.ref} : ${v.status} — ${label}`, text: T(`Un point peut être repris : ${a.text}`, `A point can be resumed: ${a.text}`) } });
  }
  return out;
}
