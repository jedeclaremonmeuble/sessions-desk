// Module « workflows », commande du poste à la place de `gh` : le réglage, la lecture de ce qu'elle imprime (contrat en
// tête de workflows.ts), la sonde (une commande par passe, jamais `gh`), et une vraie commande lancée sans shell.
import { describe, expect, test } from 'vitest';
import { WorkflowsProbe, parseWorkflowCommand, parseWorkflows, readWorkflows, type GhRunner } from '../src/workflows.ts';
import { parseModules } from '../src/modules.ts';

const NOW = Date.UTC(2026, 10, 20, 14, 0), MIN = 60000;
const line = (o: Record<string, unknown> = {}): Record<string, unknown> => ({ id: 501, workflow: 'tests', branch: 'main', title: 'fix: une chose (#12)', at: '2026-11-20T13:50:00Z', url: 'https://ci.example.com/moi/appli/runs/501', ...o });
const repo = (o: Record<string, unknown> = {}): Record<string, unknown> => ({ repo: 'moi/appli', branch: 'main', url: 'https://ci.example.com/moi/appli',
  main: [line({ state: 'ok', running: false })], active: [], failed: [], ...o });
const out = (...repos: unknown[]): string => JSON.stringify({ repos });
const noGh: GhRunner = async () => { throw new Error('gh ne doit pas être lancé'); };

describe('réglage', () => {
  test('une commande, avec ou sans liste de dépôts ; sans commande : les dépôts lus par gh ; rien : éteint', () => {
    expect(parseWorkflows({ repos: ['moi/appli'] })).toEqual({ repos: ['moi/appli'] });
    expect(parseWorkflows({ command: ['node', 'ci.mjs'] })).toEqual({ repos: [], command: ['node', 'ci.mjs'] });
    expect(parseWorkflows({ repos: ['moi/appli'], command: ['node', 'ci.mjs'] })).toEqual({ repos: ['moi/appli'], command: ['node', 'ci.mjs'] });
    for (const bad of [null, {}, { repos: [] }, { command: [] }, { command: 'node ci.mjs' }]) expect(parseWorkflows(bad)).toBeNull();
    expect(parseModules({ modules: { workflows: { command: ['node', 'ci.mjs'] } } }, { home: 'C:\\Users\\moi', localAppData: 'C:\\Users\\moi\\AppData\\Local', temp: 'C:\\Temp' }).workflows).toEqual({ repos: [], command: ['node', 'ci.mjs'] });
  });
  test('commande mal décrite : ignorée (les dépôts restent lus par gh)', () => {
    for (const bad of [[''], [' ', 'x'], ['node', 3], ['node', 'a\nb'], Array.from({ length: 21 }, () => 'x'), ['node', 'x'.repeat(401)]]) {
      expect(parseWorkflowCommand({ command: bad }), JSON.stringify(bad).slice(0, 40)).toBeNull();
      expect(parseWorkflows({ repos: ['moi/appli'], command: bad })).toEqual({ repos: ['moi/appli'] });
    }
  });
});

