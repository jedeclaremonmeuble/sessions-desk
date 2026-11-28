// Connexion de Claude Code menée depuis la page (account-login.ts), avec une fausse commande : aucun vrai
// `claude auth login` ne part, aucun compte n'est touché.
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { describe, expect, test } from 'vitest';
import { AccountLogin, loginCode, loginFailure, loginUrl, plainOutput } from '../src/account-login.ts';

const URL_OUT = 'Opening browser to sign in…\nIf the browser didn\'t open, visit:\n\x1b]8;;https://claude.ai/oauth/authorize?abc123&login_hint=alex%40example.com\x07https://claude.ai/oauth/authorize?abc123&login_hint=alex%40example.com\x1b]8;;\x07\n';

class FakeChild extends EventEmitter {
  stdout = new PassThrough(); stderr = new PassThrough(); stdin = new PassThrough();
  written = ''; killed = false;
  constructor() { super(); this.stdin.on('data', (c) => { this.written += String(c); }); }
  kill(): boolean { this.killed = true; return true; }
}
function harness(ttl = 60_000, check = 60_000) {
  const runs: { args: string[]; child: FakeChild }[] = [];
  const login = new AccountLogin((args) => { const child = new FakeChild(); runs.push({ args, child }); return child as never; }, ttl, check);
  return { login, runs };
}
const tick = () => new Promise((r) => setTimeout(r, 5));

describe('lecture de la sortie de claude auth login', () => {
  test('le lien, débarrassé des séquences de terminal', () => {
    expect(loginUrl(URL_OUT)).toBe('https://claude.ai/oauth/authorize?abc123&login_hint=alex%40example.com');
    expect(plainOutput('\x1b[31mrouge\x1b[0m')).toBe('rouge');
  });
  test('aucun lien hors de claude.ai / anthropic.com', () => {
    expect(loginUrl('visit: https://evil.example/claude.ai/x')).toBeNull();
    expect(loginUrl('visit: https://claude.ai.evil.example/x')).toBeNull();
    expect(loginUrl('rien')).toBeNull();
  });
  test('la raison d’un échec : la ligne qui le dit, pas l’invite', () => {
    expect(loginFailure('Couldn\'t log in: That code wasn\'t accepted.\nPaste code here if prompted >')).toBe('Couldn\'t log in: That code wasn\'t accepted.');
    // Sortie réelle : l'invite ne finit pas sa ligne, le refus s'écrit à sa suite.
    expect(loginFailure(URL_OUT + 'Paste code here if prompted > Couldn\'t log in: That code wasn\'t accepted.\n')).toBe('Couldn\'t log in: That code wasn\'t accepted.');
  });
  test('code collé : une ligne de caractères sûrs', () => {
    expect(loginCode('  AbC-123_x.y~z#state-456  ')).toBe('AbC-123_x.y~z#state-456');
    for (const bad of [null, 12345678, 'court', 'a b c d e f g h', 'abcdefgh\nrm', 'abcdefgh;calc', 'x'.repeat(513)]) expect(loginCode(bad), String(bad)).toBeNull();
  });
});

describe('déroulé', () => {
  test('lancement → lien → code tapé à la commande → réussite', async () => {
    const { login, runs } = harness();
    expect(login.start('alex@example.com')).toBeNull();
    expect(runs[0]!.args).toEqual(['auth', 'login', '--email', 'alex@example.com']);
    expect(login.view().state).toBe('starting');
    runs[0]!.child.stdout.write(URL_OUT); await tick();
    expect(login.view()).toMatchObject({ state: 'code', url: 'https://claude.ai/oauth/authorize?abc123&login_hint=alex%40example.com', email: 'alex@example.com' });
    expect(login.code(' abcdefgh#12345678 ')).toBeNull(); await tick();
    expect(runs[0]!.child.written).toBe('abcdefgh#12345678\n');
    expect(login.view().state).toBe('checking');
    expect(JSON.stringify(login.view())).not.toContain('abcdefgh');   // le code n'est jamais renvoyé à la page
    runs[0]!.child.emit('close', 0);
    expect(login.view()).toMatchObject({ state: 'done', url: '' });
  });
  test('code refusé : l’échec est rendu sans attendre la fin du délai', async () => {
    const { login, runs } = harness();
    login.start(''); expect(runs[0]!.args).toEqual(['auth', 'login']);
    runs[0]!.child.stdout.write(URL_OUT); await tick();
    login.code('mauvais-code-123');
    runs[0]!.child.stderr.write('Couldn\'t log in: That code wasn\'t accepted.\nPaste code here if prompted >'); await tick();
    expect(login.view()).toMatchObject({ state: 'failed', error: 'Couldn\'t log in: That code wasn\'t accepted.' });
    expect(runs[0]!.child.killed).toBe(true);
  });
  test('refus : adresse invalide, code avant le lien, code invalide', async () => {
    const { login, runs } = harness();
    expect(login.start('a@example.com; calc')).toBe('adresse de compte invalide'); expect(runs).toHaveLength(0);
    login.start('');
    expect(login.code('abcdefgh123')).toMatch(/aucune connexion en attente/);
    runs[0]!.child.stdout.write(URL_OUT); await tick();
    expect(login.code('a b')).toMatch(/code invalide/);
    expect(runs[0]!.child.written).toBe('');
  });
  test('une nouvelle connexion arrête la précédente ; annuler aussi', async () => {
    const { login, runs } = harness();
    login.start(''); login.start('alex@example.com');
    expect(runs[0]!.child.killed).toBe(true);
    runs[0]!.child.emit('close', 1); expect(login.view().state).toBe('starting');   // la fin de l'ancienne ne compte pas
    login.cancel(); expect(runs[1]!.child.killed).toBe(true); expect(login.view().state).toBe('idle');
  });
  test('délai dépassé : commande arrêtée, échec rendu', async () => {
    const { login, runs } = harness(20);
    login.start(''); await new Promise((r) => setTimeout(r, 60));
    expect(runs[0]!.child.killed).toBe(true);
    expect(login.view()).toMatchObject({ state: 'failed', error: 'connexion abandonnée : délai dépassé' });
  });
});
