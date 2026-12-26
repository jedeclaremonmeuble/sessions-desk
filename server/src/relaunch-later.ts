// RELANCE DIFFÉRÉE — « relancer à la fin de son tour ».
//
// La relance groupée (Actions.relaunchMany : /exit puis --resume) ne touche qu'une session inactive. Après un
// changement de compte, celles qui travaillent restent donc sous l'ancien, et il faut y repenser. Ici l'utilisateur les
// désigne une fois (POST /api/relaunch-later) ; le serveur principal relance chacune dès qu'elle est au repos, par la
// même relance que le bouton (jamais forcée : une invite qui porte un brouillon, une tâche programmée en attente la
// font refuser, et ce refus n'est pas retenté avant le tour suivant). « Au repos » ne suffit pas : tant qu'un
// sous-agent d'arrière-plan travaille encore pour elle, la demande attend.
//
// Une exception à « rien n'est tapé dans un dialogue » : le dialogue de LIMITE D'USAGE (blocked.ts, quotaDialog). Il
// ne se ferme jamais seul, et la session qui l'affiche ne redevient donc jamais inactive : la demande attendait
// jusqu'à tomber. Le serveur le ferme lui-même (Échap, relu à l'écran juste avant : Actions.closeQuotaDialog), une
// fois par tour ; la session repasse au repos et la relance suit. La relance demandée abandonnait ce dialogue de
// toute façon.
//
// Une demande tombe d'elle-même quand la session s'est fermée, a déjà redémarré depuis (relancée à la main, passation),
// ou au bout de 12 h. La liste est gardée sur disque : fusionner, c'est redéployer, et le serveur redémarre alors.
import type { Session } from './state.ts';
import { T } from './i18n.ts';
import { GUID, ieq, psString, readJson, setContentAtomic } from './util.ts';

export const LATER_MAX_MS = 12 * 3600e3;
/** Au repos depuis ce délai avant de relancer : le statut vient de changer, l'écran finit de s'écrire. */
export const LATER_SETTLE_MS = 3000;
export const LATER_MAX = 60;
/** Absente de la liste des sessions depuis ce délai avant de la dire fermée. Une seule passe ne prouve rien : la liste
 *  est vide quand le pilote n'a pas répondu (poste chargé), et une session en cours de relance en sort le temps de
 *  revenir. Sans ce délai, une passe ratée faisait tomber toutes les demandes d'un coup. */
export const LATER_GONE_MS = 2 * 60e3;

/** Dans un terminal, une commande de fond n'a pas de limite de temps (Claude Code 2.1.288 : la limite, 30 min par défaut
 *  et 2 h au plus, ne vaut que pour -p, le SDK, la CI et le cloud). Au-delà de ce délai, la demande dit qu'elle peut
 *  ne jamais finir : un serveur de développement, un `tail -f` lancés en fond tournent jusqu'à la fin de la session. */
export const SHELL_LONG_MS = 2 * 3600e3;

/** Pourquoi une session en statut « shell » fait attendre : la commande de fond connue (hook « Stop »), et, passé
 *  SHELL_LONG_MS, qu'elle peut ne jamais finir. Pure. */
export function shellWhy(s: Pick<Session, 'statusSince'> & { bgTasks?: unknown }, now: number): string {
  const tasks = Array.isArray(s.bgTasks) ? s.bgTasks as { type?: unknown; description?: unknown; command?: unknown }[] : [];
  const t = tasks.find((x) => x && x.type !== 'agent'), name = t ? String(t.description || t.command || '').slice(0, 80) : '';
  const for_ = now - Number(s.statusSince || 0), h = Math.floor(for_ / 3600e3);
  return T('commande en arrière-plan en cours', 'background command running') + (name ? ' : ' + name : '')
    + (Number(s.statusSince) > 0 && for_ >= SHELL_LONG_MS ? T(` — depuis ${h} h ; sans limite de temps dans un terminal, elle peut ne jamais finir (une relance à la main l'arrête)`, ` — for ${h} h; with no time limit in a terminal, it may never end (restarting by hand stops it)`) : '');
}

/** Session arrêtée par la limite d'usage et bloquée sur un dialogue : celui de la limite, sauf preuve du contraire à
 *  l'écran (Actions.closeQuotaDialog le relit). Pure. */
export const quotaBlocked = (s: Pick<Session, 'status'> & { apiError?: unknown }): boolean => ieq(s.status, 'waiting') && s.apiError === 'rate_limit';

