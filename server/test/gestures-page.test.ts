// Page : les gestes d'une session (gesturesOf, gestureTag — PURES, extraites de app.js et exécutées seules).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { PAGE_DIR } from './helpers.ts';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
const cut = (re: RegExp, name: string): string => { const m = re.exec(js); if (!m) throw new Error(`${name} introuvable dans la page`); return m[0]; };
const T = 'const T = (fr, en) => fr;';
const gesturesOf = new Function(`${cut(/\nfunction gesturesOf\(it, G\) \{[\s\S]*?\n\}\n/, 'gesturesOf')}; return gesturesOf;`)() as (it: unknown, G: unknown) => { gesture: string }[];
const gestureTag = new Function(`${T}${cut(/\nfunction gestureTag\(g\) \{[\s\S]*?\n\}\n/, 'gestureTag')}; return gestureTag;`)() as (g: unknown) => { level: string; text: string };

const g = (o: Record<string, unknown>) => ({ at: 1, session: 's1', gesture: 'merge', go: false, outcome: 'fait', detail: '', ...o });
const G = { present: true, entries: [g({ gesture: 'seule' }), g({ gesture: 'demandé', go: true }), g({ gesture: 'refusé', outcome: 'refusé' }), g({ gesture: 'demandé-raté', go: true, outcome: 'erreur' }), g({ gesture: 'autre-session', session: 's2' }), g({ gesture: 'sans-session', session: null })] };

describe('gestes d\'une session', () => {
  test('les siens, sauf ceux faits sur demande et réussis', () => {
    expect(gesturesOf({ sessionId: 's1' }, G).map((x) => x.gesture)).toEqual(['seule', 'refusé', 'demandé-raté']);
    expect(gesturesOf({ sessionId: 's2' }, G).map((x) => x.gesture)).toEqual(['autre-session']);
  });
  test('session d\'un autre poste, sans identifiant, journal absent : aucun', () => {
    expect(gesturesOf({ sessionId: 's1', machine: 'autre-poste' }, G)).toEqual([]);
    expect(gesturesOf({}, G)).toEqual([]);
    expect(gesturesOf({ sessionId: 's1' }, null)).toEqual([]);
    expect(gesturesOf({ sessionId: 's1' }, { present: false })).toEqual([]);
  });
  test('ce qu\'on en dit', () => {
    expect(gestureTag(g({}))).toEqual({ level: 'ok', text: 'fait seule' });
    expect(gestureTag(g({ outcome: 'refusé' }))).toEqual({ level: 'ko', text: 'refusé sans demande' });
    expect(gestureTag(g({ outcome: 'erreur' }))).toEqual({ level: 'pending', text: 'seule, en échec' });
    expect(gestureTag(g({ outcome: 'erreur', go: true }))).toEqual({ level: 'pending', text: 'en échec' });
  });
});
