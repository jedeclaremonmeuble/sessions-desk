// Mémoires du poste (memories.ts) : en-tête d'un fichier de mémoire, liens de l'index, chemin de travail d'un projet,
// puis le lecteur sur un dossier d'essai — jamais le vrai `~/.claude`.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { cwdFromDisk, cwdOfTranscript, encodePath, gitOfDir, indexLinks, MAX_TEXT, Memories, memoryFileOk, memoryHead, originOfConfig, projectIdOk, repoOfDir, repoOfRemote } from '../src/memories.ts';

describe('en-tête d’un fichier de mémoire', () => {
  test('clés simples, guillemets retirés, sorte au premier niveau', () => {
    expect(memoryHead('---\nname: export-factures\ndescription: "Lot 2 livré, « lot 3 » en attente : \\"go\\" du métier"\ntype: project\n---\n\nTexte.\n'))
      .toEqual({ name: 'export-factures', description: 'Lot 2 livré, « lot 3 » en attente : "go" du métier', type: 'project' });
  });
  test('sorte sous `metadata`, fins de ligne CRLF, marque d’ordre des octets', () => {
    expect(memoryHead('\uFEFF---\r\nname: regle-commit\r\ndescription: Toujours un pathspec\r\nmetadata: \r\n  node_type: memory\r\n  type: feedback\r\n  originSessionId: abc\r\n---\r\ncorps'))
      .toEqual({ name: 'regle-commit', description: 'Toujours un pathspec', type: 'feedback' });
  });
  test('un `type` imbriqué ailleurs que sous `metadata` ne compte pas ; une sorte inconnue reste vide', () => {
    expect(memoryHead('---\nname: a\nautre:\n  type: project\n---\n').type).toBe('');
    expect(memoryHead('---\nname: a\ntype: Brouillon\n---\n').type).toBe('');
    expect(memoryHead('---\nname: a\ntype: Reference\n---\n').type).toBe('reference');
  });
  test('sans en-tête : le premier titre et la première ligne de texte', () => {
    expect(memoryHead('# Archive — entrées closes\n\nArchivées le 01/02 :\n\n- une ligne\n')).toEqual({ name: 'Archive — entrées closes', description: 'Archivées le 01/02 :', type: '' });
    expect(memoryHead('')).toEqual({ name: '', description: '', type: '' });
  });
  test('en-tête coupé (fichier lu en partie) : ce qui a été lu, sans erreur', () => {
    expect(memoryHead('---\nname: long\ndescription: début')).toEqual({ name: 'long', description: 'début', type: '' });
  });
});

describe('index MEMORY.md', () => {
  test('fichier cité → accroche ; un chemin, une adresse ou un doublon ne comptent pas', () => {
    const m = indexLinks(['# Index', '- [Export](export-factures.md) — lot 2 livré', '- [Règle](./regle%20commit.md): toujours un pathspec',
      '- [Ailleurs](../secret.md) — refusé', '- [Web](https://example.com/page.md) — refusé', '- [Bis](EXPORT-FACTURES.md) — doublon', 'Voir [A](a.md) · [B](b.md) (clos)'].join('\n'));
    expect([...m]).toEqual([['export-factures.md', 'lot 2 livré'], ['regle commit.md', 'toujours un pathspec'], ['a.md', '· [B](b.md) (clos)'], ['b.md', '(clos)']]);
  });
});

describe('noms admis', () => {
  test('un seul segment, jamais un chemin', () => {
    expect(projectIdOk('C--code-mon-depot')).toBe(true);
    for (const v of ['', '.', '..', 'a/b', 'a\\b', 'C:', null, 12]) expect(projectIdOk(v), String(v)).toBe(false);
    expect(memoryFileOk('MEMORY.md')).toBe(true);
    expect(memoryFileOk('feedback_règle commit.md')).toBe(true);
    for (const v of ['', '.md', '.cache.md', '../a.md', 'a/b.md', 'a\\b.md', 'a.txt', 'C:a.md', 'a.md:flux', null]) expect(memoryFileOk(v), String(v)).toBe(false);
  });
});

