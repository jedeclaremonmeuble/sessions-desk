// Équipe (src/team.ts) : le réglage, qui peut déposer un transfert, le paquet, quand une session peut être transférée,
// et le déroulé complet — note écrite, paquet envoyé, reçu dans la boîte d'un autre poste — avec de faux postes.
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { PROTECTED } from '../src/config-edit.ts';
import { modulesView, parseModules } from '../src/modules.ts';
import type { Session } from '../src/state.ts';
import { acceptPrompt, cannotSend, cleanRepo, Inbox, MAX_NOTE_BYTES, MAX_PENDING, membersView, nextStep, offerAccess, parseOffer, parseTeam, Transfers, transferPrompt, type Item, type Member, type Offer, type OfferCaller, type Transfer } from '../src/team.ts';

const NOW = 1_800_000_000_000;
const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222';
const dir = mkdtempSync(join(tmpdir(), 'sd-team-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const env = { home: 'C:\\Users\\moi', localAppData: 'C:\\Users\\moi\\AppData\\Local', temp: 'C:\\Temp' };

const ALEX: Member = { name: 'Alex', login: 'alex@example.com', machine: 'alex-pc' };
const team = { members: [ALEX], receive: true };
const NOTE = '# Passation\n\n' + 'Le travail en est là, voici ce qui reste à faire. '.repeat(10);
const offer = (o: Partial<Offer> = {}): Offer => ({ v: 1, id: B, title: 'Chantier A', note: NOTE, message: 'bon courage', sessionId: A,
  repo: 'https://git.example.com/moi/appli.git', branch: 'feat/x', commit: 'abcdef1234567890', ahead: 0, dirty: 0, tags: [{ axis: 'domaine', v: 'Facturation' }], sentAt: NOW, ...o });
const sess = (o: Record<string, unknown> = {}): Session => ({
  pid: 101, sessionId: A, title: 'Chantier A', status: 'idle', headless: false, gitDir: '', git: null,
  statusSince: NOW - 60_000, cwd: 'C:\\code\\depot', ...o,
}) as Session;
const job = (o: Partial<Transfer> = {}): Transfer => ({ id: B, from: A, fromPid: 101, title: 'Chantier A', cwd: 'C:\\code\\depot', file: 'x.md', to: 'Alex', machine: 'alex-pc',
  message: '', ahead: 0, dirty: 0, stage: 'writing', at: NOW - 60_000, stageAt: NOW - 60_000, note: null, ...o });

describe('réglage modules.team', () => {
  test('absent ou sans membre valide : module éteint', () => {
    for (const v of [undefined, null, 3, {}, { members: [] }, { members: 'Alex' }, { members: [{ name: 'Alex' }] },
      { members: [{ name: 'Alex', login: 'pas-une-identite', machine: 'alex-pc' }] }, { members: [{ name: 'Alex', login: 'alex@example.com', machine: 'nom avec espace' }] }]) expect(parseTeam(v)).toBeNull();
    expect(modulesView(parseModules({ modules: {} }, env)).team).toBe(false);
  });
  test('membres complets gardés, identité et poste en minuscules, doublons écartés, 30 au plus', () => {
    const t = parseTeam({ members: [{ name: ' Alex ', login: 'Alex@Example.com', machine: 'ALEX-PC' }, { name: 'Sam', login: 'alex@example.com', machine: 'sam-pc' },
      { name: 'alex', login: 'autre@example.com', machine: 'autre' }, { name: 'Sam', login: 'sam@example.com', machine: 'sam-pc' }, 3] });
    expect(t).toEqual({ members: [ALEX, { name: 'Sam', login: 'sam@example.com', machine: 'sam-pc' }], receive: true });
    expect(parseTeam({ members: [ALEX], receive: false })!.receive).toBe(false);
    const many = Array.from({ length: 40 }, (_, i) => ({ name: `M${i}`, login: `m${i}@example.com`, machine: `pc-${i}` }));
    expect(parseTeam({ members: many })!.members).toHaveLength(30);
    expect(modulesView(parseModules({ modules: { team: { members: [ALEX] } } }, env)).team).toBe(true);
  });
  test('la page reçoit les noms et les postes, jamais les identités ; la clé ne se change pas depuis la page', () => {
    expect(membersView(team)).toEqual([{ name: 'Alex', machine: 'alex-pc' }]);
    expect(JSON.stringify(membersView(team))).not.toContain('@');
    expect(PROTECTED).toContain('modules.team');
  });
});

describe('qui peut déposer un transfert', () => {
  const ok: OfferCaller = { remote: true, login: 'alex@example.com', method: 'POST', origin: undefined, peer: true, writable: true };
  test('un membre déclaré, de serveur à serveur, par le tailnet', () => {
    expect(offerAccess(team, ok)).toEqual({ member: ALEX });
    expect(offerAccess(team, { ...ok, login: ' Alex@Example.COM ' })).toEqual({ member: ALEX });
  });
  test('module éteint : la route n’existe pas', () => { expect(offerAccess(null, ok)).toEqual({ status: 404, error: '' }); });
  test('tout le reste est refusé (403)', () => {
    const cases: [string, { [K in keyof OfferCaller]?: OfferCaller[K] | undefined }][] = [
      ['identité inconnue de l’équipe', { login: 'intrus@example.com' }],
      ['pas d’identité Tailscale', { login: undefined }],
      ['identité vide', { login: '' }],
      ['appel local (identité non attestée)', { remote: false }],
      ['depuis une page (Origin)', { origin: 'https://alex-pc.example.ts.net' }],
      ['sans l’en-tête des appels entre postes', { peer: false }],
      ['GET', { method: 'GET' }],
      ['serveur en lecture seule', { writable: false }],
    ];
    for (const [name, c] of cases) expect(offerAccess(team, { ...ok, ...c } as OfferCaller), name).toMatchObject({ status: 403 });
    expect(offerAccess({ ...team, receive: false }, ok), 'poste qui ne reçoit pas').toMatchObject({ status: 403 });
  });
});

describe('le paquet', () => {
  test('bien formé : gardé, borné, sans champ inattendu', () => {
    const o = parseOffer({ ...offer(), intrus: 'x', title: 'a\nb' + 'x'.repeat(400), commit: 'ABC', tags: [{ axis: 'domaine', v: 'F' }, { axis: '', v: 'x' }, 3] }) as Offer;
    expect(Object.keys(o).sort()).toEqual(['ahead', 'branch', 'commit', 'dirty', 'id', 'message', 'note', 'repo', 'sentAt', 'sessionId', 'tags', 'title', 'v']);
    expect(o.title).toHaveLength(200); expect(o.title).not.toMatch(/[\r\n]/);
    expect(o.commit).toBe(''); expect(o.tags).toEqual([{ axis: 'domaine', v: 'F' }]);
  });
  test('refusé : version, identifiants, note absente, trop courte ou trop grosse', () => {
    for (const bad of [null, 3, [], {}, offer({ v: 2 as 1 }), offer({ id: 'x' }), offer({ sessionId: '../x' }), offer({ note: 'court' }), { ...offer(), note: 3 },
      offer({ note: 'x'.repeat(MAX_NOTE_BYTES + 1) })]) expect(typeof parseOffer(bad)).toBe('string');
  });
  test('adresse du dépôt : sans identifiants', () => {
    expect(cleanRepo('https://jeton:secret@git.example.com/moi/appli.git')).toBe('https://git.example.com/moi/appli.git');
    expect(cleanRepo('git@git.example.com:moi/appli.git')).toBe('git@git.example.com:moi/appli.git');
    expect((parseOffer(offer({ repo: 'https://jeton@git.example.com/x.git' })) as Offer).repo).toBe('https://git.example.com/x.git');
  });
});

describe('quand une session peut être transférée', () => {
  test('inactive, avec un dossier, sans passation ni transfert en cours', () => {
    expect(cannotSend(sess(), ALEX, [], false, false)).toBeNull();
    expect(cannotSend(sess(), undefined, [], false, false)?.error).toMatch(/membre inconnu/);
    expect(cannotSend(undefined, ALEX, [], false, false)?.error).toMatch(/introuvable/);
    expect(cannotSend(sess({ headless: true }), ALEX, [], false, false)?.error).toMatch(/automate/);
    expect(cannotSend(sess({ status: 'busy' }), ALEX, [], false, false)?.error).toMatch(/inactive/);
    expect(cannotSend(sess({ cwd: '' }), ALEX, [], false, false)?.error).toMatch(/dossier/);
    expect(cannotSend(sess(), ALEX, [job()], false, false)?.error).toMatch(/déjà en cours/);
    expect(cannotSend(sess(), ALEX, [job({ stage: 'sent' })], false, false)).toBeNull();
    expect(cannotSend(sess(), ALEX, [], true, false)?.error).toMatch(/déjà en cours/);
  });
  test('travail qui n’est pas dans le dépôt : refusé, sauf à insister', () => {
    const git = (o: object) => sess({ git: { branch: 'feat/x', upstream: 'origin/feat/x', ahead: 0, nFiles: 0, ...o } });
    expect(cannotSend(git({}), ALEX, [], false, false)).toBeNull();
    expect(cannotSend(git({ upstream: null }), ALEX, [], false, false)).toMatchObject({ forceable: true, error: expect.stringMatching(/n'est pas poussée/) });
    expect(cannotSend(git({ ahead: 2 }), ALEX, [], false, false)).toMatchObject({ forceable: true, error: expect.stringMatching(/2 commit/) });
    expect(cannotSend(git({ nFiles: 3 }), ALEX, [], false, false)).toMatchObject({ forceable: true, error: expect.stringMatching(/3 fichier/) });
    expect(cannotSend(git({ ahead: 2, nFiles: 3 }), ALEX, [], false, true)).toBeNull();
    // Insister ne passe pas outre le reste.
    expect(cannotSend(sess({ status: 'busy' }), ALEX, [], false, true)?.forceable).toBeUndefined();
  });
  test('note écrite ET session revenue au repos après la consigne : envoi ; sinon attente, puis échec à 20 min', () => {
    const j = job();
    expect(nextStep(j, [sess({ statusSince: NOW - 90_000 })], 5000, NOW)).toEqual({ kind: 'wait' });
    expect(nextStep(j, [sess({ status: 'busy', statusSince: NOW - 1000 })], 5000, NOW)).toEqual({ kind: 'wait' });
    expect(nextStep(j, [sess({ statusSince: NOW - 1000 })], 50, NOW)).toEqual({ kind: 'wait' });
    expect(nextStep(j, [sess({ statusSince: NOW - 1000 })], 5000, NOW)).toEqual({ kind: 'send' });
    expect(nextStep(j, [], 5000, NOW).kind).toBe('fail');
    expect(nextStep(j, [sess({ statusSince: NOW - 90_000 })], -1, NOW + 21 * 60_000).kind).toBe('fail');
    expect(nextStep(job({ stage: 'sending' }), [], 5000, NOW)).toEqual({ kind: 'wait' });
  });
  test('consigne : une ligne, le fichier en entier, le destinataire nommé', () => {
    const p = transferPrompt('/handoff', 'C:\\state\\team-out\\a.md', 'Alex');
    expect(p.startsWith('/handoff ')).toBe(true); expect(p).not.toMatch(/[\r\n]/);
    expect(p).toContain('C:\\state\\team-out\\a.md'); expect(p).toContain('Alex'); expect(p.length).toBeLessThan(4000);
  });
});

describe('boîte de réception', () => {
  test('dépôt gardé sur disque, relu au redémarrage ; un paquet déjà reçu n’est pas réécrit', () => {
    const d = join(dir, 'inbox-1'); const box = new Inbox(d);
    expect(box.receive(ALEX, offer(), NOW)).toEqual({ status: 200, body: { ok: true } });
    expect(box.receive(ALEX, offer({ title: 'autre' }), NOW + 5)).toEqual({ status: 200, body: { ok: true, known: true } });
    expect(box.receive(ALEX, { v: 1 }, NOW).status).toBe(400);
    const again = new Inbox(d);
    expect(again.view()).toEqual([expect.objectContaining({ id: B, from: 'Alex', title: 'Chantier A', state: 'new', session: null, receivedAt: NOW, noteBytes: Buffer.byteLength(NOTE) })]);
    expect(again.view()[0]).not.toHaveProperty('note');
    expect(again.get(B)!.note).toBe(NOTE);
  });
  test('l’expéditeur affiché est le membre attesté, pas ce que dit le paquet', () => {
    const box = new Inbox(join(dir, 'inbox-2'));
    box.receive(ALEX, { ...offer(), from: 'Quelqu’un d’autre', state: 'accepted', session: A }, NOW);
    expect(box.get(B)).toMatchObject({ from: 'Alex', state: 'new', session: null });
  });
  test('pleine : refus ; un transfert traité libère sa place et s’efface après 30 jours', () => {
    const d = join(dir, 'inbox-3'); const box = new Inbox(d);
    const id = (i: number): string => `${String(i).padStart(8, '0')}-0000-4000-8000-000000000000`;
    for (let i = 0; i < MAX_PENDING; i++) expect(box.receive(ALEX, offer({ id: id(i) }), NOW).status).toBe(200);
    expect(box.receive(ALEX, offer({ id: id(99) }), NOW).status).toBe(429);
    box.mark(box.get(id(0))!, 'dismissed', null, NOW);
    expect(box.receive(ALEX, offer({ id: id(99) }), NOW + 1).status).toBe(200);
    expect(box.receive(ALEX, offer({ id: id(98) }), NOW + 31 * 24 * 3600_000).status).toBe(429);   // l'écarté est parti, les 50 autres attendent toujours
    expect(box.get(id(0))).toBeUndefined();
    expect(readdirSync(d)).not.toContain(`${id(0)}.json`);
  });
  test('premier message de la session ouverte : la note, où en est le travail, les réserves, le mot', () => {
    const it: Item = { ...offer({ ahead: 2, dirty: 1 }), from: 'Alex', receivedAt: NOW, state: 'new', stateAt: NOW, session: null };
    const p = acceptPrompt(it, 'C:\\state\\team-inbox\\b.md');
    for (const s of ['Alex', 'C:\\state\\team-inbox\\b.md', 'feat/x', 'abcdef123456', 'https://git.example.com/moi/appli.git', '2 commit', 'bon courage', 'attends mon accord']) expect(p).toContain(s);
    expect(acceptPrompt({ ...it, ahead: 0, dirty: 0, repo: '', branch: '', commit: '', message: '' }, 'f.md')).not.toMatch(/Attention|Son mot|Le travail en est là/);
  });
});

describe('déroulé complet', () => {
  function world(name: string, o: { fetchStatus?: number; down?: boolean; origin?: string | null } = {}) {
    const state = join(dir, name), sent: { pid: number; text: string }[] = [], calls: { url: string; init: RequestInit }[] = [], notified: Transfer[] = [];
    const theirs = new Inbox(join(dir, name + '-theirs'));
    const mk = (): Transfers => new Transfers({
      sf: (n) => join(state, n), team: () => team, selfOrigin: () => (o.origin === undefined ? 'https://mon-pc.example.ts.net' : o.origin),
      send: async (pid, text) => { sent.push({ pid, text }); return null; },
      commands: () => ['/mcp', '/handoff'], handingOff: () => false, tags: () => [{ axis: 'domaine', v: 'Facturation' }], newId: () => B,
      git: async () => ({ repo: 'https://git.example.com/moi/appli.git', branch: 'feat/x', commit: 'abcdef1234567890' }),
      fetch: async (url, init) => {
        calls.push({ url, init });
        if (o.down) throw Object.assign(new Error('fetch failed'), { cause: { code: 'ENOTFOUND' } });
        if (o.fetchStatus) return new Response(JSON.stringify({ error: 'refusé là-bas' }), { status: o.fetchStatus });
        const r = theirs.receive({ name: 'Moi', login: 'moi@example.com', machine: 'mon-pc' }, JSON.parse(String(init.body)), NOW);
        return new Response(JSON.stringify(r.body), { status: r.status });
      },
      notify: (j) => notified.push({ ...j }),
    });
    return { state, sent, calls, notified, theirs, mk };
  }
  const file = (text: string): string => /fichier (\S+\.md)/.exec(text)![1]!;

  test('la consigne part, la note est écrite, le paquet arrive dans la boîte du collègue', async () => {
    const w = world('ok'); const t = w.mk();
    expect(await t.start(sess(), 'alex', '  à toi  ')).toEqual({ error: null });
    expect(w.sent).toHaveLength(1); expect(w.sent[0]!.pid).toBe(101);
    expect(t.jobs[0]).toMatchObject({ stage: 'writing', to: 'Alex', machine: 'alex-pc', message: 'à toi' });
    expect(t.tick([sess({ statusSince: Date.now() + 1000 })])).toHaveLength(0);   // pas encore de note
    expect(t.jobs[0]!.stage).toBe('writing');
    writeFileSync(file(w.sent[0]!.text), NOTE);
    const runs = t.tick([sess({ statusSince: Date.now() + 1000 })]);
    expect(runs).toHaveLength(1); expect(t.jobs[0]!.stage).toBe('sending');
    await Promise.all(runs);
    expect(t.jobs[0]).toMatchObject({ stage: 'sent', note: null });
    expect(w.calls[0]!.url).toBe('https://alex-pc.example.ts.net/api/team/offer');
    expect(w.calls[0]!.init.headers).toMatchObject({ 'x-sd-peer': '1' });
    expect(w.calls[0]!.init.headers).not.toHaveProperty('origin');
    expect(w.theirs.get(B)).toMatchObject({ from: 'Moi', title: 'Chantier A', note: NOTE, message: 'à toi', branch: 'feat/x', sessionId: A, tags: [{ axis: 'domaine', v: 'Facturation' }] });
    expect(w.notified.map((j) => j.stage)).toEqual(['sent']);
    expect(t.view()[0]).not.toHaveProperty('file'); expect(t.view()[0]).not.toHaveProperty('cwd');
    // Relu au redémarrage.
    expect(w.mk().jobs[0]).toMatchObject({ id: B, stage: 'sent' });
  });
  test('membre inconnu, skill absent, module éteint : rien ne part', async () => {
    const w = world('refus'); const t = w.mk();
    expect((await t.start(sess(), 'Inconnu', '')).error).toMatch(/membre inconnu/);
    expect(w.sent).toHaveLength(0); expect(t.jobs).toHaveLength(0);
    const noSkill = new Transfers({ ...t.deps, commands: () => ['/mcp'] });
    expect((await noSkill.start(sess(), 'Alex', '')).error).toMatch(/handoff/);
    const off = new Transfers({ ...t.deps, team: () => null });
    expect((await off.start(sess(), 'Alex', '')).error).toMatch(/team/);
  });
  test('poste injoignable, refus d’en face, identité inconnue : raté, avec la raison', async () => {
    for (const [name, o, re] of [['down', { down: true }, /injoignable \(ENOTFOUND\)/], ['403', { fetchStatus: 403 }, /refusé là-bas/], ['sans-id', { origin: null }, /identité Tailscale/]] as const) {
      const w = world(name, o); const t = w.mk();
      await t.start(sess(), 'Alex', '');
      writeFileSync(file(w.sent[0]!.text), NOTE);
      await Promise.all(t.tick([sess({ statusSince: Date.now() + 1000 })]));
      expect(t.jobs[0]!.stage, name).toBe('failed'); expect(t.jobs[0]!.note, name).toMatch(re);
      expect(w.notified.map((j) => j.stage)).toEqual(['failed']);
      // Raté : la session peut être transférée de nouveau.
      expect(cannotSend(sess(), ALEX, t.jobs, false, false)).toBeNull();
    }
  });
  test('serveur redémarré pendant l’envoi : marqué raté, jamais renvoyé seul', async () => {
    const w = world('restart'); const t = w.mk();
    await t.start(sess(), 'Alex', '');
    writeFileSync(file(w.sent[0]!.text), NOTE);
    t.jobs[0]!.stage = 'sending'; writeFileSync(join(w.state, 'sessions-dashboard-team-out.json'), JSON.stringify({ jobs: t.jobs }));
    const after = w.mk();
    expect(after.jobs[0]).toMatchObject({ stage: 'failed', note: expect.stringMatching(/redémarré/) });
    expect(after.tick([sess({ statusSince: Date.now() + 1000 })])).toHaveLength(0);
  });
});
