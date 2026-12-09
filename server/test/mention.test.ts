// Mentions « @fichier » : le classement des chemins pour ce qui est tapé (mentionRank), les dossiers déduits
// (withDirs), la lecture de `git ls-files` (parseLsFiles) et la liste d'un dossier, dépôt ou non (MentionIndex).
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { MentionIndex, mentionRank, parseLsFiles, withDirs } from '../src/mention.ts';

const FILES = ['README.md', 'package.json', 'server/src/http.ts', 'server/src/http-util.ts', 'server/src/state.ts', 'server/test/http.test.ts', 'page/app.js', 'docs/ARCHITECTURE.md'];
const ALL = withDirs(FILES);
const rank = (q: string, max?: number): string[] => mentionRank(ALL, q, max).items;

describe('withDirs', () => {
  test('chaque dossier une fois, avec sa barre finale, avant les fichiers', () => {
    expect(withDirs(['a/b/c.ts', 'a/d.ts', 'e.ts'])).toEqual(['a/', 'a/b/', 'a/b/c.ts', 'a/d.ts', 'e.ts']);
  });
});

describe('mentionRank', () => {
  test('rien de tapé : le premier niveau, dossiers d\'abord', () => {
    expect(rank('')).toEqual(['docs/', 'page/', 'server/', 'package.json', 'README.md']);
    expect(mentionRank(withDirs(['zeta/a', 'b/a', 'Alpha.md', 'c.md']), '').items).toEqual(['b/', 'zeta/', 'Alpha.md', 'c.md']);
  });
  test('nom exact, puis début du nom, puis nom qui contient, puis chemin qui contient', () => {
    expect(rank('http.ts')[0]).toBe('server/src/http.ts');
    expect(rank('http')).toEqual(['server/src/http.ts', 'server/src/http-util.ts', 'server/test/http.test.ts']);
    expect(rank('test')[0]).toBe('server/test/');
    expect(rank('src')).toEqual(['server/src/', 'server/src/http.ts', 'server/src/state.ts', 'server/src/http-util.ts']);
  });
  test('sans casse ; « \\ » vaut « / » ; « ./ » de tête ignoré', () => {
    expect(rank('readme')).toEqual(['README.md']);
    expect(rank('server\\src\\st')).toEqual(['server/src/state.ts']);
    expect(rank('./page/')).toEqual(['page/app.js']);
  });
  test('avec une barre : le chemin commence par ce qui est tapé, ce niveau d\'abord', () => {
    expect(rank('server/')).toEqual(['server/src/', 'server/test/', 'server/src/http.ts', 'server/src/state.ts', 'server/src/http-util.ts', 'server/test/http.test.ts']);
    expect(rank('src/http')).toEqual(['server/src/http.ts', 'server/src/http-util.ts']);
  });
  test('lettres dans l\'ordre, en dernier recours', () => {
    expect(rank('htts')).toEqual(['server/src/http.ts', 'server/src/http-util.ts', 'server/test/http.test.ts']);
    expect(rank('zzz')).toEqual([]);
  });
  test('au plus `max`, et le dit', () => {
    expect(mentionRank(ALL, 's', 2)).toMatchObject({ more: true }); expect(rank('s', 2)).toHaveLength(2);
    expect(mentionRank(ALL, 'readme')).toMatchObject({ more: false });
  });
});

describe('parseLsFiles', () => {
  test('un chemin par zéro ; ni fichier de secrets, ni au-delà du plafond', () => {
    expect(parseLsFiles('a.ts\0.env\0conf/.env.local\0cle.pem\0b/c.ts\0')).toEqual({ files: ['a.ts', 'b/c.ts'], cut: false });
    expect(parseLsFiles('a\0b\0c\0', 2)).toEqual({ files: ['a', 'b'], cut: true });
  });
});

describe('MentionIndex', () => {
  const root = mkdtempSync(join(tmpdir(), 'sd-mention-'));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const put = (dir: string, files: string[]): void => { for (const f of files) { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), 'x'); } };

  test('hors d\'un dépôt : parcours du dossier, sans node_modules ni secrets', async () => {
    const dir = join(root, 'plain'); put(dir, ['a.txt', 'src/b.ts', 'node_modules/x/index.js', '.env']);
    // Le dossier temporaire peut lui-même être dans un dépôt : GIT_CEILING_DIRECTORIES n'y change rien pour le
    // test, qui n'attend que ses propres fichiers.
    const l = await new MentionIndex().list(dir);
    expect(l.paths).toEqual(expect.arrayContaining(['a.txt', 'src/', 'src/b.ts']));
    expect(l.paths.some(p => p.includes('node_modules') || p.endsWith('.env'))).toBe(false);
  });
  test('dans un dépôt : suivis et nouveaux, sans les ignorés ; liste gardée 30 s', async () => {
    const dir = join(root, 'repo'); put(dir, ['suivi.ts', 'neuf.ts', 'build/out.js', '.gitignore']);
    writeFileSync(join(dir, '.gitignore'), 'build/\n');
    execFileSync('git', ['init', '-q'], { cwd: dir }); execFileSync('git', ['add', 'suivi.ts', '.gitignore'], { cwd: dir });
    let now = 1_000_000; const idx = new MentionIndex(() => now);
    expect((await idx.list(dir)).paths.sort()).toEqual(['.gitignore', 'neuf.ts', 'suivi.ts']);
    put(dir, ['plus-tard.ts']); now += 10_000;
    expect((await idx.list(dir)).paths).not.toContain('plus-tard.ts');
    now += 30_000; await idx.list(dir);                       // périmée : rendue telle quelle, relue derrière
    await new Promise(r => setTimeout(r, 1500));
    expect((await idx.list(dir)).paths).toContain('plus-tard.ts');
  });
});
