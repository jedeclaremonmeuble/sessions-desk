// Module « aidlc » : lecture du fichier d'état d'un travail, du rattachement d'une conversation, des livrables d'un
// dossier jetable, et cadence de la sonde. Rien n'est lu hors de ce dossier.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { AidlcMilestones, AidlcProbe, candidates, fileOf, milestone, parseAidlc, parseAidlcState, phasesDone, readBinding, readWork, readWorks, ticketIn, type AidlcMilestone, type AidlcStage, type AidlcWork, type StageMark } from '../src/aidlc.ts';
import { PROTECTED } from '../src/config-edit.ts';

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

describe('jalons du plan', () => {
  // Trois phases : la première jouée en entier, la deuxième sautée par le plan, la troisième à deux étapes.
  const plan = (a: StageMark, b: StageMark, c: StageMark): AidlcStage[] => [
    { phase: 'ideation', slug: 'intent', mark: a, skip: false }, { phase: 'ideation', slug: 'etude', mark: 'todo', skip: true },
    { phase: 'pause', slug: 'maquettes', mark: 'todo', skip: true },
    { phase: 'inception', slug: 'exigences', mark: b, skip: false }, { phase: 'inception', slug: 'unites', mark: c, skip: false }];
  const work = (stages: AidlcStage[], intent = 'un'): AidlcWork => ({ intent, dir: 'd', project: 'HD-111111 — rappel', scope: '', plan: '', phase: 'ideation', stage: '', next: '', status: '', unit: '', updatedAt: null, stages, files: [], filesHidden: 0 });

  test('phase terminée : toutes ses étapes jouées sont passées ; une phase que le plan saute ne l’est jamais', () => {
    expect(phasesDone(plan('doing', 'todo', 'todo'))).toEqual([]);
    expect(phasesDone(plan('done', 'gate', 'todo'))).toEqual(['ideation']);
    expect(phasesDone(plan('done', 'jumped', 'done'))).toEqual(['ideation', 'inception']);
  });
  test('première vue : le travail commence, ses phases déjà terminées sont tenues pour dites', () => {
    const r = milestone(null, work(plan('done', 'doing', 'todo')), 5);
    expect(r).toEqual({ seen: { at: 5, phases: ['ideation'], end: false }, m: { step: 'start', phase: 'ideation', done: 1, total: 3 } });
    expect(milestone(r.seen, work(plan('done', 'doing', 'todo')), 9)).toEqual({ seen: r.seen, m: null });
  });
  test('une phase se termine, puis le plan : la fin du plan passe devant celle de sa dernière phase', () => {
    let seen = milestone(null, work(plan('doing', 'todo', 'todo')), 1).seen;
    const a = milestone(seen, work(plan('done', 'todo', 'todo')), 2); seen = a.seen;
    expect(a.m).toEqual({ step: 'phase', phase: 'ideation', done: 1, total: 3 });
    expect(milestone(seen, work(plan('done', 'done', 'gate')), 3)).toEqual({ seen, m: null });
    const b = milestone(seen, work(plan('done', 'done', 'done')), 4);
    expect(b).toEqual({ seen: { at: 4, phases: ['ideation', 'inception'], end: true }, m: { step: 'end', phase: 'inception', done: 3, total: 3 } });
  });
  test('une phase rouverte puis refermée ne se redit pas, une fin de plan non plus', () => {
    const seen = { at: 1, phases: ['ideation', 'inception'], end: true };
    expect(milestone(seen, work(plan('revising', 'done', 'done')), 2).m).toBeNull();
    expect(milestone(seen, work(plan('done', 'done', 'done')), 3)).toEqual({ seen, m: null });
  });
  test('ticket du sujet : celui que la session suit, sinon le premier cité ; rien sans module « tickets »', () => {
    expect(ticketIn('HD-\\d{6}', 'HD-222222', 'Cadrage HD-111111')).toBe('HD-222222');
    expect(ticketIn('HD-\\d{6}', null, 'Cadrage', 'hd-111111 — rappel, puis HD-333333')).toBe('HD-111111');
    expect(ticketIn('HD-\\d{6}', null, 'Cadrage', 'XHD-1111112')).toBeNull();
    expect(ticketIn(undefined, 'HD-222222', 'HD-111111')).toBeNull();
    expect(ticketIn('HD-(', null, 'HD-111111')).toBeNull();
  });

  const store = (first: unknown = undefined) => {
    const said: Array<[string, string, AidlcMilestone['step'], string]> = []; let text: string | null = first === undefined ? null : JSON.stringify(first), writes = 0;
    const open = () => new AidlcMilestones({ read: () => (text === null ? undefined : JSON.parse(text)), write: (t) => { text = t; writes++; } }, (id, w, m) => said.push([id, w.intent, m.step, m.phase]));
    return { said, open, writes: () => writes, kept: () => JSON.parse(text ?? 'null') as Record<string, unknown> | null };
  };
  test('sans fichier : la première passe ne dit rien, ce qui est en cours est tenu pour dit', () => {
    const s = store(), m = s.open();
    m.note(new Map([['a', work(plan('done', 'doing', 'todo'))]]), 1);
    expect(s.said).toEqual([]); expect(s.kept()).toEqual({ 'a|un': { at: 1, phases: ['ideation'], end: false } });
    m.note(new Map([['a', work(plan('done', 'done', 'done'))], ['b', work(plan('doing', 'todo', 'todo'), 'deux')]]), 2);
    expect(s.said).toEqual([['a', 'un', 'end', 'inception'], ['b', 'deux', 'start', 'ideation']]);
  });
  test('gardé d’un redémarrage à l’autre : rien n’est redit, la phase terminée pendant l’arrêt est dite', () => {
    const s = store({});
    s.open().note(new Map([['a', work(plan('doing', 'todo', 'todo'))]]), 1);
    expect(s.said).toEqual([['a', 'un', 'start', 'ideation']]);
    const again = s.open(); again.note(new Map([['a', work(plan('done', 'todo', 'todo'))]]), 2);
    expect(s.said.slice(1)).toEqual([['a', 'un', 'phase', 'ideation']]);
    const n = s.writes(); again.note(new Map([['a', work(plan('done', 'todo', 'todo'))]]), 3);
    expect(s.said).toHaveLength(2); expect(s.writes()).toBe(n);
  });
  test('un autre travail de la même session, ou une autre session sur le même travail : un début chacun', () => {
    const s = store({}), m = s.open();
    m.note(new Map([['a', work(plan('done', 'todo', 'todo'))]]), 1);
    m.note(new Map([['a', work(plan('doing', 'todo', 'todo'), 'deux')], ['b', work(plan('done', 'todo', 'todo'))]]), 2);
    expect(s.said.map((x) => x.slice(0, 3))).toEqual([['a', 'un', 'start'], ['a', 'deux', 'start'], ['b', 'un', 'start']]);
  });
  test('fichier illisible : comme absent ; la sonde appelle après chaque passe lue, sans rien casser', async () => {
    const s = store('pas un objet'); s.open().note(new Map([['a', work(plan('doing', 'todo', 'todo'))]]), 1);
    expect(s.said).toEqual([]);
    const seen: number[] = [];
    const p = new AidlcProbe(async () => work(plan('doing', 'todo', 'todo')), async () => null);
    p.onPass = (works) => { seen.push(works.size); throw new Error('commande en panne'); };
    await p.pass([{ sessionId: 'a', cwd: 'c', wt: null }]);
    await p.passCommand(['x'], [{ sessionId: 'a', cwd: 'c', wt: null }]);   // commande en échec : pas de passe lue
    expect(seen).toEqual([1]); expect(p.of('a')?.intent).toBe('un');
  });
});

