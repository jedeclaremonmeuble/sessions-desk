// Questions posées DANS l'outil de tickets (`validation expect --desk`) : la question n'y arrive qu'après le délai,
// peut être retenue avant, et sa réponse (des boutons, là-bas) est lue, inscrite puis remise à la session.
// Dossiers temporaires, commandes du poste simulées, aucun appel réseau.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import {
  answersPerson, defaultCalendar, foldValidations, holdToolQuestion, saveWait, loadValEvents, loadWaits, normAnswers, parseOptions, parseToolAnswers, runStateExports, runToolAnswers,
  setOwner, toolAnswerText, validationCommand, validationsDir, type DeskSetup, type ExportExec, type Wait,
} from '../src/teams-watcher.ts';

setOwner('Alex');
const SID = 'sess-1', PAT = 'TCK-(\\d+)';
// Un mardi à 10 h, heure de Paris.
const NOW = Date.UTC(2026, 10, 17, 9, 0, 0), MIN = 60_000;
const ANSWERS = { command: ['tool', 'answers'], people: [{ login: 'cma', name: 'Camille Martin' }, { login: 'dpe', name: 'Dominique Petit' }], delayMs: 10 * MIN, alertCommand: ['tool', 'alert'] };
const cfg = { command: [], ticketPattern: PAT, stateCommand: ['tool', 'sync'], answers: ANSWERS };
const desk = (more: Partial<DeskSetup> = {}): DeskSetup => ({ answers: normAnswers(ANSWERS), state: true, holdWeekend: true, calendar: defaultCalendar, ...more });
const env = { CLAUDE_CODE_SESSION_ID: SID, CLAUDE_CODE_ENTRYPOINT: 'cli' };
const TW = { command: ['tool', 'notes'], ticketPattern: PAT, everyMinutes: 10, tools: [] };

let dir = '';
beforeEach(() => { dir = join(mkdtempSync(join(tmpdir(), 'sd-tool-')), 'teams-waits'); });
afterEach(() => { rmSync(join(dir, '..'), { recursive: true, force: true }); });

const expectDesk = (at: number, evt: string, more: string[] = [], d: DeskSetup | null = desk(), tw: typeof TW | null = null) =>
  validationCommand(dir, ['expect', '--desk', '--q', 'Q1', '--question', 'On sort le client des salves ?', '--to', 'Camille Martin', '--hd', 'TCK-111111', ...more], env, at, evt, tw, PAT, 'node tw.ts', d);
/** Les commandes du poste : la poussée d'état garde ses documents, l'alerte ses clés, la lecture rend `answers`. */
const tool = (answers: unknown[] = []) => {
  const docs: Record<string, unknown>[] = [], alerts: string[][] = []; let reads = 0;
  const exec: ExportExec = (a) => {
    if (a[1] === 'sync') { docs.push(JSON.parse(readFileSync(a[3]!, 'utf8')) as Record<string, unknown>); return { code: 0, out: 'POSTED\n' }; }
    if (a[1] === 'alert') { alerts.push(a.slice(2)); return { code: 0, out: 'POSTED\n' }; }
    reads++; return { code: 0, out: JSON.stringify(answers) };
  };
  return { docs, alerts, exec, reads: () => reads };
};
const items = (now: number) => foldValidations(loadValEvents(validationsDir(dir), SID), loadWaits(dir), now).items;

