// SONDES NOMMÉES du module « connections » — le registre. Une entrée de `modules.connections` écrit `"probe": "<nom>"`
// à la place d'une commande `check` quand aucune commande ne répond à la question ; le nom désigne une fonction de ce
// registre. connections.ts les lance sans en connaître aucune.
//
// Ajouter une sonde : un fichier `probe-<nom>.ts` qui exporte une fonction `(ctx) => Probe`, une ligne dans PROBES, et
// son nom dans l'énumération `probe` de config.schema.json (`probes.test.ts` vérifie que les deux listes sont les mêmes).

import type { ConnState } from './connections.ts';
import { chrome } from './probe-chrome.ts';

/** Ce qu'une sonde rend : l'état de la case et ce qu'elle en dit (montré au survol). */
export interface ProbeResult { state: ConnState; detail: string }
/** Une sonde prête à être lancée : rien en entrée, ne lance aucune commande, peut lever (l'état d'avant reste, marqué). */
export type Probe = () => Promise<ProbeResult>;
/** Ce que le serveur donne aux sondes. */
export interface ProbeContext {
  /** Le contenu de `.claude.json`, déjà lu ailleurs (trust.ts) ; undefined : illisible. */
  claudeJson: () => unknown;
}

/** Les sondes de ce serveur, par nom. */
export const PROBES: Readonly<Record<string, (ctx: ProbeContext) => Probe>> = { chrome };
/** Les noms qu'une entrée de la configuration peut donner à `probe`. */
export const PROBE_NAMES: readonly string[] = Object.keys(PROBES);
/** Toutes les sondes, prêtes à être lancées. */
export const namedProbes = (ctx: ProbeContext = { claudeJson: () => undefined }): Record<string, Probe> =>
  Object.fromEntries(Object.entries(PROBES).map(([name, make]) => [name, make(ctx)]));
