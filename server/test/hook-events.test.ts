// Ce que les hooks « Stop » et « Interrupt » disent d'une session (hook-events.ts), et côté page les étiquettes qui le
// montrent (interruptTag, bgTasksTag, PURES, extraites d'app.js).
import { describe, expect, test } from 'vitest';
import { bgTasksNow, interruptionNow, readBgTasks, readHookEvent } from '../src/hook-events.ts';
import { pageSource } from './page-source.ts';

const SID = '11111111-1111-4111-8111-111111111111';
const body = (o: Record<string, unknown>): string => JSON.stringify({ session_id: SID, transcript_path: 'x.jsonl', cwd: 'C:/w', ...o });

describe('lecture du corps', () => {
  test('Stop : tâches de fond encore en cours, les finies écartées', () => {
    expect(readHookEvent(body({ hook_event_name: 'Stop', background_tasks: [
      { id: 't1', type: 'shell', status: 'running', description: 'tail logs', command: 'tail -f x.log' },
      { id: 't2', type: 'monitor', status: 'completed', description: 'fini' },
      { id: 't3', type: 'subagent', status: 'running', description: 'revue', agent_type: 'Explore' }] }))).toEqual({
      event: 'Stop', sessionId: SID, tasks: [
        { type: 'shell', description: 'tail logs', command: 'tail -f x.log', status: 'running' },
        { type: 'subagent', description: 'revue', command: null, status: 'running' }] });
  });
  test('Stop sans le champ (Claude Code plus ancien) : rien n’est su ; liste vide : rien ne tourne', () => {
    expect(readHookEvent(body({ hook_event_name: 'Stop' }))).toEqual({ event: 'Stop', sessionId: SID, tasks: null });
    expect(readHookEvent(body({ hook_event_name: 'Stop', background_tasks: [] }))).toEqual({ event: 'Stop', sessionId: SID, tasks: [] });
  });
  test('Interrupt : qui, pourquoi, d’où ; une valeur inconnue est absente', () => {
    expect(readHookEvent(body({ hook_event_name: 'Interrupt', source: 'user', reason: 'stop', via: 'terminal' })))
      .toEqual({ event: 'Interrupt', sessionId: SID, interruption: { source: 'user', reason: 'stop', via: 'terminal' } });
    expect(readHookEvent(body({ hook_event_name: 'Interrupt', source: 'robot', reason: 'permission_denied' })))
      .toEqual({ event: 'Interrupt', sessionId: SID, interruption: { source: null, reason: 'permission_denied', via: null } });
  });
  test('sous-agent, autre événement, identifiant ou JSON invalide : null', () => {
    expect(readHookEvent(body({ hook_event_name: 'Stop', agent_id: 'a1' }))).toBeNull();
    expect(readHookEvent(body({ hook_event_name: 'PreToolUse' }))).toBeNull();
    expect(readHookEvent(JSON.stringify({ session_id: '../x', hook_event_name: 'Stop' }))).toBeNull();
    expect(readHookEvent('{ pas du json')).toBeNull();
  });
  test('textes bornés, au plus 20 tâches ; pas une liste : null', () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ type: 'shell', status: 'running', description: 'x'.repeat(500) + i }));
    const r = readBgTasks(many)!;
    expect(r).toHaveLength(20); expect(r[0]!.description).toHaveLength(200);
    expect(readBgTasks({})).toBeNull();
  });
});

describe('ce que l’état montre', () => {
  const i = { at: 5000, source: 'user' as const, reason: 'stop' as const, via: 'terminal' as const };
  test('interruption : après le dernier Stop, pendant le process actuel, session au repos', () => {
    expect(interruptionNow(i, 4000, 1000, 'idle')).toBe(i);
    expect(interruptionNow(i, 6000, 1000, 'idle')).toBeNull();        // un tour a fini depuis
    expect(interruptionNow(i, 4000, 7000, 'idle')).toBeNull();        // process relancé depuis
    expect(interruptionNow(i, 4000, 1000, 'busy')).toBeNull();        // un nouveau tour a commencé
    expect(interruptionNow(undefined, 0, 0, 'idle')).toBeNull();
  });
  test('tâches de fond : celles du dernier Stop seulement, session au repos', () => {
    const b = { at: 5000, tasks: [{ type: 'shell', description: 'd', command: null, status: 'running' }] };
    expect(bgTasksNow(b, 5000, 1000, 'shell')).toBe(b.tasks);
    expect(bgTasksNow(b, 6000, 1000, 'idle')).toBeNull();
    expect(bgTasksNow(b, 5000, 1000, 'busy')).toBeNull();
    expect(bgTasksNow({ at: 5000, tasks: [] }, 5000, 1000, 'idle')).toBeNull();
  });
});

describe('page : étiquettes', () => {
  const js = pageSource().replace(/\r\n/g, '\n');
  const grab = (name: string): string => { const m = js.match(new RegExp('\\nfunction ' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n')); if (!m) throw new Error(name + ' introuvable dans la page'); return m[0]; };
  const { interruptTag, bgTasksTag } = new Function('const T = (fr, en) => fr;' + grab('interruptTag') + grab('bgTasksTag') + '\nreturn { interruptTag, bgTasksTag };')() as {
    interruptTag: (i: unknown) => { text: string; tip: string } | null; bgTasksTag: (l: unknown) => { text: string; tip: string } | null };
  test('interruption : par qui et pourquoi', () => {
    expect(interruptTag({ source: 'session', reason: 'stop', via: null })!.text).toBe('⏹ interrompue par une autre session');
    expect(interruptTag({ source: 'system', reason: 'permission_denied', via: null })!.text).toBe('⏹ interrompue par le système · permission refusée');
    expect(interruptTag({ source: 'user', reason: 'stop', via: 'terminal' })!.tip).toContain('par toi depuis le terminal');
    expect(interruptTag({ source: null, reason: null, via: null })!.text).toBe('⏹ interrompue');
    expect(interruptTag(null)).toBeNull();
  });
  test('tâches de fond : comptées par sorte, détail dans l’infobulle', () => {
    const t = bgTasksTag([{ type: 'shell', description: 'tests', command: 'npm test', status: 'running' }, { type: 'shell', description: 'b', command: null, status: '' }, { type: 'monitor', description: 'checks', command: null, status: '' }])!;
    expect(t.text).toBe('⚙ 2 × shell, monitor');
    expect(t.tip).toContain('• shell — tests\n   npm test');
    expect(bgTasksTag([])).toBeNull();
  });
});
