// workCites / shellWorkDirs (state.ts) : ce qui rattache une session à un worktree — y travailler, pas le nommer.
import { describe, expect, test } from 'vitest';
import { shellWorkDirs, workCites } from '../src/state.ts';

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
