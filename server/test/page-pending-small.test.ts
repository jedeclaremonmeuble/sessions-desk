// Petits retours d'un geste : interruption et passation dites sur leur bouton, passation dite dans le bandeau avant la
// première étape publiée par le serveur. Fonctions PURES d'app.js, extraites du fichier servi — la page n'est pas un module.
import { describe, expect, test } from 'vitest';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');
const grab = (re: RegExp, name: string): string => { const m = js.match(re); if (!m) throw new Error(name + ' introuvable dans la page'); return m[0]; };
type Act = { id: string; label: string; disabled: boolean; busy?: boolean; primary: boolean };
const actionsFor = new Function('const T = (fr, en) => fr;' + grab(/\nconst WRITE_ACTIONS = .*\n/, 'WRITE_ACTIONS') + grab(/\nfunction actionsFor\([^)]*\) \{[\s\S]*?\n\}\n/, 'actionsFor') + '\nreturn actionsFor;')() as (it: object, ctx?: object) => Act[];
const handoffAsk = new Function(grab(/\nfunction handoffAsk\([^)]*\) \{[\s\S]*?\n\}\n/, 'handoffAsk') + '\nreturn handoffAsk;')() as
  (sid: string, out: { at?: number } | null, now: number, asked: { sid: string; at: number } | null) => boolean;
const get = (l: Act[], id: string) => l.find((a) => a.id === id)!;
const open = (status: string) => ({ kind: 'open', key: 'k', status, state: status });

describe('interruption en cours', () => {
  test('le bouton le dit, grisé', () => {
    expect(get(actionsFor(open('busy'), { interrupting: true }), 'interrupt')).toMatchObject({ label: 'Interruption…', disabled: true, busy: true });
    expect(get(actionsFor(open('busy')), 'interrupt')).toMatchObject({ label: '⏹ Interrompre', disabled: false });
  });
});

describe('passation demandée', () => {
  test('le bouton le dit, grisé', () => {
    expect(get(actionsFor(open('idle'), { handing: true }), 'handoff')).toMatchObject({ label: 'Passation demandée…', disabled: true, busy: true });
  });
  test('handoffAsk : tant que le serveur ne publie rien de plus récent, une minute au plus', () => {
    const asked = { sid: 's', at: 100000 };
    expect(handoffAsk('s', null, 110000, asked)).toBe(true);
    expect(handoffAsk('autre', null, 110000, asked)).toBe(false);
    expect(handoffAsk('s', null, 100000 + 61000, asked)).toBe(false);
    expect(handoffAsk('s', null, 110000, null)).toBe(false);
    // Passation d'avant (terminée hier) : on dit encore la demande ; celle que le serveur vient d'ouvrir : c'est elle qui parle.
    expect(handoffAsk('s', { at: 1000 }, 110000, asked)).toBe(true);
    expect(handoffAsk('s', { at: 100500 }, 110000, asked)).toBe(false);
  });
});
