// SESSION EMPÊCHÉE — son dernier tour ne s'est pas terminé par une réponse de l'agent, mais par une erreur de l'API
// que Claude Code a écrite à sa place : limite d'usage atteinte, connexion à refaire, service en panne. La ligne du
// transcript est une réponse « assistant » marquée `isApiErrorMessage`, avec la sorte dans `error`
// (`rate_limit`, `authentication_failed`, `server_error`…). Tant que c'est la dernière réponse, la session ne peut pas
// avancer seule : la page la range à part (« ⛔ Empêchées »), au lieu de la laisser parmi les inactives.
// CONTEXTE TROP LONG : ces erreurs-là portent toutes la sorte `invalid_request`, et c'est leur texte qui les distingue.
// Il commence par « Prompt is too long » (Claude Code les reconnaît lui-même à ce début) ; depuis la 2.1.336, quand la
// compaction automatique a renoncé, il se poursuit par « · automatic compaction failed: <cause> ». On en fait deux
// sortes à nous, `prompt_too_long` et `compaction_failed` : renvoyer le même message échouerait de la même façon.
// Fonctions PURES.

const TOO_LONG = 'Prompt is too long', GAVE_UP = /^Prompt is too long\s*\u00b7\s*automatic compaction failed\b/;
/** Texte d'une ligne « assistant » qui commence par « Prompt is too long », ou null. */
function tooLongText(line: object): string | null {
  const content = (line as { message?: { content?: unknown } }).message?.content;
  if (!Array.isArray(content)) return null;
  for (const b of content) {
    const t = b && typeof b === 'object' && (b as { type?: unknown }).type === 'text' ? (b as { text?: unknown }).text : null;
    if (typeof t === 'string' && t.startsWith(TOO_LONG)) return t;
  }
  return null;
}

/** Sorte de l'erreur portée par une ligne « assistant » du transcript, ou null : ce n'est pas une erreur de l'API.
 *  Une sorte que Claude Code ne nomme pas (ou nomme d'un mot inattendu) se lit `unknown`. Un contexte trop long se
 *  lit `prompt_too_long`, ou `compaction_failed` quand le texte dit que la compaction automatique a renoncé. */
export function apiErrorOf(line: unknown): string | null {
  if (!line || typeof line !== 'object' || (line as { isApiErrorMessage?: unknown }).isApiErrorMessage !== true) return null;
  const long = tooLongText(line);
  if (long !== null) return GAVE_UP.test(long) ? 'compaction_failed' : 'prompt_too_long';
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
