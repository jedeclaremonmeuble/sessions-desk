// Vue LANCEUR (module « launcher » : un orchestrateur externe, son dossier de données) — Get-Launcher, Get-LauncherAlerts,
// Invoke-LauncherAlerts, Get-LaunchFile, Add-RunInfo, Get-LaunchTitle du .ps1. Lecture seule.
import { execFile } from 'node:child_process';
import { appendFileSync, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { CardsFeed } from './cards.ts';
import { AbandonSuggest } from './abandon-suggest.ts';
import { claudeAskAsync } from './asks-judge.ts';
import type { Dashboard } from './state.ts';
import { launchMs, readClaudeUsage, readUsageRaw, roundHalfEven } from './usage.ts';
import { exists, isDir, leaf, netTrim, nowMs, psString, readHead, readJson, readTail, readText, setContent, setContentAtomic, splitPathParent } from './util.ts';
import { ntfsSort } from './state.ts';
import { T } from './i18n.ts';
import { runLive, runUsage } from './run-live.ts';
import { DROPPED_ACTIONS, heldOrders, publishesWait, requestView, sameAsOf, sameGroups, sameView, scopingOf, standingOffered, standingStep, withDroppedOrders, type DroppedAction, type DroppedOrder, type HeldOrder, type SameInfo, type SameLink, type Standing, type ViewWait } from './launcher-view.ts';
import { LauncherVersion, readVersions } from './launcher-versions.ts';
import { refusalCause, type RefusalCause } from './refusal-cause.ts';
import { OutsidePrs, prStateOf, prUrls } from './outside-prs.ts';
import { RequestOrigins, originOf } from './request-origins.ts';
import { run as runCmd } from './gitpr.ts';
import { lookupArgs, lookupCwd, ticketDoc, ticketIdOfRef, ticketPeople, ticketRef, type TicketsModule } from './tickets.ts';

type Obj = Record<string, unknown>;
const FILE_EXT = ['.md', '.html', '.json', '.png', '.patch', '.diff', '.txt', '.sql', '.log'];
/** Réglages et configuration MCP d'un run : ni listés, ni servis (ils peuvent porter des jetons). */
const HIDDEN_FILES = ['settings.json', 'mcp.json'];
// Sort-Object Name : comparaison de la culture courante, sans tenir compte de la casse.
const collator = new Intl.Collator(undefined, { sensitivity: 'accent' });

/** Ce que le lanceur dit d'un run : son `detail`, sinon la dernière ligne de sa session (`sessionDetail`, sans le
 *  marqueur en capitales qui l'ouvre — « OUTIL: VERDICT <demande> — »), sinon sa `reason`. Un run abandonné par sa
 *  propre session n'a que `sessionDetail` : lu seul, `detail` laissait sa ligne sans motif. '' sans rien. PURE. */
export function runSaid(r: Obj): string {
  const said = psString(r.sessionDetail).replace(/^[A-Z][A-Z-]*:\s*[A-Z-]+\s+\S+\s*[—–-]*\s*/, '');
  for (const s of [psString(r.detail), said, psString(r.reason)]) if (s.trim()) return s.trim().slice(0, 600);
  return '';
}
/** La réparation qu'un run a tentée après des contrôles en échec (`repair` du run) : son issue, ce qui l'a
 *  déclenchée (`reason`) et ce qu'elle a conclu (`detail`). null sans réparation. PURE. */
export function repairOf(o: unknown): { outcome: string; reason: string; detail: string } | null {
  if (o === null || typeof o !== 'object' || Array.isArray(o)) return null;
  const r = o as Obj, outcome = psString(r.status ?? r.sessionOutcome);
  return outcome ? { outcome, reason: psString(r.reason).trim().slice(0, 300), detail: psString(r.detail).trim().slice(0, 600) } : null;
}
/** Add-RunInfo : tout objet du state qui porte un runDir décrit un run. */
function addRunInfo(index: Map<string, Obj>, o: unknown): void {
  if (o === null || o === undefined || typeof o !== 'object') return;
  if (Array.isArray(o)) { for (const x of o) addRunInfo(index, x); return; }
  const r = o as Obj;
  if ('runDir' in r && r.runDir) {
    index.set(psString(r.runDir).toLowerCase(), {
      outcome: r.outcome ?? r.sessionOutcome ?? r.status ?? null, verdict: r.verdict ?? null, detail: runSaid(r), repair: repairOf(r.repair), ended: psString(r.status),
      minutes: r.minutes ?? r.sessionMinutes ?? null, costUsd: r.costUsd ?? null, turns: r.turns ?? null, sessionId: r.sessionId ?? null,
    });
  }
  for (const [k, v] of Object.entries(r)) if (k !== 'mcpServers' && typeof v !== 'string') addRunInfo(index, v);
}

// Une DEMANDE du lanceur est un ticket : son identifiant est numérique (le protocole du lanceur), sa référence et le nom
// de son dossier de runs s'écrivent par le module « tickets » (tickets.ts). Aucune forme de référence n'est écrite ici.
/** Identifiant d'une demande d'après le nom de son dossier de runs (« ABC-111111 » → « 111111 ») : lu par le motif du
 *  module « tickets », sinon par son gabarit `ref` (un motif plus étroit que les numéros réels — six chiffres quand le
 *  lanceur en est à sept — ne doit pas faire disparaître une demande) ; sans module, les chiffres de la fin du nom.
 *  null : ce dossier n'est pas celui d'une demande. PURE. */
export function requestIdOfDir(name: string, t: TicketsModule | null): string | null {
  const num = (s: string): boolean => /^\d{1,10}$/.test(s);
  if (!t) { const id = /(\d+)$/.exec(name)?.[1] ?? ''; return num(id) ? id : null; }
  const id = ticketIdOfRef(name, t); if (num(id)) return id;
  const [pre, post = ''] = t.ref.split('{id}') as [string, string?], n = name.trim(), low = n.toLowerCase();
  const mid = low.startsWith(pre.toLowerCase()) && low.endsWith(post.toLowerCase()) && n.length > pre.length + post.length ? n.slice(pre.length, n.length - post.length) : '';
  return num(mid) ? mid : null;
}
/** Titre d'une session qui est la conversation d'un run : le même que celui de la ligne du run dans la liste. PURE. */
export function runSessionTitle(hd: string, phase: string, title: unknown, tickets: TicketsModule | null): string {
  const t = typeof title === 'string' ? title.trim() : '';
  return `${ticketRef(hd, tickets)} · ${phase}${t ? ' — ' + t : ''}`;
}
/** Demande et phase d'un run d'après son dossier (…\runs\<demande>\<horodatage>[-<phase>]) ; null si ce n'en est pas un. PURE. */
export function runOfDir(dir: string, t: TicketsModule | null): { hd: string; phase: string } | null {
  const m = dir.match(/[\\/]([^\\/]+)[\\/]\d{8}-\d{6}(?:-([^\\/]+))?[\\/]?$/i);
  const hd = m ? requestIdOfDir(m[1]!, t) : null;
  return m && hd ? { hd, phase: m[2] ?? 'diagnostic' } : null;
}

/** Runs EN COURS que leur ligne de commande ne montre pas. Un lanceur qui tourne dans une autre session Windows (tâche
 *  planifiée) lance des `claude` dont la ligne de commande est illisible d'ici : le run restait « pas en cours », avec
 *  le statut brut `running` du lanceur à côté de l'attente de l'étape PRÉCÉDENTE (« PR à valider »).
 *  Un run que le lanceur déclare `running` est tenu pour vivant si un `claude` illisible a démarré depuis sa création
 *  (une minute de marge) — un process par run, du plus récent au plus ancien : un vieux run resté `running` après un
 *  plantage ne profite pas du process d'un run plus récent. PURE.
 *  `runs` : du plus récent au plus ancien. `blind` : dates de démarrage des `claude` illisibles (null = inconnue). */
export function declaredRunning<R extends { at: number; outcome?: unknown; running?: unknown }>(runs: R[], blind: (number | null)[]): R[] {
  const free = blind.slice().sort((a, b) => (b ?? Infinity) - (a ?? Infinity));
  const out: R[] = [];
  for (const r of runs) {
    if (r.running || !/^running$/i.test(psString(r.outcome))) continue;
    const i = free.findIndex((s) => s == null || s >= r.at - 60000);
    if (i < 0) continue;
    free.splice(i, 1); out.push(r);
  }
  return out;
}

function listDirs(dir: string): { name: string; full: string; mtime: number }[] {
  let names: string[]; try { names = ntfsSort(readdirSync(dir)); } catch { return []; }
  const out = [];
  for (const n of names) { const full = join(dir, n); try { const st = statSync(full); if (st.isDirectory()) out.push({ name: n, full, mtime: st.mtimeMs }); } catch { /* disparu */ } }
  return out;
}
function walkFiles(dir: string, name: string, acc: { full: string; mtime: number }[] = []): { full: string; mtime: number }[] {
  let names: string[]; try { names = readdirSync(dir); } catch { return acc; }
  for (const n of names) {
    const full = join(dir, n);
    let st; try { st = statSync(full); } catch { continue; }
    if (st.isDirectory()) walkFiles(full, name, acc);
    else if (n.toLowerCase() === name) acc.push({ full, mtime: st.mtimeMs });
  }
  return acc;
}
/** Taille d'un fichier ; -2 s'il a disparu ou n'en est pas un (jamais égale à une taille relevée). */
function fileSize(path: string): number { try { const st = statSync(path); return st.isFile() ? st.size : -2; } catch { return -2; } }
/** Durée de garde de la liste des fichiers d'un run qui ne tourne pas. */
const RUN_FILES_MS = 10 * 60000;
/** Une liste relevée moins de RUN_FILES_FRESH_MS après la dernière modification de son dossier n'est pas gardée : l'horloge
 *  du système de fichiers avance par pas (une quinzaine de millisecondes sous Windows, jusqu'à 2 s ailleurs), et un fichier
 *  ajouté dans le même pas que le relevé laisserait la date du dossier inchangée. */
const RUN_FILES_FRESH_MS = 2000;
function firstLine(path: string): string | null {
  try { for (const l of (readText(path) ?? '').replace(/^﻿/, '').split(/\r?\n/)) if (netTrim(l)) return l; } catch { /* illisible */ }
  return null;
}

/** Dossier de lancement d'un run, lu au début de son transcript (ligne « init » de `claude -p`, parmi les trois
 *  premières) ; null s'il n'y est pas. PURE. */
export function runCwd(head: string): string | null {
  for (const l of head.split('\n').slice(0, 3)) {
    const m = l.match(/"cwd":("(?:[^"\\]|\\.)*")/);
    if (!m) continue;
    try { const v = JSON.parse(m[1]!) as unknown; if (typeof v === 'string' && v) return v; } catch { /* ligne coupée */ }
  }
  return null;
}

export interface LaunchAlert { key: string; title: string; text: string; hd?: string }
/** Ce qu'attend l'utilisateur, par étape (titre des notifications « t'attend ») — $launchWaitFr du .ps1. */
const WAIT_FR: Record<string, string> = { 'pr-awaiting-approval': 'PR à valider', 'diagnosis-held': 'diagnostic posé, go attendu', 'diagnosis-failed': 'diagnostic en échec',
  'dev-abandoned': 'dev abandonné', 'pr-closed': 'PR fermée sans merge', 'deploy-failed': 'déploiement en échec', 'deploy-unknown': 'pas vu en production',
  'rollback-requested': 'rollback demandé' };

/** Ordres au lanceur depuis le détail d'un run — Get-LauncherOrderArgs du .ps1, à l'identique. La page ne
 *  fait que TAPER la commande du lanceur ; la commande refait ses gardes, dépose l'ordre et le relève. Texte libre
 *  derrière « -- » (jamais lu comme une option) ; merge seulement avec confirm === true ; abandon seulement avec son
 *  mot pour le demandeur. null = demande invalide. */
export function orderArgs(j: unknown): string[] | null {
  if (!j || typeof j !== 'object' || Array.isArray(j)) return null;
  const o = j as Obj;
  const hd = psString(o.hd), order = psString(o.order), text = psString(o.text).replace(/\s+/g, ' ').trim();
  if (!/^[1-9]\d{0,8}$/.test(hd) || text.length > 2000) return null;
  let a: string[] | null = null;
  switch (order) {
    case 'go': a = ['go', hd]; break;
    // Nouveau diagnostic de la demande, aussi quand aucun n'a abouti : la consigne, facultative, oriente la session.
    case 'rediag': a = ['rediag', hd]; break;
    case 'merge': {
      // « J'ai relu, livrer » (livraison refusée, commits ajoutés) : le sha relu, et lui seul, est adopté.
      const adopt = o.adoptHead === undefined || o.adoptHead === null ? '' : psString(o.adoptHead);
      if (o.confirm !== true || (adopt && !/^[0-9a-f]{40}$/.test(adopt))) break;
      a = adopt ? ['merge', hd, '--adopt-head', adopt] : ['merge', hd];
      break;
    }
    // Sujet sans intérêt : jamais sans le mot qui prévient le demandeur (c'est aussi le motif de l'abandon).
    case 'abandon': a = text ? ['abandon', hd, '--', text] : null; break;
    // Diagnostic sans rien à corriger : la même clôture, dite « sans correctif » — le mot prévient aussi le demandeur.
    case 'close': a = text ? ['abandon', hd, '--no-fix', '--', text] : null; break;
    // Demande satisfaite par un geste fait à la main, sans code : même relève, mais l'issue est « livré ». Sans
    // `announce === true`, la livraison n'est pas annoncée (le mot resterait une note, il ne devient pas public).
    case 'delivered': a = text ? ['abandon', hd, '--delivered', ...(o.announce === true ? [] : ['--no-announce']), '--', text] : null; break;
    // « Ce n'est pas la même panne » : la demande sort de son groupe, un feu vert donné ailleurs ne la clôt plus.
    case 'unlink': a = ['unlink', hd]; break;
    case 'review': a = ['review', hd]; break;
    case 'rework': a = ['rework', hd]; break;
    // Livraison refusée pour conflit : la résolution automatique du lanceur, relancée (il refuse s'il n'en connaît pas).
    case 'resolve': a = ['resolve', hd]; break;
    case 'recette-skip': a = ['recette', 'skip', hd]; break;
    case 'verdict': { const v = psString(o.value); a = ['ok', 'partiel', 'faux'].includes(v) ? ['verdict', hd, v] : null; break; }
    case 'decide': {
      const v = psString(o.value);
      if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(v)) break;
      a = ['decide', hd, v];
      const c = o.choices;
      if (c && typeof c === 'object' && !Array.isArray(c)) {
        for (const [q, opt] of Object.entries(c as Obj)) {
          const ov = psString(opt);
          if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/.test(q) || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/.test(ov)) { a = null; break; }
          a.push('--choice', `${q}=${ov}`);
        }
      }
      break;
    }
  }
  if (a && text && (order === 'go' || order === 'rediag' || order === 'verdict' || order === 'decide')) a.push('--', text);
  return a;
}

