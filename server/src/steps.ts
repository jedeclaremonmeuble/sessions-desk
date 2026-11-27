// ÉTAPES D'UNE SESSION — quand Claude propose une liste numérotée (« 1. … 2. … », « Lot 1 — … ») et qu'on lui répond
// « commence par la 1 », puis « continue avec la 2 », le texte du point 2 est loin derrière dans la conversation. On
// suit donc, au fil du transcript, la dernière liste numérotée écrite par Claude et les prompts qui en citent un
// numéro : la page affiche l'intitulé à côté du renvoi, et la liste entière avec ce qui est déjà lancé.
//   · `stepList`  : la liste numérotée d'un message (pure) ;
//   · `stepRefs`  : les numéros que cite un prompt court ou une proposition (pure) ;
//   · `StepsFold` : l'état replié d'un transcript — dernière liste vue, liste ENGAGÉE (un prompt en a cité un numéro),
//     numéros déjà lancés ;
//   · `stepsView` : ce que l'état porte pour la session — rien tant qu'aucun prompt ni la proposition en cours ne cite
//     un numéro d'une liste : une liste numérotée quelconque dans une réponse ne montre rien ;
//   · `StepsScan` : abonné à la lecture incrémentale des transcripts (scheduled.ts), comme mcp.ts — le plan est
//     souvent écrit bien avant la fin du fichier, la fin seule ne suffirait pas.
import type { LineTap } from './scheduled.ts';
import { absorbedOf, maybeAbsorbed } from './queued.ts';

export interface Step { n: number; text: string }
export interface StepList { at: number; items: Step[] }
export interface StepsFold {
  /** Dernière liste numérotée écrite par Claude. */
  last: StepList | null;
  /** Liste engagée : la dernière dont un prompt a cité un numéro. */
  plan: StepList | null;
  /** Numéros de `plan` déjà lancés → date du prompt qui l'a fait (ms). */
  done: Map<number, number>;
  /** Prompts sans renvoi depuis le dernier renvoi à `plan`. */
  idle: number;
}
export interface StepsView {
  /** Date du message qui porte la liste (ms). */
  at: number;
  /** `at` : lancé par le prompt de cette date (ms). */
  items: { n: number; text: string; at?: number }[];
  /** Numéros que cite la proposition en cours (`for`), absents sinon. */
  cur?: number[];
  for?: string;
}

// Plafond de sécurité seulement : la page montre l’intitulé en entier (barre de proposition, infobulle) et le borne
// elle-même à quelques lignes dans la liste « Étapes ».
const TEXT_MAX = 600;
/** Passé ce nombre de prompts sans renvoi, la liste engagée n'est plus le sujet. */
const IDLE_MAX = 6;
const REF_MAX = 300;
const LABEL = '(?:points?|lots?|[ée]tapes?|steps?|options?|phases?|parties?|parts?|items?|choix|propositions?|sujets?|chantiers?|t[âa]ches?|tasks?)';
const LEAD = ' {0,2}(?:[-*+] +|#{1,6} +|> ?)?(?:\\*\\*|__)?';
const SP = '[ \\t\\u00a0\\u202f]';
// « 1. Titre », « 2) Titre », « **3.** Titre », « ### 4. Titre »
const PLAIN_RX = new RegExp(`^${LEAD}(\\d{1,2})[.)](?:\\*\\*|__)?${SP}+(\\S.*)$`);
// « Lot 1 — Titre », « **Point 2 : titre** », « ### Étape 3. Titre »
const LABELLED_RX = new RegExp(`^${LEAD}${LABEL}${SP}+(\\d{1,2})(?:\\*\\*|__)?${SP}*(?:[.):]|[—–-])(?:\\*\\*|__)?${SP}*(\\S.*)$`, 'i');

