// Aparté « /btw » : la réponse ne vit qu'à l'écran. La page la lit (parseBtw, extraite de app.js), le serveur laisse
// passer Échap et les flèches vers une session au travail seulement quand le cadre est bien ouvert (btwOpen).
// Écrans relevés sur Claude Code 2.1.337 ; faux pilote, dossier temporaire : aucune console réelle.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { Actions } from '../src/actions.ts';
import { btwOpen } from '../src/btw.ts';
import type { Dashboard } from '../src/state.ts';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');
const cut = (re: RegExp): string => { const m = re.exec(js); if (!m) throw new Error(`${re} introuvable dans la page`); return m[0]; };
const { parseBtw } = new Function(`${cut(/\nfunction parseBtw\(text\) \{[\s\S]*?\n\}\n/)}; return { parseBtw };`)() as { parseBtw: (t: string) => any };
// La tuile de la mosaïque lit l’écran par mosaicScreen : l’aparté y passe avant les dialogues à options.
const mosaicScreen = (screen: string): Promise<any> => new Function('sx', 'fetch', 'mosaicDialog', 'recommendedPlan', 'dialogAlso',
  `${cut(/\nfunction parseBtw\(text\) \{[\s\S]*?\n\}\n/)}${cut(/\nasync function mosaicScreen\(it\) \{[\s\S]*?\n\}\n/)}; return mosaicScreen;`)(
  (_it: unknown, u: string) => u, async () => ({ json: async () => ({ text: screen }) }), () => null, () => [], () => [])({ pid: 1 });

const W = 96, pad = (l: string): string => l.padEnd(W);   // la console complète ses lignes d'espaces
const TOP = ['● OK. La commande lancée en arrière-plan est terminée.', '', '✻ Baked for 1s · done 13:54', '▔'.repeat(W)];
const frame = (asked: string[], body: string[], foot: string): string =>
  [...TOP, ...asked.map((q) => '  /btw ' + q), '', ...body.map((l) => (l ? '    ' + l : '')), '', '  ' + foot].map(pad).join('\n');
const SHORT = frame(['combien font 17 fois 23 ?'], ['17 fois 23 font 391.', '', '- 17 × 20 = 340', '- 340 + 51 = 391'], 'c to copy · f to fork · Esc to close');
const ANSWERING = frame(['combien font 17 fois 23 ?', 'liste les nombres premiers'], ['✶ Answering…'], '⇧←/→ to browse · x to clear history · Esc to close');
const LONG = frame(['combien font 17 fois 23 ?', 'liste les nombres premiers'], ['2 : 4', '3 : 9', '5 : 25', '7 : 49'.padEnd(W - 8) + '↓'],
  '↑/↓ to scroll · ⇧←/→ to browse · c to copy · f to fork · x to clear history · Esc to close');
const PROMPT = ['● réponse', '─'.repeat(W), '❯ ', '─'.repeat(W), '  ⏵⏵ bypass permissions on (shift+tab to cycle)'].join('\n');
// La conversation parle de l'aparté (comme celle-ci) : le texte « Esc to close » est à l'écran, le cadre non.
const TALK = ['● Le pied du cadre dit « c to copy · f to fork · Esc to close ».', '▔'.repeat(W), '  /btw exemple cité', '', '  Esc to close', '', '✶ Working… (esc to interrupt)', '─'.repeat(W), '❯ ', '─'.repeat(W), '  ⏵⏵ bypass permissions on'].join('\n');

describe('parseBtw : la réponse de l’aparté lue à l’écran', () => {
  test('réponse courte : la question en cours, la réponse sans son retrait, lignes vides gardées', () => {
    expect(parseBtw(SHORT)).toEqual({ question: 'combien font 17 fois 23 ?', count: 1, answer: '17 fois 23 font 391.\n\n- 17 × 20 = 340\n- 340 + 51 = 391', pending: false, scroll: false, up: false, down: false });
  });
  test('réponse en cours : la DERNIÈRE question, rien à montrer encore', () => {
    expect(parseBtw(ANSWERING)).toMatchObject({ question: 'liste les nombres premiers', count: 2, answer: '', pending: true });
  });
  test('réponse plus longue que le cadre : la flèche du bord droit sort du texte, le défilement est signalé', () => {
    expect(parseBtw(LONG)).toMatchObject({ answer: '2 : 4\n3 : 9\n5 : 25\n7 : 49', scroll: true, down: true, up: false });
  });
  test('question repliée sur deux lignes : recollée', () => {
    const t = SHORT.replace('  /btw combien font 17 fois 23 ?'.padEnd(W), '  /btw combien font 17'.padEnd(W) + '\n' + '  fois 23 ?'.padEnd(W));
    expect(parseBtw(t).question).toBe('combien font 17 fois 23 ?');
  });
  test('invite ordinaire, conversation qui cite le cadre, écran vide : rien', () => {
    for (const t of [PROMPT, TALK, '', SHORT.replace(/▔+/, '─'.repeat(W))]) expect(parseBtw(t)).toBeNull();
  });
});

