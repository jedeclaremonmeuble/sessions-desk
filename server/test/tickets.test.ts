// Connecteur « tickets » (tickets.ts) : forme d'une référence, adresse, commande de lecture — tout vient du fichier du
// poste ; les anciennes clés (ui.ticketUrl, ui.ticketLabel, launcher.ticketApi) ne sont plus lues.
import { describe, expect, test } from 'vitest';
import { lookupArgs, parseTickets, refPrefixOf, ticketIdOf, ticketIdOfRef, ticketIdsIn, ticketRef, ticketUrlOf, ticketsView, openingTicket, topicTicket } from '../src/tickets.ts';
import { BROADCAST_WINDOW_MS, broadcastRows, isHistoryFromSession } from '../src/quiet.ts';
import { moduleWarnings, parseModules } from '../src/modules.ts';

describe('tickets : le lanceur s’appuie dessus', () => {
  const env = { home: 'C:\\Users\\moi', localAppData: 'C:\\Users\\moi\\AppData\\Local', temp: 'C:\\t' };
  test('lanceur sans module « tickets » : on le dit dans la page ; avec, rien à dire', () => {
    expect(moduleWarnings(parseModules({ modules: { launcher: { root: 'C:\\lanceur' } } }, env))).toEqual([expect.stringContaining('modules.tickets')]);
    expect(moduleWarnings(parseModules({ modules: { launcher: { root: 'C:\\lanceur' }, tickets: { pattern: 'ABC-(\\d+)' } } }, env))).toEqual([]);
    expect(moduleWarnings(parseModules({ modules: {} }, env))).toEqual([]);
  });
});

describe('tickets : lecture du module', () => {
  test('sans motif valable : éteint', () => {
    expect(parseTickets(undefined)).toBeNull();
    expect(parseTickets({ pattern: '(' })).toBeNull();
    expect(parseTickets({ pattern: 'x*' })).toBeNull();
  });
  test('tout déclaré : gardé tel quel', () => {
    expect(parseTickets({ pattern: 'TK(\\d+)', ref: 'TK{id}', url: 'https://tickets.example.com/v/{id}/vue', label: ' Suivi ', lookup: ['node', 'C:\\outils\\t.mjs', 'lire', '{id}'] }))
      .toEqual({ pattern: 'TK(\\d+)', ref: 'TK{id}', url: 'https://tickets.example.com/v/{id}/vue', label: 'Suivi', lookup: ['node', 'C:\\outils\\t.mjs', 'lire', '{id}'], done: [] });
  });
  test('sans adresse, nom ni commande : pas de lien, pas de lecture — aucune clé de secours', () => {
    const t = parseTickets({ pattern: 'ABC-\\d{6}' });
    expect(t).toEqual({ pattern: 'ABC-\\d{6}', ref: 'ABC-{id}', url: '', label: '', lookup: [], done: [] });
    expect(ticketsView(t)).toEqual({ pattern: 'ABC-\\d{6}', ref: 'ABC-{id}', url: '', label: '', lookup: false });
  });
  test('adresse sans {id} : l’identifiant est collé au bout ; adresse non http : ignorée', () => {
    expect(parseTickets({ pattern: 'A-\\d+', url: 'https://tickets.example.com/t/' })!.url).toBe('https://tickets.example.com/t/{id}');
    expect(parseTickets({ pattern: 'A-\\d+', url: 'javascript:alert(1)' })!.url).toBe('');
  });
  test('début littéral du motif', () => {
    expect(refPrefixOf('ABC-\\d{6}')).toBe('ABC-');
    expect(refPrefixOf('\\bTK_(\\d+)')).toBe('TK_');
    expect(refPrefixOf('ABC\\-\\d+')).toBe('ABC-');
    expect(refPrefixOf('AB?C-\\d+')).toBe('A');
    expect(refPrefixOf('\\d+')).toBe('');
  });
});

describe('tickets : références', () => {
  const grp = parseTickets({ pattern: 'ABC-(\\d{4,10})' })!, bare = parseTickets({ pattern: 'ABC-\\d{4,10}' })!;
  test('identifiant : 1er groupe, sinon la référence sans ce qui entoure {id}', () => {
    expect(ticketIdOf(['ABC-111111', '111111'], grp)).toBe('111111');
    expect(ticketIdOf(['abc-111111'], bare)).toBe('111111');
    expect(ticketIdOfRef('ABC-111111', bare)).toBe('111111');
    expect(ticketIdOfRef('autre chose', bare)).toBe('autre chose');
  });
  test('cités dans un texte : dans l’ordre, sans doublon, pas un numéro plus long', () => {
    expect(ticketIdsIn('voir ABC-222222 puis abc-111111 et ABC-222222, pas ABC-1234567890123', grp)).toEqual(['222222', '111111']);
    expect(ticketIdsIn('rien ici', grp)).toEqual([]);
  });
  test('écriture et adresse', () => {
    expect(ticketRef('111111', grp)).toBe('ABC-111111');
    expect(ticketRef('111111', null)).toBe('111111');
    expect(ticketUrlOf('111111', parseTickets({ pattern: 'ABC-(\\d+)', url: 'https://tickets.example.com/t/{id}' }))).toBe('https://tickets.example.com/t/111111');
    expect(ticketUrlOf('111111', grp)).toBe('');
  });
  test('commande de lecture : {id} remplacé, sinon ajouté ; identifiant douteux refusé', () => {
    expect(lookupArgs('111111', parseTickets({ pattern: 'A-\\d+', lookup: ['node', 't.mjs', '{id}', '--json'] }))).toEqual(['node', 't.mjs', '111111', '--json']);
    expect(lookupArgs('111111', parseTickets({ pattern: 'A-\\d+', lookup: ['node', 't.mjs'] }))).toEqual(['node', 't.mjs', '111111']);
    expect(lookupArgs('../x', parseTickets({ pattern: 'A-\\d+', lookup: ['node', 't.mjs'] }))).toBeNull();
    expect(lookupArgs('111111', grp)).toBeNull();
  });
});

