// Claude Code installé sur le poste (claude-code.ts) : sa version, sa dernière mise à jour automatique, ce qu'un autre
// poste en publie ; et, côté page, la comparaison avec la version de chaque session (verCmp, versionLag, PURES,
// extraites d'app.js). Aucune commande lancée : le lanceur de `claude --version` est injecté.
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { ClaudeCodeProbe, parseAuthStatus, parseClaudeVersion, parseUpdateResult, readClaudeCode } from '../src/claude-code.ts';
import { pageSource } from './page-source.ts';

const MIN = 60_000, T0 = Date.UTC(2026, 10, 20, 9, 0);
const RESULT = { timestamp: '2026-11-19T02:03:21.691Z', path: 'native', outcome: 'success', status: 'success', version_from: '2.1.331', version_to: '2.1.332', error_code: null };

describe('sortie de `claude --version`', () => {
  test('le numéro en tête, le reste ignoré', () => {
    expect(parseClaudeVersion('2.1.332 (Claude Code)\n')).toBe('2.1.332');
    expect(parseClaudeVersion('  3.0.0-beta.2 (Claude Code)')).toBe('3.0.0-beta.2');
  });
  test('autre chose qu’un numéro : rien', () => {
    for (const s of ['', 'claude: command not found', 'Claude Code 2.1.332', '<html>']) expect(parseClaudeVersion(s)).toBeNull();
  });
});

describe('résultat de la dernière mise à jour', () => {
  test('réussie : d’où, vers où, quand', () => {
    expect(parseUpdateResult(JSON.stringify(RESULT))).toEqual({ at: Date.parse(RESULT.timestamp), failed: false, outcome: 'success', from: '2.1.331', to: '2.1.332', error: null });
  });
  test('en échec : un code d’erreur, ou un résultat qui le dit', () => {
    expect(parseUpdateResult(JSON.stringify({ ...RESULT, outcome: 'success', error_code: 'EPERM' }))).toMatchObject({ failed: true, error: 'EPERM' });
    expect(parseUpdateResult(JSON.stringify({ ...RESULT, outcome: 'install_failed', version_to: null }))).toMatchObject({ failed: true, outcome: 'install_failed', to: null });
  });
  test('résultat inconnu : dit tel quel, pas un échec', () => {
    expect(parseUpdateResult(JSON.stringify({ ...RESULT, outcome: 'up_to_date', status: undefined }))).toMatchObject({ failed: false, outcome: 'up_to_date' });
    expect(parseUpdateResult(JSON.stringify({ timestamp: RESULT.timestamp }))).toMatchObject({ failed: false, outcome: '', from: null, to: null });
  });
  test('illisible ou sans date : rien, jamais une exception', () => {
    for (const s of ['', 'pas du json', '[]', 'null', '{}', '{"timestamp":"hier"}', '{"timestamp":12}']) expect(parseUpdateResult(s)).toBeNull();
    expect(parseUpdateResult(JSON.stringify({ ...RESULT, version_from: '<script>', version_to: 7 }))).toMatchObject({ from: null, to: null });
  });
});

