// Ordre donné depuis le bloc « Piloter » : la tête du bloc dit qu'il part, puis qu'il attend le lanceur, jusqu'à ce que
// la demande bouge. Fonction PURE de la page, extraite du fichier servi — la page n'est pas un module.
import { describe, expect, test } from 'vitest';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');
function grab(name: string): string {
  const m = js.match(new RegExp('\\nfunction ' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n'));
  if (!m) throw new Error(name + ' introuvable dans la page');
  return m[0];
}
type Watch = { at: number; timedOut: boolean };
const orderPending = new Function("const hhmm = t => 'HH:MM'; const T = (fr, en) => fr;" + grab('orderPending') + '\nreturn orderPending;')() as
  (sending: string | null, watch: Watch | null, now: number) => { look: string; text: string } | null;

describe('ordre en route', () => {
  test('rien en route : pas de ligne', () => {
    expect(orderPending(null, null, 0)).toBeNull();
  });
  test('envoi : le geste cliqué est nommé', () => {
    expect(orderPending('🚀 Livrer', null, 0)).toEqual({ look: 'sending', text: 'Envoi de « 🚀 Livrer » au lanceur…' });
    // Libellé inconnu (clic au clavier hors du bloc) : la ligne reste, sans nom.
    expect(orderPending('', null, 0)).toEqual({ look: 'sending', text: 'Envoi de l’ordre au lanceur…' });
  });
  test('l’envoi prime sur une attente précédente', () => {
    expect(orderPending('Relire', { at: 0, timedOut: false }, 5000)!.look).toBe('sending');
  });
  test('accepté : attente du lanceur, secondes comptées', () => {
    expect(orderPending(null, { at: 1000, timedOut: false }, 13400)).toEqual({ look: 'waiting', text: 'Ordre transmis à HH:MM — en attente du lanceur (12 s)…' });
  });
  test('délai passé : dit sans tourner', () => {
    const p = orderPending(null, { at: 0, timedOut: true }, 999999)!;
    expect(p.look).toBe('late');
    expect(p.text).toMatch(/pas encore pris par le lanceur/);
  });
});
