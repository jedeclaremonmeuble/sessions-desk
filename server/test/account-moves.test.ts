// Passages entre comptes sans question (src/account-moves.ts) : les comptes proposés, les autorisations écrites dans la
// configuration de Claude Code, et la fonction PURE de la page. Fichiers jetables, comptes fictifs.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { accountId, moveAccounts, moveKey, movesView, nextMoves, readMoveAccounts, readMoves, saveMoves } from '../src/account-moves.ts';

const u = (n: number): string => `${String(n).repeat(8)}-1111-4111-8111-${String(n).repeat(12)}`;
const acc = (n: number, email = '', on = '') => ({ uuid: u(n), org: u(n + 3), email, on });
const [A, B, C] = [acc(1), acc(2), acc(3)].map(accountId) as [string, string, string];
const config = (moves?: Record<string, unknown>) => ({ autre: 'gardé', oauthAccount: { accountUuid: u(1), organizationUuid: u(4), emailAddress: 'alex@example.com' },
  knownAccounts: { [u(1)]: { emailAddress: 'alex@example.com', organizations: { [u(4)]: 'x' } }, [u(2)]: { emailAddress: 'sam@example.com', organizations: { [u(5)]: 'y' } } }, ...(moves ? { approvedAccountMoves: moves } : {}) });

describe('moveAccounts', () => {
  test('Claude Code, puis les autres postes ; un compte connu deux fois n’est proposé qu’une fois', () => {
    const got = moveAccounts(config(), [acc(2, 'sam@example.com', 'portable'), acc(3, 'pro@example.com', 'portable')]);
    expect(got.map((a) => [a.email, a.on])).toEqual([['alex@example.com', ''], ['sam@example.com', ''], ['pro@example.com', 'portable']]);
  });
  test('un compte connu par une autorisation seulement : son adresse vient du quota', () => {
    const got = moveAccounts(config({ [moveKey(A, C)]: true }), [], new Map([[u(3), 'pro@example.com']]));
    expect(got.map((a) => a.email)).toEqual(['alex@example.com', 'sam@example.com', 'pro@example.com']);
  });
  test('identifiants mal formés (autre poste, fichier illisible) : écartés', () => {
    expect(readMoveAccounts([{ uuid: 'x', org: u(4) }, null, { uuid: u(1) }, acc(1)], 'p')).toEqual([acc(1, '', 'p')]);
    expect(moveAccounts(null, [])).toEqual([]);
  });
});

describe('movesView et readMoves', () => {
  test('sens autorisés comptés, compte connecté et comptes autorisés marqués', () => {
    const c = config({ [moveKey(A, B)]: true, [moveKey(B, A)]: false });
    const v = movesView(c, moveAccounts(c, [acc(3)]));
    expect([v.done, v.total, v.error]).toEqual([1, 6, null]);
    expect(v.accounts.map((a) => [a.active, a.approved])).toEqual([[true, true], [false, true], [false, false]]);
  });
  test('clés d’une forme inconnue : rien n’est lu, donc rien ne sera écrit', () => {
    expect(readMoves({ approvedAccountMoves: { 'v2|a|b': true } })).toBeNull();
    expect(readMoves({ approvedAccountMoves: [] })).toBeNull();
    expect(movesView({ approvedAccountMoves: { 'v2|a|b': true } }, []).error).toBeTruthy();
  });
});

describe('nextMoves', () => {
  test('les deux sens de chaque paire choisie', () => {
    expect(Object.keys(nextMoves({}, [A, B, C], [A, B, C]))).toHaveLength(6);
  });
  test('un compte décoché perd ses passages ; ce qui concerne un compte non proposé est gardé', () => {
    const other = moveKey(A, accountId(acc(6)));
    const got = nextMoves({ [moveKey(A, C)]: true, [moveKey(C, B)]: true, [other]: true, 'autre-forme': true }, [A, B, C], [A, B]);
    expect(Object.keys(got).sort()).toEqual([other, 'autre-forme', moveKey(A, B), moveKey(B, A)].sort());
  });
});

describe('saveMoves', () => {
  let dir = '', file = '';
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'sd-moves-')); file = join(dir, '.claude.json'); writeFileSync(file, JSON.stringify(config())); });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });
  const read = () => JSON.parse(readFileSync(file, 'utf8'));
  test('écrit les deux sens, garde le reste et la version d’avant, rend le verrou', async () => {
    const before = readFileSync(file, 'utf8');
    expect(await saveMoves(file, [A, B], [A, B])).toBeNull();
    expect(read()).toEqual({ ...config(), approvedAccountMoves: { [moveKey(A, B)]: true, [moveKey(B, A)]: true } });
    expect(readFileSync(file + '.bak-sessions-desk', 'utf8')).toBe(before);
    expect(existsSync(file + '.lock')).toBe(false);
    expect(await saveMoves(file, [A, B], [])).toBeNull();
    expect(read().approvedAccountMoves).toEqual({});
  });
  test('compte non proposé, un seul compte, corps mal formé : refusé, fichier intact', async () => {
    const before = readFileSync(file, 'utf8');
    for (const bad of [[A, C], [A], 'A', null]) expect(await saveMoves(file, [A, B], bad), String(bad)).toBeTruthy();
    expect(readFileSync(file, 'utf8')).toBe(before);
  });
  test('verrou tenu par une session : on attend, puis on renonce sans le retirer', async () => {
    mkdirSync(file + '.lock');
    expect(await saveMoves(file, [A, B], [A, B], 120)).toBeTruthy();
    expect(existsSync(file + '.lock')).toBe(true);
    expect(read()).toEqual(config());
  });
  test('format inconnu : rien n’est écrit', async () => {
    writeFileSync(file, JSON.stringify(config({ 'v2|a|b': true })));
    expect(await saveMoves(file, [A, B], [A, B])).toBeTruthy();
    expect(read()).toEqual(config({ 'v2|a|b': true }));
    expect(existsSync(file + '.lock')).toBe(false);
  });
});

describe('movesPlan (page)', () => {
  const js = readFileSync(new URL('../../page/app.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const m = js.match(/\nfunction movesPlan\([^)]*\) \{[\s\S]*?\n\}\n/);
  if (!m) throw new Error('movesPlan introuvable dans la page');
  const movesPlan = new Function(m[0] + '\nreturn movesPlan;')() as (v: unknown) => { checked: string[]; first: boolean };
  const row = (id: string, approved: boolean) => ({ id, approved });
  test('jamais rien autorisé : tous cochés ; sinon, les comptes déjà autorisés seulement', () => {
    expect(movesPlan({ accounts: [row('a', false), row('b', false)] })).toEqual({ checked: ['a', 'b'], first: true });
    expect(movesPlan({ accounts: [row('a', true), row('b', true), row('c', false)] })).toEqual({ checked: ['a', 'b'], first: false });
    expect(movesPlan(null)).toEqual({ checked: [], first: true });
  });
});
