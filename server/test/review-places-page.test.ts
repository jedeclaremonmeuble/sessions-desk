// Page : lieux d'une session dans la relecture du diff — rvPlacePick (le lieu à ouvrir) et rvPlaceWhy (pourquoi un
// lieu est offert). Fonctions PURES extraites de app.js et exécutées seules.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { PAGE_DIR } from './helpers.ts';

const js = readFileSync(join(PAGE_DIR, 'app.js'), 'utf8').replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
const src = (name: string, sig: string): string => {
  const m = new RegExp(`\\nfunction ${name}\\(${sig}\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js);
  if (!m) throw new Error(`${name} introuvable dans la page`);
  return m[0];
};
const { rvPlacePick, rvPlaceWhy } = new Function(`${src('rvPlacePick', 'P, stored, dir')}${src('rvPlaceWhy', 'p, W')}; return { rvPlacePick, rvPlaceWhy };`)() as Record<string, (...a: any[]) => any>;

const HOME = 'C:\\code\\shop', FIX = 'C:\\code\\shop\\.claude\\worktrees\\fix-total', DOCS = 'C:\\code\\docs-wt';
const P = { places: [{ dir: FIX }, { dir: DOCS }, { dir: HOME }], open: FIX };

describe('rvPlacePick', () => {
  test('le lieu que le serveur propose, à défaut de choix fait à la main', () => {
    expect(rvPlacePick!(P, null, HOME)).toBe(FIX);
  });
  test('le lieu choisi à la main s’il est encore offert (casse et séparateurs ignorés), sinon celui du serveur', () => {
    expect(rvPlacePick!(P, 'c:/code/docs-wt', HOME)).toBe(DOCS);
    expect(rvPlacePick!(P, 'C:\\code\\parti', HOME)).toBe(FIX);
  });
  test('sans lieux (route en échec, session sans rien) : le dossier demandé', () => {
    expect(rvPlacePick!(null, FIX, HOME)).toBe(HOME);
    expect(rvPlacePick!({ places: [], open: null }, null, HOME)).toBe(HOME);
    expect(rvPlacePick!({ places: [{ dir: HOME }], open: 'C:\\ailleurs' }, null, HOME)).toBe(HOME);
  });
});

describe('rvPlaceWhy', () => {
  const W = { wrote: (n: number) => `${n} écrit(s)`, pr: (n: number) => `PR #${n}`, home: 'dossier git' };
  test('chaque raison, dans l’ordre écritures, pull request, dossier git', () => {
    expect(rvPlaceWhy!({ files: 3, pr: 42, home: true }, W)).toBe('3 écrit(s) · PR #42 · dossier git');
    expect(rvPlaceWhy!({ files: 0, pr: 42, home: false }, W)).toBe('PR #42');
    expect(rvPlaceWhy!({ files: 0, pr: null, home: true }, W)).toBe('dossier git');
    expect(rvPlaceWhy!({ files: 0, pr: null, home: false }, W)).toBe('');
  });
});
