// MODULE « teams », côté cœur — ce que le serveur lit du veilleur (teams-watcher.ts), derrière le contrat de waits.ts.
//
// Le veilleur tient un résumé de ses attentes (`_summary.json` de son dossier d'état : par session, les attentes
// vivantes ; les récaps groupés proposés). Ce fichier est le SEUL du serveur qui en lise les champs pour le cœur : il en
// tire les sessions retenues et les notifications, avec leurs textes. Le cœur (state.ts, watch.ts, auto-close.ts) ne
// connaît que `WaitsSource`.

import { join } from 'node:path';
import { sessionRooms } from './teams-watcher.ts';
import { fileStamp, psString, readJson } from './util.ts';
import { agoText, undeliveredCrossed } from './waits.ts';
import type { Hold, WaitAlert, WaitsSource } from './waits.ts';

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : null);
type AlertState = Parameters<WaitsSource['alerts']>[0];

/** Sessions que Teams retient, d'après le résumé du veilleur : `replied`, une réponse est arrivée et le veilleur ne la
 *  leur a pas encore remise (il attend que la rafale se calme) — fermée entre-temps, elle serait rouverte quelques
 *  minutes plus tard ; sinon `open`, elles attendent une réponse — `note` quand chacune de leurs attentes ouvertes est
 *  une note sur un ticket (`channel: 'ticket'`) : personne n'a rien reçu dans Teams, la page ne doit pas le dire. Pure. */
export function teamsHolding(summary: unknown): Map<string, Hold> {
  const out = new Map<string, Hold>();
  const sessions = obj(obj(summary)?.sessions); if (!sessions) return out;
  for (const [sid, list] of Object.entries(sessions)) {
    const waits = (Array.isArray(list) ? list : [list]).map(obj);
    // En fin de course (`stalledAt`) : plus rien n'est prévu, la décision est à l'utilisateur ; elle ne retient plus la session.
    const open = waits.filter((w) => w?.status === 'open' && !w.stalledAt);
    if (waits.some((w) => w?.status === 'replied')) out.set(sid, 'replied');
    else if (open.length) out.set(sid, open.every((w) => w?.channel === 'ticket') ? 'note' : 'open');
  }
  return out;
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

/** Send-TeamsAlerts : une attente Teams restée sans réponse après les relances (alertedAt posé par teams-watcher.ts)
 * ⇒ une notification Windows, une seule fois par message ; au démarrage, une alerte de plus de 10 min n'est pas
 * renotifiée. `alerted` est tenu par l'appelant (mémoire du process, comme $teamsAlerted du .ps1). Pure. */
export function teamsAlertsDue(summary: unknown, alerted: Set<string>, st: AlertState): WaitAlert[] {
  const out: WaitAlert[] = [];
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
      // Ce qu'on savait de la lecture de la question à l'échéance : « pas vue » (prévenir autrement) ou « vue » (relancer).
      const seen = typeof w.seenNote === 'string' && w.seenNote ? psString(w.seenNote) : '';
      // Alerte qui n'est pas « sans réponse » (ticket illisible, session qui ne se rouvre pas) : elle dit ce qu'elle est.
      if (typeof w.alertNote === 'string' && w.alertNote) { out.push({ session: { sessionId: sid, pid: s ? Number(s.pid) : 0 }, title: `🔔 ${who} : ${psString(w.alertNote)}`, text: `${label} — « ${psString(w.excerpt)} »`, who }); continue; }
      out.push({ session: { sessionId: sid, pid: s ? Number(s.pid) : 0 }, title: w.pendingSend ? `✉️ ${who} : brouillon jamais envoyé` : seen ? `🔔 ${who} : sans réponse, ${seen}` : `🔔 ${who} n'a pas répondu (${w.unsent ? 'la relance demandée n\'est pas partie' : `${psString(w.reminders)} relances`})`, text: `${label} — « ${psString(w.excerpt)} »`, who });
    }
  }
  return out;
}

export { UNDELIVERED_AFTER_MS, UNDELIVERED_AGAIN_MS, undeliveredCrossed } from './waits.ts';

/** RÉPONSE REÇUE, JAMAIS REMISE : une attente `replied` dont la réponse n'arrive pas à sa session — console
 *  inaccessible, dialogue ouvert dans le terminal, invite non vide, session qui ne se rouvre pas… Le veilleur réessaie
 *  à chaque passe et garde la raison (`lastError`), mais rien ne le disait : la réponse pouvait attendre des heures.
 *  Notifiée quand une échéance est FRANCHIE entre deux passes (`prev` : heure de la passe précédente, 0 : aucune) :
 *  UNDELIVERED_AFTER_MS après la réponse, puis tous les UNDELIVERED_AGAIN_MS. Rien à garder : un redémarrage du
 *  serveur ne rejoue pas une annonce. Pas pour une session au travail : la réponse lui sera remise à la fin de son
 *  tour, c'est le cas normal. Une notification par session, pour sa réponse la plus ancienne. Pure. */
