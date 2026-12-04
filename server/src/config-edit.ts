// ÉDITION DE config.json DEPUIS LA PAGE — depuis le poste, ou à distance par le propriétaire du poste (http.ts : mêmes
// conditions qu'une action ; un autre membre du tailnet n'y a pas accès). Les clés protégées restent hors d'atteinte,
// d'où que vienne la demande ; seuls les dossiers de « Nouvelle session » ont leur geste à part (editFolders, plus bas).
//
// Le texte est enregistré tel que tapé (mise en forme et ordre gardés), après trois contrôles : JSON lisible, conforme
// au schéma (config.schema.json), et AUCUNE clé protégée modifiée. Une clé protégée fait exécuter un programme ou
// élargit qui peut agir sur le poste (options de claude, scripts du lanceur et des automates, commande de recopie,
// dossier et domaines des demandes entrantes, identité Microsoft, autres postes de confiance, collègues admis à déposer un transfert) : la changer depuis la
// page reviendrait à lancer n'importe quoi depuis un onglet. Elle se change dans le fichier, à la main.
//
// Avant d'écrire : le fichier n'a pas changé depuis son ouverture dans la page (sinon 409, on ne l'écrase pas), et sa
// version courante part en sauvegarde (config.json.bak-page-<date>, les KEEP_BACKUPS plus récentes gardées).
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { T } from './i18n.ts';
import { expandPath, type PathEnv } from './modules.ts';
import { describe, validate } from './schema.ts';

/** Chemins protégés : leur valeur (présente, absente ou changée) doit rester celle du fichier sur disque. */
export const PROTECTED = [
  'claudeArgs', 'tailscaleExe', 'editor', 'peers', 'newSession.folders', 'autoLaunch', 'autoReopen',
  'modules.launcher', 'modules.tickets.lookup', 'modules.automations', 'modules.quota.file', 'modules.deployments', 'modules.gestures', 'modules.workflows', 'modules.team', 'modules.environments', 'modules.aidlc.command', 'modules.flags', 'modules.tracking', 'modules.events', 'modules.push', 'modules.connections',
  'modules.teams.export', 'modules.teams.ticketWatch','modules.teams.inbound.cwd', 'modules.teams.inbound.domains', 'modules.teams.inbound.replyTo', 'modules.teams.inbound.replyExcept', 'modules.teams.inbound.replyMin', 'modules.teams.outbound', 'modules.teams.inbound.replyDelayMs',
  'modules.teams.tenant', 'modules.teams.clientId', 'modules.teams.scope', 'modules.teams.mailScope',
  'modules.teams.readScope', 'modules.teams.sendScope', 'modules.teams.roomScope', 'modules.teams.serverUrl',
  // Écrire dans un canal, c'est écrire en public : ce réglage ne se change pas depuis la page.
  'modules.teams.channels.reply',
  // Un canal qui ouvre des sessions lance un programme, dans un dossier donné.
  'modules.teams.channels.open', 'modules.teams.channels.openMax',
] as const;
export const KEEP_BACKUPS = 5;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
function at(v: unknown, path: string): unknown {
  let cur = v;
  for (const k of path.split('.')) { if (!isObj(cur) || !Object.hasOwn(cur, k)) return undefined; cur = cur[k]; }
  return cur;
}
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
export const textHash = (t: string): string => createHash('sha1').update(t).digest('hex');
const parse = (t: string): unknown => JSON.parse(t.charCodeAt(0) === 0xfeff ? t.slice(1) : t);

/** Clés protégées dont la valeur diffère. Fichier actuel illisible ou absent : comparé à « rien ». */
export function protectedChanges(before: unknown, after: unknown): string[] {
  return PROTECTED.filter((p) => !same(at(before, p), at(after, p)));
}

/** Réglages modifiés, au niveau le plus fin qui reste un objet (une liste se compare en entier). */
export function changedPaths(before: unknown, after: unknown, path = ''): string[] {
  if (isObj(before) && isObj(after)) {
    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
    return keys.flatMap((k) => changedPaths(before[k], after[k], path ? `${path}.${k}` : k));
  }
  return same(before, after) ? [] : [path || '(tout)'];
}

