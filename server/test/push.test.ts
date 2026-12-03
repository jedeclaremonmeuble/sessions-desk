// Module « push » (push.ts) : le réglage, ce qui est accepté d'un abonnement, le chiffrement rejoué sur l'exemple de la
// norme (RFC 8291, annexe A), la signature VAPID vérifiée avec la clé publique, et les envois avec un service simulé.
import { createECDH, createDecipheriv, createHmac, createPublicKey, verify } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { applySettings, RESTART_KEYS } from '../src/config.ts';
import { PROTECTED } from '../src/config-edit.ts';
import { DEFAULT_CONTACT, encrypt, endpointOk, MAX_SUBS, newVapidKeys, parsePush, payload, Push, readSub, vapidHeader, type PushSub } from '../src/push.ts';

const u = (s: string): Buffer => Buffer.from(s, 'base64url');
// RFC 8291, annexe A : l'exemple PUBLIÉ par la norme (clés et sel de démonstration, connus de tous — aucun secret).
// Valeurs dans l'ordre de l'annexe : texte, clé privée du serveur, clé privée du navigateur, clé publique du
// navigateur, « authentication secret », sel, message chiffré attendu.
const A = ['When I grow up, I want to be a watermelon', 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94',
  'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', 'BTBZMqHH6r4Tts7J_aSIgg', 'DGv6ra1nlYgDCS1FRnbzlw',
  'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN'] as const;
const RFC = { plain: A[0], asPrivate: A[1], uaPrivate: A[2], uaPublic: A[3], auth: A[4], salt: A[5], body: A[6] };
const EP = 'https://fcm.googleapis.com/fcm/send/abc123';
const device = (): { sub: PushSub; priv: Buffer } => { const e = createECDH('prime256v1'); e.generateKeys(); return { priv: e.getPrivateKey(), sub: { endpoint: EP, p256dh: e.getPublicKey().toString('base64url'), auth: Buffer.alloc(16, 7).toString('base64url'), label: 'Téléphone', at: 1 } }; };
/** Ce que fait le navigateur à la réception : l'inverse de `encrypt`. */
function decrypt(body: Buffer, sub: PushSub, priv: Buffer): string {
  const salt = body.subarray(0, 16), idlen = body[20]!, as = body.subarray(21, 21 + idlen), ct = body.subarray(21 + idlen);
  const e = createECDH('prime256v1'); e.setPrivateKey(priv);
  const h = (k: Buffer, d: Buffer): Buffer => createHmac('sha256', k).update(d).digest();
  const ikm = h(h(u(sub.auth), e.computeSecret(as)), Buffer.concat([Buffer.from('WebPush: info\0'), u(sub.p256dh), as, Buffer.from([1])]));
  const prk = h(salt, ikm), d = createDecipheriv('aes-128-gcm', h(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16), h(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12));
  d.setAuthTag(ct.subarray(-16));
  const out = Buffer.concat([d.update(ct.subarray(0, -16)), d.final()]);
  expect(out.at(-1)).toBe(2);
  return out.subarray(0, -1).toString();
}

describe('parsePush', () => {
  test('objet vide : les sortes par défaut ; absent ou autre chose : éteint', () => {
    expect(parsePush({})).toEqual({ on: ['waiting', 'done'], contact: DEFAULT_CONTACT });
    for (const v of [undefined, null, false, true, 'oui', [], 1]) expect(parsePush(v)).toBeNull();
  });
  test('sortes et contact choisis ; une sorte inconnue ou un contact douteux éteint le module', () => {
    expect(parsePush({ on: ['point', 'waiting', 'point'], contact: 'mailto:moi@example.com' })).toEqual({ on: ['point', 'waiting'], contact: 'mailto:moi@example.com' });
    expect(parsePush({})).toEqual({ on: ['waiting', 'done'], contact: DEFAULT_CONTACT });
    for (const v of [{ on: ['waiting', 'tout'] }, { on: [] }, { on: 'waiting' }, { contact: 'moi@example.com' }, { contact: 'mailto:<moi@example.com>' }, { contact: 'http://example.com' }]) expect(parsePush(v)).toBeNull();
  });
});

