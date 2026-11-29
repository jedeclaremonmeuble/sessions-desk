// Diagnostics du serveur de langage signalés à une session : relevé du transcript (session-diagnostics.ts), réponse
// de /api/indicators (IndicatorReader, avec les écritures de la session) et affichage (diagRows, indicSummary, PURES,
// extraites d'app.js).
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { IndicatorReader } from '../src/indicators.ts';
import { applyDiagLine, diagPath, diagnosticsView, newDiagnostics, scanDiagnostics } from '../src/session-diagnostics.ts';
import { pageSource } from './page-source.ts';

const dir = mkdtempSync(join(tmpdir(), 'sd-diagnostics-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const AT = '2026-11-20T09:00:00.000Z', T0 = Date.parse(AT), LATER = '2026-11-20T09:10:00.000Z';
const d = (severity: string, message: string, line = 0, code: unknown = 'X1') => ({ message, severity, range: { start: { line, character: 0 }, end: { line, character: 5 } }, source: 'lsp', code });
const report = (files: { uri: string; diagnostics: object[] }[], at = AT, over: object = {}): string => JSON.stringify({ parentUuid: 'x', isSidechain: false, attachment: { type: 'diagnostics', files, isNew: true }, type: 'attachment', uuid: 'u', timestamp: at,
  rendered: [{ content: 'le même texte, rendu au modèle' }], ...over }) + '\n';
const said = (text: string): string => JSON.stringify({ parentUuid: 'x', isSidechain: false, type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } }) + '\n';
const wrote = (path: string, at: string): string => `{"parentUuid":"x","isSidechain":false,"type":"user","timestamp":"${at}","toolUseResult":{"type":"update","filePath":${JSON.stringify(path)},"oldString":"a","newString":"b"}}\n`;
const scan = (text: string) => { const acc = newDiagnostics(); scanDiagnostics(Buffer.from(text), 0, acc); return acc; };
const never = (): null => null;

describe('chemin d’un fichier signalé', () => {
  test('chemin tel quel, ou adresse file:// ramenée au chemin', () => {
    expect(diagPath('C:\\code\\a.cs')).toBe('C:\\code\\a.cs');
    expect(diagPath('file:///C:/code/mon%20dossier/a.cs')).toBe('C:\\code\\mon dossier\\a.cs');
    expect(diagPath('file:///home/alex/a.ts')).toBe('/home/alex/a.ts');
    for (const v of [null, '', 12]) expect(diagPath(v)).toBe('');
  });
});

describe('relevé du transcript', () => {
  test('par fichier : erreurs, avertissements, les premiers messages (erreurs d’abord) ; les indications ne comptent pas', () => {
    const acc = scan(report([{ uri: 'C:\\code\\a.cs', diagnostics: [d('Hint', 'using inutile', 3), d('Warning', 'variable inutilisée', 11, 'CS0168'), d('Error', 'type introuvable', 1, 'CS0234'), d('Error', 'point-virgule attendu', 20, 1002)] }]));
    expect(diagnosticsView(acc, never)).toEqual({ errors: 2, warnings: 1, filesHidden: 0, files: [{ path: 'C:\\code\\a.cs', at: T0, errors: 2, warnings: 1, stale: false,
      first: [{ line: 2, message: 'type introuvable', code: 'CS0234', error: true }, { line: 21, message: 'point-virgule attendu', code: '1002', error: true }, { line: 12, message: 'variable inutilisée', code: 'CS0168', error: false }] }] });
  });
  test('un fichier re-signalé : son dernier signalement remplace l’ancien ; que des indications : il sort du relevé', () => {
    const acc = scan(report([{ uri: 'C:\\code\\a.cs', diagnostics: [d('Error', 'un'), d('Error', 'deux')] }, { uri: 'C:\\code\\b.cs', diagnostics: [d('Error', 'trois')] }])
      + report([{ uri: 'c:\\Code\\A.cs', diagnostics: [d('Error', 'un')] }], LATER) + report([{ uri: 'C:\\code\\b.cs', diagnostics: [d('Hint', 'rien de grave')] }], LATER));
    expect(diagnosticsView(acc, never)).toMatchObject({ errors: 1, warnings: 0, files: [{ path: 'c:\\Code\\A.cs', at: Date.parse(LATER), errors: 1 }] });
  });
  test('fichier écrit par la session après son signalement : peut-être corrigé, hors du total, rangé après les autres', () => {
    const acc = scan(report([{ uri: 'a.ts', diagnostics: [d('Error', 'un')] }, { uri: 'b.ts', diagnostics: [d('Error', 'deux'), d('Warning', 'trois')] }]));
    const v = diagnosticsView(acc, (p) => ({ 'a.ts': T0 + 60_000, 'b.ts': T0 - 60_000 } as Record<string, number>)[p] ?? null)!;
    expect(v).toMatchObject({ errors: 1, warnings: 1 });
    expect(v.files.map((f) => [f.path, f.stale])).toEqual([['b.ts', false], ['a.ts', true]]);
  });
  test('aucun signalement, texte cité, sous-agent, ligne illisible : rien', () => {
    expect(diagnosticsView(scan(said('bonjour')), never)).toBeNull();
    expect(diagnosticsView(scan(said(report([{ uri: 'a.ts', diagnostics: [d('Error', 'un')] }]))), never)).toBeNull();
    expect(diagnosticsView(scan(report([{ uri: 'a.ts', diagnostics: [d('Error', 'un')] }], AT, { isSidechain: true })), never)).toBeNull();
    const acc = newDiagnostics();
    applyDiagLine('{"attachment":{"type":"diagnostics"', acc);
    applyDiagLine(JSON.stringify({ attachment: { type: 'diagnostics', files: [null, { uri: '', diagnostics: [d('Error', 'x')] }, { uri: 'a.ts', diagnostics: 'x' }, { uri: 'b.ts', diagnostics: [null, { severity: 12 }] }] } }), acc);
    expect(acc.files.size).toBe(0);
  });
  test('au-delà de huit fichiers : les plus récents, les autres comptés ; ligne coupée : relue', () => {
    const many = scan(Array.from({ length: 10 }, (_, i) => report([{ uri: `f${i}.ts`, diagnostics: [d('Error', 'x')] }])).join(''));
    const v = diagnosticsView(many, never)!;
    expect(v).toMatchObject({ errors: 10, filesHidden: 2 });
    expect(v.files[0]!.path).toBe('f9.ts');
    const whole = Buffer.from(report([{ uri: 'a.ts', diagnostics: [d('Error', 'un')] }]) + report([{ uri: 'b.ts', diagnostics: [d('Warning', 'deux')] }]) + said('fin'));
    for (const cutAt of [90, 400]) {
      const acc = newDiagnostics(), next = scanDiagnostics(whole.subarray(0, cutAt), 0, acc);
      scanDiagnostics(whole.subarray(next), next, acc);
      expect(diagnosticsView(acc, never), `coupe à ${cutAt}`).toMatchObject({ errors: 1, warnings: 1 });
    }
  });
});

describe('/api/indicators', () => {
  const SID = '0a1b2c3d-0000-4000-8000-000000000006', file = join(dir, SID + '.jsonl');
  test('absent sans signalement ; une écriture de la session après le signalement le sort du total', async () => {
    writeFileSync(file, said('a'));
    const r = new IndicatorReader();
    expect(await r.read(SID, file)).not.toHaveProperty('diagnostics');
    appendFileSync(file, report([{ uri: 'C:\\code\\a.cs', diagnostics: [d('Error', 'un')] }, { uri: 'C:\\code\\b.cs', diagnostics: [d('Error', 'deux')] }]));
    expect((await r.read(SID, file)).diagnostics).toMatchObject({ errors: 2 });
    appendFileSync(file, wrote('c:\\code\\A.cs', LATER));
    const v = (await r.read(SID, file)).diagnostics!;
    expect(v.errors).toBe(1);
    expect(v.files.map((f) => [f.path, f.stale])).toEqual([['C:\\code\\b.cs', false], ['C:\\code\\a.cs', true]]);
  });
});

describe('page', () => {
  const js = pageSource().replace(/\r\n/g, '\n');
  const cut = (name: string): string => { const m = new RegExp(`\\nfunction ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js); if (!m) throw new Error(`${name} introuvable dans la page`); return m[0]; };
  const names = ['indicDur', 'agentState', 'diagRows', 'indicSummary'];
  const page = new Function(names.map(cut).join('\n') + `\nreturn { ${names.join(', ')} };`)() as Record<string, (...a: any[]) => any>;
  const ind = (o: object = {}) => ({ workedMs: 60_000, turns: 1, longestMs: 60_000, agents: [], agentsHidden: 0, ...o });
  const D = { errors: 2, warnings: 1, filesHidden: 3, files: [
    { path: 'C:\\code\\Dal\\Client.cs', at: null, errors: 2, warnings: 1, stale: false, first: [{ line: 2, message: 'type introuvable', code: 'CS0234', error: true }, { line: 12, message: 'variable inutilisée', code: '', error: false }] },
    { path: '/home/alex/b.ts', at: null, errors: 0, warnings: 1, stale: false, first: [{ line: null, message: 'import inutile', code: '', error: false }] },
    { path: 'c.ts', at: null, errors: 1, warnings: 0, stale: true, first: [] }] };

  test('résumé : les erreurs encore debout ; des avertissements seuls ne s’y disent pas', () => {
    expect(page.indicSummary!(ind({ diagnostics: D }), 0, true)).toBe('⏱ 1 min de travail · 1 tour · 🩺 2 erreurs signalées');
    expect(page.indicSummary!(ind({ diagnostics: { ...D, errors: 1 } }), 0, true)).toContain('🩺 1 erreur signalée');
    expect(page.indicSummary!(ind({ diagnostics: { ...D, errors: 0 } }), 0, true)).not.toContain('🩺');
  });
  test('lignes : un fichier par ligne, son premier message ; modifié depuis : peut-être corrigé', () => {
    const rows = page.diagRows!(D);
    expect(rows.map((r: { text: string }) => r.text)).toEqual([
      '🩺 Client.cs — 2 erreurs, 1 avertissement · l. 2 : type introuvable (CS0234)',
      '🩺 b.ts — 1 avertissement · import inutile',
      '🩺 c.ts — 1 erreur — modifié depuis, peut-être corrigé',
      '… et 3 autre(s) fichier(s) signalé(s)']);
    expect(rows.map((r: { bad: boolean }) => r.bad)).toEqual([true, false, false, false]);
    expect(rows[0].tip).toBe('C:\\code\\Dal\\Client.cs\nl. 2 : type introuvable (CS0234)\nl. 12 : variable inutilisée');
    expect(rows[2].tip).toContain('n’est pas re-signalé');
  });
  test('pas de relevé : rien', () => {
    expect(page.diagRows!(null)).toEqual([]);
    expect(page.diagRows!({})).toEqual([]);
  });
});
