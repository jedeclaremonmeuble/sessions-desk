// Mode de permission et niveau d'effort d'une session : lus du transcript (permModeOf, effortOf, Dashboard.meta) et
// dessinés par la page (permTag, effortLabel, PURES, extraites d'app.js).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import type { Config } from '../src/config.ts';
import type { Driver } from '../src/driver.ts';
import { Dashboard, effortOf, permModeOf } from '../src/state.ts';
import { pageSource } from './page-source.ts';

const root = mkdtempSync(join(tmpdir(), 'sd-perm-'));
afterAll(() => { rmSync(root, { recursive: true, force: true }); });

const perm = (mode: unknown) => JSON.stringify({ type: 'permission-mode', permissionMode: mode, sessionId: 'x' });
const answer = (over: object = {}, input: object = {}) => '{"parentUuid":null,' + JSON.stringify({ type: 'assistant',
  message: { model: 'claude-test-9-9', content: [{ type: 'tool_use', name: 'Agent', input }, { type: 'text', text: 'fini' }], usage: { input_tokens: 10 } }, advisorModel: 'claude-test-9-9', ...over }).slice(1);

describe('lignes du transcript', () => {
  test('mode de permission : la ligne dédiée, et elle seule', () => {
    expect(permModeOf(perm('bypassPermissions'))).toBe('bypassPermissions');
    expect(permModeOf(perm('default'))).toBe('default');
    for (const l of [perm(12), perm('a b'), perm(''), '{"type":"permission-mode"', '{"type":"user","permissionMode":"plan"}', '']) expect(permModeOf(l)).toBeNull();
  });
  test('effort : le champ de la ligne, pas celui de l’entrée d’un outil', () => {
    expect(effortOf(answer({ effort: 'high', perTurnEffort: 'high' }))).toBe('high');
    expect(effortOf(answer({ effort: 'medium', perTurnEffort: 'medium' }, { effort: 'max', prompt: 'x' }))).toBe('medium');
    expect(effortOf(answer({}, { effort: 'max' }))).toBeNull();
    expect(effortOf(answer())).toBeNull();
  });
});

describe('ce que le serveur garde d’une session', () => {
  const dir = join(root, 'projects', 'C--x'); mkdirSync(dir, { recursive: true });
  const d = new Dashboard({ claude: root, allowWrite: false, noBackground: true, suffix: '' } as unknown as Config, {} as Driver);
  const write = (id: string, lines: string[]) => { const p = join(dir, `${id}.jsonl`); writeFileSync(p, lines.join('\n') + '\n', 'utf8'); return p; };

  test('le dernier mode et le dernier effort du transcript', () => {
    const id = '00000000-0000-4000-8000-000000000001';
    const m = d.meta(id, write(id, [perm('default'), answer({ effort: 'low', perTurnEffort: 'low' }), perm('bypassPermissions'), answer({ effort: 'high', perTurnEffort: 'high' })]));
    expect(m).toMatchObject({ model: 'claude-test-9-9', permMode: 'bypassPermissions', effort: 'high' });
  });
  test('le mode d’avant le plan : le dernier mode autre que « plan », gardé quand la session y entre', () => {
    const id = '00000000-0000-4000-8000-000000000003';
    const m = d.meta(id, write(id, [perm('default'), answer(), perm('bypassPermissions'), answer(), perm('plan'), answer()]));
    expect(m).toMatchObject({ permMode: 'plan', permBase: 'bypassPermissions' });
    const id2 = '00000000-0000-4000-8000-000000000004';
    const only = d.meta(id2, write(id2, [perm('plan'), answer()]));
    expect(only.permMode).toBe('plan');
    expect(only.permBase ?? null).toBeNull();
  });
  test('transcript qui ne les dit pas : absents', () => {
    const id = '00000000-0000-4000-8000-000000000002';
    const m = d.meta(id, write(id, [answer()]));
    expect(m.model).toBe('claude-test-9-9');
    expect(m.permMode ?? null).toBeNull();
    expect(m.effort ?? null).toBeNull();
  });
});

