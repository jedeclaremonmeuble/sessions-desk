// Page : une session rouverte depuis la page s'affiche d'elle-même une fois listée (reopenStep). Fonction PURE,
// extraite de app.js et exécutée seule.
import { describe, expect, test } from 'vitest';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');
function cut<T>(name: string, sig: string): T {
  const m = new RegExp(`\\nfunction ${name}\\(${sig}\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js);
  if (!m) throw new Error(`${name} introuvable dans la page`);
  return new Function(`${m[0]}; return ${name};`)() as T;
}
const reopenStep = cut<(w: object | null, sessions: object[] | null, where: string, now: number) => string>('reopenStep', 'w, sessions, where, now');

const SID = '11111111-1111-1111-1111-111111111111', OTHER = '22222222-2222-2222-2222-222222222222';
const FIND = '?view=find&q=facture';
const w = { sid: SID, from: FIND, until: 100_000 };

describe('session rouverte depuis la page', () => {
  test('rien de demandé : rien à faire', () => {
    expect(reopenStep(null, [{ sessionId: SID }], FIND, 1)).toBe('wait');
  });
  test('pas encore listée : on attend', () => {
    expect(reopenStep(w, [], FIND, 1)).toBe('wait');
    expect(reopenStep(w, null, FIND, 1)).toBe('wait');
    expect(reopenStep(w, [{ sessionId: OTHER }], FIND, 1)).toBe('wait');
  });
  test('un run sans terminal qui porte le même identifiant n’est pas la session rouverte', () => {
    expect(reopenStep(w, [{ sessionId: SID, headless: true }], FIND, 1)).toBe('wait');
  });
  test('listée : affichée, quel que soit l’écran d’où on l’a demandée', () => {
    expect(reopenStep(w, [{ sessionId: OTHER }, { sessionId: SID }], FIND, 1)).toBe('show');
    expect(reopenStep({ ...w, from: '' }, [{ sessionId: SID }], '', 1)).toBe('show');
    expect(reopenStep({ ...w, from: '?view=board' }, [{ sessionId: SID }], '?view=board', 1)).toBe('show');
    expect(reopenStep({ ...w, from: '?sel=' + SID }, [{ sessionId: SID }], '?sel=' + SID, 1)).toBe('show');
  });
  test('on a changé d’écran entre-temps : la page ne ramène pas dessus', () => {
    expect(reopenStep(w, [{ sessionId: SID }], '?sel=' + OTHER, 1)).toBe('drop');
    expect(reopenStep(w, [{ sessionId: SID }], '', 1)).toBe('drop');
    expect(reopenStep(w, [], '?view=find&q=autre', 1)).toBe('drop');
  });
  test('passé le délai : abandonnée, même listée', () => {
    expect(reopenStep(w, [{ sessionId: SID }], FIND, 100_001)).toBe('drop');
  });
});
