// Module « deployments » : ce que le serveur retient du relevé d'un collecteur (`readDeployments`), ce qui avance
// d'un relevé au suivant (`advance`), ce que la page reçoit et les notifications d'arrivée en production.
// Fichiers dans un dossier temporaire, faux tableau de bord : aucune session réelle, aucun port.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import type { Dashboard } from '../src/state.ts';
import { advance, Deployments, observe, prUrlOf, readDeployments, when, type Kept, type Reading } from '../src/deployments.ts';

// Heures du relevé : des secondes.
const T0 = 1_800_000_000; const MS = T0 * 1000; const MIN = 60_000;
const commit = (sha: string, pr: number | null, over: Record<string, unknown> = {}): Record<string, unknown> =>
  ({ sha, title: pr ? `fix: sujet ${pr} (#${pr})` : 'chore: sans PR', at: T0 - 600, components: ['api'], ...over });
const file = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  at: T0, label: 'Produit', repo: 'https://github.com/exemple/produit', error: null,
  main: { sha: 'bbbbbbbbbb', committedAt: T0 - 60 },
  components: [
    { name: 'api', sha: 'aaaaaaaaaa', rolledOut: true, pending: 1, pendingSince: T0 - 600 },
    { name: 'frontend', sha: 'bbbbbbbbbb', rolledOut: true, pending: 0, pendingSince: null },
  ],
  pending: [commit('c0ffee0001', 101)],
  ...over,
});
const reading = (over: Record<string, unknown> = {}): Reading => readDeployments(file(over))!;

describe('readDeployments', () => {
  test('heures en millisecondes, composants, liste d’attente, PR lue du champ ou de la fin du titre', () => {
    const r = reading({ pending: [commit('C0FFEE0001', 101), { sha: 'c0ffee0002', title: 'feat: autre (#202)' }, commit('c0ffee0003', null), { sha: 'pas un sha' }, commit('c0ffee0001', 101)] });
    expect(r.at).toBe(MS);
    expect(r.label).toBe('Produit'); expect(r.repo).toBe('https://github.com/exemple/produit'); expect(r.error).toBeNull();
    expect(r.main).toEqual({ sha: 'bbbbbbbbbb', committedAt: MS - MIN });
    expect(r.components).toEqual([
      { name: 'api', sha: 'aaaaaaaaaa', rolledOut: true, pending: 1, pendingSince: MS - 10 * MIN, deployedAt: null },
      { name: 'frontend', sha: 'bbbbbbbbbb', rolledOut: true, pending: 0, pendingSince: null, deployedAt: null },
    ]);
    // « Depuis quand » publié par le collecteur : secondes ou date ISO, comme les autres heures.
    const d = reading({ components: [{ name: 'api', sha: 'aaaaaaaaaa', rolledOut: true, pending: 0, deployedAt: T0 - 3600 }, { name: 'web', sha: 'aaaaaaaaaa', rolledOut: true, pending: 0, deployedAt: 'hier' }] });
    expect(d.components.map((c) => c.deployedAt)).toEqual([MS - 60 * MIN, null]);
    expect(r.pending!.map((c) => [c.sha, c.pr])).toEqual([['c0ffee0001', 101], ['c0ffee0002', 202], ['c0ffee0003', null]]);
    expect(r.pending![0]).toEqual({ sha: 'c0ffee0001', title: 'fix: sujet 101 (#101)', pr: 101, at: MS - 10 * MIN, components: ['api'] });
  });
  test('date ISO acceptée ; sans heure ou sans forme attendue : pas un relevé', () => {
    expect(when('2027-01-15T08:00:00Z')).toBe(Date.UTC(2027, 0, 15, 8));
    expect(when(T0)).toBe(MS);
    for (const v of [0, -5, '', 'hier', null, undefined, {}]) expect(when(v), String(v)).toBeNull();
    expect(readDeployments(file({ at: '2027-01-15T08:00:00Z' }))!.at).toBe(Date.UTC(2027, 0, 15, 8));
    for (const raw of [null, [], 'x', {}, { at: T0 }, file({ at: null }), { components: [] }]) expect(readDeployments(raw), JSON.stringify(raw)).toBeNull();
  });
  test('liste absente : null (le collecteur ne la publie pas), pas une liste vide', () => {
    const { pending: _p, ...sans } = file();
    expect(readDeployments(sans)!.pending).toBeNull();
    expect(reading({ pending: [] }).pending).toEqual([]);
  });
  test('dépôt qui n’est pas une adresse https de dépôt : ignoré ; erreur gardée', () => {
    expect(reading({ repo: 'https://github.com/exemple/produit/' }).repo).toBe('https://github.com/exemple/produit');
    for (const repo of ['http://github.com/exemple/produit', 'javascript:alert(1)', 'https://github.com/exemple', 12]) expect(reading({ repo }).repo, String(repo)).toBe('');
    expect(reading({ error: 'cluster injoignable\nligne 2' }).error).toBe('cluster injoignable ligne 2');
  });
  test('forme « lanceur » : le bloc prod est lu tel quel, master vaut main', () => {
    const r = readDeployments({ at: T0, master: { sha: 'bbbbbbbbbb', committedAt: T0 - 60 },
      prod: { label: 'Produit', at: T0 - 30, error: null, components: [{ name: 'api', sha: 'aaaaaaaaaa', rolledOut: false, pending: null, pendingSince: null }] } })!;
    expect(r.at).toBe(MS - 30_000); expect(r.label).toBe('Produit');
    expect(r.main).toEqual({ sha: 'bbbbbbbbbb', committedAt: MS - MIN });
    expect(r.components).toEqual([{ name: 'api', sha: 'aaaaaaaaaa', rolledOut: false, pending: null, pendingSince: null, deployedAt: null }]);
    expect(r.pending).toBeNull();
  });
  test('bornes : 40 composants, 200 commits', () => {
    const r = reading({ components: Array.from({ length: 60 }, (_, i) => ({ name: `c${i}`, sha: 'aaaaaaaaaa', rolledOut: true, pending: 0 })),
      pending: Array.from({ length: 300 }, (_, i) => commit(`c0ffee${String(i).padStart(4, '0')}`, i + 1)) });
    expect(r.components.length).toBe(40); expect(r.pending!.length).toBe(200);
  });
});

