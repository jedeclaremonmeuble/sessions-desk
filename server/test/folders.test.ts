// Dossiers de sessions (folders.ts) et leur rangement dans la page (folderPath, folderTree, folderNames : PURES,
// extraites de app.js) : l'utilisateur range une session dans un dossier, la liste la range sous un sous-titre.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { FOLDER_MAX, FOLDER_MAX_MS, Folders, folderPath, foldersKept } from '../src/folders.ts';
import { pageSource } from './page-source.ts';

const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';
const NOW = 1_800_000_000_000;

let dir = '';
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = ''; });
const fresh = () => { dir = mkdtempSync(join(tmpdir(), 'sd-folders-')); return join(dir, 'folders.json'); };

const js = pageSource().replace(/\r\n/g, '\n');
function extract(name: string, sig: string): (...a: unknown[]) => any {
  const m = new RegExp(`\\nfunction ${name}\\(${sig}\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js);
  if (!m) throw new Error(`${name} introuvable dans la page`);
  return new Function(`${m[0]}; return ${name};`)() as (...a: unknown[]) => any;
}
const pagePath = extract('folderPath', 'raw');
const folderTree = extract('folderTree', 'rows, folded');
const folderNames = extract('folderNames', 'items');

describe('folderPath : la forme d’un chemin', () => {
  const cases: [unknown, string | null][] = [
    ['Clients', 'Clients'], ['  Clients / Export  ', 'Clients/Export'], ['a//b/', 'a/b'], ['a  b', 'a b'], ['', ''], ['  / ', ''],
    ['a/b/c', 'a/b/c'], ['a/b/c/d', null], ['x'.repeat(40), 'x'.repeat(40)], ['x'.repeat(41), null],
    [`${'x'.repeat(40)}/${'y'.repeat(40)}/${'z'.repeat(40)}`, null], ['a\\b', null], ['a\nb', null], ['a\tb', null], [3, null], [null, null],
  ];
  test.each(cases)('%j → %j', (raw, want) => { expect(folderPath(raw)).toBe(want); });
  test('la copie de la page dit la même chose que le serveur', () => {
    for (const [raw] of cases) expect(pagePath(raw), String(raw)).toBe(folderPath(raw));
  });
});

describe('foldersKept', () => {
  test('garde les classements bien formés et récents', () => {
    const m = foldersKept({ [A]: { path: 'X', at: NOW }, [B]: { path: 'a/b/c/d', at: NOW }, 'pas-un-id': { path: 'X', at: NOW }, [C]: { path: 'X', at: NOW - FOLDER_MAX_MS - 1 } }, NOW);
    expect([...m.keys()]).toEqual([A]);
  });
  test('au plus FOLDER_MAX, les plus récents', () => {
    const raw: Record<string, unknown> = {};
    for (let i = 0; i < FOLDER_MAX + 3; i++) raw[`${String(i).padStart(8, '0')}-1111-4111-8111-111111111111`] = { path: 'X', at: NOW - i };
    expect(foldersKept(raw, NOW).size).toBe(FOLDER_MAX);
  });
  test('fichier illisible : vide', () => { expect(foldersKept(null, NOW).size).toBe(0); expect(foldersKept([1], NOW).size).toBe(0); });
});

describe('Folders : ranger, recopier, voir', () => {
  test('ranger, changer, sortir ; gardé sur disque', () => {
    const f = fresh(), d = new Folders(f);
    expect(d.set(A, ' Clients / Export ', NOW)).toBeNull();
    expect(d.view(NOW)).toEqual({ [A]: 'Clients/Export' });
    expect(new Folders(f).get(A, NOW)).toBe('Clients/Export');
    expect(d.set(A, '', NOW)).toBeNull();
    expect(d.view(NOW)).toEqual({});
    expect(JSON.parse(readFileSync(f, 'utf8'))).toEqual({});
  });
  test('refusé : chemin mal formé ou session inconnue, rien ne change', () => {
    const d = new Folders(fresh());
    d.set(A, 'X', NOW);
    expect(d.set(A, 'a/b/c/d', NOW)).toMatch(/3/);
    expect(d.set('pas-un-id', 'X', NOW)).toBeTruthy();
    expect(d.view(NOW)).toEqual({ [A]: 'X' });
  });
  test('copy : la fille ou la session neuve prend le dossier, sans écraser le sien', () => {
    const d = new Folders(fresh());
    d.set(A, 'X', NOW); d.set(C, 'Y', NOW);
    d.copy(A, B, NOW); d.copy(A, C, NOW); d.copy(B.replace('2', '9'), A, NOW);
    expect(d.view(NOW)).toEqual({ [A]: 'X', [B]: 'X', [C]: 'Y' });
  });
  test('une session encore ouverte garde son dossier au-delà de FOLDER_MAX_MS', () => {
    const d = new Folders(fresh());
    d.set(A, 'X', NOW); d.set(B, 'Y', NOW);
    const later = NOW + FOLDER_MAX_MS - 1000;
    d.view(later, [A]);
    expect(d.view(NOW + FOLDER_MAX_MS + 1000)).toEqual({ [A]: 'X' });
  });
});

describe('folderTree : les sous-titres d’un groupe', () => {
  const it = (key: string, folder = '') => ({ key, folder });
  const show = (parts: any[]) => parts.map((p) => p.kind === 'head' ? `${'  '.repeat(p.depth)}[${p.name} ${p.n}${p.folded ? ' replié' : ''}]` : `${'  '.repeat(p.depth)}${p.rows.map((r: any) => r.key).join(',')}`);
  test('sans dossier en tête, puis les dossiers par ordre alphabétique, imbriqués', () => {
    const rows = [it('1', 'b'), it('2'), it('3', 'A/x'), it('4', 'a'), it('5', 'b'), it('6')];
    expect(show(folderTree(rows, null))).toEqual(['2,6', '[A 2]', '  4', '  [x 1]', '    3', '[b 2]', '  1,5']);
  });
  test('la casse ne sépare pas : le premier écrit donne le nom', () => {
    expect(show(folderTree([it('1', 'Clients'), it('2', 'clients')], null))).toEqual(['[Clients 2]', '  1,2']);
  });
  test('un dossier replié cache ses sessions et ses sous-dossiers, garde son compte', () => {
    const rows = [it('1', 'a'), it('2', 'a/b'), it('3', 'c')];
    expect(show(folderTree(rows, new Set(['a'])))).toEqual(['[a 2 replié]', '[c 1]', '  3']);
    expect(show(folderTree(rows, new Set(['a/b'])))).toEqual(['[a 2]', '  1', '  [b 1 replié]', '[c 1]', '  3']);
  });
  test('rien de rangé : une seule part', () => {
    expect(show(folderTree([it('1'), it('2')], null))).toEqual(['1,2']);
    expect(folderTree([], null)).toEqual([]);
  });
});

describe('folderCanon : une seule casse par dossier dans la liste', () => {
  const src = ['folderNames', 'folderCanon'].map((n) => new RegExp(`\\nfunction ${n}\\(items\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js)![0]).join('');
  const folderCanon = new Function(`${src}; return folderCanon;`)() as (items: unknown[]) => { key: string; folder?: string }[];
  test('la casse du premier écrit, chemin complet compris ; le reste intact', () => {
    const x = { key: 'x' };
    const out = folderCanon([{ key: 'a', folder: 'Build/CI' }, { key: 'b', folder: 'build' }, { key: 'c', folder: 'BUILD/ci' }, x]);
    expect(out.map((i) => i.folder)).toEqual(['Build/CI', 'Build', 'Build/CI', undefined]);
    expect(out[3]).toBe(x);
  });
});

