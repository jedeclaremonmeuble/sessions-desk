// Les routes du module « notion » hors de http.ts (notion-http.ts) : ce que `NotionHttp.handle` répond sur un dossier
// d'état vide, les demandes qu'il refuse, le résumé publié dans l'état, et ce qui suit une passation.
// Aucun de ces cas ne lance le veilleur : il appellerait Notion pour de vrai.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { NOTION_ROUTES, NotionHttp } from '../src/notion-http.ts';
import { readLinks, writeBoard } from '../src/notion-watcher.ts';

const root = mkdtempSync(join(tmpdir(), 'sd-notion-http-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const P1 = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb1', S1 = '22222222-2222-2222-2222-222222222222';
function make(on = true, conf: unknown = {}): { n: NotionHttp; dir: string; passes: () => number } {
  let passes = 0;
  const dir = mkdtempSync(join(root, 'd-')), configFile = join(dir, 'config.json');
  writeFileSync(configFile, JSON.stringify(conf));
  const n = new NotionHttp({ dir: () => dir, on: () => on, claude: join(dir, 'claude'), configFile, folders: async () => [{ path: 'C:\\code\\depot' }], pass: () => { passes++; } });
  return { n, dir, passes: () => passes };
}
const body = (v: unknown) => async (): Promise<unknown> => v;
const post = async (n: NotionHttp, path: string, v: unknown) => { const r = await n.handle(path, body(v)); return { status: r.status, ...(JSON.parse(r.body) as { error?: string | null }) }; };

describe('NotionHttp : les routes du module notion', () => {
  test('les routes du module, et elles seules', () => {
    expect([...NOTION_ROUTES].sort()).toEqual(['/api/notion-link', '/api/notion-seen', '/api/notion-tasks']);
  });
  test('dossier d\'état vide : aucune tâche, pas connecté, rien dans l\'état', async () => {
    const { n } = make();
    expect(JSON.parse((await n.handle('/api/notion-tasks', body(null))).body)).toEqual({ at: 0, connected: false, error: null, bases: [], rows: [], todo: 0 });
    expect(n.summary()).toEqual({ v: 1, at: 0, enabled: true, connected: false, error: null, todo: 0, sessions: {} });
  });
  test('module éteint : pas de résumé, la passation ne touche à rien', () => {
    const { n, dir } = make(false);
    writeBoard(dir, 1000);
    expect(n.summary()).toBeNull(); expect(n.follow('a', 'b', 1000)).toBeNull();
  });
  test('demandes refusées sans rien écrire ni lancer', async () => {
    const { n, dir, passes } = make();
    expect(await post(n, '/api/notion-seen', { action: 'seen', pageId: 'x' })).toMatchObject({ error: 'demande invalide' });
    expect(await post(n, '/api/notion-seen', { action: 'lu', pageId: P1 })).toMatchObject({ error: 'demande invalide' });
    expect(await post(n, '/api/notion-link', { action: 'attach', pageId: 'x', sessionId: S1 })).toMatchObject({ error: 'demande invalide' });
    expect(await post(n, '/api/notion-link', { action: 'attach', pageId: P1, sessionId: 'a b' })).toMatchObject({ error: 'demande invalide' });
    expect(await post(n, '/api/notion-link', { action: 'attach', pageId: P1, sessionId: 'new', cwd: 'C:\\ailleurs' })).toMatchObject({ error: 'dossier non proposé' });
    expect((await n.handle('/api/notion-link', body(null))).status).toBe(400);
    expect(readLinks(dir)).toEqual({}); expect(passes()).toBe(0);
  });
  test('nouvelle session : un dossier choisi parmi ceux proposés, ou celui de la base ; sinon refus', async () => {
    const { n, dir, passes } = make();
    expect((await post(n, '/api/notion-link', { action: 'attach', pageId: P1, sessionId: 'new' })).error).toContain('aucun dossier');
    expect(await post(n, '/api/notion-link', { action: 'attach', pageId: P1, sessionId: 'new', cwd: 'c:\\code\\depot', note: 'vite' })).toMatchObject({ error: null });
    expect(readLinks(dir)[P1]).toMatchObject({ fresh: true, cwd: 'C:\\code\\depot', note: 'vite' });
    expect(readLinks(dir)[P1]!.sessionId).toMatch(/^[0-9a-f-]{36}$/); expect(passes()).toBe(1);
  });
  test('session ouverte : lien posé, une passe lancée, résumé publié ; détacher ; la passation suit', async () => {
    const { n, dir, passes } = make();
    expect(await post(n, '/api/notion-link', { action: 'attach', pageId: P1, sessionId: S1 })).toMatchObject({ error: null });
    expect(passes()).toBe(1);
    expect(n.summary()).toMatchObject({ v: 1, sessions: { [S1]: [{ pageId: P1 }] } });
    expect(n.follow(S1, 'neuve', 2000)).toBeNull();
    expect(readLinks(dir)[P1]!.sessionId).toBe('neuve');
    expect(n.summary()).toMatchObject({ sessions: { neuve: [{ pageId: P1 }] } });
    expect(await post(n, '/api/notion-link', { action: 'detach', pageId: P1 })).toMatchObject({ error: null });
    expect(passes()).toBe(1); expect(readLinks(dir)).toEqual({});
  });
});
