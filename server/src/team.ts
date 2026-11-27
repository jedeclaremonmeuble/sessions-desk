// ÉQUIPE (module `team` de config.json) — transférer un sujet à un collègue qui fait tourner ce serveur sur son poste.
//
// Chaque poste reste à son propriétaire : un collègue ne lit ni ne pilote rien ici. Ce module ouvre UNE porte, étroite :
// un membre déclaré peut DÉPOSER un transfert dans la boîte de réception de ce poste. Rien n'est exécuté à la
// réception ; c'est le propriétaire, sur son poste, qui lit le transfert puis l'accepte (une session neuve s'ouvre
// dans le dossier qu'il choisit) ou l'écarte.
//
//   "modules": { "team": { "members": [ { "name": "Alex", "login": "alex@example.com", "machine": "alex-pc" } ], "receive": true } }
//
// - `login`   : identité Tailscale du collègue — c'est elle que `tailscale serve` atteste à la réception ;
// - `machine` : nom de son poste sur le tailnet — là où part un transfert ;
// - `receive` : false, ce poste envoie mais ne reçoit pas (défaut : true).
//
// ENVOI (Transfers), sur le modèle de la passation de contexte (handoff.ts) :
//   1. « writing » : la session (au repos) reçoit la commande du skill « handoff », avec le fichier où écrire sa note ;
//   2. « sending » : la note est là ⇒ le paquet (note, titre, dépôt, branche, commit, tags, mot de l'expéditeur) part,
//                    de serveur à serveur, vers le poste du collègue. Hors de la boucle : un poste lent ne retarde rien ;
//   3. « sent » / « failed » : gardé 7 jours. La session d'origine n'est ni fermée ni modifiée.
//
// LA CONVERSATION COMPLÈTE part en plus si l'expéditeur le demande : son transcript, compressé, par une seconde
// requête (`/api/team/history`, mêmes conditions d'accès, plafonnée, écrite en flux sur disque). À l'acceptation, il est
// posé parmi les conversations du poste (`~/.claude/projects/<dossier>/<id>.jsonl`, jamais par-dessus une existante) :
// lisible depuis « Fermées », et reprenable en entier (`claude --resume <id> --fork-session`) au lieu de repartir de la
// note. Reprendre sous un autre compte le transcript d'un collègue repose sur un comportement non documenté de Claude
// Code : la reprise sur la note reste le geste par défaut.
//
// Le code, lui, voyage par git — une branche pas poussée ou des fichiers pas commités sont refusés à l'envoi, sauf à insister.
import { execFile } from 'node:child_process';
import { constants, copyFileSync, createReadStream, createWriteStream, mkdirSync, openSync, readdirSync, readFileSync, readSync, closeSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip, createGzip } from 'node:zlib';
import { handoffSkill, MIN_NOTE_BYTES, noSkill, sessionName, WRITE_MS } from './handoff.ts';
import { T } from './i18n.ts';
import { PEER_HEADER, PEER_NAME, peerOrigin } from './peers.ts';
import type { Session } from './state.ts';
import { fileSize, GUID, ieq, nowMs, psString, readJson, setContentAtomic } from './util.ts';

export interface Member { name: string; login: string; machine: string }
export interface TeamModule { members: Member[]; receive: boolean }
export const MAX_MEMBERS = 30;
/** Note : 600 Ko au plus (le corps d'une requête est plafonné à 1 Mo, http.ts). */
export const MAX_NOTE_BYTES = 600_000;
/** Transferts reçus pas encore traités : au-delà, un nouveau dépôt est refusé. */
export const MAX_PENDING = 50;
export const KEEP_MS = 7 * 24 * 3600_000, INBOX_KEEP_MS = 30 * 24 * 3600_000;
const SEND_TIMEOUT_MS = 30_000, HISTORY_TIMEOUT_MS = 5 * 60_000;
/** Conversation jointe : 64 Mo compressée au plus à l'envoi comme à la réception, 512 Mo une fois décompressée. */
export const MAX_HISTORY_GZ = 64 * 1024 * 1024, MAX_HISTORY_RAW = 512 * 1024 * 1024;

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null);
const line = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max) : '');
const LOGIN = /^[^\s@"<>]{1,64}@[a-z0-9]([a-z0-9.-]{0,180}[a-z0-9])?$/;

/** `modules.team` : un membre n'est gardé que complet (nom, identité, poste), sans doublon d'identité ni de nom ;
 *  aucun membre valide ⇒ module éteint. Pure. */
export function parseTeam(v: unknown): TeamModule | null {
  const t = obj(v); if (!t || !Array.isArray(t.members)) return null;
  const members: Member[] = [];
  for (const x of t.members.slice(0, MAX_MEMBERS)) {
    const m = obj(x); if (!m) continue;
    const name = line(m.name, 40), login = line(m.login, 250).toLowerCase(), machine = line(m.machine, 63).toLowerCase();
    if (!name || !LOGIN.test(login) || !PEER_NAME.test(machine)) continue;
    if (members.some((o) => o.login === login || ieq(o.name, name))) continue;
    members.push({ name, login, machine });
  }
  return members.length ? { members, receive: t.receive !== false } : null;
}

/** Ce que la page reçoit du réglage : les noms et les postes, jamais les identités. */
export const membersView = (t: TeamModule): { name: string; machine: string }[] => t.members.map(({ name, machine }) => ({ name, machine }));

// ───────────── le paquet ─────────────
export interface Offer {
  v: 1; id: string; title: string; note: string;
  /** Mot de l'expéditeur pour son collègue. */
  message: string;
  /** Session d'origine, sur le poste de l'expéditeur. */
  sessionId: string;
  /** Dépôt (adresse de `origin`, sans identifiants), branche et commit où en est le travail ; '' : inconnus. */
  repo: string; branch: string; commit: string;
  /** Commits pas poussés et fichiers pas commités au moment de l'envoi (0 sauf envoi forcé). */
  ahead: number; dirty: number;
  tags: { axis: string; v: string }[];
  /** L'expéditeur joint la conversation complète : elle suit, par `/api/team/history`. */
  history: boolean;
  sentAt: number;
}

/** Adresse d'un dépôt sans ses identifiants (`https://jeton@hôte/…`) ni caractère de contrôle. Pure. */
export function cleanRepo(url: string): string {
  return line(url, 300).replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@\s]*@/i, '$1');
}