describe('réglage (pur)', () => {
  test('sans commande ou sans personne : éteint', () => {
    expect(normAnswers(undefined)).toBeNull();
    expect(normAnswers({ command: ['tool'], people: [] })).toBeNull();
    expect(normAnswers({ command: [], people: ANSWERS.people })).toBeNull();
    expect(normAnswers({ command: ['tool'], people: [{ login: 'pas un identifiant !', name: 'Camille Martin' }] })).toBeNull();
    expect(normAnswers({ command: ['tool'], people: [{ login: 'cma', name: 'Camille Martin' }] })).toEqual({ command: ['tool'], people: [{ login: 'cma', name: 'Camille Martin' }], delayMs: 600_000, alertCommand: [] });
  });
  test('la personne se reconnaît à son nom, à son prénom seul s’il n’y en a qu’une, ou à son identifiant', () => {
    const ac = normAnswers(ANSWERS)!;
    expect(answersPerson(ac, 'camille MARTIN')).toMatchObject({ login: 'cma' });
    expect(answersPerson(ac, 'Dominique')).toMatchObject({ login: 'dpe' });
    expect(answersPerson(ac, 'DPE')).toMatchObject({ name: 'Dominique Petit' });
    expect(answersPerson(ac, 'Sacha Durand')).toBeNull();
  });
  test('options : deux à huit, sans doublon', () => {
    expect(parseOptions(undefined)).toEqual([]);
    expect(parseOptions(' 30 jours |  90   jours | 30 jours ')).toEqual(['30 jours', '90 jours']);
    expect(parseOptions('une seule')).toMatchObject({ error: expect.stringContaining('au moins deux') });
    expect(parseOptions('1|2|3|4|5|6|7|8|9')).toMatchObject({ error: expect.stringContaining('huit') });
  });
  test('réponses de l’outil : seules les lignes lisibles sont gardées', () => {
    const ok = { ticket: 'TCK-111111', key: 'x1', sessionId: SID, decision: 'valide-reserve', reserve: 'pas avant lundi', option: null, validator: 'Camille MARTIN', validatorLogin: 'cma', answeredAt: NOW };
    expect(parseToolAnswers(JSON.stringify([ok, { ...ok, decision: 'peut-être' }, { ...ok, key: 'pas une clé !' }, { ...ok, answeredAt: 0 }, null]))).toEqual([ok]);
    expect(parseToolAnswers('avertissement du poste\n[]')).toEqual([]);
    expect(parseToolAnswers('refusé')).toMatchObject({ error: 'refusé' });
  });
});

