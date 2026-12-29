// AUTRES POSTES DU MÊME PROPRIÉTAIRE (clé `peers` de config.json, ou découverts sur le tailnet avec `peerDiscovery`) :
// leurs sessions dans la liste de celui-ci.
//
// Chaque poste fait tourner son propre serveur, servi sur le tailnet par `tailscale serve`, qui ne répond à distance
// qu'à son propriétaire (http.ts). Ce module s'appuie sur cet accès, DE SERVEUR À SERVEUR : aucun secret, aucun port
// de plus. Il lit l'état des pairs (`/api/state`) tant qu'une page le demande, et relaie vers un pair ce que ce pair
// admet de son propriétaire à distance (`peerRelayed`, http.ts) : lire un écran, une conversation ; répondre,
// interrompre, changer de mode ou de modèle ; fermer, relancer, passer la main ; lancer une session neuve là-bas
// (`new`, dans un dossier que LE PAIR propose : `folders`). Pas de liste tenue ici route par route : c'est le pair qui
// refuse (lecture seule, module éteint, ce qu'il n'admet jamais à distance). Ne se relaient pas : l'onglet mis au
// premier plan, la configuration du poste, et les routes à plusieurs segments (équipe, comptes) — sauf celles de
// `PEER_DEEP`, liste fermée : le lanceur, qui tourne sur un seul poste et se lit et se commande des autres
// (`modules.launcher.host`), hormis ses modes d'enchaînement (`launcher/mode`, jamais à distance) ; et les LECTURES des
// automates d'un autre poste (`automations/history`, `-/details`, `-/file`) : chaque poste tient les siens, la page de
// n'importe lequel les montre tous (`host.automations` dit qu'un poste en a). Leurs ordres restent sur leur poste ;
// seule s'ouvre d'ici la session d'un geste qu'une passe propose (`automations/propose`), sur le poste de la passe :
// rien de plus que `new`, qui y lance déjà une session, et le prompt est celui que la passe a écrit là-bas.
//
// Les TÂCHES SANS TERMINAL d'un autre poste (module « headless », headless.ts) se lancent et se pilotent d'ici, toutes :
// la liste (`headless`), un fichier (`headless/file`), lancer, arrêter, marquer vue, reprendre dans un terminal
// (`headless/new`, `-/stop`, `-/seen`, `-/resume`), répondre à une tâche qui bute (`-/answer`), annuler une tâche programmée ou la
// lancer sans attendre (`-/cancel`, `-/launch`) ; une tâche programmée chez un autre poste y est créée par le relais, et c'est lui qui la lance. La règle « les ordres d'un automate restent sur leur poste » ne vaut
// pas pour elles : un automate tourne seul, à son heure, sur le poste qui le déclare ; une tâche est une SESSION que
// le propriétaire lance lui-même, comme `new` — déjà relayée —, et qu'il arrête ou rouvre comme il ferme ou rouvre une
// session de là-bas (`close`, `reopen`). Le pair garde tout le contrôle : ses types et leurs droits (jamais envoyés
// d'ici : la demande nomme un type, le pair l'applique ou le refuse), ses dossiers, son refus pendant un redémarrage
// prévu, et la provenance qu'il note lui-même (`peer`). `host.headless` dit qu'un poste a le module, rien de plus :
// types et tâches se lisent par le relais, sans jamais les options d'un type.
//
// Module « teams » sur plusieurs postes (teams-watcher.ts, `hub`) : `teams-graph` fait lire Teams par le poste veilleur,
// `teams-share` lui dit ce que les sessions d'ici ont écrit et attendent. Deux LECTURES ; la remise reste à chaque poste.
// `teams-room` lui fait créer le fil dédié d'une session d'ici (lui seul a le jeton) : un chat vide, jamais un message.
// La page d'un poste tient aussi la vue 💬 du veilleur (`teams-conversations`, `-thread`, `-seen`, `-reply`, `-digest`,
// `-link`) et les boutons d'une attente d'ailleurs (`teams-wait`) : des gestes de la personne, sur sa page.
//
// Les pièces jointes d'une session lancée là-bas y sont RECOPIÉES (`attach`, route de ce poste et non du pair) : seuls
// des fichiers déjà déposés ici par la page (upload.ts) partent, vers le `/api/upload` du pair qui applique ses propres
// garde-fous (taille, types, nom) et rend SON chemin.
//
// De l'état d'un pair, on garde ses sessions et ce qui les éclaire (`peerHost`) : le quota du compte connecté LÀ-BAS
// (c'est lui que ses sessions consomment), ses signes vitaux, sa version, et les tables par session — attentes et
// validations Teams, fermeture automatique, passations, fermetures et relances de fond. Cela se LIT dans l'état ; ce
// qui se commande passe par le relais.
//
// Du DERNIER relevé réussi d'un poste, on garde de quoi le dire quand il ne répond plus (`last`, vue « Postes » de la
// page) : le poste — quota, signes vitaux, version —, le nombre de ses sessions et, pour chacune, de quoi la reconnaître
// (`lastSessions` : son titre et son état d'alors), sans aucune de ses tables.
// Gardé dans le dossier d'état (`sessions-dashboard-peers-last.json`) pour survivre à un redémarrage du serveur.
//
// Rien d'autre n'est recopié : favoris, tags, transcripts restent sur le poste qui porte la session (ses dossiers aussi,
// lus par `peerHost` et changés par la route relayée `session-folder`). Un pair injoignable
// (éteint, en veille) est un état normal : il est dit, il ne ralentit rien (lectures en parallèle, hors de la boucle).
import { readMoveAccounts } from './account-moves.ts';
import { readFile } from 'node:fs/promises';
import { T } from './i18n.ts';
import { readPaired } from './browser.ts';
import { readClaudeCode } from './claude-code.ts';
import { MAX_UPLOAD, uploadedName } from './upload.ts';
import { HAND_HEADER } from './reboot-planned.ts';

