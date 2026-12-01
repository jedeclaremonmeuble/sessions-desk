// Pourquoi une livraison a été refusée (refusal-cause.ts) : l'étape en échec du journal d'étapes, le journal qui la
// raconte, et ce que dit sa FIN — une panne de la machine (la PR n'y est pour rien) ou des erreurs à lire.
import { describe, expect, test } from 'vitest';
import { failedStep, logCause, refusalCause } from '../src/refusal-cause.ts';

const steps = (...s: Record<string, unknown>[]) => ({ kind: 'delivery', outcome: 'refused', steps: s });
const KO = { key: 'check-backend', title: 'Contrôles backend (build, tests)', status: 'ko', detail: 'build de TestSuites en échec (code 1)' };

describe('failedStep', () => {
  test('l’étape en échec et son journal : check-backend → checks-backend.log', () => {
    expect(failedStep(steps({ key: 'pr', status: 'ok' }, KO, { key: 'merge', status: 'skipped' }), ['steps.json', 'checks-backend.log']))
      .toEqual({ step: 'Contrôles backend (build, tests)', detail: 'build de TestSuites en échec (code 1)', log: 'checks-backend.log' });
  });
  test('sans journal pour l’étape : log null ; sans étape en échec ou forme inattendue : null', () => {
    expect(failedStep(steps(KO), ['steps.json'])!.log).toBeNull();
    expect(failedStep(steps({ key: 'pr', status: 'ok' }), [])).toBeNull();
    expect(failedStep(null, [])).toBeNull();
    expect(failedStep({ steps: 'x' }, [])).toBeNull();
  });
});

describe('logCause', () => {
  const DISK = [
    'C:\\a\\b\\c\\d\\Dal\\Generated\\Client.cs(414,19): warning CS8618: Le propriété « Ville » non-nullable…',
    'CSC : error CS0041: Erreur inattendue lors de l’écriture des informations de débogage -- \'Espace insuffisant sur le disque.\' [C:\\a\\b\\c\\Helpers\\Helpers.csproj]',
    'C:\\Program Files\\dotnet\\sdk\\10.0.400\\Microsoft.Common.CurrentVersion.targets(5490,5): error MSB3027: Impossible de copier "x.sql". Échec. [C:\\a\\b\\Api\\Api.csproj]',
    'C:\\Program Files\\dotnet\\sdk\\10.0.400\\Microsoft.Common.CurrentVersion.targets(5490,5): error MSB3027: Impossible de copier "x.sql". Échec. [C:\\a\\b\\Api\\Api.csproj]',
    '    160 Avertissement(s)', '    6 Erreur(s)', '[exit 1]',
  ];
  test('disque plein : panne de la machine, même quand des copies échouent aussi (MSB3027)', () => {
    expect(logCause(DISK).machine).toBe('disk');
    for (const l of ['No space left on device', 'There is not enough space on the disk.', 'ENOSPC: write']) expect(logCause([l]).machine).toBe('disk');
  });
  test('les autres pannes de la machine', () => {
    expect(logCause(['System.OutOfMemoryException: x']).machine).toBe('memory');
    expect(logCause(['The process cannot access the file because it is being used by another process.']).machine).toBe('locked');
    expect(logCause(['error NU1301: Unable to load the service index for source https://example.com/v3/index.json']).machine).toBe('network');
  });
  test('erreur du code : aucune panne reconnue, les lignes d’erreur seules', () => {
    const c = logCause(['Build started', 'C:\\a\\b\\c\\d\\Clients\\Service.cs(12,5): error CS1002: ; attendu [C:\\a\\b\\Domain\\Domain.csproj]', '    0 Erreur(s)']);
    expect(c).toEqual({ machine: null, errors: ['Service.cs(12,5): error CS1002: ; attendu'] });
  });
  test('erreurs sans doublon, sans avertissements ni compteurs, projet retiré, 6 au plus (les dernières)', () => {
    const c = logCause(DISK);
    expect(c.errors).toHaveLength(2);
    expect(c.errors.every((e) => !/warning|Avertissement|\.csproj\]/.test(e))).toBe(true);
    expect(logCause(Array.from({ length: 9 }, (_, i) => `error E${i}: x`)).errors).toEqual(['error E3: x', 'error E4: x', 'error E5: x', 'error E6: x', 'error E7: x', 'error E8: x']);
  });
});

describe('refusalCause', () => {
  test('lit la fin du journal de l’étape en échec, et lui seul', () => {
    const asked: string[] = [];
    const c = refusalCause(steps(KO), ['checks-backend.log', 'steps.json'], (log) => { asked.push(log); return ['error MSB3021: Espace insuffisant sur le disque.']; });
    expect(asked).toEqual(['checks-backend.log']);
    expect(c).toMatchObject({ step: 'Contrôles backend (build, tests)', log: 'checks-backend.log', machine: 'disk' });
  });
  test('sans journal : la cause est l’étape seule', () => {
    expect(refusalCause(steps(KO), ['steps.json'], () => { throw new Error('ne doit pas lire'); })).toMatchObject({ log: null, machine: null, errors: [] });
  });
});
