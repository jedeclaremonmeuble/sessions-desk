// NIVEAU DE RISQUE D'UNE PULL REQUEST (module « risk ») : ce que la session a conclu de sa propre évaluation du risque,
// lu dans la description de sa pull request, pour que la page le montre en jauge (faible, moyen, élevé).
//
// Rien ici ne connaît la grille d'un dépôt : la ligne qui porte le niveau et les mots de chaque niveau viennent de la
// configuration du poste — `{ "line": "^Risque\\s*:\\s*(.+)$", "levels": { "low": ["faible"], "medium": ["moyen"],
// "high": ["élevé"] } }`. La description est relue avec l'état de la PR (gitpr.ts, `gh pr view`, toutes les 5 min),
// seulement quand le module est allumé ; elle n'est pas gardée, seul le niveau trouvé l'est (`PrInfo.risk`).
// Lecture seule ; rechargé à chaud.

export type RiskLevel = 'low' | 'medium' | 'high';
export const RISK_LEVELS: readonly RiskLevel[] = ['low', 'medium', 'high'];

export interface RiskModule {
  /** Expression régulière appliquée à chaque ligne de la description, sans casse ; son premier groupe est le niveau. */
  line: RegExp;
  /** Les mots de chaque niveau, sans casse ni accent (riskKey). */
  levels: Record<RiskLevel, string[]>;
}
/** Ce que la PR dit de son risque : le niveau rangé, et le texte de la ligne tel qu'écrit (200 caractères au plus). */
export interface PrRisk { level: RiskLevel; text: string }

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

/** Le niveau de risque que dit une description de PR ; null : aucune ligne ne le dit, ou d'un mot qui n'est rangé nulle
 *  part. La première ligne qui correspond l'emporte. La mise en forme Markdown autour (gras, italique, code, puce,
 *  citation) est ignorée ; le mot n'a qu'à COMMENCER le groupe (« élevé (zone sensible) »). Les niveaux sont essayés du
 *  plus haut au plus bas : un doute ne se lit jamais plus bas qu'il n'est écrit. PURE. */
export function riskOf(body: string | null | undefined, mod: RiskModule): PrRisk | null {
  if (!body) return null;
  for (const raw of body.split(/\r?\n/)) {
    const l = raw.replace(/^\s*(?:>\s*)*(?:[-*+]\s+)?/, '').replace(/[*_`]/g, '').trim();
    if (!l) continue;
    const m = mod.line.exec(l); if (!m || typeof m[1] !== 'string') continue;
    const said = riskKey(m[1]);
    for (const level of [...RISK_LEVELS].reverse()) {
      if (mod.levels[level].some((w) => said === w || (said.startsWith(w) && !/[\p{L}\p{N}]/u.test(said.charAt(w.length))))) return { level, text: l.slice(0, 200) };
    }
    return null;
  }
  return null;
}
