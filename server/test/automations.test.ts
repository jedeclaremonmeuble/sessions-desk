// Module « automations » (src/automations.ts) : configuration, lecture de l'historique depuis la fin, passes du jour,
// passe en cours, fichiers confinés au dossier de la passe, ordres, notifications. Sans serveur ni vraie session.
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { automationView, Automations, historyPage, HISTORY_MAX, HISTORY_PAGE, HistoryTail, nextPass, passAlerts, passKind, passOf, passView, proposalCwd, runningPasses, seenOf, weekDays, type Pass } from '../src/automations.ts';
import { modulesView, parseAutomations, parseModules, type AutomationDef } from '../src/modules.ts';
import type { Dashboard } from '../src/state.ts';

const dir = mkdtempSync(join(tmpdir(), 'sd-automates-'));
// L'ordre « lent » tourne encore 1 s après son test (dossier courant = celui du test) : on attend qu'il ait fini.
afterAll(async () => {
  for (let i = 0; ; i++) {
    try { rmSync(dir, { recursive: true, force: true }); return; } catch (e) { if (i >= 40) throw e; await new Promise((ok) => setTimeout(ok, 250)); }
  }
}, 15000);
const env = { home: 'C:\\Users\\moi', localAppData: 'C:\\Users\\moi\\AppData\\Local', temp: 'C:\\Temp' };
const H = 3600e3;
const NOW = Date.UTC(2026, 10, 20, 14, 0);
const MIDNIGHT = Date.UTC(2026, 10, 20, 0, 0);
const iso = (ms: number): string => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');

/** Ligne d'historique au format du contrat, avec des champs propres à l'automate autour. */
function line(at: number, pass: Record<string, unknown> | null, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ startedAt: iso(at), outcome: 'done', level: 'calme', ...extra, ...(pass ? { pass: { v: 1, startedAt: iso(at), status: 'ok', level: 'ok', summary: 'résumé', minutes: 1, runDir: null, sessionId: null, costUsd: null, files: [], quiet: false, dryRun: false, ...pass } } : {}) });
}
const def = (o: Partial<AutomationDef> = {}): AutomationDef => ({ id: 'menage', label: 'Ménage', icon: '🧹', history: join(dir, 'h.jsonl'), runs: join(dir, 'runs'), cli: '', python: 'python', everyMinutes: 60, orders: [], health: null, run: null, sessionCwd: '', ...o });

describe('configuration', () => {
  test('absente : module éteint ; un automate mal décrit est ignoré sans éteindre les autres', () => {
    expect(parseModules({ modules: {} }, env).automations).toEqual([]);
    expect(modulesView(parseModules({ modules: {} }, env)).automations).toBe(false);
    const list = parseAutomations([
      { id: 'rapport', label: 'Rapport', icon: '📊', history: '%LOCALAPPDATA%\\s\\history.jsonl', runs: '%LOCALAPPDATA%\\s\\runs', cli: 'C:\\s\\run.py', everyMinutes: 60,
        orders: [{ id: 'blanc', label: 'À blanc', args: ['run', '--dry-run'] }, { id: 'vrai', label: 'Publier', args: ['run'], confirm: 'Publier ?' },
          { id: 'X', label: 'id refusé', args: [] }, { id: 'guill', label: 'guillemet', args: ['a"b'] }, { id: 'blanc', label: 'doublon', args: ['x'] }] },
      { id: 'rapport', label: 'doublon', history: 'C:\\h.jsonl' },
      { id: 'relatif', label: 'Relatif', history: 'h.jsonl' },
      { id: 'sans-libelle', history: 'C:\\h.jsonl' },
      { id: 'sans-cli', label: 'Sans commande', history: 'C:\\h.jsonl', orders: [{ id: 'a', label: 'A', args: ['run'] }], everyMinutes: 0 },
    ], env);
    expect(list.map((a) => a.id)).toEqual(['rapport', 'sans-cli']);
    expect(list[0]).toEqual({ id: 'rapport', label: 'Rapport', icon: '📊', history: 'C:\\Users\\moi\\AppData\\Local\\s\\history.jsonl', runs: 'C:\\Users\\moi\\AppData\\Local\\s\\runs',
      cli: 'C:\\s\\run.py', python: 'python', everyMinutes: 60,
      orders: [{ id: 'blanc', label: 'À blanc', args: ['run', '--dry-run'], session: null, confirm: '' }, { id: 'vrai', label: 'Publier', args: ['run'], session: null, confirm: 'Publier ?' }], health: null, run: null, sessionCwd: '' });
    expect(list[1]).toMatchObject({ runs: '', cli: '', orders: [], everyMinutes: null });     // sans commande : aucun ordre
    expect(modulesView(parseModules({ modules: { automations: list } }, env)).automations).toBe(true);
  });
  test('ordre « session » : dossier absolu et premier message, même sans commande ; sinon ignoré', () => {
    const [a] = parseAutomations([{ id: 'purge', label: 'Purge', history: 'C:\\h.jsonl', orders: [
      { id: 'guidee', label: 'Purge guidée', session: { cwd: '%LOCALAPPDATA%\\x', prompt: 'Ligne 1\nLigne 2' }, confirm: 'Ouvrir ?' },
      { id: 'relatif', label: 'Relatif', session: { cwd: 'x', prompt: 'p' } },
      { id: 'vide', label: 'Vide', session: { cwd: 'C:\\x', prompt: '  ' } },
      { id: 'long', label: 'Long', session: { cwd: 'C:\\x', prompt: 'p'.repeat(4001) } },
      { id: 'args', label: 'Sans commande', args: ['run'] },
    ] }], env);
    expect(a!.orders).toEqual([{ id: 'guidee', label: 'Purge guidée', args: [], session: { cwd: 'C:\\Users\\moi\\AppData\\Local\\x', prompt: 'Ligne 1\nLigne 2' }, confirm: 'Ouvrir ?' }]);
  });
});

