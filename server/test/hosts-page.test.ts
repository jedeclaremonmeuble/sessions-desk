// Page : écran « Postes » (?view=hosts) — ce poste et les autres postes du propriétaire sur un seul écran.
// hostsView est PURE (extraite d'app.js) : une ligne par poste, et le total de ce qui est lu en direct.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');
const grab = (re: RegExp, name: string): string => { const m = js.match(re); if (!m) throw new Error(name + ' introuvable dans la page'); return m[0]; };
const src = grab(/\nconst HOST_STATES = .*\n/, 'HOST_STATES') + grab(/\nfunction lastRows\(sessions\) \{[\s\S]*?\n\}\n/, 'lastRows') + grab(/\nfunction hostsView\(ms, now\) \{[\s\S]*?\n\}\n/, 'hostsView');
type Row = { sessions: { id: string; title: string; state: string; since: number }[]; name: string; self: boolean; level: string; status: string; tip: string; n: number; counts: { state: string; n: number }[]; old: number; oldText: string; version: string; differs: boolean; claude: string };
type View = { rows: Row[]; total: { machines: number; up: number; n: number; counts: { state: string; n: number }[]; todo: number; work: number; idle: number } };
const hostsView = new Function('const T = (fr, en) => fr;' + src + '\nreturn hostsView;')() as (ms: unknown, now: number) => View;

const NOW = 1_800_000_000_000, MIN = 60_000;
const self = (over: object = {}) => ({ name: 'bureau', self: true, ok: true, states: ['idle', 'busy', 'ask'], last: null, version: '0.1.317', ...over });
const peer = (over: object = {}) => ({ name: 'portable', self: false, ok: true, error: null, since: 0, states: ['waiting', 'idle', 'idle'], last: null, version: '0.1.317', ...over });

describe('sessions d’un poste qui ne répond plus', () => {
  const last = { at: NOW - 3 * 60 * MIN, n: 3, host: {}, sessions: [
    { id: 'aaaaaaaa-1', title: 'Zèbre', status: 'idle', done: false, since: 1 }, { id: 'bbbbbbbb-2', title: '', status: 'idle', done: true, since: 2 },
    { id: 'cccccccc-3', title: 'Alpha', status: 'waiting', done: false, since: 3 }, null, { title: 'sans identifiant' }] };
  test('telles qu’au dernier relevé : celles qui attendaient d’abord, « à relire » pour un tour fini non lu, l’identifiant à défaut de titre', () => {
    const r = hostsView([self(), peer({ ok: false, error: 'pas de réponse', since: NOW - MIN, states: [], last })], NOW).rows[1]!;
    expect(r.sessions).toEqual([{ id: 'cccccccc-3', title: 'Alpha', state: 'waiting', since: 3 }, { id: 'bbbbbbbb-2', title: 'bbbbbbbb', state: 'done', since: 2 }, { id: 'aaaaaaaa-1', title: 'Zèbre', state: 'idle', since: 1 }]);
    expect(r.n).toBe(3);
  });
  test('poste qui répond, ou jamais lu : aucune — ses sessions sont dans la liste, ou inconnues', () => {
    expect(hostsView([peer({ last })], NOW).rows[0]!.sessions).toEqual([]);
    expect(hostsView([peer({ ok: false, error: 'x', states: [], last: null })], NOW).rows[0]!.sessions).toEqual([]);
    expect(hostsView([peer({ ok: false, error: 'x', states: [], last: { at: NOW - MIN, n: 2, host: {} } })], NOW).rows[0]!.sessions).toEqual([]);   // relevé d'une version plus ancienne
  });
  test('l’écran les montre repliées, sous le compte du dernier relevé', () => {
    expect(js).toContain("if (r.old && r.sessions.length) {");
    expect(js).toContain("const dt = el('details', 'hl hlast')");
  });
});

