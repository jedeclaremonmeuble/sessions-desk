// Ce que le lanceur dit d'un run (`runSaid`) et la réparation qu'il a tentée (`repairOf`) : lus dans l'état du
// lanceur. Un développement abandonné par sa propre session n'écrit que `sessionDetail`.
import { describe, expect, test } from 'vitest';
import { repairOf, runSaid } from '../src/launcher.ts';

describe('runSaid', () => {
  test('le détail du lanceur d’abord, tel quel', () => {
    expect(runSaid({ detail: ' AUTO-DIAGNOSTIC: POSTED HD-111111 fix=code ', sessionDetail: 'AUTO-DEV: READY HD-111111', reason: 'x' })).toBe('AUTO-DIAGNOSTIC: POSTED HD-111111 fix=code');
  });
  test('sans détail : la dernière ligne de la session, sans son marqueur', () => {
    expect(runSaid({ sessionDetail: 'AUTO-DEV: ABANDON HD-111111 — Le correctif est déjà en production.' })).toBe('Le correctif est déjà en production.');
    expect(runSaid({ sessionDetail: 'AUTO-DEV: ABANDON HD-111111 - rien à construire' })).toBe('rien à construire');
    expect(runSaid({ sessionDetail: 'La session s’est arrêtée sans verdict.' })).toBe('La session s’est arrêtée sans verdict.');
  });
  test('un marqueur seul ne dit rien : la raison, sinon rien', () => {
    expect(runSaid({ sessionDetail: 'AUTO-DEV: READY HD-111111', reason: 'processus arrêté sans verdict' })).toBe('processus arrêté sans verdict');
    expect(runSaid({ sessionDetail: 'AUTO-DEV: READY HD-111111' })).toBe('');
    expect(runSaid({})).toBe('');
  });
  test('borné à 600 caractères', () => {
    expect(runSaid({ reason: 'a'.repeat(900) })).toHaveLength(600);
  });
});

describe('repairOf', () => {
  test('issue, déclencheur et conclusion de la réparation', () => {
    expect(repairOf({ status: 'abandoned', reason: 'build en échec (code 1)', detail: 'le rouge vient de l’environnement', runDir: 'x' }))
      .toEqual({ outcome: 'abandoned', reason: 'build en échec (code 1)', detail: 'le rouge vient de l’environnement' });
    expect(repairOf({ sessionOutcome: 'ready' })).toEqual({ outcome: 'ready', reason: '', detail: '' });
  });
  test('null sans réparation', () => {
    for (const o of [null, undefined, 'abandoned', [], {}]) expect(repairOf(o)).toBeNull();
  });
});