describe('ranger plusieurs sessions : folderCandidates, folderChanges', () => {
  const folderCandidates = extract('folderCandidates', 'items, path');
  const folderChanges = extract('folderChanges', 'items, path, checked');
  const s = (key: string, title: string, folder = '', kind = 'open', more = {}) => ({ key, sessionId: key, title, folder, kind, ...more });
  test('ouvertes et fermées listées, celles du dossier d’abord, puis par titre ; ni runs ni masquées', () => {
    const items = [s('1', 'b'), s('2', 'a'), s('3', 'z', 'X/y'), s('4', 'c', 'x/Y', 'closed'), s('5', 'r', '', 'run'), s('6', 'h', '', 'closed', { hidden: true })];
    expect(folderCandidates(items, 'X/Y').map((i: any) => i.key)).toEqual(['4', '3', '2', '1']);
  });
  test('cochée hors du dossier : y entre ; décochée dedans : en sort ; le reste ne bouge pas', () => {
    const items = [s('1', 'a', 'X'), s('2', 'b', 'x'), s('3', 'c', 'Y'), s('4', 'd')];
    const ch = folderChanges(items, 'X', new Set(['1', '3', '4']));
    expect(ch.map((c: any) => [c.it.key, c.path])).toEqual([['2', ''], ['3', 'X'], ['4', 'X']]);
    expect(folderChanges(items, 'X', new Set(['1', '2']))).toEqual([]);
  });
});

