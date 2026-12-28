// Page : la ligne d'état de la colonne (statusChips, PURE, extraite de app.js et exécutée seule) — quota, poste et
// signaux résumés en une ligne ; repliée, elle dit tout ce qui a franchi un seuil et tait ce qui va.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { PAGE_DIR } from './helpers.ts';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
const m = /\nfunction statusChips\(qs, sm, vit, sig\) \{[\s\S]*?\n\}\n/.exec(js);
if (!m) throw new Error('statusChips introuvable dans la page');
type Chip = { b: string; text: string; level: string; tip: string };
const statusChips = new Function(`${m[0]}; return statusChips;`)() as (qs: unknown, sm: unknown, vit: unknown, sig: unknown) => Chip[];

const quota = (o: Record<string, unknown> = {}) => ({ alias: 'moi@example.com', active: true, pct: 41.4, level: 'busy', models: [], resetIn: '4 j', fullAt: null, ...o });
const vit = (...cells: Record<string, unknown>[]) => ({ cells });
const cell = (o: Record<string, unknown> = {}) => ({ key: 'disk', big: '120 Go', label: 'disque', level: 'idle', tip: 'Disque libre', ...o });
const signal = (o: Record<string, unknown> = {}) => ({ key: 'flow:moi/appli', icon: '⚙', label: 'appli', big: '✓', level: 'busy', tip: 'moi/appli', ...o });
const brief = (chips: Chip[]) => chips.map((c) => [c.b, c.text, c.level]);

describe('ligne d’état', () => {
  test('rien de relevé : aucune pastille, la ligne ne s’affiche pas', () => {
    expect(statusChips([], null, null, null)).toEqual([]);
    expect(statusChips(undefined, null, null, null)).toEqual([]);
  });
  test('quota du compte connecté, ses modèles limités à part, la remise', () => {
    const chips = statusChips([quota({ models: [{ name: 'Opus', pct: 63, level: 'busy' }] })], null, null, null);
    expect(brief(chips)).toEqual([['41 %', 'semaine', ''], ['63 %', 'Opus', ''], ['', '↻ 4 j', '']]);
  });
  test('un seuil de quota franchi se dit en couleur ; plein avant la remise : la remise passe à l’orange', () => {
    const chips = statusChips([quota({ pct: 92, level: 'waiting', fullAt: 1, models: [{ name: 'Opus', pct: 80, level: 'ask' }] })], null, null, null);
    expect(brief(chips)).toEqual([['92 %', 'semaine', 'waiting'], ['80 %', 'Opus', 'ask'], ['', '↻ 4 j', 'ask']]);
  });
  test('compte connecté connu : les autres comptes ne sont pas sur la ligne ; inconnu : tous, par leur nom', () => {
    const other = quota({ alias: 'autre@example.com', active: false, pct: 99, level: 'waiting', resetIn: '' });
    expect(brief(statusChips([quota({ resetIn: '' }), other], null, null, null))).toEqual([['41 %', 'semaine', '']]);
    expect(brief(statusChips([quota({ active: false, resetIn: '' }), other], null, null, null))).toEqual([['41 %', 'moi', ''], ['99 %', 'autre', 'waiting']]);
  });
  test('poste et signaux : seuls ceux qui ont franchi un seuil ; ce qui va est tu', () => {
    const chips = statusChips([quota({ resetIn: '' })], null,
      vit(cell(), cell({ key: 'commit', big: '6 Go', label: 'engageable', level: 'waiting' })),
      { cells: [signal(), signal({ key: 'health:sante', icon: '🩺', label: 'Santé prod', big: '2 alertes', level: 'ask' })] });
    expect(brief(chips)).toEqual([['41 %', 'semaine', ''], ['6 Go', 'engageable', 'waiting'], ['2 alertes', '🩺 Santé prod', 'ask']]);
  });
  test('dépôt dont la branche principale est en échec : la pastille porte la clé de sa case, pour en ouvrir le menu', () => {
    const red = signal({ big: '✗ tests', level: 'waiting', go: { url: 'https://github.com/moi/appli/actions/runs/1', red: [{ id: 1 }] } });
    const chips = statusChips([], null, null, { cells: [red, signal({ key: 'health:sante', level: 'ask', go: { pass: 'sante:1' } }), signal({ key: 'flow:moi/outils', level: 'ask', go: { url: null, red: [] } })] }) as Array<{ menu?: string }>;
    expect(chips.map((c) => c.menu)).toEqual(['flow:moi/appli', undefined, undefined]);
  });
  test('mode dégradé des propositions : dit sur la ligne, à son niveau', () => {
    expect(brief(statusChips([], { level: 'waiting', text: '💡 mode dégradé', tip: 'pourquoi', back: null }, null, null))).toEqual([['💡', 'mode dégradé', 'waiting']]);
  });
  test('ni quota ni alerte, mais un poste mesuré : la ligne le dit, pour rester dépliable', () => {
    expect(brief(statusChips([], null, vit(cell()), null))).toEqual([['', 'poste et signaux : rien à signaler', '']]);
    expect(brief(statusChips([], null, null, { cells: [signal()] }))).toEqual([['', 'poste et signaux : rien à signaler', '']]);
  });
});

describe('alertes repliées', () => {
  const s = /\nfunction alertSummary\(chips\) \{[\s\S]*?\n\}\n/.exec(js);
  if (!s) throw new Error('alertSummary introuvable dans la page');
  const alertSummary = new Function(`const T = (fr, en) => fr;${s[0]}; return alertSummary;`)() as (chips: unknown) => Chip[];
  test('le nombre total, puis un compte par couleur, le rouge d’abord ; une couleur absente est tue', () => {
    const of = (...levels: string[]) => brief(alertSummary(levels.map((level) => ({ b: '', text: 'x', level, tip: '' }))));
    expect(of('ask', 'waiting', 'waiting')).toEqual([['3', 'alertes', ''], ['2', 'rouges', 'waiting'], ['1', 'orange', 'ask']]);
    expect(of('ask')).toEqual([['1', 'alerte', ''], ['1', 'orange', 'ask']]);
  });
});
