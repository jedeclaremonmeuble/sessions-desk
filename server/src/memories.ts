// Mémoires du poste : les fichiers de mémoire que Claude Code tient par dossier de projet
// (`~/.claude/projects/<dossier>/memory/*.md` : un fait par fichier, et `MEMORY.md`, l'index chargé à chaque session).
// Cœur, sans module ni réglage : le serveur ne lit que `~/.claude`. Lecture seule — rien n'est écrit, déplacé ni
// supprimé. `GET /api/memories` rend la liste (en-tête de chaque fichier : nom, description, sorte, date), `GET
// /api/memory-file` le texte d'un fichier. Les deux se relaient vers un autre poste du propriétaire comme toute lecture
// admise à distance : la page dresse ainsi la vue de tous les postes (page/app.js, écran « Mémoires »).
//
// Le format n'est pas un contrat : un en-tête `---` de clés simples (`name`, `description`, `type` au premier niveau ou
// sous `metadata`). Ce qui ne se lit pas reste vide, jamais deviné ; un fichier sans en-tête prend son premier titre.
// Le dossier d'un projet est le chemin de travail encodé (les séparateurs y sont perdus) : le vrai chemin est lu dans
// la transcription la plus récente du dossier ; sans transcription, c'est le dossier du poste dont le nom encodé est
// cet identifiant (cwdFromDisk) ; sinon l'identifiant reste seul.
// Le dépôt git du projet est lu sur le disque, sans lancer git : le `.git` trouvé en remontant depuis le chemin de
// travail, et l'adresse de son dépôt d'origine (repoOfDir). La page regroupe par dépôt : le même dépôt cloné à deux
// endroits, ou ses worktrees, font un seul bloc.
import { open, readdir, readFile, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';

/** Plafonds : dossiers de projet lus, fichiers par projet, octets lus pour un en-tête, pour l'index, pour un texte servi. */
export const MAX_PROJECTS = 300, MAX_FILES = 300, MAX_HEAD = 8192, MAX_INDEX = 200_000, MAX_TEXT = 400_000;
const MAX_NAME = 120, MAX_DESC = 500;
/** Sortes connues ; `index` pour `MEMORY.md` ; '' : pas dite, ou autre chose. */
export const MEMORY_TYPES: readonly string[] = ['project', 'feedback', 'user', 'reference'];
export const INDEX_FILE = 'MEMORY.md';

export interface MemoryHead { name: string; description: string; type: string }
export interface MemoryFile extends MemoryHead {
  file: string; size: number; mtime: number;
  /** Cité par l'index `MEMORY.md` du projet : rappelé à chaque session. Toujours vrai pour l'index lui-même. */
  listed: boolean;
}
/** `repo` : le dépôt git du projet, par l'adresse de son origine sans protocole ni identifiants
 *  (`hote/proprietaire/nom`) ; '' : pas un dépôt, pas d'origine, ou chemin de travail inconnu. */
export interface MemoryProject {
  id: string; cwd: string; repo: string;
  /** Dossier où reprendre le sujet dans une session : le chemin de travail s'il existe encore, sinon le dossier du
   *  dépôt qui le portait (un worktree retiré), sinon ''. */
  start: string;
  files: MemoryFile[]; more: number;
}
/** `dir` : le dossier des projets du poste — un fichier de mémoire est `<dir>/<projet>/memory/<fichier>`. */
export interface MemoriesView { at: number; dir: string; projects: MemoryProject[]; more: number }
export interface MemoryText { project: string; file: string; text: string; size: number; mtime: number; truncated: boolean }

/** Nom d'un dossier de projet, et d'un fichier de mémoire : un seul segment, jamais un chemin. */
export const projectIdOk = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9._-]{1,255}$/.test(v) && !/^\.+$/.test(v);
export const memoryFileOk = (v: unknown): v is string => typeof v === 'string' && v.length <= 160 && /^[^.\\/:*?"<>|\u0000-\u001f][^\\/:*?"<>|\u0000-\u001f]*\.md$/i.test(v);

