// Relance à la fin du tour (src/relaunch-later.ts, Watch) et compte d'une session (src/usage.ts) : le sort d'une
// demande, la liste gardée sur disque, une relance à la fois, un refus jamais retenté au même tour ; depuis quand le
// compte connecté l'est, et quelles sessions sont restées sur l'ancien. Sans serveur ni pilote.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { parseAutoClose } from '../src/auto-close.ts';
import { ACTIONS, REMOTE_OK } from '../src/http.ts';
import { applyMcpLine, newFold } from '../src/mcp.ts';
import { quotaDialog } from '../src/blocked.ts';
import { LATER_GONE_MS, LATER_MAX_MS, laterKey, laterStep, quotaBlocked, RelaunchLater } from '../src/relaunch-later.ts';
import type { Session } from '../src/state.ts';
import { accountSince, onFormerAccount, readAccountSince } from '../src/usage.ts';
import { Watch } from '../src/watch.ts';

const NOW = 1_800_000_000_000, MIN = 60_000;
const SID = '11111111-1111-1111-1111-111111111111', SID2 = '22222222-2222-2222-2222-222222222222';
const dir = mkdtempSync(join(tmpdir(), 'sd-later-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const sess = (o: Partial<Session> & Record<string, unknown> = {}): Session => ({
  pid: 101, sessionId: SID, title: 'Chantier A', status: 'busy', headless: false, gitDir: '', done: false, git: null, prInfo: null,
  statusSince: NOW - 5 * MIN, startedAt: NOW - 60 * MIN, reply: null, name: null, cwd: null, ...o,
}) as Session;
const AT = NOW - 10 * MIN;

describe('laterStep', () => {
  test('au travail, bloquée, commande en arrière-plan : on attend, et on dit quoi', () => {
    expect(laterStep(AT, sess(), undefined, NOW)).toEqual({ kind: 'wait', why: 'au travail' });
    expect(laterStep(AT, sess({ status: 'waiting' }), undefined, NOW)).toEqual({ kind: 'wait', why: 'bloquée sur une question' });
    expect(laterStep(AT, sess({ status: 'shell' }), undefined, NOW)).toEqual({ kind: 'wait', why: 'commande en arrière-plan en cours' });
  });
  test('bloquée sur le dialogue de limite d’usage : dit comme tel', () => {
    expect(laterStep(AT, sess({ status: 'waiting', apiError: 'rate_limit' }), undefined, NOW)).toEqual({ kind: 'wait', why: 'bloquée sur le dialogue de limite d’usage' });
    expect(quotaBlocked(sess({ status: 'idle', apiError: 'rate_limit' }))).toBe(false);
    expect(quotaBlocked(sess({ status: 'waiting', apiError: 'server_error' }))).toBe(false);
  });
  test('commande de fond : nommée si le hook « Stop » l’a dite ; passé 2 h, dite sans fin possible (pas de limite dans un terminal)', () => {
    const tasks = [{ type: 'agent', description: 'revue', command: null, status: 'running' }, { type: 'shell', description: '', command: 'npm run dev', status: 'running' }];
    expect(laterStep(AT, sess({ status: 'shell', bgTasks: tasks }), undefined, NOW)).toEqual({ kind: 'wait', why: 'commande en arrière-plan en cours : npm run dev' });
    expect(laterStep(AT, sess({ status: 'shell', bgTasks: tasks, statusSince: NOW - 150 * MIN }), undefined, NOW))
      .toEqual({ kind: 'wait', why: "commande en arrière-plan en cours : npm run dev — depuis 2 h ; sans limite de temps dans un terminal, elle peut ne jamais finir (une relance à la main l'arrête)" });
    expect(laterStep(AT, sess({ status: 'shell', statusSince: NOW - 119 * MIN }), undefined, NOW)).toEqual({ kind: 'wait', why: 'commande en arrière-plan en cours' });
  });
  test('au repos : relancée, une fois le statut posé depuis 3 s', () => {
    expect(laterStep(AT, sess({ status: 'idle', statusSince: NOW - 1000 }), undefined, NOW)).toEqual({ kind: 'wait', why: 'fin de tour' });
    expect(laterStep(AT, sess({ status: 'idle', statusSince: NOW - 3000 }), undefined, NOW)).toEqual({ kind: 'due' });
  });
  test('refusée à ce tour : on attend le suivant, avec la raison', () => {
    expect(laterStep(AT, sess({ status: 'idle' }), 'invite non vide', NOW)).toEqual({ kind: 'wait', why: 'invite non vide' });
  });
  test('la demande tombe : session fermée, déjà redémarrée depuis (sans rien dire), automate, 12 h passées', () => {
    expect(laterStep(AT, undefined, undefined, NOW)).toMatchObject({ kind: 'drop', why: 'session fermée entre-temps' });
    expect(laterStep(AT, sess({ startedAt: AT + 1 }), undefined, NOW)).toEqual({ kind: 'drop', why: null });
    expect(laterStep(AT, sess({ headless: true }), undefined, NOW)).toMatchObject({ kind: 'drop' });
    expect(laterStep(NOW - LATER_MAX_MS - 1, sess({ startedAt: NOW - 2 * LATER_MAX_MS }), undefined, NOW).kind).toBe('drop');
    expect(laterStep(NOW - LATER_MAX_MS + MIN, sess({ startedAt: NOW - 2 * LATER_MAX_MS }), undefined, NOW).kind).toBe('wait');
  });
});

