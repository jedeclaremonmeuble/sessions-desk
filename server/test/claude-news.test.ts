// Veille des nouveautés de Claude Code (claude-changelog.ts, ClaudeNews) : une version installée est annoncée une fois,
// et seulement quand ses notes, lues sur le poste, portent une piste pour Sessions Desk.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { ChangelogReader, ClaudeNews, newsBetween, parseChangelog } from '../src/claude-changelog.ts';

const dir = mkdtempSync(join(tmpdir(), 'sd-news-')); afterAll(() => rmSync(dir, { recursive: true, force: true }));
const LEAD = '- Added a `--resume` option that picks the last session', FIX = '- Fixed a crash with `--resume`';
const log = (...v: [string, string][]): string => '# Changelog\n\n' + v.map(([n, t]) => `## ${n}\n\n${t}\n`).join('\n');
const MIN = 60_000;

test('newsBetween : l’intervalle seulement ; notes pas encore là : null', () => {
  const all = parseChangelog(log(['2.1.3', LEAD + '\n' + FIX], ['2.1.2', FIX], ['2.1.1', LEAD]));
  expect(newsBetween(all, '2.1.1', '2.1.3')).toMatchObject({ versions: 2, items: 3, leads: [{ theme: 'resume' }] });
  expect(newsBetween(all, '2.1.3', '2.1.4')).toBeNull();
});

test('premier passage muet ; attend les notes ; annonce une fois, redémarrage compris ; rien pour des correctifs', async () => {
  const notes = join(dir, 'changelog.md'), mem = join(dir, 'news.json'), said: [string, number, number][] = [];
  const make = () => new ClaudeNews(new ChangelogReader(notes), mem, (to, leads, items) => said.push([to, leads.length, items]));
  let w = make();
  writeFileSync(notes, log(['2.1.1', LEAD]));
  await w.maybeRun(MIN, '2.1.1'); expect(said).toEqual([]);
  expect(w.maybeRun(2 * MIN, '2.1.2')).toBeNull();                          // entre deux cadences
  await w.maybeRun(10 * MIN, '2.1.2'); expect(said).toEqual([]);            // installée, notes pas encore réécrites
  writeFileSync(notes, log(['2.1.2', LEAD + '\n' + FIX], ['2.1.1', LEAD]));
  await w.maybeRun(20 * MIN, '2.1.2'); expect(said).toEqual([['2.1.2', 1, 2]]);
  w = make(); await w.maybeRun(30 * MIN, '2.1.2'); expect(said).toHaveLength(1);
  writeFileSync(notes, log(['2.1.3', FIX], ['2.1.2', LEAD], ['2.1.1', LEAD]));
  await w.maybeRun(40 * MIN, '2.1.3'); expect(said).toHaveLength(1);
  expect(w.maybeRun(50 * MIN, null)).toBeNull();
});
