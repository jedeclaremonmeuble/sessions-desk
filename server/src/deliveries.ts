// LIVRAISONS DE L'ÉQUIPE — un automate du module « automations » déclaré avec `deliveries` (modules.ts,
// AutomationDeliveries) : aux heures dites, le serveur principal liste ce que les personnes nommées ont mis en
// production depuis la passe précédente, et ce qu'elles ont intégré qui n'y est pas encore. Ni script, ni tâche
// planifiée, ni modèle : trois lectures de GitHub par dépôt, avec `gh` et le compte qu'il porte. Rien n'est écrit sur
// GitHub. Le code ne connaît ni personne ni dépôt : tout vient de la configuration du poste.
//
// QUI. L'AUTEUR du commit (son compte GitHub, ou l'adresse écrite dans le commit), pas la pull request : un commit
// poussé sans pull request compte aussi. Un commit de fusion (deux parents) n'est pas listé, ceux qu'il apporte le sont.
//
// QUOI. Des références, pas un récit : par personne, les tickets et les pull requests de ces commits (`refGroups`). Un
// ticket se lit dans le titre du commit ou de sa pull request, avec le motif de `modules.tickets` ; le corps du commit
// n'est pas lu, il cite souvent d'autres tickets. La pull request est celle que GitHub rattache au commit, ou le
// « (#12) » en fin de titre.
//
// DÉPLOYÉ. GitHub garde un « deployment » par job qui déploie vers un environnement. Un commit est en production quand
// une version déployée le contient (`firstShipped` : l'ascendance, pas les dates). Une version compte quand AUCUN de
// ses déploiements n'attend ni n'est resté en échec (`shippedAt`), et depuis SETTLE_MS : un workflow qui déploie en
// plusieurs vagues n'annonce pas la suivante. Limite : GitHub ne dit pas quel composant un déploiement porte. Un
// commit qui ne touche rien de déployable (documentation) est donc dit en production avec la version qui le contient.
// Sans `environment`, être sur la branche suffit.
//
// DEPUIS QUAND. La ligne d'historique porte une clé `deliveries`, à côté de `pass` : par dépôt, l'heure jusqu'où la
// passe a lu (`until`) et la tête de branche (`head`), et les commits annoncés (`shas`). La suivante reprend là, sans
// redire un commit ; une passe manquée ou un dépôt illisible ne perd rien, la prochaine remonte plus loin. Première
// passe d'un dépôt : les dernières 24 heures.
import { execFile } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { runName } from './automation-run.ts';
import { T } from './i18n.ts';
import { ticketIdsIn, ticketRef, ticketUrlOf, type TicketsModule } from './tickets.ts';
import type { AutomationDef, AutomationDeliveries, DeliveryPerson, DeliveryRepo } from './modules.ts';

/** Une version n'est tenue pour déployée que si plus rien n'y bouge depuis ce délai. */
export const SETTLE_MS = 15 * 60_000;
const DAY = 24 * 3600e3;
/** Pages de 100 lues au plus par dépôt : commits, puis déploiements. */
const MAX_PAGES = 40;
const TRIES = 3;
const RETRY_MS = 20_000;
const REPORT = 'report.md';

/** Ce qu'il faut du module `tickets` pour lire et relier une référence ; null : module éteint, aucun ticket. */
export type Tickets = Pick<TicketsModule, 'pattern' | 'ref' | 'url'> | null;
export interface Pr { number: number; title: string }
export interface Commit { sha: string; title: string; prs: Pr[]; at: number; parents: string[]; login: string; email: string }
export interface Deployment { sha: string; createdAt: number; state: 'ok' | 'bad' | 'pending'; at: number }
export interface Delivered { repo: string; sha: string; person: string; title: string; url: string; at: number; prs: Pr[] }
/** Ce que les passes précédentes ont retenu. */
export interface Known { repos: Record<string, { until: number; head: string }>; shas: Set<string> }
export interface RepoResult { delivered: Delivered[]; pending: Delivered[]; until: number; head: string; partial: boolean }

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : {});
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : []);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const time = (v: unknown): number => { const t = Date.parse(str(v)); return Number.isFinite(t) ? t : 0; };

