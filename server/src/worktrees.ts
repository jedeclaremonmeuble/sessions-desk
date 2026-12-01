// WORKTREES DU POSTE — vue d'ensemble des worktrees git de chaque dépôt où l'on travaille, et ménage des livrés.
//
// Les dépôts ne sont pas déclarés : ce sont ceux des dossiers du poste (newSession.folders), des sessions ouvertes et
// des sessions récentes (dossier commun git, `rev-parse --git-common-dir`). Pour chacun, `git worktree list` donne
// les worktrees et leur commit ; puis, un worktree après l'autre et en priorité basse, son état (fichiers non commités,
// avance sur sa branche distante et sur la branche principale, intégration, dernier commit), relu seulement quand son
// commit change ou que la lecture vieillit : un dépôt peut porter des centaines de worktrees. Les PR viennent de
// `gh pr list` (une liste par dépôt, toutes les 10 min, serveur principal seulement).
//
// Rien de tout cela ne se fait pendant une requête : la boucle de fond (`tick`) lance une passe, la page lit le
// dernier relevé (`view`). Classement d'un worktree : `worktreeState`, pure (testée).
//
// SUPPRESSION (`remove`) : jamais `--force`. Tout est revérifié au moment même, en tâche détachée : commit inchangé
// depuis l'affichage, ni dossier principal ni verrou, aucune session ouverte dedans, aucun fichier non commité, livré
// (commit contenu dans la branche principale, ou tête d'une PR mergée — fusion « squash »), aucun point de reparse
// (une jonction suivie viderait sa cible, hors du worktree), et aucun programme qui tient le dossier (renommage d'essai,
// refusé par Windows tant qu'un processus y a son dossier courant ou un fichier ouvert). La branche reste.
import { execFile } from 'node:child_process';
import { renameSync } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Dashboard, Session } from './state.ts';
import { run } from './gitpr.ts';
import { T } from './i18n.ts';
import { leaf, nowMs, psString } from './util.ts';
import { splitN } from './search.ts';

const isSha = (s: unknown): s is string => typeof s === 'string' && /^[0-9a-f]{40}$/.test(s);

/** Une entrée de `git worktree list --porcelain`. */
export interface WtEntry {
  path: string; head: string | null; branch: string | null; detached: boolean; bare: boolean;
  /** Raison du verrou ('' : verrouillé sans raison) ; null : pas verrouillé. */
  locked: string | null;
  /** Dossier disparu (git le propose à `worktree prune`) ; null sinon. */
  prunable: string | null;
  main: boolean;
}
/** État git lu dans le worktree. */
export interface WtGit {
  at: number; head: string | null; nFiles: number; upstream: string | null; ahead: number; behind: number;
  /** Commits du worktree absents de la branche principale ; null : pas de branche principale connue. */
  baseAhead: number | null;
  /** Commits de la branche principale absents du worktree ; 0 avec baseAhead 0 : rien commencé depuis sa création. */
  baseBehind: number | null;
  merged: boolean; lastAt: number | null; lastSubject: string | null;
  /** Fichiers ignorés par git que `git worktree remove` effacerait et qui ne se régénèrent pas (`.env`…) : les 3 premiers. */
  ignored: string[]; nIgnored: number;
}
export interface WtPr {
  number: number; url: string; state: string; draft: boolean; headRefName: string; headRefOid: string;
  /** Branche visée et son commit au moment de la PR (relecture d'une PR sans worktree) ; absents d'un relevé ancien. */
  base?: string; baseOid?: string;
}
export interface WtSession { sessionId: string; pid: number; title: string | null; status: string }
export type WtStateName = 'main' | 'gone' | 'unknown' | 'active' | 'dirty' | 'unpushed' | 'pr-open' | 'delivered' | 'abandoned' | 'stale' | 'idle';
export interface WtState { state: WtStateName; removable: boolean; why: string }

/** Sans activité depuis 14 jours : « en sommeil ». */
export const STALE_MS = 14 * 864e5;
const LIST_EVERY = 5 * 60e3, PR_EVERY = 10 * 60e3, DIR_TTL = 3600e3;
/** Relecture d'un worktree à commit inchangé : avec une session ouverte dedans, puis sans. */
const GIT_TTL_ACTIVE = 3 * 60e3, GIT_TTL = 60 * 60e3;
const MAX_DIRS = 300, MAX_WALK = 400_000;
/** Ignorés qui se régénèrent (dépendances, sorties de build, caches) : leur perte ne coûte rien. */
const REGENERABLE = new Set(['node_modules', 'bin', 'obj', 'dist', 'build', '.build', 'out', 'coverage', 'target', '.vs', '.vite', '.next', '.nuxt', '.angular',
  '.turbo', '.cache', '.parcel-cache', '__pycache__', '.pytest_cache', '.mypy_cache', 'testresults', '.gradle']);
