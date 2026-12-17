// OFFRE EN FIN DE MESSAGE : « Je peux préparer ce message si tu veux » après un compte rendu qui se dit clos. Le petit
// modèle répondait « personne » ; la règle fixe (endsWithOffer côté serveur, offers() côté page) corrige le verdict.
import { readFileSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { describe, expect, test } from 'vitest';
import { PAGE_DIR } from './helpers.ts';
import { AskJudge, askPrompt, asksFirm, asksText, endsWithOffer, parseAskAnswer } from '../src/asks-judge.ts';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');
const m = /\nfunction offers\(r\) \{[\s\S]*?\n\}\n/.exec(js);
if (!m) throw new Error('offers introuvable dans la page');
const offers = new Function(`${m[0]}; return offers;`)() as (r: string) => boolean;
const a = /\nconst tailOf = [^\n]+\n/.exec(js), b = /\nconst asks = r => [\s\S]*?offers\(r\); \};\n/.exec(js);
if (!a || !b) throw new Error('asks introuvable dans la page');
const pageAsks = new Function(`${m[0]}${a[0]}${b[0]}; return asks;`)() as (r: string) => boolean;
const tick = () => new Promise((r) => setTimeout(r, 0));

const CLOS = 'La collègue a répondu : « super merci ». Elle a aussi rédigé une page de procédure.\n\n'
  + 'C\'est un simple accusé de réception : aucune question métier n\'est tranchée. Je n\'ai rien répondu non plus, rien ne l\'exige.\n\n'
  + 'Si tu veux qu\'on y jette un œil, demande-lui le lien de sa page. On pourrait vérifier les trois précautions. Je peux préparer ce message si tu veux.';
const OUI = [CLOS, 'PR ouverte.\n\nJe peux aussi ajouter le test manquant.', 'Done.\n\nWant me to open the PR.',
  'Fini. On pourrait aussi nettoyer le **worktree**.', 'Corrigé. Dis-le si tu veux que je relance la CI.'];
const NON = ['PR mergée, worktree supprimé.', 'Je n\'ai rien répondu, rien ne l\'exige.', '',
  'Je peux confirmer que le test passe.\n\nTout est en ordre, rien d\'autre à faire.', 'Les veux-tu-dire est un faux ami.'];

describe('offre en fin de message', () => {
  test('la dernière phrase propose quelque chose : serveur et page disent pareil', () => {
    for (const t of OUI) { expect(endsWithOffer(t), t).toBe(true); expect(offers(t), t).toBe(true); }
    for (const t of NON) { expect(endsWithOffer(t), t).toBe(false); expect(offers(t), t).toBe(false); }
  });
  test('« attend ta décision » au texte : serveur (asksText) et page (asks) disent pareil', () => {
    const oui = [...OUI, 'Prêt.\n\nJe merge ?', 'Dis « envoie » et je le poste.', 'Réponds "go".', 'Il me faut ton accord.', 'Tell me, should I merge it.', 'Je merge ?\n\nLa CI est verte.'];
    const non = ['PR mergée, worktree supprimé.', '', 'Je merge ?\n\nC’est fait.\n\nTout est en ordre.', 'La question « on merge ? » est réglée.'];
    for (const t of oui) { expect(asksText(t), t).toBe(true); expect(pageAsks(t), t).toBe(true); }
    for (const t of non) { expect(asksText(t), t).toBe(false); expect(pageAsks(t), t).toBe(false); }
    const rules = (src: string) => [...src.matchAll(/\/((?:[^/\\\n]|\\.)+)\/([a-z]+)\.test\(t\)/g)].map((x) => x[0]);
    const server = /export function asksText[\s\S]*?\n\}/.exec(readFileSync(join(import.meta.dirname, '../src/asks-judge.ts'), 'utf8').replace(/\r\n/g, '\n'))![0];
    expect(rules(b[0])).toHaveLength(3); expect(rules(server)).toEqual(rules(b[0]));   // un mot ajouté d'un côté l'est de l'autre
  });
  test('un verdict « personne » du modèle devient « utilisateur »', async () => {
    const j = new AskJudge(join(mkdtempSync(join(tmpdir(), 'askoffer-')), 'v.json'), async () => '{"raison": "accusé de réception", "qui": "personne", "reponse": ""}');
    j.verdict('s', CLOS); await tick(); await tick();
    expect(j.verdict('s', CLOS)).toMatchObject({ v: true, why: 'offre en fin de message (personne : accusé de réception)' });
    j.verdict('s', 'PR mergée.'); await tick(); await tick();
    expect(j.verdict('s', 'PR mergée.')?.v).toBe(false);
  });
  test('la question au modèle décrit l\'offre', () => {
    expect(askPrompt('x')).toContain('Une OFFRE en fin de message');
  });
});

// DEMANDE FERME : ce qui tient une session déjà vue dans « À traiter ». Serveur et page doivent dire pareil.
describe('demande ferme ou simple offre', () => {
  const t = /\nconst tailOf = [^\n]+\n/.exec(js)![0], o = /\nfunction offers\(r\) \{[\s\S]*?\n\}\n/.exec(js)![0];
  const as = /\nconst asks = r => [\s\S]*?offers\(r\); \};\n/.exec(js)![0], f = /\nconst asksFirm = it => [^\n]+\n/.exec(js)![0];
  const page = new Function(t + o + as + f + 'return asksFirm;')() as (it: object) => boolean;
  test.each([
    ['verdict : go demandé', 'Fini.', { v: true }, true],
    ['verdict : simple offre', 'Je peux aussi le documenter si tu veux.', { v: true, offer: true }, false],
    ['verdict : compte rendu, même si le texte ressemble à une question', 'Reste à voir : qui relit ?', { v: false }, false],
    ['sans verdict : question', 'Je merge ?', null, true],
    ['sans verdict : offre', 'Fini. Je peux préparer le message si tu veux.', null, false],
    ['sans verdict : compte rendu', 'Fini.', null, false],
  ])('%s', (_n, reply, v, want) => {
    expect(asksFirm(reply, v)).toBe(want);
    expect(page({ reply, askVerdict: v })).toBe(want);
  });
  test('réponse du modèle : « offre » n’est gardée que vraie, et pour l’utilisateur', () => {
    expect(parseAskAnswer('{"raison": "propose un plus", "qui": "utilisateur", "offre": true}')).toEqual({ v: true, why: 'propose un plus', offer: true });
    expect(parseAskAnswer('{"raison": "go demandé", "qui": "utilisateur", "offre": false}')).toEqual({ v: true, why: 'go demandé' });
    expect(parseAskAnswer('{"raison": "fini", "qui": "personne", "offre": true}')?.offer).toBeUndefined();
  });
});
