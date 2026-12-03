// Claude Code installé sur le poste : sa version, le résultat de sa dernière mise à jour automatique, et la connexion du
// compte (jusqu'à quand elle vaut).
//  - la version vient de `claude --version`, lancé sans shell, en passe détachée : jamais attendu par la boucle d'état ;
//  - la mise à jour vient de `~/.claude/.last-update-result.json`, que Claude Code réécrit à chaque tentative. Son
//    format n'est pas documenté : ce qui ne se lit pas est rendu absent, jamais deviné ;
//  - la connexion vient de `claude auth status --json` (Claude Code 2.1.318 et plus pour `loginExpiresAt`), lancée avec
//    la version : seuls `loggedIn`, `authMethod` et `loginExpiresAt` en sont gardés — ni adresse, ni organisation.
// Chaque session porte déjà la version de SON process (`version` du fichier de session, state.ts) : la page compare les
// deux et dit quelles sessions tournent encore sur une version plus ancienne que celle installée (page : versionLag).
// Cadence : le fichier est regardé chaque minute (un `stat`) ; la commande n'est relancée que lorsqu'il a changé, ou
// toutes les 10 minutes — une installation à la main ne l'écrit pas.
import { execFile } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';

const CHECK_MS = 60_000, RUN_MS = 10 * 60_000, RUN_TIMEOUT_MS = 15_000;

export interface ClaudeUpdate { at: number; failed: boolean; outcome: string; from: string | null; to: string | null; error: string | null }
/** La connexion du compte : `expiresAt` null quand Claude Code ne la dit pas (version plus ancienne, clé d'API…). */
export interface ClaudeLogin { loggedIn: boolean; method: string | null; expiresAt: number | null }
export interface ClaudeCodeView { version: string | null; at: number; update: ClaudeUpdate | null; login?: ClaudeLogin | null }

const VERSION = /^\d+(?:\.\d+){1,3}[\w.+-]{0,24}$/;
const ver = (v: unknown): string | null => typeof v === 'string' && VERSION.test(v) ? v : null;
const word = (v: unknown): string | null => typeof v === 'string' && v.trim() ? v.trim().slice(0, 80) : typeof v === 'number' && Number.isFinite(v) ? String(v) : null;

/** Sortie de `claude --version` (« 2.1.332 (Claude Code) ») → la version, null si elle ne commence pas par un numéro. */
export function parseClaudeVersion(stdout: string): string | null {
  return ver(/^\s*(\S+)/.exec(stdout)?.[1]);
}

/** `.last-update-result.json` → la dernière tentative de mise à jour ; null : illisible ou sans date. Une tentative
 *  est en échec quand elle porte un code d'erreur, ou un résultat qui le dit ; un résultat inconnu n'est pas un échec. */
export function parseUpdateResult(text: string): ClaudeUpdate | null {
  let o: Record<string, unknown>;
  try { const j = JSON.parse(text.replace(/^﻿/, '')) as unknown; if (!j || typeof j !== 'object' || Array.isArray(j)) return null; o = j as Record<string, unknown>; } catch { return null; }
  const at = typeof o.timestamp === 'string' ? Date.parse(o.timestamp) : NaN;
  if (!Number.isFinite(at) || at <= 0) return null;
  const outcome = word(o.outcome) ?? word(o.status) ?? '', error = word(o.error_code);
  return { at, failed: error !== null || /fail|error/i.test(outcome), outcome, from: ver(o.version_from), to: ver(o.version_to), error };
}

/** Sortie de `claude auth status --json` → la connexion, null si ce n'est pas l'objet attendu. Pure. */
export function parseAuthStatus(stdout: string): ClaudeLogin | null {
  let o: Record<string, unknown>;
  try { const j = JSON.parse(stdout.replace(/^﻿/, '')) as unknown; if (!j || typeof j !== 'object' || Array.isArray(j)) return null; o = j as Record<string, unknown>; } catch { return null; }
  if (typeof o.loggedIn !== 'boolean') return null;
  const at = typeof o.loginExpiresAt === 'string' ? Date.parse(o.loginExpiresAt) : NaN;
  return { loggedIn: o.loggedIn, method: word(o.authMethod), expiresAt: Number.isFinite(at) && at > 0 ? at : null };
}

