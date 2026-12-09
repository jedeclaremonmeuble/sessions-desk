// Page : la conversation d'un run rouverte dans un onglet s'affiche d'elle-même une fois listée (runOpenStep), et le
// bandeau du détail passe l'état sur une deuxième ligne quand tout ne tient pas sur une (stickTwo). Deux fonctions
// PURES, extraites de app.js et exécutées seules.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { PAGE_DIR } from './helpers.ts';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');
function cut<T>(name: string, sig: string): T {
  const m = new RegExp(`\\nfunction ${name}\\(${sig}\\) \\{[\\s\\S]*?\\n\\}\\n|\\nfunction ${name}\\(${sig}\\) \\{[^\\n]*\\}\\n`).exec(js);
  if (!m) throw new Error(`${name} introuvable dans la page`);
  return new Function(`${m[0]}; return ${name};`)() as T;
}
const runOpenStep = cut<(w: object | null, sessions: object[] | null, where: string | null, now: number) => string>('runOpenStep', 'w, sessions, where, now');
const stickTwo = cut<(need: number, room: number, was: boolean) => boolean>('stickTwo', 'need, room, was');
const headFoldStep = cut<(folded: boolean, fromEnd: number, held: boolean) => boolean>('headFoldStep', 'folded, fromEnd, held');
const tagsKept = cut<(widths: number[], gap: number, more: number, room: number) => number>('tagsKept', 'widths, gap, more, room');

const SID = '11111111-1111-1111-1111-111111111111', OTHER = '22222222-2222-2222-2222-222222222222';
const w = { sid: SID, from: 'sel:hd:111111', until: 100_000 };

describe('conversation d’un run rouverte dans un onglet', () => {
  test('rien de demandé : rien à faire', () => {
    expect(runOpenStep(null, [{ sessionId: SID }], 'sel:hd:111111', 1)).toBe('wait');
  });
  test('pas encore listée : on attend', () => {
    expect(runOpenStep(w, [], 'sel:hd:111111', 1)).toBe('wait');
    expect(runOpenStep(w, null, 'sel:hd:111111', 1)).toBe('wait');
    expect(runOpenStep(w, [{ sessionId: OTHER }], 'sel:hd:111111', 1)).toBe('wait');
  });
  test('le run sans terminal qui porte le même identifiant n’est pas la session rouverte', () => {
    expect(runOpenStep(w, [{ sessionId: SID, headless: true }], 'sel:hd:111111', 1)).toBe('wait');
  });
  test('listée : affichée', () => {
    expect(runOpenStep(w, [{ sessionId: OTHER }, { sessionId: SID }], 'sel:hd:111111', 1)).toBe('show');
    expect(runOpenStep({ ...w, from: '🤖' }, [{ sessionId: SID }], '🤖', 1)).toBe('show');
  });
  test('on est allé voir ailleurs entre-temps : la page ne ramène pas dessus', () => {
    expect(runOpenStep(w, [{ sessionId: SID }], 'sel:' + OTHER, 1)).toBe('drop');
    expect(runOpenStep(w, [{ sessionId: SID }], null, 1)).toBe('drop');
    expect(runOpenStep(w, [], '🤖', 1)).toBe('drop');
  });
  test('demandée d’un écran qui ne suit pas (mosaïque, tableau) : abandonnée', () => {
    expect(runOpenStep({ ...w, from: null }, [{ sessionId: SID }], null, 1)).toBe('drop');
  });
  test('passé le délai : abandonnée, même listée', () => {
    expect(runOpenStep(w, [{ sessionId: SID }], 'sel:hd:111111', 100_001)).toBe('drop');
  });
});

describe('bandeau du détail : une ligne ou deux', () => {
  test('tout tient : une ligne', () => {
    expect(stickTwo(900, 1300, false)).toBe(false);
    expect(stickTwo(1300, 1300, false)).toBe(false);
  });
  test('ne tient pas : l’état passe sur la deuxième ligne', () => {
    expect(stickTwo(1301, 1300, false)).toBe(true);
  });
  test('déjà sur deux lignes : on y reste tant qu’il ne reste pas 60 px de marge', () => {
    expect(stickTwo(1260, 1300, true)).toBe(true);
    expect(stickTwo(1260, 1300, false)).toBe(false);
    expect(stickTwo(1240, 1300, true)).toBe(false);
  });
});

describe('tags de l’en-tête sur une ligne', () => {
  test('tout tient : tous gardés, sans « +N »', () => {
    expect(tagsKept([50, 60, 70], 4, 30, 188)).toBe(3);
    expect(tagsKept([], 4, 30, 0)).toBe(0);
  });
  test('ne tient pas : on garde ceux de gauche, avec la place de « +N »', () => {
    expect(tagsKept([50, 60, 70], 4, 30, 187)).toBe(2);   // 50 + 4 + 60 + 4 + 30 = 148
    expect(tagsKept([50, 60, 70], 4, 30, 147)).toBe(1);   // 50 + 4 + 30 = 84
    expect(tagsKept([50, 60, 70], 4, 30, 84)).toBe(1);
  });
  test('pas même un tag : « +N » seul', () => {
    expect(tagsKept([50, 60, 70], 4, 30, 83)).toBe(0);
    expect(tagsKept([50], 4, 30, 10)).toBe(0);
  });
});

describe('en-tête replié quand on remonte dans le fil', () => {
  test('à la fin du fil : déplié', () => {
    expect(headFoldStep(false, 0, false)).toBe(false);
    expect(headFoldStep(true, 59, false)).toBe(false);
    expect(headFoldStep(true, 0, true)).toBe(false);
  });
  test('remonté de plus de 240 px : replié', () => {
    expect(headFoldStep(false, 241, false)).toBe(true);
    expect(headFoldStep(false, 240, false)).toBe(false);
  });
  test('entre les deux seuils : rien ne bouge', () => {
    expect(headFoldStep(true, 100, false)).toBe(true);
    expect(headFoldStep(false, 100, false)).toBe(false);
  });
  test('réaffiché d’un clic : il reste déplié tant qu’on n’est pas revenu à la fin', () => {
    expect(headFoldStep(false, 900, true)).toBe(false);
  });
});
