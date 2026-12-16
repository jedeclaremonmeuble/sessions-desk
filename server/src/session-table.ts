// TOUTES LES SESSIONS, EN TABLEAU (écran « Toutes les sessions » de la page, `GET /api/sessions-table`).
//
// Les fiches de session que le module « search » pousse vers Typesense (collection SESSIONS, search-remote.ts) tiennent
// toutes les sessions de tous les postes, ouvertes ou fermées, depuis toujours. Typesense les filtre (texte, dépôt,
// poste, tag, période, ouvertes ou fermées), les trie (dernière activité, création, pertinence, tokens, coût, messages), les compte par valeur
// (facettes) et les découpe en pages.
//
// Sans Typesense (module éteint, serveur injoignable, clé refusée), la réponse le dit (`fallback`) sans lignes : la
// page dresse alors le tableau elle-même, avec les sessions qu'elle connaît (ouvertes, et fermées récentes).
//
// Dernière consultation (tri `seen`) : propre à ce poste, Typesense ne la connaît pas. Le serveur tient la liste
// (recent.ts) et donne l'ordre à Typesense, session par session (`_eval`) ; les filtres, les comptes et les pages
// restent ainsi ceux de Typesense.
//
// Qui est ouverte : la page le sait (ses sessions et celles des autres postes) et l'envoie (`open`) ; le serveur n'en
// tient pas de liste à lui.
import type { SearchModule, RemoteSearch } from './search-remote.ts';
import { plain, SESSIONS } from './search-remote.ts';
import type { Recent } from './recent.ts';

export type TableSort = 'last' | 'first' | 'seen' | 'match' | 'tokens' | 'usd' | 'msgs' | 'worked' | 'span';
/** Tris sur un champ du relevé de la session (session-stats.ts). */
const STAT_SORTS: readonly TableSort[] = ['tokens', 'usd', 'msgs', 'worked', 'span'];
export interface TableQuery {
  /** Mots cherchés dans le titre, le résumé, les PR, les tags et le dossier. '' : toutes. */
  q: string;
  sort: TableSort; dir: 'asc' | 'desc';
  state: 'all' | 'open' | 'closed';
  /** Dernière activité dans les N derniers jours ; 0 : sans limite. */
  days: number;
  /** Un dépôt, ou plusieurs séparés par des virgules (l'un d'eux suffit). */
  repo: string;
  machine: string; tag: string; model: string;
  /** Durée active : 'lt5' (moins de 5 min), ou au moins N minutes ('5', '30', '120', '480') ; '' : toutes. */
  active: string;
  page: number;
  /** Les sessions ouvertes, ici et sur les autres postes (identifiants). */
  open: string[];
}

