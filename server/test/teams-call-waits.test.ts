// « 📞 Dès que disponible » (teams-call-waits.ts) : quand l'appel s'ouvre, quand il attend, quand l'attente finit. Présence,
// notifications et ouverture du lien simulées : ni appel à Microsoft, ni fenêtre Teams.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { CALL_BLIND_MS, CALL_GAP_MS, CALL_MAX, CALL_POLL_MS, CallWaits, callLink, callUntil, callWaitsFile, openCall, parseCallWaits, type CallReading } from '../src/teams-call-waits.ts';
import { KINDS } from '../src/events.ts';
import { PRESENCE_FRESH_MS, TeamsHttp } from '../src/teams-http.ts';
import { toastLaunch } from '../src/watch.ts';

const root = mkdtempSync(join(tmpdir(), 'sd-call-waits-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const CAMILLE = 'camille.martin@example.com', ALEX = 'alex.durand@example.com', ME = '22222222-2222-2222-2222-000000000001';
const T0 = new Date(2027, 0, 12, 10, 0).getTime(), HOUR = 3_600_000;

function make(dir = mkdtempSync(join(root, 'd-'))) {
  const st = { now: T0, mine: 'Available', them: { [CAMILLE]: 'Busy', [ALEX]: 'Busy' } as Record<string, string>, error: null as string | null, me: ME as string | null, frozen: 0, during: () => { /* rien */ } };
  const opened: string[] = [], notes: string[][] = [], asked: string[][] = [];
  const c = new CallWaits({ dir: () => dir, me: () => st.me, notify: (a, b) => { notes.push([a, b]); }, open: (l) => { opened.push(l); return null; },
    presence: async (people): Promise<CallReading> => {
      asked.push(people); st.during();
      return { at: st.frozen || st.now, error: st.error, people: people.map((key) => ({ key, upn: key === ME ? 'moi@example.com' : key, availability: key === ME ? st.mine : st.them[key]! })) };
    } });
  const pass = async (ms = CALL_POLL_MS): Promise<void> => { st.now += ms; await c.tick(() => st.now); };
  return { c, st, opened, notes, asked, pass, dir };
}

describe('attente d’appel : quand l’appel s’ouvre', () => {
  test('au second « Disponible » de suite, une seule fois ; la personne est nommée, l’attente finit', async () => {
    const { c, st, opened, notes, asked, pass, dir } = make();
    expect(c.add(' Camille.Martin@example.com ', ' Camille  Martin ', '2h', T0)).toBeNull();
    await pass(0); expect(asked).toEqual([[CAMILLE, ME]]);
    expect(c.view()).toMatchObject([{ who: CAMILLE, label: 'Camille Martin', until: T0 + 2 * HOUR, held: 'them', availability: 'Busy' }]);
    st.them[CAMILLE] = 'Available';
    await pass(); expect(opened).toEqual([]);
    await pass(); expect(opened).toEqual([`msteams:/l/call/0/0?users=${encodeURIComponent(CAMILLE)}`]);
    expect(notes).toEqual([['📞 Camille Martin est disponible', 'Teams s’ouvre sur l’appel : confirme pour appeler.']]);
    expect(c.view()).toEqual([]); expect(JSON.parse(readFileSync(callWaitsFile(dir), 'utf8'))).toEqual({ v: 1, waits: [] });
    const n = asked.length; await pass(); await pass(); expect(opened).toHaveLength(1); expect(asked).toHaveLength(n);   // plus rien à lire
  });
  test('un vert d’un instant ne compte pas, ni la même lecture rendue deux fois, ni « inactif »', async () => {
    const { c, st, opened, pass } = make(); c.add(CAMILLE, 'Camille', '2h', T0);
    for (const a of ['Available', 'Busy', 'Available', 'AvailableIdle', 'Available', 'Away']) { st.them[CAMILLE] = a; await pass(); }
    expect(opened).toEqual([]);
    st.them[CAMILLE] = 'Available'; st.frozen = st.now + 1; await pass(); await pass(); await pass(); expect(opened).toEqual([]);
    st.frozen = 0; await pass(); expect(opened).toHaveLength(1);
  });
  test('l’utilisateur occupé ou absent : l’attente continue et le dit ; l’appel s’ouvre à son retour', async () => {
    const { c, st, opened, pass } = make(); c.add(CAMILLE, 'Camille', '2h', T0); st.them[CAMILLE] = 'Available';
    for (const a of ['Busy', 'DoNotDisturb', 'Away', 'Offline']) { st.mine = a; await pass(); expect(opened).toEqual([]); expect(c.view()[0]!.held).toBe('you'); }
    st.mine = 'Available'; await pass(); expect(opened).toHaveLength(1);
  });
  test('sans savoir qui est l’utilisateur, seule la personne compte', async () => {
    const { c, st, opened, asked, pass } = make(); st.me = null; c.add(CAMILLE, 'Camille', '2h', T0); st.them[CAMILLE] = 'Available';
    await pass(); await pass(); expect(asked[0]).toEqual([CAMILLE]); expect(opened).toHaveLength(1);
  });
  test('deux personnes libres ensemble : le second appel laisse le temps de confirmer le premier', async () => {
    const { c, st, opened, pass } = make(); c.add(CAMILLE, 'Camille', '2h', T0); c.add(ALEX, 'Alex', '2h', T0);
    st.them[CAMILLE] = st.them[ALEX] = 'Available';
    await pass(); await pass(); expect(opened).toEqual([callLink(CAMILLE)]);
    await pass(); expect(opened).toHaveLength(1);
    await pass(CALL_GAP_MS); expect(opened).toEqual([callLink(CAMILLE), callLink(ALEX)]);
  });
});

describe('attente d’appel : quand elle finit sans appel', () => {
  test('heure limite : prévenu, plus aucune lecture, même si la personne est libre à cet instant', async () => {
    const { c, st, opened, notes, asked, pass } = make(); c.add(CAMILLE, 'Camille', '1h', T0);
    await pass(); st.them[CAMILLE] = 'Available'; await pass();
    const n = asked.length; await pass(HOUR);
    expect(opened).toEqual([]); expect(asked).toHaveLength(n); expect(notes.map((x) => x[0])).toEqual(['📞 Camille : pas d’appel']);
  });
  test('annulée pendant une lecture : rien ne s’ouvre', async () => {
    const { c, st, opened, notes, pass } = make(); c.add(CAMILLE, 'Camille', '2h', T0); st.them[CAMILLE] = 'Available'; await pass();
    const id = c.view()[0]!.id; st.during = () => { expect(c.cancel(id)).toBeNull(); };
    await pass(); expect(opened).toEqual([]); expect(notes).toEqual([]);
    expect(c.cancel(id)).toBe('attente déjà terminée');
  });
  test('présence illisible : le compte repart de zéro, prévenu une seule fois après un délai, l’attente continue', async () => {
    const { c, st, opened, notes, pass } = make(); c.add(CAMILLE, 'Camille', '2h', T0); st.them[CAMILLE] = 'Available'; await pass();
    st.error = 'Graph 503'; await pass(); expect(c.view()[0]!.held).toBe('error'); expect(notes).toEqual([]);
    await pass(CALL_BLIND_MS); await pass(); expect(notes).toEqual([['📞 Camille : disponibilité illisible', 'L’attente continue. Graph 503']]);
    st.error = null; await pass(); expect(opened).toEqual([]); await pass(); expect(opened).toHaveLength(1);
  });
});

describe('attente d’appel : demandes et fichier', () => {
  test('demande refusée ; la même personne : heure limite remplacée ; un plafond', () => {
    const { c } = make();
    for (const [who, until] of [['Camille Martin', '2h'], ['', '2h'], [CAMILLE, 'toujours'], [CAMILLE, '']]) expect(c.add(who!, 'x', until!, T0)).toBe('demande invalide');
    c.add(CAMILLE, 'Camille', '2h', T0); c.add(CAMILLE, 'Camille', '1h', T0);
    expect(c.view().map((w) => w.until)).toEqual([T0 + HOUR]);
    for (let i = 1; i < CALL_MAX; i++) expect(c.add(`p${i}@example.com`, '', '2h', T0)).toBeNull();
    expect(c.add(ALEX, 'Alex', '2h', T0)).toContain('au plus');
  });
  test('« jusqu’à 18 h » : le soir même, refusé une fois 18 h passé', () => {
    expect(callUntil('evening', T0)).toBe(new Date(2027, 0, 12, 18, 0).getTime());
    expect(callUntil('evening', new Date(2027, 0, 12, 18, 0).getTime())).toBeNull();
    expect(make().c.add(CAMILLE, 'Camille', 'evening', T0 + 9 * HOUR)).toContain('18 h');
  });
  test('un redémarrage garde l’attente, et le compte des lectures vertes repart de zéro', async () => {
    const a = make(); a.c.add(CAMILLE, 'Camille', '2h', T0); a.st.them[CAMILLE] = 'Available'; await a.pass();
    const b = make(a.dir); b.st.them[CAMILLE] = 'Available';
    expect(b.c.view()).toMatchObject([{ who: CAMILLE, held: null }]);
    await b.pass(); expect(b.opened).toEqual([]); await b.pass(); expect(b.opened).toHaveLength(1);
  });
  test('un fichier abîmé ne donne aucune attente douteuse', () => {
    const ok = { id: 'a', who: CAMILLE, label: 'Camille', at: 1, until: 2 };
    for (const bad of [null, [], { v: 2, waits: [ok] }, { v: 1, waits: 'x' }]) expect(parseCallWaits(bad)).toEqual([]);
    expect(parseCallWaits({ v: 1, waits: [ok, null, { ...ok, who: 'x" & calc' }, { ...ok, until: '2' }] })).toEqual([ok]);
    const { c, dir } = make(); writeFileSync(callWaitsFile(dir), '{'); expect(c.view()).toEqual([]);
  });
});

describe('ouverture du lien, notification, route', () => {
  test('le lien va au programme de Windows en un seul argument, sans shell ; ailleurs, refusé', () => {
    const runs: unknown[] = [];
    expect(callLink(ME)).toBe(`msteams:/l/call/0/0?users=8%3Aorgid%3A${ME}`);
    expect(openCall(callLink(CAMILLE), (cmd, args) => { runs.push([cmd, args]); }, 'win32')).toBeNull();
    expect(runs).toEqual([['rundll32.exe', ['url.dll,FileProtocolHandler', callLink(CAMILLE)]]]);
    expect(openCall(callLink(CAMILLE), () => { throw new Error('non'); }, 'linux')).toContain('Windows');
  });
  test('sorte « call » : une notification qui ouvre la page ; chaque lecture demandée est une vraie lecture', () => {
    expect(KINDS).toContain('call');
    expect(toastLaunch('http://localhost:8831/', 'call', { sessionId: null, pid: 0 })).toBe('http://localhost:8831/');
    expect(CALL_POLL_MS).toBeGreaterThan(PRESENCE_FRESH_MS);
  });
  test('la route : refusée si ce serveur n’ouvre pas d’appel ou si la présence est éteinte ; sinon pose et annule', async () => {
    const dir = mkdtempSync(join(root, 'r-')), configFile = join(dir, 'config.json');
    const t = (calls: boolean) => new TeamsHttp({ dir: () => dir, on: () => true, primary: true, claude: dir, configFile, folders: async () => [], changed: () => { /* rien */ }, notify: () => { /* rien */ }, calls });
    const ask = async (x: TeamsHttp, b: unknown) => x.handle('/api/teams-call-wait', new URLSearchParams(), async () => b);
    const add = { action: 'add', who: CAMILLE, label: 'Camille', until: '2h' };
    expect(t(false).callWaits()).toBeNull(); expect(JSON.parse((await ask(t(false), add)).body).error).toContain('n’ouvre pas');
    const x = t(true); expect(JSON.parse((await ask(x, add)).body).error).toContain('présence Teams éteinte');
    writeFileSync(configFile, JSON.stringify({ modules: { teams: { enabled: true, presence: true } } }));
    expect(JSON.parse((await ask(x, add)).body)).toEqual({ error: null });
    expect(JSON.parse((await ask(x, { action: 'autre' })).body)).toEqual({ error: 'demande invalide' });
    expect((await ask(x, null)).status).toBe(400);
    expect(JSON.parse((await ask(x, { action: 'cancel', id: x.callWaits()![0]!.id })).body)).toEqual({ error: null });
    expect(x.callWaits()).toEqual([]);
  });
});
