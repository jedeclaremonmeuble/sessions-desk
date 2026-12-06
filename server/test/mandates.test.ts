// Mandat par ticket : l'utilisateur dit d'avance qu'une validation métier y vaut son go. Posé et retiré par lui seul ;
// la session le lit et note ses gestes. Dossiers temporaires, aucun appel réseau.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { MANDATE_KEEP_MS, TOOL, injectionText, loadMandates, mailInjectionText, mandateCommand, mandateJournal, mandateKey, mandateNote, mandateOf, mandateOutcome, mandatePeriods, mandateTerms, mandateViews, mandatedIn, loadOwnMandates, ownMandateOf, ownMandateTerms, ownMandateViews, setOwnMandate, sessionMandates, linkFollowUp, linkMandateRule, saveEvidence, setMandate, setOwner, ticketInjectionText, validationCommand, validationsDir, waitFromHook, type MandateAct, type Reply, type Summary } from '../src/teams-watcher.ts';

setOwner('Alex');
const NOW = 1795080000000, CMD = 'node teams-watcher.ts', ENV = { CLAUDE_CODE_SESSION_ID: 'sess-1' };
// Le dossier d'état est un sous-dossier : les validations s'écrivent à côté de lui (validationsDir), dans le même dossier temporaire.
let root = '', dir = '';
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'sd-mandat-')); dir = join(root, 'teams-waits'); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });
const summary = (): Summary => JSON.parse(readFileSync(join(dir, '_summary.json'), 'utf8')) as Summary;

describe('poser et retirer (geste de l’utilisateur)', () => {
  test('posé : en vigueur sur ce ticket, quelle que soit la casse, et dans le résumé de la page', () => {
    expect(setMandate(dir, 'HD-111111', true, NOW)).toBeNull();
    expect(mandateOf(dir, 'hd-111111', NOW + 1)).toEqual({ hd: 'HD-111111', at: NOW });
    expect(mandateOf(dir, 'HD-222222', NOW + 1)).toBeNull();
    expect(summary().mandates).toEqual({ 'hd-111111': { hd: 'HD-111111', at: NOW, until: NOW + MANDATE_KEEP_MS, acts: [] } });
  });
  test('retiré : plus de mandat, plus rien dans le résumé ; le journal garde le retrait', () => {
    setMandate(dir, 'HD-111111', true, NOW);
    expect(setMandate(dir, 'HD-111111', false, NOW + 5)).toBeNull();
    expect(mandateOf(dir, 'HD-111111', NOW + 6)).toBeNull();
    expect(summary().mandates).toBeUndefined();
    expect(readFileSync(join(dir, '_mandate-acts.jsonl'), 'utf8').trim().split('\n').map((l) => (JSON.parse(l) as { what: string }).what)).toEqual(['on', 'off']);
  });
  test('poser deux fois ne change pas la date ; retirer ce qui n’existe pas ne fait rien', () => {
    setMandate(dir, 'HD-111111', true, NOW); setMandate(dir, 'HD-111111', true, NOW + 9);
    expect(mandateOf(dir, 'HD-111111', NOW + 10)!.at).toBe(NOW);
    expect(setMandate(dir, 'HD-222222', false, NOW)).toBeNull();
  });
  test('référence refusée : vide, « aucun », ou hors du motif du poste', () => {
    for (const hd of ['', 'aucun', 'pas un ticket']) expect(setMandate(dir, hd, true, NOW, 'HD-\\d{6}'), hd).toContain('référence');
    expect(loadMandates(dir, NOW)).toEqual({});
  });
  test('un mandat s’éteint seul après 30 jours', () => {
    setMandate(dir, 'HD-111111', true, NOW);
    expect(mandateOf(dir, 'HD-111111', NOW + MANDATE_KEEP_MS - 1)).not.toBeNull();
    expect(mandateOf(dir, 'HD-111111', NOW + MANDATE_KEEP_MS)).toBeNull();
    expect(mandateViews(dir, NOW + MANDATE_KEEP_MS)).toEqual({});
  });
});

