// Le veilleur de la démo (scripts/demo-watch.ts) : quand le process qu'il surveille disparaît, même tué sans préavis,
// il arrête le serveur nommé et efface le dossier. Process et dossier factices : aucune démo n'est lancée.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, expect, test } from 'vitest';
import { REPO } from './helpers.ts';

const WATCH = join(REPO, 'server', 'scripts', 'demo-watch.ts');
const idle = (): ChildProcess => spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true });
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };
const until = async (ok: () => boolean, ms = 20000): Promise<boolean> => { for (const end = Date.now() + ms; Date.now() < end && !ok();) await sleep(100); return ok(); };
const started: ChildProcess[] = []; const dirs: string[] = [];
afterEach(() => { for (const p of started.splice(0)) p.kill('SIGKILL'); for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function setup(): { parent: ChildProcess; server: ChildProcess; dir: string; watch: ChildProcess } {
  const dir = mkdtempSync(join(tmpdir(), 'sd-demo-watch-')); dirs.push(dir);
  mkdirSync(join(dir, 'home', '.claude'), { recursive: true }); writeFileSync(join(dir, 'home', '.claude', 'x.json'), '{}');
  const parent = idle(), server = idle();
  const watch = spawn(process.execPath, [WATCH, String(parent.pid), String(server.pid), dir], { stdio: 'ignore', windowsHide: true });
  started.push(parent, server, watch);
  return { parent, server, dir, watch };
}

test('tant que la démo vit : dossier et serveur intacts', async () => {
  const s = setup();
  await sleep(2500);
  expect(existsSync(join(s.dir, 'home', '.claude', 'x.json'))).toBe(true);
  expect(alive(s.server.pid!)).toBe(true);
  expect(s.watch.exitCode).toBeNull();
}, 30000);

test('démo tuée sans préavis : serveur arrêté, dossier effacé, le veilleur s\'arrête', async () => {
  const s = setup();
  await sleep(1500);
  s.parent.kill('SIGKILL');
  expect(await until(() => !existsSync(s.dir))).toBe(true);
  expect(await until(() => !alive(s.server.pid!))).toBe(true);
  expect(await until(() => s.watch.exitCode !== null)).toBe(true);
}, 60000);

test('sans arguments : refus', async () => {
  const w = spawn(process.execPath, [WATCH], { stdio: 'ignore', windowsHide: true }); started.push(w);
  expect(await until(() => w.exitCode !== null)).toBe(true);
  expect(w.exitCode).toBe(1);
}, 30000);