describe('variante « command » : réglage', () => {
  test('allumé sans commande : le dossier aidlc est lu', () => {
    expect(parseAidlc({ enabled: true })).toEqual({ command: [], everySeconds: 0 });
    expect(parseAidlc({ enabled: 'oui' })).toBeNull(); expect(parseAidlc({})).toBeNull(); expect(parseAidlc(null)).toBeNull();
  });
  test('une commande et sa période, bornée', () => {
    expect(parseAidlc({ command: ['node', 'C:\\outils\\plan.mjs'], everySeconds: 120 })).toEqual({ command: ['node', 'C:\\outils\\plan.mjs'], everySeconds: 120 });
    expect(parseAidlc({ command: ['plan'], everySeconds: 2 })?.everySeconds).toBe(60);
    expect(parseAidlc({ command: ['plan'] })?.everySeconds).toBe(60);
  });
  test('commande mal décrite : module éteint, même avec enabled', () => {
    for (const command of [[], 'plan', [''], ['plan', 3], ['plan\nautre'], Array(21).fill('a')]) expect(parseAidlc({ enabled: true, command })).toBeNull();
  });
  test('réglage protégé : il lance un programme, la page ne le change pas', () => { expect(PROTECTED).toContain('modules.aidlc.command'); });
});

describe('variante « command » : sortie de la commande', () => {
  const OTHER = '99999999-2222-3333-4444-555555555555';
  const out = (works: unknown): string => JSON.stringify({ works });
  const full = { label: 'Mon cadre', intent: '261128-rappel', dir: 'C:\\depot\\specs\\rappel', project: 'HD-111111 — rappel', scope: 'feature', phase: 'BUILD', stage: 'tasks', next: 'review',
    updatedAt: '2026-11-28T10:00:00Z',
    stages: [{ phase: 'Spec', slug: 'spec', mark: 'done' }, { phase: 'build', slug: 'tasks', mark: 'gate', skip: false }, { phase: 'build', slug: 'review', skip: true }],
    files: [{ path: 'C:\\depot\\specs\\rappel\\spec.md', stage: 'spec' }, { path: 'C:\\depot\\specs\\rappel\\questions.md', stage: 'tasks', unit: 'u1', questions: true }] };
  test('le travail d’une session, ramené à la forme que la page montre', () => {
    const w = readWorks(out({ [SID]: full }), new Set([SID]))!.get(SID)!;
    expect(w).toEqual({ label: 'Mon cadre', intent: '261128-rappel', dir: 'C:\\depot\\specs\\rappel', project: 'HD-111111 — rappel', scope: 'feature', plan: '', phase: 'build', stage: 'tasks', next: 'review', status: '', unit: '',
      updatedAt: Date.parse('2026-11-28T10:00:00Z'),
      stages: [{ phase: 'spec', slug: 'spec', mark: 'done', skip: false }, { phase: 'build', slug: 'tasks', mark: 'gate', skip: false }, { phase: 'build', slug: 'review', mark: 'todo', skip: true }],
      files: [{ path: 'C:\\depot\\specs\\rappel\\spec.md', stage: 'spec', unit: '', questions: false }, { path: 'C:\\depot\\specs\\rappel\\questions.md', stage: 'tasks', unit: 'u1', questions: true }], filesHidden: 0 });
  });
  test('écartés : session non demandée, travail sans nom ou sans étape, étape ou livrable mal décrits', () => {
    const works = readWorks(out({ [OTHER]: full, [SID]: { ...full, label: '', stages: [...full.stages, { slug: '../hors', mark: 'done' }, { slug: 'x', mark: 'fini' }, { slug: 'spec', mark: 'todo' }],
      files: [...full.files, { path: 'C:\\a.md', stage: 'inconnue' }, { path: 'a\nb.md', stage: 'spec' }, { stage: 'spec' }] } }), new Set([SID]))!;
    expect([...works.keys()]).toEqual([SID]);
    const w = works.get(SID)!; expect(w.label).toBeUndefined(); expect(w.stages.map((s) => s.slug)).toEqual(['spec', 'tasks', 'review']); expect(w.files).toHaveLength(2);
    expect(readWorks(out({ [SID]: { ...full, intent: '' } }), new Set([SID]))!.size).toBe(0);
    expect(readWorks(out({ [SID]: { ...full, stages: [] } }), new Set([SID]))!.size).toBe(0);
  });
  test('livrables au-delà de la borne : comptés, non listés', () => {
    const files = Array.from({ length: 65 }, (_, i) => ({ path: `C:\\depot\\f${i}.md`, stage: 'spec' }));
    const w = readWorks(out({ [SID]: { ...full, files } }), new Set([SID]))!.get(SID)!;
    expect(w.files).toHaveLength(60); expect(w.filesHidden).toBe(5);
  });
  test('pas le contrat : rien', () => {
    for (const o of ['', 'pas du json', '[]', '{}', '{"works":[]}']) expect(readWorks(o, new Set([SID]))).toBeNull();
    expect(readWorks('\ufeff{"works":{}}', new Set([SID]))?.size).toBe(0);
  });
});