describe('RelaunchLater : la liste des demandes', () => {
  test('posée, gardée sur disque, relue par un autre serveur ; une demande déjà posée garde son heure', () => {
    const file = join(dir, 'later-a.json'), a = new RelaunchLater(file);
    expect(a.set([SID, 'pas-un-identifiant', 42, SID2], true, NOW)).toBe(2);
    expect(a.set([SID], true, NOW + MIN)).toBe(2);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ [SID]: NOW, [SID2]: NOW });
    const b = new RelaunchLater(file);
    expect(b.entries()).toEqual([[SID, NOW], [SID2, NOW]]);
    b.why.set(SID, 'au travail');
    expect(b.view()).toEqual({ [SID]: { at: NOW, why: 'au travail' }, [SID2]: { at: NOW } });
    expect(b.set([SID], false, NOW)).toBe(1);
    b.drop(SID2);
    expect(new RelaunchLater(file).view()).toEqual({});
  });
  test('fichier illisible ou d’une autre forme : aucune demande', () => {
    const file = join(dir, 'later-b.json');
    writeFileSync(file, JSON.stringify({ [SID]: 'hier', autre: NOW, [SID2]: NOW }));
    expect(new RelaunchLater(file).entries()).toEqual([[SID2, NOW]]);
    writeFileSync(file, '[1, 2');
    expect(new RelaunchLater(file).entries()).toEqual([]);
  });
  test('la route : une action, pas une lecture', () => {
    expect(ACTIONS.has('/api/relaunch-later')).toBe(true);
    expect(REMOTE_OK.has('/api/relaunch-later')).toBe(false);
  });
});