/** Un paquet reçu n'est gardé que bien formé ; tout champ est borné, rien d'inattendu n'est recopié. Pure. */
export function parseOffer(raw: unknown): Offer | string {
  const o = obj(raw); if (!o || o.v !== 1) return T('paquet illisible ou de version inconnue', 'unreadable package or unknown version');
  const id = typeof o.id === 'string' ? o.id.toLowerCase() : '', sessionId = typeof o.sessionId === 'string' ? o.sessionId.toLowerCase() : '';
  if (!GUID.test(id) || !GUID.test(sessionId)) return T('identifiant invalide', 'invalid id');
  const note = typeof o.note === 'string' ? o.note : '', bytes = Buffer.byteLength(note);
  if (bytes < MIN_NOTE_BYTES) return T('note absente ou trop courte', 'note missing or too short');
  if (bytes > MAX_NOTE_BYTES) return T('note trop grosse', 'note too large');
  const commit = typeof o.commit === 'string' && /^[0-9a-f]{7,64}$/.test(o.commit) ? o.commit : '';
  const count = (x: unknown): number => (typeof x === 'number' && Number.isInteger(x) && x > 0 && x < 100_000 ? x : 0);
  const tags = (Array.isArray(o.tags) ? o.tags : []).map(obj)
    .map((t) => ({ axis: line(t?.axis, 20), v: line(t?.v, 60) })).filter((t) => t.axis && t.v).slice(0, 8);
  return { v: 1, id, title: line(o.title, 200), note, message: typeof o.message === 'string' ? o.message.trim().slice(0, 2000) : '', sessionId,
    repo: cleanRepo(psString(o.repo)), branch: line(o.branch, 200), commit, ahead: count(o.ahead), dirty: count(o.dirty), tags, history: o.history === true,
    sentAt: typeof o.sentAt === 'number' && Number.isFinite(o.sentAt) ? o.sentAt : 0 };
}

// ───────────── qui peut déposer ─────────────
export interface OfferCaller { remote: boolean; login: string | undefined; method: string; origin: string | undefined; peer: boolean; writable: boolean }
/** Le dépôt d'un transfert est la SEULE route ouverte à un autre que le propriétaire. Elle exige : le module allumé,
 *  un appel de serveur à serveur (jamais une page : pas d'Origin, l'en-tête des appels entre postes), venu du tailnet
 *  (c'est `tailscale serve` qui atteste l'identité), d'un membre déclaré, sur un serveur qui écrit (pas l'instance
 *  en lecture seule) et dont le poste accepte de recevoir. Pure. */
export function offerAccess(team: TeamModule | null, c: OfferCaller): { member: Member } | { status: number; error: string } {
  if (!team) return { status: 404, error: '' };
  if (c.method !== 'POST' || c.origin !== undefined || !c.peer) return { status: 403, error: T('dépôt refusé : appel de serveur à serveur attendu', 'refused: a server-to-server call is expected') };
  if (!c.remote || !c.login) return { status: 403, error: T('dépôt refusé : identité Tailscale absente', 'refused: no Tailscale identity') };
  const login = c.login.trim().toLowerCase(), member = team.members.find((m) => m.login === login);
  if (!member) return { status: 403, error: T('dépôt refusé : vous n’êtes pas membre de l’équipe de ce poste', 'refused: you are not a member of this machine’s team') };
  if (!team.receive) return { status: 403, error: T('ce poste n’accepte pas les transferts', 'this machine does not accept transfers') };
  if (!c.writable) return { status: 403, error: T('ce serveur est en lecture seule : il ne reçoit pas de transfert', 'this server is read-only: it receives no transfer') };
  return { member };
}

