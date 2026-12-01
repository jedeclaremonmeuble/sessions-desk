// Demandes de la même panne : le lien publié par le lanceur (`sameAs`), les groupes qu'on en tire, l'état de chaque
// demande du groupe. Fonctions pures de launcher-view.ts ; numéros fictifs.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import type { Dashboard } from '../src/state.ts';
import { Launcher } from '../src/launcher.ts';
import { SAME_MAX, sameAsOf, sameGroups, sameState, sameView, type SameLink } from '../src/launcher-view.ts';

const links = (o: Record<string, unknown[]>): Map<string, SameLink[]> => new Map(Object.entries(o).map(([hd, v]) => [hd, sameAsOf(v, hd)]));

describe('sameAsOf : le lien tel que le lanceur le publie', () => {
  test('un numéro seul est « même panne » ; un objet dit sa nature', () => {
    expect(sameAsOf(['222222', 333333, { hd: '444444', kind: 'related' }, { hd: 555555 }], '111111'))
      .toEqual([{ hd: '222222', kind: 'same' }, { hd: '333333', kind: 'same' }, { hd: '444444', kind: 'related' }, { hd: '555555', kind: 'same' }]);
  });
  test('ni la demande elle-même, ni deux fois la même, ni une forme inattendue', () => {
    expect(sameAsOf(['111111', '222222', { hd: '222222', kind: 'related' }, 'HD-333333', '0', null, { hd: '444444', kind: 'autre' }, ['555555']], '111111'))
      .toEqual([{ hd: '222222', kind: 'same' }]);
    for (const v of [null, undefined, '222222', { hd: '222222' }, 42]) expect(sameAsOf(v, '111111')).toEqual([]);
  });
  test('borné', () => {
    expect(sameAsOf(Array.from({ length: 40 }, (_, i) => String(200000 + i)), '111111')).toHaveLength(SAME_MAX);
  });
});

describe('sameGroups : une panne, un groupe', () => {
  test('doublon : le lien se lit des deux côtés, même publié d’un seul', () => {
    const g = sameGroups(links({ '222222': ['111111'] }));
    expect(g.get('111111')).toEqual({ same: ['222222'], related: [] });
    expect(g.get('222222')).toEqual({ same: ['111111'], related: [] });
  });
  test('triplon, quadruplon : transitif, quel que soit le sens des liens', () => {
    const g = sameGroups(links({ '222222': ['111111'], '333333': ['222222'], '111111': ['444444'] }));
    expect(g.get('111111')!.same).toEqual(['222222', '333333', '444444']);
    expect(g.get('444444')!.same).toEqual(['111111', '222222', '333333']);
  });
  test('deux pannes : deux groupes ; une demande sans lien n’en a pas', () => {
    const g = sameGroups(links({ '222222': ['111111'], '555555': ['444444'], '666666': [] }));
    expect(g.get('222222')!.same).toEqual(['111111']);
    expect(g.get('555555')!.same).toEqual(['444444']);
    expect(g.has('666666')).toBe(false);
  });
  test('« lié » : dans les deux sens, sans transitivité, jamais dans le groupe de la même panne', () => {
    const g = sameGroups(links({ '333333': [{ hd: '111111', kind: 'related' }], '222222': ['111111'] }));
    expect(g.get('111111')).toEqual({ same: ['222222'], related: ['333333'] });
    expect(g.get('333333')).toEqual({ same: [], related: ['111111'] });
    expect(g.get('222222')).toEqual({ same: ['111111'], related: [] });
  });
  test('lié ET même panne par un autre chemin : la même panne l’emporte', () => {
    const g = sameGroups(links({ '111111': ['222222'], '222222': [{ hd: '111111', kind: 'related' }] }));
    expect(g.get('111111')).toEqual({ same: ['222222'], related: [] });
    expect(g.get('222222')).toEqual({ same: ['111111'], related: [] });
  });
});

describe('sameState : ce qu’un feu vert donné ailleurs fait de la demande', () => {
  test('ouverte, sans rien d’engagé : il la clôt', () => {
    for (const stage of ['diagnosis-held', 'diagnosis-failed', 'dev-failed', 'dev-abandoned', 'pr-closed']) expect(sameState({ stage })).toBe('open');
  });
  test('travail engagé : run en cours, dev en file ou en cours, PR ouverte — jamais close seule', () => {
    expect(sameState({ stage: 'diagnosis-held', running: true })).toBe('engaged');
    for (const stage of ['dev-queued', 'dev-running', 'pr-review', 'pr-awaiting-approval']) expect(sameState({ stage })).toBe('engaged');
    expect(sameState({ stage: 'diagnosing', pr: true })).toBe('engaged');
  });
  test('livrée ou en livraison ; déjà close ; inconnue du lanceur', () => {
    for (const stage of ['delivering', 'deploying', 'in-production']) expect(sameState({ stage })).toBe('shipped');
    expect(sameState({ stage: 'diagnosis-held', abandoned: true })).toBe('closed');
    expect(sameState({ stage: 'dev-running', waitingOn: 'recap' })).toBe('closed');
    expect(sameState({ stage: 'diagnosis-held', outside: true })).toBe('closed');
    expect(sameState({ stage: 'etape-nouvelle' })).toBe('unknown');
    expect(sameState({ stage: null })).toBe('unknown');
    expect(sameState(null)).toBe('unknown');
  });
});

