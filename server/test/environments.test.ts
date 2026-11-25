// Module « environments » : lecture de la sortie de la commande du poste (injectée, rien n'est lancé), réglage, et
// cadence de la sonde.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { EnvironmentsProbe, parseEnvironments, readEnvironments, readUse, readUses, type EnvRunner } from '../src/environments.ts';
import { useEnvironment } from '../scripts/use-environment.ts';

const NOW = Date.UTC(2026, 10, 20, 14, 0); const MIN = 60_000;
const env = (o: Record<string, unknown> = {}) => ({ name: 'br-ma-branche', branch: 'feat/ma-branche', slot: 3, owner: 'alex',
  createdAt: '2026-11-20T13:27:41Z', updatedAt: 1795453394, expiresAt: '2026-11-25T13:52:12Z',
  links: [{ label: 'appli', url: 'https://appli-3.example.com' }], info: [{ label: 'Base', value: 'clone du 20/11' }], ...o });

describe('réglage', () => {
  test('une commande, et sa période (5 minutes par défaut)', () => {
    expect(parseEnvironments({ command: ['node', 'C:\\outils\\env.mjs'] })).toEqual({ command: ['node', 'C:\\outils\\env.mjs'], everyMinutes: 5 });
    expect(parseEnvironments({ command: ['outil'], everyMinutes: 30 })!.everyMinutes).toBe(30);
    expect(parseEnvironments({ command: ['outil'], everyMinutes: 0 })!.everyMinutes).toBe(5);
  });
  test('commande absente ou mal décrite : module éteint', () => {
    for (const v of [null, {}, { command: [] }, { command: 'node env.mjs' }, { command: ['node', 3] }, { command: ['node', 'a\nb'] }, { command: [' '] }, { command: Array(21).fill('a') }])
      expect(parseEnvironments(v)).toBeNull();
  });
});

describe('sortie de la commande', () => {
  test('un objet ou la liste seule ; dates en ms, emplacement en texte', () => {
    const want = { name: 'br-ma-branche', branch: 'feat/ma-branche', slot: '3', owner: 'alex', createdAt: Date.parse('2026-11-20T13:27:41Z'), updatedAt: 1795453394000,
      expiresAt: Date.parse('2026-11-25T13:52:12Z'), links: [{ label: 'appli', url: 'https://appli-3.example.com' }], info: [{ label: 'Base', value: 'clone du 20/11' }] };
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
    expect(readEnvironments('[{"name":"seul"}]')).toEqual([{ name: 'seul', branch: '', slot: '', owner: '', createdAt: null, updatedAt: null, expiresAt: null, links: [], info: [] }]);
  });
  test('autre chose que le contrat : null', () => {
    for (const s of ['', 'pas du json', '{"autre":1}', '3']) expect(readEnvironments(s)).toBeNull();
  });
  test('50 environnements au plus', () => {
    expect(readEnvironments(JSON.stringify(Array.from({ length: 60 }, (_, i) => env({ name: `e${i}` }))))).toHaveLength(50);
  });
});

describe('sonde', () => {
  const mod = { command: ['outil', 'liste'], everyMinutes: 5 };
  test('la commande déclarée est lancée telle quelle ; son relevé est daté', async () => {
    const calls: string[][] = []; const p = new EnvironmentsProbe(mod, async (c) => { calls.push(c); return JSON.stringify([env()]); });
    expect(p.view()).toEqual({ at: null, error: false, list: [], uses: [] });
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
    expect(p.view()).toEqual({ at: NOW + 15 * MIN, error: false, list: [], uses: [] });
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
    const p = new EnvironmentsProbe({ command: ['outil'], everyMinutes: 5 }, async () => '[]', dir);
    useEnvironment(['--environment', 'br-ma-branche', '--dir', dir], { CLAUDE_CODE_SESSION_ID: SID });
    await p.readUses(); await p.pass(NOW);
    expect(p.view()).toMatchObject({ at: NOW, list: [], uses: [{ session: SID, environment: 'br-ma-branche' }] });
    useEnvironment(['--clear', '--dir', dir], { CLAUDE_CODE_SESSION_ID: SID });
    p.maybeRun(NOW); p.maybeRun(NOW + 5_000); await new Promise((r) => setTimeout(r, 50));
    expect(p.view().uses).toEqual([]);
  });
});
