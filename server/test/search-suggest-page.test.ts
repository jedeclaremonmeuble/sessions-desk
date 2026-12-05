// Page : suggestions de la recherche (searchSuggest) — filtres « axe: » proposés au début d'un mot, puis les valeurs
// de l'axe choisi avec leur nombre de sessions. Extraite de app.js et exécutée seule.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { PAGE_DIR } from './helpers.ts';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
function grab(re: RegExp, what: string): string { const m = re.exec(js); if (!m) throw new Error(what + ' introuvable dans la page'); return m[0]; }
const code = grab(/\nconst norm = [^\n]*\n/, 'norm') + grab(/\nconst tagSlug = [^\n]*\n/, 'tagSlug')
  + grab(/\nfunction searchSuggest\(value, items, L\) \{[\s\S]*?\n\}\n/, 'searchSuggest');
const searchSuggest = new Function(code + '\nreturn searchSuggest;')() as (v: string, items: unknown[], L: unknown) => any;

type It = { tags?: { axis: string; v: string }[]; state?: string; machine?: string; folder?: string; hidden?: boolean; hay: string };
const it = (o: Partial<It>): It => ({ hay: '', ...o });
const ITEMS: It[] = [
  it({ state: 'waiting', hay: 'power dial relance', tags: [{ axis: 'domaine', v: 'Téléphonie' }, { axis: 'fonction', v: 'power-dial' }, { axis: 'origine', v: 'interactive' }] }),
  it({ state: 'idle', hay: 'appels sortants', tags: [{ axis: 'domaine', v: 'Téléphonie' }, { axis: 'outil', v: 'Twilio' }] }),
  it({ state: 'idle', hay: 'factures', tags: [{ axis: 'domaine', v: 'Comptabilité' }, { axis: 'hd', v: 'HD-111111' }] }),
  it({ state: 'idle', hidden: true, hay: 'vieille', tags: [{ axis: 'domaine', v: 'Archives' }] }),
];
const L = {
  axes: ['domaine', 'outil', 'fonction', 'origine', 'hd', 'tag', 'etat', 'poste', 'dossier'].map(name => ({ name, desc: name + ' (desc)' })),
  alias: { state: 'etat', machine: 'poste', folder: 'dossier' },
  origine: { interactive: 'interactive (libellé)' }, state: { waiting: 'bloquée', idle: 'inactive' },
  // Prédicat simplifié de la liste : « axe:slug » exact sur les tags, sinon texte.
  match: (x: It, t: string) => /^[a-z]+:/.test(t) ? (x.tags || []).some(g => g.axis + ':' + g.v.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '') === t) : x.hay.includes(t),
};
const ins = (v: string): string[] => (searchSuggest(v, ITEMS, L)?.items || []).map((x: { insert: string }) => x.insert);

describe('searchSuggest : les filtres', () => {
  test('zone vide : tous les axes qui ont au moins une valeur (ni poste ici, aucune machine)', () => {
    const st = searchSuggest('', ITEMS, L);
    expect(st.mode).toBe('axis');
    expect(ins('')).toEqual(['domaine:', 'outil:', 'fonction:', 'origine:', 'hd:', 'tag:', 'etat:']);
  });
  test('début de mot : les axes qui commencent par lui, en fin de recherche seulement', () => {
    expect(ins('ta')).toEqual(['tag:']);
    expect(ins('power do')).toEqual(['domaine:']);
    expect(searchSuggest('power do', ITEMS, L).start).toBe(6);
  });
  test('rien à proposer : mot libre, espace après un mot', () => {
    expect(searchSuggest('facture', ITEMS, L)).toBeNull();
    expect(searchSuggest('tag:power-dial ', ITEMS, L)).toBeNull();
    expect(searchSuggest('zzz:abc', ITEMS, L)).toBeNull();
  });
});