describe('btwOpen : le serveur reconnaît le même cadre', () => {
  test('ouvert, en cours ou long : oui', () => { for (const t of [SHORT, ANSWERING, LONG]) expect(btwOpen(t)).toBe(true); });
  test('invite, conversation qui cite le pied, rien : non', () => { for (const t of [PROMPT, TALK, '']) expect(btwOpen(t)).toBe(false); });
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
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'sd-btw-')); calls = []; onScreen = SHORT; status = 'busy'; });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

describe('touches sur l’aparté d’une session au travail', () => {
  test('cadre ouvert : Échap et les flèches passent', async () => {
    expect(await actions().keys(PID, [{ k: 'Esc' }], 'Esc to close')).toBeNull();
    expect(await actions().keys(PID, [{ k: 'Down' }, { k: 'Down' }], 'Esc to close')).toBeNull();
    expect(typed()).toEqual([{ op: 'sendKeys', args: { pid: PID, items: ['\u0001Esc'] } }, { op: 'sendKeys', args: { pid: PID, items: ['\u0001Down', '\u0001Down'] } }]);
  });
  test('cadre refermé, ou seulement cité dans la conversation : aucune Échap, elle arrêterait le tour', async () => {
    for (const s of [PROMPT, TALK]) { onScreen = s; expect(await actions().keys(PID, [{ k: 'Esc' }], 'Esc to close')).toMatch(/aparté \/btw n'est plus ouvert/); }
    expect(typed()).toEqual([]);
  });
  test('autre touche, ou sans texte attendu : toujours refusé', async () => {
    expect(await actions().keys(PID, [{ k: 'Enter' }], 'Esc to close')).toBe("la session n'attend plus de réponse (statut busy)");
    expect(await actions().keys(PID, [{ k: 'Esc' }], '')).toBe("la session n'attend plus de réponse (statut busy)");
    expect(calls).toEqual([]);
  });
});

describe('mosaicScreen : l’aparté dans la tuile', () => {
  test('aparté ouvert : la réponse et une signature qui change avec elle', async () => {
    const a = await mosaicScreen(SHORT), b = await mosaicScreen(ANSWERING);
    expect(a.btw).toMatchObject({ question: 'combien font 17 fois 23 ?', pending: false });
    expect(b.btw.pending).toBe(true);
    expect(a.sig).toMatch(/^btw:/); expect(a.sig).not.toBe(b.sig);
  });
  test('pas d’aparté : la lecture ordinaire des dialogues', async () => { expect(await mosaicScreen(PROMPT)).toBeNull(); });
});

describe('mosaicBtwScroll : faire défiler la réponse depuis la tuile', () => {
  const run = async (before: string, after: string, keysReply: any = {}) => {
    const screens = [before, after], posts: any[] = [], dlg = new Map(), notes: string[] = [];
    const mosaicScreen = async () => { const t = screens.shift()!; const b = parseBtw(t); return b ? { btw: b, sig: 'btw:' + JSON.stringify(b) } : null; };
    const fetch = async (u: string, o: any) => { posts.push({ u, body: JSON.parse(o.body) }); return { json: async () => keysReply }; };
    const f = new Function('mosaicScreen', 'fetch', 'sx', 'mosaicDlg', 'mosaicNote', 'mosaicNodes', 'renderMosaic', 'T', 'label', 'setTimeout',
      `let mosaicSending = false; const mosaicMode = false, data = null, BTW_CLOSE = 'Esc to close';${cut(/\nasync function mosaicBtwScroll\(it, k\) \{[\s\S]*?\n\}\n/)}; return mosaicBtwScroll;`)(
      mosaicScreen, fetch, (_it: unknown, u: string) => u, dlg, (n: string) => notes.push(n), new Map(), () => {}, (fr: string) => fr, () => 's', (fn: () => void) => fn());
    const ok = await f({ key: 'k', pid: 7 }, 'Down');
    return { ok, posts, entry: dlg.get('k'), notes };
  };
  test('aparté ouvert : 4 flèches, attendues sous « Esc to close », puis l’écran relu reste dans la tuile', async () => {
    const r = await run(LONG, SHORT);
    expect(r.ok).toBe(true);
    expect(r.posts).toEqual([{ u: '/api/keys?pid=7', body: { keys: [{ k: 'Down' }, { k: 'Down' }, { k: 'Down' }, { k: 'Down' }], expect: 'Esc to close' } }]);
    expect(r.entry).toMatchObject({ sent: 0, dlg: { btw: { question: 'combien font 17 fois 23 ?' } } });
  });
  test('aparté refermé entre-temps : rien ne part', async () => {
    const r = await run(PROMPT, PROMPT);
    expect(r.ok).toBe(false); expect(r.posts).toEqual([]); expect(r.notes[0]).toMatch(/plus ouvert/);
  });
  test('refus du serveur : dit, et la tuile n’est pas remplacée', async () => {
    const r = await run(LONG, LONG, { error: 'non' });
    expect(r.ok).toBe(false); expect(r.entry).toBeUndefined(); expect(r.notes[0]).toMatch(/non$/);
  });
});

describe('btwSig : le panneau de l’aparté dans le détail', () => {
  const btwSig = new Function(`${cut(/\nfunction btwOverDialog\(it\) \{[^\n]*\n/)}${cut(/\nfunction btwSig\(b, it\) \{[\s\S]*?\n\}\n/)}; return btwSig;`)() as (b: any, it: any) => string;
  const b = parseBtw(SHORT);
  test('session au travail : le verbe et le début du tour comptent, pas les tokens', () => {
    const it = { state: 'busy', since: 5, spin: { verb: 'Mulling', tokens: '↓ 780' } };
    expect(btwSig(b, it)).toBe(btwSig(b, { ...it, spin: { verb: 'Mulling', tokens: '↓ 939' } }));
    expect(btwSig(b, it)).not.toBe(btwSig(b, { ...it, spin: { verb: 'Pondering', tokens: '↓ 939' } }));
    expect(btwSig(b, it)).not.toBe(btwSig(b, { ...it, since: 9 }));
  });
  test('session qui attend : l’aparté seul', () => { expect(btwSig(b, { state: 'waiting', since: 5 })).toBe('btw:' + JSON.stringify(b)); });
});

describe('stateText : l’aparté dans la liste des sessions', () => {
  const stateText = new Function('T', 'LABEL', 'waitsOnTicket', 'teamsWaitsOf', `${cut(/\nfunction btwOverDialog\(it\) \{[^\n]*\n/)}${cut(/\nconst stateText = [^\n]*\n/)}; return stateText;`)(
    (fr: string) => fr, { waiting: 'bloquée sur une question', busy: 'travaille', idle: 'inactive' }, () => false, () => []) as (it: any) => string;
  test('aparté ouvert : dit à la place de « bloquée sur une question », ou après « travaille »', () => {
    expect(stateText({ state: 'waiting', btw: true })).toBe('aparté /btw ouvert');
    expect(stateText({ state: 'busy', btw: true })).toBe('travaille · aparté /btw ouvert');
    expect(stateText({ state: 'waiting', btw: true, waitingFor: 'input needed' })).toBe('aparté /btw ouvert · une question attend dessous');
  });
  test('sans aparté : le libellé de l’état', () => {
    expect(stateText({ state: 'waiting' })).toBe('bloquée sur une question');
    expect(stateText({ state: 'idle', btw: true })).toBe('inactive');
  });
});

describe('btwOverDialog : une question cachée sous l’aparté', () => {
  const f = new Function(`${cut(/\nfunction btwOverDialog\(it\) \{[^\n]*\n/)}; return btwOverDialog;`)() as (it: any) => boolean;
  test('« input needed » sous l’aparté : oui ; l’aparté seul (« dialog open ») : non', () => {
    expect(f({ state: 'waiting', btw: true, waitingFor: 'input needed' })).toBe(true);
    expect(f({ state: 'waiting', btw: true, waitingFor: 'dialog open' })).toBe(false);
    expect(f({ state: 'waiting', btw: false, waitingFor: 'input needed' })).toBe(false);
    expect(f({ state: 'busy', btw: true, waitingFor: null })).toBe(false);
  });
});