const clean = (s: string, max: number): string => s.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);
/** Valeur d'une clé d'en-tête : guillemets retirés (et leurs échappements pour les doubles). */
function scalar(v: string): string {
  const s = v.trim();
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) return s.slice(1, -1).replace(/\\(["\\])/g, '$1');
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) return s.slice(1, -1).replace(/''/g, "'");
  return s;
}

/** Début d'un fichier de mémoire → nom, description, sorte. Sans en-tête : le premier titre et la première ligne de
 *  texte. Un en-tête coupé (fichier lu en partie) donne ce qui a été lu. PURE. */
export function memoryHead(text: string): MemoryHead {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const out: MemoryHead = { name: '', description: '', type: '' };
  let body = 0;
  if (lines[0]?.trim() === '---') {
    let under = '';
    for (body = 1; body < lines.length; body++) {
      const l = lines[body]!;
      if (l.trim() === '---') { body++; break; }
      const m = /^(\s*)([A-Za-z_][\w-]*):\s*(.*)$/.exec(l);
      if (!m) continue;
      const key = m[2]!.toLowerCase(), val = scalar(m[3]!);
      if (!m[1]) { under = val ? '' : key; if (key === 'name' || key === 'description' || key === 'type') out[key] = val; }
      else if (under === 'metadata' && key === 'type' && !out.type) out.type = val;
    }
  }
  if (!out.name || !out.description) {
    for (const l of lines.slice(body)) {
      const t = l.trim(); if (!t) continue;
      const h = /^#{1,6}\s+(.*)$/.exec(t);
      if (h) { if (!out.name) out.name = h[1]!; continue; }
      if (!out.description) out.description = t.replace(/^[-*]\s+/, '');
      break;
    }
  }
  const type = out.type.toLowerCase();
  return { name: clean(out.name, MAX_NAME), description: clean(out.description, MAX_DESC), type: MEMORY_TYPES.includes(type) ? type : '' };
}

/** Index `MEMORY.md` → fichier cité → son accroche (le texte après le lien, sans le tiret). PURE. */
export function indexLinks(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const l of text.split(/\r?\n/)) {
    for (const m of l.matchAll(/\[[^\]]*\]\(([^)\s]+\.md)\)/gi)) {
      let f = m[1]!; try { f = decodeURIComponent(f); } catch { /* tel quel */ }
      f = f.replace(/^\.\//, '');
      if (!memoryFileOk(f) || out.has(f.toLowerCase())) continue;
      const rest = l.slice((m.index ?? 0) + m[0].length).replace(/^\s*[—–:-]+\s*/, '');
      out.set(f.toLowerCase(), clean(rest, MAX_DESC));
    }
  }
  return out;
}

/** Chemin de travail dit par le début d'une transcription (`"cwd":"…"`) ; '' : aucun. PURE. */
export function cwdOfTranscript(head: string): string {
  const m = /"cwd":("(?:[^"\\]|\\.)*")/.exec(head);
  if (!m) return '';
  try { const v: unknown = JSON.parse(m[1]!); return typeof v === 'string' ? clean(v, 400) : ''; } catch { return ''; }
}

/** Nom d'un dossier de projet tel que Claude Code l'écrit : tout caractère hors lettres et chiffres devient « - ». */
export const encodePath = (p: string): string => p.replace(/[^A-Za-z0-9]/g, '-');

/** Chemin de travail retrouvé sur le disque quand aucune transcription ne le dit : le dossier EXISTANT dont le nom
 *  encodé est l'identifiant du projet (`C--code-mon-depot` → `C:\code\mon-depot`). On descend depuis la racine, un
 *  sous-dossier à la fois, parmi ceux dont le nom encodé commence la suite ; le plus long d'abord. `list` rend les
 *  sous-dossiers d'un dossier ; au plus `MAX_WALK` dossiers lus. '' : rien de tel sur ce poste — jamais un chemin
 *  deviné. Deux dossiers de même nom encodé : le premier trouvé. */
