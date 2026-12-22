// MODULE « presence » — le bandeau des interlocuteurs : quelques personnes nommées dans la configuration du poste, avec
// leur photo, leur disponibilité Teams et l'appel d'un clic, en haut de la colonne des sessions.
//
// Ce fichier ne tient que le réglage. La lecture est celle du module « teams » : le veilleur (teams-watcher.ts, commande
// `presence`) lit Graph avec le jeton de l'utilisateur, sur le poste qui lit Teams (`modules.teams.presence` là-bas) ;
// la page la demande par `/api/teams-presence` (teams-http.ts), au rythme `everySeconds`, et n'écrit jamais rien.
// Aucun import du module « teams » : le cœur ne connaît de lui que ses deux portes (test core-scope). La forme d'une
// personne et le plafond sont donc redits ici ; un test les tient égaux à ceux du veilleur (presenceKeys, PRESENCE_MAX).
export const PRESENCE_PEOPLE_MAX = 24;
const PERSON = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[a-z0-9][a-z0-9._+-]{0,63}@[a-z0-9][a-z0-9.-]{0,180})$/;

export interface PresenceModule {
  /** Les personnes du bandeau, dans l'ordre : adresse de connexion ou id Entra, en minuscules. */
  people: string[];
  /** Délai entre deux lectures demandées par une page ouverte. */
  everySeconds: number;
}

/** Réglage `modules.presence`. Une entrée qui n'est ni une adresse ni un id est laissée de côté, comme celles au-delà de
 *  PRESENCE_PEOPLE_MAX ; null : module éteint. PURE. */
export function parsePresence(raw: unknown): PresenceModule | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as { people?: unknown; everySeconds?: unknown };
  const people: string[] = [];
  for (const x of Array.isArray(o.people) ? o.people : []) {
    const k = typeof x === 'string' ? x.trim().toLowerCase() : '';
    if (PERSON.test(k) && !people.includes(k) && people.length < PRESENCE_PEOPLE_MAX) people.push(k);
  }
  const every = typeof o.everySeconds === 'number' && Number.isFinite(o.everySeconds) ? Math.round(o.everySeconds) : 60;
  return { people, everySeconds: Math.min(Math.max(every, 30), 600) };
}
