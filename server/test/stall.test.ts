// Trace de performance (stall.ts) : verdict calcul / attente, ligne de démarrage, et le guetteur réel (fil de
// travail) devant un fil principal BLOQUÉ — par du calcul (CPU ≈ durée) puis par une attente (Atomics.wait, CPU ≈ 0).
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, expect, test } from 'vitest';
import { opTarget, setPhase, startStallWatch, startupLine, stallVerdict, tracked, type Phase } from '../src/stall.ts';
import { sleep } from './parity/harness.ts';

const REPO = resolve(fileURLToPath(new URL('../..', import.meta.url)));

const dir = mkdtempSync(join(tmpdir(), 'sd-stall-'));
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });
const read = (f: string): string => { try { return readFileSync(f, 'utf8'); } catch { return ''; } };
/** Calcule pendant `ms` ; rend le CPU que le process a consommé pendant ce temps (tous ses fils) et la durée réelle. */
const busy = (ms: number): { cpu: number; wall: number } => {
  const c0 = process.cpuUsage(), t0 = Date.now(), end = t0 + ms;
  while (Date.now() < end) { /* calcul */ }
  const u = process.cpuUsage(c0);
  return { cpu: (u.user + u.system) / 1000, wall: Date.now() - t0 };
};
const asleep = (ms: number): void => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
const until = async (f: () => boolean, ms = 3000): Promise<void> => { for (let i = 0; i < ms / 50 && !f(); i++) await sleep(50); };
// Ces essais tournent aussi sur un poste chargé (runner partagé avec des sessions au travail), où le fil principal se
// fige PARFOIS TOUT SEUL une seconde : une lecture du journal qui traîne, un process qui n'a pas la main. Vu en
// intégration continue : un tel gel a précédé le gel voulu, qui s'y est ajouté — un seul gel de 2,6 s, noté sous la
// phase d'AVANT. Un gel voulu se provoque donc par `freezeIn`, qui attend que le guetteur ne voie plus de gel, fige,
// puis ne garde que le passage du journal où CE gel est seul et porte SA phase ; sinon il recommence.
/** Les lignes du guetteur (« boucle … »), sans celles du fil principal (« appel lent »). */
const loops = (text: string): string[] => text.split('\n').filter((l) => / boucle (figée|toujours figée|débloquée) /.test(l));
const thawed = (lines: string[]): number => lines.filter((l) => l.includes(' boucle débloquée ')).length;
const openStall = (text: string): boolean => { const l = loops(text); return l.filter((x) => x.includes(' boucle figée ')).length !== thawed(l); };
/** Fige le fil principal sous `phase` ; rend les lignes du journal de ce gel-là, du « figée » au « débloquée ». */
async function freezeIn(f: string, phase: Phase, freeze: () => void): Promise<string> {
  let last = '';
  for (let i = 0; i < 6; i++) {
    await sleep(250);                                    // la boucle bat de nouveau, le guetteur reprend ses repères
    await until(() => !openStall(read(f)), 10_000);
    const before = read(f).length;
    setPhase(phase); freeze();
    await until(() => thawed(loops(read(f).slice(before))) > 0, 10_000);
    last = read(f).slice(before);
    const l = loops(last);
    if (l.length > 1 && l[0]!.includes(' boucle figée depuis ') && l[0]!.includes(`(phase ${phase})`) && thawed(l) === 1) return last;
  }
  throw new Error(`aucun gel propre sous la phase ${phase} en 6 essais ; dernier passage :\n${last}\n— journal entier :\n${read(f)}`);
}

test('verdict : CPU ≈ durée => calcul ; CPU ≈ 0 => attente ; entre les deux => mêlés', () => {
  expect(stallVerdict(10000, 9500)).toMatch(/calculait/);
  expect(stallVerdict(10000, 300)).toMatch(/attendait/);
  expect(stallVerdict(10000, 4000)).toMatch(/mêlés/);
  expect(stallVerdict(0, 0)).toMatch(/attendait/);
});

test('ligne de démarrage : chaque phase, le total, le CPU ; « LENT » au-delà du seuil', () => {
  const l = startupLine([['modules', 812.4], ['écoute', 15]], 1600, 1300);
  expect(l).toBe('démarrage : modules 812 ms · écoute 15 ms · total 1600 ms (CPU 1300 ms, le serveur calculait (code))');
  expect(startupLine([['1er état', 34000]], 35000, 900)).toMatch(/^démarrage LENT : .*attendait/);
});

