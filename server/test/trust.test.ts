// Approbation des dossiers par Claude Code (trust.ts) : lue dans `.claude.json` avec la règle de Claude Code (le dossier
// ou un parent jusqu'à sa racine git, ou le dépôt principal d'un worktree lié), et le lancement d'une nouvelle session
// refusé dans un dossier non approuvé — sauf branche neuve.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { Actions } from '../src/actions.ts';
import { withDeclaredFolders } from '../src/state.ts';
import { claudeJsonPath, gitPlace, isNewWorktreeTrusted, isTrusted, TrustReader, trustedRoots, trustKey } from '../src/trust.ts';

const dir = mkdtempSync(join(tmpdir(), 'sd-trust-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('lecture de .claude.json', () => {
  test('forme de comparaison : barres obliques, sans barre finale, minuscules', () => {
    expect(trustKey('C:\\Code\\Depot\\')).toBe('c:/code/depot');
    expect(trustKey('C:/Code/Depot')).toBe('c:/code/depot');
    expect(trustKey('C:\\')).toBe('c:');
  });
  test('seuls les projets marqués hasTrustDialogAccepted: true comptent, sous les deux formes de clé', () => {
    const raw = { projects: {
      'C:\\code\\a': { hasTrustDialogAccepted: true },
      'C:/code/b': { hasTrustDialogAccepted: true },
      'C:\\code\\c': { hasTrustDialogAccepted: false },
      'C:\\code\\d': {},
      'C:\\code\\e': { hasTrustDialogAccepted: 'true' },
      'C:\\code\\f': null,
    } };
    expect(trustedRoots(raw).sort()).toEqual(['c:/code/a', 'c:/code/b']);
  });
  test('fichier sans projets ou mal formé : aucun dossier approuvé', () => {
    for (const raw of [undefined, null, 3, [], {}, { projects: null }, { projects: [] }, { projects: 'x' }]) expect(trustedRoots(raw)).toEqual([]);
  });
});

describe('dossier approuvé : la règle de Claude Code', () => {
  const roots = trustedRoots({ projects: {
    'C:\\code': { hasTrustDialogAccepted: true },
    'C:/code/depot/backend': { hasTrustDialogAccepted: true },
    'C:\\code\\.claude\\worktrees\\essai': { hasTrustDialogAccepted: true },
  } });
  const repo = (root: string, main: string | null = null): { root: string; main: string | null } => ({ root, main });
  test('le dossier lui-même, quelle que soit la forme ou la casse', () => {
    expect(isTrusted('C:\\code', roots, repo('C:\\code'))).toBe(true);
    expect(isTrusted('c:/CODE/', roots, repo('C:\\code'))).toBe(true);
    expect(isTrusted('C:\\Code\\Depot\\Backend', roots, repo('C:\\code\\depot'))).toBe(true);
  });
  test('un parent approuvé couvre ses sous-dossiers jusqu’à la racine git', () => {
    expect(isTrusted('C:\\code\\outil\\src', roots, repo('C:\\code'))).toBe(true);
    expect(isTrusted('C:\\code\\depot\\backend\\Api', roots, repo('C:\\code\\depot'))).toBe(true);
  });
  test('un sous-dossier qui est lui-même un dépôt git n’hérite pas d’un parent (Claude Code pose la question)', () => {
    expect(isTrusted('C:\\code\\outil', roots, repo('C:\\code\\outil'))).toBe(false);
    expect(isTrusted('C:\\code\\outil\\src', roots, repo('C:\\code\\outil'))).toBe(false);
    expect(isTrusted('C:\\code\\depot', roots, repo('C:\\code\\depot'))).toBe(false);
  });
  test('worktree lié : approuvé par son dépôt principal, sous-dossiers compris', () => {
    expect(isTrusted('C:\\code\\.claude\\worktrees\\neuf', roots, repo('C:\\code\\.claude\\worktrees\\neuf', 'C:\\code'))).toBe(true);
    expect(isTrusted('C:\\code\\.claude\\worktrees\\neuf\\depot\\backend', roots, repo('C:\\code\\.claude\\worktrees\\neuf', 'C:\\code'))).toBe(true);
    expect(isTrusted('D:\\wt\\neuf\\src', roots, repo('D:\\wt\\neuf', 'C:\\Code\\'))).toBe(true);
  });
  test('worktree lié d’un dépôt non approuvé : seule sa propre approbation compte', () => {
    expect(isTrusted('D:\\wt\\autre', roots, repo('D:\\wt\\autre', 'D:\\depot'))).toBe(false);
    expect(isTrusted('C:\\code\\.claude\\worktrees\\essai\\src', roots, repo('C:\\code\\.claude\\worktrees\\essai', 'D:\\depot'))).toBe(true);
  });
  test('worktree non reconnu (pas de dépôt principal) : pas d’héritage au-delà de sa racine', () => {
    expect(isTrusted('C:\\code\\.claude\\worktrees\\neuf', roots, repo('C:\\code\\.claude\\worktrees\\neuf'))).toBe(false);
  });
  test('hors dépôt git : un parent approuvé suffit, jusqu’à la racine du disque', () => {
    expect(isTrusted('C:\\code\\notes\\2026', roots)).toBe(true);
    expect(isTrusted('C:\\ailleurs\\notes', roots)).toBe(false);
    expect(isTrusted('/home/moi/notes', trustedRoots({ projects: { '/home/moi': { hasTrustDialogAccepted: true } } }))).toBe(true);
  });
  test('racine git qui ne contient pas le dossier : le dossier exact seul', () => {
    expect(isTrusted('C:\\code\\outil', roots, repo('D:\\autre'))).toBe(false);
    expect(isTrusted('C:\\code', roots, repo('D:\\autre'))).toBe(true);
  });
  test('préfixe de nom sans séparateur : jamais confondu', () => {
    expect(isTrusted('C:\\codex', roots)).toBe(false);
    expect(isTrusted('C:\\code\\depot\\backend2', roots, repo('C:\\code\\depot'))).toBe(false);
  });
  test('chemin vide : non approuvé', () => { expect(isTrusted('', roots)).toBe(false); });
});

