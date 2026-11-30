// Page : le travail AI-DLC d'une session (it.aidlc) — son avancement (aidlcProgress), son étiquette (aidlcTag) et les
// lignes du bloc « Plan AI-DLC » (aidlcRows). Fonctions pures, découpées dans page/app.js.
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const js = readFileSync(join(import.meta.dirname, '..', '..', 'page', 'app.js'), 'utf8').replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
const cut = (name: string): string => { const m = new RegExp(`\\nfunction ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js); if (!m) throw new Error(`${name} introuvable dans la page`); return m[0]; };
type Row = { kind: string; text?: string; skipped?: number; done?: boolean; slug?: string; mark?: string; cur?: boolean; files?: { path: string; questions: boolean; label: string }[] };
const page = new Function(`${cut('aidlcProgress')}${cut('aidlcTag')}${cut('aidlcRows')}; return { aidlcProgress, aidlcTag, aidlcRows };`)() as {
  aidlcProgress: (a: unknown) => { done: number; total: number; stage: string; mark: string; over: boolean };
  aidlcTag: (a: unknown) => { text: string; level: string; tip: string } | null;
  aidlcRows: (a: unknown) => Row[];
};
const st = (phase: string, slug: string, mark: string, skip = false) => ({ phase, slug, mark, skip });
const work = (o: Record<string, unknown> = {}) => ({
  intent: '261120-rappel', dir: 'C:\\projet\\aidlc\\spaces\\default\\intents\\261120-rappel', project: 'HD-111111 — rappel', scope: 'feature', plan: '', phase: 'inception',
  stage: 'domain-design', next: 'functional-design', status: 'Running', unit: '', updatedAt: null, filesHidden: 0,
  stages: [st('initialization', 'state-init', 'done'), st('ideation', 'market-research', 'todo', true), st('inception', 'requirements-analysis', 'done'),
    st('inception', 'user-stories', 'todo', true), st('inception', 'domain-design', 'doing'), st('construction', 'functional-design', 'todo')],
  files: [{ path: 'C:\\projet\\r\\requirements.md', stage: 'requirements-analysis', unit: '', questions: false },
    { path: 'C:\\projet\\r\\requirements-analysis-questions.md', stage: 'requirements-analysis', unit: '', questions: true },
    { path: '/projet/c/u1/functional-design/business-rules.md', stage: 'functional-design', unit: 'u1', questions: false }],
  ...o,
});

describe('aidlcProgress', () => {
  test('les étapes sautées ne comptent pas ; l’étape en cours et sa case', () => {
    expect(page.aidlcProgress(work())).toEqual({ done: 2, total: 4, stage: 'domain-design', mark: 'doing', over: false });
  });
  test('étape en cours déjà cochée dans l’état : celle dont la case est ouverte', () => {
    expect(page.aidlcProgress(work({ stage: 'requirements-analysis' })).stage).toBe('domain-design');
  });
  test('plan terminé, plan vide', () => {
    const all = work({ stages: [st('inception', 'a', 'done'), st('inception', 'b', 'jumped')], stage: 'b' });
    expect(page.aidlcProgress(all)).toEqual({ done: 2, total: 2, stage: '', mark: '', over: true });
    expect(page.aidlcProgress(null)).toEqual({ done: 0, total: 0, stage: '', mark: '', over: false });
  });
});

describe('aidlcTag', () => {
  test('étape et avancement', () => {
    const g = page.aidlcTag(work())!;
    expect(g.text).toBe('AI-DLC · domain-design · 2/4'); expect(g.level).toBe('');
    expect(g.tip).toContain('261120-rappel'); expect(g.tip).toContain('ensuite : functional-design');
  });
  test('à approuver, en révision, terminé', () => {
    const at = (mark: string) => work({ stages: [st('inception', 'requirements-analysis', 'done'), st('inception', 'domain-design', mark)] });
    expect(page.aidlcTag(at('gate'))).toMatchObject({ text: 'AI-DLC · domain-design · à approuver · 1/2', level: 'gate' });
    expect(page.aidlcTag(at('revising'))!.text).toBe('AI-DLC · domain-design · en révision · 1/2');
    expect(page.aidlcTag(at('done'))).toMatchObject({ text: 'AI-DLC · terminé · 2/2', level: 'over' });
  });
  test('un autre cadre : son nom, donné par la commande du poste', () => {
    const g = page.aidlcTag(work({ label: 'Mon cadre' }))!;
    expect(g.text).toBe('Mon cadre · domain-design · 2/4'); expect(g.tip).toContain('Session sous Mon cadre');
  });
  test('rien sans travail ni plan', () => {
    expect(page.aidlcTag(null)).toBeNull(); expect(page.aidlcTag({})).toBeNull();
  });
  test('questions attendues d’un collègue : « attend le métier », sauf plan terminé ; l’approbation garde sa couleur', () => {
    const tag = page.aidlcTag as unknown as (a: unknown, biz?: number) => { text: string; level: string; tip: string } | null;
    const g = tag(work(), 2)!;
    expect(g.text).toContain(' · attend le métier · '); expect(g.level).toBe('biz'); expect(g.tip).toContain('2 questions attendues du métier');
    expect(tag(work(), 0)!.text).not.toContain('métier'); expect(tag(work(), 0)!.level).toBe('');
    const w = work(); (w.stages as { mark: string }[]).forEach((s) => { if (s.mark === 'doing') s.mark = 'gate'; });
    expect(tag(w, 1)!.level).toBe('gate'); expect(tag(w, 1)!.text).toContain('attend le métier');
    (w.stages as { mark: string }[]).forEach((s) => { s.mark = 'done'; });
    expect(tag(w, 3)!.text).not.toContain('métier');
    expect(page.aidlcTag(work({ stages: [st('ideation', 'market-research', 'todo', true)] }))).toBeNull();
  });
});

describe('aidlcRows', () => {
  test('une ligne par phase jouée, ses étapes et leurs livrables', () => {
    const rows = page.aidlcRows(work());
    expect(rows.map((r) => r.kind === 'phase' ? `# ${r.text} (${r.skipped})${r.done ? ' ✓' : ''}` : `${r.slug}:${r.mark}${r.cur ? ' ▶' : ''} [${r.files!.map((f) => f.label + (f.questions ? '?' : '')).join(', ')}]`)).toEqual([
      '# initialization (0) ✓', 'state-init:done []',
      '# inception (1)', 'requirements-analysis:done [requirements.md, requirements-analysis-questions.md?]', 'domain-design:doing ▶ []',
      '# construction (0)', 'functional-design:todo [u1/business-rules.md]']);
  });
  test('rien sans travail', () => {
    expect(page.aidlcRows(null)).toEqual([]); expect(page.aidlcRows({ stages: 'x' })).toEqual([]);
  });
});
