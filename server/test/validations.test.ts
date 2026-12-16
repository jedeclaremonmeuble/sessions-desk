// Validations métier : la session qualifie une réponse, le veilleur garde la preuve et refuse ce qu'aucun
// message connu ne porte. Dossiers temporaires, aucun appel réseau.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import {
  appendValEvent, buildValEvent, clarifyNext, exportTarget, foldValidations, questionStates, runStateExports, nameTicket, parseHd, runExports, ticketOverrides, validationNoteHtml, validationSummaries, injectionText, inboundPrompt, linkedWait, loadValEvents, mailInjectionText, normDecision, elsewhereHint, openOnTicket, openQuestions, ticketInjectionText, parseFlags, reminderQuestions, samePerson, sameQuestion, saveEvidence, saveWait,
  setOwner, validationCommand, validationHint, validationsDir, waitFromHook, TOOL, type Evidence, type Reply, type ValDecision, type ValEvent, type Wait,
} from '../src/teams-watcher.ts';

setOwner('Alex');
const SID = 'sess-1', NOW = 1795080000000;
const reply = (id: string, from: string, text: string, at = NOW - 60_000): Reply => ({ id, at, from, text, files: [] });
const ev = (r: Reply, channel: Evidence['channel'] = 'teams'): Evidence => ({ v: 1, channel, chatId: '19:abc', messageId: r.id, from: r.from, at: r.at, text: r.text });
const R1 = reply('1795079940000', 'Camille Martin', 'Oui pour la date de prochaine action, on le sort des salves jusqu’à cette date.');
const base = { q: 'Q1', question: 'Sortir le client des salves jusqu’à la date de prochaine action ?', decision: 'valide', channel: 'teams', message: R1.id, quote: 'on le sort des salves', hd: 'aucun' };

describe('qualification (pur)', () => {
  test('une réponse connue devient un événement : auteur et preuve viennent du message', () => {
    const r = buildValEvent('record', base, SID, [ev(R1)], NOW, 'e1');
    expect(r).toMatchObject({ event: { kind: 'answer', q: 'Q1', decision: 'valide', validator: 'Camille Martin', channel: 'teams', evidence: { chatId: '19:abc', messageId: R1.id }, recordedBy: 'session' } });
  });
  test('message inconnu : refusé (pas de validation sans preuve)', () => {
    expect(buildValEvent('record', base, SID, [], NOW, 'e1')).toMatchObject({ error: expect.stringContaining('inconnu') });
  });
  test('validation prêtée à un autre que l’auteur : refusée', () => {
    expect(buildValEvent('record', { ...base, validator: 'Dominique Petit' }, SID, [ev(R1)], NOW, 'e1')).toMatchObject({ error: expect.stringContaining('est de Camille Martin') });
    // même personne, casse et accents différents : accepté
    expect(buildValEvent('record', { ...base, validator: 'camille MARTIN' }, SID, [ev(R1)], NOW, 'e1')).toHaveProperty('event');
  });
  test('citation reformulée : refusée ; apostrophes et espaces tolérés', () => {
    expect(buildValEvent('record', { ...base, quote: 'elle est d’accord pour sortir le client' }, SID, [ev(R1)], NOW, 'e1')).toMatchObject({ error: expect.stringContaining('EXACT') });
    expect(buildValEvent('record', { ...base, quote: "jusqu'à   cette date" }, SID, [ev(R1)], NOW, 'e1')).toHaveProperty('event');
  });
  test('champs obligatoires nommés', () => {
    const err = (f: Record<string, string>) => (buildValEvent('record', { ...base, ...f }, SID, [ev(R1)], NOW, 'e') as { error?: string }).error;
    expect(err({ q: 'Q 1' })).toContain('--q');
    expect(err({ question: '' })).toContain('--question');
    expect(err({ decision: 'peut-être' })).toContain('--decision');
    expect(err({ decision: 'valide-reserve' })).toContain('--reserve');
    expect(err({ quote: '' })).toContain('--quote');
    expect(err({ quote: 'x'.repeat(501) })).toContain('500');
    expect(err({ channel: 'sms' })).toContain('--channel');
    expect(err({ message: '' })).toContain('--message');
    expect(err({ hd: '' })).toContain('--hd requis');
  });
  test('rapportée par l’utilisateur : sans message, mais le validateur est nommé', () => {
    const f = { q: 'Q2', question: 'Garder l’offre ?', decision: 'refuse', channel: 'relayed', quote: 'Dominique m’a dit non au téléphone', hd: 'aucun' };
    expect(buildValEvent('record', f, SID, [], NOW, 'e')).toMatchObject({ error: expect.stringContaining('--validator') });
    expect(buildValEvent('record', { ...f, validator: 'Dominique Petit' }, SID, [], NOW, 'e')).toMatchObject({ event: { channel: 'relayed', evidence: null, validator: 'Dominique Petit', decision: 'refuse' } });
  });
  test('décisions : variantes acceptées', () => {
    expect(['validé', 'OK', 'sous réserve', 'validé_sous_réserve', 'refusé', 'non', 'à préciser', 'x'].map(normDecision))
      .toEqual(['valide', 'valide', 'valide-reserve', 'valide-reserve', 'refuse', 'refuse', 'a-preciser', null]);
  });
  test('drapeaux : --clé valeur, --clé=valeur, drapeau vide', () => {
    expect(parseFlags(['--q', 'Q1', '--quote=a b', '--x', '--y', 'z'])).toEqual({ q: 'Q1', quote: 'a b', x: '', y: 'z' });
  });
});

describe('historique (pur)', () => {
  const e = (q: string, at: number, decision: ValDecision, extra: Partial<ValEvent> = {}): ValEvent =>
    ({ v: 1, evt: q + at, kind: 'answer', at, sessionId: SID, q, question: 'question ' + q, decision, validator: 'Camille Martin', channel: 'teams', quote: 'x', recordedBy: 'session', ...extra });
  test('le dernier événement d’une question l’emporte, les changements sont comptés', () => {
    const s = foldValidations([e('Q1', 3, 'valide'), e('Q1', 1, 'a-preciser'), e('Q2', 2, 'refuse')]);
    expect(s.items.map((i) => [i.q, i.decision, i.changes])).toEqual([['Q1', 'valide', 1], ['Q2', 'refuse', 0]]);
    expect(s).toMatchObject({ total: 2, settled: 2, refused: 1, pending: 0 });
  });
  test('à préciser reste en attente ; retrait sorti des compteurs', () => {
    const s = foldValidations([e('Q1', 1, 'a-preciser'), e('Q2', 2, 'valide'), { v: 1, evt: 'w', kind: 'withdraw', at: 3, sessionId: SID, q: 'Q2', recordedBy: 'session', note: 'hors sujet' }]);
    expect(s).toMatchObject({ total: 1, settled: 0, pending: 1 });
    expect(s.items.find((i) => i.q === 'Q2')).toMatchObject({ withdrawn: true, changes: 1 });
  });
  test('le ticket nommé (--hd) reste à la question : décision suivante sans --hd, retrait', () => {
    const s = foldValidations([e('Q1', 1, 'valide', { scope: { hd: ' HD-111111 ' } }), e('Q2', 2, 'refuse'),
      { v: 1, evt: 'w', kind: 'withdraw', at: 3, sessionId: SID, q: 'Q1', recordedBy: 'session' }]);
    expect(s.items.map((i) => [i.q, i.hd])).toEqual([['Q1', 'HD-111111'], ['Q2', null]]);
    expect(foldValidations([e('Q1', 1, 'valide', { scope: { hd: 'HD-111111' } }), e('Q1', 2, 'refuse')]).items[0]!.hd).toBe('HD-111111');
  });
});

describe('consignes d’injection', () => {
  const w = waitFromHook({ session_id: SID, cwd: null, tool_name: TOOL, tool_input: { chatId: '19:abc', body: '<p>Q1 : on sort le client des salves ?</p>' }, tool_response: `id: ${NOW - 600_000}` }, NOW)!;
  test('sans commande : texte inchangé (rétrocompatible)', () => {
    expect(injectionText(w, [R1])).not.toContain('validation record');
  });
  test('avec commande : session, canal et ids des messages donnés', () => {
    const t = injectionText(w, [R1], 'node tw.ts');
    expect(t).toContain(`node tw.ts validation record --session ${SID} --channel teams`);
    expect(t).toContain(`${R1.id} (Camille Martin)`);
    expect(t).toContain('pas un go');
    expect(t).not.toContain('\n');
    expect(mailInjectionText({ ...w, channel: 'mail' }, [R1], 'node tw.ts')).toContain('--channel mail');
    expect(inboundPrompt('19:abc', 'Camille', [R1], 'node tw.ts', 'sess-2')).toContain('--session sess-2 --channel inbound');
  });
  test('la consigne tient dans une injection', () => {
    expect(validationHint('node "C:/x/teams-watcher.ts"', SID, 'teams', [R1, R1]).length).toBeLessThan(700);
  });
});