export const MAX_WALK = 60;
export async function cwdFromDisk(id: string, list: (dir: string) => Promise<string[]>): Promise<string> {
  const win = /^([A-Za-z])--(.*)$/.exec(id), sep = win ? '\\' : '/';
  const root = win ? `${win[1]!.toUpperCase()}:\\` : id.startsWith('-') ? '/' : '';
  if (!root) return '';
  let reads = 0;
  const walk = async (dir: string, rest: string): Promise<string> => {
    if (!rest) return dir;
    if (reads++ >= MAX_WALK) return '';
    let names: string[]; try { names = await list(dir); } catch { return ''; }
    const fit = names.filter((n) => { const e = encodePath(n).toLowerCase(), r = rest.toLowerCase(); return r === e || r.startsWith(e + '-'); }).sort((a, b) => b.length - a.length);
    for (const n of fit) {
      const found = await walk(dir.endsWith(sep) ? dir + n : dir + sep + n, rest.slice(n.length + 1));
      if (found) return found;
    }
    return '';
  };
  return walk(root, win ? win[2]! : id.slice(1));
}

/** Adresse d'un dépôt distant → son nom commun à tous les postes : `hote/chemin`, en minuscules, sans protocole, sans
 *  identifiants (jamais rendus), sans port ni `.git`. '' : un chemin du poste (`file://`, dossier), ou illisible. PURE. */
