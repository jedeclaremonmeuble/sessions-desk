// Page : ce que la recherche montre quand un serveur Typesense répond (module « search ») — les plages à surligner
// données par le serveur (markParts) et le moteur nommé dans l'en-tête (findEngine), extraits de page/app.js.
import { describe, expect, test } from 'vitest';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
function extract(name: string, sig: string): (...a: unknown[]) => any {
  const m = new RegExp(`\\nfunction ${name}\\(${sig}\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js);
  if (!m) throw new Error(`${name} introuvable dans la page`);
  return new Function('T', `${m[0]}; return ${name};`)((fr: string) => fr) as (...a: unknown[]) => any;
}
const markParts = extract('markParts', 'text, marks');
const findEngine = extract('findEngine', 'r');
const snipWho = extract('snipWho', 'role');
const findReopenPath = extract('findReopenPath', 'h, peers');
const findPurgedNote = new Function('T', `${/\nfunction findPurgedNote\(h\) \{[\s\S]*?\n\}\n/.exec(js)![0]}; return findPurgedNote;`)((fr: string) => fr) as (h: unknown) => string;
const matchedLabel = extract('matchedLabel', 'field');
const findCount = new Function('T', 'matchedLabel', `${/\nfunction findCount\(h\) \{[\s\S]*?\n\}\n/.exec(js)![0]}; return findCount;`)((fr: string) => fr, matchedLabel) as (h: unknown) => string;
const findFiltersNote = new Function('T', 'LOCALE', `${/\nfunction findFiltersNote\(r\) \{[\s\S]*?\n\}\n/.exec(js)![0]}; return findFiltersNote;`)((fr: string) => fr, 'fr-FR') as (r: unknown) => string;

describe('markParts', () => {
  test('découpe le texte aux plages données, dans l’ordre', () => {
    expect(markParts('les factures de mars', [[16, 20], [4, 12]])).toEqual([['les ', false], ['factures', true], [' de ', false], ['mars', true]]);
    expect(markParts('mot', [[0, 3]])).toEqual([['mot', true]]);
  });
  test('une plage hors du texte, vide, mal formée ou qui en chevauche une autre est ignorée', () => {
    expect(markParts('abcdef', [[2, 2], [4, 99], [-1, 2], 'x', [0, 3], [1, 2]])).toEqual([['abc', true], ['def', false]]);
    expect(markParts('abc', null)).toEqual([['abc', false]]);
    expect(markParts('', [[0, 1]])).toEqual([]);
  });
});

describe('snipWho', () => {
  test('la personne, l’agent, un appel d’outil', () => {
    expect([snipWho('user'), snipWho('assistant'), snipWho('tool'), snipWho(undefined)]).toEqual(['🧑 toi', '🤖 Claude', '🔧 outil', '🤖 Claude']);
  });
});

describe('une session trouvée par sa fiche', () => {
  test('findCount : ses messages, sinon le champ de sa fiche qui porte le mot', () => {
    expect(findCount({ count: 1 })).toBe('1 message');
    expect(findCount({ count: 3, matched: [{ field: 'title' }] })).toBe('3 messages');
    expect(findCount({ count: 0, matched: [{ field: 'title' }, { field: 'recap' }, { field: 'title' }] })).toBe('par son titre, résumé');
    expect(findCount({ count: 0 })).toBe('0 message');
    expect(matchedLabel('cwd')).toBe('dossier'); expect(matchedLabel('autre')).toBe('autre');
  });
});

describe('findFiltersNote', () => {
  test('rien sans filtre', () => {
    expect(findFiltersNote(null)).toBe(''); expect(findFiltersNote({ hits: [] })).toBe('');
  });
  test('les filtres appliqués, dans l’ordre : dates, dépôt, rôle', () => {
    const since = new Date(2026, 10, 30).toISOString(), before = new Date(2026, 11, 7).toISOString();
    expect(findFiltersNote({ filters: { since, before, repo: 'mon-appli', role: 'tool' } })).toBe(' · depuis le 30/11/2026, avant le 07/12/2026, dépôt mon-appli, commandes et fichiers');
    expect(findFiltersNote({ filters: { role: 'user' } })).toBe(' · tes messages');
  });
  test('un filtre illisible, un filtre que la recherche locale ignore', () => {
    expect(findFiltersNote({ badFilters: ['depuis:hier'] })).toBe(' · filtre illisible : depuis:hier');
    expect(findFiltersNote({ ignored: ['depuis:7j', 'role:toi'] })).toBe(' · filtre ignoré par la recherche locale : depuis:7j role:toi');
  });
});

describe('findPurgedNote', () => {
  test('dit que la session ne se reprend plus, et sur quel poste', () => {
    expect(findPurgedNote({})).toBe('Son transcript n’existe plus : la session ne se reprend plus. Ce que l’index en garde reste cherchable.');
    expect(findPurgedNote({ machine: 'bureau' })).toContain('n’existe plus sur bureau :');
  });
});

describe('findReopenPath', () => {
  test('sur ce poste, ou par le relais du poste qui tient la session', () => {
    expect(findReopenPath({ sessionId: 'abc' })).toBe('/api/reopen?id=abc');
    expect(findReopenPath({ sessionId: 'abc', machine: 'bureau 2' }, [null, { name: 'bureau 2' }])).toBe('/api/peer/bureau%202/reopen?id=abc');
    // Un poste que celui-ci n'affiche pas : pas de relais vers lui.
    expect(findReopenPath({ sessionId: 'abc', machine: 'ailleurs' }, [{ name: 'bureau 2' }])).toBeNull();
    expect(findReopenPath({ sessionId: 'abc', machine: 'ailleurs' }, undefined)).toBeNull();
  });
});

describe('findEngine', () => {
  test('rien pour la recherche locale seule', () => {
    expect(findEngine(null)).toBe(''); expect(findEngine({ hits: [] })).toBe('');
  });
  test('Typesense, et un index en retard', () => {
    expect(findEngine({ engine: 'typesense' })).toBe(' · par pertinence (Typesense)');
    expect(findEngine({ engine: 'typesense', pushError: 'clé absente' })).toBe(' · par pertinence (Typesense) — index en retard : clé absente');
  });
  test('la recherche locale a répondu à sa place : pourquoi', () => {
    expect(findEngine({ engine: 'local', fallback: 'unreachable' })).toBe(' · recherche locale (Typesense : serveur injoignable)');
    expect(findEngine({ engine: 'local', fallback: 'key' })).toBe(' · recherche locale (Typesense : clé absente ou refusée)');
    expect(findEngine({ engine: 'local', fallback: 'empty' })).toBe(' · recherche locale (Typesense : index pas encore créé)');
    expect(findEngine({ engine: 'local', fallback: 'error' })).toBe(' · recherche locale (Typesense : erreur du serveur)');
  });
});
