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
//     "lookup": ["python", "C:\\outils\\tickets.py", "ticket", "{id}"],  // lecture seule : JSON du ticket sur stdout
//     "done": ["Résolu", "Clos"]                     // les états qui valent « fini » : un point qui attend ce ticket est annoncé
//   } }
//
// Absents : `ref` = le début littéral du motif suivi de {id} (« ABC-\d{4} » → « ABC-{id} ») ; `url` : pas de lien ;
// `label` : « Ticket » ; `lookup` : aucun ticket n'est lu ; `done` : aucun état ne vaut « fini ». Le lanceur et l'étiqueteur passent par ce module : ils ne
// connaissent aucune forme de référence.
//
// ── LE CONTRAT DE LECTURE. `lookup` imprime sur sa sortie standard UN objet JSON (UTF-8), et sort avec un code non nul
// quand le ticket est introuvable ou illisible. Aucun nom d'outil : un poste dont l'outil répond autrement place un
// adaptateur entre les deux (un script du poste, hors de ce dépôt). Seul `id` est requis ; un champ absent ou nul ne
// s'affiche pas.
//
//   { "id": 111111,                          // l'identifiant demandé
//     "title": "…", "description": "…",      // texte brut, paragraphes séparés par une ligne vide
//     "requester": "MARTIN Camille",         // qui a ouvert le ticket, tel qu'on l'affiche
//     "assignee": "…", "createdAt": "2026-11-19T12:52:00",
//     "status": "…", "priority": "…", "kind": "…", "domain": "…", "severity": "…",   // libellés de l'outil, affichés tels quels
//     "clients": 1,                          // nombre de clients liés
//     "teamsUrl": "https://teams.microsoft.com/…",   // le fil de discussion du ticket, s'il en a un
//     "questionsUrl": "https://teams.microsoft.com/…",   // le fil où ses questions en attente sont posées, s'il en a un
//     "prs": ["https://github.com/org/depot/pull/42"],   // les PR liées au ticket ; une mergée le dit livré
//     "people": [ { "name": "MARTIN Camille", "role": "requester" } ],   // qui le ticket concerne : `requester` (l'a
//                                            // ouvert), `owner` (répond de son domaine), `follower` (le suit)
//     "exchanges": [ {                       // les échanges, dans n'importe quel ordre
//       "id": 1, "type": "…", "date": "2026-11-19T13:00:00", "author": "…", "text": "…",
//       "requester": true,                   // écrit par le demandeur
//       "teams": false,                      // arrivé par le fil de discussion
//       "draft": false,                      // un brouillon n'est pas montré
//       "files": 0                           // nombre de pièces jointes
//     } ] }
//
// Le détail d'une demande du lanceur lit tout (launcher.ts, `hdSummary`) ; l'étiqueteur ne lit que `title`, `domain`, `requester`, `assignee` et `people`.
// Les `owner` de `people` s'affichent comme responsables du domaine : dans le détail d'une demande, et en puce sur la
// carte de la session (à côté de la puce « responsable », qui est l'assigné du ticket).

import { existsSync } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';

/** Un échange d'un ticket, tel que le contrat de lecture l'écrit. */
export interface TicketExchange { id?: number | null; type?: string | null; date?: string | null; author?: string | null; text?: string | null;
  requester?: boolean; teams?: boolean; draft?: boolean; files?: number }
/** Une personne que le ticket concerne : qui l'a ouvert, qui répond de son domaine, qui le suit. */
export interface TicketPerson { name: string; role: 'requester' | 'owner' | 'follower' }
/** `people` du contrat de lecture, nettoyé : noms non vides (60 caractères), sans doublon, 12 personnes au plus ; un
 *  rôle inconnu vaut `follower`. null : personne. PURE. */
