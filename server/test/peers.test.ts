// Autres postes du propriétaire (peers.ts) : lecture de leur état et relais, sans réseau — `fetch` est remplacé.
import { describe, expect, test } from 'vitest';
import { loadSettings } from '../src/modules.ts';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { uploadedName } from '../src/upload.ts';
import { PEER_LOCAL, peerRelayed } from '../src/http.ts';
import { MAX_ATTACH, PEER_ATTACH, PEER_DEEP, PEER_HEADER, Peers, attachToPeer, lastHost, lastSessions, parseLast, parsePeers, peerHost, peerOrigin, peerRoute, peerSessions } from '../src/peers.ts';

const SELF = 'https://bureau.example.ts.net';
type Call = { url: string; init: RequestInit };
const answer = (body: unknown, status = 200, type = 'application/json; charset=utf-8'): Response =>
  new Response((typeof body === 'string' || body instanceof Uint8Array ? body : JSON.stringify(body)) as BodyInit, { status, headers: { 'content-type': type } });
/** Pairs dont les appels sont notés ; `reply` décide de la réponse (ou lève). */
const make = (names: string[], reply: (c: Call) => Response | Promise<Response>, self: string | null = SELF) => {
  const calls: Call[] = [];
  const peers = new Peers(names, () => self, async (url, init) => { const c = { url, init }; calls.push(c); return reply(c); });
  return { peers, calls };
};
const session = (over: object = {}) => ({ pid: 4242, sessionId: 'aaaaaaaa-0000-4000-8000-000000000001', status: 'idle', headless: false, statusSince: 1000, startedAt: 500, createdAt: 400, ...over });

describe('configuration', () => {
  test('`peers` : noms de poste en minuscules, sans doublon ; le reste est ignoré', () => {
    expect(parsePeers({ peers: ['Portable', 'portable', ' maison-2 ', 'a.b', 'x/y', '', 3, null, '-x', 'x-'] })).toEqual(['portable', 'maison-2']);
    for (const raw of [null, {}, [], { peers: 'portable' }, { peers: { a: 1 } }, { modules: { peers: ['portable'] } }]) expect(parsePeers(raw)).toEqual([]);
    expect(parsePeers({ peers: Array.from({ length: 20 }, (_, i) => `poste${i}`) })).toHaveLength(8);
  });
  test('fichier absent : aucun pair', () => {
    expect(loadSettings('Z:\\absent\\config.json', { home: 'Z:\\', localAppData: 'Z:\\', temp: 'Z:\\' }).peers).toEqual([]);
  });
  test('adresse d’un pair : le nom de ce poste, première étiquette remplacée', () => {
    expect(peerOrigin('portable', SELF)).toBe('https://portable.example.ts.net');
    expect(peerOrigin('portable', 'HTTPS://Bureau.Example.TS.net')).toBe('https://portable.example.ts.net');
  });
  test('adresse refusée : identité inconnue, nom invalide, ou le poste lui-même', () => {
    for (const [n, s] of [['portable', null], ['portable', 'http://bureau.example.ts.net'], ['portable', 'https://bureau'], ['a.evil.example', SELF], ['a/b', SELF], ['', SELF], ['bureau', SELF]] as const) expect(peerOrigin(n, s), `${n} ${s}`).toBeNull();
  });
});

describe('automates d’un pair', () => {
  test('l’état d’un pair dit s’il a des automates, rien de plus', () => {
    expect(peerHost({ now: 1, modules: { automations: true, teams: true } }, new Set<string>(), 1)!.automations).toBe(true);
    for (const st of [{ now: 1 }, { now: 1, modules: { automations: false } }, { now: 1, modules: { automations: 'oui' } }, { now: 1, modules: [] }]) expect(peerHost(st, new Set<string>(), 1)!).not.toHaveProperty('automations');
  });
});

