// MODULE « environments » — les environnements de test montés pour une branche (un espace de noms, un emplacement
// numéroté, des adresses, une date d'expiration…), montrés dans la fiche de la session qui travaille sur cette branche.
// Le serveur ne sait rien de l'hébergeur : il lance une commande du poste, déclarée dans la configuration, et lit la
// liste qu'elle écrit sur sa sortie :
//   "modules": { "environments": { "command": ["node", "C:\\outils\\environnements.mjs"], "everyMinutes": 5 } }
//
// CONTRAT de la sortie (JSON ; les heures : secondes epoch, ou date ISO) — un objet, ou la liste seule :
//   { "slots": 10, "environments": [ { "name": "br-ma-branche", "branch": "feat/ma-branche", "slot": "3", "owner": "alex",
//       "createdAt": "2026-11-20T13:27:41Z", "updatedAt": 1795453394, "expiresAt": "2026-11-25T13:52:12Z",
//       "links": [ { "label": "appli", "url": "https://appli-3.example.com" } ],
//       "info":  [ { "label": "Base", "value": "clone du 20/11" } ] } ] }
// - name   : obligatoire ; branch : la branche git déployée — c'est elle qui rattache l'environnement à une session
//            (sans elle, il n'apparaît dans aucune fiche) ;
// - slot, owner, les dates, links (adresses http(s) seulement) et info (paires libres) : facultatifs, montrés tels quels.
// - slots (à côté de la liste, facultatif) : le nombre d'emplacements que l'hébergeur offre, 1 à 200. Avec lui, l'écran
//   « Environnements » de la page montre aussi les emplacements libres, la ligne de signaux dit « 9/10 », et le serveur
//   notifie (sorte `environment`) quand le dernier emplacement vient d'être pris.
//
// OCCUPATION — à chaque relevé où le nombre d'environnements change, le serveur en garde la trace (14 jours, fichier
// d'état `sessions-dashboard-environments.json`) : la page en tire le temps passé plein sur 7 jours et le pic.
//
// LIBÉRER — avec `"release": ["node", "C:\\outils\\liberer.mjs"]`, l'écran offre « Libérer » sur chaque environnement :
// le serveur lance cette commande (sans shell, 10 min au plus, détachée), l'environnement en JSON sur son entrée
// (`{ "name", "branch", "slot", "owner" }`) et dans les variables SD_ENV_NAME, SD_ENV_BRANCH, SD_ENV_SLOT, SD_ENV_OWNER —
// jamais en arguments. Code de sortie 0 : demandé ; autre : échec, sa dernière ligne de sortie est montrée. Le relevé est
// refait aussitôt après. Seul un environnement du dernier relevé peut être libéré ; rien n'est lancé sans ce réglage.
//
// DÉCLARATION D'UNE SESSION — une session peut dire quel environnement elle utilise et ce qu'elle y teste, même quand
// son worktree n'est pas sur la branche déployée : un fichier `<id de session>.json` dans le dossier `environments`
// posé à côté du fichier de configuration (`npm run use-environment -- --slot 5 --note "…"` l'écrit) :
//   { "slot": "5", "environment": "br-ma-branche", "note": "rappel par la touche 1, sur le portail" }
// `slot` ou `environment` (le nom) désigne l'environnement ; `note` est libre. Le dossier est relu toutes les 10 s.
//
// Une passe toutes les `everyMinutes` (5 par défaut), détachée : la boucle d'état n'attend rien. Une commande qui échoue
// ou dont la sortie ne se lit pas garde le dernier relevé, qui vieillit (`at`) et porte `error`.
import { execFile } from 'node:child_process';
import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { T } from './i18n.ts';

const TIMEOUT_MS = 60_000;
const MAX_ENVS = 50, MAX_LINKS = 12, MAX_INFO = 12, MAX_USES = 200, MAX_USE_BYTES = 4096;
const USES_EVERY_MS = 10_000;
const RELEASE_TIMEOUT_MS = 10 * 60_000, RELEASE_KEPT_MS = 3600_000, MAX_SLOTS = 200;
/** Trace de l'occupation : 14 jours, 2000 changements au plus. */
export const HISTORY_MS = 14 * 86400_000, WEEK_MS = 7 * 86400_000;
const MAX_HISTORY = 2000;
/** Nom du fichier de déclaration d'une session : son identifiant. */
export const USE_FILE = /^([A-Za-z0-9-]{8,64})\.json$/;
export const DEFAULT_EVERY_MIN = 5;