// ───────────── boîte de réception ─────────────
export type ItemState = 'new' | 'accepted' | 'dismissed';
export interface Item extends Offer { from: string; receivedAt: number; state: ItemState; stateAt: number; session: string | null;
  /** Taille de la conversation reçue (décompressée) ; 0 : pas jointe, pas encore arrivée, ou déjà rangée. */
  historyBytes: number }
export type ItemView = Omit<Item, 'note' | 'v'> & { noteBytes: number };

/** Premier message de la session ouverte sur un transfert accepté. Pure. */
export function acceptPrompt(it: Item, file: string, history = false): string {
  const where = [it.repo && T(`dépôt ${it.repo}`, `repository ${it.repo}`), it.branch && T(`branche ${it.branch}`, `branch ${it.branch}`), it.commit && T(`commit ${it.commit.slice(0, 12)}`, `commit ${it.commit.slice(0, 12)}`)].filter(Boolean).join(', ');
  const loose = it.ahead || it.dirty ? T(` Attention : à l'envoi, ${it.ahead} commit(s) n'étaient pas poussés et ${it.dirty} fichier(s) pas commités sur son poste — ce travail-là n'est pas dans le dépôt.`, ` Careful: when it was sent, ${it.ahead} commit(s) were not pushed and ${it.dirty} file(s) not committed on their machine — that work is not in the repository.`) : '';
  const conv = history ? T(` Sa conversation d'origine est sur ce poste si un détail manque à la note : claude --resume ${it.sessionId} --fork-session.`, ` Their original conversation is on this machine if the note lacks a detail: claude --resume ${it.sessionId} --fork-session.`) : '';
  return T(`${it.from} te transfère un sujet sur lequel une de ses sessions travaillait${it.title ? ` (« ${it.title} »)` : ''}. Lis d'abord sa note de passation ${file}. ${where ? `Le travail en est là : ${where}. Vérifie que ce dossier est bien ce dépôt et que cette branche y est à jour (git fetch) avant de modifier quoi que ce soit. ` : ''}Les chemins cités dans la note sont ceux de son poste, pas du tien.${loose}${conv}${it.message ? ` Son mot : « ${it.message} »` : ''} Résume où en est le sujet et ce que tu comptes faire, puis attends mon accord.`,
    `${it.from} hands over a subject one of their sessions was working on${it.title ? ` ("${it.title}")` : ''}. First read their handoff note ${file}. ${where ? `The work stands at: ${where}. Check that this folder is that repository and that this branch is up to date here (git fetch) before changing anything. ` : ''}Paths named in the note are those of their machine, not yours.${loose}${conv}${it.message ? ` Their word: "${it.message}"` : ''} Sum up where the subject stands and what you plan to do, then wait for my go-ahead.`);
}

/** Premier message d'une conversation reprise EN ENTIER sur ce poste (`--resume … --fork-session`). Pure. */
export function fullPrompt(it: Item, file: string): string {
  const where = [it.repo && T(`dépôt ${it.repo}`, `repository ${it.repo}`), it.branch && T(`branche ${it.branch}`, `branch ${it.branch}`), it.commit && T(`commit ${it.commit.slice(0, 12)}`, `commit ${it.commit.slice(0, 12)}`)].filter(Boolean).join(', ');
  const loose = it.ahead || it.dirty ? T(` Attention : à l'envoi, ${it.ahead} commit(s) n'étaient pas poussés et ${it.dirty} fichier(s) pas commités sur son poste — ce travail-là n'est pas dans le dépôt.`, ` Careful: when it was sent, ${it.ahead} commit(s) were not pushed and ${it.dirty} file(s) not committed on their machine — that work is not in the repository.`) : '';
  return T(`Cette conversation vient d'être transférée par ${it.from} : tu la reprends sur un autre poste, pour une autre personne. Tout ce qui précède s'est passé sur SON poste : les chemins, les fichiers locaux, les outils et serveurs MCP, la mémoire et les tâches en cours cités plus haut ne sont pas forcément ici. Sa note de passation est aussi dans le fichier ${file}. ${where ? `Le travail en est là : ${where}. Vérifie que ce dossier est bien ce dépôt et que cette branche y est à jour (git fetch) avant de modifier quoi que ce soit.` : ''}${loose}${it.message ? ` Son mot : « ${it.message} »` : ''} Résume où en est le sujet et ce que tu comptes faire, puis attends mon accord.`,
    `This conversation has just been handed over by ${it.from}: you pick it up on another machine, for another person. Everything above happened on THEIR machine: the paths, local files, tools and MCP servers, memory and running tasks named above are not necessarily here. Their handoff note is also in the file ${file}. ${where ? `The work stands at: ${where}. Check that this folder is that repository and that this branch is up to date here (git fetch) before changing anything.` : ''}${loose}${it.message ? ` Their word: "${it.message}"` : ''} Sum up where the subject stands and what you plan to do, then wait for my go-ahead.`);
}

