// Livraison demandée ou en cours (étape `delivering` de l'orchestrateur) : la page dit où en est la livraison. Les gestes
// proposés selon l'étape sont calculés par le serveur (server/test/launcher-view.test.ts). Fonctions PURES d'app.js, extraites du fichier servi — la page n'est pas un module.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const js = readFileSync(fileURLToPath(new URL('../../page/app.js', import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
function grab(name: string): string {
  const m = js.match(new RegExp('\\nfunction ' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n')) ?? js.match(new RegExp('\\nfunction ' + name + '\\([^)]*\\) \\{.*\\}\\n'));
  if (!m) throw new Error(name + ' introuvable dans la page');
  return m[0];
}
type Fns = { deliveringNote: (stage: string | null, since: number | null, mergeAt: number | null, now: number) => string | null };
const fns = new Function("const hhmm = t => 'HH:MM';" + grab('deliveringNote') + '\nreturn { deliveringNote };')() as Fns;

describe('étape delivering', () => {
  test('canAbandon : proposé tant qu’aucun correctif n’est en route ni livré', () => {
    const canAbandon = new Function(grab('canAbandon') + '\nreturn canAbandon;')() as (stage: string | null) => boolean;
    for (const stage of [null, 'diagnosis-held', 'diagnosis-skipped', 'diagnosis-failed', 'dev-abandoned', 'dev-failed', 'pr-closed']) expect(canAbandon(stage)).toBe(true);
    for (const stage of ['diagnosing', 'dev-queued', 'dev-running', 'pr-review', 'pr-awaiting-approval', 'delivering', 'deploying', 'in-production', 'reverting']) expect(canAbandon(stage)).toBe(false);
  });
  test('deliveryState : en production ou pas encore, dit en clair', () => {
    const deliveryState = new Function("const hhmm = t => 'HH:MM';" + grab('deliveryState') + '\nreturn deliveryState;')() as (stage: string | null, pr: unknown, pend?: { at: number | null } | null) => { look: string; text: string } | null;
    expect(deliveryState(null, 42)).toBeNull();
    expect(deliveryState('in-production', 42)).toMatchObject({ look: 'prod', text: expect.stringMatching(/^🚀 En production/) });
    // PR prête, recette ou relecture en cours : les boutons de livraison sont offerts, donc on dit que rien n'est livré.
    for (const stage of ['pr-awaiting-approval', 'pr-review']) expect(deliveryState(stage, 42)).toEqual({ look: 'onway', text: '⏳ Pas encore en production — PR #42 ouverte, pas encore livrée' });
    expect(deliveryState('dev-failed', 42)!.look).toBe('onway');
    expect(deliveryState('delivering', 42)).toMatchObject({ look: 'onway', text: expect.stringMatching(/^⏳ Pas encore en production — livraison/) });
    // Demandée, pas encore prise par le lanceur : l'ordre pris passe en tête, « pas encore en production » après.
    expect(deliveryState('delivering', 42, { at: 1 })).toEqual({ look: 'ordered', text: '✅ Livraison demandée à HH:MM — ordre pris, en attente du lanceur (prochaine passe) · PR #42 pas encore en production' });
    expect(deliveryState('delivering', null, { at: null })!.text).toBe('✅ Livraison demandée — ordre pris, en attente du lanceur (prochaine passe) · PR pas encore en production');
    expect(deliveryState('pr-awaiting-approval', 42, { at: 1 })!.look).toBe('onway');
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
});
