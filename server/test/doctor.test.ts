// Bilan du poste (scripts/doctor.ts) : les décisions, puis la commande sur un profil jetable.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, test } from 'vitest';
import { NO_MODULES, type Modules } from '../src/modules.ts';
import { hookUrl } from '../scripts/install-hook.ts';
import {
  BIG_JOURNAL_BYTES, configCheck, count, deployChecks, driverChecks, findOnPath, hookCheck, moduleChecks, nodeCheck, searchCheck, parseDecision, parseTasks,
  render, serverCheck, skillCheck, stateChecks, toolChecks, type Check, type DeployFacts, type Section, type ToolFacts,
} from '../scripts/doctor.ts';

const SCRIPT = fileURLToPath(new URL('../scripts/doctor.ts', import.meta.url));
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const tmp = (): string => { const d = mkdtempSync(join(tmpdir(), 'sd-doctor-')); dirs.push(d); return d; };
const levels = (checks: Check[]): string[] => checks.map((c) => c.level);
const one = (checks: Check[], rx: RegExp): Check => { const c = checks.find((x) => rx.test(x.text)); if (!c) throw new Error(`aucun contrôle ne correspond à ${rx}`); return c; };

describe('doctor : environnement', () => {
  test('Node 22.18 au moins', () => {
    expect(nodeCheck('v22.18.0').level).toBe('ok');
    expect(nodeCheck('v24.1.0').level).toBe('ok');
    expect(nodeCheck('v22.17.9').level).toBe('error');
    expect(nodeCheck('v20.19.0').level).toBe('error');
  });

  test('un programme se cherche dans le PATH, avec PATHEXT sous Windows', () => {
    const d = tmp(); writeFileSync(join(d, 'outil.cmd'), ''); writeFileSync(join(d, 'nu'), ''); mkdirSync(join(d, 'dossier'));
    expect(findOnPath('outil', { PATH: d, PATHEXT: '.EXE;.CMD' }, 'win32')?.toLowerCase()).toBe(join(d, 'outil.cmd').toLowerCase());
    expect(findOnPath('nu', { PATH: d }, 'linux')).toBe(join(d, 'nu'));
    expect(findOnPath('dossier', { PATH: d }, 'linux')).toBeNull();
    expect(findOnPath('absent', { PATH: d, PATHEXT: '.EXE;.CMD' }, 'win32')).toBeNull();
    expect(findOnPath(join(d, 'nu'), { PATH: '' }, 'linux')).toBe(join(d, 'nu'));
    expect(findOnPath(join(d, 'absent'), { PATH: d }, 'linux')).toBeNull();
  });

  const tools = (over: Partial<ToolFacts> & { missing?: string[] }): Check[] =>
    toolChecks({ platform: 'win32', has: (n) => !(over.missing ?? []).includes(n), ghAuth: true, tailscaleExe: 'tailscale', ...over });

  test('tout est là : aucune ligne en défaut', () => {
    expect(new Set(levels(tools({})))).toEqual(new Set(['ok']));
  });

  test('gh absent est une information, gh sans jeton un avertissement', () => {
    expect(one(tools({ missing: ['gh'], ghAuth: null }), /^gh/).level).toBe('info');
    const c = one(tools({ ghAuth: false }), /^gh/);
    expect(c.level).toBe('warn'); expect(c.fix).toBe('gh auth login');
  });

  test('hors de Windows : tmux est exigé, ni Windows Terminal ni pwsh ne sont cherchés', () => {
    const c = tools({ platform: 'linux', missing: ['tmux', 'wt', 'pwsh'] });
    expect(one(c, /^tmux/).level).toBe('error');
    expect(c.some((x) => /Windows Terminal|PowerShell/.test(x.text))).toBe(false);
  });

  test('Tailscale coupé par le réglage ou absent : une information, jamais un défaut', () => {
    expect(one(tools({ tailscaleExe: '' }), /^Tailscale/).level).toBe('info');
    expect(one(tools({ missing: ['tailscale'] }), /^Tailscale/).level).toBe('info');
  });
});

