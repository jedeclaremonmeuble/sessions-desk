// Pilote tmux : ce qu'il lit dans les sorties de `ps` et de `tmux`, et les commandes qu'il lance — sans tmux
// (programmes simulés), donc sur tous les systèmes. Les mêmes opérations sur un vrai tmux : tmux-live.test.ts.
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { dataDir, defaultTailscale, parseArgs as configArgs } from '../src/config.ts';
import { FocusCode, SendCode } from '../src/driver.ts';
import { literalArg, parseArgs, parsePanes, parsePs, parseScreen, procNamed, promptEmpty, screenText, suggestionOf, TmuxDriver, type Exec } from '../src/driver-tmux.ts';

const scr = (x: number, y: number, lines: string[], width = 80) => ({ x, y, width, lines });

describe('lecture de ps', () => {
  test('macOS : exécutable en chemin complet, espaces compris, terminal ttys…', () => {
    const p = parsePs('  501     1 ??       Wed Nov 25 09:01:02 2026 /usr/libexec/logd\n 4242  4100 ttys003  Wed Nov  4 10:20:30 2026 /Users/moi/Mon Dossier/claude\n');
    expect(p).toHaveLength(2);
    expect(p[0]).toMatchObject({ pid: 501, parent: 1, tty: null, comm: '/usr/libexec/logd' });
    expect(p[1]).toMatchObject({ pid: 4242, parent: 4100, tty: 'ttys003', comm: '/Users/moi/Mon Dossier/claude' });
    expect(new Date(p[1]!.started!).getFullYear()).toBe(2026);
    expect(new Date(p[1]!.started!).getMinutes()).toBe(20);
  });
  test('Linux : nom court, terminal pts/…, « ? » sans terminal', () => {
    const p = parsePs('      1       0 ?        Wed Nov 25 09:00:00 2026 systemd\n   1234    1200 pts/3    Wed Nov 25 10:20:30 2026 claude\n');
    expect(p.map((x) => [x.pid, x.tty, x.comm])).toEqual([[1, null, 'systemd'], [1234, 'pts/3', 'claude']]);
  });
  test('ligne illisible : ignorée', () => { expect(parsePs('n\'importe quoi\n\n')).toEqual([]); });
  test('lignes de commande par pid', () => {
    expect([...parseArgs('   12 claude --resume abc\n  340 /bin/zsh -l\n')]).toEqual([[12, 'claude --resume abc'], [340, '/bin/zsh -l']]);
  });
  test('nom du process : par l\'exécutable, ou par le premier mot de la ligne de commande', () => {
    expect(procNamed('claude', '/Users/moi/.local/bin/claude', undefined)).toBe(true);
    expect(procNamed('claude', 'claude', 'claude --resume x')).toBe(true);
    expect(procNamed('claude', '/Users/moi/.local/share/claude/versions/2.1.300', 'claude --resume x')).toBe(true);
    expect(procNamed('claude', '/usr/bin/node', '/usr/bin/node /x/claude-helper.js')).toBe(false);
    expect(procNamed('claude', '/usr/bin/vim', 'vim claude')).toBe(false);
  });
});

describe('lecture de tmux', () => {
  test('panneaux : identifiant, terminal, titre (tabulations du titre gardées)', () => {
    expect(parsePanes('%0\t/dev/ttys003\t✳ Titre\tavec tab\n%12\t/dev/pts/4\t\nbruit\n')).toEqual([
      { id: '%0', tty: '/dev/ttys003', title: '✳ Titre\tavec tab' }, { id: '%12', tty: '/dev/pts/4', title: '' }]);
  });
  test('écran : le curseur sur la première ligne, puis les lignes', () => {
    expect(parseScreen('2 3 100\nun\ndeux  \n\n❯ \n')).toEqual({ x: 2, y: 3, width: 100, lines: ['un', 'deux  ', '', '❯ ', ''] });
    expect(parseScreen('pas un curseur\nun')).toBeNull();
  });
  test('texte de l\'écran : fins de ligne et fin d\'écran nettoyées', () => {
    expect(screenText(scr(0, 0, ['un  ', '', 'deux ', '', '']))).toBe('un\n\ndeux');
  });
});

