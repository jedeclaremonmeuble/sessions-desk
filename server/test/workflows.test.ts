// Module « workflows » : lecture des exécutions GitHub Actions (sortie de `gh` injectée, aucun appel réseau), ce
// qu'un dépôt en montre (repoView), la sonde (une passe à la fois, un dépôt illisible garde son dernier relevé) et la
// liste des dépôts de la configuration.
import { describe, expect, test } from 'vitest';
import { WorkflowsProbe, parseBroken, parseRuns, parseWorkflowRepos, repoView, type GhRunner } from '../src/workflows.ts';

const NOW = Date.UTC(2026, 10, 20, 14, 0); const MIN = 60000, H = 60 * MIN;
const iso = (ms: number): string => new Date(ms).toISOString();
let seq = 100;
const run = (o: Record<string, unknown> = {}): Record<string, unknown> => ({ databaseId: seq++, workflowName: 'tests', status: 'completed', conclusion: 'success', headBranch: 'main', event: 'push',
  createdAt: iso(NOW - 10 * MIN), url: `https://github.com/moi/appli/actions/runs/${seq}`, displayTitle: 'fix: une chose (#12)', ...o });
const runs = (...list: Record<string, unknown>[]) => parseRuns(JSON.stringify(list))!;

describe('dépôts de la configuration', () => {
  test('« propriétaire/dépôt » seulement, sans doublon, 8 au plus', () => {
    expect(parseWorkflowRepos({ repos: ['moi/appli', ' moi/outils ', 'MOI/APPLI', 'pas un dépôt', '-x/y', 'a/b/c', 7] })).toEqual(['moi/appli', 'moi/outils']);
    expect(parseWorkflowRepos({ repos: Array.from({ length: 12 }, (_, i) => `moi/d${i}`) })).toHaveLength(8);
    for (const bad of [null, {}, { repos: 'moi/appli' }, { repos: [] }, { repos: ['x'] }, ['moi/appli']]) expect(parseWorkflowRepos(bad)).toBeNull();
  });
});

