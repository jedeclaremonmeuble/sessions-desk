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
