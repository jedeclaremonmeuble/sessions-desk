// RELECTURE, PÉRIMÈTRE « DERNIER TOUR » — ce que la session a écrit par ses outils depuis le dernier message reçu.
// Git ne sait pas ce qu'un tour a changé ; le transcript, si : le résultat de chaque Edit ou Write réussi
// (`toolUseResult`) porte le chemin du fichier et son patch (`structuredPatch` : blocs avec leurs numéros de ligne),
// ou le contenu entier d'un fichier créé (`type: "create"`, `content`). Les sous-agents écrivent les leurs dans
// `<transcript sans .jsonl>/subagents/agent-*.jsonl`.
// LIMITES, dites dans la page : un fichier modifié par une commande shell (formateur, génération de code, `git mv`)
// n'y figure pas ; le fichier d'origine n'est plus gardé pour une modification, donc plusieurs modifications d'un
// même fichier sont montrées L'UNE APRÈS L'AUTRE, chacune avec les numéros de ligne du moment, pas fusionnées.
// Le tour commence à la dernière ligne « user » qui n'est ni un résultat d'outil, ni une ligne interne, ni celle d'un
// sous-agent. Format non documenté : une ligne illisible est ignorée, jamais fatale ; rien de lu ⇒ liste vide.
import { existsSync } from 'node:fs';
import { open, readdir, readFile, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative } from 'node:path';

export interface Hunk { oldStart: number; oldLines: number; newStart: number; newLines: number; lines: string[] }
export interface TurnEdit { path: string; at: number; created: boolean; hunks: Hunk[] }
export interface TurnStart { index: number; at: number; prompt: string }
export interface TurnFile { path: string; status: 'A' | 'M'; add: number; del: number; edits: number; text: string }
export interface TurnRead { start: TurnStart | null; edits: TurnEdit[] }

const stamp = (v: unknown): number => { const t = typeof v === 'string' ? Date.parse(v) : NaN; return Number.isFinite(t) ? t : 0; };

/** Dernière ligne qui ouvre un tour : un message reçu par la session, pas le résultat d'un outil. */
export function lastTurnStart(lines: string[]): TurnStart | null {
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i]!;
    if (!l.includes('"type":"user"') || l.includes('"toolUseResult"') || l.includes('"isSidechain":true')) continue;
    let j: { type?: unknown; isMeta?: unknown; isSidechain?: unknown; timestamp?: unknown; message?: { content?: unknown } };
    try { j = JSON.parse(l); } catch { continue; }
    if (j.type !== 'user' || j.isMeta || j.isSidechain) continue;
    const c = j.message?.content;
    let text: string | null = null;
    if (typeof c === 'string') text = c;
    else if (Array.isArray(c)) { if (c.some((x) => (x as { type?: unknown })?.type === 'tool_result')) continue; text = c.map((x) => (typeof (x as { text?: unknown })?.text === 'string' ? (x as { text: string }).text : '')).join(' '); }
    if (text === null) continue;
    const prompt = text.replace(/\s+/g, ' ').trim();
    return { index: i, at: stamp(j.timestamp), prompt: prompt.length > 160 ? prompt.slice(0, 159) + '…' : prompt };
  }
  return null;
}

const int = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null);
/** L'écriture qu'une ligne du transcript rapporte (Edit, Write) ; null pour toute autre ligne. */
export function editOf(line: string): TurnEdit | null {
  if (!line.includes('"toolUseResult"') || !line.includes('"filePath"')) return null;
  let j: { timestamp?: unknown; toolUseResult?: Record<string, unknown> };
  try { j = JSON.parse(line); } catch { return null; }
  const r = j.toolUseResult;
  if (!r || typeof r !== 'object' || typeof r.filePath !== 'string' || !r.filePath) return null;
  const at = stamp(j.timestamp);
  if (r.type === 'create' && typeof r.content === 'string') {
    const ls = r.content.replace(/\r\n/g, '\n').split('\n'); if (ls[ls.length - 1] === '') ls.pop();
    return { path: r.filePath, at, created: true, hunks: ls.length ? [{ oldStart: 0, oldLines: 0, newStart: 1, newLines: ls.length, lines: ls.map((x) => '+' + x) }] : [] };
  }
  if (!Array.isArray(r.structuredPatch)) return null;
  const hunks: Hunk[] = [];
  for (const h of r.structuredPatch as Record<string, unknown>[]) {
    const a = int(h?.oldStart), b = int(h?.oldLines), c = int(h?.newStart), d = int(h?.newLines);
    if (a === null || b === null || c === null || d === null || !Array.isArray(h.lines) || !h.lines.every((x) => typeof x === 'string')) continue;
    hunks.push({ oldStart: a, oldLines: b, newStart: c, newLines: d, lines: (h.lines as string[]).map((x) => x.replace(/\r$/, '')) });
  }
  return hunks.length ? { path: r.filePath, at, created: false, hunks } : null;
}

