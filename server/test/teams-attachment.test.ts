// Pièces d'un message (teams-watcher.ts, « attachment ») : une session lit les images collées d'un message Teams et les
// pièces d'un email. Aucun de ces cas n'appelle Graph : les lectures sont de fausses `deps`.
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { PROTECTED } from '../src/config-edit.ts';
import {
  ATT_LIST_MAX, ATT_RELAY_MAX, fileVia, defaultConfig, filePaths, loginScope, sharePath, attDir, attFileName, attFolder, attHint, attMessagePath, attReport, attTarget, convMsgFrom, inboundFollowUp, injectionText, linkFollowUp, mailAttachments,
  mailInjectionText, pastedIds, saveAttachments, serveAttachment, teamsAttachments,
  type AttDeps, type AttScope, type ConvMsg, type GraphMessage, type Reply, type Wait,
} from '../src/teams-watcher.ts';

const CHAT = '19:abc@thread.v2', MSG = '1700000000001', ME = '11111111-aaaa-4bbb-8ccc-222222222222', CAMILLE = '33333333-aaaa-4bbb-8ccc-444444444444';
const TEAM = '55555555-aaaa-4bbb-8ccc-666666666666', CHANNEL = '19:0123456789abcdef@thread.v2';
const img = (id: string) => `<img src="https://graph.microsoft.com/v1.0/chats/${CHAT}/messages/${MSG}/hostedContents/${id}/$value" width="400" alt="image">`;
const message = (html: string, attachments: GraphMessage['attachments'] = []): GraphMessage =>
  ({ id: MSG, createdDateTime: '2026-11-20T10:00:00Z', from: { user: { id: CAMILLE, displayName: 'Camille Martin' } }, body: { contentType: 'html', content: html }, attachments } as GraphMessage);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

describe('le message visé', () => {
  test('un message de chat, le post d’un canal, une réponse sous ce post, un email', () => {
    expect(attTarget({ chat: CHAT, message: MSG })).toEqual({ kind: 'chat', chatId: CHAT, message: MSG });
    expect(attTarget({ chat: `canal:${TEAM}:${CHANNEL}:${MSG}`, message: '1700000000002' })).toEqual({ kind: 'channel', team: TEAM, channel: CHANNEL, root: MSG, message: '1700000000002' });
    expect(attTarget({ mail: 'AAkALgAAAAAAHYQDEapmEc2byACqAC-EWg0A' })).toEqual({ kind: 'mail', message: 'AAkALgAAAAAAHYQDEapmEc2byACqAC-EWg0A' });
    expect(attMessagePath({ kind: 'chat', chatId: CHAT, message: MSG })).toBe(`/chats/${encodeURIComponent(CHAT)}/messages/${MSG}`);
    expect(attMessagePath({ kind: 'channel', team: TEAM, channel: CHANNEL, root: MSG, message: MSG })).toBe(`/teams/${TEAM}/channels/${encodeURIComponent(CHANNEL)}/messages/${MSG}`);
    expect(attMessagePath({ kind: 'channel', team: TEAM, channel: CHANNEL, root: MSG, message: '1700000000002' })).toBe(`/teams/${TEAM}/channels/${encodeURIComponent(CHANNEL)}/messages/${MSG}/replies/1700000000002`);
  });
  test('rien d’autre n’entre dans une adresse Graph', () => {
    for (const bad of [null, {}, { chat: CHAT }, { chat: CHAT, message: '../x' }, { chat: CHAT, message: `${MSG}/hostedContents` }, { chat: '../me', message: MSG }, { chat: '19:abc@thread.v2/../x', message: MSG },
      { chat: `canal:${TEAM}:${CHANNEL}`, message: MSG }, { mail: '../me/messages' }, { mail: 'court' }, { mail: 42 }]) expect(typeof attTarget(bad), JSON.stringify(bad)).toBe('string');
  });
});

