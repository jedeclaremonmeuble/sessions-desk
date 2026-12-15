// Page : fonctions PURES de l'écran « Mémoires » (🧠), extraites de app.js et exécutées seules — le tableau dressé
// à partir de ce que chaque poste a rendu, le texte d'un fichier sans son en-tête, les liens entre mémoires.
import { describe, expect, test } from 'vitest';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
const cut = (sig: string): string => {
  const m = new RegExp(`\\nfunction ${sig.replace(/[()[\]]/g, '\\$&')} \\{[\\s\\S]*?\\n\\}\\n`).exec(js);
  if (!m) throw new Error(`${sig} introuvable dans la page`);
  return m[0];
};
const line = (re: RegExp): string => { const m = re.exec(js); if (!m) throw new Error(`${re} introuvable dans la page`); return m[0] + '\n'; };
const src = line(/\nconst norm = [^\n]*/) + line(/\nconst tagSlug = [^\n]*/) + ['histRepo(cwd)', 'memSessionRepos(cwds)', 'memTypeLabel(t)', 'memRows(sources, h, now)', 'memBody(text)', 'memLinks(text, files)', 'memResume(r)', 'memGroups(rows)'].map(cut).join('');
type Row = { key: string; machine: string; project: string; pk: string; file: string; name: string; type: string; mtime: number; listed: boolean };
type Facet = { v: string; n: number };
type View = { rows: Row[]; facets: { type: Facet[]; machine: Facet[]; project: Facet[] }; total: { machines: number; projects: number; files: number; recent: number } };
const f = new Function(`${src}; return { memTypeLabel, memRows, memBody, memLinks, memGroups, memResume, memSessionRepos };`)() as {
  memSessionRepos: (cwds: string[]) => string[];
  memResume: (r: object) => { title: string; prompt: string; tags: unknown[]; note: string };
  memGroups: (rows: unknown[]) => { id: string; repo: string; project: string; cwd: string; machines: string[]; counts: Record<string, number>; n: number; last: number; flight: Row[]; rest: Row[] }[];
  memTypeLabel: (t: string) => string;
  memRows: (sources: unknown[], h: Record<string, unknown>, now: number) => View;
  memBody: (text: string) => string;
  memLinks: (text: string, files: { file: string; name?: string }[]) => { text: string; links: { label: string; file: string }[] };
};
const H = { q: '', type: '', machine: '', project: '', days: 0 };
const DAY = 86400000, now = 100 * DAY;
const file = (name: string, type: string, daysAgo: number, more: object = {}): object => ({ file: name + '.md', name, description: 'à propos de ' + name, type, size: 10, mtime: now - daysAgo * DAY, listed: true, ...more });
const SRC = [
  { machine: '', view: { projects: [
    { id: 'C--code-depot', cwd: 'C:\\code\\depot', files: [file('export-factures', 'project', 1), file('regle-commit', 'feedback', 40), { ...file('MEMORY', 'index', 2), file: 'MEMORY.md', name: 'MEMORY.md' }] },
    { id: 'C--code-outils', cwd: '', files: [file('note', '', 3, { listed: false })] }] } },
  { machine: 'portable', view: { projects: [{ id: 'C--code-depot', cwd: 'C:\\code\\depot', files: [file('migration', 'project', 0.5), file('préférences', 'user', 200)] }] } },
  { machine: 'fixe', error: 'down' },
];

