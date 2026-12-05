// LISTE DE TÂCHES D'UNE SESSION — celle que Claude Code tient lui-même (outils TaskCreate / TaskUpdate, ou TodoWrite
// quand c'est lui qui est en service). Contrairement à la liste numérotée devinée dans la conversation (steps.ts),
// celle-ci est DÉCLARÉE par la session : un lot scindé, abandonné ou terminé y est écrit, pas déduit. Quand une session
// en tient une, la page la montre à la place de la liste devinée.
//   · `TasksFold`     : l'état replié d'un transcript — tâches par identifiant, appels d'outil dont on attend le résultat ;
//   · `applyTaskLine` : une ligne du transcript dans cet état (pure) ;
//   · `tasksView`     : ce que l'état porte pour la session — rien tant qu'aucune tâche n'existe ;
//   · `TasksScan`     : abonné à la lecture incrémentale des transcripts, comme StepsScan.
// Un appel ne compte qu'à son résultat : c'est lui qui donne l'identifiant d'une tâche créée, et un refus ne change rien.
import type { LineTap } from './scheduled.ts';

export type TaskState = '' | 'cur' | 'done';
/** `form` : l'intitulé « en cours » (activeForm), celui que la ligne d'activité du terminal montre quand la tâche est en
 *  cours ; absent quand la session n'en donne pas ou qu'il redit l'intitulé. */
export interface Task { id: string; text: string; state: TaskState; at: number; form?: string }
export interface TasksFold {
  tasks: Map<string, Task>;
  /** Appels TaskCreate / TaskUpdate dont le résultat n'est pas encore lu : identifiant de l'appel → sa demande. */
  pending: Map<string, { name: string; input: J }>;
}
export interface TasksView { items: Task[] }

type J = Record<string, unknown>;
const isObj = (v: unknown): v is J => v !== null && typeof v === 'object' && !Array.isArray(v);
const TEXT_MAX = 600;
/** Garde-fou : une session ne tient pas des centaines de tâches, et un appel sans résultat ne doit pas s'accumuler. */
const TASKS_MAX = 200, PENDING_MAX = 50;
const oneLine = (v: unknown): string => { const t = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : ''; return t.length > TEXT_MAX ? t.slice(0, TEXT_MAX) + '…' : t; };
const stateOf = (v: unknown): TaskState | null => v === 'completed' ? 'done' : v === 'in_progress' ? 'cur' : v === 'pending' ? '' : null;
const idOf = (v: unknown): string => typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '';

export const newTasks = (): TasksFold => ({ tasks: new Map(), pending: new Map() });