describe('ligne d\'historique', () => {
  test('clé « pass » : lue ; champs propres à l\'automate ignorés ; dossier → identifiant de passe', () => {
    const p = passOf(JSON.parse(line(NOW, { runDir: 'C:\\r\\runs\\20261120-140000', sessionId: 'AAAAAAAA-1111-2222-3333-444444444444', files: ['recap.md', '..', 'a\\b.md'], costUsd: 2.5 })))!;
    expect(p).toMatchObject({ run: '20261120-140000', at: NOW, status: 'ok', level: 'ok', summary: 'résumé', sessionId: 'aaaaaaaa-1111-2222-3333-444444444444', files: ['recap.md'], costUsd: 2.5 });
  });
  test('sans clé « pass » : passe silencieuse « issue inconnue » ; statut inconnu, niveau déduit', () => {
    expect(passOf(JSON.parse(line(NOW, null)))).toMatchObject({ status: 'unknown', quiet: true, run: iso(NOW) });
    expect(passOf({ pass: { startedAt: iso(NOW), status: 'rejected' } })).toMatchObject({ status: 'rejected', level: 'error', summary: 'rejected' });
    expect(passOf({ pass: { startedAt: iso(NOW), status: 'bizarre', level: 'pire' } })).toMatchObject({ status: 'unknown', level: 'ok' });
    for (const x of [null, 3, [], {}, { pass: { startedAt: 'pas une date' } }]) expect(passOf(x)).toBeNull();
  });
  test('compte rendu « details » : sections bornées ; la page n\'en reçoit que le nombre', () => {
    const many = Array.from({ length: 250 }, (_, i) => 'l' + i);
    const p = passOf(JSON.parse(line(NOW, { details: [
      { title: ' Supprimés ', items: ['  C:/a  ', '', 3, 'x'.repeat(400)], open: true },
      { title: '', items: ['sans titre'] }, 'pas un objet', [],
      { title: 'Gardés — pas mergé', items: many, open: 'oui' },
      { title: 'Erreurs' },
    ] })))!;
    expect(p.details.map((s) => [s.title, s.items.length, s.open])).toEqual([['Supprimés', 2, true], ['Gardés — pas mergé', 200, false], ['Erreurs', 0, false]]);
    expect(p.details[0]!.items).toEqual(['C:/a', 'x'.repeat(300)]);
    expect(passOf(JSON.parse(line(NOW, { details: Array.from({ length: 20 }, (_, i) => ({ title: 't' + i })) })))!.details).toHaveLength(12);
    expect(passOf(JSON.parse(line(NOW, {})))!.details).toEqual([]);
    expect(passView(p)).toMatchObject({ details: 3, hasDir: false });
    expect(passView(p)).not.toHaveProperty('runDir');
  });
});

describe('historique lu depuis la fin', () => {
  test('8 jours seulement, sans tout relire ; ajout lu au passage suivant ; ligne en cours d\'écriture attendue', () => {
    const f = join(dir, 'long.jsonl');
    const old = Array.from({ length: 3000 }, (_, i) => line(NOW - 30 * 24 * H + i * 60000, { summary: 'x'.repeat(900) }));   // ~3 Mo hors fenêtre
    const recent = [line(NOW - 7 * 24 * H, { summary: 'il y a 7 j' }), line(NOW - 2 * H, { summary: 'récente' })];
    writeFileSync(f, old.concat(recent).join('\n') + '\n');
    const t = new HistoryTail(f); t.refresh(NOW);
    expect(t.present).toBe(true);
    expect(t.passes.map((p) => p.summary)).toEqual(['il y a 7 j', 'récente']);
    appendFileSync(f, line(NOW - H, { summary: 'ajoutée' }) + '\n' + line(NOW, { summary: 'à moitié' }).slice(0, 40));
    t.refresh(NOW);
    expect(t.passes.map((p) => p.summary)).toEqual(['il y a 7 j', 'récente', 'ajoutée']);
    appendFileSync(f, line(NOW, { summary: 'à moitié' }).slice(40) + '\n');
    t.refresh(NOW);
    expect(t.passes.at(-1)!.summary).toBe('à moitié');
    writeFileSync(f, line(NOW, { summary: 'remplacé' }) + '\n');       // fichier raccourci : relu en entier
    t.refresh(NOW);
    expect(t.passes.map((p) => p.summary)).toEqual(['remplacé']);
    rmSync(f); t.refresh(NOW);
    expect(t.present).toBe(false); expect(t.passes).toEqual([]);
  });
});

