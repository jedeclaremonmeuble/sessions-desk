// SESSION REPRISE SUR UN AUTRE COMPTE — le dialogue de Claude Code (2.1.33x et après) qui s'ouvre quand une conversation
// commencée sous un compte reprend sous un autre : après un changement de compte, la relance (`--resume`) de chaque
// session l'affiche. Il a deux écrans :
//   1. le choix : « Using <compte actuel> » (ou « Logged in as »), « Started as <compte d'origine> », puis les options.
//      Leur libellé et leur ordre changent avec la version de Claude Code et avec ce qu'il sait du compte d'origine :
//      « Continue this session as <compte actuel> », « Continue, and don't ask again for <compte d'origine> »,
//      « Change login », sortir ; ou bien « Exit Claude Code » (curseur dessus à l'ouverture), « Change login »,
//      « Copy to <compte actuel> and continue ». L'option qui copie sous le compte actuel est la même sous ses deux
//      libellés ;
//   2. la confirmation : « Copy this session to <compte>? », « Continuing this conversation in a new account shares its
//      history… », options « Continue » et « Go Back », pied « Enter to confirm · Esc to cancel ».
// Tant qu'on n'y a pas répondu, la session ne reçoit aucun message ; et l'utilisateur, qui vient de changer de compte
// pour continuer ses sessions, devait répondre deux fois dans chacune.
//
// Réglage `autoAccountCopy: true` (config.json, éteint sans lui) : le serveur principal y répond seul. Il choisit
// « Continue this session as … » ou « Copy to … and continue » (la copie sous le compte actuel, sans « don't ask
// again » : rien n'est retenu dans la configuration de Claude Code), puis « Continue » à la confirmation. Une touche
// par passe, l'écran relu juste avant :
// le curseur est d'abord amené sur l'option (↑/↓), puis Entrée. Tout écran qui ne se lit pas exactement ainsi — un
// autre dialogue, une option manquante, la variante « clé d'API » — est laissé à l'utilisateur : la page le montre
// comme avant, avec son pavé de touches.
//
// Seules les sessions qui viennent de démarrer sont relues (le dialogue s'ouvre à la reprise), et celles qui attendent.
// Chaque touche est notée dans le journal des envois, avec le compte que l'écran nomme.
import { ieq, psString } from './util.ts';

/** Sessions relues : démarrées depuis moins que ce délai (le dialogue s'ouvre à la reprise). */
export const FRESH_MS = 15 * 60_000;
/** Délai minimal entre deux relectures d'une même session. */
export const READ_EVERY_MS = 3000;
/** Relectures par passe, au plus : la moins récemment relue d'abord, pour que chaque session ait son tour. */
export const READS_PER_PASS = 20;
/** Après « Continue » à la confirmation : la copie s'écrit, l'écran reste le même un moment (une minute sur un poste
 *  chargé). Délai avant de relire la session, plutôt que d'y retaper Entrée à chaque passe. */
export const COPYING_MS = 15_000;

export interface AccountCopyStep {
  /** Écran reconnu : le choix du compte, ou la confirmation de la copie. */
  card: 'choose' | 'confirm';
  /** Le compte qui reçoit la copie, tel que l'écran le nomme ('' : non lu). */
  account: string;
  /** La touche à taper : amener le curseur sur l'option visée, ou la valider. */
  key: 'Up' | 'Down' | 'Enter';
}

interface Option { label: string; cursor: boolean }

/** Les options d'un écran : lignes « ❯ X » (curseur) et « X » alignées sous elle, numérotées ou non. */
function optionsOf(lines: string[]): Option[] {
  return lines.map((l) => {
    const m = /^\s*(❯)?\s*(?:\d{1,2}\.\s+)?(\S.*?)\s*$/.exec(l);
    return m ? { label: m[2]!, cursor: !!m[1] } : null;
  }).filter((o): o is Option => !!o);
}

/** La touche qui mène le curseur sur l'option `target` (indice dans `opts`), ou null s'il n'y a pas de curseur. */
function keyTo(opts: Option[], target: number): AccountCopyStep['key'] | null {
  const at = opts.findIndex((o) => o.cursor);
  if (at < 0) return null;
  return at === target ? 'Enter' : at < target ? 'Down' : 'Up';
}

/**
 * Lit l'écran d'une session : montre-t-il le dialogue de reprise sous un autre compte, et quelle touche y taper ?
 * Reconnu seulement dans les dernières lignes de l'écran, avec son pied (« Enter to … ») : le même texte cité plus haut
 * dans la conversation ne compte pas. null : autre chose à l'écran, ou un écran qu'on ne sait pas lire sans risque.
 * PURE (testée).
 */
