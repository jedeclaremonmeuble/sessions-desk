// Module « teams » sur plusieurs postes : un poste veilleur lit Teams pour les autres, chaque poste juge et remet SES
// attentes. Aucun accès à Graph ni au réseau : le veilleur et le serveur d'ici sont remplacés.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  conversationRows, defaultConfig, foreignWaits, graphKind, applyEdits, editedReplies, editText, editWatched, EDIT_EVERY_MS, EDIT_WATCH_MS, HOLD_AWAY_MS, HOLD_MS, judge, linkConversation, loadSeen, loadWaits, mergeLinkReports, buildValEvent, loadEvidence, reactionSignals, reactionText, thumbValidates, REACTION_QUOTE, reactionsSeen, reactionsUnnamed, reminderSeen, seenCase, validationsDir, normMachine, normPeers, pullShares, readShare, runPass, saveWait, serveGraph, shareWaits, syncHubLinks,
  type ConvLink, type GraphAnswer, type GraphItem, type GraphMessage, type Share, type Wait, type WatcherConfig,
} from '../src/teams-watcher.ts';

const NOW = 1_800_000_000_000, MIN = 60_000, ME = 'me-id', CHAT = '19:abc_def@unq.gbl.spaces';
const wait = (id: number, o: Partial<Wait> = {}): Wait => ({ v: 1, sessionId: 'sess-1', chatId: CHAT, messageId: String(id), sentAt: id, cwd: null, excerpt: 'Une question', status: 'open', ...o });
const msg = (id: number, uid: string, text: string): GraphMessage => ({ id: String(id), createdDateTime: new Date(id).toISOString(), from: { user: { id: uid, displayName: uid } }, body: { contentType: 'text', content: text } });
const share = (o: Partial<Share> = {}): Share => ({ v: 1, at: NOW, sent: [], mailSent: [], waits: [], read: {}, hub: null, links: {}, ...o });

let dir = '';
beforeEach(() => { dir = join(mkdtempSync(join(tmpdir(), 'thub-')), 'teams-waits'); mkdirSync(dir); });
afterEach(() => { vi.unstubAllGlobals(); rmSync(join(dir, '..'), { recursive: true, force: true }); });
const readJ = (n: string) => JSON.parse(readFileSync(join(dir, n), 'utf8'));
const putPeer = (machine: string, s: Share) => writeFileSync(join(dir, `_peer-${machine}.json`), JSON.stringify(s));

describe('réglage', () => {
  test('noms de poste : une étiquette DNS, en minuscules ; le reste est ignoré', () => {
    expect(normMachine(' Portable ')).toBe('portable');
    for (const x of ['', 'a.b', '../x', 'x/y', null, 3]) expect(normMachine(x)).toBeNull();
    expect(normPeers(['Portable', 'portable', 'a.b', 'maison'])).toEqual(['portable', 'maison']);
    expect(normPeers('portable')).toEqual([]);
  });
});

describe('ce qu’un poste dit aux autres', () => {
  test('ses envois et ses attentes Teams, sans le texte des réponses ; ni emails ni tickets parmi les attentes', () => {
    saveWait(dir, wait(NOW - 10 * MIN, { status: 'replied', replies: [{ id: 'r1', at: NOW - MIN, from: 'Alex', text: 'secret', files: ['a.pdf'] }] }));
    saveWait(dir, wait(NOW - 20 * MIN, { channel: 'mail', mail: { recordedAt: 1, pendingSend: false, sentId: 'AAkM' } }));
    saveWait(dir, wait(NOW - 30 * MIN, { channel: 'ticket', chatId: 'ticket:111111' }));
    const s = shareWaits(dir, NOW);
    expect(s.sent).toEqual([String(NOW - 10 * MIN)]);
    expect(s.mailSent).toEqual(['AAkM']);
    expect(s.waits).toHaveLength(1);
    expect(s.waits[0]).toMatchObject({ status: 'replied', replies: [{ id: 'r1', text: '', files: [] }] });
    expect(JSON.stringify(s)).not.toContain('secret');
  });
  test('un partage reçu : forme connue seulement', () => {
    for (const x of [null, [], {}, { v: 2, sent: [], waits: [] }, { v: 1, sent: 'x', waits: [] }]) expect(readShare(x)).toBeNull();
    const s = readShare({ v: 1, at: 1, sent: ['1', 2], waits: [null, { sessionId: 's' }, { ...wait(5), extra: 'x', cwd: 'C:\\x' }], read: { c: 5, d: 'x' } })!;
    expect(s.sent).toEqual(['1']); expect(s.read).toEqual({ c: 5 });
    expect(s.waits).toHaveLength(1); expect(s.waits[0]).not.toHaveProperty('extra'); expect(s.waits[0]!.cwd).toBeNull();
  });
  test('une attente d’ici n’est pas comptée deux fois, une très ancienne ne retient plus rien', () => {
    const mine = wait(NOW - MIN); saveWait(dir, mine);
    putPeer('portable', share({ waits: [mine, wait(NOW - 2 * MIN, { sessionId: 'sess-2' }), wait(NOW - 40 * 86_400_000, { sessionId: 'sess-3' })] }));
    expect(foreignWaits(dir, NOW).map((w) => w.sessionId)).toEqual(['sess-2']);
  });
});

describe('poste veilleur : relire les autres postes', () => {
  test('lu : gardé, et les fils à marquer lus ne sont dits qu’une fois', async () => {
    const get = async () => ({ status: 200, body: share({ sent: ['7'], read: { [CHAT]: 5 } }) });
    expect(await pullShares(dir, ['portable'], get)).toEqual({ known: 1, away: [], read: [CHAT] });
    expect(await pullShares(dir, ['portable'], get)).toEqual({ known: 1, away: [], read: [] });
  });
  test('un poste déjà lu qui ne répond plus : ses envois restent, il est dit absent ; jamais lu : rien', async () => {
    putPeer('portable', share({ sent: ['7'] }));
    const down = async () => { throw new Error('ETIMEDOUT'); };
    expect(await pullShares(dir, ['portable', 'maison'], down)).toEqual({ known: 1, away: ['portable'], read: [] });
    expect(readJ('_peer-portable.json').sent).toEqual(['7']);
    expect((await pullShares(dir, ['portable'], async () => ({ status: 502, body: { error: 'x' } }))).away).toEqual(['portable']);
    expect((await pullShares(dir, ['portable'], async () => ({ status: 404, body: {} }))).away).toEqual([]);
  });
  test('un poste retiré de `peers` est oublié', async () => {
    putPeer('portable', share());
    await pullShares(dir, [], async () => ({ status: 404, body: null }));
    expect(existsSync(join(dir, '_peer-portable.json'))).toBe(false);
  });
});

