// Écran des demandes du lanceur (en tête de la vue 🤖) : fonctions PURES d'app.js, extraites du fichier servi — la
// page n'est pas un module. Qui a la main (inboxOf), ce que l'utilisateur a répondu (givenRows, givenLine).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');
function grab(name: string): string {
  const m = js.match(new RegExp('\\nfunction ' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n'));
  if (!m) throw new Error(name + ' introuvable dans la page');
  return m[0];
}
const konst = (name: string): string => { const m = js.match(new RegExp('\\nconst ' + name + ' = [\\s\\S]*?;\\n')); if (!m) throw new Error(name + ' introuvable'); return m[0]; };
type Row = { hd: string; kind: string; since: number; why: string; pill?: string };
type Given = { at: number; hd: string; order: string; value: string; text: string; adopt: boolean; answers: unknown; said: string; src: string };
type Fns = { inboxOf: (items: unknown[] | null, now: number) => { mine: Row[]; moving: Row[]; others: Row[]; rest: Row[] };
  givenRows: (given: unknown[] | null, runs: unknown[] | null, now: number) => Given[]; givenLine: (x: unknown) => { head: string; more: string };
  originText: (r: unknown, now: number) => string; inboxSession: (it: unknown) => string | null; hiddenRequests: (runs: unknown, names: unknown) => Map<string, string> };
const fns = new Function(konst('ago') + konst('TODO_ORDER') + konst('GIVEN_RUN') + konst('GIVEN_FR') + ['inboxOf', 'givenRows', 'givenLine', 'originText', 'inboxSession', 'hiddenRequests'].map(grab).join('\n')
  + '\nreturn { inboxOf, givenRows, givenLine, originText, inboxSession, hiddenRequests };')() as Fns;

const NOW = Date.UTC(2026, 10, 25, 9, 0, 0), MIN = 60000, HOUR = 60 * MIN;
const item = (hd: string, o: Record<string, unknown> = {}, run: Record<string, unknown> = {}) => ({ kind: 'run', key: 'hd:' + hd, since: NOW - HOUR, run: { hd, at: NOW - 2 * HOUR, view: { ball: 'none' }, ...run }, ...o });

describe('inboxOf : les demandes rangées par qui a la main', () => {
  test('à toi : par geste attendu (questions, refus, PR, feu vert, clôture, geste manuel, suite à décider), la plus ancienne attente d’abord', () => {
    const { mine } = fns.inboxOf([
      item('1', { todo: { kind: 'other', text: 'x' } }), item('2', { todo: { kind: 'go', text: '▶' } }),
      item('3', { todo: { kind: 'pr', text: '🚀' }, wait: { since: NOW - 3 * HOUR, detail: 'relecture ✅ prête à livrer' } }),
      item('4', { todo: { kind: 'pr', text: '🚀' }, wait: { since: NOW - 9 * HOUR } }), item('5', { todo: { kind: 'question', text: '❓' } }),
      item('6', { todo: { kind: 'refused', text: '⚠' } }), item('7', { todo: { kind: 'inconnu', text: '?' } }),
    ], NOW);
    expect(mine.map((x) => x.hd)).toEqual(['5', '6', '4', '3', '2', '1', '7']);
    expect(mine.find((x) => x.hd === '3')).toMatchObject({ kind: 'pr', since: NOW - 3 * HOUR, why: 'relecture ✅ prête à livrer', pill: '🚀' });
    expect(mine.find((x) => x.hd === '7')!.kind).toBe('other');
    // Sans attente publiée : l'attente court depuis la fin du dernier run.
    expect(mine.find((x) => x.hd === '2')!.since).toBe(NOW - HOUR);
  });
  test('chez le lanceur : run en cours, ordre déposé, étape où il se dit attendu, sujet repris en session', () => {
    const { moving, mine, rest } = fns.inboxOf([
      item('1', {}, { running: true, at: NOW - 5 * MIN }), item('2', { wait: { dropped: 'merge', since: NOW - MIN } }, { view: { ball: 'launcher' } }),
      item('3', {}, { view: { ball: 'launcher' } }), item('4', { carried: { kind: 'resumed', text: '↪ Reprise en session', sid: 's' } }, { view: { ball: 'user' } }),
    ], NOW);
    expect(mine).toEqual([]); expect(rest).toEqual([]);
    expect(moving.map((x) => [x.hd, x.kind])).toEqual([['2', 'ordered'], ['1', 'running'], ['3', 'launcher'], ['4', 'session']]);
    expect(moving.find((x) => x.hd === '1')!.since).toBe(NOW - 5 * MIN);
  });
  test('le reste : livrée ou close, ou rien d’attendu ; attendue d’un autre : à part ; un « à toi » l’emporte sur un run en cours absent', () => {
    const { rest, mine, others } = fns.inboxOf([item('1', {}, { view: { ball: 'done' } }), item('2', {}, { view: { ball: 'other' } }), item('6', { since: NOW - 3 * HOUR }, { view: { ball: 'other', asked: true } }), item('3'), item('4', {}, { view: null }),
      item('5', { todo: { kind: 'go', text: '▶' } }, { view: { ball: 'done' } })], NOW);
    expect(rest.map((x) => [x.hd, x.kind]).sort()).toEqual([['1', 'done'], ['3', 'none'], ['4', 'none']]);
    // La plus ancienne attente d'abord ; les questions posées au demandeur se distinguent d'un collègue interrogé.
    expect(others.map((x) => [x.hd, x.kind])).toEqual([['6', 'asked'], ['2', 'other']]);
    expect(mine.map((x) => x.hd)).toEqual(['5']);
  });
  test('carte répondue que le lanceur n’a pas encore lue : la demande repasse chez lui, même en production', () => {
    const { moving, rest } = fns.inboxOf([item('1', { answered: true }, { view: { ball: 'done' } }), item('2', {}, { view: { ball: 'done' } })], NOW);
    expect(moving.map((x) => [x.hd, x.kind])).toEqual([['1', 'launcher']]);
    expect(rest.map((x) => [x.hd, x.kind])).toEqual([['2', 'done']]);
  });
  test('ni session ni passe d’automate, et une liste absente ne casse rien', () => {
    expect(fns.inboxOf([{ kind: 'open', key: 's' }, { kind: 'pass' }, null], NOW)).toEqual({ mine: [], moving: [], others: [], rest: [] });
    expect(fns.inboxOf(null, NOW)).toEqual({ mine: [], moving: [], others: [], rest: [] });
  });
});

describe('givenRows : ce que l’utilisateur a répondu', () => {
  test('le journal de la page d’abord, la plus récente en tête, 7 jours au plus', () => {
    const rows = fns.givenRows([
      { at: NOW - HOUR, hd: 111111, order: 'go', text: 'charge les agents à part', said: 'correctif en file' },
      { at: NOW - 2 * HOUR, hd: '222222', order: 'merge', adopt: true }, { at: NOW - 8 * 86400000, hd: '333333', order: 'go' }, { hd: '4', order: 'go' }, null,
    ], [], NOW);
    expect(rows.map((x) => [x.hd, x.order, x.src])).toEqual([['111111', 'go', 'page'], ['222222', 'merge', 'page']]);
    expect(rows[0]).toMatchObject({ text: 'charge les agents à part', said: 'correctif en file' });
    expect(rows[1]!.adopt).toBe(true);
  });
  test('un run go, merge ou abandon est la trace d’un ordre donné ailleurs ; celui qui suit un ordre du journal n’est pas répété', () => {
    const given = [{ at: NOW - 3 * HOUR, hd: '1', order: 'go' }, { at: NOW - 3 * HOUR, hd: '2', order: 'answer', answers: [] }, { at: NOW - 3 * HOUR, hd: '3', order: 'close' }];
    const runs = [
      { hd: '1', phase: 'go', at: NOW - 3 * HOUR + 2 * MIN },          // le même feu vert
      { hd: '2', phase: 'go', at: NOW - 3 * HOUR + 5 * MIN },          // le feu vert de la carte répondue
      { hd: '3', phase: 'abandon', at: NOW - 3 * HOUR + MIN },         // la clôture
      { hd: '1', phase: 'merge', at: NOW - HOUR, detail: 'mergée' },   // livraison demandée ailleurs (GitHub)
      { hd: '1', phase: 'go', at: NOW - 3 * HOUR + 40 * MIN },         // un autre feu vert, plus tard
      { hd: '4', phase: 'dev', at: NOW - HOUR }, { hd: '5', phase: 'go', at: NOW - 9 * 86400000 },
    ];
    const rows = fns.givenRows(given, runs, NOW);
    expect(rows.filter((x) => x.src === 'run').map((x) => [x.hd, x.order, x.at])).toEqual([['1', 'merge', NOW - HOUR], ['1', 'go', NOW - 3 * HOUR + 40 * MIN]]);
    expect(rows.filter((x) => x.src === 'page')).toHaveLength(3);
    expect(rows[0]).toMatchObject({ hd: '1', order: 'merge', said: 'mergée' });
    expect(fns.givenRows(null, null, NOW)).toEqual([]);
  });
  test('givenLine : le geste, puis ce qui a été dit avec lui', () => {
    expect(fns.givenLine({ order: 'go', text: 'sans toucher au schéma' })).toEqual({ head: '▶ Feu vert donné', more: '« sans toucher au schéma »' });
    expect(fns.givenLine({ order: 'verdict', value: 'partiel', text: '' })).toEqual({ head: '⚖️ Verdict du diagnostic', more: 'partiel' });
    expect(fns.givenLine({ order: 'merge', adopt: true }).more).toBe('commits ajoutés relus');
    expect(fns.givenLine({ order: 'answer', answers: [{ q: 'decision', picked: ['go'], other: 'vas-y' }, { q: 'date', picked: [], other: 'lundi' }] }))
      .toEqual({ head: '💬 Carte répondue', more: 'decision → go — « vas-y » ; date → « lundi »' });
    expect(fns.givenLine({ order: 'ordre-neuf' })).toEqual({ head: 'ordre-neuf', more: '' });
  });
});

describe('originText : qui a fait la demande, et depuis quand', () => {
  test('demandeur et ancienneté ; l’un sans l’autre ; rien tant que le ticket n’est pas lu', () => {
    expect(fns.originText({ requester: 'MARTIN Camille', askedAt: NOW - 12 * 24 * HOUR }, NOW)).toBe('demandée par MARTIN Camille il y a 12 j');
    expect(fns.originText({ requester: 'MARTIN Camille', askedAt: null }, NOW)).toBe('demandée par MARTIN Camille');
    expect(fns.originText({ requester: null, askedAt: NOW - 3 * HOUR }, NOW)).toBe('demandée il y a 3 h 00');
    for (const r of [{}, null, { requester: '', askedAt: 0 }]) expect(fns.originText(r, NOW)).toBe('');
  });
});

test('chaque geste attendu a le titre de son groupe', () => {
  const [order, titles] = new Function('const T = (fr) => fr;' + konst('TODO_ORDER') + konst('TODO_GROUP_FR') + 'return [TODO_ORDER, TODO_GROUP_FR];')() as [string[], Record<string, string>];
  for (const k of order) expect(titles[k], k).toBeTruthy();
});

describe('hiddenRequests : les demandes des demandeurs que la configuration masque', () => {
  const runs = [{ hd: 111111, requester: 'MARTIN Camille' }, { hd: '111111', requester: 'MARTIN Camille' }, { hd: '222222', requester: 'DURAND Zoé' }, { hd: '333333' }, { hd: '444444', requester: 'MARTIN Sam' }];
  test('casse, accents et ordre des mots ne comptent pas ; un demandeur pas encore lu n’est pas masqué', () => {
    expect([...fns.hiddenRequests(runs, ['camille martin', 'Durand ZOE'])]).toEqual([['111111', 'MARTIN Camille'], ['222222', 'DURAND Zoé']]);
  });
  test('un nom partiel ne masque personne ; sans réglage, rien', () => {
    for (const names of [['MARTIN'], [], [' '], undefined, null, 'MARTIN Camille']) expect(fns.hiddenRequests(runs, names).size).toBe(0);
    expect(fns.hiddenRequests(null, ['MARTIN Camille']).size).toBe(0);
  });
});

describe('inboxSession : la session qui traite la demande, pour le bouton de la ligne', () => {
  test('sujet repris ou cadrage mené dans une session ouverte : son identifiant', () => {
    expect(fns.inboxSession(item('1', { carried: { kind: 'resumed', text: '↪ Reprise en session', sid: 's-1' } }))).toBe('s-1');
  });
  test('rien sans session : demande ordinaire, ou session de cadrage lancée mais pas encore listée', () => {
    expect(fns.inboxSession(item('1'))).toBeNull();
    expect(fns.inboxSession(item('1', { carried: { kind: 'resumed', text: '⏳', sid: 's-1', starting: true } }))).toBeNull();
    expect(fns.inboxSession(null)).toBeNull();
  });
});