describe('vue d\'un automate', () => {
  const passes = [
    line(MIDNIGHT - 2 * H, { status: 'failed', level: 'error', summary: 'hier, échec', costUsd: 1 }),
    line(MIDNIGHT + 1 * H, { status: 'nothing', quiet: true, summary: 'rien' }),
    line(MIDNIGHT + 2 * H, { status: 'ok', summary: 'a agi', costUsd: 2, runDir: 'C:\\r\\runs\\a', files: ['recap.md'] }),
    line(MIDNIGHT + 3 * H, null),
    line(MIDNIGHT + 4 * H, { status: 'conflict', level: 'warn', summary: 'conflit' }),
  ].map((l) => passOf(JSON.parse(l))!);
  test('passes du jour hors silencieuses, de la plus récente à la plus ancienne ; carte sur 7 jours ; jamais de chemin', () => {
    const v = automationView(def(), passes, true, null, MIDNIGHT, NOW);
    expect(v.passes.map((p) => p.summary)).toEqual(['conflit', 'a agi']);
    expect(v.quietToday).toBe(2);
    expect(v.last!.summary).toBe('conflit');
    expect(v.next).toBe(MIDNIGHT + 15 * H);                         // heure habituelle (pile), pas « dernière + 1 h »
    expect(v.late).toBe(true);                                       // rien depuis 4 h pour une tâche horaire
    expect(v.week).toMatchObject({ count: 5, failures: 1, warnings: 1, costUsd: 3, costAvg: 1.5 });
    expect(v.week.lastFailure!.summary).toBe('hier, échec');
    expect(JSON.stringify(v)).not.toContain('runDir');
    expect(v.passes[1]).toMatchObject({ run: 'a', hasDir: true, files: ['recap.md'] });
  });
  test('frise : pire état de chacun des 7 derniers jours, du plus ancien à aujourd\'hui, avec la passe à ouvrir', () => {
    const d = weekDays(passes, MIDNIGHT, NOW);
    expect(d.map((x) => x.level)).toEqual(['none', 'none', 'none', 'none', 'none', 'error', 'warn']);
    expect(d.map((x) => x.count)).toEqual([0, 0, 0, 0, 0, 1, 4]);
    expect(d[6]!.at).toBe(MIDNIGHT);
    expect(d[5]!.pass!.summary).toBe('hier, échec');
    expect(d[6]!.pass!.summary).toBe('conflit');
    expect(JSON.stringify(d)).not.toContain('runDir');
    // a agi > sans effet ; à niveau égal, la plus récente ; ce que la passe surveille compte comme son propre état
    const p = (at: number, o: Record<string, unknown>, extra = {}) => passOf(JSON.parse(line(at, o, extra)), { field: 'etat', ok: ['calme'], warn: ['tendu'], error: ['rouge'] })!;
    const day = (list: Pass[]) => { const x = weekDays(list, MIDNIGHT, NOW)[6]!; return [x.level, x.pass?.summary]; };
    expect(day([p(MIDNIGHT + H, { status: 'ok', summary: 'un' }), p(MIDNIGHT + 2 * H, { status: 'nothing', quiet: true, summary: 'rien' })])).toEqual(['acted', 'un']);
    expect(day([p(MIDNIGHT + H, { status: 'nothing', quiet: true, summary: 'a' }), p(MIDNIGHT + 2 * H, { status: 'nothing', quiet: true, summary: 'b' })])).toEqual(['quiet', 'b']);
    expect(day([p(MIDNIGHT + H, { status: 'ok', summary: 'mesure' }, { etat: 'tendu' })])).toEqual(['warn', 'mesure']);
    expect(day([p(MIDNIGHT + H, { status: 'ok', summary: 'mesure' }, { etat: 'rouge' })])).toEqual(['error', 'mesure']);
    // sans minuit plausible : des tranches de 24 h qui finissent maintenant
    expect(weekDays(passes, 0, NOW)[6]!.at).toBe(NOW - 24 * H);
    expect(automationView(def(), passes, true, null, MIDNIGHT, NOW).days).toHaveLength(7);
  });
  test('passe en cours : à part, et sa ligne d\'historique (si déjà écrite) n\'est pas comptée deux fois', () => {
    const v = automationView(def(), passes, true, { run: 'a', runDir: 'C:\\r\\runs\\a', sessionId: 's', pid: 7, at: NOW }, MIDNIGHT, NOW);
    expect(v.running).toEqual({ run: 'a', sessionId: 's', pid: 7, at: NOW });
    expect(v.passes.map((p) => p.summary)).toEqual(['conflit']);
  });
  test('santé de ce que l\'automate surveille : la clé déclarée de la ligne, rangée par ses listes ; la dernière passe qui la dit', () => {
    const health = { field: 'level', ok: ['calme'], warn: ['degrade'], error: ['incident'] };
    const of = (at: number, level: unknown, pass: Record<string, unknown> | null = {}) => passOf(JSON.parse(line(at, pass, { level })), health)!;
    expect(of(NOW, 'calme').health).toEqual({ level: 'ok', label: 'calme' });
    expect(of(NOW, 'degrade').health).toEqual({ level: 'warn', label: 'degrade' });
    expect(of(NOW, 'incident', null).health).toEqual({ level: 'error', label: 'incident' });      // ligne sans clé `pass` : lue quand même
    expect(of(NOW, 'inédit').health).toEqual({ level: 'unknown', label: 'inédit' });               // valeur non rangée : montrée telle quelle
    expect(of(NOW, 3).health).toBeNull();
    expect(passOf(JSON.parse(line(NOW, {})))!.health).toBeNull();                                  // automate sans `health` : rien n'est lu
    const seen = [of(MIDNIGHT + 1 * H, 'degrade', { summary: 'dégradé' }), of(MIDNIGHT + 2 * H, 'calme', { summary: 'à blanc', dryRun: true, status: 'dry-run', runDir: 'C:\\r\\runs\\b' }), of(MIDNIGHT + 3 * H, null, { status: 'failed' })];
    expect(automationView(def({ health }), seen, true, null, MIDNIGHT, NOW).health).toEqual({ level: 'ok', label: 'calme', at: MIDNIGHT + 2 * H, run: 'b', summary: 'à blanc', dryRun: true });
    expect(automationView(def(), seen, true, null, MIDNIGHT, NOW).health).toBeNull();
    expect(automationView(def({ health }), passes, true, null, MIDNIGHT, NOW).health).toBeNull();   // aucune passe ne la dit
  });
  test('`health` mal décrit : ignoré, l\'automate reste', () => {
    const one = (health: unknown) => parseModules({ modules: { automations: [{ id: 'a', label: 'A', history: 'C:\\h.jsonl', health }] } }, env).automations[0]!.health;
    expect(one({ field: 'level', ok: ['calme'], warn: 'degrade', error: ['incident', 7, ''] })).toEqual({ field: 'level', ok: ['calme'], warn: [], error: ['incident'] });
    for (const bad of [null, 'level', { field: 'level' }, { field: 'pass', ok: ['ok'] }, { field: 'a b', ok: ['x'] }, { ok: ['x'] }]) expect(one(bad)).toBeNull();
  });
  test('historique absent : vue vide, sans erreur', () => {
    expect(automationView(def(), [], false, null, MIDNIGHT, NOW)).toMatchObject({ present: false, passes: [], last: null, next: null, week: { count: 0, costUsd: null } });
  });
});

