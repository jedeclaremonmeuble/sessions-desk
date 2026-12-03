// LE TICKET QU'UN POINT ATTEND — « relancer la carte quand le ticket HD-111111 sera fini » : le point reste ouvert, et
// personne ne regarde le ticket. Quand ce dont un point resté ouvert dépend (`wait`, points.ts) cite un ticket, le
// serveur le lit par le connecteur du poste (module « tickets », commande `lookup`), montre son état sur le point, et
// prévient UNE fois quand il est fini — c'est le moment de reprendre le point.
//
// « Fini » ne se devine pas : l'état d'un ticket est un libellé de l'outil du poste. Le poste dit lesquels valent
// « fini » :   "modules": { "tickets": { "done": ["Résolu", "Clos"] } }   (comparés sans casse ni espaces autour).
// Sans cette liste, l'état est montré et rien n'est notifié. Sans commande `lookup`, rien n'est lu.
//
// Une passe toutes les 10 minutes, détachée (la boucle d'état n'attend rien), sur le serveur principal en écriture
// seulement : les tickets attendus sont lus un par un, 25 au plus. Un ticket jamais lu déclenche une passe sans
// attendre la période. Une lecture qui échoue garde le relevé précédent. Les relevés et ce qui a déjà été annoncé sont
// gardés sur disque : un redémarrage ne ré-annonce rien.
import { execFile } from 'node:child_process';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { T } from './i18n.ts';
import { lookupArgs, lookupCwd, ticketDoc, ticketIdsIn, ticketRef, type TicketsModule } from './tickets.ts';

export const EVERY_MS = 10 * 60_000;
/** Pas plus d'une passe « ticket jamais lu » par minute : un ticket illisible ne relance pas la commande en boucle. */
export const FIRST_READ_MS = 60_000;
export const MAX_PER_PASS = 25;
const TIMEOUT_MS = 20_000, KEEP = 300;
/** Un ticket demandé pour son seul titre et resté illisible n'est pas relu avant ce délai. */
export const TITLE_RETRY_MS = 60 * 60_000;

/** Un point resté ouvert qui attend quelque chose : sa session, lui-même, ce qu'il attend. */
export interface Awaiting { sessionId: string; pointId: string; text: string; wait: string; /** Quand le point a été noté (ms). */ since?: number }
/** Le dernier relevé d'un ticket : son état tel que l'outil l'écrit, son titre, quand il a été lu. */
export interface TicketReading { status: string; title: string; at: number }
/** Ce que l'état porte sur un point : la référence du ticket attendu, son état, s'il est fini, l'âge du relevé.
 *  `status` vide : pas encore lu (ou illisible). */
export interface AwaitView { ref: string; status: string; done: boolean; at: number | null;
  /** Quand le point attend PLUSIEURS choses (des pull requests, point-prs.ts) : chacune, avec son état. `ref`,
   *  `status` et `done` les résument alors — prêt quand toutes le sont. Absent : une seule. */
  parts?: AwaitPart[] }
export interface AwaitPart { ref: string; status: string; done: boolean }
export interface AwaitAlert { sessionId: string; title: string; text: string; ref: string }

/** Le ticket qu'un point attend : le premier que cite ce dont il dépend ; null s'il n'en cite aucun (ou sans module). Pur : testé. */
export function awaitedTicket(wait: string, tickets: Pick<TicketsModule, 'pattern' | 'ref'> | null): string | null {
  return tickets && wait ? ticketIdsIn(wait, tickets)[0] ?? null : null;
}
/** Cet état vaut-il « fini » pour ce poste ? Sans liste : jamais. Pur : testé. */
export function isDone(status: string, done: readonly string[]): boolean {
  const s = status.trim().toLowerCase();
  return !!s && done.some((d) => d.trim().toLowerCase() === s);
}
/** La sortie de la commande de lecture → l'état et le titre du ticket ; null si elle ne se lit pas ou ne dit aucun état. Pur : testé. */
export function readTicket(out: string | null, now: number): TicketReading | null {
  if (!out) return null;
  let j: unknown; try { j = JSON.parse(out.charCodeAt(0) === 0xfeff ? out.slice(1) : out); } catch { return null; }
  const d = ticketDoc(j); if (!d) return null;
  const line = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
  const status = line(d.status, 60); if (!status) return null;
  return { status, title: line(d.title, 160), at: now };
}
/** Ce que la page reçoit pour un point : rien s'il n'attend aucun ticket. Pur : testé. */
export function awaitView(wait: string, tickets: TicketsModule | null, reading: (id: string) => TicketReading | undefined): AwaitView | null {
  const id = awaitedTicket(wait, tickets); if (!id || !tickets) return null;
  const r = reading(id);
  return { ref: ticketRef(id, tickets), status: r?.status ?? '', done: !!r && isDone(r.status, tickets.done), at: r?.at ?? null };
}

/** Lance la commande de lecture ; rend sa sortie, ou null si elle échoue. */
export type TicketRunner = (args: string[]) => Promise<string | null>;
const runner: TicketRunner = (args) => new Promise((ok) => {
  try {
    const p = execFile(args[0]!, args.slice(1), { cwd: lookupCwd(args), windowsHide: true, timeout: TIMEOUT_MS, maxBuffer: 8 << 20, encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } }, (err, stdout) => ok(err ? null : stdout));
    p.stdin?.end();
  } catch { ok(null); }
});

interface Disk { readings?: Record<string, TicketReading>; told?: Record<string, number> }

