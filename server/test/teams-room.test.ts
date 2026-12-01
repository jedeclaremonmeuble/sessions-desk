// Fil dédié (teams-watcher.ts, « room ») : une session ouvre son propre chat de groupe nommé avec un collègue, pour que
// toute réponse y soit pour elle. Aucun de ces cas n'appelle Graph : la création est un faux `post`.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import {
  ROOM_MEMBERS_MAX, ROOM_TITLE_MAX, defaultConfig, knownRoom, loginScope, moveSession, normRooms, openRoom, roomAsk, roomBody, roomKey, roomLine, roomTitle,
  type GraphSend, type RoomAsk, type RoomState,
} from '../src/teams-watcher.ts';

const NOW = Date.UTC(2026, 10, 20, 10, 0);
const SID = 'aaaaaaaa-1111-4222-8333-444444444444', NEW = 'bbbbbbbb-1111-4222-8333-444444444444';
const ME = '11111111-aaaa-4bbb-8ccc-222222222222', CAMILLE = '33333333-aaaa-4bbb-8ccc-444444444444';
const ask = (o: Partial<RoomAsk> = {}): RoomAsk => ({ sessionId: SID, members: [CAMILLE], title: 'HD-111111 — Export des factures', ...o });

describe('la demande d’un fil dédié', () => {
  test('personnes en minuscules, sans doublon, triées ; titre sur une ligne', () => {
    expect(roomAsk({ sessionId: SID, members: ['Camille.Martin@Example.com', CAMILLE.toUpperCase(), 'camille.martin@example.com'], title: '  HD-111111 —\n Export  ' }))
      .toEqual({ sessionId: SID, members: [CAMILLE, 'camille.martin@example.com'], title: 'HD-111111 — Export' });
  });
  test('ce qui manque est dit : session, personne, titre', () => {
    expect(roomAsk({ members: [CAMILLE], title: 'x' })).toContain('--session');
    expect(roomAsk({ sessionId: '../x', members: [CAMILLE], title: 'x' })).toContain('--session');
    expect(roomAsk({ sessionId: SID, members: [], title: 'x' })).toContain('personne manquante');
    expect(roomAsk({ sessionId: SID, members: [CAMILLE], title: '   ' })).toContain('--title');
    expect(roomAsk(null)).toContain('--session');
  });
  test('une personne est un id Entra ou une adresse de connexion : un nom, une apostrophe, un chemin sont refusés', () => {
    for (const m of ['Camille Martin', "x')/members", 'camille@', '../users', '']) expect(roomAsk({ sessionId: SID, members: [m], title: 'x' }), m).toMatch(/ni un id Entra|personne manquante/);
    expect(roomAsk({ sessionId: SID, members: Array.from({ length: ROOM_MEMBERS_MAX + 1 }, (_, i) => `p${i}@example.com`), title: 'x' })).toContain('trop de personnes');
  });
  test('titre : pas de « : » (Teams le refuse), longueur bornée', () => {
    expect(roomTitle('HD-111111 : export')).toBe('HD-111111 - export');
    expect(roomTitle('x'.repeat(300)).length).toBe(ROOM_TITLE_MAX);
  });
  test('un fil par session et par groupe de personnes', () => {
    expect(roomKey(ask())).toBe(`${SID}|${CAMILLE}`);
    expect(roomKey(ask({ sessionId: NEW }))).not.toBe(roomKey(ask()));
  });
  test('le chat à créer : un groupe nommé, l’utilisateur compris — à deux, c’est encore un groupe', () => {
    const b = roomBody(ME, ask());
    expect(b).toMatchObject({ chatType: 'group', topic: 'HD-111111 — Export des factures' });
    expect(b.members).toEqual([ME, CAMILLE].map((id) => ({ '@odata.type': '#microsoft.graph.aadUserConversationMember', roles: ['owner'], ['user' + '@odata.bind']: `https://graph.microsoft.com/v1.0/users('${id}')` })));
  });
  test('réglage : éteint par défaut, et Chat.Create n’est demandé au « login » qu’allumé', () => {
    expect(normRooms(undefined)).toEqual({ enabled: false });
    expect(normRooms({ enabled: 'oui' })).toEqual({ enabled: false });
    expect(normRooms({ enabled: true })).toEqual({ enabled: true });
    expect(loginScope(defaultConfig)).not.toContain('Chat.Create');
    expect(loginScope({ ...defaultConfig, rooms: { enabled: true } })).toBe('Chat.Read User.Read offline_access Chat.Create');
  });
  test('ce que la session lit : le chatId, et la consigne d’écrire dans ce chat', () => {
    const l = roomLine({ chatId: '19:abc@thread.v2', title: 'HD-111111 — Export', created: true }, 1);
    expect(l).toContain('fil dédié créé « HD-111111 — Export » — chatId 19:abc@thread.v2');
    expect(l).toContain('teams_send_chat_message');
    expect(roomLine({ chatId: '19:abc@thread.v2', title: 'x', created: false }, 2)).toContain('fil dédié de cette session');
  });
});

