// Fusion entre deux postes (src/merge-far.ts, src/handoff.ts) : ce qui est accepté d'un autre poste, ce que dit une
// réponse, puis le déroulé complet entre DEUX tableaux de bord reliés par un réseau factice qui coupe à la demande.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { DEFAULT_CONTEXT, FAR_ACK_MS, FAR_KEEP_MS, FAR_MS, Handoffs, mergeFarLine, mergeFarPrompt, mergeFarTold, nextStep, RETRY_MS, unpushed, WRITE_MS, type Job } from '../src/handoff.ts';
import { withLang } from '../src/i18n.ts';
import { farAnswer, noteWithPoints, parseFar, type FarAnswer, type FarPacket } from '../src/merge-far.ts';
import type { Session } from '../src/state.ts';

const A = '11111111-1111-4111-8111-111111111111', K = '22222222-2222-4222-8222-222222222222', ID = '33333333-3333-4333-8333-333333333333';
const NOTE = '# Passation\n\n' + 'Le travail en est là, voici ce qui reste à faire. '.repeat(10);
const packet = (o: object = {}): Record<string, unknown> => ({ v: 1, id: ID, from: A, to: K, title: 'Chantier A', machine: 'portable', note: NOTE,
  repo: 'https://git.example.com/moi/appli.git', branch: 'feat/x', commit: 'abcdef1234567890', ahead: 2, dirty: 1, ...o });
const sess = (o: Record<string, unknown> = {}): Session => ({ pid: 101, sessionId: A, title: 'Chantier A', status: 'idle', headless: false, gitDir: '', git: null, prInfo: null,
  statusSince: 1, reply: null, name: null, cwd: 'C:\\code\\depot', tokens: 320_000, scheduled: [], ...o }) as Session;

describe('paquet reçu d’un autre poste', () => {
  test('bien formé : gardé tel quel ; champs inconnus laissés de côté, textes sur une ligne, adresse du dépôt sans identifiants', () => {
    expect(parseFar(packet({ intrus: 'x' }))).toEqual(packet());
    const p = parseFar(packet({ title: 'ligne 1\nligne 2', branch: 'b\u0000c', repo: 'https://moi:secret@git.example.com/moi/appli.git', commit: '--upload-pack=x', ahead: -3, dirty: 'beaucoup' })) as FarPacket;
    expect(p).toMatchObject({ title: 'ligne 1 ligne 2', branch: 'b c', commit: '', ahead: 0, dirty: 0 });
    expect(p.repo).not.toContain('secret');
    expect(parseFar({ v: 1, check: true, to: K, note: 'x' })).toEqual({ v: 1, check: true, to: K });
  });
  test('refusé : version, identifiants, session fusionnée dans elle-même, poste, note absente, trop courte ou trop grosse', () => {
    for (const bad of [null, [], 'x', packet({ v: 2 }), packet({ id: '../../x' }), packet({ from: 'x' }), packet({ to: 'x' }), packet({ from: K }), packet({ machine: 'un poste' }), packet({ machine: '../x' }),
      packet({ note: undefined }), packet({ note: 'court' }), packet({ note: 'x'.repeat(600_001) }), { v: 1, check: true, to: 'x' }]) expect(typeof parseFar(bad)).toBe('string');
  });
});

describe('réponse de l’autre poste', () => {
  test('étape connue ; refus dit ; coupure, redémarrage : à retenter ; serveur d’avant cette route : le dire, sans retenter', () => {
    expect(farAnswer(200, JSON.stringify({ stage: 'ready', toTitle: 'K' }))).toEqual({ stage: 'ready', note: null, toTitle: 'K' });
    expect(farAnswer(409, JSON.stringify({ error: 'introuvable' }))).toEqual({ error: 'introuvable', retry: false });
    expect(farAnswer(502, JSON.stringify({ error: 'injoignable' }))).toEqual({ error: 'injoignable', retry: true });
    expect(farAnswer(503, '')).toMatchObject({ retry: true });
    expect(farAnswer(200, JSON.stringify({ error: 'redémarrage prévu', rebootPlanned: true }))).toMatchObject({ retry: true });
    for (const [code, body] of [[404, '{}'], [403, ''], [200, '<html>'], [200, '{"stage":"inconnu"}']] as const) { const a = farAnswer(code, body); expect(a).toMatchObject({ retry: false }); expect('error' in a && a.error).toMatch(/à jour/); }
  });
});