describe('variante « command » : sonde', () => {
  const ses = (id: string) => ({ sessionId: id, cwd: 'c', wt: null });
  const reply = (intent: string): string => JSON.stringify({ works: { [SID]: { intent, stages: [{ phase: 'build', slug: 'tasks', mark: 'doing' }] } } });
  const never = async (): Promise<AidlcWork | null> => { throw new Error('le dossier aidlc ne doit pas être lu'); };
  const tick = () => new Promise((r) => setTimeout(r, 20));
  test('la commande reçoit les sessions ; une passe par période', async () => {
    const seen: { command: string[]; input: string }[] = [];
    const p = new AidlcProbe(never, async (command, input) => { seen.push({ command, input }); return reply('un'); });
    p.maybeRun(1000, [ses(SID)], ['plan'], 60); await tick();
    expect(seen).toEqual([{ command: ['plan'], input: JSON.stringify({ sessions: [ses(SID)] }) }]);
    expect(p.of(SID)?.intent).toBe('un');
    p.maybeRun(30_000, [ses(SID)], ['plan'], 60); await tick(); expect(seen).toHaveLength(1);
    p.maybeRun(62_000, [ses(SID)], ['plan'], 60); await tick(); expect(seen).toHaveLength(2);
  });
  test('commande en échec ou sortie illisible : la lecture précédente reste', async () => {
    let out: string | null = reply('un');
    const p = new AidlcProbe(never, async () => out);
    await p.passCommand(['plan'], [ses(SID)]); out = null; await p.passCommand(['plan'], [ses(SID)]);
    expect(p.of(SID)?.intent).toBe('un');
    out = 'illisible'; await p.passCommand(['plan'], [ses(SID)]); expect(p.of(SID)?.intent).toBe('un');
    out = JSON.stringify({ works: {} }); await p.passCommand(['plan'], [ses(SID)]); expect(p.of(SID)).toBeNull();
  });
  test('la commande change, ou laisse la place au dossier aidlc : ce qu’elle a lu ne vaut plus', async () => {
    let calls = 0;
    const p = new AidlcProbe(async () => null, async () => { calls++; return reply('un'); });
    p.maybeRun(1000, [ses(SID)], ['plan'], 60); await tick(); expect(p.of(SID)?.intent).toBe('un');
    p.maybeRun(2000, [ses(SID)], ['autre'], 60); expect(p.of(SID)).toBeNull(); await tick(); expect(calls).toBe(2);
    p.maybeRun(3000, [ses(SID)]); expect(p.of(SID)).toBeNull(); await tick(); expect(calls).toBe(2);
  });
});
