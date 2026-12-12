// Fermeture automatique des sessions qui peuvent se fermer (src/auto-close.ts, Watch) : réglage, délai, raisons de
// laisser ouverte, une fermeture à la fois, refus jamais retenté au même tour. Sans serveur ni pilote.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, test } from 'vitest';
import { Actions } from '../src/actions.ts';
import { autoCloseKey, autoClosePlan, closedBecause, idleOutsideWorktree, parseAutoClose, workLeft } from '../src/auto-close.ts';
import { teamsHolding } from '../src/teams-waits.ts';
import type { Session } from '../src/state.ts';
import { Watch } from '../src/watch.ts';
import { pageSource } from './page-source.ts';

const NOW = 1_800_000_000_000, MIN = 60_000;
const SID = '11111111-1111-1111-1111-111111111111', SID2 = '22222222-2222-2222-2222-222222222222';
/** Au repos depuis 40 min, worktree propre et poussé, PR mergée, état git relu 1 min plus tôt : peut se fermer. */
const sess = (o: Partial<Session> & Record<string, unknown> = {}): Session => ({
  pid: 101, sessionId: SID, title: 'Chantier A', status: 'idle', headless: false, gitDir: '', done: false,
  git: { worktree: true, nFiles: 0, upstream: 'origin/feat/a', ahead: 0, merged: false, at: NOW - MIN }, prInfo: { state: 'MERGED' },
  statusSince: NOW - 40 * MIN, reply: null, name: null, cwd: null, ...o,
}) as Session;
const rule = parseAutoClose({ autoClose: { afterMinutes: 30 } });
const plan = (list: Session[], held = new Map<string, 'open' | 'note' | 'replied'>(), failed = new Map<string, string>(), r = rule, seen = new Map<string, number>()) =>
  autoClosePlan(list, r, Actions.closable, held, failed, seen, NOW).map((p) => ({ id: p.session.sessionId, at: p.at, why: p.why, due: p.due }));

describe('parseAutoClose', () => {
  test('absente ou mal formée : éteinte', () => {
    for (const raw of [null, {}, { autoClose: 3 }, { autoClose: [] }, { autoClose: true }]) expect(parseAutoClose(raw)).toEqual({ enabled: false, afterMinutes: 30, outsideWorktreeAfterMinutes: null });
  });
  test('présente : allumée, 30 min par défaut ; `enabled: false` l’éteint', () => {
    expect(parseAutoClose({ autoClose: {} })).toEqual({ enabled: true, afterMinutes: 30, outsideWorktreeAfterMinutes: null });
    expect(parseAutoClose({ autoClose: { afterMinutes: 5 } })).toEqual({ enabled: true, afterMinutes: 5, outsideWorktreeAfterMinutes: null });
    expect(parseAutoClose({ autoClose: { enabled: false, afterMinutes: 5 } })).toEqual({ enabled: false, afterMinutes: 5, outsideWorktreeAfterMinutes: null });
  });
  test('délai hors bornes : celui par défaut', () => {
    for (const m of [0, -3, 99_999, '10', null]) expect(parseAutoClose({ autoClose: { afterMinutes: m } }).afterMinutes).toBe(30);
  });
  test('hors worktree : seulement avec un délai valable', () => {
    expect(parseAutoClose({ autoClose: { outsideWorktreeAfterMinutes: 480 } }).outsideWorktreeAfterMinutes).toBe(480);
    for (const m of [0, -3, 99_999, '480', null, undefined]) expect(parseAutoClose({ autoClose: { outsideWorktreeAfterMinutes: m } }).outsideWorktreeAfterMinutes).toBeNull();
  });
});

