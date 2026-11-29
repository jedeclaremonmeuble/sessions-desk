// OFFRE EN FIN DE MESSAGE : « Je peux préparer ce message si tu veux » après un compte rendu qui se dit clos. Le petit
// modèle répondait « personne » ; la règle fixe (endsWithOffer côté serveur, offers() côté page) corrige le verdict.
import { readFileSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { describe, expect, test } from 'vitest';
import { PAGE_DIR } from './helpers.ts';
import { AskJudge, askPrompt, endsWithOffer } from '../src/asks-judge.ts';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');
const m = /\nfunction offers\(r\) \{[\s\S]*?\n\}\n/.exec(js);
if (!m) throw new Error('offers introuvable dans la page');
const offers = new Function(`${m[0]}; return offers;`)() as (r: string) => boolean;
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
