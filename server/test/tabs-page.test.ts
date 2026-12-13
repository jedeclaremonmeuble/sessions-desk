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
const tabsStep = extract('tabsStep', 't, code');
const tabFresh = extract('tabFresh', 'seen, state, since, todo');
const tabsKeep = extract('tabsKeep', 't, from, to');
const tabsReopen = extract('tabsReopen', 't, url, at');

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
  test('un écran nouveau s’ouvre dans un nouvel onglet, à droite de l’actif', () => {
    expect(tabsFollow(t, C, false)).toEqual({ list: [A, C, B], active: 1 });
    expect(tabsFollow(t, BOARD, false)).toEqual({ list: [A, BOARD, B], active: 1 });
    expect(tabsFollow(t, '', false)).toEqual({ list: [A, '', B], active: 1 });
    expect(tabsFollow({ list: [BOARD], active: 0 }, A, false)).toEqual({ list: [BOARD, A], active: 1 });
    expect(t).toEqual({ list: [A, B], active: 0 });   // l'état reçu n'est pas modifié
  });
  test('depuis la vue d’ensemble ou un formulaire, l’onglet actif prend l’écran sur place', () => {
    expect(tabsFollow({ list: ['', B], active: 0 }, C, false)).toEqual({ list: [C, B], active: 0 });
    expect(tabsFollow({ list: ['?view=new', B], active: 0 }, C, false)).toEqual({ list: [C, B], active: 0 });
    expect(tabsFollow({ list: ['?view=bc'], active: 0 }, BOARD, false)).toEqual({ list: [BOARD], active: 0 });
  });
  test('un formulaire s’ouvre sur place, et se referme sur l’écran d’où il vient', () => {
    const form = tabsFollow(t, '?view=new', false);
    expect(form).toEqual({ list: ['?view=new', B], active: 0 });
    expect(tabsFollow(form, A, false)).toEqual(t);
    expect(tabsFollow(t, '?view=bc', false)).toEqual({ list: ['?view=bc', B], active: 0 });
  });
  test('le même écran sous une autre adresse reste dans son onglet', () => {
    expect(tabsFollow({ list: ['?view=find&q=a', B], active: 0 }, '?view=find&q=ab', false)).toEqual({ list: ['?view=find&q=ab', B], active: 0 });
    expect(tabsFollow({ list: ['?view=config'], active: 0 }, '?view=config&tab=claude', false)).toEqual({ list: ['?view=config&tab=claude'], active: 0 });
  });
  test('barre pleine (30 onglets) : l’onglet actif prend l’écran sur place', () => {
    const list = Array.from({ length: 30 }, (_, i) => '?sel=s' + i);
    const r = tabsFollow({ list, active: 4 }, C, false);
    expect(r.list).toHaveLength(30);
    expect(r.list[4]).toBe(C);
    expect(r.active).toBe(4);
  });
  test('un écran déjà tenu par un autre onglet : on passe à cet onglet, sans doublon', () => {
    expect(tabsFollow(t, B, false)).toEqual({ list: [A, B], active: 1 });
  });
  test('aux flèches (stay) : l’onglet courant défile sur place, sauf vers une session qu’un autre onglet tient', () => {
    expect(tabsFollow(t, C, true)).toEqual({ list: [C, B], active: 0 });
    expect(tabsFollow(t, B, true)).toEqual({ list: [A, B], active: 1 });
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

describe('tabFresh', () => {
  const TODO = ['waiting', 'ask', 'done'];
  test('à traiter, et pas l’état déjà vu : non lu', () => {
    expect(tabFresh('busy:10', 'done', 20, TODO)).toBe(true);
    expect(tabFresh('done:10', 'done', 20, TODO)).toBe(true);    // un autre tour s'est terminé depuis
    expect(tabFresh('done:10', 'ask', 10, TODO)).toBe(true);
    expect(tabFresh(undefined, 'waiting', 5, TODO)).toBe(true);
  });
  test('l’état déjà vu, ou une session qui n’attend rien : lu', () => {
    expect(tabFresh('done:20', 'done', 20, TODO)).toBe(false);
    expect(tabFresh('done:10', 'busy', 30, TODO)).toBe(false);
    expect(tabFresh(undefined, 'idle', 5, TODO)).toBe(false);
  });
});

describe('tabsKeep', () => {
  test('fermer les autres : l’onglet gardé devient l’actif', () => {
    expect(tabsKeep({ list: [A, B, C], active: 0 }, 1, 1)).toEqual({ list: [B], active: 0 });
    expect(tabsKeep({ list: [A, B, C], active: 1 }, 1, 1)).toEqual({ list: [B], active: 0 });
  });
  test('fermer ceux de droite : l’actif reste le même onglet, sinon le dernier gardé', () => {
    expect(tabsKeep({ list: [A, B, C], active: 0 }, 0, 1)).toEqual({ list: [A, B], active: 0 });
    expect(tabsKeep({ list: [A, B, C], active: 2 }, 0, 0)).toEqual({ list: [A], active: 0 });
    expect(tabsKeep({ list: [A, B, C, BOARD], active: 3 }, 0, 1)).toEqual({ list: [A, B], active: 1 });
  });
  test('rien à fermer, ou rangs hors liste : même état', () => {
    const t = { list: [A, B], active: 0 };
    expect(tabsKeep(t, 0, 1)).toBe(t);
    expect(tabsKeep(t, 1, 0)).toBe(t);
    expect(tabsKeep(t, -1, 0)).toBe(t);
    expect(tabsKeep(t, 0, 2)).toBe(t);
  });
});

describe('tabsReopen', () => {
  const t = { list: [A, C], active: 1 };
  test('l’onglet revient à sa place et devient l’actif', () => {
    expect(tabsReopen(t, B, 1)).toEqual({ list: [A, B, C], active: 1 });
    expect(tabsReopen(t, B, 0)).toEqual({ list: [B, A, C], active: 0 });
    expect(t).toEqual({ list: [A, C], active: 1 });
  });
  test('un rang au-delà de la barre, ou inconnu : à la fin', () => {
    expect(tabsReopen(t, B, 9)).toEqual({ list: [A, C, B], active: 2 });
    expect(tabsReopen(t, B, undefined)).toEqual({ list: [A, C, B], active: 2 });
  });
  test('déjà ouvert : on passe à cet onglet, sans doublon', () => {
    expect(tabsReopen(t, A, 1)).toEqual({ list: [A, C], active: 0 });
    expect(tabsReopen(t, C, 0)).toBe(t);
  });
});

describe('tabsStep', () => {
  const t = { list: [A, B, C], active: 0 };
  test('Alt+1…8 : l’onglet de ce rang, rien au-delà du dernier', () => {
    expect(tabsStep(t, 'Digit1')).toBe(0);
    expect(tabsStep(t, 'Digit3')).toBe(2);
    expect(tabsStep(t, 'Digit4')).toBe(-1);
    expect(tabsStep(t, 'Digit8')).toBe(-1);
  });
  test('Alt+9 : le dernier onglet', () => {
    expect(tabsStep(t, 'Digit9')).toBe(2);
    expect(tabsStep({ list: [A], active: 0 }, 'Digit9')).toBe(0);
  });
  test('Page suivante / précédente : le voisin, en boucle', () => {
    expect(tabsStep(t, 'PageDown')).toBe(1);
    expect(tabsStep({ list: [A, B, C], active: 2 }, 'PageDown')).toBe(0);
    expect(tabsStep(t, 'PageUp')).toBe(2);
    expect(tabsStep({ list: [A, B, C], active: 2 }, 'PageUp')).toBe(1);
  });
  test('une autre touche : rien', () => {
    for (const code of ['Digit0', 'KeyW', 'Tab', 'Numpad1', '']) expect(tabsStep(t, code)).toBe(-1);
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
