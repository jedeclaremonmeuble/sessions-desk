// Garde de lecture (slowfs.ts) : une ouverture de fichier qui traîne ne fige pas le fil appelant au-delà du délai.
// Les fichiers dont le nom contient « lent » mettent SLOW ms de plus à s'ouvrir (option d'essai du fil de lecture).
//
// Ces essais tournent aussi sur un poste chargé (runner partagé avec des sessions au travail), où le fil de lecture
// peut mettre plus que le délai de la garde à répondre MÊME pour un fichier qui ne traîne pas : la garde rend alors
// la valeur précédente, ou rien — c'est son contrat, pas une panne. Donc :
//  - une valeur fraîche attendue d'un fichier rapide se demande avec `until` (redemandée jusqu'à l'obtenir), jamais
//    par une seule lecture ni après une pause de durée fixe ;
//  - « n'a pas attendu le disque » se mesure contre SLOW, avec de la marge, pas contre quelques dizaines de ms ;
//  - « pas de seconde attente » se lit dans le journal (une seule ligne « pas de réponse »), pas au chronomètre.
import { appendFileSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { ScheduleScan } from '../src/scheduled.ts';
import type { Config } from '../src/config.ts';
import { startReadGuard, type ReadGuard } from '../src/slowfs.ts';
import { activeAccount } from '../src/usage.ts';
import { addContent, fileSize, mtimeMs, readJson, readTail, readTailSoft, readText, setContentAtomic, transcriptCreatedAt } from '../src/util.ts';
import { sleep } from './parity/harness.ts';

const dir = mkdtempSync(join(tmpdir(), 'sd-slowfs-'));
const log = join(dir, 'perf.log');
const f = (n: string): string => join(dir, n);
const timed = <T>(fn: () => T): [T, number] => { const t = performance.now(); const v = fn(); return [v, performance.now() - t]; };
/** Écrit le fichier avec une date donnée : deux écritures de suite auraient sinon la même. */
const put = (p: string, text: string, at: number): void => { writeFileSync(p, text, 'utf8'); utimesSync(p, at / 1000, at / 1000); };
const SLOW = 1500, DEADLINE = 100;
/** Bien en dessous de SLOW : la lecture n'a pas attendu le disque. */
const NOT_WAITED = SLOW / 2;
/** Rappelle `fn` jusqu'à ce que `ok` accepte ce qu'elle rend (15 s au plus) ; rend la dernière valeur, que l'essai vérifie. */
async function until<T>(fn: () => T, ok: (v: T) => boolean, ms = 15_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) { const v = fn(); if (ok(v) || Date.now() > end) return v; await sleep(25); }
}
const count = (text: string, part: string): number => text.split(part).length - 1;

let guard: ReadGuard;
beforeAll(() => { guard = startReadGuard({ file: log, deadlineMs: DEADLINE, workers: 2, delay: { match: 'lent', ms: SLOW } }); });
afterAll(async () => { await guard.stop(); rmSync(dir, { recursive: true, force: true }); });

test('fichier qui répond : contenu frais, absent = undefined / null / []', async () => {
  put(f('vite.json'), '{"v":1}', 1_700_000_000_000);
  expect(readJson(f('vite.json'))).toEqual({ v: 1 });                        // jamais lu : la garde attend le disque
  put(f('vite.json'), '﻿{"v":2}', 1_700_000_001_000);
  expect(await until(() => readJson(f('vite.json')) as { v: number }, (j) => j.v === 2)).toEqual({ v: 2 });
  expect(mtimeMs(f('vite.json'))).toBe(1_700_000_001_000);
  expect(readJson(f('absent.json'))).toBeUndefined();
  expect(readText(f('absent.json'))).toBeNull();
  expect(readTail(f('absent.jsonl'), 1024)).toEqual([]);
  expect(await until(() => readTailSoft(f('absent.jsonl'), 1 << 20), (r) => r !== undefined)).toEqual({ size: -1, lines: [] });
  writeFileSync(f('queue.jsonl'), 'tronquée\nb\n\nc\n');
  expect(readTail(f('queue.jsonl'), 6)).toEqual(['b', 'c']);                 // 1re ligne, coupée, sautée
  expect(await until(() => readTailSoft(f('queue.jsonl'), 1 << 20), (r) => r !== undefined)).toEqual({ size: 15, lines: ['tronquée', 'b', 'c'] });
});

