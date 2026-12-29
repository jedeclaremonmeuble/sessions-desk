// État des sessions — portage de la partie « lecture des données » de legacy/sessions-dashboard.ps1
// (Get-SessionMeta, Update-Prompts, Get-OpenSessions, Get-BusyFix, Get-CachedSuggestion, Save-OpenSeen,
// Get-RebootInfo, Write-StatusChanges, Get-State, Get-Closed, Get-NewFolders, favoris, masquées, « vu »).
// Chaque fonction garde le nom de son original en commentaire ; les règles invisibles (ordre, troncatures,
// caches) sont couvertes par les tests de parité (test/parity/).
import { ticketIdOfRef, ticketPeople, ticketsView, openingTicket, topicTicket, type TicketPerson } from './tickets.ts';
import { currentTopic, isWatcherText, PR_SHARED, recapOfLine, stopgapTitle, type Topic } from './topic.ts';
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { uptime } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Config } from './config.ts';
import type { Driver } from './driver.ts';
import { modulesView } from './modules.ts';
import { broadcastRows, isHistoryFromSession, lastNewsAt, lastReplyAt, turnEndOf } from './quiet.ts';
import { UNREACHABLE_AFTER, twinPids, type SendFails } from './reach.ts';
import { expandPasted, recallList, type RecallRow } from './recall.ts';
import { bgTasksNow, interruptionNow, type BgTask, type Interruption } from './hook-events.ts';
import { KeptSuggestions, lastTurn, SuggestionHistory } from './kept-suggestion.ts';
import { modelSwitch } from './model-switch.ts';
import { pendingQueue, type QueuedPrompt } from './queued.ts';
import { pendingSchedules, ScheduleScan } from './scheduled.ts';
import { AgentScan } from './bg-agents.ts';
import { readAccountsSeen, rememberAccount, type AccountsSeen } from './consumption.ts';
import { accountSince, activeAccount, expectedAccount, markActiveAccount, onFormerAccount, readAccountSince, readClaudeUsage, promptSuggestionSetting, usageFile, type Account, type AccountSince } from './usage.ts';
import { isProbeCwd } from './usage-probe.ts';
import { AskJudge, claudeAskAsync } from './asks-judge.ts';
import { lastMessageOf, Points } from './points.ts';
import { awaitedTicket, awaitView, PointTickets } from './point-tickets.ts';
import { awaitedPrUrls, prAwaitView, repoOfPr } from './point-prs.ts';
import { prodAwaitView, prodPrUrls, type ProdSeen } from './point-prod.ts';
import { T } from './i18n.ts';
import type { WaitsSource } from './waits.ts';
import { explainStatus, HOOK_SETTLE_MS, IDLE_CONFIRM_MS, SCREEN_AFTER_MS, type StatusExplain } from './explain.ts';
import { Drafts } from './drafts.ts';
import { Lineage } from './lineage.ts';
import { Folders } from './folders.ts';
import { Delegations } from './delegation.ts';
import { ClaudeJson, claudeJsonPath, TrustReader } from './trust.ts';
import { McpConfigReader, McpScan, mcpDown, mcpServers, projectRoot, type McpView } from './mcp.ts';
import { StepsScan, stepsView } from './steps.ts';
import { TasksScan, tasksView } from './tasks.ts';
import { BrowserScan, browserView } from './browser.ts';
import { btwOpen } from './btw.ts';
import { LaunchWatch, type Observed } from './launch-watch.ts';
import {
  addContent, fileStamp, GUID, ieq, imatch, isDir, isFile, leaf, mtimeMs, netTrim, nowMs, parent, psString, readJson, readTail,
  readTailSoft, setContent, setContentAtomic, splitPathParent, transcriptCreatedAt,
  own,
} from './util.ts';
import { RECENT_SENT, recentRead, recentTouch, type Recent } from './recent.ts';
import { memoryRead, memorySet, type PageMemory } from './page-memory.ts';
import { apiErrorOf } from './blocked.ts';
import { docsRead, docsSet, docsStamps, type Doc, type PageDocs } from './page-docs.ts';
import { cleanLink, cleanWt, inheritJson, parseInherit, type Inherited } from './pr-inherit.ts';
import { metaStamp, packMeta, parseMeta } from './meta-store.ts';
import { mergePrs, otherPrs, prLinkOf, scanPrLinks, type SessionPr } from './session-prs.ts';
import { mkdir, rename, writeFile } from 'node:fs/promises';

/** Titre d'une session après une ligne ai-title / custom-title du transcript. Le titre posé à la main (`custom`,
 *  le dernier lu) l'emporte toujours sur le titre généré, quel que soit l'ordre des lignes. Un titre tiré d'un message
 *  de veilleur ne compte pas, même en custom-title : /branch en écrit un d'après le premier message. Pure. */
export function pickTitle(custom: string | null, line: Record<string, unknown>): { custom: string | null; title: string | null } {
  const c = typeof line.customTitle === 'string' && line.customTitle.trim() && !isWatcherText(line.customTitle) ? line.customTitle.trim() : custom;
  const ai = typeof line.aiTitle === 'string' && line.aiTitle.trim() && !isWatcherText(line.aiTitle) ? line.aiTitle.trim() : null;
  return { custom: c, title: c ?? ai };
}
/** Ce que `meta` relit d'un transcript : sa fin. */
const META_TAIL = 512 * 1024;
export interface Meta {
  path: string | null; len: number; title: string | null;
  /** Dernier titre posé à la main (custom-title : /rename, --name). Prime sur le titre généré, que Claude Code
   *  réécrit pourtant APRÈS lui dans le transcript. */
  customTitle?: string | null; pr: number | null; prUrl: string | null; cwd: string | null;
  /** Toutes les pull requests que le transcript lie (session-prs.ts), de la plus ancienne à la plus récente ;
   *  `prsFull` : la liste couvre le transcript entier, pas seulement la fin relue. */
  prs?: SessionPr[]; prsFull?: boolean;
  reply: string | null; tokens: number | null; model: string | null; wt: string | null; recette: boolean;
  /** Dossiers où les derniers messages de l'agent travaillent (workCiteParts), du plus récent au plus ancien, et la
   *  génération de la liste des worktrees du poste avec laquelle `wt` en a été déduit (linkedGen). */
  workCites?: WorkCite[]; workGen?: number;
  /** Messages tapés pendant que la session travaille, pas encore pris (queued.ts). */
  queued: QueuedPrompt[];
  /** Derniers tours sans nouveauté (quiet.ts) : fin du dernier tour qui comptait ; null si le dernier tour compte. */
  quiet: { at: number; why: string } | null;
  /** Heure de la dernière réponse de l'agent (quiet.ts, lastReplyAt) ; 0 ou absent : aucune dans la partie lue. */
  replyAt?: number;
  /** Création de la session (transcriptCreatedAt) : lue une fois, quand le transcript est trouvé. */
  createdAt: number | null;
  /** Mode de permission (dernière ligne `permission-mode`) et niveau d'effort (dernière réponse) : absents tant que
   *  le transcript ne les dit pas. */
  permMode?: string | null; effort?: string | null;
  /** Dernier mode de permission AUTRE que le mode plan dit par le transcript : celui où « sortir du mode plan »
   *  ramène la session (Actions.leavePlan). Absent tant que le transcript n'en dit aucun. */
  permBase?: string | null;
  /** La dernière réponse est une erreur de l'API écrite par Claude Code (blocked.ts) : sa sorte ; null sinon. */
  apiError?: string | null;
  /** Dernier tour du transcript, commandes locales exclues (kept-suggestion.ts). */
  turn?: string | null;
  /** Dernier résumé de la session écrit par Claude Code (topic.ts, recapOfLine) ; absent ou null : aucun dans la fin relue. */
  recap?: string | null;
}
export interface Prompt { at: unknown; text: string }
export type Spin = { verb: string; tokens: string | null };
export type Session = Record<string, unknown> & {
  pid: number; sessionId: string; title: string | null; status: string; headless: boolean; gitDir: string;
  git: GitInfo | null; prInfo: PrInfo | null; statusSince: number; reply: string | null; name: unknown; cwd: unknown;
};
export type GitInfo = Record<string, unknown> & { worktree?: boolean; nFiles?: number; upstream?: string | null; ahead?: number; merged?: boolean; top?: string };
export type PrInfo = Record<string, unknown> & { state?: string };

