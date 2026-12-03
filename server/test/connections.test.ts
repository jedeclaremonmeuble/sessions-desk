// Module « connections » : réglage, lecture d'une vérification (résultat injecté, rien n'est lancé), rythme des
// vérifications, signalement d'une connexion perdue, relecture à chaud — puis une vraie commande, lancée sans shell.
import { describe, expect, test } from 'vitest';
import { ConnectionsProbe, MAX_CONNECTIONS, parseConnections, readAccount, readCheck, wrongAccount, type CheckResult, type CheckRunner, type ConnectionDef } from '../src/connections.ts';
import { bridgeUp, chromeProbe, pairedBrowser, readChrome, type ChromeSeen } from '../src/probe-chrome.ts';
import { Actions } from '../src/actions.ts';
import { PROTECTED } from '../src/config-edit.ts';
import { applySettings, RESTART_KEYS } from '../src/config.ts';

const NOW = Date.UTC(2026, 10, 20, 14, 0), MIN = 60_000;
const res = (o: Partial<CheckResult> = {}): CheckResult => ({ code: 0, missing: false, timeout: false, stdout: '', stderr: '', ...o });
const def = (o: Partial<ConnectionDef> = {}): ConnectionDef => ({ id: 'nuage', label: 'Nuage', icon: '☁', check: ['nuage', 'account', 'show'], login: 'nuage login', everyMinutes: 10, ...o });

describe('réglage', () => {
  test('une entrée : identifiant, commande, et le reste par défaut', () => {
    expect(parseConnections([{ id: 'nuage', check: ['nuage', 'account', 'show'] }])).toEqual([{ id: 'nuage', label: 'nuage', icon: '', check: ['nuage', 'account', 'show'], login: '', everyMinutes: 10 }]);
    expect(parseConnections([{ id: 'nuage', label: ' Nuage\nde test ', icon: '☁', check: ['cmd', '/c', 'nuage'], login: 'nuage login', everyMinutes: 30 }]))
      .toEqual([{ id: 'nuage', label: 'Nuage de test', icon: '☁', check: ['cmd', '/c', 'nuage'], login: 'nuage login', everyMinutes: 30 }]);
  });
  test('entrée mal décrite ou en double : ignorée, sans éteindre les autres', () => {
    const bad = [{ id: 'Nuage', check: ['x'] }, { id: 'a', check: 'nuage account show' }, { id: 'b', check: [] }, { id: 'c', check: ['x\ny'] }, { check: ['x'] }, 'nuage', null];
    expect(parseConnections([...bad, { id: 'ok', check: ['x'] }, { id: 'ok', check: ['y'] }]).map((c) => c.check)).toEqual([['x']]);
    expect(parseConnections({ id: 'ok', check: ['x'] })).toEqual([]);
    expect(parseConnections([{ id: 'ok', check: ['x'], everyMinutes: 0 }])[0]!.everyMinutes).toBe(10);
    expect(parseConnections(Array.from({ length: 20 }, (_, i) => ({ id: `c${i}`, check: ['x'] })))).toHaveLength(MAX_CONNECTIONS);
  });
  test('lance un programme : protégé de l’éditeur de la page ; relu à chaud, sans redémarrage', () => {
    expect(PROTECTED).toContain('modules.connections');
    expect(RESTART_KEYS).not.toContain('modules.connections');
    const cfg = { modules: { connections: [] }, pinned: {}, bootKeys: {} } as never as Parameters<typeof applySettings>[0];
    const list = [def()];
    applySettings(cfg, { error: null, warnings: [], ui: {}, modules: { tickets: null, team: null, events: [], connections: list }, delays: {}, peers: [] } as never);
    expect(cfg.modules.connections).toBe(list);
  });
});

