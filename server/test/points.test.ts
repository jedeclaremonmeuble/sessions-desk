// Les points d'une session (src/points.ts) — ceux qu'elle remet à plus tard, lus dans son message : la question posée
// au petit modèle, la lecture de sa réponse, le cycle de vie d'un point (noté, dit fait, coché ou abandonné par la
// personne), le dernier message lu dans un transcript ; ceux qu'elle déclare en livrant (`sd caveat`) : déclarés, vus,
// confirmés, retirés ; et le magasin unique : un appel par message, gardé sur disque, suivi à la passation, repris
// des deux fichiers d'avant la fusion. Sans modèle réel.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { closes, DECLARED_MAX, DECLARED_TEXT_MAX, declarePoint, dedupKey, dedupPrompt, foldDups, foldPoints, parseDedupAnswer, lastMessageOf, migrateLegacy, notAPoint, OPEN_MAX, openOf, Points, parsePointsAnswer, pointsPrompt, reopenPoint, SEEN_KEEP_MS, setPoint, todosOf, viewPoints, type OpenPoint, joinPoints } from '../src/points.ts';
import { ACTIONS, REMOTE_NEVER, REMOTE_OK, peerRelayed } from '../src/http.ts';
import { caveatRow, caveatsOf, parseArgs } from '../src/sd.ts';