describe('sortie de gh run list', () => {
  test('de la plus récente à la plus ancienne ; une entrée illisible est ignorée, une adresse douteuse retirée', () => {
    const r = runs(run({ createdAt: iso(NOW - 30 * MIN), workflowName: 'vieux' }), run({ status: 'in_progress', conclusion: '', url: 'javascript:alert(1)' }), { databaseId: 'x' }, run({ workflowName: '' }), null as never);
    expect(r.map((x) => [x.workflow, x.running, x.url])).toEqual([['tests', true, ''], ['vieux', false, expect.stringMatching(/^https:\/\/github\.com\//)]]);
    expect(parseRuns('pas du json')).toBeNull();
    expect(parseRuns('{}')).toBeNull();
  });
});

describe('sortie de gh run view --json jobs', () => {
  const job = (o: Record<string, unknown> = {}): Record<string, unknown> => ({ name: 'windows', conclusion: 'success', url: 'https://github.com/moi/appli/actions/runs/1/job/9', steps: [{ name: 'Set up job', conclusion: 'success' }], ...o });
  test('le premier job en échec, sa première étape en échec, et combien d\'autres jobs ont échoué', () => {
    const out = JSON.stringify({ jobs: [job(), job({ name: 'linux', conclusion: 'failure', url: 'https://github.com/moi/appli/actions/runs/1/job/10',
      steps: [{ name: 'Checkout', conclusion: 'success' }, { name: 'Tests', conclusion: 'failure' }, { name: 'Bilan', conclusion: 'failure' }] }), job({ name: 'macos', conclusion: 'timed_out' }), job({ name: 'annulé', conclusion: 'cancelled' })] });
    expect(parseBroken(out)).toEqual({ job: 'linux', step: 'Tests', url: 'https://github.com/moi/appli/actions/runs/1/job/10', more: 1 });
  });
  test('job en échec sans étape en échec, adresse douteuse retirée ; aucun job en échec : null ; illisible : undefined', () => {
    expect(parseBroken(JSON.stringify({ jobs: [job({ conclusion: 'failure', url: 'javascript:alert(1)', steps: 'x' })] }))).toEqual({ job: 'windows', step: '', url: '', more: 0 });
    expect(parseBroken(JSON.stringify({ jobs: [job(), null, 7] }))).toBeNull();
    expect(parseBroken(JSON.stringify({ jobs: [] }))).toBeNull();
    for (const bad of ['pas du json', '{}', '[]', '{"jobs":"x"}']) expect(parseBroken(bad)).toBeUndefined();
  });
});

describe('ce qu\'un dépôt montre', () => {
  test('branche principale : par workflow, la dernière exécution concluante — une annulée ne dit rien, une en cours non plus', () => {
    const main = runs(
      run({ workflowName: 'tests', status: 'in_progress', conclusion: '', createdAt: iso(NOW - 1 * MIN), displayTitle: 'en cours' }),
      run({ workflowName: 'tests', conclusion: 'cancelled', createdAt: iso(NOW - 5 * MIN) }),
      run({ workflowName: 'tests', conclusion: 'success', createdAt: iso(NOW - 9 * MIN) }),
      run({ workflowName: 'garde', conclusion: 'failure', createdAt: iso(NOW - 2 * MIN), displayTitle: 'cassé' }),
      run({ workflowName: 'garde', conclusion: 'success', createdAt: iso(NOW - 20 * MIN) }),
      run({ workflowName: 'hebdo', conclusion: 'skipped', createdAt: iso(NOW - 3 * H) }),
      run({ workflowName: 'antique', conclusion: 'failure', createdAt: iso(NOW - 20 * 24 * H) }),            // trop vieux pour dire l'état
      run({ workflowName: 'ailleurs', headBranch: 'feat/x', conclusion: 'failure' }));                         // pas la branche principale
    const v = repoView('moi/appli', 'main', main, [], NOW);
    expect(v.main.map((w) => [w.workflow, w.state, w.running, w.title])).toEqual([['garde', 'failed', false, 'cassé'], ['hebdo', 'unknown', false, 'fix: une chose (#12)'], ['tests', 'ok', true, 'en cours']]);
    expect(v).toMatchObject({ repo: 'moi/appli', at: NOW, error: false, branch: 'main', url: 'https://github.com/moi/appli/actions' });
  });

  test('toutes branches : ce qui tourne ; un échec ne compte que s\'il est le dernier de sa branche, depuis moins de 24 h', () => {
    const all = runs(
      run({ headBranch: 'feat/a', status: 'queued', conclusion: '', createdAt: iso(NOW - 1 * MIN) }),
      run({ headBranch: 'feat/b', conclusion: 'failure', createdAt: iso(NOW - 2 * MIN), displayTitle: 'b cassée' }),
      run({ headBranch: 'feat/c', conclusion: 'success', createdAt: iso(NOW - 3 * MIN) }),
      run({ headBranch: 'feat/c', conclusion: 'failure', createdAt: iso(NOW - 4 * MIN) }),                   // relancée verte depuis
      run({ headBranch: 'feat/d', conclusion: 'timed_out', createdAt: iso(NOW - 30 * H) }),                    // d'avant-hier
      run({ headBranch: 'main', conclusion: 'failure', createdAt: iso(NOW - 5 * MIN) }));                      // branche principale : dite par `main`
    const v = repoView('moi/appli', 'main', [], all, NOW);
    expect(v.running).toBe(1);
    expect(v.active.map((r) => r.branch)).toEqual(['feat/a']);
    expect(v.failed.map((r) => [r.branch, r.title])).toEqual([['feat/b', 'b cassée']]);
    expect(v.main).toEqual([]);
  });
});

describe('sonde', () => {
  const answers = (calls: string[][], over: { branch?: string | null; main?: string | null; all?: string | null } = {}): GhRunner => async (args) => {
    calls.push(args);
    if (args[0] === 'repo') return over.branch === undefined ? 'main\n' : over.branch;
    return args.includes('--branch') ? (over.main === undefined ? JSON.stringify([run()]) : over.main) : (over.all === undefined ? '[]' : over.all);
  };

  test('branche principale lue une fois, deux listes par dépôt et par passe', async () => {
    const calls: string[][] = []; const p = new WorkflowsProbe(['moi/appli'], answers(calls));
    expect(p.view().repos).toEqual([{ repo: 'moi/appli', at: null, error: false, branch: null, url: null, main: [], running: 0, active: [], failed: [] }]);
    await p.pass(NOW); await p.pass(NOW + MIN);
    expect(calls.map((c) => c.slice(0, 2).join(' '))).toEqual(['repo view', 'run list', 'run list', 'run list', 'run list']);
    expect(calls[1]).toEqual(expect.arrayContaining(['--repo', 'moi/appli', '--branch', 'main']));
    expect(p.view().repos[0]).toMatchObject({ at: NOW + MIN, error: false, branch: 'main', main: [{ workflow: 'tests', state: 'ok' }] });
    // le dossier du dépôt sur le poste : dit par qui le sait, absent sinon
    expect(p.view().repos[0]).not.toHaveProperty('dir');
    expect(p.view((r) => (r === 'moi/appli' ? 'C:\\code\\appli' : null)).repos[0]).toMatchObject({ repo: 'moi/appli', dir: 'C:\\code\\appli' });
    expect(p.view(() => null).repos[0]!.dir).toBeNull();
  });

  test('dépôt illisible : le dernier relevé reste, marqué en erreur ; jamais lu : en erreur, sans date', async () => {
    let fail = false; const calls: string[][] = [];
    const ok = answers(calls); const p = new WorkflowsProbe(['moi/appli', 'moi/inconnu'], async (a) => (fail || a.includes('moi/inconnu') ? null : ok(a)));
    await p.pass(NOW); fail = true; await p.pass(NOW + MIN);
    expect(p.view().repos[0]).toMatchObject({ at: NOW, error: true, main: [{ state: 'ok' }] });
    expect(p.view().repos[1]).toMatchObject({ repo: 'moi/inconnu', at: null, error: true, main: [] });
  });

  test('exécution en échec sur la branche principale : ses jobs lus une fois, relus si `gh` a échoué, oubliés une fois verte', async () => {
    const calls: string[][] = []; let main = JSON.stringify([run({ databaseId: 501, conclusion: 'failure' }), run({ databaseId: 502, workflowName: 'garde' })]);
    let jobs: string | null = null;
    const p = new WorkflowsProbe(['moi/appli'], async (a) => { calls.push(a); return a[0] === 'repo' ? 'main' : a[1] === 'view' ? jobs : a.includes('--branch') ? main : '[]'; });
    const views = (): string[][] => calls.filter((c) => c[0] === 'run' && c[1] === 'view');
    await p.pass(NOW);                                                 // gh n'a pas répondu : rien à dire, à relire
    expect(views()).toEqual([['run', 'view', '501', '--repo', 'moi/appli', '--json', 'jobs']]);
    expect(p.view().repos[0]!.main.map((w) => [w.workflow, w.state, w.broken])).toEqual([['garde', 'ok', undefined], ['tests', 'failed', undefined]]);
    jobs = JSON.stringify({ jobs: [{ name: 'windows', conclusion: 'failure', url: 'https://github.com/moi/appli/actions/runs/501/job/9', steps: [{ name: 'Tests', conclusion: 'failure' }] }] });
    await p.pass(NOW + MIN); await p.pass(NOW + 2 * MIN);              // lue, puis gardée
    expect(views()).toHaveLength(2);
    expect(p.view().repos[0]!.main[1]).toMatchObject({ id: 501, state: 'failed', broken: { job: 'windows', step: 'Tests', more: 0 } });
    main = JSON.stringify([run({ databaseId: 503 }), run({ databaseId: 501, conclusion: 'failure', createdAt: iso(NOW - 20 * MIN) })]);
    await p.pass(NOW + 3 * MIN);                                       // verte depuis
    expect(views()).toHaveLength(2);
    expect(p.view().repos[0]!.main[0]).toMatchObject({ id: 503, state: 'ok' });
    expect(p.view().repos[0]!.main[0]!.broken).toBeUndefined();
  });

  test('une passe par minute, jamais deux à la fois', async () => {
    const calls: string[][] = []; let release = (): void => {};
    const slow: GhRunner = (a) => new Promise((okay) => { calls.push(a); release = () => okay(a[0] === 'repo' ? 'main' : '[]'); });
    const p = new WorkflowsProbe(['moi/appli'], slow);
    p.maybeRun(NOW); p.maybeRun(NOW + 2 * MIN);                       // la première n'a pas fini
    expect(calls).toHaveLength(1);
    for (let i = 0; i < 3; i++) { release(); await new Promise((r) => setTimeout(r, 5)); }
    expect(calls).toHaveLength(3);
    p.maybeRun(NOW + 30_000); expect(calls).toHaveLength(3);          // moins d'une minute après le début de la passe
    p.maybeRun(NOW + 61_000); expect(calls).toHaveLength(4);
  });
});
