// Question complémentaire à un run terminé du lanceur : askArgs (la commande tapée) et askOf (ce que la vue rend du
// dossier d'une question). Aucune commande n'est lancée ici.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import type { Dashboard } from '../src/state.ts';
import { ASK_LOST_MS, ASK_MAX, Launcher, askArgs, askOf } from '../src/launcher.ts';

describe('askArgs : la commande tapée pour une question', () => {
  test('demande, dossier du run, question derrière « -- » ; les retours à la ligne sont gardés', () => {
    expect(askArgs({ hd: '111111', run: '20261120-101500', text: '  Pourquoi 30 jours ?\r\nEt pour les autres ? ' }))
      .toEqual(['question', '111111', '--run', '20261120-101500', '--', 'Pourquoi 30 jours ?\nEt pour les autres ?']);
    expect(askArgs({ hd: 111111, run: '20261120-101500-suite', text: '--run autre' })).toEqual(['question', '111111', '--run', '20261120-101500-suite', '--', '--run autre']);
    expect(askArgs({ hd: '111111', run: '20261120-101500-relance-demandee', text: 'x' })).not.toBeNull();
  });
  test('refusé : demande ou dossier mal formés, question vide ou trop longue', () => {
    for (const j of [null, [], 'x', { hd: '0', run: '20261120-101500', text: 'x' }, { hd: '111111', run: '..\\autre', text: 'x' }, { hd: '111111', run: '20261120-101500/..', text: 'x' },
      { hd: '111111', run: '--question-file', text: 'x' }, { hd: '111111', text: 'x' }, { hd: '111111', run: '20261120-101500', text: '   ' },
      { hd: '111111', run: '20261120-101500', text: 'x'.repeat(ASK_MAX + 1) }]) expect(askArgs(j)).toBeNull();
    expect(askArgs({ hd: '111111', run: '20261120-101500', text: 'x'.repeat(ASK_MAX) })).not.toBeNull();
  });
});

describe('askArgs : garder une réponse en note sur la demande', () => {
  test('demande et dossier de la question ; rien d’autre ne passe', () => {
    expect(askArgs({ hd: '111111', note: '20261120-101500-question' })).toEqual(['question-note', '111111', '20261120-101500-question']);
    expect(askArgs({ hd: '111111', note: '20261120-101500-question', text: 'ignoré', run: 'x' })).toEqual(['question-note', '111111', '20261120-101500-question']);
    for (const j of [{ hd: '111111', note: '20261120-101500' }, { hd: '111111', note: '..\\20261120-101500-question' }, { hd: '111111', note: '--dry-run' }, { hd: '0', note: '20261120-101500-question' },
      { hd: '111111', note: '', run: '20261120-101500', text: 'une question' }]) expect(askArgs(j)).toBeNull();
  });
});

describe('askOf : ce que la vue rend d’une question', () => {
  const AT = Date.UTC(2026, 10, 20, 9, 0);
  test('question répondue : coût, durée, run repris', () => {
    expect(askOf({ status: 'done', source: '20261120-081500', question: 'Pourquoi ?', forked: true, costUsd: 1.81, seconds: 27 }, AT, false, AT + 60000))
      .toEqual({ at: AT, running: false, status: 'done', source: '20261120-081500', question: 'Pourquoi ?', forked: true, costUsd: 1.81, seconds: 27, detail: null, noted: false });
    expect(askOf({ status: 'done', notedAt: '2026-11-20T10:00:00Z' }, AT, false, AT).noted).toBe(true);
  });
  test('en cours : dite par son dossier, ou par un process qui y tourne', () => {
    expect(askOf({ status: 'running', question: 'q' }, AT, false, AT + 60000)).toMatchObject({ running: true, status: 'running' });
    expect(askOf(null, AT, true, AT + 60000)).toMatchObject({ running: true, status: 'running', question: '' });
  });
  test('« en cours » sans process au-delà du délai : perdue, plus en cours', () => {
    expect(askOf({ status: 'running', question: 'q' }, AT, false, AT + ASK_LOST_MS + 1)).toMatchObject({ running: false, status: 'lost' });
    expect(askOf({ status: 'running', question: 'q' }, AT, true, AT + ASK_LOST_MS + 1)).toMatchObject({ running: true, status: 'running' });
  });
  test('échec : son détail, borné ; dossier illisible : état inconnu', () => {
    expect(askOf({ status: 'failed', question: 'q', detail: 'x'.repeat(500) }, AT, false, AT).detail).toHaveLength(300);
    expect(askOf('pas un objet', AT, false, AT)).toMatchObject({ running: false, status: 'unknown', costUsd: null });
    expect(askOf({ status: 'done', costUsd: '1.2' }, AT, false, AT).costUsd).toBeNull();
  });
});

describe('vue du lanceur : les questions sont rangées à part des runs', () => {
  const root = mkdtempSync(join(tmpdir(), 'sd-questions-'));
  const now = Date.now(), MIN = 60000;
  const stamp = (ms: number): string => { const d = new Date(ms), p = (n: number): string => String(n).padStart(2, '0');
    return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}-${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}`; };
  const dir = (ago: number, suffix: string): string => { const full = join(root, 'runs', 'HD-111111', stamp(now - ago) + suffix); mkdirSync(full, { recursive: true }); return full; };
  dir(60 * MIN, '');
  const q1 = dir(30 * MIN, '-question'), q2 = dir(5 * MIN, '-question');
  writeFileSync(join(q1, 'question.json'), JSON.stringify({ status: 'done', question: 'Pourquoi 30 jours ?', forked: true, costUsd: 1.81, seconds: 27 }), 'utf8');
  writeFileSync(join(q1, 'answer.md'), 'Parce que.', 'utf8');
  writeFileSync(join(q2, 'question.json'), JSON.stringify({ status: 'running', question: 'Et les autres ?' }), 'utf8');
  const state = join(root, 'etat'); mkdirSync(state);
  const d = { cfg: { modules: { launcher: { root, cli: '', python: '' }, quota: null }, temp: root, suffix: '' }, sf: (n: string) => join(state, n),
    driver: { call: async () => [] }, openSessions: async () => [], sessionTags: () => null } as unknown as Dashboard;
  const launcher = new Launcher(d);
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  test('le diagnostic reste le seul run ; les deux questions sont dans `asks`, de la plus ancienne à la plus récente', async () => {
    const v = await launcher.view(24, true);
    expect((v.runs as { phase: string }[]).map((r) => r.phase)).toEqual(['diagnostic']);
    expect(v.cost).toBe(0);
    expect(v.asks).toMatchObject([
      { hd: '111111', status: 'done', running: false, answer: true, question: 'Pourquoi 30 jours ?', costUsd: 1.81, seconds: 27 },
      { hd: '111111', status: 'running', running: true, answer: false, question: 'Et les autres ?' }]);
    expect(String((v.asks as { dir: string }[])[0]!.dir)).toMatch(/^HD-111111[\\/]\d{8}-\d{6}-question$/);
  });
});
