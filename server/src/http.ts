// SERVEUR HTTP — portage de la façade C# (Front) et de la boucle PowerShell de legacy/sessions-dashboard.ps1.
//
// La FAÇADE répond tout de suite à la page, au ping, à l'état et aux fermées (instantanés recalculés
// chaque seconde / toutes les 15 s), à l'écran d'une session, à la conversation, aux pièces jointes et au hook ; tout
// le reste passe par une FILE traitée une requête à la fois (la « boucle » : actions, recherche, dossiers, lanceur),
// entre deux calculs d'état — jamais en même temps qu'eux. Mêmes en-têtes, mêmes codes, mêmes refus d'accès.
// Hors du serveur principal, --allow-write absent ⇒ toute action est refusée (instance à côté, en lecture seule).
import { langOf, T, withLang } from './i18n.ts';
import { UsageProbe } from './usage-probe.ts';
import { VitalsProbe } from './vitals.ts';
import { ClaudeCodeProbe } from './claude-code.ts';
import { ChangelogReader, ClaudeNews } from './claude-changelog.ts';
import { Memories } from './memories.ts';
import { WorkflowsProbe } from './workflows.ts';
import { EnvironmentsProbe } from './environments.ts';
import { AidlcMilestones, AidlcProbe, ticketIn, type AidlcMilestone, type AidlcWork } from './aidlc.ts';
import { FlagsProbe, type FlagsSession } from './flags.ts';
import { TrackingProbe } from './tracking.ts';
import { Datadog, embedAnswer } from './datadog.ts';
import { ConnectionsProbe } from './connections.ts';
import { namedProbes } from './probes.ts';
import { pairedOf } from './browser.ts';
import { EventCommands } from './events.ts';
import { activeAccountUuid, claudeConfigFile, readClaudeUsage, usageFile } from './usage.ts';
import { Consumption, consumptionReport } from './consumption.ts';
import { farAnswer, parseFar } from './merge-far.ts';
import { openOf } from './points.ts';
import { PEER_ATTACH, PEER_HEADER, PEER_NAME, Peers, attachToPeer, peerRoute } from './peers.ts';
import { relayHealth, tailscaleIdentity, tailscaleMachines, tailscaleServePort, type RelayHealth } from './relay.ts';
import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from 'node:http';
import { createServer as createTcpServer, connect, type Server as TcpServer, type Socket } from 'node:net';
import { readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { tmpdir } from 'node:os';
import { Actions, sendLater } from './actions.ts';
import { RelaunchLater } from './relaunch-later.ts';
import { HAND_HEADER, RebootPlan, byHandOf, rebootGate } from './reboot-planned.ts';
import { AccountCopy } from './account-copy.ts';
import { ResumeCopies, copyFollowRefused, derivedFrom, type ResumeCopy } from './resume-copy.ts';
import { Reports } from './report-back.ts';
import { DELEGATION_MAX, delegationNotice, delegationRefusal } from './delegation.ts';
import { OWED_OFF_KEY, owedOffMark, owedSig } from './owed-off.ts';
import { Snoozes, snoozeUntil } from './snooze.ts';
import { AccountLogin } from './account-login.ts';
import { accountId, moveAccounts, movesView, readClaudeConfig, readMoveAccounts, saveMoves, type MoveAccount } from './account-moves.ts';
import { McpHost, mcpLoginScript } from './mcp-host.ts';
import { defaultShortcuts, defaultStarters } from './commands.ts';
import { BranchCommands } from './branch-commands.ts';
import { Automations } from './automations.ts';
import { PromptRunner } from './automation-run.ts';
import { DeliveriesRunner } from './deliveries.ts';
import { Tasks, launchedBy, pidGuard } from './headless.ts';
import { transcriptCost } from './session-totals.ts';
import { Deployments } from './deployments.ts';
import { Gestures } from './gestures.ts';
import { Worktrees } from './worktrees.ts';
import { isScope, isSha, relPathOk, Review, type ReviewOpt } from './review.ts';
import { ownerRoot } from './review-turn.ts';
import { sessionPlaces } from './review-places.ts';
import { readPrFeedback } from './pr-feedback.ts';
import { MentionIndex, mentionRank } from './mention.ts';
import { followupDoc, readQuestionnaires, type FollowupQuestion, type FollowupSession } from './followup.ts';
import { reloadConfig, type Config } from './config.ts';
import { channelEntries, checkConfig, editChannelList, editFolders, folderEntries, MAX_CHANNELS, openConfig, PROTECTED, saveConfig } from './config-edit.ts';
import { AutoLaunchHolds } from './auto-launch.ts';
import { readClaudeSettings, readQuestionTimeout, setClaudeSetting } from './claude-settings.ts';
import { gitInfo, startGitRefresh } from './gitpr.ts';
import { answerCard, lookupCards } from './cards.ts';
import { forgetHd, Launcher, lookupDeliveryDiff, lookupHd, runLauncherAsk, runLauncherMode, runLauncherOrder } from './launcher.ts';
import { transcriptQuestions, withContinue, type Both as Questions } from './parked.ts';
import { promptDraft } from './prompt.ts';
import { Search } from './search.ts';
import { RemoteSearch } from './search-remote.ts';
import { sessionTable, tableQuery } from './session-table.ts';
import type { Dashboard, Session } from './state.ts';
import { flowAgentFile, readTranscript, subagentFile, subagentMeta } from './transcript.ts';
import { IndicatorReader, resolveCited } from './indicators.ts';
import { upload } from './upload.ts';
import { readImage } from './image.ts';
import { editorReady, fileHeaders, fileNameOk, MAX_NAMES, openInEditor, parseHints, pathKey, readSessionFile, resolveFile, revealFile, scratchpads, type FileRoots } from './files.ts';
export { pget } from './util.ts';
import { addContent, exists, GUID, ieq, isDir, isObjBody, nowMs, pget, psArray, psIntZero, psString, psTruthy, readJson, setContentAtomic, sleep, tryParseInt, tryParseUInt } from './util.ts';
import { Watch } from './watch.ts';
import { active as handoffActive, DETACH_BRIEF_MAX, detachBrief, detachSubject, Handoffs, newSubjectBrief, sessionName, type Job } from './handoff.ts';
import { acceptPrompt, fullPrompt, gitFacts, Inbox, installHistory, membersView, offerAccess, Transfers, type Transfer } from './team.ts';
import { versionReader } from './version.ts';
import { perfNote, setPhase } from './stall.ts';
import { LoopWatch } from './loop-watch.ts';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { TEAMS_ATTACHMENT, TEAMS_DIRECT, TEAMS_GRAPH, TEAMS_PEOPLE, TEAMS_PIECES_READ, TEAMS_PRESENCE, TEAMS_ROOM, TEAMS_ROUTES, TeamsHttp } from './teams-http.ts';
import { Prompts } from './prompts.ts';
import { TaskClassGuess } from './task-class.ts';
import { claudeAskAsync } from './asks-judge.ts';
import { TeamsWaits } from './teams-waits.ts';
import { joinWaits } from './waits.ts';
import { NOTION_ROUTES, NotionHttp } from './notion-http.ts';
import { PAGE_MODULES, PAGE_SCRIPTS, servedFile, type ModulesOn } from './page-modules.ts';
import { readHookEvent } from './hook-events.ts';
import { Push, readSub } from './push.ts';

/** Identifiant de CE démarrage du serveur : la page sait ainsi qu'il a redémarré, même entre deux lectures. */
const BOOT = `${Date.now().toString(36)}-${process.pid}`;
/** Version en service : celle du dossier d'où tourne ce serveur (copie déployée ou checkout). */
const VERSION = versionReader(fileURLToPath(new URL('../..', import.meta.url)));
const PAGE: Record<string, [string, string]> = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  // Les scripts : le cœur, un par module de la page (page-modules.ts : le sien s'il est allumé, sinon son remplaçant
  // vide — pageFile), le démarrage.
  ...Object.fromEntries(PAGE_SCRIPTS.map((f): [string, [string, string]] => ['/' + f, [f, 'text/javascript; charset=utf-8']])),
  '/app.css': ['app.css', 'text/css; charset=utf-8'],
  // Icône d'onglet, icônes d'écran d'accueil (iPhone, Android) et manifeste : de quoi installer la page comme une appli.
  '/favicon.svg': ['favicon.svg', 'image/svg+xml'],
  '/icon-192.png': ['icon-192.png', 'image/png'],
  '/icon-512.png': ['icon-512.png', 'image/png'],
  '/apple-touch-icon.png': ['apple-touch-icon.png', 'image/png'],
  '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json; charset=utf-8'],
  // Le service worker du module « push » : à la racine, pour que sa portée soit toute la page. Il ne met rien en cache.
  '/sw.js': ['sw.js', 'text/javascript; charset=utf-8'],
};
/** Fichier du dossier de la page servi pour une adresse de PAGE ('' : pas une adresse de la page) : le script d'un
 *  module éteint laisse la place à son remplaçant (page-modules.ts). PURE. */
export function pageFile(path: string, modules: ModulesOn): string {
  const f = Object.hasOwn(PAGE, path) ? PAGE[path]![0] : '';
  return f ? servedFile(f, modules) : '';
}
/** Éditeur Monaco embarqué (page/vendor/monaco, copié par scripts/vendor-monaco.mjs), chargé par l'éditeur de la
 *  configuration du poste. Chemin demandé → [fichier sous le dossier de la page, type], ou null : des scripts et des
 *  feuilles de style seulement, sous vs/, sans segment qui commence par un point. Servi aussi au propriétaire à
 *  distance, comme l'éditeur (lecture : la règle des routes distantes l'admet à part, hors de REMOTE_OK). */
export function vendorFile(path: string): [string, string] | null {
  const m = /^\/vendor\/monaco\/(vs(?:\/[A-Za-z0-9_-][A-Za-z0-9_.-]*)+\.(js|css))$/.exec(path);
  return m ? [`vendor/monaco/${m[1]}`, m[2] === 'js' ? 'text/javascript; charset=utf-8' : 'text/css; charset=utf-8'] : null;
}
const JSON_TYPE = 'application/json; charset=utf-8';
export const REMOTE_OK = new Set([...Object.keys(PAGE), '/api/datadog/embed', '/api/prompts', '/api/config/claude', '/api/config/channels', '/api/ping', '/api/state', '/api/push', '/api/page-doc', '/api/teams-conversations', '/api/notion-tasks', '/api/teams-mandates', '/api/teams-thread', '/api/teams-share', '/api/teams-pieces', '/api/detach-options', '/api/closed', '/api/consumption', '/api/claude-changelog', '/api/memories', '/api/memory-file', '/api/screen', '/api/explain', '/api/review', '/api/review/file', '/api/review/places', '/api/pr-feedback', '/api/followup', '/api/transcript', '/api/prompt-history', '/api/mention-files', '/api/indicators', '/api/find', '/api/sessions-table', '/api/folders', '/api/commands', '/api/launcher', '/api/launcher/file', '/api/launcher/hd', '/api/launcher/delivery-diff', '/api/tag-vocab', '/api/automations', '/api/automations/file', '/api/automations/details', '/api/automations/history', '/api/headless', '/api/headless/file', '/api/deployments', '/api/worktrees', '/api/launcher/cards', '/api/image', '/api/files', '/api/file', '/api/team/item', '/api/account/remote-state', '/api/mcp-host', '/api/config', '/config.schema.json']);
export const REMOTE_NEVER = new Set(['/api/new-subject', '/api/stop', '/api/hook', '/api/test-busy', '/api/relay/restart', '/api/reveal', '/api/edit', '/api/worktree-remove', '/api/launcher/mode', '/api/team/accept', '/api/connections/login', '/api/account/login', '/api/account/moves/save', '/api/mcp-host/login', '/api/environments/release']);
/** Édition de config.json (config-edit.ts) : depuis le poste, ou à distance par son propriétaire. */
export const CONFIG_ROUTES = new Set(['/api/config', '/api/config/check', '/api/config/save', '/api/config/folders', '/api/config/channels', '/api/config/claude', '/api/config/claude/set']);
/** Jamais relayé vers un autre poste (`/api/peer/<poste>/<route>`), bien que ce poste-là l'admette à distance : l'état
 *  (lu par peers.ts, à son rythme), ce qui tient au navigateur qui regarde (`push`), un relais de relais, le dépôt d'un
 *  fichier (`attach` recopie ceux d'ici, traitée à part), la note d'une fusion (`merge-note` : seul un serveur l'envoie,
 *  handoff.ts), et l'onglet mis au premier plan — un geste d'écran, fait là-bas —, comme l'appel Teams à ouvrir
 *  (`teams-call-wait` : il s'ouvre sur l'écran du poste qui tient l'attente). */
export const PEER_LOCAL = new Set(['state', 'ping', 'push', 'peer', 'upload', 'attach', 'focus', 'merge-note', 'teams-call-wait']);
/** Ce qui se relaie vers un autre poste du propriétaire : ce que ce poste-là admet de son propriétaire À DISTANCE — une
 *  lecture de REMOTE_OK, une écriture hors de REMOTE_NEVER —, moins PEER_LOCAL et la configuration du poste. Pas de
 *  liste tenue ici route par route : le pair applique de toute façon ses propres refus (lecture seule, module éteint,
 *  route inconnue de sa version). `op` est un seul segment (peerRoute) : les routes à plusieurs segments (équipe,
 *  comptes, configuration) ne se relaient pas, hormis la liste fermée `PEER_DEEP` (peers.ts : les lectures des automates, la session d'un geste proposé, le lanceur d'un autre
 *  poste et ses tâches sans terminal). PURE. */
export function peerRelayed(method: string, op: string): boolean {
  const path = `/api/${op}`;
  if (PEER_LOCAL.has(op) || CONFIG_ROUTES.has(path)) return false;
  if (method === 'GET') return REMOTE_OK.has(path);
  return method === 'POST' && !REMOTE_NEVER.has(path);
}
export const ACTIONS = new Set(['/api/new-subject', '/api/teams-call-wait', '/api/account/moves/save', '/api/environments/release', '/api/environments/refresh', '/api/push/subscribe', '/api/push/unsubscribe', '/api/push/test', '/api/launcher/abandon-reason', '/api/launcher/ask', '/api/focus', '/api/reopen', '/api/copy-follow', '/api/ack', '/api/send', '/api/keys', '/api/interrupt', '/api/mode', '/api/plan-leave', '/api/model', '/api/relaunch', '/api/fav', '/api/session-folder', '/api/recent', '/api/page-memory', '/api/page-doc/save', '/api/new', '/api/close', '/api/hide', '/api/reopen-many', '/api/reboot-dismiss', '/api/reboot-planned', '/api/git-refresh', '/api/quota-refresh','/api/close-many', '/api/relaunch-many', '/api/relaunch-later', '/api/owed-off', '/api/snooze', '/api/auto-launch/hold', '/api/point', '/api/send-many', '/api/draft-save', '/api/draft-delete', '/api/launch-dismiss', '/api/tags', '/api/notion-seen', '/api/notion-link', '/api/notion-followup', '/api/teams-wait', '/api/teams-validation-ticket', '/api/teams-validation-hold', '/api/teams-mandate', '/api/teams-reply-queue', '/api/teams-seen', '/api/teams-reply', '/api/teams-digest', '/api/teams-link', '/api/teams-room-icon', '/api/launcher/order', '/api/launcher/mode', '/api/launcher/standing', '/api/automations/order', '/api/automations/stop', '/api/automations/propose', '/api/automations/seen', '/api/headless/new', '/api/headless/stop', '/api/headless/seen', '/api/headless/resume', '/api/headless/answer', '/api/headless/cancel', '/api/headless/launch', '/api/launcher/answer', '/api/relay/restart', '/api/handoff', '/api/handoff-auto', '/api/delegation', '/api/detach', '/api/merge', '/api/merge-note', '/api/reveal', '/api/edit', '/api/worktree-remove', '/api/team/send', '/api/team/accept', '/api/team/dismiss', '/api/connections/login', '/api/account/login', '/api/account/remote-login', '/api/account/remote-code', '/api/account/remote-cancel', '/api/mcp-host/refresh', '/api/mcp-host/login']);
const HEADLESS_REFUSED = new Set(['/api/focus', '/api/send', '/api/keys', '/api/interrupt', '/api/mode', '/api/plan-leave', '/api/model', '/api/close', '/api/relaunch', '/api/handoff', '/api/detach', '/api/merge', '/api/team/send']);
/** Routes d'un module optionnel : sans lui, elles n'existent pas (404, comme une route inconnue). */
const LAUNCHER_ROUTES = new Set(['/api/launcher/abandon-reason', '/api/launcher/ask', '/api/launcher', '/api/launcher/file', '/api/launcher/hd', '/api/launcher/order', '/api/launcher/mode', '/api/launcher/standing', '/api/launcher/cards', '/api/launcher/delivery-diff', '/api/launcher/answer', '/api/test-launcher-alerts']);
const AUTOMATION_ROUTES = new Set(['/api/automations', '/api/automations/file', '/api/automations/details', '/api/automations/history', '/api/automations/order', '/api/automations/stop', '/api/automations/propose', '/api/automations/seen']);
/** Le refus d'un geste de terminal sur une session sans terminal : une tâche à la demande (`task`) se pilote depuis
 *  l'écran « Sans terminal », tout autre `claude -p` depuis ce qui l'a lancé. Pure. */
export function headlessRefusal(task: boolean): string {
  return task ? T('tâche sans terminal (claude -p) : elle se pilote depuis l\'écran « Sans terminal »', 'task without a terminal (claude -p): drive it from the "Without a terminal" screen')
    : T('automate sans terminal (claude -p) : il se pilote depuis son lanceur', 'automation without a terminal (claude -p): drive it from its launcher');
}
/** Module « headless » (headless.ts) : les tâches sans terminal lancées à la demande — la liste et un fichier (des
 *  lectures), lancer (tout de suite ou à une heure dite, une ou plusieurs), arrêter, marquer vue, reprendre dans un terminal, répondre à une tâche
 *  qui bute, annuler une tâche programmée ou la lancer sans attendre (des actions). Toutes se relaient vers un
 *  autre poste du propriétaire (peers.ts, `PEER_DEEP`) : c'est le poste qui reçoit qui applique ses types, son refus
 *  pendant un redémarrage prévu et ses règles d'accès distant. */
export const HEADLESS_ROUTES = new Set(['/api/headless', '/api/headless/file', '/api/headless/new', '/api/headless/stop', '/api/headless/seen', '/api/headless/resume', '/api/headless/answer', '/api/headless/cancel', '/api/headless/launch']);
const DEPLOYMENT_ROUTES = new Set(['/api/deployments']);
const GESTURE_ROUTES = new Set(['/api/gestures']);
export const CONNECTION_ROUTES = new Set(['/api/connections/login']);
/** Module « environments » (environments.ts) : libérer un environnement par la commande déclarée, relire sans attendre. */
export const ENVIRONMENT_ROUTES = new Set(['/api/environments/release', '/api/environments/refresh']);
/** Module « prompts » (prompts.ts) : les recettes de la boîte « Prompt rapide », et la rédaction d'une demande par le
 *  modèle — celle-ci hors de la file des actions (elle attend `claude -p`, plusieurs secondes). */
export const PROMPTS_DRAFT = '/api/prompts-draft';
export const PROMPT_ROUTES = new Set(['/api/prompts', PROMPTS_DRAFT]);
/** Classe d'une tâche devinée par un petit modèle (task-class.ts), pour le formulaire « Nouvelle session » : hors de
 *  la file des actions, comme la rédaction d'un prompt rapide (elle attend `claude -p`). */
export const TASK_CLASS = '/api/task-class';
/** Module « datadog » (datadog.ts) : l'adresse d'intégration du tableau, signée à la demande (une lecture). */
export const DATADOG_ROUTES = new Set(['/api/datadog/embed']);
/** Module « push » (push.ts) : la clé publique du serveur, l'abonnement d'un navigateur, son retrait, un essai. */
export const PUSH_ROUTES = new Set(['/api/push', '/api/push/subscribe', '/api/push/unsubscribe', '/api/push/test']);
/** Module « team » (team.ts). Le dépôt d'un collègue, `/api/team/offer`, est traité à part, avant la règle du propriétaire. */
export const TEAM_ROUTES = new Set(['/api/team/item', '/api/team/send', '/api/team/accept', '/api/team/dismiss']);
export const TEAM_OFFER = '/api/team/offer';
/** La conversation complète d'un transfert déjà déposé : mêmes conditions que le dépôt, corps lu en flux (team.ts). */
export const TEAM_HISTORY = '/api/team/history';
export const STALE_AFTER_SECONDS = 90;
const FORBIDDEN_URL = ['<!DOCTYPE HTML PUBLIC "-//W3C//DTD HTML 4.01//EN""http://www.w3.org/TR/html4/strict.dtd">',
  '<HTML><HEAD><TITLE>Forbidden</TITLE>', '<META HTTP-EQUIV="Content-Type" Content="text/html; charset=us-ascii"></HEAD>',
  '<BODY><h2>Forbidden URL</h2>', '<hr><p>HTTP Error 403. The request URL is forbidden.</p>', '</BODY></HTML>', ''].join(String.fromCharCode(13, 10));
/** Le chemin brut remonte-t-il au-dessus de la racine ? */
function aboveRoot(raw: string): boolean {
  let depth = 0;
  const segs = raw.split('?')[0]!.split('/').slice(1);
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i]!.replace(/%2e/gi, '.');
    if (seg === '..') { if (--depth < 0) return true; } else if (seg !== '.' && !(seg === '' && i === segs.length - 1)) depth++;
  }
  return false;
}

interface Queued { req: IncomingMessage; res: ServerResponse; path: string; query: URLSearchParams }

