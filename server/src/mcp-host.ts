// SERVEURS MCP DU POSTE, SANS SESSION — leur état et leur connexion au compte du service, demandés à Claude Code
// lui-même hors de toute session :
//  - `claude mcp list` (lancé ici, sans terminal, dans le dossier personnel) dit pour chaque serveur s'il est connecté,
//    à authentifier, en échec ou non configuré. Il interroge chaque serveur : la commande prend plusieurs dizaines de
//    secondes. Elle tourne donc en arrière-plan, jamais dans la file des actions ; la page relit son résultat ;
//  - `claude mcp login <nom>` refait la connexion (OAuth) d'un serveur HTTP/SSE ou d'un connecteur claude.ai. Il exige
//    un terminal : il part dans un onglet de CE poste (Actions.openCommand), comme `claude auth login`, et la connexion
//    se valide dans le navigateur. Aucun jeton n'est lu ni écrit ici.
// Les jetons sont ceux du poste, communs à toutes les sessions : une session déjà ouverte reprend la connexion par
// « /mcp reconnect <nom> », que la page propose ensuite.
// Limite : lancée du dossier personnel, la liste porte les serveurs de l'utilisateur, des plugins et de claude.ai — pas
// ceux qu'un dossier de projet déclare pour lui seul (`.mcp.json`, portée locale).
import { spawn, type ChildProcess } from 'node:child_process';
import { T } from './i18n.ts';
import { cleanError, mcpIsHidden } from './mcp.ts';
import { nowMs } from './util.ts';

export type McpHostStatus = 'connected' | 'needs-auth' | 'failed' | 'not-configured' | 'pending';
export interface McpHostServer { name: string; status: McpHostStatus; error: string | null }
export interface McpHostView {
  /** `running` : une lecture est en cours (les serveurs affichés sont ceux de la précédente). */
  state: 'idle' | 'running';
  /** Fin de la dernière lecture réussie ; null : jamais lue. */
  at: number | null;
  /** Pourquoi la dernière lecture a échoué ; '' sinon. */
  error: string;
  servers: McpHostServer[];
  /** Serveurs que le poste ne veut pas voir (`ui.mcpHidden`) : absents de `servers`, seulement comptés. */
  hidden: number;
}

export const LIST_TTL_MS = 3 * 60_000;
const STATUS: Record<string, McpHostStatus> = { 'connected': 'connected', 'needs authentication': 'needs-auth', 'failed to connect': 'failed', 'not configured': 'not-configured', 'pending approval': 'pending' };
// « <nom>: <adresse ou commande> - <signe> <état>[ — <message>] ». Le signe (✔ ! ✘ - ⏸) n'est pas lu : selon la console,
// il arrive mal codé. L'état, lui, est en clair.
const LINE_RX = /^(.+?) - \S+ (Connected|Needs authentication|Failed to connect|Not configured|Pending approval)\b(?:\s+\S\s+(.*))?$/i;

/** Les serveurs d'une sortie de `claude mcp list`. Le nom s'arrête au premier « : » suivi d'une espace (un nom de
 *  plugin porte lui-même des « : ») ; l'adresse du serveur n'est pas gardée. Ligne illisible : ignorée. PURE. */
export function parseMcpList(out: string): McpHostServer[] {
  const res: McpHostServer[] = [], seen = new Set<string>();
  for (const raw of out.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').split(/\r?\n/)) {
    const m = LINE_RX.exec(raw.trim()); if (!m) continue;
    const cut = m[1]!.indexOf(': '), name = (cut > 0 ? m[1]!.slice(0, cut) : m[1]!.replace(/:$/, '')).trim();
    if (!name || name.length > 200 || seen.has(name)) continue;
    seen.add(name);
    const status = STATUS[m[2]!.toLowerCase()]!;
    res.push({ name, status, error: status === 'failed' && m[3] ? cleanError(m[3]).slice(0, 300) : null });
  }
  return res;
}

