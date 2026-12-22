// Ce qu'on montre et ce qu'on propose d'une DEMANDE du lanceur, à partir de son étape. Une seule source : le serveur
// calcule la vue, la page l'affiche. sessions-desk ne possède pas la machine à états —
// les étapes sont écrites par le lanceur (stages.json) ; ici on ne fait que les LIRE. Module pur, sans E/S.
import { T } from './i18n.ts';

/** Étapes d'une demande connues de la page. Une étape ajoutée ici sans sa ligne dans STAGE_SPEC ne compile pas. */
export const STAGES = ['diagnosing', 'diagnosis-held', 'diagnosis-skipped', 'diagnosis-failed', 'dev-queued', 'dev-running', 'dev-failed', 'dev-abandoned',
  'pr-review', 'pr-awaiting-approval', 'pr-closed', 'delivering', 'deploying', 'deploy-failed', 'deploy-unknown', 'in-production',
  'rollback-requested', 'reverting'] as const;
export type Stage = typeof STAGES[number];

/** Gestes proposés dans le bloc « Piloter » (la page y ajoute ses propres filtres sur le feu vert). */
export type Order = 'go' | 'merge' | 'review' | 'recette-skip' | 'rework' | 'session' | 'verdict' | 'adopt' | 'retry' | 'resolved' | 'resolve' | 'close';
/** Ce que le diagnostic posé CONCLUT, publié par le lanceur à côté de l'étape : un correctif de code est possible
 *  (`fix`), un geste est à faire à la main (`manual` : réglage, donnée…), ou il n'y a rien à corriger (`none`). */
export type Conclusion = 'fix' | 'manual' | 'none';
const CONCLUSIONS: readonly string[] = ['fix', 'manual', 'none'];
/** Où en est le run affiché : process vivant ; noté `running` par le lanceur sans résultat publié ; soldé. */
export type RunState = 'running' | 'unsettled' | 'settled';
/** Ce que la demande attend de l'utilisateur (pastille « à toi »), hors cartes de questions (ajoutées par la page). */
export type Todo = { kind: 'pr' | 'refused' | 'go' | 'close' | 'manual' | 'send' | 'scope' | 'answer' | 'other'; stage: string };
/** Question posée à un COLLÈGUE par le dernier diagnostic, publiée par le lanceur à côté de l'étape : à qui (`referent`),
 *  sur quel sujet, et par quel canal — `card` : la question est partie, sa réponse relance le lanceur ; `teams` : elle
 *  est rédigée, il reste à l'utilisateur à l'envoyer. */
export type Ask = { referent: string; subject: string; channel: 'card' | 'teams' };
/** L'attente publiée, réduite à ce qu'on affiche : texte borné, canal connu. null : rien, ou forme inattendue. */
export function askOf(v: unknown): Ask | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>, referent = str(o.referent).trim().slice(0, 80), subject = str(o.subject).trim().slice(0, 60);
  return referent && (o.channel === 'card' || o.channel === 'teams') ? { referent, subject, channel: o.channel } : null;
}
/** Questions que le dernier diagnostic pose à l'UTILISATEUR (`techAnswer: { questions: n }`, publié à côté de l'étape) :
 *  leur nombre, borné. 0 : aucune, lanceur plus ancien, ou forme inattendue. */
export function answersOf(v: unknown): number {
  const n = v && typeof v === 'object' ? Number((v as Record<string, unknown>).questions) : 0;
  return Number.isInteger(n) && n > 0 ? Math.min(n, 99) : 0;
}
/** Numéro d'une demande, sans préfixe. */
const SCOPING_RE = /^[1-9]\d{3,9}$/;
/** Demande de CADRAGE ouverte depuis la demande (carte « Ouvrir un cadrage » répondue oui) : le numéro de la demande
 *  créée, lu dans la liste `cadrages` que le lanceur tient pour la demande d'origine (state.json). La plus récente
 *  création réussie ; une création refusée ou sautée n'ouvre rien. null : aucun cadrage ouvert, ou forme inattendue. */
export function scopingOf(v: unknown): string | null {
  if (!Array.isArray(v)) return null;
  for (let i = v.length - 1; i >= 0; i--) {
    const o = v[i] as Record<string, unknown> | null;
    if (!o || typeof o !== 'object' || o.status !== 'created') continue;
    const n = typeof o.created === 'number' ? String(o.created) : str(o.created).trim().replace(/^\D+/, '');   // « ABC-123456 » ou « 123456 » : l'identifiant
    if (SCOPING_RE.test(n)) return n;
  }
  return null;
}
/** Couleur de la ligne d'un run : en cours · échec · attend l'utilisateur · réussi · neutre. */
export type Look = 'busy' | 'waiting' | 'ask' | 'done' | 'idle';
/** Bandeau « où en est la livraison » : sa couleur (propre au bandeau) et ce qu'il dit — la page a les libellés. */
export type BandKind = 'in-production' | 'merged-outside' | 'deploying' | 'delivering' | 'deploy-failed' | 'deploy-unknown' | 'rollback' | 'dev-abandoned' | 'pr-closed' | 'diagnosis-skipped' | 'pr-open' | 'no-fix' | 'nothing-to-fix' | 'manual-fix' | 'handled' | 'session-handled' | 'unknown';
/** `pr` : seulement pour `merged-outside`, la PR mergée hors du lanceur.
 *  `flagsOff` / `flagsOn` : seulement pour `in-production`, les flags de la livraison que le lanceur dit éteints ou
 *  allumés en production. Un flag éteint : le code est déployé mais la fonction n'est pas active — look `dark`, pas
 *  `prod`. Sans ces champs (livraison sans flag, lanceur qui ne les publie pas) : `prod`, comme avant. */
export type Band = { look: 'prod' | 'dark' | 'onway' | 'failed' | 'none'; kind: BandKind; pr?: number; flagsOff?: string[]; flagsOn?: string[] };

/** Famille de gestes d'une étape :
 *  - `phase`    : pas de règle propre — la phase du run décide (run de PR ⇒ gestes de PR, sinon feu vert) ;
 *  - `working`  : le lanceur a la main (dev en file, dev en cours — contrôles d'après-dev compris) : aucun geste tant
 *                 qu'il ne dit pas attendre l'utilisateur ;
 *  - `pr`       : une PR attend la décision de l'utilisateur ;
 *  - `delivery` : livraison demandée, en cours, faite ou défaite (PR mergée) — plus aucun geste de livraison ;
 *  - `dead`     : le dev est mort (échec, abandon, PR fermée) — seul un nouveau feu vert a un sens. */
