// Worktrees du poste (worktrees.ts) : lecture de `git worktree list`, classement, et suppression revérifiée sur un
// vrai dépôt jetable (dossier temporaire, remote nu local) — jamais un dépôt du poste.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { findReparse, inside, parseWorktreeList, regenerable, remoteSlug, sessionUses, STALE_MS, Worktrees, worktreeState, type WtEntry, type WtGit } from '../src/worktrees.ts';

const NOW = 1_800_000_000_000;
const entry = (o: Partial<WtEntry> = {}): WtEntry => ({ path: 'C:\\depot\\wt', head: 'a'.repeat(40), branch: 'feat/x', detached: false, bare: false, locked: null, prunable: null, main: false, ...o });
const git = (o: Partial<WtGit> = {}): WtGit => ({ at: NOW, head: 'a'.repeat(40), nFiles: 0, upstream: 'origin/feat/x', ahead: 0, behind: 0, baseAhead: 2, baseBehind: 1, merged: false, lastAt: NOW - 3600e3, lastSubject: 'x', ignored: [], nIgnored: 0, ...o });
const pr = (state: string, oid = 'a'.repeat(40)) => ({ number: 12, url: 'https://github.com/moi/depot/pull/12', state, draft: false, headRefName: 'feat/x', headRefOid: oid });
const S = { sessionId: '00000000-0000-4000-8000-000000000001', pid: 1, title: 't', status: 'idle' };

describe('git worktree list --porcelain', () => {
  test('principal, branche, détaché, verrou, disparu', () => {
    const out = ['worktree C:/depot', 'HEAD ' + '1'.repeat(40), 'branch refs/heads/main', '',
      'worktree C:/depot/.claude/worktrees/x', 'HEAD ' + '2'.repeat(40), 'branch refs/heads/feat/x', 'locked claude session x (pid 4)', '',
      'worktree C:/ailleurs/y', 'HEAD ' + '3'.repeat(40), 'detached', 'prunable gitdir file points to non-existent location', ''].join('\n');
    const l = parseWorktreeList(out);
    expect(l.map((e) => [e.path, e.branch, e.main, e.detached, e.locked, e.prunable !== null])).toEqual([
      ['C:\\depot', 'main', true, false, null, false],
      ['C:\\depot\\.claude\\worktrees\\x', 'feat/x', false, false, 'claude session x (pid 4)', false],
      ['C:\\ailleurs\\y', null, false, true, null, true],
    ]);
    expect(parseWorktreeList('worktree C:/d\r\nHEAD abc\r\nbranch refs/heads/b\r\nlocked\r\n')[0]!.locked).toBe('');
  });
  test('dossier dans un dossier : sans la casse, séparateurs normalisés', () => {
    expect(inside('C:/Depot/wt/src', 'c:\\depot\\WT')).toBe(true);
    expect(inside('C:\\depot\\wt', 'C:\\depot\\wt\\')).toBe(true);
    expect(inside('C:\\depot\\wt2', 'C:\\depot\\wt')).toBe(false);
    expect(inside('', 'C:\\depot')).toBe(false);
  });
});

describe('dépôt d’une origine', () => {
  test('« propriétaire/dépôt » en minuscules, de l’adresse https ou ssh ; null sinon', () => {
    for (const url of ['https://github.com/Moi/Appli.git\n', 'https://github.com/moi/appli', 'git@example.com:moi/appli.git', 'ssh://git@example.com/moi/appli.git', 'https://github.com/moi/appli/'])
      expect(remoteSlug(url)).toBe('moi/appli');
    expect(remoteSlug('https://git.example.com/groupe/sous/mon.depot.git')).toBe('sous/mon.depot');
    for (const bad of ['', 'appli', 'C:\\code\\origin.git', 'https://github.com/moi/app li.git']) expect(remoteSlug(bad)).toBeNull();
  });

  test('dossier principal du dépôt relevé qui a cette origine ; null pour un autre dépôt', async () => {
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'sd-origine-'))), main = join(root, 'appli');
    try {
      execFileSync('git', ['init', '-q', '-b', 'main', main], { windowsHide: true });
      execFileSync('git', ['-C', main, 'remote', 'add', 'origin', 'https://github.com/Moi/Appli.git'], { windowsHide: true });
      const w = new Worktrees({ cfg: { newFolders: [main], home: join(root, 'home'), primary: false }, metaCache: new Map() } as never);
      expect(w.mainOf('moi/appli')).toBeNull();                        // rien de relevé encore
      await w.refresh([]);
      expect(inside(w.mainOf('MOI/appli')!, main) && inside(main, w.mainOf('moi/appli')!)).toBe(true);
      expect(w.mainOf('moi/autre')).toBeNull();
    } finally { rmSync(root, { recursive: true, force: true }); }
  }, 30000);
});

