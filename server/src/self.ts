// CE QUE LE SERVEUR CONSOMME LUI-MÊME : mémoire, processeur, retard de sa boucle d'événements. Les signes vitaux
// (vitals.ts) disent l'état du poste ; quand la page devient lente, il faut aussi savoir si c'est le serveur qui a
// grossi ou qui ne répond plus. Relevé avec le relevé léger des signes vitaux (15 s), porté par `vitals.self`.
//
// Deux usages :
//  - la page : une case « serveur » sur la ligne des signes vitaux (selfCell dans page/app.js) ;
//  - APRÈS une relance, quand les chiffres vivants sont perdus : une ligne « serveur : … » toutes les 5 min dans la
//    trace de performance (stall.ts), à côté des gels et des lectures lentes de la même période.
//
// Lire les chiffres : le TAS est ce que tient le code JavaScript (listes, caches, index) ; les TAMPONS sont les
// contenus de fichiers gardés (dont ceux de la garde de lecture, slowfs.ts) ; le RÉSERVÉ est ce que Windows compte
// contre la mémoire engageable du poste — c'est lui qui pèse sur les autres programmes, et il vient du relevé système.
import { guardStats } from './slowfs.ts';
import { perfNote, takeLoopLag } from './stall.ts';

export interface SelfView {
  at: number;
  /** Démarrage du process. */
  startedAt: number;
  /** Mémoire résidente (en mémoire vive), en Mo. */
  rssMb: number;
  /** Tas JavaScript utilisé, et réservé par le moteur. */
  heapMb: number; heapTotalMb: number;
  /** Tampons hors tas (contenus de fichiers, mémoire partagée). */
  buffersMb: number;
  /** Mémoire réservée auprès du système (Windows, relevé système) ; null tant qu'il n'est pas revenu, ou ailleurs. */
  commitMb: number | null;
  /** Processeur pris par le serveur depuis le relevé précédent, en % d'un cœur ; null au premier relevé. */
  cpu: number | null;
  /** Pire retard de la boucle d'événements sur les 5 dernières minutes, en ms. */
  lagMs: number;
  /** Fichiers dont la garde de lecture retient la valeur précédente ; null garde éteinte. */
  kept: { files: number; mb: number } | null;
  /** Croissance de la mémoire (réservée, sinon résidente) sur la dernière heure, en Mo par heure ; null avant 10 min de mesures. */
  growthMb: number | null;
}

const MB = 1024 ** 2;
const mb = (n: number): number => Math.round(n / MB);
const LAG_WINDOW_MS = 5 * 60_000, TREND_WINDOW_MS = 60 * 60_000, TREND_MIN_MS = 10 * 60_000, TREND_EVERY_MS = 60_000, LOG_EVERY_MS = 5 * 60_000;

/** Pur : pente entre le plus ancien point gardé et le dernier, en Mo par heure ; null sous `minMs` d'écart. */
export function growthPerHour(points: { at: number; mb: number }[], minMs = TREND_MIN_MS): number | null {
  const a = points[0], b = points[points.length - 1];
  if (!a || !b || b.at - a.at < minMs) return null;
  return Math.round((b.mb - a.mb) / ((b.at - a.at) / 3_600_000));
}

/** Pur : durée courte pour la trace (« 42 min », « 3 h 05 », « 2 j 4 h »). */
export function uptimeText(ms: number): string {
  const m = Math.max(0, Math.floor(ms / 60_000));
  if (m < 60) return `${m} min`;
  if (m < 1440) return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
  return `${Math.floor(m / 1440)} j ${Math.floor((m % 1440) / 60)} h`;
}