/** L'étape publiée d'une demande, telle que le lanceur l'écrit (texte JSON) ; vide : aucune. */
const stageRaw = (stages: Obj | null, hd: string): string => (stages && stages[hd] !== undefined && stages[hd] !== null ? String(stages[hd]) : '');

/** Réglages d'ENCHAÎNEMENT du lanceur que la page peut changer (ce qui part seul, ce qui attend l'utilisateur), et
 *  leurs valeurs. Chaque clé est une commande du lanceur (`dev relu`, `recette on`…). `dev merge` (une PR mergée sans
 *  relecture ni validation) n'en fait pas partie : il se règle à la main, sur le poste. */
export const LAUNCHER_MODES: Readonly<Record<string, readonly string[]>> = { dev: ['off', 'pr', 'relu'], recette: ['off', 'on'], rework: ['off', 'on'], triage: ['off', 'shadow', 'on'] };
/** Arguments de la commande d'un réglage : `{ key, value }` de la liste fermée, sinon null. PURE. */
export function modeArgs(j: unknown): string[] | null {
  if (!j || typeof j !== 'object' || Array.isArray(j)) return null;
  const key = (j as Obj).key, value = (j as Obj).value;
  if (typeof key !== 'string' || typeof value !== 'string' || !Object.hasOwn(LAUNCHER_MODES, key)) return null;
  return LAUNCHER_MODES[key]!.includes(value) ? [key, value] : null;
}
/** Change un réglage d'enchaînement : { ok, message } (ce que le lanceur dit du réglage) ou { error }. */
export function runLauncherMode(j: unknown, env: NodeJS.ProcessEnv = process.env, mod: { cli: string; python: string } | null = null): Promise<Obj> {
  return runLauncherCli(modeArgs(j), env, mod);
}

/** Dossier d'une QUESTION complémentaire posée à un run terminé (`<horodatage>-question`) : ce n'est pas un run de la
 *  demande — elle ne change ni son étape ni son run de tête — et la vue la range à part (`asks`). */
export const ASK_PHASE = 'question';
/** Au-delà, une question que son dossier dit « en cours » sans process reconnu est perdue (session interrompue). */
export const ASK_LOST_MS = 15 * 60000;
export const ASK_MAX = 4000;
/** Question complémentaire au run `run` (son dossier) de la demande `hd` : arguments de la commande du lanceur, qui
 *  refait ses gardes et répond tout de suite (la session tourne à part). Texte libre derrière « -- », retours à la
 *  ligne gardés. null = demande invalide. PURE. */
export function askArgs(j: unknown): string[] | null {
  if (!j || typeof j !== 'object' || Array.isArray(j)) return null;
  const o = j as Obj;
  const hd = psString(o.hd), run = psString(o.run), text = psString(o.text).replace(/\r\n/g, '\n').trim();
  // « Ajouter à la demande » : la réponse d'une question (son dossier) devient une note interne, posée par le lanceur.
  if (o.note !== undefined) { const note = psString(o.note); return /^[1-9]\d{0,8}$/.test(hd) && /^\d{8}-\d{6}-question$/.test(note) ? ['question-note', hd, note] : null; }
  if (!/^[1-9]\d{0,8}$/.test(hd) || !/^\d{8}-\d{6}(?:-[a-z]+(?:-[a-z]+)*)?$/.test(run) || !text || text.length > ASK_MAX) return null;
  return ['question', hd, '--run', run, '--', text];
}
/** Pose la question : { ok, message } ou { error } (1re ligne de la commande, qui dit le refus). */
export function runLauncherAsk(j: unknown, env: NodeJS.ProcessEnv = process.env, mod: { cli: string; python: string } | null = null): Promise<Obj> {
  return runLauncherCli(askArgs(j), env, mod);
}
/** Ce que la vue rend d'une question, lu dans son `question.json` (illisible : `status` « unknown »). `live` : un
 *  process tourne dans son dossier. Une question « en cours » sans process depuis `ASK_LOST_MS` est dite perdue. PURE. */
export function askOf(rec: unknown, at: number, live: boolean, now: number): Obj {
  const r = rec && typeof rec === 'object' && !Array.isArray(rec) ? (rec as Obj) : {};
  const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const said = psString(r.status), status = live ? 'running' : said === 'done' || said === 'failed' ? said : said === 'running' ? (now - at > ASK_LOST_MS ? 'lost' : 'running') : 'unknown';
  return { at, running: status === 'running', status, source: psString(r.source) || null, question: psString(r.question).slice(0, ASK_MAX), forked: r.forked === true,
    costUsd: num(r.costUsd), seconds: num(r.seconds), detail: psString(r.detail).slice(0, 300) || null, noted: !!psString(r.notedAt) };
}

/** Invoke-LauncherOrder : { ok, message } ou { error } (1re ligne de la commande, qui dit le refus). */
export function runLauncherOrder(j: unknown, env: NodeJS.ProcessEnv = process.env, mod: { cli: string; python: string } | null = null): Promise<Obj> {
  return runLauncherCli(orderArgs(j), env, mod);
}
function runLauncherCli(args: string[] | null, env: NodeJS.ProcessEnv, mod: { cli: string; python: string } | null): Promise<Obj> {
  if (!args) return Promise.resolve({ error: T('demande invalide', 'invalid request') });
  const cli = env.SD_LAUNCHER_CLI || mod?.cli || '';
  if (!cli) return Promise.resolve({ error: T('commande du lanceur non configurée (modules.launcher.cli)', 'launcher command not configured (modules.launcher.cli)') });
  if (!existsSync(cli)) return Promise.resolve({ error: T(`commande du lanceur introuvable (${cli})`, `launcher command not found (${cli})`) });
  return new Promise((done) => {
    let settled = false;
    // La commande répond en une seconde ; au-delà de 30 s on répond SANS tuer : l'ordre est peut-être déjà déposé.
    const t = setTimeout(() => { if (!settled) { settled = true; done({ error: T('le lanceur ne répond pas en 30 s — voir sa vue 🤖 avant de recommencer', 'the launcher did not answer within 30 s — check its 🤖 view before trying again') }); } }, 30000);
    execFile(env.SD_LAUNCHER_PYTHON || mod?.python || 'python', ['-X', 'utf8', cli, ...args], { cwd: dirname(cli), windowsHide: true, encoding: 'utf8', env: { ...env, PYTHONIOENCODING: 'utf-8' } },
      (err, stdout, stderr) => {
        clearTimeout(t); if (settled) return; settled = true;
        const lines = String(stdout ?? '').split(/\r?\n/).map((l) => l.trimEnd()).filter(Boolean);
        if (!err) { done({ ok: true, message: lines.join('\n') }); return; }
        if (lines[0]) { done({ error: lines[0].trim() }); return; }
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') { done({ error: T('lanceur injoignable : python introuvable', 'launcher unreachable: python not found') }); return; }
        const e = String(stderr ?? '').trim().split('\n');
        done({ error: e[e.length - 1]?.trim() || T('lanceur en échec', 'launcher failed') });
      });
  });
}

/** Livraison refusée parce que la PR a reçu des commits après les contrôles : ce qui est arrivé depuis, lu par la
 *  commande du lanceur `delivery-diff <hd>` (LECTURE SEULE, JSON sur la dernière ligne). Pas de cache : le sha montré doit être celui de la PR au moment de relire (D2). Get-LauncherDeliveryDiff. */