test('gel par CALCUL puis gel par ATTENTE : vus du fil de travail, avec la phase et le bon verdict', async () => {
  const f = join(dir, 'a.perf.log');
  const w = startStallWatch(f, { thresholdMs: 500, everyMs: 100, beatMs: 50, repeatMs: 400 });
  let calcLog = '', waitLog = '', own = { cpu: 0, wall: 0 };
  try {
    calcLog = await freezeIn(f, 'état', () => { own = busy(1500); });
    waitLog = await freezeIn(f, 'index', () => asleep(1500));
  } finally { await w.stop(); }
  expect(calcLog).toMatch(/boucle toujours figée depuis \d+ ms \(phase état\)/);   // un gel qui dure est re-signalé
  // Le verdict écrit est celui de stallVerdict sur le CPU et la durée écrits à côté : la mesure et le verdict vont ensemble.
  const end = (log: string, p: string): { cpu: number; wall: number; verdict: string } => {
    const m = new RegExp(`débloquée après \\d+ ms \\(phase ${p}\\) : CPU (\\d+) ms sur (\\d+) ms, (.*?) ; au début du gel`).exec(log);
    if (!m) throw new Error(`pas de ligne « débloquée » pour la phase ${p} :\n${log}`);
    return { cpu: Number(m[1]), wall: Number(m[2]), verdict: m[3]! };
  };
  const calc = end(calcLog, 'état'), wait = end(waitLog, 'index');
  expect(calc.verdict).toBe(stallVerdict(calc.wall, calc.cpu));
  expect(wait.verdict).toBe(stallVerdict(wait.wall, wait.cpu));
  // Gel par calcul : du CPU a été consommé, ce n'est jamais « attendait ». Sur une machine chargée, la boucle de calcul
  // n'obtient pas un cœur entier et le verdict peut être « mêlés » (vu en intégration continue : CPU 921 ms sur 1571 ms) ;
  // les seuils eux-mêmes sont vérifiés plus haut, sur des nombres. Gel par attente : aucun CPU, toujours « attendait ».
  expect(calc.verdict).not.toMatch(/attendait/);
  expect(wait.verdict).toMatch(/attendait/);
  expect(calc.cpu / calc.wall).toBeGreaterThan(wait.cpu / wait.wall + 0.2);
  // Le CPU écrit par le guetteur est celui que le calcul a VRAIMENT consommé, mesuré ici de l'intérieur du gel. Sa
  // fenêtre ne perd que le début du gel : le dernier repère pris sur un battement frais (100 ms ici), plus une marge.
  // Vrai quelle que soit la charge du poste : un poste qui donne peu de CPU en donne peu aux deux mesures.
  expect(calc.cpu).toBeGreaterThanOrEqual(own.cpu - 250);
  // Et quand le poste a donné son cœur au calcul et que le guetteur a vu le dégel à l'heure, le verdict est bien
  // « calculait », pas « mêlés » : c'est le contrôle d'origine, gardé partout où le poste le permet.
  if (own.cpu / own.wall >= 0.9 && calc.wall <= own.wall + 400) expect(calc.verdict).toMatch(/calculait/);
  // La fenêtre de mesure du CPU couvre TOUT le gel : un repère pris pendant le gel la raccourcirait. Vrai de chaque gel
  // du journal, y compris ceux que le poste a ajoutés.
  for (const m of read(f).matchAll(/débloquée après (\d+) ms .* sur (\d+) ms/g)) expect(Number(m[2])).toBeGreaterThanOrEqual(Number(m[1]) * 0.9);
}, 90000);

test('vitalité : écrite par le fil de travail PENDANT un gel par attente (pid, durée du gel, phase, pas de calcul)', async () => {
  const f = join(dir, 'v.perf.log'), alive = join(dir, 'v.alive.json');
  const w = startStallWatch(f, { thresholdMs: 300, everyMs: 50, beatMs: 50, aliveFile: alive, aliveMs: 100 });
  const at = (): { pid: number; at: number; frozenMs: number; computing: boolean; phase: string | null } | null => { try { return JSON.parse(read(alive)); } catch { return null; } };
  try {
    await until(() => at() !== null);
    expect(at()).toMatchObject({ pid: process.pid, frozenMs: 0, computing: false, phase: null });
    setPhase('recherche'); const before = Date.now(); asleep(1200);
    // Lu juste après le gel : le fichier a été réécrit pendant que le fil principal dormait.
    const v = at()!;
    expect(v.at).toBeGreaterThan(before + 600);
    expect(v.frozenMs).toBeGreaterThan(300);
    expect(v.phase).toBe('recherche');
    expect(v.computing).toBe(false);
  } finally { await w.stop(); }
}, 20000);

test('gel dans un appel synchrone suivi : le gel désigne l\'appel et son fichier ; hors appel, il le dit', async () => {
  const f = join(dir, 'c.perf.log');
  const w = startStallWatch(f, { thresholdMs: 500, everyMs: 100, beatMs: 50, slowOpMs: 300 });
  const lire = tracked('readFileSync', (_p: string, ms: number): string => { asleep(ms); return 'lu'; });
  let inCall = '', outside = '';
  try {
    inCall = await freezeIn(f, 'état', () => { expect(lire('C:\\données\\gros.jsonl', 1500)).toBe('lu'); });
    outside = await freezeIn(f, 'index', () => asleep(1500));
    lire('C:\\données\\petit.json', 5);        // rapide : aucune ligne
  } finally { await w.stop(); }
  expect(inCall).toMatch(/boucle figée depuis \d+ ms \(phase état\) ; appel en cours depuis \d+ ms : readFileSync C:\\données\\gros\.jsonl/);
  expect(inCall).toMatch(/débloquée après \d+ ms \(phase état\) : .* ; au début du gel : appel en cours depuis \d+ ms : readFileSync C:\\données\\gros\.jsonl/);
  expect(outside).toMatch(/boucle figée depuis \d+ ms \(phase index\) ; aucun appel synchrone suivi en cours/);
  const log = read(f);
  expect(log).toMatch(/appel lent : readFileSync C:\\données\\gros\.jsonl : \d{4} ms/);
  expect(log).not.toMatch(/petit\.json/);
}, 90000);

