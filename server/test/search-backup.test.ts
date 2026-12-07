// Copie de l'index Typesense dans des fichiers, et retour (search-backup.ts), contre un faux serveur.

import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BACKED, backupKey, exportIndex, importIndex } from '../src/search-backup.ts';
import { COLLECTION, SESSIONS } from '../src/search-remote.ts';

interface Fake { server: Server; url: string; data: Map<string, Map<string, string>>; calls: string[]; keys: string[] }

/** Un Typesense réduit à ce que la copie lui demande : lire une collection, la créer, l'exporter, y créer des documents. */
async function fakeTypesense(): Promise<Fake> {
  const f: Fake = { server: null as never, url: '', data: new Map(), calls: [], keys: [] };
  f.server = createServer((req, res) => {
    let body = ''; req.on('data', (c: Buffer) => { body += c.toString('utf8'); });
    req.on('end', () => {
      const u = new URL(req.url ?? '/', 'http://x');
      f.calls.push(`${req.method} ${u.pathname}${u.search}`); f.keys.push(String(req.headers['x-typesense-api-key'] ?? ''));
      const send = (code: number, text: string): void => { res.writeHead(code); res.end(text); };
      if (req.method === 'POST' && u.pathname === '/collections') { f.data.set(JSON.parse(body).name as string, new Map()); return send(201, '{}'); }
      const m = /^\/collections\/([a-z0-9_]+)(\/documents\/(?:export|import))?$/.exec(u.pathname);
      const col = m ? f.data.get(m[1]!) : undefined;
      if (!m || !col) return send(404, '{"message":"Not Found"}');
      if (!m[2]) return send(200, '{}');
      // Comme Typesense : une ligne par document, sans saut de ligne après la dernière.
      if (m[2].endsWith('export')) return send(200, [...col.values()].join('\n'));
      const out = body.split('\n').filter(Boolean).map((l) => {
        let id: string; try { id = String((JSON.parse(l) as { id?: unknown }).id ?? ''); } catch { return '{"success":false,"code":400,"error":"Bad JSON."}'; }
        if (col.has(id)) return '{"success":false,"code":409,"error":"A document with id already exists."}';
        col.set(id, l); return '{"success":true}';
      });
      send(200, out.join('\n'));
    });
  });
  await new Promise<void>((ok) => f.server.listen(0, '127.0.0.1', ok));
  f.url = `http://127.0.0.1:${(f.server.address() as AddressInfo).port}`;
  return f;
}

