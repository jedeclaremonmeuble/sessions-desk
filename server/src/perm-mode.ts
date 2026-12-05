// MODE DE PERMISSION À L'ÉCRAN — Maj+Tab, dans le terminal de Claude Code, fait tourner le mode (normal → modifications
// acceptées → plan…) ; le pied de l'invite le dit : « ⏵⏵ accept edits on (shift+tab to cycle) », « ⏸ plan mode on »…
// Rien dans le pied : le mode normal. La page tape Maj+Tab (Actions.cycleMode) puis relit ce pied pour dire où en est
// la session. Mêmes noms que `permissionMode` du transcript (state.ts, permTag de la page).

const MODES: [RegExp, string][] = [
  [/\bplan mode on\b/i, 'plan'],
  [/\baccept edits on\b/i, 'acceptEdits'],
  [/\bbypass permissions on\b/i, 'bypassPermissions'],
  [/\bauto mode on\b/i, 'auto'],
  [/\bdon'?t ask mode on\b/i, 'dontAsk'],
];

/** Le mode que montre le pied de l'écran (ses dernières lignes non vides) ; 'default' quand il n'en montre aucun. PURE. */
export function screenMode(text: string | null): string {
  if (!text) return 'default';
  const foot = text.split('\n').filter((x) => x.trim()).slice(-8).join('\n');
  for (const [rx, mode] of MODES) if (rx.test(foot)) return mode;
  return 'default';
}