export function teamsUndeliveredDue(summary: unknown, st: AlertState, prev: number): WaitAlert[] {
  const out: WaitAlert[] = [];
  const sessions = (summary as { sessions?: Record<string, unknown> } | null)?.sessions;
  if (!sessions || typeof sessions !== 'object' || !(prev > 0)) return out;
  for (const [sid, list] of Object.entries(sessions)) {
    const s = st.sessions.find((x) => x.sessionId === sid);
    if (s && psString(s.status).toLowerCase() === 'busy') continue;
    const late = ((Array.isArray(list) ? list : [list]) as Record<string, unknown>[])
      .filter((w) => w && w.status === 'replied' && Number(w.repliedAt) > 0)
      .sort((a, b) => Number(a.repliedAt) - Number(b.repliedAt))[0];
    if (!late) continue;
    const at = Number(late.repliedAt);
    if (!undeliveredCrossed(at, st.now, prev)) continue;
    const who = late.replyFrom ? psString(late.replyFrom) : late.chatLabel ? psString(late.chatLabel) : 'Teams';
    const label = s ? psString(s.title ?? s.name) : sid.slice(0, 8), since = agoText(st.now - at);
    const why = typeof late.lastError === 'string' && late.lastError ? psString(late.lastError) : s ? `session ${psString(s.status)}` : 'session fermée';
    out.push({ session: { sessionId: sid, pid: s ? Number(s.pid) : 0 }, title: `💬 ${label} : réponse de ${who} non remise depuis ${since}`, text: `Raison : ${why}. Le veilleur réessaie, mais la session ne l'a pas lue — « ${psString(late.excerpt)} »`, who, solo: true });
  }
  return out;
}

/** FIL CONFIÉ dont la remise échoue : même règle que teamsUndeliveredDue, sur les liens du veilleur (`_links.json`,
 *  `errorSince` : depuis quand la remise échoue sans interruption). Une notification par session, pour son fil en
 *  échec depuis le plus longtemps. Pure. */
export function teamsLinksUndeliveredDue(links: unknown, st: AlertState, prev: number): WaitAlert[] {
  const out: WaitAlert[] = [];
  const chats = obj(obj(links)?.chats);
  if (!chats) return out;
  const worst = new Map<string, Obj>();
  for (const l of Object.values(chats)) {
    const o = obj(l);
    if (!o || typeof o.sessionId !== 'string' || typeof o.lastError !== 'string' || !o.lastError || !(Number(o.errorSince) > 0)) continue;
    const cur = worst.get(o.sessionId);
    if (!cur || Number(o.errorSince) < Number(cur.errorSince)) worst.set(o.sessionId, o);
  }
  for (const [sid, l] of worst) {
    const s = st.sessions.find((x) => x.sessionId === sid);
    if (s && psString(s.status).toLowerCase() === 'busy') continue;
    const at = Number(l.errorSince);
    if (!undeliveredCrossed(at, st.now, prev)) continue;
    const label = s ? psString(s.title ?? s.name) : sid.slice(0, 8);
    out.push({ session: { sessionId: sid, pid: s ? Number(s.pid) : 0 }, title: `💬 ${label} : fil Teams confié non remis depuis ${agoText(st.now - at)}`, text: `Raison : ${psString(l.lastError)}. Le veilleur réessaie, mais la session n'a pas lu les derniers messages du fil.`, who: 'fil confié', solo: true });
  }
  return out;
}

/** Passé ce délai sans nouvel échec noté, un refus du veilleur n'est plus d'actualité (il passe toutes les deux minutes). */
export const INBOUND_STALE_MS = 10 * 60_000;

/** MESSAGE ENTRANT d'un collègue (hors fil confié) que le veilleur n'arrive pas à remettre : session ouverte pour lui
 *  qui ne le prend pas, ouverture impossible, plafond horaire. Même règle que teamsUndeliveredDue, sur `_inbound.json`
 *  (`errorSince` : depuis quand la remise échoue sans interruption ; `errorAt` : dernier échec noté — un chat que le
 *  veilleur ne regarde plus garde son dernier refus, qui ne vaut plus rien). Une notification par chat ; sans session
 *  (rien n'a pu être ouvert), elle n'en nomme aucune. Pure. */
