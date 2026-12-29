// RECHERCHE PLEIN TEXTE dans les conversations — portage de -IndexSearch (indexeur), TextSearch (C#) et
// Find-InConversations. Index partagé : ~/.claude/state/search-index (<id>.txt « horodatage TAB rôle TAB texte »,
// <id>.norm en minuscules sans accents, manifest.json). C'est le serveur principal qui le tient : l'indexeur ne
// tourne qu'en rôle « primary ».
import { closeSync, mkdirSync, openSync, readdirSync, readSync, renameSync, statSync, writeFileSync, appendFileSync } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Dashboard, SessionTag } from './state.ts';
import { setPhase } from './stall.ts';
import { applyManual, cleanTags, ntfsSort } from './state.ts';
import { absorbedOf, maybeAbsorbed } from './queued.ts';
import { imatch, isRequestCopy, leaf, netTrim, nowMs, parent, readJson, setContent, stripBom } from './util.ts';
import { applyAssistant, applyCost, applyLine, mergeStats, newStats, readStats, type SessionStats } from './session-stats.ts';
import { compactionOf, costOf } from './session-totals.ts';

/** ConvertTo-SearchNorm */
export function norm(s: string): string { return s.toLowerCase().normalize('NFD').replace(/\p{Mn}/gu, '').normalize('NFC'); }

/** TextSearch.MatchingLines : triplets à plat (ligne, début, fin) des lignes qui contiennent tous les mots. */
export function matchingLines(text: string, tokens: string[]): number[] {
  const res: number[] = [];
  if (!tokens.length) return res;
  for (const t of tokens) if (text.indexOf(t) < 0) return res;
  let line = 0, lineStart = 0, scanned = 0;
  let pos = text.indexOf(tokens[0]!);
  while (pos >= 0) {
    for (let i = scanned; i < pos; i++) if (text.charCodeAt(i) === 10) { line++; lineStart = i + 1; }
    scanned = pos;
    let le = text.indexOf('\n', pos); if (le < 0) le = text.length;
    let ok = true;
    for (let k = 1; k < tokens.length && ok; k++) { const at = text.indexOf(tokens[k]!, lineStart); ok = at >= 0 && at + tokens[k]!.length <= le; }
    if (ok) res.push(line, lineStart, le);
    if (le >= text.length) break;
    pos = text.indexOf(tokens[0]!, le);
  }
  return res;
}

interface Hit { id: string; norm: string; m: number[]; at: number }

/** Un filtre de tag dans une recherche : « axe:valeur » (« tag:valeur » = n'importe quel axe). */
export const TAG_TOKEN = /^(theme|domaine|outil|fonction|origine|hd|demandeur|responsable|tag):.+$/;
/** Valeur d'un tag telle qu'un filtre l'écrit : sans accents, minuscules, « - » entre les mots (« Tickets & vues » → tickets-vues). */
export const tagSlug = (v: string): string => norm(v).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
/** Test-TagTokens : la session porte-t-elle chacun des filtres ? */
export function tagsMatch(tags: { axis: string; v: string }[] | null, toks: string[]): boolean {
  if (!toks.length) return true;
  if (!tags) return false;
  const have = new Set<string>();
  for (const t of tags) { const s = tagSlug(t.v); have.add(t.axis + ':' + s); have.add('tag:' + s); }
  return toks.every((k) => have.has(k));
}

/** Le mot cherché nomme-t-il un ticket de la session (tag « hd ») ? « HD-111111 » ou son numéro seul (« 111111 »). */
export function worksOn(tags: { axis: string; v: string }[] | null, tokens: string[]): boolean {
  if (!tags) return false;
  const toks = tokens.map(tagSlug).filter(Boolean);
  for (const t of tags) {
    if (t.axis !== 'hd') continue;
    const s = tagSlug(t.v);
    if (toks.some((k) => k === s || (/^\d{3,}$/.test(k) && s.endsWith('-' + k)))) return true;
  }
  return false;
}

/** Filtres que seule la recherche par Typesense applique (search-remote.ts) : date, dépôt, rôle. La recherche locale
 *  les écarte de la requête et le dit (`ignored`), plutôt que de les chercher comme des mots. */
export const FIND_TOKEN = /^(depuis|since|avant|before|depot|repo|role):.+$/;

