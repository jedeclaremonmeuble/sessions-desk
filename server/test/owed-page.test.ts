// Page : inactives dont la réponse est attendue (owedIdle, stateHit, owedFirst : PURES, extraites de app.js et
// exécutées seules) — une session déjà vue dont le dernier message demande encore quelque chose reste « inactive »,
// mais la liste la remonte en tête du groupe et le filtre « etat:owed » ne montre qu'elle.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { PAGE_DIR } from './helpers.ts';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
function extract(name: string, sig: string): (...a: unknown[]) => any {
  const m = new RegExp(`\\nfunction ${name}\\(${sig}\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js);
  if (!m) throw new Error(`${name} introuvable dans la page`);
  return new Function(`${m[0]}; return ${name};`)() as (...a: unknown[]) => any;
}
const owedIdle = extract('owedIdle', 'it, asking');
const stateHit = extract('stateHit', 'it, st');
const owedFirst = extract('owedFirst', 'a, b');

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