describe('un message écrit par une session d’un autre poste', () => {
  const w = wait(NOW - 60 * MIN), theirs = NOW - 10 * MIN;
  test('connu : il n’est pas pris pour l’utilisateur', () => {
    expect(judge(w, [msg(theirs, ME, 'x')], ME, new Set([w.messageId, String(theirs)]), NOW, [], HOLD_MS)).toEqual({ kind: 'none' });
    expect(judge(w, [msg(theirs, ME, 'x')], ME, new Set([w.messageId]), NOW, [], HOLD_MS)).toEqual({ kind: 'taken-over', at: theirs });
  });
  test('trop récent pour le savoir : rien n’est conclu, rien n’est remis ; plus longtemps quand un poste ne répond pas', () => {
    const l = [msg(NOW - 2 * MIN, ME, 'x'), msg(NOW - 1 * MIN, 'alex', 'oui')];
    expect(judge(w, l, ME, new Set([w.messageId]), NOW, [], HOLD_MS)).toEqual({ kind: 'hold' });
    expect(judge(w, [msg(theirs, ME, 'x')], ME, new Set([w.messageId]), NOW, [], HOLD_AWAY_MS)).toEqual({ kind: 'hold' });
    expect(judge(w, l, ME, new Set([w.messageId]), NOW).kind).toBe('taken-over');   // un seul poste : inchangé
  });
  test('une réponse qui cite l’envoi d’une session d’ailleurs est pour elle', () => {
    const other = wait(NOW - 50 * MIN, { sessionId: 'sess-2' });
    const r = { ...msg(NOW - 10 * MIN, 'alex', 'oui'), attachments: [{ contentType: 'messageReference', content: JSON.stringify({ messageId: other.messageId }) }] };
    expect(judge(w, [r], ME, new Set([w.messageId, other.messageId]), NOW, [w, other])).toEqual({ kind: 'none' });
  });
  test('la vue par conversation la dit d’une session, et en attente', () => {
    const other = wait(NOW - 5 * MIN, { sessionId: 'sess-2' });
    const st = { v: 1 as const, since: 0, at: NOW, chats: { [CHAT]: { label: 'Alex', type: 'oneOnOne' as const, webUrl: null, lastId: other.messageId, lastAt: other.sentAt, lastFrom: 'moi', who: 'me' as const, excerpt: 'x', ack: false, mention: false } } };
    expect(conversationRows(st, undefined, [other], undefined, NOW)[0]).toMatchObject({ by: 'session', ball: 'waiting', sessions: [{ sessionId: 'sess-2', role: 'wait' }] });
  });
});

describe('lectures qu’un autre poste peut demander', () => {
  const chat = `/chats/${encodeURIComponent(CHAT)}`;
  test('celles d’une passe, et elles seules', () => {
    expect(graphKind(`${chat}/messages?$top=50&$orderby=createdDateTime desc`)).toBe('chat');
    expect(graphKind(`${chat}?$expand=members`)).toBe('chat');
    expect(graphKind('/me/messages/AAk?$select=id,subject')).toBe('mail');
    expect(graphKind('/me/messages/AAk/attachments?$select=name')).toBe('mail');
    expect(graphKind(`/me/messages?$filter=${encodeURIComponent("conversationId eq 'x'")}&$select=id&$top=50`)).toBe('mail');
    expect(graphKind('/me/mailFolders/sentitems/messages?$top=25&$orderby=sentDateTime desc&$select=id')).toBe('mail');
    for (const p of ['/me', '/users', '/me/chats', '/me/drive/root', `${chat}/messages`, `${chat}/messages?$top=50&$orderby=createdDateTime desc&x=1`, '/chats/../me?$expand=members', '/chats/%2e%2e?$expand=members',
      '/chats/a/b?$expand=members', 'https://evil.example/chats/a?$expand=members', '/me/messages?$top=50', '/chats/a#?$expand=members', '']) expect(graphKind(p), p).toBeNull();
  });
  const items = (...paths: string[]) => ({ items: paths.map((path) => ({ path })) });
  const ready = () => { writeFileSync(join(dir, '_me.json'), JSON.stringify({ id: ME })); writeFileSync(join(dir, '_token.dpapi'), 'x'); };
  test('une lecture refusée ou en échec est rendue à sa place ; les envois de tous les postes viennent avec', async () => {
    ready(); saveWait(dir, wait(NOW - MIN)); putPeer('portable', share({ sent: ['42'] }));
    const asked: string[] = [];
    const a = await serveGraph(dir, { hub: null, mail: false }, items(`${chat}?$expand=members`, '/users', '/me/messages/A?$select=id', `${chat}/messages?$top=50&$orderby=createdDateTime desc`), NOW, async (_k, path) => {
      asked.push(path); if (path.includes('messages')) throw Object.assign(new Error('Graph 404'), { status: 404 }); return { ok: 1 };
    }) as GraphAnswer;
    expect(a.results).toEqual([{ value: { ok: 1 } }, { error: 'lecture refusée', status: 403 }, { error: expect.stringContaining('emails'), status: 403 }, { error: 'Graph 404', status: 404 }]);
    expect(asked).toHaveLength(2);
    expect(a.me.id).toBe(ME);
    expect(a.shares.flatMap((s) => s.sent).sort()).toEqual(['42', String(NOW - MIN)].sort());
  });
  test('ni par un poste qui n’est pas le veilleur, ni sans connexion, ni au-delà de 20 lectures', async () => {
    const no = async () => { throw new Error('jamais'); };
    expect(await serveGraph(dir, { hub: null, mail: false }, items(), NOW, no)).toHaveProperty('error');
    ready();
    expect(await serveGraph(dir, { hub: 'bureau', mail: false }, items(), NOW, no)).toHaveProperty('error');
    expect(await serveGraph(dir, { hub: null, mail: false }, items(...Array.from({ length: 21 }, () => `${chat}?$expand=members`)), NOW, no)).toHaveProperty('error');
    expect(await serveGraph(dir, { hub: null, mail: false }, null, NOW, no)).toHaveProperty('error');
  });
});