/** Une entrée « ignorée » de git status (un dossier finit par /) se régénère-t-elle ? Tout dossier traversé compte. */
export function regenerable(p: string): boolean {
  return p.replace(/\\/g, '/').replace(/\/$/, '').split('/').some((seg) => REGENERABLE.has(seg.toLowerCase()));
}

/** Pur : l'adresse d'un `origin` (https, ssh, `hôte:propriétaire/dépôt`) → « propriétaire/dépôt » en minuscules ; null sinon. */
export function remoteSlug(url: string): string | null {
  const m = /[/:]([A-Za-z0-9][\w.-]{0,99})\/([\w.-]{1,100}?)(?:\.git)?\/?$/.exec(url.trim());
  return m && !/\s/.test(url.trim()) ? `${m[1]}/${m[2]}`.toLowerCase() : null;
}

/** `git worktree list --porcelain` → entrées ; la première est le dossier principal. */
export function parseWorktreeList(out: string): WtEntry[] {
  const list: WtEntry[] = []; let cur: WtEntry | null = null;
  for (const raw of out.split(/\r?\n/)) {
    const l = raw.trimEnd();
    if (!l) { cur = null; continue; }
    const sp = l.indexOf(' '), k = sp < 0 ? l : l.slice(0, sp), v = sp < 0 ? '' : l.slice(sp + 1);
    if (k === 'worktree') { cur = { path: v.replace(/\//g, '\\'), head: null, branch: null, detached: false, bare: false, locked: null, prunable: null, main: list.length === 0 }; list.push(cur); continue; }
    if (!cur) continue;
    if (k === 'HEAD') cur.head = v || null;
    else if (k === 'branch') cur.branch = v.replace(/^refs\/heads\//, '');
    else if (k === 'detached') cur.detached = true;
    else if (k === 'bare') cur.bare = true;
    else if (k === 'locked') cur.locked = v;
    else if (k === 'prunable') cur.prunable = v || 'gitdir file points to non-existent location';
  }
  return list;
}

/** Le worktree est-il livré ? Commit contenu dans la branche principale, ou tête exacte d'une PR mergée. */
export function delivered(git: WtGit | null, pr: WtPr | null, head: string | null): boolean {
  // Au niveau exact de la branche principale (worktree neuf, rien commité) : rien n'a été livré, rien n'a commencé.
  if (git?.merged && (git.baseBehind ?? 0) > 0) return true;
  return !!pr && pr.state === 'MERGED' && !!head && pr.headRefOid === head;
}

/** Une session tient-elle ce dossier ? Son dossier git (où elle travaille) OU son dossier de lancement (dossier courant
 *  de son terminal) est dedans : aucun des deux ne se supprime sous elle. */
export function sessionUses(s: { gitDir?: unknown; cwd?: unknown }, path: string): boolean {
  return [s.gitDir, s.cwd].some((d) => { const p = psString(d); return !!p && inside(p, path); });
}

/** Classement d'un worktree, du plus urgent au plus calme ; `removable` : la page offre « Supprimer ». */
export function worktreeState(w: { entry: WtEntry; git: WtGit | null; pr: WtPr | null; sessions: WtSession[]; nested?: number; launched?: number }, now: number): WtState {
  const e = w.entry, g = w.git;
  const no = (state: WtStateName, why: string): WtState => ({ state, removable: false, why });
  if (e.main || e.bare) return no('main', T('dossier principal du dépôt', 'main folder of the repository'));
  if (e.prunable !== null) return no('gone', T('dossier disparu (git worktree prune)', 'folder gone (git worktree prune)'));
  if (w.sessions.length) return no('active', w.sessions.length > 1 ? T(`${w.sessions.length} sessions ouvertes dedans`, `${w.sessions.length} sessions open in it`) : T('une session ouverte dedans', 'a session open in it'));
  // Lancée ici, elle travaille ailleurs (son dossier git suit sa pull request ou ses écritures) : son terminal a
  // toujours ce dossier pour dossier courant.
  if (w.launched) return no('active', w.launched > 1 ? T(`${w.launched} sessions lancées dedans, qui travaillent ailleurs`, `${w.launched} sessions started in it, working elsewhere`) : T('une session lancée dedans, qui travaille ailleurs', 'a session started in it, working elsewhere'));
  if (!g) return no('unknown', T('pas encore lu', 'not read yet'));
  if (g.nFiles > 0) return no('dirty', T(`${g.nFiles} fichier(s) non commité(s)`, `${g.nFiles} uncommitted file(s)`));
  const done = delivered(g, w.pr, e.head);
  if (!done && g.upstream && g.ahead > 0) return no('unpushed', T(`${g.ahead} commit(s) non poussé(s)`, `${g.ahead} unpushed commit(s)`));
  if (!done && !g.upstream && (g.baseAhead ?? 0) > 0 && !w.pr) return no('unpushed', T(`${g.baseAhead} commit(s) jamais poussé(s)`, `${g.baseAhead} commit(s) never pushed`));
  if (w.pr && w.pr.state === 'OPEN') return no('pr-open', w.pr.draft ? T('PR en brouillon', 'draft PR') : T('PR ouverte', 'open PR'));
  if (done) {
    if (e.locked !== null) return no('delivered', T('livré, mais verrouillé', 'delivered, but locked') + (e.locked ? ` (${e.locked})` : ''));
    // git worktree remove effacerait le worktree imbriqué avec tout ce qu'il porte.
    if (w.nested) return no('delivered', T(`livré, mais contient ${w.nested} autre(s) worktree(s)`, `delivered, but holds ${w.nested} other worktree(s)`));
    if (g.nIgnored > 0) return no('delivered', T(`livré, mais ${g.nIgnored} fichier(s) ignoré(s) par git à garder : `, `delivered, but ${g.nIgnored} file(s) ignored by git to keep: `) + g.ignored.join(', '));
    return { state: 'delivered', removable: true, why: g.merged ? T('contenu dans la branche principale', 'contained in the main branch') : T(`PR #${w.pr!.number} mergée`, `PR #${w.pr!.number} merged`) };
  }
  if (w.pr && w.pr.state === 'CLOSED') return no('abandoned', T(`PR #${w.pr.number} fermée sans merge`, `PR #${w.pr.number} closed without merge`));
  if (g.lastAt !== null && now - g.lastAt > STALE_MS) return no('stale', T('aucun commit depuis plus de 14 jours', 'no commit for more than 14 days'));
  if (g.merged && !g.baseAhead && !g.baseBehind) return no('idle', T('rien commencé : au niveau de la branche principale', 'nothing started: level with the main branch'));
  return no('idle', g.baseAhead ? T(`${g.baseAhead} commit(s) d'avance sur la branche principale`, `${g.baseAhead} commit(s) ahead of the main branch`) : T('rien en cours', 'nothing in progress'));
}

/** Le chemin p est-il le dossier d (ou dedans) ? Comparaison Windows : sans la casse, séparateurs normalisés. */
export function inside(p: string, d: string): boolean {
  const n = (s: string): string => s.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
  const a = n(p), b = n(d);
  return !!a && !!b && (a === b || a.startsWith(b + '\\'));
}

/** Premier point de reparse (jonction, lien symbolique) sous le dossier, sans le suivre ; null s'il n'y en a pas.
 *  Au-delà de `max` entrées, on ne se prononce pas (refus). Asynchrone : un node_modules réel compte des centaines de
 *  milliers d'entrées, la boucle du serveur ne doit pas les attendre. Le fichier `.git` d'un worktree n'est pas un lien. */
export async function findReparse(dir: string, max = MAX_WALK): Promise<string | null> {
  const stack = [dir]; let n = 0;
  while (stack.length) {
    const d = stack.pop()!;
    let ents;
    try { ents = await readdir(d, { withFileTypes: true }); } catch { continue; }
    for (const e of ents) {
      if (++n > max) return T('trop de fichiers pour vérifier', 'too many files to check');
      const p = join(d, e.name);
      // Sous Windows, une jonction se lit comme un lien symbolique (lstat) ; Dirent le dit sans second appel.
      if (e.isSymbolicLink()) return p;
      if (e.isDirectory()) {
        let st; try { st = await lstat(p); } catch { continue; }
        if (st.isSymbolicLink()) return p;
        stack.push(p);
      }
    }
  }
  return null;
}

/** Commande lancée dans un dossier, sortie et erreur gardées. */
function exec(cmd: string, args: string[], cwd: string, timeout: number): Promise<{ code: number; out: string; err: string }> {
  return new Promise((ok) => {
    try {
      const p = execFile(cmd, args, { cwd, windowsHide: true, timeout, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8' }, (e, out, err) => ok({ code: e ? -1 : 0, out: out ?? '', err: err ?? '' }));
      p.stdin?.end();
    } catch (e) { ok({ code: -1, out: '', err: String((e as Error).message) }); }
  });
}

interface Repo {
  /** « propriétaire/dépôt » de son `origin`, en minuscules ; null : pas d'origine, ou adresse illisible. */
  slug: string | null;
  common: string; main: string; base: string | null; entries: WtEntry[]; listedAt: number; prs: Map<string, WtPr> | null; prsAt: number;
  /** Toutes les PR relevées, par numéro (`prs` ne garde que la plus récente de chaque branche). */
  byNum: Map<number, WtPr>;
}
interface Removal { path: string; at: number; state: 'queued' | 'running' | 'done' | 'error'; error: string | null }

export class Worktrees {
  readonly d: Dashboard;
  /** Dossier → dossier commun git ('' : pas un dépôt), relu au bout d'une heure. */
  #common = new Map<string, { at: number; common: string }>();
  #repos = new Map<string, Repo>();
  /** Augmente à chaque relevé dont la liste des worktrees a changé : qui en a déduit quelque chose le refait. */
  #gen = 0;
  get generation(): number { return this.#gen; }
  /** Chemin (minuscules) → état git lu. */
  #git = new Map<string, WtGit>();
  #removals = new Map<string, Removal>();
  /** Suppressions l'une après l'autre (suppression groupée de la page) : jamais deux git worktree remove à la fois. */
  #queue: Promise<void> = Promise.resolve();
  #running = false;
  #passAt = 0;
  #sessions: Session[] = [];

  constructor(d: Dashboard) { this.d = d; }

  #g(dir: string, args: string[], timeout = 30000): Promise<{ code: number; out: string }> {
    return run('git', ['--no-optional-locks', '-C', dir, ...args], timeout, true);
  }

  /** Dossiers d'où l'on déduit les dépôts : déclarés, sessions ouvertes, sessions récentes. */
  #dirs(sessions: Session[]): string[] {
    const out = new Map<string, string>();
    const add = (p: unknown): void => { const s = psString(p).replace(/\\+$/, ''); if (s && out.size < MAX_DIRS && !out.has(s.toLowerCase())) out.set(s.toLowerCase(), s); };
    for (const f of this.d.cfg.newFolders ?? []) add(f);
    for (const s of sessions) add(s.gitDir || s.cwd);
    const appData = (this.d.cfg.home + '\\AppData\\').toLowerCase();
    for (const m of this.d.metaCache.values()) { const p = m.wt || m.cwd; if (p && !p.toLowerCase().startsWith(appData)) add(p); }
    return [...out.values()];
  }

  /** Boucle de fond (toutes les 2 s) : lance une passe quand la précédente est finie et a vieilli. */
  tick(sessions: Session[]): void {
    this.#sessions = sessions;
    if (this.#running || nowMs() - this.#passAt < 30e3) return;
    this.#running = true;
    this.refresh(sessions).catch(() => undefined).finally(() => { this.#running = false; this.#passAt = nowMs(); });
  }

  /** Une passe : dépôts, listes de worktrees, PR, puis l'état git des worktrees à relire, un à la fois. */
  async refresh(sessions: Session[]): Promise<void> {
    this.#sessions = sessions;
    const now = nowMs();
    for (const dir of this.#dirs(sessions)) {
      const k = dir.toLowerCase(), c = this.#common.get(k);
      if (c && now - c.at < DIR_TTL) continue;
      const r = await this.#g(dir, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
      const common = r.code === 0 ? r.out.trim().replace(/\//g, '\\') : '';
      this.#common.set(k, { at: now, common });
    }
    const commons = new Set([...this.#common.values()].map((c) => c.common).filter(Boolean));
    for (const common of commons) if (!this.#repos.has(common.toLowerCase())) this.#repos.set(common.toLowerCase(), { slug: null, common, main: '', base: null, entries: [], listedAt: 0, prs: null, prsAt: 0, byNum: new Map() });
    for (const repo of this.#repos.values()) {
      if (nowMs() - repo.listedAt >= LIST_EVERY) await this.#list(repo);
      if (this.d.cfg.primary && repo.main && nowMs() - repo.prsAt >= PR_EVERY) await this.#prs(repo);
    }
    // Worktrees disparus des listes : leur état ne sert plus.
    const keep = new Set([...this.#repos.values()].flatMap((r) => r.entries.map((e) => e.path.toLowerCase())));
    for (const k of [...this.#git.keys()]) if (!keep.has(k)) this.#git.delete(k);
    const active = (path: string): boolean => sessions.some((s) => inside(psString(s.gitDir || s.cwd), path));
    for (const repo of this.#repos.values()) {
      for (const e of repo.entries) {
        if (e.bare || e.prunable !== null) continue;
        const g = this.#git.get(e.path.toLowerCase());
        if (g && g.head === e.head && nowMs() - g.at < (active(e.path) ? GIT_TTL_ACTIVE : GIT_TTL)) continue;
        const fresh = await this.readGit(e.path, repo.base);
        if (fresh) this.#git.set(e.path.toLowerCase(), fresh);
      }
    }
  }

  async #list(repo: Repo): Promise<void> {
    // Le dossier commun est `<principal>\.git` (dépôt ordinaire) ; git répond pour tous ses worktrees de n'importe où.
    const r = await this.#g(repo.common, ['worktree', 'list', '--porcelain']);
    repo.listedAt = nowMs();
    const before = repo.entries.map((e) => e.path).join('|');
    if (r.code !== 0) { repo.entries = []; if (before) this.#gen++; return; }
    repo.entries = parseWorktreeList(r.out);
    if (repo.entries.map((e) => e.path).join('|') !== before) this.#gen++;
    repo.main = repo.entries[0]?.path ?? '';
    const has = async (ref: string): Promise<boolean> => (await this.#g(repo.main, ['rev-parse', '--verify', '-q', ref])).code === 0;
    repo.base = !repo.main ? null : (await has('origin/main')) ? 'origin/main' : (await has('origin/master')) ? 'origin/master' : null;
    const origin = repo.main ? await this.#g(repo.main, ['config', '--get', 'remote.origin.url']) : null;
    repo.slug = origin && origin.code === 0 ? remoteSlug(origin.out) : null;
  }

  async #prs(repo: Repo): Promise<void> {
    repo.prsAt = nowMs();
    // gh lit le dépôt du dossier courant : lancé DANS le dossier principal.
    const r2 = await exec('gh', ['pr', 'list', '--state', 'all', '--limit', '500', '--json', 'number,url,state,isDraft,headRefName,headRefOid,baseRefName,baseRefOid'], repo.main, 60000);
    if (r2.code !== 0) return;
    let list: { number: number; url: string; state: string; isDraft: boolean; headRefName: string; headRefOid: string; baseRefName?: string; baseRefOid?: string }[];
    try { list = JSON.parse(r2.out); } catch { return; }
    if (!Array.isArray(list)) return;
    // Plus récente d'abord (ordre de gh) : une branche reprise après une PR fermée garde sa dernière PR.
    const prs = new Map<string, WtPr>(), byNum = new Map<number, WtPr>();
    for (const p of list) {
      if (!p || typeof p.headRefName !== 'string') continue;
      const pr: WtPr = { number: Number(p.number), url: String(p.url), state: String(p.state).toUpperCase(), draft: Boolean(p.isDraft), headRefName: p.headRefName, headRefOid: String(p.headRefOid ?? ''),
        ...(typeof p.baseRefName === 'string' && p.baseRefName ? { base: p.baseRefName } : {}), ...(typeof p.baseRefOid === 'string' && p.baseRefOid ? { baseOid: p.baseRefOid } : {}) };
      if (!prs.has(p.headRefName)) prs.set(p.headRefName, pr);
      if (Number.isInteger(pr.number) && !byNum.has(pr.number)) byNum.set(pr.number, pr);
    }
    repo.prs = prs; repo.byNum = byNum;
  }

  /** État git d'un worktree : status, avance sur la branche principale, intégration, dernier commit. */
  async readGit(path: string, base: string | null): Promise<WtGit | null> {
    // --ignored : les fichiers que git worktree remove effacerait aussi sans rien dire (un dossier ignoré tient en une ligne).
    const st = await this.#g(path, ['status', '--porcelain=v2', '--branch', '--untracked-files=normal', '--ignored']);
    if (st.code !== 0) return null;
    const g: WtGit = { at: nowMs(), head: null, nFiles: 0, upstream: null, ahead: 0, behind: 0, baseAhead: null, baseBehind: null, merged: false, lastAt: null, lastSubject: null, ignored: [], nIgnored: 0 };
    for (const l of st.out.split(/\r?\n/)) {
      let m: RegExpMatchArray | null;
      if (!l) continue;
      if (l.startsWith('# branch.oid ')) g.head = /^[0-9a-f]{7,}$/i.test(l.slice(13)) ? l.slice(13) : null;
      else if (l.startsWith('# branch.upstream ')) g.upstream = l.slice(18);
      else if ((m = l.match(/^# branch\.ab \+(\d+) -(\d+)/))) { g.ahead = Number(m[1]); g.behind = Number(m[2]); }
      else if (l.startsWith('! ')) { const f = l.slice(2); if (!regenerable(f)) { g.nIgnored++; if (g.ignored.length < 3) g.ignored.push(f); } }
      else if (!l.startsWith('#')) g.nFiles++;
    }
    if (base && g.head) {
      const c = await this.#g(path, ['rev-list', '--count', `${base}..HEAD`]);
      if (c.code === 0) g.baseAhead = Number(c.out.trim()) || 0;
      const b = await this.#g(path, ['rev-list', '--count', `HEAD..${base}`]);
      if (b.code === 0) g.baseBehind = Number(b.out.trim()) || 0;
      g.merged = (await this.#g(path, ['merge-base', '--is-ancestor', 'HEAD', base])).code === 0;
    }
    const lc = splitN((await this.#g(path, ['log', '-1', '--format=%ct%x09%s'])).out.trim(), '\t', 2);
    if (lc.length === 2 && Number(lc[0])) { g.lastAt = Number(lc[0]) * 1000; g.lastSubject = lc[1]!.slice(0, 200); }
    return g;
  }

  #sessionsIn(path: string, repo: Repo, launch = false): WtSession[] {
    // Un worktree peut être SOUS le dossier principal (.claude\worktrees\x) : une session n'appartient qu'au plus profond.
    // `launch` : les sessions LANCÉES dans ce worktree (dossier courant de leur terminal), où qu'elles travaillent.
    const all = repo.entries.map((e) => e.path);
    return this.#sessions.filter((s) => {
      const p = psString(launch ? s.cwd : s.gitDir || s.cwd);
      if (!inside(p, path)) return false;
      return !all.some((o) => o.length > path.length && inside(o, path) && inside(p, o));
    }).map((s) => ({ sessionId: s.sessionId, pid: Number(s.pid), title: s.title ?? (psString(s.name) || null), status: s.status }));
  }

  /** Ce que lit la page : dépôts, worktrees classés, suppressions en cours ou finies (1 h). */
  view(): unknown {
    const now = nowMs();
    for (const [k, r] of this.#removals) if ((r.state === 'done' || r.state === 'error') && now - r.at > 3600e3) this.#removals.delete(k);
    const repos = [...this.#repos.values()].filter((r) => r.entries.length).map((repo) => ({
      name: leaf(repo.main) || repo.main, main: repo.main, base: repo.base, prsKnown: repo.prs !== null,
      worktrees: repo.entries.map((e) => {
        const git = this.#git.get(e.path.toLowerCase()) ?? null;
        const pr = (e.branch && repo.prs?.get(e.branch)) || null;
        const sessions = this.#sessionsIn(e.path, repo);
        const launched = sessions.length ? 0 : this.#sessionsIn(e.path, repo, true).length;
        const s = worktreeState({ entry: e, git, pr, sessions, nested: this.#nested(e, repo), launched }, now);
        return { path: e.path, branch: e.branch, head: e.head, detached: e.detached, locked: e.locked, prunable: e.prunable, main: e.main, git,
          pr: pr ? { number: pr.number, url: pr.url, state: pr.state, draft: pr.draft } : null, sessions,
          ...(!e.main && e.prunable === null && this.d.trusted?.(e.path) === false ? { untrusted: true } : {}),
          ...(e.prunable === null && this.d.branchTrusted?.(e.path) === false ? { branchUntrusted: true } : {}), ...s };
      }),
    })).sort((a, b) => a.name.localeCompare(b.name));
    // Hors du serveur principal, aucune passe (les worktrees seraient lus deux fois) : la page renvoie au principal.
    return { now, off: !this.d.cfg.primary, scanning: this.#running, at: this.#passAt || null, repos, removals: [...this.#removals.values()] };
  }

  /** Nombre d'autres worktrees du dépôt rangés DANS celui-ci. */
  #nested(e: WtEntry, repo: Repo): number { return repo.entries.filter((o) => o !== e && inside(o.path, e.path)).length; }

  /** Dossier principal du dépôt relevé dont l'origine est « propriétaire/dépôt » (module « workflows » : où enquêter
   *  sur une exécution en échec), ou null. */
  mainOf(slug: string): string | null {
    const k = slug.toLowerCase();
    for (const repo of this.#repos.values()) if (repo.slug === k && repo.main && repo.entries.length) return repo.main;
    return null;
  }

  /** Dossier d'un worktree connu (pour « Nouvelle session ici ») : son chemin tel que git l'écrit, ou null. */
  /** « propriétaire/dépôt » du dépôt relevé dont un worktree contient ce dossier (point-prs.ts : où chercher une PR
   *  citée par son seul numéro) ; null : dossier hors de tout dépôt relevé, ou origine inconnue. */
  slugOf(path: string): string | null {
    for (const repo of this.#repos.values()) if (repo.slug && repo.entries.some((e) => !e.bare && inside(path, e.path))) return repo.slug;
    return null;
  }
  known(path: string): string | null {
    for (const repo of this.#repos.values()) for (const e of repo.entries) if (!e.bare && e.prunable === null && inside(e.path, path) && inside(path, e.path)) return e.path;
    return null;
  }

  /** Racine du worktree relevé qui contient `path` (le plus profond s'ils sont imbriqués), ou null. */
  containing(path: string): string | null {
    let best: string | null = null;
    for (const repo of this.#repos.values()) for (const e of repo.entries) if (!e.bare && e.prunable === null && inside(path, e.path) && (best === null || e.path.length > best.length)) best = e.path;
    return best;
  }

  /** Racine du worktree LIÉ relevé (jamais la copie principale) qui contient `path`, le plus profond s'ils sont
   *  imbriqués, ou null : où une session travaille quand ses worktrees ne sont pas sous `.claude\worktrees`. */
  linkedContaining(path: string): string | null {
    let best: string | null = null;
    for (const repo of this.#repos.values()) for (const e of repo.entries) if (!e.bare && !e.main && e.prunable === null && inside(path, e.path) && (best === null || e.path.length > best.length)) best = e.path;
    return best;
  }

  /** Worktree relevé dont la branche porte la pull request `url` (lieux de la relecture), ou null. */
  ofPr(url: string): string | null {
    for (const repo of this.#repos.values()) for (const e of repo.entries) if (!e.bare && e.prunable === null && e.branch && repo.prs?.get(e.branch)?.url === url) return e.path;
    return null;
  }

  /** Le même worktree, et si la pull request est encore ouverte : le dossier git d'une session suit sa pull request
   *  (Dashboard.gitDir). */
  prPlace(url: string): { dir: string; open: boolean } | null {
    for (const repo of this.#repos.values()) for (const e of repo.entries) {
      const pr = !e.bare && e.prunable === null && e.branch ? repo.prs?.get(e.branch) : null;
      if (pr && pr.url === url) return { dir: e.path, open: pr.state === 'OPEN' };
    }
    return null;
  }

  /** La pull request `url`, relevée dans un dépôt connu mais dont aucun worktree ne porte la branche (mergée et
   *  nettoyée, le plus souvent) : le dossier principal de son dépôt, son numéro et sa branche ; null sinon. */
  prGone(url: string): { dir: string; number: number; branch: string } | null {
    for (const repo of this.#repos.values()) for (const pr of repo.byNum.values()) if (pr.url === url && repo.main && isSha(pr.headRefOid)) return { dir: repo.main, number: pr.number, branch: pr.headRefName };
    return null;
  }

  /** La pull request n° `number` du dépôt dont `dir` est le dossier principal : ses commits de tête et de base, tels
   *  que relevés par `gh` — jamais un commit donné par l'appelant ; null si le dépôt ou la PR sont inconnus. */
  prOf(dir: string, number: number): { number: number; head: string; baseOid: string | null; branch: string } | null {
    for (const repo of this.#repos.values()) {
      if (!repo.main || !inside(repo.main, dir) || !inside(dir, repo.main)) continue;
      const pr = repo.byNum.get(number);
      return pr && isSha(pr.headRefOid) ? { number: pr.number, head: pr.headRefOid, baseOid: pr.baseOid && isSha(pr.baseOid) ? pr.baseOid : null, branch: pr.headRefName } : null;
    }
    return null;
  }

  /** Branche d'un worktree relevé ; null : tête détachée, ou dossier inconnu. */
  branchOf(path: string): string | null {
    for (const repo of this.#repos.values()) for (const e of repo.entries) if (inside(e.path, path) && inside(path, e.path)) return e.branch;
    return null;
  }

  /** Relit la liste des worktrees des dépôts connus quand elle a plus de `minAge` ms : un worktree créé à l'instant
   *  par une session n'attend pas la passe suivante (5 min). Rien d'autre n'est relu. */
  async freshen(minAge = 20e3): Promise<void> {
    for (const repo of this.#repos.values()) if (nowMs() - repo.listedAt >= minAge) await this.#list(repo);
  }

  /** « Supprimer » : contrôles immédiats ici (erreur rendue tout de suite), le reste en tâche détachée. */
  remove(path: string, head: string): string | null {
    if (!path || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(head)) return T('worktree ou commit invalide', 'invalid worktree or commit');
    const repo = [...this.#repos.values()].find((r) => r.entries.some((e) => inside(e.path, path) && inside(path, e.path)));
    if (!repo) return T('worktree inconnu', 'unknown worktree');
    const k = path.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
    const cur = this.#removals.get(k)?.state;
    if (cur === 'running' || cur === 'queued') return T('suppression déjà en cours', 'removal already running');
    const job: Removal = { path, at: nowMs(), state: 'queued', error: null };
    this.#removals.set(k, job);
    // En file : chaque suppression revérifie tout au moment où elle passe, pas au moment où elle est demandée.
    this.#queue = this.#queue.then(async () => {
      job.state = 'running'; job.at = nowMs();
      try { job.error = await this.#remove(repo, path, head); } catch (e) { job.error = String((e as Error).message ?? e); }
      job.state = job.error ? 'error' : 'done'; job.at = nowMs();
    });
    return null;
  }

  async #remove(repo: Repo, path: string, head: string): Promise<string | null> {
    await this.#list(repo);
    const e = repo.entries.find((x) => inside(x.path, path) && inside(path, x.path));
    if (!e) return T('ce worktree n’existe plus', 'this worktree no longer exists');
    if (e.main || e.bare) return T('dossier principal du dépôt : jamais supprimé', 'main folder of the repository: never removed');
    if (e.prunable !== null) return T('dossier déjà disparu : git worktree prune', 'folder already gone: git worktree prune');
    if (e.locked !== null) return T('worktree verrouillé', 'worktree locked') + (e.locked ? ` (${e.locked})` : '');
    if (e.head !== head) return T('le worktree a changé depuis l’affichage : relis-le', 'the worktree changed since it was shown: look again');
    const open = (await this.d.openSessions()).filter((s) => sessionUses(s, e.path));
    if (open.length) return T('une session est ouverte ou a été lancée dedans', 'a session is open or was started in it');
    const g = await this.readGit(e.path, repo.base);
    if (!g) return T('état git illisible', 'git state unreadable');
    this.#git.set(e.path.toLowerCase(), g);
    if (g.head !== head) return T('le worktree a changé depuis l’affichage : relis-le', 'the worktree changed since it was shown: look again');
    if (g.nFiles > 0) return T(`${g.nFiles} fichier(s) non commité(s)`, `${g.nFiles} uncommitted file(s)`);
    const nested = this.#nested(e, repo);
    if (nested) return T(`contient ${nested} autre(s) worktree(s)`, `holds ${nested} other worktree(s)`);
    if (g.nIgnored > 0) return T(`${g.nIgnored} fichier(s) ignoré(s) par git à garder : `, `${g.nIgnored} file(s) ignored by git to keep: `) + g.ignored.join(', ');
    const pr = (e.branch && repo.prs?.get(e.branch)) || null;
    if (!delivered(g, pr, e.head)) return T('pas livré : ni dans la branche principale, ni tête d’une PR mergée', 'not delivered: neither in the main branch nor the head of a merged PR');
    const rp = await findReparse(e.path);
    if (rp) return T(`jonction ou lien dans le dossier (${rp}) : à retirer à la main d’abord`, `junction or link in the folder (${rp}): remove it by hand first`);
    // Le parcours a pu durer : une session ouverte entre-temps compte encore.
    if ((await this.d.openSessions()).some((s) => sessionUses(s, e.path))) return T('une session est ouverte ou a été lancée dedans', 'a session is open or was started in it');
    // Un programme qui a son dossier courant ou un fichier ouvert dedans empêche de renommer le dossier.
    const probe = `${e.path}.sd-check-${process.pid}`;
    try { renameSync(e.path, probe); } catch { return T('un programme utilise ce dossier (serveur, terminal, éditeur…) : ferme-le d’abord', 'a program is using this folder (server, terminal, editor…): close it first'); }
    try { renameSync(probe, e.path); } catch { return T(`dossier resté renommé en ${probe} : à renommer à la main`, `folder left renamed as ${probe}: rename it by hand`); }
    // Sans délai : un git tué en pleine suppression laisserait un dossier à moitié effacé.
    const r = await exec('git', ['-C', repo.main, 'worktree', 'remove', e.path], repo.main, 0);
    repo.listedAt = 0;
    if (r.code !== 0) return T('git worktree remove a échoué (le dossier peut être en partie supprimé)', 'git worktree remove failed (the folder may be partly removed)') + (r.err.trim() ? ' : ' + r.err.trim().split(/\r?\n/).slice(-2).join(' ') : '');
    this.#git.delete(e.path.toLowerCase());
    await this.#list(repo);
    return null;
  }
}