describe('advance', () => {
  const next = (r: Reading, min: number, over: Partial<Reading>): Reading => ({ ...r, at: r.at + min * MIN, ...over });
  const rolled = (r: Reading, done: boolean) => r.components.map((c) => ({ ...c, rolledOut: done }));
  test('premier relevé : rien n’arrive, la liste est retenue', () => {
    const r = reading();
    const s = advance(null, r, MS);
    expect(s.arrived).toEqual([]);
    expect(s.kept).toEqual({ at: MS, pending: r.pending, rolling: [], recent: [] });
  });
  test('un commit qui n’attend plus, tous les composants à jour : déployé, daté du relevé', () => {
    const r0 = reading({ pending: [commit('c0ffee0001', 101), commit('c0ffee0002', 102)] });
    const k0 = advance(null, r0, MS).kept;
    const r1 = next(r0, 5, { pending: [r0.pending![1]!] });
    const s = advance(k0, r1, r1.at);
    expect(s.arrived.map((c) => [c.sha, c.pr, c.deployedAt])).toEqual([['c0ffee0001', 101, MS + 5 * MIN]]);
    expect(s.kept.pending.map((c) => c.sha)).toEqual(['c0ffee0002']);
    expect(s.kept.recent.map((c) => c.sha)).toEqual(['c0ffee0001']);
    // Le relevé suivant, identique : rien de neuf.
    const r2 = next(r1, 5, {});
    expect(advance(s.kept, r2, r2.at).arrived).toEqual([]);
    expect(advance(s.kept, r2, r2.at).kept.recent.map((c) => c.sha)).toEqual(['c0ffee0001']);
  });
  test('bascule pas finie : « en cours », puis déployé au relevé qui montre tout à jour', () => {
    const r0 = reading();
    const k0 = advance(null, r0, MS).kept;
    const r1 = next(r0, 5, { pending: [], components: rolled(r0, false) });
    const s1 = advance(k0, r1, r1.at);
    expect(s1.arrived).toEqual([]);
    expect(s1.kept.rolling.map((c) => c.sha)).toEqual(['c0ffee0001']);
    expect(s1.kept.recent).toEqual([]);
    const r2 = next(r1, 5, { components: rolled(r0, true) });
    const s2 = advance(s1.kept, r2, r2.at);
    expect(s2.arrived.map((c) => [c.sha, c.deployedAt])).toEqual([['c0ffee0001', MS + 10 * MIN]]);
    expect(s2.kept.rolling).toEqual([]);
  });
  test('relevé en erreur, sans liste, avec un composant d’état inconnu, ou pas plus récent : rien ne bouge', () => {
    const r0 = reading();
    const k0 = advance(null, r0, MS).kept;
    for (const r of [next(r0, 5, { pending: [], error: 'cluster injoignable' }), next(r0, 5, { pending: null }), { ...r0, pending: [] },
      next(r0, 5, { pending: [], components: [{ ...r0.components[0]!, pending: null, pendingSince: null }, r0.components[1]!] }), next(r0, -5, { pending: [] })]) {
      const s = advance(k0, r, MS + 5 * MIN);
      expect(s.kept).toBe(k0); expect(s.arrived).toEqual([]);
    }
  });
  test('un commit revenu en attente (retour arrière) quitte l’historique', () => {
    const r0 = reading();
    const r1 = next(r0, 5, { pending: [] });
    const k1 = advance(advance(null, r0, MS).kept, r1, r1.at).kept;
    expect(k1.recent.map((c) => c.sha)).toEqual(['c0ffee0001']);
    const r2 = next(r1, 5, { pending: r0.pending });
    const s2 = advance(k1, r2, r2.at);
    expect(s2.kept.recent).toEqual([]); expect(s2.kept.pending.map((c) => c.sha)).toEqual(['c0ffee0001']);
  });
  test('historique : 14 jours, 100 au plus, le plus récent en tête', () => {
    const old: Kept = { at: MS, pending: [], rolling: [], recent: [
      ...Array.from({ length: 120 }, (_, i) => ({ sha: `aaaa${String(i).padStart(4, '0')}`, title: '', pr: null, at: null, components: [], deployedAt: MS - i * MIN })),
      { sha: 'dddddddd', title: '', pr: null, at: null, components: [], deployedAt: MS - 15 * 24 * 60 * MIN }] };
    const r1 = next(reading({ pending: [] }), 5, {});
    const k = advance({ ...old, pending: reading().pending! }, r1, r1.at).kept;
    expect(k.recent.length).toBe(100);
    expect(k.recent[0]!.sha).toBe('c0ffee0001');
    expect(k.recent.some((c) => c.sha === 'dddddddd')).toBe(false);
  });
});

