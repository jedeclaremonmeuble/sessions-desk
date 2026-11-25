// MODULE « workflows » — où en sont les exécutions GitHub Actions des dépôts suivis, dites en une case par dépôt dans
// la ligne de signaux de la page (signalsView) : la branche principale est-elle verte, qu'est-ce qui tourne, qu'est-ce
// qui vient d'échouer ailleurs. Déclaré dans la configuration : "modules": { "workflows": { "repos": ["moi/appli"] } }.
//
// Le serveur interroge GitHub par `gh` (déjà utilisé pour l'état des PR, gitpr.ts), avec le compte connecté du poste :
// par dépôt, la branche principale une fois (`gh repo view`), puis deux listes par passe (`gh run list`) — les
// exécutions de la branche principale, et les dernières toutes branches confondues. Une passe par minute, détachée :
// la boucle d'état n'attend rien, un dépôt illisible garde son dernier relevé, qui vieillit (`at`) et porte `error`.
import { execFile } from 'node:child_process';

const PASS_MS = 60_000, GH_TIMEOUT_MS = 30_000;
const DAY = 24 * 3600e3;
/** Une exécution de la branche principale plus vieille ne dit plus rien de son état. */
const MAIN_KEEP_MS = 14 * DAY;
const MAX_LISTED = 8, MAX_WORKFLOWS = 12;
export const MAX_REPOS = 8;
const FIELDS = 'databaseId,workflowName,status,conclusion,headBranch,event,createdAt,url,displayTitle';

export interface Run { id: number; workflow: string; branch: string; event: string; running: boolean; conclusion: string; title: string; at: number; url: string }
/** Une exécution telle que la page la reçoit. */
export interface RunLine { workflow: string; branch: string; title: string; at: number; url: string }
export interface MainLine extends RunLine { state: 'ok' | 'failed' | 'unknown'; running: boolean }
export interface RepoView {
  repo: string;
  /** Dernier relevé réussi ; null tant qu'aucun n'est revenu. */
  at: number | null;
  /** La dernière passe n'a pas pu lire ce dépôt (gh absent, non connecté, dépôt inconnu) : ce qui suit date de `at`. */
  error: boolean;
  branch: string | null;
  /** Page « Actions » du dépôt. */
  url: string | null;
  /** Par workflow, l'état de la branche principale : sa dernière exécution conclue, et s'il en tourne une. */
  main: MainLine[];
  /** Exécutions en cours ou en file, toutes branches : le compte, et les plus récentes. */
  running: number; active: RunLine[];
  /** Hors branche principale : workflows dont la dernière exécution d'une branche a échoué depuis moins de 24 h. */
  failed: RunLine[];
}
export interface WorkflowsView { at: number; repos: RepoView[] }

const REPO = /^[A-Za-z0-9][\w.-]{0,99}\/[\w.-]{1,100}$/;
/** `modules.workflows.repos` : « propriétaire/dépôt », 8 au plus, doublons retirés ; null si rien de valide. */
export function parseWorkflowRepos(v: unknown): string[] | null {
  const list = v && typeof v === 'object' && !Array.isArray(v) ? (v as { repos?: unknown }).repos : null;
  if (!Array.isArray(list)) return null;
  const out: string[] = [], seen = new Set<string>();
  for (const x of list) {
    if (typeof x !== 'string' || !REPO.test(x.trim()) || seen.has(x.trim().toLowerCase())) continue;
    seen.add(x.trim().toLowerCase()); out.push(x.trim());
    if (out.length >= MAX_REPOS) break;
  }
  return out.length ? out : null;
}

const FAILED = new Set(['failure', 'timed_out', 'startup_failure']);
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[\r\n]+/g, ' ').trim().slice(0, max) : '');