describe('invite', () => {
  const box = ['sortie', '─'.repeat(20), '❯ ', '─'.repeat(20), '  ? for shortcuts'];
  test('vide : curseur juste après « ❯ »', () => {
    expect(promptEmpty(scr(2, 2, box))).toBe(true);
    expect(suggestionOf(scr(2, 2, box))).toBeNull();
  });
  test('brouillon : le curseur a bougé ⇒ ni vide, ni proposition', () => {
    const d = [...box]; d[2] = '❯ brouillon en cours';
    expect(promptEmpty(scr(20, 2, d))).toBe(false);
    expect(suggestionOf(scr(20, 2, d))).toBeNull();
  });
  test('curseur ailleurs que sur l\'invite (dialogue, menu) : pas vide', () => {
    expect(promptEmpty(scr(2, 0, box))).toBe(false);
    expect(promptEmpty(scr(2, 9, box))).toBe(false);
  });
  test('proposition : lue telle quelle, espaces insécables compris ; repliée, jusqu\'au bord de l\'invite', () => {
    const s = [...box]; s[2] = '❯ ouvre la PR';
    expect(promptEmpty(scr(2, 2, s))).toBe(true);
    expect(suggestionOf(scr(2, 2, s))).toBe('ouvre la PR');
    expect(suggestionOf(scr(2, 1, ['x', '❯ ouvre la PR et', '  lance la CI', '─'.repeat(20), 'bas']))).toBe('ouvre la PR et lance la CI');
  });
  test('panneau trop étroit : pas de proposition', () => { expect(suggestionOf(scr(2, 0, ['❯ x'], 3))).toBeNull(); });
});

test('texte tapé : un « ; » final est protégé, tmux le lirait comme un séparateur de commandes', () => {
  expect(literalArg('bonjour')).toBe('bonjour');
  expect(literalArg('a; b')).toBe('a; b');
  expect(literalArg('fini;')).toBe('fini\\;');
  expect(literalArg('fini\\;')).toBe('fini\\\\;');
  expect(literalArg(';')).toBe('\\;');
});

// ───── le pilote sur des programmes simulés ─────
interface Sim { calls: string[][]; sleeps: number[]; driver: TmuxDriver; clock: { t: number } }
function sim(o: { tty?: string; panes?: string; screen?: string | null; fail?: (a: string[]) => boolean } = {}): Sim {
  const calls: string[][] = []; const sleeps: number[] = []; const clock = { t: 1_000_000 };
  const exec: Exec = async (file, args) => {
    calls.push([file, ...args]);
    if (o.fail?.([file, ...args])) return { code: 1, stdout: '' };
    if (file === 'ps' && args.includes('-p')) return { code: 0, stdout: `${o.tty ?? 'ttys003'}\n` };
    if (file === 'ps' && args.includes('args=')) return { code: 0, stdout: ' 4242 claude --resume abc\n 4300 /bin/zsh\n 5000 claude -p bonjour\n' };
    if (file === 'ps') return { code: 0, stdout: ' 4242  4100 ttys003  Wed Nov 25 10:20:30 2026 /opt/versions/2.1.300\n 4300  4100 ttys004  Wed Nov 25 10:20:30 2026 /bin/zsh\n 5000     1 ??       Wed Nov 25 10:21:00 2026 /opt/versions/2.1.300\n' };
    if (args.includes('list-panes')) return { code: 0, stdout: o.panes ?? '%1\t/dev/ttys001\tautre\n%7\t/dev/ttys003\tMa session\n' };
    if (args.includes('capture-pane')) return o.screen === null ? { code: 1, stdout: '' } : { code: 0, stdout: o.screen ?? '2 1 80\nsortie\n❯ \n────\n' };
    return { code: 0, stdout: '' };
  };
  const driver = new TmuxDriver({ socket: 'essai', exec, now: () => clock.t, sleep: async (ms) => { sleeps.push(ms); clock.t += ms; } });
  return { calls, sleeps, driver, clock };
}
const tmuxCalls = (s: Sim): string[][] => s.calls.filter((c) => c[0] === 'tmux').map((c) => c.slice(4));   // sans « tmux -u -L essai »

