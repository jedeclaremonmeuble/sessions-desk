// « Rien à répondre » vu du serveur (src/owed-off.ts) : la table que la page garde dans sa mémoire, relue pour la
// fermeture automatique. L'empreinte du serveur doit rester celle de la page (owedSig de page/app.js).
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { OWED_OFF_KEY, owedDismissed, owedOffMark, owedSig } from '../src/owed-off.ts';
import type { PageMemory } from '../src/page-memory.ts';
import { pageSource } from './page-source.ts';
import { buildFixture, call, startServer, type Fixture, type Srv } from './parity/harness.ts';

const js = pageSource().replace(/\r\n/g, '\n');
const cut = /\nfunction owedSig\(reply\) \{[\s\S]*?\n\}\n/.exec(js);
if (!cut) throw new Error('owedSig introuvable dans la page');
const pageSig = new Function(`${cut[0]}; return owedSig;`)() as (reply: unknown) => string;

const SID = '11111111-1111-1111-1111-111111111111', SID2 = '22222222-2222-2222-2222-222222222222';
const ASK = 'Je lance la migration ?';
const mem = (table: unknown): PageMemory => ({ [OWED_OFF_KEY]: { v: typeof table === 'string' ? table : JSON.stringify(table), at: 5 } });

describe('empreinte du dernier message', () => {
  test('la même que celle de la page, texte après texte', () => {
    for (const t of ['', ASK, 'Fait.\n\nJe peux aussi supprimer l’ancienne table si tu veux.', 'é'.repeat(3000), '👉 émoji et accents — ça tient ?']) expect(owedSig(t), t.slice(0, 20)).toBe(pageSig(t));
    expect(owedSig(null)).toBe(pageSig(null));
  });
});

describe('choix venu de la page d’un autre poste', () => {
  const grab = (n: string, sig: string): string => { const m = new RegExp(`\\nfunction ${n}\\(${sig}\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js); if (!m) throw new Error(n); return m[0]; };
  const pageSet = new Function(`${cut[0]}${grab('owedOffRead', 'raw')}${grab('owedOffSet', 'map, key, reply, at, on')}; return (raw, k, r, at, on) => JSON.stringify(owedOffSet(owedOffRead(raw), k, r, at, on));`)() as (raw: string, k: string, r: string, at: number, on: boolean) => string;
  test('la table écrite est celle que la page aurait écrite, plafond compris', () => {
    const big = JSON.stringify(Object.fromEntries(Array.from({ length: 160 }, (_, i) => [`s${i}`, { s: '1:a', at: i + 1 }])));
    for (const raw of ['', 'illisible', '[]', JSON.stringify({ [SID2]: { s: '3:b', at: 7 }, x: null, y: { s: 3, at: 1 } }), big])
      for (const on of [true, false]) expect(owedOffMark(mem(raw), SID, ASK, 1000, on), raw.slice(0, 20)).toBe(pageSet(raw, SID, ASK, 1000, on));
  });
  test('écartée, puis reprise ; les autres sessions gardent la leur', () => {
    const on = mem(owedOffMark(mem({ [SID2]: { s: owedSig(ASK), at: 7 } }), SID, ASK, 1000, true)), both = [{ sessionId: SID, reply: ASK }, { sessionId: SID2, reply: ASK }];
    expect(owedDismissed(on, both)).toEqual(new Map([[SID, 1000], [SID2, 7]]));
    expect(owedDismissed(mem(owedOffMark(on, SID, ASK, 2000, false)), both)).toEqual(new Map([[SID2, 7]]));
  });
});

describe('réponses attendues écartées', () => {
  test('écartée pour le dernier message actuel : la date du geste', () => {
    expect(owedDismissed(mem({ [SID]: { s: owedSig(ASK), at: 1000 } }), [{ sessionId: SID, reply: ASK }, { sessionId: SID2, reply: ASK }])).toEqual(new Map([[SID, 1000]]));
  });
  test('la session a écrit un autre message depuis : plus écartée', () => {
    expect(owedDismissed(mem({ [SID]: { s: owedSig(ASK), at: 1000 } }), [{ sessionId: SID, reply: 'Migration faite. Je supprime l’ancienne table ?' }]).size).toBe(0);
  });
  test('mémoire vide, texte illisible ou entrée abîmée : rien', () => {
    const s = [{ sessionId: SID, reply: ASK }];
    expect(owedDismissed({}, s).size).toBe(0);
    for (const v of ['pas du json', '[]', '3', '']) expect(owedDismissed(mem(v), s).size, v).toBe(0);
    for (const e of [null, { s: owedSig(ASK) }, { s: 3, at: 1 }, { s: owedSig(ASK), at: '1' }]) expect(owedDismissed(mem({ [SID]: e }), s).size).toBe(0);
  });
});

describe('POST /api/owed-off', () => {
  let fx: Fixture, s: Srv;
  beforeAll(async () => { fx = await buildFixture(); s = await startServer('node', fx); }, 120000);
  afterAll(async () => { await s?.stop(); fx?.cleanup(); });
  const state = async (): Promise<{ sessions: { sessionId: string; reply: string | null; headless: boolean }[]; memory: PageMemory }> => JSON.parse((await call(s, '/api/state')).body);
  const post = async (body: object): Promise<{ ok?: boolean; error?: string }> => JSON.parse((await call(s, '/api/owed-off', { method: 'POST', origin: `http://localhost:${s.port}`, body: JSON.stringify(body) })).body);
  test('écarte pour le message actuel, rend la pastille, refuse un message dépassé et une session inconnue', async () => {
    const it = (await state()).sessions.find((x) => !x.headless && x.reply)!;
    expect((await post({ id: it.sessionId, sig: '1:a', on: true })).error).toBeTruthy();
    expect((await post({ id: SID, sig: owedSig(ASK), on: true })).error).toBeTruthy();
    expect(owedDismissed((await state()).memory, [it]).size).toBe(0);
    expect(await post({ id: it.sessionId, sig: owedSig(it.reply), on: true })).toEqual({ ok: true });
    expect(owedDismissed((await state()).memory, [it]).has(it.sessionId)).toBe(true);
    expect(await post({ id: it.sessionId, on: false })).toEqual({ ok: true });
    expect(owedDismissed((await state()).memory, [it]).size).toBe(0);
  });
});
