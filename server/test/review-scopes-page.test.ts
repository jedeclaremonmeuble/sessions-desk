// Page : périmètres « commits » et « dernier tour » de la relecture du diff — rvCtx (la plage de commits d'une liste)
// et le fichier de relecture (rvMarkdown) quand des commentaires portent sur ces périmètres. Fonctions PURES extraites
// de app.js et exécutées seules.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { PAGE_DIR } from './helpers.ts';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
const src = (name: string, sig: string): string => {
  const m = new RegExp(`\\nfunction ${name}\\(${sig}\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js);
  if (!m) throw new Error(`${name} introuvable dans la page`);
  return m[0];
};
const all = src('rvCtx', 'L') + src('rvLines', 'c') + src('rvMarkdown', 'meta, notes, W');
const { rvCtx, rvMarkdown } = new Function(`${all}; return { rvCtx, rvMarkdown };`)() as Record<string, (...a: any[]) => any>;
const sha = (c: string): string => c.repeat(40);

describe('rvCtx', () => {
  test('un commit, une plage ; rien hors du périmètre « commits » ou sans plage', () => {
    expect(rvCtx!({ scope: 'commits', c1: sha('a'), c2: sha('a') })).toBe('aaaaaaa');
    expect(rvCtx!({ scope: 'commits', c1: sha('a'), c2: sha('b') })).toBe('aaaaaaa → bbbbbbb');
    expect(rvCtx!({ scope: 'branch', c1: sha('a'), c2: sha('b') })).toBe('');
    expect(rvCtx!({ scope: 'commits', c1: null, c2: null })).toBe('');
    expect(rvCtx!(null)).toBe('');
  });
});

describe('rvMarkdown, les quatre périmètres', () => {
  const W = { title: 'Relecture', folder: 'Dossier', branch: 'P:branche', uncommitted: 'P:non commité', commits: 'P:commits', 'last-turn': 'P:dernier tour', lines: 'Lignes', stale: 'périmé', legend: 'Légende.' };
  const note = (scope: string, text: string, more: object = {}) => ({ id: text, scope, file: 'a.ts', t: 'a', o: null, n: 3, eo: null, en: 3, code: ['+x'], text, ...more });
  test('dans l’ordre branche, non commité, commits, dernier tour ; la plage d’un commentaire sur des commits est dite', () => {
    const md = rvMarkdown!({ dir: 'C:\\code\\depot', branch: 'feat/x' }, [note('last-turn', 'tour'), note('commits', 'plage', { ctx: 'aaaaaaa → bbbbbbb' }), note('uncommitted', 'brouillon'), note('branch', 'branche')], W);
    const at = (t: string): number => md.indexOf(t);
    expect([at('## P:branche'), at('## P:non commité'), at('## P:commits'), at('## P:dernier tour')].every((x) => x > 0)).toBe(true);
    expect(at('## P:branche')).toBeLessThan(at('## P:non commité'));
    expect(at('## P:non commité')).toBeLessThan(at('## P:commits'));
    expect(at('## P:commits')).toBeLessThan(at('## P:dernier tour'));
    expect(md).toContain('**Lignes 3** (aaaaaaa → bbbbbbb)\n');
    expect(md).toContain('**Lignes 3**\n\n```diff\n+x\n```\n\ntour\n');
  });
});