describe('readWorkflows : ce que la commande imprime', () => {
  test('un dépôt complet : état de la branche principale, ce qui a cassé, en cours, échecs ailleurs', () => {
    const v = readWorkflows(out(repo({
      main: [line({ id: 502, workflow: 'lint', state: 'failed', running: true, broken: { job: 'windows', step: 'Tests', url: 'https://ci.example.com/j/9', more: 2 } }), line({ state: 'ok' })],
      active: [line({ id: 503, branch: 'feat/x', at: NOW - MIN })], running: 4, failed: [line({ id: 504, branch: 'feat/y' })],
    })), NOW)!;
    expect(v).toEqual([{ repo: 'moi/appli', at: NOW, error: false, branch: 'main', url: 'https://ci.example.com/moi/appli', source: 'command',
      main: [
        { id: 502, workflow: 'lint', branch: 'main', title: 'fix: une chose (#12)', at: Date.parse('2026-11-20T13:50:00Z'), url: 'https://ci.example.com/moi/appli/runs/501', state: 'failed', running: true,
          broken: { job: 'windows', step: 'Tests', url: 'https://ci.example.com/j/9', more: 2 } },
        { id: 501, workflow: 'tests', branch: 'main', title: 'fix: une chose (#12)', at: Date.parse('2026-11-20T13:50:00Z'), url: 'https://ci.example.com/moi/appli/runs/501', state: 'ok', running: false },
      ],
      running: 4, active: [{ id: 503, workflow: 'tests', branch: 'feat/x', title: 'fix: une chose (#12)', at: NOW - MIN, url: 'https://ci.example.com/moi/appli/runs/501' }],
      failed: [{ id: 504, workflow: 'tests', branch: 'feat/y', title: 'fix: une chose (#12)', at: Date.parse('2026-11-20T13:50:00Z'), url: 'https://ci.example.com/moi/appli/runs/501' }] }]);
  });
  test('entrées illisibles ignorées, valeurs douteuses ramenées à rien, listes bornées', () => {
    const v = readWorkflows(out(repo({
      url: 'javascript:alert(1)', branch: 7,
      main: [line({ id: 'x' }), line({ at: 'hier' }), line({ workflow: '' }), null, line({ state: 'vert', running: 'oui', url: 'ftp://x', broken: { step: 'sans job' } }),
        ...Array.from({ length: 20 }, (_, i) => line({ id: 600 + i, workflow: 'w' + String(i).padStart(2, '0') }))],
      active: Array.from({ length: 12 }, (_, i) => line({ id: 700 + i })), running: -3, failed: 'x',
    })), NOW)![0]!;
    expect(v.url).toBeNull(); expect(v.branch).toBeNull();
    expect(v.main).toHaveLength(12);
    expect(v.main.find((m) => m.workflow === 'tests')).toMatchObject({ state: 'unknown', running: false, url: '' });
    expect(v.main.find((m) => m.workflow === 'tests')).not.toHaveProperty('broken');
    expect(v.active).toHaveLength(8); expect(v.running).toBe(8); expect(v.failed).toEqual([]);
  });
  test('dépôts : nom simple accepté, nom douteux et doublon ignorés, 8 au plus ; liste de la configuration : eux seuls, dans son ordre', () => {
    const v = readWorkflows(out(repo({ repo: 'outil' }), repo({ repo: 'pas un dépôt' }), repo({ repo: 'MOI/Appli' }), repo({ repo: 'moi/appli' }), 'x', repo({ repo: 'moi/autre' })), NOW)!;
    expect(v.map((r) => r.repo)).toEqual(['outil', 'MOI/Appli', 'moi/autre']);
    expect(readWorkflows(out(...Array.from({ length: 12 }, (_, i) => repo({ repo: 'moi/d' + i }))), NOW)).toHaveLength(8);
    expect(readWorkflows(out(repo({ repo: 'moi/autre' }), repo({ repo: 'MOI/Appli' }), repo({ repo: 'moi/tiers' })), NOW, ['moi/appli', 'moi/absent', 'moi/autre'])!.map((r) => r.repo)).toEqual(['moi/appli', 'moi/autre']);
  });
  test('sortie qui n\'est pas l\'objet attendu ⇒ null', () => {
    for (const bad of ['', 'pas du json', '[]', '{}', '{"repos":"x"}', 'null']) expect(readWorkflows(bad, NOW), bad).toBeNull();
    expect(readWorkflows('{"repos":[]}', NOW)).toEqual([]);
  });
});