describe('emplacement git lu du disque', () => {
  const base = join(dir, 'git'); mkdirSync(base);
  const main = join(base, 'principal'); mkdirSync(join(main, 'app', 'src'), { recursive: true });
  const git = (cwd: string, ...args: string[]): void => { execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { stdio: 'ignore' }); };
  execFileSync('git', ['init', '-q', main]);
  writeFileSync(join(main, 'app', 'src', 'a.txt'), 'a');
  git(main, 'add', '-A'); git(main, 'commit', '-q', '-m', 'init');
  const wt = join(main, '.claude', 'worktrees', 'essai');
  git(main, 'worktree', 'add', '-q', '-b', 'essai', wt);
  const nested = join(main, 'outil'); mkdirSync(nested); execFileSync('git', ['init', '-q', nested]);
  const hors = join(base, 'hors-depot', 'notes'); mkdirSync(hors, { recursive: true });
  const same = (a: string | null, b: string): void => { expect(a === null ? null : trustKey(a)).toBe(trustKey(b)); };

  test('dépôt ordinaire : sa racine, pas de dépôt principal', () => {
    const p = gitPlace(join(main, 'app', 'src')); same(p.root, main); expect(p.main).toBeNull();
  });
  test('worktree lié : sa racine et le dépôt principal, depuis un sous-dossier aussi', () => {
    for (const d of [wt, join(wt, 'app', 'src')]) { const p = gitPlace(d); same(p.root, wt); same(p.main, main); }
  });
  test('dépôt imbriqué : sa propre racine', () => {
    const p = gitPlace(nested); same(p.root, nested); expect(p.main).toBeNull();
  });
  test('fichier .git qui ne renvoie pas à un worktree (renvoi forgé, contenu quelconque) : aucun dépôt principal', () => {
    const faux = join(base, 'faux'); mkdirSync(faux);
    writeFileSync(join(faux, '.git'), `gitdir: ${join(main, '.git', 'worktrees', 'essai')}\n`);
    const p = gitPlace(faux); same(p.root, faux); expect(p.main).toBeNull();
    const vide = join(base, 'vide'); mkdirSync(vide); writeFileSync(join(vide, '.git'), 'autre chose');
    expect(gitPlace(vide).main).toBeNull();
  });
  test('de bout en bout : le dépôt principal approuvé couvre son worktree, pas le dépôt imbriqué', () => {
    const f = join(base, 'claude.json');
    writeFileSync(f, JSON.stringify({ projects: { [main.replace(/\\/g, '/')]: { hasTrustDialogAccepted: true } } }));
    const r = new TrustReader(() => f);
    expect(r.trusted(main)).toBe(true);
    expect(r.trusted(join(main, 'app', 'src'))).toBe(true);
    expect(r.trusted(wt)).toBe(true);
    expect(r.trusted(join(wt, 'app', 'src'))).toBe(true);
    expect(r.trusted(nested)).toBe(false);
    expect(r.trusted(hors)).toBe(false);
  });
  test('branche neuve : le worktree à créer n’est approuvé que par le dépôt principal', () => {
    const f = join(base, 'claude3.json');
    writeFileSync(f, JSON.stringify({ projects: { [main.replace(/\\/g, '/')]: { hasTrustDialogAccepted: true } } }));
    const r = new TrustReader(() => f);
    expect(r.newWorktreeTrusted(main)).toBe(true);
    expect(r.newWorktreeTrusted(join(main, 'app', 'src'))).toBe(true);
    expect(r.newWorktreeTrusted(join(wt, 'app', 'src'))).toBe(true);     // depuis un worktree lié : même dépôt principal
    expect(r.newWorktreeTrusted(nested)).toBe(false);                    // dépôt imbriqué : son propre dépôt principal
    // Le worktree approuvé à lui seul ne couvre pas le worktree suivant.
    writeFileSync(f, JSON.stringify({ projects: { [wt.replace(/\\/g, '/')]: { hasTrustDialogAccepted: true }, pad: {} } }));
    expect(r.trusted(wt)).toBe(true);
    expect(r.newWorktreeTrusted(wt)).toBe(false);
    expect(new TrustReader(() => join(base, 'absent.json')).newWorktreeTrusted(main)).toBeNull();
  });
  test('branche neuve hors de tout dépôt git : inconnu, rien à annoncer', () => {
    expect(isNewWorktreeTrusted(['c:/code'], { root: null, main: null })).toBeNull();
    expect(isNewWorktreeTrusted(['c:/code'], { root: 'C:\\code\\wt', main: 'C:\\code' })).toBe(true);
    expect(isNewWorktreeTrusted(['c:/code/wt'], { root: 'C:\\code\\wt', main: 'C:\\code' })).toBe(false);
    expect(isNewWorktreeTrusted(['c:'], { root: 'C:\\code', main: null })).toBe(false);          // parent approuvé : ne compte pas
  });
  test('l’emplacement git est lu une fois par dossier, pas à chaque question', () => {
    const f = join(base, 'claude2.json'); writeFileSync(f, JSON.stringify({ projects: { 'C:\\x': { hasTrustDialogAccepted: true } } }));
    let n = 0; const r = new TrustReader(() => f, () => { n++; return { root: null, main: null }; });
    r.trusted('C:\\y'); r.trusted('C:\\y'); r.trusted('c:/y/');
    expect(n).toBe(1);
    r.trusted('C:\\x'); expect(n).toBe(1);
  });
});

