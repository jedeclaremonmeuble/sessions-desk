// Lancement automatique des propositions de prompt (src/auto-launch.ts, Watch) : motifs, délai, une fois par tour.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { AutoLaunchHolds, autoLaunchDue, autoLaunchKey, autoLaunchRepeatKey, autoLaunchView, parseAutoLaunch, REPEAT_GAP_MS } from '../src/auto-launch.ts';
import type { Session } from '../src/state.ts';
import { Watch } from '../src/watch.ts';
import { pageSource } from './page-source.ts';

const NOW = 1_800_000_000_000;
const sess = (o: Partial<Session> & Record<string, unknown> = {}): Session => ({
  pid: 101, sessionId: '11111111-1111-1111-1111-111111111111', title: 'Chantier A', status: 'idle', headless: false, gitDir: '',
  git: null, prInfo: null, statusSince: NOW - 60_000, reply: null, name: null, cwd: null, suggestion: 'purge le worktree wt-a', ...o,
}) as Session;
const rule = parseAutoLaunch({ autoLaunch: { suggestions: ['^purge (le|les) (worktree|wt)'], afterSeconds: 20 } });

describe('parseAutoLaunch', () => {
  test('absente, vide ou mal formée : aucun motif, délai par défaut', () => {
    for (const raw of [null, {}, { autoLaunch: 3 }, { autoLaunch: { suggestions: 'purge' } }, { autoLaunch: { suggestions: [] } }]) {
      expect(parseAutoLaunch(raw)).toEqual({ suggestions: [], afterSeconds: 20 });
    }
  });
  test('un motif illisible est ignoré sans éteindre les autres ; casse ignorée', () => {
    const r = parseAutoLaunch({ autoLaunch: { suggestions: ['(', '', 42, '^purge'], afterSeconds: 5 } });
    expect(r.suggestions.map((x) => x.source)).toEqual(['^purge']);
    expect(r.suggestions[0]!.test('Purge le worktree')).toBe(true);
    expect(r.afterSeconds).toBe(5);
  });
  test('délai hors bornes : celui par défaut', () => {
    expect(parseAutoLaunch({ autoLaunch: { suggestions: ['x'], afterSeconds: -1 } }).afterSeconds).toBe(20);
    expect(parseAutoLaunch({ autoLaunch: { suggestions: ['x'], afterSeconds: 99999 } }).afterSeconds).toBe(20);
  });
});

describe('autoLaunchDue', () => {
  test('session au repos depuis le délai, proposition qui correspond : à lancer', () => {
    const due = autoLaunchDue([sess()], rule, new Set(), NOW);
    expect(due.map((d) => d.text)).toEqual(['purge le worktree wt-a']);
  });
  test('rien sans motif, ni pour une autre proposition', () => {
    expect(autoLaunchDue([sess()], parseAutoLaunch(null), new Set(), NOW)).toEqual([]);
    expect(autoLaunchDue([sess({ suggestion: 'ouvre la PR' })], rule, new Set(), NOW)).toEqual([]);
    expect(autoLaunchDue([sess({ suggestion: null })], rule, new Set(), NOW)).toEqual([]);
  });
  test('ni au travail, ni en attente, ni sans terminal, ni avant le délai', () => {
    for (const o of [{ status: 'busy' }, { status: 'waiting' }, { status: 'shell' }, { headless: true }, { statusSince: NOW - 5_000 }]) {
      expect(autoLaunchDue([sess(o)], rule, new Set(), NOW)).toEqual([]);
    }
  });
  test('une fois par tour : déjà lancée à ce tour ⇒ non ; tour suivant ⇒ de nouveau', () => {
    const s = sess();
    const done = new Set([autoLaunchKey(s, 'purge le worktree wt-a')]);
    expect(autoLaunchDue([s], rule, done, NOW)).toEqual([]);
    expect(autoLaunchDue([sess({ statusSince: NOW - 30_000 })], rule, done, NOW)).toHaveLength(1);
  });

  test('la même proposition, sur la même session, pas de nouveau avant REPEAT_GAP_MS, même à un autre tour', () => {
    const s = sess({ statusSince: NOW - 30_000 });
    const last = new Map([[autoLaunchRepeatKey(s, 'purge le worktree wt-a'), NOW - 60_000]]);
    expect(autoLaunchDue([s], rule, new Set(), NOW, last)).toEqual([]);
    expect(autoLaunchDue([sess({ suggestion: 'purge les wt' })], rule, new Set(), NOW, last)).toHaveLength(1);
    expect(autoLaunchDue([sess({ sessionId: '22222222-2222-2222-2222-222222222222' })], rule, new Set(), NOW, last)).toHaveLength(1);
    expect(autoLaunchDue([s], rule, new Set(), NOW + REPEAT_GAP_MS, last)).toHaveLength(1);
  });
});

