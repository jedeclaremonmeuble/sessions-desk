// Document de suivi d'une session (followup.ts) : ce qui nomme la page, le Markdown d'un questionnaire en blocs, le
// document composé (sections, entrées, signatures) et la lecture des questionnaires dans un dossier jetable.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import type { AidlcWork } from '../src/aidlc.ts';
import { followupDoc, followupKey, MAX_MD_BLOCKS, MAX_QUESTIONNAIRE_BYTES, mdBlocks, progressOf, readQuestionnaires, type FollowupQuestion, type FollowupSession } from '../src/followup.ts';

const SID = '11111111-2222-3333-4444-555555555555';
const DAY = new Date(2026, 0, 5, 12).getTime();
const work = (more: Partial<AidlcWork> = {}): AidlcWork => ({
  intent: '260105-rappel', dir: 'C:\\depot\\aidlc\\spaces\\main\\intents\\260105-rappel', project: 'HD-111111 — prévenir quand un rappel arrive', scope: 'feature', plan: 'cadrage-puis-feature',
  phase: 'inception', stage: 'units-generation', next: 'functional-design', status: '', unit: '', updatedAt: null,
  stages: [
    { phase: 'inception', slug: 'requirements-analysis', mark: 'done', skip: false },
    { phase: 'inception', slug: 'user-stories', mark: 'todo', skip: true },
    { phase: 'inception', slug: 'units-generation', mark: 'gate', skip: false },
    { phase: 'construction', slug: 'functional-design', mark: 'todo', skip: false },
  ],
  files: [], filesHidden: 0, ...more,
});
const question = (more: Partial<FollowupQuestion> = {}): FollowupQuestion => ({
  key: 'Q1', q: 'Q1', question: 'Le rappel part-il aussi le week-end ?', state: 'attendue', decision: null, reserve: null, validator: null, channel: null,
  at: 0, quote: '', to: 'Camille Martin', expectedAt: DAY, ...more,
});
const session = (more: Partial<FollowupSession> = {}): FollowupSession => ({ sessionId: SID, title: 'Rappels', topicHd: 'HD-111111', prUrl: 'https://github.com/acme/shop/pull/42', ...more });
const section = (d: ReturnType<typeof followupDoc>, id: string) => d.sections.find((x) => x.id === id);

describe('followupKey', () => {
  test('le travail AI-DLC nomme la page, quelle que soit la session ; sinon la session', () => {
    const a = followupKey({ sessionId: SID, aidlc: work() });
    expect(a).toBe('aidlc:c:/depot/aidlc/spaces/main/intents/260105-rappel|260105-rappel');
    expect(followupKey({ sessionId: 'autre', aidlc: work({ dir: 'c:/Depot/aidlc/spaces/main/intents/260105-rappel' }) })).toBe(a);
    expect(followupKey({ sessionId: SID })).toBe(`session:${SID}`);
    expect(followupKey({ sessionId: SID, aidlc: null })).toBe(`session:${SID}`);
  });
});

describe('progressOf', () => {
  test('les étapes non jouées ne comptent pas ; sautée vaut passée', () => {
    expect(progressOf(work().stages)).toEqual({ done: 1, total: 3, over: false });
    expect(progressOf([{ phase: 'p', slug: 'a', mark: 'done', skip: false }, { phase: 'p', slug: 'b', mark: 'jumped', skip: false }, { phase: 'p', slug: 'c', mark: 'todo', skip: true }])).toEqual({ done: 2, total: 2, over: true });
    expect(progressOf([])).toEqual({ done: 0, total: 0, over: false });
  });
});

describe('mdBlocks', () => {
  test('titres, puces, cases, citations, paragraphes', () => {
    const md = ['\ufeff# Questions', '', '## Q1 — Le week-end ?', 'Le rappel part-il', 'aussi le samedi ?', '', '- A) oui', '* B) non', '1. autre', '- [x] retenu : A', '- [ ] à revoir', '> « oui, le samedi »', '', '[Answer]: A'].join('\r\n');
    expect(mdBlocks(md)).toEqual([
      { t: 'h', text: 'Questions' }, { t: 'h', text: 'Q1 — Le week-end ?' }, { t: 'p', text: 'Le rappel part-il aussi le samedi ?' },
      { t: 'li', text: 'A) oui' }, { t: 'li', text: 'B) non' }, { t: 'li', text: 'autre' },
      { t: 'todo', text: 'retenu : A', done: true }, { t: 'todo', text: 'à revoir', done: false }, { t: 'quote', text: '« oui, le samedi »' }, { t: 'p', text: '[Answer]: A' },
    ]);
  });
  test('tableau et code restent du texte ligne à ligne ; séparateurs et clôtures écartés', () => {
    expect(mdBlocks(['| Option | Effet |', '|---|---|', '| A | rien |', '', '---', '```js', 'const a = 1;', '', '# pas un titre', '```', 'fin'].join('\n'))).toEqual([
      { t: 'p', text: '| Option | Effet |' }, { t: 'p', text: '| A | rien |' }, { t: 'p', text: 'const a = 1;' }, { t: 'p', text: '# pas un titre' }, { t: 'p', text: 'fin' },
    ]);
  });
  test('borné en nombre de blocs', () => {
    expect(mdBlocks(Array.from({ length: MAX_MD_BLOCKS + 50 }, (_, i) => `- ligne ${i}`).join('\n'))).toHaveLength(MAX_MD_BLOCKS);
    expect(mdBlocks('')).toEqual([]);
  });
});

