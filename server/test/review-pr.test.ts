// Relecture d'une pull request SANS worktree (review.ts, `opt.head`) : son commit de tête est lu dans les objets git
// du dépôt, le dossier de travail étant sur une autre branche. Vrai dépôt jetable : PR intégrée en un seul commit
// (« squash ») puis branche supprimée ; PR intégrée par un commit de fusion ; commit de tête ou de base absent.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { Review } from '../src/review.ts';

describe('pull request sans worktree, sur un dépôt jetable', () => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'sd-review-pr-')));
  const repo = join(root, 'depot');
  const g = (...a: string[]): string => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'core.autocrlf=false', ...a], { encoding: 'utf8', windowsHide: true }).trim();
  const put = (name: string, text: string): void => { mkdirSync(join(repo, name, '..'), { recursive: true }); writeFileSync(join(repo, name), text); };
  const review = new Review();
  const ABSENT = 'f'.repeat(40);
  let start = '', head = '', first = '', squashed = '', fusionHead = '';

  beforeAll(() => {
    mkdirSync(repo);
    execFileSync('git', ['init', '-q', '-b', 'main', repo], { windowsHide: true });
    put('a.ts', 'un\ndeux\ntrois\n'); put('.env', 'CLE=fictive\n');
    g('add', '-A'); g('commit', '-q', '-m', 'départ'); start = g('rev-parse', 'HEAD');
    // La branche de la PR : deux commits.
    g('checkout', '-q', '-b', 'chantier');
    put('a.ts', 'un\nDEUX\ntrois\n'); g('add', '-A'); g('commit', '-q', '-m', 'premier'); first = g('rev-parse', 'HEAD');
    put('b.ts', 'neuf\n'); put('.env', 'CLE=autre\n'); g('add', '-A'); g('commit', '-q', '-m', 'second'); head = g('rev-parse', 'HEAD');
    // Intégrée en un seul commit, puis branche supprimée : il ne reste que les objets.
    g('checkout', '-q', 'main'); g('merge', '-q', '--squash', 'chantier'); g('commit', '-q', '-m', 'chantier (#1)'); squashed = g('rev-parse', 'HEAD');
    g('branch', '-q', '-D', 'chantier');
    // Une seconde PR, intégrée par un commit de fusion : sa tête est DANS la branche principale.
    g('checkout', '-q', '-b', 'fusion'); put('c.ts', 'fusion\n'); g('add', '-A'); g('commit', '-q', '-m', 'fusion'); fusionHead = g('rev-parse', 'HEAD');
    g('checkout', '-q', 'main'); g('merge', '-q', '--no-ff', '-m', 'fusion (#2)', 'fusion'); g('branch', '-q', '-D', 'fusion');
    g('update-ref', 'refs/remotes/origin/main', 'HEAD');            // la branche principale, sans dépôt distant
    put('a.ts', 'brouillon du dossier de travail\n');               // non commité, sans rapport avec les PR
  });
  afterAll(() => { rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });

  test('branche : les fichiers de la PR depuis son départ, pas ceux du dossier de travail', async () => {
    const l = await review.list(repo, 'branch', { head, baseOid: start, branch: 'chantier' });
    expect(l.error).toBeUndefined();
    expect([l.branch, l.base, l.from, l.head]).toEqual(['chantier', 'origin/main', start, g('rev-parse', '--short', head)]);
    expect(l.files.map((f) => [f.path, f.status, f.add, f.del, f.secret])).toEqual([['.env', 'M', 1, 1, true], ['a.ts', 'M', 1, 1, false], ['b.ts', 'A', 1, 0, false]]);
    const d = await review.file(repo, 'branch', 'a.ts', { head, baseOid: start, branch: 'chantier' });
    expect(d.error).toBeUndefined();
    expect(d.text).toContain('-deux\n+DEUX\n');
    expect(d.text).not.toContain('brouillon');
    expect((await review.file(repo, 'branch', '.env', { head, baseOid: start })).error).toMatch(/secrets/);
  });
  test('sans base relevée, ou base absente du dépôt : le commit commun avec la branche principale', async () => {
    for (const baseOid of [null, ABSENT]) {
      const l = await review.list(repo, 'branch', { head, baseOid });
      expect([l.error, l.from, l.files.length]).toEqual([undefined, start, 3]);
    }
  });
  test('commits : ceux de la PR, et la plage choisie', async () => {
    const l = await review.list(repo, 'commits', { head, baseOid: start, c1: first, c2: first });
    expect(l.commits!.map((c) => [c.sha, c.subject])).toEqual([[head, 'second'], [first, 'premier']]);
    expect(l.files.map((f) => f.path)).toEqual(['a.ts']);
    expect(l.commits!.some((c) => c.sha === squashed)).toBe(false);
  });
  test('PR intégrée par un commit de fusion : la base relevée dit où elle a commencé', async () => {
    const withBase = await review.list(repo, 'branch', { head: fusionHead, baseOid: squashed });
    expect(withBase.files.map((f) => [f.path, f.status])).toEqual([['c.ts', 'A']]);
    // Sans elle, la tête est déjà dans la branche principale : rien à montrer.
    expect((await review.list(repo, 'branch', { head: fusionHead })).files).toEqual([]);
  });
  test('commit de tête absent du dépôt local : une erreur lisible, jamais un diff', async () => {
    const l = await review.list(repo, 'branch', { head: ABSENT, baseOid: start });
    expect(l.error).toMatch(/pull request/);
    expect(l.files).toEqual([]);
    expect((await review.file(repo, 'branch', 'a.ts', { head: ABSENT })).error).toMatch(/pull request/);
  });
  test('ni « non commité » ni « dernier tour » : il n’y a pas de dossier de travail', async () => {
    expect((await review.list(repo, 'uncommitted', { head, baseOid: start })).error).toMatch(/Branche/);
    // Le dossier de travail, lui, se relit toujours : la PR n'en change rien.
    const u = await review.list(repo, 'uncommitted');
    expect(u.files.map((f) => f.path)).toEqual(['a.ts']);
  });
});
