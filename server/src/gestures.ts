// MODULE « gestures » — ce que les sessions ont fait d'engageant (merger, déployer, envoyer un message…) et si la
// personne l'avait demandé. Le serveur ne décide et n'observe rien : il lit un journal qu'un outil du poste tient
// (un hook des sessions, un script…), déclaré dans la configuration : "modules": { "gestures": { "file": "…" } }.
//
// CONTRAT du journal : un fichier texte, une ligne JSON par geste, la plus récente à la fin.
//   { "at": "2026-01-15T09:30:00.000Z", "session": "<id de session>", "gesture": "merge", "go": false,
//     "outcome": "fait", "detail": "gh pr merge 123 --squash" }
// - at      : date ISO ou millisecondes epoch ; sans elle, la ligne est ignorée ;
// - session : l'identifiant de la session qui a fait le geste (absent : le geste n'est rattaché à aucune session) ;
// - gesture : un nom court choisi par l'outil (40 caractères au plus) ; sans lui, la ligne est ignorée ;
// - go      : la personne venait de le demander (true) ou la session l'a fait d'elle-même (false) ;
// - outcome : « fait », « erreur » ou « refusé » (l'outil l'a empêché) ; autre valeur : « fait » ;
// - detail  : texte libre, 240 caractères gardés. L'outil y masque les secrets : le serveur ne le relit pas.
// Une ligne illisible est ignorée, jamais fatale. Seule la fin du fichier est lue (512 Kio) : un journal qui grossit
// ne ralentit pas le serveur ; le faire tourner reste l'affaire de l'outil qui l'écrit.
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import type { Dashboard } from './state.ts';
import { nowMs } from './util.ts';

type Obj = Record<string, unknown>;

const TAIL_BYTES = 512 * 1024;
export const KEEP_MS = 24 * 3600e3;
export const MAX_ENTRIES = 300;

export type Outcome = 'fait' | 'erreur' | 'refusé';
export interface Gesture { at: number; session: string | null; gesture: string; go: boolean; outcome: Outcome; detail: string }

const obj = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : null);

function timeOf(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) return v;
  if (typeof v === 'string') { const t = Date.parse(v); if (Number.isFinite(t)) return t; }
  return null;
}

/** Une ligne du journal, ou null si elle n'en est pas une. PURE. */
export function gestureOf(line: string): Gesture | null {
  let raw: unknown; try { raw = JSON.parse(line); } catch { return null; }
  const o = obj(raw); if (!o) return null;
  const at = timeOf(o.at); if (at === null) return null;
  const gesture = typeof o.gesture === 'string' ? o.gesture.trim().slice(0, 40) : ''; if (!gesture) return null;
  const outcome: Outcome = o.outcome === 'erreur' || o.outcome === 'refusé' ? o.outcome : 'fait';
  return {
    at, gesture, outcome, go: o.go === true,
    session: typeof o.session === 'string' && o.session ? o.session.slice(0, 80) : null,
    detail: typeof o.detail === 'string' ? o.detail.slice(0, 240) : '',
  };
}

/** Les gestes des dernières 24 h, du plus récent au plus ancien, 300 au plus. PURE. */
export function parseJournal(text: string, now: number): Gesture[] {
  const out: Gesture[] = [];
  for (const line of text.split('\n')) {
    const g = line.trim() ? gestureOf(line) : null;
    if (g && now - g.at < KEEP_MS && g.at <= now + 60_000) out.push(g);
  }
  return out.sort((a, b) => b.at - a.at).slice(0, MAX_ENTRIES);
}

/** La fin d'un fichier, sans sa première ligne si elle est coupée. null : fichier absent ou illisible. */
export function readTail(file: string, max = TAIL_BYTES): string | null {
  let fd: number | null = null;
  try {
    fd = openSync(file, 'r');
    const size = fstatSync(fd).size, start = Math.max(0, size - max), buf = Buffer.alloc(size - start);
    readSync(fd, buf, 0, buf.length, start);
    const text = buf.toString('utf8');
    return start > 0 ? text.slice(text.indexOf('\n') + 1) : text;
  } catch { return null; } finally { if (fd !== null) { try { closeSync(fd); } catch { /* déjà fermé */ } } }
}

export class Gestures {
  readonly file: string | null;

  constructor(d: Dashboard) { this.file = d.cfg.modules.gestures?.file ?? null; }
  get enabled(): boolean { return !!this.file; }

  /** Ce que la page reçoit (GET /api/gestures). */
  view(now = nowMs()): Obj {
    const text = this.file ? readTail(this.file) : null;
    if (text === null) return { present: false, now, entries: [] };
    return { present: true, now, entries: parseJournal(text, now) };
  }
}
