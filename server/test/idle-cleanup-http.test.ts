// Ménage des sessions au repos contre un VRAI serveur (port de test, profil factice) : la demande de fermeture passe ses
// contrôles d'origine et le résultat se relit. Un serveur simulé accepte tout et ne voit pas un refus. Seul le premier
// état est inventé (une session terminée, au pid inexistant) : aucune session du profil n'est visée.
import { afterAll, beforeAll, expect, test } from 'vitest';
import { cleanup, DEFAULT_RULE, type Io } from '../src/idle-cleanup.ts';
import { buildFixture, startServer, type Fixture, type Srv } from './parity/harness.ts';

let fx: Fixture; let s: Srv;
beforeAll(async () => { fx = await buildFixture(); s = await startServer('node', fx); }, 60000);
afterAll(async () => { await s?.stop(); fx?.cleanup(); });

test('la demande est acceptée, la fermeture suivie jusqu’au bout', async () => {
  const now = Date.now(); let first = true;
  const gone = { pid: 99999999, sessionId: '11111111-1111-1111-1111-111111111111', title: 'Chantier A', status: 'idle', headless: false, done: false, reply: 'Livré.',
    git: { worktree: false }, prInfo: { state: 'MERGED' }, statusSince: now - 30 * 3600e3 };
  const io: Io = { now: () => Date.now(), sleep: () => new Promise((ok) => setTimeout(ok, 200)), fetch: async (url, init) => {
    if (first) { first = false; return new Response(JSON.stringify({ now, sessions: [gone] })); }
    return fetch(url, init);
  } };
  // Le serveur ne connaît pas ce pid : il n'a rien à fermer, et le dit. L'important est que la demande ait été admise.
  expect(await cleanup(s.base, DEFAULT_RULE, false, io)).toMatchObject({ status: 'ok', level: 'ok', summary: '0 session fermée · 0 gardée' });
}, 60000);