describe('tableau', () => {
  test('tous les postes lus, du plus récemment modifié au plus ancien ; un poste non lu ne compte pas', () => {
    const v = f.memRows(SRC, H, now);
    expect(v.rows.map((r) => r.key)).toEqual(['portable|C--code-depot|migration.md', '|C--code-depot|export-factures.md', '|C--code-depot|MEMORY.md', '|C--code-outils|note.md', '|C--code-depot|regle-commit.md', 'portable|C--code-depot|préférences.md']);
    expect(v.total).toEqual({ machines: 2, projects: 3, files: 6, recent: 4 });
    expect(v.rows[3]).toMatchObject({ type: 'other', listed: false, pk: '|C--code-outils', indexed: false });
    expect(v.rows[1]).toMatchObject({ name: 'export-factures', indexed: true });
  });
  test('le même dossier sur deux postes : deux projets distincts', () => {
    expect(f.memRows(SRC, { ...H, project: 'portable|C--code-depot' }, now).rows.map((r) => r.name)).toEqual(['migration', 'préférences']);
    expect(f.memRows(SRC, { ...H, machine: '.' }, now).rows.every((r) => r.machine === '')).toBe(true);
    expect(f.memRows(SRC, { ...H, machine: 'portable' }, now).rows).toHaveLength(2);
  });
  test('sorte, période, mots (sans accent ni casse, tous exigés)', () => {
    expect(f.memRows(SRC, { ...H, type: 'project' }, now).rows.map((r) => r.name)).toEqual(['migration', 'export-factures']);
    expect(f.memRows(SRC, { ...H, type: 'other' }, now).rows.map((r) => r.name)).toEqual(['note']);
    expect(f.memRows(SRC, { ...H, days: 7 }, now).rows).toHaveLength(4);
    expect(f.memRows(SRC, { ...H, q: 'PREFERENCES portable' }, now).rows.map((r) => r.name)).toEqual(['préférences']);
    expect(f.memRows(SRC, { ...H, q: 'depot export' }, now).rows.map((r) => r.name)).toEqual(['export-factures']);
    expect(f.memRows(SRC, { ...H, q: 'absent' }, now).rows).toEqual([]);
  });
  test('chaque liste de choix est comptée sans son propre filtre, avec les autres', () => {
    const v = f.memRows(SRC, { ...H, type: 'project', machine: 'portable' }, now);
    expect(v.facets.type.map((x) => [x.v, x.n])).toEqual([['project', 1], ['user', 1]]);
    expect(v.facets.machine.map((x) => [x.v, x.n])).toEqual([['.', 1], ['portable', 1]]);
    expect(v.facets.project.map((x) => [x.v, x.n])).toEqual([['portable|C--code-depot', 1]]);
  });
  test('rien de lu, ou des réponses mal formées : un tableau vide', () => {
    expect(f.memRows([], H, now)).toMatchObject({ rows: [], total: { machines: 0, projects: 0, files: 0, recent: 0 } });
    expect(f.memRows([null, { machine: 'x' }, { machine: 'y', view: { projects: [null, { id: 'p' }, { id: 'q', files: [null, {}] }] } }], H, now).rows).toEqual([]);
  });
  test('sortes telles qu’elles se lisent', () => {
    expect(['project', 'feedback', 'user', 'reference', 'index', 'other', ''].map(f.memTypeLabel)).toEqual(['projet', 'consigne', 'utilisateur', 'référence', 'index', 'autre', 'autre']);
  });
});

