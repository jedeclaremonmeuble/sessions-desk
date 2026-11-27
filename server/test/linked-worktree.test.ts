// Worktree de travail rangé AILLEURS que sous `.claude\worktrees` (dossier voisin de la copie principale) : reconnu
// parce que git le liste comme worktree lié du dépôt (worktrees.ts, linkedContaining), et redéduit quand cette liste
// change, sans attendre que le transcript bouge (state.ts, linkedCites, Dashboard.meta).
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import type { Config } from '../src/config.ts';
import type { Driver } from '../src/driver.ts';
import { Dashboard, linkedCites } from '../src/state.ts';
import { inside, Worktrees } from '../src/worktrees.ts';

describe('linkedCites', () => {
  const linked = (p: string): string | null => (inside(p, 'C:\\code\\appli-chantier') ? 'C:\\code\\appli-chantier' : null);
  test('chemins absolus sous un worktree lié : sa racine, une fois, quelle que soit l’écriture', () => {
    expect(linkedCites(['C:\\code\\appli-chantier\\src\\a.ts', 'C:/code/appli-chantier', '/c/code/appli-chantier/b.ts'], linked)).toEqual(['C:\\code\\appli-chantier']);
  });
  test('relatif, hors worktree lié, ou sous `.claude\\worktrees` (déjà lu par WT_RX) : rien', () => {
    expect(linkedCites(['src\\a.ts', 'C:\\code\\appli', 'C:\\code\\appli-chantier\\.claude\\worktrees\\x\\a.ts', '/c'], linked)).toEqual([]);
  });
});

const git = (args: string[]): string => execFileSync('git', args, { windowsHide: true, encoding: 'utf8' });

describe('worktree lié voisin de la copie principale', () => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'sd-lie-')));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const main = join(root, 'appli'), side = join(root, 'appli-chantier');
  git(['init', '-q', '-b', 'main', main]);
  git(['-C', main, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'init']);
  git(['-C', main, 'worktree', 'add', '-q', '-b', 'chantier', side]);

  test('Worktrees.linkedContaining : le worktree lié qui contient le chemin, jamais la copie principale', async () => {
    const w = new Worktrees({ cfg: { newFolders: [main], home: join(root, 'home'), primary: false }, metaCache: new Map() } as never);
    expect(w.linkedContaining(join(side, 'a.ts'))).toBeNull();          // rien de relevé encore
    const g0 = w.generation;
    await w.refresh([]);
    expect(w.generation).toBeGreaterThan(g0);
    expect(inside(w.linkedContaining(join(side, 'src', 'a.ts'))!, side)).toBe(true);
    expect(w.linkedContaining(join(main, 'a.ts'))).toBeNull();
    const g1 = w.generation;
    await w.refresh([]);
    expect(w.generation).toBe(g1);                                      // liste inchangée : même génération
  }, 30000);

  test('Dashboard.meta : la session lancée dans la copie principale qui écrit dans le voisin y est rattachée, même lue avant le relevé', () => {
    const claude = join(root, 'claude'), proj = join(claude, 'projects', 'C--appli');
    mkdirSync(proj, { recursive: true }); mkdirSync(join(claude, 'state'), { recursive: true });
    const SID = '99999999-9999-4999-8999-999999999999';
    const work = JSON.stringify({ parentUuid: 'p', type: 'assistant', cwd: main, message: { content: [{ type: 'tool_use', name: 'Edit', input: { file_path: join(side, 'a.ts') } }] } }) + '\n';
    writeFileSync(join(proj, `${SID}.jsonl`), work + work);
    const d = new Dashboard({ claude, allowWrite: false, noBackground: true, suffix: '' } as unknown as Config, {} as Driver);
    let known = false, gen = 0;
    d.linkedWorktree = (p) => (known && inside(p, side) ? side : null); d.linkedGen = () => gen;
    expect(d.meta(SID).wt).toBeNull();                                  // lue avant que le poste ait relevé ses worktrees
    known = true;
    expect(d.meta(SID).wt).toBeNull();                                  // même génération : rien n'est refait
    gen = 1;
    expect(d.meta(SID).wt).toBe(side);                                  // la liste a changé : redéduit sans relire
  });
});
