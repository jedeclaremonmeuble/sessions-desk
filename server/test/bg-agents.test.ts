// Sous-agents d'arrière-plan encore au travail (src/bg-agents.ts) : une session au repos dont un sous-agent travaille
// n'est ni fermée ni relancée sans clic. Fichiers de test dans un dossier jetable ; sans serveur ni pilote.
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { Actions } from '../src/actions.ts';
import { idleOutsideWorktree } from '../src/auto-close.ts';
import { AGENT_QUIET_MS, agentRunning, AgentScan } from '../src/bg-agents.ts';
import { cannotStart } from '../src/handoff.ts';
import { laterStep } from '../src/relaunch-later.ts';
import type { Scheduled } from '../src/scheduled.ts';
import type { Session } from '../src/state.ts';

const NOW = 1_800_000_000_000, MIN = 60_000, START = NOW - 120 * MIN;
const dir = mkdtempSync(join(tmpdir(), 'sd-bg-agents-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const BG = { agentType: 'general-purpose', description: 'Construire le lot B', requestShape: 'background' };
const AGENT: Scheduled = { id: 'agent-a1', kind: 'agent', at: null, cron: null, recurring: false, durable: false, prompt: 'Construire le lot B', since: NOW - 5 * MIN };
const CRON: Scheduled = { id: 'c1', kind: 'cron', at: NOW + MIN, cron: null, recurring: false, durable: false, prompt: 'relire', since: NOW - MIN };
const sess = (o: Record<string, unknown> = {}): Session => ({
  pid: 101, sessionId: '11111111-1111-1111-1111-111111111111', title: 'Chantier A', status: 'idle', headless: false, gitDir: '', done: false,
  git: { worktree: true, nFiles: 0, ahead: 0, upstream: 'origin/x', merged: true, at: NOW }, prInfo: { state: 'MERGED' },
  statusSince: NOW - 10 * MIN, startedAt: START, reply: null, name: null, cwd: 'C:/x', scheduled: [], ...o,
}) as unknown as Session;

describe('agentRunning', () => {
  test('arrière-plan, pas noté fini, écrit par ce process il y a peu : au travail', () => {
    expect(agentRunning(BG, NOW - MIN, START, NOW)).toBe(true);
    expect(agentRunning(BG, NOW - MIN, 0, NOW)).toBe(true);
  });
  test('fini, premier plan, illisible : rien', () => {
    expect(agentRunning({ ...BG, finished: true }, NOW - MIN, START, NOW)).toBe(false);
    expect(agentRunning({ ...BG, requestShape: 'foreground' }, NOW - MIN, START, NOW)).toBe(false);
    for (const bad of [null, undefined, 3, 'x', []]) expect(agentRunning(bad, NOW - MIN, START, NOW)).toBe(false);
  });
  test('interrompu : écrit par un process précédent, ou muet depuis trop longtemps', () => {
    expect(agentRunning(BG, START - 1, START, NOW)).toBe(false);
    expect(agentRunning(BG, NOW - AGENT_QUIET_MS, START, NOW)).toBe(false);
    expect(agentRunning(BG, NOW - AGENT_QUIET_MS + 1, START, NOW)).toBe(true);
    expect(agentRunning(BG, 0, 0, NOW)).toBe(false);
  });
});

describe('AgentScan', () => {
  let n = 0;
  const make = (): { transcript: string; put: (id: string, meta: unknown, at: number) => void } => {
    const base = join(dir, `s${n++}`), sub = join(base, 'subagents');
    mkdirSync(sub, { recursive: true });
    return { transcript: `${base}.jsonl`, put: (id, meta, at) => {
      writeFileSync(join(sub, `agent-${id}.meta.json`), typeof meta === 'string' ? meta : JSON.stringify(meta));
      writeFileSync(join(sub, `agent-${id}.jsonl`), '{}\n');
      utimesSync(join(sub, `agent-${id}.jsonl`), at / 1000, at / 1000);
    } };
  };

  test('ne rend que les sous-agents d’arrière-plan au travail, avec leur description', () => {
    const { transcript, put } = make();
    put('a1', BG, NOW - MIN);
    put('a2', { ...BG, finished: true }, NOW - MIN);
    put('a3', { ...BG, requestShape: 'foreground' }, NOW - MIN);
    put('a4', BG, START - MIN);
    put('a5', '{"requestShape":"backg', NOW - MIN);
    const out = new AgentScan().running(transcript, START, NOW, 'idle|1');
    expect(out.map((j) => [j.id, j.kind, j.durable, j.at, j.prompt])).toEqual([['agent-a1', 'agent', false, null, 'Construire le lot B']]);
    expect(Actions.pendingJobs(sess({ scheduled: out }))).toHaveLength(1);
  });

  test('aucun dossier de sous-agents : rien', () => {
    expect(new AgentScan().running(join(dir, 'absent.jsonl'), START, NOW, 'idle|1')).toEqual([]);
  });

  test('relevé gardé 5 s, refait dès que le statut change ; un sous-agent fini le reste', () => {
    const { transcript, put } = make(), scan = new AgentScan();
    expect(scan.running(transcript, START, NOW, 'busy|1')).toEqual([]);
    put('b1', BG, NOW);
    expect(scan.running(transcript, START, NOW + 1000, 'busy|1')).toEqual([]);            // même statut, relevé récent
    expect(scan.running(transcript, START, NOW + 1500, 'idle|2')).toHaveLength(1);        // fin de tour : relu tout de suite
    put('b1', { ...BG, finished: true }, NOW + 2000);
    expect(scan.running(transcript, START, NOW + 3000, 'idle|2')).toHaveLength(1);
    expect(scan.running(transcript, START, NOW + 7000, 'idle|2')).toEqual([]);
    put('b1', BG, NOW + 8000);
    expect(scan.running(transcript, START, NOW + 20_000, 'idle|2')).toEqual([]);
  });
});

describe('une session dont un sous-agent d’arrière-plan travaille', () => {
  const s = sess({ scheduled: [AGENT] });
  test('ne « peut pas se fermer », ni dans un worktree ni hors de tout worktree', () => {
    expect(Actions.closable(sess())).toBe(true);
    expect(Actions.closable(s)).toBe(false);
    const out = { git: { worktree: false, at: NOW }, prInfo: null };
    expect(idleOutsideWorktree(sess(out))).toBe(true);
    expect(idleOutsideWorktree(sess({ ...out, scheduled: [AGENT] }))).toBe(false);
  });
  test('la relance à la fin du tour attend, et dit quoi', () => {
    expect(laterStep(NOW - 20 * MIN, sess(), undefined, NOW)).toEqual({ kind: 'due' });
    expect(laterStep(NOW - 20 * MIN, s, undefined, NOW)).toEqual({ kind: 'wait', why: 'sous-agent d’arrière-plan au travail' });
  });
  test('ne passe pas la main', () => {
    expect(cannotStart(sess(), [])).toBeNull();
    expect(cannotStart(s, [])).toMatch(/sous-agent d’arrière-plan/);
    expect(cannotStart(sess({ scheduled: [CRON] }), [])).toMatch(/tâche programmée/);
  });
  test('le refus de fermer ou de relancer nomme le sous-agent, pas une tâche programmée', () => {
    expect(Actions.jobsLost([AGENT])).toBe('un sous-agent d’arrière-plan travaille encore dans cette session : la fermer l’interrompt');
    expect(Actions.jobsLost([AGENT, { ...AGENT, id: 'agent-a2' }, CRON], true)).toBe('2 sous-agents d’arrière-plan travaillent encore dans cette session : la relancer les interrompt');
    expect(Actions.jobsLost([CRON])).toBe('une tâche programmée attend dans cette session : la fermer l’annule');
    expect(Actions.jobsLost([CRON, { ...CRON, id: 'c2' }], true)).toBe('2 tâches programmées attendent dans cette session : la relancer les annule');
  });
});
