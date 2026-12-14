// Page : onglets — tabsRead (état gardé par fenêtre), tabsFollow (l'onglet actif suit l'écran), tabsClose, tabsMove,
// tabsPrune, les onglets épinglés (tabsPin, tabsStart, tabsShutAll) et l'historique de chaque onglet (tabsInPlace,
// tabsHistPush, tabsHistGo, tabsHistRead), extraites de app.js et exécutées seules.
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
const tabsStart = extract('tabsStart', 'pins');
const tabsShutAll = extract('tabsShutAll', 't');
const tabsPin = extract('tabsPin', 't, i');
const tabsInPlace = extract('tabsInPlace', 'a, b');
const tabsHistPush = extract('tabsHistPush', 'h, from, to');
const tabsHistGo = extract('tabsHistGo', 'h, cur, way, ok');
const tabsHistList = extract('tabsHistList', 'h, cur, way, ok');
const tabsHistRead = extract('tabsHistRead', 'raw');
const tabsAlone = extract('tabsAlone', 'alive, me, now');
const tabsSeek = extract('tabsSeek', 't, shut, ok, max');

const A = '?sel=aaa', B = '?sel=bbb', C = '?sel=ccc', BOARD = '?view=board';

describe('tabsRead', () => {
  test('rien, ou n’importe quoi : un seul onglet, sur la vue d’ensemble', () => {
    for (const raw of [null, undefined, '', '{pas du json', '42', '[]', '{"list":[]}', '{"list":"x"}', { list: [3, null] }]) expect(tabsRead(raw)).toEqual({ list: [''], active: 0, pins: 0 });
  });
  test('un état gardé est repris tel quel', () => {
    expect(tabsRead(JSON.stringify({ list: [A, '', BOARD], active: 2 }))).toEqual({ list: [A, '', BOARD], active: 2, pins: 0 });
  });
  test('ce qui n’est pas une adresse de la page est écarté, un rang hors liste revient au premier', () => {
    expect(tabsRead({ list: [A, 'https://example.com/', 7, B], active: 3 })).toEqual({ list: [A, B], active: 0, pins: 0 });
    expect(tabsRead({ list: [A, B], active: -1 })).toEqual({ list: [A, B], active: 0, pins: 0 });
    expect(tabsRead({ list: [A, B], active: '1' })).toEqual({ list: [A, B], active: 0, pins: 0 });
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
    expect(tabsFollow(t, C, false)).toEqual({ list: [A, C, B], active: 1, pins: 0 });
    expect(tabsFollow(t, BOARD, false)).toEqual({ list: [A, BOARD, B], active: 1, pins: 0 });
    expect(tabsFollow(t, '', false)).toEqual({ list: [A, '', B], active: 1, pins: 0 });
    expect(tabsFollow({ list: [BOARD], active: 0 }, A, false)).toEqual({ list: [BOARD, A], active: 1, pins: 0 });
    expect(t).toEqual({ list: [A, B], active: 0 });   // l'état reçu n'est pas modifié
  });
  test('depuis la vue d’ensemble ou un formulaire, l’onglet actif prend l’écran sur place', () => {
    expect(tabsFollow({ list: ['', B], active: 0 }, C, false)).toEqual({ list: [C, B], active: 0, pins: 0 });
    expect(tabsFollow({ list: ['?view=new', B], active: 0 }, C, false)).toEqual({ list: [C, B], active: 0, pins: 0 });
    expect(tabsFollow({ list: ['?view=bc'], active: 0 }, BOARD, false)).toEqual({ list: [BOARD], active: 0, pins: 0 });
  });
  test('un formulaire s’ouvre sur place, et se referme sur l’écran d’où il vient', () => {
    const form = tabsFollow(t, '?view=new', false);
    expect(form).toEqual({ list: ['?view=new', B], active: 0, pins: 0 });
    expect(tabsFollow(form, A, false)).toEqual({ ...t, pins: 0 });
    expect(tabsFollow(t, '?view=bc', false)).toEqual({ list: ['?view=bc', B], active: 0, pins: 0 });
  });
  test('le même écran sous une autre adresse reste dans son onglet', () => {
    expect(tabsFollow({ list: ['?view=find&q=a', B], active: 0 }, '?view=find&q=ab', false)).toEqual({ list: ['?view=find&q=ab', B], active: 0, pins: 0 });
    expect(tabsFollow({ list: ['?view=config'], active: 0 }, '?view=config&tab=claude', false)).toEqual({ list: ['?view=config&tab=claude'], active: 0, pins: 0 });
  });
  test('barre pleine (30 onglets) : l’onglet actif prend l’écran sur place', () => {
    const list = Array.from({ length: 30 }, (_, i) => '?sel=s' + i);
    const r = tabsFollow({ list, active: 4 }, C, false);
    expect(r.list).toHaveLength(30);
    expect(r.list[4]).toBe(C);
    expect(r.active).toBe(4);
  });
  test('un écran déjà tenu par un autre onglet : on passe à cet onglet, sans doublon', () => {
    expect(tabsFollow(t, B, false)).toEqual({ list: [A, B], active: 1, pins: 0 });
  });
  test('aux flèches (stay) : l’onglet courant défile sur place, sauf vers une session qu’un autre onglet tient', () => {
    expect(tabsFollow(t, C, true)).toEqual({ list: [C, B], active: 0, pins: 0 });
    expect(tabsFollow(t, B, true)).toEqual({ list: [A, B], active: 1, pins: 0 });
  });
});

