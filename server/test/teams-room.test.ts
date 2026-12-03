// Fil dédié (teams-watcher.ts, « room ») : une session ouvre son propre chat de groupe nommé avec un collègue, pour que
// toute réponse y soit pour elle. Aucun de ces cas n'appelle Graph : la création est un faux `post`.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import {
  ROOM_HOLD_MS, TOOL, lastSaidAt, loginRefusal, loadWaits, record, ROOM_MEMBERS_MAX, ROOM_QUIET_MS, ROOM_REUSE_MAX, ROOM_TITLE_MAX, reusableRooms, saveRoom, defaultConfig, directBody, directBusy, defaultInbound, followRoom, knownRoom, linkConversation, loginScope, moveSession, normRooms, openRoom, roomRefusal, ROOM_ICONS, iconOf, roomAddBody, roomAsk, roomBody, roomFull, roomIcon, roomTitles, plainTitle, roomsBySession, sessionRooms, setRoomIcon, ROOMS_SHOWN, ROOM_GONE_MS, ROOM_HIDE_MAX, ROOM_SEEN_EVERY_MS, markRooms, roomVisAsk, roomsOwned, roomsToHide, runRoomHide, roomKey, roomLine, roomMentions, roomPeople, keepPeople, keptPeople, roomTitle, runLinks, saveWait,
  type ConvMsg, type GraphSend, type LinkState, type Room, type RoomAnswer, type RoomReuse, type RoomAsk, type RoomState, type Wait,
} from '../src/teams-watcher.ts';

const NOW = Date.UTC(2026, 10, 20, 10, 0);
const SID = 'aaaaaaaa-1111-4222-8333-444444444444', NEW = 'bbbbbbbb-1111-4222-8333-444444444444';
const ME = '11111111-aaaa-4bbb-8ccc-222222222222', CAMILLE = '33333333-aaaa-4bbb-8ccc-444444444444';
const ask = (o: Partial<RoomAsk> = {}): RoomAsk => ({ sessionId: SID, members: [CAMILLE], title: 'HD-111111 — Export des factures', ...o });

describe('le fil dédié est suivi par sa session', () => {
  const CHAT = '19:abc@thread.v2';
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'sd-room-suivi-')); });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });
  const links = () => (JSON.parse(readFileSync(join(dir, '_links.json'), 'utf8')) as LinkState).chats;
  const msg = (id: string, at: number, who: ConvMsg['who'], text: string): ConvMsg => ({ id, at, who, from: who === 'me' ? null : 'Camille Martin', text, ack: false } as ConvMsg);
  const listed = (recent: ConvMsg[]) => {
    const last = recent.at(-1)!;
    writeFileSync(join(dir, '_conversations.json'), JSON.stringify({ v: 1, since: NOW, at: NOW, chats: { [CHAT]: { label: 'HD-111111 — Export', type: 'group', webUrl: null, lastId: last.id, lastAt: last.at, lastFrom: last.from, who: last.who, excerpt: last.text, ack: false, mention: false, recent, recentFor: last.id } } }));
  };
  const pass = async (waits: Wait[], now: number) => {
    const sent: string[] = [];
    const r = await runLinks(dir, { inbound: defaultInbound }, waits, {
      sessions: async () => [{ pid: 7, sessionId: SID, status: 'idle' }] as never, send: async (_pid, text) => { sent.push(text); return null; },
      open: async () => 'pas attendu', reopen: async () => 'pas attendu',
    }, { dryRun: false, now });
    return { r, sent };
  };

  test('un fil que la vue par conversation n’a pas encore vu peut être suivi : il part de maintenant', () => {
    expect(linkConversation(dir, CHAT, SID, NOW, { fromNow: true })).toMatch(/introuvable/);   // « follow » à la main : toujours refusé
    expect(followRoom(dir, CHAT, SID, NOW)).toBeNull();
    expect(links()[CHAT]).toMatchObject({ sessionId: SID, at: NOW, upTo: NOW, n: 1 });
  });
  test('redemander le fil ne remet pas le suivi à zéro ; un fil confié à une autre session le reste', () => {
    followRoom(dir, CHAT, SID, NOW);
    expect(followRoom(dir, CHAT, SID, NOW + 60_000)).toBeNull();
    expect(links()[CHAT]!.at).toBe(NOW);
    expect(followRoom(dir, CHAT, NEW, NOW + 60_000)).toContain('autre session');
    expect(links()[CHAT]!.sessionId).toBe(SID);
  });
  test('session d’un autre poste : suivie seulement si ce poste lit par celui-ci', () => {
    expect(followRoom(dir, CHAT, SID, NOW, 'portable')).toContain('ne lit pas');
    expect(() => readFileSync(join(dir, '_links.json'))).toThrow();
  });
  test('tant que la session attend dans le fil, l’attente remet la réponse ; ce qui arrive ensuite lui est remis par le suivi', async () => {
    followRoom(dir, CHAT, SID, NOW);
    const question = msg('1000001', NOW + 1000, 'me', 'Peux-tu confirmer l’export ?'), answer = msg('1000002', NOW + 60_000, 'other', 'Oui, confirmé.');
    const wait: Wait = { v: 1, sessionId: SID, chatId: CHAT, messageId: question.id, sentAt: question.at, excerpt: question.text, cwd: null, status: 'open' };
    saveWait(dir, wait);
    listed([question, answer]);
    expect((await pass([wait], NOW + 30 * 60_000)).sent).toEqual([]);   // attente ouverte : rien en double
    // Réponse remise par l'attente, puis un message tardif.
    const done = { ...wait, status: 'injected', replies: [{ id: answer.id, at: answer.at, from: 'Camille Martin', text: answer.text, files: [] }] } as Wait;
    const late = msg('1000003', NOW + 3 * 3_600_000, 'other', 'Finalement il manque une colonne.');
    listed([question, answer]);
    expect((await pass([done], NOW + 2 * 3_600_000)).sent).toEqual([]);   // rien de neuf depuis la réponse
    listed([question, answer, late]);
    const { r, sent } = await pass([done], NOW + 4 * 3_600_000);
    expect(r.delivered).toBe(1);
    expect(sent.length).toBe(1);
    expect(sent[0]).toContain('Finalement il manque une colonne.');
    expect(sent[0]).not.toContain('Oui, confirmé.');
    expect(sent[0]).toContain('Suite du fil Teams');
  });
});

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
  test('qui mentionner : les membres du fil sauf l’utilisateur, avec un id Entra et un nom, sans doublon', () => {
    const got = roomPeople([{ userId: ME, displayName: 'Moi' }, { userId: CAMILLE.toUpperCase(), displayName: '  Camille   Martin ' }, { userId: CAMILLE, displayName: 'Camille' }, { userId: 'pas un id', displayName: 'X' }, { userId: '55555555-aaaa-4bbb-8ccc-666666666666', displayName: null }, null], ME);
    expect(got).toEqual([{ id: CAMILLE, displayName: 'Camille Martin' }]);
    expect(roomPeople(got, null)).toEqual(got);   // déjà mis en forme (réponse d'un autre poste, registre)
    expect(roomPeople('rien', ME)).toEqual([]);
  });
  test('ce que la session lit sur les mentions : le paramètre à passer à l’outil, tel quel ; rien quand on ne sait pas qui', () => {
    const people = [{ id: CAMILLE, displayName: 'Camille Martin' }];
    const l = roomLine({ chatId: '19:abc@thread.v2', title: 'x', created: true, people }, 1);
    expect(l).toContain(`mentions [{"id":"${CAMILLE}","displayName":"Camille Martin"}]`);
    expect(l).toContain('Camille Martin soit notifié(e)');
    expect(l).toContain('bodyType "html"');
    expect(roomMentions([...people, { id: ME, displayName: 'Alex Durand' }])).toContain('ces personnes soient notifiées');
    expect(roomLine({ chatId: '19:abc@thread.v2', title: 'x', created: true }, 1)).not.toContain('mentions');
    expect(roomMentions([])).toBe('');
    // Le chat 1:1 notifie de lui-même : pas de mention.
    expect(roomLine({ chatId: '19:a_b@unq.gbl.spaces', title: 'x', created: false, direct: true, people }, 1)).not.toContain('mentions');
  });
  test('ce que la session lit sur le suivi : suivi, pas suivi, ou rien quand on ne le sait pas', () => {
    const r = { chatId: '19:abc@thread.v2', title: 'x', created: true };
    expect(roomLine({ ...r, followed: true }, 1)).toContain('Ce fil est suivi');
    expect(roomLine({ ...r, followed: true }, 1)).toContain('unfollow 19:abc@thread.v2');
    expect(roomLine({ ...r, followed: false }, 1)).toContain('PAS suivi');
    expect(roomLine(r, 1)).not.toContain('suivi');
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
    expect(rooms()[roomKey(ask())]).toEqual({ chatId: '19:abc@thread.v2', sessionId: SID, members: [CAMILLE], title: 'HD-111111 — Export des factures', at: NOW, owner: ME });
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
  test('personne inconnue de Teams (404) : le refus la nomme et dit quoi donner à la place', async () => {
    const gone = async () => { throw Object.assign(new Error('Graph 404 sur /chats'), { status: 404 }); };
    const said = await openRoom(dir, ask(), NOW, ME, gone);
    expect(said).toContain(CAMILLE);
    expect(said).toContain('UPN');
    expect(said).not.toContain('sur /chats');
    expect(knownRoom(dir, ask())).toBeNull();
    expect(roomRefusal(Object.assign(new Error('x'), { status: 404 }), ['a@example.com', 'b@example.com'])).toContain("l'une de ces personnes (a@example.com, b@example.com)");
    expect(roomRefusal(Object.assign(new Error('Graph 403 sur /chats'), { status: 403 }), ['a@example.com'])).toBe('fil non créé : Graph 403 sur /chats');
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

describe('le chat 1:1 d’abord, tant qu’il est libre', () => {
  const ONE = '19:un-a-un@unq.gbl.spaces', GROUP = '19:groupe@thread.v2';
  let root = '', dir = '';
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'tr1-')); dir = join(root, 'teams-waits'); });
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  const rooms = () => (JSON.parse(readFileSync(join(dir, '_rooms.json'), 'utf8')) as RoomState).rooms;
  /** Faux Graph : le 1:1 demandé est rendu, le groupe est créé. */
  const graph = (one: string | null = ONE) => {
    const kinds: string[] = [];
    const post: GraphSend = async (_path, body) => { const k = (body as { chatType: string }).chatType; kinds.push(k); if (k === 'oneOnOne') { if (!one) throw new Error('HTTP 403'); return { id: one }; } return { id: GROUP }; };
    return { kinds, post };
  };
  const waiting = (sessionId: string, status: Wait['status'] = 'open', chatId = ONE): Wait => ({ v: 1, sessionId, chatId, messageId: '1000001', sentAt: NOW - 60_000, excerpt: 'question', cwd: null, status });

  test('1:1 libre : c’est lui qui est rendu, rien n’est créé, et la session le retrouve', async () => {
    const g = graph();
    expect(await openRoom(dir, ask(), NOW, ME, g.post, { waits: [] })).toEqual({ chatId: ONE, title: 'HD-111111 — Export des factures', created: false, direct: true });
    expect(g.kinds).toEqual(['oneOnOne']);
    expect(rooms()[roomKey(ask())]).toMatchObject({ chatId: ONE, direct: true });
    expect(directBody(ME, CAMILLE)).toMatchObject({ chatType: 'oneOnOne' });
    expect((directBody(ME, CAMILLE).members as unknown[]).length).toBe(2);
    // Sa propre attente dans le 1:1 ne le lui prend pas.
    expect(await openRoom(dir, ask(), NOW + 1, ME, g.post, { waits: [waiting(SID)] })).toMatchObject({ chatId: ONE, direct: true });
    expect(g.kinds).toEqual(['oneOnOne']);
  });
  test('une autre session attend dans le 1:1 : fil de groupe ; sa réponse remise, le 1:1 est libre à nouveau', async () => {
    const g = graph();
    expect(await openRoom(dir, ask({ sessionId: NEW }), NOW, ME, g.post, { waits: [waiting(SID)] })).toEqual({ chatId: GROUP, title: 'HD-111111 — Export des factures', created: true, from: ONE });
    expect(g.kinds).toEqual(['oneOnOne', 'group']);
    expect(rooms()[roomKey(ask({ sessionId: NEW }))]!.direct).toBeUndefined();
    const third = 'cccccccc-1111-4222-8333-444444444444';
    expect(await openRoom(dir, ask({ sessionId: third }), NOW, ME, graph().post, { waits: [waiting(SID, 'injected'), { ...waiting(SID), channel: 'mail' } as Wait] })).toMatchObject({ chatId: ONE, direct: true });
  });
  test('1:1 refusé parce que la personne est inconnue de Teams (404) : dit tel quel, sans tenter de fil de groupe', async () => {
    const kinds: string[] = [];
    const post: GraphSend = async (_path, body) => { kinds.push((body as { chatType: string }).chatType); throw Object.assign(new Error('Graph 404 sur /chats'), { status: 404 }); };
    const said = await openRoom(dir, ask(), NOW, ME, post, { waits: [] });
    expect(typeof said === 'string' && said.startsWith(`fil non créé : ${CAMILLE} n'est pas un compte`)).toBe(true);
    expect(kinds).toEqual(['oneOnOne']);
  });
  test('1:1 en panne pour une autre raison : le fil de groupe garde sa chance', async () => {
    const kinds: string[] = [];
    const post: GraphSend = async (_path, body) => { const k = (body as { chatType: string }).chatType; kinds.push(k); if (k === 'oneOnOne') throw Object.assign(new Error('Graph 503 sur /chats'), { status: 503 }); return { id: GROUP }; };
    expect(await openRoom(dir, ask(), NOW, ME, post, { waits: [] })).toMatchObject({ chatId: GROUP, created: true });
    expect(kinds).toEqual(['oneOnOne', 'group']);
  });
  test('1:1 tout juste rendu à une session : gardé dix minutes, une autre reçoit un fil de groupe', async () => {
    await openRoom(dir, ask(), NOW, ME, graph().post, { waits: [] });
    expect(directBusy(dir, ONE, NEW, NOW + ROOM_HOLD_MS - 1, [])).toBe(true);
    expect(directBusy(dir, ONE, NEW, NOW + ROOM_HOLD_MS, [])).toBe(false);
    expect(directBusy(dir, ONE, SID, NOW + 1, [])).toBe(false);
    expect(await openRoom(dir, ask({ sessionId: NEW }), NOW + 60_000, ME, graph().post, { waits: [] })).toMatchObject({ chatId: GROUP, created: true });
  });
  test('1:1 confié à une autre session : pris', () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, '_links.json'), JSON.stringify({ v: 1, chats: { [ONE]: { sessionId: SID, at: NOW, upTo: NOW, n: 1 } } } satisfies LinkState));
    expect(directBusy(dir, ONE, NEW, NOW, [])).toBe(true);
    expect(directBusy(dir, ONE, SID, NOW, [])).toBe(false);
  });
  test('la session avait le 1:1, une autre y attend depuis : elle passe à un fil de groupe, et le garde', async () => {
    const g = graph();
    await openRoom(dir, ask(), NOW, ME, g.post, { waits: [] });
    expect(await openRoom(dir, ask(), NOW + 3_600_000, ME, g.post, { waits: [waiting(NEW)] })).toMatchObject({ chatId: GROUP, created: true });
    expect(g.kinds).toEqual(['oneOnOne', 'group']);
    expect(await openRoom(dir, ask(), NOW + 7_200_000, ME, g.post, { waits: [] })).toEqual({ chatId: GROUP, title: 'HD-111111 — Export des factures', created: false });
    expect(g.kinds.length).toBe(2);
  });
  test('groupe demandé, plusieurs personnes, réglage « always » (pas d’attentes données) : pas de 1:1, rien n’est cherché', async () => {
    const forced = graph(), many = graph(), always = graph();
    expect(await openRoom(dir, ask({ group: true }), NOW, ME, forced.post, { waits: [] })).toMatchObject({ chatId: GROUP, created: true });
    expect(await openRoom(dir, ask({ sessionId: NEW, members: [CAMILLE, 'alex.durand@example.com'].sort() }), NOW, ME, many.post, { waits: [] })).toMatchObject({ chatId: GROUP, created: true });
    expect(await openRoom(dir, ask({ sessionId: 'cccccccc-1111-4222-8333-444444444444' }), NOW, ME, always.post)).toMatchObject({ chatId: GROUP, created: true });
    expect([forced.kinds, many.kinds, always.kinds]).toEqual([['group'], ['group'], ['group']]);
  });
  test('1:1 introuvable : un fil de groupe', async () => {
    const g = graph(null);
    expect(await openRoom(dir, ask(), NOW, ME, g.post, { waits: [] })).toMatchObject({ chatId: GROUP, created: true });
    expect(g.kinds).toEqual(['oneOnOne', 'group']);
  });
  test('demande, réglage et texte : « group » passe, « always » se lit, la session sait que le 1:1 lui est gardé', () => {
    expect(roomAsk({ sessionId: SID, members: [CAMILLE], title: 'x', group: true })).toMatchObject({ group: true });
    expect(roomAsk({ sessionId: SID, members: [CAMILLE], title: 'x', group: 'oui' })).not.toHaveProperty('group');
    expect(normRooms({ enabled: true, always: true })).toEqual({ enabled: true, always: true });
    expect(normRooms({ enabled: true, always: 1 })).toEqual({ enabled: true });
    const l = roomLine({ chatId: ONE, title: 'x', created: false, direct: true }, 1);
    expect(l).toContain(`le chat 1:1 avec cette personne est libre`);
    expect(l).toContain(`chatId ${ONE}`);
    expect(l).toContain('relance cette commande');
    expect(l).not.toContain('fil dédié créé');
  });
});

