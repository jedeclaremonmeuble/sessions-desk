// REDÉMARRAGE PRÉVU — « je vais redémarrer ce poste ».
//
// Posé depuis la page (POST /api/reboot-planned { on }), il fait vider le poste avant le redémarrage, sans rien couper :
//   · plus aucune session NEUVE : nouvelle session, réouverture, passation, sujet détaché, transfert accepté — que la
//     demande vienne de la page, d'une session (`sd new`), d'un veilleur ou d'un automate ;
//   · plus aucun tour lancé SANS TOI dans une session ouverte : message d'un veilleur ou d'une autre session
//     (/api/send, /api/send-many hors de la page), proposition lancée seule (auto-launch.ts), relance différée
//     (relaunch-later.ts), compte rendu à la session mère (report-back.ts), passation automatique, passe d'automate
//     « prompt » à son heure (automation-run.ts). Ce qui a été refusé ou retenu repart après : le veilleur retente à
//     sa passe suivante, les demandes gardées sur disque attendent ;
//   · tes messages tapés dans la page passent : c'est toi qui choisis de lancer un tour ; la page te prévient.
//
// « Tapé dans la page » : la requête vient d'un navigateur, qui pose toujours `Sec-Fetch-Site: same-origin` sur un
// fetch de la page ; Node, curl, le veilleur et `sd` ne le posent pas. Une demande relayée d'un autre poste (peers.ts)
// perd cet en-tête en route : le poste qui relaie dit `x-sd-hand: 1` quand ce qu'il relaie venait de sa page. Ce n'est
// pas une frontière de sécurité (qui peut appeler le serveur peut poser ces en-têtes) : un garde-fou contre les
// envois automatiques, refusé par défaut à tout ce qui ne se présente pas comme la page.
//
// Le mode tombe de lui-même au premier démarrage du serveur qui constate que la MACHINE a redémarré depuis (même
// mesure que la réouverture proposée, state.ts : l'heure de démarrage de la machine a bougé de plus de 2 min). Un
// redémarrage du serveur seul (mise à jour, chien de garde) le garde. On peut aussi le retirer à la main.
//
// Il ne voit pas les tâches qu'une session s'est programmées (CronCreate, ScheduleWakeup) : elles se déclenchent dans
// son process, sans passer par le serveur. La page les montre pour qu'on sache qu'un tour peut encore partir.
import type { Session } from './state.ts';
import { T } from './i18n.ts';
import { ieq, psString, readJson, setContentAtomic } from './util.ts';
import { rmSync } from 'node:fs';

/** Écart d'heure de démarrage de la machine au-delà duquel elle a redémarré (celui de State.initReboot). */
export const BOOT_SLACK_MS = 120_000;
/** En-tête posé par le poste qui relaie une demande venue de SA page (peers.ts). */
export const HAND_HEADER = 'x-sd-hand';

export interface RebootPlanned { at: number; boot: number }

/** Routes qui font naître une session, ou lancent un déroulé que la boucle n'avance plus pendant le mode (fusion) :
 *  refusées à tous. */
export const NEW_SESSION_ROUTES: ReadonlySet<string> = new Set(['/api/new', '/api/reopen', '/api/reopen-many', '/api/handoff', '/api/detach', '/api/new-subject', '/api/merge', '/api/merge-note', '/api/team/accept', '/api/headless/new', '/api/headless/resume', '/api/headless/answer', '/api/headless/launch']);
/** Routes qui tapent un message dans une session : refusées à ce qui ne vient pas de la page. */
export const SEND_ROUTES: ReadonlySet<string> = new Set(['/api/send', '/api/send-many']);

/** La machine a-t-elle redémarré depuis que le mode a été posé ? Pure. */
export const liftedByReboot = (p: RebootPlanned, bootMs: number): boolean => Math.abs(p.boot - bootMs) > BOOT_SLACK_MS;

/** La requête vient-elle de la page (d'ici, ou d'un autre poste par le relais) ? Pure. */
export function byHandOf(h: { site?: string | undefined; peer?: boolean; hand?: string | undefined }): boolean {
  if (h.site?.trim().toLowerCase() === 'same-origin') return true;
  return !!h.peer && h.hand === '1';
}

