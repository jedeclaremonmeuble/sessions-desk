// Canaux suivis (teams-watcher.ts) : les conversations d'un canal d'équipe dans la vue par conversation — clé de fil,
// réglage, lecture d'un canal, « à voir » selon le niveau, pointage « Vu », conversation confiée à une session,
// réponse depuis la page.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { PROTECTED } from '../src/config-edit.ts';
import {
  CHANNELS_MAX, chanThreadFrom, channelKey, channelMessagesPath, channelRepliesPath, channelRows, sendChannelReply, channelSeenTargets, channelThreadKey, conversationsView, conversationThread, defaultChannels,
  defaultConfig, defaultConversations, channelChats, channelFirstBurst, defaultInbound, linkConversation, loginScope, moveSession, runLinks, serveGraph, sessionChats, unlinkConversation, markConversationSeen, normChannels, readChannels, runChannels, setOwner, threadRef, writeSummary,
  type ChannelPick, type LinkDeps, type LinkState, type ChannelState, type ChanThread, type ConvState, type GraphMessage,
} from '../src/teams-watcher.ts';

const ME = 'me-id', OTHER = 'other-id';
const TEAM = '00000000-0000-4000-8000-000000000001', CHAN = '19:0123456789abcdef@thread.v2', CHAN2 = '19:fedcba9876543210@thread.v2';
const T0 = Date.UTC(2026, 10, 20, 10, 0), MIN = 60_000, DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString();
const msg = (id: string, at: number, html: string, o: Partial<GraphMessage> = {}): GraphMessage => ({ id, createdDateTime: iso(at), messageType: 'message', body: { contentType: 'html', content: html }, from: { user: { id: OTHER, displayName: 'Camille MARTIN' } }, ...o });
const mine = (id: string, at: number, html: string): GraphMessage => msg(id, at, html, { from: { user: { id: ME, displayName: 'Alex Durand' } } });
const key = (root: string, chan = CHAN) => channelThreadKey(TEAM, chan, root);
const thread = (root: GraphMessage, chan = CHAN): ChanThread => chanThreadFrom(TEAM, chan, root, ME)!;
const state = (threads: Record<string, ChanThread>, level: 'all' | 'mine' = 'all', since = T0 - DAY): ChannelState => ({
  v: 1, at: T0, days: 14, threads,
  channels: { [channelKey(TEAM, CHAN)]: { team: TEAM, channel: CHAN, level, label: 'Support', teamLabel: 'Équipe', since, readAt: T0 } },
});
const NOW = T0 + 30 * MIN;

beforeEach(() => setOwner('Alex Durand'));

describe('clé de fil et réglage', () => {
  test('une clé de canal se lit en un seul endroit ; un chat garde son id ; une clé mal formée ne désigne rien', () => {
    expect(threadRef(key('1700000000001'))).toEqual({ kind: 'channel', team: TEAM, channel: CHAN, root: '1700000000001' });
    expect(threadRef(channelKey(TEAM, CHAN))).toEqual({ kind: 'channel', team: TEAM, channel: CHAN, root: null });
    expect(threadRef('19:abc@thread.v2')).toEqual({ kind: 'chat', chatId: '19:abc@thread.v2' });
    expect(threadRef('canal:pas-une-equipe:19:x@thread.v2:1')).toBeNull();
    expect(threadRef('canal:*')).toBeNull();
    expect(threadRef('')).toBeNull();
  });
  test('chemin de lecture : les conversations récentes du canal, réponses comprises', () => {
    expect(channelMessagesPath(TEAM, CHAN)).toBe(`/teams/${TEAM}/channels/19%3A0123456789abcdef%40thread.v2/messages?$top=20&$expand=replies`);
  });
  test('réglage : éteint par défaut, canaux mal formés et doublons écartés, niveau « mine » par défaut, bornes tenues', () => {
    expect(normChannels(undefined)).toEqual(defaultChannels);
    const c = normChannels({ enabled: true, everyMinutes: 0, days: 500, list: [
      { team: TEAM.toUpperCase(), channel: CHAN, level: 'all' }, { team: TEAM, channel: CHAN, level: 'mine' }, { team: TEAM, channel: CHAN2 },
      { team: 'x', channel: CHAN }, { team: TEAM, channel: '19:x/../y@thread.v2' }, 'n’importe quoi',
    ] });
    expect(c).toEqual({ enabled: true, reply: false, everyMinutes: 2, days: 90, list: [{ team: TEAM, channel: CHAN, level: 'all' }, { team: TEAM, channel: CHAN2, level: 'mine' }] });
    const many = Array.from({ length: 20 }, (_, i) => ({ team: TEAM, channel: `19:canal${i}@thread.v2` }));
    expect(normChannels({ list: many }).list).toHaveLength(CHANNELS_MAX);
  });
  test('« login » ne demande la lecture des canaux que si le réglage est allumé', () => {
    expect(loginScope(defaultConfig)).not.toContain('ChannelMessage.Read.All');
    const on = loginScope({ ...defaultConfig, channels: { ...defaultChannels, enabled: true } });
    for (const s of ['Team.ReadBasic.All', 'Channel.ReadBasic.All', 'ChannelMessage.Read.All', 'Chat.Read']) expect(on.split(' ')).toContain(s);
  });
  test('répondre dans un canal : éteint par défaut, un vrai « true » l’allume, et « login » ne demande le droit d’écrire qu’alors ; la page ne change pas ce réglage', () => {
    expect(normChannels({ enabled: true, reply: 'oui' }).reply).toBe(false);
    expect(normChannels({ reply: true }).reply).toBe(true);
    expect(loginScope({ ...defaultConfig, channels: { ...defaultChannels, enabled: true } })).not.toContain('ChannelMessage.Send');
    expect(loginScope({ ...defaultConfig, channels: { ...defaultChannels, reply: true } })).not.toContain('ChannelMessage.Send');
    expect(loginScope({ ...defaultConfig, channels: { ...defaultChannels, enabled: true, reply: true } }).split(' ')).toContain('ChannelMessage.Send');
    expect(PROTECTED).toContain('modules.teams.channels.reply');
    expect(channelRepliesPath(TEAM, CHAN, '100')).toBe(`/teams/${TEAM}/channels/19%3A0123456789abcdef%40thread.v2/messages/100/replies`);
  });
});

