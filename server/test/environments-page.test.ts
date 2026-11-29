// Page : l'environnement de test d'une session (envUse, envsOf, envExpiry — PURES, extraites de app.js et exécutées seules).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { PAGE_DIR } from './helpers.ts';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
const cut = (re: RegExp, name: string): string => { const m = re.exec(js); if (!m) throw new Error(`${name} introuvable dans la page`); return m[0]; };
const ago = cut(/\nconst ago = .*\n/, 'ago');
const envUseSrc = cut(/\nfunction envUse\(it, envs\) \{[\s\S]*?\n\}\n/, 'envUse');
const envUse = new Function(`${envUseSrc}; return envUse;`)() as (it: unknown, envs: unknown) => { note: string } | null;
const envsOf = new Function(`${envUseSrc}${cut(/\nfunction envsOf\(it, envs\) \{[\s\S]*?\n\}\n/, 'envsOf')}; return envsOf;`)() as (it: unknown, envs: unknown) => { name: string }[];
const envExpiry = new Function(`${ago}${cut(/\nfunction envExpiry\(e, now\) \{[\s\S]*?\n\}\n/, 'envExpiry')}; return envExpiry;`)() as (e: unknown, now: number) => { level: string; text: string } | null;

const NOW = Date.UTC(2026, 10, 20, 14, 0); const H = 3600e3;
const envs = { at: NOW, error: false, list: [{ name: 'br-a', branch: 'feat/a', slot: '1' }, { name: 'br-b', branch: 'feat/b', slot: '2' }, { name: 'sans-branche', branch: '', slot: '' }] };
const uses = (...u: Record<string, unknown>[]) => ({ ...envs, uses: u.map((x) => ({ session: 's1', slot: '', environment: '', note: '', at: NOW, ...x })) });
const it = (branch: string | null, o: Record<string, unknown> = {}) => ({ kind: 'open', git: branch === null ? null : { branch }, ...o });

describe('environnement d\'une session', () => {
  test('celui dont la branche est la sienne', () => {
    expect(envsOf(it('feat/b'), envs).map((e) => e.name)).toEqual(['br-b']);
    expect(envsOf(it('feat/autre'), envs)).toEqual([]);
  });
  test('état git pas lu, HEAD détaché, session d\'un autre poste, module éteint : aucun', () => {
    expect(envsOf(it(null), envs)).toEqual([]);
    expect(envsOf(it('(detached)'), { ...envs, list: [{ name: 'x', branch: '(detached)' }] })).toEqual([]);
    expect(envsOf(it(''), envs)).toEqual([]);
    expect(envsOf(it('feat/a', { machine: 'autre-poste' }), envs)).toEqual([]);
    expect(envsOf(it('feat/a'), undefined)).toEqual([]);
  });
});

describe('environnement déclaré par la session', () => {
  const s1 = (branch: string | null, o: Record<string, unknown> = {}) => it(branch, { sessionId: 's1', ...o });
  test('par son emplacement ou par son nom, même sur une autre branche', () => {
    expect(envsOf(s1('feat/autre'), uses({ slot: '2', note: 'rappel par la touche 1' })).map((e) => e.name)).toEqual(['br-b']);
    expect(envsOf(s1(null), uses({ environment: 'sans-branche' })).map((e) => e.name)).toEqual(['sans-branche']);
    expect(envsOf(s1('feat/autre'), uses({ environment: 'br-a', slot: '2' })).map((e) => e.name)).toEqual(['br-a']);   // le nom l'emporte
    expect(envUse(s1('feat/autre'), uses({ slot: '2', note: 'rappel par la touche 1' }))!.note).toBe('rappel par la touche 1');
  });
  test('celui de sa branche reste, sans doublon s\'il est aussi déclaré', () => {
    expect(envsOf(s1('feat/a'), uses({ slot: '2' })).map((e) => e.name)).toEqual(['br-a', 'br-b']);
    expect(envsOf(s1('feat/a'), uses({ slot: '1' })).map((e) => e.name)).toEqual(['br-a']);
  });
  test('déclaration d\'une autre session, session d\'un autre poste, environnement absent du relevé : aucun', () => {
    expect(envsOf(it('feat/autre', { sessionId: 's2' }), uses({ slot: '2' }))).toEqual([]);
    expect(envUse(s1('feat/autre', { machine: 'autre-poste' }), uses({ slot: '2' }))).toBeNull();
    expect(envsOf(s1('feat/autre'), uses({ slot: '9' }))).toEqual([]);
    expect(envUse(s1('feat/autre'), envs)).toBeNull();
  });
});

describe('échéance', () => {
  test('sans date : rien', () => { expect(envExpiry({ expiresAt: null }, NOW)).toBeNull(); });
  test('loin : neutre ; moins de 24 h : orange ; dépassée : rouge', () => {
    expect(envExpiry({ expiresAt: NOW + 30 * H }, NOW)).toEqual({ level: 'ok', text: 'expire dans 30 h 00' });
    expect(envExpiry({ expiresAt: NOW + 2 * H }, NOW)).toEqual({ level: 'pending', text: 'expire dans 2 h 00' });
    expect(envExpiry({ expiresAt: NOW - 20 * 60e3 }, NOW)).toEqual({ level: 'ko', text: 'expiré depuis 20 min' });
  });
});
