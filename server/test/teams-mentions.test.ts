// MENTIONS DANS UN CHAT DE GROUPE : un message sans mention (@) n'y notifie pas la personne comme le fait un chat 1:1.
// Partout où une session ou la page écrit dans un chat de groupe, la mention suit : relance, fil confié, réponse et
// récap de la page ; et le hook le dit à la session quand un message est parti sans.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import {
  MENTIONS_MAX, TOOL, defaultConversations, defaultInbound, isRoom, keepPeople, linkConversation, linkFollowUp, linkPrompt, mentionChat, mentionedBody, replyTargets,
  roomMentions, runLinks, saveRoom, sendChatReply, sendDigest, setOwner, unmentionedNote,
  type ConvChat, type ConvMsg, type ConvState, type LinkDeps, type RoomPerson,
} from '../src/teams-watcher.ts';

const T0 = Date.UTC(2026, 10, 20, 10, 0), MIN = 60_000, DAY = 86_400_000, NOW = T0 + 5 * MIN;
const SID = 'aaaaaaaa-1111-4222-8333-444444444444';
const GROUP = '19:abc@thread.v2', ONE = '19:11111111-aaaa-4bbb-8ccc-222222222222_33333333-aaaa-4bbb-8ccc-444444444444@unq.gbl.spaces';
const CAMILLE: RoomPerson = { id: '33333333-aaaa-4bbb-8ccc-444444444444', displayName: 'Camille Martin' };
const SACHA: RoomPerson = { id: '55555555-aaaa-4bbb-8ccc-666666666666', displayName: 'Sacha Petit' };
const msg = (id: string, at: number, o: Partial<ConvMsg> = {}): ConvMsg => ({ id, at, from: 'Camille Martin', who: 'other', text: `message ${id}`, ack: false, mention: false, quotesMe: false, named: false, question: false, ...o });
const mine = (id: string, at: number) => msg(id, at, { who: 'me', from: 'Alex Durand' });
const chatOf = (recent: ConvMsg[], o: Partial<ConvChat> = {}): ConvChat => {
  const last = recent.at(-1)!;
  return { label: 'Projet facture', type: 'group', webUrl: null, lastId: last.id, lastAt: last.at, lastFrom: last.from, who: last.who, excerpt: last.text, ack: false, mention: false, recent, recentFor: last.id, ...o };
};
const sent = (chatId: string, o: Record<string, unknown> = {}) => ({ session_id: SID, tool_name: TOOL, tool_input: { chatId, body: 'Une question ?', ...o }, tool_response: 'Message posted to chat.\nid: 1793084331324\n' });

describe('où une mention sert', () => {
  test('un chat de groupe : ni un 1:1, ni un chat de réunion', () => {
    expect(mentionChat(GROUP)).toBe(true);
    expect(mentionChat(ONE)).toBe(false);
    expect(mentionChat('19:meeting_abc@thread.v2')).toBe(false);
    expect(mentionChat('48:notes')).toBe(false);
  });
});