export function lookupDeliveryDiff(hd: string, env: NodeJS.ProcessEnv = process.env, mod: { cli: string; python: string } | null = null): Promise<Obj> {
  if (!/^[1-9]\d{0,8}$/.test(hd)) return Promise.resolve({ error: T('demande invalide', 'invalid request') });
  const cli = env.SD_LAUNCHER_CLI || mod?.cli || '';
  if (!cli) return Promise.resolve({ error: T('commande du lanceur non configurée (modules.launcher.cli)', 'launcher command not configured (modules.launcher.cli)') });
  if (!existsSync(cli)) return Promise.resolve({ error: T(`commande du lanceur introuvable (${cli})`, `launcher command not found (${cli})`) });
  return new Promise((done) => {
    execFile(env.SD_LAUNCHER_PYTHON || mod?.python || 'python', ['-X', 'utf8', cli, 'delivery-diff', hd], { cwd: dirname(cli), windowsHide: true, encoding: 'utf8', timeout: 60000, maxBuffer: 16 << 20, env: { ...env, PYTHONIOENCODING: 'utf-8' } },
      (err, stdout) => {
        const last = String(stdout ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).pop() ?? '';
        let v: unknown = null; try { v = JSON.parse(last); } catch { v = null; }
        if (v && typeof v === 'object' && !Array.isArray(v)) { done(v as Obj); return; }
        done({ error: err ? T('diff illisible : le lanceur a échoué (' + ((err as NodeJS.ErrnoException).code ?? 'erreur') + ')', 'diff unreadable: the launcher failed (' + ((err as NodeJS.ErrnoException).code ?? 'error') + ')') : T('diff illisible', 'diff unreadable') });
      });
  });
}

// ── La DEMANDE derrière un run (en-tête du détail) : demandeur, date, type, statut… lus par la commande de lecture des tickets du
// module « tickets » (`lookup`, LECTURE SEULE). Get-LauncherHd du .ps1.
// hdSummary est PURE : elle lit le contrat de lecture de tickets.ts (`ticketDoc`) et
// n'en garde que ce que le détail affiche (en-tête et échanges).
/** Texte gardé par échange (la commande coupe déjà à HD_TEXT_MAX) et nombre d'échanges gardés (les plus récents). */
export const HD_TEXT_MAX = 4000, HD_EXCHANGES_MAX = 80;
/** Texte d'une demande : fins de ligne unifiées, blancs de fin de ligne ôtés, trois sauts de ligne ou plus ramenés à
 *  deux, puis coupé à HD_TEXT_MAX en le signalant par « … ». */
function hdText(v: unknown): string {
  const t = psString(v).replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return t.length > HD_TEXT_MAX ? t.slice(0, HD_TEXT_MAX - 1) + '…' : t;
}
/** Un nombre d'éléments du contrat (clients liés, pièces jointes) : entier positif, sinon 0. */
const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 1 ? Math.floor(v) : 0);
/** Les échanges publiés d'une demande (`exchanges` du contrat de tickets.ts), du plus ancien au plus récent — PURE.
 *  Un brouillon n'en est pas un. */
export function hdExchanges(list: unknown, requester: string | null): Obj[] {
  if (!Array.isArray(list)) return [];
  const rows = (list as unknown[]).filter((i): i is Obj => !!i && typeof i === 'object' && !Array.isArray(i) && (i as Obj).draft !== true)
    .map((i) => {
      const text = hdText(i.text);
      const files = count(i.files);
      const date = typeof i.date === 'string' && i.date.trim() ? i.date.trim() : null;
      const author = i.requester === true && requester ? requester : (typeof i.author === 'string' && i.author.trim() ? i.author.trim() : null);
      return { id: typeof i.id === 'number' ? i.id : null, type: typeof i.type === 'string' ? i.type : null, date, author,
        requester: i.requester === true, teams: i.teams === true, files, text };
    })
    .filter((r) => r.text || r.files);
  rows.sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '') || (a.id ?? 0) - (b.id ?? 0));
  return rows.slice(-HD_EXCHANGES_MAX);
}
export function hdSummary(j: unknown): Obj | null {
  const t = ticketDoc(j); if (!t) return null;
  const s = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const id = typeof t.id === 'number' ? t.id : Number(psString(t.id));
  if (!Number.isInteger(id) || id <= 0) return null;
  const requester = s(t.requester);
  // La description ENTIÈRE, paragraphes gardés : la lire ne doit pas obliger à ouvrir le ticket.
  const desc = hdText(t.description);
  const teams = s(t.teamsUrl);
  // Les deux fils d'un ticket : sa discussion, et celui où ses questions en attente sont posées. Même garde d'adresse.
  const chat = (u: string | null): string | null => (u && u.startsWith('https://teams.microsoft.com/') ? u : null);
  return {
    hd: id, title: s(t.title), requester, createdAt: s(t.createdAt), status: s(t.status), priority: s(t.priority),
    assignee: s(t.assignee), kind: s(t.kind), domain: s(t.domain), severity: s(t.severity),
    // Les responsables du domaine (`people`, rôle `owner`) : qui répond du sujet, à côté de qui traite le ticket.
    owners: (ticketPeople(t.people) ?? []).filter((p) => p.role === 'owner').map((p) => p.name),
    clients: count(t.clients),
    teamsUrl: chat(teams), questionsUrl: chat(s(t.questionsUrl)),
    description: desc || null,
    exchanges: hdExchanges(t.exchanges, requester),
    // Les PR liées au ticket : une mergée dit la demande livrée hors du lanceur (outside-prs.ts).
    prs: prUrls(t.prs),
  };
}
const hdCache = new Map<string, { at: number; value: Obj }>();
/** Oublie la demande gardée : elle vient de changer d'ici (carte répondue), ses échanges sont à relire tout de suite. */
export function forgetHd(hd: string): void { hdCache.delete(hd); hdForgot.set(hd, nowMs()); if (hdForgot.size > 500) hdForgot.delete(hdForgot.keys().next().value!); }
/** Quand chaque demande a été oubliée : une lecture PARTIE AVANT (outside-prs.ts lit en arrière-plan) rend la demande
 *  d'avant la réponse — elle est rendue à qui l'a demandée, mais pas gardée. */
const hdForgot = new Map<string, number>();
/** Get-LauncherHd : { ...hdSummary } ou { error }. Cache 5 min (1 min sur une erreur) : l'en-tête se redessine toutes les 2 s. */
export function lookupHd(hd: string, env: NodeJS.ProcessEnv = process.env, tickets: TicketsModule | null = null): Promise<Obj> {
  if (!/^[1-9]\d{0,8}$/.test(hd)) return Promise.resolve({ error: T('demande invalide', 'invalid request') });
  const c = hdCache.get(hd);
  if (c && nowMs() - c.at < ('error' in c.value ? 60000 : 300000)) return Promise.resolve(c.value);
  // La commande de lecture du module « tickets » (tickets.ts) ; SD_LAUNCHER_TICKET_API (tests) la remplace par un script.
  const api = env.SD_LAUNCHER_TICKET_API || '';
  if (api && !existsSync(api)) return Promise.resolve({ error: T(`lecture des demandes introuvable (${api})`, `ticket reader not found (${api})`) });
  const args = api ? [env.SD_LAUNCHER_PYTHON || 'python', '-X', 'utf8', api, 'ticket', hd, '--max-chars', String(HD_TEXT_MAX)] : lookupArgs(hd, tickets);
  if (!args) return Promise.resolve({ error: T('lecture des tickets non configurée (modules.tickets.lookup)', 'ticket reading not configured (modules.tickets.lookup)') });
  const started = nowMs();
  return new Promise((done) => {
    execFile(args[0]!, args.slice(1), { cwd: lookupCwd(args), windowsHide: true, encoding: 'utf8', timeout: 20000, maxBuffer: 8 << 20, env: { ...env, PYTHONIOENCODING: 'utf-8' } },
      (err, stdout) => {
        let v: Obj | null = null;
        if (!err) { try { v = hdSummary(JSON.parse(String(stdout))); } catch { v = null; } }
        const value = v ?? { error: err ? T('demande illisible (hors périmètre du jeton, introuvable ou réseau)', 'ticket unreadable (outside the token scope, not found, or network)') : T('réponse illisible', 'unreadable answer') };
        if (!((hdForgot.get(hd) ?? 0) >= started)) hdCache.set(hd, { at: nowMs(), value });
        done(value);
      });
  });
}

/** Vue « demandes entières » : une demande qui attend l'utilisateur depuis moins longtemps que cela garde tous ses runs
 *  dans la vue, quelle que soit la fenêtre demandée — sinon elle quittait la liste à minuit, sa PR toujours à valider. */
export const WAIT_KEEP_MS = 7 * 86400000;
/** Après un ordre accepté (Launcher.expectChange) : durée pendant laquelle la vue ne se garde que ORDER_HOT_TTL_MS. */
export const ORDER_HOT_MS = 60000, ORDER_HOT_TTL_MS = 2000;
/** Journal de ce que l'utilisateur a DONNÉ depuis la page (ordres acceptés, cartes répondues) : durée et nombre gardés
 *  dans la vue, taille au-delà de laquelle le fichier est raccourci. */
export const GIVEN_KEEP_MS = 7 * 86400000, GIVEN_MAX = 200, GIVEN_FILE_MAX = 512 * 1024;
/** Une ligne du journal, bornée : ce qui a été demandé (jamais plus de 500 caractères de texte libre) et la première
 *  ligne de ce que le lanceur a répondu. null : rien à noter (demande ou ordre illisible). PURE. */
export function givenEntry(j: unknown, done: Obj, at: number): Obj | null {
  if (!j || typeof j !== 'object' || Array.isArray(j)) return null;
  const o = j as Obj, hd = psString(o.hd), cut = (v: unknown, n: number): string => psString(v).replace(/\s+/g, ' ').trim().slice(0, n);
  if (!/^[1-9]\d{0,8}$/.test(hd)) return null;
  const said = cut(psString(done.message ?? done.launcher).split(/\r?\n/)[0], 300);
  if (Array.isArray(o.answers)) {
    const answers = (o.answers as unknown[]).slice(0, 20).filter((a): a is Obj => !!a && typeof a === 'object' && !Array.isArray(a))
      .map((a) => ({ q: cut(a.questionId, 40), picked: (Array.isArray(a.selected) ? a.selected : []).slice(0, 10).map((v) => cut(v, 40)), other: cut(a.other, 500) }));
    return { at, hd, order: 'answer', card: cut(o.card, 60), answers, said };
  }
  const order = cut(o.order, 20);
  if (!/^[a-z][a-z-]{0,19}$/.test(order)) return null;
  // `auto` : ordre tapé par le serveur lui-même, sur une consigne de livraison de l'utilisateur.
  return { at, hd, order, value: cut(o.value, 40), text: cut(o.text, 500), adopt: !!o.adoptHead, said, ...(o.auto === true ? { auto: true } : {}) };
}

/** Une consigne de livraison et où elle en est : posée (`armed`, avec ce qu'elle attend dans `why`), ordre en train de
 *  partir (`firing`), partie (`fired`), refusée par le lanceur (`refused`), ou retirée d'office (`dropped`, `why`). */
export type StandingRec = Standing & { state: 'armed' | 'firing' | 'fired' | 'refused' | 'dropped'; why?: string; doneAt?: number; message?: string };
/** Pourquoi une consigne a été retirée d'office (texte de la notification). */
const STANDING_WHY: Record<string, string> = {
  expired: T('posée depuis plus de deux semaines sans suite', 'set more than two weeks ago with no follow-up'), closed: T('la demande est close', 'the request is closed'),
  delivered: T('la PR est livrée ou en livraison par une autre voie', 'the PR is shipped or shipping by another path'), dead: T('le développement est mort ou la PR fermée', 'the development is dead or the PR closed'),
  refused: T('une livraison a été refusée : la suite demande ta décision', 'a delivery was refused: what follows needs your decision'), 'pr-changed': T('la demande porte une autre PR que celle de la consigne', 'the request carries another PR than the one the order was set on'),
};