describe('une conversation de canal', () => {
  test('le post puis ses réponses, dans l’ordre ; l’objet ; le dernier message', () => {
    const t = thread(msg('100', T0, '<p>Le service est lent ce matin</p>', { subject: '  Lenteurs  ', webUrl: 'https://teams.example.com/m/100', replies: [msg('102', T0 + 2 * MIN, '<p>Corrigé</p>'), mine('101', T0 + MIN, '<p>Je regarde</p>')] }));
    expect(t).toMatchObject({ team: TEAM, channel: CHAN, subject: 'Lenteurs', webUrl: 'https://teams.example.com/m/100', lastId: '102', lastAt: T0 + 2 * MIN, lastFrom: 'Camille MARTIN', who: 'other', excerpt: 'Corrigé' });
    expect(t.recent.map((m) => [m.id, m.who])).toEqual([['100', 'other'], ['101', 'me'], ['102', 'other']]);
  });
  test('mention de l’utilisateur par son id ; mention du canal ou de l’équipe notée à part', () => {
    const t = thread(msg('100', T0, '<p>Bonjour</p>', { replies: [
      msg('101', T0 + MIN, '<p><at id="0">Quelqu’un</at> tu valides ?</p>', { mentions: [{ mentioned: { user: { id: ME } } }] }),
      msg('102', T0 + 2 * MIN, '<p><at id="0">Support</at> à lire</p>', { mentions: [{ mentioned: { conversation: { id: CHAN } } }] }),
    ] }));
    expect(t.recent.map((m) => m.mention)).toEqual([false, true, false]);
    expect(t.wide).toEqual(['102']);
  });
  test('une application porte son nom ; une carte sans texte, un post supprimé ou des réponses sans leur post : rien', () => {
    expect(thread(msg('100', T0, '<p>Déploiement terminé</p>', { from: { application: { displayName: 'Robot' } } }))).toMatchObject({ who: 'app', lastFrom: 'Robot' });
    expect(chanThreadFrom(TEAM, CHAN, msg('100', T0, '', { attachments: [{ contentType: 'application/vnd.microsoft.card.adaptive' }] }), ME)).toBeNull();
    expect(chanThreadFrom(TEAM, CHAN, msg('100', T0, '<p>x</p>', { deletedDateTime: iso(T0 + MIN), replies: [msg('101', T0 + MIN, '<p>y</p>')] }), ME)).toBeNull();
  });
  test('longue conversation : le post d’origine reste, avec les 19 dernières réponses', () => {
    const t = thread(msg('100', T0, '<p>Sujet</p>', { replies: Array.from({ length: 30 }, (_, i) => msg(String(200 + i), T0 + (i + 1) * MIN, `<p>réponse ${i}</p>`)) }));
    expect(t.recent).toHaveLength(20);
    expect([t.recent[0]!.id, t.recent[1]!.id, t.recent.at(-1)!.id]).toEqual(['100', '211', '229']);
  });
});