export interface EnvLink { label: string; url: string }
export interface EnvInfo { label: string; value: string }
/** La pull request de la branche d'un environnement, quand le relevé la dit : son état, et si le relevé les donne son
 *  numéro, son adresse et l'heure de son merge ou de sa fermeture. */
export interface EnvPr { state: 'OPEN' | 'MERGED' | 'CLOSED'; number: number | null; url: string; at: number | null }
export interface Environment {
  name: string; branch: string; slot: string; owner: string;
  createdAt: number | null; updatedAt: number | null; expiresAt: number | null;
  links: EnvLink[]; info: EnvInfo[]; pr: EnvPr | null;
}
/** Ce qu'une session déclare utiliser : un environnement (par son emplacement ou son nom) et ce qu'elle y teste. */
export interface EnvUse { session: string; slot: string; environment: string; note: string; at: number }
/** Un changement du nombre d'environnements : à `at`, `used` étaient montés sur `slots` (null : nombre inconnu). */
export interface EnvSample { at: number; used: number; slots: number | null }
/** Occupation sur une fenêtre : temps passé plein, pic, et depuis quand on le sait (début de la trace dans la fenêtre). */
export interface EnvWeek { fullMs: number; peak: number; since: number }
/** Une libération demandée depuis la page : en cours, demandée (commande sortie à 0) ou en échec. */
export interface EnvRelease { at: number; state: 'running' | 'done' | 'failed'; error: string }
/** Ce que la page reçoit (`/api/state.environments`). */
export interface EnvironmentsView {
  /** Dernier relevé réussi ; null tant qu'aucun n'est revenu. */
  at: number | null;
  /** La dernière passe a échoué : `list` date de `at`. */
  error: boolean;
  list: Environment[];
  /** Déclarations des sessions (dossier `environments` à côté de la configuration). */
  uses: EnvUse[];
  /** Nombre d'emplacements offerts, dit par le relevé ; null : il ne le dit pas. */
  slots: number | null;
  /** Une commande de libération est déclarée (`release`) : la page offre « Libérer ». */
  canRelease: boolean;
  /** Libérations demandées depuis une heure, par nom d'environnement. */
  releases: Record<string, EnvRelease>;
  /** Occupation des 7 derniers jours ; null tant qu'aucun relevé n'a été gardé. */
  week: EnvWeek | null;
}
export interface EnvironmentsModule { command: string[]; everyMinutes: number; release: string[] | null }

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : null);
const text = (v: unknown, max: number): string => (typeof v === 'string' || typeof v === 'number' ? String(v).replace(/[\r\n]+/g, ' ').trim().slice(0, max) : '');
/** Une heure du relevé → ms : nombre = secondes epoch, chaîne = date ISO ; null si elle manque ou ne se lit pas. */
function when(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? Math.round(v * 1000) : null;
  if (typeof v !== 'string' || !v.trim()) return null;
  const t = Date.parse(v); return Number.isFinite(t) && t > 0 ? t : null;
}
const HTTP_URL = /^https?:\/\/[^\s"'<>]+$/i;

/** `modules.environments` : une commande (programme puis arguments, 20 chaînes au plus, sans saut de ligne) et sa
 *  période en minutes (1 à 1440, 5 par défaut) ; null si la commande manque ou est mal décrite. */
export function parseEnvironments(v: unknown): EnvironmentsModule | null {
  const o = obj(v); const c = commandOf(o?.command);
  if (!c) return null;
  const e = o!.everyMinutes;
  // `release` mal décrite : pas de libération, sans éteindre la lecture.
  return { command: c, everyMinutes: typeof e === 'number' && Number.isFinite(e) && e >= 1 && e <= 1440 ? e : DEFAULT_EVERY_MIN, release: commandOf(o!.release) };
}
/** Une commande : programme puis arguments, 20 chaînes de 400 caractères au plus, sans saut de ligne ; sinon null. */
function commandOf(c: unknown): string[] | null {
  if (!Array.isArray(c) || !c.length || c.length > 20) return null;
  if (!c.every((a) => typeof a === 'string' && a.length > 0 && a.length <= 400 && !/[\r\n]/.test(a)) || !(c[0] as string).trim()) return null;
  return c as string[];
}

/** Pur : le nombre d'emplacements que dit la sortie de la commande (`slots`, entier de 1 à 200) ; null : pas dit. */
export function readSlots(out: string): number | null {
  let j: unknown; try { j = JSON.parse(out.charCodeAt(0) === 0xfeff ? out.slice(1) : out); } catch { return null; }
  const n = obj(j)?.slots;
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= MAX_SLOTS ? n : null;
}

/** Pur : la pull request dite par une entrée du relevé (`pr`) ; null si elle manque ou si son état n'est pas l'un des
 *  trois attendus (casse libre). */
export function readPr(v: unknown): EnvPr | null {
  const p = obj(v); const state = p ? text(p.state, 10).toUpperCase() : '';
  if (!p || (state !== 'OPEN' && state !== 'MERGED' && state !== 'CLOSED')) return null;
  const n = p.number, url = text(p.url, 300);
  return { state, number: typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : null, url: HTTP_URL.test(url) ? url : '', at: when(p.at) };
}
/** Pur : combien d'emplacements sont pris — sans nombre d'emplacements connu, le nombre d'environnements ; sinon le
 *  nombre d'emplacements DISTINCTS de 1 à `slots` que les environnements tiennent. Un environnement sans emplacement,
 *  hors de la plage ou sur un emplacement déjà compté (un qui se démonte pendant que le suivant se monte) n'en prend
 *  pas un de plus : le compte ne dépasse jamais `slots`. */
export function usedSlots(list: Environment[], slots: number | null): number {
  if (slots === null) return list.length;
  const held = new Set<number>();
  for (const e of list) { const n = /^\d+$/.test(e.slot) ? Number(e.slot) : 0; if (n >= 1 && n <= slots) held.add(n); }
  return held.size;
}

/** Pur : la trace après un relevé — un point de plus quand le nombre d'environnements ou d'emplacements a changé,
 *  les points de plus de 14 jours retirés sauf le dernier d'entre eux (il dit l'occupation au début de la fenêtre). */
export function addSample(history: EnvSample[], at: number, used: number, slots: number | null): EnvSample[] {
  const last = history[history.length - 1];
  const next = last && last.used === used && last.slots === slots ? history : [...history, { at, used, slots }];
  let from = 0; while (from + 1 < next.length && next[from + 1]!.at <= at - HISTORY_MS) from++;
  const kept = from ? next.slice(from) : next;
  return kept.length > MAX_HISTORY ? kept.slice(kept.length - MAX_HISTORY) : kept;
}
/** Pur : le relevé qui vient de prendre le dernier emplacement — plein maintenant, et le point d'avant ne l'était pas.
 *  Sans point d'avant (premier relevé gardé), rien : on ne sait pas depuis quand c'est plein. */
export function justFull(history: EnvSample[], used: number, slots: number | null): boolean {
  const last = history[history.length - 1];
  if (slots === null || used < slots || !last) return false;
  return last.slots === null || last.used < last.slots;
}
/** Pur : l'occupation sur `windowMs` jusqu'à `now` — temps passé plein (emplacements connus et tous pris), pic du
 *  nombre d'environnements, et le début de ce qu'on sait dans la fenêtre. null sans aucun point. */
export function occupancy(history: EnvSample[], now: number, windowMs = WEEK_MS): EnvWeek | null {
  if (!history.length) return null;
  const start = now - windowMs; let fullMs = 0, peak = 0, since = now;
  for (let i = 0; i < history.length; i++) {
    const s = history[i]!, a = Math.max(s.at, start), b = Math.min(i + 1 < history.length ? history[i + 1]!.at : now, now);
    if (b < a) continue;   // hors de la fenêtre ; un point daté de maintenant compte pour le pic
    // Un point d'avant le compte par emplacement a pu dépasser le nombre d'emplacements : le pic s'y arrête.
    since = Math.min(since, a); peak = Math.max(peak, s.slots !== null ? Math.min(s.used, s.slots) : s.used);
    if (s.slots !== null && s.used >= s.slots) fullMs += b - a;
  }
  return { fullMs, peak, since };
}
/** Pur : la trace relue de son fichier ; ce qui ne se lit pas est ignoré. */
export function readHistory(raw: string): EnvSample[] {
  let j: unknown; try { j = JSON.parse(raw); } catch { return []; }
  const list = obj(j)?.history; if (!Array.isArray(list)) return [];
  const out: EnvSample[] = [];
  for (const x of list.slice(-MAX_HISTORY)) {
    const s = obj(x); if (!s) continue;
    const at = s.at, used = s.used, slots = s.slots;
    if (typeof at !== 'number' || !Number.isFinite(at) || at <= 0 || typeof used !== 'number' || !Number.isInteger(used) || used < 0) continue;
    if (out.length && at < out[out.length - 1]!.at) continue;
    out.push({ at, used, slots: typeof slots === 'number' && Number.isInteger(slots) && slots >= 1 && slots <= MAX_SLOTS ? slots : null });
  }
  return out;
}
/** Pur : ce qu'on montre d'une commande de libération qui a échoué — sa dernière ligne non vide, 300 caractères. */
export function lastLine(out: string): string {
  const lines = out.split(/\r?\n/).map((l) => l.replace(/[\u0000-\u001f\u007f]/g, ' ').trim()).filter(Boolean);
  return (lines[lines.length - 1] ?? '').slice(0, 300);
}

/** Pur : la sortie de la commande → la liste ; null si ce n'est pas le contrat. Une entrée sans nom est ignorée, un
 *  nom en double aussi. */
export function readEnvironments(out: string): Environment[] | null {
  let j: unknown; try { j = JSON.parse(out.charCodeAt(0) === 0xfeff ? out.slice(1) : out); } catch { return null; }
  const list = Array.isArray(j) ? j : obj(j)?.environments;
  if (!Array.isArray(list)) return null;
  const envs: Environment[] = [], seen = new Set<string>();
  for (const x of list) {
    const e = obj(x); const name = e ? text(e.name, 80) : '';
    if (!e || !name || seen.has(name)) continue;
    seen.add(name);
    const links: EnvLink[] = [];
    for (const y of Array.isArray(e.links) ? e.links : []) {
      const l = obj(y); const url = l ? text(l.url, 300) : '';
      if (l && HTTP_URL.test(url) && links.length < MAX_LINKS) links.push({ label: text(l.label, 40), url });
    }
    const info: EnvInfo[] = [];
    for (const y of Array.isArray(e.info) ? e.info : []) {
      const i = obj(y); const label = i ? text(i.label, 40) : '', value = i ? text(i.value, 200) : '';
      if (label && value && info.length < MAX_INFO) info.push({ label, value });
    }
    envs.push({ name, branch: text(e.branch, 200), slot: text(e.slot, 20), owner: text(e.owner, 60),
      createdAt: when(e.createdAt), updatedAt: when(e.updatedAt), expiresAt: when(e.expiresAt), links, info, pr: readPr(e.pr) });
    if (envs.length >= MAX_ENVS) break;
  }
  return envs;
}

/** Pur : le fichier de déclaration d'une session ; null s'il ne désigne aucun environnement. */
export function readUse(raw: string, session: string, at: number): EnvUse | null {
  let j: unknown; try { j = JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw); } catch { return null; }
  const o = obj(j); if (!o) return null;
  const slot = text(o.slot, 20), environment = text(o.environment, 80);
  return slot || environment ? { session, slot, environment, note: text(o.note, 300), at } : null;
}