describe('le hook dit à la session qu’un message de groupe est parti sans mention', () => {
  test('sans mention : la note, avec le paramètre à passer quand ce poste sait qui ; sinon la commande qui le rend', () => {
    const known = unmentionedNote(sent(GROUP), [CAMILLE])!;
    expect(known).toContain('SANS mention');
    expect(known).toContain('Ne le renvoie pas');
    expect(known).toContain(`mentions [{"id":"${CAMILLE.id}","displayName":"Camille Martin"}]`);
    const unknown = unmentionedNote(sent(GROUP, { mentions: [] }), [])!;
    expect(unknown).toContain('relance « room »');
    expect(unknown).not.toContain('"displayName"');
  });
  test('rien à dire : mention faite, chat 1:1, chat de réunion, envoi raté, autre outil', () => {
    expect(unmentionedNote(sent(GROUP, { mentions: [CAMILLE] }), [CAMILLE])).toBeNull();
    expect(unmentionedNote(sent(ONE), [])).toBeNull();
    expect(unmentionedNote(sent('19:meeting_abc@thread.v2'), [])).toBeNull();
    expect(unmentionedNote({ ...sent(GROUP), tool_response: 'Error: forbidden' }, [])).toBeNull();
    expect(unmentionedNote({ ...sent(GROUP), tool_name: 'autre_outil' }, [])).toBeNull();
    expect(unmentionedNote(null, [])).toBeNull();
  });
  test('la commande « record » : la note part en contexte ajouté au résultat de l’outil, l’attente est enregistrée quand même', () => {
    const root = mkdtempSync(join(tmpdir(), 'tm-'));
    try {
      const waits = join(root, 'waits'); mkdirSync(waits);
      saveRoom(waits, { sessionId: SID, members: [CAMILLE.id], title: 'HD-111111 — Export' }, GROUP, 'HD-111111 — Export', NOW);
      keepPeople(waits, GROUP, [CAMILLE]);
      const cfg = join(root, 'config.json'); writeFileSync(cfg, JSON.stringify({ modules: { teams: { enabled: true } } }));
      const script = fileURLToPath(new URL('../src/teams-watcher.ts', import.meta.url));
      const run = (hook: unknown) => spawnSync(process.execPath, [script, 'record', '--config', cfg], { encoding: 'utf8', timeout: 30000, input: JSON.stringify(hook), env: { ...process.env, SD_TEAMS_WAITS_DIR: waits, USERPROFILE: root, HOME: root, CLAUDE_CODE_ENTRYPOINT: 'cli' } });
      const bare = run(sent(GROUP));
      expect(bare.status).toBe(0);
      const out = JSON.parse(bare.stdout) as { hookSpecificOutput: { hookEventName: string; additionalContext: string } };
      expect(out.hookSpecificOutput.hookEventName).toBe('PostToolUse');
      expect(out.hookSpecificOutput.additionalContext).toContain('Camille Martin');
      const ok = run(sent(GROUP, { mentions: [CAMILLE] }));
      expect(ok.status).toBe(0);
      expect(ok.stdout).toContain('attente open enregistrée');
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});

describe('fil confié : la session apprend qui mentionner', () => {
  let dir = '';
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'tm-')); setOwner('Alex Durand'); });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const put = (chats: Record<string, ConvChat>) => writeFileSync(join(dir, '_conversations.json'), JSON.stringify({ v: 1, since: T0 - DAY, at: NOW, chats } satisfies ConvState));
  const world = (people?: LinkDeps['people']) => {
    const texts: string[] = [], asked: string[] = [];
    const deps: LinkDeps = { sessions: async () => [{ sessionId: SID, pid: 42, status: 'idle' }], send: async (_pid, text) => { texts.push(text); return null; }, open: async (_sid, prompt) => { texts.push(prompt); return null; }, reopen: async () => null,
      ...(people ? { people: async (c) => { asked.push(c); return people(c); } } : {}) };
    return { deps, texts, asked };
  };
  const cfg = { inbound: { ...defaultInbound, cwd: 'C:\\travail' } };

  test('les deux textes portent la consigne quand on la leur donne, à la première remise seulement', () => {
    const hint = roomMentions([CAMILLE]), burst = [msg('1', T0)];
    expect(linkPrompt(GROUP, 'Projet', 'group', burst, undefined, {}, hint)).toContain('paramètre mentions');
    expect(linkPrompt(GROUP, 'Projet', 'group', burst)).not.toContain('mentions');
    expect(linkFollowUp(GROUP, 'Projet', 'group', burst, true, undefined, {}, hint)).toContain('paramètre mentions');
    expect(linkFollowUp(GROUP, 'Projet', 'group', burst, false, undefined, {}, hint)).not.toContain('mentions');
  });
  test('chat de groupe : première remise avec la consigne, la suite sans ; chat 1:1 : jamais, et personne n’est lu', async () => {
    put({ [GROUP]: chatOf([mine('0', T0 - 2 * MIN), msg('1', T0)]), c1: chatOf([msg('1', T0)], { type: 'oneOnOne' }) });
    linkConversation(dir, GROUP, SID, NOW);
    const w = world(async () => [CAMILLE]);
    await runLinks(dir, cfg, [], w.deps, { dryRun: false, now: NOW });
    expect(w.asked).toEqual([GROUP]);
    expect(w.texts).toHaveLength(1);
    expect(w.texts[0]).toContain(`mentions [{"id":"${CAMILLE.id}","displayName":"Camille Martin"}]`);
    put({ [GROUP]: chatOf([mine('0', T0 - 2 * MIN), msg('1', T0), msg('2', T0 + MIN)]) });
    await runLinks(dir, cfg, [], w.deps, { dryRun: false, now: T0 + 30 * MIN });
    expect(w.texts).toHaveLength(2);
    expect(w.texts[1]).not.toContain('mentions');
    expect(w.asked).toEqual([GROUP]);
  });
  test('membres illisibles, ou poste qui ne sait pas les lire : le fil est remis quand même, sans consigne', async () => {
    put({ [GROUP]: chatOf([msg('1', T0)]) });
    linkConversation(dir, GROUP, SID, NOW);
    const broken = world(async () => { throw new Error('Graph 403'); });
    expect((await runLinks(dir, cfg, [], broken.deps, { dryRun: false, now: NOW })).delivered).toBe(1);
    expect(broken.texts[0]).not.toContain('mentions');
  });
});

