// Préchauffage de l'index de recherche (Search.warm) : il met l'index en mémoire sans figer la boucle d'événements.
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { INDEX_FORMAT, Search } from '../src/search.ts';
import type { Dashboard } from '../src/state.ts';

let dir = '';
const search = (): Search => new Search({ sf: () => dir } as unknown as Dashboard);
const put = (name: string, text: string): void => writeFileSync(join(dir, name), text, 'utf8');

beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'sd-warm-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

describe('préchauffage de l\'index de recherche', () => {
  it('lit chaque .norm, et seulement eux', async () => {
    put('a.norm', 'bonjour\r\n'); put('b.norm', 'au revoir\r\n'); put('a.txt', 'x\tuser\tBonjour\r\n'); put('manifest.json', '{}');
    expect(await search().warm()).toBe(2);
  });

  it('la recherche qui suit lit la mémoire, pas le disque', async () => {
    put('a.norm', 'bonjour\r\n');
    const s = search();
    await s.warm();
    // Même taille, autre contenu : seul un fichier relu ferait trouver « bonsoir ».
    put('a.norm', 'bonsoir\r\n');
    expect((await s.searchDir(['bonjour'])).map((h) => h.id)).toEqual(['a']);
    expect(await s.searchDir(['bonsoir'])).toEqual([]);
  });

  it('un fichier que le manifeste dit indexé plus loin est relu par la recherche', async () => {
    put('a.norm', 'bonjour\r\n'); put('manifest.json', JSON.stringify({ 'p/a.jsonl': { id: 'a', offset: 10 } }));
    const s = search();
    await s.warm();
    put('a.norm', 'bonjour\r\nbonsoir\r\n');
    // manifeste inchangé : la mémoire fait foi, aucun fichier n'est revu
    expect(await s.searchDir(['bonsoir'])).toEqual([]);
    put('manifest.json', JSON.stringify({ 'p/a.jsonl': { id: 'a', offset: 20 } }));
    utimesSync(join(dir, 'manifest.json'), new Date(), new Date(Date.now() + 5000));
    expect((await s.searchDir(['bonsoir'])).map((h) => h.id)).toEqual(['a']);
  });

  it('un fichier arrivé depuis est lu, un fichier disparu est oublié', async () => {
    put('a.norm', 'bonjour\r\n');
    const s = search();
    await s.warm();
    put('b.norm', 'bonjour\r\n'); rmSync(join(dir, 'a.norm'));
    expect((await s.searchDir(['bonjour'])).map((h) => h.id)).toEqual(['b']);
  });

  it('deux recherches en même temps partagent la même passe de lecture', async () => {
    put('a.norm', 'bonjour\r\n');
    const s = search();
    const one = s.sync(), two = s.sync();
    expect(two).toBe(one);
    expect(await one).toEqual(['a.norm']);
  });

  it('find : passages et compte, sans relire le transcript d\'une session déjà connue', async () => {
    put('a.norm', 'bonjour le monde\r\nau revoir\r\n'); put('a.txt', 'T1\tuser\tBonjour le monde\r\nT2\tassistant\tAu revoir\r\n');
    put('manifest.json', JSON.stringify({ 'p/a.jsonl': { id: 'a', offset: 10 } }));
    const d = { sf: () => dir, metaCache: new Map([['a', { len: 10, title: 'Titre', cwd: 'dossier' }]]), meta: () => { throw new Error('transcript relu'); }, sessionTags: () => null };
    const r = await new Search(d as unknown as Dashboard).find('Bonjour');
    expect(r).toMatchObject({ indexed: 1, total: 1, sessions: 1, hits: [{ sessionId: 'a', title: 'Titre', cwd: 'dossier', count: 1, last: 'T1', snippets: [{ at: 'T1', role: 'user', text: 'Bonjour le monde' }] }] });
  });

  it('un fichier déjà en mémoire n\'est pas relu', async () => {
    put('a.norm', 'bonjour\r\n'); put('b.norm', 'bonsoir\r\n');
    const s = search();
    await s.searchDir(['bonjour']);
    expect(await s.warm()).toBe(0);
  });

  it('le BOM est retiré, comme à la lecture d\'une recherche', async () => {
    put('a.norm', '﻿bonjour\r\n');
    const s = search();
    await s.warm();
    expect((await s.searchDir(['bonjour']))[0]!.norm.charCodeAt(0)).toBe('b'.charCodeAt(0));
  });

  it('rend la main entre deux fichiers', async () => {
    for (let i = 0; i < 30; i++) put(`f${i}.norm`, 'bonjour\r\n');
    let turns = 0; let done = false;
    const spin = (): void => { if (!done) { turns++; setImmediate(spin); } };
    setImmediate(spin);
    expect(await search().warm()).toBe(30);
    done = true;
    expect(turns).toBeGreaterThan(5);
  });

  it('dossier absent : rien, sans erreur', async () => {
    rmSync(dir, { recursive: true, force: true });
    expect(await search().warm()).toBe(0);
  });
});

