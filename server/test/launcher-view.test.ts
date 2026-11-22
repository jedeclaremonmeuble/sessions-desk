// La vue d'une demande du lanceur (launcher-view.ts) : UNE étape et UN état de run, dont découlent les gestes proposés
// et le « à toi ». Ces cas étaient ceux de runOrders, orderStage, deliveryOrders et runTodo dans la page.
import { describe, expect, test } from 'vitest';
import { STAGES, UNSETTLED_HOLD_MS, requestView, runState, type ViewInput, type ViewWait } from '../src/launcher-view.ts';

const NOW = Date.UTC(2026, 10, 22, 17, 0, 0), MIN = 60000, AT = NOW - 10 * MIN;
const PR = ['merge', 'review', 'recette-skip', 'rework'];
const PHASES = ['diagnostic', 'suite', 'dev', 'relecture', 'recette', 'reprise', 'conflit', 'relance', 'reveil', 'go', 'merge', 'production', 'doc'];
const view = (o: Partial<ViewInput>) => requestView({ stage: null, wait: null, phase: 'diagnostic', running: false, outcome: 'posted', at: AT, now: NOW, ...o });
const orders = (phase: string, stage: string | null, wait: ViewWait | null = null) => view({ phase, stage, wait }).orders;
const todo = (o: Partial<ViewInput>) => view(o).todo?.kind ?? null;

describe('gestes proposés selon l’étape et la phase du run', () => {
  test('livraison demandée, en cours ou faite : plus aucun geste de livraison, quel que soit le run affiché', () => {
    for (const stage of ['delivering', 'deploying', 'in-production']) {
      for (const phase of ['dev', 'relecture', 'recette', 'reprise', 'conflit', 'merge', 'go']) expect(orders(phase, stage)).toEqual([]);
      expect(orders('diagnostic', stage)).toEqual(['verdict']);
    }
  });
  test('PR en attente : les gestes de PR, même depuis un run de diagnostic ou de livraison', () => {
    expect(orders('relecture', 'pr-awaiting-approval')).toEqual(PR);
    expect(orders('merge', 'pr-awaiting-approval')).toEqual(PR);
    expect(orders('diagnostic', 'pr-awaiting-approval')).toEqual([...PR, 'verdict']);
  });
  test('sans étape : la phase du run décide', () => {
    expect(orders('diagnostic', null)).toEqual(['go', 'verdict']);
    expect(orders('dev', null)).toEqual(PR);
    // Run de livraison ou de mémoire : la demande est livrée ou en train de l'être.
    for (const phase of ['merge', 'production', 'doc']) expect(orders(phase, null)).toEqual([]);
    // PR connue de l'attente : gestes de PR, même sur un run de diagnostic.
    expect(orders('diagnostic', 'pr-review', { stage: 'pr-review', prNumber: 42 })).toEqual([...PR, 'verdict']);
  });
  test('pas de second feu vert sur un run go, sauf dev mort', () => {
    expect(orders('go', null)).toEqual([]);
    expect(orders('go', 'diagnosis-held')).toEqual([]);
    // Dev en échec : le go seul retombe souvent sur la même panne ⇒ la reprise en session est offerte à côté.
    expect(orders('go', 'dev-failed')).toEqual(['go', 'session']);
    expect(orders('dev', 'dev-failed', { stage: 'dev-failed', prNumber: 42 })).toEqual(['go', 'session']);
    expect(orders('go', 'dev-abandoned')).toEqual(['go']);
  });
  test('dev abandonné, PR fermée : plus aucun geste de PR, un nouveau go seulement', () => {
    for (const stage of ['dev-abandoned', 'pr-closed']) expect(orders('dev', stage, { stage, prNumber: 42 })).toEqual(['go']);
  });
  test('étape inconnue : dite telle quelle, aucun geste', () => {
    const v = view({ phase: 'dev', stage: 'etape-nouvelle', wait: { stage: 'etape-nouvelle', waitingOn: 'actor', prNumber: 42 } });
    expect(v).toMatchObject({ stage: 'etape-nouvelle', known: false, orders: [] });
    expect(v.todo).toEqual({ kind: 'other', stage: 'etape-nouvelle' });
    expect(view({ stage: 'diagnosis-held' }).known).toBe(true);
    expect(view({ stage: null }).known).toBe(true);
  });
});

