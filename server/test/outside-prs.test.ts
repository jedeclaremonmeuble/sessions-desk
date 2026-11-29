// PR liées à une demande et mergées hors du lanceur (outside-prs.ts) : faux lecteur de tickets, faux GitHub — jamais
// le vrai outil de tickets ni `gh`.
import { describe, expect, test } from 'vitest';
import { OutsidePrs, prStateOf, prUrls, type PrState } from '../src/outside-prs.ts';

const URL_A = 'https://github.com/exemple/depot/pull/41', URL_B = 'https://github.com/exemple/depot/pull/42';

function fixture(prs: Record<string, string[] | null>, states: Record<string, PrState | null>) {
  const asked = { hd: [] as string[], pr: [] as string[] }; let changed = 0;
  const o = new OutsidePrs(async (hd) => { asked.hd.push(hd); return prs[hd] ?? null; }, async (u) => { asked.pr.push(u); return states[u] ?? null; }, () => { changed++; });
  return { o, asked, changed: () => changed };
}

describe('OutsidePrs : la PR mergée d’une demande', () => {
  test('première PR mergée trouvée ; la vue est refaite ; une PR déjà mergée n’est plus redemandée', async () => {
    const f = fixture({ '111111': [URL_A, URL_B] }, { [URL_A]: { state: 'CLOSED', mergedAt: null }, [URL_B]: { state: 'MERGED', mergedAt: '2026-10-30T15:00:00Z' } });
    expect(f.o.merged('111111')).toBeNull();
    f.o.watch('111111'); await f.o.drain();
    expect(f.o.merged('111111')).toEqual({ pr: 42, url: URL_B, mergedAt: '2026-10-30T15:00:00Z' });
    expect(f.changed()).toBe(1);
    f.o.watch('111111'); await f.o.drain();
    expect(f.asked.hd).toEqual(['111111']);
    expect(f.asked.pr).toEqual([URL_A, URL_B]);
  });
  test('aucune PR, PR ouverte ou ticket illisible : rien ; pas relu avant 10 minutes', async () => {
    const f = fixture({ '222222': [URL_A], '333333': [] }, { [URL_A]: { state: 'OPEN', mergedAt: null } });
    for (const hd of ['222222', '333333', '444444']) f.o.watch(hd);
    await f.o.drain();
    for (const hd of ['222222', '333333', '444444']) expect(f.o.merged(hd), hd).toBeNull();
    expect(f.changed()).toBe(0);
    for (const hd of ['222222', '333333', '444444']) f.o.watch(hd);
    await f.o.drain();
    expect(f.asked.hd).toEqual(['222222', '333333', '444444']);
  });
  test('un lecteur qui plante ne bloque pas la file', async () => {
    const o = new OutsidePrs(async (hd) => { if (hd === '1') throw new Error('panne'); return [URL_B]; }, async () => ({ state: 'MERGED', mergedAt: null }));
    o.watch('1'); o.watch('2'); await o.drain();
    expect(o.merged('1')).toBeNull();
    expect(o.merged('2')).toMatchObject({ pr: 42 });
  });
});

describe('lectures pures', () => {
  test('prUrls : PR GitHub seulement, dix au plus', () => {
    expect(prUrls(null)).toEqual([]);
    expect(prUrls(Array.from({ length: 12 }, (_, k) => `https://github.com/exemple/depot/pull/${k + 1}`))).toHaveLength(10);
  });
  test('prStateOf : réponse de gh réduite à l’état et la date de merge', () => {
    expect(prStateOf('{"state":"MERGED","mergedAt":"2026-10-30T15:00:00Z"}')).toEqual({ state: 'MERGED', mergedAt: '2026-10-30T15:00:00Z' });
    expect(prStateOf('{"state":"open","mergedAt":""}')).toEqual({ state: 'OPEN', mergedAt: null });
    for (const out of ['', 'x', '{}', '{"state":"DRAFT"}']) expect(prStateOf(out), out).toBeNull();
  });
});
