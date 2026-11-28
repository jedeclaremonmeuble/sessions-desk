// MODULE « connections » — les outils en ligne de commande du poste sont-ils connectés ? Une session qui appelle un
// nuage, un hébergeur de code ou un registre par sa ligne de commande échoue quand la connexion a expiré : la page le
// dit avant, une case par outil dans la ligne de signaux (signalsView).
// Le serveur ne connaît aucun outil : chaque entrée de la configuration donne la commande qui répond à la question.
//   "modules": { "connections": [
//     { "id": "nuage", "label": "Nuage", "icon": "☁", "check": ["nuage", "account", "show"], "login": "nuage login", "everyMinutes": 10 } ] }
//
// CONTRAT de `check` — lancée SANS shell, 30 s au plus, rien sur son entrée :
// - code de sortie 0 : connecté ; la première ligne non vide de sa sortie est montrée (le compte, par exemple) ;
// - autre code : à reconnecter ; la dernière ligne non vide de sa sortie d'erreur est montrée ;
// - programme introuvable ou que le système refuse de lancer : dit comme tel (ce n'est pas une connexion perdue).
//   Sous Windows, un outil qui est un script (`.cmd`, `.ps1`) se déclare avec son interpréteur : ["cmd", "/c", "nuage", …] ;
// - délai dépassé : l'état précédent reste, marqué `error`.
// `login` n'est jamais lancée d'office : un clic sur la case ouvre un onglet de terminal dessus, sur ce poste
// seulement (`/api/connections/login`, Actions.openCommand) ; ailleurs, la page la copie.
//
// Une vérification par `everyMinutes` (10 par défaut) tant que l'outil est connecté, une par minute sinon : la case
// repasse au vert peu après la reconnexion. Les vérifications dues passent l'une après l'autre, dans une passe
// détachée : la boucle d'état n'attend rien. Le réglage se relit à chaud (la liste est donnée à chaque appel).
//
// SONDE INTÉGRÉE « chrome » — `{ "id": "chrome", "label": "Chrome", "icon": "🌐", "probe": "chrome" }`, à la place de
// `check` : un Chrome de CE poste fait-il tourner l'extension par laquelle les sessions pilotent le navigateur ? Aucune
// commande ne le dit ; l'hôte de messagerie native que Chrome lance tient un tube nommé
// `claude-mcp-browser-bridge-<utilisateur>` (Windows), dont on lit la PRÉSENCE sans jamais s'y connecter. Vert : il
// existe. Orange « fermé » : il n'existe pas — un état normal (Chrome se ferme tous les soirs), donc jamais de
// notification. Ailleurs que sous Windows : « non pris en charge ». La case ne dit PAS que l'extension est connectée au
// compte : seule une session le sait. Le nom du navigateur auquel Claude Code du poste s'est apparié (`.claude.json`)
// est montré au survol. Vérifiée une fois par minute (`everyMinutes` : 1 par défaut pour cette sonde).
import { execFile } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { userInfo } from 'node:os';

const TIMEOUT_MS = 30_000, RETRY_MS = 60_000;
export const MAX_CONNECTIONS = 12, DEFAULT_EVERY_MIN = 10;

/** `probe` : sonde intégrée à la place de `check` (alors vide). */
export interface ConnectionDef { id: string; label: string; icon: string; check: string[]; login: string; everyMinutes: number; probe?: 'chrome' }
/** `off` et `unsupported` : sonde « chrome » seulement (extension pas lancée sur ce poste ; système non pris en charge). */
export type ConnState = 'ok' | 'down' | 'missing' | 'off' | 'unsupported';
/** Ce que la page reçoit pour un outil (`/api/state.connections.list`). */
export interface ConnectionView {
  id: string; label: string; icon: string; login: string;
  /** Sonde intégrée ; absent : un outil en ligne de commande. */
  kind?: 'chrome';
  /** null : pas encore vérifié. */
  state: ConnState | null;
  /** Ce que la commande a dit : le compte quand elle réussit, la raison quand elle échoue. */
  detail: string;
  /** Dernière vérification aboutie ; `since` : depuis quand l'état est celui-là. */
  at: number | null; since: number | null;
  /** La dernière vérification n'a pas abouti (délai dépassé) : ce qui précède date de `at`. */
  error: boolean;
}
export interface ConnectionsView { list: ConnectionView[] }

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : null);
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[\r\n]+/g, ' ').trim().slice(0, max) : '');
const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const okCommand = (c: unknown): c is string[] => Array.isArray(c) && c.length > 0 && c.length <= 20
  && c.every((a) => typeof a === 'string' && a.length > 0 && a.length <= 400 && !/[\r\n]/.test(a)) && (c[0] as string).trim() !== '';