export class Launcher {
  readonly d: Dashboard;
  readonly root: string;
  readonly runs: string;
  /** Module « launcher » éteint : aucune route, aucune alerte. */
  readonly enabled: boolean;
  /** Cartes de questions adressées à l'opérateur (cards.ts) ; éteint sans `cardsApi`. */
  readonly cards: CardsFeed;
  /** Mot d'abandon proposé par un petit modèle à partir du dernier compte rendu (abandon-suggest.ts) ; null : éteint. */
  readonly suggest: AbandonSuggest | null;
  readonly #runRe: RegExp;
  readonly #busyRe: RegExp;
  /** Vue gardée 15 s, PAR FENÊTRE (heures) : la page en demande deux en alternance — 24 h pour la liste, 48 h ou 7 jours
   *  pour l'écran du lanceur — et une seule entrée faisait relire tout le dossier à chaque demande, dans la file qui
   *  sert chaque action. Quatre fenêtres au plus. */
  #cache = new Map<string, { at: number; value: Obj }>();
  /** Identifiant de session d'un run, lu au début de son transcript quand l'état du lanceur ne le donne pas. Il ne
   *  change pas : lu une fois par run. Pas encore écrit : relu seulement quand le transcript a changé de taille. */
  #sids = new Map<string, { size: number; sid: string | null }>();
  /** Dossier de lancement d'un run, lu de la même façon : il ne change pas non plus. Sa PRÉSENCE, elle, est revue à
   *  chaque vue (un `stat` par run terminé) : le worktree d'un dev peut être supprimé une fois le sujet clos. */
  #cwds = new Map<string, { size: number; cwd: string | null }>();
  /** Fichiers d'un run qui ne tourne pas, gardés tant que son dossier (date de modification) et son transcript (taille)
   *  n'ont pas bougé : un seul `stat` par run au lieu d'une lecture du dossier et d'un `stat` par fichier. Un fichier
   *  réécrit SUR PLACE sans que le transcript grandisse ne change ni l'un ni l'autre : la liste est donc relue au bout de
   *  RUN_FILES_MS, et sa taille affichée peut dater d'autant. Un dossier modifié à l'instant est relu à la vue suivante
   *  (RUN_FILES_FRESH_MS). */
  /** Cause d'un refus de livraison (refusal-cause.ts), par run de livraison : relue quand son journal d'étapes change. */
  #refusals = new Map<string, { mtime: number; cause: RefusalCause | null }>();
  #runFiles = new Map<string, { mtime: number; trSize: number; at: number; hasTr: boolean; files: { name: string; size: number }[]; use: ReturnType<typeof runUsage> }>();
  /** Compte les `invalidate()` : une vue commencée avant ne doit pas remplir le cache après. */
  #gen = 0;
  /** Ordres vus déposés ou passés d'ici, gardés le temps que le lanceur publie l'étape qui en découle (heldOrders). */
  #held = new Map<string, HeldOrder>();
  #titles = new Map<string, string>();
  /** Titre des sessions qui sont la conversation d'un run, par identifiant de session : la conversation d'un
   *  `claude -p` n'a ni titre généré ni titre posé, et rouverte dans un onglet elle ne montrait que le nom que
   *  Claude Code tire du dossier. Rempli à chaque vue (les alertes en lisent une par minute), gardé entre deux vues :
   *  une session rouverte reste titrée quand son run sort de la fenêtre. */
  #runTitles = new Map<string, string>();
  #alertAt = 0;
  #unknownStages = new Set<string>();
  /** PR liées aux demandes dans l'outil de tickets, et leur état sur GitHub (outside-prs.ts) : serveur principal
   *  seulement, et jamais sous --no-background (tests). null : éteint. */
  readonly #outside: OutsidePrs | null;
  /** Qui a ouvert chaque demande et quand (request-origins.ts), lus en tâche de fond : mêmes conditions. null : éteint. */
  readonly #origins: RequestOrigins | null;