/** Nom d'un poste sur le tailnet : une étiquette DNS. */
export const PEER_NAME = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
export const MAX_PEERS = 8;
/** Routes relayées : `/api/peer/<poste>/<route>` ⇒ `/api/<route>` du pair. Lesquelles : `peerRelayed` (http.ts). */
/** `/api/peer/<poste>/attach` : traitée ICI (recopie de pièces jointes vers le pair), jamais relayée telle quelle. */
export const PEER_ATTACH = 'attach';
export const MAX_ATTACH = 10;
/** En-tête posé sur tout appel fait à un pair : un serveur ne relaie jamais une demande venue d'un autre serveur. */
export const PEER_HEADER = 'x-sd-peer';

const FOUND_POLL_MS = 60_000;   // poste découvert jamais lu (peut-être sans ce serveur) : réessayé une fois par minute
const POLL_MS = 2000;          // rythme de lecture d'un pair, tant qu'une page regarde
const DEMAND_MS = 20_000;      // sans lecture d'état par une page depuis ce délai : plus aucun appel aux pairs
const FRESH_MS = 10_000;       // dernier état plus vieux, ou dernière lecture en échec : le relevé n'est plus frais
// Un relevé qui n'est plus frais est GARDÉ ce délai (`stale`) : une lecture manquée, un tour de boucle lent ou une page
// restée en fond ne retirent pas les sessions d'un poste de la liste. Au-delà, le poste est dit injoignable.
const HOLD_MS = 60_000;
const POLL_TIMEOUT_MS = 4000;
const READ_TIMEOUT_MS = 10_000;
const WRITE_TIMEOUT_MS = 30_000;
const UPLOAD_TIMEOUT_MS = 120_000;
const MAX_ANSWER = 8 * 1024 * 1024;

/** Clé de premier niveau `peers` : noms de poste, sans doublon, en minuscules. Tout le reste est ignoré. */
export function parsePeers(raw: unknown): string[] {
  const v = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>).peers : undefined;
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const x of v) {
    const n = typeof x === 'string' ? x.trim().toLowerCase() : '';
    if (PEER_NAME.test(n) && !out.includes(n)) out.push(n);
  }
  return out.slice(0, MAX_PEERS);
}

/** Adresse d'un pair : le nom de CE poste sur le tailnet, première étiquette remplacée. null : identité inconnue,
 *  nom invalide, ou le poste lui-même. */
export function peerOrigin(name: string, selfOrigin: string | null): string | null {
  const m = /^https:\/\/([^./]+)\.([^/]+)$/i.exec(selfOrigin ?? '');
  if (!m || !PEER_NAME.test(name) || m[1]!.toLowerCase() === name) return null;
  return `https://${name}.${m[2]!.toLowerCase()}`;
}

