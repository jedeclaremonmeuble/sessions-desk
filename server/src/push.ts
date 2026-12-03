// MODULE « push » — les notifications du serveur poussées vers un navigateur dont la page est FERMÉE (un téléphone
// qui a installé la page sur son écran d'accueil, un autre ordinateur) : Web Push, la norme des navigateurs.
//   "modules": { "push": {} }            ou   { "push": { "on": ["waiting", "done"], "contact": "mailto:moi@example.com" } }
// Éteint par défaut : allumé, le serveur appelle le service de notification du navigateur abonné (celui de son
// éditeur : Google, Mozilla, Apple, Microsoft), aux mêmes moments que la notification du bureau.
//
// CE QUI SORT DU POSTE — le message (titre, dernières lignes de la session, lien) est CHIFFRÉ pour le navigateur
// abonné (RFC 8291, aes128gcm) : le service de notification le transporte sans pouvoir le lire. Il voit l'heure, la
// taille, et l'adresse d'abonnement que le navigateur a lui-même créée. Rien ne part tant qu'aucun appareil ne s'est
// abonné depuis la page (Affichage → Notifications sur cet appareil).
//
// - Un abonnement, c'est ce que le navigateur rend à `pushManager.subscribe` : une adresse (`endpoint`) et deux clés.
//   L'adresse est donnée par la page : le serveur n'appelle que les services connus (`PUSH_HOSTS`), en https — sans
//   cela une page pourrait lui faire appeler n'importe quelle adresse du réseau.
// - Le serveur signe chaque envoi avec sa paire de clés (VAPID, RFC 8292), créée au premier besoin et gardée avec
//   les abonnements dans le dossier d'état (`sessions-dashboard-push.json`), jamais dans le dépôt.
// - Un abonnement que le service dit éteint (404, 410) est retiré. Un envoi n'est jamais attendu par la boucle d'état.
// Aucune dépendance : node:crypto fait la signature et le chiffrement.
import { createCipheriv, createECDH, createHmac, createPrivateKey, generateKeyPairSync, randomBytes, sign, type JsonWebKey } from 'node:crypto';
import { KINDS, type EventKind } from './events.ts';
import { readJson, setContentAtomic } from './util.ts';

export interface PushModule { on: EventKind[]; contact: string }
export interface PushSub { endpoint: string; p256dh: string; auth: string; label: string; at: number }
export interface PushMessage { kind: string; title: string; text: string; q: string; at: number }

export const MAX_SUBS = 12, DEFAULT_ON: EventKind[] = ['waiting', 'done'], TTL_SECONDS = 3600, SEND_TIMEOUT_MS = 15_000;
/** Contact par défaut du jeton VAPID : une adresse réservée aux exemples, que personne ne lit. Certains services en veulent une vraie (`contact`). */
export const DEFAULT_CONTACT = 'mailto:push@example.com';
/** Les services de notification des navigateurs : tout autre hôte est refusé à l'abonnement et à l'envoi. */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^web\.push\.apple\.com$/, /^[a-z0-9-]+\.notify\.windows\.com$/];

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null);
const b64u = (b: Buffer): string => b.toString('base64url');
const unb64u = (s: string): Buffer => Buffer.from(s, 'base64url');
const B64U = /^[A-Za-z0-9_-]+$/;

/** `modules.push` : un objet, `{}` pour les valeurs par défaut, ou `{ on, contact }`. Une sorte inconnue dans `on`, ou un contact qui n'est ni `mailto:`
 *  ni `https://`, éteint le module — jamais élargi à « toutes », jamais un contact inventé. Pure. */
export function parsePush(v: unknown): PushModule | null {
  const o = obj(v); if (!o) return null;
  let on = [...DEFAULT_ON];
  if (o.on !== undefined) {
    if (!Array.isArray(o.on) || !o.on.length || !o.on.every((k) => (KINDS as readonly unknown[]).includes(k))) return null;
    on = [...new Set(o.on as EventKind[])];
  }
  let contact = DEFAULT_CONTACT;
  if (o.contact !== undefined) {
    if (typeof o.contact !== 'string' || o.contact.length > 200 || !/^(?:mailto:[^\s<>@]+@[^\s<>@]+|https:\/\/[^\s<>]+)$/.test(o.contact)) return null;
    contact = o.contact;
  }
  return { on, contact };
}

