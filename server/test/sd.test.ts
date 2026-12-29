// Commande des sessions (src/sd.ts) : ligne de commande, choix de la session, message marqué, dernière réponse,
// attente — et l'installation de la skill (scripts/install-skill.ts) dans un dossier jetable.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { closeResult, closeVerdict, detachVerdict, allSessions, firstPrompt, lastReply, NO_OPEN, parseArgs, peersPending, pick, pickClosed, routeOf, row, splitRef, SESSION_MARK, stateOf, taskName, waitFor, waitListed, waitMany, waitOpen, wrap, type Sess } from '../src/sd.ts';
import { FROM_SESSION_MARK, isFromSession, isRelance } from '../src/quiet.ts';
import { FILES, installSkill, uninstallSkill } from '../scripts/install-skill.ts';

const s = (pid: number, id: string, title: string, status = 'idle', more: Partial<Sess> = {}): Sess => ({ pid, sessionId: id, title, status, cwd: 'C:\\code\\depot', ...more });
const A = s(101, 'aaaa1111-0000-4000-8000-000000000001', 'Refonte du panier'), B = s(102, 'bbbb2222-0000-4000-8000-000000000002', 'Tests du panier', 'busy'),
  C = s(103, 'cccc3333-0000-4000-8000-000000000003', 'Notes de version', 'waiting'), H = s(104, 'dddd4444-0000-4000-8000-000000000004', 'Passe planifiée', 'busy', { headless: true });
const ALL = [A, B, C, H];

describe('session fermée', () => {
  const closed = [s(0, 'eeee5555-0000-4000-8000-000000000005', 'Refonte du panier, lot 1'), s(0, 'ffff6666-0000-4000-8000-000000000006', 'Refonte du panier, lot 2'), s(0, 'abcd7777-0000-4000-8000-000000000007', 'Export des commandes')];
  test('--reopen : avec send ou ask seulement, où qu’il soit écrit', () => {
    expect(parseArgs(['send', 'aaaa', 'bonjour'])).toMatchObject({ reopen: false });
    expect(parseArgs(['send', 'aaaa', 'bonjour', '--reopen'])).toMatchObject({ reopen: true, text: 'bonjour' });
    expect(parseArgs(['ask', '--reopen', 'aaaa', 'où en es-tu ?'])).toMatchObject({ reopen: true, target: 'aaaa', text: 'où en es-tu ?' });
    for (const bad of [['read', 'aaaa', '--reopen'], ['wait', 'aaaa', '--reopen'], ['list', '--reopen']]) expect(typeof parseArgs(bad), bad.join(' ')).toBe('string');
  });
  test('cherchée seulement quand aucune session ouverte ne correspond', () => {
    expect(String(pick(ALL, 'export', null)).startsWith(NO_OPEN)).toBe(true);
    expect(String(pick(ALL, 'panier', null)).startsWith(NO_OPEN)).toBe(false);   // deux ouvertes : ambigu, pas « aucune »
  });
  test('par le début de l’identifiant ou un morceau du titre ; sans pid, dite fermée', () => {
    expect(pickClosed(closed, 'abcd')).toMatchObject({ sessionId: closed[2]!.sessionId, pid: 0, status: 'closed' });
    expect(pickClosed(closed, 'EXPORT')).toMatchObject({ sessionId: closed[2]!.sessionId });
    expect(pickClosed(closed, 'facturation')).toBeNull();
    expect(pickClosed(closed, '0')).toBeNull();   // un pid ne désigne pas une session fermée
  });
  test('plusieurs fermées : refus qui les nomme', () => {
    const r = pickClosed(closed, 'refonte');
    expect(r).toContain('2 closed sessions'); expect(r).toContain('eeee5555'); expect(r).toContain('ffff6666');
  });
  test('rouverte : prête une fois listée et au repos sans interruption', async () => {
    let t = 0; const now = () => t, sleep = async (ms: number) => { t += ms; };
    // Pas encore listée, puis au repos, un sursaut d'activité (elle recharge sa conversation), puis au repos pour de bon.
    const seq: (Sess | null)[] = [null, null, s(201, 'abcd7777-0000-4000-8000-000000000007', 'Export', 'idle'), s(201, 'abcd7777-0000-4000-8000-000000000007', 'Export', 'busy')];
    const idle = s(201, 'abcd7777-0000-4000-8000-000000000007', 'Export', 'idle');
    let i = 0;
    const r = await waitOpen(async () => (i < seq.length ? seq[i++]! : idle), { timeoutMs: 60_000, settleMs: 3000, everyMs: 1000 }, sleep, now);
    expect(r).toEqual({ end: 'ready', session: idle });
    expect(t).toBe(7000);   // 4 s avant le vrai repos, puis 3 s de repos continu
  });
  test('rouverte mais jamais prête : délai dépassé, avec le dernier état vu', async () => {
    let t = 0; const now = () => t, sleep = async (ms: number) => { t += ms; };
    expect(await waitOpen(async () => null, { timeoutMs: 5000, everyMs: 1000 }, sleep, now)).toEqual({ end: 'timeout', state: null });
    t = 0;
    expect(await waitOpen(async () => s(201, 'x', 'Export', 'waiting'), { timeoutMs: 5000, everyMs: 1000 }, sleep, now)).toEqual({ end: 'timeout', state: 'blocked' });
  });
});

