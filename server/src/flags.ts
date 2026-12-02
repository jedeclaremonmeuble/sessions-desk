// MODULE « flags » — l'état des feature flags qu'une session concerne (un interrupteur tenu par un autre outil, dont
// dépend l'effet du code qu'elle livre), montré dans sa fiche et signalé sur sa ligne.
// Le serveur ne sait rien de l'outil de flags et ne l'appelle jamais : il lance une commande du poste, déclarée dans
// la configuration, les sessions ouvertes sur son entrée, et lit ce qu'elle écrit sur sa sortie :
//   "modules": { "flags": { "command": ["python", "C:\\outils\\flags.py"], "everyMinutes": 5 } }
//
// ENTRÉE (JSON, une ligne) :
//   { "sessions": [ { "id": "…", "cwd": "C:\\depot", "workDir": "C:\\depot\\.claude\\worktrees\\x", "branch": "feat/x",
//                     "pr": 42, "prUrl": "https://github.com/acme/app/pull/42", "prState": "OPEN",
//                     "ticket": "111111" } ],
//     "tickets": [ "111111", "222222" ] }
// - workDir : le worktree de travail (null : aucun) ; branch, pr, prUrl, prState, ticket : null quand le serveur
//   ne les connaît pas. prUrl nomme le dépôt de la pull request, qui n'est pas toujours celui du dossier de la session.
//   C'est la commande qui sait reconnaître les flags d'une branche : cela dépend du dépôt ;
// - tickets : les demandes du lanceur que la page liste et qui ne sont pas closes (module « launcher »), les plus
//   récentes d'abord, MAX_TICKETS au plus ; vide sans lanceur, ou tant que personne n'a ouvert la page.
//
// CONTRAT de la sortie (JSON) :
//   { "flags": [ { "name": "mon-flag", "url": "https://flags.example.com/mon-flag", "missing": false,
//       "envs": [ { "name": "dev",  "state": "on" },
//                 { "name": "prod", "state": "partial", "detail": "10 %", "restrictions": ["userId parmi a, b"] } ] } ],
//     "sessions": [ { "id": "…", "flags": [ { "name": "mon-flag", "why": ["created", "plan"] } ] } ],
//     "tickets": [ { "id": "111111", "flags": [ { "name": "mon-flag", "why": ["diagnostic"] } ] } ] }
// - flags[].kind : "setting" pour un RÉGLAGE de configuration que la livraison exige (une valeur tenue par un autre
//   outil, à poser dans chaque environnement) ; absent ou autre : un feature flag. Un réglage a les états set (posé),
//   unset (absent), differs (posé avec une autre valeur que celle annoncée) ; `label` le nomme en clair (facultatif),
//   `detail` dit la valeur lue. La ligne de la session le signale tant qu'il n'est pas posé après le merge ;
// - flags[].name : obligatoire ; missing : l'outil ne connaît pas ce flag (le code qui le lit obtient « éteint ») ;
// - envs[].state : on, off, partial ; toute autre valeur est gardée telle quelle et montrée en gris (« inconnu ») ;
// - sessions[].flags[].why : pourquoi le flag est rattaché à la session — created (la branche le déclare), touched
//   (le diff le lit ou le modifie), plan (la pull request l'annonce), ticket (le ticket le porte), diagnostic (la
//   conclusion du diagnostic le nomme). Une autre valeur est montrée telle quelle. Un flag cité sans figurer dans
//   `flags` est ignoré ; tickets[] : même forme que sessions[], facultatif.
//
// Une passe toutes les `everyMinutes` (5 par défaut), détachée : la boucle d'état n'attend rien. Une commande qui
// échoue ou dont la sortie ne se lit pas garde le dernier relevé, qui vieillit (`at`) et porte `error`.
// LECTURE SEULE : rien ici ne crée, n'allume ni n'éteint un flag.
import { execFile } from 'node:child_process';

