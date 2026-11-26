// RELECTURE DU DIFF (/api/review, /api/review/file) — ce qu'une branche a changé, pour le relire dans la page au lieu
// d'ouvrir un éditeur ou la pull request. Deux périmètres :
//  - `branch` : tout ce que la branche a commité depuis son point de départ sur la branche principale
//    (`git diff <merge-base> HEAD`) — ce que porte sa pull request ;
//  - `uncommitted` : ce qui n'est pas encore commité (`git diff HEAD`) et les fichiers nouveaux non suivis ;
//  - `commits` : un commit de la branche, ou une plage de commits qui se suivent (`git diff <ancien>^ <récent>`) ;
//    seuls les commits de la branche (ceux de `branch`) se choisissent ;
//  - `last-turn` : ce que la session a écrit par ses outils depuis le dernier message reçu, lu dans son transcript
//    (review-turn.ts) — git n'y est pour rien.
// UNE PULL REQUEST SANS WORKTREE (mergée et nettoyée) se relit depuis les objets git du dépôt : `opt.head` est son
// commit de tête, tel que `gh` l'a relevé (worktrees.ts, jamais un commit donné par l'appelant), `dir` le dossier
// principal du dépôt. Périmètres `branch` et `commits` seulement — il n'y a ni fichier de travail ni session dedans.
// Le départ est le commit commun avec la base relevée de la PR (`opt.baseOid`), à défaut avec la branche principale :
// une PR intégrée par un commit de fusion a sa tête DANS la branche principale, qui ne dit donc plus où elle a commencé.
// Aucun réseau : si le commit de tête n'est pas dans le dépôt local, la vue le dit.
// LECTURE SEULE : que des commandes git de lecture, avec `--no-optional-locks` (aucun verrou d'index pris), sans
// pilote de diff externe ni conversion de texte (`--no-ext-diff`, `--no-textconv` : la configuration d'un dépôt ne
// fait jamais lancer de programme ici). Rien n'est indexé, commité ni publié.
// Deux temps, à la demande et hors de la file des actions : la LISTE des fichiers (noms, ajouts, retraits), puis le
// diff d'UN fichier quand on l'ouvre — il doit figurer dans la liste, on ne lit donc jamais un chemin arbitraire.
// Refus : un fichier de secrets (files.ts) est nommé mais jamais montré ; ni binaire, ni diff au-delà d'un plafond.
import { statSync } from 'node:fs';
import { join } from 'node:path';
import { secretPath } from './files.ts';
import { run } from './gitpr.ts';
import { T } from './i18n.ts';
import { elsewhere, readLastTurn, turnFiles } from './review-turn.ts';
import { nowMs } from './util.ts';

export const SCOPES = ['branch', 'uncommitted', 'commits', 'last-turn'] as const;
export type Scope = typeof SCOPES[number];
export const isScope = (s: unknown): s is Scope => (SCOPES as readonly string[]).includes(s as string);
/** Fichiers listés au plus ; le reste est compté (`hidden`). */
export const MAX_LIST = 500;
export const MAX_DIFF_BYTES = 2 * 1024 * 1024;
export const MAX_DIFF_LINES = 50_000;
const LIST_TTL_MS = 3000;

