// Module « datadog » : réglage, mesures envoyées, adresse signée, commande du tableau. Aucun appel à Datadog.
import { createHmac } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { appHost, DEFAULT_DEFINITION, dashboardId, main } from '../scripts/datadog.ts';
import { OWED_OFF_KEY, owedSig } from '../src/owed-off.ts';
import { PROTECTED } from '../src/config-edit.ts';
import { Datadog, embedAnswer, countedState, METRICS, parseDatadog, points, seriesBody, signedEmbed, type DatadogModule } from '../src/datadog.ts';
import { buildFixture, call, startServer, type Fixture, type Srv } from './parity/harness.ts';

const path = (v: unknown): string => (typeof v === 'string' && isAbsolute(v) ? v : '');
let dir: string;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'sd-datadog-')); writeFileSync(join(dir, 'api'), '\ufeffcle-factice\r\nreste'); writeFileSync(join(dir, 'app'), 'app-factice'); });
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const mod = (o: object = {}): DatadogModule => parseDatadog({ site: 'datadoghq.eu', apiKeyFile: join(dir, 'api'), ...o }, path)!;
const NOW = 1_800_000_000_000;

describe('réglage modules.datadog', () => {
  test('éteint sans clé ni tableau, ou vers un autre domaine que ceux de Datadog', () => {
    const key = join(dir, 'api');
    for (const raw of [null, [], {}, { apiKeyFile: 'relatif' }, { apiKeyFile: key, site: 'example.com' }, { apiKeyFile: key, site: 'datadoghq.com.example.com' }, { apiKeyFile: key, site: 'x/datadoghq.com' }]) expect(parseDatadog(raw, path), JSON.stringify(raw)).toBeNull();
  });
  test('valeurs par défaut et bornes', () => {
    expect(parseDatadog({ apiKeyFile: join(dir, 'api') }, path)).toEqual({ site: 'datadoghq.com', apiKeyFile: join(dir, 'api'), appKeyFile: '', everySeconds: 60, prefix: 'sessions_desk', machine: '', tags: [], metrics: [], dashboard: null });
    expect(mod({ everySeconds: 1, machine: 'Mon Poste', tags: ['team:outils', 'sans valeur', 3], metrics: ['up', 'inconnue'], prefix: 'A B' })).toMatchObject({ everySeconds: 15, machine: 'mon_poste', tags: ['team:outils'], metrics: ['up'], prefix: 'sessions_desk' });
  });
  test('tableau seul : montré sans rien envoyer ; une adresse hors de Datadog est écartée', () => {
    const m = parseDatadog({ dashboard: { url: 'https://app.datadoghq.com/dashboard/abc-def-ghi', embedUrl: 'https://example.com/datadoghq.com' } }, path)!;
    expect(m.apiKeyFile).toBe(''); expect(m.dashboard).toMatchObject({ url: 'https://app.datadoghq.com/dashboard/abc-def-ghi', embedUrl: '' });
    expect(new Datadog().maybeSend(m, 'bureau', () => ({}), NOW)).toBeNull();
  });
  test('réglage protégé : la page ne le change pas', () => expect(PROTECTED).toContain('modules.datadog'));
});

