// Ouverture d'une conversation : la première tranche lue remonte jusqu'au message reçu auquel répondent les dernières
// réponses, même quand les outils du tour pèsent plus d'1 Mo (sans quoi le message relayé restait derrière
// « charger plus ancien »).
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { CHUNK, PROMPT_READ, isPrompt, readTranscript, type Item } from '../src/transcript.ts';

const dir = mkdtempSync(join(tmpdir(), 'sd-tp-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const at = '2026-12-09T08:58:00Z';
const user = (t: string): string => JSON.stringify({ type: 'user', timestamp: at, message: { content: t } });
const reply = (t: string): string => JSON.stringify({ type: 'assistant', timestamp: at, message: { content: [{ type: 'text', text: t }] } });
// Un appel d'outil et son résultat : ~100 Ko par paire, comme une requête qui rend beaucoup de lignes.
const toolPair = (k: number): string[] => [
  JSON.stringify({ type: 'assistant', timestamp: at, message: { content: [{ type: 'tool_use', id: 't' + k, name: 'Bash', input: { command: 'echo ' + k } }] } }),
  JSON.stringify({ type: 'user', timestamp: at, message: { content: [{ type: 'tool_result', tool_use_id: 't' + k, content: 'r'.repeat(100_000) }] } }),
];
const write = (name: string, lines: string[]): string => { const f = join(dir, name); writeFileSync(f, lines.join('\n') + '\n'); return f; };
type R = { items: Item[]; start: number; end: number; size: number };

describe('conversation : la première tranche contient le message reçu', () => {
  test('message relayé puis 1,5 Mo d\'outils : il est dans la première lecture', () => {
    const f = write('a.jsonl', [user('ancien échange'), reply('ok'), ...Array.from({ length: 10 }, (_, k) => toolPair(50 + k)).flat(), user('Demande Teams : l\'option a disparu ?'),
      ...Array.from({ length: 15 }, (_, k) => toolPair(k)).flat(), reply('Diagnostic : rien n\'a été retiré.')]);
    const r = readTranscript(f, null, null) as R;
    expect(r.items.filter(isPrompt).map(m => m.t)).toEqual(['Demande Teams : l\'option a disparu ?']);
    expect(r.items.at(-1)!.t).toBe('Diagnostic : rien n\'a été retiré.');
    expect(r.start).toBeGreaterThan(0);                              // l'échange d'avant reste derrière « plus ancien »
    expect(r.end - r.start).toBeGreaterThan(CHUNK);
  });
  test('un message reçu dans le dernier Mo : la tranche n\'est pas élargie', () => {
    const f = write('b.jsonl', [user('premier'), ...Array.from({ length: 15 }, (_, k) => toolPair(k)).flat(), user('second'), reply('fait')]);
    const r = readTranscript(f, null, null) as R;
    expect(r.end - r.start).toBeLessThanOrEqual(CHUNK);
    expect(r.items.filter(isPrompt).map(m => m.t)).toEqual(['second']);
  });
  test('« plus ancien » remonte lui aussi jusqu\'à un message reçu', () => {
    const f = write('c.jsonl', [user('début'), ...Array.from({ length: 15 }, (_, k) => toolPair(k)).flat(), user('suite'),
      ...Array.from({ length: 5 }, (_, k) => toolPair(100 + k)).flat(), reply('fin')]);
    const last = readTranscript(f, null, null) as R;
    expect(last.items.filter(isPrompt).map(m => m.t)).toEqual(['suite']);
    const older = readTranscript(f, String(last.start), null) as R;
    expect(older.items.filter(isPrompt).map(m => m.t)).toEqual(['début']);
    expect(older.start).toBe(0);
  });
  test('ni une fin de tâche de fond ni un résultat d\'outil ne comptent comme message reçu', () => {
    expect(isPrompt({ at, r: 'user', t: 'x', o: 'task' })).toBe(false);
    expect(isPrompt({ at, r: 'result', t: 'x' })).toBe(false);
    expect(isPrompt({ at, r: 'user', t: 'x', o: 'sdk' })).toBe(true);
    expect(isPrompt({ at, r: 'summary', t: 'x' })).toBe(true);
  });
  test('aucun message reçu : la lecture s\'arrête à PROMPT_READ', () => {
    const f = write('d.jsonl', Array.from({ length: Math.ceil(PROMPT_READ / 100_000) + 20 }, (_, k) => toolPair(k)).flat());
    const r = readTranscript(f, null, null) as R;
    expect(r.start).toBeGreaterThan(0);
    expect(r.end - r.start).toBeLessThanOrEqual(PROMPT_READ);
  });
  test('la suite (after) n\'est jamais élargie', () => {
    const f = write('e.jsonl', [user('q'), ...Array.from({ length: 3 }, (_, k) => toolPair(k)).flat()]);
    const all = readTranscript(f, null, null) as R;
    const r = readTranscript(f, null, String(all.end)) as R;
    expect(r).toMatchObject({ items: [], start: all.end, end: all.end });
  });
});
