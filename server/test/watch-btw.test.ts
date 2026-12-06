// Notification d'attente quand un aparté « /btw » est ouvert : il bloque les messages, ou cache une question.
import { describe, expect, test } from 'vitest';
import { waitingNote } from '../src/watch.ts';

describe('waitingNote : l’aparté /btw dans la notification d’attente', () => {
  test('sans aparté : comme avant', () => {
    expect(waitingNote({ waitingFor: 'input needed' }, 'S', 'dernier message')).toEqual({ title: 'S attend une réponse', text: 'dernier message' });
  });
  test('aparté seul : il bloque les messages', () => {
    const n = waitingNote({ btw: true, waitingFor: 'dialog open' }, 'S', 'dernier message');
    expect(n.title).toBe('S : aparté /btw ouvert'); expect(n.text).toMatch(/aucun message ne parvient.* — dernier message$/);
  });
  test('question cachée sous l’aparté', () => {
    const n = waitingNote({ btw: true, waitingFor: 'input needed' }, 'S', 'dernier message');
    expect(n.title).toBe('S attend une réponse, sous l\'aparté /btw'); expect(n.text).toMatch(/^Une question attend sous l'aparté/);
  });
});
