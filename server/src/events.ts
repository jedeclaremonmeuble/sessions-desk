// MODULE « events » — une commande du poste lancée quand le serveur notifie : une session attend une réponse, un long
// tour est terminé, une passation, une alerte d'un module… Les mêmes moments que la notification du bureau, avec les
// mêmes délais (`delays`) : ce qui prévient le bureau peut ainsi prévenir un téléphone, page fermée.
// Le serveur ne sait rien de la destination : il lance une commande déclarée dans la configuration, c'est elle qui
// envoie (messagerie, service de notification, journal…) :
//   "modules": { "events": [ { "label": "Téléphone", "on": ["waiting", "done"], "command": ["node", "C:\\outils\\prevenir.mjs"] } ] }
//
// CONTRAT — la commande est lancée SANS shell, une fois par événement, et reçoit l'événement :
// - sur son entrée standard, en JSON :
//     { "kind": "waiting", "at": 1795453394000, "title": "Refonte du panier attend une réponse", "text": "…",
//       "sessionId": "…", "url": "http://localhost:8765/?sel=…", "remoteUrl": "https://poste.example.ts.net/?sel=…",
//       "machine": "poste" }
// - et dans son environnement : SD_EVENT_KIND, SD_EVENT_TITLE, SD_EVENT_TEXT, SD_EVENT_SESSION_ID, SD_EVENT_URL
//   (l'adresse distante quand il y en a une, sinon la locale) — de quoi écrire un script d'une ligne.
// Jamais dans ses arguments : le texte vient de ce qu'une session a écrit.
// - sorte `aidlc` — le plan d'une session avance (module « aidlc », aidlc.ts) : pas une notification du bureau, une
//   ligne de la page seulement. L'événement porte alors `ticket` (la référence du sujet de la session, module
//   « tickets » ; absent sans ticket — aussi dans SD_EVENT_TICKET) et `aidlc` :
//     { "step": "phase", "label": "AI-DLC", "intent": "261128-mon-sujet", "project": "…", "scope": "…", "plan": "…",
//       "phase": "inception", "done": 5, "total": 8, "files": [ { "path": "…", "stage": "…", "questions": false } ] }
//   `step` : start (le travail commence), phase (`phase` est terminée), end (le plan est terminé) ; `files` : les
//   livrables de la phase terminée (`end` : tous ; `start` : aucun).
// - `on` : les sortes d'événement voulues (KINDS) ; absente ou vide : toutes.
// - 30 s au plus par lancement ; QUATRE lancements en cours au plus, les suivants sont abandonnés (une rafale ne noie
//   pas le poste). Rien n'est attendu par la boucle d'état.
// - Un échec (code de sortie, délai, programme introuvable) est gardé et montré dans la page (notification sans toast,
//   une par série d'échecs) ; il ne relance rien.
import { execFile } from 'node:child_process';

const TIMEOUT_MS = 30_000;
export const MAX_ENTRIES = 8, MAX_RUNNING = 4;
/** Les sortes de notification du serveur (`Watch.notify`). `event` — l'échec d'une de ces commandes — n'en fait pas
 *  partie : une commande en échec ne se relance pas elle-même. */
export const KINDS = ['waiting', 'done', 'launch', 'handoff', 'team', 'deploy', 'automation', 'launcher', 'connection', 'aidlc', 'point', 'environment', 'reply', 'call', 'headless', 'claude'] as const;
export type EventKind = (typeof KINDS)[number];

export interface EventEntry { label: string; on: EventKind[]; command: string[] }
export interface SdEvent {
  kind: string; at: number; title: string; text: string; sessionId: string | null;
  url: string; remoteUrl: string | null; machine: string;
  /** Référence du ticket du sujet (sorte `aidlc`). */
  ticket?: string;
  /** Jalon du plan d'une session (sorte `aidlc`). */
  aidlc?: AidlcEvent;
}
export interface AidlcEvent {
  step: 'start' | 'phase' | 'end'; label: string; intent: string; project: string; scope: string; plan: string;
  phase: string; done: number; total: number; files: { path: string; stage: string; questions: boolean }[];
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : null);
const okCommand = (c: unknown): c is string[] => Array.isArray(c) && c.length > 0 && c.length <= 20
  && c.every((a) => typeof a === 'string' && a.length > 0 && a.length <= 400 && !/[\r\n]/.test(a)) && (c[0] as string).trim() !== '';

