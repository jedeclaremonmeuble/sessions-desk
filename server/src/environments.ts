// MODULE « environments » — les environnements de test montés pour une branche (un espace de noms, un emplacement
// numéroté, des adresses, une date d'expiration…), montrés dans la fiche de la session qui travaille sur cette branche.
// Le serveur ne sait rien de l'hébergeur : il lance une commande du poste, déclarée dans la configuration, et lit la
// liste qu'elle écrit sur sa sortie :
//   "modules": { "environments": { "command": ["node", "C:\\outils\\environnements.mjs"], "everyMinutes": 5 } }
//
// CONTRAT de la sortie (JSON ; les heures : secondes epoch, ou date ISO) — un objet, ou la liste seule :
//   { "environments": [ { "name": "br-ma-branche", "branch": "feat/ma-branche", "slot": "3", "owner": "alex",
//       "createdAt": "2026-11-20T13:27:41Z", "updatedAt": 1795453394, "expiresAt": "2026-11-25T13:52:12Z",
//       "links": [ { "label": "appli", "url": "https://appli-3.example.com" } ],
//       "info":  [ { "label": "Base", "value": "clone du 20/11" } ] } ] }
// - name   : obligatoire ; branch : la branche git déployée — c'est elle qui rattache l'environnement à une session
//            (sans elle, il n'apparaît dans aucune fiche) ;
// - slot, owner, les dates, links (adresses http(s) seulement) et info (paires libres) : facultatifs, montrés tels quels.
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
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

const TIMEOUT_MS = 60_000;
const MAX_ENVS = 50, MAX_LINKS = 12, MAX_INFO = 12, MAX_USES = 200, MAX_USE_BYTES = 4096;
const USES_EVERY_MS = 10_000;
/** Nom du fichier de déclaration d'une session : son identifiant. */
export const USE_FILE = /^([A-Za-z0-9-]{8,64})\.json$/;
export const DEFAULT_EVERY_MIN = 5;

export interface EnvLink { label: string; url: string }
export interface EnvInfo { label: string; value: string }
export interface Environment {
  name: string; branch: string; slot: string; owner: string;
  createdAt: number | null; updatedAt: number | null; expiresAt: number | null;
  links: EnvLink[]; info: EnvInfo[];
}
/** Ce qu'une session déclare utiliser : un environnement (par son emplacement ou son nom) et ce qu'elle y teste. */
export interface EnvUse { session: string; slot: string; environment: string; note: string; at: number }
/** Ce que la page reçoit (`/api/state.environments`). */
export interface EnvironmentsView {
  /** Dernier relevé réussi ; null tant qu'aucun n'est revenu. */
  at: number | null;
  /** La dernière passe a échoué : `list` date de `at`. */
  error: boolean;
  list: Environment[];
  /** Déclarations des sessions (dossier `environments` à côté de la configuration). */
  uses: EnvUse[];
}
export interface EnvironmentsModule { command: string[]; everyMinutes: number }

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
  const o = obj(v); const c = o?.command;
  if (!Array.isArray(c) || !c.length || c.length > 20) return null;
  if (!c.every((a) => typeof a === 'string' && a.length > 0 && a.length <= 400 && !/[\r\n]/.test(a)) || !(c[0] as string).trim()) return null;
  const e = o!.everyMinutes;
  return { command: c as string[], everyMinutes: typeof e === 'number' && Number.isFinite(e) && e >= 1 && e <= 1440 ? e : DEFAULT_EVERY_MIN };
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
      createdAt: when(e.createdAt), updatedAt: when(e.updatedAt), expiresAt: when(e.expiresAt), links, info });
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

export class EnvironmentsProbe {
  readonly module: EnvironmentsModule;
  readonly #run: EnvRunner;
  readonly #usesDir: string | null;
  #view: EnvironmentsView = { at: null, error: false, list: [], uses: [] };
  #started = 0; #running = false; #usesAt = 0; #usesBusy = false;

  /** `usesDir` : dossier des déclarations des sessions ; null : aucune n'est lue. */
  constructor(module: EnvironmentsModule, run: EnvRunner = runner, usesDir: string | null = null) { this.module = module; this.#run = run; this.#usesDir = usesDir; }

  view(): EnvironmentsView { return this.#view; }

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
    this.#view = list ? { ...this.#view, at: now, error: false, list } : { ...this.#view, error: true };
  }
}
