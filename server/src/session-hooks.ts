// Hooks d'une session : le temps qu'ils ont pris et ceux qui ont échoué, d'après son transcript.
// Claude Code y écrit une ligne par hook exécuté (`attachment` de type `hook_success`, avec la commande et sa durée),
// par hook en erreur sans blocage (`hook_non_blocking_error`, et tout autre type `hook_…error`) et par hook interrompu
// (`hook_cancelled`). Format non documenté : une ligne qui ne se lit pas est ignorée. Le contexte qu'un hook ajoute
// (`hook_additional_context`) n'est pas un événement.
// Lu par /api/indicators (indicators.ts), à partir de l'octet déjà lu : un hook coûte peu, mais avant ET après chaque
// appel d'outil — sur une longue session, c'est du temps de travail qui ne se voit nulle part ailleurs.
// Les sous-agents ont leur propre transcript : leurs hooks ne sont pas comptés dans le relevé d'UNE session.
// Le relevé du POSTE (machineHooksView, rendu par /api/consumption) les compte : il replie les mêmes lignes par heure,
// pour tous les transcripts récents, sous-agents compris, pendant la lecture de la consommation (consumption.ts).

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

/** Ce qu'une ligne de hook dit : exécuté (`ok`, avec sa durée), en erreur, ou interrompu. */
export interface HookEvent { kind: 'ok' | 'error' | 'cancelled'; event: string; command: string; ms: number; text: string; at: number | null }
/** Ligne du transcript → l'événement de hook qu'elle porte ; null si elle n'en porte pas. `sidechain` : compter aussi
 *  les lignes d'un sous-agent. PURE. */
export function hookEventOf(line: string, sidechain = false): HookEvent | null {
  if (line.length > MAX_LINE) return null;
  let a: Record<string, unknown>, at: number | null = null;
  try {
    const j = JSON.parse(line) as { attachment?: unknown; timestamp?: unknown; isSidechain?: unknown };
    if (!j.attachment || typeof j.attachment !== 'object' || Array.isArray(j.attachment) || (!sidechain && j.isSidechain === true)) return null;
    a = j.attachment as Record<string, unknown>;
    const t = typeof j.timestamp === 'string' ? Date.parse(j.timestamp) : NaN;
    if (Number.isFinite(t)) at = t;
  } catch { return null; }
  const type = typeof a.type === 'string' ? a.type : '';
  const event = word(a.hookEvent) || word(a.hookName).split(':')[0]!, command = hookCommand(a.command);
  if (type === 'hook_success') return { kind: 'ok', event, command, ms: typeof a.durationMs === 'number' && a.durationMs >= 0 && a.durationMs < MAX_MS ? a.durationMs : 0, text: '', at };
  if (type === 'hook_cancelled') return { kind: 'cancelled', event, command, ms: 0, text: '', at };
  if (/^hook_.*error/.test(type)) return { kind: 'error', event, command, ms: 0, at, text: hookCommand(a.stderr) || hookCommand(a.stdout) || (typeof a.exitCode === 'number' ? `code ${a.exitCode}` : '') };
  return null;
}
function addRow(by: Map<string, HookRow>, e: HookEvent): void {
  const k = `${e.event}\0${e.command}`, row = by.get(k);
  if (row) { row.n++; row.ms += e.ms; if (e.ms > row.maxMs) row.maxMs = e.ms; }
  else if (by.size < MAX_COMMANDS) by.set(k, { event: e.event, command: e.command, n: 1, ms: e.ms, maxMs: e.ms });
}

