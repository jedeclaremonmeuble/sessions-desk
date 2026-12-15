// Page : ce que le tableau de bord des postes dit de l'envoi des mesures (ddNote, PURE, extraite de datadog.js).
import { describe, expect, test } from 'vitest';
import { pageSource } from './page-source.ts';

const m = /\nfunction ddNote\(dd, now\) \{[\s\S]*?\n\}\n/.exec(pageSource().replace(/\r\n/g, '\n'));
if (!m) throw new Error('ddNote introuvable dans la page');
const ddNote = new Function(`const T = (fr, en) => fr;${m[0]}; return ddNote;`)() as (dd: unknown, now: number) => { text: string; bad: boolean };
const NOW = 1_800_000_000_000;

describe('ddNote', () => {
  test('n’envoie pas, premier envoi, à l’instant, il y a N minutes', () => {
    expect(ddNote(null, NOW).text).toContain('n’envoie pas');
    expect(ddNote({ sending: true, at: 0, error: null }, NOW).text).toContain('Premier envoi');
    expect(ddNote({ sending: true, at: NOW + 500, error: null }, NOW).text).toContain('à l’instant');
    expect(ddNote({ sending: true, at: NOW - 3 * 60000, error: null }, NOW)).toEqual({ text: 'Mesures de ce poste envoyées il y a 3 min.', bad: false });
  });
  test('un échec passe avant la date du dernier envoi', () => expect(ddNote({ sending: true, at: NOW, error: 'clé refusée' }, NOW)).toEqual({ text: 'Mesures de ce poste non envoyées : clé refusée', bad: true }));
});
