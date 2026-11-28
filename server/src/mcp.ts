// SERVEURS MCP D'UNE SESSION — lesquels sont connectés, lesquels ne le sont plus, rangés par groupe comme l'écran
// /mcp de Claude Code (utilisateur, projet, local, claude.ai, plugins, intégrés). Claude Code ne publie cet état nulle
// part hors de son terminal ; on le reconstitue depuis le transcript :
//  - `attachment.type = deferred_tools_delta` : écrit au début d'un tour quand la liste des outils a changé. Porte les
//    outils ajoutés (`addedNames`) et retirés (`removedNames`) — un outil MCP s'appelle `mcp__<serveur>__<outil>` —, et
//    la liste COMPLÈTE, à cet instant, des serveurs en connexion (`pendingMcpServers`), à authentifier
//    (`needsAuthMcpServers`) et en échec (`failedMcpServers`, avec le message d'erreur). Champ absent : liste vide ;
//  - `attachment.type = mcp_instructions_delta` : serveurs qui ont publié des consignes (ajoutés, retirés) ;
//  - `system` / `compact_boundary` : après un /compact, Claude Code annonce de nouveau tous les outils. Le delta suivant
//    remplace donc la liste au lieu de s'y ajouter.
// Un serveur dont TOUS les outils ont été retirés en cours de session est « déconnecté » (le cas du connecteur
// claude.ai qui tombe). ⚠ L'état est celui du DÉBUT DU DERNIER TOUR : rien n'est écrit tant que la session ne repart pas.
// Les groupes viennent de la configuration : `.claude.json` (`mcpServers` = utilisateur, `projects[<dossier>].mcpServers`
// = local) et le `.mcp.json` du dossier (projet) ; les noms disent le reste (`claude.ai …`, `plugin:…`).
// Format non documenté : une ligne illisible est ignorée, jamais fatale.
import { basename, dirname, join, resolve } from 'node:path';
import { fileStamp, isDir, readJson, readText } from './util.ts';
import { type ClaudeJson, trustKey } from './trust.ts';
import { type LineTap, ScheduleScan } from './scheduled.ts';

/** `removed` : retiré exprès (bloqué par une règle, retiré de la configuration) après avoir été connecté ; jamais signalé. */
export type McpStatus = 'connected' | 'pending' | 'needs-auth' | 'failed' | 'lost' | 'removed' | 'disabled' | 'absent';
export type McpGroup = 'local' | 'project' | 'user' | 'claudeai' | 'plugin' | 'builtin' | 'other';
/** Ordre d'affichage des groupes (celui de l'écran /mcp). */
export const MCP_GROUPS: readonly McpGroup[] = ['local', 'project', 'user', 'claudeai', 'plugin', 'builtin', 'other'];

export interface McpServer {
  name: string; group: McpGroup; status: McpStatus;
  /** Outils annoncés (hors outils d'authentification). */
  tools: number;
  error: string | null;
  /** Déconnecté : moment où ses derniers outils ont été retirés. */
  lostAt: number | null;
  /** Retiré (`removed`) : pourquoi. `account` : le compte connecté a changé depuis qu'il s'était connecté ; `blocked` :
   *  bloqué par une règle ; `config` : retiré de la configuration. */
  why: McpWhy | null;
  /** À signaler : connecté plus tôt dans la session et qui ne l'est plus (déconnecté, à authentifier de nouveau, en
   *  échec). Un serveur jamais connecté (plugin jamais authentifié, plugin en échec à chaque démarrage…) ne l'est pas :
   *  il le serait dans toutes les sessions. Ni un serveur désactivé ou retiré exprès. */
  alert: boolean;
}
export type McpWhy = 'account' | 'blocked' | 'config';
export interface McpView {
  /** Début du tour où l'état a été relevé pour la dernière fois ; null si le transcript n'en dit rien. */
  at: number | null;
  servers: McpServer[];
  /** Fichiers de configuration lus (affichés à côté du groupe, comme /mcp). */
  files: { user: string | null; project: string | null };
  /** Serveurs que le poste ne veut pas voir (`ui.mcpHidden`) : absents de `servers`, seulement comptés. */
  hidden: number;
}