describe('la session déménage du 1:1 vers son fil', () => {
  const ONE = '19:un-a-un@unq.gbl.spaces', GROUP = '19:groupe@thread.v2', SENT = 1795080000000;
  let root = '', dir = '';
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'tr3-')); dir = join(root, 'teams-waits'); });
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  const hook = (sessionId: string, chatId: string, id: number, body = '<p>Peux-tu confirmer ?</p>') => ({
    session_id: sessionId, cwd: 'C:\\x', tool_name: TOOL, tool_input: { chatId, bodyType: 'html', body },
    tool_response: [{ type: 'text', text: `Message posted to chat.\nid: ${id}` }],
  });
  const status = (id: number) => loadWaits(dir).find((w) => w.messageId === String(id))!.status;
  const post: GraphSend = async (_p, body) => ({ id: (body as { chatType: string }).chatType === 'oneOnOne' ? ONE : GROUP });

  test('le fil de groupe reçu parce que le 1:1 était pris garde ce 1:1 ; son premier message ferme l’attente ouverte là-bas, pas celle des autres', async () => {
    record(dir, hook(SID, ONE, SENT), SENT + 1);
    record(dir, hook(NEW, ONE, SENT + 1000), SENT + 1001);
    expect(await openRoom(dir, ask(), SENT + 2000, ME, post, { waits: loadWaits(dir) })).toMatchObject({ chatId: GROUP, created: true, from: ONE });
    expect((JSON.parse(readFileSync(join(dir, '_rooms.json'), 'utf8')) as RoomState).rooms[roomKey(ask())]).toMatchObject({ chatId: GROUP, from: ONE });
    const w = record(dir, hook(SID, GROUP, SENT + 3000), SENT + 3001)!;
    expect(status(SENT)).toBe('superseded');
    expect(status(SENT + 1000)).toBe('open');
    expect(w).toMatchObject({ chatId: GROUP, status: 'open' });
    expect(w.since).toBeUndefined();   // les réponses de l'ancien chat ne se lisent pas dans le nouveau
  });
  test('une relance postée dans le fil continue la chaîne commencée dans le 1:1', async () => {
    const w1 = record(dir, hook(SID, ONE, SENT), SENT + 1)!;
    saveWait(dir, { ...w1, reminders: 1, lastRemindAt: SENT + 5000 });
    record(dir, hook(NEW, ONE, SENT + 1000), SENT + 1001);
    await openRoom(dir, ask(), SENT + 6000, ME, post, { waits: loadWaits(dir) });
    expect(record(dir, hook(SID, GROUP, SENT + 7000), SENT + 7001)).toMatchObject({ chatId: GROUP, firstSentAt: SENT, reminders: 1 });
  });
  test('une réponse déjà vue dans le 1:1 et pas encore remise y reste due ; un « sans réponse attendue » ne ferme rien', async () => {
    const w1 = record(dir, hook(SID, ONE, SENT), SENT + 1)!;
    record(dir, hook(NEW, ONE, SENT + 1000), SENT + 1001);
    await openRoom(dir, ask(), SENT + 2000, ME, post, { waits: loadWaits(dir) });
    record(dir, hook(SID, GROUP, SENT + 2500, '<p>Merci !</p><hr><p><em>Suivi — Claude · sans réponse attendue</em></p>'), SENT + 2501);
    expect(status(SENT)).toBe('open');
    saveWait(dir, { ...w1, status: 'replied', repliedAt: SENT + 2600 });
    record(dir, hook(SID, GROUP, SENT + 3000), SENT + 3001);
    expect(status(SENT)).toBe('replied');
  });
  test('un fil reçu sans que le 1:1 ait été pris ne ferme rien ailleurs', async () => {
    record(dir, hook(SID, ONE, SENT), SENT + 1);
    expect(await openRoom(dir, ask(), SENT + 2000, ME, post)).not.toHaveProperty('from');   // toujours un groupe : rien n'a été cherché
    record(dir, hook(SID, GROUP, SENT + 3000), SENT + 3001);
    expect(status(SENT)).toBe('open');
  });
});