/** L'adresse d'un abonnement est-elle celle d'un service de notification connu, en https ? Pure. */
export function endpointOk(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== 'string' || endpoint.length > 1000) return false;
  let u: URL;
  try { u = new URL(endpoint); } catch { return false; }
  return u.protocol === 'https:' && !u.username && !u.password && (u.port === '' || u.port === '443') && PUSH_HOSTS.some((h) => h.test(u.hostname.toLowerCase()));
}

/** Ce que la page envoie (`PushSubscription.toJSON()` et un nom d'appareil) → un abonnement, ou null. Pure. */
export function readSub(v: unknown, now: number): PushSub | null {
  const o = obj(v), k = obj(o?.keys);
  if (!o || !k || !endpointOk(o.endpoint)) return null;
  const p = k.p256dh, a = k.auth;
  if (typeof p !== 'string' || typeof a !== 'string' || !B64U.test(p) || !B64U.test(a)) return null;
  // Clé publique P-256 non compressée (65 octets, 0x04 en tête) et secret de 16 octets : ce que la norme impose.
  const pk = unb64u(p);
  if (pk.length !== 65 || pk[0] !== 4 || unb64u(a).length !== 16) return null;
  const label = typeof o.label === 'string' ? o.label.replace(/[\x00-\x1f]+/g, ' ').trim().slice(0, 60) : '';
  return { endpoint: o.endpoint, p256dh: p, auth: a, label, at: now };
}

const hmac = (key: Buffer, data: Buffer): Buffer => createHmac('sha256', key).update(data).digest();

/** RFC 8291 : le corps chiffré d'un message pour l'abonné (`aes128gcm`, un seul enregistrement). `salt` et `local`
 *  (la clé privée éphémère de l'expéditeur) ne sont fournis que par les tests, pour rejouer l'exemple de la norme. */
