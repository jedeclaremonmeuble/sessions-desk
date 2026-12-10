// Conversation copiée à sa reprise sous un autre compte (resume-copy.ts) : le process attend au dialogue sous
// l'ancienne session, puis continue dans une copie d'un autre identifiant. Le relevé le constate une fois, et
// seulement quand le transcript de la copie nomme l'ancienne.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { CONFIRM_EVERY_MS, CONFIRM_MS, copyFollowRefused, derivedFrom, ResumeCopies, type CopySeen } from '../src/resume-copy.ts';

const OLD = 'aaaaaaaa-1111-4222-8333-444444444444', COPY = 'bbbbbbbb-1111-4222-8333-444444444444', OTHER = 'cccccccc-1111-4222-8333-444444444444';
const T0 = Date.UTC(2026, 10, 20, 10, 0);
const seen = (pid: number, sessionId: string, status: string | null, o: Partial<CopySeen> = {}): CopySeen => ({ pid, sessionId, status, ...o });
const names = (m: Record<string, Record<string, string>>) => (to: string) => new Map(Object.entries(m[to] ?? {}));

describe('ResumeCopies', () => {
  test('dialogue sous l’ancienne, puis la copie : constatée une fois', () => {
    const r = new ResumeCopies(names({ [COPY]: { [OLD]: 'branch' } }));
    expect(r.tick([seen(7, OLD, null)], T0)).toEqual([]);
    expect(r.tick([seen(7, OLD, 'waiting')], T0 + 1000)).toEqual([]);
    expect(r.tick([seen(7, COPY, 'idle')], T0 + 14_000)).toEqual([{ from: OLD, to: COPY, pid: 7 }]);
    expect(r.tick([seen(7, COPY, 'idle')], T0 + 16_000)).toEqual([]);
    expect(r.tick([seen(7, COPY, 'busy')], T0 + 60_000)).toEqual([]);
  });

  test('le transcript de la copie ne dit rien encore : relu plus tard, pas à chaque passe', () => {
    let reads = 0, via: Record<string, string> = {};
    const r = new ResumeCopies(() => { reads++; return new Map(Object.entries(via)); });
    r.tick([seen(7, OLD, 'waiting')], T0);
    expect(r.tick([seen(7, COPY, 'idle')], T0 + 5000)).toEqual([]);
    expect(r.tick([seen(7, COPY, 'idle')], T0 + 7000)).toEqual([]);
    expect(reads).toBe(1);
    via = { [OLD]: 'fork' };
    expect(r.tick([seen(7, COPY, 'idle')], T0 + 5000 + CONFIRM_EVERY_MS)).toEqual([{ from: OLD, to: COPY, pid: 7 }]);
    expect(reads).toBe(2);
  });

  test('jamais confirmée : oubliée après le délai', () => {
    let via: Record<string, string> = {};
    const r = new ResumeCopies(() => new Map(Object.entries(via)));
    r.tick([seen(7, OLD, 'waiting')], T0);
    r.tick([seen(7, COPY, 'idle')], T0 + 5000);
    via = { [OLD]: 'branch' };
    expect(r.tick([seen(7, COPY, 'idle')], T0 + 5000 + CONFIRM_MS + 1)).toEqual([]);
    expect(r.tick([seen(7, COPY, 'idle')], T0 + 5000 + CONFIRM_MS + CONFIRM_EVERY_MS + 1)).toEqual([]);
  });

  test('une session qui a déjà travaillé garde ce qui lui tient (/clear, branche à la main)', () => {
    const r = new ResumeCopies(names({ [COPY]: { [OLD]: 'branch' } }));
    r.tick([seen(7, OLD, 'waiting')], T0);
    r.tick([seen(7, OLD, 'idle')], T0 + 2000);
    r.tick([seen(7, OLD, 'waiting')], T0 + 4000);
    expect(r.tick([seen(7, COPY, 'idle')], T0 + 6000)).toEqual([]);
    expect(r.tick([seen(7, COPY, 'idle')], T0 + 6000 + CONFIRM_EVERY_MS)).toEqual([]);
  });

  test('le transcript nomme une autre origine, ou une simple compaction : rien', () => {
    const r = new ResumeCopies(names({ [COPY]: { [OTHER]: 'branch', [OLD]: 'compact' } }));
    r.tick([seen(7, OLD, 'waiting')], T0);
    expect(r.tick([seen(7, COPY, 'idle')], T0 + 5000)).toEqual([]);
  });

  test('l’ancienne est ouverte dans un autre process : rien ne la quitte', () => {
    const r = new ResumeCopies(names({ [COPY]: { [OLD]: 'branch' } }));
    r.tick([seen(7, OLD, 'waiting'), seen(8, OLD, 'idle')], T0);
    expect(r.tick([seen(7, COPY, 'idle'), seen(8, OLD, 'idle')], T0 + 5000)).toEqual([]);
  });

  test('un process parti puis un autre du même numéro : pas de copie', () => {
    const r = new ResumeCopies(names({ [COPY]: { [OLD]: 'branch' } }));
    r.tick([seen(7, OLD, 'waiting')], T0);
    r.tick([], T0 + 2000);
    expect(r.tick([seen(7, COPY, 'idle')], T0 + 4000)).toEqual([]);
  });

  test('automate sans terminal : jamais relevé', () => {
    const r = new ResumeCopies(names({ [COPY]: { [OLD]: 'branch' } }));
    r.tick([seen(7, OLD, 'waiting', { headless: true })], T0);
    expect(r.tick([seen(7, COPY, 'idle', { headless: true })], T0 + 5000)).toEqual([]);
  });

  test('identifiant nommé en majuscules par l’état : reconnu', () => {
    const r = new ResumeCopies(names({ [COPY]: { [OLD]: 'branch' } }));
    r.tick([seen(7, OLD.toUpperCase(), 'waiting')], T0);
    expect(r.tick([seen(7, COPY, 'idle')], T0 + 5000)).toEqual([{ from: OLD.toUpperCase(), to: COPY, pid: 7 }]);
  });
});