describe('WorkflowsProbe avec une commande', () => {
  test('une commande par passe, jamais gh ; sans liste de dépôts : ceux qu\'elle rend', async () => {
    const ran: string[][] = []; let answer: string | null = out(repo(), repo({ repo: 'moi/outils', main: [line({ state: 'failed' })] }));
    const p = new WorkflowsProbe([], noGh, ['node', 'ci.mjs', '--json'], async (c) => { ran.push(c); return answer; });
    expect(p.view().repos).toEqual([]);
    await p.pass(NOW);
    expect(ran).toEqual([['node', 'ci.mjs', '--json']]);
    expect(p.view().repos.map((r) => [r.repo, r.at, r.error, r.source, r.main[0]!.state])).toEqual([['moi/appli', NOW, false, 'command', 'ok'], ['moi/outils', NOW, false, 'command', 'failed']]);
    expect(p.view((r) => (r === 'moi/appli' ? 'C:\\code\\appli' : null)).repos[0]).toMatchObject({ dir: 'C:\\code\\appli' });
    // un dépôt qu'elle ne rend plus garde son relevé, marqué ; la commande en échec les marque tous
    answer = out(repo()); await p.pass(NOW + MIN);
    expect(p.view().repos.map((r) => [r.repo, r.at, r.error])).toEqual([['moi/appli', NOW + MIN, false], ['moi/outils', NOW, true]]);
    answer = null; await p.pass(NOW + 2 * MIN);
    expect(p.view().repos.map((r) => [r.repo, r.at, r.error])).toEqual([['moi/appli', NOW + MIN, true], ['moi/outils', NOW, true]]);
    answer = 'pas du json'; await p.pass(NOW + 3 * MIN);
    expect(p.view().repos.every((r) => r.error)).toBe(true);
    expect(ran).toHaveLength(4);
  });
  test('avec une liste de dépôts : eux seuls, montrés dès avant la première passe ; jamais lu : en erreur, sans date', async () => {
    const p = new WorkflowsProbe(['moi/appli', 'moi/absent'], noGh, ['node', 'ci.mjs'], async () => out(repo({ repo: 'moi/tiers' }), repo()));
    expect(p.view().repos.map((r) => r.repo)).toEqual(['moi/appli', 'moi/absent']);
    await p.pass(NOW);
    expect(p.view().repos.map((r) => [r.repo, r.at, r.error])).toEqual([['moi/appli', NOW, false], ['moi/absent', null, true]]);
  });
  test('commande qui lève : comme un échec', async () => {
    const p = new WorkflowsProbe(['moi/appli'], noGh, ['node', 'ci.mjs'], async () => { throw new Error('introuvable'); });
    await expect(p.pass(NOW)).resolves.toBeUndefined();
    expect(p.view().repos[0]).toMatchObject({ at: null, error: true });
  });
  test('une vraie commande, lancée sans shell ; programme introuvable : en erreur', async () => {
    const script = `process.stdout.write(JSON.stringify({ repos: [{ repo: 'moi/appli', branch: 'main', main: [{ id: 1, workflow: 'tests', at: ${NOW}, state: 'ok' }] }] }))`;
    const p = new WorkflowsProbe([], noGh, [process.execPath, '-e', script]);
    await p.pass(NOW);
    expect(p.view().repos[0]).toMatchObject({ repo: 'moi/appli', error: false, source: 'command', main: [{ id: 1, state: 'ok' }] });
    const gone = new WorkflowsProbe(['moi/appli'], noGh, ['programme-qui-n-existe-pas-sd']);
    await gone.pass(NOW);
    expect(gone.view().repos[0]).toMatchObject({ at: null, error: true });
  });
  test('sans commande : gh, comme avant', async () => {
    const calls: string[][] = [];
    const p = new WorkflowsProbe(['moi/appli'], async (a) => { calls.push(a); return a[0] === 'repo' ? 'main' : '[]'; }, null, async () => { throw new Error('aucune commande ne doit être lancée'); });
    await p.pass(NOW);
    expect(calls.map((c) => c[0])).toEqual(['repo', 'run', 'run']);
    expect(p.view().repos[0]).not.toHaveProperty('source');
  });
});