describe('tabsClose', () => {
  test('l’onglet actif fermé laisse la place à son voisin de droite, sinon de gauche', () => {
    expect(tabsClose({ list: [A, B, C], active: 1 }, 1)).toEqual({ list: [A, C], active: 1, pins: 0 });
    expect(tabsClose({ list: [A, B, C], active: 2 }, 2)).toEqual({ list: [A, B], active: 1, pins: 0 });
  });
  test('un autre onglet fermé : l’actif reste le même onglet', () => {
    expect(tabsClose({ list: [A, B, C], active: 2 }, 0)).toEqual({ list: [B, C], active: 1, pins: 0 });
    expect(tabsClose({ list: [A, B, C], active: 0 }, 2)).toEqual({ list: [A, B], active: 0, pins: 0 });
  });
  test('le dernier onglet redevient la vue d’ensemble', () => {
    expect(tabsClose({ list: [A], active: 0 }, 0)).toEqual({ list: [''], active: 0, pins: 0 });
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
    expect(tabsMove({ list: [A, B, C], active: 0 }, 0, 2)).toEqual({ list: [B, C, A], active: 2, pins: 0 });
    expect(tabsMove({ list: [A, B, C], active: 1 }, 0, 2)).toEqual({ list: [B, C, A], active: 0, pins: 0 });
    expect(tabsMove({ list: [A, B, C], active: 1 }, 2, 0)).toEqual({ list: [C, A, B], active: 2, pins: 0 });
    expect(tabsMove({ list: [A, B, C], active: 2 }, 0, 1)).toEqual({ list: [B, A, C], active: 2, pins: 0 });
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
    expect(tabsKeep({ list: [A, B, C], active: 0 }, 1, 1)).toEqual({ list: [B], active: 0, pins: 0 });
    expect(tabsKeep({ list: [A, B, C], active: 1 }, 1, 1)).toEqual({ list: [B], active: 0, pins: 0 });
  });
  test('fermer ceux de droite : l’actif reste le même onglet, sinon le dernier gardé', () => {
    expect(tabsKeep({ list: [A, B, C], active: 0 }, 0, 1)).toEqual({ list: [A, B], active: 0, pins: 0 });
    expect(tabsKeep({ list: [A, B, C], active: 2 }, 0, 0)).toEqual({ list: [A], active: 0, pins: 0 });
    expect(tabsKeep({ list: [A, B, C, BOARD], active: 3 }, 0, 1)).toEqual({ list: [A, B], active: 1, pins: 0 });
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
    expect(tabsReopen(t, B, 1)).toEqual({ list: [A, B, C], active: 1, pins: 0 });
    expect(tabsReopen(t, B, 0)).toEqual({ list: [B, A, C], active: 0, pins: 0 });
    expect(t).toEqual({ list: [A, C], active: 1 });
  });
  test('un rang au-delà de la barre, ou inconnu : à la fin', () => {
    expect(tabsReopen(t, B, 9)).toEqual({ list: [A, C, B], active: 2, pins: 0 });
    expect(tabsReopen(t, B, undefined)).toEqual({ list: [A, C, B], active: 2, pins: 0 });
  });
  test('déjà ouvert : on passe à cet onglet, sans doublon', () => {
    expect(tabsReopen(t, A, 1)).toEqual({ list: [A, C], active: 0, pins: 0 });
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
    expect(tabsPrune({ list: [B, A, B, C], active: 3 }, gone)).toEqual({ list: [A, C], active: 1, pins: 0 });
    expect(tabsPrune({ list: [A, B, C], active: 0 }, gone)).toEqual({ list: [A, C], active: 0, pins: 0 });
  });
  test('jamais l’onglet actif, même disparu', () => {
    const t = { list: [A, B], active: 1 };
    expect(tabsPrune(t, gone)).toBe(t);
  });
});

