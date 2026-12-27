// Page : fonctions PURES des automates (automationGroups, automationCard), extraites de app.js et exécutées seules.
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
const automationGroups = extract('automationGroups', 'autos, open, keep');
const automationCard = extract('automationCard', 'a, now');
const automationRow = extract('automationRow', 'a, now');
const automationFiche = extract('automationFiche', 'a, now');
const passHistoryChips = extract('passHistoryChips', 'counts, total, kind');
const automationRows = new Function(`${/\nfunction automationRow\(a, now\) \{[\s\S]*?\n\}\n/.exec(js)![0]}${/\nfunction automationRows\(autos, now\) \{[\s\S]*?\n\}\n/.exec(js)![0]}; return automationRows;`)() as (...a: unknown[]) => any;
const passItemParts = extract('passItemParts', 'x');
const farAutomations = extract('farAutomations', 'machine, list, at, down');

const NOW = Date.UTC(2026, 10, 20, 14, 0); const M = 60000;
const pass = (o: Record<string, unknown>) => ({ run: 'r', at: NOW - 60 * M, status: 'ok', level: 'ok', summary: 's', minutes: 2, costUsd: null, sessionId: null, files: [], quiet: false, dryRun: false, hasDir: true, ...o });
const auto = (o: Record<string, unknown>) => ({ id: 'menage', label: 'Ménage', icon: '🧹', present: true, files: true, everyMinutes: 60, orders: [], running: null, passes: [], quietToday: 0, last: null, next: null,
  week: { count: 0, failures: 0, warnings: 0, costUsd: null, costAvg: null, lastFailure: null }, ...o });

test('compte rendu : chaque morceau d’une ligne qui finit par une adresse https la donne à part', () => {
  expect(passItemParts('Alice · HD-111111 https://t.example.com/1 · PR #2 https://github.com/moi/appli/pull/2')).toEqual([{ text: 'Alice', url: '' }, { text: 'HD-111111', url: 'https://t.example.com/1' }, { text: 'PR #2', url: 'https://github.com/moi/appli/pull/2' }]);
  for (const x of ['C:\\dossier\\build', 'voir https://exemple.com puis agir', 'http://exemple.com', 'x javascript:alert(1)']) expect(passItemParts(x)).toEqual([{ text: x, url: '' }]);
});

describe('automationGroups', () => {
  test('un groupe par automate ; passe en cours en tête, absorbe sa session ; couleurs selon la santé de la passe', () => {
    const a = auto({
      running: { run: 'r3', sessionId: 'live', pid: 42, at: NOW - 5 * M },
      passes: [pass({ run: 'r3', summary: 'déjà écrite' }), pass({ run: 'r2', level: 'error', status: 'failed' }), pass({ run: 'r1', status: 'dry-run' }), pass({ run: 'r0', level: 'warn', status: 'conflict' }), pass({ run: 'rok' })],
    });
    const open = [{ sessionId: 'live', pid: 42, headless: true, model: 'claude-opus-5-5', tokens: 900 }, { sessionId: 'autre', pid: 7, headless: true }, { sessionId: 'manuelle', pid: 42, headless: false }];
    const g = automationGroups([a, auto({ id: 'vide', label: 'Vide', icon: '' })], open);
    expect(g.groups.map((x: any) => [x.key, x.title, x.states[0]])).toEqual([['automation:menage', '🧹 Ménage', 'auto:menage'], ['automation:vide', 'Vide', 'auto:vide']]);
    expect([...g.absorbed]).toEqual(['live']);
    expect(g.items.map((i: any) => [i.key, i.look])).toEqual([['pass:menage:r3', 'busy'], ['pass:menage:r2', 'waiting']]);
    expect(g.items[0]).toMatchObject({ running: true, sessionId: 'live', model: 'claude-opus-5-5', tokens: 900, pass: null });
  });
  test('une seule passe terminée par automate, sauf celles à garder (sélection, lien de notification)', () => {
    const a = auto({ passes: [pass({ run: 'r2' }), pass({ run: 'r1', status: 'dry-run' }), pass({ run: 'r0', level: 'warn', status: 'conflict' })] });
    const b = auto({ id: 'purge', passes: [pass({ run: 'p1' }), pass({ run: 'p0' })] });
    expect(automationGroups([a, b], []).items.map((i: any) => i.key)).toEqual(['pass:menage:r2', 'pass:purge:p1']);
    expect(automationGroups([a, b], [], [null, 'pass:menage:r0']).items.map((i: any) => [i.key, i.look])).toEqual([['pass:menage:r2', 'done'], ['pass:menage:r0', 'ask'], ['pass:purge:p1', 'done']]);
  });
  test('sans module : rien', () => {
    expect(automationGroups(undefined, [])).toMatchObject({ groups: [], items: [] });
  });
});

