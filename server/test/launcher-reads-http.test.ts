// Lectures du lanceur par une commande externe (/api/launcher/delivery-diff, /hd, /cards) : servies HORS de la file des
// actions. Contre une FAUSSE commande du lanceur (SD_LAUNCHER_CLI) qui met trois secondes à répondre — jamais la vraie.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { buildFixture, call, sleep, startServer, type Fixture, type Srv } from './parity/harness.ts';

const dir = mkdtempSync(join(tmpdir(), 'sd-lectures-'));
const cli = join(dir, 'fake_cli.py');
writeFileSync(cli, ['import json, sys, time', 'time.sleep(3)', 'print(json.dumps({"hd": int(sys.argv[2]), "changed": False}))'].join('\n'), 'utf8');

let fx: Fixture, s: Srv;
const before = process.env.SD_LAUNCHER_CLI;
beforeAll(async () => {
  process.env.SD_LAUNCHER_CLI = cli;                    // lu par le serveur lancé, qui hérite de l'environnement
  fx = await buildFixture();
  s = await startServer('node', fx);
}, 120_000);
afterAll(async () => {
  if (before === undefined) delete process.env.SD_LAUNCHER_CLI; else process.env.SD_LAUNCHER_CLI = before;
  await s?.stop(); fx?.cleanup?.();
  rmSync(dir, { recursive: true, force: true });
});

describe('lectures du lanceur hors de la file', () => {
  test('une lecture lente ne retient pas les requêtes de la file', async () => {
    const t0 = Date.now();
    const slow = call(s, '/api/launcher/delivery-diff?hd=111111').then((r) => ({ r, ms: Date.now() - t0 }));
    await sleep(300);                                   // la commande du lanceur tourne
    const t1 = Date.now();
    const queued = await call(s, '/api/folders');       // route servie par la file
    expect(queued.code).toBe(200);
    expect(Date.now() - t1).toBeLessThan(2000);         // dans la file, elle aurait attendu la fin de la lecture
    const d = await slow;
    expect(d.r.code).toBe(200);
    expect(d.r.json()).toEqual({ hd: 111111, changed: false });
    expect(d.ms).toBeGreaterThanOrEqual(2500);          // la lecture a bien duré : c'est elle qui était lente
  }, 30_000);

  test('numéro invalide : refus immédiat, rien n\'est lancé ; POST refusé comme avant', async () => {
    const t0 = Date.now();
    expect((await call(s, '/api/launcher/delivery-diff?hd=abc')).json()).toEqual({ error: 'demande invalide' });
    expect(Date.now() - t0).toBeLessThan(1500);
    expect((await call(s, '/api/launcher/delivery-diff?hd=1', { method: 'POST', origin: s.base })).code).toBe(403);
  });
});
