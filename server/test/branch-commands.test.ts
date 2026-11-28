// Amorces « branche neuve » : la commande d'un dépôt se cherche sur sa branche de base, pas dans le dossier tel qu'il
// est. Dépôt git temporaire, faux pilote : aucune console réelle, aucun réglage du poste lu.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { Actions } from '../src/actions.ts';
import { BASE_REFS, baseRefOf, BranchCommands, branchStarterOf, commandsFound, projectCommandPaths } from '../src/branch-commands.ts';
import { parseStarters } from '../src/commands.ts';

describe('chemins d’une commande de projet', () => {
  test('skill ou commande, dans le dossier puis dans chacun de ses parents', () => {
    expect(projectCommandPaths('apps/web/', '/flux')).toEqual([
      'apps/web/.claude/skills/flux/SKILL.md', 'apps/web/.claude/commands/flux.md',
      'apps/.claude/skills/flux/SKILL.md', 'apps/.claude/commands/flux.md',
      '.claude/skills/flux/SKILL.md', '.claude/commands/flux.md']);
    expect(projectCommandPaths('', '/flux')).toEqual(['.claude/skills/flux/SKILL.md', '.claude/commands/flux.md']);
  });
  test('commande de plugin, nom vide ou hors forme : aucun chemin', () => {
    expect(projectCommandPaths('', '/outil:flux')).toEqual([]);
    expect(projectCommandPaths('', '/')).toEqual([]);
    expect(projectCommandPaths('', 'flux')).toEqual([]);
    expect(projectCommandPaths('', '/../x')).toEqual([]);
  });
  test('trouvées : celles dont un chemin figure dans la liste de git', () => {
    expect(commandsFound('apps/web/', ['/flux', '/autre'], ['apps/.claude/skills/flux/SKILL.md'])).toEqual(['/flux']);
    expect(commandsFound('', ['/flux'], ['apps/.claude/skills/flux/SKILL.md'])).toEqual([]);
  });
});

describe('amorce en tête du message', () => {
  const starters = parseStarters([{ label: 'Flux', command: '/flux', newBranch: true }, { label: 'Revue', command: '/revue' }])!;
  test('option lue de la configuration, absente sinon', () => {
    expect(starters).toEqual([{ label: 'Flux', command: '/flux', hint: '', newBranch: true }, { label: 'Revue', command: '/revue', hint: '' }]);
    expect(parseStarters([{ label: 'Flux', command: '/flux', newBranch: 'oui' }])).toEqual([{ label: 'Flux', command: '/flux', hint: '' }]);
    expect(parseStarters([{ label: 'Flux', command: '/flux', args: ' --depth minimal\n--review none ' }, { label: 'Vide', command: '/vide', args: ' ' }, { label: 'Nombre', command: '/n', args: 3 }]))
      .toEqual([{ label: 'Flux', command: '/flux', hint: '', args: '--depth minimal --review none' }, { label: 'Vide', command: '/vide', hint: '' }, { label: 'Nombre', command: '/n', hint: '' }]);
  });
  test('seule une amorce « branche neuve » qui ouvre le message compte', () => {
    expect(branchStarterOf('/flux refonte', starters)?.command).toBe('/flux');
    expect(branchStarterOf('  /flux', starters)?.command).toBe('/flux');
    expect(branchStarterOf('/flux\nsuite', starters)?.command).toBe('/flux');
    expect(branchStarterOf('/fluxion', starters)).toBeNull();
    expect(branchStarterOf('/revue tout', starters)).toBeNull();
    expect(branchStarterOf('parle de /flux', starters)).toBeNull();
  });
});

