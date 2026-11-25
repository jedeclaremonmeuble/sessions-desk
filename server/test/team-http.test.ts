// Équipe : la route de dépôt d'un transfert, sur un serveur Node réel (port de test, profil factice). C'est la SEULE
// route ouverte à un autre que le propriétaire du poste : ce fichier vérifie qu'elle n'ouvre rien d'autre.
import { readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { gzipSync } from 'node:zlib';
import { ACTIONS, MAX_BODY, REMOTE_NEVER, REMOTE_OK, TEAM_HISTORY, TEAM_OFFER, TEAM_ROUTES } from '../src/http.ts';
import { buildFixture, call, post, sleep, startServer, TS_ORIGIN, TS_OWNER, type Fixture, type Srv } from './parity/harness.ts';

const ALEX = 'alex@example.com', INTRUS = 'intrus@example.com';
const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222', C = '33333333-3333-4333-8333-333333333333';
const NOTE = '# Passation\n\n' + 'Le travail en est là, voici ce qui reste à faire. '.repeat(10);
const offer = (id = B, o: object = {}): string => JSON.stringify({ v: 1, id, title: 'Chantier A', note: NOTE, message: 'à toi', sessionId: A,
  repo: 'https://git.example.com/moi/appli.git', branch: 'feat/x', commit: 'abcdef1234567890', ahead: 0, dirty: 0, tags: [], sentAt: 1, ...o });

let fx: Fixture; let s: Srv;
beforeAll(async () => {
  fx = await buildFixture();
  const file = join(fx.root, 'sessions-desk-config.json'), cfg = JSON.parse(readFileSync(file, 'utf8'));
  cfg.modules.team = { members: [{ name: 'Alex', login: ALEX, machine: 'alex-pc' }] };
  writeFileSync(file, JSON.stringify(cfg));
  s = await startServer('node', fx);
}, 60000);
afterAll(async () => { await s?.stop(); fx?.cleanup(); });

/** Appel d'un autre poste, tel que `tailscale serve` le transmet : identité attestée, pas d'Origin. */
const from = (login: string | null, body: string, o: { peer?: boolean; origin?: string; method?: string; path?: string } = {}) =>
  call(s, o.path ?? TEAM_OFFER, { method: o.method ?? 'POST', ...(o.method === 'GET' ? {} : { body }), origin: o.origin ?? null,
    headers: { ...(login ? { 'tailscale-user-login': login } : {}), ...(o.peer === false ? {} : { 'x-sd-peer': '1' }), 'x-forwarded-for': '100.64.0.2' } });
/** Dépôt d'un paquet ANNONCÉ à `bytes` octets, dont le corps n'est pas envoyé : le serveur juge sur la longueur annoncée.
 *  Envoyer le corps ferait dépendre le test de l'instant : le serveur répond 413 puis coupe sans attendre la fin du corps,
 *  et le client qui écrit encore voit la coupure (ECONNRESET) au lieu de la réponse. Ici il n'écrit rien : il lit le 413. */
const announced = (login: string, bytes: number): Promise<number> => new Promise((ok, ko) => {
  const rq = request({ host: '127.0.0.1', port: s.port, path: TEAM_OFFER, method: 'POST', timeout: 30000,
    headers: { host: `localhost:${s.port}`, 'content-type': 'application/json; charset=utf-8', 'content-length': String(bytes),
      'tailscale-user-login': login, 'x-sd-peer': '1', 'x-forwarded-for': '100.64.0.2' } }, (res) => {
    res.resume(); res.on('end', () => { rq.destroy(); ok(res.statusCode ?? 0); });
  });
  rq.on('timeout', () => rq.destroy(new Error('délai dépassé'))); rq.on('error', ko);
  rq.flushHeaders();
});
type Row = { id: string; from: string; state: string; history?: boolean; historyBytes?: number };
const inbox = async (): Promise<Row[]> => (await call(s, '/api/state')).json().team.inbox;
/** L'état servi est un instantané (recalculé chaque seconde, et juste après une action) : on attend qu'il dise `ok`. */
const inboxWhen = async (ok: (rows: Row[]) => boolean): Promise<Row[]> => {
  let rows = await inbox();
  for (let i = 0; i < 60 && !ok(rows); i++) { await sleep(100); rows = await inbox(); }
  return rows;
};

describe('jeux de routes', () => {
  test('lire un transfert reçu : à distance aussi ; envoyer, écarter : des actions ; accepter : jamais à distance', () => {
    expect(REMOTE_OK.has('/api/team/item')).toBe(true);
    for (const r of ['/api/team/send', '/api/team/accept', '/api/team/dismiss']) { expect(ACTIONS.has(r), r).toBe(true); expect(TEAM_ROUTES.has(r), r).toBe(true); expect(REMOTE_OK.has(r), r).toBe(false); }
    expect(REMOTE_NEVER.has('/api/team/accept')).toBe(true);
    // Le dépôt n'est ni une action de la page, ni une lecture à distance : sa règle est à part (offerAccess).
    for (const set of [ACTIONS, REMOTE_OK, REMOTE_NEVER, TEAM_ROUTES]) for (const r of [TEAM_OFFER, TEAM_HISTORY]) expect(set.has(r), r).toBe(false);
  });
});

describe('dépôt d’un transfert', () => {
  test('refusé : identité hors de l’équipe, absente, appel local, depuis une page, sans l’en-tête entre postes, GET', async () => {
    expect((await from(INTRUS, offer())).code).toBe(403);
    expect((await from(null, offer())).code).toBe(403);
    expect((await call(s, TEAM_OFFER, { method: 'POST', body: offer(), headers: { 'x-sd-peer': '1' } })).code).toBe(403);   // local : aucune identité
    expect((await from(ALEX, offer(), { origin: 'https://alex-pc.example.ts.net' })).code).toBe(403);
    expect((await from(ALEX, offer(), { peer: false })).code).toBe(403);
    expect((await from(ALEX, '', { method: 'GET' })).code).toBe(403);
    expect(await inbox()).toEqual([]);
  });
  test('un membre dépose : le transfert attend dans la boîte, rien d’autre ne se passe', async () => {
    const before = (await call(s, '/api/state')).json().sessions.length;
    const r = await from(ALEX, offer());
    expect(r.code).toBe(200); expect(r.json()).toEqual({ ok: true });
    expect((await from(ALEX, offer(B, { title: 'réécrit' }))).json()).toEqual({ ok: true, known: true });
    expect(await inboxWhen((r) => r.length > 0)).toEqual([expect.objectContaining({ id: B, from: 'Alex', title: 'Chantier A', state: 'new', session: null })]);
    const it = (await call(s, '/api/team/item?id=' + B)).json();
    expect(it.note).toBe(NOTE); expect(it.from).toBe('Alex');
    expect((await call(s, '/api/state')).json().sessions.length).toBe(before);
    // L'état ne porte ni la note ni les identités.
    const st = (await call(s, '/api/state')).body;
    expect(st).not.toContain('Le travail en est là'); expect(st).not.toContain(ALEX);
  });
  test('paquet mal formé : 400 ; trop gros : 413', async () => {
    expect((await from(ALEX, '{"v":1}')).code).toBe(400);
    expect((await from(ALEX, 'pas du json')).code).toBe(400);
    // Corps au-delà de 1 Mo : refusé sans être lu, puis la connexion est coupée. Selon l'instant, le client lit le 413
    // ou voit la coupure pendant qu'il envoie encore : les deux disent le refus, et rien n'est entré dans la boîte.
    const big = await from(ALEX, offer(C, { note: 'x'.repeat(1024 * 1024 + 10) })).then((r) => r.code, (e: NodeJS.ErrnoException) => e.code);
    expect([413, 'ECONNRESET', 'EPIPE', 'ECONNABORTED']).toContain(big);
    // Longueur annoncée seule, sans corps : plus de course avec la coupure, le serveur doit répondre 413.
    expect(await announced(ALEX, MAX_BODY + 1)).toBe(413);
    expect((await inbox()).map((i) => i.id)).toEqual([B]);
  });
  test('être membre n’ouvre RIEN d’autre : ni lecture, ni action, ni la boîte elle-même', async () => {
    for (const path of ['/', '/api/state', '/api/closed', '/api/team/item?id=' + B, '/api/transcript?id=' + A, '/api/screen?pid=1'])
      expect((await from(ALEX, '', { method: 'GET', path })).code, path).toBe(403);
    for (const path of ['/api/team/accept', '/api/team/dismiss', '/api/team/send?pid=1', '/api/send?pid=1', '/api/new', '/api/stop'])
      expect((await from(ALEX, JSON.stringify({ id: B }), { path })).code, path).toBe(403);
    expect((await inbox())[0]!.state).toBe('new');
  });
});

describe('boîte de réception, côté propriétaire', () => {
  const owner = { 'tailscale-user-login': TS_OWNER, 'x-forwarded-for': '100.64.0.1' };
  test('accepter : jamais à distance, même pour le propriétaire ; sur le poste, seulement dans un dossier proposé', async () => {
    expect((await call(s, '/api/team/accept', { method: 'POST', origin: TS_ORIGIN, body: JSON.stringify({ id: B, cwd: fx.work }), headers: owner })).code).toBe(403);
    expect((await call(s, '/api/team/item?id=' + B, { headers: owner })).code).toBe(200);             // lire, oui
    expect((await post(s, '/api/team/accept', { id: B, cwd: 'C:\\pas\\propose' })).json().error).toMatch(/dossier non proposé/);
    expect((await post(s, '/api/team/accept', { id: C, cwd: fx.work })).code).toBe(404);
    expect((await inbox())[0]!.state).toBe('new');
  });
  test('écarter : le transfert n’est plus à traiter, et ne s’accepte plus', async () => {
    expect((await post(s, '/api/team/dismiss', { id: B })).json()).toEqual({ ok: true });
    expect((await inboxWhen((r) => r[0]?.state === 'dismissed'))[0]!.state).toBe('dismissed');
    expect((await post(s, '/api/team/accept', { id: B, cwd: fx.work })).json().error).toMatch(/déjà traité/);
  });
  test('envoyer : session inconnue ⇒ 400 ; membre inconnu ⇒ refus dit', async () => {
    expect((await post(s, '/api/team/send?pid=999999', { to: 'Alex' })).code).toBe(400);
    const pid = (await call(s, '/api/state')).json().sessions.find((x: { headless?: boolean }) => !x.headless).pid;
    expect((await post(s, `/api/team/send?pid=${pid}`, { to: 'Inconnu' })).json().error).toMatch(/membre inconnu/);
  });
});

describe('conversation complète d’un transfert', () => {
  const D = '44444444-4444-4444-8444-444444444444';
  const TRANSCRIPT = JSON.stringify({ type: 'user', sessionId: A, message: { role: 'user', content: 'bonjour' } }) + '\n';
  const history = (login: string | null, id: string, body: Buffer, o: { peer?: boolean; origin?: string } = {}) =>
    call(s, `${TEAM_HISTORY}?id=${id}`, { method: 'POST', body, origin: o.origin ?? null,
      headers: { ...(login ? { 'tailscale-user-login': login } : {}), ...(o.peer === false ? {} : { 'x-sd-peer': '1' }), 'x-forwarded-for': '100.64.0.2', 'content-type': 'application/gzip' } });

  test('mêmes refus que le dépôt, et seulement pour un transfert qui l’a annoncée', async () => {
    expect((await from(ALEX, offer(D, { history: true }))).code).toBe(200);
    const gz = gzipSync(Buffer.from(TRANSCRIPT));
    expect((await history(INTRUS, D, gz)).code).toBe(403);
    expect((await history(null, D, gz)).code).toBe(403);
    expect((await history(ALEX, D, gz, { peer: false })).code).toBe(403);
    expect((await history(ALEX, D, gz, { origin: 'https://alex-pc.example.ts.net' })).code).toBe(403);
    expect((await history(ALEX, C, gz)).code).toBe(404);                       // aucun transfert de cet identifiant
    expect((await history(ALEX, B, gz)).code).toBe(409);                       // déjà écarté, et n'en annonçait pas
    expect((await history(ALEX, D, Buffer.from('pas du gzip'))).code).toBe(400);
    expect((await inboxWhen((r) => r.some((x) => x.id === D))).find((x) => x.id === D)).toMatchObject({ history: true, historyBytes: 0 });
  });
  test('un membre l’envoie : elle est là, et la boîte le dit', async () => {
    const r = await history(ALEX, D, gzipSync(Buffer.from(TRANSCRIPT)));
    expect(r.code).toBe(200); expect(r.json()).toEqual({ ok: true });
    const row = (await inboxWhen((rows) => (rows.find((x) => x.id === D)?.historyBytes ?? 0) > 0)).find((x) => x.id === D)!;
    expect(row.historyBytes).toBe(Buffer.byteLength(TRANSCRIPT));
    expect((await call(s, '/api/team/item?id=' + D)).json().historyBytes).toBe(Buffer.byteLength(TRANSCRIPT));
    // La conversation n'est servie par aucune route : elle ne se lit qu'une fois le transfert accepté, sur le poste.
    expect((await call(s, '/api/state')).body).not.toContain('bonjour');
  });
  test('reprise complète : jamais à distance ; écarter fait disparaître la conversation', async () => {
    const owner = { 'tailscale-user-login': TS_OWNER, 'x-forwarded-for': '100.64.0.1' };
    expect((await call(s, '/api/team/accept', { method: 'POST', origin: TS_ORIGIN, body: JSON.stringify({ id: D, cwd: fx.work, full: true }), headers: owner })).code).toBe(403);
    expect((await post(s, '/api/team/accept', { id: D, cwd: 'C:\\pas\\propose', full: true })).json().error).toMatch(/dossier non proposé/);
    expect((await post(s, '/api/team/dismiss', { id: D })).json()).toEqual({ ok: true });
    const row = (await inboxWhen((rows) => rows.find((x) => x.id === D)?.state === 'dismissed')).find((x) => x.id === D)!;
    expect(row).toMatchObject({ state: 'dismissed', historyBytes: 0 });
  });
});