export function teamsInboundUndeliveredDue(inbound: unknown, st: AlertState, prev: number): WaitAlert[] {
  const out: WaitAlert[] = [];
  const chats = obj(obj(inbound)?.chats);
  if (!chats) return out;
  for (const c of Object.values(chats)) {
    const o = obj(c);
    if (!o || typeof o.lastError !== 'string' || !o.lastError || !(Number(o.errorSince) > 0) || !(st.now - Number(o.errorAt) <= INBOUND_STALE_MS)) continue;
    const sid = typeof o.sessionId === 'string' ? o.sessionId : null;
    const s = sid ? st.sessions.find((x) => x.sessionId === sid) : undefined;
    if (s && psString(s.status).toLowerCase() === 'busy') continue;
    const at = Number(o.errorSince);
    if (!undeliveredCrossed(at, st.now, prev)) continue;
    const who = o.label ? psString(o.label) : 'un collègue';
    out.push({ session: { sessionId: s ? sid : null, pid: s ? Number(s.pid) : 0 }, title: `💬 Message de ${who} non remis depuis ${agoText(st.now - at)}`, text: `Raison : ${psString(o.lastError)}. Le veilleur réessaie, mais aucune session ne l'a lu${s ? ` (${psString(s.title ?? s.name)})` : ''}.`, who, solo: true });
  }
  return out;
}

/** La source d'attentes du module « teams ». `dir` : le dossier d'état du veilleur ; `on` : le module est-il allumé
 *  (lu à chaque appel) — éteint, la source ne lit rien et ne rend rien. */
export class TeamsWaits implements WaitsSource {
  readonly #dir: () => string;
  readonly #on: () => boolean;
  /** Get-TeamsWaits : le résumé gardé, relu quand le fichier change (date et taille). Les fils de groupe des sessions
   *  (`rooms`, lus dans le registre du veilleur) s'y ajoutent : la page y trouve l'emoji d'une session et l'adresse de
   *  son fil, dès que la commande « room » l'a écrit — sans attendre la passe qui refait le résumé. S'y ajoutent
   *  les fils qu'une session suit (`_links.json`) et les chats où elle attend une réponse : la page montre le fil
   *  d'une session quel que soit ce qui l'y lie. */
  #cache: { k: string; value: unknown } = { k: '', value: null };
  /** Ce qui a déjà été notifié (ids de message, récaps) : mémoire du process. */
  #alerted = new Set<string>();
  constructor(dir: () => string, on: () => boolean) { this.#dir = dir; this.#on = on; }

  summary(): unknown {
    if (!this.#on()) return null;
    const p = join(this.#dir(), '_summary.json');
    const st = fileStamp(p);
    if (!st) { this.forget(); return null; }
    const k = [st, fileStamp(join(this.#dir(), '_rooms.json')), fileStamp(join(this.#dir(), '_links.json'))].map((x) => (x ? `${x.mtimeMs}/${x.size}` : '-')).join('/');
    if (this.#cache.k !== k) {
      const v = readJson(p) as { sessions?: unknown } | undefined;
      const ok = !!v && !!v.sessions && typeof v.sessions === 'object' && !Array.isArray(v.sessions);
      const rooms = ok ? sessionRooms(this.#dir(), v!.sessions as Record<string, unknown>) : {};
      this.#cache = { k, value: ok ? (Object.keys(rooms).length ? { ...v, rooms } : v) : null };
    }
    return this.#cache.value;
  }
  forget(): void { this.#cache = { k: '', value: null }; }
  holding(): Map<string, Hold> { return this.#on() ? teamsHolding(this.summary()) : new Map(); }
  /** Heure de la passe précédente (teamsUndeliveredDue). */
  #prev = 0;
  alerts(st: AlertState): WaitAlert[] {
    const prev = this.#prev; this.#prev = st.now;
    if (!this.#on()) return [];
    let links: unknown = null;
    try { links = readJson(join(this.#dir(), '_links.json')) ?? null; } catch { /* illisible : rien à dire des fils */ }
    let inbound: unknown = null;
    try { inbound = readJson(join(this.#dir(), '_inbound.json')) ?? null; } catch { /* illisible : rien à dire des messages entrants */ }
    return [...teamsAlertsDue(this.summary(), this.#alerted, st), ...teamsUndeliveredDue(this.summary(), st, prev), ...teamsLinksUndeliveredDue(links, st, prev), ...teamsInboundUndeliveredDue(inbound, st, prev)];
  }
  digests(now: number): { title: string; text: string }[] { return this.#on() ? teamsDigestsDue(this.summary(), this.#alerted, now) : []; }
}