describe('les pièces d’un message', () => {
  test('les images collées dans l’ordre, sans doublon, puis les fichiers joints — cités, pas lus', () => {
    const m = message(`<p>Voir ${img('aWQ9MQ==')} et ${img('aWQ9Mg==')} puis ${img('aWQ9MQ==')}</p><img src="https://example.com/emoji.png">`, [
      { name: 'export.xlsx', contentType: 'reference', contentUrl: 'https://example.com/sites/x/export.xlsx' },
      { name: null, contentType: 'messageReference', content: '{"messageId":"1"}' },
    ]);
    expect(pastedIds(m.body!.content)).toEqual(['aWQ9MQ==', 'aWQ9Mg==']);
    const items = teamsAttachments({ kind: 'chat', chatId: CHAT, message: MSG }, m);
    expect(items.map((x) => [x.n, x.kind, x.name, !!x.skip])).toEqual([[1, 'image', 'image-1', false], [2, 'image', 'image-2', false], [3, 'file', 'export.xlsx', true]]);
    // L'adresse lue est reconstruite depuis le message visé : celle écrite dans le corps n'est pas suivie.
    expect(items[0]!.path).toBe(`/chats/${encodeURIComponent(CHAT)}/messages/${MSG}/hostedContents/aWQ9MQ==/$value`);
    const evil = message('<img src="https://graph.microsoft.com/v1.0/chats/19:autre@thread.v2/messages/1/hostedContents/aWQ9Mw==/$value">');
    expect(teamsAttachments({ kind: 'chat', chatId: CHAT, message: MSG }, evil)[0]!.path).toContain(`/chats/${encodeURIComponent(CHAT)}/messages/${MSG}/`);
    expect(pastedIds('<img src="https://graph.microsoft.com/v1.0/chats/x/messages/1/hostedContents/../../me/$value">')).toEqual([]);
  });
  test('au plus vingt pièces par message ; un corps en texte brut n’a pas d’image', () => {
    const many = message(Array.from({ length: 30 }, (_, i) => img(`aWQ9${i}`)).join(''));
    expect(teamsAttachments({ kind: 'chat', chatId: CHAT, message: MSG }, many)).toHaveLength(ATT_LIST_MAX);
    expect(teamsAttachments({ kind: 'chat', chatId: CHAT, message: MSG }, { ...message(img('aWQ9MQ==')), body: { contentType: 'text', content: img('aWQ9MQ==') } })).toEqual([]);
  });
  test('les pièces d’un email', () => {
    const items = mailAttachments('AAkALgAAAAAAHYQDEapmEc2byACqAC-EWg0A', [{ id: 'AAMk/1=', name: 'devis.pdf', size: 2048 }, { id: null, name: 'sans id' }, { id: 'AAMk2', name: null }]);
    expect(items.map((x) => [x.n, x.kind, x.name, x.size])).toEqual([[1, 'mail', 'devis.pdf', 2048], [2, 'mail', 'piece', undefined]]);
    expect(items[0]!.path).toBe('/me/messages/AAkALgAAAAAAHYQDEapmEc2byACqAC-EWg0A/attachments/AAMk%2F1%3D/$value');
  });
});

