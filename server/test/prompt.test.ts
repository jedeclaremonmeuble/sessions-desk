// Invite occupée : un message tapé mais jamais parti ne doit plus bloquer une session sans le dire.
// Faux pilote, dossier temporaire : aucune console réelle.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { Actions, submitLine } from '../src/actions.ts';
import { draftHolds, promptDraft } from '../src/prompt.ts';
import type { Dashboard } from '../src/state.ts';

const BAR = '─'.repeat(40);
const screen = (...box: string[]): string => ['● réponse de la session', '', BAR, ...box, BAR, '  ⏵⏵ accept edits on (shift+tab to cycle)'].join('\n');
const STUCK = screen('❯ mets à jour avec mon profil :', '  https://example.com/profil/', '');

describe('promptDraft', () => {
  test('invite vide', () => { expect(promptDraft(screen('❯ '), null)).toBe(''); });
  test('proposition de prompt : ce n\'est pas un texte resté', () => { expect(promptDraft(screen('❯ ouvre la PR'), 'ouvre la PR')).toBe(''); });
  test('texte resté, replié sur plusieurs lignes', () => { expect(promptDraft(STUCK, null)).toBe('mets à jour avec mon profil :\nhttps://example.com/profil/'); });
  test('aucune invite à l\'écran (dialogue)', () => {
    expect(promptDraft([BAR, ' Question ?', '❯ 1. Oui', '  2. Non', '', 'Enter to select · Esc to cancel'].join('\n'), null)).toBeNull();
    expect(promptDraft(null, null)).toBeNull();
  });
  test('trait du haut qui porte le nom de la session : l\'invite est reconnue, et son texte resté aussi', () => {
    const named = (...box: string[]): string => ['● réponse', '', '─'.repeat(30) + ' HD-111111 export des factures ─', ...box, BAR, '  ⏵⏵ accept edits on'].join('\n');
    expect(promptDraft(named('❯ te'), null)).toBe('te');
    expect(promptDraft(named('❯ '), null)).toBe('');
  });
  test('une ligne de texte qui commence par un trait court n\'est pas un bord d\'invite', () => {
    expect(promptDraft(['─── titre ───', '❯ 1. Oui', BAR].join('\n'), null)).toBeNull();
  });
  test('un cadre plus haut dans l\'écran ne compte pas : la DERNIÈRE invite fait foi', () => {
    expect(promptDraft([BAR, '❯ ancien', BAR, 'suite', BAR, '❯ ', BAR].join('\n'), null)).toBe('');
  });
});

describe('draftHolds', () => {
  test('le texte tapé est encore là, même replié au milieu d\'un mot', () => {
    expect(draftHolds('mets à jour avec mon profil :\nhttps://example.com/pro\nfil/', 'mets à jour avec mon profil : https://example.com/profil/')).toBe(true);
  });
  test('invite vide ou autre texte : parti', () => {
    expect(draftHolds('', 'bonjour')).toBe(false);
    expect(draftHolds('autre chose', 'bonjour')).toBe(false);
  });
});

describe('submitLine', () => {
  test('barre oblique inverse finale retirée (elle changerait Entrée en retour à la ligne)', () => {
    expect(submitLine('voir https://example.com/profil/\\')).toBe('voir https://example.com/profil/');
    expect(submitLine('a \\ \\\n')).toBe('a');
    expect(submitLine('C:\\dossier\\fichier')).toBe('C:\\dossier\\fichier');
    expect(submitLine('\\')).toBe('');
  });
});

const PID = 4242;
type Call = { op: string; args: Record<string, unknown> };
let dir: string, calls: Call[], onScreen: string, status: string;
const actions = (): Actions => {
  const a = new Actions({
    sf: (name: string) => join(dir, name),
    openSessions: async () => [{ pid: PID, sessionId: 'sess-1', title: 'essai', status }],
    setSeen: () => undefined,
    driver: { call: async (op: string, args: Record<string, unknown>) => { calls.push({ op, args }); return op === 'read' ? onScreen : 0; } },
  } as unknown as Dashboard);
  a.settleMs = 0;
  return a;
};
const typed = (): Call[] => calls.filter((c) => c.op !== 'read');

beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'sd-prompt-')); calls = []; onScreen = screen('❯ '); status = 'idle'; });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

