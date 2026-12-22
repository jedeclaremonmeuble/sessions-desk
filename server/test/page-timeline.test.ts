// Détail d'une demande du lanceur : la chronologie (runs, réponses de l'utilisateur, échanges) et la phrase d'en-tête
// « où on en est, quoi faire ». Fonctions PURES d'app.js, extraites du fichier servi — la page n'est pas un module.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');
function grab(name: string): string {
  const m = js.match(new RegExp('\\nfunction ' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n'));
  if (!m) throw new Error(name + ' introuvable dans la page');
  return m[0];
}
type Ev = { kind: string; at: number; end: number; gap: number; run?: { phase: string }; given?: { order: string }; msg?: { id: number } };
type Guide = { look: string; who: string; text: string };
type Fns = { requestTimeline: (runs: unknown[] | null, given: unknown[] | null, exchanges: unknown[] | null, now: number) => Ev[]; guideOf: (g: Record<string, unknown>) => Guide };
const T = (fr: string): string => fr;
const fns = new Function('T', 'const TL_GAP_MS = 30 * 60000;\n' + ['requestTimeline', 'askAbout', 'guideOf'].map(grab).join('\n') + '\nreturn { requestTimeline, guideOf };')(T) as Fns;

const NOW = Date.UTC(2026, 10, 25, 9, 0, 0), MIN = 60000, HOUR = 60 * MIN;

describe('requestTimeline : un seul fil, le plus récent d’abord', () => {
  test('runs, réponses données d’ici et échanges se mêlent par date', () => {
    const ev = fns.requestTimeline(
      [{ dir: 'a', at: NOW - 5 * HOUR, phase: 'diagnostic', minutes: 6 }, { dir: 'b', at: NOW - 2 * HOUR, phase: 'dev', minutes: 14 }],
      [{ at: NOW - 3 * HOUR, hd: '1', order: 'go', src: 'page' }, { at: NOW - 4 * HOUR, hd: '1', order: 'merge', src: 'run' }],
      [{ id: 7, date: '2026-11-25T07:30:00', text: 'merci' }, { id: 8, date: '2026-11-25T04:10:00Z', text: 'note' }, { id: 9, text: 'sans date' }], NOW);
    expect(ev.map((e) => e.kind + ':' + (e.run?.phase ?? e.given?.order ?? e.msg?.id))).toEqual(['msg:7', 'run:dev', 'given:go', 'msg:8', 'run:diagnostic']);
    // Fin d'un run = début + durée ; une réponse ou un échange n'en a pas.
    expect(ev[1]).toMatchObject({ at: NOW - 2 * HOUR, end: NOW - 2 * HOUR + 14 * MIN });
    expect(ev[2]).toMatchObject({ at: NOW - 3 * HOUR, end: NOW - 3 * HOUR });
  });
  test('gap : le temps écoulé depuis la FIN de l’événement précédent, au-delà de 30 min seulement', () => {
    const ev = fns.requestTimeline(
      [{ dir: 'a', at: NOW - 5 * HOUR, phase: 'diagnostic', minutes: 10 }, { dir: 'b', at: NOW - 5 * HOUR + 25 * MIN, phase: 'suite', minutes: 5 }, { dir: 'c', at: NOW - HOUR, phase: 'dev', running: true }], [], [], NOW);
    expect(ev.map((e) => [e.run!.phase, e.gap])).toEqual([['dev', 4 * HOUR - 30 * MIN], ['suite', 0], ['diagnostic', 0]]);
    // Run en cours : il dure jusqu'à maintenant.
    expect(ev[0]!.end).toBe(NOW);
  });
  test('le run go qui suit un feu vert donné d’ici (ordre, carte, décision) n’est pas répété ; un go venu d’ailleurs reste', () => {
    const runs = [{ dir: 'g', at: NOW - 2 * HOUR + 2 * MIN, phase: 'go' }, { dir: 'd', at: NOW - HOUR, phase: 'dev' }];
    for (const order of ['go', 'answer', 'decide'])
      expect(fns.requestTimeline(runs, [{ at: NOW - 2 * HOUR, order, src: 'page' }], [], NOW).map((e) => e.kind), order).toEqual(['run', 'given']);
    expect(fns.requestTimeline(runs, [{ at: NOW - 2 * HOUR, order: 'review', src: 'page' }], [], NOW).map((e) => e.kind)).toEqual(['run', 'run', 'given']);
    expect(fns.requestTimeline(runs, [], [], NOW).map((e) => e.run!.phase)).toEqual(['dev', 'go']);
    expect(fns.requestTimeline(null, null, null, NOW)).toEqual([]);
  });
});

describe('guideOf : la demande attend un collègue', () => {
  const ask = { referent: 'Alex Martin', subject: 'Facturation', channel: 'card' };
  test('question partie par carte : on dit qui est attendu, pas « feu vert attendu »', () => {
    const g = fns.guideOf({ ask, ball: 'other' });
    expect(g).toMatchObject({ look: 'idle', who: '⏳ Attend Alex Martin' });
    expect(g.text).toContain('sur « Facturation »');
    expect(g.text).toContain('rien n’est attendu de toi');
    expect(fns.guideOf({ ask: { ...ask, subject: '' }, ball: 'other' }).text).not.toContain('«');
  });
  test('ce qui prime reste devant : run en cours, demande close, sujet repris en session', () => {
    expect(fns.guideOf({ ask, ball: 'launcher', running: true, phase: 'suite' }).look).toBe('busy');
    expect(fns.guideOf({ ask, ball: 'other', closed: true }).who).toContain('close');
    expect(fns.guideOf({ ask, ball: 'other', carried: true }).who).toContain('session');
    // Session de cadrage lancée d'ici, pas encore apparue : on le dit, au lieu de « reprise dans une session ».
    expect(fns.guideOf({ ball: 'user', carried: true, starting: true })).toMatchObject({ look: 'busy', who: '⏳ Session de cadrage lancée' });
    expect(fns.guideOf({ ball: 'user', carried: true }).who).toBe('↪ Reprise dans une session');
    // Sans attente publiée : la phrase d'avant.
    expect(fns.guideOf({ ball: 'other' }).who).toBe('⏳ En attente de quelqu’un d’autre');
  });
});

describe('guideOf : où on en est, quoi faire', () => {
  const todo = (kind: string, text: string) => ({ kind, text });
  test('à toi : le geste attendu, dit sans son émoji de pastille', () => {
    const g = fns.guideOf({ todo: todo('pr', '🚀 PR à valider'), pr: 42, ball: 'user' });
    expect(g).toMatchObject({ look: 'ask', who: '👉 À toi — PR à valider' });
    expect(g.text).toContain('PR #42');
    expect(fns.guideOf({ todo: todo('refused', '⚠ Livraison refusée'), pr: 42 }).look).toBe('waiting');
    for (const k of ['question', 'answer', 'go', 'close', 'manual', 'send', 'other']) expect(fns.guideOf({ todo: todo(k, '▶ x') }).text.length, k).toBeGreaterThan(20);
    // Rien à lancer : la cause hors de l'outil se dit autrement — un geste peut rester à faire ailleurs.
    expect(fns.guideOf({ todo: todo('close', '✔ x') }).text).not.toContain('ailleurs');
    expect(fns.guideOf({ todo: todo('close', '🔎 x'), external: true }).text).toContain('un geste à faire ailleurs');
    // Question à envoyer à un collègue : on dit où elle est, que rien n'est parti, et le sujet quand il est connu.
    const send = fns.guideOf({ todo: todo('send', '✉️ Question à envoyer à Alex Martin'), ask: { referent: 'Alex Martin', subject: 'Facturation', channel: 'teams' }, ball: 'user' });
    expect(send).toMatchObject({ look: 'ask', who: '👉 À toi — Question à envoyer à Alex Martin' });
    expect(send.text).toContain('sur « Facturation »');
    expect(send.text).toContain('rien n’est parti');
    // Feu vert porté par une carte : la décision se prend sur la carte.
    expect(fns.guideOf({ todo: todo('go', '▶ Feu vert à donner'), cards: 1 }).text).toContain('carte');
    expect(fns.guideOf({ todo: todo('go', '▶ Feu vert attendu'), cards: 0 }).text).toContain('feu vert');
    // « À toi » d'une sorte que cette version ne connaît pas : dit quand même, sans phrase.
    expect(fns.guideOf({ todo: todo('neuf', '✳ Autre chose') })).toEqual({ look: 'ask', who: '👉 À toi — Autre chose', text: '' });
  });
  test('un run en cours ou une demande close passent avant tout', () => {
    expect(fns.guideOf({ running: true, phase: 'dev', todo: todo('pr', '🚀 PR à valider') })).toMatchObject({ look: 'busy', who: '🤖 Le lanceur travaille' });
    expect(fns.guideOf({ closed: true, running: true, todo: todo('go', '▶') }).who).toBe('🏁 Demande close');
  });
  test('feu vert donné d’ici à l’instant : chez le lanceur, même si la vue n’a pas encore changé d’étape', () => {
    expect(fns.guideOf({ goGiven: true, ball: 'user' })).toMatchObject({ look: 'busy', who: '⏳ Feu vert donné — chez le lanceur' });
    // Une carte ou un autre « à toi » (PR, refus) reste annoncé ; un run parti passe devant.
    expect(fns.guideOf({ goGiven: true, todo: todo('pr', '🚀 PR à valider') }).look).toBe('ask');
    expect(fns.guideOf({ goGiven: true, running: true, phase: 'dev' }).who).toBe('🤖 Le lanceur travaille');
  });
  test('carte répondue qu’aucun run n’a suivie : chez le lanceur d’abord, puis « restée sans suite » avec la décision rappelée', () => {
    const decided = (state: string, effect = '') => ({ state, effect, when: '21/11 15:54', text: 'Suivi → Clore en doublon de HD-222222' });
    // Pas encore lue : ce n'est plus « à toi », même si la liste porte encore la pastille de l'étape.
    expect(fns.guideOf({ decided: decided('pending'), ball: 'user' })).toMatchObject({ look: 'busy', who: '⏳ Réponse donnée — chez le lanceur' });
    expect(fns.guideOf({ decided: decided('pending'), todo: todo('other', '👉 dev abandonné') }).look).toBe('busy');
    const g = fns.guideOf({ decided: decided('unapplied'), todo: todo('other', '👉 Réponse sans suite') });
    expect(g).toMatchObject({ look: 'ask', who: '👉 À toi — ta réponse du 21/11 15:54 est restée sans suite' });
    expect(g.text).toContain('« Suivi → Clore en doublon de HD-222222 »');
    expect(g.text).not.toContain('Décide de la suite');
    // La carte dit ce qu'elle attendait : le geste qui reste est nommé.
    expect(fns.guideOf({ decided: decided('unapplied', 'close'), todo: todo('other', '👉 x') }).text).toContain('n’a pas été close');
    expect(fns.guideOf({ decided: decided('unapplied', 'go'), todo: todo('go', '▶ x') }).text).toContain('feu vert');
    // Un run en cours, une demande close passent toujours devant.
    expect(fns.guideOf({ decided: decided('unapplied'), running: true, phase: 'dev' }).who).toBe('🤖 Le lanceur travaille');
    expect(fns.guideOf({ decided: decided('pending'), closed: true }).who).toBe('🏁 Demande close');
    // Demande en production réactivée par une réponse : plus « Terminée » tant que le lanceur ne l'a pas lue.
    expect(fns.guideOf({ decided: decided('pending'), ball: 'done' })).toMatchObject({ look: 'busy', who: '⏳ Réponse donnée — chez le lanceur' });
    // Réponse qui n'attend rien de l'étape (tableau de suivi) : même attente, sans promettre que la demande reprend.
    expect(fns.guideOf({ decided: decided('pending', 'none'), ball: 'none' })).toMatchObject({ look: 'busy', who: '⏳ Réponse donnée — chez le lanceur' });
    expect(fns.guideOf({ decided: decided('pending', 'none'), ball: 'none' }).text).not.toContain('reprend la demande');
  });
  test('sans « à toi » : session qui a repris, ordre déposé, puis qui a la main', () => {
    expect(fns.guideOf({ carried: true, ball: 'user' }).who).toBe('↪ Reprise dans une session');
    expect(fns.guideOf({ dropped: true, ball: 'launcher' }).who).toBe('⏳ Ordre déposé');
    expect(fns.guideOf({ ball: 'launcher' })).toMatchObject({ look: 'busy', who: '🤖 Chez le lanceur' });
    expect(fns.guideOf({ ball: 'done' })).toMatchObject({ look: 'done', who: '🏁 Terminée' });
    expect(fns.guideOf({ ball: 'other' }).look).toBe('idle');
    expect(fns.guideOf({ ball: 'none' }).who).toBe('Rien n’est attendu de toi');
    expect(fns.guideOf({}).who).toBe('Rien n’est attendu de toi');
  });
});

describe('ordersSig : le bloc « Piloter » suit la clôture de la demande', () => {
  const sig = new Function(grab('ordersSig') + '\nreturn ordersSig;')() as (vw: Record<string, unknown>, o: Record<string, unknown>) => string;
  const vw = { stage: 'dev-abandoned', run: 'settled', held: false, orders: ['go', 'session'], abandon: true };
  const page = { dropped: false, minute: '', cards: true, decided: '', standing: '' };
  test('un abandon enregistré ou refusé le fait redessiner, même si l’étape et les gestes n’ont pas bougé', () => {
    const before = sig(vw, page);
    expect(sig(vw, { ...page })).toBe(before);
    expect(sig(vw, { ...page, abandonedAt: 1000 })).not.toBe(before);
    expect(sig(vw, { ...page, refusedAt: 1000 })).not.toBe(before);
    expect(sig(vw, { ...page, closed: 'dropped' })).not.toBe(before);
    expect(sig(vw, { ...page, closed: 'handled' })).not.toBe(sig(vw, { ...page, closed: 'dropped' }));
    expect(sig({ ...vw, abandon: false }, page)).not.toBe(before);
    expect(sig({ ...vw, orders: [] }, page)).not.toBe(before);
  });
});

describe('guideOf : livraison refusée', () => {
  const todo = { kind: 'refused', text: '⚠ Livraison refusée' };
  test('la cause lue dans le journal remplace la phrase générique', () => {
    const g = fns.guideOf({ todo, pr: 42, refusal: { why: 'Pourquoi.', todo: 'Quoi faire.' } });
    expect(g.text).toBe('Pourquoi. Quoi faire.');
    expect(g.look).toBe('waiting');
  });
  test('sans cause : la phrase générique', () => {
    expect(fns.guideOf({ todo, pr: 42 }).text).toBe('La livraison de la PR #42 a été refusée : les gestes proposés sont ceux qui lèvent ce refus.');
  });
});