describe('Watch : relance à la fin du tour', () => {
  let n = 0;
  const fake = () => ({
    cfg: { primary: true, autoClose: parseAutoClose(null), autoLaunch: { suggestions: [], afterSeconds: 20 }, notifyAfterSeconds: 0, notifyDoneAfterMinutes: 0, modules: {}, url: 'http://localhost:1/' },
    notifs: [] as { kind: string; title: string; text: string }[], metaCache: new Map(), gitState: {}, stops: new Map(),
    readPrState() { /* rien */ }, launches: { takeAlerts: () => [] }, sf: (x: string) => join(dir, x), waits: null,
    driver: { call: async (op: string) => (op === 'idleSeconds' ? 9999 : null) }, setSeen() { /* rien */ }, seen: new Map<string, number>(),
  });
  const settle = (): Promise<void> => new Promise((ok) => setTimeout(ok, 10));
  const make = () => {
    const d = fake(), w = new Watch(d as never, { enabled: false } as never), later = new RelaunchLater(join(dir, `watch-${n++}.json`)), ran: number[] = [];
    w.later = later;
    return { d, w, later, ran };
  };
  const idle = (o: Record<string, unknown> = {}): Session => sess({ status: 'idle', statusSince: NOW - MIN, ...o });

  test('rien tant qu’elle travaille ; relancée une fois au repos, la demande tombe, notée sans toast', async () => {
    const { d, w, later, ran } = make();
    w.relaunch = async (pid) => { ran.push(pid); return { relaunched: [{ title: 'Chantier A', sameTab: true }], skipped: [] }; };
    later.set([SID], true, AT);
    await w.tick({ now: NOW, sessions: [sess()] }); await settle();
    expect(ran).toEqual([]);
    expect(later.view()).toEqual({ [SID]: { at: AT, why: 'au travail' } });
    await w.tick({ now: NOW, sessions: [idle()] }); await settle();
    expect(ran).toEqual([101]);
    expect(later.view()).toEqual({});
    expect(d.notifs.map((x) => [x.kind, x.title])).toEqual([['auto', 'Chantier A : relancée à la fin de son tour']]);
  });

  test('une relance à la fois ; la suivante au passage d’après', async () => {
    const { w, later, ran } = make(); let release: (() => void) | null = null;
    w.relaunch = (pid) => new Promise((ok) => { ran.push(pid); release = () => ok({ relaunched: [{}], skipped: [] }); });
    later.set([SID, SID2], true, AT);
    const two = (): Session[] => [idle(), idle({ pid: 102, sessionId: SID2, title: 'Chantier B' })];
    await w.tick({ now: NOW, sessions: two() }); await w.tick({ now: NOW, sessions: two() });
    expect(ran).toEqual([101]);
    release!(); await settle();
    await w.tick({ now: NOW, sessions: [two()[1]!] }); await settle();
    expect(ran).toEqual([101, 102]);
  });

  test('refusée (invite non vide) : notée, gardée, pas retentée avant le tour suivant', async () => {
    const { d, w, later, ran } = make();
    w.relaunch = async (pid) => { ran.push(pid); return { relaunched: [], skipped: [{ title: 'Chantier A', why: 'invite non vide' }] }; };
    later.set([SID], true, AT);
    const st = { now: NOW, sessions: [idle()] };
    await w.tick(st); await settle(); await w.tick(st); await settle();
    expect(ran).toEqual([101]);
    expect(later.view()).toEqual({ [SID]: { at: AT, why: 'invite non vide' } });
    expect(d.notifs.map((x) => x.title)).toEqual(['Chantier A : pas relancée à la fin de son tour']);
    await w.tick({ now: NOW + MIN, sessions: [idle({ statusSince: NOW + MIN - 5000 })] }); await settle();   // tour suivant fini
    expect(ran).toEqual([101, 101]);
    expect(laterKey(idle())).not.toBe(laterKey(idle({ statusSince: NOW })));
  });

  const stuck = (o: Record<string, unknown> = {}): Session => sess({ status: 'waiting', apiError: 'rate_limit', ...o });
  test('bloquée sur le dialogue de limite d’usage : le serveur le ferme, une fois, puis relance quand elle est au repos', async () => {
    const { d, w, later, ran } = make(), closed: number[] = [];
    w.relaunch = async (pid) => { ran.push(pid); return { relaunched: [{}], skipped: [] }; };
    w.closeQuota = async (pid) => { closed.push(pid); return null; };
    later.set([SID], true, AT);
    await w.tick({ now: NOW, sessions: [stuck()] }); await settle(); await w.tick({ now: NOW, sessions: [stuck()] }); await settle();
    expect(closed).toEqual([101]);
    expect(ran).toEqual([]);
    expect(d.notifs.map((x) => x.title)).toEqual(['Chantier A : dialogue de limite d’usage fermé']);
    await w.tick({ now: NOW + MIN, sessions: [idle({ apiError: 'rate_limit', statusSince: NOW + MIN - 5000 })] }); await settle();
    expect(ran).toEqual([101]);
    expect(later.view()).toEqual({});
  });
  test('un autre dialogue à l’écran : refusé, dit dans la demande, pas retenté à ce tour ; une question ordinaire n’est jamais touchée', async () => {
    const { d, w, later, ran } = make(), closed: number[] = [];
    w.relaunch = async (pid) => { ran.push(pid); return { relaunched: [{}], skipped: [] }; };
    w.closeQuota = async (pid) => { closed.push(pid); return 'autre dialogue'; };
    later.set([SID, SID2], true, AT);
    const two = (): Session[] => [stuck(), sess({ pid: 102, sessionId: SID2, title: 'Chantier B', status: 'waiting' })];
    await w.tick({ now: NOW, sessions: two() }); await settle(); await w.tick({ now: NOW, sessions: two() }); await settle();
    expect(closed).toEqual([101]);
    expect(later.view()).toEqual({ [SID]: { at: AT, why: 'bloquée sur le dialogue de limite d’usage — non fermé : autre dialogue' }, [SID2]: { at: AT, why: 'bloquée sur une question' } });
    expect(d.notifs.map((x) => x.title)).toEqual(['Chantier A : dialogue de limite d’usage non fermé']);
  });
  test('sans demande de relance, ou sans la fermeture branchée : rien n’est touché', async () => {
    const { w, later, ran } = make(), closed: number[] = [];
    w.relaunch = async (pid) => { ran.push(pid); return { relaunched: [{}], skipped: [] }; };
    w.closeQuota = async (pid) => { closed.push(pid); return null; };
    await w.tick({ now: NOW, sessions: [stuck()] }); await settle();
    w.closeQuota = null; later.set([SID], true, AT);
    await w.tick({ now: NOW, sessions: [stuck()] }); await settle();
    expect([closed, ran]).toEqual([[], []]);
  });

  test('liste des sessions vide à une passe (pilote muet) : aucune demande ne tombe ; la session revenue, le délai repart', async () => {
    const { d, w, later, ran } = make();
    w.relaunch = async (pid) => { ran.push(pid); return { relaunched: [{}], skipped: [] }; };
    later.set([SID, SID2], true, AT);
    const two = (): Session[] => [sess(), sess({ pid: 102, sessionId: SID2, title: 'Chantier B' })];
    await w.tick({ now: NOW, sessions: [] }); await settle();
    await w.tick({ now: NOW + LATER_GONE_MS - 1000, sessions: [] }); await settle();
    await w.tick({ now: NOW + LATER_GONE_MS, sessions: two() }); await settle();
    await w.tick({ now: NOW + LATER_GONE_MS + 1000, sessions: [] }); await settle();
    expect(Object.keys(later.view())).toEqual([SID, SID2]);
    expect([ran, d.notifs]).toEqual([[], []]);
  });

  test('session fermée entre-temps : la demande tombe et on le dit ; déjà redémarrée : elle tombe sans rien dire', async () => {
    const { d, w, later, ran } = make();
    w.relaunch = async (pid) => { ran.push(pid); return { relaunched: [{}], skipped: [] }; };
    later.set([SID, SID2], true, AT);
    const other = (): Session[] => [idle({ pid: 102, sessionId: SID2, title: 'Chantier B', startedAt: AT + MIN })];
    await w.tick({ now: NOW, sessions: other() }); await settle();
    expect(later.view()).toEqual({ [SID]: { at: AT } });          // absente à une passe : pas encore dite fermée
    expect(d.notifs).toEqual([]);
    await w.tick({ now: NOW + LATER_GONE_MS, sessions: other() }); await settle();
    expect(ran).toEqual([]);
    expect(later.view()).toEqual({});
    expect(d.notifs.map((x) => [x.title, x.text])).toEqual([[`${SID.slice(0, 8)} : pas relancée`, 'session fermée entre-temps']]);
  });
});

