// FERMETURE AUTOMATIQUE DES SESSIONS QUI PEUVENT SE FERMER — clé `autoClose` de config.json.
//
//   "autoClose": { "afterMinutes": 30 }
//
// Une session « ✓ peut se fermer » (Actions.closable : au repos, rien à commiter ni à pousser, PR mergée ou branche
// intégrée, aucune tâche programmée ni sous-agent d'arrière-plan au travail, et aucun travail qu'elle dit lui rester —
// workLeft : étape de sa liste pas terminée, point à traiter, autre PR ouverte) garde son process, et sa mémoire, tant que personne ne la ferme. Avec ce réglage
// le serveur principal la ferme seul, comme le bouton de la page (/exit ; la conversation reste reprenable depuis
// « Fermées »), une fois au repos depuis `afterMinutes`. Le délai repart de la dernière LECTURE (marque « vu » : clic
// sur la session ou sa tuile, « Vu », son onglet au premier plan) : sans cela, ouvrir une question restée non lue plus
// longtemps que le délai la fermait dans les deux secondes, sous les yeux de qui venait la lire.
// Il la laisse ouverte, et la page dit pourquoi, quand :
//   - son dernier message pose une question (ou le juge n'a pas encore rendu son verdict) : non lue, ou lue mais
//     restée sans réponse — jusqu'au tour suivant, ou jusqu'à la croix « rien à répondre » de la page (owed-off.ts) ;
//   - elle est remise à plus tard (snooze.ts) : elle reviendra « à relire » à l'heure choisie ;
//   - elle attend une réponse Teams ou une note sur un ticket, ou une réponse arrivée ne lui a pas encore été remise ;
//   - une fermeture a déjà été refusée à ce tour (invite non vide…) : jamais retentée avant le tour suivant.
// L'état git doit avoir été relu APRÈS la fin du tour : celui d'avant ne dit rien de ce que le tour a laissé.
// Absente, ou `enabled: false` : rien n'est fermé.
//
//   "autoClose": { "afterMinutes": 30, "outsideWorktreeAfterMinutes": 480 }
//
// HORS WORKTREE (`outsideWorktreeAfterMinutes`, absent : jamais) : une session qui ne travaille dans aucun worktree
// (lecture, diagnostic, réponse à un message, dans la copie principale partagée) n'a pas de PR à merger : la règle
// « peut se fermer » ne la retient donc jamais, et ces sessions s'accumulent. Avec ce délai, plus long, le serveur la
// ferme aussi une fois au repos depuis ce temps — mêmes raisons de la laisser ouverte que ci-dessus, et aussi tant
// qu'une PR ouverte lui est rattachée ou qu'une tâche programmée l'attend. Ses fichiers non commités ne comptent pas :
// la copie principale porte ceux des autres sessions, rien n'y dit lesquels sont les siens.
import type { Session } from './state.ts';
import type { Hold } from './waits.ts';
import type { Scheduled } from './scheduled.ts';
import { ieq, psString } from './util.ts';
import { T } from './i18n.ts';

export interface AutoClose { enabled: boolean; afterMinutes: number; outsideWorktreeAfterMinutes: number | null }
export const NO_AUTO_CLOSE: AutoClose = Object.freeze({ enabled: false, afterMinutes: 30, outsideWorktreeAfterMinutes: null });
const MAX_MINUTES = 7 * 24 * 60;

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null);

const minutes = (m: unknown): number | null => (typeof m === 'number' && Number.isFinite(m) && m >= 1 && m <= MAX_MINUTES ? m : null);

/** Clé `autoClose` : présente ⇒ allumée, sauf `enabled: false` ; délai de 1 minute à 7 jours (30 min par défaut) ;
 *  hors worktree : seulement si `outsideWorktreeAfterMinutes` est un délai valable. Pure. */
export function parseAutoClose(raw: unknown): AutoClose {
  const o = obj(obj(raw)?.autoClose); if (!o) return { ...NO_AUTO_CLOSE };
  return { enabled: o.enabled !== false, afterMinutes: minutes(o.afterMinutes) ?? NO_AUTO_CLOSE.afterMinutes, outsideWorktreeAfterMinutes: minutes(o.outsideWorktreeAfterMinutes) };
}

/** Le travail que la session dit lui rester, quoi que dise git : étapes de sa liste de tâches pas terminées (tasks.ts),
 *  points à traiter (points.ts : ceux sans `state`), autres pull requests encore ouvertes (`prs`). Une PR mergée ne dit
 *  pas que le chantier est fini : une session découpée en lots merge le lot 1 et travaille au lot 2. Pure. */
export function workLeft(s: Session): { tasks: number; points: number; prs: number } {
  const r = s as unknown as Record<string, unknown>, list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
  const tasks = list((r.tasks as { items?: unknown } | null | undefined)?.items).filter((t) => t.state !== 'done').length;
  const points = list(r.points).filter((p) => !p.state).length;
  const prs = list(r.prs).filter((p) => ieq(psString(p.state), 'OPEN')).length;
  return { tasks, points, prs };
}

/** Au repos hors de tout worktree de travail (l'état git suit le worktree où elle travaille : `git.worktree` faux
 *  veut dire qu'elle n'en a aucun), sans PR ouverte, tâche programmée ni étape de sa liste pas terminée : ce que
 *  `outsideWorktreeAfterMinutes` ferme. Ses points à traiter la retiennent aussi, mais la page dit pourquoi (autoClosePlan). Pure. */