describe('mesures', () => {
  const quota = [{ active: true, uuid: 'aaaaaaaa-1111', alias: 'Moi@example.com', weeklyPct: 61, fiveHourPct: null, limits: [{ model: 'Fable', pct: 50 }, { model: null, pct: 61 }] }, { active: false, uuid: 'b', weeklyPct: 10 }];
  const get = (s: object): Record<string, number> => Object.fromEntries(points(s).map((p) => [[p.name, ...p.tags].join(' '), p.value]));
  test('sessions par état, zéros compris ; un automate sans terminal ne compte pas', () => {
    expect(get({ sessions: [{ status: 'waiting' }, { status: 'idle', done: true }, { status: 'idle' }, { status: 'busy', headless: true }, { status: 'busy' }, null] })).toEqual({ up: 1, 'sessions state:waiting': 1, 'sessions state:ask': 0, 'sessions state:done': 1, 'sessions state:teams': 0, 'sessions state:busy': 1, 'sessions state:shell': 0, 'sessions state:idle': 1, 'sessions.owed': 0 });
  });
  test('« attend ta décision » : au texte ou selon le juge, même déjà vue si la demande est ferme ; pas écartée, remise à plus tard ni arrêtée par une erreur', () => {
    const q = 'Je merge ?';
    expect(countedState({ status: 'idle', done: true, reply: q })).toBe('ask');
    expect(countedState({ status: 'idle', done: true, reply: 'Fini.', askVerdict: { v: true } })).toBe('ask');
    expect(countedState({ status: 'idle', done: true, reply: 'Fini.', askVerdict: { v: false } })).toBe('done');
    expect(countedState({ status: 'idle', done: false, reply: q })).toBe('ask');
    expect(countedState({ status: 'idle', done: false, reply: q }, false, null, true)).toBe('idle');
    expect(countedState({ status: 'idle', done: false, reply: q }, false, [{ status: 'open' }])).toBe('ask');
    expect(countedState({ status: 'idle', done: false, reply: 'Fini.', askVerdict: { v: true, offer: true } })).toBe('idle');
    expect(countedState({ status: 'idle', done: true, reply: q, apiError: 'rate_limit' })).toBe('done');
    expect(countedState({ status: 'shell', reply: q })).toBe('ask'); expect(countedState({ status: 'shell', reply: q, shellSeen: true })).toBe('ask');
    expect(countedState({ status: 'busy', reply: q })).toBe('busy');
    const sessions = [{ sessionId: 'a', status: 'idle', done: true, reply: q }];
    expect(get({ sessions, now: NOW, snoozed: { a: { until: NOW + 1 } } })).toMatchObject({ 'sessions state:ask': 0, 'sessions state:done': 1 });
    expect(get({ sessions, now: NOW, snoozed: { a: { until: NOW - 1 } } })).toMatchObject({ 'sessions state:ask': 1, 'sessions state:done': 0 });
  });
  test('« attend un retour Teams » : au repos avec une attente ouverte, relue ou non ; une question pour toi passe avant', () => {
    const open = [{ status: 'open' }], idle = { status: 'idle', reply: 'Fini.' };
    expect(countedState({ ...idle, done: true }, false, open)).toBe('teams'); expect(countedState({ ...idle, done: false }, false, open)).toBe('teams');
    expect(countedState({ ...idle, done: true, reply: 'Je merge ?' }, false, open)).toBe('ask');
    expect(countedState({ status: 'busy' }, false, open)).toBe('busy'); expect(countedState({ ...idle, done: true, apiError: 'rate_limit' }, false, open)).toBe('done');
    expect(countedState({ ...idle, done: true }, true, open)).toBe('done');
    for (const w of [null, [], [{ status: 'replied' }], [{ status: 'open', pendingSend: true }, { status: 'open' }]]) expect(countedState({ ...idle, done: true }, false, w), JSON.stringify(w)).toBe('done');
    expect(get({ sessions: [{ ...idle, sessionId: 'a', done: true }, { ...idle, sessionId: 'b', done: true }], teams: { sessions: { a: open } } })).toMatchObject({ 'sessions state:teams': 1, 'sessions state:done': 1 });
  });
  test('réponses dues : déjà vues et sans suite ; ni écartées, ni remises à plus tard ; une demande ferme passe avant l’attente de quelqu’un et le brouillon', () => {
    const q = 'Je merge ?', s = (sessionId: string, o: object = {}) => ({ sessionId, status: 'idle', done: false, reply: q, ...o });
    const sessions = [s('due'), s('jugee', { reply: 'Fini.', askVerdict: { v: true } }), s('ecartee'), s('plus-tard'), s('teams'), s('brouillon'), s('neuve', { done: true }), s('finie', { reply: 'Fini.' }), s('erreur', { apiError: 'rate_limit' })];
    const memory = { [OWED_OFF_KEY]: { v: JSON.stringify({ ecartee: { s: owedSig(q), at: 1 }, due: { s: owedSig('un autre message'), at: 1 } }), at: 1 } };
    expect(get({ sessions, now: NOW, memory, snoozed: { 'plus-tard': { until: NOW + 1 } }, teams: { sessions: { teams: [{ status: 'open', sentAt: NOW }], brouillon: [{ status: 'open', pendingSend: true, sentAt: NOW }] } } })).toMatchObject({ 'sessions.owed': 4, 'sessions state:ask': 5, 'sessions state:teams': 0 });
    // Simple offre déjà vue : due, mais la session reste inactive, ou en attente du collègue.
    const o = { reply: 'Fini.', askVerdict: { v: true, offer: true } };
    expect(get({ sessions: [s('offre', o), s('teams', o)], now: NOW, teams: { sessions: { teams: [{ status: 'open', sentAt: NOW }] } } })).toMatchObject({ 'sessions.owed': 1, 'sessions state:ask': 0, 'sessions state:teams': 1, 'sessions state:idle': 1 });
  });
  test('contextes lourds : chaque session comptée une fois, au-delà des seuils de la page', () => {
    const sessions = [149_999, 150_000, 299_999, 300_000, null].map((tokens) => ({ status: 'idle', tokens }));
    expect(get({ sessions, context: { warn: 150_000, alert: 300_000 } })).toMatchObject({ 'sessions.heavy_context level:warn': 2, 'sessions.heavy_context level:alert': 1 });
    expect(Object.keys(get({ sessions })).join()).not.toContain('heavy_context');
  });
  test('plus vieille attente : la première question encore ouverte d’une session ouverte ; zéro sans attente, rien sans le module', () => {
    const sessions = [{ sessionId: 'a', status: 'idle' }], day = 864e5, age = (l: object[], id = 'a') => get({ sessions, now: NOW, teams: { sessions: { [id]: l } } })['teams.oldest_wait_days'];
    expect(age([{ status: 'open', sentAt: NOW - day, firstSentAt: NOW - 2.5 * day }, { status: 'replied', sentAt: NOW - 9 * day }, { status: 'open', pendingSend: true, sentAt: NOW - 9 * day }])).toBe(2.5);
    expect(age([])).toBe(0); expect(age([{ status: 'open', sentAt: NOW - day }], 'fermee')).toBe(0);
    expect(get({ sessions, now: NOW, teams: null })).not.toHaveProperty('teams.oldest_wait_days');
  });
  test('mémoire de Claude Code et quota prévu : absents, ils ne sont pas envoyés', () => {
    expect(get({ vitals: { procs: [{ name: 'chrome', count: 9, gb: 20 }, { name: 'claude', count: 12, gb: 7.2 }] } })).toEqual({ up: 1, 'claude.memory_gb': 7.2, 'claude.processes': 12 });
    expect(get({ vitals: { procs: [{ name: 'chrome', count: 9, gb: 20 }] } })).toEqual({ up: 1 });
    expect(get({ quota: [{ active: true, uuid: 'aaaaaaaa-1', weeklyPct: 76, weeklyProjectedPct: 127 }] })).toMatchObject({ 'quota.projected_pct account:aaaaaaaa': 127 });
  });
  test('signes vitaux : ce qui n’est pas relevé n’est pas envoyé', () => {
    expect(get({ vitals: { ram: { freeGb: 8, totalGb: 32 }, cpu: null, disk: { freeGb: 48.1 }, commit: null, self: { rssMb: 400, commitMb: null, lagMs: 3900 } } })).toEqual({ up: 1, 'vitals.disk_free_gb': 48.1, 'vitals.ram_free_gb': 8, 'vitals.ram_total_gb': 32, 'vitals.ram_used_pct': 75, 'server.memory_mb': 400, 'server.lag_ms': 3900 });
  });
  test('quota du compte connecté, jamais son adresse', () => {
    expect(get({ quota })).toEqual({ up: 1, 'quota.week_pct account:aaaaaaaa': 61, 'quota.model_pct account:aaaaaaaa model:fable': 50 });
    expect(get({ quota, accounts: [{ account: 'moi@example.com', name: 'Pro' }] })).toHaveProperty('quota.week_pct account:pro', 61);
    expect(JSON.stringify(points({ quota })).toLowerCase()).not.toContain('example.com');
  });
  test('corps envoyé : jauges étiquetées du poste, secondes entières, seules les mesures choisies', () => {
    expect(seriesBody(mod({ tags: ['team:outils'], metrics: ['up'] }), 'Bureau', points({ sessions: [], version: '0.1.9' }), NOW + 999)).toEqual({ series: [{ metric: 'sessions_desk.up', type: 3, points: [{ timestamp: NOW / 1000, value: 1 }], tags: ['machine:bureau', 'team:outils', 'version:0.1.9'] }] });
  });
});

