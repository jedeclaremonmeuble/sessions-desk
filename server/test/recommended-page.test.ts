// Page : « Tout recommandé », plusieurs questions répondues d'un clic par leur option recommandée.
// Fonctions extraites de app.js et exécutées seules, avec un faux terminal.
import { describe, expect, test } from 'vitest';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');
const cut = (re: RegExp): string => { const m = re.exec(js); if (!m) throw new Error(`${re} introuvable dans la page`); return m[0]; };
const fn = (name: string, sig: string): string => cut(new RegExp(`\\n(?:async )?function ${name}\\(${sig}\\) \\{[\\s\\S]*?\\n\\}\\n`));
const SRC = cut(/\nconst SEP = [^\n]*\nfunction parseDialog\(text\) \{[\s\S]*?\n\}\n/) + fn('reviewSubmit', 'd') + fn('dialogAlso', 'd, text') + fn('recommendedOf', 'q') + fn('recommendedStep', 'd, asked')
  + fn('recommendedPlan', 'd, asked') + fn('mosaicOptionKeys', 'dlg, num') + cut(/\nconst submitRuns = [^\n]*\n/) + cut(/\nfunction submitStop\(key\) [^\n]*\n/) + fn('answerRecommended', 'it, id, send, here');
const { parseDialog, recommendedStep, recommendedPlan } = new Function(`${SRC}; return { parseDialog, recommendedStep, recommendedPlan };`)() as any;

const BAR = '─'.repeat(60);
const q = (header: string, question: string, labels: string[], multi = false) => ({ header, question, multi, options: labels.map((label) => ({ label, description: '' })) });
const QS = [q('Lot', 'Quel lot ?', ['Lot 1', 'Lot 2 (Recommandé)']), q('Date', 'Quelle date ?', ['Lundi (Recommended)', 'Mardi']), q('Nom', 'Quel nom ?', ['alpha (Recommandé)', 'beta'])];
const ASKED = { id: 'toolu_1', questions: QS };
/** Écran de la question i, `done` : les rangs déjà répondus. */
const screen = (i: number, done: number[], qs = QS): string => [BAR, '←  ' + qs.map((x, k) => (done.includes(k) ? '☒ ' : '☐ ') + x.header).join('  ') + '  ✔ Submit  →', '', qs[i]!.question, '',
  ...qs[i]!.options.map((o, k) => (k ? '  ' : '❯ ') + (k + 1) + '. ' + o.label), `  ${qs[i]!.options.length + 1}. Type something.`, '', 'Enter to select · Tab/Arrow keys to navigate · Esc to cancel'].join('\n');
const recap = (): string => [BAR, '←  ' + QS.map((x) => '☒ ' + x.header).join('  ') + '  ✔ Submit  →', '', 'Review your answers', '', ...QS.flatMap((x) => [' ● ' + x.question, '   → x']), '', '❯ 1. Submit answers', '  2. Cancel'].join('\n');
const PERMISSION = [' Do you want to proceed?', ' ❯ 1. Yes', '   2. No', '', ' Esc to cancel'].join('\n');
const step = (text: string, asked: unknown = ASKED) => recommendedStep(parseDialog(text), asked);