describe('synthèse par projet', () => {
  test('un bloc par projet, tous postes confondus, le plus récemment modifié d’abord ; « en cours » = sorte projet', () => {
    const g = f.memGroups(f.memRows(SRC, H, now).rows);
    expect(g.map((x) => [x.id, x.machines, x.n])).toEqual([['c--code-depot', ['', 'portable'], 5], ['c--code-outils', [''], 1]]);
    expect(g[0]).toMatchObject({ project: 'C--code-depot', cwd: 'C:\\code\\depot', counts: { project: 2, feedback: 1, user: 1, index: 1 }, last: now - 0.5 * DAY });
    expect(g[0]!.flight.map((r) => r.name)).toEqual(['migration', 'export-factures']);
    expect(g[0]!.rest.map((r) => r.name)).toEqual(['regle-commit', 'préférences']);   // l'index est compté, pas listé
    expect(g[1]).toMatchObject({ cwd: '', flight: [], counts: { other: 1 } });
  });
  test('un worktree est rangé avec son dépôt, dont il ne prend pas le chemin', () => {
    const rows = [{ project: 'C--code-depot--claude-worktrees-essai', cwd: 'C:\\code\\depot\\.claude\\worktrees\\essai', machine: '', type: 'project', mtime: 5, key: 'a' },
      { project: 'C--code-depot', cwd: 'C:\\code\\depot', machine: '', type: 'feedback', mtime: 3, key: 'b' }];
    expect(f.memGroups(rows)).toMatchObject([{ id: 'c--code-depot', project: 'C--code-depot', cwd: 'C:\\code\\depot', n: 2, last: 5 }]);
    expect(f.memGroups([rows[0]])).toMatchObject([{ project: 'C--code-depot', cwd: '' }]);
    expect(f.memGroups([])).toEqual([]);
  });
  test('regroupé par dépôt git : deux dossiers du même dépôt font un bloc, deux dépôts de même nom de dossier en font deux', () => {
    const row = (key: string, machine: string, project: string, repo: string, mtime: number) => ({ key, machine, project, repo, cwd: '', type: 'project', mtime });
    const g = f.memGroups([row('a', '', 'C--code-depot', 'example.com/equipe/depot', 9), row('b', 'portable', '-home-moi-clone', 'example.com/equipe/depot', 8),
      row('c', '', 'C--code-depot--claude-worktrees-essai', 'example.com/equipe/depot', 7), row('d', 'portable', '-home-moi-outils', 'example.com/equipe/outils', 6),
      row('e', 'fixe', '-home-moi-outils', 'example.com/autre/outils', 5), row('f', '', 'C--notes', '', 4)]);
    expect(g.map((x) => [x.id, x.repo, x.machines, x.n])).toEqual([['repo:example.com/equipe/depot', 'example.com/equipe/depot', ['', 'portable'], 3],
      ['repo:example.com/equipe/outils', 'example.com/equipe/outils', ['portable'], 1], ['repo:example.com/autre/outils', 'example.com/autre/outils', ['fixe'], 1], ['c--notes', '', [''], 1]]);
  });
  test('dépôt inconnu sur un poste : le dossier rejoint le dépôt que ce même dossier a ailleurs, sauf s’il y en a deux', () => {
    const row = (key: string, machine: string, project: string, repo: string) => ({ key, machine, project, repo, cwd: '', type: 'project', mtime: 1 });
    expect(f.memGroups([row('a', '', 'C--code-depot', 'example.com/equipe/depot'), row('b', 'portable', 'c--code-depot', ''), row('c', 'portable', 'C--code-depot--claude-worktrees-x', '')])
      .map((x) => [x.id, x.n])).toEqual([['repo:example.com/equipe/depot', 3]]);
    expect(f.memGroups([row('a', '', 'C--code-depot', 'example.com/equipe/depot'), row('b', 'fixe', 'C--code-depot', 'example.com/autre/depot'), row('c', 'portable', 'C--code-depot', '')])
      .map((x) => [x.id, x.n])).toEqual([['c--code-depot', 1], ['repo:example.com/autre/depot', 1], ['repo:example.com/equipe/depot', 1]]);
  });
});

describe('sessions liées à un bloc', () => {
  test('le bloc garde tous ses chemins de travail ; chacun donne le dépôt sous lequel ses sessions sont rangées', () => {
    const row = (key: string, machine: string, project: string, cwd: string) => ({ key, machine, project, cwd, repo: 'example.com/equipe/depot', type: 'project', mtime: 1 });
    const g = f.memGroups([row('a', '', 'C--code-depot-serveur', 'C:\\code\\depot\\serveur'), row('b', '', 'C--code-depot--claude-worktrees-essai', 'C:\\code\\depot\\.claude\\worktrees\\essai'),
      row('c', 'portable', '-home-moi-depot', '/home/moi/depot'), row('d', 'portable', '-home-moi-depot', '/home/moi/depot'), row('e', 'fixe', 'C--inconnu', '')]) as unknown as { cwds: string[] }[];
    expect(g).toHaveLength(1);
    expect(g[0]!.cwds).toEqual(['C:\\code\\depot\\serveur', 'C:\\code\\depot\\.claude\\worktrees\\essai', '/home/moi/depot']);
    expect(f.memSessionRepos(g[0]!.cwds)).toEqual(['serveur', 'depot']);
    expect(f.memSessionRepos(['C:\\', '', 'C:\\Mon Dépôt'])).toEqual(['mon-depot']);
    expect(f.memSessionRepos([])).toEqual([]);
  });
});

