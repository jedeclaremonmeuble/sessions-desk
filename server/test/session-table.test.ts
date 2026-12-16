// Toutes les sessions en tableau (session-table.ts) : la requête lue de l'adresse, la recherche demandée à Typesense,
// la réponse lue — et la route entière contre un faux serveur HTTP. Aucun Typesense n'est lancé par les tests.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Search } from '../src/search.ts';
import { RemoteSearch, SESSIONS, type SearchModule } from '../src/search-remote.ts';
import { PER_PAGE, readTable, seenSort, sessionTable, tableQuery, tableSearch } from '../src/session-table.ts';
import type { Dashboard } from '../src/state.ts';

const A = '11111111-aaaa-4aaa-8aaa-111111111111', B = '22222222-bbbb-4bbb-8bbb-222222222222';
const q = (s: string): ReturnType<typeof tableQuery> => tableQuery(new URLSearchParams(s));

describe('la requête du tableau', () => {
  it('par défaut : toutes les sessions, la plus récemment active d\'abord, première page', () => {
    expect(q('')).toEqual({ q: '', sort: 'last', dir: 'desc', state: 'all', days: 0, repo: '', machine: '', tag: '', model: '', active: '', page: 1, open: [] });
  });
  it('les valeurs lues sont bornées ; ce qui ne se lit pas prend la valeur par défaut', () => {
    const t = q(`q=${encodeURIComponent('  export   factures ')}&sort=first&dir=asc&state=open&days=30&repo=depot&machine=poste-2&tag=hd:hd-111111&page=3&open=${A},pas un id,${A},${B}`);
    expect(t).toEqual({ q: 'export factures', sort: 'first', dir: 'asc', state: 'open', days: 30, repo: 'depot', machine: 'poste-2', tag: 'hd:hd-111111', model: '', active: '', page: 3, open: [A, B] });
    expect(q('sort=nimporte&dir=x&state=y&days=-4&page=0')).toMatchObject({ sort: 'last', dir: 'desc', state: 'all', days: 0, page: 1 });
    expect(q('days=99999&page=99999')).toMatchObject({ days: 3650, page: 1000 });
    expect(q('repo=' + encodeURIComponent('a`b')).repo).toBe('');
    expect(q('repo=' + encodeURIComponent(' depot , autre,,depot,a`b')).repo).toBe('depot,autre');
    expect(q('repo=' + Array.from({ length: 30 }, (_, i) => 'd' + i).join(',')).repo.split(',')).toHaveLength(20);
    expect(q('q=' + 'x'.repeat(300)).q).toHaveLength(200);
  });
  it('la pertinence ne se demande qu\'avec des mots', () => {
    expect(q('sort=match').sort).toBe('last');
    expect(q('sort=match&q=export').sort).toBe('match');
  });
});

