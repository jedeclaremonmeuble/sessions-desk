// Ce que le serveur consomme lui-même (self.ts) : relevé, pente, ligne de la trace, et la case « serveur » de la
// page (vitalsView, extraite du fichier servi comme dans vitals.test.ts). Aucune mesure réelle : les sources sont injectées.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { SelfProbe, growthPerHour, selfLine, uptimeText } from '../src/self.ts';
import { guardStats } from '../src/slowfs.ts';
import { perfNote, takeLoopLag } from '../src/stall.ts';
import { VitalsProbe, parseSystemSample, systemScript } from '../src/vitals.ts';

const MB = 1024 ** 2;
const probe = (o: { rss: () => number; cpu?: () => number; lag?: () => number; lines?: string[] }): SelfProbe => new SelfProbe({
  memory: () => ({ rss: o.rss() * MB, heapUsed: 180 * MB, heapTotal: 220 * MB, arrayBuffers: 40 * MB }),
  cpuMs: o.cpu ?? (() => 0), lag: o.lag ?? (() => 0), kept: () => ({ files: 812, bytes: 140 * MB }), log: (l) => { o.lines?.push(l); }, startedAt: 1_000_000 - 64 * 60_000,
});

describe('relevé du serveur', () => {
  test('mémoire en Mo, processeur en % d\'un cœur depuis le relevé précédent', () => {
    let cpu = 1000; const p = probe({ rss: () => 296, cpu: () => cpu });
    expect(p.view()).toBeNull();
    p.sample(1_000_000);
    expect(p.view()).toEqual({ at: 1_000_000, startedAt: 1_000_000 - 64 * 60_000, rssMb: 296, heapMb: 180, heapTotalMb: 220, buffersMb: 40, commitMb: null, cpu: null, lagMs: 0, kept: { files: 812, mb: 140 }, growthMb: null });
    cpu += 3000; p.sample(1_015_000);
    expect(p.view()!.cpu).toBe(20);
  });

  test('retard de la boucle : le pire des 5 dernières minutes', () => {
    let lag = 0; const p = probe({ rss: () => 100, lag: () => lag });
    lag = 3200; p.sample(1_000_000); lag = 40; p.sample(1_015_000);
    expect(p.view()!.lagMs).toBe(3200);
    p.sample(1_000_000 + 5 * 60_000);
    expect(p.view()!.lagMs).toBe(40);
  });

  test('croissance par heure : rien avant 10 min, puis la pente sur une heure au plus', () => {
    let rss = 300; const p = probe({ rss: () => rss });
    p.sample(0); rss = 340; p.sample(5 * 60_000);
    expect(p.view()!.growthMb).toBeNull();
    rss = 400; p.sample(30 * 60_000);
    expect(p.view()!.growthMb).toBe(200);
    expect(growthPerHour([{ at: 0, mb: 900 }, { at: 3_600_000, mb: 600 }])).toBe(-300);
    expect(growthPerHour([])).toBeNull();
  });

  test('mémoire réservée : vient du relevé système, et la pente repart de cette mesure', () => {
    const p = probe({ rss: () => 300 });
    p.sample(0); p.sample(20 * 60_000);
    expect(p.view()!.growthMb).toBe(0);
    p.setCommit(1236);
    expect(p.view()!.commitMb).toBe(1236);
    p.sample(21 * 60_000);
    expect(p.view()).toMatchObject({ commitMb: 1236, growthMb: null });   // pas de pente entre résident et réservé
    p.setCommit(null);
    expect(p.view()!.commitMb).toBe(1236);
  });

  test('trace : une ligne au premier relevé, puis toutes les 5 min', () => {
    const lines: string[] = []; const p = probe({ rss: () => 296, lines });
    p.sample(1_000_000); p.sample(1_015_000); p.sample(1_000_000 + 5 * 60_000);
    expect(lines.length).toBe(2);
    expect(lines[0]).toBe('serveur : résident 296 Mo · tas 180/220 Mo · tampons 40 Mo · lectures gardées 812 (140 Mo) · boucle en retard de 0 ms au pire · démarré depuis 1 h 04');
    expect(selfLine({ ...p.view()!, commitMb: 1236, growthMb: -12, cpu: 4 })).toContain('réservé 1236 Mo · résident 296 Mo');
    expect(selfLine({ ...p.view()!, growthMb: 410, cpu: 4 })).toContain('+410 Mo/h · CPU 4 %');
    expect([uptimeText(42 * 60_000), uptimeText(185 * 60_000), uptimeText(52 * 3_600_000)]).toEqual(['42 min', '3 h 05', '2 j 4 h']);
  });

  test('une source qui lève : le relevé précédent reste', () => {
    let boom = false; const p = probe({ rss: () => { if (boom) throw new Error('illisible'); return 296; } });
    p.sample(1_000_000); boom = true; p.sample(1_015_000);
    expect(p.view()!.at).toBe(1_000_000);
  });

  test('sources réelles : des nombres plausibles, sans guetteur ni garde de lecture', () => {
    const p = new SelfProbe(); p.sample(Date.now());
    const v = p.view()!;
    expect(v.rssMb).toBeGreaterThan(10);
    expect(v.heapMb).toBeGreaterThan(0);
    expect(v.startedAt).toBeLessThanOrEqual(v.at);
    expect(v.kept).toBeNull();
    expect(guardStats()).toBeNull();
    expect(takeLoopLag()).toBe(0);
    expect(() => perfNote('sans guetteur : rien n\'est écrit')).not.toThrow();
  });
});

