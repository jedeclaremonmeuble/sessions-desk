// « Redémarrage prévu » sur un serveur Node réel (port de test, profil factice) : posé depuis la page, il se lit dans
// l'état, refuse les sessions neuves à tous et les envois qui ne viennent pas de la page, puis se retire. Aucune vraie
// session : les envois visent un pid inconnu, refusé ensuite pour cette raison-là s'il passe le garde.
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { buildFixture, post, startServer, waitState, type Fixture, type Srv } from './parity/harness.ts';

let fx: Fixture; let s: Srv;
beforeAll(async () => { fx = await buildFixture(); s = await startServer('node', fx); }, 60000);
afterAll(async () => { await s?.stop(); fx?.cleanup(); });

const page = { headers: { 'sec-fetch-site': 'same-origin' } };

describe('redémarrage prévu', () => {
  test('posé, il refuse ; retiré, tout repart', async () => {
    expect((await post(s, '/api/new', { cwd: fx.work, prompt: 'bonjour', model: '', branch: '' }, page)).code).not.toBe(409);
    expect((await post(s, '/api/reboot-planned', { on: true }, page)).json().planned).toMatchObject({ at: expect.any(Number) });
    const v = await waitState(s, (st) => st.rebootPlanned);
    // Les sessions factices du profil : celles qui travaillent ou attendent retiennent le redémarrage.
    expect(v.ready).toBe(false);
    expect(v.working).toEqual(expect.arrayContaining([expect.objectContaining({ title: 'Titre de E', why: 'au travail' }), expect.objectContaining({ title: 'Titre de D' })]));

    const fresh = await post(s, '/api/new', { cwd: fx.work, prompt: 'bonjour', model: '', branch: '' }, page);
    expect(fresh.code).toBe(409); expect(fresh.json()).toMatchObject({ rebootPlanned: true });
    expect((await post(s, '/api/reopen?id=aaaaaaaa-0000-0000-0000-000000000001', undefined, page)).code).toBe(409);
    // Envoi d'un veilleur, d'une session (`sd send`) : pas de Sec-Fetch-Site.
    const auto = await post(s, '/api/send?pid=999999', { text: '🔔 Relance Teams 1/2' });
    expect(auto.code).toBe(409); expect(auto.json().error).toMatch(/envoi automatique retenu|automatic message held back/);
    expect((await post(s, '/api/send-many', { pids: [999999], text: 'go' })).code).toBe(409);
    // Tapé dans la page : le garde le laisse passer (puis pid inconnu).
    expect((await post(s, '/api/send?pid=999999', { text: 'go' }, page)).code).toBe(400);
    // L'en-tête d'un pair ne vaut que relayé : posé seul, il ne suffit pas.
    expect((await post(s, '/api/send?pid=999999', { text: 'go' }, { headers: { 'x-sd-hand': '1' } })).code).toBe(409);

    expect((await post(s, '/api/reboot-planned', { on: false }, page)).json()).toEqual({ ok: true, planned: null });
    await waitState(s, (st) => !st.rebootPlanned);
    expect((await post(s, '/api/send?pid=999999', { text: 'go' })).code).toBe(400);
  });
  test('corps invalide', async () => {
    expect((await post(s, '/api/reboot-planned', '0', page)).code).toBe(400);
  });
});
