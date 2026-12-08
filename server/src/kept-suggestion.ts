// PROPOSITION GARDÉE — Claude Code efface sa proposition de prompt dès qu'on lance une commande locale (/model, /recap,
// /status…), et ne la régénère pas. Or la conversation n'a pas bougé : la proposition vaut encore. Le serveur garde la
// dernière lue à l'écran, attachée au TOUR où elle a été lue, et la rend tant que ce tour reste le dernier.
import { netTrim } from './util.ts';

const LOCAL_RX = /^<(?:local-command-|command-(?:name|message|args)>)/;

/** Identifiant de la ligne du transcript qui fait avancer la conversation : réponse de Claude, message, notification ou
 *  interruption. null pour le reste, dont tout ce qu'écrit une commande locale. (Une commande qui lance un tour — une
 *  skill — se reconnaît à la réponse qui la suit.) Pure. */
export function turnUuid(line: string): string | null {
  if (!line.startsWith('{"parentUuid"') || line.includes('"isSidechain":true')) return null;
  if (!line.includes('"type":"assistant"') && !line.includes('"type":"user"')) return null;
  let j: { type?: unknown; uuid?: unknown; isMeta?: unknown; message?: { model?: unknown; content?: unknown } };
  try { j = JSON.parse(line); } catch { return null; }
  const uuid = typeof j.uuid === 'string' && j.uuid ? j.uuid : null;
  if (j.type === 'assistant') return j.message?.model === '<synthetic>' ? null : uuid;
  if (j.type !== 'user' || j.isMeta) return null;
  const c = j.message?.content;
  const first = typeof c === 'string' ? c : Array.isArray(c) ? (c.find((b) => b && typeof b === 'object' && (b as { type?: unknown }).type === 'text') as { text?: unknown } | undefined)?.text : null;
  return typeof first === 'string' && LOCAL_RX.test(netTrim(first)) ? null : uuid;
}

/** Dernier tour d'une fin de transcript. null : aucun dans la fenêtre lue. Pure. */
export function lastTurn(lines: string[]): string | null {
  for (let i = lines.length - 1; i >= 0; i--) { const u = turnUuid(lines[i]!); if (u) return u; }
  return null;
}

