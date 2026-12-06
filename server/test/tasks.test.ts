// Liste de tâches d'une session (tasks.ts) : les appels TaskCreate / TaskUpdate / TodoWrite du transcript, repliés en
// une liste, et ce que l'état porte pour la session. Les lignes ont la forme qu'écrit Claude Code.
import { afterAll, describe, expect, test } from 'vitest';
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyTaskLine, newTasks, TasksScan, tasksView } from '../src/tasks.ts';
import { McpScan } from '../src/mcp.ts';

let clock = Date.parse('2026-11-18T08:00:00.000Z'), seq = 0;
const stamp = (): string => new Date(clock += 60_000).toISOString();
const call = (name: string, input: Record<string, unknown>, more: Record<string, unknown> = {}): [string, string] => {
  const id = `toolu_${++seq}`;
  return [id, JSON.stringify({ parentUuid: 'p', isSidechain: false, type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] }, timestamp: stamp(), ...more })];
};
const result = (id: string, toolUseResult: unknown, content = 'ok', more: Record<string, unknown> = {}): string =>
  JSON.stringify({ parentUuid: 'p', isSidechain: false, type: 'user', message: { role: 'user', content: [{ tool_use_id: id, type: 'tool_result', content, ...more }] }, toolUseResult, timestamp: stamp() });
let next = 0;
/** Une tâche créée : l'appel, puis son résultat qui lui donne son identifiant. */
const create = (subject: string): string[] => { const [id, line] = call('TaskCreate', { subject, description: subject }); const n = String(++next); return [line, result(id, { task: { id: n, subject, description: subject } }, `Task #${n} created successfully: ${subject}`)]; };
const update = (input: Record<string, unknown>, ok = true): string[] => { const [id, line] = call('TaskUpdate', input); return [line, result(id, { success: ok, taskId: input.taskId })]; };
const fold = (lines: string[]) => { const f = newTasks(); for (const l of lines) applyTaskLine(f, l); return f; };
const shown = (lines: string[]): string[] => (tasksView(fold(lines))?.items ?? []).map((t) => `${t.state || 'todo'}:${t.text}`);
const fresh = (): void => { next = 0; };

