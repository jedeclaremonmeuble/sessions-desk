// Cache de 15 s de la vue du lanceur : un ordre (livrer la PR…) le vide, et une vue qui LISAIT l'état pendant l'ordre
// ne le remplit pas avec l'étape d'avant — la page gardait « PR à valider » et « Livrer la PR » après le clic.
// Dossier du lanceur fictif, faux pilote : aucune session réelle, aucun port.
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test, vi } from 'vitest';
import type { Dashboard } from '../src/state.ts';
import { Launcher, ORDER_HOT_MS, ORDER_HOT_TTL_MS, requestIdOfDir, runOfDir, runSessionTitle } from '../src/launcher.ts';
import { parseTickets } from '../src/tickets.ts';

/** Le module « tickets » du poste fictif : les demandes s'écrivent HD-<n>, leurs dossiers de runs aussi. */
const HD = parseTickets({ pattern: 'HD-(\\d{4,10})' });

describe('vue du lanceur : cache et ordre', () => {
  const root = mkdtempSync(join(tmpdir(), 'sd-lanceur-'));
  mkdirSync(join(root, 'runs', 'HD-111111', '20260101-100000-dev'), { recursive: true });
  const stage = (s: string): void => writeFileSync(join(root, 'stages.json'),
    JSON.stringify({ sent: { '111111': JSON.stringify({ stage: s, waitingOn: 'runner', prNumber: 42, since: '2026-01-01T10:00:00Z' }) } }), 'utf8');
  // La liste des process est la seule attente de la vue : le test la tient ouverte le temps de passer un ordre.
  let gate: Promise<void> | null = null; let reads = 0;   // reads : une lecture complète de la vue = un appel au pilote
  const d = { cfg: { modules: { launcher: { root, cli: '', python: '' }, quota: null, tickets: HD }, temp: root, suffix: '' },
    driver: { call: async () => { reads++; await gate; return []; } }, openSessions: async () => [], sessionTags: () => null } as unknown as Dashboard;
  const launcher = new Launcher(d);
  const seen = async (): Promise<unknown> => ((await launcher.view(24)).waiting as { stage: unknown }[])[0]?.stage;
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  test('sans ordre, la vue reste en cache ; invalidate() la fait relire', async () => {
    stage('pr-awaiting-approval');
    expect(await seen()).toBe('pr-awaiting-approval');
    stage('delivering');
    expect(await seen()).toBe('pr-awaiting-approval');
    launcher.invalidate();
    expect(await seen()).toBe('delivering');
  });
  test('après un ordre accepté, la vue relue trop tôt n’est gardée que 2 s : le lanceur écrit la suite après avoir répondu', async () => {
    const t0 = Date.now(), clock = vi.spyOn(Date, 'now');
    try {
      clock.mockReturnValue(t0);
      stage('pr-awaiting-approval'); launcher.expectChange();
      expect(await seen()).toBe('pr-awaiting-approval');          // la page relit aussitôt : encore l'étape d'avant
      stage('delivering');                                  // le lanceur publie, 3 s après sa réponse
      clock.mockReturnValue(t0 + 1000);
      expect(await seen()).toBe('pr-awaiting-approval');
      clock.mockReturnValue(t0 + ORDER_HOT_TTL_MS + 1);
      expect(await seen()).toBe('delivering');
      // Passé ORDER_HOT_MS, le cache de 15 s reprend.
      clock.mockReturnValue(t0 + ORDER_HOT_MS + 1); launcher.invalidate();
      expect(await seen()).toBe('delivering');
      stage('pr-review');
      clock.mockReturnValue(t0 + ORDER_HOT_MS + 10000);
      expect(await seen()).toBe('delivering');
    } finally { clock.mockRestore(); launcher.invalidate(); }
  });
  test('une vue commencée avant l’ordre ne remet pas l’ancienne étape en cache', async () => {
    stage('pr-awaiting-approval'); launcher.invalidate();
    let open!: () => void; gate = new Promise((r) => { open = r; });
    const before = seen();                       // a lu stages.json, attend les process
    stage('delivering'); launcher.invalidate();  // l'ordre : la commande écrit l'étape, puis le cache est vidé
    open(); gate = null;
    expect(await before).toBe('pr-awaiting-approval');
    expect(await seen()).toBe('delivering');
  });
  test('ordres déposés (fichiers d’ordre du lanceur) : lus dès l’ordre, l’étape du lanceur une fois les fichiers repris', async () => {
    stage('pr-awaiting-approval');
    const order = join(root, 'go', 'merge-111111.json');
    mkdirSync(join(root, 'go'), { recursive: true });
    writeFileSync(order, JSON.stringify({ id: 111111, action: 'merge', at: '2026-01-01T11:00:00Z' }), 'utf8');
    writeFileSync(join(root, 'go', 'review-111111.json'), '{}', 'utf8');   // relecture aussi déposée : la livraison l'emporte
    writeFileSync(join(root, 'go', 'abandon-111111.json'), '{}', 'utf8');  // ordre non lu
    launcher.invalidate();
    const w = ((await launcher.view(24)).waiting as { stage: unknown; since: unknown; dropped?: unknown }[])[0];
    expect(w).toMatchObject({ stage: 'delivering', since: Date.UTC(2026, 0, 1, 11), dropped: 'merge' });
    // La livraison reprise et refusée (le lanceur republie l'étape, avec son refus) : la relecture reste déposée
    // (date du fichier, faute de champ `at`).
    const refused = (kind: string): void => writeFileSync(join(root, 'stages.json'),
      JSON.stringify({ sent: { '111111': JSON.stringify({ stage: 'pr-awaiting-approval', waitingOn: 'actor', prNumber: 42, since: '2026-01-01T10:00:00Z', deliverRefusedKind: kind }) } }), 'utf8');
    rmSync(order); refused('technical'); launcher.invalidate();
    expect(((await launcher.view(24)).waiting as { stage: unknown; dropped?: unknown }[])[0]).toMatchObject({ stage: 'pr-review', dropped: 'review' });
    rmSync(join(root, 'go', 'review-111111.json'));
    // La passe du lanceur reprend le fichier et republie l'étape — c'est de nouveau la sienne.
    refused('conflict'); launcher.invalidate();
    expect(await seen()).toBe('pr-awaiting-approval');
    rmSync(join(root, 'go'), { recursive: true });
  });
  test('ordre repris avant que l’étape soit publiée : la demande ne retombe pas sur « PR à valider »', async () => {
    type W = { stage: unknown; dropped?: unknown; taken?: unknown };
    const first = async (): Promise<W | undefined> => { launcher.invalidate(); return ((await launcher.view(24)).waiting as W[])[0]; };
    stage('pr-awaiting-approval');
    const order = join(root, 'go', 'merge-111111.json');
    mkdirSync(join(root, 'go'), { recursive: true });
    writeFileSync(order, JSON.stringify({ id: 111111, action: 'merge', at: '2026-01-01T11:00:00Z' }), 'utf8');
    expect(await first()).toMatchObject({ stage: 'delivering', dropped: 'merge' });
    // Le lanceur prend l'ordre : fichier effacé, étape publiée plus tard dans sa passe.
    rmSync(order);
    expect(await first()).toMatchObject({ stage: 'delivering', dropped: 'merge', taken: true });
    stage('delivering');
    const w = await first();
    expect(w).toMatchObject({ stage: 'delivering' });
    expect(w!.dropped).toBeUndefined();
    // Ordre passé d'ici et repris dans la seconde : aucune vue n'a vu son fichier.
    stage('pr-awaiting-approval'); await first();
    launcher.noteOrder('111111', 'merge');
    expect(await first()).toMatchObject({ stage: 'delivering', dropped: 'merge', taken: true });
    // Refusé à la reprise : l'étape republiée (ici son refus) refait foi.
    writeFileSync(join(root, 'stages.json'), JSON.stringify({ sent: { '111111': JSON.stringify({ stage: 'pr-awaiting-approval', waitingOn: 'actor', prNumber: 42, since: '2026-01-01T10:00:00Z', deliverRefusedKind: 'technical' }) } }), 'utf8');
    expect(await first()).toMatchObject({ stage: 'pr-awaiting-approval' });
    // Un ordre que la vue ne lit pas (go, abandon) n'est pas retenu.
    stage('pr-awaiting-approval'); launcher.noteOrder('111111', 'go'); launcher.noteOrder('111111', 'abandon');
    expect(await first()).toMatchObject({ stage: 'pr-awaiting-approval' });
    rmSync(join(root, 'go'), { recursive: true });
  });
  test('une entrée par fenêtre : deux fenêtres demandées en alternance ne se chassent pas', async () => {
    launcher.invalidate(); reads = 0;
    for (const h of [24, 48, 24, 48, 24, 48]) await launcher.view(h);
    expect(reads).toBe(2);
  });
  test('un ordre vide toutes les fenêtres', async () => {
    stage('pr-awaiting-approval'); launcher.invalidate();
    await launcher.view(24); await launcher.view(48);
    stage('delivering'); launcher.invalidate();
    for (const h of [24, 48]) expect(((await launcher.view(h)).waiting as { stage: unknown }[])[0]?.stage).toBe('delivering');
  });
  test('quatre fenêtres gardées au plus : la plus ancienne est relue', async () => {
    launcher.invalidate(); reads = 0;
    for (const h of [1, 2, 3, 4, 5]) await launcher.view(h);
    await launcher.view(5); await launcher.view(2);
    expect(reads).toBe(5);
    await launcher.view(1);
    expect(reads).toBe(6);
  });
  test('identifiant de session d’un run : relu tant qu’il manque et que le transcript grandit, gardé une fois lu', async () => {
    // Un run d'aujourd'hui : celui de janvier est hors de toute fenêtre.
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
    const run = join(root, 'runs', 'HD-111111', stamp + '-dev'); mkdirSync(run, { recursive: true });
    const tr = join(run, 'transcript.jsonl');
    const sid = async (): Promise<unknown> => { launcher.invalidate(); return ((await launcher.view(24)).runs as { sessionId: unknown }[])[0]?.sessionId; };
    writeFileSync(tr, '{"type":"queue"}\n', 'utf8');
    expect(await sid()).toBeNull();
    writeFileSync(tr, '{"type":"queue"}\n{"type":"system","session_id":"11111111-1111-4111-8111-111111111111"}\n', 'utf8');
    expect(await sid()).toBe('11111111-1111-4111-8111-111111111111');
    writeFileSync(tr, '{"type":"queue"}\n{"type":"system","session_id":"22222222-2222-4222-8222-222222222222"}\n{"type":"x"}\n', 'utf8');
    expect(await sid()).toBe('11111111-1111-4111-8111-111111111111');
  });
  test('titre de la session d’un run : celui de la ligne du run, par l’état du lanceur (tout âge) ou par le transcript', async () => {
    expect(runSessionTitle('111111', 'dev', '  Corriger le calcul ', HD)).toBe('HD-111111 · dev — Corriger le calcul');
    expect(runSessionTitle('111111', 'dev', null, HD)).toBe('HD-111111 · dev');
    expect(runSessionTitle('111111', 'dev', null, parseTickets({ pattern: 'TK_(\\d+)' }))).toBe('TK_111111 · dev');
    expect(runSessionTitle('111111', 'dev', null, null)).toBe('111111 · dev');
    expect(runOfDir('C:\\lanceur\\runs\\HD-111111\\20260101-100000', HD)).toEqual({ hd: '111111', phase: 'diagnostic' });
    expect(runOfDir('/lanceur/runs/HD-111111/20260101-100000-dev-2/', HD)).toEqual({ hd: '111111', phase: 'dev-2' });
    expect(runOfDir('C:\\lanceur\\runs\\HD-111111', HD)).toBeNull();
    // Sans module « tickets » : les chiffres de la fin du nom du dossier ; un dossier sans chiffres n'est pas une demande.
    expect(runOfDir('C:\\lanceur\\runs\\HD-111111\\20260101-100000', null)).toEqual({ hd: '111111', phase: 'diagnostic' });
    expect(requestIdOfDir('TK_222222', null)).toBe('222222');
    expect(requestIdOfDir('brouillons', null)).toBeNull();
    expect(requestIdOfDir('TK_222222', HD)).toBeNull();
    // Motif plus étroit que les numéros réels (six chiffres, la demande en a sept) : le gabarit `ref` la reconnaît.
    expect(requestIdOfDir('HD-1111119', parseTickets({ pattern: 'HD-\\d{6}' }))).toBe('1111119');
    expect(requestIdOfDir('HD-brouillon', parseTickets({ pattern: 'HD-\\d{6}' }))).toBeNull();
    // Le run de janvier est hors de la fenêtre : seul l'état du lanceur donne son identifiant de session.
    const old = '44444444-4444-4444-8444-444444444444', recent = '55555555-5555-4555-8555-555555555555';
    writeFileSync(join(root, 'state.json'), JSON.stringify({ requests: { '111111': { title: 'Corriger le calcul',
      dev: { runDir: join(root, 'runs', 'HD-111111', '20260101-100000-dev'), sessionId: old.toUpperCase() } } } }), 'utf8');
    const stamp = new Date(Date.now() - 180000).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
    const run = join(root, 'runs', 'HD-444444', stamp + '-recette'); mkdirSync(run, { recursive: true });
    writeFileSync(join(run, 'transcript.jsonl'), `{"type":"system","session_id":"${recent}"}\n`, 'utf8');
    expect(launcher.sessionTitle(recent)).toBeNull();
    launcher.invalidate(); await launcher.view(24);
    expect(launcher.sessionTitle(old)).toBe('HD-111111 · dev — Corriger le calcul');
    expect(launcher.sessionTitle(recent)).toBe('HD-444444 · recette');
    expect(d.runTitle!(recent)).toBe('HD-444444 · recette');      // le tableau de bord le lit par là (openSessions)
    expect(launcher.sessionTitle('66666666-6666-4666-8666-666666666666')).toBeNull();
    rmSync(join(root, 'state.json')); rmSync(join(root, 'runs', 'HD-444444'), { recursive: true });
  });
  test('abandon refusé : le run `abandon` porte son échec, la vue publie le dernier refus de la demande', async () => {
    const stamp = new Date(Date.now() - 90000).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
    const run = join(root, 'runs', 'HD-555555', stamp + '-abandon'); mkdirSync(run, { recursive: true });
    writeFileSync(join(run, 'order.json'), '{}', 'utf8');
    writeFileSync(join(root, 'state.json'), JSON.stringify({ requests: { '555555': { title: 'Sujet', abandonRefused: [
      { at: '2026-01-01T09:00:00Z', motive: 'ancien', outcome: 'refused', detail: 'REFUSED: ancien refus' },
      { at: '2026-01-01T10:00:00Z', motive: 'plus d’intérêt', outcome: 'refused', detail: 'REFUSED: la demande porte déjà une issue (Fait)', runDir: run },
    ] } } }), 'utf8');
    launcher.invalidate();
    const v = await launcher.view(24);
    const r = (v.runs as { hd: string; phase: string; outcome: unknown; detail: unknown }[]).find((x) => x.hd === '555555')!;
    expect(r).toMatchObject({ phase: 'abandon', outcome: 'refused', detail: 'REFUSED: la demande porte déjà une issue (Fait)' });
    expect(v.abandonRefused).toEqual([{ hd: '555555', at: Date.UTC(2026, 0, 1, 10), reason: 'REFUSED: la demande porte déjà une issue (Fait)' }]);
    rmSync(join(root, 'state.json')); rmSync(join(root, 'runs', 'HD-555555'), { recursive: true });
  });
  test('dossier de lancement d’un run terminé : `cwdGone` quand il a disparu, revu à chaque vue', async () => {
    const stamp = new Date(Date.now() - 120000).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
    const run = join(root, 'runs', 'HD-333333', stamp + '-dev'); mkdirSync(run, { recursive: true });
    const cwd = join(root, 'worktree-du-run'); mkdirSync(cwd);
    const gone = async (): Promise<unknown> => { launcher.invalidate(); return ((await launcher.view(24)).runs as { hd: string; cwdGone: unknown }[]).find((x) => x.hd === '333333')!.cwdGone; };
    // Pas de ligne « init » : dossier inconnu, on ne dit rien.
    writeFileSync(join(run, 'transcript.jsonl'), '{"type":"system","session_id":"33333333-3333-4333-8333-333333333333"}\n', 'utf8');
    expect(await gone()).toBe(false);
    writeFileSync(join(run, 'transcript.jsonl'), JSON.stringify({ type: 'system', subtype: 'init', cwd, session_id: '33333333-3333-4333-8333-333333333333' }) + '\n', 'utf8');
    expect(await gone()).toBe(false);
    rmSync(cwd, { recursive: true });
    expect(await gone()).toBe(true);
    mkdirSync(cwd);
    expect(await gone()).toBe(false);
  });
  test('fichiers d’un run : gardés tant que le dossier et le transcript ne bougent pas, relus sinon et après dix minutes', async () => {
    const stamp = new Date(Date.now() - 60000).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
    const run = join(root, 'runs', 'HD-222222', stamp + '-dev'); mkdirSync(run, { recursive: true });
    const files = async (): Promise<string> => {
      launcher.invalidate();
      const r = ((await launcher.view(24)).runs as { hd: string; files: { name: string; size: number }[] }[]).find((x) => x.hd === '222222')!;
      return r.files.map((x) => `${x.name}:${x.size}`).join(' ');
    };
    // Un dossier modifié à l'instant n'est pas gardé (test suivant) : celui-ci le vieillit, à une date choisie.
    const aged = (secs: number): void => { const t = new Date(Date.now() - secs * 1000); utimesSync(run, t, t); };
    writeFileSync(join(run, 'transcript.jsonl'), 'a\n', 'utf8'); writeFileSync(join(run, 'result.md'), 'un', 'utf8'); aged(60);
    expect(await files()).toBe('result.md:2');
    // Fichier réécrit sur place, rien d'autre ne bouge : la liste gardée répond (limite connue, bornée à dix minutes).
    writeFileSync(join(run, 'result.md'), 'quatre', 'utf8');
    expect(await files()).toBe('result.md:2');
    // Le transcript grandit (le run écrit) : tout est relu.
    writeFileSync(join(run, 'transcript.jsonl'), 'a\nb\n', 'utf8');
    expect(await files()).toBe('result.md:6');
    // Un fichier de plus : la date du dossier change, la liste est relue.
    writeFileSync(join(run, 'pr.md'), 'titre', 'utf8'); aged(30);
    expect(await files()).toContain('pr.md:5');
    // Dix minutes plus tard, une réécriture sur place est vue.
    writeFileSync(join(run, 'result.md'), 'x', 'utf8');
    expect(await files()).toContain('result.md:6');
    vi.useFakeTimers({ now: Date.now() + 10 * 60000 + 1000, toFake: ['Date'] });
    try { expect(await files()).toContain('result.md:1'); } finally { vi.useRealTimers(); }
  });
  test('fichiers d’un run : un dossier modifié à l’instant n’est pas gardé — un fichier ajouté dans le même pas d’horloge est vu', async () => {
    const stamp = new Date(Date.now() - 60000).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
    const run = join(root, 'runs', 'HD-444444', stamp + '-dev'); mkdirSync(run, { recursive: true });
    const files = async (): Promise<string> => {
      launcher.invalidate();
      const r = ((await launcher.view(24)).runs as { hd: string; files: { name: string; size: number }[] }[]).find((x) => x.hd === '444444')!;
      return r.files.map((x) => `${x.name}:${x.size}`).join(' ');
    };
    // La même date de dossier avant et après l'ajout : ce que donne une horloge de système de fichiers qui n'a pas avancé.
    const t = new Date();
    writeFileSync(join(run, 'transcript.jsonl'), 'a\n', 'utf8'); writeFileSync(join(run, 'result.md'), 'un', 'utf8'); utimesSync(run, t, t);
    expect(await files()).toBe('result.md:2');
    writeFileSync(join(run, 'pr.md'), 'titre', 'utf8'); utimesSync(run, t, t);
    expect(await files()).toContain('pr.md:5');
  });
});
