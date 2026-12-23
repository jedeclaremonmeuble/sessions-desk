// Panneau des cartes de questions dans la page : fonctions PURES d'app.js (shownRuns, withCards, cardForm, cardAnswers),
// extraites du fichier servi — la page n'est pas un module.
import { PAGE_TICKETS } from './page-tickets.ts';
import { pageSource } from './page-source.ts';
import { describe, expect, test } from 'vitest';

const js = pageSource().replace(/\r\n/g, '\n');
function grab(name: string): string {
  const m = js.match(new RegExp('\\nfunction ' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n'));
  if (!m) throw new Error(name + ' introuvable dans la page');
  return m[0];
}
const cardFr = js.match(/\nconst CARD_FR = \{.*\};\n/)![0];
type Draft = { picks: Record<string, string[]>; others: Record<string, string> };
type Fns = { cardDraft: (ui: { hd: string | null; drafts: Record<string, Draft>; busy: boolean }, hd: string, id: string) => Draft;
 shownRuns: (r: unknown[] | null, c: unknown[] | null, s: number, sel?: string | null) => { hd: string; at: number }[]; withCards: (i: unknown[], c: unknown[]) => Record<string, unknown>[];
  cardForm: (c: unknown) => { title: string; neighbours: number; questions: { id: string; open: boolean; multi: boolean; required: boolean; options: { id: string; recommended: boolean }[] }[] };
  cardAnswers: (c: unknown, p: unknown, o: unknown) => { answers?: unknown[]; missing?: string[]; error?: string };
  cardAnsweredText: (hd: string, missing: string[], j: unknown) => string;
  decisionRuns: (kind: string, runs: unknown[] | null) => { dir: string }[];
  decisionsShown: (all: { at: number }[] | null) => { at: number }[];
  decisionSuite: (next: unknown, ph: string, when: string) => { look: string; text: string } | null;
  cardDecision: (c: unknown) => { id: string; kind: string; title: string; at: number; by: string; lines: { header: string; picked: string[]; other: string }[] };
  afterDecision: (at: number, runs: unknown[], hold: unknown, now: number) => { kind: string; run?: { dir: string }; hold?: string } | null;
  decisionTodo: (d: unknown, next: unknown, hd: string) => { state: string; effect: string; line: { header: string } | null } | null;
  decidedHolds: (kind: string | null, dec: unknown) => string | null;
  decisionRefs: (d: unknown, hd: string) => string[];
  decisionElsewhere: (at: number, refs: string[], runs: unknown[] | null) => { hd: string; run: { dir: string } | null }[];
  cardsStillOpen: (cards: unknown[] | null, sent: Map<string, number>, started: number) => { hd: string; id: number }[];
  othersOpen: (cards: unknown[] | null, now: number) => { n: number; who: string[]; answerable: boolean; head: string; go: string } | null;
  cardsShown: (token: unknown) => boolean };
// Les mots de la page dont `othersOpen` se sert, en français et sans horloge.
const PAGE_WORDS = "\nconst T = (fr, en) => fr;\nconst plural = (n, one, many) => n + ' ' + (n > 1 ? many : one);\nconst ago = ms => Math.round(ms / 60000) + ' min';\n";
const decidedFr = js.match(/\nconst DECIDED_FR = \{.*\};\n/)![0];
const fns = new Function(PAGE_TICKETS + PAGE_WORDS + cardFr + decidedFr + ['shownRuns', 'withCards', 'cardForm', 'cardAnswers', 'cardAnsweredText', 'cardDecision', 'afterDecision', 'decisionRuns', 'decisionsShown', 'decisionSuite', 'decisionTodo', 'decidedHolds', 'decisionRefs', 'decisionElsewhere', 'cardDraft', 'cardsStillOpen', 'othersOpen', 'cardsShown'].map(grab).join('\n')
  + '\nreturn { cardDraft, shownRuns, withCards, cardForm, cardAnswers, cardAnsweredText, cardDecision, afterDecision, decisionRuns, decisionsShown, decisionSuite, decisionTodo, decidedHolds, decisionRefs, decisionElsewhere, cardsStillOpen, othersOpen, cardsShown };')() as Fns;

describe('cartes du lanceur sans jeton', () => {
  test('cardsShown : les cartes du lanceur se montrent aussi sur un poste sans jeton des cartes Tech', () => {
    // Lanceur passé sur un poste où le jeton n'est pas rangé : la commande rend ses cartes 🚩 📊 avec `token: "absent"`.
    expect(fns.cardsShown('ok')).toBe(true);
    expect(fns.cardsShown('absent')).toBe(true);
    // Canal éteint (`cardsApi` non configuré) ou pas encore lu : rien à montrer.
    expect(fns.cardsShown('off')).toBe(false);
    expect(fns.cardsShown('unknown')).toBe(false);
    expect(fns.cardsShown(undefined)).toBe(false);
  });
});

describe('cartes posées à quelqu’un d’autre', () => {
  const q = (id: string) => ({ id, header: id, question: '?', options: [{ id: 'a', label: 'A' }] });
  const at = '2026-01-10T10:00:00';
  test('othersOpen : aucune carte, rien à dire', () => {
    expect(fns.othersOpen([], 0)).toBeNull();
    expect(fns.othersOpen(null, 0)).toBeNull();
  });
  test('othersOpen : compte les QUESTIONS, nomme qui est attendu et depuis quand', () => {
    const o = fns.othersOpen([{ id: 7, addressee: 'Alice', postedAt: at, questions: [q('a'), q('b'), q('c')] }, { id: 8, addressee: 'Alice', postedAt: '2026-01-10T10:20:00', questions: [q('d')] }], Date.parse(at + 'Z') + 30 * 60000)!;
    expect([o.n, o.who, o.answerable]).toEqual([4, ['Alice'], true]);
    expect(o.head).toBe('❓ 4 questions sans réponse — posées à Alice, il y a 30 min');
    expect(o.go).toContain('sans les 4 réponses attendues de Alice');
  });
  test('othersOpen : une seule question, plusieurs destinataires, une validation seule ne se répond pas à sa place', () => {
    const one = fns.othersOpen([{ id: 7, addressee: 'Alice', questions: [q('a')] }], 0)!;
    expect(one.head).toBe('❓ 1 question sans réponse — posée à Alice');
    expect(one.go).toContain('sans la réponse attendue de Alice');
    const two = fns.othersOpen([{ id: 7, addressee: 'Alice', questions: [q('a')] }, { id: 8, addressee: 'Partenariats', answerable: false, questions: [q('b')] }], 0)!;
    expect([two.n, two.who, two.answerable]).toEqual([2, ['Alice', 'Partenariats'], true]);
    expect(fns.othersOpen([{ id: 8, answerable: false, questions: [q('b')] }], 0)).toMatchObject({ answerable: false, who: [] });
  });
});

describe('carte répondue pendant une lecture', () => {
  test('cardsStillOpen : une lecture partie avant la réponse ne repropose pas la carte ; une lecture partie après fait foi', () => {
    const cards = [{ hd: '42', id: 7 }, { hd: '42', id: 8 }, { hd: 43, id: 7 }], sent = new Map([['42:7', 1000]]);
    expect(fns.cardsStillOpen(cards, sent, 900)).toEqual([{ hd: '42', id: 8 }, { hd: 43, id: 7 }]);
    expect(fns.cardsStillOpen(cards, sent, 1000)).toEqual([{ hd: '42', id: 8 }, { hd: 43, id: 7 }]);
    expect(fns.cardsStillOpen(cards, sent, 1001)).toEqual(cards);   // la carte revient (« pas maintenant ») : reproposée
    expect(fns.cardsStillOpen(cards, new Map(), 0)).toEqual(cards);
    expect(fns.cardsStillOpen(null, sent, 0)).toEqual([]);
  });
});

describe('plusieurs cartes sur une demande', () => {
  test('cardDraft : un brouillon par carte, que le dessin des autres cartes ne remet pas à zéro', () => {
    const ui = { hd: null, drafts: {}, busy: false };
    // Le dessin passe sur les trois cartes ; un clic coche une option de la première ; le dessin repasse.
    for (const id of ['7', '8', '9']) fns.cardDraft(ui, '42', id);
    fns.cardDraft(ui, '42', '7').picks.q = ['a'];
    fns.cardDraft(ui, '42', '8').others.date = 'demain';
    for (const id of ['7', '8', '9']) fns.cardDraft(ui, '42', id);
    expect(fns.cardDraft(ui, '42', '7')).toEqual({ picks: { q: ['a'] }, others: {} });
    expect(fns.cardDraft(ui, '42', '8')).toEqual({ picks: {}, others: { date: 'demain' } });
    expect(fns.cardDraft(ui, '42', '9')).toEqual({ picks: {}, others: {} });
  });
  test('cardDraft : changer de demande oublie les brouillons', () => {
    const ui = { hd: null, drafts: {}, busy: true };
    fns.cardDraft(ui, '42', '7').picks.q = ['a'];
    expect(fns.cardDraft(ui, '43', '7')).toEqual({ picks: {}, others: {} });
    expect(fns.cardDraft(ui, '42', '7')).toEqual({ picks: {}, others: {} });
    expect(ui.busy).toBe(true);
  });
});

describe('après « Envoyer les réponses »', () => {
  test('cardAnsweredText : ce que l’orchestrateur a fait de la réponse, sinon la phrase d’avant', () => {
    expect(fns.cardAnsweredText('42', [], { ok: true, launcher: 'lanceur : correctif en file (carte 7)' }))
      .toBe('✅ Réponse enregistrée dans HD-42. Lanceur : correctif en file (carte 7).');
    expect(fns.cardAnsweredText('42', ['Date'], { ok: true })).toBe('✅ Réponse enregistrée dans HD-42 — sans réponse : Date. Le lanceur la lit à sa prochaine passe.');
    expect(fns.cardAnsweredText('42', [], { ok: true, launcher: '  ' })).toBe('✅ Réponse enregistrée dans HD-42. Le lanceur la lit à sa prochaine passe.');
  });
});

const choice = { id: 'q', header: 'Critère', question: 'Lequel ?', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B', description: 'le bon', recommended: true }] };
const open = { id: 'date', header: 'Date', question: 'Quand ?' };
const decision = { id: 'decision', header: 'Développement', question: 'Lancer ?', options: [{ id: 'go', label: 'Lancer', recommended: true }, { id: 'plus-tard', label: 'Pas maintenant' }, { id: 'non', label: 'Ne pas faire' }] };
const arbitrage = { id: 7, hd: '42', kind: 'arbitrage', flavor: 'arbitrage', neighbours: 1, questions: [choice, open] };
const validation = { id: 9, hd: '43', kind: 'validation', flavor: 'validation', questions: [choice, decision] };

describe('liste : une demande dont une carte attend', () => {
  test('shownRuns : tous les runs des demandes vivantes — run du jour, run en cours, carte qui attend, ou « à toi » du lanceur', () => {
    const todo = { view: { todo: { kind: 'pr' } } };
    const runs = [{ hd: '42', at: 10 }, { hd: '42', at: 20 }, { hd: '43', at: 150 }, { hd: '43', at: 30 }, { hd: '44', at: 5 }, { hd: '45', at: 5, running: true },
      { hd: '46', at: 8, ...todo }, { hd: '46', at: 3 }, { hd: '47', at: 4, ...todo }, { hd: '47', at: 9, view: { todo: null } }];
    const hds = (cards: unknown[]): string[] => fns.shownRuns(runs, cards, 100).map((r) => r.hd + '@' + r.at);
    // 42 : carte, dernier run d'avant minuit. 43 : run du jour ⇒ son run d'avant aussi. 45 : en cours. 46 : « à toi » sur son
    // dernier run. 44 : rien. 47 : le « à toi » d'un run plus ancien ne compte plus.
    expect(hds([{ hd: '42' }, { hd: 43 }])).toEqual(['42@10', '42@20', '43@150', '43@30', '45@5', '46@8', '46@3']);
    expect(hds([])).toEqual(['43@150', '43@30', '45@5', '46@8', '46@3']);
    expect(fns.shownRuns(null, null, 100)).toEqual([]);
  });
  test('shownRuns : la demande que le lanceur a en main (livraison demandée la veille) et celle qui est ouverte restent', () => {
    // 50 : PR de la veille dont la livraison vient d'être demandée — plus de « à toi », le lanceur a la main.
    // 51 : rien n'est attendu, mais elle est ouverte dans le détail. 52 : ni l'un ni l'autre.
    const runs = [{ hd: '50', at: 9, view: { todo: null, ball: 'launcher' } }, { hd: '50', at: 2 }, { hd: '51', at: 5, view: { todo: null, ball: 'none' } }, { hd: '52', at: 5, view: { todo: null, ball: 'done' } }];
    const hds = (sel: string | null): string[] => fns.shownRuns(runs, [], 100, sel).map((r) => r.hd + '@' + r.at);
    expect(hds(null)).toEqual(['50@9', '50@2']);
    expect(hds('hd:51')).toEqual(['50@9', '50@2', '51@5']);
    expect(hds('une-session')).toEqual(['50@9', '50@2']);
  });
  test('withCards : cartes posées sur la ligne, couleur « attend ta décision » sauf run en cours', () => {
    const items = [{ key: 'hd:42', look: 'done', run: { hd: '42', running: false } }, { key: 'hd:43', look: 'busy', run: { hd: 43, running: true } }, { key: 'hd:44', look: 'idle', run: { hd: '44' } }];
    const out = fns.withCards(items, [arbitrage, validation, { ...arbitrage, id: 8 }]);
    expect(out.map((i) => [i.look, ((i.cards as unknown[]) || []).length])).toEqual([['ask', 2], ['busy', 1], ['idle', 0]]);
    expect(out[2]).toBe(items[2]);
  });
});

describe('cardForm : ce que le panneau affiche', () => {
  test('recommandée en premier, question ouverte, choix multiple, titre selon la carte', () => {
    const f = fns.cardForm({ ...arbitrage, questions: [choice, open, { ...choice, id: 'm', multiSelect: true }] });
    expect(f.title).toContain('⚖️'); expect(f.neighbours).toBe(1);
    expect(f.questions[0]!.options.map((o) => o.id)).toEqual(['b', 'a']);
    expect(f.questions.map((q) => [q.open, q.multi, q.required])).toEqual([[false, false, false], [true, false, false], [false, true, false]]);
    expect(fns.cardForm(validation).questions[1]!.required).toBe(true);
    expect(fns.cardForm({ ...validation, flavor: 'cadrage' }).title).toContain('📐');
    expect(fns.cardForm({ id: 1, kind: 'arbitrage' }).questions).toEqual([]);
  });
  test('carte « flag à allumer en production » : posée par l’orchestrateur après une livraison, sans option recommandée', () => {
    const flag = { id: 900006300, hd: '44', kind: 'flag', flavor: 'flag', questions: [{ id: 'decision', header: 'Flag en production', question: 'L’allumer ?',
      options: [{ id: 'go', label: 'Allumer en production', effect: 'none' }, { id: 'plus-tard', label: 'Pas maintenant', effect: 'none' }, { id: 'non', label: 'Laisser éteint', effect: 'none' }] }] };
    const f = fns.cardForm(flag);
    expect(f.title).toBe('🚩 Flag à allumer en production ?');
    // Ni décision obligatoire ni motif exigé : ce n'est pas une validation de développement.
    expect(f.questions[0]!.required).toBe(false);
    expect(f.questions[0]!.options.map((o) => o.id)).toEqual(['go', 'plus-tard', 'non']);
    expect(fns.cardAnswers(flag, { decision: ['non'] }, {})).toEqual({ answers: [{ questionId: 'decision', selected: ['non'], other: null }], missing: [] });
    expect(fns.cardAnswers(flag, {}, {}).error).toBeDefined();
    const d = fns.cardDecision({ ...flag, answeredAt: '2026-11-21T14:54:00', answers: [{ questionId: 'decision', selected: ['go'] }] });
    expect(d.title).toBe('🚩 Flag en production : réponse donnée');
    expect(d.lines[0]!.picked).toEqual(['Allumer en production']);
  });
  test('carte « tableau de suivi » : l’orchestrateur propose de suivre une livraison par ses indicateurs', () => {
    const kpi = { id: 700006300, hd: '44', kind: 'kpi', flavor: 'kpi', questions: [{ id: 'decision', header: 'Dashboard de suivi', question: 'Le préparer ?',
      options: [{ id: 'go', label: 'Préparer le dashboard', effect: 'none' }, { id: 'plus-tard', label: 'Pas maintenant', effect: 'none' }, { id: 'non', label: 'Sans suivi', effect: 'none' }] }] };
    expect(fns.cardForm(kpi).title).toBe('📊 Tableau de suivi ?');
    expect(fns.cardAnswers(kpi, { decision: ['non'] }, {})).toEqual({ answers: [{ questionId: 'decision', selected: ['non'], other: null }], missing: [] });
    const d = fns.cardDecision({ ...kpi, answeredAt: '2026-11-21T14:54:00', answers: [{ questionId: 'decision', selected: ['go'] }] });
    expect(d.title).toBe('📊 Tableau de suivi : réponse donnée');
    expect(d.lines[0]!.picked).toEqual(['Préparer le dashboard']);
  });
  test('carte « script à publier » : même retour de l’orchestrateur, pour une version livrée qui attend sa publication', () => {
    const script = { id: 800006279, hd: '44', kind: 'script', flavor: 'script', questions: [{ id: 'decision', header: 'Script à publier', question: 'La publier ?',
      options: [{ id: 'go', label: 'Publier', effect: 'none' }, { id: 'plus-tard', label: 'Pas maintenant', effect: 'none' }, { id: 'non', label: 'Ne pas publier', effect: 'none' }] }] };
    const f = fns.cardForm(script);
    expect(f.title).toBe('📜 Script à publier ?');
    expect(f.questions[0]!.required).toBe(false);
    expect(fns.cardAnswers(script, { decision: ['go'] }, {})).toEqual({ answers: [{ questionId: 'decision', selected: ['go'], other: null }], missing: [] });
    const d = fns.cardDecision({ ...script, answeredAt: '2026-11-21T14:54:00', answers: [{ questionId: 'decision', selected: ['go'] }] });
    expect(d.title).toBe('📜 Script à publier : réponse donnée');
    expect(d.lines[0]!.picked).toEqual(['Publier']);
  });
});

describe('cardAnswers : ce qui part', () => {
  test('choix + texte libre ; les questions vides sont listées, pas envoyées', () => {
    expect(fns.cardAnswers(arbitrage, { q: ['b'] }, { date: ' 27/11 ' })).toEqual({ answers: [{ questionId: 'q', selected: ['b'], other: null }, { questionId: 'date', selected: [], other: '27/11' }], missing: [] });
    expect(fns.cardAnswers(arbitrage, { q: ['a'] }, {})).toEqual({ answers: [{ questionId: 'q', selected: ['a'], other: null }], missing: ['Date'] });
  });
  test('option inconnue écartée, une seule option hors choix multiple, rien ⇒ refus', () => {
    expect(fns.cardAnswers(arbitrage, { q: ['zzz'] }, {}).error).toContain('au moins une question');
    expect(fns.cardAnswers(arbitrage, { q: ['a', 'b'] }, {}).answers).toEqual([{ questionId: 'q', selected: ['a'], other: null }]);
    const multi = { ...arbitrage, questions: [{ ...choice, multiSelect: true }] };
    expect(fns.cardAnswers(multi, { q: ['a', 'b'] }, {}).answers).toEqual([{ questionId: 'q', selected: ['a', 'b'], other: null }]);
    expect(fns.cardAnswers(arbitrage, {}, { date: 'x'.repeat(2001) }).error).toContain('2 000');
  });
  test('carte ✅ : décision obligatoire, motif exigé pour « Ne pas faire » (pas pour 📐 / 📝)', () => {
    expect(fns.cardAnswers(validation, { q: ['a'] }, {}).error).toContain('Choisis la décision');
    expect(fns.cardAnswers(validation, { decision: ['go'] }, { decision: 'avec le lot 2' }).answers).toEqual([{ questionId: 'decision', selected: ['go'], other: 'avec le lot 2' }]);
    expect(fns.cardAnswers(validation, { decision: ['non'] }, {}).error).toContain('motif');
    expect(fns.cardAnswers(validation, { decision: ['non'] }, { decision: 'doublon' }).error).toBeUndefined();
    expect(fns.cardAnswers({ ...validation, flavor: 'cadrage' }, { decision: ['non'] }, {}).error).toBeUndefined();
  });
});

describe('la demande ouverte ne quitte pas la liste sous l’utilisateur', () => {
  const keep = new Function(grab('keepSelectedRun') + '\nreturn keepSelectedRun;')() as
    (items: Record<string, unknown>[], held: Record<string, unknown> | null, sel: string | null) => { items: Record<string, unknown>[]; held: Record<string, unknown> | null };
  const old = { key: 'hd:42', run: { hd: '42', running: false }, look: 'ask', cards: [arbitrage] };
  const other = { key: 'hd:7', run: { hd: '7', running: false }, look: 'done' };

  test('présente dans la liste : retenue telle quelle, la liste ne change pas', () => {
    const r = keep([old, other], null, 'hd:42');
    expect(r.items).toEqual([old, other]);
    expect(r.held).toBe(old);
  });
  test('carte répondue (la demande d’avant minuit sort de la liste) : la dernière copie reste, sans ses cartes', () => {
    const r = keep([other], old, 'hd:42');
    expect(r.items.map((i) => i.key)).toEqual(['hd:7', 'hd:42']);
    expect(r.items[1]!.cards).toBeUndefined();
    expect(r.items[1]!.look).toBe('idle');
    expect(keep([other], r.held, 'hd:42').items).toHaveLength(2);   // relectures suivantes : toujours là
  });
  test('la copie gardée date : elle ne propose plus aucun geste, le reste de sa vue est gardé', () => {
    const pr = { key: 'hd:42', look: 'ask', todo: { kind: 'pr' }, run: { hd: '42', running: false, view: { stage: 'pr-awaiting-approval', orders: ['merge', 'review'], abandon: true, standing: true, band: { kind: 'pr-open' } } } };
    const kept = keep([other], pr, 'hd:42').items[1]! as typeof pr;
    expect(kept.run.view).toEqual({ stage: 'pr-awaiting-approval', orders: [], abandon: false, standing: false, band: { kind: 'pr-open' } });
    expect(kept.todo).toBeUndefined();
    expect(pr.run.view.orders).toEqual(['merge', 'review']);   // la copie d'origine n'est pas modifiée
  });
  test('le run suivant arrive : c’est lui qui est affiché', () => {
    const go = { key: 'hd:42', run: { hd: '42', running: true }, look: 'busy' };
    expect(keep([go, other], old, 'hd:42')).toEqual({ items: [go, other], held: go });
  });
  test('autre sélection, session ou rien : rien n’est gardé', () => {
    expect(keep([other], old, 'hd:7')).toEqual({ items: [other], held: other });
    expect(keep([other], old, 'abc-session')).toEqual({ items: [other], held: null });
    expect(keep([other], old, null)).toEqual({ items: [other], held: null });
  });
});

describe('carte répondue : la décision reste à l’écran', () => {
  test('cardDecision : le choix en clair (libellé de l’option), la précision libre, qui et quand', () => {
    const d = fns.cardDecision({ ...arbitrage, answeredAt: '2026-11-19T10:33:42.07', answeredBy: 'MARTIN Camille',
      answers: [{ questionId: 'q', selected: ['b'], other: null }, { questionId: 'date', selected: [], other: ' lundi ' }, { questionId: 'inconnue', selected: ['x'] }] });
    expect(d.lines).toEqual([{ header: 'Critère', picked: ['B'], other: '' }, { header: 'Date', picked: [], other: 'lundi' }]);
    expect(d.at).toBe(Date.parse('2026-11-19T10:33:42.07Z'));
    expect(d.by).toBe('MARTIN Camille');
    expect(d.title).toContain('Arbitrage');
  });
  test('cardDecision : option disparue de la carte = son identifiant ; question sans réponse écartée ; date illisible = 0', () => {
    const d = fns.cardDecision({ ...arbitrage, answeredAt: 'hier', answers: [{ questionId: 'q', selected: ['zz'] }, { questionId: 'date', selected: [], other: '' }] });
    expect(d.lines).toEqual([{ header: 'Critère', picked: ['zz'], other: '' }]);
    expect(d.at).toBe(0);
    expect(fns.cardDecision({ id: 1, questions: [choice] }).lines).toEqual([]);
  });
  test('afterDecision : le premier run parti depuis la réponse, en cours ou terminé', () => {
    const runs = [{ dir: 'c', at: 9000000, running: true }, { dir: 'b', at: 5000000, running: false }, { dir: 'a', at: 1000, running: false }];
    expect(fns.afterDecision(4000000, runs, null, 9500000)).toMatchObject({ kind: 'done', run: { dir: 'b' } });
    expect(fns.afterDecision(8000000, runs, null, 9500000)).toMatchObject({ kind: 'running', run: { dir: 'c' } });
    // Un run scripté daté quelques secondes avant la réponse (horloges de deux machines) est bien sa suite.
    expect(fns.afterDecision(5030000, runs.slice(1), null, 5100000)).toMatchObject({ kind: 'done', run: { dir: 'b' } });
  });
  test('decisionRuns : deux cartes d’étape répondues à dix secondes d’écart — chacune retrouve SON run', () => {
    // Flag répondu à t, tableau de suivi à t + 54 s ; le geste du flag échoue à t + 11 s, le script du suivi part à t + 80 s.
    const t = 50000000, runs = [{ dir: 'k2', at: t + 80000, phase: 'kpi-script', running: true }, { dir: 'f2', at: t + 11000, phase: 'flag', outcome: 'failed' },
      { dir: 'k1', at: t - 3000000, phase: 'kpi' }, { dir: 'f1', at: t - 3100000, phase: 'flag' }, { dir: 'm', at: t - 4000000, phase: 'merge' }];
    expect(fns.decisionRuns('flag', runs).map((r) => r.dir)).toEqual(['f2', 'f1']);
    expect(fns.decisionRuns('kpi', runs).map((r) => r.dir)).toEqual(['k2', 'k1']);
    expect(fns.decisionRuns('script', runs)).toEqual([]);
    // Un réglage à poser : un run par ligne du plan (« setting0 », « setting1 »), jamais mêlé aux autres cartes.
    const withSetting = [{ dir: 's1', at: t + 5000, phase: 'setting1' }, { dir: 's0', at: t, phase: 'setting0' }, ...runs];
    expect(fns.decisionRuns('setting', withSetting).map((r) => r.dir)).toEqual(['s1', 's0']);
    expect(fns.decisionRuns('arbitrage', withSetting).map((r) => r.dir)).toEqual(['m']);
    // Une carte qui n'est pas d'étape (arbitrage…) : tous les runs, sauf ceux des étapes.
    expect(fns.decisionRuns('arbitrage', runs).map((r) => r.dir)).toEqual(['m']);
    expect(fns.decisionRuns('', null)).toEqual([]);
    const now = t + 120000;
    // Le flag : son run en échec, et non le script du suivi parti après lui.
    expect(fns.afterDecision(t, fns.decisionRuns('flag', runs), null, now)).toMatchObject({ kind: 'done', run: { dir: 'f2', outcome: 'failed' } });
    expect(fns.afterDecision(t + 54000, fns.decisionRuns('kpi', runs), null, now)).toMatchObject({ kind: 'running', run: { dir: 'k2' } });
    // Avant le tri, le suivi (dernière réponse) prenait le run du flag pour sa suite.
    expect(fns.afterDecision(t + 54000, runs, null, now)).toMatchObject({ run: { dir: 'f2' } });
  });
  test('decisionsShown : les réponses du même épisode se montrent en entier sous la dernière, trois au plus', () => {
    const day = 86400000, all = [{ at: 10 * day }, { at: 10 * day - 54000 }, { at: 10 * day - 3600000 }, { at: 8 * day }, { at: 0 }];
    expect(fns.decisionsShown(all)).toEqual([all[1], all[2]]);
    expect(fns.decisionsShown([all[0]!])).toEqual([]);
    expect(fns.decisionsShown(null)).toEqual([]);
    expect(fns.decisionsShown([1, 2, 3, 4, 5].map((n) => ({ at: 10 * day - n })))).toHaveLength(3);
  });
  test('decisionSuite : la suite d’une réponse antérieure en une phrase — en échec, elle le dit', () => {
    expect(fns.decisionSuite({ kind: 'done', run: { dir: 'f2', outcome: 'failed' } }, 'flag', '10:24')).toEqual({ look: 'failed', text: '⚠ Run « flag » parti à 10:24 : en échec — ouvre-le pour le motif.' });
    expect(fns.decisionSuite({ kind: 'done', run: { dir: 'f2', outcome: 'done' } }, 'flag', '10:24')).toEqual({ look: 'done', text: '✔ Run « flag » parti à 10:24, terminé (done).' });
    expect(fns.decisionSuite({ kind: 'running', run: { dir: 'k2' } }, 'kpi-script', '10:26')!.look).toBe('busy');
    expect(fns.decisionSuite({ kind: 'pending', age: 20000 }, '', '')!.look).toBe('waiting');
    expect(fns.decisionSuite({ kind: 'pending', age: 700000 }, '', '')).toEqual({ look: 'none', text: 'Aucun run n’a suivi cette réponse.' });
    expect(fns.decisionSuite({ kind: 'none' }, '', '')!.look).toBe('none');
    expect(fns.decisionSuite(null, '', '')).toBeNull();
  });
  test('afterDecision : aucun run — attente (avec ce que le lanceur vient de dire attendre), puis « rien n’a suivi » après une heure', () => {
    const at = 10000000;
    expect(fns.afterDecision(at, [{ dir: 'a', at: 1000 }], { message: 'mémoire basse', at: at + 60000 }, at + 120000)).toEqual({ kind: 'pending', age: 120000, hold: 'mémoire basse' });
    expect(fns.afterDecision(at, [], { message: 'mémoire basse', at: at - 600000 }, at + 120000)).toEqual({ kind: 'pending', hold: '', age: 120000 });
    expect(fns.afterDecision(at, [], null, at + 3700000)).toEqual({ kind: 'none' });
    expect(fns.afterDecision(0, [], null, at)).toBeNull();
  });
});

// Arbitrage rendu sur une demande dont le dev est abandonné : « relancer sur l'autre demande, clore celle-ci en doublon ».
// Aucun run ne suit ICI : la page ne doit ni redemander de décider, ni ignorer ce qui se passe sur l'autre demande.
describe('réponse qu’aucun run n’a suivie', () => {
  const suivi = { id: 'suivi', header: 'Suivi de HD-111111', question: 'Qu’en faire ?', options: [{ id: 'doublon', label: 'Clore en doublon de HD-222222', effect: 'close' }, { id: 'garder', label: 'Garder ouverte', effect: 'none' }] };
  const correctif = { id: 'correctif', header: 'Correctif', question: 'Où ?', options: [{ id: 'relancer', label: 'Relancer le développement', effect: 'go', hd: 222222 }, { id: 'ici', label: 'Corriger ici', effect: 'go' }, { id: 'x', label: 'X', effect: 'efface-tout', hd: 'abc' }] };
  const card = { id: 7, hd: '111111', kind: 'arbitrage', flavor: 'arbitrage', questions: [correctif, suivi], answeredAt: '2026-11-21T14:54:00' };
  const answered = (a: unknown[]) => fns.cardDecision({ ...card, answers: a });
  const plain = fns.cardDecision({ ...arbitrage, answeredAt: '2026-11-21T14:54:00', answers: [{ questionId: 'q', selected: ['b'], other: 'voir HD-333333 et HD-42' }] });
  test('cardForm, cardDecision : l’effet d’une option et la demande qu’elle vise, quand la carte les dit', () => {
    const o = fns.cardForm(card).questions[0]!.options as Record<string, unknown>[];
    expect(o.map((x) => [x.id, x.effect, x.hd])).toEqual([['relancer', 'go', '222222'], ['ici', 'go', undefined], ['x', undefined, undefined]]);
    expect(answered([{ questionId: 'correctif', selected: ['relancer'] }, { questionId: 'suivi', selected: ['doublon'] }]).lines).toEqual([
      { header: 'Correctif', picked: ['Relancer le développement'], other: '', effects: [{ effect: 'go', hd: '222222' }] },
      { header: 'Suivi de HD-111111', picked: ['Clore en doublon de HD-222222'], other: '', effects: [{ effect: 'close', hd: '' }] }]);
  });
  test('decisionTodo : en attente du lanceur, puis sans suite — avec ce que la carte attendait de CETTE demande', () => {
    const d = answered([{ questionId: 'correctif', selected: ['relancer'] }, { questionId: 'suivi', selected: ['doublon'] }]);
    expect(fns.decisionTodo(d, { kind: 'pending', hold: '' }, '111111')).toMatchObject({ state: 'pending', effect: 'close' });
    // Le correctif vise l'autre demande : ici, il reste à clore.
    expect(fns.decisionTodo(d, { kind: 'none' }, '111111')).toMatchObject({ state: 'unapplied', effect: 'close', line: { header: 'Suivi de HD-111111' } });
    expect(fns.decisionTodo(answered([{ questionId: 'correctif', selected: ['ici'] }]), { kind: 'none' }, '111111')).toMatchObject({ effect: 'go', line: { header: 'Correctif' } });
    // Carte qui ne dit rien de ses effets : sans suite, mais on ne sait pas quel geste reste.
    expect(fns.decisionTodo(plain, { kind: 'none' }, '42')).toEqual({ state: 'unapplied', effect: '', line: null });
    // Un effet qui ne vise que l'autre demande ne dit rien de celle-ci.
    expect(fns.decisionTodo(answered([{ questionId: 'correctif', selected: ['relancer'] }]), { kind: 'none' }, '111111')).toEqual({ state: 'unapplied', effect: '', line: null });
  });
  test('effet « demander à un collègue » : gardé sur l’option, et dit tant qu’aucun run n’a préparé la question', () => {
    const dep = { id: 'dep', header: 'Dépendance', question: 'Comment avancer ?', options: [{ id: 'demander', label: 'Demander, puis cadrer', effect: 'ask', subject: 'Facturation', referent: 'Alex Martin', channel: 'teams' }, { id: 'attendre', label: 'Attendre', effect: 'none' }] };
    const asked = fns.cardDecision({ id: 8, hd: '111111', kind: 'arbitrage', flavor: 'arbitrage', questions: [dep], answeredAt: '2026-11-21T14:54:00', answers: [{ questionId: 'dep', selected: ['demander'] }] });
    expect((fns.cardForm({ id: 8, questions: [dep] }).questions[0]!.options as Record<string, unknown>[]).map((x) => x.effect)).toEqual(['ask', 'none']);
    expect(asked.lines).toEqual([{ header: 'Dépendance', picked: ['Demander, puis cadrer'], other: '', effects: [{ effect: 'ask', hd: '' }] }]);
    // Le lanceur n'a pas encore lu la réponse : elle tient, « feu vert attendu » ne repasse pas devant.
    expect(fns.decisionTodo(asked, { kind: 'pending', hold: '' }, '111111')).toMatchObject({ state: 'pending', effect: 'ask' });
    expect(fns.decidedHolds('go', { state: 'pending', effect: 'ask' })).toBe('pending');
    // Une heure sans run : la question n'a pas été préparée — on le dit, sans proposer le feu vert à la place.
    expect(fns.decisionTodo(asked, { kind: 'none' }, '111111')).toMatchObject({ state: 'unapplied', effect: 'ask', line: { header: 'Dépendance' } });
    // Clore ou lancer un correctif sur la même carte passent devant.
    const both = fns.cardDecision({ ...card, questions: [dep, suivi], answers: [{ questionId: 'dep', selected: ['demander'] }, { questionId: 'suivi', selected: ['doublon'] }] });
    expect(fns.decisionTodo(both, { kind: 'none' }, '111111')).toMatchObject({ effect: 'close' });
    // La question est à envoyer : une réponse que le lanceur n'a pas encore lue tient aussi devant ce « à toi ».
    expect(fns.decidedHolds('send', { state: 'pending', effect: '' })).toBe('pending');
    expect(fns.decidedHolds('answer', { state: 'pending', effect: '' })).toBe('pending');
  });
  test('decisionTodo : rien à dire quand un run a suivi, ou quand la réponse n’attendait rien', () => {
    const d = answered([{ questionId: 'suivi', selected: ['doublon'] }]);
    expect(fns.decisionTodo(d, { kind: 'done', run: { dir: 'a' } }, '111111')).toBeNull();
    expect(fns.decisionTodo(d, { kind: 'running', run: { dir: 'a' } }, '111111')).toBeNull();
    expect(fns.decisionTodo(d, null, '111111')).toBeNull();
    expect(fns.decisionTodo(null, { kind: 'none' }, '111111')).toBeNull();
    expect(fns.decisionTodo(answered([{ questionId: 'suivi', selected: ['garder'] }]), { kind: 'none' }, '111111')).toBeNull();
    expect(fns.decisionTodo(answered([{ questionId: 'suivi', selected: ['garder'] }]), { kind: 'pending', age: 600000 }, '111111')).toBeNull();
  });
  // Carte « tableau de suivi » d'une demande livrée : ses options n'attendent rien de l'étape (`none`), mais le lanceur
  // en tire un run. La page disait « rien n'est attendu de toi » et offrait le feu vert à l'instant de la réponse.
  test('réponse d’effet « none » : attendue dix minutes là où rien n’est « à toi », jamais devant un « à toi »', () => {
    const kpi = fns.cardDecision({ id: 9, hd: '111111', kind: 'kpi', flavor: 'kpi', answeredAt: '2026-11-21T14:54:00', answers: [{ questionId: 'decision', selected: ['go'] }],
      questions: [{ id: 'decision', header: 'Dashboard de suivi', question: 'Le préparer ?', options: [{ id: 'go', label: 'Préparer le dashboard', effect: 'none' }, { id: 'non', label: 'Sans suivi', effect: 'none' }] }] });
    const at = Date.parse('2026-11-21T14:54:00Z'), t = fns.decisionTodo(kpi, fns.afterDecision(at, [], null, at + 20000), '111111');
    expect(t).toEqual({ state: 'pending', effect: 'none', line: null });
    expect(fns.decidedHolds(null, t)).toBe('pending');
    for (const k of ['go', 'pr', 'other', 'close', 'manual', 'send', 'refused']) expect(fns.decidedHolds(k, t), k).toBeNull();
    expect(fns.decisionTodo(kpi, fns.afterDecision(at, [], null, at + 660000), '111111')).toBeNull();
    // Le run parti de la réponse fait foi dès qu'il existe.
    expect(fns.decisionTodo(kpi, fns.afterDecision(at, [{ dir: 'k', at: at + 49000, running: true }], null, at + 60000), '111111')).toBeNull();
  });
  test('decidedHolds : « suite à décider » toujours ; feu vert, clôture, geste manuel si la carte dit son effet, ou tant que le lanceur n’a pas lu la réponse ; jamais une PR', () => {
    const dec = (effect: string, state = 'unapplied') => ({ state, effect });
    expect(fns.decidedHolds('other', dec(''))).toBe('unapplied');
    expect(fns.decidedHolds('other', dec('', 'pending'))).toBe('pending');
    for (const k of ['go', 'manual', 'close']) { expect(fns.decidedHolds(k, dec('')), k).toBeNull(); expect(fns.decidedHolds(k, dec('close')), k).toBe('unapplied'); }
    // Arbitrage sans effet déclaré, tout juste rendu sur un diagnostic posé : le lanceur va le lire, pas de « feu vert attendu ».
    for (const k of ['go', 'manual', 'close']) expect(fns.decidedHolds(k, dec('', 'pending')), k).toBe('pending');
    for (const k of ['pr', 'refused']) { expect(fns.decidedHolds(k, dec('close')), String(k)).toBeNull(); expect(fns.decidedHolds(k, dec('', 'pending')), String(k)).toBeNull(); }
    // Étape sans « à toi » (en production) : la réponse pas encore lue réactive la demande ; restée sans suite, rien.
    expect(fns.decidedHolds(null, dec('', 'pending'))).toBe('pending');
    expect(fns.decidedHolds(null, dec('go', 'pending'))).toBe('pending');
    expect(fns.decidedHolds(null, dec('close'))).toBeNull();
    expect(fns.decidedHolds(null, dec(''))).toBeNull();
    expect(fns.decidedHolds('other', null)).toBeNull();
  });
  test('decisionRefs : les autres demandes citées — option qui en vise une, ou « HD-… » dans le texte —, sans celle de la carte', () => {
    const d = answered([{ questionId: 'correctif', selected: ['relancer'] }, { questionId: 'suivi', selected: ['doublon'], other: 'comme HD-111111' }]);
    expect(fns.decisionRefs(d, '111111')).toEqual(['222222']);
    expect(fns.decisionRefs(plain, '42')).toEqual(['333333']);
    expect(fns.decisionRefs({ lines: [{ header: 'x', picked: [], other: 'HD-1 HD-2 HD-3 HD-4 HD-0 HD-1' }] }, '9')).toEqual(['1', '2', '3']);
    expect(fns.decisionRefs(null, '42')).toEqual([]);
  });
  test('decisionElsewhere : le premier run de chaque demande citée parti depuis la réponse', () => {
    const runs = [{ hd: '222222', dir: 'c', at: 9000000 }, { hd: 222222, dir: 'b', at: 5000000 }, { hd: '222222', dir: 'a', at: 1000 }, { hd: '111111', dir: 'z', at: 6000000 }];
    expect(fns.decisionElsewhere(4000000, ['222222', '333333'], runs)).toEqual([{ hd: '222222', run: runs[1] }, { hd: '333333', run: null }]);
    expect(fns.decisionElsewhere(9500000, ['222222'], runs)).toEqual([{ hd: '222222', run: null }]);
    expect(fns.decisionElsewhere(4000000, ['222222'], null)).toEqual([{ hd: '222222', run: null }]);
    expect(fns.decisionElsewhere(0, ['222222'], runs)).toEqual([]);
  });
});