describe('envoi', () => {
  test('une fois par période, avec la première ligne du fichier de clé', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const d = new Datadog(async (url, init) => { calls.push({ url, init }); return new Response('{"errors":[]}', { status: 202 }); });
    await d.maybeSend(mod(), 'bureau', () => ({}), NOW);
    expect(d.maybeSend(mod(), 'bureau', () => ({}), NOW + 59_000)).toBeNull();
    expect(calls).toHaveLength(1); expect(calls[0]!.url).toBe('https://api.datadoghq.eu/api/v2/series');
    expect((calls[0]!.init.headers as Record<string, string>)['DD-API-KEY']).toBe('cle-factice');
    expect(d.view(mod(), true)).toEqual({ sending: true, at: NOW, error: null, url: '', embed: false });
    expect(d.view(mod(), false).sending).toBe(false);
  });
  test('un échec est dit, sans la clé, et garde la date du dernier envoi ; le suivant l’efface', async () => {
    let status = 202; const d = new Datadog(async () => { if (!status) throw new Error('cle-factice'); return new Response(null, { status }); });
    await d.maybeSend(mod(), '', () => ({}), NOW);
    status = 403; await d.maybeSend(mod(), '', () => ({}), NOW + 60_000);
    expect(d.view(mod(), true)).toMatchObject({ at: NOW, error: 'clé d’API refusée par datadoghq.eu (403)' });
    status = 0; await d.maybeSend(mod(), '', () => ({}), NOW + 120_000);
    expect(d.view(mod(), true).error).toBe('Datadog injoignable');
    status = 202; await d.maybeSend(mod(), '', () => ({}), NOW + 180_000);
    expect(d.view(mod(), true)).toMatchObject({ at: NOW + 180_000, error: null });
    await d.maybeSend(mod({ apiKeyFile: join(dir, 'absent') }), '', () => ({}), NOW + 240_000);
    expect(d.view(mod(), true).error).toMatch(/absente ou illisible/);
    await d.maybeSend(mod(), '', () => { throw new Error('relevé'); }, NOW + 300_000);
    expect(d.view(mod(), true).error).toBe('relevé');
  });
});

