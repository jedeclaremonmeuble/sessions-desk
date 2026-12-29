// « Redémarrage prévu » (reboot-planned.ts) : ce qui est refusé, à qui ; ce qui retient encore le redémarrage ; le mode
// gardé sur disque et levé quand la machine a redémarré.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { BOOT_SLACK_MS, RebootPlan, byHandOf, drainOf, liftedByReboot, rebootGate, timersOf } from '../src/reboot-planned.ts';
import type { Session } from '../src/state.ts';

const S = (o: Record<string, unknown>): Session => ({ sessionId: 'aaaaaaaa-0000-0000-0000-000000000001', title: 'Export des factures', status: 'idle', ...o }) as Session;

describe('qui passe', () => {
  test('une session neuve est refusée à tous, même tapée dans la page', () => {
    for (const p of ['/api/new', '/api/reopen', '/api/reopen-many', '/api/handoff', '/api/detach', '/api/new-subject', '/api/team/accept']) {
      expect(rebootGate(p, true), p).toMatch(/aucune nouvelle session|no new session/);
      expect(rebootGate(p, false), p).not.toBeNull();
    }
  });
  test('un envoi passe tapé dans la page, refusé sinon', () => {
    for (const p of ['/api/send', '/api/send-many']) {
      expect(rebootGate(p, true), p).toBeNull();
      expect(rebootGate(p, false), p).toMatch(/envoi automatique retenu|automatic message held back/);
    }
  });
  test('le reste n’est pas touché : interrompre, fermer, relancer, répondre à un dialogue', () => {
    for (const p of ['/api/interrupt', '/api/close', '/api/relaunch', '/api/keys', '/api/reboot-planned', '/api/automations/order']) expect(rebootGate(p, false), p).toBeNull();
  });
  test('« la page » : un navigateur (Sec-Fetch-Site), ou un pair qui relaie ce que sa page a demandé', () => {
    expect(byHandOf({ site: 'same-origin' })).toBe(true);
    expect(byHandOf({ site: ' Same-Origin ' })).toBe(true);
    expect(byHandOf({})).toBe(false);                                   // Node, curl, le veilleur, sd
    expect(byHandOf({ site: 'none' })).toBe(false);
    expect(byHandOf({ hand: '1' })).toBe(false);                        // l'en-tête seul ne vaut que relayé par un pair
    expect(byHandOf({ peer: true, hand: '1' })).toBe(true);
    expect(byHandOf({ peer: true })).toBe(false);
  });
});

describe('ce qui retient le redémarrage', () => {
  test('au travail, bloquée, commande ou sous-agent de fond, automate ; pas une session au repos', () => {
    const list = drainOf([
      S({ sessionId: 'a', status: 'idle' }),
      S({ sessionId: 'b', status: 'busy' }),
      S({ sessionId: 'c', status: 'waiting' }),
      S({ sessionId: 'd', status: 'shell' }),
      S({ sessionId: 'e', status: 'idle', scheduled: [{ kind: 'agent' }] }),
      S({ sessionId: 'f', status: 'busy', headless: true, title: null, name: 'passe du soir' }),
      S({ sessionId: 'g', status: 'idle', scheduled: [{ kind: 'wakeup', at: 5 }] }),
    ]);
    expect(list.map((x) => x.sessionId)).toEqual(['b', 'c', 'd', 'e', 'f']);
    expect(list.find((x) => x.sessionId === 'f')).toMatchObject({ headless: true, title: 'passe du soir' });
  });
  test('les tâches programmées sont montrées, la plus proche d’abord, sans retenir', () => {
    const t = timersOf([S({ sessionId: 'a', scheduled: [{ kind: 'cron', at: 300 }, { kind: 'agent' }] }), S({ sessionId: 'b', scheduled: [{ kind: 'wakeup', at: 100 }, { kind: 'cron', at: null }] })]);
    expect(t.map((x) => [x.sessionId, x.kind, x.at])).toEqual([['b', 'wakeup', 100], ['a', 'cron', 300], ['b', 'cron', null]]);
  });
});

describe('le mode sur disque', () => {
  let dir = '';
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = ''; });
  const file = () => { dir = mkdtempSync(join(tmpdir(), 'sd-reboot-')); return join(dir, 'reboot-planned.json'); };

  test('posé, gardé par un redémarrage du serveur seul, retiré', () => {
    const f = file();
    const a = new RebootPlan(f, 1_000_000);
    expect(a.active).toBe(false); expect(a.view([])).toBeNull();
    expect(a.set(true, 42)).toEqual({ at: 42, boot: 1_000_000 });
    expect(a.set(true, 99)).toEqual({ at: 42, boot: 1_000_000 });   // reposé : l'heure d'origine reste
    const b = new RebootPlan(f, 1_000_000 + BOOT_SLACK_MS);         // même machine, serveur relancé
    expect(b.active).toBe(true); expect(b.liftedFrom).toBeNull();
    expect(b.view([S({ status: 'busy' })])).toMatchObject({ at: 42, ready: false });
    expect(b.view([S({ status: 'idle' })])).toMatchObject({ ready: true, working: [] });
    b.set(false, 100);
    expect(existsSync(f)).toBe(false);
    expect(new RebootPlan(f, 1_000_000).active).toBe(false);
  });
  test('la machine a redémarré : levé, et dit', () => {
    const f = file();
    writeFileSync(f, JSON.stringify({ at: 42, boot: 1_000_000 }));
    const p = new RebootPlan(f, 1_000_000 + BOOT_SLACK_MS + 1);
    expect(p.active).toBe(false); expect(p.liftedFrom).toBe(42);
    expect(existsSync(f)).toBe(false);
    expect(liftedByReboot({ at: 0, boot: 10 }, 10 + BOOT_SLACK_MS)).toBe(false);
  });
  test('un fichier illisible ne pose rien', () => {
    const f = file(); writeFileSync(f, '{"at":"hier"}');
    expect(new RebootPlan(f, 0).active).toBe(false);
    expect(readFileSync(f, 'utf8')).toBe('{"at":"hier"}');
  });
});