type Family = 'phase' | 'working' | 'pr' | 'delivery' | 'dead';
type Spec = {
  orders: Family;
  /** Le lanceur publie-t-il une attente pour cette étape : toujours, jamais, ou seulement s'il dit QUI est attendu. */
  waits: 'always' | 'never' | 'named';
  /** « Abandonner le sujet » : proposé tant qu'aucun correctif n'est en route ni livré. */
  abandon: boolean;
  /** Bandeau de livraison ; `fix` : « PR ouverte » si l'attente en porte une, sinon « aucun correctif prêt ». */
  band: BandKind | 'fix';
  /** `other` : c'est à l'utilisateur de décider de la suite, sans geste unique à annoncer. */
  todo?: 'pr' | 'go' | 'other';
  /** Couleur que l'étape donne au DERNIER run de la demande, quand son résultat n'est pas un échec. */
  look?: 'waiting' | 'ask';
  session?: true;
  /** L'étape porte la conclusion d'un diagnostic : elle décide du « à toi », du bandeau et du geste de clôture. */
  concludes?: true;
};

const STAGE_SPEC = {
  'diagnosing': { orders: 'phase', waits: 'named', abandon: false, band: 'fix' },
  // Diagnostic posé : « feu vert attendu » ne vaut que si la note conclut à un correctif de code (ou ne conclut rien).
  // Rien à corriger ⇒ il reste à clore la demande ; geste à la main ⇒ un dev n'y ferait rien. Le go reste offert dans
  // les deux cas (le diagnostic peut se tromper), mais il n'est plus ce que la demande attend.
  'diagnosis-held': { orders: 'phase', waits: 'never', abandon: true, band: 'fix', todo: 'go', concludes: true },
  'diagnosis-skipped': { orders: 'phase', waits: 'never', abandon: true, band: 'diagnosis-skipped' },
  'diagnosis-failed': { orders: 'phase', waits: 'named', abandon: true, band: 'fix' },
  // Le process du dev fini, le lanceur contrôle encore son travail (build, tests) avant d'ouvrir la PR : le run `dev`
  // soldé offrait « Livrer la PR » sur une PR qui n'existait pas.
  'dev-queued': { orders: 'working', waits: 'named', abandon: false, band: 'fix' },
  'dev-running': { orders: 'working', waits: 'named', abandon: false, band: 'fix' },
  // Dev en échec : un nouveau go retombe souvent sur la même panne ⇒ « Reprendre en session » à côté.
  'dev-failed': { orders: 'dead', waits: 'always', abandon: true, band: 'fix', look: 'waiting', session: true },
  // Dev abandonné par le lanceur (contrôles en échec) : son run est noté « ready » — sans couleur ni « à toi »,
  // la ligne avait l'air d'un dev réussi. Pas d'attente publiée : la demande resterait dans la liste des attentes.
  // Ni relancer un dev ni abandonner le sujet ne couvre « c'est réglé autrement, voici la suite » ⇒ « Reprendre en
  // session », pour y donner sa consigne.
  'dev-abandoned': { orders: 'dead', waits: 'never', abandon: true, band: 'dev-abandoned', todo: 'other', look: 'waiting', session: true },
  'pr-review': { orders: 'phase', waits: 'named', abandon: false, band: 'pr-open' },
  'pr-awaiting-approval': { orders: 'pr', waits: 'always', abandon: false, band: 'pr-open', todo: 'pr', look: 'ask' },
  'pr-closed': { orders: 'dead', waits: 'never', abandon: true, band: 'pr-closed' },
  'delivering': { orders: 'delivery', waits: 'named', abandon: false, band: 'delivering' },
  'deploying': { orders: 'delivery', waits: 'always', abandon: false, band: 'deploying' },
  // PR mergée : la livrer, la relire ou la reprendre n'a plus de sens, un nouveau feu vert non plus.
  'deploy-failed': { orders: 'delivery', waits: 'named', abandon: false, band: 'deploy-failed' },
  'deploy-unknown': { orders: 'delivery', waits: 'named', abandon: false, band: 'deploy-unknown' },
  'in-production': { orders: 'delivery', waits: 'never', abandon: false, band: 'in-production' },
  'rollback-requested': { orders: 'delivery', waits: 'named', abandon: false, band: 'rollback' },
  'reverting': { orders: 'delivery', waits: 'named', abandon: false, band: 'rollback' },
} as const satisfies Record<Stage, Spec>;

/** Noms de flags publiés par le lanceur : chaînes plausibles, sans doublon, cinq au plus. */
const flagNames = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((k): k is string => typeof k === 'string' && /^[A-Za-z0-9][\w.-]{0,99}$/.test(k)))].slice(0, 5) : []);
const BAND_LOOK: Record<BandKind, Band['look']> = { 'in-production': 'prod', 'merged-outside': 'prod', 'deploying': 'onway', 'delivering': 'onway', 'pr-open': 'onway',
  'deploy-failed': 'failed', 'deploy-unknown': 'failed', 'rollback': 'failed', 'dev-abandoned': 'none', 'pr-closed': 'none', 'diagnosis-skipped': 'none', 'no-fix': 'none', 'nothing-to-fix': 'none', 'manual-fix': 'none', 'handled': 'none', 'session-handled': 'none', 'unknown': 'none' };

const PR_ORDERS: Order[] = ['merge', 'review', 'recette-skip', 'rework'];
/** Runs qui travaillent sur une PR. */
const PR_PHASES = ['dev', 'relecture', 'recette', 'reprise', 'conflit'];
/** Runs de diagnostic : leur verdict (ok, partiel, faux) se donne depuis leur détail. */
const VERDICT_PHASES = ['diagnostic', 'suite', 'relance', 'reveil'];
/** Runs de livraison ou de mémoire : sans étape connue, la demande est livrée ou en train de l'être. */
const SHIPPING_PHASES = ['merge', 'production', 'doc'];
/** Un run noté `running` sans process ne retient les gestes qu'une heure : planté, il ne sera jamais soldé. */
export const UNSETTLED_HOLD_MS = 3600000;
/** Résultat d'un run (code du lanceur, verdict de relecture) : échec, ou réussite. */
const KO = /fail|abandon|error|erreur|refus|denied|timeout|crash/i, OK = /^(posted|ready|pr-open|merged|ok|success|done|in-production)$/i;

