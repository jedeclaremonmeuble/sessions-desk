// FUSION ENTRE DEUX POSTES du même propriétaire (handoff.ts, en-tête « FUSION ENTRE DEUX POSTES ») : ce qui voyage.
//
// Une seule route, `POST /api/merge-note` sur le poste de la session gardée, appelée de serveur à serveur (peers.ts) :
//   · { v: 1, check: true, to }  : cette session peut-elle recevoir une fusion ? Demandé avant de faire écrire la note ;
//   · le paquet (FarPacket)      : la note et où en est le code. REJOUABLE : le même `id` ne crée rien de plus, et la
//                                  réponse dit où en est la remise. L'envoi et le suivi sont donc le même appel.
// Réponse : { stage: 'ready' | 'delivering' | 'delivered' | 'failed', note, toTitle } ou { error }.
//
// Aucun fichier ni aucun rangement de session ne voyage : fils, attentes et points restent sur leur poste.
import { T } from './i18n.ts';
import { MIN_NOTE_BYTES } from './handoff.ts';
import { PEER_NAME } from './peers.ts';
import { cleanRepo, MAX_NOTE_BYTES } from './team.ts';
import { GUID, psString } from './util.ts';

/** Où en est le code de l'absorbée ; '' et 0 : inconnu, ou rien. `ahead`, `dirty` : ce qui n'existe que sur son poste. */
export interface FarFacts { repo: string; branch: string; commit: string; ahead: number; dirty: number }
export interface FarPacket extends FarFacts { v: 1; id: string; from: string; to: string; title: string; machine: string; note: string }
export interface FarCheck { v: 1; check: true; to: string }
export type FarStage = 'ready' | 'delivering' | 'delivered' | 'failed';
/** Ce que le poste d'en face répond. `retry` : l'échec passera peut-être tout seul (poste éteint, serveur qui redémarre). */
export type FarAnswer = { stage: FarStage; note: string | null; toTitle: string | null } | { error: string; retry: boolean };

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null);
const line = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max) : '');

/** Une demande reçue n'est gardée que bien formée ; tout champ est borné, rien d'inattendu n'est recopié. Pure. */
export function parseFar(raw: unknown): FarPacket | FarCheck | string {
  const o = obj(raw); if (!o || o.v !== 1) return T('paquet illisible ou de version inconnue', 'unreadable package or unknown version');
  const id = (k: string): string => psString(o[k]).toLowerCase(), to = id('to');
  if (!GUID.test(to)) return T('identifiant invalide', 'invalid id');
  if (o.check === true) return { v: 1, check: true, to };
  if (!GUID.test(id('id')) || !GUID.test(id('from')) || id('from') === to) return T('identifiant invalide', 'invalid id');
  if (!PEER_NAME.test(psString(o.machine))) return T('nom de poste refusé', 'machine name refused');
  const note = typeof o.note === 'string' ? o.note : '', bytes = Buffer.byteLength(note);
  if (bytes < MIN_NOTE_BYTES) return T('note absente ou trop courte', 'note missing or too short');
  if (bytes > MAX_NOTE_BYTES) return T('note trop grosse', 'note too large');
  const count = (x: unknown): number => (typeof x === 'number' && Number.isInteger(x) && x > 0 && x < 100_000 ? x : 0);
  return { v: 1, id: id('id'), from: id('from'), to, title: line(o.title, 200), machine: psString(o.machine), note, repo: cleanRepo(psString(o.repo)), branch: line(o.branch, 200),
    commit: typeof o.commit === 'string' && /^[0-9a-f]{7,64}$/.test(o.commit) ? o.commit : '', ahead: count(o.ahead), dirty: count(o.dirty) };
}

/** Lit la réponse du poste d'en face. Un serveur d'avant cette route répond sans corps à nous : c'est dit, et ne se
 *  retente pas. Pure. */
export function farAnswer(status: number, body: string): FarAnswer {
  let o: Record<string, unknown> | null = null; try { o = obj(JSON.parse(body)); } catch { /* pas du JSON */ }
  const stage = o?.stage;
  if (status === 200 && (stage === 'ready' || stage === 'delivering' || stage === 'delivered' || stage === 'failed')) return { stage, note: line(o!.note, 500) || null, toTitle: line(o!.toTitle, 200) || null };
  const said = line(o?.error, 300);
  if (status >= 500 || o?.rebootPlanned === true) return { error: said || T(`réponse ${status}`, `answer ${status}`), retry: true };
  return { error: said || T('ce poste ne connaît pas la fusion entre deux postes : mets Sessions Desk à jour là-bas', 'that machine does not know merging between two machines: update Sessions Desk there'), retry: false };
}

/** La note telle qu'elle part : les points encore ouverts de l'absorbée à sa suite, puisqu'ils restent sur son poste. Pure. */
export function noteWithPoints(note: string, points: readonly string[]): string {
  if (!points.length) return note;
  const head = T('Points encore ouverts sur le poste d’origine (ajoutés par Sessions Desk)', 'Points still open on the original machine (added by Sessions Desk)');
  return `${note.trimEnd()}\n\n## ${head}\n\n${points.map((p) => `- ${p.replace(/\s+/g, ' ').trim()}`).join('\n')}\n`;
}
