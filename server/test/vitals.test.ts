// Signes vitaux du poste : relevé serveur (vitals.ts), seuils (modules.ts) et cases de la page (vitalsView, extraite
// du fichier servi comme dans page-pure.test.ts). Aucun PowerShell lancé : le relevé système est injecté.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { DEFAULT_VITALS, parseVitalsLevels } from '../src/modules.ts';
import { VitalsProbe, cpuPct, parseSystemSample, type SystemRunner } from '../src/vitals.ts';

describe('relevé système', () => {
  test('mémoire engageable en Go, processus regroupés', () => {
    const s = parseSystemSample(JSON.stringify({ free: 92 * 1024 ** 2, total: 167 * 1024 ** 2, procs: [{ n: 'claude', c: 46, b: 32.6 * 1024 ** 3 }, { n: 'pwsh', c: 224, b: 12.5 * 1024 ** 3 }] }));
    expect(s).toEqual({ commit: { freeGb: 92, totalGb: 167 }, procs: [{ name: 'claude', count: 46, gb: 32.6 }, { name: 'pwsh', count: 224, gb: 12.5 }], selfMb: null });
  });

  test('un seul processus : rendu sans tableau par ConvertTo-Json', () => {
    expect(parseSystemSample('{"free":1048576,"total":2097152,"procs":{"n":"node","c":1,"b":1073741824}}')!.procs).toEqual([{ name: 'node', count: 1, gb: 1 }]);
  });

  test('forme inattendue : ce qui est lisible, jamais une exception', () => {
    expect(parseSystemSample('pas du json')).toBeNull();
    expect(parseSystemSample('[]')).toBeNull();
    expect(parseSystemSample('{"free":"x","total":10}')).toBeNull();
    expect(parseSystemSample('{"free":20,"total":10,"procs":[{"n":"a","c":1,"b":0}]}')).toEqual({ commit: null, procs: [{ name: 'a', count: 1, gb: 0 }], selfMb: null });   // libre > total : mesure incohérente
    expect(parseSystemSample('{"free":1,"total":2,"procs":[{"n":"","c":1,"b":1},{"c":1,"b":1},null]}')!.procs).toEqual([]);
  });
});

describe('charge du processeur', () => {
  test('part du temps non oisif entre deux relevés', () => {
    expect(cpuPct({ idle: 100, total: 200 }, { idle: 175, total: 300 })).toBe(25);
    expect(cpuPct({ idle: 0, total: 0 }, { idle: 0, total: 50 })).toBe(100);
  });
  test('premier relevé, ou aucun temps écoulé : inconnue', () => {
    expect(cpuPct(null, { idle: 1, total: 2 })).toBeNull();
    expect(cpuPct({ idle: 1, total: 2 }, { idle: 1, total: 2 })).toBeNull();
  });
});

describe('sonde', () => {
  const sample = JSON.stringify({ free: 10 * 1024 ** 2, total: 100 * 1024 ** 2, procs: [{ n: 'node', c: 3, b: 2 * 1024 ** 3 }] });

  test('rien avant le premier passage, puis le relevé léger et le relevé système', () => {
    const calls: number[] = []; let reply: ((out: string | null) => void) | null = null;
    const runner: SystemRunner = (done) => { calls.push(1); reply = done; };
    const p = new VitalsProbe({ runner });
    expect(p.view()).toBeNull();
    p.maybeRun(1_000_000);
    expect(p.view()).toMatchObject({ at: 1_000_000, cpu: null, commit: null, procs: [] });
    expect(p.view()!.ram.totalGb).toBeGreaterThan(0);
    reply!(sample);
    expect(p.view()).toMatchObject({ commit: { freeGb: 10, totalGb: 100, at: 1_000_000 }, procs: [{ name: 'node', count: 3, gb: 2 }] });
    expect(calls.length).toBe(1);
  });

  test('cadences : léger toutes les 15 s, système toutes les 60 s, jamais deux relevés système à la fois', () => {
    let n = 0; const pending: ((out: string | null) => void)[] = [];
    const p = new VitalsProbe({ runner: (done) => { n++; pending.push(done); } });
    p.maybeRun(1_000_000); p.maybeRun(1_010_000);
    expect(p.view()!.at).toBe(1_000_000);
    p.maybeRun(1_015_000);
    expect(p.view()!.at).toBe(1_015_000);
    p.maybeRun(1_070_000);
    expect(n).toBe(1);   // le premier n'est pas revenu
    pending[0]!(null);   // en échec : le relevé précédent reste
    expect(p.view()!.commit).toBeNull();
    p.maybeRun(1_130_000);
    expect(n).toBe(2);
    pending[1]!(sample);
    expect(p.view()!.commit).toMatchObject({ freeGb: 10, at: 1_130_000 });
  });

  test('hors Windows : pas de relevé système, les cases légères seules', () => {
    const p = new VitalsProbe({ runner: null });
    p.maybeRun(5_000_000);
    expect(p.view()).toMatchObject({ commit: null, procs: [] });
  });

  test('disque illisible : pas de case, pas d\'exception', () => {
    const p = new VitalsProbe({ runner: null, diskPath: 'Z:\\dossier\\qui\\n-existe\\pas' });
    p.maybeRun(5_000_000);
    expect(p.view()!.disk).toBeNull();
  });
});

