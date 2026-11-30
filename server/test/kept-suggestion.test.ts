// Proposition gardée (kept-suggestion.ts) : une commande locale (/model, /recap) efface la proposition de l'écran, pas
// celle du tableau ; un vrai tour l'oublie. Faux pilote : aucune console réelle.
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { Actions } from '../src/actions.ts';
import { KeptSuggestions, lastTurn } from '../src/kept-suggestion.ts';
import type { Dashboard } from '../src/state.ts';
import { pageSource } from './page-source.ts';

const line = (type: string, uuid: string, content: unknown, more: object = {}): string => JSON.stringify({ parentUuid: 'p', isSidechain: false, type, message: { role: type, content }, uuid, ...more });
const reply = line('assistant', 'a1', [{ type: 'text', text: 'Fait.' }]);

describe('dernier tour', () => {
  const recap = [
    line('user', 'u2', '<local-command-caveat>…</local-command-caveat>', { isMeta: true }),
    line('user', 'u3', '<command-name>/recap</command-name>\n<command-message>recap</command-message>'),
    JSON.stringify({ parentUuid: 'u3', isSidechain: false, type: 'system', subtype: 'local_command', content: '<local-command-stdout>Objectif</local-command-stdout>', uuid: 's1' }),
  ];
  test('une commande locale ne fait pas un tour', () => {
    expect(lastTurn([reply, ...recap])).toBe('a1');
    expect(lastTurn([reply, line('user', 'u4', '<command-name>/model</command-name>'), line('user', 'u5', '<local-command-stdout>Set model to X</local-command-stdout>')])).toBe('a1');
    expect(lastTurn([reply, line('assistant', 'a2', [], { message: { model: '<synthetic>', content: [] } })])).toBe('a1');
  });
  test('un message, une interruption ou la réponse à une skill en font un', () => {
    expect(lastTurn([reply, line('user', 'u6', 'continue')])).toBe('u6');
    expect(lastTurn([reply, line('user', 'u7', [{ type: 'text', text: '[Request interrupted by user]' }])])).toBe('u7');
    expect(lastTurn([reply, ...recap, line('assistant', 'a3', [{ type: 'text', text: 'ok' }])])).toBe('a3');
    expect(lastTurn([reply, line('assistant', 'a4', [], { isSidechain: true }), '{cassé'])).toBe('a1');
    expect(lastTurn([])).toBeNull();
  });
});

describe('KeptSuggestions', () => {
  test('gardée tant que le tour est le même, oubliée ensuite', () => {
    const k = new KeptSuggestions();
    expect(k.note('s', 't1', null)).toBeNull();
    expect(k.note('s', 't1', 'merge')).toBe('merge');
    expect(k.note('s', 't1', null)).toBe('merge');
    expect(k.note('autre', 't1', null)).toBeNull();
    expect(k.note('s', 't2', null)).toBeNull();
    expect(k.note('s', 't1', null)).toBeNull();
  });
  test('oubliée à l\'envoi, et quand la session disparaît', () => {
    const k = new KeptSuggestions();
    k.note('s', 't1', 'merge'); k.drop('s');
    expect(k.note('s', 't1', null)).toBeNull();
    k.note('s', 't1', 'merge'); k.prune(new Set(['x']));
    expect(k.note('s', 't1', null)).toBeNull();
  });
});

describe('page : suggestionOf', () => {
  const m = /\nfunction suggestionOf\(it, screen\) \{[\s\S]*?\n\}\n/.exec(pageSource().replace(/\r\n/g, '\n'))!;
  const suggestionOf = new Function(`${m[0]}; return suggestionOf;`)() as (it: unknown, screen: unknown) => unknown;
  test('écran, puis gardée, puis réponse probable', () => {
    const it = { keptSuggestion: 'merge', askVerdict: { v: true, reply: 'go' } };
    expect(suggestionOf(it, 'ouvre la PR')).toEqual({ text: 'ouvre la PR', guessed: false });
    expect(suggestionOf(it, null)).toEqual({ text: 'merge', guessed: false, kept: true });
  });
});

describe('envoi', () => {
  const setup = (kept: string | null, status = 'idle') => {
    const root = mkdtempSync(join(tmpdir(), 'kept-')); const typed: unknown[] = []; const dropped: string[] = [];
    const a = new Actions({
      cfg: { claude: root }, sf: (n: string) => join(root, n),
      openSessions: async () => [{ pid: 4242, sessionId: 'sess-1', title: 'essai', status, cwd: root, ...(kept ? { keptSuggestion: kept } : {}) }],
      setSeen: () => undefined, dropSuggestion: (_p: number, sid: string) => { dropped.push(sid); },
      driver: { call: async (op: string, args: Record<string, unknown>) => { if (op === 'send') typed.push(args.line); return op === 'read' ? '' : op === 'suggestion' ? null : 0; } },
    } as unknown as Dashboard);
    a.settleMs = 0; a.commands.top = root;
    return { a, typed, dropped, log: () => readFileSync(join(root, 'sessions-dashboard-sent.jsonl'), 'utf8') };
  };
  test('tapée, notée dans le journal, puis oubliée', async () => {
    const s = setup('merge');
    expect(await s.a.sendFromPage(4242, 'merge', false, false, false, true)).toEqual({ error: null });
    expect(s.typed).toEqual(['merge']); expect(s.dropped).toEqual(['sess-1']);
    expect(JSON.parse(s.log())).toMatchObject({ kept: true, suggested: false });
  });
  test('périmée, coupée ou session au travail : rien n\'est tapé', async () => {
    for (const [s, text] of [[setup(null), 'merge'], [setup('autre'), 'merge'], [setup('prépare la…'), 'prépare la…'], [setup('merge', 'busy'), 'merge']] as const) {
      expect((await s.a.sendFromPage(4242, text, false, false, false, true)).error).toBeTruthy();
      expect(s.typed).toEqual([]);
    }
  });
  test('une commande « / » ne l\'oublie pas', async () => {
    const s = setup('merge');
    expect(await s.a.send(4242, '/recap')).toBeNull();
    expect(s.dropped).toEqual([]);
  });
});
