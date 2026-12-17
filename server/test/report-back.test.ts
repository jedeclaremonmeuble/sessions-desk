// Compte rendu à la session qui a lancé (src/report-back.ts, Watch) : le sort d'une demande, le message tapé, la liste
// gardée sur disque et suivie à travers une passation, un envoi à la fois et un refus retenté. Sans serveur ni pilote.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { parseAutoClose } from '../src/auto-close.ts';
import { isFromSession } from '../src/quiet.ts';
import { REPORT_APPEAR_MS, REPORT_EMPTY_MS, REPORT_MAX, REPORT_MAX_MS, REPORT_REPLY_MAX, Reports, reportStep, reportText } from '../src/report-back.ts';
import { parseArgs } from '../src/sd.ts';
import type { Session } from '../src/state.ts';
import { Watch } from '../src/watch.ts';

const NOW = 1_800_000_000_000, MIN = 60_000, AT = NOW - 10 * MIN;
const KID = '11111111-1111-1111-1111-111111111111', MUM = '22222222-2222-2222-2222-222222222222', NEW = '33333333-3333-3333-3333-333333333333', AUNT = '44444444-4444-4444-4444-444444444444';
const dir = mkdtempSync(join(tmpdir(), 'sd-report-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const sess = (o: Partial<Session> & Record<string, unknown> = {}): Session => ({
  pid: 101, sessionId: KID, title: 'Relecture PR 12', status: 'busy', headless: false, gitDir: '', done: false, git: null, prInfo: null,
  statusSince: NOW - 5 * MIN, startedAt: AT, reply: null, replyAt: 0, name: null, cwd: null, ...o,
}) as Session;
const mum = (o: Record<string, unknown> = {}): Session => sess({ pid: 202, sessionId: MUM, title: 'Chantier A', status: 'idle', ...o });
const done = (o: Record<string, unknown> = {}): Session => sess({ status: 'idle', statusSince: NOW - MIN, reply: 'Deux constats.\nPrête à merger.', replyAt: NOW - MIN, ...o });
const ask = (o: object = {}) => ({ parent: MUM, at: AT, seen: true, ...o });

describe('reportStep', () => {
  test('au travail : attendre, et noter qu’elle a été vue', () => {
    expect(reportStep(ask({ seen: false }), sess(), mum(), NOW)).toEqual({ kind: 'wait', seen: true });
    expect(reportStep(ask(), sess(), mum(), NOW)).toEqual({ kind: 'wait' });
    expect(reportStep(ask(), sess({ status: 'shell' }), mum(), NOW)).toEqual({ kind: 'wait' });
  });
  test('tour fini et réponse écrite : le compte rendu, qui clôt la demande', () => {
    expect(reportStep(ask(), done(), mum(), NOW)).toEqual({ kind: 'send', what: 'reply', final: true });
  });
  test('tour à peine fini, ou sous-agent d’arrière-plan encore au travail : attendre', () => {
    expect(reportStep(ask(), done({ statusSince: NOW - 1000 }), mum(), NOW).kind).toBe('wait');
    expect(reportStep(ask(), done({ scheduled: [{ kind: 'agent' }] }), mum(), NOW).kind).toBe('wait');
  });
  test('au repos sans rien avoir écrit depuis le lancement : une minute de grâce, puis on le dit', () => {
    const quiet = (ms: number) => done({ reply: 'réponse d’avant', replyAt: AT - MIN, statusSince: NOW - ms });
    expect(reportStep(ask(), quiet(REPORT_EMPTY_MS - 1000), mum(), NOW).kind).toBe('wait');
    expect(reportStep(ask(), quiet(REPORT_EMPTY_MS + 1000), mum(), NOW)).toEqual({ kind: 'send', what: 'reply', final: true });
  });
  test('bloquée sur une question : dit une fois par blocage, la demande reste', () => {
    const blocked = sess({ status: 'waiting', statusSince: NOW - MIN });
    expect(reportStep(ask(), blocked, mum(), NOW)).toEqual({ kind: 'send', what: 'blocked', final: false });
    expect(reportStep(ask({ blockedAt: NOW - MIN }), blocked, mum(), NOW)).toEqual({ kind: 'wait' });
    expect(reportStep(ask({ blockedAt: NOW - 3 * MIN }), blocked, mum(), NOW).kind).toBe('send');
  });
  test('pas encore listée : trois minutes, puis « jamais apparue » ; vue puis absente : « fermée »', () => {
    expect(reportStep({ parent: MUM, at: NOW - REPORT_APPEAR_MS + 1000 }, undefined, mum(), NOW)).toEqual({ kind: 'wait' });
    expect(reportStep({ parent: MUM, at: NOW - REPORT_APPEAR_MS - 1000 }, undefined, mum(), NOW)).toEqual({ kind: 'send', what: 'never', final: true });
    expect(reportStep(ask(), undefined, mum(), NOW)).toEqual({ kind: 'send', what: 'closed', final: true });
  });
  test('session mère fermée, ou 24 h passées : la demande tombe, avec sa raison', () => {
    expect(reportStep(ask(), done(), undefined, NOW)).toMatchObject({ kind: 'drop', why: expect.stringContaining('fermée') });
    expect(reportStep(ask(), undefined, undefined, NOW)).toEqual({ kind: 'drop', why: null });
    expect(reportStep(ask({ at: NOW - REPORT_MAX_MS - 1 }), sess(), mum(), NOW)).toMatchObject({ kind: 'drop', why: expect.stringContaining('24 h') });
  });
});

