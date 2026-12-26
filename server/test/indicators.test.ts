// Indicateurs d'une session : lecture côté serveur (indicators.ts : durées de tour du transcript, sous-agents du
// dossier voisin, relecture à partir de l'octet déjà lu) et affichage (fonctions pures d'app.js, exécutées seules).
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { agentRun, lastTool, lastTools, useWeight, citedNames, IndicatorReader, MAX_FILES, MAX_RECAPS, mergeOutputs, newCited, newOuts, newRecaps, resolveCited, scanCited, scanOutputs, scanRecaps, scanTurns, type TurnScan } from '../src/indicators.ts';
import { PAGE_DIR } from './helpers.ts';
import { pageSource } from './page-source.ts';

const dir = mkdtempSync(join(tmpdir(), 'sd-indicateurs-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const SID = '0a1b2c3d-0000-4000-8000-000000000001';
const turn = (ms: number): string => `{"parentUuid":"x","isSidechain":false,"type":"system","subtype":"turn_duration","durationMs":${ms},"messageCount":4,"timestamp":"2026-11-20T09:00:00.000Z"}\n`;
const said = (text: string): string => JSON.stringify({ parentUuid: 'x', isSidechain: false, type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } }) + '\n';
const fresh = (): TurnScan => ({ offset: 0, workedMs: 0, turns: 0, longestMs: 0 });

describe('durées de tour', () => {
  test('somme, nombre et plus long tour', () => {
    const acc = fresh(), buf = Buffer.from(said('bonjour') + turn(34_932) + said('suite') + turn(408_809));
    const next = scanTurns(buf, 0, acc);
    expect(next).toBeLessThanOrEqual(buf.length);           // la fin est relue : un début de ligne peut s'y trouver
    expect(next).toBeGreaterThan(buf.length - 60);
    expect(acc).toMatchObject({ workedMs: 443_741, turns: 2, longestMs: 408_809 });
  });
  test('la même ligne citée dans un message (guillemets échappés) ne compte pas', () => {
    const acc = fresh();
    scanTurns(Buffer.from(said(turn(999_000)) + turn(1000)), 0, acc);
    expect(acc).toMatchObject({ workedMs: 1000, turns: 1 });
  });
  test('tampon coupé au milieu d\'une ligne : rien de perdu, rien de compté deux fois', () => {
    const whole = Buffer.from(said('a') + turn(12_345) + said('b') + turn(678) + said('c'));
    for (let cutAt = 1; cutAt < whole.length; cutAt++) {
      const acc = fresh();
      const next = scanTurns(whole.subarray(0, cutAt), 0, acc);
      expect(next).toBeLessThanOrEqual(cutAt);
      scanTurns(whole.subarray(next), next, acc);
      expect(acc, `coupe à ${cutAt}`).toMatchObject({ workedMs: 13_023, turns: 2, longestMs: 12_345 });
    }
  });
});

// Résultat d'un outil, tel que Claude Code l'écrit : l'heure précède `toolUseResult`.
const result = (at: string, toolUseResult: Record<string, unknown>, content = 'ok'): string => JSON.stringify({ parentUuid: 'x', isSidechain: false, type: 'user',
  message: { role: 'user', content: [{ tool_use_id: 'toolu_01A', type: 'tool_result', content }] }, uuid: 'u', timestamp: at, toolUseResult, sessionId: SID }) + '\n';
const edited = (at: string, filePath: string): string => result(at, { filePath, oldString: 'a', newString: 'b', originalFile: null, structuredPatch: [], userModified: false, replaceAll: false });
const written = (at: string, filePath: string, type = 'create'): string => result(at, { type, filePath, content: 'x', structuredPatch: [], originalFile: null });
const opened = (at: string, number: number, action = 'created'): string => { const url = `https://github.com/acme/shop/pull/${number}`; return result(at, { stdout: url, stderr: '', interrupted: false, gitOperation: { pr: { number, url, action } } }, url); };
const APP = 'C:\\work\\shop\\src\\app.ts', NOTE = 'C:\\work\\shop\\docs\\note.md';
const T1 = '2026-11-20T09:00:00.000Z', T2 = '2026-11-20T09:05:00.000Z', T3 = '2026-11-20T09:10:00.000Z';

describe('fichiers et livrables', () => {
  const scan = (text: string) => { const acc = newOuts(); scanOutputs(Buffer.from(text), 0, acc, true); return mergeOutputs([acc]); };

  test('fichier créé puis modifié : une ligne, le nombre d\'écritures et la dernière heure', () => {
    const other = NOTE.toUpperCase().replace('C:', 'c:');   // même fichier, autre casse
    expect(scan(written(T1, NOTE) + said('ok') + edited(T2, APP) + edited(T3, other))).toEqual({
      files: [{ path: other, created: true, edits: 2, at: Date.parse(T3) }, { path: APP, created: false, edits: 1, at: Date.parse(T2) }],
      filesHidden: 0, prs: [],
    });
  });
  test('Write sur un fichier existant : modifié, pas créé', () => {
    expect(scan(written(T1, APP, 'update')).files).toEqual([{ path: APP, created: false, edits: 1, at: Date.parse(T1) }]);
  });
  test('pull request créée : une fois, même relevée deux fois ; les autres opérations git ne comptent pas', () => {
    expect(scan(opened(T1, 128) + opened(T2, 128) + opened(T3, 131, 'merged')).prs).toEqual([{ number: 128, url: 'https://github.com/acme/shop/pull/128', at: Date.parse(T1) }]);
  });
  test('ni un fichier lu, ni le même texte cité dans un message, ni un autre résultat', () => {
    expect(scan(result(T1, { type: 'text', file: { filePath: APP, content: 'x', numLines: 1 } }) + said(edited(T1, APP) + opened(T1, 5)) + result(T2, { stdout: 'ok', stderr: '' })
      + result(T2, { filePath: APP })))
      .toEqual({ files: [], filesHidden: 0, prs: [] });
  });
  test('tampon coupé n\'importe où : rien de perdu, rien de compté deux fois', () => {
    const whole = Buffer.from(said('a') + written(T1, NOTE) + edited(T2, APP) + opened(T2, 128) + edited(T3, APP) + said('b'));
    for (let cutAt = 1; cutAt < whole.length; cutAt += 7) {
      const acc = newOuts();
      const next = scanOutputs(whole.subarray(0, cutAt), 0, acc);
      expect(next).toBeLessThanOrEqual(cutAt);
      scanOutputs(whole.subarray(next), next, acc, true);
      const got = mergeOutputs([acc]);
      expect(got.files, `coupe à ${cutAt}`).toEqual([{ path: APP, created: false, edits: 2, at: Date.parse(T3) }, { path: NOTE, created: true, edits: 1, at: Date.parse(T1) }]);
      expect(got.prs.map((p) => p.number)).toEqual([128]);
    }
  });
  test('pull requests : les plus récentes en premier, puis par numéro décroissant', () => {
    const u = (n: number) => `https://github.com/acme/shop/pull/${n}`, prs = new Map([
      [u(10), { number: 10, url: u(10), at: 300 }], [u(12), { number: 12, url: u(12), at: 100 }],
      [u(11), { number: 11, url: u(11), at: 300 }], [u(9), { number: 9, url: u(9), at: null }]]);
    expect(mergeOutputs([{ files: new Map(), prs }]).prs.map((p) => p.number)).toEqual([11, 10, 12, 9]);
  });
  test('au-delà de la limite, les plus anciens sont seulement comptés', () => {
    const acc = newOuts();
    scanOutputs(Buffer.from(Array.from({ length: MAX_FILES + 3 }, (_, i) => edited(new Date(Date.parse(T1) + i * 1000).toISOString(), `C:\\work\\shop\\f${i}.ts`)).join('')), 0, acc, true);
    // Sans plafond (lieux de la relecture) : tous.
    expect([mergeOutputs([acc], Infinity).files.length, mergeOutputs([acc], Infinity).filesHidden]).toEqual([MAX_FILES + 3, 0]);
    const got = mergeOutputs([acc]);
    expect([got.files.length, got.filesHidden, got.files[0]!.path]).toEqual([MAX_FILES, 3, `C:\\work\\shop\\f${MAX_FILES + 2}.ts`]);
  });
});

describe('fichiers cités', () => {
  // Message de Claude tel que Claude Code l'écrit : le rôle avant le texte, l'heure à la fin de la ligne.
  const claude = (at: string, ...texts: string[]): string => JSON.stringify({ parentUuid: 'x', isSidechain: false,
    message: { model: 'claude-opus-5-5', id: 'msg_1', type: 'message', role: 'assistant', content: texts.map((text) => ({ type: 'text', text })) }, type: 'assistant', uuid: 'u', timestamp: at, sessionId: SID }) + '\n';
  const typed = (text: string): string => JSON.stringify({ parentUuid: null, type: 'user', message: { role: 'user', content: [{ type: 'text', text }] }, timestamp: T1 }) + '\n';
  const scan = (text: string) => { const acc = newCited(); scanCited(Buffer.from(text), 0, acc, true); return [...acc.cited.values()]; };

  test('noms entre accents graves qui ressemblent à un fichier, hors blocs de code', () => {
    expect(citedNames('Voir `docs/note.md` et `C:\\work\\shop\\export 2.csv`, pas `npm test`, `foo()`, `https://example.com/a.js` ni `docs/note.md`.\n```sh\ncat `x.txt`\n```'))
      .toEqual(['docs/note.md', 'C:\\work\\shop\\export 2.csv']);
  });
  test('messages de Claude seulement, le plus récent en dernier, avec l\'heure du message', () => {
    expect(scan(typed('lis `brief.md`') + claude(T1, 'Écrit dans `docs/note.md`.', 'Voir aussi `src/app.ts`.') + result(T2, { stdout: '`out.log`' }, '`out.log`') + claude(T3, 'Relu : `docs/note.md`, chemin `C:\\work\\a.txt`.')))
      .toEqual([{ name: 'src/app.ts', path: null, at: Date.parse(T1) }, { name: 'docs/note.md', path: null, at: Date.parse(T3) }, { name: 'C:\\work\\a.txt', path: null, at: Date.parse(T3) }]);
  });
  test('tampon coupé n\'importe où : rien de perdu', () => {
    const whole = Buffer.from(said('a') + claude(T1, 'Voir `docs/note.md`.', 'Et `src/app.ts`.') + claude(T2, 'Puis `export.csv`.'));
    for (let cutAt = 1; cutAt < whole.length; cutAt += 5) {
      const acc = newCited();
      const next = scanCited(whole.subarray(0, cutAt), 0, acc);
      expect(next).toBeLessThanOrEqual(cutAt);
      scanCited(whole.subarray(next), next, acc, true);
      expect([...acc.cited.keys()], `coupe à ${cutAt}`).toEqual(['docs/note.md', 'src/app.ts', 'export.csv']);
    }
  });
  test('ne restent que les fichiers trouvés, pas ceux que la session a écrits, un nom par fichier', () => {
    const found: Record<string, string> = { 'docs/note.md': NOTE, 'note.md': NOTE, 'src/app.ts': APP, 'export.csv': 'C:\\work\\shop\\export.csv' };
    const cands = ['export.csv', 'absent.txt', 'src/app.ts', 'docs/note.md', 'note.md'].map((name) => ({ name, path: null, at: Date.parse(T1) }));
    expect(resolveCited(cands, [{ path: APP.toUpperCase().replace('C:', 'c:'), created: false, edits: 1, at: null }], (n) => found[n] ?? null))
      .toEqual([{ name: 'export.csv', path: 'C:\\work\\shop\\export.csv', at: Date.parse(T1) }, { name: 'docs/note.md', path: NOTE, at: Date.parse(T1) }]);
    expect(resolveCited(cands, [], (n) => found[n] ?? null, 1)).toHaveLength(1);
  });
});

describe('résumés de la session', () => {
  // Ligne telle que Claude Code l'écrit : le texte, puis l'heure.
  const recap = (at: string, content: string): string => JSON.stringify({ parentUuid: 'x', isSidechain: false, type: 'system', subtype: 'away_summary', content, timestamp: at, uuid: 'u', isMeta: false, sessionId: SID }) + '\n';
  const scan = (text: string) => { const acc = newRecaps(); scanRecaps(Buffer.from(text), 0, acc, true); return acc; };

  test('texte et heure, le plus récent en dernier, sans la mention des réglages', () => {
    expect(scan(said('a') + recap(T1, 'Objectif : corriger l\'export « ventes ».\nProchaine étape : ton go. (turn off recaps in /config)') + turn(1000) + recap(T2, 'La PR #128 est mergée.')).recaps)
      .toEqual([{ text: 'Objectif : corriger l\'export « ventes ».\nProchaine étape : ton go.', at: Date.parse(T1) }, { text: 'La PR #128 est mergée.', at: Date.parse(T2) }]);
  });
  test('la même ligne citée dans un message ne compte pas, un texte vide non plus', () => {
    expect(scan(said(recap(T1, 'cité')) + recap(T2, '  ') + recap(T3, 'vrai')).recaps).toEqual([{ text: 'vrai', at: Date.parse(T3) }]);
  });
  test('tampon coupé n\'importe où : rien de perdu, rien en double', () => {
    const whole = Buffer.from(said('a') + recap(T1, 'premier "cité"') + said('b') + recap(T2, 'second'));
    for (let cutAt = 1; cutAt < whole.length; cutAt += 3) {
      const acc = newRecaps();
      const next = scanRecaps(whole.subarray(0, cutAt), 0, acc);
      expect(next).toBeLessThanOrEqual(cutAt);
      scanRecaps(whole.subarray(next), next, acc, true);
      expect(acc.recaps.map((r) => r.text), `coupe à ${cutAt}`).toEqual(['premier "cité"', 'second']);
    }
  });
  // Un résumé demandé par « /recap » : la sortie d'une commande locale, telle que Claude Code l'écrit.
  const local = (at: string, command: string, out: string): string => JSON.stringify({ parentUuid: 'x', isSidechain: false, type: 'system', subtype: 'local_command',
    content: `<local-command-stdout>${out}</local-command-stdout>`, level: 'info', timestamp: at, uuid: 'u', isMeta: false, commandRun: { command, args: '' }, sessionId: SID }) + '\n';
  test('un résumé demandé (/recap) compte, à sa place parmi les autres ; la sortie d\'une autre commande non', () => {
    expect(scan(recap(T1, 'au retour') + local(T2, 'recap', 'Objectif : livrer "l\'export".\nProchaine action : ton go.') + local(T3, 'cost', 'Total : 3 $') + recap(T3, 'dernier')).recaps)
      .toEqual([{ text: 'au retour', at: Date.parse(T1) }, { text: 'Objectif : livrer "l\'export".\nProchaine action : ton go.', at: Date.parse(T2) }, { text: 'dernier', at: Date.parse(T3) }]);
  });
  test('un résumé demandé cité dans un message ne compte pas, une sortie vide non plus', () => {
    expect(scan(said(local(T1, 'recap', 'cité')) + local(T2, 'recap', ' ') + local(T3, 'recap', 'vrai')).recaps).toEqual([{ text: 'vrai', at: Date.parse(T3) }]);
  });
  test('résumé demandé, tampon coupé n\'importe où : rien de perdu, rien en double', () => {
    const whole = Buffer.from(local(T1, 'recap', 'premier') + said('b') + recap(T2, 'second') + local(T3, 'recap', 'troisième'));
    for (let cutAt = 1; cutAt < whole.length; cutAt += 3) {
      const acc = newRecaps();
      const next = scanRecaps(whole.subarray(0, cutAt), 0, acc);
      scanRecaps(whole.subarray(next), next, acc, true);
      expect(acc.recaps.map((r) => r.text), `coupe à ${cutAt}`).toEqual(['premier', 'second', 'troisième']);
    }
  });
  test('au-delà de la limite, les plus anciens sont seulement comptés', () => {
    const acc = scan(Array.from({ length: MAX_RECAPS + 3 }, (_, i) => recap(T1, 'résumé ' + i)).join(''));
    expect(acc.recaps).toHaveLength(MAX_RECAPS); expect(acc.dropped).toBe(3);
    expect(acc.recaps[0]!.text).toBe('résumé 3'); expect(acc.recaps.at(-1)!.text).toBe('résumé ' + (MAX_RECAPS + 2));
  });
  test('lecture d\'une session : du plus récent au plus ancien, seule la suite est relue', async () => {
    const f = join(dir, 'recaps.jsonl'), r = new IndicatorReader();
    writeFileSync(f, said('a') + recap(T1, 'un'));
    expect((await r.read(SID, f)).recaps).toEqual([{ text: 'un', at: Date.parse(T1) }]);
    appendFileSync(f, turn(500) + recap(T2, 'deux'));
    expect(await r.read(SID, f)).toMatchObject({ recaps: [{ text: 'deux' }, { text: 'un' }], recapsHidden: 0 });
    expect((await r.read(SID, f)).recaps).toHaveLength(2);
  });
});

describe('un sous-agent', () => {
  const line = (o: Record<string, unknown>): string => JSON.stringify({ parentUuid: 'p', isSidechain: true, agentId: 'a1', ...o }) + '\n';
  const use = (id: string, usage: Record<string, number>): string => line({
    timestamp: '2026-11-20T09:01:04.000Z', type: 'assistant',
    message: { model: 'claude-haiku-5-5', role: 'assistant', content: [{ type: 'tool_use', id, name: 'Read', input: {} }], usage },
  });
  const text = line({ timestamp: '2026-11-20T09:00:00.000Z', type: 'user', message: { role: 'user', content: 'cherche' } })
    + use('toolu_01A', { input_tokens: 2, cache_creation_input_tokens: 100, cache_read_input_tokens: 0, output_tokens: 10 })
    + use('toolu_01A', { input_tokens: 2, cache_creation_input_tokens: 100, cache_read_input_tokens: 0, output_tokens: 10 })   // même message, écrit par bloc
    + use('toolu_01B', { input_tokens: 2, cache_creation_input_tokens: 20_777, cache_read_input_tokens: 66_465, output_tokens: 3756 });

  test('type, description et fin viennent du .meta.json ; durée, outils et tokens du transcript', () => {
    expect(agentRun('a1', text, { agentType: 'Explore', description: 'Chercher les appels', requestShape: 'background', spawnDepth: 2, finished: true })).toEqual({
      id: 'a1', type: 'Explore', description: 'Chercher les appels', model: 'claude-haiku-5-5', background: true, finished: true, depth: 2,
      startedAt: Date.parse('2026-11-20T09:00:00.000Z'), lastAt: Date.parse('2026-11-20T09:01:04.000Z'), tools: 2, tokens: 91_000, doing: null,
      toolUseId: null, steps: ['Read', 'Read'], files: [], filesHidden: 0, share: null,
    });
    expect(agentRun('a1', text, { toolUseId: 'toolu_01Z' }).toolUseId).toBe('toolu_01Z');
  });
  test('ce qu\'il fait : son dernier appel d\'outil, tant que sa fin n\'est pas notée', () => {
    const call = (name: string, input: unknown): string => line({ timestamp: '2026-11-20T09:02:00.000Z', type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'je lis' }, { type: 'tool_use', id: 'toolu_01C', name, input }] } });
    const read = call('Read', { file_path: 'C:\\work\\shop\\src\\app.ts' });
    expect(agentRun('a1', text, null).doing).toBe('Read');                                  // outil sans rien à citer
    expect(agentRun('a1', text + read, null).doing).toBe('Read src/app.ts');
    expect(agentRun('a1', text + read, { finished: true }).doing).toBeNull();
    expect(lastTool(text + call('Bash', { command: 'npm test\nnpm run lint', description: 'Lancer les tests' }))).toBe('Bash Lancer les tests');
    expect(lastTool(text + call('Bash', { command: 'npm test\nnpm run lint' }))).toBe('Bash npm test');
    expect(lastTool(text + call('Grep', { pattern: 'x'.repeat(300) }))).toBe('Grep ' + 'x'.repeat(100) + '…');
    // Le même texte cité dans un message ne compte pas ; une ligne illisible non plus.
    expect(lastTool(line({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: '{"type":"tool_use","name":"Bash"}' }] } }))).toBeNull();
    expect(lastTool('{"type":"tool_use" coupé')).toBeNull();
    expect(lastTool('')).toBeNull();
  });
  test('ses dernières étapes : les trois derniers appels, du plus ancien au plus récent, chacun une fois', () => {
    const call = (id: string, name: string, input: unknown, more: unknown[] = []): string => line({ timestamp: '2026-11-20T09:02:00.000Z', type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }, ...more] } });
    const t = call('t1', 'Read', { file_path: 'C:\\work\\a.ts' }) + call('t2', 'Grep', { pattern: 'foo' }) + call('t2', 'Grep', { pattern: 'foo' })
      + call('t3', 'Bash', { command: 'npm test' }, [{ type: 'tool_use', id: 't4', name: 'Edit', input: { file_path: '/w/src/b.ts' } }]);
    expect(lastTools(t, 3)).toEqual(['Grep foo', 'Bash npm test', 'Edit src/b.ts']);
    expect(lastTools(t, 10)).toEqual(['Read work/a.ts', 'Grep foo', 'Bash npm test', 'Edit src/b.ts']);
    expect(lastTools('', 3)).toEqual([]);
    expect(lastTools('{"type":"tool_use" coupé', 3)).toEqual([]);
  });
  test('sans .meta.json, ou illisible : le transcript seul', () => {
    for (const meta of [null, 'x', [], { agentType: 3, spawnDepth: 'a' }])
      expect(agentRun('a1', text, meta)).toMatchObject({ type: null, description: null, background: false, finished: false, depth: 1, tools: 2 });
    expect(agentRun('a1', '', null)).toMatchObject({ startedAt: null, lastAt: null, tools: 0, tokens: null, model: null });
  });
  test('le modèle demandé au lancement l\'emporte', () => {
    expect(agentRun('a1', text, { model: 'claude-opus-5-5' }).model).toBe('claude-opus-5-5');
  });
});