describe('réponse et récap de la page dans un chat de groupe', () => {
  let dir = '';
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'tm-')); setOwner('Alex Durand'); });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const put = (chats: Record<string, ConvChat>) => writeFileSync(join(dir, '_conversations.json'), JSON.stringify({ v: 1, since: T0 - DAY, at: NOW, chats } satisfies ConvState));
  const on = { conversations: { ...defaultConversations, enabled: true, reply: true } };
  const poster = () => { const posts: { path: string; body: { body: { content: string }; mentions?: unknown[] } }[] = []; return { posts, post: async (path: string, body: unknown) => { posts.push({ path, body: body as never }); return { id: '5000', createdDateTime: new Date(T0 + 2 * MIN).toISOString() }; } }; };

  test('le corps Graph : une balise <at> par personne en tête, et la liste qui les nomme ; sans personne, le corps seul', () => {
    expect(mentionedBody('oui', [])).toEqual({ body: { contentType: 'html', content: 'oui' } });
    const one = mentionedBody('oui', [{ ...CAMILLE, displayName: 'Camille <Martin>' }]);
    expect(one.body.content).toBe('<at id="0">Camille &lt;Martin&gt;</at> oui');
    expect(one.mentions).toEqual([{ id: 0, mentionText: 'Camille <Martin>', mentioned: { user: { id: CAMILLE.id, displayName: 'Camille <Martin>', userIdentityType: 'aadUser' } } }]);
    expect(mentionedBody('<ol><li>a</li></ol>', [CAMILLE, SACHA], true).body.content).toBe('<p><at id="0">Camille Martin</at> <at id="1">Sacha Petit</at></p><ol><li>a</li></ol>');
  });
  test('à qui s’adresse la réponse : ceux qui ont écrit depuis son dernier message ; personne → tout le fil d’une session, sinon personne', () => {
    const both = [CAMILLE, SACHA];
    expect(replyTargets([msg('1', T0, { from: 'Sacha Petit' }), mine('2', T0 + 1), msg('3', T0 + 2)], both, false)).toEqual([CAMILLE]);
    expect(replyTargets([msg('1', T0), msg('2', T0 + 1, { from: 'Sacha Petit' })], both, false)).toEqual(both);
    expect(replyTargets([msg('1', T0), mine('2', T0 + 1)], both, false)).toEqual([]);
    expect(replyTargets([msg('1', T0), mine('2', T0 + 1)], both, true)).toEqual(both);
    expect(replyTargets(undefined, both, true)).toEqual(both);
    expect(replyTargets([msg('1', T0, { from: 'Inconnu' })], both, false)).toEqual([]);
    const many = Array.from({ length: MENTIONS_MAX + 2 }, (_, i): RoomPerson => ({ id: `${String(i).padStart(8, '0')}-aaaa-4bbb-8ccc-444444444444`, displayName: `P${i}` }));
    expect(replyTargets([], many, true)).toHaveLength(MENTIONS_MAX);
  });
  test('« Répondre » dans un chat de groupe : la personne à qui il répond est mentionnée ; dans un 1:1, rien ne change et personne n’est lu', async () => {
    put({ [GROUP]: chatOf([msg('1', T0)]), c1: chatOf([msg('1', T0)], { type: 'oneOnOne' }) });
    const p = poster(), asked: string[] = [], people = async (c: string) => { asked.push(c); return [CAMILLE, SACHA]; };
    expect(await sendChatReply(dir, on, GROUP, 'oui', NOW, p.post, people)).toBeNull();
    expect(p.posts[0]!.body.body.content).toBe('<at id="0">Camille Martin</at> oui');
    expect(p.posts[0]!.body.mentions).toHaveLength(1);
    expect(await sendChatReply(dir, on, 'c1', 'oui', NOW, p.post, people)).toBeNull();
    expect(p.posts[1]!.body).toEqual({ body: { contentType: 'html', content: 'oui' } });
    expect(asked).toEqual([GROUP]);
  });
  test('Teams refuse le message avec mention (400) : le même message part sans ; un autre refus remonte', async () => {
    put({ [GROUP]: chatOf([msg('1', T0)]) });
    const bodies: { mentions?: unknown[] }[] = [];
    const picky = async (_path: string, body: unknown) => { bodies.push(body as { mentions?: unknown[] }); if ((body as { mentions?: unknown[] }).mentions) throw Object.assign(new Error('Graph 400'), { status: 400 }); return { id: '5000' }; };
    expect(await sendChatReply(dir, on, GROUP, 'oui', NOW, picky, async () => [CAMILLE])).toBeNull();
    expect(bodies.map((b) => !!b.mentions)).toEqual([true, false]);
    const refused = async () => { throw Object.assign(new Error('Graph 403'), { status: 403 }); };
    expect(await sendChatReply(dir, on, GROUP, 'oui', NOW, refused, async () => [CAMILLE])).toBe('envoi refusé : Graph 403');
  });
  test('le fil d’une session est reconnu : la réponse qui ouvre l’échange y mentionne tout le monde', async () => {
    expect(isRoom(dir, GROUP)).toBe(false);
    saveRoom(dir, { sessionId: SID, members: [CAMILLE.id], title: 'HD-111111 — Export' }, GROUP, 'HD-111111 — Export', NOW);
    saveRoom(dir, { sessionId: SID, members: [SACHA.id], title: 'x' }, ONE, 'x', NOW, true);
    expect(isRoom(dir, GROUP)).toBe(true);
    expect(isRoom(dir, ONE)).toBe(false);
    put({ [GROUP]: chatOf([mine('1', T0)]) });
    const p = poster();
    expect(await sendChatReply(dir, on, GROUP, 'alors ?', NOW, p.post, async () => [CAMILLE])).toBeNull();
    expect(p.posts[0]!.body.mentions).toHaveLength(1);
  });
  test('récap sans récap ouvert : refusé avant toute lecture des membres', async () => {
    const asked: string[] = [];
    expect(await sendDigest(dir, { digest: { enabled: true, min: 2 }, calendar: undefined as never }, GROUP, {}, NOW, async () => ({ id: '1' }), async (c) => { asked.push(c); return [CAMILLE]; })).toMatch(/introuvable/);
    expect(asked).toEqual([]);
  });
});
