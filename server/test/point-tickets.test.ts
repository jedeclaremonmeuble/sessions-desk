// Le ticket qu'un point attend (src/point-tickets.ts) : quel ticket un point attend, quels états valent « fini », la
// lecture par la commande du poste (jamais lancée ici : un lecteur de test), ce que l'état porte sur un point, et
// l'annonce — une seule fois — quand le ticket est fini. Avec le magasin des points (src/points.ts) pour la jonction.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { awaitedTicket, awaitView, EVERY_MS, FIRST_READ_MS, isDone, MAX_PER_PASS, PointTickets, readTicket, TITLE_RETRY_MS, type Awaiting } from '../src/point-tickets.ts';
import { Points } from '../src/points.ts';
import { KINDS } from '../src/events.ts';
import { parseTickets, type TicketsModule } from '../src/tickets.ts';
import { toastLaunch } from '../src/watch.ts';

const dir = mkdtempSync(join(tmpdir(), 'sd-point-tickets-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); };
const TK = parseTickets({ pattern: 'HD-(\\d{6})', lookup: ['lire', '{id}'], done: ['Résolu', ' clos '] })!;
const SID = '11111111-1111-1111-1111-111111111111';
const wait = (pointId: string, w: string, text = 'Relancer la carte 10297'): Awaiting => ({ sessionId: SID, pointId, text, wait: w });
const doc = (status: string, title = 'Carte en double') => JSON.stringify({ id: 111111, title, status });

describe('réglage', () => {
  test('les états « finis » : nettoyés, sans doublon ; absents : aucun', () => {
    expect(TK.done).toEqual(['Résolu', 'clos']);
    expect(parseTickets({ pattern: 'HD-\\d{6}' })!.done).toEqual([]);
    expect(parseTickets({ pattern: 'HD-\\d{6}', done: ['Clos', 'CLOS', '', 3, 'x'.repeat(80)] })!.done).toEqual(['Clos', 'x'.repeat(60)]);
    expect(parseTickets({ pattern: 'HD-\\d{6}', done: 'Clos' })!.done).toEqual([]);
  });
});

describe('fonctions pures', () => {
  test('le ticket qu\'un point attend est le premier que cite ce dont il dépend', () => {
    expect(awaitedTicket('fin du ticket HD-111111', TK)).toBe('111111');
    expect(awaitedTicket('HD-222222 puis HD-111111', TK)).toBe('222222');
    expect(awaitedTicket('la fiche déverrouillée', TK)).toBeNull();
    expect(awaitedTicket('', TK)).toBeNull();
    expect(awaitedTicket('fin du ticket HD-111111', null)).toBeNull();
  });
  test('« fini » : un état de la liste du poste, sans casse ni espaces ; sans liste, jamais', () => {
    expect(isDone('résolu', TK.done)).toBe(true);
    expect(isDone(' CLOS', TK.done)).toBe(true);
    expect(isDone('En cours', TK.done)).toBe(false);
    expect(isDone('', TK.done)).toBe(false);
    expect(isDone('Résolu', [])).toBe(false);
  });
  test('la sortie de la commande : état et titre ; illisible ou sans état : rien', () => {
    expect(readTicket(doc('En cours'), 5)).toEqual({ status: 'En cours', title: 'Carte en double', at: 5 });
    expect(readTicket('﻿' + doc('  Résolu  ', ''), 5)).toEqual({ status: 'Résolu', title: '', at: 5 });
    for (const out of [null, '', 'pas du JSON', '[]', '{"id": 1}', '{"id": 1, "status": 3}']) expect(readTicket(out, 5), String(out)).toBeNull();
  });
  test('ce que l\'état porte sur un point : rien sans ticket attendu ; pas encore lu ; lu ; fini', () => {
    const none = (): undefined => undefined;
    expect(awaitView('la fiche déverrouillée', TK, none)).toBeNull();
    expect(awaitView('fin du ticket HD-111111', null, none)).toBeNull();
    expect(awaitView('fin du ticket HD-111111', TK, none)).toEqual({ ref: 'HD-111111', status: '', done: false, at: null });
    expect(awaitView('fin du ticket HD-111111', TK, () => ({ status: 'En cours', title: '', at: 7 }))).toEqual({ ref: 'HD-111111', status: 'En cours', done: false, at: 7 });
    expect(awaitView('fin du ticket HD-111111', TK, () => ({ status: 'Clos', title: '', at: 7 }))).toEqual({ ref: 'HD-111111', status: 'Clos', done: true, at: 7 });
  });
  test('la notification est une sorte d\'événement, et son clic ouvre l\'écran des points', () => {
    expect(KINDS).toContain('point');
    expect(toastLaunch('http://localhost:8831/', 'point', { sessionId: SID, pid: 0 })).toBe('http://localhost:8831/?view=points');
  });
});

describe('lecture des tickets attendus', () => {
  test('un ticket jamais lu est lu tout de suite, puis une passe par période ; chaque ticket une fois par passe', async () => {
    const calls: string[][] = []; let status = 'En cours';
    const t = new PointTickets(join(dir, 'a.json'), async (args) => { calls.push(args); return doc(status); });
    const aw = [wait('p1', 'fin du ticket HD-111111'), wait('p2', 'HD-111111 terminé'), wait('p3', 'la fiche déverrouillée')];
    t.maybeRun(1000, TK, aw); await settle();
    expect(calls).toEqual([['lire', '111111']]);
    expect(t.reading('111111')).toEqual({ status: 'En cours', title: 'Carte en double', at: 1000 });
    t.maybeRun(1000 + EVERY_MS - 1, TK, aw); await settle();
    expect(calls).toHaveLength(1);
    status = 'Résolu';
    t.maybeRun(1000 + EVERY_MS, TK, aw); await settle();
    expect(calls).toHaveLength(2);
    expect(t.reading('111111')?.status).toBe('Résolu');
    // Un nouveau ticket attendu n'attend pas la période, mais pas plus d'une passe par minute.
    const more = [...aw, wait('p4', 'fin de HD-222222')];
    t.maybeRun(1000 + EVERY_MS + 5000, TK, more); await settle();
    expect(calls).toHaveLength(2);
    t.maybeRun(1000 + EVERY_MS + FIRST_READ_MS, TK, more); await settle();
    expect(calls.slice(2).map((a) => a[1])).toEqual(['222222', '111111']);   // le jamais lu d'abord
  });
  test('un ticket demandé pour son seul titre est lu une fois, jamais relu ; illisible, pas avant une heure', async () => {
    const seen: string[] = []; let fail = true;
    const t = new PointTickets(join(dir, 'titres.json'), async (args) => { seen.push(args[1]!); return fail ? null : doc('En cours', 'Export en erreur'); });
    t.maybeRun(1000, TK, [], ['333333', '333333']); await settle();
    expect(seen).toEqual(['333333']); expect(t.reading('333333')).toBeUndefined();
    t.maybeRun(1000 + FIRST_READ_MS, TK, [], ['333333']); await settle();
    expect(seen).toHaveLength(1);                                             // illisible : pas redemandé tout de suite
    fail = false;
    t.maybeRun(1000 + TITLE_RETRY_MS, TK, [], ['333333']); await settle();
    expect(seen).toHaveLength(2); expect(t.reading('333333')?.title).toBe('Export en erreur');
    t.maybeRun(1000 + TITLE_RETRY_MS + 2 * EVERY_MS, TK, [], ['333333']); await settle();
    expect(seen).toHaveLength(2);                                             // lu : plus jamais redemandé
  });
  test('rien n\'est lancé sans commande de lecture, sans module, ni sans ticket attendu', async () => {
    let calls = 0; const t = new PointTickets(join(dir, 'b.json'), async () => { calls++; return doc('x'); });
    t.maybeRun(1, parseTickets({ pattern: 'HD-(\\d{6})' }), [wait('p1', 'fin du ticket HD-111111')]);
    t.maybeRun(1, null, [wait('p1', 'fin du ticket HD-111111')]);
    t.maybeRun(1, TK, [wait('p1', 'la fiche déverrouillée')]);
    await settle();
    expect(calls).toBe(0);
  });
  test('une lecture qui échoue garde le relevé précédent ; pas plus de tickets par passe que le plafond', async () => {
    let fail = false; const seen: string[] = [];
    const t = new PointTickets(join(dir, 'c.json'), async (args) => { seen.push(args[1]!); return fail ? null : doc('En cours'); });
    await t.pass(10, TK, ['111111']);
    fail = true; await t.pass(20, TK, ['111111']);
    expect(t.reading('111111')).toEqual({ status: 'En cours', title: 'Carte en double', at: 10 });
    seen.length = 0; fail = false;
    await t.pass(30, TK, Array.from({ length: MAX_PER_PASS + 5 }, (_, i) => String(200000 + i)));
    expect(seen).toHaveLength(MAX_PER_PASS);
  });
});

describe('annonce', () => {
  test('une fois par point quand son ticket est fini, même après un redémarrage ; jamais sans liste d\'états finis', async () => {
    const file = join(dir, 'd.json'); let status = 'En cours';
    const t = new PointTickets(file, async () => doc(status));
    const aw = [wait('p1', 'fin du ticket HD-111111'), wait('p2', 'la fiche déverrouillée')];
    const title = (id: string): string | null => (id === SID ? 'Cartes en double' : null);
    await t.pass(10, TK, ['111111']);
    expect(t.alerts(11, TK, aw, title)).toEqual([]);
    status = 'Résolu'; await t.pass(20, TK, ['111111']);
    expect(t.alerts(21, { ...TK, done: [] }, aw, title)).toEqual([]);
    const a = t.alerts(21, TK, aw, title);
    expect(a).toEqual([{ sessionId: SID, ref: 'HD-111111', title: '📌 HD-111111 : Résolu — Cartes en double', text: 'Un point peut être repris : Relancer la carte 10297' }]);
    expect(t.alerts(22, TK, aw, title)).toEqual([]);
    const again = new PointTickets(file, async () => doc(status));
    expect(again.reading('111111')?.status).toBe('Résolu');
    expect(again.alerts(23, TK, aw, title)).toEqual([]);
    // Un autre point qui attend le même ticket est annoncé à son tour ; sans titre connu, le début de l'identifiant.
    expect(again.alerts(24, TK, [...aw, { sessionId: '22222222-2222-2222-2222-222222222222', pointId: 'p9', text: 'Purger', wait: 'HD-111111' }], title).map((x) => x.title)).toEqual(['📌 HD-111111 : Résolu — 22222222']);
  });
});

describe('jonction avec le magasin des points', () => {
  test('un point resté ouvert porte l\'état du ticket qu\'il attend ; les autres points n\'en portent pas', async () => {
    const answer = '{"faits": [], "nouveaux": [{"texte": "Relancer la carte 10297", "attend": "fin du ticket HD-111111"}, {"texte": "Re-vérifier la fiche 111111111", "attend": ""}]}';
    const p = new Points(join(dir, 'points.json'), async () => answer);
    p.note(SID, '1', () => 'Il reste deux points.'); await settle();
    expect(p.declare(SID, 'note', 'Une limite, voir HD-111111', 'HD-111111')).toMatchObject({ kind: 'note' });
    expect(p.awaiting().map((a) => [a.sessionId, a.text, a.wait])).toEqual([[SID, 'Relancer la carte 10297', 'fin du ticket HD-111111']]);
    expect(p.view(SID).some((x) => x.awaits)).toBe(false);   // personne n'a branché la lecture des tickets
    p.awaitOf = (w) => awaitView(w, TK, () => ({ status: 'Résolu', title: '', at: 9 }));
    expect(p.view(SID).map((x) => [x.text, x.awaits ?? null])).toEqual([
      ['Relancer la carte 10297', { ref: 'HD-111111', status: 'Résolu', done: true, at: 9 }],
      ['Re-vérifier la fiche 111111111', null],
      ['Une limite, voir HD-111111', null],
    ]);
  });
});
