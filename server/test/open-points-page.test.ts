// Page : points restés ouverts d'une session (pointsOf, pointLine, pointPick, pointsPill : PURES, extraites de app.js
// et exécutées seules) — la ligne d'un point, « Reprendre » qui recopie un point dans la zone de réponse sans rien
// envoyer, et la pastille de la ligne, qui compte ensemble les points ouverts et les points d'attention pas encore vus.
import { describe, expect, test } from 'vitest';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
function extract(name: string, sig: string): (...a: unknown[]) => any {
  const m = new RegExp(`\\nfunction ${name}\\(${sig}\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js);
  if (!m) throw new Error(`${name} introuvable dans la page`);
  return new Function('T', `${m[0]}; return ${name};`)((fr: string) => fr) as (...a: unknown[]) => any;
}
const pointsOf = extract('pointsOf', 'it');
const pointLine = extract('pointLine', 'p');
const pointPick = extract('pointPick', 'v, p');
const pill = new RegExp('\\nfunction pointsPill\\(open, caveats\\) \\{[\\s\\S]*?\\n\\}\\n').exec(js);
if (!pill) throw new Error('pointsPill introuvable dans la page');
const pointsPill = new Function('T', 'pointLine', `${pill[0]}; return pointsPill;`)((fr: string) => fr, pointLine) as (open: unknown, caveats: unknown) => { level: string; text: string; tip: string } | null;
const note = (text: string, o: Record<string, unknown> = {}) => ({ id: '1', kind: 'note', text, ack: null, ...o });

const P1 = { id: 'a', text: 'Re-vérifier la fiche 111111111', wait: '', since: 1 };
const P2 = { id: 'b', text: 'Relancer la carte 10297', wait: 'fin du ticket HD-111111', since: 2 };

describe('points restés ouverts — page', () => {
  test('les points d\'un élément : rien sans liste, les entrées mal formées ignorées', () => {
    expect(pointsOf(null)).toEqual([]);
    expect(pointsOf({})).toEqual([]);
    expect(pointsOf({ openPoints: 'x' })).toEqual([]);
    expect(pointsOf({ openPoints: [P1, null, { id: 'c' }, P2] })).toEqual([P1, P2]);
  });
  test('la pastille compte les points ouverts, et ne dit rien quand il n\'y en a pas', () => {
    for (const [o, c] of [[[], []], [null, null], [undefined, [note('vu', { ack: { at: 1, how: 'seen' } })]], [[], [null, { id: '9' }]]]) expect(pointsPill(o, c)).toBeNull();
    expect(pointsPill([P1], [])).toMatchObject({ level: 'todo', text: '📌 1 point' });
    expect(pointsPill([P1, P2], null)).toMatchObject({ level: 'todo', text: '📌 2 points' });
  });
  test('un point d\'attention pas encore vu compte avec eux, et change l\'icône', () => {
    expect(pointsPill([], [note('une limite')])).toMatchObject({ level: 'pending', text: '⚠ 1 point' });
    expect(pointsPill([P1, P2], [note('une limite'), note('déjà vu', { ack: { at: 1, how: 'seen' } })])).toMatchObject({ level: 'pending', text: '⚠ 3 points' });
  });
  test('un choix par défaut à confirmer pèse plus ; confirmé, il ne compte plus', () => {
    expect(pointsPill([P1], [note('option A', { kind: 'default' })])).toMatchObject({ level: 'ko', text: '⚠ 2 points' });
    expect(pointsPill([P1], [note('option A', { kind: 'default', ack: { at: 1, how: 'confirmed' } })])).toMatchObject({ level: 'todo', text: '📌 1 point' });
  });
  test('l\'infobulle dit chaque point avec sa nature, ce qui est à lire d\'abord', () => {
    expect(pointsPill([P2], [note('une limite'), note('option A', { kind: 'default' })])!.tip)
      .toBe('À savoir : une limite\nChoix par défaut : option A\nÀ reprendre : Relancer la carte 10297 — attend : fin du ticket HD-111111');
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
