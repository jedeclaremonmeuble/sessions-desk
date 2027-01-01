// Modules optionnels (src/modules.ts) : éteints par défaut, allumés par le seul fichier de configuration.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { parseArgs } from '../src/config.ts';
import { runLauncherOrder } from '../src/launcher.ts';
import { DEFAULT_MODELS, DEFAULT_QUOTA, expandPath, loadModules, loadSettings, modulesView, moduleWarnings, NO_MODULES, NO_UI, parseDelays, parseModels, parseModules, parseQuotaLevels, parseTagVocab, parseEditor, parseTailscale, parseUi, ticketPattern } from '../src/modules.ts';
import { readClaudeUsage, readUsageRaw } from '../src/usage.ts';

const env = { home: 'C:\\Users\\moi', localAppData: 'C:\\Users\\moi\\AppData\\Local', temp: 'C:\\Temp' };
const dir = mkdtempSync(join(tmpdir(), 'sd-modules-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('fichier de configuration', () => {
  test('absent, illisible ou sans « modules » : tout est éteint', () => {
    expect(loadModules(join(dir, 'absent.json'), env)).toEqual(NO_MODULES);
    const bad = join(dir, 'bad.json'); writeFileSync(bad, '{ pas du json');
    expect(loadModules(bad, env)).toEqual(NO_MODULES);
    for (const raw of [null, 3, [], {}, { modules: null }, { modules: [] }, { modules: {} }]) expect(parseModules(raw, env)).toEqual(NO_MODULES);
    expect(modulesView(NO_MODULES)).toEqual({ launcher: false, teams: false, notion: false, tickets: false, quota: false, automations: false, deployments: false, gestures: false, workflows: false, team: false, environments: false, aidlc: false, flags: false, risk: false, tracking: false, events: false, push: false, connections: false, search: false, prompts: false, datadog: false, presence: false, headless: false });
  });

  test('le lanceur d’un autre poste : host seul nomme ce poste, rien ne s’allume ici', () => {
    const far = parseModules({ modules: { launcher: { host: ' Fixe ' } } }, env);
    expect(far.launcher).toBeNull(); expect(far.launcherHost).toBe('fixe');
    expect(modulesView(far).launcher).toBe(true);
    // root présent : le lanceur est ici, host est ignoré. Un nom qui n'est pas celui d'un poste : rien.
    const here = parseModules({ modules: { launcher: { root: 'C:\\lanceur', host: 'fixe' } } }, env);
    expect(here.launcher?.root).toBe('C:\\lanceur'); expect(here.launcherHost).toBeNull();
    for (const host of ['', 'un poste', 'a/b', '-x', 3, null]) { const m = parseModules({ modules: { launcher: { host } } }, env); expect(m.launcherHost, String(host)).toBeNull(); expect(modulesView(m).launcher).toBe(false); }
    // Ce poste-là doit être un de ceux qu'on lit : nommé dans peers, ou découvert.
    expect(moduleWarnings(far, { peers: [], peerDiscovery: false })[0]).toMatch(/^modules\.launcher\.host : le poste « fixe »/);
    expect(moduleWarnings(far, { peers: ['fixe'], peerDiscovery: false })).toEqual([]);
    expect(moduleWarnings(far, { peers: [], peerDiscovery: true })).toEqual([]);
    const f = join(dir, 'ailleurs.json');
    writeFileSync(f, JSON.stringify({ modules: { launcher: { host: 'fixe' } }, peers: ['fixe'] }));
    expect(loadSettings(f, env).warnings).toEqual([]);
    writeFileSync(f, JSON.stringify({ modules: { launcher: { host: 'fixe' } } }));
    expect(loadSettings(f, env).warnings).toHaveLength(1);
  });

  test('un module complet s\'allume, avec ses chemins développés (BOM admis)', () => {
    const f = join(dir, 'ok.json');
    writeFileSync(f, '\ufeff' + JSON.stringify({ modules: { launcher: { root: '%LOCALAPPDATA%\\orchestrateur', cli: '~\\outils\\cli.py' }, teams: { enabled: true },
      tickets: { pattern: 'ABC-\\d{4}' }, quota: { file: '%localappdata%\\orchestrateur\\usage.json' }, deployments: { file: '~\\releve.json' }, gestures: { file: '~\\gestes.jsonl' }, workflows: { repos: ['moi/appli'] }, environments: { command: ['node', 'C:\\outils\\env.mjs'] }, aidlc: { enabled: true }, flags: { command: ['python', 'flags.py'] }, tracking: { command: ['python', 'suivi.py'] } } }));
    const m = loadModules(f, env);
    expect(m).toEqual({ launcher: { root: 'C:\\Users\\moi\\AppData\\Local\\orchestrateur', cli: 'C:\\Users\\moi\\outils\\cli.py', python: 'python', cardsApi: '', abandonReasons: [], takeoverNote: '', hiddenRequesters: [] }, launcherHost: null, teams: true, teamsDetach: false, notion: false, logos: {},
      tickets: { pattern: 'ABC-\\d{4}', ref: 'ABC-{id}', url: '', label: '', lookup: [], done: [] }, quota: { file: 'C:\\Users\\moi\\AppData\\Local\\orchestrateur\\usage.json' }, automations: [], deployments: { file: 'C:\\Users\\moi\\releve.json' }, gestures: { file: 'C:\\Users\\moi\\gestes.jsonl' }, workflows: { repos: ['moi/appli'] }, team: null, environments: { command: ['node', 'C:\\outils\\env.mjs'], everyMinutes: 5, release: null }, aidlc: { command: [], everySeconds: 0 }, flags: { command: ['python', 'flags.py'], everyMinutes: 5 }, risk: null, tracking: { command: ['python', 'suivi.py'], everyMinutes: 10 }, events: [], push: null, connections: [], search: null, prompts: null, datadog: null, presence: null, headless: null });
    expect(modulesView(m)).toEqual({ launcher: true, teams: true, notion: false, tickets: true, quota: true, automations: false, deployments: true, gestures: true, workflows: true, team: false, environments: true, aidlc: true, flags: true, risk: false, tracking: true, events: false, push: false, connections: false, search: false, prompts: false, datadog: false, presence: false, headless: false });
  });

  test('un module mal décrit reste éteint, sans éteindre les autres', () => {
    const m = parseModules({ modules: { launcher: { root: 'relatif\\dossier' }, teams: { enabled: 'oui' }, tickets: { pattern: '(' }, quota: { file: 'C:\\q.json' }, deployments: { file: 'relatif.json' }, workflows: { repos: ['pas un dépôt', '-x/y'] }, environments: { command: 'node env.mjs' }, aidlc: { enabled: 'oui' }, flags: { command: 'python flags.py' }, tracking: { command: 'python suivi.py' } } }, env);
    expect(m).toEqual({ launcher: null, launcherHost: null, teams: false, teamsDetach: false, notion: false, logos: {}, tickets: null, quota: { file: 'C:\\q.json' }, automations: [], deployments: null, gestures: null, workflows: null, team: null, environments: null, aidlc: null, flags: null, risk: null, tracking: null, events: [], push: null, connections: [], search: null, prompts: null, datadog: null, presence: null, headless: null });
    // Lanceur sans commande : la vue marche, les ordres disent pourquoi ils ne partent pas.
    expect(parseModules({ modules: { launcher: { root: 'C:\\l', python: ' py ' } } }, env).launcher).toEqual({ root: 'C:\\l', cli: '', python: 'py', cardsApi: '', abandonReasons: [], takeoverNote: '', hiddenRequesters: [] });
  });

  test('motifs d\'abandon : textes non vides, sans doublon, 20 au plus', () => {
    const l = (abandonReasons: unknown) => parseModules({ modules: { launcher: { root: 'C:\\l', abandonReasons } } }, env).launcher?.abandonReasons;
    expect(l(['  Doublon ', '', 'Doublon', 42, 'Plus d’actualité'])).toEqual(['Doublon', 'Plus d’actualité']);
    expect(l('Doublon')).toEqual([]);
    expect(l(Array.from({ length: 30 }, (_, i) => 'motif ' + i))).toHaveLength(20);
    expect(l(['x'.repeat(600)])![0]).toHaveLength(500);
  });

  test('demandeurs masqués : noms non vides, sans doublon, 50 au plus', () => {
    const l = (hiddenRequesters: unknown) => parseModules({ modules: { launcher: { root: 'C:\\l', hiddenRequesters } } }, env).launcher?.hiddenRequesters;
    expect(l([' MARTIN Camille ', '', 'MARTIN Camille', 42])).toEqual(['MARTIN Camille']);
    for (const bad of [undefined, null, 'MARTIN Camille']) expect(l(bad)).toEqual([]);
    expect(l(Array.from({ length: 60 }, (_, i) => 'personne ' + i))).toHaveLength(50);
  });

  test('note de reprise : un texte, rogné, 2000 caractères au plus', () => {
    const l = (takeoverNote: unknown) => parseModules({ modules: { launcher: { root: 'C:\\l', takeoverNote } } }, env).launcher?.takeoverNote;
    expect(l('  Rends compte sur HD-{hd}.  ')).toBe('Rends compte sur HD-{hd}.');
    for (const bad of [undefined, null, 42, ['x'], '   ']) expect(l(bad)).toBe('');
    expect(l('x'.repeat(2500))).toHaveLength(2000);
  });

  test('motif de ticket : refusé s\'il ne compile pas ou accepte le vide', () => {
    expect(ticketPattern('HD-\\d{6}')).toBe('HD-\\d{6}');
    for (const v of ['', '(', '\\d*', 'x?', 12, null, 'a'.repeat(201)]) expect(ticketPattern(v)).toBeNull();
  });

  test('chemins : ~ et les trois variables, rien d\'autre', () => {
    expect(expandPath('~', env)).toBe('C:\\Users\\moi');
    expect(expandPath('~/x', env)).toBe(join('C:\\Users\\moi', 'x'));
    expect(expandPath('%TEMP%\\a', env)).toBe('C:\\Temp\\a');
    expect(expandPath('%PATH%\\a', env)).toBe('%PATH%\\a');
    expect(expandPath('C:\\~\\a', env)).toBe('C:\\~\\a');
  });
});

