// Module « tracking » : réglage, contrat de la commande du poste, relevé gardé quand elle échoue (tracking.ts).
import { describe, expect, test } from 'vitest';
import { DEFAULT_EVERY_MIN, MAX_TICKETS, TrackingProbe, parseTracking, readTracking, type TrackingSession } from '../src/tracking.ts';
import { MAX_TICKETS as FLAGS_MAX_TICKETS } from '../src/flags.ts';
import { PROTECTED } from '../src/config-edit.ts';

const S1 = 'aaaaaaaa-1111-4111-8111-111111111111', S2 = 'bbbbbbbb-2222-4222-8222-222222222222';
const asked = new Set([S1, S2]);
const session = (id: string, o: Partial<TrackingSession> = {}): TrackingSession => ({ id, cwd: 'C:\\depot', workDir: null, branch: 'feat/x', pr: null, prUrl: null, prState: null, ticket: null, ...o });
const out = (o: unknown): string => JSON.stringify(o);
const board = (id: string, o: Record<string, unknown> = {}) => ({ id, title: `Tableau ${id}`, state: 'live', kpis: [{ name: 'Envois par jour' }], ...o });

describe('réglage modules.tracking', () => {
  test('une commande et sa période', () => {
    expect(DEFAULT_EVERY_MIN).toBe(10);
    expect(parseTracking({ command: ['python', 'suivi.py'] })).toEqual({ command: ['python', 'suivi.py'], everyMinutes: 10 });
    expect(parseTracking({ command: ['python', 'suivi.py'], everyMinutes: 30 })).toEqual({ command: ['python', 'suivi.py'], everyMinutes: 30 });
    for (const e of [0, 1441, '5', NaN]) expect(parseTracking({ command: ['python'], everyMinutes: e })?.everyMinutes).toBe(10);
  });
  test('commande absente ou mal décrite : module éteint', () => {
    for (const v of [null, {}, { enabled: true }, { command: [] }, { command: 'python suivi.py' }, { command: ['python', 3] }, { command: ['  '] }, { command: ['a\nb'] }, { command: Array(21).fill('a') }])
      expect(parseTracking(v)).toBeNull();
  });
  test('réglage protégé : il lance un programme, la page ne le change pas', () => { expect(PROTECTED).toContain('modules.tracking'); });
});