describe('Watch : lancement sans clic', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sd-autolaunch-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const fake = (primary = true) => {
    const toasts: unknown[] = [];
    const d = {
      cfg: { primary, autoLaunch: rule, notifyAfterSeconds: 0, notifyDoneAfterMinutes: 0, modules: {}, url: 'http://localhost:1/' },
      notifs: [] as { kind: string; title: string }[], metaCache: new Map(), gitState: {}, stops: new Map(),
      readPrState() { /* rien */ }, launches: { takeAlerts: () => [] }, sf: (n: string) => join(dir, n), waits: null,
      driver: { call: async (op: string, a: unknown) => { if (op === 'toast') toasts.push(a); return op === 'idleSeconds' ? 9999 : null; } },
      setSeen() { /* rien */ },
    };
    return { d, toasts };
  };

  test('une proposition par passage, jamais relancée, notée sans toast', async () => {
    const { d, toasts } = fake();
    const sent: [number, string][] = [];
    const w = new Watch(d as never, { enabled: false } as never, null, async (pid, text) => { sent.push([pid, text]); return null; });
    const st = { now: NOW, sessions: [sess(), sess({ pid: 102, sessionId: '22222222-2222-2222-2222-222222222222', suggestion: 'purge les wt' })] };
    await w.tick(st);
    expect(sent).toEqual([[101, 'purge le worktree wt-a']]);
    await w.tick(st); await w.tick(st);
    expect(sent).toEqual([[101, 'purge le worktree wt-a'], [102, 'purge les wt']]);
    expect(d.notifs.map((n) => n.kind)).toEqual(['auto', 'auto']);
    expect(toasts).toEqual([]);
  });

  test('refusée : un toast, et pas de nouvel essai au même tour', async () => {
    const { d, toasts } = fake();
    let n = 0;
    const w = new Watch(d as never, { enabled: false } as never, null, async () => { n++; return 'la proposition a changé à l’écran'; });
    const st = { now: NOW, sessions: [sess()] };
    await w.tick(st); await w.tick(st);
    expect(n).toBe(1);
    expect(toasts).toHaveLength(1);
  });

  test('une session qui repropose la même ligne à chaque tour n’est pas relancée en boucle', async () => {
    const { d } = fake();
    const sent: string[] = [];
    const w = new Watch(d as never, { enabled: false } as never, null, async (_pid, text) => { sent.push(text); return null; });
    for (let i = 0; i < 5; i++) await w.tick({ now: NOW + i * 25_000, sessions: [sess({ statusSince: NOW + i * 25_000 - 21_000 })] });
    expect(sent).toEqual(['purge le worktree wt-a']);
    await w.tick({ now: NOW + REPEAT_GAP_MS + 30_000, sessions: [sess({ statusSince: NOW + REPEAT_GAP_MS })] });
    expect(sent).toHaveLength(2);
  });

  test('instance à côté du principal : rien n’est lancé', async () => {
    const { d } = fake(false);
    let n = 0;
    const w = new Watch(d as never, { enabled: false } as never, null, async () => { n++; return null; });
    await w.tick({ now: NOW, sessions: [sess()] });
    expect(n).toBe(0);
  });
});

