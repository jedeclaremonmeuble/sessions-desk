// Préchauffage de l'index de recherche (Search.warm) : il met l'index en mémoire sans figer la boucle d'événements.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Search } from '../src/search.ts';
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
    expect(s.searchDir(['bonjour']).map((h) => h.id)).toEqual(['a']);
    expect(s.searchDir(['bonsoir'])).toEqual([]);
  });

  it('un fichier qui a grossi depuis est relu par la recherche', async () => {
    put('a.norm', 'bonjour\r\n');
    const s = search();
    await s.warm();
    put('a.norm', 'bonjour\r\nbonsoir\r\n');
    expect(s.searchDir(['bonsoir']).map((h) => h.id)).toEqual(['a']);
  });

  it('un fichier déjà en mémoire n\'est pas relu', async () => {
    put('a.norm', 'bonjour\r\n'); put('b.norm', 'bonsoir\r\n');
    const s = search();
    s.searchDir(['bonjour']);
    expect(await s.warm()).toBe(0);
  });

  it('le BOM est retiré, comme à la lecture d\'une recherche', async () => {
    put('a.norm', '﻿bonjour\r\n');
    const s = search();
    await s.warm();
    expect(s.searchDir(['bonjour'])[0]!.norm.charCodeAt(0)).toBe('b'.charCodeAt(0));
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
});