/** Nom du dossier où Claude Code range les conversations lancées dans `cwd` (`~/.claude/projects/<nom>`). Pure. */
export const projectDir = (cwd: string): string => cwd.replace(/[^A-Za-z0-9]/g, '-');

/** Pose une conversation reçue parmi celles du poste, sous le dossier de lancement choisi, et rend son chemin. Une
 *  conversation de même identifiant déjà là (`existing`) n'est JAMAIS remplacée : c'est elle qui est rendue. */
export function installHistory(src: string, projectsDir: string, cwd: string, sessionId: string, existing: string | null): string {
  if (existing) return existing;
  if (!GUID.test(sessionId)) throw new Error(T('identifiant de session invalide', 'invalid session id'));
  const dir = join(projectsDir, projectDir(cwd)); mkdirSync(dir, { recursive: true });
  const dest = join(dir, `${sessionId}.jsonl`);
  copyFileSync(src, dest, constants.COPYFILE_EXCL);
  return dest;
}

/** Coupe un flux au-delà de `max` octets (corps trop gros, ou archive qui gonfle sans fin à la décompression). */
class TooLarge extends Error {}
const cap = (max: number): Transform => { let n = 0; return new Transform({ transform(c: Buffer, _e, cb) { n += c.length; if (n > max) cb(new TooLarge()); else cb(null, c); } }); };
/** Le fichier commence-t-il par une ligne JSON (un objet) ? Les 64 premiers Ko suffisent à le dire. */
function looksLikeTranscript(file: string): boolean {
  let fd = -1;
  try {
    fd = openSync(file, 'r'); const buf = Buffer.alloc(65536); const n = readSync(fd, buf, 0, buf.length, 0);
    const head = buf.subarray(0, n).toString('utf8'), nl = head.indexOf('\n');
    if (nl < 0) return n < buf.length ? !!obj(JSON.parse(head)) : head.trimStart().startsWith('{');
    return !!obj(JSON.parse(head.slice(0, nl)));
  } catch { return false; } finally { if (fd >= 0) try { closeSync(fd); } catch { /* idem */ } }
}

