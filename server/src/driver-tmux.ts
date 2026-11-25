// PILOTE TMUX (macOS, Linux) — les opérations du pilote Windows (driver.ts, DriverOps), écrites en Node.
//
// Hors de Windows, rien ne permet de lire l'écran d'un terminal quelconque ni d'y taper. Une session est donc pilotée
// quand elle tourne dans un panneau tmux : l'écran se lit par `capture-pane`, les touches partent par `send-keys`.
// Le panneau d'une session est celui dont le terminal (tty) est celui du process `claude`. Une session lancée hors de
// tmux reste listée (fiche, conversation, statut), mais son écran est « illisible » et un envoi répond « console
// inaccessible », comme une console fermée sous Windows.
//
// Mêmes valeurs de retour que ConScreen (SendCode, FocusCode), mêmes pauses entre deux frappes (Ink lit une rafale
// comme un collage) : 200 ms après une touche, 500 ms après un texte, attendues AVANT l'écriture suivante.
//
// Un onglet est une fenêtre tmux (`tabs`), ouverte dans la session tmux la plus récente ; sans serveur tmux, dans
// une session détachée nommée « sessions-desk » (`tmux attach -t sessions-desk`). L'opération `wt` (ligne de commande
// de Windows Terminal) n'a pas de sens ici.
//
// Pas encore faits ici : notifier (`toast`), dire quel onglet est au premier plan (`foregroundTitle`, `idleSeconds`). Voir docs/ARCHITECTURE.md, « The driver ».
import { execFile } from 'node:child_process';
import { DriverError, FocusCode, SendCode, type Driver } from './driver.ts';

export interface ExecResult { code: number; stdout: string }
/** Lance un programme sans shell ; ne lève jamais (programme absent, délai dépassé : code ≠ 0). */
export type Exec = (file: string, args: string[], env?: NodeJS.ProcessEnv) => Promise<ExecResult>;

const realExec: Exec = (file, args, env) => new Promise((ok) => {
  execFile(file, args, { encoding: 'utf8', timeout: 5_000, maxBuffer: 8 << 20, env: env ?? process.env }, (err, stdout) => {
    ok({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: String(stdout ?? '') });
  });
});

export interface Proc { pid: number; parent: number; tty: string | null; started: number | null; comm: string }

/** Sortie de `ps -o pid= -o ppid= -o tty= -o lstart= -o comm=` (LC_ALL=C). `comm` en dernier : il peut contenir des
 *  espaces. Un terminal « ? » ou « ?? » : aucun. */
export function parsePs(out: string): Proc[] {
  const r: Proc[] = [];
  for (const line of out.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\w{3}\s+\w{3}\s+\d+\s+[\d:]+\s+\d{4})\s+(.*\S)\s*$/.exec(line);
    if (!m) continue;
    const at = Date.parse(m[4]!.replace(/\s+/g, ' '));
    r.push({ pid: Number(m[1]), parent: Number(m[2]), tty: /^\?+$/.test(m[3]!) ? null : m[3]!, started: Number.isFinite(at) ? at : null, comm: m[5]! });
  }
  return r;
}

/** Sortie de `ps -o pid= -o args=` : la ligne de commande par pid. */
export function parseArgs(out: string): Map<number, string> {
  const r = new Map<number, string>();
  for (const line of out.split('\n')) { const m = /^\s*(\d+)\s+(.*\S)\s*$/.exec(line); if (m) r.set(Number(m[1]), m[2]!); }
  return r;
}

const leaf = (p: string): string => p.slice(p.lastIndexOf('/') + 1);
/** Le process porte-t-il ce nom ? Par son exécutable, ou par le premier mot de sa ligne de commande : sous macOS
 *  l'exécutable d'une installation native est un fichier de version, lancé sous le nom `claude`. */
export function procNamed(name: string, comm: string, args: string | undefined): boolean {
  // Un shell de connexion s'appelle « -zsh ».
  const is = (p: string): boolean => leaf(p).replace(/^-/, '') === name;
  return is(comm) || (args !== undefined && is(args.split(' ')[0]!));
}

export interface Pane { id: string; tty: string; title: string }
/** Sortie de `list-panes -a -F '#{pane_id}\t#{pane_tty}\t#{pane_title}'`. */
export function parsePanes(out: string): Pane[] {
  const r: Pane[] = [];
  for (const line of out.split('\n')) {
    const p = line.split('\t');
    if (p.length >= 3 && /^%\d+$/.test(p[0]!)) r.push({ id: p[0]!, tty: p[1]!, title: p.slice(2).join('\t') });
  }
  return r;
}

