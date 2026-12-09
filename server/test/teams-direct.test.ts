// Message direct de la boîte « Prompt rapide » (sendDirect, teams-watcher.ts) : le chat 1:1 demandé à Graph par
// l'adresse de connexion, puis le message posté au nom de l'utilisateur. Graph est remplacé : rien ne part.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { conversationsView, defaultConversations, sendDirect } from '../src/teams-watcher.ts';

const root = mkdtempSync(join(tmpdir(), 'sd-teams-direct-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const ME = '11111111-1111-1111-1111-111111111111', NOW = Date.UTC(2026, 10, 20, 9, 0);
const cfgOf = (conv: Record<string, unknown> = { enabled: true, reply: true }, rooms: Record<string, unknown> = { enabled: true }) =>
  ({ conversations: { ...defaultConversations, ...conv }, rooms }) as never;
function graph(chatId: string | null = '19:direct@unq.gbl.spaces') {
  const calls: { via: string; path: string; body: unknown }[] = [];
  const open = async (path: string, body: unknown) => { calls.push({ via: 'open', path, body }); return chatId ? { id: chatId } : {}; };
  const post = async (path: string, body: unknown) => { calls.push({ via: 'post', path, body }); return { id: '5000', createdDateTime: new Date(NOW).toISOString() }; };
  return { calls, open, post };
}

describe('sendDirect', () => {
  test('éteint tant que la réponse depuis la page ou l’ouverture d’un chat ne sont pas allumées', async () => {
    const g = graph(), dir = mkdtempSync(join(root, 'd-')), a = { to: 'camille.martin@example.com', text: 'Bonjour' };
    expect(await sendDirect(dir, cfgOf({ enabled: true, reply: false }), a, NOW, ME, g.open, g.post)).toMatch(/réponse depuis la page éteinte/);
    expect(await sendDirect(dir, cfgOf({ enabled: false, reply: true }), a, NOW, ME, g.open, g.post)).toMatch(/réponse depuis la page éteinte/);
    expect(await sendDirect(dir, cfgOf(undefined, { enabled: false }), a, NOW, ME, g.open, g.post)).toMatch(/ouverture d'un chat éteinte/);
    expect(g.calls).toEqual([]);
  });
  test('refus avant tout appel : destinataire qui n’est pas une adresse, message vide ou trop long, compte inconnu, soi-même', async () => {
    const g = graph(), dir = mkdtempSync(join(root, 'd-')), cfg = cfgOf();
    expect(await sendDirect(dir, cfg, { to: 'Camille Martin', text: 'x' }, NOW, ME, g.open, g.post)).toMatch(/ni un id Entra ni une adresse de connexion/);
    expect(await sendDirect(dir, cfg, { to: 'camille.martin@example.com', text: '  ' }, NOW, ME, g.open, g.post)).toBe('message vide');
    expect(await sendDirect(dir, cfg, { to: 'camille.martin@example.com', text: 'x'.repeat(8001) }, NOW, ME, g.open, g.post)).toMatch(/trop long/);
    expect(await sendDirect(dir, cfg, { to: 'camille.martin@example.com', text: 'x' }, NOW, null, g.open, g.post)).toMatch(/_me\.json absent/);
    expect(await sendDirect(dir, cfg, { to: ME.toUpperCase(), text: 'x' }, NOW, ME, g.open, g.post)).toMatch(/c'est toi/);
    expect(g.calls).toEqual([]);
  });
  test('le chat 1:1 est demandé avec les deux comptes, puis le texte échappé y est posté', async () => {
    const g = graph(), dir = mkdtempSync(join(root, 'd-'));
    expect(await sendDirect(dir, cfgOf(), { to: ' Camille.Martin@Example.com ', text: 'Bonjour Camille,\nok pour <demain> ?' }, NOW, ME, g.open, g.post)).toBeNull();
    expect(g.calls.map((c) => [c.via, c.path])).toEqual([['open', '/chats'], ['post', '/chats/19%3Adirect%40unq.gbl.spaces/messages']]);
    expect(g.calls[0]!.body).toMatchObject({ chatType: 'oneOnOne' });
    const members = JSON.stringify(g.calls[0]!.body);
    expect(members).toContain(`users('${ME}')`); expect(members).toContain("users('camille.martin@example.com')");
    expect(g.calls[1]!.body).toEqual({ body: { contentType: 'html', content: 'Bonjour Camille,<br>ok pour &lt;demain&gt; ?' } });
  });
  test('chat déjà connu de la vue par conversation : le dernier mot devient le sien', async () => {
    const g = graph('c1'), dir = mkdtempSync(join(root, 'd-'));
    const chat = { label: 'Camille Martin', type: 'oneOnOne', webUrl: null, lastId: '1', lastAt: NOW - 60_000, lastFrom: 'Camille Martin', who: 'other', excerpt: 'tu es là ?', ack: false, mention: false, seenAt: 0 };
    writeFileSync(join(dir, '_conversations.json'), JSON.stringify({ v: 1, at: NOW - 60_000, since: NOW - 3_600_000, chats: { c1: chat } }));
    expect(await sendDirect(dir, cfgOf(), { to: 'camille.martin@example.com', text: 'Oui' }, NOW, ME, g.open, g.post)).toBeNull();
    expect(conversationsView(dir, NOW)!.rows[0]).toMatchObject({ chatId: 'c1', by: 'me', excerpt: 'Oui' });
  });
  test('Graph refuse : personne inconnue de l’organisation (404), chat sans id, envoi refusé — et rien n’est posté à tort', async () => {
    const dir = mkdtempSync(join(root, 'd-')), a = { to: 'camille.martin@example.com', text: 'x' }, g = graph();
    const gone = async () => { throw Object.assign(new Error('Graph 404 sur /chats'), { status: 404 }); };
    expect(await sendDirect(dir, cfgOf(), a, NOW, ME, gone, g.post)).toMatch(/^chat non ouvert : camille\.martin@example\.com n'est pas un compte de l'organisation/);
    expect(g.calls).toEqual([]);
    const noId = graph(null);
    expect(await sendDirect(dir, cfgOf(), a, NOW, ME, noId.open, noId.post)).toMatch(/sans id de chat/);
    expect(noId.calls.map((c) => c.via)).toEqual(['open']);
    expect(await sendDirect(dir, cfgOf(), a, NOW, ME, g.open, async () => { throw new Error('Graph 403'); })).toBe('envoi refusé : Graph 403');
  });
});
