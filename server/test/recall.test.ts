// Rappel des prompts par ↑ / ↓ dans la zone de réponse : la liste du serveur (recall.ts) et le pas de la page
// (recallStep, extrait de app.js et exécuté seul).
import { describe, expect, test } from 'vitest';
import { expandPasted, recallList, type RecallRow } from '../src/recall.ts';
import { pageSource } from './page-source.ts';

const A = 'aaaaaaaa-0000-0000-0000-000000000001', B = 'bbbbbbbb-0000-0000-0000-000000000002', C = 'cccccccc-0000-0000-0000-000000000003';
const row = (sid: string, project: string, text: string, foreign = false): RecallRow => ({ sid, project, text, foreign });

describe('expandPasted', () => {
  test('remet le texte collé à la place de « [Pasted text #N +L lines] »', () => {
    expect(expandPasted('voici [Pasted text #1 +3 lines] puis [Pasted text #2]', { 1: { id: 1, type: 'text', content: 'L1\nL2\nL3' }, 2: { id: 2, type: 'text', content: 'deux' } }))
      .toBe('voici L1\nL2\nL3 puis deux');
  });
  test('collage dont le texte n’est pas dans la ligne, image, ou rien de collé : laissé tel quel', () => {
    expect(expandPasted('[Pasted text #1 +40 lines]', { 1: { id: 1, type: 'text', contentHash: 'abc' } })).toBe('[Pasted text #1 +40 lines]');
    expect(expandPasted('[Image #1] et [Pasted text #1]', { 1: { id: 1, type: 'image', content: 'base64' } })).toBe('[Image #1] et [Pasted text #1]');
    expect(expandPasted('simple', undefined)).toBe('simple');
  });
});

describe('recallList', () => {
  const rows = [
    row(B, 'C:\\dev\\proj', 'ancien dans B'),
    row(A, 'C:\\dev\\proj', 'premier de A'),
    row(C, 'C:\\autre', 'autre dossier'),
    row(B, 'c:/dev/proj/', 'récent dans B'),
    row(A, 'C:\\dev\\proj', '📨 Session « x » : message', true),
    row(A, 'C:\\dev\\proj', 'second de A'),
    row(B, 'C:\\dev\\proj', 'premier de A'),
  ];
  test('ceux de la session du plus récent au plus ancien, puis ceux du même dossier ; sans message d’une autre session ni doublon', () => {
    expect(recallList(rows, A, '')).toEqual(['second de A', 'premier de A', 'récent dans B', 'ancien dans B']);
  });
  test('session sans prompt encore : le dossier vient de son cwd', () => {
    expect(recallList(rows, 'dddddddd-0000-0000-0000-000000000004', 'C:\\autre')).toEqual(['autre dossier']);
    expect(recallList(rows, 'dddddddd-0000-0000-0000-000000000004', '')).toEqual([]);
  });
  test('plafond et textes vides', () => {
    const many = Array.from({ length: 150 }, (_, i) => row(A, 'p', 'n' + i)).concat(row(A, 'p', '   '));
    const l = recallList(many, A, 'p');
    expect(l.length).toBe(100); expect(l[0]).toBe('n149');
  });
});

const js = pageSource().replace(/\r\n/g, '\n');
const m = /\nfunction recallStep\(list, st, dir, value, s, e\) \{[\s\S]*?\n\}\n/.exec(js);
if (!m) throw new Error('recallStep introuvable dans la page');
const recallStep = new Function(`${m[0]}; return recallStep;`)() as (list: string[], st: { idx: number; draft: string }, dir: number, value: string, s: number, e: number) =>
  { idx: number; draft: string; value: string; caret: number } | null;

