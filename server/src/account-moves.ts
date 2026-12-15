// PASSAGES ENTRE COMPTES — les autorisations « ne plus demander » de Claude Code, posées d'un coup pour les comptes de
// l'utilisateur.
//
// Quand une session reprend sous un autre compte que celui où elle a commencé, Claude Code demande confirmation
// (account-copy.ts) : l'historique de la conversation, fichiers lus compris, passe dans l'autre compte. Son option
// « Continue, and don't ask again for … » retient la réponse pour UN sens entre DEUX comptes, dans `.claude.json` :
//     "approvedAccountMoves": { "login:<compte>:<organisation>>login:<compte>:<organisation>": true }
// Avec trois comptes, il faudrait six bascules pour les retenir tous. Ici l'utilisateur coche ses comptes dans la page,
// et le serveur écrit les deux sens de chaque paire ; décocher les retire.
//
// C'est une réponse donnée d'avance à une question de confidentialité : rien ne s'écrit sans ce geste, jamais au
// démarrage ni à une bascule, et seulement entre des comptes que le serveur a lui-même proposés.
//
// LES COMPTES PROPOSÉS : ceux que Claude Code connaît (`knownAccounts`, `oauthAccount`), ceux que ce serveur a vus
// connectés, ceux que les autres postes de l'utilisateur (`peers`) ont vus, et ceux déjà autorisés. Il faut l'identifiant
// du compte ET celui de son organisation : un compte jamais connecté nulle part ne peut pas être proposé.
//
// L'ÉCRITURE : toutes les sessions ouvertes réécrivent ce fichier. On prend donc le verrou de Claude Code (le dossier
// `<fichier>.lock`), on relit, on ne touche qu'à cette clé, et on remplace le fichier d'un coup ; la version d'avant est
// gardée à côté. Un verrou qui reste n'est jamais retiré de force. Le format n'est pas documenté : des clés d'une autre
// forme (une version de Claude Code qui en aurait changé) et rien n'est écrit.
import { chmodSync, mkdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { T } from './i18n.ts';
import { sleep, stripBom } from './util.ts';

/** Un compte et l'organisation sous laquelle il se connecte. `on` : le poste qui l'a fait connaître ('' : celui-ci). */
export interface MoveAccount { uuid: string; org: string; email: string; on: string }
export interface MovesView {
  accounts: (Omit<MoveAccount, 'uuid' | 'org'> & { id: string; active: boolean; approved: boolean })[];
  /** Sens autorisés et sens possibles entre les comptes proposés. */
  done: number; total: number;
  error: string | null;
}

export const LOCK_WAIT_MS = 4000;
const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const KEY = /^login:([0-9a-f-]{36}):([0-9a-f-]{36})>login:([0-9a-f-]{36}):([0-9a-f-]{36})$/i;
const MAX = 12;

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
export const accountId = (a: { uuid: string; org: string }): string => `${a.uuid}:${a.org}`.toLowerCase();
export const moveKey = (from: string, to: string): string => `login:${from}>login:${to}`;

/** Comptes annoncés par un autre poste (ou relus d'un état) : seuls les bien formés. PURE. */
export function readMoveAccounts(v: unknown, on = ''): MoveAccount[] {
  return (Array.isArray(v) ? v : []).map(obj).filter((a) => !!a && ID.test(str(a.uuid)) && ID.test(str(a.org)))
    .slice(0, MAX).map((a) => ({ uuid: str(a!.uuid), org: str(a!.org), email: str(a!.email).slice(0, 120), on }));
}

/** Les autorisations du fichier ; null : une forme qu'on ne sait pas lire, donc qu'on ne modifie pas. PURE. */
export function readMoves(config: unknown): Set<string> | null {
  const c = obj(config); if (!c) return null;
  if (c.approvedAccountMoves === undefined) return new Set();
  const m = obj(c.approvedAccountMoves); if (!m) return null;
  const keys = Object.keys(m);
  if (keys.length && !keys.some((k) => KEY.test(k))) return null;
  return new Set(keys.filter((k) => m[k] === true && KEY.test(k)).map((k) => k.toLowerCase()));
}

/** Les comptes proposés, dédoublonnés : ceux du fichier de Claude Code d'abord, puis `others` (ce serveur, les autres
 *  postes), puis ceux qu'une autorisation cite. `emails` : adresse par compte, pour ceux qui n'en ont pas. PURE. */
export function moveAccounts(config: unknown, others: readonly MoveAccount[], emails: ReadonlyMap<string, string> = new Map()): MoveAccount[] {
  const c = obj(config), found: MoveAccount[] = [];
  const oa = obj(c?.oauthAccount);
  if (oa) found.push({ uuid: str(oa.accountUuid), org: str(oa.organizationUuid), email: str(oa.emailAddress), on: '' });
  for (const [uuid, k] of Object.entries(obj(c?.knownAccounts) ?? {}))
    for (const org of Object.keys(obj(obj(k)?.organizations) ?? {})) found.push({ uuid, org, email: str(obj(k)?.emailAddress), on: '' });
  found.push(...others);
  for (const k of readMoves(config) ?? []) { const m = KEY.exec(k)!; found.push({ uuid: m[1]!, org: m[2]!, email: '', on: '' }, { uuid: m[3]!, org: m[4]!, email: '', on: '' }); }
  const out = new Map<string, MoveAccount>();
  for (const a of found) {
    if (!ID.test(a.uuid) || !ID.test(a.org)) continue;
    const id = accountId(a), p = out.get(id);
    if (!p) out.set(id, { ...a }); else if (!p.email) p.email = a.email;
  }
  for (const a of out.values()) a.email ||= emails.get(a.uuid.toLowerCase()) ?? '';
  return [...out.values()].slice(0, MAX);
}

/** Ce que montre la page. `approved` : le compte est dans au moins une paire autorisée avec un autre compte proposé. PURE. */
export function movesView(config: unknown, accounts: readonly MoveAccount[]): MovesView {
  const moves = readMoves(config), ids = accounts.map(accountId), oa = obj(obj(config)?.oauthAccount);
  const active = oa ? accountId({ uuid: str(oa.accountUuid), org: str(oa.organizationUuid) }) : '';
  const has = (a: string, b: string): boolean => !!moves?.has(moveKey(a, b));
  let done = 0;
  for (const a of ids) for (const b of ids) if (a !== b && has(a, b)) done++;
  return { accounts: accounts.map((a, i) => ({ id: ids[i]!, email: a.email, on: a.on, active: ids[i] === active, approved: ids.some((b) => b !== ids[i] && (has(ids[i]!, b) || has(b, ids[i]!))) })),
    done, total: ids.length * (ids.length - 1),
    error: moves ? null : T('configuration de Claude Code illisible, ou d’une forme inconnue : rien ne sera modifié', 'Claude Code’s configuration cannot be read, or has an unknown shape: nothing will be changed') };
}

/** Les autorisations voulues : les deux sens entre les comptes `chosen`, aucune entre un compte `offered` non choisi et
 *  un autre compte proposé. Ce qui ne concerne pas deux comptes proposés est gardé tel quel. PURE. */
export function nextMoves(current: Record<string, unknown>, offered: readonly string[], chosen: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {}, off = new Set(offered), on = new Set(chosen);
  for (const [k, v] of Object.entries(current)) {
    const m = KEY.exec(k), a = m ? `${m[1]}:${m[2]}`.toLowerCase() : '', b = m ? `${m[3]}:${m[4]}`.toLowerCase() : '';
    if (m && off.has(a) && off.has(b) && !(on.has(a) && on.has(b))) continue;
    out[k] = v;
  }
  for (const a of chosen) for (const b of chosen) if (a !== b) out[moveKey(a, b)] = true;
  return out;
}

export const readClaudeConfig = (file: string): unknown => { try { return JSON.parse(stripBom(readFileSync(file, 'utf8'))); } catch { return null; } };

/** Écrit le choix dans la configuration de Claude Code ; rend l'erreur à montrer, ou null. `chosen` : identifiants
 *  parmi `offered`, aucun (tout retirer) ou au moins deux. */
export async function saveMoves(path: string, offered: readonly string[], chosen: unknown, waitMs = LOCK_WAIT_MS): Promise<string | null> {
  const ids = Array.isArray(chosen) ? [...new Set(chosen.map((x) => str(x).toLowerCase()))] : null;
  if (!ids || ids.some((x) => !offered.includes(x))) return T('compte inconnu : rouvre la fenêtre', 'unknown account: reopen the window');
  if (ids.length === 1) return T('il faut au moins deux comptes', 'at least two accounts are needed');
  let file = path;
  try { file = realpathSync(path); } catch { return T('configuration de Claude Code introuvable', 'Claude Code’s configuration not found'); }
  const lock = path + '.lock', until = Date.now() + waitMs;
  for (;;) {
    try { mkdirSync(lock); break; } catch (e) {
      const c = (e as NodeJS.ErrnoException).code;
      if (c !== 'EEXIST' && c !== 'EPERM' && c !== 'EBUSY') return (e as Error).message;
      if (Date.now() >= until) return T('une session écrit dans la configuration de Claude Code : réessaie dans un instant', 'a session is writing Claude Code’s configuration: try again in a moment');
      await sleep(50);
    }
  }
  const tmp = `${file}.sessions-desk.tmp`;
  try {
    const text = readFileSync(file, 'utf8'), config = obj(JSON.parse(stripBom(text)));
    if (!config || !readMoves(config)) return movesView(null, []).error;
    const before = obj(config.approvedAccountMoves) ?? {}, after = nextMoves(before, offered, ids);
    if (JSON.stringify(before) === JSON.stringify(after)) return null;
    config.approvedAccountMoves = after;
    const mode = statSync(file).mode & 0o777, bak = `${path}.bak-sessions-desk`;
    writeFileSync(bak, text, { encoding: 'utf8', mode }); chmodSync(bak, mode);
    writeFileSync(tmp, JSON.stringify(config, null, 2), { encoding: 'utf8', mode });
    for (let i = 0; ; i++) {   // sous Windows, un lecteur du fichier retarde le remplacement
      try { renameSync(tmp, file); break; } catch (e) { if (i >= 10) throw e; await sleep(50); }
    }
    return null;
  } catch (e) {
    rmSync(tmp, { force: true });
    return T(`écriture impossible : ${(e as Error).message}`, `could not write: ${(e as Error).message}`);
  } finally { try { rmdirSync(lock); } catch { /* déjà retiré */ } }
}
