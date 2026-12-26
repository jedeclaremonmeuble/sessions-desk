// Saisie dans les zones de réponse : une touche ne refait pas la liste des sessions, une passe de fond attend une pause.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const read = (f: string): string => readFileSync(fileURLToPath(new URL('../../page/' + f, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
const js = read('app.js');
const cut = (re: RegExp): string => { const m = re.exec(js); if (!m) throw new Error('introuvable : ' + re); return m[0]; };

describe('textMemo : une lecture de texte gardée', () => {
  const textMemo = new Function(cut(/\nfunction textMemo\(fn, max\) \{[\s\S]*?\n\}\n/) + 'return textMemo;')() as <T>(fn: (t: any) => T, max: number) => (t: any) => T;
  test('même résultat, calculé une fois par texte, valeurs fausses et texte absent compris', () => {
    const seen: unknown[] = [], f = textMemo((t) => { seen.push(t); return !!t && t.endsWith('?'); }, 10);
    for (let i = 0; i < 3; i++) { expect(f('ça va ?')).toBe(true); expect(f('fini.')).toBe(false); expect(f(undefined)).toBe(false); expect(f(null)).toBe(false); }
    expect(seen).toEqual(['ça va ?', 'fini.', undefined, null]);
  });
  test('la mémoire est bornée, et un texte qui sert encore y reste', () => {
    const calls: Record<string, number> = {}, f = textMemo((t) => { calls[t] = (calls[t] || 0) + 1; return t; }, 3);
    for (let i = 0; i < 50; i++) { f('a'); f('x' + i); }
    expect(calls.a).toBe(1);
    f('x0'); expect(calls.x0).toBe(2);
  });
});

describe('itemSeen : la session relue à chaque touche', () => {
  const make = new Function('return (data, byKey) => {' + cut(/\nlet itemsSeen = [^\n]*\nfunction itemsNote[^\n]*\nfunction itemSeen[^\n]*\n/) + 'return { note: itemsNote, seen: itemSeen, state: d => { data = d; } }; }')() as (d: object, byKey: (k: string) => unknown) => { note: (d: object, l: object[]) => void; seen: (k: string) => unknown; state: (d: object) => void };
  test('la liste dessinée répond ; état relu ou session inconnue : byKey', () => {
    const d1 = {}, d2 = {}, a = { key: 'a' }, asked: string[] = [];
    const s = make(d1, (k) => { asked.push(k); return 'frais'; });
    expect(s.seen('a')).toBe('frais');
    s.note(d1, [a]); expect(s.seen('a')).toBe(a); expect(asked).toEqual(['a']);
    expect(s.seen('b')).toBe('frais');
    s.state(d2); expect(s.seen('a')).toBe('frais'); expect(asked).toEqual(['a', 'b', 'a']);
  });
  test('rien de ce qui tourne à chaque touche ne passe par byKey', () => {
    const lines = js.split('\n').filter((l) => /inp\.dataset\.key = it\.key; .*addEventListener\('input'|^\s*(slashAttach\(inp|recallAttach\((inp|ta))|\.then\(hlAttach\(/.test(l));
    expect(lines.length).toBe(5);
    for (const l of lines) expect(l).not.toMatch(/byKey\(|live\(\)|, live\)/);
    expect(cut(/\nfunction renderList\(\) \{[\s\S]*?\n\}\n/)).toContain('itemsNote(data, listed)');
  });
});

describe('typingHold : une passe de fond attend une pause dans la frappe', () => {
  const hold = new Function(cut(/\nconst TYPING_PAUSE_MS = [^\n]*\n/) + cut(/\nfunction typingHold\([^\n]*\n/) + 'return typingHold;')() as (now: number, typed: number, since: number) => boolean;
  test('pendant la frappe elle attend ; à la pause, ou au bout de 5 s, elle passe', () => {
    expect(hold(10_000, 9_900, 9_000)).toBe(true);
    expect(hold(10_000, 9_400, 9_000)).toBe(false);
    expect(hold(10_000, 9_990, 5_000)).toBe(false);
    expect(hold(10_000, 0, 10_000)).toBe(false);
  });
  test('la relecture de l’état et celle des tâches sans terminal attendent', () => {
    expect(read('start.js')).toContain("whenQuiet('tick',");
    expect(read('headless.js')).toContain("whenQuiet('headless', htAdopt)");
  });
});