export interface Check {
  /** Enregistrable : JSON lisible, conforme au schéma, aucune clé protégée touchée. */
  ok: boolean;
  /** JSON illisible : le message de l'analyseur. */
  error: string | null;
  problems: string[];
  protectedChanged: string[];
  changed: string[];
}
export function checkConfig(currentText: string | null, proposedText: string): Check {
  let after: unknown;
  try { after = parse(proposedText); } catch (e) { return { ok: false, error: (e as Error).message, problems: [], protectedChanged: [], changed: [] }; }
  if (!isObj(after)) return { ok: false, error: 'un objet { … } est attendu', problems: [], protectedChanged: [], changed: [] };
  let before: unknown = {};
  if (currentText !== null) { try { before = parse(currentText); } catch { before = {}; } }
  const problems = describe(validate(after)), protectedChanged = protectedChanges(before, after);
  return { ok: !problems.length && !protectedChanged.length, error: null, problems, protectedChanged, changed: changedPaths(before, after) };
}

const read = (file: string): string | null => { try { return readFileSync(file, 'utf8'); } catch { return null; } };
/** Ce que la page ouvre : le texte et son empreinte (rendue à l'enregistrement : le fichier n'a pas bougé entre-temps). */
export function openConfig(file: string): { text: string; base: string; exists: boolean } {
  const t = read(file);
  return { text: t ?? '{\n}\n', base: textHash(t ?? ''), exists: t !== null };
}

export type Save = Check & { saved: boolean; conflict: boolean; backup: string | null };
/** Contrôle puis enregistre. `base` : empreinte du texte ouvert par la page. `now` : pour le nom de la sauvegarde. */
export function saveConfig(file: string, base: string, proposedText: string, now = new Date()): Save {
  const current = read(file);
  if (textHash(current ?? '') !== base) return { ...checkConfig(current, proposedText), ok: false, saved: false, conflict: true, backup: null };
  const c = checkConfig(current, proposedText);
  if (!c.ok) return { ...c, saved: false, conflict: false, backup: null };
  return { ...c, saved: true, conflict: false, backup: writeConfig(file, current, proposedText, now) };
}

/** Écrit le fichier (fichier temporaire puis renommage : jamais à moitié écrit), après avoir gardé sa version actuelle
 *  en sauvegarde. Rend le nom de la sauvegarde, ou null si le fichier n'existait pas. */
export function writeConfig(file: string, current: string | null, text: string, now: Date): string | null {
  let backup: string | null = null;
  if (current !== null) {
    const stamp = now.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
    backup = `${file}.bak-page-${stamp}`;
    writeFileSync(backup, current);
    pruneBackups(file);
  }
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, text.endsWith('\n') ? text : text + '\n');
  renameSync(tmp, file);
  return backup;
}

/** Garde les KEEP_BACKUPS sauvegardes de la page les plus récentes (le nom porte la date : l'ordre alphabétique suffit). */
function pruneBackups(file: string): void {
  const dir = dirname(file), prefix = `${basename(file)}.bak-page-`;
  let names: string[] = [];
  try { names = readdirSync(dir).filter((n) => n.startsWith(prefix)).sort(); } catch { return; }
  for (const n of names.slice(0, Math.max(0, names.length - KEEP_BACKUPS))) { try { rmSync(join(dir, n)); } catch { /* verrouillée : la suivante */ } }
}

// ───── Dossiers du formulaire « Nouvelle session » (newSession.folders) ─────
// Clé protégée pour l'éditeur de texte (elle dit où une session peut être lancée), modifiable par un geste à part, un
// dossier à la fois : ajouté, il doit exister sur le poste (chemin absolu, ni « ; » ni « " ») ; retiré, sans condition.
// Seule la liste est réécrite : le reste du fichier garde sa mise en forme.