describe('reprendre le fil qu’une session terminée a laissé', () => {
  const OLD_CHAT = '19:ancien@thread.v2', NEW_CHAT = '19:neuf@thread.v2', DAY = 86_400_000;
  let root = '', dir = '';
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'tr2-')); dir = join(root, 'teams-waits'); });
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  const rooms = () => (JSON.parse(readFileSync(join(dir, '_rooms.json'), 'utf8')) as RoomState).rooms;
  const post: GraphSend = async () => ({ id: NEW_CHAT });
  const reuse = (last: number | null, o: Partial<RoomReuse> = {}) => { const renamed: [string, string][] = []; return { renamed, r: { waits: [], last: async () => last, rename: async (c: string, t: string) => { renamed.push([c, t]); }, ...o } satisfies RoomReuse }; };
  const left = (at = NOW - 10 * DAY) => saveRoom(dir, ask(), OLD_CHAT, 'HD-111111 — Export des factures', at);
  const next = (o: Partial<RoomAsk> = {}) => ask({ sessionId: NEW, title: 'HD-222222 — Relance', reuse: [OLD_CHAT], ...o });
  const waiting = (chatId: string): Wait => ({ v: 1, sessionId: SID, chatId, messageId: '1000001', sentAt: NOW - 60_000, excerpt: 'question', cwd: null, status: 'open' });

  test('fils à proposer : mêmes personnes, session fermée, aucune attente vivante — jamais le 1:1, jamais le sien', () => {
    left();
    saveRoom(dir, ask({ sessionId: 'dddddddd-1111-4222-8333-444444444444' }), '19:un-a-un@unq.gbl.spaces', 'x', NOW - 10 * DAY, true);
    saveRoom(dir, ask({ sessionId: 'eeeeeeee-1111-4222-8333-444444444444', members: ['alex.durand@example.com'] }), '19:autre@thread.v2', 'x', NOW - 10 * DAY);
    expect(reusableRooms(dir, ask({ sessionId: NEW }), new Set(), [])).toEqual([OLD_CHAT]);
    expect(reusableRooms(dir, ask({ sessionId: NEW }), new Set([SID]), [])).toEqual([]);          // session encore ouverte
    expect(reusableRooms(dir, ask({ sessionId: NEW }), new Set(), [waiting(OLD_CHAT)])).toEqual([]);   // une attente y vit
    expect(reusableRooms(dir, ask(), new Set(), [])).toEqual([]);                                  // son propre fil
  });
  test('silencieux depuis trois jours : repris, renommé, et il quitte la session d’avant', async () => {
    left();
    const u = reuse(NOW - ROOM_QUIET_MS);
    expect(await openRoom(dir, next(), NOW, ME, post, { reuse: u.r })).toEqual({ chatId: OLD_CHAT, title: 'HD-222222 — Relance', created: false, reused: true });
    expect(u.renamed).toEqual([[OLD_CHAT, 'HD-222222 — Relance']]);
    expect(Object.keys(rooms())).toEqual([roomKey(ask({ sessionId: NEW }))]);
    expect(rooms()[roomKey(ask({ sessionId: NEW }))]).toMatchObject({ chatId: OLD_CHAT, sessionId: NEW, title: 'HD-222222 — Relance', at: NOW });
    // La session le retrouve ensuite comme son fil, sans rien renommer.
    expect(await openRoom(dir, next(), NOW + 1, ME, post, { reuse: u.r })).toEqual({ chatId: OLD_CHAT, title: 'HD-222222 — Relance', created: false });
    expect(u.renamed.length).toBe(1);
  });
  test('pas encore silencieux, heure inconnue, attente vivante, renommage refusé : un fil neuf, l’ancien intact', async () => {
    left();
    for (const o of [reuse(NOW - ROOM_QUIET_MS + 1).r, reuse(null).r, reuse(0, { waits: [waiting(OLD_CHAT)] }).r, reuse(0, { rename: async () => { throw new Error('HTTP 403'); } }).r, reuse(0, { last: async () => { throw new Error('panne'); } }).r]) {
      rmSync(dir, { recursive: true, force: true }); left();
      expect(await openRoom(dir, next(), NOW, ME, post, { reuse: o })).toMatchObject({ chatId: NEW_CHAT, created: true });
      expect(rooms()[roomKey(ask())]).toMatchObject({ chatId: OLD_CHAT, sessionId: SID });
    }
  });
  test('fil sans aucun message : son silence compte depuis sa création', async () => {
    left(NOW - DAY);
    expect(await openRoom(dir, next(), NOW, ME, post, { reuse: reuse(0).r })).toMatchObject({ chatId: NEW_CHAT, created: true });
    rmSync(dir, { recursive: true, force: true }); left(NOW - 4 * DAY);
    expect(await openRoom(dir, next(), NOW, ME, post, { reuse: reuse(0).r })).toMatchObject({ chatId: OLD_CHAT, reused: true });
  });
  test('seul un fil de groupe connu ici pour ces personnes se reprend : ni un chat quelconque, ni un 1:1, ni sans le réglage', async () => {
    left();
    const u = reuse(0);
    expect(await openRoom(dir, next({ reuse: ['19:inconnu@thread.v2'] }), NOW, ME, post, { reuse: u.r })).toMatchObject({ chatId: NEW_CHAT, created: true });
    expect(await openRoom(dir, next({ sessionId: 'cccccccc-1111-4222-8333-444444444444', members: ['alex.durand@example.com'] }), NOW, ME, post, { reuse: u.r })).toMatchObject({ chatId: NEW_CHAT, created: true });
    expect(await openRoom(dir, next({ sessionId: 'dddddddd-1111-4222-8333-444444444444' }), NOW, ME, post)).toMatchObject({ chatId: NEW_CHAT, created: true });   // réglage éteint
    expect(u.renamed).toEqual([]);
    expect(roomAsk({ sessionId: SID, members: [CAMILLE], title: 'x', reuse: [OLD_CHAT, '19:un-a-un@unq.gbl.spaces', '../x', 7, OLD_CHAT] })).toMatchObject({ reuse: [OLD_CHAT] });
    expect((roomAsk({ sessionId: SID, members: [CAMILLE], title: 'x', reuse: Array.from({ length: 9 }, (_, i) => `19:f${i}@thread.v2`) }) as RoomAsk).reuse!.length).toBe(ROOM_REUSE_MAX);
    expect(roomAsk({ sessionId: SID, members: [CAMILLE], title: 'x', reuse: [] })).not.toHaveProperty('reuse');
  });
  test('1:1 libre : c’est lui, le fil laissé n’est pas touché', async () => {
    left();
    const u = reuse(0);
    const one: GraphSend = async (_p, body) => ({ id: (body as { chatType: string }).chatType === 'oneOnOne' ? '19:un-a-un@unq.gbl.spaces' : NEW_CHAT });
    expect(await openRoom(dir, next(), NOW, ME, one, { waits: [], reuse: u.r })).toMatchObject({ direct: true });
    expect(u.renamed).toEqual([]);
  });
  test('suivi : la session qui reprend le fil prend aussi son suivi', () => {
    left();
    followRoom(dir, OLD_CHAT, SID, NOW - 10 * DAY);
    expect(followRoom(dir, OLD_CHAT, NEW, NOW)).toContain('autre session');
    expect(followRoom(dir, OLD_CHAT, NEW, NOW, null, true)).toBeNull();
    expect((JSON.parse(readFileSync(join(dir, '_links.json'), 'utf8')) as LinkState).chats[OLD_CHAT]).toMatchObject({ sessionId: NEW, at: NOW, upTo: NOW });
  });
  test('réglage et texte : Chat.ReadWrite n’est demandé qu’avec « reuse », la session sait que le fil porte un sujet clos', () => {
    expect(normRooms({ enabled: true, reuse: true })).toEqual({ enabled: true, reuse: true });
    expect(loginScope({ ...defaultConfig, rooms: { enabled: true } })).not.toContain('Chat.ReadWrite');
    expect(loginScope({ ...defaultConfig, rooms: { enabled: true, reuse: true } })).toContain('Chat.ReadWrite');
    expect(loginScope({ ...defaultConfig, rooms: { enabled: false, reuse: true } })).not.toContain('Chat.ReadWrite');
    const l = roomLine({ chatId: OLD_CHAT, title: 'HD-222222 — Relance', created: false, reused: true }, 1);
    expect(l).toContain('fil dédié repris d\'une session terminée, renommé « HD-222222 — Relance »');
    expect(l).toContain('sujet clos');
  });
});