describe('passe d’un poste qui lit par le veilleur', () => {
  const cfg: WatcherConfig = { ...defaultConfig, hub: 'bureau' };
  const sent: { pid: string; text: string }[] = [];
  let sessions: unknown[] = [];
  beforeEach(() => {
    sent.length = 0; sessions = [{ sessionId: 'sess-1', pid: 101, status: 'idle' }];
    vi.stubGlobal('fetch', async (u: string, o?: { body?: string }) => {
      if (u.endsWith('/api/state')) return new Response(JSON.stringify({ sessions }));
      const m = /\/api\/send\?pid=(\d+)$/.exec(u);
      if (m) { sent.push({ pid: m[1]!, text: JSON.parse(o!.body!).text }); return new Response('{"error":null}'); }
      throw new Error('appel inattendu : ' + u);
    });
  });
  const hub = (messages: GraphMessage[], shares: Share[] = [], seen: GraphItem[][] = []) => async (items: GraphItem[]): Promise<GraphAnswer> => {
    seen.push(items);
    return { v: 1, me: { id: ME, displayName: 'Moi', mail: null, upn: null }, shares, results: items.map((i) => (i.path.includes('/messages') ? { value: { value: messages } } : { value: { members: [{ userId: 'alex', displayName: 'Alex' }] } })) };
  };
  test('la réponse est lue par le veilleur et remise ICI, une fois', async () => {
    saveWait(dir, wait(NOW - 60 * MIN));
    const seen: GraphItem[][] = [], ask = hub([msg(NOW - 10 * MIN, 'alex', 'oui, vendredi')], [share()], seen);
    const r = await runPass(dir, cfg, { dryRun: false, now: NOW, hubAsk: ask });
    expect(r).toMatchObject({ injected: 1, errors: [] });
    expect(sent).toHaveLength(1); expect(sent[0]).toMatchObject({ pid: '101' }); expect(sent[0]!.text).toContain('oui, vendredi');
    expect(loadWaits(dir)[0]).toMatchObject({ status: 'injected', chatLabel: 'Alex' });
    expect(seen[0]).toEqual([{ path: `/chats/${encodeURIComponent(CHAT)}/messages?$top=50&$orderby=createdDateTime desc` }]);   // lu d'avance, en un appel
    expect(readJ('_hub.json')).toEqual({ v: 1, name: 'bureau', at: NOW, error: null });
    expect(readJ('_summary.json')).toMatchObject({ enabled: true, hub: { name: 'bureau', error: null } });
    expect(Object.keys(shareWaits(dir, NOW).read)).toEqual([CHAT]);   // le veilleur marquera le fil lu
    await runPass(dir, cfg, { dryRun: false, now: NOW + 2 * MIN, hubAsk: ask });
    expect(sent).toHaveLength(1);
  });
  // ── « vu par » : une réaction au message de la question
  const HOUR = 60 * MIN, LATER = NOW + 2 * HOUR, ASKED = LATER - 26 * HOUR;   // question de la veille : première relance échue
  const reacted = (at: number, uid = 'alex', type = 'like', name?: string): GraphMessage => ({ ...msg(ASKED, ME, 'Une question'), reactions: [{ reactionType: type, createdDateTime: new Date(at).toISOString(), user: { user: { id: uid, ...(name ? { displayName: name } : {}) } } }] });
  test('réactions → qui a vu : les autres seulement, une par personne (la première), nommées par le fil', () => {
    const w = { messageId: String(ASKED) };
    const m: GraphMessage = { ...msg(ASKED, ME, 'q'), reactions: [
      { reactionType: 'like', createdDateTime: new Date(ASKED + 30 * MIN).toISOString(), user: { user: { id: 'alex' } } },
      { reactionType: 'heart', createdDateTime: new Date(ASKED + 10 * MIN).toISOString(), user: { user: { id: 'alex' } } },
      { reactionType: '🎉', createdDateTime: new Date(ASKED + 40 * MIN).toISOString(), user: { user: { id: 'cam', displayName: 'Camille Martin' } } },
      { reactionType: 'like', createdDateTime: new Date(ASKED + 5 * MIN).toISOString(), user: { user: { id: ME } } },
      { reactionType: 'like', createdDateTime: 'hier', user: { user: { id: 'dom' } } }, { reactionType: 'like', createdDateTime: new Date(ASKED).toISOString(), user: null },
    ] };
    expect(reactionsSeen(w, [m, msg(ASKED - HOUR, 'alex', 'avant')], ME)).toEqual([{ name: 'alex', at: ASKED + 10 * MIN, reaction: '❤️' }, { name: 'Camille Martin', at: ASKED + 40 * MIN, reaction: '🎉' }]);
    expect(reactionsSeen(w, [m], ME, new Map([['alex', 'Alex Durand']]))[0]).toMatchObject({ name: 'Alex Durand' });
    expect(reactionsSeen(w, [m], ME)[0]).toMatchObject({ name: 'quelqu\'un' });
    expect(reactionsUnnamed(w, [m], ME)).toBe(true);
    expect(reactionsUnnamed(w, [m, msg(ASKED - HOUR, 'alex', 'avant'), msg(ASKED - HOUR, 'dom', 'avant')], ME)).toBe(false);
    expect(reactionsSeen(w, [msg(ASKED, ME, 'q')], ME)).toEqual([]);                    // aucune réaction : rien n'est su
    expect(reactionsSeen(w, [{ ...m, id: 'autre' }], ME)).toEqual([]);                  // la réaction d'un autre message ne compte pas
    expect(reminderSeen(seenCase(undefined, ['Alex']))).toBe('');
    expect(reminderSeen(seenCase([{ name: 'Alex', at: ASKED + 10 * MIN, reaction: '👍' }], ['Alex']))).toContain('ta question est vue par Alex (👍 ');
  });
  test('réponse corrigée après sa remise : la session reçoit la nouvelle version, une fois, sans être rouverte ; supprimée : elle l’apprend', async () => {
    saveWait(dir, wait(NOW - 60 * MIN));
    const reply = msg(NOW - 10 * MIN, 'alex', 'oui, vendredi'), at = (t: number) => new Date(t).toISOString();
    const pass = (now: number, messages: GraphMessage[]) => runPass(dir, cfg, { dryRun: false, now, hubAsk: hub(messages, [share()]) });
    await pass(NOW, [reply]);
    expect(loadWaits(dir)[0]).toMatchObject({ status: 'injected' });
    // Relue, jamais modifiée : rien de plus.
    expect((await pass(NOW + 15 * MIN, [reply])).edited).toBeUndefined();
    expect(sent).toHaveLength(1);
    const fixed: GraphMessage = { ...reply, lastEditedDateTime: at(NOW + 20 * MIN), body: { contentType: 'text', content: 'non, lundi' } };
    // Session fermée : elle n'est pas rouverte pour une correction (un appel de réouverture ferait échouer ce test).
    sessions = [];
    expect(await pass(NOW + 30 * MIN, [fixed])).toMatchObject({ reopened: 0, errors: [] });
    expect(sent).toHaveLength(1);
    sessions = [{ sessionId: 'sess-1', pid: 101, status: 'idle' }];
    expect((await pass(NOW + 45 * MIN, [fixed])).edited).toBe(1);
    expect(sent).toHaveLength(2);
    expect(sent[1]!.text).toContain('✏️ Réponse Teams modifiée');
    expect(sent[1]!.text).toContain('Avant : « oui, vendredi »');
    expect(sent[1]!.text).toContain('« non, lundi »');
    expect(loadWaits(dir)[0]).toMatchObject({ status: 'injected', replies: [{ text: 'non, lundi' }] });
    expect(loadEvidence(validationsDir(dir), 'sess-1').map((e) => e.text)).toEqual(['oui, vendredi', 'non, lundi']);
    // La même correction n'est pas redite.
    await pass(NOW + 60 * MIN, [fixed]);
    expect(sent).toHaveLength(2);
    await pass(NOW + 75 * MIN, [{ ...fixed, deletedDateTime: at(NOW + 70 * MIN), body: { contentType: 'html', content: '' } }]);
    expect(sent).toHaveLength(3);
    expect(sent[2]!.text).toContain('a SUPPRIMÉ sa réponse « non, lundi »');
    expect(loadWaits(dir)[0]!.replies![0]).toMatchObject({ gone: true });
    await pass(NOW + 90 * MIN, [{ ...fixed, deletedDateTime: at(NOW + 70 * MIN) }]);
    expect(sent).toHaveLength(3);
  });
  test('relecture des réponses remises : six heures, pas plus souvent que toutes les dix minutes ; ce qui a changé, et rien d’autre', async () => {
    const reply = msg(NOW - 10 * MIN, 'alex', 'oui'), w: Wait = { ...wait(NOW - 60 * MIN), status: 'injected', injectedAt: NOW, replies: [{ id: reply.id, at: NOW - 10 * MIN, from: 'alex', text: 'oui', files: [] }] };
    expect(editWatched(w, NOW + EDIT_WATCH_MS - 1)).toBe(true);
    expect(editWatched(w, NOW + EDIT_WATCH_MS)).toBe(false);
    expect(editWatched({ ...w, status: 'open' }, NOW)).toBe(false);
    expect(editWatched({ ...w, channel: 'mail' }, NOW)).toBe(false);
    expect(editWatched({ ...w, replies: [{ ...w.replies![0]!, gone: true }] }, NOW)).toBe(false);
    const edited = (text: string): GraphMessage => ({ ...reply, lastEditedDateTime: new Date(NOW).toISOString(), body: { contentType: 'text', content: text } });
    expect(editedReplies(w, [reply])).toEqual([]);
    expect(editedReplies(w, [edited('oui')])).toEqual([]);                                  // modifié puis remis comme avant : rien à dire
    expect(editedReplies(w, [{ ...reply, body: { contentType: 'text', content: 'non' } }])).toEqual([]);   // Teams ne le dit pas modifié
    expect(editedReplies(w, [])).toEqual([]);                                               // sorti de la page lue : rien n'est su
    const e = editedReplies(w, [edited('non')]);
    expect(e).toEqual([{ id: reply.id, from: 'alex', was: 'oui', text: 'non', files: [], gone: false, at: NOW }]);
    expect(applyEdits(w.replies!, e)).toEqual([{ ...w.replies![0]!, text: 'non' }]);
    expect(editText(w, e)).not.toContain('\n');
    // Sur ce poste, le fil n'est relu que toutes les dix minutes : entre deux, aucune lecture.
    saveWait(dir, { ...w, editCheckAt: NOW });
    const seen: GraphItem[][] = [];
    await runPass(dir, cfg, { dryRun: false, now: NOW + EDIT_EVERY_MS - MIN, hubAsk: hub([edited('non')], [share()], seen) });
    expect(seen.flat().some((i) => i.path.includes('/messages'))).toBe(false);
    expect(sent).toEqual([]);
  });
  test('une réaction ne ferme rien : l’attente reste ouverte, dit qui a vu, et en garde la trace', async () => {
    saveWait(dir, wait(NOW - 60 * MIN));
    const q: GraphMessage = { ...msg(NOW - 60 * MIN, ME, 'Une question'), reactions: [{ reactionType: 'surprised', createdDateTime: new Date(NOW - 30 * MIN).toISOString(), user: { user: { id: 'alex' } } }] };
    const r = await runPass(dir, cfg, { dryRun: false, now: NOW, hubAsk: hub([q], [share()]) });
    const seen = [{ name: 'Alex', at: NOW - 30 * MIN, reaction: '😮' }];               // nommé par les membres du fil
    expect(r).toMatchObject({ replied: 0, injected: 0, errors: [] }); expect(sent).toEqual([]);
    expect(loadWaits(dir)[0]).toMatchObject({ status: 'open', seen });
    expect(readJ('_summary.json').sessions['sess-1'][0]).toMatchObject({ status: 'open', seen });
    expect(loadSeen(validationsDir(dir), 'sess-1')).toMatchObject([{ channel: 'teams', chatId: CHAT, name: 'Alex' }]);
    await runPass(dir, cfg, { dryRun: false, now: NOW + 2 * MIN, hubAsk: hub([msg(NOW - 60 * MIN, ME, 'Une question')], [share()]) });
    expect(loadWaits(dir)[0]).toMatchObject({ status: 'open', seen });                  // réaction retirée : la vue constatée reste
    expect(loadSeen(validationsDir(dir), 'sess-1')).toHaveLength(1);
  });
  test('sans réaction : rien n’est su, le résumé ne dit rien de la lecture', async () => {
    saveWait(dir, wait(NOW - 60 * MIN));
    await runPass(dir, cfg, { dryRun: false, now: NOW, hubAsk: hub([msg(NOW - 60 * MIN, ME, 'Une question')], [share()]) });
    expect(loadWaits(dir)[0]).not.toHaveProperty('seen');
    expect(readJ('_summary.json').sessions['sess-1'][0]).not.toHaveProperty('seen');
  });
  test('relance à l’échéance : elle dit qui a réagi sans répondre', async () => {
    saveWait(dir, wait(ASKED));
    const r = await runPass(dir, { ...cfg, reminders: true }, { dryRun: false, now: LATER, hubAsk: hub([reacted(ASKED + HOUR, 'alex', 'surprised', 'Alex')], [share()]) });
    expect(r.reminded).toBe(1); expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toContain('🔔 Relance Teams 1/');
    expect(sent[0]!.text).toContain('Lecture : ta question est vue par Alex (😮 ');
    expect(sent[0]!.text).toContain('une réaction n\'est ni une réponse ni un accord');
  });
  test('le réveil ne compte pas comme une relance ; la relance partie, si', async () => {
    saveWait(dir, wait(ASKED));
    const quiet = hub([msg(ASKED, ME, 'Une question')], [share()]);
    expect((await runPass(dir, { ...cfg, reminders: true }, { dryRun: false, now: LATER, hubAsk: quiet })).reminded).toBe(1);
    expect(loadWaits(dir)[0]).toMatchObject({ status: 'open', remindAskedAt: LATER, remindAsks: 1 }); expect(loadWaits(dir)[0]!.reminders ?? 0).toBe(0);
    // Même passe un peu plus tard : elle n'est pas redemandée tout de suite.
    sessions = [{ sessionId: 'sess-1', pid: 101, status: 'idle' }];
    expect((await runPass(dir, { ...cfg, reminders: true }, { dryRun: false, now: LATER + 2 * MIN, hubAsk: quiet })).reminded).toBe(0);
  });
  test('fin de course : rien ne se ferme, la question revient à l’utilisateur, et une réponse tardive est encore remise', async () => {
    const DAY = 24 * 60 * MIN;
    saveWait(dir, wait(ASKED, { reminders: 2, lastRemindAt: ASKED + DAY, alertedAt: ASKED + 2 * DAY }));
    const late = ASKED + 20 * DAY, quiet = hub([msg(ASKED, ME, 'Une question')], [share()]);
    const r = await runPass(dir, { ...cfg, reminders: true }, { dryRun: false, now: late, hubAsk: quiet });
    expect(r.stalled).toBe(1); expect(sent).toHaveLength(0);
    expect(loadWaits(dir)[0]).toMatchObject({ status: 'open', stalledAt: late });
    expect(readJ('_summary.json').sessions['sess-1'][0]).toMatchObject({ stalledAt: late, next: null });
    const ok = await runPass(dir, { ...cfg, reminders: true }, { dryRun: false, now: late + DAY, hubAsk: hub([msg(ASKED, ME, 'Une question'), msg(late + 60 * MIN, 'alex', 'Oui, vas-y')], [share()]) });
    expect(ok.injected).toBe(1); expect(loadWaits(dir)[0]).toMatchObject({ status: 'injected' });
  });
  test('relance dans un chat de groupe : elle dit qui mentionner, lu parmi les membres du fil', async () => {
    const GROUP = '19:abc@thread.v2', CAMILLE = '33333333-aaaa-4bbb-8ccc-444444444444';
    saveWait(dir, wait(ASKED, { chatId: GROUP }));
    const ask = async (items: GraphItem[]): Promise<GraphAnswer> => ({ v: 1, me: { id: ME, displayName: 'Moi', mail: null, upn: null }, shares: [share()],
      results: items.map((i) => (i.path.includes('/messages') ? { value: { value: [msg(ASKED, ME, 'Une question')] } } : { value: { members: [{ userId: ME, displayName: 'Moi' }, { userId: CAMILLE, displayName: 'Camille Martin' }] } })) });
    const r = await runPass(dir, { ...cfg, reminders: true }, { dryRun: false, now: LATER, hubAsk: ask });
    expect(r.reminded).toBe(1);
    expect(sent[0]!.text).toContain(`mentions [{"id":"${CAMILLE}","displayName":"Camille Martin"}]`);
  });
  test('relances autonomes éteintes : la session apprend une seule fois qui a réagi, et n’écrit à personne', async () => {
    saveWait(dir, wait(ASKED));
    const ask = hub([reacted(ASKED + HOUR, 'alex', 'surprised', 'Alex')], [share()]);
    const r = await runPass(dir, cfg, { dryRun: false, now: LATER, hubAsk: ask });
    expect(r.reminded).toBe(0); expect(sent).toHaveLength(1);
    expect(sent[0]!.text.startsWith('🔔 Relance — point de lecture dans le fil « Alex »')).toBe(true);
    expect(sent[0]!.text).toContain('N\'écris à personne de ton propre chef');
    expect(loadWaits(dir)[0]).toMatchObject({ status: 'open', seenToldAt: LATER }); expect(loadWaits(dir)[0]!.reminders ?? 0).toBe(0);
    sessions = [{ sessionId: 'sess-1', pid: 101, status: 'idle' }];
    await runPass(dir, cfg, { dryRun: false, now: LATER + 2 * MIN, hubAsk: ask });
    expect(sent).toHaveLength(1);
  });
  // ── une réaction d'accord (👍, ❤️) est remise à la session, qui juge
  const like = (at: number, text = 'Je lance la mise à jour à 14 h, ok ?', uid = 'alex', type = 'like'): GraphMessage => ({ ...msg(NOW - 60 * MIN, ME, text), reactions: [{ reactionType: type, createdDateTime: new Date(at).toISOString(), user: { user: { id: uid } } }] });
  const declare = (to: string) => { mkdirSync(validationsDir(dir), { recursive: true }); writeFileSync(join(validationsDir(dir), 'sess-1.jsonl'), JSON.stringify({ v: 1, evt: 'e1', kind: 'expect', at: NOW - 60 * MIN, sessionId: 'sess-1', q: 'Q1', question: 'On passe le délai à 48 h ?', to, chat: null, recordedBy: 'session' }) + '\n'); };
  test('réactions d’accord : 👍 et ❤️ seulement, teinte de peau comprise ; des personnes interrogées, sinon de n’importe qui ; une fois par personne', () => {
    const s = (name: string, reaction: string) => ({ name, at: NOW, reaction });
    expect(reactionSignals([s('Alex', '👍'), s('Camille', '❤️'), s('Dom', '😆'), s('Sam', '👍🏽'), { name: 'Lou', at: NOW }], []).map((x) => x.name)).toEqual(['Alex', 'Camille', 'Sam']);
    expect(reactionSignals([s('Alex Durand', '👍'), s('Camille', '👍')], ['Alex']).map((x) => x.name)).toEqual(['Alex Durand']);
    expect(reactionSignals([s('Camille', '👍')], ['Alex'])).toEqual([]);
    expect(reactionSignals([s('Alex', '👍'), s('Camille', '👍')], [], ['Alex']).map((x) => x.name)).toEqual(['Camille']);
    expect(reactionSignals(undefined, ['Alex'])).toEqual([]);
    expect(reactionSignals([s('Alex', '😮')], [null])).toEqual([]);
  });
  test('le message dit-il qu’un 👍 vaut validation : la phrase et l’emoji, en texte ou en image', () => {
    expect(thumbValidates('<p>On passe à 48 h ?</p><p>Un 👍 sur ce message vaut validation.</p>')).toBe(true);
    expect(thumbValidates('<p>Un <img alt="👍" src="x"> sur ce message vaut&nbsp;validation.</p>')).toBe(true);
    expect(thumbValidates('A 👍 on this message counts as your approval.')).toBe(true);
    expect(thumbValidates('Un 👍 vaut accord')).toBe(true);
    for (const no of ['<p>On passe à 48 h ?</p>', 'Merci 👍', 'Ta réponse vaut validation.', '', null, undefined]) expect(thumbValidates(no), String(no)).toBe(false);
  });
  test('👍 sans réponse écrite : la session est réveillée une fois, l’attente reste ouverte et la relance attend', async () => {
    saveWait(dir, wait(NOW - 60 * MIN));
    const ask = hub([like(NOW - 30 * MIN)], [share()]);
    const r = await runPass(dir, cfg, { dryRun: false, now: NOW, hubAsk: ask });
    expect(r).toMatchObject({ replied: 0, injected: 0, reminded: 0, reacted: 1, errors: [] });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text.startsWith('👍 Réaction sans réponse écrite dans le fil « Alex » : Alex (👍 ')).toBe(true);
    expect(sent[0]!.text).toContain('À toi de juger selon ta question');
    expect(sent[0]!.text).toContain('act dismiss sess-1 ');
    expect(sent[0]!.text).not.toContain('validation record');
    expect(loadWaits(dir)[0]).toMatchObject({ status: 'open', reactTold: ['Alex'] });
    expect(loadEvidence(validationsDir(dir), 'sess-1')).toEqual([]);
    sessions = [{ sessionId: 'sess-1', pid: 101, status: 'idle' }];
    await runPass(dir, cfg, { dryRun: false, now: NOW + 2 * MIN, hubAsk: ask });
    expect(sent).toHaveLength(1);
  });
  test('session occupée : la réaction lui est remise à la passe où elle est libre ; session fermée : elle est rouverte', async () => {
    saveWait(dir, wait(NOW - 60 * MIN));
    const ask = hub([like(NOW - 30 * MIN)], [share()]);
    sessions = [{ sessionId: 'sess-1', pid: 101, status: 'busy' }];
    expect((await runPass(dir, cfg, { dryRun: false, now: NOW, hubAsk: ask })).reacted).toBeUndefined();
    expect(sent).toEqual([]); expect(loadWaits(dir)[0]!.reactTold).toBeUndefined();
    sessions = [{ sessionId: 'sess-1', pid: 101, status: 'idle' }];
    expect((await runPass(dir, cfg, { dryRun: false, now: NOW + 2 * MIN, hubAsk: ask })).reacted).toBe(1);
    expect(sent).toHaveLength(1);
  });
  test('une réaction 😆, ou un 👍 de quelqu’un d’autre que la personne interrogée : rien n’est remis', async () => {
    saveWait(dir, wait(NOW - 60 * MIN));
    await runPass(dir, cfg, { dryRun: false, now: NOW, hubAsk: hub([like(NOW - 30 * MIN, 'q', 'alex', 'laugh')], [share()]) });
    expect(sent).toEqual([]);
    declare('Camille Martin');
    await runPass(dir, cfg, { dryRun: false, now: NOW + 2 * MIN, hubAsk: hub([like(NOW - 30 * MIN)], [share()]) });
    expect(sent).toEqual([]);
  });
  test('question métier dont le message dit « un 👍 vaut validation » : la réaction fait preuve et s’enregistre comme décision', async () => {
    saveWait(dir, wait(NOW - 60 * MIN)); declare('Alex');
    const r = await runPass(dir, cfg, { dryRun: false, now: NOW, hubAsk: hub([like(NOW - 30 * MIN, '<p>Q1 : on passe le délai à 48 h ?</p><p>Un 👍 sur ce message vaut validation.</p>')], [share()]) });
    expect(r.reacted).toBe(1); expect(sent).toHaveLength(1);
    const ev = loadEvidence(validationsDir(dir), 'sess-1');
    expect(ev).toMatchObject([{ channel: 'teams', chatId: CHAT, messageId: `${NOW - 60 * MIN}-r1`, from: 'Alex', at: NOW - 30 * MIN, text: `👍 ${REACTION_QUOTE} (sans réponse écrite)` }]);
    const t = sent[0]!.text;
    expect(t).toContain('Q1 « On passe le délai à 48 h ? »');
    expect(t).toContain(`validation record --session sess-1 --channel teams --message <id ci-dessus>`);
    expect(t).toContain(`message ${ev[0]!.messageId}`);
    expect(t).toContain('Une validation métier n\'est jamais un go');
    const rec = buildValEvent('record', { q: 'Q1', question: 'On passe le délai à 48 h ?', decision: 'valide', quote: REACTION_QUOTE, channel: 'teams', message: ev[0]!.messageId, hd: 'aucun' }, 'sess-1', ev, NOW, 'e2');
    expect(rec).toMatchObject({ event: { kind: 'answer', decision: 'valide', validator: 'Alex', channel: 'teams', quote: REACTION_QUOTE } });
  });
  test('question métier sans cette phrase : la réaction n’est pas une décision, la session demande un écrit', async () => {
    saveWait(dir, wait(NOW - 60 * MIN)); declare('Alex');
    await runPass(dir, cfg, { dryRun: false, now: NOW, hubAsk: hub([like(NOW - 30 * MIN, 'Q1 : on passe le délai à 48 h ?')], [share()]) });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toContain('Ton message ne disait pas qu\'un 👍 vaut validation');
    expect(sent[0]!.text).toContain('demande une confirmation écrite');
    expect(loadEvidence(validationsDir(dir), 'sess-1')).toEqual([]);
    expect(reactionText({ ...wait(NOW), chatLabel: null }, [{ name: 'Alex', at: NOW, reaction: '👍' }], 'cmd')).toContain('ton interlocuteur');
  });
  // ── 👍 posé sur un message plus ancien que le dernier de la session dans le fil (son attente a été remplacée)
  const OLD = NOW - 60 * MIN, NEXT = NOW - 40 * MIN, THUMB = '<p>Q1 : on passe le délai à 48 h ?</p><p>Un 👍 sur ce message vaut validation.</p>';
  const older = () => { saveWait(dir, wait(OLD, { status: 'superseded', closedAt: NEXT })); saveWait(dir, wait(NEXT, { excerpt: 'Autre point' })); };
  test('👍 sur le message d’une question, après un message suivant : remis une fois, avec la bonne question et le bon message', async () => {
    older(); declare('Alex');
    const ask = hub([msg(NEXT, ME, 'Autre point, sans question'), like(NOW - 30 * MIN, THUMB)], [share()]);
    const r = await runPass(dir, cfg, { dryRun: false, now: NOW, hubAsk: ask });
    expect(r.reacted).toBe(1); expect(sent).toHaveLength(1);
    const t = sent[0]!.text;
    expect(t).toContain('Q1 « On passe le délai à 48 h ? »');
    expect(t).toContain(`message ${OLD}-r1`);
    expect(t).toContain('validation record --session sess-1 --channel teams');
    expect(loadEvidence(validationsDir(dir), 'sess-1')).toMatchObject([{ messageId: `${OLD}-r1`, from: 'Alex' }]);
    expect(loadWaits(dir).find((w) => w.messageId === String(OLD))).toMatchObject({ status: 'superseded', reactTold: ['Alex'] });
    sessions = [{ sessionId: 'sess-1', pid: 101, status: 'idle' }];
    await runPass(dir, cfg, { dryRun: false, now: NOW + 2 * MIN, hubAsk: ask });
    expect(sent).toHaveLength(1);
  });
  test('👍 sur un message plus ancien qui ne disait pas qu’un 👍 vaut validation : rien n’est remis', async () => {
    older(); declare('Alex');
    await runPass(dir, cfg, { dryRun: false, now: NOW, hubAsk: hub([msg(NEXT, ME, 'Autre point'), like(NOW - 30 * MIN, 'Q1 : on passe le délai à 48 h ?')], [share()]) });
    expect(sent).toEqual([]);
  });
  test('👍 sur un message plus ancien dont la question est déjà tranchée : rien n’est remis', async () => {
    older(); declare('Alex');
    writeFileSync(join(validationsDir(dir), 'sess-1.jsonl'), JSON.stringify({ v: 1, evt: 'e2', kind: 'answer', at: NOW - 50 * MIN, sessionId: 'sess-1', q: 'Q1', question: 'On passe le délai à 48 h ?', decision: 'valide', validator: 'Alex', channel: 'relayed', quote: 'ok', scope: { hd: null, none: true }, recordedBy: 'session' }) + '\n', { flag: 'a' });
    await runPass(dir, cfg, { dryRun: false, now: NOW, hubAsk: hub([msg(NEXT, ME, 'Autre point'), like(NOW - 30 * MIN, THUMB)], [share()]) });
    expect(sent).toEqual([]);
  });
  test('relances autonomes éteintes, aucune réaction : la session n’est pas réveillée', async () => {
    saveWait(dir, wait(ASKED));
    await runPass(dir, cfg, { dryRun: false, now: LATER, hubAsk: hub([msg(ASKED, ME, 'Une question')], [share()]) });
    expect(sent).toEqual([]);
  });
  test('le message d’une session d’un autre poste ne ferme pas l’attente', async () => {
    saveWait(dir, wait(NOW - 60 * MIN));
    await runPass(dir, cfg, { dryRun: false, now: NOW, hubAsk: hub([msg(NOW - 20 * MIN, ME, 'autre sujet')], [share({ sent: [String(NOW - 20 * MIN)] })]) });
    expect(loadWaits(dir)[0]!.status).toBe('open');
    await runPass(dir, cfg, { dryRun: false, now: NOW, hubAsk: hub([msg(NOW - 20 * MIN, ME, 'autre sujet')], [share()]) });
    expect(loadWaits(dir)[0]!.status).toBe('taken-over');
  });
  test('trop récent : ni remise ni relance, l’attente reste ouverte', async () => {
    saveWait(dir, wait(NOW - 60 * MIN, { forceRemindAt: NOW - MIN }));
    await runPass(dir, { ...cfg, reminders: true }, { dryRun: false, now: NOW, hubAsk: hub([msg(NOW - 2 * MIN, ME, 'x')], [share()]) });
    expect(sent).toEqual([]); expect(loadWaits(dir)[0]).toMatchObject({ status: 'open', forceRemindAt: NOW - MIN });
  });
  test('le veilleur ne répond pas : rien n’est jugé ni relancé, c’est dit, et la dernière lecture reste connue', async () => {
    saveWait(dir, wait(NOW - 60 * MIN, { forceRemindAt: NOW - MIN }));
    writeFileSync(join(dir, '_hub.json'), JSON.stringify({ v: 1, name: 'bureau', at: NOW - 5 * MIN, error: null }));
    const r = await runPass(dir, { ...cfg, reminders: true }, { dryRun: false, now: NOW, hubAsk: async () => { throw new Error('pas de réponse'); } });
    expect(r.errors[0]).toContain('bureau'); expect(sent).toEqual([]);
    expect(loadWaits(dir)[0]!.status).toBe('open');
    expect(readJ('_hub.json')).toMatchObject({ at: NOW - 5 * MIN, error: expect.stringContaining('pas de réponse') });
    expect(readJ('_summary.json')).toMatchObject({ enabled: true });
  });
  test('une lecture de fil en échec n’arrête pas la passe ; une réponse tronquée du veilleur, si', async () => {
    saveWait(dir, wait(NOW - 60 * MIN));
    const ok = hub([]);
    const r = await runPass(dir, cfg, { dryRun: false, now: NOW, hubAsk: async (i) => ({ ...(await ok(i)), results: i.map(() => ({ error: 'Graph 429', status: 429 })) }) });
    expect(r.errors).toEqual(['Graph 429']); expect(loadWaits(dir)[0]!.status).toBe('open');
    const r2 = await runPass(dir, cfg, { dryRun: false, now: NOW, hubAsk: async (i) => ({ ...(await ok(i)), results: [] }) });
    expect(r2.errors[0]).toContain('réponse inattendue');
  });
  test('plus de veilleur réglé : son état est oublié', async () => {
    writeFileSync(join(dir, '_hub.json'), JSON.stringify({ v: 1, name: 'bureau', at: 1, error: null }));
    await runPass(dir, defaultConfig, { dryRun: false, now: NOW });
    expect(existsSync(join(dir, '_hub.json'))).toBe(false);
    expect(readJ('_summary.json').enabled).toBe(false);
  });
});

