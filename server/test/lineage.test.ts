// Filiation des sessions (lineage.ts) et son rangement dans la page (nestChildren, kinOf, newSource : PURES, extraites
// de app.js) : une session lancée depuis une autre se range sous elle dans la liste.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { Lineage, LINEAGE_MAX, LINEAGE_MAX_MS, lineageKept } from '../src/lineage.ts';
import { pageSource } from './page-source.ts';

const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333', D = '44444444-4444-4444-8444-444444444444';
const NOW = 1_800_000_000_000;

let dir = '';
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = ''; });
const fresh = () => { dir = mkdtempSync(join(tmpdir(), 'sd-lineage-')); return join(dir, 'lineage.json'); };

describe('lineageKept', () => {
  test('garde les liens bien formés et récents, écarte le reste', () => {
    const m = lineageKept({ [A]: { parent: B, at: NOW }, [C]: { parent: C, at: NOW }, 'pas-un-id': { parent: B, at: NOW }, [D]: { parent: B, at: NOW - LINEAGE_MAX_MS - 1 } }, NOW);
    expect([...m.keys()]).toEqual([A]);
  });
  test('au plus LINEAGE_MAX liens, les plus récents', () => {
    const raw: Record<string, unknown> = {};
    for (let i = 0; i < LINEAGE_MAX + 5; i++) raw[`${String(i).padStart(8, '0')}-1111-4111-8111-111111111111`] = { parent: B, at: NOW - i };
    const m = lineageKept(raw, NOW);
    expect(m.size).toBe(LINEAGE_MAX);
    expect(m.has('00000000-1111-4111-8111-111111111111')).toBe(true);
  });
  test('fichier illisible : vide', () => { expect(lineageKept(null, NOW).size).toBe(0); expect(lineageKept([1], NOW).size).toBe(0); });
});

describe('Lineage', () => {
  test('absorb (fusion) : les filles rejoignent la session gardée, qui garde sa mère ; jamais de boucle', () => {
    const l = new Lineage(fresh());
    l.set(C, A, NOW); l.set(A, D, NOW); l.absorb(A, B, NOW);
    expect(l.view(NOW)).toEqual({ [C]: B });                 // C suit ; la mère de l'absorbée n'est pas imposée à B
    const m = new Lineage(fresh());
    m.set(C, A, NOW); m.set(B, C, NOW); m.absorb(A, B, NOW);  // A → C → B : C deviendrait fille de sa propre fille
    expect(m.view(NOW)).toEqual({ [B]: C });
  });
  test('set : gardé sur disque, relu par une autre instance ; refusé pour soi-même ou un id invalide', () => {
    const f = fresh(), l = new Lineage(f);
    expect(l.set(A, B, NOW)).toBe(true);
    expect(l.set(C, C, NOW)).toBe(false);
    expect(l.set('x', B, NOW)).toBe(false);
    expect(JSON.parse(readFileSync(f, 'utf8'))).toEqual({ [A]: { parent: B, at: NOW } });
    expect(new Lineage(f).view(NOW)).toEqual({ [A]: B });
  });
  test('move (passation) : la session neuve prend la place, comme fille et comme mère', () => {
    const l = new Lineage(fresh());
    l.set(A, B, NOW); l.set(C, A, NOW);
    l.move(A, D, NOW);
    expect(l.view(NOW)).toEqual({ [D]: B, [C]: D });
  });
  test('move vers sa propre mère ou sa propre fille : pas de lien sur soi', () => {
    const l = new Lineage(fresh());
    l.set(A, B, NOW); l.move(A, B, NOW);
    expect(l.view(NOW)).toEqual({});
    l.set(C, D, NOW); l.move(D, C, NOW);
    expect(l.view(NOW)).toEqual({});
  });
  test('un lien trop vieux n’est plus montré', () => {
    const l = new Lineage(fresh()); l.set(A, B, NOW);
    expect(l.view(NOW + LINEAGE_MAX_MS + 1)).toEqual({});
  });
});

const js = pageSource().replace(/\r\n/g, '\n');
function extract(name: string, sig: string): (...a: unknown[]) => any {
  const m = new RegExp(`\\nfunction ${name}\\(${sig}\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js);
  if (!m) throw new Error(`${name} introuvable dans la page`);
  return new Function(`${m[0]}; return ${name};`)() as (...a: unknown[]) => any;
}
const nestChildren = extract('nestChildren', 'rows, lineage');
const kinOf = extract('kinOf', 'key, lineage');
const newSource = extract('newSource', 'fork, sessions');
const keys = (r: { rows: { key: string }[] }) => r.rows.map((x) => x.key);

describe('nestChildren : les filles sous leur mère, dans un groupe de la liste', () => {
  const rows = ['c', 'a', 'd', 'b'].map((key) => ({ key }));
  test('sans filiation : l’ordre du tri', () => {
    const r = nestChildren(rows, {});
    expect(keys(r)).toEqual(['c', 'a', 'd', 'b']); expect(r.depth.size).toBe(0);
  });
  test('fille et petite-fille juste après leur mère, avec leur profondeur', () => {
    const r = nestChildren(rows, { c: 'a', b: 'c' });
    expect(keys(r)).toEqual(['a', 'c', 'b', 'd']);
    expect(r.depth.get('c')).toBe(1); expect(r.depth.get('b')).toBe(2); expect(r.depth.has('a')).toBe(false);
  });
  test('mère dans un autre groupe : la fille garde sa place, sans retrait', () => {
    const r = nestChildren(rows, { a: 'zz' });
    expect(keys(r)).toEqual(['c', 'a', 'd', 'b']); expect(r.depth.size).toBe(0);
  });
  test('boucle dans la filiation : chaque ligne une fois', () => {
    const r = nestChildren(rows, { a: 'c', c: 'a' });
    expect(keys(r).sort()).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('kinOf et newSource', () => {
  test('kinOf : mère et filles', () => {
    expect(kinOf('a', { b: 'a', c: 'a', a: 'z' })).toEqual({ parent: 'z', kids: ['b', 'c'] });
    expect(kinOf('a', undefined)).toEqual({ parent: null, kids: [] });
  });
  test('newSource : ⑂ reprend la conversation, ↘ part du message seul et rend compte à une source ouverte', () => {
    expect(newSource(null, [])).toEqual({ forkFrom: '' });
    expect(newSource({ sessionId: A }, [{ sessionId: A }])).toEqual({ forkFrom: A, parent: A });
    expect(newSource({ sessionId: A, note: true, report: true }, [{ sessionId: A }])).toEqual({ forkFrom: '', parent: A, reportTo: A });
    expect(newSource({ sessionId: A, note: true, report: true }, [])).toEqual({ forkFrom: '', parent: A });
  });
});
