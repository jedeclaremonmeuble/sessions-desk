// Page : commentaires de la relecture du diff — fonctions PURES extraites de app.js et exécutées seules : rvAnchor (ce
// qu'un commentaire garde des lignes choisies), rvLocate (les retrouver, ou « périmé »), rvLines et rvMarkdown (le
// fichier de relecture envoyé à la session).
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
const all = src('rvParse', 'text') + src('rvAnchor', 'rows, i, j') + src('rvLocate', 'c, rows') + src('rvLines', 'c') + src('rvMarkdown', 'meta, notes, W');
const { rvParse, rvAnchor, rvLocate, rvLines, rvMarkdown } = new Function(`${all}; return { rvParse, rvAnchor, rvLocate, rvLines, rvMarkdown };`)() as Record<string, (...a: any[]) => any>;

const DIFF = ['@@ -1,3 +1,4 @@', ' un', '-deux', '+DEUX', ' trois', '+quatre', '@@ -40,2 +41,2 @@', ' avant', '-fin', '\\ No newline at end of file', '+fin'].join('\n');
const rows = rvParse!(DIFF);   // rangs : 0 h · 1 un · 2 -deux · 3 +DEUX · 4 trois · 5 +quatre · 6 h · 7 avant · 8 -fin · 9 remarque · 10 +fin
const W = { title: 'Relecture', folder: 'Dossier', branch: 'Périmètre : branche', uncommitted: 'Périmètre : non commité', lines: 'Lignes', stale: 'périmé', legend: 'Légende.' };

describe('rvAnchor', () => {
  test('une ligne ajoutée, une plage (dans un sens ou l’autre), une ligne retirée', () => {
    expect(rvAnchor!(rows, 3, 3)).toEqual({ t: 'a', o: null, n: 2, eo: null, en: 2, code: ['+DEUX'] });
    expect(rvAnchor!(rows, 5, 2)).toEqual({ t: 'd', o: 2, n: null, eo: null, en: 4, code: ['-deux', '+DEUX', ' trois', '+quatre'] });
    expect(rvAnchor!(rows, 2, 2)).toMatchObject({ t: 'd', o: 2, n: null, code: ['-deux'] });
  });
  test('coupé au bloc suivant ; la remarque de git n’est pas une ligne ; un en-tête seul ne donne rien', () => {
    expect(rvAnchor!(rows, 4, 8).code).toEqual([' trois', '+quatre']);
    expect(rvAnchor!(rows, 8, 10).code).toEqual(['-fin', '+fin']);
    expect(rvAnchor!(rows, 0, 0)).toBeNull();
    expect(rvAnchor!(rows, 6, 7).code).toEqual([' avant']);
  });
});

describe('rvLocate', () => {
  test('retrouvé aux mêmes numéros avec le même texte, remarque de git enjambée', () => {
    expect(rvLocate!(rvAnchor!(rows, 2, 5), rows)).toEqual({ from: 2, to: 5 });
    expect(rvLocate!(rvAnchor!(rows, 8, 10), rows)).toEqual({ from: 8, to: 10 });
  });
  test('périmé : le texte a changé, la ligne a bougé, ou le bloc s’arrête avant la fin', () => {
    const c = rvAnchor!(rows, 3, 4);
    expect(rvLocate!(c, rvParse!(DIFF.replace('+DEUX', '+Deux')))).toBeNull();
    expect(rvLocate!(c, rvParse!(DIFF.replace('@@ -1,3 +1,4 @@', '@@ -5,3 +5,4 @@')))).toBeNull();
    expect(rvLocate!({ ...rvAnchor!(rows, 5, 5), code: ['+quatre', ' avant'] }, rows)).toBeNull();
    expect(rvLocate!({ t: 'a', o: null, n: 2, code: [] }, rows)).toBeNull();
    expect(rvLocate!(c, [])).toBeNull();
  });
});

describe('rvLines', () => {
  test('numéros du nouveau fichier ; « − » pour une ligne de l’ancien', () => {
    expect(rvLines!(rvAnchor!(rows, 3, 3))).toBe('2');
    expect(rvLines!(rvAnchor!(rows, 3, 5))).toBe('2 → 4');
    expect(rvLines!(rvAnchor!(rows, 2, 2))).toBe('−2');
    expect(rvLines!(rvAnchor!(rows, 2, 4))).toBe('−2 → 3');
  });
});

describe('rvMarkdown', () => {
  const note = (file: string, scope: string, a: number, b: number, text: string, more: object = {}) => ({ id: file + a, scope, file, ...rvAnchor!(rows, a, b), text, ...more });
  const meta = { dir: 'C:\\code\\depot', branch: 'feat/x', base: 'origin/main', from: '1234567890abcdef', head: 'abcdef1' };
  test('par périmètre, par fichier trié, dans l’ordre des lignes ; l’extrait garde ses signes', () => {
    const md = rvMarkdown!(meta, [note('z.ts', 'branch', 5, 5, 'second'), note('a.ts', 'branch', 7, 8, 'plus bas'), note('a.ts', 'branch', 2, 3, '  premier  '), note('n.md', 'uncommitted', 3, 3, 'brouillon')], W);
    expect(md.startsWith('# Relecture — feat/x\n\nDossier : `C:\\code\\depot`\n\nLégende.\n\n## Périmètre : branche (origin/main 1234567 → abcdef1)\n\n### `a.ts`\n')).toBe(true);
    expect(md.indexOf('premier')).toBeLessThan(md.indexOf('plus bas'));
    expect(md.indexOf('### `a.ts`')).toBeLessThan(md.indexOf('### `z.ts`'));
    expect(md.indexOf('### `z.ts`')).toBeLessThan(md.indexOf('## Périmètre : non commité'));
    expect(md).toContain('**Lignes −2 → 2**\n\n```diff\n-deux\n+DEUX\n```\n\npremier\n');
    expect(md.endsWith('brouillon\n')).toBe(true);
  });
  test('commentaire périmé signalé ; préfixe placé avant la légende ; aucun périmètre vide', () => {
    const md = rvMarkdown!({ ...meta, prefix: 'Corrige chaque point.' }, [note('a.ts', 'uncommitted', 3, 3, 'vu', { stale: true })], W);
    expect(md).toContain('\n\nCorrige chaque point.\n\nLégende.\n');
    expect(md).toContain('**Lignes 2** — périmé');
    expect(md).not.toContain('Périmètre : branche');
  });
  test('un extrait qui contient des accents graves est clos par une clôture plus longue', () => {
    const md = rvMarkdown!(meta, [{ id: 'x', scope: 'branch', file: 'doc.md', t: 'a', o: null, n: 1, eo: null, en: 2, code: ['+```js', '+x'], text: 'bloc' }], W);
    expect(md).toContain('\n````diff\n+```js\n+x\n````\n');
  });
});
