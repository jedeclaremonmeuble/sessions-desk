// Mémoire de la page : de courts textes que la page veut retrouver d'un appareil à l'autre (notifications lues,
// dernier dossier du formulaire…). Le serveur ne sait pas ce qu'ils veulent dire : il garde la dernière valeur de
// chaque clé et sa date, et les rend dans l'état. Fonctions PURES ; le fichier d'état est lu et écrit par state.ts.

/** Une valeur gardée et la date de son écriture (horloge du serveur). Valeur vide : effacée par la page. */
export interface Kept { v: string; at: number }
export type PageMemory = Record<string, Kept>;

/** Plafonds : nombre de clés (la plus anciennement écrite sort) et longueur d'une valeur. */
export const MEMORY_KEYS = 60;
export const MEMORY_VALUE = 20000;

/** Clé admise : un texte court, sans caractère de contrôle. */
export function memoryKey(k: unknown): k is string {
  return typeof k === 'string' && k.length > 0 && k.length <= 120 && !/[\u0000-\u001f\u007f]/.test(k);
}

/** Les `MEMORY_KEYS` clés écrites le plus récemment. */
function capped(m: PageMemory): PageMemory {
  const all = Object.entries(m);
  if (all.length <= MEMORY_KEYS) return m;
  return Object.fromEntries(all.sort((a, b) => b[1].at - a[1].at).slice(0, MEMORY_KEYS));
}

/** Mémoire lue d'un fichier d'état : les entrées valides seulement. */
export function memoryRead(j: unknown): PageMemory {
  const out: PageMemory = {};
  if (!j || typeof j !== 'object' || Array.isArray(j)) return out;
  for (const [k, e] of Object.entries(j)) {
    if (!memoryKey(k) || !e || typeof e !== 'object') continue;
    const v = (e as { v?: unknown }).v, at = Number((e as { at?: unknown }).at);
    if (typeof v !== 'string' || v.length > MEMORY_VALUE || !Number.isFinite(at) || at <= 0) continue;
    out[k] = { v, at };
  }
  return capped(out);
}

/** La mémoire après l'écriture de `v` sous `k` à `at`. null : clé ou valeur refusée, rien ne change. */
export function memorySet(m: PageMemory, k: unknown, v: unknown, at: number): PageMemory | null {
  if (!memoryKey(k) || typeof v !== 'string' || v.length > MEMORY_VALUE) return null;
  return capped({ ...m, [k]: { v, at } });
}
