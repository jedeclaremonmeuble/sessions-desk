// Page : paneAtEdge (relais de la molette d'un panneau arrivé au bout vers main, pour que le bas de la conversation
// ne reste pas caché sous la zone de réponse collée en bas), extraite de app.js et exécutée seule.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { PAGE_DIR } from './helpers.ts';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
const m = /\nfunction paneAtEdge\(top, height, client, dy\) \{[\s\S]*?\n\}\n/.exec(js);
if (!m) throw new Error('paneAtEdge introuvable dans la page');
const paneAtEdge = new Function(`${m[0]}; return paneAtEdge;`)() as (top: number, height: number, client: number, dy: number) => boolean;

describe('paneAtEdge', () => {
  test('en bas du panneau, la molette vers le bas passe à la page', () => {
    expect(paneAtEdge(600, 1000, 400, 100)).toBe(true);
    expect(paneAtEdge(599.5, 1000, 400, 100)).toBe(true);   // défilement fractionnaire (zoom) : arrondi toléré
  });
  test('au milieu du panneau, la molette reste au panneau', () => {
    expect(paneAtEdge(300, 1000, 400, 100)).toBe(false);
    expect(paneAtEdge(300, 1000, 400, -100)).toBe(false);
  });
  test('en haut du panneau, la molette vers le haut passe à la page, pas vers le bas', () => {
    expect(paneAtEdge(0, 1000, 400, -100)).toBe(true);
    expect(paneAtEdge(0, 1000, 400, 100)).toBe(false);
  });
  test('défilement horizontal seul : rien à relayer', () => {
    expect(paneAtEdge(600, 1000, 400, 0)).toBe(false);
  });
});
