// Signes vitaux du poste, affichés sous le quota (page : renderVitals) : mémoire engageable, disque, mémoire vive,
// processeur, et les processus qui pèsent le plus. Des dizaines de sessions ouvertes épuisent la mémoire ENGAGEABLE
// (mémoire vive + fichier d'échange, moins ce que les processus ont réservé) bien avant la mémoire vive : c'est elle
// qui fait échouer un lancement (« fichier de pagination insuffisant »), et rien ne la montre d'un coup d'œil.
//
// Deux cadences : ce que Node sait lire seul (mémoire vive, processeur, disque) toutes les 15 s ; ce qui demande le
// système (mémoire engageable, processus — Windows seulement) par un PowerShell détaché toutes les 60 s. Jamais
// bloquant : la boucle d'état n'attend rien, un relevé en échec garde le précédent, qui vieillit (`at`).
import { execFile } from 'node:child_process';
import { statfsSync } from 'node:fs';
import { cpus, freemem, homedir, totalmem } from 'node:os';
import { SelfProbe, type SelfView } from './self.ts';

export interface VitalsProc { name: string; count: number; gb: number }
export interface VitalsView {
  /** Relevé léger (mémoire vive, processeur, disque). */
  at: number;
  ram: { freeGb: number; totalGb: number };
  /** Charge du processeur depuis le relevé précédent, en % ; null au premier relevé. */
  cpu: number | null;
  /** Disque du dossier personnel. */
  disk: { freeGb: number; totalGb: number } | null;
  /** Mémoire engageable ; null hors Windows ou tant que le premier relevé système n'est pas revenu. */
  commit: { freeGb: number; totalGb: number; at: number } | null;
  /** Les processus qui réservent le plus de mémoire, regroupés par nom. */
  procs: VitalsProc[];
  /** Ce que le serveur consomme lui-même (self.ts). */
  self?: SelfView;
}

const GB = 1024 ** 3;
const round1 = (n: number): number => Math.round(n * 10) / 10;
const LIGHT_MS = 15_000, SYSTEM_MS = 60_000, SYSTEM_TIMEOUT_MS = 20_000;

/** Un seul appel : mémoire engageable (Ko), les huit noms de processus qui réservent le plus (octets), et ce que
 *  réserve le serveur lui-même (`pid`, octets). */
export const systemScript = (pid: number): string => [
  '$o = Get-CimInstance Win32_OperatingSystem',
  `$s = (Get-Process -Id ${Math.trunc(pid)} -ErrorAction SilentlyContinue).PagedMemorySize64`,
  '$p = Get-Process | Group-Object ProcessName | ForEach-Object { [pscustomobject]@{ n = $_.Name; c = $_.Count; b = ($_.Group | Measure-Object PagedMemorySize64 -Sum).Sum } } | Sort-Object b -Descending | Select-Object -First 8',
  '[pscustomobject]@{ free = $o.FreeVirtualMemory; total = $o.TotalVirtualMemorySize; self = $s; procs = @($p) } | ConvertTo-Json -Depth 3 -Compress',
].join('; ');

export interface SystemSample { commit: { freeGb: number; totalGb: number } | null; procs: VitalsProc[]; /** Mémoire réservée par le serveur, en Mo. */ selfMb: number | null }

/** Pur : la sortie du relevé système. Une forme inattendue rend ce qui est lisible, jamais une exception. */
export function parseSystemSample(text: string): SystemSample | null {
  let j: unknown; try { j = JSON.parse(text.trim()); } catch { return null; }
  if (!j || typeof j !== 'object' || Array.isArray(j)) return null;
  const o = j as { free?: unknown; total?: unknown; procs?: unknown; self?: unknown };
  const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : null);
  const free = num(o.free), total = num(o.total);
  const commit = free !== null && total !== null && total > 0 && free <= total ? { freeGb: round1(free / 1024 ** 2), totalGb: round1(total / 1024 ** 2) } : null;
  const list = Array.isArray(o.procs) ? o.procs : o.procs && typeof o.procs === 'object' ? [o.procs] : [];   // un seul élément : ConvertTo-Json le rend sans tableau
  const procs: VitalsProc[] = [];
  for (const e of list) {
    const p = e as { n?: unknown; c?: unknown; b?: unknown } | null;
    const c = num(p?.c), b = num(p?.b);
    if (!p || typeof p.n !== 'string' || !p.n || c === null || b === null) continue;
    procs.push({ name: p.n.slice(0, 60), count: Math.round(c), gb: round1(b / GB) });
  }
  const self = num(o.self);
  return commit || procs.length ? { commit, procs: procs.slice(0, 8), selfMb: self !== null && self > 0 ? Math.round(self / 1024 ** 2) : null } : null;
}

