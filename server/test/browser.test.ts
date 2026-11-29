// Navigateur qu'une session pilote par l'extension Chrome : lecture du transcript (lignes fictives, rien n'est lancé),
// puis ce que la page en dit (fonctions pures découpées dans page/app.js).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { applyBrowserPrompt, applyBrowserResult, applyBrowserUse, browserList, BrowserScan, browserView, newBrowser, pairedOf, readPaired, resultText } from '../src/browser.ts';
import { PAGE_DIR } from './helpers.ts';
import { pageSource } from './page-source.ts';

const T0 = Date.UTC(2026, 10, 20, 14, 0), SEC = 1000;
const iso = (t: number) => new Date(t).toISOString();
const DEVICE = '11111111-2222-3333-4444-555555555555', OTHER = '99999999-2222-3333-4444-555555555555';
/** Ligne `assistant` qui appelle des outils du navigateur. */
const use = (calls: [id: string, tool: string, input?: object][], at = T0, extra: object = {}) => JSON.stringify({ parentUuid: 'p', isSidechain: false,
  message: { model: 'm', id: 'msg', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'je regarde' }, ...calls.map(([id, tool, input]) => ({ type: 'tool_use', id, name: 'mcp__claude-in-chrome__' + tool, input: input ?? {} }))] },
  type: 'assistant', uuid: 'u', timestamp: iso(at), ...extra });
/** Ligne de résultat : identifiant d'abord, puis le texte (réussite), comme Claude Code l'écrit. */
const ok = (id: string, text: string, more: object[] = []) => JSON.stringify({ parentUuid: 'p', isSidechain: false, promptId: 'x', type: 'user',
  message: { role: 'user', content: [{ tool_use_id: id, type: 'tool_result', content: [{ type: 'text', text }, ...more] }] }, uuid: 'u', timestamp: iso(T0) });
/** Ligne de refus : le texte d'abord, l'identifiant ensuite. */
const refused = (...r: [id: string, text: string][]) => JSON.stringify({ parentUuid: 'p', isSidechain: false, promptId: 'x', type: 'user',
  message: { role: 'user', content: r.map(([id, text]) => ({ type: 'tool_result', content: text, is_error: true, tool_use_id: id })) }, uuid: 'u', timestamp: iso(T0) });
const prompt = (text: string, extra: object = {}) => JSON.stringify({ parentUuid: 'p', isSidechain: false, promptId: 'x', type: 'user', message: { role: 'user', content: text }, uuid: 'u', timestamp: iso(T0), ...extra });
const MULTIPLE = 'Multiple Chrome browsers are connected to this account and none has been selected for this session. Before any browser action, …';
const ABSENT = 'Browser extension is not connected. Please ensure the Claude browser extension is installed and running, …';
const TIMEOUT = 'No browser responded within the timeout. Make sure Chrome is open with the Claude extension installed, then try again.';

/** Rejoue des lignes dans la lecture partagée, comme la boucle d'état. */
function replay(lines: string[]) {
  const scan = new BrowserScan(); scan.reset('t');
  for (const l of lines) { const b = Buffer.from(l + '\n', 'utf8'); scan.line('t', b, 0, b.length - 1); }
  return { scan, view: browserView(scan.peek('t')) };
}

