// Page : coloration de la saisie d'un prompt — les passages à colorer (promptMarks) et le découpage du texte
// (promptParts), extraits de app.js et exécutés seuls.
import { describe, expect, test } from 'vitest';
import { submitLine } from '../src/actions.ts';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');
function src(name: string, sig: string): string {
  const m = new RegExp(`\\nfunction ${name}\\(${sig}\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js);
  if (!m) throw new Error(`${name} introuvable dans la page`);
  return m[0];
}
type Mark = { from: number; to: number; kind: string };
type At = { from: number; to: number; q: string };
const { promptMarks, promptParts, atState, atPick, promptGhost, markUrl, prBase, sendNote } = new Function(`${src('slashState', 'value, commands')}${src('promptMarks', 'value, commands, refs')}${src('tkIds', 'text, t')}${src('tkUrl', 'id, t')}${src('markUrl', 'kind, text, refs')}${src('prBase', 'it')}${src('sendNote', 'text, max')}${src('promptParts', 'value, marks')}${src('atState', 'value, caret')}${src('atPick', 'st, path')}${src('argState', 'rest, cmd')}${src('promptGhost', 'value, commands, sel')}
  return { promptMarks, promptParts, atState, atPick, promptGhost, markUrl, prBase, sendNote };`)() as { sendNote: (text: string, max: number) => { len: number; breaks: number; level: string }; markUrl: (kind: string, text: string, refs: unknown) => string; prBase: (it: unknown) => string; promptGhost: (v: string, c: unknown[], sel: number) => string; promptMarks: (v: string, c: unknown[], refs?: unknown) => Mark[]; promptParts: (v: string, m: Mark[]) => [string, string][];
  atState: (v: string, caret: number) => At | null; atPick: (st: At, path: string) => { from: number; to: number; insert: string } };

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
    expect(seen('lis @"mon dossier/a b.txt" puis')).toEqual([['at', '@"mon dossier/a b.txt"']]);
  });
  test('passages dans l\'ordre, sans chevauchement', () => {
    const v = '/mcp `a @b` https://example.com/@c ultrathink @d/e', m = promptMarks(v, LIST);
    for (let i = 1; i < m.length; i++) expect(m[i]!.from).toBeGreaterThanOrEqual(m[i - 1]!.to);
    expect(seen(v).map(p => p[0])).toEqual(['cmd', 'code', 'url', 'kw', 'at']);
  });
});

describe('premier argument d\'une commande (argState)', () => {
  const A = [{ name: '/fast', args: '[on|off]', forms: [], choices: ['on', 'off'], closed: true }, { name: '/mcp', args: '', forms: [], choices: ['reconnect', 'enable', 'disable'], closed: false }, { name: '/model', args: '[nom]', forms: [] }];
  const marks = (v: string): [string, string][] => promptParts(v, promptMarks(v, A)).filter(p => p[0]);
  test('argument reconnu : coloré, sans casse', () => {
    expect(marks('/fast on')).toEqual([['cmd', '/fast'], ['arg', 'on']]);
    expect(marks('/mcp  Reconnect all')).toEqual([['cmd', '/mcp'], ['arg', 'Reconnect']]);
  });
  test('liste fermée : un autre argument est signalé, pas le début d\'un argument connu', () => {
    expect(marks('/fast maybe')).toEqual([['cmd', '/fast'], ['argx', 'maybe']]);
    expect(marks('/fast o')).toEqual([['cmd', '/fast']]);
    expect(marks('/fast')).toEqual([['cmd', '/fast']]);
  });
  test('liste ouverte ou commande sans arguments connus : rien de signalé', () => {
    expect(marks('/mcp status')).toEqual([['cmd', '/mcp']]);
    expect(marks('/model opus')).toEqual([['cmd', '/model']]);
  });
  test('la suite du texte reste colorée après l\'argument', () => {
    expect(marks('/mcp reconnect @a.ts')).toEqual([['cmd', '/mcp'], ['arg', 'reconnect'], ['at', '@a.ts']]);
  });
  test('texte fantôme : la fin du premier argument connu que le mot commence', () => {
    expect(promptGhost('/fast o', A, 0)).toBe('n');
    expect(promptGhost('/fast of', A, 0)).toBe('f');
    expect(promptGhost('/mcp re', A, -1)).toBe('connect');
    for (const v of ['/fast on', '/fast o ', '/fast x', '/fast o n', '/model o']) expect(promptGhost(v, A, 0)).toBe('');
  });
});

describe('références de ticket et de pull request', () => {
  const t = { pattern: 'HD-(\\d{6})', ref: 'HD-{id}', url: 'https://tickets.example.com/t/{id}', label: 'Suivi' };
  const R = { t, pr: 'https://github.com/acme/shop' };
  const marks = (v: string, refs: unknown = R): [string, string][] => promptParts(v, promptMarks(v, LIST, refs)).filter(p => p[0]);
  test('référence au motif du poste, et « #123 » quand le dépôt est connu', () => {
    expect(marks('reprends HD-111111 et la #42, puis (#7).')).toEqual([['ref', 'HD-111111'], ['pr', '#42'], ['pr', '#7']]);
    expect(marks('/plan hd-111111')).toEqual([['cmd', '/plan'], ['ref', 'hd-111111']]);
  });
  test('sans connecteur de tickets ni dépôt : rien', () => {
    expect(marks('reprends HD-111111 et la #42', {})).toEqual([]);
    expect(marks('reprends HD-111111 et la #42')).toHaveLength(2);
    expect(promptMarks('la #42', LIST)).toEqual([]);
    expect(marks('HD-111111', { t: { pattern: '(', ref: '{id}' } })).toEqual([]);     // motif illisible
  });
  test('ni dans un mot, ni dans une adresse, ni un titre « # » ou une couleur', () => {
    expect(marks('XHD-111111 HD-1111111 a#42 #abc # 12 #1234567')).toEqual([]);
    expect(marks('voir https://tickets.example.com/t/HD-111111#42')).toEqual([['url', 'https://tickets.example.com/t/HD-111111#42']]);
    expect(marks('`HD-111111` et HD-222222')).toEqual([['code', '`HD-111111`'], ['ref', 'HD-222222']]);
  });
  test('l\'adresse qu\'un passage ouvre', () => {
    expect(markUrl('ref', 'hd-111111', R)).toBe('https://tickets.example.com/t/111111');
    expect(markUrl('pr', '#42', R)).toBe('https://github.com/acme/shop/issues/42');
    expect(markUrl('url', 'https://example.com/a', R)).toBe('https://example.com/a');
    expect(markUrl('ref', 'HD-111111', { t: { ...t, url: '' } })).toBe('');
    for (const k of ['cmd', 'at', 'code', 'kw']) expect(markUrl(k, 'x', R)).toBe('');
    expect(markUrl('pr', '#42', {})).toBe('');
  });
  test('le dépôt vient de la pull request de la session, GitHub seulement', () => {
    expect(prBase({ prUrl: 'https://github.com/acme/shop/pull/12' })).toBe('https://github.com/acme/shop');
    for (const it of [null, {}, { prUrl: 'https://git.example.com/acme/shop/pull/12' }, { prUrl: 'https://github.com/acme/shop' }]) expect(prBase(it)).toBe('');
  });
});

describe('sendNote', () => {
  test('la longueur est celle de la ligne que le serveur tape', () => {
    for (const v of ['', '  ', 'bonjour', '  a\n\nb\tc  ', 'fin \\ \n', 'a\u0007b', 'x'.repeat(4000) + ' \\']) expect(sendNote(v, 4000).len).toBe(submitLine(v).length);
  });
  test('proche à 90 %, dépassée au-delà de la limite, rien sans limite', () => {
    expect(sendNote('x'.repeat(3599), 4000).level).toBe('');
    expect(sendNote('x'.repeat(3600), 4000).level).toBe('near');
    expect(sendNote('x'.repeat(4000), 4000).level).toBe('near');
    expect(sendNote('x'.repeat(4001), 4000).level).toBe('over');
    expect(sendNote('x'.repeat(4001) + '\n', 4000).level).toBe('over');
    expect(sendNote('x'.repeat(9000), 0).level).toBe('');
  });
  test('les retours à la ligne qui deviendront des espaces : ceux du milieu, une suite compte pour un', () => {
    expect(sendNote('a\nb', 4000).breaks).toBe(1);
    expect(sendNote('a\r\n\r\nb\nc', 4000).breaks).toBe(2);
    expect(sendNote('\n a b \n', 4000).breaks).toBe(0);
    expect(sendNote('une seule ligne', 4000).breaks).toBe(0);
  });
});

describe('promptGhost', () => {
  const G = [{ name: '/mcp', args: '[reconnect|enable|disable <serveur|all>]', forms: [] }, { name: '/model', args: '[nom]', forms: [] }, { name: '/memory', args: '', forms: [] }, { name: '/compact', args: '[consignes]', forms: [] }];
  test('nom en cours de frappe : la fin du nom surligné et ses arguments', () => {
    expect(promptGhost('/mo', G, 0)).toBe('del [nom]');
    expect(promptGhost('/m', G, 1)).toBe('odel [nom]');
    expect(promptGhost('/m', G, 2)).toBe('emory');
    expect(promptGhost('/m', G, 99)).toBe('');                // dernière ligne : /compact, qui ne commence pas par « /m »
    expect(promptGhost('/MO', G, 0)).toBe('del [nom]');
  });
  test('sans menu (-1) : pas de fin de nom, Tab ne la compléterait pas', () => {
    expect(promptGhost('/mo', G, -1)).toBe('');
    expect(promptGhost('/model', G, -1)).toBe(' [nom]');
  });
  test('nom complet : ses arguments attendus, avec l\'espace s\'il manque', () => {
    expect(promptGhost('/model', G, 0)).toBe(' [nom]');
    expect(promptGhost('/model ', G, 0)).toBe('[nom]');
    expect(promptGhost('/memory', G, 0)).toBe('');
  });
  test('un argument tapé, plusieurs lignes, texte ordinaire ou commande inconnue : rien', () => {
    for (const v of ['/model opus', '/model\nsuite', 'bonjour', '', '/zzz', '/zzz ']) expect(promptGhost(v, G, 0)).toBe('');
  });
});

describe('atState', () => {
  const at = (v: string, caret = v.length): At | null => atState(v, caret);
  test('« @ » en début de zone ou après un blanc, jusqu\'au curseur', () => {
    expect(at('@')).toEqual({ from: 0, to: 1, q: '' });
    expect(at('lis @server/sr')).toEqual({ from: 4, to: 14, q: 'server/sr' });
    expect(at('ligne\n(@ht')).toEqual({ from: 7, to: 10, q: 'ht' });
    expect(at('lis @server/src et @pa', 15)).toEqual({ from: 4, to: 15, q: 'server/src' });
  });
  test('adresse de messagerie, mention finie ou texte ordinaire : rien', () => {
    for (const v of ['', 'bonjour', 'a.b@example.com', 'lis @a.ts ', 'lis @a.ts puis', '@a@b']) expect(at(v)).toBeNull();
  });
  test('entre guillemets : les espaces font partie du chemin', () => {
    expect(at('lis @"mon dossier/a')).toEqual({ from: 4, to: 19, q: 'mon dossier/a' });
    expect(at('lis @"mon dossier/a.txt" ')).toBeNull();
  });
});

describe('atPick', () => {
  const st = { from: 4, to: 8, q: 'htt' };
  test('un fichier : suivi d\'un espace ; un dossier : sans, la suite propose son contenu', () => {
    expect(atPick(st, 'server/src/http.ts')).toEqual({ from: 4, to: 8, insert: '@server/src/http.ts ' });
    expect(atPick(st, 'server/src/')).toEqual({ from: 4, to: 8, insert: '@server/src/' });
  });
  test('chemin avec espace : entre guillemets, laissés ouverts sur un dossier', () => {
    expect(atPick(st, 'mon dossier/a b.txt').insert).toBe('@"mon dossier/a b.txt" ');
    expect(atPick(st, 'mon dossier/').insert).toBe('@"mon dossier/');
    expect(atState('lis ' + atPick(st, 'mon dossier/').insert, 18)).toMatchObject({ q: 'mon dossier/' });
  });
});

describe('promptParts', () => {
  test('la suite des morceaux redonne le texte', () => {
    for (const v of ['', 'bonjour', '/model opus', '!ls\n\nfin @a.ts', 'a `b` c https://example.com. d\n'])
      expect(promptParts(v, promptMarks(v, LIST)).map(p => p[1]).join('')).toBe(v);
  });
});
