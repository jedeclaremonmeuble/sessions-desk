// MODULE « workflows » — où en sont les exécutions GitHub Actions des dépôts suivis, dites en une case par dépôt dans
// la ligne de signaux de la page (signalsView) : la branche principale est-elle verte, qu'est-ce qui tourne, qu'est-ce
// qui vient d'échouer ailleurs. Déclaré dans la configuration : "modules": { "workflows": { "repos": ["moi/appli"] } }.
//
// Le serveur interroge GitHub par `gh` (déjà utilisé pour l'état des PR, gitpr.ts), avec le compte connecté du poste :
// par dépôt, la branche principale une fois (`gh repo view`), puis deux listes par passe (`gh run list`) — les
// exécutions de la branche principale, et les dernières toutes branches confondues. Une passe par minute, détachée :
// la boucle d'état n'attend rien, un dépôt illisible garde son dernier relevé, qui vieillit (`at`) et porte `error`.
// Une exécution en échec sur la branche principale est lue une fois de plus (`gh run view --json jobs`) pour dire le
// job et l'étape qui ont cassé (`broken`) ; la réponse est gardée tant que cette exécution reste celle du workflow.
// La page propose d'enquêter sur un échec dans une session neuve, ouverte dans le dossier du dépôt (`dir`).
//
// UNE COMMANDE DU POSTE À LA PLACE DE `gh` — "workflows": { "command": ["node", "C:\\outils\\ci.mjs"] } : pour une
// autre forge ou un autre outil d'intégration continue. Le serveur ne lance alors plus `gh` : une fois par minute il
// lance cette commande (SANS shell, 30 s au plus, rien sur son entrée) et lit sur sa sortie UN objet JSON, ce que la
// page montre, déjà décidé par la commande :
//
//   { "repos": [ {
//     "repo": "moi/appli",                       // le nom montré sur la case
//     "branch": "main",                          // la branche principale
//     "url": "https://ci.example.com/moi/appli", // la page des exécutions (https), facultative
//     "main": [ {                                // par workflow, l'état de la branche principale
//       "id": 501, "workflow": "tests", "branch": "main", "title": "…", "at": "2026-11-19T12:00:00Z", "url": "https://…",
//       "state": "ok" | "failed" | "unknown", "running": false,
//       "broken": { "job": "windows", "step": "Tests", "url": "https://…", "more": 0 }   // ce qui a cassé, facultatif
//     } ],
//     "active": [ { "id": 502, "workflow": "…", "branch": "…", "title": "…", "at": …, "url": "…" } ],   // en cours ou en file
//     "running": 1,                              // leur nombre (à défaut : la longueur de `active`)
//     "failed": [ … ]                            // échecs récents hors branche principale, même forme que `active`
//   } ] }
//
// `id` est un nombre, `at` une date ISO ou des millisecondes. Une entrée illisible est ignorée, les listes sont bornées
// comme celles de `gh`. Avec `repos` aussi dans la configuration, seuls ces dépôts sont gardés, dans cet ordre ; sans,
// ceux que la commande rend (8 au plus). Une commande qui échoue, ou un dépôt qu'elle ne rend plus, garde le dernier
// relevé, marqué `error`. Chaque dépôt lu ainsi porte `source: "command"` : la page ne propose alors aucune commande `gh`.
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
export interface RunLine { id: number; workflow: string; branch: string; title: string; at: number; url: string }
/** Ce qui a cassé dans une exécution : le premier job en échec, sa première étape en échec ('' si aucune n'est dite), l'adresse du job, et combien d'autres jobs ont échoué. */
export interface Broken { job: string; step: string; url: string; more: number }
export interface MainLine extends RunLine { state: 'ok' | 'failed' | 'unknown'; running: boolean; broken?: Broken }
export interface RepoView {
  repo: string;
  /** Dernier relevé réussi ; null tant qu'aucun n'est revenu. */
  at: number | null;
  /** La dernière passe n'a pas pu lire ce dépôt (gh absent, non connecté, dépôt inconnu) : ce qui suit date de `at`. */
  error: boolean;
  branch: string | null;
  /** Page « Actions » du dépôt. */
  url: string | null;
  /** Dossier principal de ce dépôt sur le poste, quand un dépôt relevé a cette origine (ajouté par `view`). */
  dir?: string | null;
  /** Lu par la commande du poste, pas par `gh` : la page ne propose aucune commande `gh` pour ce dépôt. */
  source?: 'command';
  /** Par workflow, l'état de la branche principale : sa dernière exécution conclue, et s'il en tourne une. */
  main: MainLine[];
  /** Exécutions en cours ou en file, toutes branches : le compte, et les plus récentes. */
  running: number; active: RunLine[];
  /** Hors branche principale : workflows dont la dernière exécution d'une branche a échoué depuis moins de 24 h. */
  failed: RunLine[];
}
export interface WorkflowsView { at: number; repos: RepoView[] }
/** Le réglage du module : les dépôts suivis, et la commande du poste qui les lit à la place de `gh` (absente : `gh`). */
export interface WorkflowsModule { repos: string[]; command?: string[] }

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