describe('lecture du transcript', () => {
  test('rien tant que la session n’a rien demandé au navigateur', () => {
    expect(replay([prompt('bonjour'), JSON.stringify({ message: { role: 'assistant', content: [{ type: 'text', text: 'bonjour' }] }, type: 'assistant' })]).view).toBeNull();
    expect(browserView(null)).toBeNull();
  });

  test('un navigateur a répondu : la session le pilote, datée de l’appel', () => {
    const { view } = replay([use([['a', 'navigate', { url: 'https://example.com/' }]], T0 + 5 * SEC), ok('a', 'Navigated to https://example.com/')]);
    expect(view).toEqual({ state: 'driving', name: '', deviceId: null, at: T0 + 5 * SEC, blocked: false });
  });

  test('un refus de la page (adresse interne) reste « un navigateur a répondu »', () => {
    expect(replay([use([['a', 'computer']]), refused(['a', 'Can\'t interact with browser-internal or unparseable URLs. Navigate to a web page first.'])]).view).toMatchObject({ state: 'driving', blocked: false });
  });

  test('plusieurs navigateurs, aucun choisi : arrêtée, jusqu’au choix', () => {
    const lines = [use([['a', 'tabs_context_mcp']]), ok('a', MULTIPLE)];
    expect(replay(lines).view).toMatchObject({ state: 'choose', blocked: true, name: '' });
    const chosen = replay([...lines, use([['b', 'select_browser', { deviceId: DEVICE }]], T0 + 60 * SEC), ok('b', 'Selected browser "Navigateur de test".')]).view;
    expect(chosen).toEqual({ state: 'driving', name: 'Navigateur de test', deviceId: DEVICE, at: T0 + 60 * SEC, blocked: false });
  });

  test('choix fait depuis Chrome : le nom, sans identifiant ; les actions suivantes gardent le nom', () => {
    const { view } = replay([use([['a', 'select_browser', { deviceId: DEVICE }]]), ok('a', 'Selected browser "Un".'), use([['b', 'switch_browser']]), ok('b', 'Selected browser "L\'autre « écran »".'),
      use([['c', 'computer']], T0 + 9 * SEC), ok('c', 'Clicked at (10, 10)', [{ type: 'image', source: { type: 'base64', data: 'A'.repeat(300_000) } }])]);
    expect(view).toEqual({ state: 'driving', name: 'L\'autre « écran »', deviceId: null, at: T0 + 9 * SEC, blocked: false });
  });

  test('extension non connectée, personne ne répond dans Chrome : arrêtée', () => {
    expect(replay([use([['a', 'tabs_context_mcp']]), refused(['a', ABSENT])]).view).toMatchObject({ state: 'absent', blocked: true });
    expect(replay([use([['a', 'switch_browser']]), refused(['a', TIMEOUT])]).view).toMatchObject({ state: 'timeout', blocked: true });
  });

  test('un prompt de l’utilisateur après le refus : plus signalée ; un nouvel essai redit l’état', () => {
    const lines = [use([['a', 'tabs_context_mcp']]), refused(['a', ABSENT]), prompt('laisse tomber, continue sans')];
    expect(replay(lines).view).toMatchObject({ state: 'absent', blocked: false });
    expect(replay([...lines, use([['b', 'tabs_context_mcp']]), refused(['b', ABSENT])]).view).toMatchObject({ state: 'absent', blocked: true });
    // une ligne technique (isMeta) n'est pas un prompt
    expect(replay([...lines.slice(0, 2), prompt('<rappel>', { isMeta: true })]).view).toMatchObject({ blocked: true });
  });

  test('liste des navigateurs : celui en service donne nom et identifiant sans changer l’état ; liste vide = extension absente', () => {
    const list = JSON.stringify([{ deviceId: OTHER, name: 'Browser 2', osPlatform: 'Windows', isLocal: true }, { deviceId: DEVICE, name: 'Browser 1', osPlatform: 'Windows', isLocal: true, inUse: true }]);
    const first = replay([use([['a', 'list_connected_browsers']]), ok('a', list)]);
    expect(first.view).toBeNull();                                               // lister n'est pas piloter
    expect(first.scan.peek('t')).toMatchObject({ name: 'Browser 1', deviceId: DEVICE });
    expect(replay([use([['a', 'list_connected_browsers']]), ok('a', list), use([['b', 'navigate']]), ok('b', 'Navigated')]).view).toMatchObject({ state: 'driving', name: 'Browser 1', deviceId: DEVICE });
    expect(replay([use([['a', 'navigate']]), ok('a', 'Navigated'), use([['b', 'list_connected_browsers']]), ok('b', '[]')]).view).toMatchObject({ state: 'absent', blocked: true, name: '', deviceId: null });
  });

  test('appels en parallèle : plusieurs résultats sur une ligne, chacun avec son texte', () => {
    const { view, scan } = replay([use([['a', 'select_browser', { deviceId: DEVICE }], ['b', 'tabs_context_mcp']]), refused(['a', ABSENT], ['b', ABSENT])]);
    expect(view).toMatchObject({ state: 'absent', blocked: true });
    expect(scan.peek('t')!.calls.size).toBe(0);
  });

  test('après un /compact, l’état reste ; un résultat sans appel connu, un sous-agent, une ligne illisible : ignorés', () => {
    const base = [use([['a', 'navigate']]), ok('a', 'Navigated')];
    expect(replay([...base, JSON.stringify({ type: 'system', subtype: 'compact_boundary' })]).view).toMatchObject({ state: 'driving' });
    expect(replay([...base, refused(['inconnu', ABSENT])]).view).toMatchObject({ state: 'driving' });
    expect(replay([use([['a', 'tabs_context_mcp']], T0, { isSidechain: true }), refused(['a', ABSENT])]).view).toBeNull();
    expect(replay([...base, '{"message":{"role":"assistant","content":[{"type":"tool_use","name":"mcp__claude-in-chrome__navigate"']).view).toMatchObject({ state: 'driving' });
  });

  test('un résultat lourd n’est lu qu’à son début ; un appel sans résultat ne s’accumule pas sans fin', () => {
    const f = newBrowser();
    for (let i = 0; i < 260; i++) applyBrowserUse(f, use([['id' + i, 'computer']]));
    expect(f.calls.size).toBe(200);
    expect(f.calls.has('id0')).toBe(false);
    applyBrowserResult(f, 'id259', '"type":"tool_result","content":[{"type":"text","text":"Clicked"');
    expect(browserView(f)).toMatchObject({ state: 'driving' });
    applyBrowserPrompt(f); expect(browserView(f)).toMatchObject({ state: 'driving', blocked: false });
  });

  test('texte d’un résultat et liste : formes tolérées', () => {
    expect(resultText(ok('a', 'bonjour'))).toBe('bonjour');
    expect(resultText(refused(['a', 'refus']))).toBe('refus');
    expect(resultText('pas du JSON')).toBeNull();
    expect(browserList('pas du JSON')).toBeNull();
    expect(browserList('{}')).toBeNull();
    expect(browserList(JSON.stringify([{ deviceId: 'x y' }, 'n', { deviceId: DEVICE, name: 4 }]))).toEqual([{ deviceId: DEVICE, name: '', inUse: false }]);
  });

  test('transcript oublié, puis relu depuis le début', () => {
    const { scan } = replay([use([['a', 'navigate']]), ok('a', 'Navigated')]);
    scan.forget('t'); expect(scan.peek('t')).toBeNull();
    scan.reset('t'); expect(browserView(scan.peek('t'))).toBeNull();
  });
});