describe('ligne de commande', () => {
  test('commandes, options, port par défaut et SD_PORT', () => {
    expect(parseArgs(['list'])).toMatchObject({ cmd: 'list', port: 8765, timeout: 600 });
    expect(parseArgs(['list'], { SD_PORT: '8881' })).toMatchObject({ port: 8881 });
    expect(parseArgs(['read', 'aaaa', '--screen', '--json'])).toMatchObject({ cmd: 'read', target: 'aaaa', screen: true, json: true });
    expect(parseArgs(['wait', '101', '--until', 'blocked', '--timeout', '30'])).toMatchObject({ cmd: 'wait', target: '101', until: 'blocked', timeout: 30 });
    expect(parseArgs([])).toMatchObject({ cmd: 'help' }); expect(parseArgs(['send', '--help'])).toMatchObject({ cmd: 'help' });
  });
  test('le message : tout ce qui suit la session, tirets compris ; les options restent des options', () => {
    expect(parseArgs(['ask', 'aaaa', 'est-ce', 'mergé', '?', '--timeout', '60'])).toMatchObject({ cmd: 'ask', text: 'est-ce mergé ?', timeout: 60 });
    expect(parseArgs(['send', 'aaaa', 'lance', '--force', 'si', 'besoin'])).toMatchObject({ text: 'lance --force si besoin' });
    expect(parseArgs(['send', 'aaaa', '--', '--until', 'x'])).toMatchObject({ text: '--until x', until: 'any' });
  });
  test('wait : une ou plusieurs sessions, --all où qu’il soit', () => {
    expect(parseArgs(['wait', 'aaaa'])).toMatchObject({ cmd: 'wait', target: 'aaaa', targets: ['aaaa'], all: false });
    expect(parseArgs(['wait', 'aaaa', 'bbbb', 'cccc', '--all', '--timeout', '30'])).toMatchObject({ targets: ['aaaa', 'bbbb', 'cccc'], all: true, timeout: 30 });
    expect(parseArgs(['wait', '--all', 'aaaa', 'bbbb'])).toMatchObject({ targets: ['aaaa', 'bbbb'], all: true });
  });
  test('mal écrite : un texte qui dit quoi', () => {
    for (const bad of [['envoie', 'x'], ['send'], ['send', 'aaaa'], ['read', 'aaaa', 'trop'], ['read', 'aaaa', '--all'], ['send', 'aaaa', 'x', '--all'], ['list', 'x'], ['wait', 'a', '--until', 'fini'], ['wait', 'a', '--timeout', '0'], ['wait', 'a', '--timeout'], ['--inconnu', 'list'], ['list', '--port', '99999']])
      expect(typeof parseArgs(bad), bad.join(' ')).toBe('string');
  });
});

