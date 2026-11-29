// Compactions et relevé de coût d'une session : relevé du transcript (session-totals.ts), réponse de
// /api/indicators (IndicatorReader) et affichage (totalRows, indicSummary, PURES, extraites d'app.js).
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { IndicatorReader } from '../src/indicators.ts';
import { compactionOf, compactionsView, costOf, newTotals, scanTotals } from '../src/session-totals.ts';
import { pageSource } from './page-source.ts';

const dir = mkdtempSync(join(tmpdir(), 'sd-totaux-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const AT = '2026-11-20T09:00:00.000Z', T0 = Date.parse(AT);
const compact = (meta: object, over: object = {}): string => JSON.stringify({ parentUuid: null, logicalParentUuid: 'p', isSidechain: false, type: 'system', subtype: 'compact_boundary', content: 'Conversation compacted', level: 'info',
  timestamp: AT, compactMetadata: meta, uuid: 'u', ...over }) + '\n';
const cost = (over: object = {}): string => JSON.stringify({ type: 'cost-state', sessionId: 's', totalCostUSD: 66.72, totalAPIDuration: 5_280_000, totalAPIDurationWithoutRetries: 5_000_000, totalToolDuration: 3_960_000,
  totalLinesAdded: 791, totalLinesRemoved: 22, totalDuration: 7_200_000, startTime: T0, modelUsage: { 'claude-test-big': { inputTokens: 1, outputTokens: 365_000, costUSD: 66.7 }, 'claude-test-small': { outputTokens: 2000, costUSD: 0.02 } }, ...over }) + '\n';
const said = (text: string): string => JSON.stringify({ parentUuid: 'x', isSidechain: false, type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } }) + '\n';

describe('lignes du transcript', () => {
  test('compaction : déclencheur, taille avant et après, heure', () => {
    expect(compactionOf(compact({ trigger: 'auto', preTokens: 968_299, postTokens: 60_112, durationMs: 154 }).trim())).toEqual({ at: T0, trigger: 'auto', pre: 968_299, post: 60_112 });
    expect(compactionOf(compact({ trigger: 'manual', preTokens: 237_466, preservedMessages: { uuids: ['a'] } }).trim())).toEqual({ at: T0, trigger: 'manual', pre: 237_466, post: null });
    expect(compactionOf(compact({}).trim())).toEqual({ at: T0, trigger: '', pre: null, post: null });
  });
  test('pas une compaction : texte cité, sous-agent, autre ligne', () => {
    expect(compactionOf(said(compact({ trigger: 'auto', preTokens: 1 })).trim())).toBeNull();
    expect(compactionOf(compact({ trigger: 'auto' }, { isSidechain: true }).trim())).toBeNull();
    expect(compactionOf('{"type":"cost-state"}')).toBeNull();
  });
  test('relevé de coût : cumul sans date, modèles du plus cher au moins cher', () => {
    expect(costOf(cost().trim())).toEqual({ usd: 66.72, at: null, apiMs: 5_280_000, toolMs: 3_960_000, added: 791, removed: 22,
      models: [{ model: 'claude-test-big', usd: 66.7, out: 365_000 }, { model: 'claude-test-small', usd: 0.02, out: 2000 }] });
  });
  test('relevé illisible ou sans coût : rien ; champs absents : zéro, sans date', () => {
    for (const l of ['{"type":"cost-state"', '{"type":"cost-state","totalCostUSD":"x"}', '{"type":"cost-state","totalCostUSD":-1}', said('x').trim()]) expect(costOf(l)).toBeNull();
    expect(costOf('{"type":"cost-state","totalCostUSD":0,"modelUsage":{"a b":{"costUSD":1},"ok":null}}')).toEqual({ usd: 0, at: null, apiMs: 0, toolMs: 0, added: 0, removed: 0, models: [] });
  });
});

describe('relevé', () => {
  test('toutes les compactions comptées, les six dernières gardées ; seul le dernier coût compte', () => {
    const acc = newTotals();
    const text = cost({ totalCostUSD: 1 }) + Array.from({ length: 8 }, (_, i) => compact({ trigger: i % 2 ? 'manual' : 'auto', preTokens: 1000 + i })).join('') + said('x') + cost({ totalCostUSD: 2 });
    expect(scanTotals(Buffer.from(text), 0, acc)).toBe(Buffer.byteLength(text));
    expect(acc.cost!.usd).toBe(2);
    const v = compactionsView(acc)!;
    expect(v).toMatchObject({ n: 8, auto: 4 });
    expect(v.last.map((c) => c.pre)).toEqual([1007, 1006, 1005, 1004, 1003, 1002]);
  });
  test('relevé de coût daté par la dernière ligne datée écrite avant lui, pas par début + durée', () => {
    const later = '2026-11-27T21:35:28.863Z', turn = `{"parentUuid":"x","isSidechain":false,"type":"system","subtype":"turn_duration","durationMs":5,"timestamp":"${later}"}\n`;
    const acc = newTotals();
    scanTotals(Buffer.from(said('début') + turn + '{"type":"data-flow-records","v":1}\n' + cost()), 0, acc);
    expect(acc.cost).toMatchObject({ usd: 66.72, at: Date.parse(later) });
    // Aucune ligne datée avant lui : sans date, plutôt qu'une date calculée.
    const bare = newTotals();
    scanTotals(Buffer.from(cost()), 0, bare);
    expect(bare.cost).toMatchObject({ usd: 66.72, at: null });
    // Le même relevé réécrit en tête d'une tranche garde l'heure qu'on lui connaissait.
    scanTotals(Buffer.from(cost()), 5000, acc);
    expect(acc.cost!.at).toBe(Date.parse(later));
  });
  test('aucune compaction : rien', () => {
    const acc = newTotals();
    scanTotals(Buffer.from(said('bonjour')), 0, acc);
    expect(compactionsView(acc)).toBeNull();
    expect(acc.cost).toBeNull();
  });
  test('ligne coupée par la fin du tampon : relue à la tranche suivante, comptée une fois', () => {
    const text = compact({ trigger: 'auto', preTokens: 5000, postTokens: 400 }) + cost() + said('fin'), whole = Buffer.from(text);
    for (const cutAt of [60, 200, Buffer.byteLength(compact({ trigger: 'auto', preTokens: 5000, postTokens: 400 })) + 30]) {
      const acc = newTotals(), next = scanTotals(whole.subarray(0, cutAt), 0, acc);
      expect(next).toBeLessThanOrEqual(cutAt);
      scanTotals(whole.subarray(next), next, acc);
      expect(acc, `coupe à ${cutAt}`).toMatchObject({ n: 1, auto: 1, cost: { usd: 66.72 } });
    }
  });
  test('longue ligne de compaction : métadonnées en tête, heure en queue', () => {
    const long = JSON.stringify({ parentUuid: null, isSidechain: false, type: 'system', subtype: 'compact_boundary', compactMetadata: { trigger: 'auto', preTokens: 9000, preCompactDiscoveredTools: Array.from({ length: 800 }, (_, i) => `mcp__outil__${i}`) }, uuid: 'u', timestamp: AT }) + '\n';
    const acc = newTotals();
    scanTotals(Buffer.from(long), 0, acc);
    expect(compactionsView(acc)!.last).toEqual([{ at: T0, trigger: 'auto', pre: 9000, post: null }]);
  });
});

describe('/api/indicators', () => {
  const SID = '0a1b2c3d-0000-4000-8000-000000000003', file = join(dir, SID + '.jsonl');
  test('absents sans compaction ni relevé ; puis le transcript grandit', async () => {
    writeFileSync(file, said('a'));
    const r = new IndicatorReader();
    const first = await r.read(SID, file);
    expect(first).not.toHaveProperty('compactions');
    expect(first).not.toHaveProperty('cost');
    appendFileSync(file, compact({ trigger: 'auto', preTokens: 5000 }) + cost());
    expect(await r.read(SID, file)).toMatchObject({ compactions: { n: 1, auto: 1 }, cost: { usd: 66.72 } });
    appendFileSync(file, compact({ trigger: 'manual', preTokens: 6000 }));
    expect(await r.read(SID, file)).toMatchObject({ compactions: { n: 2, auto: 1 }, cost: { usd: 66.72 } });
  });
});

describe('page', () => {
  const js = pageSource().replace(/\r\n/g, '\n');
  const cut = (name: string): string => { const m = new RegExp(`\\nfunction ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js); if (!m) throw new Error(`${name} introuvable dans la page`); return m[0]; };
  const names = ['indicDur', 'agentState', 'totalRows', 'indicSummary'];
  const page = new Function(names.map(cut).join('\n') + `\nreturn { ${names.join(', ')} };`)() as Record<string, (...a: any[]) => any>;
  const NOW = T0 + 3 * 3600_000;
  const ind = (o: object = {}) => ({ workedMs: 60_000, turns: 1, longestMs: 60_000, agents: [], agentsHidden: 0, ...o });
  const C = { usd: 66.72, at: null, apiMs: 5_280_000, toolMs: 3_960_000, added: 791, removed: 22, models: [{ model: 'claude-test-big', usd: 66.7, out: 1 }, { model: 'claude-test-small', usd: 0.02, out: 1 }] };

  test('résumé : nombre de compactions et coût relevé', () => {
    expect(page.indicSummary!(ind({ compactions: { n: 3, auto: 3, last: [] }, cost: C }), NOW, true)).toBe('⏱ 1 min de travail · 1 tour · 🗜 3 compactions · 💲 66,72 $');
    expect(page.indicSummary!(ind({ compactions: { n: 1, auto: 0, last: [] } }), NOW, true)).toBe('⏱ 1 min de travail · 1 tour · 🗜 1 compaction');
    expect(page.indicSummary!(ind(), NOW, true)).toBe('⏱ 1 min de travail · 1 tour');
  });
  test('lignes : le coût et ses modèles, puis les compactions de la plus récente à la plus ancienne', () => {
    const rows = page.totalRows!(ind({ cost: C, compactions: { n: 4, auto: 3, last: [{ at: NOW - 600_000, trigger: 'auto', pre: 968_299, post: 60_112 }, { at: null, trigger: 'manual', pre: 237_466, post: null }, { at: null, trigger: '', pre: null, post: null }] } }), NOW);
    expect(rows.map((r: { text: string }) => r.text)).toEqual([
      '💲 66,72 $ au tarif de l’API · API 1 h 28 · outils 1 h 06 · +791 −22 lignes',
      '   test-big 66,70 $ · test-small 0,02 $',
      '🗜 compaction automatique · 968k → 60k tokens · il y a 10 min',
      '🗜 compaction demandée · 237k tokens',
      '🗜 compaction',
      '… et 1 compaction(s) plus ancienne(s)']);
    expect(rows[0].tip).toContain('pas un compteur en direct');
  });
  test('un seul modèle : pas de détail ; rien à dire : aucune ligne', () => {
    expect(page.totalRows!(ind({ cost: { ...C, models: [C.models[0]], apiMs: 0, toolMs: 0, added: 0, removed: 0 } }), NOW).map((r: { text: string }) => r.text)).toEqual(['💲 66,72 $ au tarif de l’API']);
    expect(page.totalRows!(ind(), NOW)).toEqual([]);
    expect(page.totalRows!(null, NOW)).toEqual([]);
  });
});