export function idleOutsideWorktree(s: Session): boolean {
  const g = s.git;
  if (s.headless || !ieq(s.status, 'idle') || !g || g.worktree) return false;
  if ((Array.isArray(s.scheduled) ? s.scheduled as Scheduled[] : []).some((j) => !j.durable)) return false;
  const left = workLeft(s); if (left.tasks || left.prs) return false;
  return !ieq(psString(s.prInfo?.state), 'OPEN');
}

/** Ce qui identifie « cette session, à ce tour » : une fermeture refusée n'est pas retentée avant le tour suivant. */
export const autoCloseKey = (s: Pick<Session, 'sessionId' | 'statusSince'>): string => `${s.sessionId}|${s.statusSince}`;

/** Ce que le serveur fera d'une session qui peut se fermer : la fermer à `at` (`due` : maintenant), ou la laisser
 *  ouverte (`why`). `outside` : retenue au titre de `outsideWorktreeAfterMinutes`, pas de « peut se fermer ». */
export interface ClosePlan { session: Session; at: number | null; why: string | null; due: boolean; outside: boolean }

/** Le sort de chaque session qui peut se fermer (`closable` : la règle de la page, Actions.closable), dans l'ordre des
 *  sessions. `held` : celles qu'une attente retient (`WaitsSource.holding`, waits.ts) ; `failed` : refus de fermeture par autoCloseKey ;
 *  `seen` : dernière lecture de chaque session (marque « vu »), d'où le délai repart ; `dismissed` : celles dont
 *  la réponse attendue a été écartée à la main (owedDismissed, owed-off.ts) → date du geste, d'où le délai repart aussi. Pure. */
export function autoClosePlan(sessions: readonly Session[], rule: AutoClose, closable: (s: Session) => boolean,
    held: ReadonlyMap<string, Hold>, failed: ReadonlyMap<string, string>, seen: ReadonlyMap<string, number>, now: number,
    dismissed: ReadonlyMap<string, number> = new Map(), snoozed: ReadonlySet<string> = new Set()): ClosePlan[] {
  if (!rule.enabled) return [];
  const out: ClosePlan[] = [];
  for (const s of sessions) {
    if (s.headless || !ieq(s.status, 'idle')) continue;
    const outside = !closable(s);
    if (outside && (rule.outsideWorktreeAfterMinutes === null || !idleOutsideWorktree(s))) continue;
    const stay = (why: string): void => { out.push({ session: s, at: null, why, due: false, outside }); };
    const refused = failed.get(autoCloseKey(s));
    if (refused !== undefined) { stay(refused); continue; }
    if (snoozed.has(s.sessionId)) { stay(T('remise à plus tard', 'put off until later')); continue; }
    const teams = held.get(s.sessionId);
    if (teams) {
      stay(teams === 'replied' ? T('réponse Teams à lui remettre', 'a Teams reply is about to reach it')
        : teams === 'note' ? T('attend une note sur un ticket', 'awaits a note on a ticket') : T('attend une réponse Teams', 'awaits a Teams reply'));
      continue;
    }
    // Son dernier message demande quelque chose : non lu, il retient toujours ; lu, tant que la réponse n'est pas écartée.
    const off = dismissed.get(s.sessionId);
    if ('askVerdict' in s && (!s.askVerdict || (s.askVerdict as { v?: boolean }).v) && (s.done || off === undefined)) {
      stay(s.done ? T('question non lue', 'unread question') : T('réponse attendue', 'reply awaited')); continue;
    }
    // Ses points encore à traiter (points.ts) : remis à plus tard, ou déclarés et pas encore vus. Un point déjà vu ne retient plus.
    const pts = Array.isArray(s.points) ? (s.points as { state?: unknown }[]).filter((p) => p && !p.state).length : 0;
    if (pts) { stay(pts > 1 ? T(`${pts} points à traiter`, `${pts} points to handle`) : T('un point à traiter', 'one point to handle')); continue; }
    const delay = outside ? rule.outsideWorktreeAfterMinutes! : rule.afterMinutes;
    const since = Number(s.statusSince || 0), at = Math.max(since, Number(seen.get(s.sessionId) || 0), off ?? 0) + delay * 60_000;
    out.push({ session: s, at, why: null, due: now >= at && Number(s.git?.at || 0) > since, outside });
  }
  return out;
}

/** Pourquoi elle pouvait se fermer, pour la ligne des notifications. */
export function closedBecause(s: Session, rule: AutoClose, outside = false): string {
  if (outside) {
    const m = rule.outsideWorktreeAfterMinutes ?? rule.afterMinutes;
    return T(`au repos depuis plus de ${m} min, hors de tout worktree — reprenable depuis « Fermées »`,
      `idle for more than ${m} min, outside any worktree — reopenable from "Closed"`);
  }
  const merged = ieq(psString(s.prInfo?.state), 'MERGED');
  return T(`au repos depuis plus de ${rule.afterMinutes} min, ${merged ? 'PR mergée' : 'branche intégrée'} — reprenable depuis « Fermées »`,
    `idle for more than ${rule.afterMinutes} min, ${merged ? 'PR merged' : 'branch merged'} — reopenable from "Closed"`);
}
