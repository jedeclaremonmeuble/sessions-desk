// Gestes laissés à l'opérateur par une note de l'orchestrateur : fonctions PURES d'app.js (gestureLine, gestureBody),
// extraites du fichier servi — la page n'est pas un module.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const js = readFileSync(fileURLToPath(new URL('../../page/app.js', import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
function grab(name: string): string {
  const m = js.match(new RegExp('\\nfunction ' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n'));
  if (!m) throw new Error(name + ' introuvable dans la page');
  return m[0];
}
const kinds = js.match(/\nconst GESTURE_KIND_FR = \{.*\};\n/)![0];
type Body = { hd?: string; order?: string; value?: string; text?: string; error?: string };
const fns = new Function('const T = (fr, en) => fr;' + kinds + grab('gestureLine') + grab('gestureBody') + '\nreturn { gestureLine, gestureBody };')() as {
  gestureLine: (g: object) => string; gestureBody: (hd: unknown, g: unknown, text?: unknown) => Body };

describe('gestes à faire à la main', () => {
  test('gestureLine : le type en clair, la phrase, puis la table et le compte attendu d’un rattrapage', () => {
    expect(fns.gestureLine({ id: 'g1', kind: 'config', summary: 'Ajouter une valeur au réglage' })).toBe('Paramétrage — Ajouter une valeur au réglage');
    expect(fns.gestureLine({ id: 'g2', kind: 'datafix', summary: 'Recalculer 19 lignes', table: 'public.t', expectedRows: 19 }))
      .toBe('Rattrapage de données — Recalculer 19 lignes · public.t · 19 ligne(s) attendue(s)');
    expect(fns.gestureLine({ id: 'g3', kind: 'inconnu', summary: 'x' })).toBe('Autre geste — x');
  });
  test('gestureBody : l’ordre « gesture-done », mot facultatif ramené à une ligne', () => {
    expect(fns.gestureBody(111111, { id: 'g1' }, ' fait  à\n16 h ')).toEqual({ hd: '111111', order: 'gesture-done', value: 'g1', text: 'fait à 16 h' });
    expect(fns.gestureBody('111111', { id: 'g2' })).toEqual({ hd: '111111', order: 'gesture-done', value: 'g2', text: '' });
  });
  test('gestureBody : geste sans id valide ou mot trop long refusés', () => {
    expect(fns.gestureBody('111111', null).error).toBe('geste inconnu');
    expect(fns.gestureBody('111111', { id: '--x' }).error).toBe('geste inconnu');
    expect(fns.gestureBody('111111', { id: 'g1' }, 'x'.repeat(501)).error).toContain('500');
  });
});
