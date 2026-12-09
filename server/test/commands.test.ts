// Commandes « / » : ce que la page propose, et la garde d'un envoi. Dossiers temporaires, faux pilote : aucune
// console réelle, aucun réglage du poste lu.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { Actions } from '../src/actions.ts';
import { commandOf, Commands, defaultStarters, frontmatter, hasArgs, parseShortcuts, parseStarterOptions, parseStarters, projectClaudeDirs, scanDir } from '../src/commands.ts';
import { loadSettings, parseUi } from '../src/modules.ts';
import type { Dashboard } from '../src/state.ts';

let root: string, claude: string, cwd: string;
const put = (file: string, text: string): void => { mkdirSync(join(file, '..'), { recursive: true }); writeFileSync(file, text, 'utf8'); };
const names = async (c: Commands, dir = cwd): Promise<string[]> => (await c.list(dir)).map((x) => x.name);

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'sd-cmd-')); claude = join(root, 'home', '.claude'); cwd = join(root, 'repo', 'app');
  mkdirSync(claude, { recursive: true }); mkdirSync(cwd, { recursive: true });
});
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

describe('commandOf', () => {
  test('premier mot « /nom » : une commande, en minuscules', () => {
    expect(commandOf('/mcp')).toBe('/mcp');
    expect(commandOf('  /MCP reconnect all')).toBe('/mcp');
    expect(commandOf('/hookify:list')).toBe('/hookify:list');
  });
  test('un chemin, une barre seule ou un texte ordinaire : un message comme avant', () => {
    expect(commandOf('/api/send est cassé')).toBeNull();
    expect(commandOf('/')).toBeNull();
    expect(commandOf('/ 2')).toBeNull();
    expect(commandOf('regarde /mcp')).toBeNull();
    expect(commandOf('/42')).toBeNull();
  });
  test('arguments', () => { expect(hasArgs('/mcp')).toBe(false); expect(hasArgs('/mcp ')).toBe(false); expect(hasArgs('/mcp reconnect all')).toBe(true); });
});

describe('lecture du disque', () => {
  test('en-tête : clés simples, guillemets retirés', () => {
    expect(frontmatter('---\nname: essai\ndescription: "Fait une chose"\nargument-hint: [sujet]\n---\ncorps')).toEqual({ name: 'essai', description: 'Fait une chose', 'argument-hint': '[sujet]' });
    expect(frontmatter('pas d\'en-tête')).toEqual({});
  });
  test('skills et commandes d\'un dossier, sous-dossier de commandes compris', async () => {
    put(join(claude, 'skills', 'cadrage', 'SKILL.md'), '---\nname: cadrage\ndescription: Cadrer un sujet\nargument-hint: "[sujet]"\n---\n');
    put(join(claude, 'skills', 'interne', 'SKILL.md'), '---\nname: interne\nuser-invocable: false\n---\n');
    put(join(claude, 'commands', 'ship.md'), '---\ndescription: Livrer\n---\n');
    put(join(claude, 'commands', 'ops', 'purge.md'), 'sans en-tête');
    const got = await scanDir(claude, 'user');
    expect(got.map((c) => c.name).sort()).toEqual(['/cadrage', '/purge', '/ship']);
    expect(got.find((c) => c.name === '/cadrage')).toMatchObject({ desc: 'Cadrer un sujet', args: '[sujet]', source: 'user', dialog: '', risky: false });
  });
  test('dossiers .claude du projet : celui de la session puis ses parents, jamais celui de l\'utilisateur', async () => {
    mkdirSync(join(root, 'repo', '.claude')); mkdirSync(join(cwd, '.claude'));
    expect(await projectClaudeDirs(cwd, claude, root)).toEqual([join(cwd, '.claude'), join(root, 'repo', '.claude')]);
    expect(await projectClaudeDirs(join(root, 'home'), claude, root)).toEqual([]);
  });
});