describe('pilote', () => {
  test('toutes les commandes tmux visent le socket demandé, en UTF-8', async () => {
    const s = sim(); await s.driver.call('read', { pid: 4242 });
    for (const c of s.calls.filter((x) => x[0] === 'tmux')) expect(c.slice(0, 4)).toEqual(['tmux', '-u', '-L', 'essai']);
  });
  test('le panneau d\'une session est celui de son terminal : title, read', async () => {
    const s = sim({ screen: '0 0 80\nligne  \n\n' });
    expect(await s.driver.call('title', { pid: 4242 })).toBe('Ma session');
    expect(await s.driver.call('read', { pid: 4242 })).toBe('ligne');
    expect(tmuxCalls(s).at(-1)!.filter((a) => a === '%7')).toHaveLength(2);
  });
  test('session hors de tmux, sans terminal, ou tmux arrêté : illisible, envoi « inaccessible »', async () => {
    for (const s of [sim({ tty: 'ttys099' }), sim({ tty: '??' }), sim({ fail: (a) => a.includes('list-panes') })]) {
      expect(await s.driver.call('read', { pid: 4242 })).toBeNull();
      expect(await s.driver.call('title', { pid: 4242 })).toBeNull();
      expect(await s.driver.call('suggestion', { pid: 4242 })).toBeNull();
      expect(await s.driver.call('send', { pid: 4242, line: 'x' })).toBe(SendCode.Inaccessible);
      expect(await s.driver.call('sendKeys', { pid: 4242, items: ['x'] })).toBe(SendCode.Inaccessible);
      expect(await s.driver.call('focus', { pid: 4242 })).toBe(FocusCode.Inaccessible);
      expect(s.calls.some((c) => c.includes('send-keys'))).toBe(false);
    }
  });
  test('send : le texte tel quel, 500 ms, puis Entrée à part', async () => {
    const s = sim();
    expect(await s.driver.call('send', { pid: 4242, line: '-n fini;' })).toBe(SendCode.Sent);
    expect(tmuxCalls(s).filter((c) => c[0] === 'send-keys')).toEqual([['send-keys', '-t', '%7', '-l', '--', '-n fini\\;'], ['send-keys', '-t', '%7', 'Enter']]);
    expect(s.sleeps).toEqual([500]);
  });
  test('send : invite non vide ⇒ 5, rien n\'est tapé', async () => {
    const s = sim({ screen: '20 1 80\nsortie\n❯ brouillon en cours\n' });
    expect(await s.driver.call('send', { pid: 4242, line: 'x' })).toBe(SendCode.PromptNotEmpty);
    expect(s.calls.some((c) => c.includes('send-keys'))).toBe(false);
  });
  test('send : écran illisible ou frappe refusée ⇒ 2', async () => {
    expect(await sim({ screen: null }).driver.call('send', { pid: 4242, line: 'x' })).toBe(SendCode.Inaccessible);
    expect(await sim({ fail: (a) => a.includes('send-keys') }).driver.call('send', { pid: 4242, line: 'x' })).toBe(SendCode.Inaccessible);
  });
  test('sendKeys : touches nommées et texte dans l\'ordre, la pause AVANT la frappe suivante', async () => {
    const s = sim();
    expect(await s.driver.call('sendKeys', { pid: 4242, items: ['\u0001Down', '2', '\u0001Enter', '\u0001ShiftTab', '\u0001Esc', '\u0001Backspace'] })).toBe(SendCode.Sent);
    expect(tmuxCalls(s).filter((c) => c[0] === 'send-keys').map((c) => c.slice(3))).toEqual([['Down'], ['-l', '--', '2'], ['Enter'], ['BTab'], ['Escape'], ['BSpace']]);
    expect(s.sleeps).toEqual([200, 500, 200, 200, 200]);       // rien après la dernière touche
    // L'appel suivant attend le reste de l'écart ; une autre console n'attend pas.
    s.clock.t += 50; s.sleeps.length = 0;
    await s.driver.call('sendKeys', { pid: 4242, items: ['\u0001Up'] });
    expect(s.sleeps).toEqual([150]);
  });
  test('sendKeys : touche inconnue ⇒ 3, rien n\'est tapé après elle', async () => {
    const s = sim();
    expect(await s.driver.call('sendKeys', { pid: 4242, items: ['a', '\u0001F13', 'b'] })).toBe(SendCode.UnknownKey);
    expect(tmuxCalls(s).filter((c) => c[0] === 'send-keys').map((c) => c.at(-1))).toEqual(['a']);
  });
  test('deux envois au même panneau ne s\'entremêlent pas', async () => {
    const s = sim();
    const [a, b] = await Promise.all([s.driver.call('send', { pid: 4242, line: 'un' }), s.driver.call('send', { pid: 4242, line: 'deux' })]);
    expect([a, b]).toEqual([SendCode.Sent, SendCode.Sent]);
    expect(tmuxCalls(s).filter((c) => c[0] === 'send-keys').map((c) => c.at(-1))).toEqual(['un', 'Enter', 'deux', 'Enter']);
  });
  test('focus : la fenêtre et le panneau de la session deviennent courants', async () => {
    const s = sim();
    expect(await s.driver.call('focus', { pid: 4242 })).toBe(FocusCode.Ok);
    expect(tmuxCalls(s).at(-1)).toEqual(['select-window', '-t', '%7', ';', 'select-pane', '-t', '%7']);
    expect(await sim({ fail: (a) => a.includes('select-window') }).driver.call('focus', { pid: 4242 })).toBe(FocusCode.TabNotFound);
  });
  test('procs : les process du nom demandé, reconnus aussi à leur ligne de commande', async () => {
    const s = sim();
    expect(await s.driver.call('procs', { name: 'claude' })).toEqual([{ pid: 4242, started: expect.any(Number) }, { pid: 5000, started: expect.any(Number) }]);
    expect(await s.driver.call('procs', { name: 'claude', commandLine: true })).toEqual([
      { pid: 4242, started: expect.any(Number), commandLine: 'claude --resume abc', parent: 4100 },
      { pid: 5000, started: expect.any(Number), commandLine: 'claude -p bonjour', parent: 1 }]);
    expect(await s.driver.call('procs', { name: 'pwsh' })).toEqual([]);
    await expect(s.driver.call('procs', { name: 'a b; rm' })).rejects.toThrow('nom de process invalide');
  });
  test('ce qui n\'est pas encore fait : onglet refusé avec un message, le reste sans effet', async () => {
    const s = sim();
    await expect(s.driver.call('wt', { args: 'nt' })).rejects.toThrow('tmux');
    expect(await s.driver.call('foregroundTitle', {})).toBeNull();
    expect(await s.driver.call('idleSeconds', {})).toBeGreaterThan(3600);
    expect(await s.driver.call('toast', { title: 't', text: 'x', launch: '' })).toBe(true);
    expect(s.calls).toEqual([]);
  });
  test('arguments invalides, opération inconnue, pilote fermé : erreur', async () => {
    const s = sim();
    await expect(s.driver.call('read', {})).rejects.toThrow('pid');
    await expect(s.driver.call('send', { pid: 1 })).rejects.toThrow('line');
    await expect(s.driver.call('rien', {})).rejects.toThrow('inconnue');
    s.driver.close();
    await expect(s.driver.call('ping', {})).rejects.toThrow('fermé');
  });
});

