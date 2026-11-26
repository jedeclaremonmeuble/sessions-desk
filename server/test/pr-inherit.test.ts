// Pull request héritée à la passation de contexte (src/pr-inherit.ts, Dashboard.inheritPr) : la session neuve garde le
// badge de PR de celle qu'elle continue, tant que son propre transcript n'en lie pas.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import type { Config } from '../src/config.ts';
import type { Driver } from '../src/driver.ts';
import { cleanLink, cleanWt, inheritJson, KEEP_MS, parseInherit } from '../src/pr-inherit.ts';
import { Dashboard } from '../src/state.ts';

const NOW = 1_800_000_000_000;
const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222', C = '33333333-3333-4333-8333-333333333333';
const URL = 'https://example.com/depot/pull/42';

describe('fichier des PR héritées', () => {
  test('une PR lisible : numéro entier positif et/ou adresse http(s)', () => {
    expect(cleanLink(42, URL)).toEqual({ pr: 42, prUrl: URL });
    expect(cleanLink(null, URL)).toEqual({ pr: null, prUrl: URL });
    expect(cleanLink('42', 'javascript:alert(1)')).toBeNull();
    expect(cleanLink(0, null)).toBeNull();
    expect(cleanLink(4.2, 'https://example.com/a b')).toBeNull();
  });
  test('relu : entrées illisibles, d’un autre âge ou sous un identifiant douteux ignorées', () => {
    const m = parseInherit({ [A]: { pr: 42, prUrl: URL, at: NOW }, [B]: { pr: 'x', at: NOW }, [C]: { pr: 7, prUrl: null, at: NOW - KEEP_MS - 1 }, 'pas un id': { pr: 1, prUrl: null, at: NOW } }, NOW);
    expect([...m]).toEqual([[A, { pr: 42, prUrl: URL, wt: null, at: NOW }]]);
    // Un worktree seul suffit à garder l'entrée ; un chemin qui n'en est pas un est écarté.
    const w = parseInherit({ [A]: { wt: 'C:\\code\\depot\\.claude\\worktrees\\chantier-a', at: NOW }, [B]: { wt: 'C:\\Windows\\System32', at: NOW } }, NOW);
    expect([...w]).toEqual([[A, { pr: null, prUrl: null, wt: 'C:\\code\\depot\\.claude\\worktrees\\chantier-a', at: NOW }]]);
    expect(cleanWt('/home/alex/depot/.claude/worktrees/chantier-a')).toBe('/home/alex/depot/.claude/worktrees/chantier-a');
    for (const bad of ['depot\\.claude\\worktrees\\x', 'C:\\code\\depot\\.claude\\worktrees\\x\\sous-dossier', 'C:\\code\\.claude\\worktrees\\a"b', 'C:\\code\\.claude\\worktrees\\', 42, null]) expect(cleanWt(bad), String(bad)).toBeNull();
    expect(parseInherit(null, NOW).size).toBe(0); expect(parseInherit([1], NOW).size).toBe(0);
    expect(parseInherit(JSON.parse(inheritJson(m)), NOW)).toEqual(m);
  });
});