describe('sonde intégrée « chrome »', () => {
  test('réglage : `probe` à la place de `check`, jamais les deux ; une sonde inconnue est ignorée', () => {
    expect(parseConnections([{ id: 'chrome', label: 'Chrome', icon: '🌐', probe: 'chrome', login: 'ignorée' }]))
      .toEqual([{ id: 'chrome', label: 'Chrome', icon: '🌐', check: [], login: '', everyMinutes: 1, probe: 'chrome' }]);
    expect(parseConnections([{ id: 'chrome', probe: 'chrome', everyMinutes: 5 }])[0]!.everyMinutes).toBe(5);
    expect(parseConnections([{ id: 'a', probe: 'chrome', check: ['x'] }, { id: 'b', probe: 'autre' }, { id: 'c', probe: null }, { id: 'd', check: ['x'] }]).map((c) => c.id)).toEqual(['d']);
  });
  test('le tube de l’extension : celui de l’utilisateur, sans égard à la casse', () => {
    const pipes = ['autre', 'claude-mcp-browser-bridge-Alex', 'claude-mcp-browser-bridge-sam-2'];
    expect(bridgeUp(pipes, 'alex')).toBe(true);
    expect(bridgeUp(pipes, 'sam')).toBe(false);
    expect(bridgeUp(pipes, '')).toBe(false);
    expect(bridgeUp([], 'alex')).toBe(false);
  });
  test('le navigateur apparié, lu dans .claude.json ; rien quand il n’y en a pas', () => {
    expect(pairedBrowser({ chromeExtension: { pairedDeviceId: 'x', pairedDeviceName: ' Navigateur\nde test ' } })).toBe('Navigateur de test');
    for (const v of [undefined, null, 'x', {}, { chromeExtension: 'x' }, { chromeExtension: { pairedDeviceName: 4 } }]) expect(pairedBrowser(v)).toBe('');
  });
  test('ce que la sonde a vu → l’état', () => {
    expect(readChrome({ running: true, name: 'N' })).toEqual({ state: 'ok', detail: 'N' });
    expect(readChrome({ running: false, name: 'N' })).toEqual({ state: 'off', detail: 'N' });
    expect(readChrome({ running: null, name: 'N' })).toEqual({ state: 'unsupported', detail: '' });
  });
  test('la sonde réelle répond sans rien lancer : un booléen sous Windows, « non pris en charge » ailleurs', async () => {
    const seen = await chromeProbe(() => ({ chromeExtension: { pairedDeviceName: 'Navigateur de test' } }))();
    if (process.platform === 'win32') expect(seen).toEqual({ running: expect.any(Boolean), name: 'Navigateur de test' });
    else expect(seen).toEqual({ running: null, name: '' });
  });
});

