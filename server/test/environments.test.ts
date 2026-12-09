// Module « environments » : lecture de la sortie de la commande du poste (injectée, rien n'est lancé), réglage, et
// cadence de la sonde.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { addSample, EnvironmentsProbe, HISTORY_MS, justFull, lastLine, occupancy, parseEnvironments, readEnvironments, readHistory, readPr, readSlots, readUse, readUses, usedSlots, type EnvRunner, type EnvSample } from '../src/environments.ts';
import { useEnvironment } from '../scripts/use-environment.ts';

const NOW = Date.UTC(2026, 10, 20, 14, 0); const MIN = 60_000;
const env = (o: Record<string, unknown> = {}) => ({ name: 'br-ma-branche', branch: 'feat/ma-branche', slot: 3, owner: 'alex',
  createdAt: '2026-11-20T13:27:41Z', updatedAt: 1795453394, expiresAt: '2026-11-25T13:52:12Z',
  links: [{ label: 'appli', url: 'https://appli-3.example.com' }], info: [{ label: 'Base', value: 'clone du 20/11' }], ...o });

describe('réglage', () => {
  test('une commande, et sa période (5 minutes par défaut)', () => {
    expect(parseEnvironments({ command: ['node', 'C:\\outils\\env.mjs'] })).toEqual({ command: ['node', 'C:\\outils\\env.mjs'], everyMinutes: 5, release: null });
    expect(parseEnvironments({ command: ['outil'], everyMinutes: 30 })!.everyMinutes).toBe(30);
    expect(parseEnvironments({ command: ['outil'], everyMinutes: 0 })!.everyMinutes).toBe(5);
  });
  test('la commande de libération : facultative ; mal décrite, elle manque sans éteindre la lecture', () => {
    expect(parseEnvironments({ command: ['outil'], release: ['node', 'C:\\outils\\liberer.mjs'] })!.release).toEqual(['node', 'C:\\outils\\liberer.mjs']);
    for (const r of [undefined, [], 'node liberer.mjs', ['node', 3], ['a\nb'], [' ']]) expect(parseEnvironments({ command: ['outil'], release: r }), JSON.stringify(r)).toEqual({ command: ['outil'], everyMinutes: 5, release: null });
  });
  test('commande absente ou mal décrite : module éteint', () => {
    for (const v of [null, {}, { command: [] }, { command: 'node env.mjs' }, { command: ['node', 3] }, { command: ['node', 'a\nb'] }, { command: [' '] }, { command: Array(21).fill('a') }])
      expect(parseEnvironments(v)).toBeNull();
  });
});