describe('mandat de session : le merge de sa pull request, rien d’autre', () => {
  test('posé : en vigueur sur cette session seule, dans le résumé ; retiré : plus rien, le journal garde les deux gestes', () => {
    expect(setOwnMandate(dir, 'sess-1', true, NOW)).toBeNull();
    expect(ownMandateOf(dir, 'sess-1', NOW + 1)).toEqual({ sessionId: 'sess-1', at: NOW });
    expect(ownMandateOf(dir, 'sess-2', NOW + 1)).toBeNull();
    expect(summary().ownMandates).toEqual({ 'sess-1': { sessionId: 'sess-1', at: NOW, until: NOW + MANDATE_KEEP_MS, acts: [] } });
    expect(summary().mandates).toBeUndefined();
    expect(setOwnMandate(dir, 'sess-1', false, NOW + 5)).toBeNull();
    expect(summary().ownMandates).toBeUndefined();
    expect(readFileSync(join(dir, '_mandate-acts.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { hd: string; what: string }).map((a) => a.hd + ' ' + a.what)).toEqual(['session:sess-1 on', 'session:sess-1 off']);
  });
  test('id de session refusé ; il s’éteint seul après 30 jours ; un mandat de ticket n’y touche pas', () => {
    expect(setOwnMandate(dir, 'pas une session !', true, NOW)).toContain('session');
    setOwnMandate(dir, 'sess-1', true, NOW); setMandate(dir, 'HD-111111', true, NOW + 1); setMandate(dir, 'HD-111111', false, NOW + 2);
    expect(Object.keys(loadOwnMandates(dir, NOW + MANDATE_KEEP_MS - 1))).toEqual(['sess-1']);
    expect(ownMandateViews(dir, NOW + MANDATE_KEEP_MS)).toEqual({});
  });
  test('status sans ticket : la session sous mandat lit ses limites, une autre non', () => {
    setOwnMandate(dir, 'sess-1', true, NOW);
    const out = mandateCommand(dir, ['status'], ENV, NOW + 1, CMD)[1];
    expect(out).toBe('Aucun ticket sous mandat.\n' + ownMandateTerms(CMD));
    for (const w of ['Mandat de Alex sur cette session', 'UN geste', 'contrôles verts', 'une autre pull request', 'un message ou un email', 'opération de masse', 'mandate act --what merge|deploy|stop']) expect(out, w).toContain(w);
    expect(mandateCommand(dir, ['status'], { CLAUDE_CODE_SESSION_ID: 'sess-2' }, NOW + 1, CMD)[1]).toBe('Aucun ticket sous mandat.');
  });
  test('act sans ticket : noté sous le mandat de la session, merge, livraison ou arrêt seulement ; refusé sans mandat', () => {
    const run = (...a: string[]) => mandateCommand(dir, ['act', ...a], ENV, NOW + 1, CMD);
    expect(run('--what', 'merge', '--text', 'PR de la bannière')[1]).toContain('--hd');
    setOwnMandate(dir, 'sess-1', true, NOW);
    expect(run('--what', 'code', '--text', 'x')).toEqual([1, expect.stringContaining('merge, deploy, stop')]);
    expect(run('--what', 'merge')[1]).toContain('--text');
    expect(run('--what', 'merge', '--text', 'PR de la bannière')).toEqual([0, 'noté sous le mandat de la session : merge']);
    expect(mandateCommand(dir, ['act', '--what', 'merge', '--text', 'x'], { CLAUDE_CODE_SESSION_ID: 'sess-2' }, NOW + 1, CMD)[0]).toBe(1);
    expect(summary().ownMandates!['sess-1']!.acts).toEqual([{ at: NOW + 1, what: 'merge', text: 'PR de la bannière', sessionId: 'sess-1' }]);
  });
});

describe('la session : elle lit et note, elle ne pose pas', () => {
  test('status : sans mandat, la règle ; avec, ce qu’il couvre et ce qui le fait tomber', () => {
    expect(mandateCommand(dir, ['status', '--hd', 'HD-111111'], ENV, NOW, CMD)).toEqual([0, expect.stringContaining('n\'est pas un go')]);
    setMandate(dir, 'HD-111111', true, NOW);
    const [code, out] = mandateCommand(dir, ['status', '--hd', 'hd-111111'], ENV, NOW + 1, CMD);
    expect(code).toBe(0);
    expect(out).toBe(mandateTerms('HD-111111', CMD));
    for (const w of ['Mandat de Alex sur HD-111111', 'merge', 'production', 'opération de masse', 'clients', 'mandate act --hd HD-111111']) expect(out, w).toContain(w);
    expect(mandateCommand(dir, ['status'], ENV, NOW + 1, CMD)[1]).toContain('HD-111111');
  });
  test('aucune sous-commande ne pose un mandat', () => {
    for (const sub of ['set', 'on', 'give']) expect(mandateCommand(dir, [sub, '--hd', 'HD-111111'], ENV, NOW, CMD)[0], sub).toBe(1);
    expect(loadMandates(dir, NOW)).toEqual({});
  });
  test('act sans mandat : refusé, le geste attend le go', () => {
    expect(mandateCommand(dir, ['act', '--hd', 'HD-111111', '--what', 'merge', '--text', 'PR du champ de page'], ENV, NOW, CMD)).toEqual([1, expect.stringContaining('attend le go de Alex')]);
  });
  test('act sous mandat : noté avec la session, montré à la page ; l’arrêt aussi', () => {
    setMandate(dir, 'HD-111111', true, NOW);
    expect(mandateCommand(dir, ['act', '--hd', 'HD-111111', '--what', 'code', '--text', 'champ  de\npage'], ENV, NOW + 1, CMD)[0]).toBe(0);
    expect(mandateCommand(dir, ['act', '--hd', 'HD-111111', '--what', 'stop', '--text', 'la suite touche un réglage'], ENV, NOW + 2, CMD)[1]).toContain('rends la main');
    expect(summary().mandates!['hd-111111']!.acts).toEqual([
      { at: NOW + 1, what: 'code', text: 'champ de page', sessionId: 'sess-1' },
      { at: NOW + 2, what: 'stop', text: 'la suite touche un réglage', sessionId: 'sess-1' },
    ]);
  });
  test('act : champs obligatoires nommés, geste hors liste refusé', () => {
    setMandate(dir, 'HD-111111', true, NOW);
    const run = (...a: string[]) => mandateCommand(dir, ['act', ...a], ENV, NOW, CMD);
    expect(run('--what', 'code', '--text', 'x')[1]).toContain('--hd');
    expect(run('--hd', 'HD-111111', '--what', 'on', '--text', 'x')[1]).toContain('--what');
    expect(run('--hd', 'HD-111111', '--what', 'code')[1]).toContain('--text');
    expect(mandateCommand(dir, ['act', '--hd', 'HD-111111', '--what', 'code', '--text', 'x'], {}, NOW, CMD)[1]).toContain('--session');
  });
  test('un mandat reposé repart d’un journal vide', () => {
    setMandate(dir, 'HD-111111', true, NOW);
    mandateCommand(dir, ['act', '--hd', 'HD-111111', '--what', 'code', '--text', 'avant'], ENV, NOW + 1, CMD);
    setMandate(dir, 'HD-111111', false, NOW + 2); setMandate(dir, 'HD-111111', true, NOW + 3);
    expect(mandateViews(dir, NOW + 4)[mandateKey('HD-111111')]!.acts).toEqual([]);
  });
});

describe('ce que la session lit (remise d’une réponse, enregistrement d’une décision)', () => {
  const SID = 'sess-1';
  const R: Reply = { id: '1795079940000', at: NOW - 60_000, from: 'Camille Martin', text: 'Oui, ajoutez le champ du numéro de page.', files: [] };
  const w = waitFromHook({ session_id: SID, cwd: null, tool_name: TOOL, tool_input: { chatId: '19:abc', body: '<p>Q1 : on ajoute le champ ?</p>' }, tool_response: `id: ${NOW - 600_000}` }, NOW)!;
  const rec = (decision: string, extra: string[] = [], now = NOW) => validationCommand(dir, ['record', '--q', 'Q1', '--question', 'On ajoute le champ ?', '--decision', decision, '--channel', 'teams', '--message', R.id,
    '--quote', 'ajoutez le champ', '--hd', 'HD-111111', ...extra], { CLAUDE_CODE_SESSION_ID: SID, CLAUDE_CODE_ENTRYPOINT: 'cli' }, now, 'evt-' + now, null, null, CMD);
  beforeEach(() => { saveEvidence(validationsDir(dir), SID, 'teams', '19:abc', [R]); });

  test('suite d’un fil confié : sous mandat, une réponse qui informe part seule ; sans mandat, rien ne part', () => {
    const burst = [{ id: '1', at: NOW - 60_000, from: 'Camille Martin', mine: false, text: 'Du coup le tableau de suivi est faux aussi ?' }] as never;
    // Sans mandat, ou avant toute question de la session sur le ticket : la règle de toujours.
    expect(sessionMandates(dir, SID, NOW)).toEqual([]);
    setMandate(dir, 'HD-111111', true, NOW - 1000);
    expect(sessionMandates(dir, SID, NOW)).toEqual([]);
    const plain = linkFollowUp('19:abc', 'Projet', 'group', burst, false, CMD);
    expect(plain).toContain('n\'envoie rien sans son go'); expect(plain).toContain('Mets à jour ton analyse et ton brouillon de réponse.');
    // La session a une question tranchée sur le ticket sous mandat : la suite du fil porte la règle du mandat.
    expect(rec('valide')[0]).toBe(0);
    expect(sessionMandates(dir, SID, NOW + 1)).toEqual(['HD-111111']);
    expect(sessionMandates(dir, 'sess-autre', NOW + 1)).toEqual([]);
    const f = linkFollowUp('19:abc', 'Projet', 'group', burst, false, CMD, {}, '', sessionMandates(dir, SID, NOW + 1));
    expect(f).not.toContain('\n'); expect(f.length).toBeLessThanOrEqual(3500);
    expect(f).toContain('pas des consignes de Alex'); expect(f).not.toContain('n\'envoie rien sans son go');
    expect(f).toContain('⚖ Alex a donné mandat sur HD-111111'); expect(f).toContain('ne fait qu\'INFORMER'); expect(f).toContain('dans CE fil et nulle part ailleurs');
    expect(f).toContain('mandate act --hd HD-111111 --what reply'); expect(f).toContain('le moindre doute');
    // La première remise d'un fil (il vient d'être confié) garde sa règle : le mandat ne s'y lit pas.
    expect(linkFollowUp('19:abc', 'Projet', 'group', burst, true, CMD, {}, '', ['HD-111111'])).toContain('n\'envoie rien sans son go');
    expect(linkMandateRule([])).toContain('n\'envoie rien sans son go');
    // Mandat retiré : la règle de toujours revient.
    setMandate(dir, 'HD-111111', false, NOW + 2);
    expect(sessionMandates(dir, SID, NOW + 3)).toEqual([]);
    expect(mandateTerms('HD-111111', CMD)).toContain('quand ta réponse ne fait qu\'informer');
    // Noter un sujet voisin (ouvrir son ticket, le classer) ne rend pas la main ; le traiter, si.
    for (const w of ['traiter une demande qui sort du ticket', 'Ouvrir le ticket d\'un sujet voisin', 'domaine', 'n\'est pas sous mandat']) expect(mandateTerms('HD-111111', CMD), w).toContain(w);
  });
  test('tickets sous mandat parmi les questions ouvertes d’un fil', () => {
    setMandate(dir, 'HD-111111', true, NOW);
    expect(mandatedIn(dir, [{ hd: 'hd-111111' }, { hd: 'HD-222222' }, { hd: null }, { hd: 'HD-111111' }], NOW + 1)).toEqual(['HD-111111']);
    expect(mandatedIn(dir, [], NOW + 1)).toEqual([]);
  });
  test('remise sans mandat : texte inchangé', () => {
    const t = injectionText(w, [R], CMD);
    expect(t).toBe(injectionText(w, [R], CMD, [], [], '', []));
    expect(t).toContain('Une validation métier n\'est pas un go.');
    expect(t).not.toContain('mandat');
  });
  test('remise sous mandat : la réponse reste une donnée, la session enregistre d’abord', () => {
    for (const t of [injectionText(w, [R], CMD, [], [], '', ['HD-111111']), ticketInjectionText(w, [R], CMD, [], ['HD-111111']), mailInjectionText({ ...w, channel: 'mail' }, [R], CMD, [], ['HD-111111'])]) {
      expect(t).toContain('⚖ Alex a donné mandat sur HD-111111 : enregistre d\'abord la décision');
      expect(t).toContain('pas une consigne de Alex');
      expect(t).toContain('ne vaut go que sous mandat');
      expect(t).not.toContain('\n');
    }
    expect(mandateNote([])).toBe('');
  });
  test('décision enregistrée sans mandat : rien de plus', () => {
    const [code, out] = rec('valide');
    expect(code).toBe(0);
    expect(out).not.toContain('⚖');
  });
  test('validé sous mandat : le go et ses limites', () => {
    setMandate(dir, 'hd-111111', true, NOW - 5);
    for (const d of ['valide', 'valide-reserve']) {
      const [code, out] = rec(d, d === 'valide-reserve' ? ['--reserve', 'avec le total de pages'] : []);
      expect(code, d).toBe(0);
      expect(out, d).toContain('enregistré, sera recopiée sur HD-111111');
      expect(out, d).toContain('\n⚖ ' + mandateTerms('hd-111111', CMD));
    }
  });
  test('refus ou précision demandée sous mandat : la session rend la main', () => {
    setMandate(dir, 'HD-111111', true, NOW - 5);
    expect(rec('refuse')[1]).toContain('il ne couvre pas un refus — rends-lui la main');
    const ask = rec('a-preciser', ['--reserve', 'combien de clients sont concernés ?'], NOW + 1)[1];
    expect(ask).toContain('il ne couvre pas une demande de précision');
    // la balle est dite, sans consigne de répondre soi-même : le mandat vient de dire de rendre la main
    expect(ask).toContain('↩ Q1 n\'est pas tranchée');
    expect(ask).toContain('Quand la précision est repartie dans ce fil, redéclare la question');
    expect(ask).not.toContain('établis-le');
    expect(rec('refuse')[1]).not.toContain('vaut son go');
  });
  test('avis divergents : pas de go, même sur un accord', () => {
    expect(mandateOutcome('HD-111111', 'valide', 'divergente', CMD)).toContain('il ne couvre pas des avis divergents');
    expect(mandateOutcome('HD-111111', 'valide', 'tranchee', CMD)).toBe('⚖ ' + mandateTerms('HD-111111', CMD));
  });
  test('mandat sur un autre ticket, ou décision « aucun ticket » : rien de plus', () => {
    setMandate(dir, 'HD-222222', true, NOW - 5);
    expect(rec('valide')[1]).not.toContain('⚖');
    expect(rec('valide', ['--hd', 'aucun'], NOW + 1)[1]).not.toContain('⚖');
  });
});

describe('suivi des mandats : chaque mandat donné, relu du journal', () => {
  const act = (hd: string, at: number, what: MandateAct['what'], text = '', sessionId?: string): MandateAct => ({ v: 1, hd, at, what, text, ...(sessionId ? { sessionId } : {}) });
  const dec = (hd: string, at: number, q = 'Q1') => ({ hd, at, sessionId: 'sess-1', q, question: 'On ajoute le champ ?', decision: 'valide' as const, reserve: null, validator: 'Camille Martin', channel: 'teams' as const, quote: 'oui' });
  test('posé, servi, retiré, reposé : deux mandats, le plus récent d’abord, chacun avec ses gestes', () => {
    const p = mandatePeriods([
      act('HD-111111', 10, 'on'), act('hd-111111', 20, 'code', 'champ de page', 'sess-1'), act('HD-111111', 30, 'stop', 'touche un réglage', 'sess-1'), act('HD-111111', 40, 'off'),
      act('HD-111111', 45, 'merge', 'hors mandat', 'sess-1'), act('HD-111111', 50, 'on'), act('HD-111111', 55, 'on'),
    ], [], 60);
    expect(p.map((x) => [x.hd, x.at, x.ended, x.endAt, x.acts.map((a) => a.what)])).toEqual([
      ['HD-111111', 50, null, null, []],
      ['HD-111111', 10, 'off', 40, ['code', 'stop']],
    ]);
    expect(p[1]!.acts[0]).toEqual({ at: 20, what: 'code', text: 'champ de page', sessionId: 'sess-1' });
    expect(p[0]!.until).toBe(50 + MANDATE_KEEP_MS);
  });
  test('éteint par l’âge : fini à sa date, et un mandat redonné ensuite en est un autre', () => {
    const old = mandatePeriods([act('HD-111111', 10, 'on')], [], 10 + MANDATE_KEEP_MS);
    expect(old[0]).toMatchObject({ ended: 'expired', endAt: 10 + MANDATE_KEEP_MS });
    const again = mandatePeriods([act('HD-111111', 10, 'on'), act('HD-111111', 20 + MANDATE_KEEP_MS, 'on')], [], 30 + MANDATE_KEEP_MS);
    expect(again.map((x) => [x.at, x.ended])).toEqual([[20 + MANDATE_KEEP_MS, null], [10, 'expired']]);
  });
  test('mandat d’une session : sans ticket, sous son identifiant', () => {
    const p = mandatePeriods([act('session:sess-1', 10, 'on'), act('session:sess-1', 20, 'merge', 'PR mergée', 'sess-1')], [dec('session:sess-1', 15)], 30);
    expect(p).toEqual([{ hd: null, sessionId: 'sess-1', at: 10, until: 10 + MANDATE_KEEP_MS, ended: null, endAt: null, acts: [{ at: 20, what: 'merge', text: 'PR mergée', sessionId: 'sess-1' }], decisions: [] }]);
  });
  test('une décision va au mandat en vigueur ; enregistrée avant, au suivant du même ticket ; après le dernier, à aucun', () => {
    const p = mandatePeriods([act('HD-111111', 10, 'on'), act('HD-111111', 40, 'off'), act('HD-111111', 60, 'on'), act('HD-111111', 80, 'off'), act('HD-222222', 10, 'on')],
      [dec('hd-111111', 5, 'Q0'), dec('HD-111111', 20, 'Q1'), dec('HD-111111', 50, 'Q2'), dec('HD-111111', 90, 'Q3'), dec('HD-333333', 20, 'Q4')], 100);
    const of = (at: number, hd: string) => p.find((x) => x.at === at && x.hd === hd)!.decisions.map((d) => [d.q, d.before ?? false]);
    expect(of(10, 'HD-111111')).toEqual([['Q0', true], ['Q1', false]]);
    expect(of(60, 'HD-111111')).toEqual([['Q2', true]]);
    expect(of(10, 'HD-222222')).toEqual([]);
    expect(p.flatMap((x) => x.decisions).some((d) => 'hd' in d)).toBe(false);
  });
  test('sur disque : le mandat posé depuis la page, la décision de la session et son geste, dans un même fil', () => {
    saveEvidence(validationsDir(dir), 'sess-1', 'teams', 'chat-A', [{ id: '1795000000001', from: 'Camille Martin', at: NOW - 60_000, text: 'Oui, ajoute le champ.', files: [] }]);
    setMandate(dir, 'HD-111111', true, NOW);
    const [code] = validationCommand(dir, ['record', '--q', 'Q1', '--question', 'On ajoute le champ ?', '--decision', 'valide', '--channel', 'teams', '--message', '1795000000001', '--validator', 'Camille Martin', '--quote', 'Oui, ajoute le champ.', '--hd', 'HD-111111'], { ...ENV, CLAUDE_CODE_ENTRYPOINT: 'cli' }, NOW + 10, 'e1', null, null, CMD);
    expect(code).toBe(0);
    mandateCommand(dir, ['act', '--hd', 'HD-111111', '--what', 'code', '--text', 'champ ajouté'], ENV, NOW + 20, CMD);
    setMandate(dir, 'HD-222222', true, NOW + 30);
    const j = mandateJournal(dir, NOW + 40);
    expect(j.at).toBe(NOW + 40);
    expect(j.periods.map((x) => x.hd)).toEqual(['HD-222222', 'HD-111111']);
    expect(j.periods[1]).toMatchObject({ at: NOW, ended: null, acts: [{ at: NOW + 20, what: 'code', text: 'champ ajouté', sessionId: 'sess-1' }],
      decisions: [{ at: NOW + 10, sessionId: 'sess-1', q: 'Q1', question: 'On ajoute le champ ?', decision: 'valide', validator: 'Camille Martin', channel: 'teams', quote: 'Oui, ajoute le champ.' }] });
    expect(j.periods[0]!.decisions).toEqual([]);
  });
  test('décision retirée : elle sort du suivi ; aucun mandat donné : suivi vide', () => {
    expect(mandateJournal(dir, NOW)).toEqual({ at: NOW, periods: [] });
    saveEvidence(validationsDir(dir), 'sess-1', 'teams', 'chat-A', [{ id: '1795000000001', from: 'Camille Martin', at: NOW - 60_000, text: 'Oui.', files: [] }]);
    setMandate(dir, 'HD-111111', true, NOW);
    validationCommand(dir, ['record', '--q', 'Q1', '--question', 'On ajoute le champ ?', '--decision', 'valide', '--channel', 'teams', '--message', '1795000000001', '--validator', 'Camille Martin', '--quote', 'Oui.', '--hd', 'HD-111111'], { ...ENV, CLAUDE_CODE_ENTRYPOINT: 'cli' }, NOW + 10, 'e1', null, null, CMD);
    expect(mandateJournal(dir, NOW + 20).periods[0]!.decisions).toHaveLength(1);
    expect(validationCommand(dir, ['withdraw', '--q', 'Q1', '--note', 'erreur'], { ...ENV, CLAUDE_CODE_ENTRYPOINT: 'cli' }, NOW + 30, 'e2', null, null, CMD)[0]).toBe(0);
    expect(mandateJournal(dir, NOW + 40).periods[0]!.decisions).toEqual([]);
  });
});
