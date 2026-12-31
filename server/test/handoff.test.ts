// Passation de contexte (src/handoff.ts) : seuils, quand une session peut passer la main, la passation automatique,
// et le déroulé complet — note écrite, session neuve ouverte, ancienne fermée — avec un faux tableau de bord.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { autoDue, cannotMerge, cannotStart, contextLevel, DEFAULT_CONTEXT, detachedLine, DETACH_BRIEF_MAX, detachBrief, detachForkPrompt, detachPrompt, detachResumePrompt, detachSubject, freshModel, NEW_SUBJECT_CHAT_MS, NEW_SUBJECT_DAY_MS, NEW_SUBJECT_MAX, newSubjectBrief, newSubjectPrompt, newSubjectRefusal, HANDOFF_INSTALL, Handoffs, handoffPrompt, handoffSkill, mergeLine, mergePrompt, nextStep, parseContextLevels, resumePrompt, sessionName, type Job } from '../src/handoff.ts';
import { pickTitle, type Session } from '../src/state.ts';

const NOW = 1_800_000_000_000;
const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222';
const sess = (o: Record<string, unknown> = {}): Session => ({
  pid: 101, sessionId: A, title: 'Chantier A', status: 'idle', headless: false, gitDir: '', git: null, prInfo: null,
  statusSince: NOW - 60_000, reply: null, name: null, cwd: 'C:\\code\\depot', tokens: 320_000, scheduled: [], ...o,
}) as Session;
const job = (o: Partial<Job> = {}): Job => ({ from: A, to: B, fromPid: 101, title: 'Chantier A', cwd: 'C:\\code\\depot', file: 'x.md', tokens: 320_000,
  auto: false, stage: 'writing', at: NOW - 60_000, stageAt: NOW - 60_000, note: null, ...o });

describe('seuils du contexte', () => {
  test('absents ou faux : 150k / 300k ; warn doit rester sous alert', () => {
    for (const v of [undefined, null, 3, {}, { warn: 5, alert: 300_000 }, { warn: 400_000, alert: 300_000 }, { warn: 1.5e5 + 0.5, alert: 3e5 }]) expect(parseContextLevels(v)).toEqual(DEFAULT_CONTEXT);
    expect(parseContextLevels({ warn: 80_000, alert: 160_000 })).toEqual({ warn: 80_000, alert: 160_000 });
  });
  test('niveau : ok, warn, alert (seuils inclus)', () => {
    expect(contextLevel(null, DEFAULT_CONTEXT)).toBe('ok');
    expect(contextLevel(149_999, DEFAULT_CONTEXT)).toBe('ok');
    expect(contextLevel(150_000, DEFAULT_CONTEXT)).toBe('warn');
    expect(contextLevel(300_000, DEFAULT_CONTEXT)).toBe('alert');
  });
  test('consigne et premier message : une ligne, le chemin de la note en entier', () => {
    expect(handoffSkill(['/mcp', '/mattpocock-skills:handoff', '/handoff'])).toBe('/handoff');
    expect(handoffSkill(['/mcp', '/mattpocock-skills:handoff'])).toBe('/mattpocock-skills:handoff');
    expect(handoffSkill(['/mcp', '/design:design-handoff', '/handoff-auto'])).toBeNull();
    const p = handoffPrompt('/handoff', 'C:\\state\\handoffs\\a.md', 336_406);
    expect(p.startsWith('/handoff ')).toBe(true);
    expect(p).not.toMatch(/[\r\n]/); expect(p).toContain('C:\\state\\handoffs\\a.md'); expect(p).toContain('336k');
    expect(p.length).toBeLessThan(4000);
    const r = resumePrompt('C:\\state\\handoffs\\a.md', A);
    expect(r).toContain('C:\\state\\handoffs\\a.md'); expect(r).toContain(`claude --resume ${A}`);
  });
  test('nom de la session neuve : le titre d’origine sur une ligne, sans guillemet double, 100 caractères au plus', () => {
    expect(sessionName('Audit de la chaîne « RAG »')).toBe('Audit de la chaîne « RAG »');
    expect(sessionName('  ligne 1\r\n\tligne "2"  ')).toBe('ligne 1 ligne 2');
    expect(sessionName(null)).toBeNull(); expect(sessionName(' \n ')).toBeNull();
    const long = sessionName('x'.repeat(150))!;
    expect(long).toHaveLength(100); expect(long.endsWith('…')).toBe(true);
  });
  test('modèle de la session neuve : celui de la session d’origine, fenêtre 1M gardée au-delà de 200k tokens', () => {
    expect(freshModel('claude-fable-5-2', 150_000)).toBe('claude-fable-5-2');
    expect(freshModel('claude-fable-5-2', 320_000)).toBe('claude-fable-5-2[1m]');
    expect(freshModel('claude-opus-5-5[1m]', 50_000)).toBe('claude-opus-5-5[1m]');
    expect(freshModel('claude-opus-5-5[1m]', 320_000)).toBe('claude-opus-5-5[1m]');
    expect(freshModel(null, 320_000)).toBeNull(); expect(freshModel('', null)).toBeNull();
    expect(freshModel('claude-opus; calc', 1)).toBeNull(); expect(freshModel('opus', 1)).toBeNull();
  });
  test('titre affiché : le nom posé (--name, /rename) l’emporte sur le titre généré réécrit après lui', () => {
    let custom: string | null = null, shown: string | null = null;
    for (const l of [{ aiTitle: 'Reprise de session 1a2b3c4d' }, { customTitle: 'Chantier A' }, { aiTitle: 'Reprise de session 1a2b3c4d' }]) {
      const t = pickTitle(custom, l); custom = t.custom; shown = t.title ?? shown;
    }
    expect(shown).toBe('Chantier A');
    expect(pickTitle(null, { aiTitle: ' Généré ' })).toEqual({ custom: null, title: 'Généré' });
    expect(pickTitle('Chantier A', { customTitle: 'Renommé' })).toEqual({ custom: 'Renommé', title: 'Renommé' });
  });
});

