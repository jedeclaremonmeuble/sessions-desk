// Hooks d'une session : le temps qu'ils ont pris et ceux qui ont échoué, d'après son transcript.
// Claude Code y écrit une ligne par hook exécuté (`attachment` de type `hook_success`, avec la commande et sa durée),
// par hook en erreur sans blocage (`hook_non_blocking_error`, et tout autre type `hook_…error`) et par hook interrompu
// (`hook_cancelled`). Format non documenté : une ligne qui ne se lit pas est ignorée. Le contexte qu'un hook ajoute
// (`hook_additional_context`) n'est pas un événement.
// Lu par /api/indicators (indicators.ts), à partir de l'octet déjà lu : un hook coûte peu, mais avant ET après chaque
// appel d'outil — sur une longue session, c'est du temps de travail qui ne se voit nulle part ailleurs.
// Les sous-agents ont leur propre transcript : leurs hooks ne sont pas comptés ici.

export interface HookRow { event: string; command: string; n: number; ms: number; maxMs: number }
export interface HookError { event: string; command: string; text: string; at: number | null }
export interface HookScan {
  offset: number;
  /** Par événement et commande. */
  by: Map<string, HookRow>;
  /** Les dernières erreurs, la plus récente en dernier ; `errorsN` les compte toutes. */
  errors: HookError[]; errorsN: number; cancelled: number;
}
export const newHooks = (): HookScan => ({ offset: 0, by: new Map(), errors: [], errorsN: 0, cancelled: 0 });

export interface HooksView {
  /** Exécutions réussies et leur durée cumulée. */
  n: number; ms: number;
  /** Les plus coûteux d'abord ; `rowsHidden` autres non listés. */
  rows: HookRow[]; rowsHidden: number;
  cancelled: number;
  /** Les plus récentes d'abord. */
  errors: HookError[]; errorsN: number;
}

export const HOOK_NEEDLE = Buffer.from('"attachment":{"type":"hook_');
const CHUNK = 4 * 1024 * 1024, MAX_LINE = 256 * 1024, MAX_COMMANDS = 200, MAX_ERRORS = 8, MAX_ROWS = 8, MAX_MS = 3600_000;

/** Commande d'un hook telle qu'on la montre : une ligne, sans ce qui suit le « ? » d'une adresse, 160 caractères. */
export function hookCommand(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\x00-\x1f\x7f]+/g, ' ').replace(/(https?:\/\/)[^/\s@]*@/gi, '$1').replace(/(https?:\/\/[^\s?#]+)[?#]\S*/gi, '$1').trim().slice(0, 160);
}
const word = (v: unknown): string => typeof v === 'string' ? v.replace(/[\x00-\x1f\x7f]+/g, ' ').trim().slice(0, 80) : '';

/** Une ligne du transcript dans le relevé. PURE. */
export function applyHookLine(line: string, acc: HookScan): void {
  if (line.length > MAX_LINE) return;
  let a: Record<string, unknown>, at: number | null = null;
  try {
    const j = JSON.parse(line) as { attachment?: unknown; timestamp?: unknown; isSidechain?: unknown };
    if (!j.attachment || typeof j.attachment !== 'object' || Array.isArray(j.attachment) || j.isSidechain === true) return;
    a = j.attachment as Record<string, unknown>;
    const t = typeof j.timestamp === 'string' ? Date.parse(j.timestamp) : NaN;
    if (Number.isFinite(t)) at = t;
  } catch { return; }
  const type = typeof a.type === 'string' ? a.type : '';
  const event = word(a.hookEvent) || word(a.hookName).split(':')[0]!, command = hookCommand(a.command);
  if (type === 'hook_success') {
    const ms = typeof a.durationMs === 'number' && a.durationMs >= 0 && a.durationMs < MAX_MS ? a.durationMs : 0;
    const k = `${event}\0${command}`, row = acc.by.get(k);
    if (row) { row.n++; row.ms += ms; if (ms > row.maxMs) row.maxMs = ms; }
    else if (acc.by.size < MAX_COMMANDS) acc.by.set(k, { event, command, n: 1, ms, maxMs: ms });
  } else if (type === 'hook_cancelled') acc.cancelled++;
  else if (/^hook_.*error/.test(type)) {
    acc.errorsN++;
    const text = hookCommand(a.stderr) || hookCommand(a.stdout) || (typeof a.exitCode === 'number' ? `code ${a.exitCode}` : '');
    acc.errors.push({ event, command, text, at });
    if (acc.errors.length > MAX_ERRORS) acc.errors.shift();
  }
}

/** Relève dans `buf` (lu à l'octet `base`) les lignes de hook, et renvoie l'octet d'où reprendre. Une ligne pas
 *  encore finie est relue à la tranche suivante ; `whole` : `buf` est le fichier entier. PURE. */
export function scanHooks(buf: Buffer, base: number, acc: HookScan, whole = false): number {
  let i = 0;
  for (;;) {
    const at = buf.indexOf(HOOK_NEEDLE, i);
    if (at < 0) break;
    const start = buf.lastIndexOf(10, at) + 1;
    let end = buf.indexOf(10, at);
    if (end < 0) {
      if (!whole && buf.length < CHUNK) return base + Math.max(i, start);   // ligne pas finie : relue en entier
      end = buf.length;
    }
    if (end - start <= MAX_LINE) applyHookLine(buf.toString('utf8', start, end), acc);
    i = Math.min(buf.length, end + 1);
  }
  return base + (whole ? buf.length : Math.max(i, buf.lastIndexOf(10) + 1));
}

/** Ce que /api/indicators rend ; null quand la session n'a aucun hook. PURE. */
export function hooksView(acc: HookScan): HooksView | null {
  const all = [...acc.by.values()].sort((x, y) => y.ms - x.ms || y.n - x.n);
  if (!all.length && !acc.errorsN && !acc.cancelled) return null;
  return { n: all.reduce((s, r) => s + r.n, 0), ms: all.reduce((s, r) => s + r.ms, 0), rows: all.slice(0, MAX_ROWS).map((r) => ({ ...r })), rowsHidden: Math.max(0, all.length - MAX_ROWS),
    cancelled: acc.cancelled, errors: acc.errors.slice().reverse(), errorsN: acc.errorsN };
}
