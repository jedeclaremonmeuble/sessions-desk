// Sessions de test dans tmux (macOS, Linux) : un serveur tmux À PART (`-L <nom>`), jamais celui de l'utilisateur.
// Chaque fenêtre lance test/fake-console.mjs sous le nom `claude` (un lien vers node) : c'est le nom que le pilote
// cherche pour dire qu'une session est vivante. Jamais une vraie session.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { REPO, type ConsoleOpts, type Mode } from './helpers.ts';

/** tmux est-il installé ? Sans lui (Windows), les tests sur un vrai tmux sont sautés. */
export const HAS_TMUX = process.platform !== 'win32' && spawnSync('tmux', ['-V'], { stdio: 'ignore' }).status === 0;
const SCRIPT = join(REPO, 'server', 'test', 'fake-console.mjs');

export class TmuxConsole {
  readonly pid: number; readonly title: string; readonly dir: string;
  constructor(pid: number, title: string, dir: string) { this.pid = pid; this.title = title; this.dir = dir; }
  /** Ce que la console a reçu, lecture par lecture. */
  chunks(): { at: number; data: string }[] {
    const f = join(this.dir, 'keys.jsonl');
    if (!existsSync(f)) return [];
    return readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { at: number; data: string });
  }
  typed(): string { return this.chunks().map((c) => c.data).join(''); }
  close(): void { try { process.kill(this.pid); } catch { /* déjà fermée */ } }
}

export class TmuxBench {
  readonly socket = `sd-test-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
  readonly root = mkdtempSync(join(tmpdir(), 'sd-tmux-test-'));
  readonly claude = join(this.root, 'claude');
  #n = 0;
  constructor() { symlinkSync(process.execPath, this.claude); }

  tmux(...args: string[]): string { return execFileSync('tmux', ['-u', '-L', this.socket, ...args], { encoding: 'utf8' }); }

  async open(mode: Mode, opts: ConsoleOpts = {}): Promise<TmuxConsole> {
    const dir = mkdtempSync(join(this.root, 'c-')); const n = this.#n++;
    const title = opts.title ?? `sessions-desk-test-${mode}-${process.pid}-${n}`;
    const cmd = [this.claude, SCRIPT, '--mode', mode, '--log', join(dir, 'keys.jsonl'), '--pidfile', join(dir, 'pid'), '--title', title, '--ttl', String(opts.ttl ?? 120)];
    if (opts.suggestion) cmd.push('--suggestion', opts.suggestion);
    if (opts.noBanner) cmd.push('--no-banner');
    if (opts.text) { writeFileSync(join(dir, 'screen.txt'), opts.text, 'utf8'); cmd.push('--text-file', join(dir, 'screen.txt')); }
    // Première console : elle crée le serveur tmux (et sa session) ; les suivantes sont des fenêtres de plus.
    if (n === 0) this.tmux('new-session', '-d', '-s', 'test', '-x', '100', '-y', '30', ...cmd);
    else this.tmux('new-window', '-d', '-t', 'test', ...cmd);
    const pidFile = join(dir, 'pid');
    for (let i = 0; i < 100 && !existsSync(pidFile); i++) await sleep(100);
    if (!existsSync(pidFile)) throw new Error('console de test non démarrée (10 s)');
    await sleep(200);
    return new TmuxConsole(Number(readFileSync(pidFile, 'utf8')), title, dir);
  }

  close(): void {
    spawnSync('tmux', ['-L', this.socket, 'kill-server'], { stdio: 'ignore' });
    try { rmSync(this.root, { recursive: true, force: true }); } catch { /* fichier encore ouvert */ }
  }
}
