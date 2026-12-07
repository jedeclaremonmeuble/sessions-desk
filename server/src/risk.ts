// NIVEAU DE RISQUE D'UNE PULL REQUEST (module « risk ») : ce que la session a conclu de sa propre évaluation du risque,
// lu dans la description de sa pull request, pour que la page le montre en jauge (faible, moyen, élevé), avec les
// critères qui l'ont fait conclure en infobulle.
//
// Rien ici ne connaît la grille d'un dépôt : la ligne qui porte le niveau et les mots de chaque niveau viennent de la
// configuration du poste — `{ "line": "^Risque\\s*:\\s*(.+)$", "levels": { "low": ["faible"], "medium": ["moyen"],
// "high": ["élevé"] } }`. Les critères sont les autres lignes de la section qui porte cette ligne. La description est
// relue avec l'état de la PR (gitpr.ts, `gh pr view`, toutes les 5 min), seulement quand le module est allumé ; elle
// n'est pas gardée, seuls le niveau et les critères le sont (`PrInfo.risk`). Lecture seule ; rechargé à chaud.

export type RiskLevel = 'low' | 'medium' | 'high';
export const RISK_LEVELS: readonly RiskLevel[] = ['low', 'medium', 'high'];

export interface RiskModule {
  /** Expression régulière appliquée à chaque ligne de la description, sans casse ; son premier groupe est le niveau. */
  line: RegExp;
  /** Les mots de chaque niveau, sans casse ni accent (riskKey). */
  levels: Record<RiskLevel, string[]>;
}
/** Un critère de l'évaluation : une ligne de sa section, et le niveau qu'elle dit (le dernier mot rangé qu'elle porte,
 *  « … (moyen) », « … élevé d'office ») ; null : elle n'en dit pas. */
export interface RiskCriterion { text: string; level: RiskLevel | null }
/** Ce que la PR dit de son risque : le niveau rangé, le texte de la ligne tel qu'écrit (200 caractères au plus), et les
 *  autres lignes de sa section — les critères qui l'ont fait conclure (RISK_CRITERIA au plus). */
export interface PrRisk { level: RiskLevel; text: string; criteria: RiskCriterion[] }
/** Critères gardés par PR, 200 caractères chacun. */
export const RISK_CRITERIA = 10;

/** Un mot comparable : minuscules, sans accent, sans espace autour. PURE. */
export const riskKey = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null);

/** Section `modules.risk` : une ligne compilable qui a un groupe, et au moins un mot rangé ; sinon null (module éteint).
 *  10 mots par niveau, 40 caractères chacun. PURE. */
export function parseRisk(v: unknown): RiskModule | null {
  const o = obj(v); if (!o || typeof o.line !== 'string' || !o.line.trim() || o.line.length > 300) return null;
  let line: RegExp;
  try { line = new RegExp(o.line, 'iu'); } catch { return null; }
  // Un groupe au moins : le niveau, c'est lui.
  if ((new RegExp(o.line + '|', 'u').exec('')?.length ?? 0) < 2) return null;
  const lv = obj(o.levels); if (!lv) return null;
  const words = (x: unknown): string[] => (Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string' && !!s.trim() && s.length <= 40).slice(0, 10).map(riskKey) : []);
  const levels = { low: words(lv.low), medium: words(lv.medium), high: words(lv.high) };
  return levels.low.length + levels.medium.length + levels.high.length ? { line, levels } : null;
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Le niveau que dit une ligne : son dernier mot rangé, entier (« faiblement » n'est pas « faible ») ; null : aucun. PURE. */
export function levelIn(line: string, mod: RiskModule): RiskLevel | null {
  const said = riskKey(line); let best: { at: number; level: RiskLevel } | null = null;
  for (const level of RISK_LEVELS) for (const w of mod.levels[level]) {
    for (const m of said.matchAll(new RegExp('(?<![\\p{L}\\p{N}])' + escapeRe(w) + '(?![\\p{L}\\p{N}])', 'gu'))) {
      if (!best || m.index >= best.at) best = { at: m.index, level };
    }
  }
  return best ? best.level : null;
}

const isHeading = (l: string): boolean => /^\s{0,3}#{1,6}\s/.test(l);
/** Les critères de la section qui porte la ligne du niveau (ligne `at`) : ses autres lignes non vides, du titre qui la
 *  précède jusqu'au titre suivant, ou avant, au premier bloc de code ou trait horizontal après elle (ce qui suit, un
 *  plan, une signature, n'est plus l'évaluation). Sans les blocs de code d'avant. Gras et code effacés, le reste tel
 *  qu'écrit. PURE. */
function criteriaAround(lines: readonly string[], at: number, mod: RiskModule): RiskCriterion[] {
  let from = at; while (from > 0 && !isHeading(lines[from - 1]!)) from--;
  const out: RiskCriterion[] = []; let fence = false;
  for (let k = from; k < lines.length && out.length < RISK_CRITERIA; k++) {
    const raw = lines[k]!;
    if (k > at && (isHeading(raw) || /^\s*(```|~~~|---+\s*$|\*\*\*+\s*$|___+\s*$)/.test(raw))) break;
    if (/^\s*(```|~~~)/.test(raw)) { fence = !fence; continue; }
    if (fence || k === at) continue;
    const text = raw.replace(/^\s*(?:>\s*)*/, '').replace(/\*\*|__|`/g, '').trim();
    if (text) out.push({ text: text.slice(0, 200), level: levelIn(text, mod) });
  }
  return out;
}

/** Le niveau de risque que dit une description de PR, et les critères de sa section (criteriaAround) ; null : aucune
 *  ligne ne le dit, ou d'un mot qui n'est rangé nulle part. La première ligne qui correspond l'emporte. La mise en forme
 *  Markdown autour (gras, italique, code, puce, citation) est ignorée ; le mot n'a qu'à COMMENCER le groupe (« élevé
 *  (zone sensible) »). Les niveaux sont essayés du plus haut au plus bas : un doute ne se lit jamais plus bas qu'il
 *  n'est écrit. PURE. */
export function riskOf(body: string | null | undefined, mod: RiskModule): PrRisk | null {
  if (!body) return null;
  const lines = body.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!.replace(/^\s*(?:>\s*)*(?:[-*+]\s+)?/, '').replace(/[*_`]/g, '').trim();
    if (!l) continue;
    const m = mod.line.exec(l); if (!m || typeof m[1] !== 'string') continue;
    const said = riskKey(m[1]);
    for (const level of [...RISK_LEVELS].reverse()) {
      if (mod.levels[level].some((w) => said === w || (said.startsWith(w) && !/[\p{L}\p{N}]/u.test(said.charAt(w.length))))) return { level, text: l.slice(0, 200), criteria: criteriaAround(lines, i, mod) };
    }
    return null;
  }
  return null;
}