describe('teamsHolding', () => {
  test('toutes les attentes ouvertes sont des notes sur un ticket : « note », pas une attente Teams', () => {
    const sum = { sessions: { [SID]: [{ status: 'open', channel: 'ticket' }, { status: 'answered' }], [SID2]: [{ status: 'open', channel: 'ticket' }, { status: 'open' }] } };
    expect([...teamsHolding(sum)]).toEqual([[SID, 'note'], [SID2, 'open']]);
    expect(plan([sess()], new Map([[SID, 'note']]))).toEqual([{ id: SID, at: null, why: 'attend une note sur un ticket', due: false }]);
  });
  test('seules les sessions avec une attente ouverte', () => {
    const sum = { sessions: { [SID]: [{ status: 'answered' }, { status: 'open' }], [SID2]: [{ status: 'answered' }], x: 3 } };
    expect([...teamsHolding(sum)]).toEqual([[SID, 'open']]);
    expect(teamsHolding(null).size).toBe(0);
  });
  test('réponse arrivée, pas encore remise à la session : retenue aussi, et dite avant l’attente ouverte', () => {
    const sum = { sessions: { [SID]: [{ status: 'replied' }], [SID2]: [{ status: 'open' }, { status: 'replied' }] } };
    expect([...teamsHolding(sum)]).toEqual([[SID, 'replied'], [SID2, 'replied']]);
  });
});

