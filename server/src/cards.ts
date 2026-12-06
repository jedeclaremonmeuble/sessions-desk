// CARTES de questions que l'orchestrateur adresse à l'opérateur (module « launcher », clé `cardsApi`) : lues et
// RÉPONDUES depuis la page, comme le dialogue d'une session. Tout passe par une commande externe, configurée hors
// dépôt, qui tient seule le jeton et l'adresse du système de tickets — ce serveur ne voit ni l'un ni l'autre :
//   <cardsApi> pending                                  → { token, cards: [...], errors, more }
//   <cardsApi> cards <ticket>                           → { token, cards: [...], answered?: [...] }
//   <cardsApi> answer <ticket> <carte> --answers-file f → { ok, note } | { ok: false, error, gone? }
// `others` (facultatif, rendu par `cards`) : les cartes ouvertes du ticket qui attendent QUELQU'UN D'AUTRE que
// l'opérateur — même forme qu'une carte, plus `answerable`. La page les montre en lecture, dit près du feu vert que
// des questions restent sans réponse, et peut y répondre à la place du destinataire : `answer … --override`, que ce
// serveur n'ajoute que si la page le demande (`override: true`). Une commande qui ne connaît pas `--override` refuse.
// `answered` (facultatif) : les cartes déjà répondues du ticket, de la plus récente à la plus ancienne — une carte, plus
// `answers` (celles de `answer`), `answeredAt` et `answeredBy`. La page y lit la décision rendue ; sans lui, elle ne
// montre que la réponse envoyée d'ici, jusqu'au rechargement.
// Une option peut dire ce que la CHOISIR attend de la demande (facultatif) : `effect` — `close` (la clore), `go` (y
// lancer un correctif), `none` (rien) — et `hd`, la demande visée quand ce n'est pas celle de la carte. La page s'en
// sert quand aucun run n'a suivi la réponse : elle dit le geste qui reste et le prépare (decisionTodo, page/app.js),
// au lieu de redemander de décider. Ce serveur relaie les cartes telles quelles.
// Une carte n'est pas forcément dans le ticket : la commande peut en servir une que l'orchestrateur tient lui-même.
// `kind: flag` en est une — après une livraison, le feature flag de la PR est encore éteint en production, et la carte
// propose de l'allumer. La page lui donne son titre et sa pastille (CARD_FR, runTodo) ; répondre passe par la même
// commande `answer`, qui fait le geste ou le remet. Ce serveur n'allume rien et ne connaît pas l'outil de flags.
// `kind: script` suit le même chemin : la nouvelle version d'un script livré attend d'être publiée, la carte le propose.
// Chaque commande répond par UNE ligne JSON (la dernière de sa sortie). La vérité d'une carte est le ticket : la
// commande le relit, et relit encore juste avant de répondre.
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { nowMs } from './util.ts';
import { T } from './i18n.ts';
import { scrub } from './connections.ts';

type Obj = Record<string, unknown>;
export interface CardsModule { cardsApi: string; python: string }
const TICKET_RE = /^[1-9]\d{0,8}$/;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
export const MAX_OTHER = 2000;

/** Corps de POST /api/launcher/answer, réduit à ce que la commande reçoit — PURE. null = demande invalide. */
export function answerBody(j: unknown): { hd: string; card: string; answers: Obj[]; override?: true } | null {
  if (!j || typeof j !== 'object' || Array.isArray(j)) return null;
  const b = j as Obj;
  const hd = typeof b.hd === 'number' ? String(b.hd) : b.hd, card = typeof b.card === 'number' ? String(b.card) : b.card;
  if (typeof hd !== 'string' || !TICKET_RE.test(hd) || typeof card !== 'string' || !TICKET_RE.test(card)) return null;
  if (!Array.isArray(b.answers) || b.answers.length < 1 || b.answers.length > 8) return null;
  const answers: Obj[] = [];
  for (const a of b.answers as unknown[]) {
    if (!a || typeof a !== 'object' || Array.isArray(a)) return null;
    const x = a as Obj;
    if (typeof x.questionId !== 'string' || !ID_RE.test(x.questionId)) return null;
    const selected = x.selected ?? [];
    if (!Array.isArray(selected) || selected.length > 8 || selected.some((s) => typeof s !== 'string' || !ID_RE.test(s))) return null;
    if (x.other !== undefined && x.other !== null && typeof x.other !== 'string') return null;
    const other = typeof x.other === 'string' ? x.other.trim() : '';
    if (other.length > MAX_OTHER) return null;
    if (selected.length || other) answers.push({ questionId: x.questionId, selected, other: other || null });
  }
  if (b.override !== undefined && typeof b.override !== 'boolean') return null;
  return answers.length ? { hd, card, answers, ...(b.override === true ? { override: true as const } : {}) } : null;
}

