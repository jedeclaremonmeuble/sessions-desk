// RÉOUVERTURE AUTOMATIQUE APRÈS UN REDÉMARRAGE DE LA MACHINE — clé `autoReopen` de config.json.
//
//   "autoReopen": { "afterSeconds": 30, "max": 15 }
//
// Après un redémarrage de la machine, la page propose de rouvrir les sessions qui étaient ouvertes (state.ts,
// initReboot). Avec ce réglage le serveur principal les rouvre seul, comme le bouton « Rouvrir la sélection » : un
// onglet par session, `claude --resume`. UNE fois par redémarrage de la machine, au premier démarrage du serveur qui
// le constate : un redémarrage du serveur seul (mise à jour, chien de garde) ne rouvre rien, sinon une session fermée
// exprès depuis reviendrait. Rien non plus quand le serveur démarre plus de MAX_UPTIME_MIN après la machine : la
// personne travaille déjà, des onglets qui s'ouvrent seuls la surprendraient — la liste reste proposée.
// `afterSeconds` laisse le bureau finir de s'ouvrir ; au-delà de `max` sessions, les plus récentes sont rouvertes et
// les autres restent proposées. Absente, ou `enabled: false` : rien n'est rouvert, la page propose comme avant.

export interface AutoReopen { enabled: boolean; afterSeconds: number; max: number }
export const NO_AUTO_REOPEN: AutoReopen = Object.freeze({ enabled: false, afterSeconds: 30, max: 15 });
/** Au-delà, le serveur n'a pas démarré « avec » la machine : rien n'est rouvert seul. */
export const MAX_UPTIME_MIN = 30;
/** Plafond de `max` : celui d'Actions.reopenMany. */
const MAX_TABS = 40;

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null);
const within = (v: unknown, lo: number, hi: number): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : null);

/** Clé `autoReopen` : présente ⇒ allumée, sauf `enabled: false` ; délai de 0 à 600 s (30 par défaut) ; de 1 à 40
 *  sessions (15 par défaut). Pure. */
export function parseAutoReopen(raw: unknown): AutoReopen {
  const o = obj(obj(raw)?.autoReopen); if (!o) return { ...NO_AUTO_REOPEN };
  const max = within(o.max, 1, MAX_TABS);
  return { enabled: o.enabled !== false, afterSeconds: within(o.afterSeconds, 0, 600) ?? NO_AUTO_REOPEN.afterSeconds, max: max === null ? NO_AUTO_REOPEN.max : Math.trunc(max) };
}

/** Les sessions à rouvrir seul, parmi celles que la page propose (`offered` : Dashboard.rebootInfo, les plus récentes
 *  d'abord) : aucune si la machine tourne depuis plus de MAX_UPTIME_MIN, sinon les `max` premières. `left` : celles
 *  qui restent proposées. Pure. */
export function autoReopenPick(rule: AutoReopen, offered: unknown, uptimeMs: number): { ids: string[]; left: number } {
  const list = (Array.isArray(obj(offered)?.sessions) ? obj(offered)!.sessions as unknown[] : [])
    .map((s) => obj(s)?.sessionId).filter((id): id is string => typeof id === 'string' && !!id);
  if (!rule.enabled || uptimeMs > MAX_UPTIME_MIN * 60_000) return { ids: [], left: list.length };
  return { ids: list.slice(0, rule.max), left: Math.max(0, list.length - rule.max) };
}
