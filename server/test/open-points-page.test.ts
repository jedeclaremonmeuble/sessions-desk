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
const stateHit = extract('stateHit', 'it, st');
// pointsBoard appelle pointsOf : les deux sont découpées ensemble.
const pointsBoard = (() => {
  const src = [['pointsOf', 'it'], ['pointsBoard', 'items, closed']].map(([name, sig]) => {
    const m = new RegExp(`\\nfunction ${name}\\(${sig}\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js); if (!m) throw new Error(`${name} introuvable dans la page`); return m[0];
  }).join(';');
  return new Function(`${src}; return pointsBoard;`)() as (items: unknown, closed?: unknown) => { rows: { key: string; kind: string; title: string; points: unknown[] }[]; total: number; waiting: number; closed: number };
})();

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
  test('filtre « etat:points » : les sessions qui ont au moins un point', () => {
    expect(stateHit({ state: 'idle', openPoints: [P1] }, 'points')).toBe(true);
    expect(stateHit({ state: 'idle', openPoints: [] }, 'points')).toBe(false);
    expect(stateHit({ state: 'idle' }, 'points')).toBe(false);
    expect(stateHit(null, 'points')).toBe(false);
  });
  test('écran transverse : sessions de ce poste, puis des autres, puis fermées ; le point le plus ancien en premier', () => {
    const items = [
      { key: 'a', sessionId: 'a', kind: 'open', title: 'Récent', state: 'idle', openPoints: [{ ...P1, since: 50 }] },
      { key: 'b', sessionId: 'b', kind: 'open', title: 'Ancien', state: 'busy', openPoints: [{ ...P1, since: 9 }, P2] },
      { key: 'c', sessionId: 'c', kind: 'peer', machine: 'portable', name: 'Ailleurs', state: 'idle', openPoints: [P2] },
      { key: 'd', sessionId: 'd', kind: 'open', title: 'Sans point', state: 'idle' },
      { key: 'e', sessionId: 'e', kind: 'closed', title: 'Fermée de la liste', openPoints: [P1] },
    ];
    const closed = [{ sessionId: 'z', title: 'Fermée hier', points: [P1] }, { sessionId: 'a', title: 'Déjà ouverte', points: [P2] }, { sessionId: 'y', title: 'Vide', points: [] }, null];
    const v = pointsBoard(items, closed);
    expect(v.rows.map((r) => [r.key, r.kind, r.title, r.points.length])).toEqual([['b', 'open', 'Ancien', 2], ['a', 'open', 'Récent', 1], ['c', 'peer', 'Ailleurs', 1], ['z', 'closed', 'Fermée hier', 1]]);
    expect(v).toMatchObject({ total: 5, waiting: 2, closed: 1 });
    expect(pointsBoard(null)).toEqual({ rows: [], total: 0, waiting: 0, closed: 0 });
  });
  test('câblage de l’écran : adresse, touche, menu ; ouvrir un autre écran ou une session le ferme', () => {
    expect(js).toMatch(/'hosts', 'chats', 'points',/);
    expect(js).toContain("pointsMode ? 'points' :");
    expect(js).toContain("else if (r.view === 'points') openPoints();");
    expect(js).toContain("else if (e.key === 'i') { pointsMode ? closePoints() : openPoints(); }");
    expect(js).toContain("$('pointsbtn').onclick = () => pointsMode ? closePoints() : openPoints();");
    expect(js).toContain('if (pointsMode) { renderPoints(force); return; }');
    for (const f of ['openBoard', 'openMosaic', 'openChats', 'openLauncher', 'openDeploys', 'openWorktrees', 'openHosts', 'openNew', 'openBc']) expect(js, f).toMatch(new RegExp(`\\nfunction ${f}\\([^)]*\\) \\{[^\\n]*\\n?[^\\n]*pointsMode = false;`));
    expect(js).toMatch(/\n {2}selected = key; lastScreen = null;[^\n]*pointsMode = false;/);   // select : ouvrir une session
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
