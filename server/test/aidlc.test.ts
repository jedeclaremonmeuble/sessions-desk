// Module « aidlc » : lecture du fichier d'état d'un travail, du rattachement d'une conversation, des livrables d'un
// dossier jetable, et cadence de la sonde. Rien n'est lu hors de ce dossier.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { AidlcProbe, candidates, fileOf, parseAidlcState, readBinding, readWork, type AidlcWork } from '../src/aidlc.ts';

const SID = '11111111-2222-3333-4444-555555555555';
const STATE = `# AI-DLC State Tracking

## Project Information
- **Project**: HD-111111 — prévenir l'utilisateur
  quand un rappel arrive
- **Scope**: feature
- **Plan**: cadrage-puis-feature
- **Status**: à ne pas lire ici

## Runtime State
- **Active Unit**: u1-rappel

## Stage Progress
<!-- Checkbox states: [ ] not started, [x] completed -->

### INITIALIZATION PHASE
- [x] state-init — EXECUTE

### IDEATION PHASE
- [ ] market-research — SKIP

### INCEPTION PHASE
- [x] requirements-analysis — EXECUTE
- [ ] user-stories — SKIP
- [S] domain-design — EXECUTE
- [?] units-generation — EXECUTE

### CONSTRUCTION PHASE
- [-] functional-design — EXECUTE
- [R] code-generation — EXECUTE
- [ ] build-and-test — EXECUTE

## Current Status
- **Lifecycle Phase**: INCEPTION
- **Current Stage**: units-generation
- **Next Stage**: functional-design
- **Status**: Running
- **Last Updated**: 2026-11-20T10:00:00Z
`;

describe('fichier d’état', () => {
  test('champs, phase en minuscules, étapes avec leur case et leur sort', () => {
    const s = parseAidlcState(STATE)!;
    expect(s).toMatchObject({ project: 'HD-111111 — prévenir l\'utilisateur', scope: 'feature', plan: 'cadrage-puis-feature', phase: 'inception',
      stage: 'units-generation', next: 'functional-design', status: 'Running', unit: 'u1-rappel', updatedAt: Date.UTC(2026, 10, 20, 10) });
    expect(s.stages.map((x) => `${x.phase}/${x.slug}:${x.mark}${x.skip ? ':skip' : ''}`)).toEqual([
      'initialization/state-init:done', 'ideation/market-research:todo:skip', 'inception/requirements-analysis:done', 'inception/user-stories:todo:skip',
      'inception/domain-design:jumped', 'inception/units-generation:gate', 'construction/functional-design:doing', 'construction/code-generation:revising', 'construction/build-and-test:todo']);
  });
  test('fins de ligne Windows, date illisible', () => {
    const s = parseAidlcState(STATE.replace(/\n/g, '\r\n').replace('2026-11-20T10:00:00Z', 'hier'))!;
    expect(s.stages).toHaveLength(9); expect(s.updatedAt).toBeNull(); expect(s.stage).toBe('units-generation');
  });
  test('aucune étape lisible : rien', () => {
    expect(parseAidlcState('# autre chose\n- [x] pas une étape\n')).toBeNull();
    expect(parseAidlcState('## Stage Progress\n- [x] sans-phase — EXECUTE\n')).toBeNull();
    expect(parseAidlcState('')).toBeNull();
  });
});

describe('rattachement d’une conversation', () => {
  test('espace et travail, un segment chacun', () => {
    expect(readBinding('{"space":"default","intent":"261120-rappel","boundAt":"2026-11-20T10:00:00Z"}')).toEqual({ space: 'default', intent: '261120-rappel' });
  });
  test('refusé : hors du dossier, incomplet, illisible', () => {
    for (const raw of ['{"space":"..","intent":"x"}', '{"space":"default","intent":"a/b"}', '{"space":"default","intent":"a\\\\b"}', '{"space":"default"}', '[]', 'pas du json', '{"space":"default","intent":".cache"}'])
      expect(readBinding(raw)).toBeNull();
  });
});

describe('où chercher le dossier aidlc', () => {
  const p = (...s: string[]): string => join('C:\\', ...s);
  test('le dossier de lancement et ses parents, puis le worktree de travail', () => {
    expect(candidates(p('depot', 'appli', 'serveur'), p('wt', 'sujet'))).toEqual([
      p('depot', 'appli', 'serveur'), p('depot', 'appli'), p('depot'), p(),
      p('wt', 'sujet', 'depot', 'appli', 'serveur'), p('wt', 'sujet', 'appli', 'serveur'), p('wt', 'sujet', 'serveur'), p('wt', 'sujet')]);
  });
  test('sans worktree, sans dossier, sans doublon', () => {
    expect(candidates(p('depot'), null)).toEqual([p('depot'), p()]);
    expect(candidates(null, p('wt'))).toEqual([p('wt')]);
    expect(candidates(null, null)).toEqual([]);
    expect(candidates(p('depot', 'a'), p('depot', 'a')).filter((x) => x === p('depot', 'a'))).toHaveLength(1);
  });
});

