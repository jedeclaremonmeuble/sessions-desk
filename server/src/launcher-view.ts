// Ce qu'on montre et ce qu'on propose d'une DEMANDE du lanceur, à partir de son étape. Une seule source : le serveur
// calcule la vue, la page l'affiche. sessions-desk ne possède pas la machine à états —
// les étapes sont écrites par le lanceur (stages.json) ; ici on ne fait que les LIRE. Module pur, sans E/S.

/** Étapes d'une demande connues de la page. Une étape ajoutée ici sans sa ligne dans STAGE_SPEC ne compile pas. */
export const STAGES = ['diagnosing', 'diagnosis-held', 'diagnosis-skipped', 'diagnosis-failed', 'dev-queued', 'dev-running', 'dev-failed', 'dev-abandoned',
  'pr-review', 'pr-awaiting-approval', 'pr-closed', 'delivering', 'deploying', 'deploy-failed', 'deploy-unknown', 'in-production',
  'rollback-requested', 'reverting'] as const;
export type Stage = typeof STAGES[number];

/** Gestes proposés dans le bloc « Piloter » (la page ajoute « abandonner » et ses propres filtres sur le feu vert). */
export type Order = 'go' | 'merge' | 'review' | 'recette-skip' | 'rework' | 'session' | 'verdict' | 'adopt' | 'retry' | 'resolved';
/** Où en est le run affiché : process vivant ; noté `running` par le lanceur sans résultat publié ; soldé. */
export type RunState = 'running' | 'unsettled' | 'settled';
/** Ce que la demande attend de l'utilisateur (pastille « à toi »), hors cartes de questions (ajoutées par la page). */
export type Todo = { kind: 'pr' | 'refused' | 'go' | 'other'; stage: string };

/** Famille de gestes d'une étape :
 *  - `phase`    : pas de règle propre — la phase du run décide (run de PR ⇒ gestes de PR, sinon feu vert) ;
 *  - `pr`       : une PR attend la décision de l'utilisateur ;
 *  - `delivery` : livraison demandée, en cours ou faite — plus aucun geste de livraison ;
 *  - `dead`     : le dev est mort (échec, abandon, PR fermée) — seul un nouveau feu vert a un sens. */
type Family = 'phase' | 'pr' | 'delivery' | 'dead';
type Spec = { orders: Family; todo?: 'pr' | 'go'; session?: true };

const STAGE_SPEC = {
  'diagnosing': { orders: 'phase' },
  'diagnosis-held': { orders: 'phase', todo: 'go' },
  'diagnosis-skipped': { orders: 'phase' },
  'diagnosis-failed': { orders: 'phase' },
  'dev-queued': { orders: 'phase' },
  'dev-running': { orders: 'phase' },
  // Dev en échec : un nouveau go retombe souvent sur la même panne ⇒ « Reprendre en session » à côté.
  'dev-failed': { orders: 'dead', session: true },
  'dev-abandoned': { orders: 'dead' },
  'pr-review': { orders: 'phase' },
  'pr-awaiting-approval': { orders: 'pr', todo: 'pr' },
  'pr-closed': { orders: 'dead' },
  'delivering': { orders: 'delivery' },
  'deploying': { orders: 'delivery' },
  'deploy-failed': { orders: 'phase' },
  'deploy-unknown': { orders: 'phase' },
  'in-production': { orders: 'delivery' },
  'rollback-requested': { orders: 'phase' },
  'reverting': { orders: 'phase' },
} as const satisfies Record<Stage, Spec>;

const PR_ORDERS: Order[] = ['merge', 'review', 'recette-skip', 'rework'];
/** Runs qui travaillent sur une PR. */
const PR_PHASES = ['dev', 'relecture', 'recette', 'reprise', 'conflit'];
/** Runs de diagnostic : leur verdict (ok, partiel, faux) se donne depuis leur détail. */
const VERDICT_PHASES = ['diagnostic', 'suite', 'relance', 'reveil'];
/** Runs de livraison ou de mémoire : sans étape connue, la demande est livrée ou en train de l'être. */
const SHIPPING_PHASES = ['merge', 'production', 'doc'];
/** Un run noté `running` sans process ne retient les gestes qu'une heure : planté, il ne sera jamais soldé. */
export const UNSETTLED_HOLD_MS = 3600000;

export const isStage = (s: unknown): s is Stage => typeof s === 'string' && (STAGES as readonly string[]).includes(s);

/** Attente publiée pour la demande (une ligne de `waiting` de /api/launcher), si le lanceur en publie une. */
export type ViewWait = { stage?: unknown; waitingOn?: unknown; refusalKind?: unknown; prNumber?: unknown; since?: unknown };
export type ViewInput = {
  /** Étape de la demande (stages.json) ; null : demande inconnue du fichier d'étapes. */
  stage: string | null;
  wait: ViewWait | null;
  /** Le run affiché. */
  phase: string; running: boolean; outcome: unknown; at: number;
  now: number;
};
export type RequestView = {
  /** Étape qui fait foi, telle que le lanceur l'écrit ; null si la demande n'en a pas. */
  stage: string | null;
  /** false : étape que cette version ne connaît pas — affichée telle quelle, aucun geste proposé. */
  known: boolean;
  run: RunState;
  /** true : run en cours, ou pas encore soldé depuis moins d'une heure — rien à piloter depuis son détail. */
  held: boolean;
  orders: Order[];
  todo: Todo | null;
};