describe('copie de l\'index Typesense', () => {
  let dir: string; let fake: Fake;
  const mod = () => ({ url: fake.url, keyFile: join(dir, 'cle.txt'), machine: 'poste' });
  const fill = (name: string, docs: Record<string, unknown>[]): void => { fake.data.set(name, new Map(docs.map((d) => [String(d.id), JSON.stringify(d)]))); };
  beforeEach(async () => { dir = mkdtempSync(join(tmpdir(), 'sd-backup-')); fake = await fakeTypesense(); delete process.env.SD_SEARCH_KEY; });
  afterEach(async () => { await new Promise((ok) => fake.server.close(ok)); rmSync(dir, { recursive: true, force: true }); delete process.env.SD_SEARCH_KEY; });

  it('backupKey : la variable d\'environnement, sinon la première ligne du fichier, sinon rien', async () => {
    expect(await backupKey(mod())).toBe('');
    writeFileSync(join(dir, 'cle.txt'), '﻿  cle-du-fichier \r\nautre ligne\r\n');
    expect(await backupKey(mod())).toBe('cle-du-fichier');
    process.env.SD_SEARCH_KEY = ' cle-env ';
    expect(await backupKey(mod())).toBe('cle-env');
    expect(await backupKey({ url: fake.url, keyFile: '', machine: '' })).toBe('cle-env');
  });

  it('exportIndex : un fichier par collection qui existe, une ligne par document', async () => {
    fill(SESSIONS, [{ id: 'poste.a', session: 'a', title: 'Export des factures' }]);
    fill(COLLECTION, [{ id: 'poste.a.0', session: 'a', text: 'bonjour' }, { id: 'poste.a.1', session: 'a', text: 'é à ü' }, { id: 'poste.a.2', session: 'a', text: 'fin' }]);
    const out = join(dir, 'copie', 'du-jour');
    const done = await exportIndex(mod(), 'la-cle', out);
    expect(done).toEqual([{ collection: SESSIONS, documents: 1, file: join(out, SESSIONS + '.jsonl') }, { collection: COLLECTION, documents: 3, file: join(out, COLLECTION + '.jsonl') }]);
    expect(readFileSync(join(out, COLLECTION + '.jsonl'), 'utf8').split('\n').map((l) => (JSON.parse(l) as { text: string }).text)).toEqual(['bonjour', 'é à ü', 'fin']);
    expect(readdirSync(out).sort()).toEqual([COLLECTION + '.jsonl', SESSIONS + '.jsonl'].sort());
    expect(new Set(fake.keys)).toEqual(new Set(['la-cle']));
  });

  it('exportIndex : une collection absente est passée, une collection vide donne un fichier vide', async () => {
    fill(SESSIONS, []);
    const done = await exportIndex(mod(), 'la-cle', dir);
    expect(done).toEqual([{ collection: SESSIONS, documents: 0, file: join(dir, SESSIONS + '.jsonl') }]);
    expect(await exportIndex({ ...mod(), url: fake.url + '/nulle-part' }, 'la-cle', join(dir, 'vide'))).toEqual([]);
  });

  it('importIndex : recrée la collection qui manque, crée ce qui manque, ne remplace rien', async () => {
    writeFileSync(join(dir, SESSIONS + '.jsonl'), [{ id: 'poste.a', title: 'de la copie' }, { id: 'poste.b', title: 'purgée depuis' }].map((d) => JSON.stringify(d)).join('\n'));
    writeFileSync(join(dir, COLLECTION + '.jsonl'), JSON.stringify({ id: 'poste.b.0', text: 'ce qui restait' }) + '\r\n\r\n');
    fill(SESSIONS, [{ id: 'poste.a', title: 'plus récente' }]);
    const done = await importIndex(mod(), 'la-cle', dir);
    expect(done).toEqual([{ collection: SESSIONS, created: 1, kept: 1, refused: 0 }, { collection: COLLECTION, created: 1, kept: 0, refused: 0 }]);
    expect(JSON.parse(fake.data.get(SESSIONS)!.get('poste.a')!)).toEqual({ id: 'poste.a', title: 'plus récente' });
    expect([...fake.data.get(SESSIONS)!.keys()]).toEqual(['poste.a', 'poste.b']);
    expect([...fake.data.get(COLLECTION)!.keys()]).toEqual(['poste.b.0']);
    expect(fake.calls).toContain('POST /collections');
    expect(fake.calls.filter((c) => c.includes('/documents/import')).every((c) => c.endsWith('?action=create'))).toBe(true);
  });

  it('importIndex : un aller-retour rend les mêmes documents ; un dossier sans export ne fait rien', async () => {
    fill(SESSIONS, [{ id: 'poste.a', title: 'A' }]);
    fill(COLLECTION, Array.from({ length: 1203 }, (_, i) => ({ id: 'poste.a.' + i, text: 'message ' + i })));
    await exportIndex(mod(), 'la-cle', dir);
    const before = new Map([...fake.data].map(([k, v]) => [k, new Map(v)]));
    fake.data.clear(); fake.calls.length = 0;
    expect(await importIndex(mod(), 'la-cle', dir)).toEqual([{ collection: SESSIONS, created: 1, kept: 0, refused: 0 }, { collection: COLLECTION, created: 1203, kept: 0, refused: 0 }]);
    expect(fake.data).toEqual(before);
    // Par paquets : jamais tout l'index dans une seule demande.
    expect(fake.calls.filter((c) => c.startsWith(`POST /collections/${COLLECTION}/documents/import`)).length).toBe(3);
    expect(await importIndex(mod(), 'la-cle', join(dir, 'rien'))).toEqual([]);
  });

  it('importIndex : une ligne que le serveur refuse est comptée, pas tue', async () => {
    writeFileSync(join(dir, SESSIONS + '.jsonl'), JSON.stringify({ id: 'poste.a' }) + '\npas du json\n');
    expect(await importIndex(mod(), 'la-cle', dir)).toEqual([{ collection: SESSIONS, created: 1, kept: 0, refused: 1 }]);
  });

  it('les collections copiées sont celles de la recherche, les fiches d\'abord', () => {
    expect(BACKED.map((b) => b.name)).toEqual([SESSIONS, COLLECTION]);
  });
});
