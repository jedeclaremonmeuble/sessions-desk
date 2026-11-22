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
  let gate: Promise<void> | null = null;
  const d = { cfg: { modules: { launcher: { root, cli: '', python: '' }, quota: null }, temp: root, suffix: '' },
    driver: { call: async () => { await gate; return []; } }, openSessions: async () => [] } as unknown as Dashboard;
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
});
