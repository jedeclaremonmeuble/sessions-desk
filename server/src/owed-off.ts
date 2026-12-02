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
