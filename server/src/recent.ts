// Sessions consultées récemment : la liste tenue par le serveur, pour que toutes les pages ouvertes sur ce poste
// (ici, à distance, sur un autre appareil) montrent les mêmes. Fonctions PURES ; le fichier d'état est lu et écrit
// par state.ts.

/** Une ligne de la liste : la clé de la ligne dans la page (identifiant de session, run du lanceur…) et la date de la dernière consultation. */
export interface Recent { k: string; at: number }

/** Nombre de consultations gardées dans le fichier : le tableau « Toutes les sessions » trie dessus (session-table.ts). */
export const RECENT_KEEP = 1000;
/** Nombre de consultations rendues dans l'état, relu chaque seconde par la page (elle en montre moins). */
export const RECENT_SENT = 30;

/** Clé admise : un texte court, sans caractère de contrôle. La page seule sait ce qu'elle désigne. */
export function recentKey(k: unknown): k is string {
  return typeof k === 'string' && k.length > 0 && k.length <= 200 && !/[\u0000-\u001f\u007f]/.test(k);
}

/** Liste lue d'un fichier d'état : les lignes valides, une par clé, la plus récente d'abord. Tout le reste est écarté. */
export function recentRead(j: unknown): Recent[] {
  const best = new Map<string, number>();
  for (const r of Array.isArray(j) ? j : []) {
    if (!r || typeof r !== 'object') continue;
    const k = (r as { k?: unknown }).k, at = Number((r as { at?: unknown }).at);
    if (!recentKey(k) || !Number.isFinite(at) || at <= 0) continue;
    if ((best.get(k) ?? 0) < at) best.set(k, at);
  }
  return [...best].map(([k, at]) => ({ k, at })).sort((a, b) => b.at - a.at).slice(0, RECENT_KEEP);
}

/** La liste après la consultation de `k` à `at` : `k` en tête, sans doublon. null : clé refusée, rien ne change. */
export function recentTouch(list: readonly Recent[], k: unknown, at: number): Recent[] | null {
  if (!recentKey(k)) return null;
  return [{ k, at }, ...list.filter((r) => r.k !== k)].slice(0, RECENT_KEEP);
}
