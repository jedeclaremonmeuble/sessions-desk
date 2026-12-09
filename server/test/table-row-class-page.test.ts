// Page : une ligne de tableau (<tr>) ne porte jamais la classe .hrow. Celle-ci est la ligne des tags du bandeau de
// détail, en display:flex dans app.css : posée sur un <tr>, elle le sortait du tableau et ses cellules s'empilaient
// les unes sous les autres (écran « Toutes les sessions », tableau des Mémoires, 09/12/2026). Les lignes de ces
// tableaux portent .htr.
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const page = join(import.meta.dirname, '..', '..', 'page');
const js = readFileSync(join(page, 'app.js'), 'utf8');
const css = readFileSync(join(page, 'app.css'), 'utf8');

describe('classe des lignes de tableau', () => {
  test('aucun <tr> ne reçoit la classe hrow', () => {
    expect(js.match(/el\('tr',\s*'[^']*\bhrow\b/g)).toBeNull();
  });
  test('.hrow reste une boîte flex : la renommer côté tableau est la seule voie', () => {
    expect(css).toMatch(/\.hrow \{ display:flex;/);
    expect(css).toMatch(/\.htable tr\.htr\.go \{/);
  });
});