describe('historique par genre de passe', () => {
  const mk = (i: number, o: Record<string, unknown>) => passOf(JSON.parse(line(NOW - (20 - i) * H, { summary: 'p' + i, ...o })))!;
  const list = [mk(0, { status: 'nothing', quiet: true }), mk(1, { status: 'ok' }), mk(2, { status: 'failed', level: 'error' }), mk(3, { status: 'conflict', level: 'warn' }), mk(4, { status: 'nothing', quiet: true }), mk(5, { status: 'rejected', level: 'error' }), mk(6, { status: 'dry-run' })];
  test('compte de chaque genre parmi les passes gardées ; `kind` ne rend que ce genre, par pages', () => {
    expect(list.map(passKind)).toEqual(['quiet', 'acted', 'error', 'warn', 'quiet', 'error', 'quiet']);
    const all = historyPage(list, null, null);
    expect(all.counts).toEqual({ quiet: 3, acted: 1, warn: 1, error: 2 }); expect(all.passes.length).toBe(7);
    const err = historyPage(list, 1, null, null, 'error');
    expect(err).toMatchObject({ total: 7, more: true, counts: { error: 2 } }); expect(err.passes.map((p) => p.summary)).toEqual(['p5']);
    expect(historyPage(list, 1, err.passes[0]!.at, null, 'error')).toMatchObject({ more: false, passes: [{ summary: 'p2' }] });
    expect(historyPage(list, null, null, null, 'quiet').passes.map((p) => p.summary)).toEqual(['p6', 'p4', 'p0']);
    expect(historyPage(list, null, null, null, 'nimporte').passes.length).toBe(7);   // genre inconnu : pas de filtre
  });
});