describe('doctor : configuration et serveur', () => {
  test('fichier absent, illisible, hors schéma, conforme', () => {
    const f = { file: 'config.json', exists: true, error: null, warnings: [] };
    expect(configCheck({ ...f, exists: false }).level).toBe('info');
    expect(configCheck({ ...f, error: 'Unexpected token' }).level).toBe('error');
    const w = configCheck({ ...f, warnings: ['ui.inconnu : clé inconnue'] });
    expect(w.level).toBe('warn'); expect(w.details).toEqual(['ui.inconnu : clé inconnue']);
    expect(configCheck(f).level).toBe('ok');
  });

  test('ping : répond, boucle arrêtée, personne, autre programme', () => {
    expect(serverCheck({ status: 200, body: { ok: true } }, 8765).level).toBe('ok');
    const stale = serverCheck({ status: 503, body: { ok: false, stale: 42, step: 'git' } }, 8765);
    expect(stale.level).toBe('error'); expect(stale.text).toContain('42 s'); expect(stale.text).toContain('« git »');
    expect(serverCheck(null, 8765).level).toBe('warn');
    expect(serverCheck({ status: 404, body: null }, 8765).level).toBe('warn');
  });

  test('pilote : sans copie déployée, celui du clone est exigé', () => {
    expect(levels(driverChecks({ cloneExe: 'c.exe', cloneHas: true, deployedExe: null, deployedHas: false }))).toEqual(['ok']);
    expect(levels(driverChecks({ cloneExe: 'c.exe', cloneHas: false, deployedExe: null, deployedHas: false }))).toEqual(['error']);
  });

  test('pilote : avec une copie déployée, c\'est le sien qui compte', () => {
    expect(levels(driverChecks({ cloneExe: 'c.exe', cloneHas: false, deployedExe: 'd.exe', deployedHas: true }))).toEqual(['ok', 'info']);
    expect(levels(driverChecks({ cloneExe: 'c.exe', cloneHas: true, deployedExe: 'd.exe', deployedHas: false }))).toEqual(['error', 'ok']);
  });
});

describe('doctor : Claude Code', () => {
  const url = hookUrl(8765);
  test('hooks posés, l’un absent, absents, vers un autre port, fichier illisible', () => {
    const h = { hooks: [{ type: 'http', url, timeout: 2 }] };
    const posed = JSON.stringify({ hooks: { Stop: [h], Interrupt: [h] } });
    expect(hookCheck(posed, url, 's.json').level).toBe('ok');
    expect(hookCheck(JSON.stringify({ hooks: { Stop: [h] } }), url, 's.json').level).toBe('info');
    expect(hookCheck(null, url, 's.json').level).toBe('info');
    expect(hookCheck('{}', url, 's.json').level).toBe('info');
    expect(hookCheck(posed, hookUrl(8767), 's.json').level).toBe('info');
    expect(hookCheck('{ pas du json', url, 's.json').level).toBe('warn');
  });

  test('skill : absente, à jour, périmée, incomplète', () => {
    const src = tmp(), dir = tmp();
    writeFileSync(join(src, 'a.md'), 'A'); writeFileSync(join(src, 'b.ts'), 'B');
    const files = { 'a.md': join(src, 'a.md'), 'b.ts': join(src, 'b.ts') };
    expect(skillCheck(dir, files).level).toBe('info');
    writeFileSync(join(dir, 'a.md'), 'A'); writeFileSync(join(dir, 'b.ts'), 'B');
    expect(skillCheck(dir, files).level).toBe('ok');
    writeFileSync(join(dir, 'b.ts'), 'ancien');
    const stale = skillCheck(dir, files);
    expect(stale.level).toBe('warn'); expect(stale.text).toContain('b.ts'); expect(stale.text).not.toContain('a.md');
    rmSync(join(dir, 'b.ts'));
    expect(skillCheck(dir, files).text).toContain('incomplète');
  });

  const state = { claudeDir: 'C:\\profil\\.claude', hasClaude: true, hasProjects: true, stateWritable: true, journals: [], configBackups: 0 };
  test('dossier d\'état : en ordre, pas encore créé, écriture refusée', () => {
    expect(levels(stateChecks(state))).toEqual(['ok', 'ok']);
    expect(levels(stateChecks({ ...state, stateWritable: null }))).toEqual(['ok', 'info']);
    expect(levels(stateChecks({ ...state, stateWritable: false }))).toEqual(['ok', 'error']);
  });

  test('sans ~/.claude, rien d\'autre n\'est regardé', () => {
    expect(levels(stateChecks({ ...state, hasClaude: false, hasProjects: false, stateWritable: null }))).toEqual(['error']);
  });

  test('seuls les gros journaux et les sauvegardes en nombre sont signalés', () => {
    const c = stateChecks({ ...state, journals: [{ name: 'petit.jsonl', size: 1000 }, { name: 'gros.jsonl', size: BIG_JOURNAL_BYTES + 1 }], configBackups: 31 });
    expect(levels(c)).toEqual(['ok', 'ok', 'warn', 'info']);
    expect(c[2]!.text).toContain('gros.jsonl');
  });
});

