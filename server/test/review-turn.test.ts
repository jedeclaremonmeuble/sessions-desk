// Relecture, périmètre « dernier tour » (review-turn.ts) : début du tour, écritures lues dans le transcript, diff
// unifié par fichier — puis un transcript jetable lu de bout en bout par Review (sous-agent compris).
import { mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { Review } from '../src/review.ts';
import { editOf, elsewhere, insideRel, lastTurnStart, ownerRoot, readLastTurn, turnFiles, turnUnified } from '../src/review-turn.ts';

const T0 = Date.parse('2026-11-20T10:00:00.000Z');
const at = (s: number): string => new Date(T0 + s * 1000).toISOString();
const user = (s: number, content: unknown, more: object = {}): string => JSON.stringify({ parentUuid: null, isSidechain: false, type: 'user', timestamp: at(s), message: { role: 'user', content }, ...more });
const result = (s: number, toolUseResult: object, more: object = {}): string => user(s, [{ type: 'tool_result', tool_use_id: 't', content: 'ok' }], { toolUseResult, ...more });
const edit = (s: number, filePath: string, hunks: object[]): string => result(s, { filePath, oldString: 'a', newString: 'b', originalFile: null, structuredPatch: hunks, userModified: false, replaceAll: false });
const create = (s: number, filePath: string, content: string): string => result(s, { type: 'create', filePath, content, structuredPatch: [], originalFile: null, userModified: false });
const hunk = (o: number, ol: number, n: number, nl: number, ...lines: string[]): object => ({ oldStart: o, oldLines: ol, newStart: n, newLines: nl, lines });

describe('début du dernier tour', () => {
  test('le dernier message reçu, pas un résultat d’outil, une ligne interne ou celle d’un sous-agent', () => {
    const lines = [user(0, 'premier message'), result(1, { stdout: 'x' }), user(2, [{ type: 'text', text: 'second\n  message' }]), result(3, { stdout: 'y' }),
      user(4, 'note interne', { isMeta: true }), user(5, 'sous-agent', { isSidechain: true }), '{"type":"assistant"}', 'ligne illisible {'];
    expect(lastTurnStart(lines)).toEqual({ index: 2, at: T0 + 2000, prompt: 'second message' });
  });
  test('aucun message : rien ; message long : coupé', () => {
    expect(lastTurnStart([result(1, { stdout: 'x' }), ''])).toBeNull();
    expect(lastTurnStart([user(0, 'x'.repeat(400))])!.prompt).toHaveLength(160);
  });
});

describe('écriture rapportée par une ligne', () => {
  test('modification : les blocs du patch, tels quels', () => {
    const e = editOf(edit(3, 'C:\\depot\\a.ts', [hunk(2, 3, 2, 3, ' un', '-deux', '+DEUX', ' trois')]))!;
    expect(e).toMatchObject({ path: 'C:\\depot\\a.ts', at: T0 + 3000, created: false });
    expect(e.hunks).toEqual([{ oldStart: 2, oldLines: 3, newStart: 2, newLines: 3, lines: [' un', '-deux', '+DEUX', ' trois'] }]);
  });
  test('création : tout le contenu en lignes ajoutées ; fichier vide : aucun bloc', () => {
    expect(editOf(create(1, 'C:\\depot\\n.md', '# titre\r\n\r\ntexte\r\n'))!.hunks).toEqual([{ oldStart: 0, oldLines: 0, newStart: 1, newLines: 3, lines: ['+# titre', '+', '+texte'] }]);
    expect(editOf(create(1, 'C:\\depot\\vide', ''))).toMatchObject({ created: true, hunks: [] });
  });
  test('autre ligne, patch absent ou mal formé : rien', () => {
    expect(editOf(result(1, { stdout: 'x' }))).toBeNull();
    expect(editOf(result(1, { filePath: 'C:\\depot\\a.ts' }))).toBeNull();
    expect(editOf(edit(1, 'C:\\depot\\a.ts', [{ oldStart: 'x', lines: [] }]))).toBeNull();
    expect(editOf('{"toolUseResult": "filePath" illisible')).toBeNull();
  });
});

describe('diff par fichier', () => {
  test('plusieurs modifications d’un fichier : l’une après l’autre, comptes cumulés', () => {
    const u = turnUnified([editOf(edit(1, 'C:\\d\\a.ts', [hunk(1, 2, 1, 2, ' a', '-b', '+B')]))!, editOf(edit(2, 'C:\\d\\a.ts', [hunk(9, 1, 9, 2, ' z', '+fin')]))!]);
    expect(u).toMatchObject({ status: 'M', add: 2, del: 1, edits: 2 });
    expect(u.text).toBe('@@ -1,2 +1,2 @@\n a\n-b\n+B\n@@ -9,1 +9,2 @@\n z\n+fin\n');
  });
  test('fichiers du dossier seulement, dans l’ordre du temps ; ceux d’ailleurs sont comptés', () => {
    const dir = process.platform === 'win32' ? 'C:\\depot' : '/depot', p = (...n: string[]): string => join(dir, ...n);
    const r = turnFiles([editOf(edit(5, p('src', 'b.ts'), [hunk(1, 1, 1, 1, '-x', '+y')]))!, editOf(create(1, p('src', 'b.ts'), 'x\n'))!, editOf(create(2, p('..', 'ailleurs', 'n.md'), 'n\n'))!, editOf(create(3, p('a.md'), 'a\n'))!], dir);
    expect(r.outside).toBe(1);
    expect(r.files.map((f) => [f.path, f.status, f.add, f.del, f.edits])).toEqual([['a.md', 'A', 1, 0, 1], ['src/b.ts', 'A', 2, 1, 2]]);
    expect(r.files[1]!.text).toBe('@@ -0,0 +1,1 @@\n+x\n@@ -1,1 +1,1 @@\n-x\n+y\n');
    expect(insideRel(dir, dir)).toBeNull(); expect(insideRel(dir, 'relatif.ts')).toBeNull();
    expect(r.outsidePaths).toEqual([p('..', 'ailleurs', 'n.md')]);
  });
  test('écrit ailleurs : par worktree connu, du plus écrit au moins écrit ; un chemin sans worktree est laissé', () => {
    const locate = (abs: string): string | null => (/wt-a/.test(abs) ? 'C:\\code\\wt-a' : /WT-B/i.test(abs) ? 'C:\\code\\wt-b' : null);
    expect(elsewhere(['C:\\code\\wt-b\\x.ts', 'C:\\code\\wt-a\\src\\a.ts', 'C:\\temp\\note.md', 'C:\\code\\wt-a\\b.ts', 'C:\\code\\WT-B\\y.ts', 'C:\\code\\wt-a\\c.ts'], locate))
      .toEqual([{ dir: 'C:\\code\\wt-a', files: 3 }, { dir: 'C:\\code\\wt-b', files: 2 }]);
    expect(elsewhere([], locate)).toEqual([]);
    expect(elsewhere(Array.from({ length: 30 }, (_, i) => `d${i}`), (x) => x)).toHaveLength(10);
  });
  test('worktree qui tient vraiment le fichier : ni fichier disparu, ni autre dépôt en chemin', () => {
    const top = process.platform === 'win32' ? 'C:\\code' : '/code', p = (...n: string[]): string => join(top, ...n);
    const containing = (abs: string): string | null => (insideRel(top, abs) !== null ? top : null);
    const disk = new Set([p('a', 'x.ts'), p('wt-neuf', '.git'), p('wt-neuf', 'src', 'y.ts'), join(top, '..', 'autre', 'z.ts')]);
    const exists = (f: string): boolean => disk.has(f);
    expect(ownerRoot(p('a', 'x.ts'), containing, exists)).toBe(top);                       // dans le worktree, rien en chemin
    expect(ownerRoot(p('wt-parti', 'x.ts'), containing, exists)).toBeNull();               // worktree supprimé : fichier disparu
    expect(ownerRoot(p('wt-neuf', 'src', 'y.ts'), containing, exists)).toBeNull();         // un autre worktree, pas encore relevé
    expect(ownerRoot(join(top, '..', 'autre', 'z.ts'), containing, exists)).toBeNull();    // dans aucun worktree relevé
    expect(ownerRoot('relatif.ts', containing, () => true)).toBeNull();
  });
});

describe('sur un transcript jetable', () => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'sd-review-turn-')));
  const dir = join(root, 'depot'), file = join(root, 'session.jsonl');
  mkdirSync(dir); mkdirSync(join(root, 'session', 'subagents'), { recursive: true });
  writeFileSync(file, [
    user(0, 'ancien message'), edit(1, join(dir, 'vieux.ts'), [hunk(1, 1, 1, 1, '-a', '+b')]),
    user(10, 'corrige le total'), edit(11, join(dir, 'total.ts'), [hunk(3, 2, 3, 2, ' x', '-1', '+2')]), 'ligne illisible {',
    create(12, join(dir, '.env'), 'CLE=fictive\n'), create(13, join(root, 'notes.md'), 'hors du dépôt\n'), edit(14, join(dir, 'total.ts'), [hunk(8, 1, 8, 2, ' y', '+3')]), '',
  ].join('\n'));
  const sub = join(root, 'session', 'subagents', 'agent-a1.jsonl');
  writeFileSync(sub, [edit(5, join(dir, 'avant.ts'), [hunk(1, 1, 1, 1, '-a', '+b')]), create(15, join(dir, 'sous-agent.ts'), 'export {};\n'), ''].join('\n'));
  utimesSync(sub, new Date(T0 + 16_000), new Date(T0 + 16_000));
  afterAll(() => { rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });

  test('lit depuis le dernier message, sous-agent compris, et ignore ce qui précède', async () => {
    const t = await readLastTurn(file);
    expect(t.start).toMatchObject({ at: T0 + 10_000, prompt: 'corrige le total' });
    expect(t.edits.map((e) => e.path.slice(root.length + 1).replace(/\\/g, '/'))).toEqual(['depot/total.ts', 'depot/.env', 'notes.md', 'depot/total.ts', 'depot/sous-agent.ts']);
  });
  test('Review : liste, diff d’un fichier, secrets jamais montrés, fichier hors liste', async () => {
    const review = new Review(), opt = { transcript: file };
    const l = await review.list(dir, 'last-turn', opt);
    expect(l.error).toBeUndefined();
    expect(l.turn).toEqual({ at: T0 + 10_000, prompt: 'corrige le total', outside: 1, edits: 5, elsewhere: [] });
    // Avec un repère de worktrees : le fichier écrit hors du dossier est rattaché au sien.
    const away = await new Review().list(dir, 'last-turn', { transcript: file, locate: (abs) => (abs.startsWith(root) ? root : null) });
    expect(away.turn!.elsewhere).toEqual([{ dir: root, files: 1 }]);
    expect(l.files.map((f) => [f.path, f.status, f.add, f.del, f.secret])).toEqual([['.env', 'A', 1, 0, true], ['sous-agent.ts', 'A', 1, 0, false], ['total.ts', 'M', 2, 1, false]]);
    expect((await review.file(dir, 'last-turn', 'total.ts', opt)).text).toBe('@@ -3,2 +3,2 @@\n x\n-1\n+2\n@@ -8,1 +8,2 @@\n y\n+3\n');
    expect((await review.file(dir, 'last-turn', '.env', opt)).error).toMatch(/secrets/);
    expect((await review.file(dir, 'last-turn', 'vieux.ts', opt)).error).toMatch(/absent de la liste/);
  });
  test('sans session, ou transcript sans message : une erreur lisible', async () => {
    const review = new Review();
    expect((await review.list(dir, 'last-turn', {})).error).toMatch(/aucune session/);
    const vide = join(root, 'vide.jsonl'); writeFileSync(vide, '{"type":"assistant"}\n');
    expect((await review.list(dir, 'last-turn', { transcript: vide })).error).toMatch(/aucun message/);
    expect((await review.list(dir, 'last-turn', { transcript: join(root, 'absent.jsonl') })).error).toBeTruthy();
  });
});