describe('session neuve', () => {
  test('new : un dossier, puis le message ; --branch et --model avec new seulement', () => {
    expect(parseArgs(['new', '.', 'relis', 'la', 'PR', '--model', 'opus'])).toMatchObject({ cmd: 'new', target: '.', text: 'relis la PR', model: 'opus', branch: '' });
    expect(parseArgs(['new', '--branch', 'feat/panier', 'C:\code\depot', 'corrige', '--force'])).toMatchObject({ cmd: 'new', target: 'C:\code\depot', branch: 'feat/panier', text: 'corrige --force' });
    for (const bad of [['new'], ['new', '.'], ['new', '.', 'x', '--branch'], ['send', 'aaaa', 'x', '--branch', 'b'], ['list', '--model', 'opus'], ['new', '.', 'x', '--reopen']])
      expect(typeof parseArgs(bad), bad.join(' ')).toBe('string');
  });
  test('lancée : rendue dès qu’elle est listée ; jamais listée : rien au bout du délai', async () => {
    let t = 0; const now = () => t, sleep = async (ms: number) => { t += ms; };
    let i = 0;
    expect(await waitListed(async () => (++i < 4 ? null : A), { timeoutMs: 60_000, everyMs: 1000 }, sleep, now)).toBe(A);
    expect(t).toBe(3000);
    t = 0;
    expect(await waitListed(async () => null, { timeoutMs: 5000, everyMs: 1000 }, sleep, now)).toBeNull();
    expect(t).toBe(5000);
  });
  test('son premier message est marqué comme tout message d’une session', () => {
    expect(isFromSession(wrap(A, 'relis la PR 12'))).toBe(true);
  });
});

describe('session neuve en mode plan (--plan)', () => {
  test('l’option, avec new seulement', () => {
    expect(parseArgs(['new', '.', 'propose', 'un', 'plan', '--plan'])).toMatchObject({ cmd: 'new', plan: true, text: 'propose un plan' });
    expect(parseArgs(['new', '.', 'sans', 'plan'])).toMatchObject({ plan: false });
    expect(parseArgs(['send', 'aaaa', 'x', '--plan'])).toMatch(/--plan/);
  });
  test('le premier message part derrière /plan, devant la marque ; sans l’option, la marque d’abord', () => {
    const plain = firstPrompt(null, 'relis la PR\net propose', false);
    expect(plain).toBe(wrap(null, 'relis la PR\net propose'));
    expect(firstPrompt(null, 'relis la PR\net propose', true)).toBe('/plan ' + plain);
  });
});

describe('nom d’une session lancée', () => {
  test('--name avec new seulement', () => {
    expect(parseArgs(['new', '.', 'relis', 'la', 'PR', '--name', 'Relecture PR 12'])).toMatchObject({ cmd: 'new', name: 'Relecture PR 12', text: 'relis la PR' });
    for (const bad of [['send', 'aaaa', '--name', 'x', 'salut'], ['new', '.', 'x', '--name']]) expect(typeof parseArgs(bad), bad.join(' ')).toBe('string');
  });
  test('sans --name : la première phrase de la tâche, ou son début coupé à un mot', () => {
    expect(taskName('Relis la PR 12 du dépôt. Liste ce qui bloque le merge.')).toBe('Relis la PR 12 du dépôt');
    expect(taskName('  Purge   les worktrees\nlivrés  ')).toBe('Purge les worktrees livrés');
    expect(taskName('Relecture seule, ne modifie aucun fichier, ne pousse rien et ne commente pas sur GitHub : relis la PR 6')).toBe('Relecture seule, ne modifie aucun fichier, ne pousse rien…');
    expect(taskName('Dis "bonjour" à la session')).toBe('Dis bonjour à la session');
    expect(taskName('Ok. Relis tout le dépôt')).toBe('Ok. Relis tout le dépôt');
  });
});

describe('choix de la session', () => {
  test('par pid, par début d’identifiant, par morceau de titre', () => {
    expect(pick(ALL, '102', null)).toBe(B);
    expect(pick(ALL, 'CCCC3', null)).toBe(C);
    expect(pick(ALL, 'refonte', null)).toBe(A);
    expect(pick(ALL, 'notes de', null)).toBe(C);
    // Un début d'identifiant fait seulement de chiffres n'est pas pris pour un pid ; le pid exact passe d'abord.
    const D = s(7, '22222222-0000-4000-8000-000000000002', 'Chiffres'), E = s(2222, 'eeee0000-0000-4000-8000-000000000009', 'Autre');
    expect(pick([D, E], '22222222', null)).toBe(D);
    expect(pick([D, E], '2222', null)).toBe(E);
  });
  test('aucune, plusieurs, soi-même, sans terminal : refusé avec la raison', () => {
    expect(pick(ALL, 'facture', null)).toMatch(/no open session/);
    expect(pick(ALL, 'panier', null)).toMatch(/matches 2 sessions.*aaaa1111.*bbbb2222/);
    expect(pick(ALL, 'aaaa', A.sessionId.toUpperCase())).toMatch(/this very session/);
    expect(pick(ALL, '104', null)).toMatch(/no open session/);
    expect(pick(ALL, 'planifiée', null)).toMatch(/no open session/);
  });
  test('état et ligne de liste', () => {
    expect([stateOf(A), stateOf(B), stateOf(C), stateOf({ status: 'shell' }), stateOf({ status: null })]).toEqual(['idle', 'working', 'blocked', 'idle', 'blocked']);
    expect(row(B)).toBe('bbbb2222  working  Tests du panier  —  C:\\code\\depot');
  });
});