describe('sortie de la commande', () => {
  test('un objet ou la liste seule ; dates en ms, emplacement en texte', () => {
    const want = { name: 'br-ma-branche', branch: 'feat/ma-branche', slot: '3', owner: 'alex', createdAt: Date.parse('2026-11-20T13:27:41Z'), updatedAt: 1795453394000,
      expiresAt: Date.parse('2026-11-25T13:52:12Z'), links: [{ label: 'appli', url: 'https://appli-3.example.com' }], info: [{ label: 'Base', value: 'clone du 20/11' }], pr: null };
    expect(readEnvironments(JSON.stringify({ environments: [env()] }))).toEqual([want]);
    expect(readEnvironments(JSON.stringify([env()]))).toEqual([want]);
    expect(readEnvironments('{"environments":[]}')).toEqual([]);
  });
  test('entrée sans nom ou en double ignorée ; lien qui n\'est pas une adresse http(s) et paire incomplète retirés', () => {
    const out = readEnvironments(JSON.stringify([env({ name: '' }), 'texte', env({ links: [{ label: 'x', url: 'javascript:alert(1)' }, { url: 'http://a.example.com' }], info: [{ label: 'seul' }, { value: 'seule' }] }), env()]))!;
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ links: [{ label: '', url: 'http://a.example.com' }], info: [] });
  });
  test('champs facultatifs absents : vides, jamais une erreur', () => {
    expect(readEnvironments('[{"name":"seul"}]')).toEqual([{ name: 'seul', branch: '', slot: '', owner: '', createdAt: null, updatedAt: null, expiresAt: null, links: [], info: [], pr: null }]);
  });
  test('pull request de la branche : état reconnu (casse libre), numéro, adresse http(s) et heure ; sinon rien', () => {
    expect(readPr({ state: 'merged', number: 12, url: 'https://example.com/pull/12', at: '2026-11-19T10:00:00Z' })).toEqual({ state: 'MERGED', number: 12, url: 'https://example.com/pull/12', at: Date.UTC(2026, 10, 19, 10) });
    expect(readPr({ state: 'OPEN', number: '12', url: 'javascript:alert(1)' })).toEqual({ state: 'OPEN', number: null, url: '', at: null });
    for (const v of [null, 'MERGED', {}, { state: 'DRAFT' }]) expect(readPr(v)).toBeNull();
    expect(readEnvironments(JSON.stringify([env({ pr: { state: 'CLOSED' } })]))![0]!.pr).toEqual({ state: 'CLOSED', number: null, url: '', at: null });
  });
  test('emplacements pris : les emplacements distincts de la plage, jamais plus que leur nombre', () => {
    const l = readEnvironments(JSON.stringify([env({ name: 'a', slot: 1 }), env({ name: 'b', slot: 2 }), env({ name: 'c', slot: 2 }), env({ name: 'd', slot: 9 }), env({ name: 'e', slot: '' })]))!;
    expect(usedSlots(l, 3)).toBe(2);
    expect(usedSlots(l, null)).toBe(5);
  });
  test('autre chose que le contrat : null', () => {
    for (const s of ['', 'pas du json', '{"autre":1}', '3']) expect(readEnvironments(s)).toBeNull();
  });
  test('50 environnements au plus', () => {
    expect(readEnvironments(JSON.stringify(Array.from({ length: 60 }, (_, i) => env({ name: `e${i}` }))))).toHaveLength(50);
  });
});

describe('sonde', () => {
  const mod = { command: ['outil', 'liste'], everyMinutes: 5, release: null };
  test('la commande déclarée est lancée telle quelle ; son relevé est daté', async () => {
    const calls: string[][] = []; const p = new EnvironmentsProbe(mod, async (c) => { calls.push(c); return JSON.stringify([env()]); });
    expect(p.view()).toEqual({ at: null, error: false, list: [], uses: [], slots: null, canRelease: false, releases: {}, week: null });
    await p.pass(NOW);
    expect(calls).toEqual([['outil', 'liste']]);
    expect(p.view()).toMatchObject({ at: NOW, error: false, list: [{ name: 'br-ma-branche', slot: '3' }] });
  });
  test('commande en échec ou sortie illisible : le dernier relevé reste, marqué en erreur', async () => {
    let out: string | null = JSON.stringify([env()]); const p = new EnvironmentsProbe(mod, async () => out);
    await p.pass(NOW); out = null; await p.pass(NOW + 5 * MIN);
    expect(p.view()).toMatchObject({ at: NOW, error: true, list: [{ name: 'br-ma-branche' }] });
    out = 'pas du json'; await p.pass(NOW + 10 * MIN);
    expect(p.view()).toMatchObject({ at: NOW, error: true });
    out = '[]'; await p.pass(NOW + 15 * MIN);
    expect(p.view()).toMatchObject({ at: NOW + 15 * MIN, error: false, list: [], uses: [] });
  });
  test('une passe par période, jamais deux à la fois', async () => {
    let n = 0; let release = (): void => {};
    const slow: EnvRunner = () => new Promise((ok) => { n++; release = () => ok('[]'); });
    const p = new EnvironmentsProbe(mod, slow);
    p.maybeRun(NOW); p.maybeRun(NOW + 6 * MIN);                       // la première n'a pas fini
    expect(n).toBe(1);
    release(); await new Promise((r) => setTimeout(r, 5));
    p.maybeRun(NOW + 4 * MIN); expect(n).toBe(1);                     // moins d'une période après le début de la passe
    p.maybeRun(NOW + 5 * MIN); expect(n).toBe(2);
  });
});

