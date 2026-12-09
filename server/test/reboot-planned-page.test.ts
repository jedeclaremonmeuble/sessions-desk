// « Redémarrage prévu » dans la page : titres du panneau et du bandeau, note après un envoi tapé à la main. Fonctions
// extraites du fichier servi.
import { describe, expect, test } from 'vitest';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');
const cut = <F>(name: string): F => {
  const m = js.match(new RegExp('\\nfunction ' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n'));
  if (!m) throw new Error(name + ' introuvable dans la page');
  return new Function(m[0] + '\nreturn ' + name + ';')() as F;
};
const headline = cut<(rp: unknown, fr: boolean, when: string) => string>('rebootPlanHeadline');
const banner = cut<(rp: unknown, fr: boolean) => string>('rebootPlanBanner');
const note = cut<(rp: unknown, fr: boolean) => string>('rebootSentNote');
const rp = (n: number): unknown => ({ at: 0, working: Array.from({ length: n }, (_, i) => ({ sessionId: String(i), title: 'T' + i, why: 'au travail' })), timers: [], ready: !n });

describe('redémarrage prévu', () => {
  test('des sessions retiennent encore le poste', () => {
    expect(headline(rp(3), true, '14:05')).toBe('⏳ Redémarrage prévu depuis 14:05 — 3 sessions retiennent encore le poste');
    expect(headline(rp(1), true, '14:05')).toBe('⏳ Redémarrage prévu depuis 14:05 — 1 session retient encore le poste');
    expect(headline(rp(2), false, '2:05 PM')).toBe('⏳ Restart planned since 2:05 PM — 2 sessions still hold the machine');
    expect(banner(rp(1), true)).toBe('⏳ Redémarrage prévu : 1 session encore au travail');
    expect(banner(rp(4), false)).toBe('⏳ Restart planned: 4 sessions still at work');
  });
  test('plus rien au travail : prête', () => {
    expect(headline(rp(0), true, '14:05')).toBe('✓ Prête à redémarrer — plus aucune session au travail (redémarrage prévu depuis 14:05)');
    expect(banner(rp(0), true)).toBe('✓ Redémarrage prévu : prête à redémarrer');
    expect(banner(rp(0), false)).toBe('✓ Restart planned: ready to restart');
  });
  test('un envoi à la main pendant le mode le rappelle ; hors du mode, rien', () => {
    expect(note(rp(0), true)).toBe(' — redémarrage prévu : attends la fin de ce tour avant de redémarrer');
    expect(note(null, true)).toBe('');
    expect(note(undefined, false)).toBe('');
  });
});