describe('lecture d’une vérification', () => {
  test('code 0 : connecté, la première ligne de la sortie', () => {
    expect(readCheck(res({ stdout: '\r\n  alex@example.com \r\nautre ligne\r\n' }))).toEqual({ state: 'ok', detail: 'alex@example.com' });
    expect(readCheck(res())).toEqual({ state: 'ok', detail: '' });
  });
  test('autre code : à reconnecter, la dernière ligne de la sortie d’erreur, sans identifiant d’adresse', () => {
    expect(readCheck(res({ code: 1, stderr: 'WARNING: bavardage\nERROR: run the login command\n' }))).toEqual({ state: 'down', detail: 'ERROR: run the login command' });
    expect(readCheck(res({ code: 4 }))).toEqual({ state: 'down', detail: 'exit 4' });
    expect(readCheck(res({ code: 1, stderr: 'refused by https://alex:secret@depot.example.com/x?token=abc' }))!.detail).toBe('refused by https://depot.example.com/x');
  });
  test('programme introuvable : dit comme tel ; délai dépassé : pas de réponse', () => {
    expect(readCheck(res({ code: null, missing: true, stderr: 'ENOENT' }))).toEqual({ state: 'missing', detail: 'ENOENT' });
    expect(readCheck(res({ code: null, timeout: true }))).toBeNull();
  });
  test('expression `account` : le compte connecté, lu dans la sortie standard puis d’erreur, son premier groupe', () => {
    const gh = 'hote.example.com\n  ✓ Logged in to hote.example.com account alex-admin (keyring)\n  - Active account: true\n';
    expect(readCheck(res({ stdout: gh }), String.raw`account (\S+)`)).toEqual({ state: 'ok', detail: 'hote.example.com', account: 'alex-admin' });
    expect(readCheck(res({ stderr: gh }), String.raw`account (\S+)`)!.account).toBe('alex-admin');
    expect(readCheck(res({ stdout: 'alex-admin@example.com\n' }), String.raw`^([^@\s]+)`)!.account).toBe('alex-admin');
    expect(readCheck(res({ stdout: 'alex@example.com\n' }), 'alex')!.account).toBe('alex');            // sans groupe : ce qu'elle trouve
    expect(readCheck(res({ stdout: 'rien\n' }), String.raw`account (\S+)`)!.account).toBe('');         // rien trouvé
    expect(readCheck(res({ code: 1, stdout: gh }), String.raw`account (\S+)`)).toEqual({ state: 'down', detail: 'exit 1' });   // jamais lu sur un échec
    expect(readAccount({ stdout: 'x', stderr: '' }, '(')).toBe('');
  });
  test('expression `account` au réglage : gardée si elle se compile, ignorée sinon sans écarter l’entrée', () => {
    expect(parseConnections([{ id: 'a', check: ['x'], account: String.raw`account (\S+)` }])[0]!.account).toBe(String.raw`account (\S+)`);
    for (const account of ['(', '', 4, 'x'.repeat(201)]) expect(parseConnections([{ id: 'a', check: ['x'], account }])).toEqual([{ id: 'a', label: 'a', icon: '', check: ['x'], login: '', everyMinutes: 10 }]);
    expect(parseConnections([{ id: 'c', probe: 'chrome', account: 'x' }])[0]).not.toHaveProperty('account');
  });
  test('compte attendu : gardé avec une expression `account`, ignoré sans ; passé tel quel à la page', () => {
    expect(parseConnections([{ id: 'a', check: ['x'], account: 'y', expectAccount: ' alex-admin ' }])[0]!.expectAccount).toBe('alex-admin');
    expect(parseConnections([{ id: 'a', check: ['x'], expectAccount: 'alex-admin' }])[0]).not.toHaveProperty('expectAccount');
    expect(parseConnections([{ id: 'a', check: ['x'], account: 'y', expectAccount: 4 }])[0]).not.toHaveProperty('expectAccount');
    const p = new ConnectionsProbe(() => undefined, async () => res());
    expect(p.view([def({ account: 'y', expectAccount: 'alex-admin' })]).list[0]).toMatchObject({ account: '', expectAccount: 'alex-admin' });
    expect(p.view([def()]).list[0]).not.toHaveProperty('expectAccount');
  });
  test('le compte suit la vérification : montré quand elle réussit, effacé quand elle échoue', async () => {
    let out: CheckResult = res({ stdout: 'alex-admin@example.com\n' });
    const p = new ConnectionsProbe(() => undefined, async () => out), d = def({ account: String.raw`^([^@\s]+)` });
    await p.pass([d], NOW, () => NOW);
    expect(p.view([d]).list[0]).toMatchObject({ state: 'ok', account: 'alex-admin' });
    out = res({ code: 1, stderr: 'expired' });
    await p.pass([d], NOW + MIN, () => NOW + MIN);
    expect(p.view([d]).list[0]).toMatchObject({ state: 'down', account: '' });
    expect(p.view([def()]).list[0]).not.toHaveProperty('account');
  });
});