describe('liste d\'une session', () => {
  test('intégrées + projet + utilisateur + plugins ACTIVÉS seulement, préfixés', async () => {
    put(join(root, 'repo', '.claude', 'skills', 'recette', 'SKILL.md'), '---\nname: recette\n---\n');
    put(join(claude, 'commands', 'ship.md'), '');
    const on = join(root, 'plugins', 'outil'), off = join(root, 'plugins', 'autre');
    put(join(on, 'commands', 'list.md'), '---\ndescription: Lister\n---\n'); put(join(off, 'commands', 'nope.md'), '');
    put(join(claude, 'settings.json'), JSON.stringify({ enabledPlugins: { 'outil@place': true, 'autre@place': false } }));
    put(join(claude, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'outil@place': [{ installPath: on }], 'autre@place': [{ installPath: off }] } }));
    const n = await names(new Commands(claude, root));
    expect(n).toEqual(expect.arrayContaining(['/mcp', '/model', '/recette', '/ship', '/outil:list']));
    expect(n).not.toContain('/autre:nope');
    expect(await names(new Commands(claude, root), join(root, 'ailleurs'))).not.toContain('/recette');   // skill de projet : absent hors du projet
  });
  test('skills qu’un plugin déclare dans plugin.json : un skill, ou un dossier de skills ; rien hors du plugin', async () => {
    const on = join(root, 'plugins', 'outil');
    put(join(on, 'skills', 'atelier', 'passation', 'SKILL.md'), '---\nname: passation\ndescription: Passer la main\n---\n');
    put(join(on, 'lot', 'tri', 'SKILL.md'), ''); put(join(root, 'plugins', 'dehors', 'SKILL.md'), '---\nname: dehors\n---\n');
    put(join(on, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'outil', skills: ['./skills/atelier/passation', './lot', '../dehors', 7] }));
    put(join(claude, 'settings.json'), JSON.stringify({ enabledPlugins: { 'outil@place': true } }));
    put(join(claude, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'outil@place': [{ installPath: on }] } }));
    const n = await names(new Commands(claude, root));
    expect(n).toEqual(expect.arrayContaining(['/outil:passation', '/outil:tri']));
    expect(n).not.toContain('/outil:dehors');
  });
  test('un nom déjà pris n\'est pas repris : l\'intégrée l\'emporte', async () => {
    put(join(claude, 'commands', 'mcp.md'), '---\ndescription: la mienne\n---\n');
    const mcp = (await new Commands(claude, root).list(cwd)).filter((c) => c.name === '/mcp');
    expect(mcp).toHaveLength(1); expect(mcp[0]!.source).toBe('builtin');
  });
  test('relue après le délai de cache', async () => {
    const c = new Commands(claude, root); expect(await names(c)).not.toContain('/neuf');
    put(join(claude, 'commands', 'neuf.md'), '');
    expect(await names(c)).not.toContain('/neuf');
    c.ttlMs = 0; c.waitMs = 60_000; expect(await names(c)).toContain('/neuf');
  });
  test('relecture qui tarde (disque saturé) : la liste précédente est servie sans attendre, la nouvelle arrive derrière', async () => {
    const c = new Commands(claude, root); expect(await names(c)).not.toContain('/neuf');
    put(join(claude, 'commands', 'neuf.md'), '');
    c.ttlMs = 0; c.waitMs = 0;                               // 0 : une relecture n'est jamais attendue quand une liste existe
    expect(await names(c)).not.toContain('/neuf');
    c.ttlMs = 60_000;                                        // seule la relecture lancée ci-dessus peut apporter /neuf
    await vi.waitFor(async () => expect(await names(c)).toContain('/neuf'), 5000);
  });
  test('deux demandes en même temps, dossier jamais lu : la même liste, complète', async () => {
    put(join(claude, 'skills', 'cadrage', 'SKILL.md'), '---\nname: cadrage\n---\n');
    const c = new Commands(claude, root), [a, b] = await Promise.all([names(c), names(c)]);
    expect(a).toContain('/cadrage'); expect(b).toEqual(a);
  });
  test('indicateurs des intégrées', async () => {
    const all = await new Commands(claude, root).list(cwd), by = (n: string) => all.find((c) => c.name === n)!;
    expect(by('/mcp')).toMatchObject({ dialog: 'bare', risky: false, forms: ['/mcp reconnect all'] });
    // Premiers arguments connus : ceux écrits tels quels dans l'aide de la commande ; liste fermée pour /fast.
    expect(by('/mcp')).toMatchObject({ choices: ['reconnect', 'enable', 'disable'], closed: false });
    expect(by('/fast')).toMatchObject({ choices: ['on', 'off'], closed: true });
    expect(by('/model')!.choices).toBeUndefined();
    expect(by('/model')).toMatchObject({ dialog: 'bare', persist: true, immediate: true });
    expect(by('/clear')).toMatchObject({ risky: true, dialog: '' });
    expect(by('/permissions').dialog).toBe('always');
  });
  test('intégrées : celles de la documentation de Claude Code, chaque nom une seule fois', async () => {
    const list = (await new Commands(claude, root).list(cwd)), n = list.map((c) => c.name);
    expect(n).toEqual(expect.arrayContaining(['/reload-plugins', '/reload-skills', '/plan', '/diff', '/goal', '/theme', '/release-notes', '/verify']));
    expect(new Set(n).size).toBe(n.length);
    for (const c of list) expect(c.name).toMatch(/^\/[a-z][a-z0-9:-]*$/);
    expect(list.filter((c) => !c.desc)).toEqual([]);
  });
  test('autre nom d’une intégrée : mêmes avertissements, renvoi au nom principal, après les noms principaux', async () => {
    const list = (await new Commands(claude, root).list(cwd)), by = (n: string) => list.find((c) => c.name === n)!;
    expect(by('/quit')).toMatchObject({ desc: 'Comme /exit', risky: true, source: 'builtin' });
    expect(by('/reset')).toMatchObject({ desc: 'Comme /clear', risky: true, args: '[nom]' });
    expect(by('/settings')).toMatchObject({ dialog: 'bare', persist: true });
    expect(by('/cost')).toMatchObject({ desc: 'Comme /usage', dialog: 'always', immediate: true });
    expect(list.indexOf(by('/quit'))).toBeGreaterThan(list.indexOf(by('/workflows')));
    expect((await new Commands(claude, root).check('/undo', cwd, false, true))?.error).toMatch(/refusée en message groupé/);
  });
});