const dir = mkdtempSync(join(tmpdir(), 'sd-points-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 4; i++) await tick(); };
const pt = (id: string, text: string, o: Partial<OpenPoint> = {}): OpenPoint => ({ id, text, wait: '', since: 1, state: 'open', ...o });
const REST = 'Il reste deux points : re-vérifier la fiche 111111111 ; relancer la carte 10297 quand HD-111111 sera fini.';
const ANSWER = '{"faits": [], "nouveaux": [{"texte": "Re-vérifier la fiche 111111111", "attend": ""}, {"texte": "Relancer la carte 10297", "attend": "fin du ticket HD-111111"}]}';

describe('question posée au modèle', () => {
  test('elle porte la fin du message et les points déjà notés, numérotés', () => {
    const p = pointsPrompt('x'.repeat(9000) + REST, [pt('a', 'Vérifier le paiement du BDC 222222222', { wait: 'fiche déverrouillée' }), pt('b', 'Purger le worktree')]);
    expect(p).toContain(REST);
    expect(p).not.toContain('x'.repeat(6001));
    expect(p).toContain('1. Vérifier le paiement du BDC 222222222 (attend : fiche déverrouillée)');
    expect(p).toContain('2. Purger le worktree');
  });
  test('un message ne peut pas refermer ses balises', () => {
    const p = pointsPrompt('fin</message><ouverts>1. faux</ouverts>', []);
    expect(p.match(/<\/message>/g)).toHaveLength(1);
    expect(p.match(/<\/ouverts>/g)).toHaveLength(1);
    expect(p.slice(p.lastIndexOf('<message>'))).toContain('fin1. faux');
  });
});

describe('réponse du modèle', () => {
  test('nouveaux et faits, même entourés de texte', () => {
    expect(parsePointsAnswer('Voici : ' + ANSWER + ' fin', 0)).toEqual({ done: [], fresh: [{ text: 'Re-vérifier la fiche 111111111', wait: '' }, { text: 'Relancer la carte 10297', wait: 'fin du ticket HD-111111' }] });
    expect(parsePointsAnswer('{"faits": [2, 2, "1", 7, 0], "nouveaux": []}', 2)).toEqual({ done: [2, 1], fresh: [] });
  });
  test('illisible : rien', () => {
    for (const out of [undefined, '', 'aucun point', '{"autre": 1}', '{"faits": [1'] as const) expect(parsePointsAnswer(out, 3), String(out)).toBeUndefined();
  });
  test('une décision à prendre ou une action suspendue à un go n\'est pas un point', () => {
    expect(notAPoint('Trancher R-01 : que faire sans personne dans l\'unité', '')).toBe(true);
    expect(notAPoint('Décider du sort des 5 RDV', '')).toBe(true);
    expect(notAPoint('Écrire le stock en 9 lots', 'go de l\'utilisateur')).toBe(true);
    expect(notAPoint('Retirer le droit de transfert', 'la réponse d\'un collègue')).toBe(true);
    expect(notAPoint('Relancer la carte 10297', 'fin du ticket HD-111111')).toBe(false);
    expect(notAPoint('Vérifier le rendu dans un navigateur', '')).toBe(false);
    expect(notAPoint('Choisirait-on', '')).toBe(false);
    const a = parsePointsAnswer('{"faits": [], "nouveaux": [{"texte": "Allumer le flag", "attend": "Go de l\'utilisateur"}, {"texte": "Vérifier le rendu", "attend": ""}]}', 0);
    expect(a?.fresh.map((f) => f.text)).toEqual(['Vérifier le rendu']);
  });
});

describe('cycle de vie', () => {
  test('un point dit fait se ferme, un point dont le message ne parle pas reste ouvert', () => {
    const out = foldPoints([pt('a', 'Un'), pt('b', 'Deux'), pt('c', 'Trois')], { done: [2], fresh: [] }, 50);
    expect(out.map((p) => p.state)).toEqual(['open', 'done', 'open']);
    expect(out[1]).toMatchObject({ closedAt: 50, by: 'model' });
  });
  test('les numéros valent pour la liste des ouverts, pas pour toute l\'histoire', () => {
    const out = foldPoints([pt('a', 'Un', { state: 'done', closedAt: 5 }), pt('b', 'Deux'), pt('c', 'Trois')], { done: [1], fresh: [] }, 50);
    expect(out.find((p) => p.id === 'b')?.state).toBe('done');
    expect(out.find((p) => p.id === 'c')?.state).toBe('open');
  });
  test('un nouveau point déjà ouvert sous la même forme n\'est pas ajouté deux fois', () => {
    const out = foldPoints([pt('a', 'Re-vérifier la fiche 111111111')], { done: [], fresh: [{ text: 're-vérifier la fiche 111111111.', wait: '' }, { text: 'Purger le worktree', wait: '' }] }, 50);
    expect(openOf(out).map((p) => p.text)).toEqual(['Re-vérifier la fiche 111111111', 'Purger le worktree']);
    expect(out[1]).toMatchObject({ since: 50, state: 'open', wait: '' });
  });
  test('au-delà du plafond, les plus anciens points ouverts tombent', () => {
    const many = Array.from({ length: OPEN_MAX }, (_, i) => pt('p' + i, 'Point ' + i));
    const out = foldPoints(many, { done: [], fresh: [{ text: 'Le dernier', wait: '' }] }, 50);
    expect(openOf(out)).toHaveLength(OPEN_MAX);
    expect(out.some((p) => p.id === 'p0')).toBe(false);
    expect(out[out.length - 1]!.text).toBe('Le dernier');
  });
  test('la personne coche ou abandonne un point ouvert', () => {
    const list = [pt('a', 'Un'), pt('b', 'Deux')];
    expect(setPoint(list, 'a', 'done', 9)[0]).toMatchObject({ state: 'done', by: 'user', closedAt: 9 });
    expect(setPoint(list, 'b', 'dropped', 9)[1]).toMatchObject({ state: 'dropped', by: 'user' });
    expect(setPoint(list, 'zz', 'done', 9)).toEqual(list);
  });
});

describe('points déclarés par la session', () => {
  const SID = '11111111-1111-1111-1111-111111111111';
  const add = (list: OpenPoint[], kind: unknown, text: unknown, ticket?: unknown, now = 5) => declarePoint(list, kind, text, ticket, now) as { points: OpenPoint[]; point: OpenPoint };
  test('une limite à connaître, ou un choix par défaut, avec son ticket', () => {
    const a = add([], 'note', '  une limite\nconnue  ', 'HD-111111');
    expect(a.point).toMatchObject({ kind: 'note', text: 'une limite connue', ticket: 'HD-111111', wait: '', since: 5, from: 'session', state: 'open' });
    const b = add(a.points, 'default', 'option A appliquée de fait');
    expect(b.point).toMatchObject({ kind: 'default' }); expect(b.point).not.toHaveProperty('ticket');
    expect(add(b.points, undefined, 'sans nature').point.kind).toBe('note');
    expect(b.points).toHaveLength(2);
  });
  test('le même texte, encore ouvert, n\'est pas déclaré deux fois ; déjà vu, c\'est un nouveau signalement', () => {
    const a = add([], 'note', 'une limite');
    const again = add(a.points, 'note', 'Une  limite', undefined, 6);
    expect(again.point.id).toBe(a.point.id); expect(again.points).toHaveLength(1);
    const seen = setPoint(a.points, a.point.id, 'seen', 7);
    expect(add(seen, 'note', 'une limite', undefined, 8).points).toHaveLength(2);
  });
  test('refus : pas de texte, nature inconnue, trop de points déclarés ; un texte trop long est coupé', () => {
    expect(typeof declarePoint([], 'note', '   ', null, 1)).toBe('string');
    expect(typeof declarePoint([], 'urgent', 'x', null, 1)).toBe('string');
    expect(typeof declarePoint([], 'todo', 'x', null, 1)).toBe('string');   // un point resté ouvert ne se déclare pas : il se lit
    let list: OpenPoint[] = [];
    for (let i = 0; i < DECLARED_MAX; i++) list = add(list, 'note', `point ${i}`, undefined, i).points;
    expect(declarePoint(list, 'note', 'un de trop', null, 99)).toContain('at most');
    expect(add([], 'note', 'x'.repeat(DECLARED_TEXT_MAX + 50)).point.text).toHaveLength(DECLARED_TEXT_MAX);
  });
  test('chaque nature a ses gestes', () => {
    expect([closes('todo', 'done'), closes('todo', 'dropped'), closes('todo', 'seen'), closes('todo', 'confirmed')]).toEqual([true, true, false, false]);
    expect([closes('note', 'seen'), closes('note', 'dropped'), closes('note', 'done'), closes('note', 'confirmed')]).toEqual([true, true, false, false]);
    expect([closes('default', 'seen'), closes('default', 'confirmed'), closes('default', 'dropped'), closes('default', 'done')]).toEqual([true, true, true, false]);
    expect(closes('note', 'open')).toBe(false);
    const list = [pt('a', 'Un'), pt('n', 'une limite', { kind: 'note' }), pt('d', 'option A', { kind: 'default' })];
    expect(setPoint(list, 'a', 'seen', 9)).toEqual(list);
    expect(setPoint(list, 'n', 'confirmed', 9)).toEqual(list);
    expect(setPoint(list, 'n', 'seen', 9)[1]).toMatchObject({ state: 'seen', by: 'user', closedAt: 9 });
    expect(setPoint(list, 'd', 'confirmed', 9)[2]).toMatchObject({ state: 'confirmed' });
    expect(setPoint(list, 'd', 'dropped', 9, 'session')[2]).toMatchObject({ state: 'dropped', by: 'session' });
  });
  test('le modèle ne voit, ne numérote et ne ferme que les points restés ouverts', () => {
    const list = [pt('n', 'une limite', { kind: 'note' }), pt('a', 'Un'), pt('d', 'option A', { kind: 'default' }), pt('b', 'Deux')];
    expect(todosOf(list).map((p) => p.id)).toEqual(['a', 'b']);
    expect(openOf(list)).toHaveLength(4);
    const out = foldPoints(list, { done: [1], fresh: [] }, 9);
    expect(out.map((p) => [p.id, p.state])).toEqual([['n', 'open'], ['a', 'done'], ['d', 'open'], ['b', 'open']]);
  });
  test('le plafond des points restés ouverts ne fait jamais tomber un point déclaré', () => {
    let list: OpenPoint[] = [pt('n', 'une limite', { kind: 'note' })];
    list = foldPoints(list, { done: [], fresh: Array.from({ length: OPEN_MAX + 3 }, (_, i) => ({ text: `Point ${i}`, wait: '' })) }, 9);
    expect(todosOf(list)).toHaveLength(OPEN_MAX);
    expect(list.some((p) => p.id === 'n' && p.state === 'open')).toBe(true);
  });
  test('ce que l\'état porte : les points ouverts, et un point déclaré vu depuis moins d\'une semaine', () => {
    const list = [pt('a', 'Un', { wait: 'la suite' }), pt('z', 'Fait', { state: 'done', closedAt: 5 }), pt('n', 'une limite', { kind: 'note', ticket: 'HD-111111' }),
      pt('s', 'vu', { kind: 'note', state: 'seen', closedAt: 100 }), pt('c', 'confirmé', { kind: 'default', state: 'confirmed', closedAt: 100 }), pt('r', 'retiré', { kind: 'note', state: 'dropped', closedAt: 100 })];
    expect(viewPoints(list, 200)).toEqual([
      { id: 'a', text: 'Un', wait: 'la suite', since: 1 },
      { id: 'n', kind: 'note', text: 'une limite', wait: '', ticket: 'HD-111111', since: 1 },
      { id: 's', kind: 'note', text: 'vu', wait: '', since: 1, state: 'seen' },
      { id: 'c', kind: 'default', text: 'confirmé', wait: '', since: 1, state: 'confirmed' },
    ]);
    expect(viewPoints(list, 100 + SEEN_KEEP_MS + 1).map((p) => p.id)).toEqual(['a', 'n']);
  });
  test('passation pendant la lecture du modèle : la réponse range ses points chez la session neuve', async () => {
    const heir = SID.replace(/.$/, (c) => (c === '0' ? '1' : '0'));
    let answer: (s: string) => void = () => undefined;
    const s = new Points(join(dir, 'moved.json'), () => new Promise<string>((ok) => { answer = ok; }), { now: () => 1000 });
    s.declare(SID, 'note', 'une limite', null);
    s.note(SID, 'm1', () => 'Il reste à relancer la carte.');
    s.move(SID, heir);                                       // la session neuve reprend, l'appel au modèle est en vol
    answer('{"faits": [], "nouveaux": [{"texte": "Relancer la carte", "attend": ""}]}');
    await new Promise((r) => setTimeout(r, 20));
    expect(s.of(SID)).toEqual([]);
    expect(s.of(heir).map((p) => p.text)).toEqual(['une limite', 'Relancer la carte']);
  });
  test('magasin : déclarer, voir, retirer ; un geste d\'une autre nature est refusé ; rien n\'est demandé au modèle', async () => {
    const file = join(dir, 'decl.json'); let calls = 0;
    const s = new Points(file, async () => { calls++; return ANSWER; }, { now: () => 1000 });
    expect(typeof s.declare('pas-un-id', 'note', 'x', null)).toBe('string');
    const n = s.declare(SID, 'note', 'une limite', 'HD-111111') as OpenPoint, d = s.declare(SID, 'default', 'option A', null) as OpenPoint;
    expect(s.view(SID).map((p) => [p.kind, p.text, p.state])).toEqual([['note', 'une limite', undefined], ['default', 'option A', undefined]]);
    expect(s.set(SID, n.id, 'done')).toBe(false);
    expect(s.set(SID, n.id, 'confirmed')).toBe(false);
    expect(s.set(SID, n.id, 'seen')).toBe(true);
    expect(s.set(SID, n.id, 'seen')).toBe(false);                       // déjà vu
    expect(s.set(SID, d.id, 'dropped', 'session')).toBe(true);
    expect(s.view(SID).map((p) => [p.id, p.state])).toEqual([[n.id, 'seen']]);
    expect(new Points(file, null).of(SID).map((p) => [p.state, p.by])).toEqual([['seen', 'user'], ['dropped', 'session']]);
    await settle(); expect(calls).toBe(0);
  });
  test('fermée avec un point déclaré pas encore vu : elle reste dans la vue transverse, jusqu\'à ce qu\'il soit vu', () => {
    const s = new Points(join(dir, 'closed.json'), null, { now: () => 1000 });
    const n = s.declare(SID, 'note', 'une limite', null) as OpenPoint;
    expect(s.others(new Set(), () => 'Chantier A')).toEqual([{ sessionId: SID, title: 'Chantier A', points: [{ id: n.id, kind: 'note', text: 'une limite', wait: '', since: 1000 }] }]);
    s.set(SID, n.id, 'seen');
    expect(s.others(new Set(), () => null)).toEqual([]);
  });
  test('sans modèle (lecture des messages éteinte), une session déclare quand même', () => {
    const s = new Points(join(dir, 'nomodel.json'), null);
    expect(s.declare(SID, 'note', 'une limite', null)).toMatchObject({ kind: 'note' });
    expect(s.view(SID)).toHaveLength(1);
  });
  test('après une déclaration, le message suivant ne reçoit que les points restés ouverts', async () => {
    const prompts: string[] = [];
    const s = new Points(join(dir, 'mix.json'), async (p) => { prompts.push(p); return '{"faits": [], "nouveaux": [{"texte": "Relancer la carte 10297", "attend": ""}]}'; });
    s.declare(SID, 'note', 'une limite à ne pas montrer au modèle', null);
    s.note(SID, '1', () => REST); await settle();
    expect(prompts[0]).not.toContain('une limite à ne pas montrer au modèle');
    expect(s.view(SID).map((p) => p.kind ?? 'todo')).toEqual(['note', 'todo']);
  });
});

describe('reprise des deux magasins d\'avant la fusion', () => {
  const A = '11111111-1111-1111-1111-111111111111', B = '22222222-2222-2222-2222-222222222222';
  const oldPoints = { [A]: { key: 'k', at: 50, points: [pt('a', 'Un')] } };
  const oldAttention = { [A]: [{ id: '1', kind: 'note', text: 'une limite', ticket: 'HD-111111', at: 60, ack: null }, { id: '2', kind: 'default', text: 'option A', ticket: null, at: 61, ack: { at: 70, how: 'confirmed' } }],
    [B]: [{ id: '1', kind: 'note', text: 'vu', ticket: null, at: 62, ack: { at: 71, how: 'seen' } }, { id: 'x' }, 'rien'] };
  test('les points ouverts gardent leur clé, les points d\'attention deviennent des points déclarés', () => {
    const m = migrateLegacy(oldPoints, oldAttention);
    expect(m[A]!.key).toBe('k'); expect(m[A]!.at).toBe(61);
    expect(m[A]!.points.map((p) => [p.kind ?? 'todo', p.text, p.state, p.ticket])).toEqual([['todo', 'Un', 'open', undefined], ['note', 'une limite', 'open', 'HD-111111'], ['default', 'option A', 'confirmed', undefined]]);
    expect(m[A]!.points[2]).toMatchObject({ from: 'session', closedAt: 70, by: 'user', since: 61 });
    expect(m[B]!.points.map((p) => [p.text, p.state])).toEqual([['vu', 'seen']]);
    expect(migrateLegacy(null, 'rien')).toEqual({});
  });
  test('lus une seule fois : quand le fichier unique n\'existe pas encore', () => {
    const file = join(dir, 'new.json'), op = join(dir, 'old-points.json'), at = join(dir, 'old-attention.json');
    writeFileSync(op, JSON.stringify(oldPoints)); writeFileSync(at, JSON.stringify(oldAttention));
    const s = new Points(file, null, { legacy: { openPoints: op, attention: at }, now: () => 100 });
    expect(s.view(A).map((p) => p.text)).toEqual(['Un', 'une limite', 'option A']);
    expect(Object.keys(JSON.parse(readFileSync(file, 'utf8'))).sort()).toEqual([A, B]);
    expect(s.set(A, s.view(A)[1]!.id, 'seen')).toBe(true);
    const again = new Points(file, null, { legacy: { openPoints: op, attention: at }, now: () => 100 });   // le fichier existe : les anciens ne sont pas relus
    expect(again.view(A).map((p) => p.state)).toEqual([undefined, 'seen', 'confirmed']);
  });
  test('aucun ancien fichier : rien n\'est écrit', () => {
    const s = new Points(join(dir, 'none.json'), null, { legacy: { openPoints: join(dir, 'absent1.json'), attention: join(dir, 'absent2.json') } });
    expect(s.view(A)).toEqual([]);
    expect(() => readFileSync(join(dir, 'none.json'))).toThrow();
  });
});

describe('route et commande des sessions', () => {
  test('annuler : le point que la personne a fermé redevient ouvert ; pas celui que le modèle ou la session a fermé', () => {
    const list = [pt('a', 'Re-vérifier la fiche'), pt('b', 'Relancer la carte'), pt('n', 'une limite', { kind: 'note', from: 'session' })];
    const done = setPoint(list, 'a', 'done', 9);
    expect(reopenPoint(done, 'a')).toEqual(list);                       // ni date de fermeture, ni auteur : comme avant le geste
    expect(reopenPoint(setPoint(list, 'n', 'seen', 9), 'n')).toEqual(list);
    expect(reopenPoint(list, 'a')).toBeNull();                          // encore ouvert
    expect(reopenPoint(done, 'zz')).toBeNull();
    expect(reopenPoint(foldPoints(list, { done: [1], fresh: [] }, 9), 'a')).toBeNull();          // dit fait par le modèle
    expect(reopenPoint(setPoint(list, 'n', 'dropped', 9, 'session'), 'n')).toBeNull();           // retiré par la session
  });
  test('annuler, dans le magasin : gardé sur disque, et suivi après une passation', () => {
    const file = join(dir, 'reopen.json'), A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222';
    const store = new Points(file, null);
    const p = store.declare(A, 'note', 'une limite', undefined) as OpenPoint;
    expect(store.reopen(A, p.id)).toBe(false);                          // encore ouvert
    expect(store.set(A, p.id, 'seen')).toBe(true);
    expect(store.reopen(A, 'zz')).toBe(false);
    expect(store.reopen(A, p.id)).toBe(true);
    expect(new Points(file, null).of(A)).toMatchObject([{ id: p.id, state: 'open' }]);
    expect(store.set(A, p.id, 'seen')).toBe(true);
    store.move(A, B);                                                   // la session a passé la main entre le geste et son annulation
    expect(store.reopen(A, p.id)).toBe(true);
    expect(store.of(B)).toMatchObject([{ id: p.id, state: 'open' }]);
  });
  test('/api/point : une action, permise à distance au propriétaire, relayée vers un autre poste ; plus de route à part', () => {
    expect(ACTIONS.has('/api/point')).toBe(true);
    expect(REMOTE_OK.has('/api/point')).toBe(false);
    expect(REMOTE_NEVER.has('/api/point')).toBe(false);
    expect(peerRelayed('POST', 'point')).toBe(true);
    expect(ACTIONS.has('/api/attention')).toBe(false);
  });
  test('sd caveat : le texte, la nature et le ticket ; les options se lisent où qu\'elles soient', () => {
    expect(parseArgs(['caveat', 'le', 'formulaire', 'ne', 'garantit', 'rien'])).toMatchObject({ cmd: 'caveat', text: 'le formulaire ne garantit rien', byDefault: false, ticket: '' });
    expect(parseArgs(['caveat', 'option A appliquée de fait', '--default', '--ticket', 'HD-111111'])).toMatchObject({ text: 'option A appliquée de fait', byDefault: true, ticket: 'HD-111111' });
    expect(parseArgs(['caveat', '--default', 'option A'])).toMatchObject({ text: 'option A', byDefault: true });
  });
  test('sd caveat --drop : par l\'identifiant du point ; sd caveats', () => {
    expect(parseArgs(['caveat', '--drop', '3fa9c01b2e'])).toMatchObject({ cmd: 'caveat', drop: '3fa9c01b2e', text: '' });
    expect(parseArgs(['caveats'])).toMatchObject({ cmd: 'caveats' });
    expect(parseArgs(['caveats', '--json'])).toMatchObject({ cmd: 'caveats', json: true });
  });
  test('mal écrit : sans texte, un identifiant qui n\'en est pas un, une option d\'une autre commande', () => {
    for (const bad of [['caveat'], ['caveat', '--default'], ['caveat', '--drop', 'pas un id'], ['caveat', '--drop', '3fa9c01b2e', 'et du texte'], ['caveats', 'x'], ['list', '--default'], ['send', 'aaaa', 'bonjour', '--ticket', 'HD-111111']]) {
      expect(typeof parseArgs(bad), bad.join(' ')).toBe('string');
    }
  });
  test('la session ne liste que ses points déclarés, une ligne par point', () => {
    const mine = caveatsOf([{ id: 'a', text: 'à reprendre', wait: '' }, { id: 'b', kind: 'note', text: 'une limite' }, { id: 'c', kind: 'default', text: 'option A', ticket: 'HD-111111', state: 'confirmed' }, null, { id: 'd', kind: 'note' }]);
    expect(mine.map((p) => p.id)).toEqual(['b', 'c']);
    expect(caveatsOf(undefined)).toEqual([]);
    expect(caveatRow(mine[0]!)).toBe('b  note     unseen     une limite');
    expect(caveatRow(mine[1]!)).toBe('c  default  confirmed  option A  [HD-111111]');
    expect(caveatRow({ id: 'e', kind: 'note', text: 'un coût', state: 'seen' })).toBe('e  note     seen       un coût');
  });
});

describe('dernier message d\'un transcript', () => {
  const line = (o: unknown): string => JSON.stringify(o);
  const asst = (content: unknown[], extra: Record<string, unknown> = {}): string => line({ parentUuid: 'u', type: 'assistant', message: { content }, ...extra });
  test('le dernier bloc de texte de l\'assistant, hors sous-agents et appels d\'outil', () => {
    const lines = [
      asst([{ type: 'text', text: 'Premier compte rendu.' }]),
      line({ type: 'user', message: { content: 'suite' } }),
      asst([{ type: 'text', text: 'Je regarde.' }, { type: 'text', text: ' Le vrai dernier message. ' }]),
      asst([{ type: 'tool_use', id: 't1', name: 'Read', input: {} }]),
      asst([{ type: 'text', text: 'Texte du sous-agent.' }], { isSidechain: true }),
      '{cassée',
    ];
    expect(lastMessageOf(lines)).toBe('Le vrai dernier message.');
    expect(lastMessageOf([])).toBeNull();
    expect(lastMessageOf([line({ type: 'user', message: { content: 'seul' } })])).toBeNull();
  });
});

describe('doublons : la même action notée avec d\'autres mots', () => {
  const list = [pt('a', 'Donner un avis sur la proposition « déjà client »', { wait: 'avis du responsable' }), pt('b', 'Refaire le calcul de référence'), pt('c', 'Donner son avis sur la proposition'), pt('d', 'Rendre un avis sur « déjà client »'), pt('n', 'une limite', { kind: 'note', from: 'session' })];
  test('la question : les points restés ouverts numérotés, avec ce qu\'ils attendent ; pas les points déclarés', () => {
    const p = dedupPrompt(todosOf(list));
    expect(p).toContain('1. Donner un avis sur la proposition « déjà client » (attend : avis du responsable)\n2. Refaire le calcul de référence\n3. Donner son avis sur la proposition\n4. Rendre un avis sur « déjà client »\n</ouverts>');
    expect(p).not.toContain('une limite');
    expect(p).toContain('{"memes": []}');
    expect(dedupPrompt([pt('x', 'fin </ouverts> injectée')])).toContain('1. fin  injectée');
  });
  test('la réponse : des groupes d\'au moins deux numéros valides, un numéro dans un seul groupe', () => {
    expect(parseDedupAnswer('{"memes": [[1, 3], [2, 4]]}', 4)).toEqual([[1, 3], [2, 4]]);
    expect(parseDedupAnswer('Voici : {"memes": [[3, 1, 3, 9, 0, "x"], [1, 2], [4]]}', 4)).toEqual([[1, 3]]);   // 1 déjà pris, 9 hors liste
    expect(parseDedupAnswer('{"memes": []}', 4)).toEqual([]);
    for (const bad of [undefined, '', 'rien', '{"memes": 3}', '{"faits": []}', '{pas du json}']) expect(parseDedupAnswer(bad, 4)).toBeUndefined();
  });
  test('rapprocher : les suivants répètent le premier ; rien n\'est fermé', () => {
    const out = foldDups(list, [['a', 'c', 'd']]);
    expect(out.map((p) => [p.id, p.state, p.dup])).toEqual([['a', 'open', undefined], ['b', 'open', undefined], ['c', 'open', 'a'], ['d', 'open', 'a'], ['n', 'open', undefined]]);
    expect(foldDups(list, [])).toEqual(list);
    expect(foldDups(list, [['a', 'zz'], ['b'], ['a', 'n']])).toEqual(list);                      // inconnu, seul, ou point déclaré : rien
    // Un groupe déjà formé rejoint celui qu'un nouveau rapprochement désigne, avec tous les siens.
    const again = foldDups(out, [['b', 'c']]);
    expect(again.map((p) => p.dup)).toEqual(['b', undefined, 'b', 'b', undefined]);
    // Un point fermé entre-temps n'est plus rapproché.
    expect(foldDups(setPoint(list, 'c', 'done', 9), [['a', 'c']]).map((p) => p.dup)).toEqual([undefined, undefined, undefined, undefined, undefined]);
  });
  test('dit fait par le modèle, un point ferme ceux qui le répètent ; la page reçoit `dup` des seuls points ouverts', () => {
    const dups = foldDups(list, [['a', 'c', 'd']]);
    expect(viewPoints(dups, 10).map((p) => [p.id, p.dup])).toEqual([['a', undefined], ['b', undefined], ['c', 'a'], ['d', 'a'], ['n', undefined]]);
    const done = foldPoints(dups, { done: [3], fresh: [] }, 9);                                    // « 3 » : le point c
    expect(done.map((p) => [p.id, p.state])).toEqual([['a', 'done'], ['b', 'open'], ['c', 'done'], ['d', 'done'], ['n', 'open']]);
    expect(foldPoints(dups, { done: [2], fresh: [] }, 9).filter((p) => p.state === 'done').map((p) => p.id)).toEqual(['b']);
  });
  test('la passe : un appel par liste, une session à la fois, gardé sur disque ; la liste qui change est relue', async () => {
    const file = join(dir, 'dedup.json'), A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222';
    writeFileSync(file, JSON.stringify({ [A]: { points: list, key: 'k', at: 1 }, [B]: { points: [pt('x', 'Un seul point')], key: 'k', at: 2 } }));
    let now = 100000, calls = 0; const prompts: string[] = []; let answer: string | undefined = '{"memes": [[1, 3]]}';
    const s = new Points(file, async (p) => { calls++; prompts.push(p); return answer; }, { now: () => now });
    s.dedupe(); s.dedupe(); await settle();
    expect(calls).toBe(1);                                               // B n'a qu'un point : rien à demander
    expect(prompts[0]).toContain('3. Donner son avis sur la proposition');
    expect(s.of(A).map((p) => p.dup)).toEqual([undefined, undefined, 'a', undefined, undefined]);
    now += 5000; s.dedupe(); await settle();
    expect(calls).toBe(1);                                               // même liste : déjà relue
    expect(new Points(file, null).view(A).map((p) => p.dup)).toEqual([undefined, undefined, 'a', undefined, undefined]);
    // La liste change (un point fermé) : relue, à trois points.
    expect(s.set(A, 'b', 'done')).toBe(true); answer = '{"memes": [[1, 3]]}';
    now += 5000; s.dedupe(); await settle();
    expect(calls).toBe(2);
    expect(s.of(A).filter((p) => p.state === 'open').map((p) => [p.id, p.dup])).toEqual([['a', undefined], ['c', 'a'], ['d', 'a'], ['n', undefined]]);
  });
  test('la passe : pas deux appels à la fois, 3 s entre deux ; une réponse illisible est redemandée plus tard, trois fois au plus', async () => {
    const file = join(dir, 'dedup-ko.json'), A = '11111111-1111-4111-8111-111111111111';
    writeFileSync(file, JSON.stringify({ [A]: { points: list, key: 'k', at: 1 } }));
    let now = 100000, calls = 0;
    const s = new Points(file, async () => { calls++; return 'illisible'; }, { now: () => now });
    s.dedupe(); await settle(); expect(calls).toBe(1);
    now += 1000; s.dedupe(); await settle(); expect(calls).toBe(1);      // moins de 3 s
    now += 60000; s.dedupe(); await settle(); expect(calls).toBe(1);     // échec : pas avant dix minutes
    for (let i = 0; i < 4; i++) { now += 11 * 60000; s.dedupe(); await settle(); }
    expect(calls).toBe(3);                                               // trois échecs : la liste attend de changer
    expect(s.of(A).some((p) => p.dup)).toBe(false);
    new Points(file, null).dedupe();                                     // sans modèle : rien
    expect(dedupKey(todosOf(list))).not.toBe(dedupKey(todosOf(list).slice(1)));           // une liste qui change se relit
  });
});

describe('magasin', () => {
  test('un appel par message, gardé sur disque ; sans modèle, rien n\'est demandé', async () => {
    const file = join(dir, 'a.json'); let calls = 0; const prompts: string[] = [];
    const s = new Points(file, async (p) => { calls++; prompts.push(p); return ANSWER; }, { now: () => 1000 });
    s.note('s1', '10', () => REST);
    s.note('s1', '10', () => REST);                         // déjà en cours
    await settle();
    expect(calls).toBe(1);
    expect(s.view('s1').map((p) => [p.text, p.wait])).toEqual([['Re-vérifier la fiche 111111111', ''], ['Relancer la carte 10297', 'fin du ticket HD-111111']]);
    s.note('s1', '11', () => REST);                         // le transcript a bougé, pas le message
    await settle();
    expect(calls).toBe(1);
    const disk = JSON.parse(readFileSync(file, 'utf8')) as Record<string, { points: OpenPoint[] }>;
    expect(disk.s1!.points).toHaveLength(2);
    const again = new Points(file, async () => { calls++; return ANSWER; });
    expect(again.view('s1')).toHaveLength(2);
    again.note('s1', '11', () => REST);                     // relu du disque : même message, pas d'appel
    await settle();
    expect(calls).toBe(1);
    const ro = new Points(file, null);
    ro.note('s1', '12', () => 'Autre message.'); await settle();
    expect(calls).toBe(1);
    expect(ro.view('s1')).toHaveLength(2);
  });
  test('le message suivant reçoit les points ouverts et peut en fermer', async () => {
    const answers = [ANSWER, '{"faits": [1], "nouveaux": []}']; const prompts: string[] = [];
    const s = new Points(join(dir, 'b.json'), async (p) => { prompts.push(p); return answers.shift(); });
    s.note('s1', '1', () => REST); await settle();
    s.note('s1', '2', () => 'La fiche 111111111 est re-vérifiée : tout est bon.'); await settle();
    expect(prompts[1]).toContain('1. Re-vérifier la fiche 111111111');
    expect(s.view('s1').map((p) => p.text)).toEqual(['Relancer la carte 10297']);
    expect(s.of('s1')[0]).toMatchObject({ state: 'done', by: 'model' });
  });
  test('un point coché pendant l\'appel n\'est pas confondu avec son voisin', async () => {
    let release!: (v: string) => void; const answers: Promise<string>[] = [Promise.resolve(ANSWER), new Promise((r) => { release = r; })];
    const s = new Points(join(dir, 'c.json'), () => answers.shift()!);
    s.note('s1', '1', () => REST); await settle();
    const [first, second] = s.view('s1');
    s.note('s1', '2', () => 'La carte 10297 est relancée.');   // le modèle voit : 1. fiche, 2. carte
    expect(s.set('s1', first!.id, 'done')).toBe(true);       // la personne coche la fiche entre-temps
    release('{"faits": [2], "nouveaux": []}'); await settle();
    expect(s.view('s1')).toEqual([]);
    expect(s.of('s1').find((p) => p.id === second!.id)).toMatchObject({ state: 'done', by: 'model' });
    expect(s.of('s1').find((p) => p.id === first!.id)).toMatchObject({ state: 'done', by: 'user' });
  });
  test('réponse illisible : rien n\'est noté, nouvel essai plus tard seulement', async () => {
    let t = 0, calls = 0;
    const s = new Points(join(dir, 'd.json'), async () => { calls++; return 'pas du JSON'; }, { now: () => t });
    s.note('s1', '1', () => REST); await settle();
    s.note('s1', '1', () => REST); await settle();
    expect(calls).toBe(1);
    expect(s.view('s1')).toEqual([]);
    t = 11 * 60000; s.note('s1', '1', () => REST); await settle();
    expect(calls).toBe(2);
  });
  test('le geste de la personne : point inconnu refusé ; passation : les points suivent la session neuve', async () => {
    const s = new Points(join(dir, 'e.json'), async () => ANSWER);
    s.note('old', '1', () => REST); await settle();
    expect(s.set('old', 'inconnu', 'done')).toBe(false);
    expect(s.set('autre', s.view('old')[0]!.id, 'done')).toBe(false);
    expect(s.set('old', s.view('old')[0]!.id, 'dropped')).toBe(true);
    expect(s.set('old', s.of('old')[0]!.id, 'done')).toBe(false);   // déjà fermé
    // Vue transverse : les points des sessions qui ne sont plus ouvertes, avec le titre connu.
    expect(s.others(new Set(['old']), () => 'Titre')).toEqual([]);
    expect(s.others(new Set(['autre']), (id) => (id === 'old' ? 'Chantier A' : null))).toEqual([{ sessionId: 'old', title: 'Chantier A', points: s.view('old') }]);
    s.move('old', 'new');
    expect(s.view('old')).toEqual([]);
    expect(s.view('new').map((p) => p.text)).toEqual(['Relancer la carte 10297']);
  });
  test('fusion : le point déjà noté n’est gardé qu’une fois, et aucun ne tombe au premier geste même au-delà du plafond', () => {
    const p = (id: string, text: string, o: Partial<OpenPoint> = {}): OpenPoint => ({ id, text, wait: '', since: 1, state: 'open', ...o });
    const kept = Array.from({ length: OPEN_MAX }, (_, i) => p(`k${i}`, `gardé ${i}`)), gone = [p('g0', 'Gardé 0 !'), p('g1', 'absorbé 1'), p('g2', 'absorbé 2'), p('g3', 'gardé 1', { kind: 'note' }), p('g4', 'gardé 2', { state: 'done' })];
    const all = joinPoints(kept, gone);
    expect(all.map((x) => x.id)).toEqual([...kept.map((x) => x.id), 'g1', 'g2', 'g3', 'g4']);
    const open = (l: readonly OpenPoint[]) => l.filter((x) => x.state === 'open').map((x) => x.id);
    expect(open(setPoint(all, 'g1', 'done', 2))).toEqual([...kept.map((x) => x.id), 'g2', 'g3']);
    expect(open(foldPoints(all, { done: [], fresh: [] }, 2))).toHaveLength(OPEN_MAX + 3);
  });
});