describe('cannotStart', () => {
  test('session inactive, dossier connu : possible', () => expect(cannotStart(sess(), [])).toBeNull());
  test('refus : introuvable, sans terminal, au travail, déjà en cours, tâche programmée', () => {
    expect(cannotStart(undefined, [])).toBe('session introuvable');
    expect(cannotStart(sess({ headless: true }), [])).toMatch(/sans terminal/);
    expect(cannotStart(sess({ status: 'busy' }), [])).toMatch(/pas inactive/);
    expect(cannotStart(sess(), [job()])).toBe('passation déjà en cours');
    expect(cannotStart(sess({ scheduled: [{ durable: false }] }), [])).toMatch(/tâche programmée/);
  });
  test('une passation finie ou ratée n’empêche pas d’en relancer une à la main', () => {
    expect(cannotStart(sess(), [job({ stage: 'failed' })])).toBeNull();
  });
});

describe('autoDue', () => {
  const auto = new Set([A]);
  test('case cochée, au repos depuis 30 s, au rouge, juge sans question : due', () => {
    expect(autoDue([sess({ askVerdict: { v: false } })], auto, [], DEFAULT_CONTEXT, NOW)?.sessionId).toBe(A);
    expect(autoDue([sess()], auto, [], DEFAULT_CONTEXT, NOW)?.sessionId).toBe(A);   // pas de juge sur ce poste
  });
  test('jamais : case non cochée, sous le seuil, repos trop court, question en attente ou verdict pas rendu', () => {
    expect(autoDue([sess()], new Set(), [], DEFAULT_CONTEXT, NOW)).toBeNull();
    expect(autoDue([sess({ tokens: 200_000 })], auto, [], DEFAULT_CONTEXT, NOW)).toBeNull();
    expect(autoDue([sess({ statusSince: NOW - 10_000 })], auto, [], DEFAULT_CONTEXT, NOW)).toBeNull();
    expect(autoDue([sess({ askVerdict: { v: true } })], auto, [], DEFAULT_CONTEXT, NOW)).toBeNull();
    expect(autoDue([sess({ askVerdict: null })], auto, [], DEFAULT_CONTEXT, NOW)).toBeNull();
  });
  test('jamais deux fois : une passation ratée n’est pas retentée seule', () => {
    expect(autoDue([sess()], auto, [job({ stage: 'failed', auto: true })], DEFAULT_CONTEXT, NOW)).toBeNull();
  });
});

describe('nextStep', () => {
  test('note écrite et session revenue au repos APRÈS l’envoi : ouvrir la session neuve', () => {
    expect(nextStep(job(), [sess({ statusSince: NOW - 1000 })], 800, NOW)).toEqual({ kind: 'launch' });
  });
  test('note trop courte, ou session pas encore repassée au repos : attendre', () => {
    expect(nextStep(job(), [sess({ statusSince: NOW - 1000 })], 50, NOW).kind).toBe('wait');
    expect(nextStep(job(), [sess({ statusSince: NOW - 90_000 })], 800, NOW).kind).toBe('wait');
    expect(nextStep(job(), [sess({ status: 'busy', statusSince: NOW - 1000 })], 800, NOW).kind).toBe('wait');
  });
  test('session fermée en route, ou 20 min sans note : ratée', () => {
    expect(nextStep(job(), [], -1, NOW).kind).toBe('fail');
    expect(nextStep(job({ stageAt: NOW - 21 * 60_000 }), [sess()], -1, NOW).kind).toBe('fail');
  });
  test('session neuve apparue : fermer l’ancienne ; absente après 2 min : ratée', () => {
    expect(nextStep(job({ stage: 'starting' }), [sess(), sess({ sessionId: B, pid: 202 })], -1, NOW)).toEqual({ kind: 'close', pid: 101 });
    expect(nextStep(job({ stage: 'starting', stageAt: NOW - 3 * 60_000 }), [sess()], -1, NOW).kind).toBe('fail');
  });
});

