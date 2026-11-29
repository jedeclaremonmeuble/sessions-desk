// TICKETS — le connecteur GÉNÉRIQUE vers l'outil de tickets du poste (module « tickets »).
//
// Le cœur sait qu'une session peut parler d'un ticket : il le repère dans ce qu'elle cite, l'écrit, le lie. Ce qui est
// propre à un outil — la forme d'une référence, l'adresse d'un ticket, la commande qui le lit — vient du fichier du
// poste, jamais du code :
//
//   "modules": { "tickets": {
//     "pattern": "ABC-(\\d{4,10})",                  // une référence telle qu'on l'écrit ; 1er groupe = l'identifiant
//     "ref": "ABC-{id}",                             // comment écrire une référence à partir de l'identifiant
//     "url": "https://tickets.example.com/t/{id}",   // l'adresse d'un ticket
//     "label": "Ticket",                             // le nom de l'outil dans la page
//     "lookup": ["python", "C:\\outils\\tickets.py", "ticket", "{id}"]   // lecture seule : JSON du ticket sur stdout
//   } }
//
// Absents : `ref` = le début littéral du motif suivi de {id} (« ABC-\d{4} » → « ABC-{id} ») ; `url` et `label` = les
// anciennes clés ui.ticketUrl (préfixe auquel l'identifiant est collé) et ui.ticketLabel ; `lookup` = l'ancienne clé
// modules.launcher.ticketApi (`python -X utf8 <ticketApi> ticket {id} --max-chars 4000`). Le lanceur et l'étiqueteur
// passent par ce module : ils ne connaissent aucune forme de référence.

import { existsSync } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';