describe('tâches sans terminal d’un pair', () => {
  const ID = 'aaaaaaaa-0000-4000-8000-00000000beef';
  test('l’état d’un pair dit s’il a le module, rien de plus : ni types, ni tâches, ni options', () => {
    const h = peerHost({ now: 1, modules: { headless: true }, headless: { kinds: [{ id: 'ticket', args: ['--mcp-config', 'C:\\secret.json'] }], tasks: [{ id: ID }] } }, new Set<string>(), 1)!;
    expect(h.headless).toBe(true);
    expect(JSON.stringify(h)).not.toMatch(/secret|kinds|tasks|args/);
    for (const st of [{ now: 1 }, { now: 1, modules: { headless: false } }, { now: 1, modules: { headless: 'oui' } }, { now: 1, modules: { headless: {} } }, { now: 1, modules: [] }]) expect(peerHost(st, new Set<string>(), 1)!).not.toHaveProperty('headless');
  });
  test('ses sessions sans terminal ne deviennent toujours pas des sessions de la liste', () => {
    expect(peerSessions('portable', { now: 1, sessions: [session({ headless: true, sessionId: ID })] }, 1)).toEqual([]);
  });
  test('la liste et un fichier se lisent par le relais ; lancer, arrêter, marquer vue, reprendre et répondre s’y commandent', () => {
    expect(peerRoute('/api/peer/Portable/headless')).toEqual({ name: 'portable', op: 'headless' });
    expect(peerRelayed('GET', 'headless')).toBe(true); expect(peerRelayed('POST', 'headless')).toBe(true);   // le pair n'a pas de POST sur la liste : il refuse
    expect(peerRoute('/api/peer/portable/headless/file')).toEqual({ name: 'portable', op: 'headless/file' });
    expect(peerRelayed('GET', 'headless/file')).toBe(true);
    for (const op of ['headless/new', 'headless/stop', 'headless/seen', 'headless/resume', 'headless/answer', 'headless/cancel', 'headless/launch']) {
      expect(peerRoute('/api/peer/portable/' + op), op).toEqual({ name: 'portable', op });
      expect(peerRelayed('POST', op), op).toBe(true); expect(peerRelayed('GET', op), op).toBe(false);
    }
    // Rien d'autre sous `headless/` : une route à deux segments de plus ne passe qu'ajoutée à la liste fermée.
    for (const p of ['headless/kinds', 'headless/args', 'headless/file/x', 'headless/', 'headless/new/x']) expect(peerRoute('/api/peer/portable/' + p), p).toBeNull();
  });
  test('la liste : même route chez le pair, fenêtre gardée, pas d’Origin', async () => {
    const view = { now: 5, canRun: true, kinds: [{ id: 'read' }], tasks: [{ id: ID, state: 'running' }], ids: [ID] };
    const { peers, calls } = make(['portable'], () => answer(view));
    const r = await peers.forward('portable', peerRoute('/api/peer/portable/headless')!.op, 'GET', 'hours=168', '', 'fr');
    expect(calls[0]!.url).toBe('https://portable.example.ts.net/api/headless?hours=168');
    expect(calls[0]!.init.headers).toEqual({ [PEER_HEADER]: '1', 'x-sd-lang': 'fr' });
    expect(JSON.parse(r.body.toString('utf8'))).toEqual(view);
  });
  test('un fichier : nom et identifiant gardés, type rendu tel quel', async () => {
    const { peers, calls } = make(['portable'], () => answer('# Compte rendu', 200, 'text/plain; charset=utf-8'));
    const r = await peers.forward('portable', peerRoute('/api/peer/portable/headless/file')!.op, 'GET', `id=${ID}&name=report.md`, '', undefined);
    expect(calls[0]!.url).toBe(`https://portable.example.ts.net/api/headless/file?id=${ID}&name=report.md`);
    expect(calls[0]!.init.method).toBe('GET');
    expect([r.status, r.type, r.body.toString('utf8')]).toEqual([200, 'text/plain; charset=utf-8', '# Compte rendu']);
  });
  test.each([['headless/new', { kind: 'ticket', text: 'Crée le ticket HD-111111', cwd: '', model: '', notify: true }], ['headless/stop', { id: ID }], ['headless/seen', { id: ID }], ['headless/resume', { id: ID }], ['headless/answer', { id: ID, text: 'Le second : HD-222222.' }],
    // Plusieurs consignes et une heure : le corps part tel quel, c'est le pair qui contrôle et qui lancera à l'heure dite.
    ['headless/new', { kind: 'ticket', texts: ['Crée le ticket HD-111111', 'Crée le ticket HD-222222'], cwd: '', model: '', notify: false, at: 1798000000000 }], ['headless/cancel', { id: ID }], ['headless/launch', { id: ID }]] as const)(
    '« %s » : posté chez le pair avec SON origine, la marque du relais et le corps tel quel', async (route, sent) => {
      const { peers, calls } = make(['portable'], () => answer({ ok: true, id: ID }));
      const body = JSON.stringify(sent);
      const r = await peers.forward('portable', peerRoute('/api/peer/portable/' + route)!.op, 'POST', '', body, undefined, true);
      expect(calls).toHaveLength(1);
      expect(calls[0]!.url).toBe('https://portable.example.ts.net/api/' + route);
      const h = calls[0]!.init.headers as Record<string, string>;
      // La marque du relais : c'est elle qui fait noter « lancée d'un autre poste » par le pair (headless.ts, launchedBy).
      expect(h).toMatchObject({ [PEER_HEADER]: '1', origin: 'https://portable.example.ts.net', 'content-type': 'application/json', 'x-sd-hand': '1' });
      expect(calls[0]!.init.method).toBe('POST'); expect(calls[0]!.init.body).toBe(body);
      expect(JSON.parse(r.body.toString('utf8'))).toEqual({ ok: true, id: ID });
    });
  test('pair sans le module, ou d’une version plus ancienne : son 404 revient tel quel ; son refus aussi', async () => {
    const none = make(['portable'], () => answer({}, 404));
    expect((await none.peers.forward('portable', 'headless', 'GET', 'hours=48', '', undefined)).status).toBe(404);
    expect((await none.peers.forward('portable', 'headless/new', 'POST', '', '{}', undefined)).status).toBe(404);
    const held = make(['portable'], () => answer({ error: 'redémarrage prévu sur ce poste', rebootPlanned: true }, 409));
    const r = await held.peers.forward('portable', 'headless/new', 'POST', '', '{"kind":"read","text":"x"}', undefined);
    expect(r.status).toBe(409); expect(JSON.parse(r.body.toString('utf8'))).toMatchObject({ rebootPlanned: true });
  });
  test('pair injoignable : 502 et la raison, sans lever', async () => {
    const { peers } = make(['portable'], () => { throw Object.assign(new Error('fetch failed'), { cause: { code: 'ENOTFOUND' } }); });
    for (const [op, m] of [['headless', 'GET'], ['headless/stop', 'POST']] as const) {
      const r = await peers.forward('portable', op, m, '', m === 'POST' ? '{}' : '', undefined);
      expect(r.status, op).toBe(502); expect(JSON.parse(r.body.toString('utf8')).error, op).toMatch(/portable.*injoignable.*ENOTFOUND/);
    }
  });
});

describe('filiation d’un pair', () => {
  test('gardée pour ses sessions listées seulement', () => {
    const h = peerHost({ now: 1, lineage: { fille: 'mere', autre: 'mere' } }, new Set(['fille']), 1)!;
    expect(h.lineage).toEqual({ fille: 'mere' });
    expect(peerHost({ now: 1 }, new Set(['fille']), 1)!).not.toHaveProperty('lineage');
  });
});

describe('tâches de fond d’un pair', () => {
  test('fermetures et relances gardées telles quelles, même pour une session qui n’est plus listée ; le reste est écarté', () => {
    const jobs = [{ id: 3, pid: 10, sessionId: 'aaaaaaaa-0000-0000-0000-000000000001', running: false, result: { error: null } }, { id: 'x', sessionId: 'b' }, null, 'texte', { id: 4 }];
    const h = peerHost({ now: 1, sessions: [], closes: jobs, relaunches: [jobs[0]] }, new Set<string>(), 1)!;
    expect(h.closes).toEqual([jobs[0]]);
    expect(h.relaunches).toEqual([jobs[0]]);
    const none = peerHost({ now: 1, sessions: [] }, new Set<string>(), 1)!;
    expect(none).not.toHaveProperty('closes'); expect(none).not.toHaveProperty('relaunches');
    expect((peerHost({ now: 1, closes: Array.from({ length: 80 }, (_, i) => ({ id: i, sessionId: 's' })) }, new Set<string>(), 1)!.closes as unknown[]).length).toBe(50);
  });
});