describe('onglets épinglés', () => {
  const t = { list: [A, B, C, BOARD], active: 2, pins: 1 };
  test('tabsRead : le nombre d’épinglés est repris, borné à la barre', () => {
    expect(tabsRead({ list: [A, B], active: 1, pins: 1 })).toEqual({ list: [A, B], active: 1, pins: 1 });
    expect(tabsRead({ list: [A, B], active: 1, pins: 7 }).pins).toBe(2);
    for (const pins of [-1, '1', null, 1.5]) expect(tabsRead({ list: [A, B], active: 1, pins }).pins).toBe(0);
  });
  test('tabsPin : épingler range l’onglet à la suite des épinglés, l’actif reste le même onglet', () => {
    expect(tabsPin(t, 3)).toEqual({ list: [A, BOARD, B, C], active: 3, pins: 2 });
    expect(tabsPin(t, 2)).toEqual({ list: [A, C, B, BOARD], active: 1, pins: 2 });
    expect(tabsPin(t, 1)).toEqual({ list: [A, B, C, BOARD], active: 2, pins: 2 });
  });
  test('tabsPin : désépingler en fait le premier des autres', () => {
    expect(tabsPin(t, 0)).toEqual({ list: [A, B, C, BOARD], active: 2, pins: 0 });
    expect(tabsPin({ list: [A, B, C], active: 0, pins: 2 }, 0)).toEqual({ list: [B, A, C], active: 1, pins: 1 });
    expect(tabsPin(t, 9)).toBe(t);
  });
  test('tabsFollow : un onglet épinglé garde son écran, le nouvel onglet s’ouvre après les épinglés', () => {
    const p = { list: [A, B, C], active: 0, pins: 2 };
    expect(tabsFollow(p, BOARD, false)).toEqual({ list: [A, B, BOARD, C], active: 2, pins: 2 });
    expect(tabsFollow(p, BOARD, true)).toEqual({ list: [A, B, BOARD, C], active: 2, pins: 2 });   // aux flèches aussi
    expect(tabsFollow({ list: ['', B], active: 0, pins: 1 }, A, false)).toEqual({ list: ['', A, B], active: 1, pins: 1 });   // vue d'ensemble épinglée
    expect(tabsFollow(p, C, false)).toEqual({ list: [A, B, C], active: 2, pins: 2 });
  });
  test('tabsFollow : épinglé, un formulaire ou le même écran restent sur place', () => {
    expect(tabsFollow({ list: [A, B], active: 0, pins: 1 }, '?view=new', false)).toEqual({ list: ['?view=new', B], active: 0, pins: 1 });
    expect(tabsFollow({ list: ['?view=find&q=a', B], active: 0, pins: 1 }, '?view=find&q=ab', false)).toEqual({ list: ['?view=find&q=ab', B], active: 0, pins: 1 });
  });
  test('tabsClose : fermer un épinglé en retire un du compte', () => {
    expect(tabsClose(t, 0)).toEqual({ list: [B, C, BOARD], active: 1, pins: 0 });
    expect(tabsClose(t, 3)).toEqual({ list: [A, B, C], active: 2, pins: 1 });
    expect(tabsClose({ list: [A], active: 0, pins: 1 }, 0)).toEqual({ list: [''], active: 0, pins: 0 });
    expect(tabsClose({ list: [''], active: 0, pins: 1 }, 0)).toEqual({ list: [''], active: 0, pins: 0 });
  });
  test('tabsKeep : « fermer les autres » et « à droite » épargnent les épinglés', () => {
    expect(tabsKeep(t, 2, 2)).toEqual({ list: [A, C], active: 1, pins: 1 });
    expect(tabsKeep(t, 3, 3)).toEqual({ list: [A, BOARD], active: 1, pins: 1 });
    expect(tabsKeep(t, 0, 1)).toEqual({ list: [A, B], active: 1, pins: 1 });
    const p = { list: [A, B, C], active: 2, pins: 2 };
    expect(tabsKeep(p, 2, 2)).toBe(p);
    expect(tabsKeep(p, 0, 0)).toEqual({ list: [A, B], active: 0, pins: 2 });
  });
  test('tabsShutAll : il reste les épinglés, sinon la vue d’ensemble', () => {
    expect(tabsShutAll(t)).toEqual({ list: [A], active: 0, pins: 1 });
    expect(tabsShutAll({ list: [A, B, C], active: 0, pins: 2 })).toEqual({ list: [A, B], active: 0, pins: 2 });
    expect(tabsShutAll({ list: [A, B, C], active: 2, pins: 2 })).toEqual({ list: [A, B], active: 1, pins: 2 });
    expect(tabsShutAll({ list: [A, B], active: 1, pins: 0 })).toEqual({ list: [''], active: 0, pins: 0 });
    const only = { list: [''], active: 0, pins: 0 }, all = { list: [A, B], active: 0, pins: 2 };
    expect(tabsShutAll(only)).toBe(only);
    expect(tabsShutAll(all)).toBe(all);
  });
  test('tabsMove : un épinglé reste parmi les épinglés, un autre après eux', () => {
    const p = { list: [A, B, C, BOARD], active: 0, pins: 2 };
    expect(tabsMove(p, 0, 3)).toEqual({ list: [B, A, C, BOARD], active: 1, pins: 2 });
    expect(tabsMove(p, 3, 0)).toEqual({ list: [A, B, BOARD, C], active: 0, pins: 2 });
    expect(tabsMove(p, 2, 0)).toBe(p);
    expect(tabsMove(p, 1, 2)).toBe(p);
  });
  test('tabsReopen : l’onglet rouvert revient après les épinglés', () => {
    expect(tabsReopen({ list: [A, C], active: 1, pins: 2 }, B, 0)).toEqual({ list: [A, C, B], active: 2, pins: 2 });
  });
  test('tabsPrune : un épinglé disparu sort du compte', () => {
    expect(tabsPrune({ list: [B, A, C], active: 2, pins: 2 }, (u: string) => u === B)).toEqual({ list: [A, C], active: 1, pins: 1 });
  });
  test('tabsStart : une fenêtre neuve reprend les épinglés, puis la vue d’ensemble, affichée', () => {
    expect(tabsStart([A, BOARD])).toEqual({ list: [A, BOARD, ''], active: 2, pins: 2 });
    expect(tabsStart([A, '', A])).toEqual({ list: [A, ''], active: 1, pins: 2 });
    for (const raw of [[], null, 'x', {}]) expect(tabsStart(raw)).toEqual({ list: [''], active: 0, pins: 0 });
    expect(tabsRead(tabsStart([A, 7, 'https://example.com/']))).toEqual({ list: [A, ''], active: 1, pins: 1 });
  });
});

