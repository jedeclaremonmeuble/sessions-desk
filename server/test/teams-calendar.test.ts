// Le résumé lu par la page date les relances avec le calendrier DU POSTE (modules.teams.calendar), pas avec celui par
// défaut : la passe le donne, et les écritures qui ne lisent pas la configuration (boutons de la page, hook) le gardent.
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { applyAction, defaultCalendar, keptCalendar, parisAt, saveWait, writeSummary, type Summary, type Wait } from '../src/teams-watcher.ts';

const DAY = { y: 2026, m: 3, d: 10 };   // un mardi
const SENT = parisAt(DAY, 9), NOW = parisAt(DAY, 10);
const wait = (id: string): Wait => ({ v: 1, sessionId: 's1', chatId: 'c' + id, messageId: id, sentAt: SENT, cwd: null, excerpt: 'tu as vu ?', status: 'open' });

let root = '', dir = '';
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'tcal-')); dir = join(root, 'teams-waits'); mkdirSync(dir); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });
const summary = () => JSON.parse(readFileSync(join(dir, '_summary.json'), 'utf8')) as Summary;
const nextOf = (id: string) => summary().sessions.s1!.find((w) => w.messageId === id)!.next;

describe('calendrier du résumé', () => {
  test('sans calendrier donné : celui par défaut (première relance après 4 h ouvrées)', () => {
    saveWait(dir, wait('1001'));
    writeSummary(dir, NOW, true);
    expect(nextOf('1001')).toEqual({ kind: 'remind', at: parisAt(DAY, 13) });
    expect(summary().calendar).toEqual(defaultCalendar);
  });
  test('la passe donne celui du poste ; un clic de la page, qui ne lit pas la configuration, le garde', () => {
    saveWait(dir, wait('1001')); saveWait(dir, wait('1002'));
    writeSummary(dir, NOW, true, { ...defaultCalendar, firstAfterHours: 9 });
    expect(nextOf('1001')).toEqual({ kind: 'remind', at: parisAt(DAY, 18) });
    expect(applyAction(dir, 's1', '1002', 'dismiss', NOW + 60_000)).toBeNull();
    expect(nextOf('1001')).toEqual({ kind: 'remind', at: parisAt(DAY, 18) });
    expect(summary().calendar).toMatchObject({ firstAfterHours: 9, laterAt: 10 });
    expect(summary().reminders).toBe(true);
  });
  test('calendrier relu mal formé : les heures par défaut', () => {
    expect(keptCalendar(undefined)).toEqual(defaultCalendar);
    expect(keptCalendar({ firstAfterHours: 'neuf', laterAt: -1, dayEnd: 19, autre: 3 })).toEqual({ ...defaultCalendar, dayEnd: 19 });
    expect(keptCalendar([9])).toEqual(defaultCalendar);
  });
});