describe('livraison refusée : « Livrer la PR » cède à la suite qui a un sens', () => {
  const refused = (refusalKind: string, phase = 'merge') => orders(phase, 'pr-awaiting-approval', { stage: 'pr-awaiting-approval', prNumber: 42, refusalKind });
  test('commits ajoutés : relire puis livrer, ou reprendre en session', () => {
    expect(refused('head-changed')).toEqual(['adopt', 'review', 'recette-skip', 'rework', 'session']);
  });
  test('panne technique : relancer, ou reprendre en session', () => {
    expect(refused('technical')).toEqual(['retry', 'review', 'recette-skip', 'rework', 'session']);
  });
  test('conflit : reprendre en session, puis relire la PR rebasée et la livrer', () => {
    expect(refused('conflict')).toEqual(['session', 'review', 'recette-skip', 'rework', 'resolved']);
  });
  test('doublon, autre refus : reprendre en session seulement', () => {
    for (const k of ['duplicate', 'autre']) expect(refused(k)).toEqual(['session', 'review', 'recette-skip', 'rework']);
  });
  test('le refus vaut pour la demande : un run plus ancien de la frise ne repropose pas « Livrer »', () => {
    expect(refused('conflict', 'dev')).not.toContain('merge');
    // Pas de livraison proposée : le refus ne change rien.
    expect(orders('dev', 'dev-failed', { stage: 'dev-failed', refusalKind: 'conflict' })).toEqual(['go', 'session']);
  });
});

describe('état du run', () => {
  const before = { stage: 'pr-awaiting-approval', prNumber: 42, since: AT - MIN }, after = { ...before, since: AT + MIN };
  test('en cours, pas encore soldé, soldé', () => {
    expect(runState(true, 'running', AT, before)).toBe('running');
    expect(runState(false, 'running', AT, before)).toBe('unsettled');
    expect(runState(false, 'Running', AT, null)).toBe('unsettled');
    // Attente publiée APRÈS le départ du run : c'est la sienne.
    expect(runState(false, 'running', AT, after)).toBe('settled');
    expect(runState(false, 'pr-open', AT, before)).toBe('settled');
    expect(runState(false, null, AT, null)).toBe('settled');
  });
  test('run en cours : rien à piloter, rien « à toi »', () => {
    const v = view({ phase: 'reprise', stage: 'pr-awaiting-approval', wait: before, running: true, outcome: 'running' });
    expect(v).toMatchObject({ run: 'running', held: true, orders: [], todo: null });
  });
  test('run pas encore soldé : l’étape publiée est celle d’avant lui — ni « Livrer la PR », ni pastille', () => {
    const v = view({ phase: 'reprise', stage: 'pr-awaiting-approval', wait: before, outcome: 'running' });
    expect(v).toMatchObject({ run: 'unsettled', held: true, orders: [], todo: null });
    expect(view({ phase: 'reprise', stage: 'pr-awaiting-approval', wait: after, outcome: 'running' })).toMatchObject({ run: 'settled', orders: PR, todo: { kind: 'pr' } });
  });
  test('run planté que le lanceur ne solde jamais : les gestes reviennent au bout d’une heure', () => {
    const old = { phase: 'reprise', stage: 'pr-awaiting-approval', wait: { ...before, since: AT - 2 * UNSETTLED_HOLD_MS }, outcome: 'running' };
    expect(view({ ...old, at: NOW - UNSETTLED_HOLD_MS + MIN }).orders).toEqual([]);
    expect(view({ ...old, at: NOW - UNSETTLED_HOLD_MS })).toMatchObject({ run: 'unsettled', held: false, orders: PR, todo: null });
  });
});

