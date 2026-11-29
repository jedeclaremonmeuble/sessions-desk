// Page : palette « Aller à » (Ctrl+K) — palRank, le classement des entrées pour une saisie. Fonction PURE extraite de
// app.js et exécutée seule.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { PAGE_DIR } from './helpers.ts';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
const m = /\nfunction palRank\(entries, query, max\) \{[\s\S]*?\n\}\n/.exec(js);
if (!m) throw new Error('palRank introuvable dans la page');
interface Entry { type: string; label: string; hay?: string; rest?: boolean }
const palRank = new Function(`${m[0]}; return palRank;`)() as (entries: Entry[], query: string, max: number) => Entry[];

const E: Entry[] = [
  { type: 'session', label: 'Refonte du panier', hay: 'aaaa1111 C:\\code\\boutique #131 pr 131 feat/panier' },
  { type: 'session', label: 'Tests du panier', hay: 'bbbb2222 C:\\code\\boutique' },
  { type: 'session', label: 'Notes de version', hay: 'cccc3333 C:\\code\\docs' },
  { type: 'view', label: 'Tableau par projet', hay: 'board tableau kanban' },
  { type: 'view', label: 'Worktrees du poste', hay: 'worktrees git' },
  { type: 'worktree', label: 'feat/panier-arrondi', hay: 'C:\\code\\boutique-wt-arrondi boutique #140 pr 140', rest: true },
  { type: 'closed', label: 'Panier : arrondi du total', hay: 'dddd4444 C:\\code\\boutique', rest: true },
  { type: 'closed', label: 'Élagage des dépendances', hay: 'eeee5555 C:\\code\\api', rest: true },
];
const names = (q: string, max = 12): string[] => palRank(E, q, max).map((e) => e.label);

describe('palRank', () => {
  test('sans saisie : sessions ouvertes et écrans dans l’ordre reçu ; ni worktrees ni fermées', () => {
    expect(names('')).toEqual(['Refonte du panier', 'Tests du panier', 'Notes de version', 'Tableau par projet', 'Worktrees du poste']);
    expect(names('   ', 2)).toEqual(['Refonte du panier', 'Tests du panier']);
  });
  test('un mot : début du libellé, puis début d’un mot, puis milieu, puis le reste ; les fermées reviennent', () => {
    expect(names('panier')).toEqual(['Panier : arrondi du total', 'Refonte du panier', 'Tests du panier', 'feat/panier-arrondi']);
    expect(names('tab')).toEqual(['Tableau par projet']);
    expect(names('boutique')).toEqual(['Refonte du panier', 'Tests du panier', 'feat/panier-arrondi', 'Panier : arrondi du total']);
  });
  test('plusieurs mots : tous exigés, dans n’importe quel ordre', () => {
    expect(names('panier tests')).toEqual(['Tests du panier']);
    expect(names('arrondi panier')).toEqual(['Panier : arrondi du total', 'feat/panier-arrondi']);
    expect(names('panier facture')).toEqual([]);
  });
  test('accents et casse ignorés, des deux côtés', () => {
    expect(names('elagage')).toEqual(['Élagage des dépendances']);
    expect(names('DÉPENDANCES')).toEqual(['Élagage des dépendances']);
  });
  test('numéro de PR, début d’identifiant, branche, dossier : trouvés dans le reste', () => {
    expect(names('#131')).toEqual(['Refonte du panier']);
    expect(names('140')).toEqual(['feat/panier-arrondi']);
    expect(names('cccc')).toEqual(['Notes de version']);
    expect(names('feat/panier')).toEqual(['feat/panier-arrondi', 'Refonte du panier']);
  });
  test('à égalité : session, écran, worktree, fermée ; et jamais plus que `max`', () => {
    const same: Entry[] = [{ type: 'closed', label: 'git a', rest: true }, { type: 'worktree', label: 'git b' }, { type: 'view', label: 'git c' }, { type: 'session', label: 'git d' }];
    expect(palRank(same, 'git', 12).map((e) => e.type)).toEqual(['session', 'view', 'worktree', 'closed']);
    expect(palRank(same, 'git', 2)).toHaveLength(2);
  });
  test('une saisie pleine de caractères d’expression régulière ne casse rien', () => {
    expect(names('(.*)[')).toEqual([]);
    expect(palRank([{ type: 'session', label: 'c++ (essai)' }], 'c++ (es', 5)).toHaveLength(1);
  });
});