describe('une ligne par poste', () => {
  test('version de Claude Code installée sur chaque poste, vide quand elle n’est pas lue', () => {
    expect(hostsView([self({ claude: '2.1.332' }), peer({ claude: '2.1.329' }), peer({ name: 'maison' })], NOW).rows.map((r) => r.claude)).toEqual(['2.1.332', '2.1.329', '']);
  });
  test('ce poste d’abord, quel que soit l’ordre reçu ; les autres dans l’ordre de la configuration', () => {
    const v = hostsView([peer(), peer({ name: 'maison' }), self()], NOW);
    expect(v.rows.map((r) => [r.name, r.self, r.status, r.level])).toEqual([['bureau', true, 'ce poste', 'busy'], ['portable', false, 'joignable', 'busy'], ['maison', false, 'joignable', 'busy']]);
  });
  test('sessions par état, du plus urgent au plus calme ; un état inconnu passe en dernier', () => {
    const r = hostsView([self({ states: ['idle', 'auto', 'busy', 'idle', 'nouveau', 'done', 'waiting', 'teams', 'shell', 'ask'] })], NOW).rows[0]!;
    expect(r.n).toBe(10);
    expect(r.counts).toEqual([{ state: 'waiting', n: 1 }, { state: 'ask', n: 1 }, { state: 'done', n: 1 }, { state: 'teams', n: 1 }, { state: 'busy', n: 1 }, { state: 'shell', n: 1 }, { state: 'idle', n: 2 }, { state: 'auto', n: 1 }, { state: 'nouveau', n: 1 }]);
    expect(hostsView([self({ states: [] })], NOW).rows[0]).toMatchObject({ n: 0, counts: [], old: 0, oldText: '' });
  });
  test('poste injoignable : depuis quand et pourquoi ; son dernier relevé donne le nombre de sessions, daté', () => {
    const r = hostsView([self(), peer({ ok: false, error: 'pas de réponse', since: NOW - 12 * MIN, states: [], last: { at: NOW - 3 * 60 * MIN, n: 4 } })], NOW).rows[1]!;
    expect(r).toMatchObject({ level: 'ask', status: 'injoignable depuis 12 min', n: 4, counts: [], old: NOW - 3 * 60 * MIN, oldText: 'relevé il y a 3 h' });
    expect(r.tip.split('\n')[0]).toBe('pas de réponse');
    expect(hostsView([peer({ ok: false, error: 'x', since: 0, last: { at: NOW - 3 * 1440 * MIN, n: 1 } })], NOW).rows[0]).toMatchObject({ status: 'injoignable', oldText: 'relevé il y a 3 j' });
  });
  test('poste injoignable jamais lu : dit, sans chiffre inventé', () => {
    for (const last of [null, undefined, {}, { at: 0, n: 9 }]) {
      expect(hostsView([peer({ ok: false, error: 'ENOTFOUND', since: NOW - MIN, states: ['idle'], last })], NOW).rows[0]).toMatchObject({ level: 'ask', n: 0, counts: [], old: 0, oldText: 'jamais lu' });
    }
  });
  test('poste pas encore lu (page tout juste ouverte) : ni vert ni alerte ; son dernier relevé reste montré', () => {
    expect(hostsView([peer({ ok: false, error: null, states: [] })], NOW).rows[0]).toMatchObject({ level: 'idle', status: 'pas encore lu', n: 0, old: 0, oldText: '' });
    expect(hostsView([peer({ ok: false, error: null, states: [], last: { at: NOW - 5 * MIN, n: 2 } })], NOW).rows[0]).toMatchObject({ level: 'idle', n: 2, oldText: 'relevé il y a 5 min' });
  });
  test('un poste qui répond ne montre jamais un dernier relevé', () => {
    expect(hostsView([peer({ last: { at: NOW - 5 * MIN, n: 9 } })], NOW).rows[0]).toMatchObject({ n: 3, old: 0, oldText: '' });
  });
  test('version : l’écart avec ce poste est signalé, jamais sans les deux versions', () => {
    const v = hostsView([self(), peer({ version: '0.1.300' }), peer({ name: 'maison', version: '' }), peer({ name: 'cave' })], NOW);
    expect(v.rows.map((r) => [r.name, r.version, r.differs])).toEqual([['bureau', '0.1.317', false], ['portable', '0.1.300', true], ['maison', '', false], ['cave', '0.1.317', false]]);
    expect(hostsView([self({ version: '' }), peer({ version: '0.1.300' })], NOW).rows[1]!.differs).toBe(false);
  });
  test('entrées vides ou sans nom : ignorées, sans lever', () => {
    for (const ms of [undefined, null, [], [null], [{ ok: true }]]) expect(hostsView(ms, NOW)).toMatchObject({ rows: [], total: { machines: 0, up: 0, n: 0, todo: 0, work: 0, idle: 0 } });
    expect(hostsView([self({ name: '' })], NOW).rows).toHaveLength(1);   // ce poste, même sans nom connu
  });
});

