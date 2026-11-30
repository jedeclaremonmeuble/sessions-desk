// Page : le récapitulatif « Submit answers » validé tout seul après la dernière réponse (réglage « Envoi des réponses »).
// Fonctions extraites de app.js et exécutées seules, avec un faux écran.
import { describe, expect, test } from 'vitest';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');
const cut = (re: RegExp): string => { const m = re.exec(js); if (!m) throw new Error(`${re} introuvable dans la page`); return m[0]; };
const parse = cut(/\nconst SEP = [^\n]*\nfunction parseDialog\(text\) \{[\s\S]*?\n\}\n/);
const review = cut(/\nfunction reviewSubmit\(d\) \{[\s\S]*?\n\}\n/);
const after = cut(/\nconst submitRuns = [^\n]*\n/) + cut(/\nfunction submitStop\(key\) [^\n]*\n/) + cut(/\nasync function submitAfterAnswer\(it, was, send\) \{[\s\S]*?\n\}\n/);
const { parseDialog, reviewSubmit } = new Function(`${parse}${review}; return { parseDialog, reviewSubmit };`)() as { parseDialog: (t: string) => any; reviewSubmit: (d: any) => any };

const RECAP = ['─'.repeat(60), '←  ☒ Lot  ☒ Date  ✔ Submit  →', '', 'Review your answers', '', ' ● Quel lot ?', '   → Lot 2', ' ● Quelle date ?', '   → Lundi', '', 'Ready to submit your answers?', '', '❯ 1. Submit answers', '  2. Cancel'].join('\n');
const QUESTION = ['─'.repeat(60), '←  ☒ Lot  ☐ Date  ✔ Submit  →', '', 'Quelle date ?', '', '❯ 1. Lundi', '  2. Mardi', '', 'Enter to select · Tab/Arrow keys to navigate · Esc to cancel'].join('\n');
const NEXT = QUESTION.replace('Quelle date ?', 'Quelle heure ?');
const PERMISSION = [' Do you want to proceed?', ' ❯ 1. Yes', '   2. No', '', ' Esc to cancel'].join('\n');

describe('reviewSubmit : reconnaître le récapitulatif complet, et lui seul', () => {
  test('toutes les réponses données : l’option « Submit answers »', () => {
    expect(reviewSubmit(parseDialog(RECAP))).toMatchObject({ num: 1, expect: '1. Submit answers' });
  });
  test('une réponse manque : rien', () => {
    expect(reviewSubmit(parseDialog(RECAP.replace('☒ Date', '☐ Date')))).toBeNull();
    expect(reviewSubmit(parseDialog(RECAP.replace(' ● Quelle date ?\n   → Lundi\n', '')))).toBeNull();
  });
  test('question, demande de permission, onglets hors de l’écran, pas de dialogue : rien', () => {
    for (const t of [QUESTION, PERMISSION, RECAP.replace(/←.*→/, ''), '']) expect(reviewSubmit(parseDialog(t))).toBeNull();
    expect(reviewSubmit(null)).toBeNull();
  });
  test('mêmes options sous une autre question : rien', () => {
    expect(reviewSubmit(parseDialog(RECAP.replace('Review your answers', 'Publier ?')))).toBeNull();
  });
});

/** Joue submitAfterAnswer sur une suite d'écrans (le dernier se répète) ; rend les options envoyées et les lectures. */
async function play(screens: string[], mode = 'auto', was: any = parseDialog(QUESTION), onRead?: (stop: (k: string) => void) => void) {
  let reads = 0; const sent: string[] = [];
  const fetchFake = async () => { const text = screens[Math.min(reads++, screens.length - 1)]; onRead?.(api.submitStop); return { json: async () => ({ text }) }; };
  const api = new Function('display', 'sx', 'fetch', 'setTimeout', `${parse}${review}${after}; return { submitAfterAnswer, submitStop };`)(
    { submit: mode }, (_it: unknown, u: string) => u, fetchFake, (f: () => void) => queueMicrotask(f)) as any;
  await api.submitAfterAnswer({ key: 's', pid: 1 }, was, async (o: any) => { sent.push(o.expect); });
  return { sent, reads };
}

describe('submitAfterAnswer', () => {
  test('le récapitulatif apparaît après la réponse : validé une fois', async () => {
    expect(await play([QUESTION, '', RECAP])).toEqual({ sent: ['1. Submit answers'], reads: 3 });
  });
  test('réglage « à confirmer » ou question seule : l’écran n’est même pas lu', async () => {
    expect(await play([RECAP], 'ask')).toEqual({ sent: [], reads: 0 });
    expect(await play([RECAP], 'auto', parseDialog(PERMISSION))).toEqual({ sent: [], reads: 0 });
  });
  test('question suivante ou demande de permission : on s’arrête, même si un récapitulatif vient ensuite', async () => {
    expect(await play([NEXT, RECAP])).toEqual({ sent: [], reads: 1 });
    expect(await play([PERMISSION, RECAP])).toEqual({ sent: [], reads: 1 });
  });
  test('autre touche partie entre-temps vers la même session : rien ne part', async () => {
    expect((await play([RECAP], 'auto', undefined, (stop) => stop('s'))).sent).toEqual([]);
    expect((await play([RECAP], 'auto', undefined, (stop) => stop('autre'))).sent).toEqual(['1. Submit answers']);
  });
  test('l’écran ne change jamais : on renonce', async () => {
    expect(await play([QUESTION])).toEqual({ sent: [], reads: 6 });
  });
});
