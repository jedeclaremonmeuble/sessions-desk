// Livraison demandée ou en cours (étape `delivering` de l'orchestrateur) : la page dit où en est la livraison. Les gestes
// proposés selon l'étape sont calculés par le serveur (server/test/launcher-view.test.ts). Fonctions PURES d'app.js, extraites du fichier servi — la page n'est pas un module.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');
function grab(name: string): string {
  const m = js.match(new RegExp('\\nfunction ' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n')) ?? js.match(new RegExp('\\nfunction ' + name + '\\([^)]*\\) \\{.*\\}\\n'));
  if (!m) throw new Error(name + ' introuvable dans la page');
  return m[0];
}
type Fns = { deliveringNote: (stage: string | null, since: number | null, mergeAt: number | null, now: number) => string | null };
const fns = new Function("const hhmm = t => 'HH:MM';" + grab('deliveringNote') + '\nreturn { deliveringNote };')() as Fns;

describe('questions restées sans réponse à la livraison', () => {
  type Open = { n: number; text: string } | null;
  const openAtDelivery = new Function('const T = (fr) => fr;' + grab('openAtDelivery') + '\nreturn openAtDelivery;')() as (band: unknown, cards: unknown) => Open;
  const q = { kind: 'question' }, arb = { kind: 'arbitrage' }, flag = { kind: 'flag' }, go = { kind: 'validation' }, kpi = { kind: 'kpi' };
  test('PR ouverte ou livraison en cours, des cartes de questions attendent : dit, avec leur nombre', () => {
    expect(openAtDelivery({ look: 'onway', kind: 'pr-open' }, [q])).toMatchObject({ n: 1 });
    expect(openAtDelivery({ look: 'onway', kind: 'pr-open' }, [q])!.text).toContain('En livraison avec 1 question restée sans réponse');
    expect(openAtDelivery({ look: 'prod', kind: 'in-production' }, [q, arb])!.text).toContain('Livrée avec 2 questions restées sans réponse');
  });
  test('le flag à allumer, le tableau de suivi et le feu vert ne sont pas des questions sur ce qui a été codé', () => {
    expect(openAtDelivery({ look: 'prod', kind: 'in-production' }, [flag])).toBeNull();
    expect(openAtDelivery({ look: 'onway', kind: 'pr-open' }, [go, flag])).toBeNull();
    expect(openAtDelivery({ look: 'prod', kind: 'in-production' }, [flag, q])).toMatchObject({ n: 1 });
    // Tableau de suivi : une étape facultative posée après la livraison, pas un choix tranché par défaut.
    expect(openAtDelivery({ look: 'prod', kind: 'merged-outside' }, [kpi])).toBeNull();
    expect(openAtDelivery({ look: 'prod', kind: 'in-production' }, [kpi, q])).toMatchObject({ n: 1 });
    // Réglage à poser en production : même nature que le flag à allumer.
    expect(openAtDelivery({ look: 'prod', kind: 'in-production' }, [{ kind: 'setting' }])).toBeNull();
    expect(openAtDelivery({ look: 'prod', kind: 'in-production' }, [{ kind: 'setting' }, q])).toMatchObject({ n: 1 });
    // Code en production, flag éteint : la PR est livrée, les questions restées ouvertes se disent pareil.
    expect(openAtDelivery({ look: 'dark', kind: 'in-production', flagsOff: ['mon-flag'] }, [flag, q])!.text).toContain('Livrée avec 1 question restée sans réponse');
  });
  test('rien n\'est livré, ou aucune carte : rien', () => {
    expect(openAtDelivery({ look: 'none', kind: 'no-fix' }, [q])).toBeNull();
    expect(openAtDelivery({ look: 'failed', kind: 'deploy-failed' }, [q])).toBeNull();
    expect(openAtDelivery(null, [q])).toBeNull();
    for (const c of [[], null, undefined, [null]]) expect(openAtDelivery({ look: 'prod', kind: 'in-production' }, c)).toBeNull();
  });
});

describe('étape delivering', () => {
  test('deliveryState : le cas dit par le serveur, mis en mots', () => {
    type Band = { look: string; kind: string };
    const deliveryState = new Function("const hhmm = t => 'HH:MM';" + grab('deliveryState') + '\nreturn deliveryState;')() as (band: Band | null, stage: string | null, pr: unknown, pend?: { at: number | null } | null, kinds?: string[]) => { look: string; text: string } | null;
    const say = (look: string, kind: string, pr: unknown = 42) => deliveryState({ look, kind }, 'etape', pr);
    // Demande sans étape, ou vue absente : pas de bandeau.
    expect(deliveryState(null, null, 42)).toBeNull();
    expect(say('prod', 'in-production')).toEqual({ look: 'prod', text: '🚀 En production — livrée et déployée' });
    // Flags de la livraison, dits par le serveur : éteint — le code est déployé, la fonction n'est pas active ; allumé — nommé.
    const flagged = deliveryState as unknown as (b: unknown, st: string, pr: unknown) => { look: string; text: string };
    expect(flagged({ look: 'dark', kind: 'in-production', flagsOff: ['mon-flag'] }, 'in-production', 42)).toEqual({ look: 'dark', text: '📦 En production, inactive — code déployé, flag mon-flag éteint en production' });
    expect(flagged({ look: 'dark', kind: 'in-production', flagsOff: ['a', 'b'], flagsOn: ['c'] }, 'in-production', 42).text).toBe('📦 En production, inactive — code déployé, flags a, b éteints en production');
    expect(flagged({ look: 'prod', kind: 'in-production', flagsOn: ['mon-flag'] }, 'in-production', 42)).toEqual({ look: 'prod', text: '🚀 En production — livrée et déployée · flag mon-flag allumé' });
    expect(flagged({ look: 'prod', kind: 'in-production', flagsOn: ['a', 'b'] }, 'in-production', 42).text).toBe('🚀 En production — livrée et déployée · flags a, b allumés');
    // Réglage de configuration pas encore posé en production : le bandeau le nomme, que des flags soient dits ou non.
    const withSettings = deliveryState as unknown as (b: unknown, st: string, pr: unknown, pend: null, kinds: null, flags: string, settings: unknown) => { look: string; text: string };
    expect(withSettings({ look: 'prod', kind: 'in-production' }, 'in-production', 42, null, null, '', ['Droit d’exporter'])).toEqual({ look: 'prod', text: '🚀 En production — livrée et déployée · ⚙️ réglage à poser en production : Droit d’exporter' });
    expect(withSettings({ look: 'dark', kind: 'in-production', flagsOff: ['a'] }, 'in-production', 42, null, null, '', ['x', 'y']).text).toBe('📦 En production, inactive — code déployé, flag a éteint en production · ⚙️ réglages à poser en production : x, y');
    expect(withSettings({ look: 'prod', kind: 'in-production' }, 'in-production', 42, null, null, '', []).text).toBe('🚀 En production — livrée et déployée');
    expect(withSettings({ look: 'onway', kind: 'deploying' }, 'deploying', 42, null, null, '', ['x']).text).not.toContain('réglage');
    // Hors production, ces champs ne disent rien.
    expect(flagged({ look: 'onway', kind: 'deploying', flagsOff: ['mon-flag'] }, 'deploying', 42).text).not.toContain('mon-flag');
    // L'étiquette de l'étape le dit aussi : « en production » seul se lisait « active ».
    const stageWord = new Function("const STAGE_FR = { 'in-production': 'en production', 'deploying': 'en déploiement' };" + grab('stageWord') + '\nreturn stageWord;')() as (v: unknown) => string;
    expect(stageWord({ stage: 'in-production', band: { look: 'dark', kind: 'in-production', flagsOff: ['mon-flag'] } })).toBe('en production, flag éteint');
    expect(stageWord({ stage: 'in-production', band: { look: 'prod', kind: 'in-production', flagsOn: ['mon-flag'] } })).toBe('en production');
    expect(stageWord({ stage: 'in-production', band: null })).toBe('en production');
    expect(stageWord({ stage: 'etape-nouvelle' })).toBe('etape-nouvelle');
    for (const v of [null, {}, { stage: null }]) expect(stageWord(v)).toBe('');
    // PR prête, recette ou relecture en cours : les boutons de livraison sont offerts, donc on dit que rien n'est livré.
    expect(say('onway', 'pr-open')).toEqual({ look: 'onway', text: '⏳ Pas encore en production — PR #42 ouverte, pas encore livrée' });
    expect(say('onway', 'delivering')).toEqual({ look: 'onway', text: '⏳ Pas encore en production — livraison de la PR #42 en cours' });
    // Demandée, pas encore prise par le lanceur : l'ordre pris passe en tête, « pas encore en production » après.
    const delivering = { look: 'onway', kind: 'delivering' };
    expect(deliveryState(delivering, 'delivering', 42, { at: 1 })).toEqual({ look: 'ordered', text: '✅ Livraison demandée à HH:MM — ordre pris, en attente du lanceur (prochaine passe) · PR #42 pas encore en production' });
    expect(deliveryState(delivering, 'delivering', null, { at: null })!.text).toBe('✅ Livraison demandée — ordre pris, en attente du lanceur (prochaine passe) · PR pas encore en production');
    expect(deliveryState({ look: 'onway', kind: 'pr-open' }, 'pr-review', 42, { at: 1 })!.look).toBe('onway');
    expect(say('onway', 'deploying', null)).toEqual({ look: 'onway', text: '⏳ Pas encore en production — PR mergée, déploiement en cours' });
    expect(say('failed', 'deploy-failed')).toEqual({ look: 'failed', text: '⚠️ Pas en production — PR #42 mergée, mais le déploiement a échoué' });
    expect(say('failed', 'deploy-unknown')!.text).toBe('⚠️ PR #42 mergée, mais pas vue en production');
    expect(say('failed', 'rollback')!.text).toMatch(/^↩️ Retour arrière en cours/);
    expect(say('none', 'pr-closed')).toEqual({ look: 'none', text: '⛔ Rien en production — PR #42 fermée sans merge' });
    expect(say('none', 'dev-abandoned')!.text).toBe('⛔ Rien en production — dev abandonné');
    expect(say('none', 'handled', null)).toEqual({ look: 'none', text: '✔ Demande traitée hors du lanceur — plus rien n’est attendu' });
    // PR mergée hors du lanceur : son numéro vient du bandeau, pas de l'attente (le lanceur n'en connaît pas).
    expect(deliveryState({ look: 'prod', kind: 'merged-outside', pr: 4320 } as Band, 'diagnosis-held', null)).toEqual({ look: 'prod', text: '🚀 Livrée hors du lanceur — PR #4320 mergée' });
    expect(say('none', 'diagnosis-skipped')!.text).toBe('⛔ Rien en production — diagnostic écarté');
    expect(say('none', 'no-fix', null)).toEqual({ look: 'none', text: '⏳ Pas encore en production — aucun correctif prêt' });
    // Diagnostic sans correctif de code : le bandeau dit la conclusion au lieu de « pas encore en production ».
    expect(deliveryState({ look: 'none', kind: 'nothing-to-fix' }, 'etape', null, null, ['none', 'external', 'bidule'])).toEqual({ look: 'none', text: '🔎 Pas de correctif dans l’outil — rien à corriger dans l’outil, cause extérieure : un geste peut rester à faire ailleurs, à lire dans la note avant de clore' });
    expect(deliveryState({ look: 'none', kind: 'nothing-to-fix' }, 'etape', null, null, ['usage'])!.text).toBe('✔ Pas de correctif à lancer — question d’usage : il reste à clore la demande');
    expect(say('none', 'nothing-to-fix', null)!.text).toBe('✔ Pas de correctif à lancer : il reste à clore la demande');
    expect(deliveryState({ look: 'none', kind: 'manual-fix' }, 'etape', null, null, ['config', 'data'])!.text).toBe('🔧 Pas de correctif de code — geste à faire à la main (configuration, données)');
    // Correctif à nous, hors du code de l'outil (infrastructure, autre dépôt) : un geste à la main, nommé.
    expect(deliveryState({ look: 'none', kind: 'manual-fix' }, 'etape', null, null, ['infra'])!.text).toBe('🔧 Pas de correctif de code — geste à faire à la main (infrastructure ou autre dépôt)');
    // Étape inconnue de cette version : dite telle quelle, rien n'est affirmé de la livraison.
    const withFlags = deliveryState as unknown as (b: unknown, st: string, pr: unknown, pend: unknown, kinds: string[], flags: string) => { text: string };
    expect(withFlags({ look: 'none', kind: 'manual-fix' }, 'etape', null, null, ['flag'], 'mon-flag — dev allumé').text).toBe('🔧 Pas de correctif de code — geste à faire à la main (feature flag : mon-flag — dev allumé)');
    expect(withFlags({ look: 'none', kind: 'manual-fix' }, 'etape', null, null, ['flag'], '').text).toBe('🔧 Pas de correctif de code — geste à faire à la main (feature flag)');
    expect(withFlags({ look: 'none', kind: 'manual-fix' }, 'etape', null, null, ['config'], 'mon-flag').text).not.toContain('mon-flag');
    expect(deliveryState({ look: 'none', kind: 'unknown' }, 'etape-nouvelle', 42)).toEqual({ look: 'none', text: '❔ Étape « etape-nouvelle » inconnue de cette version de la page' });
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