describe('historique de chaque onglet', () => {
  const ok = () => true;
  test('tabsInPlace : seul l’onglet actif a changé d’adresse', () => {
    expect(tabsInPlace({ list: [A, B], active: 0 }, { list: [C, B], active: 0 })).toBe(true);
    expect(tabsInPlace({ list: [A, B], active: 0 }, { list: [A, B], active: 1 })).toBe(false);      // changement d'onglet
    expect(tabsInPlace({ list: [A, B], active: 0 }, { list: [A, C, B], active: 1 })).toBe(false);   // nouvel onglet
    expect(tabsInPlace({ list: [A, B], active: 0 }, { list: [B], active: 0 })).toBe(false);         // fermeture
    expect(tabsInPlace({ list: [A, B], active: 0 }, { list: [B, A], active: 1 })).toBe(false);      // déplacement
    expect(tabsInPlace({ list: [A, B], active: 0 }, { list: [A, B], active: 0 })).toBe(false);
  });
  test('tabsHistPush : l’écran quitté s’empile, ce qui suivait est oublié', () => {
    expect(tabsHistPush(undefined, '', A)).toEqual({ b: [''], f: [] });
    expect(tabsHistPush({ b: [''], f: [C] }, A, B)).toEqual({ b: ['', A], f: [] });
  });
  test('tabsHistPush : le même écran sous une autre adresse remplace', () => {
    const h = { b: [A], f: [] };
    expect(tabsHistPush(h, '?view=find&q=a', '?view=find&q=ab')).toEqual(h);
    expect(tabsHistPush(h, '?view=config', '?view=config&tab=claude')).toEqual(h);
  });
  test('tabsHistPush : revenir à l’écran juste d’avant recule au lieu d’empiler', () => {
    expect(tabsHistPush({ b: ['', A], f: [] }, '?view=new', A)).toEqual({ b: [''], f: ['?view=new'] });
  });
  test('tabsHistPush : au plus 50 écrans', () => {
    const b = Array.from({ length: 50 }, (_, i) => '?sel=s' + i);
    const r = tabsHistPush({ b, f: [] }, A, B);
    expect(r.b).toHaveLength(50);
    expect(r.b[49]).toBe(A);
    expect(r.b[0]).toBe('?sel=s1');
  });
  test('tabsHistGo : reculer puis avancer rend le même écran', () => {
    const back = tabsHistGo({ b: ['', A], f: [] }, B, -1, ok);
    expect(back).toEqual({ url: A, h: { b: [''], f: [B] } });
    expect(tabsHistGo(back.h, A, 1, ok)).toEqual({ url: B, h: { b: ['', A], f: [] } });
  });
  test('tabsHistGo : rien à parcourir', () => {
    expect(tabsHistGo(undefined, A, -1, ok)).toBeNull();
    expect(tabsHistGo({ b: [A], f: [] }, B, 1, ok)).toBeNull();
    expect(tabsHistGo({ b: [A], f: [] }, B, -1, () => false)).toBeNull();
  });
  test('tabsHistGo : les écrans refusés sont sautés et oubliés, l’historique reçu n’est pas modifié', () => {
    const h = { b: ['', A, C], f: [] };
    expect(tabsHistGo(h, B, -1, (u: string) => u !== C)).toEqual({ url: A, h: { b: [''], f: [B] } });
    expect(h).toEqual({ b: ['', A, C], f: [] });
  });
  test('tabsHistRead : ce qui n’est pas un historique est écarté', () => {
    expect(tabsHistRead(JSON.stringify([[A, { b: ['', B], f: [] }]]))).toEqual([[A, { b: ['', B], f: [] }]]);
    expect(tabsHistRead([[A, { b: ['https://example.com/', 3, B], f: 'x' }], [B, { b: [], f: [] }], [7, {}], 'x', [C, null]])).toEqual([[A, { b: [B], f: [] }]]);
    for (const raw of [null, undefined, '{pas du json', '{}', 42, [[A, undefined]]]) expect(tabsHistRead(raw)).toEqual([]);
  });
});

