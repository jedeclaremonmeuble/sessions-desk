// Questions mises de côté par « Chat about this » : relues dans le transcript (parked.ts), gardées par la page.
import { mkdtempSync, readFileSync, rmSync, writeFileSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { askedFromLines, parkedFromLines, parkedQuestions, transcriptQuestions, withContinue } from '../src/parked.ts';
import { PAGE_DIR } from './helpers.ts';
import { pageSource } from './page-source.ts';

const ask = (id: string, questions: unknown[]): string => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'AskUserQuestion', input: { questions } }] } });
const result = (id: string, text: string, err = true): string => JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: err, content: text }] } });
const said = (text: string, extra: Record<string, unknown> = {}): string => JSON.stringify({ type: 'user', message: { content: text }, ...extra });
const claude = (text: string): string => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text }] } });
const CLARIFY = 'The user doesn\'t want to proceed with this tool use. To tell you how to proceed, the user said:\nThe user wants to clarify these questions.\n    Questions asked:\n- "Quelle reprise ?"\n  (No answer provided)';
const Q = [
  { question: 'Quelle reprise après une coupure ?', header: 'Reprise', multiSelect: false, options: [{ label: 'Native (Recommandé)', description: 'Le plus petit changement.' }, { label: 'Rouvrir un flux', description: 'Même coût, plus de code.' }] },
  { question: 'Quel diagnostic ?', header: 'Diagnostic', multiSelect: true, options: [{ label: 'Journal complet', description: '' }] },
];