describe('seuils ui.vitals', () => {
  test('valeurs par défaut', () => {
    expect(parseVitalsLevels(undefined)).toEqual({ ...DEFAULT_VITALS });
    expect(parseVitalsLevels('x')).toEqual({ ...DEFAULT_VITALS });
  });
  test('une paire incohérente retombe sur sa paire par défaut, l\'autre est gardée', () => {
    expect(parseVitalsLevels({ commitWarnGb: 24, commitAlertGb: 16, diskWarnGb: 10, diskAlertGb: 30 })).toEqual({ commitWarnGb: 24, commitAlertGb: 16, diskWarnGb: 20, diskAlertGb: 15 });
    expect(parseVitalsLevels({ commitWarnGb: 0, commitAlertGb: -3 })).toEqual({ ...DEFAULT_VITALS });
  });
});

// ───── Page ─────
const js = readFileSync(fileURLToPath(new URL('../../page/app.js', import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
const grab = (name: string): string => { const m = js.match(new RegExp('\\nfunction ' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n')); if (!m) throw new Error(name + ' introuvable dans la page'); return m[0]; };
const grabConst = (name: string): string => { const m = js.match(new RegExp('\\nconst ' + name + ' = [\\s\\S]*?;\\n')); if (!m) throw new Error(name + ' introuvable dans la page'); return m[0]; };
type Cell = { key: string; big: string; label: string; level: string; tip: string };
const vitalsView = new Function(grabConst('LOCALE') + grabConst('VITALS_STALE') + grab('vitalsView') + '\nreturn vitalsView;')() as (v: unknown, levels: unknown, now: number) => { cells: Cell[]; stale: boolean; procs: string[]; tip: string } | null;

describe('vitalsView', () => {
  const NOW = 1_800_000_000_000;
  const base = { at: NOW, ram: { freeGb: 64, totalGb: 128 }, cpu: 12, disk: { freeGb: 24.4, totalGb: 475 }, commit: { freeGb: 87.7, totalGb: 167.1, at: NOW }, procs: [{ name: 'claude', count: 46, gb: 32.6 }] };
  const levels = (v: unknown, l?: unknown) => Object.fromEntries(vitalsView(v, l, NOW)!.cells.map((c) => [c.key, c.level]));

  test('pas de relevé : pas de ligne', () => {
    expect(vitalsView(null, null, NOW)).toBeNull();
    expect(vitalsView(undefined, null, NOW)).toBeNull();
  });

  test('quatre cases, dans l\'ordre, avec les processus en infobulle', () => {
    const v = vitalsView(base, null, NOW)!;
    expect(v.cells.map((c) => c.key)).toEqual(['commit', 'disk', 'ram', 'cpu']);
    expect(v.cells.map((c) => c.big.replace(/\s/g, ' '))).toEqual(['87,7 Go', '24,4 Go', '50 %', '12 %']);
    expect(v.procs).toEqual([expect.stringContaining('claude ×46')]);
    expect(v.tip).toContain('claude ×46');
    expect(v.stale).toBe(false);
  });

  test('seuils en Go libres : orange sous l\'avertissement, rouge sous l\'alerte', () => {
    expect(levels(base)).toEqual({ commit: 'idle', disk: 'idle', ram: 'idle', cpu: 'idle' });
    expect(levels({ ...base, commit: { freeGb: 11.9, totalGb: 167, at: NOW }, disk: { freeGb: 19, totalGb: 475 } })).toMatchObject({ commit: 'ask', disk: 'ask' });
    expect(levels({ ...base, commit: { freeGb: 7.9, totalGb: 167, at: NOW }, disk: { freeGb: 14.9, totalGb: 475 } })).toMatchObject({ commit: 'waiting', disk: 'waiting' });
    expect(levels({ ...base, commit: { freeGb: 12, totalGb: 167, at: NOW } }).commit).toBe('idle');
  });

  test('seuils du poste (ui.vitals)', () => {
    expect(levels(base, { commitWarnGb: 100, commitAlertGb: 50, diskWarnGb: 30, diskAlertGb: 25 })).toMatchObject({ commit: 'ask', disk: 'waiting' });
  });

  test('mesure absente : la case n\'existe pas', () => {
    expect(vitalsView({ ...base, commit: null, disk: null, cpu: null }, null, NOW)!.cells.map((c) => c.key)).toEqual(['ram']);
  });

  test('mémoire vive : orange à 85 %, rouge à 95 %', () => {
    expect(levels({ ...base, ram: { freeGb: 19, totalGb: 128 } }).ram).toBe('ask');
    expect(levels({ ...base, ram: { freeGb: 6, totalGb: 128 } }).ram).toBe('waiting');
  });

  test('relevé de plus de 3 min : estompé', () => {
    expect(vitalsView({ ...base, at: NOW - 181_000 }, null, NOW)!.stale).toBe(true);
    expect(vitalsView({ ...base, at: NOW - 179_000 }, null, NOW)!.stale).toBe(false);
  });
});
