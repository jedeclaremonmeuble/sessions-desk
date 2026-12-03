// Page : navigation par l'adresse — routeUrl / routeParse (écran ↔ adresse) et navStep (que faire de l'historique),
// extraites de app.js et exécutées seules.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { PAGE_DIR } from './helpers.ts';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
function extract(name: string, sig: string): (...a: any[]) => any {
  const m = new RegExp(`\\nfunction ${name}\\(${sig}\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js);
  if (!m) throw new Error(`${name} introuvable dans la page`);
  return new Function(`${m[0]}; return ${name};`)() as (...a: any[]) => any;
}
const routeUrl = extract('routeUrl', 'r');
const routeParse = extract('routeParse', 'search');
const navStep = extract('navStep', 'st, stack, url, replace');
const navCan = extract('navCan', 'st, stack');

describe('routeUrl / routeParse', () => {
  test('vue d’ensemble : adresse vide', () => {
    expect(routeUrl({ sel: '' })).toBe('');
    expect(routeParse('')).toEqual({});
  });
  test('une session, un run, une passe : ?sel=<clé>, aller-retour sans perte', () => {
    for (const sel of ['3f2a-uuid', 'run:2026-11-20_HD-1_dev', 'pass:sante:14-00']) {
      const url = routeUrl({ sel });
      expect(routeParse(url)).toEqual({ sel });
    }
  });
  test('un écran : ?view=, la session sélectionnée ne s’y ajoute pas', () => {
    expect(routeUrl({ view: 'board', q: '' })).toBe('?view=board');
    for (const view of ['board', 'launcher', 'deploys', 'chats', 'new', 'bc']) expect(routeParse(routeUrl({ view }))).toEqual({ view });
  });
  test('la configuration du poste : ?view=config, l’onglet dans l’adresse sauf celui du fichier', () => {
    expect(routeUrl({ view: 'config', tab: 'file' })).toBe('?view=config');
    expect(routeParse('?view=config')).toEqual({ view: 'config', tab: 'file' });
    for (const tab of ['folders', 'claude']) {
      expect(routeUrl({ view: 'config', tab })).toBe('?view=config&tab=' + tab);
      expect(routeParse(routeUrl({ view: 'config', tab }))).toEqual({ view: 'config', tab });
    }
    expect(routeParse('?view=config&tab=nimporte')).toEqual({ view: 'config', tab: 'file' });
    expect(routeUrl({ view: 'board', tab: 'claude' })).toBe('?view=board');   // l'onglet n'appartient qu'à cet écran
  });
  test('la recherche garde ses mots, accents et espaces compris', () => {
    const url = routeUrl({ view: 'find', q: 'déploiement à chaud' });
    expect(routeParse(url)).toEqual({ view: 'find', q: 'déploiement à chaud' });
  });
  test('une vue inconnue retombe sur la session, ou la vue d’ensemble', () => {
    expect(routeParse('?view=nimporte&sel=abc')).toEqual({ sel: 'abc' });
    expect(routeParse('?view=nimporte')).toEqual({});
  });
  test('les entrées des notifications (?run=, ?pass=) ne sont pas des écrans : traitées à part', () => {
    expect(routeParse('?run=123')).toEqual({});
  });
});

describe('navStep', () => {
  const st = (idx: number, url: string) => ({ sd: 1, idx, url });
  test('première entrée de la page (ou entrée d’avant le routeur) : on la remplace', () => {
    expect(navStep(null, [], '?sel=a', false)).toEqual({ op: 'replace', idx: 0 });
    expect(navStep({ pane: 'detail' }, [], '?sel=a', false)).toEqual({ op: 'replace', idx: 0 });
  });
  test('même écran : rien (renderDetail tourne toutes les 2 s)', () => {
    expect(navStep(st(2, '?sel=a'), ['', '?view=board', '?sel=a'], '?sel=a', false)).toEqual({ op: 'none', idx: 2 });
  });
  test('nouvel écran : on empile', () => {
    expect(navStep(st(0, ''), [''], '?sel=a', false)).toEqual({ op: 'push', idx: 1 });
  });
  test('retour à l’écran juste d’avant (Échap, Fermer, ← Sessions) : on recule, pas de doublon', () => {
    expect(navStep(st(1, '?view=board'), ['', '?view=board'], '', false)).toEqual({ op: 'back', idx: 0 });
  });
  test('l’écran d’avant-avant n’est pas un recul : on empile', () => {
    expect(navStep(st(2, '?sel=b'), ['', '?sel=a', '?sel=b'], '', false)).toEqual({ op: 'push', idx: 3 });
  });
  test('recherche affinée : on remplace l’entrée, une frappe n’en fait pas une', () => {
    expect(navStep(st(1, '?view=find&q=dep'), ['', '?view=find&q=dep'], '?view=find&q=depl', false)).toEqual({ op: 'replace', idx: 1 });
  });
  test('correction demandée (session disparue, module coupé) : on remplace', () => {
    expect(navStep(st(1, '?sel=a'), ['', '?sel=a'], '', true)).toEqual({ op: 'replace', idx: 1 });
  });
});

describe('navCan : les boutons ← → de la page', () => {
  const st = (idx: number, url: string) => ({ sd: 1, idx, url });
  test('première entrée, ou entrée d’avant le routeur : rien dans aucun sens', () => {
    expect(navCan(null, [])).toEqual({ back: false, forward: false });
    expect(navCan(st(0, ''), [''])).toEqual({ back: false, forward: false });
  });
  test('un écran ouvert depuis un autre : on peut reculer, pas avancer', () => {
    expect(navCan(st(1, '?sel=a'), ['', '?sel=a'])).toEqual({ back: true, forward: false });
  });
  test('après un recul : on peut avancer ; au milieu, les deux', () => {
    expect(navCan(st(0, ''), ['', '?sel=a', '?sel=b'])).toEqual({ back: false, forward: true });
    expect(navCan(st(1, '?sel=a'), ['', '?sel=a', '?sel=b'])).toEqual({ back: true, forward: true });
  });
});

// Garde-fou : retirer NARROW avec l'ancien historique du téléphone avait fait lever renderDetail (écran du terminal
// resté sur « … », carte de survol muette). Toute requête média lue (X.matches) doit être déclarée.
export function undeclaredMediaQueries(src: string): string[] {
  const used = new Set([...src.matchAll(/\b([A-Z][A-Z_]+)\.matches\b/g)].map(m => m[1] as string));
  return [...used].filter(n => !new RegExp(`[\\s,]${n} = matchMedia\\(`).test(src));   // « const A = …, B = matchMedia(…) » compris
}
describe('requêtes média de la page', () => {
  test('toute requête lue (X.matches) est déclarée', () => {
    expect(undeclaredMediaQueries(js)).toEqual([]);
  });
  test('le garde-fou voit une requête non déclarée', () => {
    expect(undeclaredMediaQueries('\nconst A = matchMedia(\'x\');\nA.matches; NARROW.matches;')).toEqual(['NARROW']);
  });
});