/** Dernière proposition lue à l'écran, par session. En mémoire seulement : un redémarrage du serveur l'oublie. */
export class KeptSuggestions {
  #by = new Map<string, { turn: string; text: string }>();
  /** Note ce que l'écran porte (null : rien) et rend la proposition à garder pour ce tour. Un autre tour oublie tout. */
  note(sid: string, turn: string | null, screen: string | null): string | null {
    if (!turn) return null;
    if (screen) { this.#by.set(sid, { turn, text: screen }); return screen; }
    const k = this.#by.get(sid);
    if (!k) return null;
    if (k.turn !== turn) { this.#by.delete(sid); return null; }
    return k.text;
  }
  drop(sid: string): void { this.#by.delete(sid); }
  prune(alive: ReadonlySet<string>): void { for (const k of this.#by.keys()) if (!alive.has(k)) this.#by.delete(k); }
}

// HISTORIQUE DES PROPOSITIONS — Claude Code n'écrit pas sa proposition dans le transcript : une fois effacée de l'écran
// (message envoyé), rien ne permet de la relire. Le serveur garde, par session, la proposition lue à la fin de chaque
// tour, sur disque (`sessions-suggestions.json`), et la conversation complète la montre sous la réponse qui l'a portée.
// À défaut, la réponse probable (💭, asks-judge.ts) du tour, marquée `guessed` : celle de Claude Code la remplace.
export const SUG_HISTORY_MAX_MS = 30 * 24 * 3600 * 1000;
export const SUG_HISTORY_PER_SESSION = 300;
const SUG_MAX_LEN = 4000;
const TURN_RX = /^[0-9a-f-]{8,64}$/i;
export type SugEntry = { turn: string; text: string; at: number; guessed?: true };
/** Ce que reçoit la page pour un tour : le texte, et `g` pour une réponse probable. */
export type SugView = { t: string; g?: true };

/** Ce qui vaut d'un fichier lu (ou de la mémoire) : entrées bien formées, de moins de 30 jours, les 300 dernières par
 *  session, une seule par tour (la plus récente). Pure. */
export function sugHistoryKept(raw: unknown, now: number): Map<string, SugEntry[]> {
  const out = new Map<string, SugEntry[]>();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [sid, list] of Object.entries(raw as Record<string, unknown>)) {
    if (!/^[0-9a-f-]{36}$/.test(sid) || !Array.isArray(list)) continue;
    const by = new Map<string, SugEntry>();
    for (const e of list as Array<Partial<SugEntry>>) {
      if (!e || typeof e !== 'object' || typeof e.turn !== 'string' || !TURN_RX.test(e.turn) || typeof e.text !== 'string' || !e.text.trim()) continue;
      const at = Number(e.at); if (!Number.isFinite(at) || now - at > SUG_HISTORY_MAX_MS) continue;
      by.delete(e.turn); by.set(e.turn, { turn: e.turn, text: e.text.slice(0, SUG_MAX_LEN), at, ...(e.guessed === true ? { guessed: true as const } : {}) });
    }
    const kept = [...by.values()].sort((a, b) => a.at - b.at).slice(-SUG_HISTORY_PER_SESSION);
    if (kept.length) out.set(sid, kept);
  }
  return out;
}

export class SuggestionHistory {
  readonly #file: string;
  readonly #read: (f: string) => unknown;
  readonly #write: (f: string, s: string) => void;
  #m: Map<string, SugEntry[]> | null = null;
  constructor(file: string, read: (f: string) => unknown, write: (f: string, s: string) => void) { this.#file = file; this.#read = read; this.#write = write; }
  #load(now: number): Map<string, SugEntry[]> { return (this.#m ??= sugHistoryKept(this.#read(this.#file), now)); }

  /** Note la proposition `text` lue à l'écran à la fin du tour `turn` de `sid` — ou, `guessed`, la réponse probable de
   *  ce tour, qui ne remplace jamais celle de Claude Code. N'écrit le fichier que si elle change. */
  note(sid: string, turn: string | null, text: string | null, now: number, guessed = false): void {
    if (!turn || !text || !text.trim() || !TURN_RX.test(turn)) return;
    const id = sid.toLowerCase(), m = this.#load(now), list = m.get(id) ?? [];
    const prev = list.find((e) => e.turn === turn);
    if (prev && guessed && !prev.guessed) return;                     // celle de Claude Code l'emporte
    // Même sorte, même texte — ou coupée à l'écran (« … ») après l'avoir vue entière : on garde l'entière.
    const same = prev && !prev.guessed === !guessed && (prev.text === text || (text.endsWith('…') && prev.text.startsWith(text.slice(0, -1).trimEnd())));
    if (same) return;
    m.set(id, [...list.filter((e) => e !== prev), { turn, text: text.slice(0, SUG_MAX_LEN), at: now, ...(guessed ? { guessed: true as const } : {}) }]);
    this.#m = sugHistoryKept(Object.fromEntries(m), now);
    try { this.#write(this.#file, JSON.stringify(Object.fromEntries(this.#m))); } catch { /* gardé en mémoire */ }
  }
  /** Les propositions gardées de `sid` : tour (uuid de la ligne du transcript) → texte, `g` pour une réponse probable. */
  of(sid: string, now: number): Record<string, SugView> {
    const out: Record<string, SugView> = {};
    for (const e of this.#load(now).get(sid.toLowerCase()) ?? []) if (now - e.at <= SUG_HISTORY_MAX_MS) out[e.turn] = e.guessed ? { t: e.text, g: true } : { t: e.text };
    return out;
  }
}
