// « RIEN À RÉPONDRE » vu du serveur. La page écarte la réponse qu'attend le dernier message d'une session (croix de
// la pastille « réponse attendue ») et garde ce choix dans sa mémoire (`cc.owedOff`, page-memory.ts) : par session,
// l'empreinte du message écarté et la date du geste. Le serveur le relit pour une seule chose : la fermeture
// automatique, que cette réponse attendue retient sinon (auto-close.ts). Fonctions PURES.
//
// `owedSig` est la copie de celle de la page (page/app.js) : même texte, même empreinte (owed-off.test.ts le vérifie).
import type { PageMemory } from './page-memory.ts';

/** Clé de la mémoire de la page qui porte la table. */
export const OWED_OFF_KEY = 'cc.owedOff';

/** Empreinte d'un dernier message : sa longueur et un condensé de son texte. */
export function owedSig(reply: string | null | undefined): string {
  const t = String(reply == null ? '' : reply);
  let h = 5381;
  for (let i = 0; i < t.length; i++) h = ((h * 33) ^ t.charCodeAt(i)) >>> 0;
  return t.length + ':' + h.toString(36);
}

/** La table après un geste fait sur la page d'un AUTRE poste (`/api/owed-off`) : la session d'ici est écartée pour le message
 *  `reply`, ou reprend sa pastille (`on` faux). Même forme et même plafond que `owedOffSet` de la page. */
export function owedOffMark(memory: PageMemory, id: string, reply: string | null, at: number, on: boolean): string {
  let j: unknown = null;
  try { j = JSON.parse(memory[OWED_OFF_KEY]?.v || '{}'); } catch { /* illisible : repartie de zéro, comme la page */ }
  const ok = (e: unknown): e is { s: string; at: number } => !!e && typeof (e as { s?: unknown }).s === 'string' && Number.isFinite((e as { at?: unknown }).at);
  const m = new Map<string, { s: string; at: number }>();
  if (j && typeof j === 'object' && !Array.isArray(j)) for (const [k, e] of Object.entries(j)) if (ok(e)) m.set(k, { s: e.s, at: e.at });
  if (on) m.set(id, { s: owedSig(reply), at }); else m.delete(id);
  return JSON.stringify(Object.fromEntries([...m].sort((a, b) => b[1].at - a[1].at).slice(0, 150)));
}

/** Sessions dont la réponse attendue par LEUR DERNIER MESSAGE ACTUEL est écartée → date du geste. Une session dont le
 *  message a changé depuis n'y est pas : sa réponse est de nouveau attendue. */
export function owedDismissed(memory: PageMemory, sessions: readonly { sessionId: string; reply: string | null }[]): Map<string, number> {
  const out = new Map<string, number>();
  let j: unknown = null;
  try { j = JSON.parse(memory[OWED_OFF_KEY]?.v || '{}'); } catch { return out; }
  if (!j || typeof j !== 'object' || Array.isArray(j)) return out;
  for (const s of sessions) {
    const e = (j as Record<string, { s?: unknown; at?: unknown } | null>)[s.sessionId];
    if (e && typeof e.s === 'string' && typeof e.at === 'number' && Number.isFinite(e.at) && e.s === owedSig(s.reply)) out.set(s.sessionId, e.at);
  }
  return out;
}
