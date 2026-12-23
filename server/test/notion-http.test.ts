// Les routes du module « notion » hors de http.ts (notion-http.ts) : ce que `NotionHttp.handle` répond sur un dossier
// d'état vide, les demandes qu'il refuse, le résumé publié dans l'état, et ce qui suit une passation.
// Aucun de ces cas ne lance le veilleur : il appellerait Notion pour de vrai.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { ALERT_MS, NOTION_ROUTES, NotionHttp, notionAlertsDue, notionHolding, notionUndeliveredDue } from '../src/notion-http.ts';
import { joinWaits, UNDELIVERED_AFTER_MS, UNDELIVERED_AGAIN_MS, type Hold } from '../src/waits.ts';
import { readResumes, readFollowups, readLinks, writeBoard } from '../src/notion-watcher.ts';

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
    expect([...NOTION_ROUTES].sort()).toEqual(['/api/notion-followup', '/api/notion-link', '/api/notion-seen', '/api/notion-tasks']);
  });
  test('page de suivi : refusée sans base de suivi ; demandée, elle lance une passe ; arrêtée, non', async () => {
    const { n, dir, passes } = make();
    expect((await post(n, '/api/notion-followup', { action: 'on', sessionId: S1 })).error).toContain('aucune base de suivi');
    writeFileSync(join(dir, '_followups.json'), JSON.stringify({ v: 1, on: true, pages: {}, wanted: {} }));
    expect((await post(n, '/api/notion-followup', { action: 'peut-être', sessionId: S1 })).error).toBe('demande invalide');
    expect((await post(n, '/api/notion-followup', { action: 'on', sessionId: '../x' })).error).toBe('session illisible');
    expect(passes()).toBe(0);
    expect(await post(n, '/api/notion-followup', { action: 'on', sessionId: S1.toUpperCase() })).toEqual({ status: 200, error: null });
    expect(passes()).toBe(1);
    expect(readFollowups(dir).wanted[S1]!.off).toBeUndefined();
    expect((n.summary() as { followup?: unknown }).followup).toEqual({ on: true, sessions: { [S1]: { url: '', title: '', at: 0, pending: true } } });
    expect(await post(n, '/api/notion-followup', { action: 'off', sessionId: S1 })).toEqual({ status: 200, error: null });
    expect(passes()).toBe(1);
    expect(readFollowups(dir).wanted[S1]!.off).toBe(true);
    expect((n.summary() as { followup?: unknown }).followup).toEqual({ on: true, sessions: {} });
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
  test('« Reprendre » une fiche : connue du veilleur, dans un dossier proposé ou celui de sa base ; la passe part', async () => {
    const F = 'cccccccc-cccc-cccc-cccc-ccccccccccc1', B = 'dddddddd-dddd-dddd-dddd-ddddddddddd1';
    const { n, dir, passes } = make();
    expect((await post(n, '/api/notion-link', { action: 'resume', pageId: F })).error).toContain('fiche inconnue');
    writeFileSync(join(dir, '_tasks.json'), JSON.stringify({ v: 1, at: 1, bases: [], tasks: {}, features: { [F]: { pageId: F, base: B, baseLabel: 'Fonctionnalités', title: 'Fiche', url: '', status: '', people: [], editedAt: 1, ticket: 'HD-111111' } } }));
    expect((await post(n, '/api/notion-link', { action: 'resume', pageId: F })).error).toContain('aucun dossier');
    expect((await post(n, '/api/notion-link', { action: 'resume', pageId: F, cwd: 'C:\\ailleurs' })).error).toContain('dossier non proposé');
    expect(readResumes(dir)).toEqual({}); expect(passes()).toBe(0);
    expect(await post(n, '/api/notion-link', { action: 'resume', pageId: F, cwd: 'c:\\code\\depot' })).toMatchObject({ error: null });
    expect(readResumes(dir)[F]).toMatchObject({ cwd: 'C:\\code\\depot' }); expect(readResumes(dir)[F]!.sessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(passes()).toBe(1);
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

describe('attentes Notion vues par le cœur', () => {
  const board = { sessions: { a: [{ pageId: 'p1', title: 'Une', waiting: { at: 1000, status: 'open' } }], b: [{ pageId: 'p2', title: 'Deux', waiting: { at: 1000, status: 'open' } }, { pageId: 'p3', title: 'Trois', waiting: { at: 2000, status: 'replied' } }], c: [{ pageId: 'p4', title: 'Quatre' }] } };
  test('notionHolding : les sessions qui attendent, `replied` quand une réponse est à remettre', () => {
    expect([...notionHolding(board)]).toEqual([['a', 'open'], ['b', 'replied']]);
    expect(notionHolding(null).size).toBe(0); expect(notionHolding({ sessions: [] }).size).toBe(0);
  });
  test('notionAlertsDue : après un jour sans réponse, une fois, pour une session ouverte', () => {
    const alerted = new Set<string>(), sessions = [{ sessionId: 'a', pid: 7 }];
    expect(notionAlertsDue(board, alerted, { now: 1000 + ALERT_MS - 1, sessions })).toEqual([]);
    expect(notionAlertsDue(board, alerted, { now: 1000 + ALERT_MS, sessions })).toMatchObject([{ session: { sessionId: 'a', pid: 7 }, text: 'Une' }]);
    expect(notionAlertsDue(board, alerted, { now: 1000 + ALERT_MS * 2, sessions })).toEqual([]);
  });
  test('joinWaits : la source principale garde son résumé, les retenues et les alertes s\'ajoutent', () => {
    const main = { summary: () => 'résumé', forget: () => {}, holding: () => new Map<string, Hold>([['a', 'note'], ['z', 'open']]), alerts: () => [{ session: { sessionId: 'z', pid: 1 }, title: 't', text: '', who: '' }], digests: () => [{ title: 'd', text: '' }] };
    const all = joinWaits(main, [{ holding: () => notionHolding(board), alerts: () => [{ session: { sessionId: 'a', pid: 7 }, title: 'n', text: '', who: '' }] }]);
    expect(all.summary()).toBe('résumé'); expect(all.digests(0)).toHaveLength(1);
    expect([...all.holding()]).toEqual([['a', 'note'], ['z', 'open'], ['b', 'replied']]);
    expect(all.alerts({ now: 0, sessions: [] }).map((a) => a.title)).toEqual(['t', 'n']);
  });
});

describe('notionUndeliveredDue', () => {
  const now = 10 * 3600_000, sessions = [{ sessionId: 'a', pid: 7, title: 'Session A', status: 'idle' }];
  const links = (o: Record<string, unknown> = {}) => ({ p1: { sessionId: 'a', at: 1, title: 'Une', url: '', error: 'remise impossible : invite non vide', errorSince: now - UNDELIVERED_AFTER_MS, ...o } });
  test('page en échec depuis le délai : annoncée une fois, puis de nouveau au rythme long', () => {
    const a = notionUndeliveredDue(links(), { now, sessions }, now - 2000);
    expect(a).toHaveLength(1);
    expect(a[0]!.session).toEqual({ sessionId: 'a', pid: 7 });
    expect(a[0]!.title).toContain('15 min'); expect(a[0]!.text).toContain('Une'); expect(a[0]!.text).toContain('invite non vide');
    expect(a[0]!.solo).toBe(true);
    expect(notionUndeliveredDue(links(), { now: now + 2000, sessions }, now)).toEqual([]);
    expect(notionUndeliveredDue(links(), { now: now + UNDELIVERED_AGAIN_MS, sessions }, now + UNDELIVERED_AGAIN_MS - 2000)).toHaveLength(1);
  });
  test('session fermée : annoncée sans session ; une seule annonce par session, pour la plus ancienne', () => {
    expect(notionUndeliveredDue(links({ error: 'session fermée' }), { now, sessions: [] }, now - 2000)[0]!.session).toEqual({ sessionId: null, pid: 0 });
    const two = { ...links({ errorSince: now - 60_000 }), p2: { sessionId: 'a', at: 1, title: 'Deux', url: '', error: 'x', errorSince: now - UNDELIVERED_AFTER_MS } };
    const a = notionUndeliveredDue(two, { now, sessions }, now - 2000);
    expect(a).toHaveLength(1); expect(a[0]!.who).toBe('Deux');
  });
  test('page remise, échec sans date, session au travail, première passe, fichier absent : rien', () => {
    expect(notionUndeliveredDue(links({ deliveredAt: 5 }), { now, sessions }, now - 2000)).toEqual([]);
    expect(notionUndeliveredDue(links({ errorSince: undefined }), { now, sessions }, now - 2000)).toEqual([]);
    expect(notionUndeliveredDue(links(), { now, sessions: [{ ...sessions[0]!, status: 'busy' }] }, now - 2000)).toEqual([]);
    expect(notionUndeliveredDue(links(), { now, sessions }, 0)).toEqual([]);
    expect(notionUndeliveredDue(null, { now, sessions }, now - 2000)).toEqual([]);
  });
});
