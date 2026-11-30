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
