// SESSION REMISE À PLUS TARD — « redemande-moi dans une heure, demain matin ».
//
// Une session au repos dont on ne veut pas s'occuper maintenant quitte « À traiter » jusqu'à une heure choisie
// (POST /api/snooze { id, until }). Le serveur la marque vue ; à l'heure dite il retire cette marque (setUnseen) :
// elle revient « à relire », avec un toast. Tant qu'elle est remise, la fermeture automatique la laisse ouverte.
//
// La remise tombe d'elle-même, sans rien dire, quand la session s'est fermée ou a bougé depuis (nouveau tour,
// relance : son `statusSince` n'est plus celui du geste) : ce qu'elle a écrit depuis est de toute façon non lu.
// La liste est gardée sur disque : fusionner, c'est redéployer, et le serveur redémarre alors.
import type { Session } from './state.ts';
import { GUID, ieq, readJson, setContentAtomic } from './util.ts';

/** Une remise ne va pas au-delà de 14 jours. */
export const SNOOZE_MAX_MS = 14 * 24 * 3600e3;
export const SNOOZE_MAX = 200;

/** `until` : heure du retour ; `since` : le `statusSince` de la session au moment du geste. */
export interface Snooze { until: number; since: number }
export type SnoozeStep = 'keep' | 'wake' | 'drop';

/** Le sort d'une remise pour la session `s` (absente : plus ouverte). Pure. */
export function snoozeStep(z: Snooze, s: Pick<Session, 'status' | 'statusSince' | 'headless'> | undefined, now: number): SnoozeStep {
  if (!s || s.headless || !ieq(s.status, 'idle') || Number(s.statusSince) !== z.since) return 'drop';
  return now >= z.until ? 'wake' : 'keep';
}

/** Heure de retour admise : après maintenant, à 14 jours au plus. Pure. */
export function snoozeUntil(until: unknown, now: number): number | null {
  return typeof until === 'number' && Number.isFinite(until) && until > now && until <= now + SNOOZE_MAX_MS ? Math.round(until) : null;
}

/** Les remises en cours, par identifiant de session, gardées dans `file`. */
export class Snoozes {
  readonly #file: string;
  #all: Map<string, Snooze> | null = null;
  constructor(file: string) { this.#file = file; }

  #load(): Map<string, Snooze> {
    if (this.#all) return this.#all;
    const m = new Map<string, Snooze>(), j = readJson(this.#file);
    if (j && typeof j === 'object' && !Array.isArray(j)) for (const [k, v] of Object.entries(j as Record<string, unknown>)) {
      const z = v as { until?: unknown; since?: unknown } | null;
      if (GUID.test(k) && z && typeof z.until === 'number' && Number.isFinite(z.until) && typeof z.since === 'number' && Number.isFinite(z.since) && m.size < SNOOZE_MAX) m.set(k, { until: z.until, since: z.since });
    }
    return (this.#all = m);
  }
  #save(): void { try { setContentAtomic(this.#file, JSON.stringify(Object.fromEntries(this.#load()))); } catch { /* gardé en mémoire */ } }

  entries(): [string, Snooze][] { return [...this.#load()]; }
  /** Remet la session `id` jusqu'à `until`. Faux : identifiant refusé, ou liste pleine. */
  set(id: string, z: Snooze): boolean {
    const m = this.#load();
    if (!GUID.test(id) || (!m.has(id) && m.size >= SNOOZE_MAX)) return false;
    m.set(id, z); this.#save();
    return true;
  }
  drop(id: string): boolean { const had = this.#load().delete(id); if (had) this.#save(); return had; }
  /** Pour la page et la fermeture automatique : l'heure de retour de chaque session remise. */
  view(): Record<string, { until: number }> {
    return Object.fromEntries(this.entries().map(([id, z]) => [id, { until: z.until }]));
  }
}

/** Une passe sur les remises : les sessions à réveiller maintenant, et les remises tombées d'elles-mêmes. Pure. */
export function snoozePass(entries: readonly [string, Snooze][], sessions: readonly Session[], now: number): { wake: Session[]; drop: string[] } {
  const wake: Session[] = [], drop: string[] = [];
  for (const [id, z] of entries) {
    const s = sessions.find((x) => x.sessionId === id), step = snoozeStep(z, s, now);
    if (step === 'wake') wake.push(s!); else if (step === 'drop') drop.push(id);
  }
  return { wake, drop };
}
