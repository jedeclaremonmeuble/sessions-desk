// Cache de 15 s de la vue du lanceur : un ordre (livrer la PR…) le vide, et une vue qui LISAIT l'état pendant l'ordre
// ne le remplit pas avec l'étape d'avant — la page gardait « PR à valider » et « Livrer la PR » après le clic.
// Dossier du lanceur fictif, faux pilote : aucune session réelle, aucun port.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import type { Dashboard } from '../src/state.ts';
import { Launcher } from '../src/launcher.ts';

describe('vue du lanceur : cache et ordre', () => {
  const root = mkdtempSync(join(tmpdir(), 'sd-lanceur-'));
  mkdirSync(join(root, 'runs', 'HD-111111', '20260101-100000-dev'), { recursive: true });
  const stage = (s: string): void => writeFileSync(join(root, 'stages.json'),
    JSON.stringify({ sent: { '111111': JSON.stringify({ stage: s, waitingOn: 'runner', prNumber: 42, since: '2026-01-01T10:00:00Z' }) } }), 'utf8');
  // La liste des process est la seule attente de la vue : le test la tient ouverte le temps de passer un ordre.
  let gate: Promise<void> | null = null; let reads = 0;   // reads : une lecture complète de la vue = un appel au pilote
  const d = { cfg: { modules: { launcher: { root, cli: '', python: '' }, quota: null }, temp: root, suffix: '' },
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
  test('une vue commencée avant l’ordre ne remet pas l’ancienne étape en cache', async () => {
    stage('pr-awaiting-approval'); launcher.invalidate();
    let open!: () => void; gate = new Promise((r) => { open = r; });
    const before = seen();                       // a lu stages.json, attend les process
    stage('delivering'); launcher.invalidate();  // l'ordre : la commande écrit l'étape, puis le cache est vidé
    open(); gate = null;
    expect(await before).toBe('pr-awaiting-approval');
    expect(await seen()).toBe('delivering');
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
});
