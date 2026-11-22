// Livraison demandée ou en cours (étape `delivering` de l'orchestrateur) : la page ne repropose plus « Livrer la PR » et
// dit où en est la livraison. Fonctions PURES d'app.js, extraites du fichier servi — la page n'est pas un module.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const js = readFileSync(fileURLToPath(new URL('../../page/app.js', import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
function grab(name: string): string {
  const m = js.match(new RegExp('\\nfunction ' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n')) ?? js.match(new RegExp('\\nfunction ' + name + '\\([^)]*\\) \\{.*\\}\\n'));
  if (!m) throw new Error(name + ' introuvable dans la page');
  return m[0];
}
type Wait = { stage: string; since?: number };
type Fns = { runOrders: (phase: string, stage: string | null, pr: unknown) => string[];
  deliveringNote: (stage: string | null, since: number | null, mergeAt: number | null, now: number) => string | null;
  deliveringWait: (it: { runs?: { wait?: Wait | null }[] }) => Wait | null };
const fns = new Function("const hhmm = t => 'HH:MM';" + ['runOrders', 'deliveringNote', 'deliveringWait'].map(grab).join('\n')
  + '\nreturn { runOrders, deliveringNote, deliveringWait };')() as Fns;

describe('étape delivering', () => {
  test('runOrders : plus aucun geste de livraison, quel que soit le run affiché', () => {
    for (const phase of ['dev', 'relecture', 'recette', 'reprise', 'conflit', 'merge']) expect(fns.runOrders(phase, 'delivering', 42)).toEqual([]);
    expect(fns.runOrders('diagnostic', 'delivering', 42)).toEqual(['verdict']);
    // Avant la demande de livraison, rien ne change.
    expect(fns.runOrders('relecture', 'pr-awaiting-approval', 42)).toEqual(['merge', 'review', 'recette-skip', 'rework']);
  });
  test('runOrders : pas de second feu vert sur un run go, sauf dev mort', () => {
    expect(fns.runOrders('go', null, null)).toEqual([]);
    // Dev en échec : le go seul retombe souvent sur la même panne ⇒ la reprise en session est offerte à côté.
    expect(fns.runOrders('go', 'dev-failed', null)).toEqual(['go', 'session']);
    expect(fns.runOrders('dev', 'dev-failed', 42)).toEqual(['go', 'session']);
    expect(fns.runOrders('go', 'dev-abandoned', null)).toEqual(['go']);
    expect(fns.runOrders('diagnostic', null, null)).toEqual(['go', 'verdict']);
  });
  test('orderStage : sans attente publiée, un dev mort se lit dans l’étape de la demande', () => {
    const orderStage = new Function(grab('orderStage') + '\nreturn orderStage;')() as (wait: Wait | null, runStage: string | null) => string | null;
    expect(orderStage({ stage: 'pr-awaiting-approval' }, 'dev-abandoned')).toBe('pr-awaiting-approval');
    for (const stage of ['dev-abandoned', 'dev-failed', 'pr-closed']) expect(orderStage(null, stage)).toBe(stage);
    for (const stage of [null, 'in-production', 'diagnosis-held']) expect(orderStage(null, stage)).toBeNull();
    // Le run dev d'une demande abandonnée, ou dont la PR est fermée : plus aucun geste de PR, un nouveau go seulement.
    for (const stage of ['dev-abandoned', 'pr-closed']) expect(fns.runOrders('dev', orderStage(null, stage), 42)).toEqual(['go']);
  });
  test('canAbandon : proposé tant qu’aucun correctif n’est en route ni livré', () => {
    const canAbandon = new Function(grab('canAbandon') + '\nreturn canAbandon;')() as (stage: string | null) => boolean;
    for (const stage of [null, 'diagnosis-held', 'diagnosis-skipped', 'diagnosis-failed', 'dev-abandoned', 'dev-failed', 'pr-closed']) expect(canAbandon(stage)).toBe(true);
    for (const stage of ['diagnosing', 'dev-queued', 'dev-running', 'pr-review', 'pr-awaiting-approval', 'delivering', 'deploying', 'in-production', 'reverting']) expect(canAbandon(stage)).toBe(false);
  });
  test('deliveryState : en production ou pas encore, dit en clair', () => {
    const deliveryState = new Function(grab('deliveryState') + '\nreturn deliveryState;')() as (stage: string | null, pr: unknown) => { look: string; text: string } | null;
    expect(deliveryState(null, 42)).toBeNull();
    expect(deliveryState('in-production', 42)).toMatchObject({ look: 'prod', text: expect.stringMatching(/^🚀 En production/) });
    // PR prête, recette ou relecture en cours : les boutons de livraison sont offerts, donc on dit que rien n'est livré.
    for (const stage of ['pr-awaiting-approval', 'pr-review']) expect(deliveryState(stage, 42)).toEqual({ look: 'onway', text: '⏳ Pas encore en production — PR #42 ouverte, pas encore livrée' });
    expect(deliveryState('dev-failed', 42)!.look).toBe('onway');
    expect(deliveryState('delivering', 42)).toMatchObject({ look: 'onway', text: expect.stringMatching(/^⏳ Pas encore en production — livraison/) });
    expect(deliveryState('deploying', null)).toMatchObject({ look: 'onway', text: '⏳ Pas encore en production — PR mergée, déploiement en cours' });
    expect(deliveryState('deploy-failed', 42)!.look).toBe('failed');
    expect(deliveryState('pr-closed', 42)).toEqual({ look: 'none', text: '⛔ Rien en production — PR #42 fermée sans merge' });
    expect(deliveryState('diagnosis-held', null)).toEqual({ look: 'none', text: '⏳ Pas encore en production — aucun correctif prêt' });
  });
  test('goHeldFor :pas de go tant que le dernier run est celui de la carte répondue', () => {
    const goHeldFor = new Function(grab('goHeldFor') + '\nreturn goHeldFor;')() as (h: Map<string, string>, hd: unknown, d: string | null) => boolean;
    const held = new Map([['111111', 'run-diag']]);
    expect(goHeldFor(held, 111111, 'run-diag')).toBe(true);
    expect(goHeldFor(held, '111111', 'run-go')).toBe(false);
    expect(goHeldFor(held, '222222', 'run-diag')).toBe(false);
    expect(goHeldFor(held, '111111', null)).toBe(false);
  });
  test('deliveringNote : demandée, puis en cours depuis le début du run de livraison', () => {
    const t0 = 1_000_000_000_000;
    expect(fns.deliveringNote('pr-awaiting-approval', t0, null, t0)).toBeNull();
    expect(fns.deliveringNote('delivering', t0, null, t0 + 20_000)).toMatch(/^🚀 Livraison demandée à HH:MM — le lanceur la prend à sa prochaine passe\./);
    expect(fns.deliveringNote('delivering', t0, t0 + 40_000, t0 + 40_000 + 7 * 60_000)).toMatch(/^🚀 Livraison demandée à HH:MM — en cours depuis 7 min\./);
    expect(fns.deliveringNote('delivering', null, null, t0)).toMatch(/^🚀 Livraison le lanceur/);
  });
  test('deliveringWait : l’attente du dernier run, seulement si c’est une livraison', () => {
    const w = { stage: 'delivering', since: 1 };
    expect(fns.deliveringWait({ runs: [{ wait: null }, { wait: w }] })).toBe(w);
    expect(fns.deliveringWait({ runs: [{ wait: { stage: 'pr-awaiting-approval' } }] })).toBeNull();
    expect(fns.deliveringWait({})).toBeNull();
  });
});