/** Le résultat d'un appel : la tâche créée prend l'identifiant que rend l'outil ; une mise à jour s'applique sauf refus. */
function settle(f: TasksFold, call: { name: string; input: J }, result: unknown, text: string, at: number): void {
  const r = isObj(result) ? result : {};
  if (call.name === 'TaskCreate') {
    const id = idOf(isObj(r.task) ? r.task.id : undefined) || (/#(\d+)/.exec(text)?.[1] ?? '');
    const subject = oneLine(isObj(r.task) && typeof r.task.subject === 'string' ? r.task.subject : call.input.subject);
    if (id && subject && f.tasks.size < TASKS_MAX) f.tasks.set(id, withForm({ id, text: subject, state: '', at }, call.input.activeForm));
    return;
  }
  if (r.success === false) return;
  const i = call.input, id = idOf(i.taskId ?? i.task_id ?? i.id ?? r.taskId), t = id ? f.tasks.get(id) : undefined;
  if (!t) return;
  if (i.status === 'deleted') { f.tasks.delete(id); return; }
  const s = stateOf(i.status), subject = oneLine(i.subject);
  if (s !== null && s !== t.state) { t.state = s; t.at = at; }
  if (subject) t.text = subject;
  if (oneLine(i.activeForm)) withForm(t, i.activeForm); else if (t.form === t.text) delete t.form;
}
/** Pose l'intitulé « en cours » d'une tâche, s'il dit autre chose que son intitulé. */
function withForm(t: Task, v: unknown): Task {
  const form = oneLine(v);
  if (form && form !== t.text) t.form = form; else delete t.form;
  return t;
}

/** Une ligne du transcript dans l'état replié. Les appels des sous-agents ne comptent pas : ils tiennent leur propre
 *  liste. TodoWrite donne la liste entière à chaque appel. */
export function applyTaskLine(f: TasksFold, line: string): void {
  let j: J;
  try { j = JSON.parse(line) as J; } catch { return; }
  if ((j.type !== 'user' && j.type !== 'assistant') || j.isSidechain === true || !isObj(j.message) || !Array.isArray(j.message.content)) return;
  const t = Date.parse(String(j.timestamp ?? '')), at = Number.isFinite(t) ? t : 0;
  for (const b of j.message.content) {
    if (!isObj(b)) continue;
    if (j.type === 'assistant' && b.type === 'tool_use' && typeof b.id === 'string' && isObj(b.input)) {
      if (b.name === 'TaskCreate' || b.name === 'TaskUpdate') {
        if (f.pending.size >= PENDING_MAX) f.pending.delete(f.pending.keys().next().value!);
        f.pending.set(b.id, { name: b.name, input: b.input });
      } else if (b.name === 'TodoWrite' && Array.isArray(b.input.todos)) {
        const next = new Map<string, Task>();
        for (const [k, todo] of b.input.todos.slice(0, TASKS_MAX).entries()) {
          if (!isObj(todo)) continue;
          const text = oneLine(todo.content), state = stateOf(todo.status) ?? '', old = [...f.tasks.values()].find((x) => x.text === text);
          if (text) next.set(String(k + 1), withForm({ id: String(k + 1), text, state, at: old && old.state === state ? old.at : at }, todo.activeForm));
        }
        f.tasks = next;
      }
    } else if (j.type === 'user' && b.type === 'tool_result' && typeof b.tool_use_id === 'string') {
      const call = f.pending.get(b.tool_use_id); if (!call) continue;
      f.pending.delete(b.tool_use_id);
      if (b.is_error === true) continue;
      settle(f, call, j.toolUseResult, typeof b.content === 'string' ? b.content : '', at);
    }
  }
}

/** Ce que l'état porte pour une session : les tâches dans l'ordre de leur création. null : aucune tâche. Pure. */
export function tasksView(f: TasksFold | null): TasksView | null {
  if (!f || !f.tasks.size) return null;
  const num = (id: string): number => { const n = Number(id); return Number.isFinite(n) ? n : Infinity; };
  return { items: [...f.tasks.values()].sort((a, b) => num(a.id) - num(b.id)).map((t) => ({ ...t })) };
}

/** Un appel d'outil tient en quelques Ko ; le résultat d'un autre outil pèse souvent des centaines de Ko. */
const LINE_MAX = 64 * 1024;

/** État replié de chaque transcript lu par la boucle (sessions ouvertes), tenu au fil de la lecture partagée. */
export class TasksScan implements LineTap {
  readonly #c = new Map<string, TasksFold>();
  reset(path: string): void { this.#c.set(path, newTasks()); }
  forget(path: string): void { this.#c.delete(path); }
  line(path: string, buf: Buffer, from: number, to: number): void {
    if (to - from > LINE_MAX) return;
    const f = this.#c.get(path); if (!f) return;
    // Filtre grossier avant JSON.parse (motifs ASCII) : un appel à l'un des outils, ou un résultat quand on en attend un.
    const raw = buf.toString('latin1', from, to);
    const call = raw.includes('"name":"TaskCreate"') || raw.includes('"name":"TaskUpdate"') || raw.includes('"name":"TodoWrite"');
    if (!call && !(f.pending.size && raw.includes('"tool_result"'))) return;
    applyTaskLine(f, buf.toString('utf8', from, to));
  }
  /** L'état déjà replié de `path`, sans rien lire ; null s'il n'a jamais été lu. */
  peek(path: string): TasksFold | null { return this.#c.get(path) ?? null; }
}
