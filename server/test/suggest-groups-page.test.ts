// Page : suggestGroups (propositions en attente, lancées d'un clic dans plusieurs sessions), extraite de app.js.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { PAGE_DIR } from './helpers.ts';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
const m = /\nfunction suggestGroups\(items, write\) \{[\s\S]*?\n\}\n/.exec(js);
if (!m) throw new Error('suggestGroups introuvable dans la page');
const suggestGroups = new Function(`${m[0]}; return suggestGroups;`)() as (items: unknown[], write: boolean) => { key: string; label: string; items: { key: string }[] }[];

const it = (key: string, suggestion: unknown, o: Record<string, unknown> = {}) => ({ key, kind: 'open', status: 'idle', headless: false, suggestion, ...o });

const ms = /\nfunction suggestSends\(rows\) \{[\s\S]*?\n\}\n/.exec(js);
if (!ms) throw new Error('suggestSends introuvable dans la page');
const suggestSends = new Function(`${ms[0]}; return suggestSends;`)() as (rows: unknown) => { it: { key: string }; text: string; edited: boolean; body: Record<string, unknown> }[];

describe('suggestSends', () => {
  const a = it('a', 'go merge #12'), b = it('b', 'purge le worktree'), c = it('c', 'continue');
  test('texte laissé tel quel : la proposition, revérifiée à l’écran par le serveur', () => {
    expect(suggestSends([{ it: a, text: ' go merge #12 ', on: true }])).toEqual([{ it: a, text: 'go merge #12', edited: false, body: { text: 'go merge #12', suggestion: true } }]);
  });
  test('texte corrigé : tapé comme un message, sans la marque de proposition', () => {
    expect(suggestSends([{ it: b, text: 'purge le worktree et la branche', on: true }])).toEqual([{ it: b, text: 'purge le worktree et la branche', edited: true, body: { text: 'purge le worktree et la branche' } }]);
  });
  test('décochée ou vidée : laissée de côté ; boîte annulée : rien', () => {
    expect(suggestSends([{ it: a, text: 'go merge #12', on: false }, { it: b, text: '   ', on: true }, { it: c, text: 'continue', on: true }]).map((s) => s.it.key)).toEqual(['c']);
    expect(suggestSends(null)).toEqual([]);
  });
});

describe('suggestGroups', () => {
  test('même proposition aux numéros près : un seul groupe, le plus fourni d’abord', () => {
    const g = suggestGroups([it('a', 'go merge #12'), it('b', 'purge le worktree'), it('c', 'Go merge #13')], true);
    expect(g.map((x) => [x.label, x.items.map((i) => i.key)])).toEqual([['go merge ##', ['a', 'c']], ['purge le worktree', ['b']]]);
  });
  test('groupe d’une seule session : son texte tel quel', () => {
    expect(suggestGroups([it('a', 'Go lot 3')], true)[0]!.label).toBe('Go lot 3');
  });
  test('seulement les sessions de ce poste, au repos, avec une proposition', () => {
    const items = [it('a', null), it('b', '  '), it('c', 'x', { status: 'busy' }), it('d', 'x', { status: 'waiting' }), it('e', 'x', { headless: true }),
      it('f', 'x', { machine: 'autre-poste' }), it('g', 'x', { kind: 'closed' }), it('h', 'x', { status: 'shell' })];
    expect(suggestGroups(items, true).flatMap((g) => g.items.map((i) => i.key))).toEqual(['h']);
  });
  test('lecture seule : rien', () => {
    expect(suggestGroups([it('a', 'go merge')], false)).toEqual([]);
  });
});