export class PointTickets {
  #readings = new Map<string, TicketReading>();
  /** « session|point|ticket » déjà annoncé → quand. */
  #told = new Map<string, number>();
  #started = 0; #running = false;
  /** Tickets lus pour leur seul titre dont la lecture a échoué → quand : pas redemandés avant TITLE_RETRY_MS. */
  #missed = new Map<string, number>();
  readonly #file: string; readonly #run: TicketRunner;
  constructor(file: string, run: TicketRunner = runner) {
    this.#file = file; this.#run = run;
    try {
      const j = JSON.parse(readFileSync(file, 'utf8')) as Disk;
      for (const [k, r] of Object.entries(j.readings ?? {})) if (r && typeof r.status === 'string') this.#readings.set(k, { status: r.status, title: String(r.title ?? ''), at: Number(r.at) || 0 });
      for (const [k, at] of Object.entries(j.told ?? {})) this.#told.set(k, Number(at) || 0);
    } catch { /* pas encore de fichier */ }
  }
  reading(id: string): TicketReading | undefined { return this.#readings.get(id); }

  /** Appelée par la boucle d'état : une passe détachée par période — ou tout de suite quand un ticket attendu n'a
   *  jamais été lu —, jamais deux à la fois, ne lève jamais. `titles` : des tickets dont seul le titre sert (le sujet
   *  actuel d'une session, topic.ts) — lus une fois, jamais relus ensuite. */
  maybeRun(now: number, tickets: TicketsModule | null, awaiting: readonly Awaiting[], titles: readonly string[] = []): void {
    if (this.#running || !tickets || !tickets.lookup.length) return;
    const waited = [...new Set(awaiting.map((a) => awaitedTicket(a.wait, tickets)).filter((x): x is string => !!x))];
    const once = [...new Set(titles)].filter((id) => !this.#readings.has(id) && !waited.includes(id) && now - (this.#missed.get(id) ?? -TITLE_RETRY_MS) >= TITLE_RETRY_MS);
    const ids = [...waited, ...once];
    if (!ids.length) return;
    const since = now - this.#started, fresh = ids.some((id) => !this.#readings.has(id));
    if (this.#started && since < (fresh ? FIRST_READ_MS : EVERY_MS)) return;
    this.#started = now; this.#running = true;
    void this.pass(now, tickets, ids, new Set(once)).catch(() => { /* une passe manquée garde les relevés précédents */ }).finally(() => { this.#running = false; });
  }
  /** Lit les tickets, les jamais lus d'abord puis les relevés les plus anciens. */
  async pass(now: number, tickets: TicketsModule, ids: readonly string[], once: ReadonlySet<string> = new Set()): Promise<void> {
    const age = (id: string): number => this.#readings.get(id)?.at ?? 0;
    let changed = false;
    for (const id of [...ids].sort((a, b) => age(a) - age(b)).slice(0, MAX_PER_PASS)) {
      const args = lookupArgs(id, tickets); if (!args) continue;
      const r = readTicket(await this.#run(args), now);
      if (r) { this.#readings.set(id, r); changed = true; this.#missed.delete(id); }
      else if (once.has(id)) { this.#missed.set(id, now); if (this.#missed.size > KEEP) this.#missed.delete(this.#missed.keys().next().value!); }
    }
    if (changed) this.#save();
  }
  /** Les points dont le ticket attendu est fini, à annoncer MAINTENANT : chacun n'est rendu qu'une fois. `titleOf` : le
   *  titre de la session, s'il est connu. */
  alerts(now: number, tickets: TicketsModule | null, awaiting: readonly Awaiting[], titleOf: (sessionId: string) => string | null): AwaitAlert[] {
    if (!tickets || !tickets.done.length) return [];
    const out: AwaitAlert[] = [];
    for (const a of awaiting) {
      const id = awaitedTicket(a.wait, tickets), r = id ? this.#readings.get(id) : undefined;
      if (!id || !r || !isDone(r.status, tickets.done)) continue;
      const key = `${a.sessionId}|${a.pointId}|${id}`; if (this.#told.has(key)) continue;
      this.#told.set(key, now);
      const ref = ticketRef(id, tickets), label = titleOf(a.sessionId) ?? a.sessionId.slice(0, 8);
      out.push({ sessionId: a.sessionId, ref, title: `📌 ${ref} : ${r.status} — ${label}`, text: T(`Un point peut être repris : ${a.text}`, `A point can be resumed: ${a.text}`) });
    }
    if (out.length) this.#save();
    return out;
  }
  /** Annonces d'une autre attente (une pull request mergée, point-prs.ts) : chaque clé n'est rendue qu'une fois, avec
   *  la même mémoire que les tickets. */
  once(now: number, items: readonly { key: string; alert: AwaitAlert }[]): AwaitAlert[] {
    const out: AwaitAlert[] = [];
    for (const it of items) { if (this.#told.has(it.key)) continue; this.#told.set(it.key, now); out.push(it.alert); }
    if (out.length) this.#save();
    return out;
  }
  #save(): void {
    const last = <V>(m: Map<string, V>, at: (v: V) => number): [string, V][] => [...m.entries()].sort((a, b) => at(b[1]) - at(a[1])).slice(0, KEEP);
    const readings = last(this.#readings, (r) => r.at), told = last(this.#told, (t) => t);
    this.#readings = new Map(readings); this.#told = new Map(told);
    try { const tmp = this.#file + '.tmp'; writeFileSync(tmp, JSON.stringify({ readings: Object.fromEntries(readings), told: Object.fromEntries(told) })); renameSync(tmp, this.#file); }
    catch { /* la mémoire suffit */ }
  }
}