const TIMEOUT_MS = 60_000;
const MAX_FLAGS = 200, MAX_ENVS = 6, MAX_RESTRICTIONS = 8, MAX_PER_SESSION = 12, MAX_WHY = 6;
/** Demandes du lanceur passées à la commande : elle peut coûter un appel par demande. */
export const MAX_TICKETS = 30;
export const DEFAULT_EVERY_MIN = 5;
const SESSION_ID = /^[A-Za-z0-9-]{8,64}$/, TICKET_ID = /^[A-Za-z0-9-]{1,40}$/;
const HTTP_URL = /^https?:\/\/[^\s"'<>]+$/i;

export interface FlagEnv { name: string; state: string; detail: string; restrictions: string[] }
/** Un flag d'une session, tel que sa fiche le montre. */
export interface SessionFlag { name: string; url: string; missing: boolean; envs: FlagEnv[]; why: string[]; kind?: 'setting'; label?: string }
/** Ce qu'une session porte dans l'état (`sessions[].flags`) : ses flags, l'heure du relevé, et s'il a échoué depuis. */
export interface SessionFlags { at: number; error: boolean; list: SessionFlag[] }
export interface FlagsModule { command: string[]; everyMinutes: number }
/** Ce que la commande reçoit d'une session. */
export interface FlagsSession { id: string; cwd: string | null; workDir: string | null; branch: string | null; pr: number | null; prUrl: string | null; prState: string | null; ticket: string | null }

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : null);
const text = (v: unknown, max: number): string => (typeof v === 'string' || typeof v === 'number' ? String(v).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max) : '');

/** `modules.flags` : une commande (programme puis arguments, 20 chaînes au plus, sans saut de ligne) et sa période en
 *  minutes (1 à 1440, 5 par défaut) ; null si la commande manque ou est mal décrite. */
export function parseFlags(v: unknown): FlagsModule | null {
  const o = obj(v); const c = o?.command;
  if (!Array.isArray(c) || !c.length || c.length > 20) return null;
  if (!c.every((a) => typeof a === 'string' && a.length > 0 && a.length <= 400 && !/[\r\n]/.test(a)) || !(c[0] as string).trim()) return null;
  const e = o!.everyMinutes;
  return { command: c as string[], everyMinutes: typeof e === 'number' && Number.isFinite(e) && e >= 1 && e <= 1440 ? e : DEFAULT_EVERY_MIN };
}

function readEnvs(v: unknown): FlagEnv[] {
  const envs: FlagEnv[] = [], seen = new Set<string>();
  for (const x of Array.isArray(v) ? v : []) {
    const e = obj(x); const name = e ? text(e.name, 20) : '';
    if (!e || !name || seen.has(name)) continue;
    seen.add(name);
    const restrictions = (Array.isArray(e.restrictions) ? e.restrictions : []).map((r) => text(r, 160)).filter(Boolean).slice(0, MAX_RESTRICTIONS);
    envs.push({ name, state: text(e.state, 20).toLowerCase(), detail: text(e.detail, 80), restrictions });
    if (envs.length >= MAX_ENVS) break;
  }
  return envs;
}

/** Ce que la commande a rendu, par session et par demande du lanceur. */
export interface FlagsRead { sessions: Map<string, SessionFlag[]>; tickets: Map<string, SessionFlag[]> }

/** Pur : la sortie de la commande → les flags de chaque session et de chaque demande passées ; null si ce n'est pas
 *  le contrat. Une entrée mal écrite est ignorée sans éteindre les autres ; une entrée sans flag n'est pas gardée. */