describe('adresse d’intégration', () => {
  const embedUrl = 'https://p.datadoghq.eu/sb/secure-embed/exemple';
  test('signée : HMAC-SHA256 de « nonce|secondes », en hexadécimal', () => {
    const u = new URL(signedEmbed(embedUrl, 'secret', NOW, 'ab12'));
    expect(u.origin + u.pathname).toBe(embedUrl);
    expect(Object.fromEntries(u.searchParams)).toEqual({ token: createHmac('sha256', 'secret').update(`ab12|${NOW / 1000}`).digest('hex'), nonce: 'ab12', ts: String(NOW / 1000) });
  });
  test('avec secret, sans secret déclaré, secret illisible, sans adresse', async () => {
    const a = await embedAnswer(mod({ dashboard: { embedUrl, credentialFile: join(dir, 'api') } }), NOW), b = await embedAnswer(mod({ dashboard: { embedUrl, credentialFile: join(dir, 'api') } }), NOW);
    expect(a).toMatchObject({ signed: true }); expect(a).not.toEqual(b); expect(JSON.stringify(a)).not.toContain('cle-factice');
    expect(await embedAnswer(mod({ dashboard: { embedUrl } }), NOW)).toEqual({ url: embedUrl, signed: false });
    expect(await embedAnswer(mod({ dashboard: { embedUrl, credentialFile: join(dir, 'absent') } }), NOW)).toHaveProperty('error');
    expect(await embedAnswer(mod(), NOW)).toHaveProperty('error');
  });
});