describe('réglages hors de Windows', () => {
  test('dossier des données : celui du système, LOCALAPPDATA s\'il est donné', () => {
    expect(dataDir('/Users/moi', {}, 'darwin')).toBe(join('/Users/moi', 'Library', 'Application Support'));
    expect(dataDir('/home/moi', {}, 'linux')).toBe(join('/home/moi', '.local', 'share'));
    expect(dataDir('/home/moi', { XDG_DATA_HOME: '/data' }, 'linux')).toBe('/data');
    expect(dataDir('C:\\Users\\moi', {}, 'win32')).toBe(join('C:\\Users\\moi', 'AppData', 'Local'));
    expect(dataDir('/Users/moi', { LOCALAPPDATA: '/ailleurs' }, 'darwin')).toBe('/ailleurs');
  });
  test('Tailscale : l\'installation standard sous Windows, celui du PATH ailleurs', () => {
    expect(defaultTailscale({ ProgramFiles: 'D:\\Programmes' }, 'win32')).toBe(join('D:\\Programmes', 'Tailscale', 'tailscale.exe'));
    expect(defaultTailscale({}, 'win32')).toBe(join('C:\\Program Files', 'Tailscale', 'tailscale.exe'));
    expect(defaultTailscale({}, 'darwin')).toBe('tailscale');
  });
  test('ligne de commande : --tmux-socket, et les dossiers du système demandé', () => {
    const c = configArgs(['--config', join('absent', 'config.json'), '--tmux-socket', 'essai'], { USERPROFILE: '/Users/moi', TEMP: '/tmp' }, 'darwin');
    expect(c.tmuxSocket).toBe('essai');
    expect(c.localAppData).toBe(join('/Users/moi', 'Library', 'Application Support'));
    expect(c.tailscaleExe).toBe('tailscale');
    expect(configArgs(['--config', join('absent', 'config.json')], { USERPROFILE: '/Users/moi', TEMP: '/tmp' }, 'darwin').tmuxSocket).toBeNull();
  });
});
