// Module « flags » : réglage, contrat de la commande du poste, relevé gardé quand elle échoue (flags.ts).
import { describe, expect, test } from 'vitest';
import { DEFAULT_EVERY_MIN, MAX_TICKETS, FlagsProbe, parseFlags, readFlags, type FlagsSession } from '../src/flags.ts';
import { PROTECTED } from '../src/config-edit.ts';
import { flagsSessions } from '../src/http.ts';

const S1 = 'aaaaaaaa-1111-4111-8111-111111111111', S2 = 'bbbbbbbb-2222-4222-8222-222222222222';
const asked = new Set([S1, S2]);
const session = (id: string, o: Partial<FlagsSession> = {}): FlagsSession => ({ id, cwd: 'C:\\depot', workDir: null, branch: 'feat/x', pr: null, prUrl: null, prState: null, ticket: null, ...o });
const out = (o: unknown): string => JSON.stringify(o);
const flag = (name: string, o: Record<string, unknown> = {}) => ({ name, envs: [{ name: 'dev', state: 'on' }, { name: 'prod', state: 'off' }], ...o });

describe('réglage modules.flags', () => {
  test('une commande et sa période', () => {
    expect(parseFlags({ command: ['python', 'flags.py'] })).toEqual({ command: ['python', 'flags.py'], everyMinutes: DEFAULT_EVERY_MIN });
    expect(parseFlags({ command: ['python', 'flags.py'], everyMinutes: 15 })).toEqual({ command: ['python', 'flags.py'], everyMinutes: 15 });
    expect(parseFlags({ command: ['python'], everyMinutes: 0 })?.everyMinutes).toBe(DEFAULT_EVERY_MIN);
  });
  test('commande absente ou mal décrite : module éteint', () => {
    for (const v of [null, {}, { enabled: true }, { command: [] }, { command: 'python flags.py' }, { command: ['python', 3] }, { command: ['  '] }, { command: ['a\nb'] }, { command: Array(21).fill('a') }])
      expect(parseFlags(v)).toBeNull();
  });
});

describe('ce que la commande reçoit', () => {
  test('réglage protégé : il lance un programme, la page ne le change pas', () => { expect(PROTECTED).toContain('modules.flags'); });
  test('les sessions ouvertes avec terminal, avec ce que le serveur en connaît', () => {
    expect(flagsSessions({ sessions: [
      { sessionId: S1, cwd: 'C:\\depot', wt: 'C:\\depot\\.claude\\worktrees\\x', git: { branch: 'feat/x' }, pr: 42, prUrl: 'https://github.com/acme/app/pull/42', prInfo: { state: 'MERGED' }, topicHd: '111111' },
      { sessionId: S2, cwd: null, wt: null, git: null, pr: null, prInfo: null, topicHd: null },
      { sessionId: 'cccccccc-3333-4333-8333-333333333333', headless: true, cwd: 'C:\\depot' }, null, { cwd: 'sans id' },
    ] })).toEqual([
      { id: S1, cwd: 'C:\\depot', workDir: 'C:\\depot\\.claude\\worktrees\\x', branch: 'feat/x', pr: 42, prUrl: 'https://github.com/acme/app/pull/42', prState: 'MERGED', ticket: '111111' },
      { id: S2, cwd: null, workDir: null, branch: null, pr: null, prUrl: null, prState: null, ticket: null },
    ]);
    expect(flagsSessions(null)).toEqual([]); expect(flagsSessions({})).toEqual([]);
  });
});

