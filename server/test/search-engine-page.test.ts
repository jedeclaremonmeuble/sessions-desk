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
