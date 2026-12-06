// LISTE DE TÂCHES D'UNE SESSION — celle que Claude Code tient lui-même (outils TaskCreate / TaskUpdate, ou TodoWrite
// quand c'est lui qui est en service). Contrairement à la liste numérotée devinée dans la conversation (steps.ts),
// celle-ci est DÉCLARÉE par la session : un lot scindé, abandonné ou terminé y est écrit, pas déduit. Quand une session
// en tient une, la page la montre à la place de la liste devinée.
//   · `TasksFold`     : l'état replié d'un transcript — tâches par identifiant, appels d'outil dont on attend le résultat ;
//   · `applyTaskLine` : une ligne du transcript dans cet état (pure) ;
//   · `tasksView`     : ce que l'état porte pour la session — rien tant qu'aucune tâche n'existe ;
//   · `TasksScan`     : abonné à la lecture incrémentale des transcripts, comme StepsScan.
// Un appel ne compte qu'à son résultat : c'est lui qui donne l'identifiant d'une tâche créée, et un refus ne change rien.
// Le détail d'une tâche vient des mêmes appels : sa description, ses dépendances (addBlockedBy / addBlocks) et quatre
// clés de ses métadonnées (LINK_KEYS). Les autres clés ne sont pas lues.
import type { LineTap } from './scheduled.ts';

export type TaskState = '' | 'cur' | 'done';
/** `form` : l'intitulé « en cours » (activeForm), celui que la ligne d'activité du terminal montre quand la tâche est en
 *  cours ; absent quand la session n'en donne pas ou qu'il redit l'intitulé. */
export interface Task { id: string; text: string; state: TaskState; at: number; form?: string; desc?: string; links?: TaskLinks; after?: string[] }
/** Clés lues dans les métadonnées d'une tâche : la pull request, le ticket, le document et le commit du lot. */
export const LINK_KEYS = ['pr', 'ticket', 'doc', 'commit'] as const;
export type TaskLinks = Partial<Record<(typeof LINK_KEYS)[number], string>>;
export interface TasksFold {
  tasks: Map<string, Task>;
  /** Appels TaskCreate / TaskUpdate dont le résultat n'est pas encore lu : identifiant de l'appel → sa demande. */
  pending: Map<string, { name: string; input: J }>;
}
export interface TasksView { items: Task[] }

type J = Record<string, unknown>;
const isObj = (v: unknown): v is J => v !== null && typeof v === 'object' && !Array.isArray(v);
const TEXT_MAX = 600, DESC_MAX = 1500, LINK_MAX = 300, AFTER_MAX = 20;
/** Garde-fou : une session ne tient pas des centaines de tâches, et un appel sans résultat ne doit pas s'accumuler. */
const TASKS_MAX = 200, PENDING_MAX = 50;
const oneLine = (v: unknown): string => { const t = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : ''; return t.length > TEXT_MAX ? t.slice(0, TEXT_MAX) + '…' : t; };
const stateOf = (v: unknown): TaskState | null => v === 'completed' ? 'done' : v === 'in_progress' ? 'cur' : v === 'pending' ? '' : null;
const idOf = (v: unknown): string => typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '';
/** Une description garde ses lignes (listes, paragraphes) ; bornée, sans fin de ligne superflue. */
const block = (v: unknown): string => { const t = typeof v === 'string' ? v.replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim() : ''; return t.length > DESC_MAX ? t.slice(0, DESC_MAX) + '…' : t; };

/** Pose la description d'une tâche, si elle dit autre chose que son intitulé. */
function withDesc(t: Task, v: unknown): Task {
  const d = block(v);
  if (d && oneLine(d) !== t.text) t.desc = d; else delete t.desc;
  return t;
}
/** Fusionne les métadonnées d'un appel dans les liens d'une tâche : une clé à null la retire, comme le fait l'outil. */
function withLinks(t: Task, meta: unknown): Task {
  if (!isObj(meta)) return t;
  const links: TaskLinks = { ...t.links };
  for (const k of LINK_KEYS) {
    if (!(k in meta)) continue;
    const v = meta[k], s = typeof v === 'number' ? String(v) : oneLine(v).slice(0, LINK_MAX);
    if (s) links[k] = s; else delete links[k];
  }
  if (Object.keys(links).length) t.links = links; else delete t.links;
  return t;
}
/** `id` attend `on` : une tâche ne s'attend pas elle-même, et la liste reste courte. */
function waitFor(f: TasksFold, id: string, on: unknown): void {
  const t = f.tasks.get(id), b = idOf(on);
  if (!t || !b || b === id || t.after?.includes(b) || (t.after?.length ?? 0) >= AFTER_MAX) return;
  (t.after ??= []).push(b);
}

export const newTasks = (): TasksFold => ({ tasks: new Map(), pending: new Map() });

/** Le résultat d'un appel : la tâche créée prend l'identifiant que rend l'outil ; une mise à jour s'applique sauf refus. */
function settle(f: TasksFold, call: { name: string; input: J }, result: unknown, text: string, at: number): void {
  const r = isObj(result) ? result : {};
  if (call.name === 'TaskCreate') {
    const id = idOf(isObj(r.task) ? r.task.id : undefined) || (/#(\d+)/.exec(text)?.[1] ?? '');
    const subject = oneLine(isObj(r.task) && typeof r.task.subject === 'string' ? r.task.subject : call.input.subject);
    if (id && subject && f.tasks.size < TASKS_MAX) f.tasks.set(id, withLinks(withDesc(withForm({ id, text: subject, state: '', at }, call.input.activeForm), call.input.description), call.input.metadata));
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
  if (typeof i.description === 'string') withDesc(t, i.description); else if (t.desc !== undefined && oneLine(t.desc) === t.text) delete t.desc;
  withLinks(t, i.metadata);
  if (Array.isArray(i.addBlockedBy)) for (const b of i.addBlockedBy) waitFor(f, id, b);
  if (Array.isArray(i.addBlocks)) for (const b of i.addBlocks) waitFor(f, idOf(b), id);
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

/** Ce que l'état porte pour une session : les tâches dans l'ordre de leur création. null : aucune tâche. Une dépendance
 *  vers une tâche supprimée n'est pas rendue. Pure. */
export function tasksView(f: TasksFold | null): TasksView | null {
  if (!f || !f.tasks.size) return null;
  const num = (id: string): number => { const n = Number(id); return Number.isFinite(n) ? n : Infinity; };
  return { items: [...f.tasks.values()].sort((a, b) => num(a.id) - num(b.id)).map((t) => {
    const { after, links, ...rest } = t, kept = after?.filter((id) => f.tasks.has(id));
    return { ...rest, ...(links ? { links: { ...links } } : {}), ...(kept?.length ? { after: kept } : {}) };
  }) };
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
