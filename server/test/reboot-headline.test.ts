// Liste d'avant le redémarrage : ses titres disent combien de sessions sont déjà revenues (réouverture automatique,
// clic) et combien restent fermées. Fonctions extraites du fichier servi.
import { describe, expect, test } from 'vitest';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');
const cut = <F>(name: string): F => {
  const m = js.match(new RegExp('\\nfunction ' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n'));
  if (!m) throw new Error(name + ' introuvable dans la page');
  return new Function(m[0] + '\nreturn ' + name + ';')() as F;
};
const headline = cut<(rb: unknown, fr: boolean, when: string) => string>('rebootHeadline');
const banner = cut<(rb: unknown, fr: boolean) => string>('rebootBannerText');
const rb = (n: number, back?: number): unknown => ({ at: 0, sessions: Array.from({ length: n }, (_, i) => ({ sessionId: String(i) })), ...(back === undefined ? {} : { back }) });

describe('titres de la liste d’avant le redémarrage', () => {
  test('aucune session revenue : le titre d’avant', () => {
    expect(headline(rb(18), true, '02/12/2026 14:39:48')).toBe('Windows a redémarré — 18 sessions étaient ouvertes le 02/12/2026 14:39:48');
    expect(headline(rb(1, 0), true, 'x')).toBe('Windows a redémarré — 1 session était ouverte le x');
    expect(banner(rb(18), true)).toBe('↻ 18 sessions ouvertes avant le redémarrage — rouvrir…');
  });
  test('des sessions déjà rouvertes : le titre les compte et dit que la liste est ce qui reste fermé', () => {
    expect(headline(rb(18, 15), true, '02/12/2026 14:39:48')).toBe('Windows a redémarré le 02/12/2026 14:39:48 — 15 sessions déjà rouvertes, 18 encore fermées');
    expect(headline(rb(1, 1), true, 'x')).toBe('Windows a redémarré le x — 1 session déjà rouverte, 1 encore fermée');
    expect(headline(rb(18, 15), false, 'x')).toBe('Windows restarted on x — 15 sessions already reopened, 18 still closed');
    expect(banner(rb(18, 15), true)).toBe('↻ 18 sessions encore fermées depuis le redémarrage — rouvrir…');
    expect(banner(rb(1, 2), false)).toBe('↻ 1 session still closed since the restart — reopen…');
  });
});
