// own (util.ts) : ce qu'un cache garde d'un texte lu ne retient pas le texte entier.
import v8 from 'node:v8';
import vm from 'node:vm';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import type { Config } from '../src/config.ts';
import type { Driver } from '../src/driver.ts';
import { Dashboard } from '../src/state.ts';
import { own } from '../src/util.ts';

v8.setFlagsFromString('--expose-gc');
const gc = vm.runInNewContext('gc') as () => void;
const heapMb = (): number => { gc(); gc(); return process.memoryUsage().heapUsed / 1048576; };

const root = mkdtempSync(join(tmpdir(), 'sd-own-'));
afterAll(() => { rmSync(root, { recursive: true, force: true }); });

describe('chaînes gardées d\'un texte lu', () => {
  test('own rend la même chaîne', () => {
    expect(own('claude-test-9-9')).toBe('claude-test-9-9');
    expect(own('é… 🙂')).toBe('é… 🙂');
  });

  test('le cache des sessions ne retient pas la fin des transcripts qu\'il a lus', () => {
    // 40 transcripts de ~400 Ko : une ligne de l'assistant (le modèle, gardé par le cache) puis du remplissage.
    const dir = join(root, 'projects', 'C--x'); mkdirSync(dir, { recursive: true });
    const head = '{"parentUuid":null,' + JSON.stringify({ type: 'assistant', message: { model: 'claude-test-model-9-9', content: [{ type: 'text', text: 'fini' }], usage: { input_tokens: 10 } } }).slice(1);
    const fill = JSON.stringify({ type: 'user', message: { content: 'x'.repeat(4000) } });
    const body = head + '\n' + Array.from({ length: 100 }, () => fill).join('\n') + '\n';
    const ids = Array.from({ length: 40 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
    for (const id of ids) writeFileSync(join(dir, `${id}.jsonl`), body, 'utf8');
    const d = new Dashboard({ claude: root, allowWrite: false, noBackground: true, suffix: '' } as unknown as Config, {} as Driver);
    const before = heapMb();
    for (const id of ids) expect(d.meta(id, join(dir, `${id}.jsonl`)).model).toBe('claude-test-model-9-9');
    const kept = heapMb() - before;
    // 40 × 400 Ko = 16 Mo si chaque lecture restait retenue par le nom du modèle.
    expect(kept).toBeLessThan(4);
  });
});
