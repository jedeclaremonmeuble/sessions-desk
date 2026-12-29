// LES POINTS D'UNE SESSION — ce qu'elle laisse à la personne et qui ne doit pas se perdre avec son dernier message.
// Un seul magasin, une seule route (POST /api/point), un seul champ de l'état (`points` sur la session), trois natures :
//   - `todo`    : un point RESTÉ OUVERT, remis à plus tard à la fin d'un message (« il reste à re-vérifier la fiche… »,
//                 « relancer la carte quand le ticket sera fini »). LU dans le message par un petit modèle ;
//   - `note`    : un point D'ATTENTION que la session DÉCLARE en livrant (`sd caveat`, sd.ts) — une limite ou un coût
//                 connu, que la personne doit avoir vu avant d'agir ;
//   - `default` : une décision que la session a prise seule faute de réponse, déclarée de même (`sd caveat --default`).
// D'où vient un point (`from`) : `model` (lu) ou `session` (déclaré). Le modèle ne voit et ne ferme que les `todo` ;
// un point déclaré n'est fermé que par la personne (vu, confirmé) ou retiré par la session.
// Tant qu'un point est ouvert, la session n'est pas fermée seule (auto-close.ts) ; une passation les déplace.
//
// POINTS RESTÉS OUVERTS. Ces points ne vivaient que dans le texte : le juge « attend l'utilisateur ? » les range
// « personne » (un reste mentionné pour plus tard), la session passe au repos, et la personne devait les retrouver
// et les retaper.
// À la fin d'un tour, un petit modèle lit le dernier message et la liste déjà notée : il rend les points NOUVEAUX et
// ceux que le message dit FAITS. Un point dont le message ne parle plus RESTE ouvert : seuls le modèle (« fait ») et
// la personne (cocher, abandonner sur la page) le ferment. Un appel par (session, message), comme le juge, sur le
// serveur en écriture seulement, hors --no-background.
//
// DOUBLONS. Le modèle note parfois deux fois le même reste avec d'autres mots (« Donner un avis… », « Donner son
// avis… ») : la consigne « pas déjà dans <ouverts>, même reformulés » ne suffit pas toujours. Une seconde passe
// (`dedupe`) relit la liste des points restés ouverts d'une session chaque fois qu'elle change, et demande au même
// petit modèle lesquels disent la même action. Un doublon n'est PAS fermé : il porte `dup`, l'identifiant du point
// qu'il répète. La page n'en fait qu'une ligne (pointsMerge), et dire fait l'un ferme les autres. Un rapprochement
// faux ne perd donc rien : les points restent dans le magasin.
import { createHash } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { AwaitView, Awaiting } from './point-tickets.ts';

export type PointKind = 'todo' | 'note' | 'default';
/** `done`, `dropped` : un point resté ouvert, fait ou abandonné (un point déclaré : retiré) ; `seen`, `confirmed` : un
 *  point déclaré dont la personne a pris connaissance, ou dont elle a confirmé le choix par défaut. */
export type PointState = 'open' | 'done' | 'dropped' | 'seen' | 'confirmed';
export type PointClose = Exclude<PointState, 'open'>;
/** `kind` absent : `todo` ; `wait` : ce dont le point dépend, quand le message le dit (« fin du ticket … ») ;
 *  `ticket` : la référence que la session a donnée en le déclarant ; `from` absent : `model` ; `by` : qui l'a fermé ;
 *  `dup` : le point resté ouvert que celui-ci répète, d'après le modèle (`dedupe`). */
export interface OpenPoint { id: string; kind?: PointKind; text: string; wait: string; ticket?: string; dup?: string; since: number; from?: 'model' | 'session'; state: PointState; closedAt?: number; by?: 'model' | 'user' | 'session' }
/** Ce que l'état porte d'un point. `kind` absent : `todo` ; `state` : seulement pour un point déclaré déjà vu ou
 *  confirmé, que la page garde lisible quelques jours. */
export interface PointView { id: string; kind?: 'note' | 'default'; text: string; wait: string; ticket?: string; since: number; state?: 'seen' | 'confirmed';
  /** Le point resté ouvert que celui-ci répète : la page les montre sur une seule ligne. */
  dup?: string;
  /** Le ticket que ce point resté ouvert attend, et son état (point-tickets.ts) : absent quand il n'en attend aucun. */
  awaits?: AwaitView }
export interface PointsAnswer { done: number[]; fresh: { text: string; wait: string }[] }