describe('la recherche demandée à Typesense', () => {
  const now = Date.UTC(2026, 11, 9);
  it('sans filtre : toutes les fiches, sans clé de filtre, triées et comptées par valeur', () => {
    const s = tableSearch(q(''), now)!;
    expect(s).toMatchObject({ collection: SESSIONS, q: '*', sort_by: 'last:desc', facet_by: 'repo,machine,tags,model', per_page: PER_PAGE, page: 1 });
    expect(s).not.toHaveProperty('filter_by');
  });
  it('chaque filtre s\'ajoute ; la période porte sur la dernière activité', () => {
    const s = tableSearch(q(`q=export&repo=depot&machine=poste-2&tag=hd:hd-111111&days=7&sort=first&dir=asc`), now)!;
    expect(s.q).toBe('export');
    expect(s.filter_by).toBe(`repo:=\`depot\` && machine:=\`poste-2\` && tags:=\`hd:hd-111111\` && last:>=${now - 7 * 86400000}`);
    expect(s.sort_by).toBe('first:asc,last:desc');
    // Plusieurs dépôts : l'un d'eux suffit.
    expect(tableSearch(q('repo=depot,autre&machine=poste-2'), now)!.filter_by).toBe('repo:=[`depot`,`autre`] && machine:=`poste-2`');
    expect(tableSearch(q('q=export&sort=match'), now)!.sort_by).toBe('_text_match(buckets: 10):desc,last:desc');
  });
  it('tri sur le relevé (tokens, coût, messages) et filtre de modèle ; un tri inconnu revient à la dernière activité', () => {
    expect(tableSearch(q('sort=tokens'), now)!.sort_by).toBe('tokens:desc,last:desc');
    expect(tableSearch(q('sort=usd&dir=asc'), now)!.sort_by).toBe('usd:asc,last:desc');
    expect(tableSearch(q('sort=msgs'), now)!.sort_by).toBe('msgs:desc,last:desc');
    expect(tableSearch(q('sort=worked&dir=asc'), now)!.sort_by).toBe('worked:asc,last:desc');
    expect(q('sort=title').sort).toBe('last');
    expect(tableSearch(q('model=claude-opus-4-5'), now)!.filter_by).toBe('model:=`claude-opus-4-5`');
    // Durée active : moins de 5 min, ou au moins N minutes ; une valeur inconnue n'est pas un filtre.
    expect(tableSearch(q('active=lt5'), now)!.filter_by).toBe('worked:<300000');
    expect(tableSearch(q('active=120&repo=depot'), now)!.filter_by).toBe('repo:=`depot` && worked:>=7200000');
    expect([q('active=7').active, q('active=lt5').active, q('active=480').active]).toEqual(['', 'lt5', '480']);
  });
  it('dernière consultation : un rang par session, ce qui n\'est pas une session écarté ; aucune connue, la dernière activité', () => {
    const seen = [{ k: B, at: 20 }, { k: 'hd:1', at: 15 }, { k: A, at: 10 }];
    expect(tableSearch(q('sort=seen'), now, seen)!.sort_by).toBe(`_eval([(session:=\`${B}\`):2,(session:=\`${A}\`):1]):desc,last:desc`);
    expect(seenSort(seen, 'asc')).toBe(`_eval([(session:=\`${A}\`):2,(session:=\`${B}\`):1]):desc,last:desc`);
    expect(tableSearch(q('sort=seen&dir=asc'), now)!.sort_by).toBe('last:desc');
  });
  it('ouvertes ou fermées : par la liste des ouvertes que la page envoie', () => {
    expect(tableSearch(q(`state=open&open=${A},${B}`), now)!.filter_by).toBe(`session:=[\`${A}\`,\`${B}\`]`);
    expect(tableSearch(q(`state=closed&open=${A}`), now)!.filter_by).toBe(`session:!=[\`${A}\`]`);
    // Aucune ouverte : rien à demander pour les ouvertes, toutes pour les fermées.
    expect(tableSearch(q('state=open'), now)).toBeNull();
    expect(tableSearch(q('state=closed'), now)).not.toHaveProperty('filter_by');
  });
});

describe('la réponse lue', () => {
  it('les lignes, les PR et tags de la fiche, ce poste rendu par \'\' ; les facettes', () => {
    const r = readTable({
      found: 120,
      hits: [
        { document: { session: A, machine: 'ici', repo: 'depot', title: 'Export', cwd: 'C:/code/depot', prs: ['#12 https://github.com/exemple/depot/pull/12', 'illisible'], tags: ['hd:hd-111111'], last: 2000, first: 1000 } },
        { document: { session: B, machine: 'poste-2', title: 'Autre', last: 3000, purged: true, tokens: 1500, tin: 10, tcw: 100, tcr: 1300, tout: 90, model: 'claude-opus-4-5', msgs: 4, tools: 12, compacts: 1, usd: 0.42, added: 7, removed: 2, apims: 30000, worked: 120000, turns: 3, span: 7200000 } },
        { document: { title: 'sans identifiant' } },
      ],
      facet_counts: [{ field_name: 'repo', counts: [{ value: 'depot', count: 3 }, { value: '', count: 1 }] }, { field_name: 'tags', counts: [{ value: 'hd:hd-111111', count: 2 }] }, { field_name: 'autre', counts: [] }],
    }, 'ici');
    expect(r.rows).toEqual([
      { sessionId: A, machine: '', title: 'Export', cwd: 'C:/code/depot', repo: 'depot', prs: [{ n: 12, url: 'https://github.com/exemple/depot/pull/12' }], tags: ['hd:hd-111111'], last: 2000, first: 1000, seen: 0, purged: false, stats: null },
      { sessionId: B, machine: 'poste-2', title: 'Autre', cwd: '', repo: '', prs: [], tags: [], last: 3000, first: 0, seen: 0, purged: true,
        stats: { tokens: 1500, tin: 10, tcw: 100, tcr: 1300, tout: 90, model: 'claude-opus-4-5', msgs: 4, tools: 12, compacts: 1, usd: 0.42, added: 7, removed: 2, apims: 30000, worked: 120000, turns: 3, span: 7200000 } },
    ]);
    expect(r.found).toBe(120);
    expect(r.pages).toBe(3);
    expect(r.facets).toEqual({ repo: [{ v: 'depot', n: 3 }], machine: [], tags: [{ v: 'hd:hd-111111', n: 2 }], model: [] });
  });
  it('une réponse vide ou mal formée ne casse rien', () => {
    expect(readTable(null, 'ici')).toEqual({ rows: [], found: 0, pages: 0, facets: { repo: [], machine: [], tags: [], model: [] } });
  });
});