function resolveApi(env: NodeJS.ProcessEnv, mod: CardsModule | null): { api: string } | { error: string } {
  const api = env.SD_LAUNCHER_CARDS_API || mod?.cardsApi || '';
  if (!api) return { error: T('cartes non configurées (modules.launcher.cardsApi)', 'cards not configured (modules.launcher.cardsApi)') };
  if (!existsSync(api)) return { error: T(`commande des cartes introuvable (${api})`, `cards command not found (${api})`) };
  return { api };
}

/** Ligne de journal d'une commande des cartes en échec : ce qui la fait échouer (code de sortie, signal, délai) et la fin
 *  de sa sortie d'erreur, sans identifiants d'adresse — PURE. La page, elle, ne reçoit que « la commande a échoué ». */
export function failureLine(cmd: string, err: { code?: unknown; signal?: unknown; killed?: boolean } | null, stderr: string): string {
  const why = !err ? 'réponse illisible' : err.killed ? 'délai dépassé' : err.signal ? `signal ${String(err.signal)}` : `code ${String(err.code ?? '?')}`;
  const tail = scrub(stderr.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(-3).join(' | ')).slice(-500);
  return `Cartes : la commande « ${cmd} » a échoué (${why})${tail ? ` — ${tail}` : ''}`;
}
// Dernière ligne journalisée par sous-commande : un relevé en panne se relit sans cesse, sa panne ne s'écrit qu'une fois.
const lastFailure = new Map<string, string>();

function run(args: string[], timeout: number, env: NodeJS.ProcessEnv, mod: CardsModule | null): Promise<Obj> {
  const r = resolveApi(env, mod);
  if ('error' in r) return Promise.resolve({ error: r.error });
  const cmd = args[0] ?? '';
  return new Promise((done) => {
    execFile(env.SD_LAUNCHER_PYTHON || mod?.python || 'python', ['-X', 'utf8', r.api, ...args],
      { cwd: dirname(r.api), windowsHide: true, encoding: 'utf8', timeout, maxBuffer: 16 << 20, env: { ...env, PYTHONIOENCODING: 'utf-8' } },
      (err, stdout, stderr) => {
        const last = String(stdout ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).pop() ?? '';
        let v: unknown = null; try { v = JSON.parse(last); } catch { v = null; }
        if (v && typeof v === 'object' && !Array.isArray(v)) { if (!err) lastFailure.delete(cmd); done(v as Obj); return; }
        const line = failureLine(cmd, err, String(stderr ?? ''));
        if (lastFailure.get(cmd) !== line) { lastFailure.set(cmd, line); process.stderr.write(line + '\n'); }
        const code = (err as NodeJS.ErrnoException | null)?.code;
        done({ error: code === 'ENOENT' ? T('cartes illisibles : python introuvable', 'cards unreadable: python not found') : err ? T('cartes illisibles : la commande a échoué', 'cards unreadable: the command failed') : T('cartes illisibles', 'cards unreadable') });
      });
  });
}

/** Les cartes ouvertes d'UN ticket, relues à l'instant (pas de cache : c'est ce qu'on affiche avant de répondre). */
export function lookupCards(hd: string, env: NodeJS.ProcessEnv = process.env, mod: CardsModule | null = null): Promise<Obj> {
  if (!TICKET_RE.test(hd)) return Promise.resolve({ error: T('demande invalide', 'invalid request') });
  return run(['cards', hd], 30000, env, mod);
}

/** Répond à une carte : { ok: true, note } ou { ok: false, error, gone? }. Les réponses voyagent par un fichier
 *  temporaire (jamais en argument), retiré ensuite. */
export async function answerCard(j: unknown, env: NodeJS.ProcessEnv = process.env, mod: CardsModule | null = null): Promise<Obj> {
  const b = answerBody(j);
  if (!b) return { ok: false, error: T('demande invalide', 'invalid request') };
  const dir = mkdtempSync(join(tmpdir(), 'sd-answer-'));
  try {
    const file = join(dir, 'answers.json');
    writeFileSync(file, JSON.stringify({ answers: b.answers }), 'utf8');
    const r = await run(['answer', b.hd, b.card, '--answers-file', file, ...(b.override ? ['--override'] : [])], 60000, env, mod);
    if (r.ok === true) return r;
    return { ok: false, error: typeof r.error === 'string' && r.error ? r.error : T('réponse refusée', 'answer refused'), ...(r.gone ? { gone: true } : {}) };
  } finally { try { rmSync(dir, { recursive: true, force: true }); } catch { /* fichier temporaire */ } }
}