describe('indexation des transcripts', () => {
  it('un message pris en cours de tour (pièce « queued_command ») est indexé comme un message de la personne', async () => {
    const projects = join(dir, 'projects'), index = join(dir, 'index');
    mkdirSync(join(projects, 'p'), { recursive: true });
    const taken = (prompt: unknown, kind: string, more: Record<string, unknown> = {}): string => JSON.stringify({ parentUuid: 'p', isSidechain: false, type: 'attachment', attachment: { type: 'queued_command', prompt, origin: { kind }, timestamp: '2026-11-18T08:00:00.000Z' }, ...more });
    writeFileSync(join(projects, 'p', 'abc.jsonl'), [
      JSON.stringify({ type: 'user', timestamp: '2026-11-18T07:00:00.000Z', message: { content: 'premier message' } }),
      taken('pris   en cours de tour', 'human'),
      taken([{ type: 'text', text: 'avec une capture' }, { type: 'image' }], 'human'),
      taken('<task-notification>fin</task-notification>', 'task-notification'),
      taken('chez un sous-agent', 'human', { isSidechain: true }),
    ].join('\n') + '\n', 'utf8');
    await new Search({ sf: () => index, projectsDir: projects } as unknown as Dashboard).index();
    expect(readFileSync(join(index, 'abc.txt'), 'utf8').split('\r\n').filter(Boolean)).toEqual([
      '2026-11-18T07:00:00.000Z\tuser\tpremier message',
      '2026-11-18T08:00:00.000Z\tuser\tpris en cours de tour',
      '2026-11-18T08:00:00.000Z\tuser\tavec une capture',
    ]);
  });
  it('un transcript indexé sous un ancien format est relu en entier, une fois ; ensuite seule la suite est lue', async () => {
    const projects = join(dir, 'projects'), index = join(dir, 'index'), file = join(projects, 'p', 'abc.jsonl');
    mkdirSync(join(projects, 'p'), { recursive: true }); mkdirSync(index);
    const said = (t: string): string => JSON.stringify({ type: 'user', timestamp: 'T', message: { content: t } }) + '\n';
    writeFileSync(file, said('premier message') + said('second message'), 'utf8');
    const lines = (): string[] => readFileSync(join(index, 'abc.txt'), 'utf8').split('\r\n').filter(Boolean);
    const manifest = (): Record<string, { id: string; offset: number; v?: number }> => JSON.parse(readFileSync(join(index, 'manifest.json'), 'utf8'));
    const run = (): Promise<void> => new Search({ sf: () => index, projectsDir: projects } as unknown as Dashboard).index();
    // ce que l'ancien indexeur avait laissé : un index incomplet, tout le fichier noté comme lu, pas de format
    const size = readFileSync(file).length;
    writeFileSync(join(index, 'abc.txt'), 'T\tuser\tsecond message\r\n', 'utf8'); writeFileSync(join(index, 'abc.norm'), 'second message\r\n', 'utf8');
    writeFileSync(join(index, 'manifest.json'), JSON.stringify({ [file]: { id: 'abc', offset: size } }), 'utf8');
    await run();
    expect(lines()).toEqual(['T\tuser\tpremier message', 'T\tuser\tsecond message']);
    expect(manifest()[file]).toEqual({ id: 'abc', offset: size, v: INDEX_FORMAT });
    // au format courant : rien n'est relu, la suite s'ajoute
    writeFileSync(join(index, 'abc.txt'), 'gardé\r\n', 'utf8');
    await run();
    expect(lines()).toEqual(['gardé']);
    appendFileSync(file, said('troisième message'), 'utf8');
    await run();
    expect(lines()).toEqual(['gardé', 'T\tuser\ttroisième message']);
  });
  it('ce que l\'indexeur vient d\'écrire se trouve à la recherche suivante, dans le même serveur', async () => {
    const projects = join(dir, 'projects'), index = join(dir, 'index'), file = join(projects, 'p', 'abc.jsonl');
    mkdirSync(join(projects, 'p'), { recursive: true });
    const said = (t: string): string => JSON.stringify({ type: 'user', timestamp: 'T', message: { content: t } }) + '\n';
    writeFileSync(file, said('premier message'), 'utf8');
    const s = new Search({ sf: () => index, projectsDir: projects } as unknown as Dashboard);
    await s.index();
    expect((await s.searchDir(['premier'])).map((h) => h.id)).toEqual(['abc']);
    appendFileSync(file, said('deuxième message'), 'utf8');
    await s.index();
    expect((await s.searchDir(['deuxieme'])).map((h) => h.id)).toEqual(['abc']);
  });
});