describe('sessions des autres postes', () => {
  const F = s(101, 'ffff1111-0000-4000-8000-000000000009', 'Refonte du tunnel'), twin = { ...A, title: 'Doublon' };
  const peers = [{ name: 'portable', ok: true, sessions: [F, twin] }, { name: 'maison', ok: false, error: 'ENOTFOUND', sessions: [B] }];
  const all = allSessions(ALL, peers), far = all.find((x) => x.sessionId === F.sessionId)!;
  test('celles des postes qui répondent, marquées ; une session déjà ici n’est pas doublée', () => {
    expect(all.slice(ALL.length)).toEqual([{ ...F, machine: 'portable' }]);
    expect(peersPending(peers)).toBe(false);
    expect(peersPending([{ name: 'portable', ok: false, error: null }])).toBe(true);   // pas encore lu
  });
  test('un pid seul est toujours d’ici ; « ref@poste » ne cherche que là-bas', () => {
    const names = ['portable', 'maison'];
    expect(pick(all, '101', null, names, 'bureau')).toBe(A);
    expect(pick(all, '101@portable', null, names, 'bureau')).toBe(far);
    expect(pick(all, 'refonte', null, names, 'bureau')).toMatch(/aaaa1111 .*ffff1111@portable/);
    expect(pick(all, 'refonte@Portable', null, names, 'bureau')).toBe(far);
    expect(pick(all, 'refonte@bureau', null, names, 'bureau')).toBe(A);
    expect(pick(all, 'ffff', null, names, 'bureau')).toBe(far);
    expect(pick(all, 'panier@maison', null, names, 'bureau')).toMatch(/no open session/);
  });
  test('un « @ » qui ne nomme pas un poste fait partie du titre', () => {
    expect(splitRef('notes@example.com', ['portable'])).toEqual({ ref: 'notes@example.com', machine: null });
    expect(splitRef('notes@portable', ['portable'])).toEqual({ ref: 'notes', machine: 'portable' });
  });
  test('route : le relais du serveur ; ligne : le poste dit ; message signé de quoi répondre', () => {
    expect(routeOf(A, '/api/send?pid=101')).toBe('/api/send?pid=101');
    expect(routeOf(far, '/api/send?pid=101')).toBe('/api/peer/portable/send?pid=101');
    expect(row(far)).toContain('Refonte du tunnel  @portable  —');
    const m = wrap(A, 'où en es-tu ?', 'bureau');
    expect(m).toBe('📨 Session « Refonte du panier » (aaaa1111@bureau) : où en es-tu ?');
    expect(isFromSession(m)).toBe(true);
  });
});

describe('message marqué', () => {
  test('marque, titre et début d’identifiant de l’expéditrice ; une seule ligne ; jamais une commande', () => {
    const m = wrap(A, '  /compact\n puis  dis-moi   où tu en es ');
    expect(m).toBe('📨 Session « Refonte du panier » (aaaa1111) : /compact ⏎ puis dis-moi où tu en es');
    expect(m).not.toMatch(/[\r\n]/);
    // Les lignes du message voyagent en « ⏎ » ; une ligne vide (paragraphe) en fait deux, jamais plus.
    expect(wrap(A, 'Bilan :\r\n- un\n-  deux\n\n\n\nSuite.\n')).toBe('📨 Session « Refonte du panier » (aaaa1111) : Bilan : ⏎ - un ⏎ - deux ⏎ ⏎ Suite.');
    expect(m.startsWith('/')).toBe(false);
    expect(wrap(null, 'x')).toBe('📨 Session (unknown) : x');
    expect(wrap(s(1, 'eeee5555-0', 'Titre « cité » long'), 'x')).toBe('📨 Session « Titre cité long » (eeee5555) : x');
  });
  test('le serveur reconnaît ce message : il ne marque pas « vue » la réponse non lue, et n’est pas une relance', () => {
    expect(FROM_SESSION_MARK).toBe(SESSION_MARK);
    expect(isFromSession(wrap(A, 'où en es-tu ?'))).toBe(true);
    expect(isFromSession('<pasted_content id="x">\n' + wrap(A, 'long'))).toBe(true);
    expect(isFromSession('📨 un message de la personne')).toBe(false);
    expect(isFromSession('où en es-tu ?')).toBe(false);
    expect(isRelance(wrap(A, 'x'))).toBe(false);
  });
});

