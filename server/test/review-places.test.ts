// Lieux d'une session pour la relecture du diff (review-places.ts) : fichiers écrits → worktrees, pull request (avec
// ou sans worktree), dossier git de la session ; ordre de la rangée et lieu ouvert d'abord. Fonction PURE, chemins fictifs.
import { describe, expect, test } from 'vitest';
import { sessionPlaces, type PlacesIn } from '../src/review-places.ts';

const ROOT = 'C:\\code\\shop', SHARED = `${ROOT}\\.claude\\worktrees\\shared`, FIX = `${ROOT}\\.claude\\worktrees\\fix-total`, DOCS = 'C:\\code\\docs-wt';
const ROOTS = [SHARED, FIX, DOCS, ROOT];                                    // du plus profond au moins profond
const locate = (abs: string): string | null => ROOTS.find((r) => abs.toLowerCase().startsWith(r.toLowerCase() + '\\')) ?? null;
const BRANCH: Record<string, string> = { [FIX]: 'fix/total', [DOCS]: 'docs/guide', [ROOT]: 'main' };
const input = (more: Partial<PlacesIn>): PlacesIn => ({ files: [], locate, home: null, prDir: null, pr: null, branchOf: (d) => BRANCH[d] ?? null, ...more });
const f = (path: string, at: number | null = 100) => ({ path, at });
const id = (d: string): string => d.toLowerCase();

describe('sessionPlaces', () => {
  test('lancée dans un worktree partagé, elle écrit dans un autre : celui-là s’ouvre, le dossier git reste offert en dernier', () => {
    const r = sessionPlaces(input({ home: SHARED, files: [f(`${FIX}\\src\\total.ts`, 300), f(`${FIX}\\test\\total.test.ts`, 200), f('C:\\temp\\note.md', 400)] }));
    expect(r).toEqual({
      places: [{ id: id(FIX), dir: FIX, branch: 'fix/total', files: 2, at: 300, pr: null, home: false, gone: false }, { id: id(SHARED), dir: SHARED, branch: null, files: 0, at: null, pr: null, home: true, gone: false }],
      open: id(FIX), outside: 1,
    });
  });
  test('le worktree de la pull request passe avant l’écriture la plus récente, même sans fichier écrit par ses outils', () => {
    const r = sessionPlaces(input({ home: ROOT, prDir: FIX, pr: 42, files: [f(`${DOCS}\\guide.md`, 900)] }));
    expect(r.open).toBe(id(FIX));
    expect(r.places.map((p) => [p.dir, p.files, p.pr, p.home])).toEqual([[DOCS, 1, null, false], [FIX, 0, 42, false], [ROOT, 0, null, true]]);
  });
  test('deux worktrees écrits : le plus récent d’abord ; le dossier git, écrit lui aussi, reste dernier', () => {
    const r = sessionPlaces(input({ home: ROOT, files: [f(`${ROOT}\\README.md`, 950), f(`${DOCS}\\a.md`, 100), f(`${FIX}\\a.ts`, 500), f(`${FIX}\\b.ts`, 200)] }));
    expect(r.places.map((p) => p.dir)).toEqual([FIX, DOCS, ROOT]);
    expect(r.open).toBe(id(ROOT));                                          // écriture la plus récente
    expect(r.places[2]).toMatchObject({ files: 1, at: 950, home: true, branch: 'main' });
  });
  test('la pull request est dans le dossier git de la session : un seul lieu, le cas ordinaire', () => {
    const r = sessionPlaces(input({ home: FIX, prDir: FIX.toUpperCase(), pr: 7, files: [f(`${FIX}\\a.ts`)] }));
    expect(r.places).toEqual([{ id: id(FIX), dir: FIX, branch: 'fix/total', files: 1, at: 100, pr: 7, home: true, gone: false }]);
    expect(r.open).toBe(id(FIX));
  });
  test('aucune écriture ni pull request : le dossier git seul ; rien du tout : aucun lieu', () => {
    expect(sessionPlaces(input({ home: ROOT }))).toEqual({ places: [{ id: id(ROOT), dir: ROOT, branch: 'main', files: 0, at: null, pr: null, home: true, gone: false }], open: id(ROOT), outside: 0 });
    expect(sessionPlaces(input({ files: [f('C:\\temp\\x.md')] }))).toEqual({ places: [], open: null, outside: 1 });
  });
  test('une écriture sans date compte, et ne passe pas devant une écriture datée', () => {
    const r = sessionPlaces(input({ files: [f(`${DOCS}\\a.md`, null), f(`${FIX}\\a.ts`, 5)] }));
    expect(r.places.map((p) => [p.dir, p.at])).toEqual([[FIX, 5], [DOCS, null]]);
  });
});

describe('sessionPlaces, pull request sans worktree', () => {
  const GONE = { dir: ROOT, number: 42, branch: 'fix/parti' };
  test('worktree supprimé, fichiers disparus : la PR s’ouvre, lue dans son dépôt, avant le dossier git partagé', () => {
    const r = sessionPlaces(input({ home: SHARED, pr: 42, prGone: GONE, files: [f('C:\\temp\\note.md')] }));
    expect(r.places).toEqual([
      { id: `${id(ROOT)}#pr42`, dir: ROOT, branch: 'fix/parti', files: 0, at: null, pr: 42, home: false, gone: true },
      { id: id(SHARED), dir: SHARED, branch: null, files: 0, at: null, pr: null, home: true, gone: false },
    ]);
    expect(r.open).toBe(`${id(ROOT)}#pr42`);
  });
  test('son dépôt est aussi le dossier git de la session : deux lieux distincts, la PR d’abord', () => {
    const r = sessionPlaces(input({ home: ROOT, pr: 42, prGone: GONE }));
    expect(r.places.map((p) => [p.id, p.gone, p.home, p.branch])).toEqual([[`${id(ROOT)}#pr42`, true, false, 'fix/parti'], [id(ROOT), false, true, 'main']]);
    expect(r.open).toBe(`${id(ROOT)}#pr42`);
  });
  test('une écriture encore sur le disque passe avant : la PR sans worktree reste offerte, après elle', () => {
    const r = sessionPlaces(input({ home: SHARED, pr: 42, prGone: GONE, files: [f(`${DOCS}\\a.md`)] }));
    expect(r.places.map((p) => p.id)).toEqual([id(DOCS), `${id(ROOT)}#pr42`, id(SHARED)]);
    expect(r.open).toBe(id(DOCS));
  });
  test('un worktree porte la branche de la PR : c’est lui le lieu, pas la lecture dans le dépôt', () => {
    const r = sessionPlaces(input({ home: SHARED, prDir: FIX, pr: 42, prGone: GONE }));
    expect(r.places.map((p) => [p.id, p.gone])).toEqual([[id(FIX), false], [id(SHARED), false]]);
    expect(r.open).toBe(id(FIX));
  });
});
