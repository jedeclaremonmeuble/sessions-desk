// Réponse à un message de la boîte « Prompt rapide » : le chat est suivi à l'envoi (followReply), la réponse du collègue
// est reconnue dans la vue par conversation (repliesDue) et annoncée une fois par un toast (TeamsHttp.replies), dont le
// clic ouvre l'écran des conversations. Ni veilleur ni Graph : tout est remplacé.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { KINDS } from '../src/events.ts';
import { TeamsHttp } from '../src/teams-http.ts';
import { REPLY_FOLLOW_MAX, REPLY_FOLLOW_MS, defaultConversations, followReply, repliesDue, replyFollowFile, sendDirect } from '../src/teams-watcher.ts';
import { toastLaunch } from '../src/watch.ts';

const root = mkdtempSync(join(tmpdir(), 'sd-reply-toast-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const NOW = Date.UTC(2026, 10, 20, 9, 0), C1 = '19:un@unq.gbl.spaces', C2 = '19:deux@unq.gbl.spaces';
const chat = (who: string, lastAt: number, excerpt = 'oui, demain matin', lastFrom: string | null = 'Camille Martin') =>
  ({ label: 'Camille Martin', type: 'oneOnOne', webUrl: null, lastId: '1', lastAt, lastFrom, who, excerpt, ack: false, mention: false, seenAt: 0 });
const follow = (dir: string) => JSON.parse(readFileSync(replyFollowFile(dir), 'utf8'));

describe('followReply', () => {
  test('le chat est noté avec le nom du destinataire ; un second envoi remplace le premier ; un id douteux est ignoré', () => {
    const dir = mkdtempSync(join(root, 'd-'));
    followReply(dir, 'pas-un-chat', 'X', NOW);
    expect(existsSync(replyFollowFile(dir))).toBe(false);
    followReply(dir, C1, '  Camille   Martin ', NOW);
    followReply(dir, C1, 'Camille Martin', NOW + 1000);
    expect(follow(dir)).toEqual({ v: 1, chats: { [C1]: { at: NOW + 1000, label: 'Camille Martin' } } });
  });
  test('seuls les plus récents sont gardés', () => {
    const dir = mkdtempSync(join(root, 'd-'));
    for (let i = 0; i < REPLY_FOLLOW_MAX + 2; i++) followReply(dir, `19:c${i}@unq.gbl.spaces`, `P${i}`, NOW + i);
    const ids = Object.keys(follow(dir).chats);
    expect(ids).toHaveLength(REPLY_FOLLOW_MAX);
    expect(ids).not.toContain('19:c0@unq.gbl.spaces'); expect(ids).toContain(`19:c${REPLY_FOLLOW_MAX + 1}@unq.gbl.spaces`);
  });
});

describe('repliesDue', () => {
  const f = { v: 1 as const, chats: { [C1]: { at: NOW, label: 'Camille Martin' } } };
  test('le collègue a écrit après le message parti : annoncé, et le chat n’est plus suivi', () => {
    const r = repliesDue(f, { chats: { [C1]: chat('other', NOW + 60_000) } } as never, NOW + 120_000);
    expect(r).toEqual({ due: [{ chatId: C1, label: 'Camille Martin', from: 'Camille Martin', excerpt: 'oui, demain matin' }], keep: { v: 1, chats: {} }, changed: true });
  });
  test('toujours attendu : dernier mot à l’utilisateur ou à une application, message du collègue antérieur, chat pas encore lu', () => {
    for (const conv of [{ chats: { [C1]: chat('me', NOW + 60_000) } }, { chats: { [C1]: chat('app', NOW + 60_000) } }, { chats: { [C1]: chat('other', NOW - 1) } }, { chats: {} }, null, undefined])
      expect(repliesDue(f, conv as never, NOW + 120_000)).toEqual({ due: [], keep: f, changed: false });
  });
  test('abandonné après sept jours, sans annonce ; sans nom d’expéditeur, celui du destinataire ; rien de suivi : rien', () => {
    expect(repliesDue(f, { chats: { [C1]: chat('other', NOW + 60_000) } } as never, NOW + REPLY_FOLLOW_MS + 1)).toEqual({ due: [], keep: { v: 1, chats: {} }, changed: true });
    expect(repliesDue(f, { chats: { [C1]: { ...chat('other', NOW + 1, 'ok', null), label: null } } } as never, NOW + 2).due[0]).toMatchObject({ from: 'Camille Martin', excerpt: 'ok' });
    for (const v of [null, undefined, { v: 1, chats: {} }]) expect(repliesDue(v as never, { chats: {} } as never, NOW)).toEqual({ due: [], keep: { v: 1, chats: {} }, changed: false });
  });
});

describe('sendDirect : suivi demandé par la boîte', () => {
  const cfg = { conversations: { ...defaultConversations, enabled: true, reply: true }, rooms: { enabled: true } } as never;
  const open = async () => ({ id: C1 }), post = async () => ({ id: '5000', createdDateTime: new Date(NOW).toISOString() });
  test('avec `follow`, le chat ouvert est suivi depuis l’heure du message ; sans, rien n’est noté ; envoi refusé : rien non plus', async () => {
    const dir = mkdtempSync(join(root, 'd-')), a = { to: 'camille.martin@example.com', text: 'Bonjour' };
    expect(await sendDirect(dir, cfg, a, NOW + 5000, '11111111-1111-1111-1111-111111111111', open, post)).toBeNull();
    expect(existsSync(replyFollowFile(dir))).toBe(false);
    expect(await sendDirect(dir, cfg, { ...a, follow: 'Camille Martin' }, NOW + 5000, '11111111-1111-1111-1111-111111111111', open, async () => { throw new Error('Graph 403'); })).toMatch(/envoi refusé/);
    expect(existsSync(replyFollowFile(dir))).toBe(false);
    expect(await sendDirect(dir, cfg, { ...a, follow: 'Camille Martin' }, NOW + 5000, '11111111-1111-1111-1111-111111111111', open, post)).toBeNull();
    expect(follow(dir)).toEqual({ v: 1, chats: { [C1]: { at: NOW, label: 'Camille Martin' } } });
  });
});

describe('TeamsHttp : suivi posé à l’envoi, toast à la réponse', () => {
  function make(primary = true, on = true) {
    const dir = mkdtempSync(join(root, 'd-')), notes: unknown[][] = [], runs: [string[], string][] = [];
    const t = new TeamsHttp({ dir: () => dir, on: () => on, primary, claude: join(dir, 'claude'), configFile: join(dir, 'config.json'), folders: async () => [], changed: () => undefined,
      notify: (...a) => { notes.push(a); }, run: async (args, text) => { runs.push([args, text]); return null; } });
    return { t, dir, notes, runs };
  }
  test('message direct : le nom du destinataire est remis au veilleur, qui pose le suivi ; sans `follow`, la demande d’avant', async () => {
    const { t, runs } = make();
    await t.direct(JSON.stringify({ to: 'camille.martin@example.com', text: 'Bonjour', follow: ' Camille  Martin ' }));
    await t.direct(JSON.stringify({ to: 'camille.martin@example.com', text: 'Bonjour' }));
    expect(runs.map((r) => JSON.parse(r[1]))).toEqual([{ to: 'camille.martin@example.com', text: 'Bonjour', follow: 'Camille Martin' }, { to: 'camille.martin@example.com', text: 'Bonjour' }]);
  });
  test('réponse dans un chat connu : suivie quand la boîte le demande, pas depuis l’écran des conversations', async () => {
    const { t, dir } = make();
    await t.handle('/api/teams-reply', new URLSearchParams(), async () => ({ chatId: C2, text: 'Bonjour' }));
    expect(existsSync(replyFollowFile(dir))).toBe(false);
    await t.handle('/api/teams-reply', new URLSearchParams(), async () => ({ chatId: C1, text: 'Bonjour', follow: 'Camille Martin' }));
    expect(Object.keys(follow(dir).chats)).toEqual([C1]);
    expect(follow(dir).chats[C1].label).toBe('Camille Martin');
  });
  test('le collègue répond : un toast, une seule fois, puis plus rien n’est suivi ; ni sur un serveur à côté, ni module éteint', async () => {
    const { t, dir, notes } = make();
    t.replies(NOW); expect(notes).toEqual([]);
    followReply(dir, C1, 'Camille Martin', NOW);
    writeFileSync(join(dir, '_conversations.json'), JSON.stringify({ v: 1, at: NOW, since: 0, chats: { [C1]: chat('me', NOW) } }));
    t.replies(NOW + 1000); expect(notes).toEqual([]);
    await new Promise((r) => setTimeout(r, 20));
    writeFileSync(join(dir, '_conversations.json'), JSON.stringify({ v: 1, at: NOW + 120_000, since: 0, chats: { [C1]: chat('other', NOW + 60_000) } }));
    for (const other of [make(false), make(true, false)]) {
      followReply(other.dir, C1, 'Camille Martin', NOW);
      writeFileSync(join(other.dir, '_conversations.json'), JSON.stringify({ v: 1, at: NOW, since: 0, chats: { [C1]: chat('other', NOW + 60_000) } }));
      other.t.replies(NOW + 120_000); expect(other.notes).toEqual([]);
    }
    t.replies(NOW + 120_000); t.replies(NOW + 122_000);
    expect(notes).toEqual([['💬 Camille Martin a répondu', 'oui, demain matin', 'reply']]);
    expect(existsSync(replyFollowFile(dir))).toBe(false);
  });
});

describe('notification « reply »', () => {
  test('une sorte d’événement à part, dont le toast ouvre l’écran des conversations', () => {
    expect(KINDS).toContain('reply');
    expect(toastLaunch('http://localhost:8831/', 'reply', { sessionId: null, pid: 0 })).toBe('http://localhost:8831/?view=chats');
  });
});