/** Nom de serveur admis dans une ligne de commande : lettres, chiffres, espace et « . _ : @ / - », sans tiret en tête
 *  (ce serait une option). Tout le reste est refusé — ni apostrophe, ni « ; », ni « $ », ni accent grave. */
export const MCP_HOST_NAME = /^[A-Za-z0-9][A-Za-z0-9 ._:@/-]{0,119}$/;
/** Commande de l'onglet qui connecte un serveur : `claude mcp login '<nom>'`. Nom refusé ⇒ null. Sous Windows l'onglet
 *  se ferme seul quand la connexion a réussi ; un échec le laisse ouvert, message à l'écran. PURE. */
export function mcpLoginScript(name: string, posix: boolean): string | null {
  if (typeof name !== 'string' || !MCP_HOST_NAME.test(name) || name !== name.trim()) return null;
  const cmd = `claude mcp login '${name}'`;
  return posix ? cmd : `${cmd}; if ($? -and -not $LASTEXITCODE) { exit }`;
}

type Spawn = (args: string[], cwd: string) => ChildProcess;
const defaultSpawn: Spawn = (args, cwd) => spawn('claude', args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });

export class McpHost {
  #p: ChildProcess | null = null;
  #timer: NodeJS.Timeout | null = null;
  #at: number | null = null;
  #error = '';
  #servers: McpHostServer[] = [];
  readonly #home: string; readonly #spawn: Spawn; readonly #ttlMs: number;
  constructor(home: string, spawnFn: Spawn = defaultSpawn, ttlMs = LIST_TTL_MS) { this.#home = home; this.#spawn = spawnFn; this.#ttlMs = ttlMs; }

  /** `hide` : motifs de `ui.mcpHidden`. */
  view(hide: readonly string[] = []): McpHostView {
    const servers = hide.length ? this.#servers.filter((s) => !mcpIsHidden(s.name, hide)) : this.#servers;
    return { state: this.#p ? 'running' : 'idle', at: this.#at, error: this.#error, servers: servers.map((s) => ({ ...s })), hidden: this.#servers.length - servers.length };
  }

  /** Relance `claude mcp list` ; sans effet si une lecture est déjà en cours. Le résultat arrive dans view(). */
  refresh(): void {
    if (this.#p) return;
    let p: ChildProcess, out = '';
    try { p = this.#spawn(['mcp', 'list'], this.#home); }
    catch (e) { this.#error = T('commande claude introuvable : ', 'claude command not found: ') + (e as Error).message; return; }
    this.#p = p;
    const end = (error: string | null): void => {
      if (this.#p !== p) return;
      this.#p = null;
      if (this.#timer) { clearTimeout(this.#timer); this.#timer = null; }
      if (error !== null) { this.#error = error; try { p.kill(); } catch { /* déjà finie */ } return; }
      this.#servers = parseMcpList(out); this.#at = nowMs(); this.#error = '';
    };
    const read = (c: Buffer | string): void => { out = (out + String(c)).slice(-262144); };
    p.stdout?.setEncoding('utf8').on('data', read); p.stderr?.setEncoding('utf8').on('data', read);
    p.on('error', (e) => end(T('commande claude introuvable : ', 'claude command not found: ') + e.message));
    // Un code de sortie non nul avec des serveurs lus reste une liste : seule une sortie sans aucun serveur est un échec.
    p.on('close', (code) => end(code === 0 || parseMcpList(out).length ? null : T(`« claude mcp list » a échoué (code ${code})`, `"claude mcp list" failed (code ${code})`)));
    this.#timer = setTimeout(() => end(T('« claude mcp list » n’a pas répondu à temps', '"claude mcp list" did not answer in time')), this.#ttlMs);
    this.#timer.unref?.();
  }

  /** Arrêt du serveur : la lecture en cours ne lui survit pas. */
  cancel(): void {
    const p = this.#p; this.#p = null;
    if (this.#timer) { clearTimeout(this.#timer); this.#timer = null; }
    if (p) { try { p.kill(); } catch { /* déjà finie */ } }
  }
}