describe('livrable ou non', () => {
  const stages = new Set(['requirements-analysis', 'functional-design']);
  test('sous un dossier d’étape, avec l’unité de construction', () => {
    expect(fileOf(['inception', 'requirements-analysis', 'requirements.md'], stages)).toEqual({ stage: 'requirements-analysis', unit: '', questions: false });
    expect(fileOf(['inception', 'requirements-analysis', 'requirements-analysis-questions.md'], stages)).toEqual({ stage: 'requirements-analysis', unit: '', questions: true });
    expect(fileOf(['construction', 'u1-rappel', 'functional-design', 'business-rules.md'], stages)).toEqual({ stage: 'functional-design', unit: 'u1-rappel', questions: false });
  });
  test('écartés : journal de l’étape, autre format, hors d’une étape', () => {
    for (const parts of [['inception', 'requirements-analysis', 'memory.md'], ['inception', 'requirements-analysis', 'traceability.json'], ['aidlc-state.md'], ['inception', 'inconnue', 'x.md'], ['requirements-analysis', 'x.md']])
      expect(fileOf(parts, stages)).toBeNull();
  });
});

describe('lecture sur disque', () => {
  const root = mkdtempSync(join(tmpdir(), 'sd-aidlc-'));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const put = (rel: string, text: string): void => { const f = join(root, rel); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, text); };
  const rec = 'projet/aidlc/spaces/default/intents/261120-rappel';
  put(`projet/aidlc/.aidlc-sessions/${SID}.binding.json`, '{"space":"default","intent":"261120-rappel"}');
  put(`${rec}/aidlc-state.md`, STATE);
  put(`${rec}/inception/requirements-analysis/requirements.md`, '# Exigences');
  put(`${rec}/inception/requirements-analysis/requirements-analysis-questions.md`, '# Questions');
  put(`${rec}/inception/requirements-analysis/memory.md`, '# Journal');
  put(`${rec}/inception/requirements-analysis/reviews/review-01.md`, '# Relecture');
  put(`${rec}/construction/u1-rappel/functional-design/business-rules.md`, '# Règles');
  put(`${rec}/audit/journal.md`, '# Audit');
  put(`${rec}/.aidlc-engine/x.md`, '# Moteur');

  test('le travail de la conversation, ses livrables dans l’ordre du plan', async () => {
    const w = (await readWork(SID, join(root, 'projet'), null))!;
    expect(w).toMatchObject({ intent: '261120-rappel', dir: join(root, rec), stage: 'units-generation', scope: 'feature', filesHidden: 0 });
    expect(w.files).toEqual([
      { path: join(root, rec, 'inception', 'requirements-analysis', 'requirements.md'), stage: 'requirements-analysis', unit: '', questions: false },
      { path: join(root, rec, 'inception', 'requirements-analysis', 'requirements-analysis-questions.md'), stage: 'requirements-analysis', unit: '', questions: true },
      { path: join(root, rec, 'construction', 'u1-rappel', 'functional-design', 'business-rules.md'), stage: 'functional-design', unit: 'u1-rappel', questions: false }]);
  });
  test('trouvé depuis un sous-dossier, et depuis le worktree de travail', async () => {
    expect((await readWork(SID, join(root, 'projet', 'src', 'x'), null))?.intent).toBe('261120-rappel');
    expect((await readWork(SID, join(root, 'ailleurs', 'projet'), root))?.intent).toBe('261120-rappel');
  });
  test('rien : conversation sans rattachement, identifiant invalide, état absent', async () => {
    expect(await readWork('99999999-2222-3333-4444-555555555555', join(root, 'projet'), null)).toBeNull();
    expect(await readWork('../x', join(root, 'projet'), null)).toBeNull();
    put('vide/aidlc/.aidlc-sessions/' + SID + '.binding.json', '{"space":"default","intent":"absent"}');
    expect(await readWork(SID, join(root, 'vide'), null)).toBeNull();
  });
});

describe('sonde', () => {
  const work = (intent: string): AidlcWork => ({ intent, dir: 'd', project: '', scope: '', plan: '', phase: '', stage: '', next: '', status: '', unit: '', updatedAt: null, stages: [], files: [], filesHidden: 0 });
  const ses = (id: string) => ({ sessionId: id, cwd: 'c', wt: null });
  test('une passe par période ; une session partie n’est plus portée', async () => {
    let calls = 0;
    const p = new AidlcProbe(async (id) => { calls++; return id === 'a' ? work('un') : null; });
    p.maybeRun(1000, [ses('a'), ses('b')]); p.maybeRun(2000, [ses('a')]);
    await new Promise((r) => setTimeout(r, 20));
    expect(calls).toBe(2); expect(p.of('a')?.intent).toBe('un'); expect(p.of('b')).toBeNull();
    p.maybeRun(5000, [ses('a')]); await new Promise((r) => setTimeout(r, 20)); expect(calls).toBe(2);
    p.maybeRun(17_000, []); await new Promise((r) => setTimeout(r, 20)); expect(p.of('a')).toBeNull();
  });
  test('une lecture qui échoue garde la précédente ; éteint, rien', async () => {
    let fail = false;
    const p = new AidlcProbe(async () => { if (fail) throw new Error('disque'); return work('un'); });
    await p.pass([ses('a')]); fail = true; await p.pass([ses('a')]);
    expect(p.of('a')?.intent).toBe('un');
    p.clear(); expect(p.of('a')).toBeNull();
  });
});
