// QUESTIONS MISES DE CÔTÉ — ce que la session avait demandé avant que la personne choisisse « Chat about this ».
// Ce choix ferme le dialogue du terminal : plus rien à lire à l'écran, et la page perdait d'un coup les questions et
// leurs options, au moment précis où l'on veut en discuter. Elles restent dans le transcript (l'appel AskUserQuestion
// et son refus « The user wants to clarify these questions ») : on les y relit pour que la page les garde sous les yeux.
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { absorbedOf, maybeAbsorbed } from './queued.ts';

export interface ParkedOption { label: string; description: string }
export interface ParkedQuestion { header: string; question: string; multi: boolean; options: ParkedOption[] }
/** `replies` : messages de la personne depuis la mise de côté (0 = elle n'a encore rien écrit). */
export interface Parked { id: string; replies: number; questions: ParkedQuestion[] }
/** QUESTION EN COURS — l'appel AskUserQuestion encore sans réponse : son dialogue est ouvert dans le terminal. L'écran
 *  n'en montre qu'une partie (lignes abrégées par « … », haut du dialogue sorti de la fenêtre) ; le transcript a le
 *  texte entier, que la page affiche à la place de ce qu'elle lit à l'écran. */
/** `at` : heure de l'appel (absente si le transcript ne la donne pas). `continuesAt` : au plus tôt, l'heure où Claude Code
 *  fermera la question et continuera sans réponse (réglage askUserQuestionTimeout), ajoutée par le serveur HTTP. */
export interface Asked { id: string; questions: ParkedQuestion[]; at?: number; continuesAt?: number }

const TAIL = 1024 * 1024;
const MARK = 'The user wants to clarify these questions';
type J = unknown;
const isObj = (e: J): e is Record<string, J> => e !== null && typeof e === 'object' && !Array.isArray(e);
const str = (v: J, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function questionsOf(input: J): ParkedQuestion[] {
  const out: ParkedQuestion[] = [];
  const qs = isObj(input) && Array.isArray(input.questions) ? input.questions : [];
  for (const q of qs.slice(0, 8)) {
    if (!isObj(q)) continue;
    const question = str(q.question, 8000); if (!question) continue;
    const options: ParkedOption[] = [];
    for (const o of (Array.isArray(q.options) ? q.options : []).slice(0, 8)) {
      if (!isObj(o)) continue;
      const label = str(o.label, 200); if (label) options.push({ label, description: str(o.description, 1000) });
    }
    out.push({ header: str(q.header, 60), question, multi: q.multiSelect === true, options });
  }
  return out;
}
function resultText(content: J): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((b) => (isObj(b) && typeof b.text === 'string' ? b.text : '')).join('\n');
}

/** Les lignes d'un transcript, dans l'ordre → les questions mises de côté et encore d'actualité, sinon null. Pur.
 *  Une nouvelle question posée par la session les remplace : c'est alors le dialogue du terminal qui fait foi. */
export function parkedFromLines(lines: Iterable<string>): Parked | null { return questionsFromLines(lines).parked; }
/** Les lignes d'un transcript → la question posée et encore sans réponse, sinon null. Pur. */
export function askedFromLines(lines: Iterable<string>): Asked | null { return questionsFromLines(lines).asked; }
function questionsFromLines(lines: Iterable<string>): Both {
  let asked: Asked | null = null; let parked: Parked | null = null;
  for (const line of lines) {
    if (!line.includes('AskUserQuestion') && !line.includes('"user"') && !maybeAbsorbed(line)) continue;
    let r: J; try { r = JSON.parse(line); } catch { continue; }
    // Un message de la personne pris en cours de tour (une pièce, pas une ligne « user ») est aussi une réponse.
    if (parked && maybeAbsorbed(line) && absorbedOf(r)?.kind === 'human') { parked.replies++; continue; }
    if (!isObj(r) || r.isSidechain === true || !isObj(r.message)) continue;
    const content = r.message.content;
    if (r.type === 'assistant') {
      for (const b of Array.isArray(content) ? content : []) {
        if (!isObj(b) || b.type !== 'tool_use' || b.name !== 'AskUserQuestion' || typeof b.id !== 'string') continue;
        const at = typeof r.timestamp === 'string' ? Date.parse(r.timestamp) : NaN;
        asked = { id: b.id, questions: questionsOf(b.input), ...(Number.isFinite(at) ? { at } : {}) }; parked = null;
      }
      continue;
    }
    if (r.type !== 'user' || r.isMeta === true || r.isCompactSummary === true) continue;
    let typed = typeof content === 'string' && !!content.trim() && !content.trimStart().startsWith('<');
    for (const b of Array.isArray(content) ? content : []) {
      if (!isObj(b)) continue;
      if (b.type === 'text' && typeof b.text === 'string' && b.text.trim()) typed = true;
      if (b.type !== 'tool_result' || !asked || b.tool_use_id !== asked.id) continue;
      if (b.is_error === true && asked.questions.length && resultText(b.content).includes(MARK)) parked = { id: asked.id, replies: 0, questions: asked.questions };
      asked = null;
    }
    // Un message injecté (fin d'une tâche de fond, consigne d'un lancement sans terminal) n'est pas une réponse.
    const injected = (isObj(r.origin) && r.origin.kind === 'task-notification') || r.promptSource === 'sdk';
    if (typed && parked && !injected) parked.replies++;
  }
  return { parked, asked: asked && asked.questions.length ? asked : null };
}

/** La question ouverte, avec l'heure où Claude Code pourra continuer sans réponse. AU PLUS TÔT : une touche relance le délai,
 *  et il ne court pas tant que le terminal a le focus — deux choses que le serveur ne voit pas. Pure. */
export function withContinue(asked: Asked | null, timeoutMs: number | null): Asked | null {
  return asked && asked.at !== undefined && timeoutMs !== null ? { ...asked, continuesAt: asked.at + timeoutMs } : asked;
}

export interface Both { parked: Parked | null; asked: Asked | null }
const NONE: Both = { parked: null, asked: null };
const cache = new Map<string, { size: number; mtimeMs: number; v: Both }>();
export function parkedQuestions(file: string): Parked | null { return transcriptQuestions(file).parked; }
/** Lit la fin du transcript (1 Mo) ; relu seulement quand le fichier a changé. Illisible : rien. */
export function transcriptQuestions(file: string): Both {
  let fd: number; try { fd = openSync(file, 'r'); } catch { return NONE; }
  try {
    const st = fstatSync(fd); const hit = cache.get(file);
    if (hit && hit.size === st.size && hit.mtimeMs === st.mtimeMs) return hit.v;
    const from = Math.max(0, st.size - TAIL); let buf = Buffer.alloc(st.size - from); let got = 0;
    while (got < buf.length) { const n = readSync(fd, buf, got, buf.length - got, from + got); if (n <= 0) break; got += n; }
    buf = buf.subarray(0, got);
    const lines = buf.toString('utf8').split('\n');
    if (from > 0) lines.shift();   // première ligne coupée par la fenêtre
    const v = questionsFromLines(lines);
    if (cache.size > 200) cache.clear();
    cache.set(file, { size: st.size, mtimeMs: st.mtimeMs, v });
    return v;
  } catch { return NONE; } finally { closeSync(fd); }
}
