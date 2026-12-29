// Guetteur du poste (watchdog/sessions-desk-node-watchdog.ps1) : quand épargne-t-il un serveur muet ? La fonction
// Get-SpareReason est découpée du script et jouée par pwsh sur un fichier de vitalité écrit ici.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, expect, test } from 'vitest';

const SCRIPT = fileURLToPath(new URL('../watchdog/sessions-desk-node-watchdog.ps1', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'sd-spare-'));
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });
const pwsh = process.platform === 'win32' ? 'pwsh.exe' : 'pwsh';
const hasPwsh = spawnSync(pwsh, ['-NoProfile', '-Command', '1'], { encoding: 'utf8' }).status === 0;

/** Chaque cas : le fichier de vitalité (âge en ms, ou null = absent), l'épargne déjà en cours (minutes), le pid demandé,
 *  et si le port est ouvert (par défaut : oui). */
interface Case { alive: { pid: number; ageMs: number; frozenMs: number; computing: boolean; phase?: string } | null; sparedMin?: number; id: number; listening?: boolean }
function spare(cases: Case[]): string[] {
  const body = cases.map((c, i) => {
    const a = c.alive ? `@{pid=${c.alive.pid};at=$now-${c.alive.ageMs};frozenMs=${c.alive.frozenMs};computing=$${c.alive.computing};phase=${c.alive.phase ? `'${c.alive.phase}'` : '$null'}} | ConvertTo-Json | Set-Content $aliveFile` : 'Remove-Item $aliveFile -ErrorAction SilentlyContinue';
    const s = c.sparedMin === undefined ? 'Remove-Item $sparedFile -ErrorAction SilentlyContinue' : `Set-Content $sparedFile "${c.id} $($now-${c.sparedMin * 60000})"`;
    return `${a}; ${s}; "R${i}=$(Get-SpareReason ${c.id} $${c.listening ?? true})"`;
  }).join('\n');
  const script = `
[Console]::OutputEncoding = [Text.Encoding]::UTF8   # la raison porte des accents : pas la page de code de la console
$ast = [System.Management.Automation.Language.Parser]::ParseFile('${SCRIPT}', [ref]$null, [ref]$null)
$fn = $ast.FindAll({ $args[0] -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $args[0].Name -eq 'Get-SpareReason' }, $true)[0].Extent.Text
$aliveFile = '${join(dir, 'a.json')}'; $sparedFile = '${join(dir, 's')}'; $SlowGraceMinutes = 15
Invoke-Expression $fn
$now = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
${body}`;
  const r = spawnSync(pwsh, ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr);
  return cases.map((_, i) => new RegExp(`^R${i}=(.*)$`, 'm').exec(r.stdout)?.[1]?.trim() ?? '?');
}

test.skipIf(!hasPwsh)('épargné : fil de vitalité frais, attend le disque ; arrêté : autre pid, fil muet, calcul sans fin, délai de grâce dépassé', () => {
  const [wait, other, mute, calc, late, none, calcShort] = spare([
    { alive: { pid: 42, ageMs: 0, frozenMs: 70000, computing: false, phase: 'recherche' }, id: 42 },
    { alive: { pid: 42, ageMs: 0, frozenMs: 70000, computing: false }, id: 43 },
    { alive: { pid: 42, ageMs: 60000, frozenMs: 0, computing: false }, id: 42 },
    { alive: { pid: 42, ageMs: 0, frozenMs: 400000, computing: true }, id: 42 },
    { alive: { pid: 42, ageMs: 0, frozenMs: 70000, computing: false }, sparedMin: 16, id: 42 },
    { alive: null, id: 42 },
    { alive: { pid: 42, ageMs: 0, frozenMs: 60000, computing: true }, sparedMin: 2, id: 42 },
  ]);
  expect(wait).toMatch(/^boucle figée depuis 70 s \(phase recherche\), épargné depuis 0 min sur 15$/);
  expect([other, mute, calc, late, none]).toEqual(['', '', '', '', '']);
  expect(calcShort).toMatch(/épargné depuis 2 min/);   // un calcul court reste épargné : c'est la durée qui compte
}, 60000);

test.skipIf(!hasPwsh)('boucle qui bat : épargné tant que le port n\'est pas ouvert (démarrage), arrêté une fois ouvert (503, comme avant)', () => {
  const [starting, stale, startingLate] = spare([
    { alive: { pid: 42, ageMs: 0, frozenMs: 0, computing: false }, id: 42, listening: false },
    { alive: { pid: 42, ageMs: 0, frozenMs: 0, computing: false }, id: 42, listening: true },
    { alive: { pid: 42, ageMs: 0, frozenMs: 0, computing: false }, sparedMin: 16, id: 42, listening: false },
  ]);
  expect(starting).toBe('démarrage en cours, port pas encore ouvert, épargné depuis 0 min sur 15');
  expect([stale, startingLate]).toEqual(['', '']);
}, 60000);