/** Les déclarations d'un dossier (un fichier par session, daté de sa dernière écriture) ; dossier absent : aucune. */
export async function readUses(dir: string): Promise<EnvUse[]> {
  let names: string[]; try { names = await readdir(dir); } catch { return []; }
  const uses: EnvUse[] = [];
  for (const n of names) {
    const m = USE_FILE.exec(n); if (!m || uses.length >= MAX_USES) continue;
    try {
      const f = join(dir, n), st = await stat(f);
      if (!st.isFile() || st.size > MAX_USE_BYTES) continue;
      const u = readUse(await readFile(f, 'utf8'), m[1]!, Math.round(st.mtimeMs)); if (u) uses.push(u);
    } catch { /* fichier parti ou illisible : ignoré */ }
  }
  return uses;
}

/** Lance la commande ; rend sa sortie, ou null si elle échoue. */
export type EnvRunner = (command: string[]) => Promise<string | null>;
const runner: EnvRunner = (command) => new Promise((ok) => {
  try {
    const p = execFile(command[0]!, command.slice(1), { windowsHide: true, timeout: TIMEOUT_MS, maxBuffer: 4 << 20, encoding: 'utf8' }, (err, stdout) => ok(err ? null : stdout));
    p.stdin?.end();
  } catch { ok(null); }
});

