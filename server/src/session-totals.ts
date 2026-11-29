// Compactions et relevé de coût d'une session, d'après son transcript.
//  - une compaction est une ligne `compact_boundary` : son déclencheur (`auto`, `manual`), la taille du contexte avant
//    (`preTokens`) et, quand Claude Code la note, après (`postTokens`) ;
//  - le coût est une ligne `cost-state`, que Claude Code réécrit par moments (fin de tour, arrêt) : le cumul de la
//    session depuis son premier démarrage — coût au tarif de l'API tel qu'il le calcule, temps passé dans l'API et
//    dans les outils, lignes ajoutées et retirées, usage par modèle. La ligne n'a pas d'heure : on la date par
//    `startTime + totalDuration`. Seule la dernière compte.
// Format non documenté : ce qui ne se lit pas est rendu absent. Lu par /api/indicators (indicators.ts), à partir de
// l'octet déjà lu.

export interface Compaction { at: number | null; trigger: string; pre: number | null; post: number | null }
export interface CostModel { model: string; usd: number; out: number }
export interface CostState { usd: number; at: number | null; apiMs: number; toolMs: number; added: number; removed: number; models: CostModel[] }
export interface TotalScan {
  offset: number;
  /** Les dernières compactions, la plus récente en dernier ; `n` les compte toutes. */
  compactions: Compaction[]; n: number; auto: number;
  cost: CostState | null;
}
export const newTotals = (): TotalScan => ({ offset: 0, compactions: [], n: 0, auto: 0, cost: null });

export interface CompactionsView { n: number; auto: number; last: Compaction[] }

const COMPACT = Buffer.from('"subtype":"compact_boundary"'), COST = Buffer.from('{"type":"cost-state"');
export const TOTALS_MIN = Math.min(COMPACT.length, COST.length);
const CHUNK = 4 * 1024 * 1024, MAX_COST_LINE = 256 * 1024, MAX_KEPT = 6, MAX_MODELS = 4;
const num = (v: unknown): number => typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0;

/** Ligne `compact_boundary` → la compaction ; null si la ligne n'en est pas une (texte cité, sous-agent). PURE. */
export function compactionOf(line: string): Compaction | null {
  if (!line.startsWith('{"parentUuid"') || line.includes('"isSidechain":true')) return null;
  const at = line.indexOf('"subtype":"compact_boundary"');
  if (at < 0 || !/"type":"system"/.test(line.slice(Math.max(0, at - 40), at))) return null;
  const meta = line.indexOf('"compactMetadata":{', at), m = meta >= 0 ? line.slice(meta, meta + 4000) : '';
  const n = (k: string): number | null => { const x = new RegExp(`"${k}":(\\d{1,12})[,}]`).exec(m); return x ? Number(x[1]) : null; };
  const t = Date.parse(/"timestamp":"([^"]{10,40})"/.exec(line)?.[1] ?? '');
  return { at: Number.isFinite(t) ? t : null, trigger: /"trigger":"([a-z_]{1,20})"/.exec(m)?.[1] ?? '', pre: n('preTokens'), post: n('postTokens') };
}

/** Ligne `cost-state` → le relevé ; null si elle ne se lit pas. PURE. */
export function costOf(line: string): CostState | null {
  if (!line.startsWith('{"type":"cost-state"') || line.length > MAX_COST_LINE) return null;
  let o: Record<string, unknown>;
  try { o = JSON.parse(line) as Record<string, unknown>; } catch { return null; }
  if (typeof o.totalCostUSD !== 'number' || !Number.isFinite(o.totalCostUSD) || o.totalCostUSD < 0) return null;
  const start = num(o.startTime), at = start > 0 ? start + num(o.totalDuration) : null;
  const usage = o.modelUsage && typeof o.modelUsage === 'object' && !Array.isArray(o.modelUsage) ? o.modelUsage as Record<string, unknown> : {};
  const models: CostModel[] = [];
  for (const [model, v] of Object.entries(usage)) {
    if (!v || typeof v !== 'object' || !/^[A-Za-z0-9.\-[\]<>_]{1,80}$/.test(model)) continue;
    const u = v as Record<string, unknown>;
    models.push({ model, usd: num(u.costUSD), out: num(u.outputTokens) });
  }
  models.sort((x, y) => y.usd - x.usd || y.out - x.out);
  return { usd: o.totalCostUSD, at, apiMs: num(o.totalAPIDuration), toolMs: num(o.totalToolDuration), added: num(o.totalLinesAdded), removed: num(o.totalLinesRemoved), models: models.slice(0, MAX_MODELS) };
}

/** Relève dans `buf` (lu à l'octet `base`) les compactions et le dernier relevé de coût, et renvoie l'octet d'où
 *  reprendre. Une ligne pas encore finie est relue à la tranche suivante ; `whole` : `buf` est le fichier entier. PURE. */
export function scanTotals(buf: Buffer, base: number, acc: TotalScan, whole = false): number {
  let i = 0, a = -2, b = -2;
  for (;;) {
    if (a !== -1 && a < i) a = buf.indexOf(COMPACT, i);
    if (b !== -1 && b < i) b = buf.indexOf(COST, i);
    const cost = b >= 0 && (a < 0 || b < a), at = cost ? b : a;
    if (at < 0) break;
    const start = buf.lastIndexOf(10, at) + 1;
    let end = buf.indexOf(10, at);
    if (end < 0) {
      if (!whole && buf.length < CHUNK) return base + Math.max(i, start);   // ligne pas finie : relue en entier
      end = buf.length;
    }
    if (cost) { if (at === start) { const c = costOf(buf.toString('utf8', start, end)); if (c) acc.cost = c; } }
    else {
      // La ligne d'une compaction peut être longue (messages gardés, outils connus) : son début et ses métadonnées suffisent.
      const meta = buf.indexOf('"compactMetadata":{', at), cut = meta >= 0 && meta < end ? Math.min(end, meta + 4000) : Math.min(end, at + 2000);
      const head = buf.toString('utf8', start, cut), tail = cut < end ? buf.toString('latin1', Math.max(cut, end - 600), end) : '';
      const c = compactionOf(head);
      if (c) {
        if (c.at === null) { const t = Date.parse(/"timestamp":"([^"]{10,40})"/.exec(tail)?.[1] ?? ''); if (Number.isFinite(t)) c.at = t; }
        acc.n++; if (c.trigger === 'auto') acc.auto++;
        acc.compactions.push(c);
        if (acc.compactions.length > MAX_KEPT) acc.compactions.shift();
      }
    }
    i = Math.min(buf.length, end + 1);
  }
  return base + (whole ? buf.length : Math.max(i, buf.lastIndexOf(10) + 1));
}

/** Ce que /api/indicators rend des compactions : les plus récentes d'abord ; null sans compaction. PURE. */
export function compactionsView(acc: TotalScan): CompactionsView | null {
  return acc.n ? { n: acc.n, auto: acc.auto, last: acc.compactions.slice().reverse() } : null;
}