describe('recommendedStep', () => {
  test('la question à l’écran, son rang et son option recommandée', () => {
    expect(step(screen(0, []))).toMatchObject({ i: 0, o: { num: 2 } });
    expect(step(screen(1, [0]))).toMatchObject({ i: 1, o: { num: 1, expect: '1. Lundi (Recommended)' } });
  });
  test('déjà répondue : le choix de la personne n’est pas écrasé', () => {
    expect(step(screen(1, [0, 1]))).toBeNull();
  });
  test('aucune ou deux recommandations, cases à cocher, une seule question, rien de relu, autre dialogue : null', () => {
    for (const x of [q('Date', 'Quelle date ?', ['Lundi', 'Mardi']), q('Date', 'Quelle date ?', ['Lundi (Recommandé)', 'Mardi (Recommandé)']), q('Date', 'Quelle date ?', ['Lundi (Recommandé)', 'Mardi'], true)]) {
      const qs = [QS[0]!, x]; expect(step(screen(1, [0], qs), { id: 'a', questions: qs })).toBeNull();
    }
    expect(step(screen(0, [], [QS[0]!]), { id: 'a', questions: [QS[0]] })).toBeNull();
    expect(step(screen(0, []), null)).toBeNull();
    expect(step(PERMISSION)).toBeNull(); expect(step(recap())).toBeNull(); expect(recommendedStep(null, ASKED)).toBeNull();
  });
  test('mêmes options dans deux questions : l’énoncé tranche, sinon null', () => {
    const qs = [q('A', 'Publier ?', ['Oui (Recommandé)', 'Non']), q('B', 'Effacer ?', ['Oui (Recommandé)', 'Non'])], asked = { id: 'a', questions: qs };
    expect(step(screen(1, [0], qs), asked)).toMatchObject({ i: 1 });
    // Énoncé abrégé ou replié à l'écran : ses lignes se retrouvent dans une seule des deux questions.
    expect(step(screen(1, [0], qs).replace('Effacer ?', 'Effac…'), asked)).toMatchObject({ i: 1 });
    const long = [q('A', 'Publier le lot sur le site de test ?', ['Oui (Recommandé)', 'Non']), q('B', 'Effacer le lot sur le site de test ?', ['Oui (Recommandé)', 'Non'])];
    expect(step(screen(1, [0], long).replace('Effacer le lot sur le site de test ?', 'Effacer le lot sur\nle site de test ?'), { id: 'a', questions: long })).toMatchObject({ i: 1 });
    // Rien ne tranche (autre énoncé, ou ligne commune aux deux) : null.
    expect(step(screen(1, [0], qs).replace('Effacer ?', 'Autre chose ?'), asked)).toBeNull();
    expect(step(screen(1, [0], long).replace('Effacer le lot sur le site de test ?', 'le site de test ?'), { id: 'a', questions: long })).toBeNull();
    // Un énoncé contenu dans l'autre : l'égalité l'emporte.
    const nested = [q('A', 'Publier ?', ['Oui (Recommandé)', 'Non']), q('B', 'Publier ? Et effacer ?', ['Oui (Recommandé)', 'Non'])];
    expect(step(screen(0, [], nested), { id: 'a', questions: nested })).toMatchObject({ i: 0 });
  });
  test('libellé replié sur deux lignes', () => {
    expect(step(screen(0, []).replace('2. Lot 2 (Recommandé)', '2. Lot 2\n     (Recommandé)'))).toMatchObject({ i: 0, o: { num: 2 } });
  });
});

describe('recommendedPlan', () => {
  test('la question à l’écran et les suivantes, jusqu’à la première qui revient à la personne', () => {
    const heads = (text: string, asked: unknown = ASKED) => recommendedPlan(parseDialog(text), asked).map((p: any) => p.header);
    expect(heads(screen(0, []))).toEqual(['Lot', 'Date', 'Nom']);
    expect(heads(screen(0, [1]))).toEqual(['Lot']);
    const qs = [QS[0]!, QS[1]!, q('Nom', 'Quel nom ?', ['alpha', 'beta'])];
    expect(heads(screen(0, [], qs), { id: 'a', questions: qs })).toEqual(['Lot', 'Date']);
    expect(heads(PERMISSION)).toEqual([]);
  });
});

