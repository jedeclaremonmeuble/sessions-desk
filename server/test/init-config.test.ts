// Pose du fichier de configuration (scripts/init-config.ts) : ce qui est écrit, fusionné, refusé ou signalé.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, test } from 'vitest';
import { mergeConfig, planInit, STARTER } from '../scripts/init-config.ts';

const SCRIPT = fileURLToPath(new URL('../scripts/init-config.ts', import.meta.url));
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const tmp = (): string => { const d = mkdtempSync(join(tmpdir(), 'sd-init-config-')); dirs.push(d); return d; };
// Toujours --config vers un dossier jetable : le vrai ~/.claude n'est jamais touché.
const ENV = { ...process.env }; delete ENV.SD_CONFIG;
const run = (...args: string[]) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', env: ENV });
const backupsIn = (d: string): string[] => readdirSync(d).filter((n) => n.startsWith('config.json.bak-init-'));

describe('init-config : décision', () => {
  test('le fichier de départ est conforme et sans clé sensible', () => {
    expect(planInit(null, STARTER, 'new')).toEqual({ ok: true, error: null, problems: [], sensitive: [], text: STARTER });
  });

  test('une destination présente n\'est touchée qu\'avec --merge ou --force', () => {
    expect(planInit('{}', STARTER, 'new').ok).toBe(false);
    expect(planInit('{}', STARTER, 'force').ok).toBe(true);
    expect(planInit('{}', STARTER, 'merge').ok).toBe(true);
  });

  test('JSON illisible ou pas un objet : refusé', () => {
    expect(planInit(null, '{ "a": ', 'new').error).toMatch(/JSON illisible/);
    expect(planInit(null, '[]', 'new').error).toMatch(/objet/);
    expect(planInit('{ casse', STARTER, 'merge').error).toMatch(/fichier du poste illisible/);
  });

  test('écarts au schéma et clés sensibles : signalés, pas bloquants', () => {
    const p = planInit(null, JSON.stringify({ ui: { language: 'klingon' }, peers: ['autre-poste'] }), 'new');
    expect(p.ok).toBe(true);
    expect(p.problems.length).toBeGreaterThan(0);
    expect(p.sensitive).toEqual(['peers']);
  });

  test('fusion : la source l\'emporte, les clés du poste restent, une liste se remplace', () => {
    const poste = { peers: ['autre-poste'], ui: { language: 'en', pathPrefix: 'C:\\code' }, newSession: { folders: ['a', 'b'] } };
    const equipe = { ui: { language: 'fr', prUrl: 'https://example.com/pr/' }, newSession: { folders: ['c'] } };
    expect(mergeConfig(poste, equipe)).toEqual({
      peers: ['autre-poste'],
      ui: { language: 'fr', pathPrefix: 'C:\\code', prUrl: 'https://example.com/pr/' },
      newSession: { folders: ['c'] },
    });
    const p = planInit(JSON.stringify(poste), JSON.stringify(equipe), 'merge');
    expect(JSON.parse(p.text)).toEqual(mergeConfig(poste, equipe));
  });
});

describe('init-config : programme', () => {
  test('pose le fichier de départ, refuse de l\'écraser, garde l\'ancien avec --force', () => {
    const d = tmp(), sub = join(d, 'sous-dossier'), dest = join(sub, 'config.json');
    expect(run('--config', dest).status).toBe(0);
    expect(readFileSync(dest, 'utf8')).toBe(STARTER);
    const src = join(d, 'equipe.json');
    writeFileSync(src, '{ "ui": { "language": "fr" } }');
    expect(run('--config', dest, '--from', src).status).toBe(1);
    expect(readFileSync(dest, 'utf8')).toBe(STARTER);
    expect(run('--config', dest, '--from', src, '--force').status).toBe(0);
    expect(JSON.parse(readFileSync(dest, 'utf8'))).toEqual({ ui: { language: 'fr' } });
    expect(backupsIn(sub)).toHaveLength(1);
    expect(readFileSync(join(sub, backupsIn(sub)[0]!), 'utf8')).toBe(STARTER);
  });

  test('--merge garde les réglages du poste et l\'ancienne version', () => {
    const d = tmp(), dest = join(d, 'config.json'), src = join(d, 'equipe.json');
    const poste = '{ "peers": ["autre-poste"], "ui": { "language": "en" } }';
    writeFileSync(dest, poste);
    writeFileSync(src, '{ "ui": { "language": "fr" } }');
    expect(run('--config', dest, '--from', src, '--merge').status).toBe(0);
    expect(JSON.parse(readFileSync(dest, 'utf8'))).toEqual({ peers: ['autre-poste'], ui: { language: 'fr' } });
    expect(readFileSync(join(d, backupsIn(d)[0]!), 'utf8')).toBe(poste);
    expect(run('--config', dest, '--from', src, '--merge', '--force').status).toBe(2);
  });

  test('source absente ou illisible : code 2, rien d\'écrit', () => {
    const d = tmp(), dest = join(d, 'config.json'), bad = join(d, 'casse.json');
    expect(run('--config', dest, '--from', join(d, 'absent.json')).status).toBe(2);
    writeFileSync(bad, '{ pas du json');
    expect(run('--config', dest, '--from', bad).status).toBe(2);
    expect(readdirSync(d)).toEqual(['casse.json']);
  });
});