describe('total', () => {
  test('postes joignables (celui-ci compris) et sessions lues en direct seulement', () => {
    const v = hostsView([self(), peer(), peer({ name: 'maison', ok: false, error: 'pas de réponse', since: NOW - MIN, states: [], last: { at: NOW - 60 * MIN, n: 7 } })], NOW);
    expect(v.total).toMatchObject({ machines: 3, up: 2, n: 6, todo: 2, work: 1, idle: 3 });
    expect(v.total.counts).toEqual([{ state: 'waiting', n: 1 }, { state: 'ask', n: 1 }, { state: 'busy', n: 1 }, { state: 'idle', n: 3 }]);
  });
  test('« à traiter » : question, décision, à relire ; « au travail » : tour ou commande en cours ; Teams avec les inactives', () => {
    const t = hostsView([self({ states: ['waiting', 'ask', 'done', 'busy', 'shell', 'idle', 'teams', 'auto'] })], NOW).total;
    expect([t.todo, t.work, t.idle, t.n]).toEqual([3, 2, 2, 8]);
  });
});

describe('câblage de l’écran', () => {
  test('adresse, touche, menu et case de la ligne de signaux mènent à l’écran', () => {
    expect(js).toMatch(/\['board', 'launcher', 'deploys', 'envs', 'worktrees', 'hosts', 'chats',/);
    expect(js).toContain("hostsMode ? 'hosts' :");
    expect(js).toContain("else if (r.view === 'hosts') openHosts();");
    expect(js).toContain("else if (e.key === 'o') { if (hostsMode) closeHosts(); else if (!hostsOff()) openHosts(); }");
    expect(js).toContain("$('hostsbtn').hidden = hostsOff();");
    expect(js).toContain("else if (c.go.view === 'hosts') openHosts();");
  });
  test('ouvrir un autre écran ou une session ferme celui-ci', () => {
    for (const f of ['openBoard', 'openMosaic', 'openChats', 'openLauncher', 'openDeploys', 'openWorktrees', 'openNew', 'openBc']) expect(js, f).toMatch(new RegExp(`\\nfunction ${f}\\([^)]*\\) \\{[^\\n]*hostsMode = false;`));
    expect(js).toMatch(/\n {2}selected = key; lastScreen = null;[^\n]*hostsMode = false;/);
  });
  test('rien ne se commande depuis l’écran : aucun envoi, le poste d’ailleurs s’ouvre par un lien', () => {
    const body = grab(/\nfunction renderHosts\(force\) \{[\s\S]*?\n\}\n/, 'renderHosts');
    expect(body).not.toMatch(/fetch\(|post\(/);
    expect(body).toContain('peerHome(home, r.name)');
  });
  test('un poste qui ne répond pas est lu dans son dernier relevé, jamais dans l’état d’un autre', () => {
    const body = grab(/\nfunction hostsNow\(\) \{[\s\S]*?\n\}\n/, 'hostsNow');
    expect(body).toContain("const host = p.ok ? p.host || {} : (p.last && p.last.host) || {};");
    expect(body).toContain('states: p.ok ? of(p.name) : []');
  });
});