describe('chemin de travail d’un projet', () => {
  test('lu dans une ligne de transcription, échappements compris', () => {
    expect(cwdOfTranscript('{"type":"user","cwd":"C:\\\\code\\\\mon-depot","sessionId":"x"}')).toBe('C:\\code\\mon-depot');
    expect(cwdOfTranscript('{"type":"summary"}')).toBe('');
  });
});

describe('chemin de travail retrouvé sur le disque', () => {
  const TREE: Record<string, string[]> = { 'C:\\': ['code', 'code-mon', 'Users'], 'C:\\code': ['mon-depot', 'mon', 'autre_depot'], 'C:\\code\\mon': ['vide'], 'C:\\code-mon': [],
    '/': ['home'], '/home': ['moi'], '/home/moi': ['mon.depot'] };
  const list = async (d: string): Promise<string[]> => { const v = TREE[d]; if (!v) throw new Error('absent'); return v; };
  test('le dossier existant dont le nom encodé est l’identifiant ; le plus long d’abord, retour en arrière sinon', async () => {
    expect(encodePath('C:\\code\\mon-depot')).toBe('C--code-mon-depot');
    expect(await cwdFromDisk('C--code-mon-depot', list)).toBe('C:\\code\\mon-depot');
    expect(await cwdFromDisk('c--Code-autre-depot', list)).toBe('C:\\code\\autre_depot');
    expect(await cwdFromDisk('C--code-mon-vide', list)).toBe('C:\\code\\mon\\vide');
    expect(await cwdFromDisk('-home-moi-mon-depot', list)).toBe('/home/moi/mon.depot');
  });
  test('rien de tel sur ce poste : vide, jamais un chemin deviné', async () => {
    expect(await cwdFromDisk('C--code-absent', list)).toBe('');
    expect(await cwdFromDisk('D--code', list)).toBe('');
    expect(await cwdFromDisk('sans-racine', list)).toBe('');
  });
  test('un arbre sans fin s’arrête au plafond de lectures', async () => {
    let n = 0;
    expect(await cwdFromDisk('C-' + '-a'.repeat(500) + '-z', async () => { n++; return ['a']; })).toBe('');
    expect(n).toBeLessThanOrEqual(60);
  });
});

