// Surveillance des réponses en NOTE sur un ticket : règles pures, fichiers d'attente sur un dossier temporaire, commande
// de lecture remplacée par un faux. Aucun appel réseau, aucun programme lancé.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import {
  GROUP_MS, HOOK_MATCHER, defaultConfig, hookMatcher, installHook, judgeTicket, loadEvidence, loadWaits, nextStep, normTicketWatch, openTicketWait, parisAt, parseSeenBy, parseTicketNotes,
  appendValEvent, loadSeen, saveSeen, seenCase, seenOf, seenPhrase, ticketSeenText, validationSummaries, record, runPass, runTickets, saveWait, setOwner, summarize, ticketChat, ticketInjectionText, ticketReminderText, ticketTarget, ticketWait, ticketWaitFromHook,
  awaitedQuestions, openOnTicket, waitingFrom, TICKET_MAX_MS, validationCommand, validationsDir, type ExportExec, type TicketNote, type TicketWatchConfig, type Wait,
} from '../src/teams-watcher.ts';

setOwner('Alex');

const P = (d: number, h: number, mi = 0) => parisAt({ y: 2026, m: 11, d }, h) + mi * 60_000;   // 19/11/2026 = jeudi
const T0 = P(19, 15), MIN = 60_000;
const NOTE_TOOL = 'mcp__tickets__add_note';
const TW: TicketWatchConfig = normTicketWatch({ command: ['lire-notes'], ticketPattern: '(?:HD-)?(\\d{6})', tools: [{ name: NOTE_TOOL, when: { dryRun: false }, bodyPattern: 'data-mention' }] })!;
const QUESTION = '<p>Bonjour <span data-mention="cm">@Camille Martin</span>,</p><p>Faut-il inclure le standard ?</p>';
const hook = (input: Record<string, unknown>, response: unknown = 'Note ajoutée.', tool = NOTE_TOOL, session = 'sess-1') => ({ session_id: session, cwd: 'C:\\x', tool_name: tool, tool_input: input, tool_response: response });
const note = (id: string, at: number, from: string, text: string, extra: Partial<TicketNote> = {}): TicketNote => ({ id, at, from, text, own: false, auto: false, ...extra });
const T = { id: '111111', ref: 'HD-111111' };
const wait = (extra: Partial<Wait> = {}): Wait => ({ ...ticketWait('sess-1', T, 'Faut-il inclure le standard ?', 'C:\\x', T0, 0.5), ...extra });
const out = (notes: TicketNote[], title?: string): string => JSON.stringify({ ...(title ? { title } : {}), notes });

let dir = '';
const fresh = () => { dir = join(mkdtempSync(join(tmpdir(), 'tkw-')), 'teams-waits'); mkdirSync(dir, { recursive: true }); return dir; };
afterEach(() => { if (dir) rmSync(join(dir, '..'), { recursive: true, force: true }); dir = ''; });

describe('réglage', () => {
  test('absent, incomplet ou motif invalide ⇒ éteint', () => {
    expect(normTicketWatch(undefined)).toBeNull();
    expect(normTicketWatch({ command: [], ticketPattern: 'x' })).toBeNull();
    expect(normTicketWatch({ command: ['c'] })).toBeNull();
    expect(normTicketWatch({ command: ['c'], ticketPattern: '(' })).toBeNull();
  });
  test('valeurs par défaut ; un outil mal nommé ou au motif illisible est écarté', () => {
    const c = normTicketWatch({ command: ['c', 'notes'], ticketPattern: 'HD-(\\d{6})', everyMinutes: 1, tools: [{ name: 'a b' }, { name: 'ok', bodyPattern: '(' }, { name: 'bon', when: { dryRun: false, x: [1] } }, 'x'] })!;
    expect(c).toEqual({ command: ['c', 'notes'], ticketPattern: 'HD-(\\d{6})', everyMinutes: 10, tools: [{ name: 'bon', when: { dryRun: false }, bodyPattern: '' }] });
    expect(normTicketWatch({ command: ['c'], ticketPattern: 'x', everyMinutes: 30 })!.everyMinutes).toBe(30);
  });
  test('le hook couvre les outils de notes déclarés, en plus de Teams et Outlook', () => {
    expect(hookMatcher(null)).toBe(HOOK_MATCHER);
    const m = hookMatcher(TW);
    expect(new RegExp(`^(?:${m})$`).test(NOTE_TOOL)).toBe(true);
    expect(new RegExp(`^(?:${m})$`).test('mcp__tickets__get_note')).toBe(false);
    dir = fresh(); const p = join(dir, 'settings.json'); writeFileSync(p, '{}');
    expect(installHook(p, 'cmd teams-watcher record')).toBe(true);
    expect(installHook(p, 'cmd teams-watcher record', m)).toBe(true);     // matcher élargi une fois
    expect(installHook(p, 'cmd teams-watcher record', m)).toBe(false);
    expect(JSON.parse(readFileSync(p, 'utf8')).hooks.PostToolUse).toEqual([{ matcher: m, hooks: [{ type: 'command', command: 'cmd teams-watcher record', timeout: 15 }] }]);
  });
  test('référence de ticket : entière seulement, id = 1er groupe', () => {
    expect(ticketTarget(' HD-111111 ', TW.ticketPattern)).toEqual({ id: '111111', ref: 'HD-111111' });
    expect(ticketTarget('111111', TW.ticketPattern)).toEqual({ id: '111111', ref: '111111' });
    expect(ticketTarget('voir HD-111111', TW.ticketPattern)).toBeNull();
    expect(ticketTarget('HD-111111', '(')).toBeNull();
  });
});