describe('sortie de la commande', () => {
  test('les tableaux d\'une session, avec leur état, leurs indicateurs, leur date et leur PR', () => {
    const r = readTracking(out({
      boards: [{ id: 612, title: 'Relances — suivi', url: 'https://tableaux.example.com/dashboard/612', state: 'LIVE',
        kpis: [{ name: 'Relances envoyées par jour', why: 'zéro envoi = la fonctionnalité ne tourne pas', target: 'au moins 5 par jour ouvré' }, { name: 'Taux de réponse' }],
        since: '2026-12-01T10:15:00Z', pr: 42 }],
      sessions: [{ id: S1, boards: ['612'] }],
    }), asked)!.sessions;
    expect(r.get(S1)).toEqual([{ id: '612', title: 'Relances — suivi', url: 'https://tableaux.example.com/dashboard/612', state: 'live',
      kpis: [{ name: 'Relances envoyées par jour', why: 'zéro envoi = la fonctionnalité ne tourne pas', target: 'au moins 5 par jour ouvré' }, { name: 'Taux de réponse', why: '', target: '' }],
      since: Date.parse('2026-12-01T10:15:00Z'), pr: 42, next: null }]);
    expect(r.has(S2)).toBe(false);
  });
  test('une date en secondes epoch ; sans date, sans PR, sans indicateur', () => {
    const r = readTracking(out({ boards: [board('a', { since: 1_800_000_000, kpis: undefined }), board('b', { since: 'hier', pr: 'x' }), board('c', { since: -3, pr: 4.5 })],
      sessions: [{ id: S1, boards: ['a', 'b', 'c'] }] }), asked)!.sessions.get(S1)!;
    expect(r.map((b) => [b.since, b.pr, b.kpis.length])).toEqual([[1_800_000_000_000, null, 0], [null, null, 1], [null, null, 1]]);
  });
  test('un état inconnu est gardé tel quel, une adresse qui n\'est pas http est retirée', () => {
    const r = readTracking(out({ boards: [board('a', { url: 'javascript:alert(1)', state: 'Archivé' }), board('b', { url: 'http://tableaux.example.com/b', state: undefined })], sessions: [{ id: S1, boards: ['a', 'b'] }] }), asked)!.sessions;
    expect(r.get(S1)!.map((b) => [b.url, b.state])).toEqual([['', 'archivé'], ['http://tableaux.example.com/b', '']]);
  });
  test("l'étape suivante : texte obligatoire, adresse http(s) seulement, bornée", () => {
    const r = readTracking(out({ boards: [
      board('a', { state: 'drafting', next: { text: 'PR #57 du tableau à relire et merger', url: 'https://github.com/acme/app/pull/57' } }),
      board('b', { next: { text: 'à relire', url: 'javascript:alert(1)' } }), board('c', { next: { url: 'https://example.com' } }),
      board('d', { next: 'texte seul' }), board('e', { next: { text: 'n'.repeat(400) } })],
      sessions: [{ id: S1, boards: ['a', 'b', 'c', 'd', 'e'] }] }), asked)!.sessions.get(S1)!;
    expect(r.map((b) => b.next)).toEqual([{ text: 'PR #57 du tableau à relire et merger', url: 'https://github.com/acme/app/pull/57' },
      { text: 'à relire', url: '' }, null, null, { text: 'n'.repeat(200), url: '' }]);
  });
  test('ignorés : session non demandée, tableau non décrit, sans titre, doublon, entrée mal écrite', () => {
    const r = readTracking(out({
      boards: [board('a'), board('a', { title: 'autre' }), { title: 'sans id' }, { id: 'sans-titre' }, 'x', null, board('b')],
      sessions: [{ id: 'cccccccc-3333-4333-8333-333333333333', boards: ['a'] }, { id: S1, boards: ['a', 'a', 'inconnu', 'sans-titre', { id: 'b' }, null] }, { id: S1, boards: ['b'] }, { id: S2, boards: [] }, { id: S2 }, null],
    }), asked)!.sessions;
    expect([...r.keys()]).toEqual([S1]);
    expect(r.get(S1)!.map((b) => [b.id, b.title])).toEqual([['a', 'Tableau a']]);
  });
  test('bornes : indicateurs, tableaux par session, tableaux, longueurs', () => {
    const many = Array.from({ length: 250 }, (_, i) => board(`b-${i}`, { kpis: Array.from({ length: 20 }, (_x, k) => ({ name: `k${k}` })) }));
    const r = readTracking(out({ boards: many, sessions: [{ id: S1, boards: many.map((b) => b.id) }, { id: S2, boards: ['b-199', 'b-200'] }] }), asked)!.sessions;
    expect(r.get(S1)).toHaveLength(8);
    expect(r.get(S1)![0]!.kpis).toHaveLength(12);
    expect(r.get(S2)!.map((b) => b.id)).toEqual(['b-199']);                                                    // 200 tableaux au plus
    const long = readTracking(out({ boards: [{ id: 'i'.repeat(80), title: 't'.repeat(300), kpis: [{ name: 'n'.repeat(200), why: 'w'.repeat(400), target: 'c'.repeat(200) }, { why: 'sans nom' }] }],
      sessions: [{ id: S1, boards: ['i'.repeat(60)] }] }), asked)!.sessions.get(S1)![0]!;
    expect([long.id.length, long.title.length, long.kpis.length, long.kpis[0]!.name.length, long.kpis[0]!.why.length, long.kpis[0]!.target.length]).toEqual([60, 200, 1, 160, 300, 160]);
  });
  test('pas le contrat : null', () => {
    for (const o of ['', 'pas du json', '[]', '{}', '{"boards":{}}', '"x"']) expect(readTracking(o, asked)).toBeNull();
    expect(readTracking('\ufeff' + out({ boards: [] }), asked)).toEqual({ sessions: new Map(), tickets: new Map() });
  });
});