describe('page', () => {
  const js = pageSource().replace(/\r\n/g, '\n');
  const grab = (name: string): string => { const m = js.match(new RegExp('\\nfunction ' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n')); if (!m) throw new Error(name + ' introuvable dans la page'); return m[0]; };
  const { permTag, permTagAct, effortLabel } = new Function('const T = (fr, en) => fr;' + grab('permTag') + grab('permTagAct') + grab('effortLabel') + '\nreturn { permTag, permTagAct, effortLabel };')() as
    { permTag: (m: unknown) => { text: string; tip: string; cls: string } | null; permTagAct: (m: unknown, can: boolean) => { text: string; tip: string; cls: string; hint: string } | null; effortLabel: (e: unknown) => string };

  test('mode par défaut, ou pas de mode : rien', () => {
    for (const m of ['default', '', null, undefined]) expect(permTag(m)).toBeNull();
  });
  test('sans permissions : en couleur ; les autres modes connus : discrets', () => {
    expect(permTag('bypassPermissions')).toMatchObject({ text: '⚠ sans permissions', cls: 'pending' });
    expect(permTag('acceptEdits')).toMatchObject({ text: '✎ modifications acceptées', cls: 'cl' });
    expect(permTag('plan')).toMatchObject({ text: '📋 mode plan', cls: 'cl' });
    expect(permTag('plan')!.tip).toContain('Mode de permission du dernier tour');
  });
  test('mode inconnu de la page : montré tel quel', () => {
    expect(permTag('nouveauMode')).toMatchObject({ text: 'nouveauMode', cls: 'cl' });
  });
  test('étiquette cliquable : un clic passe en mode plan, depuis tout mode connu du transcript sauf le mode plan', () => {
    expect(permTagAct('bypassPermissions', true)).toMatchObject({ text: '⚠ sans permissions', cls: 'pending', hint: expect.stringContaining('/plan') });
    expect(permTagAct('acceptEdits', true)).toMatchObject({ text: '✎ modifications acceptées' });
    expect(permTagAct('default', true)).toMatchObject({ text: 'mode normal', cls: 'cl', tip: expect.stringContaining('Mode de permission du dernier tour') });
  });
  test('en mode plan : le clic en sort, et l’infobulle le dit', () => {
    expect(permTagAct('plan', true)).toMatchObject({ text: '📋 mode plan', hint: expect.stringContaining('sortir du mode plan') });
    expect(permTagAct('plan', true)!.hint).not.toContain('/plan');
  });
  test('rien à cliquer : mode pas encore connu, ou page en lecture seule', () => {
    expect(permTagAct('plan', false)).toBeNull();
    for (const m of ['', null, undefined]) expect(permTagAct(m, true)).toBeNull();
    expect(permTagAct('bypassPermissions', false)).toBeNull();
    expect(permTagAct('default', false)).toBeNull();
  });
  test('Maj+P dans la liste : la touche agit sur une session ouverte dans un terminal, sinon elle dit pourquoi', () => {
    const planKeyWhy = new Function('const T = (fr, en) => fr;' + grab('planKeyWhy') + '; return planKeyWhy;')() as (s: unknown, write: boolean) => string;
    expect(planKeyWhy({ live: true, headless: false, mode: 'bypassPermissions' }, true)).toBe('');
    expect(planKeyWhy({ live: true, headless: false, mode: null }, true)).toBe('');   // mode pas encore connu : /plan part quand même
    expect(planKeyWhy({ live: true, headless: false, mode: 'plan' }, true)).toBe('');   // en mode plan : la touche en sort
    expect(planKeyWhy({ live: false, headless: false, mode: 'default' }, true)).toMatch(/session ouverte/);
    expect(planKeyWhy({ live: true, headless: true, mode: 'default' }, true)).toMatch(/session ouverte/);
    expect(planKeyWhy({ live: true, headless: false, mode: 'default' }, false)).toMatch(/lecture seule/);
    expect(planKeyWhy(null, true)).toMatch(/sélectionne/);
  });
  test('effort : libellé connu, sinon le mot du transcript', () => {
    expect(effortLabel('medium')).toBe('effort moyen');
    expect(effortLabel('xhigh')).toBe('effort très élevé');
    expect(effortLabel('nouveau')).toBe('effort nouveau');
    expect(effortLabel(null)).toBe('');
  });
});