describe('autoClosePlan', () => {
  test('peut se fermer, au repos depuis le délai, état git relu depuis : à fermer', () => {
    expect(plan([sess()])).toEqual([{ id: SID, at: NOW - 10 * MIN, why: null, due: true }]);
  });
  test('réglage éteint : rien', () => {
    expect(plan([sess()], undefined, undefined, parseAutoClose(null))).toEqual([]);
  });
  test('avant le délai : l’heure prévue, pas encore due', () => {
    expect(plan([sess({ statusSince: NOW - 10 * MIN })])).toEqual([{ id: SID, at: NOW + 20 * MIN, why: null, due: false }]);
  });
  test('état git d’avant la fin du tour : pas due tant qu’il n’est pas relu', () => {
    expect(plan([sess({ git: { worktree: true, nFiles: 0, upstream: 'origin/feat/a', ahead: 0, at: NOW - 41 * MIN } })])[0]!.due).toBe(false);
  });
  test('ce qui ne peut pas se fermer n’est pas dans le plan', () => {
    const git = { worktree: true, nFiles: 0, upstream: 'origin/feat/a', ahead: 0, at: NOW - MIN };
    for (const o of [{ status: 'busy' }, { status: 'waiting' }, { status: 'shell' }, { headless: true }, { git: null }, { prInfo: { state: 'OPEN' } },
      { git: { ...git, nFiles: 2 } }, { git: { ...git, ahead: 1 } }, { scheduled: [{ durable: false }] }]) {
      expect(plan([sess(o)])).toEqual([]);
    }
  });
  test('PR mergée mais travail qui reste : ne peut pas se fermer (lot mergé, lot suivant en cours)', () => {
    const tasks = (state: string) => ({ items: [{ id: '1', text: 'Lot 1', state: 'done' }, { id: '2', text: 'Lot 2', state }] });
    for (const o of [{ tasks: tasks('cur') }, { tasks: tasks('') }, { points: [{ id: 'a', text: 'Vérifier en production', wait: '', since: 1 }] },
      { prs: [{ pr: 7, url: 'https://github.com/o/r/pull/7', state: 'MERGED' }, { pr: 8, url: 'https://github.com/o/r/pull/8', state: 'OPEN' }] },
      { git: { worktree: false, nFiles: 0, at: NOW - MIN }, tasks: tasks('cur') }]) {
      expect(Actions.closable(sess(o)), JSON.stringify(o)).toBe(false);
      expect(plan([sess(o)])).toEqual([]);
    }
    // Tout est fait : étapes terminées, autres PR mergées ou fermées, points vus.
    expect(Actions.closable(sess({ tasks: tasks('done'), prs: [{ pr: 7, url: 'u7', state: 'MERGED' }, { pr: 9, url: 'u9', state: 'CLOSED' }, { pr: 10, url: 'u10' }],
      points: [{ id: 'a', kind: 'note', state: 'seen' }] }))).toBe(true);
    expect(Actions.closable(sess({ tasks: null, points: [], prs: [] }))).toBe(true);
  });
  test('branche intégrée sans PR, et PR mergée hors worktree : à fermer aussi', () => {
    expect(plan([sess({ prInfo: null, git: { worktree: true, nFiles: 0, upstream: 'origin/feat/a', ahead: 0, merged: true, at: NOW - MIN } })])[0]!.due).toBe(true);
    expect(plan([sess({ git: { worktree: false, nFiles: 3, at: NOW - MIN } })])[0]!.due).toBe(true);
  });
  test('dernier message non lu qui pose une question, ou verdict pas encore rendu : laissée ouverte', () => {
    expect(plan([sess({ done: true, askVerdict: { v: true } })])).toEqual([{ id: SID, at: null, why: 'question non lue', due: false }]);
    expect(plan([sess({ done: true, askVerdict: null })])[0]!.why).toBe('question non lue');
    // Des points à traiter (points.ts) — remis à plus tard, ou déclarés et pas encore vus : elle ne « peut » même pas se
    // fermer (workLeft) ; hors worktree, le réglage la garde ouverte en disant pourquoi (test plus bas).
    expect(plan([sess({ points: [{ id: 'a', text: 'Re-vérifier la fiche 111111111', wait: '', since: 1 }] })])).toEqual([]);
    expect(plan([sess({ points: [{ id: 'a', kind: 'default', text: 'option A' }] })])).toEqual([]);
    // Un point déclaré déjà vu ou confirmé reste affiché quelques jours, mais ne retient plus la session.
    expect(plan([sess({ points: [{ id: 'a', kind: 'note', state: 'seen' }, { id: 'b', kind: 'default', state: 'confirmed' }] })])[0]!.due).toBe(true);
    expect(plan([sess({ points: [] })])[0]!.due).toBe(true);
  });
  test('non lu sans question, ou pas de juge : à fermer', () => {
    for (const o of [{ done: true, askVerdict: { v: false } }, { done: false, askVerdict: { v: false } }, { done: true }]) expect(plan([sess(o)])[0]!.due).toBe(true);
  });
  test('remise à plus tard : laissée ouverte', () => {
    expect(autoClosePlan([sess()], rule, Actions.closable, new Map(), new Map(), new Map(), NOW, new Map(), new Set([SID]))[0]).toMatchObject({ at: null, why: 'remise à plus tard', due: false });
  });
  test('question déjà lue, restée sans réponse : laissée ouverte, verdict rendu ou pas encore', () => {
    expect(plan([sess({ done: false, askVerdict: { v: true } })])).toEqual([{ id: SID, at: null, why: 'réponse attendue', due: false }]);
    expect(plan([sess({ done: false, askVerdict: null })])[0]!.why).toBe('réponse attendue');
  });
  test('réponse écartée à la main (« rien à répondre ») : à fermer, le délai repart du geste ; non lue, elle retient encore', () => {
    const off = (o: Record<string, unknown>, at: number) => autoClosePlan([sess(o)], rule, Actions.closable, new Map(), new Map(), new Map(), NOW, new Map([[SID, at]]))[0]!;
    expect(off({ done: false, askVerdict: { v: true } }, NOW - 31 * MIN)).toMatchObject({ why: null, due: true });
    expect(off({ done: false, askVerdict: { v: true } }, NOW - 2000)).toMatchObject({ at: NOW - 2000 + 30 * MIN, why: null, due: false });
    expect(off({ done: true, askVerdict: { v: true } }, NOW - 31 * MIN)).toMatchObject({ why: 'question non lue', due: false });
  });
  test('question lue à l’instant, après plus que le délai au repos : le délai repart de la lecture', () => {
    const read = (at: number) => plan([sess({ done: false, askVerdict: { v: false } })], undefined, undefined, undefined, new Map([[SID, at]]))[0];
    expect(read(NOW - 2000)).toEqual({ id: SID, at: NOW - 2000 + 30 * MIN, why: null, due: false });
    expect(read(NOW - 31 * MIN)!.due).toBe(true);
    // Lue AVANT la fin du tour (une lecture d'un tour d'avant) : le repos compte, comme sans lecture.
    expect(read(NOW - 50 * MIN)).toEqual({ id: SID, at: NOW - 10 * MIN, why: null, due: true });
  });
  test('attente Teams : laissée ouverte', () => {
    expect(plan([sess()], new Map([[SID, 'open']]))).toEqual([{ id: SID, at: null, why: 'attend une réponse Teams', due: false }]);
    expect(plan([sess()], new Map([[SID, 'replied']]))).toEqual([{ id: SID, at: null, why: 'réponse Teams à lui remettre', due: false }]);
  });
  test('fermeture refusée à ce tour : laissée ouverte avec la raison ; tour suivant : de nouveau', () => {
    const failed = new Map([[autoCloseKey(sess()), 'invite non vide']]);
    expect(plan([sess()], undefined, failed)).toEqual([{ id: SID, at: null, why: 'invite non vide', due: false }]);
    expect(plan([sess({ statusSince: NOW - 35 * MIN })], undefined, failed)[0]!.due).toBe(true);
  });
});