describe('derivedFrom', () => {
  let root = '';
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'rc-')); });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  test('lit les origines du transcript, la dernière manière nommée l’emporte', () => {
    const file = join(root, `${COPY}.jsonl`);
    writeFileSync(file, [
      JSON.stringify({ type: 'session-owner', sessionId: COPY }),
      JSON.stringify({ type: 'derived-from', v: 1, sessionId: COPY, sessions: [{ type: 'claude_code_session', id: OLD, via: 'compact' }, { type: 'claude_code_session', id: OLD, via: 'branch' }] }),
      JSON.stringify({ parentUuid: null, type: 'user', message: { role: 'user', content: 'bonjour' } }),
      JSON.stringify({ type: 'derived-from', v: 1, sessionId: COPY, sessions: [{ type: 'claude_code_session', id: COPY, via: 'compact' }] }),
    ].join('\n') + '\n');
    expect([...derivedFrom(file)]).toEqual([[OLD, 'branch']]);
  });

  test('transcript absent : rien', () => {
    expect(derivedFrom(join(root, 'absent.jsonl')).size).toBe(0);
  });
});

describe('copyFollowRefused', () => {
  const copy = new Map([[OLD, 'fork']]);
  test('une copie dont l’origine est fermée : admis', () => {
    expect(copyFollowRefused(OLD, COPY, new Set([COPY]), copy)).toBeNull();
    expect(copyFollowRefused(OLD.toUpperCase(), COPY, new Set(), copy)).toBeNull();
  });
  test('origine ouverte, transcript muet ou simple compaction, identifiants invalides : refusé', () => {
    expect(copyFollowRefused(OLD, COPY, new Set([OLD.toUpperCase()]), copy)).toMatch(/ouverte/);
    expect(copyFollowRefused(OLD, COPY, new Set(), new Map())).toMatch(/copie/);
    expect(copyFollowRefused(OLD, COPY, new Set(), new Map([[OLD, 'compact']]))).toMatch(/copie/);
    expect(copyFollowRefused(OTHER, COPY, new Set(), copy)).toMatch(/copie/);
    expect(copyFollowRefused(OLD, OLD, new Set(), copy)).toMatch(/invalide/);
    expect(copyFollowRefused('x', COPY, new Set(), copy)).toMatch(/invalide/);
  });
});
