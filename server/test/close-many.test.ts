// Fermeture groupée (Actions.closeMany, startCloseMany), testée sans serveur ni pilote : les « sessions » sont de vrais
// process (node qui attend), le pilote est simulé — « send /exit » fait sortir le process au bout d'un moment.
import { type ChildProcess, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, test } from 'vitest';
import { Actions } from '../src/actions.ts';
import { PAGE_DIR } from './helpers.ts';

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

describe('page : fermeture groupée en fond', () => {
  const js = readFileSync(join(PAGE_DIR, 'app.js'), 'utf8');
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