/** Pur : la ligne de la trace de performance. */
export function selfLine(v: SelfView): string {
  const parts = [
    ...(v.commitMb !== null ? [`réservé ${v.commitMb} Mo`] : []),
    `résident ${v.rssMb} Mo`, `tas ${v.heapMb}/${v.heapTotalMb} Mo`, `tampons ${v.buffersMb} Mo`,
    ...(v.kept ? [`lectures gardées ${v.kept.files} (${v.kept.mb} Mo)`] : []),
    ...(v.growthMb !== null ? [`${v.growthMb >= 0 ? '+' : ''}${v.growthMb} Mo/h`] : []),
    ...(v.cpu !== null ? [`CPU ${v.cpu} %`] : []),
    `boucle en retard de ${v.lagMs} ms au pire`, `démarré depuis ${uptimeText(v.at - v.startedAt)}`,
  ];
  return `serveur : ${parts.join(' · ')}`;
}

export interface SelfSources {
  memory: () => { rss: number; heapUsed: number; heapTotal: number; arrayBuffers: number };
  /** Temps processeur consommé par le process depuis son démarrage, en ms. */
  cpuMs: () => number;
  lag: () => number;
  kept: () => { files: number; bytes: number } | null;
  log: (line: string) => void;
  startedAt: number;
}
const REAL: SelfSources = {
  memory: () => process.memoryUsage(),
  cpuMs: () => { const c = process.cpuUsage(); return (c.user + c.system) / 1000; },
  lag: takeLoopLag, kept: guardStats, log: perfNote,
  startedAt: Date.now() - Math.round(process.uptime() * 1000),
};

export class SelfProbe {
  readonly #s: SelfSources;
  #view: SelfView | null = null;
  #cpu: { at: number; ms: number } | null = null;
  #lags: { at: number; ms: number }[] = [];
  #trend: { at: number; mb: number }[] = [];
  #commitMb: number | null = null;
  #loggedAt = 0;

  constructor(sources: Partial<SelfSources> = {}) { this.#s = { ...REAL, ...sources }; }

  view(): SelfView | null { return this.#view; }

  /** Mémoire réservée lue par le relevé système (vitals.ts), en Mo. */
  setCommit(commitMb: number | null): void {
    if (commitMb === null) return;
    if (this.#commitMb === null) this.#trend = [];   // la pente ne compare pas une mémoire résidente à une mémoire réservée
    this.#commitMb = commitMb;
    if (this.#view) this.#view = { ...this.#view, commitMb };
  }

  /** Un relevé ; ne lève jamais (appelé par la boucle d'état). */
  sample(now: number): void {
    try {
      const m = this.#s.memory(), cpuMs = this.#s.cpuMs();
      const cpu = this.#cpu && now > this.#cpu.at ? Math.max(0, Math.round((cpuMs - this.#cpu.ms) / (now - this.#cpu.at) * 100)) : null;
      this.#cpu = { at: now, ms: cpuMs };
      this.#lags.push({ at: now, ms: this.#s.lag() });
      this.#lags = this.#lags.filter((l) => now - l.at < LAG_WINDOW_MS);
      const main = this.#commitMb ?? mb(m.rss);
      const last = this.#trend[this.#trend.length - 1];
      if (!last || now - last.at >= TREND_EVERY_MS) this.#trend.push({ at: now, mb: main });
      this.#trend = this.#trend.filter((p) => now - p.at <= TREND_WINDOW_MS);
      const k = this.#s.kept();
      this.#view = {
        at: now, startedAt: this.#s.startedAt, rssMb: mb(m.rss), heapMb: mb(m.heapUsed), heapTotalMb: mb(m.heapTotal), buffersMb: mb(m.arrayBuffers),
        commitMb: this.#commitMb, cpu, lagMs: Math.max(0, ...this.#lags.map((l) => l.ms)), kept: k ? { files: k.files, mb: mb(k.bytes) } : null,
        growthMb: growthPerHour(this.#trend),
      };
      if (now - this.#loggedAt >= LOG_EVERY_MS) { this.#loggedAt = now; this.#s.log(selfLine(this.#view)); }
    } catch { /* un relevé manqué garde le précédent */ }
  }
}
