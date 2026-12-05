// DOSSIERS DE SESSIONS — l'utilisateur range une session dans un dossier qu'il nomme (« Clients/Export »).
//
// Un dossier n'est qu'un chemin posé sur une session : il n'existe pas d'objet dossier à créer ou supprimer. Plus
// aucune session dedans : il disparaît. La page range chaque groupe d'état de la liste en sous-titres imbriqués.
//
// Le classement est gardé sur le poste qui porte la session (`sessions-folders.json` du dossier d'état), posé par
// POST /api/folder, recopié à la fille au lancement (`/api/new` avec `parent`), suivi à la passation et au sujet
// détaché. Il est oublié FOLDER_MAX_MS après le dernier geste ou la dernière fois que la session a été vue ouverte.
// La page le reçoit dans l'état (`folders` : session → chemin).
import { T } from './i18n.ts';
import { GUID, readJson, setContentAtomic } from './util.ts';

export const FOLDER_MAX_MS = 30 * 864e5, FOLDER_MAX = 2000;
export const FOLDER_DEPTH = 3, FOLDER_SEGMENT = 40, FOLDER_PATH = 120;
/** Fréquence d'écriture de la marque « vue ouverte » : rien ne presse, elle ne sert qu'à l'élagage. */
const SEEN_SAVE_MS = 3600e3;

export interface FolderEntry { path: string; at: number }

/** Un chemin tel que l'utilisateur l'a tapé, mis en forme : segments séparés par « / », espaces autour retirés,
 *  segments vides supprimés. '' : aucun dossier. null : refusé (trop profond, trop long, caractère interdit). PURE.
 *  La page en a une copie (`folderPath`, page/app.js) : folders.test.ts les garde égales. */
export function folderPath(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\\]/.test(raw)) return null;
  const segs = raw.split('/').map((s) => s.trim().replace(/\s+/g, ' ')).filter(Boolean);
  if (segs.length > FOLDER_DEPTH || segs.some((s) => s.length > FOLDER_SEGMENT)) return null;
  const path = segs.join('/');
  return path.length > FOLDER_PATH ? null : path;
}

/** Les classements encore valables à `now` : bien formés, de moins de FOLDER_MAX_MS, les FOLDER_MAX plus récents. PURE. */
export function foldersKept(raw: unknown, now: number): Map<string, FolderEntry> {
  const out: [string, FolderEntry][] = [];
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!GUID.test(k) || !v || typeof v !== 'object') continue;
    const { path, at } = v as Record<string, unknown>;
    const p = folderPath(path);
    if (!p || typeof at !== 'number' || !Number.isFinite(at) || now - at > FOLDER_MAX_MS) continue;
    out.push([k.toLowerCase(), { path: p, at }]);
  }
  out.sort((a, b) => b[1].at - a[1].at);
  return new Map(out.slice(0, FOLDER_MAX));
}

export class Folders {
  readonly #file: string;
  #m: Map<string, FolderEntry> | null = null;
  #savedAt = 0;
  constructor(file: string) { this.#file = file; }

  #load(now: number): Map<string, FolderEntry> { return (this.#m ??= foldersKept(readJson(this.#file), now)); }
  #save(now: number): void { this.#savedAt = now; try { setContentAtomic(this.#file, JSON.stringify(Object.fromEntries(this.#m ?? []))); } catch { /* gardé en mémoire */ } }

  get(id: string, now: number): string { return this.#load(now).get(id.toLowerCase())?.path ?? ''; }
  /** Range `id` dans `raw` ('' : hors de tout dossier). L'erreur, ou null. */
  set(id: string, raw: unknown, now: number): string | null {
    const sid = id.toLowerCase();
    if (!GUID.test(sid)) return T('session inconnue', 'unknown session');
    const p = folderPath(raw);
    if (p === null) return T(`dossier refusé : ${FOLDER_DEPTH} niveaux au plus séparés par « / », ${FOLDER_SEGMENT} caractères par niveau, sans « \\ »`,
      `folder refused: ${FOLDER_DEPTH} levels at most separated by "/", ${FOLDER_SEGMENT} characters per level, no "\\"`);
    const m = this.#load(now);
    m.delete(sid);
    if (p) m.set(sid, { path: p, at: now });
    this.#m = foldersKept(Object.fromEntries(m), now); this.#save(now);
    return null;
  }
  /** `to` prend le dossier de `from` (fille lancée, passation, sujet détaché) ; rien si `to` est déjà rangée. */
  copy(from: string, to: string, now: number): void {
    const p = this.get(from, now);
    if (p && !this.get(to, now)) this.set(to, p, now);
  }
  /** Ce que reçoit la page : session → chemin. Les sessions ouvertes (`open`) rafraîchissent leur date, pour ne pas
   *  perdre le classement d'une session ouverte depuis plus de FOLDER_MAX_MS. */
  view(now: number, open: Iterable<string> = []): Record<string, string> {
    const m = this.#load(now);
    let touched = false;
    for (const id of open) { const e = m.get(String(id).toLowerCase()); if (e && now - e.at > SEEN_SAVE_MS) { e.at = now; touched = true; } }
    if (touched && now - this.#savedAt > SEEN_SAVE_MS) this.#save(now);
    const out: Record<string, string> = {};
    for (const [k, e] of m) if (now - e.at <= FOLDER_MAX_MS) out[k] = e.path;
    return out;
  }
}
