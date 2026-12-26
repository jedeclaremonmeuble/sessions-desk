// SURVEILLANCE (toutes les 2 s, page ouverte ou non) — Watch-Waiting, Send-Notif, Update-SeenFromForeground,
// Register-FocusProtocol, Send-TeamsAlerts du serveur PowerShell historique. Rôle « side » (instance à côté du
// principal) : seules les lectures (état git, qui va dans un fichier suffixé) tournent ; notifications, « vu », alertes
// du lanceur et Teams, état des PR restent au serveur principal.
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { gitRefreshDue, refreshPrs, startGitRefresh } from './gitpr.ts';
import type { Automations } from './automations.ts';
import type { Deployments } from './deployments.ts';
import type { Launcher } from './launcher.ts';
import type { Dashboard, Session } from './state.ts';
import { addContent, ieq, leaf, netTrim, nowMs, psString } from './util.ts';
import { roundHalfEven } from './usage.ts';
import { probableCause } from './launch-watch.ts';
import { autoLaunchDue, autoLaunchKey, autoLaunchRepeatKey, autoLaunchView, type AutoLaunchEntry, type AutoLaunchHolds } from './auto-launch.ts';
import { autoReopenPick } from './auto-reopen.ts';
import { autoCloseKey, autoClosePlan, closedBecause } from './auto-close.ts';
import { autoRestartDue, autoRestartKey } from './auto-restart.ts';
import { owedDismissed } from './owed-off.ts';
import { snoozePass, type Snoozes } from './snooze.ts';
import { owedReminders } from './owed-remind.ts';
import { reachAlerts } from './reach.ts';
import { waitAlertsGrouped, type Hold } from './waits.ts';
import { Actions } from './actions.ts';
import { LATER_GONE_MS, laterKey, laterStep, quotaBlocked, type RelaunchLater } from './relaunch-later.ts';
import { reportStep, reportText, type Reports } from './report-back.ts';
import { T } from './i18n.ts';
import { hostname } from 'node:os';
import type { EventCommands, SdEvent } from './events.ts';
import type { Push } from './push.ts';
import { awaitedTicket } from './point-tickets.ts';
import { prAlerts } from './point-prs.ts';
import { prodAlerts, prodPrUrl } from './point-prod.ts';

export class Watch {
  readonly d: Dashboard;
  readonly launcher: Launcher;
  readonly automations: Automations | null;
  readonly deployments: Deployments | null;
  #workStart = new Map<string, number>();
  #notified = new Map<string, number>();
  #seeded = false;
  #fgCandidate: string | null = null;
  #prAsked = 0;
  #prRunning = false;
  #gitAsked = 0;
  readonly #born = nowMs();
  /** Module « events » : commandes du poste lancées à chaque notification (posé par le serveur HTTP ; null : rien). */
  events: EventCommands | null = null;
  /** Notifications poussées vers les navigateurs abonnés (push.ts), posées par le serveur HTTP ; null : rien ne part. */
  push: Push | null = null;
  /** Adresse distante du poste (relais), pour le lien que reçoit une commande d'événement. */
  remoteOrigin: () => string | null = () => null;
  /** Propositions déjà lancées sans clic (autoLaunchKey → heure) : une fois par tour, réussie ou non. */
  #autoDone = new Map<string, number>();
  /** Dernier lancement sans clic de chaque proposition par session (autoLaunchRepeatKey → heure), tous tours confondus. */
  #autoLast = new Map<string, number>();
  /** Envoi d'une proposition (Actions.send, relue à l'écran juste avant) : rend l'erreur, null si partie. */
  readonly launch: ((pid: number, text: string) => Promise<string | null>) | null;

  constructor(d: Dashboard, launcher: Launcher, automations: Automations | null = null, launch: ((pid: number, text: string) => Promise<string | null>) | null = null, deployments: Deployments | null = null) {
    this.d = d; this.launcher = launcher; this.automations = automations; this.launch = launch; this.deployments = deployments;
  }

