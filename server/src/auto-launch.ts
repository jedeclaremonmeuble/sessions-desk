// LANCEMENT AUTOMATIQUE DES PROPOSITIONS — clé `autoLaunch` de config.json.
//
//   "autoLaunch": { "suggestions": ["^purge (le|les) (worktree|wt)\\b"], "afterSeconds": 20 }
//
// Une session au repos dont la proposition de prompt (ligne 💡, lue à l'écran) correspond à l'un des motifs est lancée
// par le serveur principal, comme le bouton « Lancer » de la page : la proposition est relue à l'écran juste avant,
// et l'envoi refusé si elle a changé. UNE fois par tour : la même proposition, au même tour, n'est jamais relancée,
// même si l'envoi a échoué. `afterSeconds` laisse le temps de voir passer la proposition et de répondre autre chose.
// Et pas de nouveau la même proposition sur la même session moins de REPEAT_GAP_MS après : une session qui surveille
// déjà répond en quelques secondes et repropose la même ligne au tour suivant, ce qui la relançait toutes les 25 s.
// Absente, ou sans motif valable : rien n'est lancé.
//
// La page montre l'heure du départ (autoLaunchView) et un bouton « Retenir » (POST /api/auto-launch/hold { id, on }) : la
// proposition retenue ne part pas à ce tour. Gardé sur disque : fusionner, c'est redéployer, et le serveur redémarre.
import type { Session } from './state.ts';
import { GUID, ieq, readJson, setContentAtomic } from './util.ts';

export interface AutoLaunch { suggestions: RegExp[]; afterSeconds: number }
export const NO_AUTO_LAUNCH: AutoLaunch = { suggestions: [], afterSeconds: 20 };
const MAX_PATTERNS = 20;
/** Écart minimal entre deux lancements de la même proposition sur la même session : une vraie surveillance dure des
 *  heures, un tour qui la repropose aussitôt est une boucle. */
export const REPEAT_GAP_MS = 30 * 60e3;

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null);

/** Clé `autoLaunch` : motifs (expressions régulières, casse ignorée ; un motif illisible est ignoré sans éteindre les
 *  autres), délai de 0 à 3 600 s (20 par défaut). Pure. */
export function parseAutoLaunch(raw: unknown): AutoLaunch {
  const o = obj(obj(raw)?.autoLaunch); if (!o) return { ...NO_AUTO_LAUNCH, suggestions: [] };
  const suggestions: RegExp[] = [];
  for (const p of Array.isArray(o.suggestions) ? o.suggestions.slice(0, MAX_PATTERNS) : []) {
    if (typeof p !== 'string' || !p.trim() || p.length > 300) continue;
    try { suggestions.push(new RegExp(p, 'i')); } catch { /* motif illisible : ignoré */ }
  }
  const s = o.afterSeconds;
  return { suggestions, afterSeconds: typeof s === 'number' && Number.isFinite(s) && s >= 0 && s <= 3600 ? s : NO_AUTO_LAUNCH.afterSeconds };
}

/** Ce qui identifie « cette proposition, à ce tour » : déjà lancée ⇒ jamais relancée. */
export const autoLaunchKey = (s: Pick<Session, 'sessionId' | 'statusSince'>, text: string): string => `${s.sessionId}|${s.statusSince}|${text}`;

/** Ce qui identifie « cette proposition, sur cette session », tous tours confondus (écart REPEAT_GAP_MS). */
export const autoLaunchRepeatKey = (s: Pick<Session, 'sessionId'>, text: string): string => `${s.sessionId}|${text}`;

/** Propositions à lancer maintenant, dans l'ordre des sessions : session avec terminal, au repos depuis `afterSeconds`,
 *  proposition qui correspond à un motif, pas encore lancée à ce tour (`done`), ni sur cette session depuis moins de
 *  REPEAT_GAP_MS (`last` : autoLaunchRepeatKey → heure du dernier lancement). Pure. */
export function autoLaunchDue(sessions: Session[], rule: AutoLaunch, done: ReadonlySet<string>, now: number, last: ReadonlyMap<string, number> = new Map()): { session: Session; text: string }[] {
  if (!rule.suggestions.length) return [];
  const out: { session: Session; text: string }[] = [];
  for (const s of sessions) {
    const text = typeof s.suggestion === 'string' ? s.suggestion.trim() : '';
    if (s.headless || !ieq(s.status, 'idle') || !text) continue;
    if (now - Number(s.statusSince || 0) < rule.afterSeconds * 1000) continue;
    if (done.has(autoLaunchKey(s, text)) || !rule.suggestions.some((re) => re.test(text))) continue;
    if (now - (last.get(autoLaunchRepeatKey(s, text)) ?? -Infinity) < REPEAT_GAP_MS) continue;
    out.push({ session: s, text });
  }
  return out;
}

/** Ce que la page montre d'une session : la proposition, et son départ (`at`) ou le fait qu'elle est retenue. */
export interface AutoLaunchEntry { text: string; at?: number; held?: true }

/** Propositions qui partiront seules, et celles qu'on a retenues, par identifiant de session. Mêmes conditions que
 *  `autoLaunchDue`, sans attendre le délai. Pure. */
export function autoLaunchView(sessions: Session[], rule: AutoLaunch, done: ReadonlySet<string>, holds: ReadonlySet<string>, last: ReadonlyMap<string, number> = new Map()): Record<string, AutoLaunchEntry> {
  const out: Record<string, AutoLaunchEntry> = {};
  if (!rule.suggestions.length) return out;
  for (const s of sessions) {
    const text = typeof s.suggestion === 'string' ? s.suggestion.trim() : '';
    if (s.headless || !s.sessionId || !ieq(s.status, 'idle') || !text || !rule.suggestions.some((re) => re.test(text))) continue;
    const key = autoLaunchKey(s, text);
    if (holds.has(key)) { out[s.sessionId] = { text, held: true }; continue; }
    if (done.has(key)) continue;
    out[s.sessionId] = { text, at: Math.max(Number(s.statusSince || 0) + rule.afterSeconds * 1000, (last.get(autoLaunchRepeatKey(s, text)) ?? -Infinity) + REPEAT_GAP_MS) };
  }
  return out;
}

const HOLDS_MAX = 200;
/** Propositions retenues, une par session (identifiant → autoLaunchKey), gardées dans `file`. La clé porte le tour : au
 *  tour suivant, elle ne retient plus rien. */
export class AutoLaunchHolds {
  readonly #file: string;
  #all: Map<string, string> | null = null;
  constructor(file: string) { this.#file = file; }
  #load(): Map<string, string> {
    if (this.#all) return this.#all;
    const m = new Map<string, string>();
    for (const [id, k] of Object.entries(obj(readJson(this.#file)) ?? {})) if (GUID.test(id) && typeof k === 'string' && k.startsWith(id + '|')) m.set(id, k);
    return (this.#all = m);
  }
  #save(): void { try { setContentAtomic(this.#file, JSON.stringify(Object.fromEntries(this.#load()))); } catch { /* gardé en mémoire */ } }
  keys(): Set<string> { return new Set(this.#load().values()); }
  set(s: Pick<Session, 'sessionId' | 'statusSince'>, text: string): boolean {
    if (!GUID.test(s.sessionId)) return false;
    const m = this.#load(); m.delete(s.sessionId); m.set(s.sessionId, autoLaunchKey(s, text));
    while (m.size > HOLDS_MAX) m.delete(m.keys().next().value!);
    this.#save(); return true;
  }
  drop(id: string): boolean { const had = this.#load().delete(id); if (had) this.#save(); return had; }
}
