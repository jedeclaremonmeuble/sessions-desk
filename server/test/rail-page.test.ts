// Page : colonne de liste réduite en bande étroite (railWanted, railCounts : PURES, extraites de app.js et exécutées
// seules) — réduite d'elle-même tant qu'une mosaïque est ouverte dans une autre fenêtre, bascule à la main par-dessus.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { PAGE_DIR } from './helpers.ts';

const js = readFileSync(join(PAGE_DIR, 'app.js'), 'utf8').replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
function extract(name: string, sig: string): (...a: unknown[]) => any {
  const m = new RegExp(`\\nfunction ${name}\\(${sig}\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js);
  if (!m) throw new Error(`${name} introuvable dans la page`);
  return new Function(`${m[0]}; return ${name};`)() as (...a: unknown[]) => any;
}
const railWanted = extract('railWanted', 'over, present');
const railCounts = extract('railCounts', 'items');

describe('colonne réduite', () => {
  test('sans choix à la main : réduite quand une mosaïque est ouverte ailleurs, entière sinon', () => {
    expect(railWanted(null, true)).toBe(true);
    expect(railWanted(null, false)).toBe(false);
  });
  test('le choix à la main l’emporte tant que la situation est celle où il a été fait', () => {
    expect(railWanted({ rail: false, when: true }, true)).toBe(false);    // mosaïque ouverte, colonne gardée dépliée
    expect(railWanted({ rail: true, when: false }, false)).toBe(true);    // pas de mosaïque, colonne réduite à la main
  });
  test('la situation change : l’automatique reprend', () => {
    expect(railWanted({ rail: false, when: true }, false)).toBe(false);
    expect(railWanted({ rail: true, when: false }, true)).toBe(true);
    expect(railWanted({ rail: false, when: false }, true)).toBe(true);    // dépliée sans mosaïque, puis une mosaïque s'ouvre
  });
  test('compteurs : à traiter, au travail, inactives ; le reste (fermées, automates, attente Teams) n’y est pas', () => {
    const items = ['waiting', 'ask', 'done', 'busy', 'shell', 'idle', 'idle', 'closed', 'auto', 'teams'].map((state) => ({ state }));
    expect(railCounts(items)).toEqual({ todo: 3, work: 2, idle: 2 });
    expect(railCounts(undefined)).toEqual({ todo: 0, work: 0, idle: 0 });
  });
});