export class Inbox {
  readonly dir: string;
  items: Item[] = [];
  constructor(dir: string) {
    this.dir = dir;
    let names: string[] = [];
    try { names = readdirSync(dir).filter((n) => /^[0-9a-f-]{36}\.json$/.test(n)); } catch { /* pas encore de dossier */ }
    for (const n of names) {
      const j = obj(readJson(join(dir, n))); const o = j ? parseOffer(j) : null;
      if (!j || !o || typeof o === 'string' || `${o.id}.json` !== n) continue;
      const state: ItemState = j.state === 'accepted' || j.state === 'dismissed' ? j.state : 'new';
      this.items.push({ ...o, from: line(j.from, 40), receivedAt: Number(j.receivedAt) || 0, state, stateAt: Number(j.stateAt) || 0, session: typeof j.session === 'string' && GUID.test(j.session) ? j.session : null,
        historyBytes: state === 'new' ? Math.max(0, fileSize(join(dir, `${o.id}.jsonl`))) : 0 });
    }
    this.items.sort((a, b) => a.receivedAt - b.receivedAt);
    this.#prune(nowMs());
  }
  #file(id: string): string { return join(this.dir, `${id}.json`); }
  #save(it: Item): void { mkdirSync(this.dir, { recursive: true }); const { historyBytes: _h, ...rest } = it; setContentAtomic(this.#file(it.id), JSON.stringify(rest)); }
  #prune(now: number): void {
    const old = this.items.filter((i) => i.state !== 'new' && now - i.stateAt > INBOX_KEEP_MS);
    for (const i of old) { try { rmSync(this.#file(i.id), { force: true }); rmSync(join(this.dir, `${i.id}.md`), { force: true }); rmSync(this.historyFile(i), { force: true }); } catch { /* au prochain passage */ } }
    if (old.length) this.items = this.items.filter((i) => !old.includes(i));
  }

  /** Dépôt d'un membre. Un paquet déjà reçu (même identifiant) n'est pas réécrit : l'expéditeur peut renvoyer sans risque. */
  receive(member: Member, raw: unknown, now = nowMs()): { status: number; body: Record<string, unknown> } {
    const o = parseOffer(raw);
    if (typeof o === 'string') return { status: 400, body: { error: o } };
    if (this.items.some((i) => i.id === o.id)) return { status: 200, body: { ok: true, known: true } };
    this.#prune(now);
    if (this.items.filter((i) => i.state === 'new').length >= MAX_PENDING) return { status: 429, body: { error: T('boîte de réception pleine sur ce poste', 'inbox full on this machine') } };
    const it: Item = { ...o, from: member.name, receivedAt: now, state: 'new', stateAt: now, session: null, historyBytes: 0 };
    try { this.#save(it); } catch (e) { return { status: 500, body: { error: T(`transfert non enregistré : ${(e as Error).message}`, `transfer not stored: ${(e as Error).message}`) } }; }
    this.items.push(it);
    return { status: 200, body: { ok: true } };
  }
  get(id: string): Item | undefined { return this.items.find((i) => i.id === id); }

  /** Où est rangée la conversation jointe à un transfert, tant qu'il attend. */
  historyFile(it: Item): string { return join(this.dir, `${it.id}.jsonl`); }
  #receiving = new Set<string>();
  /** La conversation complète d'un transfert déjà déposé PAR CE MEMBRE, qui l'a annoncée : corps gzip, lu en flux,
   *  décompressé sur disque sous deux plafonds (compressé, décompressé). Rien n'est gardé d'un envoi refusé ou coupé. */
  async receiveHistory(member: Member, id: string, body: Readable, length: number): Promise<{ status: number; body: Record<string, unknown> }> {
    const it = this.get(id);
    if (!it || it.from !== member.name) return { status: 404, body: { error: T('transfert inconnu', 'unknown transfer') } };
    if (it.historyBytes > 0) return { status: 200, body: { ok: true, known: true } };
    if (!it.history || it.state !== 'new') return { status: 409, body: { error: T('ce transfert n’attend pas de conversation', 'this transfer expects no conversation') } };
    if (!Number.isFinite(length) || length <= 0) return { status: 411, body: { error: T('longueur du corps attendue', 'body length expected') } };
    if (length > MAX_HISTORY_GZ) return { status: 413, body: { error: T('conversation trop grosse (64 Mo compressée au plus)', 'conversation too large (64 MB compressed at most)') } };
    if (this.#receiving.has(id)) return { status: 409, body: { error: T('réception déjà en cours', 'already being received') } };
    this.#receiving.add(id);
    const tmp = join(this.dir, `${id}.jsonl.part`);
    try {
      mkdirSync(this.dir, { recursive: true });
      await pipeline(body, cap(MAX_HISTORY_GZ), createGunzip(), cap(MAX_HISTORY_RAW), createWriteStream(tmp));
      if (!looksLikeTranscript(tmp)) throw new Error(T('ce n’est pas une conversation Claude Code', 'not a Claude Code conversation'));
      if (it.state !== 'new') throw new Error(T('transfert traité entre-temps', 'transfer handled meanwhile'));
      renameSync(tmp, this.historyFile(it));
      it.historyBytes = Math.max(0, fileSize(this.historyFile(it)));
      return { status: 200, body: { ok: true } };
    } catch (e) {
      try { rmSync(tmp, { force: true }); } catch { /* idem */ }
      if (e instanceof TooLarge) return { status: 413, body: { error: T('conversation trop grosse', 'conversation too large') } };
      return { status: 400, body: { error: T(`conversation illisible : ${(e as Error).message}`, `conversation unreadable: ${(e as Error).message}`) } };
    } finally { this.#receiving.delete(id); }
  }
  /** La note, écrite dans un fichier que la session neuve lira. */
  noteFile(it: Item): string { const f = join(this.dir, `${it.id}.md`); mkdirSync(this.dir, { recursive: true }); setContentAtomic(f, it.note); return f; }
  /** Transfert traité : la conversation jointe ne reste pas dans la boîte (acceptée, elle est rangée parmi celles du poste). */
  mark(it: Item, state: ItemState, session: string | null = it.session, now = nowMs()): void {
    it.state = state; it.stateAt = now; it.session = session;
    if (state !== 'new') { it.historyBytes = 0; try { rmSync(this.historyFile(it), { force: true }); } catch { /* purgée plus tard */ } }
    try { this.#save(it); } catch { /* état seulement */ }
  }
  view(): ItemView[] { return this.items.map(({ note, v: _v, ...rest }) => ({ ...rest, noteBytes: Buffer.byteLength(note) })); }
}

// ───────────── envoi ─────────────
export type Stage = 'writing' | 'sending' | 'sent' | 'failed';
export interface Transfer {
  id: string; from: string; fromPid: number; title: string | null; cwd: string; file: string;
  /** Nom du membre, et son poste au moment de l'envoi. */
  to: string; machine: string; message: string;
  /** La conversation complète est jointe (absent des transferts notés avant son ajout). */
  history?: boolean;
  ahead: number; dirty: number;
  stage: Stage; at: number; stageAt: number; note: string | null;
}
export const active = (j: Transfer): boolean => j.stage === 'writing' || j.stage === 'sending';

/** Ligne envoyée à la session : la commande du skill de passation, pour un lecteur qui n'est pas sur ce poste. */
export function transferPrompt(cmd: string, file: string, to: string): string {
  return cmd + ' ' + T(`Ce travail est transféré à ${to}, qui le reprendra sur son propre poste dans une session neuve : elle n'aura ni cette conversation ni les fichiers de ce poste, seulement ce document et le dépôt git. Écris donc tout ce qu'il faut pour reprendre (objectif, état, décisions prises et pourquoi, ce qui reste à faire, pièges, branche et pull request). N'y mets aucun secret (jeton, mot de passe). Enregistre le document dans le fichier ${file}, à la place du dossier temporaire, et ne fais rien d'autre (ni commit, ni envoi, ni modification de code).`,
    `This work is handed over to ${to}, who will pick it up on their own machine in a fresh session: it will have neither this conversation nor this machine's files, only this document and the git repository. So write everything needed to carry on (goal, state, decisions made and why, what is left, traps, branch and pull request). Put no secret in it (token, password). Save the document to the file ${file}, instead of the temporary directory, and do nothing else (no commit, no message sent, no code change).`);
}

/** Pourquoi cette session ne peut pas être transférée MAINTENANT (null : elle le peut). `force` passe outre l'état git. Pure. */
export function cannotSend(s: Session | undefined, member: Member | undefined, jobs: readonly Transfer[], busyElsewhere: boolean, force: boolean): { error: string; forceable?: boolean } | null {
  if (!member) return { error: T('membre inconnu', 'unknown member') };
  if (!s) return { error: T('session introuvable', 'session not found') };
  if (s.headless) return { error: T('automate sans terminal : pas de transfert', 'automation without a terminal: no transfer') };
  if (!ieq(s.status, 'idle')) return { error: T(`la session n'est pas inactive (statut ${psString(s.status)})`, `the session is not idle (status ${psString(s.status)})`) };
  if (busyElsewhere || jobs.some((j) => j.from === s.sessionId && active(j))) return { error: T('une passation ou un transfert est déjà en cours pour cette session', 'a handoff or a transfer is already running for this session') };
  if (!psString(s.cwd)) return { error: T('dossier de la session inconnu', 'session folder unknown') };
  if (force) return null;
  const g = obj(s.git);
  if (g) {
    const dirty = Number(g.nFiles) || 0, ahead = Number(g.ahead) || 0;
    const why = !g.upstream && g.branch ? T(`la branche ${psString(g.branch)} n'est pas poussée`, `branch ${psString(g.branch)} is not pushed`)
      : ahead ? T(`${ahead} commit(s) pas poussé(s)`, `${ahead} commit(s) not pushed`)
        : dirty ? T(`${dirty} fichier(s) modifié(s) pas commité(s)`, `${dirty} modified file(s) not committed`) : null;
    if (why) return { error: T(`${why} : ${member.name} n'aurait pas ce travail`, `${why}: ${member.name} would not get that work`), forceable: true };
  }
  return null;
}

/** Ce qu'il faut faire d'un transfert en cours d'écriture, d'après la liste des sessions et la taille de la note. Pure. */
export type Step = { kind: 'wait' } | { kind: 'send' } | { kind: 'fail'; note: string };
export function nextStep(j: Transfer, sessions: readonly Session[], noteBytes: number, now: number): Step {
  if (j.stage !== 'writing') return { kind: 'wait' };
  const s = sessions.find((x) => x.sessionId === j.from);
  if (!s) return { kind: 'fail', note: T('session fermée avant la fin de la note', 'session closed before the note was done') };
  if (noteBytes >= MIN_NOTE_BYTES && ieq(s.status, 'idle') && Number(s.statusSince) > j.stageAt) return { kind: 'send' };
  if (now - j.stageAt > WRITE_MS) return { kind: 'fail', note: T('note pas écrite en 20 min', 'note not written within 20 min') };
  return { kind: 'wait' };
}

export interface GitFacts { repo: string; branch: string; commit: string }
/** Dépôt, branche et commit d'un dossier ; champs vides hors d'un dépôt. */
export async function gitFacts(cwd: string): Promise<GitFacts> {
  const g = (...a: string[]): Promise<string> => new Promise((ok) => {
    execFile('git', ['--no-optional-locks', '-C', cwd, ...a], { windowsHide: true, timeout: 10_000 }, (err, out) => ok(err ? '' : String(out).trim().split(/\r?\n/)[0] ?? ''));
  });
  const [repo, branch, commit] = await Promise.all([g('remote', 'get-url', 'origin'), g('rev-parse', '--abbrev-ref', 'HEAD'), g('rev-parse', 'HEAD')]);
  return { repo: cleanRepo(repo), branch: branch === 'HEAD' ? '' : branch, commit: /^[0-9a-f]{7,64}$/.test(commit) ? commit : '' };
}

type FetchFn = (url: string, init: RequestInit) => Promise<Response>;
export interface TransferDeps {
  sf(name: string): string;
  team(): TeamModule | null;
  /** Adresse de CE poste sur le tailnet (celle d'un collègue s'en déduit, peers.ts) ; null : identité inconnue. */
  selfOrigin(): string | null;
  /** Tape une ligne dans la session : l'erreur, ou null. */
  send(pid: number, text: string): Promise<string | null>;
  commands(cwd: string): string[] | Promise<string[]>;
  /** Une passation de contexte est en cours pour cette session (handoff.ts). */
  handingOff(sessionId: string): boolean;
  tags(sessionId: string): { axis: string; v: string }[];
  /** Le transcript de la session, s'il est trouvé : la conversation jointe à un transfert. */
  transcript?(sessionId: string): string | null;
  newId(): string;
  git?: (cwd: string) => Promise<GitFacts>;
  fetch?: FetchFn;
  notify?(j: Transfer): void;
}

export class Transfers {
  readonly deps: TransferDeps;
  jobs: Transfer[] = [];
  #file: string;
  constructor(deps: TransferDeps) {
    this.deps = deps; this.#file = deps.sf('sessions-dashboard-team-out.json');
    const j = obj(readJson(this.#file));
    // Un envoi interrompu par un arrêt du serveur n'est pas refait seul : on ne sait pas s'il est arrivé (le renvoyer
    // est sans risque, le poste d'en face reconnaît un paquet déjà reçu — mais c'est à l'utilisateur de le décider).
    this.jobs = (Array.isArray(j?.jobs) ? j.jobs : []).map(obj).filter((x): x is Record<string, unknown> => !!x && typeof x.id === 'string' && typeof x.from === 'string')
      .map((x) => (x.stage === 'sending' ? { ...x, stage: 'failed', note: T('serveur redémarré pendant l’envoi : relancer le transfert', 'server restarted while sending: start the transfer again') } : x) as unknown as Transfer);
  }
  #save(): void {
    const now = nowMs();
    this.jobs = this.jobs.filter((j) => active(j) || now - j.stageAt < KEEP_MS);
    try { setContentAtomic(this.#file, JSON.stringify({ jobs: this.jobs })); } catch { /* état seulement */ }
  }
  #set(j: Transfer, stage: Stage, note: string | null = j.note): void {
    j.stage = stage; j.stageAt = nowMs(); j.note = note; this.#save();
    if (stage === 'sent' || stage === 'failed') try { this.deps.notify?.(j); } catch { /* idem */ }
  }

  /** Lance un transfert : la consigne part tout de suite, la suite avance dans tick(). */
  async start(s: Session | undefined, to: string, message: string, force = false, history = false): Promise<{ error: string | null; forceable?: boolean }> {
    const team = this.deps.team(); if (!team) return { error: T('module « team » éteint', '"team" module is off') };
    const member = team.members.find((m) => ieq(m.name, to));
    const why = cannotSend(s, member, this.jobs, !!s && this.deps.handingOff(s.sessionId), force); if (why) return why;
    const sess = s!, at = nowMs(), id = this.deps.newId();
    const dir = this.deps.sf('team-out'); try { mkdirSync(dir, { recursive: true }); } catch { /* l'écriture le dira */ }
    const file = join(dir, `${id}.md`);
    const cmd = handoffSkill(await this.deps.commands(psString(sess.cwd)));
    const err = cmd ? await this.deps.send(Number(sess.pid), transferPrompt(cmd, file, member!.name)) : noSkill();
    if (err) return { error: err };
    const g = obj(sess.git);
    this.jobs.push({ id, from: sess.sessionId, fromPid: Number(sess.pid), title: sessionName(sess.title as string | null), cwd: psString(sess.cwd), file, to: member!.name, machine: member!.machine,
      message: message.trim().slice(0, 2000), history, ahead: Number(g?.ahead) || 0, dirty: Number(g?.nFiles) || 0, stage: 'writing', at, stageAt: at, note: null });
    this.#save();
    return { error: null };
  }

  /** Un pas par transfert en cours d'écriture ; l'envoi lui-même est détaché (rendu pour les tests). */
  tick(sessions: Session[], now = nowMs()): Promise<void>[] {
    const runs: Promise<void>[] = [];
    for (const j of this.jobs.filter((x) => x.stage === 'writing')) {
      const step = nextStep(j, sessions, fileSize(j.file), now);
      if (step.kind === 'fail') this.#set(j, 'failed', step.note);
      else if (step.kind === 'send') { this.#set(j, 'sending'); runs.push(this.#send(j).then((r) => this.#set(j, r.error ? 'failed' : 'sent', r.error ?? r.reserve))); }
    }
    return runs;
  }

  /** Envoie le paquet, puis la conversation si elle est jointe. `reserve` : la note est arrivée, pas la conversation. */
  async #send(j: Transfer): Promise<{ error: string | null; reserve: string | null }> {
    const src = j.history ? this.deps.transcript?.(j.from) ?? null : null;
    const error = await this.#sendOffer(j, !!src);
    if (error || !j.history) return { error, reserve: null };
    const why = src ? await this.#sendHistory(j, src) : T('transcript introuvable', 'transcript not found');
    return { error: null, reserve: why ? T(`note arrivée, mais conversation non jointe : ${why}`, `note delivered, but conversation not attached: ${why}`) : null };
  }
  /** Compresse le transcript et le poste : la raison de l'échec, ou null. */
  async #sendHistory(j: Transfer, src: string): Promise<string | null> {
    const origin = peerOrigin(j.machine, this.deps.selfOrigin()); if (!origin) return T('poste refusé', 'machine refused');
    const gz = `${j.file}.jsonl.gz`;
    try {
      await pipeline(createReadStream(src), createGzip(), createWriteStream(gz));
      if (fileSize(gz) > MAX_HISTORY_GZ) return T('trop grosse (64 Mo compressée au plus)', 'too large (64 MB compressed at most)');
      const body = readFileSync(gz);
      const r = await (this.deps.fetch ?? ((u, i) => fetch(u, i)))(`${origin}/api/team/history?id=${j.id}`, { method: 'POST', headers: { [PEER_HEADER]: '1', 'content-type': 'application/gzip', 'content-length': String(body.length) },
        body, signal: AbortSignal.timeout(HISTORY_TIMEOUT_MS), redirect: 'error' });
      if (r.ok) return null;
      return psString(obj(await r.json().catch(() => null))?.error).slice(0, 300) || T(`refusée par le poste de ${j.to} (${r.status})`, `refused by ${j.to}'s machine (${r.status})`);
    } catch (e) {
      const err = e as { name?: string; message?: string; cause?: { code?: string } };
      return err?.name === 'TimeoutError' || err?.name === 'AbortError' ? T('pas de réponse', 'no answer') : err?.cause?.code ?? err?.message ?? '?';
    } finally { try { rmSync(gz, { force: true }); } catch { /* idem */ } }
  }
  /** Envoie le paquet au poste du collègue : l'erreur, ou null. */
  async #sendOffer(j: Transfer, history: boolean): Promise<string | null> {
    let note: string;
    try { note = readFileSync(j.file, 'utf8'); } catch (e) { return T(`note illisible : ${(e as Error).message}`, `note unreadable: ${(e as Error).message}`); }
    if (Buffer.byteLength(note) > MAX_NOTE_BYTES) return T('note trop grosse pour être envoyée (600 Ko au plus)', 'note too large to be sent (600 KB at most)');
    const origin = peerOrigin(j.machine, this.deps.selfOrigin());
    if (!origin) return this.deps.selfOrigin() === null ? T('identité Tailscale de ce poste inconnue : envoi impossible', 'Tailscale identity of this machine unknown: cannot send') : T(`poste « ${j.machine} » refusé`, `machine "${j.machine}" refused`);
    const facts = await (this.deps.git ?? gitFacts)(j.cwd).catch(() => ({ repo: '', branch: '', commit: '' }));
    const offer: Offer = { v: 1, id: j.id, title: j.title ?? '', note, message: j.message, sessionId: j.from, ...facts, ahead: j.ahead, dirty: j.dirty,
      tags: this.deps.tags(j.from).map(({ axis, v }) => ({ axis, v })).slice(0, 8), history, sentAt: nowMs() };
    try {
      const r = await (this.deps.fetch ?? ((u, i) => fetch(u, i)))(`${origin}/api/team/offer`, { method: 'POST', headers: { [PEER_HEADER]: '1', 'content-type': 'application/json' },
        body: JSON.stringify(offer), signal: AbortSignal.timeout(SEND_TIMEOUT_MS), redirect: 'error' });
      if (r.ok) return null;
      const said = psString(obj(await r.json().catch(() => null))?.error).slice(0, 300);
      return said || (r.status === 404 ? T(`le poste de ${j.to} n'a pas le module « team » (ou une version trop ancienne)`, `${j.to}'s machine does not have the "team" module (or runs an older version)`) : T(`refusé par le poste de ${j.to} (${r.status})`, `refused by ${j.to}'s machine (${r.status})`));
    } catch (e) {
      const err = e as { name?: string; message?: string; cause?: { code?: string } };
      const why = err?.name === 'TimeoutError' || err?.name === 'AbortError' ? T('pas de réponse', 'no answer') : err?.cause?.code ?? err?.message ?? '?';
      return T(`poste de ${j.to} injoignable (${why}) — la note est gardée, le transfert peut être relancé`, `${j.to}'s machine unreachable (${why}) — the note is kept, the transfer can be started again`);
    }
  }

  /** Ce que la page reçoit : les transferts des 7 derniers jours, sans chemin. */
  view(): Omit<Transfer, 'file' | 'cwd'>[] { return this.jobs.map(({ file: _f, cwd: _c, ...rest }) => rest); }
}