describe('tabsAlone : une fenêtre neuve reprend les onglets si elle est la seule', () => {
  const now = 1_000_000_000;
  test('aucune autre fenêtre, ou seulement elle-même : seule', () => {
    for (const alive of [{}, null, undefined, 'x', { moi: now }]) expect(tabsAlone(alive, 'moi', now)).toBe(true);
  });
  test('une autre fenêtre a donné signe de vie il y a moins de 90 s : pas seule', () => {
    expect(tabsAlone({ autre: now - 20_000 }, 'moi', now)).toBe(false);
    expect(tabsAlone({ moi: now, autre: now - 89_000 }, 'moi', now)).toBe(false);
  });
  test('un signe de vie trop ancien, ou illisible, ne compte pas', () => {
    expect(tabsAlone({ autre: now - 91_000 }, 'moi', now)).toBe(true);
    expect(tabsAlone({ autre: 'hier', encore: null }, 'moi', now)).toBe(true);
  });
});

describe('tabsSeek : ce que liste la recherche d’onglets', () => {
  const t = { list: ['?view=board', '?sel=a', '?sel=b'], active: 1, pins: 1 };
  test('les onglets de la barre dans leur ordre, avec leur rang, l’épinglé et l’affiché', () => {
    expect(tabsSeek(t, [], () => true, 10)).toEqual([
      { type: 'tab', u: '?view=board', at: 0, pin: true, on: false },
      { type: 'tab', u: '?sel=a', at: 1, pin: false, on: true },
      { type: 'tab', u: '?sel=b', at: 2, pin: false, on: false },
    ]);
  });
  test('puis les fermés, du plus récent au plus ancien, sans doublon ni onglet déjà rouvert', () => {
    const shut = [{ u: '?sel=c', at: 1 }, { u: '?sel=a', at: 1 }, { u: '?sel=d', at: 2 }, { u: '?sel=c', at: 3 }];
    expect(tabsSeek(t, shut, () => true, 10).slice(3)).toEqual([{ type: 'shut', u: '?sel=c' }, { type: 'shut', u: '?sel=d' }]);
  });
  test('un fermé qui ne peut pas revenir (session disparue) n’est pas listé ; pas plus de max fermés', () => {
    const shut = [{ u: '?sel=c' }, { u: '?sel=d' }, { u: '?sel=e' }, null, { u: 3 }];
    expect(tabsSeek(t, shut, (u: string) => u !== '?sel=d', 10).slice(3).map((x: { u: string }) => x.u)).toEqual(['?sel=e', '?sel=c']);
    expect(tabsSeek(t, shut, () => true, 1).slice(3).map((x: { u: string }) => x.u)).toEqual(['?sel=e']);
  });
});

