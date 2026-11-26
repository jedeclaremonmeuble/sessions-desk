// FERMETURE AUTOMATIQUE DES SESSIONS QUI PEUVENT SE FERMER — clé `autoClose` de config.json.
//
//   "autoClose": { "afterMinutes": 30 }
//
// Une session « ✓ peut se fermer » (Actions.closable : au repos, rien à commiter ni à pousser, PR mergée ou branche
// intégrée, aucune tâche programmée) garde son process, et sa mémoire, tant que personne ne la ferme. Avec ce réglage
// le serveur principal la ferme seul, comme le bouton de la page (/exit ; la conversation reste reprenable depuis
// « Fermées »), une fois au repos depuis `afterMinutes`. Le délai repart de la dernière LECTURE (marque « vu » : clic
// sur la session ou sa tuile, « Vu », son onglet au premier plan) : sans cela, ouvrir une question restée non lue plus
// longtemps que le délai la fermait dans les deux secondes, sous les yeux de qui venait la lire.
// Il la laisse ouverte, et la page dit pourquoi, quand :
//   - son dernier message n'a pas été lu et pose une question (ou le juge n'a pas encore rendu son verdict) ;
//   - elle attend une réponse Teams, ou une réponse arrivée ne lui a pas encore été remise ;
//   - une fermeture a déjà été refusée à ce tour (invite non vide…) : jamais retentée avant le tour suivant.
// L'état git doit avoir été relu APRÈS la fin du tour : celui d'avant ne dit rien de ce que le tour a laissé.
// Absente, ou `enabled: false` : rien n'est fermé.
import type { Session } from './state.ts';
import { ieq, psString } from './util.ts';
import { T } from './i18n.ts';

export interface AutoClose { enabled: boolean; afterMinutes: number }
export const NO_AUTO_CLOSE: AutoClose = Object.freeze({ enabled: false, afterMinutes: 30 });
const MAX_MINUTES = 7 * 24 * 60;

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null);

/** Clé `autoClose` : présente ⇒ allumée, sauf `enabled: false` ; délai de 1 minute à 7 jours (30 min par défaut). Pure. */
export function parseAutoClose(raw: unknown): AutoClose {
  const o = obj(obj(raw)?.autoClose); if (!o) return { ...NO_AUTO_CLOSE };
  const m = o.afterMinutes;
  return { enabled: o.enabled !== false, afterMinutes: typeof m === 'number' && Number.isFinite(m) && m >= 1 && m <= MAX_MINUTES ? m : NO_AUTO_CLOSE.afterMinutes };
}

/** Ce qui identifie « cette session, à ce tour » : une fermeture refusée n'est pas retentée avant le tour suivant. */
export const autoCloseKey = (s: Pick<Session, 'sessionId' | 'statusSince'>): string => `${s.sessionId}|${s.statusSince}`;

/** Sessions que Teams retient, d'après le résumé du veilleur : `replied`, une réponse est arrivée et le veilleur ne la
 *  leur a pas encore remise (il attend que la rafale se calme) — fermée entre-temps, elle serait rouverte quelques
 *  minutes plus tard ; sinon `open`, elles attendent une réponse. Pure. */
export function teamsHolding(summary: unknown): Map<string, 'open' | 'replied'> {
  const out = new Map<string, 'open' | 'replied'>();
  const sessions = obj(obj(summary)?.sessions); if (!sessions) return out;
  for (const [sid, list] of Object.entries(sessions)) {
    const st = (Array.isArray(list) ? list : [list]).map((w) => obj(w)?.status);
    if (st.includes('replied')) out.set(sid, 'replied'); else if (st.includes('open')) out.set(sid, 'open');
  }
  return out;
}

/** Ce que le serveur fera d'une session qui peut se fermer : la fermer à `at` (`due` : maintenant), ou la laisser
 *  ouverte (`why`). */
export interface ClosePlan { session: Session; at: number | null; why: string | null; due: boolean }

/** Le sort de chaque session qui peut se fermer (`closable` : la règle de la page, Actions.closable), dans l'ordre des
 *  sessions. `held` : celles que Teams retient (teamsHolding) ; `failed` : refus de fermeture par autoCloseKey ;
 *  `seen` : dernière lecture de chaque session (marque « vu »), d'où le délai repart. Pure. */
export function autoClosePlan(sessions: readonly Session[], rule: AutoClose, closable: (s: Session) => boolean,
    held: ReadonlyMap<string, 'open' | 'replied'>, failed: ReadonlyMap<string, string>, seen: ReadonlyMap<string, number>, now: number): ClosePlan[] {
  if (!rule.enabled) return [];
  const out: ClosePlan[] = [];
  for (const s of sessions) {
    if (s.headless || !ieq(s.status, 'idle') || !closable(s)) continue;
    const stay = (why: string): void => { out.push({ session: s, at: null, why, due: false }); };
    const refused = failed.get(autoCloseKey(s));
    if (refused !== undefined) { stay(refused); continue; }
    const teams = held.get(s.sessionId);
    if (teams) { stay(teams === 'replied' ? T('réponse Teams à lui remettre', 'a Teams reply is about to reach it') : T('attend une réponse Teams', 'awaits a Teams reply')); continue; }
    if (s.done && 'askVerdict' in s && (!s.askVerdict || (s.askVerdict as { v?: boolean }).v)) { stay(T('question non lue', 'unread question')); continue; }
    const since = Number(s.statusSince || 0), at = Math.max(since, Number(seen.get(s.sessionId) || 0)) + rule.afterMinutes * 60_000;
    out.push({ session: s, at, why: null, due: now >= at && Number(s.git?.at || 0) > since });
  }
  return out;
}

/** Pourquoi elle pouvait se fermer, pour la ligne des notifications. */
export function closedBecause(s: Session, rule: AutoClose): string {
  const merged = ieq(psString(s.prInfo?.state), 'MERGED');
  return T(`au repos depuis plus de ${rule.afterMinutes} min, ${merged ? 'PR mergée' : 'branche intégrée'} — reprenable depuis « Fermées »`,
    `idle for more than ${rule.afterMinutes} min, ${merged ? 'PR merged' : 'branch merged'} — reopenable from "Closed"`);
}
