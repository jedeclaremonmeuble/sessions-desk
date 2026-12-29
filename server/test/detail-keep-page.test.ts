// Page : une session choisie absente d'UNE lecture d'état n'est pas « disparue » (missVerdict, fonction PURE d'app.js
// extraite du fichier servi). Avant : la page quittait le détail pour la vue d'ensemble à la première lecture sans
// elle — un autre poste qui manque une lecture, une session qui redémarre — et rien ne la resélectionnait.
import { describe, expect, test } from 'vitest';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
const grab = (re: RegExp, name: string): string => { const m = js.match(re); if (!m) throw new Error(name + ' introuvable dans la page'); return m[0]; };
const src = grab(/\nconst MISS_GRACE_MS = .*\n/, 'MISS_GRACE_MS') + grab(/\nfunction missVerdict\(m, now\) \{[\s\S]*?\n\}\n/, 'missVerdict');
type Miss = { since?: number; closedAt?: number; machine?: string | null | undefined; asked?: boolean; peers?: unknown };
const page = new Function(src + '\nreturn { missVerdict, MISS_GRACE_MS, MISS_DOWN_MS };')() as { missVerdict: (m: Miss | null | undefined, now: number) => 'wait' | 'gone'; MISS_GRACE_MS: number; MISS_DOWN_MS: number };
const { missVerdict } = page;

const T0 = 1_000_000, S = 1000, MIN = 60 * S;
const up = { name: 'portable', ok: true, error: null }, down = { name: 'portable', ok: false, error: 'ENOTFOUND' }, unread = { name: 'portable', ok: false, error: null };
const other = { name: 'maison', ok: true, error: null };

describe('délais', () => {
  test('30 s pour une session absente, 60 s pour un poste en échec', () => {
    expect([page.MISS_GRACE_MS, page.MISS_DOWN_MS]).toEqual([30_000, 60_000]);
  });
});

describe('session d’un autre poste', () => {
  test('son poste ne répond pas : attendue, même dix minutes plus tard et fermées relues', () => {
    expect(missVerdict({ since: T0, closedAt: T0 + 5 * S, machine: 'portable', asked: false, peers: [down, other] }, T0 + 2 * S)).toBe('wait');
    expect(missVerdict({ since: T0, closedAt: T0 + 9 * MIN, machine: 'portable', asked: false, peers: [down, other] }, T0 + 10 * MIN)).toBe('wait');
    // même quand cette page avait demandé sa fermeture : on ne sait pas ce qu'il en est
    expect(missVerdict({ since: T0, closedAt: T0 + 9 * MIN, machine: 'portable', asked: true, peers: [down] }, T0 + 10 * MIN)).toBe('wait');
  });
  test('son poste n’est pas encore lu (serveur tout juste redémarré) : attendue', () => {
    expect(missVerdict({ since: T0, closedAt: T0 + 40 * S, machine: 'portable', asked: false, peers: [unread] }, T0 + 5 * MIN)).toBe('wait');
  });
  test('son poste répond et elle manque : attendue 30 s ET jusqu’à des fermées relues, disparue ensuite', () => {
    const m = { since: T0, machine: 'portable', asked: false, peers: [up, other] };
    expect(missVerdict({ ...m, closedAt: T0 + S }, T0 + 2 * S)).toBe('wait');
    expect(missVerdict({ ...m, closedAt: T0 + S }, T0 + 29 * S)).toBe('wait');
    expect(missVerdict({ ...m, closedAt: T0 - S }, T0 + 5 * MIN)).toBe('wait');   // fermées pas relues depuis le manque
    expect(missVerdict({ ...m, closedAt: T0 }, T0 + 5 * MIN)).toBe('wait');
    expect(missVerdict({ ...m, closedAt: T0 + S }, T0 + 30 * S)).toBe('gone');
  });
  test('son poste répond et cette page a demandé sa fermeture : disparue tout de suite', () => {
    expect(missVerdict({ since: T0, closedAt: 0, machine: 'portable', asked: true, peers: [up] }, T0)).toBe('gone');
  });
  test('son poste n’est plus dans l’état (retiré de la configuration) : la règle commune', () => {
    expect(missVerdict({ since: T0, closedAt: T0 + S, machine: 'portable', asked: false, peers: [other] }, T0 + 5 * S)).toBe('wait');
    expect(missVerdict({ since: T0, closedAt: T0 + S, machine: 'portable', asked: false, peers: [other] }, T0 + 31 * S)).toBe('gone');
  });
});

