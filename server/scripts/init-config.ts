// Pose le fichier de configuration du poste :
//   `npm run init-config [-- --from <fichier>] [--merge | --force] [--config <fichier>]`.
// Destination comme le serveur : --config, puis SD_CONFIG, puis ~/.claude/sessions-desk/config.json.
// Sans --from : un fichier de départ minimal (le seul $schema, pour que l'éditeur complète les clés). config.example.json
// n'est pas recopié : c'est une référence qui allume tous les modules avec des chemins factices.
// --from : recopie ce fichier (la configuration commune d'une équipe, par exemple), après contrôle.
// Un fichier déjà là n'est touché qu'avec --merge ou --force, et sa version courante est gardée
// (config.json.bak-init-<date>) :
//   --merge : les clés de --from l'emportent, celles du poste qu'il ne cite pas restent (peers, modules propres au
//             poste…). Les objets se fusionnent clé par clé ; une liste se remplace en entier.
//   --force : le fichier est remplacé.
// Code de sortie : 0 posé, 1 déjà présent (ni --merge ni --force), 2 source absente ou JSON illisible.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { protectedChanges } from '../src/config-edit.ts';
import { describe, validate } from '../src/schema.ts';

export const STARTER = '{\n  "$schema": "http://localhost:8765/config.schema.json"\n}\n';

export type Mode = 'new' | 'merge' | 'force';

export interface Plan {
  /** Le fichier peut être écrit. */
  ok: boolean;
  /** Pourquoi il ne l'est pas. */
  error: string | null;
  /** Écarts au schéma (le serveur lit un réglage incompris comme absent : on écrit quand même, on prévient). */
  problems: string[];
  /** Clés présentes qui lancent un programme ou élargissent l'accès au poste : à relire. */
  sensitive: string[];
  /** Ce qui sera écrit : la source telle quelle, ou la fusion en --merge. */
  text: string;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const parse = (t: string): unknown => JSON.parse(t.charCodeAt(0) === 0xfeff ? t.slice(1) : t);

/** Fusion : les clés de `over` l'emportent ; deux objets se fusionnent clé par clé, le reste (listes comprises) se remplace. */
export function mergeConfig(base: unknown, over: unknown): unknown {
  if (!isObj(base) || !isObj(over)) return over;
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = Object.hasOwn(base, k) ? mergeConfig(base[k], v) : v;
  return out;
}

/** Décide de l'écriture, sans toucher au disque. `current` : texte de la destination, null si absente. */
export function planInit(current: string | null, source: string, mode: Mode): Plan {
  const fail = (error: string, problems: string[] = [], sensitive: string[] = []): Plan => ({ ok: false, error, problems, sensitive, text: '' });
  let value: unknown;
  try { value = parse(source); } catch (e) { return fail(`JSON illisible (${(e as Error).message})`); }
  if (!isObj(value)) return fail('un objet { … } est attendu');
  let text = source;
  if (current !== null && mode === 'merge') {
    let before: unknown;
    try { before = parse(current); } catch (e) { return fail(`fichier du poste illisible, rien à fusionner (${(e as Error).message}) : --force pour le remplacer`); }
    value = mergeConfig(isObj(before) ? before : {}, value);
    text = JSON.stringify(value, null, 2) + '\n';
  }
  const problems = describe(validate(value)), sensitive = protectedChanges({}, value);
  if (current !== null && mode === 'new') return fail('existe déjà (--merge pour le compléter, --force pour le remplacer ; sa version courante est gardée)', problems, sensitive);
  return { ok: true, error: null, problems, sensitive, text };
}

function opt(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

function main(): number {
  const args = process.argv.slice(2);
  if (args.includes('--merge') && args.includes('--force')) { console.error('--merge et --force : choisir l\'un ou l\'autre'); return 2; }
  const mode: Mode = args.includes('--merge') ? 'merge' : args.includes('--force') ? 'force' : 'new';
  const dest = resolve(opt(args, '--config') ?? process.env.SD_CONFIG ?? join(process.env.USERPROFILE ?? homedir(), '.claude', 'sessions-desk', 'config.json'));
  const from = opt(args, '--from');
  let source = STARTER;
  if (from !== undefined) {
    const f = resolve(from);
    if (!existsSync(f)) { console.error(`${f} : absent`); return 2; }
    source = readFileSync(f, 'utf8');
  }
  const current = existsSync(dest) ? readFileSync(dest, 'utf8') : null;
  const plan = planInit(current, source, mode);
  if (!plan.ok) { console.error(`${dest} : ${plan.error}`); return plan.error?.startsWith('existe') ? 1 : 2; }
  mkdirSync(dirname(dest), { recursive: true });
  if (current !== null) {
    const backup = `${dest}.bak-init-${new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)}`;
    writeFileSync(backup, current);
    console.log(`Ancienne version gardée : ${backup}`);
  }
  const tmp = `${dest}.tmp-${process.pid}`;
  writeFileSync(tmp, plan.text.endsWith('\n') ? plan.text : plan.text + '\n');
  renameSync(tmp, dest);
  const how = from === undefined ? 'fichier de départ minimal' : `${current !== null && mode === 'merge' ? 'fusion avec' : 'copie de'} ${resolve(from)}`;
  console.log(`${dest} : posé (${how})`);
  if (plan.problems.length) {
    console.log(`${plan.problems.length} écart(s) au schéma — ces réglages seront ignorés :`);
    for (const p of plan.problems) console.log(`  ${p}`);
  }
  if (plan.sensitive.length) console.log(`À relire : ces réglages lancent un programme ou élargissent l'accès au poste : ${plan.sensitive.join(', ')}`);
  if (from === undefined) console.log('Référence de toutes les clés : server/config.example.json et server/src/config.schema.json.');
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main());
