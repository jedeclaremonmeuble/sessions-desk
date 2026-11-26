// workCites / shellWorkDirs (state.ts) : ce qui rattache une session à un worktree — y travailler, pas le nommer.
import { describe, expect, test } from 'vitest';
import { Dashboard, pickWorkWt, shellWorkDirs, workCiteParts, workCites, WORK_MSGS } from '../src/state.ts';

const W = 'C:\\code\\.claude\\worktrees\\x';
const line = (o: Record<string, unknown>, content: unknown[]) => JSON.stringify({ parentUuid: 'p', type: 'assistant', ...o, message: { content } });
const tool = (name: string, input: Record<string, unknown>) => ({ type: 'tool_use', name, input });

describe('shellWorkDirs', () => {
  test('cd, Set-Location, pushd : le dossier où la commande travaille', () => {
    expect(shellWorkDirs(`cd ${W} && npm test`)).toEqual([W]);
    expect(shellWorkDirs(`Set-Location -LiteralPath '${W}'; dotnet build`)).toEqual([W]);
    expect(shellWorkDirs('pushd "/c/code/.claude/worktrees/x" | tail')).toEqual(['/c/code/.claude/worktrees/x']);
  });
  test('git -C : seulement ce qui change le dépôt', () => {
    expect(shellWorkDirs(`git -C "${W}" commit -qm x && git -C ${W} push`)).toEqual([W, W]);
    expect(shellWorkDirs(`git -C "${W}" status --porcelain; git -C ${W} rev-parse HEAD; git -C ${W} log -1`)).toEqual([]);
  });
  test('inspection et ménage : rien', () => {
    for (const c of [`ls ${W}`, `Get-ChildItem ${W} -Recurse`, `git -C C:\\code worktree remove ${W}`, `git worktree unlock ${W}`, `$wt = '${W}'`, `Test-Path ${W}`]) expect(shellWorkDirs(c), c).toEqual([]);
  });
});

describe('workCites', () => {
  test('dossier courant, fichier écrit, commande qui y travaille', () => {
    expect(workCites(line({ cwd: W }, []))).toBe(JSON.stringify([W]));
    expect(workCites(line({}, [tool('Edit', { file_path: `${W}\\a.ts` }), tool('Write', { file_path: `${W}\\b.ts` })]))).toBe(JSON.stringify([`${W}\\a.ts`, `${W}\\b.ts`]));
    expect(workCites(line({}, [tool('Bash', { command: `cd ${W} && npm test` })]))).toBe(JSON.stringify([W]));
  });
  test('texte, lecture, recherche, inspection : rien', () => {
    expect(workCites(line({}, [{ type: 'text', text: `je regarde ${W}` }, tool('Read', { file_path: `${W}\\a.ts` }), tool('Grep', { path: W }), tool('Bash', { command: `git -C ${W} status` })]))).toBe('');
  });
  test('ligne cassée ou sans contenu', () => {
    expect(workCites('{pas du json')).toBe('');
    expect(workCites(JSON.stringify({ type: 'assistant' }))).toBe('');
  });
});

describe('workCiteParts', () => {
  test('le dossier courant à part de ce que disent les outils', () => {
    expect(workCiteParts(line({ cwd: W }, [tool('Edit', { file_path: 'C:\\code\\.claude\\worktrees\\y\\a.ts' }), tool('Read', { file_path: `${W}\\b.ts` })])))
      .toEqual({ cwd: [W], tools: ['C:\\code\\.claude\\worktrees\\y\\a.ts'] });
    expect(workCiteParts('{pas du json')).toEqual({ cwd: [], tools: [] });
  });
});

describe('pickWorkWt : le worktree de travail', () => {
  const A = 'C:\\code\\.claude\\worktrees\\lancement', B = 'C:\\code\\.claude\\worktrees\\chantier', C = 'C:\\code\\.claude\\worktrees\\autre';
  const m = (cwd: string[], tools: string[] = []) => ({ cwd, tools });
  test('rien de cité : null', () => {
    expect(pickWorkWt([])).toBeNull();
    expect(pickWorkWt([m([]), m([])])).toBeNull();
  });
  test('le dossier courant seul : il départage, comme avant', () => {
    expect(pickWorkWt([m([A]), m([A])])).toBe(A);
    expect(pickWorkWt([m([B]), m([A]), m([A])])).toBe(A);   // le plus récent cité dans au moins 2 messages
    expect(pickWorkWt([m([B]), m([A])])).toBe(B);           // à défaut, le plus récent
  });
  test('lancée dans un worktree, elle écrit dans un autre : celui où elle écrit, même si le dossier courant est sur chaque ligne', () => {
    expect(pickWorkWt([m([A]), m([A]), m([A], [B]), m([A]), m([A])])).toBe(B);
    // L'écriture est loin derrière les derniers messages : elle compte encore.
    expect(pickWorkWt([...Array.from({ length: 40 }, () => m([A])), m([A], [B])])).toBe(B);
  });
  test('elle travaille là où elle a été lancée : inchangé', () => {
    expect(pickWorkWt([m([A], [A]), m([A]), m([A], [A])])).toBe(A);
  });
  test('deux worktrees écrits : le plus récent cité dans au moins 2 messages, à défaut le plus récent', () => {
    expect(pickWorkWt([m([A], [C]), m([A], [B]), m([A], [B])])).toBe(B);
    expect(pickWorkWt([m([A], [C]), m([A], [B])])).toBe(C);
  });
  test('seuls les derniers messages d’outil comptent', () => {
    const recent = Array.from({ length: WORK_MSGS }, () => m([A], [C]));
    expect(pickWorkWt([...recent, m([A], [B]), m([A], [B])])).toBe(C);
  });
});

describe('Dashboard.gitDir : le dossier git suit la pull request', () => {
  const meta = (wt: string | null, cwd: string | null) => ({ wt, cwd }) as never;
  const PR = 'C:\\code-wt\\pr', WT = 'C:\\code\\.claude\\worktrees\\x', CWD = 'C:\\code';
  test('sans pull request relevée : worktree de travail, puis dossier de lancement, puis celui du process', () => {
    expect(Dashboard.gitDir(meta(WT, CWD), {})).toBe(WT);
    expect(Dashboard.gitDir(meta(null, CWD), { cwd: 'C:\\process' })).toBe(CWD);
    expect(Dashboard.gitDir(meta(null, null), { cwd: 'C:\\process' })).toBe('C:\\process');
  });
  test('pull request ouverte : son worktree, où que la session travaille ou ait été lancée', () => {
    expect(Dashboard.gitDir(meta(WT, CWD), {}, { dir: PR, open: true })).toBe(PR);
    expect(Dashboard.gitDir(meta(null, CWD), {}, { dir: PR, open: true })).toBe(PR);
  });
  test('pull request intégrée ou fermée : le worktree où elle travaille maintenant, sinon celui de la pull request', () => {
    expect(Dashboard.gitDir(meta(WT, CWD), {}, { dir: PR, open: false })).toBe(WT);
    expect(Dashboard.gitDir(meta(null, CWD), {}, { dir: PR, open: false })).toBe(PR);
  });
});
