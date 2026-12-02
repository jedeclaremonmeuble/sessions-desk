// État git d'un dossier (gitInfo, gitpr.ts) : ce qu'il rend sur des dépôts jetables, et en combien de lancements de git.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { gitCalls, gitInfo, newerGit } from '../src/gitpr.ts';
import type { GitInfo } from '../src/state.ts';

const root = mkdtempSync(join(tmpdir(), 'sd-gitinfo-'));
const git = (cwd: string, ...a: string[]): string => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8', windowsHide: true }).trim();
/** Un dépôt d'origine à un commit sur `branch`, et son clone. */
const pair = (name: string, branch: string): string => {
  const origin = join(root, `${name}-origin.git`), work = join(root, name), seed = join(root, `${name}-seed`);
  execFileSync('git', ['init', '-q', '--bare', '-b', branch, origin], { windowsHide: true });
  execFileSync('git', ['init', '-q', '-b', branch, seed], { windowsHide: true });
  writeFileSync(join(seed, 'a.txt'), 'un\n'); git(seed, 'add', '.'); git(seed, 'commit', '-q', '-m', 'premier');
  git(seed, 'push', '-q', origin, branch);
  execFileSync('git', ['clone', '-q', origin, work], { windowsHide: true });
  return work;
};
/** gitInfo, et le nombre de process git qu'il a lancés. */
const read = async (dir: string): Promise<{ info: Awaited<ReturnType<typeof gitInfo>>; calls: number }> => { const before = gitCalls(); const info = await gitInfo(dir); return { info, calls: gitCalls() - before }; };

let main = '', master = '', alone = '';
beforeAll(() => {
  main = pair('main', 'main'); master = pair('master', 'master');
  alone = join(root, 'alone'); execFileSync('git', ['init', '-q', '-b', 'main', alone], { windowsHide: true });
  writeFileSync(join(alone, 'a.txt'), 'un\n'); git(alone, 'add', '.'); git(alone, 'commit', '-q', '-m', 'seul');
}, 60_000);
afterAll(() => { rmSync(root, { recursive: true, force: true }); });

describe('état git d\'un dossier', () => {
  test('clone à jour d\'un dépôt en main : intégré, rien à pousser', async () => {
    const { info, calls } = await read(main);
    expect(info).toMatchObject({ branch: 'main', upstream: 'origin/main', ahead: 0, behind: 0, nFiles: 0, files: [], base: 'origin/main', baseAhead: 0, baseBehind: 0, merged: true, worktree: false });
    expect(info!.last).toMatchObject({ s: 'premier' });
    expect(calls).toBeLessThanOrEqual(5);
  });

  test('dépôt en master : la base est origin/master, en quatre lancements de git', async () => {
    const { info, calls } = await read(master);
    expect(info).toMatchObject({ branch: 'master', base: 'origin/master', baseAhead: 0, baseBehind: 0, merged: true });
    expect(calls).toBe(4);
  });

  test('branche avec un commit et des fichiers en cours : en avance, pas intégrée, fichiers listés', async () => {
    git(main, 'checkout', '-q', '-b', 'travail');
    writeFileSync(join(main, 'b.txt'), 'deux\n'); git(main, 'add', '.'); git(main, 'commit', '-q', '-m', 'second');
    writeFileSync(join(main, 'a.txt'), 'un modifié\n'); writeFileSync(join(main, 'c.txt'), 'neuf\n');
    const { info } = await read(main);
    expect(info).toMatchObject({ branch: 'travail', upstream: null, base: 'origin/main', baseAhead: 1, baseBehind: 0, merged: false, nFiles: 2 });
    expect(info!.files).toEqual([{ k: 'modifié', p: 'a.txt' }, { k: 'nouveau', p: 'c.txt' }]);
    expect(info!.last).toMatchObject({ s: 'second' });
  });

  test('worktree lié : dit worktree, même base', async () => {
    const wt = join(root, 'main-wt');
    git(main, 'worktree', 'add', '-q', '-b', 'autre', wt, 'origin/main');
    expect((await read(wt)).info).toMatchObject({ branch: 'autre', worktree: true, base: 'origin/main', baseAhead: 0, merged: true });
  });

  test('branche sans aucun commit, dans un clone : la base est connue, rien n\'est compté, pas intégrée', async () => {
    git(master, 'checkout', '-q', '--orphan', 'vide');
    expect((await read(master)).info).toMatchObject({ branch: 'vide', base: 'origin/master', baseAhead: null, baseBehind: null, merged: false, last: null });
  });

  test('dépôt sans origine : pas de base', async () => {
    expect((await read(alone)).info).toMatchObject({ branch: 'main', base: null, baseAhead: null, baseBehind: null, merged: false });
  });

  test('dossier hors de tout dépôt : null', async () => {
    expect((await read(tmpdir())).info).toBeNull();
  });
});

test('newerGit : un dossier relu à la demande pendant la passe périodique garde sa lecture la plus récente', () => {
  const i = (at: number) => ({ at }) as GitInfo;
  expect(newerGit({ a: i(200), b: i(50) }, { a: i(100), b: i(100), c: i(100) })).toEqual({ b: i(100), c: i(100) });
  expect(newerGit({}, { a: i(100) })).toEqual({ a: i(100) });
});
