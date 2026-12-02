// Toutes les pull requests d'une session (session-prs.ts) : la liste que le transcript lie, ce que le cache en garde,
// ce que la page en reçoit et en montre (otherPrList, extraite du fichier servi).
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { packMeta, parseMeta } from '../src/meta-store.ts';
import { cleanPrs, mergePrs, otherPrs, prLinkOf, PRS_MAX, scanPrLinks } from '../src/session-prs.ts';
import type { Meta } from '../src/state.ts';
import { pageSource } from './page-source.ts';

const U = (n: number): string => `https://github.com/acme/app/pull/${n}`;
const P = (n: number): { pr: number; url: string } => ({ pr: n, url: U(n) });
const line = (n: number): string => JSON.stringify({ type: 'pr-link', sessionId: 's', prNumber: n, prUrl: U(n) });

describe('pull requests d’une session', () => {
  test('ligne pr-link : numéro et adresse ; toute autre ligne, ou une ligne mal formée : rien', () => {
    expect(prLinkOf(line(12))).toEqual(P(12));
    expect(prLinkOf('{"type":"ai-title","prNumber":12,"prUrl":"' + U(12) + '"}')).toBeNull();
    expect(prLinkOf('{"type":"pr-link","prNumber":"12","prUrl":"' + U(12) + '"}')).toBeNull();
    expect(prLinkOf('{"type":"pr-link","prNumber":12,"prUrl":"javascript:alert(1)"}')).toBeNull();
    expect(prLinkOf('{"type":"pr-link","prNumber":12')).toBeNull();
  });
  test('la liste se complète : une pull request revue passe en dernier, sans doublon, les plus récentes gardées', () => {
    expect(mergePrs([P(1), P(2)], [P(3)])).toEqual([P(1), P(2), P(3)]);
    expect(mergePrs([P(1), P(2), P(3)], [P(1), P(1)])).toEqual([P(2), P(3), P(1)]);
    const many = Array.from({ length: PRS_MAX + 5 }, (_, i) => P(i + 1));
    expect(mergePrs([], many)).toHaveLength(PRS_MAX);
    expect(mergePrs([], many).at(-1)).toEqual(P(PRS_MAX + 5));
  });
  test('lecture entière d’un transcript ; un fichier absent : null', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sd-prs-'));
    try {
      const f = join(dir, 't.jsonl');
      writeFileSync(f, [line(1), '{"type":"user"}', line(1), line(2), 'ligne cassée', line(1), line(3), ''].join('\n'), 'utf8');
      expect(await scanPrLinks(f)).toEqual([P(2), P(1), P(3)]);
      expect(await scanPrLinks(join(dir, 'absent.jsonl'))).toBeNull();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  test('le cache garde la liste et ne croit pas une entrée mal formée', () => {
    expect(cleanPrs([P(1), { pr: 'x', url: U(2) }, null, P(1), P(3)])).toEqual([P(1), P(3)]);
    expect(cleanPrs('rien')).toEqual([]);
    const m: Meta = { path: 'p/a.jsonl', len: 120, title: 'Titre', pr: 3, prUrl: U(3), cwd: null, reply: null, tokens: null, model: null, wt: null, recette: false, queued: [], quiet: null, createdAt: null, prs: [P(1), P(3)], prsFull: true };
    expect(parseMeta(packMeta(new Map([['a', m]]), 's1'), 's1').get('a')).toMatchObject({ prs: [P(1), P(3)], prsFull: true });
    const { prs: _prs, prsFull: _full, ...none } = m;
    const bare = parseMeta(packMeta(new Map<string, Meta>([['a', none]]), 's1'), 's1').get('a')!;
    expect('prs' in bare || 'prsFull' in bare).toBe(false);
  });
  test('pour la page : les autres que la courante, la plus récente d’abord, avec l’état connu', () => {
    const state = (u: string): string | null => (u === U(1) ? 'MERGED' : null);
    expect(otherPrs([P(1), P(2), P(3)], U(3), state)).toEqual([{ pr: 2, url: U(2) }, { pr: 1, url: U(1), state: 'MERGED' }]);
    expect(otherPrs([P(3)], U(3), state)).toEqual([]);
    expect(otherPrs(undefined, null, state)).toEqual([]);
  });
});

describe('pull requests d’une session dans la page', () => {
  const js = pageSource().replace(/\r\n/g, '\n');
  const m = js.match(/\nfunction otherPrList\([^)]*\) \{[\s\S]*?\n\}\n/);
  if (!m) throw new Error('otherPrList introuvable dans la page');
  const otherPrList = new Function(m[0] + '\nreturn otherPrList;')() as (it: unknown, max: number) => { shown: { pr: number }[]; more: number };
  test('sans la courante ni doublon ni adresse hors GitHub ; le surplus est compté', () => {
    const it = { prUrl: U(3), prs: [P(3), P(2), P(2), { pr: 9, url: 'https://example.com/pull/9' }, null, P(1)] };
    expect(otherPrList(it, 8)).toEqual({ shown: [P(2), P(1)], more: 0 });
    expect(otherPrList(it, 1)).toEqual({ shown: [P(2)], more: 1 });
    expect(otherPrList({ prUrl: U(3) }, 8)).toEqual({ shown: [], more: 0 });
    expect(otherPrList(null, 8)).toEqual({ shown: [], more: 0 });
  });
});