/** `modules.workflows.command` : programme puis arguments, 20 chaînes au plus, sans saut de ligne ; null si absente ou mal décrite. */
export function parseWorkflowCommand(v: unknown): string[] | null {
  const c = v && typeof v === 'object' && !Array.isArray(v) ? (v as { command?: unknown }).command : null;
  if (!Array.isArray(c) || !c.length || c.length > 20) return null;
  return c.every((a) => typeof a === 'string' && a.length > 0 && a.length <= 400 && !/[\r\n]/.test(a)) && (c[0] as string).trim() ? [...c as string[]] : null;
}
/** `modules.workflows` : des dépôts lus par `gh`, ou une commande du poste (avec ou sans liste de dépôts) ; null : éteint. */
export function parseWorkflows(v: unknown): WorkflowsModule | null {
  const repos = parseWorkflowRepos(v), command = parseWorkflowCommand(v);
  return command ? { repos: repos ?? [], command } : repos ? { repos } : null;
}

const FAILED = new Set(['failure', 'timed_out', 'startup_failure']);
const SAFE_URL = /^https:\/\/[\w.-]+\/[^\s"'<>]+$/;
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
      conclusion: text(r.conclusion, 30), title: text(r.displayTitle, 90), at, url: SAFE_URL.test(url) ? url : '' });
  }
  return runs.sort((a, b) => b.at - a.at || b.id - a.id);
}

/**
 * Pur : la sortie de `gh run view <id> --json jobs`. Rend le premier job en échec ; null quand aucun job n'a échoué
 * (échec au démarrage) ; undefined quand la sortie est illisible — à relire à la passe suivante.
 */
export function parseBroken(out: string): Broken | null | undefined {
  let j: unknown; try { j = JSON.parse(out); } catch { return undefined; }
  const jobs = j && typeof j === 'object' ? (j as { jobs?: unknown }).jobs : null;
  if (!Array.isArray(jobs)) return undefined;
  const bad = jobs.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && FAILED.has(text((x as Record<string, unknown>).conclusion, 30)) && !!text((x as Record<string, unknown>).name, 80));
  const first = bad[0]; if (!first) return null;
  const steps = Array.isArray(first.steps) ? first.steps : [];
  const step = steps.find((x) => !!x && typeof x === 'object' && FAILED.has(text((x as Record<string, unknown>).conclusion, 30))) as Record<string, unknown> | undefined;
  const url = text(first.url, 300);
  return { job: text(first.name, 80), step: step ? text(step.name, 80) : '', url: SAFE_URL.test(url) ? url : '', more: bad.length - 1 };
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : null);
const safeUrl = (v: unknown): string => { const u = text(v, 300); return SAFE_URL.test(u) ? u : ''; };
/** Nom d'un dépôt rendu par la commande : « propriétaire/dépôt », ou un nom simple. */
const NAME = /^[A-Za-z0-9][\w.-]{0,99}(?:\/[\w.-]{1,100})?$/;
/** Une date du contrat : millisecondes, ou date ISO ; NaN sinon. */
const when = (v: unknown): number => (typeof v === 'number' ? v : typeof v === 'string' ? Date.parse(v) : NaN);
/** Une exécution du contrat ; null si elle n'a ni numéro, ni date, ni nom de workflow. */
function readLine(v: unknown): RunLine | null {
  const r = obj(v); if (!r) return null;
  const at = when(r.at), workflow = text(r.workflow, 60);
  if (typeof r.id !== 'number' || !Number.isSafeInteger(r.id) || !Number.isFinite(at) || at <= 0 || !workflow) return null;
  return { id: r.id, workflow, branch: text(r.branch, 100), title: text(r.title, 90), at, url: safeUrl(r.url) };
}
const readLines = (v: unknown, max: number): RunLine[] => (Array.isArray(v) ? v.map(readLine).filter((x): x is RunLine => !!x).slice(0, max) : []);
/**
 * Pur : la sortie de la commande du poste (`modules.workflows.command`, contrat en tête du fichier) → ce que chaque
 * dépôt montre, daté de `now`. null si la sortie n'est pas l'objet attendu ; une entrée illisible est ignorée, un nom de
 * dépôt en double aussi. `only` non vide : seuls ces dépôts, dans cet ordre.
 */
