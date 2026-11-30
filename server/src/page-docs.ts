// Documents de la page : des textes trop longs pour voyager dans l'état rendu chaque seconde (commentaires de
// relecture en cours, brouillons) et que la page veut retrouver d'un appareil à l'autre. Le serveur garde le dernier
// texte écrit sous chaque clé ; l'état n'en rend que les DATES, la page demande le texte quand une date a bougé.
// Un texte vide efface la clé. Fonctions PURES ; le fichier d'état est lu et écrit par state.ts.

/** Un texte gardé et la date de son écriture (horloge du serveur). */
export interface Doc { v: string; at: number }
export type PageDocs = Record<string, Doc>;

/** Plafonds : nombre de documents (le plus anciennement écrit sort) et longueur d'un texte. */
export const DOCS_KEYS = 300;
export const DOC_VALUE = 200000;

/** Clé admise : un texte sans caractère de contrôle (elle peut porter un chemin de dossier). */
export function docKey(k: unknown): k is string {
  return typeof k === 'string' && k.length > 0 && k.length <= 400 && !/[\u0000-\u001f\u007f]/.test(k);
}

/** Les `DOCS_KEYS` documents écrits le plus récemment. */
function capped(m: PageDocs): PageDocs {
  const all = Object.entries(m);
  if (all.length <= DOCS_KEYS) return m;
  return Object.fromEntries(all.sort((a, b) => b[1].at - a[1].at).slice(0, DOCS_KEYS));
}

/** Documents lus d'un fichier d'état : les entrées valides et non vides seulement. */
export function docsRead(j: unknown): PageDocs {
  const out: PageDocs = {};
  if (!j || typeof j !== 'object' || Array.isArray(j)) return out;
  for (const [k, e] of Object.entries(j)) {
    if (!docKey(k) || !e || typeof e !== 'object') continue;
    const v = (e as { v?: unknown }).v, at = Number((e as { at?: unknown }).at);
    if (typeof v !== 'string' || !v || v.length > DOC_VALUE || !Number.isFinite(at) || at <= 0) continue;
    out[k] = { v, at };
  }
  return capped(out);
}

/** Les documents après l'écriture de `v` sous `k` à `at` (texte vide : la clé disparaît). null : clé ou texte refusé. */
export function docsSet(m: PageDocs, k: unknown, v: unknown, at: number): PageDocs | null {
  if (!docKey(k) || typeof v !== 'string' || v.length > DOC_VALUE) return null;
  if (!v) { const { [k]: _gone, ...rest } = m; return rest; }
  return capped({ ...m, [k]: { v, at } });
}

/** Ce que l'état rend : la date de chaque document, sans son texte. */
export function docsStamps(m: PageDocs): Record<string, number> {
  return Object.fromEntries(Object.entries(m).map(([k, e]) => [k, e.at]));
}
