// Classe d'une tâche devinée par un petit modèle : la question posée, la lecture de sa réponse, les refus sans appel.
import { describe, expect, test } from 'vitest';
import { CLASS_CONCURRENT, CLASS_INPUT_MAX, classPrompt, parseClass, TaskClassGuess } from '../src/task-class.ts';

describe('classPrompt', () => {
  test('les trois classes, le message entre deux marques, un mot attendu', () => {
    const p = classPrompt('  renomme la fonction total en sum  ');
    expect(p).toContain('<<<\nrenomme la fonction total en sum\n>>>');
    for (const w of ['MECANIQUE', 'COURANTE', 'DIFFICILE', 'ne l\'exécute pas']) expect(p, w).toContain(w);
    expect(p.endsWith('Réponds par un seul mot : MECANIQUE, COURANTE ou DIFFICILE.')).toBe(true);
  });
  test('message très long : seul le début est donné', () => {
    expect(classPrompt('a'.repeat(CLASS_INPUT_MAX + 500))).not.toContain('a'.repeat(CLASS_INPUT_MAX + 1));
  });
});

describe('parseClass', () => {
  test('un mot, avec ou sans accent, casse et ponctuation libres', () => {
    expect(parseClass('MECANIQUE')).toBe('light');
    expect(parseClass('Mécanique.')).toBe('light');
    expect(parseClass(' courante\n')).toBe('usual');
    expect(parseClass('**DIFFICILE**')).toBe('hard');
    expect(parseClass('Classe : difficile, car le bug traverse plusieurs modules.')).toBe('hard');
    expect(parseClass('hard')).toBe('hard');
  });
  test('aucune classe, ou plusieurs : rien', () => {
    for (const out of [undefined, '', 'je ne sais pas', 'MECANIQUE ou COURANTE', 'difficilement']) expect(parseClass(out)).toBeNull();
  });
});

describe('TaskClassGuess', () => {
  test('rend la classe lue ; la question posée est celle de classPrompt', async () => {
    const asked: string[] = [];
    const g = new TaskClassGuess(async (p) => { asked.push(p); return 'COURANTE'; });
    expect(await g.guess({ text: 'corrige le test qui échoue' })).toEqual({ status: 200, body: { class: 'usual' } });
    expect(asked).toEqual([classPrompt('corrige le test qui échoue')]);
  });
  test('corps invalide, message vide : refusés sans appeler le modèle', async () => {
    let calls = 0; const g = new TaskClassGuess(async () => { calls++; return 'COURANTE'; });
    for (const raw of [null, 'x', []]) expect((await g.guess(raw)).status).toBe(400);
    for (const raw of [{}, { text: '   ' }, { text: 12 }]) expect((await g.guess(raw)).body.error).toMatch(/premier message vide/);
    expect(calls).toBe(0);
  });
  test('modèle muet, en erreur, ou qui ne tranche pas : dit, sans classe', async () => {
    expect((await new TaskClassGuess(async () => undefined).guess({ text: 'x' })).body).toEqual({ error: expect.stringMatching(/n’a rien rendu/) });
    expect((await new TaskClassGuess(async () => { throw new Error('x'); }).guess({ text: 'x' })).body).toEqual({ error: expect.stringMatching(/n’a rien rendu/) });
    expect((await new TaskClassGuess(async () => 'peut-être').guess({ text: 'x' })).body).toEqual({ error: expect.stringMatching(/pas tranché/) });
  });
  test('demandes en même temps : au-delà de la limite, refusée ; la place se libère ensuite', async () => {
    const open: ((v: string) => void)[] = [];
    const g = new TaskClassGuess(() => new Promise<string>((ok) => { open.push(ok); }));
    const running = Array.from({ length: CLASS_CONCURRENT }, () => g.guess({ text: 'x' }));
    expect((await g.guess({ text: 'x' })).body.error).toMatch(/déjà en cours/);
    for (const ok of open) ok('DIFFICILE');
    expect((await Promise.all(running)).map((r) => r.body.class)).toEqual(Array(CLASS_CONCURRENT).fill('hard'));
    open.length = 0; const again = g.guess({ text: 'x' }); open[0]!('MECANIQUE');
    expect((await again).body).toEqual({ class: 'light' });
  });
});
