// La vue d'une demande du lanceur (launcher-view.ts) : UNE étape et UN état de run, dont découlent les gestes proposés
// et le « à toi », la couleur de la ligne, le bandeau de livraison et « abandonner ». Ces cas étaient ceux de la page.
import { describe, expect, test } from 'vitest';
import { STAGES, TAKEN_HOLD_MS, UNSETTLED_HOLD_MS, heldOrders, publishesWait, requestView, runState, scopingOf, withDroppedOrders, type DroppedAction, type HeldOrder, type ViewInput, type ViewWait } from '../src/launcher-view.ts';

const NOW = Date.UTC(2026, 10, 22, 17, 0, 0), MIN = 60000, AT = NOW - 10 * MIN;
const PR = ['merge', 'review', 'recette-skip', 'rework'];
const PHASES = ['diagnostic', 'suite', 'dev', 'relecture', 'recette', 'reprise', 'conflit', 'relance', 'reveil', 'go', 'merge', 'production', 'doc'];
const view = (o: Partial<ViewInput>) => requestView({ stage: null, wait: null, phase: 'diagnostic', running: false, outcome: 'posted', at: AT, now: NOW, ...o });
const orders = (phase: string, stage: string | null, wait: ViewWait | null = null) => view({ phase, stage, wait }).orders;
const todo = (o: Partial<ViewInput>) => view(o).todo?.kind ?? null;

describe('qui a la main', () => {
  const ball = (o: Partial<ViewInput>) => view(o).ball;
  test('l’utilisateur dès que la vue porte un « à toi »', () => {
    expect(ball({ phase: 'relecture', stage: 'pr-awaiting-approval', wait: { stage: 'pr-awaiting-approval', waitingOn: 'actor', prNumber: 42 } })).toBe('user');
    expect(ball({ stage: 'diagnosis-held', waitingOn: 'actor' })).toBe('user');
    expect(ball({ phase: 'dev', stage: 'dev-abandoned', waitingOn: 'actor' })).toBe('user');
  });
  test('le lanceur : run en cours ou pas soldé, ordre déposé, étape où il se dit attendu', () => {
    expect(ball({ stage: 'diagnosis-held', waitingOn: 'actor', running: true })).toBe('launcher');
    expect(ball({ stage: 'diagnosis-held', waitingOn: 'actor', outcome: 'running' })).toBe('launcher');
    expect(ball({ phase: 'relecture', stage: 'pr-awaiting-approval', wait: { stage: 'delivering', waitingOn: 'runner', prNumber: 42, dropped: 'merge' } })).toBe('launcher');
    expect(ball({ phase: 'dev', stage: 'dev-running', wait: { stage: 'dev-running', waitingOn: 'runner' } })).toBe('launcher');
    expect(ball({ phase: 'merge', stage: 'deploying', wait: { stage: 'deploying', waitingOn: 'runner', prNumber: 42 } })).toBe('launcher');
  });
  test('plus personne : en production, ou demande que le lanceur dit close', () => {
    expect(ball({ phase: 'production', stage: 'in-production', waitingOn: 'recap' })).toBe('done');
    expect(ball({ phase: 'production', stage: 'in-production' })).toBe('done');
    expect(ball({ stage: 'diagnosis-held', waitingOn: 'recap' })).toBe('done');
  });
  test('quelqu’un d’autre quand le lanceur nomme un tiers ; rien d’attendu sinon', () => {
    expect(ball({ stage: 'diagnosing', wait: { stage: 'diagnosing', waitingOn: 'requester' } })).toBe('other');
    expect(ball({ stage: 'diagnosis-skipped', waitingOn: 'actor' })).toBe('none');
    expect(ball({ stage: null })).toBe('none');
    // Feu vert déjà donné (run go) : plus de « à toi », et le lanceur ne se dit pas encore attendu.
    expect(ball({ phase: 'go', stage: 'diagnosis-held', waitingOn: 'actor', outcome: null })).toBe('none');
  });
});