export function repoOfRemote(url: string): string {
  const u = url.trim();
  const m = /^[a-z][a-z0-9+.-]*:\/\/(?:[^@/\s]*@)?([^/:\s]+)(?::\d+)?\/(\S+)$/i.exec(u) ?? /^(?:[^@/\s:]+@)?([^/:\s]{2,}):(?!\/)(\S+)$/.exec(u);
  if (!m || /^file:/i.test(u)) return '';
  const path = m[2]!.replace(/[?#].*$/, '').replace(/\/+$/, '').replace(/\.git$/i, '').replace(/^\/+/, '');
  const repo = `${m[1]!}/${path}`.toLowerCase();
  return /^[a-z0-9._-]+(?:\/[a-z0-9._~-]+)+$/.test(repo) && repo.length <= 200 ? repo : '';
}

/** Adresse du dépôt `origin` dite par un fichier de configuration git ; '' : aucune. PURE. */
export function originOfConfig(text: string): string {
  let inside = false;
  for (const l of text.split(/\r?\n/)) {
    const sec = /^\s*\[([^\]]*)\]/.exec(l);
    if (sec) { inside = /^remote\s+"origin"$/i.test(sec[1]!.trim()); continue; }
    const m = inside ? /^\s*url\s*=\s*(.*?)\s*$/i.exec(l) : null;
    if (m) return scalar(m[1]!);
  }
  return '';
}

/** Dépôt git d'un dossier, lu sur le disque sans lancer git : le premier `.git` trouvé en remontant depuis `dir`
 *  (un dossier supprimé depuis — un worktree retiré — mène ainsi à son dépôt), puis l'origine de sa configuration.
 *  Un `.git` qui est un fichier (worktree lié, sous-module) renvoie au dossier d'administration, et celui d'un worktree
 *  au `.git` commun (`commondir`). `read` rend le texte d'un fichier, null s'il n'y en a pas. Un chemin de partage
 *  réseau n'est pas suivi, un chemin relatif non plus. `repo` '' : pas un dépôt, ou pas d'origine ; `top` : le dossier
 *  qui porte ce `.git` ('' : aucun). */
export const MAX_UP = 40;
export const repoOfDir = async (dir: string, read: (file: string) => Promise<string | null>): Promise<string> => (await gitOfDir(dir, read)).repo;
export async function gitOfDir(dir: string, read: (file: string) => Promise<string | null>): Promise<{ repo: string; top: string }> {
  const none = { repo: '', top: '' };
  if (!dir || !isAbsolute(dir) || /^[\\/]{2}/.test(dir)) return none;
  let d = resolve(dir);
  for (let i = 0; i < MAX_UP; i++) {
    let config = await read(join(d, '.git', 'config'));
    if (config === null) {
      const m = /^gitdir:\s*(.+?)\s*$/m.exec(await read(join(d, '.git')) ?? '');
      if (m) {
        const gitdir = resolve(d, m[1]!);
        if (/^[\\/]{2}/.test(gitdir)) return none;
        const common = (await read(join(gitdir, 'commondir')) ?? '').trim();
        config = await read(join(common ? resolve(gitdir, common) : gitdir, 'config')) ?? '';
      }
    }
    if (config !== null) return { repo: repoOfRemote(originOfConfig(config)), top: d };
    const up = dirname(d); if (up === d) break; d = up;
  }
  return none;
}

/** Les `max` premiers octets d'un fichier, en texte. */
async function readStart(file: string, max: number): Promise<{ text: string; truncated: boolean }> {
  const fh = await open(file, 'r');
  try {
    const buf = Buffer.alloc(max + 1), { bytesRead } = await fh.read(buf, 0, max + 1, 0);
    return { text: buf.subarray(0, Math.min(bytesRead, max)).toString('utf8'), truncated: bytesRead > max };
  } finally { await fh.close(); }
}

interface Kept { stamp: string; head: MemoryHead; links: Map<string, string> | null }

/** Lecteur des mémoires d'un poste. Une passe à la fois, rendue telle quelle pendant `FRESH_MS` ; un fichier n'est
 *  relu que si sa date ou sa taille a changé. */
export class Memories {
  static readonly FRESH_MS = 5000;
  readonly dir: string;
  #kept = new Map<string, Kept>();
  #cwds = new Map<string, string>();
  #repos = new Map<string, { repo: string; start: string; at: number }>();
  #last: MemoriesView | null = null;
  #running: Promise<MemoriesView> | null = null;
  constructor(projectsDir: string) { this.dir = projectsDir; }

  view(now = Date.now()): Promise<MemoriesView> {
    if (this.#last && now - this.#last.at < Memories.FRESH_MS) return Promise.resolve(this.#last);
    this.#running ??= this.#scan(now).then((v) => { this.#last = v; return v; }).finally(() => { this.#running = null; });
    return this.#running;
  }

  async #scan(now: number): Promise<MemoriesView> {
    let dirs: string[];
    try { dirs = (await readdir(this.dir, { withFileTypes: true })).filter((d) => d.isDirectory() && projectIdOk(d.name)).map((d) => d.name).sort(); }
    catch { return { at: now, dir: this.dir, projects: [], more: 0 }; }
    const projects: MemoryProject[] = [], seen = new Set<string>();
    for (const id of dirs.slice(0, MAX_PROJECTS)) {
      const p = await this.#project(id, seen, now);
      if (p) projects.push(p);
    }
    for (const k of this.#kept.keys()) if (!seen.has(k)) this.#kept.delete(k);
    const last = (p: MemoryProject): number => p.files[0]?.mtime ?? 0;
    projects.sort((a, b) => last(b) - last(a) || a.id.localeCompare(b.id));
    return { at: now, dir: this.dir, projects, more: Math.max(0, dirs.length - MAX_PROJECTS) };
  }

  async #project(id: string, seen: Set<string>, now: number): Promise<MemoryProject | null> {
    const dir = join(this.dir, id, 'memory');
    let names: string[];
    try { names = (await readdir(dir, { withFileTypes: true })).filter((d) => d.isFile() && memoryFileOk(d.name)).map((d) => d.name); }
    catch { return null; }
    if (!names.length) return null;
    const files: MemoryFile[] = []; let links: Map<string, string> | null = null;
    // L'index d'abord : il dit quels fichiers sont cités, et leur accroche quand ils n'ont pas de description.
    names.sort((a, b) => Number(b === INDEX_FILE) - Number(a === INDEX_FILE) || a.localeCompare(b));
    for (const file of names.slice(0, MAX_FILES)) {
      const path = join(dir, file), key = `${id}/${file}`, isIndex = file === INDEX_FILE;
      let st; try { st = await stat(path); } catch { continue; }
      const stamp = `${st.mtimeMs}.${st.size}`;
      let k = this.#kept.get(key);
      if (!k || k.stamp !== stamp) {
        try {
          const { text } = await readStart(path, isIndex ? MAX_INDEX : MAX_HEAD);
          k = { stamp, head: isIndex ? { name: INDEX_FILE, description: '', type: 'index' } : memoryHead(text), links: isIndex ? indexLinks(text) : null };
        } catch { continue; }
        this.#kept.set(key, k);
      }
      seen.add(key);
      if (isIndex) links = k.links;
      const hook = links?.get(file.toLowerCase());
      files.push({ file, name: k.head.name || file.replace(/\.md$/i, ''), description: k.head.description || hook || '', type: k.head.type,
        size: st.size, mtime: Math.round(st.mtimeMs), listed: isIndex || hook !== undefined });
    }
    if (!files.length) return null;
    files.sort((a, b) => b.mtime - a.mtime || a.file.localeCompare(b.file));
    const cwd = await this.#cwd(id);
    const git = await this.#git(id, cwd, now);
    return { id, cwd, repo: git.repo, start: git.start, files, more: Math.max(0, names.length - MAX_FILES) };
  }

  /** Chemin de travail du projet, lu une fois dans sa transcription la plus récente. */
  async #cwd(id: string): Promise<string> {
    const had = this.#cwds.get(id); if (had !== undefined) return had;
    let cwd = '';
    try {
      const dir = join(this.dir, id);
      const logs = (await readdir(dir, { withFileTypes: true })).filter((d) => d.isFile() && d.name.endsWith('.jsonl')).map((d) => d.name).slice(0, 400);
      let best = '', at = -1;
      for (const f of logs) { try { const st = await stat(join(dir, f)); if (st.mtimeMs > at) { at = st.mtimeMs; best = f; } } catch { /* disparu */ } }
      if (best) cwd = cwdOfTranscript((await readStart(join(dir, best), 65536)).text);
    } catch { /* dossier illisible : l'identifiant seul */ }
    // Aucune transcription (purgées) : le dossier du poste dont le nom encodé est cet identifiant, s'il existe encore.
    if (!cwd) { try { cwd = await cwdFromDisk(id, async (d) => (await readdir(d, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name)); } catch { /* l'identifiant seul */ } }
    if (cwd || this.#cwds.size < 2000) this.#cwds.set(id, cwd);
    return cwd;
  }

  /** Dépôt git du projet et dossier où le reprendre, relus au plus toutes les `REPO_MS` : une origine change rarement. */
  static readonly REPO_MS = 600_000;
  async #git(id: string, cwd: string, now: number): Promise<{ repo: string; start: string }> {
    if (!cwd) return { repo: '', start: '' };
    const had = this.#repos.get(id); if (had && Math.abs(now - had.at) < Memories.REPO_MS) return had;
    const out = { repo: '', start: '', at: now };
    try {
      const git = await gitOfDir(cwd, async (f) => { try { return (await stat(f)).size <= 200_000 ? await readFile(f, 'utf8') : null; } catch { return null; } });
      out.repo = git.repo; out.start = git.top;
    } catch { /* pas de dépôt lu */ }
    if (isAbsolute(cwd) && !/^[\\/]{2}/.test(cwd)) { try { if ((await stat(cwd)).isDirectory()) out.start = cwd; } catch { /* dossier disparu : celui du dépôt, s'il y en a un */ } }
    if (this.#repos.size < 2000 || had) this.#repos.set(id, out);
    return out;
  }

  /** Le texte d'un fichier de mémoire, borné. null : nom refusé, ou fichier absent. */
  async file(project: unknown, file: unknown): Promise<MemoryText | null> {
    if (!projectIdOk(project) || !memoryFileOk(file)) return null;
    const dir = join(this.dir, project, 'memory');
    try {
      // Le nom doit être celui d'un fichier du dossier (pas un lien, pas un dossier) : rien n'est lu ailleurs.
      if (!(await readdir(dir, { withFileTypes: true })).some((d) => d.isFile() && d.name === file)) return null;
      const path = join(dir, file), st = await stat(path), { text, truncated } = await readStart(path, MAX_TEXT);
      return { project, file, text: text.replace(/^\uFEFF/, ''), size: st.size, mtime: Math.round(st.mtimeMs), truncated };
    } catch { return null; }
  }
}
