// Fermeture groupée (Actions.closeMany, startCloseMany), testée sans serveur ni pilote : les « sessions » sont de vrais
// process (node qui attend), le pilote est simulé — « send /exit » fait sortir le process au bout d'un moment.
import { type ChildProcess, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, test } from 'vitest';
import { Actions } from '../src/actions.ts';
import { PAGE_DIR } from './helpers.ts';
import { pageSource } from './page-source.ts';

const dir = mkdtempSync(join(tmpdir(), 'sd-fermeture-'));
mkdirSync(join(dir, 'state')); mkdirSync(join(dir, 'sessions'));
const kids: ChildProcess[] = [];
afterEach(() => { for (const k of kids.splice(0)) try { k.kill(); } catch { /* déjà sorti */ } });
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const ID = (n: number): string => `bbbbbbbb-0000-4000-8000-00000000000${n}`;
function fakeSession(): number { const k = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' }); kids.push(k); return k.pid!; }
const isAlive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** Tableau de bord réduit à ce que lit la fermeture. exitMs : délai entre /exit et la sortie du process. */
function make(open: Record<string, unknown>[], exitMs: number): Actions {
  const d = {
    sessionsDir: join(dir, 'sessions'), openSeen: new Map(), sf: (n: string) => join(dir, 'state', n),
    openSessions: async () => open.filter((s) => isAlive(s.pid as number)),
    driver: { call: async (op: string, args: any) => { if (op === 'send') setTimeout(() => { try { process.kill(args.pid); } catch { /* idem */ } }, exitMs); return 0; } },
  };
  return new Actions(d as never);
}
const idle = (pid: number, n: number): Record<string, unknown> => ({ pid, sessionId: ID(n), status: 'idle', title: 's' + n });

describe('fermeture groupée', () => {
  test('les sessions sortent ENSEMBLE : la durée est celle de la plus lente, pas la somme', async () => {
    const p = [fakeSession(), fakeSession(), fakeSession()];
    const a = make(p.map((x, i) => idle(x, i + 1)), 1200);
    const t0 = Date.now();
    const r = await a.closeMany([...p, p[0]], 'idle');
    expect(Date.now() - t0).toBeLessThan(3000);                   // une à une : plus de 3,6 s
    expect(r).toEqual({ closed: [{ title: 's1', forced: false }, { title: 's2', forced: false }, { title: 's3', forced: false }], skipped: [] });
    expect(p.some(isAlive)).toBe(false);
    const log = readFileSync(join(dir, 'state', 'sessions-dashboard-sent.jsonl'), 'utf8').trim().split(/\r?\n/);
    expect(log.slice(-3).map((l) => JSON.parse(l).text)).toEqual(['(fermeture)', '(fermeture)', '(fermeture)']);
  });

  test('au-delà d’un lot, rien ne passe en silence : les sessions sont fermées lot après lot', async () => {
    const p = [fakeSession(), fakeSession(), fakeSession()];
    const a = make(p.map((x, i) => idle(x, i + 1)), 100);
    a.batchMax = 2;
    const r = await a.closeMany(p, 'idle');
    expect(r).toEqual({ closed: [{ title: 's1', forced: false }, { title: 's2', forced: false }, { title: 's3', forced: false }], skipped: [] });
    expect(p.some(isAlive)).toBe(false);
  });

  test('en fond : réponse immédiate, avancement publié, une seule à la fois, bilan à la fin', async () => {
    const p1 = fakeSession(), p2 = fakeSession(), busy = fakeSession();
    const a = make([idle(p1, 1), idle(p2, 2), { pid: busy, sessionId: ID(3), status: 'busy', title: 'travaille' }], 800);
    const s = a.startCloseMany([p1, p2, busy], 'idle');
    expect(s.reply).toEqual({ started: true, id: 1, total: 3 });
    expect(a.closeJob).toMatchObject({ id: 1, total: 3, running: true, result: null });
    expect(isAlive(p1) && isAlive(p2)).toBe(true);                // rien n'a encore attendu
    expect(a.startCloseMany([p1], 'idle').reply).toEqual({ error: 'une fermeture groupée est déjà en cours' });
    await s.done;
    expect(a.closeJob).toMatchObject({ id: 1, total: 3, settled: 3, running: false });
    expect(a.closeJob!.result).toEqual({ closed: [{ title: 's1', forced: false }, { title: 's2', forced: false }],
      skipped: [{ title: 'travaille', why: "n'est plus inactive (statut busy)" }] });
    expect(isAlive(busy)).toBe(true);
    expect(a.startCloseMany([], 'idle').reply).toMatchObject({ started: true, id: 2, total: 0 });   // la suivante peut partir
  });
});

describe("fermeture d'une session en fond", () => {
  test('réponse avant même la frappe de /exit : ni le relevé des onglets ni le pilote ne sont attendus', async () => {
    const p = fakeSession(); const ops: string[] = [];
    const d = {
      sessionsDir: join(dir, 'sessions'), openSeen: new Map(), sf: (n: string) => join(dir, 'state', n),
      openSessions: async () => [idle(p, 1)].filter((s) => isAlive(s.pid as number)),
      driver: { call: async (op: string, args: any) => {                 // pilote lent : 400 ms par appel
        ops.push(op); await new Promise((r) => setTimeout(r, 400));
        if (op === 'send') process.kill(args.pid);
        return op === 'procs' ? [] : 0;
      } },
    };
    const a = new Actions(d as never); a.posix = false;
    const t0 = Date.now();
    const s = await a.startClose(p, false);
    expect(Date.now() - t0).toBeLessThan(300);
    expect(s.reply).toEqual({ started: true, id: 1 });
    expect(ops.includes('send')).toBe(false);                     // /exit n'est pas encore tapé
    expect(a.closesView()).toMatchObject([{ id: 1, pid: p, running: true }]);
    await s.done;
    expect(ops).toContain('send');
    expect(a.closesView()[0]!.result).toEqual({ error: null, forced: false });
  });
  test('invite non vide : connue à la frappe seulement, le refus arrive par le résultat', async () => {
    const p = fakeSession();
    const d = {
      sessionsDir: join(dir, 'sessions'), openSeen: new Map(), sf: (n: string) => join(dir, 'state', n),
      openSessions: async () => [idle(p, 1)], driver: { call: async (op: string) => (op === 'send' ? 5 : 0) },
    };
    const a = new Actions(d as never);
    const s = await a.startClose(p, false);
    expect(s.reply).toEqual({ started: true, id: 1 });
    await s.done;
    expect(a.closesView()[0]).toMatchObject({ running: false, result: { error: "l'invite de la session n'est pas vide (brouillon, menu ou dialogue ouvert)", needForce: true } });
    expect(isAlive(p)).toBe(true);
    expect((await a.startClose(p, true)).reply).toMatchObject({ started: true, id: 2 });   // confirmée : la suivante part
  });
  test('session publiée « en cours » dès la réponse, résultat à la fin', async () => {
    const p = fakeSession();
    const a = make([idle(p, 1)], 800);
    const t0 = Date.now();
    const s = await a.startClose(p, false);
    expect(Date.now() - t0).toBeLessThan(500);                    // la sortie (800 ms) n'a pas été attendue
    expect(s.reply).toEqual({ started: true, id: 1 });
    expect(isAlive(p)).toBe(true);
    expect(a.closesView()).toMatchObject([{ id: 1, pid: p, sessionId: ID(1), title: 's1', running: true, result: null }]);
    expect((await a.startClose(p, false)).reply).toEqual({ error: 'la fermeture de cette session est déjà en cours' });
    await s.done;
    expect(isAlive(p)).toBe(false);
    expect(a.closesView()).toMatchObject([{ id: 1, running: false, result: { error: null, forced: false } }]);
    expect(a.closesView(Date.now() + 61000)).toEqual([]);         // oubliée une minute après la fin
  });
  test('refus et confirmation à demander : réponse directe, rien en fond', async () => {
    const busy = fakeSession(), sched = fakeSession();
    const a = make([{ pid: busy, sessionId: ID(1), status: 'busy', title: 'travaille' }, { ...idle(sched, 2), scheduled: [{ durable: false }] }], 100);
    expect(await a.startClose(busy, false)).toEqual({ reply: { error: 'la session travaille (statut busy)', needForce: true } });
    expect((await a.startClose(sched, false)).reply).toMatchObject({ needForce: true, jobs: 1 });
    expect((await a.startClose(4000001, false)).reply).toEqual({ error: 'session introuvable' });
    expect(a.closesView()).toEqual([]);
    expect(isAlive(busy) && isAlive(sched)).toBe(true);
  });
  test('de force : le process est arrêté en fond, et le résultat le dit', async () => {
    const p = fakeSession();
    const a = make([{ pid: p, sessionId: ID(1), status: 'busy', title: 'travaille' }], 100);
    const s = await a.startClose(p, true);
    expect(s.reply).toMatchObject({ started: true });
    await s.done;
    expect(isAlive(p)).toBe(false);
    expect(a.closesView()[0]!.result).toEqual({ error: null, forced: true });
  });
  test('la fermeture attendue (close) rend le même résultat qu’avant', async () => {
    const p = fakeSession();
    expect(await make([idle(p, 1)], 100).close(p, false)).toEqual({ error: null, forced: false });
    expect(isAlive(p)).toBe(false);
  });
});

describe("page : fermeture d'une session en fond", () => {
  const js = pageSource();
  const cut = (re: RegExp): string => { const m = re.exec(js); expect(m).not.toBeNull(); return m![0]; };
  const T = (fr: string): string => fr;
  test('résultat en une ligne : fermée, arrêtée, refusée', () => {
    const f = new Function('T', cut(/\nfunction closeOneSummary\(r, name\) \{[\s\S]*?\n\}\r?\n/) + '; return closeOneSummary;')(T);
    expect(f({ error: null, forced: false }, 'HD-111111')).toBe('« HD-111111 » fermée — reprenable depuis « Fermées »');
    expect(f({ error: null, forced: true }, 'HD-111111')).toBe('« HD-111111 » arrêtée — reprenable depuis « Fermées »');
    expect(f({ error: "le process n'a pas pu être arrêté" }, 'x')).toBe("non fermée : le process n'a pas pu être arrêté");
  });
  test('refus : la confirmation à demander, une fois ; sinon l’erreur seule', () => {
    const f = new Function('T', cut(/\nfunction closeQuestion\(r, force, sched\) \{[\s\S]*?\n\}\r?\n/) + '; return closeQuestion;')(T);
    expect(f({ error: 'une tâche programmée attend', needForce: true, jobs: 1 }, false, '• 9 h')).toEqual({ text: 'une tâche programmée attend.\n\n• 9 h\n\nFermer quand même ? Elle ne s’exécutera pas.', ok: 'Fermer quand même', danger: false });
    expect(f({ error: 'invite non vide', needForce: true }, false, '')).toMatchObject({ ok: 'Arrêter de force', danger: true });
    expect(f({ error: 'invite non vide', needForce: true }, true, '')).toBeNull();      // déjà confirmée : pas de boucle de questions
    expect(f({ error: 'session introuvable' }, false, '')).toBeNull();
  });
  test('une session est « en fermeture » tant que le serveur publie la sienne en cours', () => {
    const f = new Function(cut(/\nfunction closeRunningFor\(closes, pid\) \{[\s\S]*?\n\}\r?\n/) + '; return closeRunningFor;')();
    const closes = [{ pid: 11, running: true }, { pid: 12, running: false }];
    expect(f(closes, 11)).toBe(true);
    expect(f(closes, 12)).toBe(false);
    expect(f(closes, 13)).toBe(false);
    expect(f(undefined, 11)).toBe(false);
  });
});

describe('page : fermeture groupée en fond', () => {
  const js = pageSource();
  const cut = (re: RegExp): string => { const m = re.exec(js); expect(m).not.toBeNull(); return m![0]; };
  const T = (fr: string): string => fr;
  const plural = (n: number, one: string, many: string): string => n + ' ' + (n > 1 ? many : one);
  test('bouton : avancement pendant la fermeture, libellé ordinaire sinon', () => {
    const f = new Function('T', cut(/\nfunction closeBtnLabel\(c, idle\) \{[\s\S]*?\n\}\r?\n/) + '; return closeBtnLabel;')(T);
    expect(f({ running: true, settled: 1, total: 4 }, 'Fermer')).toBe('Fermeture en cours… 1/4');
    expect(f({ running: false, settled: 4, total: 4 }, 'Fermer')).toBe('Fermer');
    expect(f(null, 'Fermer')).toBe('Fermer');
  });
  test('bilan : fermées, arrêtées faute de réponse, sautées ; échec dit', () => {
    const f = new Function('T', 'plural', cut(/\nfunction closeSummary\(r\) \{[\s\S]*?\n\}\r?\n/) + '; return closeSummary;')(T, plural);
    expect(f({ closed: [{ forced: false }, { forced: true }], skipped: [{}] })).toBe('2 sessions fermées (dont 1 arrêtée(s) faute de réponse à /exit) · 1 sautée(s)');
    expect(f({ closed: [{ forced: false }], skipped: [] })).toBe('1 session fermée');
    expect(f({ closed: [], skipped: [], error: 'x' })).toBe('fermeture groupée en échec : x');
  });
});

describe("l'onglet ouvert par Sessions Desk se ferme avec sa session", () => {
  /** shellCmd : ligne de commande du shell parent ; other : une autre session tourne dans ce shell. */
  async function run(shellCmd: string, other = false): Promise<{ keys: unknown[]; shell: number }> {
    const shell = fakeSession(), sess = fakeSession(), twin = other ? fakeSession() : 0;
    const keys: unknown[] = [];
    const d = {
      sessionsDir: join(dir, 'sessions'), openSeen: new Map(), sf: (n: string) => join(dir, 'state', n),
      openSessions: async () => [idle(sess, 7)].filter((s) => isAlive(s.pid as number)),
      driver: { call: async (op: string, args: any) => {
        if (op === 'send') { setTimeout(() => { try { process.kill(args.pid); } catch { /* idem */ } }, 100); return 0; }
        if (op === 'procs' && args.name === 'pwsh') return [{ pid: shell, commandLine: shellCmd, parent: 1 }];
        if (op === 'procs' && args.name === 'claude') return [{ pid: sess, parent: shell }, ...(twin ? [{ pid: twin, parent: shell }] : [])].filter((p) => isAlive(p.pid));
        if (op === 'procs') return [];
        if (op === 'sendKeys') { keys.push(args); return 0; }
        return 0;
      } },
    };
    const a = new Actions(d as never); a.posix = false; a.promptWaitMs = 50;
    expect(await a.closeMany([sess], 'idle')).toEqual({ closed: [{ title: 's7', forced: false }], skipped: [] });
    await new Promise((r) => setTimeout(r, 400));
    return { keys, shell };
  }
  test('nouvelle session (-EncodedCommand) : exit tapé dans son shell', async () => {
    const { keys, shell } = await run('"C:\\pwsh.exe" -NoExit -EncodedCommand ABC=');
    expect(keys).toEqual([{ pid: shell, items: ['exit', '\u0001Enter'] }]);
  });
  test('reprise (-Command "claude … --resume") : exit tapé aussi', async () => {
    const { keys } = await run('pwsh -NoExit -Command "claude --resume x"');
    expect(keys).toHaveLength(1);
  });
  test("terminal ouvert par l'utilisateur : rien n'est tapé", async () => {
    expect((await run('"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -NoLogo')).keys).toEqual([]);
  });
  test('une autre session tourne dans le même shell : rien n\'est tapé', async () => {
    expect((await run('pwsh -NoExit -EncodedCommand ABC=', true)).keys).toEqual([]);
  });
});