describe('sortie de la commande', () => {
  test('les flags d\'une session, avec leur état par environnement et leur origine', () => {
    const r = readFlags(out({
      flags: [flag('mon-flag', { url: 'https://flags.example.com/mon-flag', envs: [{ name: 'dev', state: 'ON' }, { name: 'prod', state: 'partial', detail: '10 %', restrictions: ['userId parmi a, b', ''] }] })],
      sessions: [{ id: S1, flags: [{ name: 'mon-flag', why: ['created', 'Plan', 'created'] }] }],
    }), asked)!.sessions;
    expect(r.get(S1)).toEqual([{ name: 'mon-flag', url: 'https://flags.example.com/mon-flag', missing: false, why: ['created', 'plan'],
      envs: [{ name: 'dev', state: 'on', detail: '', restrictions: [] }, { name: 'prod', state: 'partial', detail: '10 %', restrictions: ['userId parmi a, b'] }] }]);
    expect(r.has(S2)).toBe(false);
  });
  test('un réglage de configuration garde son genre et son libellé ; un flag n\'en porte pas', () => {
    const r = readFlags(out({
      flags: [{ name: 'CLE:droits/exporter', kind: 'setting', label: 'Droit d\'exporter', envs: [{ name: 'dev', state: 'set', detail: 'attribué à A, B' }, { name: 'prod', state: 'UNSET' }] },
        { name: 'mon-flag', kind: 'autre', label: 'ignoré', envs: [] }, { name: 'nu', kind: 'setting', envs: [] }],
      sessions: [{ id: S1, flags: [{ name: 'CLE:droits/exporter', why: ['plan'] }, { name: 'mon-flag', why: ['created'] }, { name: 'nu', why: ['plan'] }] }],
    }), asked)!.sessions.get(S1)!;
    expect(r[0]).toEqual({ name: 'CLE:droits/exporter', url: '', missing: false, why: ['plan'], kind: 'setting', label: 'Droit d\'exporter',
      envs: [{ name: 'dev', state: 'set', detail: 'attribué à A, B', restrictions: [] }, { name: 'prod', state: 'unset', detail: '', restrictions: [] }] });
    expect('kind' in r[1]!).toBe(false); expect('label' in r[1]!).toBe(false);
    expect(r[2]).toMatchObject({ name: 'nu', kind: 'setting' }); expect('label' in r[2]!).toBe(false);
  });
  test('un flag que l\'outil ne connaît pas est dit absent', () => {
    const r = readFlags(out({ flags: [flag('jamais-cree', { missing: true, envs: [] })], sessions: [{ id: S1, flags: [{ name: 'jamais-cree' }] }] }), asked)!.sessions;
    expect(r.get(S1)![0]).toMatchObject({ missing: true, envs: [], why: [] });
  });
  test('un état inconnu est gardé tel quel, une adresse qui n\'est pas http est retirée', () => {
    const r = readFlags(out({ flags: [flag('f', { url: 'javascript:alert(1)', envs: [{ name: 'prod', state: 'unknown' }] })], sessions: [{ id: S1, flags: [{ name: 'f' }] }] }), asked)!.sessions;
    expect(r.get(S1)![0]).toMatchObject({ url: '', envs: [{ name: 'prod', state: 'unknown' }] });
  });
  test('ignorés : session non demandée, flag non décrit, doublon, entrée mal écrite', () => {
    const r = readFlags(out({
      flags: [flag('a'), flag('a', { missing: true }), { envs: [] }, 'x', flag('b')],
      sessions: [{ id: 'cccccccc-3333-4333-8333-333333333333', flags: [{ name: 'a' }] }, { id: S1, flags: [{ name: 'a' }, { name: 'a' }, { name: 'inconnu' }, 3] }, { id: S1, flags: [{ name: 'b' }] }, { id: S2, flags: [] }, null],
    }), asked)!.sessions;
    expect([...r.keys()]).toEqual([S1]);
    expect(r.get(S1)!.map((f) => [f.name, f.missing])).toEqual([['a', false]]);
  });
  test('bornes : environnements, restrictions, flags par session', () => {
    const many = Array.from({ length: 30 }, (_, i) => flag(`f-${i}`, { envs: Array.from({ length: 10 }, (_, e) => ({ name: `e${e}`, state: 'on', restrictions: Array(20).fill('r').map((x, k) => x + k) })) }));
    const r = readFlags(out({ flags: many, sessions: [{ id: S1, flags: many.map((f) => ({ name: f.name })) }] }), asked)!.sessions;
    expect(r.get(S1)).toHaveLength(12);
    expect(r.get(S1)![0]!.envs).toHaveLength(6);
    expect(r.get(S1)![0]!.envs[0]!.restrictions).toHaveLength(8);
  });
  test('pas le contrat : null', () => {
    for (const o of ['', 'pas du json', '[]', '{}', '{"flags":{}}', '"x"']) expect(readFlags(o, asked)).toBeNull();
    expect(readFlags('\ufeff' + out({ flags: [] }), asked)).toEqual({ sessions: new Map(), tickets: new Map() });
  });
});