describe('historique par pages', () => {
  const passes = Array.from({ length: 150 }, (_, i) => passOf(JSON.parse(line(NOW - (150 - i) * H / 6, { summary: 'p' + i, quiet: i % 2 === 0, runDir: 'C:\\r\\runs\\r' + i })))!);
  test('de la plus récente à la plus ancienne, silencieuses comprises, sans chemin ; la suite par `before`', () => {
    const p1 = historyPage(passes, null, null);
    expect(p1.total).toBe(150); expect(p1.passes.length).toBe(HISTORY_PAGE); expect(p1.more).toBe(true);
    expect(p1.passes[0]!.summary).toBe('p149'); expect(p1.passes[1]!.quiet).toBe(true);
    expect('runDir' in p1.passes[0]!).toBe(false); expect(p1.passes[0]!.hasDir).toBe(true);
    const p2 = historyPage(passes, 200, p1.passes[p1.passes.length - 1]!.at);
    expect(p2.passes[0]!.summary).toBe('p' + (149 - HISTORY_PAGE)); expect(p2.passes.length).toBe(150 - HISTORY_PAGE); expect(p2.more).toBe(false);
  });
  test('taille bornée ; une valeur qui ne se lit pas vaut la page par défaut', () => {
    const many = Array.from({ length: 300 }, (_, i) => passOf(JSON.parse(line(NOW - (300 - i) * 60000, {})))!);
    expect(historyPage(many, 5000, null).passes.length).toBe(HISTORY_MAX);
    expect(historyPage(many, -3, null).passes.length).toBe(HISTORY_PAGE);
    expect(historyPage(many, 2.9, null).passes.length).toBe(2);
    expect(historyPage([], null, null)).toEqual({ total: 0, counts: { quiet: 0, acted: 0, warn: 0, error: 0 }, passes: [], more: false });
  });
  test('une passe nommée : elle seule, ou aucune', () => {
    expect(historyPage(passes, null, null, 'r7').passes.map((p) => p.summary)).toEqual(['p7']);
    expect(historyPage(passes, null, null, 'absente')).toEqual({ total: 150, counts: { quiet: 75, acted: 75, warn: 0, error: 0 }, passes: [], more: false });
  });
});

describe('prochaine passe', () => {
  const P = (at: number): Pass => ({ run: String(at), at, level: 'ok', status: 'ok', summary: '', minutes: null, costUsd: null, sessionId: null, files: [], quiet: false, dryRun: false, health: null, details: [], proposals: [], runDir: null });
  test('à l\'heure habituelle de la tâche, même après une passe lancée à la main', () => {
    const hourly = [0, 1, 2, 3].map((h) => P(MIDNIGHT + h * H + 15000)).concat(P(MIDNIGHT + 3 * H + 36 * 60000));
    expect(nextPass(hourly, 60, MIDNIGHT + 3 * H + 40 * 60000)).toBe(MIDNIGHT + 4 * H);
    const tenMin = [0, 1, 2].map((i) => P(MIDNIGHT + i * 600000 + 6 * 60000 + 11000));   // :06, :16, :26
    expect(nextPass(tenMin, 10, MIDNIGHT + 27 * 60000)).toBe(MIDNIGHT + 36 * 60000);
    expect(nextPass([], 60, NOW)).toBeNull();
    expect(nextPass(hourly, null, NOW)).toBeNull();
  });
});

describe('passe en cours', () => {
  test('session sans terminal dont la ligne de commande cite un dossier sous « runs »', () => {
    const d = def({ runs: 'C:\\Users\\moi\\AppData\\Local\\menage\\runs' });
    const sessions = [
      { pid: 1, sessionId: 'auto', headless: true, startedAt: NOW },
      { pid: 2, sessionId: 'manuelle', headless: false },
      { pid: 3, sessionId: 'autre', headless: true },
    ];
    const cl = new Map([
      [1, 'claude.exe -p --settings C:/Users/moi/AppData/Local/menage/runs/20261120-140000/settings.json --add-dir "C:\\Users\\moi\\AppData\\Local\\menage\\runs\\20261120-140000"'],
      [2, 'claude.exe --add-dir C:\\Users\\moi\\AppData\\Local\\menage\\runs\\x'],
      [3, 'claude.exe -p --add-dir C:\\ailleurs\\runs\\y'],
    ]);
    const r = runningPasses([d, def({ id: 'sans-dossier', runs: '' })], sessions, cl);
    expect([...r.keys()]).toEqual(['menage']);
    expect(r.get('menage')).toEqual({ run: '20261120-140000', runDir: join(d.runs, '20261120-140000'), sessionId: 'auto', pid: 1, at: NOW });
  });
});

describe('notifications : échecs seulement', () => {
  const P = (at: number, level: string): Pass => ({ run: String(at), at, level, status: 'ok', summary: '', minutes: null, costUsd: null, sessionId: null, files: [], quiet: false, dryRun: false, health: null, details: [], proposals: [], runDir: null });
  test('toute passe en erreur ; la 2e alerte d\'affilée une seule fois ; rien avant le point de départ', () => {
    const ps = [P(1, 'error'), P(2, 'warn'), P(3, 'warn'), P(4, 'warn'), P(5, 'ok'), P(6, 'warn'), P(7, 'error'), P(8, 'warn')];
    expect(passAlerts(ps, 0).map((p) => p.at)).toEqual([1, 3, 7]);
    expect(passAlerts(ps, 3).map((p) => p.at)).toEqual([7]);
    expect(passAlerts([P(1, 'warn'), P(2, 'warn')], 1).map((p) => p.at)).toEqual([2]);
  });
});

