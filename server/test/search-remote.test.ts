// Recherche par un serveur Typesense (search-remote.ts) : ce qui part, ce qui est demandé, ce qui est rendu — contre
// un faux serveur HTTP qui tient les documents en mémoire. Aucun Typesense n'est lancé par les tests.
import { appendFileSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Search } from '../src/search.ts';
import { COLLECTION, docsOf, marksOf, parseSearch, plain, readGroups, redact, REDACTED, RemoteSearch, searchParams, TEXT_MAX, type Doc, type SearchModule } from '../src/search-remote.ts';
import { parseModules } from '../src/modules.ts';
import type { Dashboard } from '../src/state.ts';

describe('réglage modules.search', () => {
  it('une adresse http(s) sans chemin est obligatoire', () => {
    expect(parseSearch({ url: 'http://127.0.0.1:8108/' }, '')).toEqual({ url: 'http://127.0.0.1:8108', keyFile: '', machine: '' });
    expect(parseSearch({ url: 'https://poste.example.com', machine: 'Bureau-1' }, 'C:\\k')).toEqual({ url: 'https://poste.example.com', keyFile: 'C:\\k', machine: 'bureau-1' });
    for (const bad of [null, [], {}, { url: '' }, { url: 'ftp://x' }, { url: 'http://x/chemin' }, { url: 'http://x?y=1' }, { url: 'x' }]) expect(parseSearch(bad, '')).toBeNull();
    expect(parseSearch({ url: 'http://x', machine: 'pas un nom' }, '')!.machine).toBe('');
  });
  it('éteint par défaut ; keyFile devient un chemin absolu, une clé écrite dans le réglage n\'est pas lue', () => {
    const env = { home: 'C:\\Users\\x', localAppData: 'C:\\L', temp: 'C:\\T' };
    expect(parseModules({ modules: {} }, env).search).toBeNull();
    const m = parseModules({ modules: { search: { url: 'http://127.0.0.1:8108', keyFile: '~\\cle.txt', apiKey: 'jamais-lue' } } }, env).search!;
    expect(m).toEqual({ url: 'http://127.0.0.1:8108', keyFile: 'C:\\Users\\x\\cle.txt', machine: '' });
  });
});

describe('ce qui part vers l\'index', () => {
  // Les faux jetons sont assemblés ici : écrits d'un bloc, le contrôle des secrets du dépôt les prendrait pour des vrais.
  const fake = { gh: 'gh' + 'p_' + 'A'.repeat(36), sk: 's' + 'k-' + 'ant-' + 'b'.repeat(40), jwt: 'ey' + 'J' + 'a'.repeat(12) + '.' + 'b'.repeat(12) + '.' + 'c'.repeat(8), aws: 'AK' + 'IA' + 'ABCDEFGHIJKLMNOP' };
  it('redact : les formes courantes de jetons sont remplacées, le reste est gardé', () => {
    expect(redact(`pousse avec ${fake.gh} puis ${fake.sk}`)).toBe(`pousse avec ${REDACTED} puis ${REDACTED}`);
    expect(redact(`curl -H "Authorization: Bearer ${'x'.repeat(30)}" https://api.example.com`)).toBe(`curl -H "Authorization: Bearer ${REDACTED}" https://api.example.com`);
    expect(redact(`${fake.jwt} et ${fake.aws}`)).toBe(`${REDACTED} et ${REDACTED}`);
    const name = 'API_' + 'KEY', given = 'abcdefgh' + '1234';
    expect(redact(`${name}=${given} PASSWORD: "motdepasse9"`)).toBe(`${name}=${REDACTED} PASSWORD: "${REDACTED}"`);
    const pem = (edge: string): string => `-----${edge} RSA PRIVATE ` + 'KEY-----';
    expect(redact(`${pem('BEGIN')}\nabc\n${pem('END')} fin`)).toBe(`${REDACTED} fin`);
    const calm = 'le jeton expire demain, password oublié ; token: court';
    expect(redact(calm)).toBe(calm);
  });
  it('docsOf : un document par ligne lisible, numéroté par sa place dans le fichier', () => {
    const d = docsOf('poste', 'abc', ['2026-11-01T10:00:00.000Z\tuser\tBonjour l’export', 'cassée', '\tassistant\t' + 'x'.repeat(TEXT_MAX + 50), `T\tuser\tjeton ${fake.gh}`], 7);
    expect(d.map((x) => [x.id, x.n, x.role, x.at])).toEqual([['poste.abc.7', 7, 'user', Date.parse('2026-11-01T10:00:00.000Z')], ['poste.abc.9', 9, 'assistant', 0], ['poste.abc.10', 10, 'user', 0]]);
    expect(d[0]!.text).toBe('Bonjour l\'export');
    expect(d[1]!.text.length).toBe(TEXT_MAX);
    expect(d[2]!.text).toBe(`jeton ${REDACTED}`);
    expect(plain('l’un ‘et’ l\'autre')).toBe('l\'un \'et\' l\'autre');
    expect(docsOf('poste', 'abc', ['T\ttool\t$ git status', 'T\tautre\tx'], 0).map((x) => x.role)).toEqual(['tool', 'assistant']);
  });
});

