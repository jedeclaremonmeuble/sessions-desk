// Page : transferts d'équipe (fonctions PURES d'app.js extraites du fichier servi).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const js = readFileSync(fileURLToPath(new URL('../../page/app.js', import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
const grab = (re: RegExp, name: string): string => { const m = js.match(re); if (!m) throw new Error(name + ' introuvable dans la page'); return m[0]; };
const src = grab(/\nfunction teamHistory\([^)]*\) \{[\s\S]*?\n\}\n/, 'teamHistory') + grab(/\nfunction teamOf\([^)]*\) \{[\s\S]*?\n\}\n/, 'teamOf') + grab(/\nfunction teamPending\([^)]*\) \{[\s\S]*?\n\}\n/, 'teamPending') + grab(/\nfunction teamWhere\([^)]*\) \{[\s\S]*?\n\}\n/, 'teamWhere')
  + grab(/\nconst WRITE_ACTIONS = .*\n/, 'WRITE_ACTIONS') + grab(/\nfunction actionsFor\([^)]*\) \{[\s\S]*?\n\}\n/, 'actionsFor');
type Row = Record<string, unknown>;
const page = new Function('const T = (fr, en) => fr;' + src + '\nreturn { teamOf, teamPending, teamWhere, teamHistory, actionsFor };')() as {
  teamHistory: (i: unknown) => string;
  teamOf: (sid: unknown, team: unknown) => { out: Row | null; in: Row | null };
  teamPending: (team: unknown) => Row[]; teamWhere: (i: unknown) => string;
  actionsFor: (it: object, ctx?: object) => { id: string; disabled: boolean; why: string | null }[];
};

const A = 'aaaaaaaa-0000-4000-8000-000000000001', B = 'bbbbbbbb-0000-4000-8000-000000000002';
const team = {
  out: [{ id: '1', from: A, to: 'Alex', stage: 'failed', at: 10 }, { id: '2', from: A, to: 'Sam', stage: 'sent', at: 20 }, { id: '3', from: B, to: 'Alex', stage: 'writing', at: 30 }],
  inbox: [{ id: 'x', from: 'Alex', state: 'accepted', session: B, receivedAt: 5 }, { id: 'y', from: 'Sam', state: 'new', session: null, receivedAt: 9 },
    { id: 'z', from: 'Alex', state: 'new', session: null, receivedAt: 7 }, { id: 'w', from: 'Alex', state: 'dismissed', session: null, receivedAt: 1 }],
};

describe('transferts d’une session', () => {
  test('le dernier parti d’elle, et celui dont elle est née', () => {
    expect(page.teamOf(A, team)).toMatchObject({ out: { id: '2' }, in: null });
    expect(page.teamOf(B, team)).toMatchObject({ out: { id: '3' }, in: { id: 'x' } });
    for (const t of [null, undefined, {}, { out: 3, inbox: 'x' }]) expect(page.teamOf(A, t)).toEqual({ out: null, in: null });
    expect(page.teamOf(null, team)).toEqual({ out: null, in: null });
  });
  test('reçus à traiter : seulement les nouveaux, du plus ancien au plus récent', () => {
    expect(page.teamPending(team).map((i) => i.id)).toEqual(['z', 'y']);
    for (const t of [null, undefined, {}, { inbox: 3 }]) expect(page.teamPending(t)).toEqual([]);
  });
  test('où en est le travail : fin du dépôt, branche, commit court', () => {
    expect(page.teamWhere({ repo: 'https://git.example.com/moi/appli.git', branch: 'feat/x', commit: 'abcdef1234567890' })).toBe('moi/appli · feat/x · abcdef12');
    expect(page.teamWhere({ repo: 'git@git.example.com:moi/appli.git', branch: '', commit: '' })).toBe('moi/appli');
    expect(page.teamWhere({})).toBe('');
  });
});

describe('action « Transférer à un collègue »', () => {
  const open = (status: string) => ({ kind: 'open', status, pid: 1, sessionId: A });
  test('absente sans équipe ; présente avec, grisée tant que la session travaille', () => {
    expect(page.actionsFor(open('idle')).some((a) => a.id === 'transfer')).toBe(false);
    expect(page.actionsFor(open('idle'), { team: true }).find((a) => a.id === 'transfer')).toMatchObject({ disabled: false });
    expect(page.actionsFor(open('busy'), { team: true }).find((a) => a.id === 'transfer')).toMatchObject({ disabled: true, why: 'possible seulement quand la session est inactive' });
  });
  test('lecture seule à distance : grisée ; jamais sur une session fermée, d’un autre poste ou sans terminal', () => {
    expect(page.actionsFor(open('idle'), { team: true, canWrite: false }).find((a) => a.id === 'transfer')).toMatchObject({ disabled: true, why: 'lecture seule à distance' });
    for (const it of [{ kind: 'closed', sessionId: A }, { kind: 'peer', sessionId: A }, { kind: 'open', status: 'idle', headless: true, sessionId: A }])
      expect(page.actionsFor(it, { team: true }).some((a) => a.id === 'transfer')).toBe(false);
  });
});

describe('conversation jointe à un transfert reçu', () => {
  test('pas jointe, annoncée mais pas encore arrivée, prête', () => {
    expect(page.teamHistory({ history: false, historyBytes: 0, state: 'new' })).toBe('none');
    expect(page.teamHistory({ history: true, historyBytes: 0, state: 'new' })).toBe('pending');
    expect(page.teamHistory({ history: true, historyBytes: 1200, state: 'new' })).toBe('ready');
    // Traité : plus rien n'est attendu.
    expect(page.teamHistory({ history: true, historyBytes: 0, state: 'accepted' })).toBe('none');
    for (const i of [null, undefined, {}]) expect(page.teamHistory(i)).toBe('none');
  });
});