describe('followupDoc', () => {
  test('session AI-DLC : titre, propriétés et sections dans l’ordre', () => {
    const d = followupDoc(session({ aidlc: work() }), [question(), question({ key: 'Q2', q: 'Q2', question: 'Un seul rappel ?', state: 'tranchee', decision: 'valide-reserve', reserve: 'pas avant 9 h', validator: 'Camille Martin', channel: 'teams', at: DAY, quote: 'oui, mais pas avant 9 h', hd: 'HD-111111' })],
      [{ path: 'inception/requirements-analysis/requirements-questions.md', stage: 'requirements-analysis', unit: '', text: '## Q1\n- [x] A' }]);
    expect(d.key).toBe(followupKey({ sessionId: SID, aidlc: work() }));
    expect(d.title).toBe('AI-DLC · 260105-rappel');
    expect(d.props).toEqual({ ticket: 'HD-111111', phase: 'inception', progress: '1/3', pending: 1, state: 'waiting', session: 'Rappels', pr: 'https://github.com/acme/shop/pull/42' });
    expect(d.sections.map((x) => x.id)).toEqual(['brief', 'pending', 'decisions', 'plan', 'questionnaires']);
    expect(section(d, 'pending')!.items[0]!.blocks).toEqual([{ t: 'h', text: 'Q1 — Le rappel part-il aussi le week-end ?' }, { t: 'p', text: 'réponse attendue · posée à Camille Martin le 05/01/2026' }]);
    expect(section(d, 'decisions')!.items[0]).toMatchObject({ key: 'q:Q2', blocks: [
      { t: 'h', text: 'Q2 — Un seul rappel ?' }, { t: 'p', text: 'validé sous réserve — Camille Martin · Teams · 05/01/2026' },
      { t: 'li', text: 'Réserve : pas avant 9 h' }, { t: 'quote', text: 'oui, mais pas avant 9 h' }, { t: 'p', text: 'Ticket : HD-111111' }] });
    expect(section(d, 'plan')!.items.map((i) => i.key)).toEqual(['phase:inception', 'phase:construction']);
    expect(section(d, 'plan')!.items[0]!.blocks).toEqual([{ t: 'h', text: 'inception (1 non jouées)' }, { t: 'todo', text: 'requirements-analysis', done: true }, { t: 'todo', text: 'units-generation — à approuver', done: false }]);
    expect(section(d, 'questionnaires')!.items[0]!.blocks).toEqual([{ t: 'h', text: 'requirements-analysis — requirements-questions.md' }, { t: 'h', text: 'Q1' }, { t: 'todo', text: 'A', done: true }]);
  });
  test('session sans AI-DLC : son titre, ses points et ses étapes ; pas de section vide', () => {
    const d = followupDoc(session({ points: [{ id: 'p1', kind: 'note', text: 'non testé sur mobile', wait: '' }, { id: 'p2', text: 'purger le cache', wait: 'fin du ticket', ticket: 'HD-111112' }],
      tasks: { items: [{ id: '1', text: 'Lot 1 — lecture', state: 'done', links: { pr: 'https://github.com/acme/shop/pull/40' } }, { id: '2', text: 'Lot 2 — écriture', state: 'cur' }] } }), [], []);
    expect(d.key).toBe(`session:${SID}`);
    expect(d.title).toBe('Rappels');
    expect(d.props).toMatchObject({ phase: '', progress: '', pending: 0, state: 'running' });
    expect(d.sections.map((x) => x.id)).toEqual(['brief', 'points', 'steps']);
    expect(section(d, 'points')!.items.map((i) => i.blocks[0]!.text)).toEqual(['Réserve : non testé sur mobile', 'purger le cache (attend fin du ticket) — HD-111112']);
    expect(section(d, 'steps')!.items.map((i) => i.blocks)).toEqual([
      [{ t: 'todo', text: 'Lot 1 — lecture', done: true }, { t: 'li', text: 'Pull request : https://github.com/acme/shop/pull/40' }],
      [{ t: 'todo', text: 'Lot 2 — écriture — en cours', done: false }]]);
  });
  test('état : attend le métier tant qu’une question reste ; terminé quand le plan l’est ; question retirée écartée', () => {
    const over = work({ stages: [{ phase: 'inception', slug: 'requirements-analysis', mark: 'done', skip: false }] });
    expect(followupDoc(session({ aidlc: over }), [], []).props.state).toBe('done');
    expect(followupDoc(session({ aidlc: over }), [question({ state: 'a-preciser', reserve: 'quel fuseau ?', ball: 'ours' })], []).props).toMatchObject({ state: 'waiting', pending: 1 });
    const d = followupDoc(session(), [question({ state: 'retiree' })], []);
    expect(d.props.pending).toBe(0);
    expect(section(d, 'pending')).toBeUndefined();
  });
  test('avis divergents et précision demandée se lisent dans la question en attente', () => {
    const d = followupDoc(session(), [
      question({ state: 'divergente', decision: 'refuse', answers: [{ validator: 'Camille Martin', decision: 'valide', reserve: null, channel: 'teams', at: DAY, quote: 'ok' }, { validator: 'Dominique Petit', decision: 'refuse', reserve: null, channel: 'mail', at: DAY, quote: 'non' }] }),
      question({ key: 'Q2', q: 'Q2', state: 'a-preciser', reserve: 'quel fuseau ?', ball: 'theirs' })], []);
    expect(section(d, 'pending')!.items[0]!.blocks.slice(1)).toEqual([{ t: 'p', text: 'avis divergents · posée à Camille Martin le 05/01/2026' }, { t: 'li', text: 'Camille Martin : validé' }, { t: 'li', text: 'Dominique Petit : refusé' }]);
    expect(section(d, 'pending')!.items[1]!.blocks.slice(1)).toEqual([{ t: 'p', text: 'précision demandée · posée à Camille Martin le 05/01/2026' }, { t: 'li', text: 'Demande : quel fuseau ?' }, { t: 'li', text: 'Précision donnée : sa réponse est de nouveau attendue.' }]);
  });
  test('signatures : même état, même signature ; une décision ne change que son entrée et celle du résumé', () => {
    const s = session({ aidlc: work() }), q1 = question(), a = followupDoc(s, [q1], []), b = followupDoc(s, [q1], []);
    expect(b.sig).toBe(a.sig);
    const c = followupDoc(s, [question({ state: 'tranchee', decision: 'valide', validator: 'Camille Martin', channel: 'relayed', at: DAY, quote: 'oui' })], []);
    expect(c.sig).not.toBe(a.sig);
    expect(section(c, 'plan')!.items.map((i) => i.sig)).toEqual(section(a, 'plan')!.items.map((i) => i.sig));
    expect(section(c, 'decisions')!.items[0]!.key).toBe(section(a, 'pending')!.items[0]!.key);
    expect(section(c, 'decisions')!.items[0]!.blocks[1]).toEqual({ t: 'p', text: 'validé — Camille Martin · rapporté de vive voix · 05/01/2026' });
  });
});

