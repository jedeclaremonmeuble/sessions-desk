// Connecteur « tickets » (tickets.ts) : forme d'une référence, adresse, commande de lecture — tout vient du fichier du
// poste ; les anciennes clés (ui.ticketUrl, ui.ticketLabel, launcher.ticketApi) restent lues en secours.
import { describe, expect, test } from 'vitest';
import { lookupArgs, parseTickets, refPrefixOf, ticketIdOf, ticketIdOfRef, ticketIdsIn, ticketRef, ticketUrlOf, ticketsView } from '../src/tickets.ts';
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
      .toEqual({ pattern: 'TK(\\d+)', ref: 'TK{id}', url: 'https://tickets.example.com/v/{id}/vue', label: 'Suivi', lookup: ['node', 'C:\\outils\\t.mjs', 'lire', '{id}'] });
  });
  test('anciennes clés en secours : préfixe d’adresse, nom, script du lanceur', () => {
    const t = parseTickets({ pattern: 'ABC-\\d{6}' }, { ui: { ticketUrl: 'https://tickets.example.com/t/', ticketLabel: 'Outil' }, ticketApi: 'C:\\o\\t.py', python: 'py' });
    expect(t).toEqual({ pattern: 'ABC-\\d{6}', ref: 'ABC-{id}', url: 'https://tickets.example.com/t/{id}', label: 'Outil',
      lookup: ['py', '-X', 'utf8', 'C:\\o\\t.py', 'ticket', '{id}', '--max-chars', '4000'] });
    expect(ticketsView(t)).toEqual({ pattern: 'ABC-\\d{6}', ref: 'ABC-{id}', url: 'https://tickets.example.com/t/{id}', label: 'Outil', lookup: true });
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
