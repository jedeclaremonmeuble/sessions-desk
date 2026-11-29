// PR LIVRÉES HORS DU LANCEUR — une demande peut être corrigée sans lui : quelqu'un développe, merge et met en
// production par une autre voie, puis lie la PR à la demande dans l'outil de tickets. Le lanceur, lui, garde l'étape où
// il en était (« diagnostic posé », dev abandonné, PR fermée…) et la page disait « feu vert attendu » et « pas encore en
// production » sur une demande déjà livrée.
//
// Ici, on lit les PR liées à la demande (champ `prs` du contrat de lecture, tickets.ts), puis l'état de chacune sur
// GitHub (`gh pr view`). Seulement pour les demandes que la vue désigne (rien de livré par le lanceur, demande ouverte),
// une à la fois, en tâche de fond : la vue ne fait que lire ce qui est déjà su et ne l'attend jamais.

import { nowMs } from './util.ts';

/** Ce que GitHub dit d'une PR : `MERGED`, `OPEN`, `CLOSED`. */
export type PrState = { state: string; mergedAt: string | null };
/** La PR mergée d'une demande, telle que la vue la porte. */
export type OutsidePr = { pr: number; url: string; mergedAt: string | null };

/** La liste des PR d'une demande est relue au plus toutes les 10 minutes ; une PR ouverte aussi. Mergée ou fermée : jamais. */
export const OUTSIDE_EVERY_MS = 10 * 60000;
/** Au plus tant de demandes et de PR gardées : au-delà, la mémoire repart de zéro. */
const KEEP_MAX = 2000;

const PR_URL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/(\d+)$/;
/** Les PR GitHub d'une liste lue dans le ticket : adresses de PR seulement, sans doublon, dix au plus. PURE. */
export function prUrls(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const x of v) {
    const u = typeof x === 'string' ? x.trim().replace(/\/+$/, '') : '';
    if (PR_URL.test(u) && !out.includes(u)) out.push(u);
    if (out.length >= 10) break;
  }
  return out;
}
/** Réponse de `gh pr view --json state,mergedAt`, réduite à ce qu'on garde. null : illisible. PURE. */
export function prStateOf(out: string): PrState | null {
  try {
    const j = JSON.parse(out) as { state?: unknown; mergedAt?: unknown };
    const state = typeof j.state === 'string' ? j.state.toUpperCase() : '';
    if (!/^(MERGED|OPEN|CLOSED)$/.test(state)) return null;
    return { state, mergedAt: typeof j.mergedAt === 'string' && j.mergedAt ? j.mergedAt : null };
  } catch { return null; }
}

export class OutsidePrs {
  readonly #readPrs: (hd: string) => Promise<string[] | null>;
  readonly #prState: (url: string) => Promise<PrState | null>;
  readonly #changed: () => void;
  #hd = new Map<string, { at: number; prs: string[] }>();
  #pr = new Map<string, { at: number; state: PrState }>();
  #queue: string[] = [];
  #running: Promise<void> | null = null;

  /** `readPrs` : les PR liées à la demande (null : ticket illisible) ; `prState` : l'état d'une PR (null : inconnu) ;
   *  `changed` : appelé quand une demande vient d'être vue livrée (la vue gardée est à refaire). */
  constructor(readPrs: (hd: string) => Promise<string[] | null>, prState: (url: string) => Promise<PrState | null>, changed: () => void = () => undefined) {
    this.#readPrs = readPrs; this.#prState = prState; this.#changed = changed;
  }

  /** La première PR mergée de la demande, d'après ce qui est déjà su ; null : aucune (ou pas encore lue). */
  merged(hd: string): OutsidePr | null {
    for (const url of this.#hd.get(hd)?.prs ?? []) {
      const s = this.#pr.get(url)?.state;
      if (s?.state === 'MERGED') return { pr: Number(url.match(PR_URL)![1]), url, mergedAt: s.mergedAt };
    }
    return null;
  }

  /** La demande est à revoir : mise en file si sa lecture date de plus de OUTSIDE_EVERY_MS. Ne bloque jamais. */
  watch(hd: string): void {
    const h = this.#hd.get(hd);
    if ((h && nowMs() - h.at < OUTSIDE_EVERY_MS) || this.#queue.includes(hd) || this.merged(hd)) return;
    this.#queue.push(hd);
    void this.drain();
  }

  /** Vide la file, une demande à la fois ; rend la passe déjà en cours s'il y en a une. La vue ne l'attend pas (tests). */
  drain(): Promise<void> {
    return this.#running ??= this.#pass().finally(() => { this.#running = null; });
  }
  async #pass(): Promise<void> {
    for (let hd = this.#queue.shift(); hd !== undefined; hd = this.#queue.shift()) {
      const prs = await this.#readPrs(hd).catch(() => null);
      if (this.#hd.size > KEEP_MAX) this.#hd.clear();
      // Ticket illisible : on garde ce qu'on savait, et on réessaie au même rythme.
      this.#hd.set(hd, { at: nowMs(), prs: prs ?? this.#hd.get(hd)?.prs ?? [] });
      let found = false;
      for (const url of prs ?? []) {
        const k = this.#pr.get(url);
        if (k && (k.state.state !== 'OPEN' || nowMs() - k.at < OUTSIDE_EVERY_MS)) { found ||= k.state.state === 'MERGED'; continue; }
        const s = await this.#prState(url).catch(() => null);
        if (!s) continue;
        if (this.#pr.size > KEEP_MAX) this.#pr.clear();
        this.#pr.set(url, { at: nowMs(), state: s });
        if (s.state === 'MERGED') { found = true; break; }
      }
      if (found) this.#changed();
    }
  }
}