describe('readQuestionnaires', () => {
  const root = mkdtempSync(join(tmpdir(), 'sd-followup-'));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const put = (rel: string, text: string): string => { const p = join(root, ...rel.split('/')); mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, text); return p; };
  test('les questionnaires du plan, sous le dossier du travail seulement', async () => {
    const dir = join(root, 'intent');
    const q = put('intent/inception/requirements-analysis/requirements-questions.md', '## Q1\n[Answer]: A');
    const doc = put('intent/inception/requirements-analysis/requirements.md', '# Besoin');
    const big = put('intent/construction/u1/functional-design/design-questions.md', 'x'.repeat(MAX_QUESTIONNAIRE_BYTES + 1));
    const out = put('ailleurs/secret-questions.md', 'hors du dossier');
    const files = [
      { path: q, stage: 'requirements-analysis', unit: '', questions: true }, { path: doc, stage: 'requirements-analysis', unit: '', questions: false },
      { path: big, stage: 'functional-design', unit: 'u1', questions: true }, { path: out, stage: 'requirements-analysis', unit: '', questions: true },
      { path: join(dir, '..', 'ailleurs', 'secret-questions.md'), stage: 'requirements-analysis', unit: '', questions: true },
      { path: join(dir, 'inception', 'parti-questions.md'), stage: 'requirements-analysis', unit: '', questions: true },
    ];
    expect(await readQuestionnaires({ dir, files })).toEqual([{ path: 'inception/requirements-analysis/requirements-questions.md', stage: 'requirements-analysis', unit: '', text: '## Q1\n[Answer]: A' }]);
  });
});
