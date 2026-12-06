// Découverte des autres postes du propriétaire sur le tailnet (réglage `peerDiscovery`) : qui est retenu de
// `tailscale status`, et ce que le lecteur des pairs en fait.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { RESTART_KEYS } from '../src/config.ts';
import { PROTECTED } from '../src/config-edit.ts';
import { loadSettings } from '../src/modules.ts';
import { MAX_PEERS, Peers } from '../src/peers.ts';
import { parseMachines } from '../src/relay.ts';

const SELF = 'https://bureau.example.ts.net';
const ENV = { home: 'C:\Users\moi', localAppData: 'C:\Users\moi\AppData\Local', temp: 'C:\Temp' };
const answer = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json; charset=utf-8' } });
const session = { pid: 4242, sessionId: 'aaaaaaaa-0000-4000-8000-000000000001', status: 'idle', headless: false, statusSince: 1000, startedAt: 500, createdAt: 400 };
/** Lecteur en découverte : seuls les postes de `up` répondent ; `calls` note qui a été appelé. */
const make = (names: string[], up: string[]) => {
  const calls: string[] = [];
  const peers = new Peers(names, () => SELF, async (url) => {
    const name = new URL(String(url)).hostname.split('.')[0]!; calls.push(name);
    if (!up.includes(name)) throw Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
    return answer({ now: Date.now(), sessions: [session] });
  }, null, true);
  return { peers, calls };
};

describe('postes vus sur le tailnet', () => {
  const status = (peer: Record<string, unknown>, self: object = { UserID: 42, DNSName: 'bureau.example.ts.net.' }) => JSON.stringify({ Self: self, Peer: peer });
  test('ceux du même utilisateur, connectés : leur nom en minuscules, triés, sans ce poste', () => {
    expect(parseMachines(status({
      a: { UserID: 42, DNSName: 'Portable.example.ts.net.', Online: true }, b: { UserID: 42, DNSName: 'maison.example.ts.net.', Online: true },
      c: { UserID: 42, DNSName: 'eteint.example.ts.net.', Online: false }, d: { UserID: 7, DNSName: 'collegue.example.ts.net.', Online: true },
      e: { UserID: 42, DNSName: 'bureau.example.ts.net.', Online: true }, f: null, g: { UserID: 42, Online: true }, h: { UserID: 42, DNSName: 'maison.example.ts.net.', Online: true },
      i: { UserID: 42, DNSName: 'mauvais_nom.example.ts.net.', Online: true }, j: { UserID: '42', DNSName: 'texte.example.ts.net.', Online: true },
    }))).toEqual(['maison', 'portable']);
  });
  test('sortie illisible, poste sans identité ou sans pair : aucun', () => {
    for (const out of ['', 'x', '[]', '{}', status({}), JSON.stringify({ Self: { UserID: 42 } }), status({ a: { DNSName: 'portable.example.ts.net.', Online: true } }, { DNSName: 'bureau.example.ts.net.' })]) expect(parseMachines(out)).toEqual([]);
  });
});

describe('lecteur des pairs', () => {
  test('un poste découvert n’est montré qu’une fois lu : il ne fait peut-être pas tourner ce serveur', async () => {
    const { peers } = make([], ['portable']);
    expect(peers.enabled).toBe(false);
    peers.setDiscovered(['portable', 'maison']);
    expect(peers.enabled).toBe(true);
    expect(peers.has('portable')).toBe(true);
    expect(peers.view(Date.now())).toEqual([]);
    const t = Date.now(); peers.touch(t);
    await Promise.all(peers.tick(t));
    expect(peers.view(Date.now()).map((p) => [p.name, p.ok])).toEqual([['portable', true]]);
  });
  test('jamais lu : réessayé une fois par minute, pas toutes les 2 s', async () => {
    const { peers, calls } = make([], ['portable']);
    peers.setDiscovered(['portable', 'maison']);
    const t = Date.now(); peers.touch(t);
    await Promise.all(peers.tick(t));
    peers.touch(t + 2100); await Promise.all(peers.tick(t + 2100));
    expect(calls).toEqual(['portable', 'maison', 'portable']);
    peers.touch(t + 61_000); await Promise.all(peers.tick(t + 61_000));
    expect(calls.filter((c) => c === 'maison')).toHaveLength(2);
  });
  test('disparu du tailnet : gardé s’il a déjà été lu (il sera dit injoignable), oublié sinon', async () => {
    const { peers } = make([], ['portable']);
    peers.setDiscovered(['portable', 'maison']);
    const t = Date.now(); peers.touch(t);
    await Promise.all(peers.tick(t));
    peers.setDiscovered([]);
    expect(peers.names).toEqual(['portable']);
    expect(peers.has('maison')).toBe(false);
    peers.setDiscovered(['maison']);
    expect(peers.names).toEqual(['portable', 'maison']);
  });
  test('les postes de `peers` ne bougent pas, et passent avant les découverts dans la limite du nombre de postes', () => {
    const { peers } = make(['fixe'], []);
    peers.setDiscovered(['fixe', 'portable', 'Mauvais Nom']);
    expect(peers.names).toEqual(['fixe', 'portable']);
    expect(peers.view(Date.now()).map((p) => p.name)).toEqual(['fixe']);
    peers.setDiscovered([]);
    expect(peers.names).toEqual(['fixe']);
    peers.setDiscovered(Array.from({ length: 12 }, (_, i) => 'poste-' + i));
    expect(peers.names).toHaveLength(MAX_PEERS);
    expect(peers.names[0]).toBe('fixe');
  });
});

describe('réglage', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sd-decouverte-'));
  const loadSettingsFrom = (raw: object) => { const f = join(dir, 'config.json'); writeFileSync(f, JSON.stringify(raw)); return loadSettings(f, ENV); };
  test('`peerDiscovery` : éteint sauf `true`, protégé, appliqué au redémarrage', () => {
    expect(loadSettingsFrom({}).peerDiscovery).toBe(false);
    expect(loadSettingsFrom({ peerDiscovery: 'oui' }).peerDiscovery).toBe(false);
    expect(loadSettingsFrom({ peerDiscovery: true }).peerDiscovery).toBe(true);
    expect(PROTECTED).toContain('peerDiscovery');
    expect(RESTART_KEYS).toContain('peerDiscovery');
  });
});
