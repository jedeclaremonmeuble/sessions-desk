// Hooks du poste : repliés par heure pendant la lecture de la consommation (session-hooks.ts, consumption.ts), rendus
// par /api/consumption, dessinés par la page (hooksCard, PURE, extraite d'app.js).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { Consumption, consumptionReport, foldChunk, newUseFold } from '../src/consumption.ts';
import { applyHookHour, hookEventOf, machineHooksView, newHookHours, pruneHookHours } from '../src/session-hooks.ts';
import { pageSource } from './page-source.ts';

const HOUR = 3600e3, NOW = Date.UTC(2026, 10, 20, 9, 30);
const line = (attachment: object, t: number, over: object = {}): string => JSON.stringify({ parentUuid: 'x', isSidechain: false, attachment, type: 'attachment', uuid: 'u', timestamp: new Date(t).toISOString(), ...over });
const ok = (event: string, command: string, ms: number, t: number, over: object = {}): string => line({ type: 'hook_success', hookName: `${event}:Bash`, hookEvent: event, stdout: '{}', stderr: '', exitCode: 0, command, durationMs: ms }, t, over);
const failed = (t: number, stderr = 'pas de réponse'): string => line({ type: 'hook_non_blocking_error', hookName: 'Stop', hookEvent: 'Stop', stderr, stdout: '', exitCode: 0 }, t);
const cancelled = (t: number): string => line({ type: 'hook_cancelled', hookName: 'Stop', hookEvent: 'Stop', command: 'http://localhost/hook' }, t);
const fold = (lines: string[]) => { const f = newHookHours(); for (const l of lines) applyHookHour(l, f); return f; };

describe('événement d’une ligne', () => {
  test('exécuté, en erreur, interrompu ; le reste : rien', () => {
    expect(hookEventOf(ok('PreToolUse', 'a', 120, NOW))).toEqual({ kind: 'ok', event: 'PreToolUse', command: 'a', ms: 120, text: '', at: NOW });
    expect(hookEventOf(failed(NOW))).toMatchObject({ kind: 'error', event: 'Stop', text: 'pas de réponse' });
    expect(hookEventOf(cancelled(NOW))).toMatchObject({ kind: 'cancelled', command: 'http://localhost/hook' });
    expect(hookEventOf(line({ type: 'hook_additional_context', content: ['x'] }, NOW))).toBeNull();
    expect(hookEventOf('{"type":"user"}')).toBeNull();
  });
  test('ligne d’un sous-agent : seulement quand on les compte', () => {
    const l = ok('PreToolUse', 'a', 50, NOW, { isSidechain: true });
    expect(hookEventOf(l)).toBeNull();
    expect(hookEventOf(l, true)).toMatchObject({ kind: 'ok', ms: 50 });
  });
});

describe('relevé du poste', () => {
  test('toutes les sessions additionnées, sous-agents compris ; 24 heures à part ; hors fenêtre : écarté', () => {
    const a = fold([ok('PreToolUse', 'pre', 300, NOW - HOUR), ok('PreToolUse', 'pre', 500, NOW - 3 * 24 * HOUR), ok('PostToolUse', 'post', 100, NOW - 9 * 24 * HOUR)]);
    const b = fold([ok('PreToolUse', 'pre', 200, NOW - 2 * HOUR, { isSidechain: true }), ok('Stop', 'stop', 2000, NOW - 2 * 24 * HOUR)]);
    expect(machineHooksView([{ sid: 'a', hooks: a }, { sid: 'b', hooks: b }], NOW)).toEqual({ from: NOW - 7 * 24 * HOUR, to: NOW, n: 4, ms: 3000, day: { n: 2, ms: 500 }, rowsHidden: 0, cancelled: 0, errorsN: 0, errors: [],
      rows: [{ event: 'Stop', command: 'stop', n: 1, ms: 2000, maxMs: 2000 }, { event: 'PreToolUse', command: 'pre', n: 3, ms: 1000, maxMs: 500 }] });
  });
  test('erreurs et interruptions de la fenêtre, les plus récentes d’abord, avec leur session', () => {
    const a = fold([failed(NOW - 5 * HOUR, 'ancienne'), cancelled(NOW - HOUR), failed(NOW - 8 * 24 * HOUR, 'hors fenêtre')]);
    const b = fold([failed(NOW - HOUR, 'récente')]);
    const v = machineHooksView([{ sid: 'a', hooks: a }, { sid: 'b', hooks: b }], NOW)!;
    expect(v).toMatchObject({ n: 0, ms: 0, cancelled: 1, errorsN: 2 });
    expect(v.errors.map((e) => [e.sid, e.text])).toEqual([['b', 'récente'], ['a', 'ancienne']]);
  });
  test('aucun hook : rien ; une ligne sans heure ne compte pas', () => {
    expect(machineHooksView([{ sid: 'a', hooks: newHookHours() }], NOW)).toBeNull();
    const f = newHookHours();
    applyHookHour(JSON.stringify({ attachment: { type: 'hook_success', hookEvent: 'Stop', command: 'a', durationMs: 5 }, timestamp: 'hier' }), f);
    expect(f.hours.size).toBe(0);
  });
  test('heures sorties de toute fenêtre : oubliées', () => {
    const f = fold([ok('Stop', 'a', 5, NOW), ok('Stop', 'a', 5, NOW - 10 * 24 * HOUR), failed(NOW - 10 * 24 * HOUR)]);
    pruneHookHours(f, Math.floor((NOW - 8 * 24 * HOUR) / HOUR));
    expect([...f.hours.keys()]).toEqual([Math.floor(NOW / HOUR)]);
    expect(f.errors).toEqual([]);
  });
});

