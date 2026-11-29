// TICKETS, REPLI — l'ancienne réponse de la commande de lecture, traduite vers le contrat de tickets.ts.
//
// Avant le contrat, la commande de lecture imprimait la réponse de l'outil du poste telle quelle : demandeur à
// retrouver parmi des participants, type et domaine dans un sous-objet, échanges sous un autre nom. Un poste dont la
// commande n'a pas encore été remplacée par un adaptateur reste lu par ce fichier, le SEUL du serveur qui connaisse
// ces noms (`core-scope.test.ts` les refuse partout ailleurs). À supprimer avec les anciennes clés de configuration.

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : null);

/** L'ancienne réponse se reconnaît à ses noms ; une réponse qui porte `exchanges` suit le contrat. PURE. */
export const isLegacyTicket = (t: Obj): boolean =>
  !Array.isArray(t.exchanges) && ('interactions' in t || 'internalRequest' in t || 'mentionable' in t || 'linkedClientIds' in t);

/** L'ancienne réponse, réécrite dans les champs du contrat. Ne valide rien : le lecteur du contrat s'en charge. PURE. */
export function fromLegacyTicket(t: Obj): Obj {
  const ir = obj(t.internalRequest) ?? {};
  const who = Array.isArray(t.mentionable) ? (t.mentionable as unknown[]).map(obj).find((m) => m && m.agentId && m.agentId === t.requesterAgentId) : undefined;
  const list = Array.isArray(t.interactions) ? t.interactions as unknown[] : [];
  return {
    id: t.id, title: t.title, requester: who?.label, createdAt: t.createdAt, status: t.status, priority: t.priority, assignee: t.assignee,
    kind: ir.kind, domain: ir.domain, severity: ir.severity,
    clients: Array.isArray(t.linkedClientIds) ? t.linkedClientIds.length : 0,
    teamsUrl: ir.teamsWebUrl, description: t.description,
    exchanges: list.map(obj).filter((i): i is Obj => !!i).map((i) => ({
      id: i.id, type: i.type, date: i.date, author: i.author, requester: i.isRequester === true, teams: i.isTeamsReply === true,
      draft: i.isDraft === true, files: Array.isArray(i.attachments) ? i.attachments.length : 0, text: i.text,
    })),
  };
}
