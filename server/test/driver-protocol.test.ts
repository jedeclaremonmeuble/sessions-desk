// Protocole du pilote et comportement du client face à un pilote lent, figé ou mort. Sans console : tourne en CI.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, describe, expect, test } from 'vitest';
import { DriverClient, DriverError, FocusCode, SendCode } from '../src/driver.ts';
import { DRIVER_EXE, NO_SUCH_PID } from './helpers.ts';

const clients: DriverClient[] = [];
// Le délai d'une requête compte aussi le DÉMARRAGE du pilote quand elle le lance. Sur un poste chargé (runner partagé
// avec des sessions au travail), le process .NET met plus que les 5 s d'un ping à démarrer (vu en intégration
// continue : « délai dépassé (ping) » sur la toute première requête). Ces essais portent sur le protocole, pas sur la
// vitesse de démarrage : le pilote est donc lancé ici, avec ce délai-là, et chaque essai reçoit un pilote qui répond.
const START_MS = 60_000;
async function client(timeouts?: Record<string, number>): Promise<DriverClient> {
  const c = new DriverClient({ exe: DRIVER_EXE, args: ['--test-ops'], ...(timeouts ? { timeouts } : {}) });
  clients.push(c);
  await c.call('ping', {}, START_MS);
  return c;
}
afterEach(() => { while (clients.length) clients.pop()!.close(); });