describe('classement d’un worktree', () => {
  const st = (o: Parameters<typeof worktreeState>[0]) => worktreeState(o, NOW);
  test('ce qui empêche toute suppression passe avant le reste', () => {
    expect(st({ entry: entry({ main: true }), git: git({ merged: true }), pr: null, sessions: [] }).state).toBe('main');
    expect(st({ entry: entry({ prunable: 'x' }), git: null, pr: null, sessions: [] }).state).toBe('gone');
    expect(st({ entry: entry(), git: git({ merged: true }), pr: null, sessions: [S] }).state).toBe('active');
    expect(st({ entry: entry(), git: null, pr: null, sessions: [] }).state).toBe('unknown');
    expect(st({ entry: entry(), git: git({ merged: true, nFiles: 3 }), pr: null, sessions: [] })).toMatchObject({ state: 'dirty', removable: false });
  });
  test('une session lancée dedans, qui travaille ailleurs : occupé, jamais supprimable', () => {
    const r = st({ entry: entry(), git: git({ merged: true }), pr: null, sessions: [], launched: 1 });
    expect(r).toMatchObject({ state: 'active', removable: false }); expect(r.why).toMatch(/lancée dedans/);
    expect(st({ entry: entry(), git: git({ merged: true }), pr: null, sessions: [], launched: 2 }).why).toMatch(/2 sessions lancées/);
    expect(st({ entry: entry({ main: true }), git: git(), pr: null, sessions: [], launched: 1 }).state).toBe('main');
    // Dossier git OU dossier de lancement dans le worktree : la session le tient.
    expect(sessionUses({ gitDir: 'C:\\depot\\wt\\src', cwd: 'C:\\ailleurs' }, 'C:\\depot\\wt')).toBe(true);
    expect(sessionUses({ gitDir: 'C:\\ailleurs', cwd: 'C:\\depot\\wt' }, 'C:\\depot\\wt')).toBe(true);
    expect(sessionUses({ gitDir: 'C:\\ailleurs', cwd: 'C:\\depot\\wt2' }, 'C:\\depot\\wt')).toBe(false);
    expect(sessionUses({ gitDir: '', cwd: null }, 'C:\\depot\\wt')).toBe(false);
  });
  test('livré : contenu dans la branche principale, ou tête exacte d’une PR mergée (squash)', () => {
    expect(st({ entry: entry(), git: git({ merged: true }), pr: null, sessions: [] })).toMatchObject({ state: 'delivered', removable: true });
    expect(st({ entry: entry(), git: git(), pr: pr('MERGED'), sessions: [] })).toMatchObject({ state: 'delivered', removable: true });
    // Commit ajouté après la PR mergée : plus la tête de la PR, donc pas livré.
    expect(st({ entry: entry(), git: git(), pr: pr('MERGED', 'b'.repeat(40)), sessions: [] }).removable).toBe(false);
    expect(st({ entry: entry({ locked: 'session' }), git: git({ merged: true }), pr: null, sessions: [] })).toMatchObject({ state: 'delivered', removable: false });
  });
  test('livré mais pas supprimable : worktree imbriqué dedans, fichiers ignorés qui ne se régénèrent pas', () => {
    expect(st({ entry: entry(), git: git({ merged: true }), pr: null, sessions: [], nested: 1 })).toMatchObject({ state: 'delivered', removable: false });
    const r = st({ entry: entry(), git: git({ merged: true, nIgnored: 2, ignored: ['.env', 'notes.md'] }), pr: null, sessions: [] });
    expect(r).toMatchObject({ state: 'delivered', removable: false }); expect(r.why).toContain('.env, notes.md');
  });
  test('worktree neuf, au niveau de la branche principale : rien commencé, pas livré', () => {
    expect(st({ entry: entry(), git: git({ merged: true, baseAhead: 0, baseBehind: 0 }), pr: null, sessions: [] })).toMatchObject({ state: 'idle', removable: false });
  });
  test('ignorés qui se régénèrent : dépendances, sorties de build, caches', () => {
    for (const p of ['node_modules/', 'frontend/node_modules/', 'src/Api/bin/', 'src/Api/obj/', 'dist/', '.vite/', 'a/__pycache__/', '.build/', '.build/driver/']) expect(regenerable(p), p).toBe(true);
    for (const p of ['.env', 'appsettings.Local.json', '.claude/', 'notes/', 'binaire.txt']) expect(regenerable(p), p).toBe(false);
  });
  test('en cours : non poussé, PR ouverte, PR fermée, en sommeil, rien', () => {
    expect(st({ entry: entry(), git: git({ ahead: 2 }), pr: null, sessions: [] }).state).toBe('unpushed');
    expect(st({ entry: entry(), git: git({ upstream: null, baseAhead: 3 }), pr: null, sessions: [] }).state).toBe('unpushed');
    expect(st({ entry: entry(), git: git(), pr: pr('OPEN'), sessions: [] }).state).toBe('pr-open');
    expect(st({ entry: entry(), git: git(), pr: pr('CLOSED'), sessions: [] }).state).toBe('abandoned');
    expect(st({ entry: entry(), git: git({ lastAt: NOW - STALE_MS - 1 }), pr: null, sessions: [] }).state).toBe('stale');
    expect(st({ entry: entry(), git: git(), pr: null, sessions: [] })).toMatchObject({ state: 'idle', removable: false });
  });
});