describe('questions mises de côté', () => {
  test('« Chat about this » : les questions et leurs options restent lisibles', () => {
    const p = parkedFromLines([said('cadre le sujet'), ask('toolu_1', Q), result('toolu_1', CLARIFY), claude('Que veux-tu préciser ?')]);
    expect(p).toEqual({ id: 'toolu_1', replies: 0, questions: [
      { header: 'Reprise', question: 'Quelle reprise après une coupure ?', multi: false, options: [{ label: 'Native (Recommandé)', description: 'Le plus petit changement.' }, { label: 'Rouvrir un flux', description: 'Même coût, plus de code.' }] },
      { header: 'Diagnostic', question: 'Quel diagnostic ?', multi: true, options: [{ label: 'Journal complet', description: '' }] },
    ] });
  });
  test('chaque message de la personne est compté, pas les messages injectés ni les commandes', () => {
    const p = parkedFromLines([ask('toolu_1', Q), result('toolu_1', CLARIFY), said('combien coûte la native ?'), claude('2,7 c$/min'),
      said('fin de tâche', { origin: { kind: 'task-notification' } }), said('<command-name>/compact</command-name>'), said('note', { isMeta: true }),
      JSON.stringify({ type: 'user', message: { content: [{ type: 'text', text: 'et avec une image' }, { type: 'image' }] } })]);
    expect(p?.replies).toBe(2);
  });
  test('un message pris en cours de tour (pièce « queued_command ») est une réponse, pas une fin de tâche de fond', () => {
    const taken = (kind: string): string => JSON.stringify({ type: 'attachment', attachment: { type: 'queued_command', prompt: 'et la reprise ?', origin: { kind } } });
    expect(parkedFromLines([ask('toolu_1', Q), result('toolu_1', CLARIFY), taken('human'), taken('task-notification')])?.replies).toBe(1);
    expect(parkedFromLines([taken('human'), ask('toolu_1', Q), result('toolu_1', CLARIFY)])?.replies).toBe(0);
  });
  test('une réponse donnée, un refus ordinaire ou un dialogue encore ouvert ne mettent rien de côté', () => {
    expect(parkedFromLines([ask('toolu_1', Q), result('toolu_1', 'User has answered your questions: …', false)])).toBeNull();
    expect(parkedFromLines([ask('toolu_1', Q), result('toolu_1', 'The user doesn\'t want to proceed with this tool use.')])).toBeNull();
    expect(parkedFromLines([ask('toolu_1', Q)])).toBeNull();
    expect(parkedFromLines([result('toolu_1', CLARIFY)])).toBeNull();   // l'appel est sorti de la fenêtre lue
  });
  test('une nouvelle question remplace celles mises de côté', () => {
    expect(parkedFromLines([ask('toolu_1', Q), result('toolu_1', CLARIFY), said('précision'), ask('toolu_2', Q)])).toBeNull();
    expect(parkedFromLines([ask('toolu_1', Q), result('toolu_1', CLARIFY), ask('toolu_2', [Q[1]]), result('toolu_2', CLARIFY)])?.questions.map((q) => q.header)).toEqual(['Diagnostic']);
  });
  test('sous-agents, lignes illisibles et entrées mal formées sont ignorés', () => {
    const side = JSON.stringify({ ...JSON.parse(ask('toolu_9', Q)), isSidechain: true });
    expect(parkedFromLines(['{pas du json "user"', side, result('toolu_9', CLARIFY), ask('toolu_1', [{ question: '' }, 7, { question: 'Seule ?', options: [{ label: '' }, null] }]), result('toolu_1', CLARIFY)]))
      .toEqual({ id: 'toolu_1', replies: 0, questions: [{ header: '', question: 'Seule ?', multi: false, options: [] }] });
  });
  test('question encore sans réponse : son texte entier, tant que la réponse manque', () => {
    const long = 'Approuvez-vous ?\n' + 'x'.repeat(5000);
    expect(askedFromLines([said('cadre'), ask('toolu_1', [{ ...Q[0], question: long }])])?.questions[0]).toEqual({ header: 'Reprise', question: long, multi: false, options: [{ label: 'Native (Recommandé)', description: 'Le plus petit changement.' }, { label: 'Rouvrir un flux', description: 'Même coût, plus de code.' }] });
    expect(askedFromLines([ask('toolu_1', Q), ask('toolu_2', [Q[1]])])?.id).toBe('toolu_2');
    expect(askedFromLines([ask('toolu_1', Q), result('toolu_1', 'User has answered your questions: …', false)])).toBeNull();
    expect(askedFromLines([ask('toolu_1', Q), result('toolu_1', CLARIFY)])).toBeNull();
    expect(askedFromLines([ask('toolu_1', [{ question: '' }])])).toBeNull();
  });
  test('lecture du fichier : la question en cours puis, mise de côté, la même', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sd-asked-')); const f = join(dir, 't.jsonl');
    try {
      expect(transcriptQuestions(f)).toEqual({ parked: null, asked: null });
      writeFileSync(f, ask('toolu_1', Q) + '\n');
      expect(transcriptQuestions(f).asked?.questions.map((q) => q.header)).toEqual(['Reprise', 'Diagnostic']);
      appendFileSync(f, result('toolu_1', CLARIFY) + '\n');
      expect(transcriptQuestions(f).asked).toBeNull(); expect(transcriptQuestions(f).parked?.id).toBe('toolu_1');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  test('lecture du fichier : relue quand il grossit, null s\'il manque', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sd-parked-')); const f = join(dir, 't.jsonl');
    try {
      expect(parkedQuestions(f)).toBeNull();
      writeFileSync(f, [ask('toolu_1', Q), result('toolu_1', CLARIFY)].join('\n') + '\n');
      expect(parkedQuestions(f)?.replies).toBe(0);
      appendFileSync(f, said('une précision') + '\n');
      expect(parkedQuestions(f)?.replies).toBe(1);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('page', () => {
  const js = pageSource().replace(/\r\n/g, '\n');
  test('cliquer une option la recopie dans la réponse, à la suite de ce qui est déjà écrit', () => {
    const m = /\nfunction parkedPick\(v, q, n, o\) \{[\s\S]*?\n\}\n/.exec(js);
    expect(m).not.toBeNull();
    const pick = new Function('T', `${m![0]}; return parkedPick;`)((fr: string) => fr) as (v: string, q: unknown, n: number, o: unknown) => string;
    expect(pick('', { header: 'Reprise' }, 1, { label: 'Native' })).toBe('Reprise : Native');
    expect(pick('déjà écrit\n\n', { header: '' }, 2, { label: 'Journal complet' })).toBe('déjà écrit\nQuestion 2 : Journal complet');
  });
  test('une option se montre sous le repère que son libellé porte déjà, la recommandation à part', () => {
    const m = /\nfunction parkedOption\(label, j\) \{[\s\S]*?\n\}\n/.exec(js);
    expect(m).not.toBeNull();
    const opt = new Function(`${m![0]}; return parkedOption;`)() as (label: unknown, j: number) => { mark: string; text: string; rec: boolean };
    expect(opt('A. Rien ne bouge (Recommandé)', 0)).toEqual({ mark: 'A', text: 'Rien ne bouge', rec: true });
    expect(opt('b) Autre unité', 1)).toEqual({ mark: 'B', text: 'Autre unité', rec: false });
    expect(opt('2. Journal complet (Recommended)', 0)).toEqual({ mark: '2', text: 'Journal complet', rec: true });
    expect(opt('Native', 2)).toEqual({ mark: '3', text: 'Native', rec: false });           // pas de repère : son rang
    expect(opt('A partir de demain', 0)).toEqual({ mark: '1', text: 'A partir de demain', rec: false });   // « A » n'est pas un repère sans point
    expect(opt('2 lits', 1).mark).toBe('2'); expect(opt('2 lits', 1).text).toBe('2 lits');
    expect(opt(undefined, 0)).toEqual({ mark: '1', text: '', rec: false });
  });
  test('la carte ne tape rien dans le terminal, et les touches 1 à 9 ne la visent pas', () => {
    const m = /\nfunction renderParked\(box, p\) \{[\s\S]*?\n\}\n/.exec(js);
    expect(m).not.toBeNull();
    expect(m![0]).not.toContain('sendKeys');
    expect(js).toContain("querySelectorAll('button.opt:not(.pk)')");
    expect(js).toContain('renderDialog(it, r.text || \'\', r.draft, r.parked || null, r.asked || null)');
  });
});

describe('question que Claude Code fermera seul', () => {
  const at = '2030-01-02T14:22:00.000Z', line = JSON.stringify({ ...JSON.parse(ask('toolu_1', Q)), timestamp: at });
  test('au plus tôt : heure de l’appel + délai ; rien sans réglage ou sans heure', () => {
    const a = askedFromLines([line]);
    expect(a?.at).toBe(Date.parse(at));
    expect(withContinue(a, 600_000)?.continuesAt).toBe(Date.parse(at) + 600_000);
    expect(withContinue(a, null)).not.toHaveProperty('continuesAt');
    expect(withContinue(askedFromLines([ask('toolu_1', Q)]), 600_000)).not.toHaveProperty('continuesAt');
    expect(withContinue(null, 600_000)).toBeNull();
  });
  test('la page dit l’heure, ou rien', () => {
    const m = /\nfunction continueLine\(asked, locale\) \{[\s\S]*?\n\}\n/.exec(pageSource().replace(/\r\n/g, '\n'));
    const line2 = new Function('T', `${m![0]}; return continueLine;`)((fr: string) => fr) as (a: unknown, l: string) => string;
    expect(line2({ continuesAt: new Date(2030, 0, 2, 14, 32).getTime() }, 'fr-FR')).toContain('14:32 au plus tôt');
    expect(line2({ id: 'x' }, 'fr-FR')).toBe(''); expect(line2(null, 'fr-FR')).toBe('');
  });
});