/** Lance la commande de libération pour un environnement ; rend son code de sortie (null : pas lancée, tuée) et sa sortie. */
export type EnvReleaser = (command: string[], env: Environment) => Promise<{ code: number | null; out: string }>;
const releaser: EnvReleaser = (command, env) => new Promise((ok) => {
  try {
    const vars = { ...process.env, SD_ENV_NAME: env.name, SD_ENV_BRANCH: env.branch, SD_ENV_SLOT: env.slot, SD_ENV_OWNER: env.owner };
    const p = execFile(command[0]!, command.slice(1), { windowsHide: true, timeout: RELEASE_TIMEOUT_MS, maxBuffer: 4 << 20, encoding: 'utf8', env: vars },
      (err, stdout, stderr) => ok({ code: err ? (typeof err.code === 'number' ? err.code : null) : 0, out: `${stdout}\n${stderr}` }));
    p.stdin?.on('error', () => { /* commande qui ne lit pas son entrée */ });
    p.stdin?.end(JSON.stringify({ name: env.name, branch: env.branch, slot: env.slot, owner: env.owner }));
  } catch (e) { ok({ code: null, out: (e as Error).message }); }
});
export interface EnvHooks {
  /** Dossier des déclarations des sessions ; null : aucune n'est lue. */
  usesDir?: string | null;
  /** Fichier d'état de la trace d'occupation ; absent : gardée en mémoire seulement. */
  historyFile?: string | null;
  /** Le dernier emplacement vient d'être pris, ou une libération a échoué : ce que le serveur notifie. */
  notify?: (title: string, text: string) => void;
  release?: EnvReleaser;
}