export const POINTS_PROMPT_VERSION = 1;
/** Fin du message lue par le modèle : une liste de restes vient en fin de compte rendu, mais pas dans ses 900 derniers caractères seulement. */
export const MESSAGE_MAX = 6000;
/** Points ouverts gardés par session : au-delà, les plus anciens tombent. */
export const OPEN_MAX = 12;
const TEXT_MAX = 200, WAIT_MAX = 120, CLOSED_KEEP = 20;
/** Texte d'un point déclaré : une ou deux phrases. */
export const DECLARED_TEXT_MAX = 600;
/** Points déclarés encore ouverts par session : au-delà, la déclaration est refusée (un point à lire ne tombe pas seul). */
export const DECLARED_MAX = 12;
/** Un point déclaré reste lisible sur la page ce temps-là après avoir été vu. */
export const SEEN_KEEP_MS = 7 * 24 * 3600e3;

const clean = (s: string): string => s.replace(/<\/?(message|ouverts)>/gi, '');
export const kindOf = (p: Pick<OpenPoint, 'kind'>): PointKind => (p.kind === 'note' || p.kind === 'default' ? p.kind : 'todo');
/** Les points encore ouverts, toutes natures. */
export const openOf = (points: readonly OpenPoint[]): OpenPoint[] => points.filter((p) => p.state === 'open');
/** Les points restés ouverts : ceux que le modèle lit, numérote et peut fermer. */
export const todosOf = (points: readonly OpenPoint[]): OpenPoint[] => points.filter((p) => p.state === 'open' && kindOf(p) === 'todo');

/** Question posée au modèle. Pure : testée. */
export function pointsPrompt(message: string, open: readonly OpenPoint[]): string {
  return [
    'Tu tiens la liste des points restés ouverts d\'une session de travail entre un assistant de code et son utilisateur.',
    'Entre les balises <message>, le dernier message de l\'assistant. Entre <ouverts>, les points déjà notés, numérotés (parfois aucun).',
    'Un POINT OUVERT est une action concrète que le message remet à PLUS TARD : une vérification à refaire, une relance,',
    'une suite à donner quand autre chose sera fini, un reste annoncé (« il reste… », « à re-vérifier », « à faire plus tard »,',
    '« quand X aura fini… », « non traité dans cette PR »).',
    'Il peut être à faire par l\'assistant ou par l\'utilisateur (« ton test à l\'écran reste nécessaire »).',
    'N\'en sont PAS :',
    '- ce qui a été fait dans ce message ;',
    '- ce que le message demande MAINTENANT à l\'utilisateur : une question, un go, un accord, un choix entre des options, un mot',
    '  à taper (« dis-moi… », « sur ton go, je… », « ce qui attend ton go ») — même présenté comme un reste, et même si',
    '  l\'action suivra ce go ;',
    '- ce que l\'assistant poursuit de lui-même sans qu\'on le relance : une commande, un build, des tests, une surveillance ou',
    '  un sous-agent en cours, un rappel programmé (« je reprends dès que… », « je serai notifié », « j\'enchaîne ») ;',
    '- la réponse attendue d\'une personne à une question déjà posée, et ce qu\'il faudra en faire à son arrivée ;',
    '- un conseil général, un risque ou une remarque sans action précise ; une limite connue que personne ne compte lever.',
    '"nouveaux" : les points ouverts du message qui ne sont pas déjà dans <ouverts>, même reformulés. Pour chacun,',
    '"texte" : l\'action à l\'infinitif, compréhensible seule, 20 mots au plus, ses identifiants recopiés tels quels (numéros,',
    'tickets, noms), dans la langue du message ; "attend" : ce dont elle dépend si le message le dit (« fin du ticket',
    'HD-111111 »), sinon "".',
    '"faits" : les numéros de <ouverts> dont le message dit EXPLICITEMENT que l\'action a été faite, vérifiée, ou qu\'elle n\'a',
    'plus lieu d\'être. Un point dont le message ne parle pas reste ouvert ; un point reporté, rappelé, programmé pour plus',
    'tard ou encore en attente reste ouvert aussi : ne les mets pas.',
    'Dans le doute, ne note rien : la plupart des messages n\'ont aucun point ouvert.',
    'Réponds UNIQUEMENT par une ligne JSON : {"faits": [<numéros>], "nouveaux": [{"texte": "…", "attend": "…"}]}',
    '',
    '<ouverts>',
    ...open.map((p, i) => `${i + 1}. ${clean(p.text)}${p.wait ? ` (attend : ${clean(p.wait)})` : ''}`),
    '</ouverts>',
    '<message>',
    clean(message.slice(-MESSAGE_MAX)),
    '</message>',
  ].join('\n');
}

/** Ce que le prompt exclut et que le petit modèle laisse parfois passer : une décision à prendre (« Trancher… »),
 *  ou une action suspendue au go ou à la réponse de quelqu'un — le juge « attend l'utilisateur ? » et les attentes
 *  sur une personne suivent déjà ces cas. Pure : testée. */