export function accountCopyStep(screen: unknown): AccountCopyStep | null {
  if (typeof screen !== 'string') return null;
  const tail = screen.split(/\r?\n/).map((l) => l.trimEnd()).filter((l) => l.trim()).slice(-24);
  const foot = tail.findLastIndex((l) => /\bEnter to (?:confirm|select)\b/i.test(l));
  if (foot < 0) return null;
  const body = tail.slice(0, foot);

  // 2. LA CONFIRMATION : « Copy this session to <compte>? », l'avertissement, puis Continue / Go Back.
  const ask = body.findLastIndex((l) => /^\s*Copy this session to \S.*\?\s*$/.test(l));
  if (ask >= 0 && body.slice(ask + 1).some((l) => /Continuing this conversation in a new account/.test(l))) {
    const account = /Copy this session to (.+)\?\s*$/.exec(body[ask]!)![1]!.trim();
    if (/^Claude Desktop$/i.test(account)) return null;   // un autre dialogue : passer la session à l'application
    const opts = optionsOf(body.slice(body.findIndex((l, i) => i > ask && /^\s*(?:❯\s*)?(?:\d{1,2}\.\s+)?(?:Continue|Go Back)\s*$/.test(l))));
    const target = opts.findIndex((o) => o.label === 'Continue');
    if (target < 0 || !opts.some((o) => o.label === 'Go Back')) return null;
    const key = keyTo(opts, target);
    return key ? { card: 'confirm', account, key } : null;
  }

  // 1. LE CHOIX : « Started as … », puis les options, dont celle qui copie sous le compte actuel (« Continue this
  // session as … » ou « Copy to … and continue », une seule des deux) et « Change login ».
  const started = body.findIndex((l) => /^\s*Started as\s+\S/.test(l));
  if (started < 0) return null;
  const first = body.findIndex((l, i) => i > started && /^\s*(?:❯\s*)?(?:\d{1,2}\.\s+)?(?:Continue this session as\s+\S|Copy to \S.* and continue\s*$|Change login\s*$|Exit\b)/.test(l));
  if (first < 0) return null;
  const opts = optionsOf(body.slice(first)).filter((o) => /^(?:Continue|Copy to|Change login|Exit)\b/.test(o.label));
  if (!opts.some((o) => /^Change login\b/.test(o.label))) return null;
  const copyTo = (label: string): string | null => (/^Continue this session as\s+(.+)$/.exec(label) ?? /^Copy to (.+) and continue$/.exec(label))?.[1]?.trim() || null;
  const target = opts.findIndex((o) => copyTo(o.label));
  if (target < 0 || opts.filter((o) => copyTo(o.label)).length !== 1) return null;
  const key = keyTo(opts, target);
  return key ? { card: 'choose', account: copyTo(opts[target]!.label)!, key } : null;
}

/** Une session de l'état, ce que la passe en lit. */
export interface CopySession { pid: number; sessionId: string; title?: string | null; status: string; startedAt?: number; headless?: boolean }

/** Sessions à relire : celles qui viennent de démarrer, et celles qui attendent. Pure. */
export function copyCandidates(sessions: readonly CopySession[], now: number): CopySession[] {
  return sessions.filter((s) => !s.headless && s.pid > 0
    && (ieq(s.status, 'waiting') || (Number(s.startedAt) > 0 && now - Number(s.startedAt) < FRESH_MS)));
}

export interface CopyIo {
  read(pid: number): Promise<string | null>;
  /** Tape une touche ; rend true si la console l'a reçue. */
  press(pid: number, key: AccountCopyStep['key']): Promise<boolean>;
  log(line: Record<string, unknown>): void;
}

/** La passe : relit l'écran des sessions candidates et y tape la touche suivante du dialogue, une par session. */
export class AccountCopy {
  /** pid → prochaine relecture permise (0 : dès que possible). */
  #nextAt = new Map<number, number>();
  readonly io: CopyIo;
  constructor(io: CopyIo) { this.io = io; }

  async tick(sessions: readonly CopySession[], now: number): Promise<void> {
    const cands = copyCandidates(sessions, now);
    const live = new Set(cands.map((s) => s.pid));
    for (const pid of [...this.#nextAt.keys()]) if (!live.has(pid)) this.#nextAt.delete(pid);
    // À tour de rôle : dans l'ordre de la liste, les premières — déjà reprises, mais encore « fraîches » 15 min —
    // prenaient toutes les places de chaque passe, et les suivantes restaient au dialogue.
    const next = (s: CopySession): number => this.#nextAt.get(s.pid) ?? 0;
    const due = cands.filter((s) => next(s) <= now).sort((a, b) => next(a) - next(b)).slice(0, READS_PER_PASS);
    for (const s of due) {
      this.#nextAt.set(s.pid, now + READ_EVERY_MS);
      const step = accountCopyStep(await this.io.read(s.pid));
      if (!step) continue;
      const ok = await this.io.press(s.pid, step.key);
      this.io.log({ pid: s.pid, sessionId: s.sessionId, title: psString(s.title) || null, code: ok ? 0 : 2, keys: ['#' + step.key], accountCopy: step.card, account: step.account });
      // La touche suivante dès la prochaine passe ; la copie lancée, on lui laisse le temps de s'écrire.
      this.#nextAt.set(s.pid, ok && step.card === 'confirm' && step.key === 'Enter' ? now + COPYING_MS : 0);
    }
  }
}
