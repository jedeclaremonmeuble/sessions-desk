// Réponse selon le niveau de preuve : la session remet sa réponse au veilleur avec ce qu'elle a vérifié ; il l'envoie,
// la met en file (l'utilisateur peut la retenir) ou la laisse en brouillon. Dossiers temporaires, aucun appel réseau.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { defaultOutbound, delayedTo, loadWaits, outboundDue, outSend, parisAt, type OutChat, type OutboundConfig } from '../src/teams-watcher.ts';
import { defaultInbound, flushReplies, holdReply, loadReplies, replyFoot, replyRoute, replySend, replyThreshold, setOwner, type GraphSend, type InboundConfig, type Summary } from '../src/teams-watcher.ts';

setOwner('Alex');
const NOW = 1795080000000, CHAT = '19:a_b@unq.gbl.spaces', LISTED = 'camille.martin@example.com';
let root = '', dir = '', posted: { path: string; body: unknown }[] = [];
const post: GraphSend = async (path, body) => { posted.push({ path, body }); return { id: '1', createdDateTime: new Date(NOW).toISOString() }; };
const broken: GraphSend = async () => { throw new Error('403'); };
const ic = (o: Partial<InboundConfig> = {}): InboundConfig => ({ ...defaultInbound, replyTo: [LISTED], ...o });
const inbound = (email: string | null, sessionId = 'sess-1') => writeFileSync(join(dir, '_inbound.json'), JSON.stringify({ v: 1, since: NOW, opened: [], chats: { [CHAT]: { handledAt: NOW, label: 'Camille MARTIN', email, internal: true, sessionId, openedAt: NOW } } }));
const ask = (level: string, o: Partial<{ chatId: string; sessionId: string; evidence: string; text: string }> = {}) => ({ chatId: CHAT, sessionId: 'sess-1', level, evidence: 'lu le fichier des exports, requête sur le dossier', text: 'L’export ignore les brouillons.', ...o });
const summary = (): Summary => JSON.parse(readFileSync(join(dir, '_summary.json'), 'utf8')) as Summary;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'sd-reponse-')); dir = join(root, 'teams-waits'); mkdirSync(dir, { recursive: true }); posted = []; inbound(LISTED); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

describe('le seuil du collègue et la route de la réponse (pur)', () => {
  test('inscrit : dès « lu » ; autre collègue : le réglage du poste ; exclu ou inconnu : jamais', () => {
    expect(replyThreshold('Camille.Martin@example.com ', ic())).toBe('lu');
    expect(replyThreshold('dominique.petit@example.com', ic())).toBe('jamais');
    expect(replyThreshold('dominique.petit@example.com', ic({ replyMin: 'constate' }))).toBe('constate');
    expect(replyThreshold('dominique.petit@example.com', ic({ replyMin: 'lu' }))).toBe('lu');
    expect(replyThreshold(LISTED, ic({ replyExcept: [LISTED], replyMin: 'lu' }))).toBe('jamais');
    expect(replyThreshold(null, ic({ replyMin: 'lu' }))).toBe('jamais');
    expect(defaultInbound.replyMin).toBe('jamais'); expect(defaultInbound.replyDelayMs).toBe(600_000);
  });
  test('constaté part tout de suite, lu part après un délai là où il est admis, déduit ne part jamais', () => {
    expect([replyRoute('constate', 'lu'), replyRoute('lu', 'lu'), replyRoute('deduit', 'lu')]).toEqual(['now', 'delay', 'draft']);
    expect([replyRoute('constate', 'constate'), replyRoute('lu', 'constate'), replyRoute('deduit', 'constate')]).toEqual(['now', 'draft', 'draft']);
    expect([replyRoute('constate', 'jamais'), replyRoute('lu', 'jamais')]).toEqual(['draft', 'draft']);
    expect(replyFoot('constate')).toContain('Vérifié'); expect(replyFoot('lu')).toContain('sans vérification');
  });
});

