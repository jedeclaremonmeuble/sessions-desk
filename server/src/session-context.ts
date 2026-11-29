// Ce qu'une session a chargé et d'où elle vient, d'après son transcript.
//  - instructions : Claude Code écrit les fichiers d'instructions qu'il charge — au démarrage et après une compaction
//    (`attachment` de type `instructions` : chaque fichier avec son chemin et sa sorte, `User`, `Project`, `AutoMem`…)
//    et ceux qu'il découvre en entrant dans un dossier (`nested_memory`). On en garde le chemin, la sorte et l'heure du
//    DERNIER chargement : comparée à la date du fichier sur disque (indicators.ts), elle dit qu'une session travaille
//    avec une version d'avant. Le contenu n'est jamais gardé ;
//  - filiation : une ligne `derived-from` nomme la session dont celle-ci est issue et comment (`fork`, `resume`,
//    `compact`, `subprocess`). Claude Code y nomme souvent la session elle-même (reprise, compaction) : seules les
//    AUTRES sessions comptent.
// Format non documenté : ce qui ne se lit pas est ignoré. Lu par /api/indicators, à partir de l'octet déjà lu.

export interface LoadedFile { path: string; kind: string; at: number | null; nested: boolean }
export interface ContextScan {
  offset: number;
  /** Par chemin (casse ignorée pour un chemin Windows), le plus récemment chargé en dernier. */
  files: Map<string, LoadedFile>;
  /** Sessions dont celle-ci est issue : identifiant → comment. */
  from: Map<string, string>;
}
export const newContext = (): ContextScan => ({ offset: 0, files: new Map(), from: new Map() });

