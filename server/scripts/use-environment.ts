// Déclare l'environnement de test qu'une session utilise et ce qu'elle y teste (module « environments ») :
//   npm run use-environment -- --slot 5 --note "rappel par la touche 1, sur le portail"
//   npm run use-environment -- --environment br-ma-branche
//   npm run use-environment -- --clear
// La session est celle de CLAUDE_CODE_SESSION_ID (ou --session <id>). Le fichier `<id>.json` est écrit dans le dossier
// `environments` posé à côté du fichier de configuration (SD_CONFIG, sinon ~/.claude/sessions-desk/config.json) ; --dir
// le remplace. La fiche de la session le montre dans les dix secondes.
// Code de sortie : 0 écrit ou retiré, 2 option manquante ou invalide.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { USE_FILE } from '../src/environments.ts';

function opt(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

/** Fait ce que disent les options ; rend le code de sortie et la ligne à afficher. */
export function useEnvironment(args: string[], env: Record<string, string | undefined>): { code: number; message: string } {
  const session = (opt(args, '--session') ?? env.CLAUDE_CODE_SESSION_ID ?? '').trim();
  if (!USE_FILE.test(`${session}.json`)) return { code: 2, message: 'session inconnue : CLAUDE_CODE_SESSION_ID absent, donner --session <id>' };
  const config = resolve(env.SD_CONFIG ?? join(env.USERPROFILE ?? homedir(), '.claude', 'sessions-desk', 'config.json'));
  const dir = resolve(opt(args, '--dir') ?? join(dirname(config), 'environments'));
  const file = join(dir, `${session}.json`);
  if (args.includes('--clear')) { rmSync(file, { force: true }); return { code: 0, message: `${file} : retiré` }; }
  const one = (v: string | undefined, max: number): string => (v ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, max);
  const slot = one(opt(args, '--slot'), 20), environment = one(opt(args, '--environment'), 80), note = one(opt(args, '--note'), 300);
  if (!slot && !environment) return { code: 2, message: 'donner --slot <n> ou --environment <nom> (et --note "ce qui est testé"), ou --clear' };
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, `${JSON.stringify({ ...(slot ? { slot } : {}), ...(environment ? { environment } : {}), ...(note ? { note } : {}) }, null, 2)}\n`);
  return { code: 0, message: `${file} : écrit` };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = useEnvironment(process.argv.slice(2), process.env);
  (r.code ? console.error : console.log)(r.message);
  process.exit(r.code);
}
