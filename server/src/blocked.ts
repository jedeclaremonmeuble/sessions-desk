// SESSION EMPÊCHÉE — son dernier tour ne s'est pas terminé par une réponse de l'agent, mais par une erreur de l'API
// que Claude Code a écrite à sa place : limite d'usage atteinte, connexion à refaire, service en panne. La ligne du
// transcript est une réponse « assistant » marquée `isApiErrorMessage`, avec la sorte dans `error`
// (`rate_limit`, `authentication_failed`, `server_error`…). Tant que c'est la dernière réponse, la session ne peut pas
// avancer seule : la page la range à part (« ⛔ Empêchées »), au lieu de la laisser parmi les inactives.
// Fonction PURE.

/** Sorte de l'erreur portée par une ligne « assistant » du transcript, ou null : ce n'est pas une erreur de l'API.
 *  Une sorte que Claude Code ne nomme pas (ou nomme d'un mot inattendu) se lit `unknown`. */
export function apiErrorOf(line: unknown): string | null {
  if (!line || typeof line !== 'object' || (line as { isApiErrorMessage?: unknown }).isApiErrorMessage !== true) return null;
  const e = (line as { error?: unknown }).error;
  return typeof e === 'string' && /^[a-z][a-z_]{0,39}$/.test(e) ? e : 'unknown';
}

/**
 * L'écran montre-t-il le DIALOGUE DE LIMITE D'USAGE de Claude Code (« What do you want to do? » : s'arrêter et
 * attendre, attendre ici puis continuer seule, passer aux crédits d'usage) ? Il ne se ferme jamais seul : une session
 * qui l'affiche reste « en attente d'une réponse » tant que personne n'y touche. Reconnu à sa première option et à son
 * pied (« Esc to cancel »), tous deux dans les dernières lignes de l'écran : le même texte cité plus haut dans la
 * conversation ne compte pas. Échap y vaut « s'arrêter et attendre » : rien n'est dépensé, rien n'est repris. Pure.
 */
export function quotaDialog(screen: unknown): boolean {
  if (typeof screen !== 'string') return false;
  const tail = screen.split(/\r?\n/).map((l) => l.trimEnd()).filter((l) => l.trim()).slice(-8);
  const opt = tail.findIndex((l) => /^\s*(?:❯\s*)?1\.\s+Stop and wait for limit to reset$/.test(l));
  return opt >= 0 && tail.slice(opt + 1).some((l) => /\bEsc to cancel\b/.test(l));
}