export function readWorkflows(out: string, now: number, only: readonly string[] = []): RepoView[] | null {
  let j: unknown; try { j = JSON.parse(out); } catch { return null; }
  const list = obj(j)?.repos; if (!Array.isArray(list)) return null;
  const got = new Map<string, RepoView>();
  for (const x of list) {
    const r = obj(x); const repo = text(r?.repo, 201);
    if (!r || !NAME.test(repo) || got.has(repo.toLowerCase())) continue;
    const main: MainLine[] = [];
    for (const m of Array.isArray(r.main) ? r.main : []) {
      const line = readLine(m), o = obj(m); if (!line || !o) continue;
      const b = obj(o.broken), job = text(b?.job, 80);
      const more = typeof b?.more === 'number' && Number.isFinite(b.more) && b.more > 0 ? Math.floor(b.more) : 0;
      main.push({ ...line, state: o.state === 'ok' || o.state === 'failed' ? o.state : 'unknown', running: o.running === true,
        ...(b && job ? { broken: { job, step: text(b.step, 80), url: safeUrl(b.url), more } } : {}) });
      if (main.length >= MAX_WORKFLOWS) break;
    }
    const active = readLines(r.active, MAX_LISTED);
    const n = typeof r.running === 'number' && Number.isFinite(r.running) && r.running >= 0 ? Math.floor(r.running) : active.length;
    got.set(repo.toLowerCase(), { repo, at: now, error: false, branch: text(r.branch, 100) || null, url: safeUrl(r.url) || null,
      main: main.sort((a, b) => a.workflow.localeCompare(b.workflow)), running: Math.max(n, active.length), active, failed: readLines(r.failed, MAX_LISTED), source: 'command' });
  }
  // Les dépôts de la configuration, sous le nom qu'elle leur donne.
  if (only.length) return only.flatMap((name) => { const v = got.get(name.toLowerCase()); return v ? [{ ...v, repo: name }] : []; });
  return [...got.values()].slice(0, MAX_REPOS);
}

const lineOf = (r: Run): RunLine => ({ id: r.id, workflow: r.workflow, branch: r.branch, title: r.title, at: r.at, url: r.url });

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

/** Lance la commande du poste ; rend sa sortie, ou null si elle échoue. */
export type CommandRunner = (command: string[]) => Promise<string | null>;
const commandRunner: CommandRunner = (command) => new Promise((ok) => {
  try {
    const p = execFile(command[0]!, command.slice(1), { windowsHide: true, timeout: GH_TIMEOUT_MS, maxBuffer: 8 << 20, encoding: 'utf8' }, (err, stdout) => ok(err ? null : stdout));
    p.stdin?.on('error', () => { /* commande qui ne lit pas son entrée */ });
    p.stdin?.end();
  } catch { ok(null); }   // refusée avant le lancement (un script sans son interpréteur)
});