describe('searchSuggest : les valeurs', () => {
  test('domaine: — slugs, libellé d’origine, le plus fréquent d’abord, masquées exclues', () => {
    const st = searchSuggest('domaine:', ITEMS, L);
    expect(st.mode).toBe('value');
    expect(st.items).toEqual([
      { insert: 'domaine:telephonie', label: 'Téléphonie', hint: '', n: 2 },
      { insert: 'domaine:comptabilite', label: 'Comptabilité', hint: '', n: 1 }]);
  });
  test('ce qui est tapé après « : » filtre, accents ignorés, début de valeur d’abord', () => {
    expect(ins('domaine:tel')).toEqual(['domaine:telephonie']);
    expect(ins('domaine:Télé')).toEqual(['domaine:telephonie']);   // majuscules et accents ignorés
    expect(ins('domaine:co')).toEqual(['domaine:comptabilite']);
  });
  test('tag: — tous les axes, l’axe en indication', () => {
    const st = searchSuggest('tag:', ITEMS, L);
    expect(st.items.map((x: { insert: string; hint: string }) => x.insert + '/' + x.hint)).toEqual(expect.arrayContaining(['tag:telephonie/domaine', 'tag:twilio/outil', 'tag:hd-111111/hd', 'tag:power-dial/fonction']));
  });
  test('demandeur: — qui a ouvert le ticket ; le nom tel qu’il s’affiche, le filtre en slug', () => {
    const items = [...ITEMS, it({ state: 'idle', hay: 'export', tags: [{ axis: 'hd', v: 'HD-222222' }, { axis: 'demandeur', v: 'MARTIN Camille' }] })];
    const L2 = { ...L, axes: [...L.axes, { name: 'demandeur', desc: 'demandeur (desc)' }] };
    expect(searchSuggest('dem', items, L2).items.map((x: { insert: string }) => x.insert)).toEqual(['demandeur:']);
    expect(searchSuggest('dem', ITEMS, L2)).toBeNull();                       // personne à proposer : l’axe ne s’offre pas
    expect(searchSuggest('demandeur:cam', items, L2).items).toEqual([{ insert: 'demandeur:martin-camille', label: 'MARTIN Camille', hint: '', n: 1 }]);
  });
  test('responsable: — à qui le ticket est confié, proposé comme le demandeur', () => {
    const items = [...ITEMS, it({ state: 'idle', hay: 'export', tags: [{ axis: 'demandeur', v: 'MARTIN Camille' }, { axis: 'responsable', v: 'DURAND Alex' }] })];
    const L2 = { ...L, axes: [...L.axes, { name: 'demandeur', desc: 'd' }, { name: 'responsable', desc: 'r' }] };
    expect(searchSuggest('res', items, L2).items.map((x: { insert: string }) => x.insert)).toEqual(['responsable:']);
    expect(searchSuggest('responsable:', items, L2).items).toEqual([{ insert: 'responsable:durand-alex', label: 'DURAND Alex', hint: '', n: 1 }]);
  });
  test('etat: et state: — libellés, l’alias garde le mot tapé', () => {
    expect(searchSuggest('etat:', ITEMS, L).items.map((x: { insert: string; label: string; n: number }) => [x.insert, x.label, x.n])).toEqual([['etat:idle', 'inactive', 2], ['etat:waiting', 'bloquée', 1]]);
    expect(ins('state:w')).toEqual(['state:waiting']);
  });
  test('origine: — libellé traduit', () => {
    expect(searchSuggest('origine:', ITEMS, L).items[0]).toMatchObject({ insert: 'origine:interactive', label: 'interactive (libellé)' });
  });
  test('comptées parmi les sessions que les autres mots retiennent ; filtre déjà posé non reproposé', () => {
    expect(searchSuggest('domaine:telephonie outil:', ITEMS, L).items).toEqual([{ insert: 'outil:twilio', label: 'Twilio', hint: '', n: 1 }]);
    expect(ins('domaine:telephonie domaine:')).toEqual([]);
    expect(searchSuggest('factures domaine:', ITEMS, L).items.map((x: { insert: string }) => x.insert)).toEqual(['domaine:comptabilite']);
  });
  test('poste: — les machines des sessions', () => {
    const items = [it({ machine: 'Atelier', hay: '' }), it({ machine: 'atelier', hay: '' }), it({ machine: 'Portable', hay: '' })];
    expect(searchSuggest('poste:', items, L).items.map((x: { insert: string; n: number }) => [x.insert, x.n])).toEqual([['poste:atelier', 2], ['poste:portable', 1]]);
    expect(searchSuggest('', items, L).items.map((x: { insert: string }) => x.insert)).toEqual(['poste:']);
  });
});

describe('searchSuggest : dossier:', () => {
  const items: It[] = [it({ folder: 'Clients/Export Q1', hay: 'a' }), it({ folder: 'Clients', hay: 'b' }), it({ hay: 'c' })];
  test('les dossiers et leurs parents, avec leur nombre de sessions', () => {
    const r = searchSuggest('dossier:', items, L);
    expect(r.items.map((x: { insert: string; label: string; n: number }) => [x.insert, x.label, x.n])).toEqual([['dossier:clients', 'Clients', 2], ['dossier:clients/export-q1', 'Clients/Export Q1', 1]]);
  });
  test('l’axe est proposé seulement quand une session est rangée', () => {
    expect((searchSuggest('do', items, L)?.items || []).map((x: { insert: string }) => x.insert)).toContain('dossier:');
    expect((searchSuggest('do', [it({ hay: 'x' })], L)?.items || []).map((x: { insert: string }) => x.insert)).not.toContain('dossier:');
  });
});