describe('reply send : la session remet, le veilleur décide', () => {
  test('constaté : parti tout de suite, avec la ligne de niveau, et gardé dans le résumé de la session', async () => {
    const [code, out] = await replySend(dir, { inbound: ic(), hub: null }, ask('constate'), NOW, 'r1', post);
    expect(code).toBe(0); expect(out).toContain('PARTI'); expect(out).toContain('« Envoyé à Camille MARTIN »');
    expect(posted).toHaveLength(1); expect(posted[0]!.path).toBe(`/chats/${encodeURIComponent(CHAT)}/messages`);
    expect(JSON.stringify(posted[0]!.body)).toContain('Vérifié sur ton cas.');
    expect(summary().replies!['sess-1']).toEqual([expect.objectContaining({ id: 'r1', state: 'sent', level: 'constate', to: 'Camille MARTIN', doneAt: NOW })]);
  });
  test('lu : mis en file, rien ne part avant le délai ; à l’échéance la passe l’envoie', async () => {
    const [code, out] = await replySend(dir, { inbound: ic(), hub: null }, ask('lu'), NOW, 'r1', post);
    expect(code).toBe(0); expect(out).toContain('MIS EN FILE'); expect(out).toContain('Ne l\'envoie pas toi-même');
    expect(posted).toHaveLength(0);
    expect(loadReplies(dir, NOW)[0]).toMatchObject({ state: 'pending', dueAt: NOW + 600_000 });
    expect(await flushReplies(dir, NOW + 599_999, post)).toBe(0);
    expect(await flushReplies(dir, NOW + 600_000, post)).toBe(1);
    expect(JSON.stringify(posted[0]!.body)).toContain('sans vérification sur ton cas');
    expect(loadReplies(dir, NOW + 600_001)[0]).toMatchObject({ state: 'sent', doneAt: NOW + 600_000 });
    expect(await flushReplies(dir, NOW + 700_000, post)).toBe(0);
  });
  test('retenue depuis la page : elle ne part plus ; « envoyer maintenant » la rend due', async () => {
    await replySend(dir, { inbound: ic(), hub: null }, ask('lu'), NOW, 'r1', post);
    expect(holdReply(dir, 'r1', 'hold', NOW + 5)).toBeNull();
    expect(await flushReplies(dir, NOW + 900_000, post)).toBe(0); expect(posted).toHaveLength(0);
    expect(summary().replies!['sess-1']![0]).toMatchObject({ state: 'held' });
    expect(holdReply(dir, 'r1', 'now', NOW + 6)).toContain('n\'attend plus');
    expect(holdReply(dir, 'inconnue', 'hold', NOW)).toContain('n\'attend plus');
    await replySend(dir, { inbound: ic(), hub: null }, ask('lu'), NOW + 10, 'r2', post);
    expect(holdReply(dir, 'r2', 'now', NOW + 20)).toBeNull();
    expect(await flushReplies(dir, NOW + 21, post)).toBe(1);
  });
  test('une nouvelle version remplace celle qui attendait dans le même chat', async () => {
    await replySend(dir, { inbound: ic(), hub: null }, ask('lu', { text: 'première' }), NOW, 'r1', post);
    await replySend(dir, { inbound: ic(), hub: null }, ask('lu', { text: 'seconde' }), NOW + 10, 'r2', post);
    expect(loadReplies(dir, NOW + 11).map((r) => r.text)).toEqual(['seconde']);
  });
  test('reste un brouillon : déduit, collègue non inscrit, exclu, niveau sous son seuil, poste qui lit par un autre', async () => {
    const draft = async (cfg: Parameters<typeof replySend>[1], level: string) => { const [c, o] = await replySend(dir, cfg, ask(level), NOW, 'r1', post); expect(c).toBe(0); expect(o).toContain('RESTE UN BROUILLON'); return o; };
    expect(await draft({ inbound: ic(), hub: null }, 'deduit')).toContain('déduite');
    expect(await draft({ inbound: ic({ replyTo: [] }), hub: null }, 'constate')).toContain('ne reçoit pas de réponse sans relecture');
    expect(await draft({ inbound: ic({ replyExcept: [LISTED] }), hub: null }, 'constate')).toContain('sans relecture');
    expect(await draft({ inbound: ic({ replyTo: [], replyMin: 'constate' }), hub: null }, 'lu')).toContain('seul le niveau « constate »');
    expect(await draft({ inbound: ic(), hub: 'bureau' }, 'constate')).toContain('ne poste pas lui-même');
    expect(posted).toHaveLength(0); expect(loadReplies(dir, NOW)).toEqual([]);
  });
  test('tout collègue interne au niveau « constaté » quand le poste le règle ainsi', async () => {
    inbound('dominique.petit@example.com');
    expect((await replySend(dir, { inbound: ic({ replyMin: 'constate' }), hub: null }, ask('constate'), NOW, 'r1', post))[1]).toContain('PARTI');
  });
  test('refusé : un autre chat, une autre session, un niveau inconnu, pas de preuve, pas de texte', async () => {
    const run = (o: Parameters<typeof ask>[1], level = 'constate') => replySend(dir, { inbound: ic(), hub: null }, ask(level, o), NOW, 'r1', post);
    expect(await run({ chatId: '19:autre@unq.gbl.spaces' })).toEqual([1, expect.stringContaining('n\'est pas celui de la demande')]);
    expect(await run({ sessionId: 'sess-2' })).toEqual([1, expect.stringContaining('n\'est pas celui de la demande')]);
    expect((await run({}, 'certain'))[1]).toContain('--level');
    expect((await run({ evidence: 'sûr' }))[1]).toContain('--evidence');
    expect((await run({ text: '  ' }))[1]).toContain('--file');
    expect((await run({ sessionId: 'pas une session !' }))[1]).toContain('--session');
    expect(posted).toHaveLength(0);
  });
  test('le week-end, une réponse ne part pas : même « constate » attend le lundi 9 h, en file, et la commande le dit', async () => {
    const sat = parisAt({ y: 2026, m: 12, d: 12 }, 11), mon9 = parisAt({ y: 2026, m: 12, d: 14 }, 9);
    const [code, out] = await replySend(dir, { inbound: ic(), hub: null }, ask('constate'), sat, 'r1', post);
    expect(code).toBe(0); expect(out).toContain('MIS EN FILE'); expect(out).toContain('elle attend le lundi');
    expect(posted).toEqual([]); expect(loadReplies(dir, sat)[0]).toMatchObject({ id: 'r1', state: 'pending', dueAt: mon9 });
    expect(await flushReplies(dir, mon9 - 1, post)).toBe(0);
    expect(await flushReplies(dir, mon9, post)).toBe(1);
    // « lu », vendredi 23 h 55 : le délai déborde sur samedi.
    const fri = parisAt({ y: 2026, m: 12, d: 11 }, 23) + 55 * 60_000;
    await replySend(dir, { inbound: ic(), hub: null }, ask('lu'), fri, 'r2', post);
    expect(loadReplies(dir, fri).find((x) => x.id === 'r2')).toMatchObject({ dueAt: mon9 });
    // Retenue éteinte : « constate » part tout de suite, comme avant.
    posted = [];
    expect((await replySend(dir, { inbound: ic(), hub: null, outbound: { holdWeekend: false } }, ask('constate'), sat, 'r3', post))[1]).toContain('PARTI');
    expect(posted).toHaveLength(1);
  });
  test('Teams refuse : rien n’est noté comme parti ; en file, le refus se voit', async () => {
    expect(await replySend(dir, { inbound: ic(), hub: null }, ask('constate'), NOW, 'r1', broken)).toEqual([1, expect.stringContaining('envoi refusé (403)')]);
    expect(loadReplies(dir, NOW)).toEqual([]);
    await replySend(dir, { inbound: ic(), hub: null }, ask('lu'), NOW, 'r2', post);
    expect(await flushReplies(dir, NOW + 600_000, broken)).toBe(0);
    expect(loadReplies(dir, NOW + 600_001)[0]).toMatchObject({ state: 'failed', error: '403' });
  });
});