/** Ce qu'un autre poste publie de son Claude Code (peers.ts) : liste fermée de champs, null si rien n'est lisible. */
export function readClaudeCode(raw: unknown): ClaudeCodeView | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>, version = ver(o.version);
  const u = o.update && typeof o.update === 'object' && !Array.isArray(o.update) ? o.update as Record<string, unknown> : null;
  const update: ClaudeUpdate | null = u && typeof u.at === 'number' && Number.isFinite(u.at) && u.at > 0
    ? { at: u.at, failed: u.failed === true, outcome: word(u.outcome) ?? '', from: ver(u.from), to: ver(u.to), error: word(u.error) } : null;
  const l = o.login && typeof o.login === 'object' && !Array.isArray(o.login) ? o.login as Record<string, unknown> : null;
  const login: ClaudeLogin | null = l && typeof l.loggedIn === 'boolean'
    ? { loggedIn: l.loggedIn, method: word(l.method), expiresAt: typeof l.expiresAt === 'number' && Number.isFinite(l.expiresAt) && l.expiresAt > 0 ? l.expiresAt : null } : null;
  if (!version && !update && !login) return null;
  return { version, at: typeof o.at === 'number' && Number.isFinite(o.at) ? o.at : 0, update, ...(login ? { login } : {}) };
}

/** Lance la commande et rend sa sortie, null en échec. */
export type VersionRunner = () => Promise<string | null>;
const defaultRunner = (exe: string): VersionRunner => () => new Promise((done) => {
  try { execFile(exe, ['--version'], { timeout: RUN_TIMEOUT_MS, windowsHide: true, maxBuffer: 1 << 16 }, (err, stdout) => done(err ? null : String(stdout))); } catch { done(null); }
});
// `claude auth status` sort en erreur quand personne n'est connecté : sa sortie JSON est gardée quand même.
const defaultAuthRunner = (exe: string): VersionRunner => () => new Promise((done) => {
  try { execFile(exe, ['auth', 'status', '--json'], { timeout: RUN_TIMEOUT_MS, windowsHide: true, maxBuffer: 1 << 16 }, (_err, stdout) => done(stdout ? String(stdout) : null)); } catch { done(null); }
});

export class ClaudeCodeProbe {
  #view: ClaudeCodeView | null = null;
  #checkedAt = 0; #ranAt = 0; #running = false; #stamp: string | null = null;
  readonly #file: string;
  readonly #run: VersionRunner;
  readonly #auth: VersionRunner;

  /** `file` : le fichier de résultat de mise à jour ; `runner`, `authRunner` : injectés par les tests (aucune commande
   *  lancée). */
  constructor(opts: { file: string; exe?: string; runner?: VersionRunner; authRunner?: VersionRunner }) {
    this.#file = opts.file;
    this.#run = opts.runner ?? defaultRunner(opts.exe ?? 'claude');
    this.#auth = opts.authRunner ?? (opts.runner ? () => Promise.resolve(null) : defaultAuthRunner(opts.exe ?? 'claude'));
  }

  view(): ClaudeCodeView | null { return this.#view; }

  /** Appelée par la boucle d'état : ne fait rien entre deux cadences, ne lève jamais, n'attend rien. */
  maybeRun(now: number): Promise<void> | null {
    if (this.#running || (this.#checkedAt && now - this.#checkedAt < CHECK_MS)) return null;
    this.#checkedAt = now; this.#running = true;
    return this.#pass(now).catch(() => { /* un relevé manqué garde le précédent */ }).finally(() => { this.#running = false; });
  }

  async #pass(now: number): Promise<void> {
    let stamp = '';
    try { const st = await stat(this.#file); stamp = `${st.mtimeMs}.${st.size}`; } catch { /* jamais mis à jour par lui-même */ }
    const changed = stamp !== this.#stamp;
    let update = this.#view?.update ?? null;
    if (changed) {
      if (!stamp) update = null;
      else try { update = parseUpdateResult(await readFile(this.#file, 'utf8')); } catch { return; }   // en cours d'écriture : relu à la prochaine passe
      this.#stamp = stamp;
    }
    let version = this.#view?.version ?? null, at = this.#view?.at ?? 0, login = this.#view?.login ?? null;
    if (changed || !this.#ranAt || now - this.#ranAt >= RUN_MS) {
      this.#ranAt = now;
      const out = await this.#run();
      const v = out === null ? null : parseClaudeVersion(out);
      if (v) { version = v; at = now; }
      const a = await this.#auth();
      const l = a === null ? null : parseAuthStatus(a);
      if (l) login = l;   // illisible : la lecture d'avant reste
    }
    this.#view = version || update || login ? { version, at, update, ...(login ? { login } : {}) } : null;
  }
}
