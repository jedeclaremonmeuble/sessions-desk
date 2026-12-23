// MODULE « teams » — « 📞 Dès que disponible » : une personne que l'utilisateur veut appeler dès qu'elle se libère.
//
// Une attente se pose depuis la boîte « Prompt rapide », avec une heure limite. Le serveur principal relit la présence
// Teams (TeamsHttp.presence, la lecture du bandeau des interlocuteurs) toutes les CALL_POLL_MS, page ouverte ou non.
// Quand la personne est « Disponible » à CALL_GREEN lectures de suite, et que l'utilisateur n'est pas lui-même occupé ou
// absent, il ouvre l'appel dans l'application Teams du poste : un lien msteams:, que Teams fait CONFIRMER avant de
// composer. Rien ne sonne donc chez personne sans ce clic. Une attente vaut pour un appel : elle finit quand il s'ouvre.
//
// Les attentes sont gardées dans `_call-waits.json` (dossier d'état du veilleur) : elles survivent à un redémarrage du
// serveur. Ce qui a été lu (lectures vertes, disponibilité) ne l'est pas : après un redémarrage, le compte repart de zéro.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { T } from './i18n.ts';
import { presenceKeys, type PresencePerson } from './teams-watcher.ts';
import { readJson, setContentAtomic } from './util.ts';

/** Délai entre deux lectures (un peu plus que PRESENCE_FRESH_MS : chaque demande est une vraie lecture). */
export const CALL_POLL_MS = 31_000;
/** Lectures « Disponible » de suite avant d'ouvrir l'appel : un vert d'un instant entre deux réunions ne compte pas. */
export const CALL_GREEN = 2;
/** Deux appels ne s'ouvrent pas plus près l'un de l'autre : le temps de confirmer le premier. */
export const CALL_GAP_MS = 2 * 60_000;
/** Présence illisible depuis ce délai : l'utilisateur est prévenu, une fois ; l'attente continue jusqu'à son heure limite. */
export const CALL_BLIND_MS = 5 * 60_000;
export const CALL_MAX = 10, CALL_EVENING_HOUR = 18;

export interface CallWait { id: string; who: string; label: string; at: number; until: number }
/** Ce qui retient l'appel : la personne, l'utilisateur lui-même, ou la lecture ; null : pas encore lu. */
export type CallHeld = 'them' | 'you' | 'error' | null;
interface Seen { green: number; readAt: number; held: CallHeld; availability: string; blindAt: number; told: boolean }
export interface CallReading { off?: boolean; at: number; people: PresencePerson[]; error: string | null }

export const callWaitsFile = (dir: string): string => join(dir, '_call-waits.json');

/** L'heure limite choisie : `1h`, `2h`, ou `evening` (18 h, heure du poste) ; null : choix inconnu, ou 18 h déjà là. PURE. */
export function callUntil(choice: string, now: number): number | null {
  if (choice === '1h') return now + 3_600_000;
  if (choice === '2h') return now + 2 * 3_600_000;
  if (choice !== 'evening') return null;
  const d = new Date(now); d.setHours(CALL_EVENING_HOUR, 0, 0, 0);
  return d.getTime() > now ? d.getTime() : null;
}

/** Les attentes gardées, sans ce qui est mal formé. PURE. */
export function parseCallWaits(raw: unknown): CallWait[] {
  const src = raw as { v?: unknown; waits?: unknown } | null | undefined;
  if (src?.v !== 1 || !Array.isArray(src.waits)) return [];
  return (src.waits as (Partial<CallWait> | null)[]).filter((w): w is CallWait => !!w && typeof w.id === 'string' && typeof w.label === 'string'
    && typeof w.at === 'number' && typeof w.until === 'number' && typeof w.who === 'string' && presenceKeys([w.who])?.[0] === w.who)
    .slice(0, CALL_MAX).map(({ id, who, label, at, until }) => ({ id, who, label, at, until }));
}

/** L'utilisateur peut-il prendre un appel ? Occupé, en réunion, « ne pas déranger », absent ou hors ligne : non. Une
 *  présence inconnue ne retient rien. PURE. */
