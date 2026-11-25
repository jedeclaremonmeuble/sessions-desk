// Consigne de livraison d'une demande (« livre-la seule dès que sa PR est relue ✅ ») : la règle qui décide
// (standingStep, pure), puis le serveur qui la pose, la suit et tape l'ordre — une fois. Dossier du lanceur fictif,
// faux pilote, ordre remplacé par un témoin : aucune session réelle, aucun port, aucune commande lancée.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import type { Dashboard } from '../src/state.ts';
import { Launcher, givenEntry } from '../src/launcher.ts';
import { STANDING_KEEP_MS, requestView, standingOffered, standingStep, type Standing, type StandingRun, type ViewWait } from '../src/launcher-view.ts';

const NOW = Date.UTC(2026, 10, 25, 9, 0, 0), MIN = 60000, HOUR = 60 * MIN;
const ORDER: Standing = { hd: '111111', at: NOW - 5 * HOUR, pr: 42 };
const READY: ViewWait = { stage: 'pr-awaiting-approval', waitingOn: 'actor', prNumber: 42 };
const run = (phase: string, ago: number, o: Partial<StandingRun> = {}): StandingRun => ({ phase, at: NOW - ago, outcome: 'ready', ...o });
// diagnostic → go → dev → relecture ✅
const REVIEWED = [run('diagnostic', 6 * HOUR, { outcome: 'posted' }), run('go', 5 * HOUR, { outcome: null }), run('dev', 4 * HOUR), run('relecture', 3 * HOUR, { verdict: 'ok' })];
const step = (o: { order?: Standing; wait?: ViewWait | null; runs?: StandingRun[]; stage?: string | null; closed?: boolean; now?: number }) =>
  standingStep(o.order ?? ORDER, { stage: o.stage ?? 'pr-awaiting-approval', wait: o.wait === undefined ? READY : o.wait, runs: o.runs ?? REVIEWED, closed: !!o.closed, now: o.now ?? NOW });