/** Les écritures d'un fichier, dans l'ordre, en un diff unifié que la page lit comme celui de git. */
export function turnUnified(edits: TurnEdit[]): Pick<TurnFile, 'status' | 'add' | 'del' | 'edits' | 'text'> {
  const out: string[] = []; let add = 0, del = 0;
  for (const e of edits) for (const h of e.hunks) {
    out.push(`@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@`);
    for (const l of h.lines) { if (l[0] === '+') add++; else if (l[0] === '-') del++; out.push(l === '' ? ' ' : l); }
  }
  return { status: edits[0]?.created ? 'A' : 'M', add, del, edits: edits.length, text: out.join('\n') + (out.length ? '\n' : '') };
}

/** Chemin de `abs` relatif à `dir`, avec des « / » ; null s'il est hors du dossier. */
export function insideRel(dir: string, abs: string): string | null {
  if (!isAbsolute(abs)) return null;
  const r = relative(dir, abs);
  return !r || r.startsWith('..') || isAbsolute(r) ? null : r.replace(/\\/g, '/');
}

/** Regroupe les écritures par fichier du dossier `dir` (ordre du temps) ; `outside` : fichiers écrits ailleurs. */
export function turnFiles(edits: TurnEdit[], dir: string): { files: TurnFile[]; outside: number; outsidePaths: string[] } {
  const by = new Map<string, TurnEdit[]>(), out = new Map<string, string>();
  for (const e of [...edits].sort((a, b) => a.at - b.at)) {
    const rel = insideRel(dir, e.path);
    if (rel === null) { out.set(e.path.toLowerCase(), e.path); continue; }
    (by.get(rel) ?? by.set(rel, []).get(rel)!).push(e);
  }
  const files = [...by].map(([path, es]) => ({ path, ...turnUnified(es) })).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { files, outside: out.size, outsidePaths: [...out.values()] };
}

/** Le worktree relevé qui tient VRAIMENT ce fichier : `containing` rend la racine connue la plus profonde, mais elle
 *  ne suffit pas quand un dépôt en contient d'autres (un dépôt à la racine du dossier des sources). On écarte donc un
 *  fichier qui n'existe plus (son worktree a été supprimé) et un fichier séparé de cette racine par un autre dépôt
 *  ou worktree (un `.git` en chemin) que le relevé ne connaît pas encore. */
export function ownerRoot(abs: string, containing: (abs: string) => string | null, exists: (p: string) => boolean = existsSync): string | null {
  if (!isAbsolute(abs) || !exists(abs)) return null;
  const top = containing(abs); if (!top) return null;
  for (let d = dirname(abs), i = 0; i < 64 && insideRel(top, d) !== null; d = dirname(d), i++) if (exists(join(d, '.git'))) return null;
  return top;
}

/** Où le tour a écrit hors du dossier relu : par worktree connu (`locate` rend sa racine, ou null), le nombre de
 *  fichiers ; du plus écrit au moins écrit, 10 au plus. Une session lancée dans la copie principale travaille souvent
 *  dans un worktree qu'elle a créé à côté : c'est là qu'est son tour. */
export function elsewhere(paths: string[], locate: (abs: string) => string | null): Array<{ dir: string; files: number }> {
  const by = new Map<string, { dir: string; files: number }>();
  for (const p of paths) { const d = locate(p); if (!d) continue; const k = d.toLowerCase(), c = by.get(k); if (c) c.files++; else by.set(k, { dir: d, files: 1 }); }
  return [...by.values()].sort((a, b) => b.files - a.files || (a.dir < b.dir ? -1 : 1)).slice(0, 10);
}

const CHUNK = 4 * 1024 * 1024, MAX_SUB = 32 * 1024 * 1024;
/** Lit la fin du transcript, par morceaux de plus en plus grands, jusqu'à trouver le début du dernier tour. */
export async function readLastTurn(file: string): Promise<TurnRead> {
  const size = (await stat(file)).size;
  let lines: string[] = [], start: TurnStart | null = null;
  const fd = await open(file, 'r');
  try {
    for (let len = Math.min(size, CHUNK); ; len = Math.min(size, len * 4)) {
      const buf = Buffer.alloc(len); await fd.read(buf, 0, len, size - len);
      lines = buf.toString('utf8').split('\n');
      if (len < size) lines.shift();                       // première ligne coupée
      start = lastTurnStart(lines);
      if (start || len >= size) break;
    }
  } finally { await fd.close(); }
  if (!start) return { start: null, edits: [] };
  const edits: TurnEdit[] = [];
  for (const l of lines.slice(start.index + 1)) { const e = editOf(l); if (e) edits.push(e); }
  // Sous-agents lancés pendant le tour : leurs écritures datées d'après son début.
  const sub = join(file.replace(/\.jsonl$/i, ''), 'subagents');
  let names: string[] = []; try { names = await readdir(sub); } catch { /* aucun sous-agent */ }
  for (const n of names) {
    if (!/^agent-.*\.jsonl$/i.test(n)) continue;
    try {
      const st = await stat(join(sub, n));
      if (st.mtimeMs < start.at - 1000 || st.size > MAX_SUB) continue;
      for (const l of (await readFile(join(sub, n), 'utf8')).split('\n')) { const e = editOf(l); if (e && e.at >= start.at) edits.push(e); }
    } catch { /* fichier parti ou illisible */ }
  }
  return { start, edits };
}