const N_INSTR = Buffer.from('"attachment":{"type":"instructions"'), N_NESTED = Buffer.from('"attachment":{"type":"nested_memory"'), N_FROM = Buffer.from('{"type":"derived-from"');
export const CONTEXT_MIN = N_FROM.length;
const CHUNK = 4 * 1024 * 1024, MAX_FILES = 200, MAX_FROM = 20;
// Un fichier chargé, dans la ligne : son chemin et sa sorte précèdent son contenu, qui n'est donc jamais décodé. Le
// même texte cité dans un contenu a ses guillemets échappés et ne correspond pas.
const FILE_RX = /\{"path":"((?:[^"\\]|\\.){1,2000})","type":"([A-Za-z]{1,40})","content":/g;
const STAMP_RX = /"type":"attachment",(?:"uuid":"[^"]{0,80}",)?"timestamp":"([^"]{10,40})"/;
const SID = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i;
const fileKey = (p: string): string => /^[A-Za-z]:[\\/]/.test(p) ? p.toLowerCase() : p;

/** Ligne `instructions` ou `nested_memory` → les fichiers qu'elle charge. PURE (modifie `acc`). */
export function applyLoadedLine(line: string, acc: ContextScan, nested: boolean): void {
  if (!line.startsWith('{"parentUuid"') || line.includes('"isSidechain":true')) return;
  const t = Date.parse(STAMP_RX.exec(line)?.[1] ?? ''), at = Number.isFinite(t) ? t : null;
  FILE_RX.lastIndex = 0;
  for (let m = FILE_RX.exec(line); m; m = FILE_RX.exec(line)) {
    let path: unknown = null;
    try { path = JSON.parse(`"${m[1]}"`); } catch { continue; }
    if (typeof path !== 'string' || !path.trim()) continue;
    const k = fileKey(path), old = acc.files.get(k);
    acc.files.delete(k);                                   // le plus récemment chargé en dernier
    acc.files.set(k, { path, kind: m[2]!, at: at ?? old?.at ?? null, nested: old ? old.nested && nested : nested });
    if (acc.files.size > MAX_FILES) acc.files.delete(acc.files.keys().next().value!);
  }
}

/** Ligne `derived-from` → les AUTRES sessions dont celle-ci est issue. PURE (modifie `acc`). */
export function applyDerivedLine(line: string, acc: ContextScan): void {
  let o: { sessionId?: unknown; sessions?: unknown };
  try { o = JSON.parse(line) as typeof o; } catch { return; }
  if (!Array.isArray(o.sessions)) return;
  for (const s of o.sessions as unknown[]) {
    if (!s || typeof s !== 'object') continue;
    const { id, via } = s as { id?: unknown; via?: unknown };
    if (typeof id !== 'string' || !SID.test(id) || id === o.sessionId) continue;
    if (acc.from.size < MAX_FROM || acc.from.has(id)) acc.from.set(id.toLowerCase(), typeof via === 'string' && /^[a-z_-]{1,20}$/.test(via) ? via : '');
  }
}

/** Relève dans `buf` (lu à l'octet `base`) les fichiers chargés et la filiation, et renvoie l'octet d'où reprendre.
 *  Une ligne pas encore finie est relue à la tranche suivante ; `whole` : `buf` est le fichier entier. PURE. */
export function scanContext(buf: Buffer, base: number, acc: ContextScan, whole = false): number {
  let i = 0;
  const pos = [-2, -2, -2], needles = [N_INSTR, N_NESTED, N_FROM];
  for (;;) {
    let which = -1, at = -1;
    for (let k = 0; k < 3; k++) {
      if (pos[k] !== -1 && pos[k]! < i) pos[k] = buf.indexOf(needles[k]!, i);
      if (pos[k]! >= 0 && (at < 0 || pos[k]! < at)) { at = pos[k]!; which = k; }
    }
    if (at < 0) break;
    const start = buf.lastIndexOf(10, at) + 1;
    let end = buf.indexOf(10, at);
    if (end < 0) {
      if (!whole && buf.length < CHUNK) return base + Math.max(i, start);   // ligne pas finie : relue en entier
      end = buf.length;
    }
    if (which === 2) { if (at === start) applyDerivedLine(buf.toString('utf8', start, end), acc); }
    else applyLoadedLine(buf.toString('utf8', start, end), acc, which === 1);
    i = Math.min(buf.length, end + 1);
  }
  return base + (whole ? buf.length : Math.max(i, buf.lastIndexOf(10) + 1));
}

export interface LoadedView extends LoadedFile { changed: boolean; gone: boolean }
export interface ContextView {
  /** Les fichiers d'instructions, du plus général au plus particulier : personnels, du projet, mémoire, découverts en
   *  chemin ; `filesHidden` autres non listés. */
  files: LoadedView[]; filesHidden: number;
  from: { id: string; via: string }[];
}
export const MAX_SHOWN = 40;
const KIND_RANK = ['User', 'Managed', 'Project', 'Local', 'AutoMem'];
/** Ce que /api/indicators rend ; null quand le transcript ne dit rien. `mtime(path)` : date du fichier sur disque, null
 *  s'il n'existe plus. Un fichier est `changed` quand le disque est plus récent que son dernier chargement (2 s de
 *  marge : Claude Code le lit juste avant d'écrire la ligne). PURE. */
export function contextView(acc: ContextScan, mtime: (path: string) => number | null | undefined): ContextView | null {
  if (!acc.files.size && !acc.from.size) return null;
  const rank = (f: LoadedFile): number => { const r = KIND_RANK.indexOf(f.kind); return (f.nested ? 100 : 0) + (r < 0 ? KIND_RANK.length : r); };
  const all = [...acc.files.values()].sort((x, y) => rank(x) - rank(y) || x.path.localeCompare(y.path));
  const files = all.slice(0, MAX_SHOWN).map((f) => { const m = mtime(f.path); return { ...f, gone: m === null, changed: typeof m === 'number' && f.at !== null && m > f.at + 2000 }; });
  return { files, filesHidden: Math.max(0, all.length - MAX_SHOWN), from: [...acc.from].map(([id, via]) => ({ id, via })) };
}