describe('garde d\'un envoi', () => {
  const c = (): Commands => new Commands(claude, root);
  test('message ordinaire ou commande connue : rien à redire', async () => {
    expect(await c().check('bonjour', cwd, false, false)).toBeNull();
    expect(await c().check('/api/send est cassé', cwd, false, false)).toBeNull();
    expect(await c().check('/mcp reconnect all', cwd, false, false)).toBeNull();
    expect(await c().check('/clear', cwd, false, false)).toBeNull();
  });
  test('skill livré avec Claude Code, sans fichier sur le disque : connu, dans n\'importe quel dossier', async () => {
    for (const n of ['/ship', '/steward', '/simplify', '/code-review', '/loop 5m /simplify']) expect(await c().check(n, cwd, false, false)).toBeNull();
    expect(await c().check('/ship', join(root, 'home'), false, false)).toBeNull();
  });
  test('commande inconnue : refusée et nommée, admise sur demande explicite', async () => {
    expect(await c().check('/mod', cwd, false, false)).toEqual({ error: 'commande inconnue : /mod', unknownCommand: '/mod' });
    expect(await c().check('/mod', cwd, true, false)).toBeNull();
  });
  test('message groupé : ni commande à risque, ni menu', async () => {
    expect(await c().check('/mcp reconnect all', cwd, false, true)).toBeNull();
    expect(await c().check('/compact', cwd, false, true)).toBeNull();
    expect((await c().check('/clear', cwd, false, true))?.error).toMatch(/refusée en message groupé/);
    expect((await c().check('/clear', cwd, true, true))?.error).toMatch(/refusée en message groupé/);
    expect((await c().check('/mcp', cwd, false, true))?.error).toMatch(/ouvre un menu/);
    expect((await c().check('/permissions', cwd, false, true))?.error).toMatch(/ouvre un menu/);
  });
});

