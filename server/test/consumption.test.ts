// Consommation par compte (consumption.ts) : repli d'une ligne de transcript, semaine d'un compte, classement des
// sessions, et la lecture incrémentale d'un dossier `projects` jetable.
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { applyUseLine, Consumption, consumptionReport, consumptionView, HOUR, modelRate, newUseFold, readAccountsSeen, rememberAccount, weekWindow, WEEK, type Use } from '../src/consumption.ts';
import { DEFAULT_MODELS, parseUiAccounts } from '../src/modules.ts';
import { validate as validateConfig } from '../src/schema.ts';

const NOW = Date.UTC(2026, 10, 20, 9, 0);
const iso = (t: number): string => new Date(t).toISOString();
const org = (o: string, t = NOW): string => JSON.stringify({ type: 'attachment', attachment: { type: 'credential_org', organizationUuid: o }, timestamp: iso(t) });
const reply = (id: string, u: Record<string, unknown>, o: { t?: number; model?: string; side?: boolean } = {}): string =>
  JSON.stringify({ type: 'assistant', isSidechain: !!o.side, timestamp: iso(o.t ?? NOW), message: { id, model: o.model ?? 'claude-opus-4', usage: u } });
const cellsOf = (f: { cells: Map<string, Use> }): Record<string, Use> => Object.fromEntries(f.cells);
const H = Math.floor(NOW / HOUR);

describe('applyUseLine', () => {
  test('une réponse : ses tokens vont à l’organisation en cours, à son heure et à son modèle', () => {
    const f = newUseFold();
    applyUseLine(f, org('org-a'));
    applyUseLine(f, reply('m1', { input_tokens: 10, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000, output_tokens: 50 }));
    expect(cellsOf(f)).toEqual({ [`org-a|${H}|claude-opus-4`]: [10, 100, 0, 1000, 50] });
  });
  test('cache écrit pour une heure : compté à part du cache de 5 minutes', () => {
    const f = newUseFold();
    applyUseLine(f, reply('m1', { input_tokens: 1, cache_creation_input_tokens: 300, cache_creation: { ephemeral_1h_input_tokens: 200, ephemeral_5m_input_tokens: 100 }, output_tokens: 2 }));
    expect(cellsOf(f)).toEqual({ [`|${H}|claude-opus-4`]: [1, 100, 200, 0, 2] });
  });
  test('la même réponse écrite en plusieurs lignes ne compte qu’une fois, au plus grand relevé', () => {
    const f = newUseFold();
    applyUseLine(f, reply('m1', { input_tokens: 10, output_tokens: 5 }));
    applyUseLine(f, reply('m1', { input_tokens: 10, output_tokens: 40 }));
    applyUseLine(f, reply('m1', { input_tokens: 10, output_tokens: 40 }));
    applyUseLine(f, reply('m2', { input_tokens: 1, output_tokens: 1 }));
    expect(cellsOf(f)).toEqual({ [`|${H}|claude-opus-4`]: [11, 0, 0, 0, 41] });
  });
  test('changement de compte en cours de session : la suite va à la nouvelle organisation', () => {
    const f = newUseFold();
    applyUseLine(f, org('org-a'));
    applyUseLine(f, reply('m1', { output_tokens: 5 }));
    applyUseLine(f, org('org-b'));
    applyUseLine(f, reply('m2', { output_tokens: 7 }, { t: NOW + 2 * HOUR, model: 'claude-haiku-4' }));
    expect(cellsOf(f)).toEqual({ [`org-a|${H}|claude-opus-4`]: [0, 0, 0, 0, 5], [`org-b|${H + 2}|claude-haiku-4`]: [0, 0, 0, 0, 7] });
  });
  test('ignorés : ligne illisible, autre type, réponse sans appel au modèle, sans date, sans identifiant ; un sous-agent compte', () => {
    const f = newUseFold();
    applyUseLine(f, '{pas du json');
    applyUseLine(f, JSON.stringify({ type: 'user', timestamp: iso(NOW), toolUseResult: { usage: { input_tokens: 9, output_tokens: 9 } } }));
    applyUseLine(f, reply('m0', { output_tokens: 9 }, { model: '<synthetic>' }));
    applyUseLine(f, JSON.stringify({ type: 'assistant', message: { id: 'm1', model: 'claude-opus-4', usage: { output_tokens: 9 } } }));
    applyUseLine(f, JSON.stringify({ type: 'assistant', timestamp: iso(NOW), message: { model: 'claude-opus-4', usage: { output_tokens: 9 } } }));
    expect(f.cells.size).toBe(0);
    applyUseLine(f, reply('m2', { output_tokens: 3 }, { side: true }));
    expect(cellsOf(f)).toEqual({ [`|${H}|claude-opus-4`]: [0, 0, 0, 0, 3] });
  });
  test('une réponse déjà comptée par un autre fichier (session reprise) n’est pas recomptée', () => {
    const f = newUseFold();
    applyUseLine(f, reply('m1', { output_tokens: 5 }), () => false);
    applyUseLine(f, reply('m2', { output_tokens: 7 }), () => true);
    expect(cellsOf(f)).toEqual({ [`|${H}|claude-opus-4`]: [0, 0, 0, 0, 7] });
  });
});

