// Mandat de délégation (delegation.ts) : une session peut lancer seule jusqu'à 3 sessions filles, sous un mandat posé
// depuis la page. Et ce qu'en disent `sd delegation` (delegationLine) et la page (delegationLabel, extraite de app.js).
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { DELEGATION_MAX, DELEGATION_MAX_MS, delegationNotice, delegationRefusal, Delegations, delegationsKept } from '../src/delegation.ts';
import { delegationLine, parseArgs } from '../src/sd.ts';
import { pageSource } from './page-source.ts';

const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333', D = '44444444-4444-4444-8444-444444444444', E = '55555555-5555-4555-8555-555555555555';
const NOW = 1_800_000_000_000;
let dir = '';
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = ''; });
const fresh = () => new Delegations(join((dir = mkdtempSync(join(tmpdir(), 'sd-deleg-'))), 'd.json'));

describe('Delegations', () => {
  test('sans mandat : refusé ; posé : 3 places, puis épuisé', () => {
    const d = fresh();
    expect(delegationRefusal(d.get(A, NOW))).toMatch(/pas de mandat|no delegation/);
    d.set(A, true, NOW);
    for (const c of [B, C, D]) { expect(delegationRefusal(d.get(A, NOW))).toBeNull(); d.use(A, c, NOW); }
    expect(delegationRefusal(d.get(A, NOW))).toMatch(/épuisé|used up/);
    expect(d.view(NOW)).toEqual({ [A]: { max: DELEGATION_MAX, used: 3 } });
  });
  test('recocher ne rouvre pas les places ; la même fille ne compte qu’une fois', () => {
    const d = fresh(); d.set(A, true, NOW); d.use(A, B, NOW); d.use(A, B, NOW);
    expect(d.view(NOW)[A]!.used).toBe(1);
    d.set(A, false, NOW); expect(d.view(NOW)).toEqual({});
    d.set(A, true, NOW + 1); expect(d.view(NOW + 1)[A]!.used).toBe(0);   // retiré puis reposé : un mandat neuf
    d.use(A, B, NOW + 1); d.set(A, true, NOW + 2); expect(d.view(NOW + 2)[A]!.used).toBe(1);   // reposé sans retrait : gardé
  });
  test('passation : la session neuve reprend le mandat ; au bout de 7 jours il tombe', () => {
    const d = fresh(); d.set(A, true, NOW); d.use(A, B, NOW);
    d.move(A, E, NOW);
    expect(d.view(NOW)).toEqual({ [E]: { max: 3, used: 1 } });
    expect(d.get(E, NOW + DELEGATION_MAX_MS + 1)).toBeUndefined();
  });
  test('fichier relu : forme contrôlée', () => {
    const m = delegationsKept({ [A]: { at: NOW, max: 99, children: [B, 'x'] }, nope: { at: NOW }, [C]: { at: NOW - DELEGATION_MAX_MS - 1 } }, NOW);
    expect([...m]).toEqual([[A, { at: NOW, max: DELEGATION_MAX, children: [B] }]]);
  });
  test('le message tapé dans la session dit comment s’en servir', () => {
    expect(delegationNotice(3)).toMatch(/--delegated/);
  });
});

describe('sd : --delegated et sd delegation', () => {
  test('--delegated implique --report, avec new seulement', () => {
    const a = parseArgs(['new', '.', 'faire', 'x', '--delegated']);
    expect(typeof a === 'object' && a.delegated && a.report).toBe(true);
    expect(parseArgs(['send', 'abcd', 'x', '--delegated'])).toMatch(/--delegated/);
    expect(typeof parseArgs(['delegation'])).toBe('object');
  });
  test('delegationLine : rien, des places, épuisé', () => {
    expect(delegationLine(undefined)).toMatch(/No delegation mandate/);
    expect(delegationLine({ max: 3, used: 1 })).toMatch(/1 of 3 .* 2 left/);
    expect(delegationLine({ max: 3, used: 3 })).toMatch(/used up/);
  });
});

describe('page : la case du mandat dans la barre d’actions', () => {
  const js = pageSource().replace(/\r\n/g, '\n');
  const grab = (re: RegExp): string => { const m = js.match(re); if (!m) throw new Error('introuvable'); return m[0]; };
  const src = grab(/\nconst WRITE_ACTIONS = .*\n/) + grab(/\nfunction actionsFor\([^)]*\) \{[\s\S]*?\n\}\n/);
  const actionsFor = new Function('const T = (fr, en) => fr;' + src + '\nreturn actionsFor;')() as (it: object, c?: object) => { id: string; label: string }[];
  const label = (d: unknown) => actionsFor({ kind: 'open', key: 'k', status: 'idle', state: 'idle' }, { delegation: d }).find((a) => a.id === 'delegation')!.label;
  test('non, oui avec le compte, épuisé', () => {
    expect(label(null)).toMatch(/non$/);
    expect(label({ max: 3, used: 1 })).toMatch(/oui \(1\/3\)/);
    expect(label({ max: 3, used: 3 })).toMatch(/épuisé/);
  });
});