describe('reportText', () => {
  test('marqué et signé de la session lancée, sur une ligne', () => {
    const t = reportText('reply', KID, done());
    expect(t).toBe('📨 Session « Relecture PR 12 » (11111111) : [compte rendu automatique, fin de son tour] ⏎ ⏎ Deux constats. ⏎ Prête à merger.');
    expect(reportText('reply', KID, done({ reply: '  Rien à  signaler. ' }))).toContain('fin de son tour] Rien à signaler.');
    expect(isFromSession(t)).toBe(true);
    expect(t.startsWith('/')).toBe(false);
  });
  test('longue réponse : coupée, avec la commande qui la lit en entier ; le tout tient dans un envoi', () => {
    const t = reportText('reply', KID, done({ reply: 'x'.repeat(REPORT_REPLY_MAX * 4), title: '« T »'.repeat(80) }));
    expect(t).toContain('[coupé — réponse entière : sd read 11111111]');
    expect(t.length).toBeLessThan(4000);
    expect(t.split(' : ')[0]!.match(/[«»]/g)).toHaveLength(2);       // les guillemets du titre ne ferment pas la signature
  });
  test('sans réponse, bloquée, fermée, jamais apparue : dit ce qu’il faut faire', () => {
    expect(reportText('reply', KID, done({ reply: '  ' }))).toContain('sans réponse écrite');
    expect(reportText('blocked', KID, sess())).toContain('seule la personne peut y répondre');
    expect(reportText('closed', KID, undefined)).toBe('📨 Session « 11111111 » (11111111) : [compte rendu automatique] la session que tu as lancée s’est fermée sans avoir rendu de réponse. Sa conversation reste lisible : sd read 11111111.');
    expect(reportText('never', KID, undefined)).toContain('ne la relance pas');
  });
});

describe('Reports', () => {
  let n = 0; const file = (): string => join(dir, `r-${n++}.json`);
  test('gardées sur disque ; identifiants invalides, soi-même, liste pleine : refusé', () => {
    const f = file(), r = new Reports(f);
    expect(r.set(KID.toUpperCase(), MUM, AT)).toBe(true);
    r.mark(KID, { seen: true, blockedAt: 5 });
    expect(new Reports(f).entries()).toEqual([[KID, { parent: MUM, at: AT, seen: true, blockedAt: 5 }]]);
    expect(r.set('abc', MUM, AT)).toBe(false); expect(r.set(KID, 'x', AT)).toBe(false); expect(r.set(MUM, MUM, AT)).toBe(false);
    const full = new Reports(file());
    for (let i = 0; i < REPORT_MAX; i++) expect(full.set(`${String(i).padStart(8, '0')}-0000-0000-0000-000000000000`, MUM, AT)).toBe(true);
    expect(full.set(KID, MUM, AT)).toBe(false);
    r.drop(KID); expect(new Reports(f).entries()).toEqual([]);
  });
  test('passation : la demande suit la session lancée comme la session mère', () => {
    const f = file(), r = new Reports(f);
    r.set(KID, MUM, AT); r.move(KID, NEW);
    expect(r.entries()).toEqual([[NEW, { parent: MUM, at: AT }]]);
    r.move(MUM, KID);
    expect(new Reports(f).entries()).toEqual([[NEW, { parent: KID, at: AT }]]);
    r.move(KID, NEW);                                    // la mère deviendrait sa propre fille : la demande tombe
    expect(r.entries()).toEqual([]);
  });
  test('fusion : la session gardée rend compte à SA mère, pas à celle de l’absorbée', () => {
    const r = new Reports(file());
    r.set(KID, MUM, AT); r.set(NEW, AUNT, AT); r.move(KID, NEW, true);
    expect(r.entries()).toEqual([[NEW, { parent: AUNT, at: AT }]]);
  });
});

