// Run en cours dont la ligne de commande est illisible (lanceur dans une autre session Windows) : declaredRunning.
import { describe, expect, test } from 'vitest';
import { declaredRunning } from '../src/launcher.ts';

const MIN = 60000, T0 = Date.UTC(2026, 10, 22, 17, 0, 0);
const run = (at: number, outcome: unknown, running = false) => ({ at, outcome, running });

describe('declaredRunning : un run déclaré `running` par le lanceur, confirmé par un process illisible', () => {
  test('process illisible démarré après la création du run : en cours', () => {
    const r = run(T0, 'running');
    expect(declaredRunning([r], [T0 + 25000])).toEqual([r]);
  });
  test('aucun process illisible, ou démarré bien avant le run : pas en cours', () => {
    expect(declaredRunning([run(T0, 'running')], [])).toEqual([]);
    expect(declaredRunning([run(T0, 'running')], [T0 - 5 * MIN])).toEqual([]);
  });
  test('date de démarrage inconnue : le process compte', () => {
    expect(declaredRunning([run(T0, 'running')], [null])).toHaveLength(1);
  });
  test('seul un run déclaré `running` et pas déjà reconnu est concerné', () => {
    expect(declaredRunning([run(T0, 'ready'), run(T0, null), run(T0, 'running', true)], [T0 + 1000, T0 + 2000])).toEqual([]);
  });
  test('un process par run, du plus récent au plus ancien : un vieux run resté `running` n\'en profite pas', () => {
    const fresh = run(T0, 'running'), old = run(T0 - 120 * MIN, 'running');
    expect(declaredRunning([fresh, old], [T0 + 30000])).toEqual([fresh]);
    expect(declaredRunning([fresh, old], [T0 + 30000, T0 - 119 * MIN])).toEqual([fresh, old]);
  });
});
