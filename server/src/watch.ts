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
import { autoLaunchDue, autoLaunchKey } from './auto-launch.ts';
import { autoReopenPick } from './auto-reopen.ts';
import { autoCloseKey, autoClosePlan, closedBecause, teamsHolding } from './auto-close.ts';
import { Actions } from './actions.ts';
import { laterKey, laterStep, type RelaunchLater } from './relaunch-later.ts';
import { T } from './i18n.ts';
import { hostname } from 'node:os';
import type { EventCommands } from './events.ts';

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
  #teamsAlerted = new Set<string>();
  /** Module « events » : commandes du poste lancées à chaque notification (posé par le serveur HTTP ; null : rien). */
  events: EventCommands | null = null;
  /** Adresse distante du poste (relais), pour le lien que reçoit une commande d'événement. */
  remoteOrigin: () => string | null = () => null;
  /** Propositions déjà lancées sans clic (autoLaunchKey → heure) : une fois par tour, réussie ou non. */
  #autoDone = new Map<string, number>();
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
    const entries = this.d.cfg.modules.events;
    if (this.events && entries.length) {
      // Le lien de la page (pas cc-focus://, qui n'ouvre rien ailleurs que sur ce poste).
      const q = pass ? `?pass=${encodeURIComponent(pass)}` : hd ? `?run=${hd}` : kind === 'launcher' ? '?view=launcher' : session.sessionId ? `?sel=${encodeURIComponent(session.sessionId)}` : '';
      const remote = this.remoteOrigin();
      this.events.emit(entries, { kind, at: nowMs(), title, text, sessionId: session.sessionId, url: this.d.cfg.url + q, remoteUrl: remote ? `${remote.replace(/\/+$/, '')}/${q}` : null, machine: hostname() });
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
  async #autoLaunch(st: { now: number; sessions: Session[] }): Promise<void> {
    for (const [k, at] of this.#autoDone) if (st.now - at > 24 * 3600e3) this.#autoDone.delete(k);
    if (!this.launch) return;
    const due = autoLaunchDue(st.sessions, this.d.cfg.autoLaunch, new Set(this.#autoDone.keys()), st.now)[0];
    if (!due) return;
    this.#autoDone.set(autoLaunchKey(due.session, due.text), st.now);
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
    const held = this.d.cfg.modules.teams ? teamsHolding(this.d.teamsWaits()) : new Map<string, 'open' | 'replied'>();
    const plan = autoClosePlan(st.sessions, rule, Actions.closable, held, new Map([...this.#closeRefused].map(([k, v]) => [k, v.why])), this.d.seen, st.now);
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

  /** Relance d'une session (Actions.relaunchMany, jamais forcée) et demandes en attente, posées par le serveur HTTP. */
  relaunch: ((pid: number) => Promise<Record<string, unknown>>) | null = null;
  later: RelaunchLater | null = null;
  /** Relances refusées (laterKey → heure et raison) : pas retentées avant le tour suivant. */
  #laterRefused = new Map<string, { at: number; why: string }>();
  #relaunching = false;

  /** Sessions à relancer à la fin de leur tour (relaunch-later.ts) : UNE à la fois, hors de la boucle (/exit attend
   *  la sortie, puis la reprise). Relancée, refusée ou abandonnée : notée dans la liste, sans toast. */
  #relaunchLater(st: { now: number; sessions: Session[] }): void {
    const store = this.later, run = this.relaunch; if (!store || !run) return;
    for (const [k, v] of this.#laterRefused) if (st.now - v.at > 24 * 3600e3) this.#laterRefused.delete(k);
    let due: Session | null = null;
    for (const [id, at] of store.entries()) {
      const s = st.sessions.find((x) => x.sessionId === id);
      const step = laterStep(at, s, s ? this.#laterRefused.get(laterKey(s))?.why : undefined, st.now);
      if (step.kind === 'drop') {
        store.drop(id);
        if (step.why) this.#keep({ at: nowMs(), kind: 'auto', sessionId: id, title: T(`${s ? psString(s.title ?? s.name) : id.slice(0, 8)} : pas relancée`, `${s ? psString(s.title ?? s.name) : id.slice(0, 8)}: not restarted`), text: step.why });
      } else if (step.kind === 'wait') store.why.set(id, step.why);
      else { store.why.delete(id); due ??= s!; }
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
    const urls = [...new Set([...this.d.metaCache.values()].map((m) => m.prUrl).filter((u): u is string => !!u))].sort();
    if (!urls.length) return;
    this.#prAsked = nowMs(); this.#prRunning = true;
    refreshPrs(this.d, urls).catch(() => undefined).finally(() => { this.#prRunning = false; });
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
      for (const { def, pass } of this.automations.alerts()) {
        const what = pass.level === 'error' ? 'échec' : 'alerte répétée';
        this.notify('automation', { sessionId: pass.sessionId, pid: 0 }, `${def.icon ? def.icon + ' ' : ''}${def.label} : ${what}`, pass.summary, undefined, `${def.id}:${pass.run}`);
      }
    } catch { /* idem */ }
    // PR arrivée en production (module « deployments ») : le clic ramène à la session ; sans session ouverte sur cette
    // PR, à la dernière fermée qui la portait (cas courant : PR mergée, la session a pu se fermer avant la production).
    if (this.deployments?.enabled) try { for (const a of this.deployments.alerts(st.sessions, st.now, (url, open) => this.d.closedWithPr(url, open))) this.notify('deploy', a.session, a.title, a.text); } catch { /* idem */ }
    if (cfg.modules.teams) try { for (const a of teamsAlertsGrouped(teamsAlertsDue(this.d.teamsWaits(), this.#teamsAlerted, st))) this.notify('waiting', a.session, a.title, a.text); } catch { /* idem */ }
    if (cfg.modules.teams) try { for (const a of teamsDigestsDue(this.d.teamsWaits(), this.#teamsAlerted, st.now)) this.notify('waiting', { sessionId: null, pid: 0 }, a.title, a.text); } catch { /* idem */ }
    try { await this.#seenFromForeground(st.sessions); } catch { /* idem */ }
    try { await this.#autoLaunch(st); } catch { /* idem */ }
    try { this.#autoClose(st); } catch { /* idem */ }
    try { this.#autoReopen(st); } catch { /* idem */ }
    try { this.#relaunchLater(st); } catch { /* idem */ }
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
      this.notify('waiting', s, `${label} attend une réponse`, detail);
    }
    this.#seeded = true;
  }
}

/** Récap groupé proposé par teams-watcher.ts (`digests` du résumé) ⇒ une notification, une seule fois par récap ; au
 * démarrage, un récap proposé depuis plus de 10 min n'est pas renotifié. Tant que l'utilisateur ne l'a ni envoyé ni
 * écarté, les relances de ses points sont retenues : il faut qu'il le sache. `alerted` : tenu par l'appelant. Pure. */
export function teamsDigestsDue(summary: unknown, alerted: Set<string>, now: number): { title: string; text: string }[] {
  const out: { title: string; text: string }[] = [];
  const list = (summary as { digests?: unknown } | null)?.digests;
  if (!Array.isArray(list)) return out;
  for (const d of list as Record<string, unknown>[]) {
    if (!d || typeof d.chatId !== 'string' || !Array.isArray(d.items)) continue;
    const key = `digest:${d.chatId}:${psString(d.at)}`;
    if (alerted.has(key)) continue;
    alerted.add(key);
    if (now - Number(d.at) > 600000) continue;
    const who = d.label ? psString(d.label) : 'un chat Teams';
    out.push({ title: `📋 Récap à envoyer — ${who}`, text: `${d.items.length} points en attente de réponse : un seul message à la place des relances (💬 Conversations)` });
  }
  return out;
}

export interface TeamsAlert { session: { sessionId: string | null; pid: number }; title: string; text: string; /** Qui n'a pas répondu (chat, ticket). */ who: string }
/** Plusieurs alertes au même tour — les attentes sur ticket arrivent toutes à l'échéance du matin — ⇒ UNE notification,
 * qui les compte et nomme les trois premières ; son clic ouvre la page. Une seule alerte : telle quelle. Pure. */
export function teamsAlertsGrouped(list: TeamsAlert[]): TeamsAlert[] {
  if (list.length < 2) return list;
  const short = (s: string) => (s.length > 48 ? s.slice(0, 47) + '…' : s);
  const names = [...new Set(list.map((a) => a.who))];
  const text = names.slice(0, 3).map(short).join(' · ') + (names.length > 3 ? ` · +${names.length - 3}` : '');
  return [{ session: { sessionId: null, pid: 0 }, title: `🔔 ${list.length} attentes restées sans réponse`, text, who: names.join(', ') }];
}

/** Send-TeamsAlerts : une attente Teams restée sans réponse après les relances (alertedAt posé par teams-watcher.ts)
 * ⇒ une notification Windows, une seule fois par message ; au démarrage, une alerte de plus de 10 min n'est pas
 * renotifiée. `alerted` est tenu par l'appelant (mémoire du process, comme $teamsAlerted du .ps1). Pure. */
export function teamsAlertsDue(summary: unknown, alerted: Set<string>, st: { now: number; sessions: Session[] }): TeamsAlert[] {
  const out: TeamsAlert[] = [];
  const sessions = (summary as { sessions?: Record<string, unknown> } | null)?.sessions;
  if (!sessions || typeof sessions !== 'object') return out;
  for (const [sid, list] of Object.entries(sessions)) {
    for (const w of (Array.isArray(list) ? list : [list]) as Record<string, unknown>[]) {
      if (!w || !w.alertedAt || alerted.has(String(w.messageId))) continue;
      alerted.add(String(w.messageId));
      if (st.now - Number(w.alertedAt) > 600000) continue;
      const s = st.sessions.find((x) => x.sessionId === sid);
      const who = w.chatLabel ? psString(w.chatLabel) : 'le chat Teams';
      const label = s ? psString(s.title ?? s.name) : sid.slice(0, 8);
      out.push({ session: { sessionId: sid, pid: s ? Number(s.pid) : 0 }, title: `🔔 ${who} n'a pas répondu (${psString(w.reminders)} relances)`, text: `${label} — « ${psString(w.excerpt)} »`, who });
    }
  }
  return out;
}

/** Ce qu'ouvre le clic sur un toast : la page (passe, run, lanceur, accueil), ou l'onglet de la session par
 *  `cc-focus://<pid>/<id de session>` — l'identifiant sert quand la session s'est fermée depuis : focus-session.ps1
 *  ouvre alors la page sur elle. Sans process (session déjà fermée) : la page, directement. Pure. */
export function toastLaunch(url: string, kind: string, session: { sessionId: string | null; pid: number }, hd?: string, pass?: string): string {
  if (pass) return `${url}?pass=${encodeURIComponent(pass)}`;
  if (hd) return `${url}?run=${hd}`;
  if (kind === 'launcher') return `${url}?view=launcher`;
  if (kind === 'launch' || kind === 'handoff' || kind === 'connection') return url;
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