export function notAPoint(text: string, wait: string): boolean {
  const lead = (s: string): string => s.toLowerCase().replace(/^(?:(?:le|la|les|un|une|the|an?)\s+|l['’])/, '');
  return /^(décider|trancher|choisir|decide|choose)(?![\p{L}-])/u.test(lead(text))
    || /^(go|feu vert|accord|choix|décision|réponse|validation|arbitrage|go-ahead|approval|decision|answer|reply|choice)(?![\p{L}-])/u.test(lead(wait));
}

/** Lit la réponse du modèle ; `openCount` borne les numéros de « faits ». Pure : testée. undefined = illisible. */
export function parsePointsAnswer(out: string | undefined, openCount: number): PointsAnswer | undefined {
  if (!out) return undefined;
  const a = out.indexOf('{'), b = out.lastIndexOf('}'); if (a < 0 || b <= a) return undefined;
  let j: { faits?: unknown; nouveaux?: unknown };
  try { j = JSON.parse(out.slice(a, b + 1)) as typeof j; } catch { return undefined; }
  if (!j || typeof j !== 'object' || (!Array.isArray(j.faits) && !Array.isArray(j.nouveaux))) return undefined;
  const done = [...new Set((Array.isArray(j.faits) ? j.faits : []).map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= openCount))];
  const fresh: PointsAnswer['fresh'] = [];
  for (const n of Array.isArray(j.nouveaux) ? j.nouveaux : []) {
    const o = n && typeof n === 'object' ? n as { texte?: unknown; attend?: unknown } : null;
    const text = typeof o?.texte === 'string' ? o.texte.replace(/\s+/g, ' ').trim().slice(0, TEXT_MAX) : '';
    const wait = typeof o?.attend === 'string' ? o.attend.replace(/\s+/g, ' ').trim().slice(0, WAIT_MAX) : '';
    if (text && !notAPoint(text, wait)) fresh.push({ text, wait });
  }
  return { done, fresh: fresh.slice(0, OPEN_MAX) };
}

export const DEDUP_PROMPT_VERSION = 1;
/** Question posée au modèle : lesquels de ces points restés ouverts disent la même action ? Pure : testée. */
export function dedupPrompt(open: readonly OpenPoint[]): string {
  return [
    'Voici les points restés ouverts d\'une session de travail entre un assistant de code et son utilisateur, numérotés.',
    'Certains ont pu être notés plusieurs fois, avec d\'autres mots. Dis lesquels sont LE MÊME point.',
    'Deux points sont le même quand faire l\'un, c\'est avoir fait l\'autre : la même action, sur le même objet (mêmes',
    'identifiants : numéros, tickets, pull requests, noms). Ce qu\'ils attendent (entre parenthèses) peut différer.',
    'Ne sont PAS le même point : deux actions voisines sur des objets différents ; deux étapes d\'un même travail ; une',
    'action et sa vérification ; un point général et un point qui n\'en couvre qu\'une partie.',
    'Dans le doute, ne rapproche pas : la plupart des listes n\'ont aucun doublon.',
    'Réponds UNIQUEMENT par une ligne JSON : {"memes": [[<numéros d\'un même point>], …]} — une liste par point noté',
    'plusieurs fois, {"memes": []} s\'il n\'y en a aucun.',
    '',
    '<ouverts>',
    ...open.map((p, i) => `${i + 1}. ${clean(p.text)}${p.wait ? ` (attend : ${clean(p.wait)})` : ''}`),
    '</ouverts>',
  ].join('\n');
}
/** Lit la réponse : des groupes d'au moins deux numéros valides, un numéro dans un seul groupe. Pure : testée.
 *  undefined = illisible. */
export function parseDedupAnswer(out: string | undefined, openCount: number): number[][] | undefined {
  if (!out) return undefined;
  const a = out.indexOf('{'), b = out.lastIndexOf('}'); if (a < 0 || b <= a) return undefined;
  let j: { memes?: unknown };
  try { j = JSON.parse(out.slice(a, b + 1)) as typeof j; } catch { return undefined; }
  if (!j || typeof j !== 'object' || !Array.isArray(j.memes)) return undefined;
  const used = new Set<number>(), groups: number[][] = [];
  for (const g of j.memes) {
    if (!Array.isArray(g)) continue;
    const ns = [...new Set(g.map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= openCount && !used.has(n)))].sort((x, y) => x - y);
    if (ns.length < 2) continue;
    for (const n of ns) used.add(n);
    groups.push(ns);
  }
  return groups;
}
/** Ce qui rassemble un point et ceux qui le répètent : l'identifiant du point répété. */
export const groupOf = (p: Pick<OpenPoint, 'id' | 'dup'>): string => p.dup || p.id;
/** La liste après la passe des doublons : `groups` (identifiants) — dans chacun, les points suivants répètent le
 *  premier resté ouvert. Un point déjà rapproché garde son groupe, et l'apporte. Pure : testée. */
export function foldDups(points: readonly OpenPoint[], groups: readonly (readonly string[])[]): OpenPoint[] {
  const to = new Map<string, string>(), open = new Map(todosOf(points).map((p) => [p.id, p]));
  for (const g of groups) {
    const ps = g.map((id) => open.get(id)).filter((p): p is OpenPoint => !!p); if (ps.length < 2) continue;
    const lead = groupOf(ps[0]!);
    for (const p of ps) { const was = groupOf(p); if (was !== lead) for (const q of open.values()) if (groupOf(q) === was) to.set(q.id, lead); }
  }
  return to.size ? points.map((p) => (to.has(p.id) && p.state === 'open' ? (to.get(p.id) === p.id ? (({ dup: _dup, ...rest }) => rest)(p) : { ...p, dup: to.get(p.id)! }) : p)) : [...points];
}
/** Ce qui dit qu'une liste a déjà été relue pour ses doublons : ses points restés ouverts, dans l'ordre. */
export const dedupKey = (open: readonly OpenPoint[]): string => createHash('sha1').update(DEDUP_PROMPT_VERSION + '\n' + open.map((p) => p.id).join('|')).digest('hex').slice(0, 16);

const norm = (s: string): string => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, ' ').trim();
const pointId = (text: string, now: number): string => createHash('sha1').update(now + '\n' + text).digest('hex').slice(0, 10);