describe('ce qui est demandé et rendu', () => {
  it('searchParams : ce poste, groupé par session, pertinence puis date, nombres sans faute tolérée', () => {
    const p = searchParams('factrue l’export', 'po`ste');
    expect(p.get('q')).toBe('factrue l\'export');
    expect(p.get('filter_by')).toBe('machine:=`poste`');
    expect([p.get('group_by'), p.get('group_limit'), p.get('per_page')]).toEqual(['session', '3', '40']);
    expect(p.get('sort_by')).toBe('_text_match(buckets: 10):desc,at:desc');
    expect(p.get('enable_typos_for_numerical_tokens')).toBe('false');
    expect([p.get('include_fields'), p.get('highlight_fields')]).toEqual(['at,role', 'text']);
  });
  it('marksOf : le passage balisé devient un texte et des plages', () => {
    expect(marksOf('les \u0001factures\u0002 de \u0001mars\u0002')).toEqual({ text: 'les factures de mars', marks: [[4, 12], [16, 20]] });
    expect(marksOf('rien')).toEqual({ text: 'rien', marks: [] });
    expect(marksOf('\u0002fin \u0001ouvert')).toEqual({ text: 'fin ouvert', marks: [] });
  });
  it('readGroups : les sessions dans l\'ordre reçu, leurs passages, les comptes', () => {
    const r = readGroups({ found: 2, found_docs: 5, grouped_hits: [
      { group_key: ['b'], found: 4, hits: [{ document: { at: 1000, role: 'user' }, highlight: { text: { snippet: 'un \u0001mot\u0002' } } }, { document: { role: 'autre' }, highlight: { text: { snippet: 'deux' } } }] },
      { group_key: ['a'], found: 1, hits: [{ document: { at: 2000, role: 'assistant' }, highlight: {} }] },
      { group_key: [], hits: [] },
    ] });
    expect(r).toEqual({ sessions: 2, total: 5, hits: [{ sessionId: 'b', count: 4, last: new Date(1000).toISOString(), snippets: [{ at: new Date(1000).toISOString(), role: 'user', text: 'un mot', marks: [[3, 6]] }, { at: '', role: 'assistant', text: 'deux', marks: [] }] }] });
    expect(readGroups(null)).toEqual({ hits: [], sessions: 0, total: 0 });
  });
});