describe('doctor : déploiement', () => {
  const NOW = Date.parse('2026-01-10T12:00:00');
  const DOG = 'sessions-desk - Node 8765 (watchdog)', AUTO = 'sessions-desk - mise à jour automatique';
  const facts = (over: Partial<DeployFacts>): DeployFacts => ({
    port: 8765, runDir: 'C:\\data\\node-8765', deployed: { version: '0.1.10', commit: 'a'.repeat(40), deployedAt: null }, behind: 0, target: 'origin/deploy/green',
    tasks: [{ name: DOG, state: 'Ready' }, { name: AUTO, state: 'Ready' }], decision: '2026-01-10T11:55:00\nnone : déjà sur la dernière version\n', now: NOW, ...over,
  });

  test('tout est en ordre', () => {
    expect(levels(deployChecks(facts({})))).toEqual(['ok', 'ok', 'ok']);
  });

  test('pas de copie déployée : une information, rien d\'autre', () => {
    const c = deployChecks(facts({ deployed: null }));
    expect(levels(c)).toEqual(['info']); expect(c[0]!.fix).toContain('Install-NodeWatchdog.ps1 -Port 8765 -Primary');
  });

  test('copie en retard sur la dernière version verte', () => {
    const c = deployChecks(facts({ behind: 3 }))[0]!;
    expect(c.level).toBe('warn'); expect(c.text).toContain('3 commit(s) derrière origin/deploy/green');
  });

  test('retard illisible : une information', () => {
    expect(deployChecks(facts({ behind: null }))[0]!.level).toBe('info');
  });

  test('chien de garde absent ou désactivé', () => {
    expect(deployChecks(facts({ tasks: [{ name: AUTO, state: 'Ready' }] }))[1]!.level).toBe('warn');
    expect(deployChecks(facts({ tasks: [{ name: DOG, state: 'Disabled' }, { name: AUTO, state: 'Ready' }] }))[1]!.level).toBe('warn');
    // La tâche d'un autre port ne compte pas pour celui-ci.
    expect(deployChecks(facts({ tasks: [{ name: 'sessions-desk - Node 8767 (watchdog)', state: 'Ready' }] }))[1]!.level).toBe('warn');
  });

  test('tâches illisibles : ni chien de garde ni mise à jour ne sont jugés', () => {
    expect(levels(deployChecks(facts({ tasks: null })))).toEqual(['ok', 'info']);
  });

  test('mise à jour automatique : non installée, sans décision, échec, refus, passe ancienne', () => {
    const last = (over: Partial<DeployFacts>): Check => deployChecks(facts(over)).at(-1)!;
    expect(last({ tasks: [{ name: DOG, state: 'Ready' }] }).level).toBe('info');
    expect(last({ decision: null }).level).toBe('warn');
    expect(last({ decision: '2026-01-10T11:55:00\nfailed : abc : Deploy.ps1 en échec' }).level).toBe('error');
    expect(last({ decision: '2026-01-10T11:55:00\nrefuse : clone sur la branche « x », pas main' }).level).toBe('warn');
    expect(last({ decision: '2026-01-10T11:55:00\nwait : contrôles encore en cours' }).level).toBe('ok');
    const old = last({ decision: '2026-01-09T12:00:00\nnone : déjà sur la dernière version' });
    expect(old.level).toBe('warn'); expect(old.text).toContain('il y a 24 h');
  });

  test('le nom de la tâche de mise à jour se reconnaît même si ses accents sont abîmés', () => {
    expect(deployChecks(facts({ tasks: [{ name: DOG, state: 'Ready' }, { name: 'sessions-desk - mise � jour automatique', state: 'Ready' }] })).at(-1)!.level).toBe('ok');
  });

  test('lecture des tâches et de la dernière décision', () => {
    expect(parseTasks('tâche une\tReady\r\n\r\nautre\tDisabled\r\nligne sans état\r\n')).toEqual([{ name: 'tâche une', state: 'Ready' }, { name: 'autre', state: 'Disabled' }]);
    expect(parseDecision('\uFEFF2026-01-10T11:55:00\r\nupdated : abc en service (main est passé à abc)\r\n')).toEqual({ at: Date.parse('2026-01-10T11:55:00'), action: 'updated', why: 'abc en service (main est passé à abc)' });
    expect(parseDecision('n\'importe quoi')).toBeNull();
  });
});