/** La liste d'une session après un message : les « faits » fermés (numéros dans la liste des OUVERTS, tels que le
 *  modèle les a vus), les nouveaux ajoutés sauf doublon d'un point ouvert. Pure : testée. */
export function foldPoints(points: readonly OpenPoint[], answer: PointsAnswer, now: number): OpenPoint[] {
  const open = todosOf(points); const hit = answer.done.map((n) => open[n - 1]).filter((p): p is OpenPoint => !!p), groups = new Set(hit.map(groupOf));
  // Un point dit fait ferme aussi ceux qui le répètent (`dup`).
  const closing = new Set(open.filter((p) => groups.has(groupOf(p))).map((p) => p.id));
  const out: OpenPoint[] = points.map((p) => (closing.has(p.id) ? { ...p, state: 'done', closedAt: now, by: 'model' } : p));
  const seen = new Set(openOf(out).map((p) => norm(p.text)));
  for (const f of answer.fresh) {
    const k = norm(f.text); if (!k || seen.has(k)) continue;
    seen.add(k); out.push({ id: pointId(f.text, now), text: f.text, wait: f.wait, since: now, state: 'open' });
  }
  return trimPoints(out, points);
}
/** Ce qu'on peut faire d'un point ouvert selon sa nature : un point resté ouvert est fait ou abandonné ; un point
 *  déclaré est vu, confirmé s'il est un choix par défaut, ou retiré (`dropped`). Pure : testée. */
export function closes(kind: PointKind, state: string): state is PointClose {
  return state === 'dropped' || (kind === 'todo' ? state === 'done' : state === 'seen' || (kind === 'default' && state === 'confirmed'));
}
/** Le geste sur un point ouvert (`by` : la personne, ou la session qui retire le sien). Un geste qui ne vaut pas
 *  pour sa nature ne change rien. Pure : testée. */
export function setPoint(points: readonly OpenPoint[], id: string, state: PointClose, now: number, by: 'user' | 'session' = 'user'): OpenPoint[] {
  return trimPoints(points.map((p) => (p.id === id && p.state === 'open' && closes(kindOf(p), state) ? { ...p, state, closedAt: now, by } : p)), points);
}
/** L'annulation d'un geste de la personne : le point qu'ELLE a fermé (fait, abandonné, vu, confirmé) redevient ouvert.
 *  Un point que le modèle a dit fait, ou que la session a retiré, ne se rouvre pas ainsi. null : rien à rouvrir.
 *  Pure : testée. */
export function reopenPoint(points: readonly OpenPoint[], id: string): OpenPoint[] | null {
  const p = points.find((x) => x.id === id && x.state !== 'open' && x.by === 'user'); if (!p) return null;
  return points.map((x) => { if (x !== p) return x; const { closedAt: _closedAt, by: _by, ...rest } = x; return { ...rest, state: 'open' }; });
}
/** Un point que la session déclare : ajouté à la liste, ou le point ouvert de même texte s'il existe déjà. Un texte
 *  est un refus. Pure : testée. */