describe('commande (fichiers)', () => {
  let root = '', dir = '';
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'tv-')); dir = join(root, 'teams-waits'); });
  afterEach(() => { rmSync(root, { recursive: true, force: true }); });
  const run = (...argv: string[]) => validationCommand(dir, argv, { CLAUDE_CODE_SESSION_ID: SID, CLAUDE_CODE_ENTRYPOINT: 'cli' }, NOW, 'evt-' + argv.length);
  const args = (f: Record<string, string>) => Object.entries(f).flatMap(([k, v]) => ['--' + k, v]);

  test('preuve gardée une fois, validation ajoutée au journal et au résumé de la page', () => {
    const vdir = validationsDir(dir);
    expect(vdir).toBe(join(root, 'session-validations'));
    saveEvidence(vdir, SID, 'teams', '19:abc', [R1]); saveEvidence(vdir, SID, 'teams', '19:abc', [R1]);
    expect(readFileSync(join(vdir, `${SID}.evidence.jsonl`), 'utf8').trim().split('\n')).toHaveLength(1);
    const [code, out] = run('record', ...args(base));
    expect(code).toBe(0); expect(out).toContain('Q1 : validé par Camille Martin'); expect(out).toContain('aucun ticket : recopiée nulle part');
    expect(loadValEvents(vdir, SID)).toHaveLength(1);
    const sum = JSON.parse(readFileSync(join(dir, '_summary.json'), 'utf8'));
    expect(sum.validations[SID]).toMatchObject({ total: 1, settled: 1, items: [{ q: 'Q1', validator: 'Camille Martin', decision: 'valide' }] });
    // réenregistrée avec son ticket : un événement de plus, la même question
    expect(run('record', ...args({ ...base, hd: 'TCK-111111' }))[1]).toContain('sera recopiée sur TCK-111111');
    expect(loadValEvents(vdir, SID)).toHaveLength(2);
  });
  test('refus : rien n’est écrit', () => {
    const [code, out] = run('record', ...args(base));
    expect(code).toBe(1); expect(out).toContain('inconnu');
    expect(loadValEvents(validationsDir(dir), SID)).toEqual([]);
  });
  test('retrait d’une question inconnue refusé ; connue accepté', () => {
    expect(run('withdraw', '--q', 'Q1', '--note', 'doublon')[0]).toBe(1);
    expect(run('record', ...args({ ...base, channel: 'relayed', validator: 'Camille Martin', message: '' }))[0]).toBe(0);
    expect(run('withdraw', '--q', 'Q1', '--note', 'doublon')).toEqual([0, 'Q1 retirée']);
    expect(JSON.parse(run('list')[1])).toMatchObject({ total: 0, items: [{ q: 'Q1', withdrawn: true }] });
  });
  test('sans id de session ou depuis un automate : refusé', () => {
    expect(validationCommand(dir, ['list'], {}, NOW, 'e')[0]).toBe(1);
    expect(validationCommand(dir, ['record', ...args(base)], { CLAUDE_CODE_SESSION_ID: SID, CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' }, NOW, 'e')).toEqual([1, expect.stringContaining('automates')]);
  });
});

describe('validations attendues', () => {
  const H = 3_600_000;
  const w0 = (over: Partial<Wait> = {}): Wait => ({ ...waitFromHook({ session_id: SID, cwd: null, tool_name: TOOL, tool_input: { chatId: '19:abc', body: '<p>Q1, Q2 ?</p>' }, tool_response: `id: ${NOW}` }, NOW + 1000)!, ...over });
  const expectEv = (q: string, at = NOW - 60_000, extra: Partial<ValEvent> = {}): ValEvent => ({ ...(buildValEvent('expect', { q, question: 'question ' + q, to: 'Camille Martin' }, SID, [], at, 'x' + q) as { event: ValEvent }).event, ...extra });
  const answer = (q: string, at: number, decision: ValDecision = 'valide'): ValEvent => ({ v: 1, evt: 'a' + q, kind: 'answer', at, sessionId: SID, q, question: 'question ' + q, decision, validator: 'Camille Martin', channel: 'teams', evidence: { chatId: '19:abc', messageId: R1.id, at }, quote: 'x', recordedBy: 'session' });

  test('expect : question et destinataire obligatoires', () => {
    expect(buildValEvent('expect', { q: 'Q1', question: 'x' }, SID, [], NOW, 'e')).toMatchObject({ error: expect.stringContaining('--to') });
    expect(buildValEvent('expect', { q: 'Q1', to: 'Camille' }, SID, [], NOW, 'e')).toMatchObject({ error: expect.stringContaining('--question') });
    expect(buildValEvent('expect', { q: 'Q1', question: 'x', to: 'Camille', chat: '19:abc' }, SID, [], NOW, 'e')).toMatchObject({ event: { kind: 'expect', to: 'Camille', chat: '19:abc' } });
  });
  test('rattachée à l’attente envoyée juste après, puis à la relance qui la remplace', () => {
    const a = w0(), relance = { ...w0(), messageId: String(NOW + 5 * H), sentAt: NOW + 5 * H };
    expect(linkedWait(expectEv('Q1'), [a])?.messageId).toBe(a.messageId);
    expect(linkedWait(expectEv('Q1'), [{ ...a, status: 'superseded' }, relance])?.messageId).toBe(relance.messageId);
    expect(linkedWait(expectEv('Q1', NOW - 2 * H), [a])).toBeNull();          // trop loin : pas ce message-là
    expect(linkedWait(expectEv('Q1', NOW, { chat: '19:autre' }), [a])).toBeNull(); // fil précisé : autre chat
  });
  test('états : attendue, tranchée, non qualifiée après 2 h, sans réponse à l’expiration', () => {
    const s = foldValidations([expectEv('Q1'), expectEv('Q2'), answer('Q1', NOW + H)], [w0()], NOW + 2 * H);
    expect(s.items.map((i) => [i.q, i.state, i.to])).toEqual([['Q1', 'tranchee', 'Camille Martin'], ['Q2', 'attendue', 'Camille Martin']]);
    expect(s).toMatchObject({ total: 2, settled: 1, expected: 1, unqualified: 0 });
    const inj = w0({ status: 'injected', injectedAt: NOW + H });
    expect(foldValidations([expectEv('Q2')], [inj], NOW + 2 * H).items[0]!.state).toBe('attendue');
    expect(foldValidations([expectEv('Q2')], [inj], NOW + 3.5 * H)).toMatchObject({ unqualified: 1, items: [{ state: 'non-qualifiee' }] });
    expect(foldValidations([expectEv('Q2')], [w0({ status: 'expired' })], NOW + 9 * H)).toMatchObject({ unanswered: 1, items: [{ state: 'sans-reponse' }] });
  });
  test('non qualifiée : la question dit qui a écrit le message transmis, pas seulement à qui elle était posée', () => {
    const inj = w0({ status: 'injected', injectedAt: NOW + H, replies: [{ id: 'n1', at: NOW + H, from: 'Compte Technique', text: 'Recette conforme', files: [] }] });
    expect(foldValidations([expectEv('Q2')], [inj], NOW + 3.5 * H).items[0]).toMatchObject({ state: 'non-qualifiee', to: 'Camille Martin', repliedBy: ['Compte Technique'] });
    expect(foldValidations([expectEv('Q2')], [w0({ status: 'injected', injectedAt: NOW + H })], NOW + 3.5 * H).items[0]!.repliedBy).toBeUndefined();
  });
  test('message de la réponse : gardé pour une réponse Teams, absent sinon (la page ouvre ce message)', () => {
    expect(foldValidations([expectEv('Q1'), answer('Q1', NOW + H)], [], NOW + 2 * H).items[0]).toMatchObject({ chatId: '19:abc', messageId: R1.id });
    expect(foldValidations([expectEv('Q2')], [], NOW).items[0]!.messageId).toBeUndefined();
    const relayed: ValEvent = { ...answer('Q1', NOW + 2 * H), evt: 'r1', channel: 'relayed', evidence: null };
    expect(foldValidations([answer('Q1', NOW + H), relayed], [], NOW + 3 * H).items[0]!.messageId).toBeUndefined();   // la dernière décision n'a pas de message
  });
  test('une déclaration tardive ne rouvre pas une question tranchée', () => {
    const s = foldValidations([answer('Q1', NOW), expectEv('Q1', NOW + H)], [], NOW + 2 * H);
    expect(s.items[0]).toMatchObject({ state: 'tranchee', to: 'Camille Martin', changes: 0 });
  });
  test('note sur un ticket : les questions du même ticket posées ailleurs sont présentées aussi', () => {
    const T = 'ticket:111111', tw = { chatId: T, ticket: { id: '111111', ref: 'HD-111111' } };
    const s = foldValidations([
      expectEv('Q1', NOW - 60_000, { chat: T, scope: { hd: 'HD-111111' } }),          // posée sur le ticket
      expectEv('Q3', NOW - 50_000, { chat: '19:abc', scope: { hd: 'hd-111111' } }),   // posée dans un fil, même ticket
      expectEv('Q4', NOW - 40_000, { chat: '19:abc', scope: { hd: 'HD-222222' } }),   // même fil, autre ticket
      expectEv('Q5', NOW - 30_000, { chat: '19:abc' }),                                // même fil, aucun ticket nommé
    ], [], NOW);
    expect(openQuestions(s, tw).map((i) => i.q)).toEqual(['Q1']);          // le fil seul : inchangé (relances)
    const open = openOnTicket(s, tw);
    expect(open.map((i) => i.q)).toEqual(['Q1', 'Q3']);
    expect(openOnTicket(s, { chatId: '19:abc' }).map((i) => i.q)).toEqual(['Q3', 'Q4', 'Q5']);   // pas une attente de ticket : le fil
    const w: Wait = { ...w0(), chatId: T, channel: 'ticket', chatLabel: 'ticket HD-111111', ticket: tw.ticket };
    const text = ticketInjectionText(w, [R1], 'node tw.ts', open);
    expect(text).toContain('Q1 « question Q1 », Q3 « question Q3 »');
    expect(text).toContain('posée(s) ailleurs que sur ce ticket mais à son sujet : Q3.');
    expect(text).toContain('node tw.ts validation withdraw --q <id>');
    expect(elsewhereHint(w, openQuestions(s, tw), 'node tw.ts')).toBe('');   // rien d'ailleurs : rien d'ajouté
    // une question tranchée ou retirée ailleurs n'est plus présentée
    const done = foldValidations([expectEv('Q1', NOW - 60_000, { chat: T, scope: { hd: 'HD-111111' } }), expectEv('Q3', NOW - 50_000, { chat: '19:abc', scope: { hd: 'HD-111111' } }), answer('Q3', NOW - 10_000)], [], NOW);
    expect(openOnTicket(done, tw).map((i) => i.q)).toEqual(['Q1']);
    // le même identifiant sur le ticket et dans un fil : la consigne dit lequel
    const same = foldValidations([expectEv('Q1', NOW - 60_000, { chat: T, scope: { hd: 'HD-111111' } }), expectEv('Q1', NOW - 50_000, { chat: '19:abc', scope: { hd: 'HD-111111' }, evt: 'xQ1b', question: 'autre question' })], [], NOW);
    expect(elsewhereHint(w, openOnTicket(same, tw), 'node tw.ts')).toContain('Q1 (--chat 19:abc)');
  });
  test('injection et relance citent les questions ouvertes du fil', () => {
    const s = foldValidations([expectEv('Q1'), expectEv('Q2'), answer('Q1', NOW + H)], [w0()], NOW + H);
    const open = openQuestions(s, { chatId: '19:abc' });
    expect(open.map((i) => i.q)).toEqual(['Q2']);
    expect(openQuestions(s, { chatId: '19:autre' })).toEqual([]);
    expect(injectionText(w0(), [R1], 'node tw.ts', open)).toContain('Questions attendues dans ce fil (reprends ces ids) : Q2 « question Q2 »');
    expect(reminderQuestions(open)).toContain('Q2 « question Q2 »');
    expect(reminderQuestions([])).toBe('');
  });
  test('commande expect : enregistrée et rattachée au fil', () => {
    const root = mkdtempSync(join(tmpdir(), 'tv-')), dir = join(root, 'teams-waits');
    try {
      mkdirSync(dir, { recursive: true }); saveWait(dir, w0());
      const [code, out] = validationCommand(dir, ['expect', '--q', 'Q1', '--question', 'On sort le client ?', '--to', 'Camille Martin'], { CLAUDE_CODE_SESSION_ID: SID }, NOW + 60_000, 'e1');
      expect(code).toBe(0); expect(out).toContain('rattachée au fil');
      expect(JSON.parse(readFileSync(join(dir, '_summary.json'), 'utf8')).validations[SID]).toMatchObject({ expected: 1, items: [{ q: 'Q1', state: 'attendue', chatId: '19:abc' }] });
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});

describe('recopie sur le ticket', () => {
  const PAT = 'TCK-(\\d{6})';
  const ans = (evt: string, extra: Partial<ValEvent> = {}): ValEvent => ({ v: 1, evt, kind: 'answer', at: NOW, sessionId: SID, q: 'Q1', question: 'On sort <le> client ?', decision: 'valide-reserve', reserve: 'pas avant lundi', validator: 'Camille Martin', channel: 'teams', evidence: { chatId: '19:abc', messageId: R1.id, at: NOW - 60_000 }, quote: 'oui & d’accord', scope: { hd: null }, recordedBy: 'session', ...extra });

  test('cible : seulement le ticket que la validation NOMME (jamais celui déduit de la session)', () => {
    expect(exportTarget(ans('e', { scope: { hd: 'TCK-222222' } }), PAT)).toEqual({ ticket: 'TCK-222222', id: '222222' });
    expect(exportTarget(ans('e'), PAT)).toEqual({ skip: 'sans --hd' });
    expect(exportTarget(ans('e', { scope: { hd: null, none: true } }), PAT)).toEqual({ skip: 'aucun ticket' });
    expect(exportTarget(ans('e', { scope: { hd: 'AUTRE-1' } }), PAT)).toEqual({ skip: 'ticket non reconnu' });
    expect(exportTarget(ans('e', { scope: { hd: 'TCK-222222' } }), '(')).toEqual({ skip: 'motif de ticket invalide' });
  });
  test('note : échappée, référencée, sans mention', () => {
    const h = validationNoteHtml(ans('abc-123'));
    expect(h).toContain('Q1 : validé sous réserve');
    expect(h).toContain('On sort &lt;le&gt; client ?');
    expect(h).toContain('« oui &amp; d’accord »');
    expect(h).toContain('Réserve</strong> : pas avant lundi');
    expect(h).toContain('réf. validation abc-123');
    expect(h).not.toContain('data-mention-id');
    expect(validationNoteHtml(ans('x', { channel: 'relayed', evidence: null }))).toContain('rapportée par Alex, sans écrit');
  });

  describe('passe', () => {
    let root = '', dir = '';
    beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'tx-')); dir = join(root, 'teams-waits'); mkdirSync(join(root, 'session-tags'), { recursive: true }); });
    afterEach(() => { rmSync(root, { recursive: true, force: true }); });
    const tags = (...hd: string[]) => writeFileSync(join(root, 'session-tags', `${SID}.json`), JSON.stringify({ tags: hd.map((v) => ({ axis: 'hd', v, src: 'prompt' })) }));
    const named = (evt: string, extra: Partial<ValEvent> = {}) => ans(evt, { scope: { hd: 'TCK-111111' }, ...extra });
    const cfg = { command: ['tool', 'note'], ticketPattern: PAT };

    test('une note par décision, jamais deux ; l’état remonte dans le résumé', () => {
      appendValEvent(validationsDir(dir), named('e1'));
      const calls: string[][] = [];
      const exec = (a: string[]) => { calls.push(a); expect(readFileSync(a[3]!, 'utf8')).toContain('réf. validation e1'); return { code: 0, out: 'POSTED: TCK-111111 interaction=9\n' }; };
      expect(runExports(dir, cfg, NOW + 1000, false, exec)).toMatchObject({ posted: 1, failed: 0 });
      expect(calls[0]!.slice(0, 3)).toEqual(['tool', 'note', '111111']);
      expect(calls[0]!.slice(4)).toEqual(['--evt', 'e1']);
      expect(runExports(dir, cfg, NOW + 2000, false, exec).posted).toBe(0);
      expect(calls).toHaveLength(1);
      expect(validationSummaries(validationsDir(dir), [], NOW)[SID]!.items[0]!.exported).toBe('ok');
    });
    test('sans --hd : jamais recopiée, même si la session porte un seul ticket ; réenregistrée avec --hd, recopiée', () => {
      tags('TCK-333333'); appendValEvent(validationsDir(dir), ans('e1'));
      let n = 0; const exec = () => { n++; return { code: 0, out: 'POSTED' }; };
      expect(runExports(dir, cfg, NOW + 1000, false, exec)).toMatchObject({ posted: 0, skipped: 1 });
      expect(n).toBe(0);
      expect(validationSummaries(validationsDir(dir), [], NOW)[SID]!.items[0]!.exported).toBe('skip:sans --hd');
      appendValEvent(validationsDir(dir), named('e2', { at: NOW + 1500 }));
      expect(runExports(dir, cfg, NOW + 2000, false, exec)).toMatchObject({ posted: 1 });
      expect(validationSummaries(validationsDir(dir), [], NOW + 2000)[SID]!.items[0]!.exported).toBe('ok');
    });
    test('échec : réessayé après 10 min, abandonné après 3 essais ; essai à blanc sans trace', () => {
      appendValEvent(validationsDir(dir), named('e1'));
      let n = 0; const exec = () => { n++; return { code: 1, out: 'boom\n[outil] refusé' }; };
      expect(runExports(dir, cfg, NOW, true, exec)).toMatchObject({ posted: 0, failed: 0 });
      expect(n).toBe(1);
      expect(validationSummaries(validationsDir(dir), [], NOW)[SID]!.items[0]!.exported).toBeUndefined();
      expect(runExports(dir, cfg, NOW, false, exec)).toMatchObject({ failed: 1, errors: ['recopie TCK-111111 : [outil] refusé'] });
      runExports(dir, cfg, NOW + 60_000, false, exec); expect(n).toBe(2);           // trop tôt
      runExports(dir, cfg, NOW + 11 * 60_000, false, exec); runExports(dir, cfg, NOW + 22 * 60_000, false, exec); runExports(dir, cfg, NOW + 33 * 60_000, false, exec);
      expect(n).toBe(4);
      expect(validationSummaries(validationsDir(dir), [], NOW)[SID]!.items[0]!.exported).toBe('echec');
    });
    test('décision de plus de 7 jours : pas recopiée', () => {
      appendValEvent(validationsDir(dir), named('old', { at: NOW - 8 * 86_400_000 }));
      let n = 0; runExports(dir, cfg, NOW, false, () => { n++; return { code: 0, out: 'POSTED' }; });
      expect(n).toBe(0);
    });
  });
});