export class EnvironmentsProbe {
  readonly module: EnvironmentsModule;
  readonly #run: EnvRunner;
  readonly #usesDir: string | null;
  readonly #historyFile: string | null;
  readonly #notify: (title: string, text: string) => void;
  readonly #release: EnvReleaser;
  #view: EnvironmentsView;
  #history: EnvSample[] = [];
  #releases = new Map<string, EnvRelease>();
  #started = 0; #running = false; #usesAt = 0; #usesBusy = false;
  /** Écritures de la trace, l'une après l'autre : deux relevés rapprochés ne s'écrivent pas en même temps. */
  #saved: Promise<void> = Promise.resolve();

  /** `hooks` : un dossier de déclarations (forme historique), ou ce que le serveur branche (EnvHooks). */
  constructor(module: EnvironmentsModule, run: EnvRunner = runner, hooks: string | null | EnvHooks = null) {
    const h: EnvHooks = typeof hooks === 'string' || hooks === null ? { usesDir: hooks } : hooks;
    this.module = module; this.#run = run; this.#usesDir = h.usesDir ?? null; this.#historyFile = h.historyFile ?? null;
    this.#notify = h.notify ?? (() => { /* personne à prévenir */ }); this.#release = h.release ?? releaser;
    if (this.#historyFile) try { this.#history = readHistory(readFileSync(this.#historyFile, 'utf8')); } catch { /* pas encore de trace */ }
    this.#view = { at: null, error: false, list: [], uses: [], slots: null, canRelease: !!module.release, releases: {}, week: null };
  }

  view(): EnvironmentsView { return this.#view; }
  history(): EnvSample[] { return this.#history; }

  /** Le prochain appel de `maybeRun` relit, sans attendre la période (bouton « Relire », libération finie). */
  refresh(): void { this.#started = 0; }

  /** « Libérer » : lance la commande déclarée pour un environnement du dernier relevé, détachée. Rend l'erreur, ou
   *  null quand elle est partie ; la suite se lit dans `view().releases`. Ne lève jamais. */
  release(name: string, now: number): string | null {
    const cmd = this.module.release;
    if (!cmd) return T('aucune commande de libération déclarée (modules.environments.release)', 'no release command declared (modules.environments.release)');
    const env = this.#view.list.find((e) => e.name === name);
    if (!env) return T('environnement absent du dernier relevé', 'environment not in the last reading');
    if (this.#releases.get(name)?.state === 'running') return T('libération déjà en cours', 'release already running');
    this.#setRelease(name, { at: now, state: 'running', error: '' }, now);
    void this.#release(cmd, env).catch((e: unknown) => ({ code: null, out: String((e as Error)?.message ?? e) })).then((r) => {
      const end = Date.now(), ok = r.code === 0;
      const error = ok ? '' : lastLine(r.out) || (r.code === null ? T('commande non lancée, ou arrêtée après 10 min', 'command not started, or stopped after 10 min') : T(`code de sortie ${r.code}`, `exit code ${r.code}`));
      this.#setRelease(name, { at: end, state: ok ? 'done' : 'failed', error }, end);
      if (!ok) this.#notify(T(`Environnement ${name} : libération en échec`, `Environment ${name}: release failed`), error);
      this.refresh();
    });
    return null;
  }
  #setRelease(name: string, r: EnvRelease, now: number): void {
    this.#releases.set(name, r);
    for (const [k, v] of this.#releases) if (v.state !== 'running' && now - v.at > RELEASE_KEPT_MS) this.#releases.delete(k);
    this.#view = { ...this.#view, releases: Object.fromEntries(this.#releases) };
  }

  /** Appelée par la boucle d'état : une passe détachée par période, jamais deux à la fois, ne lève jamais. */
  maybeRun(now: number): void {
    if (this.#usesDir && !this.#usesBusy && now - this.#usesAt >= USES_EVERY_MS) {
      this.#usesAt = now; this.#usesBusy = true;
      void this.readUses().catch(() => { /* lecture manquée : les déclarations précédentes restent */ }).finally(() => { this.#usesBusy = false; });
    }
    if (this.#running || (this.#started && now - this.#started < this.module.everyMinutes * 60_000)) return;
    this.#started = now; this.#running = true;
    void this.pass(now).catch(() => { /* une passe manquée garde le relevé précédent */ }).finally(() => { this.#running = false; });
  }

  async readUses(): Promise<void> {
    if (!this.#usesDir) return;
    const uses = await readUses(this.#usesDir);
    this.#view = { ...this.#view, uses };
  }

  async pass(now: number): Promise<void> {
    const out = await this.#run(this.module.command);
    const list = out === null ? null : readEnvironments(out);
    if (!list) { this.#view = { ...this.#view, error: true }; return; }
    const slots = readSlots(out!), used = usedSlots(list, slots), full = justFull(this.#history, used, slots);
    const history = addSample(this.#history, now, used, slots);
    if (history !== this.#history) {
      this.#history = history;
      const file = this.#historyFile;
      if (file) this.#saved = this.#saved.then(() => writeFile(file, JSON.stringify({ history }), 'utf8')).catch(() => { /* trace non écrite : elle reste en mémoire */ });
    }
    this.#view = { ...this.#view, at: now, error: false, list, slots, week: occupancy(history, now) };
    if (full) this.#notify(T(`Environnements de test : les ${slots} emplacements sont pris`, `Test environments: all ${slots} slots are taken`), T('Aucun autre environnement ne peut être monté tant qu’un emplacement n’est pas libéré.', 'No other environment can be set up until a slot is released.'));
  }
}