describe('le sujet de la session change : son fil est renommé', () => {
  const CHAT = '19:abc@thread.v2';
  let root = '', dir = '';
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'tr4-')); dir = join(root, 'teams-waits'); });
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  const rooms = () => (JSON.parse(readFileSync(join(dir, '_rooms.json'), 'utf8')) as RoomState).rooms;
  const post: GraphSend = async () => { throw new Error('rien à créer'); };
  const deps = (rename?: RoomReuse['rename']) => { const renamed: [string, string][] = []; return { renamed, r: { waits: [], last: async () => 0, rename: rename ?? (async (c: string, t: string) => { renamed.push([c, t]); }) } satisfies RoomReuse }; };
  const again = (o: Partial<RoomAsk> = {}) => ask({ title: 'HD-222222 — Relance', rename: CHAT, ...o });

  test('renommé chez Teams et dans ce que le poste garde ; le 1:1 qu’il remplace reste connu', async () => {
    saveRoom(dir, ask(), CHAT, 'HD-111111 — Export des factures', NOW, false, '19:un-a-un@unq.gbl.spaces');
    const d = deps();
    expect(await openRoom(dir, again(), NOW + 1, ME, post, { reuse: d.r })).toEqual({ chatId: CHAT, title: 'HD-222222 — Relance', created: false, renamed: true });
    expect(d.renamed).toEqual([[CHAT, 'HD-222222 — Relance']]);
    expect(rooms()[roomKey(ask())]).toMatchObject({ chatId: CHAT, sessionId: SID, title: 'HD-222222 — Relance', from: '19:un-a-un@unq.gbl.spaces' });
    // Même titre redemandé : rien n'est renommé.
    expect(await openRoom(dir, again(), NOW + 2, ME, post, { reuse: d.r })).toEqual({ chatId: CHAT, title: 'HD-222222 — Relance', created: false });
    expect(d.renamed.length).toBe(1);
  });
  test('session passée entre-temps (clé d’une autre session ici) : le fil renommé lui revient', async () => {
    saveRoom(dir, ask(), CHAT, 'HD-111111 — Export des factures', NOW);
    expect(await openRoom(dir, again({ sessionId: NEW }), NOW + 1, ME, post, { reuse: deps().r })).toMatchObject({ chatId: CHAT, renamed: true });
    expect(Object.keys(rooms())).toEqual([roomKey(ask({ sessionId: NEW }))]);
  });
  test('fil inconnu ici, 1:1, autres personnes, réglage éteint, refus de Teams : dit, rien n’est créé ni changé', async () => {
    saveRoom(dir, ask(), CHAT, 'HD-111111 — Export des factures', NOW);
    saveRoom(dir, ask({ sessionId: NEW }), '19:un-a-un@unq.gbl.spaces', 'x', NOW, true);
    const d = deps();
    expect(await openRoom(dir, again({ rename: '19:inconnu@thread.v2' }), NOW, ME, post, { reuse: d.r })).toContain('inconnu');
    expect(await openRoom(dir, again({ members: ['alex.durand@example.com'] }), NOW, ME, post, { reuse: d.r })).toContain('inconnu');
    expect(await openRoom(dir, again(), NOW, ME, post)).toContain('"reuse"');
    expect(await openRoom(dir, again(), NOW, ME, post, { reuse: deps(async () => { throw new Error('HTTP 403'); }).r })).toBe('fil non renommé : HTTP 403');
    expect(d.renamed).toEqual([]);
    expect(rooms()[roomKey(ask())]!.title).toBe('HD-111111 — Export des factures');
  });
  test('demande et texte : seul un id de chat de groupe passe, la session lit que son fil a été renommé', () => {
    expect(roomAsk({ sessionId: SID, members: [CAMILLE], title: 'x', rename: CHAT })).toMatchObject({ rename: CHAT });
    for (const bad of ['19:un-a-un@unq.gbl.spaces', '../x', true]) expect(roomAsk({ sessionId: SID, members: [CAMILLE], title: 'x', rename: bad })).not.toHaveProperty('rename');
    expect(roomLine({ chatId: CHAT, title: 'HD-222222 — Relance', created: false, renamed: true }, 1)).toContain('fil dédié de cette session, renommé « HD-222222 — Relance »');
  });
});

describe('quelqu’un rejoint le fil de la session', () => {
  const CHAT = '19:abc@thread.v2', ONE = `19:${ME}_${CAMILLE}@unq.gbl.spaces`, ALEX = 'alex.durand@example.com', LOU = 'lou.petit@example.com';
  let root = '', dir = '';
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'tr6-')); dir = join(root, 'teams-waits'); });
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  const rooms = () => (JSON.parse(readFileSync(join(dir, '_rooms.json'), 'utf8')) as RoomState).rooms;
  const graph = (id = '19:neuf@thread.v2') => { const calls: [string, unknown][] = []; const post: GraphSend = async (path, body) => { calls.push([path, body]); return { id }; }; return { calls, post }; };
  const none: GraphSend = async () => { throw new Error('rien à créer'); };
  const adder = (fail?: string) => { const added: [string, string][] = []; return { added, add: async (c: string, p: string) => { if (fail) throw new Error(fail); added.push([c, p]); } }; };
  const plus = (o: Partial<RoomAsk> = {}) => ask({ add: [ALEX], ...o });

  test('demande : personnes à ajouter vérifiées comme les autres, sans celles déjà là, et comptées dans la limite', () => {
    expect(roomAsk({ sessionId: SID, members: [CAMILLE], title: 'x', add: [' Lou.Petit@example.com', ALEX, CAMILLE, ALEX] })).toMatchObject({ members: [CAMILLE], add: [ALEX, LOU] });
    expect(roomAsk({ sessionId: SID, members: [CAMILLE], title: 'x', add: [CAMILLE] })).not.toHaveProperty('add');
    expect(roomAsk({ sessionId: SID, members: [CAMILLE], title: 'x', add: ['Alex Durand'] })).toContain('ni un id Entra');
    const many = Array.from({ length: ROOM_MEMBERS_MAX }, (_, i) => `p${i}@example.com`);
    expect(roomAsk({ sessionId: SID, members: [CAMILLE], title: 'x', add: many })).toContain('trop de personnes');
    expect(roomFull(plus({ add: [LOU, ALEX] }))).toEqual(ask({ members: [CAMILLE, ALEX, LOU].sort() }));
    expect(roomFull(ask())).toEqual(ask());
  });
  test('la personne ajoutée voit tout l’historique', () => {
    expect(roomAddBody(ALEX)).toMatchObject({ '@odata.type': '#microsoft.graph.aadUserConversationMember', visibleHistoryStartDateTime: '0001-01-01T00:00:00Z' });
    expect(JSON.stringify(roomAddBody(ALEX))).toContain(`users('${ALEX}')`);
  });
  test('fil de groupe : la personne y entre, le fil est gardé sous tout le monde, et rien n’est créé', async () => {
    saveRoom(dir, ask(), CHAT, 'HD-111111 — Export des factures', NOW, false, ONE, ME);
    const a = adder();
    expect(await openRoom(dir, plus({ title: 'peu importe' }), NOW + 1, ME, none, { add: a.add })).toEqual({ chatId: CHAT, title: 'HD-111111 — Export des factures', created: false, added: true });
    expect(a.added).toEqual([[CHAT, ALEX]]);
    const full = roomKey(ask({ members: [CAMILLE, ALEX].sort() }));
    expect(Object.keys(rooms())).toEqual([full]);
    expect(rooms()[full]).toMatchObject({ chatId: CHAT, sessionId: SID, members: [CAMILLE, ALEX].sort(), from: ONE, owner: ME });
    // Commande relancée, ou fil redemandé avec tout le monde : le même fil, personne n'est ajouté deux fois.
    expect(await openRoom(dir, plus(), NOW + 2, ME, none, { add: a.add })).toEqual({ chatId: CHAT, title: 'HD-111111 — Export des factures', created: false, added: false });
    expect(await openRoom(dir, ask({ members: [CAMILLE, ALEX].sort() }), NOW + 3, ME, none)).toMatchObject({ chatId: CHAT, created: false });
    expect(a.added.length).toBe(1);
  });
  test('plusieurs personnes : un appel chacune', async () => {
    saveRoom(dir, ask(), CHAT, 'x', NOW);
    const a = adder();
    expect(await openRoom(dir, plus({ add: [ALEX, LOU] }), NOW + 1, ME, none, { add: a.add })).toMatchObject({ added: true });
    expect(a.added).toEqual([[CHAT, ALEX], [CHAT, LOU]]);
  });
  test('chat 1:1 : Teams n’y fait entrer personne — un fil de groupe avec tout le monde, et la session y déménage', async () => {
    saveRoom(dir, ask(), ONE, 'HD-111111 — Export des factures', NOW, true);
    const g = graph(), a = adder();
    expect(await openRoom(dir, plus(), NOW + 1, ME, g.post, { add: a.add })).toEqual({ chatId: '19:neuf@thread.v2', title: 'HD-111111 — Export des factures', created: true, added: false, from: ONE });
    expect(a.added).toEqual([]);
    expect(g.calls).toEqual([['/chats', roomBody(ME, { members: [CAMILLE, ALEX].sort(), title: 'HD-111111 — Export des factures' })]]);
    expect(rooms()[roomKey(ask({ members: [CAMILLE, ALEX].sort() }))]).toMatchObject({ chatId: '19:neuf@thread.v2', from: ONE, owner: ME });
    expect(rooms()[roomKey(ask())]).toMatchObject({ chatId: ONE, direct: true });
  });
  test('aucun fil encore avec la première personne : le fil est créé avec tout le monde', async () => {
    const g = graph();
    expect(await openRoom(dir, plus(), NOW, ME, g.post)).toEqual({ chatId: '19:neuf@thread.v2', title: 'HD-111111 — Export des factures', created: true, added: false });
    expect(g.calls.length).toBe(1);
  });
  test('droit absent, refus de Teams, renommage demandé en même temps : dit, et le fil reste gardé comme avant', async () => {
    saveRoom(dir, ask(), CHAT, 'x', NOW);
    expect(await openRoom(dir, plus(), NOW, ME, none)).toContain('"reuse"');
    expect(await openRoom(dir, plus(), NOW, ME, none, { add: adder('Graph 403 sur /chats/<chat>/members').add })).toBe('personne non ajoutée au fil : Graph 403 sur /chats/<chat>/members');
    expect(await openRoom(dir, plus({ rename: CHAT }), NOW, ME, none, { add: adder().add })).toContain('--rename');
    expect(Object.keys(rooms())).toEqual([roomKey(ask())]);
  });
  test('ce que la session lit : qui est entré, un fil neuf depuis un 1:1, et la consigne de nommer tout le monde ensuite', () => {
    const added = roomLine({ chatId: CHAT, title: 'HD-111111 — Export', created: false, added: true }, 2);
    expect(added).toContain('la personne ajoutée vient d\'entrer');
    expect(added).toContain('nomme toutes ces personnes');
    expect(roomLine({ chatId: CHAT, title: 'x', created: false, added: true }, 3)).toContain('les personnes ajoutées viennent');
    const fresh = roomLine({ chatId: CHAT, title: 'x', created: true, added: false, from: ONE }, 2);
    expect(fresh).toContain('fil dédié créé');
    expect(fresh).toContain('Ce fil est neuf');
    expect(roomLine({ chatId: CHAT, title: 'x', created: true }, 1)).not.toContain('neuf');
  });
});