describe('dépôt git d’un projet', () => {
  test('adresse d’origine → nom commun à tous les postes, sans protocole ni identifiants', () => {
    for (const u of ['https://example.com/Equipe/Depot.git', 'https://moi:jeton@example.com/equipe/depot', 'git@example.com:equipe/depot.git', 'ssh://git@example.com:2222/equipe/depot.git/', 'example.com:equipe/depot'])
      expect(repoOfRemote(u), u).toBe('example.com/equipe/depot');
    expect(repoOfRemote('https://example.com/groupe/sous-groupe/depot.git')).toBe('example.com/groupe/sous-groupe/depot');
    for (const u of ['', 'C:\\code\\depot', 'C:/code/depot', '/home/moi/depot.git', '../depot', 'file:///home/moi/depot', 'https://example.com/', 'https://example.com/a b'])
      expect(repoOfRemote(u), u).toBe('');
  });
  test('origine lue dans la configuration du dépôt', () => {
    expect(originOfConfig('[core]\n\tbare = false\n[remote "amont"]\n\turl = https://example.com/x/amont.git\n[remote "origin"]\n\tfetch = +refs/*\n\turl = "https://example.com/x/depot.git"\n[branch "main"]\n\turl = non\n')).toBe('https://example.com/x/depot.git');
    expect(originOfConfig('[remote "amont"]\n\turl = https://example.com/x/amont.git\n')).toBe('');
    expect(originOfConfig('')).toBe('');
  });
  test('le dépôt se trouve en remontant ; un worktree lié mène au dépôt commun, un dossier supprimé à celui qui le portait', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sd-mem-git-'));
    try {
      const read = async (f: string): Promise<string | null> => { try { return readFileSync(f, 'utf8'); } catch { return null; } };
      const depot = join(root, 'depot'), admin = join(depot, '.git', 'worktrees', 'essai'), lie = join(root, 'ailleurs', 'essai');
      mkdirSync(admin, { recursive: true }); mkdirSync(join(depot, 'src', 'a'), { recursive: true }); mkdirSync(lie, { recursive: true });
      writeFileSync(join(depot, '.git', 'config'), '[remote "origin"]\n\turl = git@example.com:equipe/depot.git\n');
      writeFileSync(join(admin, 'commondir'), '../..\n'); writeFileSync(join(lie, '.git'), `gitdir: ${admin}\n`);
      mkdirSync(join(root, 'sans-origine', '.git'), { recursive: true }); writeFileSync(join(root, 'sans-origine', '.git', 'config'), '[core]\n');
      for (const d of [depot, join(depot, 'src', 'a'), lie, join(depot, '.claude', 'worktrees', 'retire')]) expect(await repoOfDir(d, read), d).toBe('example.com/equipe/depot');
      expect(await repoOfDir(join(root, 'sans-origine', 'sous'), read)).toBe('');
      expect(await gitOfDir(join(depot, '.claude', 'worktrees', 'retire'), read)).toEqual({ repo: 'example.com/equipe/depot', top: depot });
      expect(await gitOfDir(lie, read)).toMatchObject({ top: lie });
      expect(await gitOfDir(join(root, 'sans-origine', 'sous'), read)).toEqual({ repo: '', top: join(root, 'sans-origine') });
      expect(await repoOfDir('', read)).toBe('');
      expect(await repoOfDir('\\\\serveur\\partage\\depot', async () => { throw new Error('un partage réseau ne se lit pas'); })).toBe('');
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});

describe('lecteur', () => {
  const root = mkdtempSync(join(tmpdir(), 'sd-mem-'));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const put = (project: string, file: string, text: string, at: number): void => {
    const dir = join(root, project, 'memory'); mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, file), text); utimesSync(join(dir, file), at / 1000, at / 1000);
  };
  const T0 = Date.UTC(2026, 0, 10);
  put('C--code-depot', 'MEMORY.md', '# Index\n- [Export](export.md) — lot 2 livré\n', T0 + 3000);
  put('C--code-depot', 'export.md', '---\nname: export-factures\ndescription: Lot 2 livré\ntype: project\n---\nLe corps.\n', T0 + 5000);
  put('C--code-depot', 'orphelin.md', '# Note libre\n\nSans en-tête.\n', T0 + 1000);
  put('C--code-depot', 'notes.txt', 'pas une mémoire', T0);
  put('C--autre', 'regle.md', '---\nname: regle\nmetadata:\n  type: feedback\n---\n', T0 + 9000);
  mkdirSync(join(root, 'C--vide', 'memory'), { recursive: true });
  mkdirSync(join(root, 'C--sans-memoire'), { recursive: true });
  mkdirSync(join(root, 'C--code-depot', 'memory', 'sous-dossier.md'), { recursive: true });
  writeFileSync(join(root, 'C--code-depot', 'abc.jsonl'), '{"type":"user","cwd":"C:\\\\code\\\\depot"}\n');
  writeFileSync(join(root, 'secret.md'), 'hors de tout dossier de mémoire');

  test('un projet par dossier qui a des mémoires, le plus récemment modifié d’abord ; fichiers par date', async () => {
    const v = await new Memories(root).view(T0);
    expect(v.projects.map((p) => p.id)).toEqual(['C--autre', 'C--code-depot']);
    expect(v.projects[0]).toMatchObject({ cwd: '', files: [{ file: 'regle.md', name: 'regle', type: 'feedback', listed: false, mtime: T0 + 9000 }] });
    const p = v.projects[1]!;
    expect(p.cwd).toBe('C:\\code\\depot');
    expect(p.files.map((f) => [f.file, f.name, f.description, f.type, f.listed])).toEqual([
      ['export.md', 'export-factures', 'Lot 2 livré', 'project', true],
      ['MEMORY.md', 'MEMORY.md', '', 'index', true],
      ['orphelin.md', 'Note libre', 'Sans en-tête.', '', false],
    ]);
  });
  test('sans description, l’accroche de l’index la remplace ; un fichier changé est relu', async () => {
    const m = new Memories(root);
    put('C--code-depot', 'export.md', '---\nname: export-factures\ntype: project\n---\n', T0 + 6000);
    expect((await m.view(T0)).projects[1]!.files[0]).toMatchObject({ file: 'export.md', description: 'lot 2 livré', mtime: T0 + 6000 });
    put('C--code-depot', 'export.md', '---\nname: export-factures\ndescription: Lot 3 en cours\ntype: project\n---\n', T0 + 7000);
    expect((await m.view(T0)).projects[1]!.files[0]!.description).toBe('lot 2 livré');   // même passe gardée quelques secondes
    expect((await m.view(T0 + Memories.FRESH_MS)).projects[1]!.files[0]!.description).toBe('Lot 3 en cours');
  });
  test('dossier où reprendre : le chemin de travail s’il existe, sinon le dossier du dépôt qui le portait', async () => {
    const base = mkdtempSync(join(tmpdir(), 'sd-mem-start-'));
    try {
      const projects = join(base, 'projects'), depot = join(base, 'depot'), gone = join(depot, '.claude', 'worktrees', 'retire');
      mkdirSync(join(depot, '.git'), { recursive: true }); writeFileSync(join(depot, '.git', 'config'), '[remote "origin"]\n\turl = https://example.com/equipe/depot.git\n');
      for (const [id, cwd] of [['p-la', depot], ['p-parti', gone], ['p-perdu', join(base, 'nulle', 'part')]] as const) {
        mkdirSync(join(projects, id, 'memory'), { recursive: true }); writeFileSync(join(projects, id, 'memory', 'a.md'), '# a\n');
        writeFileSync(join(projects, id, 's.jsonl'), JSON.stringify({ type: 'user', cwd }) + '\n');
      }
      const v = await new Memories(projects).view(T0);
      expect(v.dir).toBe(projects);
      expect(Object.fromEntries(v.projects.map((p) => [p.id, [p.repo, p.start]]))).toEqual({ 'p-la': ['example.com/equipe/depot', depot], 'p-parti': ['example.com/equipe/depot', depot], 'p-perdu': ['', ''] });
    } finally { rmSync(base, { recursive: true, force: true }); }
  });
  test('dossier de projets absent : une liste vide, pas une erreur', async () => {
    expect(await new Memories(join(root, 'absent')).view(T0)).toEqual({ at: T0, dir: join(root, 'absent'), projects: [], more: 0 });
  });
  test('le texte d’un fichier ; rien hors du dossier de mémoire', async () => {
    const m = new Memories(root);
    expect(await m.file('C--code-depot', 'orphelin.md')).toMatchObject({ project: 'C--code-depot', file: 'orphelin.md', text: '# Note libre\n\nSans en-tête.\n', truncated: false });
    for (const [p, f] of [['C--code-depot', '../abc.jsonl'], ['C--code-depot', '..\\..\\secret.md'], ['..', 'secret.md'], ['C--code-depot', 'absent.md'], ['C--code-depot', 'notes.txt'], ['C--code-depot', 'sous-dossier.md'], ['C--code-depot/memory', 'export.md'], [null, null]])
      expect(await m.file(p, f), `${p} ${f}`).toBeNull();
  });
  test('un lien symbolique du dossier n’est ni listé ni lu', async () => {
    try { symlinkSync(join(root, 'secret.md'), join(root, 'C--code-depot', 'memory', 'lien.md'), 'file'); } catch { return; }   // sans le droit de créer un lien : rien à vérifier
    const m = new Memories(root);
    expect((await m.view(T0)).projects.flatMap((p) => p.files.map((f) => f.file))).not.toContain('lien.md');
    expect(await m.file('C--code-depot', 'lien.md')).toBeNull();
  });
  test('un fichier long est servi coupé, et le dit', async () => {
    put('C--autre', 'long.md', 'x'.repeat(MAX_TEXT + 10), T0);
    const f = await new Memories(root).file('C--autre', 'long.md');
    expect(f?.text.length).toBe(MAX_TEXT); expect(f?.truncated).toBe(true); expect(f?.size).toBe(MAX_TEXT + 10);
  });
});