export function declarePoint(points: readonly OpenPoint[], kind: unknown, text: unknown, ticket: unknown, now: number): { points: OpenPoint[]; point: OpenPoint } | string {
  const line = (v: unknown, max: number): string => (typeof v === 'string' ? v : '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
  if (kind !== undefined && kind !== null && kind !== 'note' && kind !== 'default') return 'kind: note or default';
  const t = line(text, DECLARED_TEXT_MAX); if (!t) return 'a text is expected';
  const same = openOf(points).find((p) => kindOf(p) !== 'todo' && norm(p.text) === norm(t)); if (same) return { points: [...points], point: same };
  if (openOf(points).filter((p) => kindOf(p) !== 'todo').length >= DECLARED_MAX) return `at most ${DECLARED_MAX} caveats per session: drop one first`;
  const tk = line(ticket, 40);
  const point: OpenPoint = { id: pointId(t, now), kind: kind === 'default' ? 'default' : 'note', text: t, wait: '', ...(tk ? { ticket: tk } : {}), since: now, from: 'session', state: 'open' };
  return { points: trimPoints([...points, point], points), point };
}
/** Ce que l'état porte : les points ouverts, et les points déclarés vus ou confirmés depuis moins d'une semaine. Pure : testée. */
export function viewPoints(points: readonly OpenPoint[], now: number): PointView[] {
  const out: PointView[] = [];
  for (const p of points) {
    const k = kindOf(p), acked = p.state === 'seen' || p.state === 'confirmed';
    if (p.state !== 'open' && !(acked && k !== 'todo' && now - (p.closedAt ?? 0) <= SEEN_KEEP_MS)) continue;
    out.push({ id: p.id, ...(k !== 'todo' ? { kind: k } : {}), text: p.text, wait: p.wait, ...(p.ticket ? { ticket: p.ticket } : {}), ...(p.dup && k === 'todo' && p.state === 'open' ? { dup: p.dup } : {}), since: p.since, ...(acked ? { state: p.state as 'seen' | 'confirmed' } : {}) });
  }
  return out;
}
/** Les points de la session gardée, puis ceux de l'absorbée sauf un point ouvert qu'elle a déjà (même texte, même
 *  nature). Pure : testée. */
export function joinPoints(kept: readonly OpenPoint[], gone: readonly OpenPoint[]): OpenPoint[] {
  const k = (p: OpenPoint): string => `${kindOf(p)}|${norm(p.text)}`, has = new Set(openOf(kept).map(k));
  return [...kept, ...gone.filter((p) => p.state !== 'open' || !has.has(k(p)))];
}
/** Au plus OPEN_MAX points restés ouverts — ou autant qu'il y en avait (`before`) : une fusion peut en réunir davantage,
 *  et aucun ne doit tomber en silence au premier geste. */
function trimPoints(points: OpenPoint[], before: readonly OpenPoint[]): OpenPoint[] {
  const open = [...todosOf(points).slice(-Math.max(OPEN_MAX, todosOf(before).length)), ...openOf(points).filter((p) => kindOf(p) !== 'todo')];
  const closed = points.filter((p) => p.state !== 'open').sort((a, b) => (a.closedAt ?? 0) - (b.closedAt ?? 0)).slice(-CLOSED_KEEP);
  const keep = new Set([...open, ...closed].map((p) => p.id));
  return points.filter((p) => keep.has(p.id));
}

/** Le dernier message de l'assistant, d'après la fin d'un transcript (lignes dans l'ordre) : le dernier bloc de texte
 *  de sa dernière ligne qui en porte un, hors sous-agents. Pur : testé. */
export function lastMessageOf(lines: readonly string[]): string | null {
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i]!;
    if (!l.includes('"type":"assistant"') || !l.includes('"type":"text"') || l.includes('"isSidechain":true')) continue;
    try {
      const j = JSON.parse(l) as { type?: unknown; isSidechain?: unknown; message?: { content?: unknown } };
      if (j.type !== 'assistant' || j.isSidechain) continue;
      const c = j.message?.content;
      const texts = (Array.isArray(c) ? c : []).filter((b): b is { type: 'text'; text: string } => !!b && typeof b === 'object' && (b as { type?: unknown }).type === 'text' && typeof (b as { text?: unknown }).text === 'string');
      const t = texts.length ? texts[texts.length - 1]!.text.trim() : '';
      if (t) return t;
    } catch { /* ligne cassée */ }
  }
  return null;
}

export const pointsKey = (message: string): string => createHash('sha1').update(POINTS_PROMPT_VERSION + '\n' + message.trim()).digest('hex').slice(0, 16);

/** `dkey` : la liste des points restés ouverts déjà relue pour ses doublons (dedupKey). */
interface Entry { points: OpenPoint[]; key: string; at: number; dkey?: string }
const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const readJson = (file: string): unknown => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; } };

