// Réouverture automatique après un redémarrage de la machine (réglage `autoReopen`) : le réglage, le choix des
// sessions, et la veille qui ne rouvre qu'une fois.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { autoReopenPick, MAX_UPTIME_MIN, parseAutoReopen } from '../src/auto-reopen.ts';
import { PROTECTED } from '../src/config-edit.ts';
import { Watch } from '../src/watch.ts';

const MIN = 60_000;
const offered = (n: number) => ({ at: 1, sessions: Array.from({ length: n }, (_, i) => ({ sessionId: `id-${i + 1}`, title: `Chantier ${i + 1}` })) });

describe('parseAutoReopen', () => {
  test('absente ou mal écrite : éteinte', () => {
    for (const raw of [null, {}, { autoReopen: 3 }, { autoReopen: [] }, { autoReopen: true }]) expect(parseAutoReopen(raw)).toEqual({ enabled: false, afterSeconds: 30, max: 15 });
  });
  test('présente : allumée, sauf enabled: false ; valeurs hors bornes : celles par défaut', () => {
    expect(parseAutoReopen({ autoReopen: {} })).toEqual({ enabled: true, afterSeconds: 30, max: 15 });
    expect(parseAutoReopen({ autoReopen: { afterSeconds: 0, max: 4 } })).toEqual({ enabled: true, afterSeconds: 0, max: 4 });
    expect(parseAutoReopen({ autoReopen: { enabled: false, max: 4 } })).toEqual({ enabled: false, afterSeconds: 30, max: 4 });
    for (const v of [-1, 601, '30', null]) expect(parseAutoReopen({ autoReopen: { afterSeconds: v } }).afterSeconds).toBe(30);
    for (const v of [0, 41, '5', null]) expect(parseAutoReopen({ autoReopen: { max: v } }).max).toBe(15);
  });
});

test('réglage protégé : il ouvre des programmes, la page ne le change pas', () => { expect(PROTECTED).toContain('autoReopen'); });

describe('autoReopenPick', () => {
  const rule = parseAutoReopen({ autoReopen: { max: 3 } });
  test('les plus récentes d’abord, jusqu’à max ; le reste est dit', () => {
    expect(autoReopenPick(rule, offered(2), 2 * MIN)).toEqual({ ids: ['id-1', 'id-2'], left: 0 });
    expect(autoReopenPick(rule, offered(5), 2 * MIN)).toEqual({ ids: ['id-1', 'id-2', 'id-3'], left: 2 });
  });
  test('rien à proposer, réglage éteint, ou machine démarrée depuis trop longtemps : rien', () => {
    expect(autoReopenPick(rule, null, 2 * MIN)).toEqual({ ids: [], left: 0 });
    expect(autoReopenPick(parseAutoReopen(null), offered(2), 2 * MIN)).toEqual({ ids: [], left: 2 });
    expect(autoReopenPick(rule, offered(2), (MAX_UPTIME_MIN + 1) * MIN)).toEqual({ ids: [], left: 2 });
  });
});

describe('Watch : réouverture sans clic', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sd-autoreopen-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const fake = (o: { fresh?: boolean; primary?: boolean; rule?: unknown; n?: number; uptimeMin?: number } = {}) => ({
    cfg: { primary: o.primary ?? true, autoReopen: parseAutoReopen(o.rule === undefined ? { autoReopen: { afterSeconds: 0, max: 3 } } : o.rule), autoClose: { enabled: false }, autoLaunch: { suggestions: [], afterSeconds: 20 }, notifyAfterSeconds: 0, notifyDoneAfterMinutes: 0, modules: {}, url: 'http://localhost:1/' },
    notifs: [] as { kind: string; title: string; text: string }[], metaCache: new Map(), gitState: {}, stops: new Map(),
    readPrState() { /* rien */ }, launches: { takeAlerts: () => [] }, sf: (n: string) => join(dir, n), teamsWaits: () => null,
    driver: { call: async (op: string) => (op === 'idleSeconds' ? 9999 : null) }, setSeen() { /* rien */ }, seen: new Map<string, number>(),
    rebootFresh: o.fresh ?? true, rebootView: { at: 5, value: null }, bootMs: Date.now() - (o.uptimeMin ?? 2) * MIN, rebootInfo: () => offered(o.n ?? 2),
  });
  const settle = (): Promise<void> => new Promise((ok) => setTimeout(ok, 10));
  const run = async (d: ReturnType<typeof fake>, answer: Record<string, unknown> | Error = { error: null, opened: 2, skipped: 0 }, ticks = 2) => {
    const calls: string[][] = [];
    const w = new Watch(d as never, { enabled: false } as never);
    w.reopen = async (ids) => { calls.push(ids); if (answer instanceof Error) throw answer; return answer; };
    for (let i = 0; i < ticks; i++) { await w.tick({ now: Date.now(), sessions: [] }); await settle(); }
    return calls;
  };

  test('une seule fois, notée sans toast ; la liste de la page est relue', async () => {
    const d = fake();
    expect(await run(d)).toEqual([['id-1', 'id-2']]);
    expect(d.rebootFresh).toBe(false);
    expect(d.rebootView.at).toBe(0);
    expect(d.notifs.map((n) => [n.kind, n.title, n.text])).toEqual([['auto', 'Après le redémarrage de la machine', '2 sessions rouvertes automatiquement']]);
  });
  test('plus de sessions que max, ou certaines écartées : le reste est dit proposé', async () => {
    const d = fake({ n: 5 });
    expect(await run(d, { error: null, opened: 2, skipped: 1 })).toEqual([['id-1', 'id-2', 'id-3']]);
    expect(d.notifs[0]!.text).toBe('2 sessions rouvertes automatiquement — 3 restent proposées');
  });
  test('refus ou échec : noté avec la raison, pas retenté', async () => {
    const d = fake();
    expect(await run(d, { error: 'aucune session à rouvrir', opened: 0, skipped: 2 })).toHaveLength(1);
    expect(d.notifs[0]!.text).toBe('rien n\'a été rouvert automatiquement : aucune session à rouvrir');
    const e = fake();
    expect(await run(e, new Error('terminal introuvable'))).toHaveLength(1);
    expect(e.notifs[0]!.text).toBe('rien n\'a été rouvert automatiquement : terminal introuvable');
  });
  test('avant afterSeconds : rien encore, la demande reste à faire', async () => {
    const d = fake({ rule: { autoReopen: { afterSeconds: 600 } } });
    expect(await run(d)).toEqual([]);
    expect(d.rebootFresh).toBe(true);
  });
  test('rien n’est rouvert : serveur redémarré seul, réglage éteint, machine démarrée depuis longtemps, instance à côté du principal', async () => {
    for (const d of [fake({ fresh: false }), fake({ rule: null }), fake({ uptimeMin: 45 }), fake({ primary: false })]) {
      expect(await run(d)).toEqual([]);
      expect(d.notifs).toEqual([]);
    }
  });
  test('réglage éteint au démarrage puis allumé plus tard : rien ne part après coup', async () => {
    const d = fake({ rule: null });
    expect(await run(d)).toEqual([]);
    expect(d.rebootFresh).toBe(false);
  });
});
