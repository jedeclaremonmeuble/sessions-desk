// ACTIONS — portage de Invoke-Send, Invoke-Keys, Invoke-Focus, Invoke-Close, Invoke-CloseMany, Invoke-Relaunch,
// Invoke-Reopen, Invoke-ReopenMany, Invoke-New, Invoke-SendMany, Test-Closable. Mêmes garde-fous, mêmes messages.
// Elles passent toutes par la FILE unique (voir http.ts) : une à la fois, comme la boucle PowerShell.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import { run } from './gitpr.ts';
import { quotaDialog } from './blocked.ts';
import { screenMode } from './perm-mode.ts';

/** Sortie du mode plan : appuis sur Maj+Tab au plus (le cycle de Claude Code compte moins de modes que cela). */
const LEAVE_PLAN_MAX = 6;
import { draftHolds, promptDraft } from './prompt.ts';
import { isFromSession, isRelance } from './quiet.ts';
import { checkTag, Dashboard, type Session } from './state.ts';
import type { Scheduled } from './scheduled.ts';
import { agentsOf } from './bg-agents.ts';
import { workLeft } from './auto-close.ts';
import { BTW_EXPECT, BTW_KEYS, btwOpen } from './btw.ts';
import { addContent, GUID, ieq, isDir, netTrim, nowMs, psArray, psIntZero, psString, sleep } from './util.ts';
import { T } from './i18n.ts';
import { noteSend } from './reach.ts';
import { commandOf, Commands, defaultStarters } from './commands.ts';
import { baseRefOf, branchStarterOf } from './branch-commands.ts';
import { UNTRUSTED_REFUSED } from './trust.ts';

const KEY_NAMES = ['Enter', 'Esc', 'Up', 'Down', 'Left', 'Right', 'Tab', 'ShiftTab', 'Space', 'Backspace'];
const NOT_EMPTY = "l'invite de la session n'est pas vide (brouillon, menu ou dialogue ouvert)";
const NOT_GONE = "tapé dans l'invite de la session, mais pas parti : le texte y est resté — envoie-le ou vide l'invite depuis le panneau « Invite occupée »";
const notEmpty = (): string => T(NOT_EMPTY, 'the session prompt is not empty (draft, menu or dialog open)');
/** Refus d'envoi qui passe tout seul (brouillon dans l'invite, session revenue à une question) : à réessayer. */
export const sendLater = (err: string): boolean => err === notEmpty() || err.startsWith(T("la session n'est pas inactive", 'the session is not idle'));
const notGone = (): string => T(NOT_GONE, 'typed into the session prompt, but not sent: the text is still there — send it or clear the prompt from the "Prompt busy" panel');
/** « ; » sépare les commandes de wt.exe, même entre guillemets : un dossier qui en contient couperait la ligne en deux
 *  commandes. Ouvrir, rouvrir ou relancer une session dans un tel dossier est refusé. */
export const SEMICOLON_REFUSED = 'dossier refusé : son chemin contient « ; », que Windows Terminal lirait comme une seconde commande';
const semicolonRefused = (): string => T(SEMICOLON_REFUSED, 'folder refused: its path contains ";", which Windows Terminal would read as a second command');

/** Shells à l'invite desquels une reprise peut être tapée (nom du process → ligne : se replacer dans le dossier de
 *  la conversation, puis reprendre). Tout autre parent : la session reprend dans un nouvel onglet. */
