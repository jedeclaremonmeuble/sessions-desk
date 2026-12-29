// Page : la ligne de signaux sous les signes vitaux (signalsView, PURE, extraite de app.js et exécutée seule) — ce que
// surveille un automate, l'état de déploiement, les exécutions GitHub Actions des dépôts suivis, la connexion des
// outils en ligne de commande, les autres postes du propriétaire, les serveurs MCP tombés dans les sessions.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { PAGE_DIR } from './helpers.ts';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
const m = /\nfunction signalsView\(autos, dep, flows, now, conns, mcp, peers, cc, envs\) \{[\s\S]*?\n\}\n/.exec(js);
if (!m) throw new Error('signalsView introuvable dans la page');
const ml = /\nfunction loginState\(login, now\) \{[\s\S]*?\n\}\n/.exec(js);
if (!ml) throw new Error('loginState introuvable dans la page');
const loginState = new Function(`${ml[0]}; return loginState;`)() as (l: unknown, now: number) => { level: string; left: number | null; date: string } | null;
const signalsView = new Function(`${ml[0]}${m[0]}; return signalsView;`)() as (autos: unknown, dep: unknown, flows: unknown, now: number, conns?: unknown, mcp?: unknown, peers?: unknown, cc?: unknown, envs?: unknown) => { cells: any[] } | null;

const NOW = Date.UTC(2026, 10, 20, 14, 0); const MIN = 60000;
const auto = (health: Record<string, unknown> | null, o: Record<string, unknown> = {}) => ({ id: 'sante', label: 'Santé prod', icon: '🩺', everyMinutes: 60,
  health: health && { level: 'ok', label: 'calme', at: NOW - 12 * MIN, run: '20261120-134800', summary: 'rien à signaler', dryRun: false, ...health }, ...o });
const dep = (o: Record<string, unknown> = {}) => ({ label: 'MonAppli', at: NOW - 2 * MIN, error: null, big: 'à jour', late: false, pending: 0, settled: true,
  lines: [{ name: 'api', sha: '49fc299b3f', text: 'à jour' }], ...o });
const wf = (o: Record<string, unknown> = {}) => ({ id: 1, workflow: 'tests', branch: 'main', title: 'fix: une chose (#12)', at: NOW - 10 * MIN, url: 'https://github.com/moi/appli/actions/runs/1', state: 'ok', running: false, ...o });
const repo = (o: Record<string, unknown> = {}) => ({ repo: 'moi/appli', at: NOW - MIN, error: false, branch: 'main', url: 'https://github.com/moi/appli/actions', main: [wf()], running: 0, active: [], failed: [], ...o });
const conn = (o: Record<string, unknown> = {}) => ({ id: 'nuage', label: 'Nuage', icon: '☁', login: 'nuage login', state: 'ok', detail: 'alex@example.com', at: NOW - 4 * MIN, since: NOW - 60 * MIN, error: false, ...o });
const mv = /\nfunction versionCells\(v, now\) \{[\s\S]*?\n\}\n/.exec(js);
if (!mv) throw new Error('versionCells introuvable dans la page');
const versionCells = new Function(`const T = (fr) => fr; ${mv[0]}; return versionCells;`)() as (v: unknown, now: number) => any[];
const one = (autos: unknown, d: unknown, flows: unknown) => signalsView(autos, d, flows, NOW)!.cells[0];

