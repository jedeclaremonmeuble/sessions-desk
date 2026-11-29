// Page : touches du pavé cliquées PENDANT un envoi. Les touches de déplacement sont mises en attente puis envoyées en un
// seul appel ; Entrée et Échap ne le sont jamais (tapées d'avance, elles répondraient au dialogue suivant sans qu'on
// l'ait vu). navKey, nextKeyBatch et dialogLive sont extraites de app.js et exécutées seules.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { PAGE_DIR } from './helpers.ts';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
function cut<F>(name: string, args: string): F {
  // Fonction d'une seule ligne d'abord : la forme sur plusieurs lignes irait jusqu'à la fin de la fonction suivante.
  const m = new RegExp(`\\nfunction ${name}\\(${args}\\) \\{.*\\}\\n`).exec(js) ?? new RegExp(`\\nfunction ${name}\\(${args}\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js);
  if (!m) throw new Error(`${name} introuvable dans la page`);
  return new Function(`${m[0]}; return ${name};`)() as F;
}
type Key = { k?: string | undefined; t?: string };
type Entry = { keys: Key[]; expect: string | null; what: string };
const navKey = cut<(keys: Key[]) => boolean>('navKey', 'keys');
const nextKeyBatch = cut<(queue: Entry[]) => { keys: Key[]; expect: string | null; what: string; n: number }>('nextKeyBatch', 'queue');
const dialogLive = cut<(sig: string | null) => boolean>('dialogLive', 'sig');

const one = (k: string, expect: string | null = 'pied'): Entry => ({ keys: [{ k }], expect, what: k });

describe('navKey', () => {
  test('une touche de déplacement seule', () => {
    for (const k of ['Up', 'Down', 'Left', 'Right', 'Tab', 'Space', 'Backspace']) expect(navKey([{ k }])).toBe(true);
  });
  test('Entrée et Échap valident ou ferment : jamais en attente', () => {
    expect(navKey([{ k: 'Enter' }])).toBe(false);
    expect(navKey([{ k: 'Esc' }])).toBe(false);
  });
  test('un texte, plusieurs touches, un bouton sans touche : non', () => {
    expect(navKey([{ t: '2' }])).toBe(false);
    expect(navKey([{ k: 'Down' }, { k: 'Enter' }])).toBe(false);
    expect(navKey([{ k: 'Down' }, { k: 'Down' }])).toBe(false);
    expect(navKey([{ k: undefined }])).toBe(false);
  });
});

describe('nextKeyBatch', () => {
  test('les touches en attente partent en un seul appel, dans l\'ordre', () => {
    const b = nextKeyBatch([one('Down'), one('Down'), one('Up')]);
    expect(b.keys).toEqual([{ k: 'Down' }, { k: 'Down' }, { k: 'Up' }]);
    expect(b.expect).toBe('pied');
    expect(b.n).toBe(3);
    expect(b.what).toBe('3 touches');
  });
  test('une seule touche garde son libellé', () => {
    expect(nextKeyBatch([one('Down')])).toEqual({ keys: [{ k: 'Down' }], expect: 'pied', what: 'Down', n: 1 });
  });
  test('un autre texte à revérifier ouvre un autre appel', () => {
    const b = nextKeyBatch([one('Down', 'a'), one('Down', 'a'), one('Down', 'b'), one('Down', 'a')]);
    expect(b.n).toBe(2);
    expect(b.expect).toBe('a');
  });
  test('session en attente (rien à revérifier) : regroupées aussi', () => {
    expect(nextKeyBatch([one('Down', null), one('Down', null)]).n).toBe(2);
  });
  test('20 touches au plus par appel, la limite du serveur', () => {
    const b = nextKeyBatch(Array.from({ length: 25 }, () => one('Down')));
    expect(b.n).toBe(20);
    expect(b.keys.length).toBe(20);
  });
});

describe('dialogLive', () => {
  test('dialogue, menu, invite occupée : écran relu de près', () => {
    for (const sig of ['{"opts":[]}', 'menu:{}', 'stuck:texte']) expect(dialogLive(sig)).toBe(true);
  });
  test('rien d\'ouvert, ou questions mises de côté : non', () => {
    expect(dialogLive('')).toBe(false);
    expect(dialogLive(null)).toBe(false);
    expect(dialogLive('parked:{}')).toBe(false);
  });
});

// Touches du clavier quand le pavé est affiché : elles vont au menu du terminal plutôt qu'aux raccourcis de la page.
const padKeyOf = cut<(key: string) => string | null>('padKeyOf', 'key');
describe('padKeyOf', () => {
  test('flèches, Entrée, Espace et ⌫ → la touche du pavé', () => {
    expect(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', ' ', 'Backspace'].map(padKeyOf)).toEqual(['Up', 'Down', 'Left', 'Right', 'Enter', 'Space', 'Backspace']);
  });
  test('Tab reste au navigateur, Échap a sa propre règle, les lettres restent des raccourcis', () => {
    for (const k of ['Tab', 'Escape', 'n', '1', 'Home']) expect(padKeyOf(k)).toBeNull();
  });
});