  /** Flags d'une demande (module « flags »), posé par le serveur ; null : aucun relevé. */
  flagsOf: ((hd: string) => unknown) | null = null;
  /** Tableaux de suivi d'une demande (module « tracking »), posé par le serveur ; null : aucun relevé. */
  trackingOf: ((hd: string) => unknown) | null = null;
  #shown: string[] = [];
  /** Les demandes ouvertes de la dernière liste servie à la page, la plus récente d'abord ; vide avant elle. */
  shownRequests(): string[] { return this.#shown; }
  #shownAll: string[] = [];
  /** Toutes les demandes de la dernière liste servie à la page, livrées et closes comprises (module « tracking » : un
   *  tableau de suivi sert surtout après la livraison), la plus récente d'abord ; vide avant elle. */
  shownAllRequests(): string[] { return this.#shownAll; }

  /** Version du lanceur de ce poste et depuis quand elle tourne (ligne de signaux). */
  readonly version: LauncherVersion;

  constructor(d: Dashboard) {
    this.d = d;
    const mod = d.cfg.modules.launcher;
    this.enabled = !!mod;
    this.cards = new CardsFeed(mod, process.env, () => this.invalidate());
    this.root = mod?.root ?? join(d.cfg.temp, 'sessions-desk-sans-lanceur');
    this.runs = join(this.root, 'runs');
    this.version = new LauncherVersion(join(this.root, 'versions.json'), () => d.sf(`sessions-dashboard-launcher-version${d.cfg.suffix}.json`));
    this.suggest = mod && d.cfg.allowWrite && !d.cfg.noBackground && process.env.SD_ABANDON_SUGGEST !== '0'
      ? new AbandonSuggest(d.sf(`sessions-dashboard-abandon-suggest${d.cfg.suffix}.json`), (hd) => this.requestDir(hd),
        claudeAskAsync(process.env.SD_CLAUDE_EXE ?? 'claude', process.env.SD_ABANDON_MODEL ?? process.env.SD_ASK_MODEL ?? 'claude-haiku-5-5'))
      : null;
    // Un run en cours se reconnaît à sa ligne de commande : <dossier du lanceur>\runs\<demande>\<horodatage>…
    const base = basename(this.root).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    this.#runRe = new RegExp('\\\\' + base + '(\\\\runs\\\\[^\\\\"\\s]+\\\\\\d{8}-\\d{6}[^\\\\"\\s]*)', 'i');
    this.#busyRe = new RegExp(base + '\\\\runs', 'i');
    if (this.enabled) d.runTitle = (sid) => this.sessionTitle(sid);
    this.#outside = mod && d.cfg.primary && !d.cfg.noBackground
      ? new OutsidePrs(
        (hd) => lookupHd(hd, process.env, this.tickets).then((v) => (Array.isArray(v.prs) ? v.prs as string[] : null)),
        (url) => runCmd('gh', ['pr', 'view', url, '--json', 'state,mergedAt'], 60000).then((r) => (r.code === 0 && r.out ? prStateOf(r.out) : null)),
        () => this.invalidate())
      : null;
    this.#origins = mod && d.cfg.primary && !d.cfg.noBackground
      ? new RequestOrigins((hd) => lookupHd(hd, process.env, this.tickets).then(originOf), () => this.invalidate())
      : null;
  }
  /** Le module « tickets » en service (rechargé à chaud) : écriture des références, noms des dossiers de runs. */
  get tickets(): TicketsModule | null { return this.d.cfg.modules.tickets ?? null; }
  /** Référence d'une demande, pour un texte (notification, alerte, journal). */
  ref(hd: string): string { return ticketRef(hd, this.tickets); }
  /** Nom du dossier de runs de chaque demande, relevé à chaque vue (sans module « tickets », c'est la seule source). */
  #dirNames = new Map<string, string>();
  /** Dossier des runs d'une demande : nommé par sa référence (module « tickets ») ; sans module, celui qui porte cet
   *  identifiant, sinon l'identifiant seul. */
  requestDir(hd: string): string {
    const t = this.tickets; if (t) return join(this.runs, ticketRef(hd, t));
    if (!this.#dirNames.has(hd)) for (const x of listDirs(this.runs)) { const id = requestIdOfDir(x.name, null); if (id) this.#dirNames.set(id, x.name); }
    return join(this.runs, this.#dirNames.get(hd) ?? hd);
  }
  /** Titre de la session si elle est la conversation d'un run connu, sinon null. */
  sessionTitle(sessionId: string): string | null { return this.#runTitles.get(sessionId.toLowerCase()) ?? null; }
  #noteRunTitle(sid: unknown, hd: string, phase: string, title: unknown): void {
    if (typeof sid !== 'string' || !sid) return;
    if (this.#runTitles.size > 20000) this.#runTitles.clear();
    this.#runTitles.set(sid.toLowerCase(), runSessionTitle(hd, phase, title, this.tickets));
  }
  /** Après un ordre : la vue suivante relit l'état du lanceur (l'ordre qu'il vient de déposer, cf. #droppedOrders)
   *  au lieu du cache de 15 s. Une vue en cours de lecture (elle attend la liste des process) a lu l'état d'AVANT
   *  l'ordre : elle répond, mais ne remplit plus le cache — sinon la page gardait « PR à valider » et « Livrer la PR »
   *  jusqu'à 15 s après une livraison demandée. */
  invalidate(): void { this.#gen++; this.#cache.clear(); }
  /** Un ordre ou une réponse vient d'être accepté : le lanceur n'écrit ce qui en découle (run `go`, nouvelle étape)
   *  que quelques secondes APRÈS avoir répondu. La vue relue aussitôt par la page est donc encore celle d'avant, et
   *  le cache de 15 s la resservait d'autant : pendant ORDER_HOT_MS, une vue ne se garde que ORDER_HOT_TTL_MS. */
  expectChange(): void { this.#hotUntil = nowMs() + ORDER_HOT_MS; this.invalidate(); }
  #hotUntil = 0;
  /** Un ordre vient d'être passé d'ici (la commande a répondu) : le lanceur peut reprendre son fichier dans la seconde,
   *  avant toute vue — on le retient donc sans l'avoir vu, avec l'étape publiée à cet instant. */
  noteOrder(hd: string, order: string): void {
    const action = order.toLowerCase() as DroppedAction;
    if (!/^[1-9]\d{0,8}$/.test(hd) || !DROPPED_ACTIONS.includes(action)) return;
    const stages = ((readJson(join(this.root, 'stages.json')) as Obj | undefined)?.sent ?? null) as Obj | null;
    this.#held.set(`${hd}|${action}`, { order: { hd, action, at: nowMs() }, raw: stageRaw(stages, hd), goneAt: 0 });
  }
  get givenFile(): string { return this.d.sf(`sessions-dashboard-launcher-given${this.d.cfg.suffix}.jsonl`); }
  /** Un ordre accepté ou une carte répondue depuis la page : une ligne au journal, relue par la vue (`given`). Les
   *  ordres donnés ailleurs (carte du ticket, GitHub) n'y sont pas : la page les retrouve dans les runs. */
  noteGiven(j: unknown, done: Obj): void {
    const e = givenEntry(j, done, nowMs());
    if (!e) return;
    try {
      const file = this.givenFile;
      if (fileSize(file) > GIVEN_FILE_MAX) setContent(file, readTail(file, GIVEN_FILE_MAX / 4).join('\r\n'));
      appendFileSync(file, JSON.stringify(e) + '\r\n', 'utf8');
    } catch { /* journal facultatif : l'ordre, lui, est passé */ }
  }
  #given(now: number): Obj[] {
    const out: Obj[] = [];
    try {
      for (const l of readTail(this.givenFile, 256 * 1024)) {
        try { const e = JSON.parse(l) as Obj; if (e && typeof e.at === 'number' && now - e.at < GIVEN_KEEP_MS) out.push(e); } catch { /* ligne cassée */ }
      }
    } catch { /* pas de journal */ }
    return out.slice(-GIVEN_MAX).reverse();
  }
  // ── Consignes de livraison par demande (launcher-view.ts : standingStep). Gardées sur le poste ; le serveur principal
  // les suit dans sa boucle de fond et tape lui-même « merge <demande> » quand la PR est prête — une fois, jamais deux.
  get standingFile(): string { return this.d.sf(`sessions-dashboard-launcher-standing${this.d.cfg.suffix}.json`); }
  #standingRead(): Record<string, StandingRec> {
    try { const j = readJson(this.standingFile); return j && typeof j === 'object' && !Array.isArray(j) ? j as Record<string, StandingRec> : {}; } catch { return {}; }
  }
  #standingWrite(all: Record<string, StandingRec>): void { try { setContentAtomic(this.standingFile, JSON.stringify(all)); } catch { /* disque : la consigne reste celle d'avant */ } this.invalidate(); }
  /** Les consignes, pour la vue : les plus récentes d'abord. */
  standing(): StandingRec[] { return Object.values(this.#standingRead()).sort((a, b) => b.at - a.at); }
  /** Étape et attente d'une demande, lues dans le fichier d'étapes du lanceur. */
  #stageOf(hd: string): { stage: string | null; wait: ViewWait | null; closed: boolean } {
    const stages = ((readJson(join(this.root, 'stages.json')) as Obj | undefined)?.sent ?? null) as Obj | null;
    let g: Obj | null = null; try { g = stages && stages[hd] ? JSON.parse(String(stages[hd])) as Obj : null; } catch { g = null; }
    // Sujet abandonné : lu dans l'état du lanceur, qui le sait avant que son fichier d'étapes ne le dise.
    const rec = ((readJson(join(this.root, 'state.json')) as Obj | undefined)?.requests as Obj | undefined)?.[hd] as Obj | null | undefined;
    const dropped = !!rec?.abandoned && typeof rec.abandoned === 'object';
    if (!g) return { stage: null, wait: null, closed: dropped };
    return { stage: typeof g.stage === 'string' ? g.stage : null, closed: dropped || psString(g.waitingOn) === 'recap',
      wait: { stage: g.stage, waitingOn: g.waitingOn, prNumber: g.prNumber, refusalKind: g.deliverRefusedKind ?? null } };
  }
  /** Pose (`on`) ou retire la consigne d'une demande : { ok, standing } ou { error }. */
  setStanding(j: unknown, env: NodeJS.ProcessEnv = process.env): Obj {
    const o = (j && typeof j === 'object' && !Array.isArray(j) ? j : {}) as Obj, hd = psString(o.hd);
    if (!/^[1-9]\d{0,8}$/.test(hd) || typeof o.on !== 'boolean') return { error: T('demande invalide', 'invalid request') };
    const all = this.#standingRead();
    if (!o.on) { delete all[hd]; this.#standingWrite(all); return { ok: true, standing: null }; }
    if (!(env.SD_LAUNCHER_CLI || this.d.cfg.modules.launcher?.cli)) return { error: T('commande du lanceur non configurée (modules.launcher.cli) : la consigne ne pourrait pas livrer', 'launcher command not configured (modules.launcher.cli): the standing order could not ship') };
    const s = this.#stageOf(hd);
    if (s.closed || !standingOffered(s.stage, s.wait)) return { error: T('rien à livrer seul sur cette demande (déjà livrée, close, ou livraison refusée)', 'nothing to ship unattended on this request (already shipped, closed, or delivery refused)') };
    all[hd] = { hd, at: nowMs(), pr: Number(s.wait?.prNumber) || null, state: 'armed' };
    this.#standingWrite(all);
    return { ok: true, standing: all[hd] };
  }
  #standingAt = 0;
  #standingBusy = false;
  /** Boucle de fond du serveur principal : au plus une passe par 20 s, au plus UNE livraison par passe. La consigne est
   *  notée « en cours » AVANT de taper l'ordre : un serveur redémarré au milieu ne la rejoue pas. */
  async standingTick(notify: (title: string, text: string, hd?: string) => void, order: (j: unknown) => Promise<Obj> = (j) => runLauncherOrder(j, process.env, this.d.cfg.modules.launcher)): Promise<void> {
    const now = nowMs();
    if (this.#standingBusy || now - this.#standingAt < 20000) return;
    this.#standingAt = now;
    const all = this.#standingRead(); let changed = false;
    for (const [k, r] of Object.entries(all)) {
      // Ordre parti sans réponse connue (serveur arrêté au milieu) : jamais rejoué, dit tel quel.
      if (r.state === 'firing' && now - (r.doneAt ?? r.at) > 10 * 60000) { all[k] = { ...r, state: 'refused', doneAt: now, message: T('ordre de livraison parti, réponse du lanceur inconnue (serveur redémarré) : voir la demande', 'delivery order sent, launcher answer unknown (server restarted): check the request') }; changed = true; }
      else if (r.state !== 'armed' && r.state !== 'firing' && now - (r.doneAt ?? r.at) > GIVEN_KEEP_MS) { delete all[k]; changed = true; }
    }
    const armed = Object.values(all).filter((r) => r.state === 'armed');
    if (!armed.length) { if (changed) this.#standingWrite(all); return; }
    const v = await this.view(24, true);
    const runs = (Array.isArray(v.runs) ? v.runs : []) as Obj[], waiting = (Array.isArray(v.waiting) ? v.waiting : []) as Obj[], gone = new Set(((Array.isArray(v.abandoned) ? v.abandoned : []) as Obj[]).map((a) => psString(a.hd)));
    let fire: StandingRec | null = null;
    for (const r of armed) {
      const mine = runs.filter((x) => psString(x.hd) === r.hd), wait = (waiting.find((w) => psString(w.hd) === r.hd) ?? null) as ViewWait | null;
      const head = mine[0], stage = typeof head?.stage === 'string' && head.stage ? head.stage : null;
      const step = standingStep(r, { stage, wait, closed: gone.has(r.hd) || psString(head?.waitingOn) === 'recap', now,
        runs: mine.map((x) => ({ phase: psString(x.phase), at: Number(x.at) || 0, running: x.running, outcome: x.outcome, verdict: x.verdict })) });
      const pr = r.pr ?? (Number(wait?.prNumber) || null);
      if (step.act === 'drop') { all[r.hd] = { ...r, state: 'dropped', why: step.why, doneAt: now }; changed = true; notify(T(`Lanceur : consigne de livraison retirée — ${this.ref(r.hd)}`, `Launcher: standing delivery order removed — ${this.ref(r.hd)}`), STANDING_WHY[step.why] ?? step.why, r.hd); }
      else if (step.act === 'wait') { if (r.why !== step.why || r.pr !== pr) { all[r.hd] = { ...r, pr, why: step.why }; changed = true; } }
      else if (!fire) { fire = all[r.hd] = { hd: r.hd, at: r.at, pr, state: 'firing', doneAt: now }; changed = true; }
    }
    if (changed) this.#standingWrite(all);
    if (!fire) return;
    const hd = fire.hd; this.#standingBusy = true;
    // Détaché : la commande répond en une seconde, mais la boucle d'état ne l'attend jamais.
    void order({ hd, order: 'merge', confirm: true }).catch((e: unknown) => ({ error: (e as Error).message }) as Obj).then((done) => {
      const ok = done.ok === true, said = psString(done.message ?? done.error).split(/\r?\n/)[0]!.slice(0, 300);
      const cur = this.#standingRead();
      if (cur[hd]) cur[hd] = { ...cur[hd]!, state: ok ? 'fired' : 'refused', doneAt: nowMs(), message: said };
      this.#standingWrite(cur);
      if (ok) { this.noteOrder(hd, 'merge'); this.noteGiven({ hd, order: 'merge', auto: true }, done); }
      notify(ok ? T(`Lanceur : livraison lancée par ta consigne — ${this.ref(hd)}`, `Launcher: delivery started by your standing order — ${this.ref(hd)}`) : T(`Lanceur : consigne de livraison refusée — ${this.ref(hd)}`, `Launcher: standing delivery order refused — ${this.ref(hd)}`), said, hd);
    }).finally(() => { this.#standingBusy = false; });
  }

  get alertFile(): string { return this.d.sf(`sessions-dashboard-launch-alerts${this.d.cfg.suffix}.json`); }

  /** Get-LaunchTitle : titre de la PR (pr.md / pr-body.md), à défaut 1re phrase de result.md. */
  title(ticketDir: string): string | null {
    const c = this.#titles.get(ticketDir); if (c !== undefined) return c;
    let t: string | null = null;
    for (const pat of ['pr.md', 'pr-body.md', 'result.md']) {
      const f = walkFiles(ticketDir, pat).sort((a, b) => b.mtime - a.mtime)[0];
      if (!f) continue;
      const l = firstLine(f.full);
      if (l) { t = netTrim(l.replace(/^[#\s*]+/, '').replace(/\*\*/g, '')); if (t.length > 140) t = t.slice(0, 137) + '…'; break; }
    }
    if (t) this.#titles.set(ticketDir, t);
    return t;
  }

  async #claudeProcs(): Promise<{ pid: number; started: number | null; commandLine: string | null }[]> {
    try { return await this.d.driver.call('procs', { name: 'claude', commandLine: true }) as never; } catch { return []; }
  }
  #heartbeat(): number { try { const t = Date.parse((readText(join(this.root, 'heartbeat.stamp')) ?? '').trim()); return Number.isFinite(t) ? t : 0; } catch { return 0; } }

  /** Ordres déposés et pas encore pris : les fichiers `go/<action>-<demande>.json` que les commandes du lanceur
   *  déposent et que sa passe suivante efface. Moment de l'ordre : son champ `at`, à défaut la date du fichier. */
  #droppedOrders(): DroppedOrder[] {
    const dir = join(this.root, 'go'), out: DroppedOrder[] = [];
    let names: string[]; try { names = readdirSync(dir); } catch { return out; }
    for (const n of names) {
      const m = n.match(/^([a-z-]+)-([1-9]\d{0,8})\.json$/i);
      if (!m || !(DROPPED_ACTIONS as readonly string[]).includes(m[1]!.toLowerCase())) continue;
      const full = join(dir, n), o = readJson(full) as Obj | undefined;
      let at = launchMs(o?.at);
      if (!at) { try { at = statSync(full).mtimeMs; } catch { continue; } }   // repris entre-temps
      out.push({ hd: m[2]!, action: m[1]!.toLowerCase() as DroppedAction, at });
    }
    return out;
  }

  /** Get-Launcher. `whole` (la liste de la page) : des demandes ENTIÈRES — tous les runs de chaque demande retenue,
   *  même antérieurs à la fenêtre, et les demandes qui attendent l'utilisateur depuis moins de WAIT_KEEP_MS même si
   *  leur dernier run est sorti de la fenêtre. Sans lui (écran des runs) : les runs de la fenêtre, comme avant. */
  async view(hours: number, whole = false): Promise<Obj> {
    if (!isDir(this.runs)) return { present: false };
    const ck = `${hours}|${whole ? 1 : 0}`;
    const hit = this.#cache.get(ck);
    if (hit && nowMs() - hit.at < (nowMs() < this.#hotUntil ? ORDER_HOT_TTL_MS : 15000)) return hit.value;
    const now = nowMs(), gen = this.#gen;
    const st = readJson(join(this.root, 'state.json')) as Obj | undefined;
    const stagesRoot = readJson(join(this.root, 'stages.json')) as Obj | undefined;
    const stages = (stagesRoot?.sent ?? null) as Obj | null;
    const index = new Map<string, Obj>(); const titles = new Map<string, unknown>();
    // Cadrage ouvert depuis une demande (carte « Ouvrir un cadrage ») : le lanceur le note dans son état, pas dans l'étape.
    const scopings = new Map<string, string>();
    if (st && st.requests && typeof st.requests === 'object') for (const [k, v] of Object.entries(st.requests as Obj)) {
      titles.set(k, (v as Obj | null)?.title ?? null); addRunInfo(index, v);
      const sc = scopingOf((v as Obj | null)?.cadrages); if (sc) scopings.set(k, sc);
    }
    const live = new Map<string, { pid: number; started: number | null }>();
    const blind: (number | null)[] = [];
    for (const p of await this.#claudeProcs()) {
      if (!p.commandLine) { blind.push(p.started ?? null); continue; }
      const m = psString(p.commandLine).match(this.#runRe);
      if (m) live.set(join(this.root, m[1]!.replace(/^\\+/, '')).toLowerCase(), { pid: p.pid, started: p.started });
    }
    const openByPid = new Map<number, Obj>(); for (const s of await this.d.openSessions()) openByPid.set(Math.trunc(Number(s.pid)), s);
    const cut = now - hours * 3600000;
    // Une demande dont une carte attend l'opérateur garde son DERNIER run dans la vue, quel que soit son âge : la carte
    // se traite depuis le détail de ce run.
    const feed = this.cards.current();
    const carded = new Set(((Array.isArray(feed.cards) ? feed.cards : []) as Obj[]).map((c) => psString(c.hd)).filter(Boolean));
    // Demandes qui attendent l'utilisateur (c'est à lui d'agir, d'après le lanceur) depuis peu : gardées en entier.
    const awaited = new Set<string>();
    if (whole && stages) for (const [name, raw] of Object.entries(stages)) {
      try { const g = JSON.parse(String(raw)) as Obj; if (psString(g.waitingOn) === 'actor' && now - launchMs(g.since) < WAIT_KEEP_MS) awaited.add(name); } catch { /* étape illisible */ }
    }
    // Une demande sous consigne de livraison reste dans la vue : c'est sur ses runs que la consigne se décide.
    const standing = this.standing();
    if (whole) for (const r of standing) if (r.state === 'armed') awaited.add(r.hd);
    const runs: Obj[] = [];
    const asks: Obj[] = [];
    const tk = this.tickets;
    for (const t of listDirs(this.runs).filter((x) => { const id = requestIdOfDir(x.name, tk); if (id) this.#dirNames.set(id, x.name); return !!id && (x.mtime >= cut || carded.has(id) || awaited.has(id)); })) {
      const hd = requestIdOfDir(t.name, tk)!;
      if (!titles.get(hd)) titles.set(hd, this.title(t.full));
      const dirs = listDirs(t.full);
      const kept = carded.has(hd) ? dirs.map((x) => x.name).filter((n) => /^\d{8}-\d{6}/.test(n) && !n.endsWith('-' + ASK_PHASE)).sort().pop() ?? null : null;
      for (const d of dirs) {
        const m = d.name.match(/^(\d{8}-\d{6})(?:-(.+))?$/);
        if (!m) continue;
        const s = m[1]!;
        const at = Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(9, 11), +s.slice(11, 13), +s.slice(13, 15));
        const phase = m[2] ?? 'diagnostic';
        const key = d.full.toLowerCase(); const lv = live.get(key);
        if (phase === ASK_PHASE) {
          asks.push({ hd, dir: d.full.slice(this.runs.length + 1), answer: exists(join(d.full, 'answer.md')), ...askOf(readJson(join(d.full, 'question.json')), at, !!lv, now) });
          continue;
        }
        if (at < cut && !lv && d.name !== kept && !whole) continue;
        const trFile = join(d.full, 'transcript.jsonl');
        let kf = lv ? undefined : this.#runFiles.get(key);
        if (kf && (kf.mtime !== d.mtime || kf.at - kf.mtime < RUN_FILES_FRESH_MS || now - kf.at >= RUN_FILES_MS || kf.trSize !== (kf.trSize < 0 ? -1 : fileSize(trFile)))) kf = undefined;
        let names: string[] = []; if (!kf) try { names = readdirSync(d.full); } catch { /* disparu */ }
        let trSize = kf ? kf.trSize : -1;         // taille du transcript, relevée au passage
        const files = kf ? kf.files : names.map((n) => { try { const st2 = statSync(join(d.full, n)); if (n === 'transcript.jsonl' && st2.isFile()) trSize = st2.size; return st2.isFile() ? { name: n, size: st2.size } : null; } catch { return null; } })
          .filter((x): x is { name: string; size: number } => !!x && FILE_EXT.includes(extOf(x.name)) && !HIDDEN_FILES.includes(x.name.toLowerCase()) && x.size < 4 * 1024 * 1024)
          .sort((a, b) => rank(a.name) - rank(b.name) || collator.compare(a.name, b.name));
        const info = index.get(key);
        let sid = (info?.sessionId ?? null) as string | null;
        const known = sid ? undefined : this.#sids.get(key);
        if (known && (known.sid || known.size === trSize)) sid = known.sid;
        else if (!sid && trSize >= 0) {
          try { for (const l of (readHead(trFile, 256 * 1024) ?? '').split('\n').slice(0, 3)) { const mm = l.match(/"session_id":"([0-9a-f-]{36})"/i); if (mm) { sid = mm[1]!; break; } } } catch { /* illisible */ }
          if (this.#sids.size > 5000) this.#sids.clear();
          this.#sids.set(key, { size: trSize, sid });
        }
        // Run terminé dont le dossier de lancement a disparu : `claude --resume` n'a plus où s'ouvrir — la page grise
        // « Reprendre dans un onglet » au lieu de laisser le clic se faire refuser. Dossier inconnu : on ne dit rien.
        let cwdGone = false;
        if (sid && !lv && trSize >= 0) {
          let c = this.#cwds.get(key);
          if (!c || (!c.cwd && c.size !== trSize)) {
            let cwd: string | null = null;
            try { cwd = runCwd(readHead(trFile, 16 * 1024) ?? ''); } catch { /* illisible */ }
            if (this.#cwds.size > 5000) this.#cwds.clear();
            this.#cwds.set(key, c = { size: trSize, cwd });
          }
          cwdGone = !!c.cwd && !isDir(c.cwd);
        }
        const os = lv ? openByPid.get(lv.pid) : undefined;
        // Contexte et modèle : la session ouverte du run si on la retrouve, sinon son transcript (run terminé surtout).
        const hasTr = kf ? kf.hasTr : names.includes('transcript.jsonl');
        const use = os?.tokens && os?.model ? null : kf ? kf.use : hasTr ? runUsage(trFile) : null;
        if (!lv && !kf) {
          if (this.#runFiles.size > 5000) this.#runFiles.clear();
          this.#runFiles.set(key, { mtime: d.mtime, trSize, at: now, hasTr, files, use });
        }
        // stageDetail : ce que le lanceur dit de l'étape, même là où il ne publie pas d'attente (dev abandonné : le
        // motif de son refus n'était lisible nulle part, et un nouveau feu vert retombait dessus).
        let stage: unknown = null, conclusion: unknown = null, fixKinds: unknown = null, fixFlags: unknown = null, flagsOff: unknown = null, flagsOn: unknown = null, waitingOn: unknown = null, ask: unknown = null, techAnswer: unknown = null, sessionHandled: unknown = null, stageDetail: string | null = null, stageSince = 0;
        if (stages && stages[hd]) { try { const g = JSON.parse(String(stages[hd])) as Obj; stage = g.stage ?? null; stageSince = launchMs(g.since); conclusion = g.conclusion ?? null; fixKinds = g.fixKinds ?? null; fixFlags = g.fixFlags ?? null; flagsOff = g.flagsOff ?? null; flagsOn = g.flagsOn ?? null; waitingOn = g.waitingOn ?? null; ask = g.ask ?? null; techAnswer = g.techAnswer ?? null; sessionHandled = g.sessionHandled ?? null; stageDetail = typeof g.detail === 'string' && g.detail.trim() ? g.detail.trim().slice(0, 600) : null; } catch { stage = null; } }
        runs.push({ hd, title: titles.get(hd) ?? null, phase, at, dir: d.full.slice(this.runs.length + 1),
          running: !!lv, pid: lv?.pid ?? null, liveSessionId: os?.sessionId ?? null, tokens: os?.tokens ?? use?.tokens ?? null, model: os?.model ?? use?.model ?? null, reply: os ? os.reply ?? null : null,
          outcome: info?.outcome ?? null, verdict: info?.verdict ?? null, detail: info?.detail || null, repair: info?.repair ?? null, ended: info?.ended || null, minutes: info?.minutes ?? null, costUsd: info?.costUsd ?? null, turns: info?.turns ?? null,
          // Tags de l'étiqueteur, comme pour une session : la liste les affiche et la recherche les filtre.
          sessionId: sid, cwdGone, tags: sid ? this.d.sessionTags(sid) : null, files, stage, conclusion, fixKinds, fixFlags, flagsOff, flagsOn, waitingOn, ask, techAnswer, sessionHandled, stageDetail, stageSince, scoping: scopings.get(hd) ?? null,
          // Run en cours : ce qu'il fait maintenant, lu dans son transcript (pas d'écran à lire pour un claude -p).
          live: lv ? runLive(join(d.full, 'transcript.jsonl')) : null });
      }
    }
    // Titres des sessions de run : tous les runs que l'état du lanceur décrit (quel que soit leur âge), puis ceux de
    // la fenêtre, dont l'identifiant peut ne venir que du transcript.
    for (const [dir, info] of index) { const r = runOfDir(dir, tk); if (r) this.#noteRunTitle(info.sessionId, r.hd, r.phase, titles.get(r.hd)); }
    for (const r of runs) this.#noteRunTitle(r.sessionId, psString(r.hd), psString(r.phase), r.title);
    runs.sort((a, b) => (b.at as number) - (a.at as number));
    // Process illisible (autre session Windows) : pas de pid — on ne sait pas lequel est celui du run.
    for (const r of declaredRunning(runs as (Obj & { at: number })[], blind)) { r.running = true; r.live = runLive(join(this.runs, psString(r.dir), 'transcript.jsonl')); }
    const waiting: Obj[] = [];
    const sameLinks = new Map<string, SameLink[]>(), sameInfo = new Map<string, SameInfo>();
    if (stages) for (const [name, raw] of Object.entries(stages)) {
      let g: Obj; try { g = JSON.parse(String(raw)) as Obj; } catch { continue; }
      const stg = psString(g.stage);
      // Demandes liées par le diagnostic (`sameAs`) : lues pour TOUTES les demandes du fichier d'étapes, y compris
      // celles dont aucun run n'est dans la fenêtre — un groupe ne perd pas un membre parce qu'il est ancien.
      const links = sameAsOf(g.sameAs, name);
      if (links.length) sameLinks.set(name, links);
      sameInfo.set(name, { stage: stg || null, waitingOn: g.waitingOn, pr: !!g.prNumber });
      if (publishesWait(stg, g.waitingOn)) {
        waiting.push({ hd: name, title: titles.get(name) ?? this.title(join(this.runs, `${this.ref(name)}`)), stage: g.stage ?? null, waitingOn: g.waitingOn ?? null, detail: g.detail ?? null,
          prNumber: g.prNumber ?? null, prUrl: g.prUrl ?? null, since: launchMs(g.since),
          refusalKind: g.deliverRefusedKind ?? null, prHead: g.prHead ?? null,
          ...(g.deliverRefusedKind ? { refusal: this.#refusalOf(name, runs) } : {}) });
      }
    }
    waiting.sort((a, b) => (b.since as number) - (a.since as number));
    const shown = withDroppedOrders(waiting, heldOrders(this.#held, this.#droppedOrders(), (hd) => stageRaw(stages, hd), now));
    // La VUE de chaque run (launcher-view.ts) : l'étape qui fait foi, l'état du run, les gestes, le « à toi », la
    // couleur de la ligne et le bandeau de livraison — la page les affiche sans les recalculer. L'attente est celle
    // de la DEMANDE, quel que soit le run affiché ; `latest` : son dernier run (les runs sont triés du plus récent au
    // plus ancien).
    const waitByHd = new Map(shown.map((w) => [psString(w.hd), w]));
    // Sujets abandonnés : connus de l'état du lanceur avant que son fichier d'étapes ne le dise.
    const dropped = new Set<string>();
    for (const [name, rec] of Object.entries(((st?.requests ?? {}) as Obj))) { const a = (rec as Obj | null)?.abandoned; if (a && typeof a === 'object') dropped.add(name); }
    const seenHd = new Set<string>(), listed: string[] = [], listedAll: string[] = [];
    // Groupes de demandes de la même panne : l'état de chaque membre vient de son étape, de son abandon, de ses runs.
    const groups = sameLinks.size ? sameGroups(sameLinks) : null;
    const busy = new Set(runs.filter((r) => r.running).map((r) => psString(r.hd)));
    const sameInfoOf = (hd: string): SameInfo | null => {
      const i = sameInfo.get(hd);
      return i ? { ...i, abandoned: dropped.has(hd), running: busy.has(hd), outside: !!this.#outside?.merged(hd) } : dropped.has(hd) ? { stage: null, abandoned: true } : null;
    };
    for (const r of runs) {
      const hd = psString(r.hd), latest = !seenHd.has(hd); seenHd.add(hd);
      const outside = this.#outside?.merged(hd) ?? null;
      const view = requestView({ stage: typeof r.stage === 'string' && r.stage ? r.stage : null, wait: waitByHd.get(hd) ?? null,
        phase: psString(r.phase), running: !!r.running, outcome: r.outcome, verdict: r.verdict, at: r.at as number, latest, now,
        conclusion: r.conclusion, fixKinds: r.fixKinds, fixFlags: r.fixFlags, flagsOff: r.flagsOff, flagsOn: r.flagsOn, waitingOn: r.waitingOn, ask: r.ask, techAnswer: r.techAnswer, sessionHandled: r.sessionHandled, scoping: r.scoping, abandoned: dropped.has(hd), outside, since: r.stageSince });
      // Module « flags » : les flags de la demande, tels que la commande du poste les a lus ; rien sans relevé.
      const flags = this.flagsOf?.(hd) ?? null;
      // Module « tracking » : ses tableaux de suivi, de la même façon.
      const tracking = this.trackingOf?.(hd) ?? null;
      const same = groups ? sameView(groups.get(hd), sameInfoOf) : null;
      r.view = flags || tracking || same ? { ...view, ...(flags ? { flags } : {}), ...(tracking ? { tracking } : {}), ...(same ? { same } : {}) } : view;
      if (latest && !view.closed && view.band?.look !== 'prod') listed.push(hd);
      if (latest) listedAll.push(hd);
      // Qui a fait la demande, et quand : dit sur chaque ligne de l'écran des demandes. Lu une fois par demande ouverte ;
      // des demandeurs masqués (modules.launcher.hiddenRequesters) : aussi pour les closes et les livrées, à masquer de même.
      { const o = this.#origins?.of(hd) ?? null;
        if (o) { r.requester = o.requester; r.askedAt = o.askedAt; }
        else if (latest && this.#origins && (this.d.cfg.modules.launcher?.hiddenRequesters?.length || (!view.closed && view.band?.look !== 'prod'))) this.#origins.watch(hd); }
      // Rien de livré par le lanceur sur une demande ouverte : ses PR sont peut-être mergées par une autre voie.
      if (latest && this.#outside && view.band?.look === 'none' && view.closed !== 'dropped' && view.band.kind !== 'merged-outside') this.#outside.watch(hd);
      if (!view.known && view.stage && !this.#unknownStages.has(view.stage)) {
        this.#unknownStages.add(view.stage);
        process.stderr.write(`Lanceur : étape « ${view.stage} » inconnue de cette version (${this.ref(psString(r.hd))}) — affichée telle quelle, aucun geste proposé.\n`);
      }
    }
    // Décisions de la Tech en attente (tech_decision.py du lanceur) — Get-Launcher du .ps1, à l'identique : questions en
    // TEXTE JSON (la profondeur de sérialisation du .ps1 tronquerait leurs options).
    const decisions: Obj[] = [];
    for (const [name, rec] of Object.entries(((st?.requests ?? {}) as Obj))) {
      const d = (rec as Obj | null)?.techDecision as Obj | undefined;
      if (!d || !d.interaction) continue;
      decisions.push({ hd: name, title: titles.get(name) ?? null, kind: psString(d.kind), interaction: Math.trunc(Number(d.interaction)), since: launchMs(d.postedAt),
        questionsJson: JSON.stringify(Array.isArray(d.questions) ? d.questions : [d.questions]) });
    }
    decisions.sort((a, b) => (b.since as number) - (a.since as number));
    // Sujets abandonnés (ordre « abandon ») : la page le dit dans le détail du run et n'y propose plus d'ordre.
    // Abandon REFUSÉ (par l'outil de tickets ou par l'état de la demande à la relève) : le dernier, par demande — la page le dit
    // au lieu de laisser « abandon enregistré » et le geste d'avant. Le run `abandon` refusé porte lui-même son
    // échec (`abandonRefused[].runDir`, lu par addRunInfo).
    const abandoned: Obj[] = [], abandonRefused: Obj[] = [];
    for (const [name, rec] of Object.entries(((st?.requests ?? {}) as Obj))) {
      const a = (rec as Obj | null)?.abandoned as Obj | undefined;
      if (a && typeof a === 'object') abandoned.push({ hd: name, at: launchMs(a.at), motive: psString(a.motive).slice(0, 2000), noFix: a.noFix === true, delivered: a.delivered === true });
      const refused = (rec as Obj | null)?.abandonRefused;
      const last = Array.isArray(refused) ? refused[refused.length - 1] as Obj | undefined : undefined;
      if (last && typeof last === 'object') abandonRefused.push({ hd: name, at: launchMs(last.at), reason: psString(last.detail).slice(0, 300) });
    }
    const errors: Obj[] = [];
    for (const k of ['lastPassError', 'lastWait', 'lastPageError', 'lastRerunError', 'lastWakeError', 'lastReactionError']) {
      const e = st?.[k] as Obj | undefined;
      if (e && e.message) errors.push({ kind: k, message: psString(e.message), at: roundHalfEven(Number(e.at ?? 0) * 1000) });
    }
    errors.sort((a, b) => (b.at as number) - (a.at as number));
    if (whole) { this.#shown = listed; this.#shownAll = listedAll; }
    const v: Obj = { present: true, now, hours, heartbeat: this.#heartbeat(), quota: readClaudeUsage(this.d.cfg), errors,
      versions: readVersions(readJson(join(this.root, 'versions.json'))), runs, asks: asks.sort((a, b) => (a.at as number) - (b.at as number)), waiting: shown, decisions, abandoned, abandonRefused,
      given: this.#given(now), standing, cards: Array.isArray(feed.cards) ? feed.cards : [], cardsToken: psString(feed.token) || 'unknown', cardsError: feed.error ?? null,
      abandonReasons: this.d.cfg.modules.launcher?.abandonReasons ?? [],
      takeoverNote: this.d.cfg.modules.launcher?.takeoverNote ?? '',
      hiddenRequesters: this.d.cfg.modules.launcher?.hiddenRequesters ?? [],
      cost: roundHalfEven(runs.reduce((t, r) => t + (Number(r.costUsd ?? 0) || 0), 0), 2),
      triage: st?.triage ?? null, devMode: st?.devMode ?? null, recetteMode: st?.recetteMode ?? null, reworkMode: st?.reworkMode ?? null };
    if (gen === this.#gen) {
      this.#cache.delete(ck); this.#cache.set(ck, { at: nowMs(), value: v });
      if (this.#cache.size > 4) this.#cache.delete(this.#cache.keys().next().value!);
    }
    return v;
  }

  /** Get-LauncherAlerts : alertes que le lanceur déclencherait, sachant celles déjà signalées ($Seen). */
  async alerts(seen: Obj): Promise<LaunchAlert[]> {
    const alerts: LaunchAlert[] = [];
    if (!exists(this.runs)) return alerts;
    const now = nowMs();
    // 1. Arrêté : muet > 10 min sans run en cours, ou > 45 min de toute façon.
    const hb = this.#heartbeat();
    const busy = (await this.#claudeProcs()).some((p) => this.#busyRe.test(psString(p.commandLine)));
    const age = hb ? now - hb : 0;
    const down = !!hb && ((age > 10 * 60000 && !busy) || age > 45 * 60000);
    if (down && !seen.down) alerts.push({ key: 'down', title: 'Lanceur arrêté ?', text: `Aucun signe de vie depuis ${roundHalfEven(age / 60000)} min${busy ? ' (un run tourne pourtant)' : ', aucun run en cours'} — vérifier la tâche planifiée du lanceur.` });
    if (!down && seen.down) alerts.push({ key: '-down', title: 'Lanceur reparti', text: 'Il donne de nouveau signe de vie.' });
    // 2. Runs en échec.
    const st = readJson(join(this.root, 'state.json')) as Obj | undefined;
    if (st) {
      const index = new Map<string, Obj>();
      if (st.requests && typeof st.requests === 'object') for (const v of Object.values(st.requests as Obj)) addRunInfo(index, v);
      for (const [k, i] of index) {
        const o = `${psString(i.outcome)} ${psString(i.verdict)}`;
        if (!/fail|abandon|error|erreur|denied|refus|timeout|crash/i.test(o)) continue;
        if (seen[`run:${k}`]) continue;
        const lf = leaf(k); const hd = k.match(/hd-(\d+)/i)?.[1] ?? '?';
        const phase = lf.match(/^\d{8}-\d{6}-(.+)$/)?.[1] ?? 'diagnostic';
        const det = psString(i.detail);
        alerts.push({ key: `run:${k}`, title: `Lanceur : ${phase} en échec — ${this.ref(hd)}`, text: `${psString(i.outcome)}${i.verdict ? ` · ${psString(i.verdict)}` : ''}${netTrim(det) ? ' — ' + det.slice(0, Math.min(180, det.length)) : ''}` });
      }
    }
    // 3. Tickets passés « dev en échec ».
    const stages = ((readJson(join(this.root, 'stages.json')) as Obj | undefined)?.sent ?? null) as Obj | null;
    if (stages) for (const [name, raw] of Object.entries(stages)) {
      let g: Obj; try { g = JSON.parse(String(raw)) as Obj; } catch { continue; }
      if (psString(g.stage) !== 'dev-failed') continue;
      const key = `stage:${name}:${launchMs(g.since)}`; if (seen[key]) continue;
      // ÉCART VOULU : le .ps1 coupe le texte NETTOYÉ à la longueur du texte BRUT, et lève (aucune alerte de la passe)
      // dès qu'un détail de moins de 200 caractères contient des blancs répétés. Ici, coupe du texte nettoyé.
      const det = psString(g.detail).replace(/\s+/g, ' ');
      alerts.push({ key, title: `Lanceur : dev en échec — ${this.ref(name)}`, text: det.slice(0, Math.min(200, det.length)) });
    }
    // 3 ter. Une CARTE de questions attend l'opérateur (cards.ts) : une notification par carte, à la place du « t'attend »
    // de la même demande. Pas de fenêtre de 2 h : une carte ouverte est toujours à traiter, et n'est signalée qu'une fois.
    const feed = this.cards.current();
    const carded = new Set<string>();
    for (const c of (Array.isArray(feed.cards) ? feed.cards : []) as Obj[]) {
      const hd = psString(c.hd); if (!hd) continue;
      carded.add(hd);
      const key = `card:${hd}:${psString(c.id)}`; if (seen[key]) continue;
      const qs = Array.isArray(c.questions) ? (c.questions as Obj[]) : [];
      const first = psString(qs[0]?.question).replace(/\s+/g, ' ');
      // Carte que l'orchestrateur pose de lui-même après une livraison (`kind: flag`) : ce n'est pas une question
      // d'instruction, c'est la dernière étape — le titre de la notification le dit.
      // `kind: script` : même retour, pour un script livré dont la nouvelle version attend sa publication.
      const what = psString(c.kind) === 'flag' ? 'un flag reste à allumer en production' : psString(c.kind) === 'script' ? 'un script reste à publier' : psString(c.kind) === 'kpi' ? 'un tableau de suivi est proposé' : psString(c.kind) === 'setting' ? 'un réglage reste à poser en production' : qs.length > 1 ? qs.length + ' questions t’attendent' : 'une question t’attend';
      alerts.push({ key, hd, title: `Lanceur : ${this.ref(hd)} — ${what}`, text: first.slice(0, Math.min(200, first.length)) });
    }
    // 3 bis. Demande qui PASSE à une étape où c'est à l'utilisateur d'agir (waitingOn = actor) — cadrage L5. Seulement un passage
    // récent (< 2 h) ; exclues « dev en échec » (alerte 3) et « diagnostic écarté » (rien à décider).
    if (stages) for (const [name, raw] of Object.entries(stages)) {
      let g: Obj; try { g = JSON.parse(String(raw)) as Obj; } catch { continue; }
      const stg = psString(g.stage);
      if (psString(g.waitingOn) !== 'actor' || stg === 'dev-failed' || stg === 'diagnosis-skipped') continue;
      if (carded.has(name)) continue;   // une carte attend sur cette demande : c'est elle qui notifie (3 ter)
      const since = launchMs(g.since);
      if (!since || now - since > 2 * 3600000) continue;
      const key = `wait:${name}:${stg}:${since}`; if (seen[key]) continue;
      const det = psString(g.detail).replace(/\s+/g, ' ');
      alerts.push({ key, hd: name, title: `Lanceur : ${this.ref(name)} t'attend — ${WAIT_FR[stg] ?? stg}`, text: det.slice(0, Math.min(200, det.length)) });
    }
    // 4. Quota hebdomadaire ≥ seuil d'alerte (ui.quota.alert, 90 % par défaut) : une fois par compte et par période.
    try {
      const raw = readUsageRaw(this.d.cfg) as Record<string, Obj> | undefined;
      //    Même règle pour la limite propre à un modèle (limitsJson, « Fable ») : elle peut saturer avant la limite globale.
      for (const q of Object.values(raw ?? {})) {
        const reset = launchMs(q.weeklyResetsAt);
        if (reset && reset < now) continue;
        const when = reset ? ' ; remise à zéro le ' + formatLocal(reset) : '';
        const key = `quota:${psString(q.alias)}:${psDateString(q.weeklyResetsAt)}`;
        if ((Number(q.weeklyPct) || 0) >= this.d.cfg.ui.quota.alert && !seen[key]) {
          alerts.push({ key, title: `Quota Claude à ${psString(q.weeklyPct)} % — ${psString(q.alias)}`, text: `Quota de la semaine presque épuisé${when}.` });
        }
        let limits: unknown[] = [];
        try { if (q.limitsJson) { const p = JSON.parse(String(q.limitsJson)) as unknown; limits = Array.isArray(p) ? p : [p]; } } catch { limits = []; }
        for (const x of limits) {
          const l = (x ?? {}) as { percent?: unknown; scope?: { model?: { display_name?: unknown } } | null };
          const m = psString(l.scope?.model?.display_name); if (!m || (Number(l.percent) || 0) < 90) continue;
          const mkey = `quota:${psString(q.alias)}:${m}:${psDateString(q.weeklyResetsAt)}`; if (seen[mkey]) continue;
          alerts.push({ key: mkey, title: `Quota Claude ${m} à ${psString(l.percent)} % — ${psString(q.alias)}`, text: `Quota de la semaine du modèle ${m} presque épuisé${when}.` });
        }
      }
    } catch { /* comme le .ps1 */ }
    return alerts;
  }

  /** Invoke-LauncherAlerts : au plus une passe par minute ; notifie chaque alerte une fois. */
  async runAlerts(notify: (title: string, text: string, hd?: string) => void): Promise<void> {
    if (nowMs() - this.#alertAt < 60000) return;
    this.#alertAt = nowMs();
    const first = !exists(this.alertFile);
    const seen = (readJson(this.alertFile) ?? {}) as Obj;
    const alerts = await this.alerts(seen);
    // Plus de 3 « t'attend » dans la même passe (rafale du lanceur) : UNE notification qui les liste.
    const waits = alerts.filter((a) => a.key.startsWith('wait:') || a.key.startsWith('card:')); const burst = waits.length > 3;
    for (const a of alerts) {
      if (a.key === '-down') delete seen.down; else seen[a.key] = nowMs();
      if (burst && (a.key.startsWith('wait:') || a.key.startsWith('card:'))) continue;
      if (!first || a.key === 'down') notify(a.title, a.text, a.hd);
    }
    if (burst && !first) notify(`Lanceur : ${waits.length} demandes t'attendent`, waits.map((a) => this.ref(a.hd ?? '')).join(', '));
    if (alerts.length || first) { try { setContent(this.alertFile, JSON.stringify(seen)); } catch { /* idem */ } }
  }

  /** Pourquoi la dernière livraison de la demande a été refusée : l'étape en échec de son journal d'étapes et ce que
   *  dit la FIN du journal de ce contrôle (refusal-cause.ts). null : pas de run de livraison avec un journal d'étapes. */
  #refusalOf(hd: string, runs: Obj[]): RefusalCause | null {
    const r = runs.find((x) => psString(x.hd) === hd && x.phase === 'merge' && Array.isArray(x.files) && (x.files as { name: string }[]).some((f) => f.name === 'steps.json'));
    if (!r) return null;
    const dir = join(this.runs, psString(r.dir)), stepsFile = join(dir, 'steps.json');
    let mtime = 0; try { mtime = statSync(stepsFile).mtimeMs; } catch { return null; }
    const c = this.#refusals.get(dir);
    if (c && c.mtime === mtime) return c.cause;
    const names = (r.files as { name: string }[]).map((f) => f.name);
    const cause = refusalCause(readJson(stepsFile), names, (log) => readTail(join(dir, log), 128 * 1024));
    if (this.#refusals.size > 200) this.#refusals.clear();
    this.#refusals.set(dir, { mtime, cause });
    return cause;
  }

  /** Get-LaunchFile : fichier d'un run, en TEXTE BRUT ou en image ; chemin bloqué sous runs\. */
  file(rel: string): { status: number; type?: string; body?: Buffer } {
    const full = resolve(this.runs, rel);
    if (!full.toLowerCase().startsWith(this.runs.toLowerCase() + '\\')) return { status: 404 };
    let st; try { st = statSync(full); } catch { return { status: 404 }; }
    if (!st.isFile()) return { status: 404 };
    const ext = extOf(full);
    // Mêmes noms écartés que dans la liste : connaître le chemin ne suffit pas à les lire.
    if (!FILE_EXT.includes(ext) || HIDDEN_FILES.includes(leaf(full).toLowerCase())) return { status: 403 };
    const b = readFileSync(full);
    if (ext === '.png') return { status: 200, type: 'image/png', body: b };
    // Trop gros : le début, sauf pour un journal (.log), dont la FIN porte l'échec (erreurs du build, résumé des tests).
    const MAX = 2 * 1024 * 1024;
    if (b.length > MAX && ext === '.log') {
      const mb = Math.round(b.length / 1048576), from = b.indexOf(10, b.length - MAX) + 1;
      return { status: 200, type: 'text/plain; charset=utf-8', body: Buffer.concat([Buffer.from(T(`… début du journal coupé (${mb} Mo en tout) : voici sa fin.`, `… start of the log cut (${mb} MB in all): here is its end.`) + '\n'), b.subarray(from)]) };
    }
    return { status: 200, type: 'text/plain; charset=utf-8', body: b.length > MAX ? b.subarray(0, MAX) : b };
  }
}

function extOf(name: string): string { const n = leaf(name); const i = n.lastIndexOf('.'); return i > 0 || (i === 0 && n.length > 1) ? n.slice(i).toLowerCase() : ''; }
function rank(n: string): number { return /^result\.md/i.test(n) ? 0 : /^(review|verdict|findings|rework)/i.test(n) ? 1 : /\.png$/i.test(n) ? 3 : 2; }

/**
 * « "$($q.weeklyResetsAt)" » : ConvertFrom-Json en a fait un DateTime, interpolé au format invariant
 * « MM/dd/yyyy HH:mm:ss » (UTC pour une date en Z, heure locale pour un décalage). Les clés déjà signalées par le
 * serveur PowerShell historique (fichier d'alertes) restent ainsi reconnues.
 */
export function psDateString(v: unknown): string {
  if (typeof v !== 'string') return psString(v);
  const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/.exec(v.trim());
  if (!iso) return v;
  const t = Date.parse(v); if (!Number.isFinite(t)) return v;
  const d = new Date(t); const utc = iso[3] === 'Z';
  const p = (n: number): string => String(n).padStart(2, '0');
  if (!iso[3]) return `${v.slice(5, 7)}/${v.slice(8, 10)}/${v.slice(0, 4)} ${v.slice(11, 13)}:${v.slice(14, 16)}:${iso[1] ? v.slice(17, 19) : '00'}`;
  return utc ? `${p(d.getUTCMonth() + 1)}/${p(d.getUTCDate())}/${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`
    : `${p(d.getMonth() + 1)}/${p(d.getDate())}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
/** .LocalDateTime.ToString('ddd dd/MM HH:mm') dans la culture courante (« mer. 18/11 10:00 »). */
export function formatLocal(ms: number): string {
  const d = new Date(ms); const p = (n: number): string => String(n).padStart(2, '0');
  const ddd = new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(d);
  return `${ddd} ${p(d.getDate())}/${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
export { splitPathParent };