export function ticketPeople(raw: unknown): TicketPerson[] | null {
  const out: TicketPerson[] = [], seen = new Set<string>();
  for (const x of Array.isArray(raw) ? raw : []) {
    const p = obj(x); if (!p || typeof p.name !== 'string') continue;
    const name = p.name.replace(/\s+/g, ' ').trim().slice(0, 60), k = name.toLowerCase();
    if (!name || seen.has(k) || out.length >= 12) continue;
    seen.add(k); out.push({ name, role: p.role === 'requester' || p.role === 'owner' ? p.role : 'follower' });
  }
  return out.length ? out : null;
}
/** Un ticket, tel que le contrat de lecture l'écrit (voir l'en-tête du fichier). */
export interface TicketDoc { id: number | string; title?: string | null; description?: string | null; requester?: string | null; assignee?: string | null;
  createdAt?: string | null; prs?: string[] | null; status?: string | null; priority?: string | null; kind?: string | null; domain?: string | null; severity?: string | null;
  clients?: number; teamsUrl?: string | null; questionsUrl?: string | null; people?: TicketPerson[] | null; exchanges?: TicketExchange[] }

/** La réponse de la commande de lecture : l'objet du contrat, ou null si ce n'en est pas un. Les champs ne sont pas
 *  validés ici : chaque lecteur garde ce qu'il affiche. PURE. */
export function ticketDoc(j: unknown): Record<string, unknown> | null { return obj(j); }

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
  /** Les états (`status` du contrat de lecture) qui valent « fini » sur ce poste ([] : aucun n'est tenu pour tel) :
   *  un point qui attend un ticket est annoncé quand celui-ci y arrive (point-tickets.ts). */
  done: string[];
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

/** États « finis » : 20 libellés au plus, 60 caractères, sans doublon (casse ignorée). PURE. */
function doneStatuses(v: unknown): string[] {
  const out: string[] = [];
  for (const x of Array.isArray(v) ? v : []) {
    const s = typeof x === 'string' ? x.replace(/\s+/g, ' ').trim().slice(0, 60) : '';
    if (s && out.length < 20 && !out.some((o) => o.toLowerCase() === s.toLowerCase())) out.push(s);
  }
  return out;
}

/** Le module « tickets » d'après la section `modules.tickets`. Sans motif valable : null (module éteint). PURE. */
export function parseTickets(raw: unknown): TicketsModule | null {
  const t = obj(raw); const pattern = ticketPattern(t?.pattern); if (!t || !pattern) return null;
  const rawRef = typeof t.ref === 'string' ? t.ref.trim().slice(0, 60) : '';
  const ref = rawRef.includes('{id}') ? rawRef : refPrefixOf(pattern) + '{id}';
  let url = httpUrl(t.url);
  if (url && !url.includes('{id}')) url += '{id}';
  const label = typeof t.label === 'string' ? t.label.trim().slice(0, 30) : '';
  return { pattern, ref, url, label, lookup: lookupCommand(t.lookup), done: doneStatuses(t.done) };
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
/** Sujet ACTUEL d'une session : la dernière référence citée dans ses messages tapés, en majuscules ; null si aucune,
 *  ou si elle est déjà dans le premier message (pas de changement de sujet). Un message `foreign` (tapé par une autre
 *  session) ne compte pas : une consigne diffusée qui cite un ticket en exemple n'est pas le sujet de celle qui la
 *  reçoit. PURE. */
export function topicTicket(prompts: readonly { text: string; foreign?: boolean }[], pattern: string): string | null {
  for (let i = prompts.length - 1; i >= 0; i--) {
    if (prompts[i]!.foreign) continue;
    const ms = [...prompts[i]!.text.matchAll(new RegExp('\\b(?:' + pattern + ')\\b', 'gi'))];
    if (!ms.length) continue;
    const hd = ms[ms.length - 1]![0]!.toUpperCase();
    return new RegExp('\\b' + escRx(hd) + '\\b', 'i').test(prompts[0]!.text) ? null : hd;
  }
  return null;
}
/** Le ticket de DÉPART d'une session : la référence que cite son premier message, quand il n'en cite qu'une et qu'il n'a
 *  pas été tapé par une autre session (`foreign`) ; null sinon. PURE. */
export function openingTicket(prompts: readonly { text: string; foreign?: boolean }[], pattern: string): string | null {
  const p = prompts[0]; if (!p || p.foreign) return null;
  const ids = new Set([...p.text.matchAll(new RegExp('\\b(?:' + pattern + ')\\b', 'gi'))].map((m) => m[0].toUpperCase()));
  return ids.size === 1 ? [...ids][0]! : null;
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
