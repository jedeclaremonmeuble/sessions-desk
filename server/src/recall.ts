// RAPPEL DES PROMPTS — ↑ / ↓ dans la zone de réponse, comme dans le terminal de Claude Code : les prompts déjà tapés
// reviennent un à un, du plus récent au plus ancien. Comme le terminal, la liste vient de `history.jsonl` : ceux de la
// session d'abord, puis ceux des autres sessions du même dossier. Un message tapé par une autre session ou une
// diffusion (foreignPrompts) n'en fait pas partie : ce n'est pas la personne qui l'a écrit.
// Claude Code remplace dans `display` un long collage par « [Pasted text #N +L lines] » et garde le texte dans
// `pastedContents` : le rappel le remet en place, pour retrouver le prompt tel qu'il a été envoyé.

/** Une ligne de `history.jsonl` gardée pour le rappel. */
export interface RecallRow { sid: string; project: string; text: string; foreign: boolean }

export const RECALL_MAX = 100;
const MAX_TEXT = 20_000;   // comme la zone de réponse (maxLength)

/** Le texte du prompt, collages remis en place (ceux dont le texte n'est pas dans la ligne restent tels quels). PURE. */
export function expandPasted(display: string, pasted: unknown): string {
  const p = pasted && typeof pasted === 'object' ? pasted as Record<string, { content?: unknown; type?: unknown } | null> : null;
  if (!p) return display;
  return display.replace(/\[Pasted text #(\d+)[^\]]*\]/g, (all, n: string) => {
    const c = p[n]?.content;
    return typeof c === 'string' && (p[n]?.type ?? 'text') === 'text' ? c : all;
  });
}

/** Clé de comparaison d'un dossier : sans casse, barres unifiées, sans barre finale. PURE. */
export const projectKey = (p: string): string => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

/** Les prompts à rappeler pour la session `sid` dont le dossier est `cwd`, du plus récent au plus ancien : les siens,
 *  puis ceux des autres sessions du même dossier (celui de ses lignes, sinon `cwd`). Sans doublon (le plus récent
 *  gagne), sans texte vide, au plus `max`. `rows` est dans l'ordre du fichier (du plus ancien au plus récent). PURE. */
export function recallList(rows: readonly RecallRow[], sid: string, cwd: string, max = RECALL_MAX): string[] {
  const own = rows.filter((r) => r.sid === sid && !r.foreign);
  const projects = new Set(own.map((r) => projectKey(r.project)).filter(Boolean));
  if (cwd) projects.add(projectKey(cwd));
  const others = rows.filter((r) => r.sid !== sid && !r.foreign && projects.has(projectKey(r.project)));
  const out: string[] = [], seen = new Set<string>();
  for (const r of [...own.reverse(), ...others.reverse()]) {
    const t = r.text.slice(0, MAX_TEXT);
    if (!t.trim() || seen.has(t)) continue;
    seen.add(t); out.push(t);
    if (out.length >= max) break;
  }
  return out;
}