describe('routes relayées', () => {
  test('forme du chemin', () => {
    expect(peerRoute('/api/peer/Portable/screen')).toEqual({ name: 'portable', op: 'screen' });
    expect(peerRoute('/api/peer/portable/teams-graph')).toEqual({ name: 'portable', op: 'teams-graph' });
    for (const p of ['/api/peer/portable/-x', '/api/peer/portable/x-', '/api/peer/portable/a--b']) expect(peerRoute(p), p).toBeNull();
    for (const p of ['/api/peer/portable', '/api/peer/portable/', '/api/peer//screen', '/api/peer/portable/screen/x', '/api/screen', '/peer/portable/screen']) expect(peerRoute(p), p).toBeNull();
  });
  test('à deux segments, seules les routes du lanceur d’un autre poste, les lectures de ses automates et ses tâches sans terminal : liste fermée', () => {
    expect(peerRoute('/api/peer/Fixe/launcher/order')).toEqual({ name: 'fixe', op: 'launcher/order' });
    expect([...PEER_DEEP].sort()).toEqual(['automations/details', 'automations/file', 'automations/history', 'automations/propose', 'headless/answer', 'headless/cancel', 'headless/file', 'headless/launch', 'headless/new', 'headless/resume', 'headless/seen', 'headless/stop', 'launcher/abandon-reason', 'launcher/answer', 'launcher/ask', 'launcher/cards', 'launcher/delivery-diff', 'launcher/file', 'launcher/hd', 'launcher/order', 'launcher/standing']);
    for (const op of ['launcher/file', 'launcher/hd', 'launcher/cards', 'launcher/delivery-diff']) { expect(peerRoute('/api/peer/fixe/' + op), op).toEqual({ name: 'fixe', op }); expect(peerRelayed('GET', op), op).toBe(true); }
    for (const op of ['launcher/order', 'launcher/ask', 'launcher/answer', 'launcher/standing', 'launcher/abandon-reason']) { expect(peerRoute('/api/peer/fixe/' + op), op).toEqual({ name: 'fixe', op }); expect(peerRelayed('POST', op), op).toBe(true); expect(peerRelayed('GET', op), op).toBe(false); }
    expect(peerRelayed('GET', 'launcher')).toBe(true);
    // Les automates d'un autre poste se lisent d'ici ; la session d'un geste proposé s'ouvre là-bas ; aucun ordre ne se relaie.
    expect(peerRelayed('GET', 'automations')).toBe(true);
    for (const op of ['automations/history', 'automations/details', 'automations/file']) { expect(peerRoute('/api/peer/fixe/' + op), op).toEqual({ name: 'fixe', op }); expect(peerRelayed('GET', op), op).toBe(true); }
    expect(peerRoute('/api/peer/fixe/automations/propose')).toEqual({ name: 'fixe', op: 'automations/propose' });
    expect(peerRelayed('POST', 'automations/propose')).toBe(true); expect(peerRelayed('GET', 'automations/propose')).toBe(false);
    expect(peerRoute('/api/peer/fixe/automations/order')).toBeNull();
    // Les modes d'enchaînement ne se changent que sur le poste du lanceur ; aucune autre route à deux segments ne passe.
    for (const p of ['launcher/mode', 'launcher/inconnue', 'launcher/file/x', 'launcher/', 'push/subscribe', 'account/login', 'account/remote-login', 'mcp-host/login', 'config/save', 'team/accept', 'automations/order', 'review/file', 'relay/restart']) expect(peerRoute('/api/peer/fixe/' + p), p).toBeNull();
    expect(peerRelayed('POST', 'launcher/mode')).toBe(false);
  });
  test('se relaie ce que le pair admet de son propriétaire à distance : les lectures de REMOTE_OK, les écritures hors de REMOTE_NEVER', () => {
    // Ce qui se relayait déjà, route par route.
    for (const op of ['commands', 'explain', 'file', 'files', 'folders', 'image', 'indicators', 'mention-files', 'prompt-history', 'screen', 'teams-conversations', 'teams-share', 'teams-thread', 'transcript']) expect(peerRelayed('GET', op), op).toBe(true);
    for (const op of ['ack', 'keys', 'model', 'new', 'point', 'send', 'session-folder', 'teams-attachment', 'teams-digest', 'teams-graph', 'teams-link', 'teams-reply', 'teams-room', 'teams-room-icon', 'teams-seen', 'teams-wait']) expect(peerRelayed('POST', op), op).toBe(true);
    // Ce que la règle ajoute : les gestes d'une session, comme sur la page de son poste.
    for (const op of ['interrupt', 'mode', 'close', 'relaunch', 'handoff', 'handoff-auto', 'snooze', 'close-many', 'relaunch-many', 'send-many', 'detach', 'tags']) expect(peerRelayed('POST', op), op).toBe(true);
    for (const op of ['closed', 'find', 'detach-options', 'worktrees', 'review']) expect(peerRelayed('GET', op), op).toBe(true);
  });
  test('ne se relaie jamais : ce que le pair refuse à distance, l’état, la configuration, l’onglet, le dépôt de fichier, un relais', () => {
    for (const op of ['stop', 'hook', 'reveal', 'edit', 'worktree-remove', 'test-busy']) expect(peerRelayed('POST', op), op).toBe(false);
    for (const op of PEER_LOCAL) { expect(peerRelayed('GET', op), op).toBe(false); expect(peerRelayed('POST', op), op).toBe(false); }
    expect([...PEER_LOCAL].sort()).toEqual(['attach', 'focus', 'merge-note', 'peer', 'ping', 'push', 'state', 'teams-call-wait', 'upload']);
    for (const m of ['GET', 'POST']) expect(peerRelayed(m, 'config'), m).toBe(false);
    // Une lecture hors de REMOTE_OK, une écriture demandée en GET, une autre méthode.
    for (const op of ['close', 'send', 'new', 'hook', 'inconnue']) expect(peerRelayed('GET', op), op).toBe(false);
    for (const m of ['PUT', 'DELETE', 'OPTIONS', 'HEAD']) expect(peerRelayed(m, 'send'), m).toBe(false);
  });
});

describe('sessions d’un pair', () => {
  test('marquées du nom du poste, dates ramenées à l’horloge d’ici', () => {
    const out = peerSessions('portable', { now: 10_000, sessions: [session()] }, 10_250);
    expect(out).toEqual([{ ...session(), machine: 'portable', statusSince: 1250, startedAt: 750, createdAt: 650 }]);
  });
  test('automates sans terminal et entrées mal formées : écartés', () => {
    const out = peerSessions('portable', { now: 1, sessions: [session({ headless: true }), null, 'x', [], { pid: 1 }, { sessionId: 'a' }, session({ pid: 7 })] }, 1);
    expect(out.map((s) => s.pid)).toEqual([7]);
  });
  test('état illisible : aucune session', () => {
    for (const st of [null, 'x', {}, { sessions: 'x' }]) expect(peerSessions('portable', st, 1)).toEqual([]);
  });
});