describe('navigateur apparié d’un poste', () => {
  test('lu dans .claude.json ; rien quand il n’y en a pas ou qu’il est mal formé', () => {
    expect(pairedOf({ chromeExtension: { pairedDeviceId: DEVICE, pairedDeviceName: ' Navigateur\nde test ' } })).toEqual({ deviceId: DEVICE, name: 'Navigateur de test' });
    expect(pairedOf({ chromeExtension: { pairedDeviceId: DEVICE } })).toEqual({ deviceId: DEVICE, name: '' });
    for (const v of [undefined, null, 'x', {}, { chromeExtension: 'x' }, { chromeExtension: { pairedDeviceName: 'seul' } }, { chromeExtension: { pairedDeviceId: 'a b' } }]) expect(pairedOf(v)).toBeNull();
  });
  test('reçu d’un autre poste : rien n’est cru sur parole', () => {
    expect(readPaired({ deviceId: DEVICE, name: 'N', autre: 'ignoré' })).toEqual({ deviceId: DEVICE, name: 'N' });
    expect(readPaired({ deviceId: DEVICE, name: 4 })).toEqual({ deviceId: DEVICE, name: '' });
    for (const v of [null, [], 'x', { name: 'N' }, { deviceId: '<script>' }, { deviceId: 12 }]) expect(readPaired(v)).toBeNull();
  });
});