describe('tabsHistList : ce que liste le menu d’historique de ← →', () => {
  const h = { b: ['?view=board', '?sel=a', '?sel=b'], f: ['?sel=c', '?view=points'] };
  test('en arrière du plus récent au plus ancien, en avant dans l’ordre', () => {
    expect(tabsHistList(h, '?sel=x', -1, () => true)).toEqual(['?sel=b', '?sel=a', '?view=board']);
    expect(tabsHistList(h, '?sel=x', 1, () => true)).toEqual(['?sel=c', '?view=points']);
  });
  test('les écrans refusés, l’écran courant et les doublons voisins sont sautés, comme pas à pas', () => {
    const hh = { b: ['?view=board', '?sel=a', '?sel=a', '?sel=gone', '?sel=x'], f: [] };
    const ok = (u: string) => u !== '?sel=gone';
    const list = tabsHistList(hh, '?sel=x', -1, ok);
    expect(list).toEqual(['?sel=a', '?view=board']);
    let cur = '?sel=x', cursor: unknown = hh; const walked: string[] = [];
    for (;;) { const g = tabsHistGo(cursor, cur, -1, ok); if (!g) break; walked.push(g.url); cur = g.url; cursor = g.h; }
    expect(walked).toEqual(list);
  });
  test('sans historique : rien', () => {
    expect(tabsHistList(undefined, '?sel=x', -1, () => true)).toEqual([]);
    expect(tabsHistList({ b: [], f: [] }, '', 1, () => true)).toEqual([]);
  });
});

