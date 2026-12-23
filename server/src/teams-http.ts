// MODULE « teams », côté HTTP — ce que le serveur fait pour le module, hors du cœur : ses routes (boutons des attentes, ticket d'une décision métier, mandat d'un ticket,
// vue par conversation, réponse, récap groupé, fil confié, pointage « vu »), les lancements du veilleur
// (teams-watcher.ts) et ce qui suit une session lors d'une passation. http.ts ne fait que l'assembler : il lui donne le
// dossier d'état du veilleur et de quoi savoir si le module est allumé, et lui passe les requêtes de TEAMS_ROUTES.

import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CallWaits, openCall, type CallReading } from './teams-call-waits.ts';
import { T } from './i18n.ts';
import { DeliveryKick, linkedPending, type KickSession, type KickSummary } from './teams-kick.ts';
import { DIRECTORY_FRESH_MS, presenceKeys, type PresencePerson, ROOM_ICONS, applyAction, directoryFile, type DirectoryList, followReply, repliesDue, replyFollowFile, saveReplyFollow, type ConvState, type ReplyFollow, attDir, conversationThread, conversationsView, dismissDigest, linkConversation, mandateJournal, markConversationSeen, moveSession, nameTicket, holdToolQuestion, sessionChats, setMandate, setOwnMandate, holdReply, type SessionChat, readDigests, sessionRooms, shareWaits, unlinkConversation } from './teams-watcher.ts';
import { exists, isObjBody, nowMs, pget, psArray as arr, psString, psTruthy, readJson } from './util.ts';

/** Lectures Graph qu'un autre poste demande au poste veilleur : servie hors de la file (elle attend Microsoft). */
export const TEAMS_GRAPH = '/api/teams-graph';
/** Fil dédié d'une session d'un autre poste, créé par le poste veilleur : hors de la file aussi (jeton, puis Graph). */
export const TEAMS_ROOM = '/api/teams-room';
/** Pièces d'un message (captures collées, pièces d'un email) lues par le poste veilleur pour une session d'un autre poste : hors de la file. */
export const TEAMS_ATTACHMENT = '/api/teams-attachment';
/** Captures et pièces d'un message remis à une session, déjà écrites sur ce poste (par la session ou par la page) :
 *  leur liste, pour que la carte du message les montre. Lecture rapide (un dossier par message), dans la file. */
export const TEAMS_PIECES = '/api/teams-pieces';
/** « Afficher les captures » d'une carte : le veilleur les lit (Graph) et les écrit là où la session les aurait mises.
 *  Hors de la file : il attend Microsoft. */
export const TEAMS_PIECES_READ = '/api/teams-pieces-read';
/** Un message à quelqu'un par son adresse de connexion (boîte « Prompt rapide ») : le veilleur ouvre le chat 1:1 — Teams
 *  rend celui qui existe — et y poste, au nom de l'utilisateur. Hors de la file : il attend Microsoft deux fois. */
export const TEAMS_DIRECT = '/api/teams-direct';
/** Le destinataire d'un message direct : une adresse de connexion ou un id Entra (la règle des fils dédiés, ROOM_MEMBER). */
const DIRECT_TO = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[a-z0-9][a-z0-9._+-]{0,63}@[a-z0-9][a-z0-9.-]{0,180})$/;
/** L'annuaire de l'organisation, pour la boîte « Prompt rapide » : le veilleur le lit (réglage `directory`) et le garde
 *  sur le poste ; la route rend ce qui est gardé, relu chez Microsoft quand il a plus de DIRECTORY_FRESH_MS. Hors de la
 *  file : cette relecture attend Microsoft. */
export const TEAMS_PEOPLE = '/api/teams-people';
/** La présence Teams de quelques personnes (module « presence » de la page) : le veilleur la lit (réglage `presence`),
 *  la route rend ce qu'il a lu il y a moins de PRESENCE_FRESH_MS. Hors de la file : cette lecture attend Microsoft. */
export const TEAMS_PRESENCE = '/api/teams-presence';
/** Une présence lue il y a moins longtemps n'est pas relue ; après un échec, pas de nouvel essai avant PRESENCE_RETRY_MS. */
export const PRESENCE_FRESH_MS = 30_000, PRESENCE_RETRY_MS = 2 * 60_000, PRESENCE_LISTS = 8;
interface PresenceHeld { at: number; people: PresencePerson[]; error: string | null; failAt: number; read: Promise<void> | null }
/** Après un échec de lecture de l'annuaire (droit non accordé, jeton refusé), pas de nouvel essai avant ce délai. */
export const PEOPLE_RETRY_MS = 5 * 60_000;
/** « 📞 Dès que disponible » : poser ou annuler une attente d'appel (teams-call-waits.ts). Une écriture de fichier, dans la file. */
export const TEAMS_CALL_WAIT = '/api/teams-call-wait';
const GRAPH_MAX = 8 * 1024 * 1024;
/** Une pièce écrite sur le poste, telle que la page la reçoit. */
export interface Piece { message: string; name: string; path: string; size: number; image: boolean }
const PIECE_SID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Id d'un message Teams (chiffres) ; id Graph d'un email (lettres, chiffres, =+/-). */
const PIECE_MSG = /^\d{6,20}$/, PIECE_MAIL = /^[\w=+/-]{16,600}$/;
const PIECE_IMG = /\.(?:png|jpe?g|gif|webp|bmp)$/i;
/** Les pièces déjà écrites pour ces messages d'une session (dossier de la commande `attachment` : attDir), dans
 *  l'ordre des messages puis des noms (image-2 avant image-10). 20 messages, 40 pièces au plus. */