export const isStage = (s: unknown): s is Stage => typeof s === 'string' && (STAGES as readonly string[]).includes(s);
const specOf = (stage: string | null): Spec | null => (stage && isStage(stage) ? STAGE_SPEC[stage] : null);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Le lanceur attend-il quelque chose pour cette demande (ligne de `waiting` de /api/launcher) ? Étape inconnue :
 *  seulement s'il dit qui est attendu. */
export function publishesWait(stage: string, waitingOn: unknown): boolean {
  const waits = specOf(stage)?.waits ?? 'named';
  return waits === 'always' || (waits === 'named' && !!waitingOn);
}

/** Attente publiée pour la demande (une ligne de `waiting` de /api/launcher), si le lanceur en publie une. */
export type ViewWait = { stage?: unknown; waitingOn?: unknown; refusalKind?: unknown; prNumber?: unknown; since?: unknown; dropped?: unknown };
export type ViewInput = {
  /** Étape de la demande (stages.json) ; null : demande inconnue du fichier d'étapes. */
  stage: string | null;
  wait: ViewWait | null;
  /** Le run affiché. `latest` : c'est le dernier run de la demande — « attend l'utilisateur » ne colore que lui. */
  phase: string; running: boolean; outcome: unknown; verdict?: unknown; at: number; latest?: boolean;
  /** Conclusion du diagnostic et ses types (`fixKinds`), tels que le lanceur les publie avec l'étape ; absents : inconnus. */
  conclusion?: unknown; fixKinds?: unknown;
  /** Flags que la conclusion nomme (`fixFlags`) ; absents : aucun, ou lanceur plus ancien. */
  fixFlags?: unknown;
  /** Flags de la livraison éteints (`flagsOff`) ou allumés (`flagsOn`) en production, publiés avec l'étape
   *  `in-production` ; absents : livraison sans flag, ou lanceur qui ne les publie pas. */
  flagsOff?: unknown; flagsOn?: unknown;
  /** Question posée à un collègue (`Ask`), telle que le lanceur la publie avec l'étape ; absente : personne n'est attendu. */
  ask?: unknown;
  /** Questions posées à l'utilisateur par la dernière note (`answersOf`) ; absent : aucune, ou lanceur plus ancien. */
  techAnswer?: unknown;
  /** Numéro de la demande de cadrage ouverte depuis celle-ci (`scopingOf`) ; absent : aucune. */
  scoping?: unknown;
  /** PR liée à la demande dans l'outil de tickets et MERGÉE (outside-prs.ts) ; absente : aucune, ou pas encore lue.
   *  `mergedAt` : la date de son merge, quand elle est connue. */
  outside?: { pr: number; mergedAt?: string | null } | null;
  /** Depuis quand la demande est à son étape (ms, `since` du fichier d'étapes) ; absent ou 0 : inconnu. */
  since?: unknown;
  /** Qui l'étape attend d'après le lanceur (stages.json), même là où aucune attente n'est publiée. `recap` : plus
   *  personne — sujet abandonné, ou demande traitée dans l'outil de tickets hors du lanceur : rien n'est « à toi ». */
  waitingOn?: unknown;
  /** `true` : la demande porte la marque « portée par une session » (le lanceur la publie avec l'étape, et met alors
   *  `waitingOn` à `recap`) — une session interactive mène le travail, le lanceur n'attend rien. */
  sessionHandled?: unknown;
  /** Le sujet a été abandonné ou clos sans correctif par l'utilisateur (state.json), que l'étape le dise déjà ou non. */
  abandoned?: boolean;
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
  /** « Abandonner le sujet » est proposé. */
  abandon: boolean;
  /** « Nouveau diagnostic » est proposé : rien n'est en route et la demande n'est pas close. */
  rediag: boolean;
  todo: Todo | null;
  look: Look;
  /** null : demande sans étape — pas de bandeau. */
  band: Band | null;
  /** Conclusion du diagnostic, seulement à une étape qui en porte une ; null : inconnue (lanceur plus ancien, note sans conclusion). */
  conclusion: Conclusion | null;
  /** Les types annoncés par la note (`none`, `external`, `config`…), pour les mots du bandeau. */
  fixKinds: string[];
  /** Les flags que la note nomme (le geste à faire porte sur eux). */
  fixFlags: string[];
  /** La demande attend la réponse d'un collègue, seulement à une étape qui porte une conclusion ; null : personne. */
  ask: Ask | null;
  /** Le diagnostic a posé ses questions au DEMANDEUR, et le lanceur attend sa réponse (`waitingOn: requester` sur une
   *  étape qui conclut) : le feu vert reste offert, il n'est plus ce que la demande attend. */
  asked: boolean;
  /** Nombre de questions que le diagnostic pose à l'utilisateur, encore sans réponse : c'est elle qui est attendue, pas
   *  un feu vert. Connu même quand le poste ne peut pas lire les cartes de la demande. 0 : aucune. */
  answers: number;
  /** Un cadrage a été ouvert depuis la demande (numéro de la demande de cadrage), seulement à une étape qui porte une
   *  conclusion : c'est lui qui est attendu, pas un feu vert. null : aucun. */
  scoping: string | null;
  /** Qui a la main : l'utilisateur (`user` : la vue porte un « à toi ») ; le lanceur (`launcher` : run en cours ou pas
   *  soldé, ordre déposé, ou étape où il se dit lui-même attendu) ; quelqu'un d'autre (`other`) ; plus personne (`done` :
   *  en production, ou demande close) ; `none` : rien n'est attendu de personne. La page y ajoute ce qu'elle seule
   *  sait (cartes de questions, sujet repris dans une session). */
  ball: Ball;
  /** La consigne « livrer seule dès que relue ✅ » peut être posée sur cette demande (standingOffered). */
  standing: boolean;
  /** La demande est CLOSE : `dropped`, sujet abandonné ou clos sans correctif par l'utilisateur — plus aucun geste ;
   *  `handled`, traitée hors du lanceur (plus personne n'est attendu, rien de livré par lui ; ou une PR liée à la
   *  demande est mergée, `merged-outside`) — ni feu vert ni abandon ; `session`, portée par une session interactive
   *  (même portée que `handled`),
   *  seuls restent la reprise en session et le verdict du diagnostic. null : demande ouverte, ou livrée. Tout ce que
   *  la vue porte par ailleurs (gestes, abandon, « à toi », consigne, main) en tient déjà compte. */
  closed: Closed | null;
};
export type Closed = 'dropped' | 'handled' | 'session';
export type Ball = 'user' | 'launcher' | 'other' | 'done' | 'none';