describe('fichiers et ordres (module complet)', () => {
  const root = join(dir, 'auto'); const runs = join(root, 'runs'); const hist = join(root, 'history.jsonl');
  mkdirSync(join(runs, 'p1'), { recursive: true }); mkdirSync(join(root, 'dehors'), { recursive: true });
  writeFileSync(join(runs, 'p1', 'recap.md'), '# récap'); writeFileSync(join(runs, 'p1', 'settings.json'), '{"secret":1}');
  writeFileSync(join(root, 'dehors', 'x.md'), 'hors du dossier des passes');
  const script = (name: string, body: string): string => { const f = join(root, name); writeFileSync(f, body); return f; };
  const fake = (defs: AutomationDef[]): Automations => new Automations({
    cfg: { modules: { automations: defs }, temp: root },
    driver: { call: async () => [] }, openSessions: async () => [],
  } as unknown as Dashboard);
  const now = Date.now();
  writeFileSync(hist, [
    line(now - H, { runDir: join(runs, 'p1'), files: ['recap.md', 'settings.json'] }),
    line(now - 30 * 60000, { runDir: join(root, 'dehors'), files: ['x.md'] }),
  ].join('\n') + '\n');
  const a = def({ id: 'auto', history: hist, runs, python: process.execPath, cli: script('ordre.mjs', `
    const m = process.argv[2];
    if (m === 'ko') { console.log('une passe tourne déjà (verrou)'); process.exit(3); }
    if (m === 'lent') setTimeout(() => {}, 2500); else console.log('fini : ' + process.argv.slice(2).join(' '));`),
    orders: [{ id: 'ko', label: 'KO', args: ['ko'], session: null, confirm: '' }, { id: 'lent', label: 'Lent', args: ['lent'], session: null, confirm: '' }, { id: 'ok', label: 'OK', args: ['ok', '--dry-run'], session: null, confirm: '' }] });

  test('historique d’un automate déclaré ; un autre : 404', () => {
    const m = fake([a]);
    const r = m.history('auto', null, null, null);
    expect(r.status).toBe(200); expect(r.body.id).toBe('auto'); expect(r.body.total).toBe(2);
    expect((r.body.passes as { run: string }[]).map((p) => p.run)).toEqual(['dehors', 'p1']);
    expect(JSON.stringify(r.body)).not.toContain(root.replace(/\\/g, '\\\\'));
    expect((m.history('auto', null, null, 'p1').body.passes as unknown[]).length).toBe(1);
    expect(m.history('inconnu', null, null, null).status).toBe(404);
  });

  test('fichier annoncé, dans le dossier de SA passe ; tout le reste refusé', () => {
    const m = fake([a]);
    const ok = m.file('auto', 'p1', 'recap.md');
    expect(ok.status).toBe(200); expect(ok.type).toBe('text/plain; charset=utf-8'); expect(ok.body!.toString()).toBe('# récap');
    expect(m.file('auto', 'p1', 'settings.json').status).toBe(200);        // annoncé par la passe : servi tel quel
    expect(m.file('auto', 'p1', 'absent.md').status).toBe(404);            // pas dans `files`
    expect(m.file('auto', 'p1', '..\\h.jsonl').status).toBe(403);
    expect(m.file('auto', 'p1', 'C:\\Windows\\win.ini').status).toBe(403);
    expect(m.file('auto', 'p1', '..').status).toBe(403);
    expect(m.file('auto', 'dehors', 'x.md').status).toBe(403);             // dossier hors de `runs`
    expect(m.file('inconnu', 'p1', 'recap.md').status).toBe(404);
    expect(fake([{ ...a, runs: '' }]).file('auto', 'p1', 'recap.md').status).toBe(404);
  });

  test('ordres : inconnu ⇒ 400 ; arrêt en erreur ⇒ 409 avec sa dernière ligne ; fini ; encore en cours', async () => {
    const m = fake([a]);
    expect(fake([]).enabled).toBe(false);
    expect(await m.order('auto', 'absent')).toEqual({ status: 400, body: { error: 'ordre inconnu' } });
    expect(await m.order('inconnu', 'ok')).toEqual({ status: 400, body: { error: 'ordre inconnu' } });
    expect(await m.order('auto', 'ko')).toEqual({ status: 409, body: { error: 'la commande s\'est arrêtée (code 3) : une passe tourne déjà (verrou)', code: 3 } });
    expect(await m.order('auto', 'ok')).toEqual({ status: 200, body: { done: true, output: 'fini : ok --dry-run' } });
    expect(await m.order('auto', 'lent')).toEqual({ status: 200, body: { started: true } });
  });

  test('compte rendu d\'une passe : celui de SA passe ; automate ou passe inconnus ⇒ 404', () => {
    const h2 = join(root, 'details.jsonl'); const t = now - 10 * 60000;
    writeFileSync(h2, line(t, { details: [{ title: 'Supprimés', items: ['C:/wt/a'], open: true }] }) + '\n');
    const m = fake([def({ id: 'purge', history: h2, runs: '' })]);
    expect(m.details('purge', iso(t))).toEqual({ status: 200, body: { sections: [{ title: 'Supprimés', items: ['C:/wt/a'], open: true }], proposals: [] } });
    expect(m.details('purge', iso(t - 60000)).status).toBe(404);
    expect(m.details('autre', iso(t)).status).toBe(404);
  });

  test('geste proposé : ouvre une session dans le dossier de l\'automate, sur son prompt ; sinon 404', async () => {
    const h3 = join(root, 'gestes.jsonl'); const t = now - 5 * 60000;
    writeFileSync(h3, line(t, { proposals: [{ title: 'Baisser le volume', why: 'au-dessus du forfait', gain: '~40 €/mois', prompt: 'Fais le geste A' }, { title: 'sans prompt' }] }) + '\n');
    const r = { promptFile: 'p.md', cwd: 'C:\\depot', at: [], days: [], monthDays: [], model: '', args: [], timeoutMinutes: 30 };
    const m = fake([def({ id: 'g', label: 'Coûts', history: h3, runs: '', run: r })]);
    expect(m.details('g', iso(t)).body).toMatchObject({ proposals: [{ title: 'Baisser le volume', why: 'au-dessus du forfait', gain: '~40 €/mois' }] });
    expect(JSON.stringify(m.details('g', iso(t)).body)).not.toContain('Fais le geste A');
    expect(await m.propose('g', iso(t), 0)).toEqual({ status: 500, body: { error: 'ouverture de session indisponible' } });
    const seen: string[][] = [];
    m.openSession = async (cwd, prompt, name) => { seen.push([cwd, prompt, name]); return null; };
    expect(await m.propose('g', iso(t), 0)).toEqual({ status: 200, body: { session: true } });
    expect(seen).toEqual([['C:\\depot', 'Fais le geste A', 'Coûts — Baisser le volume']]);
    expect((await m.propose('g', iso(t), 1)).status).toBe(404);              // le geste sans prompt a été écarté
    expect((await m.propose('g', iso(t - 60000), 0)).status).toBe(404);
    expect((await m.propose('autre', iso(t), 0)).status).toBe(404);
  });

  test('geste proposé par la passe d\'un SCRIPT : même bouton ; dossier déclaré, sinon le dépôt du script ; aucun ⇒ 409', async () => {
    const h4 = join(root, 'gestes-script.jsonl'); const t = now - 5 * 60000;
    writeFileSync(h4, line(t, { proposals: [{ title: 'Retirer le flag A', why: 'allumé partout depuis 60 semaines', prompt: 'Retire le flag A' }] }) + '\n');
    const open = (m: Automations): string[][] => { const seen: string[][] = []; m.openSession = async (cwd, prompt, name) => { seen.push([cwd, prompt, name]); return null; }; return seen; };
    const repo = join(root, 'depot'); mkdirSync(join(repo, '.git'), { recursive: true }); mkdirSync(join(repo, 'scripts', 'flags'), { recursive: true });
    const cli = join(repo, 'scripts', 'flags', 'flags.py');
    const m = fake([def({ id: 'f', label: 'Flags', history: h4, runs: '', cli })]); const seen = open(m);
    expect(await m.propose('f', iso(t), 0)).toEqual({ status: 200, body: { session: true } });
    expect(seen).toEqual([[repo, 'Retire le flag A', 'Flags — Retirer le flag A']]);
    const m2 = fake([def({ id: 'f', label: 'Flags', history: h4, runs: '', cli, sessionCwd: 'C:\\ailleurs' })]); const seen2 = open(m2);
    await m2.propose('f', iso(t), 0);
    expect(seen2[0]![0]).toBe('C:\\ailleurs');
    const m3 = fake([def({ id: 'f', history: h4, runs: '' })]); const seen3 = open(m3);     // ni prompt, ni script, ni dossier déclaré
    expect(await m3.propose('f', iso(t), 0)).toEqual({ status: 409, body: { error: 'aucun dossier où ouvrir la session : déclarez `sessionCwd` sur cet automate' } });
    expect(seen3).toEqual([]);
  });

  test('proposalCwd : dossier déclaré, puis celui du prompt, puis le dépôt du script, puis son dossier', () => {
    const r = { promptFile: 'p.md', cwd: 'C:\\depot', at: [], days: [], monthDays: [], model: '', args: [], timeoutMinutes: 30 };
    const cli = join('C:\\src', 'depot', 'scripts', 'x', 'x.py'); const top = join('C:\\src', 'depot');
    expect(proposalCwd({ sessionCwd: 'C:\\dit', run: r, cli }, () => true)).toBe('C:\\dit');
    expect(proposalCwd({ sessionCwd: '', run: r, cli }, () => true)).toBe('C:\\depot');
    expect(proposalCwd({ sessionCwd: '', run: null, cli }, (d) => d === top)).toBe(top);
    expect(proposalCwd({ sessionCwd: '', run: null, cli }, () => false)).toBe(join(top, 'scripts', 'x'));
    expect(proposalCwd({ sessionCwd: '', run: null, cli: '' }, () => true)).toBe('');
  });

  test('ordre « session » : ouvre une session interactive, sans lancer la commande ; refus relayé', async () => {
    const m = fake([def({ id: 's', orders: [{ id: 'guidee', label: 'Purge guidée', args: [], session: { cwd: 'C:\\x', prompt: 'Lance le skill' }, confirm: '' }] })]);
    expect(await m.order('s', 'guidee')).toEqual({ status: 500, body: { error: 'ouverture de session indisponible' } });
    const seen: string[][] = [];
    m.openSession = async (cwd, prompt, name) => { seen.push([cwd, prompt, name]); return null; };
    expect(await m.order('s', 'guidee')).toEqual({ status: 200, body: { session: true } });
    expect(seen).toEqual([['C:\\x', 'Lance le skill', 'Ménage — Purge guidée']]);
    m.openSession = async () => 'dossier non proposé';
    expect(await m.order('s', 'guidee')).toEqual({ status: 409, body: { error: 'dossier non proposé' } });
    expect((await m.view(now - 24 * H) as { automations: { orders: unknown[] }[] }).automations[0]!.orders).toEqual([{ id: 'guidee', label: 'Purge guidée', confirm: '', session: true }]);
  });

  test('vue et notifications : le premier passage se cale, une nouvelle passe en erreur est signalée une fois', async () => {
    const m = fake([a]);
    const v = await m.view(now - 24 * H) as { automations: { passes: unknown[] }[] };
    expect(v.automations[0]!.passes).toHaveLength(2);
    expect(m.alerts()).toEqual([]);
    appendFileSync(hist, line(Date.now(), { status: 'failed', level: 'error', summary: 'récap impossible' }) + '\n');
    expect(m.alerts().map((x) => x.pass.summary)).toEqual(['récap impossible']);
    expect(m.alerts()).toEqual([]);
  });
});

