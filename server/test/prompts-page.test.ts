// Page : fonctions PURES de la boîte « Prompt rapide » (promptPeople, promptTarget, promptToHint), extraites de
// page/prompts.js et exécutées seules.
import { describe, expect, test } from 'vitest';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
function extract(name: string, sig: string): (...a: unknown[]) => any {
  const m = new RegExp(`\\nfunction ${name}\\(${sig}\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js);
  if (!m) throw new Error(`${name} introuvable dans la page`);
  return new Function(`${m[0]}; return ${name};`)() as (...a: unknown[]) => any;
}
const promptPeople = extract('promptPeople', 'rows');
const promptTarget = extract('promptTarget', 'typed, people');
const promptToHint = extract('promptToHint', 'typed, target, fr');

const row = (chatId: string, label: string | null, lastAt: number, type = 'oneOnOne') => ({ chatId, label, lastAt, type });
const PEOPLE = [{ chatId: 'c1', label: 'Camille Martin' }, { chatId: 'c2', label: 'Élodie Durand' }, { chatId: 'c3', label: 'Camille Bernard' }];

describe('promptPeople', () => {
  test('les chats 1:1 nommés, le plus récent d’abord ; ni groupe, ni réunion, ni canal, ni chat sans nom', () => {
    const rows = [row('g', 'Équipe produit', 900, 'group'), row('c1', 'Camille Martin', 100), row('m', 'Point hebdo', 800, 'meeting'), row('c2', ' Élodie Durand ', 300), row('x', null, 700), row('y', '  ', 600), row('ch', 'Général', 500, 'channel')];
    expect(promptPeople(rows)).toEqual([{ chatId: 'c2', label: 'Élodie Durand' }, { chatId: 'c1', label: 'Camille Martin' }]);
  });
  test('deux chats au même nom (casse, accents) : le plus récent seul ; pas de liste : personne', () => {
    expect(promptPeople([row('vieux', 'elodie durand', 100), row('neuf', 'Élodie Durand', 200)])).toEqual([{ chatId: 'neuf', label: 'Élodie Durand' }]);
    for (const v of [null, undefined, 'x', {}]) expect(promptPeople(v)).toEqual([]);
  });
});

describe('promptTarget', () => {
  test('rien de tapé, ou une lettre : personne', () => {
    for (const t of ['', '   ', null, undefined, 'c']) expect(promptTarget(t, PEOPLE), String(t)).toBeNull();
  });
  test('le nom exact, sans égard à la casse ni aux accents', () => {
    expect(promptTarget('  elodie   DURAND ', PEOPLE)).toEqual({ chatId: 'c2', label: 'Élodie Durand' });
    expect(promptTarget('Camille Martin', PEOPLE)).toEqual({ chatId: 'c1', label: 'Camille Martin' });
  });
  test('un morceau de nom : le seul qui le contient ; plusieurs : à préciser ; aucun : personne', () => {
    expect(promptTarget('durand', PEOPLE)).toEqual({ chatId: 'c2', label: 'Élodie Durand' });
    expect(promptTarget('camille', PEOPLE)).toEqual({ ambiguous: 2 });
    expect(promptTarget('camille b', PEOPLE)).toEqual({ chatId: 'c3', label: 'Camille Bernard' });
    expect(promptTarget('alex', PEOPLE)).toBeNull();
    expect(promptTarget('alex', null)).toBeNull();
  });
  test('une adresse de connexion entière : son chat sera ouvert à l’envoi, le nom vient de l’adresse', () => {
    expect(promptTarget(' Alex.Petit@Example.com ', PEOPLE)).toEqual({ to: 'alex.petit@example.com', label: 'Alex Petit' });
    expect(promptTarget('jean-marc_roux@example.com', [])).toEqual({ to: 'jean-marc_roux@example.com', label: 'Jean Marc Roux' });
    for (const bad of ['alex@', '@example.com', 'alex petit@example.com', 'alex@exa mple.com', 'alex@example.com; x']) expect(promptTarget(bad, []), bad).toBeNull();
  });
});

describe('promptToHint', () => {
  test('une ligne par cas, dans la langue de la page', () => {
    expect(promptToHint('', null, true)).toMatch(/Un nom parmi tes chats Teams/);
    expect(promptToHint('alex', null, true)).toMatch(/adresse de connexion en entier/);
    expect(promptToHint('camille', { ambiguous: 2 }, true)).toBe('2 noms possibles : précise.');
    expect(promptToHint('durand', { chatId: 'c2', label: 'Élodie Durand' }, true)).toBe('→ Élodie Durand · chat 1:1 existant');
    expect(promptToHint('a@example.com', { to: 'a@example.com', label: 'A' }, true)).toMatch(/^→ a@example\.com · le chat 1:1 sera ouvert/);
    expect(promptToHint('durand', { chatId: 'c2', label: 'Élodie Durand' }, false)).toBe('→ Élodie Durand · existing 1:1 chat');
    expect(promptToHint('', null, false)).toMatch(/A name among your Teams chats/);
  });
});