export class WorkflowsProbe {
  /** Les dépôts montrés : ceux de la configuration ; avec une commande et sans liste, ceux qu'elle a rendus. */
  repos: string[];
  readonly #gh: GhRunner;
  /** La commande du poste qui lit à la place de `gh` (null : `gh`), les dépôts que la configuration nomme, et de quoi la lancer. */
  readonly #command: string[] | null;
  readonly #only: string[];
  readonly #run: CommandRunner;
  #views = new Map<string, RepoView>();
  #branch = new Map<string, string>();
  /** Par dépôt, ce qui a cassé dans chaque exécution en échec encore affichée (null : aucun job en échec). */
  #broken = new Map<string, Map<number, Broken | null>>();
  #at = 0; #running = false;

  constructor(repos: string[], gh: GhRunner = ghRunner, command: string[] | null = null, run: CommandRunner = commandRunner) {
    this.repos = [...repos]; this.#only = [...repos]; this.#gh = gh; this.#command = command && command.length ? command : null; this.#run = run;
  }

  /** `dirOf` : le dossier principal d'un dépôt sur ce poste (Worktrees.mainOf) ; sans lui, aucun dossier n'est dit. */
  view(dirOf?: (repo: string) => string | null): WorkflowsView {
    const repos = this.repos.map((r) => this.#views.get(r) ?? { repo: r, at: null, error: false, branch: null, url: null, main: [], running: 0, active: [], failed: [] });
    return { at: this.#at, repos: dirOf ? repos.map((v) => ({ ...v, dir: dirOf(v.repo) })) : repos };
  }

  /** Appelée par la boucle d'état : lance une passe détachée par minute, jamais deux à la fois, ne lève jamais. */
  maybeRun(now: number): void {
    if (this.#running || now - this.#at < PASS_MS) return;
    this.#at = now; this.#running = true;
    void this.pass(now).catch(() => { /* une passe manquée garde les relevés précédents */ }).finally(() => { this.#running = false; });
  }

  /** Une passe : chaque dépôt l'un après l'autre par `gh`, ou la commande du poste une fois pour tous. */
  async pass(now: number): Promise<void> {
    if (this.#command) { await this.#passCommand(this.#command, now); return; }
    for (const repo of this.repos) {
      const v = await this.#read(repo, now);
      const prev = this.#views.get(repo);
      this.#views.set(repo, v ?? (prev ? { ...prev, error: true } : { repo, at: null, error: true, branch: null, url: null, main: [], running: 0, active: [], failed: [] }));
    }
  }

  /** La commande du poste : ce qu'elle rend remplace les relevés ; en échec, ou pour un dépôt qu'elle ne rend plus, le
   *  dernier relevé reste, marqué en erreur. */
  async #passCommand(command: string[], now: number): Promise<void> {
    let out: string | null; try { out = await this.#run(command); } catch { out = null; }
    const got = out === null ? null : readWorkflows(out, now, this.#only);
    if (got && !this.#only.length) this.repos = [...new Set([...got.map((v) => v.repo), ...this.repos.filter((r) => this.#views.has(r))])].slice(0, MAX_REPOS);
    const by = new Map((got ?? []).map((v) => [v.repo, v]));
    for (const repo of this.repos) {
      const v = by.get(repo), prev = this.#views.get(repo);
      this.#views.set(repo, v ?? (prev ? { ...prev, error: true } : { repo, at: null, error: true, branch: null, url: null, main: [], running: 0, active: [], failed: [], source: 'command' }));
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
    const v = repoView(repo, branch, main, all, now);
    // Ce qui a cassé : une lecture par exécution en échec, gardée tant qu'elle est affichée ; un échec de `gh` se relit à la passe suivante.
    const had = this.#broken.get(repo), keep = new Map<number, Broken | null>();
    for (const w of v.main) {
      if (w.state !== 'failed') continue;
      let b = had?.get(w.id);
      if (b === undefined) { const out = await this.#gh(['run', 'view', String(w.id), '--repo', repo, '--json', 'jobs']); b = out === null ? undefined : parseBroken(out); }
      if (b === undefined) continue;
      keep.set(w.id, b); if (b) w.broken = b;
    }
    this.#broken.set(repo, keep);
    return v;
  }
}