describe('envoi depuis la page', () => {
  const PID = 4242; let calls: { op: string; args: Record<string, unknown> }[];
  const BAR = '─'.repeat(40);
  const actions = (): Actions => {
    const a = new Actions({
      cfg: { claude },
      sf: (name: string) => join(root, name),
      openSessions: async () => [{ pid: PID, sessionId: 'sess-1', title: 'essai', status: 'idle', cwd }],
      setSeen: () => undefined,
      driver: { call: async (op: string, args: Record<string, unknown>) => { calls.push({ op, args }); return op === 'read' ? [BAR, '❯ ', BAR].join('\n') : 0; } },
    } as unknown as Dashboard);
    a.settleMs = 0; a.commands.top = root; return a;
  };
  const typed = (): unknown[] => calls.filter((x) => x.op === 'send').map((x) => x.args.line);
  beforeEach(() => { calls = []; });

  test('commande connue : tapée telle quelle', async () => {
    expect(await actions().sendFromPage(PID, '/mcp reconnect all', false, false)).toEqual({ error: null });
    expect(typed()).toEqual(['/mcp reconnect all']);
  });
  test('faute de frappe : rien n\'est tapé, la commande est nommée', async () => {
    expect(await actions().sendFromPage(PID, '/mod', false, false)).toEqual({ error: 'commande inconnue : /mod', unknownCommand: '/mod' });
    expect(calls).toEqual([]);
  });
  test('« envoyer quand même » : tapée', async () => {
    expect(await actions().sendFromPage(PID, '/pas-dans-la-liste', false, true)).toEqual({ error: null });
    expect(typed()).toEqual(['/pas-dans-la-liste']);
  });
  test('message groupé : la commande à risque est sautée, session par session', async () => {
    const r = await actions().sendMany([PID], '/clear') as { results: { error: string | null }[] };
    expect(r.results[0]!.error).toMatch(/refusée en message groupé/); expect(calls).toEqual([]);
    const ok = await actions().sendMany([PID], '/compact') as { results: { error: string | null }[] };
    expect(ok.results[0]!.error).toBeNull(); expect(typed()).toEqual(['/compact']);
  });
});

describe('raccourcis (ui.shortcuts)', () => {
  test('absents : null, ceux par défaut ; liste vide : aucun bouton', () => {
    expect(parseShortcuts(undefined)).toBeNull(); expect(parseShortcuts([])).toEqual([]);
    expect(parseUi({ ui: {} }, { home: root, localAppData: root, temp: root }).shortcuts).toBeNull();
  });
  test('une entrée sans libellé ou qui n\'est pas une commande est ignorée ; 8 au plus', () => {
    expect(parseShortcuts([{ label: 'Reconnecter', command: '/mcp reconnect all' }, { label: '', command: '/compact' }, { label: 'Texte', command: 'bonjour' }, 'x']))
      .toEqual([{ label: 'Reconnecter', command: '/mcp reconnect all', confirm: '' }]);
    expect(parseShortcuts([{ label: 'Trop', command: '/compact', text: 'bonjour' }])).toEqual([]);
    expect(parseShortcuts(Array.from({ length: 12 }, (_, i) => ({ label: 'B' + i, command: '/compact' })))).toHaveLength(8);
  });
});

describe('raccourcis : un message tout fait (clé text)', () => {
  test('une ligne, envoyée telle quelle', () => {
    expect(parseShortcuts([{ label: 'Merge', text: ' merge la PR\nquand c’est vert ', confirm: 'Sûr ?' }])).toEqual([{ label: 'Merge', command: 'merge la PR quand c’est vert', confirm: 'Sûr ?' }]);
    expect(parseShortcuts([{ label: 'Long', text: 'x'.repeat(500) }])![0]!.command).toHaveLength(400);
  });
  test('jamais une commande, une ligne de shell ni une note de mémoire : ignoré', () => {
    for (const text of ['/clear', '!git push', '  ! git push', '#retiens', '', '   ', 5]) expect(parseShortcuts([{ label: 'B', text }])).toEqual([]);
  });
});

