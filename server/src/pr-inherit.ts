// PULL REQUEST HÉRITÉE — la pull request d'une session vient de son transcript (ligne `pr-link`, écrite par Claude
// Code quand la session la crée). Une session neuve ouverte par une passation de contexte (handoff.ts) continue le même
// travail sans cette ligne : son badge de PR, l'état de la PR et les alertes de déploiement rattachées disparaîtraient.
// Le serveur note donc, à la passation, la PR de l'ancienne session sous l'identifiant de la neuve
// (state/sessions-dashboard-pr-inherit.json). Ce n'est qu'un défaut : dès que le transcript de la session neuve porte
// sa propre ligne `pr-link`, c'est elle qui compte (Dashboard.meta).
// WORKTREE HÉRITÉ, même fichier — le worktree de travail d'une session se déduit aussi de son transcript (dossiers où
// elle écrit, `cd`, `git -C`). La session neuve n'y a encore rien fait : sans cela elle afficherait la branche et l'état
// git de son dossier de lancement, et le worktree passerait pour libre. Même règle : un défaut, que le premier travail
// de la session neuve dans un worktree remplace ; ignoré dès que le dossier n'existe plus.
export interface PrLink { pr: number | null; prUrl: string | null }
export interface Inherited extends PrLink { wt: string | null; at: number }

/** Au-delà, une entrée est oubliée : la session neuve a depuis longtemps sa propre ligne, ou n'existe plus. */
export const KEEP_MS = 60 * 24 * 3600e3;
const MAX = 500;

/** Une PR lisible : un numéro entier positif et/ou une adresse http(s) ; sinon null. Pure. */
export function cleanLink(pr: unknown, prUrl: unknown): PrLink | null {
  const n = typeof pr === 'number' && Number.isInteger(pr) && pr > 0 ? pr : null;
  const u = typeof prUrl === 'string' && prUrl.length <= 500 && /^https?:\/\/\S+$/.test(prUrl) ? prUrl : null;
  return n === null && u === null ? null : { pr: n, prUrl: u };
}

/** Un worktree lisible : un chemin absolu sous `.claude/worktrees/<nom>`, tel que Dashboard.meta l'écrit ; sinon null. Pure. */
export function cleanWt(wt: unknown): string | null {
  return typeof wt === 'string' && wt.length <= 400 && !/[\u0000-\u001f"<>|?*]/.test(wt) && /^(?:[A-Za-z]:\\|\/).*[\\/]\.claude[\\/]worktrees[\\/][^\\/]+$/.test(wt) ? wt : null;
}

/** Le fichier relu : { "<id de session>": { pr, prUrl, wt, at } } ; entrée illisible ou trop vieille ignorée. Pure. */
export function parseInherit(v: unknown, now: number): Map<string, Inherited> {
  const out = new Map<string, Inherited>();
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  for (const [id, raw] of Object.entries(v as Record<string, unknown>)) {
    const o = raw && typeof raw === 'object' ? raw as Record<string, unknown> : null;
    const link = o ? cleanLink(o.pr, o.prUrl) : null, wt = cleanWt(o?.wt), at = Number(o?.at) || 0;
    if ((!link && !wt) || !/^[0-9a-f-]{36}$/.test(id) || now - at > KEEP_MS) continue;
    out.set(id, { pr: link?.pr ?? null, prUrl: link?.prUrl ?? null, wt, at });
  }
  return out;
}

/** Ce qui s'écrit : les MAX entrées les plus récentes. Pure. */
export function inheritJson(m: ReadonlyMap<string, Inherited>): string {
  return JSON.stringify(Object.fromEntries([...m].sort((a, b) => b[1].at - a[1].at).slice(0, MAX)));
}
