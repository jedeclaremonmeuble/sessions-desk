// Ordre d'automate donné depuis la page : les boutons disent qu'il part, puis qu'on attend sa passe, jusqu'à ce qu'elle
// démarre. Fonction PURE du script du module, extraite du fichier servi — la page n'est pas un module.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const js = readFileSync(fileURLToPath(new URL('../../page/automations.js', import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
const m = js.match(/\nfunction autoOrderLine\([^)]*\) \{[\s\S]*?\n\}\n/);
if (!m) throw new Error('autoOrderLine introuvable dans la page');
type St = { id: string; order: string; phase: string; at: number; run: string | null };
const line = new Function("const T = (fr, en) => fr; const hhmm = t => 'HH:MM';" + m[0] + '\nreturn autoOrderLine;')() as
  (st: St | null, a: object | null, now: number) => { look: string; text: string } | null;

const a = (more: object = {}) => ({ id: 'veille', running: false, last: { run: 'r1' }, ...more });
const st = (more: Partial<St> = {}): St => ({ id: 'veille', order: 'now', phase: 'waiting', at: 1000, run: 'r1', ...more });

describe('ordre d’automate en route', () => {
  test('rien en route, ou un autre automate : rien', () => {
    expect(line(null, a(), 0)).toBeNull();
    expect(line(st({ id: 'autre' }), a(), 0)).toBeNull();
  });
  test('envoi', () => {
    expect(line(st({ phase: 'sending' }), a(), 0)!.look).toBe('sending');
  });
  test('accepté : on attend la passe, secondes comptées', () => {
    expect(line(st(), a(), 13400)).toEqual({ look: 'waiting', text: 'Passe lancée — en attente de sa session (12 s)…' });
  });
  test('la passe a démarré : plus rien à dire', () => {
    expect(line(st(), a({ running: true }), 5000)).toBeNull();
    expect(line(st(), a({ last: { run: 'r2' } }), 5000)).toBeNull();
    // Première passe de l'automate : aucune connue avant l'ordre.
    expect(line(st({ run: null }), a({ last: { run: 'r1' } }), 5000)).toBeNull();
    expect(line(st({ run: null }), a({ last: null }), 5000)!.look).toBe('waiting');
  });
  test('trois minutes sans passe : dit sans tourner', () => {
    expect(line(st(), a(), 1000 + 181000)).toEqual({ look: 'late', text: 'Passe demandée à HH:MM, pas encore démarrée.' });
  });
});
