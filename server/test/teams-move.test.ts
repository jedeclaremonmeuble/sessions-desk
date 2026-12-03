// Passation de contexte côté Teams (teams-watcher.ts, moveSession) : ce qui tenait à l'ancienne session suit la neuve —
// fils confiés, attentes, demandes entrantes, validations métier — et une passe en cours ne le ramène pas en arrière.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import {
  appendValEvent, defaultInbound, linkConversation, loadEvidence, loadValEvents, loadWaits, MOVE_REPLAY_MS, moveSession, replayMoves, sessionChats, runLinks, saveEvidence, saveWait,
  setOwner, validationsDir, type ConvChat, type ConvMsg, type ConvState, type InboundState, type LinkDeps, type LinkState, type Summary, type ValEvent, type Wait,
} from '../src/teams-watcher.ts';

const T0 = Date.UTC(2026, 10, 20, 10, 0), MIN = 60_000, DAY = 86_400_000, NOW = T0 + 5 * MIN;
const OLD = 'aaaaaaaa-1111-4222-8333-444444444444', NEW = 'bbbbbbbb-1111-4222-8333-444444444444', THIRD = 'cccccccc-1111-4222-8333-444444444444', OTHER = 'dddddddd-1111-4222-8333-444444444444';
const msg = (id: string, at: number, o: Partial<ConvMsg> = {}): ConvMsg => ({ id, at, from: 'Camille MARTIN', who: 'other', text: `message ${id}`, ack: false, mention: false, quotesMe: false, named: false, question: false, ...o });
const chatOf = (recent: ConvMsg[]): ConvChat => {
  const last = recent.at(-1)!;
  return { label: 'Projet facture', type: 'group', webUrl: null, lastId: last.id, lastAt: last.at, lastFrom: last.from, who: last.who, excerpt: last.text, ack: false, mention: false, recent, recentFor: last.id };
};
const wait = (o: Partial<Wait> = {}): Wait => ({ v: 1, sessionId: OLD, chatId: 'c1', messageId: '1700000000001', sentAt: T0, excerpt: 'une question', cwd: null, status: 'open', ...o });
const event = (o: Partial<ValEvent> = {}): ValEvent => ({ v: 1, evt: 'e1', kind: 'expect', at: T0, sessionId: OLD, q: 'Q1', question: 'On garde la règle ?', to: 'Camille MARTIN', recordedBy: 'session', ...o });

