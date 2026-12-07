// Copie de l'index Typesense du module « search » dans des fichiers, et retour.
//
// Ce que ce poste a encore sur disque se repousse tout seul vers un Typesense vidé (search-remote.ts). Ce qui ne se
// repousse plus — les sessions dont le transcript a été purgé, celles d'un poste qui n'existe plus — ne vit que dans
// Typesense : c'est pour elles qu'on en garde une copie. Un fichier par collection, une ligne JSON par document, tel
// que Typesense l'exporte : lisible sans lui, et rechargeable dans une autre version.
//
// Le retour n'écrase rien : un document déjà présent est laissé tel quel, seuls ceux qui manquent sont créés.

import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, rename, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { COLLECTION, SCHEMA, SESSIONS, SESSIONS_SCHEMA, type SearchModule } from './search-remote.ts';
import { stripBom } from './util.ts';

/** Les collections copiées, avec le schéma à recréer au retour. Les fiches d'abord : elles nomment les sessions. */
export const BACKED: { name: string; schema: unknown }[] = [{ name: SESSIONS, schema: SESSIONS_SCHEMA }, { name: COLLECTION, schema: SCHEMA }];
const TIMEOUT = 600000, BATCH_LINES = 500;

/** La clé du serveur : `SD_SEARCH_KEY`, sinon la première ligne du fichier nommé par le réglage. '' : pas de clé. */
export async function backupKey(mod: SearchModule): Promise<string> {
  const env = (process.env.SD_SEARCH_KEY ?? '').trim(); if (env) return env;
  if (!mod.keyFile) return '';
  try { return stripBom(await readFile(mod.keyFile, 'utf8')).split(/\r?\n/)[0]!.trim(); } catch { return ''; }
}

export interface Copied { collection: string; documents: number; file: string }

/** Écrit `<dossier>/<collection>.jsonl` pour chaque collection qui existe. Un fichier n'apparaît qu'entier. */
export async function exportIndex(mod: SearchModule, key: string, dir: string): Promise<Copied[]> {
  await mkdir(dir, { recursive: true });
  const out: Copied[] = [];
  for (const { name } of BACKED) {
    const r = await fetch(`${mod.url}/collections/${name}/documents/export`, { headers: { 'X-TYPESENSE-API-KEY': key }, signal: AbortSignal.timeout(TIMEOUT) });
    if (r.status === 404) { await r.arrayBuffer(); continue; }
    if (r.status !== 200 || !r.body) throw new Error(`Typesense : export de ${name} refusé (${r.status})`);
    const file = join(dir, name + '.jsonl');
    let documents = 0, open = false;
    // Une ligne par document ; la dernière peut finir sans saut de ligne.
    const count = new Transform({ transform(chunk: Buffer, _e, cb) { for (const b of chunk) { if (b === 10) { if (open) documents++; open = false; } else if (b !== 13) open = true; } cb(null, chunk); } });
    await pipeline(Readable.fromWeb(r.body as never), count, createWriteStream(file + '.tmp'));
    if (open) documents++;
    await rename(file + '.tmp', file);
    out.push({ collection: name, documents, file });
  }
  return out;
}

export interface Restored { collection: string; created: number; kept: number; refused: number }

/** Recharge les fichiers d'un dossier d'export. Une collection absente est recréée ; un document déjà là est gardé
 *  (`kept`), jamais remplacé ; `refused` : ceux que Typesense n'a pas pris pour une autre raison. */
export async function importIndex(mod: SearchModule, key: string, dir: string): Promise<Restored[]> {
  const call = async (method: string, path: string, body: string | null): Promise<{ status: number; text: string }> => {
    const r = await fetch(mod.url + path, { method, headers: { 'X-TYPESENSE-API-KEY': key, ...(body === null ? {} : { 'Content-Type': 'text/plain' }) }, body, signal: AbortSignal.timeout(TIMEOUT) });
    return { status: r.status, text: await r.text() };
  };
  const out: Restored[] = [];
  for (const { name, schema } of BACKED) {
    const file = join(dir, name + '.jsonl');
    try { if (!(await stat(file)).isFile()) continue; } catch { continue; }
    const there = await call('GET', `/collections/${name}`, null);
    if (there.status === 404) { const made = await call('POST', '/collections', JSON.stringify(schema)); if (made.status !== 201 && made.status !== 409) throw new Error(`Typesense : création de ${name} refusée (${made.status})`); }
    else if (there.status !== 200) throw new Error(`Typesense : ${name} illisible (${there.status})`);
    const res: Restored = { collection: name, created: 0, kept: 0, refused: 0 };
    const send = async (lines: string[]): Promise<void> => {
      if (!lines.length) return;
      const r = await call('POST', `/collections/${name}/documents/import?action=create`, lines.join('\n'));
      if (r.status !== 200) throw new Error(`Typesense : import dans ${name} refusé (${r.status})`);
      for (const l of r.text.split('\n')) {
        if (!l) continue;
        if (l.includes('"success":true')) res.created++;
        else if (/"code":\s*409/.test(l)) res.kept++;
        else res.refused++;
      }
    };
    let batch: string[] = [];
    for await (const line of createInterface({ input: createReadStream(file, 'utf8'), crlfDelay: Infinity })) {
      if (!line.trim()) continue;
      batch.push(line);
      if (batch.length >= BATCH_LINES) { await send(batch); batch = []; }
    }
    await send(batch);
    out.push(res);
  }
  return out;
}
