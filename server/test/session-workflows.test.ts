// Workflows d'une session (session-workflows.ts) : ce que le script déclare, ce que le journal et le fichier de fin
// disent d'une exécution, et leur lecture à côté d'un transcript, avec leurs agents dans les indicateurs.
import { afterAll, describe, expect, test } from 'vitest';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FlowReader, MAX_FLOWS, flowRun, readFinal, readJournal, scriptMeta } from '../src/session-workflows.ts';
import { IndicatorReader } from '../src/indicators.ts';
import { flowAgentFile, subagentFile } from '../src/transcript.ts';

const root = mkdtempSync(join(tmpdir(), 'sd-flows-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const SCRIPT = `export const meta = {
  name: 'audit-des-factures',
  description: 'Relire l\\'export des factures : lecture, puis critique',
  phases: [
    { title: 'Lecture', detail: 'trois lecteurs en parallèle' },
    { title: "Critique" },
    { title: \`Plan\`, detail: 'synthèse' },
  ],
}

const COMMON = { title: 'pas une phase', name: 'autre' }
`;
const started = (id: string, label: string, phase?: string): string => JSON.stringify({ type: 'started', key: 'v2:' + id, agentId: id, label, ...(phase ? { phase } : {}) }) + '\n';
const result = (id: string): string => JSON.stringify({ type: 'result', key: 'v2:' + id, agentId: id, result: { status: 'fait', agentId: 'zz' }, toolsUsed: ['Read'] }) + '\n';
const FINAL = { runId: 'wf_abc-123', status: 'completed', workflowName: 'audit-des-factures', summary: 'Relire l\'export', startTime: 1_795_000_000_000, durationMs: 90_000,
  agentCount: 3, totalTokens: 120_000, totalToolCalls: 14, phases: [{ title: 'Lecture' }, { title: 'Critique' }], script: 'x'.repeat(50), result: { plan: '…' } };

describe('script : ce que `meta` déclare, sans l\'exécuter', () => {
  test('nom, description, phases dans l\'ordre ; rien au-delà de `meta`', () => {
    expect(scriptMeta(SCRIPT)).toEqual({ name: 'audit-des-factures', summary: 'Relire l\'export des factures : lecture, puis critique', phases: ['Lecture', 'Critique', 'Plan'] });
  });
  test('sans `meta`, ou sans rien de lisible : tout est vide', () => {
    expect(scriptMeta('const x = 1')).toEqual({ name: null, summary: null, phases: [] });
    expect(scriptMeta('export const meta = { name: NAME, phases: PHASES }\n')).toEqual({ name: null, summary: null, phases: [] });
  });
});

describe('journal d\'une exécution', () => {
  test('agents lancés, finis, phases dans l\'ordre de leur premier agent ; une ligne illisible est ignorée', () => {
    const j = readJournal('{"type":"launched","inputSha256":"x"}\n' + started('a1', 'lire:usages', 'Lecture') + started('b2', 'critique', 'Critique') + started('c3', 'sans phase')
      + '{"type":"started","agentId":"../x","label":"dehors"}\n{"type":"result", coupée\n' + result('a1') + '{"type":"result","agentId":"b2"}\n');
    expect([...j.agents]).toEqual([['a1', { label: 'lire:usages', phase: 'Lecture' }], ['b2', { label: 'critique', phase: 'Critique' }], ['c3', { label: 'sans phase', phase: null }]]);
    expect([...j.done]).toEqual(['a1', 'b2']);
    expect(j.phases).toEqual(['Lecture', 'Critique']);
  });
});

describe('ce qu\'une exécution montre', () => {
  const j = readJournal(started('a1', 'x', 'Lecture') + started('b2', 'y', 'Hors plan') + result('a1'));
  test('en cours : le script et le journal', () => {
    expect(flowRun('wf_1', j, null, scriptMeta(SCRIPT), 2000, 1000)).toEqual({ id: 'wf_1', name: 'audit-des-factures', summary: 'Relire l\'export des factures : lecture, puis critique',
      ended: false, status: null, startedAt: 1000, lastAt: 2000, durationMs: null, phases: ['Lecture', 'Critique', 'Plan', 'Hors plan'], agents: 2, done: 1, tokens: null, tools: null, script: null });
  });
  test('finie : le fichier de fin l\'emporte, tous ses agents sont finis', () => {
    const f = readFinal(JSON.stringify(FINAL))!;
    expect(flowRun('wf_1', j, f, null, 2000, null)).toMatchObject({ ended: true, status: 'completed', startedAt: 1_795_000_000_000, lastAt: 1_795_000_090_000, durationMs: 90_000,
      phases: ['Lecture', 'Critique', 'Hors plan'], agents: 3, done: 3, tokens: 120_000, tools: 14, script: null });
    expect(flowRun('wf_1', j, { ...f, status: 'failed' }, null, 2000, null)).toMatchObject({ ended: true, status: 'failed', agents: 3, done: 1 });
  });
  test('fichier de fin illisible : rien', () => {
    expect(readFinal('[1]')).toBeNull();
    expect(readFinal('{"status":')).toBeNull();
    expect(readFinal('{}')).toMatchObject({ status: null, agents: 0, phases: [] });
  });
});

describe('lecture à côté d\'un transcript', () => {
  const SID = '11111111-2222-4333-8444-555555555555', file = join(root, SID + '.jsonl'), dir = join(root, SID);
  const live = join(dir, 'subagents', 'workflows'), ends = join(dir, 'workflows');
  const line = (at: string): string => `{"parentUuid":null,"isSidechain":true,"timestamp":"${at}","type":"user","message":{"role":"user","content":"x"}}\n`;
  const agent = (run: string, id: string, label: string, at: string): void => {
    writeFileSync(join(live, run, `agent-${id}.jsonl`), line(at));
    writeFileSync(join(live, run, `agent-${id}.meta.json`), JSON.stringify({ agentType: 'workflow-subagent', description: label, requestShape: 'foreground', spawnDepth: 1 }));
  };

  test('session sans workflow : rien, et les indicateurs ne changent pas', async () => {
    writeFileSync(file, '');
    expect(await new FlowReader().read(dir)).toEqual({ flows: [], hidden: 0 });
    expect(await new IndicatorReader().read(SID, file)).not.toHaveProperty('flows');
  });
  test('une exécution en cours, puis finie : ses agents sont dans les indicateurs, marqués de leur phase', async () => {
    mkdirSync(join(live, 'wf_abc-123'), { recursive: true }); mkdirSync(join(ends, 'scripts'), { recursive: true });
    mkdirSync(join(dir, 'subagents'), { recursive: true });
    writeFileSync(join(dir, 'subagents', 'agent-s0.jsonl'), line('2026-11-20T08:00:00.000Z'));
    writeFileSync(join(dir, 'subagents', 'agent-s0.meta.json'), JSON.stringify({ agentType: 'Explore', finished: true }));
    writeFileSync(join(ends, 'scripts', 'audit-des-factures-wf_abc-123.js'), SCRIPT);
    writeFileSync(join(live, 'wf_abc-123', 'journal.jsonl'), started('a1', 'lire:usages', 'Lecture') + started('b2', 'lire:prod', 'Lecture') + result('a1'));
    agent('wf_abc-123', 'a1', 'lire:usages', '2026-11-20T09:00:00.000Z'); agent('wf_abc-123', 'b2', 'lire:prod', '2026-11-20T09:01:00.000Z');
    const r = new IndicatorReader(), one = await r.read(SID, file);
    expect(one.flows).toHaveLength(1);
    expect(one.flows![0]).toMatchObject({ id: 'wf_abc-123', name: 'audit-des-factures', ended: false, phases: ['Lecture', 'Critique', 'Plan'], agents: 2, done: 1, startedAt: Date.parse('2026-11-20T09:00:00.000Z') });
    expect(one.flows![0]!.lastAt).toBeGreaterThanOrEqual(Date.parse('2026-11-20T09:01:00.000Z'));
    expect(one.flows![0]!.script).toBe(join(ends, 'scripts', 'audit-des-factures-wf_abc-123.js'));   // de quoi le reprendre ou le relancer
    expect(one.agents.map((a) => [a.id, a.description, a.finished, a.flow ?? null])).toEqual([['s0', null, true, null],
      ['a1', 'lire:usages', true, { run: 'wf_abc-123', phase: 'Lecture', ended: false }], ['b2', 'lire:prod', false, { run: 'wf_abc-123', phase: 'Lecture', ended: false }]]);
    // Le journal avance sans que le fichier de l'agent change : sa fin est vue quand même.
    appendFileSync(join(live, 'wf_abc-123', 'journal.jsonl'), result('b2'));
    expect((await r.read(SID, file)).agents[2]).toMatchObject({ id: 'b2', finished: true });
    // La fin de l'exécution : son statut et ses totaux.
    writeFileSync(join(ends, 'wf_abc-123.json'), JSON.stringify(FINAL));
    const end = await r.read(SID, file);
    expect(end.flows![0]).toMatchObject({ ended: true, status: 'completed', durationMs: 90_000, agents: 3, done: 3, tokens: 120_000, tools: 14 });
    expect(end.agents[1]!.flow).toEqual({ run: 'wf_abc-123', phase: 'Lecture', ended: true });
  });
  test('le transcript d\'un agent de workflow se trouve dans le dossier de son exécution', () => {
    expect(flowAgentFile(file, 'a1')).toBe(join(live, 'wf_abc-123', 'agent-a1.jsonl'));
    expect(flowAgentFile(file, 's0')).toBeNull();                 // lancé par la session : subagentFile
    expect(flowAgentFile(file, '../a1')).toBeNull();
    expect(subagentFile(file, 'a1')).toBe(join(dir, 'subagents', 'agent-a1.jsonl'));
  });
  test('un fichier de fin seul (dossier d\'agents purgé), un nom de dossier étranger, et le plafond', async () => {
    const d2 = join(root, 'many'), e2 = join(d2, 'workflows');
    mkdirSync(join(d2, 'subagents', 'workflows', 'pas-un-workflow'), { recursive: true }); mkdirSync(e2, { recursive: true });
    for (let i = 0; i < MAX_FLOWS + 2; i++) writeFileSync(join(e2, `wf_run-${String(i).padStart(3, '0')}.json`), JSON.stringify({ ...FINAL, startTime: 1_795_000_000_000 + i }));
    writeFileSync(join(e2, 'notes.json'), '{}');
    const { flows, hidden } = await new FlowReader().read(d2);
    expect(hidden).toBe(2);
    expect(flows).toHaveLength(MAX_FLOWS);
    expect(flows[0]!.run.id).toBe('wf_run-002');
    expect(flows[0]).toMatchObject({ journal: null, agentsDir: null });
  });
});
