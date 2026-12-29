// Page : points restés ouverts d'une session (pointsOf, pointLine, pointPick, pointsPill : PURES, extraites de app.js
// et exécutées seules) — la ligne d'un point, « Reprendre » qui recopie un point dans la zone de réponse sans rien
// envoyer, et la pastille de la ligne, qui compte ensemble les points ouverts et les points d'attention pas encore vus.
import { describe, expect, test } from 'vitest';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
function extract(name: string, sig: string): (...a: unknown[]) => any {
  const m = new RegExp(`\\nfunction ${name}\\(${sig}\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js);
  if (!m) throw new Error(`${name} introuvable dans la page`);
  return new Function('T', `${m[0]}; return ${name};`)((fr: string) => fr) as (...a: unknown[]) => any;
}
const pointsOf = extract('pointsOf', 'it');
const pointLine = extract('pointLine', 'p');
const pointPick = extract('pointPick', 'v, p');
const pointAwait = extract('pointAwait', 'p');
const pointTone = extract('pointTone', 'p');
const pointAge = extract('pointAge', 'ms');
const pointsStep = extract('pointsStep', 'ids, cur, at, move');
// pointAwaitParts appelle pointAwait : les deux sont découpées ensemble.
const pointAwaitParts = (() => {
  const src = [['pointAwait', 'p'], ['pointAwaitParts', 'p']].map(([name, sig]) => {
    const m = new RegExp(`\\nfunction ${name}\\(${sig}\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js); if (!m) throw new Error(`${name} introuvable dans la page`); return m[0];
  }).join(';');
  return new Function('T', `${src}; return pointAwaitParts;`)((fr: string) => fr) as (p: unknown) => { done: boolean; text: string }[];
})();
const pill = new RegExp('\\nfunction pointsPill\\(open, caveats\\) \\{[\\s\\S]*?\\n\\}\\n').exec(js);
if (!pill) throw new Error('pointsPill introuvable dans la page');
const pointsPill = new Function('T', 'pointLine', `${pill[0]}; return pointsPill;`)((fr: string) => fr, pointLine) as (open: unknown, caveats: unknown) => { level: string; text: string; tip: string } | null;
const note = (text: string, o: Record<string, unknown> = {}) => ({ id: '1', kind: 'note', text, ack: null, ...o });
const stateHit = extract('stateHit', 'it, st');
// Le tri de l'écran : ces fonctions appellent pointTone, découpées avec elle.
const sort = (() => {
  const names: [string, string][] = [['pointTone', 'p'], ['pointsMerge', 'points'], ['pointsOrder', 'points'], ['pointsMix', 'caveats, points'], ['pointsTabs', 'rows'], ['pointsShown', 'r, tab'], ['pointsMatch', 'r, q'], ['pointsFlat', 'shown, by']];
  const src = names.map(([name, sig]) => { const m = new RegExp(`\\nfunction ${name}\\(${sig}\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js); if (!m) throw new Error(`${name} introuvable dans la page`); return m[0]; }).join(';');
  return new Function('T', `${src}; return { pointsMerge, pointsOrder, pointsMix, pointsTabs, pointsShown, pointsMatch, pointsFlat };`)((fr: string) => fr) as Record<string, (...a: any[]) => any>;
})();
// pointsBoard appelle pointsOf et pointsMerge (qui appelle pointTone) : découpées ensemble.
const pointsBoard = (() => {
  const src = [['pointsOf', 'it'], ['pointTone', 'p'], ['pointsMerge', 'points'], ['pointsBoard', 'items, closed, caveatsOf']].map(([name, sig]) => {
    const m = new RegExp(`\\nfunction ${name}\\(${sig}\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js); if (!m) throw new Error(`${name} introuvable dans la page`); return m[0];
  }).join(';');
  return new Function(`${src}; return pointsBoard;`)() as (items: unknown, closed?: unknown, caveatsOf?: (it: { key: string }) => unknown[]) => { rows: { key: string; kind: string; title: string; points: unknown[]; caveats: unknown[] }[]; total: number; open: number; caveats: number; waiting: number; closed: number };
})();

const P1 = { id: 'a', text: 'Re-vérifier la fiche 111111111', wait: '', since: 1 };
const P2 = { id: 'b', text: 'Relancer la carte 10297', wait: 'fin du ticket HD-111111', since: 2 };

describe('points restés ouverts — page', () => {
  test('les points d\'un élément : rien sans liste, les entrées mal formées ignorées', () => {
    expect(pointsOf(null)).toEqual([]);
    expect(pointsOf({})).toEqual([]);
    expect(pointsOf({ points: 'x' })).toEqual([]);
    expect(pointsOf({ points: [P1, null, { id: 'c' }, P2] })).toEqual([P1, P2]);
  });
  test('parmi les points de la session, seuls ceux restés ouverts : ni les points déclarés, ni ce qui est déjà vu', () => {
    expect(pointsOf({ points: [P1, { id: 'n', kind: 'note', text: 'une limite' }, { id: 'd', kind: 'default', text: 'option A', state: 'confirmed' }, { ...P2, kind: 'todo' }] })).toEqual([P1, { ...P2, kind: 'todo' }]);
  });
  test('la pastille compte les points ouverts, et ne dit rien quand il n\'y en a pas', () => {
    for (const [o, c] of [[[], []], [null, null], [undefined, [note('vu', { ack: { at: 1, how: 'seen' } })]], [[], [null, { id: '9' }]]]) expect(pointsPill(o, c)).toBeNull();
    expect(pointsPill([P1], [])).toMatchObject({ level: 'todo', text: '📌 1 point' });
    expect(pointsPill([P1, P2], null)).toMatchObject({ level: 'todo', text: '📌 2 points' });
  });
  test('un point d\'attention pas encore vu compte avec eux, et change l\'icône', () => {
    expect(pointsPill([], [note('une limite')])).toMatchObject({ level: 'pending', text: '⚠ 1 point' });
    expect(pointsPill([P1, P2], [note('une limite'), note('déjà vu', { ack: { at: 1, how: 'seen' } })])).toMatchObject({ level: 'pending', text: '⚠ 3 points' });
  });
  test('un choix par défaut à confirmer pèse plus ; confirmé, il ne compte plus', () => {
    expect(pointsPill([P1], [note('option A', { kind: 'default' })])).toMatchObject({ level: 'ko', text: '⚠ 2 points' });
    expect(pointsPill([P1], [note('option A', { kind: 'default', ack: { at: 1, how: 'confirmed' } })])).toMatchObject({ level: 'todo', text: '📌 1 point' });
  });
  test('l\'infobulle dit chaque point avec sa nature, ce qui est à lire d\'abord', () => {
    expect(pointsPill([P2], [note('une limite'), note('option A', { kind: 'default' })])!.tip)
      .toBe('À savoir : une limite\nChoix par défaut : option A\nÀ reprendre : Relancer la carte 10297 — attend : fin du ticket HD-111111');
  });
  test('la ligne d\'un point dit ce qu\'il attend', () => {
    expect(pointLine(P1)).toBe('Re-vérifier la fiche 111111111');
    expect(pointLine(P2)).toBe('Relancer la carte 10297 — attend : fin du ticket HD-111111');
  });
  test('la pastille d’une ligne : prêt quand ce qu’il attendait est arrivé, en attente tant qu’il attend, à reprendre sinon', () => {
    expect(pointTone(P1)).toBe('todo');
    expect(pointTone(P2)).toBe('wait');
    expect(pointTone({ ...P2, awaits: { ref: 'HD-111111', status: 'En cours', done: false, at: 1 } })).toBe('wait');
    expect(pointTone({ ...P2, awaits: { ref: 'HD-111111', status: 'Résolu', done: true, at: 1 } })).toBe('ready');
    expect(pointTone(null)).toBe('todo');
  });
  test('l’âge d’un point tient dans une colonne ; une semaine ou plus : ancien', () => {
    const min = 60000, h = 60 * min, d = 24 * h;
    expect(pointAge(0)).toEqual({ text: '0 min', old: false });
    expect(pointAge(-5)).toEqual({ text: '0 min', old: false });
    expect(pointAge(59 * min)).toEqual({ text: '59 min', old: false });
    expect(pointAge(3 * h + 7 * min)).toEqual({ text: '3 h', old: false });
    expect(pointAge(47 * h)).toEqual({ text: '47 h', old: false });
    expect(pointAge(2 * d)).toEqual({ text: '2 j', old: false });
    expect(pointAge(7 * d)).toEqual({ text: '7 j', old: true });
    expect(pointAge(undefined)).toEqual({ text: '0 min', old: false });
  });
  test('le ticket qu’un point attend : sa référence et son état, marqué quand il est fini', () => {
    expect(pointAwait(P1)).toBeNull();
    expect(pointAwait({ ...P2, awaits: { ref: '', status: 'x', done: false, at: 1 } })).toBeNull();
    expect(pointAwait({ ...P2, awaits: { ref: 'HD-111111', status: 'En cours', done: false, at: 1 } })).toEqual({ done: false, text: 'HD-111111 : En cours' });
    expect(pointAwait({ ...P2, awaits: { ref: 'HD-111111', status: '', done: false, at: null } })).toEqual({ done: false, text: 'HD-111111 : état pas encore lu' });
    expect(pointAwait({ ...P2, awaits: { ref: 'HD-111111', status: 'Résolu', done: true, at: 1 } })).toEqual({ done: true, text: '✓ HD-111111 : Résolu — à reprendre' });
  });
  test('un point qui attend plusieurs pull requests : chacune avec son état, à reprendre quand toutes sont prêtes', () => {
    expect(pointAwaitParts(P1)).toEqual([]);
    expect(pointAwaitParts({ ...P2, awaits: { ref: 'PR #42', status: 'ouverte', done: false, at: null } })).toEqual([{ done: false, text: 'PR #42 : ouverte' }]);
    const two = { ref: 'PR #42, #43', status: '1 sur 2 mergées', done: false, at: null, parts: [{ ref: 'PR #42', status: 'mergée', done: true }, { ref: 'PR #43', status: '', done: false }] };
    expect(pointAwaitParts({ ...P2, awaits: two })).toEqual([{ done: true, text: '✓ PR #42 : mergée' }, { done: false, text: 'PR #43 : état pas encore lu' }]);
    const all = { ...two, status: 'toutes mergées', done: true, parts: [{ ref: 'PR #42', status: 'mergée', done: true }, { ref: 'PR #43', status: 'mergée', done: true }] };
    expect(pointAwaitParts({ ...P2, awaits: all })).toEqual([{ done: true, text: '✓ PR #42 : mergée' }, { done: true, text: '✓ PR #43 : mergée — à reprendre' }]);
    // Une seule partie, ou des parties mal formées : la ligne unique.
    expect(pointAwaitParts({ ...P2, awaits: { ref: 'PR #42', status: 'mergée', done: true, at: null, parts: [{ ref: 'PR #42', status: 'mergée', done: true }, null] } })).toEqual([{ done: true, text: '✓ PR #42 : mergée — à reprendre' }]);
  });
  test('filtre « etat:points » : les sessions qui ont au moins un point', () => {
    expect(stateHit({ state: 'idle', points: [P1] }, 'points')).toBe(true);
    expect(stateHit({ state: 'idle', points: [] }, 'points')).toBe(false);
    expect(stateHit({ state: 'idle' }, 'points')).toBe(false);
    // Un point déclaré pas encore vu compte aussi, comme dans la pastille ; vu ou confirmé, il ne compte plus.
    expect(stateHit({ state: 'idle', points: [{ id: 'n', kind: 'note', text: 'une limite' }] }, 'points')).toBe(true);
    expect(stateHit({ state: 'idle', points: [{ id: 'd', kind: 'default', text: 'option A' }, { id: 'n', kind: 'note', text: 'vue', state: 'seen' }] }, 'points')).toBe(true);
    expect(stateHit({ state: 'idle', points: [{ id: 'n', kind: 'note', text: 'une limite', state: 'seen' }, { id: 'd', kind: 'default', text: 'option A', state: 'confirmed' }, null, { id: 'x' }] }, 'points')).toBe(false);
    expect(stateHit(null, 'points')).toBe(false);
  });
  test('écran transverse : sessions de ce poste, puis des autres, puis fermées ; le point le plus ancien en premier', () => {
    const items = [
      { key: 'a', sessionId: 'a', kind: 'open', title: 'Récent', state: 'idle', points: [{ ...P1, since: 50 }] },
      { key: 'b', sessionId: 'b', kind: 'open', title: 'Ancien', state: 'busy', points: [{ ...P1, since: 9 }, P2] },
      { key: 'c', sessionId: 'c', kind: 'peer', machine: 'portable', name: 'Ailleurs', state: 'idle', points: [P2] },
      { key: 'd', sessionId: 'd', kind: 'open', title: 'Sans point', state: 'idle' },
      { key: 'e', sessionId: 'e', kind: 'closed', title: 'Fermée de la liste', points: [P1] },
    ];
    const closed = [{ sessionId: 'z', title: 'Fermée hier', points: [P1] }, { sessionId: 'a', title: 'Déjà ouverte', points: [P2] }, { sessionId: 'y', title: 'Vide', points: [] }, null];
    const v = pointsBoard(items, closed);
    expect(v.rows.map((r) => [r.key, r.kind, r.title, r.points.length])).toEqual([['b', 'open', 'Ancien', 2], ['a', 'open', 'Récent', 1], ['c', 'peer', 'Ailleurs', 1], ['z', 'closed', 'Fermée hier', 1]]);
    expect(v).toMatchObject({ total: 5, open: 5, caveats: 0, waiting: 2, closed: 1 });
    expect(pointsBoard(null)).toEqual({ rows: [], total: 0, open: 0, caveats: 0, waiting: 0, ready: 0, closed: 0 });
    // Un point dont le ticket attendu est fini fait passer sa session devant celles qui n'ont rien de prêt.
    const fin = { ...P2, since: 60, awaits: { ref: 'HD-111111', status: 'Résolu', done: true, at: 1 } }, pas = { ...P2, awaits: { ref: 'HD-222222', status: 'En cours', done: false, at: 1 } };
    const r = pointsBoard([{ key: 'b', sessionId: 'b', kind: 'open', title: 'Ancien', state: 'idle', points: [{ ...P1, since: 9 }, pas] }, { key: 'f', sessionId: 'f', kind: 'open', title: 'Prêt', state: 'idle', points: [fin] }]);
    expect(r.rows.map((x) => x.key)).toEqual(['f', 'b']);
    expect(r).toMatchObject({ open: 3, waiting: 2, ready: 1 });
    // Avec les points d'attention pas encore vus : une session qui n'a que ça apparaît, et ce qui est à lire passe devant.
    const cav = (it: { key: string }): unknown[] => (it.key === 'd' ? [{ id: '1', text: 'une limite' }] : it.key === 'a' ? [{ id: '2', text: 'option A' }, { id: '3', text: 'autre' }] : []);
    const w = pointsBoard(items, closed, cav);
    expect(w.rows.map((r) => [r.key, r.points.length, r.caveats.length])).toEqual([['d', 0, 1], ['a', 1, 2], ['b', 2, 0], ['c', 1, 0], ['z', 1, 0]]);
    expect(w).toMatchObject({ total: 8, open: 5, caveats: 3 });
    // Une session fermée qui n'a plus qu'un point déclaré pas encore vu apparaît aussi : il ne se voit nulle part ailleurs.
    const only = pointsBoard([], [{ sessionId: 'q', title: 'Fermée, à lire', points: [{ id: 'n', kind: 'note', text: 'une limite' }] }], ((it: { points?: { kind?: string }[] }) => (it.points ?? []).filter((p) => p.kind)) as never);
    expect(only.rows.map((r) => [r.key, r.kind, r.points.length, r.caveats.length])).toEqual([['q', 'closed', 0, 1]]);
  });
  describe('tri de l’écran', () => {
    const ready = { id: 'r', text: 'Tester en production', wait: 'mise en production de la PR #42', since: 30, awaits: { ref: 'PR #42', status: 'en production', done: true, at: 1 } };
    const late = { id: 'w', text: 'Relancer la carte 10297', wait: 'fin du ticket HD-111111', since: 10 }, free = { id: 'f', text: 'Re-vérifier la fiche 111111111', wait: '', since: 20 };
    const cav = { id: 'c', text: 'une limite', ticket: 'HD-222222', since: 5 };
    const A = { key: 'a', sessionId: 'a', kind: 'open', title: 'Export des factures', points: [late, free, ready], caveats: [cav] };
    const B = { key: 'b', sessionId: 'b', kind: 'open', title: 'Autre', points: [late], caveats: [] };
    const Z = { key: 'z', sessionId: 'z', kind: 'closed', title: 'Fermée hier', points: [free], caveats: [] };
    test('dans une session : prêts, sans attente, puis en attente', () => {
      expect(sort.pointsOrder!([late, free, ready]).map((p: { id: string }) => p.id)).toEqual(['r', 'f', 'w']);
      expect(sort.pointsOrder!(null)).toEqual([]);
    });
    test('ce qu’un lot contient, en une ligne', () => {
      expect(sort.pointsMix!([cav], [late, free, ready, ready])).toBe('1 à lire · 2 prêts · 1 sans attente · 1 en attente');
      expect(sort.pointsMix!([], [ready])).toBe('1 prêt');
      expect(sort.pointsMix!(null, null)).toBe('');
    });
    test('les compteurs des onglets : maintenant = à lire + prêts ; les sessions fermées se comptent en sessions', () => {
      expect(sort.pointsTabs!([A, B, Z])).toEqual({ now: 2, read: 1, ready: 1, free: 2, wait: 2, closed: 1, all: 6 });
      expect(sort.pointsTabs!(null)).toEqual({ now: 0, read: 0, ready: 0, free: 0, wait: 0, closed: 0, all: 0 });
    });
    test('ce qu’une session montre sous un onglet, et ce qu’elle garde replié', () => {
      expect(sort.pointsShown!(A, 'now')).toEqual({ caveats: [cav], points: [ready], restCaveats: [], rest: [late, free] });
      expect(sort.pointsShown!(A, 'wait')).toEqual({ caveats: [], points: [late], restCaveats: [cav], rest: [free, ready] });
      expect(sort.pointsShown!(A, 'free')).toMatchObject({ points: [free] });
      expect(sort.pointsShown!(A, 'read')).toMatchObject({ caveats: [cav], points: [], rest: [late, free, ready] });
      expect(sort.pointsShown!(A, 'all')).toEqual({ caveats: [cav], points: [late, free, ready], restCaveats: [], rest: [] });
      expect(sort.pointsShown!(B, 'now')).toBeNull();          // rien d'actionnable : la session n'apparaît pas
      expect(sort.pointsShown!(A, 'closed')).toBeNull();       // une session ouverte n'est pas sous « fermées »
      expect(sort.pointsShown!(Z, 'closed')).toMatchObject({ points: [free], rest: [] });
    });
    test('le filtre de texte : tous les mots, dans le titre, le texte, ce qui est attendu ou le ticket', () => {
      expect(sort.pointsMatch!(A, '')).toBe(A);
      expect(sort.pointsMatch!(A, 'FACTURES')).toMatchObject({ points: [late, free, ready], caveats: [cav] });
      expect(sort.pointsMatch!(A, 'hd-111111')).toMatchObject({ points: [late], caveats: [] });
      expect(sort.pointsMatch!(A, 'pr #42')).toMatchObject({ points: [ready] });
      expect(sort.pointsMatch!(A, 'hd-222222')).toMatchObject({ points: [], caveats: [cav] });
      expect(sort.pointsMatch!(A, 'factures fiche')).toMatchObject({ points: [free], caveats: [] });
      expect(sort.pointsMatch!(A, 'introuvable')).toBeNull();
    });
    test('à plat : le plus ancien d’abord, ou rangés par ce qui est attendu', () => {
      const shown = [{ r: A, caveats: [cav], points: [late, free, ready] }, { r: Z, caveats: [], points: [free] }];
      expect(sort.pointsFlat!(shown, 'age').map((e: { r: { key: string }; p?: { id: string }; c?: { id: string } }) => e.r.key + ':' + (e.p ?? e.c)!.id)).toEqual(['a:c', 'a:w', 'a:f', 'z:f', 'a:r']);
      expect(sort.pointsFlat!(shown, 'wait').map((e: { r: { key: string }; p?: { id: string }; c?: { id: string } }) => e.r.key + ':' + (e.p ?? e.c)!.id)).toEqual(['a:c', 'a:f', 'z:f', 'a:w', 'a:r']);
      expect(sort.pointsFlat!(null, 'age')).toEqual([]);
    });
  });
  test('le curseur du clavier : j / k le déplacent, il reste à son rang quand son point quitte la liste', () => {
    const ids = ['a:1', 'a:2', 'b:1'];
    expect(pointsStep(ids, null, 0, 0)).toBeNull();            // pas de curseur tant qu'on n'a pas touché j ou k
    expect(pointsStep(ids, null, 0, 1)).toBe('a:1');
    expect(pointsStep(ids, null, 0, -1)).toBe('b:1');
    expect(pointsStep(ids, 'a:1', 0, 1)).toBe('a:2');
    expect(pointsStep(ids, 'b:1', 2, 1)).toBe('b:1');           // butée
    expect(pointsStep(ids, 'a:1', 0, -1)).toBe('a:1');
    expect(pointsStep(ids, 'a:2', 1, 0)).toBe('a:2');
    expect(pointsStep(['a:1', 'b:1'], 'a:2', 1, 0)).toBe('b:1');   // son point est parti : la ligne qui a pris son rang
    expect(pointsStep(['a:1'], 'b:1', 2, 0)).toBe('a:1');          // c'était la dernière : celle d'avant
    expect(pointsStep(['a:1', 'b:1'], 'a:2', 1, -1)).toBe('a:1');
    expect(pointsStep([], 'a:1', 0, 1)).toBeNull();
  });
  test('doublons : les points de même texte d’une session ne font qu’une ligne, le plus avancé parle pour tous', () => {
    const a = { id: 'a', text: 'Donner son avis sur la proposition « déjà client »', wait: 'avis du responsable', since: 30 };
    const b = { id: 'b', text: 'donner son avis sur la proposition "déjà client".', wait: 'avis du responsable', since: 10 };
    const c = { id: 'c', text: 'Donner son avis sur la proposition « déjà client » (session HD-111111)', wait: '', since: 20 };
    const other = { id: 'o', text: 'Refaire le calcul de référence', wait: '', since: 5 };
    // Sans doublon : les points eux-mêmes, sans champ de plus.
    expect(sort.pointsMerge!([a, other])).toEqual([a, other]);
    expect(sort.pointsMerge!([a, other])[0]).toBe(a);
    expect(sort.pointsMerge!(null)).toEqual([]);
    // Même texte à la casse, la ponctuation et une parenthèse finale près : une ligne, à la place du premier ; celui qui
    // n'attend rien parle pour le groupe, qui garde la date du plus ancien.
    expect(sort.pointsMerge!([a, other, b, c])).toEqual([{ ...c, since: 10, same: ['a', 'b'] }, other]);
    // À égalité d'avancement, le plus ancien.
    expect(sort.pointsMerge!([a, b])).toEqual([{ ...b, same: ['a'] }]);
    // Un doublon dont l'attente est levée passe devant.
    const ready = { ...a, id: 'r', since: 40, awaits: { ref: 'HD-111111', status: 'Résolu', done: true, at: 1 } };
    expect(sort.pointsMerge!([b, c, ready])).toMatchObject([{ id: 'r', since: 10, same: ['b', 'c'] }]);
    // D'autres mots : le serveur dit lequel un point répète (`dup`), même si celui-ci n'est plus dans la liste.
    const un = { id: 'u', text: 'Donner un avis sur la proposition', wait: '', since: 50, dup: 'a' }, autre = { id: 'v', text: 'Rendre son avis', wait: '', since: 60, dup: 'a' };
    expect(sort.pointsMerge!([a, other, un])).toEqual([{ ...un, since: 30, same: ['a'] }, other]);
    expect(sort.pointsMerge!([other, un, autre])).toEqual([other, { ...un, same: ['v'] }]);
    expect(sort.pointsMerge!([a, b, autre])).toMatchObject([{ id: 'v', since: 10, same: ['a', 'b'] }]);
    // L'écran et ses compteurs voient la ligne unique.
    const v = pointsBoard([{ key: 's', sessionId: 's', kind: 'open', title: 'Session', state: 'idle', points: [a, b, c, other] }], [{ sessionId: 'z', title: 'Fermée', points: [a, b] }]);
    expect(v.rows.map((r) => r.points.length)).toEqual([2, 1]);
    expect(v).toMatchObject({ total: 3, open: 3 });
  });
  test('câblage du clavier et de l’annulation', () => {
    expect(js).toContain("const done = await pointsAhead(it, [p.id, ...(p.same || [])], state);");
    expect(js).toContain("(await Promise.all(ids.map(id => pointPost(who, id, state)))).forEach((r, i) => { if (r) ko = r; else done.push({ who, id: ids[i] }); });");
    expect(js).toContain('if (pointsMode && pointsKey(e)) return;');
    expect(js).toContain("const act = { r: 'main', f: 'done', x: 'drop' }[e.key]; if (!act) return false;");
    expect(js).toContain("const ko = (await Promise.all(u.items.map(x => pointPost(x.who, x.id, 'open')))).filter(Boolean).length;");
  });
  test('câblage de l’écran : adresse, touche, menu ; ouvrir un autre écran ou une session le ferme', () => {
    expect(js).toMatch(/'hosts', 'chats', 'points',/);
    expect(js).toContain("pointsMode ? 'points' :");
    expect(js).toContain("else if (r.view === 'points') openPoints();");
    expect(js).toContain("else if (e.key === 'i') { pointsMode ? closePoints() : openPoints(); }");
    expect(js).toContain("$('pointsbtn').onclick = () => pointsMode ? closePoints() : openPoints();");
    expect(js).toContain('if (pointsMode) { renderPoints(force); return; }');
    for (const f of ['openBoard', 'openMosaic', 'openChats', 'openLauncher', 'openDeploys', 'openWorktrees', 'openHosts', 'openNew', 'openBc']) expect(js, f).toMatch(new RegExp(`\\nfunction ${f}\\([^)]*\\) \\{[^\\n]*\\n?[^\\n]*pointsMode = false;`));
    expect(js).toMatch(/\n {2}selected = key; lastScreen = null;[^\n]*pointsMode = false;/);   // select : ouvrir une session
  });
  test('« Reprendre » : le point devient la réponse, ou s\'y ajoute sur une ligne', () => {
    expect(pointPick('', P1)).toBe('Re-vérifier la fiche 111111111');
    expect(pointPick('  \n', P1)).toBe('Re-vérifier la fiche 111111111');
    expect(pointPick('Deux choses :\n', P1)).toBe('Deux choses :\nRe-vérifier la fiche 111111111');
    const two = pointPick(pointPick('', P1), P2);
    expect(two).toBe('Re-vérifier la fiche 111111111\nRelancer la carte 10297');
    expect(pointPick(two, P1)).toBe(two);   // déjà recopié : pas de doublon
  });
});