describe('ticket de la décision : un choix obligatoire', () => {
  const PAT = 'TCK-(\\d{6})', DAY = 86_400_000;
  const { hd: _aucun, ...sans } = base;
  const ans = (evt: string, extra: Partial<ValEvent> = {}): ValEvent => ({ v: 1, evt, kind: 'answer', at: NOW, sessionId: SID, q: 'Q1', question: 'On sort le client ?', decision: 'valide', validator: 'Camille Martin', channel: 'teams', evidence: { chatId: '19:abc', messageId: R1.id, at: NOW - 60_000 }, quote: 'oui', scope: { hd: null }, recordedBy: 'session', ...extra });

  test('--hd : un ticket, ou « aucun » dit explicitement ; vide = pas de choix', () => {
    expect(parseHd(undefined)).toBeNull(); expect(parseHd('  ')).toBeNull();
    expect(parseHd(' TCK-111111 ', PAT)).toEqual({ hd: 'TCK-111111', none: false });
    expect(['aucun', 'Aucun', 'none', 'sans'].map((v) => parseHd(v, PAT))).toEqual(Array(4).fill({ hd: null, none: true }));
    expect(parseHd('TCK-12', PAT)).toMatchObject({ error: expect.stringContaining('pas une référence de ticket reconnue') });
    // sans motif (recopie éteinte), ou motif illisible : toute référence est gardée telle quelle
    expect(parseHd('AUTRE-1')).toEqual({ hd: 'AUTRE-1', none: false });
    expect(parseHd('TCK-111111', '(')).toEqual({ hd: 'TCK-111111', none: false });
  });
  test('décision sans --hd : refusée, et le refus dit quoi écrire', () => {
    const r = buildValEvent('record', sans, SID, [ev(R1)], NOW, 'e1') as { error: string };
    expect(r.error).toContain('--hd requis'); expect(r.error).toContain('--hd aucun');
    expect(buildValEvent('record', { ...base, hd: 'TCK-111111' }, SID, [ev(R1)], NOW, 'e1', PAT)).toMatchObject({ event: { scope: { hd: 'TCK-111111' } } });
    expect(buildValEvent('record', base, SID, [ev(R1)], NOW, 'e1', PAT)).toMatchObject({ event: { scope: { hd: null, none: true } } });
    expect(buildValEvent('record', { ...base, hd: 'TCK-1' }, SID, [ev(R1)], NOW, 'e1', PAT)).toMatchObject({ error: expect.stringContaining('reconnue') });
    // un retrait ne nomme pas de ticket
    expect(buildValEvent('withdraw', { q: 'Q1', note: 'doublon', hd: 'n’importe' }, SID, [], NOW, 'e1', PAT)).toHaveProperty('event');
  });
  test('historique : le ticket nommé après coup vaut pour la décision en cours ; « aucun » n’est pas un oubli', () => {
    const tk = (evt: string, at: number, scope: NonNullable<ValEvent['scope']>): ValEvent => ({ v: 1, evt, kind: 'ticket', at, sessionId: SID, q: 'Q1', scope, recordedBy: 'owner' });
    expect(foldValidations([ans('e1')]).items[0]).toMatchObject({ hd: null, noTicket: false });
    expect(foldValidations([ans('e1'), tk('t1', NOW + 1, { hd: 'TCK-222222' })]).items[0]).toMatchObject({ hd: 'TCK-222222', noTicket: false, evt: 'e1', changes: 0 });
    expect(foldValidations([ans('e1', { scope: { hd: 'TCK-111111' } }), tk('t1', NOW + 1, { hd: null, none: true })]).items[0]).toMatchObject({ hd: null, noTicket: true });
    expect(foldValidations([ans('e1', { scope: { hd: null, none: true } })]).items[0]).toMatchObject({ hd: null, noTicket: true });
    // sans décision, un ticket nommé ne crée rien ; il ne suit pas la décision suivante
    expect(foldValidations([tk('t1', NOW, { hd: 'TCK-222222' })]).items).toEqual([]);
    const over = ticketOverrides([ans('e1'), tk('t1', NOW + 1, { hd: 'TCK-222222' }), tk('t2', NOW + 2, { hd: 'TCK-333333' }), ans('e2', { at: NOW + 3 })]);
    expect([...over]).toEqual([['e1', { scope: { hd: 'TCK-333333' }, at: NOW + 2 }]]);
  });

  describe('fichiers', () => {
    let root = '', dir = '';
    beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'tk-')); dir = join(root, 'teams-waits'); });
    afterEach(() => { rmSync(root, { recursive: true, force: true }); });
    const run = (now: number, ...argv: string[]) => validationCommand(dir, argv, { CLAUDE_CODE_SESSION_ID: SID, CLAUDE_CODE_ENTRYPOINT: 'cli' }, now, 'evt-' + now, null, PAT);
    const args = (f: Record<string, string>) => Object.entries(f).flatMap(([k, v]) => ['--' + k, v]);
    const cfg = { command: ['tool', 'note'], ticketPattern: PAT };
    const first = () => validationSummaries(validationsDir(dir), [], NOW + DAY)[SID]!.items[0]!;

    test('ticket dit à la déclaration : la décision le reprend sans le redire', () => {
      saveEvidence(validationsDir(dir), SID, 'teams', '19:abc', [R1]);
      expect(run(NOW, 'record', ...args(sans))).toEqual([1, expect.stringContaining('--hd requis')]);
      expect(run(NOW, 'expect', '--q', 'Q1', '--question', 'On sort le client ?', '--to', 'Camille Martin', '--hd', 'TCK-111111')[0]).toBe(0);
      const [code, out] = run(NOW + 1, 'record', ...args(sans));
      expect(code).toBe(0); expect(out).toContain('sera recopiée sur TCK-111111 (repris de la question)');
      expect(loadValEvents(validationsDir(dir), SID)[1]).toMatchObject({ kind: 'answer', scope: { hd: 'TCK-111111' } });
    });
    test('ticket nommé après coup : recopiée à la passe suivante, même une décision ancienne ; une fois en note, refusé', () => {
      appendValEvent(validationsDir(dir), ans('e1', { at: NOW - 9 * DAY }));
      const calls: string[][] = []; const exec = (a: string[]) => { calls.push(a); return { code: 0, out: 'POSTED' }; };
      runExports(dir, cfg, NOW, false, exec); expect(calls).toHaveLength(0);   // trop ancienne, et sans ticket
      expect(nameTicket(dir, SID, 'Q9', 'TCK-222222', NOW, 't0', PAT, 'owner')).toContain('aucune décision Q9');
      expect(nameTicket(dir, SID, 'Q1', 'TCK-2', NOW, 't0', PAT, 'owner')).toContain('reconnue');
      expect(nameTicket(dir, SID, 'Q1', '', NOW, 't0', PAT, 'owner')).toContain('--hd');
      expect(loadValEvents(validationsDir(dir), SID)).toHaveLength(1);
      expect(run(NOW + 1, 'ticket', '--q', 'Q1', '--hd', 'TCK-222222')).toEqual([0, expect.stringContaining('ticket TCK-222222')]);
      expect(runExports(dir, cfg, NOW + 1000, false, exec)).toMatchObject({ posted: 1 });
      expect(calls[0]!.slice(0, 3)).toEqual(['tool', 'note', '222222']);
      expect(calls[0]!.slice(4)).toEqual(['--evt', 'e1']);
      expect(first()).toMatchObject({ hd: 'TCK-222222', exported: 'ok' });
      expect(nameTicket(dir, SID, 'Q1', 'TCK-333333', NOW + 2000, 't2', PAT, 'owner')).toContain('déjà en note sur TCK-222222');
      runExports(dir, cfg, NOW + 3000, false, exec); expect(calls).toHaveLength(1);
    });
    test('entre deux passes : « note à venir » ; « aucun ticket » lève l’alerte sans rien écrire', () => {
      appendValEvent(validationsDir(dir), ans('e1'));
      let n = 0; const exec = () => { n++; return { code: 0, out: 'POSTED' }; };
      runExports(dir, cfg, NOW + 1000, false, exec);
      expect(first()).toMatchObject({ hd: null, noTicket: false, exported: 'skip:sans --hd' });
      expect(nameTicket(dir, SID, 'Q1', 'TCK-222222', NOW + 2000, 't1', PAT, 'owner')).toBeNull();
      expect(first()).toMatchObject({ hd: 'TCK-222222', exported: 'a-venir' });
      expect(JSON.parse(readFileSync(join(dir, '_summary.json'), 'utf8')).validations[SID].items[0]).toMatchObject({ hd: 'TCK-222222', exported: 'a-venir' });
      expect(nameTicket(dir, SID, 'Q1', 'Aucun', NOW + 3000, 't2', PAT, 'owner')).toBeNull();
      expect(first()).toMatchObject({ hd: null, noTicket: true, exported: 'skip:sans --hd' });
      expect(runExports(dir, cfg, NOW + 4000, false, exec)).toMatchObject({ posted: 0, skipped: 1 });
      expect(n).toBe(0);
      expect(first()).toMatchObject({ noTicket: true, exported: 'skip:aucun ticket' });
    });
  });
});