describe('le poste d’un pair', () => {
  const A = 'aaaaaaaa-0000-4000-8000-000000000001', B = 'bbbbbbbb-0000-4000-8000-000000000002', Z = 'zzzzzzzz-0000-4000-8000-000000000009';
  const state = {
    now: 10_000,
    quota: [{ uuid: 'u1', alias: 'moi@example.com', weeklyPct: 44, active: true }, 'x', null],
    promptSuggestion: { forced: false, since: null },
    vitals: { at: 9_000, ram: { freeGb: 8, totalGb: 32 }, procs: Array.from({ length: 9 }, (_, i) => ({ name: 'p' + i, count: 1, gb: 1 })) },
    ui: { vitals: { diskWarnGb: 20 }, prUrl: 'https://example.com/pr/' },
    server: { boot: 'b', page: 'p', version: '0.1.300', commit: 'abc', relay: { url: 'https://portable.example.ts.net' } },
    teams: { at: 1, enabled: true, reminders: false, sessions: { [A]: [{ status: 'open' }], [Z]: [{ status: 'open' }] }, inbound: { [Z]: {} }, validations: { [A]: { total: 1 } }, conversations: { chats: ['privé'] } },
    autoClose: { [A]: { at: 20_000 }, [Z]: { why: 'x' } },
    handoffs: { auto: [A, Z, 3], jobs: [{ from: Z, to: A, at: 1 }, { from: Z, to: Z, at: 2 }, null] },
    notifs: [{ text: 'privé' }], favs: [A], hidden: [], drafts: ['privé'], team: { inbox: [] },
  };
  test('quota, signes vitaux, seuils, version ; les dates ramenées à l’horloge d’ici', () => {
    const h = peerHost(state, new Set([A, B]), 10_250)!;
    expect(h.quota).toEqual([{ uuid: 'u1', alias: 'moi@example.com', weeklyPct: 44, active: true }]);
    expect(h.promptSuggestion).toEqual({ forced: false, since: null });
    expect(h.vitals).toMatchObject({ at: 9_250, ram: { freeGb: 8, totalGb: 32 } });
    expect((h.vitals as { procs: unknown[] }).procs).toHaveLength(5);
    expect(h.vitalsLevels).toEqual({ diskWarnGb: 20 });
    expect(h.server).toEqual({ version: '0.1.300', commit: 'abc' });
    // navigateur apparié du poste : gardé quand il est bien formé, sinon absent
    expect(h).not.toHaveProperty('pairedBrowser');
    expect(peerHost({ ...state, pairedBrowser: { deviceId: '11111111-2222-3333-4444-555555555555', name: 'Navigateur de test', autre: 'privé' } }, new Set([A]), 10_000)!.pairedBrowser).toEqual({ deviceId: '11111111-2222-3333-4444-555555555555', name: 'Navigateur de test' });
    expect(peerHost({ ...state, pairedBrowser: { deviceId: 'a b' } }, new Set([A]), 10_000)).not.toHaveProperty('pairedBrowser');
  });
  test('tables par session : seulement les sessions gardées', () => {
    const h = peerHost(state, new Set([A, B]), 10_000)!;
    expect(h.teams).toEqual({ enabled: true, reminders: false, sessions: { [A]: [{ status: 'open' }] }, inbound: {}, validations: { [A]: { total: 1 } } });
    // vue 💬 du poste veilleur : ses compteurs et ses récaps proposés ; jamais une conversation
    expect(peerHost({ ...state, teams: { ...state.teams, hub: { name: 'bureau' }, digests: [], conversations: { reply: 1, unseen: 2, total: 9, at: 5, send: true, chats: ['privé'] } } }, new Set([A]), 10_000)!.teams)
      .toMatchObject({ hub: { name: 'bureau' }, digests: [], conversations: { reply: 1, unseen: 2, total: 9, at: 5, send: true } });
    expect(JSON.stringify(peerHost({ ...state, teams: { ...state.teams, conversations: { at: 5, chats: ['privé'] } } }, new Set([A]), 10_000))).not.toContain('privé');
    expect(h.autoClose).toEqual({ [A]: { at: 20_000 } });
    expect(h.handoffs).toEqual({ auto: [A], jobs: [{ from: Z, to: A, at: 1 }] });
    // relances à la fin du tour : même règle ; un pair plus ancien n'en envoie pas
    expect(h).not.toHaveProperty('relaunchLater');
    expect(peerHost({ ...state, relaunchLater: { [A]: { at: 5 }, [Z]: { at: 6 } } }, new Set([A, B]), 10_000)!.relaunchLater).toEqual({ [A]: { at: 5 } });
    expect(h).not.toHaveProperty('folders');
    expect(peerHost({ ...state, folders: { [A]: 'Clients/Export', [Z]: 'X' } }, new Set([A, B]), 10_000)!.folders).toEqual({ [A]: 'Clients/Export' });
  });
  test('liste fermée : le reste de l’état d’un pair n’arrive pas à la page', () => {
    const h = peerHost(state, new Set([A]), 10_000)!;
    expect(Object.keys(h).sort()).toEqual(['autoClose', 'handoffs', 'promptSuggestion', 'quota', 'server', 'teams', 'vitals', 'vitalsLevels']);
    expect(JSON.stringify(h)).not.toContain('privé');
    // Version du lanceur de ce poste-là (la page d'un autre poste la montre) : un objet, sinon rien.
    expect(peerHost({ ...state, launcherVersion: { n: 12, since: 5 } }, new Set([A]), 10_000)!.launcherVersion).toEqual({ n: 12, since: 5 });
    expect('launcherVersion' in peerHost({ ...state, launcherVersion: 'x' }, new Set([A]), 10_000)!).toBe(false);
  });
  test('Claude Code installé là-bas : champs connus seulement, dates ramenées à l’horloge d’ici ; gardé au dernier relevé', () => {
    const cc = { version: '2.1.332', at: 9_000, autre: 'privé', update: { at: 8_000, failed: false, outcome: 'success', from: '2.1.331', to: '2.1.332', error: null } };
    const h = peerHost({ now: 10_000, sessions: [], claudeCode: cc }, new Set(), 10_250)!;
    expect(h.claudeCode).toEqual({ version: '2.1.332', at: 9_250, update: { at: 8_250, failed: false, outcome: 'success', from: '2.1.331', to: '2.1.332', error: null } });
    expect(lastHost(h).claudeCode).toEqual(h.claudeCode);
    expect(peerHost({ now: 1, sessions: [], claudeCode: { version: 'x' } }, new Set(), 1)).not.toHaveProperty('claudeCode');
  });
  test('état pauvre ou illisible', () => {
    expect(peerHost({ now: 1, sessions: [] }, new Set(), 1)).toEqual({ autoClose: {} });
    for (const st of [null, 'x', []]) expect(peerHost(st, new Set(), 1)).toBeNull();
  });
});