describe('emplacements et occupation', () => {
  const H = 60 * MIN, D = 24 * H;
  const s = (at: number, used: number, slots: number | null = 3): EnvSample => ({ at, used, slots });
  test('le nombre d\'emplacements : un entier de 1 à 200 à côté de la liste, sinon inconnu', () => {
    expect(readSlots('{"slots":10,"environments":[]}')).toBe(10);
    for (const out of ['[]', '{"environments":[]}', '{"slots":0}', '{"slots":201}', '{"slots":2.5}', '{"slots":"10"}', 'pas du json']) expect(readSlots(out), out).toBeNull();
  });
  test('un point par changement, jamais deux fois le même', () => {
    let h = addSample([], NOW, 2, 3); h = addSample(h, NOW + 5 * MIN, 2, 3);
    expect(h).toEqual([s(NOW, 2)]);
    h = addSample(h, NOW + 10 * MIN, 3, 3); h = addSample(h, NOW + 15 * MIN, 3, 4);
    expect(h).toEqual([s(NOW, 2), s(NOW + 10 * MIN, 3), s(NOW + 15 * MIN, 3, 4)]);
    expect(addSample(h, NOW + 20 * MIN, 3, 4)).toBe(h);
  });
  test('au-delà de 14 jours, seul le dernier point ancien reste : il dit l\'occupation au début de la fenêtre', () => {
    const h = [s(NOW - 20 * D, 1), s(NOW - 16 * D, 2), s(NOW - D, 3)];
    expect(addSample(h, NOW, 2, 3)).toEqual([s(NOW - 16 * D, 2), s(NOW - D, 3), s(NOW, 2)]);
    expect(HISTORY_MS).toBe(14 * D);
  });
  test('plein à l\'instant : seulement quand le point d\'avant ne l\'était pas', () => {
    expect(justFull([s(NOW, 2)], 3, 3)).toBe(true);
    expect(justFull([s(NOW, 3)], 3, 3)).toBe(false);          // déjà plein : pas de rappel à chaque relevé
    expect(justFull([s(NOW, 3, null)], 3, 3)).toBe(true);     // le relevé d'avant ne disait pas le nombre d'emplacements
    expect(justFull([s(NOW, 2)], 2, 3)).toBe(false);
    expect(justFull([s(NOW, 2)], 9, null)).toBe(false);       // nombre d'emplacements inconnu : jamais « plein »
    expect(justFull([], 3, 3)).toBe(false);                   // premier relevé gardé : on ne sait pas depuis quand
  });
  test('occupation sur 7 jours : temps passé plein, pic, début de ce qu\'on sait', () => {
    expect(occupancy([], NOW)).toBeNull();
    const h = [s(NOW - 10 * D, 3), s(NOW - 6 * D, 1), s(NOW - 2 * D, 3), s(NOW - 2 * D + 6 * H, 2)];
    // plein du début de la fenêtre (J-7) à J-6, puis 6 h à J-2
    expect(occupancy(h, NOW)).toEqual({ fullMs: D + 6 * H, peak: 3, since: NOW - 7 * D });
    expect(occupancy([s(NOW - H, 3)], NOW)).toEqual({ fullMs: H, peak: 3, since: NOW - H });
    expect(occupancy([s(NOW - H, 9, null)], NOW)).toEqual({ fullMs: 0, peak: 9, since: NOW - H });
    expect(occupancy([s(NOW - H, 4)], NOW)).toEqual({ fullMs: H, peak: 3, since: NOW - H });
  });
  test('la trace relue : ce qui ne se lit pas est ignoré', () => {
    expect(readHistory(JSON.stringify({ history: [s(NOW, 2), { at: 'hier', used: 1 }, s(NOW - 5, 1), { at: NOW + 1, used: 3, slots: 0 }] }))).toEqual([s(NOW, 2), s(NOW + 1, 3, null)]);
    for (const raw of ['', '[]', '{"history":3}']) expect(readHistory(raw)).toEqual([]);
  });
  test('la sonde garde la trace dans son fichier, la relit au démarrage, et notifie quand le dernier emplacement est pris', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sd-envh-')); const file = join(dir, 'trace.json'); const said: string[] = [];
    const mod = { command: ['outil'], everyMinutes: 5, release: null };
    let n = 2; const run: EnvRunner = async () => JSON.stringify({ slots: 3, environments: Array.from({ length: n }, (_, i) => env({ name: 'br-' + i, slot: i + 1 })) });
    try {
      const p = new EnvironmentsProbe(mod, run, { historyFile: file, notify: (t) => said.push(t) });
      await p.pass(NOW); expect(p.view()).toMatchObject({ slots: 3, week: { fullMs: 0, peak: 2 } }); expect(said).toEqual([]);
      n = 3; await p.pass(NOW + 5 * MIN); await p.pass(NOW + 10 * MIN);
      expect(said).toEqual(['Environnements de test : les 3 emplacements sont pris']);
      expect(p.view().week).toEqual({ fullMs: 5 * MIN, peak: 3, since: NOW });
      await new Promise((r) => setTimeout(r, 50));
      const again = new EnvironmentsProbe(mod, run, { historyFile: file, notify: (t) => said.push(t) });
      expect(again.history()).toEqual([s(NOW, 2), s(NOW + 5 * MIN, 3)]);
      await again.pass(NOW + 15 * MIN); expect(said).toHaveLength(1);   // un redémarrage ne le redit pas
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('libérer un environnement', () => {
  const list = JSON.stringify({ slots: 3, environments: [env()] });
  const wait = () => new Promise((r) => setTimeout(r, 10));
  test('sans commande déclarée, pour un environnement absent du relevé : refusé, rien n\'est lancé', async () => {
    let ran = 0; const rel = async () => { ran++; return { code: 0, out: '' }; };
    const off = new EnvironmentsProbe({ command: ['outil'], everyMinutes: 5, release: null }, async () => list, { release: rel });
    await off.pass(NOW); expect(off.view().canRelease).toBe(false); expect(off.release('br-ma-branche', NOW)).toMatch(/aucune commande/);
    const p = new EnvironmentsProbe({ command: ['outil'], everyMinutes: 5, release: ['liberer'] }, async () => list, { release: rel });
    expect(p.view().canRelease).toBe(true); expect(p.release('br-ma-branche', NOW)).toMatch(/absent du dernier relevé/);   // aucun relevé encore
    await p.pass(NOW); expect(p.release('br-autre', NOW)).toMatch(/absent du dernier relevé/);
    expect(ran).toBe(0);
  });
  test('la commande reçoit l\'environnement ; une seule à la fois ; à la fin, « demandé » et le relevé est refait', async () => {
    const calls: unknown[] = []; let done = (_: { code: number | null; out: string }): void => {}; let reads = 0;
    const p = new EnvironmentsProbe({ command: ['outil'], everyMinutes: 5, release: ['liberer', '--vrai'] }, async () => { reads++; return list; },
      { release: (c, e) => new Promise((ok) => { calls.push([c, e.name, e.branch, e.slot]); done = ok; }) });
    p.maybeRun(NOW); await wait(); expect(reads).toBe(1);
    expect(p.release('br-ma-branche', NOW)).toBeNull();
    expect(calls).toEqual([[['liberer', '--vrai'], 'br-ma-branche', 'feat/ma-branche', '3']]);
    expect(p.view().releases).toEqual({ 'br-ma-branche': { at: NOW, state: 'running', error: '' } });
    expect(p.release('br-ma-branche', NOW)).toMatch(/déjà en cours/);
    p.maybeRun(NOW + MIN); await wait(); expect(reads).toBe(1);        // pas encore la période
    done({ code: 0, out: 'ok' }); await wait();
    expect(p.view().releases['br-ma-branche']).toMatchObject({ state: 'done', error: '' });
    p.maybeRun(NOW + MIN); await wait(); expect(reads).toBe(2);        // relu aussitôt la commande finie
  });
  test('en échec : sa dernière ligne de sortie est montrée et notifiée', async () => {
    const said: string[][] = [];
    const p = new EnvironmentsProbe({ command: ['outil'], everyMinutes: 5, release: ['liberer'] }, async () => list,
      { notify: (t, x) => said.push([t, x]), release: async () => ({ code: 3, out: 'début\n\nbranche introuvable \n\n' }) });
    await p.pass(NOW); expect(p.release('br-ma-branche', NOW)).toBeNull(); await wait();
    expect(p.view().releases['br-ma-branche']).toMatchObject({ state: 'failed', error: 'branche introuvable' });
    expect(said).toEqual([['Environnement br-ma-branche : libération en échec', 'branche introuvable']]);
    expect(p.release('br-ma-branche', NOW)).toBeNull();                 // un échec se retente
    expect(lastLine('')).toBe(''); expect(lastLine('a\r\nb\u0007c\r\n')).toBe('b c');
  });
});

describe('déclaration d\'une session', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sd-env-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const SID = '11111111-2222-3333-4444-555555555555';

  test('un emplacement ou un nom, et une note ; rien sans l\'un des deux', () => {
    expect(readUse('{"slot":5,"note":"rappel par la touche 1,\\nsur le portail"}', SID, NOW)).toEqual({ session: SID, slot: '5', environment: '', note: 'rappel par la touche 1, sur le portail', at: NOW });
    expect(readUse('{"environment":"br-ma-branche"}', SID, NOW)).toMatchObject({ slot: '', environment: 'br-ma-branche', note: '' });
    for (const raw of ['{"note":"sans environnement"}', '[]', 'pas du json', '']) expect(readUse(raw, SID, NOW)).toBeNull();
  });
  test('le script écrit le fichier de la session, le dossier le rend, --clear le retire', async () => {
    expect(await readUses(join(dir, 'absent'))).toEqual([]);
    expect(useEnvironment(['--slot', '5', '--note', 'rappel par la touche 1', '--dir', dir], { CLAUDE_CODE_SESSION_ID: SID }).code).toBe(0);
    expect(JSON.parse(readFileSync(join(dir, SID + '.json'), 'utf8'))).toEqual({ slot: '5', note: 'rappel par la touche 1' });
    writeFileSync(join(dir, 'notes.txt'), 'autre chose'); writeFileSync(join(dir, 'court.json'), '{"slot":"1"}');
    expect(await readUses(dir)).toMatchObject([{ session: SID, slot: '5', note: 'rappel par la touche 1' }]);
    expect(useEnvironment(['--clear', '--dir', dir], { CLAUDE_CODE_SESSION_ID: SID }).code).toBe(0);
    expect(await readUses(dir)).toEqual([]);
  });
  test('sans session ou sans environnement : refusé, rien n\'est écrit', async () => {
    expect(useEnvironment(['--slot', '5', '--dir', dir], {}).code).toBe(2);
    expect(useEnvironment(['--slot', '5', '--dir', dir], { CLAUDE_CODE_SESSION_ID: '..\\ailleurs' }).code).toBe(2);
    expect(useEnvironment(['--note', 'seule', '--dir', dir], { CLAUDE_CODE_SESSION_ID: SID }).code).toBe(2);
    expect(await readUses(dir)).toEqual([]);
  });
  test('la sonde relit le dossier toutes les dix secondes, et un relevé ne les efface pas', async () => {
    const p = new EnvironmentsProbe({ command: ['outil'], everyMinutes: 5, release: null }, async () => '[]', dir);
    useEnvironment(['--environment', 'br-ma-branche', '--dir', dir], { CLAUDE_CODE_SESSION_ID: SID });
    await p.readUses(); await p.pass(NOW);
    expect(p.view()).toMatchObject({ at: NOW, list: [], uses: [{ session: SID, environment: 'br-ma-branche' }] });
    useEnvironment(['--clear', '--dir', dir], { CLAUDE_CODE_SESSION_ID: SID });
    p.maybeRun(NOW); p.maybeRun(NOW + 5_000); await new Promise((r) => setTimeout(r, 50));
    expect(p.view().uses).toEqual([]);
  });
});