export interface Screen { x: number; y: number; width: number; lines: string[] }
/** Sortie de `display-message -p '#{cursor_x} #{cursor_y} #{pane_width}' ; capture-pane -p` : le curseur, puis l'écran. */
export function parseScreen(out: string): Screen | null {
  const nl = out.indexOf('\n');
  const m = /^(\d+) (\d+) (\d+)$/.exec((nl < 0 ? out : out.slice(0, nl)).trim());
  if (!m) return null;
  const lines = (nl < 0 ? '' : out.slice(nl + 1)).split('\n');
  return { x: Number(m[1]), y: Number(m[2]), width: Number(m[3]), lines };
}

/** L'écran visible, fins de ligne nettoyées — ce que rend ConScreen.Read. */
export function screenText(s: Screen): string { return s.lines.map((l) => l.trimEnd()).join('\n').trimEnd(); }

/** Invite vide = le curseur est juste après « ❯ » sur sa ligne (un brouillon le déplace) — ConScreen.PromptIsEmpty. */
export function promptEmpty(s: Screen): boolean { return s.x === 2 && (s.lines[s.y] ?? '').startsWith('❯'); }

/** Proposition de prompt grisée dans l'invite vide — ConScreen.SuggestionCore, à l'identique : même critère que
 *  l'invite vide, puis les lignes suivantes jusqu'au bord « ─── » de l'invite (proposition repliée). */
export function suggestionOf(s: Screen): string | null {
  if (s.x !== 2 || s.width < 4) return null;
  const parts: string[] = [];
  for (let y = s.y; y < s.lines.length && y < s.y + 8; y++) {
    const line = s.lines[y]!.replace(/ /g, ' ');
    if (y === s.y) {
      if (line.length < 3 || line[0] !== '❯') return null;
      parts.push(line.slice(2).trim());
    } else {
      const t = line.trim();
      if (!t || t[0] === '─') break;
      parts.push(t);
    }
  }
  const text = parts.join(' ').trim();
  return text || null;
}

/** Touches nommées du protocole (« \u0001Nom ») → nom de touche de tmux. */
export const TMUX_KEYS: Record<string, string> = {
  Enter: 'Enter', Esc: 'Escape', Up: 'Up', Down: 'Down', Left: 'Left', Right: 'Right', Tab: 'Tab', ShiftTab: 'BTab', Space: 'Space', Backspace: 'BSpace',
};

/** Texte passé tel quel à `send-keys -l`. tmux lit un argument qui FINIT par « ; » comme un séparateur de commandes,
 *  sauf si ce « ; » est précédé d'une barre oblique inverse, qu'il retire : on la lui donne. */
export function literalArg(text: string): string { return text.endsWith(';') ? `${text.slice(0, -1)}\\;` : text; }

export interface TmuxOptions {
  /** Socket du serveur tmux (`tmux -L <nom>`) ; absent : celui par défaut de l'utilisateur. */
  socket?: string;
  exec?: Exec;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

const C_LOCALE = { LC_ALL: 'C' };

export class TmuxDriver implements Driver {
  readonly #exec: Exec;
  readonly #base: string[];
  readonly #now: () => number;
  readonly #sleep: (ms: number) => Promise<void>;
  /** Heure de la prochaine écriture permise, par panneau (ConScreen.NextWrite). */
  #nextWrite = new Map<string, number>();
  /** Une écriture à la fois par panneau : deux envois ne s'entremêlent pas. */
  #writing = new Map<string, Promise<unknown>>();
  #closed = false;

  constructor(o: TmuxOptions = {}) {
    this.#exec = o.exec ?? realExec;
    // -u : UTF-8 quelle que soit la langue du process (lancé au démarrage de la session, il n'en a pas) ; sans lui
    // tmux rend « _ » à la place de chaque caractère non ASCII.
    this.#base = ['-u', ...(o.socket ? ['-L', o.socket] : [])];
    this.#now = o.now ?? Date.now;
    this.#sleep = o.sleep ?? ((ms) => new Promise((ok) => setTimeout(ok, ms)));
  }