const tabsCloseMany = extract('tabsCloseMany', 't, idxs');
const tabsMoveMany = extract('tabsMoveMany', 't, idxs, to');
const tabsGroupFix = extract('tabsGroupFix', 'list, pins, g');
const tabsGroupAt = extract('tabsGroupAt', 'list, of, a, b, mine');
const tabsGroupsRead = extract('tabsGroupsRead', 'raw');
const D = '?sel=ddd', E = '?sel=eee';

describe('tabsCloseMany : fermer les onglets sélectionnés', () => {
  test('les onglets fermés partent, l’actif reste le même onglet', () => {
    expect(tabsCloseMany({ list: [A, B, C, D], active: 3, pins: 0 }, [0, 2])).toEqual({ list: [B, D], active: 1, pins: 0 });
  });
  test('l’actif fermé laisse la place au plus proche restant, à droite d’abord', () => {
    expect(tabsCloseMany({ list: [A, B, C, D], active: 1, pins: 0 }, [1, 2])).toEqual({ list: [A, D], active: 1, pins: 0 });
    expect(tabsCloseMany({ list: [A, B, C, D], active: 3, pins: 0 }, [2, 3])).toEqual({ list: [A, B], active: 1, pins: 0 });
  });
  test('tout fermé : la vue d’ensemble ; les épinglés fermés ne comptent plus', () => {
    expect(tabsCloseMany({ list: [A, B], active: 0, pins: 1 }, [0, 1])).toEqual({ list: [''], active: 0, pins: 0 });
    expect(tabsCloseMany({ list: [A, B, C], active: 2, pins: 2 }, [0])).toEqual({ list: [B, C], active: 1, pins: 1 });
  });
  test('rien à fermer : le même état', () => {
    const t = { list: [A, B], active: 0, pins: 0 }, o = { list: [''], active: 0, pins: 0 };
    expect(tabsCloseMany(t, [])).toBe(t); expect(tabsCloseMany(t, [7, -1])).toBe(t); expect(tabsCloseMany(o, [0])).toBe(o);
  });
});

describe('tabsMoveMany : déplacer plusieurs onglets d’un bloc', () => {
  test('vers la droite : après l’onglet visé, dans leur ordre', () => {
    expect(tabsMoveMany({ list: [A, B, C, D, E], active: 0, pins: 0 }, [0, 2], 3)).toEqual({ list: [B, D, A, C, E], active: 2, pins: 0 });
  });
  test('vers la gauche : avant l’onglet visé', () => {
    expect(tabsMoveMany({ list: [A, B, C, D, E], active: 4, pins: 0 }, [2, 4], 0)).toEqual({ list: [C, E, A, B, D], active: 1, pins: 0 });
  });
  test('lâchés sur l’un d’eux : ils se rassemblent là où il est', () => {
    expect(tabsMoveMany({ list: [A, B, C, D, E], active: 1, pins: 0 }, [0, 2, 4], 2)).toEqual({ list: [B, A, C, E, D], active: 0, pins: 0 });
  });
  test('les épinglés ne bougent pas, et le bloc reste après eux', () => {
    expect(tabsMoveMany({ list: [A, B, C, D], active: 0, pins: 1 }, [0, 3], 0)).toEqual({ list: [A, D, B, C], active: 0, pins: 1 });
  });
  test('rien ne bouge : le même état', () => {
    const t = { list: [A, B, C], active: 0, pins: 0 };
    expect(tabsMoveMany(t, [0, 1], 1)).toBe(t); expect(tabsMoveMany(t, [], 2)).toBe(t); expect(tabsMoveMany(t, [0], 9)).toBe(t);
  });
});

