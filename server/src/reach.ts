// SESSION QU'ON N'ATTEINT PLUS — deux cas que rien ne disait, et qui laissaient des messages attendre des heures :
//
//  1. DEUX PROCESS POUR UNE MÊME SESSION. Une conversation reprise à la main dans un autre terminal
//     (`claude --resume`) sans fermer l'onglet d'origine : deux fichiers de `~/.claude/sessions` portent alors le même
//     identifiant. Tout ce qui cherche la session par son identifiant (la page, un veilleur) tombe sur l'un des deux,
//     pas forcément celui qu'on peut atteindre ni celui où la personne écrit. Rien ne permet de dire lequel est le
//     bon : on ne choisit pas à sa place, on le dit (`twins` sur chacune des deux lignes, une notification).
//  2. ENVOIS REFUSÉS EN BOUCLE. Un envoi dont le pilote n'atteint pas la console rend le code 2 ; un veilleur qui
//     réessaie toutes les deux minutes peut en accumuler des centaines sans que personne le sache. À partir de
//     UNREACHABLE_AFTER refus de suite, la session porte `unreachable` et une notification part, une fois par série.
//
// Le compte des refus est en mémoire : un redémarrage du serveur l'oublie, et la série suivante le redit.
// Fonctions PURES.
import type { Session } from './state.ts';
import { SendCode } from './driver.ts';
import { T } from './i18n.ts';
import { psString } from './util.ts';

/** Refus de suite à partir desquels une session est dite injoignable. */
export const UNREACHABLE_AFTER = 3;

/** Série en cours d'envois refusés pour console inaccessible : combien, depuis quand, le dernier. */
export interface SendFails { n: number; since: number; at: number }

/** La série après un envoi de code `code` : allongée par un refus « console inaccessible », close (null) par tout
 *  autre code — parti, ou invite non vide : dans les deux cas la console a répondu. */
export function noteSend(prev: SendFails | undefined, code: number, now: number): SendFails | null {
  if (code !== SendCode.Inaccessible) return null;
  return prev ? { n: prev.n + 1, since: prev.since, at: now } : { n: 1, since: now, at: now };
}

/** Par pid, les AUTRES pid qui portent la même session (triés). Seulement les sessions avec terminal qui ont un
 *  identifiant ; un pid sans jumeau n'est pas dans la table. */
export function twinPids(sessions: readonly { pid: number; sessionId: string; headless?: boolean }[]): Map<number, number[]> {
  const by = new Map<string, number[]>();
  for (const s of sessions) {
    if (s.headless || !s.sessionId) continue;
    const l = by.get(s.sessionId); if (l) l.push(Number(s.pid)); else by.set(s.sessionId, [Number(s.pid)]);
  }
  const out = new Map<number, number[]>();
  for (const pids of by.values()) {
    if (pids.length < 2) continue;
    for (const p of pids) out.set(p, pids.filter((x) => x !== p).sort((a, b) => a - b));
  }
  return out;
}

export interface ReachAlert { session: { sessionId: string; pid: number }; title: string; text: string }

/** Ce qu'il faut annoncer à cette passe, et la mémoire de ce qui l'a été (`said` : clé → signature). Un doublon
 *  s'annonce une fois par ensemble de process, une série de refus une fois (sa signature est son heure de début) ;
 *  un cas disparu quitte la mémoire, et se redira s'il revient. */
export function reachAlerts(sessions: readonly Session[], said: ReadonlyMap<string, string>): { alerts: ReachAlert[]; said: Map<string, string> } {
  const alerts: ReachAlert[] = [], next = new Map<string, string>();
  for (const s of sessions) {
    if (s.headless) continue;
    const label = psString(s.title ?? s.name) || psString(s.sessionId).slice(0, 8);
    const twins = Array.isArray(s.twins) ? (s.twins as unknown[]).map(Number).filter((n) => n > 0) : [];
    if (twins.length) {
      const key = `twins|${s.sessionId}`, pids = [Number(s.pid), ...twins].sort((a, b) => a - b), sig = pids.join(',');
      if (!next.has(key)) {   // une annonce par session, pas une par process
        next.set(key, sig);
        if (said.get(key) !== sig) alerts.push({ session: s, title: T(`${label} : ${pids.length} process pour la même session`, `${label}: ${pids.length} processes for the same session`),
          text: T(`Elle tourne dans ${pids.length} terminaux à la fois (pid ${pids.join(', ')}), sans doute après une reprise à la main. Ce qui lui est envoyé peut partir vers celui où tu n'es pas : ferme l'un des deux.`,
            `It runs in ${pids.length} terminals at once (pid ${pids.join(', ')}), probably after a manual resume. What is sent to it may go to the one you are not in: close one of them.`) });
      }
    }
    const u = s.unreachable as { n?: unknown; since?: unknown } | undefined;
    if (u && Number(u.n) >= UNREACHABLE_AFTER) {
      const key = `reach|${s.pid}`, sig = String(Number(u.since) || 0);
      next.set(key, sig);
      if (said.get(key) !== sig) alerts.push({ session: s, title: T(`${label} : console injoignable`, `${label}: console unreachable`),
        text: T(`${Number(u.n)} envois de suite ont été refusés : rien ne lui est remis, ni tes messages ni les réponses qu'elle attend. Regarde son terminal, ou relance-la dans un nouvel onglet.`,
          `${Number(u.n)} sends in a row were refused: nothing reaches it, neither your messages nor the replies it waits for. Look at its terminal, or restart it in a new tab.`) });
    }
  }
  return { alerts, said: next };
}