describe('emplacement et relecture du fichier', () => {
  test('.claude.json dans le dossier de configuration s’il y est, sinon à côté', () => {
    expect(claudeJsonPath('C:\\Users\\moi\\.claude', () => false)).toBe(join('C:\\Users\\moi', '.claude.json'));
    expect(claudeJsonPath('C:\\cfg', (f) => f === join('C:\\cfg', '.claude.json'))).toBe(join('C:\\cfg', '.claude.json'));
  });
  test('absent : statut inconnu (null), jamais « non approuvé »', () => {
    expect(new TrustReader(() => join(dir, 'absent.json')).trusted('C:\\code')).toBeNull();
  });
  test('relu quand il change ; une écriture en cours (JSON incomplet) garde le dernier état lu', () => {
    const f = join(dir, 'claude.json'); const r = new TrustReader(() => f);
    writeFileSync(f, JSON.stringify({ projects: { 'C:\\code': { hasTrustDialogAccepted: true } } }));
    expect(r.trusted('C:\\code')).toBe(true);
    expect(r.trusted('C:\\autre')).toBe(false);
    writeFileSync(f, '{ "projects": { "C:\\\\autre": { "hasTrust');
    expect(r.trusted('C:\\code')).toBe(true);
    writeFileSync(f, JSON.stringify({ projects: { 'C:\\autre': { hasTrustDialogAccepted: true }, padding: 'xxxxxxxx' } }));
    expect(r.trusted('C:\\autre')).toBe(true);
    expect(r.trusted('C:\\code')).toBe(false);
  });
  test('jamais lisible : inconnu', () => {
    const f = join(dir, 'casse.json'); writeFileSync(f, '{');
    expect(new TrustReader(() => f).trusted('C:\\code')).toBeNull();
  });
});