/** Routes à DEUX segments qui se relaient, les seules : celles du lanceur d'un autre poste, les lectures de ses automates, la session d'un geste qu'une de leurs passes propose, et ses tâches sans terminal. Une route à deux segments
 *  de plus ne se relaie que si elle est ajoutée ici — `peerRelayed` (http.ts) lui applique ensuite la règle commune. */
export const PEER_DEEP: ReadonlySet<string> = new Set(['launcher/file', 'launcher/hd', 'launcher/cards', 'launcher/delivery-diff', 'launcher/order', 'launcher/ask', 'launcher/answer', 'launcher/standing', 'launcher/abandon-reason',
  // Les automates d'un autre poste se LISENT d'ici (historique, compte rendu, fichiers d'une passe) ; leurs ordres ne se relaient
  // pas. La session d'un geste proposé par une passe, elle, s'ouvre d'ici sur le poste de la passe (`automations/propose`).
  'automations/file', 'automations/details', 'automations/history', 'automations/propose',
  // Les tâches sans terminal d'un autre poste : des sessions que le propriétaire lance et pilote, comme `new` (en-tête).
  'headless/file', 'headless/new', 'headless/stop', 'headless/seen', 'headless/resume', 'headless/answer', 'headless/cancel', 'headless/launch']);
/** `/api/peer/<poste>/<route>` ⇒ poste et route ; null si le chemin n'a pas cette forme. Un seul segment, ou une des
 *  routes de `PEER_DEEP`. */
export function peerRoute(path: string): { name: string; op: string } | null {
  const m = /^\/api\/peer\/([^/]+)\/([a-z]+(?:-[a-z]+)*(?:\/[a-z]+(?:-[a-z]+)*)?)$/.exec(path);
  if (!m || (m[2]!.includes('/') && !PEER_DEEP.has(m[2]!))) return null;
  return { name: m[1]!.toLowerCase(), op: m[2]! };
}

/** Sessions d'un pair telles que la page les reçoit : celles qui ont un terminal, marquées du nom du poste, leurs
 *  dates ramenées à l'horloge de CE poste (deux postes n'ont pas la même heure à la seconde). */
export function peerSessions(name: string, state: unknown, now: number): Record<string, unknown>[] {
  const st = state && typeof state === 'object' ? state as { now?: unknown; sessions?: unknown } : {};
  if (!Array.isArray(st.sessions)) return [];
  const skew = typeof st.now === 'number' && Number.isFinite(st.now) ? now - st.now : 0;
  const out: Record<string, unknown>[] = [];
  for (const s of st.sessions as unknown[]) {
    if (!s || typeof s !== 'object' || Array.isArray(s)) continue;
    const r = s as Record<string, unknown>;
    if (r.headless || typeof r.sessionId !== 'string' || typeof r.pid !== 'number') continue;
    const o: Record<string, unknown> = { ...r, machine: name };
    for (const k of ['statusSince', 'startedAt', 'createdAt']) if (typeof r[k] === 'number' && r[k]) o[k] = (r[k] as number) + skew;
    out.push(o);
  }
  return out;
}

const obj = (v: unknown): Record<string, unknown> | null => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;
/** D'une table tenue par identifiant de session, les seules entrées des sessions gardées. */
function own(v: unknown, ids: Set<string>): Record<string, unknown> {
  const o = obj(v), out: Record<string, unknown> = {};
  if (o) for (const k of Object.keys(o)) if (ids.has(k)) out[k] = o[k];
  return out;
}
/** Vue 💬 d'un pair : ses compteurs seulement (le bouton de la page) ; les conversations se lisent par leur route. */
function chatCounts(v: unknown): Record<string, unknown> | null {
  const c = obj(v); if (!c || typeof c.at !== 'number') return null;
  const n = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) ? x : 0);
  return { reply: n(c.reply), unseen: n(c.unseen), total: n(c.total), at: c.at, send: c.send === true };
}
const MAX_ACCOUNTS = 8;
const MAX_JOBS = 50;

/** Ce qu'on garde de l'état d'un pair en plus de ses sessions : le poste (quota du compte connecté là-bas, signes
 *  vitaux et leurs seuils, version du serveur) et, pour les sessions gardées (`ids`) seulement, ce que son état range
 *  par identifiant de session. Liste fermée de clés : le reste de l'état d'un pair n'arrive pas à la page. null : état
 *  illisible. */
