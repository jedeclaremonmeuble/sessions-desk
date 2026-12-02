// « Rien à répondre » vu du serveur (src/owed-off.ts) : la table que la page garde dans sa mémoire, relue pour la
// fermeture automatique. L'empreinte du serveur doit rester celle de la page (owedSig de page/app.js).
import { describe, expect, test } from 'vitest';
import { OWED_OFF_KEY, owedDismissed, owedSig } from '../src/owed-off.ts';
import type { PageMemory } from '../src/page-memory.ts';
import { pageSource } from './page-source.ts';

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