describe('standingStep : livrer, attendre ou retirer la consigne', () => {
  test('PR à valider, relue ✅ depuis le dernier changement de code, jamais refusée : on livre', () => {
    expect(step({})).toEqual({ act: 'fire' });
    // Recette ✅ aussi quand il y en a eu une ; l'ordre des deux contrôles ne compte pas.
    expect(step({ runs: [...REVIEWED, run('recette', 2 * HOUR, { verdict: 'ok' })] })).toEqual({ act: 'fire' });
    expect(step({ runs: [REVIEWED[2]!, run('recette', 3.5 * HOUR, { verdict: 'OK' }), REVIEWED[3]!] })).toEqual({ act: 'fire' });
    // Consigne posée avant toute PR (au feu vert) : elle vaut pour la PR qui arrive.
    expect(step({ order: { ...ORDER, pr: null } })).toEqual({ act: 'fire' });
  });
  test('relecture absente, à reprendre, en échec ou antérieure au dernier changement de code : on attend', () => {
    const wait = { act: 'wait', why: 'review' };
    expect(step({ runs: REVIEWED.slice(0, 3) })).toEqual(wait);
    expect(step({ runs: [...REVIEWED.slice(0, 3), run('relecture', 3 * HOUR, { verdict: 'a-reprendre' })] })).toEqual(wait);
    expect(step({ runs: [...REVIEWED.slice(0, 3), run('relecture', 3 * HOUR, { verdict: 'ok', outcome: 'failed' })] })).toEqual(wait);
    expect(step({ runs: [...REVIEWED.slice(0, 3), run('relecture', 3 * HOUR)] })).toEqual(wait);
    // Reprise (ou conflit résolu) APRÈS la relecture ✅ : ce qui a été relu n'est plus ce qui partirait.
    for (const phase of ['reprise', 'conflit', 'dev']) expect(step({ runs: [...REVIEWED, run(phase, 2 * HOUR)] }), phase).toEqual(wait);
    // …et la relecture suivante ✅ relance la consigne ; la dernière relecture fait foi, pas une plus ancienne.
    expect(step({ runs: [...REVIEWED, run('reprise', 2 * HOUR), run('relecture', HOUR, { verdict: 'ok' })] })).toEqual({ act: 'fire' });
    expect(step({ runs: [...REVIEWED, run('relecture', HOUR, { verdict: 'a-reprendre' })] })).toEqual(wait);
    // Aucun run de code connu : rien ne prouve ce qui a été relu.
    expect(step({ runs: [run('relecture', HOUR, { verdict: 'ok' })] })).toEqual(wait);
    expect(step({ runs: [] })).toEqual(wait);
  });
  test('recette autre que ✅ : on attend, même relue ✅', () => {
    for (const verdict of ['ko', 'inconclusive', undefined]) expect(step({ runs: [...REVIEWED, run('recette', 2 * HOUR, { verdict })] }), String(verdict)).toEqual({ act: 'wait', why: 'testing' });
  });
  test('le lanceur travaille encore (run en cours ou pas soldé, ordre déposé, étape où il a la main) : on attend', () => {
    const wait = { act: 'wait', why: 'working' };
    expect(step({ runs: [...REVIEWED, run('recette', 10 * MIN, { running: true })] })).toEqual(wait);
    expect(step({ runs: [...REVIEWED, run('recette', 10 * MIN, { outcome: 'running' })] })).toEqual(wait);
    expect(step({ wait: { ...READY, dropped: 'review' } })).toEqual(wait);
    expect(step({ wait: { ...READY, waitingOn: 'runner' } })).toEqual(wait);
  });
  test('pas encore de PR à valider : on attend', () => {
    const wait = { act: 'wait', why: 'no-pr' };
    expect(step({ stage: 'diagnosis-held', wait: null })).toEqual(wait);
    expect(step({ stage: 'dev-running', wait: { stage: 'dev-running', waitingOn: 'runner' } })).toEqual(wait);
    expect(step({ stage: 'pr-review', wait: { stage: 'pr-review', waitingOn: 'runner', prNumber: 42 } })).toEqual(wait);
    expect(step({ wait: { ...READY, prNumber: null } })).toEqual(wait);
    expect(step({ stage: null, wait: null })).toEqual(wait);
    expect(step({ stage: 'etape-nouvelle', wait: { stage: 'etape-nouvelle', waitingOn: 'actor', prNumber: 42 } })).toEqual(wait);
  });
  test('livraison refusée : la consigne tombe — jamais de seconde tentative seule', () => {
    for (const refusalKind of ['conflict', 'head-changed', 'technical', 'duplicate', 'autre']) expect(step({ wait: { ...READY, refusalKind } }), refusalKind).toEqual({ act: 'drop', why: 'refused' });
  });
  test('la consigne tombe aussi : autre PR, demande close, dev mort, déjà livrée, trop vieille', () => {
    expect(step({ wait: { ...READY, prNumber: 43 } })).toEqual({ act: 'drop', why: 'pr-changed' });
    expect(step({ closed: true })).toEqual({ act: 'drop', why: 'closed' });
    for (const stage of ['dev-failed', 'dev-abandoned', 'pr-closed']) expect(step({ stage, wait: null }), stage).toEqual({ act: 'drop', why: 'dead' });
    for (const stage of ['delivering', 'deploying', 'in-production', 'deploy-failed', 'deploy-unknown', 'rollback-requested', 'reverting'])
      expect(step({ stage, wait: { stage, waitingOn: 'runner', prNumber: 42 } }), stage).toEqual({ act: 'drop', why: 'delivered' });
    expect(step({ order: { ...ORDER, at: NOW - STANDING_KEEP_MS - MIN } })).toEqual({ act: 'drop', why: 'expired' });
  });
  test('standingOffered : proposée tant qu’un correctif peut encore arriver à une PR à valider', () => {
    for (const stage of [null, 'diagnosing', 'diagnosis-held', 'dev-queued', 'dev-running', 'pr-review', 'pr-awaiting-approval']) expect(standingOffered(stage, null), String(stage)).toBe(true);
    for (const stage of ['delivering', 'deploying', 'in-production', 'deploy-failed', 'dev-failed', 'dev-abandoned', 'pr-closed', 'etape-nouvelle']) expect(standingOffered(stage, null), stage).toBe(false);
    expect(standingOffered('pr-awaiting-approval', { ...READY, refusalKind: 'conflict' })).toBe(false);
    const view = (o: object) => requestView({ stage: 'diagnosis-held', wait: null, phase: 'diagnostic', running: false, outcome: 'posted', at: NOW - HOUR, now: NOW, ...o });
    expect(view({}).standing).toBe(true);
    expect(view({ waitingOn: 'recap' }).standing).toBe(false);
  });
});

