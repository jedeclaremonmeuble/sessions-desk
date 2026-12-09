// Page : l'écran « Environnements de test » (envSlots, envSignal, envWeekText — PURES, extraites de environments.js et
// exécutées seules).
import { describe, expect, test } from 'vitest';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
const cut = (re: RegExp, name: string): string => { const m = re.exec(js); if (!m) throw new Error(`${name} introuvable dans la page`); return m[0]; };
const T = 'const T = (fr, en) => fr;';
const ago = cut(/\nconst ago = .*\n/, 'ago');
const slotsSrc = cut(/\nfunction envSlots\(ev, sessions, now\) \{[\s\S]*?\n\}\n/, 'envSlots');
interface Row { slot: string; env: { name: string } | null; sessions: { key: string; title: string }[]; pr: { state: string; n: number | null } | null; hints: string[] }
interface View { total: number | null; used: number; extra: number; free: number | null; level: string; rows: Row[]; soon: number; freeable: number }
const envSlots = new Function(`${slotsSrc}; return envSlots;`)() as (ev: unknown, sessions: unknown, now: number) => View;
const envSignal = new Function(`${T}${slotsSrc}${cut(/\nfunction envSignal\(ev, now\) \{[\s\S]*?\n\}\n/, 'envSignal')}; return envSignal;`)() as (ev: unknown, now: number) => { big: string; level: string; stale: boolean; tip: string } | null;
const envWeekText = new Function(`${T}${ago}${cut(/\nfunction envWeekText\(week, total, now\) \{[\s\S]*?\n\}\n/, 'envWeekText')}; return envWeekText;`)() as (week: unknown, total: number | null, now: number) => string;

const NOW = Date.UTC(2026, 10, 20, 14, 0); const H = 3600e3, D = 24 * H;
const env = (slot: string, o: Record<string, unknown> = {}) => ({ name: 'br-' + slot, branch: 'feat/' + slot, slot, owner: 'alex', expiresAt: NOW + 3 * D, links: [], info: [], ...o });
const ev = (list: unknown[], o: Record<string, unknown> = {}) => ({ at: NOW, error: false, list, uses: [], slots: 3, canRelease: true, releases: {}, week: null, ...o });
const ses = (id: string, branch: string, o: Record<string, unknown> = {}) => ({ key: id, sessionId: id, kind: 'open', title: 'Session ' + id, git: { branch }, ...o });

describe('emplacements de l\'écran', () => {
  test('un rang par emplacement, les libres compris, dans l\'ordre', () => {
    const v = envSlots(ev([env('3'), env('1')]), [], NOW);
    expect(v).toMatchObject({ total: 3, used: 2, free: 1, level: 'last' });
    expect(v.rows.map((r) => [r.slot, r.env && r.env.name])).toEqual([['1', 'br-1'], ['2', null], ['3', 'br-3']]);
  });
  test('tous pris : plein ; de la marge : rien à dire', () => {
    expect(envSlots(ev([env('1'), env('2'), env('3')]), [], NOW)).toMatchObject({ free: 0, level: 'full' });
    expect(envSlots(ev([env('1')]), [], NOW)).toMatchObject({ free: 2, level: 'ok' });
  });
  test('hors de la plage, sans emplacement ou en double : montré après les emplacements, jamais perdu', () => {
    const v = envSlots(ev([env('1'), env('9'), env('', { name: 'sans' }), env('1', { name: 'doublon' })]), [], NOW);
    expect(v.rows.map((r) => r.env && r.env.name)).toEqual(['br-1', null, null, 'br-9', 'sans', 'doublon']);
    expect(v).toMatchObject({ used: 1, extra: 3, free: 2, level: 'ok' });
  });
  test('un environnement de plus que d\'emplacements (un qui se démonte, le suivant déjà monté) : plein, jamais « 4/3 »', () => {
    const v = envSlots(ev([env('1'), env('2'), env('3'), env('2', { name: 'ancien' })]), [], NOW);
    expect(v).toMatchObject({ used: 3, extra: 1, free: 0, level: 'full' });
    expect(envSignal(ev([env('1'), env('2'), env('3'), env('2', { name: 'ancien' })]), NOW)!.big).toBe('3/3');
  });
  test('la pull request dite par le relevé compte, faute de session de ce poste sur la branche ; celle d\'une session l\'emporte', () => {
    const list = [env('1', { pr: { state: 'MERGED', number: 21, url: 'https://example.com/pull/21', at: NOW - D } }), env('2', { pr: { state: 'OPEN', number: 22, url: '', at: null } }), env('3', { pr: { state: 'MERGED', number: 23, url: '', at: null } })];
    const v = envSlots(ev(list), [ses('s3', 'feat/3', { pr: 33, prInfo: { state: 'OPEN' } })], NOW);
    expect(v.rows[0]!.pr).toEqual({ state: 'MERGED', n: 21, url: 'https://example.com/pull/21', at: NOW - D });
    expect(v.rows.map((r) => r.hints)).toEqual([['merged', 'idle'], ['idle'], []]);
    expect(v.rows[2]!.pr).toMatchObject({ state: 'OPEN', n: 33 });
    expect(v.freeable).toBe(1);
  });
  test('sans nombre d\'emplacements : un rang par environnement, par emplacement croissant, ni libre ni « plein »', () => {
    const v = envSlots(ev([env('10'), env('2'), env('', { name: 'sans' })], { slots: null }), [], NOW);
    expect(v).toMatchObject({ total: null, free: null, level: '' });
    expect(v.rows.map((r) => r.env!.name)).toEqual(['br-2', 'br-10', 'sans']);
  });
  test('sessions ouvertes de ce poste : par la branche ou par la déclaration', () => {
    const uses = [{ session: 's3', slot: '2', environment: '' }, { session: 's4', slot: '', environment: 'br-1' }];
    const v = envSlots(ev([env('1'), env('2')], { uses }), [ses('s1', 'feat/1'), ses('s2', 'feat/1', { kind: 'closed' }), ses('s3', 'autre'), ses('s4', 'autre'), ses('s5', 'feat/2', { machine: 'autre-poste' })], NOW);
    expect(v.rows[0]!.sessions.map((s) => s.key)).toEqual(['s1', 's4']);
    expect(v.rows[1]!.sessions.map((s) => s.key)).toEqual(['s3']);
  });
  test('ce qui laisse penser qu\'il peut être libéré : échéance passée, PR mergée ou fermée, aucune session ouverte', () => {
    const list = [env('1', { expiresAt: NOW - H }), env('2'), env('3')];
    const v = envSlots(ev(list), [ses('s1', 'feat/1'), ses('s2', 'feat/2', { kind: 'closed', pr: 12, prUrl: 'https://example.com/pull/12', prInfo: { state: 'MERGED' } }), ses('s3', 'feat/3', { pr: 13, prInfo: { state: 'OPEN' } })], NOW);
    expect(v.rows.map((r) => r.hints)).toEqual([['expired'], ['merged', 'idle'], []]);
    expect(v.rows[1]!.pr).toEqual({ state: 'MERGED', n: 12, url: 'https://example.com/pull/12' });
    expect(v.freeable).toBe(2);
  });
  test('une PR ouverte sur la branche l\'emporte sur une ancienne mergée (lot suivant sur la même branche)', () => {
    const v = envSlots(ev([env('1')]), [ses('s1', 'feat/1', { kind: 'closed', prInfo: { state: 'MERGED' } }), ses('s2', 'feat/1', { prInfo: { state: 'OPEN' } })], NOW);
    expect(v.rows[0]!.pr!.state).toBe('OPEN'); expect(v.rows[0]!.hints).toEqual([]); expect(v.freeable).toBe(0);
  });
  test('expire sous 24 h : compté ; relevé absent : écran vide', () => {
    expect(envSlots(ev([env('1', { expiresAt: NOW + 2 * H }), env('2', { expiresAt: NOW - H }), env('3', { expiresAt: null })]), [], NOW).soon).toBe(1);
    expect(envSlots(undefined, [], NOW)).toMatchObject({ total: null, used: 0, rows: [] });
  });
});