describe('pendant la lecture de la consommation', () => {
  test('un morceau : les lignes de hook vont au relevé par heure, les réponses à la consommation', () => {
    const reply = JSON.stringify({ type: 'assistant', timestamp: new Date(NOW).toISOString(), message: { id: 'm1', model: 'claude-test', usage: { input_tokens: 100, output_tokens: 5 } } });
    const text = [ok('PreToolUse', 'pre', 300, NOW), reply, JSON.stringify({ type: 'user', message: { content: ok('PreToolUse', 'cité', 999, NOW) } }), failed(NOW), ''].join('\n');
    const buf = Buffer.from(text), use = newUseFold(), hooks = newHookHours();
    foldChunk(use, buf, buf.lastIndexOf(10), undefined, hooks);
    expect(use.cells.size).toBe(1);
    expect(machineHooksView([{ sid: 's', hooks }], NOW)).toMatchObject({ n: 1, ms: 300, errorsN: 1 });
    // Sans relevé demandé : rien n'est décodé de plus.
    const alone = newUseFold();
    foldChunk(alone, buf, buf.lastIndexOf(10));
    expect(alone.cells.size).toBe(1);
  });

  const root = mkdtempSync(join(tmpdir(), 'sd-machine-hooks-'));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  test('/api/consumption : hooks de la session et de son sous-agent, erreurs nommées par la session', async () => {
    const S = '11111111-1111-4111-8111-111111111111', proj = join(root, 'C--code-appli'), now = Date.now();
    mkdirSync(join(proj, S, 'subagents'), { recursive: true });
    writeFileSync(join(proj, S + '.jsonl'), [ok('PreToolUse', 'pre', 300, now - 1000), failed(now - 500), ''].join('\n'));
    writeFileSync(join(proj, S, 'subagents', 'agent-a1.jsonl'), [ok('PreToolUse', 'pre', 200, now - 800, { isSidechain: true }), ''].join('\n'));
    const c = new Consumption(() => root);
    await c.scan(now);
    const r = consumptionReport(c, now, { seen: {}, resetOf: () => null, models: [], meta: () => ({ title: 'Refonte du panier', cwd: null }) });
    expect(r.hooks).toMatchObject({ n: 2, ms: 500, day: { n: 2, ms: 500 }, errorsN: 1, rows: [{ event: 'PreToolUse', command: 'pre', n: 2, ms: 500, maxMs: 300 }] });
    expect(r.hooks!.errors).toMatchObject([{ sid: S, title: 'Refonte du panier', text: 'pas de réponse' }]);
    const empty = new Consumption(() => join(root, 'absent'));
    await empty.scan(now);
    expect(consumptionReport(empty, now, { seen: {}, resetOf: () => null, models: [], meta: () => ({ title: null, cwd: null }) }).hooks).toBeNull();
  });
});

describe('page', () => {
  const js = pageSource().replace(/\r\n/g, '\n');
  const cut = (name: string): string => { const m = new RegExp(`\\nfunction ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js); if (!m) throw new Error(`${name} introuvable dans la page`); return m[0]; };
  const page = new Function(['indicDur', 'hooksCard'].map(cut).join('\n') + '\nreturn { hooksCard };')() as { hooksCard: (h: unknown) => { head: string; rows: { pct: number; label: string; meta: string; tip: string }[]; notes: { text: string; bad: boolean; sid: string }[] } | null };
  const H = { n: 20_591, ms: 6_720_000, day: { n: 3000, ms: 840_000 }, rowsHidden: 2, cancelled: 3, errorsN: 5,
    rows: [{ event: 'PreToolUse', command: 'python3 pre.py', n: 10_407, ms: 5_040_000, maxMs: 9757 }, { event: 'Stop', command: '', n: 1, ms: 1_680_000, maxMs: 1_680_000 }],
    errors: [{ sid: 's1', title: 'Refonte du panier', event: 'Stop', command: 'http://localhost/hook', text: 'pas de réponse', at: null }] };

  test('en-tête, parts du temps cumulé, erreurs', () => {
    const c = page.hooksCard(H)!;
    expect(c.head).toMatch(/^1 h 52 sur 7 jours · dont 14 min sur 24 h · 20.591 passages$/);
    expect(c.rows.map((r) => [r.pct, r.label])).toEqual([[75, 'PreToolUse · python3 pre.py'], [25, 'Stop']]);
    expect(c.rows[0]!.meta).toMatch(/^1 h 24 · 10.407 × · moy\. 484 ms · max 9,8 s$/);
    expect(c.rows[1]!.meta).toBe('28 min · 1 ×');
    expect(c.notes.map((n) => [n.text, n.bad, n.sid])).toEqual([['… et 2 autre(s) hook(s), moins coûteux', false, ''], ['5 en erreur · 3 interrompu(s)', true, ''],
      ['⚠ Stop · http://localhost/hook : pas de réponse — Refonte du panier', true, 's1']]);
  });
  test('rien sur 24 h, ni erreur : l’en-tête seul ; pas de relevé : rien', () => {
    const c = page.hooksCard({ ...H, day: { n: 0, ms: 0 }, rowsHidden: 0, cancelled: 0, errorsN: 0, errors: [] })!;
    expect(c.head).not.toContain('24 h');
    expect(c.notes).toEqual([]);
    expect(page.hooksCard(null)).toBeNull();
  });
});