describe('recallStep (page)', () => {
  const L = ['dernier', 'avant\nsur deux lignes', 'premier'];
  // Rejoue une suite de touches comme la page : état, texte et curseur après chaque pas.
  function keys(start: string, seq: string) {
    let st = { idx: -1, draft: '' }, v = start, c = start.length;
    for (const k of seq) { const r = recallStep(L, st, k === '↑' ? -1 : 1, v, c, c); if (r) { st = { idx: r.idx, draft: r.draft }; v = r.value; c = r.caret; } }
    return { v, c, idx: st.idx };
  }
  test('↑ remonte du plus récent au plus ancien, le curseur en tête ; au bout, rien ne bouge', () => {
    expect(keys('', '↑')).toEqual({ v: 'dernier', c: 0, idx: 0 });
    expect(keys('', '↑↑')).toEqual({ v: 'avant\nsur deux lignes', c: 0, idx: 1 });
    expect(keys('', '↑↑↑↑↑')).toEqual({ v: 'premier', c: 0, idx: 2 });
  });
  test('↓ redescend, curseur en fin ; au-delà du plus récent revient le texte en cours de frappe', () => {
    expect(keys('mon brouillon', '↑↓')).toEqual({ v: 'mon brouillon', c: 13, idx: -1 });
    expect(keys('mon brouillon', '↑↑↑↓')).toEqual({ v: 'avant\nsur deux lignes', c: 21, idx: 1 });
    // Prompt sur plusieurs lignes, curseur en tête : ↓ descend d'abord dans ses lignes (le navigateur), puis rappelle.
    expect(recallStep(L, { idx: 1, draft: 'x' }, 1, L[1]!, 0, 0)).toBeNull();
    expect(recallStep(L, { idx: 1, draft: 'x' }, 1, L[1]!, 8, 8)).toEqual({ idx: 0, draft: 'x', value: 'dernier', caret: 7 });
    expect(keys('mon brouillon', '↓')).toEqual({ v: 'mon brouillon', c: 13, idx: -1 });
  });
  test('curseur pas sur la première ligne (↑) ou pas sur la dernière (↓), ou texte sélectionné : le navigateur garde la touche', () => {
    expect(recallStep(L, { idx: -1, draft: '' }, -1, 'a\nb', 3, 3)).toBeNull();
    expect(recallStep(L, { idx: -1, draft: '' }, -1, 'a\nb', 1, 1)).not.toBeNull();
    expect(recallStep(L, { idx: 1, draft: '' }, 1, 'avant\nsur deux lignes', 0, 0)).toBeNull();
    expect(recallStep(L, { idx: -1, draft: '' }, -1, 'abc', 0, 2)).toBeNull();
    expect(recallStep([], { idx: -1, draft: '' }, -1, '', 0, 0)).toBeNull();
  });
});

const mf = /\nfunction recallFind\(list, q, from\) \{[\s\S]*?\n\}\n/.exec(js);
if (!mf) throw new Error('recallFind introuvable dans la page');
const recallFind = new Function(`${mf[0]}; return recallFind;`)() as (list: string[], q: string, from: number) => number;

describe('recallFind (page, Ctrl+R)', () => {
  const L = ['Corrige le test de la Mosaïque', 'lance les tests', 'déploie', 'mosaique encore'];
  test('le plus récent qui contient le texte, sans casse ni accents ; puis le suivant à partir d’un rang', () => {
    expect(recallFind(L, 'mosaique', 0)).toBe(0);
    expect(recallFind(L, 'MOSAÏQUE', 1)).toBe(3);
    expect(recallFind(L, 'test', 1)).toBe(1);
    expect(recallFind(L, 'deploie', 0)).toBe(2);
  });
  test('rien ne correspond, ou plus rien après : -1 ; recherche vide : le prompt du rang demandé', () => {
    expect(recallFind(L, 'introuvable', 0)).toBe(-1);
    expect(recallFind(L, 'mosaique', 4)).toBe(-1);
    expect(recallFind(L, '  ', 0)).toBe(0);
    expect(recallFind([], '', 0)).toBe(-1);
  });
});
