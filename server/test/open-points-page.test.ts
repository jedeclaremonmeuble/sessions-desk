// Page : points restés ouverts d'une session (pointsOf, pointsTag, pointLine, pointPick : PURES, extraites de app.js
// et exécutées seules) — la pastille de la ligne, la ligne d'un point, et « Reprendre » qui recopie un point dans la
// zone de réponse sans rien envoyer.
import { describe, expect, test } from 'vitest';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
function extract(name: string, sig: string): (...a: unknown[]) => any {
  const m = new RegExp(`\\nfunction ${name}\\(${sig}\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js);
  if (!m) throw new Error(`${name} introuvable dans la page`);
  return new Function('T', `${m[0]}; return ${name};`)((fr: string) => fr) as (...a: unknown[]) => any;
}
const pointsOf = extract('pointsOf', 'it');
const pointsTag = extract('pointsTag', 'n');
const pointLine = extract('pointLine', 'p');
const pointPick = extract('pointPick', 'v, p');

const P1 = { id: 'a', text: 'Re-vérifier la fiche 111111111', wait: '', since: 1 };
const P2 = { id: 'b', text: 'Relancer la carte 10297', wait: 'fin du ticket HD-111111', since: 2 };

describe('points restés ouverts — page', () => {
  test('les points d\'un élément : rien sans liste, les entrées mal formées ignorées', () => {
    expect(pointsOf(null)).toEqual([]);
    expect(pointsOf({})).toEqual([]);
    expect(pointsOf({ openPoints: 'x' })).toEqual([]);
    expect(pointsOf({ openPoints: [P1, null, { id: 'c' }, P2] })).toEqual([P1, P2]);
  });
  test('la pastille compte les points, et ne dit rien quand il n\'y en a pas', () => {
    expect(pointsTag(0)).toBe('');
    expect(pointsTag(1)).toBe('📌 1 point ouvert');
    expect(pointsTag(3)).toBe('📌 3 points ouverts');
  });
  test('la ligne d\'un point dit ce qu\'il attend', () => {
    expect(pointLine(P1)).toBe('Re-vérifier la fiche 111111111');
    expect(pointLine(P2)).toBe('Relancer la carte 10297 — attend : fin du ticket HD-111111');
  });
  test('« Reprendre » : le point devient la réponse, ou s\'y ajoute sur une ligne', () => {
    expect(pointPick('', P1)).toBe('Re-vérifier la fiche 111111111');
    expect(pointPick('  \n', P1)).toBe('Re-vérifier la fiche 111111111');
    expect(pointPick('Deux choses :\n', P1)).toBe('Deux choses :\nRe-vérifier la fiche 111111111');
    const two = pointPick(pointPick('', P1), P2);
    expect(two).toBe('Re-vérifier la fiche 111111111\nRelancer la carte 10297');
    expect(pointPick(two, P1)).toBe(two);   // déjà recopié : pas de doublon
  });
});