export function peerHost(state: unknown, ids: Set<string>, now: number): Record<string, unknown> | null {
  const st = obj(state); if (!st) return null;
  const skew = typeof st.now === 'number' && Number.isFinite(st.now) ? now - st.now : 0;
  const out: Record<string, unknown> = {};
  if (Array.isArray(st.quota)) out.quota = st.quota.filter((q) => obj(q) !== null).slice(0, MAX_ACCOUNTS);
  const ac = readMoveAccounts(st.accounts);   // comptes vus connectés là-bas (account-moves.ts) ; absents d'un pair plus ancien
  if (ac.length) out.accounts = ac.map(({ uuid, org, email }) => ({ uuid, org, email }));
  if (obj(st.promptSuggestion)) out.promptSuggestion = st.promptSuggestion;
  const v = obj(st.vitals);
  if (v) out.vitals = { ...v, procs: Array.isArray(v.procs) ? v.procs.slice(0, 5) : [], ...(typeof v.at === 'number' ? { at: v.at + skew } : {}) };
  const ui = obj(st.ui);
  if (ui && obj(ui.vitals)) out.vitalsLevels = ui.vitals;
  const pb = readPaired(st.pairedBrowser);
  if (pb) out.pairedBrowser = pb;
  const cc = readClaudeCode(st.claudeCode);   // absent d'un pair plus ancien
  if (cc) out.claudeCode = { ...cc, ...(cc.at ? { at: cc.at + skew } : {}), ...(cc.update ? { update: { ...cc.update, at: cc.update.at + skew } } : {}) };
  if (obj(st.modules)?.automations === true) out.automations = true;   // ce poste a des automates : la page les lit par le relais
  if (obj(st.modules)?.headless === true) out.headless = true;         // ce poste a le module « headless » : types et tâches se lisent par le relais
  const sv = obj(st.server);
  if (obj(st.launcherVersion)) out.launcherVersion = st.launcherVersion;   // version du lanceur de ce poste-là (launcher-versions.ts)
  if (sv) out.server = { version: typeof sv.version === 'string' ? sv.version : null, commit: typeof sv.commit === 'string' ? sv.commit : null };
  const t = obj(st.teams);
  const chats = t ? chatCounts(t.conversations) : null;
  if (t) out.teams = { enabled: t.enabled, reminders: t.reminders, ...(obj(t.hub) ? { hub: t.hub } : {}), ...(chats ? { conversations: chats } : {}), ...(Array.isArray(t.digests) ? { digests: t.digests } : {}), sessions: own(t.sessions, ids), inbound: own(t.inbound, ids), ...(obj(t.replies) ? { replies: own(t.replies, ids) } : {}), validations: own(t.validations, ids), ...(obj(t.mandates) ? { mandates: t.mandates } : {}), ...(obj(t.ownMandates) ? { ownMandates: own(t.ownMandates, ids) } : {}), ...(obj(t.rooms) ? { rooms: own(t.rooms, ids) } : {}) };
  const nt = obj(st.notion);   // pages Notion tenues par ses sessions (module « notion ») ; absent d'un pair plus ancien
  // Ses fiches de fonctionnalité : celles que tient une de ses sessions listées ici, avec ces seules sessions.
  const feats = nt && Array.isArray(nt.features) ? nt.features.map((f) => { const o = obj(f), h = o && Array.isArray(o.holders) ? o.holders.filter((x) => { const id = obj(x)?.sessionId; return typeof id === 'string' && ids.has(id); }) : []; return o && h.length ? { ...o, holders: h } : null; }).filter((f) => !!f) : [];
  const nf = nt ? obj(nt.followup) : null;         // pages de suivi de ses sessions ; absent sans base de suivi
  if (nt) out.notion = { enabled: nt.enabled, connected: nt.connected, sessions: own(nt.sessions, ids), ...(nf ? { followup: { on: nf.on === true, ...(nf.records === true ? { records: true } : {}), sessions: own(nf.sessions, ids) } } : {}), ...(feats.length ? { features: feats } : {}) };
  out.autoClose = own(st.autoClose, ids);
  if (obj(st.relaunchLater)) out.relaunchLater = own(st.relaunchLater, ids);   // absent d'un pair plus ancien
  if (obj(st.snoozed)) out.snoozed = own(st.snoozed, ids);                      // idem
  if (obj(st.autoLaunch)) out.autoLaunch = own(st.autoLaunch, ids);                // idem
  if (obj(st.folders)) out.folders = own(st.folders, ids);                      // dossiers de ses sessions (folders.ts) ; idem
  // Fermetures et relances de fond demandées là-bas (actions.ts) : la page suit celles qu'elle a demandées par le relais.
  // Pas filtrées par `ids` : une session fermée n'est plus dans la liste quand son résultat arrive.
  for (const k of ['closes', 'relaunches']) if (Array.isArray(st[k])) out[k] = (st[k] as unknown[]).filter((j) => { const o = obj(j); return !!o && typeof o.id === 'number' && typeof o.sessionId === 'string'; }).slice(0, MAX_JOBS);
  if (obj(st.lineage)) out.lineage = own(st.lineage, ids);                      // filiation de ses sessions (lineage.ts) : fille → mère
  const h = obj(st.handoffs);
  if (h) out.handoffs = {
    auto: (Array.isArray(h.auto) ? h.auto : []).filter((x) => typeof x === 'string' && ids.has(x)),
    jobs: (Array.isArray(h.jobs) ? h.jobs : []).filter((j) => { const o = obj(j); return !!o && (ids.has(o.from as string) || ids.has(o.to as string)); }),
  };
  return out;
}

