// WATCHER OF THE DEMO (scripts/demo.ts starts it, detached): killed without notice, the demo runs none of its exit
// code. This process waits for the demo to be gone, then stops the demo's server and removes the demo's folder.
//
//   node scripts/demo-watch.ts <pid of the demo> <pid of its server, or 0> <folder to remove>
import { existsSync, rmSync } from 'node:fs';

const [parent, server, dir] = [Number(process.argv[2]), Number(process.argv[3]), process.argv[4] ?? ''];
if (!parent || !dir) { console.error('usage: demo-watch.ts <pid> <server pid|0> <folder>'); process.exit(1); }

const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; } };
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

while (alive(parent)) await sleep(500);
if (server) { try { process.kill(server); } catch { /* already gone */ } }
// The fake consoles end by themselves (--parent) and the server takes a moment to die: until then files are held.
for (let i = 0; i < 60 && existsSync(dir); i++) {
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* still held */ }
  if (existsSync(dir)) await sleep(500);
}