/** Run pas encore SOLDÉ : le lanceur le note `running`, et l'attente publiée (s'il y en a une) date d'avant son
 *  départ — c'est celle de l'étape précédente, pas la sienne. */
export function runState(running: boolean, outcome: unknown, at: number, wait: ViewWait | null): RunState {
  if (running) return 'running';
  const since = wait ? Number(wait.since) : NaN;
  return /^running$/i.test(str(outcome)) && !(since > at) ? 'unsettled' : 'settled';
}

/** Gestes selon l'étape et la phase du run, sans tenir compte de l'état du run. */
function stageOrders(stage: string | null, known: boolean, phase: string, pr: boolean, actor: boolean): Order[] {
  // Étape inconnue : mieux vaut ne rien proposer qu'un geste faux.
  if (stage && !known) return [];
  const spec = specOf(stage);
  const verdict: Order[] = VERDICT_PHASES.includes(phase) ? ['verdict'] : [];
  // Livraison demandée ou en cours : « Livrer la PR » est déjà pris — le reproposer faisait croire que le clic était perdu.
  if (spec?.orders === 'delivery') return verdict;
  // Le lanceur a la main : ni feu vert, ni geste de PR — sauf s'il dit attendre l'utilisateur (la phase décide alors).
  if (spec?.orders === 'working' && !actor) return verdict;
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
 *  reprendre en session, ou relancer la résolution automatique du lanceur (`resolve` : quand ce refus est visible, la
 *  sienne s'est arrêtée — session qui renonce, contrôle rouge, PR modifiée entre-temps), puis « conflit résolu » ; doublon ⇒ reprendre en session (aucun commit ne le lève). Autre
 *  refus, ou d'une nature que cette version ne connaît pas (un contrôle a dit non, ou a planté) ⇒ reprendre en
 *  session d'abord, puis « PR corrigée : relire, puis livrer » ; rien ne dit pour autant que la PR est en cause,
 *  donc relancer reste offert. La nature publiée reste celle du DERNIER refus tant qu'aucune livraison n'est
 *  redemandée : sans ces gestes, plus rien dans la page ne redemandait la livraison. */
function refusedOrders(list: Order[], refusalKind: unknown): Order[] {
  if (!refusalKind || !list.includes('merge')) return list;
  const swap = (to: Order): Order[] => list.map((o) => (o === 'merge' ? to : o));
  if (refusalKind === 'head-changed') return [...swap('adopt'), 'session'];
  if (refusalKind === 'technical') return [...swap('retry'), 'session'];
  if (refusalKind === 'conflict') return [...list.flatMap((o): Order[] => (o === 'merge' ? ['session', 'resolve'] : [o])), 'resolved'];
  if (refusalKind === 'duplicate') return swap('session');
  return [...swap('session'), 'resolved', 'retry'];
}

/** Couleur de la ligne : le run lui-même d'abord (en cours, pas soldé, en échec), puis ce que l'étape attend de
 *  l'utilisateur — sur le DERNIER run seulement, les plus anciens ont fini leur part —, puis sa réussite. */
function runLook(i: ViewInput, run: RunState, spec: Spec | null): Look {
  if (run === 'running') return 'busy';
  // Ni le code brut « running », ni la couleur de l'attente de l'étape d'AVANT.
  if (run === 'unsettled') return 'idle';
  const outcome = str(i.outcome), verdict = str(i.verdict);
  // Plus personne n'est attendu sur un dev mort (demande traitée hors du lanceur) : son dernier run porte l'échec ou
  // l'abandon qui a FAIT l'étape — la demande, qui prend la couleur de ce run, restait en rouge une fois corrigée par
  // une autre voie. Les runs plus anciens gardent leur couleur dans la chronologie.
  if (i.latest && spec?.orders === 'dead' && (str(i.waitingOn) === 'recap' || i.abandoned || outsidePr(i))) return 'idle';
  if (KO.test([outcome, verdict].filter(Boolean).join(' · '))) return 'waiting';
  if (i.latest && spec?.look) return spec.look;
  return OK.test(outcome) && verdict !== 'a-reprendre' ? 'done' : 'idle';
}

/** La PR mergée hors du lanceur, si la demande en a une. */
const outsidePr = (i: ViewInput): number | null => { const n = Number(i.outside?.pr); return Number.isInteger(n) && n > 0 ? n : null; };
/** Le diagnostic de l'étape a-t-il été posé APRÈS le merge de la PR liée ? Demande rouverte par le demandeur une fois
 *  livrée : le lanceur la remet à « diagnostic posé », avec sa conclusion et qui il attend. La PR, toujours liée et
 *  toujours mergée, la disait encore « livrée hors du lanceur » : close, sans « à toi », repliée avec les demandes
 *  finies alors qu'un geste y était attendu. Une date inconnue (étape ou merge) ne rouvre rien. */
const diagnosedAfterMerge = (i: ViewInput, spec: Spec | null): boolean => {
  const since = Number(i.since), merged = Date.parse(str(i.outside?.mergedAt));
  return !!spec?.concludes && since > 0 && Number.isFinite(merged) && since > merged;
};

/** La vue d'un run d'une demande : UNE étape et UN état de run, dont tout le reste découle. */
export function requestView(i: ViewInput): RequestView {
  const w = i.wait;
  const stage = (w && typeof w.stage === 'string' && w.stage ? w.stage : i.stage) || null;
  const known = !stage || isStage(stage);
  const spec = specOf(stage);
  const pr = !!(w && w.prNumber);
  const run = runState(i.running, i.outcome, i.at, w);
  // Run en cours, ou pas encore soldé : l'étape publiée est celle d'AVANT lui — aucun geste, rien « à toi ».
  const held = run === 'running' || (run === 'unsettled' && i.now - i.at < UNSETTLED_HOLD_MS);
  const base = stageOrders(stage, known, i.phase, pr, !!w && w.waitingOn === 'actor');
  // Ordre déposé, pas encore pris : le lanceur a la main — le reproposer faisait croire que le clic était perdu.
  let orders = held ? [] : w && w.dropped ? base.filter((o) => o === 'verdict') : refusedOrders(base, w ? w.refusalKind : null);
  // Demande CLOSE — décidée ici, une fois, avant tout ce qui en dépend. Le bandeau, le « à toi » et la consigne le
  // savaient déjà (`recap`) ; les gestes et l'abandon non : « Feu vert » et « Abandonner le sujet » restaient offerts
  // sur une demande abandonnée. L'abandon est lu à part (state.json) : il est connu avant que l'étape ne le dise.
  const noFix: BandKind = spec?.concludes && i.conclusion === 'none' ? 'nothing-to-fix' : spec?.concludes && i.conclusion === 'manual' ? 'manual-fix' : 'no-fix';
  const staged: BandKind | null = !stage ? null : !spec ? 'unknown' : spec.band === 'fix' ? (pr ? 'pr-open' : noFix) : spec.band;
  // Plus personne n'est attendu alors que le lanceur n'a rien livré lui-même : la demande est traitée hors de lui (le
  // correctif est parti par une autre voie, ou il n'y en avait pas besoin). « Rien en production — dev abandonné » ou
  // « pas encore en production » y affirmaient le contraire.
  // Une PR liée à la demande est MERGÉE alors que le lanceur n'a rien livré : livrée par une autre voie. Le dire, plutôt
  // que « traitée hors du lanceur » (qui ne dit pas qu'elle est livrée) ou « feu vert attendu ».
  const shipped = diagnosedAfterMerge(i, spec) ? null : outsidePr(i);
  const dull = !!staged && staged !== 'unknown' && BAND_LOOK[staged] === 'none';
  // Plus personne n'est attendu parce qu'une session interactive porte la demande : le dire, plutôt que « traitée hors
  // du lanceur », qui laisse croire que le travail est fini.
  const recap = dull && str(i.waitingOn) === 'recap';
  const kind: BandKind | null = dull && shipped ? 'merged-outside' : recap && i.sessionHandled === true ? 'session-handled' : recap ? 'handled' : staged;
  const closed: Closed | null = i.abandoned ? 'dropped' : kind === 'session-handled' ? 'session' : kind === 'handled' || kind === 'merged-outside' ? 'handled' : null;
  if (closed) orders = closed === 'dropped' ? [] : orders.filter((o) => o === 'session' || o === 'verdict');
  const conclusion = spec?.concludes && CONCLUSIONS.includes(str(i.conclusion)) ? (i.conclusion as Conclusion) : null;
  const fixKinds = conclusion && Array.isArray(i.fixKinds) ? i.fixKinds.filter((k): k is string => typeof k === 'string' && /^[a-z]{1,20}$/.test(k)).slice(0, 9) : [];
  const fixFlags = conclusion ? flagNames(i.fixFlags) : [];
  // En production, mais un flag de la livraison y est éteint : le code est déployé, la fonction non. Le bandeau ne dit
  // plus « livrée et déployée » et la demande n'est pas « terminée » : il reste un flag à allumer.
  const flagsOff = kind === 'in-production' ? flagNames(i.flagsOff) : [];
  const flagsOn = kind === 'in-production' ? flagNames(i.flagsOn).filter((n) => !flagsOff.includes(n)) : [];
  const bandLook: Band['look'] | null = !kind ? null : flagsOff.length ? 'dark' : BAND_LOOK[kind];
  // Rien à corriger : « Clore la demande » passe devant le feu vert, et seulement là où le feu vert est offert — une
  // demande dont le go est déjà pris ou le correctif en route ne se clôt pas d'ici.
  const closable = !closed && conclusion === 'none' && orders.includes('go');
  if (closable) orders = ['close', ...orders];
  // Une question attend un collègue : « feu vert attendu » dirait le contraire de ce qui a été décidé. Le feu vert
  // reste OFFERT (la décision peut être revue), il n'est plus ce que la demande attend. Question partie par carte :
  // rien n'est « à toi ». Question à envoyer : c'est le geste qui reste.
  const ask = spec?.concludes ? askOf(i.ask) : null;
  // Un cadrage a été ouvert depuis la demande : rien ne sera développé avant lui. Le lanceur laisse la demande à
  // « diagnostic posé » ; « feu vert attendu » dirait le contraire de ce qui vient d'être décidé. Le feu vert reste
  // OFFERT (la décision peut être revue), ce qui est attendu est le cadrage — que personne ne mène à la place de
  // l'utilisateur. La page dit s'il est déjà en cours dans une session.
  const scoping = spec?.concludes && SCOPING_RE.test(str(i.scoping)) ? str(i.scoping) : null;
  // Le lanceur dit attendre le DEMANDEUR (questions posées dans sa note) : annoncer « feu vert attendu » invitait à
  // lancer un correctif sans ses réponses. Rien n'est « à toi » ; le feu vert reste offert, et la page dit ce qui attend.
  const asked = !!spec?.concludes && !closed && str(i.waitingOn) === 'requester';
  // Le diagnostic demande à l'utilisateur de TRANCHER : « feu vert attendu » (ou « à clore », « geste manuel ») sautait
  // sa question. Le feu vert reste offert. La page le savait par la carte, mais seulement si le poste peut la lire.
  const answers = spec?.concludes && !closed ? answersOf(i.techAnswer) : 0;
  let todo: Todo | null = null;
  if (run === 'settled' && stage && !closed && str(i.waitingOn) !== 'recap') {
    if (spec?.todo === 'pr') todo = { kind: w && w.refusalKind ? 'refused' : 'pr', stage };
    else if (spec?.todo === 'go' && asked && !ask && !scoping && base.includes('go')) todo = null;
    else if (spec?.todo === 'go' && answers && !scoping && base.includes('go')) todo = { kind: 'answer', stage };
    else if (spec?.todo === 'go' && ask && base.includes('go')) todo = ask.channel === 'teams' ? { kind: 'send', stage } : null;
    else if (spec?.todo === 'go' && scoping && base.includes('go')) todo = { kind: 'scope', stage };
    // Feu vert : seulement si le détail PROPOSE l'ordre — une demande restée « diagnostic posé » après une étape
    // `doc`, ou dont le go est déjà pris (run `go`), n'offre pas le bouton : la pastille annonçait un geste impossible.
    else if (spec?.todo === 'go') todo = base.includes('go') ? { kind: conclusion === 'none' ? 'close' : conclusion === 'manual' ? 'manual' : 'go', stage } : null;
    else if (spec?.todo === 'other' || (w && w.waitingOn === 'actor')) todo = { kind: 'other', stage };
  }
  // Demande sans étape : rien n'est en route, l'abandon reste offert ; étape inconnue : aucun geste.
  // « Clore la demande » est la clôture qui convient : « abandonner le sujet » à côté dirait deux fois la même chose.
  const abandon = !held && !closable && !closed && (stage ? !!spec?.abandon : true);
  // Nouveau diagnostic : là où rien n'est en route, comme l'abandon — y compris quand le diagnostic conclut « rien à
  // corriger » (une consigne peut lui faire regarder autre chose) et sur une demande sans étape (aucun n'a abouti).
  const rediag = !held && !closed && (stage ? !!spec?.abandon : true);
  // Qui est attendu d'après le lanceur : sur l'attente publiée d'abord (un ordre déposé y met le lanceur), sinon sur l'étape.
  const on = str(w?.waitingOn) || str(i.waitingOn);
  const ball: Ball = held || (w && w.dropped) ? 'launcher' : todo ? 'user' : closed || bandLook === 'prod' ? 'done'
    : bandLook === 'dark' ? 'other' : on === 'runner' ? 'launcher' : on === 'recap' ? 'done' : ask || (on && on !== 'actor') ? 'other' : 'none';
  return { stage, known, run, held, orders, abandon, rediag, todo, look: runLook(i, run, spec), band: kind ? { look: bandLook!, kind, ...(kind === 'merged-outside' ? { pr: shipped! } : {}), ...(flagsOff.length ? { flagsOff } : {}), ...(flagsOn.length ? { flagsOn } : {}) } : null, conclusion, fixKinds, fixFlags, ask, asked, answers, scoping, ball,
    standing: standingOffered(i.stage, w) && !closed && str(i.waitingOn) !== 'recap', closed };
}

// ── CONSIGNE DE LIVRAISON d'une demande : « livre-la seule dès que sa PR est relue ✅ ». Posée par l'utilisateur sur UNE
// demande (jamais un réglage global), elle fait de sessions-desk celui qui tape l'ordre de livraison à sa place. La
// décision est ici, pure : elle ne lit que ce que le lanceur publie (étape, attente, verdicts de ses runs) et ne tire
// qu'une fois. Tout ce qui n'est pas « prête, relue ✅, jamais refusée » attend ou retire la consigne.
/** Consigne posée : quand, et sur quelle PR (null : pas encore de PR — elle se lie à la première vue). */
export type Standing = { hd: string; at: number; pr: number | null };
/** Ce qu'il faut faire d'une consigne : livrer maintenant, attendre (et pourquoi), ou la retirer (et pourquoi). */
export type StandingStep = { act: 'fire' } | { act: 'wait'; why: 'no-pr' | 'working' | 'review' | 'testing' } | { act: 'drop'; why: 'expired' | 'closed' | 'delivered' | 'dead' | 'refused' | 'pr-changed' };
/** Un run de la demande, tel que la vue le porte. */
export type StandingRun = { phase: string; at: number; running?: unknown; outcome?: unknown; verdict?: unknown };
/** Une consigne sans suite s'éteint au bout de ce temps : on ne livre pas sur un oui vieux de deux semaines. */
export const STANDING_KEEP_MS = 14 * 86400000;
/** Runs qui changent le code de la PR : une relecture ou une recette antérieure ne vaut plus pour ce qui a suivi. */
const CODE_PHASES = ['dev', 'reprise', 'conflit'];
const okVerdict = (r: StandingRun | undefined): boolean => !!r && !r.running && str(r.verdict).toLowerCase() === 'ok' && !KO.test(str(r.outcome));
/** `runs` : tous les runs de la demande ; `stage`, `wait` : comme pour requestView ; `closed` : sujet abandonné ou clos. */
export function standingStep(o: Standing, i: { stage: string | null; wait: ViewWait | null; runs: StandingRun[]; closed: boolean; now: number }): StandingStep {
  if (i.closed) return { act: 'drop', why: 'closed' };
  if (i.now - o.at > STANDING_KEEP_MS) return { act: 'drop', why: 'expired' };
  const w = i.wait, stage = (w && typeof w.stage === 'string' && w.stage ? w.stage : i.stage) || null, family = specOf(stage)?.orders ?? null;
  if (family === 'delivery') return { act: 'drop', why: 'delivered' };     // livrée ou en livraison par une autre voie
  if (family === 'dead') return { act: 'drop', why: 'dead' };              // dev mort, PR fermée : plus rien à livrer
  if (family !== 'pr' || !w) return { act: 'wait', why: 'no-pr' };
  // Une livraison déjà refusée ne se retente jamais seule : la suite demande un humain.
  if (w.refusalKind) return { act: 'drop', why: 'refused' };
  const pr = Number(w.prNumber) || null;
  if (!pr) return { act: 'wait', why: 'no-pr' };
  if (o.pr && o.pr !== pr) return { act: 'drop', why: 'pr-changed' };
  if (w.dropped || w.waitingOn !== 'actor') return { act: 'wait', why: 'working' };
  const runs = i.runs.slice().sort((a, b) => b.at - a.at);
  if (runs.some((r) => r.running || /^running$/i.test(str(r.outcome)))) return { act: 'wait', why: 'working' };
  // Depuis le dernier run qui a changé le code : la dernière relecture doit conclure ✅, et la dernière recette aussi
  // s'il y en a eu une. Sans run de code connu, rien ne prouve ce qui a été relu : on attend.
  const code = runs.findIndex((r) => CODE_PHASES.includes(r.phase));
  if (code < 0) return { act: 'wait', why: 'review' };
  const since = runs.slice(0, code);
  if (!okVerdict(since.find((r) => r.phase === 'relecture'))) return { act: 'wait', why: 'review' };
  const tested = since.find((r) => r.phase === 'recette');
  if (tested && !okVerdict(tested)) return { act: 'wait', why: 'testing' };
  return { act: 'fire' };
}
/** La consigne peut-elle être POSÉE sur cette demande ? Tant qu'un correctif peut encore arriver à une PR à valider :
 *  pas une fois livrée ou en livraison, ni dev mort, ni livraison refusée, ni étape inconnue. */
export function standingOffered(stage: string | null, wait: ViewWait | null): boolean {
  const s = (wait && typeof wait.stage === 'string' && wait.stage ? wait.stage : stage) || null, family = specOf(s)?.orders ?? null;
  if (s && !isStage(s)) return false;
  return family !== 'delivery' && family !== 'dead' && !(wait && wait.refusalKind);
}

/** Ordre DÉPOSÉ auprès du lanceur et pas encore pris. Ses commandes `merge`, `review`, `recette skip`, `recette`,
 *  `rework` et `resolve` écrivent un fichier (`go/<action>-<demande>.json`) que la passe suivante reprend puis efface, accepté ou
 *  refusé ; la nouvelle étape n'est écrite qu'à ce moment, une à deux minutes après le clic. `at` : moment de l'ordre (ms). */
export type DroppedOrder = { hd: string; action: DroppedAction; at: number; taken?: boolean };
/** Actions dont le fichier d'ordre est lu, et ce que la demande devient en l'attendant : la livraison part en
 *  `delivering` ; relecture, recette (faite ou sautée), reprise et résolution de conflit rendent la main au lanceur sur la PR (`pr-review`,
 *  ce qu'il écrira lui-même en les prenant). Dans l'ordre où l'on retient l'une plutôt que l'autre. */
export const DROPPED_ACTIONS = ['merge', 'review', 'recette-skip', 'recette', 'rework', 'resolve'] as const;
export type DroppedAction = typeof DROPPED_ACTIONS[number];
const DROPPED: Record<DroppedAction, { stage: Stage; from: Family[]; fr: string; en: string }> = {
  'merge': { stage: 'delivering', from: ['phase', 'working', 'pr', 'dead'], fr: 'livraison demandée', en: 'delivery requested' },
  'review': { stage: 'pr-review', from: ['pr'], fr: 'relecture demandée', en: 'review requested' },
  'recette-skip': { stage: 'pr-review', from: ['pr'], fr: 'recette sautée, relecture libérée', en: 'testing skipped, review released' },
  'recette': { stage: 'pr-review', from: ['pr'], fr: 'recette demandée', en: 'testing requested' },
  'rework': { stage: 'pr-review', from: ['pr'], fr: 'reprise demandée', en: 'rework requested' },
  'resolve': { stage: 'pr-review', from: ['pr'], fr: 'résolution du conflit demandée', en: 'conflict resolution requested' },
};
/** Ordre retenu d'une vue à l'autre : `raw`, l'étape de la demande telle que le lanceur la publiait quand l'ordre a
 *  été vu ; `goneAt`, la première vue où son fichier n'y était plus (0 : il y est encore). */
export type HeldOrder = { order: DroppedOrder; raw: string; goneAt: number };
/** Un ordre repris dont l'étape ne bouge pas (refusé sans que rien ne soit publié, publication en panne) ne retient
 *  la demande que ce temps-là : au-delà, l'étape du lanceur refait foi et ses gestes reviennent. */
export const TAKEN_HOLD_MS = 5 * 60000;
/** Les ordres à lire : ceux dont le fichier est là, plus ceux que le lanceur vient de REPRENDRE sans avoir encore publié
 *  l'étape qui en découle. Il efface le fichier en prenant l'ordre, mais ne publie ses étapes que plus loin dans sa
 *  passe (parfois des minutes après) : entre les deux, la demande retombait sur « PR à valider » avec ses gestes.
 *  Un ordre repris (`taken`) est gardé tant que l'étape publiée est EXACTEMENT celle d'avant, TAKEN_HOLD_MS au plus.
 *  `held` est la mémoire du serveur, mise à jour ici ; `rawOf` : l'étape publiée d'une demande, telle qu'écrite. */
export function heldOrders(held: Map<string, HeldOrder>, files: DroppedOrder[], rawOf: (hd: string) => string, now: number): DroppedOrder[] {
  const out = files.slice(), here = new Set<string>();
  for (const o of files) { const k = `${o.hd}|${o.action}`; here.add(k); held.set(k, { order: o, raw: rawOf(o.hd), goneAt: 0 }); }
  for (const [k, h] of held) {
    if (here.has(k)) continue;
    if (!h.goneAt) h.goneAt = now;
    if (rawOf(h.order.hd) !== h.raw || now - h.goneAt >= TAKEN_HOLD_MS) { held.delete(k); continue; }
    out.push({ ...h.order, taken: true });
  }
  return out;
}

type Wait = Record<string, unknown>;
/** Les attentes publiées, plus les ordres déposés que le lanceur n'a pas encore pris : la demande se lit depuis l'ordre
 *  dans l'étape qu'il lui donnera (bandeau, pastille, plus les gestes déjà donnés) au lieu de garder « PR à valider »
 *  jusqu'à la passe suivante. Seulement depuis une étape qui ATTEND cet ordre : une livraison depuis tout ce qui n'est
 *  pas déjà une livraison, les autres depuis une PR qui attend l'utilisateur ; sinon l'étape du lanceur reste. Deux
 *  ordres pour une demande : le premier de DROPPED_ACTIONS. Le fichier repris, l'étape du lanceur refait seule foi.
 *  `dropped` : l'action de l'attente ainsi déduite (requestView n'y propose aucun geste). PURE. */
export function withDroppedOrders(waiting: Wait[], dropped: DroppedOrder[]): Wait[] {
  if (!dropped.length) return waiting;
  const out = waiting.slice();
  const rank = (o: DroppedOrder): number => DROPPED_ACTIONS.indexOf(o.action);
  const done = new Set<string>();
  for (const o of dropped.slice().sort((a, b) => rank(a) - rank(b))) {
    if (done.has(o.hd)) continue;
    const i = out.findIndex((w) => str(w.hd) === o.hd);
    const w = i >= 0 ? out[i]! : null;
    const d = DROPPED[o.action], from = specOf(str(w?.stage))?.orders ?? 'phase';
    if (!d.from.includes(from)) continue;
    done.add(o.hd);
    const asked: Wait = { ...(w ?? { hd: o.hd, title: null, prNumber: null, prUrl: null, prHead: null }),
      stage: d.stage, waitingOn: 'runner', detail: o.taken
        ? T(`${d.fr} — ordre pris par le lanceur, étape pas encore publiée`, `${d.en} — order taken by the launcher, stage not published yet`)
        : T(`${d.fr} — ordre déposé, pas encore pris par le lanceur`, `${d.en} — order filed, not yet taken by the launcher`),
      since: o.at, refusalKind: null, dropped: o.action, ...(o.taken ? { taken: true } : {}) };
    if (i >= 0) out[i] = asked; else out.push(asked);
  }
  return out.sort((a, b) => (Number(b.since) || 0) - (Number(a.since) || 0));
}

// ── DEMANDES LIÉES : le diagnostic d'une demande a reconnu la panne d'une autre. Le lanceur le publie avec l'étape
// (`sameAs`) ; ici on en fait des GROUPES, que la page affiche. C'est le lanceur qui clôt les autres demandes du groupe
// quand l'une reçoit le feu vert : la page annonce ce que ce feu vert emporte, elle ne clôt rien elle-même.
/** Nature du lien : `same`, la même panne (le feu vert sur l'une clôt l'autre) ; `related`, un lien seulement (une
 *  demande que la panne ne couvre qu'en partie) : affiché, jamais clos par cascade. */
export type SameKind = 'same' | 'related';
export type SameLink = { hd: string; kind: SameKind };
/** Demandes d'un groupe, au plus : au-delà, ce n'est plus un doublon mais un incident, qui se pilote ailleurs. */
export const SAME_MAX = 12;
/** `sameAs` d'une étape, nettoyé : chaque entrée est un numéro de demande (même panne) ou `{ hd, kind }` ; sans la
 *  demande elle-même, sans doublon (le premier lien d'une demande gagne), SAME_MAX au plus. PURE. */
export function sameAsOf(v: unknown, self: string): SameLink[] {
  const out: SameLink[] = [];
  for (const e of Array.isArray(v) ? v : []) {
    const o = e && typeof e === 'object' && !Array.isArray(e) ? (e as Record<string, unknown>) : null;
    const raw = o ? o.hd : e, hd = typeof raw === 'number' ? String(raw) : str(raw).trim();
    if (!/^[1-9]\d{0,8}$/.test(hd) || hd === self || out.some((l) => l.hd === hd)) continue;
    if (o && o.kind !== undefined && o.kind !== 'same' && o.kind !== 'related') continue;
    out.push({ hd, kind: o && o.kind === 'related' ? 'related' : 'same' });
    if (out.length >= SAME_MAX) break;
  }
  return out;
}
/** Où en est une demande du groupe, pour dire ce qu'un feu vert donné ailleurs en fait : `open`, il la clôt ;
 *  `engaged`, un travail y est engagé (run en cours, dev en file ou en cours, PR ouverte) — jamais close seule ;
 *  `shipped`, livrée ou en livraison ; `closed`, déjà close ; `unknown`, le lanceur n'en publie pas d'étape connue. */
export type SameState = 'open' | 'engaged' | 'shipped' | 'closed' | 'unknown';
export type SameInfo = { stage: string | null; waitingOn?: unknown; pr?: boolean; abandoned?: boolean; running?: boolean; outside?: boolean };
export function sameState(i: SameInfo | null): SameState {
  if (!i) return 'unknown';
  if (i.abandoned || i.outside || str(i.waitingOn) === 'recap') return 'closed';
  if (i.running) return 'engaged';
  const spec = specOf(i.stage);
  if (!spec) return 'unknown';
  if (spec.orders === 'delivery') return 'shipped';
  return i.pr || spec.orders === 'working' || spec.orders === 'pr' || spec.band === 'pr-open' ? 'engaged' : 'open';
}
/** Le groupe d'une demande : les AUTRES demandes de la même panne, et celles qui lui sont seulement liées. */
export type SameGroup = { same: string[]; related: string[] };
/** Les groupes, par demande, à partir des liens publiés (`links` : demande → ses liens). « Même panne » est symétrique
 *  et transitif : A cite B et C cite B font un seul groupe de trois, que B ait publié un lien ou non. « Lié » se lit
 *  dans les deux sens, sans transitivité, et ne répète pas une demande du groupe. Une demande sans lien n'a pas
 *  d'entrée. Groupe de plus de SAME_MAX demandes : les premières par numéro. PURE. */
export function sameGroups(links: Map<string, SameLink[]>): Map<string, SameGroup> {
  const root = new Map<string, string>();
  const find = (x: string): string => { let r = x; while (root.has(r) && root.get(r) !== r) r = root.get(r)!; root.set(x, r); return r; };
  const related = new Map<string, Set<string>>();
  const tie = (a: string, b: string): void => { (related.get(a) ?? related.set(a, new Set()).get(a)!).add(b); };
  for (const [hd, list] of links) for (const l of list) {
    if (l.hd === hd) continue;
    if (l.kind === 'same') { const a = find(hd), b = find(l.hd); if (a !== b) root.set(a, b); } else { tie(hd, l.hd); tie(l.hd, hd); }
  }
  const members = new Map<string, string[]>();
  for (const hd of [...root.keys()]) { const r = find(hd); (members.get(r) ?? members.set(r, []).get(r)!).push(hd); }
  const byNumber = (a: string, b: string): number => Number(a) - Number(b);
  const out = new Map<string, SameGroup>();
  for (const all of members.values()) {
    const kept = all.sort(byNumber).slice(0, SAME_MAX);
    if (kept.length > 1) for (const hd of kept) out.set(hd, { same: kept.filter((x) => x !== hd), related: [] });
  }
  for (const [hd, set] of related) {
    const g = out.get(hd) ?? { same: [], related: [] };
    g.related = [...set].filter((x) => !g.same.includes(x)).sort(byNumber).slice(0, SAME_MAX);
    if (g.same.length || g.related.length) out.set(hd, g);
  }
  return out;
}
/** Le groupe tel que la vue d'une demande le porte : chaque demande de la même panne avec son état. */
export type SameView = { same: { hd: string; state: SameState }[]; related: string[] };
export function sameView(g: SameGroup | undefined, infoOf: (hd: string) => SameInfo | null): SameView | null {
  if (!g || (!g.same.length && !g.related.length)) return null;
  return { same: g.same.map((hd) => ({ hd, state: sameState(infoOf(hd)) })), related: g.related };
}
