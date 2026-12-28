// Page : le bandeau des interlocuteurs (module « presence ») — les fonctions PURES de presence.js, extraites du script.
import { describe, expect, test } from 'vitest';
import { pageSource } from './page-source.ts';

const src = pageSource().replace(/\r\n/g, '\n');
function cut(sig: string): string {
  const at = src.indexOf('\nfunction ' + sig + ' {');
  if (at < 0) throw new Error(sig + ' introuvable dans la page');
  return src.slice(at, src.indexOf('\n}\n', at) + 3);
}
const code = ['presenceWords(word)', 'presenceLabel(availability, activity)', 'presenceInitials(name)', 'presenceLink(kind, upn)', 'presenceDue(conf, asked, now, hidden, busy)', 'presenceNote(got)', 'presenceCount(people)'].map(cut).join('\n');
const page = new Function(`const T = (fr, en) => fr;${code}; return { presenceLabel, presenceInitials, presenceLink, presenceDue, presenceNote, presenceCount };`)() as {
  presenceLabel: (availability: unknown, activity: unknown) => { dot: string; text: string };
  presenceInitials: (name: unknown) => string;
  presenceLink: (kind: string, upn: unknown) => string;
  presenceDue: (conf: unknown, asked: number, now: number, hidden: boolean, busy: boolean) => boolean;
  presenceNote: (got: unknown) => string;
  presenceCount: (people: unknown) => { dot: string; n: number }[];
};
const NOW = 1_800_000_000_000;

describe('presenceLabel', () => {
  test('la pastille suit la disponibilité, le texte l’activité quand elle est connue', () => {
    expect(page.presenceLabel('Available', 'Available')).toEqual({ dot: 'ok', text: 'Disponible' });
    expect(page.presenceLabel('Busy', 'InAMeeting')).toEqual({ dot: 'busy', text: 'En réunion' });
    expect(page.presenceLabel('Busy', 'InACall')).toEqual({ dot: 'busy', text: 'En communication' });
    expect(page.presenceLabel('DoNotDisturb', 'Presenting')).toEqual({ dot: 'dnd', text: 'Présente son écran' });
    expect(page.presenceLabel('BeRightBack', 'BeRightBack')).toEqual({ dot: 'away', text: 'De retour bientôt' });
    expect(page.presenceLabel('Offline', 'OffWork')).toEqual({ dot: 'off', text: 'Hors du travail' });
    expect(page.presenceLabel('Away', 'UneActiviteNouvelle')).toEqual({ dot: 'away', text: 'Absent' });
  });
  test('inconnue, absente ou piégée : pastille grise, « Statut inconnu »', () => {
    for (const v of ['PresenceUnknown', undefined, null, 'constructor', 'toString', '__proto__']) expect(page.presenceLabel(v, v), String(v)).toEqual({ dot: 'unk', text: 'Statut inconnu' });
  });
});

describe('presenceInitials, presenceLink', () => {
  test('initiales du prénom et du nom, d’une adresse à défaut', () => {
    expect(page.presenceInitials('Camille Martin')).toBe('CM');
    expect(page.presenceInitials('Jean-Pierre de la Tour')).toBe('JT');
    expect(page.presenceInitials('élodie')).toBe('É');
    expect(page.presenceInitials('camille.martin@example.com')).toBe('CM');
    for (const v of ['', null, undefined, '  ']) expect(page.presenceInitials(v)).toBe('?');
  });
  test('l’appel et le chat s’ouvrent dans Teams par l’adresse de connexion, échappée ; rien sans adresse', () => {
    expect(page.presenceLink('call', 'camille.martin@example.com')).toBe('msteams:/l/call/0/0?users=camille.martin%40example.com');
    expect(page.presenceLink('chat', 'a+b@example.com')).toBe('msteams:/l/chat/0/0?users=a%2Bb%40example.com');
    expect(page.presenceLink('autre', 'a&x=1@example.com')).toBe('msteams:/l/call/0/0?users=a%26x%3D1%40example.com');
    for (const v of ['', null, undefined, 'sans arobase', 'a b@example.com', '22222222-2222-2222-2222-000000000001']) expect(page.presenceLink('call', v), String(v)).toBe('');
  });
});

describe('presenceCount', () => {
  test('bandeau replié : un compte par couleur, les disponibles d’abord, « ne pas déranger » avec les occupés, une personne non lue à part', () => {
    const p = (availability: string, o = {}) => ({ availability, activity: availability, ...o });
    expect(page.presenceCount([p('Offline'), p('Busy'), p('DoNotDisturb'), p('Available'), p('Available'), p('Available', { error: 'inconnue' })]))
      .toEqual([{ dot: 'ok', n: 2 }, { dot: 'busy', n: 2 }, { dot: 'off', n: 1 }, { dot: 'unk', n: 1 }]);
    expect(page.presenceCount([])).toEqual([]);
    expect(page.presenceCount(undefined)).toEqual([]);
  });
});

describe('presenceDue, presenceNote', () => {
  test('on relit au rythme du réglage, jamais page cachée, demande en cours ou sans personne', () => {
    const conf = { people: ['camille.martin@example.com'], every: 60 };
    expect(page.presenceDue(conf, 0, NOW, false, false)).toBe(true);
    expect(page.presenceDue(conf, NOW - 59_000, NOW, false, false)).toBe(false);
    expect(page.presenceDue(conf, NOW - 60_000, NOW, false, false)).toBe(true);
    expect(page.presenceDue(conf, 0, NOW, true, false)).toBe(false);
    expect(page.presenceDue(conf, 0, NOW, false, true)).toBe(false);
    expect(page.presenceDue({ people: ['camille.martin@example.com'], every: 1 }, NOW - 29_000, NOW, false, false)).toBe(false);
    for (const none of [null, undefined, {}, { people: [] }, { people: 'x' }]) expect(page.presenceDue(none, 0, NOW, false, false)).toBe(false);
  });
  test('la ligne sous le bandeau : rien quand tout va, le réglage éteint, l’erreur du veilleur', () => {
    expect(page.presenceNote(null)).toBe('');
    expect(page.presenceNote({ at: NOW, people: [], error: null })).toBe('');
    expect(page.presenceNote({ off: true, at: 0, people: [], error: null })).toContain('"presence": true');
    expect(page.presenceNote({ at: 0, people: [], error: 'jeton refusé' })).toBe('Présence Teams non lue : jeton refusé');
  });
});