describe('fil confié à une session d’un autre poste', () => {
  const recent = [{ id: '1', at: NOW - 30 * MIN, from: 'Alex', who: 'other' as const, text: 'peux-tu regarder ?', ack: false, mention: false, quotesMe: false, named: false, question: true }];
  const chat = { label: 'Alex', type: 'oneOnOne' as const, webUrl: null, lastId: '1', lastAt: NOW - 30 * MIN, lastFrom: 'Alex', who: 'other' as const, excerpt: 'x', ack: false, mention: false, recent, recentFor: '1' };
  const link = (o: Partial<ConvLink> = {}): ConvLink => ({ sessionId: 'sess-1', at: 500, upTo: 0, n: 0, machine: 'portable', ...o });
  const putConv = () => writeFileSync(join(dir, '_conversations.json'), JSON.stringify({ v: 1, since: 0, at: NOW, chats: { [CHAT]: chat } }));
  const putLinks = (l: Record<string, ConvLink>) => writeFileSync(join(dir, '_links.json'), JSON.stringify({ v: 1, chats: l }));

  test('veilleur : seulement à un poste qui lit par lui, jamais pour une session neuve', () => {
    putConv();
    expect(linkConversation(dir, CHAT, 'sess-1', NOW, { machine: 'portable' })).toContain('ne lit pas');
    putPeer('portable', share());
    expect(linkConversation(dir, CHAT, 'sess-1', NOW, { machine: 'portable' })).toContain('ne lit pas');   // il lit lui-même
    putPeer('portable', share({ hub: 'bureau' }));
    expect(linkConversation(dir, CHAT, 'sess-1', NOW, { machine: '../x' })).toContain('ne lit pas');
    expect(linkConversation(dir, CHAT, 'sess-1', NOW, { machine: 'portable', fresh: true })).toContain('nouvelle session');
    expect(linkConversation(dir, CHAT, 'sess-1', NOW, { machine: 'portable' })).toBeNull();
    expect(readJ('_links.json').chats[CHAT]).toMatchObject({ sessionId: 'sess-1', machine: 'portable' });
  });
  test('veilleur : rend les fils des autres postes avec ses lectures, et eux seuls', async () => {
    writeFileSync(join(dir, '_me.json'), JSON.stringify({ id: ME })); writeFileSync(join(dir, '_token.dpapi'), 'x'); putConv();
    putLinks({ [CHAT]: link(), autre: link({ machine: undefined as never }) });
    const a = await serveGraph(dir, { hub: null, mail: false }, { items: [] }, NOW, async () => ({})) as GraphAnswer;
    expect(Object.keys(a.links!)).toEqual([CHAT]); expect(Object.keys(a.chats!)).toEqual([CHAT]);
  });
  test('veilleur : où en est la remise ; un autre lien, un autre poste ou un lien refait ne changent rien ; remise unique faite : retirée', () => {
    const rep = { at: 500, sessionId: 'sess-9', upTo: 7, n: 2, lastError: null };
    putLinks({ [CHAT]: link() });
    mergeLinkReports(dir, 'maison', { [CHAT]: rep }); mergeLinkReports(dir, 'portable', { [CHAT]: { ...rep, at: 499 }, autre: rep });
    expect(readJ('_links.json').chats[CHAT]).toMatchObject({ sessionId: 'sess-1', n: 0 });
    mergeLinkReports(dir, 'portable', { [CHAT]: rep });
    expect(readJ('_links.json').chats[CHAT]).toMatchObject({ sessionId: 'sess-9', upTo: 7, n: 2 });   // la session a changé (passation)
    putLinks({ [CHAT]: link({ once: true }) }); mergeLinkReports(dir, 'portable', { [CHAT]: rep });
    expect(readJ('_links.json').chats).toEqual({});
  });
  test('autre poste : garde où en est SA remise, oublie un fil détaché, repart de zéro sur un lien refait', () => {
    putLinks({ [CHAT]: link({ sessionId: 'sess-9', upTo: 7, n: 2 }), vieux: link() });
    expect(syncHubLinks(dir, 'portable', { [CHAT]: link({ note: 'consigne' }), ailleurs: link({ machine: 'maison' }) })).toBe(1);
    expect(readJ('_links.json').chats).toEqual({ [CHAT]: expect.objectContaining({ sessionId: 'sess-9', upTo: 7, n: 2, note: 'consigne' }) });
    syncHubLinks(dir, 'portable', { [CHAT]: link({ at: 900 }) });
    expect(readJ('_links.json').chats[CHAT]).toMatchObject({ sessionId: 'sess-1', upTo: 0, n: 0 });
  });
  test('autre poste : le fil est remis à sa session une seule fois, même une remise unique que le veilleur n’a pas encore retirée', async () => {
    const sent: string[] = [];
    vi.stubGlobal('fetch', async (u: string, o?: { body?: string }) => {
      if (u.endsWith('/api/state')) return new Response(JSON.stringify({ sessions: [{ sessionId: 'sess-1', pid: 101, status: 'idle' }] }));
      if (u.includes('/api/send?pid=101')) { sent.push(JSON.parse(o!.body!).text); return new Response('{"error":null}'); }
      throw new Error('appel inattendu : ' + u);
    });
    const ask = async (items: GraphItem[]): Promise<GraphAnswer> => ({ v: 1, me: { id: ME }, shares: [share()], results: items.map(() => ({ value: { value: [] } })), links: { [CHAT]: link({ once: true }) }, chats: { [CHAT]: chat } });
    const pass = (now: number) => runPass(dir, { ...defaultConfig, hub: 'bureau' }, { dryRun: false, now, hubAsk: ask, selfName: async () => 'portable' });
    expect(await pass(NOW)).toMatchObject({ links: { delivered: 1 }, errors: [] });
    expect(sent).toHaveLength(1); expect(sent[0]).toContain('peux-tu regarder');
    await pass(NOW + 2 * MIN);
    expect(sent).toHaveLength(1);
    expect(shareWaits(dir, NOW)).toMatchObject({ hub: 'bureau', links: { [CHAT]: { at: 500, n: 1, lastError: null } } });
  });
  test('veilleur ancien, sans fils dans sa réponse : ceux d’ici ne sont pas touchés', async () => {
    putLinks({ [CHAT]: link() });
    await runPass(dir, { ...defaultConfig, hub: 'bureau' }, { dryRun: false, now: NOW, selfName: async () => 'portable', hubAsk: async (i) => ({ v: 1, me: { id: ME }, shares: [], results: i.map(() => ({ value: {} })) }) });
    expect(Object.keys(readJ('_links.json').chats)).toEqual([CHAT]);
  });
});