/** `modules.connections` : une liste d'entrées (12 au plus). Une entrée sans identifiant simple ou sans commande
 *  valable est ignorée, un identifiant en double aussi, sans éteindre les autres. */
export function parseConnections(v: unknown): ConnectionDef[] {
  if (!Array.isArray(v)) return [];
  const out: ConnectionDef[] = [], seen = new Set<string>();
  for (const x of v) {
    const o = obj(x); const id = typeof o?.id === 'string' ? o.id : '';
    if (!o || !ID.test(id) || seen.has(id)) continue;
    // Sonde intégrée : `probe` à la place de `check`, jamais les deux ; une sonde inconnue est ignorée.
    const probe = 'probe' in o, check = o.check;
    if (probe ? o.probe !== 'chrome' || 'check' in o : !okCommand(check)) continue;
    seen.add(id);
    const e = o.everyMinutes, every = typeof e === 'number' && Number.isFinite(e) && e >= 1 && e <= 1440 ? e : null;
    if (probe) out.push({ id, label: text(o.label, 40) || id, icon: text(o.icon, 8), check: [], login: '', everyMinutes: every ?? 1, probe: 'chrome' });
    else out.push({ id, label: text(o.label, 40) || id, icon: text(o.icon, 8), check: check as string[], login: text(o.login, 200), everyMinutes: every ?? DEFAULT_EVERY_MIN });
    if (out.length >= MAX_CONNECTIONS) break;
  }
  return out;
}

/** Ce qu'une vérification a donné. `code` : le code de sortie ; null si le programme n'a pas pu être lancé ou n'a pas
 *  fini (`missing` : introuvable ; `timeout` : délai dépassé). */