const skipWs = (t: string, i: number): number => { while (i < t.length && /\s/.test(t[i]!)) i++; return i; };
function skipString(t: string, i: number): number {
  for (i++; i < t.length; i++) { if (t[i] === '\\') i++; else if (t[i] === '"') return i + 1; }
  return -1;
}
function skipValue(t: string, i: number): number {
  i = skipWs(t, i); const c = t[i];
  if (c === '"') return skipString(t, i);
  if (c === '{' || c === '[') {
    let depth = 0;
    while (i < t.length) {
      const ch = t[i]!;
      if (ch === '"') { i = skipString(t, i); if (i < 0) return -1; continue; }
      if (ch === '{' || ch === '[') depth++;
      else if ((ch === '}' || ch === ']') && --depth === 0) return i + 1;
      i++;
    }
    return -1;
  }
  const m = /^[^,\]}\s]+/.exec(t.slice(i)); return m ? i + m[0].length : -1;
}
/** Valeur de la clé `key` de l'objet qui commence en `start` (t[start] === '{') : [début, fin), ou null. */
function keySpan(t: string, start: number, key: string): [number, number] | null {
  let i = skipWs(t, start + 1), found: [number, number] | null = null;
  while (i < t.length && t[i] !== '}') {
    if (t[i] !== '"') return null;
    const ke = skipString(t, i); if (ke < 0) return null;
    let k: unknown; try { k = JSON.parse(t.slice(i, ke)); } catch { return null; }
    i = skipWs(t, ke); if (t[i] !== ':') return null;
    const vs = skipWs(t, i + 1), ve = skipValue(t, vs); if (ve < 0) return null;
    if (k === key) found = [vs, ve];   // clé en double : la dernière, comme JSON.parse
    i = skipWs(t, ve); if (t[i] === ',') i = skipWs(t, i + 1);
  }
  return found;
}
/** Emplacement [début, fin) de la valeur au chemin `keys` d'un texte JSON (PUR) ; null : absente ou texte illisible. */
export function jsonValueSpan(text: string, keys: string[]): [number, number] | null {
  const s = skipWs(text, text.charCodeAt(0) === 0xfeff ? 1 : 0), e = skipValue(text, s);
  if (e < 0) return null;
  let span: [number, number] = [s, e];
  for (const k of keys) { if (text[span[0]] !== '{') return null; const f = keySpan(text, span[0], k); if (!f) return null; span = f; }
  return span;
}
const indentAt = (t: string, i: number): string => /^[ \t]*/.exec(t.slice(t.lastIndexOf('\n', i - 1) + 1))![0];
const listText = (L: string[], ind: string): string => (L.length ? '[\n' + L.map((f) => `${ind}  ${JSON.stringify(f)}`).join(',\n') + `\n${ind}]` : '[]');
/** Insère `"key": valeur` en tête de l'objet qui commence en `start`, un cran plus loin que l'objet. */
function insertKey(t: string, start: number, key: string, value: (ind: string) => string): string {
  const outer = indentAt(t, start), ind = outer + '  ', next = skipWs(t, start + 1), empty = t[next] === '}';
  const add = `\n${ind}${JSON.stringify(key)}: ${value(ind)}` + (empty ? `\n${outer}` : ',');
  return t.slice(0, start + 1) + add + t.slice(empty ? next : start + 1);
}
/** Le texte avec `newSession.folders` remplacé par `folders` (PUR) ; le reste du texte est gardé tel quel. */
export function withFolders(text: string, folders: string[]): string {
  const list = jsonValueSpan(text, ['newSession', 'folders']);
  if (list) return text.slice(0, list[0]) + listText(folders, indentAt(text, list[0])) + text.slice(list[1]);
  const ns = jsonValueSpan(text, ['newSession']);
  if (ns && text[ns[0]] === '{') return insertKey(text, ns[0], 'folders', (ind) => listText(folders, ind));
  const root = jsonValueSpan(text, []);
  if (!root || text[root[0]] !== '{') throw new Error(T('un objet { … } est attendu', 'an object { … } is expected'));
  return insertKey(text, root[0], 'newSession', (ind) => `{\n${ind}  "folders": ${listText(folders, ind + '  ')}\n${ind}}`);
}