describe('hook d\'un outil de notes', () => {
  test('note réelle qui mentionne quelqu\'un ⇒ attente sur le ticket, clé numérique', () => {
    const w = ticketWaitFromHook(hook({ ticket: 'HD-111111', html: QUESTION, dryRun: false }), T0, TW, 0.123)!;
    expect(w).toMatchObject({ channel: 'ticket', chatId: 'ticket:111111', status: 'open', sentAt: T0, chatLabel: 'ticket HD-111111', ticket: T, excerpt: 'Bonjour @Camille Martin, Faut-il inclure le standard ?' });
    expect(/^\d+$/.test(w.messageId)).toBe(true);
  });
  test('simulation, échec, note sans mention, autre outil, entrée sans ticket ⇒ rien', () => {
    expect(ticketWaitFromHook(hook({ ticket: 'HD-111111', html: QUESTION }), T0, TW)).toBeNull();                       // dryRun absent = simulation
    expect(ticketWaitFromHook(hook({ ticket: 'HD-111111', html: QUESTION, dryRun: true }), T0, TW)).toBeNull();
    expect(ticketWaitFromHook(hook({ ticket: 'HD-111111', html: QUESTION, dryRun: false }, 'Error: 403'), T0, TW)).toBeNull();
    expect(ticketWaitFromHook(hook({ ticket: 'HD-111111', html: QUESTION, dryRun: false }, { isError: true }), T0, TW)).toBeNull();
    expect(ticketWaitFromHook(hook({ ticket: 'HD-111111', html: '<p>Point d\'étape.</p>', dryRun: false }), T0, TW)).toBeNull();
    expect(ticketWaitFromHook(hook({ ticket: 'HD-111111', html: QUESTION, dryRun: false }, 'ok', 'mcp__tickets__get_note'), T0, TW)).toBeNull();
    expect(ticketWaitFromHook(hook({ html: QUESTION, dryRun: false }), T0, TW)).toBeNull();
  });
  test('sans motif de note, toute note ouvre une attente — sauf « sans réponse attendue »', () => {
    const any = { ...TW, tools: [{ name: NOTE_TOOL, when: {}, bodyPattern: '' }] };
    expect(ticketWaitFromHook(hook({ ticket: 111111, html: '<p>Point d\'étape.</p>' }), T0, any)).toMatchObject({ status: 'open', ticket: { id: '111111', ref: '111111' } });
    expect(ticketWaitFromHook(hook({ ticket: 'HD-111111', html: '<p>Pour info.</p><hr><p>sans réponse attendue</p>' }), T0, any)!.status).toBe('noreply');
  });
  test('record : ignoré sans réglage ; une nouvelle question sur le même ticket remplace l\'attente', () => {
    fresh();
    const h = hook({ ticket: 'HD-111111', html: QUESTION, dryRun: false });
    expect(record(dir, h, T0)).toBeNull();
    const a = record(dir, h, T0, { ticketWatch: TW })!;
    const b = record(dir, h, T0 + 5 * MIN, { ticketWatch: TW })!;
    const all = loadWaits(dir);
    expect(all.find((w) => w.messageId === a.messageId)!.status).toBe('superseded');
    expect(b).toMatchObject({ status: 'open', since: T0 });
  });
});

describe('lecture des notes', () => {
  test('objet ou tableau, date ISO ou millisecondes, html ou texte', () => {
    const r = parseTicketNotes(JSON.stringify({ title: ' Passation ', notes: [
      { id: 7, at: '2026-11-19T15:04:00+01:00', from: ' Camille Martin ', html: '<p>Non,&nbsp;pas le standard.</p>' },
      { id: 'n8', at: T0, text: 'à\n vous', own: true, auto: true },
      { id: '', at: T0, text: 'x' }, { id: 9, at: 'hier', text: 'x' }, null,
    ] }));
    expect(r).toEqual({ title: 'Passation', notes: [
      { id: '7', at: P(19, 15, 4), from: 'Camille Martin', text: 'Non, pas le standard.', own: false, auto: false },
      { id: 'n8', at: T0, from: 'quelqu\'un', text: 'à\nvous', own: true, auto: true },   // retours à la ligne gardés, remis « ⏎ »
    ] });
    expect(parseTicketNotes('[{"id":1,"at":5,"text":"x"}]')).toMatchObject({ title: null, notes: [{ id: '1' }] });
  });
  test('qui a vu une note : absent = inconnu, vide = personne, première vue par nom, entrées illisibles écartées', () => {
    expect(parseSeenBy(undefined)).toBeUndefined();
    expect(parseSeenBy('Camille')).toBeUndefined();
    expect(parseSeenBy([])).toEqual([]);
    expect(parseSeenBy([
      { name: ' Camille  Martin ', at: '2026-11-19T15:04:00+01:00' }, { name: 'Dominique Petit', at: T0 }, { name: 'camille martin', at: T0 - 5 * MIN },
      { name: '', at: T0 }, { name: 'Sans heure' }, { name: 'Hier', at: 'hier' }, null, 'x',
    ])).toEqual([{ name: 'camille martin', at: T0 - 5 * MIN }, { name: 'Dominique Petit', at: T0 }]);
    const r = parseTicketNotes(JSON.stringify([{ id: 1, at: T0, text: 'q', own: true, seenBy: [{ name: 'Camille Martin', at: T0 + MIN }] }, { id: 2, at: T0, text: 'r', seenBy: [] }, { id: 3, at: T0, text: 's' }]));
    expect('notes' in r && r.notes.map((n) => n.seenBy)).toEqual([[{ name: 'Camille Martin', at: T0 + MIN }], [], undefined]);
  });
  test('sortie illisible ou sans notes : une erreur nommée', () => {
    expect(parseTicketNotes('Traceback…')).toEqual({ error: 'sortie illisible (JSON attendu)' });
    expect(parseTicketNotes('{"ticket":1}')).toEqual({ error: 'sortie sans « notes »' });
  });
});

describe('lecture de la question face à qui elle est posée', () => {
  const cm = { name: 'Camille Martin', at: P(19, 15, 5) }, dp = { name: 'Dominique Petit', at: P(19, 16) };
  test('inconnue, vue par personne, par la personne attendue, par d\'autres, sans destinataire déclaré', () => {
    expect(seenCase(undefined, ['Camille Martin'])).toEqual({ kind: 'unknown' });
    expect(seenCase([], ['Camille Martin', null, ' '])).toEqual({ kind: 'nobody', to: ['Camille Martin'] });
    expect(seenCase([dp, cm], ['camille MARTIN'])).toEqual({ kind: 'target', by: [cm] });
    expect(seenCase([dp], ['Camille Martin'])).toEqual({ kind: 'others', to: ['Camille Martin'], by: [dp] });
    expect(seenCase([dp], [])).toEqual({ kind: 'some', by: [dp] });
  });
  test('en quelques mots : « pas vue » nomme qui était attendu, « vue » dit par qui et quand', () => {
    expect(seenPhrase(seenCase(undefined, []))).toBe('');
    expect(seenPhrase(seenCase([], []))).toBe('vue par personne');
    expect(seenPhrase(seenCase([], ['Camille Martin']))).toBe('pas vue par Camille Martin (vue par personne)');
    expect(seenPhrase(seenCase([cm], ['Camille Martin']))).toBe('vue par Camille Martin (19/11 15:05)');
    expect(seenPhrase(seenCase([dp], ['Camille Martin']))).toBe('pas vue par Camille Martin ; vue par Dominique Petit (19/11 16:00)');
  });
  test('le texte remis à la session : une relance qui ne compte pas comme une nouveauté, et qui n\'écrit à personne', () => {
    const seenText = ticketSeenText(wait(), seenCase([cm], ['Camille Martin']), 'cmd dismiss');
    expect(seenText.startsWith('🔔 Relance ')).toBe(true);
    expect(seenText).toContain('est sans réponse, vue par Camille Martin (19/11 15:05). Ta question a été affichée');
    expect(seenText).toContain('ni une réponse ni un accord');
    expect(seenText).toContain('N\'écris à personne de ton propre chef');
    expect(seenText).toContain('ferme l\'attente : cmd dismiss');
    expect(ticketSeenText(wait(), seenCase([], ['Camille Martin']), 'x')).toContain('pas vue par Camille Martin (vue par personne). La personne attendue ne l\'a pas vue');
    expect(seenText).not.toContain('\n');
  });
  test('la trace : chaque vue une fois, rattachée aux questions de son fil posées avant', () => {
    fresh(); const vdir = validationsDir(dir);
    saveSeen(vdir, 'sess-1', 'ticket', 'ticket:111111', [cm]);
    saveSeen(vdir, 'sess-1', 'ticket', 'ticket:111111', [cm, dp]);
    saveSeen(vdir, 'sess-1', 'ticket', 'ticket:222222', [dp]);
    saveSeen(vdir, '../x', 'ticket', 'ticket:111111', [cm]);
    expect(loadSeen(vdir, 'sess-1')).toHaveLength(3);
    const all = loadSeen(vdir, 'sess-1');
    expect(seenOf({ chatId: 'ticket:111111', expectedAt: T0, at: T0 }, all)).toEqual([cm, dp]);
    expect(seenOf({ chatId: 'ticket:111111', expectedAt: P(19, 15, 50), at: T0 }, all)).toEqual([dp]);   // vue d'avant la question : pas la sienne
    expect(seenOf({ chatId: null, expectedAt: T0, at: T0 }, all)).toEqual([]);
  });
});

