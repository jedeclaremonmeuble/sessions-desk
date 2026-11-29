// Le nom d'une étape du lanceur ne s'écrit qu'à UN endroit : la table de server/src/launcher-view.ts. La page affiche
// la vue calculée par le serveur ; une règle écrite ici ou là sur un nom d'étape recrée l'affichage incohérent que la
// table a supprimé (pastille, boutons et bandeaux qui lisent chacun l'étape à leur façon). Ce test compte les noms
// d'étape en chaîne littérale hors de la table et hors des libellés ; les exceptions sont listées, avec leur raison.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { STAGES } from '../src/launcher-view.ts';

const read = (rel: string): string => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
/** Occurrences de chaque nom d'étape entre apostrophes ou guillemets (pas entre accents graves : les commentaires en
 *  parlent ainsi) ; les étapes absentes ne sont pas listées. */
function literals(code: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const stage of STAGES) {
    const n = code.split(new RegExp(`['"]${stage}['"]`)).length - 1;
    if (n) out[stage] = n;
  }
  return out;
}
function without(code: string, re: RegExp, what: string): string {
  if (!re.test(code)) throw new Error(what + ' introuvable : le test ne sait plus quoi exclure');
  return code.replace(re, '\n');
}

describe('noms d’étape du lanceur en chaîne littérale', () => {
  test('page : seulement dans les libellés, plus les exceptions listées', () => {
    let js = read('../../page/app.js') + '\n' + read('../../page/launcher.js') + '\n' + read('../../page/start.js');
    // Libellés : le nom d'une étape (STAGE_FR) et les mots du bandeau de livraison, indexés par le CAS que dit le serveur.
    js = without(js, /\nconst STAGE_FR = [\s\S]*?;\n/, 'STAGE_FR');
    js = without(js, /\nfunction deliveryState\([^)]*\) \{[\s\S]*?\n\}\n/, 'deliveryState');
    expect(literals(js), 'Un nom d’étape de plus (ou de moins) dans page/app.js : la règle va dans server/src/launcher-view.ts, la page lit '
      + 'run.view ; si c’est vraiment un état propre à la page, mets le compte à jour ici, avec sa raison.').toEqual({
      // La note « livraison en cours depuis N min » est datée par la page, minute par minute : elle sait quand la
      // redessiner (détail du run, bloc « Piloter ») et quand un ordre de livraison est déjà pris (frise des runs).
      'delivering': 6,
      // « Reprendre en session » : le texte de la session préremplie diffère pour un dev en échec, un dev abandonné et
      // une livraison refusée.
      'dev-abandoned': 1,
      'dev-failed': 1,
      // Pas une étape : le code de fin d'une livraison dans steps.json (étapes d'un run scripté) porte le même nom.
      'in-production': 3,
    });
  });

  test('serveur : nulle part hors de la table, sauf les alertes du lanceur', () => {
    // Libellés des alertes.
    const ts = without(read('../src/launcher.ts'), /\nconst WAIT_FR: [\s\S]*?;\n/, 'WAIT_FR');
    expect(literals(ts), 'Un nom d’étape de plus (ou de moins) dans server/src/launcher.ts : la règle va dans server/src/launcher-view.ts.').toEqual({
      // Alertes (notifications du poste, pas l'affichage) : une alerte propre au dev en échec, et les attentes de
      // l'utilisateur qui en lèvent une — sauf celles-là. Un autre lecteur de l'étape, laissé hors de la vue.
      'dev-failed': 2,
      'diagnosis-skipped': 1,
    });
  });
});