describe('réglages d\'affichage du poste (ui)', () => {
  test('absents ou mal décrits : rien n\'est affiché de plus', () => {
    expect(parseUi({}, env)).toEqual(NO_UI);
    expect(parseUi({ ui: { pathPrefix: 'relatif', prUrl: 'javascript:alert(1)' } }, env)).toEqual(NO_UI);
    expect(loadSettings(join(dir, 'absent.json'), env)).toEqual({ modules: NO_MODULES, ui: NO_UI, claudeArgs: '', editor: null, delays: {}, tagVocab: { domaines: [], outils: [], themes: [] }, autoLaunch: { suggestions: [], afterSeconds: 20 }, autoClose: { enabled: false, afterMinutes: 30, outsideWorktreeAfterMinutes: null }, autoReopen: { enabled: false, afterSeconds: 30, max: 15 }, autoRestart: { enabled: false, idleMinutes: 120, everyDays: 3, hours: null }, newFolders: [], newAccounts: [], newStarters: null, peers: [], peerDiscovery: false, autoAccountCopy: false, error: null, warnings: [] });
  });
  test('seules des adresses http(s) et un chemin absolu sont gardés', () => {
    expect(parseUi({ ui: { pathPrefix: '%USERPROFILE%\\code', prUrl: 'https://github.com/o/r/pull/' } }, env))
      .toEqual({ pathPrefix: 'C:\\Users\\moi\\code', prUrl: 'https://github.com/o/r/pull/', language: '', models: [...DEFAULT_MODELS], quota: { ...DEFAULT_QUOTA }, vitals: { commitWarnGb: 12, commitAlertGb: 8, diskWarnGb: 20, diskAlertGb: 15 }, context: { warn: 150_000, alert: 300_000 }, shortcuts: null, mcpHidden: [], mcpLogos: [], autoSubmitAnswers: false, accounts: [] });
    expect(parseUi({ ui: { prUrl: 'https://x/"onmouseover="y' } }, env).prUrl).toBe('');
  });
  test('ui.autoSubmitAnswers : seul true l’allume', () => {
    for (const v of [undefined, false, 'true', 1, null]) expect(parseUi({ ui: { autoSubmitAnswers: v } }, env).autoSubmitAnswers).toBe(false);
    expect(parseUi({ ui: { autoSubmitAnswers: true } }, env).autoSubmitAnswers).toBe(true);
  });
  test('seuils du contexte (ui.context) : gardés s’ils sont valables, sinon 150k / 300k', () => {
    expect(parseUi({ ui: { context: { warn: 100_000, alert: 200_000 } } }, env).context).toEqual({ warn: 100_000, alert: 200_000 });
    expect(parseUi({ ui: { context: { warn: 300_000, alert: 200_000 } } }, env).context).toEqual({ warn: 150_000, alert: 300_000 });
  });
  test('coût des modèles : la table du poste remplace la table par défaut', () => {
    expect(NO_UI.models.find(m => m.match === 'fable')!.cost).toBeGreaterThan(NO_UI.models.find(m => m.match === 'opus')!.cost);
    expect(parseUi({ ui: { models: [{ match: ' Claude-Opus-5-5 ', cost: 1 }, { match: 'fable', label: 'Fable', cost: '3', note: 'n' }] } }, env).models)
      .toEqual([{ match: 'claude-opus-5-5', label: 'claude-opus-5-5', cost: 1, note: '', offer: true }, { match: 'fable', label: 'Fable', cost: 3, note: 'n', offer: true }]);
  });
  test('coût des modèles mal décrit : entrée ignorée, liste vide ⇒ table par défaut', () => {
    expect(parseModels([{ match: '', cost: 1 }, { match: 'x', cost: 0 }, { match: 'y', cost: -2 }, 'z', null])).toEqual([...DEFAULT_MODELS]);
    expect(parseModels([{ match: 'x', cost: 'abc' }, { match: 'ok', cost: 0.5 }])).toEqual([{ match: 'ok', label: 'ok', cost: 0.5, note: '', offer: true }]);
    expect(parseModels([{ match: 'mythos', cost: 2, offer: false }])[0]!.offer).toBe(false);
    expect(parseModels('opus')).toEqual([...DEFAULT_MODELS]);
  });
});

