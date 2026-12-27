// Livraisons de l'équipe (src/deliveries.ts) : configuration, versions déployées, ascendance, compte rendu, et des
// passes entières avec un faux GitHub — aucun appel réseau.
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { Automations, passOf } from '../src/automations.ts';
import { DeliveriesRunner, deploymentOf, firstShipped, personOf, readKnown, refGroups, refLines, SETTLE_MS, shippedAt, urlOf, type Commit, type Deployment, type GraphQL } from '../src/deliveries.ts';
import { parseAutomations, parseDeliveries, type AutomationDef, type AutomationDeliveries } from '../src/modules.ts';
import type { Dashboard } from '../src/state.ts';

const root = mkdtempSync(join(tmpdir(), 'sd-deliveries-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const M = 60_000, H = 60 * M, DAY = 24 * H;
const NOW = new Date(2026, 10, 18, 8, 30).getTime();      // mercredi, heure locale
const commit = (sha: string, o: Partial<Commit> = {}): Commit => ({ sha, title: `feat: ${sha}`, prs: [], at: NOW - 5 * H, parents: [], login: 'alice', email: 'alice@example.com', ...o });
const dep = (sha: string, at: number, state: Deployment['state'] = 'ok'): Deployment => ({ sha, createdAt: at, state, at });
const tickets = { pattern: 'HD-(\\d{6,7})', ref: 'HD-{id}', url: 'https://tickets.example.com/{id}' };
const people = [{ name: 'Alice', authors: ['alice'] }, { name: 'Bob', authors: ['bob', 'bob@example.com'] }];

describe('configuration', () => {
  const env = { home: 'C:\\Users\\moi', localAppData: 'C:\\L', temp: 'C:\\T' };
  test('`deliveries` : au moins une personne et un dépôt bien écrits ; heures et jours comme `run`', () => {
    expect(parseDeliveries({ people: [{ name: 'Alice', authors: ['Alice', 'a b', 3] }, { name: 'Vide', authors: [] }, { name: 'Alice', authors: ['x'] }],
      repos: [{ repo: 'moi/appli', environment: 'Production' }, { repo: 'pas un dépôt' }, { repo: 'MOI/Appli' }, { repo: 'moi/autre', branch: 'main; rm' }], at: ['8:30', '25:00'], days: [5, 1, 8], lookbackDays: 500 }))
      .toEqual({ people: [{ name: 'Alice', authors: ['alice'] }], repos: [{ repo: 'moi/appli', branch: '', environment: 'Production' }, { repo: 'moi/autre', branch: '', environment: '' }], at: [510], days: [1, 5], monthDays: [], lookbackDays: 60 });
    expect(parseDeliveries({ people: [{ name: 'Alice', authors: ['alice'] }], repos: [] })).toBeNull();
    expect(parseDeliveries({ people: [], repos: [{ repo: 'moi/appli' }] })).toBeNull();
  });
  test('demande `runs` ; `run` l\'emporte ; l\'ordre « run » est réservé', () => {
    const deliveries = { people: [{ name: 'Alice', authors: ['alice'] }], repos: [{ repo: 'moi/appli' }] };
    const base = { label: 'L', history: 'C:\\h.jsonl', deliveries };
    const [a, b, c] = parseAutomations([{ ...base, id: 'a', runs: 'C:\\r', orders: [{ id: 'run', label: 'Pris', session: { cwd: 'C:\\x', prompt: 'p' } }] }, { ...base, id: 'b' },
      { ...base, id: 'c', runs: 'C:\\r', run: { promptFile: 'C:\\p.md', cwd: 'C:\\d' } }], env);
    expect(a!.deliveries?.people[0]!.name).toBe('Alice'); expect(a!.orders).toEqual([]);
    expect(b!.deliveries).toBeUndefined(); expect(c!.deliveries).toBeUndefined(); expect(c!.run).not.toBeNull();
  });
});

describe('versions déployées', () => {
  test('une version compte quand tous ses déploiements ont réussi et que plus rien n\'y bouge', () => {
    const s = shippedAt([dep('ok', NOW - 3 * H), dep('ok', NOW - 2 * H), dep('cours', NOW - 2 * H), dep('cours', NOW - 2 * H, 'pending'), dep('casse', NOW - 2 * H), dep('casse', NOW - 2 * H, 'bad'), dep('frais', NOW - M)], NOW - SETTLE_MS);
    expect([...s]).toEqual([['ok', NOW - 2 * H]]);
  });
  test('un échec relancé avec succès est levé, pas une réussite d\'avant l\'échec ni une relance incomplète', () => {
    expect(shippedAt([dep('a', NOW - 3 * H, 'bad'), dep('a', NOW - 2 * H)], NOW).get('a')).toBe(NOW - 2 * H);
    expect(shippedAt([dep('a', NOW - 3 * H), dep('a', NOW - 2 * H, 'bad')], NOW).size).toBe(0);
    expect(shippedAt([dep('a', NOW - 3 * H, 'bad'), dep('a', NOW - 3 * H, 'bad'), dep('a', NOW - 2 * H)], NOW).size).toBe(0);
  });
  test('un déploiement remplacé (INACTIVE) reste réussi, à l\'heure de sa réussite', () => {
    const iso = (t: number): string => new Date(t).toISOString();
    expect(deploymentOf({ commitOid: 'a', createdAt: iso(NOW), state: 'INACTIVE', statuses: { nodes: [{ state: 'INACTIVE', createdAt: iso(NOW + DAY) }, { state: 'SUCCESS', createdAt: iso(NOW + M) }] } })).toMatchObject({ state: 'ok', at: NOW + M });
    expect(deploymentOf({ commitOid: 'a', createdAt: iso(NOW), state: 'FAILURE', statuses: { nodes: [] } }).state).toBe('bad');
    expect(deploymentOf({ commitOid: 'a', createdAt: iso(NOW), state: 'WAITING', statuses: { nodes: [] } }).state).toBe('pending');
  });
  test('l\'ascendance fait foi : un commit plus vieux mais fusionné après n\'est pas dans la version', () => {
    // base ← v1 ; base ← tard (daté d'avant v1) ; fusion(v1, tard)
    const list = [commit('fusion', { parents: ['v1', 'tard'] }), commit('v1', { parents: ['base'] }), commit('tard', { parents: ['base'], at: NOW - 9 * H }), commit('base')];
    const f = firstShipped(list, new Map([['v1', 10]]));
    expect([f.get('base'), f.get('v1'), f.get('tard')]).toEqual([10, 10, undefined]);
    const g = firstShipped(list, new Map([['fusion', 20], ['v1', 10]]));
    expect([g.get('base'), g.get('v1'), g.get('tard'), g.get('fusion')]).toEqual([10, 10, 20, 20]);
  });
  test('auteur par compte ou adresse, jamais un commit de fusion', () => {
    expect(personOf(commit('a'), people)).toBe('Alice');
    expect(personOf(commit('a', { login: '', email: 'bob@example.com' }), people)).toBe('Bob');
    expect(personOf(commit('a', { login: 'carol', email: 'c@example.com' }), people)).toBeNull();
    expect(personOf(commit('a', { parents: ['x', 'y'] }), people)).toBeNull();
    expect(urlOf('moi/appli', { sha: 'abc' })).toBe('https://github.com/moi/appli/commit/abc');
  });
  test('références : un groupe par sujet, tickets puis PR ; ce qui n\'en a pas est à part', () => {
    const d = (sha: string, title: string, prs: { number: number; title: string }[] = []) => ({ repo: 'moi/appli', sha, person: 'Alice', title, url: '', at: 0, prs });
    const r = refGroups([d('a', 'feat: x (HD-111111)', [{ number: 2, title: '' }]), d('b', 'fix: y'), d('c', 'feat: z (HD-222222)'), d('e', 'fix: x', [{ number: 2, title: 'suite HD-333333' }])], false, tickets);
    expect(r.groups.map((g) => g.map((x) => x.label))).toEqual([['HD-111111', 'HD-333333', 'PR #2'], ['HD-222222']]);
    expect(r.groups[0]![0]!.url).toBe('https://tickets.example.com/111111'); expect(r.bare.map((x) => x.sha)).toEqual(['b']);
    // Un commit qui relie deux sujets déjà vus les réunit ; sans module `tickets`, il reste les PR.
    expect(refGroups([d('a', 'HD-111111'), d('b', 'HD-222222'), d('c', 'HD-111111 HD-222222')], false, tickets).groups).toHaveLength(1);
    expect(refGroups([d('a', 'HD-111111', [{ number: 2, title: '' }])], true, null).groups).toEqual([[{ label: 'PR appli#2', url: 'https://github.com/moi/appli/pull/2' }]]);
  });
  test('une ligne trop longue est coupée entre deux références, jamais dans une adresse', () => {
    const refs = Array.from({ length: 9 }, (_, i) => ({ label: `PR #${i}`, url: `https://github.com/moi/appli/pull/${i}${'0'.repeat(30)}` })), l = refLines(refs, 'Alice');
    expect(l.length).toBeGreaterThan(1); expect(l.every((x) => x.length <= 300 && x.startsWith('Alice · PR #'))).toBe(true);
    expect(l.join(' · ').match(/https:/g)).toHaveLength(9);
  });
  test('historique : lignes abîmées ignorées, dernier relevé par dépôt', () => {
    const k = readKnown(['{"pass":{}}', '{"deliveries": cassé', JSON.stringify({ deliveries: { repos: { 'moi/a': { until: 1, head: 'x' } }, shas: ['s1'] } }), JSON.stringify({ deliveries: { repos: { 'moi/a': { until: 2, head: 'y' } }, shas: ['s2'] } })].join('\n'));
    expect(k).toEqual({ repos: { 'moi/a': { until: 2, head: 'y' } }, shas: new Set(['s1', 's2']) });
  });
});

/** Un faux GitHub : commits (du plus récent au plus ancien) et déploiements par dépôt, servis par pages de `size`. */
function github(repos: Record<string, { commits: Commit[]; deployments?: Deployment[] } | 'panne'>, size = 100): { gql: GraphQL; calls: string[] } {
  const calls: string[] = [], iso = (t: number): string => new Date(t).toISOString();
  const gql: GraphQL = async (q, v) => {
    const kind = q.includes('deployments(') ? 'deployments' : 'commits', r = repos[`${v.o}/${v.n}`]!; calls.push(kind);
    if (r === 'panne') throw new Error('réseau absent');
    if (q.includes('associatedPullRequests')) {        // seulement pour les commits retenus, une PR abandonnée en plus
      expect(kind).toBe('commits'); calls[calls.length - 1] = 'prs';
      return { repository: Object.fromEntries([...q.matchAll(/(c\d+):object\(oid:"([^"]+)"\)/g)].map((m) => [m[1], { associatedPullRequests: { nodes: [{ number: 99, title: 'Abandon', state: 'CLOSED' }, ...r.commits.find((c) => c.sha === m[2])!.prs.map((p) => ({ ...p, state: 'MERGED' }))] } }])) };
    }
    const from = Number(v.c ?? 0), page = <X>(l: X[]): object => ({ pageInfo: { hasNextPage: from + size < l.length, endCursor: String(from + size) } });
    if (kind === 'deployments') {
      const l = [...(r.deployments ?? [])].sort((a, b) => b.createdAt - a.createdAt), st = { ok: 'SUCCESS', bad: 'FAILURE', pending: 'IN_PROGRESS' };
      return { repository: { deployments: { ...page(l), nodes: l.slice(from, from + size).map((d) => ({ commitOid: d.sha, createdAt: iso(d.createdAt), state: 'ACTIVE', statuses: { nodes: [{ state: st[d.state], createdAt: iso(d.at) }] } })) } } };
    }
    const l = r.commits.filter((c) => c.at >= Date.parse(v.since!));
    return { repository: { object: { oid: r.commits[0]!.sha, history: { ...page(l), nodes: l.slice(from, from + size).map((c) => ({ oid: c.sha, message: c.title + '\n\ncorps', committedDate: iso(c.at), parents: { nodes: c.parents.map((oid) => ({ oid })) }, author: { email: c.email, user: c.login ? { login: c.login } : null } })) } } } };
  };
  return { gql, calls };
}
const chain = (...c: Commit[]): Commit[] => c.map((x, i) => ({ ...x, parents: c[i + 1] ? [c[i + 1]!.sha] : [] }));
let n = 0;
function auto(o: Partial<AutomationDeliveries> = {}): AutomationDef {
  const dir = join(root, String(++n));
  return { id: 'equipe', label: 'Équipe', icon: '🚢', history: join(dir, 'h.jsonl'), runs: join(dir, 'runs'), cli: '', python: 'python', everyMinutes: null, orders: [], health: null, run: null, sessionCwd: '',
    deliveries: { people, repos: [{ repo: 'moi/appli', branch: '', environment: 'Production' }], at: [510], days: [], monthDays: [], lookbackDays: 14, ...o } };
}
const pass = async (def: AutomationDef, gql: GraphQL, now: number): Promise<ReturnType<typeof passOf>> => {
  const r = new DeliveriesRunner({ gql, now: () => now, sleep: async () => {}, tickets: () => tickets }); const s = r.start(def); expect(s.error).toBeNull(); await s.done;
  return passOf(JSON.parse(readFileSync(def.history, 'utf8').trim().split('\n').at(-1)!));
};
const items = (p: ReturnType<typeof passOf>, title: string): string[] => p!.details.find((d) => d.title.startsWith(title))!.items;

describe('une passe', () => {
  test('ce qui est arrivé en production depuis la veille, par personne ; le reste en attente ; puis seulement le nouveau', async () => {
    const commits = chain(commit('a3', { title: 'feat: attend HD-333333 (#3)', at: NOW - H }), commit('b1', { login: '', email: 'bob@example.com', at: NOW - 4 * H }), commit('c1', { login: 'carol', email: '' }), commit('a2', { title: 'feat: export (HD-222222)', prs: [{ number: 2, title: 'Export' }] }), commit('a1', { at: NOW - 3 * DAY }));
    const deployments = [dep('b1', NOW - 3 * H), dep('a1', NOW - 2 * DAY)];
    const def = auto(), p1 = await pass(def, github({ 'moi/appli': { commits, deployments } }).gql, NOW);
    expect(p1).toMatchObject({ status: 'ok', level: 'ok', quiet: false, files: ['report.md'] });
    expect(p1!.summary).toBe('Alice : HD-222222, PR #2 · Bob : 1 commit sans PR ni ticket');
    expect(items(p1, 'Alice')).toEqual(['HD-222222 https://tickets.example.com/222222 · PR #2 https://github.com/moi/appli/pull/2']);
    expect(items(p1, 'Bob')).toEqual(['1 commit sans PR ni ticket']);
    expect(items(p1, 'Sans PR')).toEqual(['Bob · feat: b1 https://github.com/moi/appli/commit/b1']);
    expect(items(p1, 'Intégrés')).toEqual(['Alice · HD-333333 https://tickets.example.com/333333 · PR #3 https://github.com/moi/appli/pull/3']);
    expect(readFileSync(join(p1!.runDir!, 'report.md'), 'utf8')).toContain('- [HD-222222](https://tickets.example.com/222222) · [PR #2](https://github.com/moi/appli/pull/2)\n');

    const p2 = await pass(def, github({ 'moi/appli': { commits, deployments: [dep('a3', NOW + H), ...deployments] } }).gql, NOW + DAY);
    expect(items(p2, 'Alice')).toHaveLength(1); expect(items(p2, 'Alice')[0]).toContain('PR #3'); expect(items(p2, 'Bob')).toEqual([]);
    // La même version redéployée ne redit rien ; une journée sans livraison est une passe silencieuse.
    const p3 = await pass(def, github({ 'moi/appli': { commits, deployments: [dep('a3', NOW + 25 * H), dep('a3', NOW + H), ...deployments] } }).gql, NOW + 2 * DAY);
    expect(p3).toMatchObject({ status: 'nothing', quiet: true });
  });
  test('un déploiement qui bouge encore est laissé à la passe suivante, qui le dit', async () => {
    const commits = chain(commit('a1'), commit('v0', { login: 'carol', email: '', at: NOW - 3 * DAY })), old = dep('v0', NOW - 2 * DAY), def = auto();
    const p1 = await pass(def, github({ 'moi/appli': { commits, deployments: [dep('a1', NOW - 5 * M), old] } }).gql, NOW);
    expect(p1!.status).toBe('nothing'); expect(items(p1, 'Intégrés')).toHaveLength(1);
    const p2 = await pass(def, github({ 'moi/appli': { commits, deployments: [dep('a1', NOW - 5 * M), old] } }).gql, NOW + DAY);
    expect(items(p2, 'Alice')).toHaveLength(1);
  });
  test('pages : rien lu au-delà d\'une version déployée avant la passe précédente, une version coupée par la page attend la suite', async () => {
    const commits = chain(commit('a1'), commit('v0', { at: NOW - 3 * DAY }), commit('vieux', { at: NOW - 4 * DAY }));
    // Page de 3 : la première s'arrête au milieu de v0, dont l'échec n'est lu qu'à la deuxième.
    const deployments = [dep('a1', NOW - 2 * H), dep('a1', NOW - 2 * H), dep('v0', NOW - 2 * DAY), dep('v0', NOW - 2 * DAY - M, 'pending'), dep('vieux', NOW - 3 * DAY), dep('vieux', NOW - 3 * DAY), dep('x', NOW - 4 * DAY), dep('y', NOW - 5 * DAY), dep('z', NOW - 6 * DAY), dep('w', NOW - 7 * DAY)];
    const gh = github({ 'moi/appli': { commits, deployments } }, 3), p = await pass(auto(), gh.gql, NOW);
    expect(items(p, 'Sans PR').map((i) => i.split(' https')[0])).toEqual(['Alice · feat: a1', 'Alice · feat: v0']);
    expect(gh.calls.filter((c) => c === 'deployments')).toHaveLength(3);
  });
  test('sans environnement, la branche fait foi : tête de la passe précédente contre tête du jour', async () => {
    const def = auto({ repos: [{ repo: 'moi/appli', branch: 'main', environment: '' }] }), old = commit('a1', { at: NOW - 2 * DAY });
    expect((await pass(def, github({ 'moi/appli': { commits: chain(old) } }).gql, NOW))!.status).toBe('nothing');
    // Un commit daté d'avant la passe précédente, mais poussé après : il est nouveau sur la branche.
    const p = await pass(def, github({ 'moi/appli': { commits: chain(commit('a2', { at: NOW - H }), old) } }).gql, NOW + DAY);
    expect(items(p, 'Alice')).toHaveLength(1);
  });
  test('un dépôt illisible : dit, repris plus tard sans rien perdre ; tous illisibles : passe en échec', async () => {
    const def = auto({ repos: [{ repo: 'moi/appli', branch: '', environment: 'Production' }, { repo: 'moi/site', branch: '', environment: 'Production' }] });
    const appli = { commits: chain(commit('a1'), commit('v0', { at: NOW - 3 * DAY })), deployments: [dep('a1', NOW - 2 * H), dep('v0', NOW - 2 * DAY)] };
    const site = { commits: chain(commit('s1'), commit('t0', { at: NOW - 3 * DAY })), deployments: [dep('s1', NOW - 2 * H), dep('t0', NOW - 2 * DAY)] };
    await pass(def, github({ 'moi/appli': appli, 'moi/site': site }).gql, NOW - 3 * H);
    const p2 = await pass(def, github({ 'moi/appli': appli, 'moi/site': 'panne' }).gql, NOW);
    expect(p2).toMatchObject({ status: 'ok', level: 'warn' }); expect(items(p2, 'Relevé incomplet')[0]).toContain('réseau absent');
    const gh = github({ 'moi/appli': 'panne', 'moi/site': 'panne' }), p3 = await pass(def, gh.gql, NOW + H);
    expect(p3).toMatchObject({ status: 'failed', level: 'error', summary: 'Relevé impossible : réseau absent' }); expect(gh.calls).toHaveLength(6);
    const p4 = await pass(def, github({ 'moi/appli': appli, 'moi/site': site }).gql, NOW + DAY);
    expect(items(p4, 'Alice')).toHaveLength(1); expect(items(p4, 'Sans PR')[0]).toContain('/moi/site/commit/s1');
  });
  test('un environnement sans aucun déploiement est une erreur, pas « rien de nouveau »', async () => {
    const p = await pass(auto(), github({ 'moi/appli': { commits: [commit('a1')], deployments: [] } }).gql, NOW);
    expect(p!.status).toBe('failed'); expect(p!.summary).toContain('Production');
  });
});

describe('dans le module', () => {
  const dash = (defs: AutomationDef[]): Dashboard => ({ cfg: { modules: { automations: defs }, temp: root }, openSessions: async () => [], driver: { call: async () => [] }, sf: (f: string) => join(root, f) }) as unknown as Dashboard;
  const until = async (ok: () => boolean): Promise<void> => { for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 10)); };
  test('le créneau dû part une fois ; ordre « run » et prochaine passe dans la vue ; refusé sans lanceur', async () => {
    const def = auto(), autos = new Automations(dash([def])), gh = github({ 'moi/appli': { commits: [commit('a1')], deployments: [dep('a1', NOW - 2 * H)] } });
    expect((await autos.order('equipe', 'run')).status).toBe(409);
    await autos.runTick(NOW + M); expect(existsSync(def.history)).toBe(false);
    const runner = autos.deliveries = new DeliveriesRunner({ gql: gh.gql, now: () => NOW + M });
    await autos.runTick(NOW + M); await until(() => !runner.busy);
    await autos.runTick(NOW + 2 * M); await until(() => !runner.busy);
    expect(readFileSync(def.history, 'utf8').trim().split('\n')).toHaveLength(1);
    const v = await autos.view(NOW - H) as { automations: { orders: { id: string }[]; prompt: boolean; next: number }[] };
    expect(v.automations[0]).toMatchObject({ orders: [{ id: 'run' }], prompt: false }); expect(v.automations[0]!.next).toBeGreaterThan(Date.now());
    expect((await autos.order('equipe', 'run')).body).toEqual({ started: true }); await until(() => !runner.busy);
  });
});
