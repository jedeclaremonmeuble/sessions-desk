// MODULE « tracking » — les tableaux de suivi de ce qu'une session a livré : par quels indicateurs on saura si la
// fonctionnalité marche, et le lien vers le tableau qui les suit. Montrés dans sa fiche et signalés sur sa ligne.
// Le serveur ne sait rien de l'outil de tableaux et ne l'appelle jamais : il lance une commande du poste, déclarée
// dans la configuration, les sessions ouvertes sur son entrée, et lit ce qu'elle écrit sur sa sortie :
//   "modules": { "tracking": { "command": ["python", "C:\\outils\\suivi.py"], "everyMinutes": 10 } }
//
// ENTRÉE (JSON, une ligne) : les sessions du module « flags » (flags.ts), et une liste de demandes PROPRE à ce module :
//   { "sessions": [ { "id": "…", "cwd": "C:\\depot", "workDir": "C:\\depot\\.claude\\worktrees\\x", "branch": "feat/x",
//                     "pr": 42, "prUrl": "https://github.com/acme/app/pull/42", "prState": "MERGED",
//                     "ticket": "111111" } ],
//     "tickets": [ "111111", "222222" ] }
// - tickets : TOUTES les demandes du lanceur que la page liste (module « launcher »), y compris celles en production
//   et celles closes encore listées — c'est après la livraison qu'un tableau de suivi sert —, les plus récentes
//   d'abord, MAX_TICKETS au plus ; vide sans lanceur, ou tant que personne n'a ouvert la page. Le module « flags »,
//   lui, ne reçoit que les demandes ni closes ni en production.
//
// CONTRAT de la sortie (JSON) :
//   { "boards": [ { "id": "612", "title": "Relances — suivi", "url": "https://tableaux.example.com/dashboard/612",
//                   "state": "live",
//                   "kpis": [ { "name": "Relances envoyées par jour", "why": "zéro envoi = la fonctionnalité ne tourne pas",
//                               "target": "au moins 5 par jour ouvré" } ],
//                   "since": "2026-12-01T10:15:00Z", "pr": 42,
//                   "next": { "text": "PR #57 du tableau à relire et merger", "url": "https://github.com/acme/app/pull/57" } } ],
//     "sessions": [ { "id": "…", "boards": ["612"] } ],
//     "tickets":  [ { "id": "111111", "boards": ["612"] } ] }
// - boards[].id et title : obligatoires ; url : http(s) seulement, sinon vide (le tableau est montré sans lien) ;
// - state : live (publié), proposed (indicateurs proposés, pas encore de tableau), drafting (en préparation), review
//   (en relecture) ; toute autre valeur est gardée telle quelle et montrée en gris ;
// - kpis : MAX_KPIS au plus, `name` obligatoire, `why` (ce que l'indicateur dit) et `target` (la cible) facultatifs ;
// - since : depuis quand le tableau est dans cet état — date ISO ou secondes epoch, facultative ; pr : entier, facultatif ;
// - next : facultatif, ce qui reste à faire pour que le tableau avance (un tableau en préparation qui attend le merge
//   de sa PR, par exemple) — `text` obligatoire, `url` http(s) seulement, sinon vide (montré sans lien) ;
// - sessions[] / tickets[] : `boards` est une liste d'ids ; un id qui ne figure pas dans `boards` est ignoré.
//
// Une passe toutes les `everyMinutes` (10 par défaut), détachée : la boucle d'état n'attend rien. Une commande qui
// échoue ou dont la sortie ne se lit pas garde le dernier relevé, qui vieillit (`at`) et porte `error`.
// LECTURE SEULE : rien ici ne crée ni ne modifie un tableau.
import { execFile } from 'node:child_process';
import type { FlagsSession } from './flags.ts';

