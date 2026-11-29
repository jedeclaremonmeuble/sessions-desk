// Le repli de la commande de lecture (tickets-legacy.ts) : l'ancienne réponse, celle de l'outil telle quelle, est
// ramenée au contrat de tickets.ts, et le détail d'une demande l'affiche comme avant. Ticket fictif.
import { describe, expect, test } from 'vitest';
import { hdSummary } from '../src/launcher.ts';
import { ticketDoc } from '../src/tickets.ts';
import { fromLegacyTicket, isLegacyTicket } from '../src/tickets-legacy.ts';

const OLD = {
  id: 111111, title: 'Afficher le fuseau horaire', description: 'Le problème :\n\n  client en Chine', status: 'New', priority: 'Medium',
  createdAt: '2026-11-19T12:52:00.815874', assignee: 'abc', requesterAgentId: 'a-1',
  mentionable: [{ agentId: 'a-2', label: 'TECHNIQUE Assistant' }, { agentId: 'a-1', label: 'MARTIN Camille' }],
  linkedClientIds: ['c-1'], autoNoteRefusal: 'x',
  interactions: [
    { id: 2, type: 'InternalNote', date: '2026-11-19T14:00:00', author: 'sam', isRequester: false, isDraft: false, isTeamsReply: false, attachments: [], text: 'Vu,\n\n\n\nje regarde  ' },
    { id: 1, type: 'PublicResponse', date: '2026-11-19T13:00:00', author: 'cmartin', isRequester: true, isDraft: false, isTeamsReply: true, attachments: [{}], text: 'Précision' },
    { id: 3, type: 'InternalNote', date: '2026-11-19T15:00:00', author: 'sam', isDraft: true, text: 'brouillon' },
  ],
  internalRequest: { kind: 'Idee', domain: 'Agenda', severity: null, teamsWebUrl: 'https://teams.microsoft.com/l/message/1' },
};

describe('ancienne réponse de la commande de lecture', () => {
  test('reconnue à ses noms ; une réponse qui porte `exchanges` suit le contrat', () => {
    expect(isLegacyTicket(OLD)).toBe(true);
    for (const k of ['interactions', 'internalRequest', 'mentionable', 'linkedClientIds']) expect(isLegacyTicket({ id: 1, [k]: null }), k).toBe(true);
    expect(isLegacyTicket({ id: 1, title: 't' })).toBe(false);
    expect(isLegacyTicket({ id: 1, exchanges: [], interactions: [] })).toBe(false);
  });

  test('traduite champ par champ : demandeur retrouvé, type et domaine remontés, échanges renommés', () => {
    expect(fromLegacyTicket(OLD)).toEqual({
      id: 111111, title: 'Afficher le fuseau horaire', requester: 'MARTIN Camille', createdAt: '2026-11-19T12:52:00.815874', status: 'New',
      priority: 'Medium', assignee: 'abc', kind: 'Idee', domain: 'Agenda', severity: null, clients: 1,
      teamsUrl: 'https://teams.microsoft.com/l/message/1', description: 'Le problème :\n\n  client en Chine',
      exchanges: [
        { id: 2, type: 'InternalNote', date: '2026-11-19T14:00:00', author: 'sam', requester: false, teams: false, draft: false, files: 0, text: 'Vu,\n\n\n\nje regarde  ' },
        { id: 1, type: 'PublicResponse', date: '2026-11-19T13:00:00', author: 'cmartin', requester: true, teams: true, draft: false, files: 1, text: 'Précision' },
        { id: 3, type: 'InternalNote', date: '2026-11-19T15:00:00', author: 'sam', requester: false, teams: false, draft: true, files: 0, text: 'brouillon' },
      ],
    });
    expect(fromLegacyTicket({ id: 2, requesterAgentId: 'zz', mentionable: 'x', interactions: [null, 'x'], linkedClientIds: null }))
      .toMatchObject({ id: 2, requester: undefined, clients: 0, exchanges: [] });
  });

  test('ticketDoc : le contrat passe tel quel, l\'ancienne réponse est traduite, le reste est refusé', () => {
    const doc = { id: 5, title: 't', exchanges: [] };
    expect(ticketDoc(doc)).toBe(doc);
    expect(ticketDoc(OLD)).toMatchObject({ requester: 'MARTIN Camille', domain: 'Agenda' });
    for (const j of [null, [], 'x', 3]) expect(ticketDoc(j)).toBeNull();
  });

  test('le détail d\'une demande affiche l\'ancienne réponse comme avant', () => {
    expect(hdSummary(OLD)).toEqual({
      hd: 111111, title: 'Afficher le fuseau horaire', requester: 'MARTIN Camille', createdAt: '2026-11-19T12:52:00.815874',
      status: 'New', priority: 'Medium', assignee: 'abc', kind: 'Idee', domain: 'Agenda', severity: null, clients: 1,
      teamsUrl: 'https://teams.microsoft.com/l/message/1', description: 'Le problème :\n\n  client en Chine',
      exchanges: [
        { id: 1, type: 'PublicResponse', date: '2026-11-19T13:00:00', author: 'MARTIN Camille', requester: true, teams: true, files: 1, text: 'Précision' },
        { id: 2, type: 'InternalNote', date: '2026-11-19T14:00:00', author: 'sam', requester: false, teams: false, files: 0, text: 'Vu,\n\nje regarde' },
      ],
    });
  });
});