describe('quotaDialog : le dialogue de limite d’usage à l’écran', () => {
  const DIALOG = ["  ⎿  You've hit your weekly limit · resets Dec 9, 7pm (Europe/Paris)", '     /usage-credits to finish what you’re working on.', '▔'.repeat(40), '  What do you want to do?', '',
    '  ❯ 1. Stop and wait for limit to reset', '    2. Wait here, then continue automatically at Dec 9, 7pm', '    3. Switch to usage credits', '', '  Enter to confirm · Esc to cancel', ''];
  test('reconnu, curseur sur une autre option aussi', () => {
    expect(quotaDialog(DIALOG.join('\n'))).toBe(true);
    expect(quotaDialog(DIALOG.join('\r\n').replace('❯ 1.', '  1.').replace('  2. Wait', '❯ 2. Wait'))).toBe(true);
  });
  test('un autre dialogue, une invite, le même texte cité plus haut dans la conversation, rien : non', () => {
    expect(quotaDialog(['  Do you want to proceed?', '  ❯ 1. Yes', '    2. No', '', '  Esc to cancel'].join('\n'))).toBe(false);
    expect(quotaDialog([...DIALOG, ...Array.from({ length: 9 }, (_, i) => `● suite ${i}`), '─'.repeat(40), '❯ ', '─'.repeat(40)].join('\n'))).toBe(false);
    expect(quotaDialog(DIALOG.slice(0, 8).join('\n'))).toBe(false);
    expect(quotaDialog(null)).toBe(false);
  });
});

