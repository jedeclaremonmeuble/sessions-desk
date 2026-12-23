// ATTENTES — le contrat entre le cœur et un module qui fait attendre une session sur quelqu'un d'autre.
//
// Une session peut être au repos parce qu'elle attend la réponse d'une personne, hors de la machine : un message
// envoyé dans une messagerie, un email, une note sur un ticket. Le cœur ne sait ni où la question est partie ni comment
// la réponse revient ; il a seulement besoin de savoir, d'un module qui le sait (`WaitsSource`) :
//   · quelles sessions sont RETENUES (`holding`) — la fermeture automatique ne les ferme pas (auto-close.ts) ;
//   · quoi NOTIFIER (`alerts`, `digests`) — une attente restée sans réponse, un récap à envoyer (watch.ts) ;
//   · le RÉSUMÉ à publier dans l'état, tel quel (`summary`, state.ts) : c'est la page du module qui le lit.
// Les textes des notifications sont ceux du module : le cœur les affiche sans les composer.
//
// Le cœur n'importe aucun module : celui qui assemble le serveur (http.ts) pose la source sur le tableau de bord
// (`Dashboard.waits`) ; plusieurs modules : `joinWaits`. Sans source, ou module éteint : personne n'attend, rien à notifier, pas de résumé.

/** Pourquoi une session est retenue : `open`, elle attend une réponse dans une messagerie ; `note`, toutes ses
 *  attentes sont des notes posées sur un ticket ; `replied`, une réponse est arrivée et ne lui a pas encore été
 *  remise — fermée entre-temps, elle serait rouverte quelques minutes plus tard. */
export type Hold = 'open' | 'note' | 'replied';

/** Une notification d'attente : la session qu'elle concerne (sessionId nul : aucune en particulier, le clic ouvre la
 *  page), son titre, son texte, et qui n'a pas répondu. */
export interface WaitAlert { session: { sessionId: string | null; pid: number }; title: string; text: string; who: string;
  /** Jamais fondue dans la notification groupée : elle ne dit pas « sans réponse » (réponse reçue, non remise). */
  solo?: true }

export interface WaitsSource {
  /** Le résumé du module, publié tel quel dans l'état (champ `teams`) ; null : rien à publier. */
  summary(): unknown;
  /** Le résumé vient de changer d'ici (une action de la page) : le relire à la prochaine demande. */
  forget(): void;
  /** Les sessions retenues, par identifiant de session. */
  holding(): Map<string, Hold>;
  /** Les attentes restées sans réponse à notifier MAINTENANT : chacune n'est rendue qu'une fois. */
  alerts(st: { now: number; sessions: readonly { sessionId: string; pid: number; title?: unknown; name?: unknown; status?: unknown }[] }): WaitAlert[];
  /** Les récaps groupés à notifier maintenant, chacun une seule fois. */
  digests(now: number): { title: string; text: string }[];
}

/** Plusieurs alertes au même tour — les attentes sur ticket arrivent toutes à l'échéance du matin — ⇒ UNE notification,
 * qui les compte et nomme les trois premières ; son clic ouvre la page. Une seule alerte : telle quelle. Pure. */
export function waitAlertsGrouped(list: WaitAlert[]): WaitAlert[] {
  const solo = list.filter((a) => a.solo);
  if (solo.length) return [...waitAlertsGrouped(list.filter((a) => !a.solo)), ...solo];
  if (list.length < 2) return list;
  const short = (s: string) => (s.length > 48 ? s.slice(0, 47) + '…' : s);
  const names = [...new Set(list.map((a) => a.who))];
  const text = names.slice(0, 3).map(short).join(' · ') + (names.length > 3 ? ` · +${names.length - 3}` : '');
  return [{ session: { sessionId: null, pid: 0 }, title: `🔔 ${list.length} attentes restées sans réponse`, text, who: names.join(', ') }];
}

/** Plusieurs modules font attendre des sessions : la source PRINCIPALE garde son résumé (publié sous `teams`), les
 *  autres n'apportent que leurs sessions retenues et leurs notifications. Une session retenue par plusieurs : la
 *  raison de la première source qui la nomme, sauf `replied`, qui l'emporte (une réponse est à remettre). */
export function joinWaits(main: WaitsSource, others: readonly Pick<WaitsSource, 'holding' | 'alerts'>[]): WaitsSource {
  return {
    summary: () => main.summary(),
    forget: () => main.forget(),
    holding: () => {
      const out = new Map(main.holding());
      for (const o of others) for (const [id, h] of o.holding()) if (!out.has(id) || h === 'replied') out.set(id, h);
      return out;
    },
    alerts: (st) => [...main.alerts(st), ...others.flatMap((o) => o.alerts(st))],
    digests: (now) => main.digests(now),
  };
}

/** REMISE EN SOUFFRANCE — une réponse, un message ou une page qu'un veilleur n'arrive pas à remettre à sa session :
 *  premier délai avant de le dire. Les veilleurs passent toutes les deux minutes et remettent d'ordinaire dans la passe. */
export const UNDELIVERED_AFTER_MS = 15 * 60_000;
/** Puis de nouveau à ce rythme, tant qu'elle n'est pas remise. */
export const UNDELIVERED_AGAIN_MS = 2 * 3600_000;

/** Une échéance d'annonce vient-elle d'être franchie ? La première UNDELIVERED_AFTER_MS après `since`, puis une tous
 *  les UNDELIVERED_AGAIN_MS. `prev` : heure de la passe précédente (0 : aucune, rien n'est franchi). Pure. */
export function undeliveredCrossed(since: number, now: number, prev: number): boolean {
  const first = since + UNDELIVERED_AFTER_MS;
  if (!(since > 0) || !(prev > 0) || now < first) return false;
  return prev < first + Math.floor((now - first) / UNDELIVERED_AGAIN_MS) * UNDELIVERED_AGAIN_MS;
}
/** « 20 min », « 3 h » : depuis quand, dans le titre d'une annonce. Pure. */
export const agoText = (ms: number): string => { const min = Math.round(ms / 60_000); return min >= 120 ? `${Math.round(min / 60)} h` : `${min} min`; };
