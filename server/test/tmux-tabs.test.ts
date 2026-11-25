// Ouvrir un onglet hors de Windows : une fenêtre tmux qui lance un script sh. Ici, ce que le serveur demande au
// pilote (programmes simulés, tous systèmes) ; sur un vrai tmux : tmux-live.test.ts.
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { Actions, shQuote } from '../src/actions.ts';
import { TmuxDriver, procNamed, type Exec } from '../src/driver-tmux.ts';
import { splitPathParent } from '../src/util.ts';

test('dossier parent d\'un chemin POSIX : jusqu\'à la racine, puis rien ; un chemin Windows comme avant', () => {
  expect(splitPathParent('/Users/moi/projet/sous')).toBe('/Users/moi/projet');
  expect(splitPathParent('/Users/moi/')).toBe('/Users');
  expect(splitPathParent('/Users')).toBe('');
  expect(splitPathParent('/')).toBe('');
  expect(splitPathParent('C:\\Users\\moi')).toBe('C:\\Users');
  expect(splitPathParent('C:\\Users')).toBe('C:\\');
});

const dir = mkdtempSync(join(tmpdir(), 'sd-onglets-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const ID = 'aaaaaaaa-0000-4000-8000-000000000002', ID2 = 'aaaaaaaa-0000-4000-8000-000000000003';
const cwd = join(dir, 'pro;jet d\'essai'); mkdirSync(cwd); mkdirSync(join(dir, 'state'));

interface Tab { cwd: string; argv: string[] }
function make(o: { posix?: boolean; claudeArgs?: string } = {}): { a: Actions; tabs: Tab[]; wt: string[]; script: (t: Tab) => string } {
  const tabs: Tab[] = []; const wt: string[] = [];
  const d = {
    cfg: { claudeArgs: o.claudeArgs ?? '' }, sessionsDir: join(dir, 'sessions'), openSeen: new Map(),
    openSessions: async () => [], meta: () => ({ path: join(dir, 'x.jsonl'), cwd }),
    sf: (n: string) => join(dir, 'state', n), newFolders: async () => [{ path: cwd }],
    driver: { call: async (op: string, args: { args?: string; tabs?: Tab[] }) => { if (op === 'wt') wt.push(args.args ?? ''); if (op === 'tabs') tabs.push(...args.tabs!); return 0; } },
  };
  const a = new Actions(d as never); a.posix = o.posix ?? true; a.shell = '/bin/zsh';
  // Le fichier que la fenêtre lance : `sh '<fichier>'; exec '<shell>' -l`.
  const script = (t: Tab): string => readFileSync(/^sh '(.+\.sh)'; exec /.exec(t.argv[2]!)![1]!, 'utf8');
  return { a, tabs, wt, script };
}

test('texte entre apostrophes pour sh', () => {
  expect(shQuote('simple')).toBe("'simple'");
  expect(shQuote("l'été $HOME `x`")).toBe("'l'\\''été $HOME `x`'");
});

describe('hors de Windows', () => {
  test('rouvrir : une fenêtre dans le dossier de la conversation, lancée par le shell de l\'utilisateur, qui reste ouvert', async () => {
    const { a, tabs, wt, script } = make({ claudeArgs: '--verbose' });
    expect(await a.reopen(ID)).toBeNull();
    expect(wt).toEqual([]);
    expect(tabs).toHaveLength(1);
    expect(tabs[0]!.cwd).toBe(cwd);                       // « ; » et apostrophe admis : rien ne passe par une ligne de commande
    expect(tabs[0]!.argv.slice(0, 2)).toEqual(['/bin/zsh', '-lic']);
    expect(tabs[0]!.argv[2]).toMatch(/^sh '.+\.sh'; exec '\/bin\/zsh' -l$/);
    expect(script(tabs[0]!)).toBe(`#!/bin/sh\nrm -f "$0"\nclaude --verbose --resume ${ID}\n`);
  });
  test('rouvrir plusieurs sessions : un seul appel au pilote, une fenêtre chacune', async () => {
    const { a, tabs, script } = make();
    expect(await a.reopenMany([ID, ID2, ID])).toMatchObject({ error: null, opened: 2, skipped: 1 });
    expect(tabs.map((t) => script(t).split('\n')[2])).toEqual([`claude  --resume ${ID}`, `claude  --resume ${ID2}`]);
  });
  test('nouvelle session : le premier message est lu d\'un fichier, effacé avant le lancement', async () => {
    const { a, tabs, script } = make();
    expect(await a.newSession(cwd, 'corrige "ça" et $HOME', 'opus', '')).toBeNull();
    const s = script(tabs[0]!).split('\n');
    const m = /^p=\$\(cat '(.+\.txt)'\); rm -f '(.+\.txt)'$/.exec(s[2]!)!;
    expect(m[1]).toBe(m[2]);
    expect(readFileSync(m[1]!, 'utf8')).toBe('corrige "ça" et $HOME');
    expect(s[3]).toBe('claude  --model opus "$p"');
  });
  test('nouvelle session sans message : la commande seule', async () => {
    const { a, tabs, script } = make();
    expect(await a.newSession(cwd, '', '', '')).toBeNull();
    expect(script(tabs[0]!)).toBe('#!/bin/sh\nrm -f "$0"\nclaude \n');
  });
  test('session neuve d\'une passation : identifiant, modèle et nom, apostrophes du nom protégées', async () => {
    const { a, tabs, script } = make();
    expect(await a.startFresh(cwd, '', ID, "suite de l'été", 'sonnet')).toBeNull();
    expect(script(tabs[0]!).split('\n')[2]).toBe(`claude  --session-id ${ID} --model sonnet --name 'suite de l'\\''été'`);
  });
  test('les scripts sont écrits pour leur seul propriétaire, dans le dossier d\'état', () => {
    expect(readdirSync(join(dir, 'state', 'new-session-prompts')).some((f) => f.endsWith('.sh'))).toBe(true);
  });
});

describe('sous Windows : rien ne change', () => {
  test('rouvrir passe par Windows Terminal, et un dossier avec « ; » reste refusé', async () => {
    const { a, tabs, wt } = make({ posix: false });
    expect(await a.reopen(ID)).toContain('« ; »');
    expect(await a.startFresh(cwd, '', ID)).toContain('« ; »');
    expect(tabs).toEqual([]); expect(wt).toEqual([]);
  });
});

describe('pilote tmux : tabs', () => {
  function sim(fail: (a: string[]) => boolean = () => false): { calls: string[][]; driver: TmuxDriver } {
    const calls: string[][] = [];
    const exec: Exec = async (file, args) => { calls.push([file, ...args]); return { code: fail(args) ? 1 : 0, stdout: '' }; };
    return { calls, driver: new TmuxDriver({ exec }) };
  }
  test('une fenêtre par élément, programme et arguments tels quels, « ; » final protégé', async () => {
    const s = sim();
    expect(await s.driver.call('tabs', { tabs: [{ cwd: '/w/a;', argv: ['/bin/zsh', '-lic', 'sh x; exec zsh -l'] }, { cwd: '/w/b', argv: ['vim'] }] })).toEqual({ opened: 2 });
    expect(s.calls).toEqual([
      ['tmux', '-u', 'new-window', '-c', '/w/a\\;', '--', '/bin/zsh', '-lic', 'sh x; exec zsh -l'],
      ['tmux', '-u', 'new-window', '-c', '/w/b', '--', 'vim']]);
  });
  test('aucun serveur tmux : une session détachée « sessions-desk »', async () => {
    const s = sim((a) => a.includes('new-window'));
    expect(await s.driver.call('tabs', { tabs: [{ cwd: '/w', argv: ['sh'] }] })).toEqual({ opened: 1 });
    expect(s.calls.at(-1)).toEqual(['tmux', '-u', 'new-session', '-d', '-s', 'sessions-desk', '-c', '/w', '--', 'sh']);
  });
  test('tmux absent : erreur dite ; arguments invalides : rien n\'est lancé', async () => {
    await expect(sim(() => true).driver.call('tabs', { tabs: [{ cwd: '/w', argv: ['sh'] }] })).rejects.toThrow('tmux');
    for (const bad of [undefined, [], [{ cwd: '/w' }], [{ cwd: '', argv: ['sh'] }], [{ cwd: '/w', argv: [] }], [{ cwd: '/w', argv: [1] }]]) {
      const s = sim();
      await expect(s.driver.call('tabs', { tabs: bad })).rejects.toThrow('tabs');
      expect(s.calls).toEqual([]);
    }
  });
  test('un shell de connexion (« -zsh ») est reconnu par son nom', () => {
    expect(procNamed('zsh', '-zsh', '-zsh')).toBe(true);
    expect(procNamed('zsh', '/bin/zsh', undefined)).toBe(true);
    expect(procNamed('sh', '-zsh', '-zsh')).toBe(false);
  });
});