describe('gestes proposés selon l’étape et la phase du run', () => {
  test('livraison demandée, en cours, faite ou défaite (PR mergée) : plus aucun geste de livraison ni feu vert, quel que soit le run affiché', () => {
    for (const stage of ['delivering', 'deploying', 'in-production', 'deploy-failed', 'deploy-unknown', 'rollback-requested', 'reverting']) {
      expect(orders('dev', stage, { stage, waitingOn: 'actor', prNumber: 42 })).toEqual([]);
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
    expect(orders('go', 'dev-abandoned')).toEqual(['go', 'session']);
  });
  test('dev abandonné, PR fermée : plus aucun geste de PR, un nouveau go seulement', () => {
    expect(orders('dev', 'dev-abandoned', { stage: 'dev-abandoned', prNumber: 42 })).toEqual(['go', 'session']);
    expect(orders('dev', 'pr-closed', { stage: 'pr-closed', prNumber: 42 })).toEqual(['go']);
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
    expect(refused('conflict')).toEqual(['session', 'resolve', 'review', 'recette-skip', 'rework', 'resolved']);
  });
  test('doublon : reprendre en session seulement', () => {
    expect(refused('duplicate')).toEqual(['session', 'review', 'recette-skip', 'rework']);
  });
  test('autre refus, ou de nature inconnue : reprendre en session d’abord, puis relire la PR corrigée et la livrer ; relancer reste offert', () => {
    for (const k of ['other', 'autre']) expect(refused(k)).toEqual(['session', 'review', 'recette-skip', 'rework', 'resolved', 'retry']);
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
  test('plus personne attendu par le lanceur (demande traitée hors de lui) : rien « à toi », ni feu vert ni abandon', () => {
    const done = (o: Partial<ViewInput> = {}) => view({ stage: 'diagnosis-held', waitingOn: 'recap', ...o });
    for (const c of ['manual', 'none', 'fix', null]) expect(done({ conclusion: c }).todo, String(c)).toBeNull();
    expect(done({ stage: 'dev-abandoned', phase: 'dev', outcome: 'ready' }).todo).toBeNull();
    expect(done({ conclusion: 'manual' })).toMatchObject({ orders: ['verdict'], abandon: false, closed: 'handled', conclusion: 'manual' });
    for (const w of ['actor', 'runner', null, undefined, 7]) expect(todo({ stage: 'diagnosis-held', conclusion: 'manual', waitingOn: w }), String(w)).toBe('manual');
  });
  test('questions posées au demandeur : plus de feu vert attendu, le feu vert reste offert', () => {
    const v = view({ stage: 'diagnosis-held', waitingOn: 'requester' });
    expect(v).toMatchObject({ todo: null, ball: 'other', asked: true, rediag: true });
    expect(v.orders).toContain('go');
    // Sans cette attente, le feu vert est bien ce que la demande attend.
    expect(view({ stage: 'diagnosis-held', waitingOn: 'actor' })).toMatchObject({ asked: false, todo: { kind: 'go' }, ball: 'user' });
    // Une étape qui ne conclut pas, ou une demande close, n'est pas « en attente du demandeur ».
    expect(view({ phase: 'dev', stage: 'dev-running', waitingOn: 'requester' }).asked).toBe(false);
    expect(view({ stage: 'diagnosis-held', waitingOn: 'requester', abandoned: true }).asked).toBe(false);
  });
  test('question posée à un collègue : plus de feu vert attendu — rien « à toi » par carte, l’envoi à faire par Teams', () => {
    const card = { referent: 'Alex Martin', subject: 'Facturation', channel: 'card' }, teams = { ...card, channel: 'teams' };
    const held = (ask: unknown, o: Partial<ViewInput> = {}) => view({ stage: 'diagnosis-held', waitingOn: 'actor', ask, ...o });
    // Partie par carte : personne d'ici n'est attendu, le feu vert reste offert sans être annoncé.
    expect(held(card)).toMatchObject({ todo: null, ball: 'other', ask: card, orders: ['go', 'verdict'], abandon: true });
    // À envoyer : c'est le geste qui reste.
    expect(held(teams)).toMatchObject({ todo: { kind: 'send', stage: 'diagnosis-held' }, ball: 'user', ask: teams, orders: ['go', 'verdict'] });
    // Le run parle d'abord : en cours, la demande est chez le lanceur.
    expect(held(card, { running: true })).toMatchObject({ todo: null, ball: 'launcher' });
    // Feu vert déjà donné (run `go`) : rien n'est à envoyer d'ici, le correctif part.
    expect(held(teams, { phase: 'go' }).todo).toBeNull();
    // Demande traitée ailleurs : plus personne n'est attendu.
    expect(held(teams, { waitingOn: 'recap' })).toMatchObject({ todo: null, ball: 'done' });
    // L'attente ne vaut qu'au diagnostic posé : un correctif en route l'ignore.
    expect(view({ phase: 'dev', stage: 'dev-running', ask: card })).toMatchObject({ ask: null });
    // Forme inattendue : comme si rien n'était publié.
    for (const bad of [null, 'Alex', [card], { referent: 'Alex Martin' }, { ...card, channel: 'email' }, { ...card, referent: ' ' }])
      expect(held(bad), JSON.stringify(bad)).toMatchObject({ ask: null, todo: { kind: 'go' }, ball: 'user' });
    // Texte borné : ce qui s'affiche vient d'un fichier écrit ailleurs.
    expect(held({ ...card, referent: 'x'.repeat(200), subject: 'y'.repeat(200) }).ask).toEqual({ referent: 'x'.repeat(80), subject: 'y'.repeat(60), channel: 'card' });
  });
  test('questions posées à l’utilisateur par le diagnostic : une décision est attendue, pas un feu vert', () => {
    const held = (o: Partial<ViewInput> = {}) => view({ stage: 'diagnosis-held', conclusion: 'fix', waitingOn: 'actor', techAnswer: { questions: 2 }, ...o });
    expect(held()).toMatchObject({ answers: 2, todo: { kind: 'answer', stage: 'diagnosis-held' }, ball: 'user', orders: ['go', 'verdict'], abandon: true });
    // Quelle que soit la conclusion : ni « à clore » ni « geste manuel » avant sa réponse.
    for (const conclusion of ['none', 'manual', null]) expect(held({ conclusion }).todo?.kind, String(conclusion)).toBe('answer');
    // Elle passe devant la question d'un collègue ; un cadrage ouvert depuis passe devant elle.
    expect(held({ ask: { referent: 'Alex Martin', subject: 'Facturation', channel: 'card' } })).toMatchObject({ todo: { kind: 'answer' }, ball: 'user' });
    expect(held({ scoping: '222222' }).todo?.kind).toBe('scope');
    // Feu vert déjà pris, run en cours, demande close ailleurs, correctif en route : plus rien à trancher ici.
    expect(held({ phase: 'go' }).todo).toBeNull();
    expect(held({ running: true }).todo).toBeNull();
    expect(held({ waitingOn: 'recap' })).toMatchObject({ answers: 0, todo: null, ball: 'done' });
    expect(view({ phase: 'dev', stage: 'dev-running', techAnswer: { questions: 2 } }).answers).toBe(0);
    // Forme inattendue, ou lanceur plus ancien : comme avant.
    for (const bad of [undefined, null, 2, 'deux', {}, { questions: 0 }, { questions: -1 }, { questions: 1.5 }])
      expect(held({ techAnswer: bad }), JSON.stringify(bad)).toMatchObject({ answers: 0, todo: { kind: 'go' } });
  });
  test('cadrage ouvert depuis la demande : c’est lui qui est attendu, le feu vert reste offert', () => {
    const held = (o: Partial<ViewInput> = {}) => view({ stage: 'diagnosis-held', conclusion: 'fix', waitingOn: 'actor', scoping: '222222', ...o });
    expect(held()).toMatchObject({ scoping: '222222', todo: { kind: 'scope', stage: 'diagnosis-held' }, ball: 'user', orders: ['go', 'verdict'], abandon: true });
    // Run « cadrage » du lanceur (celui qui a créé la demande) : même vue.
    expect(held({ phase: 'cadrage', outcome: 'created' }).todo).toEqual({ kind: 'scope', stage: 'diagnosis-held' });
    // Sans cadrage, ou numéro de forme inattendue : le feu vert attendu, comme avant.
    for (const bad of [null, undefined, '', 'abc', 222222, '0', 'HD-222222', ['222222']]) expect(held({ scoping: bad }), JSON.stringify(bad)).toMatchObject({ scoping: null, todo: { kind: 'go' } });
    // Feu vert déjà pris, run en cours, demande close ailleurs : plus rien « à toi ».
    expect(held({ phase: 'go' }).todo).toBeNull();
    expect(held({ running: true }).todo).toBeNull();
    expect(held({ waitingOn: 'recap' })).toMatchObject({ todo: null, ball: 'done' });
    // Une question partie vers un collègue passe devant ; rien à corriger se clôt d'abord par le cadrage ouvert.
    expect(held({ ask: { referent: 'Alex Martin', subject: 'Facturation', channel: 'card' } }).todo).toBeNull();
    expect(held({ conclusion: 'none' }).todo?.kind).toBe('scope');
    // Le cadrage ne vaut qu'au diagnostic posé : un correctif en route l'ignore.
    expect(view({ phase: 'dev', stage: 'dev-running', scoping: '222222' })).toMatchObject({ scoping: null, todo: null });
    expect(view({ phase: 'relecture', stage: 'pr-awaiting-approval', scoping: '222222', wait: { stage: 'pr-awaiting-approval', waitingOn: 'actor', prNumber: 42 } }).todo?.kind).toBe('pr');
  });
  test('scopingOf : la dernière demande de cadrage créée, telle que le lanceur la note', () => {
    const created = (n: unknown, more: object = {}) => ({ card: 1, status: 'created', created: n, title: 'Chantier', ...more });
    expect(scopingOf([created(222222)])).toBe('222222');
    expect(scopingOf([created(222222), created(1333333)])).toBe('1333333');
    expect(scopingOf([created('HD-222222')])).toBe('222222');
    // Création refusée ou sautée : rien n'est ouvert ; une création plus ancienne tient.
    expect(scopingOf([{ card: 2, status: 'skipped', created: null, reason: 'refusée' }])).toBeNull();
    expect(scopingOf([created(222222), { card: 2, status: 'skipped', created: null }])).toBe('222222');
    for (const bad of [null, undefined, 'x', {}, [], [null], ['x'], [created(null)], [created(0)], [created('abc')], [created(12)]]) expect(scopingOf(bad), JSON.stringify(bad)).toBeNull();
  });
  test('diagnostic sans correctif de code : à clore, ou geste à la main — plus un feu vert attendu', () => {
    const held = (conclusion: unknown, o: Partial<ViewInput> = {}) => view({ stage: 'diagnosis-held', conclusion, fixKinds: ['none', 'external', 'Pas-Un-Type', 7], ...o });
    expect(held('none').todo).toEqual({ kind: 'close', stage: 'diagnosis-held' });
    expect(held('manual').todo).toEqual({ kind: 'manual', stage: 'diagnosis-held' });
    for (const c of ['fix', null, undefined, 'bidule', 3]) expect(held(c).todo?.kind, String(c)).toBe('go');
    // Rien à corriger : « clore » passe devant le feu vert (gardé : le diagnostic peut se tromper) et remplace « abandonner ».
    expect(held('none').orders).toEqual(['close', 'go', 'verdict']);
    expect(held('none').abandon).toBe(false);
    expect(held('manual').orders).toEqual(['go', 'verdict']);
    expect(held('manual').abandon).toBe(true);
    expect(held('fix').orders).toEqual(['go', 'verdict']);
    // Le bandeau dit la conclusion, et les types annoncés passent filtrés.
    expect(held('none').band).toEqual({ look: 'none', kind: 'nothing-to-fix' });
    expect(held('manual').band).toEqual({ look: 'none', kind: 'manual-fix' });
    expect(held('none').fixKinds).toEqual(['none', 'external']);
    // Les flags que la note nomme : filtrés, sans doublon, seulement avec une conclusion.
    expect(held('manual', { fixKinds: ['flag'], fixFlags: ['mon-flag', 'mon-flag', 'a b', '', 7, '<x>'] }).fixFlags).toEqual(['mon-flag']);
    expect(held('manual', { fixFlags: 'mon-flag' }).fixFlags).toEqual([]);
    expect(held('bidule', { fixFlags: ['mon-flag'] }).fixFlags).toEqual([]);
    expect(held('manual').fixFlags).toEqual([]);
    expect(held('bidule')).toMatchObject({ conclusion: null, fixKinds: [], band: { kind: 'no-fix' } });
    // Feu vert déjà pris (run `go`), run en cours : ni « clore », ni pastille — et l'abandon revient où il était offert.
    expect(held('none', { phase: 'go' })).toMatchObject({ orders: [], todo: null, abandon: true });
    expect(held('none', { running: true })).toMatchObject({ orders: [], todo: null, abandon: false });
    // La conclusion ne vaut qu'à l'étape du diagnostic posé : un correctif en route l'ignore.
    expect(view({ stage: 'dev-running', conclusion: 'none' })).toMatchObject({ conclusion: null, orders: ['verdict'], todo: null });
    expect(view({ stage: 'pr-awaiting-approval', conclusion: 'none' }).orders).not.toContain('close');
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
    for (const stage of [null, 'in-production', 'diagnosis-skipped', 'dev-running']) expect(todo({ stage })).toBeNull();
  });
  test('dev abandonné par le lanceur : à l’utilisateur de décider de la suite, sans attente publiée', () => {
    expect(view({ phase: 'dev', outcome: 'ready', stage: 'dev-abandoned' }).todo).toEqual({ kind: 'other', stage: 'dev-abandoned' });
    expect(view({ phase: 'dev', outcome: 'ready', stage: 'dev-abandoned', latest: true }).look).toBe('waiting');
    expect(view({ phase: 'diagnostic', stage: 'dev-abandoned', latest: false }).look).toBe('done');   // un run plus ancien a fini sa part
  });
  test('le lanceur a la main (dev en file, dev en cours, contrôles d’après-dev) : aucun geste, sauf s’il attend l’utilisateur', () => {
    for (const stage of ['dev-queued', 'dev-running']) {
      for (const phase of ['dev', 'reprise', 'go']) expect(orders(phase, stage, { stage, waitingOn: 'runner' }), stage + ' ' + phase).toEqual([]);
      expect(orders('dev', stage)).toEqual([]);
      expect(orders('diagnostic', stage)).toEqual(['verdict']);
      expect(orders('dev', stage, { stage, waitingOn: 'actor' })).toEqual(PR);
    }
  });
});

describe('couleur de la ligne', () => {
  const look = (o: Partial<ViewInput>) => view({ phase: 'dev', latest: true, ...o }).look;
  test('en cours, en échec, à valider, livré, à reprendre', () => {
    expect(look({ running: true, outcome: 'failed' })).toBe('busy');
    expect(look({ outcome: 'timeout' })).toBe('waiting');
    expect(look({ outcome: 'posted', verdict: 'refus' })).toBe('waiting');
    expect(look({ outcome: 'posted', wait: { stage: 'dev-failed' } })).toBe('waiting');
    expect(look({ outcome: 'pr-open', wait: { stage: 'pr-awaiting-approval' } })).toBe('ask');
    expect(look({ outcome: 'merged' })).toBe('done');
    expect(look({ outcome: 'merged', verdict: 'a-reprendre' })).toBe('idle');
    expect(look({ outcome: 'skipped' })).toBe('idle');
  });
  test('« attend l’utilisateur » ne colore que le dernier run de la demande', () => {
    const wait = { stage: 'pr-awaiting-approval', prNumber: 42 };
    expect(look({ outcome: 'posted', wait, latest: false })).toBe('done');
    expect(look({ outcome: 'posted', wait: { stage: 'dev-failed' }, latest: false })).toBe('done');
    // Un échec du run lui-même reste rouge, dernier ou non.
    expect(look({ outcome: 'failed', wait, latest: false })).toBe('waiting');
  });
  test('run pas encore soldé : ni son code brut, ni la couleur de l’attente de l’étape d’avant', () => {
    const before = { stage: 'pr-awaiting-approval', since: AT - MIN };
    expect(look({ outcome: 'running', wait: before })).toBe('idle');
    // Attente publiée APRÈS le départ du run : c'est la sienne.
    expect(look({ outcome: 'running', wait: { ...before, since: AT + MIN } })).toBe('ask');
  });
});

describe('bandeau de livraison', () => {
  const band = (stage: string | null, prNumber: number | null = null) => view({ stage, wait: stage && prNumber ? { stage, prNumber } : null }).band;
  test('en production, en route, en échec, rien', () => {
    expect(band(null)).toBeNull();
    expect(band('in-production')).toEqual({ look: 'prod', kind: 'in-production' });
    expect(band('deploying')).toEqual({ look: 'onway', kind: 'deploying' });
    expect(band('delivering')).toEqual({ look: 'onway', kind: 'delivering' });
    expect(band('deploy-failed')).toEqual({ look: 'failed', kind: 'deploy-failed' });
    expect(band('deploy-unknown')).toEqual({ look: 'failed', kind: 'deploy-unknown' });
    for (const stage of ['rollback-requested', 'reverting']) expect(band(stage)).toEqual({ look: 'failed', kind: 'rollback' });
    for (const stage of ['dev-abandoned', 'pr-closed', 'diagnosis-skipped']) expect(band(stage, 42)).toEqual({ look: 'none', kind: stage });
  });
  test('PR ouverte : dite pour une PR en relecture ou en attente, et dès que l’attente en porte une', () => {
    for (const stage of ['pr-awaiting-approval', 'pr-review']) expect(band(stage)).toEqual({ look: 'onway', kind: 'pr-open' });
    expect(band('dev-failed', 42)).toEqual({ look: 'onway', kind: 'pr-open' });
    expect(band('dev-failed')).toEqual({ look: 'none', kind: 'no-fix' });
    expect(band('diagnosis-held')).toEqual({ look: 'none', kind: 'no-fix' });
  });
  test('demande traitée hors du lanceur (plus personne attendu, rien livré par lui) : le bandeau le dit, la ligne ne réclame plus rien', () => {
    const done = (stage: string, o: Partial<ViewInput> = {}) => view({ stage, waitingOn: 'recap', phase: 'dev', outcome: 'ready', latest: true, ...o });
    for (const stage of ['dev-abandoned', 'dev-failed', 'pr-closed', 'diagnosis-skipped', 'diagnosis-held', 'diagnosis-failed'])
      expect(done(stage), stage).toMatchObject({ band: { look: 'none', kind: 'handled' }, todo: null, ball: 'done' });
    // Dev mort : le dernier run de la demande ne la colore plus, qu'il soit noté réussi ou porte lui-même l'abandon.
    for (const stage of ['dev-abandoned', 'dev-failed', 'pr-closed']) for (const outcome of ['ready', 'abandoned', 'failed', null])
      expect(done(stage, { outcome }).look, stage + ' ' + outcome).toBe('idle');
    expect(done('diagnosis-held', { phase: 'diagnostic', outcome: 'posted' }).look).toBe('done');
    for (const c of ['none', 'manual']) expect(done('diagnosis-held', { conclusion: c }).band?.kind, c).toBe('handled');
    // Un run plus ancien garde la couleur de son résultat ; tant que l'utilisateur est attendu, rien ne change.
    expect(done('dev-abandoned', { outcome: 'abandoned', latest: false }).look).toBe('waiting');
    expect(view({ stage: 'dev-abandoned', waitingOn: 'actor', phase: 'dev', outcome: 'ready', latest: true })).toMatchObject({ band: { kind: 'dev-abandoned' }, look: 'waiting' });
    // Ce que le lanceur a livré, ce qui est en route et une étape inconnue gardent leur bandeau.
    expect(done('in-production', { phase: 'production' }).band).toEqual({ look: 'prod', kind: 'in-production' });
    expect(done('pr-review').band?.kind).toBe('pr-open');
    expect(done('etape-nouvelle').band?.kind).toBe('unknown');
  });
  test('en production, flag de la livraison éteint : ni « prod » ni « terminée »', () => {
    const prod = (o: Partial<ViewInput> = {}) => view({ stage: 'in-production', waitingOn: 'recap', phase: 'production', outcome: 'in-production', ...o });
    // Le lanceur ne dit rien des flags (livraison sans flag, lanceur plus ancien) : comme avant.
    expect(prod()).toMatchObject({ band: { look: 'prod', kind: 'in-production' }, ball: 'done' });
    for (const junk of [null, 'mon-flag', [], [42, '', 'a b', '<x>']]) expect(prod({ flagsOff: junk, flagsOn: junk }).band, String(junk)).toEqual({ look: 'prod', kind: 'in-production' });
    // Flag éteint : le code est déployé, la fonction non — bandeau à part, et il reste quelque chose à faire.
    expect(prod({ flagsOff: ['mon-flag'] })).toMatchObject({ band: { look: 'dark', kind: 'in-production', flagsOff: ['mon-flag'] }, ball: 'other' });
    expect(prod({ flagsOff: ['a', 'a', 'b'], flagsOn: ['b', 'c'] }).band).toEqual({ look: 'dark', kind: 'in-production', flagsOff: ['a', 'b'], flagsOn: ['c'] });
    // Flag allumé : livrée et active, le bandeau peut le nommer.
    expect(prod({ flagsOn: ['mon-flag'] })).toMatchObject({ band: { look: 'prod', kind: 'in-production', flagsOn: ['mon-flag'] }, ball: 'done' });
    // Ces champs ne comptent qu'en production.
    expect(view({ stage: 'deploying', flagsOff: ['mon-flag'] }).band).toEqual({ look: 'onway', kind: 'deploying' });
    // Demande abandonnée : close, quoi que disent les flags.
    expect(prod({ flagsOff: ['mon-flag'], abandoned: true })).toMatchObject({ closed: 'dropped', ball: 'done' });
  });
  test('étape inconnue : bandeau neutre, rien n’est affirmé de la livraison', () => {
    expect(band('etape-nouvelle', 42)).toEqual({ look: 'none', kind: 'unknown' });
  });
  test('le même quel que soit le run affiché', () => {
    const wait = { stage: 'pr-awaiting-approval', prNumber: 42 };
    expect(view({ phase: 'diagnostic', wait, latest: false, running: true }).band).toEqual(view({ phase: 'relecture', wait, latest: true }).band);
  });
});

describe('« abandonner le sujet » : tant qu’aucun correctif n’est en route ni livré', () => {
  const abandon = (stage: string | null, o: Partial<ViewInput> = {}) => view({ stage, ...o }).abandon;
  test('selon l’étape', () => {
    for (const stage of [null, 'diagnosis-held', 'diagnosis-skipped', 'diagnosis-failed', 'dev-abandoned', 'dev-failed', 'pr-closed']) expect(abandon(stage), String(stage)).toBe(true);
    for (const stage of ['diagnosing', 'dev-queued', 'dev-running', 'pr-review', 'pr-awaiting-approval', 'delivering', 'deploying', 'deploy-failed', 'deploy-unknown',
      'in-production', 'rollback-requested', 'reverting']) expect(abandon(stage), stage).toBe(false);
  });
  test('pas sur une étape inconnue, ni depuis un run en cours ou pas encore soldé', () => {
    expect(abandon('etape-nouvelle')).toBe(false);
    expect(abandon('diagnosis-held', { running: true })).toBe(false);
    expect(abandon('diagnosis-held', { outcome: 'running' })).toBe(false);
  });
});

describe('attente publiée pour une demande', () => {
  test('toujours, jamais, ou seulement si le lanceur dit qui est attendu', () => {
    for (const stage of ['pr-awaiting-approval', 'deploying', 'dev-failed']) expect(publishesWait(stage, null)).toBe(true);
    for (const stage of ['diagnosis-held', 'in-production', 'diagnosis-skipped', 'dev-abandoned', 'pr-closed']) expect(publishesWait(stage, 'actor')).toBe(false);
    for (const stage of ['delivering', 'pr-review', 'dev-running', 'etape-nouvelle', '']) {
      expect(publishesWait(stage, 'runner'), stage).toBe(true);
      expect(publishesWait(stage, null), stage).toBe(false);
    }
  });
});

describe('demande close : abandonnée par l’utilisateur, ou traitée hors du lanceur', () => {
  const DEAD = ['diagnosis-held', 'diagnosis-skipped', 'diagnosis-failed', 'dev-abandoned', 'dev-failed', 'pr-closed'];
  test('sujet abandonné : plus aucun geste, ni abandon, ni « à toi », ni consigne — que l’étape le dise déjà ou non', () => {
    for (const stage of [null, ...DEAD]) for (const waitingOn of ['actor', 'recap', null]) for (const phase of ['diagnostic', 'dev', 'go'])
      expect(view({ stage, waitingOn, phase, abandoned: true, conclusion: 'none', latest: true }), `${stage} ${waitingOn} ${phase}`)
        .toMatchObject({ closed: 'dropped', orders: [], abandon: false, todo: null, standing: false, ball: 'done' });
    // Le dernier run d'un dev mort ne garde pas la demande en rouge le temps que l'étape dise « plus personne ».
    expect(view({ stage: 'dev-abandoned', waitingOn: 'actor', phase: 'dev', outcome: 'abandoned', latest: true, abandoned: true }).look).toBe('idle');
  });
  test('traitée hors du lanceur : ni feu vert ni abandon ; la reprise en session et le verdict restent', () => {
    for (const stage of DEAD) {
      const v = view({ stage, waitingOn: 'recap', conclusion: 'none' });
      expect(v, stage).toMatchObject({ closed: 'handled', abandon: false, todo: null, standing: false, ball: 'done', band: { kind: 'handled' } });
      expect(v.orders.filter((o) => o !== 'session' && o !== 'verdict'), stage).toEqual([]);
    }
    expect(view({ stage: 'dev-abandoned', waitingOn: 'recap', phase: 'dev', outcome: 'ready' }).orders).toEqual(['session']);
    expect(view({ stage: 'dev-failed', waitingOn: 'recap', phase: 'diagnostic' }).orders).toEqual(['session', 'verdict']);
  });
  test('portée par une session : close comme « traitée », mais dite « portée par une session », et rendue au retrait de la marque', () => {
    // Cas vécu : HD-111111 diagnostiquée, puis reprise par une session ; la carte proposait encore le feu vert.
    for (const stage of ['diagnosis-held', 'diagnosis-skipped', 'dev-abandoned']) {
      const v = view({ stage, waitingOn: 'recap', sessionHandled: true });
      expect(v, stage).toMatchObject({ closed: 'session', abandon: false, todo: null, standing: false, ball: 'done', band: { look: 'none', kind: 'session-handled' } });
      expect(v.orders, stage).not.toContain('go');
    }
    // Marque retirée : le lanceur rend l'attente et le champ disparaît — les gestes reviennent.
    expect(view({ stage: 'diagnosis-held', waitingOn: 'actor' })).toMatchObject({ closed: null, abandon: true, orders: ['go', 'verdict'] });
    // Sans `recap`, le champ seul ne ferme rien : c'est le lanceur qui dit que plus personne n'est attendu.
    expect(view({ stage: 'diagnosis-held', waitingOn: 'actor', sessionHandled: true }).closed).toBeNull();
    // Une PR liée mergée reste « livrée hors du lanceur ».
    expect(view({ stage: 'dev-abandoned', waitingOn: 'recap', sessionHandled: true, outside: { pr: 4320 } }).band?.kind).toBe('merged-outside');
  });
  test('« nouveau diagnostic » : offert là où rien n’est en route, jamais sur une demande close ni pendant un run', () => {
    // Demande sans étape : aucun diagnostic n'a abouti, c'est le premier cas où on le redemande.
    expect(view({ stage: null }).rediag).toBe(true);
    for (const stage of ['diagnosis-held', 'diagnosis-skipped', 'diagnosis-failed', 'dev-failed', 'dev-abandoned', 'pr-closed'])
      expect(view({ stage, waitingOn: 'actor' }).rediag, stage).toBe(true);
    for (const stage of ['diagnosing', 'dev-queued', 'dev-running', 'pr-review', 'pr-awaiting-approval', 'delivering', 'deploying', 'in-production'])
      expect(view({ stage, waitingOn: 'actor' }).rediag, stage).toBe(false);
    // Diagnostic qui conclut « rien à corriger » : « abandonner » cède la place à « clore », le nouveau diagnostic reste.
    expect(view({ stage: 'diagnosis-held', waitingOn: 'actor', conclusion: 'none' })).toMatchObject({ abandon: false, rediag: true });
    expect(view({ stage: 'diagnosis-held', waitingOn: 'actor', running: true }).rediag).toBe(false);
    expect(view({ stage: 'diagnosis-held', waitingOn: 'recap' }).rediag).toBe(false);
    expect(view({ stage: 'diagnosis-held', waitingOn: 'actor', abandoned: true }).rediag).toBe(false);
  });
  test('ni une demande ouverte, ni une demande livrée, ne sont « closes »', () => {
    for (const stage of [null, ...STAGES]) expect(view({ stage, waitingOn: 'actor' }).closed, String(stage)).toBeNull();
    expect(view({ stage: 'in-production', waitingOn: 'recap', phase: 'production' })).toMatchObject({ closed: null, ball: 'done' });
    // Rouverte : le lanceur ne dit plus « plus personne », les gestes reviennent.
    expect(view({ stage: 'diagnosis-held', waitingOn: 'actor' })).toMatchObject({ closed: null, abandon: true, orders: ['go', 'verdict'] });
  });
});

describe('PR liée à la demande et mergée hors du lanceur', () => {
  const DEAD = ['diagnosis-held', 'diagnosis-skipped', 'diagnosis-failed', 'dev-abandoned', 'dev-failed', 'pr-closed'];
  test('rien de livré par le lanceur : « livrée hors du lanceur », sans feu vert, ni « à toi », ni abandon', () => {
    for (const stage of DEAD) for (const waitingOn of ['actor', 'recap', null]) {
      const v = view({ stage, waitingOn, phase: 'diagnostic', latest: true, outside: { pr: 4320 } });
      expect(v, `${stage} ${waitingOn}`).toMatchObject({ band: { look: 'prod', kind: 'merged-outside', pr: 4320 }, closed: 'handled', todo: null, abandon: false, standing: false, ball: 'done' });
      expect(v.orders.filter((o) => o !== 'session' && o !== 'verdict'), stage).toEqual([]);
    }
    // Le dernier run d'un dev mort ne colore plus la demande.
    expect(view({ stage: 'dev-failed', waitingOn: 'actor', phase: 'dev', outcome: 'failed', latest: true, outside: { pr: 7 } }).look).toBe('idle');
  });
  test('ce que le lanceur livre, ou a en route, garde son bandeau ; un abandon reste un abandon ; PR illisible ignorée', () => {
    expect(view({ stage: 'in-production', phase: 'production', outside: { pr: 7 } }).band).toEqual({ look: 'prod', kind: 'in-production' });
    expect(view({ stage: 'pr-awaiting-approval', wait: { stage: 'pr-awaiting-approval', waitingOn: 'actor', prNumber: 8 }, phase: 'dev', outside: { pr: 7 } }).band).toEqual({ look: 'onway', kind: 'pr-open' });
    expect(view({ stage: 'diagnosis-held', abandoned: true, outside: { pr: 7 } })).toMatchObject({ closed: 'dropped', band: { kind: 'merged-outside' } });
    for (const pr of [0, -1, 1.5, NaN]) expect(view({ stage: 'diagnosis-held', waitingOn: 'actor', outside: { pr } }).band).toEqual({ look: 'none', kind: 'no-fix' });
    expect(view({ stage: 'diagnosis-held', waitingOn: 'actor', outside: null }).todo).toMatchObject({ kind: 'go' });
  });
  test('diagnostic posé APRÈS le merge (demande rouverte une fois livrée) : la PR ne la clôt plus, le geste attendu revient', () => {
    const merged = '2026-01-10T08:00:00Z', after = Date.parse('2026-01-16T09:00:00Z'), before = Date.parse('2026-01-05T09:00:00Z');
    const held = { stage: 'diagnosis-held', waitingOn: 'actor', phase: 'relance', latest: true, outside: { pr: 4320, mergedAt: merged } };
    expect(view({ ...held, conclusion: 'manual', since: after })).toMatchObject({ closed: null, todo: { kind: 'manual' }, ball: 'user', band: { look: 'none', kind: 'manual-fix' } });
    expect(view({ ...held, conclusion: 'fix', since: after })).toMatchObject({ closed: null, todo: { kind: 'go' }, ball: 'user', orders: ['go', 'verdict'] });
    // Diagnostic d'AVANT le merge (le correctif est parti par une autre voie ensuite) : toujours « livrée hors du lanceur ».
    expect(view({ ...held, conclusion: 'manual', since: before })).toMatchObject({ closed: 'handled', todo: null, ball: 'done', band: { kind: 'merged-outside', pr: 4320 } });
    // Date inconnue, d'un côté ou de l'autre : rien ne rouvre.
    for (const o of [{ since: 0 }, { since: undefined }, { since: after, outside: { pr: 4320 } }, { since: after, outside: { pr: 4320, mergedAt: null } }, { since: after, outside: { pr: 4320, mergedAt: 'hier' } }])
      expect(view({ ...held, conclusion: 'manual', ...o }).closed, JSON.stringify(o)).toBe('handled');
    // Seule une étape qui porte un diagnostic : un dev mort ou une PR fermée après le merge restent livrés par l'autre voie.
    for (const stage of ['dev-abandoned', 'dev-failed', 'pr-closed', 'diagnosis-skipped'])
      expect(view({ ...held, stage, since: after }).band?.kind, stage).toBe('merged-outside');
    // Le lanceur dit que plus personne n'est attendu : la demande reste close, sans « à toi ».
    expect(view({ ...held, waitingOn: 'recap', since: after })).toMatchObject({ closed: 'handled', todo: null, ball: 'done' });
  });
});

describe('cohérence, sur toutes les combinaisons étape × phase × état du run × refus × PR', () => {
  test('pastille et gestes ne se contredisent jamais', () => {
    let n = 0;
    for (const stage of [null, ...STAGES, 'etape-nouvelle']) for (const phase of PHASES) for (const waitingOn of [null, 'actor', 'runner'])
      for (const refusalKind of [null, 'head-changed', 'technical', 'conflict', 'duplicate', 'autre']) for (const prNumber of [null, 42])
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
          if (['delivering', 'deploying', 'in-production', 'deploy-failed', 'deploy-unknown', 'rollback-requested', 'reverting', 'dev-failed', 'dev-abandoned', 'pr-closed', 'etape-nouvelle'].includes(String(stage)))
            expect(v.orders.some((o) => ['merge', 'adopt', 'retry', 'resolved'].includes(o)), ctx).toBe(false);
          expect(new Set(v.orders).size, ctx).toBe(v.orders.length);
          // Un run retenu n'offre pas l'abandon ; la couleur suit l'état du run.
          if (v.held) expect(v.abandon, ctx).toBe(false);
          expect(v.look === 'busy', ctx).toBe(v.run === 'running');
          // Le bandeau dit « en production » pour cette seule étape, et jamais rien sans étape.
          expect(v.band?.look === 'prod', ctx).toBe(stage === 'in-production');
          expect(v.band === null, ctx).toBe(stage === null);
          // La même demande, CLOSE : tout ce que la vue porte le dit d'une seule voix.
          for (const c of [view({ stage, wait, phase, running, outcome, abandoned: true }), view({ stage, wait, phase, running, outcome, waitingOn: 'recap' })]) {
            if (!c.closed) continue;
            expect([c.abandon, c.todo, c.standing], ctx).toEqual([false, null, false]);
            expect(c.orders.some((o) => o !== 'session' && o !== 'verdict'), ctx).toBe(false);
            if (c.closed === 'dropped') expect(c.orders, ctx).toEqual([]);
            if (!c.held && !wait?.waitingOn) expect(c.ball, ctx).toBe('done');
          }
        }
    expect(n).toBe((STAGES.length + 2) * PHASES.length * 3 * 6 * 2 * 3);
  });
});

describe('ordre déposé, pas encore pris par le lanceur (withDroppedOrders)', () => {
  const pr = { hd: '111111', title: 'titre', stage: 'pr-awaiting-approval', waitingOn: 'actor', detail: 'PR prête', prNumber: 42, prUrl: 'u', since: AT, refusalKind: 'commits', prHead: 'h' };
  const one = (w: Record<string, unknown>, action: DroppedAction, at = NOW - MIN) => withDroppedOrders([w], [{ hd: '111111', action, at }])[0]!;
  test('livraison depuis une PR à valider : « livraison demandée » depuis l’ordre, la PR gardée, le refus d’avant oublié', () => {
    const w = one(pr, 'merge');
    expect(w).toMatchObject({ hd: '111111', title: 'titre', stage: 'delivering', waitingOn: 'runner', prNumber: 42, since: NOW - MIN, refusalKind: null, dropped: 'merge' });
    const v = view({ phase: 'relecture', stage: 'pr-awaiting-approval', wait: w as ViewWait });
    expect(v.orders).toEqual([]);
    expect(v.band?.kind).toBe('delivering');
    expect(v.todo).toBeNull();
  });
  test('relecture, recette, recette sautée, reprise : la main au lanceur sur la PR, plus aucun geste ni « à toi »', () => {
    for (const action of ['review', 'recette', 'recette-skip', 'rework', 'resolve'] as const) {
      const w = one(pr, action);
      expect(w).toMatchObject({ stage: 'pr-review', waitingOn: 'runner', since: NOW - MIN, dropped: action, prNumber: 42 });
      const v = view({ phase: 'relecture', stage: 'pr-awaiting-approval', wait: w as ViewWait });
      expect(v.orders).toEqual([]);
      expect(v.todo).toBeNull();
      expect(v.band?.kind).toBe('pr-open');
      // Le verdict d'un run de diagnostic reste offert : il ne dépend pas du lanceur.
      expect(view({ phase: 'diagnostic', stage: 'pr-awaiting-approval', wait: w as ViewWait }).orders).toEqual(['verdict']);
    }
  });
  test('relecture et consorts seulement depuis une PR qui attend l’utilisateur : sinon l’étape du lanceur reste', () => {
    for (const stage of ['pr-review', 'dev-running', 'delivering', 'diagnosis-held']) {
      const w = { ...pr, stage };
      expect(one(w, 'review')).toBe(w);
    }
  });
  test('livraison : une étape déjà de la famille livraison reste telle quelle', () => {
    for (const stage of ['delivering', 'deploying', 'in-production']) {
      const w = { ...pr, stage };
      expect(one(w, 'merge')).toBe(w);
    }
  });
  test('deux ordres déposés pour une demande : la livraison l’emporte', () => {
    const out = withDroppedOrders([pr], [{ hd: '111111', action: 'review', at: NOW - 2 * MIN }, { hd: '111111', action: 'merge', at: NOW - MIN }]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ stage: 'delivering', dropped: 'merge' });
  });
  test('demande sans attente publiée : une livraison ajoute son attente, la liste retriée du plus récent au plus ancien', () => {
    const other = { ...pr, hd: '222222', since: NOW - 5 * MIN };
    const out = withDroppedOrders([other], [{ hd: '333333', action: 'merge', at: NOW - MIN }]);
    expect(out.map((w) => [w.hd, w.stage])).toEqual([['333333', 'delivering'], ['222222', 'pr-awaiting-approval']]);
  });
  test('aucun ordre déposé : la liste telle quelle ; l’ordre d’une autre demande ne touche pas celle-ci', () => {
    const list = [pr];
    expect(withDroppedOrders(list, [])).toBe(list);
    expect(withDroppedOrders(list, [{ hd: '999999', action: 'merge', at: NOW }]).find((w) => w.hd === '111111')).toBe(pr);
  });
});

describe('ordre repris par le lanceur, étape pas encore publiée (heldOrders)', () => {
  const file = { hd: '111111', action: 'merge' as const, at: NOW - MIN };
  const raws = (v: string) => (): string => v;
  test('fichier présent : l’ordre tel quel ; fichier repris, étape inchangée : gardé, marqué pris', () => {
    const held = new Map<string, HeldOrder>();
    expect(heldOrders(held, [file], raws('avant'), NOW)).toEqual([file]);
    expect(heldOrders(held, [], raws('avant'), NOW + 1000)).toEqual([{ ...file, taken: true }]);
    // La demande se lit toujours « livraison demandée », sans geste, et dit que l'ordre est pris.
    const w = withDroppedOrders([{ hd: '111111', stage: 'pr-awaiting-approval', waitingOn: 'actor', prNumber: 42, since: AT }], [{ ...file, taken: true }])[0]!;
    expect(w).toMatchObject({ stage: 'delivering', dropped: 'merge', taken: true });
    expect(String(w.detail)).toContain('ordre pris par le lanceur');
    expect(view({ phase: 'relecture', stage: 'pr-awaiting-approval', wait: w as ViewWait }).orders).toEqual([]);
  });
  test('l’étape publiée change : l’ordre est oublié, l’étape du lanceur refait foi', () => {
    const held = new Map<string, HeldOrder>();
    heldOrders(held, [file], raws('avant'), NOW);
    expect(heldOrders(held, [], raws('après'), NOW + 1000)).toEqual([]);
    expect(held.size).toBe(0);
    expect(heldOrders(held, [], raws('avant'), NOW + 2000)).toEqual([]);
  });
  test('étape qui ne bouge pas : gardé TAKEN_HOLD_MS après la reprise du fichier, pas au-delà', () => {
    const held = new Map<string, HeldOrder>();
    heldOrders(held, [file], raws('avant'), NOW);
    // Le fichier est resté une heure (lanceur arrêté) : le délai court de sa reprise, pas de l'ordre.
    const gone = NOW + 3600000;
    expect(heldOrders(held, [], raws('avant'), gone)).toHaveLength(1);
    expect(heldOrders(held, [], raws('avant'), gone + TAKEN_HOLD_MS - 1)).toHaveLength(1);
    expect(heldOrders(held, [], raws('avant'), gone + TAKEN_HOLD_MS)).toEqual([]);
  });
  test('l’étape lue tant que le fichier est là est la dernière ; un ordre par demande et par action', () => {
    const held = new Map<string, HeldOrder>();
    heldOrders(held, [file], raws('avant'), NOW);
    heldOrders(held, [file, { hd: '222222', action: 'review', at: NOW }], raws('entre-temps'), NOW + 1000);
    expect(heldOrders(held, [file], (hd) => (hd === '222222' ? 'autre' : 'entre-temps'), NOW + 2000)).toEqual([file]);
    expect(heldOrders(held, [], raws('entre-temps'), NOW + 3000)).toEqual([{ ...file, taken: true }]);
  });
});

