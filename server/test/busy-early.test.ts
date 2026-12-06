// Lecture d'écran d'une session « busy » : dès le début du tour pour le verbe et l'aparté « /btw », jamais pour corriger
// le statut avant 30 s. Faux pilote : aucune console réelle.
import { describe, expect, test } from 'vitest';
import { Dashboard } from '../src/state.ts';

const W = 96, pad = (l: string): string => l.padEnd(W);
const BTW = ['● …', '', '✶ Catapulting… (12s · ↓ 1.9k tokens)', '▔'.repeat(W), '  /btw combien font 12 fois 12 ?', '', '    12 × 12 = 144.', '', '  c to copy · f to fork · Esc to close'].map(pad).join('\n');
const CALM = ['● réponse', '─'.repeat(W), '❯ ', '─'.repeat(W), '  ⏵⏵ bypass permissions on (shift+tab to cycle)'].join('\n');

const board = (screens: string[]): { d: Dashboard; reads: () => number } => {
  let n = 0;
  const d = Object.create(Dashboard.prototype) as Dashboard;
  Object.assign(d, { screenChk: new Map(), waitChk: new Map(), stops: new Map(), cfg: {}, driver: { call: async () => { n++; return screens[Math.min(n - 1, screens.length - 1)]; } } });
  return { d, reads: () => n };
};
const T0 = 1_000_000;
const ses = { pid: 7, sessionId: 's', status: 'busy', statusUpdatedAt: T0 };

describe('busyFix : les 30 premières secondes du tour', () => {
  test('aparté ouvert 5 s après le début du tour : vu tout de suite, statut intact', async () => {
    const { d, reads } = board([BTW]);
    expect(await d.busyFix(ses, T0 + 5000)).toBeNull();
    expect(reads()).toBe(1);
    expect(d.btwOf(ses)).toBe(true);
    expect(d.spinOf(ses)).toEqual({ verb: 'Catapulting', tokens: '↓ 1.9k' });
  });
  test('écran calme avant 30 s : rien n’est corrigé, même longtemps', async () => {
    const { d } = board([CALM]);
    for (let t = 1000; t < 30000; t += 3000) expect(await d.busyFix(ses, T0 + t)).toBeNull();
    expect(d.btwOf(ses)).toBe(false);
  });
  test('après 30 s, la correction suit sa règle : 3 s d’écran calme comptées à partir de là', async () => {
    const { d } = board([CALM]);
    await d.busyFix(ses, T0 + 28000);
    expect(await d.busyFix(ses, T0 + 31000)).toBeNull();
    expect(await d.busyFix(ses, T0 + 34000)).toEqual({ since: T0 + 31000, via: 'screen' });
  });
  test('une lecture toutes les 3 s au plus', async () => {
    const { d, reads } = board([BTW]);
    await d.busyFix(ses, T0 + 1000); await d.busyFix(ses, T0 + 2000); await d.busyFix(ses, T0 + 4500);
    expect(reads()).toBe(2);
  });
});

describe('waitBtw : l’aparté d’une session qui attend', () => {
  const wait = { pid: 7, sessionId: 's', status: 'waiting', statusUpdatedAt: T0 };
  test('rien avant 1 s, puis lu : l’aparté est vu', async () => {
    const { d, reads } = board([BTW]);
    expect(await d.waitBtw(wait, T0 + 500)).toBe(false); expect(reads()).toBe(0);
    expect(await d.waitBtw(wait, T0 + 1500)).toBe(true);
  });
  test('cadre pas encore dessiné : une seconde lecture 3 s plus tard, pas de troisième', async () => {
    const { d, reads } = board([CALM, BTW]);
    expect(await d.waitBtw(wait, T0 + 1000)).toBe(false);
    expect(await d.waitBtw(wait, T0 + 2000)).toBe(false);
    expect(await d.waitBtw(wait, T0 + 4000)).toBe(true);
    const other = board([CALM]);
    for (let t = 1000; t < 30000; t += 3000) await other.d.waitBtw(wait, T0 + t);
    expect(other.reads()).toBe(2); expect(reads()).toBe(2);
  });
  test('aparté vu : relu toutes les 3 s, et sa fermeture se voit sans changement de statut (question cachée dessous)', async () => {
    const { d, reads } = board([BTW, BTW, CALM]);
    expect(await d.waitBtw(wait, T0 + 1000)).toBe(true);
    expect(await d.waitBtw(wait, T0 + 2000)).toBe(true); expect(reads()).toBe(1);
    expect(await d.waitBtw(wait, T0 + 4000)).toBe(true);
    expect(await d.waitBtw(wait, T0 + 7000)).toBe(false);
    for (let t = 10_000; t < 40_000; t += 3000) await d.waitBtw(wait, T0 + t);
    expect(reads()).toBe(3);
  });
  test('nouveau statut : relu ; plus en attente : oublié', async () => {
    const { d, reads } = board([BTW, CALM]);
    expect(await d.waitBtw(wait, T0 + 1000)).toBe(true);
    expect(await d.waitBtw({ ...wait, statusUpdatedAt: T0 + 9000 }, T0 + 10_500)).toBe(false);
    expect(reads()).toBe(2);
    expect(await d.waitBtw({ ...wait, status: 'busy' }, T0 + 20_000)).toBe(false);
    expect(d.waitChk.size).toBe(0);
  });
});
