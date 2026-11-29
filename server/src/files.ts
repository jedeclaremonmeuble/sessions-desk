// FICHIERS CITÉS PAR UNE SESSION (/api/files, /api/file ; /api/reveal ouvre l'explorateur dessus et /api/edit l'éditeur déclaré, depuis le poste). Claude écrit « les scripts sont dans le scratchpad :
// `simulate_snippet.js` » ou « voir `server/src/http.ts` » : la page en fait un lien qui ouvre ou télécharge le
// fichier, au lieu d'un nom à retrouver à la main dans l'explorateur.
// Un nom n'est cherché QUE dans les dossiers de la session : son dossier de travail (cwd), son scratchpad
// (<temp>/claude/<projet>/<session>/scratchpad), et le scratchpad des sessions que le message cite par le début de
// leur identifiant (« dossier de la session 6d193f22-… »). Un chemin absolu n'est servi que s'il est dans l'un de ces
// dossiers, dans un scratchpad ou parmi les pièces jointes envoyées depuis la page (~/.claude/uploads…), ou si la
// session l'a elle-même écrit ou cité par ce chemin exact (`known`, relevé dans son transcript par indicators.ts :
// le fichier d'un autre worktree, un export déposé ailleurs). Garde-fous : jamais un partage réseau ni un flux NTFS, jamais hors du dossier après
// résolution des liens (jonction, lien symbolique), jamais un fichier de secrets (.env, clé, certificat…) ni rien
// sous .git, 20 Mo au plus. Le fichier est servi en texte brut ou en image vérifiée, sous une politique « sandbox » :
// un .html ou un .svg ne s'exécute jamais sur l'origine du serveur.
import { spawn } from 'node:child_process';
import { closeSync, fstatSync, openSync, readSync, realpathSync, statSync } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { basename, isAbsolute, join, normalize, relative, sep } from 'node:path';
import { T } from './i18n.ts';
import { sniffImage } from './image.ts';

export const MAX_FILE = 20 * 1024 * 1024;
/** Noms demandés par /api/files en une fois. */
export const MAX_NAMES = 40;
const HINT = /^[0-9a-f]{8}$/;
const SID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Fichier qu'on ne sert jamais, même cité : secrets et dépôt git. */
export function secretPath(p: string): boolean {
  const b = basename(p).toLowerCase();
  if (/^\.env(\..*)?$/.test(b) || /^(id_rsa|id_dsa|id_ecdsa|id_ed25519)(\.pub)?$/.test(b) || /^\.?(credentials|secrets?)(\.[a-z0-9]+)?$/.test(b)) return true;
  if (/\.(pem|key|pfx|p12|kdbx|ppk|jks|keystore|asc|gpg)$/.test(b) || /^\.(npmrc|netrc|git-credentials|pgpass)$/.test(b)) return true;
  return p.split(/[\\/]/).some((s) => s.toLowerCase() === '.git');
}

/** Nom acceptable : relatif sans « .. », ou absolu sur un disque local ; ni caractère interdit, ni partage réseau
 *  (l'ouvrir enverrait l'identité Windows du poste à ce serveur), ni flux NTFS. */