/** Run pas encore SOLDÉ : le lanceur le note `running`, et l'attente publiée (s'il y en a une) date d'avant son
 *  départ — c'est celle de l'étape précédente, pas la sienne. */
export function runState(running: boolean, outcome: unknown, at: number, wait: ViewWait | null): RunState {
  if (running) return 'running';
  const since = wait ? Number(wait.since) : NaN;
  return /^running$/i.test(typeof outcome === 'string' ? outcome : '') && !(since > at) ? 'unsettled' : 'settled';
}

/** Gestes selon l'étape et la phase du run, sans tenir compte de l'état du run. */
function stageOrders(stage: string | null, known: boolean, phase: string, pr: boolean): Order[] {
  // Étape inconnue : mieux vaut ne rien proposer qu'un geste faux.
  if (stage && !known) return [];
  const spec: Spec | null = stage ? STAGE_SPEC[stage as Stage] : null;
  const verdict: Order[] = VERDICT_PHASES.includes(phase) ? ['verdict'] : [];
  // Livraison demandée ou en cours : « Livrer la PR » est déjà pris — le reproposer faisait croire que le clic était perdu.
  if (spec?.orders === 'delivery') return verdict;
  const dead = spec?.orders === 'dead';
  // Run de livraison (merge, production, doc) hors PR en attente : la demande est livrée ou en train de l'être — un
  // « go » relancerait un dev sur un correctif déjà en production.
  if (spec?.orders !== 'pr' && !dead && SHIPPING_PHASES.includes(phase)) return [];
  // Run `go` : le feu vert est DÉJÀ donné, le correctif est en file jusqu'au run dev. Seul un dev mort rend un
  // nouveau go sensé ; une PR qui attend garde ses gestes, quel que soit le run affiché.
  if (phase === 'go' && !dead && spec?.orders !== 'pr') return [];
  const prSide = !dead && (spec?.orders === 'pr' || pr || PR_PHASES.includes(phase));
  const out: Order[] = prSide ? [...PR_ORDERS] : ['go'];
  if (spec?.session) out.push('session');
  return out.concat(verdict);
}

/** Livraison REFUSÉE par le lanceur : « Livrer la PR » serait refusé à l'identique ⇒ la suite qui a un sens.
 *  Commits ajoutés après les contrôles ⇒ les relire, puis livrer CE sha ; panne technique ⇒ relancer ; conflit ⇒
 *  reprendre en session, puis « conflit résolu » ; doublon, autre refus ⇒ reprendre en session. */
function refusedOrders(list: Order[], refusalKind: unknown): Order[] {
  if (!refusalKind || !list.includes('merge')) return list;
  const swap = (to: Order): Order[] => list.map((o) => (o === 'merge' ? to : o));
  if (refusalKind === 'head-changed') return [...swap('adopt'), 'session'];
  if (refusalKind === 'technical') return [...swap('retry'), 'session'];
  if (refusalKind === 'conflict') return [...swap('session'), 'resolved'];
  return swap('session');
}

/** La vue d'un run d'une demande : UNE étape et UN état de run, dont tout le reste découle. */
export function requestView(i: ViewInput): RequestView {
  const w = i.wait;
  const stage = (w && typeof w.stage === 'string' && w.stage ? w.stage : i.stage) || null;
  const known = !stage || isStage(stage);
  const run = runState(i.running, i.outcome, i.at, w);
  // Run en cours, ou pas encore soldé : l'étape publiée est celle d'AVANT lui — aucun geste, rien « à toi ».
  const held = run === 'running' || (run === 'unsettled' && i.now - i.at < UNSETTLED_HOLD_MS);
  const base = stageOrders(stage, known, i.phase, !!(w && w.prNumber));
  const orders = held ? [] : refusedOrders(base, w ? w.refusalKind : null);
  let todo: Todo | null = null;
  if (run === 'settled' && stage) {
    const spec: Spec | null = known ? STAGE_SPEC[stage as Stage] : null;
    if (spec?.todo === 'pr') todo = { kind: w && w.refusalKind ? 'refused' : 'pr', stage };
    // Feu vert : seulement si le détail PROPOSE l'ordre — une demande restée « diagnostic posé » après une étape
    // `doc`, ou dont le go est déjà pris (run `go`), n'offre pas le bouton : la pastille annonçait un geste impossible.
    else if (spec?.todo === 'go') todo = base.includes('go') ? { kind: 'go', stage } : null;
    else if (w && w.waitingOn === 'actor') todo = { kind: 'other', stage };
  }
  return { stage, known, run, held, orders, todo };
}