describe('weekWindow', () => {
  test('les 7 jours qui finissent à la remise ; remise passée : la semaine suivante ; sans relevé : les 7 derniers jours', () => {
    expect(weekWindow(NOW + 2 * 24 * HOUR, NOW)).toEqual({ from: NOW - 5 * 24 * HOUR, to: NOW + 2 * 24 * HOUR });
    expect(weekWindow(NOW - HOUR, NOW)).toEqual({ from: NOW - HOUR, to: NOW - HOUR + WEEK });
    expect(weekWindow(NOW - 8 * 24 * HOUR, NOW)).toEqual({ from: NOW - 24 * HOUR, to: NOW + 6 * 24 * HOUR });
    expect(weekWindow(null, NOW)).toEqual({ from: NOW - WEEK, to: NOW });
    expect(weekWindow(NOW + 30 * 24 * HOUR, NOW)).toEqual({ from: NOW - WEEK, to: NOW });   // relevé incohérent
  });
});

describe('consumptionView', () => {
  const win = () => ({ from: NOW - WEEK, to: NOW + HOUR });
  const file = (sid: string, cells: Record<string, Use>, fallback = '') => ({ sid, cells: new Map(Object.entries(cells)), fallback });
  test('poids = tokens × prix relatifs × coût du modèle ; sessions triées, part de chacune', () => {
    const v = consumptionView([
      file('s1', { [`o|${H}|claude-opus-4`]: [100, 0, 0, 1000, 20] }),                    // 100 + 100 + 100 = 300
      file('s2', { [`o|${H}|claude-haiku-4`]: [0, 0, 0, 0, 800], [`o|${H - 1}|claude-opus-4`]: [0, 80, 50, 0, 0] }),   // 4000 × 0,025 = 100, puis 100 + 100 = 200 → 300
      file('s3', { [`o|${H}|claude-opus-4`]: [400, 0, 0, 0, 0] }),
    ], win, (m) => modelRate(DEFAULT_MODELS, m));
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({ org: 'o', weight: 1000, out: 820, count: 3 });
    expect(v[0]!.sessions.map((s) => [s.sid, s.weight, s.share, s.out])).toEqual([['s3', 400, 0.4, 0], ['s1', 300, 0.3, 20], ['s2', 300, 0.3, 800]]);
    expect(v[0]!.sessions[2]!.models).toEqual(['claude-opus-4', 'claude-haiku-4']);
  });
  test('chaque organisation dans SA semaine ; hors fenêtre : rien ; les plus lourdes d’abord', () => {
    const v = consumptionView([
      file('s1', { [`a|${H}|m`]: [10, 0, 0, 0, 0], [`a|${H - 200}|m`]: [999, 0, 0, 0, 0], [`b|${H}|m`]: [50, 0, 0, 0, 0] }),
      file('s2', { [`c|${H - 30}|m`]: [5, 0, 0, 0, 0] }),
    ], (o) => (o === 'c' ? { from: NOW - 24 * HOUR, to: NOW } : { from: NOW - WEEK, to: NOW + HOUR }), () => 1);
    expect(v.map((a) => [a.org, a.weight, a.count])).toEqual([['b', 50, 1], ['a', 10, 1]]);
  });
  test('un sous-agent sans organisation prend celle de sa session ; `top` borne la liste, pas le total', () => {
    const v = consumptionView([
      file('s1', { [`|${H}|m`]: [30, 0, 0, 0, 0] }, 'a'), file('s1', { [`a|${H}|m`]: [20, 0, 0, 0, 0] }),
      file('s2', { [`a|${H}|m`]: [40, 0, 0, 0, 0] }), file('s3', { [`|${H}|m`]: [10, 0, 0, 0, 0] }),
    ], win, () => 1, 1);
    expect(v.map((a) => [a.org, a.weight, a.count, a.sessions.map((s) => s.sid)])).toEqual([['a', 90, 2, ['s1']], ['', 10, 1, ['s3']]]);
    expect(v[0]!.sessions[0]!.share).toBeCloseTo(50 / 90);
  });
});

