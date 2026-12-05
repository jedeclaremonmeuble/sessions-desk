// APARTÉ « /btw » — une question posée sans interrompre le tour. Claude Code n'en écrit rien dans le transcript : la
// question et sa réponse ne vivent que dans un cadre affiché en bas du terminal, jusqu'à ce qu'on le ferme (Échap).
// Relevé sur Claude Code 2.1.337 :
//
//   ▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔
//     /btw une question plus ancienne          ← les apartés déjà posés restent listés, le dernier est l'actuel
//     /btw la question
//
//       la réponse, en retrait de quatre espaces   ↓   ← flèche au bord droit : la suite est cachée
//
//     ↑/↓ to scroll · ⇧←/→ to browse · c to copy · f to fork · x to clear history · Esc to close
//
// Tant que le cadre est ouvert, l'invite ne reçoit rien. La page lit le cadre à l'écran (parseBtw dans page/app.js) et
// le referme ou le fait défiler par /api/keys ; ici, la règle qui laisse passer ces touches vers une session AU TRAVAIL.

/** Le cadre d'un aparté est-il ouvert en bas de l'écran ? Pied « … Esc to close » sur la dernière ligne écrite, au-dessus
 *  un filet ▔ suivi d'une ligne « /btw ». Le texte « Esc to close » seul ne suffit pas : il peut se lire n'importe où
 *  dans une conversation, et une Échap tapée sur une session au travail arrête son tour. PURE (testée : test/btw.test.ts). */
export function btwOpen(screen: string): boolean {
  const L = String(screen ?? '').split('\n').map((l) => l.replace(/\s+$/, ''));
  let f = L.length - 1;
  while (f >= 0 && !L[f]) f--;
  if (f < 2 || !/(?:^|·)\s*Esc to close$/.test(L[f]!.trim())) return false;
  for (let i = f - 1; i > 0; i--) if (/^▔{8,}$/.test(L[i]!.trim())) return /^\s*\/btw(?:\s|$)/.test(L[i + 1]!);
  return false;
}

/** Touches admises sur l'aparté d'une session au travail : le fermer, faire défiler sa réponse ; et le texte attendu
 *  que la page envoie avec elles (BTW_CLOSE dans page/app.js). Tout autre texte attendu garde la règle ordinaire. */
export const BTW_KEYS = ['Esc', 'Up', 'Down'];
export const BTW_EXPECT = 'Esc to close';