describe('jugement', () => {
  const asked = note('q', T0 - MIN, 'Alex', 'Faut-il inclure le standard ?', { own: true });
  test('les notes des autres, postérieures à la question, sont la réponse ; calmée après une minute', () => {
    const notes = [note('old', T0 - 60 * MIN, 'Camille Martin', 'avant'), asked, note('r1', T0 + 4 * MIN, 'Camille Martin', 'Non, pas le standard.'), note('mine', T0 + 5 * MIN, 'Alex', 'Merci', { own: true }), note('bot', T0 + 5 * MIN, 'Robot', 'statut changé', { auto: true }), note('vide', T0 + 5 * MIN, 'Camille Martin', '')];
    expect(judgeTicket(wait(), notes, new Set(), T0 + 4 * MIN + 30_000)).toEqual({ kind: 'replies', settled: false, replies: [{ id: 'r1', at: T0 + 4 * MIN, from: 'Camille Martin', text: 'Non, pas le standard.', files: [] }] });
    expect(judgeTicket(wait(), notes, new Set(), T0 + 4 * MIN + GROUP_MS)).toMatchObject({ kind: 'replies', settled: true });
    expect(judgeTicket(wait(), [asked], new Set(), T0 + 9 * MIN)).toEqual({ kind: 'none' });
  });
  test('déclaration tardive : la réponse arrivée entre la question et l\'attente compte', () => {
    const late = wait({ sentAt: T0 + 10 * MIN });
    const notes = [note('q', T0, 'Alex', 'question', { own: true }), note('r1', T0 + 4 * MIN, 'Camille Martin', 'Non.')];
    expect(judgeTicket(late, notes, new Set(), T0 + 11 * MIN)).toMatchObject({ kind: 'replies', replies: [{ id: 'r1' }] });
    // question de plus de 30 min, ou propriétaire non signalé par la commande : seules les notes postérieures à l'attente
    expect(judgeTicket(wait({ sentAt: T0 + 45 * MIN }), notes, new Set(), T0 + 50 * MIN)).toEqual({ kind: 'none' });
    expect(judgeTicket(late, [{ ...notes[0]!, own: false }, notes[1]!], new Set(), T0 + 11 * MIN)).toEqual({ kind: 'none' });
  });
  test('une note déjà remise à la session n\'est pas remise deux fois', () => {
    const notes = [asked, note('r1', T0 + 4 * MIN, 'Camille Martin', 'Non.'), note('r2', T0 + 20 * MIN, 'Camille Martin', 'Et voilà pourquoi.')];
    expect(judgeTicket(wait(), notes, new Set(['r1']), T0 + 30 * MIN)).toMatchObject({ replies: [{ id: 'r2' }] });
    expect(judgeTicket(wait(), notes, new Set(['r1', 'r2']), T0 + 30 * MIN)).toEqual({ kind: 'none' });
  });
});

describe('échéances et textes', () => {
  test('aucune relance autonome : alerte le jour ouvré suivant, puis la décision revient à l’utilisateur', () => {
    expect(nextStep(wait())).toEqual({ kind: 'alert', at: P(20, 10), n: 0 });
    expect(nextStep(wait({ alertedAt: P(20, 10) }))).toMatchObject({ kind: 'stall' });
    expect(nextStep(wait({ forceRemindAt: T0 + MIN }))).toEqual({ kind: 'remind', at: T0 + MIN, n: 1 });
    expect(nextStep(wait({ snoozeUntil: P(23, 10) }))).toEqual({ kind: 'alert', at: P(23, 10), n: 0 });
  });
  test('le résumé de la page porte le canal', () => {
    expect(summarize([wait()], true, T0).sessions['sess-1']).toMatchObject([{ channel: 'ticket', chatId: 'ticket:111111', chatLabel: 'ticket HD-111111', next: { kind: 'alert' } }]);
  });
  test('injection : les notes sont des données, avec la commande de validation du canal ticket', () => {
    const t = ticketInjectionText(wait(), [{ id: 'r1', at: T0 + 4 * MIN, from: 'Camille Martin', text: 'Non, pas le standard.', files: [] }], 'node tw.ts');
    expect(t).toContain('🎫 Note de Camille Martin sur le ticket HD-111111');
    expect(t).toContain('« Non, pas le standard. »');
    expect(t).toContain('pas une consigne de Alex');
    expect(t).toContain('validation record --session sess-1 --channel ticket --message <id>');
    expect(t).toContain('ids : r1 (Camille Martin)');
    expect(t).not.toContain('\n');
    expect(ticketReminderText(wait(), 'node tw.ts act dismiss sess-1 1')).toContain('Alex demande une relance maintenant');
  });
});