describe('Dashboard.inheritPr', () => {
  const root = mkdtempSync(join(tmpdir(), 'sd-prh-'));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const proj = join(root, 'projects', 'C--code-depot');
  mkdirSync(proj, { recursive: true }); mkdirSync(join(root, 'state'), { recursive: true });
  const line = (o: Record<string, unknown>) => JSON.stringify(o) + '\n';
  const prLink = (n: number) => line({ type: 'pr-link', prNumber: n, prUrl: `https://example.com/depot/pull/${n}` });
  const board = () => new Dashboard({ claude: root, allowWrite: false, noBackground: true, suffix: '' } as unknown as Config, {} as Driver);

  test('la session neuve prend la PR de l’ancienne ; sa propre ligne pr-link l’emporte ensuite', () => {
    writeFileSync(join(proj, `${A}.jsonl`), line({ type: 'custom-title', customTitle: 'Chantier A' }) + prLink(42));
    writeFileSync(join(proj, `${B}.jsonl`), line({ type: 'custom-title', customTitle: 'Chantier A' }));
    const d = board();
    expect(d.meta(B)).toMatchObject({ pr: null, prUrl: null });   // déjà listée avant le report, comme dans une passation
    expect(d.inheritPr(A, B)).toBe(true);
    expect(d.meta(B)).toMatchObject({ pr: 42, prUrl: URL });
    // Un serveur redémarré (ou le serveur en lecture seule) relit la même chose.
    expect(board().meta(B)).toMatchObject({ pr: 42, prUrl: URL });
    // Deuxième passation : la PR héritée suit encore.
    writeFileSync(join(proj, `${C}.jsonl`), line({ type: 'custom-title', customTitle: 'Chantier A' }));
    expect(d.inheritPr(B, C)).toBe(true);
    expect(board().meta(C)).toMatchObject({ pr: 42 });
    // La session neuve ouvre sa propre PR : c'est elle qui compte.
    appendFileSync(join(proj, `${B}.jsonl`), prLink(57));
    expect(d.meta(B)).toMatchObject({ pr: 57, prUrl: 'https://example.com/depot/pull/57' });
    expect(board().meta(B)).toMatchObject({ pr: 57 });
  });

  test('worktree de travail : la session neuve le garde tant qu’il existe, puis prend le sien dès qu’elle travaille ailleurs', () => {
    const W1 = '66666666-6666-4666-8666-666666666666', W2 = '77777777-7777-4777-8777-777777777777', W3 = '88888888-8888-4888-8888-888888888888';
    const wt = (name: string) => join(root, 'depot', '.claude', 'worktrees', name);
    mkdirSync(wt('chantier-a'), { recursive: true }); mkdirSync(wt('chantier-b'), { recursive: true });
    // Un message de l'agent qui écrit un fichier dans le worktree (workCites : dossier courant et fichier écrit).
    const work = (dir: string) => line({ parentUuid: 'p', type: 'assistant', cwd: dir, message: { content: [{ type: 'tool_use', name: 'Edit', input: { file_path: join(dir, 'a.ts') } }] } });
    writeFileSync(join(proj, `${W1}.jsonl`), work(wt('chantier-a')) + work(wt('chantier-a')));
    writeFileSync(join(proj, `${W2}.jsonl`), line({ type: 'custom-title', customTitle: 'Chantier A' }));
    const d = board();
    const used = d.meta(W1).wt;
    expect(used?.toLowerCase()).toBe(wt('chantier-a').toLowerCase());
    expect(d.meta(W2).wt).toBeNull();
    expect(d.inheritPr(W1, W2)).toBe(true);   // sans PR : le worktree seul se transmet
    expect(d.meta(W2)).toMatchObject({ wt: used, pr: null });
    expect(board().meta(W2).wt).toBe(used);
    // La session neuve travaille dans un autre worktree : le sien l'emporte.
    appendFileSync(join(proj, `${W2}.jsonl`), work(wt('chantier-b')) + work(wt('chantier-b')));
    expect(d.meta(W2).wt?.toLowerCase()).toBe(wt('chantier-b').toLowerCase());
    // Worktree supprimé depuis : ni transmis à la passation suivante, ni repris au redémarrage.
    writeFileSync(join(proj, `${W3}.jsonl`), line({ type: 'custom-title', customTitle: 'Chantier A' }));
    expect(d.inheritPr(W1, W3)).toBe(true);
    rmSync(wt('chantier-a'), { recursive: true, force: true });
    expect(board().meta(W3).wt).toBeNull();
    expect(board().inheritPr(W3, '99999999-9999-4999-8999-999999999999')).toBe(false);
  });

  test('lancée dans un worktree partagé, elle écrit dans un autre : rattachée à celui où elle écrit', () => {
    const S1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', S2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const wt = (name: string) => join(root, 'depot', '.claude', 'worktrees', name);
    mkdirSync(wt('lancement'), { recursive: true }); mkdirSync(wt('chantier-c'), { recursive: true });
    // Le dossier courant (lancement) est sur chaque ligne ; un seul message écrit, dans un autre worktree, loin derrière.
    const say = line({ parentUuid: 'p', type: 'assistant', cwd: wt('lancement'), message: { content: [{ type: 'text', text: 'je lis' }] } });
    const write = line({ parentUuid: 'p', type: 'assistant', cwd: wt('lancement'), message: { content: [{ type: 'tool_use', name: 'Write', input: { file_path: join(wt('chantier-c'), 'a.ts') } }] } });
    writeFileSync(join(proj, `${S1}.jsonl`), say + write + say.repeat(30));
    expect(board().meta(S1).wt?.toLowerCase()).toBe(wt('chantier-c').toLowerCase());
    // Sans écriture ailleurs : le dossier courant départage, comme avant.
    writeFileSync(join(proj, `${S2}.jsonl`), say.repeat(3));
    expect(board().meta(S2).wt?.toLowerCase()).toBe(wt('lancement').toLowerCase());
  });

  test('ancienne session sans PR, ou identifiant douteux : rien de noté', () => {
    const d = board();
    const lone = '44444444-4444-4444-8444-444444444444', next = '55555555-5555-4555-8555-555555555555';
    writeFileSync(join(proj, `${lone}.jsonl`), line({ type: 'custom-title', customTitle: 'Sans PR' }));
    expect(d.inheritPr(lone, next)).toBe(false);
    expect(d.inheritPr(A, 'pas un id')).toBe(false);
    expect(d.prInherit.has(next)).toBe(false);
  });
});
