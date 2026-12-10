// RECHERCHE PAR UN SERVEUR TYPESENSE — module « search », éteint par défaut.
//
// L'index local (search.ts) reste la source : ses fichiers <id>.txt (« horodatage TAB rôle TAB texte ») sont poussés
// vers un serveur Typesense, un document par message, et `/api/find` l'interroge quand le module est allumé. Typesense
// apporte ce que la recherche locale n'a pas : la tolérance aux fautes de frappe, un classement par pertinence, les
// messages regroupés par session. Le serveur Typesense n'est ni installé ni lancé d'ici : c'est un service du poste
// (ou d'un autre poste du tailnet), décrit dans le README.
//
// Deux collections : les MESSAGES (ce qui a été dit et fait), et une FICHE par session (titre, résumé, dossier, dépôt,
// pull requests, tags) — une session se retrouve aussi par ce qu'elle est, pas seulement par ce qui s'y est dit.
//
// - Aucune dépendance : l'API HTTP de Typesense, par `fetch`.
// - La clé n'est jamais dans config.json : `keyFile` nomme un fichier qui la contient (ou SD_SEARCH_KEY).
// - Ce qui part est d'abord passé par `redact` : les formes courantes de jetons sont remplacées.
// - Typesense injoignable, clé absente, erreur : la recherche locale répond, et la réponse le dit (`fallback`).
// - Les filtres de tags (« domaine:… ») restent à la recherche locale ; ceux de date, de dépôt et de rôle
//   (`FIND_TOKEN`, search.ts) ne sont appliqués qu'ici.
import { createHash } from 'node:crypto';
import { readFile, stat, open, writeFile, rename } from 'node:fs/promises';
import { hostname } from 'node:os';
import { join } from 'node:path';
import type { Search, SessionCard } from './search.ts';
import { FIND_TOKEN, norm, repoOf, TAG_TOKEN, tagSlug, splitN } from './search.ts';
export { repoOf };
import { nowMs, stripBom } from './util.ts';
import { mainModel } from './session-stats.ts';

export interface SearchModule {
  /** Adresse du serveur Typesense (« http://127.0.0.1:8108 »), sans barre finale. */
  url: string;
  /** Fichier qui contient la clé d'API, seule sur sa première ligne. Vide : la variable SD_SEARCH_KEY. */
  keyFile: string;
  /** Nom de ce poste dans l'index. Vide : le nom d'hôte. */
  machine: string;
}