describe('dernière réponse', () => {
  const items = [{ r: 'user', t: 'premier' }, { r: 'assistant', t: 'ancienne réponse' }, { r: 'user', t: 'second' }, { r: 'assistant', t: ' je regarde ' }, { r: 'tool', t: 'ls', n: 'Bash' }, { r: 'result', t: 'a b' }, { r: 'assistant', t: 'voilà' }, { r: 'assistant', t: '  ' }];
  test('les textes de l’assistant depuis le dernier message reçu, sans les outils', () => {
    expect(lastReply(items)).toBe('je regarde\n\nvoilà');
  });
  test('rien d’écrit depuis le dernier message : rien en strict, la réponse d’avant sinon', () => {
    const mid = [...items, { r: 'user', t: 'troisième' }, { r: 'tool', t: 'ls', n: 'Bash' }];
    expect(lastReply(mid)).toBe('');
    expect(lastReply(mid, false)).toBe('je regarde\n\nvoilà');
    expect(lastReply([])).toBe('');
  });
});

describe('attente', () => {
  // Suite d'états servie à chaque lecture ; le temps avance de 1 s par pause.
  const run = (states: Array<[string, number] | null>, opt: Parameters<typeof waitFor>[1]) => {
    let i = 0, t = 0;
    const get = async (): Promise<Sess | null> => { const x = states[Math.min(i++, states.length - 1)]; return x ? s(1, 'x', 't', x[0], { statusSince: x[1] }) : null; };
    return waitFor(get, { everyMs: 1000, ...opt }, async (ms) => { t += ms; }, () => t);
  };
  test('wait : rend dès que la session ne travaille plus ; --until choisit l’état', async () => {
    expect(await run([['busy', 1], ['busy', 1], ['idle', 2]], { until: 'any', timeoutMs: 60_000 })).toEqual({ end: 'ok', state: 'idle' });
    expect(await run([['idle', 1]], { until: 'any', timeoutMs: 60_000 })).toEqual({ end: 'ok', state: 'idle' });
    expect(await run([['busy', 1], ['waiting', 2]], { until: 'blocked', timeoutMs: 60_000 })).toEqual({ end: 'ok', state: 'blocked' });
    expect(await run([['idle', 1]], { until: 'blocked', timeoutMs: 3000 })).toEqual({ end: 'timeout', state: 'idle' });
    expect(await run([['busy', 1], null], { until: 'any', timeoutMs: 60_000 })).toEqual({ end: 'gone' });
  });
  test('ask : l’état d’avant l’envoi ne termine pas l’attente ; il faut l’avoir vue repartir', async () => {
    // encore « idle » depuis le même instant qu'avant l'envoi, puis au travail, puis prête
    expect(await run([['idle', 5], ['idle', 5], ['busy', 9], ['busy', 9], ['idle', 12]], { until: 'idle', timeoutMs: 60_000, started: true, since: 5 })).toEqual({ end: 'ok', state: 'idle' });
    // tour si court qu'on ne l'a jamais vue au travail : le changement d'instant suffit
    expect(await run([['idle', 8]], { until: 'idle', timeoutMs: 60_000, started: true, since: 5 })).toEqual({ end: 'ok', state: 'idle' });
    // rien ne bouge : « stalled » au bout du délai de départ, pas une fausse réponse
    expect(await run([['idle', 5]], { until: 'idle', timeoutMs: 60_000, started: true, since: 5, startMs: 4000 })).toEqual({ end: 'stalled' });
    // un dialogue met fin à l'attente : c'est à la personne
    expect(await run([['busy', 9], ['waiting', 10]], { until: 'idle', timeoutMs: 60_000, started: true, since: 5 })).toEqual({ end: 'ok', state: 'blocked' });
    expect(await run([['busy', 9]], { until: 'idle', timeoutMs: 5000, started: true, since: 5 })).toEqual({ end: 'timeout', state: 'working' });
  });
});