export interface CpuTimes { idle: number; total: number }
export function cpuTimes(): CpuTimes {
  let idle = 0, total = 0;
  for (const c of cpus()) { idle += c.times.idle; total += c.times.user + c.times.nice + c.times.sys + c.times.irq + c.times.idle; }
  return { idle, total };
}
/** Pur : charge entre deux relevés, en % entier ; null sans relevé précédent ou sans temps écoulé. */
export function cpuPct(prev: CpuTimes | null, cur: CpuTimes): number | null {
  if (!prev) return null;
  const total = cur.total - prev.total, idle = cur.idle - prev.idle;
  if (!(total > 0)) return null;
  return Math.max(0, Math.min(100, Math.round((1 - idle / total) * 100)));
}

export type SystemRunner = (done: (stdout: string | null) => void) => void;
const windowsRunner: SystemRunner = (done) => {
  execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', systemScript(process.pid)], { timeout: SYSTEM_TIMEOUT_MS, windowsHide: true, maxBuffer: 1 << 20 }, (err, stdout) => done(err ? null : stdout));
};

export class VitalsProbe {
  #view: VitalsView | null = null;
  #cpu: CpuTimes | null = null;
  #lightAt = 0; #systemAt = 0; #running = false;
  readonly #runner: SystemRunner | null;
  readonly #diskPath: string;
  readonly #self: SelfProbe | null;

  constructor(opts: { runner?: SystemRunner | null; diskPath?: string; self?: SelfProbe | null } = {}) {
    this.#self = opts.self !== undefined ? opts.self : new SelfProbe();
    this.#runner = opts.runner !== undefined ? opts.runner : process.platform === 'win32' ? windowsRunner : null;
    this.#diskPath = opts.diskPath ?? homedir();
  }

  view(): VitalsView | null { return this.#view; }

  /** Appelée par la boucle d'état : ne fait rien entre deux cadences, ne lève jamais. */
  maybeRun(now: number): void {
    try { if (now - this.#lightAt >= LIGHT_MS) { this.#lightAt = now; this.#light(now); } } catch { /* un relevé manqué garde le précédent */ }
    if (this.#runner && !this.#running && now - this.#systemAt >= SYSTEM_MS) {
      this.#systemAt = now; this.#running = true;
      try {
        this.#runner((stdout) => {
          this.#running = false;
          const s = stdout === null ? null : parseSystemSample(stdout);
          if (s) this.#self?.setCommit(s.selfMb);
          const self = this.#self?.view();
          if (s && this.#view) this.#view = { ...this.#view, commit: s.commit ? { ...s.commit, at: now } : this.#view.commit, procs: s.procs, ...(self ? { self } : {}) };
        });
      } catch { this.#running = false; }
    }
  }

  #light(now: number): void {
    const cur = cpuTimes(), cpu = cpuPct(this.#cpu, cur); this.#cpu = cur;
    let disk: VitalsView['disk'] = null;
    try { const st = statfsSync(this.#diskPath); disk = { freeGb: round1(st.bavail * st.bsize / GB), totalGb: round1(st.blocks * st.bsize / GB) }; } catch { /* disque illisible : pas de case */ }
    this.#self?.sample(now);
    const self = this.#self?.view();
    this.#view = { at: now, ram: { freeGb: round1(freemem() / GB), totalGb: round1(totalmem() / GB) }, cpu, disk, commit: this.#view?.commit ?? null, procs: this.#view?.procs ?? [], ...(self ? { self } : {}) };
  }
}