describe('état replié et vue', () => {
  test('rien tant qu’aucune tâche n’existe', () => {
    expect(tasksView(null)).toBeNull();
    expect(tasksView(fold([]))).toBeNull();
    expect(tasksView(fold([call('Read', { file_path: 'a' })[1]]))).toBeNull();
  });
  test('créées, en cours, terminée : dans l’ordre de création, datées du dernier changement d’état', () => {
    fresh();
    const lines = [...create('Lot 1 — classement'), ...create('Lot 2 — reprise'), ...update({ taskId: '1', status: 'completed' }), ...update({ taskId: '2', status: 'in_progress' })];
    const v = tasksView(fold(lines))!;
    expect(v.items.map((t) => [t.id, t.text, t.state])).toEqual([['1', 'Lot 1 — classement', 'done'], ['2', 'Lot 2 — reprise', 'cur']]);
    expect(v.items[0]!.at).toBe(Date.parse(JSON.parse(lines[5]!).timestamp));
  });
  test('un plan qui change : lot scindé (renommé, puis un nouveau), lot abandonné (supprimé)', () => {
    fresh();
    expect(shown([
      ...create('Lot 1'), ...create('Lot 2'), ...create('Lot 3'), ...create('Lot 5'),
      ...update({ taskId: '1', status: 'completed' }),
      ...update({ taskId: '2', subject: 'Lot 2a — mesure', status: 'in_progress' }), ...create('Lot 2b — reprise'),
      ...update({ taskId: '4', status: 'deleted' }),
    ])).toEqual(['done:Lot 1', 'cur:Lot 2a — mesure', 'todo:Lot 3', 'todo:Lot 2b — reprise']);
  });
  test('tout terminé : la liste reste', () => {
    fresh();
    expect(shown([...create('Lot 1'), ...update({ taskId: '1', status: 'completed' })])).toEqual(['done:Lot 1']);
  });
  test('un appel ne compte qu’à son résultat ; un refus ou une erreur ne change rien', () => {
    fresh();
    const [, pending] = call('TaskCreate', { subject: 'jamais confirmée' });
    expect(tasksView(fold([pending]))).toBeNull();
    const [id, line] = call('TaskCreate', { subject: 'en erreur' });
    expect(tasksView(fold([line, result(id, 'Error', 'Error', { is_error: true })]))).toBeNull();
    expect(shown([...create('Lot 1'), ...update({ taskId: '1', status: 'completed' }, false), ...update({ taskId: '9', status: 'completed' })])).toEqual(['todo:Lot 1']);
  });
  test('identifiant lu dans le texte du résultat quand le détail manque ; « id » et « task_id » acceptés', () => {
    const [a, la] = call('TaskCreate', { subject: 'Lot 1' }), [b, lb] = call('TaskUpdate', { task_id: '7', status: 'in_progress' }), [c, lc] = call('TaskUpdate', { id: 7, status: 'completed' });
    expect(shown([la, result(a, undefined, 'Task #7 created successfully: Lot 1'), lb, result(b, { success: true })])).toEqual(['cur:Lot 1']);
    expect(shown([la, result(a, undefined, 'Task #7 created successfully: Lot 1'), lc, result(c, { success: true })])).toEqual(['done:Lot 1']);
  });
  test('TodoWrite donne la liste entière à chaque appel', () => {
    const todo = (content: string, status: string) => ({ content, status, activeForm: content });
    expect(shown([call('TodoWrite', { todos: [todo('Lot 1', 'in_progress'), todo('Lot 2', 'pending')] })[1], call('TodoWrite', { todos: [todo('Lot 1', 'completed'), todo('Lot 2a', 'in_progress'), todo('Lot 2b', 'pending')] })[1]]))
      .toEqual(['done:Lot 1', 'cur:Lot 2a', 'todo:Lot 2b']);
  });
  test('les appels d’un sous-agent ne comptent pas, une ligne cassée non plus', () => {
    const [id, line] = call('TaskCreate', { subject: 'Lot 1' }, { isSidechain: true });
    expect(tasksView(fold([line, result(id, { task: { id: '1', subject: 'Lot 1' } }), 'ligne cassée {']))).toBeNull();
  });
  test('l’intitulé « en cours » (activeForm) est gardé quand il dit autre chose que l’intitulé', () => {
    fresh();
    const [c1, l1] = call('TaskCreate', { subject: 'Lot 1', activeForm: 'Lit le code' });
    const [c2, l2] = call('TaskCreate', { subject: 'Lot 2', activeForm: 'Lot 2' });
    const lines = [l1, result(c1, { task: { id: '1', subject: 'Lot 1' } }), l2, result(c2, { task: { id: '2', subject: 'Lot 2' } })];
    expect(tasksView(fold(lines))!.items.map((t) => t.form)).toEqual(['Lit le code', undefined]);
    const later = [...lines, ...update({ taskId: '2', activeForm: 'Écrit les tests' }), ...update({ taskId: '1', subject: 'Lit le code' })];
    expect(tasksView(fold(later))!.items.map((t) => t.form)).toEqual([undefined, 'Écrit les tests']);
    const [c3, l3] = call('TodoWrite', { todos: [{ content: 'Lot A', status: 'in_progress', activeForm: 'Avance le lot A' }] });
    expect(tasksView(fold([l3, result(c3, {})]))!.items[0]!.form).toBe('Avance le lot A');
  });
  test('le détail d’un lot : sa description, gardée avec ses lignes quand elle dit autre chose que l’intitulé', () => {
    const [c1, l1] = call('TaskCreate', { subject: 'Lot 1', description: 'Périmètre :\r\n- la page\n- le serveur   \n\n\n\nFin : tests verts.' });
    const [c2, l2] = call('TaskCreate', { subject: 'Lot 2', description: ' Lot  2 ' });
    const lines = [l1, result(c1, { task: { id: '1', subject: 'Lot 1' } }), l2, result(c2, { task: { id: '2', subject: 'Lot 2' } })];
    expect(tasksView(fold(lines))!.items.map((t) => t.desc)).toEqual(['Périmètre :\n- la page\n- le serveur\n\nFin : tests verts.', undefined]);
    const later = [...lines, ...update({ taskId: '2', description: 'Livré.' }), ...update({ taskId: '1', status: 'completed' }), ...update({ taskId: '1', description: '' })];
    expect(tasksView(fold(later))!.items.map((t) => t.desc)).toEqual([undefined, 'Livré.']);
    expect(tasksView(fold([...lines, ...update({ taskId: '2', description: 'x'.repeat(5000) })]))!.items[1]!.desc).toHaveLength(1501);
  });
  test('ses liens : quatre clés des métadonnées, fusionnées à chaque mise à jour, retirées par null', () => {
    const [c1, l1] = call('TaskCreate', { subject: 'Lot 1', metadata: { ticket: 'HD-111111', doc: 'docs/Plan.md', secret: 'x', pr: { n: 1 } } });
    const lines = [l1, result(c1, { task: { id: '1', subject: 'Lot 1' } })];
    expect(tasksView(fold(lines))!.items[0]!.links).toEqual({ ticket: 'HD-111111', doc: 'docs/Plan.md' });
    const later = [...lines, ...update({ taskId: '1', metadata: { pr: 'https://example.com/o/r/pull/12', commit: 'abc1234', doc: null, autre: 1 } })];
    expect(tasksView(fold(later))!.items[0]!.links).toEqual({ ticket: 'HD-111111', pr: 'https://example.com/o/r/pull/12', commit: 'abc1234' });
    expect(tasksView(fold([...later, ...update({ taskId: '1', metadata: { pr: 12 } }, false)]))!.items[0]!.links!.pr).toBe('https://example.com/o/r/pull/12');
    expect(tasksView(fold([...later, ...update({ taskId: '1', metadata: { ticket: null, pr: null, commit: '' } })]))!.items[0]!.links).toBeUndefined();
  });
  test('ce qu’il attend : addBlockedBy et addBlocks, sans doublon ni lui-même, une tâche supprimée n’est plus attendue', () => {
    fresh();
    const lines = [...create('Lot 1'), ...create('Lot 2'), ...create('Lot 3'),
      ...update({ taskId: '2', addBlockedBy: ['1', '1', '2', '9'] }), ...update({ taskId: '1', addBlocks: ['3', '2'] }), ...update({ taskId: '3', addBlockedBy: [2] })];
    expect(tasksView(fold(lines))!.items.map((t) => t.after)).toEqual([undefined, ['1'], ['1', '2']]);
    expect(tasksView(fold([...lines, ...update({ taskId: '1', status: 'deleted' })]))!.items.map((t) => t.after)).toEqual([undefined, ['2']]);
  });
});

describe('TasksScan : dans la lecture partagée des transcripts', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sd-tasks-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  test('lu au fil de l’eau, entre de grosses lignes et des résultats d’autres outils', () => {
    fresh();
    const tasks = new TasksScan(), scan = new McpScan(undefined, [tasks]), p = join(dir, 'a.jsonl');
    const big = result('toolu_autre', { stdout: 'x' }, 'x'.repeat(600_000)), [rid, read] = call('Read', { file_path: 'a' });
    writeFileSync(p, [big, ...create('Lot 1'), read, result(rid, { file: 'a' }), ...create('Lot 2'), big].join('\n') + '\n');
    expect(tasks.peek(p)).toBeNull();
    scan.fold(p);
    expect(tasksView(tasks.peek(p))!.items.map((t) => t.text)).toEqual(['Lot 1', 'Lot 2']);
    appendFileSync(p, update({ taskId: '1', status: 'completed' }).join('\n') + '\n');
    scan.fold(p);
    expect(tasksView(tasks.peek(p))!.items.map((t) => t.state)).toEqual(['done', '']);
  });
});