export const SHELL_RESUME: Record<string, (cwd: string, resume: string) => string> = {
  pwsh: (cwd, resume) => `Set-Location -LiteralPath '${cwd.replace(/'/g, "''")}'; ${resume}`,
  powershell: (cwd, resume) => `Set-Location -LiteralPath '${cwd.replace(/'/g, "''")}'; ${resume}`,
  cmd: (cwd, resume) => `cd /d "${cwd}" && ${resume}`,
  zsh: (cwd, resume) => `cd ${shQuote(cwd)} && ${resume}`,
  bash: (cwd, resume) => `cd ${shQuote(cwd)} && ${resume}`,
  sh: (cwd, resume) => `cd ${shQuote(cwd)} && ${resume}`,
  dash: (cwd, resume) => `cd ${shQuote(cwd)} && ${resume}`,
  fish: (cwd, resume) => `cd ${shQuote(cwd)} && ${resume}`,
};
/** Les shells de Windows parmi ceux de SHELL_RESUME ; les autres sont ceux de macOS et de Linux. */
const WINDOWS_SHELLS = new Set(['pwsh', 'powershell', 'cmd']);
/** Texte entre apostrophes pour un shell POSIX : seule l'apostrophe est à fermer, échapper, rouvrir. */
export function shQuote(s: string): string { return `'${s.replace(/'/g, `'\\''`)}'`; }
/**
 * Commande de l'onglet qui change de compte Claude : la connexion de Claude Code lui-même (`claude auth login`), qui
 * ouvre le navigateur. `email` préremplit la page de connexion ; vide, le navigateur laisse choisir. Aucun jeton ne
 * passe par ici. Adresse refusée ⇒ null : elle entre dans une ligne de commande. Sous Windows l'onglet se ferme seul
 * quand la connexion a réussi (la page annonce le nouveau compte) ; un échec le laisse ouvert, message à l'écran. Pure.
 */
export const ACCOUNT_EMAIL = /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;
export function accountLoginScript(email: string, posix: boolean): string | null {
  if (email && (email.length > 254 || !ACCOUNT_EMAIL.test(email))) return null;
  const cmd = 'claude auth login' + (email ? ` --email '${email}'` : '');
  return posix ? cmd : `${cmd}; if ($? -and -not $LASTEXITCODE) { exit }`;
}
/** Le shell de l'utilisateur, hors de Windows : celui de l'environnement, sinon celui de son compte. */
function userShell(): string {
  if (process.env.SHELL) return process.env.SHELL;
  try { return userInfo().shell || '/bin/sh'; } catch { return '/bin/sh'; }
}

/** Nettoyage d'une ligne envoyée : ni saut de ligne, ni tabulation, ni caractère de contrôle. */
export function cleanLine(text: string): string { return text.replace(/[\r\n\t]+/g, ' ').replace(/[\x00-\x1f\x7f]/g, ''); }
/** Ligne prête à être tapée puis validée par Entrée. Une barre oblique inverse en fin de ligne est retirée : dans
 *  Claude Code, « \ » puis Entrée va à la ligne au lieu d'envoyer — le message resterait dans l'invite, qui refuserait
 *  ensuite tout envoi. */
export function submitLine(text: string): string { return netTrim(netTrim(cleanLine(text)).replace(/[\\\s]+$/, '')); }

function alive(pid: number): boolean { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; } }
async function waitExit(pid: number, ms: number): Promise<boolean> {
  const until = Date.now() + ms;
  while (Date.now() < until) { if (!alive(pid)) return true; await sleep(100); }
  return !alive(pid);
}
function kill(pid: number): void { try { process.kill(pid, 'SIGKILL'); } catch { /* déjà mort */ } }

/** Ligne de commande d'un shell que Sessions Desk a ouvert pour une session (#openTab, resumeTab). Seul un tel shell
 *  est fermé avec sa session : un terminal ouvert par l'utilisateur, où il a tapé `claude`, reste ouvert. */
export const OWN_TAB = /\s-NoExit\s+-(?:EncodedCommand\s|Command\s+"claude\s)/;

/** Menu « Select model » lu à l'écran : ses lignes numérotées, celle que le curseur « ❯ » désigne, et s'il offre
 *  « s to use this session only ». null : ce n'est pas ce menu. */
export interface ModelMenu { opts: { num: number; label: string }[]; cur: number; sessionOnly: boolean }
export function parseModelMenu(screen: string): ModelMenu | null {
  const L = screen.split('\n');
  let foot = -1;
  for (let i = L.length - 1; i >= Math.max(0, L.length - 12); i--) if (/\benter to (save|select|confirm|set)\b/i.test(L[i]!) && /esc to cancel/i.test(L[i]!)) { foot = i; break; }
  if (foot < 0) return null;
  const opts: ModelMenu['opts'] = []; let cur = -1;
  for (let i = Math.max(0, foot - 30); i < foot; i++) {
    const m = /^\s*(❯\s*)?(\d{1,2})\.\s+(\S.*?)\s*$/.exec(L[i]!);
    if (!m) continue;
    const num = Number(m[2]);
    if (num === 1) { opts.length = 0; cur = -1; }
    if (num !== opts.length + 1) continue;
    if (m[1]) cur = opts.length;
    opts.push({ num, label: m[3]!.split(/\s{2,}/)[0]!.replace(/\s*✔\s*$/, '').trim() });
  }
  if (opts.length < 2 || cur < 0) return null;
  return { opts, cur, sessionOnly: /\bs to use this session only\b/i.test(L[foot]!) };
}
/** La ligne du menu qui correspond au modèle demandé (« opus », « haiku »…) : la première dont le libellé le contient,
 *  hors ligne « Default » (elle désigne le réglage par défaut, pas un modèle). -1 : absent. */
export function pickModel(menu: ModelMenu, want: string): number {
  const w = want.trim().toLowerCase();
  return menu.opts.findIndex((o) => !/^default\b/i.test(o.label) && o.label.toLowerCase().includes(w));
}

export class Actions {
  readonly d: Dashboard;
  readonly commands: Commands;
  constructor(d: Dashboard) { this.d = d; this.commands = new Commands(d.cfg?.claude ?? ''); }
  /** Hors de Windows : un onglet est une fenêtre tmux (opération `tabs` du pilote) et ce qui s'y lance est un script
   *  sh. Sous Windows : un onglet Windows Terminal (opération `wt`) et une commande PowerShell. */
  posix = process.platform !== 'win32';
  /** Shell qui lance les sessions hors de Windows (voir #openPosix). */
  shell = userShell();
  /** « ; » dans un dossier : refusé sous Windows seulement (il couperait la ligne de commande de Windows Terminal). */
  #semi(p: string): boolean { return !this.posix && p.includes(';'); }
  get sentLog(): string { return this.d.sf('sessions-dashboard-sent.jsonl'); }
  async session(pid: number): Promise<Session | undefined> { return (await this.d.openSessions()).find((s) => Number(s.pid) === pid); }

  /** Invoke-Focus */
  async focus(pid: number): Promise<number> {
    let code = 2;
    try { code = await this.d.driver.call('focus', { pid }); } catch { /* pilote injoignable */ }
    const s = await this.session(pid);
    this.d.setSeen(s ? [s.sessionId] : []);
    return code;
  }

  /** Invoke-Send : session inactive, invite vide, une ligne ≤ 4 000 caractères, journalisé.
   *  Proposition COUPÉE à l'écran (elle finit par « … », Claude Code la tronque à la largeur du terminal) : son texte
   *  complet n'est lisible nulle part, on ne peut donc pas le taper. Elle est acceptée dans le terminal — Tab, puis
   *  Entrée — après la même revérification : ce qui est à l'écran est encore exactement ce que la page a montré.
   *  allowBusy : MESSAGE EN FILE — une session au travail garde son invite vide et active ; Claude Code met en file
   *  ce qu'on y tape. Réponse à une session seulement (ni message groupé, ni proposition).
   *  auto : proposition lancée par le serveur (auto-launch.ts) — journalisée comme telle, et la réponse ne passe pas
   *  « vue » : personne ne l'a lue.
   *  guessed : PROPOSITION DE REPLI du juge (asks-judge.ts), tapée comme un texte — rien n'est à l'écran. Elle ne part
   *  que si elle est encore celle du verdict courant : un tour fini entre-temps l'a périmée.
   *  kept : PROPOSITION GARDÉE (kept-suggestion.ts), effacée de l'écran par une commande locale : tapée comme un texte,
   *  si elle est encore celle du tour. Coupée (« … »), sa fin est inconnue : jamais tapée. */
  async send(pid: number, text: string, suggested = false, allowBusy = false, auto = false, guessed = false, kept = false): Promise<string | null> {
    const line = submitLine(text);
    if (!line) return T('message vide', 'empty message');
    if (line.length > 4000) return T('message trop long (4 000 caractères au plus)', 'message too long (4,000 characters max)');
    const sess = await this.session(pid);
    if (!sess) return T('session introuvable', 'session not found');
    const queued = allowBusy && !suggested && !guessed && !kept && ieq(sess.status, 'busy');
    if (!ieq(sess.status, 'idle') && !ieq(sess.status, 'shell') && !queued) return T(`la session n'est pas inactive (statut ${psString(sess.status)})`, `the session is not idle (status ${psString(sess.status)})`);
    if (guessed && submitLine((sess as { askVerdict?: { reply?: string } | null }).askVerdict?.reply ?? '') !== line) return T("la proposition n'est plus d'actualité", 'the suggestion is out of date');
    if (kept && submitLine(psString((sess as { keptSuggestion?: unknown }).keptSuggestion)) !== line) return T("la proposition n'est plus d'actualité", 'the suggestion is out of date');
    if (kept && line.endsWith('…')) return T("proposition coupée, sa fin n'est plus à l'écran : complète-la avant l'envoi", 'the suggestion is cut off and its end is no longer on screen: complete it before sending');
    if (suggested) {
      let cur: string | null = null;
      try { cur = await this.d.driver.call('suggestion', { pid }); } catch { /* idem */ }
      if (!cur) return T("plus de proposition à l'écran", 'no suggestion on screen anymore');
      if (cur !== line) return T("la proposition a changé à l'écran", 'the suggestion changed on screen');
    }
    const cut = suggested && line.endsWith('…');
    let code = 2;
    try { code = cut ? await this.d.driver.call('sendKeys', { pid, items: ['\u0001Tab', '\u0001Enter'] }) : await this.d.driver.call('send', { pid, line }); } catch { /* inaccessible */ }
    // Série de refus « console inaccessible » (reach.ts) : l'état la porte, la surveillance l'annonce.
    { const fails = this.d.sendFails as Dashboard['sendFails'] | undefined, f = noteSend(fails?.get(pid), code, nowMs()); if (f) fails?.set(pid, f); else fails?.delete(pid); }   // absent d'un tableau de bord de test
    addContent(this.sentLog, JSON.stringify({ at: nowMs(), pid, sessionId: sess.sessionId, title: sess.title, code, text: line, suggested, queued, ...(auto ? { auto: true } : {}), ...(guessed ? { guessed: true } : {}), ...(kept ? { kept: true } : {}), ...(cut ? { cut: true } : {}), ...(commandOf(line) ? { command: commandOf(line) } : {}) }));
    // Une relance du veilleur n'est pas toi : elle ne marque pas « vue » une réponse que tu n'as pas encore lue.
    if (code === 0) {
      // « Envoyé » se vérifie : si le texte est encore dans l'invite, il n'est pas parti (Entrée lue comme un collage,
      // caractère qui change le sens d'Entrée…). Le dire tout de suite, plutôt qu'un refus incompris au message suivant.
      if (!cut && await this.stuck(pid, line)) {
        addContent(this.sentLog, JSON.stringify({ at: nowMs(), pid, sessionId: sess.sessionId, title: sess.title, code: 6, text: line, notGone: true }));
        return notGone();
      }
      if (!commandOf(line)) this.d.dropSuggestion?.(pid, psString(sess.sessionId));   // une commande « / » laisse le tour en place
      if (!auto && !isRelance(line) && !isFromSession(line)) this.d.setSeen([sess.sessionId]);   // ni le veilleur ni une autre session ne sont toi
      return null;
    }
    return code === 5 ? notEmpty() : T('console de la session inaccessible', 'session console unreachable');
  }

  /** Délai laissé à l'invite pour se vider après Entrée, avant de la relire. */
  settleMs = 400;
  /** Délai de plus laissé à une commande « / » restée dans l'invite pour finir de s'exécuter, et pas entre deux relectures. */
  commandSettleMs = 4000;
  recheckMs = 400;
  /** Le texte tapé est-il resté dans l'invite ? Écran illisible ou invite absente : on ne conclut pas. */
  async stuck(pid: number, line: string): Promise<boolean> {
    await sleep(this.settleMs);
    // Une commande « / » s'exécute AVANT que l'invite se vide : « /reload-plugins » y reste une seconde ou deux, le temps
    // de recharger. La relire jusqu'à `commandSettleMs` avant de conclure ; un message ordinaire se vide tout de suite.
    const until = Date.now() + (commandOf(line) ? this.commandSettleMs : 0);
    for (;;) {
      let scr: unknown = null;
      try { scr = await this.d.driver.call('read', { pid }); } catch { /* idem */ }
      if (typeof scr !== 'string' || !draftHolds(promptDraft(scr, null), line)) return false;
      if (Date.now() >= until) break;
      await sleep(this.recheckMs);
    }
    // Curseur resté juste après « ❯ » : rien n'est tapé dans l'invite, ce qu'on y lit est une proposition de prompt.
    let sg: unknown = null;
    try { sg = await this.d.driver.call('suggestion', { pid }); } catch { /* idem */ }
    return !(typeof sg === 'string' && sg);
  }

  /** Invoke-Keys : réponse à un dialogue d'une session qui ATTEND ; l'option visée est relue à l'écran juste avant.
   *  Session INACTIVE : accepté aussi, pour débloquer une invite occupée (texte resté, menu) ou un dialogue ouvert
   *  hors attente — mais seulement avec un texte à retrouver à l'écran (expect) : jamais de touche à l'aveugle.
   *  `also` : les lignes de la QUESTION affichée à la personne. L'option seule ne suffit pas — « 1. A » ou « 1. Yes »
   *  se lit à l'identique sur la question suivante : chacune de ces lignes doit encore être à l'écran. */
  async keys(pid: number, keys: unknown, expect: string, also: unknown = null): Promise<string | null> {
    const lines = psArray(also).filter((x): x is string => typeof x === 'string' && !!x.trim() && x.length <= 300).slice(0, 12);
    const items: string[] = []; let len = 0;
    for (const raw of psArray(keys)) {
      const k = (raw && typeof raw === 'object' ? raw : {}) as { k?: unknown; t?: unknown };
      if (k.k) { const name = psString(k.k); if (!KEY_NAMES.includes(name)) return T('touche inconnue', 'unknown key'); items.push('\u0001' + name); }
      else if (k.t !== null && k.t !== undefined) { const t = cleanLine(psString(k.t)).replace(/\\+$/, ''); if (t) { items.push(t); len += t.length; } }
    }
    if (!items.length) return T('rien à envoyer', 'nothing to send');
    if (items.length > 20 || len > 4000) return T('trop de touches ou texte trop long', 'too many keys or text too long');
    const sess = await this.session(pid);
    if (!sess) return T('session introuvable', 'session not found');
    const unblock = !!expect && (ieq(sess.status, 'idle') || ieq(sess.status, 'shell'));
    // Aparté « /btw » ouvert par-dessus un tour en cours : le fermer ou faire défiler sa réponse, cadre revérifié à l'écran.
    const aside = expect === BTW_EXPECT && ieq(sess.status, 'busy') && items.every((x) => BTW_KEYS.some((k) => x === '\u0001' + k));
    if (!ieq(sess.status, 'waiting') && !unblock && !aside) return T(`la session n'attend plus de réponse (statut ${psString(sess.status)})`, `the session is no longer waiting for an answer (status ${psString(sess.status)})`);
    if (expect || lines.length) {
      let scr: unknown = null;
      try { scr = await this.d.driver.call('read', { pid }); } catch { /* idem */ }
      if (aside && (typeof scr !== 'string' || !btwOpen(scr))) return T("l'aparté /btw n'est plus ouvert à l'écran", 'the /btw side question is no longer open on screen');
      if (expect && (typeof scr !== 'string' || !scr.includes(expect))) return T(`le dialogue a changé : « ${expect} » n'est plus à l'écran`, `the dialog changed: "${expect}" is no longer on screen`);
      if (typeof scr !== 'string' || lines.some((l) => !scr.includes(l))) return T("le dialogue a changé : la question affichée n'est plus celle à l'écran", 'the dialog changed: the question shown is no longer the one on screen');
    }
    let code = 2;
    try { code = await this.d.driver.call('sendKeys', { pid, items }); } catch { /* idem */ }
    addContent(this.sentLog, JSON.stringify({ at: nowMs(), pid, sessionId: sess.sessionId, title: sess.title, code, keys: items.map((x) => x.replaceAll('\u0001', '#')), expect }));
    if (code === 0) { this.d.setSeen([sess.sessionId]); return null; }
    return code === 3 ? T('touche inconnue', 'unknown key') : T('console de la session inaccessible', 'session console unreachable');
  }

  /** INTERROMPRE LE TOUR EN COURS : la touche Échap, comme dans le terminal. Seulement quand l'écran montre la ligne
   *  d'activité de Claude Code (« esc to interrupt » en pied, Dashboard.screenIdle) : un statut busy périmé, une session
   *  inactive ou un dialogue ouvert (où Échap annulerait autre chose) sont refusés. Une seule Échap : la seconde, une
   *  fois le tour arrêté, viderait l'invite. */
  async interrupt(pid: number): Promise<string | null> {
    const sess = await this.session(pid);
    if (!sess) return T('session introuvable', 'session not found');
    if (ieq(sess.status, 'waiting')) return T('la session attend une réponse : réponds au dialogue ou ferme-le par Échap', 'the session is waiting for an answer: answer the dialog or close it with Esc');
    let scr: unknown = null;
    try { scr = await this.d.driver.call('read', { pid }); } catch { /* idem */ }
    if (typeof scr !== 'string') return T('console de la session inaccessible', 'session console unreachable');
    if (Dashboard.screenIdle(scr)) return T('la session ne travaille pas : rien à interrompre', 'the session is not working: nothing to interrupt');
    let code = 2;
    try { code = await this.d.driver.call('sendKeys', { pid, items: ['Esc'] }); } catch { /* idem */ }
    addContent(this.sentLog, JSON.stringify({ at: nowMs(), pid, sessionId: sess.sessionId, title: sess.title, code, keys: ['#Esc'], interrupt: true }));
    return code === 0 ? null : T('console de la session inaccessible', 'session console unreachable');
  }

  /** CHANGER DE MODE DE PERMISSION : Maj+Tab, comme dans le terminal (normal → modifications acceptées → plan…). Session
   *  inactive ou au travail seulement : dans un dialogue, Maj+Tab ferait autre chose. Rend le mode lu au pied de l'écran
   *  juste après (perm-mode.ts), null s'il n'a pas pu être relu. */
  async cycleMode(pid: number): Promise<{ error: string | null; mode: string | null }> {
    const sess = await this.session(pid);
    if (!sess) return { error: T('session introuvable', 'session not found'), mode: null };
    if (!ieq(sess.status, 'idle') && !ieq(sess.status, 'busy')) return { error: ieq(sess.status, 'waiting') ? T('la session attend une réponse : réponds d’abord au dialogue', 'the session is waiting for an answer: answer the dialog first') : T(`pas de changement de mode dans cet état (statut ${psString(sess.status)})`, `no mode change in this state (status ${psString(sess.status)})`), mode: null };
    let code = 2;
    try { code = await this.d.driver.call('sendKeys', { pid, items: ['\u0001ShiftTab'] }); } catch { /* idem */ }
    addContent(this.sentLog, JSON.stringify({ at: nowMs(), pid, sessionId: sess.sessionId, title: sess.title, code, keys: ['#ShiftTab'], mode: true }));
    if (code !== 0) return { error: T('console de la session inaccessible', 'session console unreachable'), mode: null };
    await sleep(Math.min(400, this.settleMs || 1));
    let scr: unknown = null;
    try { scr = await this.d.driver.call('read', { pid }); } catch { /* idem */ }
    return { error: null, mode: typeof scr === 'string' ? screenMode(scr) : null };
  }

  /** SORTIR DU MODE PLAN : Maj+Tab répété jusqu'au mode d'avant le plan, en relisant le pied de l'écran après chaque
   *  appui (perm-mode.ts) — le cycle des modes dépend de la session, on ne compte donc pas les appuis. La cible est le
   *  dernier mode autre que « plan » dit par le transcript (Meta.permBase), le mode normal sans lui. L'écran fait foi :
   *  s'il ne montre pas le mode plan, rien n'est tapé (`notPlan`). Session inactive seulement : les modes traversés ne
   *  doivent pas s'appliquer à un tour en cours. Revenu sur « plan » sans avoir vu la cible (mode que cette session ne
   *  propose pas) : on s'arrête là, elle reste en mode plan. */
  async leavePlan(pid: number): Promise<{ error: string | null; mode: string | null; notPlan?: true }> {
    const sess = await this.session(pid);
    if (!sess) return { error: T('session introuvable', 'session not found'), mode: null };
    if (!ieq(sess.status, 'idle') && !ieq(sess.status, 'busy')) return { error: ieq(sess.status, 'waiting') ? T('la session attend une réponse : réponds d’abord au dialogue', 'the session is waiting for an answer: answer the dialog first') : T(`pas de changement de mode dans cet état (statut ${psString(sess.status)})`, `no mode change in this state (status ${psString(sess.status)})`), mode: null };
    const read = async (): Promise<string | null> => { try { const s: unknown = await this.d.driver.call('read', { pid }); return typeof s === 'string' ? s : null; } catch { return null; } };
    const first = await read();
    if (first === null) return { error: T('console de la session inaccessible', 'session console unreachable'), mode: null };
    if (screenMode(first) !== 'plan') return { error: null, mode: screenMode(first), notPlan: true };
    if (!ieq(sess.status, 'idle')) return { error: T('la session travaille : attends la fin de son tour pour sortir du mode plan', 'the session is working: wait for the end of its turn to leave plan mode'), mode: 'plan' };
    const base = this.d.meta(psString(sess.sessionId)).permBase, to = base && base !== 'plan' ? base : 'default';
    let mode = 'plan';
    for (let i = 0; i < LEAVE_PLAN_MAX; i++) {
      let code = 2;
      try { code = await this.d.driver.call('sendKeys', { pid, items: ['\u0001ShiftTab'] }); } catch { /* idem */ }
      addContent(this.sentLog, JSON.stringify({ at: nowMs(), pid, sessionId: sess.sessionId, title: sess.title, code, keys: ['#ShiftTab'], mode: true, leavePlan: to }));
      if (code !== 0) return { error: T('console de la session inaccessible', 'session console unreachable'), mode: null };
      await sleep(Math.min(400, this.settleMs || 1));
      const scr = await read();
      if (scr === null) return { error: T('écran non relu après Maj+Tab : mode à vérifier dans le terminal', 'screen not read after Shift+Tab: check the mode in the terminal'), mode: null };
      mode = screenMode(scr);
      if (mode === to) return { error: null, mode };
      if (mode === 'plan') return { error: T(`cette session ne propose pas le mode « ${to} » : elle reste en mode plan`, `this session does not offer the "${to}" mode: it stays in plan mode`), mode };
    }
    return { error: T(`mode « ${to} » non atteint : la session est en mode « ${mode} »`, `"${to}" mode not reached: the session is in "${mode}" mode`), mode };
  }

  /** FERMER LE DIALOGUE DE LIMITE D'USAGE d'une session qui attend dessus : Échap, qui y vaut « s'arrêter et
   *  attendre ». Pour la relance demandée à la fin du tour (relaunch-later.ts) : ce dialogue ne se ferme jamais seul.
   *  L'écran est relu juste avant : tout autre dialogue (permission, question de l'agent) est refusé, jamais fermé. */
  async closeQuotaDialog(pid: number): Promise<string | null> {
    const sess = await this.session(pid);
    if (!sess) return T('session introuvable', 'session not found');
    if (!ieq(sess.status, 'waiting')) return T(`la session n'attend plus de réponse (statut ${psString(sess.status)})`, `the session is no longer waiting for an answer (status ${psString(sess.status)})`);
    let scr: unknown = null;
    try { scr = await this.d.driver.call('read', { pid }); } catch { /* idem */ }
    if (typeof scr !== 'string') return T('console de la session inaccessible', 'session console unreachable');
    if (!quotaDialog(scr)) return T("le dialogue à l'écran n'est pas celui de la limite d'usage", 'the dialog on screen is not the usage limit one');
    let code = 2;
    try { code = await this.d.driver.call('sendKeys', { pid, items: ['\u0001Esc'] }); } catch { /* idem */ }
    addContent(this.sentLog, JSON.stringify({ at: nowMs(), pid, sessionId: sess.sessionId, title: sess.title, code, keys: ['#Esc'], quotaDialog: true }));
    return code === 0 ? null : T('console de la session inaccessible', 'session console unreachable');
  }

  /** Délais du changement de modèle : attente du menu, pause après une touche (tests : 0). */
  modelWaitMs = 4000; modelStepMs = 350;
  /** MODÈLE POUR CETTE SESSION SEULEMENT. « /model <nom> » écrit aussi le réglage par défaut des prochaines sessions ;
   *  le seul chemin qui s'arrête à la session est le menu : /model, curseur sur le modèle, touche « s ». On le rejoue,
   *  en relisant l'écran à chaque pas : menu ouvert et offrant bien « s » (sinon la version de Claude Code ne sait pas
   *  le faire : Échap, refus), modèle trouvé parmi les lignes numérotées, curseur arrivé dessus, puis la question
   *  « Switch model? » (posée quand une conversation est en cache) validée. Au moindre écart : Échap et refus —
   *  jamais Entrée dans ce menu, qui enregistrerait le choix comme réglage par défaut.
   *  Une commande en arrière-plan (statut shell) n'empêche rien : le tour est fini, l'invite est libre, comme pour un envoi. */
  async sessionModel(pid: number, wantRaw: string): Promise<string | null> {
    const want = wantRaw.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9 .\-]{0,40}$/.test(want)) return T('modèle invalide', 'invalid model');
    const sess = await this.session(pid);
    if (!sess) return T('session introuvable', 'session not found');
    if (!ieq(sess.status, 'idle') && !ieq(sess.status, 'shell')) return T(`la session n'est pas inactive (statut ${psString(sess.status)})`, `the session is not idle (status ${psString(sess.status)})`);
    const call = async (op: string, args: Record<string, unknown>): Promise<unknown> => { try { return await this.d.driver.call(op, args); } catch { return null; } };
    const read = async (): Promise<string> => { const s = await call('read', { pid }); return typeof s === 'string' ? s : ''; };
    const keys = async (...items: string[]): Promise<boolean> => { const ok = (await call('sendKeys', { pid, items })) === 0; await sleep(this.modelStepMs); return ok; };
    const log = (extra: Record<string, unknown>): void => { addContent(this.sentLog, JSON.stringify({ at: nowMs(), pid, sessionId: sess.sessionId, title: sess.title, command: '/model', sessionOnly: true, want, ...extra })); };
    const giveUp = async (why: string): Promise<string> => { await keys('\u0001Esc'); log({ code: 7, error: why }); return why; };

    const code = await call('send', { pid, line: '/model' });
    if (code !== 0) return code === 5 ? notEmpty() : T('console de la session inaccessible', 'session console unreachable');
    let menu: ModelMenu | null = null;
    for (const until = Date.now() + this.modelWaitMs; ;) {
      menu = parseModelMenu(await read());
      if (menu || Date.now() >= until) break;
      await sleep(Math.min(300, this.modelStepMs || 1));
    }
    if (!menu) {
      // Rien de reconnu : si un dialogue tient l'écran (plus d'invite), on le referme ; sinon rien n'a été ouvert.
      if (promptDraft(await read(), null) === null) await keys('\u0001Esc');
      const why = T('menu /model non reconnu à l\'écran', '/model menu not recognised on screen'); log({ code: 7, error: why }); return why;
    }
    if (!menu.sessionOnly) return giveUp(T('ce menu /model ne propose pas « cette session seulement » (version de Claude Code ?)', 'this /model menu has no "this session only" choice (Claude Code version?)'));
    const target = pickModel(menu, want);
    if (target < 0) return giveUp(T(`modèle « ${want} » absent du menu (${menu.opts.map((o) => o.label).join(', ')})`, `model "${want}" not in the menu (${menu.opts.map((o) => o.label).join(', ')})`));
    const delta = target - menu.cur;
    if (delta && !(await keys(...Array.from({ length: Math.abs(delta) }, () => (delta > 0 ? '\u0001Down' : '\u0001Up'))))) return giveUp(T('console de la session inaccessible', 'session console unreachable'));
    const at = parseModelMenu(await read());
    if (!at || at.cur !== target || at.opts[target]?.label !== menu.opts[target]!.label) return giveUp(T('le curseur du menu n\'est pas arrivé sur le modèle demandé', 'the menu cursor did not reach the requested model'));
    await keys('s');
    let scr = await read();
    if (/Switch model\?/i.test(scr) && /❯\s*1\.\s+Yes/i.test(scr)) { await keys('\u0001Enter'); scr = await read(); }
    const label = menu.opts[target]!.label;
    if (promptDraft(scr, null) === null) { log({ code: 8, model: label }); return T(`« ${label} » choisi, mais un dialogue est encore ouvert : à finir dans le panneau « Dialogue » ou le terminal`, `"${label}" picked, but a dialog is still open: finish it in the "Dialog" panel or the terminal`); }
    log({ code: 0, model: label });
    this.d.setSeen([sess.sessionId]);
    return null;
  }

  /** Ce qui mourrait avec le process de la session : ses tâches programmées non durables, et ses sous-agents
   *  d'arrière-plan encore au travail (bg-agents.ts). */
  static pendingJobs(s: Session): Scheduled[] { return (Array.isArray(s.scheduled) ? s.scheduled as Scheduled[] : []).filter((j) => !j.durable); }
  static jobsLost(jobs: readonly Scheduled[], relaunch = false): string {
    const fr = relaunch ? 'la relancer' : 'la fermer', en = relaunch ? 'relaunching it' : 'closing it';
    const agents = agentsOf(jobs).length, flows = agentsOf(jobs).filter((j) => j.flow).length, n = jobs.length;
    // Rien que des workflows : nommés comme tels.
    if (flows && flows === agents) {
      return flows > 1 ? T(`${flows} workflows tournent encore dans cette session : ${fr} les interrompt`, `${flows} workflows are still running in this session: ${en} interrupts them`)
        : T(`un workflow tourne encore dans cette session : ${fr} l’interrompt`, `a workflow is still running in this session: ${en} interrupts it`);
    }
    if (agents) {
      return agents > 1 ? T(`${agents} sous-agents d’arrière-plan travaillent encore dans cette session : ${fr} les interrompt`, `${agents} background subagents are still working in this session: ${en} interrupts them`)
        : T(`un sous-agent d’arrière-plan travaille encore dans cette session : ${fr} l’interrompt`, `a background subagent is still working in this session: ${en} interrupts it`);
    }
    return n > 1 ? T(`${n} tâches programmées attendent dans cette session : ${fr} les annule`, `${n} scheduled tasks are waiting in this session: ${en} cancels them`)
      : T(`une tâche programmée attend dans cette session : ${fr} l’annule`, `a scheduled task is waiting in this session: ${en} cancels it`);
  }

  /** Shells ouverts par Sessions Desk (OWN_TAB) et la session qu'ils portent : pid de claude → pid du shell. Vide hors
   *  de Windows (fenêtres tmux) ou si les process ne se lisent pas : rien ne sera fermé en plus de la session. */
  async tabShells(): Promise<Map<number, number>> {
    const out = new Map<number, number>();
    if (this.posix) return out;
    try {
      const own = new Set<number>();
      for (const name of ['pwsh', 'powershell']) {
        for (const p of await this.d.driver.call('procs', { name, commandLine: true }) as { pid: number; commandLine?: string | null }[]) if (p.commandLine && OWN_TAB.test(p.commandLine)) own.add(p.pid);
      }
      if (own.size) for (const p of await this.d.driver.call('procs', { name: 'claude', commandLine: true }) as { pid: number; parent?: number }[]) if (p.parent && own.has(p.parent)) out.set(p.pid, p.parent);
    } catch { /* process illisibles : l'onglet reste ouvert, comme avant */ }
    return out;
  }
  /** Onglet resté sur l'invite du shell après la sortie de sa session : `exit` y est tapé, et Windows Terminal ferme
   *  l'onglet (sortie propre, quel que soit closeOnExit). Sans cela, chaque session fermée laissait un shell vide
   *  (~60 Mo engagés) : 160 onglets vides relevés le 27/11/2026. Rien n'est tapé si une autre session tourne dans ce
   *  shell (une reprise y a été tapée entre-temps). */
  async #closeTab(shell: number): Promise<void> {
    await sleep(this.promptWaitMs);
    if (!alive(shell)) return;
    try {
      for (const p of await this.d.driver.call('procs', { name: 'claude', commandLine: true }) as { pid: number; parent?: number }[]) if (p.parent === shell) return;
      await this.d.driver.call('sendKeys', { pid: shell, items: ['exit', '\u0001Enter'] });
    } catch { /* l'onglet reste ouvert */ }
  }

  /** Invoke-Close : /exit si inactive (arrêt du process s'il ne sort pas en 10 s) ; sinon needForce, puis arrêt sur force.
   *  L'onglet que Sessions Desk avait ouvert pour la session se ferme avec elle (#closeTab), sans retarder la réponse.
   *  `shells` : relevé de tabShells déjà fait (fermeture groupée : un seul relevé pour toutes). */
  async close(pid: number, force: boolean, shells?: Map<number, number>): Promise<Record<string, unknown>> {
    const b = await this.#closeBegin(pid, force, shells);
    return b.finish ? b.finish() : b.reply!;
  }
  /** Ce qui refuse une fermeture sans rien lire d'autre que la session : introuvable, process sorti, tâche programmée
   *  ou sous-agent qui mourrait avec elle (confirmation à demander), session au travail. null : rien ne s'y oppose. */
  #closeRefusal(sess: Session | undefined, pid: number, force: boolean): Record<string, unknown> | null {
    if (!sess) return { error: T('session introuvable', 'session not found') };
    if (!alive(pid)) return { error: T('process introuvable', 'process not found') };
    // Tâche programmée en attente : on demande confirmation ; confirmée, une session inactive sort quand même par /exit.
    const pending = Actions.pendingJobs(sess);
    if (!force && pending.length) return { error: Actions.jobsLost(pending), needForce: true, jobs: pending.length };
    if (!force && !ieq(sess.status, 'idle')) return { error: T(`la session travaille (statut ${psString(sess.status)})`, `the session is working (status ${psString(sess.status)})`), needForce: true };
    return null;
  }
  /** La fermeture en deux temps. D'abord les refus, la confirmation à demander, le relevé des onglets et /exit tapé.
   *  Puis `finish`, l'attente de la sortie du process (jusqu'à 15 s) — absente quand `reply` dit le refus. */
  async #closeBegin(pid: number, force: boolean, shells?: Map<number, number>): Promise<{ reply?: Record<string, unknown>; sess?: Session; finish?: () => Promise<Record<string, unknown>> }> {
    const sess = await this.session(pid);
    const no = this.#closeRefusal(sess, pid, force);
    if (no || !sess) return { reply: no ?? {} };
    const shell = (shells ?? await this.tabShells()).get(pid);
    const jobs = Actions.pendingJobs(sess).length;
    let asked = false;                                   // /exit tapé et accepté : la sortie reste à attendre
    if (!force || (jobs && ieq(sess.status, 'idle'))) {
      let code = 2; try { code = await this.d.driver.call('send', { pid, line: '/exit' }); } catch { /* idem */ }
      if (code === 5) return { reply: { error: notEmpty(), needForce: true } };
      asked = code === 0; force = !asked;
    }
    const finish = async (): Promise<Record<string, unknown>> => {
      if (asked) force = !await waitExit(pid, 10000);
      if (force) { kill(pid); if (!await waitExit(pid, 5000)) return { error: T("le process n'a pas pu être arrêté", 'the process could not be stopped') }; }
      try { rmSync(join(this.d.sessionsDir, `${pid}.json`), { force: true }); } catch { /* idem */ }
      this.d.openSeen.delete(psString(sess.sessionId));
      addContent(this.sentLog, JSON.stringify({ at: nowMs(), pid, sessionId: sess.sessionId, title: sess.title, forced: force, text: '(fermeture)' }));
      if (shell) void this.#closeTab(shell);
      return { error: null, forced: force };
    };
    return { sess, finish };
  }

  /** Fermeture d'UNE session EN FOND : ce que la session suffit à refuser (#closeRefusal) répond comme `close` ; sinon
   *  la demande répond TOUT DE SUITE, et la file des actions n'attend ni le relevé des onglets, ni la frappe de /exit
   *  (une demi-seconde au moins, davantage derrière une autre lecture de console), ni la sortie du process (jusqu'à
   *  15 s). L'avancement et le résultat sont publiés dans l'état (`closes`), gardés une minute après la fin. Une invite
   *  non vide n'est connue qu'à la frappe : ce refus-là arrive par le résultat (`needForce`), plus par la réponse. */
  closeJobs: { id: number; pid: number; sessionId: string; title: unknown; at: number; running: boolean; endedAt: number | null; result: Record<string, unknown> | null }[] = [];
  #closeOnes = 0;
  /** Les fermetures de fond à publier : celles en cours, et celles finies depuis moins d'une minute. */
  closesView(now = nowMs()): Actions['closeJobs'] {
    this.closeJobs = this.closeJobs.filter((j) => j.running || now - (j.endedAt ?? now) < 60000);
    return this.closeJobs;
  }
  async startClose(pid: number, force: boolean): Promise<{ reply: Record<string, unknown>; done?: Promise<void> }> {
    if (this.closeJobs.some((j) => j.running && j.pid === pid)) return { reply: { error: T('la fermeture de cette session est déjà en cours', 'this session is already closing') } };
    const sess = await this.session(pid);
    const no = this.#closeRefusal(sess, pid, force);
    if (no || !sess) return { reply: no ?? {} };
    const job = { id: ++this.#closeOnes, pid, sessionId: psString(sess.sessionId), title: sess.title, at: nowMs(), running: true, endedAt: null as number | null, result: null as Record<string, unknown> | null };
    this.closeJobs.push(job);
    const done = this.close(pid, force)
      .catch((e: Error) => ({ error: e.message }) as Record<string, unknown>)
      .then((r) => { job.result = r; job.running = false; job.endedAt = nowMs(); });
    return { reply: { started: true, id: job.id }, done };
  }

  /** Test-Closable : même règle que la page (closable dans app.js). Une session qui dit qu'il lui reste du travail
   *  (workLeft, auto-close.ts) ne peut pas se fermer, même PR mergée. */
  static closable(s: Session): boolean {
    const g = s.git; const merged = !!s.prInfo && ieq(psString(s.prInfo.state), 'MERGED');
    if (!ieq(s.status, 'idle') || !g || Actions.pendingJobs(s).length) return false;
    const left = workLeft(s); if (left.tasks || left.points || left.prs) return false;
    if (!g.worktree) return merged;
    if ((Number(g.nFiles) || 0) > 0 || (g.upstream && (Number(g.ahead) || 0) > 0)) return false;
    return merged || !!(g.upstream && g.merged);
  }
  /** Invoke-CloseMany — rule 'idle' : seul « inactive » est revérifié (ménage large) ; sinon Test-Closable.
   *  Les sessions retenues sont fermées ENSEMBLE (/exit à chacune, attentes de sortie en parallèle) : la durée est celle
   *  de la plus lente, pas la somme. `onDone` est appelé à chaque session réglée (avancement de la fermeture de fond). */
  async closeMany(pids: unknown, rule = 'closable', onDone?: () => void): Promise<Record<string, unknown>> {
    const all = await this.d.openSessions(); const skipped: unknown[] = [];
    const go: Session[] = []; const seen = new Set<number>();
    for (const p of psArray(pids)) {
      const id = psIntZero(p);
      const s = all.find((x) => Number(x.pid) === id);
      if (seen.has(id)) continue;
      seen.add(id);
      if (!s) { onDone?.(); continue; }
      const jobs = Actions.pendingJobs(s);
      if (jobs.length) { skipped.push({ title: s.title, why: Actions.jobsLost(jobs) }); onDone?.(); continue; }
      if (rule === 'idle') { if (!ieq(s.status, 'idle')) { skipped.push({ title: s.title, why: T(`n'est plus inactive (statut ${psString(s.status)})`, `is no longer idle (status ${psString(s.status)})`) }); onDone?.(); continue; } }
      else if (!Actions.closable(s)) { skipped.push({ title: s.title, why: T('ne peut plus se fermer (état changé)', 'can no longer be closed (state changed)') }); onDone?.(); continue; }
      go.push(s);
    }
    // Par lots de `batchMax` fermées ensemble : au-delà, les sessions passaient en silence.
    const res: Record<string, unknown>[] = [];
    for (let i = 0; i < go.length; i += this.batchMax) {
      const shells = await this.tabShells();
      res.push(...await Promise.all(go.slice(i, i + this.batchMax).map(async (s) => {
        let r: Record<string, unknown>;
        try { r = await this.close(Number(s.pid), false, shells); } catch (e) { r = { error: (e as Error).message }; }
        onDone?.(); return r;
      })));
    }
    const closed: unknown[] = [];
    for (const [i, s] of go.entries()) { const r = res[i]!; if (r.error) skipped.push({ title: s.title, why: r.error }); else closed.push({ title: s.title, forced: Boolean(r.forced) }); }
    return { closed, skipped };
  }

  /** Fermeture groupée EN FOND : la demande répond tout de suite, la file des actions n'attend pas les sorties (jusqu'à
   *  15 s par session). L'avancement et le résultat sont publiés dans l'état (`closing`). Une seule à la fois. */
  closeJob: { id: number; at: number; total: number; settled: number; running: boolean; endedAt: number | null; result: Record<string, unknown> | null } | null = null;
  #closeJobs = 0;
  startCloseMany(pids: unknown, rule = 'closable'): { reply: Record<string, unknown>; done?: Promise<void> } {
    if (this.closeJob?.running) return { reply: { error: T('une fermeture groupée est déjà en cours', 'a group close is already running') } };
    const total = new Set(psArray(pids).map(psIntZero)).size;
    const job = { id: ++this.#closeJobs, at: nowMs(), total, settled: 0, running: true, endedAt: null as number | null, result: null as Record<string, unknown> | null };
    this.closeJob = job;
    const done = this.closeMany(pids, rule, () => { job.settled++; })
      .catch((e: Error) => ({ closed: [], skipped: [], error: e.message }))
      .then((r) => { job.result = r; job.running = false; job.endedAt = nowMs(); });
    return { reply: { started: true, id: job.id, total }, done };
  }

  /** Invoke-Relaunch */
  async relaunch(pid: number): Promise<string | null> {
    const b = await this.#relaunchBegin(pid);
    return b.finish ? b.finish() : b.error!;
  }
  /** La relance en deux temps, comme la fermeture (#closeBegin) : les refus et /exit tapé d'abord, puis `finish` —
   *  l'attente de la sortie du process (jusqu'à 20 s) et la reprise dans un nouvel onglet. */
  async #relaunchBegin(pid: number): Promise<{ error?: string; sess?: Session; finish?: () => Promise<string | null> }> {
    const sess = await this.session(pid);
    if (!sess) return { error: T('session introuvable', 'session not found') };
    if (!ieq(sess.status, 'idle')) return { error: T(`la session n'est pas inactive (statut ${psString(sess.status)})`, `the session is not idle (status ${psString(sess.status)})`) };
    { const jobs = Actions.pendingJobs(sess); if (jobs.length) return { error: Actions.jobsLost(jobs, true) }; }
    const m = this.d.meta(sess.sessionId);
    if (!m.path) return { error: T('aucun transcript : la session ne pourrait pas être reprise', 'no transcript: the session could not be resumed') };
    if (!m.cwd || !isDir(m.cwd)) return { error: T('dossier de lancement introuvable', 'launch folder not found') };
    if (this.#semi(m.cwd)) return { error: semicolonRefused() };      // AVANT de fermer : la session ne pourrait pas être rouverte
    const was = alive(pid);
    let code = 2; try { code = await this.d.driver.call('send', { pid, line: '/exit' }); } catch { /* idem */ }
    if (code === 5) return { error: notEmpty() };
    const finish = async (): Promise<string | null> => {
      if (was && (code !== 0 || !await waitExit(pid, 15000))) { kill(pid); if (!await waitExit(pid, 5000)) return T("le process n'a pas pu être arrêté", 'the process could not be stopped'); }
      try { rmSync(join(this.d.sessionsDir, `${pid}.json`), { force: true }); } catch { /* idem */ }
      this.reopening.delete(sess.sessionId);   // elle était ouverte à l'instant : une réouverture d'avant est terminée
      return this.reopen(sess.sessionId);
    };
    return { sess, finish };
  }

  /** Relance d'UNE session EN FOND : un refus répond comme `relaunch` ; sinon la demande répond dès que /exit est tapé,
   *  et la file des actions n'attend ni la sortie du process ni le nouvel onglet. Le résultat est publié dans l'état
   *  (`relaunches`), gardé une minute après la fin. */
  relaunchJobs: { id: number; pid: number; sessionId: string; title: unknown; at: number; running: boolean; endedAt: number | null; result: { error: string | null } | null }[] = [];
  #relaunchOnes = 0;
  relaunchesView(now = nowMs()): Actions['relaunchJobs'] {
    this.relaunchJobs = this.relaunchJobs.filter((j) => j.running || now - (j.endedAt ?? now) < 60000);
    return this.relaunchJobs;
  }
  async startRelaunch(pid: number): Promise<{ reply: Record<string, unknown>; done?: Promise<void> }> {
    if (this.relaunchJobs.some((j) => j.running && j.pid === pid)) return { reply: { error: T('la relance de cette session est déjà en cours', 'this session is already restarting') } };
    const b = await this.#relaunchBegin(pid);
    if (!b.finish) return { reply: { error: b.error! } };
    const job = { id: ++this.#relaunchOnes, pid, sessionId: psString(b.sess!.sessionId), title: b.sess!.title, at: nowMs(), running: true, endedAt: null as number | null, result: null as { error: string | null } | null };
    this.relaunchJobs.push(job);
    const done = b.finish()
      .catch((e: Error) => e.message)
      .then((error) => { job.result = { error }; job.running = false; job.endedAt = nowMs(); });
    return { reply: { error: null, started: true, id: job.id }, done };
  }

  /** Relance groupée EN FOND : la demande répond tout de suite, la file des actions n'attend ni les sorties ni le
   *  retour des sessions (jusqu'à une minute). L'étape en cours et le bilan sont publiés dans l'état (`relaunching`).
   *  Une seule à la fois. */
  relaunchJob: { id: number; at: number; total: number; stage: 'exit' | 'resume' | 'back'; running: boolean; endedAt: number | null; result: Record<string, unknown> | null } | null = null;
  #relaunchManys = 0;
  startRelaunchMany(pids: unknown): { reply: Record<string, unknown>; done?: Promise<void> } {
    if (this.relaunchJob?.running) return { reply: { error: T('une relance groupée est déjà en cours', 'a group restart is already running') } };
    const total = new Set(psArray(pids).map(psIntZero)).size;
    const job = { id: ++this.#relaunchManys, at: nowMs(), total, stage: 'exit' as 'exit' | 'resume' | 'back', running: true, endedAt: null as number | null, result: null as Record<string, unknown> | null };
    this.relaunchJob = job;
    const done = this.relaunchMany(pids, (stage) => { job.stage = stage; })
      .catch((e: Error) => ({ relaunched: [], skipped: [], error: e.message }) as Record<string, unknown>)
      .then((r) => { job.result = r; job.running = false; job.endedAt = nowMs(); });
    return { reply: { started: true, id: job.id, total }, done };
  }

  /** Attente, après une relance groupée, que les sessions relancées soient de nouveau listées (0 : pas de contrôle). */
  backWaitMs = 45000;
  /** Délai laissé au shell pour reprendre la main après la sortie de la session, avant d'y taper la reprise. */
  promptWaitMs = 1500;

  /** Relance GROUPÉE : chaque session inactive reçoit /exit puis reprend sa conversation (`--resume`). Sert quand le
   *  process doit vraiment redémarrer : compte changé, serveurs MCP à réinitialiser.
   *  Reprise dans le MÊME onglet quand la session a été lancée d'un shell connu : la ligne est tapée à son invite une
   *  fois la session sortie. Sinon dans un nouvel onglet, comme la relance d'une seule session.
   *  Trois temps, pour ne pas attendre chaque sortie l'une après l'autre : /exit à toutes, attente commune, reprises.
   *  Une session au travail, bloquée sur un dialogue ou dont l'invite porte un brouillon est sautée, jamais arrêtée.
   *  Une session sautée APRÈS son /exit (pas sortie, ou pas revenue) porte `lost`.
   *  `onStage` est appelé au début des reprises puis du contrôle (étape de la relance de fond). */
  async relaunchMany(pids: unknown, onStage?: (stage: 'resume' | 'back') => void): Promise<Record<string, unknown>> {
    const relaunched: { title: string | null; sameTab: boolean }[] = []; const skipped: { title: string | null; why: string; lost?: true }[] = [];
    // Par lots de `batchMax` : au-delà, les sessions passaient en silence. Chaque lot fait ses trois temps en entier.
    const list = [...new Set(psArray(pids).map(psIntZero))];
    for (let i = 0; i < list.length; i += this.batchMax) await this.#relaunchBatch(list.slice(i, i + this.batchMax), relaunched, skipped, onStage);
    return { relaunched, skipped };
  }
  /** Taille d'un lot de la relance et de la fermeture groupées : autant de /exit et de reprises à la fois, pas plus. */
  batchMax = 60;
  async #relaunchBatch(pids: number[], relaunched: { title: string | null; sameTab: boolean }[], skipped: { title: string | null; why: string; lost?: true }[],
    onStage?: (stage: 'resume' | 'back') => void): Promise<void> {
    const all = await this.d.openSessions();
    const parents = new Map<number, number>(); const shells = new Map<number, string>();
    try { for (const p of await this.d.driver.call('procs', { name: 'claude', commandLine: true }) as { pid: number; parent?: number }[]) if (p.parent) parents.set(p.pid, p.parent); } catch { /* sans parent connu : nouvel onglet */ }
    for (const name of Object.keys(SHELL_RESUME).filter((n) => WINDOWS_SHELLS.has(n) !== this.posix)) {
      try { for (const p of await this.d.driver.call('procs', { name }) as { pid: number }[]) shells.set(p.pid, name); } catch { /* idem */ }
    }
    const log = (s: Session, pid: number, code: number, result: string): void => {
      addContent(this.d.sf('restart-idle-sessions.jsonl'), JSON.stringify({ at: nowMs(), pid, name: psString(s.title ?? s.name), sessionId: s.sessionId, code, result }));
    };

    // 1. /exit à chaque session qui peut la recevoir. Tout ce qui empêcherait la reprise est vérifié AVANT.
    const out: { s: Session; pid: number; cwd: string; shell: number | null; line: string; sameTab: boolean }[] = [];
    const seen = new Set<number>();
    for (const pid of pids) {
      const s = all.find((x) => Number(x.pid) === pid);
      if (!s || seen.has(pid)) continue;
      seen.add(pid);
      const skip = (why: string): void => { skipped.push({ title: s.title, why }); };
      if (s.headless) { skip(T('automate sans terminal', 'automation without a terminal')); continue; }
      { const jobs = Actions.pendingJobs(s); if (jobs.length) { skip(Actions.jobsLost(jobs, true)); continue; } }
      if (!ieq(s.status, 'idle')) { skip(T(`n'est pas inactive (statut ${psString(s.status)})`, `is not idle (status ${psString(s.status)})`)); continue; }
      const m = this.d.meta(s.sessionId);
      if (!m.path) { skip(T('aucun transcript : elle ne pourrait pas être reprise', 'no transcript: it could not be resumed')); continue; }
      if (!m.cwd || !isDir(m.cwd)) { skip(T('dossier de lancement introuvable', 'launch folder not found')); continue; }
      const par = parents.get(pid); const kind = par === undefined ? undefined : shells.get(par);
      if (!kind && this.#semi(m.cwd)) { skip(semicolonRefused()); continue; }
      if (!alive(pid)) { skip(T('process introuvable', 'process not found')); continue; }
      let code = 2; try { code = await this.d.driver.call('send', { pid, line: '/exit' }); } catch { /* idem */ }
      if (code !== 0) { skip(code === 5 ? notEmpty() : T('console de la session inaccessible', 'session console unreachable')); continue; }
      const resume = `claude ${this.d.cfg.claudeArgs} --resume ${s.sessionId}`;
      out.push({ s, pid, cwd: m.cwd, shell: kind ? par! : null, line: kind ? SHELL_RESUME[kind]!(m.cwd, resume) : '', sameTab: false });
    }

    // 2. Sorties attendues ensemble ; une session qui ne sort pas est arrêtée (sa conversation est sur disque).
    const gone = await Promise.all(out.map((o) => waitExit(o.pid, 15000)));
    const ready: typeof out = [];
    for (const [i, o] of out.entries()) {
      if (!gone[i]) { kill(o.pid); if (!await waitExit(o.pid, 5000)) { skipped.push({ title: o.s.title, lost: true, why: T("le process n'a pas pu être arrêté", 'the process could not be stopped') }); log(o.s, o.pid, 3, 'pas sortie : relance non tapée'); continue; } }
      try { rmSync(join(this.d.sessionsDir, `${o.pid}.json`), { force: true }); } catch { /* idem */ }
      ready.push(o);
    }

    // 3. Reprises : à l'invite du shell d'origine, sinon dans un nouvel onglet (un seul appel à Windows Terminal).
    onStage?.('resume');
    if (ready.some((o) => o.shell)) await sleep(this.promptWaitMs);
    const tabs: typeof out = []; const typed: typeof out = [];
    for (const o of ready) {
      if (o.shell && alive(o.shell)) {
        let code = 2; try { code = await this.d.driver.call('sendKeys', { pid: o.shell, items: [o.line, '\u0001Enter'] }); } catch { /* idem */ }
        if (code === 0) { o.sameTab = true; typed.push(o); continue; }
      }
      if (this.#semi(o.cwd)) { skipped.push({ title: o.s.title, lost: true, why: T('fermée, non reprise : ' + SEMICOLON_REFUSED, 'closed, not resumed: ' + semicolonRefused()) }); log(o.s, o.pid, 2, 'fermée, non reprise'); continue; }
      tabs.push(o);
    }
    if (tabs.length) {
      try { await this.#openResumes(tabs.map((o) => ({ id: o.s.sessionId, cwd: o.cwd }))); typed.push(...tabs); }
      catch { for (const o of tabs) { skipped.push({ title: o.s.title, lost: true, why: T('fermée, non reprise : nouvel onglet impossible (elle est dans « Fermées »)', 'closed, not resumed: could not open a new tab (it is in "Closed")') }); log(o.s, o.pid, 2, 'fermée, non reprise'); } }
    }

    // 4. Contrôle : une session relancée redevient listée. Celle qui ne revient pas est dite, pas comptée.
    onStage?.('back');
    let back: Set<string> | null = null;
    const until = Date.now() + this.backWaitMs;
    while (typed.length && Date.now() < until) {
      await sleep(Math.min(2000, this.backWaitMs));
      back = new Set((await this.d.openSessions()).map((x) => x.sessionId));
      if (typed.every((o) => back!.has(o.s.sessionId))) break;
    }
    for (const o of typed) {
      const where = o.sameTab ? 'dans son onglet' : 'dans un nouvel onglet';
      if (back && !back.has(o.s.sessionId)) {
        skipped.push({ title: o.s.title, lost: true, why: T(`reprise demandée ${where}, mais pas réapparue : voir son onglet (sinon elle est dans « Fermées »)`, `resume requested ${o.sameTab ? 'in its tab' : 'in a new tab'}, but it did not come back: check its tab (otherwise it is in "Closed")`) });
        log(o.s, o.pid, 6, `reprise demandée ${where}, pas réapparue`);
      } else { relaunched.push({ title: o.s.title, sameTab: o.sameTab }); log(o.s, o.pid, 0, `relancée ${where}`); }
      addContent(this.sentLog, JSON.stringify({ at: nowMs(), pid: o.pid, sessionId: o.s.sessionId, title: o.s.title, text: '(relance groupée)' }));
    }
  }

  resumeTab(id: string, cwd: string): string { return `nt -d "${cwd}" pwsh -NoExit -Command "claude ${this.d.cfg.claudeArgs} --resume ${id}"`; }
  async wt(args: string): Promise<void> { await this.d.driver.call('wt', { args }); }
  /** Un onglet par conversation à reprendre, en UN appel au pilote. */
  async #openResumes(list: { id: string; cwd: string }[]): Promise<void> {
    if (!this.posix) { await this.wt('-w 0 ' + list.map((o) => this.resumeTab(o.id, o.cwd)).join(' ; ')); return; }
    await this.d.driver.call('tabs', { tabs: list.map((o) => this.#posixTab(o.cwd, `claude ${this.d.cfg.claudeArgs} --resume ${o.id}`)) });
  }
  /** Fenêtre tmux qui lance un script sh, hors de Windows. Le script est écrit dans un fichier (rien à échapper dans
   *  une ligne de commande) qui s'efface en démarrant. Il est lancé par le shell de l'utilisateur, ouvert comme à sa
   *  connexion (`-lic`) : `claude` s'y trouve comme dans son terminal, même si le serveur a démarré avec un PATH réduit.
   *  Le même shell reste ensuite ouvert dans la fenêtre : une erreur de lancement se lit, comme avec `pwsh -NoExit`. */
  #posixTab(cwd: string, script: string): { cwd: string; argv: string[] } {
    const pd = this.d.sf('new-session-prompts'); mkdirSync(pd, { recursive: true });
    const file = join(pd, `${randomUUID()}.sh`);
    writeFileSync(file, `#!/bin/sh\nrm -f "$0"\n${script}\n`, { encoding: 'utf8', mode: 0o700 });
    return { cwd, argv: [this.shell, '-lic', `sh ${shQuote(file)}; exec ${shQuote(this.shell)} -l`] };
  }

  /** Réouvertures lancées (sessionId → ms) dont la session n'est pas encore listée. Une session met quelques secondes à
   *  apparaître après son onglet : sans ce relevé, deux demandes rapprochées (suivi Teams avec deux attentes sur la même
   *  session, double clic) passaient toutes deux le contrôle « déjà ouverte » et ouvraient DEUX process sur la même
   *  conversation. */
  readonly reopening = new Map<string, number>();
  reopenGraceMs = 60_000;
  /** Réouverture à refuser : déjà ouverte, ou demandée il y a moins de reopenGraceMs et pas encore apparue. */
  #reopenBlocked(id: string, open: Set<string>, now: number): string | null {
    if (open.has(id)) { this.reopening.delete(id); return T('session déjà ouverte', 'session already open'); }
    const at = this.reopening.get(id);
    if (at !== undefined && now - at < this.reopenGraceMs) return T('réouverture déjà en cours', 'reopen already in progress');
    return null;
  }
  /** Invoke-Reopen : nouvel onglet de la fenêtre Windows Terminal la plus récente. */
  async reopen(id: string): Promise<string | null> {
    if (!GUID.test(id)) return T('identifiant invalide', 'invalid id');
    const now = Date.now();
    { const why = this.#reopenBlocked(id, new Set((await this.d.openSessions()).map((s) => s.sessionId)), now); if (why) return why; }
    const m = this.d.meta(id);
    if (!m.path) return T('transcript introuvable', 'transcript not found');
    if (!m.cwd || !isDir(m.cwd)) return T('dossier de lancement introuvable', 'launch folder not found');
    if (this.#semi(m.cwd)) return semicolonRefused();
    this.reopening.set(id, now);
    try { await this.#openResumes([{ id, cwd: m.cwd }]); } catch (e) { this.reopening.delete(id); throw e; }
    return null;
  }
  /** Invoke-ReopenMany : UN seul appel à Windows Terminal, un onglet par session. */
  async reopenMany(ids: unknown): Promise<Record<string, unknown>> {
    const open = new Set((await this.d.openSessions()).map((s) => s.sessionId)), now = Date.now();
    const tabs: { id: string; cwd: string }[] = [], ids2: string[] = []; let skipped = 0;
    for (const raw of psArray(ids).slice(0, 40)) {
      const id = psString(raw);
      if (!GUID.test(id) || ids2.includes(id) || this.#reopenBlocked(id, open, now)) { skipped++; continue; }
      const m = this.d.meta(id);
      if (!m.path || !m.cwd || !isDir(m.cwd) || this.#semi(m.cwd)) { skipped++; continue; }
      tabs.push({ id, cwd: m.cwd }); ids2.push(id);
    }
    if (!tabs.length) return { error: T('aucune session à rouvrir', 'no session to reopen'), opened: 0, skipped };
    for (const id of ids2) this.reopening.set(id, now);
    try { await this.#openResumes(tabs); } catch (e) { for (const id of ids2) this.reopening.delete(id); throw e; }
    return { error: null, opened: tabs.length, skipped };
  }

  /** Invoke-SendMany */
  async sendMany(pids: unknown, text: string, force = false): Promise<Record<string, unknown>> {
    const results: unknown[] = [];
    for (const p of psArray(pids).slice(0, 40)) {
      const id = psIntZero(p); if (!id) continue;
      const s = await this.session(id);
      const bad = await this.commands.check(submitLine(text), psString(s?.cwd), force, true);
      results.push({ pid: id, title: s?.title ?? null, error: bad ? bad.error : await this.send(id, text), ...(bad?.unknownCommand ? { unknownCommand: bad.unknownCommand } : {}) });
    }
    return { results };
  }

  /** Envoi tapé dans la page : la garde des commandes « / » d'abord (commands.ts), puis l'envoi ordinaire.
   *  Les envois internes (relances, fermeture) passent par `send` sans garde. */
  async sendFromPage(pid: number, text: string, suggested: boolean, force: boolean, guessed = false, kept = false): Promise<{ error: string | null; unknownCommand?: string }> {
    if (!suggested) {
      const s = await this.session(pid);
      const bad = s ? await this.commands.check(submitLine(text), psString(s.cwd), force, false) : null;
      if (bad) return bad;
    }
    return { error: await this.send(pid, text, suggested, true, false, guessed && !suggested, kept && !suggested && !guessed) };
  }

  /** Invoke-New : nouvelle session (dossier proposé, premier message, modèle, worktree neuf facultatif,
   *  session source facultative : `--resume <id> --fork-session`, nouvel identifiant, source intacte). */
  async newSession(cwd: string, prompt: string, model: string, branchRaw: string, forkRaw = '', tagsRaw: unknown = undefined, sidRaw = '', nameRaw = '', declared = false): Promise<string | null> {
    const want = cwd.replace(/\\+$/, '');
    // Un worktree connu du poste (worktrees.ts, « Nouvelle session ici ») s'ajoute aux dossiers proposés.
    const wt = this.d.knownWorktree?.(want) ?? null;
    // `declared` : le dossier vient de la configuration du poste (automate : geste proposé, ordre « session »), jamais
    // de la page. Il vaut alors sans être dans la liste proposée, où n'entre qu'un dossier qui a déjà porté une session
    // à titre : le dossier d'un prompt joué sans terminal n'y est jamais. L'approbation de Claude Code reste exigée.
    const dir = (await this.d.newFolders()).find((f) => ieq(f.path, want)) ?? (wt && isDir(wt) ? { path: wt } : undefined) ?? (declared && want && isDir(want) ? { path: want } : undefined);
    if (!dir) return declared ? T(`dossier introuvable : ${want}`, `folder not found: ${want}`) : T('dossier non proposé', 'folder not offered');
    if (model && !/^[A-Za-z0-9][A-Za-z0-9.\-\[\]]{0,60}$/.test(model)) return T('modèle invalide', 'invalid model');
    if (prompt.length > 20000) return T('premier message trop long', 'first message too long');
    // Nom de la session (`--name`, titre posé comme par /rename) : sans lui, Claude Code tire le titre du premier
    // message — pour une session lancée par une autre (sd new), du titre de celle qui lance, que la marque y met.
    const name = nameRaw.trim();
    if (name && (name.length > 200 || /[\u0000-\u001f\u007f"]/.test(name))) return T('nom de session invalide', 'invalid session name');
    const forkFrom = forkRaw.trim();
    if (forkFrom) {
      if (!GUID.test(forkFrom)) return T('session source : identifiant invalide', 'source session: invalid id');
      if (!this.d.meta(forkFrom).path) return T('session source : transcript introuvable', 'source session: transcript not found');
    }
    // Tags choisis à la création : mêmes contrôles que la correction à la main, TOUS vérifiés avant d'ouvrir l'onglet.
    // Identifiant choisi par l'appelant (veilleur Teams : il doit retrouver la session qu'il ouvre) : jamais un identifiant déjà pris.
    const wantSid = sidRaw.trim();
    if (wantSid) {
      if (!GUID.test(wantSid)) return T('identifiant de session invalide', 'invalid session id');
      if (this.d.meta(wantSid).path) return T('identifiant de session déjà pris', 'session id already taken');
    }
    const sid = wantSid || randomUUID(); const newTags: [string, string][] = [];
    if (tagsRaw !== undefined && tagsRaw !== null) {
      if (!Array.isArray(tagsRaw)) return T('tags : liste attendue', 'tags: a list is expected');
      if (tagsRaw.length > 8) return T('tags : 8 au plus', 'tags: 8 at most');
      const vocab = this.d.tagVocab();
      for (const t of tagsRaw) {
        const o = (t !== null && typeof t === 'object' ? t : {}) as Record<string, unknown>;
        const a = psString(o.axis), v = psString(o.v).trim();
        const e = checkTag(sid, a, v, vocab); if (e) return T(`tag ${a}:${v} : ${e}`, `tag ${a}:${v}: ${e}`);
        newTags.push([a, v]);
      }
    }
    const branch = branchRaw.trim(); let prelude = ''; let startDir = dir.path; let launchDir = dir.path;
    // Amorce « branche neuve » (newSession.starters) : sa commande vient de la branche de base du dépôt, pas du dossier
    // tel qu'il est. Sans branche, on ne lance que si le dossier choisi la contient déjà (un worktree de ce sujet).
    const needs = branch ? null : branchStarterOf(prompt, this.d.cfg.newStarters ?? defaultStarters());
    if (needs && !(await this.commands.list(dir.path)).some((c) => c.name === needs.command)) return T(`${needs.command} demande une branche neuve : donnez-lui un nom`, `${needs.command} needs a new branch: give it a name`);
    if (branch) {
      if (!/^[a-z0-9][a-z0-9._-]*(\/[a-z0-9][a-z0-9._-]*){0,2}$/i.test(branch) || branch.length > 80 || /\.\.|\.lock$|\/$/i.test(branch))
        return T('nom de branche invalide (minuscules, chiffres, . _ - et /, ex. feat/hd-123456-x)', 'invalid branch name (lowercase, digits, . _ - and /, e.g. feat/hd-123456-x)');
      const r = await run('git', ['-C', dir.path, 'rev-parse', '--show-toplevel']);
      const top = this.posix ? r.out.trim() : r.out.trim().replace(/\//g, '\\');
      if (r.code !== 0 || !top) return T("ce dossier n'est pas dans un dépôt git", 'this folder is not in a git repository');
      if ((await run('git', ['-C', top, 'rev-parse', '--verify', '-q', `refs/heads/${branch}`])).code === 0) return T(`la branche ${branch} existe déjà`, `branch ${branch} already exists`);
      const wt = join(top, '.claude', 'worktrees', branch.split('/').at(-1)!);
      if (existsSync(wt)) return T(`le dossier ${wt} existe déjà`, `folder ${wt} already exists`);
      // Branche principale du dépôt : origin/master, sinon origin/main (un dépôt en `main` n'a pas d'origin/master).
      const base = await baseRefOf(top);
      if (!base) return T('branche principale inconnue (ni origin/master ni origin/main)', 'main branch unknown (neither origin/master nor origin/main)');
      const baseName = base.slice('origin/'.length);
      let rel = dir.path.slice(Math.min(top.length, dir.path.length)).replace(/^[\\/]+/, '');
      if (!dir.path.toLowerCase().startsWith(top.toLowerCase())) rel = '';
      const q = (s: string): string => "'" + s.replace(/'/g, "''") + "'";
      if (this.posix) prelude = `echo ${shQuote(`Worktree neuf : ${branch} sur ${base}…`)}\n`
        + `git -C ${shQuote(top)} fetch origin ${baseName}\n`
        + `git -C ${shQuote(top)} worktree add -b ${shQuote(branch)} ${shQuote(wt)} ${base} || { echo 'Échec de la création du worktree : session non lancée.'; exit 1; }\n`
        + `cd ${shQuote(join(wt, rel))} || exit 1\n`;
      else prelude = `Write-Host 'Worktree neuf : ${branch.replace(/'/g, "''")} sur ${base}…' -ForegroundColor Cyan; `
        + `git -C ${q(top)} fetch origin ${baseName}; `
        + `git -C ${q(top)} worktree add -b ${q(branch)} ${q(wt)} ${base}; `
        + "if ($LASTEXITCODE) { Write-Host 'Échec de la création du worktree : session non lancée.' -ForegroundColor Red; return }; "
        + `Set-Location -LiteralPath ${q(join(wt, rel))}; `;
      startDir = top; launchDir = join(wt, rel);
    }
    // Dossier non approuvé par Claude Code : la session resterait bloquée en silence sur la question d'approbation
    // (trust.ts). Seul « non approuvé » refuse ; un statut inconnu (configuration illisible) laisse lancer. Un worktree
    // neuf (branche demandée) n'est approuvé que par son dépôt principal : quand celui-ci ne l'est pas, l'onglet pose
    // la question et la page le dit d'avance (branchUntrusted, app.js trustHint) — refuser rendrait les branches neuves
    // inutilisables.
    if (!branch && this.d.trusted?.(dir.path) === false) { const [fr, en] = UNTRUSTED_REFUSED(dir.path); return T(fr, en); }
    if (this.#semi(startDir)) return semicolonRefused();
    let cmd =`claude ${this.d.cfg.claudeArgs}`;
    if (model) cmd += ` --model ${model}`;
    if (forkFrom) cmd += ` --resume ${forkFrom} --fork-session`;
    if (name) cmd += this.posix ? ` --name ${shQuote(name)}` : ` --name '${name.replace(/['‘’‚‛]/g, (q) => q + q)}'`;
    // Identifiant fixé d'avance (--session-id, admis avec --fork-session) : tags posés AVANT le démarrage.
    if (newTags.length || wantSid) cmd += ` --session-id ${sid}`;
    cmd = this.#withPrompt(cmd, prompt);
    for (const [a, v] of newTags) this.d.setTag(sid, a, v, true);
    await this.#openTab(startDir, prelude + cmd);
    // Onglet ouvert : surveiller que la session démarre vraiment (launch-watch.ts — « lancée mais rien ne tourne »).
    try { this.d.launches?.record({ cwd: launchDir, worktree: Boolean(branch), prompt: prompt.trim(), ...(newTags.length || wantSid ? { sid } : {}) }); } catch { /* surveillance seulement */ }
    return null;
  }

  /** Premier message lu d'un fichier au lancement (aucun échappement à faire dans la ligne de commande). */
  #withPrompt(cmd: string, prompt: string): string {
    let p = prompt.trim();
    if (!p) return cmd;
    // « -x » serait lu comme une option, un mot seul (« update ») comme une sous-commande : une espace devant suffit.
    if (/^-/.test(p) || /^[\p{L}\p{Mn}\p{Nd}\p{Pc}]+$/u.test(p)) p = ' ' + p;
    const pd = this.d.sf('new-session-prompts'); mkdirSync(pd, { recursive: true });
    const file = join(pd, `${randomUUID()}.txt`);
    writeFileSync(file, p, 'utf8');
    if (this.posix) return `p=$(cat ${shQuote(file)}); rm -f ${shQuote(file)}\n${cmd} "$p"`;
    const lit = file.replace(/'/g, "''");
    return `$p = [IO.File]::ReadAllText('${lit}'); Remove-Item -LiteralPath '${lit}'; ${cmd} $p`;
  }
  async #openTab(startDir: string, script: string): Promise<void> {
    if (this.posix) { await this.d.driver.call('tabs', { tabs: [this.#posixTab(startDir, script)] }); return; }
    const b64 = Buffer.from(script, 'utf16le').toString('base64');
    await this.wt(`-w 0 nt -d "${startDir}" pwsh -NoExit -EncodedCommand ${b64}`);
  }

  /** Onglet de terminal sur une commande du poste, dans le dossier personnel : la commande `login` d'un outil
   *  (connections.ts), écrite par le propriétaire dans sa configuration. Rend l'erreur, null si l'onglet est parti. */
  async openCommand(script: string): Promise<string | null> {
    const home = this.d.cfg.home;
    if (!this.posix && (home.includes(';') || home.includes('"'))) return semicolonRefused();
    await this.#openTab(home, script);
    return null;
  }

  /** Changer de compte Claude : un onglet sur `claude auth login` (accountLoginScript), sur CE poste. */
  async accountLogin(email: string): Promise<string | null> {
    const script = accountLoginScript(email, this.posix);
    if (script === null) return T('adresse de compte invalide', 'invalid account address');
    return this.openCommand(script);
  }

  /** Session NEUVE dans le dossier d'une session ouverte, pour une passation de contexte (handoff.ts) : même lancement
   *  que « Nouvelle session », identifiant choisi d'avance (la passation la retrouve ainsi), premier message lu d'un
   *  fichier. Le dossier n'a pas à figurer parmi ceux proposés : la session qui passe la main y tourne. `name` : son
   *  nom (`--name`, une ligne sans guillemet double : handoff.ts, sessionName) ; null, Claude Code la titre seul.
   *  `model` : son modèle (`--model`, handoff.ts, freshModel) ; null, le modèle par défaut. */
  async startFresh(cwd: string, prompt: string, sid: string, name: string | null = null, model: string | null = null, forkFrom: string | null = null): Promise<string | null> {
    if (!GUID.test(sid)) return T('identifiant de session invalide', 'invalid session id');
    // Copie d'une conversation (sujet détaché d'une session au travail) : `--resume <id> --fork-session`, source intacte.
    if (forkFrom !== null && !GUID.test(forkFrom)) return T('session source : identifiant invalide', 'source session: invalid id');
    if (!cwd || !isDir(cwd)) return T('dossier de lancement introuvable', 'launch folder not found');
    if (!this.posix && (cwd.includes(';') || cwd.includes('"'))) return semicolonRefused();
    if (this.d.trusted?.(cwd) === false) { const [fr, en] = UNTRUSTED_REFUSED(cwd); return T(fr, en); }
    if (name !== null && (!name.trim() || name.length > 200 || /[\u0000-\u001f\u007f"]/.test(name))) return T('nom de session invalide', 'invalid session name');
    if (model !== null && !/^[A-Za-z0-9][A-Za-z0-9.\-\[\]]{0,60}$/.test(model)) return T('modèle invalide', 'invalid model');
    // Chaîne PowerShell entre apostrophes : seules les apostrophes sont à doubler, droites ET typographiques
    // (PowerShell lit ‘ ’ ‚ ‛ comme des apostrophes).
    const named = !name ? '' : this.posix ? ` --name ${shQuote(name)}` : ` --name '${name.replace(/['‘’‚‛]/g, (q) => q + q)}'`;
    await this.#openTab(cwd, this.#withPrompt(`claude ${this.d.cfg.claudeArgs} --session-id ${sid}${forkFrom ? ` --resume ${forkFrom} --fork-session` : ''}${model ? ` --model ${model}` : ''}${named}`, prompt));
    try { this.d.launches?.record({ cwd, worktree: false, prompt: prompt.trim(), sid }); } catch { /* surveillance seulement */ }
    return null;
  }
}