const round = (x: number): number => Math.round(x * 10000) / 10000;
const mc = (match: string, cost: number) => ({ match, label: match, cost, note: '', offer: false });
describe('lecture d\'une session', () => {
  const file = join(dir, SID + '.jsonl'), sub = join(dir, SID, 'subagents');
  const agentText = (at: string): string => `{"parentUuid":null,"isSidechain":true,"agentId":"a","timestamp":"${at}","type":"user","message":{"role":"user","content":"x"}}\n`;

  test('sans sous-agent, puis le transcript grandit : seule la suite est relue', async () => {
    writeFileSync(file, said('a') + turn(1000));
    const r = new IndicatorReader();
    expect(await r.read(SID, file)).toEqual({ workedMs: 1000, turns: 1, longestMs: 1000, agents: [], agentsHidden: 0, files: [], filesHidden: 0, prs: [], cited: [], recaps: [], recapsHidden: 0 });
    appendFileSync(file, said('b') + turn(2500));
    expect(await r.read(SID, file)).toMatchObject({ workedMs: 3500, turns: 2, longestMs: 2500 });
    expect(await r.read(SID, file)).toMatchObject({ workedMs: 3500, turns: 2 });
  });
  test('transcript réécrit plus court : recompté depuis le début', async () => {
    const r = new IndicatorReader();
    writeFileSync(file, said('long message '.repeat(50)) + turn(1000) + turn(2000));
    expect(await r.read(SID, file)).toMatchObject({ workedMs: 3000, turns: 2 });
    writeFileSync(file, turn(700));
    expect(await r.read(SID, file)).toMatchObject({ workedMs: 700, turns: 1 });
  });
  test('sous-agents : dans l\'ordre de lancement, relus quand leur fichier change', async () => {
    mkdirSync(sub, { recursive: true });
    writeFileSync(join(sub, 'agent-b2.jsonl'), agentText('2026-11-20T10:00:00.000Z'));
    writeFileSync(join(sub, 'agent-b2.meta.json'), JSON.stringify({ agentType: 'general-purpose', description: 'Second', requestShape: 'foreground' }));
    writeFileSync(join(sub, 'agent-a1.jsonl'), agentText('2026-11-20T09:00:00.000Z'));
    writeFileSync(join(sub, 'agent-a1.meta.json'), JSON.stringify({ agentType: 'Explore', description: 'Premier', finished: true }));
    writeFileSync(join(sub, 'agent-a1.forked-skill.json'), '{}');
    writeFileSync(join(sub, 'notes.txt'), 'x');
    const r = new IndicatorReader();
    const one = await r.read(SID, file);
    expect(one.agents.map((a) => [a.id, a.type, a.description, a.finished])).toEqual([['a1', 'Explore', 'Premier', true], ['b2', 'general-purpose', 'Second', false]]);
    writeFileSync(join(sub, 'agent-b2.meta.json'), JSON.stringify({ agentType: 'general-purpose', description: 'Second', finished: true }));
    appendFileSync(join(sub, 'agent-b2.jsonl'), agentText('2026-11-20T10:05:00.000Z'));
    const two = await r.read(SID, file);
    expect(two.agents[1]).toMatchObject({ id: 'b2', finished: true, lastAt: Date.parse('2026-11-20T10:05:00.000Z') });
    expect(two.agents[0]).toBe(one.agents[0]);              // inchangé : pas relu
  });
  test('fichiers de la session et de ses sous-agents réunis ; seule la suite du transcript est relue', async () => {
    const r = new IndicatorReader();
    writeFileSync(file, said('a') + written(T1, NOTE) + edited(T2, APP));
    appendFileSync(join(sub, 'agent-a1.jsonl'), edited(T3, APP) + opened(T3, 128));
    expect(await r.read(SID, file)).toMatchObject({ files: [{ path: APP, created: false, edits: 2, at: Date.parse(T3) }, { path: NOTE, created: true, edits: 1, at: Date.parse(T1) }], filesHidden: 0, prs: [{ number: 128 }] });
    appendFileSync(file, edited('2026-11-20T09:20:00.000Z', NOTE));
    const two = await r.read(SID, file);
    expect(two.files.map((x) => [x.path, x.edits])).toEqual([[NOTE, 2], [APP, 2]]);
    // `written` : les mêmes fichiers, sans le plafond de la page, par la même lecture.
    expect((await r.written(SID, file)).map((x) => [x.path, x.edits])).toEqual([[NOTE, 2], [APP, 2]]);
    expect((await r.read(SID, file)).files).toEqual(two.files);
  });
  test('chaque sous-agent : ses fichiers écrits, et sa part des tokens de la session pondérés par sorte et par modèle', async () => {
    const reply = (id: string, model: string, usage: Record<string, number>, side = false): string => JSON.stringify({ parentUuid: 'p', ...(side ? { isSidechain: true } : {}), type: 'assistant', timestamp: T1,
      message: { id, model, role: 'assistant', content: [{ type: 'text', text: 'ok' }], usage } }) + '\n';
    const d2 = join(dir, 'parts'), f2 = join(d2, SID + '.jsonl'), s2 = join(d2, SID, 'subagents');
    mkdirSync(s2, { recursive: true });
    // La session : 1000 tokens d'entrée sur opus (coût relatif 5) = 5000 ; puis la même réponse réécrite (même id) : comptée une fois.
    writeFileSync(f2, reply('m1', 'claude-opus-5-5', { input_tokens: 1000 }) + reply('m1', 'claude-opus-5-5', { input_tokens: 1000 }));
    // Un sous-agent : 1000 tokens de sortie sur haiku (coût relatif 1, sortie ×5) = 5000 ; il écrit deux fichiers.
    writeFileSync(join(s2, 'agent-c3.jsonl'), reply('s1', 'claude-haiku-5-5', { output_tokens: 1000 }, true) + written(T1, NOTE) + edited(T2, APP));
    writeFileSync(join(s2, 'agent-c3.meta.json'), JSON.stringify({ agentType: 'Explore', finished: true }));
    const models = [mc('opus', 5), mc('haiku', 1)];
    const r = new IndicatorReader(() => models);
    const a = (await r.read(SID, f2)).agents[0]!;
    expect(a.share).toBe(0.5);
    expect(a.files.map((x) => [x.path, x.created])).toEqual([[APP, false], [NOTE, true]]);
    expect(a.filesHidden).toBe(0);
    // La session grandit : seule la suite est relue, la part suit.
    appendFileSync(f2, reply('m2', 'claude-opus-5-5', { input_tokens: 2000 }));
    expect((await r.read(SID, f2)).agents[0]!.share).toBe(0.25);
    // Sans coût de modèle connu : chaque modèle compte 1.
    expect((await new IndicatorReader().read(SID, f2)).agents[0]!.share).toBe(round(5000 / (3000 + 5000)));
  });
  test('poids d\'un relevé : sorte de token et modèle', () => {
    const f = { org: '', recent: [], cells: new Map([['o|1|claude-opus-5-5', [100, 0, 0, 1000, 10] as [number, number, number, number, number]], ['o|1|autre', [10, 0, 0, 0, 0] as [number, number, number, number, number]]]) };
    expect(useWeight(f, [mc('opus', 5)])).toBe((100 + 100 + 50) * 5 + 10);
  });
  test('chemins absolus écrits ou cités par la session : connus après lecture, pas les noms relatifs', async () => {
    const r = new IndicatorReader(), said2 = (text: string): string => JSON.stringify({ parentUuid: 'x', message: { role: 'assistant', content: [{ type: 'text', text }] }, type: 'assistant', timestamp: T1 }) + '\n';
    expect(r.known(SID).size).toBe(0);
    writeFileSync(file, edited(T1, APP) + said2('Export dans `C:\\exports\\Ventes.csv`, voir aussi `docs/note.md`.'));
    await r.read(SID, file);
    expect([...r.known(SID)].sort()).toEqual(['c:\\exports\\ventes.csv', 'c:\\work\\shop\\src\\app.ts']);
    expect(r.known('autre').size).toBe(0);
  });
  test('transcript absent : zéro, sans erreur', async () => {
    expect(await new IndicatorReader().read(SID, join(dir, 'absent.jsonl'))).toEqual({ workedMs: 0, turns: 0, longestMs: 0, agents: [], agentsHidden: 0, files: [], filesHidden: 0, prs: [], cited: [], recaps: [], recapsHidden: 0 });
  });
});

