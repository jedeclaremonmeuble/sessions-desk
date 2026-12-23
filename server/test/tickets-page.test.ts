// Références de ticket dans la page (tkRef, tkUrl, tkIds, sessionTicket) : la forme d'une référence et l'adresse d'un
// ticket viennent du module « tickets » du poste (data.tickets), jamais du code. Fonctions extraites du fichier servi.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');
function grab(name: string): string {
  const m = js.match(new RegExp('\\nfunction ' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n'));
  if (!m) throw new Error(name + ' introuvable dans la page');
  return m[0];
}
type Fn = (...a: any[]) => any;
const { tkRef, tkUrl, tkIds, sessionTicket } = new Function(['tkRef', 'tkUrl', 'tkIds', 'sessionTicket'].map(grab).join('')
  + '\nreturn { tkRef, tkUrl, tkIds, sessionTicket };')() as { tkRef: Fn; tkUrl: Fn; tkIds: Fn; sessionTicket: Fn };

const T1 = { pattern: 'ABC-(\\d{4,10})', ref: 'ABC-{id}', url: 'https://tickets.example.com/t/{id}', label: 'Suivi' };
const T2 = { pattern: 'TK\\d+', ref: 'TK{id}', url: '', label: '' };

describe('tickets dans la page', () => {
  test('référence et adresse d’après le module ; sans module, l’identifiant seul et pas d’adresse', () => {
    expect(tkRef('111111', T1)).toBe('ABC-111111');
    expect(tkRef('111111', null)).toBe('111111');
    expect(tkUrl('111111', T1)).toBe('https://tickets.example.com/t/111111');
    expect(tkUrl('111111', T2)).toBe('');
    expect(tkUrl('111111', null)).toBe('');
  });
  test('tickets cités : 1er groupe du motif, sinon la référence sans ce qui entoure {id} ; pas un numéro plus long', () => {
    expect(tkIds('voir abc-222222 puis ABC-111111, ABC-222222 et ABC-1234567890123', T1)).toEqual(['222222', '111111']);
    expect(tkIds('TK42 et TK7', T2)).toEqual(['42', '7']);
    expect(tkIds('ABC-111111', null)).toEqual([]);
    expect(tkIds('ABC-111111', { pattern: '(', ref: '{id}' })).toEqual([]);
  });
  test('le ticket d’une session : sujet actuel, puis titre, nom, tags, derniers messages', () => {
    expect(sessionTicket({ title: 'Export ABC-111111', topicHd: 'ABC-222222' }, T1)).toBe('222222');
    expect(sessionTicket({ title: 'Export ABC-111111', prompts: [{ text: 'ABC-333333' }] }, T1)).toBe('111111');
    expect(sessionTicket({ title: 'Export', tags: [{ axis: 'hd', v: 'ABC-444444' }] }, T1)).toBe('444444');
    expect(sessionTicket({ title: 'Export', prompts: [{ text: 'ABC-555555' }, { text: 'puis ABC-666666' }] }, T1)).toBe('666666');
    expect(sessionTicket({ title: 'Export', prompts: [{ text: 'ABC-555555' }, { text: '📨 Session « Tableau ABC-777777 » (ab12cd34) : vois ABC-777777' }] }, T1)).toBe('555555');   // message d'une autre session : ignoré
    expect(sessionTicket({ title: 'Export ABC-111111' }, null)).toBeNull();
    expect(sessionTicket({ title: 'Rien à voir' }, T1)).toBeNull();
  });
  test('à défaut, le ticket de la validation métier la plus récente, non retirée', () => {
    const vals = [{ hd: 'ABC-777777', at: 10 }, { hd: 'ABC-888888', at: 30 }, { hd: 'ABC-999999', at: 40, withdrawn: true }, { hd: null, at: 50 }];
    expect(sessionTicket({ title: 'Export' }, T1, vals)).toBe('888888');
    expect(sessionTicket({ title: 'Export', prompts: [{ text: 'ABC-555555' }] }, T1, vals)).toBe('555555');
    expect(sessionTicket({ title: 'Export' }, T1, [{ hd: 'sans rapport', at: 1 }])).toBeNull();
    expect(sessionTicket({ title: 'Export' }, T1, null)).toBeNull();
  });
});
