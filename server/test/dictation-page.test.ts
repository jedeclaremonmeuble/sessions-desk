// Page : dictée — dictInsert (où et comment le texte dit s'écrit dans le message). Fonction PURE extraite de app.js.
import { describe, expect, test } from 'vitest';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');
const m = /\nfunction dictInsert\(text, start, end, said\) \{[\s\S]*?\n\}\n/.exec(js);
if (!m) throw new Error('dictInsert introuvable dans la page');
const dictInsert = new Function(`${m[0]}\nreturn dictInsert;`)() as (text: unknown, start: unknown, end: unknown, said: unknown) => { text: string; caret: number };

describe('dictInsert', () => {
  test('dans une zone vide : le texte dit, sans espace autour, le curseur à la fin', () => {
    expect(dictInsert('', 0, 0, '  relance les   tests ')).toEqual({ text: 'relance les tests', caret: 17 });
  });
  test('à la suite d’un texte : un espace avant ; après un espace ou un retour à la ligne : aucun', () => {
    expect(dictInsert('Bonjour', 7, 7, 'relance').text).toBe('Bonjour relance');
    expect(dictInsert('Bonjour ', 8, 8, 'relance').text).toBe('Bonjour relance');
    expect(dictInsert('Bonjour\n', 8, 8, 'relance').text).toBe('Bonjour\nrelance');
  });
  test('au milieu : un espace de chaque côté, sauf devant une ponctuation ; le curseur après ce qui est dit', () => {
    expect(dictInsert('ab cd', 2, 2, 'x')).toEqual({ text: 'ab x cd', caret: 4 });
    expect(dictInsert('abcd', 2, 2, 'x')).toEqual({ text: 'ab x cd', caret: 4 });
    expect(dictInsert('Corrige.', 7, 7, 'le test').text).toBe('Corrige le test.');
  });
  test('une sélection est remplacée', () => {
    expect(dictInsert('Corrige le bug vite', 8, 14, 'la régression')).toEqual({ text: 'Corrige la régression vite', caret: 21 });
  });
  test('rien de dit : rien ne change ; positions hors du texte : ramenées dedans', () => {
    expect(dictInsert('abc', 1, 2, '   ')).toEqual({ text: 'abc', caret: 2 });
    expect(dictInsert('abc', 99, -5, 'x').text).toBe('abc x');
    expect(dictInsert(null, undefined, undefined, 'x')).toEqual({ text: 'x', caret: 1 });
  });
});

const ms = /\nfunction dictSplit\(results, from\) \{[\s\S]*?\n\}\n/.exec(js);
if (!ms) throw new Error('dictSplit introuvable dans la page');
const dictSplit = new Function(`${ms[0]}\nreturn dictSplit;`)() as (results: unknown, from: unknown) => { final: string; interim: string };
const res = (isFinal: boolean, transcript: string) => Object.assign([{ transcript }], { isFinal });

describe('dictSplit', () => {
  test('sépare ce qui est arrêté de ce qui s’entend encore, à partir de `from`', () => {
    const r = [res(true, 'déjà écrit'), res(true, ' relance  les'), res(false, 'tests '), res(false, 'vite')];
    expect(dictSplit(r, 1)).toEqual({ final: 'relance les', interim: 'tests vite' });
  });
  test('rien, ou des résultats sans texte : deux chaînes vides', () => {
    expect(dictSplit(null, 0)).toEqual({ final: '', interim: '' });
    expect(dictSplit([res(false, '  ')], undefined)).toEqual({ final: '', interim: '' });
    expect(dictSplit([{ isFinal: true }], -3)).toEqual({ final: '', interim: '' });
  });
});
