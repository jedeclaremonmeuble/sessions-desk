// Page : fonctions PURES de la relecture du diff (?view=review) — rvParse (diff unifié → lignes numérotées) et rvPick
// (fichier à ouvrir), extraites de app.js et exécutées seules ; et l'adresse de la vue (routeUrl / routeParse).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { PAGE_DIR } from './helpers.ts';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
function extract(name: string, sig: string): (...a: any[]) => any {
  const m = new RegExp(`\\nfunction ${name}\\(${sig}\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js);
  if (!m) throw new Error(`${name} introuvable dans la page`);
  return new Function(`${m[0]}; return ${name};`)() as (...a: any[]) => any;
}
const rvParse = extract('rvParse', 'text'), rvPick = extract('rvPick', 'files, current');
const routeUrl = extract('routeUrl', 'r'), routeParse = extract('routeParse', 'search');

const DIFF = [
  'diff --git a/a.ts b/a.ts', 'index 1111111..2222222 100644', '--- a/a.ts', '+++ b/a.ts',
  '@@ -1,3 +1,4 @@', ' un', '-deux', '+DEUX', ' trois', '+quatre',
  '@@ -40,2 +41,2 @@ function f() {', ' avant', '-fin', '\\ No newline at end of file', '+fin', '',
].join('\n');

describe('rvParse', () => {
  test('l’en-tête du fichier est laissé de côté ; chaque ligne porte son type et ses numéros', () => {
    const r = rvParse(DIFF);
    expect(r.map((x: { t: string }) => x.t).join('')).toBe('hcdacahcdma');
    expect(r.slice(1, 6).map((x: { o: number | null; n: number | null; s: string }) => [x.o, x.n, x.s])).toEqual([[1, 1, 'un'], [2, null, 'deux'], [null, 2, 'DEUX'], [3, 3, 'trois'], [null, 4, 'quatre']]);
  });
  test('un second bloc repart de ses propres numéros ; la remarque de git n’en a pas', () => {
    const r = rvParse(DIFF).slice(6);
    expect(r[0]).toMatchObject({ t: 'h', s: '@@ -40,2 +41,2 @@ function f() {' });
    expect(r.slice(1).map((x: { o: number | null; n: number | null }) => [x.o, x.n])).toEqual([[40, 41], [41, null], [null, null], [null, 42]]);
    expect(r[3]).toMatchObject({ t: 'm', s: 'No newline at end of file' });
  });
  test('fins de ligne CRLF, ligne de contexte vide, bloc d’une seule ligne, texte vide', () => {
    expect(rvParse('@@ -1 +1 @@\r\n-a\r\n+b\r\n \r\n')).toEqual([
      { t: 'h', o: null, n: null, s: '@@ -1 +1 @@' }, { t: 'd', o: 1, n: null, s: 'a' }, { t: 'a', o: null, n: 1, s: 'b' }, { t: 'c', o: 2, n: 2, s: '' },
    ]);
    expect(rvParse('')).toEqual([]); expect(rvParse(null)).toEqual([]);
  });
  test('une ligne ajoutée qui commence par « ++ » ou « -- » reste une ligne du bloc', () => {
    expect(rvParse('@@ -1,1 +1,1 @@\n---x\n+++y').slice(1).map((x: { t: string; s: string }) => [x.t, x.s])).toEqual([['d', '--x'], ['a', '++y']]);
  });
});

describe('rvPick', () => {
  const fs = [{ path: '.env', secret: true, binary: false }, { path: 'img.png', secret: false, binary: true }, { path: 'a.ts', secret: false, binary: false }, { path: 'b.ts', secret: false, binary: false }];
  test('le fichier déjà ouvert s’il est encore là, sinon le premier qui se lit', () => {
    expect(rvPick(fs, 'b.ts')).toBe('b.ts');
    expect(rvPick(fs, 'parti.ts')).toBe('a.ts');
    expect(rvPick(fs, null)).toBe('a.ts');
  });
  test('rien de lisible : le premier ; liste vide : rien', () => {
    expect(rvPick(fs.slice(0, 2), null)).toBe('.env');
    expect(rvPick([], 'a.ts')).toBeNull(); expect(rvPick(null, null)).toBeNull();
  });
});

describe('adresse de la vue', () => {
  test('?view=review&dir=… : aller-retour sans perte, chemin Windows compris', () => {
    const dir = 'C:\\code\\mon depot-wt-x';
    const url = routeUrl({ view: 'review', dir });
    expect(url).toBe('?view=review&dir=' + encodeURIComponent(dir).replace(/%20/g, '+'));
    expect(routeParse(url)).toEqual({ view: 'review', dir });
  });
  test('sans dossier, la vue n’a pas d’adresse propre : vue d’ensemble', () => {
    expect(routeParse('?view=review')).toEqual({});
  });
});
