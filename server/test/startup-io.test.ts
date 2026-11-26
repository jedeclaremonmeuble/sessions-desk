// Lectures du démarrage sans figer la boucle : liste des conversations (listTranscripts) et préchauffage de l'index
// de recherche (Search.warmAsync), tous deux en lectures asynchrones.
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { Search } from '../src/search.ts';
import { listTranscripts, type Dashboard } from '../src/state.ts';

const dir = mkdtempSync(join(tmpdir(), 'sd-startup-io-'));
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

test('listTranscripts : les .jsonl de chaque dossier, dans l\'ordre du disque, filtrés par date ; un fichier égaré est ignoré', async () => {
  const p = join(dir, 'projects');
  mkdirSync(join(p, 'B-projet'), { recursive: true }); mkdirSync(join(p, 'a-projet'), { recursive: true });
  const ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333'];
  writeFileSync(join(p, 'a-projet', ids[1] + '.jsonl'), 'x\n');
  writeFileSync(join(p, 'a-projet', 'notes.txt'), 'pas une conversation');
  writeFileSync(join(p, 'B-projet', ids[0] + '.jsonl'), 'xy\n');
  writeFileSync(join(p, 'B-projet', ids[2] + '.jsonl'), 'z\n');
  writeFileSync(join(p, 'egare.jsonl'), '');   // à la racine : pas un dossier, ignoré
  const old = new Date(Date.now() - 10 * 86400000);
  utimesSync(join(p, 'B-projet', ids[2] + '.jsonl'), old, old);

  const all = await listTranscripts(p);
  expect(all.map((f) => f.id)).toEqual([ids[1], ids[0], ids[2]]);   // a-projet avant B-projet (ordre NTFS)
  expect(all[1]).toMatchObject({ path: join(p, 'B-projet', ids[0] + '.jsonl'), size: 3 });
  const recent = await listTranscripts(p, Date.now() - 86400000, 1);
  expect(recent.map((f) => f.id)).toEqual([ids[1], ids[0]]);
  expect(await listTranscripts(join(dir, 'absent'))).toEqual([]);
});

test('warmAsync : chaque .norm de l\'index en mémoire, une seule fois ; une recherche le trouve ensuite', async () => {
  const idx = join(dir, 'search-index'); mkdirSync(idx, { recursive: true });
  writeFileSync(join(idx, 'aaaa.norm'), 'bonjour le monde\r\n'); writeFileSync(join(idx, 'aaaa.txt'), 'x');
  writeFileSync(join(idx, 'bbbb.norm'), '﻿autre chose\r\n');
  writeFileSync(join(idx, 'manifest.json'), '{}');
  const s = new Search({ sf: () => idx } as unknown as Dashboard);
  expect(await s.warmAsync()).toBe(2);
  expect(s.cached).toBe(2);
  expect(await s.warmAsync()).toBe(0);   // inchangés : rien relu
  expect(s.searchDir(['monde']).map((h) => h.id)).toEqual(['aaaa']);
  expect(s.searchDir(['autre']).map((h) => h.id)).toEqual(['bbbb']);   // marque d'ordre retirée
});