describe('case de la ligne de signaux', () => {
  test('rien tant qu\'aucun relevé n\'est revenu', () => {
    expect(envSignal(undefined, NOW)).toBeNull();
    expect(envSignal(ev([], { at: null }), NOW)).toBeNull();
  });
  test('pris sur le total ; rouge quand tout est pris, orange quand il en reste un', () => {
    expect(envSignal(ev([env('1')]), NOW)).toMatchObject({ big: '1/3', level: 'idle', stale: false });
    expect(envSignal(ev([env('1'), env('2')]), NOW)).toMatchObject({ big: '2/3', level: 'ask' });
    const full = envSignal(ev([env('1'), env('2'), env('3')]), NOW)!;
    expect(full).toMatchObject({ big: '3/3', level: 'waiting' }); expect(full.tip).toContain('aucun autre environnement ne peut être monté');
  });
  test('sans total : le nombre seul ; relevé en échec ou ancien : marqué', () => {
    expect(envSignal(ev([env('1'), env('2')], { slots: null }), NOW)).toMatchObject({ big: '2', level: 'idle' });
    expect(envSignal(ev([], { error: true }), NOW)!.stale).toBe(true);
    expect(envSignal(ev([], { at: NOW - 31 * 60e3 }), NOW)!.stale).toBe(true);
  });
});

describe('occupation des 7 derniers jours', () => {
  test('sans trace : rien', () => { expect(envWeekText(null, 3, NOW)).toBe(''); });
  test('temps passé plein, sa part, le pic', () => {
    expect(envWeekText({ fullMs: 0, peak: 2, since: NOW - 7 * D }, 3, NOW)).toBe('jamais plein · pic à 2/3 · sur 7 jours');
    expect(envWeekText({ fullMs: 42 * H, peak: 3, since: NOW - 7 * D }, 3, NOW)).toBe('plein pendant 42 h 00 (25 %) · pic à 3/3 · sur 7 jours');
  });
  test('trace plus courte que 7 jours : elle dit sur combien de temps ; sans total : le pic seul', () => {
    expect(envWeekText({ fullMs: 30 * 60e3, peak: 3, since: NOW - 2 * H }, 3, NOW)).toBe('plein pendant 30 min (25 %) · pic à 3/3 · depuis 2 h 00');
    expect(envWeekText({ fullMs: 0, peak: 4, since: NOW - 7 * D }, null, NOW)).toBe('pic à 4 · sur 7 jours');
  });
});