describe('sonde', () => {
  const probe = (answers: () => CheckResult, lost: string[] = []) => {
    const ran: string[] = [];
    const p = new ConnectionsProbe((d, detail) => lost.push(`${d.id}: ${detail}`), async (c) => { ran.push(c.join(' ')); return answers(); });
    return { p, ran };
  };

  test('jamais vérifié, puis l’état, daté ; `since` ne bouge que quand l’état change', async () => {
    let r = res({ stdout: 'alex@example.com' }); const { p } = probe(() => r);
    expect(p.view([def()]).list).toEqual([{ id: 'nuage', label: 'Nuage', icon: '☁', login: 'nuage login', state: null, detail: '', at: null, since: null, error: false }]);
    await p.pass([def()], NOW, () => NOW + 1);
    expect(p.view([def()]).list[0]).toMatchObject({ state: 'ok', detail: 'alex@example.com', at: NOW + 1, since: NOW + 1, error: false });
    await p.pass([def()], NOW + 10 * MIN, () => NOW + 10 * MIN);
    expect(p.view([def()]).list[0]).toMatchObject({ state: 'ok', at: NOW + 10 * MIN, since: NOW + 1 });
    r = res({ code: 1, stderr: 'expired' }); await p.pass([def()], NOW + 20 * MIN, () => NOW + 20 * MIN);
    expect(p.view([def()]).list[0]).toMatchObject({ state: 'down', detail: 'expired', at: NOW + 20 * MIN, since: NOW + 20 * MIN });
  });

  test('connexion perdue : signalée une fois, pas pour un outil déjà déconnecté à la première vérification', async () => {
    const lost: string[] = []; let r = res({ code: 1, stderr: 'expired' }); const { p } = probe(() => r, lost);
    await p.pass([def()], NOW); expect(lost).toEqual([]);                       // déconnecté dès le départ : la case suffit
    r = res(); await p.pass([def()], NOW + MIN);
    r = res({ code: 1, stderr: 'expired' }); await p.pass([def()], NOW + 2 * MIN); await p.pass([def()], NOW + 3 * MIN);
    expect(lost).toEqual(['nuage: expired']);
    r = res({ code: null, missing: true }); await p.pass([def()], NOW + 4 * MIN);
    expect(lost).toHaveLength(1);                                                // une commande introuvable n'est pas une connexion perdue
  });

  test('autre compte que l’attendu : signalé quand il remplace le bon ou arrive à la reconnexion, une fois ; pas au démarrage', async () => {
    const seen: string[] = []; let who = 'perso';
    const out = () => (who ? res({ stdout: who + '@example.com\n' }) : res({ code: 1, stderr: 'expired' }));
    const p = new ConnectionsProbe((d, detail, why) => seen.push(`${why}: ${detail}`), async () => out());
    const d = def({ account: '^([^@]+)', expectAccount: 'Alex-Admin' });
    await p.pass([d], NOW); expect(seen).toEqual([]);                             // mauvais compte dès le départ : la case suffit
    who = 'alex-admin'; await p.pass([d], NOW + MIN); expect(seen).toEqual([]);  // le bon, sans égard à la casse
    who = 'perso'; await p.pass([d], NOW + 2 * MIN); await p.pass([d], NOW + 3 * MIN);
    expect(seen).toEqual(['account: perso']);                                    // une fois, pas à chaque vérification
    who = ''; await p.pass([d], NOW + 4 * MIN);                                   // déconnecté depuis un mauvais compte
    who = 'autre'; await p.pass([d], NOW + 5 * MIN);                              // reconnecté sous un autre compte
    expect(seen).toEqual(['account: perso', 'lost: expired', 'account: autre']);
    expect(wrongAccount('ok', 'x', undefined)).toBe(false);
    expect(wrongAccount('ok', '', 'x')).toBe(true);
    expect(wrongAccount('down', 'y', 'x')).toBe(false);
  });

  test('vérification sans réponse : l’état d’avant reste, marqué ; la suivante l’efface', async () => {
    let r = res({ stdout: 'alex@example.com' }); const lost: string[] = []; const { p } = probe(() => r, lost);
    await p.pass([def()], NOW, () => NOW);
    r = res({ code: null, timeout: true }); await p.pass([def()], NOW + 10 * MIN, () => NOW + 10 * MIN);
    expect(p.view([def()]).list[0]).toMatchObject({ state: 'ok', detail: 'alex@example.com', at: NOW, error: true });
    r = res(); await p.pass([def()], NOW + 11 * MIN, () => NOW + 11 * MIN);
    expect(p.view([def()]).list[0]).toMatchObject({ state: 'ok', at: NOW + 11 * MIN, error: false });
    expect(lost).toEqual([]);
  });

  test('rythme : une vérification par période tant que c’est connecté, une par minute sinon', async () => {
    let r = res(); const { p } = probe(() => r); const defs = [def()];
    expect(p.due(defs, NOW)).toHaveLength(1);                                    // jamais vérifié : tout de suite
    await p.pass(defs, NOW);
    expect(p.due(defs, NOW + 9 * MIN)).toHaveLength(0);
    expect(p.due(defs, NOW + 10 * MIN)).toHaveLength(1);
    r = res({ code: 1 }); await p.pass(defs, NOW + 10 * MIN);
    expect(p.due(defs, NOW + 10 * MIN + 59_000)).toHaveLength(0);
    expect(p.due(defs, NOW + 11 * MIN)).toHaveLength(1);                         // déconnecté : on guette la reconnexion
  });

  test('rythme : connecté sous un autre compte que l’attendu, une vérification par minute jusqu’au bon compte', async () => {
    let r = res({ stdout: 'sam@example.com\n' }); const { p } = probe(() => r);
    const defs = [def({ account: '^([^@\\s]+)', expectAccount: 'alex' })];
    await p.pass(defs, NOW);
    expect(p.due(defs, NOW + 59_000)).toHaveLength(0);
    expect(p.due(defs, NOW + MIN)).toHaveLength(1);                              // mauvais compte : on guette le bon
    r = res({ stdout: '' }); await p.pass(defs, NOW + MIN);
    expect(p.due(defs, NOW + 2 * MIN)).toHaveLength(1);                          // aucun compte lu : pareil
    r = res({ stdout: 'alex@example.com\n' }); await p.pass(defs, NOW + 2 * MIN);
    expect(p.due(defs, NOW + 11 * MIN)).toHaveLength(0);                         // le bon compte : retour à la période
    expect(p.due(defs, NOW + 12 * MIN)).toHaveLength(1);
  });

  test('jamais deux passes à la fois ; chaque outil à son tour', async () => {
    let release = (): void => {}; const ran: string[] = [];
    const slow: CheckRunner = (c) => new Promise((ok) => { ran.push(c[0]!); release = () => ok(res()); });
    const p = new ConnectionsProbe(() => undefined, slow); const defs = [def(), def({ id: 'depot', check: ['depot', 'auth', 'status'] })];
    p.maybeRun(defs, NOW); p.maybeRun(defs, NOW + 5 * MIN);
    expect(ran).toEqual(['nuage']);
    release(); await new Promise((r) => setTimeout(r, 5));
    expect(ran).toEqual(['nuage', 'depot']);
    release(); await new Promise((r) => setTimeout(r, 5));
    p.maybeRun(defs, NOW + MIN); expect(ran).toHaveLength(2);                    // tous deux connectés : rien avant la période
  });

  test('sonde « chrome » : extension lancée, fermée, système non pris en charge — jamais de signalement', async () => {
    const chrome = parseConnections([{ id: 'chrome', label: 'Chrome', probe: 'chrome' }]);
    let seen: ChromeSeen = { running: true, name: 'Navigateur de test' }; const lost: string[] = [], ran: string[] = [];
    const p = new ConnectionsProbe((d) => lost.push(d.id), async (c) => { ran.push(c.join(' ')); return res(); }, { chrome: async () => readChrome(seen) });
    expect(p.view(chrome).list[0]).toMatchObject({ id: 'chrome', kind: 'chrome', login: '', state: null });
    await p.pass(chrome, NOW, () => NOW);
    expect(p.view(chrome).list[0]).toMatchObject({ state: 'ok', detail: 'Navigateur de test', at: NOW, since: NOW });
    expect(p.due(chrome, NOW + 59_000)).toHaveLength(0);
    expect(p.due(chrome, NOW + MIN)).toHaveLength(1);                            // une fois par minute, lancée ou non
    seen = { running: false, name: 'Navigateur de test' }; await p.pass(chrome, NOW + MIN, () => NOW + MIN);
    expect(p.view(chrome).list[0]).toMatchObject({ state: 'off', since: NOW + MIN });
    seen = { running: null, name: '' }; await p.pass(chrome, NOW + 2 * MIN, () => NOW + 2 * MIN);
    expect(p.view(chrome).list[0]).toMatchObject({ state: 'unsupported', detail: '' });
    expect(lost).toEqual([]);                                                    // Chrome fermé n'est pas une connexion perdue
    expect(ran).toEqual([]);                                                     // aucune commande lancée pour cette sonde
    expect(p.view([def()]).list[0]).not.toHaveProperty('kind');
  });

  test('sonde « chrome » sans réponse : l’état d’avant reste, marqué', async () => {
    const chrome = parseConnections([{ id: 'chrome', probe: 'chrome' }]); let fail = false;
    const p = new ConnectionsProbe(() => undefined, async () => res(), { chrome: async () => { if (fail) throw new Error('illisible'); return readChrome({ running: true, name: '' }); } });
    await p.pass(chrome, NOW, () => NOW); fail = true; await p.pass(chrome, NOW + MIN, () => NOW + MIN);
    expect(p.view(chrome).list[0]).toMatchObject({ state: 'ok', at: NOW, error: true });
  });

  test('configuration relue : une commande changée repart de zéro, une entrée retirée est oubliée', async () => {
    const { p, ran } = probe(() => res({ stdout: 'alex@example.com' }));
    await p.pass([def()], NOW);
    const changed = def({ check: ['nuage', 'token'] });
    expect(p.view([changed]).list[0]).toMatchObject({ state: null, at: null });
    p.maybeRun([changed], NOW + MIN); await new Promise((r) => setTimeout(r, 5));
    expect(ran).toEqual(['nuage account show', 'nuage token']);
    p.maybeRun([], NOW + 2 * MIN);
    expect(p.view([]).list).toEqual([]);
    expect(p.view([changed]).list[0]!.state).toBeNull();
  });
});