export function listPieces(root: string, sessionId: string, ids: readonly string[]): Piece[] {
  if (!PIECE_SID.test(sessionId)) return [];
  const out: Piece[] = [];
  for (const id of ids.slice(0, 20)) {
    if (!PIECE_MSG.test(id) && !PIECE_MAIL.test(id)) continue;
    const d = attDir(root, sessionId, id);
    let names: string[];
    try { names = readdirSync(d); } catch { continue; }
    for (const name of names.sort((a, b) => a.localeCompare(b, 'fr', { numeric: true }))) {
      const path = join(d, name);
      try { const st = statSync(path); if (!st.isFile()) continue; out.push({ message: id, name, path, size: st.size, image: PIECE_IMG.test(name) }); } catch { continue; }
      if (out.length >= 40) return out;
    }
  }
  return out;
}
/** Les routes du module : refusées par le serveur quand il est éteint (404), servies par `TeamsHttp.handle` sinon. */
export const TEAMS_ROUTES = new Set(['/api/teams-wait', '/api/teams-validation-ticket', '/api/teams-validation-hold', '/api/teams-mandate', '/api/teams-mandates', '/api/teams-reply-queue', '/api/teams-conversations', '/api/teams-seen', '/api/teams-thread', '/api/teams-reply', '/api/teams-link', '/api/teams-digest', '/api/teams-share', '/api/teams-room-icon', TEAMS_CALL_WAIT, TEAMS_GRAPH, TEAMS_ROOM, TEAMS_ATTACHMENT, TEAMS_PIECES, TEAMS_PIECES_READ, TEAMS_DIRECT, TEAMS_PEOPLE, TEAMS_PRESENCE]);

/** Ce que le serveur donne au module. */
export interface TeamsHttpDeps {
  /** Dossier d'état du veilleur. */
  dir: () => string;
  /** Le module est-il allumé (lu à chaque appel). */
  on: () => boolean;
  /** Serveur principal : lui seul relance le veilleur quand une session se libère. */
  primary: boolean;
  /** Dossier ~/.claude du profil (le veilleur installé s'y trouve) et fichier de configuration du poste. */
  claude: string; configFile: string;
  /** Les dossiers proposés pour une nouvelle session (ceux de /api/new). */
  folders: () => Promise<{ path: string }[]>;
  /** Une action vient de changer les attentes : le résumé gardé est à relire. */
  changed: () => void;
  /** Toast et ligne des notifications de la page : un envoi fait en arrière-plan qui a échoué. */
  notify: (title: string, text: string, kind?: 'reply' | 'call') => void;
  /** Ce serveur peut-il surveiller une présence et ouvrir un appel (principal, écriture, tâches de fond, Windows) ? Absent : non. */
  calls?: boolean;
  /** Tests : remplace le lancement du veilleur (args, demande sur stdin → erreur ou null). */
  run?: (args: string[], text: string) => Promise<string | null>;
  /** Tests : remplace une demande au veilleur qui rend sa réponse (args, demande sur stdin → statut et corps). */
  ask?: (args: string[], raw: string) => Promise<{ status: number; body: string }>;
  /** Tests : le dossier temporaire où vont les pièces (sessions-desk-pieces) ; le vrai sinon. */
  temp?: () => string;
}