describe('lignes de la vue', () => {
  const plain = () => thread(msg('100', T0, '<p>Nouvelle procédure en ligne</p>', { subject: 'Procédure' }));
  test('niveau « all » : un post d’un collègue est à voir, jusqu’au pointage', () => {
    const st = state({ [key('100')]: plain() });
    const [r] = channelRows(st, undefined, NOW);
    expect(r).toMatchObject({ chatId: key('100'), type: 'channel', place: 'Équipe › Support', label: 'Procédure', unseen: true, ball: null, by: 'other' });
    expect(r!.news.map((m) => m.id)).toEqual(['100']);
    expect(channelRows(st, { v: 1, chats: { [key('100')]: T0 } }, NOW)[0]).toMatchObject({ unseen: false, news: [] });
  });
  test('niveau « mine » : le même post ne remonte pas ; une mention de lui, du canal, ou une réponse dans sa conversation, si', () => {
    expect(channelRows(state({ [key('100')]: plain() }, 'mine'), undefined, NOW)[0]).toMatchObject({ unseen: false, ball: null });
    const named = thread(msg('100', T0, '<p>Bonjour</p>', { replies: [msg('101', T0 + MIN, '<p>à lire</p>', { mentions: [{ mentioned: { conversation: { id: CHAN } } }] })] }));
    expect(channelRows(state({ [key('100')]: named }, 'mine'), undefined, NOW)[0]).toMatchObject({ unseen: true, ball: null });
    const inMine = thread(msg('100', T0, '<p>Sujet</p>', { replies: [mine('101', T0 + MIN, '<p>Je prends</p>'), msg('102', T0 + 2 * MIN, '<p>Entendu, je note</p>')] }));
    const [r] = channelRows(state({ [key('100')]: inMine }, 'mine'), undefined, NOW);
    expect(r).toMatchObject({ unseen: true, ball: null });
    expect(r!.news.map((m) => m.id)).toEqual(['102']);
  });
  test('à toi de répondre : on le mentionne, ou une question suit son message — quel que soit le niveau', () => {
    const asked = thread(msg('100', T0, '<p>Sujet</p>', { replies: [msg('101', T0 + MIN, '<p><at id="0">Alex</at> tu valides ?</p>', { mentions: [{ mentioned: { user: { id: ME } } }] })] }));
    expect(channelRows(state({ [key('100')]: asked }, 'mine'), undefined, NOW)[0]).toMatchObject({ ball: 'reply', why: 'mention', unseen: true });
    const follow = thread(msg('100', T0, '<p>Sujet</p>', { replies: [mine('101', T0 + MIN, '<p>C’est livré</p>'), msg('102', T0 + 2 * MIN, '<p>Sur quel environnement ?</p>')] }));
    expect(channelRows(state({ [key('100')]: follow }, 'mine'), undefined, NOW)[0]).toMatchObject({ ball: 'reply', why: 'question' });
    // Son propre message après la question : plus rien à répondre.
    const done = thread(msg('100', T0, '<p>Sujet</p>', { replies: [msg('101', T0 + MIN, '<p><at id="0">Alex</at> tu valides ?</p>', { mentions: [{ mentioned: { user: { id: ME } } }] }), mine('102', T0 + 2 * MIN, '<p>Oui</p>')] }));
    expect(channelRows(state({ [key('100')]: done }), undefined, NOW)[0]).toMatchObject({ ball: null, unseen: false });
  });
  test('une application n’est jamais à voir ; ce qui précède la première lecture du canal est réputé vu ; hors fenêtre : pas de ligne', () => {
    const bot = thread(msg('100', T0, '<p>Alerte</p>', { from: { application: { displayName: 'Robot' } } }));
    expect(channelRows(state({ [key('100')]: bot }), undefined, NOW)[0]).toMatchObject({ unseen: false, by: 'app' });
    const asked = thread(msg('100', T0, '<p><at id="0">Alex</at> tu valides ?</p>', { mentions: [{ mentioned: { user: { id: ME } } }] }));
    expect(channelRows(state({ [key('100')]: asked }, 'all', T0 + MIN), undefined, NOW)[0]).toMatchObject({ unseen: false, ball: null });
    expect(channelRows(state({ [key('100')]: plain() }), undefined, T0 + 15 * DAY)).toEqual([]);
  });
  test('ordre : à répondre, à voir, puis le reste par date', () => {
    const asked = thread(msg('300', T0 - MIN, '<p><at id="0">Alex</at> ?</p>', { mentions: [{ mentioned: { user: { id: ME } } }] }));
    const st = state({ [key('100')]: thread(mine('100', T0, '<p>le mien</p>')), [key('200')]: thread(msg('200', T0 - 5 * MIN, '<p>à voir</p>')), [key('300')]: asked });
    expect(channelRows(st, undefined, NOW).map((r) => r.label)).toEqual(['Alex ?', 'à voir', 'le mien']);
  });
});