  close(): void { this.#closed = true; }

  async call(op: string, args: Record<string, unknown> = {}): Promise<any> {
    if (this.#closed) throw new DriverError('pilote fermé', 'closed');
    switch (op) {
      case 'ping': return { version: 'tmux', pid: process.pid };
      case 'title': return (await this.#pane(pidOf(args)))?.title ?? null;
      case 'read': { const s = await this.#screenOf(pidOf(args)); return s ? screenText(s) : null; }
      case 'suggestion': { const s = await this.#screenOf(pidOf(args)); return s ? suggestionOf(s) : null; }
      case 'send': return this.#send(pidOf(args), str(args, 'line'));
      case 'sendKeys': return this.#sendKeys(pidOf(args), strArray(args, 'items'));
      case 'focus': return this.#focus(pidOf(args));
      case 'procs': return this.#procs(str(args, 'name'), args.commandLine === true);
      // Pas de fenêtre au premier plan connue : la boucle ne marque rien « vu » d'elle-même.
      case 'foregroundTitle': return null;
      case 'idleSeconds': return Number.MAX_SAFE_INTEGER;
      case 'toast': return true;
      case 'tabs': return this.#tabs(args.tabs);
      case 'wt': throw new DriverError("ligne de commande de Windows Terminal : sans objet avec tmux (opération tabs)", 'op');
    }
    throw new DriverError(`opération inconnue : ${op}`, 'op');
  }

  #tmux(...args: string[]): Promise<ExecResult> { return this.#exec('tmux', [...this.#base, ...args]); }

  async #pane(pid: number): Promise<Pane | null> {
    const ps = await this.#exec('ps', ['-o', 'tty=', '-p', String(pid)], { ...process.env, ...C_LOCALE });
    const tty = ps.stdout.trim();
    if (ps.code !== 0 || !tty || /^\?+$/.test(tty)) return null;
    const lp = await this.#tmux('list-panes', '-a', '-F', '#{pane_id}\t#{pane_tty}\t#{pane_title}');
    if (lp.code !== 0) return null;
    return parsePanes(lp.stdout).find((p) => p.tty === `/dev/${tty}`) ?? null;
  }

  /** Curseur et écran lus par UNE commande tmux : la position du curseur vaut pour l'écran rendu. */
  async #screen(id: string): Promise<Screen | null> {
    const r = await this.#tmux('display-message', '-p', '-t', id, '#{cursor_x} #{cursor_y} #{pane_width}', ';', 'capture-pane', '-p', '-t', id);
    return r.code === 0 ? parseScreen(r.stdout) : null;
  }
  async #screenOf(pid: number): Promise<Screen | null> { const p = await this.#pane(pid); return p ? this.#screen(p.id) : null; }

  #locked<T>(id: string, run: () => Promise<T>): Promise<T> {
    const next = (this.#writing.get(id) ?? Promise.resolve()).then(run, run);
    const tail = next.catch(() => undefined);
    this.#writing.set(id, tail);
    void tail.then(() => { if (this.#writing.get(id) === tail) this.#writing.delete(id); });
    return next;
  }
  async #gap(id: string): Promise<void> { const wait = (this.#nextWrite.get(id) ?? 0) - this.#now(); if (wait > 0) await this.#sleep(wait); }
  #wrote(id: string, gapMs: number): void {
    const now = this.#now();
    if (this.#nextWrite.size > 64) for (const [k, at] of this.#nextWrite) if (at <= now) this.#nextWrite.delete(k);
    this.#nextWrite.set(id, now + gapMs);
  }
  async #type(id: string, text: string): Promise<boolean> {
    if (!text) return true;
    return (await this.#tmux('send-keys', '-t', id, '-l', '--', literalArg(text))).code === 0;
  }
  async #key(id: string, key: string): Promise<boolean> { return (await this.#tmux('send-keys', '-t', id, key)).code === 0; }

  /** Tape une ligne puis Entrée — ConScreen.SendCore. */
  async #send(pid: number, line: string): Promise<number> {
    const p = await this.#pane(pid);
    if (!p) return SendCode.Inaccessible;
    return this.#locked(p.id, async () => {
      const s = await this.#screen(p.id);
      if (!s) return SendCode.Inaccessible;
      if (!promptEmpty(s)) return SendCode.PromptNotEmpty;
      await this.#gap(p.id);
      if (!(await this.#type(p.id, line))) return SendCode.Inaccessible;
      this.#wrote(p.id, 500); await this.#gap(p.id);          // Entrée à part : sinon lue comme un collage
      if (!(await this.#key(p.id, 'Enter'))) return SendCode.Inaccessible;
      this.#wrote(p.id, 200);
      return SendCode.Sent;
    });
  }

  /** Touches pour répondre à un dialogue — ConScreen.SendKeysCore. */
  async #sendKeys(pid: number, items: string[]): Promise<number> {
    const p = await this.#pane(pid);
    if (!p) return SendCode.Inaccessible;
    return this.#locked(p.id, async () => {
      for (const it of items) {
        if (it.startsWith('\u0001')) {
          const key = TMUX_KEYS[it.slice(1)];
          if (!key) return SendCode.UnknownKey;
          await this.#gap(p.id);
          if (!(await this.#key(p.id, key))) return SendCode.Inaccessible;
          this.#wrote(p.id, 200);
        } else {
          await this.#gap(p.id);
          if (!(await this.#type(p.id, it))) return SendCode.Inaccessible;
          this.#wrote(p.id, 500);
        }
      }
      return SendCode.Sent;
    });
  }

  /** Montre le panneau de la session dans tmux (fenêtre et panneau courants). Mettre le terminal au premier plan
   *  n'est pas fait ici. */
  async #focus(pid: number): Promise<number> {
    const p = await this.#pane(pid);
    if (!p) return FocusCode.Inaccessible;
    const r = await this.#tmux('select-window', '-t', p.id, ';', 'select-pane', '-t', p.id);
    return r.code === 0 ? FocusCode.Ok : FocusCode.TabNotFound;
  }

  /** Une fenêtre tmux par élément. Programme et arguments passés tels quels (pas de shell entre tmux et eux). */
  async #tabs(list: unknown): Promise<{ opened: number }> {
    if (!Array.isArray(list) || !list.length) throw new DriverError('tabs manquant', 'op');
    const tabs = list.map((t) => {
      const o = (t ?? {}) as { cwd?: unknown; argv?: unknown };
      if (typeof o.cwd !== 'string' || !o.cwd || !Array.isArray(o.argv) || !o.argv.length || !o.argv.every((a) => typeof a === 'string')) throw new DriverError('tabs : dossier et programme attendus', 'op');
      return { cwd: o.cwd, argv: o.argv as string[] };
    });
    for (const t of tabs) {
      const run = ['-c', literalArg(t.cwd), '--', ...t.argv.map(literalArg)];
      if ((await this.#tmux('new-window', ...run)).code === 0) continue;
      // Aucun serveur tmux (ou aucune session) : une session détachée, que les fenêtres suivantes rejoignent.
      if ((await this.#tmux('new-session', '-d', '-s', 'sessions-desk', ...run)).code !== 0) throw new DriverError('tmux : fenêtre non ouverte (tmux est-il installé ?)', 'op');
    }
    return { opened: tabs.length };
  }

  async #procs(name: string, commandLine: boolean): Promise<unknown[]> {
    if (!/^[A-Za-z0-9._-]{1,64}$/.test(name)) throw new DriverError('nom de process invalide', 'op');
    const env = { ...process.env, ...C_LOCALE };
    const [ps, cmd] = await Promise.all([
      this.#exec('ps', ['-A', '-o', 'pid=', '-o', 'ppid=', '-o', 'tty=', '-o', 'lstart=', '-o', 'comm='], env),
      this.#exec('ps', ['-A', '-ww', '-o', 'pid=', '-o', 'args='], env),
    ]);
    const lines = parseArgs(cmd.stdout);
    return parsePs(ps.stdout).filter((p) => procNamed(name, p.comm, lines.get(p.pid)))
      .map((p) => commandLine ? { pid: p.pid, started: p.started, commandLine: lines.get(p.pid) ?? null, parent: p.parent } : { pid: p.pid, started: p.started });
  }
}

function pidOf(a: Record<string, unknown>): number {
  const v = a.pid;
  if (typeof v === 'number' && Number.isInteger(v) && v > 0) return v;
  throw new DriverError('pid manquant ou invalide', 'op');
}
function str(a: Record<string, unknown>, name: string): string {
  const v = a[name];
  if (typeof v === 'string') return v;
  throw new DriverError(`${name} manquant`, 'op');
}
function strArray(a: Record<string, unknown>, name: string): string[] {
  const v = a[name];
  if (!Array.isArray(v)) throw new DriverError(`${name} manquant`, 'op');
  if (!v.every((x) => typeof x === 'string')) throw new DriverError(`${name} : texte attendu`, 'op');
  return v as string[];
}