describe('terminal sur la commande de connexion', () => {
  const make = (home: string) => {
    const calls: Array<[string, unknown]> = [];
    const d = { cfg: { home, claudeArgs: '' }, sf: (n: string) => n, driver: { call: async (op: string, args: unknown) => { calls.push([op, args]); return 0; } } };
    const a = new Actions(d as never); a.posix = false;
    return { a, calls };
  };
  test('un onglet dans le dossier personnel, la commande passée encodée (rien à échapper)', async () => {
    const { a, calls } = make('C:\\Users\\alex');
    expect(await a.openCommand('nuage login --tenant "exemple"')).toBeNull();
    const b64 = Buffer.from('nuage login --tenant "exemple"', 'utf16le').toString('base64');
    expect(calls).toEqual([['wt', { args: `-w 0 nt -d "C:\\Users\\alex" pwsh -NoExit -EncodedCommand ${b64}` }]]);
  });
  test('dossier personnel qui couperait la ligne de commande : refusé, rien ne part', async () => {
    const { a, calls } = make('C:\\Users\\a;b');
    expect(await a.openCommand('nuage login')).toContain(';');
    expect(calls).toEqual([]);
  });
});

describe('vraie commande, sans shell', () => {
  const real = async (check: string[]) => { const p = new ConnectionsProbe(); await p.pass([def({ check })], NOW); return p.view([def({ check })]).list[0]!; };
  test('code de sortie et sorties lus ; programme absent', async () => {
    expect(await real([process.execPath, '-e', 'console.log("alex@example.com")'])).toMatchObject({ state: 'ok', detail: 'alex@example.com' });
    expect(await real([process.execPath, '-e', 'console.error("ERROR: run the login command"); process.exit(3)'])).toMatchObject({ state: 'down', detail: 'ERROR: run the login command' });
    expect(await real(['sd-programme-qui-n-existe-pas'])).toMatchObject({ state: 'missing', detail: 'ENOENT' });
  });
});