test('fichier lent écrit par ce processus : la lecture suivante rend ce qui vient d’être écrit, pas la valeur d’avant', async () => {
  const p = f('lent-magasin.json');
  put(p, '{"v":1}', 1_700_000_000_000);
  expect(readJson(p)).toEqual({ v: 1 });                                     // valeur gardée : celle d'avant l'écriture
  setContentAtomic(p, '{"v":2}');
  const [v2, t2] = timed(() => readJson(p));                                  // l'ouverture traîne : sans cela, { v: 1 }
  expect(v2).toEqual({ v: 2 }); expect(t2).toBeLessThan(NOT_WAITED);
  setContentAtomic(p, '{"v":3}');                                            // pendant que la lecture précédente vole encore
  expect(readJson(p)).toEqual({ v: 3 });
  await sleep(SLOW + 300);
  expect(readJson(p)).toEqual({ v: 3 });                                     // la lecture en vol, finie, n'a rien remis d'ancien
  const q = f('lent-journal.jsonl');
  put(q, 'a\n', 1_700_000_000_000);
  expect(readText(q)).toBe('a\n');
  addContent(q, 'b');                                                        // contenu inconnu : la valeur gardée est oubliée
  expect(readText(q)).toBe('a\nb\r\n');
});

test('petit fichier lent : la 1re lecture attend, les suivantes rendent la valeur précédente sans figer, avec SA date', async () => {
  const p = f('lent-etat.json');
  put(p, '{"v":1}', 1_700_000_000_000);
  const [v1, t1] = timed(() => readJson(p));
  expect(v1).toEqual({ v: 1 }); expect(t1).toBeGreaterThan(SLOW - 100);     // rien à rendre : on attend le disque
  put(p, '{"v":22}', 1_700_000_005_000);
  const [v2, t2] = timed(() => readJson(p));
  expect(v2).toEqual({ v: 1 }); expect(t2).toBeLessThan(NOT_WAITED);        // délai passé : valeur précédente
  // Tant que la lecture n'a pas fini, date et taille sont celles de la valeur rendue : un cache par date ne retient
  // pas {v:1} sous la date neuve.
  expect(mtimeMs(p)).toBe(1_700_000_000_000); expect(fileSize(p)).toBe(7);
  const [v3, t3] = timed(() => readJson(p));
  expect(v3).toEqual({ v: 1 }); expect(t3).toBeLessThan(NOT_WAITED);
  // Lecture déjà en cours : pas de 2e attente — une seule ligne « pas de réponse » pour ce fichier, pas deux.
  const waited = `lecture lente : read ${p} : pas de réponse après ${DEADLINE} ms, valeur précédente gardée`;
  expect(count(readFileSync(log, 'utf8'), waited)).toBe(1);
  expect(await until(() => mtimeMs(p), (m) => m === 1_700_000_005_000)).toBe(1_700_000_005_000);   // lecture finie : le disque fait foi
  expect(fileSize(p)).toBe(8);
  expect(readJson(p)).toEqual({ v: 22 });
  expect(readFileSync(log, 'utf8')).toMatch(/lecture lente finie : read .*lent-etat\.json : \d+ ms/);
});

test('gros fichier lent : rien de rendu au premier tour, le résultat arrivé en retard au tour suivant', async () => {
  const p = f('lent-transcript.jsonl');
  writeFileSync(p, '{"timestamp":"2026-01-02T03:04:05.000Z","a":1}\n{"b":2}\n');
  const [r1, t1] = timed(() => readTailSoft(p, 512 * 1024));
  expect(r1).toBeUndefined(); expect(t1).toBeLessThan(NOT_WAITED);
  const [r2, t2] = timed(() => readTailSoft(p, 512 * 1024));
  expect(r2).toBeUndefined(); expect(t2).toBeLessThan(NOT_WAITED);          // en cours : toujours rien
  // … et sans 2e attente : une seule ligne « pas de réponse » pour ce fichier.
  expect(count(readFileSync(log, 'utf8'), `${p} : pas de réponse après ${DEADLINE} ms, remise au tour suivant`)).toBe(1);
  expect(await until(() => readTailSoft(p, 512 * 1024), (r) => r !== undefined)).toEqual({ size: 55, lines: ['{"timestamp":"2026-01-02T03:04:05.000Z","a":1}', '{"b":2}'] });
  expect(transcriptCreatedAt(p)).toBeNull();                                // pas de réponse à temps : redemandé plus tard
  expect(await until(() => transcriptCreatedAt(p), (t) => t !== null)).toBe(Date.parse('2026-01-02T03:04:05.000Z'));
});

