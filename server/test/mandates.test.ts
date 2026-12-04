// Mandat par ticket : l'utilisateur dit d'avance qu'une validation métier y vaut son go. Posé et retiré par lui seul ;
// la session le lit et note ses gestes. Dossiers temporaires, aucun appel réseau.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { MANDATE_KEEP_MS, loadMandates, mandateCommand, mandateKey, mandateOf, mandateTerms, mandateViews, setMandate, setOwner, type Summary } from '../src/teams-watcher.ts';

setOwner('Alex');
const NOW = 1795080000000, CMD = 'node teams-watcher.ts', ENV = { CLAUDE_CODE_SESSION_ID: 'sess-1' };
let dir = '';
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'sd-mandat-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });
const summary = (): Summary => JSON.parse(readFileSync(join(dir, '_summary.json'), 'utf8')) as Summary;

describe('poser et retirer (geste de l’utilisateur)', () => {
  test('posé : en vigueur sur ce ticket, quelle que soit la casse, et dans le résumé de la page', () => {
    expect(setMandate(dir, 'HD-111111', true, NOW)).toBeNull();
    expect(mandateOf(dir, 'hd-111111', NOW + 1)).toEqual({ hd: 'HD-111111', at: NOW });
    expect(mandateOf(dir, 'HD-222222', NOW + 1)).toBeNull();
    expect(summary().mandates).toEqual({ 'hd-111111': { hd: 'HD-111111', at: NOW, until: NOW + MANDATE_KEEP_MS, acts: [] } });
  });
  test('retiré : plus de mandat, plus rien dans le résumé ; le journal garde le retrait', () => {
    setMandate(dir, 'HD-111111', true, NOW);
    expect(setMandate(dir, 'HD-111111', false, NOW + 5)).toBeNull();
    expect(mandateOf(dir, 'HD-111111', NOW + 6)).toBeNull();
    expect(summary().mandates).toBeUndefined();
    expect(readFileSync(join(dir, '_mandate-acts.jsonl'), 'utf8').trim().split('\n').map((l) => (JSON.parse(l) as { what: string }).what)).toEqual(['on', 'off']);
  });
  test('poser deux fois ne change pas la date ; retirer ce qui n’existe pas ne fait rien', () => {
    setMandate(dir, 'HD-111111', true, NOW); setMandate(dir, 'HD-111111', true, NOW + 9);
    expect(mandateOf(dir, 'HD-111111', NOW + 10)!.at).toBe(NOW);
    expect(setMandate(dir, 'HD-222222', false, NOW)).toBeNull();
  });
  test('référence refusée : vide, « aucun », ou hors du motif du poste', () => {
    for (const hd of ['', 'aucun', 'pas un ticket']) expect(setMandate(dir, hd, true, NOW, 'HD-\\d{6}'), hd).toContain('référence');
    expect(loadMandates(dir, NOW)).toEqual({});
  });
  test('un mandat s’éteint seul après 30 jours', () => {
    setMandate(dir, 'HD-111111', true, NOW);
    expect(mandateOf(dir, 'HD-111111', NOW + MANDATE_KEEP_MS - 1)).not.toBeNull();
    expect(mandateOf(dir, 'HD-111111', NOW + MANDATE_KEEP_MS)).toBeNull();
    expect(mandateViews(dir, NOW + MANDATE_KEEP_MS)).toEqual({});
  });
});

describe('la session : elle lit et note, elle ne pose pas', () => {
  test('status : sans mandat, la règle ; avec, ce qu’il couvre et ce qui le fait tomber', () => {
    expect(mandateCommand(dir, ['status', '--hd', 'HD-111111'], ENV, NOW, CMD)).toEqual([0, expect.stringContaining('n\'est pas un go')]);
    setMandate(dir, 'HD-111111', true, NOW);
    const [code, out] = mandateCommand(dir, ['status', '--hd', 'hd-111111'], ENV, NOW + 1, CMD);
    expect(code).toBe(0);
    expect(out).toBe(mandateTerms('HD-111111', CMD));
    for (const w of ['Mandat de Alex sur HD-111111', 'merge', 'production', 'opération de masse', 'clients', 'mandate act --hd HD-111111']) expect(out, w).toContain(w);
    expect(mandateCommand(dir, ['status'], ENV, NOW + 1, CMD)[1]).toContain('HD-111111');
  });
  test('aucune sous-commande ne pose un mandat', () => {
    for (const sub of ['set', 'on', 'give']) expect(mandateCommand(dir, [sub, '--hd', 'HD-111111'], ENV, NOW, CMD)[0], sub).toBe(1);
    expect(loadMandates(dir, NOW)).toEqual({});
  });
  test('act sans mandat : refusé, le geste attend le go', () => {
    expect(mandateCommand(dir, ['act', '--hd', 'HD-111111', '--what', 'merge', '--text', 'PR du champ de page'], ENV, NOW, CMD)).toEqual([1, expect.stringContaining('attend le go de Alex')]);
  });
  test('act sous mandat : noté avec la session, montré à la page ; l’arrêt aussi', () => {
    setMandate(dir, 'HD-111111', true, NOW);
    expect(mandateCommand(dir, ['act', '--hd', 'HD-111111', '--what', 'code', '--text', 'champ  de\npage'], ENV, NOW + 1, CMD)[0]).toBe(0);
    expect(mandateCommand(dir, ['act', '--hd', 'HD-111111', '--what', 'stop', '--text', 'la suite touche un réglage'], ENV, NOW + 2, CMD)[1]).toContain('rends la main');
    expect(summary().mandates!['hd-111111']!.acts).toEqual([
      { at: NOW + 1, what: 'code', text: 'champ de page', sessionId: 'sess-1' },
      { at: NOW + 2, what: 'stop', text: 'la suite touche un réglage', sessionId: 'sess-1' },
    ]);
  });
  test('act : champs obligatoires nommés, geste hors liste refusé', () => {
    setMandate(dir, 'HD-111111', true, NOW);
    const run = (...a: string[]) => mandateCommand(dir, ['act', ...a], ENV, NOW, CMD);
    expect(run('--what', 'code', '--text', 'x')[1]).toContain('--hd');
    expect(run('--hd', 'HD-111111', '--what', 'on', '--text', 'x')[1]).toContain('--what');
    expect(run('--hd', 'HD-111111', '--what', 'code')[1]).toContain('--text');
    expect(mandateCommand(dir, ['act', '--hd', 'HD-111111', '--what', 'code', '--text', 'x'], {}, NOW, CMD)[1]).toContain('--session');
  });
  test('un mandat reposé repart d’un journal vide', () => {
    setMandate(dir, 'HD-111111', true, NOW);
    mandateCommand(dir, ['act', '--hd', 'HD-111111', '--what', 'code', '--text', 'avant'], ENV, NOW + 1, CMD);
    setMandate(dir, 'HD-111111', false, NOW + 2); setMandate(dir, 'HD-111111', true, NOW + 3);
    expect(mandateViews(dir, NOW + 4)[mandateKey('HD-111111')]!.acts).toEqual([]);
  });
});