describe('ligne de signaux', () => {
  test('rien à montrer : pas de ligne', () => {
    expect(signalsView(null, null, null, NOW)).toBeNull();
    expect(signalsView([auto(null)], null, { repos: [] }, NOW)).toBeNull();
  });

  test('automate qui surveille : sa dernière valeur, colorée par son rang ; un clic ouvre la passe', () => {
    expect(one([auto({})], null, null)).toMatchObject({ key: 'health:sante', icon: '🩺', label: 'Santé prod', big: 'calme', level: 'busy', stale: false, go: { pass: 'sante:20261120-134800' } });
    expect(one([auto({ level: 'warn', label: 'degrade' })], null, null)).toMatchObject({ big: 'degrade', level: 'ask' });
    expect(one([auto({ level: 'error', label: 'incident' })], null, null).level).toBe('waiting');
    expect(one([auto({ level: 'unknown', label: 'inédit' })], null, null)).toMatchObject({ big: 'inédit', level: 'idle' });
    const c = one([auto({ dryRun: true })], null, null);
    expect(c.tip).toBe('Santé prod : calme — relevé il y a 12 min (passe à blanc)\nrien à signaler');
  });

  test('relevé de santé ancien (deux périodes et demie sans passe) : estompé, et dit', () => {
    const c = one([auto({ at: NOW - 151 * MIN })], null, null);
    expect(c.stale).toBe(true);
    expect(c.tip).toContain('Relevé ancien');
    expect(one([auto({ at: NOW - 149 * MIN })], null, null).stale).toBe(false);
    expect(one([auto({ at: NOW - 20 * 60 * MIN }, { everyMinutes: null })], null, null).stale).toBe(false);   // sans période : un jour
  });

  test('déploiement : à jour en vert, commits en attente comptés, retard en orange ; un clic ouvre l\'écran', () => {
    expect(one(null, dep(), null)).toMatchObject({ key: 'deploy', label: 'MonAppli', big: 'à jour', level: 'busy', stale: false, go: { view: 'deploys' } });
    expect(one(null, dep({ pending: 3, settled: false, big: 'déploiement' }), null)).toMatchObject({ big: '3 en attente', level: 'idle' });
    expect(one(null, dep({ pending: 3, settled: false, late: true, big: '2 en retard' }), null)).toMatchObject({ big: '2 en retard', level: 'ask' });
    expect(one(null, dep({ pending: 0, settled: false, big: 'déploiement' }), null)).toMatchObject({ big: 'déploiement', level: 'idle' });
    expect(one(null, dep(), null).tip).toBe('MonAppli — relevé il y a 2 min\napi 49fc299b3f — à jour');
    // Version en service : le commit (ou le nombre de versions), depuis quand (« ≥ » : au moins), puis l'état.
    const v = { sha: '49fc299b3f', nSha: 1, since: NOW - 25 * MIN, sinceSure: true };
    expect(one(null, dep(v), null).big).toBe('49fc299 · 25 min · à jour');
    expect(one(null, dep({ ...v, pending: 3, settled: false, big: 'déploiement' }), null).big).toBe('49fc299 · 25 min · ⏳3');
    expect(one(null, dep({ ...v, pending: 3, settled: false, late: true, big: '2 en retard' }), null).big).toBe('49fc299 · 25 min · 2 en retard');
    expect(one(null, dep({ ...v, sinceSure: false, since: NOW - 3 * 60 * MIN }), null).big).toBe('49fc299 · ≥ 3 h · à jour');
    expect(one(null, dep({ sha: '', nSha: 2, since: null }), null).big).toBe('2 versions · à jour');
    expect(one(null, dep({ lines: [{ name: 'api', sha: '49fc299b3f', text: 'à jour', age: 'depuis 25 min' }] }), null).tip).toBe('MonAppli — relevé il y a 2 min\napi 49fc299b3f — à jour · depuis 25 min');
    expect(one(null, dep({ error: 'hôte muet' }), null)).toMatchObject({ stale: true });
    expect(one(null, dep({ at: NOW - 21 * MIN }), null).stale).toBe(true);
  });

  test('version du lanceur : son numéro, depuis quand, ce qui attend ; orange après 30 min d’attente, grisée si le relevé est vieux', () => {
    const lv = (o: Record<string, unknown> = {}) => ({ launcher: { at: NOW - 2 * MIN, number: 166, sha: 'aaaaaaaaaa', pending: 0, pendingSince: null, since: NOW - 25 * MIN, sinceSure: true, ...o } });
    expect(versionCells(null, NOW)).toEqual([]); expect(versionCells({ launcher: null }, NOW)).toEqual([]);
    const c = versionCells(lv(), NOW)[0];
    expect(c).toMatchObject({ key: 'launcher', icon: '🤖', label: 'Lanceur', big: 'n° 166 · 25 min', level: 'busy', stale: false, go: { view: 'launcher' } });
    expect(c.tip.split('\n')).toEqual(['Lanceur de ce poste : n° 166 · aaaaaaaaaa — relevé il y a 2 min', 'En service depuis 25 min', 'À jour avec la branche principale', 'Clic : ouvrir l’écran du lanceur']);
    expect(versionCells(lv({ pending: 1, pendingSince: NOW - 10 * MIN }), NOW)[0]).toMatchObject({ big: 'n° 166 · 25 min · ⏳1', level: 'idle' });
    const late = versionCells(lv({ pending: 2, pendingSince: NOW - 45 * MIN, sinceSure: false, since: NOW - 3 * 60 * MIN }), NOW)[0];
    expect(late).toMatchObject({ big: 'n° 166 · ≥ 3 h · ⏳2', level: 'ask' });
    expect(late.tip).toContain('En service depuis au moins 3 h'); expect(late.tip).toContain('2 commit(s) en attente depuis 45 min');
    expect(versionCells(lv({ number: null, since: null, pending: null }), NOW)[0]).toMatchObject({ big: 'aaaaaaa', level: 'idle' });
    const old = versionCells(lv({ at: NOW - 21 * MIN }), NOW)[0];
    expect(old.stale).toBe(true); expect(old.tip).toContain('Relevé ancien');
  });

  test('version de Sessions Desk : celle du poste et depuis quand ; un autre poste resté sur une autre version, orange après 30 min', () => {
    const desk = (o: Record<string, unknown> = {}) => ({ desk: { version: '0.1.72', commit: 'a'.repeat(40), deployedAt: NOW - 2 * 60 * MIN, peers: [], ...o } });
    expect(versionCells({ desk: null }, NOW)).toEqual([]); expect(versionCells(desk({ version: '' }), NOW)).toEqual([]);
    const c = versionCells(desk(), NOW)[0];
    expect(c).toMatchObject({ key: 'desk', icon: '🖥', label: 'Sessions Desk', big: 'v0.1.72 · 2 h', level: 'busy', stale: false, go: {} });
    expect(c.tip.split('\n')).toEqual(['Sessions Desk de ce poste : v0.1.72 · aaaaaaaaaa — posé il y a 2 h']);
    expect(versionCells(desk({ version: '0.1.72-dev', deployedAt: null }), NOW)[0].big).toBe('v0.1.72-dev');   // checkout de développement
    const same = versionCells(desk({ peers: [{ name: 'portable', ok: true, version: '0.1.72', deployedAt: NOW - 100 * MIN }] }), NOW)[0];
    expect(same).toMatchObject({ big: 'v0.1.72 · 2 h', level: 'busy', go: { view: 'hosts' } });
    expect(same.tip).toContain('portable — v0.1.72'); expect(same.tip).not.toContain('différente');
    const diff = versionCells(desk({ peers: [{ name: 'portable', ok: true, version: '0.1.70', deployedAt: NOW - 5 * 60 * MIN }] }), NOW)[0];
    expect(diff).toMatchObject({ big: 'v0.1.72 · 2 h · ≠ portable', level: 'ask' });
    expect(diff.tip).toContain('portable — v0.1.70 (différente)'); expect(diff.tip).toContain('depuis plus de 30 min');
    // Mise à jour en train de passer d'un poste à l'autre : dite, sans alerte.
    expect(versionCells(desk({ deployedAt: NOW - 5 * MIN, peers: [{ name: 'portable', ok: true, version: '0.1.70' }] }), NOW)[0]).toMatchObject({ big: 'v0.1.72 · 5 min · ≠ portable', level: 'busy' });
    // Un poste injoignable ne dit que son dernier relevé : pas un écart.
    const off = versionCells(desk({ peers: [{ name: 'portable', ok: false, version: '0.1.70' }, { name: 'fixe', ok: true, version: '0.1.72' }, { name: 'neuf', ok: true, version: '' }] }), NOW)[0];
    expect(off).toMatchObject({ big: 'v0.1.72 · 2 h', level: 'busy' });
    expect(off.tip).toContain('portable — v0.1.70 (différente) — injoignable, dernier relevé'); expect(off.tip).not.toContain('neuf');
  });

  test('exécutions : branche principale verte, rouge avec le nom du workflow, ce qui tourne compté', () => {
    expect(one(null, null, { repos: [repo()] })).toMatchObject({ key: 'flow:moi/appli', label: 'appli', big: '✓', level: 'busy', stale: false, go: { url: 'https://github.com/moi/appli/actions' } });
    const red = one(null, null, { repos: [repo({ main: [wf({ workflow: 'garde', state: 'failed', url: 'https://github.com/moi/appli/actions/runs/7' }), wf()], running: 2, active: [wf({ branch: 'feat/x' })] })] });
    expect(red).toMatchObject({ big: '✗ garde ⏳2', level: 'waiting', go: { url: 'https://github.com/moi/appli/actions/runs/7' } });   // le clic mène à l'exécution en échec
    expect(one(null, null, { repos: [repo({ main: [wf({ state: 'failed' }), wf({ workflow: 'garde', state: 'failed' })] })] }).big).toBe('✗ 2');
    // ce qui a cassé : dit au survol, et le clic ouvre le job
    const why = one(null, null, { repos: [repo({ main: [wf({ state: 'failed', broken: { job: 'windows', step: 'Tests', url: 'https://github.com/moi/appli/actions/runs/1/job/9', more: 2 } }), wf({ workflow: 'garde', state: 'failed', broken: { job: 'gitleaks', step: '', url: '', more: 0 } })] })] });
    expect(why.tip).toContain('↳ job « windows » › étape « Tests » (+2 autres en échec)');
    expect(why.tip).toMatch(/↳ job « gitleaks »$/);
    expect(why.go.url).toBe('https://github.com/moi/appli/actions/runs/1/job/9');
    // sur quoi enquêter : les workflows en échec de la branche principale, avec le dossier du dépôt quand il est connu
    expect(why.go.red).toEqual([
      { repo: 'moi/appli', dir: '', branch: 'main', workflow: 'tests', id: 1, url: 'https://github.com/moi/appli/actions/runs/1', title: 'fix: une chose (#12)', broken: { job: 'windows', step: 'Tests', url: 'https://github.com/moi/appli/actions/runs/1/job/9', more: 2 } },
      { repo: 'moi/appli', dir: '', branch: 'main', workflow: 'garde', id: 1, url: 'https://github.com/moi/appli/actions/runs/1', title: 'fix: une chose (#12)', broken: { job: 'gitleaks', step: '', url: '', more: 0 } }]);
    expect(one(null, null, { repos: [repo({ dir: 'C:\\code\\appli', main: [wf({ state: 'failed' })] })] }).go.red).toMatchObject([{ dir: 'C:\\code\\appli', broken: null }]);
    expect(one(null, null, { repos: [repo({ main: Array.from({ length: 6 }, (_, i) => wf({ workflow: 'w' + i, state: 'failed' })) })] }).go.red).toHaveLength(4);
    expect(one(null, null, { repos: [repo()] }).go.red).toEqual([]);   // verte : rien à enquêter
    expect(one(null, null, { repos: [repo({ main: [wf({ broken: { job: 'x', step: 'y', url: '', more: 0 } })] })] }).tip).not.toContain('↳');   // verte depuis : rien à dire
    expect(one(null, null, { repos: [repo({ main: [] })] })).toMatchObject({ big: '–', level: 'idle' });
  });

  test('exécutions : le survol détaille la branche principale, ce qui tourne et les échecs des autres branches', () => {
    const c = one(null, null, { repos: [repo({ main: [wf({ running: true })], running: 1, active: [wf({ branch: 'feat/x', title: 'en cours' })], failed: [wf({ branch: 'fix/y', title: 'cassée', at: NOW - 3 * 60 * MIN })] })] });
    expect(c.tip.split('\n')).toEqual(['moi/appli — main — relevé il y a 1 min', '✓ tests ⏳ — fix: une chose (#12) (il y a 10 min)', '', 'En cours (1) :', 'tests · feat/x — en cours (il y a 10 min)',
      '', 'En échec sur d’autres branches (24 h) :', 'tests · fix/y — cassée (il y a 3 h)']);
    expect(c.level).toBe('busy');                                    // un échec ailleurs ne rougit pas le dépôt
  });

  test('exécutions : jamais lu, lecture en échec, relevé ancien', () => {
    expect(one(null, null, { repos: [repo({ at: null, main: [] })] })).toMatchObject({ big: '…', level: 'idle', stale: false });
    expect(one(null, null, { repos: [repo({ at: null, error: true, main: [] })] })).toMatchObject({ big: '⚠', level: 'ask' });
    const old = one(null, null, { repos: [repo({ error: true })] });
    expect(old).toMatchObject({ big: '✓', stale: true });
    expect(old.tip).toContain('Lecture en échec');
    expect(one(null, null, { repos: [repo({ at: NOW - 6 * MIN })] }).stale).toBe(true);
  });

  test('ordre des cases : santé, déploiement, dépôts, outils', () => {
    expect(signalsView([auto({})], dep(), { repos: [repo(), repo({ repo: 'moi/outils' })] }, NOW, { list: [conn()] })!.cells.map((c) => c.key)).toEqual(['health:sante', 'deploy', 'flow:moi/appli', 'flow:moi/outils', 'conn:nuage']);
  });

  test('outil connecté : vert, le compte au survol ; un clic ouvre un terminal sur la commande de connexion déclarée', () => {
    const c = signalsView(null, null, null, NOW, { list: [conn()] })!.cells[0];
    expect(c).toMatchObject({ key: 'conn:nuage', icon: '☁', label: 'Nuage', big: '✓', level: 'busy', stale: false, go: { copy: 'nuage login', login: 'nuage' } });
    expect(c.tip.split('\n')).toEqual(['Nuage : connecté — alex@example.com — vérifié il y a 4 min', 'Clic : ouvrir un terminal sur « nuage login » (à distance : la copier)']);
    expect(signalsView(null, null, null, NOW, { list: [conn({ icon: '', login: '' })] })!.cells[0]).toMatchObject({ icon: '🔑', go: { copy: '', login: '' } });
  });
  test('compte lu par l’expression `account` : écrit dans la case et au survol ; rien lu : dit au survol', () => {
    const c = signalsView(null, null, null, NOW, { list: [conn({ account: 'alex-admin' })] })!.cells[0];
    expect(c).toMatchObject({ big: '✓ alex-admin', level: 'busy' });
    expect(c.tip.split('\n')[1]).toBe('Compte : alex-admin');
    const none = signalsView(null, null, null, NOW, { list: [conn({ account: '' })] })!.cells[0];
    expect(none.big).toBe('✓');
    expect(none.tip).toContain('Compte non lu');
    expect(signalsView(null, null, null, NOW, { list: [conn({ state: 'down', account: 'alex-admin' })] })!.cells[0].big).toBe('à reconnecter');
  });
  test('compte attendu : vert quand c’est lui (sans égard à la casse), orange sinon ou quand rien n’est lu', () => {
    const cell = (o: Record<string, unknown>) => signalsView(null, null, null, NOW, { list: [conn({ expectAccount: 'alex-admin', ...o })] })!.cells[0];
    const good = cell({ account: 'Alex-Admin' });
    expect(good).toMatchObject({ big: '✓ Alex-Admin', level: 'busy' });
    expect(good.tip.split('\n')[1]).toBe('Compte : Alex-Admin (attendu)');
    const other = cell({ account: 'alex' });
    expect(other).toMatchObject({ big: '⚠ alex', level: 'ask' });
    expect(other.tip).toContain('Compte attendu : alex-admin. Les sessions qui appellent cet outil agissent sous un autre compte.');
    expect(cell({ account: '' })).toMatchObject({ big: '⚠ compte ?', level: 'ask' });
    expect(cell({ state: 'down', account: '' })).toMatchObject({ big: 'à reconnecter', level: 'waiting' });   // déconnecté : le rouge passe avant
  });

  test('autre poste joignable : vert, le nombre de ses sessions au survol ; un clic ouvre l’écran « Postes »', () => {
    const c = signalsView(null, null, null, NOW, null, null, [{ name: 'portable', ok: true, at: NOW - 1000, error: null, since: 0, n: 3 }])!.cells[0];
    expect(c).toMatchObject({ key: 'peer:portable', icon: '🖧', label: 'portable', big: '✓', level: 'busy', stale: false, go: { view: 'hosts' } });
    expect(c.tip.split('\n')).toEqual(['Poste « portable » : joignable — 3 session(s) ouverte(s) dans la liste', 'Clic : ouvrir l’écran « Postes »']);
  });

  test('autre poste dont le dernier relevé est gardé (lecture manquée) : toujours vert, le survol dit l’échec', () => {
    const c = signalsView(null, null, null, NOW, null, null, [{ name: 'portable', ok: true, stale: true, at: NOW - 12_000, error: 'pas de réponse', since: NOW - 2000, n: 3 }])!.cells[0];
    expect(c).toMatchObject({ big: '✓', level: 'busy' });
    expect(c.tip.split('\n')).toEqual(['Poste « portable » : joignable — 3 session(s) ouverte(s) dans la liste', 'Dernière lecture en échec (pas de réponse) : dernier relevé gardé, une minute au plus.', 'Clic : ouvrir l’écran « Postes »']);
    const late = signalsView(null, null, null, NOW, null, null, [{ name: 'portable', ok: true, stale: true, at: NOW - 12_000, error: null, since: 0, n: 3 }])!.cells[0];
    expect(late.tip.split('\n')[1]).toBe('Relevé de plus de 10 s : gardé, une minute au plus.');
  });

  test('autre poste injoignable : orange, depuis quand, pourquoi, et la dernière lecture réussie', () => {
    const c = signalsView(null, null, null, NOW, null, null, [{ name: 'portable', ok: false, at: NOW - 3 * 60 * MIN, error: 'pas de réponse', since: NOW - 12 * MIN, n: 0, url: '' }])!.cells[0];
    expect(c).toMatchObject({ big: 'injoignable 12 min', level: 'ask', go: { view: 'hosts' } });
    expect(c.tip.split('\n')).toEqual(['Poste « portable » injoignable depuis 12 min : pas de réponse', 'Dernière lecture réussie il y a 3 h',
      'Ses sessions ne sont plus dans la liste tant qu’il ne répond pas. Éteint ou en veille : c’est attendu.', 'Clic : ouvrir l’écran « Postes »']);
    const never = signalsView(null, null, null, NOW, null, null, [{ name: 'portable', ok: false, at: 0, error: 'ENOTFOUND', since: 0, n: 0, url: '' }])!.cells[0];
    expect(never.big).toBe('injoignable');
    expect(never.tip.split('\n').slice(0, 2)).toEqual(['Poste « portable » injoignable : ENOTFOUND', 'Jamais lu depuis le démarrage de ce serveur']);
  });

  test('autre poste pas encore lu (page tout juste ouverte) : ni vert ni alerte ; placé après les outils, avant MCP', () => {
    const p = { name: 'portable', ok: false, at: 0, error: null, since: 0, n: 0, url: '' };
    expect(signalsView(null, null, null, NOW, null, null, [p, null])!.cells).toMatchObject([{ big: '…', level: 'idle' }]);
    expect(signalsView(null, null, null, NOW, { list: [conn()] }, [{ key: 'k', label: 'une session', down: ['outil'] }], [p])!.cells.map((c) => c.key)).toEqual(['conn:nuage', 'peer:portable', 'mcp']);
  });

  test('outil à reconnecter : rouge, avec ce que la commande a dit et depuis quand', () => {
    const c = signalsView(null, null, null, NOW, { list: [conn({ state: 'down', detail: 'ERROR: run the login command', since: NOW - 3 * 60 * MIN, at: NOW - MIN })] })!.cells[0];
    expect(c).toMatchObject({ big: 'à reconnecter', level: 'waiting' });
    expect(c.tip.split('\n')).toEqual(['Nuage : à reconnecter — ERROR: run the login command — vérifié il y a 1 min', 'Déconnecté depuis 3 h', 'Clic : ouvrir un terminal sur « nuage login » (à distance : la copier)']);
  });

  test('serveurs MCP tombés : une seule case, orange, après les outils ; un clic ouvre la première session touchée', () => {
    const sess = (key: string, label: string, down: string[]) => ({ key, label, down });
    expect(signalsView(null, null, null, NOW, null, [])).toBeNull();
    expect(signalsView(null, null, null, NOW, null, [sess('a', 'Panier', [])])).toBeNull();
    const one = signalsView(null, null, null, NOW, { list: [conn()] }, [sess('a', 'Refonte du panier', ['claude.ai Supervision'])])!.cells;
    expect(one.map((c) => c.key)).toEqual(['conn:nuage', 'mcp']);
    expect(one[1]).toMatchObject({ icon: '🔌', label: 'MCP', big: 'Supervision', level: 'ask', stale: false, go: { session: 'a' } });
    expect(one[1].tip.split('\n')[1]).toBe('Supervision — Refonte du panier');
  });

  test('serveurs MCP tombés : le même dans plusieurs sessions est compté ; plusieurs serveurs, le plus répandu d’abord', () => {
    const sess = (key: string, label: string, down: string[]) => ({ key, label, down });
    const same = signalsView(null, null, null, NOW, null, [sess('a', 'Panier', ['claude.ai Supervision']), sess('b', 'Facture', ['claude.ai Supervision'])])!.cells[0];
    expect(same).toMatchObject({ big: 'Supervision ×2', go: { session: 'a' } });
    expect(same.tip.split('\n')[1]).toBe('Supervision — 2 sessions : Panier, Facture');
    const many = signalsView(null, null, null, NOW, null, [sess('a', 'Panier', ['plugin:demo:data', 'claude.ai Agenda']), sess('b', 'Facture', ['claude.ai Supervision', 'plugin:demo:data'])])!.cells[0];
    expect(many).toMatchObject({ big: '3 à reconnecter', go: { session: 'a' } });
    expect(many.tip.split('\n').slice(1, 4)).toEqual(['plugin:demo:data — 2 sessions : Panier, Facture', 'Agenda — Panier', 'Supervision — Facture']);
    expect(many.tip).toContain('Clic : ouvrir « Panier »');
    const crowd = signalsView(null, null, null, NOW, null, ['a', 'b', 'c', 'd', 'e'].map((k) => sess(k, 'S' + k, ['crm-demo'])))!.cells[0];
    expect(crowd.tip.split('\n')[1]).toBe('crm-demo — 5 sessions : Sa, Sb, Sc, Sd…');
  });

  test('sonde « chrome » : verte quand l’extension tourne ici, orange « fermé » sinon, grise hors système pris en charge', () => {
    const cell = (o: Record<string, unknown>) => signalsView(null, null, null, NOW, { list: [conn({ id: 'chrome', label: 'Chrome', icon: '', login: '', kind: 'chrome', detail: 'Navigateur de test', ...o })] })!.cells[0];
    const on = cell({});
    expect(on).toMatchObject({ key: 'conn:chrome', icon: '🌐', big: '✓', level: 'busy', stale: false, go: { copy: '', login: '' } });
    expect(on.tip.split('\n')).toEqual(['Chrome : l’extension tourne dans un Chrome de ce poste — vérifié il y a 4 min', 'Navigateur apparié à Claude Code sur ce poste : Navigateur de test', 'Ne dit pas que l’extension est connectée au compte : seule une session le sait.']);
    const off = cell({ state: 'off', since: NOW - 3 * 60 * MIN, at: NOW - MIN });
    expect(off).toMatchObject({ big: 'fermé', level: 'ask' });
    expect(off.tip.split('\n').slice(0, 2)).toEqual(['Chrome : aucun Chrome de ce poste ne fait tourner l’extension — vérifié il y a 1 min', 'Fermé depuis 3 h']);
    expect(off.tip).toContain('le Chrome d’un autre poste');
    expect(cell({ state: 'unsupported', detail: '' })).toMatchObject({ big: '–', level: 'idle', tip: 'Chrome : non pris en charge sur ce système' });
    expect(cell({ state: null, detail: '', at: null, since: null })).toMatchObject({ big: '…', level: 'idle' });
    expect(cell({ error: true })).toMatchObject({ big: '✓', stale: true });
  });

  test('case « Chrome » : un autre poste apparié au même navigateur — orange, dit au survol', () => {
    const cell = (o: Record<string, unknown>) => signalsView(null, null, null, NOW, { list: [conn({ id: 'chrome', label: 'Chrome', icon: '', login: '', kind: 'chrome', detail: '', ...o })] })!.cells[0];
    const twin = cell({ clash: ['portable'] });
    expect(twin).toMatchObject({ big: 'apparié en double', level: 'ask' });
    expect(twin.tip).toContain('Apparié au même navigateur que portable');
    expect(cell({ clash: ['portable'], state: 'off' })).toMatchObject({ big: 'fermé', level: 'ask' });
    expect(cell({ clash: [] })).toMatchObject({ big: '✓', level: 'busy' });
  });

  test('sessions à voir côté navigateur : dites par la case « Chrome » du poste, sinon par une case à elles', () => {
    const nav = (key: string, label: string, text: string, level = 'ask') => ({ key, label, down: [], browser: { level, text, tip: '' } });
    const chrome = conn({ id: 'chrome', label: 'Chrome', icon: '', login: '', kind: 'chrome', detail: '' });
    const one = signalsView(null, null, null, NOW, { list: [chrome] }, [nav('a', 'Recette du panier', 'navigateur à choisir')])!.cells;
    expect(one.map((c) => c.key)).toEqual(['conn:chrome']);                      // pas de case 🔌 : aucun serveur tombé
    expect(one[0]).toMatchObject({ big: 'navigateur à choisir', level: 'ask', go: { session: 'a' } });
    expect(one[0].tip.split('\n').slice(-4)).toEqual(['Sessions à voir côté navigateur :', 'Recette du panier — navigateur à choisir', '', 'État du dernier appel au navigateur de chaque session. Clic : ouvrir « Recette du panier ».']);
    expect(one[0].tip).toContain('l’extension tourne dans un Chrome de ce poste');
    // sans la sonde du poste : une case à elles ; une session qui pilote un autre poste la passe au rouge
    const alone = signalsView(null, null, null, NOW, { list: [conn()] }, [nav('a', 'Panier', 'extension non connectée'), nav('b', 'Facture', 'pilote un autre poste', 'waiting'), { key: 'c', label: 'Agenda', down: ['crm-demo'] }])!.cells;
    expect(alone.map((c) => c.key)).toEqual(['conn:nuage', 'browser', 'mcp']);
    expect(alone[1]).toMatchObject({ icon: '🌐', label: 'Chrome', big: '2 sessions à voir', level: 'waiting', go: { session: 'a' } });
    expect(alone[2]).toMatchObject({ big: 'crm-demo', go: { session: 'c' } });
    expect(signalsView(null, null, null, NOW, null, [nav('a', 'Panier', 'Chrome ne répond pas')])!.cells.map((c) => c.key)).toEqual(['browser']);
  });

  test('outil jamais vérifié, commande introuvable, vérification sans réponse', () => {
    const cell = (o: Record<string, unknown>) => signalsView(null, null, null, NOW, { list: [conn(o)] })!.cells[0];
    expect(cell({ state: null, detail: '', at: null, since: null })).toMatchObject({ big: '…', level: 'idle', stale: false });
    const gone = cell({ state: 'missing', detail: 'ENOENT' });
    expect(gone).toMatchObject({ big: 'introuvable', level: 'ask' });
    expect(gone.tip).toContain('"cmd", "/c"');
    const late = cell({ error: true });
    expect(late).toMatchObject({ big: '✓', stale: true });
    expect(late.tip).toContain('sans réponse');
  });
});