describe('message sortant différé (« say send »)', () => {
  const ME = '11111111-1111-4111-8111-111111111111', CAM = '22222222-2222-4222-8222-222222222222', DOM = '33333333-3333-4333-8333-333333333333';
  const oc = (o: Partial<OutboundConfig> = {}) => ({ outbound: { ...defaultOutbound, delayTo: [LISTED], ...o }, inbound: { domains: ['example.com'] } });
  const one: OutChat = { chatType: 'oneOnOne', members: [{ userId: ME, displayName: 'Alex', email: 'alex@example.com' }, { userId: CAM, displayName: 'Camille MARTIN', email: LISTED }] };
  const group: OutChat = { chatType: 'group', members: [...one.members!, { userId: DOM, displayName: 'Dominique PETIT', email: 'dominique.petit@example.com' }] };
  const chat = (c: OutChat) => async () => c;
  const wrote = (sessionId = 'sess-1', chatId = CHAT) => writeFileSync(join(dir, `${sessionId}_1.json`), JSON.stringify({ v: 1, sessionId, chatId, messageId: '1795070000000', sentAt: NOW - 3_600_000, excerpt: 'Bonjour', cwd: null, status: 'open' }));
  const say = (o: Partial<{ chatId: string; sessionId: string; text: string }> = {}) => ({ chatId: CHAT, sessionId: 'sess-1', text: 'Camille, une question sur l’export : faut-il garder la colonne ?', cwd: null, ...o });

  test('qui reçoit après le délai : inscrit, ou « * » pour un domaine interne ; l’exclusion l’emporte (pur)', () => {
    expect(delayedTo(' Camille.Martin@example.com', { delayTo: [LISTED], except: [] }, [])).toBe(true);
    expect(delayedTo('dominique.petit@example.com', { delayTo: [LISTED], except: [] }, ['example.com'])).toBe(false);
    expect(delayedTo('dominique.petit@example.com', { delayTo: ['*'], except: [] }, ['example.com'])).toBe(true);
    expect(delayedTo('quelquun@example.com', { delayTo: ['*'], except: [] }, ['interne.example.com'])).toBe(false);
    expect(delayedTo(LISTED, { delayTo: ['*', LISTED], except: [LISTED] }, ['example.com'])).toBe(false);
    expect(delayedTo(null, { delayTo: ['*'], except: [] }, ['example.com'])).toBe(false);
    expect(defaultOutbound).toEqual({ delayTo: [], except: [], delayMs: 600_000, holdWeekend: true });
  });
  test('relance demandée par le veilleur : part après le délai à un collègue interne non inscrit ; jamais à un exclu, ni dehors, ni relances éteintes', async () => {
    const asked = (o = {}) => writeFileSync(join(dir, 'sess-1_1795070000000.json'), JSON.stringify({ v: 1, sessionId: 'sess-1', chatId: CHAT, messageId: '1795070000000', sentAt: NOW - 3_600_000, excerpt: 'Bonjour', cwd: null, status: 'open', remindAskedAt: NOW - 60_000, remindAsks: 1, ...o }));
    const run = async (cfg: object, id: string) => (await outSend(dir, cfg as Parameters<typeof outSend>[1], say(), NOW, id, ME, chat(one)))[1];
    asked();
    expect(await run(oc({ delayTo: [] }), 'm1')).toContain('éteint');
    expect(await run({ ...oc({ delayTo: [], except: [LISTED] }), reminders: true }, 'm2')).toContain('RESTE UN BROUILLON');
    expect(await run({ ...oc({ delayTo: [] }), reminders: true, inbound: { domains: ['ailleurs.example'] } }, 'm3')).toContain('RESTE UN BROUILLON');
    expect(await run({ ...oc({ delayTo: [] }), reminders: true }, 'm4')).toContain('MIS EN FILE');
    // Retenue par l'utilisateur : elle n'est pas redemandée à la session, c'est à lui de décider.
    expect(holdReply(dir, 'm4', 'hold', NOW + 1)).toBeNull();
    expect(JSON.parse(readFileSync(join(dir, 'sess-1_1795070000000.json'), 'utf8'))).toMatchObject({ status: 'open', remindAsks: 2 });
    asked({ remindAskedAt: undefined });
    expect(await run({ ...oc({ delayTo: [] }), reminders: true }, 'm5')).toContain('éteint');
  });
  test('éteint par défaut, premier message, chat de réunion, poste sans envoi : brouillon, rien en file', async () => {
    wrote();
    expect((await outSend(dir, { ...oc({ delayTo: [] }) }, say(), NOW, 'm1', ME, chat(one)))[1]).toContain('éteint');
    expect((await outSend(dir, { ...oc(), hub: 'autre-poste' }, say(), NOW, 'm1', ME, chat(one)))[1]).toContain('RESTE UN BROUILLON');
    expect((await outSend(dir, oc(), say({ chatId: '19:meeting_abc@thread.v2' }), NOW, 'm1', ME, chat(one)))[1]).toContain('réunion');
    expect((await outSend(dir, oc(), say({ sessionId: 'sess-2' }), NOW, 'm1', ME, chat(one)))[1]).toContain('premier message');
    expect((await outSend(dir, oc(), say(), NOW, 'm1', ME, async () => { throw new Error('403'); }))[1]).toContain('illisibles');
    expect((await outSend(dir, oc(), say({ text: ' ' }), NOW, 'm1', ME, chat(one)))[0]).toBe(1);
    expect(loadReplies(dir, NOW)).toEqual([]);
  });
  test('un membre du chat non inscrit : brouillon, en le nommant', async () => {
    wrote();
    const [code, out] = await outSend(dir, oc(), say(), NOW, 'm1', ME, chat(group));
    expect(code).toBe(0); expect(out).toContain('Dominique PETIT ne reçoit pas de message sans le go');
    expect(loadReplies(dir, NOW)).toEqual([]);
  });
  test('mis en file, retenu depuis la page : rien ne part', async () => {
    wrote();
    const [code, out] = await outSend(dir, oc(), say(), NOW, 'm1', ME, chat(one));
    expect(code).toBe(0); expect(out).toContain('MIS EN FILE'); expect(out).toContain('ne demande pas de go');
    expect(summary().replies!['sess-1']![0]).toMatchObject({ id: 'm1', kind: 'out', state: 'pending', dueAt: NOW + 600_000, to: 'Camille MARTIN' });
    expect(holdReply(dir, 'm1', 'hold', NOW + 1000)).toBeNull();
    expect(await flushReplies(dir, NOW + 700_000, post)).toBe(0); expect(posted).toEqual([]);
  });
  test('le délai écoulé : il part tel quel, et l’attente de la session s’enregistre comme après un envoi par l’outil', async () => {
    wrote();
    await outSend(dir, oc({ delayTo: ['*'] }), say(), NOW, 'm1', ME, chat(group));
    expect(await flushReplies(dir, NOW + 599_000, post)).toBe(0);
    const sent: GraphSend = async (path, body) => { posted.push({ path, body }); return { id: String(NOW + 600_000), createdDateTime: new Date(NOW + 600_000).toISOString() }; };
    expect(await flushReplies(dir, NOW + 600_000, sent)).toBe(1);
    const body = posted[0]!.body as { body: { content: string }; mentions?: unknown[] };
    expect(body.body.content).toContain('faut-il garder la colonne ?'); expect(body.body.content).not.toContain('Vérifié'); expect(body.body.content).not.toContain('D\'après le code');
    expect(body.mentions).toHaveLength(2);   // fil de groupe : les deux collègues sont notifiés
    expect(loadReplies(dir, NOW + 600_000)[0]).toMatchObject({ state: 'sent', kind: 'out' });
    expect(loadWaits(dir).find((w) => w.messageId === String(NOW + 600_000))).toMatchObject({ sessionId: 'sess-1', chatId: CHAT, status: 'open' });
  });
  test('le week-end, rien ne part : le départ passe au lundi à l’heure d’ouverture (pur)', () => {
    const fri = parisAt({ y: 2026, m: 12, d: 11 }, 23), sat = parisAt({ y: 2026, m: 12, d: 12 }, 10), sun = parisAt({ y: 2026, m: 12, d: 13 }, 23);
    const mon9 = parisAt({ y: 2026, m: 12, d: 14 }, 9);
    expect(outboundDue(fri, true)).toBe(fri);
    expect(outboundDue(sat, true)).toBe(mon9);
    expect(outboundDue(sun, true)).toBe(mon9);
    expect(outboundDue(sat, true, { dayStart: 10 })).toBe(parisAt({ y: 2026, m: 12, d: 14 }, 10));
    expect(outboundDue(sat, false)).toBe(sat);
    // Heure d'été : un samedi de juillet passe au lundi 9 h de Paris, pas de UTC.
    expect(outboundDue(parisAt({ y: 2026, m: 7, d: 4 }, 12), true)).toBe(Date.UTC(2026, 6, 6, 7));
    // Un jour férié de semaine ne retient rien.
    const xmas = parisAt({ y: 2026, m: 12, d: 25 }, 11);
    expect(outboundDue(xmas, true)).toBe(xmas);
  });
  test('mis en file un vendredi soir dont le délai déborde sur samedi : il attend le lundi, et la commande le dit', async () => {
    wrote();
    const fri = parisAt({ y: 2026, m: 12, d: 11 }, 23) + 55 * 60_000;
    const [code, out] = await outSend(dir, oc(), say(), fri, 'm1', ME, chat(one));
    expect(code).toBe(0); expect(out).toContain('MIS EN FILE'); expect(out).toContain('il attend le lundi');
    const mon9 = parisAt({ y: 2026, m: 12, d: 14 }, 9);
    expect(loadReplies(dir, fri)[0]).toMatchObject({ id: 'm1', dueAt: mon9 });
    expect(await flushReplies(dir, mon9 - 1, post)).toBe(0); expect(posted).toEqual([]);
    expect(await flushReplies(dir, mon9, post)).toBe(1);
    const [, off] = await outSend(dir, oc({ holdWeekend: false }), say({ text: 'autre' }), fri, 'm2', ME, chat(one));
    expect(off).not.toContain('lundi'); expect(loadReplies(dir, fri).find((r) => r.id === 'm2')).toMatchObject({ dueAt: fri + 600_000 });
  });
  test('une nouvelle version remplace celle qui attendait ; la réponse d’une autre session dans ce chat reste', async () => {
    wrote(); wrote('sess-3');
    await outSend(dir, oc(), say({ sessionId: 'sess-3' }), NOW, 'autre', ME, chat(one));
    await outSend(dir, oc(), say(), NOW, 'm1', ME, chat(one));
    await outSend(dir, oc(), say({ text: 'Version corrigée' }), NOW + 1000, 'm2', ME, chat(one));
    expect(loadReplies(dir, NOW + 1000).map((r) => r.id).sort()).toEqual(['autre', 'm2']);
  });
});