describe('avec les signes vitaux', () => {
  test('la sonde porte le relevé du serveur, avec la mémoire réservée du relevé système', () => {
    let reply: ((out: string | null) => void) | null = null;
    const p = new VitalsProbe({ runner: (done) => { reply = done; }, self: probe({ rss: () => 296 }) });
    p.maybeRun(1_000_000);
    expect(p.view()!.self).toMatchObject({ rssMb: 296, commitMb: null });
    reply!(JSON.stringify({ free: 10 * 1024 ** 2, total: 100 * 1024 ** 2, self: 1236 * MB, procs: [] }));
    expect(p.view()!.self).toMatchObject({ rssMb: 296, commitMb: 1236 });
  });

  test('sans sonde du serveur : pas de champ', () => {
    const p = new VitalsProbe({ runner: null, self: null });
    p.maybeRun(1_000_000);
    expect(p.view()!.self).toBeUndefined();
  });

  test('le relevé système vise le process du serveur', () => {
    expect(systemScript(4321)).toContain('Get-Process -Id 4321 ');
    expect(parseSystemSample('{"free":1048576,"total":2097152,"self":null,"procs":[]}')!.selfMb).toBeNull();
    expect(parseSystemSample('{"free":1048576,"total":2097152,"self":2147483648,"procs":[]}')!.selfMb).toBe(2048);
  });
});

// ───── Page ─────
const js = readFileSync(fileURLToPath(new URL('../../page/app.js', import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
const grab = (name: string): string => { const m = js.match(new RegExp('\\nfunction ' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n')); if (!m) throw new Error(name + ' introuvable dans la page'); return m[0]; };
const grabConst = (name: string): string => { const m = js.match(new RegExp('\\nconst ' + name + ' = [\\s\\S]*?;\\n')); if (!m) throw new Error(name + ' introuvable dans la page'); return m[0]; };
type Cell = { key: string; big: string; label: string; level: string; tip: string };
const vitalsView = new Function(grabConst('LOCALE') + grabConst('VITALS_STALE') + grab('vitalsView') + '\nreturn vitalsView;')() as (v: unknown, levels: unknown, now: number) => { cells: Cell[]; tip: string } | null;

describe('vitalsView : la case du serveur', () => {
  const NOW = 1_800_000_000_000;
  const base = { at: NOW, ram: { freeGb: 64, totalGb: 128 }, cpu: 12, disk: null, commit: null, procs: [] };
  const self = { at: NOW, startedAt: NOW - 64 * 60_000, rssMb: 296, heapMb: 180, heapTotalMb: 220, buffersMb: 40, commitMb: 1236, cpu: 4, lagMs: 320, kept: { files: 812, mb: 140 }, growthMb: 410 };
  const cell = (s: unknown): Cell => vitalsView({ ...base, self: s }, null, NOW)!.cells.find((c) => c.key === 'self')!;
  const flat = (t: string): string => t.replace(/\s/g, ' ');

  test('la mémoire réservée, et le détail en infobulle', () => {
    const c = cell(self);
    expect([flat(c.big), c.label, c.level]).toEqual(['1,2 Go', 'serveur', 'idle']);
    expect(flat(c.tip)).toContain('démarré depuis 1 h 04 : 1,2 Go réservés, 296 Mo en mémoire vive ; sur la dernière heure : +410 Mo/h');
    expect(flat(c.tip)).toContain('tas JavaScript 180 Mo sur 220 Mo · tampons 40 Mo · lectures gardées : 812 fichiers, 140 Mo');
    expect(flat(c.tip)).toContain('processeur : 4 % d\'un cœur · boucle : 0,3 s de retard au pire en 5 min');
  });

  test('sans mémoire réservée (hors Windows, premier relevé) : la mémoire résidente', () => {
    const c = cell({ ...self, commitMb: null, growthMb: null, kept: null, cpu: null });
    expect(flat(c.big)).toBe('296 Mo');
    expect(flat(c.tip)).not.toMatch(/réservés|dernière heure|lectures gardées|processeur/);
  });

  test('mémoire qui baisse : la pente est négative', () => {
    expect(flat(cell({ ...self, growthMb: -1536 }).tip)).toContain('sur la dernière heure : −1,5 Go/h');
  });

  test('orange à 2 Go, rouge à 4 Go', () => {
    expect(cell({ ...self, commitMb: 2047 }).level).toBe('idle');
    expect(cell({ ...self, commitMb: 2048 }).level).toBe('ask');
    expect(cell({ ...self, commitMb: 4096 }).level).toBe('waiting');
  });

  test('boucle en retard de 2 s ou plus : la case le dit, sauf si la mémoire alerte déjà', () => {
    const c = cell({ ...self, lagMs: 3200 });
    expect([flat(c.big), c.label, c.level]).toEqual(['3,2 s', 'serveur figé', 'ask']);
    expect(flat(cell({ ...self, lagMs: 3200, commitMb: 5000 }).big)).toBe('4,9 Go');
  });

  test('sans relevé du serveur : pas de case', () => {
    expect(vitalsView(base, null, NOW)!.cells.map((c) => c.key)).toEqual(['ram', 'cpu']);
  });
});