describe('les fichiers joints à un message Teams (réglage files)', () => {
  const chat = { kind: 'chat', chatId: CHAT, message: MSG } as const, channel = { kind: 'channel', team: TEAM, channel: CHANNEL, root: MSG, message: MSG } as const;
  const ONE = 'https://contoso-my.sharepoint.com/personal/camille_example_com/Documents/Microsoft Teams Chat Files/Export 2026 #1.xlsx';
  const SITE = 'https://contoso.sharepoint.com/sites/Projet/Shared%20Documents/General/devis.pdf';

  test('éteint par défaut : le droit n’est demandé au login que réglage allumé, et il ne se change pas depuis la page', () => {
    expect(defaultConfig.files).toBe(false);
    expect(loginScope(defaultConfig)).not.toContain('Files.');
    expect(loginScope({ ...defaultConfig, files: true })).toContain('Files.Read.All');
    expect(defaultConfig.fileScope).not.toMatch(/Write/);
    expect(PROTECTED).toEqual(expect.arrayContaining(['modules.teams.files', 'modules.teams.fileScope']));
  });
  test('éteint : le fichier est cité avec la raison ; allumé : il a ses adresses', () => {
    const m = message('<p>Le fichier</p>', [{ name: 'Export 2026 #1.xlsx', contentType: 'reference', contentUrl: ONE }, { name: 'ailleurs.pdf', contentType: 'reference', contentUrl: 'https://example.com/ailleurs.pdf' }]);
    expect(teamsAttachments(chat, m).map((x) => x.skip)).toEqual([expect.stringMatching(/"files": true/), expect.stringMatching(/"files": true/)]);
    const on = teamsAttachments(chat, m, true);
    expect(on.map((x) => [x.name, x.scope, x.skip])).toEqual([['Export 2026 #1.xlsx', 'file', undefined], ['ailleurs.pdf', 'file', 'fichier joint hors de OneDrive et de SharePoint']]);
    expect([on[0]!.path, ...on[0]!.alt!]).toEqual(filePaths(chat, ONE, CAMILLE));
  });
  test('d’une adresse web aux adresses Graph : le partage, puis le fichier par son chemin', () => {
    expect(sharePath('https://contoso.sharepoint.com/a?b')).toBe(`/shares/u!${Buffer.from('https://contoso.sharepoint.com/a?b').toString('base64url')}/driveItem/content`);
    expect(sharePath(ONE).slice(8, -18)).toMatch(/^u![A-Za-z0-9_-]+$/);
    const share = (u: string) => sharePath(new URL(u.replace(/#/g, '%23')).origin + new URL(u.replace(/#/g, '%23')).pathname);
    // OneDrive de l'expéditeur : la bibliothèque (3e segment) n'entre pas dans le chemin, les caractères du nom sont encodés.
    expect(filePaths(chat, ONE, CAMILLE)).toEqual([share(ONE), `/users/${CAMILLE}/drive/root:/Microsoft%20Teams%20Chat%20Files/Export%202026%20%231.xlsx:/content`]);
    expect(filePaths(chat, ONE, null)).toEqual([share(ONE)]);
    expect(filePaths(chat, ONE, '../me')).toEqual([share(ONE)]);
    // Site d'équipe : le lecteur de l'équipe pour une conversation de canal, puis le site par son adresse.
    expect(filePaths(channel, SITE, CAMILLE)).toEqual([share(SITE), `/groups/${TEAM}/drive/root:/General/devis.pdf:/content`, '/sites/contoso.sharepoint.com:/sites/Projet:/drive/root:/General/devis.pdf:/content']);
    expect(filePaths(chat, SITE, CAMILLE)).toEqual([share(SITE), '/sites/contoso.sharepoint.com:/sites/Projet:/drive/root:/General/devis.pdf:/content']);
    for (const bad of ['', 'pas une adresse', 'http://contoso.sharepoint.com/sites/x/y/z.pdf', 'https://contoso.sharepoint.com.example.com/sites/x/y/z.pdf', 'https://example.com/x.pdf', 'https://graph.microsoft.com/v1.0/me',
      'https://contoso.sharepoint.com:8443/sites/x/y/z.pdf', Object.assign(new URL(SITE), { username: 'u', password: 'p' }).href, 'https://contoso.sharepoint.com/sites/x/y/a%2Fb.pdf', 'https://contoso.sharepoint.com/sites/x/y/a%5Cb.pdf']) expect(filePaths(chat, bad, CAMILLE), bad).toBeNull();
    // Remontée de dossier, écrite ou encodée : l'adresse est normalisée avant d'être lue, aucun « .. » n'atteint Graph.
    for (const up of ['https://contoso.sharepoint.com/sites/x/y/%2E%2E/z.pdf', 'https://contoso.sharepoint.com/sites/x/Docs/a/../../../../z.pdf', 'https://contoso.sharepoint.com/personal/c/Documents/%2e%2e/%2e%2e/z.pdf', 'https://contoso.sharepoint.com/sites/x/Docs/a/..%2F..%2Fz.pdf']) {
      for (const p of filePaths(channel, up, CAMILLE) ?? []) {
        expect(p.split('/').some((x) => x === '..' || x === '.' || /%2e%2e/i.test(x)), `${up} → ${p}`).toBe(false);
        const token = /^\/shares\/u!([^/]+)\//.exec(p)?.[1];
        if (token) expect(Buffer.from(token, 'base64url').toString('utf8'), up).not.toMatch(/\.\.|%2e%2e/i);
      }
    }
    // Un « % » qui n'encode rien est un caractère du nom.
    expect(filePaths(chat, 'https://contoso.sharepoint.com/sites/x/Docs/100% fait.pdf', null)!.at(-1)).toBe('/sites/contoso.sharepoint.com:/sites/x:/drive/root:/100%25%20fait.pdf:/content');
  });
  test('l’adresse suivante n’est essayée que sur un refus de Graph', async () => {
    const m = message('<p>Le fichier</p>', [{ name: 'devis.pdf', contentType: 'reference', contentUrl: SITE }]);
    const run = async (fail: (path: string) => Error | null) => {
      const tried: string[] = [];
      const r = await serveAttachment({ hub: null, files: true }, { chat: `canal:${TEAM}:${CHANNEL}:${MSG}`, message: MSG, n: 1 }, {
        json: async <T>() => m as T,
        bytes: async (scope, path) => { tried.push(`${scope} ${path.split('/')[1]}`); const e = fail(path); if (e) throw e; return { data: PNG, type: 'application/pdf' }; },
      });
      return { r, tried };
    };
    const refused = (status: number) => Object.assign(new Error(`Graph ${status} sur une pièce jointe`), { status });
    const first = await run(() => null);
    expect(first.tried).toEqual(['file shares']);
    expect(first.r).toMatchObject({ file: { via: 'adresse de partage' } });
    const second = await run((p) => (p.startsWith('/shares/') ? refused(403) : null));
    expect(second.tried).toEqual(['file shares', 'file groups']);
    expect(second.r).toMatchObject({ file: { name: 'devis.pdf', type: 'application/pdf', via: 'lecteur de son équipe (adresse de partage refusée, 403)' } });
    const third = await run((p) => (p.startsWith('/sites/') ? null : refused(p.startsWith('/shares/') ? 403 : 404)));
    expect(third.r).toMatchObject({ file: { via: 'site SharePoint (adresse de partage refusée, 403 ; lecteur de son équipe refusée, 404)' } });
    expect(fileVia(filePaths({ kind: 'chat', chatId: CHAT, message: MSG }, 'https://contoso-my.sharepoint.com/personal/c/Documents/a/b.pdf', CAMILLE)![1]!)).toBe('OneDrive de son expéditeur');
    const none = await run(() => refused(404));
    expect(none.tried).toEqual(['file shares', 'file groups', 'file sites']);
    expect(none.r).toEqual({ error: 'Graph 404 sur une pièce jointe' });
    // Trop grosse, ou jeton refusé : inutile d'essayer ailleurs.
    const big = await run(() => new Error('pièce trop grosse'));
    expect(big.tried).toEqual(['file shares']);
    expect(big.r).toEqual({ error: 'pièce trop grosse' });
    expect(await serveAttachment({ hub: null }, { chat: CHAT, message: MSG, n: 1 }, { json: async <T>() => m as T, bytes: async () => { throw new Error('pas attendu'); } })).toMatchObject({ error: expect.stringMatching(/"files": true/) });
  });
});

describe('le veilleur rend la liste, puis une pièce à la fois', () => {
  const reads: [AttScope, string][] = [];
  const deps = (m: GraphMessage, data = PNG): AttDeps => ({
    json: async <T>(scope: AttScope, path: string) => { reads.push([scope, path]); return (scope === 'mail' ? { value: [{ id: 'A1', name: 'devis.pdf', size: 7 }] } : m) as T; },
    bytes: async (scope, path, max) => { reads.push([scope, path]); if (data.length > max) throw new Error('pièce trop grosse'); return { data, type: scope === 'mail' ? 'application/pdf' : 'image/png' }; },
  });
  beforeEach(() => { reads.length = 0; });

  test('la liste ne dit pas d’où se lit une pièce ; la pièce est celle que le message désigne', async () => {
    const d = deps(message(`<p>${img('aWQ9MQ==')}</p>`));
    expect(await serveAttachment({ hub: null }, { chat: CHAT, message: MSG }, d)).toEqual({ v: 1, files: [{ n: 1, kind: 'image', name: 'image-1' }] });
    expect(await serveAttachment({ hub: null }, { chat: CHAT, message: MSG, n: 1 }, d)).toEqual({ v: 1, file: { n: 1, name: 'image-1', type: 'image/png', b64: PNG.toString('base64') } });
    expect(reads.at(-1)).toEqual(['chat', `/chats/${encodeURIComponent(CHAT)}/messages/${MSG}/hostedContents/aWQ9MQ==/$value`]);
    expect(await serveAttachment({ hub: null }, { mail: 'AAkALgAAAAAAHYQDEapmEc2byACqAC-EWg0A', n: 1 }, d)).toMatchObject({ file: { name: 'devis.pdf', type: 'application/pdf' } });
  });
  test('refus : demande invalide, pièce absente, fichier joint, pièce trop grosse, poste qui n’est pas le veilleur', async () => {
    const d = deps(message(`<p>${img('aWQ9MQ==')}</p>`, [{ name: 'export.xlsx', contentType: 'reference', contentUrl: 'https://example.com/x' }]));
    expect(await serveAttachment({ hub: null }, { chat: '../x', message: MSG }, d)).toMatchObject({ error: expect.stringMatching(/chat invalide/) });
    expect(reads).toEqual([]);
    for (const n of [0, 1.5, '1', ATT_LIST_MAX + 1]) expect(await serveAttachment({ hub: null }, { chat: CHAT, message: MSG, n }, d)).toEqual({ error: 'numéro de pièce invalide' });
    expect(await serveAttachment({ hub: null }, { chat: CHAT, message: MSG, n: 5 }, d)).toEqual({ error: 'pièce introuvable dans ce message' });
    expect(await serveAttachment({ hub: null }, { chat: CHAT, message: MSG, n: 2 }, d)).toMatchObject({ error: expect.stringMatching(/fichier joint/) });
    expect(await serveAttachment({ hub: null }, { chat: CHAT, message: MSG, n: 1 }, deps(message(img('aWQ9MQ==')), Buffer.alloc(ATT_RELAY_MAX + 1)))).toEqual({ error: 'pièce trop grosse' });
    expect(await serveAttachment({ hub: 'portable' }, { chat: CHAT, message: MSG }, d)).toMatchObject({ error: expect.stringMatching(/pas le veilleur/) });
  });
});

describe('les pièces écrites sur ce poste', () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'sd-pieces-')); });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

  test('chaque pièce lisible est écrite sous un nom sûr ; les autres sont dites', async () => {
    const files = [{ n: 1, kind: 'image', name: 'image-1' }, { n: 2, kind: 'mail', name: '..\\..\\devis.pdf' }, { n: 3, kind: 'mail', name: 'devis.pdf' }, { n: 4, kind: 'file', name: 'export.xlsx', skip: 'fichier joint' }, { n: 5, kind: 'mail', name: 'perdu.txt' }];
    const asked: unknown[] = [];
    const ask = async (req: Record<string, unknown>) => {
      asked.push(req);
      if (req.n === undefined) return { v: 1, files };
      if (req.n === 5) return { error: 'Graph 404 sur une pièce jointe' };
      return { v: 1, file: { n: req.n, name: 'ignoré', type: req.n === 1 ? 'image/png' : 'application/pdf', b64: PNG.toString('base64'), ...(req.n === 3 ? { via: 'lecteur de son équipe (adresse de partage refusée, 403)' } : {}) } };
    };
    const out = join(dir, 'pieces');
    const r = await saveAttachments(ask, { chat: CHAT, message: MSG }, out);
    expect(readdirSync(out).sort()).toEqual(['devis-2.pdf', 'devis.pdf', 'image-1.png']);
    expect(readFileSync(join(out, 'image-1.png')).equals(PNG)).toBe(true);
    expect(r.saved.map((s) => [s.name, s.bytes, s.type])).toEqual([['image-1.png', 7, 'image/png'], ['devis.pdf', 7, 'application/pdf'], ['devis-2.pdf', 7, 'application/pdf']]);
    expect(r.skipped).toEqual([{ name: 'export.xlsx', why: 'fichier joint' }, { name: 'perdu.txt', why: 'Graph 404 sur une pièce jointe' }]);
    expect(asked[0]).toEqual({ chat: CHAT, message: MSG });
    expect(attReport(`message ${MSG}`, r)).toEqual([expect.stringContaining('image-1.png  (image/png, 1 Ko)'), `${join(out, 'devis.pdf')}  (application/pdf, 1 Ko)`, `${join(out, 'devis-2.pdf')}  (application/pdf, 1 Ko, lu par : lecteur de son équipe (adresse de partage refusée, 403))`, 'non lu — export.xlsx : fichier joint', 'non lu — perdu.txt : Graph 404 sur une pièce jointe']);
  });
  test('veilleur injoignable ou réponse inattendue : dit, rien n’est écrit', async () => {
    expect(await saveAttachments(async () => { throw new Error('poste absent'); }, { mail: 'x' }, join(dir, 'a'))).toEqual({ saved: [], skipped: [], error: 'poste absent' });
    expect(await saveAttachments(async () => ({ v: 2 }), { mail: 'x' }, join(dir, 'b'))).toEqual({ saved: [], skipped: [], error: 'réponse inattendue' });
    expect(readdirSync(dir)).toEqual([]);
    expect(attReport('email', { saved: [], skipped: [] })).toEqual(['email : ni capture ni pièce jointe']);
  });
  test('nom de fichier et dossier', () => {
    expect(attFileName('rapport final.pdf')).toBe('rapport final.pdf');
    expect(attFileName('C:\\Users\\x\\a<b>:c?.txt')).toBe('a_b__c_.txt');
    expect(attFileName('../../etc/passwd')).toBe('passwd');
    expect(attFileName('...', 'image/jpeg')).toBe('piece.jpg');
    expect(attFileName('CON.txt')).toBe('_CON.txt');
    expect(attFileName('image-1', 'image/png')).toBe('image-1.png');
    expect(attFileName('image-1', 'application/x-inconnu')).toBe('image-1');
    expect(attFileName(`${'a'.repeat(300)}.xlsx`)).toHaveLength(120);
    expect(attFileName(`${'a'.repeat(300)}.xlsx`).endsWith('.xlsx')).toBe(true);
    expect(attFolder(MSG)).toBe(MSG);
    expect(attFolder('AAkALgAAAAAAHYQDEapmEc2byACqAC-EWg0A/../x')).toMatch(/^[0-9a-f]{12}$/);
    expect(attDir(dir, 'aaaa-1111', MSG)).toBe(join(dir, 'sessions-desk-pieces', 'aaaa-1111', MSG));
    expect(attDir(dir, '../ailleurs', MSG)).toBe(join(dir, 'sessions-desk-pieces', 'hors-session', MSG));
  });
});

