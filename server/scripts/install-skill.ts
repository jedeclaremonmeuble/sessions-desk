// Installe la skill « sessions-desk » de Claude Code : `npm run install-skill [-- --dir <dossier>] [--uninstall]`.
// Elle apprend aux sessions la commande `sd` (src/sd.ts) : lister les autres sessions du poste, lire leur dernière
// réponse, leur écrire, attendre qu'elles aient fini. Éteinte tant qu'on ne l'installe pas.
// Copie deux fichiers dans ~/.claude/skills/sessions-desk (ou --dir) : SKILL.md et sd.ts, ce dernier sans aucune
// dépendance — la skill ne dépend ni du dossier du dépôt ni de celui du serveur. Fichier déjà identique ⇒ rien
// n'est écrit ; à relancer après une mise à jour pour prendre la nouvelle version. `--uninstall` retire ces deux
// fichiers, puis le dossier s'il est vide ; rien d'autre n'est touché.
// Pas de redémarrage à demander : Claude Code surveille ~/.claude/skills et relit la skill dès que ses fichiers
// changent (constaté le 02/12/2026 sur Claude Code 2.1.334). Une session qui l'a déjà utilisée garde l'ancien texte
// dans sa conversation jusqu'à son prochain usage, et un --resume ne l'efface pas : il rejoue la même conversation.
// Code de sortie : 0 fait ou déjà à jour, 2 option invalide ou fichier source absent.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
/** Fichier installé → sa source dans le dépôt. */
export const FILES: Record<string, string> = {
  'SKILL.md': resolve(HERE, '..', '..', 'skills', 'sessions-desk', 'SKILL.md'),
  'sd.ts': resolve(HERE, '..', 'src', 'sd.ts'),
};
export const defaultDir = (home: string = homedir()): string => join(home, '.claude', 'skills', 'sessions-desk');

/** Copie les fichiers qui manquent ou diffèrent ; rend ce qui a été écrit. */
export function installSkill(dir: string, files: Record<string, string> = FILES): string[] {
  const written: string[] = [];
  for (const [name, src] of Object.entries(files)) {
    const want = readFileSync(src), dst = join(dir, name);
    let have: Buffer | null = null; try { have = readFileSync(dst); } catch { /* absent */ }
    if (have && have.equals(want)) continue;
    mkdirSync(dir, { recursive: true }); writeFileSync(dst, want); written.push(name);
  }
  return written;
}

/** Retire les fichiers installés, puis le dossier s'il est vide ; rend ce qui a été retiré. */
export function uninstallSkill(dir: string, files: Record<string, string> = FILES): string[] {
  const removed: string[] = [];
  for (const name of Object.keys(files)) { const dst = join(dir, name); if (existsSync(dst)) { unlinkSync(dst); removed.push(name); } }
  try { if (existsSync(dir) && readdirSync(dir).length === 0) rmdirSync(dir); } catch { /* dossier gardé */ }
  return removed;
}

function main(argv: string[]): number {
  let dir = defaultDir(), uninstall = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--uninstall') uninstall = true;
    else if (a === '--dir' && argv[i + 1]) dir = resolve(argv[++i]!);
    else { console.error(`option inconnue : ${a}\nusage : npm run install-skill [-- --dir <dossier>] [--uninstall]`); return 2; }
  }
  if (uninstall) { const r = uninstallSkill(dir); console.log(r.length ? `skill retirée de ${dir} (${r.join(', ')})` : `rien à retirer dans ${dir}`); return 0; }
  for (const src of Object.values(FILES)) if (!existsSync(src)) { console.error(`fichier source absent : ${src}`); return 2; }
  const w = installSkill(dir);
  const live = dir === defaultDir()
    ? ' — les sessions ouvertes la relisent seules, sans redémarrage ; celles qui l’ont déjà utilisée prennent le nouveau texte à leur prochain usage'
    : '';
  console.log(w.length ? `skill « sessions-desk » installée dans ${dir} (${w.join(', ')})${live}` : `skill déjà à jour dans ${dir}`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
