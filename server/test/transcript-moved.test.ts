// Transcript déplacé en cours de session (Dashboard.meta, src/state.ts) : Claude Code range le fichier sous le dossier
// de projet du worktree où la session est entrée. Le chemin retenu n'existe plus : il est recherché, la session ne
// reste pas figée sur ce qu'on savait d'elle.
import { appendFileSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import type { Config } from '../src/config.ts';
import type { Driver } from '../src/driver.ts';
import { Dashboard } from '../src/state.ts';

describe('transcript déplacé', () => {
  const root = mkdtempSync(join(tmpdir(), 'sd-moved-'));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const first = join(root, 'projects', 'C--code-depot'), second = join(root, 'projects', 'C--code-depot--claude-worktrees-chantier-a');
  mkdirSync(first, { recursive: true }); mkdirSync(second, { recursive: true }); mkdirSync(join(root, 'state'), { recursive: true });
  const title = (t: string) => JSON.stringify({ type: 'custom-title', customTitle: t }) + '\n';
  const board = () => new Dashboard({ claude: root, allowWrite: false, noBackground: true, suffix: '' } as unknown as Config, {} as Driver);

  test('le fichier change de dossier de projet : le nouveau chemin est retrouvé et relu', () => {
    const A = '11111111-1111-4111-8111-111111111111';
    writeFileSync(join(first, `${A}.jsonl`), title('Avant'));
    const d = board();
    expect(d.meta(A)).toMatchObject({ path: join(first, `${A}.jsonl`), title: 'Avant' });
    renameSync(join(first, `${A}.jsonl`), join(second, `${A}.jsonl`));
    // Même taille qu'avant le déplacement : le chemin suit quand même.
    expect(d.meta(A).path).toBe(join(second, `${A}.jsonl`));
    appendFileSync(join(second, `${A}.jsonl`), title('Après'));
    expect(d.meta(A)).toMatchObject({ path: join(second, `${A}.jsonl`), title: 'Après' });
  });

  test('le fichier a disparu : la session garde ce qu’on savait d’elle', () => {
    const B = '22222222-2222-4222-8222-222222222222';
    writeFileSync(join(first, `${B}.jsonl`), title('Connu'));
    const d = board();
    expect(d.meta(B).title).toBe('Connu');
    rmSync(join(first, `${B}.jsonl`));
    expect(d.meta(B)).toMatchObject({ path: join(first, `${B}.jsonl`), title: 'Connu' });
  });
});
