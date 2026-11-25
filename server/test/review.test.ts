// Relecture du diff (review.ts) : lecture des sorties de git (pures), puis un vrai dépôt jetable — périmètres
// « branche » et « non commité », renommage, binaire, fichier de secrets, fichier absent de la liste.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { isScope, isSha, mergeFiles, parseLog, parseNameStatus, parseNumstat, pickRange, relPathOk, Review } from '../src/review.ts';

describe('sorties de git', () => {
  test('name-status -z : modifié, ajouté, supprimé, renommé (ancien puis nouveau)', () => {
    expect(parseNameStatus('M\0a.ts\0A\0dir/b c.ts\0D\0vieux.ts\0R087\0avant.ts\0après.ts\0')).toEqual([
      { path: 'a.ts', old: null, status: 'M' }, { path: 'dir/b c.ts', old: null, status: 'A' }, { path: 'vieux.ts', old: null, status: 'D' },
      { path: 'après.ts', old: 'avant.ts', status: 'R' },
    ]);
    expect(parseNameStatus('')).toEqual([]);
  });
  test('numstat -z : comptes, binaire, renommage (chemin vide puis ancien et nouveau)', () => {
    const m = parseNumstat('3\t1\ta.ts\0-\t-\timg.png\x000\t2\t\0avant.ts\0après.ts\x0012\t0\tdir/b c.ts\0');
    expect(m.get('a.ts')).toEqual({ add: 3, del: 1 });
    expect(m.get('img.png')).toEqual({ add: null, del: null });
    expect(m.get('après.ts')).toEqual({ add: 0, del: 2 });
    expect(m.get('dir/b c.ts')).toEqual({ add: 12, del: 0 });
  });
  test('réunion : binaire et secrets marqués, non suivis ajoutés, tri, plafond et totaux', () => {
    const r = mergeFiles(parseNameStatus('M\0z.ts\0M\0img.png\0M\0.env\0'), parseNumstat('3\t1\tz.ts\0-\t-\timg.png\x001\t1\t.env\0'), ['neuf.md', '', 'z.ts'], 3);
    expect(r.files.map((f) => f.path)).toEqual(['.env', 'img.png', 'neuf.md']);
    expect(r.hidden).toBe(1);
    expect(r.files[0]).toMatchObject({ secret: true, binary: false });
    expect(r.files[1]).toMatchObject({ secret: false, binary: true, add: null });
    expect(r.files[2]).toMatchObject({ status: '?', add: null });
    expect([r.add, r.del]).toEqual([4, 2]);
  });
  test('un renommage depuis un fichier de secrets reste un secret', () => {
    expect(mergeFiles(parseNameStatus('R100\0.env\0config.txt\0'), new Map()).files[0]!.secret).toBe(true);
  });
  test('chemins et périmètres acceptés', () => {
    for (const ok of ['a.ts', 'dir/sous/b c.ts', 'é.md']) expect(relPathOk(ok)).toBe(true);
    for (const ko of ['', '/etc/passwd', '\\\\srv\\x', 'C:\\x', '../x', 'a/../../x', 'a\nb', 7, null]) expect(relPathOk(ko)).toBe(false);
    expect([isScope('branch'), isScope('uncommitted'), isScope('commits'), isScope('last-turn'), isScope('tout'), isScope(null)]).toEqual([true, true, true, true, false, false]);
  });
  test('commits : lecture du journal, plage remise dans l’ordre, commit inconnu écarté', () => {
    const sha = (c: string): string => c.repeat(40);
    const log = parseLog(`${sha('c')}\t1795000300\ttroisième\tavec tabulation\n${sha('b')}\t1795000200\tsecond\r\nligne étrangère\n${sha('a')}\t1795000100\tpremier\n`);
    expect(log).toEqual([{ sha: sha('c'), at: 1795000300000, subject: 'troisième\tavec tabulation' }, { sha: sha('b'), at: 1795000200000, subject: 'second' }, { sha: sha('a'), at: 1795000100000, subject: 'premier' }]);
    expect(pickRange(log, null, null)).toEqual({ c1: sha('c'), c2: sha('c') });                 // rien de demandé : le plus récent
    expect(pickRange(log, sha('c'), sha('a'))).toEqual({ c1: sha('a'), c2: sha('c') });       // c1 est toujours le plus ancien
    expect(pickRange(log, sha('b'), null)).toEqual({ c1: sha('b'), c2: sha('b') });
    expect(pickRange(log, sha('f'), sha('b'))).toEqual({ c1: sha('b'), c2: sha('b') });       // hors de la branche : écarté
    expect(pickRange(log, 'HEAD~3', '--output=x')).toEqual({ c1: sha('c'), c2: sha('c') });
    expect(pickRange([], sha('a'), sha('a'))).toBeNull();
    expect([isSha(sha('a')), isSha('abc'), isSha(sha('A')), isSha(null)]).toEqual([true, false, false, false]);
  });
});