/** Une ligne du transcript dans le relevé. PURE. */
export function applyHookLine(line: string, acc: HookScan): void {
  const e = hookEventOf(line);
  if (!e) return;
  if (e.kind === 'ok') addRow(acc.by, e);
  else if (e.kind === 'cancelled') acc.cancelled++;
  else {
    acc.errorsN++;
    acc.errors.push({ event: e.event, command: e.command, text: e.text, at: e.at });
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

// ───── Relevé du poste ─────
const HOUR = 3600e3;
/** Hooks d'un transcript, repliés par heure. */
export interface HookHour { by: Map<string, HookRow>; cancelled: number; errorsN: number }
export interface HookHours { hours: Map<number, HookHour>; errors: HookError[] }
export const newHookHours = (): HookHours => ({ hours: new Map(), errors: [] });

/** Une ligne du transcript dans le relevé par heure, sous-agents compris ; une ligne sans heure ne compte pas. PURE. */
export function applyHookHour(line: string, f: HookHours): void {
  const e = hookEventOf(line, true);
  if (!e || e.at === null) return;
  const h = Math.floor(e.at / HOUR);
  let c = f.hours.get(h);
  if (!c) { c = { by: new Map(), cancelled: 0, errorsN: 0 }; f.hours.set(h, c); }
  if (e.kind === 'ok') addRow(c.by, e);
  else if (e.kind === 'cancelled') c.cancelled++;
  else {
    c.errorsN++;
    f.errors.push({ event: e.event, command: e.command, text: e.text, at: e.at });
    if (f.errors.length > MAX_ERRORS) f.errors.shift();
  }
}
/** Oublie les heures d'avant `floor` (numéro d'heure). */
export function pruneHookHours(f: HookHours, floor: number): void {
  for (const h of f.hours.keys()) if (h < floor) f.hours.delete(h);
  if (f.errors.length) f.errors = f.errors.filter((e) => e.at !== null && e.at >= floor * HOUR);
}

export interface MachineHooks {
  from: number; to: number;
  /** Exécutions réussies et leur durée cumulée sur la fenêtre ; `day` : sur les dernières 24 heures. */
  n: number; ms: number; day: { n: number; ms: number };
  /** Les plus coûteux d'abord ; `rowsHidden` autres non listés. */
  rows: HookRow[]; rowsHidden: number;
  cancelled: number; errorsN: number;
  /** Les plus récentes d'abord, avec la session qui les porte. */
  errors: (HookError & { sid: string })[];
}
/** Les hooks de tous les transcripts lus, sur les `windowMs` qui précèdent `now` (à l'heure près) ; null quand aucun
 *  hook n'a tourné. PURE. */
export function machineHooksView(files: Iterable<{ sid: string; hooks: HookHours }>, now: number, windowMs = 7 * 24 * HOUR): MachineHooks | null {
  const from = now - windowMs, first = Math.floor(from / HOUR), dayFirst = Math.floor((now - 24 * HOUR) / HOUR);
  const by = new Map<string, HookRow>(), day = { n: 0, ms: 0 }, errors: (HookError & { sid: string })[] = [];
  let cancelled = 0, errorsN = 0;
  for (const f of files) {
    for (const [h, c] of f.hooks.hours) {
      if (h < first) continue;
      cancelled += c.cancelled; errorsN += c.errorsN;
      for (const [k, r] of c.by) {
        const row = by.get(k);
        if (row) { row.n += r.n; row.ms += r.ms; if (r.maxMs > row.maxMs) row.maxMs = r.maxMs; } else by.set(k, { ...r });
        if (h >= dayFirst) { day.n += r.n; day.ms += r.ms; }
      }
    }
    for (const e of f.hooks.errors) if (e.at !== null && e.at >= from) errors.push({ ...e, sid: f.sid });
  }
  const all = [...by.values()].sort((x, y) => y.ms - x.ms || y.n - x.n);
  if (!all.length && !errorsN && !cancelled) return null;
  errors.sort((x, y) => (y.at ?? 0) - (x.at ?? 0));
  return { from, to: now, n: all.reduce((s, r) => s + r.n, 0), ms: all.reduce((s, r) => s + r.ms, 0), day, rows: all.slice(0, MAX_ROWS), rowsHidden: Math.max(0, all.length - MAX_ROWS),
    cancelled, errorsN, errors: errors.slice(0, MAX_ERRORS) };
}
