// Fusion entre deux postes : la route `/api/merge-note` et le choix d'un autre poste dans `/api/merge`, sur un serveur
// Node réel (port de test, profil factice). Un serveur de test n'a pas de tâche de fond : la remise à la session gardée est dans merge-far.test.ts.
import { afterAll, beforeAll, expect, test } from 'vitest';
import { buildFixture, call, post, sleep, startServer, TS_ORIGIN, TS_OWNER, type Fixture, type Srv } from './parity/harness.ts';

const FROM = '99999999-1111-4111-8111-111111111111', ID = '33333333-3333-4333-8333-333333333333';
const NOTE = '# Passation\n\n' + 'Le travail en est là, voici ce qui reste à faire. '.repeat(10);
let fx: Fixture; let s: Srv;
beforeAll(async () => { fx = await buildFixture(); s = await startServer('node', fx, ['--primary']); }, 60000);
afterAll(async () => { await s?.stop(); fx?.cleanup(); });

const packet = (o: object = {}): string => JSON.stringify({ v: 1, id: ID, from: FROM, to: fx.ids.A, title: 'Chantier A', machine: 'portable', note: NOTE, repo: '', branch: 'feat/x', commit: '', ahead: 0, dirty: 0, ...o });
const peer = (body: string, headers: Record<string, string> = { 'x-sd-peer': '1' }) =>
  call(s, '/api/merge-note', { method: 'POST', body, origin: TS_ORIGIN, headers: { 'tailscale-user-login': TS_OWNER, 'x-forwarded-for': '100.64.0.2', ...headers } });

test('refusé : sans l’en-tête entre postes, autre identité, paquet mal formé, session absente', async () => {
  const bare = await peer(packet(), {}); expect(bare.code).toBe(403);
  expect((await peer(packet(), { 'x-sd-peer': '1', 'tailscale-user-login': 'intrus@example.com' })).code).toBe(403);
  expect((await peer(packet({ note: 'court' }))).code).toBe(400);
  const gone = await peer(packet({ to: '77777777-7777-4777-8777-777777777777' })); expect(gone.code).toBe(409); expect(gone.json().error).toMatch(/introuvable/);
  expect((await call(s, '/api/state')).json().handoffs.jobs).toEqual([]);
});
test('vérification, puis réception : le même paquet reçu deux fois ne fait qu’une fusion', async () => {
  const ready = await peer(JSON.stringify({ v: 1, check: true, to: fx.ids.A })); expect(ready.code, ready.body).toBe(200); expect(ready.json()).toMatchObject({ stage: 'ready', toTitle: 'Titre choisi pour A' });
  for (let i = 0; i < 2; i++) expect((await peer(packet())).json()).toMatchObject({ stage: 'delivering' });
  let jobs: Record<string, unknown>[] = [];
  for (let i = 0; i < 30 && !jobs.length; i++) { await sleep(100); jobs = (await call(s, '/api/state')).json().handoffs.jobs; }
  expect(jobs).toHaveLength(1); expect(jobs[0]).toMatchObject({ from: FROM, to: fx.ids.A, farFrom: 'portable', merge: true, stage: 'delivering' }); expect(jobs[0]).not.toHaveProperty('file');
});
test('fusion demandée vers un poste inconnu, ou mal nommé : refusée, rien de tapé', async () => {
  expect((await post(s, `/api/merge?pid=${fx.pids.B}`, { to: fx.ids.A, machine: 'inconnu' })).json().error).toMatch(/inconnu/);
  expect((await post(s, `/api/merge?pid=${fx.pids.B}`, { to: fx.ids.A, machine: '../x' })).code).toBe(400);
});