describe('page : ce qui s’affiche', () => {
  const js = pageSource().replace(/\r\n/g, '\n');
  const cut = (name: string): string => { const m = new RegExp(`\\nfunction ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js); if (!m) throw new Error(`${name} introuvable dans la page`); return m[0]; };
  type Place = { id: string; sure: boolean; owners: string[]; level: string; text: string; tip: string };
  const page = new Function('T', `${cut('browserLine')}${cut('browserTag')}${cut('browserPlace')}${cut('browserClash')}${cut('browserOptionNote')}; return { browserLine, browserTag, browserPlace, browserClash, browserOptionNote };`)((fr: string) => fr) as {
    browserLine: (b: unknown) => string; browserTag: (b: unknown, chrome: unknown, place?: unknown) => { level: string; text: string; tip: string } | null;
    browserPlace: (b: unknown, machine: unknown, pairs: unknown) => Place | null; browserClash: (pairs: unknown) => string[]; browserOptionNote: (text: unknown, pairs: unknown) => string };
  const b = (o: object = {}) => ({ state: 'driving', name: 'Navigateur de test', deviceId: null, at: T0, blocked: false, ...o });

  test('ligne de la fiche', () => {
    expect(page.browserLine(b())).toBe('🌐 pilote le navigateur « Navigateur de test »');
    expect(page.browserLine(b({ name: '' }))).toBe('🌐 pilote le navigateur');
    expect(page.browserLine(b({ state: 'choose' }))).toBe('🌐 navigateur à choisir : plusieurs sont connectés au compte');
    expect(page.browserLine(b({ state: 'absent' }))).toBe('🌐 extension Chrome non connectée');
    expect(page.browserLine(b({ state: 'timeout' }))).toBe('🌐 choix demandé dans Chrome, personne n’a répondu');
    expect(page.browserLine(undefined)).toBe('');
  });

  test('pastille : session arrêtée, tant que l’utilisateur n’a pas repris la main', () => {
    expect(page.browserTag(b({ state: 'choose', blocked: true }), null)).toMatchObject({ level: 'ask', text: 'navigateur à choisir' });
    expect(page.browserTag(b({ state: 'absent', blocked: true }), null)).toMatchObject({ level: 'ask', text: 'extension non connectée' });
    expect(page.browserTag(b({ state: 'timeout', blocked: true }), null)).toMatchObject({ level: 'ask', text: 'Chrome ne répond pas' });
    expect(page.browserTag(b({ state: 'absent', blocked: false }), null)).toBeNull();
    expect(page.browserTag(b(), null)).toBeNull();
    expect(page.browserTag(undefined, null)).toBeNull();
  });

  test('pastille rouge : elle pilote un navigateur alors que le Chrome du poste était fermé', () => {
    const off = { kind: 'chrome', state: 'off', since: T0 - 60 * SEC };
    expect(page.browserTag(b(), off)).toMatchObject({ level: 'waiting', text: 'pilote un autre poste' });
    expect(page.browserTag(b(), off)!.tip).toContain('un autre poste connecté au même compte');
    expect(page.browserTag(b({ at: T0 - 120 * SEC }), off)).toBeNull();            // elle pilotait avant la fermeture : rien à dire
    expect(page.browserTag(b(), { kind: 'chrome', state: 'ok', since: T0 - 60 * SEC })).toBeNull();
    expect(page.browserTag(b(), { kind: 'chrome', state: 'unsupported', since: null })).toBeNull();
    expect(page.browserTag(b({ at: null }), off)).toBeNull();
  });

  const HERE = { machine: '', id: DEVICE, name: 'Ici' }, PORTABLE = { machine: 'portable', id: OTHER, name: 'Là-bas' };
  test('sur quel poste : le navigateur apparié au poste de la session, pris d’office', () => {
    expect(page.browserPlace(b(), '', [HERE, PORTABLE])).toMatchObject({ id: DEVICE, sure: false, owners: [''], level: '', text: 'apparié à ce poste-ci' });
    expect(page.browserPlace(b(), 'portable', [HERE, PORTABLE])).toMatchObject({ id: OTHER, sure: false, level: '', text: 'apparié à portable' });
    expect(page.browserPlace(b(), undefined, [HERE])!.tip).toContain('elle prend celui auquel Claude Code de son poste est apparié');
    // rien à rapprocher : pas d'appariement connu pour son poste, session arrêtée, pas de session
    expect(page.browserPlace(b(), 'portable', [HERE])).toBeNull();
    expect(page.browserPlace(b({ state: 'absent' }), '', [HERE])).toBeNull();
    expect(page.browserPlace(undefined, '', [HERE])).toBeNull();
    expect(page.browserPlace(b(), '', null)).toBeNull();
  });
  test('sur quel poste : elle a choisi le navigateur d’un autre poste — rouge', () => {
    const p = page.browserPlace(b({ deviceId: OTHER }), '', [HERE, PORTABLE])!;
    expect(p).toMatchObject({ id: OTHER, sure: true, owners: ['portable'], level: 'waiting', text: 'navigateur de portable' });
    expect(page.browserTag(b({ deviceId: OTHER }), null, p)).toMatchObject({ level: 'waiting', text: 'navigateur de portable' });
    expect(page.browserPlace(b({ deviceId: DEVICE }), 'portable', [HERE, PORTABLE])).toMatchObject({ level: 'waiting', text: 'navigateur de ce poste-ci' });
    // choisi, et c'est bien le sien ; choisi, et aucun poste relié ne le connaît
    expect(page.browserPlace(b({ deviceId: DEVICE }), '', [HERE, PORTABLE])).toMatchObject({ sure: true, level: '', text: 'apparié à ce poste-ci' });
    const unknown = page.browserPlace(b({ deviceId: '77777777-2222-3333-4444-555555555555' }), '', [HERE, PORTABLE])!;
    expect(unknown).toMatchObject({ owners: [], level: '', text: 'navigateur d’un poste inconnu' });
    expect(page.browserTag(b(), null, unknown)).toBeNull();
  });
  test('deux postes appariés au même navigateur : dit, sans pastille sur chaque session', () => {
    const twin = [HERE, { machine: 'portable', id: DEVICE, name: 'Ici' }, { machine: 'fixe', id: OTHER, name: '' }];
    const p = page.browserPlace(b(), '', twin)!;
    expect(p).toMatchObject({ level: 'ask', owners: ['', 'portable'], text: 'même navigateur que portable' });
    expect(p.tip).toContain('l’un des deux pilote le Chrome de l’autre');
    expect(page.browserPlace(b(), 'portable', twin)).toMatchObject({ level: 'ask', text: 'même navigateur que ce poste-ci' });
    expect(page.browserTag(b(), null, p)).toBeNull();
    expect(page.browserClash(twin)).toEqual(['portable']);
    expect(page.browserClash([HERE, PORTABLE])).toEqual([]);
    expect(page.browserClash([PORTABLE])).toEqual([]);
    expect(page.browserClash(null)).toEqual([]);
  });
  test('option d’un dialogue qui cite l’identifiant d’un navigateur : le poste apparié', () => {
    expect(page.browserOptionNote('Browser 1 (' + DEVICE.toUpperCase() + ')', [HERE, PORTABLE])).toBe('🖧 ce poste-ci');
    expect(page.browserOptionNote('Browser 2 (' + OTHER + ')', [HERE, PORTABLE])).toBe('🖧 portable');
    expect(page.browserOptionNote('Browser 3 (77777777-2222-3333-4444-555555555555)', [HERE, PORTABLE])).toBe('');
    expect(page.browserOptionNote('Oui', [HERE])).toBe('');
    expect(page.browserOptionNote(undefined, null)).toBe('');
  });
});