describe('hors worktree (outsideWorktreeAfterMinutes)', () => {
  const outRule = parseAutoClose({ autoClose: { afterMinutes: 30, outsideWorktreeAfterMinutes: 480 } });
  /** Copie principale partagée, fichiers des autres sessions, pas de PR, au repos depuis 9 h : à fermer avec le réglage. */
  const out = (o: Partial<Session> & Record<string, unknown> = {}): Session => sess({ git: { worktree: false, nFiles: 7, at: NOW - MIN }, prInfo: null, statusSince: NOW - 9 * 60 * MIN, ...o });
  const planOut = (list: Session[], held = new Map<string, 'open' | 'replied'>(), seen = new Map<string, number>()) =>
    autoClosePlan(list, outRule, Actions.closable, held, new Map(), seen, NOW).map((p) => ({ id: p.session.sessionId, at: p.at, why: p.why, due: p.due, outside: p.outside }));

  test('réglage absent : jamais fermée, comme avant', () => {
    expect(plan([out()])).toEqual([]);
  });
  test('au repos depuis plus que le délai : à fermer, fichiers de la copie partagée ignorés', () => {
    expect(planOut([out()])).toEqual([{ id: SID, at: NOW - 60 * MIN, why: null, due: true, outside: true }]);
  });
  test('avant son délai, plus long que celui de « peut se fermer » : pas encore', () => {
    expect(planOut([out({ statusSince: NOW - 60 * MIN })])).toEqual([{ id: SID, at: NOW + 420 * MIN, why: null, due: false, outside: true }]);
  });
  test('ce qui la garde ouverte : au travail, PR ouverte, tâche programmée, sans état git, ou dans un worktree', () => {
    for (const o of [{ status: 'busy' }, { status: 'waiting' }, { headless: true }, { git: null }, { prInfo: { state: 'OPEN' } }, { scheduled: [{ durable: false }] },
      { git: { worktree: true, nFiles: 0, upstream: null, ahead: 0, at: NOW - MIN } }]) {
      expect(planOut([out(o)])).toEqual([]);
      expect(idleOutsideWorktree(out(o))).toBe(false);
    }
    expect(idleOutsideWorktree(out({ prInfo: { state: 'CLOSED' } }))).toBe(true);
  });
  test('travail qui reste (étape pas terminée, autre PR ouverte) : jamais fermée ; points à traiter : laissée ouverte, la page dit pourquoi', () => {
    const tasks = { items: [{ id: '1', text: 'Lot 1', state: 'done' }, { id: '2', text: 'Lot 2', state: 'cur' }] };
    for (const o of [{ tasks }, { tasks: { items: [{ id: '3', text: 'Lot 3', state: '' }] } }, { prs: [{ pr: 2, url: 'https://github.com/o/r/pull/2', state: 'OPEN' }] }]) {
      expect(planOut([out(o)])).toEqual([]);
      expect(idleOutsideWorktree(out(o))).toBe(false);
    }
    expect(idleOutsideWorktree(out({ tasks: { items: [{ id: '1', text: 'Lot 1', state: 'done' }] }, prs: [{ pr: 2, url: 'u', state: 'MERGED' }] }))).toBe(true);
    expect(planOut([out({ points: [{ id: 'a' }, { id: 'b', kind: 'note' }] })])[0]).toMatchObject({ why: '2 points à traiter', due: false, outside: true });
  });
  test('mêmes raisons de la laisser ouverte : Teams, question non lue, lecture récente', () => {
    expect(planOut([out()], new Map([[SID, 'open']]))[0]).toMatchObject({ why: 'attend une réponse Teams', due: false });
    expect(planOut([out({ done: true, askVerdict: { v: true } })])[0]).toMatchObject({ why: 'question non lue', due: false });
    expect(planOut([out()], undefined, new Map([[SID, NOW - 5 * MIN]]))[0]).toMatchObject({ at: NOW + 475 * MIN, due: false });
  });
  test('PR mergée hors worktree : la règle « peut se fermer » et son délai court passent avant', () => {
    expect(planOut([out({ prInfo: { state: 'MERGED' }, statusSince: NOW - 40 * MIN })])).toEqual([{ id: SID, at: NOW - 10 * MIN, why: null, due: true, outside: false }]);
  });
  test('la notification dit pourquoi', () => {
    expect(closedBecause(out(), outRule, true)).toBe('au repos depuis plus de 480 min, hors de tout worktree — reprenable depuis « Fermées »');
    expect(closedBecause(sess(), outRule)).toContain('PR mergée');
  });
});

