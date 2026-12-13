// Page : onglets — tabsRead (état gardé par fenêtre), tabsFollow (l'onglet actif suit l'écran), tabsClose, tabsMove et
// tabsPrune, extraites de app.js et exécutées seules.
import { describe, expect, test } from 'vitest';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
function extract(name: string, sig: string): (...a: any[]) => any {
  const m = new RegExp(`\\nfunction ${name}\\(${sig}\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js);
  if (!m) throw new Error(`${name} introuvable dans la page`);
  return new Function(`${m[0]}; return ${name};`)() as (...a: any[]) => any;
}
const tabsRead = extract('tabsRead', 'raw');
const tabsFollow = extract('tabsFollow', 't, url, stay');
const tabsClose = extract('tabsClose', 't, i');
const tabsMove = extract('tabsMove', 't, from, to');
const tabsPrune = extract('tabsPrune', 't, gone');

const A = '?sel=aaa', B = '?sel=bbb', C = '?sel=ccc', BOARD = '?view=board';

describe('tabsRead', () => {
  test('rien, ou n’importe quoi : un seul onglet, sur la vue d’ensemble', () => {
    for (const raw of [null, undefined, '', '{pas du json', '42', '[]', '{"list":[]}', '{"list":"x"}', { list: [3, null] }]) expect(tabsRead(raw)).toEqual({ list: [''], active: 0 });
  });
  test('un état gardé est repris tel quel', () => {
    expect(tabsRead(JSON.stringify({ list: [A, '', BOARD], active: 2 }))).toEqual({ list: [A, '', BOARD], active: 2 });
  });
  test('ce qui n’est pas une adresse de la page est écarté, un rang hors liste revient au premier', () => {
    expect(tabsRead({ list: [A, 'https://example.com/', 7, B], active: 3 })).toEqual({ list: [A, B], active: 0 });
    expect(tabsRead({ list: [A, B], active: -1 })).toEqual({ list: [A, B], active: 0 });
    expect(tabsRead({ list: [A, B], active: '1' })).toEqual({ list: [A, B], active: 0 });
  });
  test('au plus 30 onglets', () => {
    const list = Array.from({ length: 40 }, (_, i) => '?sel=s' + i);
    expect(tabsRead({ list, active: 0 }).list).toHaveLength(30);
  });
});

describe('tabsFollow', () => {
  const t = { list: [A, B], active: 0 };
  test('l’onglet actif tient déjà cet écran : même état', () => {
    expect(tabsFollow(t, A, false)).toBe(t);
  });
  test('un écran nouveau remplace celui de l’onglet actif', () => {
    expect(tabsFollow(t, C, false)).toEqual({ list: [C, B], active: 0 });
    expect(tabsFollow(t, '', false)).toEqual({ list: ['', B], active: 0 });
    expect(t).toEqual({ list: [A, B], active: 0 });   // l'état reçu n'est pas modifié
  });
  test('un écran déjà tenu par un autre onglet : on passe à cet onglet, sans doublon', () => {
    expect(tabsFollow(t, B, false)).toEqual({ list: [A, B], active: 1 });
  });
  test('aux flèches (stay) : l’onglet courant défile sur place, l’autre garde sa session', () => {
    expect(tabsFollow(t, B, true)).toEqual({ list: [B, B], active: 0 });
  });
});

describe('tabsClose', () => {
  test('l’onglet actif fermé laisse la place à son voisin de droite, sinon de gauche', () => {
    expect(tabsClose({ list: [A, B, C], active: 1 }, 1)).toEqual({ list: [A, C], active: 1 });
    expect(tabsClose({ list: [A, B, C], active: 2 }, 2)).toEqual({ list: [A, B], active: 1 });
  });
  test('un autre onglet fermé : l’actif reste le même onglet', () => {
    expect(tabsClose({ list: [A, B, C], active: 2 }, 0)).toEqual({ list: [B, C], active: 1 });
    expect(tabsClose({ list: [A, B, C], active: 0 }, 2)).toEqual({ list: [A, B], active: 0 });
  });
  test('le dernier onglet redevient la vue d’ensemble', () => {
    expect(tabsClose({ list: [A], active: 0 }, 0)).toEqual({ list: [''], active: 0 });
    const only = { list: [''], active: 0 };
    expect(tabsClose(only, 0)).toBe(only);
  });
  test('un rang hors liste ne change rien', () => {
    const t = { list: [A, B], active: 0 };
    expect(tabsClose(t, 5)).toBe(t);
    expect(tabsClose(t, -1)).toBe(t);
  });
});

describe('tabsMove', () => {
  test('l’onglet déplacé prend le rang visé ; l’actif reste le même onglet', () => {
    expect(tabsMove({ list: [A, B, C], active: 0 }, 0, 2)).toEqual({ list: [B, C, A], active: 2 });
    expect(tabsMove({ list: [A, B, C], active: 1 }, 0, 2)).toEqual({ list: [B, C, A], active: 0 });
    expect(tabsMove({ list: [A, B, C], active: 1 }, 2, 0)).toEqual({ list: [C, A, B], active: 2 });
    expect(tabsMove({ list: [A, B, C], active: 2 }, 0, 1)).toEqual({ list: [B, A, C], active: 2 });
  });
  test('sur place ou hors liste : même état', () => {
    const t = { list: [A, B], active: 0 };
    expect(tabsMove(t, 1, 1)).toBe(t);
    expect(tabsMove(t, 0, 2)).toBe(t);
    expect(tabsMove(t, -1, 0)).toBe(t);
  });
});

describe('tabsPrune', () => {
  const gone = (u: string) => u === B;
  test('rien de disparu : même état', () => {
    const t = { list: [A, C], active: 1 };
    expect(tabsPrune(t, gone)).toBe(t);
  });
  test('l’onglet d’une session disparue se ferme, l’actif reste le même onglet', () => {
    expect(tabsPrune({ list: [B, A, B, C], active: 3 }, gone)).toEqual({ list: [A, C], active: 1 });
    expect(tabsPrune({ list: [A, B, C], active: 0 }, gone)).toEqual({ list: [A, C], active: 0 });
  });
  test('jamais l’onglet actif, même disparu', () => {
    const t = { list: [A, B], active: 1 };
    expect(tabsPrune(t, gone)).toBe(t);
  });
});
