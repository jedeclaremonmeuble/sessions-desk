// Touches de la zone de réponse reprises du terminal de Claude Code : Échap interrompt le tour en cours (escInReply,
// extraite de app.js et exécutée seule).
import { describe, expect, test } from 'vitest';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');
const m = /\nfunction escInReply\(it, value, write\) \{[\s\S]*?\n\}\n/.exec(js);
if (!m) throw new Error('escInReply introuvable dans la page');
const escInReply = new Function(`${m[0]}; return escInReply;`)() as (it: unknown, value: string, write: boolean) => string;

describe('escInReply', () => {
  const busy = { kind: 'open', status: 'busy' };
  test('zone vide, session au travail — de ce poste ou d’un autre, par le relais : Échap interrompt', () => {
    expect(escInReply(busy, '', true)).toBe('interrupt');
    expect(escInReply({ kind: 'peer', status: 'busy' }, '', true)).toBe('interrupt');
    expect(escInReply(busy, '  \n ', true)).toBe('interrupt');
  });
  test('brouillon commencé, session inactive, session fermée, lecture seule ou rien de sélectionné : Échap sort de la zone', () => {
    expect(escInReply(busy, 'un début', true)).toBe('blur');
    expect(escInReply({ kind: 'open', status: 'idle' }, '', true)).toBe('blur');
    expect(escInReply({ kind: 'open', status: 'waiting' }, '', true)).toBe('blur');
    expect(escInReply({ kind: 'peer', status: 'idle' }, '', true)).toBe('blur');
    expect(escInReply({ kind: 'closed', status: 'busy' }, '', true)).toBe('blur');
    expect(escInReply(busy, '', false)).toBe('blur');
    expect(escInReply(null, '', true)).toBe('blur');
  });
});