/** Les deux magasins d'avant la fusion (`sessions-dashboard-open-points.json`, `sessions-dashboard-attention.json`) →
 *  les entrées du magasin unique. Lus une seule fois, quand le fichier unique n'existe pas encore. Pure : testée. */
export function migrateLegacy(openPoints: unknown, attention: unknown): Record<string, Entry> {
  const out: Record<string, Entry> = {};
  if (isObj(openPoints)) for (const [sid, e] of Object.entries(openPoints)) if (isObj(e) && Array.isArray(e.points)) out[sid] = { points: [...(e.points as OpenPoint[])], key: String(e.key ?? ''), at: Number(e.at) || 0 };
  if (isObj(attention)) for (const [sid, list] of Object.entries(attention)) {
    if (!Array.isArray(list)) continue;
    const e = (out[sid] ??= { points: [], key: '', at: 0 });
    for (const c of list) {
      if (!isObj(c) || typeof c.text !== 'string' || !c.text.trim()) continue;
      const at = Number(c.at) || 0, ack = isObj(c.ack) ? c.ack : null;
      e.points.push({ id: pointId(c.text, at), kind: c.kind === 'default' ? 'default' : 'note', text: c.text.trim().slice(0, DECLARED_TEXT_MAX), wait: '', ...(typeof c.ticket === 'string' && c.ticket ? { ticket: c.ticket.slice(0, 40) } : {}),
        since: at, from: 'session', state: ack ? (ack.how === 'confirmed' ? 'confirmed' : 'seen') : 'open', ...(ack ? { closedAt: Number(ack.at) || at, by: 'user' as const } : {}) });
      e.at = Math.max(e.at, at);
    }
  }
  return out;
}
interface Job { fails: number; nextTry: number; running: boolean }

/** Les points de chaque session, gardés sur disque. `ask` : le petit modèle (asynchrone, undefined en cas d'échec) ;
 *  sans lui, rien n'est lu dans les messages, mais une session déclare toujours les siens. `opts.legacy` : les deux
 *  fichiers d'avant la fusion, repris une fois. */