describe('observe', () => {
  const comps = (api: string, front = 'bbbbbbbbbb') => [{ name: 'api', sha: api, rolledOut: true, pending: 0 }, { name: 'frontend', sha: front, rolledOut: true, pending: 0 }];
  test('premier relevé : « au moins » depuis ce relevé ; commit inchangé : même objet, rien à réécrire', () => {
    const s0 = observe(null, reading())!;
    expect(s0).toEqual({ api: { sha: 'aaaaaaaaaa', at: MS, sure: false }, frontend: { sha: 'bbbbbbbbbb', at: MS, sure: false } });
    expect(observe(s0, reading({ at: T0 + 300 }))).toBe(s0);
  });
  test('commit qui change : daté du relevé qui le montre, sûr ; les autres composants gardent leur date', () => {
    const s0 = observe(null, reading())!;
    const s1 = observe(s0, reading({ at: T0 + 300, components: comps('cccccccccc') }))!;
    expect(s1.api).toEqual({ sha: 'cccccccccc', at: MS + 5 * MIN, sure: true });
    expect(s1.frontend).toBe(s0.frontend);
  });
  test('relevé en erreur : rien ne bouge ; composant sorti du relevé : oublié ; composant nouveau : « au moins »', () => {
    const s0 = observe(null, reading())!;
    expect(observe(s0, reading({ at: T0 + 300, error: 'cluster injoignable', components: comps('cccccccccc') }))).toBe(s0);
    const s1 = observe(s0, reading({ at: T0 + 300, components: [{ name: 'api', sha: 'aaaaaaaaaa', rolledOut: true, pending: 0 }, { name: 'worker', sha: 'dddddddddd', rolledOut: true, pending: 0 }] }))!;
    expect(Object.keys(s1)).toEqual(['api', 'worker']);
    expect(s1.worker).toEqual({ sha: 'dddddddddd', at: MS + 5 * MIN, sure: false });
  });
});