export interface FolderEntry {
  /** L'entrée telle qu'écrite dans le fichier. */
  entry: string;
  /** Le chemin qu'elle désigne sur le poste (`~`, %USERPROFILE%… développés). */
  path: string;
  /** Le dossier n'existe pas (ou plus) sur le poste. */
  missing: boolean;
}
const isDir = (p: string): boolean => { try { return statSync(p).isDirectory(); } catch { return false; } };
const folderPath = (s: string, env: PathEnv): string => { const p = expandPath(s.trim(), env); return p.length > 3 ? p.replace(/[\\/]+$/, '') : p; };
function rawFolders(v: unknown): string[] {
  const ns = isObj(v) ? v.newSession : undefined, f = isObj(ns) ? ns.folders : undefined;
  return Array.isArray(f) ? f.filter((x): x is string => typeof x === 'string') : [];
}
/** Les dossiers déclarés du fichier, avec leur chemin et s'ils existent. Texte illisible : aucun. */
export function folderEntries(text: string | null, env: PathEnv): FolderEntry[] {
  let v: unknown = null; try { v = text === null ? null : parse(text); } catch { return []; }
  return rawFolders(v).map((entry) => { const path = folderPath(entry, env); return { entry, path, missing: !isDir(path) }; });
}

export type FolderEdit = { saved: boolean; error: string | null; backup: string | null; folders: FolderEntry[] };
export const MAX_FOLDERS = 50;
/** Ajoute (`add`) ou retire (`remove`) un dossier de `newSession.folders`, puis enregistre, avec sauvegarde comme
 *  l'éditeur. Le reste du fichier n'est pas touché ; le résultat doit rester conforme au schéma. */
export function editFolders(file: string, op: 'add' | 'remove', value: string, env: PathEnv, now = new Date()): FolderEdit {
  const current = read(file), text = current ?? '{\n}\n';
  const fail = (error: string): FolderEdit => ({ saved: false, error, backup: null, folders: folderEntries(current, env) });
  let v: unknown; try { v = parse(text); } catch (e) { return fail(T('config.json illisible : ', 'config.json unreadable: ') + (e as Error).message); }
  if (!isObj(v)) return fail(T('config.json : un objet { … } est attendu', 'config.json: an object { … } is expected'));
  const list = rawFolders(v), key = (s: string): string => folderPath(s, env).toLowerCase();
  const typed = typeof value === 'string' ? value.trim() : '';
  if (!typed) return fail(T('chemin vide', 'empty path'));
  let next: string[];
  if (op === 'add') {
    const p = folderPath(typed, env);
    if (!isAbsolute(p)) return fail(T('chemin absolu attendu (C:\\…, ~\\…)', 'absolute path expected (C:\\…, ~\\…)'));
    if (/[;"\r\n]/.test(p)) return fail(T('un chemin ne peut contenir ni « ; » ni « " »', 'a path cannot contain ";" or \'"\''));
    if (!isDir(p)) return fail(T(`dossier introuvable sur le poste : ${p}`, `folder not found on this machine: ${p}`));
    if (list.some((e) => key(e) === p.toLowerCase())) return fail(T('ce dossier est déjà dans la liste', 'this folder is already in the list'));
    if (list.length >= MAX_FOLDERS) return fail(T(`${MAX_FOLDERS} dossiers au plus`, `${MAX_FOLDERS} folders at most`));
    next = [...list, p];
  } else {
    const i = list.indexOf(typed), j = i >= 0 ? i : list.findIndex((e) => key(e) === key(typed));
    if (j < 0) return fail(T('ce dossier n’est pas dans la liste', 'this folder is not in the list'));
    next = list.filter((_, k) => k !== j);
  }
  let out: string; try { out = withFolders(text, next); } catch (e) { return fail((e as Error).message); }
  const c = checkConfig(current, out), other = c.protectedChanged.filter((k) => k !== 'newSession.folders');
  if (c.error || c.problems.length || other.length) return fail(c.error ?? [...c.problems, ...other].join(' ; '));
  return { saved: true, error: null, backup: writeConfig(file, current, out, now), folders: folderEntries(out, env) };
}