describe('lecture de l’état des pairs', () => {
  test('sans page qui regarde : aucun appel', async () => {
    const { peers, calls } = make(['portable'], () => answer({ now: Date.now(), sessions: [] }));
    await Promise.all(peers.tick(Date.now()));
    expect(calls).toEqual([]);
    expect(peers.view(Date.now())).toEqual([{ name: 'portable', ok: false, at: 0, error: null, since: 0, sessions: [], host: null, last: null }]);
  });
  test('une page regarde : l’état est lu, avec l’en-tête de serveur à serveur', async () => {
    const { peers, calls } = make(['portable'], () => answer({ now: Date.now(), sessions: [session()] }));
    const now = Date.now(); peers.touch(now);
    await Promise.all(peers.tick(now));
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://portable.example.ts.net/api/state');
    expect((calls[0]!.init.headers as Record<string, string>)[PEER_HEADER]).toBe('1');
    const v = peers.view(Date.now());
    expect(v[0]).toMatchObject({ name: 'portable', ok: true, error: null });
    expect(v[0]!.sessions).toHaveLength(1);
    expect(v[0]!.sessions[0]).toMatchObject({ machine: 'portable', pid: 4242 });
    expect(v[0]!.host).toEqual({ autoClose: {} });
  });
  test('le poste suit ses sessions : lu avec elles, gardé une minute sans lecture fraîche, retiré ensuite', async () => {
    const sid = session().sessionId;
    const { peers } = make(['portable'], () => answer({ now: Date.now(), sessions: [session()], quota: [{ alias: 'moi@example.com', weeklyPct: 12 }], autoClose: { [sid]: { why: 'question non lue' }, autre: {} } }));
    const now = Date.now(); peers.touch(now);
    await Promise.all(peers.tick(now));
    expect(peers.view(Date.now())[0]!.host).toEqual({ quota: [{ alias: 'moi@example.com', weeklyPct: 12 }], autoClose: { [sid]: { why: 'question non lue' } } });
    expect(peers.view(Date.now() + 11_000)[0]!.host).toEqual({ quota: [{ alias: 'moi@example.com', weeklyPct: 12 }], autoClose: { [sid]: { why: 'question non lue' } } });
    expect(peers.view(Date.now() + 61_000)[0]!.host).toBeNull();
  });
  test('rythme : pas deux lectures en moins de 2 s, et plus rien 20 s après la dernière page', async () => {
    const { peers, calls } = make(['portable'], () => answer({ now: Date.now(), sessions: [] }));
    const t = Date.now(); peers.touch(t);
    await Promise.all(peers.tick(t)); await Promise.all(peers.tick(t + 500));
    expect(calls).toHaveLength(1);
    await Promise.all(peers.tick(t + 2100));
    expect(calls).toHaveLength(2);
    await Promise.all(peers.tick(t + 21_000));
    expect(calls).toHaveLength(2);
  });
  test('pair éteint : dit injoignable, sans session, sans lever', async () => {
    const { peers } = make(['portable'], () => { throw Object.assign(new Error('fetch failed'), { cause: { code: 'ENOTFOUND' } }); });
    const now = Date.now(); peers.touch(now);
    await Promise.all(peers.tick(now));
    expect(peers.view(Date.now())).toEqual([{ name: 'portable', ok: false, at: 0, error: 'ENOTFOUND', since: expect.any(Number), sessions: [], host: null, last: null }]);
  });
  test('depuis quand : le premier échec de la série, gardé d’un essai à l’autre, effacé dès qu’il répond', async () => {
    let up = false;
    const { peers } = make(['portable'], () => { if (up) return answer({ now: Date.now(), sessions: [] }); throw Object.assign(new Error('fetch failed'), { cause: { code: 'ENOTFOUND' } }); });
    const t = Date.now(); peers.touch(t);
    await Promise.all(peers.tick(t));
    const first = peers.view(t)[0]!.since;
    expect(first).toBeGreaterThanOrEqual(t);
    await Promise.all(peers.tick(t + 2100));
    expect(peers.view(t + 2100)[0]).toMatchObject({ ok: false, error: 'ENOTFOUND', since: first });
    up = true;
    await Promise.all(peers.tick(t + 4200));
    expect(peers.view(Date.now())[0]).toMatchObject({ ok: true, error: null, since: 0 });
  });
  test('échec ancien, plus aucun essai depuis (aucune page ouverte) : il n’est plus dit', async () => {
    const { peers } = make(['portable'], () => { throw Object.assign(new Error('fetch failed'), { cause: { code: 'ENOTFOUND' } }); });
    const t = Date.now(); peers.touch(t);
    await Promise.all(peers.tick(t));
    expect(peers.view(t + 11_000)[0]).toMatchObject({ ok: false, error: null, since: 0 });
  });
  test('pair qui refuse (autre propriétaire) : 403 dit, aucune session', async () => {
    const { peers } = make(['portable'], () => answer({ error: 'non' }, 403));
    const now = Date.now(); peers.touch(now);
    await Promise.all(peers.tick(now));
    expect(peers.view(Date.now())[0]).toMatchObject({ ok: false, error: 'accès refusé par ce poste (403)', sessions: [] });
  });
  test('dernier état de plus de 10 s, sans aucun échec : gardé une minute (stale), ses sessions restent ; au-delà le pair redevient injoignable', async () => {
    const { peers } = make(['portable'], () => answer({ now: Date.now(), sessions: [session()] }));
    const now = Date.now(); peers.touch(now);
    await Promise.all(peers.tick(now));
    expect(peers.view(Date.now())[0]).not.toHaveProperty('stale');
    const held = peers.view(Date.now() + 11_000)[0]!;
    expect(held).toMatchObject({ ok: true, stale: true, error: null, since: 0, last: null });
    expect(held.sessions).toHaveLength(1);
    const v = peers.view(Date.now() + 61_000);
    expect(v[0]).toMatchObject({ ok: false, sessions: [], host: null });
    expect(v[0]).not.toHaveProperty('stale');
    expect(v[0]!.at).toBeGreaterThan(0);
  });
  test('une lecture en échec après une réussie : sessions et poste gardés (stale), l’échec est dit ; la réussite suivante l’efface', async () => {
    let up = true; const sid = session().sessionId;
    const { peers } = make(['portable'], () => { if (!up) throw Object.assign(new Error('fetch failed'), { cause: { code: 'ENOTFOUND' } }); return answer({ now: Date.now(), sessions: [session()], autoClose: { [sid]: { why: 'x' } } }); });
    const t = Date.now(); peers.touch(t);
    await Promise.all(peers.tick(t));
    up = false;
    await Promise.all(peers.tick(t + 2100));
    const v = peers.view(Date.now())[0]!;
    expect(v).toMatchObject({ ok: true, stale: true, error: 'ENOTFOUND', last: null, host: { autoClose: { [sid]: { why: 'x' } } } });
    expect(v.since).toBeGreaterThanOrEqual(t);
    expect(v.sessions).toHaveLength(1);
    expect(v.sessions[0]).toMatchObject({ machine: 'portable', pid: 4242, sessionId: sid });
    up = true;
    await Promise.all(peers.tick(t + 4200));
    const back = peers.view(Date.now())[0]!;
    expect(back).toMatchObject({ ok: true, error: null, since: 0 });
    expect(back).not.toHaveProperty('stale');
    expect(back.sessions).toHaveLength(1);
  });
  test('identité Tailscale de ce poste inconnue : aucun appel, la raison est dite', async () => {
    const { peers, calls } = make(['portable'], () => answer({}), null);
    const now = Date.now(); peers.touch(now);
    await Promise.all(peers.tick(now));
    expect(calls).toEqual([]);
    expect(peers.view(Date.now())[0]!.error).toBe('identité Tailscale de ce poste inconnue');
  });
  test('dernier relevé : tu quand le poste répond et tant que son relevé est gardé, montré une minute après la dernière lecture réussie — le poste, et ses sessions réduites à de quoi les reconnaître', async () => {
    let up = true; const sid = session().sessionId;
    const { peers } = make(['portable'], () => { if (!up) throw Object.assign(new Error('fetch failed'), { cause: { code: 'ENOTFOUND' } });
      return answer({ now: Date.now(), sessions: [session()], quota: [{ alias: 'moi@example.com', weeklyPct: 12 }], vitals: { at: Date.now(), ram: { freeGb: 4, totalGb: 16 } }, server: { version: '0.1.300', commit: 'abc' }, autoClose: { [sid]: { why: 'x' } } }); });
    const t = Date.now(); peers.touch(t);
    await Promise.all(peers.tick(t));
    expect(peers.view(Date.now())[0]!.last).toBeNull();
    up = false;
    await Promise.all(peers.tick(t + 2100));
    expect(peers.view(Date.now())[0]).toMatchObject({ ok: true, stale: true, error: 'ENOTFOUND', last: null });   // relevé gardé : pas encore « dernier relevé »
    // Une minute plus tard, une page regarde toujours et le poste ne répond toujours pas.
    peers.touch(t + 62_000);
    await Promise.all(peers.tick(t + 62_000));
    const v = peers.view(Date.now() + 62_000)[0]!;
    expect(v).toMatchObject({ ok: false, error: 'ENOTFOUND', sessions: [], host: null });
    expect(v).not.toHaveProperty('stale');
    expect(v.last).toEqual({ at: expect.any(Number), n: 1, host: { quota: [{ alias: 'moi@example.com', weeklyPct: 12 }], vitals: expect.objectContaining({ ram: { freeGb: 4, totalGb: 16 } }), server: { version: '0.1.300', commit: 'abc' } },
      sessions: [{ id: sid, title: expect.any(String), status: expect.any(String), done: expect.any(Boolean), since: expect.any(Number) }] });
    expect(v.last!.at).toBe(v.at);
    // Plus aucune page ouverte, relevé trop vieux : le dernier relevé reste dit.
    expect(peers.view(Date.now() + 120_000)[0]).toMatchObject({ ok: false, error: null, last: { n: 1 } });
  });
  test('dernier relevé : écrit au premier échec, relu au démarrage suivant pour les postes configurés seulement', async () => {
    let up = true; const written: string[] = [];
    const fetchFn = async (): Promise<Response> => { if (!up) throw Object.assign(new Error('fetch failed'), { cause: { code: 'ENOTFOUND' } }); return answer({ now: Date.now(), sessions: [session()], quota: [{ alias: 'moi@example.com', weeklyPct: 12 }] }); };
    const peers = new Peers(['portable'], () => 'https://bureau.example.ts.net', fetchFn, { read: () => null, write: (t) => { written.push(t); } });
    const t = Date.now(); peers.touch(t);
    await Promise.all(peers.tick(t));
    expect(written).toHaveLength(1);                          // première lecture réussie depuis le démarrage
    await Promise.all(peers.tick(t + 2100));
    expect(written).toHaveLength(1);                          // pas à chaque lecture
    up = false;
    await Promise.all(peers.tick(t + 4200)); await Promise.all(peers.tick(t + 6300));
    expect(written).toHaveLength(2);                          // au premier échec de la série, pas aux suivants
    const kept = JSON.parse(written[1]!) as { peers: Record<string, unknown> };
    const again = new Peers(['portable', 'maison'], () => 'https://bureau.example.ts.net', fetchFn, { read: () => ({ ...kept, peers: { ...kept.peers, ancien: { at: 5, n: 2, host: {} } } }), write: () => {} });
    const v = again.view(Date.now());
    expect(v[0]).toMatchObject({ name: 'portable', ok: false, at: 0, last: { n: 1, host: { quota: [{ alias: 'moi@example.com', weeklyPct: 12 }] } } });
    expect(v[1]).toMatchObject({ name: 'maison', last: null });
  });
  test('dernier relevé : fichier illisible ou écriture refusée, rien ne lève', async () => {
    const peers = new Peers(['portable'], () => 'https://bureau.example.ts.net', async () => answer({ now: Date.now(), sessions: [] }), { read: () => { throw new Error('illisible'); }, write: () => { throw new Error('disque plein'); } });
    const t = Date.now(); peers.touch(t);
    await Promise.all(peers.tick(t));
    expect(peers.view(Date.now())[0]).toMatchObject({ ok: true, last: null });
    for (const raw of [null, 'x', [], {}, { peers: [] }, { peers: { portable: null } }, { peers: { portable: { at: 'hier' } } }, { peers: { portable: { at: -1 } } }]) expect(parseLast(raw, ['portable']).size).toBe(0);
    expect(parseLast({ peers: { portable: { at: 9, n: -3, host: { quota: 'x', teams: { sessions: {} }, server: { version: '1' } } } } }, ['portable']).get('portable')).toEqual({ at: 9, n: 0, host: { server: { version: '1' } }, sessions: [] });
    // Ses sessions d'alors : de quoi les reconnaître — titre (ou nom), état, depuis quand — et rien de leurs tables.
    const long = 'x'.repeat(300), A = 'aaaaaaaa-0000-4000-8000-000000000001', B = 'bbbbbbbb-0000-4000-8000-000000000002';
    expect(lastSessions([{ sessionId: A, title: '  Export  ', status: 'idle', done: true, statusSince: 5, cwd: 'C:\\privé', reply: 'privé', pid: 4 }, { sessionId: B, name: long, status: 'busy' }, { title: 'sans identifiant' }, null, 'x', { sessionId: 7 }]))
      .toEqual([{ id: A, title: 'Export', status: 'idle', done: true, since: 5 }, { id: B, title: long.slice(0, 200), status: 'busy', done: false, since: 0 }]);
    // Relues du dossier d'état : la même forme, par le même filtre.
    expect(parseLast({ peers: { portable: { at: 9, n: 1, host: {}, sessions: [{ id: A, title: 'Export', status: 'idle', done: true, since: 5, autre: 'x' }, { id: '' }] } } }, ['portable']).get('portable')!.sessions).toEqual([{ id: A, title: 'Export', status: 'idle', done: true, since: 5 }]);
    for (const s of [null, undefined, 'x', {}]) expect(lastSessions(s)).toEqual([]);
    expect(lastSessions(Array.from({ length: 150 }, (_, i) => ({ sessionId: 's' + i })))).toHaveLength(100);
    expect(lastHost({ quota: [{ alias: 'a@example.com' }, null], vitals: { at: 1 }, vitalsLevels: { diskWarnGb: 20 }, server: { version: '1' }, pairedBrowser: { deviceId: 'd' }, teams: {}, autoClose: {}, handoffs: {} }))
      .toEqual({ quota: [{ alias: 'a@example.com' }], vitals: { at: 1 }, vitalsLevels: { diskWarnGb: 20 }, server: { version: '1' } });
    for (const h of [null, undefined, 'x', []]) expect(lastHost(h)).toEqual({});
  });
  test('aucun pair configuré : éteint', () => {
    const { peers } = make([], () => answer({}));
    expect(peers.enabled).toBe(false);
    expect(peers.tick(Date.now())).toEqual([]);
    expect(peers.has('portable')).toBe(false);
  });
});