export function fileNameOk(n: unknown, platform: string = process.platform): n is string {
  if (typeof n !== 'string' || n.length < 1 || n.length > 1024 || n.trim() !== n) return false;
  if (/[\u0000-\u001f"<>|?*…]/.test(n) || /^[\\/]{2}/.test(n)) return false;
  const abs = platform === 'win32' ? /^[A-Za-z]:[\\/]/.test(n) : isAbsolute(n);
  if (n.slice(abs && platform === 'win32' ? 2 : 0).includes(':')) return false;
  if (!abs && (/^[\\/]/.test(n) || n.split(/[\\/]/).some((s) => s === '..'))) return false;
  return !n.endsWith('/') && !n.endsWith('\\');
}

/** Débuts d'identifiants de session cités par le message (8 chiffres hexadécimaux), 4 au plus. */
export function parseHints(raw: string | null | undefined): string[] {
  return [...new Set(String(raw ?? '').toLowerCase().split(',').map((s) => s.trim()).filter((s) => HINT.test(s)))].slice(0, 4);
}

/** Scratchpads des sessions dont l'identifiant est `id` ou commence par l'un des `hints`, sous <temp>/claude.
 *  Lectures asynchrones, un dossier de projet à côté de l'autre : ce dossier temporaire en compte des dizaines, et
 *  les lister l'un après l'autre en synchrone gelait le serveur sur un disque saturé. */
export async function scratchpads(tempDir: string, id: string | null, hints: string[]): Promise<string[]> {
  const root = join(tempDir, 'claude'), out: string[] = [];
  const want = (s: string): boolean => SID.test(s) && (s === id || hints.some((h) => s.startsWith(h)));
  const ls = async (d: string): Promise<string[]> => { try { return await readdir(d); } catch { return []; } };
  const found = await Promise.all((await ls(root)).map(async (p) => Promise.all((await ls(join(root, p))).filter(want).map(async (s) => {
    const d = join(root, p, s, 'scratchpad');
    try { return (await stat(d)).isDirectory() ? { s, d } : null; } catch { return null; }
  }))));
  for (const f of found.flat()) if (f) (f.s === id ? out.unshift(f.d) : out.push(f.d));
  return out;
}
function isDir(p: string): boolean { try { return statSync(p).isDirectory(); } catch { return false; } }
const same = (a: string, b: string): boolean => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
/** `p` est-il dans `dir` (ou `dir` lui-même) ? Sur les chemins réels : une jonction ne fait pas sortir du dossier. */
function inside(dir: string, p: string): boolean {
  const r = relative(dir, p);
  return r === '' ? same(dir, p) : !r.startsWith('..') && !isAbsolute(r);
}
const real = (p: string): string | null => { try { return realpathSync.native(p); } catch { return null; } };

/** Clé d'un chemin absolu pour le comparer à un autre : normalisé, sans casse pour un chemin Windows. */
export function pathKey(p: string): string { const n = normalize(p); return /^[A-Za-z]:[\\/]/.test(n) ? n.toLowerCase() : n; }

/** claudeDir : ~/.claude, dont les pièces jointes (uploads<suffixe>/<jour>/<fichier>) se lisent par chemin absolu.
 *  known : chemins absolus (pathKey) que la session a écrits ou cités ; servis même hors de ses dossiers. */
export interface FileRoots { dirs: string[]; tempDir: string; claudeDir?: string; known?: ReadonlySet<string> }

/** Chemin réel du fichier que `name` désigne dans les dossiers de la session ; null s'il n'y en a pas. */
export function resolveFile(name: unknown, roots: FileRoots): string | null {
  if (!fileNameOk(name)) return null;
  const dirs = roots.dirs.map(real).filter((d): d is string => d !== null);
  const candidates = isAbsolute(name) ? [normalize(name)] : dirs.map((d) => join(d, name));
  const scratch = real(join(roots.tempDir, 'claude')), claude = roots.claudeDir ? real(roots.claudeDir) : null;
  for (const c of candidates) {
    const r = real(c);
    if (!r || secretPath(r) || secretPath(c)) continue;
    try { if (!statSync(r).isFile()) continue; } catch { continue; }
    if (dirs.some((d) => inside(d, r))) return r;
    // Chemin absolu que la session a écrit ou cité tel quel : servi où qu'il soit (les refus ci-dessus restent).
    if (isAbsolute(name) && roots.known?.has(pathKey(name))) return r;
    // Chemin absolu dans un scratchpad d'une autre session : <temp>/claude/<projet>/<session>/scratchpad/…
    if (scratch && inside(scratch, r)) { const parts = relative(scratch, r).split(sep); if (parts.length >= 4 && parts[2] === 'scratchpad') return r; }
    // Pièce jointe envoyée depuis la page (texte collé, fichier) : ~/.claude/uploads<suffixe>/<jour>/<fichier>.
    if (claude && inside(claude, r)) { const parts = relative(claude, r).split(sep); if (parts.length === 3 && /^uploads(-\d+)?$/i.test(parts[0]!)) return r; }
  }
  return null;
}

/** Types servis tels quels ; tout le reste est du texte brut (lisible dans l'onglet) ou un téléchargement. */
const KNOWN: Record<string, string> = { '.pdf': 'application/pdf' };
export type FileReply = { status: number; type: string; body: Buffer; name: string };

/** Lit le fichier résolu. Les erreurs sont des réponses, jamais des exceptions. */
export function readSessionFile(p: string | null): FileReply {
  const fail = (status: number, text: string): FileReply => ({ status, type: 'text/plain; charset=utf-8', body: Buffer.from(text), name: '' });
  if (!p) return fail(404, T('fichier introuvable dans les dossiers de la session', 'file not found in the session\'s folders'));
  let fd: number;
  try { fd = openSync(p, 'r'); } catch { return fail(404, T('fichier introuvable', 'file not found')); }
  try {
    const st = fstatSync(fd);
    if (st.size > MAX_FILE) return fail(413, T('fichier trop gros (20 Mo au plus)', 'file too large (20 MB max)'));
    const body = Buffer.alloc(st.size);
    let n = 0; while (n < st.size) { const r = readSync(fd, body, n, st.size - n, n); if (r <= 0) break; n += r; }
    const b = n === st.size ? body : body.subarray(0, n), ext = /\.[^.\\/]+$/.exec(p)?.[0].toLowerCase() ?? '';
    const img = sniffImage(b);
    const type = img ?? (KNOWN[ext] && b.subarray(0, 5).toString('latin1') === '%PDF-' ? KNOWN[ext]!
      : b.subarray(0, 8192).includes(0) ? 'application/octet-stream' : 'text/plain; charset=utf-8');
    return { status: 200, type, body: b, name: basename(p) };
  } catch { return fail(500, T('fichier illisible', 'unreadable file')); }
  finally { try { closeSync(fd); } catch { /* déjà fermé */ } }
}

/** Ligne de commande de l'explorateur, fichier sélectionné. Passée telle quelle (windowsVerbatimArguments) : explorer
 *  ne comprend pas « "/select,C:\a b\x" » tout entier entre guillemets. Le chemin est résolu (resolveFile), il ne
 *  contient donc pas de « " ». */
export function revealArgs(p: string): string[] { return [`/select,"${p}"`]; }

type Run = (cmd: string, args: string[]) => void;
const runExplorer: Run = (cmd, args) => {
  const c = spawn(cmd, args, { windowsVerbatimArguments: true, detached: true, stdio: 'ignore', windowsHide: false });
  c.on('error', () => { /* explorateur absent : rien à faire de plus */ }); c.unref();
};
/** Ouvre l'explorateur Windows sur le fichier (déjà résolu). Rend un message d'erreur, ou null. Ne l'attend pas :
 *  explorer.exe rend la main tout de suite et son code de sortie ne dit rien. */
export function revealFile(p: string, run: Run = runExplorer, platform: string = process.platform): string | null {
  if (platform !== 'win32') return T('explorateur Windows seulement', 'Windows Explorer only');
  if (p.includes('"')) return T('chemin invalide', 'invalid path');
  try { run('explorer.exe', revealArgs(p)); return null; } catch (e) { return T(`explorateur non lancé : ${(e as Error).message}`, `explorer not started: ${(e as Error).message}`); }
}

/** Commande de l'éditeur pour le fichier `p` (réglage `editor`) : `{path}` remplacé dans les arguments, sinon le
 *  chemin ajouté à la fin. PURE. */
export function editorArgs(cmd: readonly string[], p: string): { exe: string; args: string[] } {
  const rest = cmd.slice(1), named = rest.some((a) => a.includes('{path}'));
  return { exe: cmd[0] ?? '', args: named ? rest.map((a) => a.split('{path}').join(p)) : [...rest, p] };
}
function isFile(p: string): boolean { try { return statSync(p).isFile(); } catch { return false; } }
/** Un éditeur est-il déclaré, et son programme présent ? La fenêtre d'un fichier n'offre « ✎ » que dans ce cas. */
export function editorReady(cmd: readonly string[] | null, exists: (f: string) => boolean = isFile): boolean {
  return !!cmd && !!cmd[0] && !/\.(cmd|bat)$/i.test(cmd[0]) && exists(cmd[0]);
}
const runEditor: Run = (cmd, args) => {
  const c = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: false });
  c.on('error', () => { /* programme qui ne démarre pas : rien à faire de plus */ }); c.unref();
};
/** Ouvre le fichier (déjà résolu) dans l'éditeur déclaré. Rend un message d'erreur, ou null. Lancé sans interpréteur
 *  de commandes : le chemin est un argument, jamais un morceau de ligne de commande — d'où le refus d'un .cmd ou d'un
 *  .bat, que Windows ne lance qu'à travers cmd.exe. Le programme n'est pas attendu. */