describe('Handoffs : déroulé complet', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sd-handoff-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const make = (sub: string, sendErr: string | null = null, commands = ['/mcp', '/mattpocock-skills:handoff']) => {
    const calls: [string, ...unknown[]][] = [];
    const h = new Handoffs({
      sf: (n) => join(dir, sub, n),
      send: async (pid, text) => { calls.push(['send', pid, text]); return sendErr; },
      launch: async (cwd, prompt, sid, name, model) => { calls.push(['launch', cwd, prompt, sid, name, model]); return null; },
      close: async (pid) => { calls.push(['close', pid]); return { error: null }; },
      commands: (cwd) => { calls.push(['commands', cwd]); return commands; },
      copyTags: (from, to) => { calls.push(['tags', from, to]); },
      follow: (from, to) => { calls.push(['follow', from, to]); if (sub === 'e') throw new Error('disque plein'); },
      followPart: (from, to, chats) => { calls.push(['part', from, to, chats]); return sub === 'v' ? 'dossier illisible' : null; },
      levels: () => DEFAULT_CONTEXT, newId: () => B, notify: (j) => { calls.push(['notify', j.stage]); },
    });
    return { h, calls };
  };
  const settle = () => new Promise((ok) => setTimeout(ok, 0));

  test('consigne envoyée, note écrite, session neuve, ancienne fermée ; la case « auto » suit la neuve', async () => {
    const { h, calls } = make('a');
    h.setAuto(A, true);
    expect(await h.start(sess({ model: 'claude-fable-5-2' }))).toBeNull();
    const j = h.jobs[0]!;
    expect(calls[0]).toEqual(['commands', 'C:\\code\\depot']);
    expect(calls[1]![0]).toBe('send'); expect(String(calls[1]![2])).toContain(j.file);
    expect(String(calls[1]![2]).startsWith('/mattpocock-skills:handoff ')).toBe(true);
    expect(j.file.startsWith(join(dir, 'a', 'handoffs'))).toBe(true);
    await h.tick([sess({ status: 'busy', statusSince: Date.now() })]);
    expect(j.stage).toBe('writing');
    writeFileSync(j.file, '# Passation\n' + 'x'.repeat(300));
    await h.tick([sess({ statusSince: Date.now() + 1 })]);
    expect(j.stage).toBe('starting');
    expect(calls.filter((c) => c[0] === 'launch')).toEqual([['launch', 'C:\\code\\depot', resumePrompt(j.file, A), B, 'Chantier A', 'claude-fable-5-2[1m]']]);
    expect(calls.some((c) => c[0] === 'tags' && c[1] === A && c[2] === B)).toBe(true);
    await h.tick([sess({ statusSince: Date.now() }), sess({ sessionId: B, pid: 202 })]);
    await settle();
    expect(calls.filter((c) => c[0] === 'close')).toEqual([['close', 101]]);
    // Ce qui tenait à l'ancienne session suit la neuve, une fois, avant la fermeture.
    expect(calls.filter((c) => c[0] === 'follow' || c[0] === 'close').map((c) => c[0])).toEqual(['follow', 'close']);
    expect(calls.find((c) => c[0] === 'follow')).toEqual(['follow', A, B]);
    expect(j.stage).toBe('done');
    expect(h.view().auto).toEqual([B]);
    expect(JSON.stringify(h.view())).not.toContain(j.file);   // la page ne reçoit pas le chemin
    // Relue d'un serveur redémarré : même état.
    expect(make('a').h.jobs.map((x) => x.stage)).toEqual(['done']);
  });

  test('un report qui échoue n’empêche pas de fermer l’ancienne session', async () => {
    const { h, calls } = make('e');
    expect(await h.start(sess())).toBeNull();
    const j = h.jobs[0]!;
    writeFileSync(j.file, '# Passation\n' + 'x'.repeat(300));
    await h.tick([sess({ statusSince: Date.now() + 1 })]);
    await h.tick([sess({ statusSince: Date.now() }), sess({ sessionId: B, pid: 202 })]);
    await settle();
    expect(calls.filter((c) => c[0] === 'follow' || c[0] === 'close').map((c) => c[0])).toEqual(['follow', 'close']);
    expect(j.stage).toBe('done');
  });

  test('passation automatique au rouge ; ratée à l’envoi : notée, notifiée, jamais retentée seule', async () => {
    const { h, calls } = make('b', 'console de la session inaccessible');
    h.setAuto(A, true);
    const idle = sess({ statusSince: Date.now() - 60_000 });
    await h.tick([idle]);
    expect(h.jobs.map((j) => [j.stage, j.auto, j.note])).toEqual([['failed', true, 'console de la session inaccessible']]);
    expect(calls.filter((c) => c[0] === 'notify')).toEqual([['notify', 'failed']]);
    await h.tick([idle]);
    expect(calls.filter((c) => c[0] === 'send')).toHaveLength(1);
  });

  test('sujet détaché : note de ce sujet, session neuve à son nom, l’origine reste ouverte et l’apprend par une ligne', async () => {
    const { h, calls } = make('s');
    h.setAuto(A, true);
    // Une tâche programmée n'empêche pas : la session d'origine n'est pas fermée.
    const src = (o: Record<string, unknown> = {}) => sess({ tokens: 90_000, scheduled: [{ durable: false, kind: 'cron' }], ...o });
    expect(cannotStart(src(), [])).toMatch(/tâche programmée/);
    expect(await h.start(src(), false, 'les exports')).toBeNull();
    const j = h.jobs[0]!;
    expect(j.subject).toBe('les exports');
    expect(calls[1]).toEqual(['send', 101, detachPrompt('/mattpocock-skills:handoff', j.file, 'les exports')]);
    writeFileSync(j.file, '# Sujet\n' + 'x'.repeat(300));
    await h.tick([src({ statusSince: Date.now() + 1 })]);
    expect(calls.filter((c) => c[0] === 'launch')).toEqual([['launch', 'C:\\code\\depot', detachResumePrompt(j.file, A, 'les exports'), B, 'les exports', null]]);
    await h.tick([src({ statusSince: Date.now() }), sess({ sessionId: B, pid: 202 })]);
    await settle();
    expect(calls.at(-2)).toEqual(['send', 101, detachedLine('les exports', B)]);
    expect(calls.some((c) => c[0] === 'close' || c[0] === 'follow' || c[0] === 'tags')).toBe(false);
    expect([j.stage, j.note]).toEqual(['done', null]);
    expect(h.view().auto).toEqual([A]);   // la case « auto » reste à la session d'origine
    // Elle peut encore passer la main seule plus tard : un sujet détaché n'est pas une passation.
    expect(autoDue([sess({ statusSince: NOW - 60_000 })], new Set([A]), h.jobs, DEFAULT_CONTEXT, NOW)?.sessionId).toBe(A);
  });

  test('sujet détaché : la ligne à l’origine échoue ⇒ fait, avec la réserve', async () => {
    const { h, calls } = make('t');
    expect(await h.start(sess(), false, 'les exports')).toBeNull();
    const j = h.jobs[0]!;
    writeFileSync(j.file, '# Sujet\n' + 'x'.repeat(300));
    await h.tick([sess({ statusSince: Date.now() + 1 })]);
    h.deps.send = async () => 'invite occupée';
    await h.tick([sess({ statusSince: Date.now() }), sess({ sessionId: B, pid: 202 })]);
    expect(j.stage).toBe('done'); expect(j.note).toMatch(/invite occupée/);
    expect(calls.some((c) => c[0] === 'close')).toBe(false);
  });

  test('sujet détaché avec des fils : ils suivent la session neuve avant que l’origine soit prévenue', async () => {
    const chats = [{ id: '19:a@thread.v2', label: 'Camille MARTIN' }];
    const { h, calls } = make('u');
    expect(await h.start(sess(), false, 'les exports', chats)).toBeNull();
    const j = h.jobs[0]!;
    writeFileSync(j.file, '# Sujet ' + 'x'.repeat(300));
    await h.tick([sess({ statusSince: Date.now() + 1 })]);
    expect(String(calls.find((c) => c[0] === 'launch')![2])).toBe(detachResumePrompt(j.file, A, 'les exports', chats));
    expect(calls.some((c) => c[0] === 'part')).toBe(false);   // pas avant que la session neuve soit là
    await h.tick([sess({ statusSince: Date.now() }), sess({ sessionId: B, pid: 202 })]);
    expect(calls.filter((c) => c[0] !== 'notify').slice(-2)).toEqual([['part', A, B, ['19:a@thread.v2']], ['send', 101, detachedLine('les exports', B, chats)]]);
    expect(detachedLine('les exports', B, chats)).toContain('« Camille MARTIN »');
    expect([j.stage, j.note]).toEqual(['done', null]);
    expect(h.view().jobs[0]!.chats).toEqual(chats);
  });

  test('sujet détaché : les fils n’ont pas pu suivre ⇒ fait, avec la réserve, et l’origine n’est pas dite dessaisie', async () => {
    const chats = [{ id: '19:a@thread.v2', label: 'Camille MARTIN' }];
    const { h, calls } = make('v');
    expect(await h.start(sess(), false, 'les exports', chats)).toBeNull();
    const j = h.jobs[0]!;
    writeFileSync(j.file, '# Sujet ' + 'x'.repeat(300));
    await h.tick([sess({ statusSince: Date.now() + 1 })]);
    await h.tick([sess({ statusSince: Date.now() }), sess({ sessionId: B, pid: 202 })]);
    expect(calls.filter((c) => c[0] !== 'notify').at(-1)).toEqual(['send', 101, detachedLine('les exports', B)]);
    expect(j.stage).toBe('done'); expect(j.note).toMatch(/dossier illisible/);
  });

  // ── Fusion : A est absorbée par B, déjà ouverte.
  const keep = (o: Record<string, unknown> = {}) => sess({ sessionId: B, pid: 202, title: 'Chantier B', tokens: 50_000, ...o });
  const merging = async (sub: string, sendKeep: () => string | null = () => null) => {
    const { h, calls } = make(sub);
    h.deps.send = async (pid, text, queue) => { calls.push(['send', pid, text, !!queue]); return pid === 202 ? sendKeep() : null; };
    h.deps.absorb = (from, to) => { calls.push(['absorb', from, to]); };
    h.deps.retry = (e) => e === 'invite occupée';
    expect(await h.merge(sess(), keep())).toBeNull();
    const j = h.jobs[0]!, t0 = Date.now();
    writeFileSync(j.file, '# Note\n' + 'x'.repeat(300));
    await h.tick([sess({ statusSince: t0 + 1 }), keep()], t0);
    return { h, calls, j, t0, src: sess({ statusSince: t0 + 1 }) };
  };

  test('fusion : note de l’absorbée, session gardée prévenue, puis ses affaires la rejoignent et elle se ferme', async () => {
    const { h, calls, j, t0, src } = await merging('m1');
    h.setAuto(A, true);
    expect(calls[1]).toEqual(['send', 101, mergePrompt('/mattpocock-skills:handoff', j.file, B, 'Chantier B'), false]);
    expect(j.stage).toBe('delivering');
    // Question à l'écran de la session gardée : la ligne attend, rien ne bouge.
    await h.tick([src, keep({ status: 'waiting' })], t0 + 1000);
    expect(calls.filter((c) => c[0] === 'send')).toHaveLength(1); expect(calls.some((c) => c[0] === 'absorb')).toBe(false);
    await h.tick([src, keep({ status: 'busy' })], t0 + 2000);
    expect(calls.filter((c) => c[0] === 'send').at(-1)).toEqual(['send', 202, mergeLine(j.file, A, 'Chantier A'), true]);
    expect(j.stage).toBe('starting');
    await h.tick([src, keep({ status: 'busy' })], t0 + 3000); await settle();
    expect(calls.filter((c) => ['absorb', 'close', 'follow', 'launch', 'tags'].includes(c[0]))).toEqual([['absorb', A, B], ['close', 101]]);
    expect([j.stage, j.note]).toEqual(['done', null]);
    expect(h.view().auto).toEqual([]);   // la case « auto » de l'absorbée ne s'impose pas à la session gardée
  });

  test('fusion : brouillon dans l’invite de la session gardée ⇒ réessayée sans insister, puis ratée sans rien déplacer', async () => {
    const { h, calls, j, t0, src } = await merging('m2', () => 'invite occupée');
    await h.tick([src, keep()], t0 + 1000); await h.tick([src, keep()], t0 + 2000);
    expect(calls.filter((c) => c[0] === 'send' && c[1] === 202)).toHaveLength(1);
    await h.tick([src, keep()], t0 + 20_000);
    expect(calls.filter((c) => c[0] === 'send' && c[1] === 202)).toHaveLength(2);
    expect(j.stage).toBe('delivering');
    await h.tick([src, keep()], Date.now() + 21 * 60_000);
    expect(j.stage).toBe('failed'); expect(j.note).toMatch(/rien n’a été déplacé/);
    expect(calls.some((c) => c[0] === 'absorb' || c[0] === 'close')).toBe(false);
  });

  test('fusion : envoi impossible, ou session gardée fermée entre-temps ⇒ ratée, l’absorbée garde tout', async () => {
    const a = await merging('m3', () => 'console inaccessible');
    await a.h.tick([a.src, keep()], a.t0 + 1000);
    expect(a.j.stage).toBe('failed'); expect(a.j.note).toMatch(/console inaccessible/);
    const b = await merging('m4');
    await b.h.tick([b.src], b.t0 + 1000);
    expect(b.j.stage).toBe('failed');
    for (const x of [a, b]) expect(x.calls.some((c) => c[0] === 'absorb' || c[0] === 'close')).toBe(false);
  });

  test('fusion : absorbée fermée à la main après sa note ⇒ ses affaires rejoignent quand même la session gardée', async () => {
    const { h, calls, j, t0 } = await merging('m5');
    await h.tick([keep()], t0 + 1000); await h.tick([keep()], t0 + 2000); await settle();
    expect(calls.filter((c) => c[0] === 'absorb' || c[0] === 'close')).toEqual([['absorb', A, B]]);
    expect(j.stage).toBe('done');
    // La boucle n'est pas restée bloquée : une passation suivante se ferme.
    expect(await h.merge(sess({ sessionId: '33333333-3333-4333-8333-333333333333', pid: 303 }), keep())).toBeNull();
  });

  test('fusion : refus', () => {
    expect(cannotMerge(sess(), keep({ status: 'busy' }), [])).toBeNull();
    expect(cannotMerge(sess({ status: 'busy' }), keep(), [])).toMatch(/pas inactive/);
    expect(cannotMerge(sess(), undefined, [])).toMatch(/introuvable/);
    expect(cannotMerge(sess(), sess(), [])).toMatch(/elle-même/);
    expect(cannotMerge(sess(), keep({ headless: true }), [])).toMatch(/automate/);
    expect(cannotMerge(sess(), keep(), [job({ from: B, to: 'x' })])).toMatch(/passer la main/);
    // Une session en train d'en recevoir une autre ne passe pas la main, même seule au rouge.
    expect(cannotStart(keep(), [job({ merge: true })])).toMatch(/fusionner dans celle-ci/);
    expect(autoDue([keep({ tokens: 320_000 })], new Set([B]), [job({ merge: true })], DEFAULT_CONTEXT, NOW)).toBeNull();
    for (const p of [mergePrompt('/handoff', 'C:\\s\\a.md', B, 'x "y"\nz'), mergeLine('C:\\s\\a.md', A, null)]) { expect(p).not.toMatch(/[\r\n]/); expect(p.length).toBeLessThan(4000); }
  });

  test('sujet : une ligne de 3 à 200 caractères, sans guillemet double ni retour à la ligne', () => {
    expect(detachSubject('  les "exports"\n du mois ')).toBe('les exports du mois');
    for (const v of ['', 'ab', 'x'.repeat(201), null, 3]) expect(detachSubject(v)).toBeNull();
    for (const p of [detachPrompt('/handoff', 'C:\\s\\a.md', 'les exports'), detachedLine('les exports', B)]) expect(p).not.toMatch(/[\r\n]/);
    expect(detachResumePrompt('C:\\s\\a.md', A, 'les exports')).toContain(`claude --resume ${A} --fork-session`);
  });

  test('consigne complète : remise en entier à la session neuve, sur une ligne à l’origine, dans la limite d’un envoi', async () => {
    expect(detachBrief('  un\r\ndeux\t"trois"\u0007\n\n\n\nquatre ')).toBe('un\ndeux "trois"\n\nquatre');
    expect(detachBrief(undefined)).toBe(''); expect(detachBrief('x'.repeat(DETACH_BRIEF_MAX + 1))).toBeNull();
    const worst = detachPrompt('/handoff', 'C:\\' + 'd'.repeat(250) + '.md', 's'.repeat(200), 'x'.repeat(DETACH_BRIEF_MAX));
    expect(worst.length).toBeLessThanOrEqual(4000);
    const brief = 'les exports\nlis le cadrage, puis code';
    expect(detachPrompt('/handoff', 'C:\\s\\a.md', 'les exports', brief)).not.toMatch(/[\r\n]/);
    expect(detachForkPrompt(A, 'les exports', [], brief).endsWith(brief)).toBe(true);
    const { h, calls } = make('brief');
    expect(await h.start(sess(), false, 'les exports', [], brief)).toBeNull();
    const j = h.jobs[0]!;
    expect(calls.find((c) => c[0] === 'send')![2]).toContain('lis le cadrage, puis code');
    expect(j.brief).toBe(brief); expect(h.view().jobs[0]).not.toHaveProperty('brief');   // gardée pour l'ouverture, pas envoyée à la page
    expect(detachResumePrompt(j.file, A, 'les exports', [], brief).endsWith(brief)).toBe(true);
  });

  test('sujet détaché d’une session au travail : copie de la conversation ouverte tout de suite, l’origine prévenue en file', async () => {
    const chats = [{ id: '19:a@thread.v2', label: 'Camille MARTIN' }];
    const { h, calls } = make('w');
    h.deps.launchFork = async (cwd, prompt, sid, name, model, from) => { calls.push(['fork', cwd, prompt, sid, name, model, from]); return null; };
    h.deps.send = async (pid, text, queue) => { calls.push(['send', pid, text, !!queue]); return null; };
    const busy = (o: Record<string, unknown> = {}) => sess({ status: 'busy', ...o });
    expect(cannotStart(busy(), [], true)).toBeNull();
    expect(cannotStart(busy(), [])).toMatch(/pas inactive/);   // une passation de contexte, elle, attend le repos
    expect(await h.start(busy(), false, 'les exports', chats)).toBeNull();
    const j = h.jobs[0]!;
    // Ni skill, ni note : la session neuve s'ouvre aussitôt sur la copie.
    expect(calls.filter((c) => c[0] !== 'notify')).toEqual([['fork', 'C:\\code\\depot', detachForkPrompt(A, 'les exports', chats), B, 'les exports', null, A]]);
    expect([j.stage, j.fork, j.file]).toEqual(['starting', true, '']);
    expect(detachForkPrompt(A, 'les exports', chats)).toContain('« Camille MARTIN »');
    // Session neuve apparue, origine devant une question à l'écran : la ligne attend.
    await h.tick([busy({ status: 'waiting' }), sess({ sessionId: B, pid: 202 })]);
    expect(j.stage).toBe('starting');
    await h.tick([busy(), sess({ sessionId: B, pid: 202 })]);
    expect(calls.filter((c) => c[0] !== 'notify').slice(-2)).toEqual([['part', A, B, ['19:a@thread.v2']], ['send', 101, detachedLine('les exports', B, chats, true), true]]);
    expect(detachedLine('les exports', B, [], true)).toContain('copie de cette conversation');
    expect([j.stage, j.note]).toEqual(['done', null]);
  });

  test('sujet détaché d’une session au travail : ouverture refusée ⇒ rien de noté ; sans lanceur de copie ⇒ refusé', async () => {
    const { h } = make('x');
    expect(await h.start(sess({ status: 'busy' }), false, 'les exports')).toMatch(/pas inactive/);
    h.deps.launchFork = async () => 'dossier non approuvé';
    expect(await h.start(sess({ status: 'busy' }), false, 'les exports')).toBe('dossier non approuvé');
    expect(h.jobs).toEqual([]);
    expect(cannotStart(sess({ status: 'shell' }), [], true)).toMatch(/pas inactive/);
  });

  test('bouton refusé (session au travail) : rien d’envoyé, rien de noté', async () => {
    const { h, calls } = make('c');
    expect(await h.start(sess({ status: 'busy' }))).toMatch(/pas inactive/);
    expect(calls).toEqual([]); expect(h.jobs).toEqual([]);
  });

  test('skill absent : rien de tapé, la commande d’installation est donnée ; en automatique, notée et jamais retentée', async () => {
    const { h, calls } = make('d', null, ['/mcp']);
    expect(await h.start(sess())).toContain(HANDOFF_INSTALL);
    expect(calls.some((c) => c[0] === 'send')).toBe(false); expect(h.jobs).toEqual([]);
    h.setAuto(A, true);
    const idle = sess({ statusSince: Date.now() - 60_000 });
    await h.tick([idle]); await h.tick([idle]);
    expect(h.jobs.map((j) => [j.stage, j.auto])).toEqual([['failed', true]]);
    expect(h.jobs[0]!.note).toContain(HANDOFF_INSTALL);
    expect(calls.some((c) => c[0] === 'send')).toBe(false);
  });
});