describe('poser une question dans l’outil', () => {
  test('refusé sans réglage, sans ticket, ou pour quelqu’un qui n’y répond pas', () => {
    expect(expectDesk(NOW, 'x1', [], null)).toEqual([1, expect.stringContaining('ne pose pas de question dans l\'outil')]);
    expect(expectDesk(NOW, 'x1', [], desk({ state: false }))[0]).toBe(1);
    expect(expectDesk(NOW, 'x1', ['--hd', 'aucun'])).toEqual([1, expect.stringContaining('doit nommer son ticket')]);
    expect(expectDesk(NOW, 'x1', ['--to', 'Sacha Durand'])).toEqual([1, expect.stringContaining('Sacha Durand ne répond pas dans l\'outil')]);
    expect(expectDesk(NOW, 'x1', ['--options', 'seule'])).toEqual([1, expect.stringContaining('au moins deux')]);
    expect(loadValEvents(validationsDir(dir), SID)).toEqual([]);
  });
  test('déclarée : visible après le délai ; la poussée attend cette heure, puis prévient une fois', () => {
    const [code, out] = expectDesk(NOW, 'x1');
    expect(code).toBe(0);
    expect(out).toContain('POSÉE DANS L\'OUTIL à Camille Martin, sur TCK-111111');
    expect(out).toContain('si Alex ne la retient pas');
    expect(items(NOW)[0]).toMatchObject({ q: 'Q1', state: 'attendue', to: 'Camille Martin', hd: 'TCK-111111', tool: { dueAt: NOW + 10 * MIN } });
    const t = tool();
    expect(runStateExports(dir, cfg, NOW + 9 * MIN, false, t.exec).posted).toBe(0);
    expect(t.docs).toHaveLength(0);
    expect(runStateExports(dir, cfg, NOW + 10 * MIN, false, t.exec).posted).toBe(1);
    expect(t.docs[0]).toMatchObject({ key: 'x1', ticket: 'TCK-111111', state: 'attendue', answerable: true, toLogins: ['cma'], tos: ['Camille Martin'] });
    expect(t.docs[0]).not.toHaveProperty('options');
    expect(t.alerts).toEqual([['111111', '--keys', 'x1']]);
    runStateExports(dir, cfg, NOW + 12 * MIN, false, t.exec);
    expect(t.docs).toHaveLength(1);
    expect(t.alerts).toHaveLength(1);
  });
  test('une série sur le même ticket arrive ensemble : une seule alerte, les options suivent', () => {
    expectDesk(NOW, 'x1');
    expect(validationCommand(dir, ['expect', '--desk', '--q', 'Q2', '--question', 'Quel délai avant de le rappeler ?', '--to', 'cma', '--hd', 'TCK-111111', '--options', '30 jours | 90 jours'], env, NOW + 3 * MIN, 'x2', null, PAT, 'node tw.ts', desk())[0]).toBe(0);
    expect(items(NOW + 3 * MIN).map((i) => i.tool?.dueAt)).toEqual([NOW + 10 * MIN, NOW + 10 * MIN]);
    const t = tool();
    runStateExports(dir, cfg, NOW + 10 * MIN, false, t.exec);
    expect(t.docs.map((d) => d.key)).toEqual(['x1', 'x2']);
    expect(t.docs[1]).toMatchObject({ answerable: true, options: ['30 jours', '90 jours'], to: 'Camille Martin' });
    expect(t.alerts).toEqual([['111111', '--keys', 'x1,x2']]);
  });
  test('alerte refusée : redemandée à la passe suivante, sans repousser la question', () => {
    expectDesk(NOW, 'x1');
    const t = tool(); let fail = true;
    const exec: ExportExec = (a) => (a[1] === 'alert' && fail ? { code: 1, out: 'file injoignable' } : t.exec(a));
    expect(runStateExports(dir, cfg, NOW + 10 * MIN, false, exec).errors).toEqual(['alerte TCK-111111 : file injoignable']);
    fail = false;
    expect(runStateExports(dir, cfg, NOW + 12 * MIN, false, exec).errors).toEqual([]);
    expect(t.docs).toHaveLength(1);
    expect(t.alerts).toHaveLength(1);
  });
  test('reposée sans réponse : une seconde alerte, une seule, pas avant son heure', () => {
    expectDesk(NOW, 'x1');
    const t = tool();
    runStateExports(dir, cfg, NOW + 10 * MIN, false, t.exec);
    expectDesk(NOW + 60 * MIN, 'x2', ['--question', 'On sort le client des salves, dès ce soir ?']);
    runStateExports(dir, cfg, NOW + 61 * MIN, false, t.exec);
    expect(t.docs[1]).toMatchObject({ key: 'x1', state: 'attendue', askedAt: NOW + 60 * MIN });
    expect(t.alerts).toHaveLength(1);
    runStateExports(dir, cfg, NOW + 70 * MIN, false, t.exec);
    runStateExports(dir, cfg, NOW + 72 * MIN, false, t.exec);
    expect(t.docs).toHaveLength(2);
    expect(t.alerts).toEqual([['111111', '--keys', 'x1'], ['111111', '--keys', 'x1']]);
  });
  test('reposée pendant une panne de la poussée, ou après un état d’avant ce champ : l’alerte n’est pas perdue', () => {
    expectDesk(NOW, 'x1');
    const t = tool(); let fail = false;
    const exec: ExportExec = (a) => (a[1] === 'sync' && fail ? { code: 1, out: 'outil injoignable' } : t.exec(a));
    runStateExports(dir, cfg, NOW + 10 * MIN, false, exec);
    const file = join(validationsDir(dir), `${SID}.state.json`), st = JSON.parse(readFileSync(file, 'utf8')) as Record<string, Record<string, unknown>>;
    delete st.x1!.asked; writeFileSync(file, JSON.stringify(st));
    expectDesk(NOW + 60 * MIN, 'x2');
    fail = true; runStateExports(dir, cfg, NOW + 70 * MIN, false, exec);
    expect(t.alerts).toHaveLength(1);
    fail = false; runStateExports(dir, cfg, NOW + 90 * MIN, false, exec);
    expect(t.alerts).toHaveLength(2);
  });
  test('reposée le week-end : l’alerte attend le lundi, sans se périmer', () => {
    expectDesk(NOW, 'x1');
    const t = tool(), sat = Date.UTC(2026, 11, 12, 10, 0, 0), mon = Date.UTC(2026, 11, 14, 8, 0, 0);
    runStateExports(dir, cfg, NOW + 10 * MIN, false, t.exec);
    expectDesk(sat, 'x2');
    runStateExports(dir, cfg, sat + MIN, false, t.exec);
    expect(t.alerts).toHaveLength(1);
    runStateExports(dir, cfg, mon, false, t.exec);
    expect(t.alerts).toHaveLength(2);
  });
  test('une question longue part en entier ; au-delà de 2 000 caractères elle est coupée', () => {
    const long = 'On sort le client des salves ? ' + 'a'.repeat(1500);
    expectDesk(NOW, 'x1', ['--question', long]);
    expectDesk(NOW, 'x2', ['--q', 'Q2', '--question', 'b'.repeat(2500)]);
    const t = tool();
    runStateExports(dir, cfg, NOW + 10 * MIN, false, t.exec);
    expect(t.docs[0]!.question).toBe(long);
    expect(t.docs[1]!.question).toHaveLength(2000);
  });
  test('le week-end, rien n’est posé : la question attend le lundi', () => {
    const sat = Date.UTC(2026, 11, 12, 10, 0, 0);
    const [, out] = expectDesk(sat, 'x1');
    expect(out).toContain('elle attend le lundi');
    expect(new Date(items(sat)[0]!.tool!.dueAt).toISOString()).toBe('2026-12-14T08:00:00.000Z');
    expectDesk(sat, 'x2', ['--q', 'Q2'], desk({ holdWeekend: false }));
    expect(items(sat)[1]!.tool!.dueAt).toBe(items(sat)[0]!.tool!.dueAt);   // même série : même heure
  });
  test('une note écrite sur le ticket reste lue : une attente s’y ouvre quand les tickets sont surveillés', () => {
    expectDesk(NOW, 'x1', [], desk(), TW);
    expect(loadWaits(dir)).toMatchObject([{ sessionId: SID, channel: 'ticket', chatId: 'ticket:111111', status: 'open' }]);
    expect(items(NOW)[0]).toMatchObject({ chatId: 'ticket:111111' });
  });
});

