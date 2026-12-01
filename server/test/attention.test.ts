// Points d'attention (src/attention.ts) : ce qu'une session déclare en livrant (`sd caveat`), gardé jusqu'à ce que
// la personne l'ait vu — le magasin sur disque, la passation, ce que la fermeture automatique en fait, la route, ce
// qu'un autre poste en garde, et la commande des sessions. Sans serveur ni pilote.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { ACKED_KEEP_MS, Attention, keptPoints, POINT_MAX_MS, POINT_TEXT_MAX, POINTS_PER_SESSION, readPoint, type Point } from '../src/attention.ts';
import { autoClosePlan, parseAutoClose } from '../src/auto-close.ts';
import { ACTIONS, REMOTE_NEVER, REMOTE_OK } from '../src/http.ts';
import { PEER_POST, peerHost } from '../src/peers.ts';
import { caveatRow, parseArgs } from '../src/sd.ts';
import type { Session } from '../src/state.ts';

const NOW = 1_800_000_000_000, MIN = 60_000, DAY = 24 * 3600e3;
const A = '11111111-1111-1111-1111-111111111111', B = '22222222-2222-2222-2222-222222222222';
const dir = mkdtempSync(join(tmpdir(), 'sd-attention-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
let n = 0;
const file = (): string => join(dir, `a${++n}.json`);
const pt = (o: Partial<Point> = {}): Point => ({ id: '1', kind: 'note', text: 'le formulaire désigne le cas sans le garantir', ticket: null, at: NOW, ack: null, ...o });

describe('déclarer', () => {
  test('un point par appel, numéroté dans sa session, gardé sur disque', () => {
    const f = file(), s = new Attention(f);
    expect(s.add(A, 'note', '  une limite\nconnue  ', 'HD-111111', NOW)).toEqual({ id: '1', kind: 'note', text: 'une limite connue', ticket: 'HD-111111', at: NOW, ack: null });
    expect(s.add(A, 'default', 'option A appliquée de fait', undefined, NOW + 1)).toMatchObject({ id: '2', kind: 'default', ticket: null });
    expect(s.add(B, undefined, 'autre session', null, NOW)).toMatchObject({ id: '1', kind: 'note' });
    expect(new Attention(f).of(A).map((p) => p.id)).toEqual(['1', '2']);
    expect(Object.keys(JSON.parse(readFileSync(f, 'utf8')))).toEqual([A, B]);
  });
  test('le même texte, pas encore vu, n\'est pas déclaré deux fois', () => {
    const s = new Attention(file());
    const p = s.add(A, 'note', 'une limite', null, NOW) as Point;
    expect(s.add(A, 'note', 'une  limite', null, NOW + 5)).toBe(p);
    expect(s.of(A)).toHaveLength(1);
    s.ack(A, '1', 'seen', NOW + 6);
    expect(s.add(A, 'note', 'une limite', null, NOW + 7)).toMatchObject({ id: '2' });   // déjà vu : c'est un nouveau signalement
  });
  test('refus : pas d\'identifiant de session, pas de texte, nature inconnue, trop de points', () => {
    const s = new Attention(file());
    expect(typeof s.add('pas-un-id', 'note', 'x', null, NOW)).toBe('string');
    expect(typeof s.add(A, 'note', '   ', null, NOW)).toBe('string');
    expect(typeof s.add(A, 'urgent', 'x', null, NOW)).toBe('string');
    for (let i = 0; i < POINTS_PER_SESSION; i++) expect(typeof s.add(A, 'note', `point ${i}`, null, NOW)).toBe('object');
    expect(s.add(A, 'note', 'un de trop', null, NOW)).toContain('at most');
    expect(s.of(A)).toHaveLength(POINTS_PER_SESSION);
  });
  test('un texte trop long est coupé', () => {
    const p = new Attention(file()).add(A, 'note', 'x'.repeat(POINT_TEXT_MAX + 50), null, NOW) as Point;
    expect(p.text).toHaveLength(POINT_TEXT_MAX);
  });
});

describe('voir, confirmer, retirer', () => {
  test('« vu » sur un point, ou sur tous ; « confirmé » ne vaut que pour un choix par défaut', () => {
    const s = new Attention(file());
    s.add(A, 'note', 'une limite', null, NOW); s.add(A, 'default', 'option A', null, NOW); s.add(A, 'note', 'un coût', null, NOW);
    expect(s.open()).toEqual(new Set([A]));
    expect(s.ack(A, '1', 'confirmed', NOW + 1)).toBe(1);
    expect(s.of(A)[0]!.ack).toEqual({ at: NOW + 1, how: 'seen' });
    expect(s.ack(A, '2', 'confirmed', NOW + 2)).toBe(1);
    expect(s.of(A)[1]!.ack).toEqual({ at: NOW + 2, how: 'confirmed' });
    expect(s.ack(A, '2', 'seen', NOW + 3)).toBe(0);                 // déjà vu : l'heure ne bouge pas
    expect(s.open()).toEqual(new Set([A]));
    expect(s.ack(A, undefined, 'seen', NOW + 4)).toBe(1);
    expect(s.open().size).toBe(0);
    expect(s.ack(B, '1', 'seen', NOW)).toBe(0);
  });
  test('retirer un point ; le dernier parti, la session n\'a plus d\'entrée', () => {
    const f = file(), s = new Attention(f);
    s.add(A, 'note', 'une limite', null, NOW); s.add(A, 'note', 'un coût', null, NOW);
    expect(s.drop(A, '9')).toBe(false);
    expect(s.drop(A, '1')).toBe(true);
    expect(s.add(A, 'note', 'encore un', null, NOW)).toMatchObject({ id: '3' });   // un rang ne resert pas tant qu'un plus grand existe
    s.drop(A, '2'); s.drop(A, '3');
    expect(JSON.parse(readFileSync(f, 'utf8'))).toEqual({});
  });
});

describe('ce qui est gardé', () => {
  test('un point vu tombe après une semaine, un point jamais vu après deux mois', () => {
    const list = [pt({ id: '1' }), pt({ id: '2', ack: { at: NOW, how: 'seen' } }), pt({ id: '3', at: NOW - POINT_MAX_MS + DAY })];
    expect(keptPoints(list, NOW + DAY / 2).map((p) => p.id)).toEqual(['1', '2', '3']);
    expect(keptPoints(list, NOW + 2 * DAY).map((p) => p.id)).toEqual(['1', '2']);        // le 3, jamais vu, a passé deux mois
    expect(keptPoints(list, NOW + ACKED_KEEP_MS - 1).map((p) => p.id)).toEqual(['1', '2']);
    expect(keptPoints(list, NOW + ACKED_KEEP_MS + 1).map((p) => p.id)).toEqual(['1']);   // le 2, vu depuis une semaine
  });
  test('la vue de la page fait le ménage et l\'écrit', () => {
    const f = file(), s = new Attention(f);
    s.add(A, 'note', 'une limite', null, NOW); s.ack(A, '1', 'seen', NOW);
    s.add(B, 'note', 'autre', null, NOW);
    expect(Object.keys(s.view(NOW + ACKED_KEEP_MS + 1))).toEqual([B]);
    expect(Object.keys(JSON.parse(readFileSync(f, 'utf8')))).toEqual([B]);
  });
  test('un fichier abîmé ne casse rien : ce qui ne se lit pas est ignoré', () => {
    const f = file();
    writeFileSync(f, JSON.stringify({ [A]: [pt(), { id: 'x', text: 'sans rang' }, { id: '2', text: '', at: NOW }, 'rien'], 'pas-un-id': [pt()], [B]: 'rien' }));
    expect(new Attention(f).view(NOW)).toEqual({ [A]: [pt()] });
    writeFileSync(f, 'pas du json');
    expect(new Attention(f).view(NOW)).toEqual({});
    expect(readPoint({ id: '4', text: 't', at: NOW, kind: 'autre', ack: { at: NOW, how: 'autre' } })).toMatchObject({ kind: 'note', ack: { how: 'seen' } });
  });
});

describe('passation', () => {
  test('les points suivent la session neuve, à la suite des siens', () => {
    const s = new Attention(file());
    s.add(A, 'note', 'une limite', null, NOW); s.add(A, 'default', 'option A', null, NOW); s.ack(A, '1', 'seen', NOW);
    s.add(B, 'note', 'déjà là', null, NOW);
    s.move(A, B);
    expect(s.of(A)).toEqual([]);
    expect(s.of(B).map((p) => [p.id, p.text, !!p.ack])).toEqual([['1', 'déjà là', false], ['2', 'une limite', true], ['3', 'option A', false]]);
    s.move(A, B); s.move(B, B); s.move(B, 'pas-un-id');
    expect(s.of(B)).toHaveLength(3);
  });
});

describe('fermeture automatique', () => {
  const sess = (o: Record<string, unknown> = {}): Session => ({
    pid: 101, sessionId: A, title: 'Chantier A', status: 'idle', headless: false, done: false, git: { at: NOW, worktree: true }, prInfo: { state: 'MERGED' },
    statusSince: NOW - 90 * MIN, startedAt: NOW - 300 * MIN, ...o,
  }) as unknown as Session;
  const rule = parseAutoClose({ autoClose: { afterMinutes: 30 } });
  const plan = (flagged?: Set<string>) => autoClosePlan([sess()], rule, () => true, new Map(), new Map(), new Map(), NOW, flagged);
  test('un point pas encore vu la laisse ouverte, et dit pourquoi', () => {
    expect(plan()[0]).toMatchObject({ due: true, why: null });
    expect(plan(new Set([A]))[0]).toMatchObject({ due: false, at: null, why: 'point d’attention pas encore vu' });
    expect(plan(new Set([B]))[0]).toMatchObject({ due: true });
  });
});

describe('route et autres postes', () => {
  test('/api/attention : une action, permise à distance au propriétaire, relayée vers un autre poste', () => {
    expect(ACTIONS.has('/api/attention')).toBe(true);
    expect(REMOTE_OK.has('/api/attention')).toBe(false);
    expect(REMOTE_NEVER.has('/api/attention')).toBe(false);
    expect(PEER_POST.has('attention')).toBe(true);
  });
  test('d\'un autre poste, on ne garde que les points de ses sessions listées', () => {
    const h = peerHost({ now: NOW, attention: { [A]: [pt()], [B]: [pt()] } }, new Set([A]), NOW)!;
    expect(h.attention).toEqual({ [A]: [pt()] });
    expect(peerHost({ now: NOW }, new Set([A]), NOW)).not.toHaveProperty('attention');   // pair plus ancien
  });
});

describe('sd caveat', () => {
  test('le texte, la nature et le ticket ; les options se lisent où qu\'elles soient', () => {
    expect(parseArgs(['caveat', 'le', 'formulaire', 'ne', 'garantit', 'rien'])).toMatchObject({ cmd: 'caveat', text: 'le formulaire ne garantit rien', byDefault: false, ticket: '' });
    expect(parseArgs(['caveat', 'option A appliquée de fait', '--default', '--ticket', 'HD-111111'])).toMatchObject({ text: 'option A appliquée de fait', byDefault: true, ticket: 'HD-111111' });
    expect(parseArgs(['caveat', '--default', 'option A'])).toMatchObject({ text: 'option A', byDefault: true });
  });
  test('retirer un point par son rang, lister', () => {
    expect(parseArgs(['caveat', '--drop', '2'])).toMatchObject({ cmd: 'caveat', drop: '2', text: '' });
    expect(parseArgs(['caveats'])).toMatchObject({ cmd: 'caveats' });
    expect(parseArgs(['caveats', '--json'])).toMatchObject({ cmd: 'caveats', json: true });
  });
  test('mal écrit : sans texte, un rang qui n\'en est pas un, une option d\'une autre commande', () => {
    for (const bad of [['caveat'], ['caveat', '--default'], ['caveat', '--drop', 'deux'], ['caveat', '--drop', '2', 'et du texte'], ['caveats', 'x'], ['list', '--default'], ['send', 'aaaa', 'bonjour', '--ticket', 'HD-111111']]) {
      expect(typeof parseArgs(bad), bad.join(' ')).toBe('string');
    }
  });
  test('une ligne par point', () => {
    expect(caveatRow({ id: '1', kind: 'note', text: 'une limite' })).toBe('1  note     unseen     une limite');
    expect(caveatRow({ id: '2', kind: 'default', text: 'option A', ticket: 'HD-111111', ack: { how: 'confirmed' } })).toBe('2  default  confirmed  option A  [HD-111111]');
    expect(caveatRow({ id: '3', kind: 'note', text: 'un coût', ack: { how: 'seen' } })).toBe('3  note     seen       un coût');
  });
});