/** Lettre de `git diff --name-status` ; `?` : fichier nouveau, pas encore suivi par git. */
export type FileStatus = 'A' | 'M' | 'D' | 'R' | 'C' | 'T' | 'U' | '?';
export interface ReviewFile {
  path: string;
  /** Ancien chemin d'un fichier renommé ou copié. */
  old: string | null;
  status: FileStatus;
  /** Lignes ajoutées et retirées ; null : binaire, ou non compté (fichier non suivi). */
  add: number | null; del: number | null;
  binary: boolean;
  /** Fichier de secrets : nommé, jamais montré. */
  secret: boolean;
}
export interface ReviewList {
  dir: string; scope: Scope;
  branch: string | null; head: string | null;
  /** Branche principale de comparaison et commit de départ (périmètre `branch`). */
  base: string | null; from: string | null;
  files: ReviewFile[]; hidden: number; add: number; del: number;
  /** Périmètre `commits` : les commits de la branche (du plus récent au plus ancien) et la plage montrée. */
  commits?: Commit[]; c1?: string | null; c2?: string | null;
  /** Périmètre `last-turn` : début du tour, début du message reçu, fichiers écrits hors du dossier, écritures lues. */
  turn?: { at: number; prompt: string; outside: number; edits: number; elsewhere: Array<{ dir: string; files: number }> } | null;
  error?: string;
}
export interface Commit { sha: string; at: number; subject: string }
/** Ce que les périmètres `commits` (plage) et `last-turn` (transcript de la session) demandent en plus. */
export interface ReviewOpt {
  c1?: string | null; c2?: string | null; transcript?: string | null;
  /** Pull request sans worktree : commit de tête, commit de base et branche relevés par `gh`. */
  head?: string | null; baseOid?: string | null; branch?: string | null;
  /** Racine du worktree connu qui contient ce chemin absolu, ou null (dernier tour : où il a écrit ailleurs). */
  locate?: (abs: string) => string | null;
}
export const MAX_COMMITS = 200;
export const isSha = (s: unknown): s is string => typeof s === 'string' && /^[0-9a-f]{40}$/.test(s);
/** `git log --format=%H%x09%ct%x09%s` → commits. */
export function parseLog(out: string): Commit[] {
  const r: Commit[] = [];
  for (const l of out.split(/\r?\n/)) { const m = /^([0-9a-f]{40})\t(\d+)\t(.*)$/.exec(l); if (m) r.push({ sha: m[1]!, at: Number(m[2]) * 1000, subject: m[3]! }); }
  return r;
}
/** La plage à montrer : les deux commits demandés s'ils sont de la branche (remis dans l'ordre), sinon le plus récent
 *  seul. `c1` est le plus ancien, `c2` le plus récent ; null sans commit. */
export function pickRange(commits: Commit[], c1: string | null | undefined, c2: string | null | undefined): { c1: string; c2: string } | null {
  if (!commits.length) return null;
  const at = (x: string | null | undefined): number => (isSha(x) ? commits.findIndex((c) => c.sha === x) : -1);
  let i = at(c1), j = at(c2);
  if (i < 0 && j < 0) i = j = 0; else if (i < 0) i = j; else if (j < 0) j = i;
  return { c1: commits[Math.max(i, j)]!.sha, c2: commits[Math.min(i, j)]!.sha };
}
export interface ReviewDiff { path: string; old: string | null; status: FileStatus; text: string; error?: string }

/** `git diff --name-status -z` : « M\0chemin\0 », et pour un renommage ou une copie « R087\0ancien\0nouveau\0 ». */
export function parseNameStatus(z: string): Array<{ path: string; old: string | null; status: FileStatus }> {
  const t = z.split('\0'), out: Array<{ path: string; old: string | null; status: FileStatus }> = [];
  for (let i = 0; i < t.length; i++) {
    const c = (t[i] ?? '')[0];
    if (!c || !'AMDRCTU'.includes(c)) continue;
    if (c === 'R' || c === 'C') { const old = t[i + 1], path = t[i + 2]; i += 2; if (old && path) out.push({ path, old, status: c }); }
    else { const path = t[i + 1]; i += 1; if (path) out.push({ path, old: null, status: c as FileStatus }); }
  }
  return out;
}

/** `git diff --numstat -z` : « 3\t1\tchemin\0 » ; renommage : « 3\t1\t\0ancien\0nouveau\0 » ; binaire : « -\t-\t… ».
 *  Rend, par chemin (le nouveau), les lignes ajoutées et retirées ; null pour un binaire. */
export function parseNumstat(z: string): Map<string, { add: number | null; del: number | null }> {
  const t = z.split('\0'), out = new Map<string, { add: number | null; del: number | null }>();
  for (let i = 0; i < t.length; i++) {
    const m = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(t[i] ?? '');
    if (!m) continue;
    let path = m[3]!;
    if (path === '') { path = t[i + 2] ?? ''; i += 2; }
    if (path) out.set(path, { add: m[1] === '-' ? null : Number(m[1]), del: m[2] === '-' ? null : Number(m[2]) });
  }
  return out;
}

