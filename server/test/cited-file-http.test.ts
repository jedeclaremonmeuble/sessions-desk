// Fichier cité par son chemin absolu, hors des dossiers de la session, sur un serveur Node réel : il est trouvé et
// téléchargeable dès la première demande, sans que /api/indicators ait d'abord été lu (la page dessine la conversation
// avant de recevoir les indicateurs).
import { appendFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { buildFixture, call, startServer, type Fixture, type Srv } from './parity/harness.ts';

let fx: Fixture; let s: Srv; let patch: string; let other: string;
const said = (text: string): string => JSON.stringify({ parentUuid: 'x', type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] }, timestamp: new Date().toISOString() }) + '\n';
const transcript = (id: string): string => {
  const root = join(fx.claude, 'projects');
  return readdirSync(root).map((d) => join(root, d, `${id}.jsonl`)).find((f) => existsSync(f))!;
};
beforeAll(async () => {
  fx = await buildFixture();
  const dir = join(fx.root, 'ailleurs'); mkdirSync(dir);
  patch = join(dir, 'HD-111111-correctif.patch'); other = join(dir, 'jamais-cite.patch');
  writeFileSync(patch, '--- a/x.php\n+++ b/x.php\n'); writeFileSync(other, 'x');
  appendFileSync(transcript(fx.ids.H), said(`Le patch est dans \`${patch}\`.`));
  s = await startServer('node', fx);
}, 60000);
afterAll(async () => { await s?.stop(); fx?.cleanup(); });

describe('fichier cité par chemin absolu, hors des dossiers de la session', () => {
  const q = (name: string): string => `id=${fx.ids.H}&name=${encodeURIComponent(name)}`;
  test('trouvé à la première demande, avant toute lecture des indicateurs', async () => {
    const r = await call(s, `/api/files?id=${fx.ids.H}&names=${encodeURIComponent(`${patch}\n${other}`)}`);
    expect(Object.keys(r.json().found)).toEqual([patch]);
  });
  test('téléchargé ; un fichier voisin que la session n’a pas cité reste refusé', async () => {
    const r = await call(s, `/api/file?${q(patch)}&dl=1`);
    expect(r.code).toBe(200);
    expect(r.body).toContain('+++ b/x.php');
    expect((await call(s, `/api/file?${q(other)}&dl=1`)).code).toBe(404);
  });
  test('cité après coup : trouvé sans attendre une nouvelle lecture des indicateurs', async () => {
    const late = join(fx.root, 'ailleurs', 'export.csv'); writeFileSync(late, 'a;b\n');
    expect((await call(s, `/api/file?${q(late)}`)).code).toBe(404);
    appendFileSync(transcript(fx.ids.H), said(`Export déposé dans \`${late}\`.`));
    expect((await call(s, `/api/file?${q(late)}`)).code).toBe(200);
  });
});