describe('Watch : fermeture sans clic', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sd-autoclose-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const fake = (primary = true, autoClose = rule) => ({
    cfg: { primary, autoClose, autoLaunch: { suggestions: [], afterSeconds: 20 }, notifyAfterSeconds: 0, notifyDoneAfterMinutes: 0, modules: {}, url: 'http://localhost:1/' },
    notifs: [] as { kind: string; title: string; text: string }[], metaCache: new Map(), gitState: {}, stops: new Map(),
    readPrState() { /* rien */ }, launches: { takeAlerts: () => [] }, sf: (n: string) => join(dir, n), waits: null,
    driver: { call: async (op: string) => (op === 'idleSeconds' ? 9999 : null) }, setSeen() { /* rien */ }, seen: new Map<string, number>(),
  });
  const settle = (): Promise<void> => new Promise((ok) => setTimeout(ok, 10));
  const two = (): Session[] => [sess(), sess({ pid: 102, sessionId: SID2, title: 'Chantier B' })];

  test('une fermeture à la fois, notée sans toast ; la suivante au passage d’après', async () => {
    const d = fake(); const closed: number[] = []; let release: (() => void) | null = null;
    const w = new Watch(d as never, { enabled: false } as never);
    w.close = (pid) => new Promise((ok) => { closed.push(pid); release = () => ok({ error: null, forced: false }); });
    await w.tick({ now: NOW, sessions: two() });
    await w.tick({ now: NOW, sessions: two() });               // la première n'a pas fini : rien d'autre ne part
    expect(closed).toEqual([101]);
    expect(w.closeView).toEqual({ [SID]: { at: NOW - 10 * MIN }, [SID2]: { at: NOW - 10 * MIN } });
    release!(); await settle();
    expect(d.notifs.map((n) => [n.kind, n.title])).toEqual([['auto', 'Chantier A : fermée automatiquement']]);
    expect(d.notifs[0]!.text).toContain('PR mergée');
    await w.tick({ now: NOW, sessions: [two()[1]!] });
    expect(closed).toEqual([101, 102]);
  });

  test('session lue à l’instant (marque « vu ») : pas fermée, l’heure prévue repart de la lecture', async () => {
    const d = fake(); let n = 0;
    d.seen.set(SID, NOW - 2000);
    const w = new Watch(d as never, { enabled: false } as never);
    w.close = async () => { n++; return { error: null }; };
    await w.tick({ now: NOW, sessions: [sess()] }); await settle();
    expect(n).toBe(0);
    expect(w.closeView).toEqual({ [SID]: { at: NOW - 2000 + 30 * MIN } });
  });

  test('refusée : notée avec la raison, plus retentée à ce tour, dite à la page', async () => {
    const d = fake(); let n = 0;
    const w = new Watch(d as never, { enabled: false } as never);
    w.close = async () => { n++; return { error: 'invite non vide', needForce: true }; };
    const st = { now: NOW, sessions: [sess()] };
    await w.tick(st); await settle(); await w.tick(st); await settle();
    expect(n).toBe(1);
    expect(d.notifs.map((x) => [x.title, x.text])).toEqual([['Chantier A : pas fermée automatiquement', 'invite non vide']]);
    expect(w.closeView).toEqual({ [SID]: { why: 'invite non vide' } });
  });

  test('hors worktree : fermée, et la notification le dit', async () => {
    const d = fake(true, parseAutoClose({ autoClose: { outsideWorktreeAfterMinutes: 480 } })); const closed: number[] = [];
    const w = new Watch(d as never, { enabled: false } as never);
    w.close = async (pid) => { closed.push(pid); return { error: null }; };
    await w.tick({ now: NOW, sessions: [sess({ git: { worktree: false, nFiles: 4, at: NOW - MIN }, prInfo: null, statusSince: NOW - 9 * 60 * MIN })] }); await settle();
    expect(closed).toEqual([101]);
    expect(d.notifs.map((n) => [n.title, n.text])).toEqual([['Chantier A : fermée automatiquement', 'au repos depuis plus de 480 min, hors de tout worktree — reprenable depuis « Fermées »']]);
  });

  test('réglage éteint, ou instance à côté du principal : rien n’est fermé', async () => {
    for (const d of [fake(true, parseAutoClose(null)), fake(false)]) {
      let n = 0;
      const w = new Watch(d as never, { enabled: false } as never);
      w.close = async () => { n++; return { error: null }; };
      await w.tick({ now: NOW, sessions: [sess()] }); await settle();
      expect(n).toBe(0);
      expect(w.closeView).toEqual({});
    }
  });
});