function clean(s: string): string {
  const t = s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\*\*|__|`/g, '').replace(/\s+/g, ' ').trim().replace(/\s*:$/, '');
  return t.length > TEXT_MAX ? t.slice(0, TEXT_MAX) + '…' : t;
}

/** La liste numérotée d'un message : la DERNIÈRE suite d'au moins deux entrées dont les numéros se suivent. Les blocs
 *  de code et les listes imbriquées (retrait de 3 espaces et plus) ne comptent pas. null : aucune. Pure. */
export function stepList(text: string): Step[] | null {
  const runs: Step[][] = []; let run: Step[] = [], fence = false;
  for (const line of String(text ?? '').split(/\r?\n/)) {
    if (/^\s*(?:```|~~~)/.test(line)) { fence = !fence; continue; }
    if (fence) continue;
    const m = PLAIN_RX.exec(line) ?? LABELLED_RX.exec(line);
    if (!m) continue;
    const t = clean(m[2]!); if (!t) continue;
    const s = { n: Number(m[1]), text: t };
    if (run.length && s.n === run[run.length - 1]!.n + 1) run.push(s);
    else { run = [s]; runs.push(run); }
  }
  for (let i = runs.length - 1; i >= 0; i--) if (runs[i]!.length >= 2) return runs[i]!;
  return null;
}

const ORD: [RegExp, number][] = [
  [/premi[eè]re?|first|1(?:re|[eè]re|er|st)/, 1], [/deuxi[eè]me|seconde?|second|2(?:e|[eè]me|nd)/, 2], [/troisi[eè]me|third|3(?:e|[eè]me|rd)/, 3],
  [/quatri[eè]me|fourth|4(?:e|[eè]me|th)/, 4], [/cinqui[eè]me|fifth|5(?:e|[eè]me|th)/, 5],
];
const ART = `(?:la|le|les|the)`;
const NUM = '(\\d{1,2})(?![\\d.,:/%€°]?\\d)';
const B = '(?:^|[\\s(«"\'’])';
// Après « la 2 » sans nom (« le 2 décembre », « les 2 fichiers » ne citent rien) : fin, ponctuation, ou une suite courte.
const AFTER = `(?=${SP}*(?:$|[.,;:!?)»"\\n]|(?:et|and|puis|then|ou|or|d['’]abord|first|maintenant|now|stp|svp|please|aussi|too|seulement|only|uniquement|ensuite|next)(?![\\p{L}\\d])|[+&/]))`;
const LABELLED_REF = new RegExp(`${B}${LABEL}\\s*(?:n[°o]\\s*)?${NUM}`, 'giu');
// « commence par 1 », « start with 1 », « numéro 2 » : même règle sur ce qui suit le nombre.
const ART_REF = new RegExp(`${B}(?:(?:${ART}|with|avec|par)\\s+|n[°o]\\s*|num[ée]ro\\s+|number\\s+)${NUM}${AFTER}`, 'giu');
// La suite d'un renvoi nommé : « lots 2 et 3 », et une plage, « points 1 à 4 », « steps 1-3 ».
const CHAIN = new RegExp(`^\\s*(,|et|and|puis|then|ou|or|\\+|&|/|à|to|through|-|–)\\s*(?:${ART}\\s+)?(?:${LABEL}\\s*)?${NUM}`, 'iu');
const RANGE = /^(?:à|to|through|-|–)$/i;
const BARE = /^\s*\d{1,2}(?:\s*(?:,|et|and|puis|then|\+|&)\s*\d{1,2})*\s*[.!]?\s*$/i;
const ORD_REF = (w: RegExp): RegExp => new RegExp(`${B}${ART}\\s+(?:${w.source})(?=\\s*(?:$|[.,;:!?)»"]|${LABEL}|one(?![\\p{L}\\d])|d['’]abord))`, 'iu');
const ORDS = ORD.map(([w, n]) => [ORD_REF(w), n] as const);

/** Les numéros que cite un prompt court ou une proposition : « commence par la 1 », « option 2 », « lots 2 et 3 »,
 *  « points 1 à 4 », « la deuxième », « 2 ». Vide : aucun renvoi. Pure. */