export const callFree = (availability: string | undefined): boolean => availability === undefined || ['Available', 'AvailableIdle', 'PresenceUnknown'].includes(availability);

/** Ce qu'une lecture change à une attente : `fire`, l'appel peut s'ouvrir. La même lecture rendue deux fois (gardée par
 *  TeamsHttp.presence) ne compte qu'une fois ; une lecture en échec remet le compte à zéro. PURE. */
export function callStep(prev: Seen | undefined, who: string, me: string | null, r: CallReading, now: number): { seen: Seen; fire: boolean } {
  const was: Seen = prev ?? { green: 0, readAt: 0, held: null, availability: '', blindAt: 0, told: false };
  const p = r.people.find((x) => x.key === who);
  if (r.off || r.error || !p || p.error || !p.availability) return { seen: { ...was, green: 0, held: 'error', availability: '', blindAt: was.blindAt || now }, fire: false };
  const green = p.availability !== 'Available' ? 0 : r.at > was.readAt ? was.green + 1 : was.green;
  const mine = me ? r.people.find((x) => x.key === me)?.availability : undefined;
  const ready = green >= CALL_GREEN, free = callFree(mine);
  return { seen: { green, readAt: r.at, held: p.availability === 'Available' && !free ? 'you' : 'them', availability: p.availability, blindAt: 0, told: false }, fire: ready && free };
}

/** Le lien d'appel de l'application Teams, vers une adresse de connexion ou, à défaut, un id Entra. PURE. */
export const callLink = (who: string): string => `msteams:/l/call/0/0?users=${encodeURIComponent(who.includes('@') ? who : `8:orgid:${who}`)}`;

type Run = (cmd: string, args: string[]) => void;
const runDetached: Run = (cmd, args) => {
  const c = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true });
  c.on('error', () => { /* programme absent : la notification reste, avec le nom de la personne */ }); c.unref();
};
/** Ouvre le lien dans l'application qui l'a enregistré. Sans shell. Rend un message d'erreur, ou null. */
export function openCall(link: string, run: Run = runDetached, platform: string = process.platform): string | null {
  if (platform !== 'win32') return T('appel ouvert sous Windows seulement', 'a call only opens on Windows');
  try { run('rundll32.exe', ['url.dll,FileProtocolHandler', link]); return null; } catch (e) { return (e as Error).message; }
}

export interface CallWaitsDeps {
  dir: () => string;
  presence: (people: string[]) => Promise<CallReading>;
  /** L'utilisateur lui-même (id Entra), pour ne pas ouvrir un appel pendant sa réunion ; null : inconnu. */
  me: () => string | null;
  notify: (title: string, text: string) => void;
  open: (link: string) => string | null;
}

