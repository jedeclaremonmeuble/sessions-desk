// Ce que les hooks de Claude Code disent au serveur (POST /api/hook, posés par scripts/install-hook.ts) :
//  - Stop : le tour de la session principale est fini ; `background_tasks` liste les tâches de fond encore en cours à ce
//    moment (commande shell, surveillance, sous-agent, workflow…), vide quand rien ne tourne. Champ documenté par la
//    référence des hooks ; absent d'un Claude Code plus ancien, et alors rien n'est su.
//  - Interrupt (Claude Code 2.1.335 et plus) : le tour a été interrompu. `source` dit par qui — user (une personne, ou
//    un client qui ne le dit pas), session (le Claude d'une autre session), system (un hook, un plugin, une permission,
//    l'application) —, `reason` pourquoi (stop, permission_denied, rewind, other) et `via` d'où, quand c'est connu
//    (terminal, client). Pas encore dans la référence des hooks : les valeurs viennent de la description de
//    l'événement donnée par Claude Code lui-même. Une valeur hors de ces listes est rendue absente, jamais devinée.
// Les hooks d'un sous-agent (`agent_id`) ne disent rien de la session : ignorés. Fonctions PURES.

export interface BgTask { type: string; description: string; command: string | null; status: string }
export interface Interruption { at: number; source: 'user' | 'session' | 'system' | null; reason: 'stop' | 'permission_denied' | 'rewind' | 'other' | null; via: 'terminal' | 'client' | null }
export type HookEvent =
  | { event: 'Stop'; sessionId: string; tasks: BgTask[] | null }
  | { event: 'Interrupt'; sessionId: string; interruption: Omit<Interruption, 'at'> };

const SID = /^[0-9a-f-]{36}$/i;
const MAX_TASKS = 20, MAX_TEXT = 200;
const SOURCES = ['user', 'session', 'system'] as const, REASONS = ['stop', 'permission_denied', 'rewind', 'other'] as const, VIAS = ['terminal', 'client'] as const;
const pick = <T extends string>(list: readonly T[], v: unknown): T | null => (typeof v === 'string' && (list as readonly string[]).includes(v) ? v as T : null);
const text = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT) : '');
/** Une tâche finie n'attend plus rien (les valeurs de `status` ne sont pas énumérées par la référence). */
const ENDED = /^(?:completed|complete|done|finished|failed|error|killed|stopped|cancell?ed)$/i;

/** `background_tasks` → les tâches encore en cours ; null si le champ manque ou n'est pas une liste. */
export function readBgTasks(v: unknown): BgTask[] | null {
  if (!Array.isArray(v)) return null;
  const out: BgTask[] = [];
  for (const t of v) {
    if (!t || typeof t !== 'object' || Array.isArray(t)) continue;
    const o = t as Record<string, unknown>, status = text(o.status);
    if (ENDED.test(status)) continue;
    out.push({ type: text(o.type) || '?', description: text(o.description), command: text(o.command) || null, status });
    if (out.length >= MAX_TASKS) break;
  }
  return out;
}

/** Le corps d'un hook → ce qu'il dit de la session principale, ou null (illisible, sous-agent, autre événement). */
export function readHookEvent(body: string): HookEvent | null {
  let j: unknown;
  try { j = JSON.parse(body); } catch { return null; }
  if (!j || typeof j !== 'object' || Array.isArray(j)) return null;
  const o = j as Record<string, unknown>;
  if (typeof o.session_id !== 'string' || !SID.test(o.session_id)) return null;
  if (typeof o.agent_id === 'string' && o.agent_id) return null;
  if (o.hook_event_name === 'Stop') return { event: 'Stop', sessionId: o.session_id, tasks: readBgTasks(o.background_tasks) };
  if (o.hook_event_name === 'Interrupt') return { event: 'Interrupt', sessionId: o.session_id, interruption: { source: pick(SOURCES, o.source), reason: pick(REASONS, o.reason), via: pick(VIAS, o.via) } };
  return null;
}

/** L'interruption à montrer pour une session, ou null : elle doit être le dernier événement de son tour — après le
 *  dernier Stop, pendant le process actuel — et la session au repos (un nouveau tour l'a effacée). */
export function interruptionNow(i: Interruption | undefined, stopAt: number, startedAt: number, status: string): Interruption | null {
  if (!i || i.at <= stopAt || (startedAt > 0 && i.at < startedAt)) return null;
  return /^(?:idle|shell)$/i.test(status) ? i : null;
}

/** Les tâches de fond à montrer, ou null : celles du DERNIER Stop, pendant le process actuel, la session au repos. */
export function bgTasksNow(b: { at: number; tasks: BgTask[] } | undefined, stopAt: number, startedAt: number, status: string): BgTask[] | null {
  if (!b || !b.tasks.length || b.at < stopAt || (startedAt > 0 && b.at < startedAt)) return null;
  return /^(?:idle|shell)$/i.test(status) ? b.tasks : null;
}