export function stepRefs(text: string): number[] {
  const s = String(text ?? '').trim();
  if (!s || s.length > REF_MAX) return [];
  const out: number[] = [];
  const add = (n: number): void => { if (n >= 1 && !out.includes(n)) out.push(n); };
  if (BARE.test(s)) { for (const m of s.matchAll(/\d{1,2}/g)) add(Number(m[0])); return out; }
  for (const rx of [LABELLED_REF, ART_REF]) {
    for (const m of s.matchAll(rx)) {
      add(Number(m[1]));
      const named = rx === LABELLED_REF;
      for (let rest = s.slice(m.index + m[0].length), prev = Number(m[1]), c = CHAIN.exec(rest); c; rest = rest.slice(c[0].length), c = CHAIN.exec(rest)) {
        const n = Number(c[2]), range = RANGE.test(c[1]!);
        if (range && (!named || n <= prev)) break;                // « la 2 à gauche », « le 2-1 » : pas une plage
        if (range) for (let k = prev + 1; k < n; k++) add(k);
        add(n); prev = n;
      }
    }
  }
  for (const [rx, n] of ORDS) if (rx.test(s)) add(n);
  return out;
}

// « continue avec la 2 », « passe au lot 3 » : la suite d'une liste déjà engagée, plutôt qu'un choix dans la dernière.
const CONTINUES = /(?:^|[^\p{L}])(?:continu\p{L}*|encha[iî]n\p{L}*|poursui\p{L}*|pass(?:e|ons|ez)|suite|ensuite|suivante?s?|next|proceed|go on|move on|carry on|resume|reprends?)(?![\p{L}])/iu;

export const newSteps = (): StepsFold => ({ last: null, plan: null, done: new Map(), idle: 0 });
const has = (l: StepList | null, refs: number[]): l is StepList => !!l && refs.some((n) => l.items.some((s) => s.n === n));
const key = (s: string): string => s.toLowerCase().replace(/[^\p{L}\d]/gu, '').slice(0, 16);

/** La liste que visent `refs` : la dernière écrite, ou la liste engagée quand elle seule porte le numéro — ou quand le
 *  texte dit de continuer et que ce numéro n'y est pas encore lancé. */
function target(f: StepsFold, refs: number[], text: string): StepList | null {
  const inLast = has(f.last, refs), inPlan = has(f.plan, refs);
  if (inPlan && f.plan !== f.last && (!inLast || (CONTINUES.test(text) && refs.some((n) => !f.done.has(n))))) return f.plan;
  return inLast ? f.last : inPlan ? f.plan : null;
}

/** Un message de Claude : sa liste numérotée, s'il en a une, devient la dernière vue. */
export function stepsAssistant(f: StepsFold, at: number, text: string): void {
  const items = stepList(text);
  if (items) f.last = { at, items };
}

/** Un prompt tapé : s'il cite un numéro d'une liste, elle est engagée et ce numéro lancé. Une liste réécrite par Claude
 *  (mêmes intitulés) garde ce qui était déjà lancé. */
export function stepsPrompt(f: StepsFold, at: number, text: string): void {
  const refs = stepRefs(text), l = refs.length ? target(f, refs, text) : null;
  if (!l) {
    if (!f.plan) return;
    f.idle++;
    if (f.idle >= IDLE_MAX || f.plan.items.every((s) => f.done.has(s.n))) { f.plan = null; f.done = new Map(); f.idle = 0; }
    return;
  }
  if (l !== f.plan) {
    const kept = new Map<number, number>();
    if (f.plan) for (const s of l.items) { const o = f.plan.items.find((x) => x.n === s.n), d = f.done.get(s.n); if (o && d !== undefined && key(o.text) === key(s.text)) kept.set(s.n, d); }
    f.plan = l; f.done = kept;
  }
  for (const n of refs) if (l.items.some((s) => s.n === n)) f.done.set(n, at);
  f.idle = 0;
}

/** Ce que l'état porte pour une session. `suggestion` : la proposition montrée (celle de Claude Code, sinon la réponse
 *  probable). null : ni liste engagée, ni proposition qui cite un numéro d'une liste. Pure. */