/** Le dépôt d'une session, tel qu'un filtre l'écrit (« depot:mon-appli ») : le nom du dépôt distant quand le serveur
 *  le connaît (`slug`, « proprietaire/nom »), sinon le nom du dossier — celui qui porte `.claude/worktrees` pour une
 *  session lancée dans un worktree. '' : inconnu. */
export function repoOf(cwd: string | null | undefined, slug?: string | null): string {
  const named = slug ? slug.split('/').pop() ?? '' : '';
  if (named) return tagSlug(named);
  const segs = String(cwd ?? '').split(/[\\/]+/).filter(Boolean);
  const i = segs.findIndex((s, k) => s.toLowerCase() === '.claude' && segs[k + 1]?.toLowerCase() === 'worktrees');
  const leaf = (i > 0 ? segs[i - 1] : segs.at(-1)) ?? '';
  return /^[a-z]:$/i.test(leaf) ? '' : tagSlug(leaf);
}

/** Ce qu'une session EST, pour sa fiche dans l'index distant : titre, dossier, dépôt, dernier résumé, pull requests,
 *  tags, dernière activité indexée. */
export interface SessionCard { title: string | null; cwd: string | null; repo: string; recap: string | null; prs: { pr: number; url: string }[]; tags: { axis: string; v: string }[] | null; last: number; first?: number | null; purged: boolean; stats?: SessionStats | null }

/** Titre d'une session sans titre (lancée par un script, Claude Code ne lui en donne pas) : le rôle que dit le nom de
 *  son worktree (« auto-dev-hd-111111 » → « dev », « auto-analyse » → « analyse »), puis ses tickets. null s'il
 *  n'y a ni l'un ni l'autre. */
export function autoTitle(cwd: string | null | undefined, tickets: string[]): string | null {
  const seg = String(cwd ?? '').split(/[\\/]+/).find((x) => /^auto-./i.test(x));
  let role = seg ? seg.slice(5) : '';
  const low = role.toLowerCase();
  for (const t of tickets) { const i = low.indexOf(tagSlug(t)); if (i >= 0 && i < role.length) role = role.slice(0, i); }
  role = role.replace(/^-+|-+$/g, '');
  const out = [role, [...new Set(tickets)].join(', ')].filter(Boolean).join(' · ');
  return out || null;
}
const ticketsOf = (tags: { axis: string; v: string }[] | null): string[] => (tags ?? []).filter((t) => t.axis === 'hd').map((t) => t.v);

/** Format de l'index, noté par transcript dans le manifeste. À augmenter quand l'indexeur retient autre chose d'une
 *  même ligne (2 : les messages pris en cours de tour ; 3 : les commandes lancées et les fichiers écrits ; 4 : le
 *  relevé de la session, session-stats.ts) : chaque poste relit alors ses transcripts, une fois. */
export const INDEX_FORMAT = 6;

/** Outils dont l'appel dit ce que la session a FAIT : une commande lancée, un fichier écrit. Le résultat d'un outil
 *  n'est jamais indexé — c'est là que se trouvent les données lues, et le volume. */
const RUN_TOOLS = new Set(['Bash', 'PowerShell']);
const WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
/** Longueur gardée d'une commande. */
export const COMMAND_MAX = 1500;
/** Ce que les appels d'outils d'une réponse donnent à chercher : « $ commande » et « ✎ chemin ». `seen` porte les
 *  chemins déjà notés pour ce transcript dans la passe : un fichier modifié vingt fois de suite n'y est qu'une fois. */
export function toolLines(content: unknown, seen: Set<string>): string[] {
  const out: string[] = [];
  if (!Array.isArray(content)) return out;
  for (const b of content as { type?: unknown; name?: unknown; input?: Record<string, unknown> | null }[]) {
    if (!b || b.type !== 'tool_use' || typeof b.name !== 'string' || !b.input || typeof b.input !== 'object') continue;
    if (RUN_TOOLS.has(b.name)) {
      const c = typeof b.input.command === 'string' ? netTrim(b.input.command.replace(/\s+/g, ' ')) : '';
      if (c.length >= 2) out.push('$ ' + c.slice(0, COMMAND_MAX));
    } else if (WRITE_TOOLS.has(b.name)) {
      const raw = b.input.file_path ?? b.input.notebook_path;
      const p = typeof raw === 'string' ? netTrim(raw.replace(/\s+/g, ' ')) : '';
      if (p.length >= 2 && p.length <= 600 && !seen.has(p)) { seen.add(p); out.push('✎ ' + p); }
    }
  }
  return out;
}

