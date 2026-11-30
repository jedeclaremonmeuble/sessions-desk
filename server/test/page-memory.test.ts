// Mémoire de la page tenue par le serveur (page-memory.ts, fonctions pures).
import { describe, expect, test } from 'vitest';
import { MEMORY_KEYS, MEMORY_VALUE, memoryKey, memoryRead, memorySet } from '../src/page-memory.ts';

describe('mémoire de la page : côté serveur', () => {
  test('une écriture remplace la valeur de sa clé et garde les autres', () => {
    const m = memorySet({ a: { v: '1', at: 5 }, b: { v: '2', at: 6 } }, 'a', 'x', 9)!;
    expect(m).toEqual({ a: { v: 'x', at: 9 }, b: { v: '2', at: 6 } });
  });
  test('une valeur vide est gardée : c’est un effacement que les autres pages doivent voir', () => {
    expect(memorySet({}, 'a', '', 3)).toEqual({ a: { v: '', at: 3 } });
  });
  test('refus : clé vide, trop longue ou avec un caractère de contrôle, valeur trop longue ou qui n’est pas un texte', () => {
    for (const k of ['', 'x'.repeat(121), 'a\tb', 3, null]) { expect(memoryKey(k), String(k)).toBe(false); expect(memorySet({}, k, 'v', 1)).toBeNull(); }
    for (const v of ['x'.repeat(MEMORY_VALUE + 1), 3, null, undefined, {}]) expect(memorySet({}, 'k', v, 1)).toBeNull();
    expect(memorySet({}, 'cc.newcwd:poste-2', 'x'.repeat(MEMORY_VALUE), 1)).not.toBeNull();
  });
  test('plafonnée : la clé écrite depuis le plus longtemps sort', () => {
    let m = {};
    for (let i = 0; i < MEMORY_KEYS + 3; i++) m = memorySet(m, 'k' + i, 'v', i + 1)!;
    expect(Object.keys(m)).toHaveLength(MEMORY_KEYS);
    expect('k0' in m).toBe(false); expect('k' + (MEMORY_KEYS + 2) in m).toBe(true);
  });
  test('fichier relu : entrées invalides écartées, autre chose qu’un objet = vide', () => {
    expect(memoryRead({ a: { v: '1', at: 4 }, b: { v: 2, at: 4 }, c: { v: 'x' }, d: 'x', e: null, f: { v: 'y', at: -1 } })).toEqual({ a: { v: '1', at: 4 } });
    for (const j of [undefined, null, [], 'texte', 3]) expect(memoryRead(j)).toEqual({});
  });
});
