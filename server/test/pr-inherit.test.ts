// Pull request héritée à la passation de contexte (src/pr-inherit.ts, Dashboard.inheritPr) : la session neuve garde le
// badge de PR de celle qu'elle continue, tant que son propre transcript n'en lie pas.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import type { Config } from '../src/config.ts';
import type { Driver } from '../src/driver.ts';
import { cleanLink, inheritJson, KEEP_MS, parseInherit } from '../src/pr-inherit.ts';
import { Dashboard } from '../src/state.ts';

const NOW = 1_800_000_000_000;
const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222', C = '33333333-3333-4333-8333-333333333333';
const URL = 'https://example.com/depot/pull/42';

describe('fichier des PR héritées', () => {
  test('une PR lisible : numéro entier positif et/ou adresse http(s)', () => {
    expect(cleanLink(42, URL)).toEqual({ pr: 42, prUrl: URL });
    expect(cleanLink(null, URL)).toEqual({ pr: null, prUrl: URL });
    expect(cleanLink('42', 'javascript:alert(1)')).toBeNull();
    expect(cleanLink(0, null)).toBeNull();
    expect(cleanLink(4.2, 'https://example.com/a b')).toBeNull();
  });
  test('relu : entrées illisibles, d’un autre âge ou sous un identifiant douteux ignorées', () => {
    const m = parseInherit({ [A]: { pr: 42, prUrl: URL, at: NOW }, [B]: { pr: 'x', at: NOW }, [C]: { pr: 7, prUrl: null, at: NOW - KEEP_MS - 1 }, 'pas un id': { pr: 1, prUrl: null, at: NOW } }, NOW);
    expect([...m]).toEqual([[A, { pr: 42, prUrl: URL, at: NOW }]]);
    expect(parseInherit(null, NOW).size).toBe(0); expect(parseInherit([1], NOW).size).toBe(0);
    expect(parseInherit(JSON.parse(inheritJson(m)), NOW)).toEqual(m);
  });
});

describe('Dashboard.inheritPr', () => {
  const root = mkdtempSync(join(tmpdir(), 'sd-prh-'));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const proj = join(root, 'projects', 'C--code-depot');
  mkdirSync(proj, { recursive: true }); mkdirSync(join(root, 'state'), { recursive: true });
  const line = (o: Record<string, unknown>) => JSON.stringify(o) + '\n';
  const prLink = (n: number) => line({ type: 'pr-link', prNumber: n, prUrl: `https://example.com/depot/pull/${n}` });
  const board = () => new Dashboard({ claude: root, allowWrite: false, noBackground: true, suffix: '' } as unknown as Config, {} as Driver);

  test('la session neuve prend la PR de l’ancienne ; sa propre ligne pr-link l’emporte ensuite', () => {
    writeFileSync(join(proj, `${A}.jsonl`), line({ type: 'custom-title', customTitle: 'Chantier A' }) + prLink(42));
    writeFileSync(join(proj, `${B}.jsonl`), line({ type: 'custom-title', customTitle: 'Chantier A' }));
    const d = board();
    expect(d.meta(B)).toMatchObject({ pr: null, prUrl: null });   // déjà listée avant le report, comme dans une passation
    expect(d.inheritPr(A, B)).toBe(true);
    expect(d.meta(B)).toMatchObject({ pr: 42, prUrl: URL });
    // Un serveur redémarré (ou le serveur en lecture seule) relit la même chose.
    expect(board().meta(B)).toMatchObject({ pr: 42, prUrl: URL });
    // Deuxième passation : la PR héritée suit encore.
    writeFileSync(join(proj, `${C}.jsonl`), line({ type: 'custom-title', customTitle: 'Chantier A' }));
    expect(d.inheritPr(B, C)).toBe(true);
    expect(board().meta(C)).toMatchObject({ pr: 42 });
    // La session neuve ouvre sa propre PR : c'est elle qui compte.
    appendFileSync(join(proj, `${B}.jsonl`), prLink(57));
    expect(d.meta(B)).toMatchObject({ pr: 57, prUrl: 'https://example.com/depot/pull/57' });
    expect(board().meta(B)).toMatchObject({ pr: 57 });
  });

  test('ancienne session sans PR, ou identifiant douteux : rien de noté', () => {
    const d = board();
    const lone = '44444444-4444-4444-8444-444444444444', next = '55555555-5555-4555-8555-555555555555';
    writeFileSync(join(proj, `${lone}.jsonl`), line({ type: 'custom-title', customTitle: 'Sans PR' }));
    expect(d.inheritPr(lone, next)).toBe(false);
    expect(d.inheritPr(A, 'pas un id')).toBe(false);
    expect(d.prInherit.has(next)).toBe(false);
  });
});