/** Pur : la sortie de `gh run list --json …`. null si ce n'est pas une liste ; une entrée illisible est ignorée. */
export function parseRuns(out: string): Run[] | null {
  let j: unknown; try { j = JSON.parse(out); } catch { return null; }
  if (!Array.isArray(j)) return null;
  const runs: Run[] = [];
  for (const x of j) {
    if (!x || typeof x !== 'object') continue;
    const r = x as Record<string, unknown>;
    const at = typeof r.createdAt === 'string' ? Date.parse(r.createdAt) : NaN, workflow = text(r.workflowName, 60), url = text(r.url, 300);
    if (typeof r.databaseId !== 'number' || !Number.isFinite(at) || !workflow) continue;
    runs.push({ id: r.databaseId, workflow, branch: text(r.headBranch, 100), event: text(r.event, 40), running: r.status !== 'completed',
      conclusion: text(r.conclusion, 30), title: text(r.displayTitle, 90), at, url: /^https:\/\/[\w.-]+\/[^\s"'<>]+$/.test(url) ? url : '' });
  }
  return runs.sort((a, b) => b.at - a.at || b.id - a.id);
}

const lineOf = (r: Run): RunLine => ({ workflow: r.workflow, branch: r.branch, title: r.title, at: r.at, url: r.url });

/**
 * Pur : ce qu'un dépôt montre, de ses exécutions de la branche principale (`main`) et des dernières toutes branches
 * (`all`), toutes deux de la plus récente à la plus ancienne.
 * - branche principale, par workflow : l'état vient de la dernière exécution CONCLUANTE (réussie ou en échec — une
 *   exécution annulée ou sautée ne dit rien, on remonte à la précédente) ;
 * - ailleurs : un échec ne compte que s'il est la dernière exécution de ce workflow sur cette branche (une relance
 *   verte l'efface), et depuis moins de 24 h.
 */
export function repoView(repo: string, branch: string, main: Run[], all: Run[], now: number): RepoView {
  const byFlow = new Map<string, MainLine>();
  for (const r of main) {
    if (r.branch !== branch || now - r.at > MAIN_KEEP_MS) continue;
    const cur = byFlow.get(r.workflow);
    if (!cur) { byFlow.set(r.workflow, { ...lineOf(r), state: r.running ? 'unknown' : FAILED.has(r.conclusion) ? 'failed' : r.conclusion === 'success' ? 'ok' : 'unknown', running: r.running }); continue; }
    if (cur.state !== 'unknown' || r.running) continue;
    if (FAILED.has(r.conclusion)) byFlow.set(r.workflow, { ...lineOf(r), state: 'failed', running: cur.running });
    else if (r.conclusion === 'success') byFlow.set(r.workflow, { ...cur, state: 'ok' });   // verte avant : la ligne reste celle de l'exécution en cours
  }
  const active = all.filter((r) => r.running);
  const failed: RunLine[] = [], seen = new Set<string>();
  for (const r of all) {
    const k = r.workflow + '\n' + r.branch; if (seen.has(k) || r.running) continue;
    seen.add(k);
    if (r.branch !== branch && FAILED.has(r.conclusion) && now - r.at < DAY) failed.push(lineOf(r));
  }
  const any = [...main, ...all].find((r) => r.url);
  const m = any ? /^(https:\/\/[\w.-]+\/[\w.-]+\/[\w.-]+)\/actions\/runs\/\d+/.exec(any.url) : null;
  return { repo, at: now, error: false, branch, url: m ? `${m[1]}/actions` : null,
    main: [...byFlow.values()].sort((a, b) => a.workflow.localeCompare(b.workflow)).slice(0, MAX_WORKFLOWS),
    running: active.length, active: active.slice(0, MAX_LISTED).map(lineOf), failed: failed.slice(0, MAX_LISTED) };
}

/** Lance `gh <args>` ; rend sa sortie, ou null s'il échoue. */
export type GhRunner = (args: string[]) => Promise<string | null>;
const ghRunner: GhRunner = (args) => new Promise((ok) => {
  const p = execFile('gh', args, { windowsHide: true, timeout: GH_TIMEOUT_MS, maxBuffer: 8 << 20, encoding: 'utf8' }, (err, stdout) => ok(err ? null : stdout));
  p.stdin?.end();
});

export class WorkflowsProbe {
  readonly repos: string[];
  readonly #gh: GhRunner;
  #views = new Map<string, RepoView>();
  #branch = new Map<string, string>();
  #at = 0; #running = false;

  constructor(repos: string[], gh: GhRunner = ghRunner) { this.repos = repos; this.#gh = gh; }

  view(): WorkflowsView {
    return { at: this.#at, repos: this.repos.map((r) => this.#views.get(r) ?? { repo: r, at: null, error: false, branch: null, url: null, main: [], running: 0, active: [], failed: [] }) };
  }

  /** Appelée par la boucle d'état : lance une passe détachée par minute, jamais deux à la fois, ne lève jamais. */
  maybeRun(now: number): void {
    if (this.#running || now - this.#at < PASS_MS) return;
    this.#at = now; this.#running = true;
    void this.pass(now).catch(() => { /* une passe manquée garde les relevés précédents */ }).finally(() => { this.#running = false; });
  }

  /** Une passe : chaque dépôt l'un après l'autre. */
  async pass(now: number): Promise<void> {
    for (const repo of this.repos) {
      const v = await this.#read(repo, now);
      const prev = this.#views.get(repo);
      this.#views.set(repo, v ?? (prev ? { ...prev, error: true } : { repo, at: null, error: true, branch: null, url: null, main: [], running: 0, active: [], failed: [] }));
    }
  }

  async #read(repo: string, now: number): Promise<RepoView | null> {
    let branch = this.#branch.get(repo);
    if (!branch) {
      const out = await this.#gh(['repo', 'view', repo, '--json', 'defaultBranchRef', '--jq', '.defaultBranchRef.name']);
      branch = out ? text(out, 100) : ''; if (!branch || /\s/.test(branch) || branch.startsWith('-')) return null;
      this.#branch.set(repo, branch);
    }
    const list = async (extra: string[]): Promise<Run[] | null> => { const out = await this.#gh(['run', 'list', '--repo', repo, '--limit', '40', '--json', FIELDS, ...extra]); return out === null ? null : parseRuns(out); };
    const main = await list(['--branch', branch]); if (!main) return null;
    const all = await list([]); if (!all) return null;
    return repoView(repo, branch, main, all, now);
  }
}
