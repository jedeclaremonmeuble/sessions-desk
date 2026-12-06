// QUI A FAIT LA DEMANDE, ET QUAND — l'écran des demandes du lanceur dit depuis quand une demande t'attend, pas qui
// l'a ouverte ni depuis quand elle existe : il fallait ouvrir chaque demande pour le lire dans son en-tête.
//
// Ici, on lit le demandeur et la date de création de la demande (champs `requester` et `createdAt` du contrat de
// lecture, tickets.ts). Ces deux faits ne changent pas : lus une fois, gardés tant que le serveur tourne. Seulement
// pour les demandes que la vue désigne, une à la fois, en tâche de fond : la vue ne fait que lire ce qui est déjà su
// et ne l'attend jamais.

import { nowMs } from './util.ts';

/** D'où vient une demande : qui l'a ouverte (tel que la lecture le nomme) et quand, en ms. */
export type Origin = { requester: string | null; askedAt: number | null };

/** Une lecture qui a échoué (ticket illisible, réseau) est retentée au plus toutes les 10 minutes. */
export const ORIGIN_RETRY_MS = 10 * 60000;
/** Au plus tant de demandes gardées : au-delà, la mémoire repart de zéro. */
const KEEP_MAX = 2000;

/** Demandeur et date d'une demande lue (`hdSummary`, launcher.ts) ; null : lecture en erreur, ou rien d'utile. Une
 *  date sans fuseau est en UTC, comme l'en-tête du détail la lit (hdParts, page). PURE. */
export function originOf(summary: unknown): Origin | null {
  if (!summary || typeof summary !== 'object' || Array.isArray(summary) || 'error' in summary) return null;
  const s = summary as { requester?: unknown; createdAt?: unknown };
  const requester = typeof s.requester === 'string' && s.requester.trim() ? s.requester.trim().slice(0, 120) : null;
  const raw = typeof s.createdAt === 'string' ? s.createdAt.trim() : '';
  const at = raw ? Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(raw) ? raw : raw + 'Z') : NaN;
  const askedAt = Number.isFinite(at) && at > 0 ? at : null;
  return requester || askedAt ? { requester, askedAt } : null;
}

export class RequestOrigins {
  readonly #read: (hd: string) => Promise<Origin | null>;
  readonly #changed: () => void;
  #known = new Map<string, Origin>();
  #failed = new Map<string, number>();
  #queue: string[] = [];
  /** La demande en cours de lecture : sortie de la file, pas encore sue. */
  #reading: string | null = null;
  #running: Promise<void> | null = null;

  /** `read` : demandeur et date de la demande (null : ticket illisible) ; `changed` : appelé quand une demande vient
   *  d'être lue (la vue gardée est à refaire). */
  constructor(read: (hd: string) => Promise<Origin | null>, changed: () => void = () => undefined) {
    this.#read = read; this.#changed = changed;
  }

  /** Ce qui est déjà su de la demande ; null : pas encore lue. */
  of(hd: string): Origin | null { return this.#known.get(hd) ?? null; }

  /** La demande est à lire : mise en file si elle n'est pas sue, ni en file, ni en échec récent. Ne bloque jamais. */
  watch(hd: string): void {
    if (this.#known.has(hd) || this.#reading === hd || this.#queue.includes(hd) || nowMs() - (this.#failed.get(hd) ?? -ORIGIN_RETRY_MS) < ORIGIN_RETRY_MS) return;
    this.#queue.push(hd);
    void this.drain();
  }

  /** Vide la file, une demande à la fois ; rend la passe déjà en cours s'il y en a une. La vue ne l'attend pas (tests). */
  drain(): Promise<void> {
    return this.#running ??= this.#pass().finally(() => { this.#running = null; });
  }
  async #pass(): Promise<void> {
    for (let hd = this.#queue.shift(); hd !== undefined; hd = this.#queue.shift()) {
      this.#reading = hd;
      const o = await this.#read(hd).catch(() => null);
      this.#reading = null;
      if (!o) { if (this.#failed.size > KEEP_MAX) this.#failed.clear(); this.#failed.set(hd, nowMs()); continue; }
      if (this.#known.size > KEEP_MAX) this.#known.clear();
      this.#known.set(hd, o); this.#failed.delete(hd);
      this.#changed();
    }
  }
}