describe('connexion du compte (claude auth status --json)', () => {
  const AUTH = { loggedIn: true, authMethod: 'claude.ai', email: 'alex@example.com', orgId: 'o-1', orgName: 'Exemple', loginExpiresAt: '2026-12-31T21:17:56.670Z', subscriptionType: 'max' };
  test('seuls connecté, méthode et date de fin sont gardés', () => {
    const l = parseAuthStatus(JSON.stringify(AUTH));
    expect(l).toEqual({ loggedIn: true, method: 'claude.ai', expiresAt: Date.parse(AUTH.loginExpiresAt) });
    expect(JSON.stringify(l)).not.toMatch(/example|Exemple|o-1/);
  });
  test('sans date (version plus ancienne), déconnecté, illisible', () => {
    expect(parseAuthStatus(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' }))).toEqual({ loggedIn: true, method: 'claude.ai', expiresAt: null });
    expect(parseAuthStatus(JSON.stringify({ loggedIn: false }))).toEqual({ loggedIn: false, method: null, expiresAt: null });
    for (const s of ['', 'Not logged in', '[]', '{}', JSON.stringify({ loggedIn: 'oui' })]) expect(parseAuthStatus(s)).toBeNull();
    expect(parseAuthStatus(JSON.stringify({ loggedIn: true, loginExpiresAt: 'bientôt' }))!.expiresAt).toBeNull();
  });
});

describe('ce qu’un autre poste publie', () => {
  test('liste fermée de champs', () => {
    const v = readClaudeCode({ version: '2.1.332', at: 5, autre: 'privé', update: { at: 4, failed: false, outcome: 'success', from: '2.1.331', to: '2.1.332', error: null, autre: 'privé' } });
    expect(v).toEqual({ version: '2.1.332', at: 5, update: { at: 4, failed: false, outcome: 'success', from: '2.1.331', to: '2.1.332', error: null } });
    expect(JSON.stringify(v)).not.toContain('privé');
    expect(readClaudeCode({ version: '2.1.335', login: { loggedIn: true, method: 'claude.ai', expiresAt: 9, email: 'privé' } })).toEqual({ version: '2.1.335', at: 0, update: null, login: { loggedIn: true, method: 'claude.ai', expiresAt: 9 } });
  });
  test('rien de lisible : null', () => {
    for (const raw of [null, 'x', [], {}, { version: 'pas une version' }, { update: { at: 0 } }]) expect(readClaudeCode(raw)).toBeNull();
    expect(readClaudeCode({ version: '2.1.332', update: 'x' })).toEqual({ version: '2.1.332', at: 0, update: null });
  });
});

describe('relevé', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sd-claude-code-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const probeOn = (name: string, out: () => string | null) => {
    let runs = 0;
    const p = new ClaudeCodeProbe({ file: join(dir, name), runner: () => { runs++; return Promise.resolve(out()); } });
    return { p, runs: () => runs };
  };

  test('première passe : la version et la mise à jour ; rien tant qu’elle n’a pas tourné', async () => {
    writeFileSync(join(dir, 'a.json'), JSON.stringify(RESULT));
    const { p, runs } = probeOn('a.json', () => '2.1.332 (Claude Code)');
    expect(p.view()).toBeNull();
    await p.maybeRun(T0);
    expect(p.view()).toEqual({ version: '2.1.332', at: T0, update: { at: Date.parse(RESULT.timestamp), failed: false, outcome: 'success', from: '2.1.331', to: '2.1.332', error: null } });
    expect(runs()).toBe(1);
  });

  test('cadence : rien avant une minute ; la commande seulement après 10 minutes, ou quand le fichier change', async () => {
    const file = join(dir, 'b.json');
    writeFileSync(file, JSON.stringify(RESULT));
    let version = '2.1.332';
    const { p, runs } = probeOn('b.json', () => version);
    await p.maybeRun(T0);
    expect(p.maybeRun(T0 + 30_000)).toBeNull();
    await p.maybeRun(T0 + 2 * MIN);
    expect(runs()).toBe(1);
    version = '2.1.333';
    writeFileSync(file, JSON.stringify({ ...RESULT, version_from: '2.1.332', version_to: '2.1.333' }) + ' ');
    utimesSync(file, new Date(T0 + 3 * MIN), new Date(T0 + 3 * MIN));
    await p.maybeRun(T0 + 4 * MIN);
    expect(runs()).toBe(2);
    expect(p.view()).toMatchObject({ version: '2.1.333', at: T0 + 4 * MIN, update: { to: '2.1.333' } });
    await p.maybeRun(T0 + 15 * MIN);
    expect(runs()).toBe(3);
  });

  test('commande en échec : la version d’avant est gardée ; jamais lue : seule la mise à jour', async () => {
    writeFileSync(join(dir, 'c.json'), JSON.stringify(RESULT));
    let out: string | null = null;
    const { p } = probeOn('c.json', () => out);
    await p.maybeRun(T0);
    expect(p.view()).toMatchObject({ version: null, at: 0, update: { to: '2.1.332' } });
    out = '2.1.332';
    await p.maybeRun(T0 + 11 * MIN);
    out = null;
    await p.maybeRun(T0 + 22 * MIN);
    expect(p.view()).toMatchObject({ version: '2.1.332', at: T0 + 11 * MIN });
  });

  test('la connexion est lue avec la version ; illisible ensuite : celle d’avant reste', async () => {
    let auth: string | null = JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', loginExpiresAt: '2026-12-31T00:00:00.000Z' }), authRuns = 0;
    const p = new ClaudeCodeProbe({ file: join(dir, 'absent.json'), runner: () => Promise.resolve('2.1.335'), authRunner: () => { authRuns++; return Promise.resolve(auth); } });
    await p.maybeRun(T0);
    expect(p.view()).toEqual({ version: '2.1.335', at: T0, update: null, login: { loggedIn: true, method: 'claude.ai', expiresAt: Date.parse('2026-12-31T00:00:00.000Z') } });
    auth = null;
    await p.maybeRun(T0 + 11 * MIN);
    expect(authRuns).toBe(2); expect(p.view()!.login!.expiresAt).toBe(Date.parse('2026-12-31T00:00:00.000Z'));
  });

  test('aucun fichier de mise à jour : la version seule ; ni l’un ni l’autre : rien', async () => {
    const some = probeOn('absent.json', () => '2.1.332');
    await some.p.maybeRun(T0);
    expect(some.p.view()).toEqual({ version: '2.1.332', at: T0, update: null });
    const none = probeOn('absent.json', () => null);
    await none.p.maybeRun(T0);
    expect(none.p.view()).toBeNull();
  });
});

describe('page : version d’une session contre la version installée', () => {
  const js = pageSource().replace(/\r\n/g, '\n');
  const grab = (name: string): string => { const m = js.match(new RegExp('\\nfunction ' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n')) ?? js.match(new RegExp('\\nfunction ' + name + '\\([^)]*\\) \\{.*\\}\\n')); if (!m) throw new Error(name + ' introuvable dans la page'); return m[0]; };
  const { verCmp, versionLag } = new Function(grab('verCmp') + grab('versionLag') + '\nreturn { verCmp, versionLag };')() as { verCmp: (a: unknown, b: unknown) => number; versionLag: (v: unknown, i: unknown) => boolean };

  test('comparaison par nombres, pas par texte', () => {
    expect(verCmp('2.1.329', '2.1.332')).toBe(-1);
    expect(verCmp('2.1.332', '2.1.332')).toBe(0);
    expect(verCmp('2.1.1000', '2.1.332')).toBe(1);
    expect(verCmp('2.2', '2.1.332')).toBe(1);
    expect(verCmp('2.1', '2.1.0')).toBe(0);
  });
  test('une partie qui n’est pas un nombre arrête la comparaison', () => {
    expect(verCmp('2.1.332-beta.1', '2.1.332')).toBe(0);
    expect(verCmp('2.1.331-beta.1', '2.1.332')).toBe(-1);
    expect(verCmp('x', '2.1.332')).toBe(0);
  });
  test('en retard : seulement une version plus ancienne, les deux connues', () => {
    expect(versionLag('2.1.329', '2.1.332')).toBe(true);
    expect(versionLag('2.1.332', '2.1.332')).toBe(false);
    expect(versionLag('2.1.333', '2.1.332')).toBe(false);
    for (const [v, i] of [[null, '2.1.332'], ['2.1.329', ''], [undefined, undefined]]) expect(versionLag(v, i)).toBe(false);
  });
});
