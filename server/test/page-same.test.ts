// Demandes de la même panne, dans la page : ce qu'un feu vert emporte, ce que dit son bouton, ce qu'on dit de chaque
// demande du groupe. Fonctions PURES de la page, extraites du fichier servi — la page n'est pas un module.
import { PAGE_TICKETS } from './page-tickets.ts';
import { pageSource } from './page-source.ts';
import { describe, expect, test } from 'vitest';

const js = pageSource().replace(/\r\n/g, '\n');
function grab(name: string): string {
  const m = js.match(new RegExp('\\nfunction ' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n'));
  if (!m) throw new Error(name + ' introuvable dans la page');
  return m[0];
}
type Fns = { sameCascade: (same: unknown) => { closes: string[]; kept: string[] }; sameGoLabel: (label: string, closes: string[] | null) => string;
  sameMemberText: (state: string, go: boolean, refused: unknown) => string; ordersSig: (vw: unknown, o: unknown) => string };
const fns = new Function('const T = (fr) => fr;' + PAGE_TICKETS + ['sameCascade', 'sameGoLabel', 'sameMemberText', 'ordersSig'].map(grab).join('\n')
  + '\nreturn { sameCascade, sameGoLabel, sameMemberText, ordersSig };')() as Fns;

const group = { same: [{ hd: '111111', state: 'open' }, { hd: '222222', state: 'engaged' }, { hd: '333333', state: 'closed' }, { hd: '444444', state: 'open' }, { hd: '555555', state: 'shipped' }, { hd: '666666', state: 'unknown' }], related: ['777777'] };

describe('sameCascade : ce que le feu vert fait des autres demandes de la même panne', () => {
  test('clôt les demandes ouvertes ; garde celles où un travail est engagé ; ne dit rien des autres', () => {
    expect(fns.sameCascade(group)).toEqual({ closes: ['111111', '444444'], kept: ['222222'] });
  });
  test('une demande seulement liée n’est jamais close', () => {
    expect(fns.sameCascade({ same: [], related: ['777777'] })).toEqual({ closes: [], kept: [] });
  });
  test('sans groupe', () => {
    for (const v of [null, undefined, {}]) expect(fns.sameCascade(v)).toEqual({ closes: [], kept: [] });
  });
});

describe('sameGoLabel : le bouton dit ce qu’il clôt', () => {
  test('nommées jusqu’à deux, comptées au-delà', () => {
    expect(fns.sameGoLabel('▶ Feu vert (go)', ['111111'])).toBe('▶ Feu vert (go) — clôt aussi HD-111111');
    expect(fns.sameGoLabel('▶ Feu vert (go)', ['111111', '444444'])).toBe('▶ Feu vert (go) — clôt aussi HD-111111, HD-444444');
    expect(fns.sameGoLabel('▶ Feu vert (go)', ['111111', '222222', '333333'])).toBe('▶ Feu vert (go) — clôt aussi 3 demandes');
  });
  test('rien à clore : le libellé d’avant', () => {
    expect(fns.sameGoLabel('▶ Feu vert (go)', [])).toBe('▶ Feu vert (go)');
    expect(fns.sameGoLabel('▶ Feu vert (go)', null)).toBe('▶ Feu vert (go)');
  });
});

describe('sameMemberText : où en est chaque demande du groupe', () => {
  test('« close par le feu vert donné ici » seulement là où le feu vert est offert', () => {
    expect(fns.sameMemberText('open', true, null)).toContain('close par le feu vert donné ici');
    expect(fns.sameMemberText('open', false, null)).toBe('ouverte');
  });
  test('travail engagé : jamais close seule', () => {
    expect(fns.sameMemberText('engaged', true, null)).toContain('jamais close seule');
  });
  test('clôture refusée : dite tant que la demande n’est pas close', () => {
    expect(fns.sameMemberText('open', true, { at: 1, reason: 'REFUSED: ticket verrouillé' })).toContain('⚠ clôture refusée — ticket verrouillé');
    expect(fns.sameMemberText('closed', true, { at: 1, reason: 'REFUSED: ticket verrouillé' })).toBe('close');
  });
});

describe('ordersSig : le bloc « Piloter » suit le groupe', () => {
  const vw = { stage: 'diagnosis-held', run: 'settled', held: false, orders: ['go'], abandon: true };
  test('une demande du groupe change d’état, ou le groupe change : la signature change', () => {
    const a = fns.ordersSig({ ...vw, same: { same: [{ hd: '111111', state: 'open' }], related: [] } }, {});
    expect(fns.ordersSig({ ...vw, same: { same: [{ hd: '111111', state: 'closed' }], related: [] } }, {})).not.toBe(a);
    expect(fns.ordersSig({ ...vw, same: { same: [{ hd: '111111', state: 'open' }], related: ['222222'] } }, {})).not.toBe(a);
    expect(fns.ordersSig(vw, {})).not.toBe(a);
    expect(fns.ordersSig({ ...vw, same: { same: [{ hd: '111111', state: 'open' }], related: [] } }, {})).toBe(a);
  });
});