describe('retenir depuis la page', () => {
  test('retenir la question de l’outil laisse le ticket lu pour une question d’un fil qui le nomme', () => {
    expectDesk(NOW, 'x1', [], desk(), TW);
    // Q2 part dans un fil Teams, juste avant d'être déclarée
    saveWait(dir, { v: 1, sessionId: SID, chatId: '19:fil@thread.v2', messageId: 'm2', sentAt: NOW + MIN, excerpt: 'Et les anciens clients ?', cwd: null, status: 'open' });
    validationCommand(dir, ['expect', '--q', 'Q2', '--question', 'Et les anciens clients ?', '--to', 'Camille Martin', '--hd', 'TCK-111111'], env, NOW + MIN, 'x2', TW, PAT, 'node tw.ts', desk());
    expect(holdToolQuestion(dir, SID, 'Q1', NOW + 5 * MIN, 'h1')).toBeNull();
    expect(loadWaits(dir).filter((w) => w.channel === 'ticket' && w.status === 'open')).toHaveLength(1);
  });
  test('avant l’heure : la question est retirée et ne sera jamais posée', () => {
    expectDesk(NOW, 'x1', [], desk(), TW);
    expect(holdToolQuestion(dir, SID, 'Q1', NOW + 5 * MIN, 'h1')).toBeNull();
    expect(items(NOW + 5 * MIN)[0]).toMatchObject({ withdrawn: true, state: 'retiree' });
    expect(loadWaits(dir)[0]).toMatchObject({ status: 'dismissed' });
    const t = tool();
    expect(runStateExports(dir, cfg, NOW + 20 * MIN, false, t.exec).posted).toBe(0);
    expect(t.alerts).toEqual([]);
  });
  test('trop tard, ou pas une question de l’outil : refusé', () => {
    expectDesk(NOW, 'x1');
    expect(holdToolQuestion(dir, SID, 'Q1', NOW + 10 * MIN, 'h1')).toContain('trop tard');
    expect(holdToolQuestion(dir, SID, 'Q9', NOW, 'h2')).toContain('n\'est pas posée dans l\'outil');
    validationCommand(dir, ['expect', '--q', 'Q3', '--question', 'Autre ?', '--to', 'Camille Martin', '--hd', 'TCK-111111'], env, NOW, 'x3', null, PAT);
    expect(holdToolQuestion(dir, SID, 'Q3', NOW, 'h3')).toContain('n\'est pas posée dans l\'outil');
  });
});

