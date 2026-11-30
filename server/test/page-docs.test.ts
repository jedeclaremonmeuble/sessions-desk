// Documents de la page tenus par le serveur (page-docs.ts, fonctions pures).
import { describe, expect, test } from 'vitest';
import { DOC_KEPT_MS, DOC_VALUE, DOCS_KEYS, docKey, docsRead, docsSet, docsStamps } from '../src/page-docs.ts';

describe('documents de la page : côté serveur', () => {
  test('une écriture remplace le texte de sa clé et garde les autres ; l’état n’en rend que les dates', () => {
    const m = docsSet({ a: { v: 'un', at: 5 }, b: { v: 'deux', at: 6 } }, 'a', 'x', 9)!;
    expect(m).toEqual({ a: { v: 'x', at: 9 }, b: { v: 'deux', at: 6 } });
    expect(docsStamps(m)).toEqual({ a: 9, b: 6 });
  });
  test('un texte vide efface la clé', () => {
    expect(docsSet({ a: { v: 'un', at: 5 }, b: { v: 'deux', at: 6 } }, 'a', '', 9)).toEqual({ b: { v: 'deux', at: 6 } });
    expect(docsSet({}, 'absente', '', 9)).toEqual({});
  });
  test('refus : clé vide, trop longue ou avec un caractère de contrôle, texte trop long ou qui n’en est pas un', () => {
    for (const k of ['', 'x'.repeat(401), 'a\nb', 3, null]) { expect(docKey(k), String(k)).toBe(false); expect(docsSet({}, k, 'v', 1)).toBeNull(); }
    for (const v of ['x'.repeat(DOC_VALUE + 1), 3, null, undefined, []]) expect(docsSet({}, 'k', v, 1)).toBeNull();
    expect(docsSet({}, 'sd.rv.d:\\travail\\depot#pr12', 'x'.repeat(DOC_VALUE), 1)).not.toBeNull();
  });
  test('plafonnés : le document écrit depuis le plus longtemps sort', () => {
    let m = {};
    for (let i = 0; i < DOCS_KEYS + 2; i++) m = docsSet(m, 'k' + i, 'v', i + 1)!;
    expect(Object.keys(m)).toHaveLength(DOCS_KEYS);
    expect('k0' in m).toBe(false); expect('k' + (DOCS_KEYS + 1) in m).toBe(true);
  });
  test('fichier relu : entrées invalides ou vides écartées, autre chose qu’un objet = rien', () => {
    expect(docsRead({ a: { v: 'un', at: 4 }, b: { v: '', at: 4 }, c: { v: 'x' }, d: 'x', e: null, f: { v: 3, at: 2 } }, 10)).toEqual({ a: { v: 'un', at: 4 } });
    for (const j of [undefined, null, [], 'texte', 3]) expect(docsRead(j, 10)).toEqual({});
  });
  test('un document que personne n’a réécrit depuis longtemps est oublié, à la lecture comme à l’écriture suivante', () => {
    const old = { vieux: { v: 'x', at: 1000 }, neuf: { v: 'y', at: 1000 + DOC_KEPT_MS } };
    expect(Object.keys(docsRead(old, 1001 + DOC_KEPT_MS))).toEqual(['neuf']);
    expect(Object.keys(docsRead(old, 1000 + DOC_KEPT_MS))).toEqual(['vieux', 'neuf']);
    expect(Object.keys(docsSet(old, 'autre', 'z', 2000 + DOC_KEPT_MS)!).sort()).toEqual(['autre', 'neuf']);
  });
});