/** Ce que le transcript a appris jusqu'ici. Clé d'un serveur : son nom tel qu'il entre dans le nom de ses outils. */
export interface McpFold {
  tools: Map<string, Set<string>>;
  instr: Set<string>;
  names: Map<string, string>;
  pending: string[]; auth: string[]; failed: { name: string; error: string | null }[];
  /** Serveurs qui ont eu de vrais outils (ou publié des consignes) au moins une fois dans la session. */
  ever: Set<string>;
  /** Tous les serveurs nommés au moins une fois (en connexion, à authentifier…), même disparus depuis. */
  known: Set<string>;
  lostAt: Map<string, number>;
  /** Serveurs dont les outils ont été retirés exprès, et pourquoi : bloqués (`removedByBlock`), retirés de la
   *  configuration (`retractedTools[].cause = not_configured`), ou perdus sous un autre compte que celui sous lequel ils
   *  s'étaient connectés. La plupart des retraits ne disent pas leur cause. */
  gone: Map<string, McpWhy>;
  /** Organisation du compte connecté (`credential_org`, écrit au démarrage et à chaque changement de compte). */
  org: string | null;
  /** Heure de cette ligne `credential_org` (ms) ; null : aucune, ou sans date. Dit si la session a repris le compte
   *  connecté APRÈS une bascule (usage.ts, onFormerAccount). */
  orgAt: number | null;
  /** Organisation du compte sous lequel chaque serveur a (re)gagné ses outils ; null : inconnue. */
  addedOrg: Map<string, string | null>;
  at: number | null;
  resetTools: boolean; resetInstr: boolean;
}
export const newFold = (): McpFold => ({ tools: new Map(), instr: new Set(), names: new Map(), pending: [], auth: [], failed: [], ever: new Set(), known: new Set(), lostAt: new Map(), gone: new Map(), org: null, orgAt: null, addedOrg: new Map(), at: null, resetTools: false, resetInstr: false });

/** Clé d'un serveur : son nom comme Claude Code l'écrit dans le nom de ses outils (`claude.ai Microsoft 365` →
 *  `claude_ai_Microsoft_365`). Pour un connecteur claude.ai, Claude Code fusionne aussi les `_` qui se suivent et retire
 *  ceux des bords (`claude.ai Acme - CRM` → `claude_ai_Acme_CRM`). PURE. */
export const mcpKey = (name: string): string => {
  const k = name.replace(/[^A-Za-z0-9_-]/g, '_');
  return name.startsWith('claude.ai ') ? k.replace(/_+/g, '_').replace(/^_+|_+$/g, '') : k;
};
const AUTH_TOOLS = new Set(['authenticate', 'complete_authentication']);
const BUILTIN = new Set(['claude-in-chrome', 'computer-use', 'ide']);
const TOOL_RX = /^mcp__(.+?)__(.+)$/;
/** Serveur et outil d'un nom `mcp__<serveur>__<outil>`. Un nom de serveur peut lui-même contenir `__` (`crm  demo` →
 *  `crm__demo`) : le plus long serveur déjà connu qui convient l'emporte, sinon la coupure au premier `__`. PURE. */
function splitTool(f: McpFold, n: string): [string, string] | null {
  const m = TOOL_RX.exec(n); if (!m) return null;
  const rest = n.slice(5);
  let best = m[1]!;
  for (const k of f.names.keys()) if (k.length > best.length && k.includes('__') && rest.startsWith(k + '__') && rest.length > k.length + 2) best = k;
  return [best, rest.slice(best.length + 2)];
}

const strs = (v: unknown, max = 200): string[] => Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= max) : [];
/** Message d'erreur sans ce qu'une URL peut porter de secret (identifiants, paramètres) : il part vers la page et les
 *  postes distants. PURE. */
