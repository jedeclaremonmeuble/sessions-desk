// Sessions consultées récemment : la liste tenue par le serveur (recent.ts, fonctions pures).
import { describe, expect, test } from 'vitest';
import { RECENT_KEEP, recentKey, recentRead, recentTouch } from '../src/recent.ts';

describe('sessions consultées : liste du serveur', () => {
  test('une consultation passe en tête, sans doublon', () => {
    const l = recentTouch([{ k: 'a', at: 10 }, { k: 'b', at: 5 }], 'b', 20)!;
    expect(l).toEqual([{ k: 'b', at: 20 }, { k: 'a', at: 10 }]);
  });
  test('la liste est plafonnée : la plus ancienne sort', () => {
    let l: { k: string; at: number }[] = [];
    for (let i = 0; i < RECENT_KEEP + 5; i++) l = recentTouch(l, 'k' + i, i + 1)!;
    expect(l).toHaveLength(RECENT_KEEP);
    expect(l[0]!.k).toBe('k' + (RECENT_KEEP + 4));
    expect(l.some((r) => r.k === 'k0')).toBe(false);
  });
  test('clé refusée : vide, trop longue, avec un caractère de contrôle, pas un texte', () => {
    for (const k of ['', 'x'.repeat(201), 'a\nb', 3, null, undefined]) { expect(recentKey(k), String(k)).toBe(false); expect(recentTouch([], k, 1)).toBeNull(); }
    expect(recentKey('run:2026-01-01/HD-111111')).toBe(true);
  });
  test('fichier relu : lignes invalides écartées, une ligne par clé, la plus récente d’abord', () => {
    expect(recentRead([{ k: 'a', at: 1 }, { k: 'b', at: 9 }, { k: 'a', at: 4 }, { k: '', at: 3 }, { k: 'c' }, { k: 'd', at: 'x' }, null, 'e'])).toEqual([{ k: 'b', at: 9 }, { k: 'a', at: 4 }]);
    for (const j of [undefined, null, {}, 'texte', 3]) expect(recentRead(j)).toEqual([]);
  });
});