/** `modules.events` : une liste d'entrées (8 au plus). Une entrée sans commande valable, ou dont `on` nomme une sorte
 *  inconnue, est ignorée — jamais élargie à « toutes ». */
export function parseEvents(v: unknown): EventEntry[] {
  if (!Array.isArray(v)) return [];
  const out: EventEntry[] = [];
  for (const x of v) {
    const o = obj(x); if (!o || !okCommand(o.command)) continue;
    let on: EventKind[] = [];
    if (o.on !== undefined) {
      if (!Array.isArray(o.on) || !o.on.every((k) => (KINDS as readonly unknown[]).includes(k))) continue;
      on = [...new Set(o.on as EventKind[])];
    }
    const label = typeof o.label === 'string' ? o.label.replace(/[\r\n]+/g, ' ').trim().slice(0, 40) : '';
    out.push({ label: label || o.command[0]!.replace(/^.*[\\/]/, '').slice(0, 40), on, command: o.command });
    if (out.length >= MAX_ENTRIES) break;
  }
  return out;
}

/** Pur : les entrées que cet événement déclenche. */
export const matching = (entries: EventEntry[], kind: string): EventEntry[] =>
  entries.filter((e) => (KINDS as readonly string[]).includes(kind) && (!e.on.length || (e.on as string[]).includes(kind)));

/** Pur : ce que la commande reçoit dans son environnement. */
export function eventEnv(e: SdEvent): Record<string, string> {
  return { SD_EVENT_KIND: e.kind, SD_EVENT_TITLE: e.title, SD_EVENT_TEXT: e.text, SD_EVENT_SESSION_ID: e.sessionId ?? '', SD_EVENT_URL: e.remoteUrl ?? e.url, ...(e.ticket ? { SD_EVENT_TICKET: e.ticket } : {}) };
}

/** Lance la commande avec l'événement ; rend null si elle a réussi, sinon la raison en quelques mots. */
export type EventRunner = (command: string[], stdin: string, env: Record<string, string>) => Promise<string | null>;
const runner: EventRunner = (command, stdin, env) => new Promise((ok) => {
  try {
    const p = execFile(command[0]!, command.slice(1), { windowsHide: true, timeout: TIMEOUT_MS, maxBuffer: 1 << 20, encoding: 'utf8', env: { ...process.env, ...env } },
      (err, _out, stderr) => {
        if (!err) return ok(null);
        const e = err as NodeJS.ErrnoException & { killed?: boolean; code?: unknown };
        const why = e.killed ? `${TIMEOUT_MS / 1000} s` : e.code === 'ENOENT' ? 'ENOENT' : `exit ${String(e.code ?? '?')}`;
        const last = String(stderr ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).pop() ?? '';
        ok(last ? `${why} — ${last.slice(0, 160)}` : why);
      });
    p.stdin?.on('error', () => { /* commande qui ne lit pas son entrée */ });
    p.stdin?.end(stdin);
  } catch (e) { ok((e as Error).message.slice(0, 160)); }
});

export class EventCommands {
  readonly #run: EventRunner;
  /** Rapporte un échec (première fois d'une série) : (étiquette de l'entrée, raison). */
  readonly #failed: (label: string, why: string) => void;
  #running = 0;
  /** Entrées dont le dernier lancement a échoué (par commande) : une seule alerte par série. */
  #failing = new Set<string>();
  /** Lancements abandonnés parce que quatre tournaient déjà. */
  dropped = 0;

  constructor(failed: (label: string, why: string) => void, run: EventRunner = runner) { this.#failed = failed; this.#run = run; }

  /** Lance, sans attendre, chaque entrée que l'événement déclenche. Ne lève jamais. Rend les lancements partis. */
  emit(entries: EventEntry[], event: SdEvent): Promise<void>[] {
    const started: Promise<void>[] = [];
    for (const e of matching(entries, event.kind)) {
      if (this.#running >= MAX_RUNNING) { this.dropped++; continue; }
      this.#running++;
      const key = JSON.stringify(e.command);
      started.push(this.#run(e.command, JSON.stringify(event), eventEnv(event)).catch((x: unknown) => String((x as Error)?.message ?? x).slice(0, 160)).then((why) => {
        this.#running--;
        if (why === null) { this.#failing.delete(key); return; }
        if (this.#failing.has(key)) return;
        this.#failing.add(key);
        try { this.#failed(e.label, why); } catch { /* le rapport d'échec ne casse rien */ }
      }));
    }
    return started;
  }
}