export function readFlags(out: string, asked: ReadonlySet<string>, askedTickets: ReadonlySet<string> = new Set()): FlagsRead | null {
  let j: unknown; try { j = JSON.parse(out.charCodeAt(0) === 0xfeff ? out.slice(1) : out); } catch { return null; }
  const root = obj(j); if (!root || !Array.isArray(root.flags)) return null;
  const flags = new Map<string, Omit<SessionFlag, 'why'>>();
  for (const x of root.flags) {
    const f = obj(x); const name = f ? text(f.name, 100) : '';
    if (!f || !name || flags.has(name)) continue;
    const url = text(f.url, 300);
    const label = text(f.label, 120);
    flags.set(name, { name, url: HTTP_URL.test(url) ? url : '', missing: f.missing === true, envs: readEnvs(f.envs),
      ...(f.kind === 'setting' ? { kind: 'setting' as const, ...(label ? { label } : {}) } : {}) });
    if (flags.size >= MAX_FLAGS) break;
  }
  return { sessions: readOwners(root.sessions, flags, SESSION_ID, asked), tickets: readOwners(root.tickets, flags, TICKET_ID, askedTickets) };
}

function readOwners(v: unknown, flags: ReadonlyMap<string, Omit<SessionFlag, 'why'>>, shape: RegExp, asked: ReadonlySet<string>): Map<string, SessionFlag[]> {
  const owners = new Map<string, SessionFlag[]>();
  for (const x of Array.isArray(v) ? v : []) {
    const s = obj(x); const id = s ? text(s.id, 64) : '';
    if (!s || !shape.test(id) || !asked.has(id) || owners.has(id)) continue;
    const list: SessionFlag[] = [];
    for (const y of Array.isArray(s.flags) ? s.flags : []) {
      const r = obj(y); const flag = r ? flags.get(text(r.name, 100)) : undefined;
      if (!r || !flag || list.some((l) => l.name === flag.name)) continue;
      const why = [...new Set((Array.isArray(r.why) ? r.why : []).map((w) => text(w, 20).toLowerCase()).filter(Boolean))].slice(0, MAX_WHY);
      list.push({ ...flag, why });
      if (list.length >= MAX_PER_SESSION) break;
    }
    if (list.length) owners.set(id, list);
  }
  return owners;
}

/** Lance la commande, les sessions sur son entrée ; rend sa sortie, ou null si elle échoue. */
export type FlagsRunner = (command: string[], input: string) => Promise<string | null>;
const runner: FlagsRunner = (command, input) => new Promise((ok) => {
  try {
    const p = execFile(command[0]!, command.slice(1), { windowsHide: true, timeout: TIMEOUT_MS, maxBuffer: 4 << 20, encoding: 'utf8' }, (err, stdout) => ok(err ? null : stdout));
    p.stdin?.on('error', () => { /* commande partie sans lire son entrée */ });
    p.stdin?.end(input);
  } catch { ok(null); }
});

export class FlagsProbe {
  readonly #run: FlagsRunner;
  #sessions = new Map<string, SessionFlag[]>();
  #tickets = new Map<string, SessionFlag[]>();
  #at = 0; #error = false;
  #started = 0; #running = false; #source = '';

  constructor(run: FlagsRunner = runner) { this.#run = run; }

  /** Les flags de la session, tels que lus au dernier relevé réussi ; null sans flag, ou avant le premier relevé. */
  of(sessionId: string): SessionFlags | null {
    const list = this.#sessions.get(sessionId);
    return list ? { at: this.#at, error: this.#error, list } : null;
  }

  /** Les flags d'une demande du lanceur ; null sans flag, ou avant le premier relevé. */
  ofTicket(id: string): SessionFlags | null {
    const list = this.#tickets.get(id);
    return list ? { at: this.#at, error: this.#error, list } : null;
  }

  /** Appelée par la boucle d'état : une passe détachée par période, jamais deux à la fois, ne lève jamais. */
  maybeRun(now: number, sessions: FlagsSession[], mod: FlagsModule, tickets: string[] = []): void {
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
  async pass(command: string[], sessions: FlagsSession[], now: number, tickets: string[] = []): Promise<void> {
    const out = await this.#run(command, JSON.stringify({ sessions, tickets }));
    const read = out === null ? null : readFlags(out, new Set(sessions.map((s) => s.id)), new Set(tickets));
    if (!read) { this.#error = true; return; }
    this.#sessions = read.sessions; this.#tickets = read.tickets; this.#at = now; this.#error = false;
  }
}
