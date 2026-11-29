// Page : wtRows, fonction PURE de l'écran Worktrees (🌿), extraite de app.js avec ses deux tables et exécutée seule.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { PAGE_DIR } from './helpers.ts';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
const table = (name: string): string => { const m = new RegExp(`\\nconst ${name} = \\{[^\\n]*\\};\\n`).exec(js); if (!m) throw new Error(`${name} introuvable dans la page`); return m[0]; };
const fn = /\nfunction wtRows\(V, filter\) \{[\s\S]*?\n\}\n/.exec(js);
if (!fn) throw new Error('wtRows introuvable dans la page');
const wtRows = new Function(`${table('WT_RANK')}${table('WT_GROUP')}${fn[0]}; return wtRows;`)() as (V: unknown, f: string) => { counts: Record<string, number>; repos: { name: string; rows: { path: string }[] }[] };

const w = (path: string, state: string, o: Record<string, unknown> = {}) => ({ path, state, removable: false, git: { lastAt: 0 }, ...o });
const V = { repos: [
  { name: 'b', main: 'C:\\b', worktrees: [w('C:\\b', 'main'), w('C:\\b\\x', 'delivered', { removable: true }), w('C:\\b\\y', 'gone')] },
  { name: 'a', main: 'C:\\a', worktrees: [w('C:\\a', 'main'), w('C:\\a\\vieux', 'stale', { git: { lastAt: 1 } }), w('C:\\a\\pr', 'pr-open', { git: { lastAt: 5 } }),
    w('C:\\a\\sale', 'dirty'), w('C:\\a\\neuf', 'pr-open', { git: { lastAt: 9 } }), w('C:\\a\\s', 'active')] },
] };

describe('wtRows', () => {
  test('comptes par filtre : le dossier principal n’est compté nulle part', () => {
    expect(wtRows(V, 'work').counts).toEqual({ all: 7, work: 4, clean: 2, sleep: 1, removable: 1 });
  });
  test('en cours : du plus urgent au plus calme, puis du plus récent ; un dépôt sans ligne disparaît', () => {
    const r = wtRows(V, 'work');
    expect(r.repos.map((x) => x.name)).toEqual(['a']);
    expect(r.repos[0]!.rows.map((x) => x.path)).toEqual(['C:\\a\\s', 'C:\\a\\sale', 'C:\\a\\neuf', 'C:\\a\\pr']);
  });
  test('à nettoyer, en sommeil, tous (avec les dossiers principaux, en dernier)', () => {
    expect(wtRows(V, 'clean').repos.map((x) => [x.name, x.rows.map((y) => y.path)])).toEqual([['b', ['C:\\b\\x', 'C:\\b\\y']]]);
    expect(wtRows(V, 'sleep').repos[0]!.rows.map((x) => x.path)).toEqual(['C:\\a\\vieux']);
    expect(wtRows(V, 'all').repos[1]!.rows.at(-1)!.path).toBe('C:\\a');
  });
  test('relevé absent ou vide', () => {
    for (const v of [null, {}, { repos: [] }]) expect(wtRows(v, 'all')).toEqual({ counts: { all: 0, work: 0, clean: 0, sleep: 0, removable: 0 }, repos: [] });
  });
});

const bfn = /\nfunction wtBulk\(V\) \{[\s\S]*?\n\}\n/.exec(js);
if (!bfn) throw new Error('wtBulk introuvable dans la page');
const wtBulk = new Function(`${bfn[0]}; return wtBulk;`)() as (V: unknown) => { path: string }[];

describe('wtBulk', () => {
  test('tous les supprimables, tous dépôts confondus, sauf ceux déjà en file ou en cours', () => {
    const V2 = { repos: [
      { worktrees: [w('C:\\a\\x', 'delivered', { removable: true }), w('C:\\a\\y', 'delivered'), w('C:\\a\\z', 'delivered', { removable: true })] },
      { worktrees: [w('C:\\b\\x', 'delivered', { removable: true }), w('C:\\b\\y', 'delivered', { removable: true })] },
    ], removals: [{ path: 'c:\\A\\Z', state: 'queued' }, { path: 'C:\\b\\y', state: 'running' }, { path: 'C:\\b\\x', state: 'error' }] };
    expect(wtBulk(V2).map((x) => x.path)).toEqual(['C:\\a\\x', 'C:\\b\\x']);
  });
  test('relevé absent ou vide', () => {
    for (const v of [null, {}, { repos: [] }]) expect(wtBulk(v)).toEqual([]);
  });
});
