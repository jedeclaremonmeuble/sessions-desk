// Pilote tmux sur un VRAI tmux (macOS, Linux) : lecture et envoi sur des consoles de test (test/fake-console.mjs),
// dans un serveur tmux à part. Sauté là où tmux n'existe pas (Windows). Jamais sur une vraie session.
// Puis le serveur entier sur ce même tmux : une session listée, lue, et à laquelle on écrit.
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { FocusCode, SendCode } from '../src/driver.ts';
import { TmuxDriver } from '../src/driver-tmux.ts';
import { REPO } from './helpers.ts';
import { reservePorts, portOf } from './parity/harness.ts';
import { HAS_TMUX, TmuxBench, type TmuxConsole } from './tmux-helpers.ts';

describe.skipIf(!HAS_TMUX)('pilote tmux, vrai tmux', () => {
  let bench: TmuxBench; let c: TmuxDriver; let t: TmuxConsole;
  beforeAll(async () => { bench = new TmuxBench(); c = new TmuxDriver({ socket: bench.socket }); t = await bench.open('empty'); });
  afterAll(() => { bench?.close(); });

  test('read : l\'écran visible, accents et symboles compris, fins de ligne nettoyées', async () => {
    const s = await c.call('read', { pid: t.pid }) as string;
    expect(s).toContain('Console de test du pilote sessions-desk');
    expect(s).toContain('Ligne accentuée : é à ç ✓ « guillemets »');
    expect(s).toContain('❯');
    expect(s).toContain('? for shortcuts');
    expect(s).not.toMatch(/ +\n/);
    expect(s).not.toMatch(/\s$/);
  });

  test('title : le titre que la session donne à son terminal', async () => {
    expect(await c.call('title', { pid: t.pid })).toBe(t.title);
  });

  test('suggestion : rien quand l\'invite est vide', async () => {
    expect(await c.call('suggestion', { pid: t.pid })).toBeNull();
  });

  test('send : le texte tapé tel quel (« ; » final compris), puis Entrée à part, 500 ms après', async () => {
    const before = t.typed().length; const t0 = Date.now();
    expect(await c.call('send', { pid: t.pid, line: '-bonjour é ✓ « x » ; fini;' })).toBe(SendCode.Sent);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(450);
    await sleep(300);
    expect(t.typed().slice(before)).toBe('-bonjour é ✓ « x » ; fini;\r');
    expect(t.chunks().at(-1)!.data).toBe('\r');           // Entrée reçue seule, pas collée au texte
  });

  test('sendKeys : touches nommées et texte, dans l\'ordre', async () => {
    const before = t.typed().length;
    expect(await c.call('sendKeys', { pid: t.pid, items: ['\u0001Down', '2', '\u0001Enter', '\u0001ShiftTab', '\u0001Tab', '\u0001Space', '\u0001Backspace', '\u0001Esc'] })).toBe(SendCode.Sent);
    await sleep(300);
    expect(t.typed().slice(before)).toMatch(/^\x1b[[O]B2\r\x1b\[Z\t \x7f\x1b$/);
  });

  test('sendKeys : touche inconnue → 3, rien n\'est tapé après elle', async () => {
    const before = t.typed().length;
    expect(await c.call('sendKeys', { pid: t.pid, items: ['\u0001F13', 'x'] })).toBe(SendCode.UnknownKey);
    await sleep(300);
    expect(t.typed().length).toBe(before);
  });

  test('focus : le panneau de la session devient le panneau courant', async () => {
    const o = await bench.open('empty');
    expect(await c.call('focus', { pid: o.pid })).toBe(FocusCode.Ok);
    expect(bench.tmux('display-message', '-p', '-t', 'test', '#{pane_title}').trim()).toBe(o.title);
    expect(await c.call('focus', { pid: t.pid })).toBe(FocusCode.Ok);
    expect(bench.tmux('display-message', '-p', '-t', 'test', '#{pane_title}').trim()).toBe(t.title);
  });

  test('proposition grisée : lue telle quelle ; un envoi la remplace', async () => {
    const s = await bench.open('suggestion', { suggestion: 'ouvre la PR et lance la CI' });
    expect(await c.call('suggestion', { pid: s.pid })).toBe('ouvre la PR et lance la CI');
    expect(await c.call('send', { pid: s.pid, line: 'autre chose' })).toBe(SendCode.Sent);
  });

  test('brouillon dans l\'invite : send refuse (5) SANS rien taper, pas de proposition', async () => {
    const d = await bench.open('draft');
    expect(await c.call('send', { pid: d.pid, line: 'ne doit pas partir' })).toBe(SendCode.PromptNotEmpty);
    expect(await c.call('suggestion', { pid: d.pid })).toBeNull();
    await sleep(300);
    expect(d.chunks()).toEqual([]);
  });

  test('procs : les consoles de test, sous le nom claude, avec leur ligne de commande et leur heure de lancement', async () => {
    const list = await c.call('procs', { name: 'claude', commandLine: true }) as { pid: number; started: number | null; commandLine: string | null; parent: number }[];
    const me = list.find((p) => p.pid === t.pid)!;
    expect(me).toBeTruthy();
    expect(me.commandLine).toContain('fake-console.mjs');
    expect(me.parent).toBeGreaterThan(0);
    expect(Math.abs(Date.now() - me.started!)).toBeLessThan(10 * 60_000);
    const short = await c.call('procs', { name: 'claude' }) as { pid: number }[];
    expect(short.map((p) => p.pid)).toContain(t.pid);
    expect((await c.call('procs', { name: 'sessions-desk-absent' }) as unknown[])).toEqual([]);
  });

  test('process hors de tmux (ce test lui-même) : illisible, envoi « inaccessible »', async () => {
    expect(await c.call('read', { pid: process.pid })).toBeNull();
    expect(await c.call('send', { pid: process.pid, line: 'x' })).toBe(SendCode.Inaccessible);
  });

  test('console fermée : read → null, send → 2', async () => {
    const o = await bench.open('empty');
    o.close();
    await sleep(500);
    expect(await c.call('read', { pid: o.pid })).toBeNull();
    expect(await c.call('send', { pid: o.pid, line: 'x' })).toBe(SendCode.Inaccessible);
  });

  // ───── le serveur entier, sur un profil jetable et ce tmux ─────
  describe('serveur', () => {
    const ID = 'aaaaaaaa-0000-4000-8000-0000000000a1';
    let proc: ChildProcess; let base: string; let release: () => void; let s: TmuxConsole; let stderr = '';
    const get = async (path: string): Promise<{ code: number; json: any }> => { const r = await fetch(base + path); return { code: r.status, json: await r.json().catch(() => null) }; };

    beforeAll(async () => {
      release = await reservePorts();
      const port = portOf('node'); base = `http://localhost:${port}`;
      s = await bench.open('empty', { ttl: 300 });
      const home = join(bench.root, 'home'); const claude = join(home, '.claude'); const work = join(bench.root, 'work');
      for (const d of [join(claude, 'sessions'), join(claude, 'projects', work.replace(/[^A-Za-z0-9]/g, '-')), join(claude, 'state'), work]) mkdirSync(d, { recursive: true });
      const now = Date.now();
      writeFileSync(join(claude, 'sessions', `${s.pid}.json`), JSON.stringify({ pid: s.pid, sessionId: ID, cwd: work, startedAt: now - 60_000, version: '2.1.327',
        kind: 'interactive', entrypoint: 'cli', name: 'session-tmux', status: 'idle', statusUpdatedAt: now - 30_000, updatedAt: now }));
      // Fiche d'un process vivant qui n'est pas claude : écartée.
      writeFileSync(join(claude, 'sessions', `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: 'bbbbbbbb-0000-4000-8000-0000000000b2', status: 'idle', cwd: work }));
      writeFileSync(join(claude, 'projects', work.replace(/[^A-Za-z0-9]/g, '-'), `${ID}.jsonl`),
        `${JSON.stringify({ parentUuid: null, type: 'user', cwd: work, message: { role: 'user', content: 'bonjour' }, timestamp: new Date(now - 50_000).toISOString() })}\n${JSON.stringify({ type: 'ai-title', aiTitle: 'Session dans tmux' })}\n`);
      writeFileSync(join(bench.root, 'config.json'), '{}');
      proc = spawn(process.execPath, [join(REPO, 'server', 'src', 'main.ts'), '--port', String(port), '--no-background', '--allow-write', '--tailscale', '', '--config', join(bench.root, 'config.json'), '--tmux-socket', bench.socket],
        { env: { ...process.env, USERPROFILE: home, HOME: home, LOCALAPPDATA: join(home, 'data'), TEMP: bench.root }, stdio: ['ignore', 'ignore', 'pipe'] });
      proc.stderr!.on('data', (b: Buffer) => { stderr += b.toString('utf8'); });
      for (let i = 0; i < 120; i++) {
        if (proc.exitCode !== null) throw new Error(`serveur arrêté au démarrage (code ${proc.exitCode}) : ${stderr}`);
        if ((await get('/api/ping').catch(() => null))?.code === 200) return;
        await sleep(250);
      }
      throw new Error(`serveur : pas de réponse au ping en 30 s : ${stderr}`);
    });
    afterAll(async () => {
      if (proc && proc.exitCode === null) { await fetch(`${base}/api/stop`, { method: 'POST', headers: { origin: base } }).catch(() => undefined); for (let i = 0; i < 50 && proc.exitCode === null; i++) await sleep(100); }
      if (proc && proc.exitCode === null) proc.kill();
      release?.();
    });

    test('la session du panneau tmux est listée, avec son titre ; la fiche d\'un autre process est écartée', async () => {
      let sessions: any[] = [];
      for (let i = 0; i < 40 && !sessions.length; i++) { sessions = (await get('/api/state')).json?.sessions ?? []; if (!sessions.length) await sleep(250); }
      expect(sessions.map((x) => x.sessionId)).toEqual([ID]);
      expect(JSON.stringify(sessions[0])).toContain('Session dans tmux');
    });

    test('/api/screen : l\'écran du panneau', async () => {
      const r = await get(`/api/screen?pid=${s.pid}`);
      expect(r.code).toBe(200);
      expect(r.json.text).toContain('Console de test du pilote sessions-desk');
      expect(r.json.suggestion).toBeNull();
    });

    test('/api/send : le message arrive dans la session, suivi d\'Entrée', async () => {
      const r = await fetch(`${base}/api/send?pid=${s.pid}`, { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify({ text: 'bonjour depuis la page' }) });
      expect(r.status).toBe(200);
      expect(await r.json()).toEqual({ error: null });
      await sleep(300);
      expect(s.typed()).toBe('bonjour depuis la page\r');
    });
  });
});