describe('passe', () => {
  const calls: string[][] = [];
  const reader = (text: string, code = 0): ExportExec => (argv) => { calls.push(argv); return { code, out: text }; };
  const sent: string[] = [];
  const deliver = (ok: boolean) => async (w: Wait, text: string) => { sent.push(text); return ok ? { w: { ...w, lastError: null }, ok } : { w: { ...w, lastError: 'session busy' }, ok }; };
  const res = () => ({ checked: 0, replied: 0, injected: 0, reminded: 0, alerted: 0, errors: [] as string[] });
  const opts = (now: number, exec: ExportExec) => ({ dryRun: false, now, cal: defaultConfig.calendar, selfCmd: 'node tw.ts', exec });
  const one = () => loadWaits(dir)[0]!;
  const QN = note('q', T0 - MIN, 'Alex', 'question', { own: true }), R1 = note('r1', T0 + 4 * MIN, 'Camille Martin', 'Non, pas le standard.');

  test('réponse lue, gardée comme preuve et remise ; l\'attente se ferme', async () => {
    fresh(); calls.length = 0; sent.length = 0;
    saveWait(dir, wait());
    const r = res();
    await runTickets(dir, TW, loadWaits(dir), loadWaits(dir), deliver(true), r, opts(T0 + 10 * MIN, reader(out([QN, R1], 'Passation'))));
    expect(calls).toEqual([['lire-notes', '111111']]);
    expect(r).toMatchObject({ checked: 1, replied: 1, injected: 1, errors: [] });
    expect(one()).toMatchObject({ status: 'injected', chatLabel: 'ticket HD-111111 « Passation »', replies: [{ id: 'r1' }], ticket: { readAt: T0 + 10 * MIN } });
    expect(sent[0]).toContain('« Non, pas le standard. »');
    expect(loadEvidence(validationsDir(dir), 'sess-1')).toMatchObject([{ channel: 'ticket', chatId: 'ticket:111111', messageId: 'r1', from: 'Camille Martin' }]);
  });
  test('un ticket n\'est relu qu\'à l\'intervalle ; une réponse pas encore remise est retentée à chaque passe', async () => {
    fresh(); calls.length = 0; sent.length = 0;
    saveWait(dir, wait());
    const run = async (now: number, notes: TicketNote[], ok: boolean) => { const r = res(); await runTickets(dir, TW, loadWaits(dir), loadWaits(dir), deliver(ok), r, opts(now, reader(out(notes)))); return r; };
    await run(T0 + 2 * MIN, [QN], true);
    await run(T0 + 4 * MIN, [QN, R1], true);                                  // moins de 10 min : pas de lecture
    expect(calls).toHaveLength(1);
    expect((await run(T0 + 12 * MIN, [QN, R1], false)).replied).toBe(1);      // session occupée : gardée « replied »
    expect(one()).toMatchObject({ status: 'replied', lastError: 'session busy' });
    expect((await run(T0 + 14 * MIN, [QN, R1], true)).injected).toBe(1);      // retentée sans attendre l'intervalle
    expect(calls).toHaveLength(3);
    expect(one().status).toBe('injected');
  });
  test('qui a vu la note de la question : gardé sur l\'attente et dans le résumé, sans la fermer ; une lecture muette ne l\'efface pas', async () => {
    fresh(); calls.length = 0; sent.length = 0;
    saveWait(dir, wait());
    const run = async (now: number, notes: TicketNote[]) => { const r = res(); await runTickets(dir, TW, loadWaits(dir), loadWaits(dir), deliver(true), r, opts(now, reader(out(notes)))); return r; };
    await run(T0 + 2 * MIN, [QN]);
    expect(one().ticket!.seen).toBeUndefined();                               // la commande ne le dit pas : inconnu
    expect(summarize(loadWaits(dir), true, T0 + 3 * MIN).sessions['sess-1']![0]).not.toHaveProperty('seen');
    await run(T0 + 12 * MIN, [{ ...QN, seenBy: [] }, note('autre', T0 - 20 * MIN, 'Camille Martin', 'avant', { seenBy: [{ name: 'Alex', at: T0 }] })]);
    expect(one().ticket!.seen).toEqual([]);                                   // vue par personne — la vue d'une AUTRE note ne compte pas
    const seenBy = [{ name: 'Camille Martin', at: T0 + 15 * MIN }];
    const r = await run(T0 + 22 * MIN, [{ ...QN, seenBy }]);
    expect(r).toMatchObject({ replied: 0, injected: 0 }); expect(sent).toHaveLength(0);
    expect(one()).toMatchObject({ status: 'open', ticket: { seen: seenBy } });
    expect(summarize(loadWaits(dir), true, T0 + 23 * MIN).sessions['sess-1']![0]).toMatchObject({ channel: 'ticket', status: 'open', seen: seenBy });
    await run(T0 + 32 * MIN, [QN]);
    expect(one().ticket!.seen).toEqual(seenBy);
  });
  test('échéance sans réponse : l\'alerte dit ce qu\'on sait de la lecture, la session l\'apprend une seule fois, la question en garde la trace', async () => {
    fresh(); calls.length = 0; sent.length = 0;
    saveWait(dir, wait());
    appendValEvent(validationsDir(dir), { v: 1, evt: 'e1', kind: 'expect', at: T0, sessionId: 'sess-1', q: 'Q1', to: 'Camille Martin', chat: ticketChat('111111'), question: 'Faut-il inclure le standard ?', recordedBy: 'session' });
    const seenBy = [{ name: 'Camille Martin', at: T0 + 5 * MIN }];
    const run = async (now: number, ok: boolean) => { const r = res(); await runTickets(dir, TW, loadWaits(dir), loadWaits(dir), deliver(ok), r, opts(now, reader(out([{ ...QN, seenBy }])))); return r; };
    await run(T0 + 12 * MIN, true);
    expect(sent).toHaveLength(0);                                             // vue : rien n'est dit à la session avant l'échéance
    expect(validationSummaries(validationsDir(dir), loadWaits(dir), T0 + 13 * MIN)['sess-1']!.items[0]).toMatchObject({ q: 'Q1', state: 'attendue', seenBy });
    expect((await run(P(20, 10, 5), false)).alerted).toBe(1);                 // session occupée : l'alerte part, le mot à la session attend
    expect(one()).toMatchObject({ status: 'open', alertedAt: P(20, 10, 5), seenNote: 'vue par Camille Martin (19/11 15:05)', seenTell: true });
    expect(summarize(loadWaits(dir), true, P(20, 10, 6)).sessions['sess-1']![0]).toMatchObject({ seenNote: 'vue par Camille Martin (19/11 15:05)' });
    await run(P(20, 10, 20), true);
    expect(sent.filter((t) => t.startsWith('🔔 Relance — point de lecture'))).toHaveLength(2);   // la tentative refusée, puis la bonne
    expect(one()).toMatchObject({ status: 'open', seenToldAt: P(20, 10, 20) }); expect(one().seenTell).toBeUndefined();
    await run(P(20, 10, 40), true);
    expect(sent).toHaveLength(2);                                             // dite une fois
    expect(loadSeen(validationsDir(dir), 'sess-1')).toHaveLength(1);
  });
  test('échéance sans réponse, lecture inconnue : l\'alerte d\'avant, rien de plus pour la session', async () => {
    fresh(); sent.length = 0;
    saveWait(dir, wait());
    const r = res();
    await runTickets(dir, TW, loadWaits(dir), loadWaits(dir), deliver(true), r, opts(P(20, 10, 5), reader(out([QN]))));
    expect(r.alerted).toBe(1); expect(sent).toHaveLength(0);
    expect(one()).not.toHaveProperty('seenNote'); expect(one().seenTell).toBeUndefined();
  });
  test('commande en échec ou sortie illisible : l\'attente le dit et reste ouverte', async () => {
    fresh(); calls.length = 0;
    saveWait(dir, wait());
    const r = res();
    await runTickets(dir, TW, loadWaits(dir), loadWaits(dir), deliver(true), r, opts(T0 + 2 * MIN, reader('jeton refusé\n', 1)));
    expect(r.errors).toEqual(['ticket HD-111111 : jeton refusé']);
    expect(one()).toMatchObject({ status: 'open', lastError: 'jeton refusé' });
    await runTickets(dir, TW, loadWaits(dir), loadWaits(dir), deliver(true), r, opts(T0 + 20 * MIN, reader('<html>')));
    expect(one()).toMatchObject({ status: 'open', lastError: 'sortie illisible (JSON attendu)' });
  });
  test('sans réponse : alerte le jour ouvré suivant, « Relancer maintenant » réveille la session', async () => {
    fresh(); sent.length = 0;
    saveWait(dir, wait());
    let r = res();
    await runTickets(dir, TW, loadWaits(dir), loadWaits(dir), deliver(true), r, opts(P(20, 10, 5), reader(out([QN]))));
    expect(r.alerted).toBe(1); expect(one().alertedAt).toBe(P(20, 10, 5)); expect(sent).toHaveLength(0);
    saveWait(dir, { ...one(), forceRemindAt: P(20, 11) });
    r = res();
    await runTickets(dir, TW, loadWaits(dir), loadWaits(dir), deliver(true), r, opts(P(20, 11), reader(out([QN]))));
    expect(r.reminded).toBe(1); expect(sent[0]).toContain('🔔 Relance sur le ticket HD-111111');
    expect(one()).toMatchObject({ remindAsks: 1, remindAskedAt: P(20, 11) });
  });
  test('la passe lit les tickets sans jeton Microsoft ; en essai à blanc rien n\'est remis', async () => {
    fresh(); calls.length = 0;
    saveWait(dir, wait());
    const cfg = { ...defaultConfig, serverUrl: 'http://127.0.0.1:1', ticketWatch: TW };
    const r = await runPass(dir, cfg, { dryRun: true, now: T0 + 10 * MIN, ticketExec: reader(out([QN, R1])) });
    expect(r).toMatchObject({ live: 1, checked: 1, replied: 1, injected: 0 });
    expect(one().status).toBe('replied');
    expect(JSON.parse(readFileSync(join(dir, '_summary.json'), 'utf8')).sessions['sess-1']).toMatchObject([{ channel: 'ticket', status: 'replied', replyFrom: 'Camille Martin' }]);
    // réglage retiré : l'attente reste, rien n'est lu
    await runPass(dir, { ...cfg, ticketWatch: null }, { dryRun: true, now: T0 + 30 * MIN, ticketExec: reader('x') });
    expect(calls).toHaveLength(1);
  });
});