describe('garde du lancement « Nouvelle session »', () => {
  mkdirSync(join(dir, 'state'));
  const ok = join(dir, 'approuve'); mkdirSync(ok);
  const ko = join(dir, 'non-approuve'); mkdirSync(ko);
  const repo = join(dir, 'depot'); mkdirSync(repo);
  execFileSync('git', ['init', '-q', repo]);
  // Un dépôt en `main` : sa branche principale est origin/main, il n'a pas d'origin/master.
  execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'init']);
  execFileSync('git', ['-C', repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD']);
  const sansOrigine = join(dir, 'sans-origine'); mkdirSync(sansOrigine);
  execFileSync('git', ['init', '-q', sansOrigine]);
  const status = new Map<string, boolean | null>([[ok, true], [ko, false], [repo, false]]);
  const make = (): { a: Actions; calls: [string, unknown][] } => {
    const calls: [string, unknown][] = [];
    const d = {
      cfg: { claudeArgs: '' }, sessionsDir: join(dir, 'sessions'), openSeen: new Map(),
      openSessions: async () => [], meta: () => ({}),
      newFolders: async () => withDeclaredFolders([], [ok, ko, repo, sansOrigine, join(dir, 'inconnu')], () => true),
      trusted: (p: string) => status.get(p) ?? null,
      sf: (n: string) => join(dir, 'state', n), setTag: () => null, setSeen: () => undefined, tagVocab: () => ({}),
      driver: { call: async (op: string, args: unknown) => { calls.push([op, args]); return 0; } },
    };
    return { a: new Actions(d as never), calls };
  };
  test('dossier approuvé : la session se lance', async () => {
    const { a, calls } = make();
    expect(await a.newSession(ok, '', '', '')).toBeNull();
    expect(calls).toHaveLength(1);
  });
  test('dossier non approuvé : refusé, avec la marche à suivre, sans ouvrir d’onglet', async () => {
    const { a, calls } = make();
    const err = await a.newSession(ko, 'bonjour', '', '');
    expect(err).toContain('dossier non approuvé dans Claude Code');
    expect(err).toContain(ko);
    expect(err).toContain('Lancez une fois `claude` dans ce dossier');
    expect(calls).toEqual([]);
  });
  test('statut inconnu (configuration illisible) : on lance quand même', async () => {
    const { a, calls } = make();
    expect(await a.newSession(join(dir, 'inconnu'), '', '', '')).toBeNull();
    expect(calls).toHaveLength(1);
  });
  test('branche neuve depuis un dossier non approuvé : pas de refus (le worktree neuf posera la question, la page prévient)', async () => {
    const { a, calls } = make();
    expect(await a.newSession(repo, '', '', 'feat/essai-approbation')).toBeNull();
    expect(calls).toHaveLength(1);
  });
  test('branche neuve : le worktree part de la branche principale du dépôt, origin/main quand il n’a pas d’origin/master', async () => {
    const { a, calls } = make();
    expect(await a.newSession(repo, '', '', 'feat/essai-base')).toBeNull();
    // La commande de l'onglet est passée à pwsh encodée (-EncodedCommand : base64 d'UTF-16).
    const script = Buffer.from(/-EncodedCommand (\S+)/.exec(String((calls[0]![1] as { args: string }).args))![1]!, 'base64').toString('utf16le');
    expect(script).toContain('fetch origin main');
    expect(script).toMatch(/worktree add -b 'feat\/essai-base' '[^']+' origin\/main/);
    expect(script).not.toContain('master');
  });
  test('nom donné : passé à claude (--name, apostrophes doublées) ; un nom à guillemet double est refusé sans onglet', async () => {
    const { a, calls } = make();
    expect(await a.newSession(ok, 'tâche', '', '', '', undefined, '', "Relecture de l'essai")).toBeNull();
    const script = Buffer.from(/-EncodedCommand (\S+)/.exec(String((calls[0]![1] as { args: string }).args))![1]!, 'base64').toString('utf16le');
    expect(script).toContain("--name 'Relecture de l''essai'");
    const k = make();
    expect(await k.a.newSession(ok, 'tâche', '', '', '', undefined, '', 'nom "piégé"')).toBe('nom de session invalide');
    expect(k.calls).toEqual([]);
  });
  test('branche neuve dans un dépôt sans origin/master ni origin/main : refusé, sans ouvrir d’onglet', async () => {
    const { a, calls } = make();
    expect(await a.newSession(sansOrigine, '', '', 'feat/essai-base')).toBe('branche principale inconnue (ni origin/master ni origin/main)');
    expect(calls).toEqual([]);
  });
});