describe('page : ce qui s\'affiche', () => {
  const js = pageSource().replace(/\r\n/g, '\n');
  const cut = (name: string): string => { const m = new RegExp(`\\nfunction ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js); if (!m) throw new Error(`${name} introuvable dans la page`); return m[0]; };
  const names = ['indicDur', 'agentState', 'agentLine', 'agentCard', 'agentsRunning', 'flowState', 'flowLine', 'flowPhases', 'flowShare', 'flowActs', 'flowOrder', 'flowAsk', 'indicSummary', 'outName', 'outParts', 'outNote', 'outRows', 'outsSummary', 'recapRows', 'recapWaiting'];
  const page = new Function(names.map(cut).join('\n') + `\nreturn { ${names.join(', ')} };`)() as Record<string, (...a: any[]) => any>;
  const NOW = Date.UTC(2026, 10, 20, 9, 0), MIN = 60_000;
  const agent = (o: Record<string, unknown> = {}) => ({ id: 'a1', type: 'Explore', description: 'Chercher', model: 'claude-haiku-5-5', background: false, finished: true, depth: 1, startedAt: NOW - 10 * MIN, lastAt: NOW - 10 * MIN + 64_000, tools: 8, tokens: 91_000, ...o });

  test('durées', () => {
    expect([0, 34_932, 60_000, 64_704, 3_599_000, 3_600_000, 4_330_000].map(page.indicDur!)).toEqual(['0 s', '35 s', '1 min', '1 min 05', '59 min 59', '1 h 00', '1 h 12']);
  });
  test('état d\'un sous-agent', () => {
    expect(page.agentState!(agent(), NOW, true)).toBe('done');
    expect(page.agentState!(agent({ finished: false, lastAt: NOW - MIN }), NOW, true)).toBe('running');
    expect(page.agentState!(agent({ finished: false, lastAt: NOW - MIN }), NOW, false)).toBe('stopped');   // session fermée
    expect(page.agentState!(agent({ finished: false, lastAt: NOW - 31 * MIN }), NOW, true)).toBe('stopped');
  });
  test('ligne d\'un sous-agent', () => {
    expect(page.agentLine!(agent(), NOW, true)).toBe('✓ Explore · 1 min 04 · 8 outils · 91k tokens · haiku-5-5');
    expect(page.agentLine!(agent({ finished: false, background: true, lastAt: NOW - MIN, tools: 1, tokens: 800, model: null }), NOW, true)).toBe('⏳ Explore · en cours · 10 min · 1 outil · 800 tokens · arrière-plan');
    expect(page.agentLine!(agent({ type: null, finished: false, startedAt: null, lastAt: null, tools: 0, tokens: null, model: null }), NOW, true)).toBe('◌ sous-agent · fin non notée');
  });
  test('carte d\'un sous-agent au travail', () => {
    expect(page.agentCard!(agent({ finished: false, background: true, lastAt: NOW - MIN }), NOW)).toEqual({ title: 'Chercher', meta: '10 min · 8 outils · 91k tok · haiku-5-5 · arr.-plan · Explore' });
    expect(page.agentCard!(agent({ description: '', startedAt: null, tools: 1, tokens: null, model: null }), NOW)).toEqual({ title: 'Explore', meta: '1 outil' });
  });
  test('sous-agents au travail, sous la conversation', () => {
    const fg = agent({ id: 'fg', finished: false, lastAt: NOW - MIN }), bg = agent({ id: 'bg', finished: false, background: true, lastAt: NOW - MIN });
    const nested = agent({ id: 'n', finished: false, depth: 2, lastAt: NOW - MIN }), old = agent({ id: 'old', finished: false, background: true, lastAt: NOW - 31 * MIN });
    const ids = (turn: boolean, live = true) => page.agentsRunning!({ agents: [agent(), fg, bg, nested, old] }, NOW, live, turn).map((a: { id: string }) => a.id);
    expect(ids(true)).toEqual(['fg', 'bg', 'n']);
    expect(ids(false)).toEqual(['bg', 'n']);            // tour fini : celui du premier plan a été interrompu
    expect(ids(true, false)).toEqual([]);               // session fermée
    expect(page.agentsRunning!(null, NOW, true, true)).toEqual([]);
  });
  test('résumé', () => {
    expect(page.indicSummary!({ workedMs: 4_330_000, turns: 44, longestMs: 720_000, agents: [agent(), agent({ finished: false, lastAt: NOW })], agentsHidden: 0 }, NOW, true))
      .toBe('⏱ 1 h 12 de travail · 44 tours (le plus long 12 min) · 🤖 2 sous-agents, 1 en cours');
    expect(page.indicSummary!({ workedMs: 35_000, turns: 1, longestMs: 35_000, agents: [], agentsHidden: 0 }, NOW, true)).toBe('⏱ 35 s de travail · 1 tour');
    expect(page.indicSummary!({ workedMs: 0, turns: 0, longestMs: 0, agents: [agent()], agentsHidden: 3 }, NOW, false)).toBe('🤖 4 sous-agents');
    expect(page.indicSummary!({ workedMs: 0, turns: 0, longestMs: 0, agents: [], agentsHidden: 0 }, NOW, true)).toBe('');
  });
  describe('workflows de la session', () => {
    const flow = (o: Record<string, unknown> = {}) => ({ id: 'wf_1', name: 'audit', summary: 'Relire', ended: true, status: 'completed', startedAt: NOW - 30 * MIN, lastAt: NOW - 8 * MIN, durationMs: 22 * MIN,
      phases: ['Lire', 'Vérifier', 'Plan'], agents: 3, done: 3, tokens: 2_186_626, tools: 345, ...o });
    const live = (o: Record<string, unknown> = {}) => flow({ ended: false, status: null, durationMs: null, lastAt: NOW - MIN, done: 1, tokens: null, tools: null, ...o });
    const of = (id: string, phase: string | null, o: Record<string, unknown> = {}) => agent({ id, description: id, flow: { run: 'wf_1', phase, ended: false }, ...o });

    test('état : la fin écrite décide, sinon la dernière écriture et la session', () => {
      expect(page.flowState!(flow(), NOW, false)).toBe('done');
      expect(page.flowState!(flow({ status: 'failed' }), NOW, true)).toBe('failed');
      expect(page.flowState!(live(), NOW, true)).toBe('running');
      expect(page.flowState!(live(), NOW, false)).toBe('stopped');                       // session fermée
      expect(page.flowState!(live({ lastAt: NOW - 31 * MIN }), NOW, true)).toBe('stopped');
    });
    test('ligne', () => {
      expect(page.flowLine!(flow(), NOW, true)).toBe('✓ 🔀 audit · 22 min · 3 agents · 345 outils · 2,2 M tokens');
      expect(page.flowLine!(live(), NOW, true)).toBe('⏳ 🔀 audit · en cours · 30 min · 1/3 agents');
      expect(page.flowLine!(live({ name: null, lastAt: NOW - 40 * MIN, agents: 1, done: 0 }), NOW, true)).toBe('◌ 🔀 workflow · fin non notée · 0 s · 0/1 agent');
      expect(page.flowLine!(flow({ status: 'failed', tools: 1, tokens: 900 }), NOW, true)).toBe('✗ 🔀 audit · failed · 22 min · 3/3 agents · 1 outil · 900 tokens');
    });
    test('reprendre ou relancer : selon l\'état, jamais sans le script ni pendant qu\'il tourne', () => {
      const f = { id: 'wf_abc-123', name: 'audit', script: 'C:/t/workflows/scripts/audit-wf_abc-123.js' };
      expect(page.flowActs!(f, 'running')).toEqual([]);
      expect(page.flowActs!(f, 'done')).toEqual(['again']);
      expect(page.flowActs!(f, 'stopped')).toEqual(['resume', 'again']);
      expect(page.flowActs!(f, 'failed')).toEqual(['resume', 'again']);
      expect(page.flowActs!({ ...f, script: null }, 'stopped')).toEqual([]);
    });
    test('le message envoyé à la session nomme l\'outil, le script et l\'exécution à reprendre', () => {
      const f = { id: 'wf_abc-123', name: 'audit', script: 'C:/t/workflows/scripts/audit-wf_abc-123.js' };
      expect(page.flowOrder!(f, 'resume')).toBe('Reprends le workflow « audit » là où il s’est arrêté : outil Workflow, resumeFromRunId « wf_abc-123 », scriptPath « C:/t/workflows/scripts/audit-wf_abc-123.js ». Les agents déjà finis reviennent du cache ; ne relance que ce qui manque.');
      expect(page.flowOrder!(f, 'again')).toBe('Relance le workflow « audit » depuis le début, avec le même script : outil Workflow, scriptPath « C:/t/workflows/scripts/audit-wf_abc-123.js ».');
      expect(page.flowOrder!(f, 'again')).not.toContain('wf_abc-123 »,');
      expect(page.flowOrder!({ ...f, name: null }, 'again')).toContain('« workflow »');
    });
    test('« par un workflow » : la demande s\'ajoute au message, une fois ; rien pour un message vide ou une commande', () => {
      expect(page.flowAsk!('Audite l\'export des factures')).toBe('Audite l\'export des factures. Utilise un workflow pour orchestrer cette tâche.');
      expect(page.flowAsk!('  Peux-tu relire ce module ?  ')).toBe('Peux-tu relire ce module ? Utilise un workflow pour orchestrer cette tâche.');
      expect(page.flowAsk!(page.flowAsk!('Relis'))).toBe('Relis. Utilise un workflow pour orchestrer cette tâche.');
      expect(page.flowAsk!('')).toBeNull();
      expect(page.flowAsk!('   ')).toBeNull();
      expect(page.flowAsk!('/review 12')).toBeNull();
    });
    test('phases en colonnes : l\'ordre du script, ses agents, son état', () => {
      const a = of('a', 'Lire'), b = of('b', 'Lire', { finished: false, lastAt: NOW - MIN }), c = of('c', 'Hors plan'), d = of('d', null, { finished: false, lastAt: NOW - 40 * MIN });
      const other = agent({ id: 'x', flow: { run: 'wf_2', phase: 'Lire', ended: false } });
      const cols = page.flowPhases!(live(), [agent(), a, b, c, d, other], NOW, true);
      expect(cols.map((x: { title: string; state: string; done: number; agents: { id: string }[] }) => [x.title, x.state, x.done, x.agents.map((g) => g.id).join('')]))
        .toEqual([['Lire', 'running', 1, 'ab'], ['Vérifier', 'todo', 0, ''], ['Plan', 'todo', 0, ''], ['Hors plan', 'done', 1, 'c'], ['', 'stopped', 0, 'd']]);
      // Workflow fini : une phase sans agent connu est finie elle aussi ; un agent sans fin écrite est dit arrêté.
      const end = page.flowPhases!(flow(), [of('a', 'Lire', { finished: false, lastAt: NOW, flow: { run: 'wf_1', phase: 'Lire', ended: true } })], NOW, true);
      expect(end.map((x: { state: string }) => x.state)).toEqual(['stopped', 'done', 'done']);
      expect(page.flowPhases!(flow({ phases: [] }), null, NOW, true)).toEqual([]);
    });
    test('part des tokens : la somme de ses agents', () => {
      expect(page.flowShare!(flow(), [of('a', 'Lire', { share: 0.2 }), of('b', 'Lire', { share: 0.15 }), agent({ share: 0.5 })])).toBeCloseTo(0.35);
      expect(page.flowShare!(flow(), [agent({ share: 0.5 })])).toBeNull();
    });
    test('un agent de workflow travaille aussi entre deux tours ; fini avec son workflow, il n\'est plus en cours', () => {
      const w = of('w', 'Lire', { finished: false, lastAt: NOW - MIN });
      expect(page.agentsRunning!({ agents: [w] }, NOW, true, false).map((a: { id: string }) => a.id)).toEqual(['w']);
      expect(page.agentState!({ ...w, flow: { run: 'wf_1', phase: 'Lire', ended: true } }, NOW, true)).toBe('stopped');
    });
    test('résumé : les workflows à part des sous-agents de la session', () => {
      const ind = { workedMs: 0, turns: 0, longestMs: 0, agents: [agent(), of('a', 'Lire'), of('b', 'Lire', { finished: false, lastAt: NOW })], agentsHidden: 0 };
      expect(page.indicSummary!({ ...ind, flows: [flow(), live({ id: 'wf_2', agents: 8, done: 6 })], flowsHidden: 0 }, NOW, true)).toBe('🤖 1 sous-agent · 🔀 2 workflows, 1 en cours (6/8 agents)');
      expect(page.indicSummary!({ ...ind, agents: [], flows: [flow()], flowsHidden: 2 }, NOW, true)).toBe('🔀 3 workflows');
    });
  });
  test('nom d\'un fichier écrit : relatif au dossier de la session, sinon ses deux derniers segments', () => {
    expect(page.outName!('C:\\work\\shop\\src\\app.ts', 'c:\\Work\\shop\\')).toBe('src/app.ts');
    expect(page.outName!('/home/dev/shop/src/app.ts', '/home/dev/shop')).toBe('src/app.ts');
    expect(page.outName!('C:\\work\\shop-wt-fix\\src\\app.ts', 'C:\\work\\shop')).toBe('…/src/app.ts');   // un autre dossier au même préfixe
    expect(page.outName!('C:\\tmp\\note.md', null)).toBe('…/tmp/note.md');
    expect(page.outName!('note.md', 'C:\work')).toBe('note.md');
  });
  test('dans la colonne : le nom seul, et le dossier à part', () => {
    expect(page.outParts!('C:\\work\\shop\\src\\api\\app.ts', 'c:\\Work\\shop\\')).toEqual({ base: 'app.ts', dir: 'src/api' });
    expect(page.outParts!('C:\\work\\shop\\README.md', 'C:\\work\\shop')).toEqual({ base: 'README.md', dir: '' });   // à la racine du dossier de la session
    expect(page.outParts!('C:\\work\\shop-wt-fix\\src\\app.ts', 'C:\\work\\shop')).toEqual({ base: 'app.ts', dir: 'C:/work/shop-wt-fix/src' });   // ailleurs : le dossier entier
    expect(page.outParts!('/tmp/note.md', null)).toEqual({ base: 'note.md', dir: '/tmp' });
    expect(page.outParts!('/note.md', null)).toEqual({ base: 'note.md', dir: '/' });
    expect(page.outParts!('note.md', 'C:\\work')).toEqual({ base: 'note.md', dir: '' });
  });
  test('note et résumé des fichiers', () => {
    expect([{ created: true, edits: 1 }, { created: false, edits: 3 }, { created: true, edits: 2 }, { created: false, edits: 1 }].map(page.outNote!)).toEqual(['nouveau', '×3', 'nouveau · ×2', '']);
    expect(page.outsSummary!({ files: [{}, {}], filesHidden: 10, prs: [{}] })).toBe('📄 12 fichiers · 🔀 1 PR');
    expect(page.outsSummary!({ files: [{}], filesHidden: 0, prs: [] })).toBe('📄 1 fichier');
    expect(page.outsSummary!({ files: [], filesHidden: 0, prs: [] })).toBe('');
    expect(page.outsSummary!({})).toBe('');
    expect(page.outsSummary!({ files: [{}], filesHidden: 0, prs: [], cited: [{}, {}] })).toBe('📄 3 fichiers');
    expect(page.outNote!({ cited: true })).toBe('cité');
  });
  test('lignes : fichiers écrits et fichiers cités, du plus récent au plus ancien', () => {
    expect(page.outRows!({ files: [{ path: 'C:\\w\\a.ts', created: true, edits: 2, at: 30 }, { path: 'C:\\w\\b.ts', created: false, edits: 1, at: 10 }], cited: [{ name: 'docs/note.md', path: 'C:\\w\\docs\\note.md', at: 20 }, { name: 'x.md', path: null, at: 40 }] }))
      .toEqual([{ path: 'C:\\w\\a.ts', name: 'C:\\w\\a.ts', created: true, edits: 2, at: 30 }, { path: 'C:\\w\\docs\\note.md', name: 'docs/note.md', at: 20, cited: true }, { path: 'C:\\w\\b.ts', name: 'C:\\w\\b.ts', created: false, edits: 1, at: 10 }]);
    expect(page.outRows!({})).toEqual([]);
  });
  test('résumés : ceux qui ont un texte, dans l\'ordre reçu', () => {
    expect(page.recapRows!({ recaps: [{ text: ' La PR est mergée. ', at: 20 }, { text: '', at: 15 }, null, { text: 'Diagnostic posé.' }] })).toEqual([{ text: 'La PR est mergée.', at: 20 }, { text: 'Diagnostic posé.', at: null }]);
    expect(page.recapRows!({})).toEqual([]); expect(page.recapRows!(null)).toEqual([]);
  });
  test('résumé demandé : attendu jusqu\'à un résumé de plus, ou jusqu\'au délai', () => {
    const ask = { key: '|s1', n: 2, until: 1000 };
    expect(page.recapWaiting!(ask, '|s1', 2, 500)).toBe(true);
    expect(page.recapWaiting!(ask, '|s1', 3, 500)).toBe(false);    // le résumé est arrivé
    expect(page.recapWaiting!(ask, '|s1', 2, 1000)).toBe(false);   // délai passé
    expect(page.recapWaiting!(ask, '|s2', 2, 500)).toBe(false);    // une autre session
    expect(page.recapWaiting!(null, '|s1', 0, 0)).toBe(false);
  });
});