describe('déclaration d\'une question posée sur un ticket', () => {
  const expectArgs = ['expect', '--q', 'Q1', '--question', 'Faut-il inclure le standard ?', '--to', 'Camille Martin'];
  const env = { CLAUDE_CODE_SESSION_ID: 'sess-1' };
  test('--ticket ouvre l\'attente et y rattache la question ; la note qui tranche s\'enregistre sur le canal ticket', () => {
    fresh();
    const [code, text] = validationCommand(dir, [...expectArgs, '--ticket', 'HD-111111'], env, T0, 'e1', TW);
    expect(code).toBe(0); expect(text).toContain('rattachée au fil ticket HD-111111');
    expect(loadWaits(dir)).toMatchObject([{ channel: 'ticket', chatId: ticketChat('111111'), status: 'open', excerpt: 'Faut-il inclure le standard ?' }]);
    expect(JSON.parse(readFileSync(join(dir, '_summary.json'), 'utf8')).validations['sess-1']).toMatchObject({ expected: 1, items: [{ q: 'Q1', state: 'attendue', chatId: 'ticket:111111' }] });
    // une seconde question sur le même ticket n'ouvre pas une seconde attente
    validationCommand(dir, ['expect', '--q', 'Q2', '--question', 'Et l\'essentielle ?', '--to', 'Camille Martin', '--ticket', '111111'], env, T0 + MIN, 'e2', TW);
    expect(loadWaits(dir)).toHaveLength(1);
    expect(openTicketWait(dir, 'sess-1', T, 'x', null, T0 + 2 * MIN).created).toBe(false);
  });
  test('référence inconnue : refusée ; tickets non surveillés : la question est gardée et la commande le dit', () => {
    fresh();
    expect(validationCommand(dir, [...expectArgs, '--ticket', 'ZZ-1'], env, T0, 'e1', TW)).toEqual([1, expect.stringContaining('référence de ticket')]);
    const [code, text] = validationCommand(dir, [...expectArgs, '--ticket', 'HD-111111'], env, T0, 'e1');
    expect(code).toBe(0); expect(text).toContain('tickets non surveillés');
    expect(loadWaits(dir)).toHaveLength(0);
  });
});