describe('fichier illisible, vocabulaire des tags', () => {
  test('JSON invalide : tout éteint, et l’erreur est dite avec le fichier', () => {
    const f = join(dir, 'casse.json'); writeFileSync(f, '{ "modules": { "teams": { "enabled": true } }, }');
    const s = loadSettings(f, env);
    expect(s.modules).toEqual(NO_MODULES); expect(s.error).toContain(f);
    expect(parseArgs(['--config', f], { USERPROFILE: dir, LOCALAPPDATA: join(dir, 'lad'), TEMP: dir }).configError).toContain(f);
  });
  test('vocabulaire : domaines (sans « Autre »), outils et thèmes de la section tagger', () => {
    expect(parseTagVocab({ tagger: { domains: ['Compta', 'Autre', 3], tools: [{ v: 'infra', re: [] }, { re: [] }] } })).toEqual({ domaines: ['Compta'], outils: ['infra'], themes: [] });
    expect(parseTagVocab({ tagger: { themes: ['Outillage', { v: ' Offre  premium ', desc: 'x' }, { desc: 'sans nom' }, '', 3] } }).themes).toEqual(['Outillage', 'Offre premium']);
    expect(parseTagVocab({})).toEqual({ domaines: [], outils: [], themes: [] });
  });
});

describe('autres réglages du poste (quota, délais, Tailscale)', () => {
  test('seuils du quota : entiers 1-100 et warn < alert, sinon 75 / 90', () => {
    expect(parseQuotaLevels(undefined)).toEqual({ warn: 75, alert: 90 });
    expect(parseQuotaLevels({ warn: 60, alert: 85 })).toEqual({ warn: 60, alert: 85 });
    expect(parseQuotaLevels({ alert: 95 })).toEqual({ warn: 75, alert: 95 });
    expect(parseQuotaLevels({ warn: 90, alert: 80 })).toEqual({ warn: 75, alert: 90 });
    expect(parseQuotaLevels({ warn: 0.5, alert: 200 })).toEqual({ warn: 75, alert: 90 });
  });
  test('délais : seules les valeurs valides sont gardées', () => {
    expect(parseDelays({})).toEqual({});
    expect(parseDelays({ delays: { notifyAfterSeconds: 30, notifyDoneAfterMinutes: -1, closedDays: '7' } })).toEqual({ notifyAfterSeconds: 30 });
  });
  test('Tailscale : chemin absolu, "" pour couper, autre chose ignoré', () => {
    expect(parseTailscale({ tailscaleExe: '%LOCALAPPDATA%\\ts\\tailscale.exe' }, env)).toBe(join(env.localAppData, 'ts', 'tailscale.exe'));
    expect(parseTailscale({ tailscaleExe: '' }, env)).toBe('');
    expect(parseTailscale({ tailscaleExe: 'relatif.exe' }, env)).toBeUndefined();
    expect(parseTailscale({}, env)).toBeUndefined();
    // editor : un programme par son chemin absolu, puis ses arguments ; tout le reste est ignoré (pas de bouton).
    expect(parseEditor({ editor: ['%LOCALAPPDATA%\\vs\\Code.exe', '--goto', '{path}'] }, env)).toEqual([join(env.localAppData, 'vs', 'Code.exe'), '--goto', '{path}']);
    for (const bad of [undefined, 'C:\\Code.exe', [], ['code'], ['C:\\Code.exe', 3], ['C:\\Code.exe', ''], ['C:\\Code.exe', 'a\nb'], ['C:\\Code.exe', 'x'.repeat(401)], Array.from({ length: 13 }, () => 'C:\\Code.exe')])
      expect(parseEditor({ editor: bad }, env), JSON.stringify(bad)).toBeNull();
  });
  test('config.json alimente les délais et Tailscale ; la ligne de commande passe avant', () => {
    const f = join(dir, 'cfg-delays.json');
    writeFileSync(f, JSON.stringify({ delays: { notifyAfterSeconds: 40, closedDays: 30 }, tailscaleExe: '' }));
    const e = { USERPROFILE: dir, LOCALAPPDATA: join(dir, 'lad'), TEMP: dir };
    const c = parseArgs(['--config', f], e);
    expect([c.notifyAfterSeconds, c.notifyDoneAfterMinutes, c.closedDays, c.tailscaleExe]).toEqual([40, 3, 30, '']);
    const c2 = parseArgs(['--config', f, '--notify-after', '5', '--tailscale', 'X:\\t.exe'], e);
    expect([c2.notifyAfterSeconds, c2.tailscaleExe]).toEqual([5, 'X:\\t.exe']);
  });
});

