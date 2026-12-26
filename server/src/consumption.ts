// CONSOMMATION PAR COMPTE : quelles sessions ont pesé, sur la semaine de chaque compte Claude.
//
// Source : les transcripts de CE poste. Chaque réponse du modèle y porte son `usage` (tokens d'entrée, de cache écrit
// et lu, de sortie) et son modèle ; une ligne `credential_org` dit sous quelle organisation la session tourne (écrite au
// démarrage et à chaque changement de compte). Le serveur additionne par organisation, par heure et par modèle, puis
// rattache l'organisation au compte qu'il a déjà vu connecté (state.ts, `accountsSeen`).
//
// Ce que ce n'est PAS : le quota. Le décompte du quota d'un abonnement n'est pas public ; le « poids » calculé ici suit
// les rapports de prix de l'API (cache lu 0,1 · entrée 1 · cache écrit 1,25 ou 2 · sortie 5, fois le coût relatif du
// modèle, `ui.models`). Il classe les sessions entre elles et ne dit rien de ce que le compte a consommé ailleurs (un
// autre poste, claude.ai).
//
// Rien n'est lu tant que personne ne demande la vue (/api/consumption) ; la lecture est alors incrémentale, par
// morceaux, sans jamais retenir la file des actions : la route rend ce qui est déjà lu, avec l'avancement.
//
// La même lecture replie les HOOKS du poste (session-hooks.ts) : leurs lignes sont dans les mêmes transcripts, et les
// relire à part doublerait le travail. La réponse les rend sur les 7 derniers jours (`hooks`), tous comptes confondus.
import { open, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { ModelCost } from './modules.ts';
import { isRequestCopy } from './util.ts';
import { HOOK_NEEDLE, applyHookHour, machineHooksView, newHookHours, pruneHookHours, type HookHours, type MachineHooks } from './session-hooks.ts';

export const HOUR = 3600e3;
export const WEEK = 7 * 24 * HOUR;
/** Tokens d'une réponse : [entrée, cache écrit pour 5 min, cache écrit pour 1 h, cache lu, sortie]. */
export type Use = [number, number, number, number, number];
/** Poids relatif de chaque sorte de token, d'après les prix de l'API (entrée = 1). */
export const RATE: Readonly<Use> = Object.freeze([1, 1.25, 2, 0.1, 5]) as Readonly<Use>;

/** État replié d'un transcript. `cells` : « organisation|heure|modèle » → tokens ; `org` : organisation en cours ('' :
 *  aucune ligne `credential_org` encore lue) ; `recent` : les dernières réponses comptées, pour ne pas recompter une
 *  réponse que Claude Code écrit en plusieurs lignes (une par bloc, même identifiant, même `usage`). */
export interface UseFold { org: string; cells: Map<string, Use>; recent: { id: string; key: string; u: Use }[] }
export const newUseFold = (): UseFold => ({ org: '', cells: new Map(), recent: [] });

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

/**
 * Applique une ligne de transcript (texte JSON) à `f`. `mine(id)` : cette réponse est-elle à compter dans CE fichier ?
 * Une session reprise ou dupliquée recopie l'historique dans un autre fichier : la même réponse n'est comptée qu'une
 * fois, dans le premier fichier qui la porte. Les lignes d'un sous-agent comptent comme les autres. PURE (modifie `f`).
 */
export function applyUseLine(f: UseFold, line: string, mine: (id: string) => boolean = () => true): void {
  if (isRequestCopy(line)) return;   // copie d'une requête : gros, et sans réponse à compter
  let o: Record<string, unknown>;
  try { o = JSON.parse(line) as Record<string, unknown>; } catch { return; }
  if (!o || typeof o !== 'object') return;
  if (o.type === 'attachment') {
    const a = o.attachment as Record<string, unknown> | undefined;
    if (a && typeof a === 'object' && a.type === 'credential_org' && typeof a.organizationUuid === 'string' && a.organizationUuid) f.org = a.organizationUuid.replace(/\|/g, '');
    return;
  }
  if (o.type !== 'assistant') return;
  const m = o.message as Record<string, unknown> | undefined;
  const us = m && typeof m === 'object' ? m.usage as Record<string, unknown> | undefined : undefined;
  if (!m || !us || typeof us !== 'object' || typeof m.id !== 'string' || !m.id) return;
  const model = typeof m.model === 'string' ? m.model.slice(0, 80).replace(/\|/g, '') : '';
  if (!model || model.startsWith('<')) return;                                   // « <synthetic> » : aucun appel au modèle
  const t = typeof o.timestamp === 'string' ? Date.parse(o.timestamp) : NaN;
  if (!Number.isFinite(t)) return;
  const cc = us.cache_creation as Record<string, unknown> | undefined;
  const w1 = cc && typeof cc === 'object' ? num(cc.ephemeral_1h_input_tokens) : 0;
  const u: Use = [num(us.input_tokens), Math.max(0, num(us.cache_creation_input_tokens) - w1), w1, num(us.cache_read_input_tokens), num(us.output_tokens)];
  const prev = f.recent.find((r) => r.id === m.id);
  if (prev) {                                                                    // même réponse, ligne suivante : le plus grand des deux relevés
    const cell = f.cells.get(prev.key);
    if (cell) for (let i = 0; i < 5; i++) { const d = Math.max(u[i]!, prev.u[i]!) - prev.u[i]!; cell[i]! += d; prev.u[i]! += d; }
    return;
  }
  if (!mine(m.id)) return;
  const key = f.org + '|' + Math.floor(t / HOUR) + '|' + model;
  const cell = f.cells.get(key);
  if (cell) for (let i = 0; i < 5; i++) cell[i]! += u[i]!; else f.cells.set(key, [...u] as Use);
  f.recent.push({ id: m.id, key, u });
  if (f.recent.length > 24) f.recent.shift();
}

/** Coût relatif d'un modèle (`ui.models` : première entrée dont `match` est dans le nom) ; inconnu : 1. PURE. */
export const modelRate = (models: readonly ModelCost[], model: string): number => {
  const m = model.toLowerCase();
  return models.find((e) => m.includes(e.match))?.cost ?? 1;
};

export interface UseWindow { from: number; to: number }
/**
 * La semaine d'un compte : les 7 jours qui finissent à sa remise (`resetsAt`, relevé du quota). Remise passée depuis
 * le relevé : la semaine d'après. Aucun relevé : les 7 derniers jours. PURE.
 */
export function weekWindow(resetsAt: number | null, now: number): UseWindow {
  if (!resetsAt || !Number.isFinite(resetsAt) || resetsAt - WEEK > now) return { from: now - WEEK, to: now };
  const to = resetsAt > now ? resetsAt : resetsAt + Math.ceil((now - resetsAt + 1) / WEEK) * WEEK;
  return { from: to - WEEK, to };
}

export interface UseSession { sid: string; weight: number; share: number; out: number; models: string[] }
export interface UseAccount {
  /** Organisation ; '' : transcript sans ligne `credential_org` (compte non identifié). */
  org: string; from: number; to: number; weight: number; out: number;
  /** Nombre de sessions qui ont consommé dans la fenêtre ; `sessions` n'en garde que les plus lourdes. */
  count: number; sessions: UseSession[];
}
/**
 * Ce que chaque organisation a consommé dans SA semaine (`windowOf`, à l'heure près : les relevés sont par heure), et
 * les `top` sessions qui pèsent le plus. `files` : l'état replié de chaque transcript ; `fallback` : l'organisation à
 * prendre pour ses lignes qui n'en portent pas (le transcript d'un sous-agent n'a pas de ligne `credential_org` : celle
 * de sa session). `share` : part de la session dans le poids de l'organisation (0 à 1). Triés du plus lourd au plus
 * léger. PURE.
 */
export function consumptionView(files: Iterable<{ sid: string; cells: ReadonlyMap<string, Readonly<Use>>; fallback?: string }>, windowOf: (org: string) => UseWindow,
  rate: (model: string) => number, top = 12): UseAccount[] {
  const orgs = new Map<string, { win: UseWindow; sessions: Map<string, { weight: number; out: number; models: Map<string, number> }> }>();
  for (const f of files) {
    for (const [key, u] of f.cells) {
      const a = key.indexOf('|'), b = key.indexOf('|', a + 1);
      const org = key.slice(0, a) || f.fallback || '', hour = Number(key.slice(a + 1, b)), model = key.slice(b + 1);
      let o = orgs.get(org);
      if (!o) { o = { win: windowOf(org), sessions: new Map() }; orgs.set(org, o); }
      if (hour < Math.floor(o.win.from / HOUR) || hour * HOUR >= o.win.to) continue;
      let w = 0; for (let i = 0; i < 5; i++) w += u[i]! * RATE[i]!;
      w *= rate(model);
      let s = o.sessions.get(f.sid);
      if (!s) { s = { weight: 0, out: 0, models: new Map() }; o.sessions.set(f.sid, s); }
      s.weight += w; s.out += u[4]!; s.models.set(model, (s.models.get(model) ?? 0) + w);
    }
  }
  const out: UseAccount[] = [];
  for (const [org, o] of orgs) {
    const all = [...o.sessions].filter(([, s]) => s.weight > 0).sort((x, y) => y[1].weight - x[1].weight);
    if (!all.length) continue;
    const weight = all.reduce((n, [, s]) => n + s.weight, 0);
    out.push({ org, from: o.win.from, to: o.win.to, weight: Math.round(weight), out: all.reduce((n, [, s]) => n + s.out, 0), count: all.length,
      sessions: all.slice(0, top).map(([sid, s]) => ({ sid, weight: Math.round(s.weight), share: s.weight / weight, out: s.out,
        models: [...s.models].sort((x, y) => y[1] - x[1]).slice(0, 3).map(([m]) => m) })) });
  }
  return out.sort((x, y) => y.weight - x.weight);
}

/** Comptes déjà vus connectés sur ce poste, par organisation : de quoi nommer une organisation lue dans un transcript.
 *  Deux comptes d'une même organisation : le dernier vu l'emporte. */
export type AccountsSeen = Record<string, { uuid: string; email: string }>;
/** `seen` complété du compte connecté ; le MÊME objet quand il n'apprend rien (rien à réécrire). PURE. */
export function rememberAccount(seen: AccountsSeen, a: { uuid: string; email: string; org: string } | null): AccountsSeen {
  if (!a || !a.org || !a.uuid) return seen;
  const p = seen[a.org];
  return p && p.uuid === a.uuid && p.email === a.email ? seen : { ...seen, [a.org]: { uuid: a.uuid, email: a.email } };
}
/** Relu du disque : seules les entrées bien formées sont gardées. PURE. */
export function readAccountsSeen(v: unknown): AccountsSeen {
  const out: AccountsSeen = {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  for (const [org, e] of Object.entries(v as Record<string, unknown>)) {
    const o = e && typeof e === 'object' ? e as Record<string, unknown> : null;
    if (org && o && typeof o.uuid === 'string' && o.uuid && typeof o.email === 'string') out[org] = { uuid: o.uuid, email: o.email };
  }
  return out;
}

const CHUNK = 4 * 1024 * 1024, MAX_LINE = 64 * 1024 * 1024;
const N_USE = Buffer.from('"usage":{'), N_ORG = Buffer.from('"credential_org"');
const SID = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i;
interface FileState { sid: string; sub: boolean; size: number; off: number; fold: UseFold; hooks: HookHours }

/** Lecture incrémentale des transcripts récents d'un dossier `projects`. Tout est gardé en mémoire : relu depuis le
 *  début après un redémarrage, à la première demande. */
export class Consumption {
  readonly #dir: () => string;
  readonly #files = new Map<string, FileState>();
  /** Fichier qui compte chaque réponse (identifiant → chemin) : une réponse recopiée ailleurs n'est pas recomptée. */
  readonly #owner = new Map<string, string>();
  #running: Promise<void> | null = null;
  #done = 0; #total = 0; #at = 0;
  /** Délai entre deux lectures demandées par `kick`. */
  readonly everyMs: number;
  constructor(dir: () => string, everyMs = 30_000) { this.#dir = dir; this.everyMs = everyMs; }

  /** Où en est la lecture ; `at` : fin de la dernière lecture complète (0 : aucune). */
  get progress(): { scanning: boolean; done: number; total: number; at: number } { return { scanning: !!this.#running, done: this.#done, total: this.#total, at: this.#at }; }

  /** Lance une lecture en arrière-plan si aucune ne tourne et que la dernière a plus de `everyMs`. Ne rend rien à attendre. */
  kick(now: number): void {
    if (this.#running || (this.#at && now - this.#at < this.everyMs)) return;
    this.#running = this.scan(now).catch(() => { /* dossier illisible : la suite à la demande suivante */ }).finally(() => { this.#running = null; });
  }

  #drop(path: string): void {
    this.#files.delete(path);
    for (const [id, p] of this.#owner) if (p === path) this.#owner.delete(id);
  }

  /** Une lecture complète : les transcripts modifiés depuis une semaine, chacun à partir de ce qui en était déjà lu. */
  async scan(now: number): Promise<void> {
    const since = now - WEEK - HOUR, dir = this.#dir();
    const seen = new Set<string>(); const todo: { path: string; sid: string; sub: boolean; size: number }[] = [];
    const consider = async (path: string, sid: string, sub: boolean): Promise<boolean> => {
      let st; try { st = await stat(path); } catch { return false; }
      if (st.mtimeMs < since) return false;
      seen.add(path);
      if (this.#files.get(path)?.size !== st.size) todo.push({ path, sid, sub, size: st.size });
      return true;
    };
    let projects: string[] = [];
    try { projects = await readdir(dir); } catch { /* aucun transcript */ }
    for (const p of projects) {
      let names: string[] = [];
      try { names = await readdir(join(dir, p)); } catch { continue; }
      for (const n of names) {
        if (!n.endsWith('.jsonl')) continue;
        const sid = n.slice(0, -6);
        if (!await consider(join(dir, p, n), sid, false) || !SID.test(sid)) continue;
        // Sous-agents d'une session récente : leurs transcripts sont rangés sous <session>/subagents.
        let subs: string[] = [];
        try { subs = await readdir(join(dir, p, sid, 'subagents')); } catch { /* aucun */ }
        for (const s of subs) if (s.endsWith('.jsonl')) await consider(join(dir, p, sid, 'subagents', s), sid, true);
        // Agents des workflows de la session : un dossier par exécution (`subagents/workflows/wf_<id>/agent-<id>.jsonl`).
        // Le journal de l'exécution, à côté, n'est pas un transcript.
        if (!subs.includes('workflows')) continue;
        let runs: string[] = [];
        try { runs = await readdir(join(dir, p, sid, 'subagents', 'workflows')); } catch { /* aucun */ }
        for (const run of runs) {
          if (!/^wf_[A-Za-z0-9-]{4,60}$/.test(run)) continue;
          let agents: string[] = [];
          try { agents = await readdir(join(dir, p, sid, 'subagents', 'workflows', run)); } catch { continue; }
          for (const a of agents) if (/^agent-[A-Za-z0-9]+\.jsonl$/.test(a)) await consider(join(dir, p, sid, 'subagents', 'workflows', run, a), sid, true);
        }
      }
    }
    for (const path of [...this.#files.keys()]) if (!seen.has(path)) this.#drop(path);
    this.#done = 0; this.#total = todo.length;
    for (const t of todo) { await this.#read(t.path, t.sid, t.sub); this.#done++; }
    const floor = Math.floor(since / HOUR);                                       // les heures sorties de toute fenêtre
    for (const f of this.#files.values()) for (const k of f.fold.cells.keys()) { const a = k.indexOf('|'); if (Number(k.slice(a + 1, k.indexOf('|', a + 1))) < floor) f.fold.cells.delete(k); }
    for (const f of this.#files.values()) pruneHookHours(f.hooks, floor);
    this.#at = Date.now();
  }

  async #read(path: string, sid: string, sub: boolean): Promise<void> {
    let fh; try { fh = await open(path, 'r'); } catch { return; }
    try {
      const size = (await fh.stat()).size;
      let st = this.#files.get(path);
      if (!st || size < st.off) { if (st) this.#drop(path); st = { sid, sub, size: -1, off: 0, fold: newUseFold(), hooks: newHookHours() }; this.#files.set(path, st); }   // réécrit plus court : du début
      const own = (id: string): boolean => { const o = this.#owner.get(id); if (o === undefined) { this.#owner.set(id, path); return true; } return o === path; };
      let len = CHUNK;
      while (st.off < size) {
        const want = Math.min(len, size - st.off), buf = Buffer.allocUnsafe(want);
        const { bytesRead } = await fh.read(buf, 0, want, st.off);
        if (bytesRead <= 0) break;
        const end = buf.lastIndexOf(10, bytesRead - 1);
        if (end < 0) {                                                            // pas de fin de ligne dans ce morceau
          if (bytesRead < want || st.off + bytesRead >= size || len >= MAX_LINE) break;   // dernière ligne en cours d'écriture
          len *= 2; continue;
        }
        foldChunk(st.fold, buf, end, own, st.hooks);
        st.off += end + 1; len = CHUNK;
      }
      st.size = size;
    } catch { /* lecture interrompue : la suite à la prochaine lecture */ } finally { await fh.close().catch(() => { /* déjà fermé */ }); }
  }

  /** L'état replié de chaque transcript lu, pour `consumptionView`. Un sous-agent prend l'organisation de sa session. */
  files(): { sid: string; cells: ReadonlyMap<string, Readonly<Use>>; fallback: string }[] {
    const orgOf = new Map<string, string>();
    for (const f of this.#files.values()) if (!f.sub && f.fold.org) orgOf.set(f.sid, f.fold.org);
    return [...this.#files.values()].map((f) => ({ sid: f.sid, cells: f.fold.cells, fallback: f.sub ? orgOf.get(f.sid) ?? '' : '' }));
  }
  /** Les hooks repliés de chaque transcript lu, pour `machineHooksView`. */
  hookFiles(): { sid: string; hooks: HookHours }[] { return [...this.#files.values()].map((f) => ({ sid: f.sid, hooks: f.hooks })); }
}

/** Applique à `f` les lignes utiles de `buf[0..end]` (`end` : une fin de ligne). Seules les lignes qui portent un
 *  `usage`, un `credential_org` ou, quand `hooks` est donné, un hook sont décodées : les autres ne sont que survolées,
 *  en octets. */
export function foldChunk(f: UseFold, buf: Buffer, end: number, mine?: (id: string) => boolean, hooks?: HookHours): void {
  let a = buf.indexOf(N_USE), b = buf.indexOf(N_ORG), c = hooks ? buf.indexOf(HOOK_NEEDLE) : -1;
  for (;;) {
    let h = -1;
    for (const x of [a, b, c]) if (x >= 0 && x < end && (h < 0 || x < h)) h = x;
    if (h < 0) return;
    const s = buf.lastIndexOf(10, h) + 1, e = buf.indexOf(10, h);
    if (h === c && hooks) applyHookHour(buf.toString('utf8', s, e), hooks);
    else applyUseLine(f, buf.toString('utf8', s, e), mine);
    const next = e + 1;
    if (a >= 0 && a < next) a = buf.indexOf(N_USE, next);
    if (b >= 0 && b < next) b = buf.indexOf(N_ORG, next);
    if (c >= 0 && c < next) c = buf.indexOf(HOOK_NEEDLE, next);
  }
}

export interface ConsumptionReport {
  now: number; scanning: boolean; done: number; total: number; at: number;
  accounts: (UseAccount & { email: string | null; sessions: (UseSession & { title: string | null; cwd: string | null })[] })[];
  /** Hooks du poste sur les 7 derniers jours, tous comptes confondus ; null quand aucun n'a tourné. */
  hooks: (Omit<MachineHooks, 'errors'> & { errors: (MachineHooks['errors'][number] & { title: string | null })[] }) | null;
}
/**
 * La réponse de /api/consumption : ce qui est déjà lu, et une lecture relancée en arrière-plan si la dernière date.
 * `seen` : comptes déjà vus connectés, par organisation ; `resetOf` : remise hebdomadaire d'un compte (relevé du quota),
 * null sans relevé ; `meta` : titre et dossier d'une session.
 */
export function consumptionReport(c: Consumption, now: number, o: { seen: AccountsSeen; resetOf: (uuid: string) => number | null; models: readonly ModelCost[];
  meta: (sid: string) => { title: string | null; cwd: string | null } }): ConsumptionReport {
  c.kick(now);
  const win = (org: string): UseWindow => weekWindow(o.seen[org] ? o.resetOf(o.seen[org]!.uuid) : null, now);
  const accounts = consumptionView(c.files(), win, (m) => modelRate(o.models, m)).map((a) => ({ ...a, email: o.seen[a.org]?.email || null,
    sessions: a.sessions.map((s) => { let m = { title: null as string | null, cwd: null as string | null }; try { m = o.meta(s.sid); } catch { /* sans titre */ } return { ...s, title: m.title, cwd: m.cwd }; }) }));
  const mh = machineHooksView(c.hookFiles(), now);
  const hooks = mh ? { ...mh, errors: mh.errors.map((e) => { let title: string | null = null; try { title = o.meta(e.sid).title; } catch { /* sans titre */ } return { ...e, title }; }) } : null;
  return { now, ...c.progress, accounts, hooks };
}
