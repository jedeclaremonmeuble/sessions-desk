// Module « presence » : son réglage (presence.ts) et la lecture du veilleur (teams-watcher.ts : presenceKeys,
// presenceCache, readPresence), sur des lectures Graph simulées — aucun appel à Microsoft.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { loadModules, loadSettings, modulesView } from '../src/modules.ts';
import { PRESENCE_PEOPLE_MAX, parsePresence } from '../src/presence.ts';
import { PRESENCE_KNOWN_MS, PRESENCE_MAX, PRESENCE_NO_PHOTO_MS, PRESENCE_PHOTO_MAX, defaultConfig, loginScope, presenceCache, presenceKeys, readPresence, type PresenceCache, type PresenceDeps } from '../src/teams-watcher.ts';

const NOW = 1_800_000_000_000;
const CAMILLE = 'camille.martin@example.com', ALEX = 'alex.durand@example.com';
const ID1 = '22222222-2222-2222-2222-000000000001', ID2 = '22222222-2222-2222-2222-000000000002';
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);

function fake(over: Partial<PresenceDeps> = {}): { deps: PresenceDeps; calls: string[] } {
  const calls: string[] = [];
  const users: Record<string, { id: string; displayName: string; userPrincipalName: string }> = {
    [CAMILLE]: { id: ID1.toUpperCase(), displayName: ' Camille Martin ', userPrincipalName: 'Camille.Martin@example.com' },
    [ID2]: { id: ID2, displayName: 'Alex Durand', userPrincipalName: ALEX },
  };
  const deps: PresenceDeps = {
    user: async (k) => { calls.push(`user ${k}`); const u = users[k]; if (!u) throw Object.assign(new Error('Graph 404 sur /users'), { status: 404 }); return u; },
    photo: async (id) => { calls.push(`photo ${id}`); return id === ID1 ? { data: JPEG, type: 'image/jpeg' } : null; },
    presences: async (ids) => { calls.push(`presences ${ids.join(',')}`); return [{ id: ID1.toUpperCase(), availability: 'Busy', activity: 'InAMeeting' }]; },
    ...over,
  };
  return { deps, calls };
}
const EMPTY: PresenceCache = { v: 1, people: {} };

describe('réglage modules.presence', () => {
  test('éteint sans objet ; les personnes en minuscules, sans doublon ni entrée douteuse ; le rythme borné', () => {
    for (const off of [undefined, null, true, 'x', []]) expect(parsePresence(off)).toBeNull();
    expect(parsePresence({})).toEqual({ people: [], everySeconds: 60 });
    expect(parsePresence({ people: [' Camille.Martin@example.com', CAMILLE, 'pas une adresse', 7, ID2.toUpperCase(), '--out'], everySeconds: 5 })).toEqual({ people: [CAMILLE, ID2], everySeconds: 30 });
    expect(parsePresence({ people: Array.from({ length: 40 }, (_, i) => `p${i}@example.com`), everySeconds: 9999 })).toMatchObject({ everySeconds: 600, people: { length: PRESENCE_MAX } });
    expect(parsePresence({ people: 'x', everySeconds: '60' })).toEqual({ people: [], everySeconds: 60 });
    // Le réglage et le veilleur s'accordent : même plafond, et ce que l'un garde, l'autre l'admet tel quel.
    expect(PRESENCE_PEOPLE_MAX).toBe(PRESENCE_MAX);
    const kept = parsePresence({ people: [' Camille.Martin@example.com', ID2.toUpperCase(), 'a+b@example.com', 'x@example.com/presence', '../x@example.com', 'a b@example.com'] })!.people;
    expect(kept).toEqual([CAMILLE, ID2, 'a+b@example.com']);
    expect(presenceKeys(kept)).toEqual(kept);
  });
});

describe('veilleur : la demande et ce qui est gardé', () => {
  test('presenceKeys refuse une demande mal formée en entier', () => {
    expect(presenceKeys([' Camille.Martin@example.com ', CAMILLE, ID2.toUpperCase()])).toEqual([CAMILLE, ID2]);
    expect(presenceKeys([])).toEqual([]);
    for (const bad of [null, 'x', {}, [CAMILLE, 3], ['a b@example.com'], ['../x@example.com'], ['x@example.com/presence'], Array.from({ length: PRESENCE_MAX + 1 }, (_, i) => `p${i}@example.com`)]) expect(presenceKeys(bad), JSON.stringify(bad)).toBeNull();
  });
  test('presenceCache ne garde que des entrées bien formées, et une photo qui est une image', () => {
    expect(presenceCache(null)).toEqual(EMPTY);
    expect(presenceCache({ v: 2, people: { [CAMILLE]: { id: ID1, name: 'x', at: 1 } } })).toEqual(EMPTY);
    expect(presenceCache({ v: 1, people: { [CAMILLE]: { id: ID1, name: 'Camille Martin', upn: CAMILLE, at: 5, photo: 'javascript:alert(1)' }, x: null, y: { id: 'pas-un-id', name: 'y', at: 1 }, z: { id: ID2, name: 'z' } } }))
      .toEqual({ v: 1, people: { [CAMILLE]: { id: ID1, name: 'Camille Martin', upn: CAMILLE, at: 5, photo: null } } });
  });
  test('le « login » ne demande Presence.Read.All que réglage allumé', () => {
    expect(loginScope(defaultConfig)).not.toContain('Presence.Read.All');
    expect(loginScope({ ...defaultConfig, presence: true })).toContain('Presence.Read.All');
    expect(loginScope({ ...defaultConfig, presence: true }).split(' ').filter((s) => s === 'User.ReadBasic.All')).toHaveLength(1);
  });
});

