// APPROBATION DES DOSSIERS — Claude Code demande, au premier lancement interactif dans un dossier, « Do you trust the
// files in this folder? », même avec --dangerously-skip-permissions. Tant qu'on n'a pas répondu, la session n'écrit
// ni transcript ni fichier de suivi : lancée depuis la page, elle resterait bloquée EN SILENCE dans un onglet. Le
// serveur lit donc l'approbation (jamais il ne l'écrit) pour prévenir et refuser au lieu de lancer dans le vide.
//
// Source : `projects[<chemin>].hasTrustDialogAccepted` de la configuration globale de Claude Code (`.claude.json` du
// dossier de configuration quand CLAUDE_CONFIG_DIR le déplace, sinon celui du dossier personnel — comme usage.ts).
// Les clés s'y trouvent sous les deux formes `C:\a\b` et `C:/a/b`, casse sans importance.
//
// ⚠ Héritage : la règle est celle de Claude Code (lue dans la 2.1.332, fonction de décision de la question), pas
// « le dossier exact ». Un dossier est approuvé quand l'un de ceux-ci porte l'approbation :
//   1. le dossier lui-même ou l'un de ses parents, en remontant JUSQU'À la racine git du dossier, pas au-delà (sans
//      dépôt git : jusqu'à la racine du disque). Un sous-dossier qui est lui-même un dépôt git n'hérite donc pas d'un
//      parent approuvé — c'est le cas où la question se pose malgré le parent ;
//   2. le dépôt PRINCIPAL quand la racine git est un worktree lié : un worktree d'un dépôt approuvé ne pose pas la
//      question, ni ses sous-dossiers.
// Dans le doute (worktree dont les renvois ne se recoupent pas, fichier illisible), on ne déduit rien : non approuvé,
// donc on prévient au lieu de lancer dans le vide.

import { readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileStamp, readJson } from './util.ts';

/** Forme de comparaison : barres obliques, sans barre finale, en minuscules (`C:\A\` → `c:/a`, `C:\` → `c:`). */
export function trustKey(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

/** Dossiers approuvés (formes de comparaison) d'un contenu de `.claude.json` ; tout le reste est ignoré. */
export function trustedRoots(raw: unknown): string[] {
  const projects = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>).projects : undefined;
  if (projects === null || typeof projects !== 'object' || Array.isArray(projects)) return [];
  const out = new Set<string>();
  for (const [k, v] of Object.entries(projects as Record<string, unknown>)) {
    if (!k || v === null || typeof v !== 'object' || (v as Record<string, unknown>).hasTrustDialogAccepted !== true) continue;
    const key = trustKey(k); if (key) out.add(key);
  }
  return [...out];
}

/** Où un dossier se trouve pour git : sa racine (le premier parent qui porte `.git`), et le dépôt principal quand
 *  cette racine est un worktree lié. `null` : pas de dépôt, ou pas un worktree lié reconnu. */
export interface GitPlace { root: string | null; main: string | null }

/** Ce que la recherche lit du disque (remplacé dans les tests). */
export interface TrustFs { kind: (p: string) => 'dir' | 'file' | null; read: (p: string) => string | null }
const diskFs: TrustFs = {
  kind: (p) => { try { const s = statSync(p, { throwIfNoEntry: false }); return s ? (s.isDirectory() ? 'dir' : s.isFile() ? 'file' : null) : null; } catch { return null; } },
  read: (p) => { try { return readFileSync(p, 'utf8'); } catch { return null; } },
};

/** Dépôt principal d'un worktree lié (`.git` est un fichier « gitdir: … ») : le dossier d'administration doit renvoyer
 *  à ce worktree (`gitdir`) et nommer le `.git` commun (`commondir`). Un renvoi qui ne se recoupe pas (sous-module,
 *  fichier forgé) ne désigne aucun dépôt principal. */
