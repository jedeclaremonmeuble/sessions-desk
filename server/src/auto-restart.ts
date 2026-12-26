// RELANCE AUTOMATIQUE DES SESSIONS EN RETARD D'UNE VERSION DE CLAUDE CODE — clé `autoRestart` de config.json.
//
//   "autoRestart": { "hours": "03:00-06:00", "idleMinutes": 120, "everyDays": 3 }
//
// Claude Code se met à jour seul sur le disque, mais une session garde la version de SON process jusqu'à sa relance.
// Avec ce réglage le serveur principal relance celles qui sont en retard, comme le bouton « Sur une ancienne version de
// Claude Code » (Actions.relaunchMany : /exit puis --resume, jamais forcée), une à la fois :
//   - `idleMinutes` : au repos, et pas lue, depuis ce délai (120 par défaut). Le premier tour d'après relit toute la
//     conversation hors du cache de prompt ; au bout d'une heure ce cache est de toute façon perdu ;
//   - `everyDays` : seulement un process démarré depuis au moins autant de jours (3 par défaut). Claude Code sort presque
//     une version par jour ; et une relance remet à zéro l'âge du repos (`statusSince`), dont vivent la fermeture
//     automatique et le ménage (auto-close.ts, idle-cleanup.ts) : relancer chaque nuit les empêcherait d'agir ;
//   - `hours` : plage de l'heure locale où relancer ; elle peut passer minuit. Absente : à toute heure.
// Laissées tranquilles : une session au travail ou bloquée, une tâche programmée ou un sous-agent en cours, un message
// en file, une réponse à lui remettre, une fermeture automatique déjà prévue, un brouillon dans l'invite (refus, pas
// retenté avant le tour suivant). Une session fermée qui ne revient pas ARRÊTE tout jusqu'à la version suivante : la
// nouvelle version ne démarre peut-être pas, et les autres suivraient.
// Absente, ou `enabled: false`, ou `hours` illisible : rien n'est relancé.
import type { Session } from './state.ts';
import type { Hold } from './waits.ts';
import type { Scheduled } from './scheduled.ts';
import { cmpVersion } from './claude-changelog.ts';
import { ieq } from './util.ts';

export interface AutoRestart { enabled: boolean; idleMinutes: number; everyDays: number; hours: [number, number] | null }
export const NO_AUTO_RESTART: AutoRestart = Object.freeze({ enabled: false, idleMinutes: 120, everyDays: 3, hours: null });

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null);
const within = (v: unknown, lo: number, hi: number, or: number): number => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : or);

/** « 03:00-06:00 » → minutes depuis minuit ; null : illisible, ou plage vide. Pure. */
export function parseHours(v: unknown): [number, number] | null {
  const m = typeof v === 'string' ? /^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)$/.exec(v) : null;
  if (!m) return null;
  const a = Number(m[1]) * 60 + Number(m[2]), b = Number(m[3]) * 60 + Number(m[4]);
  return a === b ? null : [a, b];
}

/** Clé `autoRestart` : présente ⇒ allumée, sauf `enabled: false` ou une plage `hours` illisible (elle n'est jamais prise
 *  pour « à toute heure »). Pure. */
export function parseAutoRestart(raw: unknown): AutoRestart {
  const o = obj(obj(raw)?.autoRestart); if (!o) return { ...NO_AUTO_RESTART };
  const hours = parseHours(o.hours);
  return { enabled: o.enabled !== false && (o.hours === undefined || hours !== null), idleMinutes: within(o.idleMinutes, 10, 10080, NO_AUTO_RESTART.idleMinutes), everyDays: within(o.everyDays, 1, 30, NO_AUTO_RESTART.everyDays), hours };
}

/** `now` tombe-t-il dans la plage, à l'heure locale ? Pure. */
export function inHours(hours: [number, number] | null, now: number): boolean {
  if (!hours) return true;
  const d = new Date(now), m = d.getHours() * 60 + d.getMinutes(), [a, b] = hours;
  return a < b ? m >= a && m < b : m >= a || m < b;
}

/** Une version sans suffixe : la seule qu'on sache comparer. */
const PLAIN = /^\d+(?:\.\d+){1,3}$/;
/** Ce qui identifie « cette session, à ce tour » : une relance refusée n'est pas retentée avant le tour suivant. */
export const autoRestartKey = (s: Pick<Session, 'sessionId' | 'statusSince'>): string => `${s.sessionId}|${s.statusSince}`;

/** Ce que la décision lit en plus des sessions. `keep` : sessions à laisser (fermeture prévue, relance déjà demandée). */
export interface RestartContext { held: ReadonlyMap<string, Hold>; refused: ReadonlySet<string>; seen: ReadonlyMap<string, number>; keep: ReadonlySet<string> }

/** Les sessions à relancer maintenant, la plus ancienne au repos d'abord. `installed` : version installée, null quand
 *  elle n'a pas été lue (rien n'est relancé). Pure. */
export function autoRestartDue(sessions: readonly Session[], rule: AutoRestart, installed: string | null, c: RestartContext, now: number): Session[] {
  if (!rule.enabled || !installed || !PLAIN.test(installed) || !inHours(rule.hours, now)) return [];
  return sessions.filter((s) => {
    const v = String(s.version ?? ''), since = Number(s.statusSince) || 0, started = Number(s.startedAt) || 0;
    if (s.headless || !ieq(s.status, 'idle') || !PLAIN.test(v) || cmpVersion(v, installed) >= 0) return false;
    if (!since || !started || now - started < rule.everyDays * 86_400_000) return false;
    if (now - Math.max(since, Number(c.seen.get(s.sessionId)) || 0) < rule.idleMinutes * 60_000) return false;
    if ((Array.isArray(s.scheduled) ? s.scheduled as Scheduled[] : []).some((j) => !j.durable)) return false;
    if (Array.isArray(s.queued) ? s.queued.length : s.queued) return false;
    return c.held.get(s.sessionId) !== 'replied' && !c.keep.has(s.sessionId) && !c.refused.has(autoRestartKey(s));
  }).sort((a, b) => Number(a.statusSince) - Number(b.statusSince));
}
