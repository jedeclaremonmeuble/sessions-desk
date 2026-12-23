// Page : fonctions PURES de la boîte « Prompt rapide » (promptPeople, promptDirectory, promptTarget, promptToHint,
// promptCallLink), extraites de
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
const promptToHint = extract('promptToHint', 'typed, target, fr, dir');
const promptDirectory = extract('promptDirectory', 'people, users');
const promptCallLink = extract('promptCallLink', 'target, users');
const promptCallKey = extract('promptCallKey', 'link');
const callWaitText = extract('callWaitText', 'w, hour, fr');

const row = (chatId: string, label: string | null, lastAt: number, type = 'oneOnOne') => ({ chatId, label, lastAt, type });
const PEOPLE = [{ chatId: 'c1', label: 'Camille Martin' }, { chatId: 'c2', label: 'Élodie Durand' }, { chatId: 'c3', label: 'Camille Bernard' }];

describe('« Dès que disponible »', () => {
  test('promptCallKey : la personne à surveiller, tirée du lien d’appel', () => {
    expect(promptCallKey(promptCallLink({ to: 'camille.martin@example.com', label: 'Camille' }, []))).toBe('camille.martin@example.com');
    expect(promptCallKey(promptCallLink({ to: 'u5', label: 'Sans Adresse', upn: '' }, []))).toBe('u5');
    for (const v of ['', null, undefined, 'msteams:/l/chat']) expect(promptCallKey(v)).toBe('');
  });
  test('callWaitText : qui, ce qui retient l’appel, jusqu’à quand', () => {
    const w = { label: 'Camille Martin', held: 'them', availability: 'DoNotDisturb' };
    expect(callWaitText(w, '16:30', true)).toBe('📞 Camille Martin · ne pas déranger · jusqu’à 16:30');
    expect(callWaitText({ ...w, availability: 'Inconnu' }, '16:30', true)).toContain('statut inconnu');
    expect(callWaitText({ ...w, held: 'you', availability: 'Available' }, '16:30', true)).toContain('ton statut Teams');
    expect(callWaitText({ ...w, held: 'error' }, '16:30', false)).toBe('📞 Camille Martin · availability unreadable · until 16:30');
    expect(callWaitText({ ...w, held: null, availability: '' }, '16:30', true)).toContain('première lecture');
  });
});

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

