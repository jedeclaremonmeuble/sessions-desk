// Feuille de style de la page : garde-fous sur des sélecteurs qui ont déjà cassé la mise en page.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const css = readFileSync(fileURLToPath(new URL('../../page/app.css', import.meta.url)), 'utf8')
  .replace(/\r\n/g, '\n').replace(/\/\*[\s\S]*?\*\//g, '');

/** Les sélecteurs de la feuille, un par élément de liste (« a, b { » en donne deux). */
function selectors(): string[] {
  const out: string[] = [];
  for (const m of css.matchAll(/([^{}]+)\{/g)) {
    const s = (m[1] ?? '').trim();
    if (!s || s.startsWith('@')) continue;
    out.push(...s.split(',').map(x => x.trim()));
  }
  return out;
}

// « more » est l'état déplié de plusieurs blocs (#head, #compose, une ligne de journal). Une règle dont le sujet
// commence par la classe seule les habille tous : l'en-tête déplié par « détails » était devenu un menu flottant
// placé sous la fenêtre, la page défilait et « moins » n'était plus atteignable.
test('aucune règle ne part de la classe d\'état « more » seule', () => {
  const sels = selectors();
  expect(sels.length).toBeGreaterThan(500);
  expect(sels.filter(s => /^\.more(?![\w-])/.test(s))).toEqual([]);
  expect(sels.some(s => s === '#more')).toBe(true);
});

// Écran étroit : la liste OU le détail. « main:has(> #compose) { display:flex } » (un id dans :has) pèse plus que
// « body:not(.mdetail) main » : le détail d'une session restée sélectionnée s'affichait sous la liste, les deux
// coupés en deux. La règle qui masque le détail doit donc viser l'id.
test('écran étroit : le détail est masqué par son id, pas par le nom de la balise', () => {
  const sels = selectors();
  expect(sels).toContain('body:not(.mdetail) #main');
  expect(sels.filter(s => /^body:not\(\.mdetail\) main\b/.test(s))).toEqual([]);
});
