// Mode de permission lu au pied de l'écran (perm-mode.ts) et son nom dans la page (modeName, extraite de app.js).
import { describe, expect, test } from 'vitest';
import { screenMode } from '../src/perm-mode.ts';
import { pageSource } from './page-source.ts';

const foot = (...l: string[]): string => ['● réponse de la session', '', '─'.repeat(40), '❯ ', '─'.repeat(40), ...l].join('\n');

describe('screenMode', () => {
  test('chaque mode tel que le pied de l’invite le montre', () => {
    expect(screenMode(foot('  ⏵⏵ accept edits on (shift+tab to cycle)'))).toBe('acceptEdits');
    expect(screenMode(foot('  ⏸ plan mode on (shift+tab to cycle)'))).toBe('plan');
    expect(screenMode(foot('  ⏵⏵ bypass permissions on (shift+tab to cycle)'))).toBe('bypassPermissions');
    expect(screenMode(foot('  ⏵⏵ auto mode on (shift+tab to cycle) · esc to interrupt'))).toBe('auto');
  });
  test('rien dans le pied, écran illisible, ou la phrase seulement plus haut dans la conversation : mode normal', () => {
    expect(screenMode(foot('  ? for shortcuts'))).toBe('default');
    expect(screenMode(null)).toBe('default');
    expect(screenMode(['j’ai écrit « plan mode on » dans la doc', ...Array.from({ length: 12 }, (_, i) => 'ligne ' + i), '❯ '].join('\n'))).toBe('default');
  });
});

const js = pageSource().replace(/\r\n/g, '\n');
const m = /\nfunction modeName\(mode\) \{[\s\S]*?\n\}\n/.exec(js);
if (!m) throw new Error('modeName introuvable dans la page');
const modeName = new Function('T', `${m[0]}; return modeName;`)((fr: string) => fr) as (mode: string | null) => string;

const p = /\nfunction planLine\(text\) \{[\s\S]*?\n\}\n/.exec(js);
if (!p) throw new Error('planLine introuvable dans la page');
const planLine = new Function(`${p[0]}; return planLine;`)() as (text: unknown) => string | null;

describe('planLine (page) : le message qui part en mode plan', () => {
  test('le message derrière /plan, sur plusieurs lignes aussi', () => {
    expect(planLine('  regarde pourquoi HD-111111 échoue ')).toBe('/plan regarde pourquoi HD-111111 échoue');
    expect(planLine('première ligne\nseconde ligne')).toBe('/plan première ligne\nseconde ligne');
  });
  test('rien à dire : la commande seule, qui ne fait que changer de mode', () => {
    expect(planLine('')).toBe('/plan');
    expect(planLine('   \n')).toBe('/plan');
    expect(planLine(null)).toBe('/plan');
  });
  test('déjà une commande : refusé, « /plan /autre » ne lancerait pas l’autre', () => {
    expect(planLine('/cadrage HD-111111')).toBeNull();
    expect(planLine('  /plan déjà')).toBeNull();
  });
});

describe('modeName (page)', () => {
  test('nom de chaque mode, mode inconnu tel quel, écran non relu dit', () => {
    expect(modeName('plan')).toBe('📋 mode plan');
    expect(modeName('default')).toBe('mode normal');
    expect(modeName('acceptEdits')).toBe('✎ modifications acceptées');
    expect(modeName('nouveau')).toBe('nouveau');
    expect(modeName(null)).toBe('mode changé (écran non relu)');
  });
});