describe('envoi vérifié', () => {
  test('la barre oblique inverse finale n\'est pas tapée', async () => {
    expect(await actions().send(PID, 'voir https://example.com/profil/\\')).toBeNull();
    expect(typed()).toEqual([{ op: 'send', args: { pid: PID, line: 'voir https://example.com/profil/' } }]);
  });
  test('texte resté dans l\'invite après Entrée : l\'envoi n\'est pas annoncé réussi', async () => {
    onScreen = STUCK;
    expect(await actions().send(PID, 'mets à jour avec mon profil : https://example.com/profil/')).toMatch(/pas parti/);
  });
  test('invite vidée après Entrée : envoyé', async () => {
    expect(await actions().send(PID, 'bonjour')).toBeNull();
  });
  test('commande « / » encore dans l\'invite le temps de s\'exécuter, puis invite vidée : envoyée', async () => {
    const a = actions(); a.recheckMs = 20;
    onScreen = screen('❯ /reload-plugins');
    setTimeout(() => { onScreen = screen('❯ '); }, 60);
    expect(await a.send(PID, '/reload-plugins')).toBeNull();
    expect(calls.filter((c) => c.op === 'read').length).toBeGreaterThan(1);
  });
  test('commande « / » restée dans l\'invite au-delà du délai : pas partie', async () => {
    const a = actions(); a.recheckMs = 20; a.commandSettleMs = 80;
    onScreen = screen('❯ /reload-plugins');
    expect(await a.send(PID, '/reload-plugins')).toMatch(/pas parti/);
  });
  test('message ordinaire resté dans l\'invite : dit tout de suite, sans relecture', async () => {
    onScreen = STUCK;
    await actions().send(PID, 'mets à jour avec mon profil : https://example.com/profil/');
    expect(calls.filter((c) => c.op === 'read')).toHaveLength(1);
  });
});

describe('fermeture du dialogue de limite d’usage', () => {
  const QUOTA = ['● réponse', '', '  What do you want to do?', '', '  ❯ 1. Stop and wait for limit to reset', '    2. Wait here, then continue automatically at Dec 9, 7pm', '    3. Switch to usage credits', '', '  Enter to confirm · Esc to cancel'].join('\n');
  test('session en attente, dialogue de limite à l’écran : une Échap', async () => {
    status = 'waiting'; onScreen = QUOTA;
    expect(await actions().closeQuotaDialog(PID)).toBeNull();
    expect(typed()).toEqual([{ op: 'sendKeys', args: { pid: PID, items: ['\u0001Esc'] } }]);
  });
  test('un autre dialogue à l’écran, ou une session qui n’attend pas : aucune touche', async () => {
    status = 'waiting'; onScreen = ['  Do you want to proceed?', '  ❯ 1. Yes', '    2. No', '', '  Esc to cancel'].join('\n');
    expect(await actions().closeQuotaDialog(PID)).toBe("le dialogue à l'écran n'est pas celui de la limite d'usage");
    status = 'idle'; onScreen = QUOTA;
    expect(await actions().closeQuotaDialog(PID)).toBe("la session n'attend plus de réponse (statut idle)");
    expect(typed()).toEqual([]);
  });
});

describe('touches sur une session inactive', () => {
  test('texte attendu encore à l\'écran : accepté (envoyer ou vider l\'invite occupée)', async () => {
    onScreen = STUCK;
    expect(await actions().keys(PID, [{ k: 'Esc' }, { k: 'Esc' }], 'mets à jour avec mon profil :')).toBeNull();
    expect(typed()).toEqual([{ op: 'sendKeys', args: { pid: PID, items: ['\u0001Esc', '\u0001Esc'] } }]);
  });
  test('sans texte attendu : refusé, aucune touche à l\'aveugle', async () => {
    expect(await actions().keys(PID, [{ k: 'Enter' }], '')).toBe("la session n'attend plus de réponse (statut idle)");
    expect(calls).toEqual([]);
  });
  test('texte attendu disparu : refusé', async () => {
    expect(await actions().keys(PID, [{ k: 'Enter' }], 'mets à jour')).toMatch(/n'est plus à l'écran/);
    expect(typed()).toEqual([]);
  });
  test('session au travail : toujours refusé', async () => {
    status = 'busy'; onScreen = STUCK;
    expect(await actions().keys(PID, [{ k: 'Esc' }], 'mets à jour')).toBe("la session n'attend plus de réponse (statut busy)");
    expect(calls).toEqual([]);
  });
});