/** Dernier relevé réussi d'un poste : quand (horloge de ce poste), combien de sessions, et le poste lui-même. */
export interface PeerLast { at: number; n: number; host: Record<string, unknown>; sessions: LastSession[] }
/** Une session au dernier relevé de son poste : de quoi la reconnaître, rien de plus. */
export interface LastSession { id: string; title: string; status: string; done: boolean; since: number }
const MAX_LAST_SESSIONS = 100;
/** Ce qu'on garde des sessions d'un poste pour les dire quand il ne répond plus : liste fermée de champs, textes bornés.
 *  Vaut pour les sessions lues (`peerSessions`) comme pour celles relues du dossier d'état. */
export function lastSessions(sessions: unknown): LastSession[] {
  const out: LastSession[] = [];
  for (const s of Array.isArray(sessions) ? sessions : []) {
    const r = obj(s), id = r && (typeof r.sessionId === 'string' ? r.sessionId : typeof r.id === 'string' ? r.id : '');
    if (!r || !id || id.length > 64) continue;
    const title = [r.title, r.name].find((t) => typeof t === 'string' && t.trim()) as string | undefined;
    const since = typeof r.statusSince === 'number' ? r.statusSince : typeof r.since === 'number' ? r.since : 0;
    out.push({ id, title: (title ?? '').trim().slice(0, 200), status: typeof r.status === 'string' ? r.status.slice(0, 20) : '', done: r.done === true, since: Number.isFinite(since) && since > 0 ? since : 0 });
    if (out.length >= MAX_LAST_SESSIONS) break;
  }
  return out;
}
/** Ce qu'on garde d'un poste (`peerHost`) pour le dire quand il ne répond plus : liste fermée, rien par session. */
export function lastHost(host: unknown): Record<string, unknown> {
  const h = obj(host), out: Record<string, unknown> = {};
  if (!h) return out;
  if (Array.isArray(h.quota)) out.quota = h.quota.filter((q) => obj(q) !== null).slice(0, MAX_ACCOUNTS);
  if (Array.isArray(h.accounts)) out.accounts = h.accounts;
  for (const k of ['vitals', 'vitalsLevels', 'server', 'claudeCode']) if (obj(h[k])) out[k] = h[k];
  return out;
}
/** Derniers relevés relus du dossier d'état : ceux des postes configurés, bien formés ; le reste est ignoré. */
export function parseLast(raw: unknown, names: readonly string[]): Map<string, PeerLast> {
  const out = new Map<string, PeerLast>(), all = obj(obj(raw)?.peers);
  if (all) for (const name of names) {
    const l = obj(all[name]);
    if (!l || typeof l.at !== 'number' || !Number.isFinite(l.at) || l.at <= 0) continue;
    out.set(name, { at: l.at, n: typeof l.n === 'number' && Number.isInteger(l.n) && l.n >= 0 ? l.n : 0, host: lastHost(l.host), sessions: lastSessions(l.sessions) });
  }
  return out;
}
/** Où les derniers relevés sont gardés entre deux démarrages ; une lecture ou une écriture en échec n'arrête rien. */
export interface PeerStore { read(): unknown; write(text: string): void }
const SAVE_MS = 10 * 60_000;   // tant qu'un poste répond, son dernier relevé est réécrit au plus toutes les 10 min