export class TeamsHttp {
  readonly #c: TeamsHttpDeps;
  readonly #kick = new DeliveryKick();
  /** Récaps en cours d'envoi (id du chat) : le clic rend la main tout de suite, l'envoi (jeton, Graph : jusqu'à 30 s)
   *  se fait derrière, hors de la file des actions. Un second clic pendant ce temps est refusé. */
  readonly #digestSends = new Set<string>();
  /** Sessions dont les fils sont en cours de renommage (« Changer l'emoji ») : même règle, un clic à la fois. */
  readonly #iconSets = new Set<string>();
  /** Pièces en cours de lecture (session et messages) : un second clic pendant ce temps est refusé. */
  readonly #pieceReads = new Set<string>();
  /** Messages directs en cours d'envoi (destinataire) : un second clic pendant ce temps est refusé, il partirait deux fois. */
  readonly #directSends = new Set<string>();
  /** Lecture de l'annuaire en cours (une à la fois), et son dernier échec. */
  #peopleRead: Promise<string | null> | null = null;
  #peopleFail: { at: number; error: string } | null = null;
  /** Présences lues, par liste demandée (ce poste et ceux qui lisent Teams par lui n'ont pas forcément la même). */
  readonly #presence = new Map<string, PresenceHeld>();
  /** Attentes « 📞 Dès que disponible ». */
  readonly #calls: CallWaits;
  constructor(deps: TeamsHttpDeps) {
    this.#c = deps;
    this.#calls = new CallWaits({ dir: () => this.#dir(), open: openCall, notify: (a, b) => { try { deps.notify(a, b, 'call'); } catch { /* notification seulement */ } },
      me: () => { const id = (readJson(join(this.#dir(), '_me.json')) as { id?: unknown } | undefined)?.id; return typeof id === 'string' ? presenceKeys([id])?.[0] ?? null : null; },
      presence: async (people) => JSON.parse((await this.presence(JSON.stringify({ people }))).body) as CallReading });
  }
  /** Les attentes d'appel, pour la page ; null : ce serveur n'en tient pas. */
  callWaits(): ReturnType<CallWaits['view']> | null { return this.#c.calls && this.#c.on() ? this.#calls.view() : null; }
  /** Passage de la boucle : la lecture de présence éventuelle se fait derrière. */
  callTick(): void { if (this.#c.calls && this.#c.on()) void this.#calls.tick(nowMs).catch(() => { /* fichier d'état refusé : retenté au passage suivant */ }); }
  #dir(): string { return this.#c.dir(); }

  /** Passation : ce qui tenait à l'ancienne session suit la neuve. null : fait, ou module éteint ; sinon l'erreur. */
  follow(from: string, to: string, now: number): string | null {
    if (!this.#c.on()) return null;
    const r = moveSession(this.#dir(), from, to, now);
    return typeof r === 'string' ? r : null;
  }

  /** Sujet détaché : seuls les fils `chats` suivent la session neuve (l'origine reste ouverte et garde les autres). */
  followPart(from: string, to: string, chats: readonly string[], now: number): string | null {
    if (!this.#c.on() || !chats.length) return null;
    const r = moveSession(this.#dir(), from, to, now, chats);
    return typeof r === 'string' ? r : null;
  }
  /** Les fils qu'une session tient (boîte « Détacher un sujet ») ; module éteint : aucun. */
  chatsOf(sid: string): SessionChat[] {
    if (!this.#c.on()) return [];
    try { return sessionChats(this.#dir(), sid); } catch { return []; }
  }

  /** Une session qu'une réponse Teams attend vient de se libérer : passe du veilleur tout de suite, détachée, au lieu
   *  d'attendre la tâche planifiée (jusqu'à 2 min). Serveur principal seul : un serveur à côté ne remet rien. */
  kick(st: { sessions?: unknown; teams?: unknown }, now: number): void {
    if (!this.#c.primary || !this.#c.on() || !Array.isArray(st.sessions)) return;
    const dir = this.#dir();
    const linked = (): Set<string> => { try { return linkedPending(JSON.parse(readFileSync(join(dir, '_links.json'), 'utf8'))); } catch { return new Set(); } };
    if (!this.#kick.check(st.sessions as KickSession[], (st.teams ?? null) as KickSummary | null, linked, now)) return;
    this.#pass();
  }

  /** Réponses aux messages de la boîte « Prompt rapide » : quand le veilleur a relu les conversations, un chat suivi
   *  (`_prompt-follow.json`) dont le dernier mot est au collègue est annoncé par un toast, une fois. Serveur principal
   *  seul. Sans suivi en cours : un `stat`, rien d'autre ; les fichiers ne sont relus que lorsqu'ils ont changé. */
  replies(now: number): void {
    if (!this.#c.primary || !this.#c.on()) return;
    const dir = this.#dir(), file = replyFollowFile(dir), conv = join(dir, '_conversations.json');
    const mtime = (p: string): number => { try { return statSync(p).mtimeMs; } catch { return 0; } };
    const a = mtime(file); if (!a) { this.#followSig = ''; return; }
    const sig = `${a}|${mtime(conv)}`; if (sig === this.#followSig) return;
    this.#followSig = sig;
    const r = repliesDue(readJson(file) as ReplyFollow | undefined, readJson(conv) as ConvState | undefined, now);
    if (r.changed) saveReplyFollow(dir, r.keep);
    for (const d of r.due) try { this.#c.notify(T(`💬 ${d.from || d.label} a répondu`, `💬 ${d.from || d.label} replied`), d.excerpt, 'reply'); } catch { /* notification seulement */ }
  }
  #followSig = '';

  /** Une passe du veilleur tout de suite, détachée (si une passe tourne déjà, son verrou la fait renoncer). */
  #pass(script: string = this.#script()): void {
    spawn(process.execPath, [script], { detached: true, stdio: 'ignore', windowsHide: true, env: { ...process.env, SD_CONFIG: this.#c.configFile, SD_TEAMS_WAITS_DIR: this.#dir() } }).unref();
  }

  /** Écran « Canaux suivis » : le veilleur relit les équipes et les canaux de l'utilisateur, détaché ; il écrit
   *  `_channel-list.json`, que la page relit. */
  listChannels(): void {
    if (this.#c.run) { void this.#c.run(['channels', '--save'], ''); return; }
    spawn(process.execPath, [this.#script(), 'channels', '--save'], { detached: true, stdio: 'ignore', windowsHide: true, env: { ...process.env, SD_CONFIG: this.#c.configFile, SD_TEAMS_WAITS_DIR: this.#dir() } }).unref();
  }
  /** Le veilleur INSTALLÉ sur le poste (~/.claude/scripts/teams-watcher : c'est lui qui a le jeton) ; à défaut la copie
   *  du serveur. Ses réglages : `modules.teams` du même fichier de configuration (SD_CONFIG). */
  #script(): string {
    const installed = join(this.#c.claude, 'scripts', 'teams-watcher', 'teams-watcher.ts');
    return exists(installed) ? installed : fileURLToPath(new URL('./teams-watcher.ts', import.meta.url));
  }
  /** Envoi d'une réponse Teams par le veilleur. Texte sur stdin. */
  #send(chatId: string, text: string): Promise<string | null> { return this.#run(['send', chatId], text); }
  /** Une commande du veilleur qui écrit dans Teams, attendue : sa demande sur stdin, son erreur (dernière ligne) en retour.
   *  `late` : l'erreur dite au bout des 45 s. */
  #run(args: string[], text: string, late = T('délai dépassé (45 s) : vérifier dans Teams avant de renvoyer', 'timed out (45 s): check in Teams before sending again')): Promise<string | null> {
    if (this.#c.run) return this.#c.run(args, text);
    const script = this.#script();
    return new Promise((done) => {
      let err = '', over = false;
      const end = (v: string | null) => { if (!over) { over = true; clearTimeout(timer); done(v); } };
      const p = spawn(process.execPath, [script, ...args], { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'], env: { ...process.env, SD_CONFIG: this.#c.configFile, SD_TEAMS_WAITS_DIR: this.#dir() } });
      const timer = setTimeout(() => { try { p.kill(); } catch { /* déjà fini */ } end(late); }, 45_000);
      p.stderr.on('data', (b: Buffer) => { if (err.length < 2000) err += b.toString('utf8'); });
      p.on('error', (e) => end(T(`veilleur injoignable : ${e.message}`, `watcher unreachable: ${e.message}`)));
      p.on('close', (code) => end(code === 0 ? null : err.trim().split(/\r?\n/).pop() || T(`échec (code ${code})`, `failed (code ${code})`)));
      p.stdin.on('error', () => { /* le veilleur a fermé avant de lire */ });
      p.stdin.end(text);
    });
  }

  /** « Envoyer le récap » : lancé en arrière-plan. null : parti (le récap quitte la liste à la fin de l'envoi) ;
   *  sinon l'erreur immédiate. Un échec de l'envoi lui-même arrive par une notification. */
  #digestSend(chatId: string, req: string): string | null {
    if (this.#digestSends.has(chatId)) return T('envoi de ce récap déjà en cours', 'this digest is already being sent');
    const open = readDigests(this.#dir()).open, d = Object.hasOwn(open, chatId) ? open[chatId] : undefined;
    if (!d) return T('récap introuvable (déjà envoyé ou écarté)', 'digest not found (already sent or dismissed)');
    this.#digestSends.add(chatId);
    const label = d.label || T('chat sans nom', 'unnamed chat');
    void this.#run(['digest', 'send', chatId], req).catch((e: Error) => e.message).then((err) => {
      this.#digestSends.delete(chatId);
      this.#c.changed();
      if (err) try { this.#c.notify(T(`Récap non envoyé : ${label}`, `Digest not sent: ${label}`), err); } catch { /* notification seulement */ }
    });
    return null;
  }
  /** « Changer l'emoji » d'une session : ses fils de groupe sont renommés par le veilleur, en arrière-plan (un appel
   *  Graph par fil). null : parti ; sinon l'erreur immédiate. Un refus de Teams arrive par une notification. */
  #roomIcon(sid: string, icon: string): string | null {
    if (this.#iconSets.has(sid)) return T('renommage des fils de cette session déjà en cours', 'the threads of this session are already being renamed');
    // Seuls ses fils de groupe portent un emoji : un chat 1:1 ou un fil suivi ne se renomme pas.
    const r = sessionRooms(this.#dir()), all = Object.hasOwn(r, sid) ? r[sid] : undefined, mine = all && all.chats.some((c) => !c.kind) ? { ...all, chats: all.chats.filter((c) => !c.kind) } : undefined;
    if (!mine) return T('aucun fil de groupe pour cette session', 'no group thread for this session');
    if (mine.icon === icon && mine.chats.every((c) => c.title.startsWith(`${icon} `))) return T('ses fils portent déjà cet emoji', 'its threads already carry this emoji');
    this.#iconSets.add(sid);
    void this.#run(['room-icon', sid, icon], '').catch((e: Error) => e.message).then((err) => {
      this.#iconSets.delete(sid);
      this.#c.changed();
      if (err) try { this.#c.notify(T('Emoji des fils non changé', 'Thread emoji not changed'), err); } catch { /* notification seulement */ }
    });
    return null;
  }
  /** Sessions dont l'emoji est en cours de changement (tests). */
  get iconSetting(): string[] { return [...this.#iconSets]; }
  /** Récaps en cours d'envoi (tests). */
  get digestSending(): string[] { return [...this.#digestSends]; }

  /** /api/teams-graph : les lectures demandées par un autre poste, faites par le veilleur (c'est lui qui a le jeton et la
   *  liste des lectures admises) ; sa réponse telle quelle, ou son erreur. */
  graph(raw: string): Promise<{ status: number; body: string }> { return this.#ask(['graph'], raw); }

  /** /api/teams-room : le fil dédié qu'une session d'un autre poste demande (ce poste-ci a le jeton) — créé ou retrouvé
   *  par le veilleur, qui vérifie la demande et dit si les fils dédiés sont allumés ici ; sa réponse, ou son erreur. */
  room(raw: string): Promise<{ status: number; body: string }> { return this.#ask(['room', '--stdin'], raw); }

  /** /api/teams-attachment : la liste des pièces d'un message, ou l'une d'elles, lues par le veilleur de ce poste (il a le
   *  jeton, et ne rend que ce que le message désigne) ; sa réponse, ou son erreur. */
  attachment(raw: string): Promise<{ status: number; body: string }> { return this.#ask(['attachment', '--stdin'], raw); }

  /** /api/teams-pieces-read : les captures et pièces des messages d'une carte, lues par le veilleur (commande
   *  `attachment`, celle que la session aurait lancée : même dossier) ; l'erreur éventuelle et ce qui est écrit. */
  async readPieces(raw: string): Promise<{ status: number; body: string }> {
    if (!this.#c.on()) return { status: 404, body: '{}' };
    let j: unknown; try { j = JSON.parse(raw); } catch { j = null; }
    if (!isObjBody(j)) return { status: 400, body: '{}' };
    const sid = psString(pget(j, 'sessionId')).trim().toLowerCase(), chat = psString(pget(j, 'chat')), mail = psTruthy(pget(j, 'mail'));
    const ids = arr(pget(j, 'ids')).map((x) => psString(x)).filter(Boolean);
    const ok = PIECE_SID.test(sid) && ids.length > 0 && ids.length <= 20 && (mail ? ids.every((x) => PIECE_MAIL.test(x)) : chat.length <= 240 && /^[\w:@.-]+$/.test(chat) && ids.every((x) => PIECE_MSG.test(x)));
    if (!ok) return { status: 200, body: JSON.stringify({ error: T('demande invalide', 'invalid request'), pieces: [] }) };
    const key = `${sid}|${ids.join(',')}`;
    if (this.#pieceReads.has(key)) return { status: 200, body: JSON.stringify({ error: T('lecture déjà en cours', 'already being read'), pieces: [] }) };
    this.#pieceReads.add(key);
    try {
      const err = await this.#run(['attachment', ...(mail ? ['--mail', ids.join(',')] : ['--chat', chat, '--message', ids.join(',')]), '--session', sid], '', T('délai dépassé (45 s)', 'timed out (45 s)'));
      const pieces = listPieces(this.#temp(), sid, ids);
      return { status: 200, body: JSON.stringify({ error: err ?? (pieces.length ? null : T('ni capture ni pièce lisible dans ce message', 'no readable picture or file in this message')), pieces }) };
    } finally { this.#pieceReads.delete(key); }
  }
  #temp(): string { return this.#c.temp ? this.#c.temp() : tmpdir(); }

  /** /api/teams-direct `{ to, text }` : le veilleur ouvre le chat 1:1 avec `to` et y poste `text` (commande `direct`,
   *  sa demande en JSON sur stdin). Rend `{ error }` : null quand le message est parti. */
  async direct(raw: string): Promise<{ status: number; body: string }> {
    if (!this.#c.on()) return { status: 404, body: '{}' };
    let j: unknown; try { j = JSON.parse(raw); } catch { j = null; }
    if (!isObjBody(j)) return { status: 400, body: '{}' };
    const to = psString(pget(j, 'to')).trim().toLowerCase(), text = psString(pget(j, 'text'));
    // `follow` : le nom du destinataire, quand la boîte demande que sa réponse soit annoncée.
    const follow = typeof pget(j, 'follow') === 'string' ? psString(pget(j, 'follow')).replace(/\s+/g, ' ').trim().slice(0, 80) : null;
    const say = (error: string | null) => ({ status: 200, body: JSON.stringify({ error }) });
    if (!DIRECT_TO.test(to) || !text.trim() || text.length > 8000) return say(T('demande invalide', 'invalid request'));
    if (this.#directSends.has(to)) return say(T('un message à cette personne est déjà en cours d’envoi', 'a message to this person is already being sent'));
    this.#directSends.add(to);
    try { return say(await this.#run(['direct'], JSON.stringify({ to, text, ...(follow !== null ? { follow } : {}) }))); }
    finally { this.#directSends.delete(to); this.#c.changed(); }
  }

  /** /api/teams-people : l'annuaire de l'organisation gardé par le veilleur (`_directory.json`). `off` : réglage
   *  `directory` éteint, rien n'est lancé. Trop ancien ou absent : le veilleur le relit (commande `people`, une lecture
   *  à la fois) ; s'il échoue, l'ancien est rendu avec l'erreur, et rien n'est retenté avant PEOPLE_RETRY_MS. */
  async people(): Promise<{ status: number; body: string }> {
    if (!this.#c.on()) return { status: 404, body: '{}' };
    const conf = readJson(this.#c.configFile) as { modules?: { teams?: { directory?: unknown } } } | undefined;
    if (conf?.modules?.teams?.directory !== true) return { status: 200, body: JSON.stringify({ off: true, at: 0, people: [], error: null }) };
    const read = (): DirectoryList | null => { const l = readJson(directoryFile(this.#dir())) as DirectoryList | undefined; return l && l.v === 1 && Array.isArray(l.people) ? l : null; };
    let list = read(), error: string | null = null;
    if (!list || nowMs() - list.at > DIRECTORY_FRESH_MS) {
      if (this.#peopleFail && nowMs() - this.#peopleFail.at < PEOPLE_RETRY_MS) error = this.#peopleFail.error;
      else {
        error = await (this.#peopleRead ??= this.#run(['people'], '', T('délai dépassé (45 s)', 'timed out (45 s)')).finally(() => { this.#peopleRead = null; }));
        this.#peopleFail = error ? { at: nowMs(), error } : null;
        list = read() ?? list;
      }
    }
    const people = (list?.people ?? []).filter((p) => p && typeof p.id === 'string' && typeof p.name === 'string').map((p) => ({ id: p.id, name: p.name, upn: typeof p.upn === 'string' ? p.upn : '' }));
    return { status: 200, body: JSON.stringify({ at: list?.at ?? 0, people, ...(list?.more ? { more: true } : {}), error }) };
  }

  /** /api/teams-presence `{ people }` : la disponibilité Teams de ces personnes, leur nom et leur photo, lus par le
   *  veilleur (commande `presence`, une lecture à la fois par liste). `off` : réglage `presence` éteint sur ce poste, rien
   *  n'est lancé. Après un échec, la dernière lecture est rendue avec l'erreur. */
  async presence(raw: string): Promise<{ status: number; body: string }> {
    if (!this.#c.on()) return { status: 404, body: '{}' };
    const say = (at: number, people: PresencePerson[], error: string | null, off = false) => ({ status: 200, body: JSON.stringify({ ...(off ? { off: true } : {}), at, people, error }) });
    let j: unknown; try { j = JSON.parse(raw); } catch { j = null; }
    const keys = presenceKeys(isObjBody(j) ? pget(j, 'people') : null);
    if (!keys || !keys.length) return say(0, [], T('demande invalide', 'invalid request'));
    const conf = readJson(this.#c.configFile) as { modules?: { teams?: { presence?: unknown } } } | undefined;
    if (conf?.modules?.teams?.presence !== true) return say(0, [], null, true);
    const id = keys.join(' ');
    let held = this.#presence.get(id);
    if (!held) {
      if (this.#presence.size >= PRESENCE_LISTS) this.#presence.delete(this.#presence.keys().next().value!);
      this.#presence.set(id, held = { at: 0, people: [], error: null, failAt: 0, read: null });
    }
    const h = held;
    if (nowMs() - h.at > PRESENCE_FRESH_MS && nowMs() - h.failAt > PRESENCE_RETRY_MS) {
      await (h.read ??= this.#ask(['presence'], JSON.stringify({ people: keys })).then((r) => {
        let a: { people?: unknown; error?: unknown } | null; try { a = JSON.parse(r.body) as { people?: unknown; error?: unknown } | null; } catch { a = null; }
        if (r.status === 200 && Array.isArray(a?.people)) { h.at = nowMs(); h.people = a.people as PresencePerson[]; h.error = null; h.failAt = 0; }
        else { h.error = typeof a?.error === 'string' && a.error ? a.error : T('lecture impossible', 'could not be read'); h.failAt = nowMs(); }
      }).finally(() => { h.read = null; }));
    }
    return say(h.at, h.people, h.error);
  }

  /** Une demande au veilleur installé, dont la réponse (JSON sur stdout) est rendue telle quelle ; 502 et son erreur sinon. */
  #ask(args: string[], raw: string): Promise<{ status: number; body: string }> {
    if (!this.#c.on()) return Promise.resolve({ status: 404, body: '{}' });
    if (this.#c.ask) return this.#c.ask(args, raw);
    const script = this.#script();
    return new Promise((done) => {
      const out: Buffer[] = []; let size = 0, err = '', over = false;
      const end = (status: number, body: string) => { if (!over) { over = true; clearTimeout(timer); done({ status, body }); } };
      const fail = (e: string) => end(502, JSON.stringify({ error: e }));
      const p = spawn(process.execPath, [script, ...args], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, SD_CONFIG: this.#c.configFile, SD_TEAMS_WAITS_DIR: this.#dir() } });
      const timer = setTimeout(() => { try { p.kill(); } catch { /* déjà fini */ } fail(T('délai dépassé', 'timed out')); }, 27_000);
      p.stdout.on('data', (b: Buffer) => { size += b.length; if (size > GRAPH_MAX) { try { p.kill(); } catch { /* déjà fini */ } fail(T('réponse trop grosse', 'answer too large')); } else out.push(b); });
      p.stderr.on('data', (b: Buffer) => { if (err.length < 2000) err += b.toString('utf8'); });
      p.on('error', (e) => fail(T(`veilleur injoignable : ${e.message}`, `watcher unreachable: ${e.message}`)));
      p.on('close', (code) => { if (code === 0) end(200, Buffer.concat(out).toString('utf8')); else fail(err.trim().split(/\r?\n/).pop() || T(`échec (code ${code})`, `failed (code ${code})`)); });
      p.stdin.on('error', () => { /* le veilleur a fermé avant de lire */ });
      p.stdin.end(raw);
    });
  }

  /** Une requête de TEAMS_ROUTES, module allumé. `payload` : le corps JSON, lu à la demande. */
  async handle(path: string, q: URLSearchParams, payload: () => Promise<unknown>): Promise<{ status: number; body: string }> {
    let status = 200, body = '{}';
    switch (path) {
    case '/api/teams-wait': {                        // boutons des attentes Teams : Invoke-TeamsWaitAction
      const j = await payload();
      if (!isObjBody(j)) { status = 400; body = '{}'; break; }
      const action = psString(pget(j, 'action')), sid = psString(pget(j, 'sessionId')), mid = psString(pget(j, 'messageId'));
      const err = ['dismiss', 'remind', 'snooze', 'voice'].includes(action) && /^[\w-]+$/.test(sid) && /^\d+$/.test(mid)
        ? applyAction(this.#dir(), sid, mid, action, nowMs()) : T('demande invalide', 'invalid request');
      if (!err && action === 'remind') this.#pass(fileURLToPath(new URL('./teams-watcher.ts', import.meta.url)));
      this.#c.changed();
      body = JSON.stringify({ error: err });
      break;
    }
    case '/api/teams-validation-ticket': {           // « Nommer le ticket » d'une décision métier enregistrée sans ticket : la recopie en note suit à la passe du veilleur
      const j = await payload();
      if (!isObjBody(j)) { status = 400; body = '{}'; break; }
      // `evt` : la décision visée, quand la page en montre plusieurs pour un même identifiant (une par personne, ou par fil).
      const sid = psString(pget(j, 'sessionId')), vq = psString(pget(j, 'q')), hd = psString(pget(j, 'hd')).trim(), dec = psString(pget(j, 'evt')).trim();
      // Le motif d'une référence est celui de la recopie (modules.teams.export) : une référence qu'elle ne reconnaîtrait pas est refusée ici.
      const conf = readJson(this.#c.configFile) as { modules?: { teams?: { export?: { ticketPattern?: unknown } } } } | undefined;
      const pat = conf?.modules?.teams?.export?.ticketPattern;
      const err = /^[\w-]{1,80}$/.test(sid) && vq.length <= 40 && hd.length > 0 && hd.length <= 40 && dec.length <= 80
        ? nameTicket(this.#dir(), sid, vq, hd, nowMs(), randomUUID(), typeof pat === 'string' && pat ? pat : null, 'owner', dec ? { evt: dec } : {}) : T('demande invalide', 'invalid request');
      this.#c.changed();
      body = JSON.stringify({ error: err });
      break;
    }
    case '/api/teams-validation-hold': {             // « Retenir » une question posée dans l'outil de tickets avant qu'elle n'y arrive : elle est retirée
      const j = await payload();
      if (!isObjBody(j)) { status = 400; body = '{}'; break; }
      const sid = psString(pget(j, 'sessionId')), key = psString(pget(j, 'key')).trim();
      const err = /^[\w-]{1,80}$/.test(sid) && key.length > 0 && key.length <= 60 ? holdToolQuestion(this.#dir(), sid, key, nowMs(), randomUUID()) : T('demande invalide', 'invalid request');
      this.#c.changed();
      body = JSON.stringify({ error: err });
      break;
    }
    case '/api/teams-mandate': {                     // mandat d'UN ticket (`hd`) ou d'UNE session (`sessionId`), posé ou retiré par l'utilisateur
      const j = await payload();
      if (!isObjBody(j)) { status = 400; body = '{}'; break; }
      const hd = psString(pget(j, 'hd')).trim(), own = psString(pget(j, 'sessionId')).trim(), on = pget(j, 'on');
      const conf = readJson(this.#c.configFile) as { modules?: { teams?: { export?: { ticketPattern?: unknown } } } } | undefined;
      const pat = conf?.modules?.teams?.export?.ticketPattern;
      const err = own ? (!hd && /^[\w-]{1,80}$/.test(own) && typeof on === 'boolean' ? setOwnMandate(this.#dir(), own, on, nowMs()) : T('demande invalide', 'invalid request'))
        : hd.length > 0 && hd.length <= 40 && typeof on === 'boolean'
        ? setMandate(this.#dir(), hd, on, nowMs(), typeof pat === 'string' && pat ? pat : null) : T('demande invalide', 'invalid request');
      this.#c.changed();
      body = JSON.stringify({ error: err });
      break;
    }
    case TEAMS_CALL_WAIT: {                          // « 📞 Dès que disponible » : `{ action: 'add', who, label, until }` ou `{ action: 'cancel', id }`
      const j = await payload();
      if (!isObjBody(j)) { status = 400; body = '{}'; break; }
      const action = psString(pget(j, 'action')), conf = readJson(this.#c.configFile) as { modules?: { teams?: { presence?: unknown } } } | undefined;
      const err = !this.#c.calls ? T('ce serveur n’ouvre pas d’appel', 'this server does not open calls')
        : action === 'cancel' ? this.#calls.cancel(psString(pget(j, 'id')))
        : action !== 'add' ? T('demande invalide', 'invalid request')
        : conf?.modules?.teams?.presence !== true ? T('présence Teams éteinte sur ce poste ("presence": true dans modules.teams, puis « login »)', 'Teams presence is off on this machine ("presence": true in modules.teams, then "login")')
        : this.#calls.add(psString(pget(j, 'who')), psString(pget(j, 'label')), psString(pget(j, 'until')), nowMs());
      body = JSON.stringify({ error: err });
      break;
    }
    case '/api/teams-mandates': {                    // suivi des mandats : chaque mandat donné, ses décisions métier et ses gestes, relus du journal à la demande
      body = JSON.stringify(mandateJournal(this.#dir(), nowMs()));
      break;
    }
    case '/api/teams-share': {                       // ce que ce poste dit aux autres de ses sessions : envois et attentes (poste veilleur)
      body = JSON.stringify(shareWaits(this.#dir(), nowMs()));
      break;
    }
    case '/api/teams-conversations': {               // vue par conversation : tous les chats actifs, calculée à la demande
      const v = conversationsView(this.#dir(), nowMs());
      body = JSON.stringify(v ?? { at: 0, since: 0, rows: null });
      break;
    }
    case TEAMS_PIECES: {                             // captures et pièces des messages d'une carte, déjà écrites sur ce poste
      const ids = (q.get('ids') ?? '').split(',').map((x) => x.trim()).filter(Boolean);
      body = JSON.stringify({ pieces: listPieces(this.#temp(), (q.get('session') ?? '').trim().toLowerCase(), ids) });
      break;
    }
    case '/api/teams-thread': {                      // fil d'une conversation : derniers messages lus par le veilleur, en entier
      const v = conversationThread(this.#dir(), q.get('chatId') ?? '');
      if (!v) { status = 404; body = '{}'; } else body = JSON.stringify(v);
      break;
    }
    case '/api/teams-reply': {                       // « Répondre » d'une conversation : le veilleur poste, au nom de l'utilisateur
      const j = await payload();
      if (!isObjBody(j)) { status = 400; body = '{}'; break; }
      const chatId = psString(pget(j, 'chatId')), text = psString(pget(j, 'text'));
      const err = chatId.length <= 240 && /^[\w:@.-]+$/.test(chatId) && text.trim() && text.length <= 8000
        ? await this.#send(chatId, text) : T('demande invalide', 'invalid request');
      // Boîte « Prompt rapide » (`follow` : le nom du destinataire) : la réponse du collègue sera annoncée par un toast.
      if (!err && typeof pget(j, 'follow') === 'string') try { followReply(this.#dir(), chatId, psString(pget(j, 'follow')), nowMs()); } catch { /* le message est parti : le suivi seul manque */ }
      this.#c.changed();
      body = JSON.stringify({ error: err });
      break;
    }
    case '/api/teams-reply-queue': {                 // réponse mise en file par « reply send » : la retenir (elle reste un brouillon), ou l'envoyer tout de suite
      const j = await payload();
      if (!isObjBody(j)) { status = 400; body = '{}'; break; }
      const id = psString(pget(j, 'id')), action = psString(pget(j, 'action'));
      let err = /^[\w-]{1,80}$/.test(id) && (action === 'hold' || action === 'now') ? holdReply(this.#dir(), id, action, nowMs()) : T('demande invalide', 'invalid request');
      if (!err && action === 'now') err = await this.#run(['reply', 'flush'], '');
      this.#c.changed();
      body = JSON.stringify({ error: err });
      break;
    }
    case '/api/teams-digest': {                      // récap groupé d'un fil : « Envoyer le récap » (le veilleur poste en arrière-plan, au nom de l'utilisateur) ou « Pas maintenant »
      const j = await payload();
      if (!isObjBody(j)) { status = 400; body = '{}'; break; }
      const action = psString(pget(j, 'action')), chatId = psString(pget(j, 'chatId'));
      const items = arr(pget(j, 'items')).slice(0, 20).map((x) => ({ messageId: psString(pget(x, 'messageId')), line: psString(pget(x, 'line')).slice(0, 600) })).filter((x) => /^\d{6,24}$/.test(x.messageId) && x.line.trim());
      const phrase = (k: string) => { const v = pget(j, k); return typeof v === 'string' ? { [k]: v.slice(0, 800) } : {}; };
      let err: string | null = T('demande invalide', 'invalid request');
      if (chatId.length <= 240 && /^[\w:@.-]+$/.test(chatId)) {
        if (action === 'dismiss') err = dismissDigest(this.#dir(), chatId, nowMs());
        else if (action === 'send' && items.length) err = this.#digestSend(chatId, JSON.stringify({ items, ...phrase('intro'), ...phrase('outro') }));
      }
      this.#c.changed();
      body = JSON.stringify({ error: err });
      break;
    }
    case '/api/teams-link': {                        // « Confier » / « Détacher » un fil : lien chat → session, remise par le veilleur
      const j = await payload();
      if (!isObjBody(j)) { status = 400; body = '{}'; break; }
      const action = psString(pget(j, 'action')), chatId = psString(pget(j, 'chatId')), sid = psString(pget(j, 'sessionId'));
      const dir = this.#dir();
      // Facultatifs : message de référence, consigne de l'utilisateur, remise unique (sans suivre la suite du fil).
      const note = psString(pget(j, 'note'));
      const anchors = arr(pget(j, 'anchors')).map((x) => psString(x)).filter((x) => /^\d{6,24}$/.test(x)).slice(0, 20);
      const more = { ...(anchors.length ? { anchors } : {}), ...(note.trim() ? { note } : {}), ...(psTruthy(pget(j, 'once')) ? { once: true } : {}), ...(psTruthy(pget(j, 'fromNow')) ? { fromNow: true } : {}) };
      // Session d'un autre poste (vide : d'ici) : le lien est tenu ici, ce poste-là remet le fil.
      const machine = psString(pget(j, 'machine')).trim().toLowerCase();
      // Nouvelle session : dossier (parmi ceux proposés, comme /api/new) et modèle choisis dans la page ; vides : ceux de inbound.
      const cwd = psString(pget(j, 'cwd')).replace(/\\+$/, ''), model = psString(pget(j, 'model')).trim();
      const dirOk = action !== 'attach' || sid !== 'new' || !cwd ? null : (await this.#c.folders()).find((f) => f.path.toLowerCase() === cwd.toLowerCase()) ?? false;
      let err: string | null = T('demande invalide', 'invalid request');
      if (dirOk === false) err = T('dossier non proposé', 'folder not offered');
      else if (chatId.length <= 240 && /^[\w:@.-]+$/.test(chatId)) {
        if (action === 'detach') err = unlinkConversation(dir, chatId, nowMs());
        else if (action === 'attach' && sid === 'new') err = linkConversation(dir, chatId, randomUUID(), nowMs(), { fresh: true, ...more, ...(machine ? { machine } : {}), ...(dirOk ? { cwd: dirOk.path } : {}), ...(model ? { model } : {}) });
        else if (action === 'attach' && /^[\w-]{1,80}$/.test(sid)) err = linkConversation(dir, chatId, sid, nowMs(), { ...more, ...(machine ? { machine } : {}) });
      }
      // Une passe tout de suite, détachée : la session reçoit le fil sans attendre les 2 min (si une passe tourne déjà, à la suivante).
      if (!err && action === 'attach') this.#pass();
      this.#c.changed();
      body = JSON.stringify({ error: err });
      break;
    }
    case '/api/teams-room-icon': {                   // « Changer l'emoji » d'une session : ses fils de groupe sont renommés dans Teams, au nom de l'utilisateur
      const j = await payload();
      if (!isObjBody(j)) { status = 400; body = '{}'; break; }
      const sid = psString(pget(j, 'sessionId')), icon = psString(pget(j, 'icon'));
      const err = /^[\w-]{1,80}$/.test(sid) && ROOM_ICONS.includes(icon) ? this.#roomIcon(sid, icon) : T('demande invalide', 'invalid request');
      this.#c.changed();
      body = JSON.stringify({ error: err });
      break;
    }
    case '/api/teams-seen': {                        // pointage « Vu » d'une conversation (ou de toutes : chatId « * »)
      const j = await payload();
      if (!isObjBody(j)) { status = 400; body = '{}'; break; }
      const action = psString(pget(j, 'action')), chatId = psString(pget(j, 'chatId')), at = Number(pget(j, 'at'));
      const err = ['seen', 'unseen'].includes(action) && chatId.length <= 240 && (chatId === '*' || chatId === 'canal:*' || /^[\w:@.-]+$/.test(chatId))
        ? markConversationSeen(this.#dir(), chatId, action, at, nowMs()) : T('demande invalide', 'invalid request');
      this.#c.changed();
      body = JSON.stringify({ error: err });
      break;
    }
    }
    return { status, body };
  }
}
