// Relance automatique des sessions en retard d'une version de Claude Code (réglage `autoRestart`) : le réglage, le
// choix des sessions (PUR), et la boucle — une à la fois, une ligne de bilan, arrêt si une session ne revient pas.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { parseAutoClose } from '../src/auto-close.ts';
import { autoRestartDue, autoRestartKey, inHours, parseAutoRestart, parseHours, type RestartContext } from '../src/auto-restart.ts';
import { PROTECTED } from '../src/config-edit.ts';
import { RelaunchLater } from '../src/relaunch-later.ts';
import type { Session } from '../src/state.ts';
import { Watch } from '../src/watch.ts';

const MIN = 60_000, DAY = 86_400_000, NOW = new Date(2026, 10, 20, 4, 0).getTime();
const SID = '11111111-1111-4111-8111-111111111111', SID2 = '22222222-2222-4222-8222-222222222222';
const sess = (o: Record<string, unknown> = {}): Session => ({ pid: 101, sessionId: SID, title: 'Chantier A', status: 'idle', statusSince: NOW - 300 * MIN, startedAt: NOW - 5 * DAY, version: '2.1.357', headless: false, scheduled: [], queued: [], ...o }) as unknown as Session;
const none: RestartContext = { held: new Map(), refused: new Set(), seen: new Map(), keep: new Set() };
const rule = parseAutoRestart({ autoRestart: {} });
const due = (o: Record<string, unknown> = {}, c: Partial<RestartContext> = {}, r = rule, v: string | null = '2.1.358') => autoRestartDue([sess(o)], r, v, { ...none, ...c }, NOW).length;

describe('parseAutoRestart', () => {
  test('absente ou mal décrite : éteinte ; présente : allumée, valeurs par défaut', () => {
    for (const raw of [null, {}, { autoRestart: true }, { autoRestart: [] }]) expect(parseAutoRestart(raw).enabled).toBe(false);
    expect(rule).toEqual({ enabled: true, idleMinutes: 120, everyDays: 3, hours: null });
    expect(parseAutoRestart({ autoRestart: { enabled: false } }).enabled).toBe(false);
    expect(parseAutoRestart({ autoRestart: { idleMinutes: 1, everyDays: 0 } })).toMatchObject({ idleMinutes: 120, everyDays: 3 });
  });
  test('plage illisible : éteinte, jamais « à toute heure »', () => {
    for (const hours of ['3h-6h', '25:00-06:00', '03:00-03:00', null, 3]) expect(parseAutoRestart({ autoRestart: { hours } }).enabled).toBe(false);
    expect(parseAutoRestart({ autoRestart: { hours: '03:00-06:00' } })).toMatchObject({ enabled: true, hours: [180, 360] });
  });
  test('réglage protégé : la page ne le change pas', () => { expect(PROTECTED).toContain('autoRestart'); });
});

test('inHours : borne de fin exclue, plage qui passe minuit', () => {
  const at = (h: number, m = 0) => new Date(2026, 10, 20, h, m).getTime();
  const day = parseHours('03:00-06:00'), night = parseHours('22:00-05:00');
  expect([at(2, 59), at(3), at(5, 59), at(6)].map((t) => inHours(day, t))).toEqual([false, true, true, false]);
  expect([at(21, 59), at(22), at(0), at(4, 59), at(5)].map((t) => inHours(night, t))).toEqual([false, true, true, true, false]);
  expect(inHours(null, at(12))).toBe(true);
});

describe('autoRestartDue', () => {
  test('en retard, au repos, process assez vieux : à relancer ; réglage éteint, à jour ou version inconnue : non', () => {
    expect(due()).toBe(1);
    expect(due({}, {}, parseAutoRestart(null))).toBe(0);
    expect(due({ version: '2.1.358' })).toBe(0);
    expect(due({ version: '2.1.360' })).toBe(0);
    expect(due({ version: null })).toBe(0);
    expect(due({}, {}, rule, null)).toBe(0);
    expect(due({}, {}, rule, '2.2.0-beta.1')).toBe(0);
  });
  test('au travail, bloquée, automate, lue il y a peu, démarrée il y a peu, hors plage : non', () => {
    for (const status of ['busy', 'waiting', 'shell']) expect(due({ status })).toBe(0);
    expect(due({ headless: true })).toBe(0);
    expect(due({ statusSince: NOW - 119 * MIN })).toBe(0);
    expect(due({}, { seen: new Map([[SID, NOW - 5 * MIN]]) })).toBe(0);
    expect(due({ startedAt: NOW - 2 * DAY })).toBe(0);
    expect(due({ startedAt: null })).toBe(0);
    expect(due({}, {}, parseAutoRestart({ autoRestart: { hours: '05:00-06:00' } }))).toBe(0);
  });
  test('tâche programmée ou sous-agent, message en file, réponse à remettre, gardée, déjà refusée à ce tour : non', () => {
    expect(due({ scheduled: [{ kind: 'cron', durable: false }] })).toBe(0);
    expect(due({ scheduled: [{ kind: 'cron', durable: true }] })).toBe(1);
    expect(due({ queued: [{ text: 'suite' }] })).toBe(0);
    expect(due({}, { held: new Map([[SID, 'replied']]) })).toBe(0);
    expect(due({}, { held: new Map([[SID, 'open']]) })).toBe(1);
    expect(due({}, { keep: new Set([SID]) })).toBe(0);
    expect(due({}, { refused: new Set([autoRestartKey(sess())]) })).toBe(0);
    expect(due({ statusSince: NOW - 200 * MIN }, { refused: new Set([autoRestartKey(sess())]) })).toBe(1);
  });
  test('la plus ancienne au repos d’abord', () => {
    expect(autoRestartDue([sess(), sess({ sessionId: SID2, statusSince: NOW - 900 * MIN })], rule, '2.1.358', none, NOW).map((s) => s.sessionId)).toEqual([SID2, SID]);
  });
});