export function encrypt(plain: Buffer, sub: Pick<PushSub, 'p256dh' | 'auth'>, salt: Buffer = randomBytes(16), local?: Buffer): Buffer {
  const ua = unb64u(sub.p256dh), auth = unb64u(sub.auth);
  const ecdh = createECDH('prime256v1');
  if (local) ecdh.setPrivateKey(local); else ecdh.generateKeys();
  const as = ecdh.getPublicKey(), secret = ecdh.computeSecret(ua);
  const ikm = hmac(hmac(auth, secret), Buffer.concat([Buffer.from('WebPush: info\0'), ua, as, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12);
  const c = createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([c.update(Buffer.concat([plain, Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const head = Buffer.alloc(21); salt.copy(head, 0); head.writeUInt32BE(4096, 16); head[20] = as.length;
  return Buffer.concat([head, as, body]);
}

export interface VapidKeys { publicKey: string; privateJwk: JsonWebKey }
/** Une paire de clés P-256 neuve : la clé publique telle que le navigateur l'attend (65 octets, base64url). */
export function newVapidKeys(): VapidKeys {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const j = publicKey.export({ format: 'jwk' });
  return { publicKey: b64u(Buffer.concat([Buffer.from([4]), unb64u(String(j.x)), unb64u(String(j.y))])), privateJwk: privateKey.export({ format: 'jwk' }) };
}
/** RFC 8292 : l'en-tête `Authorization` d'un envoi vers `endpoint`, valable 12 h. `aud` est l'origine du service. */
export function vapidHeader(endpoint: string, keys: VapidKeys, contact: string, now: number): string {
  const enc = (o: object): string => b64u(Buffer.from(JSON.stringify(o)));
  const unsigned = `${enc({ typ: 'JWT', alg: 'ES256' })}.${enc({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: contact })}`;
  const sig = sign('sha256', Buffer.from(unsigned), { key: createPrivateKey({ key: keys.privateJwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' });
  return `vapid t=${unsigned}.${b64u(sig)}, k=${keys.publicKey}`;
}

/** Ce qui part dans le message : borné, pour tenir dans un enregistrement (le service refuse au-delà de 4 Ko). Pure. */
export function payload(m: PushMessage): string {
  const cut = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
  return JSON.stringify({ kind: m.kind, title: cut(m.title, 120), text: cut(m.text, 400), q: m.q.slice(0, 300), at: m.at });
}

type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: Buffer; signal: AbortSignal }) => Promise<{ status: number }>;
interface Store { keys?: VapidKeys; subs?: PushSub[] }

/** Clés et abonnements, gardés dans `file` ; envois détachés. */
export class Push {
  readonly #file: string;
  readonly #fetch: Fetch;
  /** Rapporte un échec d'envoi (première fois d'une série, par appareil) : (nom de l'appareil, raison). */
  readonly #failed: (label: string, why: string) => void;
  #store: Store | null = null;
  #failing = new Set<string>();

  constructor(file: string, failed: (label: string, why: string) => void = () => undefined, fetchImpl: Fetch = (u, i) => fetch(u, { ...i, body: new Uint8Array(i.body) })) {
    this.#file = file; this.#failed = failed; this.#fetch = fetchImpl;
  }

  #load(): Store {
    if (this.#store) return this.#store;
    const j = obj(readJson(this.#file)) ?? {}, k = obj(j.keys);
    const keys = k && typeof k.publicKey === 'string' && obj(k.privateJwk) ? { publicKey: k.publicKey, privateJwk: k.privateJwk as JsonWebKey } : undefined;
    const subs = (Array.isArray(j.subs) ? j.subs : []).map((s) => { const o = obj(s); return o ? readSub({ endpoint: o.endpoint, keys: { p256dh: o.p256dh, auth: o.auth }, label: o.label }, Number(o.at) || 0) : null; })
      .filter((s): s is PushSub => !!s).slice(0, MAX_SUBS);
    return (this.#store = { ...(keys ? { keys } : {}), subs });
  }
  #save(): void { try { setContentAtomic(this.#file, JSON.stringify(this.#load())); } catch { /* gardé en mémoire */ } }
  #keys(): VapidKeys {
    const s = this.#load();
    if (!s.keys) { s.keys = newVapidKeys(); this.#save(); }
    return s.keys;
  }

  /** La clé publique que la page donne au navigateur pour s'abonner (créée au premier appel). */
  publicKey(): string { return this.#keys().publicKey; }
  subs(): PushSub[] { return [...(this.#load().subs ?? [])]; }
  /** Ajoute ou remplace l'abonnement de cette adresse ; au-delà de `MAX_SUBS`, le plus ancien sort. */
  subscribe(sub: PushSub): void {
    const s = this.#load();
    s.subs = [...(s.subs ?? []).filter((x) => x.endpoint !== sub.endpoint), sub].slice(-MAX_SUBS);
    this.#save();
  }
  unsubscribe(endpoint: string): boolean {
    const s = this.#load(), n = (s.subs ?? []).length;
    s.subs = (s.subs ?? []).filter((x) => x.endpoint !== endpoint);
    if (s.subs.length !== n) this.#save();
    return s.subs.length !== n;
  }

  /** Envoie `m` à un abonné ; rend null si le service l'a pris, sinon la raison. 404 ou 410 : l'abonnement est retiré. */
  async sendTo(sub: PushSub, m: PushMessage, mod: PushModule, now: number): Promise<string | null> {
    if (!endpointOk(sub.endpoint)) return 'endpoint';
    let why: string | null = null;
    try {
      const r = await this.#fetch(sub.endpoint, { method: 'POST', signal: AbortSignal.timeout(SEND_TIMEOUT_MS), body: encrypt(Buffer.from(payload(m)), sub),
        headers: { Authorization: vapidHeader(sub.endpoint, this.#keys(), mod.contact, now), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: String(TTL_SECONDS), Urgency: 'high' } });
      if (r.status === 404 || r.status === 410) { this.unsubscribe(sub.endpoint); this.#failing.delete(sub.endpoint); return 'gone'; }
      if (r.status < 200 || r.status >= 300) why = `HTTP ${r.status}`;
    } catch (e) { why = String((e as Error)?.name === 'TimeoutError' ? `${SEND_TIMEOUT_MS / 1000} s` : (e as Error)?.message ?? e).slice(0, 120); }
    if (why === null) this.#failing.delete(sub.endpoint);
    else if (!this.#failing.has(sub.endpoint)) { this.#failing.add(sub.endpoint); this.#failed(sub.label || new URL(sub.endpoint).hostname, why); }
    return why;
  }

  /** Envoie, sans attendre, la notification `m` à chaque abonné quand sa sorte est demandée. Ne lève jamais. */
  emit(mod: PushModule | null, m: PushMessage): Promise<string | null>[] {
    if (!mod || !(mod.on as string[]).includes(m.kind)) return [];
    return this.subs().map((s) => this.sendTo(s, m, mod, m.at).catch(() => 'error'));
  }
}
