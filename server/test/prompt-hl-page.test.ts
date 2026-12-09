// Page : coloration de la saisie d'un prompt — les passages à colorer (promptMarks) et le découpage du texte
// (promptParts), extraits de app.js et exécutés seuls.
import { describe, expect, test } from 'vitest';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');
function src(name: string, sig: string): string {
  const m = new RegExp(`\\nfunction ${name}\\(${sig}\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js);
  if (!m) throw new Error(`${name} introuvable dans la page`);
  return m[0];
}
type Mark = { from: number; to: number; kind: string };
const { promptMarks, promptParts } = new Function(`${src('slashState', 'value, commands')}${src('promptMarks', 'value, commands')}${src('promptParts', 'value, marks')}
  return { promptMarks, promptParts };`)() as { promptMarks: (v: string, c: unknown[]) => Mark[]; promptParts: (v: string, m: Mark[]) => [string, string][] };

const LIST = ['/mcp', '/model', '/clear', '/plan'].map(name => ({ name, desc: '', args: '', forms: [] }));
/** Les passages colorés d'un texte : [kind, morceau]. */
const seen = (v: string, list: unknown[] = LIST): [string, string][] => promptParts(v, promptMarks(v, list)).filter(p => p[0]);

describe('promptMarks', () => {
  test('texte ordinaire : rien', () => {
    for (const v of ['', 'bonjour', 'regarde /mcp', '/api/send est cassé', 'écris à a.b@example.com', 'prix : 3 @ 2']) expect(seen(v)).toEqual([]);
  });
  test('commande de la liste, seule ou suivie d\'arguments', () => {
    expect(seen('/model')).toEqual([['cmd', '/model']]);
    expect(seen('  /plan corrige le test')).toEqual([['cmd', '/plan']]);
    expect(promptMarks('  /plan x', LIST)[0]).toEqual({ from: 2, to: 7, kind: 'cmd' });
  });
  test('nom en cours de frappe, puis nom absent de la liste', () => {
    expect(seen('/')).toEqual([['cmdp', '/']]);
    expect(seen('/mo')).toEqual([['cmdp', '/mo']]);
    expect(seen('/zzz')).toEqual([['cmdx', '/zzz']]);
    expect(seen('/mo opus')).toEqual([['cmdx', '/mo']]);      // suivi d'un argument : ce n'est plus une frappe en cours
  });
  test('liste pas encore lue : jamais « inconnue »', () => { expect(seen('/zzz arg', [])).toEqual([['cmdp', '/zzz']]); });
  test('plusieurs lignes : la commande se lit sur la première', () => {
    expect(seen('/clear\npuis repars de zéro')).toEqual([['cmd', '/clear']]);
    expect(seen('bonjour\n/clear')).toEqual([]);
  });
  test('« ! » en tête : toute la première ligne', () => {
    expect(seen('!git status\nensuite @src/a.ts')).toEqual([['bang', '!git status'], ['at', '@src/a.ts']]);
    expect(seen('!')).toEqual([]); expect(seen(' !x')).toEqual([]);
  });
  test('mentions, adresses, code et mots-clés dans le texte', () => {
    expect(seen('lis @server/src/http.ts et @C:\\tmp\\a.txt, puis https://example.com/a?b=1. ultrathink'))
      .toEqual([['at', '@server/src/http.ts'], ['at', '@C:\\tmp\\a.txt'], ['url', 'https://example.com/a?b=1'], ['kw', 'ultrathink']]);
    expect(seen('lance `npm test` (voir https://example.com/x)')).toEqual([['code', '`npm test`'], ['url', 'https://example.com/x']]);
    expect(seen('Ultracode sur ce lot')).toEqual([['kw', 'Ultracode']]);
    expect(seen('/plan regarde @a.ts')).toEqual([['cmd', '/plan'], ['at', '@a.ts']]);
  });
  test('passages dans l\'ordre, sans chevauchement', () => {
    const v = '/mcp `a @b` https://example.com/@c ultrathink @d/e', m = promptMarks(v, LIST);
    for (let i = 1; i < m.length; i++) expect(m[i]!.from).toBeGreaterThanOrEqual(m[i - 1]!.to);
    expect(seen(v).map(p => p[0])).toEqual(['cmd', 'code', 'url', 'kw', 'at']);
  });
});

describe('promptParts', () => {
  test('la suite des morceaux redonne le texte', () => {
    for (const v of ['', 'bonjour', '/model opus', '!ls\n\nfin @a.ts', 'a `b` c https://example.com. d\n'])
      expect(promptParts(v, promptMarks(v, LIST)).map(p => p[1]).join('')).toBe(v);
  });
});