/** Réglage `modules.search` : une adresse http(s) est obligatoire ; `keyFile` arrive déjà en chemin absolu (modules.ts). */
export function parseSearch(raw: unknown, keyFile: string): SearchModule | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const url = typeof o.url === 'string' ? o.url.trim().replace(/\/+$/, '') : '';
  if (!/^https?:\/\/[^\s/?#]+(:\d+)?$/i.test(url) || url.length > 300) return null;
  const machine = typeof o.machine === 'string' ? o.machine.trim().toLowerCase() : '';
  return { url, keyFile, machine: /^[a-z0-9][a-z0-9._-]{0,62}$/.test(machine) ? machine : '' };
}

// Sans séparateurs, Typesense colle ce que la ponctuation sépare : « l'export » devient « lexport », « HD-111111 »
// un seul mot, un chemin un seul mot. Chaque signe ci-dessous coupe donc les mots, dans l'index comme dans la requête.
// Typesense n'accepte ici que des caractères d'un octet : l'apostrophe typographique est ramenée à la droite (`plain`).
const SEPARATORS = "-_/\\.:@()[]{}=,;'\"<>|#+*!?&`~%$^";

/** Collection des messages. Le suffixe change avec le schéma : une nouvelle version repart d'une collection neuve, et
 *  celles de `RETIRED` sont supprimées du serveur. */
export const COLLECTION = 'sd_messages_v2';
export const SCHEMA = {
  name: COLLECTION,
  fields: [
    { name: 'session', type: 'string', facet: true },
    { name: 'machine', type: 'string', facet: true },
    { name: 'role', type: 'string', facet: true },
    { name: 'repo', type: 'string', facet: true },
    { name: 'at', type: 'int64' },
    { name: 'n', type: 'int32' },
    { name: 'text', type: 'string' },
  ],
  default_sorting_field: 'at',
  token_separators: [...SEPARATORS],
} as const;
/** Collection des fiches de session. */
export const SESSIONS = 'sd_sessions_v1';
export const SESSIONS_SCHEMA = {
  name: SESSIONS,
  fields: [
    { name: 'session', type: 'string' },
    { name: 'machine', type: 'string', facet: true },
    { name: 'repo', type: 'string', facet: true },
    { name: 'title', type: 'string' },
    { name: 'recap', type: 'string' },
    { name: 'cwd', type: 'string' },
    { name: 'prs', type: 'string[]' },
    { name: 'tags', type: 'string[]', facet: true },
    { name: 'last', type: 'int64' },
    // Création de la session (premier horodatage de son transcript) : l'écran « Toutes les sessions » trie aussi par là.
    // Ajouté après coup : une collection qui ne l'a pas le reçoit par PATCH (`#ensureOne`), sans repartir de zéro.
    { name: 'first', type: 'int64', optional: true },
    // Le transcript de la session n'existe plus sur son poste : trouvable, plus reprenable. Absent tant que rien ne le dit.
    { name: 'purged', type: 'bool', optional: true },
    // Le relevé de la session (session-stats.ts) : tokens (total, puis entrée, cache écrit, cache lu, sortie), modèle
    // principal, messages de la personne, appels d'outil, compactions, coût noté par Claude Code (USD, tarif de l'API),
    // lignes ajoutées et retirées, temps passé dans l'API (ms). Absent tant que la passe d'indexation ne l'a pas fait.
    { name: 'tokens', type: 'int64', optional: true },
    { name: 'tin', type: 'int64', optional: true },
    { name: 'tcw', type: 'int64', optional: true },
    { name: 'tcr', type: 'int64', optional: true },
    { name: 'tout', type: 'int64', optional: true },
    { name: 'model', type: 'string', facet: true, optional: true },
    { name: 'msgs', type: 'int32', optional: true },
    { name: 'tools', type: 'int32', optional: true },
    { name: 'compacts', type: 'int32', optional: true },
    { name: 'usd', type: 'float', optional: true },
    { name: 'added', type: 'int32', optional: true },
    { name: 'removed', type: 'int32', optional: true },
    { name: 'apims', type: 'int64', optional: true },
    { name: 'worked', type: 'int64', optional: true },
    { name: 'turns', type: 'int32', optional: true },
    { name: 'span', type: 'int64', optional: true },
  ],
  default_sorting_field: 'last',
  token_separators: [...SEPARATORS],
} as const;
const RETIRED = ['sd_messages_v1'];

export interface Doc { id: string; session: string; machine: string; role: string; repo: string; at: number; n: number; text: string }
export interface SessionDoc { id: string; session: string; machine: string; repo: string; title: string; recap: string; cwd: string; prs: string[]; tags: string[]; last: number; first?: number; purged?: boolean;
  tokens?: number; tin?: number; tcw?: number; tcr?: number; tout?: number; model?: string; msgs?: number; tools?: number; compacts?: number;
  usd?: number; added?: number; removed?: number; apims?: number; worked?: number; turns?: number; span?: number }

/** Formes courantes de jetons et de clés, remplacées avant l'envoi. Ce filtre réduit le risque, il ne le supprime pas. */
const SECRETS: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\bsk-[A-Za-z0-9_-]{20,}/g,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{30,}/g,
  /\bglpat-[A-Za-z0-9_-]{20,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g,
  /\btskey-[A-Za-z0-9-]{16,}/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{6,}/g,
];
const BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9+/._~=-]{20,}/gi;
const ASSIGNED = /\b([A-Za-z0-9_-]*(?:password|passwd|secret|token|api[_-]?key|apikey|pwd)[A-Za-z0-9_-]*)(\s*[:=]\s*["']?)([^\s"'&;,]{8,})/gi;
export const REDACTED = '[secret retiré]';
export function redact(text: string): string {
  let t = text;
  for (const rx of SECRETS) t = t.replace(rx, REDACTED);
  t = t.replace(BEARER, (_m, kind: string) => `${kind} ${REDACTED}`);
  return t.replace(ASSIGNED, (_m, name: string, sep: string) => `${name}${sep}${REDACTED}`);
}

/** Apostrophes typographiques → apostrophe droite, de même longueur : les plages à surligner restent justes. */
export const plain = (s: string): string => s.replace(/[‘’ʼ]/g, "'");

/** Longueur gardée d'un message : au-delà, la suite n'aide plus à retrouver une session. */
export const TEXT_MAX = 8000;

/** Rôle d'une ligne de l'index : la personne, l'agent, ou un appel d'outil (commande lancée, fichier écrit). */
export const roleOf = (r: unknown): 'user' | 'assistant' | 'tool' => (r === 'user' || r === 'tool' ? r : 'assistant');

/** Les lignes d'un <id>.txt (à partir de la ligne `from`) en documents. Une ligne qui ne se lit pas est sautée, son
 *  numéro reste pris : l'identifiant d'un document ne dépend que de sa place dans le fichier. */
export function docsOf(machine: string, session: string, lines: string[], from: number, repo = ''): Doc[] {
  const out: Doc[] = [];
  lines.forEach((l, i) => {
    const p = splitN(l, '\t', 3); if (p.length < 3 || !p[2]) return;
    const at = Date.parse(p[0]!);
    out.push({ id: `${machine}.${session}.${from + i}`, session, machine, role: roleOf(p[1]), repo, at: Number.isFinite(at) ? at : 0, n: from + i, text: plain(redact(p[2]!)).slice(0, TEXT_MAX) });
  });
  return out;
}

/** La fiche d'une session : ce qu'elle est, pour la retrouver sans se souvenir de ce qui s'y est dit. */
export function sessionDoc(machine: string, session: string, c: SessionCard, repo: string): SessionDoc {
  const short = (s: string | null | undefined, max: number): string => plain(redact(String(s ?? '').replace(/\s+/g, ' ').trim())).slice(0, max);
  return {
    id: `${machine}.${session}`, session, machine, repo,
    title: short(c.title, 300), recap: short(c.recap, 2000), cwd: short(c.cwd, 400),
    prs: c.prs.slice(-30).map((p) => `#${p.pr} ${p.url}`.slice(0, 300)),
    tags: [...new Set((c.tags ?? []).map((t) => `${t.axis}:${tagSlug(t.v)}`))].slice(0, 60),
    last: Math.round(c.last) || 0,
    ...(c.first && c.first > 0 ? { first: Math.round(c.first) } : {}),
    ...(c.purged ? { purged: true } : {}),
    ...statsFields(c.stats),
    // Durée totale : de la création à la dernière ligne datée du transcript.
    ...(c.stats && c.stats.lt > 0 && c.first && c.first > 0 && c.stats.lt > c.first ? { span: Math.round(c.stats.lt - c.first) } : {}),
  };
}

/** Le relevé d'une session en champs de sa fiche ; rien tant qu'il n'y en a pas. Entiers bornés à ce que le schéma
 *  accepte (int32). PURE. */
function statsFields(s: SessionCard['stats']): Partial<SessionDoc> {
  if (!s) return {};
  const i32 = (n: number): number => Math.min(Math.round(n), 2147483647);
  const model = mainModel(s);
  return {
    tokens: Math.round(s.ti + s.tw + s.tr + s.to), tin: Math.round(s.ti), tcw: Math.round(s.tw), tcr: Math.round(s.tr), tout: Math.round(s.to),
    ...(model ? { model: model.slice(0, 80) } : {}),
    msgs: i32(s.u), tools: i32(s.tools), compacts: i32(s.c), worked: Math.round(s.w), turns: i32(s.turns),
    ...(s.usd >= 0 ? { usd: Math.round(s.usd * 100) / 100, added: i32(s.add), removed: i32(s.del), apims: Math.round(s.api) } : {}),
  };
}

/** Les champs facultatifs du schéma qu'une collection existante n'a pas (`fields` : ce que Typesense dit d'elle). Une
 *  réponse sans liste de champs ne dit rien : rien n'est ajouté. PURE. */
export function missingFields<F extends { name: string; optional?: boolean }>(schema: readonly F[], fields: unknown): F[] {
  if (!Array.isArray(fields)) return [];
  const have = new Set(fields.map((f) => (f && typeof f === 'object' ? String((f as { name?: unknown }).name) : '')));
  return schema.filter((f) => f.optional && !have.has(f.name));
}

/** Bornes d'un passage rendu par Typesense, posées autour des mots trouvés. Caractères de contrôle : jamais dans un message. */
const M0 = '\u0001', M1 = '\u0002';
/** Un passage balisé → son texte et les plages à surligner. */
export function marksOf(snippet: string): { text: string; marks: [number, number][] } {
  let text = ''; const marks: [number, number][] = []; let start = -1;
  for (const ch of snippet) {
    if (ch === M0) start = text.length;
    else if (ch === M1) { if (start >= 0 && text.length > start) marks.push([start, text.length]); start = -1; }
    else text += ch;
  }
  return { text, marks };
}

/** Valeur d'un filtre Typesense, entre accents graves. */
const fv = (s: string): string => '`' + s.replace(/`/g, '') + '`';

const DAY = 86400000;
/** « depuis:7j », « since:2w », « avant:2026-11 », « before:2026-11-30 » → une date (ms). Une durée compte à rebours
 *  de `now` (j/d jours, s/w semaines, m mois de 30 jours) ; une date est prise au début du jour (ou du mois), heure
 *  du poste. null : illisible. */
export function dateOf(v: string, now: number): number | null {
  const d = /^(\d{1,4})(j|d|s|w|m)$/.exec(v);
  if (d) return now - Number(d[1]) * (d[2] === 'j' || d[2] === 'd' ? DAY : d[2] === 'm' ? 30 * DAY : 7 * DAY);
  const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(v); if (!m) return null;
  const t = new Date(Number(m[1]), Number(m[2]) - 1, m[3] ? Number(m[3]) : 1).getTime();
  return Number.isFinite(t) ? t : null;
}
const ROLES: Record<string, 'user' | 'assistant' | 'tool'> = { toi: 'user', moi: 'user', user: 'user', you: 'user', me: 'user', claude: 'assistant', agent: 'assistant', assistant: 'assistant', outil: 'tool', outils: 'tool', tool: 'tool', tools: 'tool' };

export interface Filters {
  /** Les mots à chercher, tels que tapés, filtres retirés. */
  q: string;
  /** Les mêmes, normalisés (pour reconnaître un ticket). */
  words: string[];
  since: number | null; before: number | null; repo: string; role: 'user' | 'assistant' | 'tool' | '';
  /** Filtres dont la valeur ne se lit pas : dits à la page, jamais appliqués à moitié. */
  bad: string[];
}
/** Sépare d'une requête ses filtres de date, de dépôt et de rôle. */
export function findFilters(query: string, now: number): Filters {
  const f: Filters = { q: '', words: [], since: null, before: null, repo: '', role: '', bad: [] };
  const kept: string[] = [];
  for (const raw of query.trim().split(/\s+/).filter(Boolean)) {
    const n = norm(raw);
    if (!FIND_TOKEN.test(n)) { kept.push(raw); if (n.length >= 2 && !f.words.includes(n)) f.words.push(n); continue; }
    const axis = n.slice(0, n.indexOf(':')), v = n.slice(n.indexOf(':') + 1);
    if (axis === 'depuis' || axis === 'since') { const t = dateOf(v, now); if (t === null) f.bad.push(raw); else f.since = t; }
    else if (axis === 'avant' || axis === 'before') { const t = dateOf(v, now); if (t === null) f.bad.push(raw); else f.before = t; }
    else if (axis === 'depot' || axis === 'repo') { const s = tagSlug(v); if (s) f.repo = s; else f.bad.push(raw); }
    else { const r = ROLES[v]; if (r) f.role = r; else f.bad.push(raw); }
  }
  f.q = kept.join(' ');
  return f;
}

/** Les deux recherches d'une requête, pour `/multi_search` : les messages de tous les postes qui poussent vers ce
 *  serveur (un seul serveur Typesense sert tous les postes de la même personne) — groupés par session, tous
 *  les mots, fautes tolérées sauf dans les nombres (un numéro de ticket se cherche tel quel), la pertinence par
 *  paliers puis le plus récent — et les fiches de session. Un filtre de rôle ne concerne que les messages : les
 *  fiches ne sont alors pas interrogées. */
export function searchBody(f: Filters): { searches: Record<string, unknown>[] } {
  const base = f.repo ? [`repo:=${fv(f.repo)}`] : [];
  /** Typesense refuse un filtre vide : la clé n'est posée que s'il y en a un. */
  const filter = (parts: string[]): Record<string, string> => (parts.length ? { filter_by: parts.join(' && ') } : {});
  const common = { q: plain(f.q), enable_typos_for_numerical_tokens: false, highlight_start_tag: M0, highlight_end_tag: M1 };
  const messages = {
    ...common, collection: COLLECTION, query_by: 'text',
    ...filter([...base, ...(f.role ? [`role:=${f.role}`] : []), ...(f.since !== null ? [`at:>=${Math.round(f.since)}`] : []), ...(f.before !== null ? [`at:<${Math.round(f.before)}`] : [])]),
    group_by: 'session', group_limit: 3, per_page: 40,
    sort_by: '_text_match(buckets: 10):desc,at:desc',
    highlight_affix_num_tokens: 22, snippet_threshold: 45,
    // Le texte entier ne revient pas (un message peut faire des milliers de caractères) : le passage suffit.
    include_fields: 'at,role,machine', highlight_fields: 'text',
  };
  if (f.role) return { searches: [messages] };
  const sessions = {
    ...common, collection: SESSIONS, query_by: 'title,recap,prs,tags,cwd', query_by_weights: '8,3,3,2,1',
    ...filter([...base, ...(f.since !== null ? [`last:>=${Math.round(f.since)}`] : []), ...(f.before !== null ? [`last:<${Math.round(f.before)}`] : [])]),
    per_page: 20, sort_by: '_text_match(buckets: 10):desc,last:desc',
    highlight_affix_num_tokens: 14, snippet_threshold: 40,
    include_fields: 'session,last,machine,title,cwd,purged', highlight_fields: 'title,recap,prs,tags,cwd',
    // Une fiche ne répond que si TOUS les mots s'y trouvent : un mot laissé de côté ferait remonter des titres sans rapport.
    drop_tokens_threshold: 0,
  };
  return { searches: [messages, sessions] };
}

interface TsHit { document?: { at?: number; role?: string; machine?: unknown }; highlight?: { text?: { snippet?: string } } }
interface TsGroup { group_key?: unknown[]; found?: number; hits?: TsHit[] }
export interface Snippet { at: string; role: string; text: string; marks: [number, number][] }
export interface RemoteHit { sessionId: string; machine: string; count: number; last: string; snippets: Snippet[] }

/** La réponse de Typesense → les sessions trouvées, dans son ordre, avec leurs passages. */
export function readGroups(body: unknown): { hits: RemoteHit[]; sessions: number; total: number } {
  const b = (body ?? {}) as { found?: unknown; found_docs?: unknown; grouped_hits?: TsGroup[] };
  const hits: RemoteHit[] = [];
  for (const g of Array.isArray(b.grouped_hits) ? b.grouped_hits : []) {
    const id = typeof g.group_key?.[0] === 'string' ? g.group_key[0] : ''; if (!id) continue;
    const snippets = (g.hits ?? []).map((h) => {
      const m = marksOf(String(h.highlight?.text?.snippet ?? ''));
      const at = Number(h.document?.at) || 0;
      return { at: at ? new Date(at).toISOString() : '', role: roleOf(h.document?.role), ...m };
    }).filter((s) => s.text);
    if (!snippets.length) continue;
    const machine = (g.hits ?? []).map((h) => h.document?.machine).find((m) => typeof m === 'string' && m) as string | undefined;
    hits.push({ sessionId: id, machine: machine ?? '', count: Number(g.found) || snippets.length, last: snippets[0]!.at, snippets });
  }
  return { hits, sessions: Number(b.found) || hits.length, total: Number(b.found_docs) || hits.reduce((t, h) => t + h.count, 0) };
}

/** Ce qu'une fiche a de commun avec la requête : le champ, son passage, les plages à surligner. */
export interface Matched { field: 'title' | 'recap' | 'prs' | 'tags' | 'cwd'; text: string; marks: [number, number][] }
/** Ce que la fiche dit d'une session : assez pour la nommer quand ce poste ne la connaît pas (autre poste, transcript purgé). */
export interface CardInfo { machine: string; title: string; cwd: string; purged: boolean }
export interface CardHit extends CardInfo { sessionId: string; last: string; matched: Matched[] }
const infoOf = (d: { machine?: unknown; title?: unknown; cwd?: unknown; purged?: unknown } | undefined): CardInfo => ({ machine: typeof d?.machine === 'string' ? d.machine : '', title: typeof d?.title === 'string' ? d.title : '', cwd: typeof d?.cwd === 'string' ? d.cwd : '', purged: d?.purged === true });
const CARD_FIELDS = ['title', 'recap', 'prs', 'tags', 'cwd'] as const;
/** La réponse de Typesense pour les fiches → les sessions trouvées par ce qu'elles sont, et par quel champ. */
export function readCards(body: unknown): CardHit[] {
  const b = (body ?? {}) as { hits?: { document?: { session?: unknown; last?: unknown; machine?: unknown; title?: unknown; cwd?: unknown; purged?: unknown }; highlight?: Record<string, unknown> }[] };
  const out: CardHit[] = [];
  for (const h of Array.isArray(b.hits) ? b.hits : []) {
    const id = typeof h.document?.session === 'string' ? h.document.session : ''; if (!id) continue;
    const matched: Matched[] = [];
    for (const field of CARD_FIELDS) {
      const hl = h.highlight?.[field];
      for (const one of (Array.isArray(hl) ? hl : hl ? [hl] : []) as { snippet?: unknown }[]) {
        const m = marksOf(String(one?.snippet ?? ''));
        if (m.marks.length && matched.length < 4) matched.push({ field, ...m });
      }
    }
    if (!matched.length) continue;
    const last = Number(h.document?.last) || 0;
    out.push({ sessionId: id, ...infoOf(h.document), last: last ? new Date(last).toISOString() : '', matched });
  }
  return out;
}
/** Des fiches demandées par leur identifiant (sans mot cherché) → ce qu'elles disent, par session. */
export function readInfos(body: unknown): Map<string, CardInfo> {
  const b = (body ?? {}) as { hits?: { document?: { session?: unknown; machine?: unknown; title?: unknown; cwd?: unknown; purged?: unknown } }[] };
  const out = new Map<string, CardInfo>();
  for (const h of Array.isArray(b.hits) ? b.hits : []) if (typeof h.document?.session === 'string') out.set(h.document.session, infoOf(h.document));
  return out;
}

export interface Merged { sessionId: string; machine: string; count: number; last: string; snippets: Snippet[]; matched: Matched[]; card: CardInfo | null }
/** Les sessions trouvées par leur fiche d'abord (dans l'ordre des fiches), avec leurs passages s'il y en a ; puis
 *  celles trouvées par leurs messages ; enfin celles dont seul le dossier porte un mot cherché — un chemin contient
 *  souvent le mot sans que la session en parle. 40 au plus. */
export function mergeHits(groups: RemoteHit[], cards: CardHit[]): Merged[] {
  const by = new Map(groups.map((g) => [g.sessionId, g]));
  const strong = (c: CardHit): boolean => c.matched.some((m) => m.field !== 'cwd');
  const weak = new Map(cards.filter((c) => !strong(c)).map((c) => [c.sessionId, c]));
  const out: Merged[] = [];
  const info = (c: CardHit): CardInfo => ({ machine: c.machine, title: c.title, cwd: c.cwd, purged: c.purged });
  for (const c of cards.filter(strong)) { const g = by.get(c.sessionId); out.push({ sessionId: c.sessionId, machine: c.machine || g?.machine || '', count: g?.count ?? 0, last: g?.last || c.last, snippets: g?.snippets ?? [], matched: c.matched, card: info(c) }); by.delete(c.sessionId); }
  for (const g of groups) if (by.has(g.sessionId)) { const w = weak.get(g.sessionId); out.push({ ...g, matched: w?.matched ?? [], card: w ? info(w) : null }); weak.delete(g.sessionId); }
  for (const c of weak.values()) out.push({ sessionId: c.sessionId, machine: c.machine, count: 0, last: c.last, snippets: [], matched: c.matched, card: info(c) });
  return out.slice(0, 40);
}

/** Ce que la passe d'envoi sait d'une session : la signature de l'index local quand elle a été lue, les octets et les
 *  lignes de son .txt déjà poussés, la fin de ce qui a été poussé (un .txt réécrit ne finit plus pareil à cet
 *  endroit), le dépôt noté sur ses messages et l'empreinte de sa fiche envoyée. */
interface Sent { sig: number; bytes: number; lines: number; tail: string; repo?: string; card?: string }
interface Ledger { server: string; created: string; sessions: Record<string, Sent> }

const TIMEOUT_FIND = 2500, TIMEOUT_PUSH = 20000;
const PASS_MS = 90000, BATCH_DOCS = 400, TAIL = 48;

export class RemoteSearch {
  readonly search: Search;
  pushing = false;
  /** Dernier échec de l'envoi, pour la réponse d'une recherche ; '' quand la dernière passe a réussi. */
  pushError = '';
  #lastPush = 0;
  #key: { file: string; mtime: number; key: string } | null = null;
  #ledger: Ledger | null = null;

  constructor(search: Search) { this.search = search; }

  machineOf(mod: SearchModule): string { return mod.machine || hostname().toLowerCase().replace(/[^a-z0-9._-]+/g, '-') || 'poste'; }

  /** La clé : SD_SEARCH_KEY, sinon la première ligne de `keyFile`, relue quand le fichier change. '' : pas de clé. */
  async key(mod: SearchModule): Promise<string> {
    const env = (process.env.SD_SEARCH_KEY ?? '').trim(); if (env) return env;
    if (!mod.keyFile) return '';
    try {
      const st = await stat(mod.keyFile);
      if (this.#key && this.#key.file === mod.keyFile && this.#key.mtime === st.mtimeMs) return this.#key.key;
      const key = stripBom(await readFile(mod.keyFile, 'utf8')).split(/\r?\n/)[0]!.trim();
      this.#key = { file: mod.keyFile, mtime: st.mtimeMs, key };
      return key;
    } catch { return ''; }
  }

  async #call(mod: SearchModule, key: string, method: string, path: string, body: string | null, timeout: number): Promise<{ status: number; text: string }> {
    const r = await fetch(mod.url + path, { method, headers: { 'X-TYPESENSE-API-KEY': key, ...(body === null ? {} : { 'Content-Type': 'text/plain' }) }, body, signal: AbortSignal.timeout(timeout) });
    return { status: r.status, text: await r.text() };
  }

  /** Une recherche dans une collection, par `/multi_search` (un filtre long ne tient pas dans une adresse). Rend la
   *  réponse de Typesense, ou pourquoi elle manque : 'key' (clé absente ou refusée), 'empty' (collection absente),
   *  'unreachable', 'error'. */
  async searchOne(mod: SearchModule, search: Record<string, unknown>): Promise<{ body: unknown } | { why: 'key' | 'empty' | 'unreachable' | 'error' }> {
    let r;
    try {
      const key = await this.key(mod); if (!key) return { why: 'key' };
      r = await this.#call(mod, key, 'POST', '/multi_search', JSON.stringify({ searches: [search] }), TIMEOUT_FIND);
    } catch { return { why: 'unreachable' }; }
    let first: { code?: number } | undefined;
    try { first = r.status === 200 ? (JSON.parse(r.text) as { results?: { code?: number }[] }).results?.[0] : undefined; } catch { return { why: 'error' }; }
    if (r.status === 200 && first && !first.code) return { body: first };
    const code = r.status === 200 ? first?.code ?? 500 : r.status;
    // 502, 503, 504 : le relais devant Typesense répond, Typesense non.
    return { why: code === 401 || code === 403 ? 'key' : code === 404 ? 'empty' : [502, 503, 504].includes(r.status) ? 'unreachable' : 'error' };
  }

  /** Recherche. Rend la forme de `Search.find`, avec `engine: 'typesense'` ; en cas d'échec, la recherche locale et
   *  `fallback` (pourquoi). Des filtres de tags dans la requête : recherche locale, sans le dire comme un échec. */
  async find(query: string, mod: SearchModule): Promise<Record<string, unknown>> {
    const f = findFilters(query, Date.now());
    if (!f.words.length || f.words.some((x) => TAG_TOKEN.test(x))) return this.search.find(query);
    const t0 = performance.now();
    let why = '';
    try {
      const key = await this.key(mod);
      if (!key) why = 'key';
      else {
        const mine = this.machineOf(mod);
        const r = await this.#call(mod, key, 'POST', '/multi_search', JSON.stringify(searchBody(f)), TIMEOUT_FIND);
        const results = r.status === 200 ? (JSON.parse(r.text) as { results?: { code?: number }[] }).results ?? [] : [];
        const first = results[0];
        if (r.status === 200 && first && !first.code) {
          const g = readGroups(first);
          // Les fiches manquent (collection pas encore créée, erreur) : les messages répondent seuls.
          const cards = results[1] && !results[1].code ? readCards(results[1]) : [];
          const merged = mergeHits(g.hits, cards);
          // Une session d'un autre poste : ce poste n'en sait rien, sa fiche la nomme. Celles trouvées par leurs seuls
          // messages n'ont pas encore la leur : une demande de plus, seulement dans ce cas.
          const far = (h: Merged): boolean => !!h.machine && h.machine !== mine;
          const lacking = merged.filter((h) => far(h) && !h.card);
          if (lacking.length) {
            try {
              const ids = lacking.map((h) => fv(`${h.machine}.${h.sessionId}`)).join(',');
              const more = await this.#call(mod, key, 'GET', `/collections/${SESSIONS}/documents/search?${new URLSearchParams({ q: '*', filter_by: `id:[${ids}]`, per_page: '40', include_fields: 'session,machine,title,cwd,purged' })}`, null, TIMEOUT_FIND);
              const infos = more.status === 200 ? readInfos(JSON.parse(more.text)) : new Map<string, CardInfo>();
              for (const h of lacking) h.card = infos.get(h.sessionId) ?? null;
            } catch { /* sans fiche : la session s'affiche par son identifiant */ }
          }
          const near = merged.filter((h) => !far(h)).map((h) => h.sessionId);
          const heads = await this.search.heads(near, f.words);
          // Transcript purgé : ce poste le constate pour les siennes, la fiche le dit pour celles des autres.
          const gone = await this.search.gone(near);
          // Comme la recherche locale : les sessions qui ont travaillé sur le ticket cherché d'abord, les lancements
          // automatiques ensuite ; à rang égal, l'ordre ci-dessus.
          const rank = (id: string): number => { const h = heads.get(id); return (h?.worksOn ? 0 : 2) + (h?.auto ? 1 : 0); };
          const hits = merged.map((h, i) => ({ h, i })).sort((a, b) => rank(a.h.sessionId) - rank(b.h.sessionId) || a.i - b.i).map(({ h }) => {
            const x = heads.get(h.sessionId);
            const named = far(h) ? { title: h.card?.title || null, cwd: h.card?.cwd || null, autoTitle: null, worksOn: false, machine: h.machine } : { title: x?.title ?? null, cwd: x?.cwd ?? null, autoTitle: x?.autoTitle ?? null, worksOn: !!x?.worksOn };
            const purged = far(h) ? !!h.card?.purged : gone.has(h.sessionId);
            return { sessionId: h.sessionId, ...named, count: h.count, last: h.last, snippets: h.snippets, ...(h.matched.length ? { matched: h.matched } : {}), ...(purged ? { purged: true } : {}) };
          });
          const on = hits.filter((h) => h.worksOn).length, extra = merged.filter((h) => !h.count).length;
          const filters = { ...(f.since !== null ? { since: new Date(f.since).toISOString() } : {}), ...(f.before !== null ? { before: new Date(f.before).toISOString() } : {}), ...(f.repo ? { repo: f.repo } : {}), ...(f.role ? { role: f.role } : {}) };
          return {
            q: query, engine: 'typesense', indexed: this.search.indexedCount(), indexing: this.search.indexing || this.pushing, hits, total: g.total, sessions: g.sessions + extra,
            ...(on ? { worksOn: on } : {}), ...(Object.keys(filters).length ? { filters } : {}), ...(f.bad.length ? { badFilters: f.bad } : {}), ...(this.pushError ? { pushError: this.pushError } : {}), ms: Math.round(performance.now() - t0),
          };
        }
        const code = r.status === 200 ? first?.code ?? 500 : r.status;
        why = code === 401 || code === 403 ? 'key' : code === 404 ? 'empty' : 'error';
      }
    } catch { why = 'unreachable'; }
    return { ...(await this.search.find(query)), engine: 'local', fallback: why };
  }

  /** Au plus une passe d'envoi à la fois, et pas plus d'une toutes les 30 s. Jamais attendue par la boucle d'état. */
  maybePush(mod: SearchModule): void {
    if (this.pushing || nowMs() - this.#lastPush < 30000) return;
    this.#lastPush = nowMs(); this.pushing = true;
    this.push(mod).then(() => { this.pushError = ''; }, (e: Error) => { this.pushError = String(e.message || e).slice(0, 200); }).finally(() => { this.pushing = false; });
  }

  #ledgerFile(): string { return join(this.search.dir, 'remote.json'); }
  async #loadLedger(): Promise<Ledger> {
    if (this.#ledger) return this.#ledger;
    try { const j = JSON.parse(stripBom(await readFile(this.#ledgerFile(), 'utf8'))) as Ledger; if (j && typeof j.sessions === 'object' && j.sessions) return (this.#ledger = { server: String(j.server ?? ''), created: String(j.created ?? ''), sessions: j.sessions }); } catch { /* absent ou illisible : tout est à pousser */ }
    return (this.#ledger = { server: '', created: '', sessions: {} });
  }
  async #saveLedger(): Promise<void> {
    if (!this.#ledger) return;
    const f = this.#ledgerFile();
    await writeFile(f + '.tmp', JSON.stringify(this.#ledger), 'utf8'); await rename(f + '.tmp', f);
  }

  /** Une collection existe-t-elle ? Sinon elle est créée. Rend sa date de création : une collection recréée (volume
   *  perdu, serveur changé) n'est plus celle que le registre décrit, et tout repart. */
  async #ensureOne(mod: SearchModule, key: string, schema: { name: string; fields: readonly { name: string; optional?: boolean }[] }): Promise<number> {
    let r = await this.#call(mod, key, 'GET', `/collections/${schema.name}`, null, TIMEOUT_PUSH);
    if (r.status === 404) r = await this.#call(mod, key, 'POST', '/collections', JSON.stringify(schema), TIMEOUT_PUSH);
    if (r.status !== 200 && r.status !== 201) throw new Error(`Typesense : collection refusée (${r.status}) ${r.text.slice(0, 160)}`);
    const j = JSON.parse(r.text) as { created_at?: unknown; fields?: unknown };
    // Un champ FACULTATIF ajouté au schéma depuis la création de la collection : ajouté à la collection telle qu'elle est
    // (ses documents restent). Un refus n'arrête pas l'envoi : les fiches partent sans que le champ soit indexé, et
    // l'ajout est retenté à la passe suivante.
    const missing = missingFields(schema.fields, j.fields);
    if (missing.length) try { await this.#call(mod, key, 'PATCH', `/collections/${schema.name}`, JSON.stringify({ fields: missing }), TIMEOUT_PUSH); } catch { /* à la passe suivante */ }
    return Number(j.created_at) || 0;
  }
  /** Les deux collections, et le retrait de celles d'un ancien schéma (une fois qu'elles n'existent plus : 404, sans suite). */
  async #ensure(mod: SearchModule, key: string): Promise<string> {
    const created = `${await this.#ensureOne(mod, key, SCHEMA)}/${await this.#ensureOne(mod, key, SESSIONS_SCHEMA)}`;
    for (const old of RETIRED) try { await this.#call(mod, key, 'DELETE', `/collections/${old}`, null, TIMEOUT_PUSH); } catch { /* à la passe suivante */ }
    return created;
  }

  async #import(mod: SearchModule, key: string, collection: string, docs: unknown[]): Promise<void> {
    for (let i = 0; i < docs.length; i += BATCH_DOCS) {
      const r = await this.#call(mod, key, 'POST', `/collections/${collection}/documents/import?action=upsert`, docs.slice(i, i + BATCH_DOCS).map((d) => JSON.stringify(d)).join('\n'), TIMEOUT_PUSH);
      if (r.status !== 200) throw new Error(`Typesense : envoi refusé (${r.status})`);
      const bad = r.text.split('\n').filter((l) => l && !l.includes('"success":true')).length;
      if (bad) throw new Error(`Typesense : ${bad} document(s) refusé(s)`);
    }
  }

  /** Une passe d'envoi : les sessions dont l'index local a avancé, la suite de leur .txt seulement ; puis les fiches
   *  qui ont changé. Un .txt réécrit (nouveau format d'index) est repoussé en entier, ses anciens documents retirés
   *  d'abord. Bornée dans le temps : un premier envoi de milliers de sessions s'étale sur plusieurs passes. Une session
   *  dont le serveur ne sait encore rien (`cards` n'en lit qu'un nombre borné par passe) attend la suivante. Rend le
   *  nombre de documents envoyés, fiches comprises. */
  async push(mod: SearchModule): Promise<number> {
    const key = await this.key(mod); if (!key) throw new Error('clé absente');
    const machine = this.machineOf(mod);
    const created = await this.#ensure(mod, key);
    const led = await this.#loadLedger();
    if (led.server !== mod.url + '#' + machine || led.created !== created) { led.server = mod.url + '#' + machine; led.created = created; led.sessions = {}; }
    const sigs = await this.search.indexedSigs();
    const cards = await this.search.cards(Object.keys(sigs));
    const deadline = nowMs() + PASS_MS;
    let sent = 0, dirty = 0;
    try {
      for (const [id, sig] of Object.entries(sigs)) {
        let e = led.sessions[id];
        if (e && e.sig === sig) continue;
        const card = cards.get(id); if (!card) continue;
        if (nowMs() > deadline) break;
        const file = join(this.search.dir, id + '.txt');
        let fd; try { fd = await open(file, 'r'); } catch { continue; }
        try {
          const size = (await fd.stat()).size;
          if (e && e.bytes > 0) {
            // Le fichier a-t-il été réécrit depuis le dernier envoi ? Il serait plus court, ou ne finirait plus pareil là où l'envoi s'était arrêté.
            const n = Math.min(TAIL, e.bytes); const b = Buffer.alloc(n);
            const same = size >= e.bytes && (await fd.read(b, 0, n, e.bytes - n)).bytesRead === n && b.toString('base64') === e.tail;
            if (!same) {
              const r = await this.#call(mod, key, 'DELETE', `/collections/${COLLECTION}/documents?filter_by=${encodeURIComponent(`machine:=${fv(machine)} && session:=${fv(id)}`)}`, null, TIMEOUT_PUSH);
              if (r.status !== 200) throw new Error(`Typesense : retrait refusé (${r.status})`);
              e = undefined;
            }
          }
          // Le dépôt noté sur les premiers messages d'une session vaut pour les suivants : un filtre la prend ou la laisse en entier.
          const from = e?.bytes ?? 0, lines0 = e?.lines ?? 0, repo = e?.repo ?? card.repo;
          if (size > from) {
            const buf = Buffer.alloc(size - from); let got = 0;
            while (got < buf.length) { const r = await fd.read(buf, got, buf.length - got, from + got); if (r.bytesRead <= 0) break; got += r.bytesRead; }
            const end = buf.lastIndexOf(10, got - 1);
            if (end >= 0) {
              const lines = buf.toString('utf8', 0, end + 1).split('\n'); lines.pop();
              const docs = docsOf(machine, id, lines.map((l) => l.replace(/\r$/, '')), lines0, repo);
              await this.#import(mod, key, COLLECTION, docs);
              sent += docs.length;
              const upto = from + end + 1, n = Math.min(TAIL, upto);
              const tail = n <= end + 1 ? buf.subarray(end + 1 - n, end + 1) : await (async () => { const b = Buffer.alloc(n); await fd.read(b, 0, n, upto - n); return b; })();
              led.sessions[id] = { sig, bytes: upto, lines: lines0 + lines.length, tail: tail.toString('base64'), repo, ...(e?.card ? { card: e.card } : {}) };
            }
          } else if (e) e.sig = sig;
          else led.sessions[id] = { sig, bytes: 0, lines: 0, tail: '', repo };
        } finally { await fd.close(); }
        if (++dirty % 50 === 0) await this.#saveLedger();
      }
      // Les fiches : celles des sessions déjà poussées, dont le contenu a changé depuis leur dernier envoi.
      const docs: SessionDoc[] = []; const marks: [string, string][] = [];
      for (const [id, card] of cards) {
        const e = led.sessions[id]; if (!e) continue;
        const doc = sessionDoc(machine, id, card, e.repo ?? card.repo);
        const print = createHash('sha1').update(JSON.stringify(doc)).digest('base64');
        if (e.card !== print) { docs.push(doc); marks.push([id, print]); }
      }
      if (docs.length && nowMs() <= deadline) {
        await this.#import(mod, key, SESSIONS, docs);
        for (const [id, print] of marks) led.sessions[id]!.card = print;
        sent += docs.length; dirty += docs.length;
      }
      // Une session dont l'index local a disparu sort du registre ; ses documents restent dans Typesense.
      for (const id of Object.keys(led.sessions)) if (!(id in sigs)) { delete led.sessions[id]; dirty++; }
    } finally { if (dirty) await this.#saveLedger(); }
    return sent;
  }
}