describe('sameView : le groupe porté par la vue d’une demande', () => {
  test('chaque demande de la même panne avec son état ; rien sans groupe', () => {
    const g = sameGroups(links({ '222222': ['111111'], '333333': ['111111', { hd: '444444', kind: 'related' }] }));
    const info = (hd: string) => (hd === '222222' ? { stage: 'diagnosis-held' } : hd === '111111' ? { stage: 'dev-running' } : null);
    expect(sameView(g.get('333333'), info)).toEqual({ same: [{ hd: '111111', state: 'engaged' }, { hd: '222222', state: 'open' }], related: ['444444'] });
    expect(sameView(g.get('999999'), info)).toBeNull();
  });
});

// Dossier du lanceur fictif, faux pilote : aucune session réelle, aucun port.
describe('vue du lanceur : chaque demande porte son groupe', () => {
  const root = mkdtempSync(join(tmpdir(), 'sd-meme-panne-'));
  const now = Date.now(), HOUR = 3600000;
  const stamp = (ms: number): string => { const d = new Date(ms), p = (n: number): string => String(n).padStart(2, '0');
    return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}-${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}`; };
  const run = (hd: string, ago: number, phase: string): void => { mkdirSync(join(root, 'runs', 'HD-' + hd, stamp(now - ago) + '-' + phase), { recursive: true }); };
  // 111111 : la panne d'origine, diagnostic posé. 222222 et 333333 : diagnostiquées « même panne » ; 333333 a déjà une
  // PR ouverte. 444444 : seulement liée à 222222. 555555 : sans lien. 666666 : citée par 222222, inconnue du lanceur.
  run('111111', 3 * HOUR, 'diagnostic'); run('222222', 2 * HOUR, 'diagnostic'); run('333333', HOUR, 'dev'); run('444444', HOUR, 'diagnostic'); run('555555', HOUR, 'diagnostic');
  const g = (o: Record<string, unknown>): string => JSON.stringify(o), since = new Date(now - HOUR).toISOString();
  writeFileSync(join(root, 'stages.json'), JSON.stringify({ sent: {
    '111111': g({ stage: 'diagnosis-held', waitingOn: 'actor', since }),
    '222222': g({ stage: 'diagnosis-held', waitingOn: 'actor', since, sameAs: ['111111', 666666, { hd: '444444', kind: 'related' }] }),
    '333333': g({ stage: 'pr-awaiting-approval', waitingOn: 'actor', prNumber: 42, since, sameAs: [{ hd: '111111', kind: 'same' }] }),
    '444444': g({ stage: 'diagnosis-held', waitingOn: 'actor', since }),
    '555555': g({ stage: 'diagnosis-held', waitingOn: 'actor', since }),
  } }), 'utf8');
  const state = join(root, 'etat'); mkdirSync(state);
  const d = { cfg: { modules: { launcher: { root, cli: '', python: '' }, quota: null }, temp: root, suffix: '' }, sf: (n: string) => join(state, n),
    driver: { call: async () => [] }, openSessions: async () => [], sessionTags: () => null } as unknown as Dashboard;
  const launcher = new Launcher(d);
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  test('le groupe se lit depuis chaque demande, y compris celle qui n’a publié aucun lien', async () => {
    const v = await launcher.view(24, true);
    const same = (hd: string): unknown => (v.runs as { hd: string; view: { same?: unknown } }[]).find((r) => r.hd === hd)!.view.same;
    expect(same('111111')).toEqual({ same: [{ hd: '222222', state: 'open' }, { hd: '333333', state: 'engaged' }, { hd: '666666', state: 'unknown' }], related: [] });
    expect(same('222222')).toEqual({ same: [{ hd: '111111', state: 'open' }, { hd: '333333', state: 'engaged' }, { hd: '666666', state: 'unknown' }], related: ['444444'] });
    expect(same('444444')).toEqual({ same: [], related: ['222222'] });
    expect(same('555555')).toBeUndefined();
  });
});