describe('un identifiant, plusieurs questions ; une question, plusieurs personnes', () => {
  const PAT = 'TCK-(\\d{6})';
  const A = '19:fil-a', B = '19:fil-b', CAM = 'Camille Martin', DOM = 'Dominique Petit';
  /** Décision écrite dans un fil (`chat`), ou rapportée sans écrit (`chat` nul). */
  const dec = (evt: string, at: number, who: string, decision: ValDecision, chat: string | null, question = 'On sort le client ?', extra: Partial<ValEvent> = {}): ValEvent => ({
    v: 1, evt, kind: 'answer', at, sessionId: SID, q: 'Q1', question, decision, validator: who, channel: chat ? 'teams' : 'relayed', evidence: chat ? { chatId: chat, messageId: 'm' + evt, at } : null, quote: 'x', scope: { hd: null }, recordedBy: 'session', ...extra,
  });
  const exp = (evt: string, at: number, to: string, chat: string | null, question = 'On sort le client ?'): ValEvent => ({ v: 1, evt, kind: 'expect', at, sessionId: SID, q: 'Q1', question, to, chat, recordedBy: 'session' });
  const rows = (events: ValEvent[]) => foldValidations(events).items.map((i) => [i.key, i.state, i.validator, i.decision, i.changes]);

  test('même personne, même texte : dits de plusieurs façons', () => {
    expect([samePerson('Camille', CAM), samePerson('camille MARTIN', CAM), samePerson(CAM, DOM), samePerson('', CAM), samePerson(null, null)]).toEqual([true, true, false, false, false]);
    expect([sameQuestion('On sort le client ?', 'on sort le client'), sameQuestion('On sort le client des salves jusqu’à', 'On sort le client des salves jusqu’à la date ?'), sameQuestion('On sort le client ?', 'On garde l’offre ?'), sameQuestion('', 'x')]).toEqual([true, true, false, false]);
  });
  test('le même identifiant dans deux fils : deux questions, aucune n’écrase l’autre', () => {
    const s = foldValidations([dec('e1', 1, CAM, 'valide', A), dec('e2', 2, DOM, 'refuse', B, 'On garde l’offre ?')]);
    expect(s.items.map((i) => [i.key, i.q, i.question, i.validator, i.decision, i.changes, i.chatId])).toEqual([
      ['Q1', 'Q1', 'On sort le client ?', CAM, 'valide', 0, A], ['Q1~2', 'Q1', 'On garde l’offre ?', DOM, 'refuse', 0, B]]);
    expect(s).toMatchObject({ total: 2, settled: 2, refused: 1, diverging: 0 });
    expect(s.items.some((i) => i.answers)).toBe(false);
  });
  test('deux personnes sur la même question : chacune sa décision, un accord et un refus = avis divergents', () => {
    const s = foldValidations([dec('e1', 1, CAM, 'valide', A), dec('e2', 2, DOM, 'refuse', A)]);
    expect(s).toMatchObject({ total: 1, settled: 0, refused: 0, diverging: 1 });
    expect(s.items[0]).toMatchObject({ key: 'Q1', state: 'divergente', changes: 0, validator: DOM, decision: 'refuse', evt: 'e2' });
    expect(s.items[0]!.answers!.map((a) => [a.validator, a.decision, a.evt, a.changes])).toEqual([[CAM, 'valide', 'e1', 0], [DOM, 'refuse', 'e2', 0]]);
    // dans l'autre ordre, le refus ne disparaît pas derrière l'accord
    expect(foldValidations([dec('e1', 1, DOM, 'refuse', A), dec('e2', 2, CAM, 'valide', A)]).items[0]).toMatchObject({ state: 'divergente' });
    // « modifiée » ne compte que les changements d'une même personne
    const t = foldValidations([dec('e1', 1, CAM, 'valide', A), dec('e2', 2, DOM, 'refuse', A), dec('e3', 3, DOM, 'valide-reserve', A, 'On sort le client ?', { reserve: 'pas avant lundi' })]);
    expect(t).toMatchObject({ settled: 1, diverging: 0, items: [{ state: 'tranchee', changes: 1 }] });
    expect(t.items[0]!.answers!.map((a) => [a.validator, a.decision, a.changes, a.reserve])).toEqual([[CAM, 'valide', 0, null], [DOM, 'valide-reserve', 1, 'pas avant lundi']]);
    // une demande de précision à côté d'un accord : la question reste à préciser
    expect(foldValidations([dec('e1', 1, CAM, 'valide', A), dec('e2', 2, DOM, 'a-preciser', A)])).toMatchObject({ pending: 1, diverging: 0, items: [{ state: 'a-preciser' }] });
  });
  test('rapportées, sans fil : la même personne ou le même texte = la même question ; sinon une autre', () => {
    expect(rows([dec('e1', 1, CAM, 'valide', null), dec('e2', 2, DOM, 'refuse', null)])).toEqual([['Q1', 'divergente', DOM, 'refuse', 0]]);
    expect(rows([dec('e1', 1, CAM, 'valide', null), dec('e2', 2, DOM, 'refuse', null, 'On garde l’offre ?')])).toEqual([['Q1', 'tranchee', CAM, 'valide', 0], ['Q1~2', 'tranchee', DOM, 'refuse', 0]]);
    expect(rows([dec('e1', 1, CAM, 'valide', null), dec('e2', 2, 'Camille', 'refuse', null, 'Finalement, on le sort ?')])).toEqual([['Q1', 'tranchee', 'Camille', 'refuse', 1]]);
    // posée dans un fil, tranchée de vive voix par son destinataire : la même question, même redite autrement
    expect(rows([exp('x1', 1, CAM, A), dec('e1', 2, 'Camille', 'valide', null, 'Le client sort des salves ?')])).toEqual([['Q1', 'tranchee', 'Camille', 'valide', 0]]);
  });
  test('déclaration d’un identifiant déjà tranché : autre texte = une nouvelle question, qui reçoit les réponses suivantes', () => {
    const ev = [exp('x1', 1, CAM, A), dec('e1', 2, CAM, 'valide', A), exp('x2', 3, CAM, A, 'On garde l’offre ?')];
    expect(foldValidations(ev).items.map((i) => [i.key, i.state, i.question])).toEqual([['Q1', 'tranchee', 'On sort le client ?'], ['Q1~2', 'attendue', 'On garde l’offre ?']]);
    expect(openQuestions(foldValidations(ev), { chatId: A }).map((i) => i.key)).toEqual(['Q1~2']);
    expect(rows([...ev, dec('e2', 4, CAM, 'refuse', A, 'On garde l’offre ?')])).toEqual([['Q1', 'tranchee', CAM, 'valide', 0], ['Q1~2', 'tranchee', CAM, 'refuse', 0]]);
    // même texte : la déclaration tardive ne rouvre rien
    expect(rows([dec('e1', 2, CAM, 'valide', A), exp('x2', 3, CAM, A)])).toEqual([['Q1', 'tranchee', CAM, 'valide', 0]]);
  });
  test('« à préciser », reformulée puis redéclarée : la même question, qui prend le nouveau texte et la réponse', () => {
    const ev = [exp('x1', 1, CAM, null), dec('e1', 2, CAM, 'a-preciser', A, 'Le client, on le sort ?'), exp('x2', 3, CAM, null, 'On sort le client des salves jusqu’au 15 ?')];
    expect(foldValidations(ev).items.map((i) => [i.key, i.state, i.question, i.chatId])).toEqual([['Q1', 'a-preciser', 'On sort le client des salves jusqu’au 15 ?', A]]);
    expect(rows([...ev, dec('e2', 4, CAM, 'valide', A, 'On sort le client des salves jusqu’au 15 ?')])).toEqual([['Q1', 'tranchee', CAM, 'valide', 1]]);
  });
  test('« à préciser » : la balle est à nous, puis au collègue dès que la question est redéclarée ou qu’un message repart dans le fil', () => {
    const ask = [exp('x1', 1, CAM, A), dec('e1', 10, CAM, 'a-preciser', A, 'On sort le client ?', { reserve: 'combien de clients ?' })];
    const wait = (sentAt: number, more: Partial<Wait> = {}): Wait => ({ v: 1, sessionId: SID, chatId: A, messageId: 'w' + sentAt, sentAt, excerpt: '', cwd: null, status: 'open', ...more });
    const s = foldValidations(ask);
    expect(s).toMatchObject({ pending: 1, expected: 0, items: [{ state: 'a-preciser', ball: 'ours' }] });
    expect(s.items[0]!.clarifiedAt).toBeUndefined();
    // la relance tait la précision que le collègue attend de nous ; l'injection continue de la nommer
    expect(openQuestions(s, { chatId: A }).map((i) => i.q)).toEqual(['Q1']);
    expect(reminderQuestions(openQuestions(s, { chatId: A }))).toBe('');
    // redéclarée : la réponse est de nouveau attendue de lui
    const again = foldValidations([...ask, exp('x2', 20, CAM, A, 'On sort les 12 clients ?')]);
    expect(again).toMatchObject({ pending: 0, expected: 1, items: [{ state: 'a-preciser', ball: 'theirs', clarifiedAt: 20 }] });
    expect(reminderQuestions(openQuestions(again, { chatId: A }))).toContain('Q1 « On sort les 12 clients ? »');
    // un message de la session dans ce fil, après la demande — pas avant, pas ailleurs, pas un message sans réponse attendue
    expect(foldValidations(ask, [wait(15)]).items[0]).toMatchObject({ ball: 'theirs', clarifiedAt: 15 });
    expect(foldValidations(ask, [wait(5), wait(15, { chatId: B }), wait(16, { status: 'noreply' }), wait(17, { sessionId: 'autre' })]).items[0]).toMatchObject({ ball: 'ours' });
    // une nouvelle demande de précision reprend la balle ; la décision la rend
    expect(foldValidations([...ask, exp('x2', 20, CAM, A), dec('e2', 30, CAM, 'a-preciser', A)], [wait(15)]).items[0]).toMatchObject({ ball: 'ours' });
    expect(foldValidations([...ask, dec('e2', 30, CAM, 'valide', A)]).items[0]!.ball).toBeUndefined();
  });
  test('une demande de précision dit ce qui est demandé, et la session lit la suite', () => {
    const f = { q: 'Q1', question: 'On sort le client ?', decision: 'a-preciser', channel: 'relayed', validator: CAM, quote: 'Camille veut d’abord le nombre', hd: 'aucun' };
    expect(buildValEvent('record', f, SID, [], NOW, 'e')).toMatchObject({ error: expect.stringContaining('--reserve') });
    expect(buildValEvent('record', { ...f, reserve: 'combien de clients ?' }, SID, [], NOW, 'e')).toMatchObject({ event: { decision: 'a-preciser', reserve: 'combien de clients ?' } });
    const next = clarifyNext({ q: 'Q1', validator: CAM, reserve: 'combien de clients ?' }, 'node tw.ts');
    expect(next).toContain('↩ Q1 n\'est pas tranchée : Camille Martin attend une précision de notre part (« combien de clients ? »)');
    expect(next).toContain('établis-le');
    expect(next).toContain('node tw.ts validation expect --q Q1 --question "<la question, précisée>" --to "Camille Martin"');
    expect(next).toContain('rends la main à Alex');
    expect(validationNoteHtml({ ...dec('e1', NOW, CAM, 'a-preciser', A), reserve: 'combien de clients ?' })).toContain('<strong>Demande</strong> : combien de clients ?');
  });
  test('fil de la déclaration inconnu : la réponse arrivée dans un fil la retrouve par son texte, sans doublon', () => {
    // tranchée dans un fil, puis l'identifiant est repris : déclaré deux fois (sans fil, puis avec), répondu dans le fil
    const ev = [exp('x1', 1, CAM, null), dec('e1', 2, CAM, 'valide', A), exp('x2', 3, CAM, null, 'On garde l’offre ?'), exp('x3', 4, CAM, A, 'On garde l’offre ?'), dec('e2', 5, CAM, 'refuse', A, 'On garde l’offre ?')];
    expect(foldValidations(ev).items.map((i) => [i.key, i.state, i.decision, i.chatId])).toEqual([['Q1', 'tranchee', 'valide', A], ['Q1~2', 'tranchee', 'refuse', A]]);
    // la même question posée à deux personnes, chacune dans son fil : la décision rapportée va à la sienne
    const two = [exp('x1', 1, CAM, A), exp('x2', 2, DOM, B), dec('e1', 3, CAM, 'valide', null), dec('e2', 4, 'Dominique', 'refuse', null)];
    expect(rows(two)).toEqual([['Q1', 'tranchee', CAM, 'valide', 0], ['Q1~2', 'tranchee', 'Dominique', 'refuse', 0]]);
  });
  test('fil seulement deviné (le message le plus proche) : la redéclaration ou la réponse dit le vrai, sans doublon', () => {
    // un message part dans le fil A juste avant la déclaration : la question s'y rattache, faute de mieux
    const sent = waitFromHook({ session_id: SID, cwd: null, tool_name: TOOL, tool_input: { chatId: A, body: '<p>autre sujet</p>' }, tool_response: `id: ${NOW}` }, NOW + 1000)!;
    const guess = exp('x1', NOW + 60_000, CAM, null), fold = (ev: ValEvent[]) => foldValidations(ev, [sent], NOW + 3_600_000).items.map((i) => [i.key, i.state, i.chatId, i.changes]);
    expect(fold([guess])).toEqual([['Q1', 'attendue', A, 0]]);
    // redéclarée en disant son fil : la même question, dans le bon fil
    expect(fold([guess, exp('x2', NOW + 120_000, CAM, B)])).toEqual([['Q1', 'attendue', B, 0]]);
    // la réponse arrive dans un autre fil : il est prouvé, la question le prend
    expect(fold([guess, dec('e1', NOW + 180_000, CAM, 'valide', B)])).toEqual([['Q1', 'tranchee', B, 0]]);
    // retirée (« mauvais fil »), redéclarée dans le bon : rouverte, pas une seconde ligne
    expect(fold([guess, { v: 1, evt: 'w', kind: 'withdraw', at: NOW + 90_000, sessionId: SID, q: 'Q1', recordedBy: 'session' }, exp('x2', NOW + 120_000, CAM, B)])).toEqual([['Q1', 'attendue', B, 2]]);
    // un fil DIT par la session ne se déplace pas : le même texte dans un autre fil est une autre question
    expect(fold([exp('x1', NOW + 60_000, CAM, A), dec('e1', NOW + 180_000, DOM, 'valide', B)])).toEqual([['Q1', 'attendue', A, 0], ['Q1~2', 'tranchee', B, 0]]);
  });
  test('deux fils déclarés : chaque réponse va à la question de son fil, le ticket ne passe pas de l’une à l’autre', () => {
    const ev = [{ ...exp('x1', 1, CAM, A), scope: { hd: 'TCK-111111' } }, exp('x2', 2, DOM, B, 'On garde l’offre ?'), dec('e2', 3, DOM, 'refuse', B, 'On garde l’offre ?'), dec('e1', 4, CAM, 'valide', A)];
    expect(foldValidations(ev).items.map((i) => [i.key, i.to, i.validator, i.decision, i.hd])).toEqual([['Q1', CAM, CAM, 'valide', 'TCK-111111'], ['Q1~2', DOM, DOM, 'refuse', null]]);
  });
  test('journal d’avant (retrait et ticket sans référence) : la question touchée en dernier', () => {
    const tk: ValEvent = { v: 1, evt: 't1', kind: 'ticket', at: 3, sessionId: SID, q: 'Q1', scope: { hd: 'TCK-222222' }, recordedBy: 'owner' };
    const two = [dec('e1', 1, CAM, 'valide', A), dec('e2', 2, DOM, 'refuse', B, 'On garde l’offre ?')];
    expect(foldValidations([...two, tk]).items.map((i) => i.hd)).toEqual([null, 'TCK-222222']);
    expect([...ticketOverrides([...two, tk]).keys()]).toEqual(['e2']);
    expect(foldValidations([...two, { v: 1, evt: 'w', kind: 'withdraw', at: 3, sessionId: SID, q: 'Q1', recordedBy: 'session' }]).items.map((i) => i.withdrawn)).toEqual([false, true]);
  });

  describe('fichiers', () => {
    let root = '', dir = '', n = 0;
    beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'tq-')); dir = join(root, 'teams-waits'); n = 0; });
    afterEach(() => { rmSync(root, { recursive: true, force: true }); });
    const run = (...argv: string[]) => validationCommand(dir, argv, { CLAUDE_CODE_SESSION_ID: SID, CLAUDE_CODE_ENTRYPOINT: 'cli' }, NOW + ++n, 'evt-' + n, null, PAT);
    const args = (f: Record<string, string>) => Object.entries(f).flatMap(([k, v]) => ['--' + k, v]);
    const RA = reply('m-a', CAM, 'Oui, on le sort.'), RB = reply('m-b', DOM, 'Non, on ne garde pas l’offre.'), RA2 = reply('m-a2', DOM, 'Non, pas d’accord pour le sortir.');
    const recA = { q: 'Q1', question: 'On sort le client ?', decision: 'valide', channel: 'teams', message: 'm-a', quote: 'on le sort' };
    const recB = { q: 'Q1', question: 'On garde l’offre ?', decision: 'refuse', channel: 'teams', message: 'm-b', quote: 'on ne garde pas' };
    const recA2 = { q: 'Q1', question: 'On sort le client ?', decision: 'refuse', channel: 'teams', message: 'm-a2', quote: 'pas d’accord' };
    const seed = () => { const v = validationsDir(dir); saveEvidence(v, SID, 'teams', A, [RA, RA2]); saveEvidence(v, SID, 'teams', B, [RB]); };
    const items = () => JSON.parse(run('list')[1]).items as { key: string; state: string; withdrawn: boolean; hd: string | null; answers?: { validator: string; hd: string | null; exported?: string }[] }[];

    test('le ticket dit pour une question n’est pas repris par celle d’un autre fil', () => {
      seed();
      expect(run('record', ...args({ ...recA, hd: 'TCK-111111' }))[0]).toBe(0);
      expect(run('record', ...args(recB))).toEqual([1, expect.stringContaining('--hd requis')]);
      // la même question, une autre personne : le ticket de la question est repris
      expect(run('record', ...args(recA2))).toEqual([0, expect.stringContaining('sera recopiée sur TCK-111111 (repris de la question)')]);
      expect(run('record', ...args({ ...recB, hd: 'TCK-222222' }))[0]).toBe(0);
      expect(items().map((i) => [i.key, i.state, i.hd])).toEqual([['Q1', 'divergente', 'TCK-111111'], ['Q1~2', 'tranchee', 'TCK-222222']]);
    });
    test('retrait : refusé tant que l’identifiant nomme deux questions ; la personne dit laquelle', () => {
      seed();
      run('record', ...args({ ...recA, hd: 'aucun' })); run('record', ...args({ ...recB, hd: 'aucun' }));
      const [code, out] = run('withdraw', '--q', 'Q1', '--note', 'doublon');
      expect(code).toBe(1); expect(out).toContain('Q1 désigne 2 questions'); expect(out).toContain(CAM); expect(out).toContain(DOM); expect(out).toContain('--validator');
      expect(run('withdraw', '--q', 'Q1', '--note', 'doublon', '--validator', 'Dominique')).toEqual([0, 'Q1 retirée']);
      expect(items().map((i) => [i.key, i.withdrawn])).toEqual([['Q1', false], ['Q1~2', true]]);
      // il n'en reste qu'une : l'identifiant suffit de nouveau
      expect(run('withdraw', '--q', 'Q1', '--note', 'doublon', '--chat', B)).toEqual([1, expect.stringContaining('aucune validation Q1')]);
      expect(run('withdraw', '--q', 'Q1', '--note', 'erreur')).toEqual([0, 'Q1 retirée']);
    });
    test('retrait de la décision d’une personne : les autres restent', () => {
      seed();
      run('record', ...args({ ...recA, hd: 'aucun' })); run('record', ...args({ ...recA2, hd: 'aucun' }));
      expect(items()[0]).toMatchObject({ state: 'divergente' });
      expect(run('withdraw', '--q', 'Q1', '--note', 'mal compris', '--validator', DOM)).toEqual([0, `Q1 : décision de ${DOM} retirée`]);
      expect(items()).toMatchObject([{ key: 'Q1', state: 'tranchee', withdrawn: false, validator: CAM, decision: 'valide', changes: 1 }]);
      expect(items()[0]!.answers).toBeUndefined();
    });
    test('nommer le ticket : la décision visée, et une note par personne', () => {
      seed();
      run('record', ...args({ ...recA, hd: 'aucun' })); run('record', ...args({ ...recB, hd: 'aucun' })); run('record', ...args({ ...recA2, hd: 'aucun' }));
      expect(nameTicket(dir, SID, 'Q1', 'TCK-333333', NOW + 10, 't1', PAT, 'owner')).toContain('Q1 désigne 2 questions');
      expect(run('ticket', '--q', 'Q1', '--hd', 'TCK-333333')[0]).toBe(1);
      // depuis la page : la décision (evt) ; depuis la session : la personne
      const evB = loadValEvents(validationsDir(dir), SID).find((e) => e.validator === DOM && e.evidence?.chatId === B)!.evt;
      expect(nameTicket(dir, SID, 'Q1', 'TCK-222222', NOW + 11, 't2', PAT, 'owner', { evt: evB })).toBeNull();
      expect(run('ticket', '--q', 'Q1', '--hd', 'TCK-111111', '--validator', CAM)).toEqual([0, expect.stringContaining('ticket TCK-111111')]);
      const calls: string[][] = []; const exec = (a: string[]) => { calls.push(a); return { code: 0, out: 'POSTED' }; };
      runExports(dir, { command: ['tool', 'note'], ticketPattern: PAT }, NOW + 1000, false, exec);
      expect(calls.map((a) => a[2]).sort()).toEqual(['111111', '222222']);
      const sum = validationSummaries(validationsDir(dir), [], NOW + 2000)[SID]!.items;
      expect(sum.map((i) => [i.key, i.hd, i.exported])).toEqual([['Q1', null, 'skip:aucun ticket'], ['Q1~2', 'TCK-222222', 'ok']]);
      expect(sum[0]!.answers!.map((a) => [a.validator, a.hd, a.exported])).toEqual([[CAM, 'TCK-111111', 'ok'], [DOM, null, 'skip:aucun ticket']]);
      // la décision déjà en note ne se renomme pas ; celle de l'autre personne, si
      expect(nameTicket(dir, SID, 'Q1', 'TCK-333333', NOW + 3000, 't3', PAT, 'owner', { validator: CAM })).toContain('déjà en note sur TCK-111111');
      expect(nameTicket(dir, SID, 'Q1', 'TCK-333333', NOW + 3001, 't4', PAT, 'owner', { chat: A })).toBeNull();
      expect(loadValEvents(validationsDir(dir), SID).find((e) => e.evt === 't4')!.refs).toHaveLength(1);
    });
  });
});

