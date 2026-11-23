// Versions que le lanceur publie dans `versions.json` : la sienne (un numéro et un commit) et celle de chaque
// composant qu'il suit en production, avec le nombre de commits de la branche principale que chacun ne porte pas
// encore. Le serveur ne calcule rien : il lit, borne et convertit les heures (secondes epoch → ms) ; la page
// décide quoi montrer et à partir de quand un retard se signale (`versionsView`).
import { psString } from './util.ts';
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
    ? { number: count(l.number), sha: text(l.sha, 40), committedAt: ms(l.committedAt), ...late(l) } : null;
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
  return { at, launcher, master, prod };
}
