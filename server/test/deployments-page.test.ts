// Page : fonctions PURES de l'écran Déploiements (deployOf, deployRows, deployPlan), extraites de app.js et exécutées seules.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { PAGE_DIR } from './helpers.ts';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
function extract(name: string, sig: string): (...a: unknown[]) => any {
  const m = new RegExp(`\\nfunction ${name}\\(${sig}\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js);
  if (!m) throw new Error(`${name} introuvable dans la page`);
  return new Function(`${m[0]}; return ${name};`)() as (...a: unknown[]) => any;
}
const deployOf = extract('deployOf', 'it, D, prBase');
const deployRows = extract('deployRows', 'list, D, sessions, prBase');
const deployPlan = extract('deployPlan', 'it, D, prBase');

const NOW = Date.UTC(2026, 10, 20, 14, 0); const M = 60000;
const REPO = 'https://github.com/exemple/produit';
const view = (o: Record<string, unknown> = {}) => ({ present: true, listed: true, now: NOW, repo: REPO, pending: [], rolling: [], recent: [], ...o });
const session = (pr: number, o: Record<string, unknown> = {}) => ({ sessionId: 's' + pr, title: 'Sujet ' + pr, pr, prUrl: `${REPO}/pull/${pr}`, prInfo: { state: 'MERGED' }, ...o });
const c = (pr: number | null, o: Record<string, unknown> = {}) => ({ sha: 'c0ffee' + String(pr ?? 0).padStart(4, '0'), title: 't', pr, at: NOW - 20 * M, components: ['api'], ...o });

describe('deployOf', () => {
  test('PR mergée : en attente, en cours de bascule, en production', () => {
    const D = view({ pending: [c(101)], rolling: [c(102)], recent: [c(103, { deployedAt: NOW - 5 * M })] });
    expect(deployOf(session(101), D, '')).toEqual({ state: 'pending', since: NOW - 20 * M, components: ['api'] });
    expect(deployOf(session(102), D, '')).toEqual({ state: 'rolling' });
    expect(deployOf(session(103), D, '')).toEqual({ state: 'live', at: NOW - 5 * M });
  });
  test('PR en plusieurs commits : en attente tant qu’un seul attend', () => {
    const D = view({ pending: [c(101)], recent: [c(101, { sha: 'c0ffee9999', deployedAt: NOW - 5 * M })] });
    expect(deployOf(session(101), D, '').state).toBe('pending');
  });
  test('rien à dire : PR pas mergée, inconnue du relevé, d’un autre dépôt, relevé absent ou sans liste', () => {
    const D = view({ pending: [c(101)] });
    expect(deployOf(session(101, { prInfo: { state: 'OPEN' } }), D, '')).toBeNull();
    expect(deployOf(session(101, { prInfo: null }), D, '')).toBeNull();
    expect(deployOf(session(999), D, '')).toBeNull();
    expect(deployOf(session(101, { prUrl: 'https://github.com/exemple/autre/pull/101' }), D, '')).toBeNull();
    expect(deployOf({ sessionId: 'x', pr: null, prUrl: null }, D, '')).toBeNull();
    for (const off of [null, { present: false }, view({ listed: false, pending: [c(101)] })]) expect(deployOf(session(101), off, '')).toBeNull();
  });
  test('relevé sans dépôt : le préfixe ui.prUrl du poste ; sans l’un ni l’autre, rien', () => {
    const D = view({ repo: '', pending: [c(101)] });
    expect(deployOf(session(101), D, REPO + '/pull/').state).toBe('pending');
    expect(deployOf(session(101), D, 'https://github.com/exemple/autre/pull/')).toBeNull();
    expect(deployOf(session(101), D, '')).toBeNull();
  });
});

describe('deployPlan', () => {
  const D = view({ label: 'Produit', at: NOW - M, pending: [c(101), c(777)], rolling: [c(102)], recent: [c(103, { deployedAt: NOW - 5 * M })] });
  const prod = { label: 'Produit', at: NOW - M, error: null, waiting: 2 };
  test('PR ouverte : pas encore mergée, avec l’état de la production', () => {
    expect(deployPlan(session(200, { prInfo: { state: 'OPEN' } }), D, '')).toEqual({ pr: 200, state: 'open', prod });
  });
  test('PR mergée : en attente, en cours de bascule, en production, ou absente du relevé', () => {
    expect(deployPlan(session(101), D, '')).toEqual({ pr: 101, state: 'pending', since: NOW - 20 * M, components: ['api'], prod });
    expect(deployPlan(session(102), D, '')).toEqual({ pr: 102, state: 'rolling', prod });
    expect(deployPlan(session(103), D, '')).toEqual({ pr: 103, state: 'live', at: NOW - 5 * M, prod });
    expect(deployPlan(session(999), D, '')).toEqual({ pr: 999, state: 'unknown', prod });
  });
  test('lecture en échec : l’erreur suit', () => {
    expect(deployPlan(session(101), view({ error: 'hôte muet', pending: [c(101)] }), '').prod).toEqual({ label: '', at: null, error: 'hôte muet', waiting: 1 });
  });
  test('rien à dire : pas de PR, PR fermée sans merge ou d’état inconnu, autre dépôt, relevé absent ou sans liste', () => {
    expect(deployPlan({ sessionId: 'x', pr: null, prUrl: null }, D, '')).toBeNull();
    expect(deployPlan(session(101, { prInfo: { state: 'CLOSED' } }), D, '')).toBeNull();
    expect(deployPlan(session(101, { prInfo: null }), D, '')).toBeNull();
    expect(deployPlan(session(101, { prUrl: 'https://github.com/exemple/autre/pull/101' }), D, '')).toBeNull();
    expect(deployPlan(session(101), view({ repo: '' }), '')).toBeNull();
    expect(deployPlan(session(101), view({ repo: '' }), REPO + '/pull/').state).toBe('unknown');
    for (const off of [null, { present: false }, view({ listed: false })]) expect(deployPlan(session(101), off, '')).toBeNull();
  });
});

describe('deployRows', () => {
  test('adresse de la PR et session ouverte qui la porte', () => {
    const D = view();
    const rows = deployRows([c(101), c(null), c(103, { deployedAt: NOW - 5 * M })], D, [session(101), session(555)], '');
    expect(rows.map((r: any) => [r.pr, r.url, r.sid, r.session, r.at])).toEqual([
      [101, REPO + '/pull/101', 's101', 'Sujet 101', NOW - 20 * M],
      [null, null, null, '', NOW - 20 * M],
      [103, REPO + '/pull/103', null, '', NOW - 5 * M],
    ]);
    expect(rows[0].components).toEqual(['api']);
  });
  test('sans dépôt ni préfixe : pas de lien, pas de session ; liste absente : aucune ligne', () => {
    expect(deployRows([c(101)], view({ repo: '' }), [session(101)], '').map((r: any) => [r.url, r.sid])).toEqual([[null, null]]);
    expect(deployRows([c(101)], view({ repo: '' }), [session(101)], REPO + '/pull/')[0].sid).toBe('s101');
    expect(deployRows(null, view(), [], '')).toEqual([]);
  });
});