/** L'historique de l'automate → ce qu'il a déjà lu et annoncé. Une ligne abîmée ou sans `deliveries` est ignorée. PURE. */
export function readKnown(text: string): Known {
  const out: Known = { repos: {}, shas: new Set() };
  for (const l of text.split('\n')) {
    if (!l.includes('"deliveries"')) continue;
    let d: Obj; try { d = obj(obj(JSON.parse(l)).deliveries); } catch { continue; }
    for (const [repo, v] of Object.entries(obj(d.repos))) { const r = obj(v); if (typeof r.until === 'number') out.repos[repo] = { until: r.until, head: str(r.head) }; }
    if (Array.isArray(d.shas)) for (const s of d.shas) if (typeof s === 'string') out.shas.add(s);
  }
  return out;
}

/** Un nœud `Commit` de GitHub → commit. PURE. */
export function commitOf(n: Obj): Commit {
  const a = obj(n.author), title = str(n.message).split('\n')[0]!.trim(), pr = /\(#(\d{1,9})\)$/.exec(title);
  return { sha: str(n.oid), title, prs: pr ? [{ number: Number(pr[1]), title: '' }] : [], at: time(n.committedDate), parents: list(obj(n.parents).nodes).map((p) => str(p.oid)),
    login: str(obj(a.user).login).toLowerCase(), email: str(a.email).toLowerCase() };
}
/** Un nœud `Deployment` → son issue. Un déploiement réussi que GitHub a ensuite rendu inactif (remplacé par le suivant)
 *  reste réussi, à l'heure de sa réussite. PURE. */
export function deploymentOf(n: Obj): Deployment {
  const st = list(obj(n.statuses).nodes), createdAt = time(n.createdAt), base = { sha: str(n.commitOid), createdAt };
  const ok = st.filter((s) => s.state === 'SUCCESS').map((s) => time(s.createdAt));
  if (ok.length) return { ...base, state: 'ok', at: Math.min(...ok) };
  if (n.state === 'INACTIVE') return { ...base, state: 'ok', at: createdAt };
  const bad = st.some((s) => s.state === 'FAILURE' || s.state === 'ERROR') || n.state === 'FAILURE' || n.state === 'ERROR';
  return { ...base, state: bad ? 'bad' : 'pending', at: createdAt };
}

/** Les versions entièrement déployées → l'heure de leur dernier déploiement. Un échec est levé par une relance réussie
 *  de la même version : autant de réussites créées après le dernier échec qu'il y a d'échecs. Une version qui a bougé
 *  après `settled` attend la passe suivante. PURE. */
export function shippedAt(deployments: Deployment[], settled: number): Map<string, number> {
  const by = new Map<string, Deployment[]>(), out = new Map<string, number>();
  for (const d of deployments) { const g = by.get(d.sha); if (g) g.push(d); else by.set(d.sha, [d]); }
  for (const [sha, g] of by) {
    if (g.some((d) => d.state === 'pending')) continue;
    const ok = g.filter((d) => d.state === 'ok'), bad = g.filter((d) => d.state === 'bad');
    const lastBad = Math.max(0, ...bad.map((d) => d.createdAt));
    if (!ok.length || (bad.length && ok.filter((d) => d.createdAt > lastBad).length < bad.length)) continue;
    const at = Math.max(...ok.map((d) => d.at));
    if (at <= settled) out.set(sha, at);
  }
  return out;
}

/** Chaque commit → l'heure de la première version déployée qui le contient. PURE. */
export function firstShipped(commits: Commit[], shipped: Map<string, number>): Map<string, number> {
  const map = new Map(commits.map((c) => [c.sha, c])), out = new Map<string, number>();
  for (const [sha, at] of [...shipped].sort((a, b) => a[1] - b[1])) {
    const todo = [sha];
    while (todo.length) {
      const c = map.get(todo.pop()!);
      if (!c || out.has(c.sha)) continue;      // déjà contenu dans une version d'avant : ses ancêtres aussi
      out.set(c.sha, at); todo.push(...c.parents);
    }
  }
  return out;
}

/** La personne suivie qui a écrit ce commit ; null : quelqu'un d'autre, ou un commit de fusion. PURE. */
export const personOf = (c: Commit, people: DeliveryPerson[]): string | null =>
  (c.parents.length > 1 ? null : people.find((p) => p.authors.some((a) => a === c.login || a === c.email))?.name ?? null);

/** L'adresse d'un commit. PURE. */
export const urlOf = (repo: string, c: Pick<Commit, 'sha'>): string => `https://github.com/${repo}/commit/${c.sha}`;

/** Ce qui est arrivé en production après `floor` et n'a pas été annoncé, et ce qui n'y est pas encore. PURE. */
export function sortCommits(repo: string, commits: Commit[], first: Map<string, number>, people: DeliveryPerson[], floor: number, known: Set<string>): { delivered: Delivered[]; pending: Delivered[] } {
  const delivered: Delivered[] = [], pending: Delivered[] = [];
  for (const c of commits) {
    const person = personOf(c, people); if (!person) continue;
    const at = first.get(c.sha), d = { repo, sha: c.sha, person, title: c.title, url: urlOf(repo, c), prs: c.prs };
    if (at === undefined) pending.push({ ...d, at: c.at });
    else if (at > floor && !known.has(c.sha)) delivered.push({ ...d, at });
  }
  const late = (a: Delivered, b: Delivered): number => b.at - a.at;
  return { delivered: delivered.sort(late), pending: pending.sort(late) };
}

const stamp = (at: number): string => {
  const d = new Date(at), p = (n: number): string => String(n).padStart(2, '0'), h = `${p(d.getHours())}:${p(d.getMinutes())}`;
  return T(`${p(d.getDate())}/${p(d.getMonth() + 1)} ${h}`, `${p(d.getMonth() + 1)}-${p(d.getDate())} ${h}`);
};

export interface Ref { label: string; url: string }
/** Les références de ces commits, un groupe par sujet : deux commits qui partagent une pull request ou un ticket sont
 *  du même. Les tickets d'abord, puis les pull requests. `bare` : les commits qui n'ont ni l'un ni l'autre. PURE. */
export function refGroups(list: Delivered[], several: boolean, tickets: Tickets): { groups: Ref[][]; bare: Delivered[] } {
  const bare: Delivered[] = []; let groups: Map<string, Ref & { pr: boolean }>[] = [];
  for (const d of list) {
    const g = new Map<string, Ref & { pr: boolean }>();
    if (tickets) for (const id of ticketIdsIn([d.title, ...d.prs.map((p) => p.title)].join('\n'), tickets)) { const label = ticketRef(id, tickets); g.set(label, { label, url: ticketUrlOf(id, tickets), pr: false }); }
    for (const p of d.prs) { const label = `PR ${several ? d.repo.split('/')[1] : ''}#${p.number}`; g.set(`${d.repo}#${p.number}`, { label, url: `https://github.com/${d.repo}/pull/${p.number}`, pr: true }); }
    if (!g.size) { bare.push(d); continue; }
    const same = groups.filter((x) => [...g.keys()].some((k) => x.has(k)));
    if (!same.length) { groups.push(g); continue; }
    for (const x of [...same.slice(1), g]) for (const [k, v] of x) same[0]!.set(k, v);
    groups = groups.filter((x) => !same.slice(1).includes(x));
  }
  return { groups: groups.map((g) => [...g.values()].sort((a, b) => Number(a.pr) - Number(b.pr)).map(({ label, url }) => ({ label, url }))), bare };
}
/** Un groupe → ses lignes du compte rendu : « HD-111111 https://… · PR #12 https://… », coupées entre deux références
 *  avant la limite d'une ligne (`detailsOf`, automations.ts). PURE. */
export function refLines(refs: Ref[], who = ''): string[] {
  const out: string[] = []; let line = who;
  for (const r of refs) {
    const part = r.url ? `${r.label} ${r.url}` : r.label;
    if (line && line !== who && line.length + part.length > 290) { out.push(line); line = who; }
    line += (line ? ' · ' : '') + part;
  }
  return line === who ? out : [...out, line];
}
const bareText = (n: number): string => T(`${n} commit${n > 1 ? 's' : ''} sans PR ni ticket`, `${n} commit${n > 1 ? 's' : ''} without a PR or a ticket`);
/** Références nommées par personne dans la phrase de la passe ; les autres sont comptées. */
const MAX_SUMMARY = 6;

/** La ligne d'historique (contrat : automations.ts) et le compte rendu à écrire : par personne, les tickets et les pull
 *  requests, rien d'autre. Un commit qui n'a ni l'un ni l'autre est compté, et son titre donné dans une section à part :
 *  il ne disparaît pas. `failed` : les dépôts illisibles. PURE. */
export function deliveryPass(def: AutomationDeliveries, results: Map<string, RepoResult>, failed: Map<string, string>, before: Known, startedAt: number, endedAt: number, runDir: string, tickets: Tickets = null): { line: Obj; report: string } {
  const all = [...results.values()], several = def.repos.length > 1;
  const delivered = all.flatMap((r) => r.delivered).sort((a, b) => b.at - a.at), pending = all.flatMap((r) => r.pending).sort((a, b) => b.at - a.at);
  const by = (list: Delivered[]): ({ name: string } & ReturnType<typeof refGroups>)[] => def.people.map((p) => ({ name: p.name, ...refGroups(list.filter((d) => d.person === p.name), several, tickets) }));
  const dead = !results.size, partial = [...results].filter(([, r]) => r.partial).map(([repo]) => repo);
  const floors = [...results.keys()].map((r) => before.repos[r]?.until ?? startedAt - DAY);
  const since = floors.length ? Math.min(...floors) : startedAt - DAY;
  const troubles = [...[...failed].map(([repo, why]) => T(`${repo} : lecture impossible, reprise à la prochaine passe — ${why}`, `${repo}: could not be read, picked up by the next pass — ${why}`)),
    ...partial.map((repo) => T(`${repo} : trop de déploiements à lire, des livraisons plus anciennes peuvent apparaître ici`, `${repo}: too many deployments to read, older deliveries may show up here`))];
  const people = by(delivered), later = by(pending);
  const said = (p: typeof people[number]): string => {
    const refs = p.groups.flat().map((r) => r.label), more = refs.length - MAX_SUMMARY;
    return `${p.name} : ${[...refs.slice(0, MAX_SUMMARY), ...(more > 0 ? [`+${more}`] : []), ...(p.bare.length ? [bareText(p.bare.length)] : [])].join(', ')}`;
  };
  const summary = dead ? T(`Relevé impossible : ${[...failed.values()][0] ?? '?'}`, `Could not read: ${[...failed.values()][0] ?? '?'}`)
    : (delivered.length ? people.filter((p) => p.groups.length || p.bare.length).map(said).join(' · ')
      : T(`Rien de nouveau en production depuis le ${stamp(since)}`, `Nothing new in production since ${stamp(since)}`))
      + (failed.size ? T(` · ${failed.size} dépôt(s) illisible(s)`, ` · ${failed.size} repository(ies) unreadable`) : '');
  const waiting = T('Intégrés, pas encore en production', 'Merged, not in production yet'), trouble = T('Relevé incomplet', 'Incomplete reading'), alone = T('Sans PR ni ticket', 'Without a PR or a ticket');
  const lines = (p: typeof people[number], who = ''): string[] => [...p.groups.flatMap((g) => refLines(g, who)), ...(p.bare.length ? [(who ? `${who} · ` : '') + bareText(p.bare.length)] : [])];
  const bare = people.flatMap((p) => p.bare);
  const details = [...(troubles.length ? [{ title: trouble, items: troubles, open: true }] : []),
    ...(dead ? [] : [...people.map((p) => ({ title: T(`${p.name} — en production`, `${p.name} — in production`), items: lines(p), open: true })),
      { title: waiting, items: later.flatMap((p) => lines(p, p.name)), open: false },
      ...(bare.length ? [{ title: alone, items: bare.map((d) => `${d.person} · ${d.title.slice(0, 160)} ${d.url}`), open: false }] : [])])];
  const esc = (t: string): string => t.replace(/([\\[\]])/g, '\\$1');
  const md = (p: typeof people[number], who = ''): string[] => [...p.groups.map((g) => `- ${who}${g.map((r) => (r.url ? `[${esc(r.label)}](${r.url})` : esc(r.label))).join(' · ')}`), ...(p.bare.length ? [`- ${who}${bareText(p.bare.length)}`] : [])];
  const or = (l: string[]): string[] => (l.length ? l : [T('Rien.', 'Nothing.')]);
  const report = [`# ${T('Livraisons de l’équipe', 'Team deliveries')} — ${stamp(startedAt)}`, '', ...(dead ? [summary] : [T(`En production depuis le ${stamp(since)}.`, `In production since ${stamp(since)}.`)]), '',
    ...(troubles.length ? [`## ${trouble}`, '', ...troubles.map((t) => `- ${t}`), ''] : []),
    ...(dead ? [] : [...people.flatMap((p) => [`## ${p.name}`, '', ...or(md(p)), '']),
      `## ${waiting}`, '', ...or(later.flatMap((p) => md(p, `${p.name} — `))), '',
      ...(bare.length ? [`## ${alone}`, '', ...bare.map((d) => `- ${d.person} — [${esc(d.title)}](${d.url})`), ''] : [])])].join('\n');
  const quiet = !dead && !failed.size && !delivered.length;
  return { report, line: {
    ...(dead ? {} : { deliveries: { repos: Object.fromEntries([...results].map(([repo, r]) => [repo, { until: r.until, head: r.head }])), shas: delivered.map((d) => d.sha) } }),
    pass: { v: 1, status: dead ? 'failed' : delivered.length ? 'ok' : 'nothing', level: dead ? 'error' : failed.size ? 'warn' : 'ok', summary: summary.slice(0, 300),
      startedAt: new Date(startedAt).toISOString(), minutes: Math.round((endedAt - startedAt) / 6000) / 10, runDir, sessionId: null, costUsd: null, files: [REPORT], quiet, dryRun: false, details },
  } };
}

/** Joue une requête GraphQL et rend `data` ; lève avec la raison. */
export type GraphQL = (query: string, vars: Record<string, string>) => Promise<Obj>;
const ghGraphQL: GraphQL = (query, vars) => new Promise((ok, no) => {
  const args = ['api', 'graphql', '-f', `query=${query}`, ...Object.entries(vars).flatMap(([k, v]) => ['-f', `${k}=${v}`])];
  const p = execFile('gh', args, { windowsHide: true, timeout: 60_000, maxBuffer: 32 << 20, encoding: 'utf8' }, (err, stdout, stderr) => {
    if (err) { no(new Error((stderr || err.message).split('\n')[0]!.trim().slice(0, 200))); return; }
    try { ok(obj(obj(JSON.parse(stdout)).data)); } catch { no(new Error(T('réponse de gh illisible', 'unreadable answer from gh'))); }
  });
  p.stdin?.end();
});

const Q_COMMITS = `query($o:String!,$n:String!,$ref:String!,$since:GitTimestamp!,$c:String){repository(owner:$o,name:$n){object(expression:$ref){... on Commit{oid
history(first:100,since:$since,after:$c){pageInfo{hasNextPage endCursor}nodes{oid message committedDate parents(first:5){nodes{oid}}author{email user{login}}}}}}}}`;
const Q_DEPLOYMENTS = `query($o:String!,$n:String!,$env:String!,$c:String){repository(owner:$o,name:$n){deployments(first:100,after:$c,environments:[$env],orderBy:{field:CREATED_AT,direction:DESC}){
pageInfo{hasNextPage endCursor}nodes{commitOid createdAt state statuses(first:10){nodes{state createdAt}}}}}}`;

/** Ajoute à ces commits les pull requests fusionnées que GitHub leur rattache. Demandé pour les seuls commits retenus :
 *  sur toute la branche, cette recherche multiplie par quatre la durée de chaque page. */
async function addPrs(repo: string, kept: Delivered[], gql: GraphQL): Promise<void> {
  const [o, n] = repo.split('/') as [string, string];
  for (let i = 0; i < kept.length; i += 50) {
    const part = kept.slice(i, i + 50).filter((d) => /^[0-9a-z]+$/i.test(d.sha));
    const q = `query($o:String!,$n:String!){repository(owner:$o,name:$n){${part.map((d, k) => `c${k}:object(oid:"${d.sha}"){... on Commit{associatedPullRequests(first:3){nodes{number title state}}}}`).join('\n')}}}`;
    const r = obj((await gql(q, { o, n })).repository);
    part.forEach((d, k) => {
      const prs = list(obj(obj(r[`c${k}`]).associatedPullRequests).nodes).filter((p) => p.state === 'MERGED' && typeof p.number === 'number').map((p) => ({ number: p.number as number, title: str(p.title) }));
      d.prs = [...prs, ...d.prs.filter((p) => !prs.some((x) => x.number === p.number))];
    });
  }
}

/** Relève un dépôt : ses commits, ses déploiements, puis les pull requests de ce qui est retenu. */
export async function readRepo(r: DeliveryRepo, def: AutomationDeliveries, known: Known, now: number, gql: GraphQL): Promise<RepoResult> {
  const out = await readCommits(r, def, known, now, gql);
  await addPrs(r.repo, [...out.delivered, ...out.pending], gql);
  return out;
}

/** Les déploiements se lisent du plus récent au plus ancien, jusqu'à une version entièrement déployée
 *  avant `floor` : ce qu'elle contient était déjà en production. */
async function readCommits(r: DeliveryRepo, def: AutomationDeliveries, known: Known, now: number, gql: GraphQL): Promise<RepoResult> {
  const [o, n] = r.repo.split('/') as [string, string], prev = known.repos[r.repo];
  const settled = now - SETTLE_MS, floor = prev?.until ?? now - DAY;
  const since = new Date(Math.min(floor, now) - def.lookbackDays * DAY).toISOString();
  const commits: Commit[] = []; let head = '', cursor = '', partial = false;
  for (let page = 0; ; page++) {
    if (page >= MAX_PAGES) { partial = true; break; }
    const tip = obj(obj((await gql(Q_COMMITS, { o, n, ref: head || r.branch || 'HEAD', since, ...(cursor ? { c: cursor } : {}) })).repository).object);
    if (!tip.oid) throw new Error(T(`branche introuvable (${r.branch || 'par défaut'})`, `branch not found (${r.branch || 'default'})`));
    head ||= str(tip.oid);
    const h = obj(tip.history), info = obj(h.pageInfo);
    commits.push(...list(h.nodes).map(commitOf));
    if (info.hasNextPage !== true) break;
    cursor = str(info.endCursor);
  }
  let shipped = new Map<string, number>();
  if (!r.environment) {
    // Sans environnement : la tête d'aujourd'hui est la version déployée, celle de la passe précédente la référence.
    // Première passe : les commits datés d'avant `floor` y sont tenus pour déjà déployés.
    if (prev?.head) shipped.set(prev.head, floor);
    else for (const c of commits) if (c.at <= floor) shipped.set(c.sha, floor);
    if (!shipped.has(head)) shipped.set(head, now);
    const first = firstShipped(commits, shipped);
    for (const c of commits) if (first.get(c.sha) === now) first.set(c.sha, Math.min(now, Math.max(c.at, floor + 1)));   // l'heure du commit, faute de mieux
    return { ...sortCommits(r.repo, commits, first, def.people, floor, known.shas), until: now, head, partial };
  }
  const ours = new Set(commits.map((c) => c.sha)), deployments: Deployment[] = []; cursor = '';
  for (let page = 0; ; page++) {
    if (page >= MAX_PAGES) { partial = true; break; }
    const d = obj(obj((await gql(Q_DEPLOYMENTS, { o, n, env: r.environment, ...(cursor ? { c: cursor } : {}) })).repository).deployments), info = obj(d.pageInfo);
    deployments.push(...list(d.nodes).map(deploymentOf));
    const more = info.hasNextPage === true, cut = more ? deployments[deployments.length - 1]?.sha : null;
    shipped = shippedAt(deployments.filter((x) => x.sha !== cut), settled);   // la dernière version lue peut être coupée par la page
    if (!more || [...shipped].some(([sha, at]) => at <= floor && ours.has(sha))) break;
    cursor = str(info.endCursor);
  }
  if (!deployments.length) throw new Error(T(`aucun déploiement vers « ${r.environment} »`, `no deployment to "${r.environment}"`));
  return { ...sortCommits(r.repo, commits, firstShipped(commits, shipped), def.people, floor, known.shas), until: settled, head, partial };
}

export interface DeliveriesOpts { gql?: GraphQL; now?: () => number; sleep?: (ms: number) => Promise<void>; tickets?: () => Tickets }

export class DeliveriesRunner {
  readonly #gql: GraphQL;
  readonly #now: () => number;
  readonly #sleep: (ms: number) => Promise<void>;
  readonly #tickets: () => Tickets;
  /** Automate dont la passe tourne, et depuis quand ; une seule à la fois. */
  #busy: { id: string; at: number } | null = null;
  /** Dernier lancement par automate : un créneau ne se rejoue pas, même si l'historique n'a pas pu s'écrire. */
  #started = new Map<string, number>();

  constructor(opts: DeliveriesOpts = {}) {
    this.#gql = opts.gql ?? ghGraphQL; this.#now = opts.now ?? Date.now; this.#tickets = opts.tickets ?? (() => null);
    this.#sleep = opts.sleep ?? ((ms) => new Promise((ok) => { setTimeout(ok, ms).unref(); }));
  }
  get busy(): { id: string; at: number } | null { return this.#busy; }
  lastStart(id: string): number { return this.#started.get(id) ?? 0; }

  /** Lance une passe sans l'attendre. Rend pourquoi elle n'est pas partie, sinon null ; `done` : sa ligne est écrite.
   *  Un serveur redémarré en route n'écrit rien : le créneau, toujours dû, est rejoué. */
  start(def: AutomationDef): { error: string | null; done: Promise<void> } {
    if (!def.deliveries || !def.runs) return { error: T('cet automate ne relève pas de livraisons', 'this automation does not read deliveries'), done: Promise.resolve() };
    if (this.#busy) return { error: T(`une passe tourne déjà (${this.#busy.id})`, `a pass is already running (${this.#busy.id})`), done: Promise.resolve() };
    const at = this.#now(); this.#busy = { id: def.id, at }; this.#started.set(def.id, at);
    return { error: null, done: this.#pass(def, def.deliveries, at).catch(() => { /* historique impossible à écrire : rien à montrer */ }).finally(() => { this.#busy = null; }) };
  }

  async #pass(def: AutomationDef, d: AutomationDeliveries, at: number): Promise<void> {
    let text = ''; try { text = readFileSync(def.history, 'utf8'); } catch { /* première passe */ }
    const known = readKnown(text), results = new Map<string, RepoResult>(), failed = new Map<string, string>();
    for (const r of d.repos) for (let n = 1; ; n++) {        // un poste qui sort de veille n'a pas toujours son réseau : on insiste
      try { results.set(r.repo, await readRepo(r, d, known, this.#now(), this.#gql)); break; }
      catch (e) { if (n >= TRIES) { failed.set(r.repo, (e as Error).message); break; } await this.#sleep(RETRY_MS); }
    }
    const runDir = join(def.runs, runName(at)), { line, report } = deliveryPass(d, results, failed, known, at, this.#now(), runDir, this.#tickets());
    mkdirSync(runDir, { recursive: true }); mkdirSync(dirname(def.history), { recursive: true });
    writeFileSync(join(runDir, REPORT), report, 'utf8');
    appendFileSync(def.history, JSON.stringify(line) + '\n', 'utf8');
  }
}
