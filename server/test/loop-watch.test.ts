// Guet de la boucle d'état (loop-watch.ts) : l'étape attendue est écrite quand la boucle ne bat plus, puis la reprise.
import { describe, expect, test } from 'vitest';
import { LoopWatch } from '../src/loop-watch.ts';

const bench = (): { w: LoopWatch; lines: string[]; pass: (ms: number) => void } => {
  let t = 1_000_000; const lines: string[] = [];
  return { w: new LoopWatch({ now: () => t, log: (l) => { lines.push(l); } }), lines, pass: (ms) => { t += ms; } };
};

describe('guet de la boucle d\'état', () => {
  test('une boucle qui bat n\'écrit rien', () => {
    const { w, lines, pass } = bench();
    for (let i = 0; i < 40; i++) { w.step('état'); pass(1000); w.beat(); w.check(); }
    expect(lines).toEqual([]);
  });

  test('sous le seuil : rien (une fermeture de session attend jusqu\'à 15 s)', () => {
    const { w, lines, pass } = bench();
    w.step('requête POST /api/close'); pass(14_000); w.check();
    expect(lines).toEqual([]);
  });

  test('au-delà du seuil : l\'étape attendue et depuis quand, une seule fois', () => {
    const { w, lines, pass } = bench();
    w.step('état'); pass(2000); w.step('requête POST /api/launcher/order'); pass(18_000);
    w.check(); pass(2000); w.check();
    expect(lines).toEqual(['boucle d\'état en attente depuis 20 s : requête POST /api/launcher/order (étape commencée il y a 18 s)']);
    expect(w.current).toBe('requête POST /api/launcher/order');
  });

  test('l\'attente dure : une ligne toutes les 30 s, puis la reprise avec sa durée', () => {
    const { w, lines, pass } = bench();
    w.step('veille'); pass(16_000); w.check();
    pass(29_000); w.check(); pass(1000); w.check();
    pass(54_000); w.beat();
    expect(lines).toEqual([
      'boucle d\'état en attente depuis 16 s : veille (étape commencée il y a 16 s)',
      'boucle d\'état toujours en attente depuis 46 s : veille (étape commencée il y a 46 s)',
      'boucle d\'état repartie après 100 s : elle attendait veille',
    ]);
    // la reprise n'est dite qu'une fois, et un nouveau retard repart de zéro
    pass(1000); w.beat(); w.step('fermées'); pass(15_000); w.check();
    expect(lines.slice(3)).toEqual(['boucle d\'état en attente depuis 15 s : fermées (étape commencée il y a 15 s)']);
  });
});