const TIMEOUT_MS = 60_000;
const MAX_BOARDS = 200, MAX_KPIS = 12, MAX_PER_OWNER = 8;
export const DEFAULT_EVERY_MIN = 10;
/** Demandes du lanceur passées à la commande, livrées et closes comprises : elle peut coûter un appel par demande. */
export const MAX_TICKETS = 60;
const SESSION_ID = /^[A-Za-z0-9-]{8,64}$/, TICKET_ID = /^[A-Za-z0-9-]{1,40}$/;
const HTTP_URL = /^https?:\/\/[^\s"'<>]+$/i;

export interface TrackingKpi { name: string; why: string; target: string }
/** Ce qui reste à faire pour que le tableau avance, et où le faire ; `url` vide : montré sans lien. */
export interface TrackingNext { text: string; url: string }
/** Un tableau de suivi, tel que la fiche le montre ; `since` en millisecondes, null sans date. */
export interface TrackingBoard { id: string; title: string; url: string; state: string; kpis: TrackingKpi[]; since: number | null; pr: number | null; next: TrackingNext | null }
/** Ce qu'une session porte dans l'état (`sessions[].tracking`) : ses tableaux, l'heure du relevé, et s'il a échoué depuis. */
export interface SessionTracking { at: number; error: boolean; list: TrackingBoard[] }
export interface TrackingModule { command: string[]; everyMinutes: number }
/** Ce que la commande reçoit d'une session : la même chose que celle du module « flags » (seule la liste des demandes diffère). */
export type TrackingSession = FlagsSession;

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : null);
const text = (v: unknown, max: number): string => (typeof v === 'string' || typeof v === 'number' ? String(v).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max) : '');

/** `modules.tracking` : une commande (programme puis arguments, 20 chaînes au plus, sans saut de ligne) et sa période
 *  en minutes (1 à 1440, 10 par défaut) ; null si la commande manque ou est mal décrite. */
export function parseTracking(v: unknown): TrackingModule | null {
  const o = obj(v); const c = o?.command;
  if (!Array.isArray(c) || !c.length || c.length > 20) return null;
  if (!c.every((a) => typeof a === 'string' && a.length > 0 && a.length <= 400 && !/[\r\n]/.test(a)) || !(c[0] as string).trim()) return null;
  const e = o!.everyMinutes;
  return { command: c as string[], everyMinutes: typeof e === 'number' && Number.isFinite(e) && e >= 1 && e <= 1440 ? e : DEFAULT_EVERY_MIN };
}

/** Une date ISO, ou des secondes epoch → millisecondes ; null si elle ne se lit pas. */
function when(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? Math.round(v * 1000) : null;
  if (typeof v !== 'string' || !v.trim()) return null;
  const t = Date.parse(v); return Number.isFinite(t) && t > 0 ? t : null;
}

function readKpis(v: unknown): TrackingKpi[] {
  const kpis: TrackingKpi[] = [];
  for (const x of Array.isArray(v) ? v : []) {
    const k = obj(x); const name = k ? text(k.name, 160) : '';
    if (!k || !name) continue;
    kpis.push({ name, why: text(k.why, 300), target: text(k.target, 160) });
    if (kpis.length >= MAX_KPIS) break;
  }
  return kpis;
}

/** `next` d'un tableau → { text, url } ; null sans texte. */
function readNext(v: unknown): TrackingNext | null {
  const n = obj(v); const t = n ? text(n.text, 200) : '';
  if (!n || !t) return null;
  const url = text(n.url, 300);
  return { text: t, url: HTTP_URL.test(url) ? url : '' };
}

/** Ce que la commande a rendu, par session et par demande du lanceur. */
export interface TrackingRead { sessions: Map<string, TrackingBoard[]>; tickets: Map<string, TrackingBoard[]> }

/** Pur : la sortie de la commande → les tableaux de chaque session et de chaque demande passées ; null si ce n'est
 *  pas le contrat. Une entrée mal écrite est ignorée sans éteindre les autres ; une entrée sans tableau n'est pas gardée. */
export function readTracking(out: string, asked: ReadonlySet<string>, askedTickets: ReadonlySet<string> = new Set()): TrackingRead | null {
  let j: unknown; try { j = JSON.parse(out.charCodeAt(0) === 0xfeff ? out.slice(1) : out); } catch { return null; }
  const root = obj(j); if (!root || !Array.isArray(root.boards)) return null;
  const boards = new Map<string, TrackingBoard>();
  for (const x of root.boards) {
    const b = obj(x); const id = b ? text(b.id, 60) : '', title = b ? text(b.title, 200) : '';
    if (!b || !id || !title || boards.has(id)) continue;
    const url = text(b.url, 300), pr = b.pr;
    boards.set(id, { id, title, url: HTTP_URL.test(url) ? url : '', state: text(b.state, 20).toLowerCase(), kpis: readKpis(b.kpis),
      since: when(b.since), pr: typeof pr === 'number' && Number.isInteger(pr) && pr > 0 ? pr : null, next: readNext(b.next) });
    if (boards.size >= MAX_BOARDS) break;
  }
  return { sessions: readOwners(root.sessions, boards, SESSION_ID, asked), tickets: readOwners(root.tickets, boards, TICKET_ID, askedTickets) };
}

