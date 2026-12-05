// MANDAT DE DÉLÉGATION — une session peut lancer seule jusqu'à DELEGATION_MAX sessions filles.
//
// Sans mandat, une session ne lance une autre session que si la personne le lui a demandé (skill sessions-desk).
// Avec lui, posé depuis la page sur UNE session (lui seul : aucune commande de session ne le pose), elle peut découper
// son travail d'elle-même : `sd new … --delegated` envoie `delegated: true` à /api/new, qui ne lance que si la mère a
// un mandat avec une place libre, et toujours avec compte rendu à la mère (report-back.ts). Chaque fille lancée prend
// une place ; retirer le mandat ne ferme aucune fille. Le mandat suit une passation (la session neuve le reprend) et
// tombe au bout de DELEGATION_MAX_MS. La page le reçoit dans l'état (`delegations` : session → { max, used }).
import { T } from './i18n.ts';
import { GUID, readJson, setContentAtomic } from './util.ts';

export const DELEGATION_MAX = 3, DELEGATION_MAX_MS = 7 * 864e5;
const KEEP = 100;

export interface Delegation { at: number; max: number; children: string[] }

/** Les mandats encore valables à `now`. Pure. */
export function delegationsKept(raw: unknown, now: number): Map<string, Delegation> {
  const out: [string, Delegation][] = [];
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!GUID.test(k) || !v || typeof v !== 'object') continue;
    const { at, max, children } = v as Record<string, unknown>;
    if (typeof at !== 'number' || !Number.isFinite(at) || now - at > DELEGATION_MAX_MS) continue;
    const kids = Array.isArray(children) ? children.filter((c): c is string => typeof c === 'string' && GUID.test(c)).slice(0, DELEGATION_MAX) : [];
    out.push([k, { at, max: typeof max === 'number' && max >= 1 && max <= DELEGATION_MAX ? Math.floor(max) : DELEGATION_MAX, children: kids }]);
  }
  out.sort((a, b) => b[1].at - a[1].at);
  return new Map(out.slice(0, KEEP));
}

/** Pourquoi `parent` ne peut pas lancer une fille de lui-même (null : il le peut). Pure. */
export function delegationRefusal(d: Delegation | undefined): string | null {
  if (!d) return T('pas de mandat de délégation sur cette session : ne lance une session que si la personne te le demande',
    'no delegation mandate on this session: start a session only when the person asks for one');
  if (d.children.length >= d.max) return T(`mandat de délégation épuisé : ${d.children.length} sessions filles déjà lancées sur ${d.max}`,
    `delegation mandate used up: ${d.children.length} of ${d.max} child sessions already started`);
  return null;
}

/** Ce qui est tapé dans la session quand le mandat est posé : elle doit le savoir pour s'en servir. */
export function delegationNotice(max: number): string {
  return T(`[Sessions Desk] Mandat de délégation posé sur cette session : tu peux lancer de toi-même jusqu'à ${max} sessions filles, quand une partie de ton travail est indépendante et gagne à tourner à côté — sd new <dossier> "<tâche complète>" --name "<titre>" --delegated (compte rendu automatique). Chacune coûte une session entière : délègue seulement ce qui le vaut. Rien à faire maintenant ; réponds juste « noté ».`,
    `[Sessions Desk] Delegation mandate set on this session: you may start up to ${max} child sessions on your own, when part of your work is independent and gains from running alongside — sd new <folder> "<whole task>" --name "<title>" --delegated (automatic report). Each one costs a whole session: delegate only what is worth it. Nothing to do now; just answer "noted".`);
}

export class Delegations {
  readonly #file: string;
  #m: Map<string, Delegation> | null = null;
  constructor(file: string) { this.#file = file; }

  #load(now: number): Map<string, Delegation> { return (this.#m ??= delegationsKept(readJson(this.#file), now)); }
  #save(): void { try { setContentAtomic(this.#file, JSON.stringify(Object.fromEntries(this.#m ?? []))); } catch { /* gardé en mémoire */ } }

  get(id: string, now: number): Delegation | undefined {
    const d = this.#load(now).get(id.toLowerCase());
    return d && now - d.at <= DELEGATION_MAX_MS ? d : undefined;
  }
  /** Pose ou retire le mandat. Reposé, il garde les filles déjà lancées : on ne rouvre pas les places en recochant. */
  set(id: string, on: boolean, now: number): boolean {
    const k = id.toLowerCase();
    if (!GUID.test(k)) return false;
    const m = this.#load(now);
    if (!on) { if (m.delete(k)) this.#save(); return true; }
    const was = this.get(k, now);
    m.delete(k); m.set(k, { at: now, max: DELEGATION_MAX, children: was ? was.children : [] });
    this.#m = delegationsKept(Object.fromEntries(m), now); this.#save();
    return true;
  }
  /** Une fille lancée sous mandat prend une place. */
  use(parent: string, child: string, now: number): void {
    const d = this.get(parent, now);
    if (!d || !GUID.test(child.toLowerCase()) || d.children.includes(child.toLowerCase())) return;
    d.children.push(child.toLowerCase()); this.#save();
  }
  /** Passation : la session neuve reprend le mandat de l'ancienne. */
  move(from: string, to: string, now: number): void {
    const m = this.#load(now), d = m.get(from);
    if (!d || !GUID.test(to)) return;
    m.delete(from); m.set(to, d); this.#save();
  }
  /** Ce que reçoit la page et `sd delegation` : session → { max, used }. */
  view(now: number): Record<string, { max: number; used: number }> {
    const out: Record<string, { max: number; used: number }> = {};
    for (const [k, d] of this.#load(now)) if (now - d.at <= DELEGATION_MAX_MS) out[k] = { max: d.max, used: d.children.length };
    return out;
  }
}
