// Page : sessions des autres postes dans la liste (fonctions PURES d'app.js extraites du fichier servi).
// Le point de sécurité : une session d'un autre poste n'est JAMAIS du genre « open » — tout ce qui agit par numéro de
// process sur le poste d'ici (fermer, relancer, envoi groupé, onglet) l'ignore donc sans avoir à y penser.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');
const grab = (re: RegExp, name: string): string => { const m = js.match(re); if (!m) throw new Error(name + ' introuvable dans la page'); return m[0]; };
const src = grab(/\nconst isLive = .*\n/, 'isLive') + grab(/\nconst sx = .*\n/, 'sx') + grab(/\nconst cmdKey = .*\n/, 'cmdKey')
  + grab(/\nfunction hostOf\([^)]*\) \{[\s\S]*?\n\}\n/, 'hostOf') + grab(/\nfunction hostRows\([^)]*\) \{[\s\S]*?\n\}\n/, 'hostRows')
  + grab(/\nfunction peerItems\([^)]*\) \{[\s\S]*?\n\}\n/, 'peerItems') + grab(/\nfunction badgeText\([^)]*\) \{[\s\S]*?\n\}\n/, 'badgeText') + grab(/\nfunction peerPage\([^)]*\) \{[\s\S]*?\n\}\n/, 'peerPage') + grab(/\nfunction peerHome\([^)]*\) \{[\s\S]*?\n\}\n/, 'peerHome') + grab(/\nfunction peerNote\([^)]*\) \{[\s\S]*?\n\}\n/, 'peerNote')
  + grab(/\nfunction newHosts\([^)]*\) \{[\s\S]*?\n\}\n/, 'newHosts') + grab(/\nfunction newBody\([^)]*\) \{[\s\S]*?\n\}\n/, 'newBody') + grab(/\nfunction hostQuota\([^)]*\) \{[\s\S]*?\n\}\n/, 'hostQuota') + grab(/\nfunction hostPct\([^)]*\) \{[\s\S]*?\n\}\n/, 'hostPct') + grab(/\nfunction autoHost\([^)]*\) \{[\s\S]*?\n\}\n/, 'autoHost') + grab(/\nfunction hostLabel\([^)]*\) \{[\s\S]*?\n\}\n/, 'hostLabel') + grab(/\nfunction farRefs\([^)]*\) \{[\s\S]*?\n\}\n/, 'farRefs')
  + grab(/\nconst WRITE_ACTIONS = .*\n/, 'WRITE_ACTIONS') + grab(/\nfunction actionsFor\([^)]*\) \{[\s\S]*?\n\}\n/, 'actionsFor');
type Item = Record<string, unknown>;
const page = new Function('const T = (fr, en) => fr;' + src + '\nreturn { hostPct, autoHost, isLive, sx, cmdKey, peerItems, badgeText, peerPage, peerHome, peerNote, actionsFor, hostOf, hostRows, newHosts, newBody, farRefs, hostQuota, hostLabel };')() as {
  hostPct: (qs: unknown, now: number) => number | null; autoHost: (rows: unknown) => { host: string; pct: number } | null;
  hostQuota: (qs: unknown, now: number) => string; hostLabel: (name: string, quota: string) => string;
  farRefs: (refs: string, files: unknown) => string;
  newHosts: (peers: unknown) => string[]; newBody: (host: string, f: Record<string, unknown>, src?: boolean) => Record<string, unknown>;
  isLive: (it: unknown) => boolean; sx: (it: unknown, path: string) => string; cmdKey: (it: unknown) => string | number;
  peerItems: (peers: unknown, localIds: Set<string>) => Item[]; badgeText: (n: number) => string; peerPage: (self: unknown, it: unknown) => string | null; peerNote: (machine: string, hasPage: boolean) => { text: string; tip: string };peerHome: (self: unknown, name: unknown) => string;
  actionsFor: (it: object, ctx?: object) => { id: string; primary: boolean }[];
  hostOf: (it: unknown, d: unknown) => Record<string, unknown>;
  hostRows: (qs: unknown, sm: unknown, vit: unknown, ver: unknown, here: unknown, mine: unknown) => { parts: { text: string; level: string; tip: string }[]; sub: string[] };
};

const A = 'aaaaaaaa-0000-4000-8000-000000000001', B = 'bbbbbbbb-0000-4000-8000-000000000002';
const peers = [
  { name: 'portable', ok: true, at: 1, error: null, sessions: [{ pid: 4242, sessionId: A, status: 'idle', statusSince: 900, machine: 'portable' }, { pid: 8, sessionId: B, status: 'busy', statusSince: 950, machine: 'portable' }] },
  { name: 'maison', ok: false, at: 0, error: 'ENOTFOUND', sessions: [] },
];

