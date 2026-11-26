// Module « gestures » : lecture du journal des gestes des sessions (gestureOf, parseJournal, readTail — hors page).
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { gestureOf, KEEP_MS, MAX_ENTRIES, parseJournal, readTail } from '../src/gestures.ts';

const NOW = Date.UTC(2026, 0, 15, 12, 0); const H = 3600e3;
const line = (o: Record<string, unknown>) => JSON.stringify({ at: new Date(NOW - H).toISOString(), session: 's1', gesture: 'merge', go: false, outcome: 'fait', detail: 'gh pr merge 123', ...o });

describe('une ligne du journal', () => {
  test('lue telle quelle', () => {
    expect(gestureOf(line({}))).toEqual({ at: NOW - H, session: 's1', gesture: 'merge', go: false, outcome: 'fait', detail: 'gh pr merge 123' });
  });
  test('date en millisecondes, issue inconnue, go absent, session absente', () => {
    expect(gestureOf(line({ at: NOW - 5, outcome: 'autre', go: undefined, session: undefined }))).toEqual({ at: NOW - 5, session: null, gesture: 'merge', go: false, outcome: 'fait', detail: 'gh pr merge 123' });
    expect(gestureOf(line({ outcome: 'refusé', go: 'oui' }))?.outcome).toBe('refusé');
    expect(gestureOf(line({ go: 'oui' }))?.go).toBe(false);
  });
  test('texte long coupé', () => {
    const g = gestureOf(line({ detail: 'x'.repeat(500), gesture: 'g'.repeat(90) }));
    expect(g?.detail.length).toBe(240); expect(g?.gesture.length).toBe(40);
  });
  test('ce qui n\'en est pas une est ignoré', () => {
    expect(gestureOf('pas du JSON')).toBeNull();
    expect(gestureOf('[1,2]')).toBeNull();
    expect(gestureOf(line({ at: 'hier' }))).toBeNull();
    expect(gestureOf(line({ at: undefined }))).toBeNull();
    expect(gestureOf(line({ gesture: '  ' }))).toBeNull();
    expect(gestureOf(line({ gesture: 12 }))).toBeNull();
  });
});

describe('le journal', () => {
  test('dernières 24 h, du plus récent au plus ancien, lignes illisibles sautées', () => {
    const text = [line({ at: NOW - 3 * H, gesture: 'a' }), 'cassée {', '', line({ at: NOW - H, gesture: 'b' }), line({ at: NOW - KEEP_MS - 1, gesture: 'vieux' }), line({ at: NOW + 2 * H, gesture: 'futur' })].join('\n');
    expect(parseJournal(text, NOW).map((g) => g.gesture)).toEqual(['b', 'a']);
  });
  test('plafonné', () => {
    const text = Array.from({ length: MAX_ENTRIES + 20 }, (_, i) => line({ at: NOW - i * 1000 })).join('\n');
    expect(parseJournal(text, NOW).length).toBe(MAX_ENTRIES);
  });
  test('fins de ligne CRLF', () => {
    expect(parseJournal(`${line({})}\r\n${line({ gesture: 'deux' })}\r\n`, NOW).length).toBe(2);
  });
});

describe('la fin du fichier', () => {
  test('fichier absent : null ; fichier court : entier ; fichier long : la fin, sans ligne coupée', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sd-gestures-'));
    try {
      expect(readTail(join(dir, 'absent.jsonl'))).toBeNull();
      const file = join(dir, 'journal.jsonl');
      writeFileSync(file, 'un\ndeux\ntrois\n');
      expect(readTail(file)).toBe('un\ndeux\ntrois\n');
      expect(readTail(file, 9)).toBe('trois\n');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