describe('serveur sans aucun module', () => {
  const cfg = parseArgs(['--config', join(dir, 'absent.json')], { USERPROFILE: dir, LOCALAPPDATA: join(dir, 'lad'), TEMP: dir });

  test('teams.detachNewSubject : éteint par défaut, et sans le module', () => {
    const on = (teams: unknown): boolean => parseModules({ modules: { teams } }, env).teamsDetach;
    expect(on({ enabled: true })).toBe(false); expect(on({ enabled: true, detachNewSubject: 'oui' })).toBe(false);
    expect(on({ enabled: true, detachNewSubject: true })).toBe(true); expect(on({ enabled: false, detachNewSubject: true })).toBe(false);
  });

  test('--config, puis SD_CONFIG, puis ~/.claude/sessions-desk/config.json', () => {
    expect(cfg.modules).toEqual(NO_MODULES);
    const f = join(dir, 'env.json'); writeFileSync(f, JSON.stringify({ modules: { teams: { enabled: true } } }));
    expect(parseArgs([], { USERPROFILE: dir, SD_CONFIG: f }).modules.teams).toBe(true);
    expect(parseArgs(['--config', join(dir, 'absent.json')], { USERPROFILE: dir, SD_CONFIG: f }).modules.teams).toBe(false);
  });

  test('quota : aucun relevé lu', () => {
    expect(readClaudeUsage(cfg)).toEqual([]);
    expect(readUsageRaw(cfg)).toBeUndefined();
  });

  test('ordre au lanceur : refusé tant qu\'aucune commande n\'est configurée', async () => {
    expect(await runLauncherOrder({ hd: '1', order: 'go' }, {})).toEqual({ error: 'commande du lanceur non configurée (modules.launcher.cli)' });
    expect((await runLauncherOrder({ hd: '1', order: 'go' }, {}, { cli: join(dir, 'absent.py'), python: 'python' })).error).toMatch(/^commande du lanceur introuvable/);
    expect(await runLauncherOrder({ hd: '1', order: 'merge' }, {})).toEqual({ error: 'demande invalide' });
  });
});