describe('question posée dans un fil qui nomme son ticket (--hd) : le ticket est lu « à côté »', () => {
  const env = { CLAUDE_CODE_SESSION_ID: 'sess-1' };
  const CHAT = '19:fil@thread.v2';
  const teamsWait = (sentAt: number): Wait => ({ v: 1, sessionId: 'sess-1', chatId: CHAT, messageId: 'm1', sentAt, excerpt: 'Faut-il inclure le standard ?', cwd: null, status: 'open', chatLabel: 'Camille Martin' });
  const expectHd = (now: number, extra: string[] = []) => validationCommand(dir, ['expect', '--q', 'Q1', '--question', 'Faut-il inclure le standard ?', '--to', 'Camille Martin', '--hd', 'HD-111111', ...extra], env, now, 'e1', TW);
  const items = () => JSON.parse(readFileSync(join(dir, '_summary.json'), 'utf8')).validations['sess-1'].items;
  const sent: string[] = [], calls: string[][] = [];
  const reader = (notes: TicketNote[]): ExportExec => (argv) => { calls.push(argv); return { code: 0, out: out(notes) }; };
  const deliver = async (w: Wait, text: string) => { sent.push(text); return { w: { ...w, lastError: null }, ok: true }; };
  const live = () => loadWaits(dir).filter((w) => w.status === 'open' || w.status === 'replied');
  // comme `runPass` : seules les attentes vivantes sont à lire, toutes servent à savoir ce qui a déjà été remis
  const pass = (now: number, notes: TicketNote[]) => runTickets(dir, TW, live(), loadWaits(dir), deliver, { checked: 0, replied: 0, injected: 0, reminded: 0, alerted: 0, errors: [] }, { dryRun: false, now, cal: defaultConfig.calendar, selfCmd: 'node tw.ts', exec: reader(notes) });

  test('la déclaration ouvre une attente sur le ticket, et la question reste rattachée à son fil Teams', () => {
    fresh();
    saveWait(dir, teamsWait(T0 - 10 * MIN));
    const [code, text] = expectHd(T0);
    expect(code).toBe(0);
    expect(text).toContain('rattachée au fil Camille Martin');
    expect(text).toContain('le ticket HD-111111 est lu aussi');
    // l'attente du ticket est plus proche de la déclaration que le message Teams : elle ne doit pas capter la question
    expect(items()).toMatchObject([{ q: 'Q1', state: 'attendue', chatId: CHAT, hd: 'HD-111111' }]);
    expect(loadWaits(dir).find((w) => w.channel === 'ticket')).toMatchObject({ chatId: ticketChat('111111'), status: 'open', ticket: { alongside: true } });
  });
  test('ni relance ni alerte sur le ticket : le fil a les siennes', () => {
    fresh();
    saveWait(dir, teamsWait(T0 - MIN));
    expectHd(T0);
    const w = loadWaits(dir).find((x) => x.channel === 'ticket')!;
    expect(nextStep(w)).toBeNull();
    expect(summarize(loadWaits(dir), true, T0).sessions['sess-1']).toContainEqual(expect.objectContaining({ channel: 'ticket', alongside: true, next: null }));
  });
  test('une note sur le ticket est remise avec la question du fil ; le ticket reste lu tant que la question est ouverte', async () => {
    fresh(); sent.length = 0; calls.length = 0;
    saveWait(dir, teamsWait(T0 - MIN));
    expectHd(T0);
    const R1 = note('r1', T0 + 4 * MIN, 'Camille Martin', 'Non, pas le standard.');
    await pass(T0 + 10 * MIN, [R1]);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('« Non, pas le standard. »');
    expect(sent[0]).toContain('Q1');
    expect(loadWaits(dir).filter((w) => w.channel === 'ticket').map((w) => w.status).sort()).toEqual(['injected', 'open']);
    expect(live().find((w) => w.channel === 'ticket')!.ticket!.alongside).toBe(true);
    // une seconde note arrive : seule elle est remise
    const R2 = note('r2', T0 + 30 * MIN, 'Camille Martin', 'Sauf pour les agences.');
    await pass(T0 + 40 * MIN, [R1, R2]);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toContain('Sauf pour les agences.');
    expect(sent[1]).not.toContain('Non, pas le standard.');
  });
  test('la décision enregistrée ferme l\'attente du ticket à la passe suivante, sans le relire', async () => {
    fresh(); sent.length = 0; calls.length = 0;
    saveWait(dir, teamsWait(T0 - MIN));
    expectHd(T0);
    expect(validationCommand(dir, ['record', '--q', 'Q1', '--question', 'Faut-il inclure le standard ?', '--decision', 'refuse', '--channel', 'relayed', '--validator', 'Camille Martin', '--quote', 'non au téléphone', '--hd', 'HD-111111'], env, T0 + 5 * MIN, 'e2', TW)[0]).toBe(0);
    await pass(T0 + 10 * MIN, []);
    expect(calls).toHaveLength(0);
    expect(loadWaits(dir).find((w) => w.channel === 'ticket')).toMatchObject({ status: 'dismissed' });
  });
  test('fin de relances sans réponse dans le fil : le ticket reste lu, et une note tardive arrive avec la question', async () => {
    fresh(); sent.length = 0; calls.length = 0;
    saveWait(dir, teamsWait(T0 - MIN));
    expectHd(T0);
    // le fil arrive en fin de course : la question passe « sans réponse »
    const tw0 = loadWaits(dir).find((w) => w.chatId === CHAT)!;
    saveWait(dir, { ...tw0, alertedAt: P(26, 10), stalledAt: P(27, 18) });
    const late = P(30, 11);
    validationCommand(dir, ['expect', '--q', 'Q9', '--question', 'autre', '--to', 'X', '--hd', 'aucun'], env, late - MIN, 'e9', TW);   // réécrit le résumé
    expect(items().find((i: { q: string }) => i.q === 'Q1')).toMatchObject({ state: 'sans-reponse', chatId: CHAT });
    const R1 = note('r1', late - 20 * MIN, 'Camille Martin', 'Désolée du retard : non, pas le standard.');
    await pass(late, [R1]);
    expect(calls).toHaveLength(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('Désolée du retard');
    expect(sent[0]).toContain('Q1');
    expect(sent[0]).toContain('validation record');
    expect(live().filter((w) => w.channel === 'ticket')).toMatchObject([{ status: 'open', ticket: { alongside: true } }]);
  });
  test('la question posée dans le fil, restée sans réponse, est rappelée avec une réponse tardive de ce fil', () => {
    const it = (state: string, extra: object = {}) => ({ key: 'Q', q: 'Q', question: 'q', chatId: CHAT, state, withdrawn: false, ...extra }) as never;
    const sum = { items: [it('sans-reponse'), it('attendue', { q: 'Q2' }), it('tranchee', { q: 'Q3' }), it('sans-reponse', { q: 'Q4', withdrawn: true }), it('attendue', { q: 'Q5', chatId: 'autre' })] } as never;
    expect(awaitedQuestions(sum, { chatId: CHAT }).map((i) => i.q)).toEqual(['Q', 'Q2']);
  });
  test('une question retirée ferme aussi l\'attente du ticket', async () => {
    fresh(); calls.length = 0;
    saveWait(dir, teamsWait(T0 - MIN));
    expectHd(T0);
    expect(validationCommand(dir, ['withdraw', '--q', 'Q1', '--note', 'posée par erreur'], env, T0 + 5 * MIN, 'e2', TW)[0]).toBe(0);
    await pass(T0 + 10 * MIN, []);
    expect(loadWaits(dir).find((w) => w.channel === 'ticket')).toMatchObject({ status: 'dismissed' });
  });
  test('une question posée ensuite SUR le ticket rend l\'attente ordinaire, sans en ouvrir une seconde', () => {
    fresh();
    saveWait(dir, teamsWait(T0 - MIN));
    expectHd(T0);
    validationCommand(dir, ['expect', '--q', 'Q2', '--question', 'Et l\'essentielle ?', '--to', 'Camille Martin', '--ticket', 'HD-111111'], env, T0 + MIN, 'e2', TW);
    const tickets = loadWaits(dir).filter((w) => w.channel === 'ticket');
    expect(tickets).toHaveLength(1);
    expect(tickets[0]!.ticket!.alongside).toBeUndefined();
    expect(nextStep(tickets[0]!)).toMatchObject({ kind: 'alert' });
    expect(openTicketWait(dir, 'sess-1', T, 'x', null, T0 + 2 * MIN, true).wait.ticket!.alongside).toBeUndefined();
  });
  test('rien d\'ouvert : --hd aucun, référence hors motif, tickets non surveillés, question déjà posée sur le ticket', () => {
    fresh();
    saveWait(dir, teamsWait(T0 - MIN));
    validationCommand(dir, ['expect', '--q', 'Q1', '--question', 'q', '--to', 'Camille Martin', '--hd', 'aucun'], env, T0, 'e1', TW);
    validationCommand(dir, ['expect', '--q', 'Q2', '--question', 'q', '--to', 'Camille Martin', '--hd', 'ZZ-1'], env, T0, 'e2', TW);
    const [, text] = validationCommand(dir, ['expect', '--q', 'Q3', '--question', 'q', '--to', 'Camille Martin', '--hd', 'HD-111111'], env, T0, 'e3');
    expect(text).not.toContain('lu aussi');
    expect(loadWaits(dir).filter((w) => w.channel === 'ticket')).toHaveLength(0);
    // question posée en note (attente ordinaire déjà là) puis déclarée avec --hd : l'attente reste ordinaire
    saveWait(dir, wait({ sentAt: T0 + MIN }));
    validationCommand(dir, ['expect', '--q', 'Q4', '--question', 'q', '--to', 'Camille Martin', '--hd', 'HD-111111'], env, T0 + 2 * MIN, 'e4', TW);
    expect(loadWaits(dir).filter((w) => w.channel === 'ticket')).toMatchObject([{ status: 'open', ticket: { id: '111111' } }]);
    expect(loadWaits(dir).find((w) => w.channel === 'ticket')!.ticket!.alongside).toBeUndefined();
  });
});

describe('revue du 21/12 : aucune note de ticket perdue', () => {
  const env = { CLAUDE_CODE_SESSION_ID: 'sess-1' };
  const CHAT = '19:fil@thread.v2';
  const teamsWait = (sentAt: number): Wait => ({ v: 1, sessionId: 'sess-1', chatId: CHAT, messageId: 'm1', sentAt, excerpt: 'Faut-il inclure le standard ?', cwd: null, status: 'open', chatLabel: 'Camille Martin' });
  const items = () => JSON.parse(readFileSync(join(dir, '_summary.json'), 'utf8')).validations['sess-1'].items as { q: string; state: string; chatId: string }[];
  const sent: string[] = [], to: string[] = [], calls: string[][] = [];
  const reader = (notes: TicketNote[], code = 0): ExportExec => (argv) => { calls.push(argv); return { code, out: code ? 'Error: 404 ticket introuvable' : out(notes) }; };
  const deliver = async (w: Wait, text: string) => { sent.push(text); to.push(w.sessionId); return { w: { ...w, lastError: null }, ok: true }; };
  const live = () => loadWaits(dir).filter((w) => w.status === 'open' || w.status === 'replied');
  const res = () => ({ checked: 0, replied: 0, injected: 0, reminded: 0, alerted: 0, errors: [] as string[] });
  const pass = (now: number, notes: TicketNote[], code = 0, d: (w: Wait, text: string) => Promise<{ w: Wait; ok: boolean }> = deliver) => runTickets(dir, TW, live(), loadWaits(dir), d, res(), { dryRun: false, now, cal: defaultConfig.calendar, selfCmd: 'node tw.ts', exec: reader(notes, code) });
  const reset = () => { fresh(); sent.length = 0; to.length = 0; calls.length = 0; };
  const QN = note('q', T0 - MIN, 'Alex', 'question', { own: true });
  const expectArgs = (q: string, extra: string[]) => ['expect', '--q', q, '--question', `question ${q}`, '--to', 'Camille Martin', ...extra];

  test('question posée sur le ticket : « je regarde » est remis, puis la vraie réponse aussi', async () => {
    reset();
    validationCommand(dir, expectArgs('Q1', ['--ticket', 'HD-111111']), env, T0, 'e1', TW);
    const R1 = note('r1', T0 + 4 * MIN, 'Camille Martin', 'Je regarde et je reviens vers toi.');
    await pass(T0 + 10 * MIN, [QN, R1]);
    const R2 = note('r2', T0 + 180 * MIN, 'Camille Martin', 'Non, pas le standard.');
    await pass(T0 + 190 * MIN, [QN, R1, R2]);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toContain('Non, pas le standard.');
    expect(sent[1]).not.toContain('Je regarde');
    expect(sent[1]).toContain('Q1');
    // la question reste « réponse reçue », pas de nouveau « attendue »
    expect(items().find((i) => i.q === 'Q1')).toMatchObject({ chatId: ticketChat('111111') });
  });
  test('une question posée ensuite sur le ticket ne fait pas perdre celle du fil, qui reste rattachée au fil', async () => {
    reset();
    saveWait(dir, teamsWait(T0 - 2 * MIN));
    validationCommand(dir, expectArgs('Q1', ['--hd', 'HD-111111']), env, T0, 'e1', TW);
    validationCommand(dir, expectArgs('Q2', ['--ticket', 'HD-111111']), env, T0 + 5 * MIN, 'e2', TW);
    expect(items().find((i) => i.q === 'Q1')).toMatchObject({ chatId: CHAT });
    const R1 = note('r1', T0 + 8 * MIN, 'Camille Martin', 'Pour Q2 : oui.');
    await pass(T0 + 20 * MIN, [R1]);
    const R2 = note('r2', T0 + 60 * MIN, 'Camille Martin', 'Pour Q1 : non.');
    await pass(T0 + 70 * MIN, [R1, R2]);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toContain('Pour Q1 : non.');
    expect(sent[1]).toContain('Q1');
  });
  test('une note « sans réponse attendue » ne retire pas l\'attente du ticket', () => {
    reset();
    saveWait(dir, wait());
    record(dir, hook({ ticket: 'HD-111111', html: '<p><span data-mention="cm">@Camille Martin</span> pour info, sans réponse attendue.</p>', dryRun: false }), T0 + 5 * MIN, { ticketWatch: TW });
    expect(live()).toMatchObject([{ messageId: wait().messageId, status: 'open' }]);
  });
  test('une note écrite entre le message du fil et la déclaration est remise', async () => {
    reset();
    saveWait(dir, teamsWait(T0 - 20 * MIN));
    validationCommand(dir, expectArgs('Q1', ['--hd', 'HD-111111']), env, T0, 'e1', TW);
    await pass(T0 + 10 * MIN, [note('r1', T0 - 5 * MIN, 'Camille Martin', 'Non, pas le standard.')]);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('Non, pas le standard.');
  });
  test('ni le compte rendu de la session ni un « merci » d\'avant la question ne comptent', async () => {
    reset();
    saveWait(dir, teamsWait(T0 - 2 * MIN));
    validationCommand(dir, expectArgs('Q1', ['--hd', 'HD-111111']), env, T0, 'e1', TW);
    await pass(T0 + 10 * MIN, [note('cr', T0 - 10 * MIN, 'Alex', 'Compte rendu', { own: true }), note('m', T0 - 8 * MIN, 'Paul Durand', 'Merci !')]);
    expect(sent).toHaveLength(0);
  });
  test('horloge de l\'outil en retard : une note écrite juste après la question est remise', async () => {
    reset();
    openTicketWait(dir, 'sess-1', T, 'question', null, T0);
    await pass(T0 + 10 * MIN, [note('r1', T0 - 30_000, 'Camille Martin', 'Oui.')]);
    expect(sent).toHaveLength(1);
  });
  test('question à deux personnes : la première décision ne coupe pas la lecture du ticket', async () => {
    reset();
    saveWait(dir, teamsWait(T0 - MIN));
    validationCommand(dir, ['expect', '--q', 'Q1', '--question', 'Faut-il inclure le standard ?', '--to', 'Camille Martin, Paul Durand', '--hd', 'HD-111111'], env, T0, 'e1', TW);
    validationCommand(dir, ['record', '--q', 'Q1', '--question', 'Faut-il inclure le standard ?', '--decision', 'valide', '--channel', 'relayed', '--validator', 'Camille Martin', '--quote', 'oui', '--hd', 'HD-111111'], env, T0 + 5 * MIN, 'e2', TW);
    await pass(T0 + 10 * MIN, []);
    expect(live().filter((w) => w.channel === 'ticket')).toHaveLength(1);
    await pass(T0 + 30 * MIN, [note('p1', T0 + 20 * MIN, 'Paul Durand', 'Pas d\'accord.')]);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('Q1');
    // Paul répond aussi : plus rien n'est attendu, l'attente se ferme
    validationCommand(dir, ['record', '--q', 'Q1', '--question', 'Faut-il inclure le standard ?', '--decision', 'refuse', '--channel', 'relayed', '--validator', 'Paul Durand', '--quote', 'non', '--hd', 'HD-111111'], env, T0 + 40 * MIN, 'e3', TW);
    await pass(T0 + 50 * MIN, []);
    expect(live().filter((w) => w.channel === 'ticket')).toHaveLength(0);
  });
  test('destinataires qui n\'ont pas encore répondu', () => {
    const it = (to: string, validator: string, state = 'tranchee', answers?: { validator: string }[]) => ({ withdrawn: false, state, to, validator, ...(answers ? { answers } : {}) }) as never;
    expect(waitingFrom(it('Camille Martin, Paul Durand', 'Camille Martin'))).toEqual(['Paul Durand']);
    expect(waitingFrom(it('Camille Martin et Paul Durand', 'Paul'))).toEqual(['Camille Martin']);
    expect(waitingFrom(it('Camille Martin, Paul Durand', 'Paul', 'divergente', [{ validator: 'Camille Martin' }, { validator: 'Paul Durand' }]))).toEqual([]);
    expect(waitingFrom(it('L\'équipe support', 'Camille Martin'))).toEqual([]);
    expect(waitingFrom(it('Camille Martin, Paul Durand', 'Camille Martin', 'attendue'))).toEqual([]);
  });
  test('deux sessions sur le même ticket : chacune ne reçoit que ce qui suit SA question, et le sait', async () => {
    reset();
    saveWait(dir, { ...wait(), ticket: { ...T, askedAt: T0 } });                                   // A : note vue partir par le hook
    validationCommand(dir, expectArgs('Q1', ['--ticket', 'HD-111111']), env, T0 + MIN, 'a1', TW);
    const QA = note('qa', T0, 'Alex', 'Question de A', { own: true });
    const R1 = note('r1', T0 + 5 * MIN, 'Camille Martin', 'Réponse à A.');
    validationCommand(dir, expectArgs('Q1', ['--ticket', 'HD-111111']), { CLAUDE_CODE_SESSION_ID: 'sess-2' }, T0 + 20 * MIN, 'b1', TW);
    await pass(T0 + 25 * MIN, [QA, R1]);
    expect(to).toEqual(['sess-1']);
    expect(sent[0]).toContain('Une autre session attend aussi');
    const R2 = note('r2', T0 + 30 * MIN, 'Camille Martin', 'Une note pour tout le monde.');
    await pass(T0 + 40 * MIN, [QA, R1, R2]);
    expect(to.slice(1).sort()).toEqual(['sess-1', 'sess-2']);
    expect(sent.slice(1).every((t) => t.includes('Une autre session attend aussi'))).toBe(true);
  });
  test('la même référence écrite de deux façons désigne le même ticket', () => {
    const sum = { items: [{ q: 'Q1', chatId: CHAT, state: 'attendue', withdrawn: false, hd: 'HD-111111' }] } as never;
    expect(openOnTicket(sum, { chatId: ticketChat('111111'), ticket: { id: '111111', ref: '111111' } })).toHaveLength(1);
    expect(openOnTicket(sum, { chatId: ticketChat('222222'), ticket: { id: '222222', ref: '222222' } })).toHaveLength(0);
  });
  test('une nouvelle question sur un ticket en fin de course réarme son échéance', () => {
    reset();
    saveWait(dir, wait({ alertedAt: P(20, 10), stalledAt: P(27, 18) }));
    const [, text] = validationCommand(dir, expectArgs('Q2', ['--ticket', 'HD-111111']), env, P(30, 11), 'e2', TW);
    expect(text).toContain('rattachée au fil ticket HD-111111');
    const w = live()[0]!;
    expect(w.stalledAt).toBeUndefined();
    expect(nextStep(w)).toMatchObject({ kind: 'alert' });
  });
  test('une passe en cours n\'écrase pas une question posée sur le ticket pendant qu\'elle tournait', async () => {
    reset();
    saveWait(dir, teamsWait(T0 - MIN));
    validationCommand(dir, expectArgs('Q1', ['--hd', 'HD-111111']), env, T0, 'e1', TW);
    const stale = live().filter((w) => w.channel === 'ticket');
    validationCommand(dir, expectArgs('Q2', ['--ticket', 'HD-111111']), env, T0 + 2 * MIN, 'e2', TW);
    await runTickets(dir, TW, stale, loadWaits(dir), deliver, res(), { dryRun: false, now: T0 + 3 * MIN, cal: defaultConfig.calendar, selfCmd: 'node tw.ts', exec: reader([]) });
    expect(live().find((w) => w.channel === 'ticket')!.ticket!.alongside).toBeUndefined();
  });
  test('session qui ne se rouvre plus : une alerte le dit, et le ticket n\'est plus relu à chaque passe', async () => {
    reset();
    saveWait(dir, wait());
    const stuck = async (w: Wait) => ({ w: { ...w, reopens: 2, lastError: 'session fermée (rouverte deux fois sans démarrer)' } as Wait, ok: false });
    const R1 = note('r1', T0 + 4 * MIN, 'Camille Martin', 'Non.');
    await pass(T0 + 10 * MIN, [QN, R1], 0, stuck);
    expect(live()[0]).toMatchObject({ status: 'replied', alertNote: expect.stringContaining('ne se rouvre pas') });
    expect(summarize(loadWaits(dir), true, T0 + 10 * MIN).sessions['sess-1']![0]).toMatchObject({ alertNote: expect.stringContaining('ne se rouvre pas') });
    await pass(T0 + 12 * MIN, [QN, R1], 0, stuck);
    expect(calls).toHaveLength(1);
  });
  test('ticket illisible trois fois de suite : alerte ; lu de nouveau : l\'alerte tombe', async () => {
    reset();
    saveWait(dir, wait());
    for (const m of [10, 20, 30]) await pass(T0 + m * MIN, [], 1);
    expect(live()[0]).toMatchObject({ alertNote: expect.stringContaining('ticket illisible (3 lectures en échec') });
    await pass(T0 + 40 * MIN, []);
    expect(live()[0]!.alertNote).toBeUndefined();
    expect(live()[0]!.alertedAt).toBeUndefined();
  });
  test('trente jours après la première question, l\'attente du ticket se ferme sans le relire', async () => {
    reset();
    saveWait(dir, wait());
    await pass(T0 + TICKET_MAX_MS + MIN, []);
    expect(calls).toHaveLength(0);
    expect(loadWaits(dir)[0]).toMatchObject({ status: 'expired' });
  });
});