describe('un emoji en tête du titre, propre à la session', () => {
  const CHAT = '19:abc@thread.v2', OLD = '19:ancien@thread.v2', TITLE = 'HD-111111 — Export des factures';
  let root = '', dir = '';
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'tr7-')); dir = join(root, 'teams-waits'); });
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  const rooms = () => (JSON.parse(readFileSync(join(dir, '_rooms.json'), 'utf8')) as RoomState).rooms;
  const refuse = (status: number) => Object.assign(new Error(`Graph ${status} sur /chats`), { status });
  /** Un Teams qui refuse (400, ou `status`) tout titre commençant par un emoji de la liste. */
  const graph = (picky = false, status = 400) => {
    const titles: string[] = [];
    const post: GraphSend = async (_path, body) => { const t = (body as { topic: string }).topic; titles.push(t); if (picky && iconOf(t)) throw refuse(status); return { id: CHAT }; };
    const reuse: RoomReuse = { waits: [], last: async () => 0, rename: async (_c, t) => { titles.push(t); if (picky && iconOf(t)) throw refuse(status); } };
    return { titles, post, reuse };
  };
  const ICON = roomIcon(SID), iconed = (o: Partial<RoomAsk> = {}) => ask({ icon: ICON, ...o });

  test('la liste : des emojis distincts, d’un seul caractère ; seul l’un d’eux entre dans une demande', () => {
    expect(new Set(ROOM_ICONS).size).toBe(ROOM_ICONS.length);
    for (const e of ROOM_ICONS) expect([...e].length).toBe(1);
    expect(roomAsk({ sessionId: SID, members: [CAMILLE], title: 'x', icon: ROOM_ICONS[3] })).toMatchObject({ icon: ROOM_ICONS[3] });
    for (const bad of ['x', '🟣 et du texte', '', 7]) expect(roomAsk({ sessionId: SID, members: [CAMILLE], title: 'x', icon: bad })).not.toHaveProperty('icon');
    expect(roomFull(iconed({ add: ['alex.durand@example.com'] }))).toMatchObject({ icon: ICON });
  });
  test('l’emoji d’une session : toujours le même, celui de son fil d’abord, et pas celui du fil d’une autre session', () => {
    expect(ROOM_ICONS).toContain(ICON);
    expect(roomIcon(SID)).toBe(ICON);
    const other = ROOM_ICONS.find((e) => e !== ICON)!;
    // Son fil en porte déjà un : il la suit, quel que soit son rang.
    expect(roomIcon(SID, [{ sessionId: SID, title: `${other} HD-111111 — Export` }])).toBe(other);
    // Un 1:1 n'a pas de nom ; un titre sans emoji de la liste ne dit rien.
    expect(roomIcon(SID, [{ sessionId: SID, title: `${other} x`, direct: true }, { sessionId: SID, title: 'HD-111111 — Export' }])).toBe(ICON);
    // Porté par le fil d'une autre session : le suivant de la liste.
    const next = roomIcon(SID, [{ sessionId: NEW, title: `${ICON} HD-222222 — Relance` }]);
    expect(next).not.toBe(ICON);
    expect(next).toBe(ROOM_ICONS[(ROOM_ICONS.indexOf(ICON) + 1) % ROOM_ICONS.length]);
    // Tous portés : celui de son rang.
    expect(roomIcon(SID, ROOM_ICONS.map((e) => ({ sessionId: NEW, title: `${e} x` })))).toBe(ICON);
  });
  test('titres à essayer : avec l’emoji puis sans ; sans emoji demandé, le titre seul', () => {
    expect(roomTitles(iconed())).toEqual([`${ICON} ${TITLE}`, TITLE]);
    expect(roomTitles(ask())).toEqual([TITLE]);
    expect(iconOf(`${ICON} ${TITLE}`)).toBe(ICON);
    expect(iconOf(TITLE)).toBeNull();
    expect(roomTitles(iconed({ title: 'x'.repeat(ROOM_TITLE_MAX) }))[0]!.length).toBeLessThanOrEqual(ROOM_TITLE_MAX);
  });
  test('fil créé : son nom commence par l’emoji, et c’est ce titre que le poste garde', async () => {
    const g = graph();
    expect(await openRoom(dir, iconed(), NOW, ME, g.post)).toEqual({ chatId: CHAT, title: `${ICON} ${TITLE}`, created: true });
    expect(g.titles).toEqual([`${ICON} ${TITLE}`]);
    expect(rooms()[roomKey(ask())]!.title).toBe(`${ICON} ${TITLE}`);
    expect(roomIcon(SID, Object.values(rooms()))).toBe(ICON);
  });
  test('Teams refuse le nom à emoji (400) : le fil est créé avec le titre simple ; une autre erreur est rendue telle quelle', async () => {
    const g = graph(true);
    expect(await openRoom(dir, iconed(), NOW, ME, g.post)).toEqual({ chatId: CHAT, title: TITLE, created: true });
    expect(g.titles).toEqual([`${ICON} ${TITLE}`, TITLE]);
    expect(rooms()[roomKey(ask())]!.title).toBe(TITLE);
    const down = graph(true, 503);
    expect(await openRoom(dir, iconed({ sessionId: NEW }), NOW, ME, down.post)).toBe('fil non créé : Graph 503 sur /chats');
    expect(down.titles.length).toBe(1);
  });
  test('fil créé depuis « --add » : même règle', async () => {
    const g = graph();
    expect(await openRoom(dir, iconed({ add: ['alex.durand@example.com'] }), NOW, ME, g.post)).toMatchObject({ title: `${ICON} ${TITLE}`, created: true, added: false });
  });
  test('renommage : le nouveau titre garde l’emoji ; un fil qui n’en avait pas le reçoit ; refusé par Teams, le titre simple reste sans rien réécrire', async () => {
    saveRoom(dir, ask(), CHAT, TITLE, NOW);
    const g = graph();
    expect(await openRoom(dir, iconed({ rename: CHAT }), NOW + 1, ME, g.post, { reuse: g.reuse })).toEqual({ chatId: CHAT, title: `${ICON} ${TITLE}`, created: false, renamed: true });
    expect(await openRoom(dir, iconed({ rename: CHAT, title: 'HD-222222 — Relance' }), NOW + 2, ME, g.post, { reuse: g.reuse })).toMatchObject({ title: `${ICON} HD-222222 — Relance`, renamed: true });
    expect(await openRoom(dir, iconed({ rename: CHAT, title: 'HD-222222 — Relance' }), NOW + 3, ME, g.post, { reuse: g.reuse })).toEqual({ chatId: CHAT, title: `${ICON} HD-222222 — Relance`, created: false });
    expect(g.titles).toEqual([`${ICON} ${TITLE}`, `${ICON} HD-222222 — Relance`]);
    const p = graph(true);
    saveRoom(dir, ask({ sessionId: NEW }), OLD, TITLE, NOW);
    expect(await openRoom(dir, iconed({ sessionId: NEW, rename: OLD }), NOW + 4, ME, p.post, { reuse: p.reuse })).toEqual({ chatId: OLD, title: TITLE, created: false });
    expect(p.titles).toEqual([`${ICON} ${TITLE}`]);
    expect(await openRoom(dir, iconed({ sessionId: NEW, rename: OLD, title: 'HD-333333 — Suite' }), NOW + 5, ME, p.post, { reuse: p.reuse })).toMatchObject({ title: 'HD-333333 — Suite', renamed: true });
  });
  test('fil repris d’une session terminée : renommé avec l’emoji de la session qui le reprend', async () => {
    saveRoom(dir, ask(), OLD, `${ROOM_ICONS[0]} HD-000000 — Ancien`, NOW - 2 * ROOM_QUIET_MS, false, undefined, ME);
    const g = graph();
    expect(await openRoom(dir, iconed({ sessionId: NEW, reuse: [OLD] }), NOW, ME, g.post, { reuse: g.reuse })).toMatchObject({ chatId: OLD, title: `${ICON} ${TITLE}`, reused: true });
  });
  test('réglage : éteint par défaut, « icon » se lit', () => {
    expect(normRooms({ enabled: true })).toEqual({ enabled: true });
    expect(normRooms({ enabled: true, icon: true })).toEqual({ enabled: true, icon: true });
    expect(normRooms({ enabled: true, icon: 'oui' })).toEqual({ enabled: true });
  });
});

