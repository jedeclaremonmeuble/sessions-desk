// Préchauffage de l'index de recherche (Search.warm) : il met l'index en mémoire sans figer la boucle d'événements.
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { autoTitle, COMMAND_MAX, INDEX_FORMAT, Search, toolLines, worksOn } from '../src/search.ts';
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
    const d = { sf: () => dir, metaCache: new Map([['a', { len: 10, title: 'Titre', cwd: 'dossier' }]]), meta: () => { throw new Error('transcript relu'); }, sessionTags: () => null, reloadTagsManual: () => undefined, tagsManual: new Map() };
    const r = await new Search(d as unknown as Dashboard).find('Bonjour');
    expect(r).toMatchObject({ indexed: 1, total: 1, sessions: 1, hits: [{ sessionId: 'a', title: 'Titre', cwd: 'dossier', count: 1, last: 'T1', snippets: [{ at: 'T1', role: 'user', text: 'Bonjour le monde' }] }] });
  });

  it('find, des filtres de tags seuls : les sessions indexées qui les portent, dernière activité d\'abord, sans passage', async () => {
    const tags = mkdtempSync(join(tmpdir(), 'sd-find-tags-'));
    try {
      const tag = (id: string, t: unknown[]): void => writeFileSync(join(tags, id + '.json'), JSON.stringify({ tags: t }));
      const who = { axis: 'demandeur', v: 'MARTIN Camille', src: 'hd' };
      put('a.norm', 'bonjour\r\n'); put('b.norm', 'bonsoir\r\n'); put('c.norm', 'salut\r\n');
      utimesSync(join(dir, 'a.norm'), new Date(1000000), new Date(1000000)); utimesSync(join(dir, 'b.norm'), new Date(2000000), new Date(2000000));
      put('manifest.json', JSON.stringify({ 'p/a.jsonl': { id: 'a', offset: 1 }, 'p/b.jsonl': { id: 'b', offset: 1 }, 'p/c.jsonl': { id: 'c', offset: 1 } }));
      tag('a', [who]); tag('b', [who, { axis: 'domaine', v: 'Compta', src: 'hd' }]); tag('c', [{ axis: 'demandeur', v: 'DURAND Alex', src: 'hd' }]);
      tag('z', [who]);                                    // taguée mais pas indexée : son transcript n'est pas connu
      writeFileSync(join(tags, '_vocab.json'), '{}');
      const d = { sf: (n: string) => (n === 'session-tags' ? tags : dir), metaCache: new Map(['a', 'b', 'c'].map((id) => [id, { len: 1, title: 'T' + id, cwd: 'dossier' }])),
        meta: () => { throw new Error('transcript relu'); }, reloadTagsManual: () => undefined, tagsManual: new Map([['a', { add: [], remove: [] }]]) };
      const s = new Search(d as unknown as Dashboard);
      const r = await s.find('demandeur:martin-camille');
      expect(r).toMatchObject({ byTags: true, sessions: 2, total: 0, tags: ['demandeur:martin-camille'] });
      expect((r.hits as { sessionId: string; count: number; snippets: unknown[]; last: string }[]).map((h) => [h.sessionId, h.count, h.snippets.length, h.last])).toEqual([['b', 0, 0, new Date(2000000).toISOString()], ['a', 0, 0, new Date(1000000).toISOString()]]);
      expect((await s.find('demandeur:martin-camille domaine:compta')).sessions).toBe(1);
      expect(await s.find('demandeur:personne')).toMatchObject({ byTags: true, sessions: 0, hits: [] });
      // Un tag retiré par l'étiqueteur (fichier réécrit par renommage) : la recherche suivante ne le rend plus.
      writeFileSync(join(tags, 'b.json.tmp'), JSON.stringify({ tags: [] })); renameSync(join(tags, 'b.json.tmp'), join(tags, 'b.json'));
      utimesSync(tags, new Date(), new Date(Date.now() + 5000));
      expect(((await s.find('demandeur:martin-camille')).hits as { sessionId: string }[]).map((h) => h.sessionId)).toEqual(['a']);
      // Un filtre que seul Typesense applique (date, dépôt, rôle) n'est pas cherché comme un mot : il est écarté, et dit.
      expect(await s.find('demandeur:martin-camille depuis:7j')).toMatchObject({ byTags: true, sessions: 1, ignored: ['depuis:7j'] });
      // Sans filtre ni mot : rien, comme avant.
      expect(await s.find('x')).toMatchObject({ hits: [], total: 0 }); expect((await s.find('x')).byTags).toBeUndefined();
    } finally { rmSync(tags, { recursive: true, force: true }); }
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
  it('les commandes lancées et les fichiers écrits sont indexés, jamais le résultat d\'un outil ni un sous-agent', async () => {
    const projects = join(dir, 'projects'), index = join(dir, 'index');
    mkdirSync(join(projects, 'p'), { recursive: true });
    const says = (content: unknown[], more: Record<string, unknown> = {}): string => JSON.stringify({ type: 'assistant', timestamp: 'T', message: { content }, ...more });
    const use = (name: string, input: unknown): unknown => ({ type: 'tool_use', id: 'x', name, input });
    writeFileSync(join(projects, 'p', 'abc.jsonl'), [
      says([{ type: 'text', text: 'Je regarde.' }, use('Bash', { command: 'git   status\n --short' }), use('Read', { file_path: 'C:/x/lu.ts' })]),
      JSON.stringify({ type: 'user', timestamp: 'T', message: { content: [{ type: 'tool_result', tool_use_id: 'x', content: 'sortie de la commande' }] } }),
      says([use('Edit', { file_path: 'C:/x/src/facture.ts' }), use('Edit', { file_path: 'C:/x/src/facture.ts' }), use('Write', { file_path: 'C:/x/notes.md' }), use('PowerShell', { command: 'npm test' })]),
      says([use('Bash', { command: 'chez un sous-agent' })], { isSidechain: true }),
    ].join('\n') + '\n', 'utf8');
    const s = new Search({ sf: () => index, projectsDir: projects } as unknown as Dashboard);
    await s.index();
    expect(readFileSync(join(index, 'abc.txt'), 'utf8').split('\r\n').filter(Boolean)).toEqual([
      'T\tassistant\tJe regarde.', 'T\ttool\t$ git status --short', 'T\ttool\t✎ C:/x/src/facture.ts', 'T\ttool\t✎ C:/x/notes.md', 'T\ttool\t$ npm test',
    ]);
    expect((await s.searchDir(['facture.ts'])).map((h) => h.id)).toEqual(['abc']);
    expect(await s.searchDir(['sortie'])).toEqual([]);
  });
  it('toolLines : une commande est coupée, une entrée mal formée ne donne rien', () => {
    const seen = new Set<string>();
    expect(toolLines([{ type: 'tool_use', name: 'Bash', input: { command: 'x'.repeat(COMMAND_MAX + 10) } }], seen)[0]!.length).toBe(COMMAND_MAX + 2);
    expect(toolLines([{ type: 'tool_use', name: 'Bash', input: { command: 7 } }, { type: 'tool_use', name: 'Write', input: null }, { type: 'tool_use', name: 'Bash' }, null, { type: 'text', text: '$ faux' }], seen)).toEqual([]);
    expect(toolLines('texte seul', seen)).toEqual([]);
    expect(toolLines([{ type: 'tool_use', name: 'NotebookEdit', input: { notebook_path: 'C:/x/a.ipynb' } }], seen)).toEqual(['✎ C:/x/a.ipynb']);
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
    expect(manifest()[file]).toMatchObject({ id: 'abc', offset: size, v: INDEX_FORMAT });
    // au format courant : rien n'est relu, la suite s'ajoute
    writeFileSync(join(index, 'abc.txt'), 'gardé\r\n', 'utf8');
    await run();
    expect(lines()).toEqual(['gardé']);
    appendFileSync(file, said('troisième message'), 'utf8');
    await run();
    expect(lines()).toEqual(['gardé', 'T\tuser\ttroisième message']);
  });
  it('le relevé de la session suit la lecture : tokens une fois par réponse, outils, messages, compactions, coût', async () => {
    const projects = join(dir, 'projects'), index = join(dir, 'index'), file = join(projects, 'p', 'abc.jsonl');
    mkdirSync(join(projects, 'p'), { recursive: true });
    const usage = { input_tokens: 10, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000, output_tokens: 5 };
    const says = (id: string, content: unknown[], more: Record<string, unknown> = {}): string => JSON.stringify({ type: 'assistant', timestamp: 'T', message: { id, model: 'claude-opus-4-5', usage, content }, ...more }) + '\n';
    const said = (t: string): string => JSON.stringify({ type: 'user', timestamp: 'T', message: { content: t } }) + '\n';
    writeFileSync(file, said('bonjour')
      + says('m1', [{ type: 'text', text: 'Je regarde.' }]) + says('m1', [{ type: 'tool_use', id: 'x', name: 'Read', input: { file_path: 'a' } }])   // une réponse, deux lignes
      + JSON.stringify({ type: 'user', timestamp: 'T', message: { content: [{ type: 'tool_result', tool_use_id: 'x', content: 'lu' }] } }) + '\n'
      + says('s1', [{ type: 'text', text: 'sous-agent' }], { isSidechain: true }), 'utf8');
    const manifest = (): Record<string, { st?: Record<string, unknown> }> => JSON.parse(readFileSync(join(index, 'manifest.json'), 'utf8'));
    const s = new Search({ sf: () => index, projectsDir: projects } as unknown as Dashboard);
    await s.index();
    expect(manifest()[file]!.st).toMatchObject({ ti: 10, tw: 100, tr: 1000, to: 5, m: { 'claude-opus-4-5': 5 }, u: 1, tools: 1, c: 0, w: 0, turns: 0, usd: -1 });
    // La suite s'ajoute au relevé déjà fait ; le dernier coût noté l'emporte.
    appendFileSync(file, JSON.stringify({ parentUuid: 'p', isSidechain: false, type: 'system', subtype: 'compact_boundary', timestamp: '2026-11-18T08:00:00.000Z', compactMetadata: { trigger: 'auto', preTokens: 160000 } }) + '\n'
      + said('ensuite') + says('m2', [{ type: 'text', text: 'Fait.' }])
      + JSON.stringify({ parentUuid: 'p', isSidechain: false, type: 'attachment', uuid: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', timestamp: '2026-11-18T08:01:00.000Z' }) + '\n'
      + JSON.stringify({ parentUuid: 'p', isSidechain: false, type: 'attachment', uuid: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', timestamp: '2026-11-18T08:03:00.000Z' }) + '\n'
      + JSON.stringify({ parentUuid: 'p', isSidechain: false, type: 'system', subtype: 'turn_duration', durationMs: 42000000, messageCount: 6, timestamp: '2026-11-18T08:30:00.000Z', uuid: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' }) + '\n'
      + JSON.stringify({ type: 'cost-state', totalCostUSD: 1.5, totalAPIDuration: 60000, totalToolDuration: 0, totalLinesAdded: 12, totalLinesRemoved: 3, modelUsage: {} }) + '\n'
      + JSON.stringify({ type: 'cost-state', totalCostUSD: 2.25, totalAPIDuration: 90000, totalToolDuration: 0, totalLinesAdded: 20, totalLinesRemoved: 4, modelUsage: {} }) + '\n', 'utf8');
    await s.index();
    expect(manifest()[file]!.st).toMatchObject({ ti: 20, tw: 200, tr: 2000, to: 10, u: 2, tools: 1, c: 1, w: 120000, turns: 1, usd: 2.25, add: 20, del: 4, api: 90000 });
    // La fiche reprend le relevé du manifeste (un tableau de bord réduit à ce que `cards` lit).
    const d = { sf: (n: string) => join(dir, n === 'session-tags' ? 'tags' : 'index'), projectsDir: projects, reloadTagsManual: () => undefined, tagsManual: new Map(), meta: () => ({ len: 0, title: null, cwd: null }) };
    const card = (await new Search(d as unknown as Dashboard).cards(['abc'])).get('abc')!;
    expect(card.stats).toMatchObject({ ti: 20, to: 10, u: 2, c: 1, w: 120000, turns: 1, usd: 2.25 });
    expect(card.last).toBe(Date.parse('2026-11-18T08:30:00.000Z'));   // dernière activité : la dernière ligne datée, pas l'écriture de l'index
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

describe('recherche d\'un ticket', () => {
  it('find : les sessions qui y ont travaillé d\'abord, titrées d\'après leur worktree', async () => {
    const tags = mkdtempSync(join(tmpdir(), 'sd-find-hd-'));
    try {
      const hd = { axis: 'hd', v: 'HD-111111', src: 'prompt' };
      // a : ta session, la plus récente, qui ne fait que citer le ticket ; b : la session automatique qui l'a traité.
      put('a.norm', 'revue de hd-111111\r\n'); put('a.txt', 'T1\tuser\tRevue de HD-111111\r\n');
      put('b.norm', 'correctif hd-111111\r\n'); put('b.txt', 'T2\tassistant\tCorrectif HD-111111\r\n');
      utimesSync(join(dir, 'b.norm'), new Date(1000000), new Date(1000000)); utimesSync(join(dir, 'a.norm'), new Date(2000000), new Date(2000000));
      put('manifest.json', JSON.stringify({ 'C:/p/C--x/a.jsonl': { id: 'a', offset: 1 }, 'C:/p/C--x-worktrees-auto-dev/b.jsonl': { id: 'b', offset: 1 } }));
      writeFileSync(join(tags, 'b.json'), JSON.stringify({ tags: [hd] }));
      const d = { sf: (n: string) => (n === 'session-tags' ? tags : dir), meta: () => { throw new Error('transcript relu'); }, sessionTags: () => null, reloadTagsManual: () => undefined, tagsManual: new Map(),
        metaCache: new Map([['a', { len: 1, title: 'Revue', cwd: 'C:/x' }], ['b', { len: 1, title: null, cwd: 'C:/x/.claude/worktrees/auto-dev-hd-111111/app' }]]) };
      const s = new Search(d as unknown as Dashboard);
      for (const q of ['HD-111111', '111111']) {
        const r = await s.find(q);
        expect(r.worksOn).toBe(1);
        expect((r.hits as { sessionId: string; worksOn: boolean; autoTitle: string | null }[]).map((h) => [h.sessionId, h.worksOn, h.autoTitle])).toEqual([['b', true, 'dev · HD-111111'], ['a', false, null]]);
      }
      // Un mot qui n'est pas le ticket : l'ordre d'avant, rien n'est marqué.
      const r = await s.find('hd');
      expect(r.worksOn).toBeUndefined();
      expect((r.hits as { sessionId: string }[]).map((h) => h.sessionId)).toEqual(['a', 'b']);
      // Par filtre de tag seul aussi, la session automatique porte un titre.
      expect(((await s.find('hd:hd-111111')).hits as { autoTitle: string }[])[0]!.autoTitle).toBe('dev · HD-111111');
    } finally { rmSync(tags, { recursive: true, force: true }); }
  });

  it('worksOn : le ticket entier ou son numéro, jamais un autre axe ni un numéro partiel', () => {
    const tags = [{ axis: 'hd', v: 'HD-111111' }, { axis: 'domaine', v: '222222' }];
    expect(worksOn(tags, ['hd-111111'])).toBe(true);
    expect(worksOn(tags, ['111111'])).toBe(true);
    expect(worksOn(tags, ['hd-111111,'])).toBe(true);
    expect(worksOn(tags, ['11111'])).toBe(false);
    expect(worksOn(tags, ['222222'])).toBe(false);
    expect(worksOn(null, ['111111'])).toBe(false);
  });

  it('autoTitle : le rôle que dit le worktree, puis les tickets', () => {
    expect(autoTitle('C:\\s\\.claude\\worktrees\\auto-dev-hd-111111\\app\\backend', ['HD-111111'])).toBe('dev · HD-111111');
    expect(autoTitle('C:/s/.claude/worktrees/auto-kpi-hd-111111-pr42/app', ['HD-111111'])).toBe('kpi · HD-111111');
    expect(autoTitle('C:/s/.claude/worktrees/auto-analyse/app', ['HD-111111', 'HD-222222'])).toBe('analyse · HD-111111, HD-222222');
    expect(autoTitle('C:/s/.claude/worktrees/auto-analyse/app', [])).toBe('analyse');
    expect(autoTitle('C:/Users/x/AppData/Local/outil', ['HD-111111'])).toBe('HD-111111');
    expect(autoTitle('C:/s/projet', [])).toBeNull();
    expect(autoTitle(null, [])).toBeNull();
  });
});