const W = String.raw`\p{L}\p{Mn}\p{Nd}\p{Pc}`;
// Chemin de worktree dans le JSON d'un transcript : « C:\\code\\…\\.claude\\worktrees\\x », « C:/…/.claude/worktrees/x »
// ou « /c/Sources/…/.claude/worktrees/x ». Groupes : lecteur (forme C:), lecteur (forme /c), milieu, nom.
const WT_RX = new RegExp(String.raw`(?:(?<![${W}.-])([a-z]):|(?<![${W}/.:-])/([a-z])(?=/))((?:(?:\\\\|/)[${W}.-]+)*?)(?:\\\\|/)\.claude(?:\\\\|/)worktrees(?:\\\\|/)([${W}.-]+)`, 'giu');
// Ce qui, dans un message de l'agent, dit qu'il TRAVAILLE dans un dossier : son dossier courant (champ cwd), un fichier
// qu'il écrit, un `cd` ou un `git -C <dossier>` qui change le dépôt. Pas ce qu'il dit ni ce qu'il inspecte : une session
// qui liste, lit ou supprime des worktrees les cite sans y travailler, et ne doit pas s'y voir rattachée.
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const SHELL_TOOLS = new Set(['Bash', 'PowerShell']);
const GIT_WORK = new Set(['add', 'commit', 'push', 'pull', 'checkout', 'switch', 'restore', 'rebase', 'merge', 'cherry-pick', 'reset', 'revert', 'stash', 'am', 'apply', 'mv', 'rm']);
const CD_RX = /^\s*(?:cd|chdir|pushd|set-location|sl|push-location)\s+(?:-(?:literal)?path\s+)?(['"]?)(.+?)\1\s*$/i;
const GIT_C_RX = /^\s*git(?:\.exe)?\s+-C\s+(['"]?)(.+?)\1\s+([a-z-]+)/i;
/** Dossiers où une commande shell travaille (cd, git -C qui change le dépôt). */
export function shellWorkDirs(cmd: string): string[] {
  const out: string[] = [];
  for (const seg of cmd.split(/&&|\|\||[;|\r\n]/)) {
    const c = CD_RX.exec(seg); if (c) { out.push(c[2]!); continue; }
    const g = GIT_C_RX.exec(seg); if (g && GIT_WORK.has(g[3]!.toLowerCase())) out.push(g[2]!);
  }
  return out;
}
/** Une ligne de transcript (message de l'agent) → les dossiers où il travaille, en JSON (pour WT_RX, qui lit du JSON). */
export function workCites(line: string): string {
  const p = workCiteParts(line), out = [...p.cwd, ...p.tools];
  return out.length ? JSON.stringify(out) : '';
}
/** Les mêmes dossiers, en deux parts : le dossier courant du message (`cwd`), et ce que ses OUTILS disent (`tools` :
 *  fichier écrit, cd, git -C qui change le dépôt). Le dossier courant est sur chaque ligne, que l'agent y travaille
 *  ou non : c'est la part faible (pickWorkWt). */
export function workCiteParts(line: string): { cwd: string[]; tools: string[] } {
  const out = { cwd: [] as string[], tools: [] as string[] };
  let j: { cwd?: unknown; message?: { content?: unknown } };
  try { j = JSON.parse(line) as typeof j; } catch { return out; }
  if (typeof j.cwd === 'string') out.cwd.push(j.cwd);
  const content = j.message?.content;
  if (Array.isArray(content)) for (const b of content as { type?: unknown; name?: unknown; input?: Record<string, unknown> }[]) {
    if (!b || b.type !== 'tool_use' || !b.input || typeof b.name !== 'string') continue;
    if (EDIT_TOOLS.has(b.name)) { const p = b.input.file_path ?? b.input.notebook_path; if (typeof p === 'string') out.tools.push(p); }
    else if (SHELL_TOOLS.has(b.name) && typeof b.input.command === 'string') out.tools.push(...shellWorkDirs(b.input.command));
  }
  return out;
}
/** Les dossiers cités par un message, et s'il porte un appel d'outil (workCiteParts). */
export interface WorkCite { cwd: string[]; tools: string[]; tool: boolean }
/** Messages gardés pour retrouver le worktree de travail sans relire le transcript. */
export const WORK_KEEP = 200;
/** Worktrees LIÉS cités hors `.claude\worktrees` (PURE) : chaque chemin absolu (« C:\x », « C:/x », « /c/x ») est
 *  rapporté à la racine du worktree lié qui le contient (`linked`), dans l'ordre, sans doublon. Les chemins sous
 *  `.claude\worktrees` sont laissés à WT_RX, qui les lit déjà : un même dossier ne doit pas compter deux fois. */
export function linkedCites(cites: readonly string[], linked: (path: string) => string | null): string[] {
  const out: string[] = [];
  for (const raw of cites) {
    let p = raw.replace(/\//g, '\\');
    const msys = /^\\([a-z])(\\|$)/i.exec(p); if (msys) p = msys[1]!.toUpperCase() + ':\\' + p.slice(3);
    if (!/^[a-z]:\\/i.test(p) || /\\\.claude\\worktrees\\/i.test(p)) continue;
    const w = linked(p);
    if (w && !out.some((o) => ieq(o, w))) out.push(w);
  }
  return out;
}
/** Nombre de messages lus pour choisir le worktree de travail. */
export const WORK_MSGS = 10;
/** Worktree de travail d'une session (PURE). `msgs` : ses messages du plus récent au plus ancien, chacun avec les
 *  worktrees ENCORE PRÉSENTS qu'il cite. Parmi les WORK_MSGS derniers messages dont un OUTIL travaille dans un
 *  worktree : le plus récent cité dans au moins 2 messages, à défaut le plus récent cité. Le dossier courant ne
 *  départage que si aucun outil n'en cite : une session lancée dans un worktree partagé, qui écrit dans un autre,
 *  est rattachée à celui où elle écrit — son dossier courant, lui, est sur chaque ligne. */
export function pickWorkWt(msgs: { cwd: string[]; tools: string[] }[]): string | null {
  const pick = (part: 'cwd' | 'tools'): string | null => {
    const cnt = new Map<string, number>(); const order: string[] = []; let n = 0;
    for (const m of msgs) {
      const inLine = new Set(m[part]);
      if (!inLine.size) continue;
      if (++n > WORK_MSGS) break;
      for (const p of inLine) { cnt.set(p, 1 + (cnt.get(p) ?? 0)); if (!order.includes(p)) order.push(p); }
    }
    return order.length ? order.find((p) => (cnt.get(p) ?? 0) >= 2) ?? order[0]! : null;
  };
  return pick('tools') ?? pick('cwd');
}
// Niveau d'effort d'une réponse : champ `effort` de la LIGNE, reconnu avec son voisin `perTurnEffort` — l'entrée d'un
// outil peut porter un champ `effort` à elle, jamais les deux à la suite.
const EFFORT_RX = /"effort":"([a-z]{1,20})","perTurnEffort":"/;
const PERM_LINE = '{"type":"permission-mode"';
/** Ligne `permission-mode` du transcript → le mode (« default », « acceptEdits », « bypassPermissions »…) ; null si
 *  elle ne se lit pas. Pure. */
export function permModeOf(line: string): string | null {
  if (!line.startsWith(PERM_LINE)) return null;
  try { const v = (JSON.parse(line) as { permissionMode?: unknown }).permissionMode; return typeof v === 'string' && /^[A-Za-z]{1,40}$/.test(v) ? v : null; } catch { return null; }
}
/** Ligne de réponse → son niveau d'effort (« low », « medium », « high »…) ; null si elle n'en porte pas. Pure. */
export function effortOf(line: string): string | null { return line.match(EFFORT_RX)?.[1] ?? null; }
const MODEL_RX = /"model":"(claude-[A-Za-z0-9.\-\[\]]+)"/i;
const RECETTE_RX = /dev-deploy\.yml|branch-env\.yml|"skill":"(dev-deploy|deploy-dev|branch-env|brenv)"/i;
// Chemin absolu de Windows (« C:\… ») ou POSIX (« /… », macOS et Linux).
const CWD_RX = /"cwd":"((?:[A-Za-z]:|\/)(?:[^"\\]|\\\\)*)"/i;

/** Ordre de Get-ChildItem sur NTFS : noms comparés en majuscules. */
export function ntfsSort(names: string[]): string[] {
  return names.sort((a, b) => { const x = a.toUpperCase(), y = b.toUpperCase(); return x < y ? -1 : x > y ? 1 : 0; });
}
function listDir(dir: string): string[] { try { return ntfsSort(readdirSync(dir)); } catch { return []; } }

export interface SessionTag { axis: string; v: string; src: string }
const TAG_AXES = new Set(['origine', 'theme', 'domaine', 'outil', 'fonction', 'hd', 'demandeur', 'responsable']);
/** Get-SessionTags : `tags` d'un fichier de l'étiqueteur, filtrés (axe connu, valeur texte de 1 à 60 caractères,
 *  20 au plus) ; null si ce n'est pas un tableau ou qu'il ne reste rien. */
export function cleanTags(raw: unknown): SessionTag[] | null {
  if (!Array.isArray(raw)) return null;
  const out: SessionTag[] = [];
  for (const t of raw) {
    if (out.length >= 20) break;
    if (t === null || typeof t !== 'object' || Array.isArray(t)) continue;
    const { axis, v, src } = t as Record<string, unknown>;
    if (typeof axis !== 'string' || !TAG_AXES.has(axis) || typeof v !== 'string' || v.length < 1 || v.length > 60) continue;
    out.push({ axis, v, src: typeof src === 'string' ? src : '' });
  }
  return out.length ? out : null;
}

// ───── Correction à la main — même règle que le .ps1 (ConvertTo-TagList, Get-SessionTags, Set-SessionTag) ─────
export interface ManualTags { add: { axis: string; v: string }[]; remove: { axis: string; v: string }[] }
const TAG_EDITABLE = new Set(['theme', 'domaine', 'outil', 'fonction']);
function tagList(raw: unknown): { axis: string; v: string }[] {
  const out: { axis: string; v: string }[] = [];
  for (const t of Array.isArray(raw) ? raw : raw === undefined || raw === null ? [] : [raw]) {
    if (out.length >= 20) break;
    if (t === null || typeof t !== 'object') continue;
    const { axis, v } = t as Record<string, unknown>;
    if (typeof axis !== 'string' || !TAG_EDITABLE.has(axis) || typeof v !== 'string' || v.length < 1 || v.length > 60) continue;
    out.push({ axis, v });
  }
  return out;
}
export function parseManual(j: unknown): Map<string, ManualTags> {
  const m = new Map<string, ManualTags>();
  if (!j || typeof j !== 'object' || Array.isArray(j)) return m;
  for (const [k, e] of Object.entries(j as Record<string, unknown>)) {
    if (!GUID.test(k)) continue;
    const o = (e && typeof e === 'object' ? e : {}) as Record<string, unknown>;
    m.set(k, { add: tagList(o.add), remove: tagList(o.remove) });
  }
  return m;
}
/** Le manuel par-dessus l'automatique : retirés écartés, ajoutés à la fin (src « manuel »), sans doublon. Une session
 *  n'a qu'UN thème : celui posé à la main remplace celui de l'étiqueteur. */
export function applyManual(auto: SessionTag[] | null, m: ManualTags | undefined): SessionTag[] | null {
  if (!m) return auto;
  const rm = new Set(m.remove.map((t) => t.axis + '\t' + t.v));
  const seen = new Set<string>(); const out: SessionTag[] = [];
  const theme = m.add.some((t) => t.axis === 'theme');
  for (const t of auto ?? []) { const k = t.axis + '\t' + t.v; if (rm.has(k) || (theme && t.axis === 'theme' && !m.add.some((x) => x.axis === 'theme' && x.v === t.v))) continue; seen.add(k); out.push(t); }
  for (const t of m.add) { const k = t.axis + '\t' + t.v; if (!seen.has(k)) { seen.add(k); out.push({ axis: t.axis, v: t.v, src: 'manuel' }); } }
  return out.length ? out : null;
}
export function checkTag(id: string, axis: string, v: string, vocab: { domaines: string[]; outils: string[]; themes?: string[] }): string | null {
  if (!GUID.test(id)) return T('session inconnue', 'unknown session');
  if (!TAG_EDITABLE.has(axis)) return T('axe non modifiable (theme, domaine, outil ou fonction)', 'axis not editable (theme, domaine, outil or fonction)');
  if (axis === 'theme' && !(vocab.themes ?? []).includes(v)) return T('thème hors liste', 'theme not in the list');
  if (axis === 'domaine' && !vocab.domaines.includes(v)) return T('domaine hors liste', 'domain not in the list');
  if (axis === 'outil' && !vocab.outils.includes(v)) return T('outil hors liste', 'tool not in the list');
  if (axis === 'fonction' && (v.length < 3 || v.length > 40 || !/^[a-z0-9]+(-[a-z0-9]+){0,4}$/.test(v))) return T('fonction : 1 à 5 mots en minuscules reliés par « - », 3 à 40 caractères', 'function: 1 to 5 lowercase words joined by "-", 3 to 40 characters');
  return null;
}
/** Valeurs admises pour les axes fermés. L'étiqueteur n'est pas une pièce du serveur : il publie son vocabulaire dans
 *  `<tags>/_vocab.json` ({ domaines: [...], outils: [...], themes: [...] }) à côté des tags qu'il écrit. À défaut — il n'a pas encore
 *  tourné — la section `tagger` du fichier de configuration (`fallback`). Ni l'un ni l'autre : aucun axe fermé admis. */
export function loadVocab(tagsDir?: string, fallback: { domaines: string[]; outils: string[]; themes?: string[] } = { domaines: [], outils: [] }): { domaines: string[]; outils: string[]; themes: string[] } {
  if (tagsDir) {
    const v = readJson(join(tagsDir, '_vocab.json')) as { domaines?: unknown; outils?: unknown; themes?: unknown } | undefined;
    const list = (x: unknown): string[] => (Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string' && s.length > 0 && s.length <= 60) : []);
    if (v && typeof v === 'object' && (Array.isArray(v.domaines) || Array.isArray(v.outils))) return { domaines: list(v.domaines), outils: list(v.outils), themes: Array.isArray(v.themes) ? list(v.themes) : [...(fallback.themes ?? [])] };   // étiqueteur d'avant les thèmes : ceux du fichier de configuration
  }
  return { domaines: [...fallback.domaines], outils: [...fallback.outils], themes: [...(fallback.themes ?? [])] };
}

/** Dossier proposé par « Nouvelle session » ; `declared` : écrit dans `newSession.folders` de config.json. */
export interface NewFolder { path: string; last: number; count: number; declared?: true; untrusted?: true; branchUntrusted?: true;
  /** Compte Claude attendu dans ce dossier (`newSession.accounts`) ; absent : aucune règle. */
  expects?: string }
/** Fusionne les dossiers récents et les dossiers déclarés : un déclaré déjà récent garde sa place (et sa date),
 *  un déclaré sans session récente vient après les récents, dans l'ordre du fichier. Un dossier disparu n'est
 *  jamais proposé. */
export function withDeclaredFolders(recent: { path: string; last: number; count: number }[], declared: string[], exists: (p: string) => boolean): NewFolder[] {
  const decl = new Set(declared.map((p) => p.toLowerCase()));
  const out: NewFolder[] = recent.filter((e) => exists(e.path)).sort((a, b) => b.last - a.last)
    .map((e) => ({ path: e.path, last: e.last, count: e.count, ...(decl.has(e.path.toLowerCase()) ? { declared: true as const } : {}) }));
  const have = new Set(out.map((e) => e.path.toLowerCase()));
  for (const p of declared) if (!have.has(p.toLowerCase()) && exists(p)) { have.add(p.toLowerCase()); out.push({ path: p, last: 0, count: 0, declared: true }); }
  return out;
}

/** Relevé de process en échec : le dernier réussi vaut encore ce délai (alivePids). */
const ALIVE_HOLD_MS = 30_000;
export class Dashboard {
  readonly cfg: Config;
  /** `.claude.json`, un seul exemplaire pour tous ses lecteurs (approbations, serveurs MCP, navigateur apparié). */
  readonly claudeJson: ClaudeJson;
  readonly driver: Driver;
  /** Fins de tour du hook « Stop » (sessionId → ms) — Front.Stops. */
  readonly stops = new Map<string, number>();
  /** Tâches de fond en cours au dernier hook « Stop » qui les a dites (hook-events.ts), par session. */
  readonly bgTasks = new Map<string, { at: number; tasks: BgTask[] }>();
  /** Dernière interruption d'un tour (hook « Interrupt ») : par qui, pourquoi, d'où. */
  readonly interrupts = new Map<string, Interruption>();
  /** Envois refusés de suite pour console inaccessible, par pid (reach.ts) : tenu par Actions.send, en mémoire. */
  readonly sendFails = new Map<number, SendFails>();
  readonly metaCache = new Map<string, Meta>();
  /** Le cache gardé sur disque entre deux démarrages (meta-store.ts) : ce qui a changé depuis la dernière écriture. */
  #metaGen = 0; #metaSaved = 0; #metaSavedAt = 0; #metaSaving = false;
  /** Worktree connu du poste (worktrees.ts) : son chemin, ou null. Posé par le serveur HTTP ; un dossier ainsi
   *  reconnu peut recevoir une nouvelle session sans être dans la liste des dossiers proposés. */
  knownWorktree: ((path: string) => string | null) | null = null;
  /** Worktree LIÉ relevé qui contient un chemin (worktrees.ts) : un worktree de travail rangé ailleurs que sous
   *  `.claude\worktrees` ; et la génération de cette liste, pour refaire ce qui en a été déduit. Branchés par http.ts. */
  linkedWorktree: ((path: string) => string | null) | null = null;
  linkedGen: (() => number) | null = null;
  /** Worktree relevé dont la branche porte une pull request, et si elle est encore ouverte (worktrees.ts) ; branché par http.ts. */
  prWorktree: ((url: string) => { dir: string; open: boolean } | null) | null = null;
  /** Travail AI-DLC de la session (module `aidlc`, aidlc.ts) ; branché par http.ts, null module éteint ou sans travail. */
  aidlcOf: ((sessionId: string) => unknown) | null = null;
  /** Feature flags de la session (module `flags`, flags.ts) ; branché par http.ts, null module éteint ou sans flag. */
  flagsOf: ((sessionId: string) => unknown) | null = null;
  /** Tableaux de suivi de la session (module `tracking`, tracking.ts) ; branché par http.ts, null module éteint ou sans tableau. */
  trackingOf: ((sessionId: string) => unknown) | null = null;
  readonly wtExists = new Set<string>();
  prompts = new Map<string, Prompt[]>();
  /** Les messages tapés par une AUTRE session (commande `sd`) et les diffusions (même texte dans plusieurs sessions
   *  au même moment) : ils ne disent pas le sujet de celle qui les reçoit. */
  foreignPrompts = new WeakSet<Prompt>();
  /** Lignes de `history.jsonl` pour ↑ / ↓ dans la zone de réponse (recall.ts) : texte entier, collages remis en place. */
  recallRows: RecallRow[] = [];
  histLen = -1;
  seen = new Map<string, number>();
  favs = new Set<string>();
  hidden = new Set<string>();
  /** Sessions consultées récemment dans la page (recent.ts) : la même liste pour toutes les pages de ce poste. */
  recent: Recent[] = [];
  /** Mémoire de la page (page-memory.ts) : ce qu'elle retrouve d'un appareil à l'autre. */
  memory: PageMemory = {};
  /** Documents de la page (page-docs.ts) : textes longs, dont l'état ne rend que les dates. */
  docs: PageDocs = {};
  notifs: Record<string, unknown>[] = [];
  prState: Record<string, PrInfo> = {};
  /** PR et worktree hérités d'une session qui a passé la main (pr-inherit.ts) : le défaut d'une session dont le transcript ne dit rien. */
  prInherit = new Map<string, Inherited>();
  gitState: Record<string, GitInfo> = {};
  /** Dernière lecture d'écran d'un « busy » à vérifier. `read` et `proof` : ce que cette lecture a vu (explain.ts). */
  screenChk = new Map<string, { mark: number; at: number; idleSince: number; logged: boolean; hookRead: boolean; spin?: Spin | null; btw?: boolean; read?: 'ok' | 'unreadable'; proof?: string | null }>();
  sugCache = new Map<string, { mark: number; at: number; text: string | null }>();
  kept = new KeptSuggestions();
  /** Proposition lue à la fin de chaque tour, gardée sur disque pour la conversation complète. */
  readonly sugHistory: SuggestionHistory;
  /** Un message est parti : la proposition gardée est périmée, avant même que son tour soit dans le transcript. */
  dropSuggestion(pid: number, sid: string): void { this.sugCache.delete(String(pid)); this.kept.drop(sid); }
  openSeen = new Map<string, number>();
  openSaved = 0;
  reboot: { at: number; ids: string[] } | null = null;
  rebootView: { at: number; value: unknown } = { at: 0, value: null };
  /** Ce démarrage du serveur est celui qui a constaté le redémarrage de la machine : seul lui rouvre sans clic
   *  (auto-reopen.ts) ; la veille l'éteint dès qu'elle a tranché. */
  rebootFresh = false;
  lastStatus = new Map<string, string>();
  closedScan: { at: number; files: { id: string; path: string; mtime: number }[] } = { at: 0, files: [] };
  readonly bootMs: number;
  /** Juge « attend l'utilisateur ? » (asks-judge.ts) : serveur en écriture (8765 ou 8767 --allow-write), hors --no-background (tests). */
  askJudge: AskJudge | null = null;
  /** Points de chaque session — restés ouverts, ou déclarés par elle (points.ts) : le petit modèle n'est appelé que par le serveur principal
   *  en écriture, hors --no-background ; les autres relisent le fichier. `SD_OPEN_POINTS=0` l'éteint. */
  points!: Points;
  /** L'état des tickets que des points attendent (point-tickets.ts). */
  pointTickets!: PointTickets;
  /** Brouillons de nouvelle session (drafts.ts) : enregistrés sans être lancés. */
  readonly drafts: Drafts;
  /** Filiation : quelle session en a lancé une autre (lineage.ts). */
  readonly lineage: Lineage;
  /** Dossiers où l'utilisateur range ses sessions (folders.ts). */
  readonly folders: Folders;
  /** Mandats de délégation : sessions qui peuvent lancer seules des sessions filles (delegation.ts). */
  readonly delegations: Delegations;
  /** Tâches programmées par les sessions elles-mêmes (scheduled.ts) : lignes utiles de chaque transcript. */
  /** Serveurs MCP de chaque session (mcp.ts) : état replié pendant la lecture des tâches planifiées (une seule lecture). */
  /** Étapes proposées par Claude et déjà lancées (steps.ts), lues pendant la même lecture que les serveurs MCP. */
  readonly stepsScan = new StepsScan();
  /** Liste de tâches que la session tient elle-même (tasks.ts), lue pendant la même lecture. */
  readonly tasksScan = new TasksScan();
  /** Navigateur que chaque session pilote par l'extension (browser.ts), lu pendant la même lecture. */
  readonly browserScan = new BrowserScan();
  readonly mcpScan = new McpScan(undefined, [this.stepsScan, this.browserScan, this.tasksScan]);
  readonly schedScan: ScheduleScan = this.mcpScan.scan;
  /** Sous-agents d'arrière-plan encore au travail (bg-agents.ts) : le tour est fini, pas le travail. */
  readonly agentScan = new AgentScan();
  readonly #mcpConfig: McpConfigReader;
  #stamps = new Map<string, number>();
  /** Approbation des dossiers par Claude Code (trust.ts) : lue, jamais écrite. */
  readonly #trust: TrustReader;
  /** Lancements de nouvelles sessions surveillés jusqu'au démarrage de la session (launch-watch.ts). */
  readonly launches: LaunchWatch;

  constructor(cfg: Config, driver: Driver) {
    this.cfg = cfg;
    this.driver = driver;
    // [Environment]::TickCount64 : millisecondes depuis le démarrage de Windows.
    this.bootMs = Date.now() - Math.round(uptime() * 1000);
    this.reloadSeen(true); this.reloadFavs(true); this.reloadHidden(true); this.reloadRecent(true); this.reloadMemory(true); this.reloadDocs(true); this.reloadTagsManual(true); this.reloadPrInherit(true);
    this.notifs = this.readNotifsFile();
    this.drafts = new Drafts(this.sf('sessions-new-drafts.json'));
    this.lineage = new Lineage(this.sf('sessions-lineage.json'));
    this.folders = new Folders(this.sf('sessions-folders.json'));
    this.sugHistory = new SuggestionHistory(this.sf('sessions-suggestions.json'), readJson, setContentAtomic);
    this.delegations = new Delegations(this.sf('sessions-delegations.json'));
    this.launches = new LaunchWatch(this.sf('sessions-new-launches.json'));
    const claudeJson = new ClaudeJson(() => claudeJsonPath(cfg.claude, (f) => mtimeMs(f) > 0));   // lu une fois pour tous
    this.claudeJson = claudeJson;
    this.#trust = new TrustReader(claudeJson);
    this.#mcpConfig = new McpConfigReader(claudeJson);
    this.initReboot();
    if (cfg.allowWrite && !cfg.noBackground && process.env.SD_ASK_JUDGE !== '0')
      this.askJudge = new AskJudge(this.sf('sessions-ask-verdicts.json'), claudeAskAsync(process.env.SD_CLAUDE_EXE ?? 'claude', process.env.SD_ASK_MODEL ?? 'claude-haiku-5-5'));
    // Le ticket qu'un point attend (point-tickets.ts) : son état est joint au point ; lu par le serveur principal seulement.
    this.pointTickets = new PointTickets(this.sf('sessions-dashboard-point-tickets.json'));
    this.points = new Points(this.sf('sessions-dashboard-points.json'), cfg.primary && cfg.allowWrite && !cfg.noBackground && process.env.SD_OPEN_POINTS !== '0'
      ? claudeAskAsync(process.env.SD_CLAUDE_EXE ?? 'claude', process.env.SD_POINTS_MODEL ?? process.env.SD_ASK_MODEL ?? 'claude-haiku-5-5') : null,
      { legacy: { openPoints: this.sf('sessions-dashboard-open-points.json'), attention: this.sf('sessions-dashboard-attention.json') } });
    // Un ticket d'abord ; sinon une pull request (point-prs.ts), dans le dépôt de la session.
    // Puis une mise en production (point-prod.ts) : avant le merge, car « mise en production de la PR #42 » cite aussi une PR.
    this.points.awaitOf = (wait, sid, since) => awaitView(wait, this.cfg.modules.tickets, (id) => this.pointTickets.reading(id))
      ?? prodAwaitView(wait, this.prRepoOf(sid), this.metaCache.get(sid)?.prUrl ?? null, (url) => this.prInfo(url), (url) => this.prodOf?.(url) ?? null, since)
      ?? prAwaitView(wait, this.prRepoOf(sid), (url) => this.prInfo(url), since);
  }

  // ───── chemins ─────
  f(rel: string): string { return join(this.cfg.claude, rel); }
  get stateDir(): string { return this.f('state'); }
  sf(name: string): string { return join(this.stateDir, name); }
  get sessionsDir(): string { return this.f('sessions'); }
  get projectsDir(): string { return this.f('projects'); }

  /** Relu quand le fichier change (fichiers partagés avec le .ps1, qui fait de même : chacun suit les écritures de l'autre). */
  #changed(path: string, force = false): boolean {
    const m = mtimeMs(path);
    if (!force && this.#stamps.get(path) === m) return false;
    this.#stamps.set(path, m);
    return true;
  }

  // ───── « vu », favoris, masquées ─────
  reloadSeen(force = false): void {
    const p = this.sf('sessions-dashboard-seen.json');
    if (!this.#changed(p, force)) return;
    const j = readJson(p);
    const m = new Map<string, number>();
    if (j && typeof j === 'object' && !Array.isArray(j)) for (const [k, v] of Object.entries(j)) m.set(k, Number(v) || 0);
    this.seen = m;
  }
  /** Set-Seen */
  setSeen(ids: unknown[]): void {
    const now = nowMs();
    for (const id of ids) if (typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id)) this.seen.set(id, now);
    if (!this.cfg.allowWrite) return;
    try { const p = this.sf('sessions-dashboard-seen.json'); setContent(p, JSON.stringify(Object.fromEntries(this.seen))); this.#changed(p, true); } catch { /* comme le .ps1 */ }
  }
  /** L'inverse de setSeen : la marque « vu » de ces sessions est retirée, leur dernier tour redevient « à relire ». */
  setUnseen(ids: unknown[]): void {
    let n = 0;
    for (const id of ids) if (typeof id === 'string' && this.seen.delete(id)) n++;
    if (!n || !this.cfg.allowWrite) return;
    try { const p = this.sf('sessions-dashboard-seen.json'); setContent(p, JSON.stringify(Object.fromEntries(this.seen))); this.#changed(p, true); } catch { /* gardé en mémoire */ }
  }
  reloadFavs(force = false): void {
    const p = this.sf('sessions-dashboard-favs.json');
    if (!this.#changed(p, force)) return;
    const j = readJson(p);
    this.favs = new Set((Array.isArray(j) ? j : j === undefined || j === null ? [] : [j]).map((x) => psString(x)));
  }
  /** Set-Fav */
  setFav(id: string, on: boolean): void {
    if (!GUID.test(id)) return;
    if (on) this.favs.add(id); else this.favs.delete(id);
    try { const p = this.sf('sessions-dashboard-favs.json'); setContent(p, JSON.stringify([...this.favs])); this.#changed(p, true); } catch { /* idem */ }
  }
  reloadRecent(force = false): void {
    const p = this.sf('sessions-dashboard-recent.json');
    if (!this.#changed(p, force)) return;
    this.recent = recentRead(readJson(p));
  }
  /** Une session vient d'être consultée dans une page : en tête de la liste, pour toutes les pages. */
  touchRecent(key: string): boolean {
    const next = recentTouch(this.recent, key, nowMs());
    if (!next) return false;
    this.recent = next;
    try { const p = this.sf('sessions-dashboard-recent.json'); setContent(p, JSON.stringify(next)); this.#changed(p, true); } catch { /* gardé en mémoire */ }
    return true;
  }
  reloadMemory(force = false): void {
    const p = this.sf('sessions-dashboard-page-memory.json');
    if (!this.#changed(p, force)) return;
    this.memory = memoryRead(readJson(p));
  }
  /** La page retient une valeur pour toutes les pages de ce poste. false : clé ou valeur refusée. */
  setMemory(key: unknown, value: unknown): boolean {
    const next = memorySet(this.memory, key, value, nowMs());
    if (!next) return false;
    this.memory = next;
    try { const p = this.sf('sessions-dashboard-page-memory.json'); setContent(p, JSON.stringify(next)); this.#changed(p, true); } catch { /* gardé en mémoire */ }
    return true;
  }
  reloadDocs(force = false): void {
    const p = this.sf('sessions-dashboard-page-docs.json');
    if (!this.#changed(p, force)) return;
    this.docs = docsRead(readJson(p), nowMs());
  }
  /** Le texte gardé sous une clé et sa date ; rien : texte vide, date 0. */
  doc(key: string): Doc { this.reloadDocs(); return (Object.hasOwn(this.docs, key) ? this.docs[key] : undefined) ?? { v: '', at: 0 }; }
  /** La page écrit un texte pour toutes les pages de ce poste (vide : elle l'efface). Rend la date de l'écriture ; null : clé ou texte refusé. */
  setDoc(key: unknown, value: unknown): number | null {
    const at = nowMs(), next = docsSet(this.docs, key, value, at);
    if (!next) return null;
    this.docs = next;
    try { const p = this.sf('sessions-dashboard-page-docs.json'); setContentAtomic(p, JSON.stringify(next)); this.#changed(p, true); } catch { /* gardé en mémoire */ }
    return at;
  }
  reloadHidden(force = false): void {
    const p = this.sf('sessions-dashboard-hidden.json');
    if (!this.#changed(p, force)) return;
    const j = readJson(p);
    this.hidden = new Set((Array.isArray(j) ? j : j === undefined || j === null ? [] : [j]).map((x) => psString(x)));
  }
  /** Set-Hidden */
  setHidden(ids: unknown[], on: boolean): number {
    let n = 0;
    for (const raw of ids) {
      const id = psString(raw);
      if (!GUID.test(id)) continue;
      if (on) { if (!this.hidden.has(id)) { this.hidden.add(id); n++; } } else if (this.hidden.delete(id)) n++;
    }
    try { const p = this.sf('sessions-dashboard-hidden.json'); setContent(p, JSON.stringify([...this.hidden])); this.#changed(p, true); } catch { /* idem */ }
    return n;
  }
  readNotifsFile(): Record<string, unknown>[] {
    const out: Record<string, unknown>[] = [];
    for (const l of readTail(this.sf('sessions-dashboard-notifs.jsonl'), 64 * 1024)) { try { out.push(JSON.parse(l)); } catch { /* ligne cassée */ } }
    return out;
  }

  // ───── Get-SessionTags ─────
  // Écrits par l'étiqueteur (tagger.ts, tâche planifiée) dans state/session-tags/<id>.json ; relus quand le fichier change.
  tagsCache = new Map<string, { k: string; tags: SessionTag[] | null; people: TicketPerson[] | null }>();
  /** Tags de la session : ceux de l'étiqueteur, corrigés à la main (Get-SessionTags). */
  sessionTags(id: string): SessionTag[] | null {
    this.reloadTagsManual();
    return applyManual(this.autoTags(id), this.tagsManual.get(id));
  }
  /** Get-AutoTags */
  autoTags(id: string): SessionTag[] | null {
    if (!id) return null;
    const p = join(this.sf('session-tags'), id + '.json');
    const st = fileStamp(p);
    if (!st) { this.tagsCache.delete(id); return null; }
    const k = `${st.mtimeMs}/${st.size}`;
    let c = this.tagsCache.get(id);
    if (!c || c.k !== k) { const j = readJson(p) as { tags?: unknown; people?: unknown } | undefined; c = { k, tags: cleanTags(j?.tags), people: ticketPeople(j?.people) }; this.tagsCache.set(id, c); }
    return c.tags;
  }
  /** Qui le ticket de la session concerne, tel que l'étiqueteur l'a lu (`people` du contrat de lecture). */
  sessionPeople(id: string): TicketPerson[] | undefined {
    this.autoTags(id);
    return this.tagsCache.get(id)?.people ?? undefined;
  }

  // ───── Correction à la main : sessions-dashboard-tags-manual.json, écrit par le serveur principal ─────
  tagsManual = new Map<string, ManualTags>();
  reloadTagsManual(force = false): void {
    const p = this.sf('sessions-dashboard-tags-manual.json');
    if (!this.#changed(p, force)) return;
    this.tagsManual = parseManual(readJson(p));
  }
  /** Listes fermées : publiées par l'étiqueteur, sinon la section `tagger` du fichier de configuration. */
  tagVocab(): { domaines: string[]; outils: string[]; themes: string[] } { return loadVocab(this.sf('session-tags'), this.cfg.tagVocab); }
  /** Set-SessionTag : null, ou le motif du refus (même texte que le .ps1). */
  setTag(id: string, axis: string, v: string, on: boolean): string | null {
    const err = checkTag(id, axis, v, this.tagVocab()); if (err) return err;
    this.reloadTagsManual();
    let m = this.tagsManual.get(id);
    if (!m) { m = { add: [], remove: [] }; this.tagsManual.set(id, m); }
    const same = (t: { axis: string; v: string }) => t.axis === axis && t.v === v;
    const [from, to] = on ? [m.remove, m.add] : [m.add, m.remove];
    for (let i = from.length - 1; i >= 0; i--) if (same(from[i]!)) from.splice(i, 1);
    // Un seul thème par session : en poser un retire celui qu'on avait posé avant.
    if (on && axis === 'theme') for (let i = m.add.length - 1; i >= 0; i--) if (m.add[i]!.axis === 'theme' && m.add[i]!.v !== v) m.add.splice(i, 1);
    // Un retrait ne s'inscrit que contre un tag AUTOMATIQUE (retirer son propre ajout ne doit pas masquer une future
    // proposition de l'étiqueteur) ; un ajout, seulement s'il n'est pas déjà proposé automatiquement.
    const isAuto = (this.autoTags(id) ?? []).some(same);
    if (on !== isAuto && !to.some(same) && to.length < 20) to.push({ axis, v });
    if (!m.add.length && !m.remove.length) this.tagsManual.delete(id);
    const out: Record<string, ManualTags> = {};
    for (const k of [...this.tagsManual.keys()].sort()) out[k] = this.tagsManual.get(k)!;
    try { const p = this.sf('sessions-dashboard-tags-manual.json'); setContent(p, JSON.stringify(out)); this.#changed(p, true); } catch { /* comme le .ps1 */ }
    return null;
  }

  // ───── Get-SessionMeta ─────
  findTranscript(id: string): string | null {
    for (const d of listDir(this.projectsDir)) {
      const p = join(this.projectsDir, d, id + '.jsonl');
      if (isFile(p)) return p;
    }
    return null;
  }
  meta(id: string, knownPath?: string | null): Meta {
    let c = this.metaCache.get(id);
    if (!c) { const h = this.prInherit.get(id); c = { path: null, len: -1, title: null, pr: h?.pr ?? null, prUrl: h?.prUrl ?? null, cwd: null, reply: null, tokens: null, model: null, wt: h?.wt && isDir(h.wt) ? h.wt : null, recette: false, quiet: null, createdAt: null, queued: [] }; this.metaCache.set(id, c); }
    if (!c.path && knownPath) c.path = knownPath;
    if (!c.path) { c.path = this.findTranscript(id); if (!c.path) return c; }
    if (c.createdAt == null) c.createdAt = transcriptCreatedAt(c.path);
    let size: number;
    try { size = statSync(c.path).size; }
    catch (e) {
      // Transcript déplacé (Claude Code le range sous le dossier de projet du worktree où la session est entrée) : le
      // chemin retenu n'existe plus, on le recherche. Toute autre erreur (disque muet…) garde ce qu'on savait.
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return c;
      const moved = this.findTranscript(id);
      if (!moved) return c;
      c.path = moved; c.len = -1;
      try { size = statSync(moved).size; } catch { return c; }
    }
    // Transcript inchangé, mais la liste des worktrees du poste a changé : le worktree de travail se redéduit des
    // citations gardées (une session au repos n'écrit plus rien, elle garderait sinon ce qu'on savait d'elle).
    if (size === c.len) { if (c.workCites && this.linkedGen && c.workGen !== this.linkedGen()) this.#workWt(c); return c; }
    // Disque muet (slowfs.ts) : la session garde ce qu'on savait d'elle, la lecture est redemandée au tour suivant.
    const read = readTailSoft(c.path, META_TAIL);
    if (!read) return c;
    // Taille AU MOMENT de la lecture : une réponse arrivée en retard n'est pas prise pour l'état d'aujourd'hui.
    c.len = read.size >= 0 ? read.size : size; this.#metaGen++;
    const replyLines: string[] = []; let usageLine: string | null = null; const wtLines: string[] = []; const seenPrs: SessionPr[] = [];
    // Le résumé ne vaut que s'il est dans la fin relue : un résumé plus ancien décrit un sujet plus ancien.
    let recap: string | null = null;
    const tail = read.lines;
    try { c.quiet = lastNewsAt(tail); } catch { c.quiet = null; }
    try { c.replyAt = lastReplyAt(tail); } catch { c.replyAt = 0; }
    c.queued = pendingQueue(tail);
    const turn = lastTurn(tail); c.turn = turn ? own(turn) : null;
    for (const l of tail) {
      if (l.startsWith('{"parentUuid"') && l.includes('"type":"assistant"') && !l.includes('"isSidechain":true')) {
        if (l.includes('"usage"')) usageLine = l;
        const mm = l.match(MODEL_RX); if (mm && mm[1] !== c.model) c.model = own(mm[1]!);
        const ef = effortOf(l); if (ef && ef !== c.effort) c.effort = own(ef);
        if (l.includes('worktrees') || l.includes('"type":"tool_use"')) wtLines.push(l);
        if (!c.recette && l.includes('"type":"tool_use"') && RECETTE_RX.test(l)) c.recette = true;
        if (l.includes('"type":"text"')) replyLines.push(l);
        continue;
      }
      if (l.includes('<local-command-stdout>')) { const sw = modelSwitch(l); if (sw && sw !== c.model) c.model = own(sw); }
      if (l.startsWith(PERM_LINE)) { const pm = permModeOf(l); if (pm && pm !== c.permMode) c.permMode = own(pm); if (pm && pm !== 'plan' && pm !== c.permBase) c.permBase = own(pm); continue; }
      { const rc = recapOfLine(l); if (rc) { recap = rc; continue; } }
      if (l.startsWith('{"type":"ai-title"') || l.startsWith('{"type":"custom-title"')) {
        try { const j = JSON.parse(l) as Record<string, unknown>; const t = pickTitle(c.customTitle ?? null, j); c.customTitle = t.custom; if (t.title) c.title = t.title; } catch { /* ligne cassée */ }
      } else if (l.startsWith('{"type":"pr-link"')) {
        try { const j = JSON.parse(l) as Record<string, unknown>; c.pr = (j.prNumber as number) ?? null; c.prUrl = (j.prUrl as string) ?? null; } catch { /* idem */ }
        const sp = prLinkOf(l); if (sp && seenPrs[seenPrs.length - 1]?.url !== sp.url) seenPrs.push(sp);
      } else if (!c.cwd) {
        const m = imatch(l, CWD_RX);
        if (m) {
          // Le dossier d'où reprendre est celui du LANCEMENT : celui dont le nom « aplati » est le dossier du transcript.
          const slug = leaf(parent(c.path));
          let cand = m[1]!.replace(/\\\\/g, '\\');
          while (cand && !ieq(cand.replace(/[^A-Za-z0-9]/g, '-'), slug)) cand = splitPathParent(cand);
          if (cand) c.cwd = own(cand);
        }
      }
    }
    // Worktree de travail (pickWorkWt) : parmi les derniers messages dont un outil TRAVAILLE dans un worktree encore
    // présent (fichier écrit, cd, git -C qui change le dépôt), le plus RÉCENT cité dans au moins 2 messages ; à défaut,
    // le plus récent cité ; le dossier courant ne départage que si aucun outil n'en cite. Un worktree seulement nommé,
    // lu ou supprimé ne compte pas. Passé les WORK_MSGS messages du dossier courant, seules les lignes d'outil sont
    // encore analysées : l'écriture ailleurs peut être loin derrière les derniers messages.
    // Toutes les pull requests de la session : ce que cette fin de transcript en dit s'ajoute à ce qu'on savait ; un
    // transcript plus long que la fin relue est lu une fois en entier, hors de la boucle (#fillPrs).
    if (recap !== (c.recap ?? null)) c.recap = recap ? own(recap) : null;
    if (seenPrs.length) c.prs = mergePrs(c.prs ?? [], seenPrs);
    if (!c.prsFull) { if (c.len <= META_TAIL) c.prsFull = true; else if (c.prs?.length) this.#fillPrs(c); }
    c.workCites = wtLines.slice(-WORK_KEEP).reverse().map((l) => ({ ...workCiteParts(l), tool: l.includes('"type":"tool_use"') }));
    this.#workWt(c);
    // Taille du contexte = entrée + cache lu + cache écrit du dernier appel au modèle.
    if (usageLine) {
      const u = usageLine.slice(usageLine.indexOf('"usage"')); let t = 0;
      for (const k of ['input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens']) { const mm = u.match(new RegExp(`"${k}":(\\d+)`, 'i')); if (mm) t += Number(mm[1]); }
      if (t) c.tokens = t;
    }
    c.apiError = null;
    for (let i = replyLines.length - 1; i >= 0 && i >= replyLines.length - 4; i--) {
      try {
        const j = JSON.parse(replyLines[i]!) as { type?: string; isSidechain?: unknown; message?: { content?: unknown } };
        if (!ieq(j.type, 'assistant') || j.isSidechain) continue;
        const content = j.message?.content;
        const texts = Array.isArray(content) ? content.filter((b) => b && typeof b === 'object' && ieq(psString((b as { type?: unknown }).type), 'text')) : [];
        const last = texts.length ? (texts[texts.length - 1] as { text?: unknown }).text : null;
        const t = netTrim(psString(last));
        if (t) { c.reply = t.length > 900 ? own('… ' + t.slice(t.length - 900)) : t; const ae = apiErrorOf(j); c.apiError = ae ? own(ae) : null; break; }
      } catch { /* ligne cassée */ }
    }
    return c;
  }

  /** Lecture entière d'un transcript pour ses pull requests anciennes : une à la fois, sans bloquer la boucle. Un
   *  échec laisse `prsFull` à faux : la lecture est redemandée quand le transcript change. */
  #prScans = new Set<Meta>(); #prScanChain: Promise<void> = Promise.resolve();
  #fillPrs(c: Meta): void {
    const path = c.path; if (!path || this.#prScans.has(c)) return;
    this.#prScans.add(c);
    this.#prScanChain = this.#prScanChain.then(() => scanPrLinks(path)).then((all) => {
      this.#prScans.delete(c);
      if (!all) return;
      c.prs = mergePrs(all, c.prs ?? []); c.prsFull = true; this.#metaGen++;
    }).catch(() => { this.#prScans.delete(c); });
  }
  /** Les autres pull requests d'une session, pour la page ; rien quand elle n'a que la courante. */
  #morePrs(m: Meta): { prs?: ReturnType<typeof otherPrs> } {
    const l = otherPrs(m.prs, m.prUrl, (url) => this.prInfo(url)?.state ?? null);
    return l.length ? { prs: l } : {};
  }

  // ───── Update-Prompts / Get-Prompts ─────
  updatePrompts(): void {
    const hist = this.f('history.jsonl');
    let size: number;
    try { size = statSync(hist).size; } catch { return; }
    if (size === this.histLen) return;
    const read = readTailSoft(hist, 3 * 1024 * 1024);
    if (!read) return;                        // disque muet : les prompts connus restent, relu au tour suivant
    this.histLen = read.size >= 0 ? read.size : size;
    const p = new Map<string, Prompt[]>();
    const rows: { sid: string; at: unknown; display: string }[] = [], made: Prompt[] = [], recall: RecallRow[] = [];
    for (const l of read.lines) {
      let h: Record<string, unknown>;
      try { h = JSON.parse(l); } catch { continue; }
      if (!h || !h.sessionId) continue;
      const sid = psString(h.sessionId);
      let list = p.get(sid); if (!list) { list = []; p.set(sid, list); }
      const d = psString(h.display);
      const pr: Prompt = { at: h.timestamp ?? null, text: d.slice(0, Math.min(400, d.length)) };
      if (isHistoryFromSession(d, h.pastedContents)) this.foreignPrompts.add(pr);
      list.push(pr); rows.push({ sid, at: h.timestamp, display: d }); made.push(pr);
      recall.push({ sid, project: psString(h.project), text: expandPasted(d, h.pastedContents), foreign: false });
    }
    for (const i of broadcastRows(rows)) this.foreignPrompts.add(made[i]!);
    made.forEach((pr, i) => { if (this.foreignPrompts.has(pr)) recall[i]!.foreign = true; });
    this.prompts = p; this.recallRows = recall;
  }
  /** Prompts à rappeler par ↑ dans la zone de réponse de la session `id` (dossier `cwd`), du plus récent au plus ancien. */
  recallPrompts(id: string, cwd: string): string[] { return recallList(this.recallRows, id, cwd); }
  getPrompts(id: string, count: number): Prompt[] { const l = this.prompts.get(id); return l ? l.slice(-count) : []; }
  /** Sujet ACTUEL d'une session : le dernier ticket (module « tickets », ex. HD-xxxxxx) cité dans SES prompts tapés (tous, pas seulement les 6 affichés),
   *  sauf s'il est déjà dans le premier message (pas de changement de sujet). Un message tapé par une autre session ne
   *  compte pas (topicTicket), une diffusion non plus (broadcastRows). Le titre (ai-title) est figé au premier sujet : la page le complète par « → HD-… ». */
  topicHd(id: string): string | null {
    const pat = this.cfg.modules.tickets?.pattern; if (!pat) return null;
    const l = this.prompts.get(id); if (!l) return null;
    return topicTicket(l.map((p) => ({ text: psString(p.text), foreign: this.foreignPrompts.has(p) })), pat);
  }

  /** Ticket cité par le premier message de la session (openingTicket) : avec son titre, ce qui dit son sujet. */
  openHd(id: string): string | null {
    const pat = this.cfg.modules.tickets?.pattern, l = pat ? this.prompts.get(id) : null;
    return pat && l ? openingTicket(l.slice(0, 1).map((p) => ({ text: psString(p.text), foreign: this.foreignPrompts.has(p) })), pat) : null;
  }

  /** Titre d'un ticket : celui que l'étiqueteur a lu (son cache, state/session-tags, relu quand le fichier change),
   *  sinon celui que le serveur a lu lui-même par le connecteur du poste (point-tickets.ts). `want` : s'il manque, le
   *  ticket est noté à lire (topicWanted, repris par la boucle d'état). */
  topicWanted = new Set<string>();
  #ticketTitles: Record<string, { title?: unknown } | undefined> = {};
  ticketTitle(ref: string, want = false): string | null {
    const t = this.cfg.modules.tickets; if (!t) return null;
    const p = join(this.sf('session-tags'), '_hd-domains.json');
    if (this.#changed(p)) { const j = readJson(p); this.#ticketTitles = j && typeof j === 'object' ? j as Record<string, { title?: unknown }> : {}; }
    const id = ticketIdOfRef(ref, t), e = this.#ticketTitles[id];
    const title = (e && typeof e.title === 'string' ? e.title.trim() : '') || this.pointTickets.reading(id)?.title.trim() || null;
    if (!title && want) this.topicWanted.add(id);
    return title;
  }
  /** Nombre de sessions connues dont telle pull request est la courante ; recompté quand un transcript a été relu. */
  #prShare: { gen: number; n: Map<string, number> } | null = null;
  #prSharedBy(url: string): number {
    if (!this.#prShare || this.#prShare.gen !== this.#metaGen) {
      const n = new Map<string, number>();
      for (const m of this.metaCache.values()) if (m.prUrl) n.set(m.prUrl, (n.get(m.prUrl) ?? 0) + 1);
      this.#prShare = { gen: this.#metaGen, n };
    }
    return this.#prShare.n.get(url) ?? 0;
  }
  /** Ce dont la session parle maintenant, quand son titre ne le dit plus (topic.ts) ; null : le titre suffit. */
  topicOf(id: string, m: Meta, title: string | null, want = false): Topic | null {
    const hd = this.topicHd(id), info = this.prInfo(m.prUrl);
    const first = m.prs?.[0]?.url ?? null, l = this.prompts.get(id);
    return currentTopic({
      title, ticket: hd ? { ref: hd, title: this.ticketTitle(hd, want) } : null,
      pr: m.pr && m.prUrl ? { n: m.pr, title: typeof info?.title === 'string' ? info.title : null, open: ieq(psString(info?.state), 'OPEN'), later: !!first && first !== m.prUrl, shared: this.#prSharedBy(m.prUrl) >= PR_SHARED } : null,
      recap: m.recap ?? null, prompts: l ? l.filter((p) => !this.foreignPrompts.has(p)).length : 0,
    });
  }

  /** Titre de secours d'une session que Claude Code n'a pas titrée (stopgapTitle) : sa pull request, son ticket (le
   *  dernier cité, sinon celui de son premier message), son dernier résumé, le début de son premier message. */
  untitledTitle(id: string, m: Meta, want = false): string | null {
    const l = this.prompts.get(id) ?? [], rows = l.map((p) => ({ text: psString(p.text), foreign: this.foreignPrompts.has(p) }));
    const pat = this.cfg.modules.tickets?.pattern;
    const hd = this.topicHd(id) ?? (pat ? openingTicket(rows, pat) : null), info = this.prInfo(m.prUrl);
    return stopgapTitle({
      pr: m.pr && m.prUrl ? { n: m.pr, title: typeof info?.title === 'string' ? info.title : null, shared: this.#prSharedBy(m.prUrl) >= PR_SHARED } : null,
      ticket: hd ? { ref: hd, title: this.ticketTitle(hd, want) } : null, recap: m.recap ?? null, firstPrompt: rows.find((r) => !r.foreign && !isWatcherText(r.text))?.text ?? null,
    });
  }

  // ───── PR, git ─────
  get prFile(): string { return this.sf('sessions-dashboard-pr.json'); }
  get gitFile(): string { return this.sf(`sessions-dashboard-git${this.cfg.suffix}.json`); }
  readPrState(): void {
    this.reloadPrInherit();
    if (!this.#changed(this.prFile)) return;
    const j = readJson(this.prFile);
    if (j && typeof j === 'object') this.prState = j as Record<string, PrInfo>;
  }
  get prInheritFile(): string { return this.sf('sessions-dashboard-pr-inherit.json'); }
  /** Worktree de travail (pickWorkWt) : parmi les derniers messages dont un outil TRAVAILLE dans un worktree encore
   *  présent (fichier écrit, cd, git -C qui change le dépôt), le plus RÉCENT cité dans au moins 2 messages ; à défaut,
   *  le plus récent cité ; le dossier courant ne départage que si aucun outil n'en cite. Un worktree seulement nommé,
   *  lu ou supprimé ne compte pas. Passé les WORK_MSGS messages du dossier courant, seules les lignes d'outil sont
   *  encore analysées : l'écriture ailleurs peut être loin derrière les derniers messages. Un worktree est un dossier
   *  sous `.claude\worktrees` (WT_RX) ou tout worktree LIÉ relevé sur le poste (linkedWorktree). */
  #workWt(c: Meta): void {
    c.workGen = this.linkedGen?.() ?? 0;
    const present = (cites: string[]): string[] => {
      const out: string[] = [];
      if (cites.length) for (const m of JSON.stringify(cites).matchAll(WT_RX)) {
        const drive = m[1] ?? m[2] ?? '';
        const p = drive.toUpperCase() + ':' + (m[3] ?? '').replace(/\\\\|\//g, '\\') + '\\.claude\\worktrees\\' + m[4];
        if (!this.wtExists.has(p)) { if (isDir(p) || isFile(p)) this.wtExists.add(p); else continue; }
        if (!out.includes(p)) out.push(p);
      }
      if (this.linkedWorktree) for (const w of linkedCites(cites, this.linkedWorktree)) if (!out.some((o) => ieq(o, w))) out.push(w);
      return out;
    };
    const msgs: { cwd: string[]; tools: string[] }[] = []; let nCwd = 0, nTools = 0;
    for (const parts of c.workCites ?? []) {
      if (nTools >= WORK_MSGS) break;
      if (nCwd >= WORK_MSGS && !parts.tool) continue;
      const cwd = nCwd < WORK_MSGS ? present(parts.cwd) : [], tools = present(parts.tools);
      if (cwd.length) nCwd++;
      if (tools.length) nTools++;
      if (cwd.length || tools.length) msgs.push({ cwd, tools });
    }
    const work = pickWorkWt(msgs);
    if (work) c.wt = work;
  }

  /** Relu quand le fichier change ; une session déjà connue sans PR, ou sans worktree, prend ce dont elle hérite. */
  reloadPrInherit(force = false): void {
    if (!this.#changed(this.prInheritFile, force)) return;
    this.prInherit = parseInherit(readJson(this.prInheritFile), nowMs());
    // Ce que le serveur précédent savait des conversations : `meta` ne relit que les transcripts qui ont changé depuis.
    let kept: string | null = null; try { kept = readFileSync(this.metaFile, 'utf8'); } catch { /* premier démarrage */ }
    for (const [id, m] of parseMeta(kept, metaStamp())) this.metaCache.set(id, m);
    for (const [id, l] of this.prInherit) this.#applyInherit(id, l);
  }
  get metaFile(): string { return this.sf(`sessions-dashboard-meta-cache${this.cfg.suffix}.json`); }
  /** Écrit le cache des sessions s'il a changé, toutes les `everyMs` au plus ; écriture asynchrone, jamais deux à la
   *  fois. Appelée par la boucle d'état après la liste des fermées. */
  async saveMeta(now: number, everyMs = 5 * 60_000): Promise<void> {
    if (this.#metaSaving || this.#metaGen === this.#metaSaved || now - this.#metaSavedAt < everyMs) return;
    this.#metaSaving = true; this.#metaSavedAt = now;
    const gen = this.#metaGen;
    try {
      const tmp = this.metaFile + '.tmp';
      await mkdir(this.stateDir, { recursive: true });
      await writeFile(tmp, packMeta(this.metaCache, metaStamp()), 'utf8');
      await rename(tmp, this.metaFile);
      this.#metaSaved = gen;
    } catch { /* disque plein ou dossier absent : nouvel essai à l'échéance suivante */ } finally { this.#metaSaving = false; }
  }
  /** À l'arrêt du serveur : la dernière version du cache, en une écriture synchrone. */
  saveMetaNow(): void {
    if (this.#metaGen === this.#metaSaved) return;
    try { mkdirSync(this.stateDir, { recursive: true }); setContentAtomic(this.metaFile, packMeta(this.metaCache, metaStamp())); this.#metaSaved = this.#metaGen; } catch { /* idem */ }
  }
  #applyInherit(id: string, l: Omit<Inherited, 'at'>): void {
    const c = this.metaCache.get(id); if (!c) return;
    if (c.pr == null && !c.prUrl) { c.pr = l.pr; c.prUrl = l.prUrl; }
    if (!c.wt && l.wt && isDir(l.wt)) c.wt = l.wt;
  }
  /** Passation de contexte : la session `to` hérite de la PR et du worktree de travail de `from` (ceux de son
   *  transcript, ou ceux dont elle héritait déjà ; un worktree supprimé ne se transmet pas). Rend vrai si quelque
   *  chose a été noté. */
  inheritPr(from: string, to: string): boolean {
    if (!GUID.test(to)) return false;
    const m = this.meta(from), link = cleanLink(m.pr, m.prUrl), wt0 = cleanWt(m.wt), wt = wt0 && isDir(wt0) ? wt0 : null;
    if (!link && !wt) return false;
    const l = { pr: link?.pr ?? null, prUrl: link?.prUrl ?? null, wt };
    this.reloadPrInherit();
    this.prInherit.set(to, { ...l, at: nowMs() });
    setContent(this.prInheritFile, inheritJson(this.prInherit)); this.#changed(this.prInheritFile, true);
    this.#applyInherit(to, l);
    return true;
  }
  prInfo(url: string | null): PrInfo | null { return url ? this.prState[url] ?? null : null; }
  /** Posé par qui assemble le serveur (http.ts) : « propriétaire/dépôt » du dépôt qui contient ce dossier (worktrees.ts). */
  repoSlug: ((dir: string) => string | null) | null = null;
  /** Posé par qui assemble le serveur (http.ts) : où en est une PR par rapport à la production (module « deployments »). */
  prodOf: ((url: string) => ProdSeen | null) | null = null;
  /** Le dépôt où chercher une PR qu'une session cite par son seul numéro : celui de sa propre PR, sinon celui du
   *  dossier où elle travaille ; null s'il n'est pas connu. */
  prRepoOf(sessionId: string): string | null {
    const m = this.metaCache.get(sessionId); if (!m) return null;
    const own = repoOfPr(m.prUrl); if (own) return own;
    const dir = m.wt ?? m.cwd, slug = dir ? this.repoSlug?.(dir) ?? null : null;
    return slug ? `https://github.com/${slug}` : null;
  }
  /** Les PR que des points restés ouverts attendent (point-prs.ts), hors ceux qui attendent d'abord un ticket : leur
   *  état est relu avec celui des PR des sessions (Watch). */
  awaitedPrs(): string[] {
    const out = new Set<string>();
    for (const a of this.points.awaiting()) {
      if (awaitedTicket(a.wait, this.cfg.modules.tickets)) continue;
      const repo = this.prRepoOf(a.sessionId);
      const prod = prodPrUrls(a.wait, repo, this.metaCache.get(a.sessionId)?.prUrl ?? null);
      for (const u of prod.length ? prod : awaitedPrUrls(a.wait, repo)) out.add(u);
    }
    return [...out];
  }
  /** Read-GitState */
  readGitState(): void {
    if (!this.#changed(this.gitFile)) return;
    const j = readJson(this.gitFile);
    if (j && typeof j === 'object') this.gitState = j as Record<string, GitInfo>;
  }
  /** Get-GitDir : le dossier git d'une session (bloc git du détail, écran Worktrees). Il SUIT SA PULL REQUEST : le
   *  worktree dont la branche la porte, tant qu'elle est ouverte — où que la session ait été lancée. PR intégrée ou
   *  fermée : le worktree où la session travaille maintenant l'emporte, celui de la PR ne vaut qu'à défaut. Sans PR
   *  relevée (worktrees.ts) : le worktree de travail, puis le dossier de lancement. */
  static gitDir(m: Meta, s: Record<string, unknown>, pr: { dir: string; open: boolean } | null = null): string {
    if (pr && (pr.open || !m.wt)) return pr.dir;
    return m.wt || m.cwd || psString(s.cwd);
  }

  // ───── statut busy périmé, proposition ─────
  /** Test-ScreenIdle */
  static screenIdle(text: string | null): boolean {
    if (!text) return false;
    const l = text.split('\n').filter((x) => netTrim(x) && !/^\s*─+\s*$/.test(x));
    const foot = l.slice(-6).join('\n');
    const tail = l.slice(-20).join('\n');
    return !(/esc to interrupt/i.test(foot) || /^\s*\S\s+\S+…\s*\(\d/im.test(tail));
  }
  /** La ligne de l'écran qui dit que le tour est en cours (pied « esc to interrupt », sinon ligne d'activité), coupée
   *  à 200 caractères ; null si l'écran est calme ou illisible. Même règle que screenIdle : '' quand l'écran est jugé
   *  occupé sans qu'une ligne seule le montre. Sert à l'explication du statut (explain.ts). */
  static busyProof(text: string | null): string | null {
    if (!text || Dashboard.screenIdle(text)) return null;
    const l = text.split('\n').filter((x) => netTrim(x) && !/^\s*─+\s*$/.test(x));
    const hit = l.slice(-6).find((x) => /esc to interrupt/i.test(x)) ?? l.slice(-20).find((x) => /^\s*\S\s+\S+…\s*\(\d/i.test(x));
    return hit ? netTrim(hit).slice(0, 200) : '';
  }
  /** Ligne d'activité de Claude Code (« ✻ Pondering… (12s · ↓ 1.2k tokens · esc to interrupt) ») : le verbe et les
   *  tokens du tour, pour que la page anime « au travail » comme le terminal. Null si l'écran n'en montre pas. */
  static screenSpin(text: string | null): Spin | null {
    if (!text) return null;
    const l = text.split('\n').filter((x) => netTrim(x)).slice(-20);
    for (let i = l.length - 1; i >= 0; i--) {
      const m = /^\s*[·✢✳✶✻✽✺*]\s+([^\s(…][^(…]{0,60}?)…\s*(?:\((.*?)\)?)?\s*$/.exec(l[i]!);
      if (!m) continue;
      const tk = /([↑↓])\s*([\d.,]+\s*[kKmM]?)\s*tokens?/.exec(m[2] ?? '');
      return { verb: netTrim(m[1]!), tokens: tk ? tk[1]! + ' ' + tk[2]!.replace(/\s+/g, '') : null };
    }
    return null;
  }
  /** Verbe du tour lu sur l'écran, tant que la session est au travail (lecture faite par busyFix, aucun appel de plus). */
  spinOf(s: Record<string, unknown>): Spin | null {
    const c = this.screenChk.get(String(s.pid));
    return c && c.mark === (Number(s.statusUpdatedAt) || 0) ? c.spin ?? null : null;
  }
  /** Aparté « /btw » ouvert par-dessus le tour en cours, vu par la même lecture d'écran (la mosaïque en fait une tuile). */
  btwOf(s: Record<string, unknown>): boolean {
    const c = this.screenChk.get(String(s.pid));
    return Boolean(c && c.mark === (Number(s.statusUpdatedAt) || 0) && c.btw);
  }
  /** Aparté « /btw » d'une session « waiting » : Claude Code n'en dit que « dialog open ». L'écran est lu 1 s après le
   *  changement de statut (le cadre est alors dessiné), une seconde fois 3 s plus tard s'il ne le montrait pas. Tant que
   *  l'aparté est vu, l'écran est relu toutes les 3 s : une question posée par le tour pendant l'aparté reste cachée
   *  dessous (« input needed »), et le fermer laisse alors le statut tel quel. Sans aparté, plus de lecture : l'ouvrir
   *  change le statut (taper « /btw » dans un dialogue ouvert ne fait rien). */
  waitChk = new Map<string, { mark: number; reads: number; at: number; btw: boolean }>();
  async waitBtw(s: Record<string, unknown>, now: number): Promise<boolean> {
    const key = String(s.pid); const mark = Number(s.statusUpdatedAt) || 0;
    if (!ieq(psString(s.status), 'waiting')) { this.waitChk.delete(key); return false; }
    let c = this.waitChk.get(key);
    if (!c || c.mark !== mark) { c = { mark, reads: 0, at: 0, btw: false }; this.waitChk.set(key, c); }
    if ((c.btw || c.reads < 2) && now - mark >= 1000 && now - c.at >= 3000) {
      c.at = now; c.reads++;
      let t: unknown = null;
      try { t = await this.driver.call('read', { pid: Number(s.pid) }); } catch { /* console illisible */ }
      c.btw = typeof t === 'string' && btwOpen(t);
    }
    return c.btw;
  }
  /** Get-BusyFix. Avant SCREEN_AFTER_MS (sans hook), l'écran est déjà lu toutes les 3 s, mais seulement pour le verbe du
   *  tour et l'aparté « /btw » : un écran calme si tôt ne corrige pas le statut (le tour peut ne pas être encore dessiné). */
  async busyFix(s: Record<string, unknown>, now: number): Promise<{ since: number; via: string } | null> {
    const key = String(s.pid); const mark = Number(s.statusUpdatedAt) || 0;
    if (!ieq(psString(s.status), 'busy')) { this.screenChk.delete(key); return null; }
    const stop = this.stops.get(psString(s.sessionId)) ?? 0;
    const hooked = stop > mark && now - stop >= HOOK_SETTLE_MS;
    const early = !hooked && now - mark < SCREEN_AFTER_MS;
    let c = this.screenChk.get(key);
    if (!c || c.mark !== mark) { c = { mark, at: 0, idleSince: 0, logged: false, hookRead: false }; this.screenChk.set(key, c); }
    if (now - c.at >= 3000 || (hooked && !c.hookRead)) {
      c.at = now; if (hooked) c.hookRead = true;
      let t: string | null = null;
      try { t = await this.driver.call('read', { pid: Number(s.pid) }); } catch { /* console illisible */ }
      const idle = !t ? hooked : Dashboard.screenIdle(t);
      c.spin = idle ? null : Dashboard.screenSpin(t);
      c.btw = Boolean(t) && btwOpen(t as string);
      if (early) return null;
      c.read = t ? 'ok' : 'unreadable'; c.proof = idle ? null : Dashboard.busyProof(t);
      if (!idle) c.idleSince = 0; else if (!c.idleSince) c.idleSince = now;
    }
    if (early || !c.idleSince || (!hooked && now - c.idleSince < IDLE_CONFIRM_MS)) return null;
    const via = hooked ? 'hook' : 'screen';
    if (!c.logged) {
      c.logged = true;
      // Journal partagé : seul le serveur principal l'écrit (une instance à côté l'écrirait en double).
      if (this.cfg.primary || this.cfg.allowWrite) {
        try { addContent(this.sf('sessions-dashboard-stale.jsonl'), JSON.stringify({ at: now, via, pid: s.pid, sessionId: s.sessionId, busySince: mark, stopAt: stop, version: s.version ?? null })); } catch { /* idem */ }
      }
    }
    return { since: hooked ? stop : c.idleSince, via };
  }
  /** « Pourquoi ce statut ? » d'une session ouverte (`/api/explain`, explain.ts) : ce que le serveur sait à cet instant.
   *  Ne lit que le petit fichier de session : ni écran, ni transcript, ni appel au juge. null : fichier absent ou illisible. */
  explain(pid: number): StatusExplain | null {
    const s = readJson(join(this.sessionsDir, `${pid}.json`)) as Record<string, unknown> | undefined;
    if (!s || typeof s !== 'object' || Array.isArray(s)) return null;
    const sid = psString(s.sessionId), m = this.metaCache.get(sid) ?? null;
    const known = Boolean(m && m.len >= 0);
    return explainStatus({
      now: nowMs(), file: s, stop: this.stops.get(sid) ?? 0, chk: this.screenChk.get(String(pid)) ?? null, seen: this.seen.get(sid) ?? 0,
      quiet: m?.quiet ?? null, replyAt: m?.replyAt ?? 0, known, reply: m?.reply ?? null, judge: Boolean(this.askJudge), verdict: this.askJudge?.peek(sid, m?.reply ?? null) ?? null,
    });
  }
  /** Get-CachedSuggestion */
  async cachedSuggestion(s: Record<string, unknown>, status: string, now: number, budget: { n: number }): Promise<string | null> {
    const key = String(s.pid);
    if (!ieq(status, 'idle') && !ieq(status, 'shell')) { this.sugCache.delete(key); return null; }
    let c = this.sugCache.get(key); const mark = Number(s.statusUpdatedAt) || 0;
    const isNew = !c || c.mark !== mark;
    if (isNew || (now - c!.at >= 10000 && budget.n > 0)) {
      if (!isNew) budget.n--;
      let t: string | null = null;
      try { t = await this.driver.call('suggestion', { pid: Number(s.pid) }); } catch { /* idem */ }
      c = { mark, at: now, text: t }; this.sugCache.set(key, c);
    }
    return c && c.mark === mark ? c.text : null;
  }

  /** Serveurs MCP d'une session, par groupe (/api/indicators). Ne lit aucun transcript : l'état que la boucle tient pour
   *  les sessions ouvertes ; null pour une autre (fermée : la page n'en montre rien). */
  mcpView(id: string, transcript: string): McpView | null {
    const p = this.mcpScan.peek(transcript);
    if (!p) return null;
    // Le dossier que la boucle a donné (celui de la session vivante) : la même configuration que la pastille du tableau.
    const c = this.#mcpConfig.read(p.cwd ?? this.metaCache.get(id)?.cwd ?? null);
    const all = mcpServers(p.fold, c), servers = mcpServers(p.fold, c, this.cfg.ui.mcpHidden);
    return { at: p.fold.at, servers, files: c.files, hidden: all.length - servers.length };
  }

  // ───── Get-OpenSessions ─────
  /** Dernier relevé de process réussi. Un appel au pilote qui échoue (délai, pilote relancé) n'est pas « aucun
   *  process » : ce relevé est repris ALIVE_HOLD_MS au plus, sinon toutes les sessions sortaient de l'état d'un coup. */
  #alive: { pids: Set<number>; at: number } | null = null;
  async alivePids(): Promise<Set<number>> {
    try {
      const pids = new Set((await this.driver.call('procs', { name: 'claude' }) as { pid: number }[]).map((p) => p.pid));
      this.#alive = { pids, at: nowMs() };
      return pids;
    } catch { return this.#alive && nowMs() - this.#alive.at <= ALIVE_HOLD_MS ? this.#alive.pids : new Set(); }
  }
  /** Titre d'une session qui est la conversation d'un run du lanceur (posé par le module `launcher`, absent sinon) :
   *  son transcript n'en porte aucun. Un titre du transcript (/rename dans la session rouverte) l'emporte. Seulement
   *  pour la conversation rouverte dans un onglet : le run en cours (sans terminal) reste la ligne de son run. */
  runTitle: ((sessionId: string) => string | null) | null = null;
  /** Compte Claude connecté et heure à laquelle ce serveur l'a vu changer (usage.ts, accountSince), gardée sur disque :
   *  un redémarrage du serveur n'efface pas « ces sessions sont restées sur l'ancien compte ». */
  #acctSince: AccountSince | null | undefined;
  /** Comptes déjà vus connectés sur ce poste, par organisation (consumption.ts) : de quoi nommer l'organisation qu'un
   *  transcript cite. Gardés sur disque : rien d'autre qu'un identifiant et une adresse par organisation. */
  #acctSeen: AccountsSeen | undefined;
  accountsSeen(): AccountsSeen { return this.#acctSeen ??= readAccountsSeen(readJson(this.sf('sessions-dashboard-accounts-seen.json'))); }
  /** Les mêmes, en liste : publiés dans l'état (`accounts`), pour que les autres postes de l'utilisateur les proposent
   *  aussi (account-moves.ts). */
  accountsList(): Account[] { return Object.entries(this.accountsSeen()).map(([org, a]) => ({ uuid: a.uuid, email: a.email, org })); }
  accountNow(now: number): { account: Account | null; since: number } {
    let account: Account | null = null;
    try { account = activeAccount(this.cfg); } catch { /* illisible : inconnu */ }
    { const seen = this.accountsSeen(), more = rememberAccount(seen, account);
      if (more !== seen) { this.#acctSeen = more; try { setContentAtomic(this.sf('sessions-dashboard-accounts-seen.json'), JSON.stringify(more)); } catch { /* gardé en mémoire */ } } }
    const file = this.sf('sessions-dashboard-account.json');
    if (this.#acctSince === undefined) this.#acctSince = readAccountSince(readJson(file));
    const next = accountSince(this.#acctSince, account?.uuid ?? null, now);
    if (next !== this.#acctSince) { this.#acctSince = next; try { setContentAtomic(file, JSON.stringify(next)); } catch { /* gardé en mémoire */ } }
    return { account, since: account && next && next.uuid === account.uuid ? next.since : 0 };
  }
  /** L'identifiant de session que porte le fichier de session du process `pid` ; null : pas de fichier, ou illisible.
   *  Un pid se réattribue : c'est ce qui dit qu'un pid gardé est encore celui de la session attendue (headless.ts). */
  sessionIdOfPid(pid: number): string | null {
    const s = readJson(join(this.sessionsDir, `${Math.trunc(pid)}.json`)) as Record<string, unknown> | undefined;
    return s && typeof s === 'object' && !Array.isArray(s) && typeof s.sessionId === 'string' && s.sessionId ? s.sessionId : null;
  }
  async openSessions(): Promise<Session[]> {
    const now = nowMs(); const budget = { n: 3 };
    const acct = this.accountNow(now);
    const alive = await this.alivePids();
    const out: Session[] = [];
    for (const name of listDir(this.sessionsDir)) {
      if (!name.toLowerCase().endsWith('.json')) continue;
      const s = readJson(join(this.sessionsDir, name)) as Record<string, unknown> | undefined;
      if (!s || typeof s !== 'object') continue;
      if (!alive.has(Math.trunc(Number(s.pid) || 0))) continue;
      if (this.cfg.modules.quota?.probe && isProbeCwd(this.cfg, s.cwd)) continue;   // sonde d'usage : jamais dans la liste
      const sid = psString(s.sessionId);
      const m = this.meta(sid);
      const pr = this.getPrompts(sid, 6);
      let status = (s.status ?? null) as string; let since = Number(s.statusUpdatedAt) || 0; let stale: string | null = null;
      // AUTOMATE (claude -p) : déclaré « interactive » mais sans terminal (entrypoint sdk-cli au lieu de cli).
      const headless = Boolean(s.entrypoint) && !ieq(psString(s.entrypoint), 'cli');
      const fix = headless ? null : await this.busyFix(s, now);
      if (fix) { status = 'idle'; since = fix.since; stale = fix.via; }
      const waitBtw = headless ? false : await this.waitBtw(s, now);
      const sug = headless ? null : await this.cachedSuggestion(s, status ?? '', now, budget);
      const kept = !headless && (ieq(status, 'idle') || ieq(status, 'shell')) ? this.kept.note(sid, m.turn ?? null, sug) : null;
      if (!headless && sug && (ieq(status, 'idle') || ieq(status, 'shell'))) this.sugHistory.note(sid, m.turn ?? null, sug, now);
      const gd = Dashboard.gitDir(m, s, m.prUrl ? this.prWorktree?.(m.prUrl) ?? null : null);
      const mcwd = psString(s.cwd) || null;
      const fold = m.path && !headless ? this.mcpScan.fold(m.path, m.len, mcwd) : null;
      const down = fold ? mcpDown(fold, this.#mcpConfig.read(mcwd), this.cfg.ui.mcpHidden) : [];
      const former = !!fold && onFormerAccount({ startedAt: Number(s.startedAt) || 0, org: fold.org, orgAt: fold.orgAt }, acct.account, acct.since);
      const verdict = this.askJudge && !headless && (ieq(status, 'idle') || ieq(status, 'shell')) ? this.askJudge.verdict(sid, m.reply, pr.length ? pr[pr.length - 1]!.text : '') : undefined;
      if (!headless && !sug && verdict?.v && verdict.reply) this.sugHistory.note(sid, m.turn ?? null, verdict.reply, now, true);   // réponse probable du tour
      // Points restés ouverts : relus à la fin d'un tour, quand le transcript a bougé (points.ts).
      if (!headless && m.path && ieq(status, 'idle')) { const file = m.path; this.points.note(sid, String(m.len), () => lastMessageOf(readTailSoft(file, 256 * 1024)?.lines ?? [])); }
      const points = headless ? [] : this.points.view(sid);
      // Étapes : la liste que cite la proposition montrée (celle de l'écran, sinon la réponse probable), ou la liste engagée.
      const browser = m.path && !headless ? browserView(this.browserScan.peek(m.path)) : null;
      const aidlc = headless ? null : this.aidlcOf?.(sid) ?? null;
      const flags = headless ? null : this.flagsOf?.(sid) ?? null;
      const tracking = headless ? null : this.trackingOf?.(sid) ?? null;
      // Titre : celui du transcript, celui du lanceur, sinon un titre de secours (untitledTitle) — jamais le nom d'attente
      // que Claude Code donne à une session pas encore titrée (`nameSource: "derived"`, « backend-0a »), qui ne dit rien.
      const title = m.title ?? (headless ? null : this.runTitle?.(sid) ?? this.untitledTitle(sid, m, true)) ?? null;
      const steps = m.path && !headless ? stepsView(this.stepsScan.peek(m.path), sug ?? kept ?? (verdict?.v && verdict.reply ? verdict.reply : null)) : null;
      const tasks = m.path && !headless ? tasksView(this.tasksScan.peek(m.path)) : null;
      out.push({
        pid: s.pid as number, name: s.nameSource === 'derived' ? null : s.name ?? null, title, pr: m.pr, prUrl: m.prUrl, prInfo: this.prInfo(m.prUrl), ...this.#morePrs(m), reply: m.reply, tokens: m.tokens, model: m.model,
        wt: m.wt, recette: m.recette, tags: this.sessionTags(sid), people: this.sessionPeople(sid), gitDir: gd, git: this.gitState[gd.toLowerCase()] ?? null,
        status, stale, spin: ieq(status, 'busy') ? this.spinOf(s) : null, ...((ieq(status, 'busy') && this.btwOf(s)) || (ieq(status, 'waiting') && waitBtw) ? { btw: true } : {}), bg: null, headless, entrypoint: s.entrypoint ?? null, hookStop: this.stops.get(sid) ?? 0, waitingFor: s.waitingFor ?? null,
        // « À relire » : fin de tour après le dernier « vu » — sauf tour sans nouveauté (réveil programmé à réponse
        // identique, relance du veilleur), où c'est la fin du dernier tour qui comptait qui fait foi. Un process relancé
        // qui n'a encore rien répondu n'a fini aucun tour : la dernière réponse du transcript fait foi (turnEndOf).
        done: ieq(status, 'idle') && (m.quiet ? m.quiet.at : turnEndOf(since, Number(s.startedAt) || 0, m.replyAt ?? 0)) > (this.seen.get(sid) ?? 0),
        // Tour fini, commande en arrière-plan en cours, et déjà vu : la page ne la compte plus « à traiter » même si son
        // dernier message demande quelque chose. Absent hors de ce cas.
        ...(ieq(status, 'shell') && turnEndOf(since, Number(s.startedAt) || 0, m.replyAt ?? 0) <= (this.seen.get(sid) ?? 0) ? { shellSeen: true } : {}),
        ...(m.quiet ? { quiet: m.quiet.why } : {}),   // absent hors de ce cas : l'état reste celui du .ps1
        // Ce que les hooks ont dit de son dernier tour : interrompu (par qui), tâches de fond encore en cours. Absents sinon.
        ...(() => { const st = this.stops.get(sid) ?? 0, from = Number(s.startedAt) || 0, i = interruptionNow(this.interrupts.get(sid), st, from, status), b = bgTasksNow(this.bgTasks.get(sid), st, from, status);
          return { ...(i ? { interrupt: i } : {}), ...(b ? { bgTasks: b } : {}) }; })(),
        statusSince: since, startedAt: s.startedAt ?? null, createdAt: m.createdAt, cwd: s.cwd ?? null,
        sessionId: s.sessionId as string, version: s.version ?? null,
        // Mode de permission et niveau d'effort, lus du transcript : absents tant qu'il ne les dit pas.
        ...(m.permMode ? { permMode: m.permMode } : {}), ...(m.effort ? { effort: m.effort } : {}),
        // Dernier tour arrêté par une erreur de l'API (limite atteinte, connexion à refaire… : blocked.ts) ; absent sinon.
        ...(m.apiError ? { apiError: m.apiError } : {}),
        lastPrompt: pr.length ? pr[pr.length - 1]!.text : '', prompts: pr, suggestion: sug, topicHd: this.topicHd(sid), ...((o) => (o ? { openHd: o } : {}))(this.openHd(sid)), ...(() => { const tp = headless ? null : this.topicOf(sid, m, title, true); return tp ? { topic: tp } : {}; })(),
        // En file : seulement tant qu'elle travaille (au repos, Claude Code a déjà pris la file).
        queued: ieq(status, 'busy') ? m.queued : [],
        // Tâches qu'elle s'est programmées (CronCreate, ScheduleWakeup) et qui attendent encore : la fermer les annule.
        // Avec elles, ses sous-agents d'arrière-plan encore au travail : la fermer les interrompt.
        scheduled: m.path && !headless ? [...pendingSchedules(this.schedScan.lines(m.path, m.len), now, Number(s.startedAt) || 0), ...this.agentScan.running(m.path, Number(s.startedAt) || 0, now, `${status}|${since}`)] : [],
        // Serveurs MCP tombés en cours de session (mcp.ts) : absent quand il n'y en a pas.
        ...(down.length ? { mcpDown: down } : {}),
        // Process démarré avant la bascule de compte et resté sous l'ancien (usage.ts) : absent sinon.
        ...(former ? { formerAccount: true } : {}),
        // Navigateur piloté par l'extension (browser.ts) : absent tant que la session ne lui a rien demandé.
        ...(browser ? { browser } : {}),
        // Proposition de prompt de ce tour, même effacée de l'écran par une commande locale (kept-suggestion.ts).
        ...(kept ? { keptSuggestion: kept } : {}),
        // Verdict du juge (« attend l'utilisateur ? ») sur une session au repos : absent tant qu'il n'est pas rendu.
        ...(verdict !== undefined ? { askVerdict: verdict } : {}),
        // Heure du dernier message : depuis quand sa réponse est attendue. `statusSince` repart à chaque relance du process.
        ...(verdict !== undefined && m.replyAt ? { askedAt: m.replyAt } : {}),
        // Ses points : remis à plus tard, ou déclarés en livrant (points.ts) ; absent quand il n'y en a pas.
        ...(points.length ? { points } : {}),
        // Étapes d'une liste numérotée de Claude (steps.ts) : absent tant qu'aucun prompt ni la proposition n'en cite un numéro.
        ...(steps ? { steps } : {}),
        // Liste de tâches tenue par la session (tasks.ts) : la page la montre à la place de la liste devinée.
        ...(tasks ? { tasks } : {}),
        // Travail AI-DLC sélectionné par la conversation (aidlc.ts) : absent module éteint, ou sans travail.
        ...(aidlc ? { aidlc } : {}),
        // Feature flags que la session concerne (flags.ts) : absent module éteint, ou sans flag.
        ...(flags ? { flags } : {}),
        // Tableaux de suivi de ce que la session a livré (tracking.ts) : absent module éteint, ou sans tableau.
        ...(tracking ? { tracking } : {}),
      } as Session);
    }
    // Session qu'on n'atteint plus (reach.ts) : process jumeaux d'une même session, envois refusés en boucle. Absents sinon.
    const twins = twinPids(out);
    for (const x of out) {
      const t = twins.get(Number(x.pid)), f = this.sendFails.get(Number(x.pid));
      if (t) x.twins = t;
      if (f && f.n >= UNREACHABLE_AFTER) x.unreachable = { n: f.n, since: f.since };
    }
    for (const pid of this.sendFails.keys()) if (!alive.has(pid)) this.sendFails.delete(pid);
    this.kept.prune(new Set(out.map((x) => x.sessionId)));
    return out;
  }

  /** Lancements surveillés : rapprochés de TOUS les fichiers de ~/.claude/sessions (vivants ou non — une session
   *  d'avant le lancement ne correspond jamais), et du transcript quand l'identifiant était fixé d'avance. */
  updateLaunches(): void {
    const all = this.launches.list();
    if (!all.length) return;
    if (!all.some((l) => l.state === 'pending')) { this.launches.update([]); return; }   // purge (> 24 h) seulement
    const seen: Observed[] = [];
    for (const name of listDir(this.sessionsDir)) {
      if (!name.toLowerCase().endsWith('.json')) continue;
      const s = readJson(join(this.sessionsDir, name)) as Record<string, unknown> | undefined;
      if (!s || typeof s !== 'object') continue;
      const sessionId = psString(s.sessionId), cwd = psString(s.cwd), startedAt = Number(s.startedAt) || 0;
      if (sessionId && cwd) seen.push({ sessionId, cwd, startedAt });
    }
    this.launches.update(seen, (sid) => Boolean(this.meta(sid).path));
  }

  // ───── redémarrage de Windows ─────
  get openFile(): string { return this.sf(`sessions-dashboard-open${this.cfg.suffix}.json`); }
  get rebootFile(): string { return this.sf(`sessions-dashboard-reboot${this.cfg.suffix}.json`); }
  initReboot(): void {
    try {
      const o = readJson(this.openFile) as { boot?: number; seen?: Record<string, number> } | undefined;
      if (o) {
        const prev = new Map<string, number>(Object.entries(o.seen ?? {}).map(([k, v]) => [k, Number(v) || 0]));
        if (Math.abs((Number(o.boot) || 0) - this.bootMs) > 120000) {
          if (prev.size) {
            const max = Math.max(...prev.values());
            setContent(this.rebootFile, JSON.stringify({ at: max, ids: [...prev.keys()].filter((k) => prev.get(k)! >= max - 180000) }));
            this.rebootFresh = true;
          }
        } else this.openSeen = prev;
      }
    } catch { /* comme le .ps1 */ }
    const r = readJson(this.rebootFile) as { at: number; ids: unknown } | undefined;
    this.reboot = r ? { at: Number(r.at) || 0, ids: (Array.isArray(r.ids) ? r.ids : r.ids ? [r.ids] : []).map(psString) } : null;
  }
  /** Save-OpenSeen */
  saveOpenSeen(sessions: Session[]): void {
    const now = nowMs();
    for (const s of sessions) if (s.title && s.sessionId && !s.headless) this.openSeen.set(s.sessionId, now);
    if (now - this.openSaved < 30000) return;
    this.openSaved = now;
    for (const [k, v] of this.openSeen) if (v < now - 7 * 86400000) this.openSeen.delete(k);
    try { setContentAtomic(this.openFile, JSON.stringify({ boot: this.bootMs, seen: Object.fromEntries(this.openSeen) })); } catch { /* idem */ }
  }
  /** Get-RebootInfo */
  rebootInfo(sessions: Session[]): unknown {
    if (!this.reboot) return null;
    if (nowMs() - this.rebootView.at < 5000) return this.rebootView.value;
    this.rebootView.at = nowMs();
    const open = new Set(sessions.map((s) => s.sessionId));
    const list: Record<string, unknown>[] = []; let back = 0;
    for (const id of this.reboot.ids) {
      if (open.has(id)) { back++; continue; }
      const m = this.meta(id);
      if (!m.path || !m.title) continue;
      list.push({ sessionId: id, title: m.title, cwd: m.cwd, pr: m.pr, lastActivity: Math.trunc(mtimeMs(m.path)) });
    }
    list.sort((a, b) => (b.lastActivity as number) - (a.lastActivity as number));
    // `back` : celles de la liste d'avant le redémarrage déjà rouvertes (réouverture automatique, clic) — la page dit
    // ainsi que les sessions proposées sont celles qui restent fermées, pas toutes celles d'avant.
    this.rebootView.value = list.length ? { at: this.reboot.at, sessions: list, back } : null;
    return this.rebootView.value;
  }
  /** Clear-Reboot */
  clearReboot(): void { this.reboot = null; this.rebootView.value = null; try { rmSync(this.rebootFile, { force: true }); } catch { /* idem */ } }

  /** Write-StatusChanges */
  writeStatusChanges(sessions: Session[]): void {
    const now = nowMs();
    for (const s of sessions) {
      const k = `${psString(s.status)}|${psString(s.stale)}`;
      if (this.lastStatus.get(s.sessionId) === k) continue;
      const from = this.lastStatus.get(s.sessionId) ?? null; this.lastStatus.set(s.sessionId, k);
      let r = netTrim(psString(s.reply).replace(/\s+/g, ' ')); if (r.length > 160) r = '…' + r.slice(r.length - 160);
      try { addContent(this.sf(`sessions-dashboard-status${this.cfg.suffix}.jsonl`), JSON.stringify({ at: now, pid: s.pid, sessionId: s.sessionId, title: s.title, from, status: s.status, stale: s.stale, reply: r })); } catch { /* idem */ }
    }
  }

  /** Get-State */
  async state(): Promise<Record<string, unknown>> {
    this.updatePrompts();
    this.readGitState();
    this.reloadSeen(); this.reloadFavs(); this.reloadHidden(); this.reloadRecent(); this.reloadMemory(); this.reloadDocs();
    if (!this.cfg.primary) this.notifs = this.readNotifsFile();
    const restarts: unknown[] = [];
    for (const l of readTail(this.sf('restart-idle-sessions.jsonl'), 64 * 1024)) { try { restarts.push(JSON.parse(l)); } catch { /* idem */ } }
    const sess = await this.openSessions();
    try { this.updateLaunches(); } catch { /* idem */ }
    try { this.saveOpenSeen(sess); } catch { /* idem */ }
    try { this.writeStatusChanges(sess); } catch { /* idem */ }
    let quota: unknown[] = [];
    try { if (usageFile(this.cfg)) quota = markActiveAccount(readClaudeUsage(this.cfg), activeAccount(this.cfg)); } catch { /* idem */ }   // module éteint : pas de ligne « en attente »
    // Compte Claude connecté, module « quota » ou non : la page y lit la bascule (« Changer de compte »).
    let account: (Account & { since: number }) | null = null;
    try { const a = this.accountNow(nowMs()); account = a.account ? { ...a.account, since: a.since } : null; } catch { /* idem */ }
    return { now: nowMs(), accounts: this.accountsList(), sessions: sess, reboot: this.rebootInfo(sess), restarts: restarts.slice(-40), favs: [...this.favs], hidden: [...this.hidden], recent: this.recent.slice(0, RECENT_SENT), memory: this.memory, docs: docsStamps(this.docs), drafts: this.drafts.list(), lineage: this.lineage.view(nowMs()), folders: this.folders.view(nowMs(), sess.map((x) => x.sessionId)), delegations: this.delegations.view(nowMs()), notifs: this.notifs.slice(-60), launches: this.launches.view((p) => this.trusted(p)), quota, account, promptSuggestion: promptSuggestionSetting(this.cfg), teams: this.waits?.summary() ?? null, ...this.moduleStates(), modules: modulesView(this.cfg.modules), logos: this.cfg.modules.logos, ui: this.cfg.ui, tickets: ticketsView(this.cfg.modules.tickets), configError: this.cfg.configError, configWarnings: this.cfg.configWarnings, configErrorKept: this.cfg.configErrorKept, configRestart: this.cfg.configRestart };
  }

  /** Les attentes sur quelqu'un d'autre (waits.ts) : posée par le serveur HTTP quand un module en tient ; null : aucune.
   *  Son résumé est publié tel quel dans l'état (`teams`). */
  waits: WaitsSource | null = null;
  /** Ce que d'autres modules publient tel quel dans l'état, chacun sous sa clé (`notion`…) : posé par le serveur HTTP
   *  qui les assemble ; le cœur n'en lit rien. Un module éteint rend null. */
  moduleState: Record<string, () => unknown> = {};
  private moduleStates(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [k, f] of Object.entries(this.moduleState)) { try { out[k] = f() ?? null; } catch { out[k] = null; } }
    return out;
  }

  // ───── Get-Closed ─────
  rescanClosed(): void {
    if (nowMs() - this.closedScan.at < 30000) return;
    this.closedScan.at = nowMs();
    const since = nowMs() - this.cfg.closedDays * 86400000;
    const files: { id: string; path: string; mtime: number }[] = [];
    for (const d of listDir(this.projectsDir)) {
      const dir = join(this.projectsDir, d);
      if (!isDir(dir)) continue;
      for (const f of listDir(dir)) {
        if (!f.toLowerCase().endsWith('.jsonl')) continue;
        const p = join(dir, f);
        let st; try { st = statSync(p); } catch { continue; }
        if (!st.isFile() || st.mtimeMs < since) continue;
        files.push({ id: f.slice(0, -6), path: p, mtime: st.mtimeMs });
      }
    }
    files.sort((a, b) => b.mtime - a.mtime);
    this.closedScan.files = files.slice(0, 600);
  }
  /** La session fermée la plus récente qui porte cette PR, parmi celles de « Fermées » (liste tenue par `closed`,
   *  que la boucle d'état relit toutes les 15 s) ; `open` : les sessions ouvertes, à sauter. null : aucune. */
  closedWithPr(prUrl: string, open: ReadonlySet<string>): { sessionId: string; title: string } | null {
    for (const f of this.closedScan.files) {
      if (open.has(f.id)) continue;
      const m = this.meta(f.id, f.path);
      if (m.title && m.prUrl === prUrl) return { sessionId: f.id, title: m.title };
    }
    return null;
  }
  async closed(): Promise<Record<string, unknown>> {
    this.updatePrompts();
    this.rescanClosed();
    const openIds = new Set((await this.openSessions()).map((s) => s.sessionId));
    const list: Record<string, unknown>[] = [];
    for (const f of this.closedScan.files) {
      if (openIds.has(f.id)) continue;
      const m = this.meta(f.id, f.path);
      if (!m.title) continue;
      const pr = this.getPrompts(f.id, 6);
      list.push({ sessionId: f.id, title: m.title, pr: m.pr, prUrl: m.prUrl, prInfo: this.prInfo(m.prUrl), ...this.#morePrs(m), reply: m.reply, tokens: m.tokens, model: m.model, cwd: m.cwd, wt: m.wt, recette: m.recette, tags: this.sessionTags(f.id),
        lastActivity: Math.trunc(f.mtime), createdAt: m.createdAt, lastPrompt: pr.length ? pr[pr.length - 1]!.text : '', prompts: pr, topicHd: this.topicHd(f.id), ...(() => { const tp = this.topicOf(f.id, m, m.title); return tp ? { topic: tp } : {}; })() });
    }
    return { days: this.cfg.closedDays, closed: list.slice(0, 400) };
  }

  /** Get-NewFolders : dossiers récents (sessions ouvertes, puis fermées), plus les dossiers déclarés du poste. */
  async newFolders(): Promise<NewFolder[]> {
    await this.closed();
    const by = new Map<string, { path: string; last: number; count: number }>();
    const add = (p: unknown, at: number): void => {
      if (!p) return;
      const s = psString(p);
      const k = s.replace(/\\+$/, '').toLowerCase();
      let e = by.get(k); if (!e) { e = { path: s.replace(/\\+$/, ''), last: 0, count: 0 }; by.set(k, e); }
      e.count++; if (at > e.last) e.last = at;
    };
    const appData = (this.cfg.home + '\\AppData\\').toLowerCase();
    for (const f of this.closedScan.files) {
      const m = this.meta(f.id, f.path);
      if (!m.title || (m.cwd && m.cwd.toLowerCase().startsWith(appData))) continue;
      add(m.cwd, Math.trunc(f.mtime));
    }
    for (const s of await this.openSessions()) add(s.cwd, nowMs());
    return withDeclaredFolders([...by.values()], this.cfg.newFolders ?? [], isDir)
      .map((f) => (this.trusted(f.path) === false ? { ...f, untrusted: true as const } : f))
      .map((f) => (this.branchTrusted(f.path) === false ? { ...f, branchUntrusted: true as const } : f))
      .map((f) => { const expects = this.expects(f.path); return expects ? { ...f, expects } : f; });
  }
  /** Compte attendu dans `path` (usage.ts, expectedAccount). Un worktree rangé hors de son dépôt suit la règle du
   *  dépôt : sa racine n'est lue sur disque que si une règle existe et que le chemin n'en suit aucune. */
  expects(path: string): string | null {
    const rules = this.cfg.newAccounts ?? []; if (!rules.length) return null;
    const direct = expectedAccount(rules, path); if (direct) return direct;
    let root: string | null = null; try { root = projectRoot(path); } catch { /* hors dépôt, ou illisible */ }
    return root ? expectedAccount(rules, path, root) : null;
  }

  /** Le dossier est-il approuvé par Claude Code (lui ou un parent) ? null : configuration de Claude Code illisible. */
  trusted(path: string): boolean | null { return this.#trust.trusted(path); }
  /** Un worktree neuf créé depuis ce dossier (branche neuve) serait-il approuvé ? null : inconnu. */
  branchTrusted(path: string): boolean | null { return this.#trust.newWorktreeTrusted(path); }
}