export class CallWaits {
  readonly #c: CallWaitsDeps;
  #waits: CallWait[] | null = null;
  readonly #seen = new Map<string, Seen>();
  #reading = false; #lastRead = 0; #lastOpen = 0;
  constructor(deps: CallWaitsDeps) { this.#c = deps; }

  #list(): CallWait[] { return this.#waits ??= parseCallWaits(readJson(callWaitsFile(this.#c.dir()))); }
  #save(next: CallWait[]): void {
    this.#waits = next;
    for (const id of this.#seen.keys()) if (!next.some((w) => w.id === id)) this.#seen.delete(id);
    const f = callWaitsFile(this.#c.dir());
    mkdirSync(dirname(f), { recursive: true }); setContentAtomic(f, JSON.stringify({ v: 1, waits: next }));
  }

  /** Pose une attente. La même personne déjà attendue : son heure limite est remplacée. Rend l'erreur, ou null. */
  add(who: string, label: string, choice: string, now: number): string | null {
    const key = presenceKeys([who])?.[0], name = label.replace(/\s+/g, ' ').trim().slice(0, 120);
    if (!key || !['1h', '2h', 'evening'].includes(choice)) return T('demande invalide', 'invalid request');
    const until = callUntil(choice, now);
    if (until === null) return T('18 h est déjà passé : choisis une durée', '6 pm has already passed: pick a duration');
    const list = this.#list(), same = list.find((w) => w.who === key);
    if (!same && list.length >= CALL_MAX) return T(`${CALL_MAX} attentes au plus : annule-en une`, `${CALL_MAX} waits at most: cancel one`);
    this.#save(same ? list.map((w) => (w === same ? { ...w, until } : w)) : [...list, { id: randomUUID(), who: key, label: name || key, at: now, until }]);
    this.#lastRead = 0;   // lue tout de suite
    return null;
  }
  cancel(id: string): string | null {
    const list = this.#list();
    if (!list.some((w) => w.id === id)) return T('attente déjà terminée', 'this wait is already over');
    this.#save(list.filter((w) => w.id !== id));
    return null;
  }

  /** Pour la page. */
  view(): (CallWait & { held: CallHeld; availability: string })[] {
    return this.#list().map((w) => { const s = this.#seen.get(w.id); return { ...w, held: s?.held ?? null, availability: s?.availability ?? '' }; });
  }

  /** À chaque passage de la boucle : les attentes échues finissent, et la présence est relue si c'est l'heure. La
   *  lecture attend Microsoft : la boucle n'attend pas la promesse rendue. */
  async tick(now: () => number): Promise<void> {
    const t = now(), over = this.#list().filter((w) => t >= w.until);
    if (over.length) {
      this.#save(this.#list().filter((w) => t < w.until));
      for (const w of over) this.#c.notify(T(`📞 ${w.label} : pas d’appel`, `📞 ${w.label}: no call`), T('Heure limite atteinte avant que vous soyez disponibles tous les deux.', 'The time limit came before you were both available.'));
    }
    if (this.#reading || !this.#list().length || t - this.#lastRead < CALL_POLL_MS) return;
    this.#reading = true;
    try {
      const me = this.#c.me(), people = [...new Set([...this.#list().map((w) => w.who), ...(me ? [me] : [])])];
      let r: CallReading;
      try { r = await this.#c.presence(people); } catch (e) { r = { at: 0, people: [], error: (e as Error).message }; }
      this.#apply(r, people, me, now());
    } finally { this.#reading = false; this.#lastRead = now(); }
  }
  // La liste est relue après la lecture : une attente annulée ou échue entre-temps n'ouvre rien, une attente posée
  // entre-temps n'était pas dans la demande et attend la lecture suivante.
  #apply(r: CallReading, asked: string[], me: string | null, now: number): void {
    for (const w of this.#list()) {
      if (now >= w.until || !asked.includes(w.who)) continue;
      const { seen, fire } = callStep(this.#seen.get(w.id), w.who, me, r, now);
      this.#seen.set(w.id, seen);
      if (seen.blindAt && !seen.told && now - seen.blindAt >= CALL_BLIND_MS) {
        seen.told = true;
        const why = r.off ? T('présence Teams éteinte sur ce poste', 'Teams presence is off on this machine') : r.error ?? r.people.find((p) => p.key === w.who)?.error ?? '';
        this.#c.notify(T(`📞 ${w.label} : disponibilité illisible`, `📞 ${w.label}: availability unreadable`), T('L’attente continue. ', 'Still waiting. ') + why);
      }
      if (!fire || now - this.#lastOpen < CALL_GAP_MS) continue;
      this.#lastOpen = now;
      // Retirée AVANT d'ouvrir : un arrêt du serveur à cet instant ne rouvre pas l'appel au retour.
      try { this.#save(this.#list().filter((x) => x.id !== w.id)); } catch { /* fichier refusé : retirée en mémoire, l'appel s'ouvre */ }
      const err = this.#c.open(callLink(r.people.find((p) => p.key === w.who)?.upn || w.who));
      this.#c.notify(T(`📞 ${w.label} est disponible`, `📞 ${w.label} is available`), err ? T(`Appel non ouvert : ${err}`, `Call not opened: ${err}`) : T('Teams s’ouvre sur l’appel : confirme pour appeler.', 'Teams is opening the call: confirm to dial.'));
    }
  }
}
