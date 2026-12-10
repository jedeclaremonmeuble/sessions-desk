// RELEVÉ D'UNE SESSION pour l'écran « Toutes les sessions » : tokens, modèle, échanges, outils, compactions, coût,
// durée active.
//
// Tenu par la passe d'indexation (search.ts, `index`), qui lit déjà chaque transcript depuis l'octet où elle s'était
// arrêtée : le relevé s'additionne au même rythme et se garde dans le manifeste de l'index, à côté de l'octet lu. Il
// part ensuite vers Typesense avec la fiche de la session (search-remote.ts, `sessionDoc`), ce qui le rend lisible et
// triable sur tous les postes.
//
// Ce qui est compté : la session elle-même, sans ses sous-agents (leurs transcripts sont à part) ni ses copies de
// requête. Une réponse du modèle s'écrit en plusieurs lignes (une par bloc, même identifiant, même `usage`) : elle
// n'est comptée qu'une fois. Le coût est celui que Claude Code note dans sa dernière ligne `cost-state` (tarif de
// l'API, cumul de la session) ; absent si la session n'en a pas écrit. La durée active est la somme des écarts de
// moins de 5 min entre deux lignes datées du transcript : un silence plus long (la session attend une réponse, la nuit,
// un tour laissé en suspens) n'y compte pas. Les lignes `turn_duration` ne servent qu'à compter les tours : leur
// durée inclut l'attente d'une réponse à une question posée en cours de tour, et un long tour recouvre les suivants
// (vu : 36 h pour un tour, 80 h pour une session de 20 h d'activité).

/** Le relevé replié d'un transcript. Noms courts : il est gardé, par transcript, dans le manifeste de l'index. */
export interface SessionStats {
  /** Tokens : entrée, cache écrit, cache lu, sortie. */
  ti: number; tw: number; tr: number; to: number;
  /** Tokens de sortie par modèle (les plus gros seulement). */
  m: Record<string, number>;
  /** Messages de la personne, appels d'outil, compactions. */
  u: number; tools: number; c: number;
  /** Durée active (ms) : écarts de moins de 5 min entre deux lignes ; heure de la dernière ligne lue (ms) ; tours
   *  terminés. */
  w: number; lt: number; turns: number;
  /** Dernier relevé de coût : coût (USD), lignes ajoutées et retirées, temps passé dans l'API (ms) ; usd < 0 : aucun. */
  usd: number; add: number; del: number; api: number;
  /** Identifiants des dernières réponses comptées (une réponse s'écrit en plusieurs lignes). */
  ids: string[];
}
export const newStats = (): SessionStats => ({ ti: 0, tw: 0, tr: 0, to: 0, m: {}, u: 0, tools: 0, c: 0, w: 0, lt: 0, turns: 0, usd: -1, add: 0, del: 0, api: 0, ids: [] });

const MAX_IDS = 8, MAX_MODELS = 6;
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

/** Une réponse du modèle (ligne `assistant` déjà lue) : ses tokens, une fois par identifiant, et ses appels d'outil.
 *  PURE (modifie `s`). */
export function applyAssistant(s: SessionStats, message: unknown): void {
  if (!message || typeof message !== 'object') return;
  const m = message as { id?: unknown; model?: unknown; usage?: unknown; content?: unknown };
  if (Array.isArray(m.content)) for (const b of m.content as { type?: unknown }[]) if (b && b.type === 'tool_use') s.tools++;
  const model = typeof m.model === 'string' ? m.model.slice(0, 80) : '';
  if (typeof m.id !== 'string' || !m.id || !m.usage || typeof m.usage !== 'object' || !model || model.startsWith('<')) return;
  if (s.ids.includes(m.id)) return;
  s.ids.push(m.id); if (s.ids.length > MAX_IDS) s.ids.shift();
  const u = m.usage as Record<string, unknown>;
  const out = num(u.output_tokens);
  s.ti += num(u.input_tokens); s.tw += num(u.cache_creation_input_tokens); s.tr += num(u.cache_read_input_tokens); s.to += out;
  s.m[model] = (s.m[model] ?? 0) + out;
  const keys = Object.keys(s.m);
  if (keys.length > MAX_MODELS) {   // le plus petit sort, sauf celui qu'on vient de compter
    const drop = keys.filter((k) => k !== model).sort((a, b) => s.m[a]! - s.m[b]!)[0];
    if (drop !== undefined) delete s.m[drop];
  }
}