describe('moveSession', () => {
  let root = '', dir = '';
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'tm-')); dir = join(root, 'teams-waits'); mkdirSync(dir); setOwner('Alex Durand'); });
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  const put = (chats: Record<string, ConvChat>) => writeFileSync(join(dir, '_conversations.json'), JSON.stringify({ v: 1, since: T0 - DAY, at: NOW, chats } satisfies ConvState));
  const links = () => JSON.parse(readFileSync(join(dir, '_links.json'), 'utf8')) as LinkState;
  const summary = () => JSON.parse(readFileSync(join(dir, '_summary.json'), 'utf8')) as Summary;

  test('fil confié : il suit la session neuve, qui reçoit la suite sans que l’ancienne soit rouverte', async () => {
    put({ c1: chatOf([msg('1', T0)]), c2: chatOf([msg('9', T0)]) });
    linkConversation(dir, 'c1', OLD, NOW, { fromNow: true });
    linkConversation(dir, 'c2', OTHER, NOW, { fromNow: true });
    writeFileSync(join(dir, '_links.json'), JSON.stringify({ v: 1, chats: { ...links().chats, c1: { ...links().chats.c1!, lastError: 'réouverture en cours', reopenedAt: NOW } } }));
    expect(moveSession(dir, OLD, NEW, NOW)).toMatchObject({ links: 1 });
    expect(links().chats.c1).toMatchObject({ sessionId: NEW, upTo: T0, n: 1, lastError: null });
    expect(links().chats.c1!.reopenedAt).toBeUndefined();
    expect(links().chats.c2).toMatchObject({ sessionId: OTHER });
    // Un message arrive : l'ancienne est fermée, la neuve est ouverte.
    put({ c1: chatOf([msg('1', T0), msg('2', NOW + MIN)]), c2: chatOf([msg('9', T0)]) });
    const sent: { pid: string | number; text: string }[] = [], reopened: string[] = [];
    const deps: LinkDeps = { sessions: async () => [{ sessionId: NEW, pid: 77, status: 'idle' }], send: async (pid, text) => { sent.push({ pid, text }); return null; }, open: async () => null, reopen: async (sid) => { reopened.push(sid); return null; } };
    expect(await runLinks(dir, { inbound: defaultInbound }, [], deps, { dryRun: false, now: NOW + 5 * MIN })).toMatchObject({ delivered: 1 });
    expect(reopened).toEqual([]);
    expect(sent).toHaveLength(1); expect(sent[0]).toMatchObject({ pid: 77 }); expect(sent[0]!.text).toContain('« message 2 »');
  });

  test('attentes : toutes celles de la session changent de fichier, réouvertures oubliées ; celles des autres restent', () => {
    saveWait(dir, wait({ lastError: 'session fermée', reopens: 2, reopenedAt: NOW }));
    saveWait(dir, wait({ messageId: '1700000000002', status: 'injected', injectedAt: T0 + MIN }));
    saveWait(dir, wait({ sessionId: OTHER, messageId: '1700000000003' }));
    expect(moveSession(dir, OLD, NEW, NOW)).toMatchObject({ waits: 2 });
    const all = loadWaits(dir);
    expect(all.filter((w) => w.sessionId === NEW).map((w) => w.messageId).sort()).toEqual(['1700000000001', '1700000000002']);
    expect(all.filter((w) => w.sessionId === OLD)).toEqual([]);
    expect(all.filter((w) => w.sessionId === OTHER)).toHaveLength(1);
    const open = all.find((w) => w.messageId === '1700000000001')!;
    expect(open).toMatchObject({ status: 'open', lastError: null }); expect(open.reopens).toBeUndefined(); expect(open.reopenedAt).toBeUndefined();
    expect(readdirSync(dir).filter((n) => n.startsWith(OLD))).toEqual([]);
    // Le résumé que lit le serveur montre l'attente sous la session neuve.
    expect(Object.keys(summary().sessions)).toEqual(expect.arrayContaining([NEW]));
    expect(summary().sessions[OLD]).toBeUndefined();
  });

  test('demande entrante : la suite du fil va à la session neuve', () => {
    writeFileSync(join(dir, '_inbound.json'), JSON.stringify({ v: 1, since: T0, opened: [], chats: { c1: { handledAt: T0, sessionId: OLD, openedAt: T0, lastError: 'session busy' }, c2: { handledAt: T0, sessionId: OTHER, openedAt: T0 } } } satisfies InboundState));
    expect(moveSession(dir, OLD, NEW, NOW)).toMatchObject({ inbound: 1 });
    const st = JSON.parse(readFileSync(join(dir, '_inbound.json'), 'utf8')) as InboundState;
    expect(st.chats.c1).toMatchObject({ sessionId: NEW, openedAt: T0, lastError: null });
    expect(st.chats.c2).toMatchObject({ sessionId: OTHER });
  });

  test('validations : questions attendues, décisions, preuves et recopies passent à la session neuve, une seule fois', () => {
    const vdir = validationsDir(dir);
    appendValEvent(vdir, event());
    appendValEvent(vdir, event({ evt: 'e2', kind: 'answer', q: 'Q2', decision: 'valide', validator: 'Camille MARTIN', channel: 'relayed', at: T0 + MIN }));
    saveEvidence(vdir, OLD, 'teams', 'c1', [{ id: '1700000000009', at: T0, from: 'Camille MARTIN', text: 'oui', files: [] }]);
    writeFileSync(join(vdir, `${OLD}.exports.json`), JSON.stringify({ e2: { at: T0, ok: true, ticket: 'HD-111111', tries: 1 } }));
    // La session neuve a déjà noté quelque chose de son côté.
    appendValEvent(vdir, event({ evt: 'e3', sessionId: NEW, q: 'Q3', at: T0 + 2 * MIN }));
    expect(moveSession(dir, OLD, NEW, NOW)).toMatchObject({ validations: 2 });
    expect(loadValEvents(vdir, NEW).map((e) => [e.evt, e.sessionId])).toEqual([['e1', NEW], ['e2', NEW], ['e3', NEW]]);
    expect(loadValEvents(vdir, OLD)).toEqual([]);
    expect(loadEvidence(vdir, NEW).map((e) => e.messageId)).toEqual(['1700000000009']);
    expect(JSON.parse(readFileSync(join(vdir, `${NEW}.exports.json`), 'utf8'))).toMatchObject({ e2: { ok: true } });
    expect(readdirSync(vdir).filter((n) => n.startsWith(OLD))).toEqual([]);
    expect(summary().validations?.[NEW]).toMatchObject({ total: 3, expected: 2, settled: 1 });
    expect(summary().validations?.[OLD]).toBeUndefined();
    // Rejoué : rien en double.
    expect(replayMoves(dir, NOW + MIN)).toBe(0);
    expect(loadValEvents(vdir, NEW)).toHaveLength(3);
  });

  test('sujet détaché : seuls les fils nommés suivent — lien, attentes, demande entrante, questions de ces fils', () => {
    put({ c1: chatOf([msg('1', T0)]), c2: chatOf([msg('9', T0)]) });
    linkConversation(dir, 'c1', OLD, NOW, { fromNow: true });
    linkConversation(dir, 'c2', OLD, NOW, { fromNow: true });
    saveWait(dir, wait());
    saveWait(dir, wait({ chatId: 'c2', messageId: '1700000000002' }));
    writeFileSync(join(dir, '_inbound.json'), JSON.stringify({ v: 1, since: T0, opened: [], chats: { c1: { handledAt: T0, sessionId: OLD, openedAt: T0 }, c2: { handledAt: T0, sessionId: OLD, openedAt: T0 } } } satisfies InboundState));
    const vdir = validationsDir(dir);
    appendValEvent(vdir, event({ chat: 'c1' }));                                   // Q1, posée dans c1
    appendValEvent(vdir, event({ evt: 'e2', kind: 'answer', decision: 'valide', validator: 'Camille MARTIN', channel: 'relayed', at: T0 + MIN }));   // Q1 tranchée de vive voix : suit sa question
    appendValEvent(vdir, event({ evt: 'e3', q: 'Q2', chat: 'c2' }));               // Q2, posée dans c2 : reste
    appendValEvent(vdir, event({ evt: 'e4', q: 'Q3' }));                           // Q3, sans fil : reste
    appendValEvent(vdir, event({ evt: 'e5', kind: 'withdraw', q: 'Q1', refs: ['e2'], at: T0 + 2 * MIN }));
    saveEvidence(vdir, OLD, 'teams', 'c1', [{ id: '1700000000009', at: T0, from: 'Camille MARTIN', text: 'oui', files: [] }]);
    saveEvidence(vdir, OLD, 'teams', 'c2', [{ id: '1700000000010', at: T0, from: 'Camille MARTIN', text: 'non', files: [] }]);
    // Ce que la boîte de la page propose : les deux fils, avec ce qu'ils sont pour la session.
    expect(sessionChats(dir, OLD).map((c) => [c.chatId, c.label, c.what.sort().join()])).toEqual([['c1', 'Projet facture', 'inbound,link,question,wait'], ['c2', 'Projet facture', 'inbound,link,question,wait']]);
    expect(sessionChats(dir, OTHER)).toEqual([]);
    expect(moveSession(dir, OLD, NEW, NOW, ['c1'])).toEqual({ links: 1, waits: 1, inbound: 1, validations: 3 });
    expect([links().chats.c1!.sessionId, links().chats.c2!.sessionId]).toEqual([NEW, OLD]);
    expect(loadWaits(dir).map((w) => [w.chatId, w.sessionId]).sort()).toEqual([['c1', NEW], ['c2', OLD]]);
    const inb = JSON.parse(readFileSync(join(dir, '_inbound.json'), 'utf8')) as InboundState;
    expect([inb.chats.c1!.sessionId, inb.chats.c2!.sessionId]).toEqual([NEW, OLD]);
    expect(loadValEvents(vdir, NEW).map((e) => e.evt).sort()).toEqual(['e1', 'e2', 'e5']);
    expect(loadValEvents(vdir, OLD).map((e) => e.evt).sort()).toEqual(['e3', 'e4']);
    expect(loadEvidence(vdir, NEW).map((e) => e.messageId)).toEqual(['1700000000009']);
    expect(loadEvidence(vdir, OLD).map((e) => e.messageId)).toEqual(['1700000000010']);
    // Une passe partie avant réécrit l'état d'avant : le rejeu ne reprend que ce fil, jamais toute la session.
    writeFileSync(join(dir, '_links.json'), JSON.stringify({ v: 1, chats: { c1: { ...links().chats.c1!, sessionId: OLD }, c2: links().chats.c2! } }));
    expect(replayMoves(dir, NOW + MIN)).toBe(1);
    expect([links().chats.c1!.sessionId, links().chats.c2!.sessionId]).toEqual([NEW, OLD]);
    expect(loadValEvents(vdir, OLD).map((e) => e.evt).sort()).toEqual(['e3', 'e4']);
  });

  test('sujet détaché : une liste de fils vide ou illisible est refusée, jamais prise pour « tout »', () => {
    saveWait(dir, wait());
    for (const bad of [[], ['c1', 'a b'], ['x'.repeat(300)]]) expect(typeof moveSession(dir, OLD, NEW, NOW, bad)).toBe('string');
    expect(loadWaits(dir).map((w) => w.sessionId)).toEqual([OLD]);
    expect(existsSync(join(dir, '_moved.json'))).toBe(false);
    // Journal abîmé (chats illisible) : le déplacement est ignoré au rejeu.
    writeFileSync(join(dir, '_moved.json'), JSON.stringify({ v: 1, moves: [{ from: OLD, to: NEW, at: NOW, chats: 'c1' }] }));
    expect(replayMoves(dir, NOW + MIN)).toBe(0);
    expect(loadWaits(dir).map((w) => w.sessionId)).toEqual([OLD]);
  });

  test('une passe en cours a réécrit l’état d’avant : la passe suivante le reprend, pendant 10 min seulement', () => {
    put({ c1: chatOf([msg('1', T0)]) });
    linkConversation(dir, 'c1', OLD, NOW, { fromNow: true });
    const before = readFileSync(join(dir, '_links.json'), 'utf8');
    expect(moveSession(dir, OLD, NEW, NOW)).toMatchObject({ links: 1 });
    writeFileSync(join(dir, '_links.json'), before);   // la passe partie avant la passation écrit ce qu'elle avait lu
    expect(replayMoves(dir, NOW + 2 * MIN)).toBe(1);
    expect(links().chats.c1).toMatchObject({ sessionId: NEW });
    // Passé le délai, l'ancienne session restée ouverte garde ce qui se rattache à elle ; le journal est oublié.
    writeFileSync(join(dir, '_links.json'), before);
    expect(replayMoves(dir, NOW + MOVE_REPLAY_MS + MIN)).toBe(0);
    expect(links().chats.c1).toMatchObject({ sessionId: OLD });
    expect(existsSync(join(dir, '_moved.json'))).toBe(false);
  });

  test('deux passations de suite (A → B puis B → C) : tout finit chez la dernière', () => {
    saveWait(dir, wait());
    moveSession(dir, OLD, NEW, NOW);
    moveSession(dir, NEW, THIRD, NOW + MIN);
    saveWait(dir, wait({ messageId: '1700000000005' }));   // revenue sous la première par une passe en cours
    expect(replayMoves(dir, NOW + 2 * MIN)).toBe(2);
    expect(loadWaits(dir).map((w) => w.sessionId)).toEqual([THIRD, THIRD]);
  });

  test('identifiant invalide : refusé ; veilleur jamais lancé sur ce poste : rien à faire, rien de créé', () => {
    expect(moveSession(dir, OLD, 'pas un id !', NOW)).toBe('identifiant de session invalide');
    expect(moveSession(dir, OLD, OLD, NOW)).toBe('identifiant de session invalide');
    const none = join(root, 'absent');
    expect(moveSession(none, OLD, NEW, NOW)).toEqual({ links: 0, waits: 0, inbound: 0, validations: 0 });
    expect(existsSync(none)).toBe(false);
  });
});