describe('relevé', () => {
  const good = out({ flags: [flag('a')], sessions: [{ id: S1, flags: [{ name: 'a', why: ['touched'] }] }] });
  const mod = { command: ['python', 'flags.py'], everyMinutes: 5 };
  test('la commande reçoit les sessions, la session porte ses flags et l\'heure du relevé', async () => {
    let input = '';
    const p = new FlagsProbe(async (_c, i) => { input = i; return good; });
    expect(p.of(S1)).toBeNull();
    await p.pass(mod.command, [session(S1, { pr: 42, prState: 'OPEN', ticket: '111111' })], 1000);
    expect(JSON.parse(input)).toEqual({ sessions: [{ id: S1, cwd: 'C:\\depot', workDir: null, branch: 'feat/x', pr: 42, prUrl: null, prState: 'OPEN', ticket: '111111' }], tickets: [] });
    expect(p.of(S1)).toMatchObject({ at: 1000, error: false, list: [{ name: 'a', why: ['touched'] }] });
    expect(p.of(S2)).toBeNull();
  });
  test('commande en échec ou sortie illisible : le relevé précédent reste, marqué en échec', async () => {
    let answer: string | null = good;
    const p = new FlagsProbe(async () => answer);
    await p.pass(mod.command, [session(S1)], 1000);
    answer = null; await p.pass(mod.command, [session(S1)], 2000);
    expect(p.of(S1)).toMatchObject({ at: 1000, error: true });
    answer = 'illisible'; await p.pass(mod.command, [session(S1)], 3000);
    expect(p.of(S1)).toMatchObject({ at: 1000, error: true });
    answer = good; await p.pass(mod.command, [session(S1)], 4000);
    expect(p.of(S1)).toMatchObject({ at: 4000, error: false });
  });
  test('une passe par période, jamais deux à la fois ; une commande changée oublie le relevé', async () => {
    let runs = 0; let release: () => void = () => {};
    const p = new FlagsProbe(() => new Promise((ok) => { runs++; release = () => ok(good); }));
    p.maybeRun(1000, [session(S1)], mod); p.maybeRun(1001, [session(S1)], mod);
    expect(runs).toBe(1);
    release(); await new Promise((r) => setTimeout(r, 0));
    expect(p.of(S1)).not.toBeNull();
    p.maybeRun(1000 + 4 * 60_000, [session(S1)], mod); expect(runs).toBe(1);
    p.maybeRun(1000 + 5 * 60_000, [session(S1)], mod); expect(runs).toBe(2);
    release(); await new Promise((r) => setTimeout(r, 0));
    p.maybeRun(1000 + 5 * 60_000 + 1, [session(S1)], { ...mod, command: ['node', 'autre.mjs'] });
    expect(runs).toBe(3); expect(p.of(S1)).toBeNull();
    release(); await new Promise((r) => setTimeout(r, 0));
    p.clear(); expect(p.of(S1)).toBeNull();
  });
});

describe('demandes du lanceur', () => {
  const answer = out({ flags: [flag('mon-flag')], sessions: [{ id: S1, flags: [{ name: 'mon-flag', why: ['created'] }] }],
    tickets: [{ id: '111111', flags: [{ name: 'mon-flag', why: ['diagnostic'] }, { name: 'pas-decrit' }] }, { id: '333333', flags: [{ name: 'mon-flag' }] }, { id: '222222', flags: [] }, 'x'] });
  test('seules les demandes passées à la commande sont gardées, et seulement avec un flag décrit', () => {
    const r = readFlags(answer, asked, new Set(['111111', '222222']))!;
    expect([...r.tickets.keys()]).toEqual(['111111']);
    expect(r.tickets.get('111111')!.map((f) => [f.name, f.why])).toEqual([['mon-flag', ['diagnostic']]]);
    expect([...r.sessions.keys()]).toEqual([S1]);
    expect(readFlags(answer, asked)!.tickets.size).toBe(0);
  });
  test('une commande qui ne les connaît pas rend des sessions comme avant', () => {
    const r = readFlags(out({ flags: [flag('mon-flag')], sessions: [{ id: S1, flags: [{ name: 'mon-flag' }] }] }), asked, new Set(['111111']))!;
    expect(r.sessions.size).toBe(1); expect(r.tickets.size).toBe(0);
  });
  test('la commande reçoit les demandes, bornées ; le relevé survit à un échec et s\'oublie quand le module s\'éteint', async () => {
    const mod = { command: ['node', 'f.mjs'], everyMinutes: 5 }; let reply: string | null = answer, input = '';
    const p = new FlagsProbe(async (_c, i) => { input = i; return reply; });
    expect(p.ofTicket('111111')).toBeNull();
    await p.pass(mod.command, [session(S1)], 1000, ['111111']);
    expect(JSON.parse(input).tickets).toEqual(['111111']);
    expect(p.ofTicket('111111')).toMatchObject({ at: 1000, error: false, list: [{ name: 'mon-flag', why: ['diagnostic'] }] });
    expect(p.ofTicket('333333')).toBeNull();
    reply = null; await p.pass(mod.command, [session(S1)], 2000, ['111111']);
    expect(p.ofTicket('111111')).toMatchObject({ at: 1000, error: true });
    p.clear(); expect(p.ofTicket('111111')).toBeNull();
    p.maybeRun(5000, [], mod, Array.from({ length: 50 }, (_x, i) => String(100000 + i)));
    expect(JSON.parse(input).tickets).toHaveLength(MAX_TICKETS);
  });
});
