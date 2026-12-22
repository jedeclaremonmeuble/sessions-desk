// Ce qu'ouvre le clic sur un toast (toastLaunch, src/watch.ts), et le repli de scripts/focus-session.ps1 : une session
// fermée depuis la notification s'ouvre dans la page au lieu de ne rien ouvrir. Le script est lancé avec -PrintOnly :
// il écrit l'adresse au lieu de l'ouvrir. Sans serveur ni pilote.
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { pageQuery, toastLaunch } from '../src/watch.ts';

const URL0 = 'http://localhost:1/', SID = '11111111-1111-1111-1111-111111111111';

describe('toastLaunch', () => {
  test('session ouverte : son onglet, avec son identifiant pour le repli', () => {
    expect(toastLaunch(URL0, 'done', { sessionId: SID, pid: 4242 })).toBe(`cc-focus://4242/${SID}`);
    expect(toastLaunch(URL0, 'waiting', { sessionId: null, pid: 4242 })).toBe('cc-focus://4242');
    expect(toastLaunch(URL0, 'waiting', { sessionId: 'pas-un-id', pid: 4242 })).toBe('cc-focus://4242');
  });
  test('session sans process (déjà fermée) : la page, sur elle', () => {
    expect(toastLaunch(URL0, 'deploy', { sessionId: SID, pid: 0 })).toBe(`${URL0}?sel=${SID}`);
    expect(toastLaunch(URL0, 'deploy', { sessionId: null, pid: 0 })).toBe(URL0);
  });
  test('passe, run, lanceur, accueil : la page, comme avant', () => {
    expect(toastLaunch(URL0, 'automation', { sessionId: SID, pid: 0 }, undefined, 'auto:2026')).toBe(`${URL0}?pass=auto%3A2026`);
    expect(toastLaunch(URL0, 'launcher', { sessionId: null, pid: 0 }, '111111')).toBe(`${URL0}?run=111111`);
    expect(toastLaunch(URL0, 'launcher', { sessionId: null, pid: 0 })).toBe(`${URL0}?view=launcher`);
    for (const k of ['launch', 'handoff', 'connection']) expect(toastLaunch(URL0, k, { sessionId: SID, pid: 7 })).toBe(URL0);
  });
  test('tâche sans terminal : sa ligne sur l’écran « Sans terminal », jamais une session', () => {
    expect(toastLaunch(URL0, 'headless', { sessionId: SID, pid: 0 })).toBe(`${URL0}?task=${SID}`);
    expect(toastLaunch(URL0, 'headless', { sessionId: SID, pid: 4242 })).toBe(`${URL0}?task=${SID}`);
    expect(toastLaunch(URL0, 'headless', { sessionId: 'pas-un-id', pid: 0 })).toBe(`${URL0}?view=headless`);
  });
  test('le même écran pour les navigateurs abonnés et les commandes d’événement', () => {
    expect(pageQuery('headless', SID)).toBe(`?task=${SID}`);
    expect(pageQuery('headless', null)).toBe('?view=headless');
    expect(pageQuery('done', SID)).toBe(`?sel=${SID}`);
    expect(pageQuery('done', null)).toBe('');
    expect(pageQuery('launcher', null)).toBe('?view=launcher');
    expect(pageQuery('launcher', null, '111111')).toBe('?run=111111');
    expect(pageQuery('automation', SID, undefined, 'auto:2026')).toBe('?pass=auto%3A2026');
  });
});

const pwsh = ((): string | null => {
  if (process.platform !== 'win32') return null;
  try { return String(execFileSync('where.exe', ['pwsh'], { windowsHide: true })).split(/\r?\n/)[0]!.trim() || null; } catch { return null; }
})();

describe.skipIf(!pwsh)('focus-session.ps1 : repli sur la page', () => {
  const script = fileURLToPath(new URL('../scripts/focus-session.ps1', import.meta.url));
  const run = (...args: string[]) => {
    const r = spawnSync(pwsh!, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, ...args, '-PrintOnly'], { encoding: 'utf8', windowsHide: true, timeout: 60_000 });
    return { code: r.status, out: String(r.stdout).trim() };
  };
  // Un pid qui n'est celui d'aucun process : la console est inaccessible, comme pour une session fermée.
  const DEAD = '999999996';

  test('session fermée depuis la notification : code 2, et la page sur la session', () => {
    expect(run('-Uri', `cc-focus://${DEAD}/${SID}`, '-Page', URL0)).toEqual({ code: 2, out: `${URL0}?sel=${SID}` });
  }, 90_000);
  test('adresse d’avant (sans identifiant), page absente, ou appel par le serveur (-TargetPid) : rien n’est ouvert', () => {
    expect(run('-Uri', `cc-focus://${DEAD}`, '-Page', URL0)).toEqual({ code: 2, out: '' });
    expect(run('-Uri', `cc-focus://${DEAD}/${SID}`)).toEqual({ code: 2, out: '' });
    expect(run('-TargetPid', DEAD, '-Page', URL0)).toEqual({ code: 2, out: '' });
  }, 180_000);
  test('adresse mal formée : rien n’est ouvert', () => {
    expect(run('-Uri', `cc-focus://0/${SID}x`, '-Page', URL0)).toEqual({ code: 2, out: '' });
    expect(run('-Uri', `cc-focus://${DEAD}/${SID}`, '-Page', 'calc.exe')).toEqual({ code: 2, out: '' });
  }, 120_000);
});