describe('doctor : modules', () => {
  const none = { newFolders: [], pathPrefix: '' };
  const all = { exists: () => true, has: () => true };
  const mods = (over: Partial<Modules>): Modules => ({ ...NO_MODULES, ...over });
  const launcher = { root: 'C:\\l', cli: 'C:\\l\\cli.py', python: 'python', cardsApi: '', abandonReasons: [], takeoverNote: '', hiddenRequesters: [] };
  const automation = { id: 'menage', label: 'Ménage', icon: '', history: 'C:\\m\\h.jsonl', runs: '', cli: 'C:\\m\\cli.py', python: 'python', everyMinutes: null, orders: [], health: null, run: null, sessionCwd: '' };

  test('search : fichier de clé présent ou absent, clé dans l\'environnement, serveur qui répond ou non', () => {
    const search = { url: 'http://127.0.0.1:8108', keyFile: 'C:\\k.txt', machine: '' };
    expect(levels(moduleChecks(mods({ search }), none, all))).toEqual(['ok']);
    expect(levels(moduleChecks(mods({ search }), none, { exists: () => false, has: () => true }))).toEqual(['error']);
    expect(levels(moduleChecks(mods({ search: { ...search, keyFile: '' } }), none, all))).toEqual(['info']);
    expect(searchCheck(search.url, true).level).toBe('ok');
    expect(searchCheck(search.url, false)).toMatchObject({ level: 'warn', text: expect.stringContaining('la recherche locale répond') });
  });

  test('rien d\'allumé', () => {
    expect(moduleChecks(mods({}), none, all).map((c) => c.text)).toEqual(['aucun module allumé']);
  });

  test('lanceur : tout présent, dossier absent, python introuvable', () => {
    expect(levels(moduleChecks(mods({ launcher }), none, all))).toEqual(['ok']);
    const noRoot = moduleChecks(mods({ launcher }), none, { exists: (p) => p !== 'C:\\l', has: () => true });
    expect(levels(noRoot)).toEqual(['error']); expect(noRoot[0]!.text).toContain('launcher.root');
    expect(levels(moduleChecks(mods({ launcher }), none, { exists: () => true, has: () => false }))).toEqual(['error']);
  });

  test('lanceur sans commande : python n\'est pas cherché', () => {
    expect(levels(moduleChecks(mods({ launcher: { ...launcher, cli: '' } }), none, { exists: () => true, has: () => false }))).toEqual(['ok']);
  });

  test('relevés absents : des avertissements ; la sonde intégrée n\'a pas de fichier à attendre', () => {
    const gone = { exists: () => false, has: () => true };
    expect(levels(moduleChecks(mods({ quota: { file: 'q.json' }, deployments: { file: 'd.json' }, gestures: { file: 'g.jsonl' } }), none, gone))).toEqual(['warn', 'warn', 'warn']);
    expect(levels(moduleChecks(mods({ quota: { file: 'q.json', probe: true } }), none, gone))).toEqual(['ok']);
  });

  test('automate : sans historique encore, puis commande absente', () => {
    expect(levels(moduleChecks(mods({ automations: [automation] }), none, { exists: (p) => p !== automation.history, has: () => true }))).toEqual(['info']);
    expect(levels(moduleChecks(mods({ automations: [automation] }), none, { exists: (p) => p !== automation.cli, has: () => true }))).toEqual(['error']);
    expect(levels(moduleChecks(mods({ automations: [automation] }), none, all))).toEqual(['ok']);
  });

  test('programmes nommés par les modules : une ligne par programme introuvable', () => {
    const m = mods({
      workflows: { repos: ['moi/appli'] }, environments: { command: ['node', 'e.mjs'], everyMinutes: 5, release: null },
      events: [{ label: 'Téléphone', on: ['waiting'], command: ['prevenir'] }],
      connections: [{ id: 'nuage', label: 'Nuage', icon: '', check: ['nuage', 'account'], login: '', everyMinutes: 5 }],
    });
    expect(levels(moduleChecks(m, none, all))).toEqual(['ok', 'ok', 'ok', 'ok']);
    const c = moduleChecks(m, none, { exists: () => true, has: (n) => n === 'node' });
    expect(levels(c)).toEqual(['error', 'ok', 'error', 'warn']);
    expect(c[2]!.text).toContain('« prevenir »');
  });

  test('dossiers déclarés qui n\'existent pas, modules sans rien à vérifier', () => {
    const c = moduleChecks(mods({ teams: true, tickets: { pattern: 'ABC-\\d+', ref: 'ABC-{id}', url: '', label: '', lookup: [], done: [] } }), { newFolders: ['C:\\a', 'C:\\b'], pathPrefix: 'C:\\p' }, { exists: (p) => p === 'C:\\a', has: () => true });
    expect(levels(c)).toEqual(['warn', 'warn', 'info']);
    expect(c[0]!.text).toContain('C:\\b'); expect(c[1]!.text).toContain('ui.pathPrefix'); expect(c[2]!.text).toContain('teams, tickets');
  });
});

