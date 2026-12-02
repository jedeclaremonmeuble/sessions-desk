// Lecture faite juste après un geste : `/api/state` et `/api/closed` sont servis depuis une copie gardée, recalculée
// par la boucle. La copie d'avant le geste ne doit pas être rendue à la page qui vient de le faire : une session tout
// juste fermée n'était plus parmi les ouvertes et pas encore parmi les fermées. Serveur Node réel, profil factice.
// Le geste pris ici est un tag : il change les deux listes sans toucher à une console.
import { afterAll, beforeAll, expect, test } from 'vitest';
import { buildFixture, call, post, sleep, startServer, type Fixture, type Srv } from './parity/harness.ts';

let fx: Fixture; let s: Srv;
beforeAll(async () => { fx = await buildFixture(); s = await startServer('node', fx); }, 60000);
afterAll(async () => { await s?.stop(); fx?.cleanup(); });

type Tag = { axis: string; v: string };
type Row = { sessionId: string; tags: Tag[] | null };
const has = (rows: Row[], id: string): boolean | null => {
  const r = rows.find((x) => x.sessionId === id);
  return r ? (r.tags ?? []).some((t) => t.axis === 'outil' && t.v === 'infra') : null;
};
const closedRows = async (): Promise<Row[]> => (await call(s, '/api/closed')).json().closed ?? [];
const openRows = async (): Promise<Row[]> => (await call(s, '/api/state')).json().sessions ?? [];

test('fermées : la liste lue juste après un geste le contient déjà', async () => {
  // Une session fermée n'est listée qu'une fois son transcript lu.
  for (const end = Date.now() + 30000; has(await closedRows(), fx.ids.H) === null && Date.now() < end;) await sleep(300);
  expect(has(await closedRows(), fx.ids.H)).toBe(false);
  // Plusieurs allers-retours, chacun lu sans attendre : la copie gardée d'avant le geste dirait l'inverse.
  for (const on of [true, false, true, false, true, false]) {
    expect((await post(s, '/api/tags', { id: fx.ids.H, axis: 'outil', v: 'infra', on })).code).toBe(200);
    expect(has(await closedRows(), fx.ids.H), `tag ${on ? 'posé' : 'retiré'}`).toBe(on);
  }
}, 60000);

test('ouvertes : l’état lu juste après un geste le contient déjà', async () => {
  for (const on of [true, false, true, false, true, false]) {
    expect((await post(s, '/api/tags', { id: fx.ids.B, axis: 'outil', v: 'infra', on })).code).toBe(200);
    expect(has(await openRows(), fx.ids.B), `tag ${on ? 'posé' : 'retiré'}`).toBe(on);
  }
}, 60000);
