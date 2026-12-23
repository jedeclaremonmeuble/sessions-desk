// Les routes du module « teams » hors de http.ts (teams-http.ts) : ce que `TeamsHttp.handle` répond sur un dossier
// d'état vide, les demandes qu'il refuse sans rien lancer, et ce qu'il ne fait pas quand le module est éteint.
// Aucun de ces cas ne lance le veilleur : il posterait pour de vrai.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { TEAMS_ROUTES, TeamsHttp, listPieces } from '../src/teams-http.ts';

const root = mkdtempSync(join(tmpdir(), 'sd-teams-http-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

function make(on = true, run?: (args: string[], text: string) => Promise<string | null>, ask?: (args: string[], raw: string) => Promise<{ status: number; body: string }>, temp?: string): { t: TeamsHttp; changed: () => number; dir: string; notes: string[][] } {
  let n = 0;
  const dir = mkdtempSync(join(root, 'd-')), notes: string[][] = [];
  const t = new TeamsHttp({ dir: () => dir, on: () => on, primary: false, claude: join(dir, 'claude'), configFile: join(dir, 'config.json'),
    folders: async () => [{ path: 'C:\\code\\depot' }], changed: () => { n++; }, notify: (a, b) => { notes.push([a, b]); }, ...(run ? { run } : {}), ...(ask ? { ask } : {}), ...(temp ? { temp: () => temp } : {}) });
  return { t, changed: () => n, dir, notes };
}
const none = new URLSearchParams();
const body = (v: unknown) => async (): Promise<unknown> => v;
const INVALID = { error: 'demande invalide' };

describe('TeamsHttp : les routes du module teams', () => {
  test('les routes du module, et elles seules', () => {
    expect([...TEAMS_ROUTES].sort()).toEqual(['/api/teams-attachment', '/api/teams-call-wait', '/api/teams-conversations', '/api/teams-digest', '/api/teams-direct', '/api/teams-graph', '/api/teams-link', '/api/teams-mandate', '/api/teams-mandates', '/api/teams-people', '/api/teams-pieces', '/api/teams-pieces-read', '/api/teams-presence', '/api/teams-reply', '/api/teams-reply-queue', '/api/teams-room', '/api/teams-room-icon', '/api/teams-seen', '/api/teams-share', '/api/teams-thread', '/api/teams-validation-hold', '/api/teams-validation-ticket', '/api/teams-wait']);
  });

  test('lectures sur un dossier d\'état vide : liste absente, fil inconnu', async () => {
    const { t } = make();
    expect(await t.handle('/api/teams-conversations', none, body(null))).toEqual({ status: 200, body: JSON.stringify({ at: 0, since: 0, rows: null }) });
    expect(await t.handle('/api/teams-thread', new URLSearchParams('chatId=19:abc@thread.v2'), body(null))).toEqual({ status: 404, body: '{}' });
    expect(JSON.parse((await t.handle('/api/teams-mandates', none, body(null))).body)).toMatchObject({ periods: [] });
  });

  test('ce que ce poste dit aux autres ; module éteint : aucune lecture Teams lancée pour un autre poste', async () => {
    expect(JSON.parse((await make().t.handle('/api/teams-share', none, body(null))).body)).toMatchObject({ v: 1, sent: [], mailSent: [], waits: [], read: {} });
    expect(await make(false).t.graph('{"items":[]}')).toEqual({ status: 404, body: '{}' });
  });

  test('fil dédié demandé par un autre poste : la demande va telle quelle au veilleur, qui la vérifie ; module éteint : rien de lancé', async () => {
    const asked: [string[], string][] = [];
    const ask = async (args: string[], raw: string) => { asked.push([args, raw]); return { status: 200, body: '{"chatId":"19:abc@thread.v2","title":"HD-111111","created":true}' }; };
    const raw = JSON.stringify({ sessionId: 'aaaa-1111', members: ['camille.martin@example.com'], title: 'HD-111111' });
    expect(await make(true, undefined, ask).t.room(raw)).toEqual({ status: 200, body: '{"chatId":"19:abc@thread.v2","title":"HD-111111","created":true}' });
    expect(asked).toEqual([[['room', '--stdin'], raw]]);
    expect(await make(false, undefined, ask).t.room(raw)).toEqual({ status: 404, body: '{}' });
    expect(asked.length).toBe(1);
  });

  test('« Changer l’emoji » : le veilleur renomme en arrière-plan, un clic à la fois ; son refus arrive en notification', async () => {
    const calls: string[][] = [];
    let end: (v: string | null) => void = () => {};
    const { t, dir, notes, changed } = make(true, (args) => { calls.push(args); return new Promise((done) => { end = done; }); });
    const icon = (sid: string, e: string) => t.handle('/api/teams-room-icon', none, body({ sessionId: sid, icon: e }));
    expect(JSON.parse((await icon('aaaa-1111', '🦊')).body)).toEqual({ error: 'aucun fil de groupe pour cette session' });
    writeFileSync(join(dir, '_rooms.json'), JSON.stringify({ v: 1, rooms: { k: { chatId: '19:abc@thread.v2', sessionId: 'aaaa-1111', members: ['camille.martin@example.com'], title: '🐝 HD-111111 — Export', at: 1 } } }));
    expect(JSON.parse((await icon('aaaa-1111', '🐝')).body)).toEqual({ error: 'ses fils portent déjà cet emoji' });
    expect(calls).toEqual([]);
    expect(JSON.parse((await icon('aaaa-1111', '🦊')).body)).toEqual({ error: null });
    expect(calls).toEqual([['room-icon', 'aaaa-1111', '🦊']]);
    expect(t.iconSetting).toEqual(['aaaa-1111']);
    expect(JSON.parse((await icon('aaaa-1111', '🦉')).body)).toEqual({ error: 'renommage des fils de cette session déjà en cours' });
    const before = changed();
    end('fil non renommé : Graph 403');
    await new Promise((r) => setTimeout(r, 10));
    expect(t.iconSetting).toEqual([]);
    expect(notes).toEqual([['Emoji des fils non changé', 'fil non renommé : Graph 403']]);
    expect(changed()).toBe(before + 1);
  });

  test('corps illisible ⇒ 400, sans rien changer', async () => {
    const { t, changed } = make();
    for (const p of ['/api/teams-wait', '/api/teams-validation-ticket', '/api/teams-validation-hold', '/api/teams-mandate', '/api/teams-reply', '/api/teams-reply-queue', '/api/teams-digest', '/api/teams-link', '/api/teams-seen', '/api/teams-room-icon']) {
      expect(await t.handle(p, none, body(null)), p).toEqual({ status: 400, body: '{}' });
    }
    expect(changed()).toBe(0);
  });

  test('demande invalide ⇒ erreur lisible, rien de lancé ; le résumé gardé est à relire', async () => {
    const { t, changed } = make();
    const cases: [string, unknown][] = [
      ['/api/teams-wait', { action: 'supprimer', sessionId: 'aaaa-1111', messageId: '123' }],
      ['/api/teams-wait', { action: 'remind', sessionId: '../x', messageId: '123' }],
      ['/api/teams-reply', { chatId: '19:abc@thread.v2', text: '   ' }],
      ['/api/teams-reply', { chatId: 'pas un chat', text: 'bonjour' }],
      ['/api/teams-digest', { action: 'send', chatId: '19:abc@thread.v2', items: [] }],
      ['/api/teams-digest', { action: 'send', chatId: 'pas un chat', items: [{ messageId: '1234567', line: 'x' }] }],
      ['/api/teams-link', { action: 'attach', chatId: 'pas un chat', sessionId: 'aaaa-1111' }],
      ['/api/teams-link', { action: 'attach', chatId: '19:abc@thread.v2', sessionId: 'pas une session !' }],
      ['/api/teams-seen', { action: 'autre', chatId: '*', at: 1 }],
      ['/api/teams-room-icon', { sessionId: 'aaaa-1111', icon: '✅' }],
      ['/api/teams-room-icon', { sessionId: 'pas une session !', icon: '🦊' }],
      ['/api/teams-validation-ticket', { sessionId: 'pas une session !', q: 'Q1', hd: 'HD-111111' }],
      ['/api/teams-validation-ticket', { sessionId: 'aaaa-1111', q: 'Q1', hd: '  ' }],
      ['/api/teams-validation-hold', { sessionId: 'pas une session !', key: 'Q1' }],
      ['/api/teams-validation-hold', { sessionId: 'aaaa-1111', key: '  ' }],
      ['/api/teams-reply-queue', { id: 'pas un id !', action: 'hold' }],
      ['/api/teams-reply-queue', { id: 'r1', action: 'effacer' }],
      ['/api/teams-mandate', { hd: '  ', on: true }],
      ['/api/teams-mandate', { hd: 'HD-111111', on: 'oui' }],
      ['/api/teams-mandate', { sessionId: 'pas une session !', on: true }],
      ['/api/teams-mandate', { sessionId: 'aaaa-1111', on: 'oui' }],
      ['/api/teams-mandate', { sessionId: 'aaaa-1111', hd: 'HD-111111', on: true }],
    ];
    for (const [p, j] of cases) expect(await t.handle(p, none, body(j)), p + ' ' + JSON.stringify(j)).toEqual({ status: 200, body: JSON.stringify(INVALID) });
    expect(changed()).toBe(cases.length);
  });

  test('ticket d\'une décision : un identifiant de session réel passe le contrôle de forme', async () => {
    const { t } = make();
    const r = await t.handle('/api/teams-validation-ticket', none, body({ sessionId: 'aaaaaaaa-1111-4222-8333-444444444444', q: 'Q1', hd: 'HD-111111' }));
    expect(r.status).toBe(200);
    expect(JSON.parse(r.body).error).not.toBe('demande invalide');
  });

  test('fil confié à une nouvelle session : le dossier doit être un de ceux proposés', async () => {
    const { t } = make();
    const r = await t.handle('/api/teams-link', none, body({ action: 'attach', chatId: 'pas un chat', sessionId: 'new', cwd: 'C:\\ailleurs' }));
    expect(JSON.parse(r.body)).toEqual({ error: 'dossier non proposé' });
  });

  test('module éteint : la passation ne déplace rien, la libération d\'une session ne lance rien', () => {
    const { t } = make(false);
    expect(t.follow('aaaa-1111', 'bbbb-2222', 1)).toBeNull();
    expect(() => t.kick({ sessions: [{ sessionId: 'aaaa-1111', status: 'idle' }], teams: { sessions: { 'aaaa-1111': [{ status: 'replied' }] } } }, 1)).not.toThrow();
  });

  test('serveur à côté (non principal) : aucune relance du veilleur, même avec une réponse à remettre', () => {
    const { t } = make(true);
    expect(() => t.kick({ sessions: [{ sessionId: 'aaaa-1111', status: 'idle' }], teams: { sessions: { 'aaaa-1111': [{ status: 'replied' }] } } }, 1)).not.toThrow();
    expect(() => t.kick({ sessions: 'x' }, 1)).not.toThrow();
  });

  test('« Envoyer le récap » rend la main tout de suite ; l\'envoi se fait derrière, un second clic est refusé', async () => {
    const chatId = '19:abc@thread.v2', calls: string[][] = [];
    let finish: (e: string | null) => void = () => undefined;
    const { t, dir, changed, notes } = make(true, (args) => { calls.push(args); return new Promise((ok) => { finish = ok; }); });
    writeFileSync(join(dir, '_digests.json'), JSON.stringify({ v: 1, open: { [chatId]: { chatId, label: 'Camille Martin', at: 1, intro: '', outro: '', items: [] } }, sent: [] }));
    const send = { action: 'send', chatId, items: [{ messageId: '1234567', line: 'Un ?' }] };
    expect(JSON.parse((await t.handle('/api/teams-digest', none, body(send))).body)).toEqual({ error: null });
    expect(calls).toEqual([['digest', 'send', chatId]]);
    expect(t.digestSending).toEqual([chatId]);
    expect(JSON.parse((await t.handle('/api/teams-digest', none, body(send))).body).error).toBe('envoi de ce récap déjà en cours');
    expect(calls.length).toBe(1);
    const before = changed();
    finish('envoi refusé : 403');
    await new Promise((ok) => setTimeout(ok, 0));
    expect(t.digestSending).toEqual([]);
    expect(changed()).toBe(before + 1);
    expect(notes).toEqual([['Récap non envoyé : Camille Martin', 'envoi refusé : 403']]);
  });

  test('récap introuvable : refusé tout de suite, rien de lancé', async () => {
    const calls: string[][] = [];
    const { t } = make(true, async (args) => { calls.push(args); return null; });
    for (const chatId of ['19:abc@thread.v2', '__proto__']) {
      const r = JSON.parse((await t.handle('/api/teams-digest', none, body({ action: 'send', chatId, items: [{ messageId: '1234567', line: 'x' }] }))).body);
      expect(r.error, chatId).toBe('récap introuvable (déjà envoyé ou écarté)');
    }
    expect(calls).toEqual([]);
  });
});

test('écran « Canaux suivis » : le veilleur relit les équipes et les canaux (commande « channels --save »)', () => {
  const calls: string[][] = [];
  const { t } = make(true, async (args) => { calls.push(args); return null; });
  t.listChannels();
  expect(calls).toEqual([['channels', '--save']]);
});

describe('TeamsHttp : captures et pièces d\'un message, sur sa carte', () => {
  const SID = '0b3c1d2e-1111-4222-8333-444455556666';
  /** Écrit ce que la commande `attachment` aurait écrit pour ce message de cette session. */
  const put = (temp: string, msg: string, names: string[]) => {
    const d = join(temp, 'sessions-desk-pieces', SID, msg); mkdirSync(d, { recursive: true });
    for (const n of names) writeFileSync(join(d, n), 'x');
  };

  test('la liste suit l\'ordre des messages puis des noms ; une capture est une image ; un id douteux ne lit rien', () => {
    const temp = mkdtempSync(join(root, 't-'));
    put(temp, '1700000000002', ['image-10.png', 'image-2.jpg', 'devis.xlsx']);
    put(temp, '1700000000001', ['image-1.png']);
    const l = listPieces(temp, SID, ['1700000000001', '1700000000002', '1700000000009']);
    expect(l.map((p) => [p.message, p.name, p.image])).toEqual([
      ['1700000000001', 'image-1.png', true], ['1700000000002', 'devis.xlsx', false], ['1700000000002', 'image-2.jpg', true], ['1700000000002', 'image-10.png', true]]);
    expect(l[0]!.path).toBe(join(temp, 'sessions-desk-pieces', SID, '1700000000001', 'image-1.png'));
    expect(listPieces(temp, 'pas-une-session', ['1700000000001'])).toEqual([]);
    expect(listPieces(temp, SID, ['..'])).toEqual([]);
  });

  test('GET /api/teams-pieces : ce qui est déjà écrit, sans lancer le veilleur', async () => {
    const temp = mkdtempSync(join(root, 't-')), runs: string[][] = [];
    put(temp, '1700000000003', ['image-1.png']);
    const { t } = make(true, async (a) => { runs.push(a); return null; }, undefined, temp);
    const r = await t.handle('/api/teams-pieces', new URLSearchParams({ session: SID, ids: '1700000000003' }), body(null));
    expect(JSON.parse(r.body).pieces.map((p: { name: string }) => p.name)).toEqual(['image-1.png']);
    expect(runs).toEqual([]);
  });

  test('« Afficher les pièces » : la commande attachment du veilleur, pour CETTE session, puis ce qu\'elle a écrit', async () => {
    const temp = mkdtempSync(join(root, 't-')), runs: string[][] = [];
    const { t } = make(true, async (a) => { runs.push(a); put(temp, '1700000000004', ['image-1.png']); return null; }, undefined, temp);
    const r = JSON.parse((await t.readPieces(JSON.stringify({ sessionId: SID, chat: '19:abc@thread.v2', ids: ['1700000000004'] }))).body);
    expect(runs).toEqual([['attachment', '--chat', '19:abc@thread.v2', '--message', '1700000000004', '--session', SID]]);
    expect(r.error).toBeNull();
    expect(r.pieces.map((p: { name: string }) => p.name)).toEqual(['image-1.png']);
  });

  test('« Afficher les pièces » : un email, une erreur du veilleur, rien d\'écrit, une demande douteuse, le module éteint', async () => {
    const temp = mkdtempSync(join(root, 't-')), runs: string[][] = [], MAIL = 'AAMkAGI2TG93AAA=';
    const { t } = make(true, async (a) => { runs.push(a); return a.includes('--mail') ? null : 'le veilleur n\'est pas connecté (login)'; }, undefined, temp);
    expect(JSON.parse((await t.readPieces(JSON.stringify({ sessionId: SID, mail: true, ids: [MAIL] }))).body)).toEqual({ error: 'ni capture ni pièce lisible dans ce message', pieces: [] });
    expect(runs.at(-1)).toEqual(['attachment', '--mail', MAIL, '--session', SID]);
    expect(JSON.parse((await t.readPieces(JSON.stringify({ sessionId: SID, chat: '19:abc@thread.v2', ids: ['1700000000005'] }))).body).error).toBe('le veilleur n\'est pas connecté (login)');
    const n = runs.length;
    for (const bad of [{ sessionId: 'x', chat: '19:abc@thread.v2', ids: ['1700000000005'] }, { sessionId: SID, chat: '19:a b', ids: ['1700000000005'] }, { sessionId: SID, chat: '19:abc@thread.v2', ids: ['--out'] }, { sessionId: SID, chat: '19:abc@thread.v2', ids: [] }])
      expect(JSON.parse((await t.readPieces(JSON.stringify(bad))).body).error).toBe('demande invalide');
    expect(runs.length).toBe(n);
    expect(await make(false, async () => null, undefined, temp).t.readPieces('{}')).toEqual({ status: 404, body: '{}' });
  });

  test('annuaire (boîte « Prompt rapide ») : éteint sans rien lancer ; gardé et récent rendu tel quel ; ancien ou absent relu par le veilleur', async () => {
    const runs: string[][] = [], NOW = Date.now();
    const person = { id: '22222222-2222-2222-2222-000000000001', name: 'Camille Martin', upn: 'camille.martin@example.com' };
    let fail: string | null = null;
    const { t, dir } = make(true, async (args) => { runs.push(args); if (!fail) writeFileSync(join(dir, '_directory.json'), JSON.stringify({ v: 1, at: Date.now(), people: [person] })); return fail; });
    expect(JSON.parse((await t.people()).body)).toEqual({ off: true, at: 0, people: [], error: null });
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ modules: { teams: { directory: true } } }));
    // Absent : lu une fois, même pour deux boîtes ouvertes ensemble.
    const both = await Promise.all([t.people(), t.people()]);
    expect(runs).toEqual([['people']]);
    for (const r of both) expect(JSON.parse(r.body)).toMatchObject({ people: [person], error: null });
    // Récent : rien n'est relancé.
    expect(JSON.parse((await t.people()).body).people).toEqual([person]);
    expect(runs).toHaveLength(1);
    // Trop ancien, et le veilleur échoue : l'ancien est rendu avec l'erreur, sans nouvel essai tout de suite.
    writeFileSync(join(dir, '_directory.json'), JSON.stringify({ v: 1, at: NOW - 13 * 3_600_000, people: [person, { id: 5 }, null], more: true }));
    fail = 'jeton refusé : invalid_grant — relancer « login » pour accorder User.ReadBasic.All';
    expect(JSON.parse((await t.people()).body)).toMatchObject({ people: [person], more: true, error: fail });
    expect(JSON.parse((await t.people()).body).error).toBe(fail);
    expect(runs).toHaveLength(2);
    expect(await make(false, async () => null).t.people()).toEqual({ status: 404, body: '{}' });
  });
  test('présence (bandeau des interlocuteurs) : éteinte sans rien lancer ; lue une fois par liste ; récente rendue telle quelle ; un échec garde la dernière lecture', async () => {
    const asks: { args: string[]; raw: string }[] = [], CAMILLE = 'camille.martin@example.com', ALEX = 'alex.durand@example.com';
    const person = { key: CAMILLE, id: '22222222-2222-2222-2222-000000000001', name: 'Camille Martin', upn: CAMILLE, availability: 'Available', activity: 'Available', photo: null };
    let fail: string | null = null;
    const { t, dir } = make(true, undefined, async (args, raw) => { asks.push({ args, raw }); return fail ? { status: 502, body: JSON.stringify({ error: fail }) } : { status: 200, body: JSON.stringify({ v: 1, at: 1, people: (JSON.parse(raw) as { people: string[] }).people.map((key) => ({ ...person, key })) }) }; });
    const ask = async (people: unknown) => JSON.parse((await t.presence(JSON.stringify({ people }))).body);
    // Une demande douteuse ne lance rien ; le réglage éteint non plus.
    for (const bad of [undefined, [], 'x', ['pas une adresse'], [CAMILLE, '--out'], Array.from({ length: 25 }, (_, i) => `p${i}@example.com`)]) expect(await ask(bad)).toEqual({ at: 0, people: [], error: 'demande invalide' });
    expect(JSON.parse((await t.presence('{')).body).error).toBe('demande invalide');
    expect(await ask([CAMILLE])).toEqual({ off: true, at: 0, people: [], error: null });
    expect(asks).toEqual([]);
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ modules: { teams: { presence: true } } }));
    // Deux pages ouvertes ensemble : une seule lecture, l'adresse normalisée.
    const both = await Promise.all([ask([' Camille.Martin@example.com ']), ask([CAMILLE])]);
    expect(asks).toEqual([{ args: ['presence'], raw: JSON.stringify({ people: [CAMILLE] }) }]);
    for (const r of both) { expect(r.people).toEqual([person]); expect(r.error).toBeNull(); expect(r.at).toBeGreaterThan(0); }
    // Récente : rien n'est relancé. Une autre liste a sa propre lecture.
    expect((await ask([CAMILLE])).people).toEqual([person]);
    expect(asks).toHaveLength(1);
    expect((await ask([ALEX, CAMILLE])).people.map((p: { key: string }) => p.key)).toEqual([ALEX, CAMILLE]);
    expect(asks).toHaveLength(2);
    // Le veilleur échoue pour une liste jamais lue : son erreur, et pas de nouvel essai tout de suite.
    fail = 'jeton refusé : invalid_grant — relancer « login » pour accorder Presence.Read.All et User.ReadBasic.All';
    expect(await ask([ALEX])).toEqual({ at: 0, people: [], error: fail });
    expect(await ask([ALEX])).toEqual({ at: 0, people: [], error: fail });
    expect(asks).toHaveLength(3);
    expect(await make(false, undefined, async () => ({ status: 200, body: '{}' })).t.presence(JSON.stringify({ people: [CAMILLE] }))).toEqual({ status: 404, body: '{}' });
  });
  test('message direct (boîte « Prompt rapide ») : la commande direct du veilleur, sa demande sur stdin, son erreur rendue', async () => {
    const runs: [string[], string][] = [];
    let answer: string | null = null;
    const { t, changed } = make(true, async (a, text) => { runs.push([a, text]); return answer; });
    expect(await t.direct(JSON.stringify({ to: ' Camille.Martin@Example.com ', text: 'Bonjour Camille' }))).toEqual({ status: 200, body: JSON.stringify({ error: null }) });
    expect(runs).toEqual([[['direct'], JSON.stringify({ to: 'camille.martin@example.com', text: 'Bonjour Camille' })]]);
    expect(changed()).toBe(1);
    answer = 'envoi refusé : Graph 403';
    expect(JSON.parse((await t.direct(JSON.stringify({ to: '11111111-1111-1111-1111-111111111111', text: 'x' }))).body)).toEqual({ error: 'envoi refusé : Graph 403' });
  });

  test('message direct : demande douteuse refusée sans rien lancer, un envoi à la fois par personne, module éteint', async () => {
    const runs: string[][] = [];
    let end: (v: string | null) => void = () => {};
    const { t } = make(true, (a) => { runs.push(a); return new Promise((done) => { end = done; }); });
    for (const bad of [{ to: 'Camille Martin', text: 'x' }, { to: 'camille.martin@example.com', text: '  ' }, { to: 'camille.martin@example.com' }, { to: 'a@example.com --flag', text: 'x' }, { to: 'camille.martin@example.com', text: 'x'.repeat(8001) }])
      expect(JSON.parse((await t.direct(JSON.stringify(bad))).body), JSON.stringify(bad).slice(0, 60)).toEqual(INVALID);
    expect((await t.direct('pas du json')).status).toBe(400);
    expect((await t.direct('[]')).status).toBe(400);
    expect(runs).toEqual([]);
    const first = t.direct(JSON.stringify({ to: 'camille.martin@example.com', text: 'un' }));
    expect(JSON.parse((await t.direct(JSON.stringify({ to: 'Camille.Martin@example.com', text: 'deux' }))).body).error).toMatch(/déjà en cours d’envoi/);
    expect(runs).toHaveLength(1);
    end(null); expect(JSON.parse((await first).body)).toEqual({ error: null });
    expect(await make(false, async () => null).t.direct(JSON.stringify({ to: 'camille.martin@example.com', text: 'x' }))).toEqual({ status: 404, body: '{}' });
  });
});
