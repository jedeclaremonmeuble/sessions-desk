// Ménage des sessions au repos (src/idle-cleanup.ts) : qui est fermé, pourquoi les autres restent, le compte rendu, et
// une passe contre un serveur simulé. Aucun serveur ni session réelle.
import { describe, expect, test } from 'vitest';
import { passOf } from '../src/automations.ts';
import { cleanup, cleanupDef, cleanupPass, cleanupPlan, DEFAULT_RULE, type CleanupState, type Io } from '../src/idle-cleanup.ts';
import { owedOffMark } from '../src/owed-off.ts';
import type { Session } from '../src/state.ts';

const NOW = 1_800_000_000_000, H = 3600e3, SID = '11111111-1111-1111-1111-111111111111';
const point = (n: number): unknown[] => Array.from({ length: n }, (_, i) => ({ id: String(i), text: 'Vérifier à l’écran' }));
const sess = (o: Record<string, unknown> = {}): Session => ({
  pid: 101, sessionId: SID, title: 'Chantier A', status: 'idle', headless: false, done: false, reply: 'Livré.',
  git: { worktree: false, nFiles: 26, upstream: null, ahead: 0, merged: false }, prInfo: { state: 'MERGED' }, statusSince: NOW - 30 * H, ...o,
}) as unknown as Session;
const state = (s: Record<string, unknown> = {}, o: Partial<CleanupState> = {}): CleanupState => ({ now: NOW, sessions: [sess(s)], ...o });
const why = (s: Record<string, unknown> = {}, o: Partial<CleanupState> = {}): string | null | undefined => cleanupPlan(state(s, o), DEFAULT_RULE)[0]?.why;

describe('cleanupPlan', () => {
  test('au repos depuis plus d’un jour, PR mergée, trois points au plus : fermée', () => {
    expect(why()).toBeNull();
    expect(why({ points: point(3) })).toBeNull();
    expect(why({ points: [...point(3), { id: 'x', text: 'fait', state: 'done' }] })).toBeNull();
  });
  test('trop récente, au travail ou sans terminal : même pas citée', () => {
    for (const s of [{ statusSince: NOW - 23 * H }, { statusSince: 0 }, { status: 'busy' }, { status: 'shell' }, { status: 'waiting' }, { headless: true }]) expect(cleanupPlan(state(s), DEFAULT_RULE)).toEqual([]);
  });
  test.each([
    ['pas encore lue', { done: true }], ['réponse attendue de toi', { askVerdict: { v: true } }], ['tâche programmée', { scheduled: [{ durable: true }] }],
    ['commande de fond en cours', { bgTasks: [{}] }], ['message en file', { queued: ['suite'] }], ['pull request ouverte', { prInfo: { state: 'OPEN' } }],
    ['pull request ouverte', { prs: [{ state: 'OPEN' }] }], ['1 étape(s) pas terminée(s)', { tasks: { items: [{ state: 'todo' }, { state: 'done' }] } }],
    ['état git inconnu', { git: null }], ['travail pas poussé', { git: { worktree: true, nFiles: 1 } }], ['travail pas poussé', { git: { worktree: true, nFiles: 0, ahead: 2 } }],
    ['branche pas intégrée', { git: { worktree: true, nFiles: 0, ahead: 0, upstream: 'origin/a', merged: false }, prInfo: null }],
    ['4 points à traiter', { points: point(4) }], ['1 point(s) à traiter, sans pull request mergée', { points: point(1), prInfo: null }],
  ])('gardée : %s', (w, s) => { expect(why(s)).toBe(w); });
  test('gardée : favorite, remise à plus tard, réponse attendue de quelqu’un ou pas encore remise', () => {
    expect(why({}, { favs: [SID] })).toBe('favorite');
    expect(why({}, { snoozed: { [SID]: { until: NOW + H } } })).toBe('remise à plus tard');
    for (const status of ['open', 'replied']) expect(why({}, { teams: { sessions: { [SID]: [{ status }] } } })).toBe('attend une réponse de quelqu’un');
  });
  test('« rien à répondre » : la réponse attendue ne retient plus', () => {
    const memory = { 'cc.owedOff': { v: owedOffMark({}, SID, 'Je continue ?', NOW, true), at: NOW } };
    expect(why({ reply: 'Je continue ?', askVerdict: { v: true } }, { memory })).toBeNull();
  });
});

