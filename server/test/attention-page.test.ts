// Page : les points d'attention d'une session (ses points déclarés, parmi `it.points` : caveatsOf) — leurs lignes dans le bloc des points du détail
// (attentionRows) et ce qu'ils comptent dans « En attente » (waitCount). Fonctions pures, découpées dans page/app.js.
// La pastille, commune avec les points restés ouverts, est testée dans points-page.test.ts (pointsPill).
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const js = readFileSync(join(import.meta.dirname, '..', '..', 'page', 'app.js'), 'utf8').replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
const cut = (name: string): string => { const m = new RegExp(`\\nfunction ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js); if (!m) throw new Error(`${name} introuvable dans la page`); return m[0]; };
type Row = { id: string; def: boolean; open: boolean; text: string; ticket: string; label: string; state: string; acts: string[] };
const page = new Function(`const T = (fr) => fr;${cut('caveatsOf')}${cut('attentionRows')}${cut('waitCount')}; return { caveatsOf, attentionRows, waitCount };`)() as {
  caveatsOf: (points: unknown) => { id: string; kind: string; text: string; ticket: string; ack: { how: string } | null }[];
  attentionRows: (points: unknown) => Row[];
  waitCount: (w: Record<string, unknown>) => number;
};
const note = (id: string, text: string, o: Record<string, unknown> = {}) => ({ id, kind: 'note', text, ticket: null, at: 1000, ack: null, ...o });
const def = (id: string, text: string, o: Record<string, unknown> = {}) => note(id, text, { kind: 'default', ...o });
const seen = { at: 2000, how: 'seen' }, confirmed = { at: 2000, how: 'confirmed' };

describe('les points déclarés, parmi les points de la session', () => {
  test('ni les points restés ouverts, ni ce qui ne se lit pas ; `state` devient le geste déjà fait', () => {
    expect(page.caveatsOf([{ id: 'a', text: 'à reprendre', wait: '' }, { id: 'b', kind: 'note', text: 'une limite', ticket: 'HD-111111' }, { id: 'c', kind: 'default', text: 'option A', state: 'confirmed' },
      { id: 'd', kind: 'note', text: 'vu', state: 'seen' }, null, { id: 'e', kind: 'note' }, { id: 'f', kind: 'todo', text: 'à reprendre aussi' }])).toEqual([
      { id: 'b', kind: 'note', text: 'une limite', ticket: 'HD-111111', since: 0, ack: null },
      { id: 'c', kind: 'default', text: 'option A', ticket: '', since: 0, ack: { how: 'confirmed' } },
      { id: 'd', kind: 'note', text: 'vu', ticket: '', since: 0, ack: { how: 'seen' } },
    ]);
    for (const v of [null, undefined, 'x', {}]) expect(page.caveatsOf(v)).toEqual([]);
  });
  test('de là aux lignes du bloc', () => {
    const rows = page.attentionRows(page.caveatsOf([{ id: 'c', kind: 'default', text: 'option A', state: 'confirmed' }, { id: 'b', kind: 'note', text: 'une limite' }]));
    expect(rows.map((r) => [r.id, r.open, r.state])).toEqual([['b', true, ''], ['c', false, 'choix confirmé']]);
  });
});

describe('les lignes du bloc', () => {
  test('les points à voir d\'abord, chacun avec ce qu\'on peut en faire', () => {
    const rows = page.attentionRows([note('1', 'vu', { ack: seen }), note('2', 'une limite', { ticket: 'HD-111111' }), def('3', 'option A'), def('4', 'option B', { ack: confirmed })]);
    expect(rows.map((r) => r.id)).toEqual(['2', '3', '1', '4']);
    expect(rows[0]).toMatchObject({ def: false, open: true, label: 'À savoir', ticket: 'HD-111111', state: '', acts: ['seen'] });
    expect(rows[1]).toMatchObject({ def: true, open: true, label: 'Choix par défaut', acts: ['confirmed', 'ask'] });
    expect(rows[2]).toMatchObject({ open: false, state: 'vu', acts: [] });
    expect(rows[3]).toMatchObject({ open: false, state: 'choix confirmé', acts: [] });
  });
  test('rien de lisible : aucune ligne', () => {
    for (const v of [[], null, undefined, [null, { id: '1' }]]) expect(page.attentionRows(v)).toEqual([]);
  });
});

describe('compte de la section « En attente »', () => {
  test('un point pas encore vu compte, un point vu non', () => {
    expect(page.waitCount({ att: [note('1', 'une limite'), def('2', 'option A'), note('3', 'vu', { ack: seen })] })).toBe(2);
    expect(page.waitCount({ queued: [{ text: 'a' }], att: [note('1', 'une limite')] })).toBe(2);
    expect(page.waitCount({ att: null })).toBe(0);
  });
  test('les points restés ouverts comptent aussi : c\'est le même bloc', () => {
    expect(page.waitCount({ pts: [{ id: 'a', text: 'à reprendre' }], att: [note('1', 'une limite'), note('2', 'vu', { ack: seen })] })).toBe(2);
    expect(page.waitCount({ pts: null })).toBe(0);
  });
});
