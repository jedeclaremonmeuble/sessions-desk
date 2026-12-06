// Qui a fait une demande du lanceur, et quand (request-origins.ts) : faux lecteur de tickets — jamais le vrai outil.
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ORIGIN_RETRY_MS, RequestOrigins, originOf, type Origin } from '../src/request-origins.ts';

const AT = Date.UTC(2026, 10, 19, 12, 52, 0);
function fixture(known: Record<string, Origin | null>) {
  const asked: string[] = []; let changed = 0;
  const o = new RequestOrigins(async (hd) => { asked.push(hd); return known[hd] ?? null; }, () => { changed++; });
  return { o, asked, changed: () => changed };
}
afterEach(() => { vi.useRealTimers(); });

describe('RequestOrigins : le demandeur et la date d’une demande', () => {
  test('lue une fois, gardée ; la vue est refaite', async () => {
    const f = fixture({ '111111': { requester: 'MARTIN Camille', askedAt: AT } });
    expect(f.o.of('111111')).toBeNull();
    f.o.watch('111111'); f.o.watch('111111'); await f.o.drain();
    expect(f.o.of('111111')).toEqual({ requester: 'MARTIN Camille', askedAt: AT });
    expect(f.changed()).toBe(1);
    f.o.watch('111111'); await f.o.drain();
    expect(f.asked).toEqual(['111111']);
  });
  test('ticket illisible : rien, et pas relu avant 10 minutes', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(AT);
    const f = fixture({});
    f.o.watch('222222'); await f.o.drain();
    f.o.watch('222222'); await f.o.drain();
    expect(f.o.of('222222')).toBeNull();
    expect(f.changed()).toBe(0);
    expect(f.asked).toEqual(['222222']);
    vi.setSystemTime(AT + ORIGIN_RETRY_MS + 1);
    f.o.watch('222222'); await f.o.drain();
    expect(f.asked).toEqual(['222222', '222222']);
  });
  test('un lecteur qui plante ne bloque pas la file', async () => {
    const o = new RequestOrigins(async (hd) => { if (hd === '1') throw new Error('panne'); return { requester: 'DURAND Alex', askedAt: null }; });
    o.watch('1'); o.watch('2'); await o.drain();
    expect(o.of('1')).toBeNull();
    expect(o.of('2')).toEqual({ requester: 'DURAND Alex', askedAt: null });
  });
});

describe('originOf : ce que la lecture d’un ticket dit de son origine', () => {
  test('demandeur et date ; une date sans fuseau est en UTC', () => {
    expect(originOf({ requester: ' MARTIN Camille ', createdAt: '2026-11-19T12:52:00' })).toEqual({ requester: 'MARTIN Camille', askedAt: AT });
    expect(originOf({ requester: null, createdAt: '2026-11-19T13:52:00+01:00' })).toEqual({ requester: null, askedAt: AT });
    expect(originOf({ requester: 'MARTIN Camille', createdAt: 'hier' })).toEqual({ requester: 'MARTIN Camille', askedAt: null });
  });
  test('lecture en erreur ou sans rien d’utile : null', () => {
    for (const v of [null, 'x', [], { error: 'demande illisible' }, { requester: ' ', createdAt: null }, {}]) expect(originOf(v)).toBeNull();
  });
});