export interface TicketsModule {
  /** Motif d'une référence (sans drapeau ; lu sans égard à la casse). */
  pattern: string;
  /** Gabarit d'une référence : `{id}` y devient l'identifiant. */
  ref: string;
  /** Gabarit de l'adresse d'un ticket ('' : pas de lien). */
  url: string;
  /** Nom de l'outil affiché dans la page ('' : « Ticket »). */
  label: string;
  /** Commande de lecture d'un ticket, `{id}` remplacé ([] : aucune). */
  lookup: string[];
}
/** Ce que la page reçoit : tout sauf la commande (elle ne la lance pas). */
export interface TicketsView { pattern: string; ref: string; url: string; label: string; lookup: boolean }

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null);
const httpUrl = (v: unknown): string => (typeof v === 'string' && /^https?:\/\/[^\s"'<>]+$/i.test(v.trim()) ? v.trim() : '');

/** Un motif n'est gardé que s'il compile et ne matche pas le vide (sinon chaque prompt aurait un « sujet »). PURE. */
export function ticketPattern(v: unknown): string | null {
  if (typeof v !== 'string' || !v || v.length > 200) return null;
  try { return new RegExp(v).test('') ? null : v; } catch { return null; }
}

/** Début LITTÉRAL d'un motif : ce qu'une référence porte toujours avant l'identifiant (« HD-\d{6} » → « HD- »,
 *  « \bABC_(\d+) » → « ABC_ »). S'arrête au premier caractère spécial. PURE. */
export function refPrefixOf(pattern: string): string {
  let s = pattern.replace(/^\^/, '').replace(/^\\b/, '').replace(/^\(\?:/, '');
  let out = '';
  while (s) {
    const esc = /^\\([-_#/:.])/.exec(s);
    if (esc) { out += esc[1]; s = s.slice(2); continue; }
    const lit = /^[A-Za-z0-9_#/:-]/.exec(s);
    if (!lit) break;
    // Une lettre suivie d'un quantificateur ne fait pas partie du préfixe sûr (« AB?C »).
    if (/^[^\\][?*{]/.test(s)) break;
    out += lit[0]; s = s.slice(1);
  }
  return out;
}

/** Commande de lecture : 12 chaînes au plus, sans saut de ligne ni guillemet. PURE. */
function lookupCommand(v: unknown): string[] {
  if (!Array.isArray(v) || !v.length || v.length > 12) return [];
  return v.every((a) => typeof a === 'string' && a.length > 0 && a.length <= 400 && !/[\r\n"]/.test(a)) ? [...v as string[]] : [];
}

/** Le module « tickets » d'après la section `modules.tickets`, avec les anciennes clés en secours : `ui.ticketUrl`,
 *  `ui.ticketLabel`, `modules.launcher.ticketApi` (déjà résolue en chemin absolu, '' : aucune) et son `python`.
 *  Sans motif valable : null (module éteint). PURE. */
export function parseTickets(raw: unknown, legacy: { ui?: unknown; ticketApi?: string; python?: string } = {}): TicketsModule | null {
  const t = obj(raw); const pattern = ticketPattern(t?.pattern); if (!t || !pattern) return null;
  const ui = obj(legacy.ui);
  const rawRef = typeof t.ref === 'string' ? t.ref.trim().slice(0, 60) : '';
  const ref = rawRef.includes('{id}') ? rawRef : refPrefixOf(pattern) + '{id}';
  let url = httpUrl(t.url);
  if (!url) { const old = httpUrl(ui?.ticketUrl); if (old) url = old + '{id}'; }
  else if (!url.includes('{id}')) url += '{id}';
  const lab = typeof t.label === 'string' && t.label.trim() ? t.label : ui?.ticketLabel;
  const label = typeof lab === 'string' ? lab.trim().slice(0, 30) : '';
  let lookup = lookupCommand(t.lookup);
  if (!lookup.length && legacy.ticketApi) lookup = [legacy.python || 'python', '-X', 'utf8', legacy.ticketApi, 'ticket', '{id}', '--max-chars', '4000'];
  return { pattern, ref, url, label, lookup };
}

export const ticketsView = (t: TicketsModule | null): TicketsView | null =>
  t ? { pattern: t.pattern, ref: t.ref, url: t.url, label: t.label, lookup: t.lookup.length > 0 } : null;

const escRx = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Identifiant d'une référence trouvée : le 1er groupe du motif s'il en a un, sinon la référence sans ce que le
 *  gabarit `ref` met autour de `{id}`, sinon la référence entière. PURE. */
export function ticketIdOf(m: RegExpMatchArray | readonly (string | undefined)[], t: Pick<TicketsModule, 'ref'>): string {
  if (m[1] !== undefined && m[1] !== '') return m[1];
  const whole = m[0] ?? '';
  const [pre, post] = t.ref.split('{id}') as [string, string | undefined];
  const r = new RegExp('^' + escRx(pre) + '(.+?)' + escRx(post ?? '') + '$', 'i').exec(whole);
  return r ? r[1]! : whole;
}
/** Identifiants des tickets cités dans un texte, dans l'ordre, sans doublon. PURE. */
export function ticketIdsIn(text: string, t: Pick<TicketsModule, 'pattern' | 'ref'>): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(new RegExp('\\b(?:' + t.pattern + ')(?![0-9A-Za-z])', 'gi'))) {
    const id = ticketIdOf(m, t); if (id && !out.includes(id)) out.push(id);
  }
  return out;
}
/** La référence d'un identifiant (« 123456 » → « ABC-123456 »). PURE. */
export const ticketRef = (id: string, t: Pick<TicketsModule, 'ref'> | null): string => (t ? t.ref.split('{id}').join(id) : id);
/** L'adresse d'un ticket ('' : pas d'adresse configurée). PURE. */
export const ticketUrlOf = (id: string, t: Pick<TicketsModule, 'url'> | null): string => (t && t.url ? t.url.split('{id}').join(encodeURIComponent(id)) : '');
/** Un identifiant que l'on peut passer à une commande. */
export const TICKET_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;
/** La commande de lecture d'un ticket : [programme, ...arguments], `{id}` remplacé ; null : pas de commande ou
 *  identifiant refusé. PURE. */
export function lookupArgs(id: string, t: Pick<TicketsModule, 'lookup'> | null): string[] | null {
  if (!t || !t.lookup.length || !TICKET_ID.test(id)) return null;
  const has = t.lookup.some((a) => a.includes('{id}'));
  const a = t.lookup.map((x) => x.split('{id}').join(id));
  return has ? a : [...a, id];
}
/** Dossier où lancer la commande de lecture : celui du premier argument qui est un fichier en chemin absolu (un script
 *  lit souvent ses voisins), sinon undefined (le dossier du serveur). */
export function lookupCwd(args: readonly string[]): string | undefined {
  const f = args.slice(1).find((a) => isAbsolute(a) && existsSync(a));
  return f ? dirname(f) : undefined;
}
/** Identifiant d'une référence déjà isolée (« ABC-123456 » → « 123456 ») ; la référence telle quelle si le motif ne la
 *  reconnaît pas. PURE. */
export function ticketIdOfRef(ref: string, t: Pick<TicketsModule, 'pattern' | 'ref'>): string {
  const m = new RegExp('^(?:' + t.pattern + ')$', 'i').exec(ref.trim());
  return m ? ticketIdOf(m, t) : ref.trim();
}