describe('veilleur : readPresence', () => {
  test('première lecture : nom, adresse, photo et disponibilité ; une personne introuvable reste à sa place avec son erreur', async () => {
    const { deps, calls } = fake();
    const r = await readPresence([CAMILLE, 'inconnu@example.com', ID2], EMPTY, deps, NOW);
    expect(r.answer).toEqual({ v: 1, at: NOW, people: [
      { key: CAMILLE, id: ID1, name: 'Camille Martin', upn: CAMILLE, availability: 'Busy', activity: 'InAMeeting', photo: `data:image/jpeg;base64,${JPEG.toString('base64')}` },
      { key: 'inconnu@example.com', error: 'personne introuvable' },
      { key: ID2, id: ID2, name: 'Alex Durand', upn: ALEX, availability: 'PresenceUnknown', activity: 'PresenceUnknown', photo: null },
    ] });
    expect(calls.at(-1)).toBe(`presences ${ID1},${ID2}`);
    expect(r.changed).toBe(true);
    expect(Object.keys(r.cache.people).sort()).toEqual([ID2, CAMILLE].sort());
  });
  test('une personne connue n’est pas relue : seule la disponibilité l’est ; sans photo, relue après un jour ; avec, après sept', async () => {
    const first = await readPresence([CAMILLE, ID2], EMPTY, fake().deps, NOW);
    const soon = fake(), r = await readPresence([CAMILLE, ID2], first.cache, soon.deps, NOW + 60_000);
    expect(soon.calls).toEqual([`presences ${ID1},${ID2}`]);
    expect(r.changed).toBe(false);
    expect(r.answer.people[0]).toMatchObject({ name: 'Camille Martin', availability: 'Busy' });
    const day = fake(); await readPresence([CAMILLE, ID2], first.cache, day.deps, NOW + PRESENCE_NO_PHOTO_MS + 1);
    expect(day.calls.filter((c) => c.startsWith('user'))).toEqual([`user ${ID2}`]);
    const week = fake(); await readPresence([CAMILLE], first.cache, week.deps, NOW + PRESENCE_KNOWN_MS + 1);
    expect(week.calls.filter((c) => c.startsWith('user'))).toEqual([`user ${CAMILLE}`]);
  });
  test('une relecture qui échoue garde ce qui était connu ; une photo trop grosse ou qui n’est pas une image est laissée', async () => {
    const first = await readPresence([CAMILLE], EMPTY, fake().deps, NOW);
    const down = fake({ user: async () => { throw new Error('Graph 503 sur /users'); } });
    const r = await readPresence([CAMILLE], first.cache, down.deps, NOW + PRESENCE_KNOWN_MS + 1);
    expect(r.answer.people[0]).toMatchObject({ name: 'Camille Martin', availability: 'Busy' });
    for (const photo of [async () => ({ data: Buffer.alloc(PRESENCE_PHOTO_MAX + 1), type: 'image/jpeg' }), async () => ({ data: JPEG, type: 'text/html' }), async () => { throw new Error('Graph 403'); }])
      expect((await readPresence([CAMILLE], EMPTY, fake({ photo }).deps, NOW)).answer.people[0]!.photo).toBeNull();
  });
  test('un mot de disponibilité inattendu devient « PresenceUnknown » ; l’échec de la lecture des disponibilités est levé', async () => {
    const odd = fake({ presences: async () => [{ id: ID1, availability: '<b>x</b>', activity: 42 }] });
    expect((await readPresence([CAMILLE], EMPTY, odd.deps, NOW)).answer.people[0]).toMatchObject({ availability: 'PresenceUnknown', activity: 'PresenceUnknown' });
    const refused = fake({ presences: async () => { throw Object.assign(new Error('Graph 403 sur /communications/getPresencesByUserId'), { status: 403 }); } });
    await expect(readPresence([CAMILLE], EMPTY, refused.deps, NOW)).rejects.toThrow('403');
    const none = fake(); expect((await readPresence([], EMPTY, none.deps, NOW)).answer.people).toEqual([]);
    expect(none.calls).toEqual([]);
  });
  test('ce qui n’est plus demandé est oublié après un mois', async () => {
    const first = await readPresence([CAMILLE], EMPTY, fake().deps, NOW);
    const later = await readPresence([ID2], first.cache, fake().deps, NOW + 31 * 86_400_000);
    expect(Object.keys(later.cache.people)).toEqual([ID2]);
    expect(later.changed).toBe(true);
  });
});

describe('réglage : le module tient au module « teams »', () => {
  test('sans « teams » allumé, pas de bandeau ; avec, le réglage lu et dit à la page', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sd-presence-')), f = join(dir, 'config.json'), env = { home: dir, localAppData: dir, temp: dir };
    try {
      writeFileSync(f, JSON.stringify({ modules: { presence: { people: [CAMILLE] } } }));
      expect(loadModules(f, env).presence).toBeNull();
      writeFileSync(f, JSON.stringify({ modules: { teams: { enabled: true, presence: true }, presence: { people: [CAMILLE] } } }));
      const m = loadModules(f, env);
      expect(m.presence).toEqual({ people: [CAMILLE], everySeconds: 60 });
      expect(modulesView(m).presence).toBe(true);
      expect(loadSettings(f, env).warnings).toEqual([]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