describe('doctor : rendu', () => {
  const sections: Section[] = [
    { title: 'Un', checks: [{ level: 'ok', text: 'bien' }, { level: 'warn', text: 'bof', details: ['détail'], fix: 'npm run x' }] },
    { title: 'Vide', checks: [] },
    { title: 'Deux', checks: [{ level: 'error', text: 'cassé' }] },
  ];
  test('une section vide n\'est pas montrée, le remède suit la ligne en défaut', () => {
    const out = render(sections, 8765);
    expect(out).not.toContain('Vide');
    expect(out).toContain('  ! bof\n      détail\n      → npm run x\n');
    expect(out).toContain('Bilan : 1 erreur(s), 1 avertissement(s).');
    expect(count(sections, 'error')).toBe(1);
  });
  test('rien en défaut', () => {
    expect(render([{ title: 'Un', checks: [{ level: 'ok', text: 'bien' }, { level: 'info', text: 'à savoir' }] }], 8765)).toContain('Bilan : rien à signaler.');
  });
});

describe('doctor : la commande, sur un profil jetable', () => {
  // Jamais le vrai profil ni le serveur du poste : dossiers jetables, et un port où personne n'écoute.
  const freePort = (): Promise<number> => new Promise((done, fail) => {
    const s = createServer(); s.once('error', fail);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address() as { port: number }; s.close(() => done(port)); });
  });
  const profile = (): { home: string; env: NodeJS.ProcessEnv; config: string } => {
    const home = tmp(); mkdirSync(join(home, '.claude', 'projects'), { recursive: true }); mkdirSync(join(home, 'data'));
    const driver = join(home, 'driver.exe'); writeFileSync(driver, '');
    const env = { ...process.env, USERPROFILE: home, HOME: home, LOCALAPPDATA: join(home, 'data'), SD_DRIVER_EXE: driver };
    delete (env as Record<string, string | undefined>).SD_CONFIG;
    return { home, env, config: join(home, 'config.json') };
  };
  const run = (env: NodeJS.ProcessEnv, ...args: string[]) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', env, timeout: 60000 });

  test('profil neuf : aucune erreur, le serveur absent est un avertissement', async () => {
    const p = profile(), port = await freePort();
    const r = run(p.env, '--port', String(port), '--config', p.config);
    expect(r.stderr).toBe('');
    expect(r.stdout).toContain(`aucun serveur ne répond sur http://localhost:${port}/`);
    expect(r.stdout).toContain('config.json : absent');
    expect(r.stdout).toContain('aucun module allumé');
    expect(r.stdout).not.toMatch(/^  ✗ /m);
    expect(r.status).toBe(0);
  });

  test('configuration illisible : une erreur, code de sortie 1 ; --json rend les sections', async () => {
    const p = profile(), port = await freePort();
    writeFileSync(p.config, '{ "modules": ');
    const r = run(p.env, '--port', String(port), '--config', p.config, '--json');
    expect(r.status).toBe(1);
    const out = JSON.parse(r.stdout) as { port: number; sections: Section[] };
    expect(out.port).toBe(port);
    expect(out.sections.find((s) => s.title === 'Configuration')?.checks[0]?.level).toBe('error');
  });

  test('option invalide : code de sortie 2', () => {
    const p = profile();
    const r = run(p.env, '--port', 'abc', '--config', p.config);
    expect(r.status).toBe(2); expect(r.stderr).toContain('usage : npm run doctor');
  });
});