test('le compte rendu se relit par le module automations', () => {
  const plan = cleanupPlan({ now: NOW, sessions: [sess({ points: point(2) }), sess({ pid: 102, title: 'Chantier B', done: true })] }, DEFAULT_RULE);
  const p = cleanupPass(plan, { closed: [{ title: 'Chantier A', forced: true }], skipped: [] }, false, NOW, NOW + 60_000);
  expect(p).toMatchObject({ status: 'ok', level: 'ok', quiet: false, minutes: 1, summary: '1 session fermée, dont 1 de force · 1 gardée' });
  expect(passOf({ pass: p })).toMatchObject({ at: NOW, status: 'ok', details: [{}, {}, { title: 'Gardées ouvertes', items: ['Chantier B — au repos depuis 30 h · pas encore lue'] }] });
  expect(cleanupPass([], null, false, NOW, NOW)).toMatchObject({ status: 'nothing', quiet: true });
});

describe('une passe', () => {
  const server = (first: CleanupState, closing: CleanupState['closing'], post = { status: 200, body: { id: 7 } as object }) => {
    const sent: unknown[] = []; let posted = false;
    const io: Io = { now: () => NOW, sleep: async () => {}, fetch: async (url, init) => {
      if (url.endsWith('/api/close-many')) {
        // comme le serveur : une action sans l'origine de la page reçoit 403, corps vide
        if ((init!.headers as Record<string, string>).Origin !== 'http://x') return new Response('', { status: 403 });
        posted = true; sent.push(JSON.parse(String(init!.body))); return new Response(JSON.stringify(post.body), { status: post.status }); }
      return new Response(JSON.stringify(posted ? { ...first, closing } : first));
    } };
    return { io, sent };
  };
  test('ferme ce que la règle retient, en revérifiant « au repos », et attend le résultat', async () => {
    const { io, sent } = server(state(), { id: 7, running: false, result: { closed: [{ title: 'Chantier A' }], skipped: [] } });
    expect(await cleanup('http://x', DEFAULT_RULE, false, io)).toMatchObject({ status: 'ok', summary: '1 session fermée · 0 gardée' });
    expect(sent).toEqual([{ pids: [101], rule: 'idle', async: true }]);
  });
  test('à blanc, ou rien à fermer : aucune demande', async () => {
    const a = server(state(), null), b = server(state({ done: true }), null);
    expect(await cleanup('http://x', DEFAULT_RULE, true, a.io)).toMatchObject({ status: 'dry-run', dryRun: true });
    expect(await cleanup('http://x', DEFAULT_RULE, false, b.io)).toMatchObject({ status: 'nothing' });
    expect([...a.sent, ...b.sent]).toEqual([]);
  });
  test('fermeture déjà en cours, ou serveur muet : passe en échec, jamais d’exception', async () => {
    const { io } = server(state(), null, { status: 409, body: { error: 'déjà en cours' } });
    expect(await cleanup('http://x', DEFAULT_RULE, false, io)).toMatchObject({ status: 'failed', level: 'warn', summary: 'Ménage interrompu : déjà en cours' });
    const down: Io = { ...io, fetch: async () => { throw new Error('muet'); } };
    expect(await cleanup('http://x', DEFAULT_RULE, false, down)).toMatchObject({ status: 'failed' });
    const empty: Io = { ...io, fetch: async (url, init) => url.endsWith('/api/close-many') ? new Response('', { status: 403 }) : io.fetch(url, init) };
    expect(await cleanup('http://x', DEFAULT_RULE, false, empty)).toMatchObject({ status: 'failed', summary: 'Ménage interrompu : fermeture refusée (403)' });
  });
});

test('cleanupDef : déclaré par une entrée dont `cli` est ce fichier', () => {
  const env = { home: 'C:\\Users\\me', localAppData: 'C:\\L', temp: 'C:\\T' };
  const e = (cli: string): unknown => ({ modules: { automations: [{ id: 'x', label: 'X', history: '%LOCALAPPDATA%\\h.jsonl', cli }] } });
  expect(cleanupDef(e('%LOCALAPPDATA%\\s\\idle-cleanup.ts'), env)?.history).toBe('C:\\L\\h.jsonl');
  for (const c of [e('C:\\autre.py'), {}, null]) expect(cleanupDef(c, env)).toBeNull();
});