describe('Claude Code du poste', () => {
  const cc = (o: Record<string, unknown> = {}) => ({ version: '2.1.332', at: NOW - 3 * MIN, update: { at: NOW - 26 * 60 * MIN, failed: false, outcome: 'success', from: '2.1.331', to: '2.1.332', error: null }, late: [], ...o });
  const cell = (o: Record<string, unknown> = {}) => signalsView(null, null, null, NOW, null, null, null, cc(o))!.cells[0];
  test('à jour partout : la version, en vert, sans clic', () => {
    const c = cell();
    expect(c).toMatchObject({ key: 'claude', label: 'Claude Code', big: 'v2.1.332', level: 'busy', go: {} });
    expect(c.tip.split('\n')).toEqual(['Claude Code installé sur ce poste : v2.1.332 — vérifié il y a 3 min', 'Dernière mise à jour automatique : v2.1.331 → v2.1.332, il y a 26 h']);
  });
  test('sessions sur une version plus ancienne : comptées, pas une alerte ; un clic ouvre la première', () => {
    const c = cell({ late: [{ key: 'a', label: 'Refonte du panier', version: '2.1.329' }, { key: 'b', label: 'Factures', version: '2.1.331' }] });
    expect(c).toMatchObject({ big: 'v2.1.332 · 2 en retard', level: 'idle', go: { session: 'a' } });
    expect(c.tip).toContain('Refonte du panier — v2.1.329');
    expect(c.tip).toContain('Factures — v2.1.331');
    expect(c.tip).toContain('Clic : ouvrir « Refonte du panier »');
  });
  test('dernière mise à jour en échec : orange, avec son code', () => {
    const c = cell({ update: { at: NOW - 40 * MIN, failed: true, outcome: 'install_failed', from: '2.1.332', to: null, error: 'EPERM' }, late: [{ key: 'a', label: 'S', version: '2.1.329' }] });
    expect(c.level).toBe('ask');
    expect(c.tip).toContain('Dernière mise à jour automatique en échec (EPERM), il y a 40 min');
    expect(cell({ update: { at: NOW - MIN, failed: true, outcome: 'install_failed', from: null, to: null, error: null } }).tip).toContain('en échec (install_failed)');
  });
  test('connexion du compte : sa date dans l’infobulle ; sous 7 jours, orange ; expirée ou absente, alerte', () => {
    const at = (days: number) => ({ loggedIn: true, method: 'claude.ai', expiresAt: NOW + days * 86400000 });
    const ok = cell({ login: at(28) });
    expect(ok).toMatchObject({ big: 'v2.1.332', level: 'busy' });
    expect(ok.tip).toContain('Connexion du compte Claude valable jusqu’au '); expect(ok.tip).toContain('(dans 28 j).');
    expect(cell({ login: at(3) })).toMatchObject({ big: 'v2.1.332 · connexion : 3 j', level: 'idle' });
    expect(cell({ login: at(-1) })).toMatchObject({ big: 'v2.1.332 · connexion expirée', level: 'ask' });
    expect(cell({ login: { loggedIn: false, method: null, expiresAt: null } })).toMatchObject({ big: 'v2.1.332 · déconnecté', level: 'ask' });
    expect(cell({ login: { loggedIn: true, method: 'claude.ai', expiresAt: null } })).toMatchObject({ big: 'v2.1.332', level: 'busy' });
  });
  test('loginState : niveau, temps restant, date au format jj/mm/aaaa', () => {
    const d = new Date(2026, 11, 31, 12).getTime();
    expect(loginState({ loggedIn: true, expiresAt: d }, d - 10 * 86400000)).toEqual({ level: 'ok', left: 10 * 86400000, date: '31/12/2026' });
    expect(loginState({ loggedIn: true, expiresAt: d }, d - 86400000)!.level).toBe('soon');
    expect(loginState({ loggedIn: true, expiresAt: d }, d)!.level).toBe('gone');
    expect(loginState(null, d)).toBeNull(); expect(loginState({ loggedIn: true, expiresAt: null }, d)).toBeNull();
  });
  test('version pas encore lue, ou relevé absent : pas de case', () => {
    expect(signalsView(null, null, null, NOW, null, null, null, cc({ version: null }))).toBeNull();
    expect(signalsView(null, null, null, NOW, null, null, null, null)).toBeNull();
  });
  test('entre les outils et les autres postes', () => {
    expect(signalsView(null, null, null, NOW, { list: [conn()] }, null, [{ name: 'portable', ok: true, at: NOW, error: null, since: 0, n: 1 }], cc())!.cells.map((c) => c.key)).toEqual(['conn:nuage', 'claude', 'peer:portable']);
  });
});

describe('case des environnements de test (module « environments »)', () => {
  test('préparée par le module : la dernière case, un clic ouvre l’écran ; module éteint : pas de case', () => {
    const cell = { big: '3/3', level: 'waiting', stale: false, tip: 'plein' };
    const v = signalsView(null, null, null, NOW, { list: [conn()] }, null, null, null, cell)!;
    expect(v.cells.map((c) => c.key)).toEqual(['conn:nuage', 'envs']);
    expect(v.cells[1]).toMatchObject({ icon: '🧪', big: '3/3', level: 'waiting', tip: 'plein', go: { view: 'envs' } });
    expect(signalsView(null, null, null, NOW, null, null, null, null, null)).toBeNull();
  });
});