  /** Send-Notif : gardée (mémoire + fichier) pour la page, puis toast par le pilote. */
  notify(kind: string, session: { sessionId: string | null; pid: number }, title: string, text: string, hd?: string, pass?: string): void {
    // hd : le clic ouvre le dernier run ; pass (« automate:passe ») : le clic ouvre la passe d'un automate
    this.#keep({ at: nowMs(), kind, sessionId: session.sessionId, title, text, ...(hd ? { hd } : {}), ...(pass ? { pass } : {}) });
    this.d.driver.call('toast', { title, text, launch: toastLaunch(this.d.cfg.url, kind, session, hd, pass) }).catch(() => undefined);
    this.#emit(kind, session.sessionId, title, text, hd, pass);
  }
  /** Un événement sans toast : une ligne dans les notifications de la page, et les commandes d'événement — avec ce
   *  que sa sorte ajoute à l'événement (`extra` : jalon AI-DLC, ticket). */
  signal(kind: string, sessionId: string | null, title: string, text: string, extra: Partial<SdEvent> = {}): void {
    this.#keep({ at: nowMs(), kind, sessionId, title, text });
    this.#emit(kind, sessionId, title, text, undefined, undefined, extra);
  }
  #emit(kind: string, sessionId: string | null, title: string, text: string, hd?: string, pass?: string, extra: Partial<SdEvent> = {}): void {
    const entries = this.d.cfg.modules.events;
    // Navigateurs abonnés (module « push ») : le même lien que la page, relatif — chaque appareil l'ouvre sur l'adresse où il s'est abonné.
    if (this.push) this.push.emit(this.d.cfg.modules.push, { kind, title, text, at: nowMs(), q: pageQuery(kind, sessionId, hd, pass) });
    if (this.events && entries.length) {
      // Le lien de la page (pas cc-focus://, qui n'ouvre rien ailleurs que sur ce poste).
      const q = pageQuery(kind, sessionId, hd, pass);
      const remote = this.remoteOrigin();
      this.events.emit(entries, { ...extra, kind, at: nowMs(), title, text, sessionId, url: this.d.cfg.url + q, remoteUrl: remote ? `${remote.replace(/\/+$/, '')}/${q}` : null, machine: hostname() });
    }
  }
  /** Une ligne dans les notifications de la page, sans toast et sans commande d'événement (échec d'une de ces commandes). */
  note(kind: string, title: string, text: string): void { this.#keep({ at: nowMs(), kind, sessionId: null, title, text }); }
  /** Gardée pour la page (mémoire + fichier), sans toast. */
  #keep(e: { at: number; kind: string; sessionId: string | null; title: string; text: string }): void {
    this.d.notifs.push(e); while (this.d.notifs.length > 200) this.d.notifs.shift();
    try { addContent(this.d.sf('sessions-dashboard-notifs.jsonl'), JSON.stringify(e)); } catch { /* idem */ }
  }

  /** Propositions lancées sans clic (`autoLaunch`) : UNE par passage (l'envoi relit l'écran et attend que l'invite se
   *  vide, ~1 s ; une rangée de sessions part en quelques passages). Partie : notée dans la liste, sans toast ;
   *  refusée : toast, et jamais retentée à ce tour. */
  /** Propositions retenues depuis la page, posées par le serveur HTTP. */
  autoHolds: AutoLaunchHolds | null = null;
  /** Pour la page : ce qui partira seul, à quelle heure, et ce qui est retenu. Vide là où rien n'est lancé. */
  autoLaunchNow(sessions: Session[]): Record<string, AutoLaunchEntry> {
    if (!this.launch || !this.d.cfg.primary || (this.held?.() ?? false)) return {};
    return autoLaunchView(sessions, this.d.cfg.autoLaunch, new Set(this.#autoDone.keys()), this.autoHolds?.keys() ?? new Set(), this.#autoLast);
  }
  async #autoLaunch(st: { now: number; sessions: Session[] }): Promise<void> {
    for (const [k, at] of this.#autoDone) if (st.now - at > 24 * 3600e3) this.#autoDone.delete(k);
    for (const [k, at] of this.#autoLast) if (st.now - at > 24 * 3600e3) this.#autoLast.delete(k);
    if (!this.launch) return;
    const due = autoLaunchDue(st.sessions, this.d.cfg.autoLaunch, new Set([...this.#autoDone.keys(), ...(this.autoHolds?.keys() ?? [])]), st.now, this.#autoLast)[0];
    if (!due) return;
    this.#autoDone.set(autoLaunchKey(due.session, due.text), st.now);
    this.#autoLast.set(autoLaunchRepeatKey(due.session, due.text), st.now);
    const label = psString(due.session.title ?? due.session.name);
    const err = await this.launch(Number(due.session.pid), due.text);
    if (err) this.notify('waiting', due.session, T(`${label} : proposition non lancée`, `${label}: suggestion not launched`), `💡 ${due.text} — ${err}`);
    else this.#keep({ at: nowMs(), kind: 'auto', sessionId: due.session.sessionId, title: T(`${label} : proposition lancée automatiquement`, `${label}: suggestion launched automatically`), text: `💡 ${due.text}` });
  }

  /** Fermeture d'une session (Actions.close, jamais forcée), posée par le serveur HTTP ; null : rien n'est fermé seul. */
  close: ((pid: number) => Promise<Record<string, unknown>>) | null = null;
  /** Pour la page : ce que la fermeture automatique fera de chaque session qui peut se fermer (heure, ou raison de
   *  la laisser ouverte), par identifiant de session. Vide quand le réglage est éteint. */
  closeView: Record<string, { at?: number; why?: string }> = {};
  /** Fermetures refusées (autoCloseKey → heure et raison) : pas retentées avant le tour suivant. */
  #closeRefused = new Map<string, { at: number; why: string }>();
  #closing = false;

  /** Sessions fermées sans clic (`autoClose`, auto-close.ts) : UNE à la fois, hors de la boucle (/exit attend la
   *  sortie jusqu'à 10 s). Fermée ou refusée : notée dans la liste, sans toast. */
  #autoClose(st: { now: number; sessions: Session[] }): void {
    for (const [k, v] of this.#closeRefused) if (st.now - v.at > 24 * 3600e3) this.#closeRefused.delete(k);
    const rule = this.d.cfg.autoClose, close = this.close;
    if (!close || !rule?.enabled) { this.closeView = {}; return; }
    const held = this.d.waits?.holding() ?? new Map<string, Hold>();
    const plan = autoClosePlan(st.sessions, rule, Actions.closable, held, new Map([...this.#closeRefused].map(([k, v]) => [k, v.why])), this.d.seen, st.now, owedDismissed(this.d.memory, st.sessions), new Set((this.snoozes?.entries() ?? []).map(([id]) => id)));
    this.closeView = Object.fromEntries(plan.map((p) => [p.session.sessionId, p.why !== null ? { why: p.why } : { at: p.at! }]));
    const due = plan.find((p) => p.due);
    if (!due || this.#closing) return;
    this.#closing = true;
    const s = due.session, key = autoCloseKey(s), label = psString(s.title ?? s.name);
    void close(Number(s.pid)).then((r) => (r.error ? psString(r.error) : null), (e: Error) => e.message).then((err) => {
      if (err) {
        this.#closeRefused.set(key, { at: st.now, why: err });
        this.#keep({ at: nowMs(), kind: 'auto', sessionId: s.sessionId, title: T(`${label} : pas fermée automatiquement`, `${label}: not closed automatically`), text: err });
      } else this.#keep({ at: nowMs(), kind: 'auto', sessionId: s.sessionId, title: T(`${label} : fermée automatiquement`, `${label}: closed automatically`), text: closedBecause(s, rule, due.outside) });
    }).finally(() => { this.#closing = false; });
  }

  /** Rappel d'une réponse attendue (`delays.notifyOwedAfterMinutes`, owed-remind.ts) : heure de la passe précédente. */
  #owedPrev = 0;
  /** Ce que reachAlerts a déjà annoncé (reach.ts). */
  #reachSaid: Map<string, string> = new Map();
  #owedRemind(st: { now: number; sessions: Session[] }): void {
    const delay = (this.d.cfg.notifyOwedAfterMinutes || 0) * 60_000, prev = this.#owedPrev;
    this.#owedPrev = st.now;
    if (!delay) return;
    const snoozed = new Set((this.snoozes?.entries() ?? []).map(([id]) => id));
    for (const s of owedReminders(st.sessions, this.d.seen, owedDismissed(this.d.memory, st.sessions), snoozed, delay, prev, st.now)) {
      const said = psString(s.reply).split('\n').map(netTrim).filter(Boolean).slice(-2).join(' ');
      this.notify('waiting', s, T(`${psString(s.title ?? s.name)} attend toujours ta réponse`, `${psString(s.title ?? s.name)} still awaits your reply`), said.length > 200 ? '…' + said.slice(said.length - 200) : said);
    }
  }
  /** Sessions remises à plus tard (snooze.ts), posées par le serveur HTTP. */
  snoozes: Snoozes | null = null;
  /** À l'heure dite, la session remise redevient « à relire » (marque « vu » retirée), avec un toast ; une remise dont
   *  la session s'est fermée ou a bougé tombe sans rien dire. */
  #snoozeWake(st: { now: number; sessions: Session[] }): void {
    const store = this.snoozes; if (!store) return;
    const { wake, drop } = snoozePass(store.entries(), st.sessions, st.now);
    for (const id of drop) store.drop(id);
    for (const s of wake) {
      store.drop(s.sessionId); this.d.setUnseen([s.sessionId]);
      this.notify('waiting', s, T(`${psString(s.title ?? s.name)} : remise à plus tard, c’est l’heure`, `${psString(s.title ?? s.name)}: put off until now`), psString(s.lastPrompt).slice(0, 200));
    }
  }
  /** Relance d'une session (Actions.relaunchMany, jamais forcée) et demandes en attente, posées par le serveur HTTP. */
  relaunch: ((pid: number) => Promise<Record<string, unknown>>) | null = null;
  later: RelaunchLater | null = null;
  /** « Redémarrage prévu » posé (reboot-planned.ts) : rien ne lance de tour ni de session sans toi. null : jamais. */
  held: (() => boolean) | null = null;
  /** Fermeture du dialogue de limite d'usage d'une session à relancer (Actions.closeQuotaDialog) : rend l'erreur, null
   *  si fermé. null : le dialogue n'est jamais touché, la demande attend comme avant. */
  closeQuota: ((pid: number) => Promise<string | null>) | null = null;
  /** Comptes rendus dus à la session qui a lancé (report-back.ts), posés par le serveur HTTP ; null : rien n'est rendu. */
  reports: Reports | null = null;
  /** Envoi d'un compte rendu (Actions.send, mis en file si la session travaille) : rend l'erreur, null si parti. */
  report: ((pid: number, text: string) => Promise<string | null>) | null = null;
  /** Dernier essai d'envoi par session lancée : un envoi refusé (dialogue, invite remplie) n'est retenté que 15 s plus tard. */
  #reportTried = new Map<string, number>();
  #reporting = false;

  /** Sessions lancées par `sd new --report` : UN envoi à la fois, hors de la boucle (l'envoi relit l'écran). Remis,
   *  ou abandonné avec une raison : noté dans la liste, sans toast. */
  #reportBack(st: { now: number; sessions: Session[] }): void {
    const store = this.reports, send = this.report; if (!store || !send) return;
    for (const [child, ask] of store.entries()) {
      const c = st.sessions.find((x) => x.sessionId === child), p = st.sessions.find((x) => x.sessionId === ask.parent);
      const step = reportStep(ask, c, p, st.now), label = c ? psString(c.title ?? c.name) : child.slice(0, 8);
      if (step.kind === 'wait') { if (step.seen) store.mark(child, { seen: true }); continue; }
      if (step.kind === 'drop') {
        store.drop(child); this.#reportTried.delete(child);
        if (step.why) this.#keep({ at: nowMs(), kind: 'auto', sessionId: child, title: T(`${label} : pas de compte rendu`, `${label}: no report`), text: step.why });
        continue;
      }
      if (this.#reporting || st.now - (this.#reportTried.get(child) ?? 0) < 15_000) continue;
      this.#reporting = true; this.#reportTried.set(child, st.now);
      const what = step.what, final = step.final, blockedAt = c ? Number(c.statusSince) : 0, to = psString(p!.title ?? p!.name);
      void send(Number(p!.pid), reportText(what, child, c)).catch((e: Error) => e.message || 'erreur').then((err) => {
        if (err) return;                                   // refusé : retenté au plus tôt dans 15 s, jusqu'au délai de la demande
        if (final) { store.drop(child); this.#reportTried.delete(child); } else store.mark(child, { seen: true, blockedAt });
        this.#keep({ at: nowMs(), kind: 'auto', sessionId: child, title: T(`${label} : compte rendu remis à « ${to} »`, `${label}: report delivered to “${to}”`),
          text: what === 'reply' ? T('fin de son tour', 'end of its turn') : what === 'blocked' ? T('bloquée sur une question', 'blocked on a question') : what === 'closed' ? T('fermée sans réponse', 'closed without a reply') : T('jamais apparue', 'never listed') });
      }).finally(() => { this.#reporting = false; });
    }
  }

  /** Relances refusées (laterKey → heure et raison) : pas retentées avant le tour suivant. */
  #laterRefused = new Map<string, { at: number; why: string }>();
  #relaunching = false;
  /** Dialogues de limite d'usage déjà tentés (laterKey → heure, et pourquoi il n'a pas été fermé) : un essai par tour. */
  #quotaTried = new Map<string, { at: number; why: string | null }>();
  #closingQuota = false;
  /** Demandes dont la session manque à la liste (identifiant → première passe sans elle) : dite fermée après LATER_GONE_MS. */
  #laterGone = new Map<string, number>();

  /** Sessions à relancer à la fin de leur tour (relaunch-later.ts) : UNE à la fois, hors de la boucle (/exit attend
   *  la sortie, puis la reprise). Relancée, refusée ou abandonnée : notée dans la liste, sans toast. */
  #relaunchLater(st: { now: number; sessions: Session[] }): void {
    const store = this.later, run = this.relaunch; if (!store || !run) return;
    for (const [k, v] of this.#laterRefused) if (st.now - v.at > 24 * 3600e3) this.#laterRefused.delete(k);
    for (const [k, v] of this.#quotaTried) if (st.now - v.at > 24 * 3600e3) this.#quotaTried.delete(k);
    for (const id of this.#laterGone.keys()) if (!store.entries().some(([x]) => x === id)) this.#laterGone.delete(id);
    let due: Session | null = null, stuck: Session | null = null;
    for (const [id, at] of store.entries()) {
      const s = st.sessions.find((x) => x.sessionId === id);
      // Absente : fermée, ou liste incomplète à cette passe (pilote muet, relance en cours). On attend avant de conclure.
      if (s) this.#laterGone.delete(id);
      else { const since = this.#laterGone.get(id) ?? st.now; this.#laterGone.set(id, since); if (st.now - since < LATER_GONE_MS) continue; this.#laterGone.delete(id); }
      const step = laterStep(at, s, s ? this.#laterRefused.get(laterKey(s))?.why : undefined, st.now);
      if (step.kind === 'drop') {
        store.drop(id);
        if (step.why) this.#keep({ at: nowMs(), kind: 'auto', sessionId: id, title: T(`${s ? psString(s.title ?? s.name) : id.slice(0, 8)} : pas relancée`, `${s ? psString(s.title ?? s.name) : id.slice(0, 8)}: not restarted`), text: step.why });
      } else if (step.kind === 'wait') {
        // Dialogue de limite d'usage : il ne se fermera pas seul. Le serveur le ferme, un essai par tour.
        const quota = !!s && this.#laterRefused.get(laterKey(s)) === undefined && quotaBlocked(s), tried = quota ? this.#quotaTried.get(laterKey(s!)) : undefined;
        store.why.set(id, tried?.why ? T(`${step.why} — non fermé : ${tried.why}`, `${step.why} — not closed: ${tried.why}`) : step.why);
        if (quota && !tried) stuck ??= s!;
      } else { store.why.delete(id); due ??= s!; }
    }
    if (stuck && this.closeQuota && !this.#closingQuota) {
      this.#closingQuota = true;
      const s = stuck, key = laterKey(s), label = psString(s.title ?? s.name);
      this.#quotaTried.set(key, { at: st.now, why: null });
      void this.closeQuota(Number(s.pid)).catch((e: Error) => e.message).then((err) => {
        if (err) this.#quotaTried.set(key, { at: st.now, why: err });
        this.#keep({ at: nowMs(), kind: 'auto', sessionId: s.sessionId,
          title: err ? T(`${label} : dialogue de limite d’usage non fermé`, `${label}: usage limit dialog not closed`) : T(`${label} : dialogue de limite d’usage fermé`, `${label}: usage limit dialog closed`),
          text: err ? T(`${err} — elle ne sera pas relancée tant qu’il est ouvert`, `${err} — it will not restart while it is open`) : T('pour la relancer comme demandé : Échap, « s’arrêter et attendre »', 'to restart it as asked: Esc, "stop and wait"') });
      }).finally(() => { this.#closingQuota = false; });
    }
    if (!due || this.#relaunching) return;
    this.#relaunching = true;
    const s = due, key = laterKey(s), label = psString(s.title ?? s.name);
    void run(Number(s.pid)).then((r) => {
      const skipped = Array.isArray(r.skipped) ? r.skipped as { why?: unknown }[] : [], done = Array.isArray(r.relaunched) ? r.relaunched.length : 0;
      return done ? null : psString(skipped[0]?.why) || T('relance sans effet', 'restart had no effect');
    }, (e: Error) => e.message).then((err) => {
      if (err) {
        this.#laterRefused.set(key, { at: st.now, why: err }); store.why.set(s.sessionId, err);
        this.#keep({ at: nowMs(), kind: 'auto', sessionId: s.sessionId, title: T(`${label} : pas relancée à la fin de son tour`, `${label}: not restarted at the end of its turn`), text: T(`${err} — nouvel essai à la fin du tour suivant`, `${err} — next try at the end of the following turn`) });
      } else {
        store.drop(s.sessionId);
        this.#keep({ at: nowMs(), kind: 'auto', sessionId: s.sessionId, title: T(`${label} : relancée à la fin de son tour`, `${label}: restarted at the end of its turn`), text: T('comme demandé : le process a redémarré, la conversation est reprise', 'as asked: the process restarted, the conversation is resumed') });
      }
    }).finally(() => { this.#relaunching = false; });
  }

  /** Version de Claude Code installée sur le poste (claude-code.ts), posée par le serveur HTTP ; null : pas lue. */
  installed: (() => string | null) | null = null;
  /** Une relance ou une fermeture groupée est-elle en cours ? La relance automatique attend sa fin. */
  busy: (() => boolean) | null = null;
  /** Relances automatiques refusées (autoRestartKey → heure) : pas retentées avant le tour suivant. */
  #restartRefused = new Map<string, number>();
  /** Version sur laquelle une session relancée n'est pas revenue : plus rien n'est relancé tant qu'elle est installée. */
  #restartStopped: string | null = null;
  /** Bilan de la série en cours, dit en UNE ligne quand il n'y a plus rien à relancer. */
  #restartTally: { version: string; done: number; refused: string[] } | null = null;

  /** Sessions en retard d'une version de Claude Code (`autoRestart`, auto-restart.ts) : UNE à la fois, hors de la boucle,
   *  par la même relance que le bouton. Une session qui ne revient pas arrête la série, avec un toast. */
  #autoRestart(st: { now: number; sessions: Session[] }): void {
    for (const [k, at] of this.#restartRefused) if (st.now - at > 7 * 24 * 3600e3) this.#restartRefused.delete(k);
    const rule = this.d.cfg.autoRestart, run = this.relaunch, version = this.installed?.() ?? null;
    if (!run || this.#relaunching) return;
    const keep = new Set([...Object.entries(this.closeView).filter(([, v]) => v.at !== undefined).map(([id]) => id), ...(this.later?.entries() ?? []).map(([id]) => id)]);
    const s = rule?.enabled && version !== this.#restartStopped && !this.busy?.()
      ? autoRestartDue(st.sessions, rule, version, { held: this.d.waits?.holding() ?? new Map<string, Hold>(), refused: new Set(this.#restartRefused.keys()), seen: this.d.seen, keep }, st.now)[0] : undefined;
    if (!s) {
      const t = this.#restartTally; this.#restartTally = null;
      if (t) this.#keep({ at: nowMs(), kind: 'auto', sessionId: null, title: T(`Claude Code v${t.version} : ${t.done} session(s) relancée(s) automatiquement`, `Claude Code v${t.version}: ${t.done} session(s) restarted automatically`),
        text: t.refused.length ? T(`${t.refused.length} laissée(s) : `, `${t.refused.length} left alone: `) + t.refused.slice(0, 5).join(' ; ') + (t.refused.length > 5 ? ' …' : '') : T('elles étaient au repos sur une version plus ancienne ; les conversations sont reprises', 'they were idle on an older version; the conversations are resumed') });
      return;
    }
    this.#relaunching = true;
    const label = psString(s.title ?? s.name), tally = (this.#restartTally ??= { version: version!, done: 0, refused: [] });
    tally.version = version!;
    void run(Number(s.pid)).then((r) => {
      const skip = Array.isArray(r.skipped) ? (r.skipped as { why?: unknown; lost?: unknown }[])[0] : undefined;
      if (Array.isArray(r.relaunched) && r.relaunched.length) { tally.done++; return; }
      const why = psString(skip?.why) || T('relance sans effet', 'restart had no effect');
      this.#restartRefused.set(autoRestartKey(s), st.now); tally.refused.push(`${label} (${why})`);
      if (!skip?.lost) return;
      this.#restartStopped = version;
      this.notify('waiting', s, T(`${label} : pas revenue après sa relance automatique`, `${label}: did not come back after its automatic restart`),
        T(`${why} — les autres sessions ne sont plus relancées sur la v${version}`, `${why} — the other sessions are no longer restarted on v${version}`));
    }, (e: Error) => { this.#restartRefused.set(autoRestartKey(s), st.now); tally.refused.push(`${label} (${e.message})`); })
      .finally(() => { this.#relaunching = false; });
  }

  /** Réouverture de plusieurs sessions (Actions.reopenMany), posée par le serveur HTTP ; null : rien n'est rouvert seul. */
  reopen: ((ids: string[]) => Promise<Record<string, unknown>>) | null = null;

  /** Sessions rouvertes sans clic après un redémarrage de la machine (`autoReopen`, auto-reopen.ts) : une seule fois,
   *  au démarrage du serveur qui a constaté ce redémarrage, `afterSeconds` après. Notée dans la liste, sans toast ;
   *  ce qui n'a pas été rouvert reste proposé par la page. */
  #autoReopen(st: { now: number; sessions: Session[] }): void {
    const d = this.d; if (!d.rebootFresh) return;
    const rule = d.cfg.autoReopen, reopen = this.reopen;
    if (!reopen || !rule?.enabled) { d.rebootFresh = false; return; }
    if (nowMs() - this.#born < rule.afterSeconds * 1000) return;
    d.rebootFresh = false;
    d.rebootView.at = 0;
    const { ids, left } = autoReopenPick(rule, d.rebootInfo(st.sessions), nowMs() - d.bootMs);
    if (!ids.length) return;
    const title = T('Après le redémarrage de la machine', 'After the restart of the machine');
    void reopen(ids).then((r) => {
      d.rebootView.at = 0;
      const n = Number(r.opened) || 0, rest = left + (Number(r.skipped) || 0);
      const more = rest ? T(` — ${rest} reste${rest > 1 ? 'nt' : ''} proposée${rest > 1 ? 's' : ''}`, ` — ${rest} still offered`) : '';
      this.#keep({ at: nowMs(), kind: 'auto', sessionId: null, title, text: r.error ? T(`rien n'a été rouvert automatiquement : ${psString(r.error)}`, `nothing was reopened automatically: ${psString(r.error)}`)
        : T(`${n} session${n > 1 ? 's' : ''} rouverte${n > 1 ? 's' : ''} automatiquement`, `${n} session${n > 1 ? 's' : ''} reopened automatically`) + more });
    }, (e: Error) => { this.#keep({ at: nowMs(), kind: 'auto', sessionId: null, title, text: T(`rien n'a été rouvert automatiquement : ${e.message}`, `nothing was reopened automatically: ${e.message}`) }); });
  }

  /** Update-PrState : relance gh toutes les 5 min sur les PR connues. */
  #updatePrState(): void {
    if (this.#prRunning || nowMs() - this.#prAsked < 5 * 60000) return;
    // Les PR des sessions, et celles que des points restés ouverts attendent (point-prs.ts).
    const awaited = this.d.awaitedPrs();
    const urls = [...new Set([...[...this.d.metaCache.values()].map((m) => m.prUrl).filter((u): u is string => !!u), ...awaited])].sort();
    if (!urls.length) return;
    this.#prAsked = nowMs(); this.#prRunning = true;
    // Une PR attendue déjà mergée est redemandée une fois si sa date de merge manque : c'est elle qui dit si le point l'attendait.
    refreshPrs(this.d, urls, new Set(awaited)).catch(() => undefined).finally(() => { this.#prRunning = false; });
  }
  /** Update-GitState : toutes les 3 min ; la première lecture d'un serveur qui a repris l'état du précédent attend 30 s (gitRefreshDue). */
  #updateGitState(sessions: Session[]): void {
    if (!gitRefreshDue(nowMs(), this.#gitAsked, this.#born, Object.keys(this.d.gitState).length > 0)) return;
    this.#gitAsked = nowMs();
    startGitRefresh(this.d, sessions.map((s) => s.gitDir)).catch(() => undefined);
  }

  /** Update-SeenFromForeground : onglet « à relire » au premier plan, toi au clavier, deux passes de suite. */
  async #seenFromForeground(sessions: Session[]): Promise<void> {
    const unseen = sessions.filter((s) => s.done);
    let fg: string | null = null;
    if (unseen.length && (await this.d.driver.call('idleSeconds', {})) < 60) fg = await this.d.driver.call('foregroundTitle', {});
    if (!fg) { this.#fgCandidate = null; return; }
    const same: Session[] = [];
    for (const s of sessions) { let t: string | null = null; try { t = await this.d.driver.call('title', { pid: Number(s.pid) }); } catch { /* idem */ } if (ieq(t, fg)) same.push(s); }
    const hit = same.length === 1 && same[0]!.done ? same[0]!.sessionId : null;
    if (hit && hit === this.#fgCandidate) { this.d.setSeen([hit]); this.#fgCandidate = null; } else this.#fgCandidate = hit;
  }

  /** Watch-Waiting */
  async tick(st: { now: number; sessions: Session[] }): Promise<void> {
    const cfg = this.d.cfg;
    // Update-PrState : relu ici, pas au calcul de l'état — sans surveillance (-NoBackground), le .ps1 n'a pas d'état des PR.
    this.d.readPrState();
    if (cfg.primary) { try { this.#updatePrState(); } catch { /* idem */ } }
    try { this.#updateGitState(st.sessions); } catch { /* idem */ }
    if (!cfg.primary) return;
    // « Lancée mais rien ne tourne » (launch-watch.ts) : une notification par lancement, la page garde le bandeau.
    try {
      for (const l of this.d.launches.takeAlerts()) {
        const c = probableCause(l, this.d.trusted(l.cwd));
        this.notify('launch', { sessionId: null, pid: 0 }, T('Nouvelle session : rien ne tourne', 'New session: nothing is running'), `${leaf(l.cwd) || l.cwd} — ${c.text}`);
      }
    } catch { /* idem */ }
    if (this.launcher.enabled) try { await this.launcher.runAlerts((t, x, hd) => this.notify('launcher', { sessionId: null, pid: 0 }, t, x, hd)); } catch { /* idem */ }
    // Consignes de livraison par demande : le serveur principal tape l'ordre quand la PR est prête (launcher.ts).
    if (this.launcher.enabled) try { await this.launcher.standingTick((t, x, hd) => this.notify('launcher', { sessionId: null, pid: 0 }, t, x, hd)); } catch { /* idem */ }
    if (this.automations?.enabled) try {          // échecs des automates du poste seulement (passAlerts)
      for (const { def, pass, health } of this.automations.alerts()) {
        const what = health ? pass.health!.label : pass.level === 'error' ? 'échec' : 'alerte répétée';
        this.notify('automation', { sessionId: pass.sessionId, pid: 0 }, `${def.icon ? def.icon + ' ' : ''}${def.label} : ${what}`, pass.summary, undefined, `${def.id}:${pass.run}`);
      }
    } catch { /* idem */ }
    // PR arrivée en production (module « deployments ») : le clic ramène à la session ; sans session ouverte sur cette
    // PR, à la dernière fermée qui la portait (cas courant : PR mergée, la session a pu se fermer avant la production).
    if (this.deployments?.enabled) try { for (const a of this.deployments.alerts(st.sessions, st.now, (url, open) => this.d.closedWithPr(url, open))) this.notify('deploy', a.session, a.title, a.text); } catch { /* idem */ }
    // Ticket attendu par un point resté ouvert, arrivé à un état « fini » (point-tickets.ts) : le clic ouvre l'écran des points.
    if (this.d.cfg.primary) try { for (const a of this.d.pointTickets.alerts(st.now, this.d.cfg.modules.tickets, this.d.points.awaiting(), (id) => this.d.metaCache.get(id)?.title ?? null)) this.notify('point', { sessionId: a.sessionId, pid: 0 }, a.title, a.text); } catch { /* idem */ }
    // Pull request attendue par un point resté ouvert, mergée (point-prs.ts) : même annonce, même mémoire.
    if (this.d.cfg.primary) try {
      const tk = this.d.cfg.modules.tickets, title = (id: string): string | null => this.d.metaCache.get(id)?.title ?? null;
      const aw = this.d.points.awaiting(), repoOf = (id: string): string | null => this.d.prRepoOf(id), own = (id: string): string | null => this.d.metaCache.get(id)?.prUrl ?? null;
      // Une mise en production attendue passe devant le merge (point-prod.ts) : « mise en production de la PR #42 » n'est pas prête au merge.
      const prod = prodAlerts(aw, repoOf, own, (url) => this.d.prInfo(url), (url) => this.d.prodOf?.(url) ?? null, title, (a) => !!awaitedTicket(a.wait, tk));
      const items = prAlerts(aw, repoOf, (url) => this.d.prInfo(url), title, (a) => !!awaitedTicket(a.wait, tk) || !!prodPrUrl(a.wait, repoOf(a.sessionId), own(a.sessionId)));
      for (const a of this.d.pointTickets.once(st.now, [...prod, ...items])) this.notify('point', { sessionId: a.sessionId, pid: 0 }, a.title, a.text);
    } catch { /* idem */ }
    // Attentes sur quelqu'un d'autre (waits.ts) : restées sans réponse, puis récaps à envoyer. Textes du module.
    if (this.d.waits) try { for (const a of waitAlertsGrouped(this.d.waits.alerts(st))) this.notify('waiting', a.session, a.title, a.text); } catch { /* idem */ }
    if (this.d.waits) try { for (const a of this.d.waits.digests(st.now)) this.notify('waiting', { sessionId: null, pid: 0 }, a.title, a.text); } catch { /* idem */ }
    try { await this.#seenFromForeground(st.sessions); } catch { /* idem */ }
    // Redémarrage prévu : ni proposition lancée seule, ni réouverture, ni relance différée, ni compte rendu tapé dans
    // la session mère — tout cela attend, gardé, la fin du mode (reboot-planned.ts).
    const held = this.held?.() ?? false;
    if (!held) try { await this.#autoLaunch(st); } catch { /* idem */ }
    try { this.#snoozeWake(st); } catch { /* idem */ }
    try { this.#owedRemind(st); } catch { /* idem */ }
    // Session qu'on n'atteint plus (reach.ts) : process jumeaux, envois refusés en boucle — une annonce par cas.
    try { const r = reachAlerts(st.sessions, this.#reachSaid); this.#reachSaid = r.said; for (const x of r.alerts) this.notify('waiting', x.session, x.title, x.text); } catch { /* idem */ }
    try { this.#autoClose(st); } catch { /* idem */ }
    if (!held) try { this.#autoReopen(st); } catch { /* idem */ }
    if (!held) try { this.#relaunchLater(st); } catch { /* idem */ }
    if (!held) try { this.#autoRestart(st); } catch { /* idem */ }
    if (!held) try { this.#reportBack(st); } catch { /* idem */ }
    for (const s of st.sessions) {
      if (s.headless) continue;
      const label = psString(s.title ?? s.name);
      const said = psString(s.reply).split('\n').map(netTrim).filter(Boolean).slice(-2);
      let detail = said.length ? said.join(' ') : `${psString(s.name)} — ${psString(s.lastPrompt)}`;
      if (detail.length > 200) detail = '…' + detail.slice(detail.length - 200);
      if (ieq(s.status, 'idle')) {
        const start = this.#workStart.get(s.sessionId); this.#workStart.delete(s.sessionId);
        if (start && cfg.notifyDoneAfterMinutes > 0 && s.statusSince - start >= cfg.notifyDoneAfterMinutes * 60000) {
          const min = roundHalfEven((s.statusSince - start) / 60000);
          this.notify('done', s, `${label} a terminé (${min} min)`, detail);
        }
      } else if (!this.#workStart.get(s.sessionId)) {
        this.#workStart.set(s.sessionId, this.#seeded ? s.statusSince : st.now);
      }
      if (!ieq(s.status, 'waiting')) { this.#notified.delete(s.sessionId); continue; }
      if (this.#notified.get(s.sessionId) === s.statusSince) continue;
      if (!this.#seeded) { this.#notified.set(s.sessionId, s.statusSince); continue; }
      if (cfg.notifyAfterSeconds <= 0 || st.now - s.statusSince < cfg.notifyAfterSeconds * 1000) continue;
      this.#notified.set(s.sessionId, s.statusSince);
      const n = waitingNote(s, label, detail);
      this.notify('waiting', s, n.title, n.text);
    }
    this.#seeded = true;
  }
}


/** Notification d'une session qui attend. Un aparté « /btw » ouvert (`btw`, vu à l'écran par le serveur) la fait
 *  attendre à lui seul (`waitingFor` « dialog open ») : aucun message ne lui parvient tant qu'il est ouvert. Une question
 *  posée par le tour pendant l'aparté reste cachée sous son cadre (`waitingFor` autre). Pure. */
export function waitingNote(s: Record<string, unknown>, label: string, detail: string): { title: string; text: string } {
  if (!s.btw) return { title: `${label} attend une réponse`, text: detail };
  if (psString(s.waitingFor) && psString(s.waitingFor) !== 'dialog open') {
    return { title: `${label} attend une réponse, sous l'aparté /btw`, text: `Une question attend sous l'aparté ouvert : ferme-le pour y répondre. — ${detail}` };
  }
  return { title: `${label} : aparté /btw ouvert`, text: `Tant qu'il est ouvert, aucun message ne parvient à la session : ferme-le une fois lu. — ${detail}` };
}

/** L'écran de la page qu'une notification ouvre (navigateurs abonnés, commandes d'événement) : la passe, le run, le
 *  lanceur, la tâche sans terminal (`?task=`, jamais une session : elle n'en a pas à montrer), sinon la session. Pure. */
export function pageQuery(kind: string, sessionId: string | null, hd?: string, pass?: string): string {
  if (pass) return `?pass=${encodeURIComponent(pass)}`;
  if (hd) return `?run=${hd}`;
  if (kind === 'launcher') return '?view=launcher';
  if (kind === 'headless') return sessionId ? `?task=${encodeURIComponent(sessionId)}` : '?view=headless';
  return sessionId ? `?sel=${encodeURIComponent(sessionId)}` : '';
}

/** Ce qu'ouvre le clic sur un toast : la page (passe, run, lanceur, accueil), ou l'onglet de la session par
 *  `cc-focus://<pid>/<id de session>` — l'identifiant sert quand la session s'est fermée depuis : focus-session.ps1
 *  ouvre alors la page sur elle. Sans process (session déjà fermée) : la page, directement. Pure. */
export function toastLaunch(url: string, kind: string, session: { sessionId: string | null; pid: number }, hd?: string, pass?: string): string {
  if (pass) return `${url}?pass=${encodeURIComponent(pass)}`;
  if (hd) return `${url}?run=${hd}`;
  if (kind === 'launcher') return `${url}?view=launcher`;
  if (kind === 'point') return `${url}?view=points`;
  if (kind === 'reply') return `${url}?view=chats`;   // un collègue a répondu à un prompt rapide : l'écran des conversations
  if (kind === 'environment') return `${url}?view=envs`;   // emplacements tous pris, libération en échec : l'écran des environnements   // un point peut être repris : l'écran des points, où il est marqué
  if (kind === 'headless') return url + pageQuery(kind, session.sessionId && /^[0-9a-f-]{36}$/i.test(session.sessionId) ? session.sessionId : null);   // une tâche sans terminal : sa ligne sur l'écran « Sans terminal »
  if (kind === 'launch' || kind === 'handoff' || kind === 'connection' || kind === 'call') return url;
  const sid = session.sessionId && /^[0-9a-f-]{36}$/i.test(session.sessionId) ? session.sessionId : null;
  if (!(session.pid > 0)) return sid ? `${url}?sel=${sid}` : url;
  return `cc-focus://${session.pid}${sid ? '/' + sid : ''}`;
}

/** Register-FocusProtocol : le clic sur un toast ouvre cc-focus://<pid>/<id de session>, branché sur focus-session.ps1 ;
 *  `page` : l'adresse de la page, que le script ouvre sur la session quand son onglet n'existe plus. */
export function registerFocusProtocol(legacyDir: string, page: string): Promise<void> {
  const reg = (args: string[]): Promise<void> => new Promise((ok) => { execFile('reg.exe', args, { windowsHide: true }, () => ok()); });
  return new Promise<string>((ok) => execFile('where.exe', ['pwsh'], { windowsHide: true }, (_e, out) => ok(String(out ?? '').split(/\r?\n/)[0]!.trim() || 'pwsh')))
    .then(async (pwsh) => {
      const key = 'HKCU\\Software\\Classes\\cc-focus';
      const cmd = `"${pwsh}" -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "${join(legacyDir, 'focus-session.ps1')}" -Uri "%1" -Page "${page}"`;
      await reg(['add', key, '/ve', '/d', 'URL:Session Claude Code', '/f']);
      await reg(['add', key, '/v', 'URL Protocol', '/d', '', '/f']);
      await reg(['add', `${key}\\shell\\open\\command`, '/ve', '/d', cmd, '/f']);
    });
}
