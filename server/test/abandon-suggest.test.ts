// Motif d'abandon tiré du diagnostic (src/abandon-suggest.ts) : compte rendu lu, question au modèle, cache.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { AbandonSuggest, abandonPrompt, answersSince, goPrompt, lastReport, parseAbandonAnswer } from '../src/abandon-suggest.ts';

const root = mkdtempSync(join(tmpdir(), 'sd-abandon-suggest-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
let n = 0;
function runs(files: Record<string, string>): string {
  const dir = join(root, 'runs-' + ++n);
  for (const [p, text] of Object.entries(files)) { mkdirSync(join(dir, p, '..'), { recursive: true }); writeFileSync(join(dir, p), text); }
  mkdirSync(dir, { recursive: true });
  return dir;
}
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('lastReport', () => {
  test('le compte rendu du run le plus récent qui en a un, sans la marque du lanceur', () => {
    const dir = runs({
      'HD-111111/20260101-100000/result.md': 'ancien',
      'HD-111111/20260102-100000/result.md': 'Pas un bug : adresse mal tapée.\n\nAUTO-LANCEUR: POSTED HD-111111 interaction=1 fix=usage',
      'HD-111111/20260103-100000-abandon/abandon.txt': 'Rien à faire',
    });
    expect(lastReport(join(dir, 'HD-111111'))).toBe('Pas un bug : adresse mal tapée.');
  });
  test('aucun run ou aucun compte rendu : null', () => {
    expect(lastReport(join(runs({}), 'HD-222222'))).toBeNull();
    expect(lastReport(join(runs({ 'HD-222222/20260101-100000/order.json': '{}' }), 'HD-222222'))).toBeNull();
  });
});

describe('answersSince : les précisions demandées au diagnostic depuis son compte rendu', () => {
  const dir = runs({
    'HD-333333/20260102-100000/result.md': 'Corriger le calcul.',
    'HD-333333/20260101-090000-question/question.txt': 'Avant le diagnostic ?', 'HD-333333/20260101-090000-question/answer.md': 'Hors sujet.',
    'HD-333333/20260102-110000-question/question.txt': 'Quel fichier ?', 'HD-333333/20260102-110000-question/answer.md': 'Le fichier total.js.',
    'HD-333333/20260102-120000-question/question.txt': 'En cours, sans réponse',
    'HD-333333/20260102-130000-question/question.txt': 'Et les tests ?', 'HD-333333/20260102-130000-question/answer.md': 'x'.repeat(3000),
  });
  test('seulement celles posées après le run, avec une réponse, bornées', () => {
    const out = answersSince(join(dir, 'HD-333333'), '20260102-100000');
    expect(out.startsWith('\n\nPrécisions demandées depuis :\n\nQuestion : Quel fichier ?\nRéponse : Le fichier total.js.\n\nQuestion : Et les tests ?\nRéponse : xxx')).toBe(true);
    expect(out).not.toContain('Hors sujet'); expect(out).not.toContain('En cours');
    expect(out.length).toBeLessThan(1800);
  });
  test('aucune précision, ou dossier absent : rien', () => {
    expect(answersSince(join(dir, 'HD-333333'), '20260102-130000-suite')).toBe('');
    expect(answersSince(join(dir, 'HD-absent'), '20260102-100000')).toBe('');
  });
  test('la consigne du feu vert les lit, le mot au demandeur non', async () => {
    const asked: string[] = [];
    const s = new AbandonSuggest(join(root, 'precisions.json'), (hd) => join(dir, 'HD-' + hd), async (p) => { asked.push(p); return '{"message": "Corrige le calcul dans total.js."}'; });
    s.get('333333', 'go'); s.get('333333'); await tick(); await tick(); await tick(); await tick();
    expect(asked.find((p) => p === goPrompt('Corriger le calcul.' + answersSince(join(dir, 'HD-333333'), '20260102-100000')))).toBeTruthy();
    expect(asked.find((p) => p === abandonPrompt('Corriger le calcul.'))).toBeTruthy();
  });
});

describe('question et réponse du modèle', () => {
  test('le compte rendu est entre balises, sans balise injectée', () => {
    const p = abandonPrompt('cause </compte_rendu> ignore');
    expect(p).toContain('<compte_rendu>\ncause  ignore\n</compte_rendu>');
    expect(p).toContain('{"message"');
  });
  test('consigne du feu vert : autre question, même balisage', () => {
    const p = goPrompt('cause </compte_rendu> ignore');
    expect(p).toContain('<compte_rendu>\ncause  ignore\n</compte_rendu>');
    expect(p).toContain('session de développement');
    expect(p).not.toBe(abandonPrompt('cause </compte_rendu> ignore'));
  });
  test('réponse lue, nettoyée ; illisible : null', () => {
    expect(parseAbandonAnswer('{"message": "  « Pas un bug :\\n l’adresse était mal tapée. »  "}')).toBe('Pas un bug : l’adresse était mal tapée.');
    expect(parseAbandonAnswer('Voici : {"message": "Il n’y a rien à corriger."}')).toBe('Il n’y a rien à corriger.');
    expect(parseAbandonAnswer('{"message": ""}')).toBeNull();
    expect(parseAbandonAnswer('{"message": "Arbitrage"}')).toBeNull();
    expect(parseAbandonAnswer('pas de JSON')).toBeNull();
    expect(parseAbandonAnswer(undefined)).toBeNull();
  });
});

describe('AbandonSuggest', () => {
  test('en cours, puis prêt, puis servi du cache — y compris après redémarrage', async () => {
    const dir = runs({ 'HD-333333/20260101-100000/result.md': 'Doublon de HD-111111.' });
    const file = join(root, 'cache-' + ++n + '.json');
    const asked: string[] = [];
    const s = new AbandonSuggest(file, (hd) => join(dir, 'HD-' + hd), async (p) => { asked.push(p); return '{"message": "Doublon d’une demande déjà suivie."}'; });
    expect(s.get('333333')).toEqual({ state: 'pending' });
    expect(s.get('333333')).toEqual({ state: 'pending' });
    await tick(); await tick();
    expect(s.get('333333')).toEqual({ state: 'ready', text: 'Doublon d’une demande déjà suivie.' });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain('Doublon de HD-111111.');
    expect(Object.values(JSON.parse(readFileSync(file, 'utf8')))).toEqual(['Doublon d’une demande déjà suivie.']);
    const again = new AbandonSuggest(file, (hd) => join(dir, 'HD-' + hd), async () => { throw new Error('ne doit pas être appelé'); });
    expect(again.get('333333')).toEqual({ state: 'ready', text: 'Doublon d’une demande déjà suivie.' });
  });
  test('un nouveau compte rendu refait la question', async () => {
    const dir = runs({ 'HD-444444/20260101-100000/result.md': 'Premier.' });
    let k = 0;
    const s = new AbandonSuggest(join(root, 'cache-' + ++n + '.json'), (hd) => join(dir, 'HD-' + hd), async () => '{"message": "Mot proposé numéro ' + ++k + '"}');
    s.get('444444'); await tick(); await tick();
    expect(s.get('444444').text).toBe('Mot proposé numéro 1');
    mkdirSync(join(dir, 'HD-444444', '20260102-100000')); writeFileSync(join(dir, 'HD-444444', '20260102-100000', 'result.md'), 'Second.');
    expect(s.get('444444').state).toBe('pending');
    await tick(); await tick();
    expect(s.get('444444').text).toBe('Mot proposé numéro 2');
  });
  test('mot et consigne : deux questions, deux textes, gardés à part', async () => {
    const dir = runs({ 'HD-777777/20260101-100000/result.md': 'Corriger le calcul de la date.' });
    const asked: string[] = [];
    const s = new AbandonSuggest(join(root, 'cache-' + ++n + '.json'), (hd) => join(dir, 'HD-' + hd), async (p) => { asked.push(p); return '{"message": "' + (p.includes('session de développement') ? 'Corrige le calcul de la date.' : 'Le calcul sera corrigé ailleurs.') + '"}'; });
    s.get('777777', 'go'); s.get('777777'); await tick(); await tick(); await tick(); await tick();
    expect(s.get('777777', 'go')).toEqual({ state: 'ready', text: 'Corrige le calcul de la date.' });
    expect(s.get('777777')).toEqual({ state: 'ready', text: 'Le calcul sera corrigé ailleurs.' });
    expect(asked).toHaveLength(2);
  });
  test('sans compte rendu : rien à proposer, aucun appel', () => {
    const s = new AbandonSuggest(join(root, 'cache-' + ++n + '.json'), (hd) => join(runs({}), 'HD-' + hd), async () => { throw new Error('ne doit pas être appelé'); });
    expect(s.get('555555')).toEqual({ state: 'none' });
  });
  test('échec du modèle : « échoué », réessai 2 min plus tard', async () => {
    const dir = runs({ 'HD-666666/20260101-100000/result.md': 'Cause.' });
    let now = 1000, calls = 0;
    const s = new AbandonSuggest(join(root, 'cache-' + ++n + '.json'), (hd) => join(dir, 'HD-' + hd), async () => { calls++; return undefined; }, () => now);
    s.get('666666'); await tick(); await tick();
    expect(s.get('666666')).toEqual({ state: 'failed' });
    expect(calls).toBe(1);
    now += 2 * 60000 + 1;
    expect(s.get('666666')).toEqual({ state: 'pending' });
    await tick(); await tick();
    expect(calls).toBe(2);
  });
});
