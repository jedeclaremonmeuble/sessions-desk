// Le module « tickets » d'un poste FICTIF, pour les fonctions de la page qui écrivent ou cherchent une référence de
// ticket (refOf, citedIds) : la page n'en connaît aucune forme, le poste la donne. Ici, « HD-<n> ».
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const js = readFileSync(fileURLToPath(new URL('../../page/app.js', import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
function grab(name: string): string {
  const m = js.match(new RegExp('\\nfunction ' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n'));
  if (!m) throw new Error(name + ' introuvable dans la page');
  return m[0];
}
/** Le module du poste fictif, tel que l'état le donne à la page (data.tickets). */
export const TEST_TICKETS = { pattern: 'HD-(\\d{1,10})', ref: 'HD-{id}', url: 'https://tickets.example.com/t/{id}', label: 'Ticket', lookup: false };
/** Code à placer devant les fonctions extraites de la page : tkRef, tkIds, et refOf / citedIds liés au module fictif. */
export const PAGE_TICKETS = grab('tkRef') + grab('tkIds')
  + `\nconst TEST_TICKETS = ${JSON.stringify(TEST_TICKETS)};\nconst refOf = id => tkRef(id, TEST_TICKETS);\nconst citedIds = text => tkIds(text, TEST_TICKETS);\n`;