describe('éléments de la liste', () => {
  test('genre « peer », jamais « open » ; clé = identifiant de session ; poste et ancienneté portés', () => {
    const out = page.peerItems(peers, new Set());
    expect(out.map((i) => [i.kind, i.key, i.machine, i.since])).toEqual([['peer', A, 'portable', 900], ['peer', B, 'portable', 950]]);
  });
  test('une session déjà ouverte ici (même identifiant) n’est pas doublée', () => {
    expect(page.peerItems(peers, new Set([A])).map((i) => i.key)).toEqual([B]);
  });
  test('pair injoignable ou état absent : aucune session, aucune erreur', () => {
    expect(page.peerItems([{ name: 'maison', ok: false, sessions: [{ pid: 1, sessionId: A }] }], new Set())).toEqual([]);
    for (const p of [undefined, null, [], [null], [{ name: 'x', ok: true }]]) expect(page.peerItems(p, new Set())).toEqual([]);
  });
});

describe('pastilles de la barre d’outils', () => {
  test('rien à zéro, le nombre ensuite, « 99+ » au-delà', () => {
    expect([0, 1, 60, 99, 100, 1234].map((n) => page.badgeText(n))).toEqual(['', '1', '60', '99', '99+', '99+']);
  });
});

describe('changer le modèle d’une session', () => {
  const fn = grab(/\nconst isLive = .*\n/, 'isLive') + grab(/\nconst sx = .*\n/, 'sx') + grab(/\nasync function setSessionModel\([^)]*\) \{[\s\S]*?\n\}\n/, 'setSessionModel');
  const run = async (it: object, status = 200, answer: object = { error: null }): Promise<{ calls: [string, unknown][]; said: string[] }> => {
    const calls: [string, unknown][] = [], said: string[] = [];
    const fetch = async (url: string, init: { body: string }): Promise<object> => { calls.push([url, JSON.parse(init.body)]); return { ok: status === 200, json: async () => answer }; };
    const set = new Function('fetch', 'say', 'const T = (fr, en) => fr, label = () => "essai", link = {}, tick = () => {}, refreshScreen = () => {}, setTimeout = () => {}, syncModelPickers = () => {}; let sending = false, modelBusy = null;' + fn + '\nreturn setSessionModel;')(fetch, (t: string) => said.push(t)) as (it: object, match: string, name: string) => Promise<void>;
    await set(it, 'opus', 'Opus');
    return { calls, said };
  };
  test('session d’ici : sur ce poste ; session d’un autre poste : relayée vers le sien', async () => {
    expect((await run({ kind: 'open', pid: 12 })).calls).toEqual([['/api/model?pid=12', { model: 'opus' }]]);
    const far = await run({ kind: 'peer', machine: 'portable', pid: 4242 });
    expect(far.calls).toEqual([['/api/peer/portable/model?pid=4242', { model: 'opus' }]]);
    expect(far.said.at(-1)).toContain('passe sur Opus');
  });
  test('session fermée : rien ne part', async () => {
    expect((await run({ kind: 'closed', pid: 12 })).calls).toEqual([]);
  });
  test('refus dit tel quel ; process inconnu (400 « {} ») : jamais annoncé comme réussi', async () => {
    expect((await run({ kind: 'peer', machine: 'portable', pid: 1 }, 200, { error: 'pas inactive' })).said.at(-1)).toBe('modèle non changé : pas inactive');
    expect((await run({ kind: 'peer', machine: 'portable', pid: 1 }, 400, {})).said.at(-1)).toBe('modèle non changé : session introuvable');
  });
});