describe('promptDirectory', () => {
  const USERS = [{ id: 'u1', name: 'Alex Petit', upn: 'alex.petit@example.com' }, { id: 'u2', name: 'élodie durand', upn: 'elodie.durand@example.com' },
    { id: 'u3', name: 'Dominique Roux', upn: 'dominique.roux@example.com' }, { id: 'u4', name: 'Dominique Roux', upn: 'd.roux@example.com' }, { id: 'u5', name: 'Sans Adresse', upn: '' }];
  test('les chats 1:1 d’abord, puis l’annuaire sans ceux qui y sont déjà par leur nom ; homonymes distingués par leur adresse', () => {
    expect(promptDirectory(PEOPLE, USERS)).toEqual([...PEOPLE,
      { to: 'u1', label: 'Alex Petit', upn: 'alex.petit@example.com' },
      { to: 'u3', label: 'Dominique Roux (dominique.roux@example.com)', upn: 'dominique.roux@example.com' },
      { to: 'u4', label: 'Dominique Roux (d.roux@example.com)', upn: 'd.roux@example.com' },
      { to: 'u5', label: 'Sans Adresse', upn: '' }]);
  });
  test('sans annuaire : les chats seuls ; entrées illisibles ignorées', () => {
    for (const v of [null, undefined, 'x', {}, []]) expect(promptDirectory(PEOPLE, v)).toEqual(PEOPLE);
    expect(promptDirectory(null, [null, { id: '', name: 'X' }, { id: 'u9', name: '  ' }, { name: 'Y' }, { id: 'u1', name: 'Alex Petit' }])).toEqual([{ to: 'u1', label: 'Alex Petit', upn: '' }]);
  });
  test('quelqu’un de l’annuaire se trouve comme un chat : nom exact ou seul morceau, son chat sera ouvert à l’envoi', () => {
    const all = promptDirectory(PEOPLE, USERS);
    expect(promptTarget('alex petit', all)).toEqual({ to: 'u1', label: 'Alex Petit', upn: 'alex.petit@example.com' });
    expect(promptTarget('sans adr', all)).toEqual({ to: 'u5', label: 'Sans Adresse', upn: '' });
    expect(promptTarget('dominique', all)).toEqual({ ambiguous: 2 });
    expect(promptTarget('Dominique Roux (d.roux@example.com)', all)).toEqual({ to: 'u4', label: 'Dominique Roux (d.roux@example.com)', upn: 'd.roux@example.com' });
    expect(promptTarget('durand', all)).toEqual({ chatId: 'c2', label: 'Élodie Durand' });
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
  test('annuaire lu : il est annoncé, et quelqu’un de l’annuaire est nommé avec son adresse', () => {
    expect(promptToHint('', null, true, 42)).toMatch(/annuaire de l’organisation \(42 personnes\)/);
    expect(promptToHint('', null, false, 42)).toMatch(/directory \(42 people\)/);
    expect(promptToHint('', null, true, 0)).toMatch(/^Un nom parmi tes chats Teams, ou/);
    expect(promptToHint('zoé', null, true, 42)).toMatch(/ni dans l’annuaire/);
    expect(promptToHint('alex', { to: 'u1', label: 'Alex Petit', upn: 'alex.petit@example.com' }, true, 42)).toBe('→ Alex Petit (alex.petit@example.com) · le chat 1:1 sera ouvert (ou retrouvé) à l’envoi');
    expect(promptToHint('dom', { to: 'u4', label: 'Dominique Roux (d.roux@example.com)', upn: 'd.roux@example.com' }, true, 42)).toMatch(/^→ Dominique Roux \(d\.roux@example\.com\) · /);
    expect(promptToHint('sans', { to: 'u5', label: 'Sans Adresse', upn: '' }, false, 42)).toMatch(/^→ Sans Adresse · the 1:1 chat will be opened/);
  });
});

describe('promptCallLink', () => {
  const ME = '11111111-1111-1111-1111-111111111111', ALEX = '22222222-2222-2222-2222-222222222222', NOUPN = '33333333-3333-3333-3333-333333333333';
  const USERS = [{ id: ALEX, name: 'Alex Petit', upn: 'alex.petit@example.com' }, { id: NOUPN, name: 'Sans Adresse', upn: '' },
    { id: 'u4', name: 'Dominique Roux', upn: 'dominique.roux@example.com' }, { id: 'u5', name: 'Dominique Roux', upn: 'd.roux@example.com' }];
  const link = (u: string) => 'msteams:/l/call/0/0?users=' + encodeURIComponent(u);
  test('quelqu’un de l’annuaire : son adresse de connexion, à défaut son id Entra', () => {
    expect(promptCallLink({ to: ALEX, label: 'Alex Petit', upn: 'alex.petit@example.com' }, USERS)).toBe(link('alex.petit@example.com'));
    expect(promptCallLink({ to: NOUPN, label: 'Sans Adresse', upn: '' }, USERS)).toBe(link('8:orgid:' + NOUPN));
  });
  test('une adresse tapée : elle-même, annuaire ou non', () => {
    expect(promptCallLink({ to: 'camille.martin@example.com', label: 'Camille Martin' }, [])).toBe(link('camille.martin@example.com'));
  });
  test('un chat 1:1 : l’autre membre, par les ids du chat, sinon par son nom dans l’annuaire', () => {
    expect(promptCallLink({ chatId: `19:${ME}_${ALEX}@unq.gbl.spaces`, label: 'Nom changé' }, USERS)).toBe(link('alex.petit@example.com'));
    expect(promptCallLink({ chatId: `19:${ALEX.toUpperCase()}_${ME}@unq.gbl.spaces`, label: 'x' }, USERS)).toBe(link('alex.petit@example.com'));
    expect(promptCallLink({ chatId: '19:autre-forme@thread.v2', label: 'alex  PETIT' }, USERS)).toBe(link('alex.petit@example.com'));
  });
  test('injoignable : rien à appeler', () => {
    for (const t of [null, undefined, 'x', { ambiguous: 2 }, {}]) expect(promptCallLink(t, USERS), String(t)).toBe('');
    expect(promptCallLink({ chatId: `19:${ME}_${ALEX}@unq.gbl.spaces`, label: 'Alex Petit' }, null)).toBe('');
    expect(promptCallLink({ chatId: 'c9', label: 'Dominique Roux' }, USERS)).toBe('');   // homonymes : on ne devine pas
    expect(promptCallLink({ chatId: 'c9', label: 'Inconnu' }, USERS)).toBe('');
  });
});