describe('« vu » : ce qu\'un automate signale ne le range plus à regarder', () => {
  test('la vue porte l\'heure du « vu » et les échecs des 7 jours plus récents que lui', () => {
    const passes = [line(MIDNIGHT - 30 * H, { status: 'failed', level: 'error' }), line(MIDNIGHT + H, { status: 'failed', level: 'error' }), line(MIDNIGHT + 2 * H, {})].map((l) => passOf(JSON.parse(l))!);
    expect(automationView(def(), passes, true, null, MIDNIGHT, NOW)).toMatchObject({ seenAt: 0, week: { failures: 2, failuresUnseen: 2 } });
    expect(automationView(def(), passes, true, null, MIDNIGHT, NOW, MIDNIGHT).week).toMatchObject({ failures: 2, failuresUnseen: 1 });
    expect(automationView(def(), passes, true, null, MIDNIGHT, NOW, NOW)).toMatchObject({ seenAt: NOW, week: { failures: 2, failuresUnseen: 0 } });
  });
  test('fichier des « vu » : ce qui ne se lit pas est ignoré', () => {
    expect(seenOf('{"a":12,"b":"x","c":-1,"d":null}')).toEqual({ a: 12 });
    expect(seenOf('pas du json')).toEqual({}); expect(seenOf('[1]')).toEqual({});
  });
  test('marquer « vu » : noté dans le dossier d\'état, relu par la vue ; automate inconnu refusé ; un automate retiré quitte le fichier', async () => {
    const state = join(dir, 'state-vu'); const file = join(state, 'automations-seen.json');
    const fake = (defs: AutomationDef[]): Automations => new Automations({
      cfg: { modules: { automations: defs }, temp: dir }, stateDir: state, sf: (n: string) => join(state, n),
      driver: { call: async () => [] }, openSessions: async () => [],
    } as unknown as Dashboard);
    const a = def({ id: 'un', history: join(dir, 'absent.jsonl') }); const b = def({ id: 'deux', history: join(dir, 'absent.jsonl') });
    const both = fake([a, b]);
    expect(both.seen('inconnu').status).toBe(404); expect(existsSync(file)).toBe(false);
    const r = both.seen('un'); expect(r.status).toBe(200);
    expect(both.seen('deux').status).toBe(200);
    const view = await both.view(Date.now() - H) as { automations: { id: string; seenAt: number }[] };
    expect(view.automations.map((x) => [x.id, x.seenAt > 0])).toEqual([['un', true], ['deux', true]]);
    expect(view.automations[0]!.seenAt).toBe(r.body.seenAt);
    const one = fake([b]);                                            // « un » n'est plus déclaré
    one.seen('deux');
    expect(Object.keys(seenOf(readFileSync(file, 'utf8')))).toEqual(['deux']);
  });
});