describe('automates d’un autre poste', () => {
  test('farAutomations : identifiant et libellé portent le poste, aucun ordre, de quoi lire là-bas', () => {
    const list = farAutomations('fixe', [auto({ orders: [{ id: 'run', label: 'Lancer' }], last: pass({ run: 'r1' }) }), null, { label: 'sans id' }], NOW - 5 * M, false);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: 'menage@fixe', label: 'Ménage · fixe', orders: [], far: { machine: 'fixe', id: 'menage', at: NOW - 5 * M, down: false }, last: { run: 'r1' } });
    expect(farAutomations('fixe', undefined, NOW, true)).toEqual([]);
  });
  test('le même automate déclaré sur deux postes donne deux groupes ; les passes de l’autre poste portent ce poste', () => {
    const here = auto({ passes: [pass({ run: 'r1' })] });
    const far = farAutomations('fixe', [auto({ passes: [pass({ run: 'r1', sessionId: 's1' })], running: { run: 'r2', sessionId: 's2', pid: 9, at: NOW - M } })], NOW, false);
    const g = automationGroups([here, ...far], [{ sessionId: 's2', pid: 9, headless: true }]);
    expect(g.groups.map((x: any) => [x.key, x.title])).toEqual([['automation:menage', '🧹 Ménage'], ['automation:menage@fixe', '🧹 Ménage · fixe']]);
    expect(g.items.map((i: any) => [i.key, i.machine])).toEqual([['pass:menage:r1', undefined], ['pass:menage@fixe:r2', 'fixe'], ['pass:menage@fixe:r1', 'fixe']]);
  });
  test('carte d’un poste qui ne répond plus : grise, et dit de quand date le relevé', () => {
    const [a] = farAutomations('fixe', [auto({ last: pass({ at: NOW - 30 * M }), running: { at: NOW - 2 * M } })], NOW - 20 * M, true);
    const c = automationCard(a, NOW);
    expect(c.look).toBe('idle');
    expect(c.title).toBe('🧹 Ménage · fixe');
    expect(c.lines[0]).toEqual(['poste', '« fixe » ne répond pas — relevé d’il y a 20 min']);
    expect(automationCard(farAutomations('fixe', [auto({ last: pass({}) })], NOW, false)[0], NOW).look).toBe('done');
  });
});

