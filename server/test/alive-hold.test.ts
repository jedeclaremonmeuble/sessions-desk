// Relevé des process en échec (state.ts, alivePids) : un appel au pilote qui échoue n'est pas « aucun process ». Le
// dernier relevé réussi vaut encore 30 s — sinon toutes les sessions sortaient de l'état d'un coup, et la page quittait
// le détail de celle qu'on lisait.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Config } from '../src/config.ts';
import type { Driver } from '../src/driver.ts';
import { Dashboard } from '../src/state.ts';

describe('process vivants quand le pilote échoue', () => {
  let root = '', fail = false;
  const ID = '00000000-0000-4000-8000-000000000001';
  const driver = { call: async (op: string) => { if (fail) throw new Error('driver timeout: procs'); return op === 'procs' ? [{ pid: 4242 }] : []; } } as unknown as Driver;
  const board = (): Dashboard => new Dashboard({ claude: root, allowWrite: false, noBackground: true, suffix: '', modules: {}, ui: {} } as unknown as Config, driver);
  beforeEach(() => {
    fail = false; root = mkdtempSync(join(tmpdir(), 'sd-alive-'));
    mkdirSync(join(root, 'sessions'), { recursive: true }); mkdirSync(join(root, 'projects'), { recursive: true });
    writeFileSync(join(root, 'sessions', '4242.json'), JSON.stringify({ pid: 4242, sessionId: ID, cwd: root, status: 'idle', statusUpdatedAt: Date.now() }), 'utf8');
  });
  afterEach(() => { vi.useRealTimers(); rmSync(root, { recursive: true, force: true }); });

  test('le pilote répond : la session est listée', async () => {
    const d = board();
    expect([...(await d.alivePids())]).toEqual([4242]);
    expect((await d.openSessions()).map((s) => s.sessionId)).toEqual([ID]);
  });
  test('le pilote échoue après un relevé réussi : le dernier relevé est repris, la session reste listée', async () => {
    const d = board();
    await d.openSessions();
    fail = true;
    expect([...(await d.alivePids())]).toEqual([4242]);
    expect((await d.openSessions()).map((s) => s.sessionId)).toEqual([ID]);
  });
  test('échec qui dure plus de 30 s : plus aucun process, comme avant ; un relevé réussi repart de zéro', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const d = board();
    await d.alivePids();
    fail = true;
    vi.advanceTimersByTime(29_000);
    expect((await d.alivePids()).size).toBe(1);
    vi.advanceTimersByTime(2_000);
    expect((await d.alivePids()).size).toBe(0);
    expect(await d.openSessions()).toEqual([]);
    fail = false;
    expect((await d.alivePids()).size).toBe(1);
  });
  test('échec dès le premier relevé : aucun process', async () => {
    fail = true;
    const d = board();
    expect((await d.alivePids()).size).toBe(0);
    expect(await d.openSessions()).toEqual([]);
  });
});