const header = (req: IncomingMessage, name: string): string | undefined => { const v = req.headers[name]; return Array.isArray(v) ? v.join(',') : v; };
function isLoopback(a: string | undefined): boolean { return !!a && (a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1' || a.startsWith('127.')); }

function reply(res: ServerResponse, code: number, type: string | null, body: Buffer | string): void {
  try {
    res.statusCode = code;
    if (type) res.setHeader('Content-Type', type);
    res.setHeader('Cache-Control', 'no-store');
    res.end(body);
  } catch { try { res.end(); } catch { /* fermé */ } }
}
const json = (res: ServerResponse, code: number, o: unknown): void => reply(res, code, JSON_TYPE, typeof o === 'string' ? o : JSON.stringify(o));
/** Corps JSON d'une action, corps du hook : 1 Mo au plus (une pièce jointe a sa propre limite, upload.ts). */
export const MAX_BODY = 1024 * 1024;
const TOO_BIG = { error: 'corps de requête trop gros (1 Mo au plus)' };
/** Corps lu en flux et plafonné : au-delà de MAX_BODY, null tout de suite — rien de plus n'est gardé en mémoire. */
export function readBody(req: IncomingMessage, maxChars = Infinity, maxBytes = MAX_BODY): Promise<string | null> {
  return new Promise((ok) => {
    let parts: Buffer[] = []; let size = 0; let over = false;
    req.on('data', (c: Buffer) => {
      if (over) return;
      size += c.length;
      if (size > maxBytes) { over = true; parts = []; ok(null); return; }
      parts.push(c);
    });
    req.on('end', () => { if (over) return; const s = Buffer.concat(parts).toString('utf8'); ok(s.length > maxChars ? s.slice(0, maxChars) : s); });
    req.on('error', () => { if (!over) ok(''); });
  });
}
/** 413, puis la connexion est coupée : le reste du corps n'est ni gardé ni attendu plus de 2 s. */
function tooBig(req: IncomingMessage, res: ServerResponse): void {
  req.resume();
  try { res.setHeader('Connection', 'close'); } catch { /* en-têtes déjà partis */ }
  json(res, 413, { error: T(TOO_BIG.error, 'request body too large (1 MB max)') });
  setTimeout(() => { try { req.socket.destroy(); } catch { /* fermé */ } }, 2000).unref();
}
/** Réponse du relais à un Host qui n'est pas le nom du poste sur le tailnet : rien n'est transmis au serveur. */
const RELAY_REFUSED = ((): Buffer => {
  const body = Buffer.from('{"error":"hôte refusé par le relais"}', 'utf8');
  return Buffer.concat([Buffer.from(`HTTP/1.1 403 Forbidden\r\nContent-Type: application/json; charset=utf-8\r\nCache-Control: no-store\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n`, 'latin1'), body]);
})();
/** Le Host d'origine est-il le nom du poste sur le tailnet (celui de l'origine distante), sans la casse ni le port ?
 *  Identité Tailscale inconnue, Host absent ou répété ⇒ non. */
export function relayHostOk(host: string | null, hosts: number, remoteOrigin: string | null): boolean {
  if (remoteOrigin === null || hosts !== 1 || host === null) return false;
  return host.replace(/:[0-9]+$/, '').toLowerCase() === remoteOrigin.replace(/^https?:\/\//i, '').toLowerCase();
}
/** ConvertFrom-Json d'un corps : null s'il est vide ou illisible. */
function parseBody(s: string): unknown { try { return s.trim() ? JSON.parse(s) : null; } catch { return null; } }

export class Server {
  readonly cfg: Config;
  readonly d: Dashboard;
  readonly launcher: Launcher;
  readonly automations: Automations;
  /** Tâches sans terminal lancées à la demande (module « headless ») ; null : module éteint. */
  readonly headless: Tasks | null;
  readonly deployments: Deployments;
  readonly gestures: Gestures;
  readonly worktrees: Worktrees;
  readonly review = new Review();
  readonly search: Search;
  readonly remoteSearch: RemoteSearch;
  /** Consommation par compte, lue dans les transcripts à la demande (consumption.ts). */
  readonly consumption: Consumption;
  readonly actions: Actions;
  /** Connexion de Claude Code menée depuis la page, à distance aussi (account-login.ts). */
  readonly accountLogin = new AccountLogin();
  /** Serveurs MCP du poste, lus et connectés hors de toute session (mcp-host.ts). Créé à la première demande. */
  #mcpHost: McpHost | null = null;
  get mcpHost(): McpHost { return this.#mcpHost ??= new McpHost(this.cfg.home); }
  /** Commandes de projet présentes sur la branche de base d'un dossier (amorces « branche neuve »). */
  readonly branchCommands = new BranchCommands();
  readonly watch: Watch;
  /** Passations de contexte (handoff.ts) : avancées par la boucle du serveur principal. */
  readonly handoffs: Handoffs;
  /** Transferts à un collègue et boîte de réception (team.ts) : serveur principal, module « team » allumé. */
  readonly transfers: Transfers;
  readonly inbox: Inbox;
  /** Sonde d'usage (module quota, source usage-probe) : serveur principal, tâches de fond permises. */
  readonly usageProbe: UsageProbe | null;
  /** Signes vitaux du poste (vitals.ts) : tâches de fond permises ; sinon la page n'a pas la ligne. */
  readonly vitals: VitalsProbe | null;
  /** Claude Code installé sur le poste (claude-code.ts) : sa version, sa dernière mise à jour ; tâches de fond permises. */
  readonly claudeCode: ClaudeCodeProbe | null;
  readonly changelog: ChangelogReader;
  /** Veille des nouveautés de Claude Code : une ligne quand une version installée touche à ce que lit Sessions Desk. */
  readonly claudeNews: ClaudeNews;
  /** Fichiers de mémoire de Claude Code, par projet (memories.ts). */
  readonly memories: Memories;
  /** Exécutions GitHub Actions des dépôts suivis (module « workflows ») : tâches de fond permises et module allumé. */
  readonly workflows: WorkflowsProbe | null;
  /** Environnements de test par branche (module « environments ») : tâches de fond permises et module allumé. */
  readonly environments: EnvironmentsProbe | null;
  /** Travail AI-DLC des sessions (module « aidlc », lu à chaud dans la configuration) : lectures seules. */
  readonly aidlc = new AidlcProbe();
  /** Titre et sujet des sessions du dernier état, pour dire de qui est un jalon AI-DLC. */
  #aidlcWho = new Map<string, { label: string; topic: string | null }>();
  /** Feature flags des sessions (module « flags », lu à chaud dans la configuration) : une commande du poste, lecture seule. */
  readonly flags = new FlagsProbe();
  /** Tableaux de suivi des sessions (module « tracking », lu à chaud dans la configuration) : une commande du poste, lecture seule. */
  readonly tracking = new TrackingProbe();
  /** Mesures du poste envoyées à Datadog (module « datadog », lu à chaud) : serveur principal, tâches de fond permises. */
  readonly datadog = new Datadog();
  /** Connexion des outils en ligne de commande (module « connections », relu à chaud) : tâches de fond permises. */
  readonly connections: ConnectionsProbe | null;
  /** Autres postes du propriétaire (peers.ts) : serveur principal seulement. */
  readonly peers: Peers;
  remoteOwner: string | null = null;
  remoteOrigin: string | null = null;
  /** Santé du relais d'accès distant (relay.ts) : faits relevés ici, verdict dans l'état (`server.relay`). */
  #relaySrv: TcpServer | null = null;
  #relayError: string | null = null;
  #identityError: string | null = null;
  #servePort: number | null | undefined = undefined;
  #serveError: string | null = null;
  #relayCheckedAt = 0;
  #relayChecking: Promise<void> | null = null;
  uploadDir: string | null;
  #state: Buffer | null = null;
  #closed: Buffer | null = null;
  #beat = nowMs();
  #queue: Queued[] = [];
  #wake: (() => void) | null = null;
  #dirty = false;
  /** Un geste a été fait depuis le dernier état calculé : `/api/state` attend le suivant (voir cette route). */
  #stateOld = false;
  /** De même pour la liste des sessions fermées (`/api/closed`). */
  #closedOld = false;
  /** Module « teams » : ses routes, ses lancements du veilleur, ce qui suit une passation (teams-http.ts). */
  readonly teams: TeamsHttp;
  /** Module « notion » : ses routes, son résumé dans l'état, ce qui suit une passation (notion-http.ts). */
  readonly notion: NotionHttp;
  #firstState!: () => void;
  /** Résolue au premier état calculé par la boucle (trace de démarrage). */
  readonly firstState = new Promise<void>((ok) => { this.#firstState = ok; });
  #stopping = false;
  #draining = false;
  #inflight = 0;
  #servers: (HttpServer | TcpServer)[] = [];
  onStop: (() => void) | null = null;
  /** Sessions à relancer à la fin de leur tour (relaunch-later.ts). */
  readonly later: RelaunchLater;
  /** Dialogue de reprise sous un autre compte, validé par le serveur (account-copy.ts, réglage autoAccountCopy). */
  readonly accountCopy: AccountCopy;
  /** Conversations copiées à leur reprise sous un autre compte : ce qui leur tenait suit la copie (resume-copy.ts). */
  readonly resumeCopies: ResumeCopies;
  readonly reports: Reports;
  /** Sessions remises à plus tard (snooze.ts). */
  readonly snoozes: Snoozes;
  /** « Redémarrage prévu » : plus de session neuve ni de tour lancé sans toi (reboot-planned.ts). */
  readonly rebootPlan: RebootPlan;
  readonly push: Push;
  /** Module « prompts » : lu à chaud dans la configuration ; `SD_CLAUDE_EXE` comme pour le juge des questions. */
  readonly prompts: Prompts;
  /** Classe d'une tâche (task-class.ts) : le modèle du juge des questions, ou `SD_CLASS_MODEL`. */
  readonly taskClass = new TaskClassGuess(claudeAskAsync(process.env.SD_CLAUDE_EXE ?? 'claude', process.env.SD_CLASS_MODEL ?? process.env.SD_ASK_MODEL ?? 'claude-haiku-5-5'));

  constructor(d: Dashboard) {
    this.d = d; this.cfg = d.cfg;
    this.prompts = new Prompts(() => this.cfg.modules.prompts, (model) => claudeAskAsync(process.env.SD_CLAUDE_EXE ?? 'claude', model));
    // Les attentes sur quelqu'un d'autre (waits.ts) viennent du module « teams » : le cœur ne lit que ce contrat.
    const teamsWaits = new TeamsWaits(() => d.sf('teams-waits'), () => this.cfg.modules.teams);
    this.teams = new TeamsHttp({ dir: () => d.sf('teams-waits'), on: () => this.cfg.modules.teams, primary: this.cfg.primary, claude: this.cfg.claude, configFile: this.cfg.configFile,
      folders: () => d.newFolders(), changed: () => teamsWaits.forget(), calls: this.cfg.primary && this.cfg.allowWrite && !this.cfg.noBackground && process.platform === 'win32',
      notify: (title, text, kind) => this.watch.notify(kind ?? 'waiting', { sessionId: null, pid: 0 }, title, text) });
    this.notion = new NotionHttp({ dir: () => d.sf('notion-tasks'), on: () => this.cfg.modules.notion, claude: this.cfg.claude, configFile: this.cfg.configFile, folders: () => d.newFolders() });
    d.moduleState.notion = () => this.notion.summary();
    d.waits = joinWaits(teamsWaits, [this.notion]);   // une session qui attend une réponse en commentaire Notion est retenue elle aussi
    this.launcher = new Launcher(d); this.automations = new Automations(d); this.automations.openSession = (cwd, prompt, name) => this.actions.newSession(cwd, prompt, '', '', '', undefined, '', name, true);
    if (d.cfg.primary && d.cfg.allowWrite && !d.cfg.noBackground && d.cfg.modules.automations.some((a) => a.run)) { this.automations.runner = new PromptRunner(process.env.SD_CLAUDE_EXE ?? 'claude'); this.automations.runner.recover(d.cfg.modules.automations); }
    if (d.cfg.primary && d.cfg.allowWrite && !d.cfg.noBackground && d.cfg.modules.automations.some((a) => a.deliveries)) this.automations.deliveries = new DeliveriesRunner({ tickets: () => this.cfg.modules.tickets });
    this.deployments = new Deployments(d); this.gestures = new Gestures(d); this.worktrees = new Worktrees(d); d.knownWorktree = (p) => this.worktrees.known(p); d.repoSlug = (p) => this.worktrees.slugOf(p); d.prodOf = (url) => this.deployments.stageOf(url); d.linkedWorktree = (p) => this.worktrees.linkedContaining(p); d.linkedGen = () => this.worktrees.generation; d.prWorktree = (u) => this.worktrees.prPlace(u); d.aidlcOf = (sid) => (this.cfg.modules.aidlc ? this.aidlc.of(sid) : null); d.flagsOf = (sid) => (this.cfg.modules.flags ? this.flags.of(sid) : null); this.launcher.flagsOf = (hd) => (this.cfg.modules.flags ? this.flags.ofTicket(hd) : null); d.trackingOf = (sid) => (this.cfg.modules.tracking ? this.tracking.of(sid) : null); this.launcher.trackingOf = (hd) => (this.cfg.modules.tracking ? this.tracking.ofTicket(hd) : null); this.search = new Search(d); this.remoteSearch = new RemoteSearch(this.search); this.consumption = new Consumption(() => d.projectsDir); this.actions = new Actions(d); this.watch = new Watch(d, this.launcher, this.automations, (pid, text) => this.actions.send(pid, text, true, false, true), this.deployments);
    this.watch.close = (pid) => this.actions.close(pid, false);
    // Tâches sans terminal (headless.ts) : un seul serveur les lance et écrit leurs dossiers, comme pour les passes des
    // automates ; les autres lisent. Un pid gardé n'est le sien que si son fichier de session nomme la tâche.
    const hm = d.cfg.modules.headless;
    if (hm) {
      const guard = pidGuard((pid) => d.sessionIdOfPid(pid));
      this.headless = new Tasks({ exe: process.env.SD_CLAUDE_EXE ?? 'claude', root: hm.root || d.sf('headless-tasks'), module: hm, ...guard,
        noRun: !d.cfg.allowWrite ? T('serveur à côté en lecture seule : les tâches se lancent depuis le serveur principal du poste', 'read-only side server: tasks are started from the main server of this machine')
          : !d.cfg.primary || d.cfg.noBackground ? T('ce serveur ne lance pas de tâche sans terminal : seul le serveur principal du poste le fait', 'this server starts no task without a terminal: only the main server of this machine does') : null,
        folder: async (want) => {
          const f = (await d.newFolders()).find((x) => ieq(x.path, want)); if (f) return { path: f.path, untrusted: f.untrusted === true };
          const wt = d.knownWorktree?.(want) ?? null; return wt && exists(wt) ? { path: wt, untrusted: d.trusted(wt) === false } : null;
        },
        source: async (id) => {
          const m = d.meta(id); if (!m.path || !m.cwd || !isDir(m.cwd)) return null;
          return { cwd: m.cwd, untrusted: d.trusted(m.cwd) === false, open: (await d.openSessions()).some((s) => ieq(s.sessionId, id)) };
        },
        log: (o) => { try { addContent(this.actions.sentLog, JSON.stringify({ at: nowMs(), ...o })); } catch { /* journal seulement */ } },
        notify: (title, text, sessionId) => this.watch.notify('headless', { sessionId, pid: 0 }, title, text),
        // Tâche finie sans réponse (arrêt, délai) : son coût, s'il se lit dans son transcript.
        cost: (id) => { const f = d.metaCache.get(id)?.path ?? d.findTranscript(id); return f ? transcriptCost(f) : null; },
        claudeArgs: () => d.cfg.claudeArgs, uploadDir: () => this.uploadDir });
      this.headless.onEnd = () => { this.#dirty = true; this.#wake?.(); };
      this.headless.recover();
    } else this.headless = null;
    this.watch.reopen = (ids) => this.actions.reopenMany(ids);
    this.later = new RelaunchLater(d.sf('sessions-dashboard-relaunch-later.json'));
    this.rebootPlan = new RebootPlan(d.sf(`sessions-dashboard-reboot-planned${d.cfg.suffix}.json`), d.bootMs);
    this.watch.held = () => this.rebootPlan.active;
    if (this.rebootPlan.liftedFrom !== null) this.watch.note('event', T('Redémarrage constaté : le mode « redémarrage prévu » est levé', 'Restart seen: the “restart planned” mode is lifted'), T('les nouvelles sessions et les envois automatiques reprennent', 'new sessions and automatic messages resume'));
    this.accountCopy = new AccountCopy({
      read: async (pid) => { try { const s: unknown = await d.driver.call('read', { pid }); return typeof s === 'string' ? s : null; } catch { return null; } },
      press: async (pid, key) => { try { return (await d.driver.call('sendKeys', { pid, items: ['\u0001' + key] })) === 0; } catch { return false; } },
      log: (o) => { try { addContent(this.actions.sentLog, JSON.stringify({ at: nowMs(), ...o })); } catch { /* journal seulement */ } },
    });
    this.resumeCopies = new ResumeCopies((to) => { const path = d.meta(to).path; return path ? derivedFrom(path) : new Map<string, string>(); });
    this.snoozes = new Snoozes(d.sf('sessions-dashboard-snooze.json')); this.watch.snoozes = this.snoozes;
    this.watch.autoHolds = new AutoLaunchHolds(d.sf('sessions-dashboard-auto-holds.json'));
    this.push = new Push(d.sf('sessions-dashboard-push.json'), (label, why) => this.watch.note('event', T(`Notification poussée vers « ${label} » en échec`, `Push notification to “${label}” failed`), why));
    this.watch.later = this.later; this.watch.relaunch = (pid) => this.actions.relaunchMany([pid]); this.watch.closeQuota = (pid) => this.actions.closeQuotaDialog(pid);
    this.reports = new Reports(d.sf('sessions-dashboard-reports.json'));
    this.watch.reports = this.reports; this.watch.report = (pid, text) => this.actions.send(pid, text, false, true);
    this.handoffs = new Handoffs({
      sf: (n) => d.sf(n), send: (pid, text, queue) => this.actions.send(pid, text, false, !!queue, true),
      launch: (cwd, prompt, sid, name, model) => this.actions.startFresh(cwd, prompt, sid, name, model),
      launchFork: (cwd, prompt, sid, name, model, from) => this.actions.startFresh(cwd, prompt, sid, name, model, from), close: (pid) => this.actions.close(pid, false),
      copyFolder: (from, to) => { this.d.folders.copy(from, to, nowMs()); },
      copyTags: (from, to) => { for (const t of d.sessionTags(from) ?? []) d.setTag(to, t.axis, t.v, true); },
      follow: (from, to) => this.#handoffFollow(from, to),
      absorb: (from, to) => this.#handoffFollow(from, to, true), retry: sendLater,
      far: {
        self: () => this.#selfName(), holds: (id) => this.#heldBy(id), git: async (dir) => {
          const [facts, g] = await Promise.all([gitFacts(dir), gitInfo(dir)]);
          // Branche jamais poussée : git ne compte alors aucun commit d'avance ; ceux que la référence n'a pas, un au moins.
          return { ...facts, now: g && !g.upstream && g.branch && !g.merged ? { ...g, ahead: Number(g.baseAhead) || 1 } : g };
        },
        points: (id) => openOf(this.d.points.of(id)).map((p) => p.text + (p.wait ? ` (${p.wait})` : '')),
        // 5 s pour la vérification, que la file des actions attend ; l'envoi, lui, est fait hors de la boucle.
        post: async (machine, b) => { const r = await this.peers.forward(machine, 'merge-note', 'POST', '', JSON.stringify(b), undefined, false, 'check' in b ? 5000 : undefined); return farAnswer(r.status, r.body.toString('utf8')); },
      },
      followPart: (from, to, chats) => this.teams.followPart(from, to, chats, nowMs()),
      commands: async (cwd) => (await this.actions.commands.list(cwd)).map((c) => c.name),
      levels: () => this.cfg.ui.context, newId: () => randomUUID(), notify: (j) => this.#handoffNotify(j),
    });
    this.transfers = new Transfers({
      sf: (n) => d.sf(n), team: () => this.cfg.modules.team, selfOrigin: () => this.remoteOrigin,
      send: (pid, text) => this.actions.send(pid, text, false, false, true),
      commands: async (cwd) => (await this.actions.commands.list(cwd)).map((c) => c.name),
      handingOff: (id) => this.handoffs.jobs.some((j) => j.from === id && handoffActive(j)),
      tags: (id) => d.sessionTags(id) ?? [], newId: () => randomUUID(), notify: (j) => this.#transferNotify(j),
      transcript: (id) => d.metaCache.get(id)?.path ?? d.findTranscript(id),
    });
    this.inbox = new Inbox(d.sf('team-inbox'));
    this.usageProbe = this.cfg.modules.quota?.probe && this.cfg.primary && !this.cfg.noBackground ? new UsageProbe(this.cfg) : null;
    this.vitals = this.cfg.noBackground ? null : new VitalsProbe();
    this.changelog = new ChangelogReader(join(this.cfg.claude, 'cache', 'changelog.md'));
    this.memories = new Memories(join(this.cfg.claude, 'projects'));
    this.claudeCode = this.cfg.noBackground ? null : new ClaudeCodeProbe({ file: join(this.cfg.claude, '.last-update-result.json'), exe: process.env.SD_CLAUDE_EXE ?? 'claude' });
    this.watch.installed = () => this.claudeCode?.view()?.version ?? null;
    this.watch.busy = () => !!this.actions.relaunchJob?.running || !!this.actions.closeJob?.running;
    this.claudeNews = new ClaudeNews(this.changelog, d.sf('sessions-dashboard-claude-news.json'), (to, leads, items) => this.watch.signal('claude', null,
      T(`Claude Code v${to} installé : ${leads.length} piste(s) pour Sessions Desk`, `Claude Code v${to} installed: ${leads.length} lead(s) for Sessions Desk`),
      leads.slice(0, 3).map((x) => x.text.slice(0, 160)).join(' · ') + (leads.length > 3 ? ' …' : '') + T(` — ${items} nouveauté(s) en tout, en bas de la vue d’ensemble`, ` — ${items} item(s) in all, at the bottom of the overview`)));
    this.workflows = this.cfg.noBackground || !this.cfg.modules.workflows ? null : new WorkflowsProbe(this.cfg.modules.workflows.repos, undefined, this.cfg.modules.workflows.command ?? null);
    this.environments = this.cfg.noBackground || !this.cfg.modules.environments ? null : new EnvironmentsProbe(this.cfg.modules.environments, undefined, { usesDir: join(dirname(this.cfg.configFile), 'environments'), historyFile: d.sf('sessions-dashboard-environments.json'),
      notify: (title, text) => this.watch.notify('environment', { sessionId: null, pid: 0 }, title, text) });
    // Module « connections » : relu à chaud lui aussi (cfg.modules.connections). Une connexion perdue se notifie, un
    // passage sous un autre compte que l'attendu aussi ; un outil déjà dans cet état au démarrage ne fait que colorer sa case.
    this.connections = this.cfg.noBackground ? null : new ConnectionsProbe((def, detail, why) => this.watch.notify('connection', { sessionId: null, pid: 0 },
      why === 'account' ? T(`${def.label} : autre compte connecté`, `${def.label}: another account signed in`) : T(`${def.label} : connexion perdue`, `${def.label}: signed out`),
      [why === 'account' ? T(`${detail || 'compte non lu'} au lieu de ${def.expectAccount}`, `${detail || 'account not read'} instead of ${def.expectAccount}`) : detail,
        def.login && T(`À relancer : ${def.login}`, `Run: ${def.login}`)].filter(Boolean).join(' — ')),
      undefined, namedProbes({ claudeJson: () => d.claudeJson.read(60_000) }));
    // Module « events » : le réglage se relit à chaud (cfg.modules.events), l'objet existe donc toujours hors tests.
    if (!this.cfg.noBackground) {
      this.watch.push = this.push;
      this.watch.events = new EventCommands((label, why) => this.watch.note('event', T(`Commande d’événement « ${label} » en échec`, `Event command “${label}” failed`), why));
      this.watch.remoteOrigin = () => this.remoteOrigin;
    }
    // Jalons AI-DLC (aidlc.ts) : sur le serveur principal seulement — une seule annonce par poste.
    if (!this.cfg.noBackground && this.cfg.primary) {
      const file = d.sf('sessions-dashboard-aidlc-milestones.json');
      const seen = new AidlcMilestones({ read: () => readJson(file), write: (t) => setContentAtomic(file, t) }, (sid, w, m) => this.#aidlcMilestone(sid, w, m));
      this.aidlc.onPass = (works) => { try { seen.note(works, nowMs()); } catch (e) { this.logError(`jalons aidlc : ${(e as Error).message}`); } };
    }
    this.uploadDir = join(this.cfg.claude, `uploads${this.cfg.suffix}`);
    { const last = d.sf('sessions-dashboard-peers-last.json');   // dernier relevé de chaque poste, pour le dire quand il ne répond plus
      this.peers = new Peers(this.cfg.primary ? this.cfg.peers : [], () => this.remoteOrigin, undefined, { read: () => readJson(last), write: (t) => setContentAtomic(last, t) }, this.cfg.primary && this.cfg.peerDiscovery); }
  }

  /** Passation finie ou ratée : notification (le clic ouvre la page). */
  /** Passation : ce que le poste tient sous l'identifiant de l'ancienne session suit la neuve. Chaque report est
   *  indépendant : l'échec de l'un est journalisé et n'empêche ni les autres ni la fermeture de l'ancienne.
   *  - favori ;
   *  - pull request liée et worktree de travail : notés comme défauts de la session neuve, tant que son transcript
   *    n'en dit rien (pr-inherit.ts) ;
   *  - environnement de test déclaré (module `environments` : `environments/<id>.json` à côté de la configuration) ;
   *  - module `teams` : fils confiés, réponses attendues, demandes entrantes, validations métier (moveSession).
   *  - relance différée : la demande tombe, la session neuve est déjà un process neuf.
   *  Un nouveau rangement par session a sa ligne ici.
   *  `merge` (fusion) : `to` est une session qui travaillait déjà. Ce qu'elle ne peut tenir qu'une fois (pull request et
   *  worktree, dossier, environnement, session mère) reste le sien ; les listes (points, fils, attentes, validations)
   *  s'ajoutent aux siennes ; les mandats de merge et de délégation, donnés à l'absorbée, ne passent pas (la page le dit avant). */
  #handoffFollow(from: string, to: string, merge = false): void {
    const step = (what: string, f: () => void): void => { try { f(); } catch (e) { this.logError(`passation, ${what} : ${(e as Error).message}`); } };
    step('favori', () => { this.d.reloadFavs(); if (this.d.favs.has(from)) this.d.setFav(to, true); });
    step('pull request et worktree', () => { const m = merge ? this.d.meta(to) : null; if (!m || (m.pr == null && !m.prUrl && !m.wt)) this.d.inheritPr(from, to); });
    if (merge) step('tags', () => { const has = new Set((this.d.sessionTags(to) ?? []).map((t) => t.axis)); for (const t of this.d.sessionTags(from) ?? []) if (!has.has(t.axis)) this.d.setTag(to, t.axis, t.v, true); });
    step('relance différée', () => { this.later.drop(from); });
    step('compte rendu', () => { this.reports.move(from, to, merge); });
    step('filiation', () => { if (merge) this.d.lineage.absorb(from, to, nowMs()); else this.d.lineage.move(from, to, nowMs()); });
    step('dossier', () => { this.d.folders.copy(from, to, nowMs()); });
    if (!merge) step('mandat de délégation', () => { this.d.delegations.move(from, to, nowMs()); });
    step('points', () => { this.d.points.move(from, to); });
    if (this.cfg.modules.environments) step('environnement', () => {
      const dir = join(dirname(this.cfg.configFile), 'environments'), old = join(dir, `${from}.json`), next = join(dir, `${to}.json`);
      if (GUID.test(from) && GUID.test(to) && exists(old) && !exists(next)) renameSync(old, next);
    });
    step('Teams', () => { const err = this.teams.follow(from, to, nowMs()); if (err) throw new Error(err); });
    step('Notion', () => { const err = this.notion.follow(from, to, nowMs()); if (err) throw new Error(err); });
  }
  /** Conversation copiée à sa reprise (resume-copy.ts) : la copie prend la suite de l'ancienne, restée fermée — mêmes
   *  reports que pour une passation, tags compris. Sans cela, une réponse Teams attendue par l'ancienne la rouvrait
   *  (une copie de plus) au lieu d'être remise à la copie déjà ouverte. */
  #copyFollow(c: ResumeCopy, sessions: readonly { sessionId: string; title?: unknown; name?: unknown }[]): void {
    try { for (const t of this.d.sessionTags(c.from) ?? []) this.d.setTag(c.to, t.axis, t.v, true); } catch (e) { this.logError(`copie à la reprise, tags : ${(e as Error).message}`); }
    this.#handoffFollow(c.from, c.to);
    this.actions.reopening.delete(c.from);
    const s = sessions.find((x) => x.sessionId === c.to), label = psString(s?.title ?? s?.name) || c.to.slice(0, 8);
    this.watch.note('event', T(`${label} : conversation copiée à sa reprise`, `${label}: conversation copied when resumed`),
      T('reprise sous un autre compte — ses attentes, ses fils et ses points suivent la copie', 'resumed under another account — its waits, threads and points follow the copy'));
    this.#dirty = true;
  }
  /** Nom de ce poste sur le tailnet, tel que les autres le connaissent ; null : identité pas encore lue. */
  #selfName(): string | null { return /^https:\/\/([^./]+)\./.exec(this.remoteOrigin ?? '')?.[1]?.toLowerCase() ?? null; }
  /** Ce qu'une session tient encore et qui ne change pas de poste avec elle : fermée, elle serait rouverte par la première
   *  réponse, ou celle-ci n'arriverait à personne. Vide : elle peut se fermer. */
  #heldBy(id: string): string[] {
    const out: string[] = [], n = (c: number, one: string, many: string): string => `${c} ${c > 1 ? many : one}`;
    const chats = this.teams.chatsOf(id).filter((c) => c.what.some((w) => w === 'link' || w === 'wait' || w === 'inbound'));
    if (chats.length) out.push(`${n(chats.length, T('fil de discussion', 'discussion thread'), T('fils de discussion', 'discussion threads'))} (${chats.slice(0, 3).map((c) => c.label).join(', ')}${chats.length > 3 ? '…' : ''})`);
    else if (this.d.waits?.holding().has(id)) out.push(T('une réponse attendue', 'an awaited answer'));
    const v = (this.d.waits?.summary() as { validations?: Record<string, { expected?: number; unqualified?: number } | undefined> } | null | undefined)?.validations?.[id], q = (v?.expected ?? 0) + (v?.unqualified ?? 0);
    if (q) out.push(n(q, T('question métier ouverte', 'open business question'), T('questions métier ouvertes', 'open business questions')));
    const pages = (this.notion.summary() as { sessions?: Record<string, unknown> } | null)?.sessions?.[id];
    if (Array.isArray(pages) && pages.length) out.push(n(pages.length, T('page Notion', 'Notion page'), T('pages Notion', 'Notion pages')));
    const kids = this.reports.entries().filter(([, a]) => ieq(a.parent, id)).length;
    if (kids) out.push(n(kids, T('compte rendu attendu d’une session fille', 'report awaited from a child session'), T('comptes rendus attendus de sessions filles', 'reports awaited from child sessions')));
    return out;
  }
  #handoffNotify(j: Job): void {
    const label = j.title ?? j.from.slice(0, 8);
    if (j.subject) {   // sujet détaché : la session d'origine reste ouverte
      if (j.stage === 'done' && j.fresh) this.watch.notify('handoff', { sessionId: j.to, pid: 0 }, T(`${label} : nouveau sujet, session ouverte`, `${label}: new subject, session opened`), T(`« ${j.subject} », arrivé dans le fil « ${j.thread?.label ?? ''} », part dans une session neuve`, `"${j.subject}", arrived in the thread "${j.thread?.label ?? ''}", goes to a fresh session`));
      else if (j.stage === 'done') this.watch.notify('handoff', { sessionId: j.to, pid: 0 }, T(`${label} : sujet détaché`, `${label}: subject detached`), T(`« ${j.subject} » continue dans une session neuve`, `"${j.subject}" goes on in a fresh session`) + (j.note ? ` — ${j.note}` : ''));
      else this.watch.notify('handoff', { sessionId: j.from, pid: 0 }, T(`${label} : sujet non détaché`, `${label}: subject not detached`), j.note ?? '');
      return;
    }
    if (j.merge) {
      const keep = j.toTitle ?? j.to.slice(0, 8);
      // Entre deux postes, chacun a sa passation : la note remise se dit là où elle est lue, un échec là d'où elle part.
      if (j.far && j.stage === 'done') { if (j.note) this.watch.notify('handoff', { sessionId: j.from, pid: 0 }, T(`${label} : fusionnée dans « ${keep} » (${j.far})`, `${label}: merged into "${keep}" (${j.far})`), j.note); return; }
      if (j.farFrom) { if (j.stage === 'done') this.watch.notify('handoff', { sessionId: j.to, pid: 0 }, T(`${label} (${j.farFrom}) : fusionnée`, `${label} (${j.farFrom}): merged`), T(`« ${keep} » a reçu sa note et prépare son bilan de réconciliation`, `"${keep}" received its note and is preparing its reconciliation report`)); return; }
      if (j.stage === 'done') this.watch.notify('handoff', { sessionId: j.to, pid: 0 }, T(`${label} : fusionnée`, `${label}: merged`), T(`« ${keep} » reprend tout et prépare son bilan de réconciliation`, `"${keep}" takes everything over and is preparing its reconciliation report`) + (j.note ? ` — ${j.note}` : ''));
      else this.watch.notify('handoff', { sessionId: j.from, pid: 0 }, T(`${label} : fusion ratée`, `${label}: merge failed`), j.note ?? '');
      return;
    }
    if (j.stage === 'done') this.watch.notify('handoff', { sessionId: j.to, pid: 0 }, T(`${label} : passation faite`, `${label}: handoff done`),
      (j.auto ? T('passation automatique — ', 'automatic handoff — ') : '') + (j.note ?? T('la session neuve a repris la suite, l’ancienne est fermée', 'the fresh session took over, the old one is closed')));
    else this.watch.notify('handoff', { sessionId: j.from, pid: 0 }, T(`${label} : passation ratée`, `${label}: handoff failed`), j.note ?? '');
  }

  /** Transfert parti ou raté : notification. */
  #transferNotify(j: Transfer): void {
    const label = j.title ?? j.from.slice(0, 8);
    if (j.stage === 'sent') this.watch.notify('team', { sessionId: j.from, pid: 0 }, T(`${label} : transféré à ${j.to}`, `${label}: handed over to ${j.to}`), j.note ?? T('le transfert est dans sa boîte de réception', 'the transfer is in their inbox'));
    else this.watch.notify('team', { sessionId: j.from, pid: 0 }, T(`${label} : transfert à ${j.to} raté`, `${label}: transfer to ${j.to} failed`), j.note ?? '');
  }

  /** Ce que la boucle d'état attend quand elle ne bat plus (loop-watch.ts) : écrit dans la trace de performance. */
  #loopWatch = new LoopWatch({ now: nowMs, log: perfNote });
  beat(): void { this.#beat = nowMs(); this.#loopWatch.beat(); }
  get errorsLog(): string { return this.d.sf(`sessions-dashboard-errors${this.cfg.suffix}.log`); }
  /** Un jalon du plan d'une session : une ligne de la page et l'événement `aidlc` du module « events ». */
  #aidlcMilestone(sessionId: string, w: AidlcWork, m: AidlcMilestone): void {
    const who = this.#aidlcWho.get(sessionId), name = w.label ?? 'AI-DLC';
    const what = m.step === 'start' ? T('travail commencé', 'work started') : m.step === 'end' ? T('plan terminé', 'plan finished') : T(`phase « ${m.phase} » terminée`, `phase “${m.phase}” finished`);
    const ticket = ticketIn(this.cfg.modules.tickets?.pattern, who?.topic ?? null, who?.label ?? '', w.project, w.intent);
    const stages = new Set(w.stages.filter((s) => m.step === 'end' || (m.step === 'phase' && s.phase === m.phase)).map((s) => s.slug));
    this.watch.signal('aidlc', sessionId, `${who?.label || w.intent} : ${name}, ${what}`, T(`${w.intent} — ${m.done} étapes sur ${m.total}`, `${w.intent} — ${m.done} of ${m.total} stages`), {
      ...(ticket ? { ticket } : {}),
      aidlc: { step: m.step, label: name, intent: w.intent, project: w.project, scope: w.scope, plan: w.plan, phase: m.phase, done: m.done, total: m.total,
        files: w.files.filter((f) => stages.has(f.stage)).map((f) => ({ path: f.path, stage: f.stage, questions: f.questions })) },
    });
  }
  logError(msg: string): void { try { addContent(this.errorsLog, `${new Date().toISOString().slice(0, 19)} ${msg}`); } catch { /* idem */ } }

  // ───────────── démarrage, arrêt ─────────────
  async listen(): Promise<void> {
    if (!exists(join(this.cfg.pageDir, 'index.html'))) throw new Error(`Page introuvable : ${this.cfg.pageDir}`);
    // http.sys écoute « localhost » en IPv4 et IPv6 : deux sockets.
    for (const host of ['127.0.0.1', '::1']) {
      const s = createServer((req, res) => {
        // Arrêt en cours : refus net, que la page sait lire (bandeau de reconnexion) — jamais une requête acceptée puis coupée.
        if (this.#draining) { req.resume(); res.setHeader('Connection', 'close'); json(res, 503, { error: withLang(langOf(req.headers['x-sd-lang']), () => T("serveur en cours d'arrêt", 'server is shutting down')) }); return; }
        this.#inflight++; res.once('close', () => { this.#inflight--; });
        setPhase('requête');
        withLang(langOf(req.headers['x-sd-lang']), () => this.#handle(req, res)).catch((e) => { this.logError(`${req.url} : ${(e as Error).message}`); reply(res, 500, null, ''); });
      });
      s.keepAliveTimeout = 5000;
      await new Promise<void>((ok, ko) => { s.once('error', ko); s.listen(this.cfg.port, host, () => { s.off('error', ko); ok(); }); })
        .catch((e: NodeJS.ErrnoException) => { if (host === '::1' && e.code === 'EADDRNOTAVAIL') return; throw new Error(`Port ${this.cfg.port} déjà pris (serveur déjà lancé ?) : ${e.message}`); });
      this.#servers.push(s);
    }
    await this.#ensureRelay();
    try { writeFileSync(join(this.cfg.temp, `sessions-dashboard-${this.cfg.port}.pid`), String(process.pid)); } catch { /* idem */ }
  }
  /** ARRÊT PROPRE : plus aucune requête acceptée (503), celles déjà reçues — en file ou en cours — vont au bout, puis
   *  le serveur s'arrête. Plafonné à maxMs : un envoi bloqué ne retient pas un déploiement. C'est ce que demandent
   *  /api/stop et Ctrl+C ; Stop-Process -Force (impossible à intercepter sous Windows) ne reste qu'en dernier recours. */
  async shutdown(maxMs = 8000): Promise<void> {
    if (this.#draining) return;
    this.#draining = true;
    const until = nowMs() + maxMs;
    while ((this.#inflight > 0 || this.#queue.length > 0) && nowMs() < until) await sleep(50);
    if (this.#inflight > 0 || this.#queue.length > 0) this.logError(`arrêt : ${this.#inflight} requête(s) en cours et ${this.#queue.length} en file abandonnées après ${maxMs} ms`);
    this.close(); this.onStop?.();
  }
  close(): void {
    this.#stopping = true; this.#wake?.();
    this.accountLogin.cancel();   // une connexion en attente de code ne survit pas au serveur
    this.#mcpHost?.cancel();
    this.d.saveMetaNow();   // le serveur suivant ne relira que les transcripts qui auront changé (meta-store.ts)
    for (const s of this.#servers) { try { s.close(); } catch { /* idem */ } }
    try { rmSync(join(this.cfg.temp, `sessions-dashboard-${this.cfg.port}.pid`), { force: true }); } catch { /* idem */ }
  }

  // RELAIS pour l'accès distant (tailscale serve → 127.0.0.1:<port+1>) : réécrit Host, force Connection: close et
  // AJOUTE TOUJOURS X-Forwarded-For : tout ce qui passe par lui est traité comme DISTANT.
  // Il ne transmet que si le Host d'ORIGINE est le nom du poste sur le tailnet (relayHostOk) : une page d'un autre
  // site qui ferait pointer son nom sur 127.0.0.1 (DNS rebinding) arrive avec SON nom dans Host et reçoit 403, sans
  // que rien ne soit transmis. Identité Tailscale inconnue ⇒ tout est refusé.
  #startRelay(port: number, target: number): Promise<void> {
    const srv = createTcpServer((cl) => this.#relay(cl, target));
    return new Promise<void>((ok, ko) => { srv.once('error', ko); srv.listen(port, '127.0.0.1', () => { srv.off('error', ko); ok(); }); })
      .then(() => { this.#relaySrv = srv; this.#servers.push(srv); srv.on('close', () => { if (this.#relaySrv === srv) this.#relaySrv = null; }); });
  }
  /** Relais démarré s'il ne l'est pas ; l'échec est retenu pour l'affichage (port pris, par exemple). */
  async #ensureRelay(): Promise<void> {
    if (this.#relaySrv || this.#stopping) return;
    try { await this.#startRelay(this.cfg.port + 1, this.cfg.port); this.#relayError = null; }
    catch (e) { this.#relayError = (e as Error).message; process.stderr.write(`Relais d'accès distant (port ${this.cfg.port + 1}) non démarré : ${this.#relayError}\n`); }
  }
  /** Relit l'identité Tailscale (si elle manque, ou si `force`) et où `tailscale serve` renvoie. Une lecture à la fois. */
  checkRelay(force = false): Promise<void> {
    this.#relayChecking ??= (async () => {
      await Promise.resolve();   // jamais de fin synchrone : le finally remettrait null AVANT l'affectation
      try {
        if (!this.cfg.tailscaleExe) { this.#identityError = T('accès distant désactivé (--tailscale "")', 'remote access disabled (--tailscale "")'); return; }
        if (force || this.remoteOrigin === null) {
          try { const id = await tailscaleIdentity(this.cfg.tailscaleExe); this.remoteOwner = id.owner; this.remoteOrigin = id.origin; this.#identityError = null; }
          catch (e) { if (this.#identityError === null) this.logError(`écriture à distance désactivée : ${(e as Error).message}`); this.#identityError = (e as Error).message; }
        }
        if (this.remoteOrigin !== null) {
          try { this.#servePort = await tailscaleServePort(this.cfg.tailscaleExe, this.remoteOrigin); this.#serveError = null; }
          catch (e) { this.#servePort = undefined; this.#serveError = (e as Error).message; }
          // Réglage `peerDiscovery` : les autres postes du propriétaire vus sur le tailnet rejoignent ceux de `peers`.
          if (this.cfg.primary && this.cfg.peerDiscovery) { try { this.peers.setDiscovered(await tailscaleMachines(this.cfg.tailscaleExe)); } catch { /* liste gardée telle quelle */ } }
        }
      } finally { this.#relayCheckedAt = nowMs(); this.#relayChecking = null; }
    })();
    return this.#relayChecking;
  }
  /** Bouton « Relancer » de la page : relais redémarré s'il est arrêté, identité et `tailscale serve` relus. */
  async restartRelay(): Promise<RelayHealth> {
    await this.#ensureRelay();
    await this.checkRelay(true);
    return this.relayHealth();
  }
  relayHealth(): RelayHealth {
    return relayHealth({ port: this.cfg.port + 1, listening: this.#relaySrv !== null, listenError: this.#relayError,
      identity: this.remoteOrigin !== null && this.remoteOwner !== null ? { owner: this.remoteOwner, origin: this.remoteOrigin } : null,
      identityError: this.#identityError, servePort: this.#servePort, serveError: this.#serveError });
  }
  #relay(cl: Socket, target: number): void {
    cl.setTimeout(30000, () => cl.destroy());
    cl.on('error', () => undefined);
    let head = Buffer.alloc(0);
    const onData = (chunk: Buffer): void => {
      head = Buffer.concat([head, chunk]);
      const end = head.indexOf('\r\n\r\n');
      if (end < 0) { if (head.length >= 65536) cl.destroy(); return; }
      cl.off('data', onData); cl.pause();
      const rest = head.subarray(end + 4);
      const lines = head.subarray(0, end).toString('latin1').split('\r\n');
      let out = lines[0] + '\r\n'; let len = 0; let xff = false; let host: string | null = null; let hosts = 0;
      for (const l of lines.slice(1)) {
        if (!l.length) continue;
        const k = l.indexOf(':'); const name = k > 0 ? l.slice(0, k).trim().toLowerCase() : '';
        if (name === 'host') { hosts++; host = l.slice(k + 1).trim(); continue; }
        if (['connection', 'keep-alive', 'proxy-connection'].includes(name)) continue;
        if (name === 'content-length') len = Number(l.slice(k + 1).trim()) || 0;
        if (name === 'x-forwarded-for') xff = true;
        out += l + '\r\n';
      }
      // Refus : fin d'envoi, puis le reste du corps est lu et jeté (fermer avec un corps non lu ferait perdre le 403).
      if (!relayHostOk(host, hosts, this.remoteOrigin)) { cl.resume(); cl.end(RELAY_REFUSED); return; }
      if (!xff) out += 'X-Forwarded-For: relais\r\n';
      out += `Host: localhost:${target}\r\nConnection: close\r\n\r\n`;
      const up = connect(target, '127.0.0.1', () => {
        up.write(Buffer.from(out, 'latin1'));
        let left = len;
        const body = rest.subarray(0, Math.min(rest.length, left)); if (body.length) { up.write(body); left -= body.length; }
        if (left > 0) {
          const onBody = (c: Buffer): void => { const part = c.subarray(0, Math.min(c.length, left)); up.write(part); left -= part.length; if (left <= 0) cl.off('data', onBody); };
          cl.on('data', onBody); cl.resume();
        }
        up.pipe(cl);
      });
      up.on('error', () => cl.destroy());
      up.on('close', () => cl.end());
    };
    cl.on('data', onData);
  }

  // ───────────── façade ─────────────
  async #handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // http.sys n'accepte que le nom sous lequel il écoute (« Invalid Hostname ») : d'où le relais.
    if (!ieq(header(req, 'host'), `localhost:${this.cfg.port}`)) { reply(res, 400, 'text/html; charset=us-ascii', '<h2>Bad Request - Invalid Hostname</h2>'); req.resume(); return; }
    // http.sys refuse lui-même un chemin qui remonte au-dessus de la racine (« .. », « %2e%2e ») : 403 « Forbidden URL ».
    if (aboveRoot(req.url ?? '/')) { req.resume(); reply(res, 403, 'text/html; charset=us-ascii', FORBIDDEN_URL); return; }
    let url: URL;
    try { url = new URL(req.url ?? '/', this.cfg.url); } catch { reply(res, 400, null, ''); return; }
    const path = url.pathname; const method = req.method ?? 'GET'; const origin = header(req, 'origin');
    // REQUÊTE VENUE D'UN AUTRE SITE (le navigateur le dit : Sec-Fetch-Site) : jamais l'API. Ferme entre autres un
    // GET /api/stop déclenché par une image posée sur une page tierce. La page elle-même reste ouvrable par un lien.
    const site = header(req, 'sec-fetch-site')?.trim().toLowerCase();
    if (path.startsWith('/api/') && (site === 'cross-site' || site === 'same-site')) { req.resume(); json(res, 403, { error: T("requête venue d'un autre site", 'request from another site') }); return; }
    const login = header(req, 'tailscale-user-login');
    const remote = login !== undefined || header(req, 'x-forwarded-for') !== undefined || !isLoopback(req.socket.remoteAddress);
    const owner = remote && this.remoteOwner !== null && ieq(login, this.remoteOwner);
    if (path === '/api/whoami') {
      req.resume();
      json(res, 200, { remote, write: (!remote || owner) && this.cfg.allowWrite, login: login ?? '' });
      return;
    }
    // DÉPÔT D'UN TRANSFERT par un collègue (team.ts) : la seule route ouverte à un autre que le propriétaire. Module
    // éteint : elle n'existe pas, et la règle du propriétaire ci-dessous s'applique comme à toute autre route.
    if ((path === TEAM_OFFER || path === TEAM_HISTORY) && this.cfg.modules.team) {
      const who = offerAccess(this.cfg.modules.team, { remote, login, method, origin, peer: header(req, PEER_HEADER) !== undefined, writable: this.cfg.allowWrite });
      if ('status' in who) { req.resume(); json(res, who.status, who.error ? { error: who.error } : '{}'); return; }
      if (path === TEAM_HISTORY) {
        const h = await this.inbox.receiveHistory(who.member, url.searchParams.get('id') ?? '', req, Number(header(req, 'content-length')));
        req.resume();
        if (h.status === 413) { try { res.setHeader('Connection', 'close'); } catch { /* en-têtes déjà partis */ } }
        if (h.status === 200 && !h.body.known) { this.#dirty = true; this.#wake?.(); }
        json(res, h.status, h.body); return;
      }
      if (Number(header(req, 'content-length') ?? 0) > MAX_BODY) { tooBig(req, res); return; }
      const raw = await readBody(req); if (raw === null) { tooBig(req, res); return; }
      const r = this.inbox.receive(who.member, parseBody(raw));
      if (r.status === 200 && !r.body.known) {
        this.#dirty = true; this.#wake?.(); const it = this.inbox.items.at(-1)!;   // l'état servi à la page est recalculé tout de suite
        try { this.watch.notify('team', { sessionId: null, pid: 0 }, T(`${it.from} te transfère un sujet`, `${it.from} hands a subject over to you`), it.title || it.message || ''); } catch { /* notification seulement */ }
      }
      json(res, r.status, r.body); return;
    }
    // À DISTANCE : le propriétaire du poste seulement, en lecture comme en écriture — un autre membre du tailnet ne lit rien.
    if (remote) {
      if (!owner) { req.resume(); json(res, 403, { error: T('accès distant réservé au propriétaire du poste', 'remote access is reserved for the owner of this machine') }); return; }
      const readOk = method === 'GET' && (REMOTE_OK.has(path) || vendorFile(path) !== null || peerRelayed('GET', peerRoute(path)?.op ?? ''));
      const writeOk = method === 'POST' && path.startsWith('/api/') && !REMOTE_NEVER.has(path) && this.remoteOrigin !== null && origin === this.remoteOrigin;
      if (!readOk && !writeOk) { req.resume(); json(res, 403, { error: T('action refusée à distance', 'action refused remotely') }); return; }
    }
    // Corps plafonné (hors pièce jointe, qui a sa propre limite) : longueur annoncée au-delà de 1 Mo ⇒ refus sans lire.
    if (method === 'POST' && path !== '/api/upload' && Number(header(req, 'content-length') ?? 0) > MAX_BODY) { tooBig(req, res); return; }
    const peer = peerRoute(path);
    if (peer) { await this.#peer(req, res, peer, method, origin, remote, url); return; }
    if (path === TEAMS_GRAPH || path === TEAMS_ROOM || path === TEAMS_ATTACHMENT || path === TEAMS_PIECES_READ || path === TEAMS_DIRECT || path === TEAMS_PEOPLE || path === TEAMS_PRESENCE) {   // lectures Teams, fil dédié ou pièces d'un message (demandés par un autre poste, ou par la carte d'un message) : hors de la file, ils attendent Microsoft
      const fromPage = origin !== undefined && (origin === this.cfg.origin || (remote && this.remoteOrigin !== null && origin === this.remoteOrigin));
      if (method !== 'POST' || !fromPage || !this.cfg.allowWrite) { req.resume(); json(res, 403, '{}'); return; }
      const raw = await readBody(req); if (raw === null) { tooBig(req, res); return; }
      const r = path === TEAMS_PRESENCE ? await this.teams.presence(raw) : path === TEAMS_PEOPLE ? await this.teams.people() : path === TEAMS_DIRECT ? await this.teams.direct(raw) : path === TEAMS_ROOM ? await this.teams.room(raw) : path === TEAMS_ATTACHMENT ? await this.teams.attachment(raw) : path === TEAMS_PIECES_READ ? await this.teams.readPieces(raw) : await this.teams.graph(raw); reply(res, r.status, JSON_TYPE, r.body); return;
    }
    if (path === PROMPTS_DRAFT) {   // rédaction d'un prompt rapide (prompts.ts) : hors de la file, elle attend le modèle
      const fromPage = origin !== undefined && (origin === this.cfg.origin || (remote && this.remoteOrigin !== null && origin === this.remoteOrigin));
      if (method !== 'POST' || !fromPage || !this.cfg.allowWrite) { req.resume(); json(res, 403, '{}'); return; }
      const raw = await readBody(req); if (raw === null) { tooBig(req, res); return; }
      const r = await this.prompts.draft(parseBody(raw)); json(res, r.status, r.body); return;
    }
    if (path === TASK_CLASS) {   // classe d'une tâche devinée par le petit modèle (task-class.ts) : hors de la file, elle attend le modèle
      const fromPage = origin !== undefined && (origin === this.cfg.origin || (remote && this.remoteOrigin !== null && origin === this.remoteOrigin));
      if (method !== 'POST' || !fromPage || !this.cfg.allowWrite) { req.resume(); json(res, 403, '{}'); return; }
      const raw = await readBody(req); if (raw === null) { tooBig(req, res); return; }
      const r = await this.taskClass.guess(parseBody(raw)); json(res, r.status, r.body); return;
    }
    if (path === '/api/hook') {
      if (method === 'POST' && origin === undefined) { await this.#hook(req, res); } else { req.resume(); json(res, 403, '{}'); }
      return;
    }
    if (path === '/api/upload') {
      const fromPage = origin !== undefined && (origin === this.cfg.origin || (remote && this.remoteOrigin !== null && origin === this.remoteOrigin));
      if (method === 'POST' && fromPage) {
        if (!this.cfg.allowWrite) { req.resume(); json(res, 403, { error: T('serveur à côté en lecture seule (--allow-write pour écrire)', 'read-only side server (--allow-write to write)') }); return; }
        const r = await upload(req, this.uploadDir); json(res, r.status, r.body);
      } else { req.resume(); json(res, 403, '{}'); }
      return;
    }
    if (CONFIG_ROUTES.has(path)) { await this.#config(req, res, path, method, origin, remote); return; }
    if (method === 'GET' && (origin === undefined || origin === this.cfg.origin)) {
      const vend = vendorFile(path);
      if (vend) {
        let b: Buffer;
        try { b = readFileSync(join(this.cfg.pageDir, vend[0])); } catch { reply(res, 404, 'text/plain; charset=utf-8', ''); return; }
        reply(res, 200, vend[1], b); return;
      }
      // Un fichier de la page (PAGE) : le script d'un module éteint est remplacé par son remplaçant vide.
      if (Object.hasOwn(PAGE, path)) {
        const f = PAGE[path]!, file = pageFile(path, { ...this.cfg.modules, peers: this.peers.enabled });
        let b: Buffer;
        try { b = readFileSync(join(this.cfg.pageDir, file)); } catch (e) { reply(res, 500, 'text/plain; charset=utf-8', `${file} illisible : ${(e as Error).message}`); return; }
        reply(res, 200, f[1], b); return;
      }
      switch (path) {
        // Schéma du fichier de configuration, pour l'éditeur du poste (`"$schema": "http://localhost:8765/config.schema.json"`).
        case '/config.schema.json': {
          let b: Buffer;
          try { b = readFileSync(new URL('./config.schema.json', import.meta.url)); } catch (e) { reply(res, 500, 'text/plain; charset=utf-8', `config.schema.json illisible : ${(e as Error).message}`); return; }
          reply(res, 200, 'application/schema+json; charset=utf-8', b); return;
        }
        case '/api/ping': {
          const age = Math.floor((nowMs() - this.#beat) / 1000);
          if (age > STALE_AFTER_SECONDS) json(res, 503, { ok: false, stale: age, step: this.#loopWatch.current }); else json(res, 200, { ok: true });
          return;
        }
        case '/api/state': {
          if (header(req, PEER_HEADER) === undefined) this.peers.touch(nowMs());
          // Un geste vient d'être fait : l'état gardé date d'AVANT lui, et la page qui le relit aussitôt verrait son
          // geste défait (favori, session masquée, case cochée) jusqu'à l'état suivant. On attend l'état recalculé,
          // 2 s au plus — au-delà, mieux vaut l'ancien que pas de réponse.
          const limit = nowMs() + 2000;
          const b = await this.#wait(() => (this.#stateOld && nowMs() < limit ? null : this.#state), 20);
          if (b) { reply(res, 200, JSON_TYPE, b); return; }
          break;
        }
        // Comme l'état : après un geste (une fermeture), la liste gardée date d'avant lui. La session venait de quitter
        // les ouvertes et n'était pas encore parmi les fermées : elle disparaissait de la page, sélection comprise.
        case '/api/closed': { const limit = nowMs() + 3000; const b = await this.#wait(() => (this.#closedOld && nowMs() < limit ? null : this.#closed), 30); if (b) { reply(res, 200, JSON_TYPE, b); return; } break; }
        case '/api/transcript': this.#transcript(url, res); return;
        case '/api/prompt-history': this.#promptHistory(url, res); return;
        case '/api/mention-files': await this.#mentionFiles(url, res); return;
        case '/api/indicators': await this.#indicators(url, res); return;
        // Recherche plein texte : lectures asynchrones (search.ts), hors de la file — une recherche sur un disque lent
        // ne retient ni les actions ni la boucle d'état.
        case '/api/find': {
          const qq = url.searchParams.get('q') ?? '';
          const q = qq.slice(0, Math.min(200, qq.length)), remote = this.cfg.modules.search;
          try { json(res, 200, remote ? await this.remoteSearch.find(q, remote) : await this.search.find(q)); } catch (e) { json(res, 500, { error: (e as Error).message }); }
          return;
        }
        // Toutes les sessions en tableau (session-table.ts) : une recherche Typesense, hors de la file comme `/api/find`.
        // Sans le module ou sans Typesense, la réponse le dit et la page dresse le tableau avec ce qu'elle connaît.
        case '/api/sessions-table': {
          try { json(res, 200, await sessionTable(this.remoteSearch, this.cfg.modules.search, tableQuery(url.searchParams), this.d.recent)); } catch (e) { json(res, 500, { error: (e as Error).message }); }
          return;
        }
        case '/api/image': {
          // Aperçu d'une image citée par chemin dans la conversation (voir image.ts). Cache court : la conversation
          // est redessinée à chaque lecture, la vignette ne doit pas être relue sur le disque à chaque fois.
          const r = readImage(url.searchParams.get('path'));
          try {
            res.statusCode = r.status; res.setHeader('Content-Type', r.type); res.setHeader('X-Content-Type-Options', 'nosniff');
            res.setHeader('Cache-Control', r.status === 200 ? 'private, max-age=300' : 'no-store');
            res.end(r.body);
          } catch { try { res.end(); } catch { /* fermé */ } }
          return;
        }
        // Notes de version de Claude Code, lues sur le poste (claude-changelog.ts) : lecture asynchrone, hors de la file.
        case '/api/claude-changelog': {
          const v = await this.changelog.view(url.searchParams.get('from'), url.searchParams.get('to'), Number(url.searchParams.get('n')) || undefined);
          json(res, 200, v ?? { at: 0, from: null, to: null, versions: [], more: 0, missing: true });
          return;
        }
        // Mémoires du poste (memories.ts) : la liste, puis le texte d'un fichier. Lectures asynchrones, hors de la file.
        case '/api/memories': json(res, 200, await this.memories.view()); return;
        case '/api/memory-file': {
          const f = await this.memories.file(url.searchParams.get('project'), url.searchParams.get('file'));
          json(res, f ? 200 : 404, f ?? { error: T('fichier de mémoire introuvable', 'memory file not found') });
          return;
        }
        case '/api/files': await this.#files(url, res); return;
        case '/api/file': await this.#file(url, res); return;
        case '/api/explain': {                           // « pourquoi ce statut ? » de la session du détail (explain.ts) : rien n'est relu à l'écran
          const pid = tryParseUInt(url.searchParams.get('pid'));
          const ex = pid === null ? null : this.d.explain(pid);
          if (ex) json(res, 200, ex); else json(res, 400, '{}');
          return;
        }
        case '/api/review': case '/api/review/file': await this.#review(url, res, path === '/api/review/file'); return;
        case '/api/review/places': await this.#places(url, res); return;
        case '/api/pr-feedback': await this.#prFeedback(url, res); return;
        case '/api/followup': await this.#followup(url, res); return;
        // Lectures du lanceur par une commande externe (ticket, cartes, diff de livraison : 20 à 60 s au plus) : hors de
        // la file — un ticket lent à lire ne retient ni les actions ni la boucle d'état. Module éteint : la file répond
        // 404, comme pour toute route d'un module absent.
        case '/api/launcher/hd': case '/api/launcher/cards': case '/api/launcher/delivery-diff': {
          if (!this.launcher.enabled && LAUNCHER_ROUTES.has(path)) break;
          const hd = url.searchParams.get('hd') ?? '';
          try {
            json(res, 200, path === '/api/launcher/hd' ? await lookupHd(hd, process.env, this.cfg.modules.tickets)
              : path === '/api/launcher/cards' ? await lookupCards(hd, process.env, this.cfg.modules.launcher)
                : await lookupDeliveryDiff(hd, process.env, this.cfg.modules.launcher));
          } catch (e) { json(res, 500, { error: (e as Error).message }); }
          return;
        }
        case '/api/screen': {
          const pid = tryParseUInt(url.searchParams.get('pid'));
          if (pid === null || !exists(join(this.d.sessionsDir, `${pid}.json`))) { json(res, 400, '{}'); return; }
          let t: string | null = null; let sg: string | null = null;
          try { t = await this.d.driver.call('read', { pid }); } catch { /* illisible */ }
          if (t !== null) { try { sg = await this.d.driver.call('suggestion', { pid }); } catch { /* idem */ } }
          json(res, 200, { text: t, suggestion: sg, draft: promptDraft(t, sg), ...this.#questions(pid) });
          return;
        }
      }
    }
    this.#queue.push({ req, res, path, query: url.searchParams });
    this.#wake?.();
  }

  /** Édition de config.json depuis la page (config-edit.ts). À distance : le propriétaire du poste seulement, la règle
   *  des routes distantes l'a déjà vérifié (lecture par REMOTE_OK, écriture depuis la page servie par le relais). Les
   *  réglages qui font exécuter un programme ou élargissent l'accès restent hors d'atteinte (PROTECTED) ; les dossiers
   *  de « Nouvelle session » ont leur geste à part, un dossier existant à la fois (/api/config/folders), et les canaux
   *  Teams suivis le leur, un canal à la fois (/api/config/channels : la liste lue, `set`, `remove`, et `refresh` qui
   *  demande au veilleur de relire les équipes et les canaux de l'utilisateur). */
  async #config(req: IncomingMessage, res: ServerResponse, path: string, method: string, origin: string | undefined, remote: boolean): Promise<void> {
    const file = this.cfg.configFile, env = { home: this.cfg.home, localAppData: this.cfg.localAppData, temp: this.cfg.temp };
    const fromPage = origin === this.cfg.origin || (remote && this.remoteOrigin !== null && origin === this.remoteOrigin);
    if (path === '/api/config' && method === 'GET' && (origin === undefined || fromPage)) {
      req.resume(); const o = openConfig(file);
      json(res, 200, { ...o, file, protected: PROTECTED, writable: this.cfg.allowWrite, folders: folderEntries(o.exists ? o.text : null, env) }); return;
    }
    // Réglages de Claude Code (claude-settings.ts) : liste fermée de valeurs simples du settings.json de l'utilisateur.
    if (path === '/api/config/claude') {
      req.resume();
      if (method === 'GET' && (origin === undefined || fromPage)) json(res, 200, readClaudeSettings(join(this.cfg.claude, 'settings.json'))); else json(res, 403, '{}');
      return;
    }
    // Écran « Canaux suivis » : les canaux du réglage, et la liste des équipes telle que le veilleur l'a écrite.
    const channelChoice = (): Record<string, unknown> => {
      let text: string | null = null; try { text = readFileSync(file, 'utf8'); } catch { /* absent */ }
      let catalog: unknown = null; try { catalog = JSON.parse(readFileSync(join(this.d.sf('teams-waits'), '_channel-list.json'), 'utf8')); } catch { /* jamais lue */ }
      return { ...channelEntries(text), max: MAX_CHANNELS, catalog, writable: this.cfg.allowWrite };
    };
    if (path === '/api/config/channels' && method === 'GET') {
      req.resume();
      if (!(origin === undefined || fromPage)) json(res, 403, '{}'); else if (!this.cfg.modules.teams) json(res, 404, '{}'); else json(res, 200, channelChoice());
      return;
    }
    if (path === '/api/config' || method !== 'POST' || !fromPage) { req.resume(); json(res, 403, '{}'); return; }
    if (!this.cfg.allowWrite) { req.resume(); json(res, 403, { error: T('serveur à côté en lecture seule (--allow-write pour écrire)', 'read-only side server (--allow-write to write)') }); return; }
    const raw = await readBody(req); if (raw === null) { tooBig(req, res); return; }
    let j: unknown; try { j = JSON.parse(raw); } catch { json(res, 400, { error: T('corps illisible', 'unreadable body') }); return; }
    if (path === '/api/config/claude/set') {
      let r: ReturnType<typeof setClaudeSetting>;
      try { r = setClaudeSetting(join(this.cfg.claude, 'settings.json'), (j as { id?: unknown })?.id, (j as { value?: unknown })?.value ?? null); } catch (e) { json(res, 500, { error: T(`enregistrement en échec : ${(e as Error).message}`, `save failed: ${(e as Error).message}`) }); return; }
      if (r.saved) process.stdout.write(`settings.json de Claude Code : ${String((j as { id?: unknown }).id)} (page)\n`);
      json(res, 200, r); return;
    }
    if (path === '/api/config/folders') {
      const op = (j as { op?: unknown })?.op, value = (j as { path?: unknown })?.path;
      if ((op !== 'add' && op !== 'remove') || typeof value !== 'string') { json(res, 400, { error: T('op (add ou remove) et path attendus', 'op (add or remove) and path expected') }); return; }
      let r: ReturnType<typeof editFolders>;
      try { r = editFolders(file, op, value, env); } catch (e) { json(res, 500, { error: T(`enregistrement en échec : ${(e as Error).message}`, `save failed: ${(e as Error).message}`) }); return; }
      if (!r.saved) { json(res, 200, r); return; }
      const line = reloadConfig(this.cfg); process.stdout.write(`${line} (page, dossiers)\n`);
      json(res, 200, { ...r, line, ...openConfig(file) }); return;
    }
    if (path === '/api/config/channels') {
      if (!this.cfg.modules.teams) { json(res, 404, '{}'); return; }
      const b = (j ?? {}) as { op?: unknown; team?: unknown; channel?: unknown; level?: unknown };
      if (b.op === 'refresh') { this.teams.listChannels(); json(res, 200, { error: null, ...channelChoice() }); return; }
      if (b.op !== 'set' && b.op !== 'remove') { json(res, 400, { error: T('op (set, remove ou refresh) attendu', 'op (set, remove or refresh) expected') }); return; }
      let r: ReturnType<typeof editChannelList>;
      try { r = editChannelList(file, b.op, b); } catch (e) { json(res, 500, { error: T(`enregistrement en échec : ${(e as Error).message}`, `save failed: ${(e as Error).message}`) }); return; }
      if (!r.saved) { json(res, 200, r); return; }
      const line = reloadConfig(this.cfg); process.stdout.write(`${line} (page, canaux)\n`);
      json(res, 200, { ...channelChoice(), ...r, line }); return;
    }
    const text = (j as { text?: unknown })?.text, base = (j as { base?: unknown })?.base;
    if (typeof text !== 'string' || (path === '/api/config/save' && typeof base !== 'string')) { json(res, 400, { error: T('text (et base) attendus', 'text (and base) expected') }); return; }
    if (path === '/api/config/check') { let cur: string | null = null; try { cur = readFileSync(file, 'utf8'); } catch { /* absent */ } json(res, 200, checkConfig(cur, text)); return; }
    let r: ReturnType<typeof saveConfig>;
    try { r = saveConfig(file, base as string, text); } catch (e) { json(res, 500, { error: T(`enregistrement en échec : ${(e as Error).message}`, `save failed: ${(e as Error).message}`) }); return; }
    if (!r.saved) { json(res, r.conflict ? 409 : 200, r); return; }
    const line = reloadConfig(this.cfg); process.stdout.write(`${line} (page)\n`);
    json(res, 200, { ...r, line, restart: this.cfg.configRestart, ...openConfig(file) });
  }

  /** `/api/peer/<poste>/<route>` : relais vers un autre poste du propriétaire (peers.ts). Ce que dit `peerRelayed` ;
   *  jamais pour une demande venue elle-même d'un serveur ; écriture aux mêmes conditions qu'une action d'ici. Traité
   *  hors de la boucle : un poste lent ne retarde ni l'état ni les actions locales. */
  async #peer(req: IncomingMessage, res: ServerResponse, peer: { name: string; op: string }, method: string, origin: string | undefined, remote: boolean, url: URL): Promise<void> {
    // `attach` n'est pas relayée : ce poste recopie chez le pair des pièces jointes déposées ici (peers.ts, attachToPeer).
    const attach = method === 'POST' && peer.op === PEER_ATTACH;
    const get = peerRelayed('GET', peer.op) && method === 'GET', post = attach || peerRelayed(method, peer.op) && method === 'POST';
    if (header(req, PEER_HEADER) !== undefined) { req.resume(); json(res, 403, { error: T('un relais ne se relaie pas', 'a relayed request is not relayed again') }); return; }
    if (!this.peers.has(peer.name) || (!get && !post)) { req.resume(); json(res, 404, '{}'); return; }
    const fromPage = get ? origin === undefined || origin === this.cfg.origin
      : origin === this.cfg.origin || (remote && this.remoteOrigin !== null && origin === this.remoteOrigin);
    if (!fromPage) { req.resume(); reply(res, 403, null, ''); return; }
    if (post && !this.cfg.allowWrite) { req.resume(); json(res, 403, { error: T('serveur à côté en lecture seule (--allow-write pour écrire)', 'read-only side server (--allow-write to write)') }); return; }
    const raw = post ? await readBody(req) : '';
    if (raw === null) { tooBig(req, res); return; }
    req.resume();
    if (attach) { const j = parseBody(raw) as { paths?: unknown } | null; const a = await attachToPeer(this.peers, peer.name, j && typeof j === 'object' ? j.paths : null, this.uploadDir); json(res, a.status, a.body); return; }
    // Ce poste relaie ce que SA page a demandé : le pair le saura (reboot-planned.ts, envois tapés à la main).
    const hand = post && byHandOf({ site: header(req, 'sec-fetch-site') });
    const r = await this.peers.forward(peer.name, peer.op, post ? 'POST' : 'GET', url.searchParams.toString(), raw, header(req, 'x-sd-lang'), hand);
    if (peer.op === 'image' || peer.op === 'headless/file') res.setHeader('X-Content-Type-Options', 'nosniff');   // comme servi d'ici
    if (peer.op === 'file') {   // mêmes garde-fous que servi d'ici : jamais exécuté sur cette origine
      const name = (url.searchParams.get('name') ?? '').split(/[\\/]/).pop() ?? '';
      for (const [k, v] of Object.entries(fileHeaders(r.type, r.status === 200 ? name : '', url.searchParams.get('dl') === '1'))) if (k !== 'Content-Type') res.setHeader(k, v);
    }
    reply(res, r.status, r.type, r.body);
  }
  /** Ce que le serveur ajoute à l'état calculé : son démarrage, la page servie, sa version, le relais, et les autres postes. */
  #stateJson(st: object, now: number): string {
    // Navigateur auquel Claude Code de ce poste est apparié (browser.ts) : les autres postes le lisent pour dire où est un navigateur.
    const paired = pairedOf(this.d.claudeJson.read(60_000));
    // Version du lanceur de ce poste (launcher-versions.ts) : sa case de la ligne de signaux.
    const launcherVersion = this.launcher.enabled ? this.launcher.version.view() : null;
    // Points encore à traiter de sessions fermées depuis (points.ts) : l'écran « Points à traiter » les montre aussi.
    const pointsClosed = this.d.points.others(new Set(((st as { sessions?: { sessionId: string }[] }).sessions ?? []).map((s) => s.sessionId)), (id) => this.d.metaCache.get(id)?.title ?? null);
    const callWaits = this.teams.callWaits();
    return JSON.stringify({ ...st, ...(pointsClosed.length ? { pointsClosed } : {}), closing: this.actions.closeJob, ...(this.actions.closesView(now).length ? { closes: this.actions.closeJobs } : {}), ...(this.actions.relaunchJob ? { relaunching: this.actions.relaunchJob } : {}), ...(this.actions.relaunchesView(now).length ? { relaunches: this.actions.relaunchJobs } : {}), autoClose: this.watch.closeView, relaunchLater: this.later.view(), snoozed: this.snoozes.view(), autoLaunch: this.watch.autoLaunchNow((st as { sessions?: Session[] }).sessions ?? []), ...(this.rebootPlan.active ? { rebootPlanned: this.rebootPlan.view((st as { sessions?: Session[] }).sessions ?? []) } : {}), handoffs: this.handoffs.view(), server:{ boot: BOOT, page: this.#pageVersion(), ...VERSION(), relay: this.cfg.primary ? this.relayHealth() : null },
      ...(paired ? { pairedBrowser: paired } : {}), ...(launcherVersion ? { launcherVersion } : {}), ...(this.cfg.modules.launcherHost ? { launcherHost: this.cfg.modules.launcherHost } : {}),
      // Sonde d'usage présente : la page offre « Remesurer » (/api/quota-refresh) et dit qu'une mesure tourne.
      ...(this.usageProbe ? { quotaProbe: { running: this.usageProbe.running, halted: this.usageProbe.halted } } : {}),
      ...(this.peers.enabled ? { peers: this.peers.view(now) } : {}), ...(this.cfg.modules.team ? { team: { members: membersView(this.cfg.modules.team), receive: this.cfg.modules.team.receive, inbox: this.inbox.view(), out: this.transfers.view() } } : {}), ...(this.vitals?.view() ? { vitals: this.vitals.view() } : {}), ...(this.claudeCode?.view() ? { claudeCode: this.claudeCode.view() } : {}), ...(this.workflows ? { workflows: this.workflows.view((repo) => this.worktrees.mainOf(repo)) } : {}), ...(this.environments ? { environments: this.environments.view() } : {}), ...(callWaits ? { callWaits } : {}), ...(this.cfg.modules.presence ? { presence: { people: this.cfg.modules.presence.people, every: this.cfg.modules.presence.everySeconds } } : {}), ...(this.cfg.modules.datadog ? { datadog: this.datadog.view(this.cfg.modules.datadog, this.cfg.primary && !this.cfg.noBackground) } : {}), ...(this.connections && this.cfg.modules.connections.length ? { connections: this.connections.view(this.cfg.modules.connections) } : {}) });
  }

  /** Empreinte des fichiers de la page (date + taille) : la page ouverte la compare à la sienne et se recharge, après
   *  un redémarrage, quand ce qu'elle exécute n'est plus ce que le serveur sert. */
  #pageVersion(): string {
    return [...Object.values(PAGE).map(([f]) => f), ...PAGE_MODULES.map((m) => m.off)].map((f) => { try { const st = statSync(join(this.cfg.pageDir, f)); return `${Math.round(st.mtimeMs)}.${st.size}`; } catch { return '-'; } }).join('/');
  }

  async #wait(get: () => Buffer | null, seconds: number): Promise<Buffer | null> {
    const until = nowMs() + seconds * 1000; let v: Buffer | null;
    while ((v = get()) === null && nowMs() < until) await sleep(100);
    return v;
  }

  /** Questions qu'un « Chat about this » a fermées dans le terminal de cette session, et question encore sans réponse
   *  dont le dialogue y est ouvert (voir parked.ts). */
  #questions(pid: number): Questions {
    try {
      const id = psString((readJson(join(this.d.sessionsDir, `${pid}.json`)) as { sessionId?: unknown } | undefined)?.sessionId).trim().toLowerCase();
      if (!GUID.test(id)) return { parked: null, asked: null };
      const f = this.d.metaCache.get(id)?.path ?? this.d.findTranscript(id);
      if (!f) return { parked: null, asked: null };
      const q = transcriptQuestions(f);
      return q.asked ? { ...q, asked: withContinue(q.asked, readQuestionTimeout(join(this.cfg.claude, 'settings.json'))) } : q;
    } catch { return { parked: null, asked: null }; }
  }

  #transcript(url: URL, res: ServerResponse): void {
    const id = (url.searchParams.get('id') ?? '').trim().toLowerCase();
    if (!GUID.test(id)) { json(res, 400, { error: T('identifiant de session invalide', 'invalid session id') }); return; }
    const f = this.d.metaCache.get(id)?.path ?? this.d.findTranscript(id);
    if (!f || !exists(f)) { json(res, 404, { error: T('transcript introuvable', 'transcript not found') }); return; }
    const agent = url.searchParams.get('agent');
    // `sugs` : les propositions gardées de la session, par tour (kept-suggestion.ts), à placer sous leur réponse.
    if (agent === null) { json(res, 200, Object.assign(readTranscript(f, url.searchParams.get('before'), url.searchParams.get('after')), { sugs: this.d.sugHistory.of(id, nowMs()) })); return; }
    // Un sous-agent de cette session (lecteur de sous-agent) : son fichier, à côté de celui de la session.
    const flat = subagentFile(f, agent.trim());
    if (!flat) { json(res, 400, { error: T('identifiant de sous-agent invalide', 'invalid subagent id') }); return; }
    // Lancé par un workflow de la session : son fichier est dans le dossier de l'exécution.
    const sf = exists(flat) ? flat : flowAgentFile(f, agent.trim()) ?? flat;
    if (!exists(sf)) { json(res, 404, { error: T('transcript du sous-agent introuvable', 'subagent transcript not found') }); return; }
    json(res, 200, Object.assign(readTranscript(sf, url.searchParams.get('before'), url.searchParams.get('after'), true), { agent: subagentMeta(sf) }));
  }

  /** `/api/prompt-history?id=…&cwd=…` : les prompts que ↑ rappelle dans la zone de réponse de la session (recall.ts),
   *  lus dans ce que la boucle tient déjà de `history.jsonl` — rien n'est lu sur le disque ici. */
  #promptHistory(url: URL, res: ServerResponse): void {
    const id = (url.searchParams.get('id') ?? '').trim().toLowerCase();
    if (!GUID.test(id)) { json(res, 400, { error: T('identifiant de session invalide', 'invalid session id') }); return; }
    json(res, 200, { prompts: this.d.recallPrompts(id, (url.searchParams.get('cwd') ?? '').slice(0, 1000)) });
  }

  /** `/api/indicators?id=…` : temps de travail et sous-agents de la session (indicators.ts), lus hors de la boucle ;
   *  ses serveurs MCP (mcp.ts), tels que la boucle les tient pour une session ouverte (null pour une fermée). */
  #indicatorReader = new IndicatorReader(() => this.cfg.ui.models);
  #citedKnown = new Map<string, { path: string | null; at: number }>();
  async #indicators(url: URL, res: ServerResponse): Promise<void> {
    const id = (url.searchParams.get('id') ?? '').trim().toLowerCase();
    if (!GUID.test(id)) { json(res, 400, { error: T('identifiant de session invalide', 'invalid session id') }); return; }
    const f = this.d.metaCache.get(id)?.path ?? this.d.findTranscript(id);
    if (!f || !exists(f)) { json(res, 404, { error: T('transcript introuvable', 'transcript not found') }); return; }
    try {
      const ind = await this.#indicatorReader.read(id, f), roots = await this.#fileRoots(new URLSearchParams({ id }));
      // Fichiers cités : seulement ceux qui existent dans les dossiers de la session ; réponse gardée une minute par nom.
      const now = nowMs(), known = this.#citedKnown;
      const find = (name: string): string | null => {
        const k = `${id}|${name}`, c = known.get(k);
        if (c && now - c.at < 60_000) return c.path;
        const path = roots ? resolveFile(name, roots) : null;
        known.delete(k); known.set(k, { path, at: now });
        if (known.size > 5000) known.delete(known.keys().next().value!);
        return path;
      };
      json(res, 200, { ...ind, cited: resolveCited(ind.cited, ind.files, find), mcp: this.d.mcpView(id, f) });
    }
    catch (e) { json(res, 500, { error: T(`indicateurs illisibles : ${(e as Error).message}`, `indicators unreadable: ${(e as Error).message}`) }); }
  }

  /** Relecture du diff (review.ts) : `dir` est la racine d'un worktree relevé ou du dépôt d'une session connue —
   *  jamais un dossier quelconque du poste. Lecture seule, hors de la file des actions (git peut prendre du temps). */
  async #review(url: URL, res: ServerResponse, one: boolean): Promise<void> {
    const q = url.searchParams, raw = q.get('dir') ?? '', scope = q.get('scope') ?? 'branch';
    if (!isScope(scope)) { json(res, 400, { error: T('périmètre inconnu', 'unknown scope') }); return; }
    const dir = this.#reviewDir(raw);
    if (!dir) { json(res, 404, { error: T('dossier inconnu : ni un worktree relevé, ni le dépôt d’une session', 'unknown folder: neither a worktree read by the server nor a session’s repository') }); return; }
    // Périmètre « commits » : la plage (c1, c2) ; « dernier tour » : la session (id) dont on lit le transcript.
    const opt: ReviewOpt = {};
    // `pr` : une pull request sans worktree, lue dans les objets git — `dir` est alors le dossier principal de son
    // dépôt, et ses commits sont ceux que le relevé des PR connaît (worktrees.ts), jamais ceux de l'appelant.
    const prRaw = q.get('pr');
    if (prRaw !== null) {
      const n = /^[1-9]\d{0,8}$/.test(prRaw) ? Number(prRaw) : 0, pr = n ? this.worktrees.prOf(dir, n) : null;
      if (!pr) { json(res, 404, { error: T('pull request inconnue de ce dépôt', 'pull request unknown in this repository') }); return; }
      if (scope !== 'branch' && scope !== 'commits') { json(res, 400, { error: T('pull request sans worktree : seuls « Branche » et « Commits » se relisent', 'pull request with no worktree: only "Branch" and "Commits" can be reviewed') }); return; }
      opt.head = pr.head; opt.baseOid = pr.baseOid; opt.branch = pr.branch;
    }
    if (scope === 'commits') { for (const k of ['c1', 'c2'] as const) { const v = q.get(k); if (v !== null && v !== '' && !isSha(v)) { json(res, 400, { error: T('commit invalide', 'invalid commit') }); return; } opt[k] = v || null; } }
    if (scope === 'last-turn') {
      const id = (q.get('id') ?? '').trim().toLowerCase();
      if (!GUID.test(id)) { json(res, 400, { error: T('identifiant de session invalide', 'invalid session id') }); return; }
      opt.transcript = this.d.metaCache.get(id)?.path ?? this.d.findTranscript(id);
      opt.locate = (abs) => ownerRoot(abs, (p) => this.worktrees.containing(p));
      if (!opt.transcript || !exists(opt.transcript)) { json(res, 404, { error: T('transcript introuvable', 'transcript not found') }); return; }
    }
    try {
      if (!one) { json(res, 200, await this.review.list(dir, scope, opt)); return; }
      const file = q.get('file') ?? '';
      if (!relPathOk(file)) { json(res, 400, { error: T('fichier invalide', 'invalid file') }); return; }
      json(res, 200, await this.review.file(dir, scope, file, opt));
    } catch (e) { json(res, 500, { error: T(`relecture en échec : ${(e as Error).message}`, `review failed: ${(e as Error).message}`) }); }
  }

  /** Dossier qu'on accepte de relire : la racine d'un worktree relevé, ou le dépôt d'une session connue ; null sinon. */
  #reviewDir(raw: string): string | null {
    if (!fileNameOk(raw) || !isAbsolute(raw)) return null;
    const known = this.worktrees.known(raw);
    if (known) return known;
    const k = pathKey(raw);
    for (const g of Object.values(this.d.gitState)) if (g?.top && pathKey(g.top) === k) return g.top;
    return null;
  }

  /** `/api/review/places?id=…&dir=…` : les lieux où la session `id` a travaillé (review-places.ts) — worktrees relevés
   *  où elle a écrit, worktree de sa pull request, et son dossier git (`dir`, facultatif, accepté comme pour
   *  /api/review). Lecture seule, hors de la file des actions ; ne rend que des racines que /api/review accepte. */
  async #places(url: URL, res: ServerResponse): Promise<void> {
    const id = (url.searchParams.get('id') ?? '').trim().toLowerCase();
    if (!GUID.test(id)) { json(res, 400, { error: T('identifiant de session invalide', 'invalid session id') }); return; }
    const meta = this.d.metaCache.get(id), f = meta?.path ?? this.d.findTranscript(id);
    if (!f || !exists(f)) { json(res, 404, { error: T('transcript introuvable', 'transcript not found') }); return; }
    try {
      const files = await this.#indicatorReader.written(id, f), home = this.#reviewDir(url.searchParams.get('dir') ?? '');
      const locate = (abs: string): string | null => ownerRoot(abs, (p) => this.worktrees.containing(p));
      const read = (): ReturnType<typeof sessionPlaces> => sessionPlaces({ files, locate, home, prDir: meta?.prUrl ? this.worktrees.ofPr(meta.prUrl) : null, pr: meta?.pr ?? null, prGone: meta?.prUrl ? this.worktrees.prGone(meta.prUrl) : null, branchOf: (d) => this.worktrees.branchOf(d) });
      let r = read();
      // Un fichier sans worktree connu : peut-être un worktree créé depuis le dernier relevé — on relit les listes, une fois.
      if (r.outside) { await this.worktrees.freshen(); r = read(); }
      json(res, 200, r);
    } catch (e) { json(res, 500, { error: T(`lieux illisibles : ${(e as Error).message}`, `places unreadable: ${(e as Error).message}`) }); }
  }

  /** `/api/mention-files?id=…&q=…` : les fichiers du dossier de la session `id` à proposer après « @ » dans la zone
   *  de réponse (mention.ts). Lecture seule, hors de la file des actions : un `git ls-files` au plus toutes les 30 s
   *  par dossier. Le dossier est celui que le serveur tient pour la session, jamais un chemin donné par la page. */
  #mentions = new MentionIndex();
  async #mentionFiles(url: URL, res: ServerResponse): Promise<void> {
    const id = (url.searchParams.get('id') ?? '').trim().toLowerCase();
    if (!GUID.test(id)) { json(res, 400, { error: T('identifiant de session invalide', 'invalid session id') }); return; }
    const root = this.d.metaCache.get(id)?.cwd ?? null;
    if (!root || !exists(root)) { json(res, 200, { items: [], more: false, cut: false }); return; }
    const l = await this.#mentions.list(root);
    json(res, 200, { ...mentionRank(l.paths, (url.searchParams.get('q') ?? '').slice(0, 300)), cut: l.cut });
  }

  /** `/api/pr-feedback?id=…` : les checks en échec et les fils de revue non résolus de la pull request de la session
   *  `id` (pr-feedback.ts). Lecture seule, hors de la file des actions : quelques appels `gh`, plusieurs secondes.
   *  L'adresse lue est celle que le serveur tient pour la session, jamais une adresse donnée par la page. */
  async #prFeedback(url: URL, res: ServerResponse): Promise<void> {
    const id = (url.searchParams.get('id') ?? '').trim().toLowerCase();
    if (!GUID.test(id)) { json(res, 400, { error: T('identifiant de session invalide', 'invalid session id') }); return; }
    const pr = this.d.metaCache.get(id)?.prUrl ?? null;
    if (!pr) { json(res, 404, { error: T('cette session n’a pas de pull request', 'this session has no pull request') }); return; }
    try {
      const fb = await readPrFeedback(pr);
      if (fb) json(res, 200, fb); else json(res, 400, { error: T('seules les pull requests GitHub sont lues', 'only GitHub pull requests are read') });
    } catch (e) { json(res, 500, { error: T(`retours illisibles : ${(e as Error).message}`, `feedback unreadable: ${(e as Error).message}`) }); }
  }

  /** `/api/followup?id=…` : le document de suivi de la session ouverte `id` (followup.ts), que le veilleur du module
   *  `notion` recopie dans sa page. Lecture seule, hors de la file des actions : elle lit les questionnaires du plan
   *  sur le disque. Composé depuis le dernier état publié — rien n'est recalculé ici — ; module éteint : 404. */
  async #followup(url: URL, res: ServerResponse): Promise<void> {
    if (!this.cfg.modules.notion) { json(res, 404, '{}'); return; }
    const id = (url.searchParams.get('id') ?? '').trim().toLowerCase();
    if (!GUID.test(id)) { json(res, 400, { error: T('identifiant de session invalide', 'invalid session id') }); return; }
    type Published = { sessions?: FollowupSession[]; teams?: { validations?: Record<string, { items?: FollowupQuestion[] }> } | null };
    let st = null as Published | null;
    try { st = this.#state ? JSON.parse(this.#state.toString('utf8')) as Published : null; } catch { st = null; }
    const s = st?.sessions?.find((x) => x.sessionId === id);
    if (!s) { json(res, 404, { error: T('cette session n’est pas ouverte', 'this session is not open') }); return; }
    try {
      json(res, 200, followupDoc(s, st?.teams?.validations?.[id]?.items ?? [], s.aidlc ? await readQuestionnaires(s.aidlc) : []));
    } catch (e) { json(res, 500, { error: T(`suivi illisible : ${(e as Error).message}`, `follow-up unreadable: ${(e as Error).message}`) }); }
  }

  /** Dossiers où chercher un fichier cité par la session `id` (files.ts) ; null si l'identifiant est invalide. */
  async #fileRoots(q: URLSearchParams): Promise<FileRoots | null> {
    const id = (q.get('id') ?? '').trim().toLowerCase();
    if (!GUID.test(id)) return null;
    // Session inconnue du cache : lue seulement si son transcript existe (un identifiant inventé n'entre pas au cache).
    const tempDir = process.env.TEMP || tmpdir(), m = this.d.metaCache.has(id) || this.d.findTranscript(id) ? this.d.meta(id) : null;
    // Captures et pièces des messages Teams ou email remis à la session (commande `attachment` du veilleur).
    // Dossier absent : resolveFile l'écarte.
    const dirs = [m?.wt, m?.cwd, join(tmpdir(), 'sessions-desk-pieces', id)].filter((d): d is string => !!d);
    // Un chemin absolu demandé n'est servi hors de ces dossiers que si la session l'a écrit ou cité : son transcript
    // est lu d'abord (seule sa suite, s'il l'a déjà été), sans attendre que la page ait demandé ses indicateurs.
    const abs = [q.get('name'), ...(q.get('names') ?? '').split('\n')].some((n) => !!n && (isAbsolute(n) || /^[A-Za-z]:[\\/]/.test(n)));
    const f = abs ? this.d.metaCache.get(id)?.path ?? this.d.findTranscript(id) : null;
    const known = f && exists(f) ? await this.#indicatorReader.knownNow(id, f) : this.#indicatorReader.known(id);
    return { dirs: [...new Set([...dirs, ...await scratchpads(tempDir, id, parseHints(q.get('hints')))])], tempDir, claudeDir: this.cfg.claude, known };
  }
  /** `/api/files?id=…&names=a%0Ab&hints=6d193f22` : ceux des noms (un par ligne) qui désignent un fichier de la session,
   *  et si ce poste a un éditeur déclaré où les ouvrir. */
  async #files(url: URL, res: ServerResponse): Promise<void> {
    const roots = await this.#fileRoots(url.searchParams);
    if (!roots) { json(res, 400, { error: T('identifiant de session invalide', 'invalid session id') }); return; }
    const found: Record<string, string> = {};
    for (const n of [...new Set((url.searchParams.get('names') ?? '').split('\n'))].slice(0, MAX_NAMES)) { const p = resolveFile(n, roots); if (p) found[n] = p; }
    json(res, 200, { found, editor: editorReady(this.cfg.editor) });   // editor : la fenêtre d'un fichier offre « ✎ » (réglage `editor`)
  }
  /** `/api/file?id=…&name=…[&hints=…][&dl=1]` : le fichier lui-même, à lire dans un onglet ou à télécharger. */
  async #file(url: URL, res: ServerResponse): Promise<void> {
    const roots = await this.#fileRoots(url.searchParams);
    const r = roots ? readSessionFile(resolveFile(url.searchParams.get('name'), roots)) : readSessionFile(null);
    try {
      res.statusCode = r.status;
      for (const [k, v] of Object.entries(fileHeaders(r.type, r.name, url.searchParams.get('dl') === '1'))) res.setHeader(k, v);
      res.end(r.body);
    } catch { try { res.end(); } catch { /* fermé */ } }
  }

  async #hook(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // Un Stop porte le dernier message de la session et ses tâches de fond (1000 caractères chacune au plus) : 256 Kio.
    const body = await readBody(req, 262144) ?? '';
    const e = readHookEvent(body), now = nowMs();
    if (e?.event === 'Stop') {
      this.d.stops.set(e.sessionId, now);
      if (e.tasks) this.d.bgTasks.set(e.sessionId, { at: now, tasks: e.tasks }); else this.d.bgTasks.delete(e.sessionId);
    } else if (e?.event === 'Interrupt') this.d.interrupts.set(e.sessionId, { at: now, ...e.interruption });
    else if (!e) {   // corps illisible en JSON : la fin de tour se reconnaît encore comme avant
      const sid = /"session_id"\s*:\s*"([0-9a-f-]{36})"/.exec(body); const ev = /"hook_event_name"\s*:\s*"(\w+)"/.exec(body);
      if (sid && ev && ev[1] === 'Stop' && !/"agent_id"\s*:\s*"[^"]+"/.test(body)) this.d.stops.set(sid[1]!, now);
    }
    if (e) { this.#dirty = true; this.#wake?.(); }
    reply(res, 200, JSON_TYPE, '');   // corps vide : aucune décision pour Claude Code
  }

  // ───────────── boucle ─────────────
  /** La boucle PowerShell : état chaque seconde (et juste après une action), fermées toutes les 15 s, surveillance
   *  toutes les 2 s ; entre deux, UNE requête de la file. */
  async loop(): Promise<void> {
    // Chaque étape est annoncée avant d'être attendue : si la boucle ne bat plus, la trace dit laquelle.
    const lw = this.#loopWatch;
    const guard = setInterval(() => lw.check(), 2000); guard.unref();
    try { await this.#turns(lw); } finally { clearInterval(guard); }
  }
  async #turns(lw: LoopWatch): Promise<void> {
    let lastState = 0, lastClosed = 0, lastWatch = 0;
    while (!this.#stopping) {
      const now = nowMs();
      if (this.#dirty || now - lastState >= 1000) {
        lastState = now;
        try {
          setPhase('état'); lw.step('état');
          const st = await this.d.state();
          void this.peers.tick(now);
          this.#state = Buffer.from(this.#stateJson(st, now)); this.#stateOld = false; this.beat();
          // Module « aidlc » : passe détachée, lectures seules — aussi sur un serveur en lecture seule. Sa commande
          // du poste, elle, est une tâche de fond : pas lancée quand elles sont interdites.
          const am = this.cfg.modules.aidlc;
          if (am && !(am.command.length && this.cfg.noBackground)) {
            const open = ((st as { sessions?: { sessionId: string; cwd: string | null; wt: string | null; headless?: boolean; title?: string | null; name?: string | null; topicHd?: string | null }[] }).sessions ?? []).filter((x) => !x.headless);
            this.#aidlcWho = new Map(open.map((x) => [x.sessionId, { label: psString(x.title ?? x.name), topic: x.topicHd ?? null }]));
            this.aidlc.maybeRun(now, open.map((x) => ({ sessionId: x.sessionId, cwd: x.cwd, wt: x.wt })), am.command, am.everySeconds);
          } else this.aidlc.clear();
          // Module « flags » : la commande du poste est une tâche de fond — pas lancée quand elles sont interdites.
          const fm = this.cfg.modules.flags;
          if (fm && !this.cfg.noBackground) this.flags.maybeRun(now, flagsSessions(st), fm, this.launcher.shownRequests()); else this.flags.clear();
          // Module « tracking » : mêmes sessions que « flags », mais SA liste de demandes — livrées et closes comprises, un
          // tableau de suivi servant surtout après la livraison. Rien n'est lancé module éteint ou tâches de fond interdites.
          const tm = this.cfg.modules.tracking;
          if (tm && !this.cfg.noBackground) this.tracking.maybeRun(now, flagsSessions(st), tm, this.launcher.shownAllRequests()); else this.tracking.clear();
          this.#firstState();
          if (!this.cfg.noBackground && now - lastWatch >= 2000) {
            lastWatch = now; setPhase('veille'); lw.step('veille');
            try { await this.watch.tick(st as never); } catch { /* idem */ }
            // Automates « prompt » (automation-run.ts) : le créneau dû est lancé ici, la passe tourne détachée de la boucle.
            // Redémarrage prévu : aucune passe ne démarre (reboot-planned.ts) ; le créneau manqué suit la règle de l'automate.
            if ((this.automations.runner || this.automations.deliveries) && !this.rebootPlan.active) try { await this.automations.runTick(now); } catch { /* idem */ }
            // Garde des dossiers de tâches, une fois par jour ; tâches programmées dont l'heure est venue — aucune ne part
            // pendant un redémarrage prévu (reboot-planned.ts) : elles attendent, et le rattrapage dit ce qu'il en advient.
            this.headless?.tick(now, this.rebootPlan.active);
            // Réglage `autoAccountCopy` : le dialogue de reprise sous un autre compte, validé seul (account-copy.ts).
            if (this.cfg.primary && this.cfg.allowWrite && this.cfg.autoAccountCopy) try { await this.accountCopy.tick((st as { sessions: never[] }).sessions, now); } catch (e) { this.logError(`reprise sous un autre compte : ${(e as Error).message}`); }
            // Copie à la reprise sous un autre compte, validée par le serveur ou à la main : la copie hérite (resume-copy.ts).
            if (this.cfg.primary && this.cfg.allowWrite) try { for (const c of this.resumeCopies.tick((st as { sessions: never[] }).sessions, now)) this.#copyFollow(c, (st as { sessions: { sessionId: string; title?: string | null; name?: string | null }[] }).sessions); } catch (e) { this.logError(`copie à la reprise : ${(e as Error).message}`); }
            if (this.cfg.primary) try { this.worktrees.tick((st as { sessions: never[] }).sessions); } catch { /* idem */ }   // passe détachée (worktrees.ts), principal seulement
            lw.step('passation');
            if (this.cfg.primary && !this.rebootPlan.active) try { await this.handoffs.tick((st as { sessions: never[] }).sessions); } catch (e) { this.logError(`passation : ${(e as Error).message}`); }
            if (this.cfg.primary && this.cfg.modules.team) try { for (const run of this.transfers.tick((st as { sessions: never[] }).sessions)) void run.then(() => { this.#dirty = true; this.#wake?.(); }); } catch (e) { this.logError(`transfert : ${(e as Error).message}`); }
            try { this.teams.kick(st as { sessions?: unknown; teams?: unknown }, now); } catch { /* idem */ }
            this.teams.callTick();   // « 📞 Dès que disponible » : la lecture se fait derrière
            try { this.teams.replies(now); } catch { /* idem */ }   // réponse à un prompt rapide : un toast
            if (this.cfg.primary) { this.search.maybeIndex(); const rs = this.cfg.modules.search; if (rs && !this.search.indexing) this.remoteSearch.maybePush(rs); }
            this.usageProbe?.maybeRun(now, this.usageProbe ? activeAccountUuid(this.cfg) : null);
            this.vitals?.maybeRun(now);
            const dd = this.cfg.modules.datadog;
            if (dd && this.cfg.primary) void this.datadog.maybeSend(dd, /^https:\/\/([^./]+)\./.exec(this.remoteOrigin ?? '')?.[1] ?? '', () => ({ ...(st as { sessions?: unknown; quota?: unknown }), now, snoozed: this.snoozes.view(), context: this.cfg.ui.context, vitals: this.vitals?.view(), version: VERSION()?.version ?? null, claude: this.claudeCode?.view()?.version ?? null, accounts: this.cfg.ui.accounts }), now);
            void this.claudeCode?.maybeRun(now);
            if (this.cfg.primary && !this.cfg.noBackground) void this.claudeNews.maybeRun(now, this.claudeCode?.view()?.version ?? null);
            this.workflows?.maybeRun(now);
            this.environments?.maybeRun(now);
            // Tickets que des points attendent (point-tickets.ts), et ceux dont une session ouverte parle sans que leur titre
            // soit connu (topic.ts) : lus par le serveur principal en écriture, passe détachée.
            if (this.cfg.primary && this.cfg.allowWrite && !this.cfg.noBackground) { const wanted = [...this.d.topicWanted]; this.d.topicWanted.clear(); this.d.pointTickets.maybeRun(now, this.cfg.modules.tickets, this.d.points.awaiting(), wanted); this.d.points.dedupe(); }
            this.connections?.maybeRun(this.cfg.modules.connections, now);
            // Identité absente (serveur lancé avant Tailscale) : relue toutes les 30 s ; sinon `tailscale serve` chaque minute.
            if (now - this.#relayCheckedAt >= (this.remoteOrigin === null ? 30_000 : 60_000)) { void this.checkRelay(); void this.#ensureRelay(); }
          }
        } catch (e) { this.#stateOld = false; this.logError(`état : ${(e as Error).message}`); }
      }
      if (this.#dirty || now - lastClosed >= 15000) { lastClosed = now; setPhase('fermées'); lw.step('fermées'); try { this.#closed = Buffer.from(JSON.stringify(await this.d.closed())); } catch { /* idem */ } this.#closedOld = false; void this.d.saveMeta(now); }
      this.#dirty = false;
      this.beat(); setPhase('attente'); lw.step('attente');
      const item = this.#queue.shift() ?? await new Promise<Queued | undefined>((ok) => {
        const t = setTimeout(() => { this.#wake = null; ok(undefined); }, 500);
        this.#wake = () => { clearTimeout(t); this.#wake = null; ok(this.#queue.shift()); };
      });
      if (!item) continue;
      lw.step(`requête ${item.req.method ?? 'GET'} ${item.path}`);
      const isAction = await withLang(langOf(item.req.headers['x-sd-lang']), () => this.#process(item));
      if (isAction) { this.#dirty = true; this.#stateOld = true; this.#closedOld = true; }
    }
  }

  /** Les comptes à proposer pour les passages sans question : Claude Code, ce serveur, puis les autres postes. */
  #moveAccounts(config: unknown): MoveAccount[] {
    const others = readMoveAccounts(this.d.accountsList()), emails = new Map<string, string>();
    for (const p of this.peers.view(nowMs())) {
      const h = p.host ?? p.last?.host; others.push(...readMoveAccounts(h?.accounts, p.name));
    }
    try { for (const q of readClaudeUsage(this.cfg) as { uuid?: unknown; alias?: unknown }[]) if (/@/.test(psString(q.alias))) emails.set(psString(q.uuid).toLowerCase(), psString(q.alias)); } catch { /* module éteint */ }
    return moveAccounts(config, others, emails);
  }
  async #process({ req, res, path, query: q }: Queued): Promise<boolean> {
    const method = req.method ?? 'GET'; const origin = header(req, 'origin');
    const isAction = ACTIONS.has(path);
    // Les actions n'acceptent que des POST émis par la page servie ici (ou par celle du tailnet, déjà filtrée).
    const allowed = isAction ? method === 'POST' && (origin === this.cfg.origin || (this.remoteOrigin !== null && origin === this.remoteOrigin))
      : method === 'GET' && (origin === undefined || origin === this.cfg.origin);
    if (!allowed) { req.resume(); reply(res, 403, null, ''); return isAction; }
    if (isAction && !this.cfg.allowWrite) { req.resume(); json(res, 403, { error: T('serveur à côté en lecture seule (--allow-write pour écrire)', 'read-only side server (--allow-write to write)') }); return false; }
    // Corps lu UNE fois, en flux et plafonné à 1 Mo (un corps sans longueur annoncée n'est pas arrêté par la façade).
    const raw = method === 'POST' ? await readBody(req) : '';
    if (raw === null) { tooBig(req, res); return isAction; }
    let type = JSON_TYPE; let status = 200; let body: string | Buffer;
    let stopAfter = false;
    try {
      const pidQ = tryParseInt(q.get('pid'));
      const target = pidQ ?? 0;
      const knownPid = pidQ !== null && exists(join(this.d.sessionsDir, `${target}.json`));
      const payload = async (): Promise<unknown> => parseBody(raw);
      const headlessOf = knownPid && HEADLESS_REFUSED.has(path) ? (await this.d.openSessions()).find((s) => Number(s.pid) === target && s.headless) : undefined;
      const headless = headlessOf !== undefined;
      const held = isAction && this.rebootPlan.active ? rebootGate(path, byHandOf({ site: header(req, 'sec-fetch-site'), peer: header(req, PEER_HEADER) !== undefined, hand: header(req, HAND_HEADER) })) : null;
      // Une tâche lancée à la demande (son identifiant de session est celui d'une tâche) se pilote depuis son écran.
      if (headless) { status = 409; body = JSON.stringify({ code: 4, error: headlessRefusal(typeof headlessOf.sessionId === 'string' && !!this.headless?.has(headlessOf.sessionId)) }); }
      else if (held) { req.resume(); status = 409; body = JSON.stringify({ error: held, rebootPlanned: true }); }
      else if ((!this.launcher.enabled && LAUNCHER_ROUTES.has(path)) || (!this.cfg.modules.teams && TEAMS_ROUTES.has(path)) || (!this.cfg.modules.notion && NOTION_ROUTES.has(path)) || (!this.automations.enabled && AUTOMATION_ROUTES.has(path)) || (!this.headless && HEADLESS_ROUTES.has(path)) || (!this.deployments.enabled && DEPLOYMENT_ROUTES.has(path)) || (!this.gestures.enabled && GESTURE_ROUTES.has(path)) || (!this.cfg.modules.team && TEAM_ROUTES.has(path)) || (!this.cfg.modules.connections.length && CONNECTION_ROUTES.has(path)) || (!this.environments && ENVIRONMENT_ROUTES.has(path)) || (!this.cfg.modules.push && PUSH_ROUTES.has(path)) || (!this.prompts.enabled && PROMPT_ROUTES.has(path)) || (!this.cfg.modules.datadog && DATADOG_ROUTES.has(path))) { req.resume(); status = 404; body = '{}'; }
      else if (TEAMS_ROUTES.has(path)) { const r = await this.teams.handle(path, q, payload); status = r.status; body = r.body; }
      else if (NOTION_ROUTES.has(path)) { const r = await this.notion.handle(path, payload); status = r.status; body = r.body; }
      else switch (path) {
        case '/api/state': body = this.#stateJson(await this.d.state(), nowMs()); break;
        case '/api/closed': body = JSON.stringify(await this.d.closed()); break;
        case '/api/consumption': {   // ce qui est déjà lu : la lecture des transcripts continue en arrière-plan, hors de cette file
          const quota = (usageFile(this.cfg) ? readClaudeUsage(this.cfg) : []) as { uuid?: unknown; weeklyResetsAt?: unknown }[];
          body = JSON.stringify(consumptionReport(this.consumption, nowMs(), { seen: this.d.accountsSeen(), models: this.cfg.ui.models,
            resetOf: (uuid) => { const q = quota.find((x) => x.uuid === uuid); return q && typeof q.weeklyResetsAt === 'number' ? q.weeklyResetsAt : null; },
            meta: (sid) => { const m = this.d.meta(sid); return { title: m.title, cwd: m.cwd }; } }));
          break;
        }
        case '/api/focus':
          if (knownPid) body = JSON.stringify({ code: await this.actions.focus(target) }); else { status = 400; body = '{}'; }
          break;
        case '/api/send':
          if (knownPid) { const j = await payload(); body = JSON.stringify(await this.actions.sendFromPage(target, psString(pget(j, 'text')), psTruthy(pget(j, 'suggestion')), psTruthy(pget(j, 'force')), psTruthy(pget(j, 'guessed')), psTruthy(pget(j, 'kept')))); }
          else { status = 400; body = '{}'; }
          break;
        case '/api/model':                                // modèle pour CETTE session seulement (menu /model, touche « s »)
          if (knownPid) { const j = await payload(); body = JSON.stringify({ error: await this.actions.sessionModel(target, psString(pget(j, 'model'))) }); }
          else { status = 400; body = '{}'; }
          break;
        case '/api/keys':
          if (knownPid) { const j = await payload(); if (!isObjBody(j)) { status = 400; body = '{}'; } else body = JSON.stringify({ error: await this.actions.keys(target, pget(j, 'keys'), psString(pget(j, 'expect')), pget(j, 'also')) }); }
          else { status = 400; body = '{}'; }
          break;
        case '/api/mode': if (knownPid) body = JSON.stringify(await this.actions.cycleMode(target)); else { status = 400; body = '{}'; } break;   // Maj+Tab : mode de permission suivant
        case '/api/plan-leave': if (knownPid) body = JSON.stringify(await this.actions.leavePlan(target)); else { status = 400; body = '{}'; } break;   // sortir du mode plan : Maj+Tab jusqu'au mode d'avant
        case '/api/interrupt': if (knownPid) body = JSON.stringify({ error: await this.actions.interrupt(target) }); else { status = 400; body = '{}'; } break;   // Échap : arrête le tour en cours
        case '/api/close':
          if (!knownPid) { status = 400; body = '{}'; }
          else if (q.get('async') === '1') {   // la page : réponse dès que /exit est tapé, sortie attendue en fond, résultat dans l'état
            const r = await this.actions.startClose(target, q.get('force') === '1');
            void r.done?.then(() => { this.#dirty = true; this.#closedOld = true; this.#wake?.(); });
            body = JSON.stringify(r.reply);
          } else body = JSON.stringify(await this.actions.close(target, q.get('force') === '1'));
          break;
        case '/api/relaunch':
          if (!knownPid) { status = 400; body = '{}'; }
          else if (q.get('async') === '1') {   // la page : réponse dès que /exit est tapé, sortie et reprise en fond, résultat dans l'état
            const r = await this.actions.startRelaunch(target);
            void r.done?.then(() => { this.#dirty = true; this.#closedOld = true; this.#wake?.(); });
            body = JSON.stringify(r.reply);
          } else body = JSON.stringify({ error: await this.actions.relaunch(target) });
          break;
        case '/api/handoff':                              // passation de contexte à une session neuve (handoff.ts)
          if (knownPid) body = JSON.stringify({ error: await this.handoffs.start((await this.d.openSessions()).find((s) => Number(s.pid) === target)) });
          else { status = 400; body = '{}'; }
          break;
        case '/api/detach': {                            // un sujet de la session confié à une session neuve (handoff.ts)
          const j = await payload(), subject = isObjBody(j) ? detachSubject(pget(j, 'subject')) : null, brief = isObjBody(j) ? detachBrief(pget(j, 'brief')) : '';
          if (!knownPid || !isObjBody(j)) { status = 400; body = '{}'; break; }
          if (!subject) { body = JSON.stringify({ error: T('sujet à détacher : une ligne de 3 à 200 caractères', 'subject to detach: one line of 3 to 200 characters') }); break; }
          if (brief === null) { body = JSON.stringify({ error: T(`consigne : ${DETACH_BRIEF_MAX} caractères au plus`, `instruction: ${DETACH_BRIEF_MAX} characters at most`) }); break; }
          // Fils qui suivent le sujet : seulement ceux que CETTE session tient, avec le nom que le serveur leur connaît.
          const src = (await this.d.openSessions()).find((s) => Number(s.pid) === target);
          const asked = pget(j, 'chats'), ids = new Set(Array.isArray(asked) ? asked.filter((c): c is string => typeof c === 'string') : []);
          const chats = ids.size && src ? this.teams.chatsOf(src.sessionId).filter((c) => ids.has(c.chatId)).map((c) => ({ id: c.chatId, label: c.label })) : [];
          if (chats.length !== ids.size) { body = JSON.stringify({ error: T('fils à emporter : un de ces fils n’est pas à cette session', 'threads to take along: one of them does not belong to this session') }); break; }
          body = JSON.stringify({ error: await this.handoffs.start(src, false, subject, chats, brief) });
          break;
        }
        case '/api/new-subject': {                       // `sd detach` : un nouveau sujet arrivé dans un fil part dans une session neuve, vide (handoff.ts)
          const j = await payload();
          if (!isObjBody(j)) { status = 400; body = '{}'; break; }
          const id = psString(pget(j, 'id')).trim().toLowerCase(), subject = detachSubject(pget(j, 'subject')), brief = newSubjectBrief(pget(j, 'brief')), chatId = psString(pget(j, 'chat')).trim();
          if (!this.cfg.modules.teamsDetach) { body = JSON.stringify({ error: T('ce poste n’ouvre pas de session seul sur un nouveau sujet (modules.teams.detachNewSubject) : propose à l’utilisateur de le détacher depuis la page', 'this machine does not open a session on its own for a new subject (modules.teams.detachNewSubject): suggest to the user to detach it from the page') }); break; }
          if (!subject) { body = JSON.stringify({ error: T('sujet : une ligne de 3 à 200 caractères', 'subject: one line of 3 to 200 characters') }); break; }
          if (!brief) { body = JSON.stringify({ error: T('exposé pour la session neuve : de 20 à 4 000 caractères (qui demande, ses messages, le contexte utile)', 'brief for the fresh session: 20 to 4,000 characters (who asks, their messages, the useful context)') }); break; }
          const src = GUID.test(id) ? (await this.d.openSessions()).find((s) => ieq(s.sessionId, id)) : undefined;
          if (!src) { body = JSON.stringify({ error: T('session qui lance la commande introuvable parmi les sessions ouvertes de ce poste', 'the session running the command was not found among the open sessions of this machine') }); break; }
          // Le fil d'où vient le sujet : un de ceux que CETTE session tient — c'est ce qui borne la commande aux messages reçus d'un collègue.
          const thread = this.teams.chatsOf(src.sessionId).find((c) => c.chatId === chatId);
          if (!thread) { body = JSON.stringify({ error: T('--chat : ce fil n’est pas un de ceux que cette session tient', '--chat: this thread is not one this session holds') }); break; }
          const r = await this.handoffs.startNew(src, subject, brief, { id: thread.chatId, label: thread.label });
          body = JSON.stringify(r.error === null ? { error: null, sessionId: r.to } : r);
          break;
        }
        case '/api/merge': {                             // cette session fusionne dans une autre, déjà ouverte, ici ou sur un autre poste (handoff.ts)
          const j = await payload(), to = isObjBody(j) ? psString(pget(j, 'to')) : '', machine = isObjBody(j) ? psString(pget(j, 'machine')).trim().toLowerCase() : '';
          if (!knownPid || !GUID.test(to) || (machine && !PEER_NAME.test(machine))) { status = 400; body = '{}'; break; }
          const open = await this.d.openSessions();
          if (machine && machine !== this.#selfName()) {
            body = JSON.stringify(!this.peers.has(machine) ? { error: T(`ce poste ne connaît pas « ${machine} » (réglage peers)`, `this machine does not know "${machine}" (peers setting)`) }
              : await this.handoffs.mergeFar(open.find((s) => Number(s.pid) === target), to, machine, isObjBody(j) && psTruthy(pget(j, 'force'))));
            break;
          }
          body = JSON.stringify({ error: await this.handoffs.merge(open.find((s) => Number(s.pid) === target), open.find((s) => ieq(s.sessionId, to))) });
          break;
        }
        case '/api/merge-note': {                        // note d'une session d'un autre poste qui fusionne dans une d'ici (merge-far.ts) : de serveur à serveur
          if (header(req, PEER_HEADER) === undefined || !this.cfg.primary) { status = 403; body = JSON.stringify({ error: T('appel de serveur à serveur attendu', 'a server-to-server call is expected') }); break; }
          const p = parseFar(await payload());
          if (typeof p === 'string') { status = 400; body = JSON.stringify({ error: p }); break; }
          const a = this.handoffs.receiveFar(p, await this.d.openSessions());
          if ('error' in a) status = a.retry ? 503 : 409;
          body = JSON.stringify('error' in a ? { error: a.error } : a);
          break;
        }
        case '/api/detach-options': {                    // ce qui peut suivre un sujet détaché : les fils que la session tient
          const id = q.get('id') ?? '';
          if (!GUID.test(id)) { status = 400; body = '{}'; } else body = JSON.stringify({ chats: this.teams.chatsOf(id) });
          break;
        }
        case '/api/team/send': {                         // transfert d'une session à un collègue (team.ts)
          const j = await payload();
          if (!knownPid || !isObjBody(j)) { status = 400; body = '{}'; break; }
          body = JSON.stringify(await this.transfers.start((await this.d.openSessions()).find((s) => Number(s.pid) === target), psString(pget(j, 'to')), psString(pget(j, 'message')), psTruthy(pget(j, 'force')), psTruthy(pget(j, 'history'))));
          break;
        }
        case '/api/team/item': {                         // un transfert reçu, avec sa note
          const it = this.inbox.get(q.get('id') ?? '');
          if (!it) { status = 404; body = '{}'; } else { const { v: _v, ...rest } = it; body = JSON.stringify(rest); }
          break;
        }
        case '/api/team/dismiss': {
          const j = await payload(); const it = isObjBody(j) ? this.inbox.get(psString(pget(j, 'id'))) : undefined;
          if (!it) { status = 404; body = '{}'; } else { if (it.state === 'new') this.inbox.mark(it, 'dismissed'); body = '{"ok":true}'; }
          break;
        }
        case '/api/team/accept': {                       // session neuve sur la note reçue, dans un dossier proposé : jamais à distance
          const j = await payload(); const it = isObjBody(j) ? this.inbox.get(psString(pget(j, 'id'))) : undefined;
          if (!it) { status = 404; body = '{}'; break; }
          const want = psString(pget(j, 'cwd')).replace(/\\+$/, '');
          const dir = want ? (await this.d.newFolders()).find((f) => ieq(f.path, want)) : undefined;
          let error: string | null = null; const sessionId = randomUUID(); const full = psTruthy(pget(j, 'full'));
          if (it.state !== 'new') error = T('transfert déjà traité', 'transfer already handled');
          else if (!dir) error = T('dossier non proposé', 'folder not offered');
          else {
            try {
              // Conversation jointe : rangée parmi celles du poste (lisible depuis « Fermées »), quel que soit le mode de reprise.
              const hist = it.historyBytes > 0 ? installHistory(this.inbox.historyFile(it), this.d.projectsDir, dir.path, it.sessionId, this.d.findTranscript(it.sessionId)) : null;
              const note = this.inbox.noteFile(it);
              if (full && !hist) error = T('la conversation complète n’a pas été reçue : reprendre sur la note', 'the full conversation was not received: resume from the note');
              else if (full) error = await this.actions.newSession(dir.path, fullPrompt(it, note), '', '', it.sessionId, undefined, sessionId);
              else error = await this.actions.startFresh(dir.path, acceptPrompt(it, note, !!hist), sessionId, sessionName(it.title), null);
            }
            catch (e) { error = (e as Error).message; }
          }
          if (!error) { this.inbox.mark(it, 'accepted', sessionId); for (const t of it.tags) try { this.d.setTag(sessionId, t.axis, t.v, true); } catch { /* tags seulement */ } }
          body = JSON.stringify(error ? { error } : { error, sessionId });
          break;
        }
        case '/api/delegation': {                        // mandat de délégation d'une session, posé ou retiré depuis la page (delegation.ts)
          const id = (q.get('id') ?? '').toLowerCase(), on = q.get('on') === '1';
          // Posé par la personne, dans un navigateur : une commande lancée par une session n'envoie pas Sec-Fetch-Site.
          // Ce n'est pas une preuve (l'en-tête s'imite), c'est le garde-fou d'un oubli ; la skill dit de ne jamais le poser.
          if (!GUID.test(id)) { status = 400; body = '{}'; break; }
          if (on && header(req, 'sec-fetch-site')?.trim().toLowerCase() !== 'same-origin') { status = 403; body = JSON.stringify({ error: T('le mandat de délégation se pose depuis la page', 'the delegation mandate is set from the page') }); break; }
          this.d.delegations.set(id, on, nowMs());
          // La session doit le savoir pour s'en servir : un message lui est tapé (mis en file si elle travaille).
          let told: string | null = null;
          if (on) { const s = (await this.d.openSessions()).find((x) => x.sessionId.toLowerCase() === id); told = s ? await this.actions.send(s.pid, delegationNotice(DELEGATION_MAX), false, true) : T('session fermée : rien ne lui a été dit', 'closed session: nothing was told to it'); }
          body = JSON.stringify({ ok: true, ...(told ? { told } : {}) });
          break;
        }
        case '/api/handoff-auto': {                      // case « passation auto » d'une session
          const id = q.get('id') ?? '';
          if (!GUID.test(id)) { status = 400; body = '{}'; } else { this.handoffs.setAuto(id, q.get('on') === '1'); body = '{"ok":true}'; }
          break;
        }
        case '/api/reveal': {                             // fichier cité : l'explorateur s'ouvre dessus, sur CE poste (files.ts)
          const roots = await this.#fileRoots(q), p = roots ? resolveFile(q.get('name'), roots) : null;
          if (!p) { status = 404; body = JSON.stringify({ error: T('fichier introuvable dans les dossiers de la session', 'file not found in the session\'s folders') }); }
          else body = JSON.stringify({ error: revealFile(p) });
          break;
        }
        case '/api/edit': {                               // fichier cité : il s'ouvre dans l'éditeur déclaré (réglage `editor`), sur CE poste (files.ts)
          const roots = await this.#fileRoots(q), p = roots ? resolveFile(q.get('name'), roots) : null;
          if (!p) { status = 404; body = JSON.stringify({ error: T('fichier introuvable dans les dossiers de la session', 'file not found in the session\'s folders') }); }
          else body = JSON.stringify({ error: openInEditor(this.cfg.editor, p) });
          break;
        }
        case '/api/connections/login': {                  // outil à reconnecter : un onglet de terminal sur SA commande `login`, sur CE poste
          const def = this.cfg.modules.connections.find((c) => c.id === q.get('id'));
          if (!def || !def.login) { status = 404; body = JSON.stringify({ error: T('aucune commande de connexion déclarée pour cet outil', 'no sign-in command declared for this tool') }); }
          else body = JSON.stringify({ error: await this.actions.openCommand(def.login) });
          break;
        }
        case '/api/environments/release': {               // « Libérer » : la commande déclarée (`release`), détachée — la suite se lit dans l'état
          const err = this.environments!.release(q.get('name') ?? '', Date.now());
          if (err === null) { this.#dirty = true; this.#wake?.(); }
          body = JSON.stringify({ error: err });
          break;
        }
        case '/api/environments/refresh':                 // « Relire » : la prochaine passe de la boucle relit sans attendre la période
          this.environments!.refresh(); this.#wake?.(); body = JSON.stringify({ error: null });
          break;
        case '/api/account/login':                        // changer de compte Claude : un onglet sur `claude auth login`, sur CE poste
          body = JSON.stringify({ error: await this.actions.accountLogin(q.get('email') ?? '') });
          break;
        // La même connexion, menée depuis la page (à distance aussi) : le serveur lance la commande et rend son lien ;
        // le code collé lui est tapé. Le code n'est ni journalisé ni renvoyé (account-login.ts).
        case '/api/account/remote-login': body = JSON.stringify({ error: this.accountLogin.start(q.get('email') ?? '') }); break;
        case '/api/account/remote-code': { const j = await payload(); body = JSON.stringify({ error: this.accountLogin.code(isObjBody(j) ? pget(j, 'code') : null) }); break; }
        case '/api/account/remote-cancel': this.accountLogin.cancel(); body = '{"ok":true}'; break;
        // Passages entre comptes sans question (account-moves.ts) : lus et cochés depuis la page de CE poste seulement.
        case '/api/account/moves': { const c = readClaudeConfig(claudeConfigFile(this.cfg)); body = JSON.stringify(movesView(c, this.#moveAccounts(c))); break; }
        case '/api/account/moves/save': {
          const j = await payload(), file = claudeConfigFile(this.cfg);
          const error = await saveMoves(file, this.#moveAccounts(readClaudeConfig(file)).map(accountId), isObjBody(j) ? pget(j, 'accounts') : null);
          const c = readClaudeConfig(file); body = JSON.stringify({ ...movesView(c, this.#moveAccounts(c)), ...(error ? { error } : {}) });
          break;
        }
        case '/api/account/remote-state': body = JSON.stringify(this.accountLogin.view()); break;
        // Serveurs MCP du poste, sans session (mcp-host.ts) : `claude mcp list` tourne en arrière-plan, hors de cette
        // file ; la connexion d'un serveur ouvre un onglet sur `claude mcp login`, sur CE poste.
        case '/api/mcp-host': body = JSON.stringify(this.mcpHost.view(this.cfg.ui.mcpHidden)); break;
        case '/api/mcp-host/refresh': this.mcpHost.refresh(); body = JSON.stringify(this.mcpHost.view(this.cfg.ui.mcpHidden)); break;
        case '/api/mcp-host/login': {
          const script = mcpLoginScript(q.get('name') ?? '', this.actions.posix);
          if (script === null) { status = 400; body = JSON.stringify({ error: T('nom de serveur refusé', 'server name refused') }); }
          else body = JSON.stringify({ error: await this.actions.openCommand(script) });
          break;
        }
        case '/api/fav': this.d.setFav(q.get('id') ?? '', q.get('on') === '1'); body = '{"ok":true}'; break;
        case '/api/session-folder': {                            // la session rangée dans un dossier (folders.ts)
          const j = await payload();
          const id = isObjBody(j) ? pget(j, 'id') : null, path = isObjBody(j) ? pget(j, 'path') : null;
          if (typeof id !== 'string' || typeof path !== 'string') { status = 400; body = '{}'; break; }
          const err = this.d.folders.set(id, path, nowMs());
          body = JSON.stringify(err ? { error: err } : { ok: true, path: this.d.folders.get(id, nowMs()) });
          break;
        }
        case '/api/recent': if (this.d.touchRecent(q.get('k') ?? '')) body = '{"ok":true}'; else { status = 400; body = '{}'; } break;   // session consultée dans une page
        case '/api/page-doc': body = JSON.stringify(this.d.doc(q.get('k') ?? '')); break;   // le texte d'un document de la page, demandé quand sa date a bougé
        case '/api/page-doc/save': {                      // un texte long que la page veut retrouver sur un autre appareil (vide : effacé)
          const j = await payload();
          const at = isObjBody(j) ? this.d.setDoc(pget(j, 'k'), pget(j, 'v')) : null;
          if (at === null) { status = 400; body = '{}'; } else body = JSON.stringify({ ok: true, at });
          break;
        }
        case '/api/page-memory': {                        // une valeur que la page veut retrouver sur un autre appareil
          const j = await payload();
          if (isObjBody(j) && this.d.setMemory(pget(j, 'k'), pget(j, 'v'))) body = '{"ok":true}'; else { status = 400; body = '{}'; }
          break;
        }
        case '/api/tags': {                              // correction à la main : Set-SessionTag
          const j = await payload();
          const id = isObjBody(j) ? pget(j, 'id') : null, axis = isObjBody(j) ? pget(j, 'axis') : null, v = isObjBody(j) ? pget(j, 'v') : null;
          if (typeof id !== 'string' || typeof axis !== 'string' || typeof v !== 'string') { status = 400; body = '{}'; break; }
          const err = this.d.setTag(id, axis, v, psTruthy(pget(j, 'on')));
          // La vue gardée du lanceur porte les tags de ses runs : sans cela elle rendait encore ceux d'avant.
          if (err) { status = 400; body = JSON.stringify({ error: err }); } else { body = JSON.stringify({ tags: this.d.sessionTags(id) }); this.launcher.invalidate(); }
          break;
        }
        case '/api/hide': { const j = await payload(); if (!isObjBody(j)) { status = 400; body = '{}'; } else body = JSON.stringify({ changed: this.d.setHidden(arr(pget(j, 'ids')), psTruthy(pget(j, 'on'))) }); break; }
        case '/api/copy-follow': {                       // copie faite avant le relevé (resume-copy.ts) : ce qui tenait à `from` suit `to`
          const j = await payload();
          const from = isObjBody(j) ? psString(pget(j, 'from')).trim() : '', to = isObjBody(j) ? psString(pget(j, 'to')).trim() : '';
          const open = await this.d.openSessions(), path = GUID.test(to.toLowerCase()) ? this.d.meta(to.toLowerCase()).path : null;
          const why = !this.cfg.primary ? T('serveur principal seulement', 'main server only')
            : copyFollowRefused(from, to, new Set(open.map((s) => s.sessionId)), path ? derivedFrom(path) : new Map<string, string>());
          if (why) { status = 400; body = JSON.stringify({ error: why }); break; }
          this.#copyFollow({ from: from.toLowerCase(), to: to.toLowerCase(), pid: 0 }, open);
          body = '{"error":null}';
          break;
        }
        case '/api/reopen': body = JSON.stringify({ error: await this.actions.reopen(q.get('id') ?? '') }); break;
        case '/api/reopen-many': { const j = await payload(); if (!isObjBody(j)) { status = 400; body = '{}'; } else { this.d.rebootView.at = 0; body = JSON.stringify(await this.actions.reopenMany(arr(pget(j, 'ids')))); } break; }
        case '/api/reboot-dismiss': this.d.clearReboot(); body = '{"ok":true}'; break;
        case '/api/reboot-planned': {                     // « Redémarrage prévu » posé ou retiré (reboot-planned.ts)
          const j = await payload();
          if (!isObjBody(j)) { status = 400; body = '{}'; } else body = JSON.stringify({ ok: true, planned: this.rebootPlan.set(psTruthy(pget(j, 'on')), nowMs()) });
          break;
        }
        case '/api/relay/restart': body = JSON.stringify(await this.restartRelay()); break;
        case '/api/test-launcher-alerts': if (this.cfg.noBackground) body = JSON.stringify({ alerts: await this.launcher.alerts({}) }); else { status = 404; body = '{}'; } break;
        case '/api/launcher': { let h = parseIntZero(q.get('hours')); if (h <= 0) h = 48; body = JSON.stringify(await this.launcher.view(Math.min(24 * 30, h), q.get('requests') === '1')); break; }
        case '/api/launcher/file': {
          const f = this.launcher.file(q.get('path') ?? '');
          if (f.status !== 404) res.setHeader('X-Content-Type-Options', 'nosniff');
          if (f.body) { type = f.type!; body = f.body; } else { status = f.status; body = '{}'; }
          break;
        }
        case '/api/automations': {                       // passes des automates du poste (module « automations »)
          const s0 = Number(q.get('since')); const now = nowMs();
          body = JSON.stringify(await this.automations.view(Number.isFinite(s0) && s0 > 0 ? Math.max(s0, now - 8 * 24 * 3600e3) : now - 24 * 3600e3));
          break;
        }
        // Module « push » : la clé à donner au navigateur ; puis l'abonnement d'un appareil (ajouté ou remplacé), son
        // retrait, et un essai vers cet appareil seul. Aucune de ces routes ne rend un abonnement : la page tient le sien.
        case '/api/push': body = JSON.stringify({ key: this.push.publicKey(), devices: this.push.subs().length }); break;
        case '/api/push/subscribe': case '/api/push/unsubscribe': case '/api/push/test': {
          const j = await payload(), mod = this.cfg.modules.push!;
          if (!isObjBody(j)) { status = 400; body = '{}'; break; }
          const sub = readSub(j, nowMs());
          if (!sub) { status = 400; body = JSON.stringify({ error: T('abonnement refusé : ce n’est pas l’adresse d’un service de notification connu', 'subscription refused: not the address of a known notification service') }); break; }
          if (path === '/api/push/unsubscribe') { body = JSON.stringify({ ok: true, removed: this.push.unsubscribe(sub.endpoint) }); break; }
          if (path === '/api/push/subscribe') { this.push.subscribe(sub); body = JSON.stringify({ ok: true, devices: this.push.subs().length }); break; }
          // L'essai n'est pas attendu ici : le service de notification peut mettre plusieurs secondes à répondre.
          void this.push.sendTo(sub, { kind: 'test', title: 'Sessions Desk', text: T('Les notifications arrivent sur cet appareil.', 'Notifications reach this device.'), q: '', at: nowMs() }, mod, nowMs());
          body = JSON.stringify({ ok: true });
          break;
        }
        case '/api/gestures': body = JSON.stringify(this.gestures.view()); break;   // journal des gestes des sessions (module « gestures »)
        case '/api/prompts': body = JSON.stringify(this.prompts.view()); break;   // recettes de la boîte « Prompt rapide » (module « prompts »)
        case '/api/datadog/embed': body = JSON.stringify(await embedAnswer(this.cfg.modules.datadog!, Date.now())); break;   // tableau de la vue « Postes » (module « datadog »)
        case '/api/deployments': body = JSON.stringify(this.deployments.view()); break;   // relevé de déploiement (module « deployments »)
        case '/api/worktrees': body = JSON.stringify(this.worktrees.view()); break;        // worktrees du poste (worktrees.ts)
        case '/api/worktree-remove': {                    // « Supprimer » un worktree livré : revérifié, puis git worktree remove sans --force
          const j = await payload();
          if (!isObjBody(j)) { status = 400; body = '{}'; break; }
          const err = this.worktrees.remove(psString(pget(j, 'path')), psString(pget(j, 'head')));
          if (err) status = 409;
          body = JSON.stringify(err ? { error: err } : { ok: true });
          break;
        }
        // Module « headless » (headless.ts) : tâches sans terminal lancées à la demande.
        case '/api/headless': {                          // la liste : 48 heures, plus avec `hours` (30 jours au plus)
          let h = parseIntZero(q.get('hours')); if (h <= 0) h = 48;
          body = JSON.stringify(this.headless!.view(Math.min(24 * 30, h), await this.d.openSessions()));
          break;
        }
        case '/api/headless/file': {
          const f = this.headless!.file(q.get('id') ?? '', q.get('name') ?? '');
          res.setHeader('X-Content-Type-Options', 'nosniff');
          if (f.body) { type = f.type!; body = f.body; } else { status = f.status; body = '{}'; }
          break;
        }
        // Lancer, ou répondre à une tâche qui bute (sa session repart, sans terminal) : la provenance est dite ici,
        // jamais lue dans la demande. Ni l'un ni l'autre n'attend la fin : la réponse part dès le lancement.
        case '/api/headless/new': case '/api/headless/answer': {
          const j = await payload();
          if (!isObjBody(j)) { status = 400; body = '{}'; break; }
          const by = launchedBy({ peer: header(req, PEER_HEADER) !== undefined, page: header(req, 'sec-fetch-site')?.trim().toLowerCase() === 'same-origin',
            remote: header(req, 'tailscale-user-login') !== undefined || header(req, 'x-forwarded-for') !== undefined || !isLoopback(req.socket.remoteAddress) });
          const r = path === '/api/headless/answer' ? this.headless!.answer(psString(pget(j, 'id')), psString(pget(j, 'text')), by) : await this.headless!.start({ kind: psString(pget(j, 'kind')), text: psString(pget(j, 'text')), cwd: psString(pget(j, 'cwd')), model: psString(pget(j, 'model')), notify: pget(j, 'notify') === true, texts: pget(j, 'texts'), at: pget(j, 'at'), from: psString(pget(j, 'from')), fromTitle: psString(pget(j, 'fromTitle')) }, by);
          status = r.status; body = JSON.stringify(r.body);
          break;
        }
        // Arrêter (l'ordre part, la fin est constatée ensuite) ; « Vu » ; annuler une tâche programmée, ou la lancer sans attendre son heure.
        case '/api/headless/stop': case '/api/headless/seen': case '/api/headless/cancel': case '/api/headless/launch': {
          const j = await payload();
          if (!isObjBody(j)) { status = 400; body = '{}'; break; }
          const id = psString(pget(j, 'id'));
          const r = path === '/api/headless/stop' ? this.headless!.stop(id) : path === '/api/headless/seen' ? this.headless!.seen(id) : path === '/api/headless/cancel' ? this.headless!.cancel(id) : this.headless!.launchNow(id);
          status = r.status; body = JSON.stringify(r.body);
          break;
        }
        case '/api/headless/resume': {                   // la conversation d'une tâche finie, rouverte dans un onglet de ce poste
          const j = await payload();
          if (!isObjBody(j)) { status = 400; body = '{}'; break; }
          const id = psString(pget(j, 'id')); const can = this.headless!.resumable(id);
          if ('status' in can) { status = can.status; body = JSON.stringify(can.body); break; }
          const error = await this.actions.reopen(id);
          if (error) { status = 409; body = JSON.stringify({ error }); break; }
          const r = this.headless!.resumed(id); status = r.status; body = JSON.stringify(r.body);
          break;
        }
        case '/api/automations/file': {
          const f = this.automations.file(q.get('id') ?? '', q.get('run') ?? '', q.get('name') ?? '');
          res.setHeader('X-Content-Type-Options', 'nosniff');
          if (f.body) { type = f.type!; body = f.body; } else { status = f.status; body = '{}'; }
          break;
        }
        case '/api/automations/details': {               // compte rendu d'une passe (`pass.details`)
          const r = this.automations.details(q.get('id') ?? '', q.get('run') ?? '');
          status = r.status; body = JSON.stringify(r.body);
          break;
        }
        case '/api/automations/history': {               // passes gardées d'un automate, par pages (ou une seule : run ; d'un genre : kind)
          const num = (k: string): number | null => { const v = Number(q.get(k)); return Number.isFinite(v) && v > 0 ? v : null; };
          const r = this.automations.history(q.get('id') ?? '', num('n'), num('before'), q.get('run'), q.get('kind'));
          status = r.status; body = JSON.stringify(r.body);
          break;
        }
        case '/api/automations/order': {                 // « Lancer maintenant » : python <cli> <args> détaché
          const j = await payload();
          if (!isObjBody(j)) { status = 400; body = '{}'; break; }
          const r = await this.automations.order(psString(pget(j, 'id')), psString(pget(j, 'order')));
          status = r.status; body = JSON.stringify(r.body);
          break;
        }
        case '/api/automations/stop': {                  // arrêter la passe en cours d'un automate « prompt » (l'ordre part, la fin est constatée ensuite)
          const j = await payload();
          if (!isObjBody(j)) { status = 400; body = '{}'; break; }
          const r = await this.automations.stop(psString(pget(j, 'id')));
          status = r.status; body = JSON.stringify(r.body);
          break;
        }
        case '/api/automations/seen': {                  // « Vu » : ce que l'automate signale ne le range plus « à regarder »
          const j = await payload();
          if (!isObjBody(j)) { status = 400; body = '{}'; break; }
          const r = this.automations.seen(psString(pget(j, 'id')));
          status = r.status; body = JSON.stringify(r.body);
          break;
        }
        case '/api/automations/propose': {               // « Ouvrir une session » sur un geste proposé par une passe
          const j = await payload();
          if (!isObjBody(j)) { status = 400; body = '{}'; break; }
          const n = pget(j, 'n');
          const r = await this.automations.propose(psString(pget(j, 'id')), psString(pget(j, 'run')), typeof n === 'number' ? n : -1);
          status = r.status; body = JSON.stringify(r.body);
          break;
        }
        case '/api/send-many': { const j = await payload(); if (!isObjBody(j)) { status = 400; body = '{}'; } else body = JSON.stringify(await this.actions.sendMany(arr(pget(j, 'pids')), psString(pget(j, 'text')), psTruthy(pget(j, 'force')))); break; }
        case '/api/close-many': {
          const j = await payload();
          if (!isObjBody(j)) { status = 400; body = '{}'; }
          else if (pget(j, 'async') === true) {   // la page : réponse immédiate, fermeture en fond, avancement dans l'état
            const r = this.actions.startCloseMany(arr(pget(j, 'pids')), String(pget(j, 'rule') ?? ''));
            if (r.reply.error) status = 409;
            void r.done?.then(() => { this.#dirty = true; this.#wake?.(); });
            body = JSON.stringify(r.reply);
          } else body = JSON.stringify(await this.actions.closeMany(arr(pget(j, 'pids')), String(pget(j, 'rule') ?? '')));
          break;
        }
        case '/api/relaunch-later': {                     // à relancer à la fin de leur tour (relaunch-later.ts) : `on` faux retire la demande
          const j = await payload();
          if (!isObjBody(j)) { status = 400; body = '{}'; } else body = JSON.stringify({ ok: true, pending: this.later.set(arr(pget(j, 'ids')), pget(j, 'on') !== false, nowMs()) });
          break;
        }
        case '/api/owed-off': {                           // « rien à répondre » choisi sur la page d'un autre poste, pour une session d'ici (owed-off.ts)
          const j = await payload();
          if (!isObjBody(j)) { status = 400; body = '{}'; break; }
          const id = psString(pget(j, 'id')), on = pget(j, 'on') !== false, s = (await this.d.openSessions()).find((x) => x.sessionId === id);
          if (!s || s.headless) { body = JSON.stringify({ error: T('session introuvable : fermée depuis ?', 'session not found: closed since?') }); break; }
          // Écartée pour CE message : celui que la page avait sous les yeux, pas une question posée entre-temps.
          if (on && psString(pget(j, 'sig')) !== owedSig(s.reply)) { body = JSON.stringify({ error: T('la session a écrit un autre message depuis', 'the session has written another message since') }); break; }
          body = this.d.setMemory(OWED_OFF_KEY, owedOffMark(this.d.memory, id, s.reply, nowMs(), on)) ? '{"ok":true}' : JSON.stringify({ error: T('choix non enregistré', 'choice not saved') });
          break;
        }
        case '/api/auto-launch/hold': {                   // retenir la proposition qui allait partir seule (auto-launch.ts) ; `on` faux : la laisser partir
          const j = await payload();
          if (!isObjBody(j)) { status = 400; body = '{}'; break; }
          const id = psString(pget(j, 'id')), holds = this.watch.autoHolds!;
          if (!psTruthy(pget(j, 'on'))) { body = JSON.stringify({ ok: true, dropped: holds.drop(id) }); break; }
          const list = await this.d.openSessions(), s = list.find((x) => x.sessionId === id), e = this.watch.autoLaunchNow(list)[id];
          if (!s || !e || !holds.set(s, e.text)) { body = JSON.stringify({ error: T("cette proposition n'allait plus partir seule", 'this suggestion was no longer about to start by itself') }); break; }
          body = '{"ok":true}';
          break;
        }
        case '/api/snooze': {                             // remettre une session à plus tard (snooze.ts) ; sans `until` : annuler
          const j = await payload();
          if (!isObjBody(j)) { status = 400; body = '{}'; break; }
          const id = psString(pget(j, 'id')), raw = pget(j, 'until');
          if (!raw) { body = JSON.stringify({ ok: true, dropped: this.snoozes.drop(id) }); break; }
          const until = snoozeUntil(raw, nowMs()), s = (await this.d.openSessions()).find((x) => x.sessionId === id);
          if (until === null) { status = 400; body = JSON.stringify({ error: T('heure de retour refusée : après maintenant, à 14 jours au plus', 'return time refused: after now, 14 days at most') }); break; }
          if (!s || s.headless || !ieq(s.status, 'idle')) { body = JSON.stringify({ error: T('possible seulement pour une session ouverte au repos', 'only possible for an open session at rest') }); break; }
          if (!this.snoozes.set(id, { until, since: Number(s.statusSince) })) { body = JSON.stringify({ error: T('trop de sessions remises à plus tard', 'too many sessions put off') }); break; }
          this.d.setSeen([id]); body = JSON.stringify({ ok: true, until });
          break;
        }
        case '/api/point': {                              // les points d'une session (points.ts) : un geste sur un point (`state`), ou une déclaration (`op: add`, `sd caveat`)
          const j = await payload();
          if (!isObjBody(j)) { status = 400; body = '{}'; break; }
          const sid = String(pget(j, 'id') ?? '');
          if (pget(j, 'op') === 'add') {
            const p = this.d.points.declare(sid, pget(j, 'kind'), pget(j, 'text'), pget(j, 'ticket'));
            if (typeof p === 'string') { status = 400; body = JSON.stringify({ error: p }); } else body = JSON.stringify({ ok: true, point: { id: p.id, kind: p.kind, text: p.text } });
            this.#dirty = true;
            break;
          }
          const st = pget(j, 'state');
          if (st === 'open') {   // « Annuler » : le point que la personne vient de fermer redevient ouvert
            if (this.d.points.reopen(sid, String(pget(j, 'point') ?? ''))) { body = '{"ok":true}'; this.#dirty = true; } else { status = 404; body = JSON.stringify({ error: T('ce point ne peut plus être rouvert', 'this point can no longer be reopened') }); }
            break;
          }
          if (st !== 'done' && st !== 'dropped' && st !== 'seen' && st !== 'confirmed') { status = 400; body = '{}'; break; }
          // `by: session` : la session retire le point qu'elle avait déclaré (sd caveat --drop).
          if (this.d.points.set(sid, String(pget(j, 'point') ?? ''), st, pget(j, 'by') === 'session' ? 'session' : 'user')) { body = '{"ok":true}'; this.#dirty = true; } else { status = 404; body = JSON.stringify({ error: T('ce point n’est plus ouvert, ou ce geste ne vaut pas pour lui', 'this point is no longer open, or this gesture does not apply to it') }); }
          break;
        }
        case '/api/relaunch-many': {
          const j = await payload();
          if (!isObjBody(j)) { status = 400; body = '{}'; }
          else if (pget(j, 'async') === true) {   // la page : réponse immédiate, relance en fond, étape et bilan dans l'état
            const r = this.actions.startRelaunchMany(arr(pget(j, 'pids')));
            if (r.reply.error) status = 409;
            void r.done?.then(() => { this.#dirty = true; this.#closedOld = true; this.#wake?.(); });
            body = JSON.stringify(r.reply);
          } else body = JSON.stringify(await this.actions.relaunchMany(arr(pget(j, 'pids'))));
          break;
        }
        case '/api/git-refresh': {
          const s1 = knownPid ? (await this.d.openSessions()).find((s) => Number(s.pid) === target) : undefined;
          if (s1) { startGitRefresh(this.d, [s1.gitDir]).catch(() => undefined); body = '{"ok":true}'; } else { status = 400; body = '{}'; }
          break;
        }
        case '/api/quota-refresh': {                      // « Remesurer » : la sonde d'usage tout de suite, sans l'attendre (usage-probe.ts)
          if (!this.usageProbe) { status = 409; body = JSON.stringify({ error: T('pas de sonde d’usage sur ce serveur (module quota sans `probe`, ou serveur secondaire)', 'no usage probe on this server (quota module without `probe`, or secondary server)') }); break; }
          const r = this.usageProbe.runNow(nowMs());
          if (r.status === 'halted') { status = 409; body = JSON.stringify({ error: T('sonde arrêtée jusqu’au redémarrage du serveur (Claude Code a appelé le modèle)', 'probe stopped until the server restarts (Claude Code called the model)') }); break; }
          void r.done?.then(() => { this.#dirty = true; this.#wake?.(); });   // relevé écrit : l'état est recalculé tout de suite
          body = JSON.stringify({ ok: true, started: r.status === 'started' });
          break;
        }
        case '/api/commands': {                           // menu « / » de la zone de réponse : commandes de la session (ou du poste, sans pid) + raccourcis + amorces de « Nouvelle session »
          const s = knownPid ? (await this.d.openSessions()).find((x) => Number(x.pid) === target) : undefined;
          const starters = this.cfg.newStarters ?? defaultStarters();
          // Formulaire « Nouvelle session » (?cwd=<dossier proposé>, sans pid) : amorces « branche neuve » dont la
          // commande existe sur la branche de base de ce dossier (branch-commands.ts).
          const want = knownPid ? '' : (q.get('cwd') ?? '').replace(/[\/]+$/, '');
          const dir = want && starters.some((x) => x.newBranch) ? (await this.d.newFolders()).find((f) => f.path.toLowerCase() === want.toLowerCase()) : undefined;
          const branchStarters = dir ? await this.branchCommands.present(dir.path, starters.filter((x) => x.newBranch).map((x) => x.command)) : [];
          // `commands` : celles du dossier choisi quand il est donné — une amorce dont la commande y est déjà se lance sans branche.
          body = JSON.stringify({ commands: await this.actions.commands.list(dir ? dir.path : psString(s?.cwd)), shortcuts: this.cfg.ui.shortcuts ?? defaultShortcuts(), starters, branchStarters });
          break;
        }
        // `account` : le compte connecté sur CE poste, à comparer au compte attendu d'un dossier (`expects`).
        case '/api/folders': body = JSON.stringify({ folders: await this.d.newFolders(), account: this.d.accountNow(nowMs()).account?.email || null }); break;
        case '/api/tag-vocab': body = JSON.stringify(this.d.tagVocab()); break;
        case '/api/launcher/order': {                    // ordre au lanceur (détail d'un run) : Invoke-LauncherOrder
          const j = await payload();
          if (!isObjBody(j)) { status = 400; body = '{}'; break; }
          // Le cache est vidé APRÈS l'ordre : la commande dépose un fichier d'ordre (la nouvelle étape n'est écrite qu'à la
          // passe suivante du lanceur ; la vue lit l'ordre déposé en attendant), et une vue servie pendant qu'elle tourne
          // remettrait l'ancien état en cache.
          const done = await runLauncherOrder(j, process.env, this.cfg.modules.launcher);
          body = JSON.stringify(done);
          // Ordre accepté : retenu même si le lanceur reprend son fichier avant la vue suivante (Launcher.noteOrder).
          if (done.ok === true) { this.launcher.noteOrder(psString(pget(j, 'hd')), psString(pget(j, 'order'))); this.launcher.noteGiven(j, done); this.launcher.expectChange(); }
          else this.launcher.invalidate();
          break;
        }
        case '/api/launcher/ask': {                      // question complémentaire à un run terminé : la commande répond tout de suite, la session tourne à part
          const j = await payload();
          if (!isObjBody(j)) { status = 400; body = '{}'; break; }
          body = JSON.stringify(await runLauncherAsk(j, process.env, this.cfg.modules.launcher));
          this.launcher.invalidate();                    // le dossier de la question vient d'apparaître : la vue suivante le montre
          break;
        }
        case '/api/launcher/abandon-reason': {           // mot d'abandon (ou consigne du feu vert, kind: 'go') tiré du diagnostic : répond tout de suite, le modèle tourne à part
          const j = await payload();
          const hd = isObjBody(j) ? psString(pget(j, 'hd')) : '';
          if (!/^\d{1,9}$/.test(hd)) { status = 400; body = '{}'; break; }
          body = JSON.stringify(this.launcher.suggest ? this.launcher.suggest.get(hd, pget(j, 'kind') === 'go' ? 'go' : 'word') : { state: 'off' });
          break;
        }
        case '/api/launcher/standing': {                 // consigne de livraison d'UNE demande : posée ou retirée
          const j = await payload();
          if (!isObjBody(j)) { status = 400; body = '{}'; break; }
          body = JSON.stringify(this.launcher.setStanding(j));
          break;
        }
        case '/api/launcher/mode': {                     // réglage d'enchaînement du lanceur (ce qui part seul) : jamais à distance
          const j = await payload();
          if (!isObjBody(j)) { status = 400; body = '{}'; break; }
          body = JSON.stringify(await runLauncherMode(j, process.env, this.cfg.modules.launcher));
          this.launcher.invalidate();
          break;
        }
        case '/api/launcher/answer': {                   // réponse à une carte de questions de l'orchestrateur (cards.ts)
          const j = await payload();
          if (!isObjBody(j)) { status = 400; body = '{}'; break; }
          const r = await answerCard(j, process.env, this.cfg.modules.launcher);
          if (r.ok === true) this.launcher.noteGiven(j, r);
          if (r.ok === true || r.gone) { this.launcher.cards.drop(String((j as Record<string, unknown>).hd), String((j as Record<string, unknown>).card)); forgetHd(String((j as Record<string, unknown>).hd)); this.launcher.expectChange(); }
          body = JSON.stringify(r);
          break;
        }
        case '/api/new': {
          const j = await payload();
          if (!isObjBody(j)) { status = 400; body = '{}'; }
          else {
            // Identifiant fixé ici quand l'appelant n'en donne pas : la page le reçoit et sélectionne la session dès qu'elle apparaît.
            const sessionId = psString(pget(j, 'sessionId')).trim() || randomUUID();
            // `sd new --delegated` : une session lance de son propre chef, sous le mandat de délégation de la page
            // (delegation.ts) — refusé sans mandat ou sans place libre, toujours avec compte rendu à la mère.
            const delegated = pget(j, 'delegated') === true, mother = psString(pget(j, 'parent')).trim().toLowerCase();
            if (delegated) {
              const refused = !GUID.test(mother) || psString(pget(j, 'reportTo')).trim().toLowerCase() !== mother
                ? T('--delegated : la session qui lance doit être listée, et recevoir le compte rendu', '--delegated: the starting session must be listed, and get the report')
                : delegationRefusal(this.d.delegations.get(mother, nowMs()));
              if (refused) { body = JSON.stringify({ error: refused }); break; }
            }
            const error = await this.actions.newSession(psString(pget(j, 'cwd')), psString(pget(j, 'prompt')), psString(pget(j, 'model')), psString(pget(j, 'branch')), psString(pget(j, 'forkFrom')), pget(j, 'tags'), sessionId, psString(pget(j, 'name')));
            const draftId = psString(pget(j, 'draftId'));
            if (!error && draftId) this.d.drafts.remove(draftId);   // lancée depuis un brouillon : il a servi
            // `sd new --report` : la session lancée rendra compte à celle qui l'a lancée (report-back.ts).
            const reportTo = psString(pget(j, 'reportTo')).trim();
            if (!error && reportTo) this.reports.set(sessionId, reportTo, nowMs());
            // Filiation (lineage.ts) : la page range la fille sous sa mère.
            const parent = psString(pget(j, 'parent')).trim() || reportTo;
            if (!error && parent) this.d.lineage.set(sessionId, parent, nowMs());
            if (!error && parent) this.d.folders.copy(parent, sessionId, nowMs());   // la fille naît dans le dossier de sa mère
            if (!error && delegated) this.d.delegations.use(mother, sessionId, nowMs());
            body = JSON.stringify(error ? { error } : { error, sessionId });
          }
          break;
        }
        case '/api/draft-save': {                         // « Enregistrer en brouillon » du formulaire Nouvelle session
          const j = await payload();
          if (!isObjBody(j)) { status = 400; body = '{}'; } else body = JSON.stringify(this.d.drafts.save(j));
          break;
        }
        case '/api/launch-dismiss': {   // « lancée mais rien ne tourne » : signal écarté (launch-watch.ts)
          const j = await payload();
          if (!isObjBody(j)) { status = 400; body = '{}'; } else body = JSON.stringify({ dismissed: this.d.launches.dismiss(psString(pget(j, 'id'))) });
          break;
        }
        case '/api/draft-delete': {
          const j = await payload();
          if (!isObjBody(j)) { status = 400; body = '{}'; } else body = JSON.stringify({ removed: this.d.drafts.remove(psString(pget(j, 'id'))) });
          break;
        }
        case '/api/ack': {
          // « unseen=1 » : le geste inverse, pour UNE session nommée — elle redevient « à relire ».
          if (q.get('unseen')) { this.d.setUnseen(q.get('all') ? [] : [q.get('id') ?? '']); body = '{"ok":true}'; break; }
          const open = q.get('all') || knownPid ? await this.d.openSessions() : [];
          const ids = q.get('all') ? open.filter((s) => ieq(s.status, 'idle')).map((s) => s.sessionId)
            : knownPid ? open.filter((s) => Number(s.pid) === target).map((s) => s.sessionId) : [q.get('id') ?? ''];
          this.d.setSeen(ids); body = '{"ok":true}'; break;
        }
        case '/api/stop': stopAfter = true; body = '{"stopped":true}'; break;
        case '/api/test-busy':
          if (this.cfg.noBackground) { await sleep(Math.min(5000, parseIntZero(q.get('ms')))); body = '{"ok":true}'; } else { status = 404; body = '{}'; }
          break;
        default: status = 404; body = '{}';
      }
    } catch (e) {
      this.logError(`${path} : ${(e as Error).message}`);
      req.resume(); reply(res, 500, type, ''); return isAction;
    }
    req.resume();
    reply(res, status, type, body);
    if (stopAfter) void this.shutdown();
    return isAction;
  }
}

/** -not $j de PowerShell sur un corps JSON : null, faux, vide, 0, [] ⇒ 400. */
/** @($j.ids) : propriété absente ⇒ tableau vide (relevé sur le .ps1 : réouverture groupée sans ids ⇒ skipped 0). */
const arr = psArray;
/** [int]"0$x" ; lève (500) si ce n'est pas un entier, comme le .ps1. */
function parseIntZero(s: string | null): number { return psIntZero(s); }

/** Ce que la commande du module « flags » (et celle du module « tracking ») reçoit des sessions ouvertes avec terminal : dossier de lancement, worktree
 *  de travail, branche, pull request et ticket quand le serveur les connaît. PURE. */
export function flagsSessions(st: unknown): FlagsSession[] {
  const list = (st as { sessions?: unknown } | null)?.sessions;
  const out: FlagsSession[] = [];
  for (const x of Array.isArray(list) ? list as Record<string, unknown>[] : []) {
    if (!x || x.headless || typeof x.sessionId !== 'string') continue;
    const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
    const git = x.git as { branch?: unknown } | null | undefined, pr = Number(x.pr);
    out.push({ id: x.sessionId, cwd: str(x.cwd), workDir: str(x.wt), branch: str(git?.branch), pr: Number.isInteger(pr) && pr > 0 ? pr : null,
      prUrl: str(x.prUrl), prState: str((x.prInfo as { state?: unknown } | null | undefined)?.state), ticket: str(x.topicHd) });
  }
  return out;
}
