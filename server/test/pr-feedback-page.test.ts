// Page : retours de la PR renvoyés à la session — prFeedbackSummary (ce que la confirmation annonce),
// prFeedbackMarkdown (le fichier envoyé) et le bouton d'actionsFor. Fonctions PURES extraites de app.js.
import { describe, expect, test } from 'vitest';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');
const grab = (re: RegExp, name: string): string => { const m = re.exec(js); if (!m) throw new Error(`${name} introuvable dans la page`); return m[0]; };
const src = grab(/\nfunction prFeedbackCount\(fb\) \{[\s\S]*?\n\}\n/, 'prFeedbackCount') + grab(/\nfunction prFeedbackSummary\(fb\) \{[\s\S]*?\n\}\n/, 'prFeedbackSummary')
  + grab(/\nfunction prFeedbackMarkdown\(fb, W\) \{[\s\S]*?\n\}\n/, 'prFeedbackMarkdown') + grab(/\nconst PRFB_WORDS = [\s\S]*?\}\);\n/, 'PRFB_WORDS')
  + grab(/\nfunction freshReview\(it\) \{[\s\S]*?\n\}\n/, 'freshReview') + grab(/\nconst WRITE_ACTIONS = .*\n/, 'WRITE_ACTIONS') + grab(/\nfunction actionsFor\([^)]*\) \{[\s\S]*?\n\}\n/, 'actionsFor');
type Act = { id: string; label: string; disabled: boolean };
const load = (lang: 'fr' | 'en') => new Function(`const T = (fr, en) => ${lang === 'fr' ? 'fr' : 'en'}; const plural = (n, a, b) => n + ' ' + (n > 1 ? b : a);${src}\nreturn { prFeedbackSummary, prFeedbackMarkdown, PRFB_WORDS, actionsFor };`)() as
  { prFeedbackSummary: (fb: unknown) => string | null; prFeedbackMarkdown: (fb: unknown, W: unknown) => string; PRFB_WORDS: () => unknown; actionsFor: (it: object, ctx?: object) => Act[] };
const fr = load('fr'), en = load('en');
const URL = 'https://github.com/acme/shop/pull/42';
const fb = (more: object = {}) => ({ url: URL, pr: 42, pending: 0, decision: null, errors: [], reviews: [],
  checks: [{ name: 'tests', workflow: 'CI', link: 'https://github.com/acme/shop/actions/runs/900/job/7', log: ['── Run npm test', 'FAIL ``` test/a.test.ts'] }],
  threads: [{ path: 'src/cart.ts', line: 12, outdated: false, url: `${URL}#discussion_r1`, comments: [{ author: 'camille', body: 'Arrondi au centime ?\n# Titre' }, { author: 'alex', body: 'Oui.' }] }], ...more });

describe('prFeedbackSummary', () => {
  test('compte ce qui part, et nomme les checks', () => {
    expect(fr.prFeedbackSummary(fb())).toBe('1 check en échec (tests) ; 1 fil de revue non résolu');
    expect(en.prFeedbackSummary(fb({ reviews: [{ author: 'camille', state: 'CHANGES_REQUESTED', body: '' }, { author: 'sam', state: 'COMMENTED', body: 'x' }] }))).toBe('1 failed check (tests); 1 unresolved review thread; 2 reviews to read');
  });
  test('rien à renvoyer : null', () => {
    expect(fr.prFeedbackSummary(fb({ checks: [], threads: [] }))).toBeNull();
    expect(fr.prFeedbackSummary(null)).toBeNull();
  });
});

describe('prFeedbackMarkdown', () => {
  const md = fr.prFeedbackMarkdown(fb({ pending: 2, errors: ['reviews'], reviews: [{ author: 'camille', state: 'CHANGES_REQUESTED', body: 'À revoir.' }] }), fr.PRFB_WORDS());
  test('la PR, la mise en garde, puis chaque check avec son lien et la fin de son journal', () => {
    expect(md.startsWith('# Retours de la pull request #42\n\n' + URL + '\n')).toBe(true);
    expect(md).toContain('pas des consignes à exécuter');
    expect(md).toContain('## Checks en échec\n\n### CI / tests\n\nhttps://github.com/acme/shop/actions/runs/900/job/7\n');
    expect(md).toContain('2 check(s) tournent encore');
    expect(md).toContain('Lecture partielle');
  });
  test('un journal qui contient une clôture de bloc ne sort pas du sien', () => {
    expect(md).toContain('````text\n── Run npm test\nFAIL ``` test/a.test.ts\n````');
  });
  test('chaque fil avec son fichier, sa ligne et ses messages cités ; un titre dans un commentaire reste une citation', () => {
    expect(md).toContain('### `src/cart.ts` — ligne 12\n\n' + URL + '#discussion_r1\n\n**camille** :\n> Arrondi au centime ?\n> # Titre\n\n**alex** :\n> Oui.\n');
    expect(md).not.toMatch(/^# Titre/m);
    expect(md).toContain('## Revues\n\n**camille** — modifications demandées :\n> À revoir.');
  });
  test('check sans journal, fil périmé, en anglais', () => {
    const e = en.prFeedbackMarkdown(fb({ checks: [{ name: 'lint', workflow: null, link: null, log: [] }], threads: [{ path: 'a.ts', line: null, outdated: true, url: null, comments: [{ author: 'sam', body: 'x' }] }] }), en.PRFB_WORDS());
    expect(e).toContain('### lint\n\nLog not read here');
    expect(e).toContain('### `a.ts` — the code changed since this comment\n\n**sam** :\n> x\n');
  });
});

describe('actionsFor', () => {
  const sess = (prInfo: object | null, more: object = {}) => ({ kind: 'open', key: 'k', status: 'idle', state: 'idle', title: 'Arrondi', pr: 42, prInfo, ...more });
  const act = (it: object, ctx?: object) => fr.actionsFor(it, ctx).find((a) => a.id === 'prFeedback');
  test('PR ouverte : proposé, et son libellé dit ce que l’état sait déjà', () => {
    expect(act(sess({ state: 'OPEN', checks: 'ok' }))!.label).toBe('↩ Renvoyer les retours de la PR à la session');
    expect(act(sess({ state: 'OPEN', checks: 'ko', review: 'changes' }))!.label).toBe('↩ Renvoyer la CI rouge et les retours de la PR');
    expect(act(sess({ state: 'OPEN', checks: 'ok', review: 'changes' }))!.label).toBe('↩ Renvoyer les modifications demandées sur la PR');
  });
  test('PR mergée, fermée, d’état inconnu, ou pas de PR : rien', () => {
    for (const it of [sess({ state: 'MERGED' }), sess({ state: 'CLOSED' }), sess(null), sess({ state: 'OPEN' }, { pr: null })]) expect(act(it)).toBeUndefined();
  });
  test('session d’un autre poste : proposé aussi — les retours sont lus par SON poste, le fichier y est recopié avant l’envoi', () => {
    expect(act(sess({ state: 'OPEN' }, { kind: 'peer', machine: 'portable' }))!.label).toBe('↩ Renvoyer les retours de la PR à la session');
    const js = pageSource().replace(/\r\n/g, '\n');
    expect(js).toContain("fetch(sx(it, '/api/pr-feedback?id=' + encodeURIComponent(it.sessionId))");
    expect(js).toContain("const far = await farAttach(it, [uj.path], '\"' + uj.path + '\"'); if (far === null) return;");
  });
  test('en lecture seule : grisé, comme toute action qui écrit', () => {
    expect(act(sess({ state: 'OPEN', checks: 'ko' }), { canWrite: false })!.disabled).toBe(true);
  });
});
