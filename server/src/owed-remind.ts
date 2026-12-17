// RAPPEL D'UNE RÉPONSE ATTENDUE — réglage `delays.notifyOwedAfterMinutes` (0 ou absent : jamais).
//
// Une session au repos dont le dernier message demande quelque chose est « à traiter » tant qu'elle n'est pas lue.
// Une fois lue sans réponse, elle y reste (sauf simple offre), mais rien ne la signale plus. Avec ce réglage,
// le serveur principal notifie (toast, liste, commandes d'événement de sorte `waiting`) quand la réponse est attendue depuis ce délai, compté depuis la fin du tour ou depuis la dernière
// LECTURE de la session : la rouvrir sans répondre fait repartir le délai, et un nouveau rappel suivra.
//
// Pas de rappel pour une réponse écartée à la main (« rien à répondre », owed-off.ts), ni pour une session remise à
// plus tard (snooze.ts : elle a son propre retour). Le rappel part au moment où l'échéance est FRANCHIE entre deux
// passes : rien à garder sur disque, et un redémarrage du serveur ne rejoue pas les rappels déjà partis.
// Fonction PURE.
import type { Session } from './state.ts';
import { ieq } from './util.ts';

/** Les sessions à rappeler à cette passe. `prev` : heure de la passe précédente (0 : première passe, aucun rappel) ;
 *  `seen` : dernière lecture de chaque session ; `dismissed`, `snoozed` : réponses écartées, sessions remises. */
export function owedReminders(sessions: readonly Session[], seen: ReadonlyMap<string, number>, dismissed: ReadonlyMap<string, number>,
    snoozed: ReadonlySet<string>, delayMs: number, prev: number, now: number): Session[] {
  if (!(delayMs > 0) || !(prev > 0)) return [];
  const out: Session[] = [];
  for (const s of sessions) {
    if (s.headless || !ieq(s.status, 'idle') || s.done) continue;                          // non lue : elle est déjà « à traiter »
    if (!('askVerdict' in s) || (s.askVerdict as { v?: boolean } | null)?.v !== true) continue;   // seulement sur un verdict rendu
    if ((s.askVerdict as { offer?: boolean }).offer) continue;                             // simple offre : rien ne t'attend
    if (dismissed.has(s.sessionId) || snoozed.has(s.sessionId)) continue;
    const due = Math.max(Number(s.statusSince || 0), Number(seen.get(s.sessionId) || 0)) + delayMs;
    if (prev < due && due <= now) out.push(s);
  }
  return out;
}