// ── faux Typesense : la collection, l'import, le retrait par filtre, une recherche par mot entier ──
interface Fake { server: Server; url: string; docs: Map<string, Doc>; created: number | null; calls: string[]; key: string; fail: number }
async function fakeTypesense(): Promise<Fake> {
  const f: Fake = { server: null as never, url: '', docs: new Map(), created: null, calls: [], key: 'cle-de-test', fail: 0 };
  f.server = createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://x'); let body = '';
    req.on('data', (c) => { body += c; }).on('end', () => {
      const send = (status: number, o: unknown): void => { res.statusCode = status; res.end(typeof o === 'string' ? o : JSON.stringify(o)); };
      f.calls.push(`${req.method} ${u.pathname}`);
      if (req.headers['x-typesense-api-key'] !== f.key) return send(401, { message: 'clé' });
      if (f.fail) return send(f.fail, { message: 'panne' });
      const base = `/collections/${COLLECTION}`;
      if (req.method === 'GET' && u.pathname === base) return f.created === null ? send(404, {}) : send(200, { created_at: f.created });
      if (req.method === 'POST' && u.pathname === '/collections') { f.created = 111; return send(201, { created_at: f.created, name: JSON.parse(body).name }); }
      if (f.created === null) return send(404, {});
      if (req.method === 'POST' && u.pathname === base + '/documents/import') { const out = body.split('\n').map((l) => { const d = JSON.parse(l) as Doc; f.docs.set(d.id, d); return '{"success":true}'; }); return send(200, out.join('\n')); }
      if (req.method === 'DELETE' && u.pathname === base + '/documents') { const s = /session:=`([^`]+)`/.exec(u.searchParams.get('filter_by') ?? '')?.[1]; for (const [k, d] of f.docs) if (d.session === s) f.docs.delete(k); return send(200, { num_deleted: 1 }); }
      if (req.method === 'GET' && u.pathname === base + '/documents/search') {
        const q = (u.searchParams.get('q') ?? '').toLowerCase(), by = new Map<string, Doc[]>();
        for (const d of f.docs.values()) if (d.text.toLowerCase().includes(q)) by.set(d.session, [...(by.get(d.session) ?? []), d]);
        return send(200, { found: by.size, found_docs: [...by.values()].flat().length, grouped_hits: [...by].map(([k, ds]) => ({ group_key: [k], found: ds.length, hits: ds.map((d) => ({ document: { at: d.at, role: d.role }, highlight: { text: { snippet: d.text } } })) })) });
      }
      send(400, {});
    });
  });
  await new Promise<void>((ok) => f.server.listen(0, '127.0.0.1', ok));
  f.url = `http://127.0.0.1:${(f.server.address() as AddressInfo).port}`;
  return f;
}

describe('envoi et recherche contre un serveur', () => {
  let dir = '', fake: Fake, mod: SearchModule, bump = 0;
  const put = (name: string, text: string): void => writeFileSync(join(dir, name), text, 'utf8');
  /** Le manifeste de l'index local : les octets lus de chaque transcript, dont la somme sert de signature. La session
   *  « b » est rangée comme un lancement automatique. */
  const manifest = (o: Record<string, number>): void => {
    put('manifest.json', JSON.stringify(Object.fromEntries(Object.entries(o).map(([id, offset]) => [`C:/p/${id === 'b' ? 'C--x-worktrees-auto-dev' : 'dossier'}/${id}.jsonl`, { id, offset }]))));
    bump += 5000; utimesSync(join(dir, 'manifest.json'), new Date(), new Date(Date.now() + bump));
  };
  const remote = (): RemoteSearch => {
    const d = { sf: () => dir, metaCache: new Map([['a', { len: 1, title: 'Titre A', cwd: 'C:/x' }], ['b', { len: 1, title: null, cwd: 'C:/x/.claude/worktrees/auto-dev/app' }]]), meta: () => ({ title: null, cwd: null }), sessionTags: () => null, reloadTagsManual: () => undefined, tagsManual: new Map() };
    return new RemoteSearch(new Search(d as unknown as Dashboard));
  };
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'sd-remote-')); fake = await fakeTypesense(); bump = 0;
    writeFileSync(join(dir, 'cle.txt'), '\uFEFF' + fake.key + '\r\nautre ligne\r\n', 'utf8');
    mod = { url: fake.url, keyFile: join(dir, 'cle.txt'), machine: 'poste' };
    delete process.env.SD_SEARCH_KEY;
  });
  afterEach(async () => { await new Promise((ok) => fake.server.close(ok)); rmSync(dir, { recursive: true, force: true }); });

  it('la collection est créée, puis seule la suite d\'un index part', async () => {
    put('a.txt', 'T\tuser\tpremier message\r\nT\tassistant\tsecond message\r\n'); manifest({ a: 10 });
    const r = remote();
    expect(await r.push(mod)).toBe(2);
    expect(fake.calls.slice(0, 2)).toEqual([`GET /collections/${COLLECTION}`, 'POST /collections']);
    expect([...fake.docs.keys()]).toEqual(['poste.a.0', 'poste.a.1']);
    expect(await r.push(mod)).toBe(0);
    appendFileSync(join(dir, 'a.txt'), 'T\tuser\ttroisième\r\nT\tuser\tligne sans fin'); manifest({ a: 20 });
    expect(await r.push(mod)).toBe(1);
    expect(fake.docs.get('poste.a.2')!.text).toBe('troisième');
    // La ligne laissée sans fin part quand elle est finie, sous le numéro suivant.
    appendFileSync(join(dir, 'a.txt'), ' enfin\r\n'); manifest({ a: 30 });
    expect(await r.push(mod)).toBe(1);
    expect(fake.docs.get('poste.a.3')!.text).toBe('ligne sans fin enfin');
  });

  it('le registre survit à un redémarrage : rien n\'est renvoyé', async () => {
    put('a.txt', 'T\tuser\tpremier message\r\n'); manifest({ a: 10 });
    expect(await remote().push(mod)).toBe(1);
    expect(await remote().push(mod)).toBe(0);
    expect(Object.keys(JSON.parse(readFileSync(join(dir, 'remote.json'), 'utf8')).sessions)).toEqual(['a']);
  });

  it('un index réécrit est repoussé en entier, ses anciens documents retirés', async () => {
    put('a.txt', 'T\tuser\tun\r\nT\tuser\tdeux\r\nT\tuser\ttrois\r\n'); manifest({ a: 10 });
    const r = remote();
    await r.push(mod);
    put('a.txt', 'T\tuser\tautre contenu, plus long que le premier fichier\r\n'); manifest({ a: 11 });
    expect(await r.push(mod)).toBe(1);
    expect([...fake.docs.values()].map((d) => d.text)).toEqual(['autre contenu, plus long que le premier fichier']);
  });

  it('une collection recréée (volume perdu) : tout repart', async () => {
    put('a.txt', 'T\tuser\tun\r\n'); manifest({ a: 10 });
    const r = remote();
    await r.push(mod);
    fake.docs.clear(); fake.created = 222;
    expect(await r.push(mod)).toBe(1);
  });

  it('clé absente ou refusée, serveur en panne : l\'envoi échoue sans rien noter', async () => {
    put('a.txt', 'T\tuser\tun\r\n'); manifest({ a: 10 });
    await expect(remote().push({ ...mod, keyFile: join(dir, 'absent.txt') })).rejects.toThrow('clé absente');
    fake.key = 'autre'; await expect(remote().push(mod)).rejects.toThrow('401');
    fake.key = 'cle-de-test'; fake.created = 1; fake.fail = 503;
    await expect(remote().push(mod)).rejects.toThrow('503');
    fake.fail = 0;
    expect(await remote().push(mod)).toBe(1);
  });

  it('find : la forme de la recherche locale, le moteur nommé, les sessions automatiques après les autres', async () => {
    put('a.txt', 'T\tuser\tles factures de mars\r\n'); put('b.txt', '2026-11-01T10:00:00.000Z\tassistant\tfactures traitées\r\n'); manifest({ b: 5, a: 10 });
    const r = remote();
    await r.push(mod);
    const res = await r.find('Factures', mod);
    expect(res).toMatchObject({ q: 'Factures', engine: 'typesense', sessions: 2, total: 2 });
    expect(res.fallback).toBeUndefined();
    expect((res.hits as { sessionId: string; title: string | null; autoTitle: string | null; count: number; snippets: { role: string; text: string }[] }[]).map((h) => [h.sessionId, h.title, h.count, h.snippets[0]!.role, h.snippets[0]!.text]))
      .toEqual([['a', 'Titre A', 1, 'user', 'les factures de mars'], ['b', null, 1, 'assistant', 'factures traitées']]);
  });

  it('find : serveur injoignable, clé refusée ou filtre de tag — la recherche locale répond', async () => {
    put('a.norm', 'les factures de mars\r\n'); put('a.txt', 'T\tuser\tLes factures de mars\r\n'); manifest({ a: 10 });
    const r = remote();
    const local = await r.find('factures', { ...mod, url: 'http://127.0.0.1:9' });
    expect(local).toMatchObject({ engine: 'local', fallback: 'unreachable', sessions: 1 });
    expect(await r.find('factures', mod)).toMatchObject({ engine: 'local', fallback: 'empty' });
    fake.key = 'autre';
    expect(await r.find('factures', mod)).toMatchObject({ engine: 'local', fallback: 'key' });
    fake.key = 'cle-de-test'; fake.calls.length = 0;
    const tagged = await r.find('domaine:compta factures', mod);
    expect(tagged.engine).toBeUndefined(); expect(fake.calls).toEqual([]);
  });

  it('la clé de SD_SEARCH_KEY passe avant le fichier', async () => {
    process.env.SD_SEARCH_KEY = 'de-l-environnement';
    try { expect(await remote().key(mod)).toBe('de-l-environnement'); } finally { delete process.env.SD_SEARCH_KEY; }
    expect(await remote().key(mod)).toBe('cle-de-test');
    expect(await remote().key({ ...mod, keyFile: '' })).toBe('');
  });
});