export const cleanError = (e: string): string => e.replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/@]*@/gi, '$1')
  .replace(/(\b[a-z][a-z0-9+.-]*:\/\/[^\s?#]*)[?#][^\s]*/gi, '$1?…');
const realTools = (s: Set<string> | undefined): number => { let n = 0; for (const t of s ?? []) if (!AUTH_TOOLS.has(t)) n++; return n; };

/** Applique une ligne du transcript (`line`, texte JSON) à `f`. Ignore tout ce qui n'est pas une des trois lignes
 *  utiles. PURE (modifie `f`). */
export function applyMcpLine(f: McpFold, line: string): void {
  let o: Record<string, unknown>;
  try { o = JSON.parse(line) as Record<string, unknown>; } catch { return; }
  if (!o || typeof o !== 'object' || o.isSidechain === true) return;
  if (o.type === 'system' && o.subtype === 'compact_boundary') { f.resetTools = true; f.resetInstr = true; return; }
  const a = o.attachment as Record<string, unknown> | undefined;
  if (o.type !== 'attachment' || !a || typeof a !== 'object') return;
  const t = typeof o.timestamp === 'string' ? Date.parse(o.timestamp) : NaN;
  if (a.type === 'credential_org') { if (typeof a.organizationUuid === 'string' && a.organizationUuid) { f.org = a.organizationUuid; f.orgAt = Number.isFinite(t) ? t : null; } return; }
  if (a.type === 'mcp_instructions_delta') {
    if (f.resetInstr) { f.instr.clear(); f.resetInstr = false; }
    for (const n of strs(a.removedNames)) {
      const k = mcpKey(n);
      if (f.instr.delete(k) && !realTools(f.tools.get(k)) && Number.isFinite(t)) f.lostAt.set(k, t);
    }
    for (const n of strs(a.addedNames)) { const k = mcpKey(n); f.instr.add(k); f.names.set(k, n); f.known.add(k); f.ever.add(k); f.lostAt.delete(k); }
    return;
  }
  if (a.type !== 'deferred_tools_delta') return;
  if (Number.isFinite(t)) f.at = t;
  const keyOfTool = (n: string): string | null => splitTool(f, n)?.[0] ?? null;
  const blocked = new Set(strs(a.removedByBlock, 400).map(keyOfTool).filter((k): k is string => !!k));
  const unconfigured = new Set((Array.isArray(a.retractedTools) ? a.retractedTools : []).flatMap((x) => {
    const r = x as Record<string, unknown> | null;
    return r && typeof r === 'object' && r.cause === 'not_configured' && typeof r.name === 'string' ? [keyOfTool(r.name) ?? ''] : [];
  }).filter(Boolean));
  const before = new Map<string, number>();
  for (const [k, s] of f.tools) before.set(k, realTools(s));
  // L'annonce complète qui suit un /compact ne porte jamais les listes de serveurs : celles d'avant restent vraies.
  const keepLists = f.resetTools;
  if (f.resetTools) { f.tools.clear(); f.resetTools = false; }
  // Les noms que ce delta donne (en connexion, à authentifier, en échec) servent déjà à couper ses noms d'outils.
  for (const n of [...strs(a.pendingMcpServers), ...strs(a.needsAuthMcpServers),
    ...(Array.isArray(a.failedMcpServers) ? a.failedMcpServers : []).map((x) => typeof x === 'string' ? x : x && typeof x === 'object' && typeof (x as { name?: unknown }).name === 'string' ? (x as { name: string }).name : '')])
    if (n && mcpKey(n).includes('__') && !f.names.has(mcpKey(n))) f.names.set(mcpKey(n), n);
  for (const n of strs(a.removedNames)) {
    const m = splitTool(f, n); if (!m) continue;
    f.tools.get(m[0])?.delete(m[1]);
  }
  for (const n of strs(a.addedNames)) {
    const m = splitTool(f, n); if (!m) continue;
    let s = f.tools.get(m[0]); if (!s) { s = new Set(); f.tools.set(m[0], s); }
    s.add(m[1]);
  }
  const named = (l: string[]): string[] => { for (const n of l) { f.names.set(mcpKey(n), n); f.known.add(mcpKey(n)); } return l; };
  const has = (k: string): boolean => !keepLists || k in a;
  if (has('pendingMcpServers')) f.pending = named(strs(a.pendingMcpServers));
  if (has('needsAuthMcpServers')) f.auth = named(strs(a.needsAuthMcpServers));
  if (has('failedMcpServers')) f.failed = Array.isArray(a.failedMcpServers) ? a.failedMcpServers.flatMap((x) => {
    const r = x as Record<string, unknown> | null;
    const name = typeof x === 'string' ? x : r && typeof r.name === 'string' ? r.name : '';
    if (!name) return [];
    f.names.set(mcpKey(name), name); f.known.add(mcpKey(name));
    return [{ name, error: r && typeof r === 'object' && typeof r.error === 'string' ? cleanError(r.error).slice(0, 300) : null }];
  }) : [];
  // Les serveurs d'avant compris : après un /compact, l'annonce complète ne nomme pas ceux qui sont partis.
  for (const k of new Set([...f.tools.keys(), ...before.keys()])) {
    const n = realTools(f.tools.get(k));
    if (n) {
      if (!(before.get(k) ?? 0)) f.addedOrg.set(k, f.org);              // (re)connecté sous ce compte
      f.ever.add(k); f.lostAt.delete(k); f.gone.delete(k);
    } else if ((before.get(k) ?? 0) > 0) {
      if (!f.tools.has(k)) f.tools.set(k, new Set());                 // a eu des outils : plus « connecté » par ses seules consignes
      if (Number.isFinite(t)) f.lostAt.set(k, t);
      const was = f.addedOrg.get(k) ?? null;
      if (blocked.has(k)) f.gone.set(k, 'blocked');
      else if (unconfigured.has(k)) f.gone.set(k, 'config');
      // Changement de compte : les connecteurs claude.ai et les plugins de l'ancien compte s'en vont, souvent quelques
      // tours plus tard. Pas une panne : /mcp reconnect ne les ramènerait pas.
      else if (was !== null && f.org !== null && was !== f.org) f.gone.set(k, 'account');
    }
  }
}

/** Ce que la configuration dit des serveurs du dossier de la session. */
/** `managed` : serveurs de la configuration gérée (managed-mcp.json). `files.user` : null tant que `.claude.json` n'a pas
 *  pu être lu — on ne sait alors pas ce qui est déclaré. */
export interface McpConfig { user: string[]; local: string[]; project: string[]; managed: string[]; disabled: string[]; files: { user: string | null; project: string | null } }
export const emptyConfig = (): McpConfig => ({ user: [], local: [], project: [], managed: [], disabled: [], files: { user: null, project: null } });

const keysOf = (v: unknown): string[] => v && typeof v === 'object' && !Array.isArray(v) ? Object.keys(v as object) : [];
/** Configuration d'un dossier `cwd` : `claudeJson` (contenu de .claude.json), `mcpJson` (contenu du .mcp.json du
 *  dossier, ou undefined ; ou ceux du dossier et de ses parents, le plus proche d'abord), `managedJson` (contenu de
 *  managed-mcp.json). Seuls les NOMS sont lus : une configuration porte parfois des jetons. PURE. */
export function mcpConfig(claudeJson: unknown, cwd: string | readonly string[] | null, mcpJson: unknown, files: McpConfig['files'] = { user: null, project: null }, managedJson?: unknown): McpConfig {
  const c: McpConfig = { ...emptyConfig(), files };
  const j = claudeJson && typeof claudeJson === 'object' ? claudeJson as Record<string, unknown> : {};
  c.user = keysOf(j.mcpServers);
  const projects = j.projects && typeof j.projects === 'object' ? j.projects as Record<string, unknown> : {};
  // `cwd` : un dossier, ou les clés possibles dans l'ordre (racine du dépôt principal, puis le dossier lui-même) ; la
  // première présente dans `projects` fait foi.
  const byKey = new Map(Object.entries(projects).map(([k, v]) => [trustKey(k), v] as const));
  for (const want of (typeof cwd === 'string' ? [cwd] : cwd ?? []).map(trustKey)) {
    const v = byKey.get(want);
    if (!v || typeof v !== 'object') continue;
    const p = v as Record<string, unknown>;
    c.local = keysOf(p.mcpServers);
    c.disabled = [...strs(p.disabledMcpServers), ...strs(p.disabledMcpjsonServers)];
    break;
  }
  const servers = (j: unknown): string[] => keysOf(j && typeof j === 'object' ? (j as Record<string, unknown>).mcpServers : undefined);
  c.project = [...new Set((Array.isArray(mcpJson) ? mcpJson : [mcpJson]).flatMap(servers))];
  c.managed = servers(managedJson);
  return c;
}

/** Nom lisible d'une clé connue seulement par ses outils. PURE. */
function displayOf(key: string): string {
  if (key.startsWith('claude_ai_')) return 'claude.ai ' + key.slice(10).replace(/_/g, ' ');
  const m = /^plugin_([^_]+)_(.+)$/.exec(key);
  return m ? `plugin:${m[1]}:${m[2]}` : key;
}

/** Groupe d'un serveur, dans l'ordre de priorité de Claude Code (local, projet, utilisateur), puis d'après le nom. PURE. */
export function mcpGroup(name: string, c: McpConfig): McpGroup {
  const k = mcpKey(name), has = (l: string[]) => l.some((n) => mcpKey(n) === k);
  if (has(c.local)) return 'local';
  if (has(c.project)) return 'project';
  if (has(c.user)) return 'user';
  if (name.startsWith('claude.ai ')) return 'claudeai';
  if (name.startsWith('plugin:')) return 'plugin';
  if (BUILTIN.has(name)) return 'builtin';
  return 'other';
}

/** `ui.mcpHidden` : 50 motifs au plus, de 100 caractères au plus ; tout le reste est ignoré. PURE. */
export function parseMcpHidden(v: unknown): string[] {
  return [...new Set(strs(v, 100).map((x) => x.trim()).filter(Boolean))].slice(0, 50);
}
/** Le serveur `name` est-il masqué par un des motifs `hide` ? Un motif est le nom affiché, sans égard à la casse ;
 *  `*` y vaut n'importe quelle suite de caractères (`plugin:demo:*`). PURE. */
export function mcpIsHidden(name: string, hide: readonly string[]): boolean {
  const n = name.toLowerCase();
  return hide.some((p) => new RegExp('^' + p.toLowerCase().split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$').test(n));
}

/** La liste affichée : tout serveur vu dans le transcript ou déclaré dans la configuration, rangé par groupe puis par
 *  nom. `hide` : motifs des serveurs à ne pas montrer (`ui.mcpHidden`) — ni listés, ni signalés. PURE. */
export function mcpServers(f: McpFold, c: McpConfig, hide: readonly string[] = []): McpServer[] {
  const keys = new Map<string, string>();                   // clé → nom affiché
  const put = (k: string, n?: string) => { if (!keys.has(k) || n) keys.set(k, n ?? f.names.get(k) ?? displayOf(k)); };
  for (const k of f.tools.keys()) put(k);
  for (const k of f.instr) put(k);
  for (const k of f.ever) put(k);
  for (const k of f.known) put(k);
  for (const n of [...f.pending, ...f.auth, ...f.failed.map((x) => x.name)]) put(mcpKey(n), n);
  const declared = [...c.local, ...c.project, ...c.user, ...c.managed];
  for (const n of declared) if (!keys.has(mcpKey(n))) put(mcpKey(n), n);
  const isDeclared = (k: string): boolean => declared.some((n) => mcpKey(n) === k);
  const out: McpServer[] = [];
  for (const [k, name] of keys) {
    const s = f.tools.get(k), tools = realTools(s), fail = f.failed.find((x) => mcpKey(x.name) === k);
    const status: McpStatus = fail ? 'failed'
      : f.pending.some((n) => mcpKey(n) === k) ? 'pending'
      : tools ? 'connected'
      : f.gone.get(k) === 'account' ? 'removed'                        // l'ancien compte : ni panne, ni à authentifier
      : f.auth.some((n) => mcpKey(n) === k) || (s && s.size) ? 'needs-auth'
      // Des consignes sans aucun outil connu : un serveur qui ne publie que des consignes. Un serveur qui a eu des
      // outils et les a tous perdus n'est plus connecté, même si le retrait de ses consignes n'est pas (encore) écrit.
      : f.instr.has(k) && !s ? 'connected'
      : c.disabled.some((n) => mcpKey(n) === k) ? 'disabled'            // /mcp disable : un choix, pas une panne
      : f.gone.has(k) ? 'removed'
      // Connecté plus tôt mais déclaré nulle part (configuration lue, gérée, .mcp.json du dossier et de ses parents ;
      // ni claude.ai, ni plugin) : retiré de la configuration depuis. Sans configuration lue, on ne peut pas le dire.
      : f.ever.has(k) ? (c.files.user && mcpGroup(name, c) === 'other' && !isDeclared(k) ? 'removed' : 'lost')
      : 'absent';
    // Nommé une fois (en connexion, en échec…), jamais connecté, et ni listé ni déclaré aujourd'hui : un serveur
    // désinstallé depuis. Pas de ligne « non chargé » pour lui.
    if (status === 'absent' && !isDeclared(k)) continue;
    if (hide.length && mcpIsHidden(name, hide)) continue;
    const alert = status === 'lost' || ((status === 'failed' || status === 'needs-auth') && f.ever.has(k));
    const why: McpWhy | null = status !== 'removed' ? null : f.gone.get(k) ?? 'config';
    out.push({ name, group: mcpGroup(name, c), status, tools, error: fail?.error ?? null, lostAt: status === 'lost' || status === 'removed' ? f.lostAt.get(k) ?? null : null, why, alert });
  }
  out.sort((a, b) => MCP_GROUPS.indexOf(a.group) - MCP_GROUPS.indexOf(b.group) || a.name.localeCompare(b.name));
  return out;
}

/** Noms des serveurs à signaler sur le tableau (`alert`) ; `c` : la configuration du dossier de la session ; `hide` :
 *  les serveurs masqués, jamais signalés. PURE. */
export function mcpDown(f: McpFold, c: McpConfig = emptyConfig(), hide: readonly string[] = []): string[] {
  return mcpServers(f, c, hide).filter((s) => s.alert).map((s) => s.name);
}

const USEFUL = /"(deferred_tools_delta|mcp_instructions_delta|compact_boundary|credential_org)"/;

/** État replié de chaque transcript, tenu par la lecture incrémentale de ScheduleScan (scheduled.ts) : une seule lecture
 *  du transcript pour les deux. Seules les sessions ouvertes sont lues (la page ne demande pas les autres, voir `peek`) ;
 *  un transcript que la boucle ne lit plus depuis `idleMs` (session fermée) est oublié des deux côtés : un état replié
 *  pèse des centaines de noms d'outils, et rouvert il serait relu depuis le début. */
export class McpScan implements LineTap {
  readonly #c = new Map<string, { fold: McpFold; cwd: string | null; at: number }>();
  /** La lecture partagée, à donner aussi à qui lit les tâches planifiées. */
  readonly scan: ScheduleScan;
  readonly idleMs: number;
  #swept = 0;
  /** D'autres abonnés à la même lecture (steps.ts) : ils reçoivent les mêmes lignes, et l'oubli d'un transcript. */
  readonly #also: readonly LineTap[];
  constructor(idleMs = 10 * 60_000, also: readonly LineTap[] = []) { this.scan = new ScheduleScan(this); this.idleMs = idleMs; this.#also = also; }

  reset(path: string): void { this.#c.set(path, { fold: newFold(), cwd: this.#c.get(path)?.cwd ?? null, at: Date.now() }); for (const t of this.#also) t.reset(path); }
  forget(path: string): void { for (const t of this.#also) t.forget?.(path); }
  line(path: string, buf: Buffer, from: number, to: number): void {
    for (const t of this.#also) t.line(path, buf, from, to);
    // Filtre rapide sur les octets avant tout décodage : la plupart des lignes ne sont pas utiles.
    if (!USEFUL.test(buf.toString('latin1', from, Math.min(to, from + 400)))) return;
    const c = this.#c.get(path); if (c) applyMcpLine(c.fold, buf.toString('utf8', from, to));
  }

  /** `size` : taille connue par l'appelant ; inchangée depuis la dernière lecture complète, le fichier n'est pas rouvert.
   *  Disque muet (slowfs.ts) : l'état déjà connu, la suite au tour suivant. `cwd` : le dossier de la session, gardé
   *  pour que le détail lise la même configuration que le tableau. */
  fold(path: string, size?: number, cwd?: string | null): McpFold {
    const now = Date.now();
    if (now - this.#swept >= Math.min(60_000, this.idleMs)) {
      this.#swept = now;
      for (const [p, e] of this.#c) if (p !== path && now - e.at > this.idleMs) { this.#c.delete(p); this.scan.forget(p); }
    }
    this.scan.lines(path, size);
    let c = this.#c.get(path);
    if (!c) { c = { fold: newFold(), cwd: null, at: now }; this.#c.set(path, c); }
    c.at = now;
    if (cwd !== undefined) c.cwd = cwd;
    return c.fold;
  }

  /** L'état déjà replié de `path` et le dossier de sa session, sans rien lire ; null s'il n'a jamais été lu. */
  peek(path: string): { fold: McpFold; cwd: string | null } | null { return this.#c.get(path) ?? null; }
}

/** Dossier sous lequel Claude Code range la configuration locale d'une session (`projects[…]` de .claude.json) : la
 *  racine du dépôt git du dossier — pour un worktree, celle du dépôt principal — ou le dossier lui-même hors dépôt.
 *  Lu sur disque : `.git` (dossier, ou fichier `gitdir:` d'un worktree) et le `commondir` du worktree. */
export function projectRoot(cwd: string): string {
  for (let d = cwd; ; ) {
    const g = join(d, '.git');
    if (fileStamp(g)) {
      if (isDir(g)) return d;
      const m = /^gitdir:\s*(.+?)\s*$/m.exec(readText(g) ?? '');
      if (!m) return d;
      const gitdir = resolve(d, m[1]!), common = (readText(join(gitdir, 'commondir')) ?? '').trim();
      if (!common) return d;
      const c = resolve(gitdir, common);
      return basename(c).toLowerCase() === '.git' ? dirname(c) : d;
    }
    const up = dirname(d); if (up === d) return cwd; d = up;
  }
}

/** Emplacement de la configuration MCP gérée de Claude Code (managed-mcp.json), selon le système. */
export function managedMcpPath(): string {
  if (process.platform === 'win32') return join(process.env.ProgramFiles || 'C:\\Program Files', 'ClaudeCode', 'managed-mcp.json');
  if (process.platform === 'darwin') return '/Library/Application Support/ClaudeCode/managed-mcp.json';
  return '/etc/claude-code/managed-mcp.json';
}

/** Configuration lue sur disque. `.claude.json` vient de `claudeJson` (trust.ts), lu une fois pour tous ses lecteurs. */
export class McpConfigReader {
  /** `.mcp.json` du dossier et de ses parents, et configuration gérée, gardés quelques secondes : la boucle les demande
   *  à chaque tour, pour chaque session. */
  readonly #mcpJson = new Map<string, { at: number; json: unknown[]; path: string | null; root: string }>();
  #managed: { at: number; json: unknown } = { at: -Infinity, json: undefined };
  readonly claudeJson: ClaudeJson; readonly managedFile: () => string | null;
  constructor(claudeJson: ClaudeJson, managedFile: () => string | null = managedMcpPath) { this.claudeJson = claudeJson; this.managedFile = managedFile; }
  read(cwd: string | null): McpConfig {
    const raw = this.claudeJson.read(30_000);                          // assez frais pour des noms de serveurs
    const now = Date.now(), key = cwd ?? '';
    let mj = this.#mcpJson.get(key);
    if (!mj || now - mj.at > 5000) {
      mj = { at: now, json: [], path: null, root: cwd ? projectRoot(cwd) : '' };
      for (let d = cwd; d; ) {
        const p = join(d, '.mcp.json');
        if (fileStamp(p)) { mj.json.push(readJson(p)); mj.path ??= p; }
        const up = dirname(d); if (up === d) break; d = up;
      }
      this.#mcpJson.delete(key); this.#mcpJson.set(key, mj);
      if (this.#mcpJson.size > 200) this.#mcpJson.delete(this.#mcpJson.keys().next().value!);
    }
    if (now - this.#managed.at > 5000) {
      const m = this.managedFile();
      this.#managed = { at: now, json: m && fileStamp(m) ? readJson(m) : undefined };
    }
    // Fichier présent mais jamais lu en entier (réécrit pendant la lecture) : rien n'est « connu ».
    return mcpConfig(raw, cwd ? [mj.root, cwd] : null, mj.json, { user: raw !== undefined ? this.claudeJson.file() : null, project: mj.path }, this.#managed.json);
  }
}
