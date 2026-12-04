// Réponse selon le niveau de preuve : la session remet sa réponse au veilleur avec ce qu'elle a vérifié ; il l'envoie,
// la met en file (l'utilisateur peut la retenir) ou la laisse en brouillon. Dossiers temporaires, aucun appel réseau.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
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
  test('Teams refuse : rien n’est noté comme parti ; en file, le refus se voit', async () => {
    expect(await replySend(dir, { inbound: ic(), hub: null }, ask('constate'), NOW, 'r1', broken)).toEqual([1, expect.stringContaining('envoi refusé (403)')]);
    expect(loadReplies(dir, NOW)).toEqual([]);
    await replySend(dir, { inbound: ic(), hub: null }, ask('lu'), NOW, 'r2', post);
    expect(await flushReplies(dir, NOW + 600_000, broken)).toBe(0);
    expect(loadReplies(dir, NOW + 600_001)[0]).toMatchObject({ state: 'failed', error: '403' });
  });
});
