// « POURQUOI CE STATUT ? » — l'explication de l'état qu'une session OUVERTE montre dans la page, calculée à la demande
// pour la session du détail (`/api/explain?pid=`), jamais dans l'état servi chaque seconde.
// Ce fichier ne lit rien et n'appelle personne : il range ce que le serveur sait DÉJÀ au moment de la demande —
//   · le fichier de session de Claude Code (`status`, `waitingFor`, `statusUpdatedAt`) ;
//   · la correction du « busy » périmé (Dashboard.busyFix) : le hook Stop reçu, la dernière lecture d'écran que la
//     boucle a faite pour cette session et la ligne qui l'a tranchée ;
//   · « à relire » : fin du dernier tour qui compte (quiet.ts) contre la marque « vu » ;
//   · « attend l'utilisateur ? » : le verdict du juge s'il est rendu (asks-judge.ts) et la règle de l'offre en fin
//     de message.
// Il ne relit pas l'écran et ne relance pas le juge : ce qui n'a pas été observé est rendu absent (null), pas deviné.
// L'heuristique `asks()` et le dialogue lu à l'écran vivent dans la page, qui les ajoute elle-même (`whyLines`).
// Les seuils sont ceux de busyFix (state.ts) : les changer là-bas, c'est les changer ici.
import type { AskVerdict } from './asks-judge.ts';
import { endsWithOffer } from './asks-judge.ts';
import { turnEndOf } from './quiet.ts';
import { ieq, psString } from './util.ts';

/** Seuils de Dashboard.busyFix. */
export const HOOK_SETTLE_MS = 1500, SCREEN_AFTER_MS = 30000, IDLE_CONFIRM_MS = 3000;

/** Ce que la boucle garde de sa dernière lecture d'écran pour un « busy » (Dashboard.screenChk). */
export interface ScreenCheck { mark: number; at: number; idleSince: number; read?: 'ok' | 'unreadable'; proof?: string | null }

export interface ExplainInput {
  now: number;
  /** Le fichier `~/.claude/sessions/<pid>.json`, tel que lu. */
  file: Record<string, unknown>;
  /** Dernier hook Stop reçu pour la session (ms), 0 si aucun. */
  stop: number;
  chk: ScreenCheck | null;
  /** Marque « vu » (ms), 0 si jamais vue. */
  seen: number;
  /** Tours sans nouveauté (quiet.ts) ; `known` faux : transcript pas encore lu par la boucle. */
  quiet: { at: number; why: string } | null;
  known: boolean;
  /** Heure de la dernière réponse du transcript (ms), 0 si inconnue : départage un process relancé (turnEndOf). */
  replyAt?: number;
  reply: string | null;
  /** Le juge tourne-t-il sur cette instance ? */
  judge: boolean;
  verdict: AskVerdict | null;
}

/** Où en est la vérification d'un « busy » :
 *  early — trop récent, pas de hook : l'écran n'est pas encore consulté ;
 *  pending — à vérifier, lecture pas encore faite ;
 *  busy — l'écran montre le tour en cours ;
 *  confirm — l'écran est calme, mais depuis moins de 3 s (pas de hook) ;
 *  fixed — corrigé en « au repos ». */
export type BusyCheck = 'early' | 'pending' | 'busy' | 'confirm' | 'fixed';

export interface StatusExplain {
  at: number;
  headless: boolean;
  file: { status: string | null; waitingFor: string | null; updatedAt: number };
  hook: { stopAt: number; afterStatus: boolean };
  /** null : le fichier ne dit pas « busy » (rien à vérifier), ou session sans terminal. */
  busy: { check: BusyCheck; hooked: boolean; screen: { at: number; read: 'ok' | 'unreadable'; proof: string | null; idleSince: number } | null } | null;
  fix: { via: 'hook' | 'screen'; since: number } | null;
  shown: { status: string | null; since: number };
  /** null hors « au repos ». `turnEnd` : fin de tour retenue ; `quiet` : tours sans nouveauté écartés ; `restarted` :
   *  process relancé depuis, sans nouveau tour — la fin de tour est celle de la dernière réponse du transcript. */
  done: { value: boolean; turnEnd: number; seenAt: number; quiet: { at: number; why: string } | null; known: boolean; restarted?: true } | null;
  /** null hors « au repos » / « commande en arrière-plan », ou session sans terminal. */
  ask: { judge: boolean; verdict: { v: boolean; why: string; at: number; offer?: boolean } | null; offer: boolean; hasReply: boolean } | null;
}

/** L'explication, à partir de ce qui est connu. Pure : testée. */
export function explainStatus(i: ExplainInput): StatusExplain {
  const status = psString(i.file.status) || null, mark = Number(i.file.statusUpdatedAt) || 0;
  const headless = Boolean(i.file.entrypoint) && !ieq(psString(i.file.entrypoint), 'cli');
  let busy: StatusExplain['busy'] = null, fix: StatusExplain['fix'] = null;
  if (!headless && ieq(status ?? '', 'busy')) {
    const hooked = i.stop > mark && i.now - i.stop >= HOOK_SETTLE_MS;
    const c = i.chk && i.chk.mark === mark && i.chk.at ? i.chk : null;
    const screen = c ? { at: c.at, read: c.read ?? 'ok', proof: c.proof ?? null, idleSince: c.idleSince } : null;
    let check: BusyCheck;
    if (!hooked && i.now - mark < SCREEN_AFTER_MS) check = 'early';
    else if (!c) check = 'pending';
    else if (!c.idleSince) check = 'busy';
    else if (!hooked && i.now - c.idleSince < IDLE_CONFIRM_MS) check = 'confirm';
    else { check = 'fixed'; fix = { via: hooked ? 'hook' : 'screen', since: hooked ? i.stop : c.idleSince }; }
    busy = { check, hooked, screen: check === 'early' ? null : screen };
  }
  const shown = { status: fix ? 'idle' : status, since: fix ? fix.since : mark };
  const idle = ieq(shown.status ?? '', 'idle'), free = idle || ieq(shown.status ?? '', 'shell');
  const turnEnd = turnEndOf(shown.since, Number(i.file.startedAt) || 0, i.replyAt ?? 0);
  return {
    at: i.now, headless,
    file: { status, waitingFor: psString(i.file.waitingFor) || null, updatedAt: mark },
    hook: { stopAt: i.stop, afterStatus: i.stop > mark },
    busy, fix, shown,
    done: idle ? { value: (i.quiet ? i.quiet.at : turnEnd) > i.seen, turnEnd, seenAt: i.seen, quiet: i.quiet, known: i.known, ...(turnEnd !== shown.since ? { restarted: true as const } : {}) } : null,
    ask: free && !headless ? {
      judge: i.judge, verdict: i.verdict ? { v: i.verdict.v, why: i.verdict.why, at: i.verdict.at, ...(i.verdict.offer ? { offer: true } : {}) } : null,
      offer: endsWithOffer(i.reply), hasReply: Boolean(i.reply && i.reply.trim()),
    } : null,
  };
}