export class Points {
  private entries = new Map<string, Entry>();
  private jobs = new Map<string, Job>();
  private running = 0;
  private loadedAt = 0;
  private reads = { at: 0, n: 0 };
  private file: string;
  private ask: ((prompt: string) => Promise<string | undefined>) | null;
  private opts: { maxConcurrent?: number; now?: () => number; legacy?: { openPoints: string; attention: string } };
  constructor(file: string, ask: ((prompt: string) => Promise<string | undefined>) | null, opts: { maxConcurrent?: number; now?: () => number; legacy?: { openPoints: string; attention: string } } = {}) {
    this.file = file; this.ask = ask; this.opts = opts;
    if (!this.load() && opts.legacy) {
      const old = migrateLegacy(readJson(opts.legacy.openPoints), readJson(opts.legacy.attention));
      if (Object.keys(old).length) { this.entries = new Map(Object.entries(old)); this.save(); }
    }
  }
  /** Relit le fichier ; faux s'il n'existe pas (ou ne se lit pas). */
  private load(): boolean {
    let ok = false;
    try {
      const j = JSON.parse(readFileSync(this.file, 'utf8')) as Record<string, Entry>; const m = new Map<string, Entry>();
      for (const [sid, e] of Object.entries(j)) if (e && Array.isArray(e.points)) m.set(sid, { points: e.points, key: String(e.key ?? ''), at: Number(e.at) || 0, ...(typeof e.dkey === 'string' ? { dkey: e.dkey } : {}) });
      this.entries = m; ok = true;
    } catch { /* pas encore de fichier */ }
    this.loadedAt = this.now();
    return ok;
  }
  private now(): number { return this.opts.now ? this.opts.now() : Date.now(); }
  /** Les points de la session, ouverts d'abord puis fermés récents ; vide : rien de noté. */
  of(sessionId: string): OpenPoint[] {
    // Sans modèle (serveur en lecture seule), c'est un autre serveur qui écrit le fichier : relu toutes les 15 s.
    if (!this.ask && this.now() - this.loadedAt > 15000) this.load();
    return this.entries.get(sessionId)?.points ?? [];
  }
  /** Ce que l'état porte pour une session : ses points ouverts, et les points déclarés vus récemment. */
  view(sessionId: string): PointView[] {
    const v = viewPoints(this.of(sessionId), this.now()), aw = this.awaitOf;
    return aw ? v.map((p) => { const a = !p.kind && p.wait ? aw(p.wait, sessionId, p.since) : null; return a ? { ...p, awaits: a } : p; }) : v;
  }
  /** Posé par qui assemble le serveur (state.ts) : le ticket que cite ce dont un point dépend, et son état. */
  awaitOf: ((wait: string, sessionId: string, since: number) => AwaitView | null) | null = null;
  /** Les points restés ouverts qui attendent quelque chose, toutes sessions confondues (fermées comprises). */
  awaiting(): Awaiting[] {
    const out: Awaiting[] = [];
    for (const [sessionId, e] of this.entries) for (const p of todosOf(e.points)) if (p.wait) out.push({ sessionId, pointId: p.id, text: p.text, wait: p.wait, since: p.since });
    return out;
  }
  /** Fin de tour : `message` lit le dernier message (appelé seulement si `mark` — ce qui change quand le transcript
   *  change — n'a pas déjà été traité). Ne bloque jamais : l'appel au modèle part en arrière-plan. */
  note(sessionId: string, mark: string, message: () => string | null): void {
    if (!this.ask) return;
    const jk = sessionId + '|' + mark; let job = this.jobs.get(jk);
    if (job && (job.running || job.fails >= 3 || job.nextTry > this.now())) return;
    if (this.running >= (this.opts.maxConcurrent ?? 2)) return;      // repris au prochain état
    // Au démarrage, toutes les sessions au repos se présentent d'un coup : pas plus de 6 lectures de transcript par 2 s.
    if (this.now() - this.reads.at >= 2000) this.reads = { at: this.now(), n: 0 };
    if (this.reads.n >= 6) return;
    this.reads.n++;
    const text = message(); if (!text || !text.trim()) { this.jobs.set(jk, { fails: 3, nextTry: 0, running: false }); return; }
    const key = pointsKey(text); const e = this.entries.get(sessionId);
    if (e?.key === key) { this.jobs.set(jk, { fails: 3, nextTry: 0, running: false }); return; }   // message déjà lu
    if (!job) { job = { fails: 0, nextTry: 0, running: false }; this.jobs.set(jk, job); }
    job.running = true; job.nextTry = this.now() + 10 * 60000; this.running++;
    const open = todosOf(e?.points ?? []); const j = job;
    this.ask(pointsPrompt(text, open)).then((out) => {
      const a = parsePointsAnswer(out, open.length);
      if (!a) { j.fails++; return; }
      // La liste a pu bouger pendant l'appel (un clic de la personne) : les numéros valent pour la liste envoyée.
      // Passation pendant l'appel (`move`) : les points sont chez la session neuve, la réponse les y rejoint.
      const sid = this.heirOf(sessionId);
      const cur = this.entries.get(sid)?.points ?? [];
      const ids = new Set(a.done.map((n) => open[n - 1]?.id));
      const nowOpen = todosOf(cur);
      const done = nowOpen.map((p, i) => (ids.has(p.id) ? i + 1 : 0)).filter(Boolean);
      const points = foldPoints(cur, { done, fresh: a.fresh }, this.now());
      j.fails = 3;
      this.entries.set(sid, { ...this.entries.get(sid), points, key: sid === sessionId ? key : this.entries.get(sid)?.key ?? '', at: this.now() }); this.save();
    }).catch(() => { j.fails++; }).finally(() => { j.running = false; this.running--; if (this.jobs.size > 800) this.pruneJobs(); });
  }
  /** LA PASSE DES DOUBLONS, appelée à chaque battement du serveur principal : une session à la fois, celle dont la liste
   *  des points restés ouverts (deux au moins) a changé depuis sa dernière relecture — les sessions fermées aussi, leurs
   *  points se voient encore. Un appel au modèle par liste, jamais deux en même temps, 3 s au moins entre deux ; après
   *  trois échecs sur une liste, elle attend de changer. Ne bloque jamais. */
  dedupe(): void {
    if (!this.ask || this.dedup.running || this.now() - this.dedup.at < 3000) return;
    for (const [sid, e] of this.entries) {
      const open = todosOf(e.points); if (open.length < 2) continue;
      const dk = dedupKey(open); if (e.dkey === dk) continue;
      const f = this.dedup.fails.get(sid); if (f && f.key === dk && (f.n >= 3 || f.next > this.now())) continue;
      this.dedup.running = true; this.dedup.at = this.now();
      this.ask(dedupPrompt(open)).then((out) => {
        const groups = parseDedupAnswer(out, open.length);
        if (!groups) { this.dedupFail(sid, dk); return; }
        // La liste a pu bouger pendant l'appel, ou passer à une autre session : les numéros valent pour la liste envoyée.
        const to = this.heirOf(sid), cur = this.entries.get(to); if (!cur) return;
        cur.points = foldDups(cur.points, groups.map((g) => g.map((n) => open[n - 1]!.id)));
        if (to === sid && dedupKey(todosOf(cur.points)) === dk) cur.dkey = dk;   // sinon elle sera relue telle qu'elle est devenue
        this.dedup.fails.delete(sid); this.save();
      }).catch(() => { this.dedupFail(sid, dk); }).finally(() => { this.dedup.running = false; });
      return;
    }
  }
  private readonly dedup = { running: false, at: -Infinity, fails: new Map<string, { key: string; n: number; next: number }>() };
  private dedupFail(sid: string, key: string): void {
    const f = this.dedup.fails.get(sid), n = f && f.key === key ? f.n + 1 : 1;
    this.dedup.fails.set(sid, { key, n, next: this.now() + 10 * 60000 }); if (this.dedup.fails.size > 400) this.dedup.fails.delete(this.dedup.fails.keys().next().value!);
  }
  /** Vue transverse : les points encore ouverts (restés ouverts, ou déclarés et pas encore vus) des sessions qui ne sont
   *  PAS dans `openIds` (fermées depuis) — les sessions ouvertes portent déjà les leurs. Les 60 touchées le plus récemment ; `titleOf` : le titre connu, sinon null. */
  others(openIds: ReadonlySet<string>, titleOf: (sessionId: string) => string | null): { sessionId: string; title: string | null; points: PointView[] }[] {
    if (!this.ask && this.now() - this.loadedAt > 15000) this.load();
    const out: { sessionId: string; title: string | null; points: PointView[]; at: number }[] = [];
    for (const [sid, e] of this.entries) {
      if (openIds.has(sid) || !e.points.some((p) => p.state === 'open')) continue;
      out.push({ sessionId: sid, title: titleOf(sid), points: this.view(sid), at: e.at });
    }
    return out.sort((a, b) => b.at - a.at).slice(0, 60).map(({ at: _at, ...r }) => r);
  }
  /** Le geste de la personne (ou de la session, qui retire son point) ; false : point inconnu, déjà fermé, ou geste
   *  qui ne vaut pas pour sa nature. */
  set(sessionId: string, id: string, state: string, by: 'user' | 'session' = 'user'): boolean {
    if (!this.ask) this.load();
    const e = this.entries.get(sessionId), p = e?.points.find((x) => x.id === id && x.state === 'open');
    if (!e || !p || !closes(kindOf(p), state)) return false;
    e.points = setPoint(e.points, id, state, this.now(), by); e.at = this.now(); this.save(); return true;
  }
  /** « Annuler » sur la page : le point que la personne vient de fermer redevient ouvert (chez la session qui a repris
   *  les points, après une passation). false : point inconnu, encore ouvert, ou fermé par quelqu'un d'autre. */
  reopen(sessionId: string, id: string): boolean {
    if (!this.ask) this.load();
    const e = this.entries.get(this.heirOf(sessionId)), r = e ? reopenPoint(e.points, id) : null;
    if (!e || !r) return false;
    e.points = r; e.at = this.now(); this.save(); return true;
  }
  /** Un point que la session déclare (`sd caveat`). Un texte est un refus. */
  declare(sessionId: string, kind: unknown, text: unknown, ticket: unknown): OpenPoint | string {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sessionId)) return 'session id expected';
    if (!this.ask) this.load();
    const e = this.entries.get(sessionId), r = declarePoint(e?.points ?? [], kind, text, ticket, this.now());
    if (typeof r === 'string') return r;
    this.entries.set(sessionId, { points: r.points, key: e?.key ?? '', at: this.now(), ...(e?.dkey ? { dkey: e.dkey } : {}) }); this.save();
    return r.point;
  }
  /** Passation : les points suivent la session neuve (handoff.ts). */
  move(from: string, to: string): void {
    if (from === to) return;
    this.moved.set(from, to); if (this.moved.size > 200) this.moved.delete(this.moved.keys().next().value!);
    const e = this.entries.get(from); if (!e) return;
    const t = this.entries.get(to);
    this.entries.set(to, { points: joinPoints(t?.points ?? [], e.points), key: t?.key ?? '', at: this.now() });
    this.entries.delete(from); this.save();
  }
  /** Passations vues par ce serveur (session → celle qui a repris) : une lecture du modèle en vol s'y range. */
  private readonly moved = new Map<string, string>();
  private heirOf(id: string): string { for (let n = 0; n < 20 && this.moved.has(id); n++) id = this.moved.get(id)!; return id; }
  private pruneJobs(): void { for (const [k, j] of this.jobs) if (!j.running) this.jobs.delete(k); }
  /** Garde les 300 sessions touchées le plus récemment ; une session sans point ouvert ni fermé garde sa clé seule. */
  private save(): void {
    const keep = [...this.entries.entries()].sort((a, b) => b[1].at - a[1].at).slice(0, 300);
    this.entries = new Map(keep);
    try { const tmp = this.file + '.tmp'; writeFileSync(tmp, JSON.stringify(Object.fromEntries(keep))); renameSync(tmp, this.file); }
    catch { /* la mémoire suffit */ }
  }
}