describe('Watch : compte rendu', () => {
  let n = 0;
  const fake = () => ({
    cfg: { primary: true, autoClose: parseAutoClose(null), autoLaunch: { suggestions: [], afterSeconds: 20 }, notifyAfterSeconds: 0, notifyDoneAfterMinutes: 0, modules: {}, url: 'http://localhost:1/' },
    notifs: [] as { kind: string; title: string; text: string }[], metaCache: new Map(), gitState: {}, stops: new Map(),
    readPrState() { /* rien */ }, launches: { takeAlerts: () => [] }, sf: (x: string) => join(dir, `w${n}-${x}`), waits: null,
    driver: { call: async (op: string) => (op === 'idleSeconds' ? 9999 : null) }, setSeen() { /* rien */ }, seen: new Map<string, number>(),
  });
  const settle = (): Promise<void> => new Promise((ok) => setTimeout(ok, 10));
  const make = () => { n++; const d = fake(), w = new Watch(d as never, { enabled: false } as never), reports = new Reports(join(dir, `watch-${n}.json`)), sent: [number, string][] = []; w.reports = reports; return { d, w, reports, sent }; };

  test('fin du tour : la réponse est tapée dans la session mère, une fois, et la demande tombe', async () => {
    const { d, w, reports, sent } = make();
    w.report = async (pid, text) => { sent.push([pid, text]); return null; };
    reports.set(KID, MUM, AT);
    await w.tick({ now: NOW, sessions: [sess(), mum()] }); await settle();
    expect(sent).toEqual([]);
    expect(reports.entries()[0]![1].seen).toBe(true);
    await w.tick({ now: NOW, sessions: [done(), mum()] }); await settle();
    await w.tick({ now: NOW + 20_000, sessions: [done(), mum()] }); await settle();
    expect(sent).toHaveLength(1);
    expect(sent[0]![0]).toBe(202);
    expect(sent[0]![1]).toContain('Deux constats. ⏎ Prête à merger.');
    expect(reports.entries()).toEqual([]);
    expect(d.notifs.filter((x) => x.kind === 'auto').map((x) => x.title)).toEqual(['Relecture PR 12 : compte rendu remis à « Chantier A »']);
  });
  test('envoi refusé (dialogue, invite remplie) : gardé, retenté 15 s plus tard au plus tôt', async () => {
    const { w, reports, sent } = make(); let refuse = true;
    w.report = async (pid, text) => { sent.push([pid, text]); return refuse ? 'invite non vide' : null; };
    reports.set(KID, MUM, AT); reports.mark(KID, { seen: true });
    await w.tick({ now: NOW, sessions: [done(), mum()] }); await settle();
    await w.tick({ now: NOW + 5000, sessions: [done(), mum()] }); await settle();
    expect(sent).toHaveLength(1);
    expect(reports.entries()).toHaveLength(1);
    refuse = false;
    await w.tick({ now: NOW + 16_000, sessions: [done(), mum()] }); await settle();
    expect(sent).toHaveLength(2);
    expect(reports.entries()).toEqual([]);
  });
  test('bloquée : dit une fois, puis le compte rendu quand elle a fini ; mère fermée : abandonné, noté', async () => {
    const { d, w, reports, sent } = make();
    w.report = async (pid, text) => { sent.push([pid, text]); return null; };
    reports.set(KID, MUM, AT); reports.mark(KID, { seen: true });
    const blocked = sess({ status: 'waiting', statusSince: NOW - MIN });
    await w.tick({ now: NOW, sessions: [blocked, mum()] }); await settle();
    await w.tick({ now: NOW + 20_000, sessions: [blocked, mum()] }); await settle();
    expect(sent.map((s) => /bloquée/.test(s[1]))).toEqual([true]);
    await w.tick({ now: NOW + 40_000, sessions: [done({ statusSince: NOW + 30_000, replyAt: NOW + 30_000 }), mum()] }); await settle();
    expect(sent).toHaveLength(2);
    reports.set(KID, MUM, AT); reports.mark(KID, { seen: true });
    await w.tick({ now: NOW + 60_000, sessions: [done()] }); await settle();
    expect(reports.entries()).toEqual([]);
    expect(d.notifs.at(-1)).toMatchObject({ kind: 'auto', title: 'Relecture PR 12 : pas de compte rendu' });
  });
});

describe('sd new --report', () => {
  test('avec new seulement', () => {
    expect(parseArgs(['new', '.', 'relis', '--report'])).toMatchObject({ cmd: 'new', report: true, text: 'relis' });
    expect(parseArgs(['new', '.', 'relis'])).toMatchObject({ report: false });
    expect(typeof parseArgs(['send', 'aaaa', 'x', '--report'])).toBe('string');
  });
});
