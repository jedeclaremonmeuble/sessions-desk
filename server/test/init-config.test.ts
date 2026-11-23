// Pose du fichier de configuration (scripts/init-config.ts) : ce qui est écrit, refusé ou signalé.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, test } from 'vitest';
import { planInit, STARTER } from '../scripts/init-config.ts';

const SCRIPT = fileURLToPath(new URL('../scripts/init-config.ts', import.meta.url));
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const tmp = (): string => { const d = mkdtempSync(join(tmpdir(), 'sd-init-config-')); dirs.push(d); return d; };
// Toujours --config vers un dossier jetable : le vrai ~/.claude n'est jamais touché.
const ENV = { ...process.env }; delete ENV.SD_CONFIG;
const run = (...args: string[]) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', env: ENV });

describe('init-config : décision', () => {
  test('le fichier de départ est conforme et sans clé sensible', () => {
    expect(planInit(null, STARTER, false)).toEqual({ ok: true, error: null, problems: [], sensitive: [] });
  });

  test('une destination présente n\'est remplacée qu\'avec --force', () => {
    expect(planInit('{}', STARTER, false).ok).toBe(false);
    expect(planInit('{}', STARTER, true).ok).toBe(true);
  });

  test('JSON illisible ou pas un objet : refusé', () => {
    expect(planInit(null, '{ "a": ', false).error).toMatch(/JSON illisible/);
    expect(planInit(null, '[]', false).error).toMatch(/objet/);
  });

  test('écarts au schéma et clés sensibles : signalés, pas bloquants', () => {
    const p = planInit(null, JSON.stringify({ ui: { language: 'klingon' }, peers: ['autre-poste'] }), false);
    expect(p.ok).toBe(true);
    expect(p.problems.length).toBeGreaterThan(0);
    expect(p.sensitive).toEqual(['peers']);
  });
});

describe('init-config : programme', () => {
  test('pose le fichier de départ, refuse de l\'écraser, garde l\'ancien avec --force', () => {
    const d = tmp(), dest = join(d, 'sous-dossier', 'config.json');
    expect(run('--config', dest).status).toBe(0);
    expect(readFileSync(dest, 'utf8')).toBe(STARTER);
    const src = join(d, 'equipe.json');
    writeFileSync(src, '{ "ui": { "language": "fr" } }');
    expect(run('--config', dest, '--from', src).status).toBe(1);
    expect(readFileSync(dest, 'utf8')).toBe(STARTER);
    expect(run('--config', dest, '--from', src, '--force').status).toBe(0);
    expect(JSON.parse(readFileSync(dest, 'utf8'))).toEqual({ ui: { language: 'fr' } });
    const backups = readdirSync(join(d, 'sous-dossier')).filter((n) => n.startsWith('config.json.bak-init-'));
    expect(backups).toHaveLength(1);
    expect(readFileSync(join(d, 'sous-dossier', backups[0]!), 'utf8')).toBe(STARTER);
  });

  test('source absente ou illisible : code 2, rien d\'écrit', () => {
    const d = tmp(), dest = join(d, 'config.json'), bad = join(d, 'casse.json');
    expect(run('--config', dest, '--from', join(d, 'absent.json')).status).toBe(2);
    writeFileSync(bad, '{ pas du json');
    expect(run('--config', dest, '--from', bad).status).toBe(2);
    expect(readdirSync(d)).toEqual(['casse.json']);
  });
});
