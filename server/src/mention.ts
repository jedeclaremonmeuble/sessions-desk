// MENTIONS « @fichier » (/api/mention-files) — taper « @ » dans la zone de réponse propose les fichiers du dossier de
// la session, comme le terminal de Claude Code. La liste est celle que git connaît du dossier (`git ls-files` :
// suivis et nouveaux, sans les ignorés), relative à ce dossier ; hors d'un dépôt, un parcours borné du dossier. Elle
// est gardée 30 s par dossier : une frappe ne relance pas git. Seuls des NOMS sortent d'ici, jamais un contenu, et
// jamais celui d'un fichier de secrets ni rien sous .git (secretPath). Le dossier est celui que le serveur tient pour
// la session : la page n'en donne pas.
import { spawn } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { secretPath } from './files.ts';

/** Propositions rendues pour une frappe. */
export const MENTION_MAX = 30;
/** Fichiers gardés pour un dossier ; au-delà la liste est coupée (`cut`). */
export const MENTION_FILES = 60_000;
const TTL_MS = 30_000, GIT_MS = 8000, WALK_DIRS = 3000, KEPT_ROOTS = 12;
/** Dossiers qu'un parcours sans git ne visite pas. */
const SKIP = new Set(['.git', 'node_modules', '.venv', '__pycache__']);

/** Les dossiers que ces fichiers habitent, chacun avec sa barre finale, puis les fichiers. PURE. */
export function withDirs(files: readonly string[]): string[] {
  const dirs = new Set<string>();
  for (const f of files) for (let i = f.indexOf('/'); i >= 0; i = f.indexOf('/', i + 1)) dirs.add(f.slice(0, i + 1));
  return [...dirs, ...files];
}

/** Rang d'un chemin pour ce qui est tapé (plus petit : meilleur), -1 : ne correspond pas. `q` en minuscules. PURE. */
function rankOf(path: string, q: string): number {
  const p = path.toLowerCase(), dir = p.endsWith('/'), body = dir ? p.slice(0, -1) : p, base = body.slice(body.lastIndexOf('/') + 1);
  if (q.includes('/')) return p === q ? -1 : p.startsWith(q) ? (p.indexOf('/', q.length) < 0 || p.indexOf('/', q.length) === p.length - 1 ? 0 : 1) : p.includes(q) ? 3 : -1;
  if (base === q) return 0;
  if (base.startsWith(q)) return 1;
  if (base.includes(q)) return 2;
  if (p.includes(q)) return 3;
  let i = 0; for (const c of base) if (c === q[i]) i++;   // lettres dans l'ordre : « htts » trouve « http.test.ts »
  return i === q.length ? 4 : -1;
}

/** Les chemins à proposer pour ce qui suit « @ », les meilleurs d'abord ; `more` : il en reste. Rien de tapé : le
 *  premier niveau du dossier, dossiers d'abord, par ordre alphabétique. Un dossier tapé en entier (« src/ ») n'est
 *  pas reproposé : seulement son contenu. Sans casse ; « \ » vaut « / », un « ./ » de tête est ignoré. PURE. */
export function mentionRank(paths: readonly string[], typed: string, max = MENTION_MAX): { items: string[]; more: boolean } {
  const q = typed.toLowerCase().replace(/\\/g, '/').replace(/^(\.\/)+/, '');
  const hits: { p: string; r: number }[] = [];
  for (const p of paths) {
    const r = q ? rankOf(p, q) : (p.indexOf('/') < 0 ? 1 : p.indexOf('/') === p.length - 1 ? 0 : -1);
    if (r >= 0) hits.push({ p, r });
  }
  const abc = (a: string, b: string): number => { const x = a.toLowerCase(), y = b.toLowerCase(); return x < y ? -1 : x > y ? 1 : 0; };
  hits.sort((a, b) => a.r - b.r || (q ? a.p.length - b.p.length : 0) || abc(a.p, b.p));
  return { items: hits.slice(0, max).map((h) => h.p), more: hits.length > max };
}

/** Sortie de `git ls-files -z` → chemins, sans les fichiers de secrets, au plus `max`. PURE. */
export function parseLsFiles(out: string, max = MENTION_FILES): { files: string[]; cut: boolean } {
  const files: string[] = [];
  for (const f of out.split('\0')) {
    if (!f || secretPath(f)) continue;
    if (files.length >= max) return { files, cut: true };
    files.push(f);
  }
  return { files, cut: false };
}

/** `git ls-files` du dossier (suivis et nouveaux non ignorés), sans shell ; null : pas un dépôt, git absent ou trop long. */
function gitFiles(root: string): Promise<string | null> {
  return new Promise((done) => {
    let out = '', over = false;
    const p = spawn('git', ['-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    const timer = setTimeout(() => { over = true; p.kill(); }, GIT_MS);
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', (d: string) => { out += d; if (out.length > 16 * 1024 * 1024) { over = true; p.kill(); } });
    p.on('error', () => { clearTimeout(timer); done(null); });
    p.on('close', (code) => { clearTimeout(timer); done(code === 0 || (over && out) ? out : null); });
  });
}

/** Parcours borné d'un dossier qui n'est pas un dépôt : en largeur, sans suivre les liens. */
async function walkFiles(root: string): Promise<{ files: string[]; cut: boolean }> {
  const files: string[] = [], queue = [''];
  for (let n = 0; queue.length; n++) {
    if (n >= WALK_DIRS) return { files, cut: true };
    const rel = queue.shift()!;
    let entries;
    try { entries = await readdir(join(root, rel), { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      const p = rel + e.name;
      if (e.isDirectory()) { if (!SKIP.has(e.name)) queue.push(p + '/'); }
      else if (e.isFile() && !secretPath(p)) { if (files.length >= MENTION_FILES) return { files, cut: true }; files.push(p); }
    }
  }
  return { files, cut: false };
}

interface Listing { at: number; paths: string[]; cut: boolean }

/** Les fichiers d'un dossier, gardés 30 s ; une seule lecture à la fois par dossier. */
export class MentionIndex {
  #kept = new Map<string, Listing>();
  #reading = new Map<string, Promise<Listing>>();
  #now: () => number;
  constructor(now: () => number = Date.now) { this.#now = now; }

  async list(root: string): Promise<Listing> {
    const hit = this.#kept.get(root);
    if (hit && this.#now() - hit.at < TTL_MS) return hit;
    let p = this.#reading.get(root);
    if (!p) {
      p = (async () => {
        const out = await gitFiles(root), r = out === null ? await walkFiles(root) : parseLsFiles(out);
        const l: Listing = { at: this.#now(), paths: withDirs(r.files), cut: r.cut };
        this.#kept.delete(root); this.#kept.set(root, l);
        while (this.#kept.size > KEPT_ROOTS) this.#kept.delete(this.#kept.keys().next().value!);
        return l;
      })().finally(() => this.#reading.delete(root));
      this.#reading.set(root, p);
    }
    return hit ?? p;   // liste périmée : rendue tout de suite, la neuve servira la frappe suivante
  }
}
