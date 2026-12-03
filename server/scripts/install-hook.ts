// Ajoute les hooks de Claude Code vers ce serveur : `npm run install-hook [-- --port <n>] [--settings <fichier>]`.
// À la fin de chaque tour (Stop), Claude Code prévient le serveur (POST http://localhost:<port>/api/hook) : « terminé »
// s'affiche tout de suite au lieu d'attendre la lecture suivante, avec les tâches de fond encore en cours. Quand un tour
// est interrompu (Interrupt, Claude Code 2.1.335 et plus), il dit par qui : une personne, une autre session, le système.
// Fichier : --settings, sinon ~/.claude/settings.json (créé s'il n'existe pas). Les autres réglages et les autres hooks
// restent ; le fichier est réécrit en JSON indenté de deux espaces. Un hook déjà présent est laissé ; tous là ⇒ rien
// n'est écrit. Avant d'écrire, la version courante est gardée (settings.json.bak-install-hook-<date>). Un fichier
// illisible n'est jamais touché.
// Code de sortie : 0 posé ou déjà là, 2 fichier illisible ou option invalide.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const hookUrl = (port: number): string => `http://localhost:${port}/api/hook`;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Les événements que le serveur écoute. Un Claude Code qui ne connaît pas l'un d'eux ne l'envoie jamais. */
export const HOOK_EVENTS = ['Stop', 'Interrupt'] as const;

/** Ajoute vers `url` le hook de chaque événement de HOOK_EVENTS qui ne l'a pas. Ne modifie pas `settings` : rend une
 *  copie, ou null si rien à faire. */
export function addHooks(settings: unknown, url: string): Record<string, unknown> | null {
  if (!isObj(settings)) throw new Error('un objet { … } est attendu');
  const out = structuredClone(settings);
  if (out.hooks !== undefined && !isObj(out.hooks)) throw new Error('« hooks » n\'est pas un objet');
  const hooks = (out.hooks ??= {}) as Record<string, unknown>;
  let added = false;
  for (const ev of HOOK_EVENTS) {
    if (hooks[ev] !== undefined && !Array.isArray(hooks[ev])) throw new Error(`« hooks.${ev} » n'est pas une liste`);
    const list = (hooks[ev] ??= []) as unknown[];
    if (list.some((e) => isObj(e) && Array.isArray(e.hooks) && e.hooks.some((h) => isObj(h) && h.url === url))) continue;
    list.push({ hooks: [{ type: 'http', url, timeout: 2 }] }); added = true;
  }
  return added ? out : null;
}

function opt(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

function main(): number {
  const args = process.argv.slice(2);
  const port = Number(opt(args, '--port') ?? 8765);
  if (!Number.isInteger(port) || port < 1 || port > 65535) { console.error(`--port : ${opt(args, '--port')} n'est pas un port`); return 2; }
  const file = resolve(opt(args, '--settings') ?? join(process.env.USERPROFILE ?? homedir(), '.claude', 'settings.json'));
  const current = existsSync(file) ? readFileSync(file, 'utf8') : null;
  let next: Record<string, unknown> | null;
  try {
    const value: unknown = current === null || !current.trim() ? {} : JSON.parse(current.charCodeAt(0) === 0xfeff ? current.slice(1) : current);
    next = addHooks(value, hookUrl(port));
  } catch (e) { console.error(`${file} : ${(e as Error).message} — rien n'est modifié`); return 2; }
  if (next === null) { console.log(`${file} : les hooks ${HOOK_EVENTS.join(', ')} (${hookUrl(port)}) sont déjà là`); return 0; }
  mkdirSync(dirname(file), { recursive: true });
  if (current !== null) {
    const backup = `${file}.bak-install-hook-${new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)}`;
    writeFileSync(backup, current);
    console.log(`Ancienne version gardée : ${backup}`);
  }
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n');
  renameSync(tmp, file);
  console.log(`${file} : hooks ${HOOK_EVENTS.join(', ')} posés (${hookUrl(port)}). Ils valent pour les sessions Claude Code ouvertes ensuite.`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main());