/** Raison du refus d'une route pendant le mode, null si elle passe. Pure. */
export function rebootGate(path: string, byHand: boolean): string | null {
  if (NEW_SESSION_ROUTES.has(path)) return T('redémarrage prévu sur ce poste : aucune nouvelle session tant que le mode est posé', 'restart planned on this machine: no new session while it is set');
  if (SEND_ROUTES.has(path) && !byHand) return T('redémarrage prévu sur ce poste : envoi automatique retenu, à refaire après le redémarrage', 'restart planned on this machine: automatic message held back, to send again after the restart');
  return null;
}

export interface DrainItem { sessionId: string; title: string; why: string; headless: boolean }
export interface DrainTimer { sessionId: string; title: string; at: number | null; kind: string }

const titleOf = (s: Session): string => psString(s.title ?? s.name) || psString(s.sessionId).slice(0, 8);

/** Ce qui retient encore le redémarrage : sessions au travail, bloquées sur une question ou un dialogue, commande ou
 *  sous-agent de fond ; automates sans terminal compris. Pure. */
export function drainOf(sessions: Session[]): DrainItem[] {
  const out: DrainItem[] = [];
  for (const s of sessions) {
    const st = psString(s.status), headless = !!s.headless;
    const agents = Array.isArray(s.scheduled) && (s.scheduled as { kind?: string }[]).some((j) => j.kind === 'agent');
    let why: string | null = null;
    if (ieq(st, 'busy')) why = headless ? T('automate au travail', 'automation working') : T('au travail', 'working');
    else if (ieq(st, 'waiting')) why = T('bloquée sur une question ou un dialogue', 'waiting on a question or a dialog');
    else if (ieq(st, 'shell')) why = T('commande en arrière-plan en cours', 'background command running');
    else if (agents) why = T('sous-agent d’arrière-plan au travail', 'background subagent working');
    if (why) out.push({ sessionId: psString(s.sessionId), title: titleOf(s), why, headless });
  }
  return out;
}

/** Tâches programmées par les sessions (CronCreate, ScheduleWakeup) : le mode ne les retient pas. Pure. */
export function timersOf(sessions: Session[]): DrainTimer[] {
  const out: DrainTimer[] = [];
  for (const s of sessions) {
    if (!Array.isArray(s.scheduled)) continue;
    for (const j of s.scheduled as { kind?: string; at?: number | null }[]) {
      if (j.kind !== 'cron' && j.kind !== 'wakeup') continue;
      out.push({ sessionId: psString(s.sessionId), title: titleOf(s), at: typeof j.at === 'number' ? j.at : null, kind: j.kind });
    }
  }
  return out.sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity));
}

/** Le mode, gardé dans `file` : fusionner, c'est redéployer, et le serveur redémarre alors sans le perdre. */
export class RebootPlan {
  readonly #file: string;
  readonly #boot: number;
  #p: RebootPlanned | null = null;
  /** Le mode tombé au démarrage parce que la machine a redémarré : heure à laquelle il avait été posé. */
  readonly liftedFrom: number | null = null;

  constructor(file: string, bootMs: number) {
    this.#file = file; this.#boot = bootMs;
    const raw = readJson(file) as Partial<RebootPlanned> | undefined;
    const p = raw && typeof raw.at === 'number' && typeof raw.boot === 'number' ? { at: raw.at, boot: raw.boot } : null;
    if (p && liftedByReboot(p, bootMs)) { this.liftedFrom = p.at; this.#drop(); } else this.#p = p;
  }

  get active(): boolean { return this.#p !== null; }
  get planned(): RebootPlanned | null { return this.#p; }

  set(on: boolean, now: number): RebootPlanned | null {
    if (!on) { this.#p = null; this.#drop(); return null; }
    if (!this.#p) { this.#p = { at: now, boot: this.#boot }; try { setContentAtomic(this.#file, JSON.stringify(this.#p)); } catch { /* gardé en mémoire */ } }
    return this.#p;
  }

  /** Pour la page : null hors du mode. `ready` : plus rien ne retient le redémarrage. */
  view(sessions: Session[]): { at: number; working: DrainItem[]; timers: DrainTimer[]; ready: boolean } | null {
    if (!this.#p) return null;
    const working = drainOf(sessions);
    return { at: this.#p.at, working, timers: timersOf(sessions), ready: working.length === 0 };
  }

  #drop(): void { try { rmSync(this.#file, { force: true }); } catch { /* idem */ } }
}
