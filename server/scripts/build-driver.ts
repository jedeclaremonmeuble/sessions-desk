// Compile le pilote Windows dans .build/driver : `npm run build:driver [-- --no-install]`.
// Le SDK .NET qu'il faut se lit dans le .csproj (TargetFramework). S'il manque — un poste neuf n'a souvent qu'un SDK
// plus ancien, d'où l'erreur NETSDK1045 —, il est installé par winget avant la compilation. Le SDK cohabite avec les
// autres versions. --no-install : n'installe rien et s'arrête en disant quoi faire.
// Code de sortie : celui de `dotnet build`, ou 1 si le SDK manque et n'a pas pu être installé.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(fileURLToPath(import.meta.url), '..', '..', '..');
const CSPROJ = join(REPO, 'driver', 'SessionsDesk.Driver.csproj');
const OUT = join(REPO, '.build', 'driver');

/** Version majeure de .NET visée par le projet (`net10.0-windows…` ⇒ 10), null si illisible. */
export function sdkMajorOf(csproj: string): number | null {
  const m = /<TargetFramework>\s*net(\d+)\.\d/i.exec(csproj);
  return m ? Number(m[1]) : null;
}

/** La sortie de `dotnet --list-sdks` contient-elle un SDK de cette version majeure ? */
export function hasSdk(listSdks: string, major: number): boolean {
  return listSdks.split(/\r?\n/).some(l => l.trim().startsWith(`${major}.`));
}

/** Les dotnet à essayer : celui du PATH, puis celui du dossier d'installation standard (PATH pas encore relu). */
function dotnetCandidates(): string[] {
  const std = process.env.ProgramFiles ? join(process.env.ProgramFiles, 'dotnet', 'dotnet.exe') : null;
  return ['dotnet', ...(std && existsSync(std) ? [std] : [])];
}

/** Le premier dotnet qui a le SDK voulu, ou null. */
function findDotnet(major: number): string | null {
  for (const exe of dotnetCandidates()) {
    const r = spawnSync(exe, ['--list-sdks'], { encoding: 'utf8' });
    if (r.status === 0 && hasSdk(r.stdout, major)) return exe;
  }
  return null;
}

function main(): number {
  const args = process.argv.slice(2);
  const noInstall = args.includes('--no-install');
  const major = sdkMajorOf(readFileSync(CSPROJ, 'utf8'));
  if (major === null) { console.error(`${CSPROJ} : TargetFramework illisible`); return 1; }
  const id = `Microsoft.DotNet.SDK.${major}`;
  let dotnet = findDotnet(major);
  if (!dotnet) {
    const howTo = `installez le SDK .NET ${major} (winget install --id ${id} -e, ou https://dotnet.microsoft.com/download), puis relancez.`;
    if (noInstall) { console.error(`SDK .NET ${major} absent : ${howTo}`); return 1; }
    console.log(`SDK .NET ${major} absent : installation par winget (${id})…`);
    const w = spawnSync('winget', ['install', '--id', id, '-e', '--silent', '--accept-package-agreements', '--accept-source-agreements'], { stdio: 'inherit' });
    if (w.error) { console.error(`winget introuvable : ${howTo}`); return 1; }
    dotnet = findDotnet(major);
    if (!dotnet) { console.error(`SDK .NET ${major} toujours absent après winget (code ${w.status}) : ${howTo}`); return 1; }
  }
  const extra = args.filter(a => a !== '--no-install');
  const b = spawnSync(dotnet, ['build', CSPROJ, '-c', 'Release', '-o', OUT, ...extra], { stdio: 'inherit' });
  return b.status ?? 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main());
