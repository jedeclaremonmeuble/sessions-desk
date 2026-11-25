// Page : l'environnement de test d'une session (envsOf, envExpiry — PURES, extraites de app.js et exécutées seules).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { PAGE_DIR } from './helpers.ts';

const js = readFileSync(join(PAGE_DIR, 'app.js'), 'utf8').replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
const cut = (re: RegExp, name: string): string => { const m = re.exec(js); if (!m) throw new Error(`${name} introuvable dans la page`); return m[0]; };
const ago = cut(/\nconst ago = .*\n/, 'ago');
const envsOf = new Function(`${cut(/\nfunction envsOf\(it, envs\) \{[\s\S]*?\n\}\n/, 'envsOf')}; return envsOf;`)() as (it: unknown, envs: unknown) => { name: string }[];
const envExpiry = new Function(`${ago}${cut(/\nfunction envExpiry\(e, now\) \{[\s\S]*?\n\}\n/, 'envExpiry')}; return envExpiry;`)() as (e: unknown, now: number) => { level: string; text: string } | null;

const NOW = Date.UTC(2026, 10, 20, 14, 0); const H = 3600e3;
const envs = { at: NOW, error: false, list: [{ name: 'br-a', branch: 'feat/a' }, { name: 'br-b', branch: 'feat/b' }, { name: 'sans-branche', branch: '' }] };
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

describe('échéance', () => {
  test('sans date : rien', () => { expect(envExpiry({ expiresAt: null }, NOW)).toBeNull(); });
  test('loin : neutre ; moins de 24 h : orange ; dépassée : rouge', () => {
    expect(envExpiry({ expiresAt: NOW + 30 * H }, NOW)).toEqual({ level: 'ok', text: 'expire dans 30 h 00' });
    expect(envExpiry({ expiresAt: NOW + 2 * H }, NOW)).toEqual({ level: 'pending', text: 'expire dans 2 h 00' });
    expect(envExpiry({ expiresAt: NOW - 20 * 60e3 }, NOW)).toEqual({ level: 'ko', text: 'expiré depuis 20 min' });
  });
});