describe('sur un dépôt jetable', () => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'sd-review-')));
  const repo = join(root, 'depot');
  const g = (...a: string[]): string => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'core.autocrlf=false', ...a], { encoding: 'utf8', windowsHide: true }).trim();
  const put = (name: string, text: string | Buffer): void => { mkdirSync(join(repo, name, '..'), { recursive: true }); writeFileSync(join(repo, name), text); };
  const review = new Review();

  beforeAll(() => {
    mkdirSync(repo);
    execFileSync('git', ['init', '-q', '-b', 'main', repo], { windowsHide: true });
    put('a.ts', 'un\ndeux\ntrois\n'); put('vieux.ts', 'ligne 1\nligne 2\nligne 3\nligne 4\n'); put('.env', 'CLE=fictive\n');
    g('add', '-A'); g('commit', '-q', '-m', 'départ');
    g('update-ref', 'refs/remotes/origin/main', 'HEAD');            // la branche principale, sans dépôt distant
    g('checkout', '-q', '-b', 'travail');
    put('a.ts', 'un\nDEUX\ntrois\nquatre\n'); g('mv', 'vieux.ts', 'neuf.ts'); put('img.bin', Buffer.from([0, 1, 2, 0, 255])); put('.env', 'CLE=autre\n');
    g('add', '-A'); g('commit', '-q', '-m', 'travail');
    put('a.ts', 'un\nDEUX\ntrois\nquatre\ncinq\n'); put('brouillon/note.md', '# note\n');   // non commité : un modifié, un non suivi
  });
  afterAll(() => { rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });

  test('branche : ce qui est commité depuis la branche principale, sans le non commité', async () => {
    const l = await review.list(repo, 'branch');
    expect(l.error).toBeUndefined();
    expect([l.branch, l.base]).toEqual(['travail', 'origin/main']);
    expect(l.from).toBe(g('rev-parse', 'origin/main'));
    expect(l.files.map((f) => [f.path, f.status, f.add, f.del])).toEqual([['.env', 'M', 1, 1], ['a.ts', 'M', 2, 1], ['img.bin', 'A', null, null], ['neuf.ts', 'R', 0, 0]]);
    expect(l.files.find((f) => f.path === 'neuf.ts')!.old).toBe('vieux.ts');
    expect([l.add, l.del, l.hidden]).toEqual([3, 2, 0]);
  });
  test('branche : le diff d’un fichier, tel que git le donne', async () => {
    const d = await review.file(repo, 'branch', 'a.ts');
    expect(d.error).toBeUndefined();
    expect(d.text).toContain('@@ -1,3 +1,4 @@');
    expect(d.text).toContain('-deux\n+DEUX');
    expect(d.text).not.toContain('cinq');                           // le non commité n'y est pas
  });
  test('refus : secrets, binaire, fichier hors de la liste', async () => {
    expect((await review.file(repo, 'branch', '.env')).error).toMatch(/secrets/);
    expect((await review.file(repo, 'branch', '.env')).text).toBe('');
    expect((await review.file(repo, 'branch', 'img.bin')).error).toMatch(/binaire/);
    expect((await review.file(repo, 'branch', 'brouillon/note.md')).error).toMatch(/absent de la liste/);
    expect((await review.file(repo, 'branch', '../ailleurs.txt')).error).toMatch(/absent de la liste/);
  });
  test('non commité : fichier modifié et fichier non suivi, montré en entier', async () => {
    const l = await review.list(repo, 'uncommitted');
    expect(l.files.map((f) => [f.path, f.status])).toEqual([['a.ts', 'M'], ['brouillon/note.md', '?']]);
    expect((await review.file(repo, 'uncommitted', 'a.ts')).text).toContain('+cinq');
    const n = await review.file(repo, 'uncommitted', 'brouillon/note.md');
    expect(n.error).toBeUndefined();
    expect(n.text).toContain('+# note');
  });
  test('commits : les commits de la branche seulement, et le diff du commit choisi', async () => {
    const l = await review.list(repo, 'commits');
    expect(l.error).toBeUndefined();
    expect(l.commits!.map((c) => c.subject)).toEqual(['travail']);                 // « départ » est sur la branche principale
    expect([l.c1, l.c2]).toEqual([g('rev-parse', 'HEAD'), g('rev-parse', 'HEAD')]);
    expect(l.files.map((f) => f.path)).toEqual(['.env', 'a.ts', 'img.bin', 'neuf.ts']);
    const opt = { c1: l.c1 ?? null, c2: l.c2 ?? null };
    expect((await review.file(repo, 'commits', 'a.ts', opt)).text).toContain('-deux\n+DEUX');
    // Un commit de la branche principale ne se choisit pas : on retombe sur le plus récent de la branche.
    const base = g('rev-parse', 'origin/main');
    expect((await review.list(repo, 'commits', { c1: base, c2: base })).c1).toBe(l.c1);
  });
  test('sans branche principale connue, ou hors d’un dépôt : une erreur lisible, pas une exception', async () => {
    g('update-ref', '-d', 'refs/remotes/origin/main');
    const fresh = new Review();
    expect((await fresh.list(repo, 'branch')).error).toMatch(/branche principale inconnue/);
    expect((await fresh.list(repo, 'uncommitted')).error).toBeUndefined();
    expect((await fresh.list(root, 'uncommitted')).error).toMatch(/pas un dépôt git/);
  });
});
