// Copie de l'index Typesense du module « search » dans un dossier, ou retour depuis ce dossier.
//
//   npm run search-backup -- export <dossier>     un fichier .jsonl par collection
//   npm run search-backup -- import <dossier>     recrée ce qui manque, ne remplace rien
//
// Lit l'adresse et le fichier de clé dans la configuration du poste (`modules.search`) ; `--config <fichier>` en nomme
// une autre. Les fichiers écrits contiennent le texte des conversations : à ranger comme elles.

import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from '../src/config.ts';
import { backupKey, exportIndex, importIndex } from '../src/search-backup.ts';

const USAGE = 'usage : npm run search-backup -- export|import <dossier> [--config <fichier>]';

export async function main(argv: string[]): Promise<number> {
  const [verb, dir, ...rest] = argv;
  if ((verb !== 'export' && verb !== 'import') || !dir || dir.startsWith('--')) { console.error(USAGE); return 2; }
  let cfg; try { cfg = parseArgs(['--port', '8765', ...rest]); } catch (e) { console.error(`${(e as Error).message}\n${USAGE}`); return 2; }
  const mod = cfg.modules.search;
  if (!mod) { console.error('module « search » éteint : rien à copier (README, « Search through Typesense »)'); return 1; }
  const key = await backupKey(mod);
  if (!key) { console.error('clé Typesense absente : SD_SEARCH_KEY, ou le fichier nommé par modules.search.keyFile'); return 1; }
  try {
    if (verb === 'export') {
      const done = await exportIndex(mod, key, resolve(dir));
      if (!done.length) { console.log('aucune collection sur ce serveur : rien à copier'); return 0; }
      for (const d of done) console.log(`${d.collection} : ${d.documents} document(s) → ${d.file}`);
    } else {
      const done = await importIndex(mod, key, resolve(dir));
      if (!done.length) { console.error(`aucun fichier d'export dans ${resolve(dir)}`); return 1; }
      for (const d of done) console.log(`${d.collection} : ${d.created} créé(s), ${d.kept} déjà là${d.refused ? `, ${d.refused} refusé(s)` : ''}`);
      if (done.some((d) => d.refused)) return 1;
    }
    return 0;
  } catch (e) { console.error((e as Error).message); return 1; }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