/** Réunit noms et comptes ; les fichiers non suivis s'ajoutent en « ? ». Triés par chemin, plafonnés à MAX_LIST. */
export function mergeFiles(names: ReturnType<typeof parseNameStatus>, stats: ReturnType<typeof parseNumstat>, untracked: string[] = [], max = MAX_LIST): Pick<ReviewList, 'files' | 'hidden' | 'add' | 'del'> {
  const all: ReviewFile[] = names.map((n) => {
    const s = stats.get(n.path), binary = !!s && s.add === null;
    return { ...n, add: s?.add ?? null, del: s?.del ?? null, binary, secret: secretPath(n.path) || (n.old !== null && secretPath(n.old)) };
  });
  const seen = new Set(all.map((f) => f.path));
  for (const p of untracked) if (p && !seen.has(p)) all.push({ path: p, old: null, status: '?', add: null, del: null, binary: false, secret: secretPath(p) });
  all.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  let add = 0, del = 0; for (const f of all) { add += f.add ?? 0; del += f.del ?? 0; }
  return { files: all.slice(0, max), hidden: Math.max(0, all.length - max), add, del };
}

/** Chemin relatif acceptable dans un dépôt : ni vide, ni absolu, ni « .. », ni caractère de contrôle. */
export function relPathOk(p: unknown): p is string {
  return typeof p === 'string' && p.length > 0 && p.length <= 1024 && !/[\u0000-\u001f]/.test(p) && !/^([\\/]|[A-Za-z]:)/.test(p) && !p.split(/[\\/]/).includes('..');
}

type Git = (dir: string, args: string[], timeoutMs?: number) => Promise<{ code: number; out: string }>;
const realGit: Git = (dir, args, timeoutMs = 20_000) => run('git', ['--no-optional-locks', '-c', 'core.quotepath=off', '-C', dir, ...args], timeoutMs, true);
const DIFF = ['--no-color', '--no-ext-diff', '--no-textconv', '-M'];
const line1 = (s: string): string | null => s.split(/\r?\n/)[0]?.trim() || null;