describe('« à toi » : ce que la demande attend de l’utilisateur', () => {
  test('diagnostic posé : feu vert attendu, seulement si le détail offre l’ordre', () => {
    expect(view({ stage: 'diagnosis-held' }).todo).toEqual({ kind: 'go', stage: 'diagnosis-held' });
    expect(todo({ stage: 'diagnosis-held', phase: 'suite' })).toBe('go');
    expect(todo({ stage: 'diagnosis-held', phase: 'go' })).toBeNull();   // run `go` : le correctif est en file
    for (const phase of ['doc', 'merge', 'production']) expect(todo({ stage: 'diagnosis-held', phase })).toBeNull();
  });
  test('PR à valider, livraison refusée, autre attente de l’utilisateur', () => {
    expect(todo({ phase: 'relecture', stage: 'pr-awaiting-approval', wait: { stage: 'pr-awaiting-approval' } })).toBe('pr');
    expect(todo({ phase: 'relecture', stage: 'pr-awaiting-approval' })).toBe('pr');
    expect(todo({ phase: 'merge', wait: { stage: 'pr-awaiting-approval', refusalKind: 'conflict' } })).toBe('refused');
    expect(view({ phase: 'dev', wait: { stage: 'dev-failed', waitingOn: 'actor' } }).todo).toEqual({ kind: 'other', stage: 'dev-failed' });
  });
  test('rien à faire : livraison ou déploiement en route, demande livrée ou écartée', () => {
    expect(todo({ phase: 'merge', wait: { stage: 'delivering', waitingOn: 'runner' } })).toBeNull();
    expect(todo({ phase: 'production', wait: { stage: 'deploying', waitingOn: 'pipeline' } })).toBeNull();
    for (const stage of [null, 'in-production', 'diagnosis-skipped', 'dev-abandoned', 'dev-running']) expect(todo({ stage })).toBeNull();
  });
});

describe('cohérence, sur toutes les combinaisons étape × phase × état du run × refus × PR', () => {
  test('pastille et gestes ne se contredisent jamais', () => {
    let n = 0;
    for (const stage of [null, ...STAGES, 'etape-nouvelle']) for (const phase of PHASES) for (const waitingOn of [null, 'actor', 'runner'])
      for (const refusalKind of [null, 'head-changed', 'technical', 'conflict', 'duplicate']) for (const prNumber of [null, 42])
        for (const [running, outcome] of [[true, 'running'], [false, 'running'], [false, 'pr-open']] as const) {
          const wait = stage ? { stage, waitingOn, refusalKind, prNumber, since: AT - MIN } : null;
          const v = view({ stage, wait, phase, running, outcome });
          const ctx = JSON.stringify({ stage, phase, waitingOn, refusalKind, prNumber, running, outcome });
          n++;
          // Un run en cours ou pas encore soldé ne propose rien et n'attend rien de l'utilisateur.
          if (v.run !== 'settled') expect([v.held, v.orders, v.todo], ctx).toEqual([true, [], null]);
          else expect(v.held, ctx).toBe(false);
          // La pastille annonce un geste que le détail offre.
          if (v.todo?.kind === 'go') expect(v.orders, ctx).toContain('go');
          if (v.todo?.kind === 'pr') expect(v.orders, ctx).toContain('merge');
          if (v.todo?.kind === 'refused') expect(v.orders, ctx).not.toContain('merge');
          // Jamais un feu vert et une livraison à la fois ; jamais de livraison une fois la livraison prise ou le dev mort.
          expect(v.orders.includes('go') && v.orders.includes('merge'), ctx).toBe(false);
          if (['delivering', 'deploying', 'in-production', 'dev-failed', 'dev-abandoned', 'pr-closed', 'etape-nouvelle'].includes(String(stage)))
            expect(v.orders.some((o) => ['merge', 'adopt', 'retry', 'resolved'].includes(o)), ctx).toBe(false);
          expect(new Set(v.orders).size, ctx).toBe(v.orders.length);
        }
    expect(n).toBe((STAGES.length + 2) * PHASES.length * 3 * 5 * 2 * 3);
  });
});