// Ces essais lancent git des dizaines de fois (une quarantaine pour préparer le dépôt, plusieurs par suppression). Sur
// un poste chargé (runner partagé avec des sessions au travail), chaque lancement prend plus d'une seconde : la
// préparation a dépassé ses 60 s en intégration continue, deux fois, sans rien d'anormal. Les délais ci-dessous disent
// « git a répondu », pas « git a été rapide ».
const LOADED_MS = 120_000, SETUP_MS = 300_000;
describe('dépôt jetable : passe et suppression', () => {
  // Chemin long : git écrit les worktrees en chemin long, TEMP peut être en nom court 8.3 (RUNNER~1 sur la CI).
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'sd-worktrees-')));
  const origin = join(root, 'origin.git'), main = join(root, 'depot');
  const g = (cwd: string, ...a: string[]): string => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { encoding: 'utf8', windowsHide: true }).trim();
  const wt = (name: string): string => join(root, name);
  let sessions: { pid: number; sessionId: string; title: string; status: string; gitDir: string; cwd: string }[] = [];
  const d = { cfg: { newFolders: [main], home: join(root, 'home'), primary: false }, metaCache: new Map(), openSessions: async () => sessions };
  const w = new Worktrees(d as never);
  const view = () => (w.view() as { repos: { worktrees: { path: string; state: string; removable: boolean; head: string; sessions: unknown[] }[] }[] }).repos[0]!.worktrees;
  const one = (p: string) => view().find((x) => inside(x.path, p) && inside(p, x.path))!;
  const done = async (p: string): Promise<{ state: string; error: string | null }> => {
    for (const end = Date.now() + LOADED_MS; Date.now() < end;) {
      const r = (w.view() as { removals: { path: string; state: string; error: string | null }[] }).removals.find((x) => inside(x.path, p));
      if (r && r.state !== 'running' && r.state !== 'queued') return r;
      await new Promise((ok) => setTimeout(ok, 50));
    }
    throw new Error('suppression jamais finie');
  };

  beforeAll(async () => {
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
    execFileSync('git', ['clone', '-q', origin, main], { windowsHide: true });
    writeFileSync(join(main, 'a.txt'), 'a'); writeFileSync(join(main, '.gitignore'), 'node_modules\n.env\n.claude/\n'); g(main, 'add', '.'); g(main, 'commit', '-qm', 'a'); g(main, 'push', '-q', 'origin', 'HEAD:main');
    g(main, 'worktree', 'add', '-q', '-b', 'livre', wt('livre'), 'origin/main');                 // contenu dans origin/main
    g(main, 'worktree', 'add', '-q', '-b', 'sale', wt('sale'), 'origin/main'); writeFileSync(join(wt('sale'), 'b.txt'), 'b');
    g(main, 'worktree', 'add', '-q', '-b', 'avance', wt('avance'), 'origin/main');
    writeFileSync(join(wt('avance'), 'c.txt'), 'c'); g(wt('avance'), 'add', '.'); g(wt('avance'), 'commit', '-qm', 'c');
    g(main, 'worktree', 'add', '-q', '-b', 'ouvert', wt('ouvert'), 'origin/main');
    g(main, 'worktree', 'add', '-q', '-b', 'lance', wt('lance'), 'origin/main');
    g(main, 'worktree', 'add', '-q', '-b', 'lien', wt('lien'), 'origin/main');
    mkdirSync(join(root, 'cible')); writeFileSync(join(root, 'cible', 'garde.txt'), 'x');
    symlinkSync(join(root, 'cible'), join(wt('lien'), 'node_modules'), 'junction');
    g(main, 'worktree', 'add', '-q', '-b', 'secret', wt('secret'), 'origin/main'); writeFileSync(join(wt('secret'), '.env'), 'CLE=1');
    g(main, 'worktree', 'add', '-q', '-b', 'parent', wt('parent'), 'origin/main');
    g(main, 'worktree', 'add', '-q', '-b', 'enfant', join(wt('parent'), '.claude', 'worktrees', 'enfant'), 'origin/main');
    mkdirSync(join(wt('livre'), 'node_modules', 'x'), { recursive: true }); writeFileSync(join(wt('livre'), 'node_modules', 'x', 'i.js'), '');   // se régénère : n'empêche rien
    // La branche principale avance : les worktrees créés avant sont « derrière », donc livrés ; « neuf » est à son niveau.
    writeFileSync(join(main, 'd.txt'), 'd'); g(main, 'add', '.'); g(main, 'commit', '-qm', 'd'); g(main, 'push', '-q', 'origin', 'HEAD:main'); g(main, 'fetch', '-q');
    g(main, 'worktree', 'add', '-q', '-b', 'neuf', wt('neuf'), 'origin/main');
    sessions = [{ pid: 7, sessionId: S.sessionId, title: 'dedans', status: 'idle', gitDir: join(wt('ouvert'), 'src'), cwd: wt('ouvert') }];
    await w.refresh(sessions as never);
  }, SETUP_MS);
  afterAll(() => { try { rmSync(join(wt('lien'), 'node_modules')); } catch { /* déjà parti */ } rmSync(root, { recursive: true, force: true }); });

  test('chaque worktree classé ; une session n’appartient qu’au worktree le plus profond', () => {
    expect(one(main).state).toBe('main');
    expect(one(main).sessions).toEqual([]);
    expect(one(wt('livre'))).toMatchObject({ state: 'delivered', removable: true });
    expect(one(wt('sale')).state).toBe('dirty');
    expect(one(wt('avance')).state).toBe('unpushed');
    expect(one(wt('ouvert'))).toMatchObject({ state: 'active', removable: false });
    expect(one(wt('ouvert')).sessions).toHaveLength(1);
    expect(one(wt('neuf'))).toMatchObject({ state: 'idle', removable: false });
    expect(one(wt('secret'))).toMatchObject({ state: 'delivered', removable: false });
    expect(one(wt('parent'))).toMatchObject({ state: 'delivered', removable: false });
    expect(one(join(wt('parent'), '.claude', 'worktrees', 'enfant'))).toMatchObject({ state: 'delivered', removable: true });
    expect(w.known(wt('livre').toUpperCase())).toBe(one(wt('livre')).path);
    expect(w.known(join(root, 'inconnu'))).toBeNull();
  });

  test('session lancée dans un worktree, qui travaille dans un autre : comptée où elle travaille, le lancement reste tenu', async () => {
    const base = sessions, why = (p: string): string => (one(p) as unknown as { why: string }).why;
    expect(one(wt('lance'))).toMatchObject({ state: 'delivered', removable: true });
    sessions = [...base, { pid: 8, sessionId: '22222222-2222-4222-8222-222222222222', title: 'ailleurs', status: 'idle', gitDir: wt('neuf'), cwd: wt('lance') }];
    await w.refresh(sessions as never);
    expect(one(wt('neuf'))).toMatchObject({ state: 'active' }); expect(one(wt('neuf')).sessions).toHaveLength(1);
    expect(one(wt('lance'))).toMatchObject({ state: 'active', removable: false, sessions: [] }); expect(why(wt('lance'))).toMatch(/lancée dedans/);
    expect(w.remove(wt('lance'), one(wt('lance')).head)).toBeNull();
    expect((await done(wt('lance'))).error).toMatch(/ouverte ou a été lancée dedans/);
    expect(existsSync(wt('lance'))).toBe(true);
    sessions = base; await w.refresh(sessions as never);
    expect(one(wt('lance'))).toMatchObject({ state: 'delivered', removable: true });
    expect(one(wt('neuf'))).toMatchObject({ state: 'idle', sessions: [] });
  }, SETUP_MS);

  test('refus immédiats : commit invalide, worktree inconnu', () => {
    expect(w.remove(wt('livre'), 'abc')).toBe('worktree ou commit invalide');
    expect(w.remove(join(root, 'inconnu'), 'a'.repeat(40))).toBe('worktree inconnu');
  });

  test('revérifié au moment même : commit changé, non commité, session ouverte, principal, jonction', async () => {
    expect(w.remove(wt('livre'), 'f'.repeat(40))).toBeNull();
    expect((await done(wt('livre'))).error).toMatch(/a changé depuis l’affichage/);
    for (const [p, re] of [[wt('sale'), /non commité/], [wt('ouvert'), /session est ouverte/], [main, /dossier principal/], [wt('avance'), /pas livré/], [wt('lien'), /jonction ou lien/],
      [wt('neuf'), /pas livré/], [wt('secret'), /ignoré\(s\) par git à garder : \.env/], [wt('parent'), /contient 1 autre\(s\) worktree/]] as const) {
      expect(w.remove(p, one(p).head), p).toBeNull();
      expect((await done(p)).error, p).toMatch(re);
      expect(existsSync(p), p).toBe(true);
    }
    expect(existsSync(join(root, 'cible', 'garde.txt'))).toBe(true);
    expect(existsSync(join(wt('secret'), '.env'))).toBe(true);
    expect(await findReparse(wt('lien'))).toBe(join(wt('lien'), 'node_modules'));
  }, SETUP_MS);

  test('livré, propre, sans session : supprimé sans --force, la branche reste ; demandés ensemble, supprimés l’un après l’autre', async () => {
    const enfant = join(wt('parent'), '.claude', 'worktrees', 'enfant');
    expect(w.remove(wt('livre'), one(wt('livre')).head)).toBeNull();
    expect(w.remove(enfant, one(enfant).head)).toBeNull();
    const states = () => (w.view() as { removals: { path: string; state: string }[] }).removals.filter((x) => inside(x.path, wt('livre')) || inside(x.path, enfant)).map((x) => x.state).sort();
    expect(states()).toEqual(['queued', 'queued']);
    expect(w.remove(enfant, one(enfant).head)).toBe('suppression déjà en cours');
    await new Promise((ok) => setTimeout(ok, 0));
    expect(states()).toEqual(['queued', 'running']);
    expect(await done(wt('livre'))).toMatchObject({ state: 'done', error: null });
    expect(await done(enfant)).toMatchObject({ state: 'done', error: null });
    expect(existsSync(enfant)).toBe(false);
    expect(existsSync(wt('livre'))).toBe(false);
    expect(view().some((x) => inside(x.path, wt('livre')))).toBe(false);
    expect(g(main, 'branch', '--list', 'livre')).toContain('livre');
  }, SETUP_MS);
});