describe('proposition annoncée et retenue', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sd-autohold-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const SID = '11111111-1111-1111-1111-111111111111', none = new Set<string>();

  test('heure du départ annoncée avant l’échéance, repoussée par l’écart minimal entre deux lancements', () => {
    const s = sess({ statusSince: NOW - 5_000 }), text = 'purge le worktree wt-a';
    expect(autoLaunchDue([s], rule, none, NOW)).toEqual([]);
    expect(autoLaunchView([s], rule, none, none)).toEqual({ [SID]: { text, at: NOW + 15_000 } });
    expect(autoLaunchView([s], rule, none, none, new Map([[autoLaunchRepeatKey(s, text), NOW]]))[SID]!.at).toBe(NOW + REPEAT_GAP_MS);
  });
  test('rien d’annoncé : déjà lancée, au travail, sans motif, sans terminal, réglage absent', () => {
    expect(autoLaunchView([sess()], rule, new Set([autoLaunchKey(sess(), 'purge le worktree wt-a')]), none)).toEqual({});
    for (const o of [{ status: 'busy' }, { suggestion: 'go merge' }, { suggestion: null }, { headless: true }]) expect(autoLaunchView([sess(o)], rule, none, none)).toEqual({});
    expect(autoLaunchView([sess()], parseAutoLaunch(null), none, none)).toEqual({});
  });
  test('retenue : gardée sur disque, pour ce tour seulement', () => {
    const f = join(dir, 'holds.json'), h = new AutoLaunchHolds(f), s = sess();
    expect(h.set(s, 'purge le worktree wt-a')).toBe(true);
    const again = new AutoLaunchHolds(f);
    expect(autoLaunchView([s], rule, none, again.keys())).toEqual({ [SID]: { text: 'purge le worktree wt-a', held: true } });
    expect(autoLaunchView([sess({ statusSince: NOW - 1_000 })], rule, none, again.keys())[SID]).not.toHaveProperty('held');
    expect(again.drop(SID)).toBe(true); expect(new AutoLaunchHolds(f).keys().size).toBe(0);
    expect(h.set(sess({ sessionId: 'pas-un-id' }), 'x')).toBe(false);
  });
  test('Watch : retenue, elle ne part pas ; relâchée, elle part ; redémarrage prévu ou instance secondaire : rien d’annoncé', async () => {
    const sent: string[] = [];
    const make = (primary: boolean) => new Watch({
      cfg: { primary, autoLaunch: rule, notifyAfterSeconds: 0, notifyDoneAfterMinutes: 0, modules: {}, url: 'http://localhost:1/' },
      notifs: [], metaCache: new Map(), gitState: {}, stops: new Map(), readPrState() { /* rien */ }, launches: { takeAlerts: () => [] }, sf: (n: string) => join(dir, n), waits: null,
      driver: { call: async (op: string) => (op === 'idleSeconds' ? 9999 : null) }, setSeen() { /* rien */ },
    } as never, { enabled: false } as never, null, async (_p, t) => { sent.push(t); return null; });
    const w = make(true); w.autoHolds = new AutoLaunchHolds(join(dir, 'w.json')); w.autoHolds.set(sess(), 'purge le worktree wt-a');
    await w.tick({ now: NOW, sessions: [sess()] });
    expect(sent).toEqual([]); expect(w.autoLaunchNow([sess()])[SID]).toMatchObject({ held: true });
    w.autoHolds.drop(SID); expect(w.autoLaunchNow([sess()])[SID]).toHaveProperty('at');
    w.held = () => true; expect(w.autoLaunchNow([sess()])).toEqual({}); w.held = () => false;
    await w.tick({ now: NOW, sessions: [sess()] });
    expect(sent).toEqual(['purge le worktree wt-a']); expect(w.autoLaunchNow([sess()])).toEqual({});
    expect(make(false).autoLaunchNow([sess()])).toEqual({});
  });
  test('la page : l’heure, l’état retenu, et rien si la proposition affichée est une autre', () => {
    const m = /\nfunction autoLaunchLine\(e, shown, locale\) \{[\s\S]*?\n\}\n/.exec(pageSource().replace(/\r\n/g, '\n'));
    expect(m).not.toBeNull();
    const line = new Function('T', `${m![0]}; return autoLaunchLine;`)((fr: string) => fr) as (e: unknown, s: string | null, l: string) => { held: boolean; text: string } | null;
    const at = new Date(2030, 0, 2, 14, 32, 20).getTime();
    expect(line({ text: 'x', at }, 'x', 'fr-FR')).toEqual({ held: false, text: '⏳ part seule à 14:32:20' });
    expect(line({ text: 'x', held: true }, 'x', 'fr-FR')?.held).toBe(true);
    expect(line({ text: 'x', at }, 'y', 'fr-FR')).toBeNull(); expect(line(null, 'x', 'fr-FR')).toBeNull();
  });
});
