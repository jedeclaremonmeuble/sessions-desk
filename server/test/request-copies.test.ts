// Copies des requêtes envoyées à l'API (Claude Code 2.1.300+ : lignes `api-request`, `api-request-blob`,
// `api-request-shape`) : elles répètent ce que le transcript dit déjà. Aucun lecteur ne doit les compter, ni les garder.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { applyUseLine, newUseFold } from '../src/consumption.ts';
import { newCited, scanCited } from '../src/indicators.ts';
import { type LineTap, ScheduleScan } from '../src/scheduled.ts';
import { isRequestCopy, readTail, requestCopyAt } from '../src/util.ts';

const SID = '11111111-1111-1111-1111-111111111111';
const asst = (text: string) => JSON.stringify({ parentUuid: 'p', type: 'assistant', sessionId: SID, timestamp: '2026-11-20T10:00:00.000Z',
  message: { id: 'msg_1', role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text }], usage: { input_tokens: 10, output_tokens: 5 } } });
const blob = (role: string, text: string) => JSON.stringify({ type: 'api-request-blob', sessionId: SID, hash: 'h1', message: { role, content: [{ type: 'text', text }] } });
const shape = JSON.stringify({ type: 'api-request-shape', sessionId: SID, shapeHash: 's1', timestamp: '2026-11-20T10:00:00.000Z', version: '2.1.335',
  shape: { system: [{ type: 'text', text: 'Outils : "name":"CronCreate" "nextFireAt"' }], tools: [{ name: 'ScheduleWakeup' }] } });
const req = JSON.stringify({ type: 'api-request', sessionId: SID, id: 'r1', timestamp: '2026-11-20T10:00:00.000Z', version: '2.1.335', shapeHash: 's1', params: { model: 'claude-opus-5-5' } });

const dir = mkdtempSync(join(tmpdir(), 'sd-reqcopy-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('copies de requêtes dans un transcript', () => {
  test('reconnues au début de la ligne, en texte comme en octets', () => {
    for (const l of [blob('user', 'x'), shape, req]) { expect(isRequestCopy(l)).toBe(true); expect(requestCopyAt(Buffer.from('\n' + l), 1)).toBe(true); }
    expect(isRequestCopy(asst('x'))).toBe(false);
    expect(requestCopyAt(Buffer.from('{"type":"api'), 0)).toBe(false);
  });

  test('la lecture de fin de fichier les écarte', () => {
    const f = join(dir, 'tail.jsonl');
    writeFileSync(f, [asst('un'), blob('assistant', 'copie'), shape, req, asst('deux')].join('\n') + '\n');
    expect(readTail(f, 64 * 1024).map((l) => JSON.parse(l).type)).toEqual(['assistant', 'assistant']);
  });

  test('la lecture partagée ne les garde pas et ne les passe pas aux lecteurs branchés', () => {
    const f = join(dir, 'scan.jsonl'), seen: string[] = [];
    writeFileSync(f, [asst('un'), shape, blob('user', 'une demande'), asst('deux')].join('\n') + '\n');
    const tap: LineTap = { reset() { /* rien */ }, line(_p, buf, from, to) { seen.push(JSON.parse(buf.toString('utf8', from, to)).type); } };
    const lines = new ScheduleScan(tap).lines(f);
    expect(lines).toEqual([]);                       // le prompt système cite CronCreate : pas une tâche programmée
    expect(seen).toEqual(['assistant', 'assistant']);
  });

  test('les fichiers cités par Claude : pas ceux d’une copie de sa réponse', () => {
    const acc = newCited();
    scanCited(Buffer.from([asst('Voir `notes.md`.'), blob('assistant', 'Voir `copie.md`.')].join('\n') + '\n'), 0, acc);
    expect([...acc.cited.keys()]).toEqual(['notes.md']);
  });

  test('la consommation ne lit pas une copie', () => {
    const f = newUseFold();
    applyUseLine(f, blob('assistant', 'x'));
    applyUseLine(f, req);
    expect(f.cells.size).toBe(0);
    applyUseLine(f, asst('x'));
    expect(f.cells.size).toBe(1);
  });
});