describe('commande du tableau', () => {
  let out: string[] = [];
  beforeEach(() => { out = []; for (const k of ['log', 'error'] as const) vi.spyOn(console, k).mockImplementation((x: unknown) => { out.push(String(x)); }); });
  afterEach(() => { vi.restoreAllMocks(); });
  const run = async (verb: string, o: object, answer: (url: string) => Response = () => new Response('{}')): Promise<{ code: number; calls: { url: string; method: string; body: Record<string, unknown> }[]; text: string }> => {
    const f = join(dir, 'config.json'), calls: { url: string; method: string; body: Record<string, unknown> }[] = [];
    writeFileSync(f, JSON.stringify({ modules: { datadog: { site: 'datadoghq.eu', apiKeyFile: join(dir, 'api'), appKeyFile: join(dir, 'app'), ...o } } }));
    const code = await main([verb, '--config', f], async (url, init) => { calls.push({ url, method: init.method!, body: JSON.parse(String(init.body)) }); return answer(url); });
    return { code, calls, text: out.join('\n') };
  };
  const url = 'https://app.datadoghq.eu/dashboard/abc-def-ghi/postes';
  test('identifiant et hôte', () => {
    expect([url, 'https://app.datadoghq.eu/dashboard/lists'].map(dashboardId)).toEqual(['abc-def-ghi', '']);
    expect(['datadoghq.com', 'us3.datadoghq.com'].map(appHost)).toEqual(['app.datadoghq.com', 'us3.datadoghq.com']);
  });
  test('la définition livrée ne cite que des mesures envoyées', () => {
    const names = [...readFileSync(DEFAULT_DEFINITION, 'utf8').matchAll(/__PREFIX__\.([a-z_.]+)\{/g)].map((m) => m[1]!);
    expect(names.length).toBeGreaterThan(10);
    for (const n of names) expect(METRICS, n).toContain(n);
  });
  test('la définition livrée est dans src/ : ce que le déploiement copie', () => expect(DEFAULT_DEFINITION.replaceAll('\\', '/')).toMatch(/\/server\/src\/[^/]+\.json$/));
  test('« up » se compte par poste : il change d’étiquettes à chaque version, une somme compterait deux fois le poste', () => {
    const ups = [...readFileSync(DEFAULT_DEFINITION, 'utf8').matchAll(/"([^"]*__PREFIX__\.up\{[^"]*)"/g)].map((m) => m[1]);
    expect(ups).toEqual(['max:__PREFIX__.up{$machine} by {machine}']);
  });
  test('print : le préfixe remplacé, aucun appel', async () => {
    const r = await run('print', { prefix: 'bureau' });
    expect(r.code).toBe(0); expect(r.calls).toEqual([]); expect(r.text).toContain('bureau.sessions{'); expect(r.text).not.toContain('__PREFIX__');
  });
  test('push : crée sans adresse, remplace avec, et envoie la définition de la configuration', async () => {
    const definition = { title: 'Le mien', layout_type: 'ordered', widgets: [] };
    const a = await run('push', { dashboard: { definition } }, () => new Response('{"id":"new-new-new"}'));
    expect(a.calls).toEqual([{ url: 'https://api.datadoghq.eu/api/v1/dashboard', method: 'POST', body: definition }]);
    expect(a.text).toContain('https://app.datadoghq.eu/dashboard/new-new-new');
    expect((await run('push', { dashboard: { url, definition } })).calls[0]).toMatchObject({ url: 'https://api.datadoghq.eu/api/v1/dashboard/abc-def-ghi', method: 'PUT' });
  });
  test('push : définition introuvable ou adresse sans identifiant, rien n’est envoyé', async () => {
    for (const dashboard of [{ url, definition: join(dir, 'absente.json') }, { url, definition: 'relatif-absent.json' }, { url: 'https://app.datadoghq.eu/dashboard/lists' }]) { const r = await run('push', { dashboard }); expect(r.code).toBe(1); expect(r.calls).toEqual([]); }
  });
  test('embed : le secret va dans son fichier, jamais à l’écran ; un fichier déjà là n’est pas écrasé', async () => {
    const credentialFile = join(dir, 'secret'), dashboard = { url, credentialFile };
    const ko = await run('embed', { dashboard }, () => new Response('non', { status: 403 }));
    expect(ko.code).toBe(1); expect(existsSync(credentialFile)).toBe(false);
    const ok = await run('embed', { dashboard }, () => new Response(JSON.stringify({ data: { attributes: { credential: 'tres-secret', url: 'https://p.datadoghq.eu/sb/secure-embed/x' } } })));
    expect(ok.code).toBe(0); expect(ok.calls[0]!.url).toBe('https://api.datadoghq.eu/api/v2/dashboard/abc-def-ghi/shared/secure-embed');
    expect(readFileSync(credentialFile, 'utf8')).toBe('tres-secret\n'); expect(ok.text).not.toContain('tres-secret'); expect(ok.text).toContain('secure-embed/x');
    const again = await run('embed', { dashboard }); expect(again.code).toBe(1); expect(again.calls).toEqual([]);
  });
});

describe('sur un serveur réel', () => {
  let fx: Fixture; let s: Srv;
  beforeAll(async () => {
    fx = await buildFixture();
    const file = join(fx.root, 'sessions-desk-config.json'), cfg = JSON.parse(readFileSync(file, 'utf8'));
    cfg.modules.datadog = { site: 'datadoghq.eu', apiKeyFile: join(dir, 'api'), dashboard: { url: 'https://app.datadoghq.eu/dashboard/abc-def-ghi', embedUrl: 'https://p.datadoghq.eu/sb/secure-embed/exemple', credentialFile: join(dir, 'app') } };
    writeFileSync(file, JSON.stringify(cfg));
    s = await startServer('node', fx);
  }, 60000);
  afterAll(async () => { await s?.stop(); fx?.cleanup(); });
  test('l’état dit quoi montrer sans chemin ni adresse d’intégration ; la route rend l’adresse signée ; la page a le script', async () => {
    const st = await call(s, '/api/state');
    expect(st.json().modules.datadog).toBe(true);
    expect(st.json().datadog).toEqual({ sending: false, at: 0, error: null, url: 'https://app.datadoghq.eu/dashboard/abc-def-ghi', embed: true });
    expect(st.body).not.toContain('secure-embed');
    expect((await call(s, '/api/datadog/embed')).json()).toMatchObject({ signed: true, url: expect.stringMatching(/^https:\/\/p\.datadoghq\.eu\/sb\/secure-embed\/exemple\?token=[0-9a-f]{64}&nonce=[0-9a-f]{32}&ts=\d{10}$/) });
    expect((await call(s, '/datadog.js')).body).toContain('function renderDatadog()');
  });
});