export interface PeerView {
  name: string;
  /** Lu il y a moins de 10 s, ou dernier relevé gardé (`stale`). */
  ok: boolean;
  /** Relevé gardé : la dernière lecture a échoué ou date de plus de 10 s, la dernière réussie de moins d'une minute.
   *  Les sessions et le poste sont ceux de ce relevé ; `error` et `since` disent l'échec en cours. Absent sinon. */
  stale?: true;
  /** Dernière lecture réussie (ms, horloge de ce poste) ; 0 : jamais depuis le démarrage. */
  at: number;
  error: string | null;
  /** Premier échec de la série en cours (ms, horloge de ce poste) ; 0 : joignable, ou pas interrogé ces 10 dernières s. */
  since: number;
  sessions: Record<string, unknown>[];
  /** Le poste et ce qu'il range par session (`peerHost`) ; null tant qu'il n'est pas lu. */
  host: Record<string, unknown> | null;
  /** Poste qui ne répond pas : son dernier relevé réussi (`lastHost`), s'il y en a un ; null quand il répond. */
  last: PeerLast | null;
}
export interface Forwarded { status: number; type: string; body: Buffer }
type FetchFn = (url: string, init: RequestInit) => Promise<Response>;
interface Slot { at: number; error: string | null; downAt: number; sessions: Record<string, unknown>[]; host: Record<string, unknown> | null; tried: number; busy: boolean; last: PeerLast | null;
  /** Découvert sur le tailnet (réglage `peerDiscovery`), pas nommé dans `peers`. */
  found: boolean }

export class Peers {
  /** Postes configurés, puis ceux découverts (`setDiscovered`). */
  names: string[];
  readonly #configured: string[];
  #raw: unknown = null;
  readonly #self: () => string | null;
  readonly #fetch: FetchFn;
  readonly #slots = new Map<string, Slot>();
  readonly #store: PeerStore | null;
  #demand = 0;
  #savedAt = 0;