describe('textes et règles', () => {
  test('une ligne, sous la limite de frappe, dans les deux langues', () => {
    const f = { repo: 'https://git.example.com/moi/appli.git', branch: 'feat/x', commit: 'abcdef1234567890', ahead: 2, dirty: 1 };
    for (const l of ['fr', 'en'] as const) withLang(l, () => {
      for (const t of [mergeFarPrompt('/handoff', 'C:\\s\\a.md', K, 'Chantier K', 'portable'), mergeFarLine('C:\\s\\a.md', A, 'Chantier A', 'portable', f), mergeFarTold(K, 'Chantier K', 'portable', ['2 fils de discussion'])]) {
        expect(t).not.toMatch(/[\r\n]/); expect(t.length).toBeLessThan(4000); expect(t).toContain('portable');
      }
    });
    const l = mergeFarLine('C:\\s\\a.md', A, 'Chantier A', 'portable', f);
    expect(l).toContain('feat/x'); expect(l).toContain('abcdef123456'); expect(l).toContain('2 commit(s)'); expect(l).not.toContain('claude --resume');
    expect(mergeFarLine('a.md', A, null, 'portable', { repo: '', branch: '', commit: '', ahead: 0, dirty: 0 })).not.toMatch(/git fetch|Attention| {2}/);
    expect(mergeFarTold(K, null, 'portable', ['x'])).toContain(`sd send ${K.slice(0, 8)}`);
  });
  test('points ouverts ajoutés à la suite de la note', () => {
    expect(noteWithPoints(NOTE, [])).toBe(NOTE);
    expect(noteWithPoints(NOTE, ['relire\nla PR', 'b'])).toMatch(/\n\n## Points encore ouverts.*\n\n- relire la PR\n- b\n$/);
  });
  test('ce qui n’existe que sur ce poste : branche jamais poussée, commits, fichiers', () => {
    expect(unpushed(null)).toBeNull(); expect(unpushed({ branch: 'b', upstream: 'origin/b', ahead: 0, nFiles: 0 })).toBeNull();
    expect(unpushed({ branch: 'b', nFiles: 0 })).toMatch(/pas poussée/); expect(unpushed({ branch: 'b', nFiles: 0, merged: true })).toBeNull(); expect(unpushed({ branch: 'b', nFiles: 1, merged: true })).toMatch(/fichier/);
    expect(unpushed({ branch: 'b', upstream: 'o', ahead: 2 })).toMatch(/^2 commit/); expect(unpushed({ branch: 'b', upstream: 'o', nFiles: 3 })).toMatch(/^3 fichier/);
  });
  test('délais : qui envoie attend plus longtemps que qui remet', () => {
    const j = (o: Partial<Job>): Job => ({ from: A, to: K, fromPid: 101, title: null, cwd: '', file: '', tokens: null, auto: false, stage: 'sending', at: 0, stageAt: 1e12, note: null, merge: true, far: 'portable', id: ID, ...o });
    expect(FAR_ACK_MS).toBeGreaterThan(WRITE_MS);
    expect(nextStep(j({}), [], -1, 1e12 + FAR_MS).kind).toBe('post');
    expect(nextStep(j({}), [], -1, 1e12 + FAR_MS + 1).kind).toBe('fail');
    expect(nextStep(j({ ackAt: 1e12 + FAR_MS }), [], -1, 1e12 + FAR_MS + FAR_ACK_MS).kind).toBe('post');
    expect(nextStep(j({ triedAt: 1e12 }), [], -1, 1e12 + RETRY_MS - 1).kind).toBe('wait');
  });
});

describe('déroulé entre deux postes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sd-far-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  let n = 0;
  /** Deux tableaux de bord. `net.mode` : ce que fait le réseau à la prochaine demande. */
  const world = () => {
    const sub = `w${n++}`, net = { mode: 'ok' as 'ok' | 'down' | 'lost' | 'old', posts: 0 };
    const st = { source: [sess()] as Session[], kept: [sess({ sessionId: K, pid: 202, title: 'Chantier K' })] as Session[], held: [] as string[], git: null as { ahead: number; nFiles: number; branch: string; upstream: string | null } | null, points: [] as string[], keptErr: null as string | null };
    const sent: { source: string[]; kept: string[] } = { source: [], kept: [] }, closed: number[] = [], absorbed: string[] = [], notified: string[] = [];
    const build = (who: 'source' | 'kept'): Handoffs => new Handoffs({
      sf: (f) => join(dir, sub, who, f),
      send: async (_pid, text) => { if (who === 'kept' && st.keptErr) return st.keptErr; sent[who].push(text); return null; },
      launch: async () => null, close: async (pid) => { closed.push(pid); return { error: null }; }, commands: () => ['/handoff'],
      copyTags: () => undefined, follow: () => { absorbed.push('follow'); }, absorb: () => { absorbed.push('absorb'); }, retry: (e) => e === 'occupée',
      levels: () => DEFAULT_CONTEXT, newId: () => ID, notify: (j) => { notified.push(`${who}:${j.stage}`); },
      far: {
        self: () => (who === 'source' ? 'portable' : 'fixe'), holds: () => st.held, points: () => st.points, git: async () => ({ repo: 'https://git.example.com/moi/appli.git', branch: 'feat/x', commit: 'abcdef1234567890', now: st.git }),
        post: async (machine, body): Promise<FarAnswer> => {
          expect(machine).toBe('fixe'); net.posts++;
          if (net.mode === 'down') return farAnswer(502, JSON.stringify({ error: 'injoignable' }));
          if (net.mode === 'old') return farAnswer(404, '{}');
          const p = parseFar(JSON.parse(JSON.stringify(body))); if (typeof p === 'string') return farAnswer(400, JSON.stringify({ error: p }));
          const a = w.kept.receiveFar(p, st.kept);
          if (net.mode === 'lost') return farAnswer(502, '');   // reçu là-bas, réponse perdue en route
          return 'error' in a ? farAnswer(a.retry ? 503 : 409, JSON.stringify({ error: a.error })) : farAnswer(200, JSON.stringify(a));
        },
      },
    });
    const w = { source: build('source'), kept: build('kept'), net, st, sent, closed, absorbed, notified, restart: (who: 'source' | 'kept') => { w[who] = build(who); },
      now: Date.now() + 1000,
      job: () => w.source.jobs[0]!, far: () => w.kept.jobs[0],
      /** Un passage de la boucle de chaque poste, `ms` plus tard. */
      step: async (ms = RETRY_MS + 1000) => { w.now += ms; await w.source.tick(st.source, w.now); await new Promise((ok) => setTimeout(ok, 5)); await w.kept.tick(st.kept, w.now); },
      start: async (force = false) => { const r = await w.source.mergeFar(st.source[0], K, 'fixe', force); if (!r.error) { writeFileSync(w.job().file, NOTE); st.source[0] = sess({ statusSince: w.now + 10 }); w.now += 1000; } return r; } };
    return w;
  };

  test('la note arrive, la gardée est prévenue une fois, l’absorbée se ferme ; rien d’autre ne change de poste', async () => {
    const w = world(); w.st.points = ['relire la PR'];
    expect(await w.start()).toEqual({ error: null });
    expect(w.sent.source[0]).toMatch(/^\/handoff .*« Chantier K ».*« fixe »/);
    for (let i = 0; i < 6; i++) await w.step();
    expect(w.job()).toMatchObject({ stage: 'done', note: null, far: 'fixe', toTitle: 'Chantier K' }); expect(w.far()).toMatchObject({ stage: 'done', farFrom: 'portable', from: A });
    expect(w.sent.kept).toHaveLength(1); expect(w.sent.kept[0]).toContain(w.far()!.file); expect(w.sent.kept[0]).toContain('feat/x');
    expect(readFileSync(w.far()!.file, 'utf8')).toMatch(/Le travail en est là[\s\S]*- relire la PR/);
    expect(w.closed).toEqual([101]); expect(w.absorbed).toEqual([]); expect(w.notified).toEqual(['kept:done', 'source:done']);
  });
  test('l’absorbée tient encore un fil : elle reste ouverte et l’apprend ; une question à l’écran fait attendre la ligne', async () => {
    const w = world(); w.st.held = ['1 fil de discussion (Alex)']; await w.start();
    for (let i = 0; i < 5; i++) await w.step();
    expect(w.sent.source).toHaveLength(2); expect(w.sent.source[1]).toContain('1 fil de discussion (Alex)');
    expect(w.closed).toEqual([]); expect(w.job()).toMatchObject({ stage: 'done', held: ['1 fil de discussion (Alex)'] }); expect(w.job().note).toMatch(/laissée ouverte/);
    const q = world(); q.st.held = ['x']; await q.start(); await q.step(); await q.step();
    q.st.source[0] = sess({ status: 'waiting' }); for (let i = 0; i < 4; i++) await q.step();
    expect(q.job().stage).toBe('starting'); expect(q.sent.source).toHaveLength(1);
    q.st.source[0] = sess(); await q.step(); expect(q.job().stage).toBe('done'); expect(q.sent.source).toHaveLength(2);
  });
  test('réponse perdue, poste éteint, redémarrage de chaque côté : une seule remise', async () => {
    const w = world(); await w.start(); w.net.mode = 'lost';
    await w.step(); await w.step(); await w.step();
    expect(w.job().stage).toBe('sending'); expect(w.kept.jobs).toHaveLength(1);
    w.restart('kept'); w.net.mode = 'down'; await w.step(); w.restart('source'); await w.step();
    expect(w.job().stage).toBe('sending'); w.net.mode = 'ok';
    for (let i = 0; i < 4; i++) await w.step();
    expect(w.job().stage).toBe('done'); expect(w.kept.jobs).toHaveLength(1); expect(w.sent.kept).toHaveLength(1); expect(w.closed).toEqual([101]);
  });
  test('poste jamais revenu : échec après le délai, l’absorbée reste ouverte', async () => {
    const w = world(); await w.start(); w.net.mode = 'down'; await w.step(); await w.step(FAR_MS + 60_000);
    expect(w.job().stage).toBe('failed'); expect(w.job().note).toMatch(/pas confirmé/); expect(w.closed).toEqual([]);
  });
  test('gardée occupée un moment : la remise attend ; fermée entre-temps : échec dit des deux côtés, rien de fermé', async () => {
    const w = world(); await w.start(); w.st.keptErr = 'occupée'; await w.step(); await w.step(); await w.step();
    expect(w.job()).toMatchObject({ stage: 'sending' }); expect(w.job().ackAt).toBeGreaterThan(0);
    w.st.kept = []; await w.step(); await w.step();
    expect(w.far()!.stage).toBe('failed'); expect(w.job().stage).toBe('failed'); expect(w.job().note).toMatch(/s’est fermée/); expect(w.closed).toEqual([]);
    const g = world(); await g.start(); g.st.kept = []; await g.step(); await g.step();   // fermée avant même la réception
    expect(g.job().stage).toBe('failed'); expect(g.job().note).toMatch(/introuvable/); expect(g.kept.jobs).toEqual([]);
  });
  test('avant d’écrire la note : poste éteint, version ancienne, gardée absente, travail pas poussé', async () => {
    const down = world(); down.net.mode = 'down'; expect((await down.start()).error).toMatch(/fixe.*injoignable/); expect(down.sent.source).toEqual([]);
    const old = world(); old.net.mode = 'old'; expect((await old.start()).error).toMatch(/à jour/);
    const gone = world(); gone.st.kept = []; expect(await gone.start()).not.toHaveProperty('forceable');
    const w = world(); w.st.source[0] = sess({ git: { branch: 'feat/x', upstream: 'origin/feat/x', ahead: 2, nFiles: 1 } });
    expect(await w.start()).toMatchObject({ forceable: true }); expect(w.sent.source).toEqual([]); expect(w.source.jobs).toEqual([]);
    const live = world(); live.st.git = { branch: 'feat/x', upstream: null, ahead: 0, nFiles: 0 };   // rien dans l'état affiché, lu sur le moment
    expect((await live.start()).error).toMatch(/feat\/x n'est pas poussée.*« fixe »/);
    expect(await w.start(true)).toEqual({ error: null }); for (let i = 0; i < 3; i++) await w.step();
    expect(w.sent.kept[0]).toMatch(/2 commit\(s\)/);
  });
  test('absorbée fermée pendant l’envoi : la fusion aboutit quand même ; gardée 30 jours', async () => {
    const w = world(); await w.start(); w.net.mode = 'down'; await w.step(); w.st.source = []; w.net.mode = 'ok';
    for (let i = 0; i < 4; i++) await w.step();
    expect(w.job().stage).toBe('done'); expect(w.closed).toEqual([]); expect(FAR_KEEP_MS).toBe(30 * 24 * 3600_000);
  });
});
