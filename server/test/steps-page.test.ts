// Page : les étapes d'une session (it.steps) — l'intitulé que vise une proposition (stepHint), les étapes qu'un prompt
// du sommaire a lancées (stepsLaunched) et les lignes du bloc « Étapes » : celles de la liste devinée (planRows), celles
// de la liste de tâches que la session tient elle-même (taskRows, it.tasks). Fonctions pures, découpées dans page/app.js.
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
const cut = (name: string): string => { const m = new RegExp(`\\nfunction ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js); if (!m) throw new Error(`${name} introuvable dans la page`); return m[0]; };
const page = new Function(`${cut('stepHint')}${cut('stepsLaunched')}${cut('planRows')}${cut('taskRows')}; return { stepHint, stepsLaunched, planRows, taskRows };`)() as {
  stepHint: (steps: unknown, text: string | null) => string;
  stepsLaunched: (steps: unknown, at: string | null) => { n: number; text: string }[];
  planRows: (steps: unknown) => { n: number; sub?: string; text: string; at: number | null; state: string }[];
  taskRows: (tasks: unknown) => { id: string; text: string; at: number | null; state: string; own: boolean }[];
};
const split = { at: 1, items: [{ n: 1, text: 'Lecture', at: 5 }, { n: 2, sub: 'a', text: 'Reprise', at: 6 }, { n: 2, sub: 'b', text: 'Reprise' }, { n: 3, text: 'Tests' }], cur: ['2b'], for: 'enchaîne sur le lot 2b' };
const AT = '2026-11-18T08:10:00.000Z';
const steps = { at: 1, items: [{ n: 1, text: 'Traduire le renvoi', at: Date.parse(AT) }, { n: 2, text: 'Un bloc « Étapes »' }, { n: 3, text: 'Tests' }], cur: [2], for: 'continue avec la 2' };

describe('stepHint', () => {
  test('l’intitulé de l’étape que vise la proposition montrée', () => {
    expect(page.stepHint(steps, 'continue avec la 2')).toBe('Un bloc « Étapes »');
  });
  test('plusieurs étapes : numérotées', () => {
    expect(page.stepHint({ ...steps, cur: [2, 3], for: 'la 2 puis la 3' }, 'la 2 puis la 3')).toBe('2. Un bloc « Étapes » · 3. Tests');
  });
  test('un lot scindé : la ligne de sa lettre, numérotée avec elle', () => {
    expect(page.stepHint(split, 'enchaîne sur le lot 2b')).toBe('Reprise');
    expect(page.stepHint({ ...split, cur: ['2a', '2b'] }, 'enchaîne sur le lot 2b')).toBe('2a. Reprise · 2b. Reprise');
  });
  test('rien si la liste porte sur une autre proposition, ou ne vise rien', () => {
    expect(page.stepHint(steps, 'continue')).toBe('');
    expect(page.stepHint({ at: 1, items: steps.items }, 'continue avec la 2')).toBe('');
    expect(page.stepHint({ ...steps, cur: [9] }, 'continue avec la 2')).toBe('');
    expect(page.stepHint(null, 'continue avec la 2')).toBe('');
    expect(page.stepHint(steps, null)).toBe('');
  });
});

describe('stepsLaunched', () => {
  test('les étapes lancées par le prompt de cette date', () => {
    expect(page.stepsLaunched(steps, AT).map((s) => s.n)).toEqual([1]);
    expect(page.stepsLaunched(steps, '2026-11-18T08:11:00.000Z')).toEqual([]);
  });
  test('rien sans date ni étapes', () => {
    expect(page.stepsLaunched(steps, null)).toEqual([]);
    expect(page.stepsLaunched(steps, 'pas une date')).toEqual([]);
    expect(page.stepsLaunched(undefined, AT)).toEqual([]);
  });
});

describe('planRows', () => {
  test('lancée, visée par la proposition, pas encore lancée', () => {
    expect(page.planRows(steps)).toEqual([
      { n: 1, text: 'Traduire le renvoi', at: Date.parse(AT), state: 'done' },
      { n: 2, text: 'Un bloc « Étapes »', at: null, state: 'cur' },
      { n: 3, text: 'Tests', at: null, state: '' },
    ]);
  });
  test('une étape déjà lancée que la proposition vise encore garde sa date', () => {
    expect(page.planRows({ ...steps, cur: [1] })[0]).toEqual({ n: 1, text: 'Traduire le renvoi', at: Date.parse(AT), state: 'cur' });
  });
  test('un lot scindé : seule la lettre visée est en cours', () => {
    expect(page.planRows(split).map((r) => r.n + (r.sub ?? '') + ':' + r.state)).toEqual(['1:done', '2a:done', '2b:cur', '3:']);
  });
  test('rien sans étapes', () => {
    expect(page.planRows(null)).toEqual([]);
    expect(page.planRows({ items: 'x' })).toEqual([]);
  });
});

describe('taskRows', () => {
  test('terminée, en cours, à faire ; un état inconnu vaut à faire', () => {
    expect(page.taskRows({ items: [{ id: '1', text: 'Lot 1', state: 'done', at: 5 }, { id: '2', text: 'Lot 2a', state: 'cur', at: 6 }, { id: 3, text: 'Lot 2b', state: '', at: 0 }, { id: '4', text: 'Lot 3', state: 'x' }] })).toEqual([
      { id: '1', text: 'Lot 1', at: 5, state: 'done', own: true },
      { id: '2', text: 'Lot 2a', at: 6, state: 'cur', own: true },
      { id: '3', text: 'Lot 2b', at: null, state: '', own: true },
      { id: '4', text: 'Lot 3', at: null, state: '', own: true },
    ]);
  });
  test('rien sans tâches', () => {
    expect(page.taskRows(null)).toEqual([]);
    expect(page.taskRows({ items: 'x' })).toEqual([]);
    expect(page.taskRows({ items: [null, { id: '1' }, { id: '2', text: '' }] })).toEqual([]);
  });
});
