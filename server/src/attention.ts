// POINTS D'ATTENTION — ce qu'une session a signalé à la personne en livrant, et qui ne doit pas se perdre.
//
// Une session termine souvent son travail par une réserve (« à savoir avant d'allumer : … ») ou par un choix qu'elle
// a fait seule faute de réponse (« question restée ouverte : le code applique de fait l'option A »). Écrits dans la
// prose du dernier message, ces points sortent de l'écran au tour suivant. Ici la session les DÉCLARE, un par un
// (`sd caveat`, sd.ts → POST /api/attention), et la page les garde sous les yeux tant que la personne ne les a pas
// vus : étiquette de la ligne et de la tuile, bloc « Points d'attention » du détail, session non fermée seule
// (auto-close.ts).
//
// Deux natures :
//   - `note`    : une limite ou un coût connu. Personne n'a de réponse à donner ; il faut l'avoir vu (« Vu ») ;
//   - `default` : une décision prise par défaut. La personne la confirme (« Confirmer ce choix »), la fait poser à un
//                 collègue, ou répond à la session pour la changer.
// Rien n'est deviné dans le texte des messages : un point non déclaré n'existe pas ici.
//
// Gardé sur disque par identifiant de session : fusionner, c'est redéployer, et le serveur redémarre alors. Une
// passation déplace les points vers la session neuve (`move`, #handoffFollow de http.ts).
import { GUID, psString, readJson, setContentAtomic } from './util.ts';

export type PointKind = 'note' | 'default';
export type AckHow = 'seen' | 'confirmed';
export interface Point {
  /** Rang du point dans sa session (« 1 », « 2 »…) : ce que `sd caveat --drop` et la page nomment. */
  id: string; kind: PointKind; text: string; /** Référence du ticket concerné, telle que la session l'a écrite. */ ticket: string | null; at: number;
  ack: { at: number; how: AckHow } | null;
}

export const POINT_TEXT_MAX = 600;
export const POINTS_PER_SESSION = 12;
export const ATTENTION_SESSIONS_MAX = 300;
/** Un point vu depuis ce délai n'est plus gardé. */
export const ACKED_KEEP_MS = 7 * 24 * 3600e3;
/** Un point jamais vu tombe quand même au bout de ce délai : la session est fermée depuis longtemps. */
export const POINT_MAX_MS = 60 * 24 * 3600e3;

const clean = (v: unknown, max: number): string => psString(v).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Un point relu du disque, ou null s'il ne se lit pas. Pure. */
export function readPoint(v: unknown): Point | null {
  if (!isObj(v)) return null;
  const id = clean(v.id, 8), text = clean(v.text, POINT_TEXT_MAX), at = Number(v.at);
  if (!/^\d{1,4}$/.test(id) || !text || !Number.isFinite(at)) return null;
  const a = isObj(v.ack) && Number.isFinite(Number(v.ack.at)) ? { at: Number(v.ack.at), how: (v.ack.how === 'confirmed' ? 'confirmed' : 'seen') as AckHow } : null;
  return { id, kind: v.kind === 'default' ? 'default' : 'note', text, ticket: clean(v.ticket, 40) || null, at, ack: a };
}

/** Ce qui reste d'une liste à `now` : sans les points vus depuis longtemps ni les très anciens. Pure. */
export function keptPoints(list: readonly Point[], now: number): Point[] {
  return list.filter((p) => now - p.at <= POINT_MAX_MS && !(p.ack && now - p.ack.at > ACKED_KEEP_MS));
}