describe('groupes d’onglets', () => {
  const defs = [{ id: 'g1', name: 'Factures', color: 'blue', shut: false }, { id: 'g2', name: '', color: 'red', shut: true }];
  test('tabsGroupFix garde les groupes d’onglets voisins', () => {
    const g = { defs, of: { [A]: 'g1', [B]: 'g1', [D]: 'g2' } };
    expect(tabsGroupFix([A, B, C, D], 0, g)).toEqual(g);
  });
  test('un onglet séparé du début de son groupe en sort', () => {
    expect(tabsGroupFix([A, C, B], 0, { defs, of: { [A]: 'g1', [B]: 'g1' } }).of).toEqual({ [A]: 'g1' });
  });
  test('un onglet épinglé, disparu ou d’un groupe inconnu n’est d’aucun groupe ; un groupe vide disparaît', () => {
    const g = tabsGroupFix([A, B, C], 1, { defs, of: { [A]: 'g1', [B]: 'g1', [C]: 'zz', [D]: 'g2' } });
    expect(g.of).toEqual({ [B]: 'g1' }); expect(g.defs.map((d: any) => d.id)).toEqual(['g1']);
  });
  test('tabsGroupAt : entre deux onglets du même groupe, on y entre', () => {
    expect(tabsGroupAt([A, C, B], { [A]: 'g1', [B]: 'g1' }, 1, 1, '')).toBe('g1');
    expect(tabsGroupAt([A, C, D, B], { [A]: 'g1', [B]: 'g1' }, 1, 2, '')).toBe('g1');
  });
  test('tabsGroupAt : au bord de son groupe on y reste, plus loin on en sort', () => {
    expect(tabsGroupAt([A, B, C], { [A]: 'g1', [B]: 'g1', [C]: 'g1' }, 2, 2, 'g1')).toBe('g1');
    expect(tabsGroupAt([A, D, C], { [A]: 'g1', [C]: 'g1' }, 2, 2, 'g1')).toBe('');
    expect(tabsGroupAt([A, C], { [A]: 'g1' }, 1, 1, '')).toBe('');   // au bord d'un groupe qui n'est pas le sien : dehors
    expect(tabsGroupAt([A, C, B], { [A]: 'g1', [B]: 'g2' }, 1, 1, '')).toBe('');
  });
  test('tabsGroupAt : un onglet ouvert contre celui d’où il vient entre dans son groupe', () => {
    expect(tabsGroupAt([A, C, B], { [A]: 'g1' }, 1, 1, 'g1')).toBe('g1');
  });
  test('tabsGroupsRead : rien, ou n’importe quoi : aucun groupe', () => {
    for (const raw of [null, undefined, '', '{pas du json', '42', '[]', { defs: 'x' }, { defs: [null, { id: 3 }, { id: 'A B' }] }]) expect(tabsGroupsRead(raw)).toEqual({ defs: [], of: {} });
  });
  test('tabsGroupsRead : ce qui est gardé est repris, le reste écarté', () => {
    const raw = JSON.stringify({ defs: [{ id: 'g1', name: 'Factures', color: 'blue', shut: true }, { id: 'g1', name: 'double' }, { id: 'g2', name: 7, color: 'mauve' }], of: { [A]: 'g1', [B]: 'zz', 'http://example.com': 'g1', [C]: 'g2' } });
    expect(tabsGroupsRead(raw)).toEqual({ defs: [{ id: 'g1', name: 'Factures', color: 'blue', shut: true }, { id: 'g2', name: '', color: 'grey', shut: false }], of: { [A]: 'g1', [C]: 'g2' } });
  });
});