describe('pièces jointes vers un pair', () => {
  const UP = join(tmpdir(), 'sd-test-uploads'), day = join(UP, '2026-01-02');
  const png = join(day, 'a1b2c3d4-capture.png'), pdf = join(day, '0f0f0f0f-note de frais.pdf');
  const bytes = new Uint8Array([1, 2, 3]);
  test('seul un fichier déposé ici (dossier des dépôts, sous-dossier daté, préfixe, type admis) a un nom', () => {
    expect(uploadedName(png, UP)).toBe('capture.png');
    expect(uploadedName(pdf, UP)).toBe('note de frais.pdf');
    for (const p of [join(UP, 'a1b2c3d4-capture.png'), join(day, 'capture.png'), join(day, 'a1b2c3d4-x.exe'), join(day, '..', '..', 'a1b2c3d4-x.png'), join(day, 'sous', 'a1b2c3d4-x.png'),
      join(UP, 'autre', 'a1b2c3d4-x.png'), join(tmpdir(), 'a1b2c3d4-x.png'), '', null, 3, undefined]) expect(uploadedName(p, UP), String(p)).toBeNull();
    expect(uploadedName(png, null)).toBeNull();
  });
  test('dépôt chez le pair : son /api/upload, son origine, le nom d’origine ; il rend SON chemin', async () => {
    const { peers, calls } = make(['portable'], () => answer({ path: 'D:\\up\\2026-01-02\\99999999-capture.png', name: 'capture.png', size: 3 }));
    expect(await peers.upload('portable', 'capture.png', bytes)).toEqual({ path: 'D:\\up\\2026-01-02\\99999999-capture.png' });
    expect(calls[0]!.url).toBe('https://portable.example.ts.net/api/upload');
    expect(calls[0]!.init.method).toBe('POST');
    expect(calls[0]!.init.headers).toEqual({ [PEER_HEADER]: '1', origin: 'https://portable.example.ts.net', 'content-type': 'application/octet-stream', 'x-file-name': 'capture.png' });
    expect(calls[0]!.init.body).toBe(bytes);
  });
  test('refus du pair, réponse sans chemin, pair injoignable : la raison, jamais d’exception', async () => {
    expect(await make(['portable'], () => answer({ error: 'type de fichier refusé' }, 415)).peers.upload('portable', 'x.png', bytes)).toEqual({ error: 'type de fichier refusé' });
    expect(await make(['portable'], () => answer({})).peers.upload('portable', 'x.png', bytes)).toEqual({ error: 'réponse 200' });
    expect(await make(['portable'], () => { throw Object.assign(new Error('x'), { name: 'TimeoutError' }); }).peers.upload('portable', 'x.png', bytes)).toEqual({ error: 'poste « portable » injoignable : pas de réponse' });
    expect('error' in await make(['portable'], () => answer({}), null).peers.upload('portable', 'x.png', bytes)).toBe(true);
  });
  const fake = (reply: (n: string) => { path: string } | { error: string }) => { const sent: string[] = []; return { sent, peers: { upload: async (_p: string, n: string) => { sent.push(n); return reply(n); } } }; };
  const read = async (): Promise<Uint8Array> => bytes;
  test('chaque pièce recopiée, dans l’ordre : chemin d’ici → chemin chez le pair', async () => {
    const f = fake((n) => ({ path: 'D:\\up\\' + n }));
    expect(await attachToPeer(f.peers, 'portable', [png, pdf], UP, read)).toEqual({ status: 200, body: { files: [{ from: png, to: 'D:\\up\\capture.png' }, { from: pdf, to: 'D:\\up\\note de frais.pdf' }] } });
    expect(f.sent).toEqual(['capture.png', 'note de frais.pdf']);
  });
  test('chemin hors des dépôts : refusé AVANT toute lecture et tout envoi', async () => {
    const f = fake(() => ({ path: 'x' })); let reads = 0;
    const r = await attachToPeer(f.peers, 'portable', [join(tmpdir(), 'secret.txt')], UP, async () => { reads++; return bytes; });
    expect(r.status).toBe(400);
    expect([reads, f.sent]).toEqual([0, []]);
  });
  test('liste invalide, fichier absent, vide, refus du pair : une erreur, pas de liste', async () => {
    const f = fake(() => ({ error: 'non' }));
    for (const paths of [null, 'x', [], Array.from({ length: MAX_ATTACH + 1 }, () => png)]) expect((await attachToPeer(f.peers, 'portable', paths, UP, read)).status).toBe(400);
    expect((await attachToPeer(f.peers, 'portable', [png], UP, async () => { throw new Error('ENOENT'); })).status).toBe(404);
    expect((await attachToPeer(f.peers, 'portable', [png], UP, async () => new Uint8Array(0))).status).toBe(413);
    expect(f.sent).toEqual([]);
    expect(await attachToPeer(f.peers, 'portable', [png], UP, read)).toEqual({ status: 502, body: { error: '« capture.png » non recopiée : non' } });
  });
});

