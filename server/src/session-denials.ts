// Outils refusés à une session : ce que ses permissions, un hook, le classifieur ou un contrôle de sécurité ont
// refusé, d'après son transcript. Claude Code écrit le résultat d'un outil refusé comme une ligne `user` qui porte
// `permissionDecision` (`decision: reject`, avec d'où vient le refus) et le texte rendu au modèle (« Permission to use
// Bash … denied by … »). Format non documenté : une ligne qui ne se lit pas est ignorée.
// Un refus explique qu'une session ait contourné, recommencé autrement ou calé — et rien d'autre ne le montre : à
// l'écran, il passe en une ligne. Lu par /api/indicators (indicators.ts), à partir de l'octet déjà lu. Les refus
// opposés à un sous-agent, écrits dans son propre transcript, ne sont pas comptés.

/** D'où vient un refus : une règle de permission, le mode de permission, un hook, le classifieur du mode auto, un
 *  contrôle de sécurité, la personne ; `other` : ce que ce fichier ne connaît pas (le code du refus le dit). */
export type DenialWhy = 'rule' | 'mode' | 'hook' | 'classifier' | 'safety' | 'user' | 'other';
export interface Denial { at: number | null; tool: string; why: DenialWhy; code: string; text: string }
export interface DenialScan {
  offset: number; n: number; by: Map<DenialWhy, number>;
  /** Les derniers refus, le plus récent en dernier. */
  last: Denial[];
}
export const newDenials = (): DenialScan => ({ offset: 0, n: 0, by: new Map(), last: [] });
export interface DenialsView { n: number; by: { why: DenialWhy; n: number }[]; last: Denial[] }

export const DENIAL_NEEDLE = Buffer.from('"permissionDecision":{"decision":"reject"');
const CHUNK = 4 * 1024 * 1024, MAX_LINE = 512 * 1024, MAX_KEPT = 8;
const clean = (v: unknown, max: number): string => typeof v === 'string' ? v.replace(/[\x00-\x1f\x7f]+/g, ' ').trim().slice(0, max) : '';

/** D'où vient le refus, d'après `permissionDecision`. PURE. */
export function denialWhy(pd: Record<string, unknown>): DenialWhy {
  const source = clean(pd.source, 40), type = clean(pd.reasonType, 40), code = clean(pd.reasonCode, 80);
  if (source.startsWith('user')) return 'user';
  if (type === 'hook' || source === 'hook' || code.startsWith('hook:')) return 'hook';
  if (type === 'classifier' || code.startsWith('classifier')) return 'classifier';
  if (type === 'safetyCheck' || code.startsWith('safetyCheck')) return 'safety';
  if (type === 'mode' || code.startsWith('mode:')) return 'mode';
  if (type === 'rule' || type === 'subcommandResults' || code.startsWith('rule:')) return 'rule';
  return 'other';
}

/** Texte rendu au modèle → ce qu'on en montre : sans le préfixe d'erreur ni la consigne générale qui le suit. PURE. */
export function denialText(raw: unknown): string {
  return clean(raw, 2000).replace(/^Error:\s*/, '').replace(/\s*IMPORTANT: You \*may\* attempt[\s\S]*$/, '').slice(0, 240);
}

/** Ligne du transcript → le refus qu'elle porte ; null si elle n'en porte pas (texte cité, sous-agent, accord). PURE. */
export function denialOf(line: string): Denial | null {
  if (line.length > MAX_LINE) return null;
  let o: Record<string, unknown>;
  try { o = JSON.parse(line) as Record<string, unknown>; } catch { return null; }
  const pd = o.permissionDecision;
  if (!pd || typeof pd !== 'object' || Array.isArray(pd) || (pd as Record<string, unknown>).decision !== 'reject' || o.isSidechain === true) return null;
  const content = (o.message as { content?: unknown } | undefined)?.content;
  const result = Array.isArray(content) ? content.find((b) => b && typeof b === 'object' && (b as { type?: unknown }).type === 'tool_result') as { content?: unknown } | undefined : undefined;
  const said = typeof result?.content === 'string' ? result.content : Array.isArray(result?.content) ? (result.content.find((b) => b && typeof b === 'object' && typeof (b as { text?: unknown }).text === 'string') as { text?: string } | undefined)?.text : undefined;
  const text = denialText(said ?? o.toolUseResult);
  const t = typeof o.timestamp === 'string' ? Date.parse(o.timestamp) : NaN;
  return { at: Number.isFinite(t) ? t : null, tool: /^Permission to use ([A-Za-z0-9_.:-]{1,80})/.exec(text)?.[1] ?? '', why: denialWhy(pd as Record<string, unknown>), code: clean((pd as Record<string, unknown>).reasonCode, 80), text };
}

/** Relève dans `buf` (lu à l'octet `base`) les refus, et renvoie l'octet d'où reprendre. Une ligne pas encore finie
 *  est relue à la tranche suivante ; `whole` : `buf` est le fichier entier. PURE. */
export function scanDenials(buf: Buffer, base: number, acc: DenialScan, whole = false): number {
  let i = 0;
  for (;;) {
    const at = buf.indexOf(DENIAL_NEEDLE, i);
    if (at < 0) break;
    const start = buf.lastIndexOf(10, at) + 1;
    let end = buf.indexOf(10, at);
    if (end < 0) {
      if (!whole && buf.length < CHUNK) return base + Math.max(i, start);   // ligne pas finie : relue en entier
      end = buf.length;
    }
    const d = end - start <= MAX_LINE ? denialOf(buf.toString('utf8', start, end)) : null;
    if (d) {
      acc.n++; acc.by.set(d.why, (acc.by.get(d.why) ?? 0) + 1);
      acc.last.push(d);
      if (acc.last.length > MAX_KEPT) acc.last.shift();
    }
    i = Math.min(buf.length, end + 1);
  }
  return base + (whole ? buf.length : Math.max(i, buf.lastIndexOf(10) + 1));
}

/** Ce que /api/indicators rend : les plus récents d'abord ; null sans refus. PURE. */
export function denialsView(acc: DenialScan): DenialsView | null {
  return acc.n ? { n: acc.n, by: [...acc.by].map(([why, n]) => ({ why, n })).sort((x, y) => y.n - x.n || x.why.localeCompare(y.why)), last: acc.last.slice().reverse() } : null;
}
