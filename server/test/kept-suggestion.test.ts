// Proposition gardée (kept-suggestion.ts) : une commande locale (/model, /recap) efface la proposition de l'écran, pas
// celle du tableau ; un vrai tour l'oublie. Faux pilote : aucune console réelle.
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { Actions } from '../src/actions.ts';
import { KeptSuggestions, lastTurn, SUG_HISTORY_MAX_MS, SUG_HISTORY_PER_SESSION, SuggestionHistory, sugHistoryKept } from '../src/kept-suggestion.ts';
import { transcriptLine } from '../src/transcript.ts';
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

describe('historique des propositions', () => {
  const S = '11111111-1111-1111-1111-111111111111', T1 = 'aaaaaaaa-0000-0000-0000-000000000001', T2 = 'aaaaaaaa-0000-0000-0000-000000000002';
  const store = () => {
    const files = new Map<string, string>(); let writes = 0;
    const h = () => new SuggestionHistory('f.json', (f) => (files.has(f) ? JSON.parse(files.get(f)!) : null), (f, s) => { writes++; files.set(f, s); });
    return { h, writes: () => writes };
  };
  test('une proposition par tour, gardée sur disque, relue après redémarrage', () => {
    const st = store(), a = st.h();
    a.note(S, T1, 'ouvre la PR', 1000);
    a.note(S, T1, 'ouvre la PR', 2000);                 // inchangée : pas d'écriture
    a.note(S.toUpperCase(), T2, 'merge', 3000);
    a.note(S, null, 'x', 3000); a.note(S, T2, '', 3000); a.note(S, 'pas un tour', 'x', 3000);
    expect(st.writes()).toBe(2);
    expect(st.h().of(S, 4000)).toEqual({ [T1]: { t: 'ouvre la PR' }, [T2]: { t: 'merge' } });
  });
  test('la même, coupée à l’écran, ne remplace pas l’entière ; une autre la remplace', () => {
    const a = store().h();
    a.note(S, T1, 'ouvre la pull request maintenant', 1);
    a.note(S, T1, 'ouvre la pull…', 2);
    expect(a.of(S, 3)).toEqual({ [T1]: { t: 'ouvre la pull request maintenant' } });
    a.note(S, T1, 'merge', 4);
    expect(a.of(S, 5)).toEqual({ [T1]: { t: 'merge' } });
  });
  test('fichier lu : 30 jours, 300 par session, entrées mal formées écartées', () => {
    const now = SUG_HISTORY_MAX_MS * 2;
    const many = Array.from({ length: SUG_HISTORY_PER_SESSION + 5 }, (_, i) => ({ turn: `bbbbbbbb-${String(i).padStart(4, '0')}`, text: 't' + i, at: now - 1000 + i }));
    const m = sugHistoryKept({ [S]: [{ turn: T1, text: 'vieille', at: 0 }, { turn: T2, text: ' ', at: now }, { turn: '<x>', text: 'a', at: now }, ...many], 'pas-une-session': [{ turn: T1, text: 'a', at: now }] }, now);
    expect([...m.keys()]).toEqual([S]);
    expect(m.get(S)!.length).toBe(SUG_HISTORY_PER_SESSION);
    expect(m.get(S)![0]!.text).toBe('t5');
    expect(sugHistoryKept([], now).size).toBe(0);
  });
});

describe('historique : réponse probable', () => {
  const S = '11111111-1111-1111-1111-111111111111', T1 = 'aaaaaaaa-0000-0000-0000-000000000001';
  const mk = () => { const files = new Map<string, string>(); return () => new SuggestionHistory('f.json', (f) => (files.has(f) ? JSON.parse(files.get(f)!) : null), (f, s) => { files.set(f, s); }); };
  test('gardée à défaut, remplacée par celle de Claude Code, jamais l’inverse ; relue après redémarrage', () => {
    const h = mk(), a = h();
    a.note(S, T1, 'oui', 1, true);
    expect(h().of(S, 2)).toEqual({ [T1]: { t: 'oui', g: true } });
    a.note(S, T1, 'ouvre la PR', 3);
    a.note(S, T1, 'oui', 4, true);
    expect(h().of(S, 5)).toEqual({ [T1]: { t: 'ouvre la PR' } });
  });
});

describe('transcript : identifiant de la réponse', () => {
  test('la dernière carte de Claude d’une ligne porte son uuid, pas celles de la personne', () => {
    const out: Array<Record<string, unknown>> = [];
    transcriptLine(line('assistant', 'a1', [{ type: 'text', text: 'Fait.' }], { timestamp: 't' }), out as never);
    transcriptLine(line('user', 'u1', 'merci'), out as never);
    transcriptLine(line('assistant', 'a2', [{ type: 'tool_use', name: 'Bash', input: { command: 'ls' } }]), out as never);
    expect(out.map((x) => x.id ?? null)).toEqual(['a1', null, null]);
  });
});

describe('page : convSugFates', () => {
  const m = /\nfunction convSugFates\(items, sugs\) \{[\s\S]*?\n\}\n/.exec(pageSource().replace(/\r\n/g, '\n'))!;
  const fates = new Function(`${m[0]}; return convSugFates;`)() as (items: unknown, sugs: unknown) => Array<{ i: number; text: string; fate: string | null }>;
  const A = (id: string, t = 'ok') => ({ r: 'assistant', id, t }), U = (t: string, more = {}) => ({ r: 'user', t, ...more });
  test('suivie, non suivie, en attente', () => {
    const items = [A('a1'), U('ouvre  la PR'), A('a2'), U('non, attends'), A('a3')];
    expect(fates(items, { a1: 'ouvre la PR', a2: 'merge', a3: 'nettoie', zz: 'x' })).toEqual([
      { i: 0, text: 'ouvre la PR', guessed: false, fate: 'followed' }, { i: 2, text: 'merge', guessed: false, fate: 'other' }, { i: 4, text: 'nettoie', guessed: false, fate: null }]);
  });
  test('réponse probable : marquée, et suivie comme une autre', () => {
    expect(fates([A('a1'), U('oui')], { a1: { t: 'oui', g: true } })).toEqual([{ i: 0, text: 'oui', guessed: true, fate: 'followed' }]);
    expect(fates([A('a1')], { a1: { t: 'merge' } })).toEqual([{ i: 0, text: 'merge', guessed: false, fate: null }]);
  });
  test('coupée à l’écran : le début suffit ; une commande locale ou une fin de tâche ne comptent pas', () => {
    const items = [A('a1'), U('/model opus'), { r: 'result', t: 'Set model' }, U('fin', { o: 'task' }), U('ouvre la pull request maintenant'), A('a2')];
    expect(fates(items, { a1: 'ouvre la pull…' })[0]!.fate).toBe('followed');
    expect(fates([A('a1'), U('/revue'), A('a2')], { a1: 'merge' })[0]!.fate).toBe('other');   // skill : une réponse suit
    expect(fates([A('a1'), U('a')], null)).toEqual([]);
    expect(fates([U('a', { id: 'a1' })], { a1: 'x' })).toEqual([]);
  });
});
