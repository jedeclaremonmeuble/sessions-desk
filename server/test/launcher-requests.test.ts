// Vue du lanceur « demandes entières » (/api/launcher?requests=1, la liste de la page) et journal de ce que
// l'utilisateur a donné depuis la page. Dossier du lanceur fictif, faux pilote : aucune session réelle, aucun port.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import type { Dashboard } from '../src/state.ts';
import { GIVEN_FILE_MAX, LAUNCHER_MODES, Launcher, WAIT_KEEP_MS, givenEntry, modeArgs, runLauncherMode } from '../src/launcher.ts';

const stamp = (ms: number): string => { const d = new Date(ms), p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}-${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}`; };

describe('vue du lanceur : demandes entières', () => {
  const root = mkdtempSync(join(tmpdir(), 'sd-demandes-'));
  const now = Date.now(), HOUR = 3600000, DAY = 24 * HOUR;
  const run = (hd: string, ago: number, phase: string): void => { mkdirSync(join(root, 'runs', 'HD-' + hd, stamp(now - ago) + '-' + phase), { recursive: true }); };
  // 111111 : PR à valider depuis 3 jours, aucun run depuis. 222222 : a tourné aujourd'hui, et il y a 4 jours.
  // 333333 : attend depuis 10 jours (hors délai). 444444 : livrée il y a 3 jours, plus rien d'attendu.
  run('111111', 4 * DAY, 'diagnostic'); run('111111', 3 * DAY, 'dev');
  run('222222', 4 * DAY, 'diagnostic'); run('222222', HOUR, 'suite');
  run('333333', 10 * DAY, 'diagnostic'); run('444444', 3 * DAY, 'merge');
  const g = (o: Record<string, unknown>): string => JSON.stringify(o);
  writeFileSync(join(root, 'stages.json'), JSON.stringify({ sent: {
    '111111': g({ stage: 'pr-awaiting-approval', waitingOn: 'actor', prNumber: 42, since: new Date(now - 3 * DAY).toISOString() }),
    '222222': g({ stage: 'diagnosis-held', waitingOn: 'actor', since: new Date(now - HOUR).toISOString() }),
    '333333': g({ stage: 'diagnosis-held', waitingOn: 'actor', since: new Date(now - WAIT_KEEP_MS - DAY).toISOString() }),
    '444444': g({ stage: 'in-production', waitingOn: 'recap', since: new Date(now - 3 * DAY).toISOString() }),
  } }), 'utf8');
  const state = join(root, 'etat'); mkdirSync(state);
  const d = { cfg: { modules: { launcher: { root, cli: '', python: '' }, quota: null }, temp: root, suffix: '' }, sf: (n: string) => join(state, n),
    driver: { call: async () => [] }, openSessions: async () => [], sessionTags: () => null } as unknown as Dashboard;
  const launcher = new Launcher(d);
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  // Les dossiers viennent d'être créés : leur date de modification est « maintenant ». La fenêtre de la vue se lit sur
  // la date du run (son nom) pour les runs, et sur la date du dossier pour la demande — d'où des runs datés par leur nom.
  const runsOf = async (whole: boolean): Promise<string[]> => ((await launcher.view(24, whole)).runs as { hd: string; phase: string }[]).map((r) => r.hd + ':' + r.phase).sort();

  test('sans « requests » : les runs de la fenêtre seulement, comme avant', async () => {
    expect(await runsOf(false)).toEqual(['222222:suite']);
  });
  test('avec : tous les runs de chaque demande retenue, dont celles qui attendent l’utilisateur', async () => {
    expect(await runsOf(true)).toEqual(['111111:dev', '111111:diagnostic', '222222:diagnostic', '222222:suite', '333333:diagnostic', '444444:merge']);
    const v = await launcher.view(24, true);
    const of = (hd: string): { view: { ball: string; todo: { kind: string } | null } } => (v.runs as { hd: string; view: { ball: string; todo: { kind: string } | null } }[]).find((r) => r.hd === hd)!;
    expect(of('111111').view).toMatchObject({ ball: 'user', todo: { kind: 'pr' } });
    expect(of('444444').view).toMatchObject({ ball: 'done', todo: null });
  });
  test('demandes passées aux modules : « flags » reçoit celles ni closes ni en production, « tracking » toutes, livrées comprises', async () => {
    launcher.invalidate(); await launcher.view(24, true);
    // 444444 est en production : absente de l'entrée de « flags », présente dans celle de « tracking ».
    expect(launcher.shownRequests()).not.toContain('444444');
    expect(launcher.shownAllRequests()).toContain('444444');
    expect([...launcher.shownRequests()].sort()).toEqual(['111111', '222222', '333333']);
    expect([...launcher.shownAllRequests()].sort()).toEqual(['111111', '222222', '333333', '444444']);
    expect(launcher.shownAllRequests()[0]).toBe('222222');                                                     // la plus récente d'abord
    // Les deux sondes reçoivent bien chacune sa liste (branchement de la boucle d'état, http.ts).
    const http = readFileSync(join(import.meta.dirname, '..', 'src', 'http.ts'), 'utf8');
    expect(http).toContain('this.flags.maybeRun(now, flagsSessions(st), fm, this.launcher.shownRequests())');
    expect(http).toContain('this.tracking.maybeRun(now, flagsSessions(st), tm, this.launcher.shownAllRequests())');
  });
  test('les deux vues ont chacune leur cache', async () => {
    expect((await runsOf(false)).length).toBe(1);
    expect((await runsOf(true)).length).toBe(6);
  });

  test('journal : un ordre accepté et une carte répondue se relisent dans la vue, le plus récent d’abord', async () => {
    expect((await launcher.view(24, true)).given).toEqual([]);
    launcher.noteGiven({ hd: '111111', order: 'go', text: '  charge  les agents\nà part ' }, { ok: true, message: 'HD-111111 : correctif en file\nsuite' });
    launcher.noteGiven({ hd: '111111', card: 7, answers: [{ questionId: 'decision', selected: ['go'], other: 'vas-y' }] }, { ok: true, launcher: 'travail en file' });
    launcher.noteGiven({ hd: 'pas-un-numero', order: 'go' }, { ok: true });
    launcher.invalidate();
    const given = (await launcher.view(24, true)).given as Record<string, unknown>[];
    expect(given.map((e) => e.order)).toEqual(['answer', 'go']);
    expect(given[1]).toMatchObject({ hd: '111111', order: 'go', text: 'charge les agents à part', said: 'HD-111111 : correctif en file' });
    expect(given[0]).toMatchObject({ card: '7', answers: [{ q: 'decision', picked: ['go'], other: 'vas-y' }], said: 'travail en file' });
  });
  test('journal trop gros : raccourci, les dernières lignes gardées', () => {
    writeFileSync(launcher.givenFile, (JSON.stringify({ at: 1, hd: '1', order: 'go', text: 'x'.repeat(400) }) + '\r\n').repeat(Math.ceil(GIVEN_FILE_MAX / 400)), 'utf8');
    launcher.noteGiven({ hd: '222222', order: 'review' }, { ok: true });
    const text = readFileSync(launcher.givenFile, 'utf8');
    expect(text.length).toBeLessThan(GIVEN_FILE_MAX / 2);
    expect(JSON.parse(text.trim().split(/\r?\n/).pop()!)).toMatchObject({ hd: '222222', order: 'review' });
  });
});

describe('réglages d’enchaînement : la commande du lanceur', () => {
  test('modeArgs : une clé et une valeur de la liste fermée, rien d’autre', () => {
    expect(modeArgs({ key: 'dev', value: 'relu' })).toEqual(['dev', 'relu']);
    expect(modeArgs({ key: 'recette', value: 'off' })).toEqual(['recette', 'off']);
    expect(modeArgs({ key: 'rework', value: 'on' })).toEqual(['rework', 'on']);
    expect(modeArgs({ key: 'triage', value: 'shadow' })).toEqual(['triage', 'shadow']);
    // Le merge sans relecture ne se règle pas depuis la page ; ni une commande qui n'est pas un réglage, ni une option.
    for (const j of [{ key: 'dev', value: 'merge' }, { key: 'merge', value: '111111' }, { key: 'recette', value: 'skip' }, { key: 'dev', value: '--help' },
      { key: 'constructor', value: 'on' }, { key: 'dev' }, { key: 'dev', value: ['pr'] }, { key: 7, value: 'on' }, null, [], 'dev pr'])
      expect(modeArgs(j), JSON.stringify(j)).toBeNull();
    expect(Object.keys(LAUNCHER_MODES).sort()).toEqual(['dev', 'recette', 'rework', 'triage']);
  });
  test('runLauncherMode : refus sans appeler la commande quand la demande est invalide ou le lanceur non configuré', async () => {
    expect(await runLauncherMode({ key: 'dev', value: 'merge' }, {}, { cli: 'x', python: 'python' })).toHaveProperty('error');
    expect(await runLauncherMode({ key: 'dev', value: 'pr' }, {}, { cli: '', python: 'python' })).toHaveProperty('error');
    expect(await runLauncherMode({ key: 'dev', value: 'pr' }, {}, { cli: 'Z:\\absent\\orchestrateur.py', python: 'python' })).toHaveProperty('error');
  });
});

describe('givenEntry : une ligne du journal', () => {
  test('bornée et nettoyée', () => {
    expect(givenEntry({ hd: '111111', order: 'merge', confirm: true, adoptHead: 'a'.repeat(40) }, { ok: true, message: 'livraison enregistrée' }, 5))
      .toEqual({ at: 5, hd: '111111', order: 'merge', value: '', text: '', adopt: true, said: 'livraison enregistrée' });
    expect((givenEntry({ hd: '111111', order: 'abandon', text: 'y'.repeat(900) }, {}, 5) as { text: string }).text).toHaveLength(500);
    expect(givenEntry({ hd: '111111', order: 'verdict', value: 'partiel' }, {}, 5)).toMatchObject({ order: 'verdict', value: 'partiel' });
  });
  test('demande illisible : rien', () => {
    for (const j of [null, [], 'go', { order: 'go' }, { hd: '0', order: 'go' }, { hd: '111111', order: 'GO; rm' }, { hd: '111111' }]) expect(givenEntry(j, {}, 5), JSON.stringify(j)).toBeNull();
  });
});