describe('passe et fichiers', () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'sd-canaux-')); });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const cfg = (list: ChannelPick[] = [{ team: TEAM, channel: CHAN, level: 'all' }]) => ({ conversations: defaultConversations, channels: { ...defaultChannels, enabled: true, list } });
  const graph = (answers: Record<string, unknown>, calls: string[] = []) => async <T>(path: string): Promise<T> => {
    calls.push(path);
    for (const [k, v] of Object.entries(answers)) if (path.includes(k)) { if (v instanceof Error) throw v; return v as T; }
    throw new Error(`404 ${path}`);
  };
  const posts = (...roots: GraphMessage[]) => ({ value: roots });

  test('première lecture : conversations, noms du canal et de l’équipe ; rien n’est à voir (on part de maintenant)', async () => {
    const calls: string[] = [];
    const g = graph({ '/messages?': posts(msg('100', T0 - MIN, '<p>Bonjour à tous</p>'), msg('90', T0 - 20 * DAY, '<p>vieux</p>')), '/channels/': { displayName: 'Support' }, [`/teams/${TEAM}?`]: { displayName: 'Équipe' } }, calls);
    expect(await runChannels(dir, cfg(), ME, g, { dryRun: false, now: T0 })).toEqual({ read: 1, threads: 1, errors: [] });
    const st = readChannels(dir)!;
    expect(st.channels[channelKey(TEAM, CHAN)]).toMatchObject({ label: 'Support', teamLabel: 'Équipe', since: T0, readAt: T0, level: 'all' });
    expect(Object.keys(st.threads)).toEqual([key('100')]);
    expect(calls).toHaveLength(3);
    expect(channelRows(st, undefined, T0 + MIN)[0]).toMatchObject({ unseen: false, place: 'Équipe › Support' });
  });
  test('pas relu avant `everyMinutes` ; relu ensuite : la réponse arrivée entre-temps est à voir, les noms ne sont plus demandés', async () => {
    const first = graph({ '/messages?': posts(msg('100', T0 - MIN, '<p>Bonjour</p>')), '/channels/': { displayName: 'Support' }, [`/teams/${TEAM}?`]: { displayName: 'Équipe' } });
    await runChannels(dir, cfg(), ME, first, { dryRun: false, now: T0 });
    const calls: string[] = [];
    const next = graph({ '/messages?': posts(msg('100', T0 - MIN, '<p>Bonjour</p>', { replies: [msg('101', T0 + 3 * MIN, '<p>Une précision</p>')] })) }, calls);
    expect((await runChannels(dir, cfg(), ME, next, { dryRun: false, now: T0 + 2 * MIN })).read).toBe(0);
    expect(calls).toEqual([]);
    expect((await runChannels(dir, cfg(), ME, next, { dryRun: false, now: T0 + 5 * MIN })).read).toBe(1);
    expect(calls).toEqual([channelMessagesPath(TEAM, CHAN)]);
    const [r] = channelRows(readChannels(dir), undefined, T0 + 6 * MIN);
    expect(r).toMatchObject({ unseen: true, lastFrom: 'Camille MARTIN' });
    expect(r!.news.map((m) => m.id)).toEqual(['101']);
  });
  test('un canal illisible garde ce qu’on savait de lui et n’empêche pas les autres ; un canal retiré du réglage sort de l’état', async () => {
    const both = cfg([{ team: TEAM, channel: CHAN, level: 'all' }, { team: TEAM, channel: CHAN2, level: 'mine' }]);
    const ok = graph({ '0123456789abcdef%40thread.v2/messages?': posts(msg('100', T0 - MIN, '<p>un</p>')), 'fedcba9876543210%40thread.v2/messages?': posts(msg('200', T0 - MIN, '<p>deux</p>')), '/channels/': { displayName: 'Canal' }, [`/teams/${TEAM}?`]: { displayName: 'Équipe' } });
    await runChannels(dir, both, ME, ok, { dryRun: false, now: T0 });
    const broken = graph({ '0123456789abcdef%40thread.v2/messages?': new Error('403 Forbidden'), 'fedcba9876543210%40thread.v2/messages?': posts(msg('200', T0 - MIN, '<p>deux</p>'), msg('201', T0 + MIN, '<p>trois</p>')) });
    const r = await runChannels(dir, both, ME, broken, { dryRun: false, now: T0 + 10 * MIN });
    expect(r).toMatchObject({ read: 1, threads: 3 });
    expect(r.errors).toEqual(['canal Équipe › Canal : 403 Forbidden']);
    expect(readChannels(dir)!.channels[channelKey(TEAM, CHAN)]).toMatchObject({ error: '403 Forbidden', readAt: T0 + 10 * MIN });
    expect(conversationsView(dir, T0 + 11 * MIN)).toBeNull();   // la vue reste celle des conversations : sans elle, rien
    await runChannels(dir, cfg([{ team: TEAM, channel: CHAN2, level: 'mine' }]), ME, ok, { dryRun: false, now: T0 + 20 * MIN });
    expect(Object.keys(readChannels(dir)!.threads).sort()).toEqual([key('200', CHAN2), key('201', CHAN2)]);
    expect(Object.keys(readChannels(dir)!.channels)).toEqual([channelKey(TEAM, CHAN2)]);
  });
  test('la passe dit à la vue si « Répondre » est offert', async () => {
    const g = graph({ '/messages?': posts(msg('100', T0 - MIN, '<p>Bonjour</p>')), '/channels/': { displayName: 'Support' }, [`/teams/${TEAM}?`]: { displayName: 'Équipe' } });
    await runChannels(dir, cfg(), ME, g, { dryRun: false, now: T0 });
    expect(readChannels(dir)!.reply).toBeUndefined();
    const on = cfg(); on.channels.reply = true;
    await runChannels(dir, on, ME, g, { dryRun: false, now: T0 + 10 * MIN });
    expect(readChannels(dir)!.reply).toBe(true);
  });
  test('sans écriture en `dryRun`', async () => {
    await runChannels(dir, cfg(), ME, graph({ '/messages?': posts(msg('100', T0, '<p>x</p>')) }), { dryRun: true, now: T0 });
    expect(readChannels(dir)).toBeUndefined();
  });

  describe('vue, fil et pointage', () => {
    const conv: ConvState = { v: 1, since: T0 - DAY, at: T0, chats: { c1: { label: 'Camille MARTIN', type: 'oneOnOne', webUrl: null, lastId: '1', lastAt: T0 - MIN, lastFrom: 'Camille MARTIN', who: 'other', excerpt: 'Salut', ack: false, mention: false } } };
    const seenFile = () => JSON.parse(readFileSync(join(dir, '_conv-seen.json'), 'utf8')).chats as Record<string, number>;
    beforeEach(() => {
      writeFileSync(join(dir, '_conversations.json'), JSON.stringify(conv));
      const st = state({ [key('100')]: thread(msg('100', T0, '<p>un</p>')), [key('200')]: thread(msg('200', T0 + MIN, '<p>deux</p>')), [key('300', CHAN2)]: thread(msg('300', T0 + 2 * MIN, '<p>trois</p>'), CHAN2) });
      st.channels[channelKey(TEAM, CHAN2)] = { team: TEAM, channel: CHAN2, level: 'all', label: 'Projet', teamLabel: 'Équipe', since: T0 - DAY, readAt: T0, error: 'refusé' };
      writeFileSync(join(dir, '_channels.json'), JSON.stringify(st));
    });
    test('la vue ajoute les conversations de canal aux chats et dit l’état de chaque canal ; le résumé les compte', () => {
      const v = conversationsView(dir, NOW)!;
      expect(v.rows.map((r) => r.type)).toEqual(['oneOnOne', 'channel', 'channel', 'channel']);
      expect(v.channels).toEqual([
        { key: channelKey(TEAM, CHAN), place: 'Équipe › Support', level: 'all', readAt: T0, error: null, threads: 2 },
        { key: channelKey(TEAM, CHAN2), place: 'Équipe › Projet', level: 'all', readAt: T0, error: 'refusé', threads: 1 },
      ]);
      writeSummary(dir, NOW);
      expect(JSON.parse(readFileSync(join(dir, '_summary.json'), 'utf8')).conversations).toMatchObject({ reply: 1, unseen: 3, total: 4 });
    });
    test('le fil d’une conversation de canal : le post et ses réponses', () => {
      expect(conversationThread(dir, key('100'))).toEqual({ fresh: true, messages: [{ id: '100', at: T0, from: 'Camille MARTIN', by: 'other', text: 'un' }] });
      expect(conversationThread(dir, key('999'))).toBeNull();
    });
    test('« Vu » : une conversation, tout un canal, tous les canaux, tout ; « remettre à voir » pour une seule', () => {
      expect(channelSeenTargets(readChannels(dir), channelKey(TEAM, CHAN))).toEqual([key('100'), key('200')]);
      expect(markConversationSeen(dir, key('100'), 'seen', T0 + 10 * MIN, NOW)).toBeNull();
      expect(seenFile()).toEqual({ [key('100')]: T0 });
      expect(markConversationSeen(dir, channelKey(TEAM, CHAN), 'seen', NOW, NOW)).toBeNull();
      expect(seenFile()).toEqual({ [key('100')]: T0, [key('200')]: T0 + MIN });
      expect(markConversationSeen(dir, 'canal:*', 'seen', NOW, NOW)).toBeNull();
      expect(Object.keys(seenFile()).sort()).toEqual([key('100'), key('200'), key('300', CHAN2)].sort());
      expect(conversationsView(dir, NOW)!.rows.filter((r) => r.type === 'channel').every((r) => !r.unseen)).toBe(true);
      expect(markConversationSeen(dir, key('200'), 'unseen', NOW, NOW)).toBeNull();
      expect(conversationsView(dir, NOW)!.rows.find((r) => r.chatId === key('200'))).toMatchObject({ unseen: true });
      expect(markConversationSeen(dir, '*', 'seen', NOW, NOW)).toBeNull();
      expect(Object.keys(seenFile())).toHaveLength(4);
      expect(markConversationSeen(dir, key('999'), 'seen', NOW, NOW)).not.toBeNull();
      expect(markConversationSeen(dir, channelKey(TEAM, CHAN), 'unseen', NOW, NOW)).not.toBeNull();
    });

    describe('répondre depuis la page', () => {
      const on = { conversations: { ...defaultConversations, enabled: true }, channels: { ...defaultChannels, enabled: true, reply: true } };
      const poster = (answer: { id?: string; createdDateTime?: string } | Error = { id: '500', createdDateTime: iso(NOW) }) => {
        const calls: { path: string; body: unknown }[] = [];
        return { calls, post: async (path: string, body: unknown) => { calls.push({ path, body }); if (answer instanceof Error) throw answer; return answer; } };
      };
      test('éteint : rien ne part — ni sans le réglage, ni sans les canaux, ni sans la vue par conversation', async () => {
        const p = poster();
        expect(await sendChannelReply(dir, { ...on, channels: { ...on.channels, reply: false } }, key('100'), 'bonjour', NOW, p.post)).toMatch(/éteinte/);
        expect(await sendChannelReply(dir, { ...on, channels: { ...on.channels, enabled: false } }, key('100'), 'bonjour', NOW, p.post)).toMatch(/éteinte/);
        expect(await sendChannelReply(dir, { ...on, conversations: defaultConversations }, key('100'), 'bonjour', NOW, p.post)).toMatch(/éteinte/);
        expect(p.calls).toEqual([]);
        expect(conversationsView(dir, NOW)!.channelReply).toBeUndefined();
      });
      test('seule une conversation lue reçoit une réponse : ni un canal entier (ce serait un nouveau post), ni une clé inconnue, ni un chat ; ni vide ni trop long', async () => {
        const p = poster();
        for (const k of [channelKey(TEAM, CHAN), key('999'), 'c1', 'canal:*', '']) expect(await sendChannelReply(dir, on, k, 'bonjour', NOW, p.post)).toMatch(/introuvable/);
        expect(await sendChannelReply(dir, on, key('100'), '  \n ', NOW, p.post)).toBe('message vide');
        expect(await sendChannelReply(dir, on, key('100'), 'x'.repeat(8001), NOW, p.post)).toMatch(/trop long/);
        expect(p.calls).toEqual([]);
      });
      test('la réponse part sous le post, en texte ; la vue est à jour tout de suite : dernier mot à l’utilisateur, conversation pointée', async () => {
        const st0 = readChannels(dir)!; st0.reply = true; writeFileSync(join(dir, '_channels.json'), JSON.stringify(st0));
        expect(conversationsView(dir, NOW)!.channelReply).toBe(true);
        expect(conversationsView(dir, NOW)!.rows.find((r) => r.chatId === key('100'))).toMatchObject({ unseen: true, by: 'other' });
        const p = poster();
        expect(await sendChannelReply(dir, on, key('100'), ' Oui, <b>vu</b>\nmerci ', NOW, p.post)).toBeNull();
        expect(p.calls).toEqual([{ path: channelRepliesPath(TEAM, CHAN, '100'), body: { body: { contentType: 'html', content: 'Oui, &lt;b&gt;vu&lt;/b&gt;<br>merci' } } }]);
        const t = readChannels(dir)!.threads[key('100')]!;
        expect(t).toMatchObject({ lastId: '500', lastAt: NOW, who: 'me', lastFrom: 'Alex Durand', excerpt: 'Oui, <b>vu</b>\nmerci' });
        expect(t.recent.map((m) => [m.id, m.who])).toEqual([['100', 'other'], ['500', 'me']]);
        expect(conversationsView(dir, NOW + MIN)!.rows.find((r) => r.chatId === key('100'))).toMatchObject({ unseen: false, ball: null, by: 'me' });
        expect(seenFile()[key('100')]).toBe(NOW);
        expect(conversationThread(dir, key('100'))!.messages.at(-1)).toMatchObject({ id: '500', by: 'me', text: 'Oui, <b>vu</b>\nmerci' });
        // Les autres conversations ne bougent pas.
        expect(readChannels(dir)!.threads[key('200')]).toMatchObject({ lastId: '200', who: 'other' });
      });
      test('Teams refuse : l’erreur est rendue et rien ne change ; longue conversation : le post d’origine reste en tête', async () => {
        const before = readFileSync(join(dir, '_channels.json'), 'utf8');
        expect(await sendChannelReply(dir, on, key('100'), 'bonjour', NOW, poster(new Error('403 Forbidden')).post)).toBe('envoi refusé : 403 Forbidden');
        expect(readFileSync(join(dir, '_channels.json'), 'utf8')).toBe(before);
        expect(conversationsView(dir, NOW)!.rows.find((r) => r.chatId === key('100'))).toMatchObject({ unseen: true });
        const st = readChannels(dir)!;
        st.threads[key('100')] = thread(msg('100', T0, '<p>Sujet</p>', { replies: Array.from({ length: 25 }, (_, i) => msg(String(200 + i), T0 + (i + 1) * MIN, `<p>réponse ${i}</p>`)) }));
        writeFileSync(join(dir, '_channels.json'), JSON.stringify(st));
        expect(await sendChannelReply(dir, on, key('100'), 'bonjour', NOW, poster().post)).toBeNull();
        const r = readChannels(dir)!.threads[key('100')]!.recent;
        expect(r).toHaveLength(20);
        expect([r[0]!.id, r[1]!.id, r.at(-1)!.id]).toEqual(['100', '207', '500']);
      });
      test('conversation confiée : la réponse de l’utilisateur n’est pas remise à sa session', async () => {
        const SID = '11111111-1111-4111-8111-111111111111';
        linkConversation(dir, key('100'), SID, NOW, { fromNow: true });
        expect(await sendChannelReply(dir, on, key('100'), 'je réponds moi-même', NOW + MIN, poster({ id: '500', createdDateTime: iso(NOW + MIN) }).post)).toBeNull();
        const sent: string[] = [];
        const r = await runLinks(dir, { inbound: defaultInbound }, [], { sessions: async () => [{ sessionId: SID, pid: 42, status: 'idle' }], send: async (_p, text) => { sent.push(text); return null; }, open: async () => null, reopen: async () => null }, { dryRun: false, now: NOW + 10 * MIN });
        expect(r).toMatchObject({ delivered: 0 });
        expect(sent).toEqual([]);
      });
    });

    describe('conversation confiée à une session', () => {
      const SID = '11111111-1111-4111-8111-111111111111', SID2 = '22222222-2222-4222-8222-222222222222';
      const links = () => JSON.parse(readFileSync(join(dir, '_links.json'), 'utf8')) as LinkState;
      const lcfg = { inbound: { ...defaultInbound, cwd: 'C:\\travail' } };
      interface World { deps: LinkDeps; sent: string[]; opened: { prompt: string; where: { cwd: string; model: string } }[]; people: number }
      function world(status = 'idle'): World {
        const w: World = { sent: [], opened: [], people: 0, deps: undefined as unknown as LinkDeps };
        w.deps = {
          sessions: async () => [{ sessionId: SID, pid: 42, status }],
          send: async (_pid, text) => { w.sent.push(text); return null; },
          open: async (_sid, prompt, where) => { w.opened.push({ prompt, where }); return null; },
          reopen: async () => null,
          people: async () => { w.people++; return []; },
        };
        return w;
      }
      const pass = (w: World, now: number) => runLinks(dir, lcfg, [], w.deps, { dryRun: false, now });
      const rewrite = (change: (st: ChannelState) => void) => { const st = readChannels(dir)!; change(st); writeFileSync(join(dir, '_channels.json'), JSON.stringify(st)); };
      const rowOf = (k: string, now = NOW) => conversationsView(dir, now)!.rows.find((r) => r.chatId === k)!;

      test('seule une conversation lue se confie : ni un canal entier, ni une clé inconnue ou mal formée', () => {
        expect(linkConversation(dir, channelKey(TEAM, CHAN), SID, NOW)).toMatch(/introuvable/);
        expect(linkConversation(dir, key('999'), SID, NOW)).toMatch(/introuvable/);
        expect(linkConversation(dir, 'canal:pas-une-cle', SID, NOW, { unlisted: true })).toMatch(/introuvable/);
        expect(linkConversation(dir, key('100'), SID, NOW)).toBeNull();
        expect(links().chats[key('100')]).toMatchObject({ sessionId: SID, upTo: 0, n: 0 });
      });
      test('confiée : le post et ses réponses sont remis, le texte nomme le canal et dit qu’une réponse y est publique ; puis chaque réponse ; détachée : plus rien', async () => {
        expect(rowOf(key('100'))).toMatchObject({ ball: null, sessions: [] });
        linkConversation(dir, key('100'), SID, NOW);
        expect(rowOf(key('100'))).toMatchObject({ ball: 'session', sessions: [{ sessionId: SID, role: 'linked' }], link: { sessionId: SID, pending: true, lastError: null } });
        const w = world();
        // Un canal n'a pas d'état « lu » chez Teams : rien à marquer lu, et personne à mentionner.
        expect(await pass(w, NOW)).toMatchObject({ delivered: 1, deferred: 0, read: [], errors: [] });
        expect(w.people).toBe(0);
        expect(w.sent).toHaveLength(1);
        expect(w.sent[0]).toContain('te confie une conversation d\'un canal Teams — « Équipe › Support — un »');
        expect(w.sent[0]).toContain(`équipe ${TEAM}, canal ${CHAN}, post 100`);
        expect(w.sent[0]).toContain('« un »');
        expect(w.sent[0]).toContain('PUBLIQUE');
        expect(w.sent[0]).toContain('n\'envoie rien sans son go');
        expect(w.sent[0]).toContain('SOUS ce post, jamais par un nouveau post');
        expect(w.sent[0]).not.toContain('\n');
        expect(links().chats[key('100')]).toMatchObject({ upTo: T0, n: 1, lastError: null });
        expect(rowOf(key('100'))).toMatchObject({ ball: 'session', link: { pending: false } });
        expect(await pass(w, NOW + MIN)).toMatchObject({ delivered: 0 });
        // Une réponse arrive sous le post : remise une fois calmée, comme une suite — sans le post déjà remis.
        rewrite((st) => { st.threads[key('100')] = thread(msg('100', T0, '<p>un</p>', { replies: [msg('101', NOW + 2 * MIN, '<p>et pour la suite ?</p>')] })); });
        expect(await pass(w, NOW + 2 * MIN + 30_000)).toMatchObject({ delivered: 0 });
        expect(await pass(w, NOW + 4 * MIN)).toMatchObject({ delivered: 1, read: [] });
        expect(w.sent[1]).toMatch(/^🔗 Suite de la conversation de canal « Équipe › Support — un »/);
        expect(w.sent[1]).toContain('« et pour la suite ? »');
        expect(w.sent[1]).not.toContain('« un »');
        expect(w.sent[1]).toContain('PUBLIQUE');
        expect(w.sent[1]).not.toContain('mandat');
        // La réponse de l'utilisateur seule ne se remet pas ; détachée, la conversation ne se remet plus.
        rewrite((st) => { st.threads[key('100')] = thread(msg('100', T0, '<p>un</p>', { replies: [msg('101', NOW + 2 * MIN, '<p>et pour la suite ?</p>'), mine('102', NOW + 5 * MIN, '<p>je regarde</p>')] })); });
        expect(await pass(w, NOW + 10 * MIN)).toMatchObject({ delivered: 0 });
        expect(unlinkConversation(dir, key('100'), NOW + 10 * MIN)).toBeNull();
        rewrite((st) => { st.threads[key('100')] = thread(msg('100', T0, '<p>un</p>', { replies: [msg('103', NOW + 11 * MIN, '<p>encore</p>')] })); });
        expect(await pass(w, NOW + 20 * MIN)).toMatchObject({ delivered: 0 });
        expect(w.sent).toHaveLength(2);
        expect(rowOf(key('100'), NOW + 20 * MIN)).toMatchObject({ sessions: [] });
      });
      test('session occupée : reportée, l’erreur est sur la ligne ; à une nouvelle session : ouverte avec le post, même écrit par une application', async () => {
        linkConversation(dir, key('100'), SID, NOW);
        expect(await pass(world('busy'), NOW)).toMatchObject({ delivered: 0, deferred: 1 });
        expect(rowOf(key('100'))).toMatchObject({ link: { lastError: 'session busy', pending: true } });
        const replies = Array.from({ length: 15 }, (_, i) => msg(String(401 + i), T0 + (i + 1) * MIN, `<p>réponse ${i + 1}</p>`));
        rewrite((st) => { st.threads[key('400')] = thread(msg('400', T0, '<p>Alerte : file en retard</p>', { subject: 'Alerte', from: { application: { displayName: 'Robot' } }, replies })); });
        expect(channelFirstBurst(readChannels(dir)!.threads[key('400')]!.recent).map((m) => m.id)).toEqual(['400', ...replies.slice(-11).map((m) => m.id)]);
        expect(linkConversation(dir, key('400'), SID2, NOW, { fresh: true, note: 'dis-moi si c’est grave', cwd: 'C:\\travail\\projet' })).toBeNull();
        const w = world();
        expect(await pass(w, NOW)).toMatchObject({ delivered: 2 });
        expect(w.opened).toHaveLength(1);
        expect(w.opened[0]!.where).toEqual({ cwd: 'C:\\travail\\projet', model: '' });
        const p = w.opened[0]!.prompt;
        expect(p).toMatch(/^🔗 Conversation d'un canal Teams confiée par Alex Durand — « Équipe › Support — Alerte »/);
        expect(p).toContain('Robot : « Alerte : file en retard »');
        expect(p).toContain('« réponse 15 »');
        expect(p).not.toContain('« réponse 4 »');
        expect(p).toContain('Consigne de Alex Durand (elle, c\'est une consigne) : « dis-moi si c’est grave »');
        expect(p).toContain('Une réponse dans un canal est PUBLIQUE');
        expect(p).toContain('post 400');
        expect(links().chats[key('400')]).toMatchObject({ n: 1, upTo: T0 + 15 * MIN });
        expect(links().chats[key('400')]!.fresh).toBeUndefined();
      });
      test('messages choisis (« → session ») : ils sont marqués, et la remise unique fait tomber le lien', async () => {
        rewrite((st) => { st.threads[key('100')] = thread(msg('100', T0, '<p>un</p>', { replies: [msg('1700000000101', T0 + MIN, '<p>le point à traiter</p>'), msg('1700000000102', T0 + 2 * MIN, '<p>autre chose</p>')] })); });
        expect(linkConversation(dir, key('100'), SID, NOW, { anchors: ['1700000000101'], once: true })).toBeNull();
        const w = world();
        expect(await pass(w, NOW)).toMatchObject({ delivered: 1 });
        expect(w.sent[0]).toContain('➤ [');
        expect(w.sent[0]).toContain('« le point à traiter »');
        expect(w.sent[0]).toContain('La suite de cette conversation ne te sera pas remise.');
        expect(links().chats[key('100')]).toBeUndefined();
      });
      test('niveau « mine » : une conversation confiée concerne l’utilisateur — ce qu’un collègue y écrit est à voir', () => {
        rewrite((st) => { st.channels[channelKey(TEAM, CHAN)]!.level = 'mine'; });
        expect(rowOf(key('100'))).toMatchObject({ unseen: false, ball: null });
        linkConversation(dir, key('100'), SID, NOW);
        expect(rowOf(key('100'))).toMatchObject({ unseen: true, ball: 'session' });
        expect(rowOf(key('200'))).toMatchObject({ unseen: false, ball: null });
      });
      test('la clé de canal tient partout où un chat passe : passation à une autre session, fils d’une session', () => {
        linkConversation(dir, key('100'), SID, NOW);
        linkConversation(dir, key('200'), SID, NOW);
        expect(sessionChats(dir, SID)).toEqual([{ chatId: key('100'), label: 'Équipe › Support — un', what: ['link'] }, { chatId: key('200'), label: 'Équipe › Support — deux', what: ['link'] }]);
        // Sujet détaché : seule cette conversation suit la session neuve.
        expect(moveSession(dir, SID, SID2, NOW, [key('200')])).toMatchObject({ links: 1 });
        expect(links().chats[key('100')]!.sessionId).toBe(SID);
        expect(links().chats[key('200')]!.sessionId).toBe(SID2);
        expect(moveSession(dir, SID, SID2, NOW)).toMatchObject({ links: 1 });
        expect(sessionChats(dir, SID2).map((c) => c.chatId).sort()).toEqual([key('100'), key('200')]);
      });
      test('session d’un autre poste : le veilleur lui rend la conversation avec les chats, et ce poste la remet par le même chemin', async () => {
        expect(channelChats(readChannels(dir))[key('300', CHAN2)]).toMatchObject({ label: 'Équipe › Projet — trois', lastId: '300', recentFor: '300', lastAt: T0 + 2 * MIN });
        expect(channelChats(undefined)).toEqual({});
        // Chez le veilleur : le lien porte le poste de la session ; la lecture qu'il rend l'accompagne de la conversation.
        writeFileSync(join(dir, '_links.json'), JSON.stringify({ v: 1, chats: { [key('100')]: { sessionId: SID, at: NOW, upTo: 0, n: 0, machine: 'portable' } } } satisfies LinkState));
        writeFileSync(join(dir, '_me.json'), JSON.stringify({ id: ME }));
        writeFileSync(join(dir, '_token.dpapi'), 'x');
        const a = await serveGraph(dir, { hub: null, mail: false }, { items: [] }, NOW, async () => ({}));
        expect(a).toMatchObject({ links: { [key('100')]: { machine: 'portable' } }, chats: { [key('100')]: { label: 'Équipe › Support — un' } } });
        // Sur le poste de la session : remis à partir de ce que le veilleur a rendu, sans lire aucun canal ici.
        const far = mkdtempSync(join(tmpdir(), 'sd-canaux-loin-'));
        try {
          writeFileSync(join(far, '_links.json'), JSON.stringify({ v: 1, chats: (a as { links: LinkState['chats'] }).links }));
          const w = world();
          const r = await runLinks(far, lcfg, [], w.deps, { dryRun: false, now: NOW, far: { machine: 'portable', chats: (a as { chats: ReturnType<typeof channelChats> }).chats } });
          expect(r).toMatchObject({ delivered: 1, read: [] });
          expect(w.sent[0]).toContain('te confie une conversation d\'un canal Teams — « Équipe › Support — un »');
        } finally { rmSync(far, { recursive: true, force: true }); }
      });
    });
  });
});
