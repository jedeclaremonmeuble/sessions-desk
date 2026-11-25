// Installation macOS (server/scripts/macos-service.ts) : les fichiers d'agent launchd et les décisions de mise à
// jour (purs, tous systèmes) ; puis, sous macOS seulement, un VRAI agent launchd chargé sous un nom de test, qui
// lance le serveur sur un port de test et un profil jetable. Jamais l'agent ni le port d'un vrai poste.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { agentLoaded, loadAgent, pingUp, plist, restartAgent, runUpdate, serverAgent, unloadAgent, updateAgent, updateDecision, updatePlan, type AgentOptions, type CloneState, type UpdateEnv } from '../scripts/macos-service.ts';
import { REPO } from './helpers.ts';
import { portOf, reservePorts } from './parity/harness.ts';

const base: AgentOptions = { label: 'sessions-desk.server', node: '/opt/node/bin/node', repo: '/Users/moi/Mes dépôts/sessions-desk', port: 8765, logDir: '/Users/moi/Library/Logs/sessions-desk', path: '/opt/homebrew/bin:/usr/bin:/bin' };

describe('fichiers d\'agent', () => {
  test('serveur : lancé à l\'ouverture de session, relancé s\'il s\'arrête, avec le PATH de l\'installation', () => {
    const a = serverAgent(base);
    expect(a.ProgramArguments).toEqual(['/opt/node/bin/node', join(base.repo, 'server', 'src', 'main.ts'), '--port', '8765']);
    expect(a).toMatchObject({ Label: 'sessions-desk.server', WorkingDirectory: base.repo, RunAtLoad: true, KeepAlive: true, EnvironmentVariables: { PATH: base.path } });
    expect(a.StandardErrorPath).toBe(join(base.logDir, 'server.err.log'));
  });
  test('mise à jour : une passe `update` à intervalle fixe, jamais au chargement', () => {
    const a = updateAgent({ ...base, label: 'sessions-desk.update', everyMinutes: 5 });
    expect(a.ProgramArguments).toEqual(['/opt/node/bin/node', join(base.repo, 'server', 'scripts', 'macos-service.ts'), 'update', '--port', '8765']);
    expect(a).toMatchObject({ StartInterval: 300, RunAtLoad: false });
    expect(a.KeepAlive).toBeUndefined();
  });
  test('plist : types de launchd, caractères XML protégés', () => {
    const x = plist({ Label: 'a<b>&c', N: 300, Oui: true, Non: false, L: ['un', 'd&x'], D: { PATH: '/a:/b' } });
    expect(x.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist')).toBe(true);
    expect(x).toContain('<key>Label</key>\n  <string>a&lt;b&gt;&amp;c</string>');
    expect(x).toContain('<key>N</key>\n  <integer>300</integer>');
    expect(x).toContain('<key>Oui</key>\n  <true/>');
    expect(x).toContain('<key>Non</key>\n  <false/>');
    expect(x).toContain('<array>\n    <string>un</string>\n    <string>d&amp;x</string>\n  </array>');
    expect(x).toContain('<dict>\n    <key>PATH</key>\n    <string>/a:/b</string>\n  </dict>');
    expect(x.trimEnd().endsWith('</plist>')).toBe(true);
  });
});

describe('mise à jour : que faire ?', () => {
  const A = 'a'.repeat(40), B = 'b'.repeat(40);
  const s = (o: Partial<CloneState> = {}): CloneState => ({ branch: 'main', dirty: false, ahead: 0, head: A, target: B, targetAhead: true, ...o });
  test('main a avancé, vert : mise à jour', () => { expect(updateDecision(s())).toMatchObject({ action: 'update' }); });
  test('déjà sur la dernière version : rien', () => { expect(updateDecision(s({ target: A }))).toMatchObject({ action: 'none' }); });
  test('pas de branche deploy/green : attente, rien n\'est déployé sans contrôle', () => { expect(updateDecision(s({ target: null }))).toMatchObject({ action: 'wait' }); });
  test('clone ailleurs que sur main, modifié, ou avec des commits locaux : refus', () => {
    expect(updateDecision(s({ branch: 'essai' }))).toMatchObject({ action: 'refuse' });
    expect(updateDecision(s({ dirty: true }))).toMatchObject({ action: 'refuse' });
    expect(updateDecision(s({ ahead: 2 }))).toMatchObject({ action: 'refuse' });
  });
  test('clone plus loin que la dernière version verte : attente, jamais de retour en arrière', () => {
    expect(updateDecision(s({ targetAhead: false }))).toMatchObject({ action: 'wait' });
  });
  test('version qui n\'a pas démarré : plus retentée, jusqu\'à la suivante', () => {
    expect(updateDecision(s({ failed: B }))).toMatchObject({ action: 'wait' });
    expect(updateDecision(s({ failed: 'c'.repeat(40) }))).toMatchObject({ action: 'update' });
  });
  test('ce qui a changé : le code du serveur relance, la page seule non, le reste ne compte pas', () => {
    expect(updatePlan(['page/app.js', 'server/src/http.ts'])).toBe('restart');
    expect(updatePlan(['server/package.json'])).toBe('restart');
    expect(updatePlan(['page/app.js', 'README.md', ''])).toBe('page');
    expect(updatePlan(['README.md', 'server/test/x.test.ts', 'server/watchdog/Deploy.ps1', 'driver/src/Ops.cs'])).toBe('none');
    expect(updatePlan([])).toBe('none');
  });
});

describe('une passe de mise à jour, sur un dépôt jetable', () => {
  const root = mkdtempSync(join(tmpdir(), 'sd-maj-'));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const sh = (cwd: string, ...a: string[]): string => execFileSync('git', ['-C', cwd, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  let n = 0;
  /** Un dépôt distant, un clone « auteur » qui y pousse, et le clone du poste, sur le premier commit. */
  function bench(): { origin: string; author: string; clone: string; commit: (file: string, green?: boolean) => string; pass: (o?: Partial<UpdateEnv>) => Promise<{ code: number; said: string[]; restarts: number; state: any; head: string }> } {
    const dir = join(root, String(n++)); const origin = join(dir, 'origin.git'), author = join(dir, 'author'), clone = join(dir, 'clone');
    mkdirSync(dir); execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
    execFileSync('git', ['clone', '-q', origin, author], { stdio: 'ignore' });
    for (const [k, v] of [['user.email', 'test@example.com'], ['user.name', 'test'], ['commit.gpgsign', 'false']]) sh(author, 'config', k!, v!);
    const commit = (file: string, green = true): string => {
      mkdirSync(join(author, file, '..'), { recursive: true }); writeFileSync(join(author, file), String(Math.random()));
      sh(author, 'add', '-A'); sh(author, 'commit', '-q', '-m', `change ${file}`); sh(author, 'push', '-q', 'origin', 'HEAD:main');
      if (green) sh(author, 'push', '-q', 'origin', 'HEAD:refs/heads/deploy/green');
      return sh(author, 'rev-parse', 'HEAD');
    };
    sh(author, 'checkout', '-q', '-b', 'main'); commit('README.md');
    execFileSync('git', ['clone', '-q', origin, clone], { stdio: 'ignore' });
    const pass = async (o: Partial<UpdateEnv> = {}) => {
      const said: string[] = []; let restarts = 0;
      const code = await runUpdate({ repo: clone, dataDir: join(dir, 'data'), logDir: join(dir, 'logs'), dry: false, loaded: () => true, restart: () => { restarts++; }, up: async () => true, say: (l) => said.push(l), ...o });
      let state: any = null; try { state = JSON.parse(readFileSync(join(dir, 'data', 'auto-update.json'), 'utf8')); } catch { /* à blanc */ }
      return { code, said, restarts, state, head: sh(clone, 'rev-parse', 'HEAD') };
    };
    return { origin, author, clone, commit, pass };
  }

  test('rien de neuf : rien n\'est touché', async () => {
    const b = bench(); const r = await b.pass();
    expect(r).toMatchObject({ code: 0, restarts: 0, state: { action: 'none' } });
  });
  test('le code du serveur a changé : clone avancé, serveur relancé', async () => {
    const b = bench(); const c = b.commit('server/src/x.ts');
    const r = await b.pass();
    expect(r).toMatchObject({ code: 0, restarts: 1, head: c, state: { action: 'updated', failed: null } });
    expect(readFileSync(join(b.clone, '..', 'logs', 'update.log'), 'utf8')).toContain(c.slice(0, 10));
  });
  test('page seule : clone avancé, serveur NON relancé', async () => {
    const b = bench(); const c = b.commit('page/app.js');
    expect(await b.pass()).toMatchObject({ code: 0, restarts: 0, head: c, state: { action: 'updated' } });
  });
  test('à blanc : dit ce qui serait fait, ne touche à rien', async () => {
    const b = bench(); const before = sh(b.clone, 'rev-parse', 'HEAD'); b.commit('server/src/x.ts');
    const r = await b.pass({ dry: true });
    expect(r).toMatchObject({ code: 0, restarts: 0, head: before, state: null });
    expect(r.said.join(' ')).toContain('serveur relancé');
  });
  test('main avancé mais pas encore vert : le clone reste où il est', async () => {
    const b = bench(); const before = sh(b.clone, 'rev-parse', 'HEAD'); b.commit('server/src/x.ts', false);
    expect(await b.pass()).toMatchObject({ restarts: 0, head: before, state: { action: 'none' } });
  });
  test('clone modifié : refus, rien n\'est écrasé', async () => {
    const b = bench(); const before = sh(b.clone, 'rev-parse', 'HEAD'); b.commit('server/src/x.ts');
    writeFileSync(join(b.clone, 'README.md'), 'travail en cours');
    expect(await b.pass()).toMatchObject({ restarts: 0, head: before, state: { action: 'refuse' } });
    expect(readFileSync(join(b.clone, 'README.md'), 'utf8')).toBe('travail en cours');
  });
  test('le serveur relancé ne répond pas : retour au commit d\'avant, relance, et cette version n\'est plus retentée', async () => {
    const b = bench(); const before = sh(b.clone, 'rev-parse', 'HEAD'); const bad = b.commit('server/src/x.ts');
    let asked = 0;
    const r = await b.pass({ up: async () => asked++ > 0 });         // muet après la mise à jour, de retour après le retour arrière
    expect(r).toMatchObject({ code: 1, restarts: 2, head: before, state: { action: 'failed', failed: bad } });
    expect(await b.pass()).toMatchObject({ code: 0, restarts: 0, head: before, state: { action: 'wait', failed: bad } });
    const good = b.commit('server/src/y.ts');
    expect(await b.pass()).toMatchObject({ code: 0, restarts: 1, head: good, state: { action: 'updated', failed: null } });
  });
  test('agent du serveur non chargé : clone avancé, rien à relancer', async () => {
    const b = bench(); const c = b.commit('server/src/x.ts');
    expect(await b.pass({ loaded: () => false })).toMatchObject({ code: 0, restarts: 0, head: c, state: { action: 'updated' } });
  });
});

describe.skipIf(process.platform !== 'darwin')('macOS : un vrai agent launchd', () => {
  const label = `sessions-desk.test-${process.pid}`;
  const root = mkdtempSync(join(tmpdir(), 'sd-launchd-'));
  let port = 0; let release: () => void = () => undefined; let file = '';
  const errLog = (): string => { try { return readFileSync(join(root, 'logs', 'server.err.log'), 'utf8'); } catch { return ''; } };

  beforeAll(async () => {
    release = await reservePorts(); port = portOf('node');
    const home = join(root, 'home');
    for (const d of ['sessions', 'projects', 'state']) mkdirSync(join(home, '.claude', d), { recursive: true });
    writeFileSync(join(root, 'config.json'), '{}');
    file = loadAgent(serverAgent({ label, node: process.execPath, repo: REPO, port, logDir: join(root, 'logs'), path: process.env.PATH ?? '',
      env: { USERPROFILE: home, HOME: home, TEMP: root }, args: ['--no-background', '--tailscale', '', '--config', join(root, 'config.json')] }), join(root, 'agents'));
  });
  afterAll(() => { unloadAgent(label, join(root, 'agents')); release(); rmSync(root, { recursive: true, force: true }); });

  test('le fichier écrit est un plist valide (plutil)', () => {
    const r = spawnSync('plutil', ['-lint', file], { encoding: 'utf8' });
    expect(r.status, r.stdout + r.stderr).toBe(0);
  });
  test('chargé, il lance le serveur, qui répond', async () => {
    expect(agentLoaded(label)).toBe(true);
    expect(await pingUp(port, 30), errLog()).toBe(true);
  });
  test('serveur tué : launchd le relance', async () => {
    expect(spawnSync('pkill', ['-9', '-f', `main.ts --port ${port} `]).status).toBe(0);
    await new Promise((ok) => setTimeout(ok, 1500));
    expect(await pingUp(port, 40), errLog()).toBe(true);
  }, 60_000);
  test('relance demandée (mise à jour) : le serveur revient', async () => {
    expect(restartAgent(label)).toBe(true);
    await new Promise((ok) => setTimeout(ok, 1500));
    expect(await pingUp(port, 40), errLog()).toBe(true);
  }, 60_000);
  test('retiré : plus chargé, plus de serveur', async () => {
    expect(unloadAgent(label, join(root, 'agents'))).toBe(true);
    expect(agentLoaded(label)).toBe(false);
    await new Promise((ok) => setTimeout(ok, 1500));
    expect(await pingUp(port, 1)).toBe(false);
    expect(unloadAgent(label, join(root, 'agents'))).toBe(false);
  });
});
