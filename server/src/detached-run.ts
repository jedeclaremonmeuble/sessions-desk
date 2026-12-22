// LANCEMENT DÉTACHÉ D'UN `claude -p` — ce que les passes des automates (automation-run.ts) ont en commun avec tout
// autre `claude -p` que le serveur lance et doit retrouver après son propre redémarrage : la commande part détachée,
// son entrée et sa sortie sont des fichiers d'un dossier (`.pass-in`, `.pass-out`), on sait dire si son pid vit encore,
// l'arrêter, et lire ce qu'elle a imprimé. Rien ici ne connaît un automate, un créneau ni un historique. Les tâches
// sans terminal lancées à la demande (headless.ts) s'en servent aussi : elles gardent en plus la sortie d'erreur
// (`errFile`) et arrêtent l'arbre entier du process (`killTree`).
import { execFile, execFileSync, spawn } from 'node:child_process';
import { closeSync, openSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

const MAX_OUT = 8 * 1024 * 1024;
/** Fichiers de service d'un lancement, dans son dossier : le prompt, la sortie de `claude`. */
export const IN = '.pass-in'; export const OUT = '.pass-out';

/** Ce que `claude -p --output-format json` a imprimé : réponse, session, coût ; null si illisible. Pure. */
export function readClaudeOut(out: string): { result: string; sessionId: string | null; costUsd: number | null; isError: boolean } | null {
  try {
    const j = JSON.parse(out.trim()) as Record<string, unknown>;
    if (!j || typeof j !== 'object' || Array.isArray(j)) return null;
    return {
      result: typeof j.result === 'string' ? j.result : '', sessionId: typeof j.session_id === 'string' ? j.session_id : null,
      costUsd: typeof j.total_cost_usd === 'number' && Number.isFinite(j.total_cost_usd) ? Math.round(j.total_cost_usd * 100) / 100 : null, isError: j.is_error === true,
    };
  } catch { return null; }
}

/** `interrupted` : passe reprise après un redémarrage du serveur, disparue sans avoir rien répondu. */
export interface RunEnd { code: number | null; out: string; timedOut: boolean; error?: string; interrupted?: boolean }

/** `pid` : appelé dès que la commande est partie, avec son pid (le témoin de la passe le garde). `errFile` : nom
 *  d'un fichier du dossier où va la sortie d'erreur de la commande ; absent, elle est perdue. */
export type RunSpawn = (exe: string, args: string[], cwd: string, prompt: string, timeoutMs: number, runDir: string, pid?: (pid: number) => void, errFile?: string) => Promise<RunEnd>;

/** Ce que la passe a imprimé dans `.pass-out` ; vide si le fichier n'est pas là. */
export function readOut(runDir: string): string {
  try { const f = join(runDir, OUT); return statSync(f).size > MAX_OUT ? '' : readFileSync(f, 'utf8'); } catch { return ''; }
}

/** `claude -p` DÉTACHÉ, entrée et sortie dans des fichiers du dossier de la passe : il survit au serveur qui le
 *  lance. Arrêté au délai. Jamais de shell. */
export const spawnDetached: RunSpawn = (exe, args, cwd, prompt, timeoutMs, runDir, pid, errFile) => new Promise((ok) => {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const k of ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SSE_PORT']) delete env[k];
  let child; const fds: number[] = [];
  try {
    writeFileSync(join(runDir, IN), prompt, 'utf8');
    fds.push(openSync(join(runDir, IN), 'r')); fds.push(openSync(join(runDir, OUT), 'w'));
    if (errFile) fds.push(openSync(join(runDir, errFile), 'w'));
    child = spawn(exe, args, { cwd, windowsHide: true, detached: true, stdio: [fds[0]!, fds[1]!, errFile ? fds[2]! : 'ignore'], env });
  } catch (e) { ok({ code: null, out: '', timedOut: false, error: (e as Error).message }); return; }
  finally { for (const fd of fds) try { closeSync(fd); } catch { /* déjà fermé */ } }
  let timedOut = false; let done = false;
  const end = (r: RunEnd): void => { if (done) return; done = true; clearTimeout(t); ok(r); };
  const t = setTimeout(() => { timedOut = true; try { child.kill(); } catch { /* déjà finie */ } }, timeoutMs);
  t.unref();
  child.once('error', (e) => end({ code: null, out: '', timedOut, error: e.message }));
  child.once('close', (code) => end({ code: code ?? -1, out: readOut(runDir), timedOut }));
  if (typeof child.pid === 'number') try { pid?.(child.pid); } catch { /* sans témoin : la passe ne sera pas reprise */ }
  child.unref();
});

/** Le process `pid` existe-t-il encore ? */
export const pidAlive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; } };

/** Arrête la passe reprise `pid`, si ce pid est encore un `claude` (ou le `node` qui le porte) : un pid se
 *  réattribue, et rien d'autre ne doit être arrêté ici. */
export const killClaude = (pid: number, exe: string): void => {
  try {
    const name = (process.platform === 'win32'
      ? execFileSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true, timeout: 10000 }).split(',')[0] ?? ''
      : execFileSync('ps', ['-p', String(pid), '-o', 'comm='], { encoding: 'utf8', timeout: 10000 })).replace(/"/g, '').trim().toLowerCase();
    const want = basename(exe).toLowerCase().replace(/\.(exe|cmd)$/, '');
    if (name && (name.includes(want) || name.includes('claude') || /^node(\.exe)?$/.test(basename(name)))) process.kill(pid);
  } catch { /* plus là, ou illisible : on ne tue pas à l'aveugle */ }
};

/** Arrête `pid` ET ce qu'il a lancé (serveurs MCP, commandes) : `taskkill /T /F` sous Windows, le groupe du process
 *  ailleurs (une commande partie détachée mène le sien). Ne vérifie RIEN : à l'appelant de savoir que ce pid est
 *  bien le sien. Asynchrone ; rend vrai si l'ordre est parti sans erreur. */
export const killTree = (pid: number): Promise<boolean> => new Promise((ok) => {
  if (process.platform === 'win32') { execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 15000 }, (e) => ok(!e)); return; }
  try { process.kill(-pid, 'SIGTERM'); ok(true); } catch { try { process.kill(pid, 'SIGTERM'); ok(true); } catch { ok(false); } }
});