describe('la route contre un serveur', () => {
  let server: Server, url = '', status = 200, asked: Record<string, unknown>[] = [], all: Record<string, unknown>[] = [], older = false, dir = '';
  const answer = { found: 1, hits: [{ document: { session: A, machine: 'poste', title: 'Export', last: 5 } }], facet_counts: [] };
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'sd-table-')); writeFileSync(join(dir, 'cle.txt'), 'cle-de-test\n', 'utf8'); status = 200; asked = []; all = []; older = false;
    delete process.env.SD_SEARCH_KEY;
    server = createServer((req, res) => {
      let body = ''; req.on('data', (c) => { body += c; }).on('end', () => {
        res.statusCode = req.headers['x-typesense-api-key'] === 'cle-de-test' ? status : 401;
        if (req.url === '/multi_search') { asked = (JSON.parse(body) as { searches: Record<string, unknown>[] }).searches; all.push(...asked); }
        // `older` : une collection créée avant les champs du relevé refuse ce qui les nomme (404 dans la réponse).
        const refused = older && /model|tokens|usd|msgs/.test(String(asked[0]?.facet_by) + String(asked[0]?.sort_by) + String(asked[0]?.filter_by));
        res.end(JSON.stringify(res.statusCode === 200 ? { results: [refused ? { code: 404, error: 'champ inconnu' } : answer] } : { message: 'non' }));
      });
    });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterEach(async () => { await new Promise((ok) => server.close(ok)); rmSync(dir, { recursive: true, force: true }); });
  const rs = (): RemoteSearch => new RemoteSearch(new Search({ sf: () => dir } as unknown as Dashboard));
  const mod = (): SearchModule => ({ url, keyFile: join(dir, 'cle.txt'), machine: 'poste' });

  it('Typesense répond : les lignes, le moteur, ce poste nommé', async () => {
    const r = await sessionTable(rs(), mod(), q('q=export'));
    expect(r).toMatchObject({ engine: 'typesense', self: 'poste', page: 1, found: 1, rows: [{ sessionId: A, machine: '', title: 'Export' }] });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ collection: SESSIONS, q: 'export' });
  });
  it('la dernière consultation de ce poste est rendue sur la ligne', async () => {
    expect(await sessionTable(rs(), mod(), q('sort=seen'), [{ k: A, at: 42 }])).toMatchObject({ rows: [{ sessionId: A, seen: 42 }] });
    expect(await sessionTable(rs(), mod(), q(''))).toMatchObject({ rows: [{ sessionId: A, seen: 0 }] });
  });
  it('module éteint, clé refusée, serveur en panne ou injoignable : la page dresse le tableau, la réponse dit pourquoi', async () => {
    expect(await sessionTable(rs(), null, q(''))).toEqual({ engine: 'local', fallback: 'off' });
    expect(await sessionTable(rs(), { ...mod(), keyFile: join(dir, 'absente.txt') }, q(''))).toEqual({ engine: 'local', fallback: 'key' });
    status = 502; expect(await sessionTable(rs(), mod(), q(''))).toEqual({ engine: 'local', fallback: 'unreachable' });
    status = 404; expect(await sessionTable(rs(), mod(), q(''))).toEqual({ engine: 'local', fallback: 'empty' });
    status = 400; expect(await sessionTable(rs(), mod(), q(''))).toEqual({ engine: 'local', fallback: 'error' });
    expect(await sessionTable(rs(), { ...mod(), url: 'http://127.0.0.1:1' }, q(''))).toEqual({ engine: 'local', fallback: 'unreachable' });
  });
  it('collection d\'avant le relevé : la recherche est refaite sans lui ; un filtre de modèle dit l\'échec', async () => {
    older = true;
    expect(await sessionTable(rs(), mod(), q('sort=tokens'))).toMatchObject({ engine: 'typesense', found: 1 });
    expect(all).toHaveLength(2);
    expect(all[1]).toMatchObject({ facet_by: 'repo,machine,tags', sort_by: 'last:desc' });
    all = [];
    expect(await sessionTable(rs(), mod(), q('model=claude-opus-4-5'))).toEqual({ engine: 'local', fallback: 'empty' });
    expect(all).toHaveLength(1);
  });
  it('les ouvertes seulement, aucune ouverte : rien n\'est demandé', async () => {
    expect(await sessionTable(rs(), mod(), q('state=open'))).toMatchObject({ engine: 'typesense', rows: [], found: 0 });
    expect(asked).toEqual([]);
  });
});