describe('relais', () => {
  test('lecture : même route chez le pair, paramètres gardés, pas d’Origin', async () => {
    const { peers, calls } = make(['portable'], () => answer({ text: 'écran' }));
    const r = await peers.forward('portable', 'screen', 'GET', 'pid=4242', '', 'en');
    expect(calls[0]!.url).toBe('https://portable.example.ts.net/api/screen?pid=4242');
    const h = calls[0]!.init.headers as Record<string, string>;
    expect(h).toEqual({ [PEER_HEADER]: '1', 'x-sd-lang': 'en' });
    expect(calls[0]!.init.method).toBe('GET');
    expect(r.status).toBe(200);
    expect(JSON.parse(r.body.toString('utf8'))).toEqual({ text: 'écran' });
  });
  test('écriture : porte l’origine DU PAIR (sans elle il refuse) et le corps tel quel', async () => {
    const { peers, calls } = make(['portable'], () => answer({ error: null }));
    await peers.forward('portable', 'send', 'POST', 'pid=4242', '{"text":"go"}', undefined);
    const h = calls[0]!.init.headers as Record<string, string>;
    expect(h.origin).toBe('https://portable.example.ts.net');
    expect(h['content-type']).toBe('application/json');
    expect(calls[0]!.init.body).toBe('{"text":"go"}');
  });
  test('lanceur d’un autre poste : la route à deux segments arrive telle quelle chez lui, lecture comme ordre', async () => {
    const { peers, calls } = make(['fixe'], () => answer({ ok: true }));
    const op = peerRoute('/api/peer/fixe/launcher/file')!.op;
    await peers.forward('fixe', op, 'GET', 'path=C%3A%5Cruns%5Ca.txt', '', undefined);
    expect(calls[0]!.url).toBe('https://fixe.example.ts.net/api/launcher/file?path=C%3A%5Cruns%5Ca.txt');
    await peers.forward('fixe', peerRoute('/api/peer/fixe/launcher/order')!.op, 'POST', '', '{"hd":"111111","order":"go"}', undefined);
    expect(calls[1]!.url).toBe('https://fixe.example.ts.net/api/launcher/order');
    expect((calls[1]!.init.headers as Record<string, string>).origin).toBe('https://fixe.example.ts.net');
    expect(calls[1]!.init.body).toBe('{"hd":"111111","order":"go"}');
  });
  test('session neuve sur le pair : ses dossiers lus là-bas, le lancement posté chez lui avec son origine', async () => {
    const A = 'aaaaaaaa-0000-4000-8000-000000000001';
    const { peers, calls } = make(['portable'], (c) => answer(c.url.endsWith('/api/folders') ? { folders: [{ path: 'C:\\work' }] } : { error: null, sessionId: A }));
    const f = await peers.forward('portable', 'folders', 'GET', '', '', undefined);
    expect(calls[0]!.url).toBe('https://portable.example.ts.net/api/folders');
    expect(JSON.parse(f.body.toString('utf8'))).toEqual({ folders: [{ path: 'C:\\work' }] });
    const body = JSON.stringify({ cwd: 'C:\\work', prompt: 'bonjour', model: '', branch: '', tags: [] });
    const r = await peers.forward('portable', 'new', 'POST', '', body, undefined);
    expect(calls[1]!.url).toBe('https://portable.example.ts.net/api/new');
    expect((calls[1]!.init.headers as Record<string, string>).origin).toBe('https://portable.example.ts.net');
    expect(calls[1]!.init.body).toBe(body);
    expect(JSON.parse(r.body.toString('utf8'))).toEqual({ error: null, sessionId: A });
  });
  test('`attach` n’est pas une route relayée telle quelle', () => {
    expect(PEER_ATTACH).toBe('attach');
    expect(peerRelayed('POST', PEER_ATTACH)).toBe(false);
    expect(peerRelayed('GET', PEER_ATTACH)).toBe(false);
  });
  test('le refus du pair est rendu tel quel (code et corps)', async () => {
    const { peers } = make(['portable'], () => answer({ error: 'action refusée à distance' }, 403));
    const r = await peers.forward('portable', 'send', 'POST', 'pid=1', '{}', undefined);
    expect(r.status).toBe(403);
    expect(JSON.parse(r.body.toString('utf8'))).toEqual({ error: 'action refusée à distance' });
  });
  test('image : type et octets rendus tels quels', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const { peers } = make(['portable'], () => answer(png, 200, 'image/png'));
    const r = await peers.forward('portable', 'image', 'GET', 'path=C%3A%5Cx.png', '', undefined);
    expect(r.type).toBe('image/png');
    expect([...r.body]).toEqual([...png]);
  });
  test('pair injoignable : 502 avec la raison, jamais d’exception', async () => {
    const { peers } = make(['portable'], () => { throw Object.assign(new Error('x'), { name: 'TimeoutError' }); });
    const r = await peers.forward('portable', 'screen', 'GET', 'pid=1', '', undefined);
    expect(r.status).toBe(502);
    expect(JSON.parse(r.body.toString('utf8')).error).toBe('poste « portable » injoignable : pas de réponse');
  });
});
