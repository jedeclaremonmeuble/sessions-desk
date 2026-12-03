// Configuration du poste depuis la page, sur un serveur Node réel (port de test, profil factice) : l'éditeur et la liste
// des dossiers de « Nouvelle session », sur le poste et à distance — pour le propriétaire du poste seulement.
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { buildFixture, call, post, startServer, TS_ORIGIN, TS_OWNER, type Fixture, type Srv } from './parity/harness.ts';

let fx: Fixture; let s: Srv; let file: string; let dirA: string;
beforeAll(async () => {
  fx = await buildFixture();
  file = join(fx.root, 'sessions-desk-config.json');
  dirA = join(fx.root, 'depot-a'); mkdirSync(dirA);
  s = await startServer('node', fx);
}, 60000);
afterAll(async () => { await s?.stop(); fx?.cleanup(); });

const owner = { 'tailscale-user-login': TS_OWNER, 'x-forwarded-for': '100.64.0.1' };
const intrus = { 'tailscale-user-login': 'intrus@example.com', 'x-forwarded-for': '100.64.0.2' };
const folders = (): unknown => JSON.parse(readFileSync(file, 'utf8')).newSession?.folders;
const remotePost = (path: string, body: unknown, headers = owner, origin: string | null = TS_ORIGIN) =>
  call(s, path, { method: 'POST', origin, body: JSON.stringify(body), headers });

describe('sur le poste', () => {
  test('ouvrir : le texte, les clés protégées et les dossiers déclarés', async () => {
    const r = (await call(s, '/api/config')).json();
    expect(r.file).toBe(file);
    expect(r.protected).toContain('newSession.folders');
    expect(r.folders).toEqual([]);
  });
  test('ajouter puis retirer un dossier : écrit dans le fichier, relu par /api/folders', async () => {
    const a = (await post(s, '/api/config/folders', { op: 'add', path: dirA })).json();
    expect(a).toMatchObject({ saved: true, error: null, folders: [{ entry: dirA, path: dirA, missing: false }] });
    expect(folders()).toEqual([dirA]);
    const offered = (await call(s, '/api/folders')).json().folders as { path: string; declared?: boolean }[];
    expect(offered.find((d) => d.path.toLowerCase() === dirA.toLowerCase())?.declared).toBe(true);
    expect((await post(s, '/api/config/folders', { op: 'remove', path: dirA })).json()).toMatchObject({ saved: true, folders: [] });
    expect(folders()).toEqual([]);
  });
  test('refus dits : dossier absent, corps incomplet ; l’éditeur de texte refuse toujours la liste', async () => {
    expect((await post(s, '/api/config/folders', { op: 'add', path: join(fx.root, 'absent') })).json().error).toMatch(/introuvable/);
    expect((await post(s, '/api/config/folders', { op: 'move', path: dirA })).code).toBe(400);
    const o = (await call(s, '/api/config')).json(), t = JSON.parse(o.text);
    t.newSession = { folders: [dirA] };
    expect((await post(s, '/api/config/save', { text: JSON.stringify(t, null, 2), base: o.base })).json()).toMatchObject({ saved: false, protectedChanged: ['newSession.folders'] });
  });
});

