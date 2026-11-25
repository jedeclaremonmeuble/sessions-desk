// RELECTURE DU DIFF (/api/review, /api/review/file) — ce qu'une branche a changé, pour le relire dans la page au lieu
// d'ouvrir un éditeur ou la pull request. Deux périmètres :
//  - `branch` : tout ce que la branche a commité depuis son point de départ sur la branche principale
//    (`git diff <merge-base> HEAD`) — ce que porte sa pull request ;
//  - `uncommitted` : ce qui n'est pas encore commité (`git diff HEAD`) et les fichiers nouveaux non suivis.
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
import { nowMs } from './util.ts';

export const SCOPES = ['branch', 'uncommitted'] as const;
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
  error?: string;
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
  constructor(git: Git = realGit) { this.#git = git; }

  /** Liste des fichiers changés de `dir` (racine d'un dépôt ou d'un worktree) ; gardée 3 s : ouvrir un fichier la relit. */
  list(dir: string, scope: Scope): Promise<ReviewList> {
    const k = `${dir.toLowerCase()}|${scope}`, c = this.#lists.get(k), now = nowMs();
    if (c && now - c.at < LIST_TTL_MS) return c.list;
    const list = this.#list(dir, scope).catch((e): ReviewList => ({ ...this.#empty(dir, scope), error: (e as Error).message }));
    this.#lists.set(k, { at: now, list });
    if (this.#lists.size > 50) this.#lists.delete(this.#lists.keys().next().value!);
    return list;
  }
  #empty(dir: string, scope: Scope): ReviewList { return { dir, scope, branch: null, head: null, base: null, from: null, files: [], hidden: 0, add: 0, del: 0 }; }

  async #list(dir: string, scope: Scope): Promise<ReviewList> {
    const g = this.#git, out = this.#empty(dir, scope);
    const [head, branch] = await Promise.all([g(dir, ['rev-parse', '--short', 'HEAD']), g(dir, ['symbolic-ref', '-q', '--short', 'HEAD'])]);
    if (head.code !== 0) return { ...out, error: T('pas un dépôt git, ou dépôt sans commit', 'not a git repository, or a repository with no commit') };
    out.head = line1(head.out); out.branch = branch.code === 0 ? line1(branch.out) : null;
    let from = 'HEAD';
    if (scope === 'branch') {
      // Même règle que l'état git des sessions (gitpr.ts) : origin/master, sinon origin/main.
      for (const b of ['origin/master', 'origin/main']) if ((await g(dir, ['rev-parse', '--verify', '-q', b])).code === 0) { out.base = b; break; }
      if (!out.base) return { ...out, error: T('branche principale inconnue (ni origin/master ni origin/main)', 'main branch unknown (neither origin/master nor origin/main)') };
      const mb = await g(dir, ['merge-base', 'HEAD', out.base]);
      const sha = mb.code === 0 ? line1(mb.out) : null;
      if (!sha) return { ...out, error: T(`aucun commit commun avec ${out.base}`, `no common commit with ${out.base}`) };
      from = sha; out.from = sha;
    }
    const range = scope === 'branch' ? [from, 'HEAD'] : ['HEAD'];
    const [ns, nu, un] = await Promise.all([
      g(dir, ['diff', '--name-status', '-z', ...DIFF, ...range]),
      g(dir, ['diff', '--numstat', '-z', ...DIFF, ...range]),
      scope === 'uncommitted' ? g(dir, ['ls-files', '--others', '--exclude-standard', '-z']) : Promise.resolve({ code: 0, out: '' }),
    ]);
    if (ns.code !== 0 || nu.code !== 0) return { ...out, error: T('lecture du diff en échec (délai dépassé ou diff trop gros)', 'reading the diff failed (timeout or diff too large)') };
    return { ...out, ...mergeFiles(parseNameStatus(ns.out), parseNumstat(nu.out), un.code === 0 ? un.out.split('\0') : []) };
  }

  /** Diff unifié d'un fichier de la liste. Les refus sont des réponses (`error`), jamais des exceptions. */
  async file(dir: string, scope: Scope, path: string): Promise<ReviewDiff> {
    const l = await this.list(dir, scope), f = l.files.find((x) => x.path === path);
    const no = (error: string): ReviewDiff => ({ path, old: f?.old ?? null, status: f?.status ?? 'M', text: '', error });
    if (l.error) return no(l.error);
    if (!f || !relPathOk(path)) return no(T('fichier absent de la liste des changements', 'file not in the list of changes'));
    if (f.secret) return no(T('fichier de secrets : jamais montré', 'secrets file: never shown'));
    if (f.binary) return no(T('fichier binaire : pas de diff', 'binary file: no diff'));
    let r: { code: number; out: string };
    if (f.status === '?') {
      try { if (statSync(join(dir, path)).size > MAX_DIFF_BYTES) return no(T('fichier trop gros pour être montré (2 Mo au plus)', 'file too large to show (2 MB max)')); } catch { return no(T('fichier introuvable', 'file not found')); }
      r = await this.#git(dir, ['diff', '--no-index', ...DIFF, '--', '/dev/null', path]);
      if (r.code !== 0 && r.code !== 1) return no(T('lecture du diff en échec', 'reading the diff failed'));
    } else {
      if (scope === 'branch' && !l.from) return no(T('point de départ de la branche introuvable', 'starting point of the branch not found'));
      const range = scope === 'branch' ? [l.from!, 'HEAD'] : ['HEAD'];
      r = await this.#git(dir, ['diff', ...DIFF, ...range, '--', ...(f.old ? [f.old] : []), path]);
      if (r.code !== 0) return no(T('lecture du diff en échec (délai dépassé ou diff trop gros)', 'reading the diff failed (timeout or diff too large)'));
    }
    if (r.out.length > MAX_DIFF_BYTES || r.out.split('\n').length > MAX_DIFF_LINES) return no(T('diff trop gros pour être montré (2 Mo ou 50 000 lignes au plus)', 'diff too large to show (2 MB or 50,000 lines max)'));
    if (/^Binary files .* differ$/m.test(r.out) && !/^@@ /m.test(r.out)) return no(T('fichier binaire : pas de diff', 'binary file: no diff'));
    return { path, old: f.old, status: f.status, text: r.out };
  }
}
