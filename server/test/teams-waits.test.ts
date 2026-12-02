// La source d'attentes du module « teams » (teams-waits.ts) derrière le contrat de waits.ts : ce que le cœur en reçoit
// — résumé publié, sessions retenues, notifications rendues une seule fois — et rien quand le module est éteint.
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { TeamsWaits } from '../src/teams-waits.ts';
import type { WaitsSource } from '../src/waits.ts';

const root = mkdtempSync(join(tmpdir(), 'sd-waits-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const now = 1_800_000_000_000, SID = 'aaaaaaaa-1111', SID2 = 'bbbbbbbb-2222';
let n = 0;
/** Un dossier d'état neuf, son résumé écrit ; chaque écriture change la date du fichier (clé du cache). */
function fixture(summary: unknown): { dir: string; write: (v: unknown) => void } {
  const dir = mkdtempSync(join(root, 'd-')), file = join(dir, '_summary.json');
  const write = (v: unknown): void => { writeFileSync(file, typeof v === 'string' ? v : JSON.stringify(v)); const t = new Date(now + ++n * 1000); utimesSync(file, t, t); };
  if (summary !== undefined) write(summary);
  return { dir, write };
}
const SUMMARY = {
  sessions: {
    [SID]: [{ messageId: 'm1', status: 'open', chatLabel: 'Camille', reminders: 2, excerpt: 'tu as vu ?', alertedAt: now }],
    [SID2]: [{ messageId: 'm2', status: 'replied' }],
  },
  digests: [{ chatId: 'c1', label: 'Alex', at: now, items: [{}, {}] }],
};
const st = { now, sessions: [{ sessionId: SID, pid: 42, title: 'Fil Camille' }] };

describe('TeamsWaits : la source d\'attentes du module teams', () => {
  test('allumée : résumé publié tel quel, sessions retenues, notifications une seule fois', () => {
    const f = fixture(SUMMARY), w: WaitsSource = new TeamsWaits(() => f.dir, () => true);
    expect(w.summary()).toEqual(SUMMARY);
    expect([...w.holding()]).toEqual([[SID, 'open'], [SID2, 'replied']]);
    expect(w.alerts(st)).toEqual([{ session: { sessionId: SID, pid: 42 }, title: '🔔 Camille n\'a pas répondu (2 relances)', text: 'Fil Camille — « tu as vu ? »', who: 'Camille' }]);
    expect(w.alerts(st)).toEqual([]);
    expect(w.digests(now).map((d) => d.title)).toEqual(['📋 Récap à envoyer — Alex']);
    expect(w.digests(now)).toEqual([]);
  });

  test('éteinte : rien n\'est lu ni rendu, même avec un résumé sur le disque ; rallumée, elle le lit', () => {
    let on = false;
    const f = fixture(SUMMARY), w = new TeamsWaits(() => f.dir, () => on);
    expect(w.summary()).toBeNull(); expect(w.holding().size).toBe(0); expect(w.alerts(st)).toEqual([]); expect(w.digests(now)).toEqual([]);
    on = true;
    expect(w.holding().size).toBe(2); expect(w.alerts(st)).toHaveLength(1);
  });

  test('fichier absent, illisible ou sans `sessions` : pas de résumé, personne de retenu', () => {
    for (const v of [undefined, '{', [], { digests: [] }, { sessions: [] }]) {
      const f = fixture(v), w = new TeamsWaits(() => f.dir, () => true);
      expect(w.summary(), JSON.stringify(v)).toBeNull();
      expect(w.holding().size).toBe(0); expect(w.alerts(st)).toEqual([]); expect(w.digests(now)).toEqual([]);
    }
  });

  test('les fils de groupe des sessions s’ajoutent au résumé, relus quand le registre du veilleur change', () => {
    const f = fixture(SUMMARY), w = new TeamsWaits(() => f.dir, () => true);
    expect(w.summary()).toEqual(SUMMARY);
    const room = (title: string) => JSON.stringify({ v: 1, rooms: { k: { chatId: '19:abc@thread.v2', sessionId: SID, members: ['camille.martin@example.com'], title, at: now } } });
    writeFileSync(join(f.dir, '_rooms.json'), room('🦊 HD-111111 — Export'));
    expect(w.summary()).toEqual({ ...SUMMARY, rooms: { [SID]: { icon: '🦊', chats: [{ chatId: '19:abc@thread.v2', title: '🦊 HD-111111 — Export' }] } } });
    writeFileSync(join(f.dir, '_rooms.json'), room('🐝 HD-111111 — Export des factures'));
    expect((w.summary() as { rooms: Record<string, { icon: string }> }).rooms[SID]!.icon).toBe('🐝');
    expect(new TeamsWaits(() => f.dir, () => false).summary()).toBeNull();
  });

  test('le résumé est relu quand le fichier change, et après `forget`', () => {
    const f = fixture({ sessions: {} }), w = new TeamsWaits(() => f.dir, () => true);
    expect(w.holding().size).toBe(0);
    f.write(SUMMARY);
    expect(w.holding().size).toBe(2);
    const kept = w.summary();
    expect(w.summary()).toBe(kept);
    w.forget();
    expect(w.summary()).not.toBe(kept);
    expect(w.summary()).toEqual(SUMMARY);
  });
});