describe('réglages de Claude Code (settings.json de l’utilisateur)', () => {
  const settings = (): Record<string, any> => JSON.parse(readFileSync(join(fx.home, '.claude', 'settings.json'), 'utf8'));
  test('lire la liste, régler une valeur, la retirer', async () => {
    const v = (await call(s, '/api/config/claude')).json();
    expect(v.file).toBe(join(fx.home, '.claude', 'settings.json'));
    expect(v.items.find((i: { id: string }) => i.id === 'cleanupPeriodDays')).toMatchObject({ def: 30, kind: 'int' });
    const r = (await post(s, '/api/config/claude/set', { id: 'cleanupPeriodDays', value: 90 })).json();
    expect(r).toMatchObject({ saved: true, error: null });
    expect(settings().cleanupPeriodDays).toBe(90);
    expect((await call(s, '/api/config/claude')).json().items.find((i: { id: string }) => i.id === 'cleanupPeriodDays')).toMatchObject({ set: true, value: 90 });
    expect((await post(s, '/api/config/claude/set', { id: 'cleanupPeriodDays', value: null })).json()).toMatchObject({ saved: true });
    expect('cleanupPeriodDays' in settings()).toBe(false);
  });
  test('refus dits : hors catalogue, hors bornes ; à distance, le propriétaire seulement et depuis la page', async () => {
    expect((await post(s, '/api/config/claude/set', { id: 'hooks', value: {} })).json()).toMatchObject({ saved: false });
    expect((await post(s, '/api/config/claude/set', { id: 'cleanupPeriodDays', value: 0 })).json()).toMatchObject({ saved: false });
    expect((await call(s, '/api/config/claude', { headers: owner })).code).toBe(200);
    expect((await call(s, '/api/config/claude', { headers: intrus })).code).toBe(403);
    expect((await remotePost('/api/config/claude/set', { id: 'cleanupPeriodDays', value: 45 }, intrus)).code).toBe(403);
    expect((await remotePost('/api/config/claude/set', { id: 'cleanupPeriodDays', value: 45 }, owner, null)).code).toBe(403);
    expect('cleanupPeriodDays' in settings()).toBe(false);
    expect((await remotePost('/api/config/claude/set', { id: 'cleanupPeriodDays', value: 45 })).json()).toMatchObject({ saved: true });
    expect((await remotePost('/api/config/claude/set', { id: 'cleanupPeriodDays', value: null })).json()).toMatchObject({ saved: true });
  });
});
describe('à distance', () => {
  test('le propriétaire ouvre l’éditeur, son schéma et ses scripts', async () => {
    expect((await call(s, '/api/config', { headers: owner })).code).toBe(200);
    expect((await call(s, '/config.schema.json', { headers: owner })).code).toBe(200);
    expect((await call(s, '/vendor/monaco/vs/loader.js', { headers: owner })).code).not.toBe(403);
  });
  test('le propriétaire ajoute un dossier et enregistre le texte ; une clé protégée reste refusée', async () => {
    expect((await remotePost('/api/config/folders', { op: 'add', path: dirA })).json()).toMatchObject({ saved: true });
    expect(folders()).toEqual([dirA]);
    const o = (await call(s, '/api/config', { headers: owner })).json(), t = JSON.parse(o.text);
    t.ui = { ...(t.ui ?? {}), prUrl: 'https://example.com/Ticket/' };
    const saved = (await remotePost('/api/config/save', { text: JSON.stringify(t, null, 2), base: o.base })).json();
    expect(saved).toMatchObject({ saved: true });
    const o2 = (await call(s, '/api/config', { headers: owner })).json(), t2 = JSON.parse(o2.text);
    t2.claudeArgs = '--autre';
    expect((await remotePost('/api/config/save', { text: JSON.stringify(t2, null, 2), base: o2.base })).json()).toMatchObject({ saved: false, protectedChanged: ['claudeArgs'] });
    expect((await remotePost('/api/config/folders', { op: 'remove', path: dirA })).json()).toMatchObject({ saved: true });
  });
  test('un autre membre du tailnet : ni lecture ni écriture', async () => {
    expect((await call(s, '/api/config', { headers: intrus })).code).toBe(403);
    expect((await call(s, '/vendor/monaco/vs/loader.js', { headers: intrus })).code).toBe(403);
    expect((await remotePost('/api/config/folders', { op: 'add', path: dirA }, intrus)).code).toBe(403);
    expect(folders()).toEqual([]);
  });
  test('le propriétaire, mais pas depuis la page du relais (Origin absente ou autre) : refusé', async () => {
    expect((await remotePost('/api/config/folders', { op: 'add', path: dirA }, owner, null)).code).toBe(403);
    expect((await remotePost('/api/config/folders', { op: 'add', path: dirA }, owner, 'https://autre.example.com')).code).toBe(403);
    expect(folders()).toEqual([]);
  });
});