describe('lecture de la branche de base', () => {
  let base: string, repo: string, app: string;
  const git = (...a: string[]): string => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  beforeAll(() => {
    base = mkdtempSync(join(tmpdir(), 'sd-bc-')); repo = join(base, 'depot'); app = join(repo, 'apps', 'web');
    mkdirSync(join(repo, 'apps', '.claude', 'skills', 'flux'), { recursive: true }); mkdirSync(app, { recursive: true });
    writeFileSync(join(repo, 'apps', '.claude', 'skills', 'flux', 'SKILL.md'), '---\nname: flux\n---\n');
    writeFileSync(join(app, 'a.txt'), 'a');
    execFileSync('git', ['init', '-q', repo]);
    git('add', '-A'); git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'base');
    git('update-ref', `refs/remotes/${BASE_REFS[1]}`, 'HEAD');   // dépôt en `main` : pas d'origin/master
    // Le dossier de travail perd le skill (checkout en retard ou autre branche) : la branche de base le garde.
    rmSync(join(repo, 'apps', '.claude'), { recursive: true, force: true });
  });
  afterAll(() => { rmSync(base, { recursive: true, force: true }); });

  test('commande présente sur la branche de base, absente du dossier : trouvée', async () => {
    const bc = new BranchCommands();
    expect(await bc.present(app, ['/flux', '/autre'])).toEqual(['/flux']);
    expect(await bc.present(repo, ['/flux'])).toEqual([]);            // hors de `apps` : ce dossier-là ne la verrait pas
  });
  test('branche principale : origin/master d’abord, sinon origin/main, sinon aucune', async () => {
    expect(await baseRefOf(app)).toBe('origin/main');
    git('update-ref', 'refs/remotes/origin/master', 'HEAD');
    expect(await baseRefOf(repo)).toBe('origin/master');
    git('update-ref', '-d', 'refs/remotes/origin/master');
    expect(await baseRefOf(repo)).toBe('origin/main');
    expect(await baseRefOf(base)).toBeNull();   // hors dépôt
    expect(await baseRefOf(repo, async () => ({ code: 1, out: '' }))).toBeNull();
  });
  test('hors dépôt, ou sans amorce : rien, sans erreur', async () => {
    const bc = new BranchCommands();
    expect(await bc.present(base, ['/flux'])).toEqual([]);
    expect(await bc.present(app, [])).toEqual([]);
  });
  test('gardée une minute par dossier ; une autre liste d’amorces relit', async () => {
    let n = 0, t = 0;
    const bc = new BranchCommands(async (args) => { n++; return args.includes('rev-parse') ? { code: 0, out: '\n' } : { code: 0, out: '.claude/commands/flux.md\0' }; }, () => t);
    expect(await bc.present('C:\\code', ['/flux'])).toEqual(['/flux']);
    expect(await bc.present('c:\\CODE', ['/flux'])).toEqual(['/flux']); expect(n).toBe(3);
    await bc.present('C:\\code', ['/flux', '/autre']); expect(n).toBe(6);
    t = 61_000; await bc.present('C:\\code', ['/flux', '/autre']); expect(n).toBe(9);
  });
  test('git en échec : aucune commande', async () => {
    const bc = new BranchCommands(async (args) => (args.includes('rev-parse') ? { code: 0, out: '\n' } : { code: 128, out: '' }));
    expect(await bc.present('C:\\code', ['/flux'])).toEqual([]);
    expect(await new BranchCommands(async () => { throw new Error('x'); }).present('C:\\code', ['/flux'])).toEqual([]);
  });
});

describe('garde du lancement', () => {
  let dir: string, sans: string, avec: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'sd-bcl-')); mkdirSync(join(dir, 'state'));
    sans = join(dir, 'sans'); mkdirSync(sans);
    avec = join(dir, 'avec'); mkdirSync(join(avec, '.claude', 'skills', 'flux'), { recursive: true });
    writeFileSync(join(avec, '.claude', 'skills', 'flux', 'SKILL.md'), '---\nname: flux\ndescription: un flux\n---\n');
  });
  afterAll(() => { rmSync(dir, { recursive: true, force: true }); });
  const make = (): { a: Actions; calls: [string, unknown][] } => {
    const calls: [string, unknown][] = [];
    const d = {
      cfg: { claudeArgs: '', newStarters: parseStarters([{ label: 'Flux', command: '/flux', newBranch: true }]) }, sessionsDir: join(dir, 'sessions'), openSeen: new Map(),
      openSessions: async () => [], meta: () => ({}), newFolders: async () => [{ path: sans, last: 0, count: 0 }, { path: avec, last: 0, count: 0 }],
      sf: (n: string) => join(dir, 'state', n), setTag: () => null, setSeen: () => undefined, tagVocab: () => ({}),
      driver: { call: async (op: string, args: unknown) => { calls.push([op, args]); return 0; } },
    };
    return { a: new Actions(d as never), calls };
  };
  test('sans branche, dans un dossier qui n’a pas la commande : refusé, rien n’est ouvert', async () => {
    const { a, calls } = make();
    expect(await a.newSession(sans, '/flux refonte', '', '')).toContain('/flux');
    expect(calls).toEqual([]);
  });
  test('sans branche, dans un dossier qui a déjà la commande : lancé', async () => {
    const { a, calls } = make();
    expect(await a.newSession(avec, '/flux refonte', '', '')).toBeNull();
    expect(calls).toHaveLength(1);
  });
  test('un message ordinaire n’est pas concerné', async () => {
    const { a } = make();
    expect(await a.newSession(sans, 'parle de /flux', '', '')).toBeNull();
  });
});