describe('protocole', () => {
  test('ping : version et pid du pilote', async () => {
    const c = await client();
    const r = await c.call('ping', {});
    expect(r.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(r.pid).toBe(c.pid);
  });

  test('opération inconnue, pid ou argument manquant : refus explicites, le pilote reste vivant', async () => {
    const c = await client();
    await expect(c.call('nope', {})).rejects.toThrow('opération inconnue : nope');
    await expect(c.call('read', {})).rejects.toThrow('pid manquant ou invalide');
    await expect(c.call('read', { pid: -3 })).rejects.toThrow('pid manquant ou invalide');
    await expect(c.call('send', { pid: 12 })).rejects.toThrow('line manquant');
    await expect(c.call('sendKeys', { pid: 12, items: [1] })).rejects.toThrow('items : texte attendu');
    expect((await c.call('ping', {})).pid).toBe(c.pid);
    expect(c.starts).toBe(1);
  });

  test('opérations de test refusées sans --test-ops', async () => {
    const c = new DriverClient({ exe: DRIVER_EXE });
    clients.push(c);
    await expect(c.call('test.sleep', { ms: 1 })).rejects.toThrow('opération inconnue');
  });

  test('console inexistante : read/title/suggestion → null, send/sendKeys/focus → 2 (valeurs de ConScreen)', async () => {
    const c = await client();
    expect(await c.call('read', { pid: NO_SUCH_PID })).toBeNull();
    expect(await c.call('title', { pid: NO_SUCH_PID })).toBeNull();
    expect(await c.call('suggestion', { pid: NO_SUCH_PID })).toBeNull();
    expect(await c.call('send', { pid: NO_SUCH_PID, line: 'x' })).toBe(SendCode.Inaccessible);
    expect(await c.call('sendKeys', { pid: NO_SUCH_PID, items: ['\u0001Enter'] })).toBe(SendCode.Inaccessible);
    expect(await c.call('focus', { pid: NO_SUCH_PID, noActivate: true })).toBe(FocusCode.Inaccessible);
  });

  test('idleSeconds : un nombre ; foregroundTitle : texte ou null', async () => {
    const c = await client();
    expect(typeof (await c.call('idleSeconds', {}))).toBe('number');
    const t = await c.call('foregroundTitle', {});
    expect(t === null || typeof t === 'string').toBe(true);
  });

  test('XML du toast identique à celui de Show-Toast (échappement compris)', async () => {
    const c = await client();
    const xml = await c.call('test.toastXml', { title: 'A & <B>', text: 'dit "oui" l\'été', launch: 'cc-focus://12?a=1&b=2' });
    expect(xml).toBe('<toast activationType="protocol" launch="cc-focus://12?a=1&amp;b=2"><visual><binding template="ToastGeneric">'
      + '<text>A &amp; &lt;B&gt;</text><text>dit &quot;oui&quot; l&apos;été</text></binding></visual></toast>');
  });

  test('ligne illisible : réponse d\'id null, le pilote continue ; stdin fermé : le pilote s\'arrête', async () => {
    const p = spawn(DRIVER_EXE, [], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
    const got: string[] = [];
    createInterface({ input: p.stdout }).on('line', (l) => got.push(l));
    p.stdin.write('pas du json\n{"id":"a","op":"ping"}\n');
    for (let i = 0; i < 50 && got.length < 2; i++) await sleep(100);
    const parsed = got.map((l) => JSON.parse(l) as { id: unknown; ok: boolean });
    expect(parsed.find((m) => m.id === null)).toMatchObject({ ok: false });
    expect(parsed.find((m) => m.id === 'a')).toMatchObject({ ok: true });
    const t0 = Date.now();
    p.stdin.end();
    const [code] = await once(p, 'exit');
    expect(code).toBe(0);
    expect(Date.now() - t0).toBeLessThan(3_000);
  });
});

describe('concurrence et verrou de la console', () => {
  test('requêtes traitées en parallèle : une requête lente ne retient pas un ping', async () => {
    const c = await client();
    await c.call('ping', {});
    const slow = c.call('test.sleep', { ms: 1500 });
    const t0 = Date.now();
    await c.call('ping', {});
    expect(Date.now() - t0).toBeLessThan(500);
    await slow;
  });

  test('ce qui s\'attache à une console attend le verrou ; ce qui ne s\'y attache pas, non', async () => {
    const c = await client();
    await c.call('ping', {});
    const hold = c.call('test.holdGate', { ms: 1200 });
    await sleep(100);
    const t0 = Date.now();
    const [read, idle] = await Promise.all([
      c.call('read', { pid: NO_SUCH_PID }).then(() => Date.now() - t0),
      c.call('idleSeconds', {}).then(() => Date.now() - t0),
    ]);
    await hold;
    expect(idle).toBeLessThan(500);
    expect(read).toBeGreaterThan(900);
  });
});

describe('procs', () => {
  // Les process `node` : celui du test en fait partie, sa ligne de commande et son parent sont connus.
  type Proc = { pid: number; started: number | null; commandLine?: string | null; parent?: number };
  test('avec commandLine : ligne de commande, parent et date de démarrage de chaque process', async () => {
    const c = await client();
    const me = (await c.call('procs', { name: 'node', commandLine: true }) as Proc[]).find((p) => p.pid === process.pid)!;
    expect(me).toBeDefined();
    expect(me.commandLine).toContain('node');
    for (const a of process.execArgv) expect(me.commandLine).toContain(a);
    expect(me.parent).toBe(process.ppid);
    expect(Math.abs(me.started! - (Date.now() - process.uptime() * 1000))).toBeLessThan(5000);
  });

  test('avec commandLine : mêmes process et mêmes dates que sans', async () => {
    const c = await client();
    const plain = await c.call('procs', { name: 'node' }) as Proc[];
    const full = new Map((await c.call('procs', { name: 'node', commandLine: true }) as Proc[]).map((p) => [p.pid, p]));
    const both = plain.filter((p) => full.has(p.pid));
    expect(both.length).toBeGreaterThan(0);
    for (const p of both) expect(full.get(p.pid)!.started).toBe(p.started);
  });

  test('avec commandLine : lecture directe, sans la seconde que coûte une requête WMI', async () => {
    const c = await client(); await c.call('ping', {});
    const took: number[] = [];
    for (let i = 0; i < 3; i++) { const t0 = performance.now(); await c.call('procs', { name: 'node', commandLine: true }); took.push(performance.now() - t0); }
    expect(Math.min(...took)).toBeLessThan(300);
  });

  test('nom de process invalide : refus', async () => {
    await expect((await client()).call('procs', { name: 'a b', commandLine: true })).rejects.toThrow('nom de process invalide');
  });
});

describe('pilote figé ou mort', () => {
  test('délai dépassé : la requête échoue, le pilote est tué avec ses requêtes en cours, le suivant répond', async () => {
    const c = await client({ 'test.sleep': 400 });
    const first = (await c.call('ping', {})).pid;
    const hung = c.call('test.sleep', { ms: 60_000 });
    const other = c.call('test.sleep', { ms: 60_000 }, 30_000);
    const t0 = Date.now();
    await expect(hung).rejects.toMatchObject({ kind: 'timeout' });
    expect(Date.now() - t0).toBeLessThan(1_500);
    await expect(other).rejects.toMatchObject({ kind: 'died' });
    const second = (await c.call('ping', {})).pid;
    expect(second).not.toBe(first);
    expect(c.starts).toBe(2);
  });

  test('pilote mort (sortie) : requêtes en cours rejetées, relancé à la requête suivante', async () => {
    const c = await client();
    const first = (await c.call('ping', {})).pid;
    const pending = c.call('test.sleep', { ms: 5_000 });
    await expect(c.call('test.exit', { code: 3 })).rejects.toBeInstanceOf(DriverError);
    await expect(pending).rejects.toMatchObject({ kind: 'died' });
    expect((await c.call('ping', {})).pid).not.toBe(first);
  });

  test('pilote tué de l\'extérieur : relancé', async () => {
    const c = await client();
    const first = (await c.call('ping', {})).pid;
    process.kill(first);
    await sleep(300);
    expect((await c.call('ping', {})).pid).not.toBe(first);
  });

  test('morts en boucle : relances espacées, jamais en rafale', async () => {
    const c = await client();
    const deaths: number[] = [];
    for (let i = 0; i < 4; i++) {
      await c.call('ping', {}, START_MS);                    // relance comprise : le délai couvre le démarrage
      await c.call('test.exit', { code: 1 }).catch(() => {});
      deaths.push(Date.now());
    }
    const t0 = Date.now();
    await c.call('ping', {}, START_MS);
    // L'attente suit le nombre de morts des 30 dernières secondes : 4 morts, 1 s. Sur un poste chargé, quatre démarrages
    // peuvent prendre plus de 30 s et les premières morts ne comptent plus : l'attente due se calcule donc sur les morts
    // relevées ici (fenêtre de 25 s, pour ne jamais en compter une que le client a déjà oubliée).
    const n = deaths.filter((t) => deaths[3]! - t < 25_000).length;
    const due = n <= 1 ? 0 : Math.min(5_000, 250 * 2 ** (n - 2));
    expect(Date.now() - t0).toBeGreaterThanOrEqual(due - 100);
    expect(c.starts).toBe(5);
  }, 300_000);

  test('exe introuvable : la requête échoue sans figer', async () => {
    const c = new DriverClient({ exe: 'C:\\nexiste\\pas.exe' });
    clients.push(c);
    await expect(c.call('ping', {})).rejects.toMatchObject({ kind: 'died' });
  });

  test('close : requêtes en cours rejetées, plus aucune acceptée', async () => {
    const c = await client();
    await c.call('ping', {});
    const pending = c.call('test.sleep', { ms: 5_000 });
    c.close();
    await expect(pending).rejects.toMatchObject({ kind: 'closed' });
    await expect(c.call('ping', {})).rejects.toMatchObject({ kind: 'closed' });
  });
});