describe('réponse donnée dans l’outil', () => {
  const answer = (more: Record<string, unknown> = {}) => ({ ticket: 'TCK-111111', key: 'x1', sessionId: SID, decision: 'valide-reserve', reserve: 'pas avant lundi', option: null, validator: 'Camille MARTIN', validatorLogin: 'cma', answeredAt: NOW + 30 * MIN, ...more });
  const deliverer = (ok = true) => { const texts: string[] = []; return { texts, deliver: async (w: Wait, text: string) => { texts.push(text); return ok ? { w, ok: true } : { w: { ...w, lastError: 'session busy' }, ok: false }; } }; };
  const pass = (t: ReturnType<typeof tool>, d: ReturnType<typeof deliverer>, now: number, id = 'a1') => runToolAnswers(dir, normAnswers(ANSWERS)!, d.deliver, { dryRun: false, now, exec: t.exec, newId: () => id, selfCmd: 'node tw.ts' });

  test('rien de posé dans l’outil : la commande n’est pas lancée', async () => {
    validationCommand(dir, ['expect', '--q', 'Q1', '--question', 'Autre ?', '--to', 'Camille Martin', '--hd', 'TCK-111111'], env, NOW, 'x1', null, PAT);
    const t = tool([answer()]);
    expect(await pass(t, deliverer(), NOW + MIN)).toMatchObject({ read: 0, recorded: 0 });
    expect(t.reads()).toBe(0);
  });
  test('inscrite une fois, remise à la session, puis accusée par la poussée', async () => {
    expectDesk(NOW, 'x1', [], desk(), TW);
    const t = tool([answer()]), d = deliverer();
    runStateExports(dir, cfg, NOW + 10 * MIN, false, t.exec);
    expect(await pass(t, d, NOW + 31 * MIN)).toMatchObject({ read: 1, recorded: 1, delivered: 1, errors: [] });
    expect(items(NOW + 31 * MIN)[0]).toMatchObject({ state: 'tranchee', decision: 'valide-reserve', reserve: 'pas avant lundi', validator: 'Camille Martin', channel: 'tool', hd: 'TCK-111111' });
    expect(d.texts[0]).toContain('Réponse de Camille Martin dans l\'outil de tickets');
    expect(d.texts[0]).toContain('validé sous réserve — sa réserve : « pas avant lundi »');
    expect(d.texts[0]).toContain('DÉJÀ enregistrée');
    expect(d.texts[0]).toContain('n\'est pas un go');
    // plus aucune question ouverte sur ce ticket : son attente est fermée
    expect(loadWaits(dir)[0]).toMatchObject({ status: 'dismissed' });
    runStateExports(dir, cfg, NOW + 31 * MIN, false, t.exec);
    expect(t.docs[1]).toMatchObject({ key: 'x1', state: 'tranchee', decision: 'valide-reserve', channel: 'tool', validator: 'Camille Martin', answerAck: NOW + 30 * MIN, answerable: true });
    // tranchée : plus rien n'est attendu de l'outil, la commande n'est plus lancée
    const reads = t.reads();
    expect(await pass(t, d, NOW + 33 * MIN, 'a2')).toMatchObject({ read: 0, recorded: 0, delivered: 0 });
    expect(t.reads()).toBe(reads);
    expect(d.texts).toHaveLength(1);
    expect(loadValEvents(validationsDir(dir), SID).filter((e) => e.kind === 'answer')).toHaveLength(1);
  });
  test('session occupée : la réponse est inscrite tout de suite, et remise quand elle se libère', async () => {
    expectDesk(NOW, 'x1');
    const t = tool([answer()]), busy = deliverer(false), free = deliverer();
    expect(await pass(t, busy, NOW + 31 * MIN)).toMatchObject({ recorded: 1, delivered: 0 });
    expect(items(NOW + 31 * MIN)[0]).toMatchObject({ state: 'tranchee' });
    // l'outil a reçu l'accusé entre-temps et ne la rend plus : elle reste due à la session
    expect(await runToolAnswers(dir, normAnswers(ANSWERS)!, free.deliver, { dryRun: false, now: NOW + 33 * MIN, exec: tool([]).exec, selfCmd: 'node tw.ts' })).toMatchObject({ recorded: 0, delivered: 1 });
    expect(free.texts[0]).toContain('pas avant lundi');
  });
  test('une réponse déjà inscrite et redite par l’outil (accusé pas encore reçu) : rien de plus', async () => {
    expectDesk(NOW, 'x1');
    validationCommand(dir, ['expect', '--desk', '--q', 'Q2', '--question', 'Et les anciens clients ?', '--to', 'cma', '--hd', 'TCK-111111'], env, NOW, 'x2', null, PAT, 'node tw.ts', desk());
    const t = tool([answer()]), d = deliverer();
    await pass(t, d, NOW + 31 * MIN);
    expect(await pass(t, d, NOW + 33 * MIN, 'a2')).toMatchObject({ read: 1, recorded: 0, delivered: 0 });
    expect(loadValEvents(validationsDir(dir), SID).filter((e) => e.kind === 'answer')).toHaveLength(1);
    expect(d.texts).toHaveLength(1);
  });
  test('une option choisie', async () => {
    expectDesk(NOW, 'x1', ['--options', '30 jours | 90 jours']);
    const d = deliverer();
    await pass(tool([answer({ decision: 'valide', reserve: null, option: '90 jours' })]), d, NOW + 31 * MIN);
    expect(items(NOW + 31 * MIN)[0]).toMatchObject({ state: 'tranchee', decision: 'valide', option: '90 jours', channel: 'tool' });
    expect(d.texts[0]).toContain('option choisie : « 90 jours »');
  });
  test('« à préciser » rend la balle à la session ; reposée, la question attend de nouveau sa réponse dans l’outil', async () => {
    expectDesk(NOW, 'x1');
    const d = deliverer(), t = tool([answer({ decision: 'a-preciser', reserve: 'pour quels clients ?' })]);
    runStateExports(dir, cfg, NOW + 10 * MIN, false, t.exec);
    await pass(t, d, NOW + 31 * MIN);
    expect(items(NOW + 31 * MIN)[0]).toMatchObject({ state: 'a-preciser', ball: 'ours', reserve: 'pour quels clients ?' });
    expect(d.texts[0]).toContain('validation expect --desk --q Q1');
    expectDesk(NOW + 50 * MIN, 'x9');
    expect(items(NOW + 50 * MIN)[0]).toMatchObject({ state: 'a-preciser', ball: 'theirs' });
    runStateExports(dir, cfg, NOW + 51 * MIN, false, t.exec);
    expect(t.docs.at(-1)).toMatchObject({ key: 'x1', state: 'a-preciser', ball: 'theirs', answerable: true, answerAck: NOW + 30 * MIN });
    // la question revient à la personne : elle en est prévenue de nouveau, une fois
    runStateExports(dir, cfg, NOW + 70 * MIN, false, t.exec); runStateExports(dir, cfg, NOW + 72 * MIN, false, t.exec);
    expect(t.alerts).toHaveLength(2);
    // sa seconde réponse, après la précision
    const t2 = tool([answer({ decision: 'valide', reserve: null, answeredAt: NOW + 70 * MIN })]);
    expect(await pass(t2, d, NOW + 71 * MIN, 'a2')).toMatchObject({ recorded: 1, delivered: 1 });
    expect(items(NOW + 71 * MIN)[0]).toMatchObject({ state: 'tranchee', decision: 'valide' });
    runStateExports(dir, cfg, NOW + 71 * MIN, false, t2.exec);
    expect(t2.docs.at(-1)).toMatchObject({ state: 'tranchee', answerAck: NOW + 70 * MIN });
  });
  test('réponse à la question d’un autre poste, ou commande en échec : rien n’est inscrit', async () => {
    expectDesk(NOW, 'x1');
    expect(await pass(tool([answer({ key: 'ailleurs' })]), deliverer(), NOW + 31 * MIN)).toMatchObject({ read: 1, recorded: 0, delivered: 0 });
    const r = await runToolAnswers(dir, normAnswers(ANSWERS)!, deliverer().deliver, { dryRun: false, now: NOW + 32 * MIN, exec: () => ({ code: 1, out: 'outil injoignable' }) });
    expect(r).toMatchObject({ recorded: 0, errors: ['réponses de l\'outil : outil injoignable'] });
    expect(items(NOW + 32 * MIN)[0]).toMatchObject({ state: 'attendue' });
  });
  test('texte remis : sous mandat, la ligne du mandat remplace « pas un go »', () => {
    const txt = toolAnswerText({ q: 'Q1', question: 'On sort ?', hd: 'TCK-111111' }, { decision: 'valide', reserve: null, option: null, validator: 'Camille Martin', answeredAt: NOW }, 'node tw.ts', '⚖ Mandat de Alex.');
    expect(txt).toContain('⚖ Mandat de Alex.');
    expect(txt).not.toContain('n\'est pas un go');
  });
});