/** Au-delà, un écart entre deux lignes est un silence : il ne compte pas dans la durée active. */
export const ACTIVE_GAP_MS = 5 * 60 * 1000;
/** L'heure d'une ligne : son champ `timestamp` de premier niveau, reconnu à son voisin `uuid` (un `timestamp` cité
 *  dans un texte est échappé, et celui d'un résultat d'outil n'a pas ce voisin). Les lignes sans `uuid` (requêtes,
 *  liens de PR, file d'attente) ne sont pas datées : leurs voisines le sont. */
const STAMP = /"uuid":"[0-9a-f-]{36}","timestamp":"([^"]+)"|"timestamp":"([^"]+)","uuid":"[0-9a-f-]{36}"/;

/** Une ligne du transcript : son écart avec la précédente s'ajoute à la durée active s'il fait moins de 5 min ; une
 *  ligne `turn_duration` compte un tour. Une ligne plus ancienne que la dernière lue (écrite dans le désordre) n'ajoute
 *  rien. PURE (modifie `s`). */
export function applyLine(s: SessionStats, line: string): void {
  if (line.includes('"subtype":"turn_duration"')) s.turns++;
  const m = STAMP.exec(line);
  const t = m ? Date.parse(m[1] ?? m[2]!) : NaN;
  if (!(t > 0)) return;
  if (s.lt > 0 && t > s.lt && t - s.lt <= ACTIVE_GAP_MS) s.w += t - s.lt;
  if (t > s.lt) s.lt = t;
}

/** Le dernier relevé de coût de la session (session-totals.ts, `costOf`). PURE (modifie `s`). */
export function applyCost(s: SessionStats, c: { usd: number; apiMs: number; added: number; removed: number }): void {
  s.usd = c.usd; s.api = c.apiMs; s.add = c.added; s.del = c.removed;
}

/** Le relevé tel que le manifeste le rend ; null s'il ne se lit pas. PURE. */
export function readStats(v: unknown): SessionStats | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const m: Record<string, number> = {};
  if (o.m && typeof o.m === 'object' && !Array.isArray(o.m)) for (const [k, n] of Object.entries(o.m as Record<string, unknown>)) if (k && k.length <= 80) m[k] = num(n);
  return {
    ti: num(o.ti), tw: num(o.tw), tr: num(o.tr), to: num(o.to), m,
    u: num(o.u), tools: num(o.tools), c: num(o.c), w: num(o.w), lt: num(o.lt), turns: num(o.turns),
    usd: typeof o.usd === 'number' && Number.isFinite(o.usd) && o.usd >= 0 ? o.usd : -1, add: num(o.add), del: num(o.del), api: num(o.api),
    ids: Array.isArray(o.ids) ? o.ids.filter((x): x is string => typeof x === 'string').slice(-MAX_IDS) : [],
  };
}

/** Deux transcripts d'une même session (rangés sous deux dossiers de projet) : leurs relevés additionnés, le coût le
 *  plus haut (chacun est un cumul). PURE. */
export function mergeStats(a: SessionStats, b: SessionStats): SessionStats {
  const m: Record<string, number> = { ...a.m };
  for (const [k, n] of Object.entries(b.m)) m[k] = (m[k] ?? 0) + n;
  const hi = b.usd > a.usd ? b : a;
  return { ti: a.ti + b.ti, tw: a.tw + b.tw, tr: a.tr + b.tr, to: a.to + b.to, m, u: a.u + b.u, tools: a.tools + b.tools, c: a.c + b.c,
    w: a.w + b.w, lt: Math.max(a.lt, b.lt), turns: a.turns + b.turns,
    usd: hi.usd, add: hi.add, del: hi.del, api: hi.api, ids: [] };
}

/** Le modèle qui a le plus écrit ; '' s'il n'y en a pas. PURE. */
export function mainModel(s: SessionStats): string {
  let best = '', n = -1;
  for (const [k, v] of Object.entries(s.m)) if (v > n || (v === n && k < best)) { best = k; n = v; }
  return best;
}
