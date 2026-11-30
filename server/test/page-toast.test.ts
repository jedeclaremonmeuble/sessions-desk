// Message en bas de l'écran : l'allure du retour d'un geste (fait, en cours, refusé). Fonction PURE d'app.js, extraite du
// fichier servi — la page n'est pas un module.
import { describe, expect, test } from 'vitest';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');
const m = js.match(/\nfunction toastLook\([^)]*\) \{[\s\S]*?\n\}\n/);
if (!m) throw new Error('toastLook introuvable dans la page');
const toastLook = new Function(m[0] + '\nreturn toastLook;')() as (t: string) => string;

describe('allure du message', () => {
  test('refus et échecs', () => {
    for (const t of ['⛔ lanceur injoignable', 'échec de la demande', 'non relancée : session au travail', 'modèle non changé : session au travail',
      'refusé : déjà en cours', 'passation non lancée : x', 'request failed', 'not restarted: busy', '⚠ Abandon refusé', 'onglet introuvable — tu peux la relancer'])
      expect(toastLook(t), t).toBe('ko');
  });
  test('en cours : points de suspension finaux', () => {
    expect(toastLook('fermeture de « HD-111111 »…')).toBe('run');
    expect(toastLook('closing "x"...')).toBe('run');
  });
  test('fait', () => {
    for (const t of ['ajoutée aux favoris', 'session fermée — reprenable depuis « Fermées »', '✅ ordre transmis', 'fermeture annulée', 'onglet affiché'])
      expect(toastLook(t), t).toBe('ok');
  });
});
