// Page : les points d'attention d'une session (état `attention`) — ce que la ligne et la tuile signalent
// (attentionTag) et les lignes du bloc du détail (attentionRows). Fonctions pures, découpées dans page/app.js.
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const js = readFileSync(join(import.meta.dirname, '..', '..', 'page', 'app.js'), 'utf8').replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
const cut = (name: string): string => { const m = new RegExp(`\\nfunction ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js); if (!m) throw new Error(`${name} introuvable dans la page`); return m[0]; };
type Tag = { level: string; text: string; tip: string } | null;
type Row = { id: string; def: boolean; open: boolean; text: string; ticket: string; label: string; state: string; acts: string[] };
const page = new Function(`const T = (fr) => fr;${cut('attentionTag')}${cut('attentionRows')}${cut('waitCount')}; return { attentionTag, attentionRows, waitCount };`)() as {
  attentionTag: (points: unknown) => Tag;
  attentionRows: (points: unknown) => Row[];
  waitCount: (w: Record<string, unknown>) => number;
};
const note = (id: string, text: string, o: Record<string, unknown> = {}) => ({ id, kind: 'note', text, ticket: null, at: 1000, ack: null, ...o });
const def = (id: string, text: string, o: Record<string, unknown> = {}) => note(id, text, { kind: 'default', ...o });
const seen = { at: 2000, how: 'seen' }, confirmed = { at: 2000, how: 'confirmed' };

describe('ce que la ligne signale', () => {
  test('les points pas encore vus, comptés', () => {
    expect(page.attentionTag([note('1', 'une limite')])).toMatchObject({ level: 'pending', text: '1 point d’attention' });
    expect(page.attentionTag([note('1', 'une limite'), note('2', 'un coût'), note('3', 'déjà vu', { ack: seen })])).toMatchObject({ level: 'pending', text: '2 points d’attention' });
  });
  test('un choix par défaut pèse plus qu\'une réserve', () => {
    expect(page.attentionTag([def('1', 'option A')])).toMatchObject({ level: 'ko', text: '1 choix par défaut' });
    expect(page.attentionTag([def('1', 'option A'), def('2', 'option B')])).toMatchObject({ level: 'ko', text: '2 choix par défaut' });
    expect(page.attentionTag([def('1', 'option A'), note('2', 'une limite')])).toMatchObject({ level: 'ko', text: '2 points d’attention' });
    expect(page.attentionTag([def('1', 'option A', { ack: confirmed }), note('2', 'une limite')])).toMatchObject({ level: 'pending' });
  });
  test('l\'infobulle dit chaque point à voir', () => {
    expect(page.attentionTag([def('1', 'option A'), note('2', 'une limite'), note('3', 'vu', { ack: seen })])!.tip).toBe('Choix par défaut : option A\nÀ savoir : une limite');
  });
  test('tout est vu, ou rien n\'est déclaré : rien', () => {
    expect(page.attentionTag([note('1', 'une limite', { ack: seen })])).toBeNull();
    for (const v of [[], null, undefined, {}, [null]]) expect(page.attentionTag(v)).toBeNull();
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
});
