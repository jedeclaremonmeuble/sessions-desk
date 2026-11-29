// Diagnostics du serveur de langage signalés à une session : erreurs et avertissements de compilation dans les
// fichiers qu'elle touche, d'après son transcript. Claude Code écrit une ligne `attachment` de type `diagnostics`
// quand le serveur de langage en signale : par fichier, la liste des messages avec leur gravité (`Error`, `Warning`,
// `Hint`), leur ligne et leur code. Format non documenté : une ligne qui ne se lit pas est ignorée.
// Ce relevé a une limite, que la page dit : un fichier CORRIGÉ n'est pas re-signalé (aucune ligne ne dit « plus
// rien »). On ne garde donc que le DERNIER signalement de chaque fichier, daté, et indicators.ts marque celui que la
// session a modifié depuis (`stale`) : il ne compte plus dans le total, il est seulement montré comme peut-être
// corrigé. Lu par /api/indicators, à partir de l'octet déjà lu.

export interface DiagItem { line: number | null; message: string; code: string; error: boolean }
export interface DiagFile { path: string; at: number | null; errors: number; warnings: number; first: DiagItem[] }
export interface DiagScan {
  offset: number;
  /** Dernier signalement de chaque fichier (casse ignorée pour un chemin Windows), le plus récent en dernier. */
  files: Map<string, DiagFile>;
}
export const newDiagnostics = (): DiagScan => ({ offset: 0, files: new Map() });

export const DIAG_NEEDLE = Buffer.from('"attachment":{"type":"diagnostics"');
const CHUNK = 4 * 1024 * 1024, MAX_LINE = 2 * 1024 * 1024, MAX_FILES = 200, MAX_FIRST = 3;
const fileKey = (p: string): string => /^[A-Za-z]:[\\/]/.test(p) ? p.toLowerCase() : p;
const clean = (v: unknown, max: number): string => typeof v === 'string' ? v.replace(/[\x00-\x1f\x7f]+/g, ' ').trim().slice(0, max) : typeof v === 'number' ? String(v) : '';

/** Adresse d'un fichier telle que le serveur de langage la donne → son chemin (`file:///C:/x` → `C:\x`). PURE. */
export function diagPath(uri: unknown): string {
  if (typeof uri !== 'string' || !uri.trim()) return '';
  if (!/^file:\/\//i.test(uri)) return uri.slice(0, 1024);
  let p = uri.replace(/^file:\/\//i, '');
  try { p = decodeURIComponent(p); } catch { /* laissé tel quel */ }
  if (/^\/[A-Za-z]:/.test(p)) p = p.slice(1).replace(/\//g, '\\');
  return p.slice(0, 1024);
}

/** Une ligne du transcript dans le relevé : le signalement remplace celui d'avant pour chaque fichier. PURE. */
export function applyDiagLine(line: string, acc: DiagScan): void {
  if (line.length > MAX_LINE) return;
  let a: { type?: unknown; files?: unknown }, at: number | null = null;
  try {
    const j = JSON.parse(line) as { attachment?: unknown; timestamp?: unknown; isSidechain?: unknown };
    if (!j.attachment || typeof j.attachment !== 'object' || j.isSidechain === true) return;
    a = j.attachment as typeof a;
    const t = typeof j.timestamp === 'string' ? Date.parse(j.timestamp) : NaN;
    if (Number.isFinite(t)) at = t;
  } catch { return; }
  if (a.type !== 'diagnostics' || !Array.isArray(a.files)) return;
  for (const f of a.files as unknown[]) {
    if (!f || typeof f !== 'object') continue;
    const path = diagPath((f as { uri?: unknown }).uri), list = (f as { diagnostics?: unknown }).diagnostics;
    if (!path || !Array.isArray(list)) continue;
    const out: DiagFile = { path, at, errors: 0, warnings: 0, first: [] };
    const items: DiagItem[] = [];
    for (const d of list as unknown[]) {
      if (!d || typeof d !== 'object') continue;
      const o = d as { severity?: unknown; message?: unknown; code?: unknown; range?: { start?: { line?: unknown } } };
      const sev = clean(o.severity, 20).toLowerCase(), error = sev === 'error';
      if (error) out.errors++; else if (sev === 'warning') out.warnings++; else continue;
      const ln = o.range?.start?.line;
      items.push({ line: typeof ln === 'number' && Number.isInteger(ln) && ln >= 0 ? ln + 1 : null, message: clean(o.message, 240), code: clean(o.code, 40), error });
    }
    const k = fileKey(path);
    acc.files.delete(k);                                   // le plus récent en dernier
    if (!out.errors && !out.warnings) continue;            // que des indications : rien à signaler pour ce fichier
    out.first = items.sort((x, y) => Number(y.error) - Number(x.error)).slice(0, MAX_FIRST);
    acc.files.set(k, out);
    if (acc.files.size > MAX_FILES) acc.files.delete(acc.files.keys().next().value!);
  }
}

/** Relève dans `buf` (lu à l'octet `base`) les lignes de diagnostics, et renvoie l'octet d'où reprendre. Une ligne
 *  pas encore finie est relue à la tranche suivante ; `whole` : `buf` est le fichier entier. PURE. */
export function scanDiagnostics(buf: Buffer, base: number, acc: DiagScan, whole = false): number {
  let i = 0;
  for (;;) {
    const at = buf.indexOf(DIAG_NEEDLE, i);
    if (at < 0) break;
    const start = buf.lastIndexOf(10, at) + 1;
    let end = buf.indexOf(10, at);
    if (end < 0) {
      if (!whole && buf.length < CHUNK) return base + Math.max(i, start);   // ligne pas finie : relue en entier
      end = buf.length;
    }
    if (end - start <= MAX_LINE) applyDiagLine(buf.toString('utf8', start, end), acc);
    i = Math.min(buf.length, end + 1);
  }
  return base + (whole ? buf.length : Math.max(i, buf.lastIndexOf(10) + 1));
}

export interface DiagFileView extends DiagFile { stale: boolean }
export interface DiagnosticsView {
  /** Erreurs et avertissements des fichiers que la session n'a pas modifiés depuis leur signalement. */
  errors: number; warnings: number;
  /** Les plus récents d'abord ; `filesHidden` autres non listés. */
  files: DiagFileView[]; filesHidden: number;
}
export const MAX_DIAG_FILES = 8;
/** Ce que /api/indicators rend ; null sans signalement. `editedAt(path)` : dernière écriture du fichier par la session
 *  (null : jamais écrit) — plus récente que le signalement, il est `stale` et ne compte plus dans le total. PURE. */
export function diagnosticsView(acc: DiagScan, editedAt: (path: string) => number | null): DiagnosticsView | null {
  if (!acc.files.size) return null;
  const all = [...acc.files.values()].reverse().map((f) => { const e = editedAt(f.path); return { ...f, stale: e !== null && f.at !== null && e > f.at }; });
  const fresh = all.filter((f) => !f.stale);
  return { errors: fresh.reduce((n, f) => n + f.errors, 0), warnings: fresh.reduce((n, f) => n + f.warnings, 0),
    files: [...fresh, ...all.filter((f) => f.stale)].slice(0, MAX_DIAG_FILES), filesHidden: Math.max(0, all.length - MAX_DIAG_FILES) };
}