describe('le serveur pose, suit et exécute la consigne', () => {
  const root = mkdtempSync(join(tmpdir(), 'sd-consigne-')), state = join(root, 'etat'); mkdirSync(state);
  const now = Date.now();
  const stamp = (ms: number): string => { const d = new Date(ms), p = (n: number): string => String(n).padStart(2, '0');
    return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}-${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}`; };
  const dirs: Record<string, string> = {};
  const addRun = (hd: string, ago: number, phase: string): string => { const d = join(root, 'runs', 'HD-' + hd, stamp(now - ago) + '-' + phase); mkdirSync(d, { recursive: true }); return (dirs[hd + ':' + phase] = d); };
  addRun('111111', 3 * HOUR, 'dev'); addRun('111111', 2 * HOUR, 'relecture'); addRun('222222', 3 * HOUR, 'dev');
  const stages = (o: Record<string, object>): void => writeFileSync(join(root, 'stages.json'), JSON.stringify({ sent: Object.fromEntries(Object.entries(o).map(([k, v]) => [k, JSON.stringify(v)])) }), 'utf8');
  const reviews = (verdict: string): void => writeFileSync(join(root, 'state.json'), JSON.stringify({ requests: { '111111': { dev: { runDir: dirs['111111:dev'], outcome: 'pr-open', review: { runDir: dirs['111111:relecture'], outcome: 'ready', verdict } } } } }), 'utf8');
  const pr = (n: number, more: object = {}): object => ({ stage: 'pr-awaiting-approval', waitingOn: 'actor', prNumber: n, since: new Date(now - HOUR).toISOString(), ...more });
  const mk = (cli: string): Launcher => new Launcher({ cfg: { modules: { launcher: { root, cli, python: 'python' }, quota: null }, temp: root, suffix: '' }, sf: (n: string) => join(state, n),
    driver: { call: async () => [] }, openSessions: async () => [], sessionTags: () => null } as unknown as Dashboard);
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const sent: unknown[] = [], notes: string[] = [];
  const tick = async (l: Launcher, answer: object = { ok: true, message: 'HD-111111 : livraison enregistrée' }): Promise<void> => {
    await l.standingTick((t) => { notes.push(t); }, async (j) => { sent.push(j); return answer as Record<string, unknown>; });
    await new Promise((r) => setTimeout(r, 20));   // l'ordre est détaché : laisser sa réponse s'enregistrer
  };
  const rec = (l: Launcher, hd: string) => l.standing().find((r) => r.hd === hd);

  test('poser : refusé sans commande du lanceur, sur une demande livrée, ou sur une demande invalide', () => {
    stages({ '111111': pr(42), '333333': { stage: 'in-production', waitingOn: 'recap' } });
    expect(mk('').setStanding({ hd: '111111', on: true }, {})).toHaveProperty('error');
    const l = mk('C:\\chemin\\orchestrateur.py');
    expect(l.setStanding({ hd: '333333', on: true }, {})).toHaveProperty('error');
    for (const j of [null, {}, { hd: '111111' }, { hd: 'x', on: true }, { hd: '111111', on: 'oui' }]) expect(l.setStanding(j, {}), JSON.stringify(j)).toHaveProperty('error');
    expect(l.standing()).toEqual([]);
  });
  test('posée sur une PR pas encore relue ✅ : elle attend et dit quoi ; aucune commande ne part', async () => {
    const l = mk('C:\\chemin\\orchestrateur.py');
    stages({ '111111': pr(42) }); reviews('a-reprendre');
    expect(l.setStanding({ hd: '111111', on: true }, {})).toMatchObject({ ok: true, standing: { hd: '111111', pr: 42, state: 'armed' } });
    await tick(l);
    expect(sent).toEqual([]);
    expect(rec(l, '111111')).toMatchObject({ state: 'armed', why: 'review' });
    expect(((await l.view(24, true)).standing as { hd: string }[]).map((r) => r.hd)).toEqual(['111111']);
  });
  test('relue ✅ : l’ordre de livraison part UNE fois, il est journalisé comme venant de la consigne, et notifié', async () => {
    const l = mk('C:\\chemin\\orchestrateur.py');
    reviews('ok'); l.invalidate();
    await tick(l);
    expect(sent).toEqual([{ hd: '111111', order: 'merge', confirm: true }]);
    expect(rec(l, '111111')).toMatchObject({ state: 'fired', message: 'HD-111111 : livraison enregistrée' });
    expect(notes.some((t) => t.includes('livraison lancée par ta consigne'))).toBe(true);
    expect(((await l.view(24, true)).given as Record<string, unknown>[])[0]).toMatchObject({ hd: '111111', order: 'merge', auto: true });
    // Passe suivante, même état : rien ne repart (ni depuis ce serveur, ni depuis un serveur redémarré).
    await tick(mk('C:\\chemin\\orchestrateur.py'));
    expect(sent).toHaveLength(1);
  });
  test('refus du lanceur : dit tel quel, jamais retenté ; retirer la consigne l’efface', async () => {
    const l = mk('C:\\chemin\\orchestrateur.py');
    expect(l.setStanding({ hd: '111111', on: false }, {})).toEqual({ ok: true, standing: null });
    expect(l.setStanding({ hd: '111111', on: true }, {})).toMatchObject({ ok: true });
    await tick(l, { error: 'HD-111111 : la PR a reçu des commits depuis les contrôles' });
    expect(sent).toHaveLength(2);
    expect(rec(l, '111111')).toMatchObject({ state: 'refused', message: 'HD-111111 : la PR a reçu des commits depuis les contrôles' });
    await tick(mk('C:\\chemin\\orchestrateur.py'));
    expect(sent).toHaveLength(2);
    expect(mk('x').setStanding({ hd: '111111', on: false }, {})).toEqual({ ok: true, standing: null });
    expect(mk('x').standing()).toEqual([]);
  });
  test('livraison refusée entre-temps, ou PR changée : la consigne est retirée d’office et le dit', async () => {
    const l = mk('C:\\chemin\\orchestrateur.py');
    stages({ '111111': pr(42), '222222': pr(50) });
    l.setStanding({ hd: '111111', on: true }, {}); l.setStanding({ hd: '222222', on: true }, {});
    stages({ '111111': pr(42, { deliverRefusedKind: 'conflict' }), '222222': pr(51) }); l.invalidate();
    const before = sent.length; await tick(l);
    expect(sent).toHaveLength(before);
    expect(rec(l, '111111')).toMatchObject({ state: 'dropped', why: 'refused' });
    expect(rec(l, '222222')).toMatchObject({ state: 'dropped', why: 'pr-changed' });
    expect(notes.filter((t) => t.includes('consigne de livraison retirée'))).toHaveLength(2);
  });
  test('ordre parti sans réponse connue (serveur arrêté au milieu) : jamais rejoué', async () => {
    const file = join(state, 'sessions-dashboard-launcher-standing.json');
    stages({ '111111': pr(42) });
    writeFileSync(file, JSON.stringify({ '111111': { hd: '111111', at: now - HOUR, pr: 42, state: 'firing', doneAt: now - 20 * MIN } }), 'utf8');
    const before = sent.length; await tick(mk('C:\\chemin\\orchestrateur.py'));
    expect(sent).toHaveLength(before);
    expect(JSON.parse(readFileSync(file, 'utf8'))['111111']).toMatchObject({ state: 'refused' });
  });
  test('givenEntry : un ordre tapé par la consigne porte `auto`, un ordre de l’utilisateur non', () => {
    expect(givenEntry({ hd: '111111', order: 'merge', auto: true }, {}, 5)).toMatchObject({ auto: true });
    expect(givenEntry({ hd: '111111', order: 'merge', auto: 'oui' }, {}, 5)).not.toHaveProperty('auto');
  });
});
