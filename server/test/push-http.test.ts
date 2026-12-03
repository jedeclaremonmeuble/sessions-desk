// Module « push » sur un serveur Node réel (port de test, profil factice) : routes absentes module éteint ; allumé à
// chaud, la clé, l'abonnement d'un appareil et son retrait ; le service worker servi. Aucun envoi : rien ne sort.
import { createECDH } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { buildFixture, call, post, startServer, waitState, type Fixture, type Srv } from './parity/harness.ts';

let fx: Fixture; let s: Srv; let file: string;
beforeAll(async () => { fx = await buildFixture(); file = join(fx.root, 'sessions-desk-config.json'); s = await startServer('node', fx); }, 60000);
afterAll(async () => { await s?.stop(); fx?.cleanup(); });

const sub = (endpoint = 'https://fcm.googleapis.com/fcm/send/abc') => { const e = createECDH('prime256v1'); e.generateKeys();
  return { endpoint, keys: { p256dh: e.getPublicKey().toString('base64url'), auth: Buffer.alloc(16, 3).toString('base64url') }, label: 'Android · Chrome' }; };

describe('module éteint', () => {
  test('ses routes n’existent pas ; le service worker est un fichier de la page', async () => {
    expect((await call(s, '/api/push')).code).toBe(404);
    expect((await post(s, '/api/push/subscribe', sub())).code).toBe(404);
    const sw = await call(s, '/sw.js');
    expect(sw.code).toBe(200);
    expect(String(sw.headers['content-type'])).toContain('javascript');
    expect(sw.body).toContain("addEventListener('push'");
  });
});

describe('module allumé à chaud', () => {
  test('la clé, puis un appareil s’abonne, se réabonne sans doublon, et se retire', async () => {
    const cfg = JSON.parse(readFileSync(file, 'utf8'));
    cfg.modules = { ...cfg.modules, push: {} };
    writeFileSync(file, JSON.stringify(cfg));
    await waitState(s, (st) => st.modules?.push === true);
    const k = (await call(s, '/api/push')).json();
    expect(Buffer.from(k.key, 'base64url')).toHaveLength(65);
    expect(k.devices).toBe(0);
    const a = sub();
    expect((await post(s, '/api/push/subscribe', a)).json()).toEqual({ ok: true, devices: 1 });
    expect((await post(s, '/api/push/subscribe', a)).json()).toEqual({ ok: true, devices: 1 });
    expect((await call(s, '/api/push')).json()).toEqual({ key: k.key, devices: 1 });
    const kept = JSON.parse(readFileSync(join(fx.claude, 'state', 'sessions-dashboard-push.json'), 'utf8'));
    expect(kept.subs.map((x: { endpoint: string; label: string }) => [x.endpoint, x.label])).toEqual([[a.endpoint, 'Android · Chrome']]);
    expect((await post(s, '/api/push/unsubscribe', a)).json()).toEqual({ ok: true, removed: true });
    expect((await call(s, '/api/push')).json().devices).toBe(0);
  });
  test('une adresse qui n’est pas celle d’un service de notification est refusée : le serveur ne l’appellera pas', async () => {
    for (const e of ['http://localhost:8765/api/stop', 'https://example.com/push', 'https://fcm.googleapis.com.example.com/x']) {
      const r = await post(s, '/api/push/subscribe', sub(e));
      expect(r.code, e).toBe(400);
      expect((await post(s, '/api/push/test', sub(e))).code, e).toBe(400);
    }
    expect((await call(s, '/api/push')).json().devices).toBe(0);
    expect(existsSync(file)).toBe(true);
  });
});
