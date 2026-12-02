// TOUTES LES PULL REQUESTS D'UNE SESSION.
//
// Claude Code écrit une ligne `pr-link` dans le transcript chaque fois que la session ouvre ou touche une pull request.
// `Dashboard.meta` n'en gardait que la dernière : une session qui en a ouvert plusieurs (un lot après l'autre) ne
// montrait que celle-là. Ce module garde la liste entière, de la plus ancienne à la plus récente.
//
// `meta` ne relit que la fin du transcript (512 Ko) : les lignes `pr-link` plus anciennes n'y sont plus. La liste se
// complète donc de deux façons : à chaque lecture, par ce que la fin apporte (mergePrs) ; et une fois par transcript
// plus long que cette fin, par une lecture entière faite HORS de la boucle d'état, ligne à ligne (scanPrLinks).
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';

export interface SessionPr { pr: number; url: string }
/** Nombre de pull requests gardées par session (les plus récentes). */
export const PRS_MAX = 30;
const MARK = '{"type":"pr-link"';

const clean = (pr: unknown, url: unknown): SessionPr | null =>
  typeof pr === 'number' && Number.isInteger(pr) && pr > 0 && typeof url === 'string' && url.length <= 500 && /^https?:\/\/\S+$/.test(url) ? { pr, url } : null;

/** La pull request d'une ligne `pr-link` du transcript ; null pour toute autre ligne, ou une ligne illisible. PURE. */
export function prLinkOf(line: string): SessionPr | null {
  if (!line.startsWith(MARK)) return null;
  try { const j = JSON.parse(line) as Record<string, unknown>; return clean(j.prNumber, j.prUrl); } catch { return null; }
}

/** Une liste relue du cache : les entrées bien formées, sans doublon. PURE. */
export function cleanPrs(v: unknown): SessionPr[] {
  const seen: SessionPr[] = [];
  for (const x of Array.isArray(v) ? v : []) { const p = x && typeof x === 'object' ? clean((x as { pr?: unknown }).pr, (x as { url?: unknown }).url) : null; if (p) seen.push(p); }
  return mergePrs([], seen);
}

/** La liste connue, complétée par les pull requests `seen` (dans l'ordre où le transcript les cite) : une pull request
 *  revue passe en dernier, la plus récente est donc toujours la dernière. PRS_MAX au plus. PURE. */
export function mergePrs(known: readonly SessionPr[], seen: readonly SessionPr[]): SessionPr[] {
  let out = [...known];
  for (const s of seen) { out = out.filter((k) => k.url !== s.url); out.push(s); }
  return out.slice(-PRS_MAX);
}

/** Toutes les pull requests d'un transcript, lu en entier ligne à ligne sans bloquer la boucle. null : illisible. */
export async function scanPrLinks(path: string): Promise<SessionPr[] | null> {
  const seen: SessionPr[] = [];
  try {
    const rl = createInterface({ input: createReadStream(path, { encoding: 'utf8' }), crlfDelay: Infinity });
    for await (const l of rl) { const p = prLinkOf(l); if (p && seen[seen.length - 1]?.url !== p.url) seen.push(p); }
  } catch { return null; }
  return mergePrs([], seen);
}

/** Ce que la page reçoit : les AUTRES pull requests de la session (pas la courante), de la plus récente à la plus
 *  ancienne, avec leur état quand il est connu. PURE. */
export function otherPrs(prs: readonly SessionPr[] | undefined, current: string | null, stateOf: (url: string) => string | null): { pr: number; url: string; state?: string }[] {
  return (prs ?? []).filter((p) => p.url !== current).reverse().map((p) => { const s = stateOf(p.url); return { pr: p.pr, url: p.url, ...(s ? { state: s } : {}) }; });
}
