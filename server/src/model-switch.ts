// Changement de modèle par /model : Claude Code écrit sa sortie dans le transcript (« Set model to `Opus 5.5` for this
// session only », « Kept model as `Haiku 5.5` »). Sans elle, le modèle affiché restait celui de la dernière réponse,
// donc l'ancien, jusqu'à la réponse suivante.

const SWITCH_RX = /"content":"<local-command-stdout>(?:Set model to|Kept model as) (?:`|\\u001b\[1m)([^`<"\\]+)/;

/** Nom affiché par /model → identifiant : « Opus 5.5 » → « claude-opus-5-5 », « Fable 5.2 (1M context) » →
 *  « claude-fable-5-2[1m] » ; un identifiant déjà complet est gardé tel quel. Inconnu → null. */
export function modelIdFromName(name: string): string | null {
  const s = name.trim();
  if (/^claude-[a-z0-9.\-\[\]]+$/i.test(s)) return s.toLowerCase();
  const m = /^([A-Za-z]+) (\d{1,2})(?:\.(\d{1,2}))?(.*)$/.exec(s);
  if (!m) return null;
  return `claude-${m[1]!.toLowerCase()}-${m[2]}${m[3] ? '-' + m[3] : ''}${/\b1M\b/i.test(m[4]!) ? '[1m]' : ''}`;
}

/** Ligne du transcript : le modèle que /model vient de choisir, ou null si la ligne n'en est pas la sortie. */
export function modelSwitch(line: string): string | null {
  if (!line.startsWith('{"parentUuid"') || !line.includes('"type":"user"') || line.includes('"isSidechain":true')) return null;
  const m = SWITCH_RX.exec(line);
  return m ? modelIdFromName(m[1]!) : null;
}