export class Review {
  #git: Git;
  #lists = new Map<string, { at: number; list: Promise<ReviewList> }>();
  /** Diffs du dernier tour, par clé de liste puis par fichier : le transcript n'est lu qu'une fois par liste. */
  #turnTexts = new Map<string, Map<string, string>>();
  constructor(git: Git = realGit) { this.#git = git; }

  /** Liste des fichiers changés de `dir` (racine d'un dépôt ou d'un worktree) ; gardée 3 s : ouvrir un fichier la relit. */
  list(dir: string, scope: Scope, opt: ReviewOpt = {}): Promise<ReviewList> {
    const k = this.#key(dir, scope, opt), c = this.#lists.get(k), now = nowMs();
    if (c && now - c.at < LIST_TTL_MS) return c.list;
    const list = (scope === 'last-turn' ? this.#turn(dir, opt.transcript ?? null, k, opt.locate) : this.#list(dir, scope, opt)).catch((e): ReviewList => ({ ...this.#empty(dir, scope), error: (e as Error).message }));
    this.#lists.set(k, { at: now, list });
    if (this.#lists.size > 50) { const old = this.#lists.keys().next().value!; this.#lists.delete(old); this.#turnTexts.delete(old); }
    return list;
  }
  #key(dir: string, scope: Scope, opt: ReviewOpt): string {
    return `${dir.toLowerCase()}|${opt.head ?? ''}|${opt.baseOid ?? ''}|${scope}|${scope === 'commits' ? `${opt.c1 ?? ''}|${opt.c2 ?? ''}` : scope === 'last-turn' ? (opt.transcript ?? '').toLowerCase() : ''}`;
  }

  /** Dernier tour : les écritures lues dans le transcript, rangées par fichier du dossier. */
  async #turn(dir: string, transcript: string | null, key: string, locate?: (abs: string) => string | null): Promise<ReviewList> {
    const out: ReviewList = { ...this.#empty(dir, 'last-turn'), turn: null };
    if (!transcript) return { ...out, error: T('aucune session : le dernier tour se lit dans le transcript d’une session', 'no session: the last turn is read from a session’s transcript') };
    const t = await readLastTurn(transcript);
    if (!t.start) return { ...out, error: T('aucun message reçu dans ce transcript', 'no message received in this transcript') };
    const { files, outside, outsidePaths } = turnFiles(t.edits, dir), texts = new Map<string, string>();
    for (const f of files) texts.set(f.path, f.text);
    this.#turnTexts.set(key, texts);
    let add = 0, del = 0; for (const f of files) { add += f.add; del += f.del; }
    return { ...out, turn: { at: t.start.at, prompt: t.start.prompt, outside, edits: t.edits.length, elsewhere: locate ? elsewhere(outsidePaths, locate) : [] }, add, del, hidden: Math.max(0, files.length - MAX_LIST),
      files: files.slice(0, MAX_LIST).map((f) => ({ path: f.path, old: null, status: f.status, add: f.add, del: f.del, binary: false, secret: secretPath(f.path) })) };
  }
  #empty(dir: string, scope: Scope): ReviewList { return { dir, scope, branch: null, head: null, base: null, from: null, files: [], hidden: 0, add: 0, del: 0 }; }

  async #list(dir: string, scope: Scope, opt: ReviewOpt): Promise<ReviewList> {
    const g = this.#git, out = this.#empty(dir, scope);
    // H : ce qu'on relit — le dossier de travail (HEAD), ou le commit de tête d'une pull request sans worktree.
    const H = opt.head ?? 'HEAD';
    if (opt.head) {
      if (scope !== 'branch' && scope !== 'commits') return { ...out, error: T('pull request sans worktree : seuls « Branche » et « Commits » se relisent', 'pull request with no worktree: only "Branch" and "Commits" can be reviewed') };
      const head = await g(dir, ['rev-parse', '--short', '--verify', '-q', `${opt.head}^{commit}`]);
      if (head.code !== 0 || !line1(head.out)) return { ...out, error: T('le commit de tête de cette pull request n’est pas dans le dépôt local : ouvre la pull request', 'the head commit of this pull request is not in the local repository: open the pull request') };
      out.head = line1(head.out); out.branch = opt.branch ?? null;
    } else {
      const [head, branch] = await Promise.all([g(dir, ['rev-parse', '--short', 'HEAD']), g(dir, ['symbolic-ref', '-q', '--short', 'HEAD'])]);
      if (head.code !== 0) return { ...out, error: T('pas un dépôt git, ou dépôt sans commit', 'not a git repository, or a repository with no commit') };
      out.head = line1(head.out); out.branch = branch.code === 0 ? line1(branch.out) : null;
    }
    let from = 'HEAD';
    if (scope === 'branch' || scope === 'commits') {
      // Même règle que l'état git des sessions (gitpr.ts) : origin/master, sinon origin/main.
      for (const b of ['origin/master', 'origin/main']) if ((await g(dir, ['rev-parse', '--verify', '-q', b])).code === 0) { out.base = b; break; }
      // La base relevée de la pull request d'abord, si elle est dans le dépôt local.
      let sha: string | null = null;
      if (opt.head && opt.baseOid && (await g(dir, ['rev-parse', '--verify', '-q', `${opt.baseOid}^{commit}`])).code === 0) { const mb = await g(dir, ['merge-base', H, opt.baseOid]); sha = mb.code === 0 ? line1(mb.out) : null; }
      if (!sha) {
        if (!out.base) return { ...out, error: T('branche principale inconnue (ni origin/master ni origin/main)', 'main branch unknown (neither origin/master nor origin/main)') };
        const mb = await g(dir, ['merge-base', H, out.base]);
        sha = mb.code === 0 ? line1(mb.out) : null;
      }
      if (!sha) return { ...out, error: T(`aucun commit commun avec ${out.base}`, `no common commit with ${out.base}`) };
      from = sha; out.from = sha;
    }
    if (scope === 'commits') {
      const log = await g(dir, ['log', `--max-count=${MAX_COMMITS}`, '--format=%H%x09%ct%x09%s', `${from}..${H}`]);
      if (log.code !== 0) return { ...out, error: T('lecture des commits en échec', 'reading the commits failed') };
      out.commits = parseLog(log.out);
      const r = pickRange(out.commits, opt.c1, opt.c2);
      out.c1 = r?.c1 ?? null; out.c2 = r?.c2 ?? null;
      if (!r) return out;                                   // aucun commit sur la branche : rien à montrer
    }
    const range = scope === 'commits' ? [`${out.c1}^`, out.c2!] : scope === 'branch' ? [from, H] : ['HEAD'];
    const [ns, nu, un] = await Promise.all([
      g(dir, ['diff', '--name-status', '-z', ...DIFF, ...range]),
      g(dir, ['diff', '--numstat', '-z', ...DIFF, ...range]),
      scope === 'uncommitted' ? g(dir, ['ls-files', '--others', '--exclude-standard', '-z']) : Promise.resolve({ code: 0, out: '' }),
    ]);
    if (ns.code !== 0 || nu.code !== 0) return { ...out, error: T('lecture du diff en échec (délai dépassé ou diff trop gros)', 'reading the diff failed (timeout or diff too large)') };
    return { ...out, ...mergeFiles(parseNameStatus(ns.out), parseNumstat(nu.out), un.code === 0 ? un.out.split('\0') : []) };
  }

  /** Diff unifié d'un fichier de la liste. Les refus sont des réponses (`error`), jamais des exceptions. */
  async file(dir: string, scope: Scope, path: string, opt: ReviewOpt = {}): Promise<ReviewDiff> {
    const l = await this.list(dir, scope, opt), f = l.files.find((x) => x.path === path);
    const no = (error: string): ReviewDiff => ({ path, old: f?.old ?? null, status: f?.status ?? 'M', text: '', error });
    if (l.error) return no(l.error);
    if (!f || !relPathOk(path)) return no(T('fichier absent de la liste des changements', 'file not in the list of changes'));
    if (f.secret) return no(T('fichier de secrets : jamais montré', 'secrets file: never shown'));
    if (f.binary) return no(T('fichier binaire : pas de diff', 'binary file: no diff'));
    let r: { code: number; out: string };
    if (scope === 'last-turn') {
      const text = this.#turnTexts.get(this.#key(dir, scope, opt))?.get(path);
      if (text === undefined) return no(T('dernier tour relu entre-temps : actualise', 'last turn read again meanwhile: refresh'));
      r = { code: 0, out: text };
    } else if (f.status === '?') {
      try { if (statSync(join(dir, path)).size > MAX_DIFF_BYTES) return no(T('fichier trop gros pour être montré (2 Mo au plus)', 'file too large to show (2 MB max)')); } catch { return no(T('fichier introuvable', 'file not found')); }
      r = await this.#git(dir, ['diff', '--no-index', ...DIFF, '--', '/dev/null', path]);
      if (r.code !== 0 && r.code !== 1) return no(T('lecture du diff en échec', 'reading the diff failed'));
    } else {
      if (scope === 'branch' && !l.from) return no(T('point de départ de la branche introuvable', 'starting point of the branch not found'));
      if (scope === 'commits' && (!l.c1 || !l.c2)) return no(T('aucun commit choisi', 'no commit chosen'));
      const range = scope === 'commits' ? [`${l.c1}^`, l.c2!] : scope === 'branch' ? [l.from!, opt.head ?? 'HEAD'] : ['HEAD'];
      r = await this.#git(dir, ['diff', ...DIFF, ...range, '--', ...(f.old ? [f.old] : []), path]);
      if (r.code !== 0) return no(T('lecture du diff en échec (délai dépassé ou diff trop gros)', 'reading the diff failed (timeout or diff too large)'));
    }
    if (r.out.length > MAX_DIFF_BYTES || r.out.split('\n').length > MAX_DIFF_LINES) return no(T('diff trop gros pour être montré (2 Mo ou 50 000 lignes au plus)', 'diff too large to show (2 MB or 50,000 lines max)'));
    if (/^Binary files .* differ$/m.test(r.out) && !/^@@ /m.test(r.out)) return no(T('fichier binaire : pas de diff', 'binary file: no diff'));
    return { path, old: f.old, status: f.status, text: r.out };
  }
}
