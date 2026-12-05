// Page : fonction PURE de la vue « Conversations Teams » (chatGroups), extraite de app.js et exécutée seule.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { PAGE_DIR } from './helpers.ts';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
function src(name: string, sig: string): string {
  const m = new RegExp(`\\nfunction ${name}\\(${sig}\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js);
  if (!m) throw new Error(`${name} introuvable dans la page`);
  return m[0];
}
function extract(name: string, sig: string): (...a: unknown[]) => any {
  return new Function(`${src(name, sig)}; return ${name};`)() as (...a: unknown[]) => any;
}
const chatGroups = extract('chatGroups', 'rows');
const chatWho = extract('chatWho', 'm');
const chatTargets = extract('chatTargets', 'items, machines');
const chatMachines = extract('chatMachines', 'peers, hub, me');
const chatSessionIndex = extract('chatSessionIndex', 'items');
const roomUrl = extract('roomUrl', 'chatId');
const teamsMsgUrl = new Function(`${src('roomUrl', 'chatId')}; ${src('teamsMsgUrl', 'chatId, messageId')}; return teamsMsgUrl;`)() as (c: unknown, m: unknown) => string | null;
const roomIconsTaken = extract('roomIconsTaken', 'rooms, sessionId');
const roomKindLabel = extract('roomKindLabel', 'kind');
const roomHeadText = extract('roomHeadText', 'r');
const row = (o: Record<string, unknown>) => ({ chatId: 'c', lastAt: 1000, ball: null, unseen: false, sessions: [], ...o });

describe('fils dédiés d’une session dans la page', () => {
  test('la liste d’emojis de la page est celle du veilleur', async () => {
    const m = /\nconst ROOM_ICONS = (\[[^\]]+\]);\n/.exec(js);
    expect(m).not.toBeNull();
    expect(new Function(`return ${m![1]};`)()).toEqual((await import('../src/teams-watcher.ts')).ROOM_ICONS);
  });
  test('adresse d’un fil dans Teams : l’id du chat, encodé', () => {
    expect(roomUrl('19:abc@thread.v2')).toBe('https://teams.microsoft.com/l/chat/19%3Aabc%40thread.v2/conversations');
  });
  test('lien d’une attente ou d’une validation : le message dans son fil, le fil seul sans message, rien hors Teams', () => {
    expect(teamsMsgUrl('19:abc@thread.v2', '1796299512520')).toBe('https://teams.microsoft.com/l/message/19%3Aabc%40thread.v2/1796299512520?context=%7B%22contextType%22%3A%22chat%22%7D');
    expect(teamsMsgUrl('19:abc@thread.v2', null)).toBe('https://teams.microsoft.com/l/chat/19%3Aabc%40thread.v2/conversations');
    expect(teamsMsgUrl('19:abc@thread.v2', 'pas-teams')).toBe('https://teams.microsoft.com/l/chat/19%3Aabc%40thread.v2/conversations');
    expect([teamsMsgUrl('ticket:42', '1'), teamsMsgUrl('', '1'), teamsMsgUrl(null, '1')]).toEqual([null, null, null]);
  });
  test('emojis pris : ceux des fils des autres sessions, une fois chacun', () => {
    const rooms = { a: { icon: '🦊', chats: [] }, b: { icon: '🐝', chats: [] }, c: { icon: '🦊', chats: [] }, d: { chats: [] } };
    expect(roomIconsTaken(rooms, 'b')).toEqual(['🦊']);
    expect(roomIconsTaken(rooms, 'x')).toEqual(['🦊', '🐝']);
    expect(roomIconsTaken(null, 'x')).toEqual([]);
  });
  test('ce qui lie la session au fil est dit devant son nom', () => {
    expect(roomKindLabel(undefined)).toBe('Fil Teams : ');
    expect(roomKindLabel('direct')).toBe('Chat 1:1 : ');
    expect(roomKindLabel('linked')).toBe('Fil suivi : ');
    expect(roomKindLabel('wait')).toBe('Réponse attendue dans : ');
  });
  test('en-tête de la session : le fil le plus récent, 💬 devant s’il ne porte pas l’emoji de la session, et le nombre des autres', () => {
    expect(roomHeadText({ icon: '🦊', chats: [{ chatId: 'a', title: '🦊 HD-111111 — Export' }] })).toBe('🦊 HD-111111 — Export');
    expect(roomHeadText({ chats: [{ chatId: 'a', title: 'HD-111111 — Export' }, { chatId: 'b', title: 'x' }, { chatId: 'c', title: 'y' }] })).toBe('💬 HD-111111 — Export +2');
    // Un fil suivi dont le nom commence par le même emoji n'est pas un fil de la session.
    expect(roomHeadText({ icon: '🦊', chats: [{ chatId: 'a', title: '🦊 Équipe', kind: 'linked' }] })).toBe('💬 🦊 Équipe');
    expect(roomHeadText({ chats: [{ chatId: 'a', title: 'x'.repeat(60), kind: 'direct' }] })).toBe('💬 ' + 'x'.repeat(47) + '…');
  });
});

describe('chatGroups', () => {
  test('trois groupes : à répondre l’emporte sur à voir ; le plus récent d’abord dans chacun', () => {
    const g = chatGroups([
      row({ chatId: 'jour' }), row({ chatId: 'vu', unseen: true }), row({ chatId: 'rep', ball: 'reply', unseen: true }),
      row({ chatId: 'rep2', ball: 'reply', lastAt: 2000 }), row({ chatId: 'ses', ball: 'session', unseen: true, lastAt: 3000 }), row({ chatId: 'att', ball: 'waiting' }),
    ]);
    expect(g.map((x: any) => [x.key, x.rows.map((r: any) => r.chatId)])).toEqual([['reply', ['rep2', 'rep']], ['unseen', ['ses', 'vu']], ['ok', ['jour', 'att']]]);
  });
  test('liste absente : trois groupes vides', () => {
    expect(chatGroups(null).map((x: any) => x.rows.length)).toEqual([0, 0, 0]);
  });
});

describe('chatSessionIndex', () => {
  test('les sessions par id, sans runs ni passes, le premier élément d’un id gardé', () => {
    const items = [
      { sessionId: 's1', kind: 'run', key: 'run:1' },
      { sessionId: 's1', kind: 'session', key: 'a' },
      { sessionId: 's2', kind: 'pass', key: 'pass:2' },
      { sessionId: 's1', kind: 'session', key: 'b' },
      { sessionId: 's3', key: 'c' },
    ];
    const m = chatSessionIndex(items);
    expect(m.get('s1').key).toBe('a');
    expect(m.has('s2')).toBe(false);
    expect(m.get('s3').key).toBe('c');
    expect(m.size).toBe(2);
  });
});
describe('chatWho', () => {
  test('toi, une session en ton nom, le collègue, une application', () => {
    expect([{ by: 'me', from: 'Alex' }, { by: 'session', from: 'Alex' }, { by: 'other', from: 'Camille MARTIN' }, { by: 'app', from: null }].map((m) => chatWho(m)))
      .toEqual(['toi', '🤖 une session, en ton nom', 'Camille MARTIN', 'une application']);
  });
});

describe('chatTargets', () => {
  test('sessions ouvertes avec terminal seulement, la plus récemment active d’abord', () => {
    const items = [{ kind: 'open', sessionId: 'a', since: 1 }, { kind: 'closed', sessionId: 'b', since: 9 }, { kind: 'open', sessionId: 'c', since: 5, headless: true }, { kind: 'open', sessionId: 'd', since: 3 }, { kind: 'run', since: 8 }];
    expect(chatTargets(items).map((i: any) => i.sessionId)).toEqual(['d', 'a']);
    expect(chatTargets(null)).toEqual([]);
  });
  test('autre poste : seulement le veilleur, ou un poste qui lit par le même', () => {
    const reads = (hub: string) => ({ ok: true, host: { teams: { hub: { name: hub } } } });
    const peers = [{ name: 'portable', ...reads('bureau') }, { name: 'maison', ok: true, host: { teams: {} } }, { name: 'bureau', ok: true, host: {} }, { name: 'eteint', ...reads('bureau'), ok: false }, null];
    expect(chatMachines(peers, '', 'bureau')).toEqual(['portable']);            // vu du veilleur
    expect(chatMachines(peers, 'bureau', 'salon')).toEqual(['portable', 'bureau']);   // vu d'un poste qui lit par lui
    expect(chatMachines(peers, '', '')).toEqual([]);
    const items = [{ kind: 'peer', machine: 'portable', sessionId: 'a', since: 1 }, { kind: 'peer', machine: 'maison', sessionId: 'b', since: 2 }, { kind: 'open', sessionId: 'c', since: 3 }];
    expect(chatTargets(items, ['portable']).map((i: any) => i.sessionId)).toEqual(['c', 'a']);
    expect(chatTargets(items).map((i: any) => i.sessionId)).toEqual(['c']);
  });
});

describe('la vue tenue par un autre poste', () => {
  const fns = new Function(['hostOf', 'teamsHub', 'teamsBoard', 'linkMachine'].map((n) => new RegExp(`\\nfunction ${n}\\([^)]*\\) \\{(?:.*\\}\\n|[\\s\\S]*?\\n\\}\\n)`).exec(js)![0]).join('') + 'return { teamsHub, teamsBoard, linkMachine };')() as any;
  test('ce poste lit lui-même : son état ; sinon celui du veilleur, rien s’il ne répond pas', () => {
    const own = { teams: { conversations: { reply: 1 } } };
    expect(fns.teamsHub(own)).toBe(''); expect(fns.teamsBoard(own)).toBe(own.teams);
    const far = { teams: { hub: { name: 'bureau' } }, peers: [{ name: 'bureau', host: { teams: { conversations: { reply: 2 } } } }] };
    expect(fns.teamsHub(far)).toBe('bureau'); expect(fns.teamsBoard(far)).toEqual({ conversations: { reply: 2 } });
    expect(fns.teamsBoard({ ...far, peers: [] })).toBeNull();
    for (const d of [null, {}, { teams: null }]) { expect(fns.teamsHub(d)).toBe(''); expect(fns.teamsBoard(d)).toBeNull(); }
  });
  test('poste nommé au veilleur : aucun pour une session qu’il porte', () => {
    expect(fns.linkMachine('', '', 'bureau')).toBe('');            // ici, qui lit
    expect(fns.linkMachine('portable', '', 'bureau')).toBe('portable');
    expect(fns.linkMachine('', 'bureau', 'portable')).toBe('portable');   // ici, qui lit par « bureau »
    expect(fns.linkMachine('bureau', 'bureau', 'portable')).toBe('');
    expect(fns.linkMachine('maison', 'bureau', 'portable')).toBe('maison');
  });
});

describe('canaux suivis', () => {
  const channelGroup = extract('channelGroup', 'rows');
  const channelOf = extract('channelOf', 'key');
  const K = 'canal:00000000-0000-4000-8000-000000000001:19:0123456789abcdef@thread.v2';
  test('les conversations de canal ont leur groupe, à voir d’abord ; celles où c’est à toi de répondre restent en tête de vue', () => {
    const rows = [
      row({ chatId: 'chat', unseen: true }), row({ chatId: 'jour', type: 'channel', lastAt: 3000 }), row({ chatId: 'vu', type: 'channel', unseen: true }),
      row({ chatId: 'vu2', type: 'channel', unseen: true, lastAt: 2000 }), row({ chatId: 'rep', type: 'channel', ball: 'reply', unseen: true }),
    ];
    const g = channelGroup(rows);
    expect([g.key, g.fresh, g.rows.map((r: any) => r.chatId)]).toEqual(['chan', 2, ['vu2', 'vu', 'jour']]);
    expect(chatGroups(rows).map((x: any) => x.rows.map((r: any) => r.chatId))).toEqual([['rep'], ['chat'], []]);
    expect(channelGroup(null)).toMatchObject({ rows: [], fresh: 0 });
    // Confiée à une session : elle reste dans le groupe des canaux, « à voir » tant qu'elle n'est pas pointée.
    const handed = [row({ chatId: 'conf', type: 'channel', ball: 'session', unseen: true }), row({ chatId: 'jour', type: 'channel' })];
    expect(channelGroup(handed)).toMatchObject({ fresh: 1, rows: [{ chatId: 'conf' }, { chatId: 'jour' }] });
    expect(chatGroups(handed).every((x: any) => !x.rows.length)).toBe(true);
  });
  test('écran « Canaux suivis » : chaque canal de la liste avec son niveau ; un canal suivi absent de la liste est montré à part', () => {
    const channelChoices = extract('channelChoices', 'catalog, list');
    const T1 = '00000000-0000-4000-8000-000000000001';
    const catalog = { teams: [{ id: T1, name: 'Produit', channels: [{ id: '19:a@thread.v2', name: 'Support', kind: 'private' }, { id: '19:b@thread.v2', name: 'Projet' }] }, { id: 't2', name: 'Achats', error: '403', channels: [] }] };
    const list = [{ team: T1.toUpperCase(), channel: '19:a@thread.v2', level: 'all' }, { team: T1, channel: '19:parti@thread.v2', level: 'mine' }];
    expect(channelChoices(catalog, list)).toEqual({ count: 2,
      teams: [{ id: T1, name: 'Produit', error: null, channels: [{ id: '19:a@thread.v2', name: 'Support', kind: 'private', level: 'all' }, { id: '19:b@thread.v2', name: 'Projet', kind: '', level: '' }] }, { id: 't2', name: 'Achats', error: '403', channels: [] }],
      lost: [{ team: T1, id: '19:parti@thread.v2', name: '19:parti@thread.v2', kind: '', level: 'mine' }] });
    expect(channelChoices(null, null)).toEqual({ teams: [], lost: [], count: 0 });
  });
  test('onglets : « Fils » toujours, « Canaux » dès qu’un canal est suivi ; chacun compte ce qu’il reste à y traiter', () => {
    const chatTabs = extract('chatTabs', 'rows, followed');
    const R = [
      { chatId: 'c1', type: 'oneOnOne', ball: 'reply', unseen: true }, { chatId: 'c2', type: 'group', ball: 'none', unseen: true }, { chatId: 'c3', type: 'meeting', ball: 'none', unseen: false },
      { chatId: 'k1', type: 'channel', ball: 'reply', unseen: false }, { chatId: 'k2', type: 'channel', ball: 'none', unseen: true }, { chatId: 'k3', type: 'channel', ball: 'session', unseen: false },
    ];
    expect(chatTabs(R, 2)).toEqual([{ key: 'chats', count: 3, todo: 2 }, { key: 'chan', count: 3, todo: 2 }]);
    expect(chatTabs(R.slice(0, 3), 0)).toEqual([{ key: 'chats', count: 3, todo: 2 }]);
    expect(chatTabs(R.slice(0, 3), 1)).toEqual([{ key: 'chats', count: 3, todo: 2 }, { key: 'chan', count: 0, todo: 0 }]);
    expect(chatTabs(null, 0)).toEqual([{ key: 'chats', count: 0, todo: 0 }]);
  });
  test('onglet « Canaux » : une section par canal, ceux qui ont du « à voir » d’abord, puis le plus récent', () => {
    const channelSections = extract('channelSections', 'rows');
    const A = 'canal:00000000-0000-4000-8000-000000000001:19:a@thread.v2', B = 'canal:00000000-0000-4000-8000-000000000001:19:b@thread.v2', C = 'canal:00000000-0000-4000-8000-000000000001:19:c@thread.v2';
    const rows = [
      { chatId: A + ':1796400000100', place: 'Produit › Support', unseen: true, lastAt: 50 }, { chatId: B + ':1796400000200', place: 'Produit › Projet', unseen: false, lastAt: 900 },
      { chatId: A + ':1796400000300', place: 'Produit › Support', unseen: false, lastAt: 40 }, { chatId: C + ':1796400000400', place: 'Produit › Annonces', unseen: false, lastAt: 950 },
    ];
    const s = channelSections(rows);
    expect(s.map((x: any) => [x.chan, x.title, x.fresh, x.lastAt, x.rows.map((r: any) => r.lastAt)])).toEqual([[A, 'Produit › Support', 1, 50, [50, 40]], [C, 'Produit › Annonces', 0, 950, [950]], [B, 'Produit › Projet', 0, 900, [900]]]);
    expect(s.every((x: any) => x.key === 'chan')).toBe(true);
    expect(channelSections(null)).toEqual([]);
  });
  test('filtre : chaque mot, dans le nom, le canal, l’auteur, l’extrait ou les messages à lire, sans casse ni accents', () => {
    const chatMatches = extract('chatMatches', 'r, q');
    const r = { label: 'Problème de facture', place: 'Produit › Support', lastFrom: 'Camille Durand', excerpt: 'Le relevé est arrivé', news: [{ from: 'Élodie Martin', text: 'voir la pièce jointe' }] };
    for (const q of ['', '   ', 'probleme', 'FACTURE support', 'durand releve', 'elodie jointe']) expect(chatMatches(r, q), q).toBe(true);
    for (const q of ['devis', 'facture devis']) expect(chatMatches(r, q), q).toBe(false);
    expect(chatMatches({}, 'x')).toBe(false);
    expect(chatMatches({}, '')).toBe(true);
  });
  test('le canal d’une conversation : sa clé sans le post', () => {
    expect(channelOf(K + ':1796403684239')).toBe(K);
    expect(channelOf(K)).toBeNull();
    expect(channelOf('19:abc@thread.v2')).toBeNull();
    expect(channelOf(null)).toBeNull();
  });
});
