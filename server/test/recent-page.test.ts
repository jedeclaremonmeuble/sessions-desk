// Page : fusion des sessions consultées de cette page et de celles du serveur (recentMerge, extraite de app.js).
import { describe, expect, test } from 'vitest';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
const m = /\nfunction recentMerge\(local, remote, keep\) \{[\s\S]*?\n\}\n/.exec(js);
if (!m) throw new Error('recentMerge introuvable dans la page');
const recentMerge = new Function(`${m[0]}; return recentMerge;`)() as (l: unknown, r: unknown, keep: number) => { k: string; at: number }[];

describe('sessions consultées : la page et le serveur', () => {
  test('ce qu’un autre appareil a consulté entre dans la liste, à sa date', () => {
    expect(recentMerge([{ k: 'a', at: 10 }], [{ k: 'b', at: 20 }, { k: 'c', at: 5 }], 30)).toEqual([{ k: 'b', at: 20 }, { k: 'a', at: 10 }, { k: 'c', at: 5 }]);
  });
  test('une session vue des deux côtés : une ligne, à la consultation la plus récente', () => {
    expect(recentMerge([{ k: 'a', at: 10 }, { k: 'b', at: 3 }], [{ k: 'a', at: 4 }, { k: 'b', at: 30 }], 30)).toEqual([{ k: 'b', at: 30 }, { k: 'a', at: 10 }]);
  });
  test('même date : l’ordre de cette page est gardé', () => {
    expect(recentMerge([{ k: 'b', at: 7 }, { k: 'a', at: 7 }], [{ k: 'a', at: 7 }], 30).map((r) => r.k)).toEqual(['b', 'a']);
  });
  test('plafonnée, lignes invalides écartées, serveur ancien (rien de rendu)', () => {
    expect(recentMerge([{ k: 'a', at: 3 }, { k: 'b', at: 2 }, { k: 'c', at: 1 }], [], 2).map((r) => r.k)).toEqual(['a', 'b']);
    expect(recentMerge([null, { at: 3 }, { k: '', at: 1 }, { k: 'a' }], undefined, 30)).toEqual([{ k: 'a', at: 0 }]);
  });
});
