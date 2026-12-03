// Nouveautés de Claude Code (claude-changelog.ts) : lecture des notes de version gardées sur le poste, thème de Sessions
// Desk de chaque puce, intervalle servi ; et, côté page, l'intervalle demandé et le résumé (ccNewsRange, ccNewsSummary,
// PURES, extraites d'app.js). Le fichier lu est un fichier d'essai.
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { ChangelogReader, changelogView, cmpVersion, MAX_VERSIONS, parseChangelog, sdTheme } from '../src/claude-changelog.ts';
import { pageSource } from './page-source.ts';

const TEXT = ['# Changelog', '', '## 2.1.12', '', '- Added an `Interrupt` hook event that fires when a turn is interrupted',
  '- Fixed the transcript losing a line', '- Added `/foo` to do something', '  on two lines', '', '## 2.1.11', '- Changed `--resume` to keep the tab',
  '## notes', '- ignorée : pas une version', '## 2.1.9', '- Added background jobs to the status line', ''].join('\r\n');

describe('lecture du fichier', () => {
  test('versions dans l’ordre du fichier, puces recollées, titre qui n’est pas une version ignoré', () => {
    expect(parseChangelog('﻿' + TEXT)).toEqual([
      { version: '2.1.12', items: ['Added an `Interrupt` hook event that fires when a turn is interrupted', 'Fixed the transcript losing a line', 'Added `/foo` to do something on two lines'] },
      { version: '2.1.11', items: ['Changed `--resume` to keep the tab'] },
      { version: '2.1.9', items: ['Added background jobs to the status line'] },
    ]);
  });
  test('comparaison des versions partie par partie', () => {
    expect(cmpVersion('2.1.9', '2.1.12')).toBe(-1); expect(cmpVersion('2.1.12', '2.1.12')).toBe(0); expect(cmpVersion('2.2', '2.1.99')).toBe(1);
  });
});

describe('thème de Sessions Desk', () => {
  test('une nouveauté qui touche ce que Sessions Desk lit ou pilote', () => {
    expect(sdTheme('Added an `Interrupt` hook event that fires when a turn is interrupted')).toBe('hooks');
    expect(sdTheme('Changed `--resume` to keep the tab')).toBe('resume');
    expect(sdTheme('Added background jobs to the status line')).toBe('background');
    expect(sdTheme('Windows: Changed the Windows Terminal tab title to the session name')).toBe('windows');
    expect(sdTheme('Added `/reload-plugins` to every session')).toBe('plugins');
  });
  test('une correction, une amélioration, ou une nouveauté hors de son champ : aucun', () => {
    expect(sdTheme('Fixed the transcript losing a line')).toBeNull();
    expect(sdTheme('Improved `/usage` for screen readers')).toBeNull();
    expect(sdTheme('Windows: Added the `disableWindowsBashCommandSplit` managed setting')).toBeNull();
    expect(sdTheme('Added `/foo` to do something')).toBeNull();
  });
});

describe('intervalle servi', () => {
  const all = parseChangelog(TEXT);
  test(']from, to], du plus récent au plus ancien, avec le thème de chaque puce', () => {
    const v = changelogView(all, '2.1.9', '2.1.12', 5);
    expect(v.versions.map((x) => x.version)).toEqual(['2.1.12', '2.1.11']);
    expect(v.versions[0]!.items.map((x) => x.theme)).toEqual(['hooks', null, null]);
    expect(v).toMatchObject({ at: 5, from: '2.1.9', to: '2.1.12', more: 0 });
  });
  test('borne illisible : ignorée ; `n` garde les plus récentes et compte le reste', () => {
    const v = changelogView(all, '../x', null, 0, 1);
    expect(v.from).toBeNull(); expect(v.versions.map((x) => x.version)).toEqual(['2.1.12']); expect(v.more).toBe(2);
    expect(changelogView(all, null, null, 0, 10_000).versions).toHaveLength(3);
    expect(MAX_VERSIONS).toBeGreaterThan(70);
  });
});

describe('lecteur', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sd-changelog-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  test('absent : null ; relu quand le fichier change', async () => {
    const f = join(dir, 'changelog.md'), r = new ChangelogReader(f);
    expect(await r.view(null, null)).toBeNull();
    writeFileSync(f, TEXT); utimesSync(f, 1000, 1000);
    expect((await r.view(null, null))!.versions).toHaveLength(3);
    writeFileSync(f, '## 2.1.13\n- Added a `Stop` hook input\n' + TEXT); utimesSync(f, 2000, 2000);
    const v = (await r.view('2.1.12', null))!;
    expect(v.versions.map((x) => x.version)).toEqual(['2.1.13']); expect(v.at).toBe(2_000_000);
  });
});

describe('page : intervalle demandé et résumé', () => {
  const js = pageSource().replace(/\r\n/g, '\n');
  const grab = (name: string): string => { const m = js.match(new RegExp('\\nfunction ' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n')); if (!m) throw new Error(name + ' introuvable dans la page'); return m[0]; };
  const { ccNewsRange, ccNewsSummary } = new Function('const CC_RECENT = 3;' + grab('verCmp') + grab('ccNewsRange') + grab('ccNewsSummary') + '\nreturn { ccNewsRange, ccNewsSummary };')() as {
    ccNewsRange: (v: unknown[], i: unknown) => unknown; ccNewsSummary: (v: unknown) => { versions: number; items: number; pistes: unknown[]; more: number } };
  test('de la plus ancienne version encore ouverte à l’installée ; toutes à jour : les dernières', () => {
    expect(ccNewsRange(['2.1.330', '2.1.261', null, '2.1.335'], '2.1.335')).toEqual({ from: '2.1.261', to: '2.1.335', n: 0, recent: false });
    expect(ccNewsRange(['2.1.335', ''], '2.1.335')).toEqual({ from: null, to: '2.1.335', n: 3, recent: true });
    expect(ccNewsRange(['2.1.1'], '')).toBeNull();
  });
  test('résumé : les pistes dans l’ordre des versions, les comptes', () => {
    const s = ccNewsSummary({ more: 2, versions: [{ version: '2.1.12', items: [{ text: 'a', theme: 'hooks' }, { text: 'b', theme: null }] }, { version: '2.1.11', items: [{ text: 'c', theme: 'resume' }] }] });
    expect(s).toEqual({ versions: 2, items: 3, more: 2, pistes: [{ version: '2.1.12', text: 'a', theme: 'hooks' }, { version: '2.1.11', text: 'c', theme: 'resume' }] });
    expect(ccNewsSummary(null)).toEqual({ versions: 0, items: 0, pistes: [], more: 0 });
  });
});
