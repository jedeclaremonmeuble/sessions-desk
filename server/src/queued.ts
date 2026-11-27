// MESSAGES EN FILE — un message tapé pendant que la session travaille (« Mettre en file », ou dans le terminal) n'entre
// dans history.jsonl, d'où viennent les « Derniers prompts », qu'une fois pris par Claude Code. En attendant, seul le
// transcript le connaît, par des lignes « queue-operation » :
//   · enqueue  (content)          : ajouté en fin de file ;
//   · dequeue  (sans content)     : la TÊTE de file est prise au tour suivant ;
//   · remove   (content, reason)  : retiré nommément (absorbé en cours de tour, rappelé dans l'invite par ↑…).
// On rejoue ces opérations sur la fenêtre lue pour savoir ce qui attend encore. Les notifications que Claude Code met
// lui-même en file (<task-notification>…) comptent pour l'ordre mais ne s'affichent pas : ce ne sont pas tes messages.

export interface QueuedPrompt { at: string | null; text: string }

interface Op { operation?: unknown; content?: unknown; timestamp?: unknown }

const shown = (t: string): boolean => !t.trimStart().startsWith('<');

/** Messages encore en file, du plus ancien au plus récent, d'après les lignes du transcript (dans l'ordre). */
export function pendingQueue(lines: readonly string[]): QueuedPrompt[] {
  const q: { at: string | null; text: string | null }[] = [];
  for (const l of lines) {
    if (!l.startsWith('{"type":"queue-operation"')) continue;
    let o: Op;
    try { o = JSON.parse(l) as Op; } catch { continue; }
    const text = typeof o.content === 'string' ? o.content : null;
    if (o.operation === 'enqueue') q.push({ at: typeof o.timestamp === 'string' ? o.timestamp : null, text });
    else if (o.operation === 'dequeue') q.shift();
    else if (o.operation === 'remove') { const i = text == null ? -1 : q.findIndex((x) => x.text === text); if (i >= 0) q.splice(i, 1); }
  }
  return q.filter((x): x is QueuedPrompt => x.text != null && shown(x.text)).map((x) => ({ at: x.at, text: x.text.slice(0, 400) }));
}

/** Ce qu'une ligne du transcript dit d'un message PRIS EN COURS DE TOUR (« remove », reason absorbed_mid_turn) :
 *  Claude Code n'en écrit pas de ligne « user » mais une pièce `queued_command`, placée là où Claude l'a lu et datée
 *  de la mise en file. `kind` : 'human' (la personne) ou 'task' (fin d'une tâche de fond). null pour toute autre
 *  ligne : autre pièce, sous-agent, message d'une autre session ou d'un coordinateur (`isMeta`). */
export interface Absorbed { at: string | null; kind: 'human' | 'task'; texts: string[]; images: number }
/** Filtre à poser avant JSON.parse : la ligne peut-elle porter un message pris en cours de tour ? */
export const maybeAbsorbed = (line: string): boolean => line.includes('"type":"queued_command"');
const obj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
export function absorbedOf(r: unknown): Absorbed | null {
  if (!obj(r) || r.type !== 'attachment' || r.isSidechain === true) return null;
  const a = r.attachment;
  if (!obj(a) || a.type !== 'queued_command' || a.isMeta === true || !obj(a.origin)) return null;
  const kind = a.origin.kind === 'human' ? 'human' : a.origin.kind === 'task-notification' ? 'task' : null;
  if (!kind) return null;
  const at = typeof a.timestamp === 'string' ? a.timestamp : typeof r.timestamp === 'string' ? r.timestamp : null;
  const texts: string[] = []; let images = 0;
  if (typeof a.prompt === 'string') texts.push(a.prompt);
  else if (Array.isArray(a.prompt)) for (const b of a.prompt) {
    if (!obj(b)) continue;
    if (b.type === 'text' && typeof b.text === 'string') texts.push(b.text); else if (b.type === 'image') images++;
  }
  const kept = texts.filter((t) => t.trim());
  return kept.length || images ? { at, kind, texts: kept, images } : null;
}
