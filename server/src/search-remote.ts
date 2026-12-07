// RECHERCHE PAR UN SERVEUR TYPESENSE — module « search », éteint par défaut.
//
// L'index local (search.ts) reste la source : ses fichiers <id>.txt (« horodatage TAB rôle TAB texte ») sont poussés
// vers un serveur Typesense, un document par message, et `/api/find` l'interroge quand le module est allumé. Typesense
// apporte ce que la recherche locale n'a pas : la tolérance aux fautes de frappe, un classement par pertinence, les
// messages regroupés par session. Le serveur Typesense n'est ni installé ni lancé d'ici : c'est un service du poste
// (ou d'un autre poste du tailnet), décrit dans le README.
//
// - Aucune dépendance : l'API HTTP de Typesense, par `fetch`.
// - La clé n'est jamais dans config.json : `keyFile` nomme un fichier qui la contient (ou SD_SEARCH_KEY).
// - Ce qui part est d'abord passé par `redact` : les formes courantes de jetons sont remplacées.
// - Typesense injoignable, clé absente, erreur : la recherche locale répond, et la réponse le dit (`fallback`).
// - Les filtres de tags (« domaine:… ») restent à la recherche locale : les tags ne sont pas dans cet index.
import { readFile, stat, open, writeFile, rename } from 'node:fs/promises';
import { hostname } from 'node:os';
import { join } from 'node:path';
import type { Search } from './search.ts';
import { norm, TAG_TOKEN, splitN } from './search.ts';
import { nowMs, stripBom } from './util.ts';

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

/** Collection des messages. Le suffixe change avec le schéma : une nouvelle version repart d'une collection neuve. */
export const COLLECTION = 'sd_messages_v1';
const SEPARATORS = "-_/\\.:@()[]{}=,;'\"<>|#+*!?&`~%$^";
export const SCHEMA = {
  name: COLLECTION,
  fields: [
    { name: 'session', type: 'string', facet: true },
    { name: 'machine', type: 'string', facet: true },
    { name: 'role', type: 'string', facet: true },
    { name: 'at', type: 'int64' },
    { name: 'n', type: 'int32' },
    { name: 'text', type: 'string' },
  ],
  default_sorting_field: 'at',
  // Sans séparateurs, Typesense colle ce que la ponctuation sépare : « l'export » devient « lexport », « HD-111111 »
  // un seul mot, un chemin un seul mot. Chaque signe ci-dessous coupe donc les mots, dans l'index comme dans la requête.
  // Typesense n'accepte ici que des caractères d'un octet : l'apostrophe typographique est ramenée à la droite (`plain`).
  token_separators: [...SEPARATORS],
} as const;

export interface Doc { id: string; session: string; machine: string; role: string; at: number; n: number; text: string }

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
export function docsOf(machine: string, session: string, lines: string[], from: number): Doc[] {
  const out: Doc[] = [];
  lines.forEach((l, i) => {
    const p = splitN(l, '\t', 3); if (p.length < 3 || !p[2]) return;
    const at = Date.parse(p[0]!);
    out.push({ id: `${machine}.${session}.${from + i}`, session, machine, role: roleOf(p[1]), at: Number.isFinite(at) ? at : 0, n: from + i, text: plain(redact(p[2]!)).slice(0, TEXT_MAX) });
  });
  return out;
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

/** Paramètres de la recherche : tous les mots, fautes tolérées sauf dans les nombres (un numéro de ticket se cherche
 *  tel quel), messages regroupés par session, la pertinence par paliers puis le plus récent. */
export function searchParams(q: string, machine: string): URLSearchParams {
  return new URLSearchParams({
    q: plain(q), query_by: 'text', filter_by: `machine:=${fv(machine)}`,
    group_by: 'session', group_limit: '3', per_page: '40',
    sort_by: '_text_match(buckets: 10):desc,at:desc',
    enable_typos_for_numerical_tokens: 'false',
    highlight_start_tag: M0, highlight_end_tag: M1, highlight_affix_num_tokens: '22', snippet_threshold: '45',
    // Le texte entier ne revient pas (un message peut faire des milliers de caractères) : le passage suffit.
    include_fields: 'at,role', highlight_fields: 'text',
  });
}

interface TsHit { document?: { at?: number; role?: string }; highlight?: { text?: { snippet?: string } } }
interface TsGroup { group_key?: unknown[]; found?: number; hits?: TsHit[] }
export interface RemoteHit { sessionId: string; count: number; last: string; snippets: { at: string; role: string; text: string; marks: [number, number][] }[] }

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
    hits.push({ sessionId: id, count: Number(g.found) || snippets.length, last: snippets[0]!.at, snippets });
  }
  return { hits, sessions: Number(b.found) || hits.length, total: Number(b.found_docs) || hits.reduce((t, h) => t + h.count, 0) };
}

