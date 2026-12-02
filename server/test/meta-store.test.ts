// Cache des sessions gardé sur disque (meta-store.ts) : ce qu'un serveur savait des conversations est repris par le
// suivant, qui ne relit que les transcripts qui ont changé.
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { Config } from '../src/config.ts';
import type { Driver } from '../src/driver.ts';
import { META_SOURCES, metaStamp, packMeta, parseMeta } from '../src/meta-store.ts';
import { Dashboard, type Meta } from '../src/state.ts';

const meta = (o: Partial<Meta> = {}): Meta => ({ path: 'p/a.jsonl', len: 120, title: 'Titre', pr: 12, prUrl: 'https://example.com/pull/12', cwd: 'dossier', reply: 'fini', tokens: 4000, model: 'claude-test-9', wt: null, recette: false, queued: [{ at: 'T', text: 'ensuite' }], quiet: { at: 5, why: 'rien de neuf' }, createdAt: 1000, workCites: [{ cwd: ['dossier'], tools: [], tool: false }], ...o });

describe('texte du cache', () => {
  test('aller-retour : tout est repris, sauf la génération des worktrees', () => {
    const m = meta({ customTitle: 'À la main', workGen: 7, replyAt: 1234 });
    const back = parseMeta(packMeta(new Map([['a', m]]), 's1'), 's1');
    const { workGen: _gen, ...want } = m;
    expect([...back]).toEqual([['a', want]]);
    expect(back.get('a')!.workGen).toBeUndefined();
  });
  test('une session jamais lue (len -1) ou sans transcript n\'est pas écrite', () => {
    const text = packMeta(new Map([['a', meta({ len: -1 })], ['b', meta({ path: null })], ['c', meta()]]), 's1');
    expect([...parseMeta(text, 's1').keys()]).toEqual(['c']);
  });
  test('autre empreinte, fichier absent ou illisible : rien', () => {
    const text = packMeta(new Map([['a', meta()]]), 's1');
    expect(parseMeta(text, 's2').size).toBe(0);
    expect(parseMeta(null, 's1').size).toBe(0);
    expect(parseMeta('{"stamp":"s1","sessions":[', 's1').size).toBe(0);
    expect(parseMeta('{"stamp":"s1","sessions":[1]}', 's1').size).toBe(0);
  });
  test('une entrée mal formée est sautée seule', () => {
    const j = JSON.parse(packMeta(new Map([['a', meta()], ['b', meta()], ['c', meta()], ['d', meta()]]), 's1'));
    j.sessions.a.len = 'grand'; j.sessions.b.queued = [{ text: 3 }]; j.sessions.d.workCites = [{ cwd: 'x', tools: [], tool: false }];
    expect([...parseMeta(JSON.stringify(j), 's1').keys()]).toEqual(['c']);
  });
  test('empreinte : elle suit le contenu des fichiers qui calculent un Meta, pas leurs fins de ligne', () => {
    const files = (over: Record<string, string> = {}) => (n: string): string => over[n] ?? `contenu de ${n}\nfin`;
    const base = metaStamp(files());
    expect(metaStamp(files())).toBe(base);
    expect(metaStamp(files({ 'quiet.ts': 'contenu de quiet.ts\r\nfin' }))).toBe(base);
    for (const n of META_SOURCES) expect(metaStamp(files({ [n]: 'autre' }))).not.toBe(base);
    expect(metaStamp()).toMatch(/^[0-9a-f]{40}$/);
  });
});

describe('d\'un serveur au suivant', () => {
  let root = '';
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'sd-meta-')); mkdirSync(join(root, 'projects', 'p'), { recursive: true }); });
  afterEach(() => { rmSync(root, { recursive: true, force: true }); });
  const board = (): Dashboard => new Dashboard({ claude: root, allowWrite: false, noBackground: true, suffix: '' } as unknown as Config, {} as Driver);
  const titled = (t: string): string => JSON.stringify({ type: 'ai-title', aiTitle: t }) + '\n';
  const ID = '00000000-0000-4000-8000-000000000001';

  test('le serveur suivant reprend le cache sans relire un transcript inchangé, et relit celui qui a changé', async () => {
    const file = join(root, 'projects', 'p', `${ID}.jsonl`);
    writeFileSync(file, titled('Premier titre'), 'utf8');
    const one = board();
    expect(one.meta(ID, file).title).toBe('Premier titre');
    await one.saveMeta(1_000_000);
    expect(existsSync(one.metaFile)).toBe(true);

    // Même taille, autre contenu : seul un transcript relu donnerait « Seconde titre ».
    writeFileSync(file, titled('Seconde titre'), 'utf8');
    const two = board();
    expect(two.metaCache.get(ID)?.title).toBe('Premier titre');
    expect(two.meta(ID, file).title).toBe('Premier titre');

    appendFileSync(file, titled('Troisième titre'), 'utf8');
    expect(two.meta(ID, file).title).toBe('Troisième titre');
  });

  test('écriture : seulement si quelque chose a changé, à l\'échéance, et à l\'arrêt', async () => {
    const file = join(root, 'projects', 'p', `${ID}.jsonl`);
    writeFileSync(file, titled('Titre'), 'utf8');
    const d = board();
    await d.saveMeta(1_000_000);
    expect(existsSync(d.metaFile)).toBe(false);          // rien lu : rien à écrire
    d.meta(ID, file);
    await d.saveMeta(1_000_000);
    expect(readFileSync(d.metaFile, 'utf8')).toContain('"Titre"');
    rmSync(d.metaFile);
    await d.saveMeta(1_000_000 + 600_000); d.saveMetaNow();
    expect(existsSync(d.metaFile)).toBe(false);          // déjà écrit, rien de neuf
    appendFileSync(file, titled('Autre titre'), 'utf8'); d.meta(ID, file);
    await d.saveMeta(1_000_000 + 60_000);
    expect(existsSync(d.metaFile)).toBe(false);          // du neuf, mais moins de 5 min après la dernière écriture
    d.saveMetaNow();
    expect(readFileSync(d.metaFile, 'utf8')).toContain('"Autre titre"');   // l'arrêt n'attend pas l'échéance
  });

  test('un cache écrit par un autre code est ignoré', () => {
    const file = join(root, 'projects', 'p', `${ID}.jsonl`);
    writeFileSync(file, titled('Titre'), 'utf8');
    const d = board(); d.meta(ID, file); d.saveMetaNow();
    writeFileSync(d.metaFile, readFileSync(d.metaFile, 'utf8').replace(metaStamp(), 'autre-empreinte'), 'utf8');
    expect(board().metaCache.size).toBe(0);
  });
});
