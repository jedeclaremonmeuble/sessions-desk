// Page : lieux d'une session dans la relecture du diff — rvPlacePick (le lieu à ouvrir), rvPlaceWhy (pourquoi un
// lieu est offert) et l'adresse d'une pull request relue sans worktree (routeUrl / routeParse). Fonctions PURES
// extraites de app.js et exécutées seules.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { PAGE_DIR } from './helpers.ts';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
const src = (name: string, sig: string): string => {
  const m = new RegExp(`\\nfunction ${name}\\(${sig}\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js);
  if (!m) throw new Error(`${name} introuvable dans la page`);
  return m[0];
};
const { rvPlacePick, rvPlaceWhy, routeUrl, routeParse } = new Function(`${src('rvPlacePick', 'P, stored')}${src('rvPlaceWhy', 'p, W')}${src('routeUrl', 'r')}${src('routeParse', 'search')}; return { rvPlacePick, rvPlaceWhy, routeUrl, routeParse };`)() as Record<string, (...a: any[]) => any>;

const HOME = { id: 'c:\\code\\shop', dir: 'C:\\code\\shop' }, FIX = { id: 'c:\\code\\shop\\.claude\\worktrees\\fix-total', dir: 'C:\\code\\shop\\.claude\\worktrees\\fix-total' };
const GONE = { id: 'c:\\code\\shop#pr42', dir: 'C:\\code\\shop', gone: true, pr: 42 };
const P = { places: [FIX, GONE, HOME], open: FIX.id };

describe('rvPlacePick', () => {
  test('le lieu que le serveur propose, à défaut de choix fait à la main', () => {
    expect(rvPlacePick!(P, null)).toBe(FIX);
  });
  test('le lieu choisi à la main s’il est encore offert, sinon celui du serveur', () => {
    expect(rvPlacePick!(P, HOME.id)).toBe(HOME);
    expect(rvPlacePick!(P, 'c:\\code\\parti')).toBe(FIX);
  });
  test('une pull request sans worktree est un lieu à part, même dans le dossier d’un autre lieu', () => {
    expect(rvPlacePick!(P, GONE.id)).toBe(GONE);
    expect(rvPlacePick!({ places: [GONE, HOME], open: GONE.id }, null)).toBe(GONE);
  });
  test('sans lieux (route en échec, session sans rien) : null, on reste où l’on est', () => {
    expect(rvPlacePick!(null, FIX.id)).toBeNull();
    expect(rvPlacePick!({ places: [], open: null }, null)).toBeNull();
    expect(rvPlacePick!({ places: [HOME], open: 'c:\\ailleurs' }, null)).toBeNull();
  });
});

describe('rvPlaceWhy', () => {
  const W = { wrote: (n: number) => `${n} écrit(s)`, pr: (n: number) => `PR #${n}`, gone: (n: number) => `PR #${n} sans worktree`, home: 'dossier git' };
  test('chaque raison, dans l’ordre écritures, pull request, dossier git', () => {
    expect(rvPlaceWhy!({ files: 3, pr: 42, home: true }, W)).toBe('3 écrit(s) · PR #42 · dossier git');
    expect(rvPlaceWhy!({ files: 0, pr: 42, home: false }, W)).toBe('PR #42');
    expect(rvPlaceWhy!({ files: 0, pr: null, home: true }, W)).toBe('dossier git');
    expect(rvPlaceWhy!({ files: 0, pr: null, home: false }, W)).toBe('');
  });
  test('pull request sans worktree : dite comme telle', () => {
    expect(rvPlaceWhy!({ files: 0, pr: 42, home: false, gone: true }, W)).toBe('PR #42 sans worktree');
  });
});

describe('adresse d’une pull request relue sans worktree', () => {
  const dir = 'C:\\code\\shop';
  test('le numéro de la PR suit le dossier, et revient à la lecture', () => {
    const url = routeUrl!({ view: 'review', dir, pr: 42 });
    expect(url).toContain('&pr=42');
    expect(routeParse!(url)).toEqual({ view: 'review', dir, pr: 42 });
  });
  test('sans PR, ou avec un numéro qui n’en est pas un : la relecture du dossier', () => {
    expect(routeUrl!({ view: 'review', dir })).not.toContain('pr=');
    for (const bad of ['0', '-1', 'abc', '1e3', '']) expect(routeParse!(`?view=review&dir=${encodeURIComponent(dir)}&pr=${bad}`)).toEqual({ view: 'review', dir });
  });
});