describe('Watch : relance automatique', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sd-auto-restart-')); afterAll(() => rmSync(dir, { recursive: true, force: true }));
  let n = 0;
  const settle = (): Promise<void> => new Promise((ok) => setTimeout(ok, 10));
  const make = (r = rule, primary = true) => {
    const calls: string[] = [], ran: number[] = [];
    const d = {
      cfg: { primary, autoRestart: r, autoClose: parseAutoClose(null), autoLaunch: { suggestions: [], afterSeconds: 20 }, notifyAfterSeconds: 0, notifyDoneAfterMinutes: 0, modules: {}, url: 'http://localhost:1/' },
      notifs: [] as { kind: string; title: string; text: string }[], metaCache: new Map(), gitState: {}, stops: new Map(),
      readPrState() { /* rien */ }, launches: { takeAlerts: () => [] }, sf: (x: string) => join(dir, `${n}-${x}`), waits: null,
      driver: { call: async (op: string) => { calls.push(op); return op === 'idleSeconds' ? 9999 : null; } }, setSeen() { /* rien */ }, seen: new Map<string, number>(),
    };
    const w = new Watch(d as never, { enabled: false } as never);
    w.later = new RelaunchLater(join(dir, `later-${n++}.json`)); w.installed = () => '2.1.358';
    w.relaunch = async (pid) => { ran.push(pid); return { relaunched: [{}], skipped: [] }; };
    return { d, w, ran, calls };
  };
  const two = (): Session[] => [sess(), sess({ pid: 102, sessionId: SID2, title: 'Chantier B', statusSince: NOW - 200 * MIN })];
  const fresh = (s: Session): Session => ({ ...s, version: '2.1.358' }) as Session;

  test('une à la fois, puis une seule ligne de bilan, sans toast', async () => {
    const { d, w, ran, calls } = make(); const [a, b] = two() as [Session, Session];
    await w.tick({ now: NOW, sessions: [a, b] }); await settle();
    expect(ran).toEqual([101]);
    await w.tick({ now: NOW, sessions: [fresh(a), b] }); await settle();
    expect([ran, d.notifs]).toEqual([[101, 102], []]);
    await w.tick({ now: NOW, sessions: [fresh(a), fresh(b)] }); await settle();
    expect(d.notifs.map((x) => [x.kind, x.title])).toEqual([['auto', 'Claude Code v2.1.358 : 2 session(s) relancée(s) automatiquement']]);
    expect(calls).not.toContain('toast');
  });
  test('refusée (brouillon) : pas retentée, les autres suivent, le bilan la nomme', async () => {
    const { d, w, ran } = make(); const [a, b] = two() as [Session, Session];
    w.relaunch = async (pid) => { ran.push(pid); return pid === 101 ? { relaunched: [], skipped: [{ why: 'invite non vide' }] } : { relaunched: [{}], skipped: [] }; };
    await w.tick({ now: NOW, sessions: [a, b] }); await settle(); await w.tick({ now: NOW, sessions: [a, b] }); await settle();
    await w.tick({ now: NOW, sessions: [a, fresh(b)] }); await settle();
    expect(ran).toEqual([101, 102]);
    expect(d.notifs.map((x) => x.text)).toEqual(['1 laissée(s) : Chantier A (invite non vide)']);
  });
  test('pas revenue : tout s’arrête, avec un toast, jusqu’à une autre version installée', async () => {
    const { w, ran, calls } = make(); const [a, b] = two() as [Session, Session];
    w.relaunch = async (pid) => { ran.push(pid); return { relaunched: [], skipped: [{ why: 'pas réapparue', lost: true }] }; };
    await w.tick({ now: NOW, sessions: [a, b] }); await settle(); await w.tick({ now: NOW, sessions: [b] }); await settle();
    expect(ran).toEqual([101]);
    expect(calls).toContain('toast');
    w.installed = () => '2.1.359';
    await w.tick({ now: NOW, sessions: [b] }); await settle();
    expect(ran).toEqual([101, 102]);
  });
  test('réglage éteint, instance de lecture, relance groupée en cours, redémarrage prévu, demande déjà posée : rien', async () => {
    for (const set of [(m: ReturnType<typeof make>) => { m.d.cfg.autoRestart = parseAutoRestart(null); }, (m: ReturnType<typeof make>) => { m.d.cfg.primary = false; },
      (m: ReturnType<typeof make>) => { m.w.busy = () => true; }, (m: ReturnType<typeof make>) => { m.w.held = () => true; }, (m: ReturnType<typeof make>) => { m.w.installed = null; }]) {
      const m = make(); set(m); await m.w.tick({ now: NOW, sessions: two() }); await settle();
      expect(m.ran).toEqual([]);
    }
  });
});