describe('automationRow', () => {
  const week = (o: Record<string, unknown>) => ({ count: 9, failures: 0, warnings: 0, costUsd: null, costAvg: null, lastFailure: null, ...o });
  test('ligne calme : couleur de la dernière passe, heures, frise', () => {
    const quiet = automationRow(auto({ last: pass({ status: 'nothing', quiet: true, summary: 'rien à faire' }), next: NOW + 5 * M,
      days: [{ at: NOW - 24 * 60 * M, level: 'none', count: 0, pass: null }, { at: NOW - 14 * 60 * M, level: 'acted', count: 3, pass: pass({ run: 'j' }) }] }), NOW);
    expect(quiet).toMatchObject({ look: 'idle', rank: 2, alert: null, title: '🧹 Ménage', summary: 'rien à faire', health: null });
    expect(quiet.when).toMatch(/1 h 00.*→.*5 min/);
    expect(quiet.days.map((d: any) => [d.look, !!d.pass])).toEqual([['none', false], ['done', true]]);
    expect(quiet.days[1].title).toMatch(/3 passes/);
    expect(automationRow(auto({ last: pass({}) }), NOW)).toMatchObject({ look: 'done', rank: 2, days: [] });   // poste dont le serveur ne donne pas la frise
    expect(automationRow(auto({}), NOW)).toMatchObject({ look: 'idle', rank: 2, when: '' });
  });
  test('à regarder : un échec des 7 jours passe devant une alerte ; la passe en cours garde son rang', () => {
    const failed = automationRow(auto({ last: pass({}), week: week({ failures: 2, lastFailure: pass({ at: NOW - 3 * 1440 * M }) }) }), NOW);
    expect(failed).toMatchObject({ look: 'waiting', rank: 0 }); expect(failed.alert).toMatch(/2 .*7 .*3 /);
    expect(automationRow(auto({ last: pass({ level: 'error', status: 'failed' }) }), NOW)).toMatchObject({ look: 'waiting', rank: 0 });
    expect(automationRow(auto({ last: pass({ level: 'warn' }) }), NOW)).toMatchObject({ look: 'ask', rank: 1 });
    expect(automationRow(auto({ last: pass({}), late: true, next: NOW + M }), NOW)).toMatchObject({ look: 'ask', rank: 1 });
    expect(automationRow(auto({ last: pass({}), week: week({ warnings: 40 }) }), NOW)).toMatchObject({ look: 'done', rank: 2, alert: null });   // des alertes passées ne suffisent pas
    const watch = automationRow(auto({ last: pass({}), health: { level: 'warn', label: 'tendu' } }), NOW);
    expect(watch).toMatchObject({ look: 'ask', rank: 1, alert: null, ack: true, health: { label: 'tendu', look: 'ask' } });   // le badge le dit déjà
    expect(automationRow(auto({ last: pass({}), health: { level: 'error', label: 'rouge' } }), NOW)).toMatchObject({ look: 'waiting', rank: 0 });
    const run = automationRow(auto({ running: { at: NOW - 2 * M }, last: pass({ level: 'error' }) }), NOW);
    expect(run).toMatchObject({ look: 'busy', rank: 0 }); expect(run.when).toMatch(/2 min/);
    const down = automationRow(farAutomations('fixe', [auto({ last: pass({ level: 'error' }) })], NOW - 9 * M, true)[0], NOW);
    expect(down).toMatchObject({ look: 'idle', rank: 2 }); expect(down.alert).toMatch(/9 min/);
  });
  test('« vu » : ce qui date d’avant ne range plus l’automate à regarder ; une passe plus récente le fait remonter', () => {
    const S = NOW - 30 * M;                                              // vu il y a 30 min
    const wk = week({ failures: 2, failuresUnseen: 0, lastFailure: pass({ at: NOW - 3 * 1440 * M }) });
    expect(automationRow(auto({ seenAt: S, last: pass({ at: NOW - 40 * M }), week: wk }), NOW)).toMatchObject({ look: 'done', rank: 2, alert: null, ack: false });
    expect(automationRow(auto({ seenAt: S, last: pass({}), week: week({ failures: 2, failuresUnseen: 1 }) }), NOW)).toMatchObject({ rank: 0, ack: true });
    expect(automationRow(auto({ seenAt: S, last: pass({ at: NOW - 40 * M, level: 'error' }) }), NOW)).toMatchObject({ rank: 2, ack: false });
    expect(automationRow(auto({ seenAt: S, last: pass({ at: NOW - 10 * M, level: 'warn' }) }), NOW)).toMatchObject({ rank: 1, ack: true });
    expect(automationRow(auto({ seenAt: S, last: pass({}), health: { level: 'error', label: 'rouge', at: NOW - 40 * M } }), NOW)).toMatchObject({ rank: 2, ack: false, health: { look: 'waiting' } });
    expect(automationRow(auto({ seenAt: S, last: pass({}), health: { level: 'error', label: 'rouge', at: NOW - 10 * M } }), NOW)).toMatchObject({ rank: 0, ack: true });
    // un retard ne se marque pas « vu » ; l'automate d'un autre poste non plus
    expect(automationRow(auto({ seenAt: S, last: pass({}), late: true }), NOW)).toMatchObject({ rank: 1, ack: false });
    expect(automationRow(farAutomations('fixe', [auto({ last: pass({ level: 'error' }) })], NOW, false)[0], NOW)).toMatchObject({ rank: 0, ack: false });
    // serveur d'avant (sans failuresUnseen) : les échecs des 7 jours comptent tous
    expect(automationRow(auto({ last: pass({}), week: week({ failures: 1 }) }), NOW)).toMatchObject({ rank: 0, ack: true });
  });
  test('ordre des lignes : ce qui est à regarder d’abord, puis l’ordre de la configuration', () => {
    const rows = automationRows([auto({ id: 'a', last: pass({}) }), auto({ id: 'b', last: pass({ level: 'warn' }) }), auto({ id: 'c', last: pass({}) }), auto({ id: 'd', last: pass({ level: 'error' }) })], NOW);
    expect(rows.map((r: any) => [r.a.id, r.v.rank])).toEqual([['d', 0], ['b', 1], ['a', 2], ['c', 2]]);
    expect(automationRows(null, NOW)).toEqual([]);
  });
});