describe('reprendre un sujet dans une session', () => {
  test('chaque ligne porte le chemin de son fichier sur son poste et le dossier où reprendre', () => {
    const src = [{ machine: '', view: { dir: 'C:\\Users\\moi\\.claude\\projects\\', projects: [{ id: 'C--code-depot', cwd: 'C:\\code\\depot', start: 'C:\\code\\depot', files: [file('export', 'project', 1)] }] } },
      { machine: 'portable', view: { dir: '/home/moi/.claude/projects', projects: [{ id: '-home-moi-depot', cwd: '/home/moi/depot', files: [file('migration', 'project', 2)] }] } },
      { machine: 'ancien', view: { projects: [{ id: 'C--code-depot', files: [file('vieux', 'project', 3)] }] } }];
    expect((f.memRows(src, H, now).rows as unknown as { path: string; start: string }[]).map((r) => [r.path, r.start])).toEqual([
      ['C:\\Users\\moi\\.claude\\projects\\C--code-depot\\memory\\export.md', 'C:\\code\\depot'], ['/home/moi/.claude/projects/-home-moi-depot/memory/migration.md', ''], ['', '']]);
  });
  test('le premier message cite la mémoire par son chemin, sa description et sa date ; rien d’autre n’est présumé', () => {
    const p = f.memResume({ name: 'export-factures', file: 'export.md', description: 'Lot 2 livré', mtime: Date.UTC(2026, 0, 10, 12), path: '/home/moi/.claude/projects/p/memory/export.md', cwd: '/home/moi/depot', start: '/home/moi/depot' });
    expect(p).toMatchObject({ title: 'export-factures', tags: [] });
    expect(p.prompt).toContain('Reprends le sujet « export-factures »');
    expect(p.prompt).toContain('`/home/moi/.claude/projects/p/memory/export.md`');
    expect(p.prompt).toContain('Ce qu’elle en dit : Lot 2 livré');
    expect(p.prompt).toContain('date du 2026-01-10');
    expect(p.note).not.toMatch(/n’existe plus|pas connu/);
  });
  test('dossier du projet disparu ou inconnu : le formulaire le dit', () => {
    expect(f.memResume({ name: 'a', file: 'a.md', cwd: 'C:\\code\\depot\\.claude\\worktrees\\x', start: 'C:\\code\\depot' }).note).toContain('n’existe plus');
    const p = f.memResume({ file: 'a.md' });
    expect(p.note).toContain('pas connu');
    expect(p.prompt).toContain('« a.md »'); expect(p.prompt).toContain('`a.md`'); expect(p.prompt).not.toContain('date du');
  });
});

describe('texte d’une mémoire', () => {
  test('l’en-tête est retiré, le reste gardé tel quel', () => {
    expect(f.memBody('---\nname: a\ndescription: b\n---\n\nLe corps.\n---\nsuite\n')).toBe('Le corps.\n---\nsuite\n');
    expect(f.memBody('\uFEFF---\r\nname: a\r\n---\r\nCorps')).toBe('Corps');
    expect(f.memBody('# Titre\n\ntexte')).toBe('# Titre\n\ntexte');
    expect(f.memBody('---\nname: jamais fermé')).toBe('---\nname: jamais fermé');
  });
  test('liens vers une mémoire du même projet : fichier, ou nom entre doubles crochets', () => {
    const files = [{ file: 'export.md', name: 'export-factures' }, { file: 'regle_commit.md', name: 'regle' }];
    const r = f.memLinks('- [Export](export.md) — voir [[regle]] et [[export]]\n- [Ailleurs](autre.md), [[inconnu]], [web](https://example.com/a.md)', files);
    expect(r.links).toEqual([{ label: 'Export', file: 'export.md' }, { label: 'regle', file: 'regle_commit.md' }, { label: 'export', file: 'export.md' }]);
    expect(r.text).toBe('- `\uE0010` — voir `\uE0011` et `\uE0012`\n- [Ailleurs](autre.md), [[inconnu]], [web](https://example.com/a.md)');
  });
  test('rien n’est remplacé dans un bloc de code', () => {
    const r = f.memLinks('```\n[x](export.md)\n```\n[x](./EXPORT.md)', [{ file: 'export.md' }]);
    expect(r.text).toBe('```\n[x](export.md)\n```\n`\uE0010`');
  });
});