describe('ouvrir le fil', () => {
  let root = '', dir = '';
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'tr-')); dir = join(root, 'teams-waits'); });
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  const rooms = () => (JSON.parse(readFileSync(join(dir, '_rooms.json'), 'utf8')) as RoomState).rooms;
  const graph = (id = '19:abc@thread.v2') => { const calls: [string, unknown][] = []; const post: GraphSend = async (path, body) => { calls.push([path, body]); return { id }; }; return { calls, post }; };

  test('créé une fois : la même session, pour la même personne, retrouve le même fil sans rien créer', async () => {
    const g = graph();
    expect(await openRoom(dir, ask(), NOW, ME, g.post)).toEqual({ chatId: '19:abc@thread.v2', title: 'HD-111111 — Export des factures', created: true });
    expect(g.calls).toEqual([['/chats', roomBody(ME, ask())]]);
    expect(rooms()[roomKey(ask())]).toEqual({ chatId: '19:abc@thread.v2', sessionId: SID, members: [CAMILLE], title: 'HD-111111 — Export des factures', at: NOW });
    // Second appel, autre titre : le fil existant, avec son titre d'origine.
    expect(await openRoom(dir, ask({ title: 'autre titre' }), NOW + 1, ME, g.post)).toEqual({ chatId: '19:abc@thread.v2', title: 'HD-111111 — Export des factures', created: false });
    expect(g.calls.length).toBe(1);
  });
  test('une autre session, pour la même personne, a son propre fil', async () => {
    await openRoom(dir, ask(), NOW, ME, graph('19:un@thread.v2').post);
    expect(await openRoom(dir, ask({ sessionId: NEW }), NOW, ME, graph('19:deux@thread.v2').post)).toMatchObject({ chatId: '19:deux@thread.v2', created: true });
    expect(Object.keys(rooms()).length).toBe(2);
  });
  test('l’utilisateur n’est pas compté deux fois ; seul, il n’y a pas de fil', async () => {
    const g = graph();
    await openRoom(dir, ask({ members: [ME, CAMILLE].sort() }), NOW, ME, g.post);
    expect((g.calls[0]![1] as { members: unknown[] }).members.length).toBe(2);
    expect(await openRoom(dir, ask({ sessionId: NEW, members: [ME] }), NOW, ME, g.post)).toContain('quelqu\'un d\'autre');
    expect(g.calls.length).toBe(1);
  });
  test('refus de Teams, réponse sans id, propriétaire inconnu : l’erreur est rendue et rien n’est gardé', async () => {
    expect(await openRoom(dir, ask(), NOW, ME, async () => { throw new Error('HTTP 403 Forbidden'); })).toBe('fil non créé : HTTP 403 Forbidden');
    expect(await openRoom(dir, ask(), NOW, ME, async () => ({}))).toContain('sans id de chat');
    expect(await openRoom(dir, ask(), NOW, null, graph().post)).toContain('login');
    expect(knownRoom(dir, ask())).toBeNull();
  });
  test('passation de contexte : la session neuve retrouve le fil de l’ancienne', async () => {
    const g = graph();
    await openRoom(dir, ask(), NOW, ME, g.post);
    moveSession(dir, SID, NEW, NOW + 1);
    expect(knownRoom(dir, ask())).toBeNull();
    expect(await openRoom(dir, ask({ sessionId: NEW }), NOW + 2, ME, g.post)).toMatchObject({ chatId: '19:abc@thread.v2', created: false });
    expect(g.calls.length).toBe(1);
  });
});

describe('la commande « room »', () => {
  const script = fileURLToPath(new URL('../src/teams-watcher.ts', import.meta.url));
  let root = '';
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'trc-')); });
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  const run = (args: string[], teams: unknown, input = '') => {
    const cfg = join(root, 'config.json'); writeFileSync(cfg, JSON.stringify({ modules: { teams } }));
    return spawnSync(process.execPath, [script, ...args, '--config', cfg], { encoding: 'utf8', timeout: 30000, input, env: { ...process.env, SD_TEAMS_WAITS_DIR: join(root, 'waits'), USERPROFILE: root, HOME: root, CLAUDE_CODE_SESSION_ID: '' } });
  };

  test('éteinte par défaut : rien n’est créé, et le réglage à allumer est nommé', () => {
    const r = run(['room', CAMILLE, '--title', 'HD-111111 — Export', '--session', SID], { enabled: true });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('"rooms"');
  });
  test('allumée : demande incomplète refusée avant tout appel', () => {
    const r = run(['room', CAMILLE, '--session', SID], { enabled: true, rooms: { enabled: true } });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('--title');
  });
  test('un fil déjà connu est rendu sans jeton ni réseau, en texte ou en JSON', () => {
    const waits = join(root, 'waits'); mkdirSync(waits);
    writeFileSync(join(waits, '_rooms.json'), JSON.stringify({ v: 1, rooms: { [`${SID}|${CAMILLE}`]: { chatId: '19:abc@thread.v2', sessionId: SID, members: [CAMILLE], title: 'HD-111111 — Export', at: NOW } } } satisfies RoomState));
    const on = { enabled: true, rooms: { enabled: true } };
    const r = run(['room', CAMILLE, '--title', 'peu importe', '--session', SID], on);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('chatId 19:abc@thread.v2');
    const j = run(['room', '--stdin'], on, JSON.stringify({ sessionId: SID, members: [CAMILLE], title: 'peu importe' }));
    expect(JSON.parse(j.stdout)).toEqual({ chatId: '19:abc@thread.v2', title: 'HD-111111 — Export', created: false });
  });
});
