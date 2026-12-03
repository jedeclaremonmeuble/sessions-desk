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
// `account` (facultatif) : une expression régulière lue dans la sortie d'une vérification réussie (sa sortie standard,
// puis sa sortie d'erreur) ; son premier groupe, ou ce qu'elle trouve, est le compte connecté, écrit dans la case
// (« ✓ alex ») pour voir d'un coup d'œil que c'est le bon. Une expression invalide est ignorée, pas l'entrée.
// `expectAccount` (facultatif, avec `account`) : le compte attendu, sans égard à la casse. Un autre compte, ou aucun
// lu, met la case à l'orange : la connexion marche, mais pas sous le bon compte. Passer du bon compte (ou d'une
// déconnexion) à un autre se notifie, comme une connexion perdue ; un mauvais compte dès le démarrage colore la case.
// `login` n'est jamais lancée d'office : un clic sur la case ouvre un onglet de terminal dessus, sur ce poste
// seulement (`/api/connections/login`, Actions.openCommand) ; ailleurs, la page la copie.
//
// Une vérification par `everyMinutes` (10 par défaut) tant que l'outil est connecté sous le bon compte, une par minute
// sinon (déconnecté, ou sous un autre compte que l'attendu) : la case repasse au vert peu après la reconnexion. Les
// vérifications dues passent l'une après l'autre, dans une passe détachée : la boucle d'état n'attend rien. Le
// réglage se relit à chaud (la liste est donnée à chaque appel).
//
// SONDES NOMMÉES — `{ "id": "…", "label": "…", "probe": "<nom>" }`, à la place de `check` : ce qu'aucune commande ne
// dit. Une sonde est une fonction du registre (probes.ts) qui rend un état et ce qu'elle en dit ; ce fichier n'en
// connaît aucune, il les lance par leur nom, une fois par minute par défaut. Leurs états propres : `off` (ce que la
// sonde regarde n'est pas lancé — un état normal, jamais notifié) et `unsupported` (système non pris en charge, ou
// sonde sans fonction dans ce serveur).
import { execFile } from 'node:child_process';
import { PROBE_NAMES, type Probe } from './probes.ts';

const TIMEOUT_MS = 30_000, RETRY_MS = 60_000;
export const MAX_CONNECTIONS = 12, DEFAULT_EVERY_MIN = 10;

/** `probe` : nom d'une sonde du registre (probes.ts), à la place de `check` (alors vide). `account` : l'expression
 *  qui lit le compte connecté dans la sortie de `check` ; `expectAccount` : le compte attendu. */
