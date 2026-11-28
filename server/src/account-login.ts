// Connexion de Claude Code menée depuis la page, y compris À DISTANCE : le serveur lance lui-même `claude auth login`
// (sans terminal), lit dans sa sortie le lien de connexion et le rend à la page. On se connecte dans SON navigateur, où
// qu'il soit ; la page d'Anthropic affiche alors un code, que l'on colle dans la page et que le serveur tape à la commande
// (« Paste code here if prompted »). Le code est à usage unique et ne vaut que pour CETTE commande, qui garde le secret
// de l'échange (PKCE) : il n'est ni journalisé, ni conservé, ni renvoyé à la page. La commande s'arrête seule au bout
// de LOGIN_TTL_MS. Une seule connexion à la fois : en lancer une autre arrête la précédente.
// En local, la page garde l'onglet de terminal (Actions.accountLogin) ; ce chemin-ci sert à distance.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { ACCOUNT_EMAIL } from './actions.ts';
import { T } from './i18n.ts';
import { nowMs } from './util.ts';

export const LOGIN_TTL_MS = 10 * 60_000;
/** Délai laissé à la commande pour conclure une fois le code tapé. */
export const LOGIN_CHECK_MS = 60_000;

export type LoginState = 'idle' | 'starting' | 'code' | 'checking' | 'done' | 'failed';
export interface LoginView { state: LoginState; url: string; error: string; email: string; at: number }

/** Séquences de terminal retirées (OSC 8 des liens, couleurs) : la sortie est lue comme du texte. */
export function plainOutput(out: string): string {
  return out.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
}
/** Le lien de connexion dans la sortie de `claude auth login` : le premier lien https vers claude.ai ou anthropic.com. */
export function loginUrl(out: string): string | null {
  const m = /https:\/\/(?:[A-Za-z0-9-]+\.)*(?:claude\.ai|claude\.com|anthropic\.com)\/[^\s"'<>\x00-\x1f]*/.exec(plainOutput(out));
  return m && m[0].length <= 4096 ? m[0] : null;
}
/** Code collé : une ligne de caractères sûrs (lettres, chiffres, « # », « - », « _ », « . », « ~ »), 8 à 512. */
export function loginCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const c = raw.trim();
  return /^[A-Za-z0-9#._~-]{8,512}$/.test(c) ? c : null;
}
/** Raison d'un échec : la dernière ligne parlante de la sortie, sans l'invite de collage, plafonnée. L'invite ne finit
 *  pas sa ligne : le message d'erreur qui suit s'écrit sur la même — on retire l'invite, pas la ligne. */
export function loginFailure(out: string): string {
  const lines = plainOutput(out).split(/\r?\n/).map((l) => l.replace(/Paste code here if prompted\s*>\s*/gi, '').trim()).filter((l) => l && !/^https:\/\//.test(l));
  const last = lines.filter((l) => /couldn.t|error|fail|invalid|expired|denied/i.test(l)).pop() ?? lines.pop() ?? '';
  return last.slice(0, 300);
}

type Spawn = (args: string[]) => ChildProcessWithoutNullStreams;
const defaultSpawn: Spawn = (args) => spawn('claude', args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });

export class AccountLogin {
  #p: ChildProcessWithoutNullStreams | null = null;
  #out = '';
  #view: LoginView = { state: 'idle', url: '', error: '', email: '', at: 0 };
  #timer: NodeJS.Timeout | null = null;
  readonly #spawn: Spawn; readonly #ttlMs: number; readonly #checkMs: number;
  constructor(spawnFn: Spawn = defaultSpawn, ttlMs = LOGIN_TTL_MS, checkMs = LOGIN_CHECK_MS) { this.#spawn = spawnFn; this.#ttlMs = ttlMs; this.#checkMs = checkMs; }

  view(): LoginView { return { ...this.#view }; }

  /** Lance `claude auth login` (sur ce compte si `email`). Renvoie une erreur, ou null : le lien arrive dans view(). */
  start(email: string): string | null {
    if (email && (email.length > 254 || !ACCOUNT_EMAIL.test(email))) return T('adresse de compte invalide', 'invalid account address');
    this.cancel();
    this.#out = '';
    this.#view = { state: 'starting', url: '', error: '', email, at: nowMs() };
    let p: ChildProcessWithoutNullStreams;
    try { p = this.#spawn(['auth', 'login', ...(email ? ['--email', email] : [])]); }
    catch (e) { this.#fail(T('commande claude introuvable : ', 'claude command not found: ') + (e as Error).message); return null; }
    this.#p = p;
    const read = (c: Buffer | string): void => {
      if (this.#p !== p) return;
      this.#out = (this.#out + String(c)).slice(-65536);
      if (this.#view.state === 'starting') { const url = loginUrl(this.#out); if (url) this.#view = { ...this.#view, state: 'code', url }; }
      // Code refusé : la commande le dit (« Couldn't log in: … ») sans forcément s'arrêter — on n'attend pas le délai.
      else if (this.#view.state === 'checking' && /couldn.t log in/i.test(plainOutput(this.#out))) this.#fail(loginFailure(this.#out));
    };
    p.stdout.on('data', read); p.stderr.on('data', read);
    p.stdin.on('error', () => { /* commande déjà finie */ });
    p.on('error', (e) => { if (this.#p === p) this.#fail(T('commande claude introuvable : ', 'claude command not found: ') + e.message); });
    p.on('close', (code) => {
      if (this.#p !== p) return;
      this.#p = null; this.#clearTimer();
      if (code === 0) this.#view = { ...this.#view, state: 'done', url: '', error: '' };
      else this.#fail(loginFailure(this.#out) || T(`échec de la connexion (code ${code})`, `sign-in failed (code ${code})`));
    });
    this.#arm(this.#ttlMs);
    return null;
  }

  /** Tape le code collé à la commande en attente. Renvoie une erreur, ou null : le résultat arrive dans view(). */
  code(raw: unknown): string | null {
    const c = loginCode(raw);
    if (c === null) return T('code invalide : colle le code affiché par la page de connexion', 'invalid code: paste the code shown by the sign-in page');
    if (!this.#p || this.#view.state !== 'code') return T('aucune connexion en attente de code : relance « Changer de compte »', 'no sign-in waiting for a code: start "Switch account" again');
    this.#view = { ...this.#view, state: 'checking' };
    this.#p.stdin.write(c + '\n');
    this.#arm(this.#checkMs);
    return null;
  }

  /** Abandon (ou nouvelle connexion) : la commande en cours est arrêtée. */
  cancel(): void {
    const p = this.#p; this.#p = null; this.#clearTimer();
    if (p) { try { p.kill(); } catch { /* déjà finie */ } }
    if (this.#view.state === 'starting' || this.#view.state === 'code' || this.#view.state === 'checking') this.#view = { ...this.#view, state: 'idle', url: '' };
  }

  #fail(error: string): void {
    const p = this.#p; this.#p = null; this.#clearTimer();
    if (p) { try { p.kill(); } catch { /* déjà finie */ } }
    this.#view = { ...this.#view, state: 'failed', url: '', error };
  }
  #arm(ms: number): void {
    this.#clearTimer();
    this.#timer = setTimeout(() => this.#fail(T('connexion abandonnée : délai dépassé', 'sign-in abandoned: timed out')), ms);
    this.#timer.unref?.();
  }
  #clearTimer(): void { if (this.#timer) { clearTimeout(this.#timer); this.#timer = null; } }
}