  constructor(names: string[], selfOrigin: () => string | null, fetchFn: FetchFn = (u, i) => fetch(u, i), store: PeerStore | null = null, discovery = false) {
    this.names = names; this.#configured = [...names]; this.#self = selfOrigin; this.#fetch = fetchFn; this.#store = names.length || discovery ? store : null;
    let kept = new Map<string, PeerLast>();
    try { if (this.#store) { this.#raw = this.#store.read(); kept = parseLast(this.#raw, names); } } catch { /* pas de dernier relevé : rien à dire */ }
    for (const n of names) this.#slots.set(n, { at: 0, error: null, downAt: 0, sessions: [], host: null, tried: 0, busy: false, last: kept.get(n) ?? null, found: false });
  }
  /** Postes du même propriétaire vus sur le tailnet (relay.ts, `parseMachines`) : ils s'ajoutent à ceux de `peers`, dans
   *  la limite de MAX_PEERS. Un poste découvert qui n'a jamais répondu n'est pas montré (`view`) : il ne fait peut-être
   *  pas tourner ce serveur. Découvert puis disparu du tailnet : gardé s'il a déjà été lu (il est dit injoignable),
   *  retiré sinon. Les postes de `peers` ne bougent jamais. */
  setDiscovered(found: readonly string[]): void {
    const want = [...this.#configured];
    const add = (n: string): boolean => { if (want.includes(n)) return true; if (want.length >= MAX_PEERS) return false; want.push(n); return true; };
    for (const [n, s] of this.#slots) if (s.found && !found.includes(n) && !((s.at > 0 || s.last) && add(n))) this.#slots.delete(n);
    for (const n of found) {
      if (!PEER_NAME.test(n) || !add(n) || this.#slots.has(n)) continue;
      this.#slots.set(n, { at: 0, error: null, downAt: 0, sessions: [], host: null, tried: 0, busy: false, last: parseLast(this.#raw, [n]).get(n) ?? null, found: true });
    }
    for (const n of [...this.#slots.keys()]) if (!want.includes(n)) this.#slots.delete(n);
    this.names = want.filter((n) => this.#slots.has(n));
  }
  /** Écrit les derniers relevés connus. */
  #save(now: number): void {
    if (!this.#store) return;
    this.#savedAt = now;
    const peers: Record<string, PeerLast> = {};
    for (const [name, s] of this.#slots) if (s.last) peers[name] = s.last;
    try { this.#store.write(JSON.stringify({ v: 1, peers })); } catch { /* état seulement */ }
  }
  get enabled(): boolean { return this.names.length > 0; }
  has(name: string): boolean { return this.#slots.has(name); }

  /** Une page vient de lire l'état : les pairs sont lus pendant les 20 s qui suivent. */
  touch(now: number): void { this.#demand = now; }

  /** Lance les lectures dues. Ne bloque jamais : une lecture en cours n'est pas doublée. */
  tick(now: number): Promise<void>[] {
    if (!this.enabled || now - this.#demand > DEMAND_MS) return [];
    const runs: Promise<void>[] = [];
    for (const [name, s] of this.#slots) {
      if (s.busy || now - s.tried < (s.found && !s.at && !s.last ? FOUND_POLL_MS : POLL_MS)) continue;
      s.busy = true; s.tried = now;
      runs.push(this.#poll(name, s).finally(() => { s.busy = false; }));
    }
    return runs;
  }
  async #poll(name: string, s: Slot): Promise<void> {
    const origin = peerOrigin(name, this.#self());
    // Premier échec après une lecture réussie : le dernier relevé est écrit tout de suite, c'est lui qui sera montré.
    // Les sessions lues restent dans la case : `view` les sert encore HOLD_MS, puis plus du tout.
    const down = (error: string): void => { const first = !s.downAt && s.error === null && s.at > 0; s.error = error; if (!s.downAt) s.downAt = Date.now(); if (first) this.#save(Date.now()); };
    if (!origin) { down(this.#self() === null ? T('identité Tailscale de ce poste inconnue', 'Tailscale identity of this machine unknown') : T('nom de poste refusé', 'machine name refused')); return; }
    try {
      const r = await this.#fetch(`${origin}/api/state`, { headers: { [PEER_HEADER]: '1' }, signal: AbortSignal.timeout(POLL_TIMEOUT_MS), redirect: 'error' });
      if (!r.ok) { down(r.status === 403 ? T('accès refusé par ce poste (403)', 'access refused by that machine (403)') : T(`réponse ${r.status}`, `answer ${r.status}`)); return; }
      const now = Date.now(), st: unknown = await r.json();
      s.sessions = peerSessions(name, st, now); s.host = peerHost(st, new Set(s.sessions.map((x) => x.sessionId as string)), now);
      s.at = now; s.error = null; s.downAt = 0;
      s.last = { at: now, n: s.sessions.length, host: lastHost(s.host), sessions: lastSessions(s.sessions) };
      if (now - this.#savedAt > SAVE_MS) this.#save(now);
    } catch (e) { down(unreachable(e)); }
  }

  /** Un échec n'est dit que s'il vient d'être constaté : sans page ouverte, les pairs ne sont plus interrogés, et le
   *  dernier échec connu peut dater de plusieurs heures. */
  view(now: number): PeerView[] {
    // Découvert et jamais lu : pas montré — rien ne dit qu'il fait tourner ce serveur.
    return this.names.filter((name) => { const s = this.#slots.get(name)!; return !s.found || s.at > 0 || s.last !== null; }).map((name) => {
      const s = this.#slots.get(name)!; const fresh = s.at > 0 && now - s.at <= FRESH_MS && s.error === null;
      const held = !fresh && s.at > 0 && now - s.at <= HOLD_MS, ok = fresh || held;   // jamais lu : rien à garder
      const error = !fresh && now - s.tried <= FRESH_MS ? s.error : null;
      return { name, ok, ...(held ? { stale: true as const } : {}), at: s.at, error, since: error === null ? 0 : s.downAt, sessions: ok ? s.sessions : [], host: ok ? s.host : null, last: ok ? null : s.last };
    });
  }

  /** Relaie une requête vers un pair. L'appelant a déjà vérifié le nom, la route et le droit d'écrire. */
  async forward(name: string, op: string, method: 'GET' | 'POST', query: string, body: string, lang: string | undefined, hand = false, timeoutMs = method === 'POST' ? WRITE_TIMEOUT_MS : READ_TIMEOUT_MS): Promise<Forwarded> {
    const fail = (status: number, error: string): Forwarded => ({ status, type: 'application/json; charset=utf-8', body: Buffer.from(JSON.stringify({ error })) });
    const origin = peerOrigin(name, this.#self());
    if (!origin) return fail(502, T('poste injoignable : identité Tailscale inconnue', 'machine unreachable: Tailscale identity unknown'));
    const headers: Record<string, string> = { [PEER_HEADER]: '1' };
    if (lang) headers['x-sd-lang'] = lang;
    // Demande tapée dans la page de ce poste : le pair la laisse passer pendant un redémarrage prévu (reboot-planned.ts).
    if (hand && method === 'POST') headers[HAND_HEADER] = '1';
    // Écriture : le pair n'accepte une action à distance que si elle porte SON origine (http.ts, writeOk).
    if (method === 'POST') { headers.origin = origin; headers['content-type'] = 'application/json'; }
    try {
      const r = await this.#fetch(`${origin}/api/${op}${query ? `?${query}` : ''}`, { method, headers, ...(method === 'POST' ? { body } : {}),
        signal: AbortSignal.timeout(timeoutMs), redirect: 'error' });
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length > MAX_ANSWER) return fail(502, T('réponse du poste trop grosse', 'answer from the machine too large'));
      return { status: r.status, type: r.headers.get('content-type') ?? 'application/json; charset=utf-8', body: buf };
    } catch (e) { return fail(502, T(`poste « ${name} » injoignable : ${unreachable(e)}`, `machine "${name}" unreachable: ${unreachable(e)}`)); }
  }

  /** Dépose un fichier chez un pair (son `/api/upload`) : le chemin qu'IL lui a donné, ou la raison de l'échec. */
  async upload(name: string, fileName: string, data: Uint8Array): Promise<{ path: string } | { error: string }> {
    const origin = peerOrigin(name, this.#self());
    if (!origin) return { error: T('poste injoignable : identité Tailscale inconnue', 'machine unreachable: Tailscale identity unknown') };
    try {
      const r = await this.#fetch(`${origin}/api/upload`, { method: 'POST', body: data as BodyInit, signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS), redirect: 'error',
        headers: { [PEER_HEADER]: '1', origin, 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(fileName) } });
      const j = await r.json().catch(() => ({})) as { path?: unknown; error?: unknown };
      if (r.ok && typeof j.path === 'string' && j.path) return { path: j.path };
      return { error: typeof j.error === 'string' && j.error ? j.error : T(`réponse ${r.status}`, `answer ${r.status}`) };
    } catch (e) { return { error: T(`poste « ${name} » injoignable : ${unreachable(e)}`, `machine "${name}" unreachable: ${unreachable(e)}`) }; }
  }
}

/** Recopie vers un pair des pièces jointes déposées sur ce poste : `{ files: [{ from, to }] }`, `to` étant le chemin
 *  chez le pair. Tout ou rien pour l'appelant : au premier refus, l'erreur seule (une pièce déjà recopiée reste chez le
 *  pair, purgée avec ses dépôts). Un chemin hors du dossier des dépôts n'est jamais lu. */
export async function attachToPeer(peers: Pick<Peers, 'upload'>, name: string, paths: unknown, uploadDir: string | null,
  read: (path: string) => Promise<Uint8Array> = (p) => readFile(p)): Promise<{ status: number; body: Record<string, unknown> }> {
  const bad = (status: number, error: string): { status: number; body: Record<string, unknown> } => ({ status, body: { error } });
  if (!Array.isArray(paths) || !paths.length || paths.length > MAX_ATTACH) return bad(400, T('pièces jointes : liste invalide', 'attachments: invalid list'));
  const files: { from: string; to: string }[] = [];
  for (const p of paths as unknown[]) {
    const fileName = uploadedName(p, uploadDir);
    if (fileName === null) return bad(400, T('pièce jointe inconnue de ce poste', 'attachment unknown to this machine'));
    let data: Uint8Array;
    try { data = await read(p as string); } catch { return bad(404, T(`pièce jointe « ${fileName} » introuvable sur ce poste (purgée ?)`, `attachment "${fileName}" not found on this machine (purged?)`)); }
    if (!data.length || data.length > MAX_UPLOAD) return bad(413, T(`pièce jointe « ${fileName} » vide ou trop grosse`, `attachment "${fileName}" empty or too large`));
    const r = await peers.upload(name, fileName, data);
    if ('error' in r) return bad(502, T(`« ${fileName} » non recopiée : ${r.error}`, `"${fileName}" not copied: ${r.error}`));
    files.push({ from: p as string, to: r.path });
  }
  return { status: 200, body: { files } };
}

function unreachable(e: unknown): string {
  const err = e as { name?: string; message?: string; cause?: { code?: string } };
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError') return T('pas de réponse', 'no answer');
  return err?.cause?.code ?? err?.message ?? T('injoignable', 'unreachable');
}