export interface ConnectionDef { id: string; label: string; icon: string; check: string[]; login: string; everyMinutes: number; probe?: string; account?: string; expectAccount?: string }
/** `off` et `unsupported` : une sonde nommée seulement (ce qu'elle regarde n'est pas lancé ; non pris en charge). */
export type ConnState = 'ok' | 'down' | 'missing' | 'off' | 'unsupported';
/** Ce que la page reçoit pour un outil (`/api/state.connections.list`). */
export interface ConnectionView {
  id: string; label: string; icon: string; login: string;
  /** Nom de la sonde ; absent : un outil en ligne de commande. */
  kind?: string;
  /** null : pas encore vérifié. */
  state: ConnState | null;
  /** Ce que la commande a dit : le compte quand elle réussit, la raison quand elle échoue. */
  detail: string;
  /** Le compte connecté, lu par l'expression `account` ; vide : elle n'a rien trouvé. Absent : pas d'expression. */
  account?: string;
  /** Le compte attendu (`expectAccount`) ; absent : aucun. */
  expectAccount?: string;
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
/** L'expression `account` si elle se compile, sinon rien. */
const pattern = (v: unknown): string => {
  if (typeof v !== 'string' || !v || v.length > 200) return '';
  try { new RegExp(v, 'm'); return v; } catch { return ''; }
};
const okCommand = (c: unknown): c is string[] => Array.isArray(c) && c.length > 0 && c.length <= 20
  && c.every((a) => typeof a === 'string' && a.length > 0 && a.length <= 400 && !/[\r\n]/.test(a)) && (c[0] as string).trim() !== '';

/** `modules.connections` : une liste d'entrées (12 au plus). Une entrée sans identifiant simple ou sans commande
 *  valable est ignorée, un identifiant en double aussi, sans éteindre les autres. `probes` : les noms de sonde connus. */
export function parseConnections(v: unknown, probes: readonly string[] = PROBE_NAMES): ConnectionDef[] {
  if (!Array.isArray(v)) return [];
  const out: ConnectionDef[] = [], seen = new Set<string>();
  for (const x of v) {
    const o = obj(x); const id = typeof o?.id === 'string' ? o.id : '';
    if (!o || !ID.test(id) || seen.has(id)) continue;
    // Sonde nommée : `probe` à la place de `check`, jamais les deux ; une sonde inconnue est ignorée.
    const probe = 'probe' in o, check = o.check, name = typeof o.probe === 'string' ? o.probe : '';
    if (probe ? !probes.includes(name) || 'check' in o : !okCommand(check)) continue;
    seen.add(id);
    const e = o.everyMinutes, every = typeof e === 'number' && Number.isFinite(e) && e >= 1 && e <= 1440 ? e : null;
    if (probe) out.push({ id, label: text(o.label, 40) || id, icon: text(o.icon, 8), check: [], login: '', everyMinutes: every ?? 1, probe: name });
    else {
      const account = pattern(o.account), expectAccount = account ? text(o.expectAccount, 80) : '';
      out.push({ id, label: text(o.label, 40) || id, icon: text(o.icon, 8), check: check as string[], login: text(o.login, 200), everyMinutes: every ?? DEFAULT_EVERY_MIN, ...(account ? { account } : {}), ...(expectAccount ? { expectAccount } : {}) });
    }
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

/** Pur : le compte connecté que l'expression `account` lit dans une sortie (standard, puis d'erreur) ; vide sinon. */
export function readAccount(r: Pick<CheckResult, 'stdout' | 'stderr'>, account: string): string {
  if (!account) return '';
  let re: RegExp; try { re = new RegExp(account, 'm'); } catch { return ''; }
  for (const out of [r.stdout, r.stderr]) {
    const m = re.exec(out); if (!m) continue;
    const v = scrub(text(m[1] ?? m[0], 80)); if (v) return v;
  }
  return '';
}

/** Pur : l'état que donne une vérification, et ce qu'elle en dit ; null si elle n'a pas abouti (délai dépassé).
 *  `account` : l'expression qui lit le compte connecté, quand la vérification réussit. */
export function readCheck(r: CheckResult, account = ''): { state: ConnState; detail: string; account?: string } | null {
  if (r.missing) return { state: 'missing', detail: (lines(r.stderr)[0] ?? '').slice(0, 40) };
  if (r.timeout || r.code === null) return null;
  if (r.code === 0) return { state: 'ok', detail: scrub(lines(r.stdout)[0] ?? '').slice(0, 80), ...(account ? { account: readAccount(r, account) } : {}) };
  return { state: 'down', detail: scrub(lines(r.stderr).pop() ?? '').slice(0, 200) || `exit ${r.code}` };
}

/** Pur : connecté, mais pas sous le compte attendu (ou aucun compte lu) ; jamais sans `expectAccount`. */
export const wrongAccount = (state: ConnState | null, account: string, expect: string | undefined): boolean =>
  state === 'ok' && !!expect && account.toLowerCase() !== expect.toLowerCase();

/** Pourquoi une entrée se signale : connexion perdue, ou connectée sous un autre compte que l'attendu. */
export type ConnAlert = 'lost' | 'account';

interface Kept { key: string; state: ConnState | null; detail: string; account: string; at: number | null; since: number | null; error: boolean; asked: number }

export class ConnectionsProbe {
  readonly #run: CheckRunner;
  /** Un outil vient de perdre sa connexion (il était connecté à la vérification d'avant) — `why` : 'lost' ; ou il
   *  vient de passer sous un autre compte que l'attendu — 'account', `detail` : le compte lu. */
  readonly #lost: (def: ConnectionDef, detail: string, why: ConnAlert) => void;
  /** Les sondes nommées de ce serveur, par nom. */
  readonly #probes: Readonly<Record<string, Probe>>;
  #kept = new Map<string, Kept>();
  #running = false;

  constructor(lost: (def: ConnectionDef, detail: string, why: ConnAlert) => void = () => undefined, run: CheckRunner = runner, probes: Readonly<Record<string, Probe>> = {}) { this.#lost = lost; this.#run = run; this.#probes = probes; }

  /** L'état d'une entrée ; une commande changée dans la configuration repart de zéro. */
  #of(def: ConnectionDef): Kept {
    const key = JSON.stringify([def.probe ?? '', def.check, def.account ?? '']); let k = this.#kept.get(def.id);
    if (!k || k.key !== key) { k = { key, state: null, detail: '', account: '', at: null, since: null, error: false, asked: 0 }; this.#kept.set(def.id, k); }
    return k;
  }

  view(defs: ConnectionDef[]): ConnectionsView {
    return { list: defs.map((d) => { const k = this.#of(d); return { id: d.id, label: d.label, icon: d.icon, login: d.login, ...(d.probe ? { kind: d.probe } : {}), state: k.state, detail: k.detail, ...(d.account ? { account: k.account } : {}), ...(d.expectAccount ? { expectAccount: d.expectAccount } : {}), at: k.at, since: k.since, error: k.error }; }) };
  }

  /** Pur pour l'essentiel : les entrées dont la vérification est due. */
  due(defs: ConnectionDef[], now: number): ConnectionDef[] {
    return defs.filter((d) => { const k = this.#of(d); return !k.asked || now - k.asked >= (k.state === 'ok' && !wrongAccount(k.state, k.account, d.expectAccount) ? d.everyMinutes * 60_000 : RETRY_MS); });
  }

  /** Appelée par la boucle d'état : une passe détachée pour ce qui est dû, jamais deux à la fois, ne lève jamais. */
  maybeRun(defs: ConnectionDef[], now: number): void {
    if (this.#running) return;
    for (const id of this.#kept.keys()) if (!defs.some((d) => d.id === id)) this.#kept.delete(id);   // entrée retirée de la configuration
    const due = this.due(defs, now); if (!due.length) return;
    this.#running = true;
    void this.pass(due, now).catch(() => { /* une passe manquée garde les états précédents */ }).finally(() => { this.#running = false; });
  }

  /** Une sonde nommée ; sans fonction pour ce nom dans ce serveur : « non pris en charge ». */
  async #named(name: string): Promise<{ state: ConnState; detail: string }> {
    const p = Object.hasOwn(this.#probes, name) ? this.#probes[name] : undefined;
    return p ? p() : { state: 'unsupported', detail: '' };
  }

  /** Une passe : chaque entrée l'une après l'autre. `clock` date la fin de chaque vérification. */
  async pass(defs: ConnectionDef[], now: number, clock: () => number = () => Date.now()): Promise<void> {
    for (const d of defs) {
      const k = this.#of(d); k.asked = now;
      let got: { state: ConnState; detail: string; account?: string } | null;
      try { got = d.probe ? await this.#named(d.probe) : readCheck(await this.#run(d.check), d.account); } catch { got = null; }
      if (this.#kept.get(d.id) !== k) continue;   // retirée ou changée pendant la vérification
      if (!got) { k.error = true; continue; }
      const at = clock(), was = k.state, wasWrong = wrongAccount(k.state, k.account, d.expectAccount);
      k.error = false; k.at = at; k.detail = got.detail; k.account = got.state === 'ok' ? got.account ?? '' : '';
      if (was !== got.state) { k.state = got.state; k.since = at; }
      if (was === 'ok' && got.state === 'down') try { this.#lost(d, got.detail, 'lost'); } catch { /* le signalement ne casse rien */ }
      // Un autre compte : signalé quand il remplace le bon, ou arrive à la reconnexion ; pas dès la première vérification.
      if (was !== null && !wasWrong && wrongAccount(k.state, k.account, d.expectAccount)) try { this.#lost(d, k.account, 'account'); } catch { /* idem */ }
    }
  }
}
