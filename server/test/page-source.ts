// Le code de la page tel que le navigateur l'exécute quand tous les modules sont allumés : le cœur (app.js), le script
// de chaque module de la page (src/page-modules.ts) et le démarrage (start.js), à la suite. Les tests de page y
// découpent les fonctions qu'ils exécutent seules — une fonction déplacée d'un fichier à l'autre reste trouvée.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PAGE_SCRIPTS } from '../src/page-modules.ts';

/** Scripts de la page, dans l'ordre de index.html. */
export { PAGE_SCRIPTS };
const read = (f: string): string => readFileSync(fileURLToPath(new URL('../../page/' + f, import.meta.url)), 'utf8');
/** Les scripts de la page bout à bout (fins de ligne telles que sur disque). */
export function pageSource(): string { return PAGE_SCRIPTS.map(read).join('\n'); }