describe('fiche d’un automate', () => {
  test('chiffres clés : dernière passe, prochaine, passes, échecs et alertes, coût', () => {
    const k = automationFiche(auto({ last: pass({ status: 'nothing' }), next: NOW + 20 * M, week: { count: 12, failures: 1, warnings: 3, costUsd: 4.5, costAvg: 0.75, lastFailure: null } }), NOW);
    expect(k.map((x: any) => x[0])).toEqual([expect.stringMatching(/1 h 00/), expect.stringMatching(/20 min/), '12', '1 · 3', expect.stringMatching(/4[,.]5/)]);
    expect(k[0][1]).toMatch(/rien à faire|nothing/); expect(k[4][1]).toMatch(/0[,.]75/);
  });
  test('en cours, en retard, sans passe', () => {
    expect(automationFiche(auto({ running: { at: NOW - 3 * M }, last: pass({}), next: NOW + M }), NOW).map((x: any) => x[0])).toEqual(['3 min']);
    const late = automationFiche(auto({ last: pass({}), late: true, next: NOW + M }), NOW);
    expect(late).toHaveLength(2); expect(late[1][1]).toMatch(/60 min/);
    expect(automationFiche(auto({}), NOW)).toEqual([]);
  });
  test('filtres de l’historique : un par genre avec son compte ; aucun sans comptes', () => {
    const c = passHistoryChips({ quiet: 40, acted: 3, warn: 0, error: 2 }, 45, 'error');
    expect(c.map((x: any) => [x.kind, x.on, x.none])).toEqual([[null, false, false], ['error', true, false], ['warn', false, true], ['acted', false, false], ['quiet', false, false]]);
    expect(c[0].label).toMatch(/45$/); expect(c[1].label).toMatch(/2$/);
    expect(passHistoryChips({ quiet: 1 }, 1, null)[0].on).toBe(true);
    expect(passHistoryChips(null, 9, null)).toEqual([]);
  });
});

describe('automationCard', () => {
  test('dernière passe, prochaine, 7 jours, dernier échec ; couleur de la dernière passe', () => {
    const c = automationCard(auto({
      last: pass({ at: NOW - 12 * M, summary: '🟠 dégradé · nouveau', dryRun: true, status: 'dry-run' }), next: NOW + 48 * M,
      week: { count: 80, failures: 9, warnings: 0, costUsd: 120.5, costAvg: 2.41, lastFailure: pass({ at: NOW - 3 * 60 * M, summary: 'récap impossible' }) },
    }), NOW);
    expect(c.look).toBe('done');
    expect(c.title).toBe('🧹 Ménage');
    expect(c.summary).toBe('🟠 dégradé · nouveau');
    expect(Object.fromEntries(c.lines)).toEqual({
      'dernière passe': 'il y a 12 min · à blanc', prochaine: 'dans 48 min',
      '7 jours': `80 passes · 9 échecs · ${(120.5).toLocaleString('fr-FR')} $ (${(2.41).toLocaleString('fr-FR')} $ par passe)`,
      'dernier échec': 'il y a 3 h 00 : récap impossible',
    });
  });
  test('en cours, en retard, en erreur, sans historique', () => {
    expect(automationCard(auto({ running: { at: NOW - 2 * M }, last: pass({ level: 'error' }) }), NOW).look).toBe('busy');
    const late = automationCard(auto({ last: pass({ at: NOW - 3 * 60 * M }), next: NOW + 30 * M, late: true }), NOW);
    expect(late.look).toBe('ask');
    expect(Object.fromEntries(late.lines)).toMatchObject({ 'en retard': 'aucune passe depuis 3 h 00 — la tâche planifiée tourne toutes les 60 min' });
    expect(Object.fromEntries(late.lines).prochaine).toBeUndefined();
    expect(automationCard(auto({ last: pass({ level: 'error', status: 'failed' }), late: true }), NOW).look).toBe('waiting');
    const none = automationCard(auto({ present: false }), NOW);
    expect(none).toMatchObject({ look: 'idle', summary: 'aucune passe sur 8 jours' });
    expect(none.lines[0][0]).toBe('historique');
  });
});