describe('Deployments', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sd-deploiements-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  let n = 0;
  const fake = (prUrl = ''): { dep: Deployments; write: (o: unknown) => void; state: string } => {
    const id = ++n; const f = join(dir, `releve-${id}.json`);
    const d = { cfg: { modules: { deployments: { file: f } }, ui: { prUrl }, suffix: '' }, sf: (name: string) => join(dir, `${id}-${name}`) } as unknown as Dashboard;
    return { dep: new Deployments(d), write: (o) => writeFileSync(f, JSON.stringify(o)), state: join(dir, `${id}-sessions-dashboard-deployments.json`) };
  };
  test('module éteint sans fichier déclaré', () => {
    const dep = new Deployments({ cfg: { modules: { deployments: null }, ui: { prUrl: '' }, suffix: '' }, sf: (x: string) => join(dir, x) } as unknown as Dashboard);
    expect(dep.enabled).toBe(false); expect(dep.refresh()).toBeNull(); expect(dep.alerts([])).toEqual([]);
  });
  test('relevé absent ou illisible : present false, sans erreur', () => {
    const { dep, write } = fake();
    expect(dep.enabled).toBe(true);
    expect(dep.view(MS)).toEqual({ present: false, now: MS });
    write('pas un relevé');
    expect(dep.view(MS)).toEqual({ present: false, now: MS });
  });
  test('vue : composants, attente, bascule, historique ; l’état survit à un redémarrage', () => {
    const { dep, write, state } = fake();
    write(file({ pending: [commit('c0ffee0001', 101), commit('c0ffee0002', 102)] }));
    const v0 = dep.view(MS) as any;
    expect([v0.present, v0.listed, v0.label, v0.at]).toEqual([true, true, 'Produit', MS]);
    expect(v0.pending.map((c: any) => c.sha)).toEqual(['c0ffee0001', 'c0ffee0002']);
    expect([v0.rolling, v0.recent]).toEqual([[], []]);
    write(file({ at: T0 + 300, pending: [commit('c0ffee0002', 102)] }));
    const v1 = dep.view(MS + 5 * MIN) as any;
    expect(v1.recent.map((c: any) => [c.sha, c.pr, c.deployedAt])).toEqual([['c0ffee0001', 101, MS + 5 * MIN]]);
    expect(JSON.parse(readFileSync(state, 'utf8')).recent.length).toBe(1);
    // Un autre serveur sur le même état (redémarrage) : l'historique est relu, et ce qui part pendant l'arrêt est vu.
    const d2 = { cfg: { modules: { deployments: { file: dep.file } }, ui: { prUrl: '' }, suffix: '' }, sf: () => state } as unknown as Dashboard;
    const dep2 = new Deployments(d2);
    write(file({ at: T0 + 600, pending: [] }));
    const v2 = dep2.view(MS + 10 * MIN) as any;
    expect(v2.recent.map((c: any) => c.sha)).toEqual(['c0ffee0002', 'c0ffee0001']);
    expect(v2.recent[0].at).toBe(MS - 10 * MIN);
  });
  test('depuis quand : observé par le serveur, gardé au redémarrage ; la date du collecteur l’emporte', () => {
    const { dep, write, state } = fake();
    write(file());
    const since = (v: any) => v.components.map((c: any) => [c.name, c.since, c.sinceSure]);
    expect(since(dep.view(MS))).toEqual([['api', MS, false], ['frontend', MS, false]]);
    write(file({ at: T0 + 300, components: [{ name: 'api', sha: 'cccccccccc', rolledOut: true, pending: 0 }, { name: 'frontend', sha: 'bbbbbbbbbb', rolledOut: true, pending: 0 }] }));
    expect(since(dep.view(MS + 5 * MIN))).toEqual([['api', MS + 5 * MIN, true], ['frontend', MS, false]]);
    const dep2 = new Deployments({ cfg: { modules: { deployments: { file: dep.file } }, ui: { prUrl: '' }, suffix: '' }, sf: () => state } as unknown as Dashboard);
    write(file({ at: T0 + 600, components: [{ name: 'api', sha: 'cccccccccc', rolledOut: true, pending: 0 }, { name: 'frontend', sha: 'bbbbbbbbbb', rolledOut: true, pending: 0, deployedAt: T0 - 7200 }] }));
    expect(since(dep2.view(MS + 10 * MIN))).toEqual([['api', MS + 5 * MIN, true], ['frontend', MS - 120 * MIN, true]]);
  });
  test('relevé en erreur : dernière liste connue, rien de déclaré déployé', () => {
    const { dep, write } = fake();
    write(file());
    dep.view(MS);
    write(file({ at: T0 + 300, pending: [], error: 'cluster injoignable' }));
    const v = dep.view(MS + 5 * MIN) as any;
    expect(v.error).toBe('cluster injoignable');
    expect(v.pending.map((c: any) => c.sha)).toEqual(['c0ffee0001']);
    expect(v.recent).toEqual([]);
  });
  test('relevé sans liste : listed false, ni attente ni historique', () => {
    const { dep, write } = fake();
    const { pending: _p, ...sans } = file();
    write(sans);
    const v = dep.view(MS) as any;
    expect([v.present, v.listed, v.pending, v.rolling, v.recent]).toEqual([true, false, [], [], []]);
    expect(v.components.length).toBe(2);
  });
  test('alerte : une fois, pour la session ouverte dont la PR vient d’arriver en production', () => {
    const { dep, write } = fake();
    const sessions = [
      { sessionId: 's1', pid: 11, prUrl: 'https://github.com/exemple/produit/pull/101', title: 'Sujet 101' },
      { sessionId: 's2', pid: 12, prUrl: 'https://github.com/exemple/autre/pull/101', title: 'Autre dépôt, même numéro' },
      { sessionId: 's3', pid: 13, prUrl: null, title: 'Sans PR' },
    ];
    write(file());
    expect(dep.alerts(sessions, MS)).toEqual([]);                       // premier relevé : rien n'arrive
    write(file({ at: T0 + 300, pending: [] }));
    const a = dep.alerts(sessions, MS + 5 * MIN);
    expect(a).toEqual([{ session: { sessionId: 's1', pid: 11 }, title: '🚀 PR #101 en production (Produit)', text: 'Sujet 101 — fix: sujet 101 (#101)' }]);
    expect(dep.alerts(sessions, MS + 6 * MIN)).toEqual([]);
  });
  test('alerte : aucune session ouverte sur la PR — la dernière session fermée qui la portait, sans process', () => {
    const { dep, write } = fake();
    const url = 'https://github.com/exemple/produit/pull/101';
    const asked: [string, string[]][] = [];
    const closed = (u: string, open: ReadonlySet<string>) => { asked.push([u, [...open]]); return u === url ? { sessionId: 'c1', title: 'Sujet 101' } : null; };
    const open = [{ sessionId: 's3', pid: 13, prUrl: null, title: 'Sans PR' }];
    write(file());
    expect(dep.alerts(open, MS, closed)).toEqual([]);
    write(file({ at: T0 + 300, pending: [] }));
    expect(dep.alerts(open, MS + 5 * MIN, closed)).toEqual([{ session: { sessionId: 'c1', pid: 0 }, title: '🚀 PR #101 en production (Produit)', text: 'Sujet 101 (session fermée) — fix: sujet 101 (#101)' }]);
    expect(asked.filter(([u]) => u === url)).toEqual([[url, ['s3']]]);
    expect(dep.alerts(open, MS + 6 * MIN, closed)).toEqual([]);
  });
  test('alerte : une session ouverte porte la PR — les fermées ne sont pas consultées pour elle', () => {
    const { dep, write } = fake();
    const url = 'https://github.com/exemple/produit/pull/101';
    const asked: string[] = [];
    write(file());
    dep.alerts([], MS);
    write(file({ at: T0 + 300, pending: [] }));
    const a = dep.alerts([{ sessionId: 's1', pid: 11, prUrl: url, title: 'Sujet 101' }], MS + 5 * MIN, (u) => { asked.push(u); return { sessionId: 'c1', title: 'Fermée' }; });
    expect(a.filter((x) => x.title.includes('#101')).map((x) => x.session)).toEqual([{ sessionId: 's1', pid: 11 }]);
    expect(asked).not.toContain(url);
  });
  test('alerte : une arrivée vue par la page (view) attend la boucle de surveillance', () => {
    const { dep, write } = fake();
    write(file());
    dep.view(MS);
    write(file({ at: T0 + 300, pending: [] }));
    dep.view(MS + 5 * MIN);
    expect(dep.alerts([{ sessionId: 's1', pid: 11, prUrl: 'https://github.com/exemple/produit/pull/101', title: 'Sujet 101' }], MS + 6 * MIN).length).toBe(1);
  });
  test('sans dépôt dans le relevé : le préfixe ui.prUrl du poste', () => {
    expect(prUrlOf('', 'https://github.com/exemple/produit/pull/', 7)).toBe('https://github.com/exemple/produit/pull/7');
    expect(prUrlOf('https://github.com/a/b', 'https://github.com/exemple/produit/pull/', 7)).toBe('https://github.com/a/b/pull/7');
    expect(prUrlOf('', '', 7)).toBeNull(); expect(prUrlOf('https://github.com/a/b', '', null)).toBeNull();
    const { dep, write } = fake('https://github.com/exemple/produit/pull/');
    const { repo: _r, ...sans } = file();
    write(sans); dep.alerts([], MS);
    write({ ...sans, at: T0 + 300, pending: [] });
    expect(dep.alerts([{ sessionId: 's1', pid: 11, prUrl: 'https://github.com/exemple/produit/pull/101', name: 'session' }], MS + 5 * MIN).map((x) => x.text)).toEqual(['session — fix: sujet 101 (#101)']);
  });
});