describe('état des questions poussé vers l’outil de tickets', () => {
  const PAT = 'TCK-(\\d{6})', DAY = 86_400_000;
  const cfg = { command: [], ticketPattern: PAT, stateCommand: ['tool', 'sync'] };
  const ask = (evt: string, at: number, hd: string | null = 'TCK-111111', extra: Partial<ValEvent> = {}): ValEvent => ({ v: 1, evt, kind: 'expect', at, sessionId: SID, q: 'Q1', question: 'On sort le client ?', to: 'Camille Martin', chat: null, scope: { hd }, recordedBy: 'session', ...extra });
  const yes = (evt: string, at: number, extra: Partial<ValEvent> = {}): ValEvent => ({ v: 1, evt, kind: 'answer', at, sessionId: SID, q: 'Q1', question: 'On sort le client ?', decision: 'valide-reserve', reserve: 'pas avant lundi', validator: 'Camille Martin', channel: 'teams', evidence: { chatId: '19:abc', messageId: R1.id, at }, quote: 'oui', scope: {}, recordedBy: 'session', ...extra });
  let root = '', dir = '';
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'ts-')); dir = join(root, 'teams-waits'); mkdirSync(dir, { recursive: true }); });
  afterEach(() => { rmSync(root, { recursive: true, force: true }); });
  const recorder = () => { const docs: { argv: string[]; doc: Record<string, unknown> }[] = []; return { docs, exec: (a: string[]) => { docs.push({ argv: a, doc: JSON.parse(readFileSync(a[3]!, 'utf8')) }); return { code: 0, out: 'POSTED\n' }; } }; };

  test('clé : l’événement qui a ouvert la question, la même après une passation', () => {
    const before = questionStates([ask('x1', NOW), yes('e1', NOW + 10)], [], NOW + 20);
    const after = questionStates([ask('x1', NOW), yes('e1', NOW + 10)].map((e) => ({ ...e, sessionId: 'sess-2' })), [], NOW + 20);
    expect(before).toHaveLength(1);
    expect(before[0]).toMatchObject({ key: 'x1', hd: 'TCK-111111', doc: { state: 'tranchee', decision: 'valide-reserve', reserve: 'pas avant lundi', to: 'Camille Martin', askedAt: NOW, decidedAt: NOW + 10, sessionId: SID } });
    expect(before[0]!.doc.messageUrl).toContain('teams.microsoft.com/l/message/19%3Aabc/' + R1.id);
    expect(after[0]).toMatchObject({ key: 'x1', doc: { sessionId: 'sess-2' } });
  });
  test('lien : sans réponse, le message où la question a été posée ; tranchée, celui de la réponse', () => {
    const sent = (more: Partial<Wait> = {}): Wait => ({ v: 1, sessionId: SID, chatId: '19:abc', messageId: 'm1', sentAt: NOW + 60_000, excerpt: '', cwd: null, status: 'open', ...more });
    const url = (events: ValEvent[], waits: Wait[]) => questionStates(events, waits, NOW + 120_000)[0]!.doc.messageUrl;
    expect(url([ask('x1', NOW)], [sent()])).toContain('teams.microsoft.com/l/message/19%3Aabc/m1');
    expect(url([ask('x1', NOW), yes('e1', NOW + 90_000)], [sent()])).toContain('/19%3Aabc/' + R1.id);
    // rien à lier : aucun message de la session, un message trop loin de la déclaration, un courriel, un ticket
    expect(url([ask('x1', NOW)], [])).toBeUndefined();
    expect(url([ask('x1', NOW)], [sent({ sentAt: NOW + 31 * 60_000 })])).toBeUndefined();
    expect(url([ask('x1', NOW)], [sent({ chatId: '' })])).toBeUndefined();
    expect(url([ask('x1', NOW)], [sent({ chatId: 'ticket:111111' })])).toBeUndefined();
    expect(url([ask('x1', NOW)], [sent({ sessionId: 'autre' })])).toBeUndefined();
  });
  test('déclarée : poussée « attendue » ; rejouée : rien ; tranchée : la même clé réécrite', () => {
    appendValEvent(validationsDir(dir), ask('x1', NOW));
    const r = recorder();
    expect(runStateExports(dir, cfg, NOW + 1000, false, r.exec)).toMatchObject({ posted: 1, failed: 0 });
    expect(r.docs[0]!.argv.slice(0, 3)).toEqual(['tool', 'sync', '111111']);
    expect(r.docs[0]!.argv.slice(4)).toEqual(['--key', 'x1']);
    expect(r.docs[0]!.doc).toMatchObject({ v: 1, key: 'x1', ticket: 'TCK-111111', state: 'attendue', decision: null, to: 'Camille Martin', tos: ['Camille Martin'] });
    expect(runStateExports(dir, cfg, NOW + 2000, false, r.exec).posted).toBe(0);
    expect(r.docs).toHaveLength(1);
    expect(validationSummaries(validationsDir(dir), [], NOW + 2000)[SID]!.items[0]!.exported).toBe('ok');
    appendValEvent(validationsDir(dir), yes('e1', NOW + 3000));
    expect(runStateExports(dir, cfg, NOW + 4000, false, r.exec).posted).toBe(1);
    expect(r.docs[1]!.doc).toMatchObject({ key: 'x1', ticket: 'TCK-111111', state: 'tranchee', decision: 'valide-reserve', validator: 'Camille Martin' });
  });
  test('retirée après avoir été poussée : l’outil l’apprend ; jamais poussée : rien', () => {
    appendValEvent(validationsDir(dir), ask('x1', NOW));
    const r = recorder();
    runStateExports(dir, cfg, NOW + 1000, false, r.exec);
    appendValEvent(validationsDir(dir), { v: 1, evt: 'w1', kind: 'withdraw', at: NOW + 2000, sessionId: SID, q: 'Q1', recordedBy: 'session' });
    runStateExports(dir, cfg, NOW + 3000, false, r.exec);
    expect(r.docs[1]!.doc).toMatchObject({ key: 'x1', state: 'retiree' });
    const other = join(root, 'b', 'teams-waits'); mkdirSync(other, { recursive: true });
    appendValEvent(validationsDir(other), ask('x1', NOW));
    appendValEvent(validationsDir(other), { v: 1, evt: 'w1', kind: 'withdraw', at: NOW + 2000, sessionId: SID, q: 'Q1', recordedBy: 'session' });
    const r2 = recorder();
    expect(runStateExports(other, cfg, NOW + 3000, false, r2.exec).posted).toBe(0);
    expect(r2.docs).toHaveLength(0);
  });
  test('ticket changé après coup : retirée de l’ancien, puis poussée sur le nouveau', () => {
    appendValEvent(validationsDir(dir), ask('x1', NOW)); appendValEvent(validationsDir(dir), yes('e1', NOW + 10));
    const r = recorder();
    runStateExports(dir, cfg, NOW + 1000, false, r.exec);
    appendValEvent(validationsDir(dir), { v: 1, evt: 't1', kind: 'ticket', at: NOW + 2000, sessionId: SID, q: 'Q1', scope: { hd: 'TCK-222222' }, refs: ['e1'], recordedBy: 'owner' });
    expect(runStateExports(dir, cfg, NOW + 3000, false, r.exec)).toMatchObject({ posted: 1, failed: 0 });
    expect(r.docs.slice(1).map((d) => [d.argv[2], d.doc.ticket, d.doc.state])).toEqual([['111111', 'TCK-111111', 'retiree'], ['222222', 'TCK-222222', 'tranchee']]);
    expect(runStateExports(dir, cfg, NOW + 4000, false, r.exec).posted).toBe(0);
  });
  test('sans ticket : rien ne part ; une décision le dit à la page, une question attendue non', () => {
    appendValEvent(validationsDir(dir), ask('x1', NOW, null));
    const r = recorder();
    expect(runStateExports(dir, cfg, NOW + 1000, false, r.exec)).toMatchObject({ posted: 0, skipped: 1 });
    expect(validationSummaries(validationsDir(dir), [], NOW + 1000)[SID]!.items[0]!.exported).toBeUndefined();
    appendValEvent(validationsDir(dir), yes('e1', NOW + 2000));
    runStateExports(dir, cfg, NOW + 3000, false, r.exec);
    expect(r.docs).toHaveLength(0);
    expect(validationSummaries(validationsDir(dir), [], NOW + 3000)[SID]!.items[0]!.exported).toBe('skip:sans --hd');
  });
  test('allumé tard : ce qui est en cours part, une décision de plus de 7 jours non', () => {
    appendValEvent(validationsDir(dir), ask('x1', NOW - 20 * DAY));
    appendValEvent(validationsDir(dir), { ...ask('x2', NOW - 20 * DAY), q: 'Q2', question: 'Autre question ?' });
    appendValEvent(validationsDir(dir), { ...yes('e2', NOW - 9 * DAY), q: 'Q2', question: 'Autre question ?' });
    const r = recorder();
    expect(runStateExports(dir, cfg, NOW, false, r.exec).posted).toBe(1);
    expect(r.docs.map((d) => d.doc.key)).toEqual(['x1']);
  });
  test('échec : réessayé après 10 min, abandonné après 3 essais ; essai à blanc sans trace', () => {
    appendValEvent(validationsDir(dir), ask('x1', NOW));
    let n = 0; const exec = () => { n++; return { code: 1, out: 'boom\n[outil] refusé' }; };
    expect(runStateExports(dir, cfg, NOW, true, exec)).toMatchObject({ posted: 0, failed: 0 });
    expect(n).toBe(1);
    expect(validationSummaries(validationsDir(dir), [], NOW)[SID]!.items[0]!.exported).toBeUndefined();
    expect(runStateExports(dir, cfg, NOW, false, exec)).toMatchObject({ failed: 1, errors: ['état TCK-111111 : [outil] refusé'] });
    runStateExports(dir, cfg, NOW + 60_000, false, exec); expect(n).toBe(2);
    runStateExports(dir, cfg, NOW + 11 * 60_000, false, exec); runStateExports(dir, cfg, NOW + 22 * 60_000, false, exec); runStateExports(dir, cfg, NOW + 33 * 60_000, false, exec);
    expect(n).toBe(4);
    expect(validationSummaries(validationsDir(dir), [], NOW)[SID]!.items[0]!.exported).toBe('echec');
  });
});