/** Un .norm gardé en mémoire : sa taille et sa date à la lecture, et ce que le manifeste disait alors de son transcript. */
interface Cached { len: number; text: string; at: number; sig: number | undefined }

export class Search {
  readonly d: Dashboard;
  readonly dir: string;
  #cache = new Map<string, Cached>();
  #paths: Record<string, string> = {};
  /** Par session, la somme des octets de transcript déjà indexés (manifeste) : elle change quand son .norm a pu changer. */
  #sigs: Record<string, number> = {};
  /** Par session, son relevé (tokens, échanges…), tenu par la passe d'indexation dans le manifeste. */
  #stats: Record<string, SessionStats> = {};
  #manAt = -1;
  #syncing: Promise<string[]> | null = null;
  indexing = false;
  #lastRun = 0;
  /** Tags de l'étiqueteur par session, pour une recherche par filtres seuls ; `k` : date/taille du fichier lu. */
  #tags = new Map<string, { k: string; tags: SessionTag[] | null }>();
  #tagsAt = -1;
  #tagScan: Promise<void> | null = null;
  /** Sessions dont le transcript n'a pas pu être lu pour leur fiche (purgé, déplacé) : pas relues avant cette heure. */
  #unread = new Map<string, number>();
  /** Le transcript d'une session existe-t-il encore ? Regardé au plus une fois par heure et par session. */
  #gone = new Map<string, { until: number; gone: boolean }>();
  async #isGone(id: string): Promise<boolean> {
    const path = this.#paths[id]; if (!path) return false;
    const c = this.#gone.get(id); if (c && nowMs() < c.until) return c.gone;
    // Seule une absence constatée compte : un disque qui ne répond pas ne fait pas d'une session une session purgée.
    let gone = false; try { await stat(path); } catch (e) { gone = (e as NodeJS.ErrnoException).code === 'ENOENT'; }
    this.#gone.set(id, { until: nowMs() + 3600000, gone });
    return gone;
  }
  /** Parmi ces sessions, celles dont le transcript n'est plus sur ce poste (purgé par Claude Code) : trouvables,
   *  plus reprenables. */
  async gone(ids: string[]): Promise<Set<string>> {
    await this.#manifest();
    const out = new Set<string>();
    for (const id of ids) if (await this.#isGone(id)) out.add(id);
    return out;
  }

  constructor(d: Dashboard) { this.d = d; this.dir = d.sf('search-index'); }

  /** Manifeste relu quand sa date change : chemin du transcript de chaque session, et ce qui en est indexé. */
  async #manifest(): Promise<void> {
    const man = join(this.dir, 'manifest.json');
    let mt = 0; try { mt = (await stat(man)).mtimeMs; } catch { /* absent */ }
    if (!mt || mt === this.#manAt) return;
    const p: Record<string, string> = {}; const g: Record<string, number> = {}; const st: Record<string, SessionStats> = {};
    try {
      for (const [path, v] of Object.entries(JSON.parse(stripBom(await readFile(man, 'utf8'))) as Record<string, { id: string; offset?: unknown; v?: unknown; st?: unknown }>)) {
        p[v.id] = path; g[v.id] = (g[v.id] ?? 0) + (Number(v.offset) || 0);
        const one = v.v === INDEX_FORMAT ? readStats(v.st) : null;
        if (one) st[v.id] = st[v.id] ? mergeStats(st[v.id]!, one) : one;
      }
    } catch { /* illisible : comme vide */ }
    this.#paths = p; this.#sigs = g; this.#stats = st; this.#manAt = mt;
  }
  /** Met la mémoire à jour avec le dossier de l'index, et rend les .norm présents (ordre NTFS). AUCUNE lecture
   *  synchrone, et aucun `stat` pour un fichier déjà en mémoire : une recherche en faisait un par fichier de l'index
   *  (des milliers), ce qui figeait le serveur plusieurs secondes sur un disque chargé. Un .norm n'est revu que s'il
   *  manque, ou si le manifeste dit que son transcript a été indexé plus loin ; l'indexeur de ce process retire
   *  lui-même de la mémoire ce qu'il réécrit. Une passe à la fois : les recherches arrivées pendant une passe
   *  attendent la même. */
  sync(): Promise<string[]> {
    this.#syncing ??= this.#sync().finally(() => { this.#syncing = null; });
    return this.#syncing;
  }
  async #sync(): Promise<string[]> {
    let all: string[]; try { all = ntfsSort(await readdir(this.dir)); } catch { return []; }
    await this.#manifest();
    const names = all.filter((n) => n.toLowerCase().endsWith('.norm'));
    const seen = new Set<string>();
    for (const n of names) {
      const full = join(this.dir, n); seen.add(full);
      const sig = this.#sigs[n.slice(0, -5)];
      const c = this.#cache.get(full);
      if (c && c.sig === sig) continue;
      try {
        const st = await stat(full);
        if (c && c.len === st.size) { c.sig = sig; c.at = st.mtimeMs; continue; }
        // La taille est celle des octets lus : si le fichier grossit pendant la lecture, une passe suivante le revoit.
        const b = await readFile(full);
        this.#cache.set(full, { len: b.length, text: stripBom(b.toString('utf8')), at: st.mtimeMs, sig });
      } catch { this.#cache.delete(full); }
    }
    for (const k of this.#cache.keys()) if (!seen.has(k)) this.#cache.delete(k);
    return names;
  }
  /** TextSearch.SearchDir : cherche dans les .norm gardés en mémoire ; dernière activité d'abord. */
  async searchDir(tokens: string[]): Promise<Hit[]> {
    const hits: Hit[] = [];
    for (const n of await this.sync()) {
      const c = this.#cache.get(join(this.dir, n));
      if (!c) continue;
      const m = matchingLines(c.text, tokens);
      if (m.length) hits.push({ id: n.slice(0, -5), norm: c.text, m, at: c.at });
    }
    hits.sort((a, b) => b.at - a.at);
    return hits;
  }
  /** Warm : tout l'index en mémoire au démarrage, sinon la première recherche attend sa lecture (~20 s).
   *  Lectures ASYNCHRONES, un fichier à la fois : des milliers de fichiers lus d'une traite en synchrone figeaient le
   *  serveur dès son démarrage — 25 à 150 s sur un disque chargé, assez pour que le chien de garde le croie muet,
   *  l'arrête et le relance, en boucle. Une recherche qui arrive avant la fin attend la même passe.
   *  Rend le nombre de fichiers lus ; ne rejette jamais. */
  async warm(): Promise<number> {
    const before = new Set(this.#cache.keys());
    try { await this.sync(); } catch { /* idem */ }
    try { await this.scanTags(); } catch { /* idem : la première recherche les lira */ }
    let n = 0; for (const k of this.#cache.keys()) if (!before.has(k)) n++;
    return n;
  }

  /** Met en mémoire les tags de TOUTES les sessions (state/session-tags). Lectures asynchrones seulement, et rien
   *  n'est relu tant que la date du dossier ne change pas : l'étiqueteur écrit chaque fichier par renommage, ce qui la
   *  change. Alors seulement chaque fichier est revu (un `stat`), et relu s'il a changé. Une passe à la fois. */
  scanTags(): Promise<void> {
    this.#tagScan ??= this.#scanTags().finally(() => { this.#tagScan = null; });
    return this.#tagScan;
  }
  async #scanTags(): Promise<void> {
    const dir = this.d.sf('session-tags');
    let mt = 0; try { mt = (await stat(dir)).mtimeMs; } catch { this.#tags.clear(); this.#tagsAt = -1; return; }
    if (mt === this.#tagsAt) return;
    let names: string[]; try { names = await readdir(dir); } catch { return; }
    const seen = new Set<string>();
    for (const n of names) {
      if (!n.toLowerCase().endsWith('.json') || n.startsWith('_')) continue;
      const id = n.slice(0, -5); seen.add(id);
      try {
        const st = await stat(join(dir, n)); const k = `${st.mtimeMs}/${st.size}`;
        if (this.#tags.get(id)?.k === k) continue;
        const j = JSON.parse(stripBom(await readFile(join(dir, n), 'utf8'))) as { tags?: unknown } | null;
        this.#tags.set(id, { k, tags: cleanTags(j?.tags) });
      } catch { this.#tags.delete(id); }
    }
    for (const id of this.#tags.keys()) if (!seen.has(id)) this.#tags.delete(id);
    this.#tagsAt = mt;
  }
  /** Tags d'une session, de la mémoire de `scanTags` (aucune lecture), corrigés à la main. */
  #tagsOf(id: string): SessionTag[] | null { return applyManual(this.#tags.get(id)?.tags ?? null, this.d.tagsManual.get(id)); }

  /** Des filtres de tags SEULS (« demandeur:martin-camille ») : les sessions indexées qui portent chacun d'eux, dernière
   *  activité d'abord, sans passage (`byTags`, `count` 0). La liste de la page ne montre que les sessions ouvertes ou
   *  récentes : c'est ici qu'une session passée se retrouve par son demandeur, son domaine, son ticket. */
  async #findByTags(res: Record<string, unknown>, tagToks: string[], t0: number): Promise<Record<string, unknown>> {
    await Promise.all([this.sync(), this.scanTags()]);
    this.d.reloadTagsManual();
    const paths = this.#paths;
    const found: { id: string; at: number }[] = [];
    for (const [id, e] of this.#tags) {
      if (!paths[id] || !tagsMatch(applyManual(e.tags, this.d.tagsManual.get(id)), tagToks)) continue;
      found.push({ id, at: this.#cache.get(join(this.dir, id + '.norm'))?.at ?? 0 });
    }
    found.sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1));
    const isAuto = (h: { id: string }): boolean => !!imatch(leaf(parent(paths[h.id] ?? '')), /-worktrees-auto-|AppData/);
    const sorted = [...found.filter((h) => !isAuto(h)), ...found.filter(isAuto)];
    res.hits = sorted.slice(0, 40).map((h) => {
      const known = this.d.metaCache?.get(h.id);
      const meta = known && known.len >= 0 ? known : this.d.meta(h.id, paths[h.id] ?? null);
      return { sessionId: h.id, title: meta.title, cwd: meta.cwd, autoTitle: meta.title ? null : autoTitle(meta.cwd, ticketsOf(this.#tagsOf(h.id))), count: 0, last: h.at ? new Date(h.at).toISOString() : '', snippets: [] };
    });
    res.byTags = true; res.sessions = sorted.length; res.ms = Math.round(performance.now() - t0);
    return res;
  }

  /** Find-InConversations. Asynchrone de bout en bout : servie hors de la file des actions (http.ts), elle ne retient
   *  ni la boucle d'événements ni la boucle d'état, même quand le disque fait attendre chaque lecture. */
  async find(query: string): Promise<Record<string, unknown>> {
    const t0 = performance.now();
    // « domaine:telephonie sms » : les filtres de tags restreignent aux sessions qui portent CHACUN d'eux (valeur exacte),
    // les autres mots sont cherchés dans les conversations comme avant. Des filtres seuls : les sessions qui les portent.
    const typed = [...new Set(norm(query).split(' ').filter((x) => x.length >= 2))];
    const all = typed.filter((x) => !FIND_TOKEN.test(x));
    const tagToks = all.filter((x) => TAG_TOKEN.test(x));
    const tokens = all.filter((x) => !TAG_TOKEN.test(x));
    await this.#manifest();
    const res: Record<string, unknown> = { q: query, indexed: Object.keys(this.#paths).length, indexing: this.indexing, hits: [], total: 0, ms: 0 };
    if (tagToks.length) res.tags = tagToks;
    if (all.length < typed.length) res.ignored = typed.filter((x) => FIND_TOKEN.test(x));
    if (!tokens.length) return tagToks.length ? this.#findByTags(res, tagToks, t0) : res;
    let found = await this.searchDir(tokens);
    const paths = this.#paths;
    if (tagToks.length) found = found.filter((h) => tagsMatch(this.d.sessionTags(h.id), tagToks));
    res.total = found.reduce((t, h) => t + h.m.length / 3, 0);
    // D'abord les sessions qui ont travaillé sur le ticket cherché (tag « hd »), puis celles qui ne font que le citer ;
    // dans chaque groupe, tes sessions avant les lancements automatiques (worktrees auto-…, dossiers sous AppData).
    await this.scanTags(); this.d.reloadTagsManual();
    const isAuto = (h: Hit): boolean => !!imatch(leaf(parent(paths[h.id] ?? '')), /-worktrees-auto-|AppData/);
    const on = new Set(found.filter((h) => worksOn(this.#tagsOf(h.id), tokens)).map((h) => h.id));
    const rank = (h: Hit): number => (on.has(h.id) ? 0 : 2) + (isAuto(h) ? 1 : 0);
    found = found.map((h, i) => ({ h, i })).sort((a, b) => rank(a.h) - rank(b.h) || a.i - b.i).map((x) => x.h);
    if (on.size) res.worksOn = on.size;
    const top = found.slice(0, 40);
    const texts = await Promise.all(top.map((h) => readFile(join(this.dir, h.id + '.txt'), 'utf8').catch(() => null)));
    const hits: Record<string, unknown>[] = [];
    top.forEach((h, k) => {
      const raw = texts[k]; if (raw == null) return;
      const ol = stripBom(raw).split(/\r\n|\n|\r/); if (ol.at(-1) === '') ol.pop();
      const snips: Record<string, unknown>[] = [];
      for (let j = h.m.length - 3; j >= Math.max(0, h.m.length - 9); j -= 3) {
        const i = h.m[j]!; if (i >= ol.length) continue;
        const parts = splitN(ol[i]!, '\t', 3); if (parts.length < 3) continue;
        const text = parts[2]!; const nt = h.norm.slice(h.m[j + 1]!, h.m[j + 2]!).replace(/\r+$/, '');
        const src = nt.length === text.length ? text : nt;
        const pos = Math.max(0, nt.indexOf(tokens[0]!));
        const from = Math.max(0, pos - 110); const len = Math.min(src.length - from, 300);
        snips.push({ at: parts[0], role: parts[1], text: (from > 0 ? '… ' : '') + src.slice(from, from + len) + (from + len < src.length ? ' …' : '') });
      }
      if (!snips.length) return;
      // Titre et dossier : ce que la boucle d'état sait déjà de la session ; son transcript n'est relu (un `stat`
      // synchrone) que pour une session qu'elle n'a jamais lue.
      const known = this.d.metaCache?.get(h.id);
      const meta = known && known.len >= 0 ? known : this.d.meta(h.id, paths[h.id] ?? null);
      hits.push({ sessionId: h.id, title: meta.title, cwd: meta.cwd, autoTitle: meta.title ? null : autoTitle(meta.cwd, ticketsOf(this.#tagsOf(h.id))), worksOn: on.has(h.id), count: h.m.length / 3, last: snips[0]!.at, snippets: snips });
    });
    res.hits = hits;
    res.sessions = found.length; res.ms = Math.round(performance.now() - t0);
    return res;
  }

  /** Nombre de transcripts indexés (dernier manifeste lu). */
  indexedCount(): number { return Object.keys(this.#paths).length; }
  /** Par session indexée, la signature de son index (octets de transcript lus) : elle change quand son .txt a pu changer. */
  async indexedSigs(): Promise<Record<string, number>> { await this.#manifest(); return { ...this.#sigs }; }
  /** Pour des sessions trouvées ailleurs que dans cet index (search-remote.ts) : titre, dossier, titre d'une session
   *  automatique, et si elle a travaillé sur le ticket cherché — ce que `find` dit de chacune des siennes. */
  async heads(ids: string[], tokens: string[]): Promise<Map<string, { title: string | null; cwd: string | null; autoTitle: string | null; worksOn: boolean; auto: boolean }>> {
    await Promise.all([this.#manifest(), this.scanTags()]); this.d.reloadTagsManual();
    const out = new Map<string, { title: string | null; cwd: string | null; autoTitle: string | null; worksOn: boolean; auto: boolean }>();
    for (const id of ids) {
      const path = this.#paths[id] ?? null;
      const known = this.d.metaCache?.get(id);
      const meta = known && known.len >= 0 ? known : this.d.meta(id, path);
      const tags = this.#tagsOf(id);
      out.set(id, { title: meta.title, cwd: meta.cwd, autoTitle: meta.title ? null : autoTitle(meta.cwd, ticketsOf(tags)), worksOn: worksOn(tags, tokens), auto: !!imatch(leaf(parent(path ?? '')), /-worktrees-auto-|AppData/) });
    }
    return out;
  }

  /** Les fiches des sessions indexées. Ce que la boucle d'état sait déjà d'une session est pris tel quel ; le
   *  transcript d'une session qu'elle n'a jamais lue l'est ici (lecture synchrone), `budget` au plus par appel, la
   *  main rendue entre deux : les autres n'ont pas de fiche à cet appel et l'auront à un suivant. */
  async cards(ids: string[], budget = 25): Promise<Map<string, SessionCard>> {
    await Promise.all([this.sync(), this.scanTags()]); this.d.reloadTagsManual();
    const out = new Map<string, SessionCard>();
    for (const id of ids) {
      const path = this.#paths[id] ?? null;
      let meta = this.d.metaCache?.get(id);
      if (!meta || meta.len < 0) {
        // Un transcript qui ne se lit pas (purgé) n'est pas redemandé à chaque passe : il prendrait la place des
        // autres, pour toujours. Sa fiche part avec ce qu'on sait — au pire son dossier déduit des tags, ou rien.
        if (nowMs() >= (this.#unread.get(id) ?? 0)) {
          if (budget <= 0) continue;
          budget--; meta = this.d.meta(id, path);
          if (meta.len < 0) this.#unread.set(id, nowMs() + 3600000); else this.#unread.delete(id);
          await new Promise((r) => setImmediate(r));
        }
        meta ??= { len: -1, title: null, cwd: null } as NonNullable<typeof meta>;
      }
      const title = meta.customTitle ?? meta.title ?? null, tags = this.#tagsOf(id), stats = this.#stats[id] ?? null;
      // Dernière activité : l'heure de la dernière ligne datée du transcript, tenue par le relevé. À défaut (transcript
      // pas encore relu au format courant), l'heure d'écriture de son index, que toute relecture remet à l'heure.
      const last = stats && stats.lt > 0 ? stats.lt : this.#cache.get(join(this.dir, id + '.norm'))?.at ?? 0;
      out.set(id, {
        title: title ?? autoTitle(meta.cwd, ticketsOf(tags)), cwd: meta.cwd, repo: repoOf(meta.cwd, meta.cwd ? this.d.repoSlug?.(meta.cwd) ?? null : null),
        recap: meta.recap ?? null, prs: meta.prs ?? [], tags, last, first: meta.createdAt ?? null,
        purged: await this.#isGone(id), stats,
      });
    }
    return out;
  }

  /** Start-SearchIndexer : au plus une passe par minute, jamais deux à la fois. */
  maybeIndex(): void {
    if (this.indexing || nowMs() - this.#lastRun < 60000) return;
    this.#lastRun = nowMs(); this.indexing = true;
    this.index().catch(() => undefined).finally(() => { this.indexing = false; });
  }

  /** -IndexSearch : transcripts lus depuis l'octet où l'on s'était arrêté ; passe bornée à 5 min. */
  async index(): Promise<void> {
    mkdirSync(this.dir, { recursive: true });
    const manFile = join(this.dir, 'manifest.json');
    // Un transcript indexé sous un autre format (INDEX_FORMAT) repart de l'octet 0 : son index est réécrit quand la
    // passe l'atteint, et reste lisible tel quel d'ici là. La reprise s'étale donc sur plusieurs passes sans rien perdre.
    // Le relevé de la session (st) suit l'octet lu : il repart de zéro avec lui.
    const man: Record<string, { id: string; offset: number; v?: number; st?: SessionStats }> = {};
    try {
      for (const [k, v] of Object.entries((readJson(manFile) ?? {}) as Record<string, { id: string; offset: number; v?: unknown; st?: unknown }>)) {
        const st = v.v === INDEX_FORMAT ? readStats(v.st) : null;
        man[k] = v.v === INDEX_FORMAT ? { id: v.id, offset: Number(v.offset) || 0, v: INDEX_FORMAT, ...(st ? { st } : {}) } : { id: v.id, offset: 0 };
      }
    } catch { /* idem */ }
    const deadline = nowMs() + 5 * 60000;
    const save = (): void => { setContent(manFile + '.tmp', JSON.stringify(man)); renameSync(manFile + '.tmp', manFile); };
    const files: { path: string; size: number; mtime: number; id: string }[] = [];
    let dirs: string[] = []; try { dirs = readdirSync(this.d.projectsDir); } catch { /* idem */ }
    for (const d of dirs) {
      const dir = join(this.d.projectsDir, d);
      let names: string[]; try { names = readdirSync(dir); } catch { continue; }
      for (const n of names) {
        if (!n.toLowerCase().endsWith('.jsonl')) continue;
        try { const st = statSync(join(dir, n)); if (st.isFile()) files.push({ path: join(dir, n), size: st.size, mtime: st.mtimeMs, id: n.slice(0, -6) }); } catch { /* disparu */ }
      }
    }
    files.sort((a, b) => b.mtime - a.mtime);
    let n = 0, read = 0;
    for (const f of files) {
      setPhase('index');
      if (nowMs() > deadline) break;
      const e = man[f.path]; let off = e ? e.offset : 0;
      if (f.size === off) continue;
      const txt = join(this.dir, f.id + '.txt'); const nrm = join(this.dir, f.id + '.norm');
      if (f.size < off) off = 0;
      let buf: Buffer; let got = 0;
      try {
        const fd = openSync(f.path, 'r');
        try { buf = Buffer.alloc(f.size - off); while (got < buf.length) { const r = readSync(fd, buf, got, buf.length - got, off + got); if (r <= 0) break; got += r; } } finally { closeSync(fd); }
      } catch { continue; }
      const last = buf.lastIndexOf(10, got - 1);
      if (last < 0) continue;
      const o: string[] = []; const nn: string[] = []; const written = new Set<string>();
      const st = off > 0 && e?.st ? e.st : newStats();
      for (const l of buf.toString('utf8', 0, last + 1).split('\n')) {
        if (l.length < 20 || isRequestCopy(l) || l.includes('"isSidechain":true')) continue;
        applyLine(st, l);   // durée active et tours, sur toute ligne datée
        // Relevé : le coût noté par Claude Code et les compactions, lignes qui ne sont ni « user » ni « assistant ».
        if (l.startsWith('{"type":"cost-state"')) { const c = costOf(l); if (c) applyCost(st, c); continue; }
        if (l.includes('"subtype":"compact_boundary"') && compactionOf(l)) { st.c++; continue; }
        if (l.includes('"subtype":"turn_duration"')) continue;
        if (l.includes('"isMeta":true')) continue;
        const taken = maybeAbsorbed(l);   // message pris en cours de tour : pas de ligne « user », une pièce
        if (!taken && !(l.includes('"type":"user"') || l.includes('"type":"assistant"'))) continue;
        try {
          if (taken) {
            const a = absorbedOf(JSON.parse(l));
            let said = false;
            if (a && a.kind === 'human') for (const x of a.texts) { const t = netTrim(x.replace(/\s+/g, ' ')); if (t.length >= 2) { o.push(`${a.at ?? ''}\tuser\t${t}`); nn.push(norm(t)); said = true; } }
            if (said) st.u++;
            continue;
          }
          const root = JSON.parse(l) as { type?: unknown; timestamp?: unknown; message?: { content?: unknown } };
          const role = root.type;
          if (role !== 'user' && role !== 'assistant') continue;
          if (role === 'assistant') applyAssistant(st, root.message);
          const ts = typeof root.timestamp === 'string' ? root.timestamp : '';
          const c = root.message!.content;
          const parts = typeof c === 'string' ? [c] : (c as { type?: unknown; text?: unknown }[]).filter((b) => b && b.type === 'text').map((b) => b.text as string);
          let said = false;
          for (let t of parts) {
            if (!t) continue;
            t = netTrim(t.replace(/\s+/g, ' '));
            if (t.length < 2 || /^(<local-command|<system-reminder|<command-name>|Caveat:|\[Request interrupted)/i.test(t)) continue;
            o.push(`${ts}\t${role}\t${t}`); nn.push(norm(t)); said = true;
          }
          if (said && role === 'user') st.u++;
          if (role === 'assistant') for (const t of toolLines(c, written)) { o.push(`${ts}\ttool\t${t}`); nn.push(norm(t)); }
        } catch { /* ligne cassée */ }
      }
      // File.WriteAllLines / AppendAllLines : une ligne = texte + CRLF.
      const lines = (a: string[]): string => a.map((x) => x + '\r\n').join('');
      if (off === 0) { writeFileSync(txt, lines(o), 'utf8'); writeFileSync(nrm, lines(nn), 'utf8'); }
      else if (o.length) { appendFileSync(txt, lines(o), 'utf8'); appendFileSync(nrm, lines(nn), 'utf8'); }
      this.#cache.delete(nrm);   // relu par la prochaine recherche (sync), sans attendre le manifeste
      man[f.path] = { id: f.id, offset: off + last + 1, v: INDEX_FORMAT, st };
      if (++n % 100 === 0) save();
      // Ne pas monopoliser la boucle d'événements : la main est rendue tous les 20 fichiers, et dès 4 Mo lus (une
      // reprise de format relit des transcripts entiers).
      read += got;
      if (n % 20 === 0 || read > 4_000_000) { read = 0; await new Promise((r) => setImmediate(r)); }
    }
    save();
  }
}

/** String.Split(char, count) */
export function splitN(s: string, sep: string, count: number): string[] {
  const out: string[] = []; let rest = s;
  while (out.length < count - 1) { const i = rest.indexOf(sep); if (i < 0) break; out.push(rest.slice(0, i)); rest = rest.slice(i + sep.length); }
  out.push(rest);
  return out;
}
export { netTrim };
