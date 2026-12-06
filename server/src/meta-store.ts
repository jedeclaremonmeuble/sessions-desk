// CACHE DES SESSIONS GARDÉ SUR DISQUE entre deux démarrages.
//
// Ce que le serveur sait d'une conversation (Dashboard.meta : titre, modèle, dernière réponse, pull request, dossiers
// de travail…) se calcule en relisant les 512 derniers Ko de son transcript. Au démarrage, la liste des sessions
// fermées en relisait des centaines d'une traite : ~3 s de calcul, boucle figée, et autant d'ouvertures de fichiers
// — bien plus quand le disque est chargé. Or un transcript fermé ne change plus.
//
// Le cache est donc écrit dans un fichier d'état et relu au démarrage. Rien n'y est cru sur parole : `meta` compare
// toujours la taille du transcript à celle notée (`len`) et relit le transcript qui a changé. Le fichier porte une
// EMPREINTE du code qui calcule un Meta (META_SOURCES) : dès qu'un de ces fichiers change, le cache d'avant est
// ignoré et tout est recalculé — un champ ajouté à Meta ne peut pas rester vide faute d'avoir pensé au cache.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Meta } from './state.ts';
import { cleanPrs } from './session-prs.ts';

/** Les fichiers dont dépend le calcul d'un Meta. Un fichier ajouté à cette chaîne se déclare ici. */
export const META_SOURCES = ['state.ts', 'quiet.ts', 'kept-suggestion.ts', 'queued.ts', 'util.ts', 'meta-store.ts', 'pr-inherit.ts', 'session-prs.ts', 'topic.ts', 'blocked.ts'];

let stamp: string | null = null;
/** Empreinte du code qui calcule un Meta ; calculée une fois. Un fichier illisible donne une empreinte qui ne se
 *  retrouvera pas : le cache est alors simplement recalculé. */
export function metaStamp(read: (name: string) => string = (n) => readFileSync(new URL(`./${n}`, import.meta.url), 'utf8')): string {
  if (stamp !== null && arguments.length === 0) return stamp;
  const h = createHash('sha1');
  for (const n of META_SOURCES) { try { h.update(n).update('\0').update(read(n).replace(/\r\n/g, '\n')).update('\0'); } catch { h.update(`${n} illisible ${Math.random()}`); } }
  const s = h.digest('hex');
  if (arguments.length === 0) stamp = s;
  return s;
}

/** Le texte du fichier : les sessions dont le transcript a été lu (`len` connu), sans ce qui se redéduit (`workGen`). */
export function packMeta(cache: ReadonlyMap<string, Meta>, stampOf: string): string {
  const sessions: Record<string, Meta> = {};
  for (const [id, m] of cache) {
    if (!m.path || m.len < 0) continue;
    const { workGen: _gen, ...kept } = m;
    sessions[id] = kept;
  }
  return JSON.stringify({ stamp: stampOf, sessions });
}

const str = (v: unknown): v is string | null | undefined => v == null || typeof v === 'string';
const num = (v: unknown): v is number | null | undefined => v == null || (typeof v === 'number' && Number.isFinite(v));
const strs = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

/** Les sessions d'un fichier écrit par packMeta. Empreinte différente, fichier illisible ou d'une autre forme : aucune.
 *  Une entrée mal formée est sautée seule. `workGen` n'est jamais rendu : le worktree de travail se redéduit des
 *  citations gardées dès que la liste des worktrees du poste est connue. */
export function parseMeta(text: string | null | undefined, stampOf: string): Map<string, Meta> {
  const out = new Map<string, Meta>();
  let j: unknown;
  try { j = JSON.parse(text ?? ''); } catch { return out; }
  if (!j || typeof j !== 'object' || (j as { stamp?: unknown }).stamp !== stampOf) return out;
  const sessions = (j as { sessions?: unknown }).sessions;
  if (!sessions || typeof sessions !== 'object' || Array.isArray(sessions)) return out;
  for (const [id, v] of Object.entries(sessions as Record<string, unknown>)) {
    if (!v || typeof v !== 'object') continue;
    const m = v as Record<string, unknown>;
    if (typeof m.path !== 'string' || !m.path || typeof m.len !== 'number' || !(m.len >= 0)) continue;
    if (!str(m.title) || !str(m.customTitle) || !str(m.prUrl) || !str(m.cwd) || !str(m.reply) || !str(m.model) || !str(m.wt) || !str(m.turn)) continue;
    if (!num(m.pr) || !num(m.tokens) || !num(m.createdAt) || !num(m.replyAt)) continue;
    const quiet = m.quiet as { at?: unknown; why?: unknown } | null | undefined;
    if (quiet != null && (typeof quiet !== 'object' || typeof quiet.at !== 'number' || typeof quiet.why !== 'string')) continue;
    const queued = m.queued;
    if (!Array.isArray(queued) || !queued.every((q) => q && typeof q === 'object' && typeof (q as { text?: unknown }).text === 'string' && str((q as { at?: unknown }).at))) continue;
    const cites = m.workCites;
    if (cites !== undefined && !(Array.isArray(cites) && cites.every((c) => c && typeof c === 'object' && strs((c as { cwd?: unknown }).cwd) && strs((c as { tools?: unknown }).tools) && typeof (c as { tool?: unknown }).tool === 'boolean'))) continue;
    const prs = cleanPrs(m.prs);
    out.set(id, {
      path: m.path, len: m.len, title: m.title ?? null, ...(m.customTitle !== undefined ? { customTitle: m.customTitle } : {}),
      pr: m.pr ?? null, prUrl: m.prUrl ?? null, ...(prs.length ? { prs } : {}), ...(m.prsFull === true ? { prsFull: true } : {}), cwd: m.cwd ?? null, reply: m.reply ?? null, tokens: m.tokens ?? null, model: m.model ?? null,
      wt: m.wt ?? null, recette: m.recette === true, ...(cites !== undefined ? { workCites: cites as NonNullable<Meta['workCites']> } : {}),
      queued: queued as Meta['queued'], quiet: quiet ? { at: quiet.at as number, why: quiet.why as string } : null, createdAt: m.createdAt ?? null,
      ...(m.turn ? { turn: m.turn } : {}), ...(m.replyAt ? { replyAt: m.replyAt } : {}),
      ...(typeof m.apiError === 'string' && m.apiError ? { apiError: m.apiError } : {}),
      ...(typeof m.recap === 'string' && m.recap ? { recap: m.recap } : {}),
    });
  }
  return out;
}