describe('relevé', () => {
  const good = out({ boards: [board('a')], sessions: [{ id: S1, boards: ['a'] }] });
  const mod = { command: ['python', 'suivi.py'], everyMinutes: 10 };
  test('la commande reçoit les sessions, la session porte ses tableaux et l\'heure du relevé', async () => {
    let input = '';
    const p = new TrackingProbe(async (_c, i) => { input = i; return good; });
    expect(p.of(S1)).toBeNull();
    await p.pass(mod.command, [session(S1, { pr: 42, prUrl: 'https://github.com/acme/app/pull/42', prState: 'MERGED', ticket: '111111' })], 1000);
    expect(input).not.toContain('\n');
    expect(JSON.parse(input)).toEqual({ sessions: [{ id: S1, cwd: 'C:\\depot', workDir: null, branch: 'feat/x', pr: 42, prUrl: 'https://github.com/acme/app/pull/42', prState: 'MERGED', ticket: '111111' }], tickets: [] });
    expect(p.of(S1)).toMatchObject({ at: 1000, error: false, list: [{ id: 'a', state: 'live' }] });
    expect(p.of(S2)).toBeNull();
  });
  test('commande en échec ou sortie illisible : le relevé précédent reste, marqué en échec', async () => {
    let answer: string | null = good;
    const p = new TrackingProbe(async () => answer);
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
    const p = new TrackingProbe(() => new Promise((ok) => { runs++; release = () => ok(good); }));
    p.maybeRun(1000, [session(S1)], mod); p.maybeRun(1001, [session(S1)], mod);
    expect(runs).toBe(1);
    release(); await new Promise((r) => setTimeout(r, 0));
    expect(p.of(S1)).not.toBeNull();
    p.maybeRun(1000 + 9 * 60_000, [session(S1)], mod); expect(runs).toBe(1);
    p.maybeRun(1000 + 10 * 60_000, [session(S1)], mod); expect(runs).toBe(2);
    release(); await new Promise((r) => setTimeout(r, 0));
    p.maybeRun(1000 + 10 * 60_000 + 1, [session(S1)], { ...mod, command: ['node', 'autre.mjs'] });
    expect(runs).toBe(3); expect(p.of(S1)).toBeNull();
    release(); await new Promise((r) => setTimeout(r, 0));
    p.clear(); expect(p.of(S1)).toBeNull();
  });
});

describe('demandes du lanceur', () => {
  const answer = out({ boards: [board('612')], sessions: [{ id: S1, boards: ['612'] }],
    tickets: [{ id: '111111', boards: ['612', 'pas-decrit'] }, { id: '333333', boards: ['612'] }, { id: '222222', boards: [] }, 'x'] });
  test('seules les demandes passées à la commande sont gardées, et seulement avec un tableau décrit', () => {
    const r = readTracking(answer, asked, new Set(['111111', '222222']))!;
    expect([...r.tickets.keys()]).toEqual(['111111']);
    expect(r.tickets.get('111111')!.map((b) => b.id)).toEqual(['612']);
    expect([...r.sessions.keys()]).toEqual([S1]);
    expect(readTracking(answer, asked)!.tickets.size).toBe(0);
  });
  test('une commande qui ne les connaît pas rend des sessions seules', () => {
    const r = readTracking(out({ boards: [board('612')], sessions: [{ id: S1, boards: ['612'] }] }), asked, new Set(['111111']))!;
    expect(r.sessions.size).toBe(1); expect(r.tickets.size).toBe(0);
  });
  test('la commande reçoit les demandes, bornées ; le relevé survit à un échec et s\'oublie quand le module s\'éteint', async () => {
    const mod = { command: ['node', 's.mjs'], everyMinutes: 10 }; let reply: string | null = answer, input = '';
    const p = new TrackingProbe(async (_c, i) => { input = i; return reply; });
    expect(p.ofTicket('111111')).toBeNull();
    await p.pass(mod.command, [session(S1)], 1000, ['111111']);
    expect(JSON.parse(input).tickets).toEqual(['111111']);
    expect(p.ofTicket('111111')).toMatchObject({ at: 1000, error: false, list: [{ id: '612' }] });
    expect(p.ofTicket('333333')).toBeNull();
    reply = null; await p.pass(mod.command, [session(S1)], 2000, ['111111']);
    expect(p.ofTicket('111111')).toMatchObject({ at: 1000, error: true });
    p.clear(); expect(p.ofTicket('111111')).toBeNull();
    p.maybeRun(5000, [], mod, Array.from({ length: 90 }, (_x, i) => String(100000 + i)));
    expect(JSON.parse(input).tickets).toHaveLength(60);
    expect(JSON.parse(input).tickets[0]).toBe('100000');                                                       // les plus récentes d'abord : la tête est gardée
    expect([MAX_TICKETS, FLAGS_MAX_TICKETS]).toEqual([60, 30]);                                                // plafond propre au module
  });
});