function mainOfWorktree(root: string, fs: TrustFs): string | null {
  const m = /^gitdir:\s*(.+)$/m.exec(fs.read(join(root, '.git')) ?? '');
  if (!m) return null;
  const admin = resolve(root, m[1]!.trim());
  const back = fs.read(join(admin, 'gitdir')), common = fs.read(join(admin, 'commondir'));
  if (back === null || common === null || !back.trim() || !common.trim()) return null;
  if (trustKey(resolve(admin, back.trim())) !== trustKey(join(root, '.git'))) return null;
  const commonDir = resolve(admin, common.trim());
  if (basename(commonDir).toLowerCase() !== '.git' || fs.kind(commonDir) !== 'dir') return null;
  const main = dirname(commonDir);
  return trustKey(main) === trustKey(root) ? null : main;
}

/** Racine git et dépôt principal d'un dossier, lus du disque (quelques `stat`, aucun processus). */
export function gitPlace(path: string, fs: TrustFs = diskFs): GitPlace {
  let d = resolve(path);
  for (;;) {
    const k = fs.kind(join(d, '.git'));
    if (k) return { root: d, main: k === 'file' ? mainOfWorktree(d, fs) : null };
    const up = dirname(d);
    if (up === d) return { root: null, main: null };
    d = up;
  }
}

/** Le dossier est-il approuvé, selon la règle de Claude Code (en tête) ? Pure : `place` vient de `gitPlace`. */
export function isTrusted(path: string, roots: readonly string[], place: GitPlace = { root: null, main: null }): boolean {
  const p = trustKey(path);
  if (p === '') return false;
  if (place.main !== null && roots.includes(trustKey(place.main))) return true;
  const stop = place.root === null ? null : trustKey(place.root);
  // Racine git qui ne contient pas le dossier (chemin d'un autre système, lecture incohérente) : le dossier exact seul.
  if (stop !== null && p !== stop && !p.startsWith(stop + '/')) return roots.includes(p);
  for (let g = p; ;) {
    if (roots.includes(g)) return true;
    if (g === stop) return false;
    const i = g.lastIndexOf('/');
    if (i < 0) return false;
    g = g.slice(0, i);
  }
}

/** Un worktree NEUF du dépôt de ce dossier serait-il approuvé ? Il n'a aucune approbation à lui : seule celle du dépôt
 *  principal compte (règle 2 en tête). `null` : pas de dépôt git, donc pas de worktree à créer. */
export function isNewWorktreeTrusted(roots: readonly string[], place: GitPlace): boolean | null {
  const main = place.main ?? place.root;
  return main === null ? null : roots.includes(trustKey(main));
}

/** Emplacement de `.claude.json` pour un dossier de configuration `claudeDir` (~/.claude) : dedans s'il y est, sinon à
 *  côté. */
export function claudeJsonPath(claudeDir: string, exists: (f: string) => boolean): string {
  const inDir = join(claudeDir, '.claude.json');
  return exists(inDir) ? inDir : join(dirname(claudeDir), '.claude.json');
}

/** Refus d'un lancement dans un dossier non approuvé : ce qui se passerait, et quoi faire. */
export const UNTRUSTED_REFUSED = (dir: string): [string, string] => [
  `dossier non approuvé dans Claude Code : ${dir} — la session resterait bloquée, sans rien dire, sur la question « Do you trust the files in this folder? ». Lancez une fois \`claude\` dans ce dossier et acceptez l'approbation, ou déclarez un dossier approuvé.`,
  `folder not trusted in Claude Code: ${dir} — the session would silently wait on the "Do you trust the files in this folder?" question. Run \`claude\` once in this folder and accept, or declare a trusted folder.`,
];

/** Contenu de `.claude.json`, relu seulement quand sa date ou sa taille bouge ; un seul exemplaire pour tous ses lecteurs
 *  (approbations ici, serveurs MCP dans mcp.ts) : le fichier pèse souvent plusieurs Mo et change sans cesse. Une lecture
 *  qui tombe pendant l'écriture (JSON incomplet) garde le dernier contenu lu ; undefined : jamais lu. */