export interface CheckResult { code: number | null; missing: boolean; timeout: boolean; stdout: string; stderr: string }
export type CheckRunner = (command: string[]) => Promise<CheckResult>;
const runner: CheckRunner = (command) => new Promise((ok) => {
  const none = { code: null, missing: false, timeout: false, stdout: '', stderr: '' };
  try {
    const p = execFile(command[0]!, command.slice(1), { windowsHide: true, timeout: TIMEOUT_MS, maxBuffer: 1 << 20, encoding: 'utf8' }, (err, stdout, stderr) => {
      const out = { stdout: String(stdout ?? ''), stderr: String(stderr ?? '') };
      if (!err) return ok({ ...none, ...out, code: 0 });
      const e = err as NodeJS.ErrnoException & { killed?: boolean; code?: unknown };
      if (typeof e.code === 'number') return ok({ ...none, ...out, code: e.code });
      // Tué au délai ou sortie trop longue : pas de réponse. Autre code texte (ENOENT, EINVAL, EACCES) : pas lancé.
      if (e.killed || e.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' || typeof e.code !== 'string') return ok({ ...none, ...out, timeout: true });
      ok({ ...none, missing: true, stderr: e.code });
    });
    p.stdin?.on('error', () => { /* commande qui ne lit pas son entrée */ });
    p.stdin?.end();
  } catch (e) { ok({ ...none, missing: true, stderr: String((e as NodeJS.ErrnoException).code ?? '') }); }   // refusé avant le lancement (un script sans son interpréteur)
});

/** Une adresse dans un message d'erreur peut porter un identifiant : on ne garde que l'hôte et le chemin. */
export const scrub = (s: string): string => s.replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@]*@/gi, '$1').replace(/(https?:\/\/[^\s?#]+)[?#]\S*/gi, '$1');
const lines = (s: string): string[] => s.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

/** Pur : l'état que donne une vérification, et ce qu'elle en dit ; null si elle n'a pas abouti (délai dépassé). */
export function readCheck(r: CheckResult): { state: ConnState; detail: string } | null {
  if (r.missing) return { state: 'missing', detail: (lines(r.stderr)[0] ?? '').slice(0, 40) };
  if (r.timeout || r.code === null) return null;
  if (r.code === 0) return { state: 'ok', detail: scrub(lines(r.stdout)[0] ?? '').slice(0, 80) };
  return { state: 'down', detail: scrub(lines(r.stderr).pop() ?? '').slice(0, 200) || `exit ${r.code}` };
}

/** Ce que la sonde « chrome » a vu. `running` : null quand le système n'est pas pris en charge. */
export interface ChromeSeen { running: boolean | null; name: string }
export type ChromeProbe = () => Promise<ChromeSeen>;
const BRIDGE = 'claude-mcp-browser-bridge-';
/** Pur : le tube de l'extension est-il parmi `pipes` (noms des tubes du poste) pour l'utilisateur `user` ? */
export const bridgeUp = (pipes: readonly string[], user: string): boolean => { const want = (BRIDGE + user).toLowerCase(); return !!user && pipes.some((p) => p.toLowerCase() === want); };
/** Pur : le nom du navigateur apparié, lu dans le contenu de `.claude.json` ; '' s'il n'y en a pas. */
export const pairedBrowser = (claudeJson: unknown): string => text(obj(obj(claudeJson)?.chromeExtension)?.pairedDeviceName, 60);
/** Pur : l'état que donne la sonde « chrome ». */
export const readChrome = (r: ChromeSeen): { state: ConnState; detail: string } =>
  ({ state: r.running === null ? 'unsupported' : r.running ? 'ok' : 'off', detail: r.running === null ? '' : r.name });
/** La sonde réelle. `claudeJson` : le contenu de `.claude.json`, déjà lu ailleurs (trust.ts). */
export const chromeProbe = (claudeJson: () => unknown = () => undefined): ChromeProbe => async () => {
  if (process.platform !== 'win32') return { running: null, name: '' };
  let user = ''; try { user = userInfo().username; } catch { /* compte illisible : aucun tube ne conviendra */ }
  return { running: bridgeUp(await readdir('\\\\.\\pipe\\'), user), name: pairedBrowser(claudeJson()) };
};

interface Kept { key: string; state: ConnState | null; detail: string; at: number | null; since: number | null; error: boolean; asked: number }

export class ConnectionsProbe {
  readonly #run: CheckRunner;
  /** Un outil vient de perdre sa connexion (il était connecté à la vérification d'avant). */
  readonly #lost: (def: ConnectionDef, detail: string) => void;
  readonly #chrome: ChromeProbe;
  #kept = new Map<string, Kept>();
  #running = false;

  constructor(lost: (def: ConnectionDef, detail: string) => void = () => undefined, run: CheckRunner = runner, chrome: ChromeProbe = chromeProbe()) { this.#lost = lost; this.#run = run; this.#chrome = chrome; }

  /** L'état d'une entrée ; une commande changée dans la configuration repart de zéro. */
  #of(def: ConnectionDef): Kept {
    const key = JSON.stringify([def.probe ?? '', def.check]); let k = this.#kept.get(def.id);
    if (!k || k.key !== key) { k = { key, state: null, detail: '', at: null, since: null, error: false, asked: 0 }; this.#kept.set(def.id, k); }
    return k;
  }

  view(defs: ConnectionDef[]): ConnectionsView {
    return { list: defs.map((d) => { const k = this.#of(d); return { id: d.id, label: d.label, icon: d.icon, login: d.login, ...(d.probe ? { kind: d.probe } : {}), state: k.state, detail: k.detail, at: k.at, since: k.since, error: k.error }; }) };
  }

  /** Pur pour l'essentiel : les entrées dont la vérification est due. */
  due(defs: ConnectionDef[], now: number): ConnectionDef[] {
    return defs.filter((d) => { const k = this.#of(d); return !k.asked || now - k.asked >= (k.state === 'ok' ? d.everyMinutes * 60_000 : RETRY_MS); });
  }

  /** Appelée par la boucle d'état : une passe détachée pour ce qui est dû, jamais deux à la fois, ne lève jamais. */
  maybeRun(defs: ConnectionDef[], now: number): void {
    if (this.#running) return;
    for (const id of this.#kept.keys()) if (!defs.some((d) => d.id === id)) this.#kept.delete(id);   // entrée retirée de la configuration
    const due = this.due(defs, now); if (!due.length) return;
    this.#running = true;
    void this.pass(due, now).catch(() => { /* une passe manquée garde les états précédents */ }).finally(() => { this.#running = false; });
  }

  /** Une passe : chaque entrée l'une après l'autre. `clock` date la fin de chaque vérification. */
  async pass(defs: ConnectionDef[], now: number, clock: () => number = () => Date.now()): Promise<void> {
    for (const d of defs) {
      const k = this.#of(d); k.asked = now;
      let got: { state: ConnState; detail: string } | null;
      try { got = d.probe === 'chrome' ? readChrome(await this.#chrome()) : readCheck(await this.#run(d.check)); } catch { got = null; }
      if (this.#kept.get(d.id) !== k) continue;   // retirée ou changée pendant la vérification
      if (!got) { k.error = true; continue; }
      const at = clock(), was = k.state;
      k.error = false; k.at = at; k.detail = got.detail;
      if (was !== got.state) { k.state = got.state; k.since = at; }
      if (was === 'ok' && got.state === 'down') try { this.#lost(d, got.detail); } catch { /* le signalement ne casse rien */ }
    }
  }
}