test('tous les fils occupés : un fichier jamais lu est lu directement, un fichier déjà lu rend sa valeur', async () => {
  put(f('connu.json'), '{"k":1}', 1_700_000_000_000);
  expect(readJson(f('connu.json'))).toEqual({ k: 1 });
  for (const n of ['lent-1.jsonl', 'lent-2.jsonl']) { writeFileSync(f(n), 'x\n'); expect(readTailSoft(f(n), 1 << 20)).toBeUndefined(); }
  put(f('connu.json'), '{"k":2}', 1_700_000_001_000);
  put(f('neuf.json'), '{"n":1}', 1_700_000_000_000);
  expect(readJson(f('neuf.json'))).toEqual({ n: 1 });
  expect(readJson(f('connu.json'))).toEqual({ k: 1 });
  expect(mtimeMs(f('connu.json'))).toBe(1_700_000_000_000);
  expect(await until(() => readJson(f('connu.json')) as { k: number }, (j) => j.k === 2)).toEqual({ k: 2 });   // un fil libéré : le disque
});

test('tous les fils occupés : un cache fondé sur la date finit par relire, sans que personne d’autre ne lise le fichier', async () => {
  const p = f('.claude.json'), cfg = { claude: f('.claude') } as Config;    // activeAccount : gardé tant que la date ne bouge pas
  const signIn = (uuid: string, at: number): void => put(p, JSON.stringify({ oauthAccount: { accountUuid: uuid } }), at);
  signIn('compte-1', 1_700_000_000_000);
  expect(activeAccount(cfg)?.uuid).toBe('compte-1');
  for (const n of ['lent-3.jsonl', 'lent-4.jsonl']) { writeFileSync(f(n), 'x\n'); expect(readTailSoft(f(n), 1 << 20)).toBeUndefined(); }
  signIn('compte-2', 1_700_000_001_000);                                    // bascule de compte pendant que tous les fils lisent
  expect(activeAccount(cfg)?.uuid).toBe('compte-1');
  expect(activeAccount(cfg)?.uuid).toBe('compte-1');                        // la valeur d'avant est maintenant gardée sous SA date
  expect(await until(() => activeAccount(cfg)?.uuid, (u) => u === 'compte-2')).toBe('compte-2');
});

test('tâches programmées : lecture incrémentale par la garde, ligne incomplète lue plus tard, fichier réécrit repris du début', async () => {
  const p = f('sched.jsonl');
  const line = (id: string): string => JSON.stringify({ type: 'system', subtype: 'scheduled_task_fire', taskId: id, pad: 'x'.repeat(30) }) + '\n';
  writeFileSync(p, line('a') + '{"type":"user"}\n');
  const sc = new ScheduleScan();
  // Une lecture sans réponse à temps rend les lignes déjà connues : chaque état attendu se redemande jusqu'à l'obtenir.
  const lines = (n: number, size?: () => number): Promise<string[]> => until(() => sc.lines(p, size?.()), (l) => l.length === n);
  expect(await lines(1)).toHaveLength(1);
  appendFileSync(p, line('b') + line('c').slice(0, 20));                    // dernière ligne incomplète : lue plus tard
  expect(await lines(2, () => fileSize(p))).toHaveLength(2);
  appendFileSync(p, line('c').slice(20));
  expect(await lines(3, () => fileSize(p))).toHaveLength(3);
  rmSync(p);
  expect(sc.lines(p)).toHaveLength(3);                                      // absent : les lignes connues
  writeFileSync(p, line('z'));                                              // réécrit plus court : repris du début
  expect(await lines(1)).toHaveLength(1);
});