export class ClaudeJson {
  #stamp = ''; #raw: unknown = undefined; #checked = -Infinity;
  /** Chemin du fichier, réévalué à chaque lecture (il peut apparaître ou changer de place). */
  readonly file: () => string;
  constructor(file: () => string) { this.file = file; }
  /** `maxAgeMs` : un contenu vérifié il y a moins longtemps suffit (la boucle des serveurs MCP : Claude Code réécrit ce
   *  fichier sans cesse, le relire à chaque tour coûterait une analyse de plusieurs centaines de Ko). 0 : toujours à jour
   *  (vérification avant un lancement). */
  read(maxAgeMs = 0): unknown {
    const now = Date.now();
    if (this.#raw !== undefined && now - this.#checked < maxAgeMs) return this.#raw;
    this.#checked = now;
    const f = this.file(), s = fileStamp(f);
    if (!s) return this.#raw;
    const stamp = `${f}:${s.mtimeMs}:${s.size}`;
    if (stamp !== this.#stamp) { const raw = readJson(f); if (raw !== undefined) { this.#raw = raw; this.#stamp = stamp; } }
    return this.#raw;
  }
}

/** Durée de vie d'un emplacement git lu : un worktree créé ou retiré se voit au plus tard après ce délai. */
const PLACE_TTL_MS = 30_000;

/** Lecture tenue à jour (chemin + date + taille du fichier). Claude Code réécrit souvent ce fichier : une lecture qui
 *  tombe pendant l'écriture (JSON incomplet) garde le dernier état lu. `null` : jamais lu — statut INCONNU, que
 *  l'appelant ne doit pas traiter comme « non approuvé » (on ne bloque pas un lancement sur notre propre incapacité à
 *  lire). */
export class TrustReader {
  #raw: unknown = undefined; #roots: string[] | null = null;
  /** Emplacements git déjà lus : la vue des worktrees interroge des centaines de dossiers à chaque requête. */
  #places = new Map<string, { at: number; place: GitPlace }>();
  readonly src: ClaudeJson;
  readonly place: (path: string) => GitPlace;
  /** `src` : le contenu de `.claude.json` tenu à jour (partagé avec mcp.ts), ou le chemin du fichier. `place` : la
   *  lecture de l'emplacement git (le disque, sauf dans les tests). */
  constructor(src: ClaudeJson | (() => string), place: (path: string) => GitPlace = gitPlace) {
    this.src = typeof src === 'function' ? new ClaudeJson(src) : src; this.place = place;
  }
  roots(): string[] | null {
    const raw = this.src.read();
    if (raw !== this.#raw) { this.#raw = raw; this.#roots = raw === undefined ? null : trustedRoots(raw); }
    return this.#roots;
  }
  #placeOf(path: string): GitPlace {
    const k = trustKey(path), now = Date.now(), hit = this.#places.get(k);
    if (hit && now - hit.at < PLACE_TTL_MS) return hit.place;
    if (this.#places.size > 4000) this.#places.clear();
    let place: GitPlace;
    // Lecture en échec : on s'arrête au dossier lui-même (aucun héritage), au lieu de remonter sans borne.
    try { place = this.place(path); } catch { place = { root: path, main: null }; }
    this.#places.set(k, { at: now, place });
    return place;
  }
  /** true / false ; null si le fichier n'a jamais pu être lu. */
  trusted(path: string): boolean | null {
    const r = this.roots();
    if (r === null) return null;
    if (r.includes(trustKey(path))) return true;
    return isTrusted(path, r, this.#placeOf(path));
  }
  /** Une branche neuve créée depuis ce dossier (worktree neuf de son dépôt) serait-elle approuvée ? null : inconnu
   *  (fichier jamais lu, ou dossier hors de tout dépôt git). */
  newWorktreeTrusted(path: string): boolean | null {
    const r = this.roots();
    return r === null ? null : isNewWorktreeTrusted(r, this.#placeOf(path));
  }
}