function readOwners(v: unknown, boards: ReadonlyMap<string, TrackingBoard>, shape: RegExp, asked: ReadonlySet<string>): Map<string, TrackingBoard[]> {
  const owners = new Map<string, TrackingBoard[]>();
  for (const x of Array.isArray(v) ? v : []) {
    const s = obj(x); const id = s ? text(s.id, 64) : '';
    if (!s || !shape.test(id) || !asked.has(id) || owners.has(id)) continue;
    const list: TrackingBoard[] = [];
    for (const y of Array.isArray(s.boards) ? s.boards : []) {
      const board = boards.get(text(y, 60));
      if (!board || list.includes(board)) continue;
      list.push(board);
      if (list.length >= MAX_PER_OWNER) break;
    }
    if (list.length) owners.set(id, list);
  }
  return owners;
}

/** Lance la commande, les sessions sur son entrée ; rend sa sortie, ou null si elle échoue. */
export type TrackingRunner = (command: string[], input: string) => Promise<string | null>;
const runner: TrackingRunner = (command, input) => new Promise((ok) => {
  try {
    const p = execFile(command[0]!, command.slice(1), { windowsHide: true, timeout: TIMEOUT_MS, maxBuffer: 4 << 20, encoding: 'utf8' }, (err, stdout) => ok(err ? null : stdout));
    p.stdin?.on('error', () => { /* commande partie sans lire son entrée */ });
    p.stdin?.end(input);
  } catch { ok(null); }
});

export class TrackingProbe {
  readonly #run: TrackingRunner;
  #sessions = new Map<string, TrackingBoard[]>();
  #tickets = new Map<string, TrackingBoard[]>();
  #at = 0; #error = false;
  #started = 0; #running = false; #source = '';

  constructor(run: TrackingRunner = runner) { this.#run = run; }

  /** Les tableaux de la session, tels que lus au dernier relevé réussi ; null sans tableau, ou avant le premier relevé. */
  of(sessionId: string): SessionTracking | null {
    const list = this.#sessions.get(sessionId);
    return list ? { at: this.#at, error: this.#error, list } : null;
  }

  /** Les tableaux d'une demande du lanceur ; null sans tableau, ou avant le premier relevé. */
  ofTicket(id: string): SessionTracking | null {
    const list = this.#tickets.get(id);
    return list ? { at: this.#at, error: this.#error, list } : null;
  }

  /** Appelée par la boucle d'état : une passe détachée par période, jamais deux à la fois, ne lève jamais. */
  maybeRun(now: number, sessions: TrackingSession[], mod: TrackingModule, tickets: string[] = []): void {
    if (this.#running) return;
    // La commande a changé (réglage relu à chaud) : ce qu'elle a lu ne vaut plus.
    const source = JSON.stringify(mod.command); if (source !== this.#source) { this.clear(); this.#source = source; }
    if (this.#started && now - this.#started < mod.everyMinutes * 60_000) return;
    this.#started = now; this.#running = true;
    void this.pass(mod.command, sessions, now, tickets.slice(0, MAX_TICKETS)).catch(() => { this.#error = true; }).finally(() => { this.#running = false; });
  }

  /** Module éteint : plus rien n'est porté. */
  clear(): void { this.#sessions = new Map(); this.#tickets = new Map(); this.#at = 0; this.#error = false; this.#started = 0; this.#source = ''; }

  /** Une passe ; un échec ou une sortie illisible garde le relevé précédent et le marque `error`. */
  async pass(command: string[], sessions: TrackingSession[], now: number, tickets: string[] = []): Promise<void> {
    const out = await this.#run(command, JSON.stringify({ sessions, tickets }));
    const read = out === null ? null : readTracking(out, new Set(sessions.map((s) => s.id)), new Set(tickets));
    if (!read) { this.#error = true; return; }
    this.#sessions = read.sessions; this.#tickets = read.tickets; this.#at = now; this.#error = false;
  }
}