describe('folderRename : renommer ou déplacer un dossier', () => {
  const src = [/\nfunction folderPath\(raw\) \{[\s\S]*?\n\}\n/, /\nfunction folderRename\(items, from, to\) \{[\s\S]*?\n\}\n/].map((re) => re.exec(js)![0]).join('');
  const folderRename = new Function(`${src}; return folderRename;`)() as (items: unknown[], from: string, to: string) => { changes: { it: { key: string }; path: string }[]; bad: number };
  const s = (key: string, folder: string) => ({ key, folder });
  const show = (r: ReturnType<typeof folderRename>) => [r.changes.map((c) => `${c.it.key}:${c.path}`), r.bad];
  test('le dossier et ses sous-dossiers suivent ; un voisin au nom proche ne bouge pas', () => {
    const items = [s('1', 'Clients'), s('2', 'clients/Export'), s('3', 'Clients-old'), s('4', ''), s('5', 'Autre')];
    expect(show(folderRename(items, 'Clients', 'Projets/Clients'))).toEqual([['1:Projets/Clients', '2:Projets/Clients/Export'], 0]);
  });
  test('changer la casse seulement : un changement ; même nom : rien', () => {
    expect(show(folderRename([s('1', 'build')], 'build', 'Build'))).toEqual([['1:Build'], 0]);
    expect(show(folderRename([s('1', 'Build')], 'Build', 'Build'))).toEqual([[], 0]);
  });
  test('un chemin qui deviendrait trop profond est compté, sans changement pour lui', () => {
    expect(show(folderRename([s('1', 'a'), s('2', 'a/b/c')], 'a', 'x/y'))).toEqual([['1:x/y'], 1]);
  });
});

describe('filtre dossier: de la recherche', () => {
  const grab = (re: RegExp) => re.exec(js)![0];
  const code = grab(/\nconst norm = [^\n]*\n/) + grab(/\nconst tagSlug = [^\n]*\n/) + grab(/\nconst FOLDER_TOKEN = [^\n]*\n/) + grab(/\nconst isFolderToken = [^\n]*\n/)
    + grab(/\nconst folderSlug = [^\n]*\n/) + grab(/\nconst folderHit = [^\n]*\n/);
  const f = new Function(`${code}; return { isFolderToken, folderHit };`)() as { isFolderToken: (t: string) => boolean; folderHit: (folder: string, slug: string) => boolean };
  test('le dossier et ses sous-dossiers, pas un voisin au nom proche', () => {
    expect(f.folderHit('Clients', 'clients')).toBe(true);
    expect(f.folderHit('Clients/Export Q1', 'clients')).toBe(true);
    expect(f.folderHit('Clients/Export Q1', 'clients/export-q1')).toBe(true);
    expect(f.folderHit('Clients-old', 'clients')).toBe(false);
    expect(f.folderHit('', 'clients')).toBe(false);
  });
  test('dossier: et folder: sont des filtres ; « dossier: » seul n’en est pas encore un', () => {
    expect(f.isFolderToken('dossier:clients')).toBe(true);
    expect(f.isFolderToken('Folder:Clients')).toBe(true);
    expect(f.isFolderToken('dossier:')).toBe(false);
    expect(f.isFolderToken('clients')).toBe(false);
  });
});

describe('folderNames : les dossiers proposés à la saisie', () => {
  test('chemins et parents, sans doublon de casse, triés', () => {
    expect(folderNames([{ folder: 'b/c' }, { folder: '' }, { folder: 'B' }, { folder: 'a' }, {}])).toEqual(['a', 'b', 'b/c']);
  });
});
