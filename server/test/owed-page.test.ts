// Page : inactives dont la réponse est attendue (owedIdle, stateHit, owedFirst : PURES, extraites de app.js et
// exécutées seules) — une session déjà vue dont le dernier message demande encore quelque chose reste « inactive »,
// mais la liste la remonte en tête du groupe et le filtre « etat:owed » ne montre qu'elle.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { PAGE_DIR } from './helpers.ts';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
function extract(name: string, sig: string, before = ''): (...a: unknown[]) => any {
  const m = new RegExp(`\\nfunction ${name}\\(${sig}\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js);
  if (!m) throw new Error(`${name} introuvable dans la page`);
  return new Function(`${before}${m[0]}; return ${name};`)() as (...a: unknown[]) => any;
}
const owedIdle = extract('owedIdle', 'it, asking');
const owesYou = extract('owesYou', 'it, state, firm, off');
const stateHit = extract('stateHit', 'it, st');
const owedFirst = extract('owedFirst', 'a, b');
const owedSig = extract('owedSig', 'reply');
const SIG = owedSig.toString() + ';';   // owedOffHas et owedOffSet l'appellent
const owedOffRead = extract('owedOffRead', 'raw');
const owedOffHas = extract('owedOffHas', 'map, key, reply', SIG);
const owedOffSet = extract('owedOffSet', 'map, key, reply, at, on', SIG);

describe('« rien à répondre » : réponse attendue écartée à la main', () => {
  const ASK = 'Je lance la migration ?';
  test('écartée pour ce message : oui ; pour le message suivant de la session, ou une autre session : non', () => {
    const m = owedOffSet({}, 'aaaa1111', ASK, 1000, true);
    expect(owedOffHas(m, 'aaaa1111', ASK)).toBe(true);
    expect(owedOffHas(m, 'aaaa1111', 'Migration faite. Je supprime l’ancienne table ?')).toBe(false);
    expect(owedOffHas(m, 'bbbb2222', ASK)).toBe(false);
    expect(owedOffHas({}, 'aaaa1111', ASK)).toBe(false);
    expect(owedOffHas(null, 'aaaa1111', ASK)).toBe(false);
  });
  test('rétablie : la session reprend sa pastille, les autres gardent la leur', () => {
    const m = owedOffSet(owedOffSet({}, 'aaaa1111', ASK, 1000, true), 'bbbb2222', ASK, 2000, true);
    const back = owedOffSet(m, 'aaaa1111', ASK, 3000, false);
    expect(owedOffHas(back, 'aaaa1111', ASK)).toBe(false);
    expect(owedOffHas(back, 'bbbb2222', ASK)).toBe(true);
  });
  test('la table passe par la mémoire de la page ; un texte illisible ou une entrée abîmée ne donne rien', () => {
    const m = owedOffSet({}, 'aaaa1111', ASK, 1000, true);
    expect(owedOffRead(JSON.stringify(m))).toEqual(m);
    for (const raw of [null, '', 'pas du json', '[]', '3']) expect(owedOffRead(raw), String(raw)).toEqual({});
    expect(owedOffRead(JSON.stringify({ a: null, b: { s: 3, at: 1 }, c: { s: 'x' }, d: { s: 'x', at: 5 } }))).toEqual({ d: { s: 'x', at: 5 } });
  });
  test('les 150 écartées les plus récentes restent', () => {
    let m = {};
    for (let i = 0; i < 160; i++) m = owedOffSet(m, 's' + i, ASK, 1000 + i, true);
    expect(Object.keys(m)).toHaveLength(150);
    expect(owedOffHas(m, 's0', ASK)).toBe(false);
    expect(owedOffHas(m, 's159', ASK)).toBe(true);
    expect(JSON.stringify(m).length).toBeLessThan(20000);   // plafond d'une valeur de la mémoire de la page
  });
  test('empreinte : deux messages différents de même longueur se distinguent ; rien se lit comme un texte vide', () => {
    expect(owedSig('Je lance ?')).not.toBe(owedSig('Je merge ?'));
    expect(owedSig(null)).toBe(owedSig(''));
  });
});

describe('inactive dont la réponse est attendue', () => {
  test('inactive (déjà vue) dont le dernier message demande quelque chose : oui, ici comme sur un autre poste', () => {
    expect(owedIdle({ kind: 'open', state: 'idle' }, true)).toBe(true);
    expect(owedIdle({ kind: 'peer', state: 'idle' }, true)).toBe(true);
  });
  test('inactive qui ne demande rien : non', () => {
    expect(owedIdle({ kind: 'open', state: 'idle' }, false)).toBe(false);
  });
  test('les autres états ont déjà leur groupe : non lue, au travail, attente Teams', () => {
    for (const state of ['ask', 'done', 'waiting', 'busy', 'shell', 'teams']) expect(owedIdle({ kind: 'open', state }, true), state).toBe(false);
  });
  test('fermée, run du lanceur, passe d’automate, rien : non', () => {
    for (const kind of ['closed', 'run', 'pass']) expect(owedIdle({ kind, state: 'idle' }, true), kind).toBe(false);
    expect(owedIdle(null, true)).toBe(false);
  });
});

describe('réponse due : lire n’est pas répondre', () => {
  const it = { kind: 'open', status: 'idle' };
  test('déjà vue, demande ferme : elle reste à traiter, ici comme sur un autre poste', () => {
    expect(owesYou(it, 'idle', true, false)).toBe(true);
    expect(owesYou({ ...it, kind: 'peer' }, 'idle', true, false)).toBe(true);
    expect(owesYou({ kind: 'open', status: 'shell', shellSeen: true }, 'shell', true, false)).toBe(true);
  });
  test('simple offre, compte rendu, ou demande écartée à la main : non', () => {
    expect(owesYou(it, 'idle', false, false)).toBe(false);
    expect(owesYou(it, 'idle', true, true)).toBe(false);
  });
  test('pas encore vue, au travail, bloquée, fermée, automate : leur état ne change pas', () => {
    for (const st of ['ask', 'done', 'waiting', 'busy', 'blocked']) expect(owesYou(it, st, true, false), st).toBe(false);
    expect(owesYou({ kind: 'closed' }, 'closed', true, false)).toBe(false);
    expect(owesYou({ ...it, headless: true }, 'idle', true, false)).toBe(false);
    expect(owesYou(null, 'idle', true, false)).toBe(false);
  });
  test('elle passe avant l’attente Teams et le brouillon, et son ancienneté part de son dernier message', () => {
    const src = /\nfunction allItems\(\) \{[\s\S]*?\n\}\n/.exec(js)![0];
    expect(src).toContain("state: seenOwed(it) ? 'ask' : draftOwed(");
    expect(src).toContain('since: it.askedAt');
  });
});

describe('filtre d’état', () => {
  test('un état : celui de la ligne', () => {
    expect(stateHit({ state: 'idle' }, 'idle')).toBe(true);
    expect(stateHit({ state: 'idle', owed: true }, 'idle')).toBe(true);
    expect(stateHit({ state: 'busy' }, 'idle')).toBe(false);
  });
  test('« owed » : seulement les inactives dont la réponse est attendue', () => {
    expect(stateHit({ state: 'idle', owed: true }, 'owed')).toBe(true);
    expect(stateHit({ state: 'idle' }, 'owed')).toBe(false);
    expect(stateHit({ state: 'ask' }, 'owed')).toBe(false);
  });
});

describe('ordre du groupe « Inactives »', () => {
  test('réponse attendue d’abord ; à égalité, le critère suivant décide', () => {
    const rows = [{ k: 'a', since: 3 }, { k: 'b', since: 1, owed: true }, { k: 'c', since: 2, fav: true }, { k: 'd', since: 4, owed: true }];
    const sorted = [...rows].sort((a, b) => owedFirst(a, b) || b.since - a.since).map((r) => r.k).join(' ');
    expect(sorted).toBe('d b a c');
    expect(owedFirst({}, {})).toBe(0);
  });
});
