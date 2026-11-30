// Page : que faire des documents partagés avec le serveur à chaque état reçu (docsPlan, extraite de app.js).
import { describe, expect, test } from 'vitest';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
const m = /\nfunction docsPlan\(stamps, now, keys, seen, known, local, pending\) \{[\s\S]*?\n\}\n/.exec(js);
if (!m) throw new Error('docsPlan introuvable dans la page');
type Plan = { fetch: string[]; drop: string[]; give: string[] };
const docsPlan = new Function(`${m[0]}; return docsPlan;`)() as (stamps: unknown, now: number, keys: string[], seen: object, known: object, local: object, pending: object) => Plan;

describe('documents de la page : ce qu’elle demande, efface et donne', () => {
  test('une date du serveur plus récente que la dernière lue par cette page : le texte est demandé', () => {
    expect(docsPlan({ a: 20, b: 5 }, 30, ['a', 'b'], { b: 5 }, {}, { a: 'vieux', b: 'x' }, {})).toEqual({ fetch: ['a'], drop: [], give: [] });
  });
  test('absent du serveur alors qu’il en venait : effacé ailleurs, on l’efface ici', () => {
    expect(docsPlan({}, 30, ['a'], {}, { a: 10 }, { a: 'texte' }, {})).toEqual({ fetch: [], drop: ['a'], give: [] });
  });
  test('absent d’un état calculé AVANT notre dernière écriture : on attend le suivant', () => {
    expect(docsPlan({}, 10, ['a'], {}, { a: 10 }, { a: 'texte' }, {})).toEqual({ fetch: [], drop: [], give: [] });
  });
  test('absent du serveur et jamais reçu de lui : ce navigateur le lui donne', () => {
    expect(docsPlan({}, 30, ['a', 'vide'], {}, {}, { a: 'texte', vide: '' }, {})).toEqual({ fetch: [], drop: [], give: ['a'] });
  });
  test('une clé en cours d’écriture ou de lecture est laissée tranquille', () => {
    expect(docsPlan({ a: 20 }, 30, ['a', 'b'], {}, { b: 3 }, { a: 'x', b: 'y' }, { a: true, b: true })).toEqual({ fetch: [], drop: [], give: [] });
  });
  test('seules les clés demandées comptent ; serveur ancien (pas de dates) : rien', () => {
    expect(docsPlan({ autre: 99 }, 100, ['a'], {}, {}, { a: '' }, {})).toEqual({ fetch: [], drop: [], give: [] });
    expect(docsPlan(undefined, 100, ['a'], {}, { a: 1 }, { a: 'x' }, {})).toEqual({ fetch: [], drop: [], give: [] });
  });
});