describe('vocabulaire des tags : publié par l\'étiqueteur, lu par le serveur', () => {
  test('_vocab.json à côté des tags, filtré ; illisible ou absent ⇒ fichier de règles voisin', async () => {
    const { loadVocab } = await import('../src/state.ts');
    const tags = join(dir, 'session-tags'); const { mkdirSync } = await import('node:fs'); mkdirSync(tags, { recursive: true });
    writeFileSync(join(tags, '_vocab.json'), JSON.stringify({ domaines: ['Compta', '', 3, 'x'.repeat(61)], outils: ['cli'] }));
    expect(loadVocab(tags)).toEqual({ domaines: ['Compta'], outils: ['cli'], themes: [] });
    // Un étiqueteur d'avant les thèmes ne les publie pas : ceux du fichier de configuration valent.
    expect(loadVocab(tags, { domaines: [], outils: [], themes: ['Outillage'] }).themes).toEqual(['Outillage']);
    writeFileSync(join(tags, '_vocab.json'), JSON.stringify({ domaines: [], outils: [], themes: ['Compta'] }));
    expect(loadVocab(tags, { domaines: [], outils: [], themes: ['Outillage'] }).themes).toEqual(['Compta']);
    writeFileSync(join(tags, '_vocab.json'), '{ pas du json');
    expect(loadVocab(tags)).toEqual(loadVocab());
    expect(loadVocab(join(dir, 'absent'))).toEqual(loadVocab());
  });
});

describe('module notion', () => {
  const env = { home: 'C:\Users\moi', localAppData: 'C:\Users\moi\AppData\Local', temp: 'C:\Temp' };
  test('allumé par `enabled`, avec son logo ; éteint sinon', () => {
    const m = parseModules({ modules: { notion: { enabled: true, logo: 'N' } } }, env);
    expect(m.notion).toBe(true); expect(m.logos).toEqual({ notion: 'N' }); expect(modulesView(m).notion).toBe(true);
    for (const v of [{}, { enabled: 'oui' }, null, [], { logo: 'N' }]) { const o = parseModules({ modules: { notion: v } }, env); expect(o.notion).toBe(false); expect(o.logos).toEqual({}); }
  });
});
