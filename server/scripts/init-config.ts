// Pose le fichier de configuration du poste : `npm run init-config [-- --from <fichier>] [--force] [--config <fichier>]`.
// Destination comme le serveur : --config, puis SD_CONFIG, puis ~/.claude/sessions-desk/config.json.
// Sans --from : un fichier de départ minimal (le seul $schema, pour que l'éditeur complète les clés). config.example.json
// n'est pas recopié : c'est une référence qui allume tous les modules avec des chemins factices.
// --from : recopie ce fichier (la configuration commune d'une équipe, par exemple), après contrôle.
// Un fichier déjà là n'est remplacé qu'avec --force, et sa version courante est gardée (config.json.bak-init-<date>).
// Code de sortie : 0 posé, 1 déjà présent (sans --force), 2 source absente ou JSON illisible.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { protectedChanges } from '../src/config-edit.ts';
import { describe, validate } from '../src/schema.ts';

export const STARTER = '{\n  "$schema": "http://localhost:8765/config.schema.json"\n}\n';

export interface Plan {
  /** Le fichier peut être écrit. */
  ok: boolean;
  /** Pourquoi il ne l'est pas. */
  error: string | null;
  /** Écarts au schéma (le serveur lit un réglage incompris comme absent : on écrit quand même, on prévient). */
  problems: string[];
  /** Clés présentes qui lancent un programme ou élargissent l'accès au poste : à relire. */
  sensitive: string[];
}

/** Décide de l'écriture, sans toucher au disque. `current` : texte de la destination, null si absente. */
export function planInit(current: string | null, source: string, force: boolean): Plan {
  let value: unknown;
  try { value = JSON.parse(source.charCodeAt(0) === 0xfeff ? source.slice(1) : source); } catch (e) {
    return { ok: false, error: `JSON illisible (${(e as Error).message})`, problems: [], sensitive: [] };
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: false, error: 'un objet { … } est attendu', problems: [], sensitive: [] };
  const problems = describe(validate(value)), sensitive = protectedChanges({}, value);
  if (current !== null && !force) return { ok: false, error: 'existe déjà (--force pour le remplacer ; sa version courante est gardée)', problems, sensitive };
  return { ok: true, error: null, problems, sensitive };
}

function opt(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

function main(): number {
  const args = process.argv.slice(2);
  const dest = resolve(opt(args, '--config') ?? process.env.SD_CONFIG ?? join(process.env.USERPROFILE ?? homedir(), '.claude', 'sessions-desk', 'config.json'));
  const from = opt(args, '--from');
  let source = STARTER;
  if (from !== undefined) {
    const f = resolve(from);
    if (!existsSync(f)) { console.error(`${f} : absent`); return 2; }
    source = readFileSync(f, 'utf8');
  }
  const current = existsSync(dest) ? readFileSync(dest, 'utf8') : null;
  const plan = planInit(current, source, args.includes('--force'));
  if (!plan.ok) { console.error(`${dest} : ${plan.error}`); return plan.error?.startsWith('existe') ? 1 : 2; }
  mkdirSync(dirname(dest), { recursive: true });
  if (current !== null) {
    const backup = `${dest}.bak-init-${new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)}`;
    writeFileSync(backup, current);
    console.log(`Ancienne version gardée : ${backup}`);
  }
  const tmp = `${dest}.tmp-${process.pid}`;
  writeFileSync(tmp, source.endsWith('\n') ? source : source + '\n');
  renameSync(tmp, dest);
  console.log(`${dest} : posé${from !== undefined ? ` (copie de ${resolve(from)})` : ' (fichier de départ minimal)'}`);
  if (plan.problems.length) {
    console.log(`${plan.problems.length} écart(s) au schéma — ces réglages seront ignorés :`);
    for (const p of plan.problems) console.log(`  ${p}`);
  }
  if (plan.sensitive.length) console.log(`À relire : ces réglages lancent un programme ou élargissent l'accès au poste : ${plan.sensitive.join(', ')}`);
  if (from === undefined) console.log('Référence de toutes les clés : server/config.example.json et server/src/config.schema.json.');
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main());