describe('amorces de « Nouvelle session » (newSession.starters)', () => {
  const env = () => ({ home: root, localAppData: root, temp: root });
  test('absentes : null, celle par défaut ; liste vide : aucun bouton', () => {
    expect(parseStarters(undefined)).toBeNull(); expect(parseStarters([])).toEqual([]);
    expect(loadSettings(join(root, 'absent.json'), env()).newStarters).toBeNull();
    expect(defaultStarters().map((s) => s.command)).toEqual(['/grill-with-docs']);
  });
  test('un nom de commande sans argument ; entrée sans libellé, en double ou mal formée ignorée ; 8 au plus', () => {
    expect(parseStarters([{ label: 'Revue', command: '/code-review', hint: 'relit le diff' }, { label: 'Plugin', command: '/outil:revue' }, { label: '', command: '/x' },
      { label: 'Arguments', command: '/revue tout' }, { label: 'Texte', command: 'bonjour' }, { label: 'Double', command: '/code-review' }, 'x']))
      .toEqual([{ label: 'Revue', command: '/code-review', hint: 'relit le diff' }, { label: 'Plugin', command: '/outil:revue', hint: '' }]);
    expect(parseStarters(Array.from({ length: 12 }, (_, i) => ({ label: 'B' + i, command: '/c' + i })))).toHaveLength(8);
  });
  test('options : un groupe de valeurs par option, chacune un morceau de texte ; bornes et entrées mal formées', () => {
    const depth = { label: 'Profondeur', default: 'standard', choices: [{ label: 'minimal', text: '--depth  minimal' }, { label: 'standard', text: '--depth standard' }] };
    expect(parseStarters([{ label: 'Flux', command: '/flux', options: [depth, { label: 'Périmètre', default: 'inconnu', choices: [{ label: 'auto', text: '' }, { label: 'correctif', text: '--scope bugfix' }] }] }]))
      .toEqual([{ label: 'Flux', command: '/flux', hint: '', options: [
        { label: 'Profondeur', default: 'standard', choices: [{ label: 'minimal', text: '--depth minimal' }, { label: 'standard', text: '--depth standard' }] },
        { label: 'Périmètre', choices: [{ label: 'auto', text: '' }, { label: 'correctif', text: '--scope bugfix' }] }] }]);
    // Valeur sans libellé, libellé ou texte en double, texte absent (= vide) ; option sans libellé ou sans valeur : écartée.
    expect(parseStarterOptions([{ label: 'A', choices: [{ label: 'un', text: 'x' }, { label: '', text: 'y' }, { label: 'un', text: 'z' }, { label: 'deux', text: 'x' }, { label: 'rien' }, { label: 'vide', text: '' }, 'x'] },
      { label: '', choices: [{ label: 'un', text: 'x' }] }, { label: 'Sans valeur', choices: [] }, { label: 'Sans liste' }, 3]))
      .toEqual([{ label: 'A', choices: [{ label: 'un', text: 'x' }, { label: 'rien', text: '' }] }]);
    expect(parseStarterOptions('x')).toEqual([]);
    const many = Array.from({ length: 9 }, (_, i) => ({ label: 'O' + i, choices: Array.from({ length: 12 }, (_, k) => ({ label: 'v' + k, text: '--o' + i + ' ' + k })) }));
    const kept = parseStarterOptions(many);
    expect(kept).toHaveLength(6); expect(kept[0]!.choices).toHaveLength(8);
    expect(parseStarters([{ label: 'Flux', command: '/flux', options: [] }])).toEqual([{ label: 'Flux', command: '/flux', hint: '' }]);
  });
  test('config.json → réglages', () => {
    const f = join(root, 'amorces.json'); put(f, JSON.stringify({ newSession: { starters: [{ label: 'Revue', command: '/code-review' }] } }));
    expect(loadSettings(f, env()).newStarters).toEqual([{ label: 'Revue', command: '/code-review', hint: '' }]);
  });
});