export function openInEditor(cmd: readonly string[] | null, p: string, run: Run = runEditor, exists: (f: string) => boolean = isFile): string | null {
  if (!cmd || !cmd[0]) return T('aucun éditeur déclaré (réglage « editor »)', 'no editor declared ("editor" setting)');
  const { exe, args } = editorArgs(cmd, p);
  if (/\.(cmd|bat)$/i.test(exe)) return T('éditeur : nommer le programme (.exe), pas un .cmd ni un .bat', 'editor: name the program (.exe), not a .cmd or a .bat');
  if (!exists(exe)) return T(`éditeur introuvable : ${exe}`, `editor not found: ${exe}`);
  try { run(exe, args); return null; } catch (e) { return T(`éditeur non lancé : ${(e as Error).message}`, `editor not started: ${(e as Error).message}`); }
}

/** En-têtes d'un fichier servi : jamais exécuté sur l'origine du serveur ; un binaire inconnu est toujours un
 *  téléchargement. */
export function fileHeaders(type: string, name: string, download: boolean): Record<string, string> {
  const attach = download || type === 'application/octet-stream';
  const h: Record<string, string> = { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': 'sandbox', 'Cache-Control': 'no-store' };
  if (name) h['Content-Disposition'] = `${attach ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(name)}`;
  return h;
}