describe('comptes déjà vus (organisation → compte)', () => {
  test('un compte nouveau ou changé complète la table ; rien à apprendre : le même objet', () => {
    const a = { uuid: 'u1', email: 'alex@example.com', org: 'org-a' };
    const one = rememberAccount({}, a);
    expect(one).toEqual({ 'org-a': { uuid: 'u1', email: 'alex@example.com' } });
    expect(rememberAccount(one, a)).toBe(one);
    expect(rememberAccount(one, null)).toBe(one);
    expect(rememberAccount(one, { uuid: 'u2', email: 'sam@example.com', org: '' })).toBe(one);
    expect(rememberAccount(one, { uuid: 'u2', email: 'sam@example.com', org: 'org-a' })['org-a']).toEqual({ uuid: 'u2', email: 'sam@example.com' });
  });
  test('relu du disque : seules les entrées bien formées', () => {
    expect(readAccountsSeen({ 'org-a': { uuid: 'u1', email: 'alex@example.com', autre: 1 }, 'org-b': { uuid: '' }, 'org-c': 'x' })).toEqual({ 'org-a': { uuid: 'u1', email: 'alex@example.com' } });
    for (const v of [null, [], 'x', 3]) expect(readAccountsSeen(v)).toEqual({});
  });
});

describe('lecture des transcripts (Consumption)', () => {
  const root = mkdtempSync(join(tmpdir(), 'sd-consumption-'));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const S1 = '11111111-1111-4111-8111-111111111111', S2 = '22222222-2222-4222-8222-222222222222', S3 = '33333333-3333-4333-8333-333333333333';
  const proj = join(root, 'C--code-appli'); mkdirSync(proj, { recursive: true });
  const now = Date.now(), h = Math.floor(now / HOUR);
  const filler = JSON.stringify({ type: 'user', timestamp: iso(now), message: { content: 'x'.repeat(2000) } });
  const view = (c: Consumption) => consumptionView(c.files(), () => ({ from: now - WEEK, to: now + HOUR }), () => 1);

  test('première lecture, puis seulement ce qui a été ajouté ; un fichier trop ancien est laissé', async () => {
    writeFileSync(join(proj, S1 + '.jsonl'), [org('org-a', now), filler, reply('m1', { input_tokens: 100 }, { t: now }), ''].join('\n'));
    writeFileSync(join(proj, S3 + '.jsonl'), [org('org-a', now), reply('vieux', { input_tokens: 999 }, { t: now }), ''].join('\n'));
    const old = new Date(now - WEEK - 3 * HOUR); utimesSync(join(proj, S3 + '.jsonl'), old, old);
    const c = new Consumption(() => root);
    await c.scan(now);
    expect(c.progress).toMatchObject({ scanning: false, done: 1, total: 1 });
    expect(view(c).map((a) => [a.org, a.weight, a.count])).toEqual([['org-a', 100, 1]]);
    await c.scan(now);
    expect(c.progress).toMatchObject({ done: 0, total: 0 });                         // inchangé : rien n'est rouvert
    // Une ligne en cours d'écriture (sans fin de ligne) attend la lecture suivante.
    appendFileSync(join(proj, S1 + '.jsonl'), reply('m2', { input_tokens: 50 }, { t: now }) + '\n' + reply('m3', { input_tokens: 7 }, { t: now }));
    await c.scan(now);
    expect(view(c)[0]!.weight).toBe(150);
    appendFileSync(join(proj, S1 + '.jsonl'), '\n');
    await c.scan(now);
    expect(view(c)[0]!.weight).toBe(157);
  });
  test('historique recopié dans une autre session : compté une fois ; sous-agent : à sa session, sous son organisation', async () => {
    writeFileSync(join(proj, S2 + '.jsonl'), [org('org-b', now), reply('m1', { input_tokens: 100 }, { t: now }), reply('n1', { input_tokens: 30 }, { t: now }), ''].join('\n'));
    mkdirSync(join(proj, S2, 'subagents'), { recursive: true });
    writeFileSync(join(proj, S2, 'subagents', 'agent-a1.jsonl'), [reply('a1', { input_tokens: 5 }, { t: now, side: true }), ''].join('\n'));
    const c = new Consumption(() => root);
    await c.scan(now);
    const v = view(c);
    expect(v.reduce((n, a) => n + a.weight, 0)).toBe(157 + 30 + 5);
    expect(v.find((a) => a.org === 'org-b')).toMatchObject({ weight: 35, count: 1, sessions: [{ sid: S2, weight: 35 }] });
    expect([...c.files()].some((f) => f.cells.has(`|${h}|claude-opus-4`) && f.fallback === 'org-b')).toBe(true);
  });
  test('agents d\'un workflow de la session : comptés à leur session ; le journal de l\'exécution ne l\'est pas', async () => {
    const run = join(proj, S2, 'subagents', 'workflows', 'wf_abc-123');
    mkdirSync(run, { recursive: true }); mkdirSync(join(proj, S2, 'subagents', 'workflows', 'autre-chose'), { recursive: true });
    writeFileSync(join(run, 'agent-w1.jsonl'), [reply('w1', { input_tokens: 7 }, { t: now, side: true }), ''].join('\n'));
    writeFileSync(join(run, 'agent-w2.jsonl'), [reply('w2', { input_tokens: 11 }, { t: now, side: true }), ''].join('\n'));
    writeFileSync(join(run, 'journal.jsonl'), [reply('j1', { input_tokens: 1000 }, { t: now, side: true }), ''].join('\n'));
    writeFileSync(join(proj, S2, 'subagents', 'workflows', 'autre-chose', 'agent-x1.jsonl'), [reply('x1', { input_tokens: 1000 }, { t: now, side: true }), ''].join('\n'));
    const c = new Consumption(() => root);
    await c.scan(now);
    expect(view(c).find((a) => a.org === 'org-b')).toMatchObject({ weight: 35 + 7 + 11, count: 1, sessions: [{ sid: S2, weight: 35 + 7 + 11 }] });
    rmSync(join(proj, S2, 'subagents', 'workflows'), { recursive: true, force: true });
  });
  test('réécrit plus court : relu du début ; supprimé : oublié', async () => {
    const c = new Consumption(() => root);
    await c.scan(now);
    writeFileSync(join(proj, S1 + '.jsonl'), [org('org-a', now), reply('z1', { input_tokens: 8 }, { t: now }), ''].join('\n'));
    rmSync(join(proj, S2), { recursive: true }); rmSync(join(proj, S2 + '.jsonl'));
    await c.scan(now);
    expect(view(c).map((a) => [a.org, a.weight])).toEqual([['org-a', 8]]);
  });
  test('le rapport : compte nommé d’après l’organisation, titre de chaque session, lecture lancée sans être attendue', async () => {
    const c = new Consumption(() => root);
    const o = { seen: { 'org-a': { uuid: 'u1', email: 'alex@example.com' } }, resetOf: () => null, models: DEFAULT_MODELS, meta: (sid: string) => ({ title: 'Titre ' + sid.slice(0, 4), cwd: 'C:\\code\\appli' }) };
    const first = consumptionReport(c, now, o);
    expect(first).toMatchObject({ scanning: true, at: 0, accounts: [] });
    for (let i = 0; i < 200 && c.progress.scanning; i++) await new Promise((r) => setTimeout(r, 10));
    const r = consumptionReport(c, now, o);
    expect(r.scanning).toBe(false);
    expect(r.accounts).toMatchObject([{ org: 'org-a', email: 'alex@example.com', weight: 8, sessions: [{ sid: S1, share: 1, title: 'Titre 1111', cwd: 'C:\\code\\appli' }] }]);
    expect(consumptionReport(c, now, { ...o, seen: {} }).accounts[0]!.email).toBeNull();
  });
  test('dossier absent : rien, sans erreur', async () => {
    const c = new Consumption(() => join(root, 'absent'));
    await c.scan(now);
    expect(c.files()).toEqual([]);
  });
});

