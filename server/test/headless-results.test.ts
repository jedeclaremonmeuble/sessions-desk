// Ce qu'une tâche sans terminal REND (src/headless.ts) : liens vers une adresse ou vers un fichier de son dossier,
// texte à copier, compte rendu entier, coût lu dans le transcript faute de réponse finale — et les types donnés en
// exemple dans le README et la configuration d'exemple, qui doivent tous passer le contrôle. Aucune vraie session.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, test } from 'vitest';
import { MAX_DRAFT, Tasks, TASK_SCHEMA, keptLinks, readEnd, readTask, safeLinks, taskHead, taskPrompt, type Task, type TasksOpts } from '../src/headless.ts';
import type { RunEnd, RunSpawn } from '../src/detached-run.ts';
import { HEADLESS_READ, headlessArgsRefusal, parseHeadless, type HeadlessKind } from '../src/modules.ts';
import { transcriptCost } from '../src/session-totals.ts';

const dir = mkdtempSync(join(tmpdir(), 'sd-headless-results-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const OK = ['--tools', 'Read,Grep', '--strict-mcp-config', '--permission-prompts', 'none'];
const out = (o: Record<string, unknown>): string => JSON.stringify({ type: 'result', is_error: false, result: '', session_id: 'x', total_cost_usd: 0.0612, ...o });
const end = (o: Partial<RunEnd>): RunEnd => ({ code: 0, out: '', timedOut: false, ...o });
const wait = (ms = 20): Promise<void> => new Promise((ok) => setTimeout(ok, ms));
const kind: HeadlessKind = { id: 'rapport', label: 'Rapport', icon: '📊', promptFile: '', cwd: dir, cwdChoice: false, model: '', args: OK, timeoutMinutes: 10, can: 'lire', builtin: false };
interface Call { runDir: string; prompt: string; done: (e: RunEnd) => void }
function fake(): { calls: Call[]; spawn: RunSpawn } {
  const calls: Call[] = [];
  const spawn: RunSpawn = (_exe, _args, _cwd, prompt, _timeoutMs, runDir, pid, errFile) => new Promise((ok) => {
    writeFileSync(join(runDir, '.pass-in'), prompt); writeFileSync(join(runDir, '.pass-out'), ''); if (errFile) writeFileSync(join(runDir, errFile), '');
    calls.push({ runDir, prompt, done: ok }); pid?.(5000 + calls.length);
  });
  return { calls, spawn };
}
let n = 0;
function make(o: Partial<TasksOpts> = {}): { tasks: Tasks; root: string } {
  const root = join(dir, `racine-${++n}`);
  return { root, tasks: new Tasks({ exe: 'claude', root, module: { root: '', kinds: [HEADLESS_READ, kind], refused: [] }, alive: () => false, owns: () => false, kill: async () => true, ...o }) };
}
const saved = (root: string, id: string): Task => readTask(readFileSync(join(root, id, 'task.json'), 'utf8'))!;
const shown = (t: Tasks): Record<string, unknown> => (t.view(48) as { tasks: Record<string, unknown>[] }).tasks[0]!;

describe('schéma de fin étendu', () => {
  test('`draft` et `file` sont facultatifs : l\'état et le résumé restent seuls requis', () => {
    expect(TASK_SCHEMA.required).toEqual(['state', 'summary']);
    expect(TASK_SCHEMA.properties.draft).toEqual({ type: 'string' });
    expect(TASK_SCHEMA.properties.links.items.required).toEqual(['label']);
    expect(Object.keys(TASK_SCHEMA.properties.links.items.properties)).toEqual(['label', 'url', 'file']);
    expect(Object.keys(TASK_SCHEMA.properties.created.items.properties)).toEqual(['label', 'url', 'file']);
  });
  test('une sortie sans les nouveaux champs se lit comme avant', () => {
    const so = { state: 'done', summary: 'Fait.', report: '# Fait', created: [{ label: 'HD-111111', url: 'https://tickets.example.com/111111' }], links: [{ label: 'Voisin', url: 'https://tickets.example.com/222222' }] };
    expect(readEnd(end({ out: out({ structured_output: so, result: JSON.stringify(so) }) }))).toEqual({ state: 'done', summary: 'Fait.', report: '# Fait', created: so.created, links: so.links, question: '', draft: '', costUsd: 0.06, error: '', denials: 0, read: true });
    expect(readEnd(end({ out: out({ result: 'Voici.\nTASK done | fait' }) }))).toMatchObject({ state: 'done', draft: '', links: [], report: 'Voici.' });
  });
  test('`draft` : gardé tel qu\'écrit (lignes comprises), borné ; autre chose qu\'un texte : rien', () => {
    const read = (draft: unknown) => readEnd(end({ out: out({ structured_output: { state: 'done', summary: 's', draft } }) })).draft;
    expect(read('  Bonjour,\r\n\r\nL\'export est corrigé.\n  — l\'équipe  \n')).toBe('Bonjour,\n\nL\'export est corrigé.\n  — l\'équipe');
    expect(read('x'.repeat(MAX_DRAFT + 500))).toHaveLength(MAX_DRAFT);
    expect(read(['a'])).toBe(''); expect(read('   ')).toBe('');
  });
  test('la consigne de fin dit quand rendre un texte à copier, et où laisser un fichier', () => {
    const p = taskPrompt('', 'Rédige la réponse au client.', 'C:\\taches\\abc');
    expect(p.split('\n')[0]).toBe(taskHead());                     // la marque du classement reste la première ligne
    expect(p).toMatch(/`draft`.*« Copier ».*Tu ne l'envoies nulle part/);
    expect(p).toMatch(/dossier de cette tâche.*C:\\taches\\abc.*`file`/);
    expect(taskPrompt('', 'x')).not.toMatch(/dossier de cette tâche/);   // sans dossier nommé : rien n'en est dit
  });
});

describe('liens vers un fichier de la tâche', () => {
  test('un nom seul, d\'une sorte que la page ouvre ; jamais un chemin, un fichier caché ni task.json', () => {
    const v = [{ label: 'Export', file: 'export.csv' }, { label: 'Chemin', file: 'C:\\secret\\a.txt' }, { label: 'Remonte', file: '..\\a.txt' }, { label: 'Sous-dossier', file: 'a/b.txt' }, { label: 'Caché', file: '.pass-out' },
      { label: 'Tâche', file: 'task.json' }, { label: 'Programme', file: 'a.exe' }, { file: 'notes.md' }, { label: 'Les deux', url: 'https://example.com/a', file: 'b.txt' }, { label: 'Nombre', file: 7 }];
    expect(safeLinks(v, true)).toEqual([{ label: 'Export', file: 'export.csv' }, { label: 'notes.md', file: 'notes.md' }, { label: 'Les deux', url: 'https://example.com/a' }]);
    expect(safeLinks(v, false).filter((l) => l.file)).toEqual([{ label: 'Export', file: 'export.csv' }, { label: 'notes.md', file: 'notes.md' }]);
    expect(safeLinks(v, false).find((l) => l.label === 'Chemin')).toEqual({ label: 'Chemin' });       // créé : reste lisible, sans lien
  });
  test('un fichier qui n\'est pas dans le dossier n\'est pas un lien : il tombe, ou reste en texte', () => {
    const l = [{ label: 'A', file: 'a.csv' }, { label: 'B', file: 'b.csv' }, { label: 'C', url: 'https://example.com/c' }];
    expect(keptLinks(l, ['a.csv'], true)).toEqual([{ label: 'A', file: 'a.csv' }, { label: 'C', url: 'https://example.com/c' }]);
    expect(keptLinks(l, ['a.csv'], false)).toEqual([{ label: 'A', file: 'a.csv' }, { label: 'B' }, { label: 'C', url: 'https://example.com/c' }]);
  });
});

describe('ce qu\'une tâche finie laisse', () => {
  test('texte à copier dans draft.txt, fichier cité servi par son nom, fichier absent écarté, long compte rendu gardé en entier', async () => {
    const f = fake(); const { tasks, root } = make({ spawn: f.spawn });
    const id = (await tasks.start({ kind: 'rapport', text: 'Synthèse du mois, et la réponse au client.' }, 'page')).body.id as string;
    const c = f.calls[0]!;
    expect(c.prompt).toContain(join(root, id));                     // la session sait où est son dossier
    writeFileSync(join(c.runDir, 'export.csv'), 'mois;total\n11;42\n');
    const report = '# Synthèse\n\n' + Array.from({ length: 6000 }, (_, i) => `- ligne ${i} : ${'détail '.repeat(8)}`).join('\n') + '\n\nFIN DU COMPTE RENDU';
    const so = { state: 'done', summary: 'Synthèse rendue.', report, draft: 'Bonjour,\n\nL\'export est corrigé.',
      created: [{ label: 'Tableau', file: 'export.csv' }, { label: 'Fantôme', file: 'absent.csv' }],
      links: [{ label: 'PR 412', url: 'https://git.example.com/equipe/app/pull/412' }, { label: 'Le tableau', file: 'export.csv' }, { label: 'Ailleurs', file: 'absent.csv' }, { label: 'Hors dossier', file: '..\\..\\secret.txt' }] };
    c.done({ code: 0, out: out({ structured_output: so, result: JSON.stringify(so) }), timedOut: false }); await wait();
    const t = saved(root, id);
    expect(t.files).toEqual(['report.md', 'draft.txt', 'export.csv']);
    expect(t.created).toEqual([{ label: 'Tableau', file: 'export.csv' }, { label: 'Fantôme' }]);
    expect(t.links).toEqual([{ label: 'PR 412', url: 'https://git.example.com/equipe/app/pull/412' }, { label: 'Le tableau', file: 'export.csv' }]);
    expect(report.length).toBeGreaterThan(300_000);
    expect(tasks.file(id, 'report.md').body!.toString('utf8')).toBe(report + '\n');       // entier, tel qu'écrit
    expect(tasks.file(id, 'draft.txt').body!.toString('utf8')).toBe('Bonjour,\n\nL\'export est corrigé.\n');
    expect(tasks.file(id, 'export.csv').status).toBe(200); expect(tasks.file(id, 'absent.csv').status).toBe(404);
    expect(tasks.file(id, '..\\..\\secret.txt').status).toBe(403);
    // La liste porte les liens et les noms de fichiers, jamais le texte du compte rendu ni celui du brouillon.
    const v = shown(tasks);
    expect(v).toMatchObject({ files: t.files, links: t.links, created: t.created, costUsd: 0.06, costFrom: null });
    expect(JSON.stringify(v)).not.toContain('FIN DU COMPTE RENDU'); expect(JSON.stringify(v)).not.toContain('L\'export est corrigé');
  });
  test('sans texte à copier : pas de draft.txt', async () => {
    const f = fake(); const { tasks, root } = make({ spawn: f.spawn });
    const id = (await tasks.start({ kind: 'rapport', text: 'x' }, 'page')).body.id as string;
    f.calls[0]!.done({ code: 0, out: out({ structured_output: { state: 'done', summary: 's', report: 'r' } }), timedOut: false }); await wait();
    expect(saved(root, id).files).toEqual(['report.md']);
  });
});

describe('coût d\'une tâche finie sans réponse', () => {
  test('arrêtée : le dernier relevé de son transcript, dit comme tel ; sans relevé : inconnu', async () => {
    const f = fake(); const asked: string[] = [];
    const { tasks, root } = make({ spawn: f.spawn, owns: () => true, cost: (id) => { asked.push(id); return 0.1234; } });
    const id = (await tasks.start({ kind: 'rapport', text: 'x' }, 'page')).body.id as string;
    tasks.stop(id); f.calls[0]!.done({ code: 1, out: '', timedOut: false }); await wait();
    expect(saved(root, id)).toMatchObject({ state: 'stopped', costUsd: 0.12, costFrom: 'transcript' });
    expect(shown(tasks)).toMatchObject({ costUsd: 0.12, costFrom: 'transcript' }); expect(asked).toEqual([id]);
    const g = fake(); const none = make({ spawn: g.spawn, owns: () => true });
    const id2 = (await none.tasks.start({ kind: 'rapport', text: 'x' }, 'page')).body.id as string;
    none.tasks.stop(id2); g.calls[0]!.done({ code: 1, out: '', timedOut: false }); await wait();
    expect(saved(none.root, id2)).toMatchObject({ state: 'stopped', costUsd: null, costFrom: null });
  });
  test('délai dépassé et interrompue : lu aussi ; une lecture qui échoue ne casse pas la fin', async () => {
    const f = fake(); const { tasks, root } = make({ spawn: f.spawn, cost: () => 2 });
    const id = (await tasks.start({ kind: 'rapport', text: 'x' }, 'page')).body.id as string;
    f.calls[0]!.done({ code: null, out: '', timedOut: true }); await wait();
    expect(saved(root, id)).toMatchObject({ state: 'timeout', costUsd: 2, costFrom: 'transcript' });
    const g = fake(); const bad = make({ spawn: g.spawn, cost: () => { throw new Error('illisible'); } });
    const id2 = (await bad.tasks.start({ kind: 'rapport', text: 'x' }, 'page')).body.id as string;
    g.calls[0]!.done({ code: null, out: '', timedOut: false, interrupted: true }); await wait();
    expect(saved(bad.root, id2)).toMatchObject({ state: 'interrupted', costUsd: null, costFrom: null });
  });
  test('la réponse finale donne le coût : le transcript n\'est pas lu ; jamais partie : pas lu non plus', async () => {
    const f = fake(); let asked = 0; const { tasks, root } = make({ spawn: f.spawn, cost: () => { asked++; return 9; } });
    const id = (await tasks.start({ kind: 'rapport', text: 'x' }, 'page')).body.id as string;
    f.calls[0]!.done({ code: 0, out: out({ structured_output: { state: 'done', summary: 's' } }), timedOut: false }); await wait();
    expect(saved(root, id)).toMatchObject({ costUsd: 0.06, costFrom: null });
    const id2 = (await tasks.start({ kind: 'rapport', text: 'x' }, 'page')).body.id as string;
    f.calls[1]!.done({ code: null, out: '', timedOut: false, error: 'claude introuvable' }); await wait();
    expect(saved(root, id2)).toMatchObject({ state: 'nostart', costUsd: null, costFrom: null }); expect(asked).toBe(0);
  });
  test('task.json d\'avant (sans `costFrom`) : relu comme avant', () => {
    expect(readTask(JSON.stringify({ id: '0f8fad5b-d9cb-469f-a165-70867728950e', kind: { id: 'read' }, startedAt: 5, state: 'done', costUsd: 0.5 }))).toMatchObject({ costUsd: 0.5, costFrom: null });
  });
  test('transcript : le dernier relevé `cost-state` ; lu par la fin quand le fichier est gros ; aucun relevé ou pas de fichier : null', () => {
    const line = (usd: number): string => JSON.stringify({ type: 'cost-state', sessionId: 's', totalCostUSD: usd, totalAPIDuration: 1, totalToolDuration: 0, totalLinesAdded: 0, totalLinesRemoved: 0, modelUsage: {} });
    const msg = JSON.stringify({ parentUuid: null, type: 'user', timestamp: '2026-11-20T08:00:00.000Z', message: { role: 'user', content: 'x'.repeat(400) } });
    const f = join(dir, 'transcript.jsonl');
    writeFileSync(f, [msg, line(0.5), msg, line(1.25), ''].join('\n'));
    expect(transcriptCost(f)).toBe(1.25);
    expect(transcriptCost(f, 300)).toBe(1.25);                       // seule la fin est lue : la première ligne, coupée, est ignorée
    writeFileSync(f, [msg, msg, ''].join('\n')); expect(transcriptCost(f)).toBeNull();   // process tué avant d'écrire son relevé
    expect(transcriptCost(join(dir, 'absent.jsonl'))).toBeNull();
  });
});

describe('types donnés en exemple', () => {
  const here = (p: string): string => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
  const env = { home: 'C:\\Users\\moi', localAppData: 'C:\\Users\\moi\\AppData\\Local', temp: 'C:\\Temp' };
  /** Les blocs `"headless": { … }` du README. */
  const blocks = [...here('../../README.md').replace(/\r\n/g, '\n').matchAll(/```json\n("headless": \{[\s\S]*?)\n```/g)].map((m) => (JSON.parse(`{${m[1]}}`) as { headless: { kinds: Record<string, unknown>[] } }).headless);
  const example = (JSON.parse(here('../config.example.json')) as { modules: { headless: { kinds: Record<string, unknown>[] } } }).modules.headless;
  test('README : le type « créer un ticket », puis les quatre du lot — geste sur un ticket, rapport, revue de code, page de suivi', () => {
    expect(blocks.map((b) => b.kinds.map((k) => k.id))).toEqual([['ticket'], ['ticket-note', 'report', 'review', 'tracking-page']]);
  });
  test('aucun n\'est refusé, ni par le contrôle des options ni à la lecture du réglage', () => {
    for (const h of [...blocks, example]) {
      for (const k of h.kinds) expect(headlessArgsRefusal(k.args as string[]), String(k.id)).toBeNull();
      const m = parseHeadless(h, env)!;
      expect(m.refused).toEqual([]); expect(m.kinds.map((k) => k.id)).toEqual(['session', 'read', ...h.kinds.map((k) => k.id)]);
      // Des types RESTREINTS : chacun pose son option de permission, ses options restent telles quelles.
      expect(m.kinds.slice(2).map((k) => k.args)).toEqual(h.kinds.map((k) => k.args));
    }
  });
  test('prudents : outils nommés, serveurs MCP du type seulement, aucun outil de commande, un plafond de dépense, un délai court, ce qu\'il peut', () => {
    for (const k of blocks.flatMap((b) => b.kinds)) {
      const a = k.args as string[]; const after = (o: string): string => a[a.indexOf(o) + 1] ?? '';
      expect(a, String(k.id)).toEqual(expect.arrayContaining(['--tools', '--mcp-config', '--strict-mcp-config', '--allowedTools', '--max-budget-usd']));
      expect(after('--permission-prompts')).toBe('none');
      expect(after('--tools') + ',' + after('--allowedTools')).not.toMatch(/Bash|PowerShell|Write|Edit|\*/);
      expect(after('--allowedTools').split(',').every((t) => /^mcp__(tickets|git|wiki)__[a-z_]+$/.test(t))).toBe(true);   // noms génériques, un par un
      expect(Number(after('--max-budget-usd'))).toBeGreaterThan(0); expect(Number(k.timeoutMinutes)).toBeLessThanOrEqual(30);
      expect(String(k.can).length).toBeGreaterThan(10);
    }
  });
});