describe('les fils d’une session, pour la page', () => {
  const A = '19:aaa@thread.v2', B = '19:bbb@thread.v2', C = '19:ccc@thread.v2', ALEX = 'alex.durand@example.com';
  let root = '', dir = '';
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'tr8-')); dir = join(root, 'teams-waits'); });
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  const rooms = () => (JSON.parse(readFileSync(join(dir, '_rooms.json'), 'utf8')) as RoomState).rooms;
  const room = (o: Partial<Room>): Room => ({ chatId: A, sessionId: SID, members: [CAMILLE], title: 'HD-111111 — Export', at: NOW, ...o });

  test('titre sans son emoji : seul un emoji de la liste, suivi d’une espace, est retiré', () => {
    expect(plainTitle(`${ROOM_ICONS[4]} HD-111111 — Export`)).toBe('HD-111111 — Export');
    expect(plainTitle('HD-111111 — Export')).toBe('HD-111111 — Export');
    expect(plainTitle('✅ HD-111111')).toBe('✅ HD-111111');
  });
  test('par session : ses fils, le plus récent d’abord, et l’emoji du fil de groupe le plus récent qui en porte un', () => {
    const fox = ROOM_ICONS[33]!, bee = ROOM_ICONS[36]!, ONE = '19:11111111-aaaa-4bbb-8ccc-222222222222_33333333-aaaa-4bbb-8ccc-444444444444@unq.gbl.spaces';
    expect(roomsBySession([
      room({ chatId: A, title: `${fox} HD-111111 — Export`, at: NOW }),
      room({ chatId: B, title: 'HD-111111 — Suite', at: NOW + 5, members: [ALEX] }),
      room({ chatId: ONE, direct: true, at: NOW + 9 }),
      room({ chatId: C, sessionId: NEW, title: `${bee} HD-222222 — Relance` }),
      room({ chatId: 'pas un chat', sessionId: NEW }),
    ])).toEqual({ [SID]: { icon: fox, chats: [{ chatId: ONE, title: 'chat 1:1', kind: 'direct' }, { chatId: B, title: 'HD-111111 — Suite' }, { chatId: A, title: `${fox} HD-111111 — Export` }] }, [NEW]: { icon: bee, chats: [{ chatId: C, title: `${bee} HD-222222 — Relance` }] } });
    expect(roomsBySession([room({})])).toEqual({ [SID]: { chats: [{ chatId: A, title: 'HD-111111 — Export' }] } });
    expect(roomsBySession([])).toEqual({});
    const many = Array.from({ length: ROOMS_SHOWN + 5 }, (_, i) => room({ chatId: `19:n${i}@thread.v2`, at: NOW + i }));
    expect(roomsBySession(many)[SID]!.chats.length).toBe(ROOMS_SHOWN);
    expect(roomsBySession(many)[SID]!.chats[0]!.chatId).toBe(`19:n${ROOMS_SHOWN + 4}@thread.v2`);
  });
  test('une session sans fil de groupe montre le chat qui la lie : 1:1 reçu, fil suivi, réponse attendue', () => {
    const ONE = '19:11111111-aaaa-4bbb-8ccc-222222222222_33333333-aaaa-4bbb-8ccc-444444444444@unq.gbl.spaces', fox = ROOM_ICONS[33]!;
    // Chat 1:1 reçu de « room » : il porte le nom du chat, pas le titre demandé ; sans nom connu, « chat 1:1 ».
    expect(roomsBySession([room({ chatId: ONE, direct: true })], { chats: { [ONE]: { label: 'Camille Martin' } } })).toEqual({ [SID]: { chats: [{ chatId: ONE, title: 'Camille Martin', kind: 'direct' }] } });
    // Fil suivi (confié, demande entrante) et attente : sans registre de fils du tout.
    expect(roomsBySession([], { links: { [B]: { sessionId: SID, at: NOW }, 'pas un chat': { sessionId: SID, at: NOW } }, chats: { [B]: { label: `${fox} Équipe export` } },
      waits: { [NEW]: [{ chatId: C, chatLabel: 'Alex Durand', sentAt: NOW }, { chatId: 'AAMk-conversation', chatLabel: 'un email', channel: 'mail', sentAt: NOW }, { chatId: 'ticket:1', channel: 'ticket', sentAt: NOW }], 'pas/une session': [{ chatId: C, sentAt: NOW }] } }))
      .toEqual({ [SID]: { chats: [{ chatId: B, title: `${fox} Équipe export`, kind: 'linked' }] }, [NEW]: { chats: [{ chatId: C, title: 'Alex Durand', kind: 'wait' }] } });
  });
  test('un même chat n’est listé qu’une fois par session, sous son lien le plus fort', () => {
    // Le fil de groupe de la session est aussi suivi par elle, et elle y attend une réponse : une seule ligne, sans `kind`.
    expect(roomsBySession([room({})], { links: { [A]: { sessionId: SID, at: NOW + 5 }, [B]: { sessionId: SID, at: NOW + 9 } }, waits: { [SID]: [{ chatId: A, sentAt: NOW + 7 }, { chatId: B, chatLabel: 'Suite', sentAt: NOW + 20 }] } }))
      .toEqual({ [SID]: { chats: [{ chatId: B, title: 'chat Teams', kind: 'linked' }, { chatId: A, title: 'HD-111111 — Export' }] } });
    // Le même chat suivi par une autre session reste listé chez elle.
    expect(roomsBySession([room({})], { links: { [A]: { sessionId: NEW, at: NOW } } })[NEW]).toEqual({ chats: [{ chatId: A, title: 'chat Teams', kind: 'linked' }] });
  });
  test('lus dans le registre du poste ; sans registre, rien', () => {
    expect(sessionRooms(dir)).toEqual({});
    saveRoom(dir, ask(), A, 'HD-111111 — Export des factures', NOW);
    expect(sessionRooms(dir)).toEqual({ [SID]: { chats: [{ chatId: A, title: 'HD-111111 — Export des factures' }] } });
    // Les fils confiés du poste et les attentes du résumé s'y ajoutent.
    writeFileSync(join(dir, '_links.json'), JSON.stringify({ v: 1, chats: { [B]: { sessionId: NEW, at: NOW, upTo: 0 } } }));
    expect(sessionRooms(dir, { [NEW]: [{ chatId: C, chatLabel: 'Alex Durand', sentAt: NOW + 1 }] })[NEW]).toEqual({ chats: [{ chatId: C, title: 'Alex Durand', kind: 'wait' }, { chatId: B, title: 'chat Teams', kind: 'linked' }] });
  });
  test('changer l’emoji : chaque fil de groupe de la session est renommé, son titre gardé ; le 1:1 et les autres sessions sont laissés', async () => {
    const old = ROOM_ICONS[0]!, pick = ROOM_ICONS[7]!;
    saveRoom(dir, ask(), A, `${old} HD-111111 — Export`, NOW);
    saveRoom(dir, ask({ members: [ALEX] }), B, 'HD-111111 — Suite', NOW);
    saveRoom(dir, ask({ members: [ME] }), '19:un@unq.gbl.spaces', 'x', NOW, true);
    saveRoom(dir, ask({ sessionId: NEW }), C, `${old} HD-222222 — Relance`, NOW);
    const asks: RoomAsk[] = [], renamed: [string, string][] = [];
    const reuse: RoomReuse = { waits: [], last: async () => 0, rename: async (c, t) => { renamed.push([c, t]); } };
    const post: GraphSend = async () => { throw new Error('rien ne se crée'); };
    const rename = async (a: RoomAsk): Promise<RoomAnswer | string> => { asks.push(a); return openRoom(dir, a, NOW + 1, ME, post, { reuse }); };
    expect(await setRoomIcon(dir, SID, pick, rename)).toEqual({ renamed: 2, errors: [] });
    expect(asks.map((a) => [a.rename, a.title, a.icon, a.members])).toEqual([[A, 'HD-111111 — Export', pick, [CAMILLE]], [B, 'HD-111111 — Suite', pick, [ALEX]]]);
    expect(renamed).toEqual([[A, `${pick} HD-111111 — Export`], [B, `${pick} HD-111111 — Suite`]]);
    expect(sessionRooms(dir)[SID]!.icon).toBe(pick);
    expect(rooms()[roomKey(ask({ sessionId: NEW }))]!.title).toBe(`${old} HD-222222 — Relance`);
    // La prochaine demande de fil de la session reprend l'emoji choisi.
    expect(roomIcon(SID, Object.values(rooms()))).toBe(pick);
    // Redemandé : rien à renommer.
    expect(await setRoomIcon(dir, SID, pick, rename)).toEqual({ renamed: 0, errors: [] });
    expect(asks.length).toBe(2);
  });
  test('refus : emoji hors de la liste, session sans fil de groupe, renommage refusé ou emoji refusé par Teams', async () => {
    const pick = ROOM_ICONS[7]!, never = async (): Promise<RoomAnswer | string> => { throw new Error('pas appelé'); };
    expect(await setRoomIcon(dir, SID, '✅', never)).toEqual({ renamed: 0, errors: ['emoji hors de la liste'] });
    expect(await setRoomIcon(dir, SID, pick, never)).toEqual({ renamed: 0, errors: ['aucun fil de groupe pour cette session'] });
    saveRoom(dir, ask(), A, 'HD-111111 — Export', NOW);
    saveRoom(dir, ask({ members: [ALEX] }), B, 'HD-111111 — Suite', NOW);
    expect(await setRoomIcon(dir, SID, pick, async (a) => (a.rename === A ? 'fil non renommé : Graph 403' : { chatId: B, title: a.title, created: false }))).toEqual({ renamed: 0, errors: ['fil non renommé : Graph 403', 'Teams a refusé le nom avec cet emoji'] });
  });
});

