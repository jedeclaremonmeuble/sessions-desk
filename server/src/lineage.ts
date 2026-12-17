// FILIATION DES SESSIONS — qui a lancé qui.
//
// Une session fille naît de trois façons : « ⑂ Nouvelle session à partir de celle-ci » et « ↘ Déléguer » dans la page,
// ou `sd new` lancé depuis une session. Le compte rendu (report-back.ts) garde bien le lien, mais il le lâche dès le
// compte rendu remis ; la page, elle, veut ranger les filles sous leur mère tant qu'elles sont dans la liste.
//
// Le lien est posé par POST /api/new (`parent`, ou à défaut `reportTo`), gardé sur disque (fusionner, c'est
// redéployer : le serveur redémarre), suivi à la passation (la session neuve prend la place de l'ancienne, comme
// mère et comme fille) et oublié au bout de LINEAGE_MAX_MS. La page le reçoit dans l'état (`lineage` : fille → mère).
import { GUID, readJson, setContentAtomic } from './util.ts';

export const LINEAGE_MAX_MS = 30 * 864e5, LINEAGE_MAX = 400;

export interface LineageLink { parent: string; at: number }

/** Les liens encore valables à `now` : bien formés, de moins de LINEAGE_MAX_MS, les LINEAGE_MAX plus récents. Pure. */
export function lineageKept(raw: unknown, now: number): Map<string, LineageLink> {
  const out: [string, LineageLink][] = [];
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!GUID.test(k) || !v || typeof v !== 'object') continue;
    const { parent, at } = v as Record<string, unknown>;
    if (typeof parent !== 'string' || !GUID.test(parent) || parent === k || typeof at !== 'number' || !Number.isFinite(at) || now - at > LINEAGE_MAX_MS) continue;
    out.push([k, { parent, at }]);
  }
  out.sort((a, b) => b[1].at - a[1].at);
  return new Map(out.slice(0, LINEAGE_MAX));
}

export class Lineage {
  readonly #file: string;
  #m: Map<string, LineageLink> | null = null;
  constructor(file: string) { this.#file = file; }

  #load(now: number): Map<string, LineageLink> { return (this.#m ??= lineageKept(readJson(this.#file), now)); }
  #save(): void { try { setContentAtomic(this.#file, JSON.stringify(Object.fromEntries(this.#m ?? []))); } catch { /* gardé en mémoire */ } }

  /** `child` a été lancée par `parent`. Refusé (false) : identifiants invalides, ou la même session. */
  set(child: string, parent: string, now: number): boolean {
    const c = child.toLowerCase(), p = parent.toLowerCase();
    if (!GUID.test(c) || !GUID.test(p) || c === p) return false;
    const m = this.#load(now);
    m.delete(c); m.set(c, { parent: p, at: now });
    this.#m = lineageKept(Object.fromEntries(m), now); this.#save();
    return true;
  }
  /** Passation : `to` prend la place de `from`, comme fille et comme mère. */
  move(from: string, to: string, now: number): void {
    const m = this.#load(now); let changed = false;
    const own = m.get(from);
    if (own) { m.delete(from); if (own.parent !== to) m.set(to, own); changed = true; }
    for (const [k, l] of m) if (l.parent === from) { if (k === to) m.delete(k); else l.parent = to; changed = true; }
    if (changed) this.#save();
  }
  /** Fusion : les filles de `from` deviennent celles de `to`, qui garde sa propre mère (ou son absence). Une fille dont
   *  `to` descend n'est pas rattachée à elle : le lien tournerait en rond. */
  absorb(from: string, to: string, now: number): void {
    const m = this.#load(now), up = new Set<string>(); let changed = m.delete(from);
    for (let k: string | undefined = to; k && !up.has(k); k = m.get(k)?.parent) up.add(k);
    for (const [k, l] of m) if (l.parent === from) { if (up.has(k)) m.delete(k); else l.parent = to; changed = true; }
    if (changed) this.#save();
  }
  /** Ce que reçoit la page : fille → mère. */
  view(now: number): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [k, l] of this.#load(now)) if (now - l.at <= LINEAGE_MAX_MS) out[k] = l.parent;
    return out;
  }
}