describe('nom court et couleur d’un compte (ui.accounts)', () => {
  test('adresse en minuscules, nom borné, couleur #rgb ou #rrggbb ; entrées invalides ou en double ignorées', () => {
    expect(parseUiAccounts([
      { account: ' Alex@Example.com ', name: '  pro  ', color: '#2563EB' }, { account: 'sam@example.com', color: '#abc' }, { account: 'kim@example.com', name: 'x'.repeat(30) },
      { account: 'alex@example.com', name: 'doublon' }, { account: 'pas une adresse', name: 'x' }, { account: 'lou@example.com' }, { account: 'lou@example.com', color: 'red' },
      { account: 'max@example.com', name: 'a\u0007b', color: 'url(x)' }, 'x', null,
    ])).toEqual([
      { account: 'alex@example.com', name: 'pro', color: '#2563eb' }, { account: 'sam@example.com', name: '', color: '#abc' }, { account: 'kim@example.com', name: 'x'.repeat(20), color: '' },
      { account: 'max@example.com', name: 'ab', color: '' },
    ]);
    for (const none of [null, {}, 'x']) expect(parseUiAccounts(none)).toEqual([]);
    expect(parseUiAccounts(Array.from({ length: 30 }, (_, i) => ({ account: `a${i}@example.com`, name: 'n' })))).toHaveLength(20);
  });
  test('le schéma admet la clé, et refuse une couleur ou une adresse qui n’en est pas une', () => {
    expect(validateConfig({ ui: { accounts: [{ account: 'alex@example.com', name: 'pro', color: '#2563eb' }, { account: 'sam@example.com', color: '#abc' }] } })).toEqual([]);
    expect(validateConfig({ ui: { accounts: [{ account: 'alex@example.com', color: 'red' }] } }).length).toBe(1);
    expect(validateConfig({ ui: { accounts: [{ account: 'alex', name: 'pro' }] } }).length).toBe(1);
    expect(validateConfig({ ui: { accounts: [{ name: 'pro' }] } }).length).toBe(1);
  });
});