describe('page : « ✓ peut se fermer » et la fermeture automatique', () => {
  const js = pageSource().replace(/\r\n/g, '\n');
  const cut = (rx: RegExp): string => { const m = js.match(rx); if (!m) throw new Error(`${rx} introuvable dans la page`); return m[0]; };
  const closableLabel = new Function(cut(/\nconst ago = [^\n]*\n/) + cut(/\nfunction closableLabel\(plan, now\) \{[\s\S]*?\n\}\n/) + '\nreturn closableLabel;')() as (plan: unknown, now: number) => string;

  const outsideCloseLabel = new Function(cut(/\nconst ago = [^\n]*\n/) + cut(/\nfunction outsideCloseLabel\(plan, now\) \{[\s\S]*?\n\}\n/) + '\nreturn outsideCloseLabel;')() as (plan: unknown, now: number) => string;
  const pageWorkLeft = new Function(cut(/\nconst workLeft = it => \{[\s\S]*?\n\};\n/) + '\nreturn workLeft;')() as (it: unknown) => boolean;
  test('travail qui reste : même règle que le serveur (workLeft)', () => {
    const cases: Record<string, unknown>[] = [{}, { tasks: null, points: [], prs: [] },
      { tasks: { items: [{ state: 'done' }, { state: 'cur' }] } }, { tasks: { items: [{ state: '' }] } }, { tasks: { items: [{ state: 'done' }] } },
      { points: [{ id: 'a' }] }, { points: [{ id: 'a', kind: 'note', state: 'seen' }] },
      { prs: [{ pr: 1, state: 'OPEN' }] }, { prs: [{ pr: 1, state: 'MERGED' }, { pr: 2 }] }];
    for (const o of cases) {
      const l = workLeft(sess(o));
      expect(pageWorkLeft(o), JSON.stringify(o)).toBe(!!(l.tasks || l.points || l.prs));
    }
    expect(js).toMatch(/\nconst closable = it => \{\n  const g = it\.git; if \([^\n]*\|\| workLeft\(it\)\) return false;/);
  });
  test('hors worktree : rien sans plan, sinon l’heure prévue ou la raison', () => {
    expect(outsideCloseLabel(null, NOW)).toBe('');
    expect(outsideCloseLabel({ at: NOW + 12 * MIN }, NOW)).toBe('⏲ au repos hors worktree · fermeture auto dans 12 min');
    expect(outsideCloseLabel({ at: NOW - MIN }, NOW)).toBe('⏲ au repos hors worktree · fermeture auto imminente');
    expect(outsideCloseLabel({ why: 'attend une réponse Teams' }, NOW)).toBe('⏲ au repos hors worktree · pas fermée seule : attend une réponse Teams');
  });
  test('sans plan : le libellé seul', () => {
    expect(closableLabel(null, NOW)).toBe('✓ peut se fermer');
    expect(closableLabel(undefined, NOW)).toBe('✓ peut se fermer');
  });
  test('heure prévue, heure passée, raison de la laisser ouverte', () => {
    expect(closableLabel({ at: NOW + 12 * MIN }, NOW)).toBe('✓ peut se fermer · fermeture auto dans 12 min');
    expect(closableLabel({ at: NOW - MIN }, NOW)).toBe('✓ peut se fermer · fermeture auto imminente');
    expect(closableLabel({ why: 'question non lue' }, NOW)).toBe('✓ peut se fermer · pas fermée seule : question non lue');
  });
});