describe('la session apprend comment lire les pièces des messages remis', () => {
  const CMD = 'node teams-watcher.ts';
  const wait = { sessionId: 'aaaa-1111', messageId: '1', chatId: CHAT, chatLabel: 'Camille Martin', sentAt: Date.UTC(2026, 10, 20, 9, 0), excerpt: 'Peux-tu confirmer ?' } as Wait;
  const reply = (id: string, o: Partial<Reply> = {}): Reply => ({ id, at: Date.UTC(2026, 10, 20, 10, 0), from: 'Camille Martin', text: 'Voici', files: [], ...o });

  test('seulement quand un message en porte, et pour ceux-là', () => {
    expect(attHint(CMD, '--mail', [])).toBe('');
    expect(attHint(undefined, '--mail', ['a'])).toBe('');
    expect(injectionText(wait, [reply('10')], CMD)).not.toContain('attachment');
    expect(injectionText(wait, [reply('10'), reply('11', { images: 1 }), reply('12', { files: ['export.xlsx'] })], CMD)).toContain(`« ${CMD} attachment --chat ${CHAT} --message 11,12 »`);
    expect(mailInjectionText({ ...wait, channel: 'mail' } as Wait, [reply('AAk-1', { files: ['devis.pdf'] })], CMD)).toContain(`« ${CMD} attachment --mail AAk-1 »`);
    expect(inboundFollowUp('Camille Martin', [reply('11', { images: 2 })], CMD, 'aaaa-1111', false, CHAT)).toContain(`attachment --chat ${CHAT} --message 11 »`);
    expect(inboundFollowUp('Camille Martin', [reply('11', { images: 2 })], CMD, 'aaaa-1111')).not.toContain('attachment');
  });
  test('fil confié : le message qui porte une image collée ou un fichier est marqué', () => {
    const withImage = convMsgFrom(message(`<p>Regarde ${img('aWQ9MQ==')}</p>`), ME)!, plain = convMsgFrom(message('<p>Bonjour</p>'), ME)!;
    expect(withImage.att).toBe(true);
    expect('att' in plain).toBe(false);
    expect(convMsgFrom(message('<p>Le fichier</p>', [{ name: 'export.xlsx', contentType: 'reference' }]), ME)!.att).toBe(true);
    const burst: ConvMsg[] = [{ ...plain, id: '20' }, { ...withImage, id: '21' }];
    expect(linkFollowUp(CHAT, 'Camille Martin', 'oneOnOne', burst, false, CMD)).toContain(`attachment --chat ${CHAT} --message 21 »`);
    expect(linkFollowUp(CHAT, 'Camille Martin', 'oneOnOne', [burst[0]!], false, CMD)).not.toContain('attachment');
  });
});