test('cible d\'un appel : la fin d\'un chemin long, le fichier d\'un descripteur ouvert, le début d\'une commande', () => {
  expect(opTarget('C:\\a\\' + 'x'.repeat(300) + '\\fin.jsonl')).toMatch(/^….{90}\\fin\.jsonl$/);
  expect(opTarget(987654)).toBe('descripteur 987654');
  expect(opTarget(undefined)).toBe('');
  const ouvrir = tracked('openSync', (_p: string): number => 987654), fermer = tracked('closeSync', (_fd: number): void => undefined);
  ouvrir('C:\\a\\b.txt'); expect(opTarget(987654)).toBe('C:\\a\\b.txt');
  fermer(987654); expect(opTarget(987654)).toBe('descripteur 987654');
});

test('traceSyncOps : les imports nommés de node:fs et node:child_process des autres modules sont suivis', async () => {
  const f = join(dir, 'd.perf.log'); const cible = join(dir, 'cible.txt');
  const src = `import { readFileSync, writeFileSync } from 'node:fs'; import { execFileSync } from 'node:child_process';
    import { startStallWatch, traceSyncOps } from ${JSON.stringify(new URL('../src/stall.ts', import.meta.url).href)};
    const w = startStallWatch(${JSON.stringify(f)}, { slowOpMs: 0 }); traceSyncOps(); traceSyncOps();
    writeFileSync(${JSON.stringify(cible)}, 'x'); if (readFileSync(${JSON.stringify(cible)}, 'utf8') !== 'x') process.exit(3);
    execFileSync(process.execPath, ['-e', '0']); await w.stop();`;
  const code = await new Promise<number | null>((ok) => { spawn(process.execPath, ['--input-type=module', '-e', src], { windowsHide: true, stdio: 'ignore' }).on('exit', ok); });
  expect(code).toBe(0);
  const log = read(f);
  expect(log.split(cible).length - 1).toBe(2);          // une ligne par appel, pas deux (appel suivi une seule fois)
  expect(log).toContain(`appel lent : writeFileSync ${cible} : `);
  expect(log).toContain(`appel lent : readFileSync ${cible} : `);
  expect(log).toMatch(/appel lent : execFileSync .*node(\.exe)? -e 0 : \d+ ms/);
}, 30000);

test('boucle libre : aucune ligne', async () => {
  // Une boucle libre n'écrit rien. Sur un poste chargé, le fil principal peut se figer tout seul plus de 500 ms pendant
  // l'essai, et le guetteur a alors raison de l'écrire : on recommence, une trace vide sur un essai suffit.
  let log = '';
  for (let i = 0; i < 5; i++) {
    const f = join(dir, `b${i}.perf.log`);
    const w = startStallWatch(f, { thresholdMs: 500, everyMs: 100, beatMs: 50 });
    await sleep(1200); await w.stop();
    log = read(f);
    if (log === '') break;
  }
  expect(log).toBe('');
}, 30000);

test('serveur réel : une ligne de démarrage par lancement, phases jusqu\'au 1er état', async () => {
  // Port libre et profil vide À LUI : jamais le port fixe de la parité, qu'une autre suite peut tenir au même moment.
  const port = await new Promise<number>((ok) => { const t = createServer().listen(0, '127.0.0.1', () => { const a = t.address() as AddressInfo; t.close(() => ok(a.port)); }); });
  const home = join(dir, 'home'); const temp = join(dir, 'tmp');
  for (const d of [join(home, '.claude'), join(home, 'AppData', 'Local'), temp]) mkdirSync(d, { recursive: true });
  const f = join(temp, `sessions-desk-node-${port}.perf.log`);
  const proc = spawn(process.execPath, [join(REPO, 'server', 'src', 'main.ts'), '--port', String(port), '--no-background', '--tailscale', ''],
    { env: { ...process.env, USERPROFILE: home, LOCALAPPDATA: join(home, 'AppData', 'Local'), TEMP: temp, TMP: temp }, windowsHide: true, stdio: 'ignore' });
  try {
    await until(() => read(f).includes('1er état'), 30000);
    expect(read(f)).toMatch(/démarrage( LENT)? : modules \d+ ms · préparation \d+ ms · protocole \d+ ms · identité \d+ ms · purge \d+ ms · écoute \d+ ms · 1er état \d+ ms · total \d+ ms \(CPU \d+ ms, /);
    expect(Number(/modules (\d+) ms/.exec(read(f))![1])).toBeGreaterThan(0);   // le chargement des modules compte, depuis le lancement
  } finally { proc.kill(); }
}, 60000);
