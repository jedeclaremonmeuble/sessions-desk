// Page : les feature flags d'une session (it.flags) — l'état d'un environnement (flagEnvView), l'origine (flagWhy),
// ce que la ligne signale (flagTag) et les lignes du bloc (flagRows). Fonctions pures, découpées dans page/app.js.
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const js = readFileSync(join(import.meta.dirname, '..', '..', 'page', 'app.js'), 'utf8').replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
const cut = (name: string): string => { const m = new RegExp(`\\nfunction ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js); if (!m) throw new Error(`${name} introuvable dans la page`); return m[0]; };
const line = (name: string): string => { const m = new RegExp(`\\nfunction ${name}\\([^)]*\\) \\{.*\\}\\n`).exec(js); if (!m) throw new Error(`${name} introuvable dans la page`); return m[0]; };
type Tag = { level: string; text: string; tip: string } | null;
type Row = { name: string; url: string; missing: boolean; why: string; envs: { name: string; level: string; text: string; tip: string }[] };
const page = new Function(`const T = (fr) => fr;${cut('flagEnvView')}${cut('flagWhy')}${line('flagDeclared')}${cut('flagTag')}${cut('flagRows')}; return { flagEnvView, flagWhy, flagTag, flagRows };`)() as {
  flagEnvView: (e: unknown) => { level: string; text: string };
  flagWhy: (why: unknown) => string;
  flagTag: (fl: unknown, merged: boolean) => Tag;
  flagRows: (fl: unknown) => Row[];
};
const env = (name: string, state: string, o: Record<string, unknown> = {}) => ({ name, state, detail: '', restrictions: [], ...o });
const flag = (name: string, why: string[], o: Record<string, unknown> = {}) => ({ name, url: '', missing: false, why, envs: [env('dev', 'on'), env('prod', 'off')], ...o });
const fl = (...list: unknown[]) => ({ at: 1000, error: false, list });

describe('état d\'un environnement', () => {
  test('allumé, partiel avec son détail, éteint', () => {
    expect(page.flagEnvView(env('dev', 'on'))).toEqual({ level: 'ok', text: 'allumé' });
    expect(page.flagEnvView(env('prod', 'partial', { detail: '10 %' }))).toEqual({ level: 'pending', text: '10 %' });
    expect(page.flagEnvView(env('prod', 'partial'))).toEqual({ level: 'pending', text: 'partiel' });
    expect(page.flagEnvView(env('prod', 'off'))).toEqual({ level: 'draft', text: 'éteint' });
  });
  test('un état inconnu ou absent n\'est jamais « éteint »', () => {
    for (const e of [env('prod', 'unknown'), env('prod', 'bientot'), env('prod', ''), null, undefined]) expect(page.flagEnvView(e).text).toBe('inconnu');
  });
});

describe('origine', () => {
  test('en mots, une origine inconnue telle quelle', () => {
    expect(page.flagWhy(['created', 'plan'])).toBe('créé par la branche, annoncé par la PR');
    expect(page.flagWhy(['touched', 'ticket', 'autre'])).toBe('touché par le diff, porté par le ticket, autre');
    expect(page.flagWhy(['diagnostic'])).toBe('nommé par le diagnostic');
    expect(page.flagWhy([])).toBe(''); expect(page.flagWhy(null)).toBe('');
  });
});

describe('ce que la ligne signale', () => {
  test('un flag déclaré que l\'outil ne connaît pas : rouge', () => {
    expect(page.flagTag(fl(flag('a', ['created'], { missing: true, envs: [] })), false)).toMatchObject({ level: 'ko', text: 'flag absent' });
    expect(page.flagTag(fl(flag('a', ['plan'], { missing: true }), flag('b', ['ticket', 'touched'], { missing: true })), false)).toMatchObject({ level: 'ko', text: '2 flags absents' });
  });
  test('un flag seulement touché par le diff n\'est jamais signalé', () => {
    expect(page.flagTag(fl(flag('a', ['touched'], { missing: true })), true)).toBeNull();
    expect(page.flagTag(fl(flag('a', [], { missing: true })), true)).toBeNull();
  });
  test('PR mergée et flag créé encore éteint dans le dernier environnement : orange', () => {
    const t = page.flagTag(fl(flag('a', ['created'])), true)!;
    expect(t).toMatchObject({ level: 'pending', text: 'flag éteint en prod' }); expect(t.tip).toContain('a');
    expect(page.flagTag(fl(flag('a', ['created'])), false)).toBeNull();                                        // PR pas mergée
    expect(page.flagTag(fl(flag('a', ['plan'])), true)).toBeNull();                                            // pas créé par la branche
    expect(page.flagTag(fl(flag('a', ['created'], { envs: [env('dev', 'off'), env('prod', 'on')] })), true)).toBeNull();
    expect(page.flagTag(fl(flag('a', ['created'], { envs: [env('prod', 'unknown')] })), true)).toBeNull();      // pas lu ≠ éteint
    expect(page.flagTag(fl(flag('a', ['created'], { envs: [] })), true)).toBeNull();
  });
  test('l\'absent l\'emporte sur l\'éteint ; rien à dire sans flag', () => {
    expect(page.flagTag(fl(flag('a', ['created']), flag('b', ['created'], { missing: true })), true)!.level).toBe('ko');
    expect(page.flagTag(fl(), true)).toBeNull(); expect(page.flagTag(null, true)).toBeNull(); expect(page.flagTag({}, true)).toBeNull();
  });
});

describe('lignes du bloc', () => {
  test('un flag absent d\'abord, puis l\'ordre reçu, avec environnements et origine', () => {
    const rows = page.flagRows(fl(flag('a', ['touched'], { url: 'https://flags.example.com/a' }), flag('b', ['created'], { missing: true }),
      flag('c', ['plan'], { envs: [env('prod', 'partial', { detail: '10 %', restrictions: ['userId parmi x', 'segment y'] })] })));
    expect(rows.map((r) => r.name)).toEqual(['b', 'a', 'c']);
    expect(rows[1]).toEqual({ name: 'a', url: 'https://flags.example.com/a', missing: false, why: 'touché par le diff',
      envs: [{ name: 'dev', level: 'ok', text: 'allumé', tip: '' }, { name: 'prod', level: 'draft', text: 'éteint', tip: '' }] });
    expect(rows[2]!.envs).toEqual([{ name: 'prod', level: 'pending', text: '10 %', tip: 'userId parmi x\nsegment y' }]);
  });
  test('relevé absent ou mal formé : aucune ligne', () => {
    expect(page.flagRows(null)).toEqual([]); expect(page.flagRows({})).toEqual([]); expect(page.flagRows(fl(null, { name: 3 }))).toEqual([]);
  });
});

describe('flags nommés par un diagnostic', () => {
  const launcher = readFileSync(join(import.meta.dirname, '..', '..', 'page', 'launcher.js'), 'utf8').replace(/\r\n/g, '\n');
  const src = /\nfunction flagsNamed\([^)]*\) \{[\s\S]*?\n\}\n/.exec(launcher)![0];
  const flagsNamed = new Function(`const T = (fr) => fr;${cut('flagEnvView')}${src}; return flagsNamed;`)() as (names: unknown, f: unknown) => string;
  test('avec leur état quand il a été lu, sinon le nom seul', () => {
    expect(flagsNamed(['a'], fl(flag('a', ['diagnostic'])))).toBe('a — dev allumé, prod éteint');
    expect(flagsNamed(['a', 'b'], fl(flag('a', [])))).toBe('a — dev allumé, prod éteint · b');
    expect(flagsNamed(['a'], fl(flag('a', [], { envs: [env('prod', 'unknown')] })))).toBe('a — prod inconnu');
    expect(flagsNamed(['a'], fl(flag('a', [], { missing: true })))).toBe('a — absent de l’outil');
    expect(flagsNamed(['a'], null)).toBe('a');
    expect(flagsNamed([], fl(flag('a', [])))).toBe(''); expect(flagsNamed(undefined, null)).toBe('');
  });
});