describe('chemins d’API', () => {
  test('session d’ici : chemin inchangé', () => {
    expect(page.sx({ kind: 'open', pid: 12 }, '/api/send?pid=12')).toBe('/api/send?pid=12');
    expect(page.sx(null, '/api/image?path=x')).toBe('/api/image?path=x');
  });
  test('session d’un autre poste : relais du serveur, paramètres gardés', () => {
    const it = { kind: 'peer', machine: 'portable', pid: 4242 };
    expect(page.sx(it, '/api/send?pid=4242')).toBe('/api/peer/portable/send?pid=4242');
    expect(page.sx(it, '/api/transcript?id=' + A)).toBe('/api/peer/portable/transcript?id=' + A);
  });
  test('menu « / » : la clé distingue un pid d’ici du même pid ailleurs', () => {
    expect(page.cmdKey({ pid: 4242 })).toBe(4242);
    expect(page.cmdKey({ pid: 4242, machine: 'portable' })).toBe('portable:4242');
    expect(page.cmdKey(null)).toBe('');
  });
  test('page du poste qui porte la session : le nom de ce poste, première étiquette remplacée', () => {
    expect(page.peerPage('https://bureau.example.ts.net', { machine: 'portable', sessionId: A })).toBe('https://portable.example.ts.net/?sel=' + A);
    for (const self of [null, undefined, '', 'http://localhost:8765']) expect(page.peerPage(self, { machine: 'portable', sessionId: A })).toBeNull();
    expect(page.peerHome('https://bureau.example.ts.net', 'portable')).toBe('https://portable.example.ts.net/');
    for (const self of [null, undefined, '', 'http://localhost:8765']) expect(page.peerHome(self, 'portable')).toBe('');
    expect(page.peerPage('https://bureau.example.ts.net', { sessionId: A })).toBeNull();
  });
  test('puce d’en-tête d’une session d’un autre poste : le poste nommé, la flèche seulement si sa page est connue', () => {
    const avec = page.peerNote('portable', true), sans = page.peerNote('portable', false);
    expect(avec.text).toBe('🖧 sur portable ↗');
    expect(sans.text).toBe('🖧 sur portable');
    for (const n of [avec, sans]) { expect(n.tip).toContain('« portable »'); expect(n.tip).toContain('lui répondre'); expect(n.tip).toContain('pièces jointes'); expect(n.tip).toContain('afficher son onglet'); }
    expect(avec.tip).toContain('Clic :');
    expect(sans.tip).not.toContain('Clic :');
  });
  test('le bandeau « session d’un autre poste » a quitté le détail : l’information est dans la ligne d’état', () => {
    expect(js).not.toContain("el('div', 'banner', T('Session du poste");
    expect(js).toMatch(/if \(it\.kind === 'peer'\) \{\r?\n\s+const u = peerPage\([^\n]*'hpeer'/);
  });
});

describe('« Nouvelle session » sur un autre poste', () => {
  const form = { cwd: 'C:\\work', prompt: 'bonjour', model: 'opus', branch: 'feat/x', forkFrom: A, tags: [{ axis: 'outil', v: 'x' }], draftId: 'd1' };
  test('postes proposés : ceux qui répondent, jamais un poste injoignable', () => {
    expect(page.newHosts(peers)).toEqual(['portable']);
    for (const p of [undefined, null, [], [null], [{ ok: true }], [{ name: 'maison', ok: false }]]) expect(page.newHosts(p)).toEqual([]);
  });
  test('ici : le formulaire tel quel ; ailleurs : jamais le brouillon, et la session source seulement si elle tourne là-bas', () => {
    expect(page.newBody('', form)).toBe(form);
    const bare = { cwd: 'C:\\work', prompt: 'bonjour', model: 'opus', branch: 'feat/x', tags: [{ axis: 'outil', v: 'x' }] };
    expect(page.newBody('portable', form)).toEqual(bare);
    expect(page.newBody('portable', form, false)).toEqual(bare);
    const src = page.newBody('portable', { ...form, forkFrom: A, parent: A, reportTo: A, draftId: 'd1' }, true);
    expect(src).toEqual({ ...bare, forkFrom: A, parent: A, reportTo: A });
    expect(page.newBody('portable', { ...form, forkFrom: '', parent: A, draftId: 'd1' }, true)).toEqual({ ...bare, forkFrom: '', parent: A });
  });
  test('sessions du poste d’une session source, et filiation de tous les postes', () => {
    const fn = (name: string) => js.match(new RegExp('\\nfunction ' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n'))![0];
    const { sessionsOn, lineageAll } = new Function(fn('sessionsOn') + fn('lineageAll') + '\nreturn { sessionsOn, lineageAll };')() as { sessionsOn: (m: unknown, d: unknown) => unknown[]; lineageAll: (d: unknown) => Record<string, string> };
    const d = { sessions: [{ sessionId: 'ici' }], lineage: { f1: 'm1' }, peers: [{ name: 'portable', ok: true, sessions: [{ sessionId: 'la-bas' }], host: { lineage: { f2: 'm2' } } }, { name: 'maison', ok: false, sessions: [{ sessionId: 'x' }], host: null }, null] };
    expect(sessionsOn('', d)).toEqual([{ sessionId: 'ici' }]);
    expect(sessionsOn(undefined, d)).toEqual([{ sessionId: 'ici' }]);
    expect(sessionsOn('portable', d)).toEqual([{ sessionId: 'la-bas' }]);
    for (const m of ['maison', 'inconnu']) expect(sessionsOn(m, d)).toEqual([]);
    expect(sessionsOn('portable', null)).toEqual([]);
    expect(lineageAll(d)).toEqual({ f1: 'm1', f2: 'm2' });
    expect(lineageAll(null)).toEqual({});
    expect(d.lineage).toEqual({ f1: 'm1' });
  });
  test('dériver, déléguer, faire relire la PR depuis une session d’ailleurs : le formulaire s’ouvre sur SON poste, qui reste fixé', () => {
    expect(js).toContain("fork: it => openNew({ sessionId: it.sessionId, title: it.title, cwd: it.cwd, tags: it.tags, machine: it.machine || '' }),");
    expect(js).toContain("note: true, report: true, machine: it.machine || '' }),");
    expect(js).toContain("openNew(null, p, (it.git && it.git.top) || it.cwd, it.machine || '')");
    expect(js).toContain("{ newHost = (fork && fork.machine) || host || ''; newCwdHost = newHost;");
    expect(js).toContain('const hosts = pinned ? [pinned] : fork ? [] : newHosts(data && data.peers);');
    expect(js).toContain('host.disabled = !!pinned;');
    // La source ne part vers l'autre poste que si elle y tourne ; le dossier voulu ne vaut que sur son poste.
    expect(js).toContain('!!(far && newFork && newFork.machine === far)))');
    expect(js).toContain("(fork && fork.cwd && (fork.machine || '') === h ? fork.cwd : '')");
  });
  test('« Auto » : le poste le moins entamé ; jamais un poste sans relevé ; à égalité, ce poste-ci', () => {
    expect(page.hostPct([{ active: true, weeklyPct: 41.6 }, { weeklyPct: 90 }], 1000)).toBe(42);
    expect(page.hostPct([{ weeklyPct: 10, weeklyResetsAt: 500 }], 1000)).toBeNull();
    for (const qs of [null, undefined, [], [null], [{}]]) expect(page.hostPct(qs, 1000)).toBeNull();
    expect(page.autoHost([{ host: '', pct: 60 }, { host: 'portable', pct: 12 }, { host: 'maison', pct: 30 }])).toEqual({ host: 'portable', pct: 12 });
    expect(page.autoHost([{ host: '', pct: 20 }, { host: 'portable', pct: 20 }])).toEqual({ host: '', pct: 20 });
    expect(page.autoHost([{ host: '', pct: null }, { host: 'portable', pct: 80 }, { host: 'maison', pct: null }])).toEqual({ host: 'portable', pct: 80 });
    expect(page.autoHost([{ host: '', pct: 0 }, { host: 'portable', pct: 5 }])).toEqual({ host: '', pct: 0 });
    for (const rows of [null, [], [null], [{ host: '', pct: null }, { host: 'portable' }]]) expect(page.autoHost(rows)).toBeNull();
    // Offert quand un autre poste répond, jamais avec une session source ; retenu dans ce navigateur, pour un formulaire libre seulement.
    expect(js).toContain("const auto = pinned === null && hosts.length ? autoHost([{ host: '', pct: hostPct(data && data.quota, now) }");
    expect(js).toContain('if (newAuto && auto) newHost = auto.host; else newAuto = false;');
    expect(js).toContain('newAuto = !fork && !host && !cwd && !(prefill && prefill.draft) && autoKept();');
    expect(js).toContain('newAuto = host.value === AUTO_HOST && !!auto; newHost = newAuto ? auto.host : host.value; autoKeep(newAuto);');
  });
  test('liste « Poste » : chaque poste avec la consommation hebdomadaire du compte connecté là-bas', () => {
    const NOW = 1_800_000_000_000, q = (over: object = {}) => ({ alias: 'moi@example.com', active: true, weeklyPct: 43.6, weeklyResetsAt: NOW + 864e5, ...over });
    expect(page.hostQuota([q()], NOW)).toBe('44 % de la semaine');
    expect(page.hostQuota([q({ active: false, weeklyPct: 99 }), q({ weeklyPct: 12 })], NOW)).toBe('12 % de la semaine');   // le compte connecté, pas l'autre
    expect(page.hostQuota([q({ weeklyPct: 12 }), q({ weeklyPct: 80 })], NOW)).toBe('80 % de la semaine');                    // deux connectés : le plus consommé
    expect(page.hostQuota([q({ active: false, weeklyPct: 7 })], NOW)).toBe('7 % de la semaine');                             // aucun marqué connecté : ceux relevés
    expect(page.hostQuota([q({ weeklyPct: 0 })], NOW)).toBe('0 % de la semaine');
    for (const qs of [undefined, null, [], [null], [q({ weeklyPct: null })], [q({ weeklyPct: undefined })], [q({ weeklyResetsAt: NOW - 1 })]]) expect(page.hostQuota(qs, NOW)).toBe('');
    expect(page.hostLabel('🖧 portable', '44 % de la semaine')).toBe('🖧 portable  —  44 % de la semaine');
    expect(page.hostLabel('🖧 maison', '')).toBe('🖧 maison  —  quota non relevé');   // jamais un poste sans chiffre
    expect(js).toContain("hostLabel('🖧 ' + h, peerQuota(h))");
    expect(js).toMatch(/peerQuota = h => hostQuota\(hostOf\(\{ machine: h \}, data\)\.quota, now\)/);   // le quota du poste choisi, jamais celui d'ici
  });
  test('pièces jointes : le message cite leur chemin chez le pair, pièce par pièce', () => {
    const refs = 'Capture : "C:\\up\\2026-01-02\\aaaaaaaa-x.png" Fichier : "C:\\up\\2026-01-02\\bbbbbbbb-n.pdf"';
    const files = [{ from: 'C:\\up\\2026-01-02\\aaaaaaaa-x.png', to: 'D:\\là-bas\\cccccccc-x.png' }, { from: 'C:\\up\\2026-01-02\\bbbbbbbb-n.pdf', to: '/home/u/up/dddddddd-n.pdf' }];
    expect(page.farRefs(refs, files)).toBe('Capture : "D:\\là-bas\\cccccccc-x.png" Fichier : "/home/u/up/dddddddd-n.pdf"');
    for (const f of [undefined, null, [], [null], [{ from: 'x' }]]) expect(page.farRefs(refs, f)).toBe(refs);
    expect(js).toMatch(/if \(far && refs\) \{\n[^\n]*\n\s+const a = await \(await fetch\(hx\('\/api\/attach'\)/);
    expect(js).toMatch(/if \(!Array\.isArray\(a\.files\)\) \{ say\([^\n]*launching = false; [^\n]*return; \}\n\s+refs = farRefs\(refs, a\.files\);/);   // pas recopiées : rien n'est lancé
  });
  test('dossiers, amorces et lancement passent par le relais du poste choisi', () => {
    expect(js).toMatch(/\nconst hx = path => sx\(newHost \? \{ machine: newHost \} : null, path\);\n/);
    for (const call of ["fetch(hx('/api/folders')", "fetch(hx('/api/commands'", "fetch(hx('/api/new')"]) expect(js, call).toContain(call);
    expect(js).not.toMatch(/fetch\('\/api\/new'/);
    // Chaque ouverture repart de ce poste, sauf demandée pour un autre : celui de la session source, ou celui qu'on lui nomme.
    expect(js).toContain("function openNew(fork = null, prefill = null, cwd = null, host = '') { newHost = (fork && fork.machine) || host || '';");
  });
});

describe('le poste d’une session d’ailleurs', () => {
  const host = { quota: [{ alias: 'moi@example.com' }], teams: { sessions: { [A]: [{ status: 'open' }] } } };
  const d = { quota: [{ alias: 'ici@example.com' }], peers: [{ name: 'portable', ok: true, host }, { name: 'maison', ok: false, host: null }, null] };
  test('session d’ici : l’état d’ici ; session d’ailleurs : ce que le serveur garde de son poste', () => {
    expect(page.hostOf({ kind: 'open', sessionId: A }, d)).toBe(d);
    expect(page.hostOf({ kind: 'peer', machine: 'portable', sessionId: A }, d)).toBe(host);
  });
  test('poste pas lu, inconnu, ou état absent : rien, jamais l’état d’ici', () => {
    for (const m of ['maison', 'inconnu']) expect(page.hostOf({ kind: 'peer', machine: m }, d)).toEqual({});
    expect(page.hostOf({ kind: 'peer', machine: 'portable' }, null)).toEqual({});
    expect(page.hostOf(null, null)).toEqual({});
  });
  test('les tables par session (Teams, validations, fermeture auto, passations) se lisent par le poste de la session', () => {
    for (const f of ['validationsOf', 'teamsWaitsOf', 'teamsInboundOf']) expect(js, f).toMatch(new RegExp(`\\nconst ${f} = it => \\{ const t = hostOf\\(it, data\\)\\.teams;`));
    expect(js).toMatch(/\nconst closableText = it => \{ const ac = hostOf\(it, data\)\.autoClose;/);
    expect(js).toMatch(/const h = handoffOf\(it\.sessionId, hostOf\(it, data\)\.handoffs\)/);
  });

  const q = (over: object = {}) => ({ alias: 'moi@example.com', uuid: 'u1', plan: 'Max 20x', active: true, ok: true, pct: 44.4, level: 'busy', models: [], resetIn: '4 j', ...over });
  const brief = (r: { parts: { text: string; level: string }[] }) => r.parts.map((p) => [p.text, p.level]);
  test('le compte connecté là-bas, son quota, ses limites par modèle, la remise', () => {
    const r = page.hostRows([q({ models: [{ name: 'Opus', pct: 91, level: 'waiting' }] }), q({ alias: 'autre@example.com', uuid: 'u2', active: false, pct: 99, level: 'waiting' })], null, null, null, null, []);
    expect(brief(r)).toEqual([['compte moi · Max 20x', ''], ['44 % semaine', 'ok'], ['91 % Opus', 'ko'], ['↻ 4 j', '']]);
    expect(r.sub).toEqual([]);
  });
  test('même compte qu’ici ou non : dit dans l’infobulle', () => {
    expect(page.hostRows([q()], null, null, null, null, ['u1']).parts[0]!.tip).toContain('même quota');
    expect(page.hostRows([q()], null, null, null, null, ['u9']).parts[0]!.tip).toContain('un autre compte');
    expect(page.hostRows([q()], null, null, null, null, []).parts[0]!.tip).toBe('moi@example.com');
  });
  test('seuils franchis, quota plein avant la remise, relevé périmé ou absent', () => {
    expect(brief(page.hostRows([q({ pct: 80, level: 'ask', fullAt: 1 })], null, null, null, null, []))).toEqual([['compte moi · Max 20x', ''], ['80 % semaine', 'pending'], ['↻ 4 j', 'pending']]);
    expect(brief(page.hostRows([q({ expired: true, stale: true, resetIn: '' })], null, null, null, null, []))).toEqual([['compte moi · Max 20x', ''], ['44 % semaine', 'draft']]);
    expect(brief(page.hostRows([q({ stale: true })], null, null, null, null, [])).pop()).toEqual(['relevé ancien', 'draft']);
    expect(brief(page.hostRows([q({ ok: false, status: 'pending', plan: '' })], null, null, null, null, []))).toEqual([['compte moi', ''], ['quota pas encore mesuré', 'pending']]);
    expect(page.hostRows([], null, null, null, null, [])).toEqual({ parts: [], sub: ['quota non relevé sur ce poste'] });
    expect(page.hostRows(undefined, null, null, null, null, undefined).sub).toEqual(['quota non relevé sur ce poste']);
  });
  test('aucun compte marqué connecté : tous les comptes relevés', () => {
    const r = page.hostRows([q({ active: false }), q({ alias: 'autre@example.com', active: false, pct: 10 })], null, null, null, null, []);
    expect(r.parts.filter((p) => p.text.startsWith('compte ')).map((p) => p.text)).toEqual(['compte moi · Max 20x', 'compte autre · Max 20x']);
  });
  test('mode dégradé, signes vitaux (en couleur seulement au-delà d’un seuil), version', () => {
    const vit = { stale: false, cells: [{ big: '9 Go', label: 'disque', level: 'waiting', tip: 'd' }, { big: '63 %', label: 'mém. vive', level: 'idle', tip: 'm' }] };
    const r = page.hostRows([q({ resetIn: '' })], { level: 'ask', text: 'x', tip: 'pourquoi' }, vit, '0.1.300', '0.1.317', []);
    expect(brief(r).slice(2)).toEqual([['💡 mode dégradé', 'pending'], ['9 Go disque', 'ko']]);
    expect(r.sub).toEqual(['63 % mém. vive', 'Sessions Desk v0.1.300 (ici v0.1.317)']);
    expect(page.hostRows([q()], null, { stale: true, cells: [] }, '0.1.317', '0.1.317', []).sub).toEqual(['signes vitaux anciens', 'Sessions Desk v0.1.317']);
  });
});

describe('gestes', () => {
  test('lisible et répondable comme une session ouverte', () => {
    expect(page.isLive({ kind: 'peer' })).toBe(true);
    expect(page.isLive({ kind: 'open' })).toBe(true);
    for (const it of [{ kind: 'closed' }, { kind: 'run' }, { kind: 'pass' }, null, undefined]) expect(page.isLive(it)).toBe(false);
  });
  test('tâches de fond : celles de ce poste et de chaque autre poste, sous « poste|numéro » — deux postes donnent les mêmes numéros', () => {
    const src2 = js.match(/\nfunction hostJobs\([^)]*\) \{[\s\S]*?\n\}\n/)![0];
    const hostJobs = new Function(src2 + '\nreturn hostJobs;')() as (d: unknown, field: string) => { key: string; job: { id: number } }[];
    const d = { closes: [{ id: 1, pid: 10 }], peers: [{ name: 'portable', host: { closes: [{ id: 1, pid: 20 }, { id: 2, pid: 21 }] } }, { name: 'eteint', host: null }, null] };
    expect(hostJobs(d, 'closes').map((x) => x.key)).toEqual(['|1', 'portable|1', 'portable|2']);
    expect(hostJobs(d, 'relaunches')).toEqual([]);
    expect(hostJobs(null, 'closes')).toEqual([]);
    // La page note sa demande sous la même clé, et suit la fermeture d'une session là où elle tourne.
    expect(js).toContain("closeAsked.set((it.machine || '') + '|' + r.id, { name: label(it), it, force })");
    expect(js).toContain("relaunchAsked.set((it.machine || '') + '|' + r.id, it.key)");
    expect(js).toContain('closeRunningFor(hostOf(it, data).closes, it.pid)');
  });
  test('pièces jointes d’une réponse à une session d’ailleurs : recopiées là-bas, le message cite leur chemin là-bas ; échec dit, rien n’est envoyé', async () => {
    const grabFn = (name: string) => js.match(new RegExp('\\n(?:async )?function ' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n'))![0];
    const make = (answer: unknown) => { const said: string[] = [], calls: [string, unknown][] = [];
      const fetch = async (url: string, init: { body: string }) => { calls.push([url, JSON.parse(init.body)]); if (answer === 'boom') throw new Error('x'); return { json: async () => answer }; };
      const farAttach = new Function('T', 'say', 'fetch', 'sx', grabFn('farRefs') + grabFn('farAttach') + '\nreturn farAttach;')((fr: string) => fr, (t: string) => { said.push(t); }, fetch, page.sx) as (it: unknown, paths: string[], text: string) => Promise<string | null>;
      return { farAttach, said, calls }; };
    const far = { machine: 'portable', pid: 7 }, text = 'Regarde Capture : "C:\\d\\a.png"';
    const ok = make({ files: [{ from: 'C:\\d\\a.png', to: '/home/u/up/a.png' }] });
    expect(await ok.farAttach(far, ['C:\\d\\a.png'], text)).toBe('Regarde Capture : "/home/u/up/a.png"');
    expect(ok.calls).toEqual([['/api/peer/portable/attach', { paths: ['C:\\d\\a.png'] }]]);
    // Session d'ici, ou rien de joint : le message tel quel, aucun appel.
    expect(await ok.farAttach({ pid: 7 }, ['C:\\d\\a.png'], text)).toBe(text);
    expect(await ok.farAttach(far, [], text)).toBe(text);
    expect(ok.calls).toHaveLength(1);
    const refused = make({ error: 'pièce jointe inconnue de ce poste' });
    expect(await refused.farAttach(far, ['x'], text)).toBeNull();
    expect(refused.said.at(-1)).toBe('non envoyé : pièce jointe inconnue de ce poste');
    const down = make('boom');
    expect(await down.farAttach(far, ['x'], text)).toBeNull();
    expect(down.said.at(-1)).toBe('non envoyé : poste injoignable');
    // La zone de pièces jointes est offerte à toute session vivante, et la réponse passe par la recopie avant l'envoi.
    expect(js).toContain("if (isLive(it)) box.append(attachBar('reply:' + it.key));");
    expect(js).toContain('const far = await farAttach(it, attList(akey).filter(a => a.path).map(a => a.path), text); sending = false; if (far === null) return; text = far;');
  });
  test('barre d’actions : les gestes d’une session ouverte, par le relais — sauf son onglet et ce qui part de sa conversation ou d’un fichier d’ici', () => {
    const far = { kind: 'peer', key: A, machine: 'portable', status: 'idle', state: 'idle', pr: 12, prInfo: { state: 'OPEN' } };
    const l = page.actionsFor(far, { canWrite: true, team: true });
    expect(l.map((a) => a.id)).toEqual(['copy', 'ref', 'fav', 'folder', 'delegate', 'followUp', 'fork', 'freshReview', 'prFeedback', 'write', 'unread', 'later1h', 'later3h', 'laterDay', 'close', 'relaunch', 'handoff', 'handoffAuto', 'detach', 'merge']);
    expect(l.some((a) => a.primary)).toBe(false);
    // Les mêmes, moins ce qui reste sur la page de son poste.
    const here = page.actionsFor({ ...far, kind: 'open' }, { canWrite: true, team: true }).map((a) => a.id);
    expect(here.filter((id) => !l.some((a) => a.id === id))).toEqual(['focus', 'delegation', 'transfer']);
    expect(page.actionsFor({ ...far, status: 'busy', state: 'busy' }, { canWrite: true }).map((a) => a.id)).toContain('interrupt');
    expect(page.actionsFor({ ...far, done: true }, { canWrite: true }).map((a) => a.id)).toContain('seen');
    // Onglet introuvable : jamais dit d'une session d'ailleurs, et l'onglet n'y est pas le geste principal.
    expect(page.actionsFor(far, { canWrite: true, remote: false }).some((a) => a.primary)).toBe(false);
    for (const a of page.actionsFor(far, { canWrite: false })) if (['close', 'relaunch', 'handoff', 'handoffAuto', 'unread'].includes(a.id)) expect(a, a.id).toMatchObject({ disabled: true });
  });
  test('garde-fou : tout ce qui agit par pid sur le poste d’ici ne retient que le genre « open »', () => {
    // Envoi groupé, fermeture groupée, relance groupée, sessions inactives : leurs listes ; onglet, fermeture, relance : leur garde.
    // L'envoi groupé admet les autres postes : seuls les pid d'ici vont au serveur d'ici (bcPlan, bc-page.test.ts), le reste passe par le relais.
    expect([...js.matchAll(/'\/api\/send-many'/g)]).toHaveLength(1);
    expect(js).toMatch(/fetch\('\/api\/send-many', \{ \.\.\.head, body: JSON\.stringify\(\{ pids: plan\.here,/);
    expect(js).toMatch(/plan = bcPlan\(targets\)/);
    expect(js).toMatch(/\nasync function bcFar\(machine, its, text, force\) \{\n  const call = async \(path, body\) => \{ try \{ return await \(await fetch\(sx\(\{ machine \}, path\)/);
    expect(js).toMatch(/bcEligible\(\)\.filter\(it => it\.kind === 'open' && closable\(it\)\)/);
    expect(js).toMatch(/\nconst idleList = \(\) => allItems\(\)\.filter\(it => it\.kind === 'open' &&/);
    expect(js).toMatch(/\nconst closable = it => \{\n  const g = it\.git; if \(it\.kind !== 'open' \|\|/);
    expect(js).toMatch(/\nfunction restartPlan\(items\) \{[\s\S]{0,120}?if \(it\.kind !== 'open' \|\|/);
    expect(js).toMatch(/\nasync function openTab\(it\) \{\n  if \(!it \|\| it\.kind !== 'open'\) return;/);
    // Interrompre, relancer, fermer, passer la main, changer de mode : admis pour un autre poste, toujours par le relais (sx) — son pid ne part jamais vers l'API d'ici.
    for (const f of ['interrupt', 'relaunch', 'closeSession', 'handoff']) expect(js, f).toMatch(new RegExp(`\\nasync function ${f}\\(it\\) \\{\\n  if \\(!isLive\\(it\\)\\) return;`));
    for (const r of ['interrupt', 'relaunch', 'close', 'handoff', 'mode']) { const all = [...js.matchAll(new RegExp(`'/api/${r}\\?`, 'g'))]; expect(all.length, r).toBeGreaterThan(0); expect([...js.matchAll(new RegExp(`post\\(sx\\(it, '/api/${r}\\?`, 'g'))], r).toHaveLength(all.length); }
    // Modèle de la session : admis pour un autre poste, mais toujours par le relais (sx) — son pid ne part jamais vers l'API d'ici.
    expect(js).toMatch(/fetch\(sx\(it, '\/api\/model\?pid=' \+ it\.pid\)/);
    expect([...js.matchAll(/\/api\/model\?/g)]).toHaveLength(1);
  });
  test('ce qui se LIT d’une session d’ailleurs ne se commande pas d’ici : pas de relecture git ; une attente Teams se pilote sur SON poste, par le relais', () => {
    expect(js).toMatch(/const refresh = it\.machine \? el\('span', null, T\('sur ' \+ it\.machine/);
    expect(js).toMatch(/if \(!it\.machine\) refresh\.onclick = /);
    expect([...js.matchAll(/fetch\((.{0,12}'\/api\/teams-wait')/g)].map((m) => m[1])).toEqual(["sx(it, '/api/teams-wait'"]);
    expect(js).toMatch(/\nconst closableShown = it => closable\(it && it\.kind === 'peer' \? \{ \.\.\.it, kind: 'open' \} : it\);/);
    expect([...js.matchAll(/closableShown\(it\)/g)]).toHaveLength(2);   // les deux lignes du bloc git, rien qui ferme
  });
  test('aucun appel par pid ne part hors du relais pour une session lisible d’ailleurs', () => {
    // Lecture d'écran, envois, touches : tous passent par sx(). Les seuls /api/…?pid= restants visent des sessions « open ».
    const direct = [...js.matchAll(/fetch\('\/api\/(send|keys|screen)\?pid=/g)].map((m) => m[1]);
    expect(direct).toEqual(['send']);   // demande Teams entrante : module du poste principal, sessions d'ici seulement
  });
});