describe('compte d’une session', () => {
  test('accountSince : le premier relevé ne date rien ; une bascule est datée ; déconnecté, on garde', () => {
    expect(accountSince(null, 'a-1', NOW)).toEqual({ uuid: 'a-1', since: 0 });
    const a = { uuid: 'a-1', since: 0 };
    expect(accountSince(a, 'a-1', NOW)).toBe(a);
    expect(accountSince(a, null, NOW)).toBe(a);
    expect(accountSince(a, 'b-2', NOW)).toEqual({ uuid: 'b-2', since: NOW });
    expect(accountSince(null, null, NOW)).toBeNull();
  });
  test('readAccountSince : un identifiant et une heure, rien d’autre', () => {
    expect(readAccountSince({ uuid: 'a-1', since: 5, autre: 1 })).toEqual({ uuid: 'a-1', since: 5 });
    for (const bad of [null, 3, [], {}, { uuid: '', since: 1 }, { uuid: 'a', since: '1' }, { uuid: 'a', since: -1 }]) expect(readAccountSince(bad)).toBeNull();
  });
  test('onFormerAccount : process d’avant la bascule, sans ligne du nouveau compte depuis', () => {
    const acct = { org: 'org-b' }, since = NOW - 10 * MIN, before = NOW - 60 * MIN;
    expect(onFormerAccount({ startedAt: before, org: 'org-a', orgAt: before }, acct, since)).toBe(true);
    expect(onFormerAccount({ startedAt: before, org: null, orgAt: null }, acct, since)).toBe(true);             // transcript muet : restée
    expect(onFormerAccount({ startedAt: before, org: 'org-b', orgAt: since + MIN }, acct, since)).toBe(false);  // a retravaillé sous le nouveau
    expect(onFormerAccount({ startedAt: before, org: 'org-b', orgAt: before }, acct, since)).toBe(true);        // même organisation, ligne d'avant : aller-retour, ou deux comptes d'une organisation
    expect(onFormerAccount({ startedAt: since + 1, org: 'org-a', orgAt: before }, acct, since)).toBe(false);    // relancée depuis : sa dernière ligne date d'avant, son process non
    expect(onFormerAccount({ startedAt: before, org: 'org-a', orgAt: before }, acct, 0)).toBe(false);           // aucune bascule vue
    expect(onFormerAccount({ startedAt: before, org: 'org-a', orgAt: before }, null, since)).toBe(false);
    expect(onFormerAccount({ startedAt: 0, org: 'org-a', orgAt: before }, acct, since)).toBe(false);
  });
  test('le transcript dit l’organisation et l’heure de sa ligne', () => {
    const f = newFold();
    applyMcpLine(f, JSON.stringify({ type: 'attachment', timestamp: '2026-11-20T09:00:00.000Z', attachment: { type: 'credential_org', organizationUuid: 'org-a' } }));
    expect([f.org, f.orgAt]).toEqual(['org-a', Date.UTC(2026, 10, 20, 9)]);
    applyMcpLine(f, JSON.stringify({ type: 'attachment', attachment: { type: 'credential_org', organizationUuid: 'org-b' } }));
    expect([f.org, f.orgAt]).toEqual(['org-b', null]);
  });
});
