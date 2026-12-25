// Détail d'une demande du lanceur : le parcours (colonne de droite) — ses lignes, ce qui est replié, et le filtre
// de la chronologie quand il est à l'écran. Fonctions PURES de la page, extraites du fichier servi.
import { describe, expect, test } from 'vitest';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');
function grab(name: string): string {
  const m = js.match(new RegExp('\\nfunction ' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n'));
  if (!m) throw new Error(name + ' introuvable dans la page');
  return m[0];
}
type Row = { kind: string; at: number; dir?: string; phase?: string; on?: boolean; running?: boolean; minutes?: number | null; cost?: number | null; gapMin: number; given?: { order: string } };
type Fns = {
  requestTimeline: (runs: unknown[] | null, given: unknown[] | null, exchanges: unknown[] | null, now: number) => unknown[];
  railRows: (events: unknown[] | null, shown: string | null, all: boolean, limit: number) => { rows: Row[]; more: number };
  tlPick: (stored: string | null, rail: boolean, msgs: number) => string;
};
const fns = new Function('const TL_GAP_MS = 30 * 60000;\n' + ['requestTimeline', 'railRows', 'tlPick'].map(grab).join('\n') + '\nreturn { requestTimeline, railRows, tlPick };')() as Fns;

const NOW = Date.UTC(2026, 10, 25, 9, 0, 0), MIN = 60000, HOUR = 60 * MIN;
const runs = [
  { dir: 'a', at: NOW - 9 * HOUR, phase: 'diagnostic', minutes: 4.4, costUsd: 4.01, hd: 'HD-111111' },
  { dir: 'b', at: NOW - 2 * HOUR, phase: 'dev', minutes: 8, costUsd: 1.91 },
  { dir: 'c', at: NOW - 10 * MIN, phase: 'relecture', running: true },
];
const given = [{ at: NOW - 2 * HOUR - 5 * MIN, order: 'review', src: 'page' }, { at: NOW - 3 * HOUR, order: 'merge', src: 'run' }];
const exchanges = [{ id: 7, date: '2026-11-25T07:30:00Z', author: 'alex@example.com', text: 'merci' }];

describe('railRows : le parcours d’une demande', () => {
  test('runs et réponses données d’ici, le plus récent d’abord ; les échanges n’y sont pas', () => {
    const { rows, more } = fns.railRows(fns.requestTimeline(runs, given, exchanges, NOW), 'b', false, 8);
    expect(more).toBe(0);
    expect(rows.map((r) => r.kind + ':' + (r.phase ?? r.given?.order))).toEqual(['run:relecture', 'run:dev', 'given:review', 'run:diagnostic']);
    expect(rows[0]).toMatchObject({ dir: 'c', running: true, on: false, minutes: null, cost: null });
    expect(rows[1]).toMatchObject({ dir: 'b', running: false, on: true, minutes: 8, cost: 1.91, at: NOW - 2 * HOUR });
    // Durée arrondie à la minute.
    expect(rows[3]).toMatchObject({ minutes: 4, cost: 4.01 });
  });
  test('l’attente entre deux lignes, en minutes, quand elle est longue', () => {
    const { rows } = fns.railRows(fns.requestTimeline(runs, [], [], NOW), 'c', false, 8);
    // Du diagnostic (fini à −9 h + 4,4 min) au dev (−2 h), puis du dev (fini à −1 h 52) à la relecture (−10 min).
    expect(rows.map((r) => [r.phase, r.gapMin])).toEqual([['relecture', 102], ['dev', 416], ['diagnostic', 0]]);
  });
  test('longue histoire : les plus récentes, le reste replié — jamais le run affiché', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ dir: 'r' + i, at: NOW - (12 - i) * HOUR, phase: 'dev', minutes: 5 }));
    const ev = fns.requestTimeline(many, [], [], NOW);
    const top = fns.railRows(ev, 'r11', false, 8);
    expect([top.rows.length, top.more]).toEqual([8, 4]);
    expect(top.rows[0]).toMatchObject({ dir: 'r11', on: true });
    // Run affiché plus ancien que la limite : la liste s'allonge jusqu'à lui.
    const old = fns.railRows(ev, 'r1', false, 8);
    expect([old.rows.length, old.more]).toEqual([11, 1]);
    expect(old.rows[10]).toMatchObject({ dir: 'r1', on: true });
    // Tout déplié.
    expect(fns.railRows(ev, 'r11', true, 8)).toMatchObject({ more: 0, rows: { length: 12 } });
  });
  test('rien à montrer : aucune ligne', () => {
    expect(fns.railRows(null, null, false, 8)).toEqual({ rows: [], more: 0 });
    expect(fns.railRows(fns.requestTimeline([], [], exchanges, NOW), 'a', false, 8)).toEqual({ rows: [], more: 0 });
  });
});

describe('tlPick : le filtre de la chronologie', () => {
  test('sans choix gardé : les échanges quand le parcours porte les runs, tout sinon', () => {
    expect(fns.tlPick(null, true, 3)).toBe('msg');
    expect(fns.tlPick(null, false, 3)).toBe('all');
    // Aucun échange : la chronologie ne se vide pas.
    expect(fns.tlPick(null, true, 0)).toBe('all');
  });
  test('le choix que le navigateur garde l’emporte, parcours ou non', () => {
    for (const k of ['all', 'run', 'given', 'msg']) { expect(fns.tlPick(k, true, 3)).toBe(k); expect(fns.tlPick(k, false, 0)).toBe(k); }
  });
});