export const PER_PAGE = 50;
const SESSION_ID = /^[0-9a-z][0-9a-z-]{7,63}$/i;
const VALUE = /^[^`\u0000-\u001f]{1,100}$/;
export const ACTIVE_FILTERS = ['lt5', '5', '30', '120', '480'] as const;

/** Le filtre de dépôt en liste : un nom, ou plusieurs séparés par des virgules ; ce qui ne se lit pas est écarté, 20
 *  noms au plus. PURE. */
export function repoList(v: string): string[] {
  return [...new Set(v.split(',').map((s) => s.trim()).filter((s) => VALUE.test(s)))].slice(0, 20);
}

/** Les paramètres de l'adresse → une requête bornée. Ce qui ne se lit pas prend la valeur par défaut. PURE. */
export function tableQuery(p: URLSearchParams): TableQuery {
  const one = (k: string): string => { const v = (p.get(k) ?? '').trim(); return VALUE.test(v) ? v : ''; };
  const q = (p.get('q') ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
  const sortRaw = p.get('sort');
  let sort: TableSort = sortRaw === 'first' || sortRaw === 'seen' || sortRaw === 'match' || STAT_SORTS.includes(sortRaw as TableSort) ? sortRaw as TableSort : 'last';
  if (sort === 'match' && !q) sort = 'last';
  const state = p.get('state') === 'open' || p.get('state') === 'closed' ? p.get('state') as 'open' | 'closed' : 'all';
  const days = Math.trunc(Number(p.get('days')));
  const page = Math.trunc(Number(p.get('page')));
  const open = [...new Set((p.get('open') ?? '').split(',').map((s) => s.trim()).filter((s) => SESSION_ID.test(s)))].slice(0, 400);
  return {
    q, sort, dir: p.get('dir') === 'asc' ? 'asc' : 'desc', state,
    days: Number.isFinite(days) && days > 0 ? Math.min(days, 3650) : 0,
    repo: repoList(p.get('repo') ?? '').join(','), machine: one('machine'), tag: one('tag'), model: one('model'),
    active: (ACTIVE_FILTERS as readonly string[]).includes(p.get('active') ?? '') ? p.get('active')! : '',
    page: Number.isFinite(page) && page > 1 ? Math.min(page, 1000) : 1,
    open,
  };
}

/** Valeur d'un filtre Typesense, entre accents graves (VALUE les exclut déjà). */
const fv = (s: string): string => '`' + s.replace(/`/g, '') + '`';

/** L'ordre des sessions consultées, donné à Typesense : un rang par session, la première à montrer au plus haut. Les
 *  jamais consultées viennent après, dans les deux sens, par dernière activité. Ce qui n'est pas une session (une
 *  demande, un run) est écarté. PURE. */
export function seenSort(seen: readonly Recent[], dir: 'asc' | 'desc'): string {
  const list = seen.filter((r) => SESSION_ID.test(r.k)).sort((a, b) => (dir === 'asc' ? a.at - b.at : b.at - a.at));
  if (!list.length) return 'last:desc';
  return `_eval([${list.map((r, i) => `(session:=${fv(r.k)}):${list.length - i}`).join(',')}]):desc,last:desc`;
}

/** La recherche Typesense d'une requête du tableau. null : rien à demander (les ouvertes seulement, et aucune ne
 *  l'est). PURE. */
export function tableSearch(t: TableQuery, now: number, seen: readonly Recent[] = []): Record<string, unknown> | null {
  if (t.state === 'open' && !t.open.length) return null;
  const parts: string[] = [];
  const repos = repoList(t.repo);
  if (repos.length) parts.push(repos.length > 1 ? `repo:=[${repos.map(fv).join(',')}]` : `repo:=${fv(repos[0]!)}`);
  if (t.machine) parts.push(`machine:=${fv(t.machine)}`);
  if (t.tag) parts.push(`tags:=${fv(t.tag)}`);
  if (t.model) parts.push(`model:=${fv(t.model)}`);
  if (t.active) parts.push(t.active === 'lt5' ? 'worked:<300000' : `worked:>=${Number(t.active) * 60000}`);
  if (t.days) parts.push(`last:>=${Math.round(now - t.days * 86400000)}`);
  if (t.state !== 'all' && t.open.length) parts.push(`session:${t.state === 'open' ? '=' : '!='}[${t.open.map(fv).join(',')}]`);
  return {
    collection: SESSIONS,
    q: t.q ? plain(t.q) : '*',
    query_by: 'title,recap,prs,tags,cwd', query_by_weights: '8,3,3,2,1',
    // Tous les mots tapés sont exigés, sans faute dans les nombres : « 111111 » ne doit pas trouver « 111112 ».
    drop_tokens_threshold: 0, enable_typos_for_numerical_tokens: false,
    ...(parts.length ? { filter_by: parts.join(' && ') } : {}),
    sort_by: t.sort === 'match' ? '_text_match(buckets: 10):desc,last:desc' : t.sort === 'seen' ? seenSort(seen, t.dir) : t.sort === 'first' || STAT_SORTS.includes(t.sort) ? `${t.sort}:${t.dir},last:desc` : `last:${t.dir}`,
    facet_by: 'repo,machine,tags,model', max_facet_values: 60,
    per_page: PER_PAGE, page: t.page,
    include_fields: 'session,machine,repo,title,cwd,prs,tags,last,first,purged,tokens,tin,tcw,tcr,tout,model,msgs,tools,compacts,usd,added,removed,apims,worked,turns,span',
    highlight_fields: 'none',
  };
}

export interface TableRow {
  sessionId: string;
  /** Poste de la session ; '' : ce poste. */
  machine: string;
  title: string; cwd: string; repo: string;
  prs: { n: number; url: string }[];
  tags: string[];
  /** Dernière activité indexée et création (ms) ; 0 : inconnue. */
  last: number; first: number;
  /** Dernière consultation dans une page de ce poste (ms) ; 0 : aucune connue. */
  seen: number;
  purged: boolean;
  /** Relevé de la session (session-stats.ts) ; null : pas encore relevé. */
  stats: RowStats | null;
}
export interface RowStats {
  tokens: number; tin: number; tcw: number; tcr: number; tout: number; model: string;
  msgs: number; tools: number; compacts: number;
  /** Coût noté par Claude Code (USD) ; null : la session n'en a pas noté. */
  usd: number | null; added: number; removed: number; apims: number;
  /** Durée active (ms, somme des tours terminés) et nombre de tours. */
  worked: number; turns: number;
  /** Durée totale (ms), de la création à la dernière ligne datée ; 0 : inconnue. */
  span: number;
}
export interface Facet { v: string; n: number }
export interface TableResult { rows: TableRow[]; found: number; pages: number; facets: { repo: Facet[]; machine: Facet[]; tags: Facet[]; model: Facet[] } }

/** La réponse de Typesense → les lignes du tableau, le total, les valeurs de chaque filtre et leur compte. `self` :
 *  le nom de ce poste dans l'index, rendu '' sur les lignes. `seen` : les consultations de ce poste. PURE. */
export function readTable(body: unknown, self: string, seen: readonly Recent[] = []): TableResult {
  const b = (body ?? {}) as { found?: unknown; hits?: { document?: Record<string, unknown> }[]; facet_counts?: { field_name?: unknown; counts?: { value?: unknown; count?: unknown }[] }[] };
  const str = (v: unknown): string => (typeof v === 'string' ? v : '');
  const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
  const rows: TableRow[] = [], viewed = new Map(seen.map((r) => [r.k, r.at]));
  for (const h of Array.isArray(b.hits) ? b.hits : []) {
    const d = h?.document ?? {}; const id = str(d.session); if (!id) continue;
    const machine = str(d.machine);
    rows.push({
      sessionId: id, machine: machine === self ? '' : machine, title: str(d.title), cwd: str(d.cwd), repo: str(d.repo),
      prs: (Array.isArray(d.prs) ? d.prs : []).map((p) => /^#(\d+) (\S+)/.exec(str(p))).filter((m): m is RegExpExecArray => !!m).map((m) => ({ n: Number(m[1]), url: m[2]! })),
      tags: (Array.isArray(d.tags) ? d.tags : []).map(str).filter(Boolean),
      last: num(d.last), first: num(d.first), seen: viewed.get(id) ?? 0, purged: d.purged === true,
      stats: typeof d.tokens === 'number' ? {
        tokens: num(d.tokens), tin: num(d.tin), tcw: num(d.tcw), tcr: num(d.tcr), tout: num(d.tout), model: str(d.model),
        msgs: num(d.msgs), tools: num(d.tools), compacts: num(d.compacts),
        usd: typeof d.usd === 'number' && Number.isFinite(d.usd) && d.usd >= 0 ? d.usd : null, added: num(d.added), removed: num(d.removed), apims: num(d.apims),
        worked: num(d.worked), turns: num(d.turns), span: num(d.span),
      } : null,
    });
  }
  const facets: TableResult['facets'] = { repo: [], machine: [], tags: [], model: [] };
  for (const f of Array.isArray(b.facet_counts) ? b.facet_counts : []) {
    const name = str(f?.field_name); if (name !== 'repo' && name !== 'machine' && name !== 'tags' && name !== 'model') continue;
    facets[name] = (Array.isArray(f.counts) ? f.counts : []).map((c) => ({ v: str(c?.value), n: num(c?.count) })).filter((c) => c.v && c.n);
  }
  const found = num(b.found) || rows.length;
  return { rows, found, pages: Math.ceil(found / PER_PAGE), facets };
}

/** La même recherche sans ce qui porte sur le relevé (tri, filtre et facette de modèle) : une collection créée avant
 *  ces champs refuse la recherche (404) jusqu'à ce qu'une passe d'envoi les lui ajoute. null : rien à retirer. PURE. */
export function withoutStats(search: Record<string, unknown>, t: TableQuery): Record<string, unknown> | null {
  if (t.model || t.active) return null;   // filtrer sur un modèle ou une durée sans le champ ne rendrait rien de juste : la réponse dit l'échec
  const out: Record<string, unknown> = { ...search, facet_by: 'repo,machine,tags', include_fields: 'session,machine,repo,title,cwd,prs,tags,last,first,purged' };
  if (STAT_SORTS.includes(t.sort)) out.sort_by = `last:${t.dir}`;
  return out;
}

/** La réponse de `/api/sessions-table`. `mod` null : module « search » éteint. */
export async function sessionTable(rs: RemoteSearch, mod: SearchModule | null, t: TableQuery, seen: readonly Recent[] = []): Promise<Record<string, unknown>> {
  if (!mod) return { engine: 'local', fallback: 'off' };
  const t0 = performance.now(), self = rs.machineOf(mod);
  const search = tableSearch(t, Date.now(), seen);
  const ms = (): number => Math.round(performance.now() - t0);
  if (!search) return { engine: 'typesense', self, page: 1, rows: [], found: 0, pages: 0, facets: { repo: [], machine: [], tags: [], model: [] }, ms: ms() };
  let r = await rs.searchOne(mod, search);
  const older = 'why' in r && r.why === 'empty' ? withoutStats(search, t) : null;
  if (older) r = await rs.searchOne(mod, older);
  if ('why' in r) return { engine: 'local', fallback: r.why };
  return { engine: 'typesense', self, page: t.page, ...readTable(r.body, self, seen), ...(rs.pushError ? { pushError: rs.pushError } : {}), ms: ms() };
}