/** Ce que la passe d'envoi sait d'une session : la signature de l'index local quand elle a été lue, les octets et les
 *  lignes de son .txt déjà poussés, et la fin de ce qui a été poussé (un .txt réécrit ne finit plus pareil à cet endroit). */
interface Sent { sig: number; bytes: number; lines: number; tail: string }
interface Ledger { server: string; created: number; sessions: Record<string, Sent> }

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

  /** Recherche. Rend la forme de `Search.find`, avec `engine: 'typesense'` ; en cas d'échec, la recherche locale et
   *  `fallback` (pourquoi). Des filtres de tags dans la requête : recherche locale, sans le dire comme un échec. */
  async find(query: string, mod: SearchModule): Promise<Record<string, unknown>> {
    const all = [...new Set(norm(query).split(' ').filter((x) => x.length >= 2))];
    if (!all.length || all.some((x) => TAG_TOKEN.test(x))) return this.search.find(query);
    const t0 = performance.now();
    let why = '';
    try {
      const key = await this.key(mod);
      if (!key) why = 'key';
      else {
        const r = await this.#call(mod, key, 'GET', `/collections/${COLLECTION}/documents/search?${searchParams(query.trim(), this.machineOf(mod))}`, null, TIMEOUT_FIND);
        if (r.status === 200) {
          const g = readGroups(JSON.parse(r.text));
          const heads = await this.search.heads(g.hits.map((h) => h.sessionId), all);
          // Comme la recherche locale : les sessions qui ont travaillé sur le ticket cherché d'abord, les lancements
          // automatiques ensuite ; à rang égal, l'ordre de Typesense.
          const rank = (id: string): number => { const h = heads.get(id); return (h?.worksOn ? 0 : 2) + (h?.auto ? 1 : 0); };
          const hits = g.hits.map((h, i) => ({ h, i })).sort((a, b) => rank(a.h.sessionId) - rank(b.h.sessionId) || a.i - b.i).map(({ h }) => {
            const x = heads.get(h.sessionId);
            return { sessionId: h.sessionId, title: x?.title ?? null, cwd: x?.cwd ?? null, autoTitle: x?.autoTitle ?? null, worksOn: !!x?.worksOn, count: h.count, last: h.last, snippets: h.snippets };
          });
          const on = hits.filter((h) => h.worksOn).length;
          return { q: query, engine: 'typesense', indexed: this.search.indexedCount(), indexing: this.search.indexing || this.pushing, hits, total: g.total, sessions: g.sessions, ...(on ? { worksOn: on } : {}), ...(this.pushError ? { pushError: this.pushError } : {}), ms: Math.round(performance.now() - t0) };
        }
        why = r.status === 401 || r.status === 403 ? 'key' : r.status === 404 ? 'empty' : 'error';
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
    try { const j = JSON.parse(stripBom(await readFile(this.#ledgerFile(), 'utf8'))) as Ledger; if (j && typeof j.sessions === 'object' && j.sessions) return (this.#ledger = { server: String(j.server ?? ''), created: Number(j.created) || 0, sessions: j.sessions }); } catch { /* absent ou illisible : tout est à pousser */ }
    return (this.#ledger = { server: '', created: 0, sessions: {} });
  }
  async #saveLedger(): Promise<void> {
    if (!this.#ledger) return;
    const f = this.#ledgerFile();
    await writeFile(f + '.tmp', JSON.stringify(this.#ledger), 'utf8'); await rename(f + '.tmp', f);
  }

  /** La collection existe-t-elle ? Sinon elle est créée. Rend sa date de création : une collection recréée (volume
   *  perdu, serveur changé) n'est plus celle que le registre décrit, et tout repart. */
  async #ensure(mod: SearchModule, key: string): Promise<number> {
    let r = await this.#call(mod, key, 'GET', `/collections/${COLLECTION}`, null, TIMEOUT_PUSH);
    if (r.status === 404) r = await this.#call(mod, key, 'POST', '/collections', JSON.stringify(SCHEMA), TIMEOUT_PUSH);
    if (r.status !== 200 && r.status !== 201) throw new Error(`Typesense : collection refusée (${r.status}) ${r.text.slice(0, 160)}`);
    return Number((JSON.parse(r.text) as { created_at?: unknown }).created_at) || 0;
  }

  async #import(mod: SearchModule, key: string, docs: Doc[]): Promise<void> {
    for (let i = 0; i < docs.length; i += BATCH_DOCS) {
      const r = await this.#call(mod, key, 'POST', `/collections/${COLLECTION}/documents/import?action=upsert`, docs.slice(i, i + BATCH_DOCS).map((d) => JSON.stringify(d)).join('\n'), TIMEOUT_PUSH);
      if (r.status !== 200) throw new Error(`Typesense : envoi refusé (${r.status})`);
      const bad = r.text.split('\n').filter((l) => l && !l.includes('"success":true')).length;
      if (bad) throw new Error(`Typesense : ${bad} document(s) refusé(s)`);
    }
  }

  /** Une passe d'envoi : les sessions dont l'index local a avancé, la suite de leur .txt seulement. Un .txt réécrit
   *  (nouveau format d'index) est repoussé en entier, ses anciens documents retirés d'abord. Bornée dans le temps :
   *  un premier envoi de milliers de sessions s'étale sur plusieurs passes. Rend le nombre de documents envoyés. */
  async push(mod: SearchModule): Promise<number> {
    const key = await this.key(mod); if (!key) throw new Error('clé absente');
    const machine = this.machineOf(mod);
    const created = await this.#ensure(mod, key);
    const led = await this.#loadLedger();
    if (led.server !== mod.url + '#' + machine || led.created !== created) { led.server = mod.url + '#' + machine; led.created = created; led.sessions = {}; }
    const sigs = await this.search.indexedSigs();
    const deadline = nowMs() + PASS_MS;
    let sent = 0, dirty = 0;
    try {
      for (const [id, sig] of Object.entries(sigs)) {
        let e = led.sessions[id];
        if (e && e.sig === sig) continue;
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
          const from = e?.bytes ?? 0, lines0 = e?.lines ?? 0;
          if (size > from) {
            const buf = Buffer.alloc(size - from); let got = 0;
            while (got < buf.length) { const r = await fd.read(buf, got, buf.length - got, from + got); if (r.bytesRead <= 0) break; got += r.bytesRead; }
            const end = buf.lastIndexOf(10, got - 1);
            if (end >= 0) {
              const lines = buf.toString('utf8', 0, end + 1).split('\n'); lines.pop();
              const docs = docsOf(machine, id, lines.map((l) => l.replace(/\r$/, '')), lines0);
              await this.#import(mod, key, docs);
              sent += docs.length;
              const upto = from + end + 1, n = Math.min(TAIL, upto);
              const tail = n <= end + 1 ? buf.subarray(end + 1 - n, end + 1) : await (async () => { const b = Buffer.alloc(n); await fd.read(b, 0, n, upto - n); return b; })();
              led.sessions[id] = { sig, bytes: upto, lines: lines0 + lines.length, tail: tail.toString('base64') };
            }
          } else if (e) e.sig = sig;
          else led.sessions[id] = { sig, bytes: 0, lines: 0, tail: '' };
        } finally { await fd.close(); }
        if (++dirty % 50 === 0) await this.#saveLedger();
      }
      // Une session dont l'index local a disparu sort du registre ; ses documents restent dans Typesense.
      for (const id of Object.keys(led.sessions)) if (!(id in sigs)) { delete led.sessions[id]; dirty++; }
    } finally { if (dirty) await this.#saveLedger(); }
    return sent;
  }
}