describe('historique des passes', () => {
  const T = (fr: string) => fr;
  const cut = (name: string, sig: string) => new RegExp(`\\nfunction ${name}\\(${sig}\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js)![0];
  const withPick = new Function(`${cut('withPick', 'autos, pick')}; return withPick;`)() as (a: unknown, p: unknown) => any[];
  const passHistoryRows = new Function('T', 'LOCALE', `${cut('passHistoryRows', 'passes, cur, now, fr')}; return passHistoryRows;`)(T, 'fr-FR') as (...a: unknown[]) => any[];
  // Heures locales : le découpage par jour suit le fuseau du poste.
  const at = (d: number, h: number, m = 0) => new Date(2026, 10, d, h, m).getTime();
  const now = at(20, 14);

  test('une passe ouverte depuis l’historique rejoint la liste de son automate, à la fin, sans doublon', () => {
    const old = pass({ run: 'hier' }), a = auto({ passes: [pass({ run: 'r2' }), pass({ run: 'r1' })] }), b = auto({ id: 'autre' });
    const v = withPick([a, b], { id: 'menage', pass: old });
    expect(v[0].passes.map((p: any) => p.run)).toEqual(['r2', 'r1', 'hier']); expect(v[1]).toBe(b);
    expect(withPick([a], { id: 'menage', pass: pass({ run: 'r1' }) })[0]).toBe(a);
    expect(withPick([a], null)).toEqual([a]); expect(withPick(null, null)).toEqual([]);
    // La liste garde la dernière passe du jour et celle de l'historique.
    const g = automationGroups(v, [], ['pass:menage:hier']);
    expect(g.items.map((x: any) => x.key)).toEqual(['pass:menage:r2', 'pass:menage:hier']);
  });

  test('une ligne par passe, un titre par jour ; la passe affichée est marquée', () => {
    const rows = passHistoryRows([
      pass({ run: 'c', at: at(20, 13), summary: 'retour au calme', minutes: 2.4, costUsd: 2.371, health: { level: 'ok', label: 'calme' } }),
      pass({ run: 'b', at: at(20, 0, 30), summary: 'rien', minutes: 0.2, quiet: true }),
      pass({ run: 'a', at: at(19, 23), summary: 'erreur au paiement', minutes: null, health: { level: 'warn', label: 'degrade' } }),
      pass({ run: 'z', at: at(17, 9), summary: 'vu', dryRun: true, health: { level: 'unknown', label: 'bizarre' } }),
    ], 'a', now, {});
    expect(rows.map((r) => r.day ?? r.pass.run)).toEqual(['Aujourd’hui', 'c', 'b', 'Hier', 'a', rows[5].day, 'z']);
    expect(rows[5].day).toMatch(/17\/11/);
    expect(rows[1]).toMatchObject({ cur: false, time: '13:00', look: 'busy', health: 'calme', text: 'retour au calme', quiet: false });
    expect(rows[1].meta).toMatch(/^2 min · 2,37 \$$/);
    expect(rows[2]).toMatchObject({ look: 'done', health: null, meta: '< 1 min', quiet: true });
    expect(rows[4]).toMatchObject({ cur: true, look: 'ask', health: 'degrade', meta: '' });
    expect(rows[6]).toMatchObject({ look: 'idle', text: 'vu (à blanc)' });
  });

  test('une passe en erreur l’emporte sur ce qu’elle surveille ; l’issue précède le résumé quand elle n’est pas ordinaire', () => {
    const fr = { failed: 'échec', 'dry-run': 'à blanc', conflict: 'conflit' };
    const rows = passHistoryRows([
      pass({ run: 'f', at: at(20, 12), status: 'failed', level: 'error', summary: 'publication refusée', health: { level: 'ok', label: 'calme' } }),
      pass({ run: 'w', at: at(20, 11), status: 'conflict', level: 'warn', summary: 'verrou' }),
      pass({ run: 'd', at: at(20, 10), status: 'dry-run', summary: 'dry-run' }),
      pass({ run: 'n', at: at(20, 9), status: 'nothing', summary: 'rien à faire' }),
    ], null, now, fr).filter((r) => r.pass);
    expect(rows.map((r) => [r.look, r.text])).toEqual([['waiting', 'échec · publication refusée'], ['ask', 'conflit · verrou'], ['idle', 'dry-run'], ['done', 'rien à faire']]);
    expect(passHistoryRows(null, null, now, fr)).toEqual([]);
  });
});

describe('passSectionTitle', () => {
  const T = (fr: string) => fr;
  const passSectionTitle = new Function('T', `${/\nfunction passSectionTitle\(s\) \{[\s\S]*?\n\}\n/.exec(js)![0]}; return passSectionTitle;`)(T) as (s: unknown) => string;
  test('titre suivi du nombre de lignes quand il y en a plusieurs, « aucun » quand il n’y en a pas', () => {
    expect(passSectionTitle({ title: 'Supprimés', items: ['a'] })).toBe('Supprimés');
    expect(passSectionTitle({ title: 'Gardés — pas mergé', items: ['a', 'b', 'c'] })).toBe('Gardés — pas mergé · 3');
    expect(passSectionTitle({ title: 'Erreurs', items: [] })).toBe('Erreurs · aucun');
  });
});

describe('proposalAsk', () => {
  const proposalAsk = new Function(`${/\nconst autoApi = [^\n]*\nconst autoId = [^\n]*\n/.exec(js)![0]}${/\nfunction proposalAsk\(a, run, n\) \{[\s\S]*?\n\}\n/.exec(js)![0]}; return proposalAsk;`)() as (a: unknown, run: string, n: number) => { path: string; body: unknown; machine: string | null };
  test('automate d’ici : la route du poste ; d’un autre poste : son relais, avec l’identifiant de là-bas', () => {
    expect(proposalAsk({ id: 'veille' }, 'r1', 2)).toEqual({ path: '/api/automations/propose', body: { id: 'veille', run: 'r1', n: 2 }, machine: null });
    expect(proposalAsk({ id: 'veille@fixe', far: { machine: 'fixe', id: 'veille' } }, 'r1', 0)).toEqual({ path: '/api/peer/fixe/automations/propose', body: { id: 'veille', run: 'r1', n: 0 }, machine: 'fixe' });
  });
});

describe('proposalLines', () => {
  const T = (fr: string) => fr;
  const proposalLines = new Function('T', `${/\nfunction proposalLines\(g\) \{[\s\S]*?\n\}\n/.exec(js)![0]}; return proposalLines;`)(T) as (g: unknown) => { title: string; sub: string };
  test('titre, puis raison et gain quand la passe les donne', () => {
    expect(proposalLines({ title: 'Baisser le volume', why: 'au-dessus du forfait', gain: '~40 €/mois' })).toEqual({ title: 'Baisser le volume', sub: 'au-dessus du forfait · gain : ~40 €/mois' });
    expect(proposalLines({ title: 'Geste seul', why: '', gain: '' })).toEqual({ title: 'Geste seul', sub: '' });
    expect(proposalLines(null)).toEqual({ title: '', sub: '' });
  });
});