describe('attente de plusieurs sessions', () => {
  // Une suite d'états par session (null : plus listée) ; le temps avance de 1 s par pause.
  const run = (seq: Record<string, Array<string | null>>, opt: { until: 'idle' | 'blocked' | 'any'; all: boolean; timeoutMs: number }) => {
    let i = 0, t = 0;
    const getAll = async (): Promise<Sess[]> => { const k = i++; return Object.entries(seq).flatMap(([id, st], n) => { const x = st[Math.min(k, st.length - 1)]; return x ? [s(n + 1, id, 't', x)] : []; }); };
    return waitMany(getAll, Object.keys(seq), { everyMs: 1000, ...opt }, async (ms) => { t += ms; }, () => t);
  };
  const flat = (w: Awaited<ReturnType<typeof run>>) => ({ end: w.end, states: Object.fromEntries(w.states), done: [...w.done] });
  test('la première qui a fini rend la main ; les autres sont dites dans leur état', async () => {
    expect(flat(await run({ a: ['busy', 'busy', 'busy'], b: ['busy', 'idle'] }, { until: 'any', all: false, timeoutMs: 60_000 })))
      .toEqual({ end: 'ok', states: { a: 'working', b: 'idle' }, done: ['b'] });
  });
  test('--all : toutes ; celle qui a fini le reste si on la relance ; une session fermée a fini', async () => {
    expect(flat(await run({ a: ['idle', 'busy', 'busy'], b: ['busy', 'busy', 'waiting'], c: ['busy', null] }, { until: 'any', all: true, timeoutMs: 60_000 })))
      .toEqual({ end: 'ok', states: { a: 'idle', b: 'blocked', c: 'closed' }, done: ['a', 'c', 'b'] });
  });
  test('--until : seul l’état demandé compte ; délai dépassé : ce qui a fini est dit', async () => {
    expect(flat(await run({ a: ['idle'], b: ['busy', 'waiting'] }, { until: 'blocked', all: false, timeoutMs: 60_000 })))
      .toEqual({ end: 'ok', states: { a: 'idle', b: 'blocked' }, done: ['b'] });
    expect(flat(await run({ a: ['idle'], b: ['busy'] }, { until: 'any', all: true, timeoutMs: 3000 })))
      .toEqual({ end: 'timeout', states: { a: 'idle', b: 'working' }, done: ['a'] });
  });
});