export function stepsView(f: StepsFold | null, suggestion: string | null = null): StepsView | null {
  if (!f) return null;
  const refs = suggestion ? stepRefs(suggestion) : [], l = (refs.length ? target(f, refs, suggestion!) : null) ?? f.plan;
  if (!l) return null;
  const cur = refs.filter((n) => l.items.some((s) => s.n === n));
  const items = l.items.map((s) => { const d = l === f.plan ? f.done.get(s.n) : undefined; return d === undefined ? { n: s.n, text: s.text } : { n: s.n, text: s.text, at: d }; });
  return { at: l.at, items, ...(cur.length ? { cur, for: suggestion! } : {}) };
}

type J = Record<string, unknown>;
const isObj = (v: unknown): v is J => v !== null && typeof v === 'object' && !Array.isArray(v);
/** Texte d'un message : la chaîne, ou ses blocs « text » ; null si le message porte autre chose qu'on ne lit pas ici
 *  (résultat d'outil). */
function textOf(content: unknown): string | null {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return null;
  const out: string[] = [];
  for (const b of content) { if (!isObj(b)) continue; if (b.type === 'tool_result') return null; if (b.type === 'text' && typeof b.text === 'string') out.push(b.text); }
  return out.length ? out.join('\n') : null;
}

/** Une ligne du transcript dans l'état replié. Ne comptent ni les sous-agents, ni ce que Claude Code injecte lui-même
 *  (résumé de compactage, commande, fin de tâche de fond), ni la consigne d'un lancement sans terminal. */
export function applyStepLine(f: StepsFold, line: string): void {
  let j: J;
  try { j = JSON.parse(line) as J; } catch { return; }
  if (j.type === 'attachment') {   // message de la personne pris en cours de tour
    const a = absorbedOf(j); if (!a || a.kind !== 'human' || !a.texts.length) return;
    const t = Date.parse(a.at ?? '');
    stepsPrompt(f, Number.isFinite(t) ? t : 0, a.texts.join('\n'));
    return;
  }
  if ((j.type !== 'user' && j.type !== 'assistant') || j.isSidechain === true || j.isMeta === true || j.isCompactSummary === true) return;
  const text = isObj(j.message) ? textOf(j.message.content) : null;
  if (text === null) return;
  const t = Date.parse(String(j.timestamp ?? '')), at = Number.isFinite(t) ? t : 0;
  if (j.type === 'assistant') { stepsAssistant(f, at, text); return; }
  if (isObj(j.origin) && j.origin.kind === 'task-notification') return;
  if (j.promptSource === 'sdk' || text.trimStart().startsWith('<')) return;
  stepsPrompt(f, at, text);
}

/** Un prompt qui cite une étape est court ; une ligne de résultat d'outil pèse souvent des centaines de Ko. */
const USER_MAX = 8 * 1024;
const ASSISTANT_MAX = 256 * 1024;
// Filtre grossier avant JSON.parse (sur la ligne lue en latin1 : motifs ASCII seulement) : un texte de Claude où une
// ligne porte le numéro 2 d'une liste.
const ITEM2 = /(?:\\n|"text":") {0,2}(?:[-*+] +|#{1,6} +|> ?)?(?:\*\*|__)?(?:[^\s\\"]{3,14} +)?2(?:\*\*|__)?[ \t\xc2\xa0\xe2\x80\xaf]*[.):\\\-\xe2]/;

/** État replié de chaque transcript lu par la boucle (sessions ouvertes), tenu au fil de la lecture partagée. */
export class StepsScan implements LineTap {
  readonly #c = new Map<string, StepsFold>();
  reset(path: string): void { this.#c.set(path, newSteps()); }
  forget(path: string): void { this.#c.delete(path); }
  line(path: string, buf: Buffer, from: number, to: number): void {
    const n = to - from; if (n > ASSISTANT_MAX) return;
    const raw = buf.toString('latin1', from, to);
    const user = n <= USER_MAX && (raw.includes('"type":"user"') || maybeAbsorbed(raw));
    if (!user && !(raw.includes('"type":"assistant"') && raw.includes('"type":"text"') && ITEM2.test(raw))) return;
    const f = this.#c.get(path); if (f) applyStepLine(f, buf.toString('utf8', from, to));
  }
  /** L'état déjà replié de `path`, sans rien lire ; null s'il n'a jamais été lu. */
  peek(path: string): StepsFold | null { return this.#c.get(path) ?? null; }
}