describe('session de ce poste', () => {
  test('une seule lecture sans elle : attendue ; disparue après 30 s et des fermées relues', () => {
    const m = { since: T0, machine: '', asked: false, peers: [down] };   // un autre poste en panne n'y change rien
    expect(missVerdict({ ...m, closedAt: T0 - 20 * S }, T0)).toBe('wait');
    expect(missVerdict({ ...m, closedAt: T0 + 2 * S }, T0 + 4 * S)).toBe('wait');
    expect(missVerdict({ ...m, closedAt: T0 - 20 * S }, T0 + 45 * S)).toBe('wait');
    expect(missVerdict({ ...m, closedAt: T0 + 2 * S }, T0 + 31 * S)).toBe('gone');
    // demandée d'ici : elle passe dans les fermées — même attente, le temps de les relire
    expect(missVerdict({ ...m, asked: true, closedAt: T0 - S }, T0 + S)).toBe('wait');
    // demandée d'ici et fermées relues sans elle (session sans conversation) : disparue sans attendre les 30 s
    expect(missVerdict({ ...m, asked: true, closedAt: T0 + 2 * S }, T0 + 3 * S)).toBe('gone');
  });
  test('sans aucun autre poste', () => {
    expect(missVerdict({ since: T0, closedAt: T0 + S, machine: '', asked: false, peers: undefined }, T0 + 2 * S)).toBe('wait');
    expect(missVerdict({ since: T0, closedAt: T0 + S, machine: '', asked: false }, T0 + 31 * S)).toBe('gone');
  });
});

describe('session jamais vue depuis le chargement de la page (lien, F5, onglet gardé)', () => {
  const m = { since: T0, closedAt: T0 + S, machine: null, asked: false };
  test('un poste pas encore lu : attendue sans limite — elle est peut-être chez lui', () => {
    expect(missVerdict({ ...m, peers: [other, unread] }, T0 + 10 * MIN)).toBe('wait');
  });
  test('un poste en échec : attendue 60 s, puis la règle commune', () => {
    expect(missVerdict({ ...m, peers: [down] }, T0 + 45 * S)).toBe('wait');
    expect(missVerdict({ ...m, peers: [down] }, T0 + 61 * S)).toBe('gone');
    expect(missVerdict({ ...m, closedAt: T0, peers: [down] }, T0 + 61 * S)).toBe('wait');
  });
  test('tous les postes répondent : 30 s et des fermées relues', () => {
    expect(missVerdict({ ...m, peers: [up, other] }, T0 + 10 * S)).toBe('wait');
    expect(missVerdict({ ...m, peers: [up, other] }, T0 + 31 * S)).toBe('gone');
    expect(missVerdict({ ...m, machine: undefined, peers: [] }, T0 + 31 * S)).toBe('gone');
  });
});

describe('entrées mal formées', () => {
  test('rien ne lève', () => {
    for (const peers of [undefined, null, 'x', 7, {}, [null, undefined, 'x', 3, {}, { name: '' }, { ok: false }]]) {
      for (const machine of ['portable', '', null]) expect(['wait', 'gone']).toContain(missVerdict({ since: T0, closedAt: T0 + S, machine, asked: false, peers }, T0 + 2 * S));
    }
    for (const m of [null, undefined, {}]) expect(missVerdict(m, T0)).toBe('wait');   // jamais « disparue » sur une entrée vide
    expect(missVerdict({ since: Number.NaN, closedAt: Number.NaN, machine: 'x' }, T0)).toBe('wait');
  });
});

describe('onglet d\'une session dite fermée', () => {
  const tabs = new Function(grab(/\nconst TAB_ENDED_MS = .*\n/, 'TAB_ENDED_MS') + grab(/\nfunction tabEnded\(closedFor, asked\) \{.*\}\n/, 'tabEnded') + '\nreturn { tabEnded };')() as { tabEnded: (closedFor: number, asked: boolean) => boolean };
  test('fermeture demandée par cette page : l\'onglet se ferme tout de suite', () => {
    expect(tabs.tabEnded(0, true)).toBe(true);
  });
  test('relancée d\'ailleurs : quelques secondes dans les fermées ne ferment pas l\'onglet', () => {
    expect(tabs.tabEnded(0, false)).toBe(false);
    expect(tabs.tabEnded(9 * S, false)).toBe(false);
    expect(tabs.tabEnded(10 * S, false)).toBe(true);
  });
});
describe('câblage', () => {
  test('le détail et les onglets demandent keyGone avant de lâcher une session', () => {
    expect(js).toMatch(/if \(!keyGone\(selected\)\) return renderMissing\(force\);/);
    expect(js).toMatch(/!sourcePending\(k\) && keyGone\(k\)/);
  });
  test('la lecture des fermées est datée', () => {
    expect(js).toMatch(/closedData = await[^\n]*closedAt = Date\.now\(\);/);
  });
});
