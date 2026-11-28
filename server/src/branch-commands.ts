// COMMANDES DE PROJET SUR LA BRANCHE DE BASE — une amorce « branche neuve » du formulaire « Nouvelle session »
// (newSession.starters, `newBranch`) lance une commande que le DÉPÔT fournit (un skill ou une commande de son dossier
// `.claude`). La session démarrera dans un worktree neuf créé sur la branche principale du dépôt (actions.ts,
// `baseRefOf`) : c'est donc là qu'on
// regarde si la commande existe, pas dans le dossier tel qu'il est sur le disque — un checkout en retard ou sur une
// autre branche ne dit rien de ce que contiendra le worktree.
//
// Lecture seule : trois appels à git par dossier au plus (`rev-parse` deux fois, `ls-tree`), gardés une minute. La référence est celle
// que le poste connaît depuis son dernier `git fetch`.
import { run } from './gitpr.ts';

/** Branches principales reconnues, dans l'ordre : la règle de l'état git des sessions (gitpr.ts) et de la relecture
 *  (review.ts). */
export const BASE_REFS = ['origin/master', 'origin/main'] as const;

type Git = (args: string[]) => Promise<{ code: number; out: string }>;
/** Branche sur laquelle un worktree neuf est créé pour le dépôt de `dir` (actions.ts) : origin/master, sinon
 *  origin/main, telles que le poste les connaît ; null : ni l'une ni l'autre. */
export async function baseRefOf(dir: string, git: Git = (args) => run('git', args, 10000)): Promise<(typeof BASE_REFS)[number] | null> {
  for (const b of BASE_REFS) if ((await git(['-C', dir, 'rev-parse', '--verify', '-q', `refs/remotes/${b}`])).code === 0) return b;
  return null;
}

/** Chemins, depuis la racine du dépôt, où Claude Code lirait la commande de projet `command` (« /nom ») pour une
 *  session ouverte dans `prefix` (dossier relatif à la racine, barres obliques) : `.claude/skills/<nom>/SKILL.md` ou
 *  `.claude/commands/<nom>.md`, dans ce dossier puis dans chacun de ses parents. Une commande de plugin
 *  (« /plugin:nom ») n'est pas une commande de projet : aucun chemin. */
export function projectCommandPaths(prefix: string, command: string): string[] {
  const name = command.startsWith('/') ? command.slice(1) : '';
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,78}$/.test(name)) return [];
  const parts = prefix.split('/').filter(Boolean); const out: string[] = [];
  for (let n = parts.length; n >= 0; n--) {
    const base = parts.slice(0, n).map((p) => p + '/').join('');
    out.push(`${base}.claude/skills/${name}/SKILL.md`, `${base}.claude/commands/${name}.md`);
  }
  return out;
}

/** Parmi `commands`, celles dont l'un des chemins figure dans `found` (sortie de `ls-tree`). */
export function commandsFound(prefix: string, commands: readonly string[], found: readonly string[]): string[] {
  const have = new Set(found);
  return commands.filter((c) => projectCommandPaths(prefix, c).some((p) => have.has(p)));
}

/** Première amorce « branche neuve » dont la commande ouvre le message, ou null. */
export function branchStarterOf<S extends { command: string; newBranch?: true }>(prompt: string, starters: readonly S[]): S | null {
  const t = prompt.replace(/^\s+/, '');
  return starters.find((s) => s.newBranch && (t === s.command || t.startsWith(s.command + ' ') || t.startsWith(s.command + '\n') || t.startsWith(s.command + '\r'))) ?? null;
}

const TTL_MS = 60_000;

/** Lecture tenue une minute par dossier. Un dossier hors dépôt, sans la branche de base, ou une erreur de git :
 *  aucune commande (le bouton n'est pas montré). */
export class BranchCommands {
  #cache = new Map<string, { at: number; key: string; found: string[] }>();
  readonly git: Git; readonly now: () => number;
  constructor(git: Git = (args) => run('git', args, 10000), now: () => number = Date.now) { this.git = git; this.now = now; }
  async present(dir: string, commands: readonly string[]): Promise<string[]> {
    if (!commands.length) return [];
    const k = dir.toLowerCase(), key = commands.join('\n'), hit = this.#cache.get(k);
    if (hit && hit.key === key && this.now() - hit.at < TTL_MS) return hit.found;
    let found: string[] = [];
    try {
      const pre = await this.git(['-C', dir, 'rev-parse', '--show-prefix']);
      if (pre.code === 0) {
        const prefix = pre.out.trim(); const paths = commands.flatMap((c) => projectCommandPaths(prefix, c));
        const base = paths.length ? await baseRefOf(dir, this.git) : null;
        if (base) {
          const ls = await this.git(['-C', dir, 'ls-tree', '--full-tree', '--name-only', '-z', base, '--', ...paths]);
          if (ls.code === 0) found = commandsFound(prefix, commands, ls.out.split('\0').filter(Boolean));
        }
      }
    } catch { /* aucune commande */ }
    if (this.#cache.size > 500) this.#cache.clear();
    this.#cache.set(k, { at: this.now(), key, found });
    return found;
  }
}