interface Play { auto?: boolean; id?: (n: number) => string; asked?: unknown; onSend?: (api: any, st: { selected: string }) => void; ok?: boolean }
/** Joue answerRecommended : `screens[n]` est l'écran après n envois ; rend les `expect` envoyés. */
async function play(screens: string[], o: Play = {}): Promise<string[]> {
  const sent: string[] = [], st = { selected: 's' };
  const api = new Function('ui', 'sx', 'fetch', 'setTimeout', 'T', `${SRC}; return { answerRecommended, submitStop };`)(
    () => ({ autoSubmitAnswers: !!o.auto }), (_i: unknown, u: string) => u,
    async () => ({ json: async () => ({ text: screens[Math.min(sent.length, screens.length - 1)], asked: { ...((o.asked ?? ASKED) as object), id: o.id ? o.id(sent.length) : 'toolu_1' } }) }),
    (f: () => void) => queueMicrotask(f), (fr: string) => fr) as any;
  await api.answerRecommended({ key: 's', pid: 1 }, 'toolu_1', async (_k: unknown, text: string, _w: unknown, _sig: unknown, also: string[]) => { sent.push(text); alsoSent.push(also); o.onSend?.(api, st); return o.ok !== false; }, () => st.selected === 's');
  return sent;
}
const alsoSent: string[][] = [];
const ALL = [screen(0, []), screen(1, [0]), screen(2, [0, 1]), recap()];
const THREE = ['2. Lot 2 (Recommandé)', '1. Lundi (Recommended)', '1. alpha (Recommandé)'];

describe('mosaicDlgSig : la tuile est refaite quand le bouton peut apparaître', () => {
  const mosaicDlgSig = new Function(`${cut(/\nfunction mosaicDlgSig\(dlg\) [^\n]*\n/)}; return mosaicDlgSig;`)() as (d: unknown) => string;
  test('même dialogue, réponses recommandées connues ensuite : autre signature', () => {
    expect(mosaicDlgSig(null)).toBe(''); expect(mosaicDlgSig({ sig: 'a' })).toBe('a');
    expect(mosaicDlgSig({ sig: 'a', rec: { id: 'x', plan: [] } })).not.toBe('a');
  });
  test('le dialogue gardé dans la signature de la tuile suffit à calculer les réponses', () => {
    const d = parseDialog(screen(0, [])); expect(recommendedPlan(JSON.parse(JSON.stringify(d)), ASKED)).toEqual(recommendedPlan(d, ASKED));
  });
});

describe('answerRecommended', () => {
  test('chaque question une fois ; le récapitulatif reste à confirmer, sauf réglage', async () => {
    alsoSent.length = 0;
    expect(await play(ALL)).toEqual(THREE);
    // Chaque réponse part avec l'énoncé de SA question, que le serveur retrouve à l'écran.
    expect(alsoSent).toEqual([['Quel lot ?'], ['Quelle date ?'], ['Quel nom ?']]);
    expect(await play(ALL, { auto: true })).toEqual([...THREE, '1. Submit answers']);
  });
  test('écran figé après une réponse : une seule touche', async () => {
    expect(await play([screen(0, [])])).toEqual([THREE[0]]);
  });
  test('demande de permission, ou autre appel aux mêmes questions : rien de plus', async () => {
    expect(await play([screen(0, []), PERMISSION], { auto: true })).toEqual([THREE[0]]);
    expect(await play(ALL, { id: (n) => (n ? 'toolu_2' : 'toolu_1') })).toEqual([THREE[0]]);
  });
  test('question sans recommandation, ou déjà répondue : on s’arrête là', async () => {
    const qs = [QS[0]!, q('Date', 'Quelle date ?', ['Lundi', 'Mardi']), QS[2]!];
    expect(await play([screen(0, [], qs), screen(1, [0], qs)], { asked: { id: 'x', questions: qs } })).toEqual([THREE[0]]);
    expect(await play([screen(0, [1]), screen(1, [0, 1])])).toEqual([THREE[0]]);
  });
  test('envoi refusé, session quittée : on s’arrête', async () => {
    expect(await play(ALL, { ok: false })).toEqual([THREE[0]]);
    expect(await play(ALL, { onSend: (_api, st) => { st.selected = 'autre'; } })).toEqual([THREE[0]]);
  });
});