describe('tickets : sujet actuel d’une session', () => {
  const P = 'ABC-\\d{6}';
  test('la dernière référence tapée ; rien si elle est déjà dans le premier message', () => {
    expect(topicTicket([{ text: 'corrige l’export' }, { text: 'voir abc-111111 puis ABC-222222' }, { text: 'go' }], P)).toBe('ABC-222222');
    expect(topicTicket([{ text: 'ABC-111111 : export' }, { text: 'relance ABC-111111' }], P)).toBeNull();
    expect(topicTicket([{ text: 'go' }], P)).toBeNull();
    expect(topicTicket([], P)).toBeNull();
    // Ticket de départ : le seul que cite le premier message, tapé par la personne.
    expect(openingTicket([{ text: '/cadrage abc-111111' }, { text: 'voir ABC-222222' }], P)).toBe('ABC-111111');
    expect(openingTicket([{ text: 'compare ABC-111111 et ABC-222222' }], P)).toBeNull();
    expect(openingTicket([{ text: 'ABC-111111', foreign: true }], P)).toBeNull(); expect(openingTicket([], P)).toBeNull();
  });
  test('un message tapé par une autre session ne dit pas le sujet', () => {
    const consigne = { text: '📨 Session « Autre » (aaaa1111) : titre du fil, par exemple « ABC-111111 — Export »', foreign: true };
    expect(topicTicket([{ text: 'corrige l’export' }, consigne, { text: 'go' }], P)).toBeNull();
    expect(topicTicket([{ text: 'corrige l’export' }, { text: 'passe à ABC-222222' }, consigne], P)).toBe('ABC-222222');
  });
  test('ligne de l’historique venue d’une autre session : marque en tête, ou dans le collage qui en remplace le début', () => {
    const m = '📨 Session « Autre » (aaaa1111) : consigne';
    expect(isHistoryFromSession(m, {})).toBe(true);
    expect(isHistoryFromSession('[Pasted text #2]fin de la consigne', { 2: { id: 2, type: 'text', content: m } })).toBe(true);
    expect(isHistoryFromSession('[Pasted text #2 +12 lines] suite', { 2: { content: 'un texte collé par la personne' } })).toBe(false);
    expect(isHistoryFromSession('[Pasted text #3]suite', { 2: { content: m } })).toBe(false);
    expect(isHistoryFromSession('[Pasted text #1]suite', undefined)).toBe(false);
    expect(isHistoryFromSession('passe à ABC-222222', {})).toBe(false);
  });
  test('diffusion : le même texte dans trois sessions au même moment, quel que soit le numéro du collage', () => {
    const t = 'consigne pour toutes : titre du fil, par exemple « ABC-111111 — Export »', M = 60_000;
    const rows = [
      { sid: 'a', at: 0, display: t }, { sid: 'b', at: M, display: '[Pasted text #1][Pasted text #2]' + t }, { sid: 'c', at: 2 * M, display: '[Pasted text #4 +3 lines]' + t },
      { sid: 'a', at: 3 * M, display: 'go' }, { sid: 'b', at: 3 * M, display: 'passe à ABC-222222' },
    ];
    expect([...broadcastRows(rows)].sort()).toEqual([0, 1, 2]);
  });
  test('pas une diffusion : deux sessions seulement, la même session trois fois, des jours d’écart, une ligne sans heure', () => {
    const t = 'reprends ABC-222222', D = 86_400_000;
    expect(broadcastRows([{ sid: 'a', at: 0, display: t }, { sid: 'b', at: 1, display: t }]).size).toBe(0);
    expect(broadcastRows([{ sid: 'a', at: 0, display: t }, { sid: 'a', at: 1, display: t }, { sid: 'a', at: 2, display: t }]).size).toBe(0);
    expect(broadcastRows([{ sid: 'a', at: 0, display: t }, { sid: 'b', at: D, display: t }, { sid: 'c', at: 2 * D, display: t }]).size).toBe(0);
    expect(broadcastRows([{ sid: 'a', at: 0, display: t }, { sid: 'b', at: 1, display: t }, { sid: 'c', at: null, display: t }]).size).toBe(0);
    expect(broadcastRows([{ sid: 'a', at: 0, display: t }, { sid: 'b', at: 1, display: t }, { sid: 'c', at: BROADCAST_WINDOW_MS + 1, display: t }]).size).toBe(0);
  });
});