describe('installation de la skill', () => {
  const root = mkdtempSync(join(tmpdir(), 'sd-skill-')), dir = join(root, 'skills', 'sessions-desk');
  afterAll(() => { rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  test('copie les deux fichiers, ne réécrit rien à l’identique, reprend un fichier modifié', () => {
    expect(installSkill(dir).sort()).toEqual(['SKILL.md', 'sd.ts']);
    expect(readFileSync(join(dir, 'sd.ts')).equals(readFileSync(FILES['sd.ts']!))).toBe(true);
    expect(installSkill(dir)).toEqual([]);
    writeFileSync(join(dir, 'SKILL.md'), 'vieille version');
    expect(installSkill(dir)).toEqual(['SKILL.md']);
  });
  test('la commande installée ne dépend d’aucun autre fichier du dépôt, et la skill la cite là où elle est', () => {
    expect(readFileSync(FILES['sd.ts']!, 'utf8')).not.toMatch(/from '\.\.?\//);
    expect(readFileSync(FILES['SKILL.md']!, 'utf8')).toContain('node "$HOME/.claude/skills/sessions-desk/sd.ts"');
  });
  test('désinstallation : ses deux fichiers seulement ; un fichier d’un autre reste, et le dossier avec', () => {
    writeFileSync(join(dir, 'notes.md'), 'à moi');
    expect(uninstallSkill(dir).sort()).toEqual(['SKILL.md', 'sd.ts']);
    expect(existsSync(join(dir, 'notes.md'))).toBe(true);
    rmSync(join(dir, 'notes.md')); installSkill(dir);
    uninstallSkill(dir);
    expect(existsSync(dir)).toBe(false);
  });
});

describe('sd close', () => {
  const what = 'aaaaaaaa "Essai"';
  test('une session, rien d\'autre', () => {
    expect(parseArgs(['close', 'aaaa'])).toMatchObject({ cmd: 'close', target: 'aaaa' });
    for (const bad of [['close'], ['close', 'aaaa', 'tout', 'de', 'suite'], ['close', 'aaaa', '--reopen'], ['close', 'aaaa', '--all']]) expect(typeof parseArgs(bad), bad.join(' ')).toBe('string');
  });
  test('seule une session au repos de ce poste se ferme : ni au travail, ni bloquée, ni d\'un autre poste', () => {
    expect(closeVerdict({ status: 'idle' }, what, false)).toBeNull();
    expect(closeVerdict({ status: 'busy' }, what, false)).toMatchObject({ code: 1 });
    expect(closeVerdict({ status: 'waiting' }, what, false)).toMatchObject({ code: 4 });
    expect(closeVerdict({ status: 'idle', machine: 'portable' }, what, false)!.text).toContain('this machine only');
    expect(closeVerdict({ status: 'idle' }, what, true)).toEqual({ code: 0, text: `${what} is already closed` });
  });
  test('la réponse du serveur : fermée, fermée en arrêtant le process, ou refusée sans jamais forcer', () => {
    expect(closeVerdict({ status: 'idle' }, what, false, { error: null, forced: false })).toMatchObject({ code: 0 });
    expect(closeVerdict({ status: 'idle' }, what, false, { error: null, forced: true })!.text).toContain('its process was stopped');
    const no = closeVerdict({ status: 'idle' }, what, false, { error: 'une tâche programmée serait perdue', needForce: true })!;
    expect(no.code).toBe(1); expect(no.text).toContain('une tâche programmée serait perdue'); expect(no.text).toContain('the user\'s decision');
  });
  test('fermeture de fond : le résultat se lit dans l\'état, une fois finie', () => {
    const st = { closes: [{ id: 3, running: true, result: null }, { id: 4, running: false, result: { error: null, forced: false } }] };
    expect(closeResult(st, 3)).toBeNull();
    expect(closeResult(st, 4)).toEqual({ error: null, forced: false });
    expect(closeResult(st, 5)).toBe('gone');
    expect(closeResult({}, 3)).toBe('gone');
    expect(closeResult(null, 3)).toBe('gone');
  });
});

describe('sd detach', () => {
  const CHAT = '19:aaa_bbb@unq.gbl.spaces';
  test('ligne de commande : le sujet, l’exposé, le fil', () => {
    expect(parseArgs(['detach', 'export des factures', 'Camille', 'demande', 'un', 'export', '--chat', CHAT])).toMatchObject({ cmd: 'detach', target: 'export des factures', text: 'Camille demande un export', chat: CHAT });
    expect(parseArgs(['detach', '--chat', CHAT, 'export des factures', 'Camille demande un export'])).toMatchObject({ cmd: 'detach', target: 'export des factures', chat: CHAT });
    expect(parseArgs(['detach'])).toBe('detach: which subject?');
    expect(parseArgs(['detach', 'export', '--chat', CHAT])).toMatch(/a brief for the fresh session/);
    expect(parseArgs(['detach', 'export', 'Camille demande un export'])).toMatch(/--chat <chatId> is expected/);
    expect(parseArgs(['list', '--chat', CHAT])).toBe('--chat: with detach only');
  });
  test('ce que la commande dit : ouverte, ou refusée sans autre voie', () => {
    const ok = detachVerdict('export des factures', { error: null, sessionId: '22222222-2222-4222-8222-222222222222' });
    expect(ok.code).toBe(0); expect(ok.text).toContain('session 22222222'); expect(ok.text).toContain('"export des factures"'); expect(ok.text).toContain('sd send 22222222');
    const no = detachVerdict('export', { error: 'this machine does not open a session on its own' });
    expect(no.code).toBe(1); expect(no.text).toContain('this machine does not open'); expect(no.text).toContain('do not start a session for it another way');
    expect(detachVerdict('export', {}).code).toBe(1);
  });
});
