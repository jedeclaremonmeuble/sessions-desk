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
// Une passe toutes les `everyMinutes` (5 par défaut), détachée : la boucle d'état n'attend rien. Une commande qui échoue
// ou dont la sortie ne se lit pas garde le dernier relevé, qui vieillit (`at`) et porte `error`.
import { execFile } from 'node:child_process';

const TIMEOUT_MS = 60_000;
const MAX_ENVS = 50, MAX_LINKS = 12, MAX_INFO = 12;
export const DEFAULT_EVERY_MIN = 5;

export interface EnvLink { label: string; url: string }
export interface EnvInfo { label: string; value: string }
export interface Environment {
  name: string; branch: string; slot: string; owner: string;
  createdAt: number | null; updatedAt: number | null; expiresAt: number | null;
  links: EnvLink[]; info: EnvInfo[];
}
/** Ce que la page reçoit (`/api/state.environments`). */
export interface EnvironmentsView {
  /** Dernier relevé réussi ; null tant qu'aucun n'est revenu. */
  at: number | null;
  /** La dernière passe a échoué : `list` date de `at`. */
  error: boolean;
  list: Environment[];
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
  #view: EnvironmentsView = { at: null, error: false, list: [] };
  #started = 0; #running = false;

  constructor(module: EnvironmentsModule, run: EnvRunner = runner) { this.module = module; this.#run = run; }

  view(): EnvironmentsView { return this.#view; }

  /** Appelée par la boucle d'état : une passe détachée par période, jamais deux à la fois, ne lève jamais. */
  maybeRun(now: number): void {
    if (this.#running || (this.#started && now - this.#started < this.module.everyMinutes * 60_000)) return;
    this.#started = now; this.#running = true;
    void this.pass(now).catch(() => { /* une passe manquée garde le relevé précédent */ }).finally(() => { this.#running = false; });
  }

  async pass(now: number): Promise<void> {
    const out = await this.#run(this.module.command);
    const list = out === null ? null : readEnvironments(out);
    this.#view = list ? { at: now, error: false, list } : { ...this.#view, error: true };
  }
}