describe('les fils d’une session fermée sont masqués dans Teams', () => {
  const A = '19:aaa@thread.v2', B = '19:bbb@thread.v2', C = '19:ccc@thread.v2', ONE = '19:11111111-aaaa-4bbb-8ccc-222222222222_33333333-aaaa-4bbb-8ccc-444444444444@unq.gbl.spaces';
  let root = '', dir = '';
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'tr9-')); dir = join(root, 'teams-waits'); });
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  const rooms = () => (JSON.parse(readFileSync(join(dir, '_rooms.json'), 'utf8')) as RoomState).rooms;
  const room = (o: Partial<Room>): Room => ({ chatId: A, sessionId: SID, members: [CAMILLE], title: 'HD-111111 — Export', at: NOW, ...o });
  const wait = (chatId: string, status: Wait['status']): Wait => ({ sessionId: SID, chatId, messageId: '1700000000001', sentAt: NOW, status, excerpt: 'x', reminders: 0 } as Wait);
  const OPEN = new Set([SID]), NONE = new Set<string>();

  test('réglage : éteint par défaut ; allumé, « login » demande Chat.ReadWrite', () => {
    expect(normRooms({ enabled: true, hide: true })).toEqual({ enabled: true, hide: true });
    expect(normRooms({ enabled: true, hide: 1 })).toEqual({ enabled: true });
    expect(loginScope({ ...defaultConfig, rooms: { enabled: true, hide: true } })).toBe('Chat.Read User.Read offline_access Chat.Create Chat.ReadWrite');
    expect(loginScope({ ...defaultConfig, rooms: { enabled: false, hide: true } })).toBe('Chat.Read User.Read offline_access');
  });
  test('session ouverte : sa présence se note, pas plus souvent que la cadence ; rien n’est masqué', () => {
    expect(roomsToHide({ k: room({}) }, OPEN, [], NOW, ME)).toEqual({ seen: ['k'], hide: [] });
    expect(roomsToHide({ k: room({ seen: NOW - ROOM_SEEN_EVERY_MS + 1 }) }, OPEN, [], NOW, ME)).toEqual({ seen: [], hide: [] });
    expect(roomsToHide({ k: room({ seen: NOW - ROOM_SEEN_EVERY_MS }) }, OPEN, [], NOW, ME)).toEqual({ seen: ['k'], hide: [] });
  });
  test('session partie : masqué après le délai, si elle a été vue ici, sans attente vivante, une seule fois', () => {
    const gone = NOW - ROOM_GONE_MS;
    expect(roomsToHide({ k: room({ seen: gone }) }, NONE, [], NOW, ME)).toEqual({ seen: [], hide: [A] });
    expect(roomsToHide({ k: room({ seen: gone + 1 }) }, NONE, [], NOW, ME).hide).toEqual([]);
    // Jamais vue ouverte ici : fil d'avant le réglage, ou d'une session d'un autre poste gardé par le poste veilleur.
    expect(roomsToHide({ k: room({}) }, NONE, [], NOW, ME).hide).toEqual([]);
    // La session fermée attend encore une réponse dans ce fil ; une attente close ne retient rien.
    expect(roomsToHide({ k: room({ seen: gone }) }, NONE, [wait(A, 'open')], NOW, ME).hide).toEqual([]);
    expect(roomsToHide({ k: room({ seen: gone }) }, NONE, [wait(A, 'dismissed'), wait(B, 'open')], NOW, ME).hide).toEqual([A]);
    // Déjà masqué ; rouverte puis refermée depuis : masqué de nouveau.
    expect(roomsToHide({ k: room({ seen: gone, hidden: gone + 5 }) }, NONE, [], NOW, ME).hide).toEqual([]);
    expect(roomsToHide({ k: room({ seen: gone, hidden: gone - 5 }) }, NONE, [], NOW, ME).hide).toEqual([A]);
    // Ni un 1:1, ni le fil d'un autre compte ; au plus ROOM_HIDE_MAX par passe.
    expect(roomsToHide({ k: room({ chatId: ONE, direct: true, seen: gone }), o: room({ chatId: B, seen: gone, owner: CAMILLE }) }, NONE, [], NOW, ME).hide).toEqual([]);
    const many = Object.fromEntries(Array.from({ length: ROOM_HIDE_MAX + 3 }, (_, i) => [`k${i}`, room({ chatId: `19:n${i}@thread.v2`, seen: gone })]));
    expect(roomsToHide(many, NONE, [], NOW, ME).hide.length).toBe(ROOM_HIDE_MAX);
  });
  test('la passe : note les sessions ouvertes, fait masquer les fils des sessions parties, garde ce qui a été fait', async () => {
    saveRoom(dir, ask(), A, 'HD-111111 — Export', NOW);
    saveRoom(dir, ask({ sessionId: NEW }), B, 'HD-222222 — Relance', NOW);
    const asked: string[][] = [];
    const hide = async (ids: string[]) => { asked.push(ids); return { done: ids, errors: [] }; };
    expect(await runRoomHide(dir, new Set([SID, NEW]), [], NOW, ME, hide)).toEqual({ hidden: 0, errors: [] });
    expect(asked).toEqual([]);
    expect(Object.values(rooms()).map((r) => r.seen)).toEqual([NOW, NOW]);
    // SID se ferme : rien avant le délai, puis son fil est masqué ; celui de NEW, toujours ouverte, reste.
    expect(await runRoomHide(dir, new Set([NEW]), [], NOW + ROOM_GONE_MS - 1, ME, hide)).toEqual({ hidden: 0, errors: [] });
    expect(await runRoomHide(dir, new Set([NEW]), [], NOW + ROOM_GONE_MS, ME, hide)).toEqual({ hidden: 1, errors: [] });
    expect(asked).toEqual([[A]]);
    expect(rooms()[roomKey(ask())]).toMatchObject({ seen: NOW, hidden: NOW + ROOM_GONE_MS });
    expect(rooms()[roomKey(ask({ sessionId: NEW }))]!.hidden).toBeUndefined();
    expect(sessionRooms(dir)[SID]!.chats).toEqual([{ chatId: A, title: 'HD-111111 — Export', hidden: true }]);
    expect(await runRoomHide(dir, new Set([NEW]), [], NOW + 2 * ROOM_GONE_MS, ME, hide)).toEqual({ hidden: 0, errors: [] });
    expect(asked.length).toBe(1);
  });
  test('masquage refusé : dit par la passe, retenté à la suivante ; un fil non demandé n’est pas noté', async () => {
    saveRoom(dir, ask(), A, 'HD-111111 — Export', NOW);
    markRooms(dir, { seen: [roomKey(ask())] }, NOW - ROOM_GONE_MS);
    expect(await runRoomHide(dir, NONE, [], NOW, ME, async () => ({ done: [], errors: ['Graph 403 sur /chats', 'Graph 403 sur /chats'] }))).toEqual({ hidden: 0, errors: ['fil masqué : Graph 403 sur /chats'] });
    expect(await runRoomHide(dir, NONE, [], NOW, ME, async () => { throw new Error('réseau'); })).toEqual({ hidden: 0, errors: ['fil masqué : réseau'] });
    expect(rooms()[roomKey(ask())]!.hidden).toBeUndefined();
    expect(await runRoomHide(dir, NONE, [], NOW, ME, async () => ({ done: [B], errors: [] }))).toEqual({ hidden: 0, errors: [] });
    expect(await runRoomHide(dir, NONE, [], NOW, ME, async (ids) => ({ done: ids, errors: [] }))).toEqual({ hidden: 1, errors: [] });
  });
  test('le registre garde les marques d’un fil redemandé par sa session, pas celles d’un fil repris ; « réaffiché » retire la marque', () => {
    saveRoom(dir, ask(), A, 'HD-111111 — Export', NOW);
    markRooms(dir, { seen: [roomKey(ask())], hidden: [A] }, NOW + 1);
    saveRoom(dir, ask(), A, 'HD-111111 — Export des factures', NOW + 2);
    expect(rooms()[roomKey(ask())]).toMatchObject({ title: 'HD-111111 — Export des factures', seen: NOW + 1, hidden: NOW + 1 });
    markRooms(dir, { shown: [A] }, NOW + 3);
    expect(rooms()[roomKey(ask())]!.hidden).toBeUndefined();
    expect(rooms()[roomKey(ask())]!.seen).toBe(NOW + 1);
    markRooms(dir, { hidden: [A] }, NOW + 4);
    saveRoom(dir, ask({ sessionId: NEW }), A, 'HD-222222 — Relance', NOW + 5);
    expect(rooms()[roomKey(ask({ sessionId: NEW }))]).toEqual({ chatId: A, sessionId: NEW, members: [CAMILLE], title: 'HD-222222 — Relance', at: NOW + 5 });
    // Un 1:1 ne se masque pas ; sans registre, rien ne s'écrit.
    saveRoom(dir, ask({ sessionId: SID, members: [ME] }), ONE, 'x', NOW, true);
    markRooms(dir, { hidden: [ONE] }, NOW + 6);
    expect(Object.values(rooms()).find((r) => r.chatId === ONE)!.hidden).toBeUndefined();
    markRooms(join(root, 'absent'), { hidden: [A] }, NOW);
  });
  test('demande d’un autre poste : masquer ou réafficher des fils de groupe, rien d’autre ; seuls ceux du registre d’ici', () => {
    expect(roomVisAsk({ hide: [A, A, 'pas un chat', 7, ONE] })).toEqual({ what: 'hide', chatIds: [A] });
    expect(roomVisAsk({ show: [B] })).toEqual({ what: 'show', chatIds: [B] });
    expect(roomVisAsk({ hide: [] })).toEqual({ what: 'hide', chatIds: [] });
    for (const not of [null, 'x', [], {}, { hide: A }, { sessionId: SID, hide: [A] }, { sessionId: SID, members: [CAMILLE], title: 'x' }]) expect(roomVisAsk(not), JSON.stringify(not)).toBeNull();
    expect(roomVisAsk({ hide: Array.from({ length: ROOM_HIDE_MAX + 4 }, (_, i) => `19:n${i}@thread.v2`) })!.chatIds.length).toBe(ROOM_HIDE_MAX);
    const kept = { a: room({ chatId: A, owner: ME }), b: room({ chatId: B, owner: CAMILLE }), o: room({ chatId: ONE, direct: true }) };
    expect(roomsOwned(kept, [A, B, C, ONE], ME)).toEqual([A]);
    expect(roomsOwned(kept, [A, B], null)).toEqual([A, B]);
  });
});

