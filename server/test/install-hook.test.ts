// Pose des hooks « tour terminé » et « interruption » (scripts/install-hook.ts) : ajoutés une fois, le reste de
// settings.json intact.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, test } from 'vitest';
import { addHooks, hookUrl } from '../scripts/install-hook.ts';

const SCRIPT = fileURLToPath(new URL('../scripts/install-hook.ts', import.meta.url));
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const tmp = (): string => { const d = mkdtempSync(join(tmpdir(), 'sd-install-hook-')); dirs.push(d); return d; };
// Toujours --settings vers un dossier jetable : le vrai ~/.claude n'est jamais touché.
const run = (...args: string[]) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
const URL8765 = hookUrl(8765);

describe('install-hook : décision', () => {
  test('fichier vide : les deux hooks sont ajoutés', () => {
    expect(addHooks({}, URL8765)).toEqual({ hooks: { Stop: [{ hooks: [{ type: 'http', url: URL8765, timeout: 2 }] }], Interrupt: [{ hooks: [{ type: 'http', url: URL8765, timeout: 2 }] }] } });
  });

  test('les autres réglages et les autres hooks restent, l\'entrée d\'origine n\'est pas modifiée', () => {
    const avant = {
      model: 'opus',
      hooks: {
        PostToolUse: [{ matcher: 'X', hooks: [{ type: 'command', command: 'node a.ts' }] }],
        Stop: [{ hooks: [{ type: 'command', command: 'node b.ts' }] }],
      },
    };
    const copie = structuredClone(avant);
    const apres = addHooks(avant, URL8765) as { model: string; hooks: { PostToolUse: unknown[]; Stop: unknown[]; Interrupt: unknown[] } };
    expect(avant).toEqual(copie);
    expect(apres.model).toBe('opus');
    expect(apres.hooks.PostToolUse).toEqual(avant.hooks.PostToolUse);
    expect(apres.hooks.Stop).toHaveLength(2); expect(apres.hooks.Interrupt).toHaveLength(1);
  });

  test('déjà là (même adresse) : rien à faire ; autre port : ajouté', () => {
    const avec = addHooks({}, URL8765);
    expect(addHooks(avec, URL8765)).toBeNull();
    expect(addHooks(avec, hookUrl(8775))).not.toBeNull();
  });

  test('poste qui n’avait que le hook « tour terminé » : seul « interruption » est ajouté', () => {
    const ancien = { hooks: { Stop: [{ hooks: [{ type: 'http', url: URL8765, timeout: 2 }] }] } };
    expect(addHooks(ancien, URL8765)).toEqual({ hooks: { Stop: [{ hooks: [{ type: 'http', url: URL8765, timeout: 2 }] }], Interrupt: [{ hooks: [{ type: 'http', url: URL8765, timeout: 2 }] }] } });
  });

  test('forme inattendue : refusée', () => {
    expect(() => addHooks([], URL8765)).toThrow(/objet/);
    expect(() => addHooks({ hooks: [] }, URL8765)).toThrow(/hooks/);
    expect(() => addHooks({ hooks: { Stop: {} } }, URL8765)).toThrow(/Stop/);
    expect(() => addHooks({ hooks: { Interrupt: 'x' } }, URL8765)).toThrow(/Interrupt/);
  });
});

describe('install-hook : programme', () => {
  test('crée le fichier, ne double pas le hook, garde l\'ancienne version', () => {
    const d = tmp(), file = join(d, 'sous-dossier', 'settings.json');
    expect(run('--settings', file).status).toBe(0);
    const premier = readFileSync(file, 'utf8');
    expect(JSON.parse(premier).hooks.Stop).toHaveLength(1); expect(JSON.parse(premier).hooks.Interrupt).toHaveLength(1);
    expect(run('--settings', file).status).toBe(0);
    expect(readFileSync(file, 'utf8')).toBe(premier);
    expect(readdirSync(join(d, 'sous-dossier'))).toEqual(['settings.json']);
  });

  test('fichier existant : réglages gardés, sauvegarde posée', () => {
    const d = tmp(), file = join(d, 'settings.json'), avant = '{ "model": "opus" }';
    writeFileSync(file, avant);
    expect(run('--settings', file, '--port', '8775').status).toBe(0);
    const h8775 = { hooks: [{ type: 'http', url: hookUrl(8775), timeout: 2 }] };
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ model: 'opus', hooks: { Stop: [h8775], Interrupt: [h8775] } });
    const backups = readdirSync(d).filter((n) => n.startsWith('settings.json.bak-install-hook-'));
    expect(backups).toHaveLength(1);
    expect(readFileSync(join(d, backups[0]!), 'utf8')).toBe(avant);
  });

  test('fichier illisible ou port invalide : code 2, rien de modifié', () => {
    const d = tmp(), file = join(d, 'settings.json');
    writeFileSync(file, '{ pas du json');
    expect(run('--settings', file).status).toBe(2);
    expect(readFileSync(file, 'utf8')).toBe('{ pas du json');
    expect(readdirSync(d)).toEqual(['settings.json']);
    expect(run('--settings', join(d, 'autre.json'), '--port', 'abc').status).toBe(2);
  });
});