/** Une carte répondue d'ici : quelle demande, quelle carte, quand. */
export interface Dropped { hd: string; card: string; at: number }
/** Durée de garde d'une carte répondue : plus longue que le plus long relevé (120 s). */
const DROP_KEEP_MS = 300000;
/** Cartes d'un relevé commencé à `started`, sans celles répondues APRÈS ce début : ce relevé-là ne pouvait pas le
 *  savoir. Un relevé parti après la réponse fait foi — une carte qui revient (« pas maintenant ») reste servie. PURE. */
export function withoutDropped(cards: Obj[], dropped: Dropped[], started: number): Obj[] {
  const late = dropped.filter((d) => d.at >= started);
  return late.length ? cards.filter((c) => !late.some((d) => String(c.hd) === d.hd && String(c.id) === d.card)) : cards;
}

/** Les cartes ouvertes de TOUS les tickets, pour la liste et les alertes. La vue ne les attend jamais : elle reçoit le
 *  dernier relevé, et un relevé de plus d'une minute (15 s tant que la commande dit qu'il lui reste des tickets à
 *  relire) est rafraîchi en arrière-plan. */
export class CardsFeed {
  #value: Obj = { token: 'unknown', cards: [], errors: [] };
  #at = 0;
  #busy = false;
  #dropped: Dropped[] = [];
  readonly #env: NodeJS.ProcessEnv;
  readonly #mod: CardsModule | null;
  /** Appelé après chaque relevé d'arrière-plan : la vue qui porte les cartes ne doit pas rester sur son cache. */
  readonly #onRefresh: (() => void) | null;
  constructor(mod: CardsModule | null, env: NodeJS.ProcessEnv = process.env, onRefresh: (() => void) | null = null) { this.#mod = mod; this.#env = env; this.#onRefresh = onRefresh; }
  get configured(): boolean { return !!(this.#env.SD_LAUNCHER_CARDS_API || this.#mod?.cardsApi); }
  invalidate(): void { this.#at = 0; }
  /** Retire tout de suite une carte répondue : la page ne la repropose pas en attendant le relevé suivant. Un relevé
   *  COMMENCÉ avant la réponse la rendrait avec son état d'avant (la commande met jusqu'à deux minutes) : la carte
   *  reste retirée de tout relevé parti avant cet instant, et un tel relevé est refait aussitôt. */
  drop(hd: string, card: string): void {
    const now = nowMs();
    this.#dropped = [...this.#dropped.filter((d) => now - d.at < DROP_KEEP_MS && !(d.hd === hd && d.card === card)), { hd, card, at: now }];
    const cards = Array.isArray(this.#value.cards) ? (this.#value.cards as Obj[]) : [];
    this.#value = { ...this.#value, cards: cards.filter((c) => !(String(c.hd) === hd && String(c.id) === card)) };
    this.#at = 0;
  }
  async refresh(): Promise<Obj> {
    if (!this.configured) return this.#value = { token: 'off', cards: [], errors: [] };
    const started = nowMs();
    const v = await run(['pending'], 120000, this.#env, this.#mod);
    this.#at = nowMs();
    if (Array.isArray(v.cards)) {
      const kept = withoutDropped(v.cards as Obj[], this.#dropped, started);
      this.#value = kept.length === v.cards.length ? v : { ...v, cards: kept };
      if (kept.length !== v.cards.length) this.#at = 0;
    }
    else this.#value = { ...this.#value, error: typeof v.error === 'string' ? v.error : T('cartes illisibles', 'cards unreadable') };
    return this.#value;
  }
  current(): Obj {
    if (!this.configured) return { token: 'off', cards: [], errors: [] };
    const maxAge = Number(this.#value.more ?? 0) > 0 ? 15000 : 60000;
    if (!this.#busy && nowMs() - this.#at > maxAge) {
      this.#busy = true;
      void this.refresh().catch(() => undefined).finally(() => { this.#busy = false; this.#onRefresh?.(); });
    }
    return this.#value;
  }
}