describe('réglage', () => {
  test('protégé (il fait sortir des notifications du poste) et relu à chaud', () => {
    expect(PROTECTED).toContain('modules.push');
    expect(RESTART_KEYS).not.toContain('modules.push');
    const cfg = { modules: { push: null }, pinned: {}, bootKeys: {} } as never as Parameters<typeof applySettings>[0];
    const mod = parsePush({});
    applySettings(cfg, { error: null, warnings: [], ui: {}, modules: { tickets: null, team: null, events: [], push: mod }, delays: {}, peers: [] } as never);
    expect(cfg.modules.push).toBe(mod);
  });
});

describe('endpointOk, readSub', () => {
  test('les services de notification des navigateurs, en https, et rien d’autre', () => {
    for (const e of [EP, 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://web.push.apple.com/Qx', 'https://wns2-par02p.notify.windows.com/w/?token=x']) expect(endpointOk(e)).toBe(true);
    for (const e of ['http://fcm.googleapis.com/x', 'https://localhost:8765/api/stop', 'https://fcm.googleapis.com.example.com/x', 'https://example.com/fcm.googleapis.com', 'https://user' + '@fcm.googleapis.com/x',
      'https://fcm.googleapis.com:8443/x', 'https://notify.windows.com/x', 'file:///c:/x', '', null, 12]) expect(endpointOk(e)).toBe(false);
  });
  test('un abonnement complet, avec des clés de la bonne taille', () => {
    const { sub } = device();
    expect(readSub({ endpoint: EP, keys: { p256dh: sub.p256dh, auth: sub.auth }, label: ' Mon\ntéléphone ' }, 5)).toEqual({ ...sub, label: 'Mon téléphone', at: 5 });
    for (const v of [null, {}, { endpoint: EP }, { endpoint: 'https://example.com/x', keys: { p256dh: sub.p256dh, auth: sub.auth } }, { endpoint: EP, keys: { p256dh: 'AAAA', auth: sub.auth } },
      { endpoint: EP, keys: { p256dh: sub.p256dh, auth: 'AAAA' } }, { endpoint: EP, keys: { p256dh: sub.p256dh + '=', auth: sub.auth } }]) expect(readSub(v, 5)).toBeNull();
  });
});

describe('encrypt (RFC 8291)', () => {
  test('l’exemple de la norme, octet pour octet', () => {
    expect(encrypt(Buffer.from(RFC.plain), { p256dh: RFC.uaPublic, auth: RFC.auth }, u(RFC.salt), u(RFC.asPrivate)).toString('base64url')).toBe(RFC.body);
  });
  test('un message chiffré pour un appareil se déchiffre avec sa clé, et change à chaque envoi', () => {
    const { sub, priv } = device(), a = encrypt(Buffer.from('Bonjour « é »'), sub), b = encrypt(Buffer.from('Bonjour « é »'), sub);
    expect(decrypt(a, sub, priv)).toBe('Bonjour « é »');
    expect(a.equals(b)).toBe(false);
  });
});

describe('vapidHeader (RFC 8292)', () => {
  test('un jeton signé par la clé du serveur, pour l’origine du service, 12 h', () => {
    const keys = newVapidKeys(), h = vapidHeader(EP, keys, 'mailto:moi@example.com', 1_000_000);
    const m = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(h)!;
    expect(m[4]).toBe(keys.publicKey);
    expect(u(keys.publicKey)).toHaveLength(65);
    expect(JSON.parse(u(m[1]!).toString())).toEqual({ typ: 'JWT', alg: 'ES256' });
    expect(JSON.parse(u(m[2]!).toString())).toEqual({ aud: 'https://fcm.googleapis.com', exp: 1000 + 12 * 3600, sub: 'mailto:moi@example.com' });
    const pub = u(keys.publicKey), key = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') } });
    expect(verify('sha256', Buffer.from(`${m[1]}.${m[2]}`), { key, dsaEncoding: 'ieee-p1363' }, u(m[3]!))).toBe(true);
  });
});

describe('payload', () => {
  test('borné : un long texte de session ne dépasse pas un enregistrement', () => {
    const p = JSON.parse(payload({ kind: 'waiting', title: 't'.repeat(500), text: 'x'.repeat(5000), q: '?sel=abc', at: 9 })) as { title: string; text: string; q: string };
    expect(p.title).toHaveLength(120); expect(p.text).toHaveLength(400); expect(p.q).toBe('?sel=abc');
    expect(Buffer.byteLength(payload({ kind: 'waiting', title: 'é'.repeat(500), text: '€'.repeat(5000), q: '', at: 9 }))).toBeLessThan(3000);
  });
});

describe('Push', () => {
  const file = (): string => join(mkdtempSync(join(tmpdir(), 'sd-push-')), 'push.json');
  const mod = parsePush({})!, msg = { kind: 'waiting', title: 'Panier attend une réponse', text: 'Je continue ?', q: '?sel=abc', at: 1_000_000 };
  test('les clés sont créées une fois et gardées avec les abonnements', () => {
    const f = file(), p = new Push(f), k = p.publicKey(), { sub } = device();
    p.subscribe(sub); p.subscribe({ ...sub, label: 'Renommé' });
    expect(p.subs()).toEqual([{ ...sub, label: 'Renommé' }]);
    const again = new Push(f);
    expect(again.publicKey()).toBe(k);
    expect(again.subs()).toHaveLength(1);
    expect(JSON.parse(readFileSync(f, 'utf8')).keys.privateJwk.d).toBeTruthy();
    expect(again.unsubscribe(EP)).toBe(true);
    expect(new Push(f).subs()).toEqual([]);
  });
  test('au-delà du plafond, le plus ancien abonnement sort', () => {
    const p = new Push(file()), { sub } = device();
    for (let i = 0; i < MAX_SUBS + 2; i++) p.subscribe({ ...sub, endpoint: `${EP}${i}` });
    expect(p.subs()).toHaveLength(MAX_SUBS);
    expect(p.subs()[0]!.endpoint).toBe(`${EP}2`);
  });
  test('un envoi : chiffré pour l’appareil, signé, et seulement pour une sorte demandée', async () => {
    const calls: { url: string; headers: Record<string, string>; body: Buffer }[] = [];
    const p = new Push(file(), () => undefined, async (url, i) => { calls.push({ url, headers: i.headers, body: i.body }); return { status: 201 }; });
    const { sub, priv } = device(); p.subscribe(sub);
    expect(p.emit(mod, { ...msg, kind: 'deploy' })).toEqual([]);
    expect(p.emit(null, msg)).toEqual([]);
    expect(await Promise.all(p.emit(mod, msg))).toEqual([null]);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(EP);
    expect(calls[0]!.headers).toMatchObject({ 'Content-Encoding': 'aes128gcm', TTL: '3600' });
    expect(calls[0]!.headers.Authorization).toMatch(/^vapid t=/);
    expect(JSON.parse(decrypt(calls[0]!.body, sub, priv))).toEqual({ kind: 'waiting', title: msg.title, text: msg.text, q: '?sel=abc', at: 1_000_000 });
    expect(calls[0]!.body.toString('latin1')).not.toContain('Panier');
  });
  test('abonnement éteint (410) : retiré ; autre échec : signalé une fois par série', async () => {
    let status = 410; const failed: string[] = [];
    const p = new Push(file(), (l, w) => failed.push(`${l} : ${w}`), async () => { if (status === 0) throw new Error('réseau coupé'); return { status }; });
    const { sub } = device(); p.subscribe(sub);
    expect(await Promise.all(p.emit(mod, msg))).toEqual(['gone']);
    expect(p.subs()).toEqual([]); expect(failed).toEqual([]);
    p.subscribe(sub); status = 500;
    await Promise.all(p.emit(mod, msg)); await Promise.all(p.emit(mod, msg));
    status = 0; await Promise.all(p.emit(mod, msg));
    expect(failed).toEqual(['Téléphone : HTTP 500']);
    status = 201; await Promise.all(p.emit(mod, msg));
    status = 0; expect(await Promise.all(p.emit(mod, msg))).toEqual(['réseau coupé']);
    expect(failed).toHaveLength(2);
    expect(p.subs()).toHaveLength(1);
  });
});