describe('Maj+Tab : mode de permission suivant (cycleMode)', () => {
  test('session inactive ou au travail : Maj+Tab tapé, puis le mode relu au pied de l’écran', async () => {
    onScreen = ['● réponse', BAR, '❯ ', BAR, '  ⏸ plan mode on (shift+tab to cycle)'].join('\n');
    expect(await actions().cycleMode(PID)).toEqual({ error: null, mode: 'plan' });
    expect(typed()).toEqual([{ op: 'sendKeys', args: { pid: PID, items: ['\u0001ShiftTab'] } }]);
    status = 'busy'; calls = [];
    onScreen = ['● réponse', BAR, '❯ ', BAR, '  ? for shortcuts'].join('\n');
    expect(await actions().cycleMode(PID)).toEqual({ error: null, mode: 'default' });
  });
  test('dialogue ouvert ou terminal revenu à l’invite PowerShell : aucune touche', async () => {
    status = 'waiting';
    expect((await actions().cycleMode(PID)).error).toMatch(/attend une réponse/);
    status = 'shell';
    expect((await actions().cycleMode(PID)).error).toMatch(/pas de changement de mode/);
    expect(typed()).toEqual([]);
  });
});

describe('sortir du mode plan (leavePlan)', () => {
  const foot = (l: string): string => ['● réponse', BAR, '❯ ', BAR, l].join('\n');
  const FOOT: Record<string, string> = { plan: '  ⏸ plan mode on (shift+tab to cycle)', bypassPermissions: '  ⏵⏵ bypass permissions on (shift+tab to cycle)', acceptEdits: '  ⏵⏵ accept edits on (shift+tab to cycle)', default: '  ? for shortcuts' };
  // Une session dont le cycle de Maj+Tab est `cycle`, partie de `at` ; `base` : le mode d'avant le plan dit par le transcript.
  const session = (cycle: string[], at: number, base: string | null): { a: Actions; presses: () => number } => {
    let i = at, n = 0;
    const a = new Actions({
      sf: (name: string) => join(dir, name),
      openSessions: async () => [{ pid: PID, sessionId: 'sess-1', title: 'essai', status }],
      setSeen: () => undefined,
      meta: () => ({ permBase: base }),
      driver: { call: async (op: string) => { if (op === 'read') return foot(FOOT[cycle[i]!]!); n++; i = (i + 1) % cycle.length; return 0; } },
    } as unknown as Dashboard);
    a.settleMs = 0;
    return { a, presses: () => n };
  };
  const CYCLE = ['default', 'acceptEdits', 'plan', 'bypassPermissions'];

  test('en mode plan : Maj+Tab jusqu’au mode d’avant le plan, pas un appui de plus', async () => {
    const one = session(CYCLE, 2, 'bypassPermissions');
    expect(await one.a.leavePlan(PID)).toEqual({ error: null, mode: 'bypassPermissions' });
    expect(one.presses()).toBe(1);
    const far = session(CYCLE, 2, 'acceptEdits');
    expect(await far.a.leavePlan(PID)).toEqual({ error: null, mode: 'acceptEdits' });
    expect(far.presses()).toBe(3);
  });
  test('mode d’avant inconnu du transcript : retour au mode normal', async () => {
    const s = session(CYCLE, 2, null);
    expect(await s.a.leavePlan(PID)).toEqual({ error: null, mode: 'default' });
    expect(s.presses()).toBe(2);
  });
  test('l’écran ne montre pas le mode plan : rien n’est tapé, et la réponse le dit', async () => {
    const s = session(CYCLE, 3, 'bypassPermissions');
    expect(await s.a.leavePlan(PID)).toEqual({ error: null, mode: 'bypassPermissions', notPlan: true });
    expect(s.presses()).toBe(0);
  });
  test('mode d’avant que la session ne propose plus : le cycle revient sur plan, on s’arrête là', async () => {
    const s = session(['default', 'acceptEdits', 'plan'], 2, 'bypassPermissions');
    const r = await s.a.leavePlan(PID);
    expect(r.mode).toBe('plan');
    expect(r.error).toMatch(/ne propose pas le mode « bypassPermissions »/);
    expect(s.presses()).toBe(3);
  });
  test('session au travail ou sur un dialogue : aucune touche', async () => {
    status = 'busy';
    const busy = session(CYCLE, 2, 'default');
    expect((await busy.a.leavePlan(PID)).error).toMatch(/attends la fin de son tour/);
    expect(busy.presses()).toBe(0);
    status = 'waiting';
    const wait = session(CYCLE, 2, 'default');
    expect((await wait.a.leavePlan(PID)).error).toMatch(/attend une réponse/);
    expect(wait.presses()).toBe(0);
  });
});
