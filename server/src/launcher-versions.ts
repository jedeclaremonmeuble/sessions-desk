// Versions que le lanceur publie dans `versions.json` : la sienne (un numéro et un commit) et celle de chaque
// composant qu'il suit en production, avec le nombre de commits de la branche principale que chacun ne porte pas
// encore. Le serveur ne calcule rien : il lit, borne et convertit les heures (secondes epoch → ms) ; la page
// décide quoi montrer et à partir de quand un retard se signale (`versionsView`).
import { statSync } from 'node:fs';
import { psString, readJson, setContentAtomic } from './util.ts';
import { roundHalfEven } from './usage.ts';

type Obj = Record<string, unknown>;

/** Au-delà, le fichier n'est pas celui qu'on attend : la page n'affiche pas une liste sans fin. */
const MAX_COMPONENTS = 40;

const ms = (v: unknown): number | null => { const n = Number(v); return v != null && Number.isFinite(n) && n > 0 ? roundHalfEven(n * 1000) : null; };
const count = (v: unknown): number | null => { const n = Number(v); return v != null && Number.isInteger(n) && n >= 0 ? n : null; };
const text = (v: unknown, max: number): string => psString(v).slice(0, max);

/** `pending` (commits en attente) et `pendingSince` (le plus ancien) : null = le lanceur ne sait pas. */
function late(o: Obj): { pending: number | null; pendingSince: number | null } {
  const pending = count(o.pending);
  return { pending, pendingSince: pending ? ms(o.pendingSince) : null };
}

/** Le contenu de `versions.json` → ce que la page reçoit ; null si le fichier manque ou n'a pas la forme attendue. */
export function readVersions(raw: unknown): Obj | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Obj;
  const at = ms(r.at);
  if (at == null) return null;
  const l = r.launcher as Obj | undefined;
  const launcher = l && typeof l === 'object' && (count(l.number) != null || text(l.sha, 40))
    ? { number: count(l.number), sha: text(l.sha, 40), committedAt: ms(l.committedAt), deployedAt: ms(l.deployedAt), ...late(l) } : null;
  const m = r.master as Obj | undefined;
  const master = m && typeof m === 'object' && text(m.sha, 40) ? { sha: text(m.sha, 40), committedAt: ms(m.committedAt) } : null;
  const p = r.prod as Obj | undefined;
  let prod: Obj | null = null;
  if (p && typeof p === 'object') {
    const components: Obj[] = [];
    for (const c of Array.isArray(p.components) ? p.components.slice(0, MAX_COMPONENTS) : []) {
      if (!c || typeof c !== 'object') continue;
      const o = c as Obj;
      if (!text(o.name, 80)) continue;
      components.push({ name: text(o.name, 80), sha: text(o.sha, 40), rolledOut: o.rolledOut === true, ...late(o) });
    }
    prod = { label: text(p.label, 40), at: ms(p.at), error: p.error ? text(p.error, 300) : null, components };
  }
  if (!launcher && !prod) return null;
  // Ce que cette version du lanceur sait faire de plus qu'une ancienne : la page n'offre un geste que s'il y est.
  const abilities = (Array.isArray(r.abilities) ? r.abilities.slice(0, 40) : []).filter((a): a is string => typeof a === 'string' && /^[a-z][a-z0-9-]{0,39}$/.test(a));
  return { at, launcher, master, prod, abilities };
}

/** Version vue sur le lanceur, et depuis quel relevé. `sure` faux : elle y était déjà au premier relevé (« au moins »). */
export interface SeenVersion { id: string; at: number; sure: boolean }

/** Depuis quand le lanceur porte cette version, d'après les relevés vus. Pure ; rend `prev` lui-même si elle n'a pas changé. */
export function seenStep(prev: SeenVersion | null, id: string, at: number): SeenVersion {
  return prev && prev.id === id ? prev : { id, at, sure: !!prev };
}

/**
 * La version du lanceur de ce poste, pour la ligne de signaux : ce que `versions.json` en dit, et depuis quand elle
 * tourne — `deployedAt` si le lanceur le publie, sinon l'heure du relevé où ce serveur l'a vue changer (gardée dans le
 * dossier d'état : elle survit à un redémarrage). Le fichier n'est relu que quand il change.
 */
export class LauncherVersion {
  readonly file: string;
  readonly #state: () => string;
  #stamp = '';
  #view: Obj | null = null;
  #seen: SeenVersion | null = null;
  #loaded = false;
  /** `stateFile` : demandé seulement quand un relevé est lu (un lanceur éteint n'a pas de dossier d'état à nommer). */
  constructor(file: string, stateFile: () => string) { this.file = file; this.#state = stateFile; }

  view(): Obj | null {
    let stamp: string;
    try { const st = statSync(this.file); stamp = `${st.mtimeMs}.${st.size}`; } catch { this.#stamp = ''; return (this.#view = null); }
    if (stamp === this.#stamp) return this.#view;
    const v = readVersions(readJson(this.file)); const l = v?.launcher as Obj | null | undefined;
    if (!v || !l) { this.#stamp = stamp; return (this.#view = null); }
    if (!this.#loaded) {
      this.#loaded = true;
      const k = readJson(this.#state()) as Obj | null;
      if (k && typeof k === 'object' && typeof k.id === 'string' && typeof k.at === 'number') this.#seen = { id: k.id, at: k.at, sure: k.sure === true };
    }
    const id = psString(l.sha) || String(l.number);
    const seen = seenStep(this.#seen, id, v.at as number);
    if (seen !== this.#seen) {
      this.#seen = seen;
      try { const f = this.#state(); setContentAtomic(f, JSON.stringify(seen), `${f}.${process.pid}.tmp`); } catch { /* réécrit au prochain changement */ }
    }
    const given = l.deployedAt as number | null;
    this.#stamp = stamp;
    return (this.#view = { at: v.at, number: l.number, sha: l.sha, pending: l.pending, pendingSince: l.pendingSince, since: given ?? seen.at, sinceSure: given != null || seen.sure });
  }
}