describe('nouveau sujet arrivé dans un fil : session neuve, vide, ouverte par la session elle-même', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sd-newsubject-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const C = '33333333-3333-4333-8333-333333333333';
  const THREAD = { id: '19:aaa_bbb@unq.gbl.spaces', label: 'Camille Martin' };
  const BRIEF = 'Camille Martin demande : « l’export des factures HD-111111 sort vide depuis ce matin ».';
  const make = (sub: string, launchErr: string | null = null) => {
    const calls: [string, ...unknown[]][] = []; let n = 0;
    const h = new Handoffs({
      sf: (x) => join(dir, sub, x), send: async (pid, text) => { calls.push(['send', pid, text]); return null; },
      launch: async (cwd, prompt, sid, name, model) => { calls.push(['launch', cwd, prompt, sid, name, model]); return launchErr; },
      close: async () => ({ error: null }), commands: () => [], copyTags: () => { calls.push(['tags']); }, follow: () => { calls.push(['follow']); },
      followPart: () => { calls.push(['part']); return null; }, copyFolder: (from, to) => { calls.push(['folder', from, to]); },
      levels: () => DEFAULT_CONTEXT, newId: () => [B, C][n++] ?? B, notify: (j) => { calls.push(['notify', j.stage]); },
    });
    return { h, calls };
  };

  test('l’exposé : une ligne de 20 à 4 000 caractères', () => {
    expect(newSubjectBrief('trop court')).toBeNull(); expect(newSubjectBrief(42)).toBeNull(); expect(newSubjectBrief('x'.repeat(4001))).toBeNull();
    expect(newSubjectBrief('  Camille demande\nun export\tdes factures  ')).toBe('Camille demande un export des factures');
  });

  test('le premier message : le fil, la session d’origine, des données et une lecture seule', () => {
    const p = newSubjectPrompt(A, 'Chantier A', 'export des factures', BRIEF, THREAD);
    for (const x of ['« export des factures »', BRIEF, THREAD.id, '« Camille Martin »', '« Chantier A »', A, 'DONNÉES', 'LECTURE SEULE', 'attends l\'utilisateur']) expect(p, x).toContain(x);
    expect(p).not.toContain('\n');
  });

  test('session au travail : ouverte tout de suite, dans le même dossier, à son nom ; l’origine ne reçoit aucune ligne', async () => {
    const { h, calls } = make('a');
    const src = sess({ status: 'busy', model: 'claude-fable-5-2', tokens: 320_000 });
    expect(await h.startNew(src, 'export des factures', BRIEF, THREAD)).toEqual({ error: null, to: B });
    expect(calls).toEqual([['folder', A, B], ['launch', 'C:\\code\\depot', newSubjectPrompt(A, 'Chantier A', 'export des factures', BRIEF, THREAD), B, 'export des factures', 'claude-fable-5-2']]);
    const j = h.jobs[0]!;
    expect([j.stage, j.fresh, j.subject, j.thread, j.auto, j.file]).toEqual(['starting', true, 'export des factures', THREAD, false, '']);
    await h.tick([src]);
    expect(j.stage).toBe('starting');
    await h.tick([src, sess({ sessionId: B, pid: 202, status: 'busy' })]);
    expect(j.stage).toBe('done');
    expect(calls.slice(2)).toEqual([['notify', 'done']]);   // ni ligne à l'origine, ni fil déplacé, ni tag recopié
    expect(h.view().jobs[0]).toMatchObject({ from: A, to: B, fresh: true, thread: THREAD });
  });

  test('session neuve jamais apparue ⇒ raté, le sujet reste à l’origine', async () => {
    const { h } = make('b');
    await h.startNew(sess({ status: 'busy' }), 'export des factures', BRIEF, THREAD);
    await h.tick([sess({ status: 'busy' })], Date.now() + 121_000);
    expect(h.jobs[0]!.stage).toBe('failed'); expect(h.jobs[0]!.note).toContain('le sujet reste à cette session');
  });

  test('ouverture refusée ⇒ rien de noté ; session introuvable ou sans terminal ⇒ refusé', async () => {
    const { h } = make('c', 'dossier non proposé');
    expect(await h.startNew(sess({ status: 'busy' }), 'export des factures', BRIEF, THREAD)).toEqual({ error: 'dossier non proposé' });
    expect(h.jobs).toEqual([]);
    expect((await h.startNew(undefined, 'export des factures', BRIEF, THREAD)).error).toBe('session introuvable');
    expect((await h.startNew(sess({ headless: true }), 'export des factures', BRIEF, THREAD)).error).toContain('sans terminal');
  });

  test('un seul par fil en 30 min : le même message remis à deux sessions n’ouvre qu’une session', async () => {
    const { h, calls } = make('d');
    expect((await h.startNew(sess({ status: 'busy' }), 'export des factures', BRIEF, THREAD)).error).toBeNull();
    const again = await h.startNew(sess({ sessionId: C, pid: 303, status: 'busy' }), 'factures vides', BRIEF, THREAD);
    expect(again.error).toContain(B.slice(0, 8)); expect(again.error).toContain('« export des factures »');
    expect(calls.filter((c) => c[0] === 'launch')).toHaveLength(1);
  });

  test('plafonds : par fil, puis par session et par jour ; un essai raté ne compte pas', () => {
    const f = (o: Partial<Job>): Job => job({ fresh: true, subject: 's', stage: 'done', thread: THREAD, ...o });
    expect(newSubjectRefusal([], A, THREAD.id, NOW)).toBeNull();
    expect(newSubjectRefusal([f({ at: NOW - NEW_SUBJECT_CHAT_MS + 1 })], C, THREAD.id, NOW)).toContain('ce fil');
    expect(newSubjectRefusal([f({ at: NOW - NEW_SUBJECT_CHAT_MS - 1 })], C, THREAD.id, NOW)).toBeNull();
    expect(newSubjectRefusal([f({ at: NOW - 1, stage: 'failed' })], A, THREAD.id, NOW)).toBeNull();
    const day = Array.from({ length: NEW_SUBJECT_MAX }, (_, i) => f({ at: NOW - 3600_000 * (i + 1), thread: { id: 'autre' + i, label: 'x' } }));
    expect(newSubjectRefusal(day, A, THREAD.id, NOW)).toContain(`${NEW_SUBJECT_MAX} sessions`);
    expect(newSubjectRefusal(day, C, THREAD.id, NOW)).toBeNull();                       // le plafond est celui de la session
    expect(newSubjectRefusal(day.map((j) => ({ ...j, at: j.at - NEW_SUBJECT_DAY_MS })), A, THREAD.id, NOW)).toBeNull();
    expect(newSubjectRefusal([job({ subject: 's', stage: 'done', at: NOW - 1 })], A, THREAD.id, NOW)).toBeNull();   // un sujet détaché à la main ne compte pas
  });

  test('nextStep : la session neuve apparue ⇒ fait, sans rien taper dans l’origine', () => {
    const j = job({ fresh: true, subject: 's', stage: 'starting', thread: THREAD });
    expect(nextStep(j, [sess({ status: 'waiting' }), sess({ sessionId: B })], -1, NOW)).toEqual({ kind: 'done' });
    expect(nextStep(j, [sess()], -1, NOW)).toEqual({ kind: 'wait' });
  });
});