describe('connexion sous un autre compte', () => {
  const ADMIN = '99999999-aaaa-4bbb-8ccc-999999999999';
  let root = '', dir = '';
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'tr5-')); dir = join(root, 'teams-waits'); });
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  const oneOf = (me: string) => `19:${[CAMILLE, me].sort().join('_')}@unq.gbl.spaces`;
  const graph = (me: string, group: string) => { const kinds: string[] = []; const post: GraphSend = async (_p, body) => { const k = (body as { chatType: string }).chatType; kinds.push(k); return { id: k === 'oneOnOne' ? oneOf(me) : group }; }; return { kinds, post }; };

  test('« login » : un compte différent de celui que le poste surveille est refusé, sauf « --switch » ; le même, ou un premier login, passe', () => {
    const old = { id: ME, displayName: 'Alex Durand', upn: 'alex.durand@example.com' }, admin = { id: ADMIN, displayName: 'Alex Durand', upn: 'alex.admin@example.com' };
    const r = loginRefusal(old, admin, false)!;
    expect(r).toContain('Compte différent');
    expect(r).toContain('alex.durand@example.com');
    expect(r).toContain('alex.admin@example.com');
    expect(r).toContain('--switch');
    expect(loginRefusal(old, admin, true)).toBeNull();
    expect(loginRefusal(old, { ...old }, false)).toBeNull();
    expect(loginRefusal(undefined, admin, false)).toBeNull();
    expect(loginRefusal({ displayName: 'sans id' }, admin, false)).toBeNull();
  });
  test('un 1:1 gardé sous un autre compte n’est pas rendu : celui du compte d’aujourd’hui est redemandé', async () => {
    const before = graph(ADMIN, '19:g1@thread.v2');
    expect(await openRoom(dir, ask(), NOW, ADMIN, before.post, { waits: [] })).toMatchObject({ chatId: oneOf(ADMIN), direct: true });
    const after = graph(ME, '19:g2@thread.v2');
    expect(await openRoom(dir, ask(), NOW + 1, ME, after.post, { waits: [] })).toMatchObject({ chatId: oneOf(ME), direct: true });
    expect(after.kinds).toEqual(['oneOnOne']);
    // Le même compte : le 1:1 gardé est rendu sans rien redemander.
    expect(await openRoom(dir, ask(), NOW + 2, ME, after.post, { waits: [] })).toMatchObject({ chatId: oneOf(ME), direct: true });
    expect(after.kinds.length).toBe(1);
  });
  test('un fil de groupe créé sous un autre compte n’est ni rendu, ni repris, ni renommé', async () => {
    const before = graph(ADMIN, '19:g1@thread.v2');
    await openRoom(dir, ask(), NOW, ADMIN, before.post);
    const after = graph(ME, '19:g2@thread.v2');
    const reuse: RoomReuse = { waits: [], last: async () => 0, rename: async () => { throw new Error('pas attendu'); } };
    expect(await openRoom(dir, ask({ rename: '19:g1@thread.v2', title: 'autre' }), NOW + 1, ME, after.post, { reuse })).toContain('inconnu');
    expect(await openRoom(dir, ask({ sessionId: NEW, reuse: ['19:g1@thread.v2'] }), NOW + 10 * 86_400_000, ME, after.post, { reuse })).toMatchObject({ chatId: '19:g2@thread.v2', created: true });
    expect(await openRoom(dir, ask(), NOW + 2, ME, after.post)).toMatchObject({ chatId: '19:g2@thread.v2', created: true });
    // Un fil gardé sans compte (poste qui lit par un autre, version d'avant) reste rendu.
    saveRoom(dir, ask({ sessionId: 'cccccccc-1111-4222-8333-444444444444' }), '19:g3@thread.v2', 'x', NOW);
    expect(await openRoom(dir, ask({ sessionId: 'cccccccc-1111-4222-8333-444444444444' }), NOW + 3, ME, after.post)).toMatchObject({ chatId: '19:g3@thread.v2', created: false });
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
  test('silence d’un fil : le renommage ne compte pas, le dernier vrai message si ; sans vrai message, la date la plus récente', () => {
    const at = (iso: string, messageType?: string) => ({ createdDateTime: iso, ...(messageType ? { messageType } : {}) });
    expect(lastSaidAt([])).toBe(0);
    expect(lastSaidAt([at('2026-03-10T10:00:00Z', 'systemEventMessage'), at('2026-03-02T09:00:00Z'), at('2026-03-01T09:00:00Z')])).toBe(Date.parse('2026-03-02T09:00:00Z'));
    expect(lastSaidAt([at('2026-03-10T10:00:00Z', 'systemEventMessage'), at('2026-03-09T10:00:00Z', 'systemEventMessage')])).toBe(Date.parse('2026-03-10T10:00:00Z'));
    expect(lastSaidAt([at('pas une date')])).toBeNull();
  });
  test('allumée : demande incomplète refusée avant tout appel', () => {
    const r = run(['room', CAMILLE, '--session', SID], { enabled: true, rooms: { enabled: true } });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('--title');
  });
  test('« --rename » sans le réglage « reuse » : refusé avec le réglage à allumer, où qu’il soit placé dans la commande', () => {
    const waits = join(root, 'waits'); mkdirSync(waits);
    writeFileSync(join(waits, '_rooms.json'), JSON.stringify({ v: 1, rooms: { [`${SID}|${CAMILLE}`]: { chatId: '19:abc@thread.v2', sessionId: SID, members: [CAMILLE], title: 'HD-111111 — Export', at: NOW } } } satisfies RoomState));
    const on = { enabled: true, rooms: { enabled: true } };
    for (const args of [['room', CAMILLE, '--title', 'HD-222222 — Relance', '--rename', '--session', SID], ['room', '--rename', CAMILLE, '--session', SID, '--title', 'HD-222222 — Relance']]) {
      const r = run(args, on);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain('"reuse"');
    }
    // Même titre : rien à renommer, le fil est rendu.
    expect(run(['room', CAMILLE, '--title', 'HD-111111 — Export', '--rename', '--session', SID], on).stdout).toContain('chatId 19:abc@thread.v2');
  });
  test('« --add » : sans personne, ou avec « --rename », refusé ; le fil déjà tenu avec tout le monde est rendu sans jeton ni réseau', () => {
    const ALEX = 'alex.durand@example.com', both = [CAMILLE, ALEX].sort();
    const waits = join(root, 'waits'); mkdirSync(waits);
    writeFileSync(join(waits, '_rooms.json'), JSON.stringify({ v: 1, rooms: { [`${SID}|${both.join(',')}`]: { chatId: '19:abc@thread.v2', sessionId: SID, members: both, title: 'HD-111111 — Export', at: NOW } } } satisfies RoomState));
    const on = { enabled: true, rooms: { enabled: true } };
    const bare = run(['room', CAMILLE, '--title', 'x', '--session', SID, '--add'], on);
    expect(bare.status).toBe(1);
    expect(bare.stderr).toContain('--add');
    expect(run(['room', CAMILLE, '--add', ALEX, '--rename', '--title', 'x', '--session', SID], on).stderr).toContain('l\'un après l\'autre');
    for (const args of [['room', CAMILLE, '--add', ALEX, '--title', 'x', '--session', SID], ['room', '--add=' + ALEX, CAMILLE, '--session', SID, '--title', 'x']]) {
      const r = run(args, on);
      expect(r.status).toBe(0);
      expect(r.stdout).toContain('chatId 19:abc@thread.v2');
      expect(r.stdout).toContain('nomme toutes ces personnes');
    }
    const j = run(['room', '--stdin'], on, JSON.stringify({ sessionId: SID, members: [CAMILLE], add: [ALEX], title: 'x' }));
    expect(JSON.parse(j.stdout)).toMatchObject({ chatId: '19:abc@thread.v2', created: false, added: false });
  });
  test('réglage « icon » : un fil déjà connu est rendu tel qu’il est nommé ; « --rename » au même titre demande l’emoji (donc le réglage « reuse »)', () => {
    const waits = join(root, 'waits'); mkdirSync(waits);
    writeFileSync(join(waits, '_rooms.json'), JSON.stringify({ v: 1, rooms: { [`${SID}|${CAMILLE}`]: { chatId: '19:abc@thread.v2', sessionId: SID, members: [CAMILLE], title: 'HD-111111 — Export', at: NOW } } } satisfies RoomState));
    const on = { enabled: true, rooms: { enabled: true, icon: true } };
    const r = run(['room', CAMILLE, '--title', 'HD-111111 — Export', '--session', SID], on);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('« HD-111111 — Export » — chatId 19:abc@thread.v2');
    const again = run(['room', CAMILLE, '--title', 'HD-111111 — Export', '--rename', '--session', SID], on);
    expect(again.status).toBe(1);
    expect(again.stderr).toContain('"reuse"');
  });
  test('« room-icon » : refusé tant que le réglage « icon » est éteint, puis pour un emoji hors de la liste ou une session sans fil', () => {
    const off = run(['room-icon', SID, ROOM_ICONS[0]!], { enabled: true, rooms: { enabled: true } });
    expect(off.status).toBe(1);
    expect(off.stderr).toContain('"icon"');
    const on = { enabled: true, rooms: { enabled: true, icon: true } };
    expect(run(['room-icon', SID, 'x'], on).stderr).toContain('emoji hors de la liste');
    const none = run(['room-icon', SID, ROOM_ICONS[0]!], on);
    expect(none.status).toBe(1);
    expect(none.stderr).toContain('aucun fil de groupe');
  });
  test('« room --stdin » avec une demande de masquage : refusée tant que « hide » est éteint ici ; allumé, un fil inconnu d’ici n’est pas touché, sans jeton', () => {
    const off = run(['room', '--stdin'], { enabled: true, rooms: { enabled: true } }, JSON.stringify({ hide: ['19:abc@thread.v2'] }));
    expect(off.status).toBe(1);
    expect(off.stderr).toContain('"hide"');
    const on = run(['room', '--stdin'], { enabled: true, rooms: { enabled: true, hide: true } }, JSON.stringify({ hide: ['19:abc@thread.v2'] }));
    expect(on.status).toBe(0);
    expect(JSON.parse(on.stdout)).toEqual({ done: [], errors: [] });
  });
  test('un fil déjà connu est rendu sans jeton ni réseau, en texte ou en JSON', () => {
    const waits = join(root, 'waits'); mkdirSync(waits);
    writeFileSync(join(waits, '_rooms.json'), JSON.stringify({ v: 1, rooms: { [`${SID}|${CAMILLE}`]: { chatId: '19:abc@thread.v2', sessionId: SID, members: [CAMILLE], title: 'HD-111111 — Export', at: NOW } } } satisfies RoomState));
    const on = { enabled: true, rooms: { enabled: true } };
    const r = run(['room', CAMILLE, '--title', 'peu importe', '--session', SID], on);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('chatId 19:abc@thread.v2');
    const j = run(['room', '--stdin'], on, JSON.stringify({ sessionId: SID, members: [CAMILLE], title: 'peu importe' }));
    expect(JSON.parse(j.stdout)).toEqual({ chatId: '19:abc@thread.v2', title: 'HD-111111 — Export', created: false, followed: false });
    expect(r.stdout).toContain('PAS suivi');   // vue par conversation éteinte : personne ne remettrait la suite
  });
  test('les personnes à mentionner sont gardées avec le fil : rendues sans jeton ni réseau, en texte et en JSON, et un fil redemandé les garde', () => {
    const waits = join(root, 'waits'); mkdirSync(waits);
    saveRoom(waits, ask(), '19:abc@thread.v2', 'HD-111111 — Export', NOW);
    expect(keptPeople(waits, '19:abc@thread.v2')).toEqual([]);
    const people = [{ id: CAMILLE, displayName: 'Camille Martin' }];
    keepPeople(waits, '19:abc@thread.v2', people);
    keepPeople(waits, '19:autre@thread.v2', [{ id: ME, displayName: 'X' }]);
    saveRoom(waits, ask(), '19:abc@thread.v2', 'HD-111111 — Export', NOW + 1);
    expect(keptPeople(waits, '19:abc@thread.v2')).toEqual(people);
    const on = { enabled: true, rooms: { enabled: true } };
    const r = run(['room', CAMILLE, '--title', 'x', '--session', SID], on);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain(`mentions [{"id":"${CAMILLE}","displayName":"Camille Martin"}]`);
    const j = run(['room', '--stdin'], on, JSON.stringify({ sessionId: SID, members: [CAMILLE], title: 'x' }));
    expect(JSON.parse(j.stdout)).toMatchObject({ chatId: '19:abc@thread.v2', people });
  });
  test('vue par conversation allumée : le fil est suivi par la session, et la commande le dit ; demande d’un autre poste sans son nom : pas de suivi', () => {
    const waits = join(root, 'waits'); mkdirSync(waits);
    writeFileSync(join(waits, '_rooms.json'), JSON.stringify({ v: 1, rooms: { [`${SID}|${CAMILLE}`]: { chatId: '19:abc@thread.v2', sessionId: SID, members: [CAMILLE], title: 'HD-111111 — Export', at: NOW } } } satisfies RoomState));
    const on = { enabled: true, rooms: { enabled: true }, conversations: { enabled: true } };
    const j = run(['room', '--stdin'], on, JSON.stringify({ sessionId: SID, members: [CAMILLE], title: 'x' }));
    expect(JSON.parse(j.stdout)).toMatchObject({ chatId: '19:abc@thread.v2', followed: false });
    expect(() => readFileSync(join(waits, '_links.json'))).toThrow();
    const r = run(['room', CAMILLE, '--title', 'x', '--session', SID], on);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('Ce fil est suivi');
    expect((JSON.parse(readFileSync(join(waits, '_links.json'), 'utf8')) as LinkState).chats['19:abc@thread.v2']).toMatchObject({ sessionId: SID, n: 1 });
  });
});