/** Les points des sessions, gardés dans `file`. */
export class Attention {
  readonly #file: string;
  #all: Map<string, Point[]> | null = null;
  constructor(file: string) { this.#file = file; }

  #load(): Map<string, Point[]> {
    if (this.#all) return this.#all;
    const m = new Map<string, Point[]>(), j = readJson(this.#file);
    if (isObj(j)) for (const [k, v] of Object.entries(j)) {
      if (!GUID.test(k) || !Array.isArray(v) || m.size >= ATTENTION_SESSIONS_MAX) continue;
      const list = v.map(readPoint).filter((p): p is Point => p !== null).slice(0, POINTS_PER_SESSION);
      if (list.length) m.set(k, list);
    }
    return (this.#all = m);
  }
  #save(): void { try { setContentAtomic(this.#file, JSON.stringify(Object.fromEntries(this.#load()))); } catch { /* gardé en mémoire */ } }
  /** Retire ce qui n'est plus gardé ; vrai si quelque chose est parti. */
  #prune(now: number): boolean {
    const m = this.#load(); let changed = false;
    for (const [id, list] of m) {
      const kept = keptPoints(list, now);
      if (kept.length === list.length) continue;
      changed = true; if (kept.length) m.set(id, kept); else m.delete(id);
    }
    return changed;
  }

  /** Déclare un point pour une session. Le même texte déjà déclaré et pas encore vu rend le point existant. Un texte
   *  est un refus. */
  add(sessionId: unknown, kind: unknown, text: unknown, ticket: unknown, now: number): Point | string {
    const id = psString(sessionId), t = clean(text, POINT_TEXT_MAX);
    if (!GUID.test(id)) return 'session id expected';
    if (!t) return 'a text is expected';
    if (kind !== undefined && kind !== null && kind !== 'note' && kind !== 'default') return 'kind: note or default';
    const m = this.#load(); this.#prune(now);
    const list = m.get(id) ?? [];
    const same = list.find((p) => !p.ack && p.text === t);
    if (same) return same;
    if (list.length >= POINTS_PER_SESSION) return `at most ${POINTS_PER_SESSION} points per session: drop one first`;
    if (!m.has(id) && m.size >= ATTENTION_SESSIONS_MAX) return 'too many sessions carry points';
    const p: Point = { id: String(list.reduce((n, x) => Math.max(n, Number(x.id)), 0) + 1), kind: kind === 'default' ? 'default' : 'note', text: t, ticket: clean(ticket, 40) || null, at: now, ack: null };
    m.set(id, [...list, p]); this.#save();
    return p;
  }
  /** La personne a vu (ou confirmé) un point, ou tous (`point` absent). Rend le nombre de points marqués. */
  ack(sessionId: unknown, point: unknown, how: unknown, now: number): number {
    const list = this.#load().get(psString(sessionId)); if (!list) return 0;
    const pid = psString(point); let n = 0;
    for (const p of list) if (!p.ack && (!pid || p.id === pid)) { p.ack = { at: now, how: how === 'confirmed' && p.kind === 'default' ? 'confirmed' : 'seen' }; n++; }
    if (n) this.#save();
    return n;
  }
  /** Retire un point (la session l'a levé, ou il était déclaré à tort). Vrai s'il existait. */
  drop(sessionId: unknown, point: unknown): boolean {
    const id = psString(sessionId), m = this.#load(), list = m.get(id); if (!list) return false;
    const kept = list.filter((p) => p.id !== psString(point));
    if (kept.length === list.length) return false;
    if (kept.length) m.set(id, kept); else m.delete(id);
    this.#save(); return true;
  }
  /** Passation : les points suivent la session neuve (à la suite des siens, renumérotés s'il le faut). */
  move(from: string, to: string): void {
    const m = this.#load(), list = m.get(from); if (!list || !GUID.test(to) || from === to) return;
    const there = m.get(to) ?? []; let n = there.reduce((k, x) => Math.max(k, Number(x.id)), 0);
    m.set(to, [...there, ...list.map((p) => ({ ...p, id: String(++n) }))].slice(0, POINTS_PER_SESSION)); m.delete(from);
    this.#save();
  }
  of(sessionId: string): Point[] { return this.#load().get(sessionId) ?? []; }
  /** Les sessions qui ont au moins un point pas encore vu : la fermeture automatique les laisse ouvertes. */
  open(): Set<string> {
    const out = new Set<string>();
    for (const [id, list] of this.#load()) if (list.some((p) => !p.ack)) out.add(id);
    return out;
  }
  /** Pour la page : les points gardés, par identifiant de session. */
  view(now: number): Record<string, Point[]> {
    if (this.#prune(now)) this.#save();
    return Object.fromEntries(this.#load());
  }
}