export type LaterStep = { kind: 'due' } | { kind: 'wait'; why: string } | { kind: 'drop'; why: string | null };

/** Ce qui identifie « cette session, à ce tour » : une relance refusée n'est pas retentée avant le tour suivant. */
export const laterKey = (s: Pick<Session, 'sessionId' | 'statusSince'>): string => `${s.sessionId}|${s.statusSince}`;

/** Le sort d'une demande posée à `at` pour la session `s` (absente : plus ouverte). `refused` : pourquoi la relance a
 *  été refusée à ce tour. `drop` avec `why` null : sans rien à dire (elle a déjà redémarré). Pure. */
export function laterStep(at: number, s: Session | undefined, refused: string | undefined, now: number): LaterStep {
  if (!s) return { kind: 'drop', why: T('session fermée entre-temps', 'session closed meanwhile') };
  if (Number(s.startedAt) > at) return { kind: 'drop', why: null };
  if (s.headless) return { kind: 'drop', why: T('automate sans terminal', 'automation without a terminal') };
  if (now - at > LATER_MAX_MS) return { kind: 'drop', why: T('toujours occupée après 12 h : demande abandonnée', 'still busy after 12 h: request dropped') };
  if (refused !== undefined) return { kind: 'wait', why: refused };
  if (!ieq(s.status, 'idle')) {
    return { kind: 'wait', why: quotaBlocked(s) ? T('bloquée sur le dialogue de limite d’usage', 'waiting on the usage limit dialog') : ieq(s.status, 'waiting') ? T('bloquée sur une question', 'waiting on a question') : ieq(s.status, 'shell') ? shellWhy(s, now) : T('au travail', 'working') };
  }
  // Tour fini, travail en cours : son sous-agent d'arrière-plan mourrait avec le process (bg-agents.ts).
  const held = Array.isArray(s.scheduled) ? (s.scheduled as { kind?: string; flow?: unknown }[]).filter((j) => j.kind === 'agent') : [];
  if (held.length) return { kind: 'wait', why: held.every((j) => j.flow) ? T('workflow en cours', 'workflow running') : T('sous-agent d’arrière-plan au travail', 'background subagent working') };
  return now - Number(s.statusSince || 0) >= LATER_SETTLE_MS ? { kind: 'due' } : { kind: 'wait', why: T('fin de tour', 'turn ending') };
}

/** Les demandes en attente, par identifiant de session, gardées dans `file`. */
export class RelaunchLater {
  readonly #file: string;
  #asked: Map<string, number> | null = null;
  /** Pourquoi chaque demande attend encore (dernière passe du serveur principal) : pour la page. */
  why = new Map<string, string>();
  constructor(file: string) { this.#file = file; }

  #load(): Map<string, number> {
    if (this.#asked) return this.#asked;
    const m = new Map<string, number>(), j = readJson(this.#file);
    if (j && typeof j === 'object' && !Array.isArray(j)) for (const [k, v] of Object.entries(j as Record<string, unknown>)) if (GUID.test(k) && typeof v === 'number' && Number.isFinite(v) && m.size < LATER_MAX) m.set(k, v);
    return (this.#asked = m);
  }
  #save(): void { try { setContentAtomic(this.#file, JSON.stringify(Object.fromEntries(this.#load()))); } catch { /* gardé en mémoire */ } }

  entries(): [string, number][] { return [...this.#load()]; }
  /** Pose (`on`) ou retire des demandes ; rend le nombre de demandes en attente. Une demande déjà posée garde son heure. */
  set(ids: readonly unknown[], on: boolean, now: number): number {
    const m = this.#load();
    for (const x of ids.slice(0, LATER_MAX)) {
      const id = psString(x); if (!GUID.test(id)) continue;
      if (!on) { m.delete(id); this.why.delete(id); } else if (!m.has(id) && m.size < LATER_MAX) m.set(id, now);
    }
    this.#save();
    return m.size;
  }
  drop(id: string): void { if (this.#load().delete(id)) { this.why.delete(id); this.#save(); } }
  /** Pour la page : heure de la demande et, s'il y en a une, la raison de l'attente. */
  view(): Record<string, { at: number; why?: string }> {
    return Object.fromEntries(this.entries().map(([id, at]) => { const why = this.why.get(id); return [id, why ? { at, why } : { at }]; }));
  }
}
