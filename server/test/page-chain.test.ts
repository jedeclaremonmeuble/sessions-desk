// Enchaînements du lanceur (écran 🤖) : ce qui part seul d'une étape à la suivante selon ses quatre réglages, et où
// une demande attend l'utilisateur. Fonctions PURES d'app.js, extraites du fichier servi — la page n'est pas un module.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { LAUNCHER_MODES } from '../src/launcher.ts';

const js = readFileSync(fileURLToPath(new URL('../../page/app.js', import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
function grab(name: string): string {
  const m = js.match(new RegExp('\\nfunction ' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n'));
  if (!m) throw new Error(name + ' introuvable dans la page');
  return m[0];
}
const konst = (name: string): string => { const m = js.match(new RegExp('\\nconst ' + name + ' = [\\s\\S]*?;\\n')); if (!m) throw new Error(name + ' introuvable'); return m[0]; };
type Step = { key: string; label: string; who: string; note: string; mode?: string; value?: string };
type Fns = { chainOf: (m: unknown) => Step[]; chainSummary: (s: Step[] | null) => string; chainAfter: (kind: string, m: unknown, armed?: boolean) => string;
  standingText: (s: unknown) => { look: string; text: string } | null; givenLine: (x: unknown) => { head: string; more: string };
  guideOf: (g: Record<string, unknown>) => { text: string; next?: string }; MODE_VALUES: Record<string, string[]>; MODE_FR: Record<string, Record<string, string[]>> };
const T = (fr: string): string => fr;
const LOCALE = 'fr-FR', hhmm = (t: number): string => new Date(t).toISOString().slice(11, 16);
const fns = new Function('T', 'LOCALE', 'hhmm', konst('MODE_VALUES') + js.match(/\nconst MODE_FR = \{[\s\S]*?\n\};\n/)![0] + konst('STANDING_WAIT_FR') + konst('STANDING_DROP_FR') + konst('GIVEN_FR')
  + ['chainOf', 'chainSummary', 'chainAfter', 'askAbout', 'guideOf', 'standingText', 'givenLine'].map(grab).join('\n')
  + '\nreturn { chainOf, chainSummary, chainAfter, guideOf, standingText, givenLine, MODE_VALUES, MODE_FR };')(T, LOCALE, hhmm) as Fns;
const who = (m: unknown): Record<string, string> => Object.fromEntries(fns.chainOf(m).map((s) => [s.key, s.who]));

describe('chainOf : les étapes d’une demande, et qui déclenche chacune', () => {
  test('PR à valider, recette et reprise allumées : feu vert parfois, livraison toujours à l’utilisateur', () => {
    expect(who({ triage: 'shadow', devMode: 'pr', recetteMode: 'on', reworkMode: 'on' })).toEqual(
      { triage: 'off', diagnosis: 'auto', go: 'cond', dev: 'auto', review: 'auto', testing: 'auto', rework: 'auto', delivery: 'you', production: 'auto' });
  });
  test('développement « relu » : la livraison part seule sous conditions ; « merge » : toujours seule', () => {
    expect(who({ devMode: 'relu' }).delivery).toBe('cond');
    expect(who({ devMode: 'merge' }).delivery).toBe('auto');
  });
  test('rien de réglé (lanceur neuf) : tout ce qui se règle est éteint, le feu vert et la reprise attendent', () => {
    for (const m of [null, {}, { devMode: null, triage: null }])
      expect(who(m)).toEqual({ triage: 'off', diagnosis: 'auto', go: 'you', dev: 'off', review: 'off', testing: 'off', rework: 'you', delivery: 'you', production: 'auto' });
  });
  test('chaque étape réglable porte son réglage et sa valeur ; les autres n’en ont pas', () => {
    const steps = fns.chainOf({ triage: 'on', devMode: 'pr', recetteMode: 'off', reworkMode: 'on' });
    expect(steps.filter((s) => s.mode).map((s) => [s.key, s.mode, s.value])).toEqual([['triage', 'triage', 'on'], ['dev', 'dev', 'pr'], ['testing', 'recette', 'off'], ['rework', 'rework', 'on']]);
    for (const s of steps) expect(s.note.length, s.key).toBeGreaterThan(10);
  });
  test('les valeurs offertes par la page sont celles que le serveur accepte, chacune avec son nom et son effet', () => {
    expect(fns.MODE_VALUES).toEqual(Object.fromEntries(Object.entries(LAUNCHER_MODES).map(([k, v]) => [k, [...v]])));
    for (const [mode, values] of Object.entries(fns.MODE_VALUES)) for (const v of values) {
      expect(fns.MODE_FR[mode]![v]![0], mode + ' ' + v).toBeTruthy();
      expect(fns.MODE_FR[mode]![v]![1]!.length, mode + ' ' + v).toBeGreaterThan(20);
    }
  });
});

describe('chainSummary : où une demande attend l’utilisateur', () => {
  test('les étapes qui attendent toujours, puis celles qui attendent parfois', () => {
    expect(fns.chainSummary(fns.chainOf({ devMode: 'pr', recetteMode: 'on', reworkMode: 'on' }))).toBe('Avec ces réglages, une demande t’attend à : Livraison ; parfois à : Feu vert.');
    expect(fns.chainSummary(fns.chainOf({ devMode: 'relu', reworkMode: 'on' }))).toBe('Avec ces réglages, une demande t’attend parfois à : Feu vert, Livraison.');
    expect(fns.chainSummary(fns.chainOf({}))).toBe('Avec ces réglages, une demande t’attend à : Feu vert, Reprise, Livraison.');
    expect(fns.chainSummary([])).toBe('Avec ces réglages, une demande va de bout en bout sans toi.');
  });
});

describe('consigne de livraison d’une demande : ce que la page en dit', () => {
  const AT = Date.UTC(2026, 10, 25, 9, 0, 0);
  test('posée : ce qu’elle attend, en clair ; une raison inconnue se dit comme « pas encore de PR »', () => {
    expect(fns.standingText({ state: 'armed', at: AT, why: 'review' })).toMatchObject({ look: 'armed' });
    expect(fns.standingText({ state: 'armed', at: AT, why: 'review' })!.text).toContain('une relecture ✅ du dernier état de la PR');
    expect(fns.standingText({ state: 'armed', at: AT, why: 'testing' })!.text).toContain('une recette ✅');
    expect(fns.standingText({ state: 'armed', at: AT, why: 'working' })!.text).toContain('fini de travailler');
    expect(fns.standingText({ state: 'armed', at: AT })!.text).toContain('que la PR soit ouverte');
    expect(fns.standingText({ state: 'firing', at: AT })!.look).toBe('armed');
  });
  test('partie, refusée, retirée d’office ; sans consigne : rien', () => {
    expect(fns.standingText({ state: 'fired', at: AT, doneAt: AT, message: 'livraison enregistrée' })).toEqual({ look: 'fired', text: '🤖 Livraison lancée par ta consigne à 09:00 — livraison enregistrée.' });
    const refused = fns.standingText({ state: 'refused', at: AT, message: 'commits ajoutés.' })!;
    expect(refused.look).toBe('refused'); expect(refused.text).toContain('commits ajoutés.'); expect(refused.text).toContain('ne sera pas retentée');
    expect(fns.standingText({ state: 'dropped', at: AT, why: 'refused' })!.text).toContain('une livraison a été refusée');
    expect(fns.standingText({ state: 'dropped', at: AT, why: 'raison-neuve' })!.text).toContain('raison-neuve');
    expect(fns.standingText(null)).toBeNull();
  });
  test('après un feu vert, consigne posée : la livraison part seule si tout est ✅', () => {
    expect(fns.chainAfter('go', {}, true)).toBe('développement → relecture, puis livraison seule si tout est ✅ (ta consigne) — sinon la PR revient vers toi');
    expect(fns.guideOf({ todo: { kind: 'go', text: '▶ Feu vert attendu' }, modes: {}, armed: true }).next).toContain('ta consigne');
  });
  test('dans « tes réponses », l’ordre tapé par la consigne se dit comme tel', () => {
    expect(fns.givenLine({ order: 'merge', auto: true }).head).toBe('🤖 Livraison lancée par ta consigne');
    expect(fns.givenLine({ order: 'merge' }).head).toBe('🚀 Livraison demandée');
  });
});

describe('chainAfter : ce qui s’enchaîne sans l’utilisateur après son geste', () => {
  test('après un feu vert : la recette et la reprise n’y figurent que si elles sont allumées', () => {
    expect(fns.chainAfter('go', {})).toBe('développement → relecture, puis la PR revient vers toi pour la livraison');
    expect(fns.chainAfter('go', { recetteMode: 'on', reworkMode: 'on' }))
      .toBe('développement → relecture → recette à l’écran si la PR touche un écran (reprise automatique si l’une d’elles la refuse), puis la PR revient vers toi pour la livraison');
  });
  test('après une livraison : jusqu’en production ; rien à annoncer pour les autres gestes', () => {
    expect(fns.chainAfter('pr', {})).toContain('production');
    for (const k of ['close', 'manual', 'other', 'question', 'refused']) expect(fns.chainAfter(k, { recetteMode: 'on' }), k).toBe('');
  });
  test('la phrase d’en-tête du détail l’annonce quand les réglages sont connus', () => {
    expect(fns.guideOf({ todo: { kind: 'go', text: '▶ Feu vert attendu' }, modes: { recetteMode: 'on' } }).next).toContain('recette');
    expect(fns.guideOf({ todo: { kind: 'go', text: '▶ Feu vert attendu' } })).not.toHaveProperty('next');
    expect(fns.guideOf({ todo: { kind: 'close', text: '✔ à clore' }, modes: {} })).not.toHaveProperty('next');
  });
});
