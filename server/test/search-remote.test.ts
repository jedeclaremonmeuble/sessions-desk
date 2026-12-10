// Recherche par un serveur Typesense (search-remote.ts) : ce qui part, ce qui est demandé, ce qui est rendu — contre
// un faux serveur HTTP qui tient les documents en mémoire. Aucun Typesense n'est lancé par les tests.
import { appendFileSync, mkdtempSync, readFileSync, rmSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Search } from '../src/search.ts';
import { COLLECTION, dateOf, missingFields, SESSIONS_SCHEMA, docsOf, findFilters, marksOf, mergeHits, parseSearch, plain, readCards, readGroups, readInfos, redact, REDACTED, RemoteSearch, repoOf, searchBody, sessionDoc, SESSIONS, TEXT_MAX, type Doc, type SearchModule, type SessionDoc } from '../src/search-remote.ts';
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
  it('docsOf : un document par ligne lisible, numéroté par sa place dans le fichier, avec le dépôt de la session', () => {
    const d = docsOf('poste', 'abc', ['2026-11-01T10:00:00.000Z\tuser\tBonjour l’export', 'cassée', '\tassistant\t' + 'x'.repeat(TEXT_MAX + 50), `T\tuser\tjeton ${fake.gh}`], 7, 'mon-appli');
    expect(d.map((x) => [x.id, x.n, x.role, x.at, x.repo])).toEqual([['poste.abc.7', 7, 'user', Date.parse('2026-11-01T10:00:00.000Z'), 'mon-appli'], ['poste.abc.9', 9, 'assistant', 0, 'mon-appli'], ['poste.abc.10', 10, 'user', 0, 'mon-appli']]);
    expect(d[0]!.text).toBe('Bonjour l\'export');
    expect(d[1]!.text.length).toBe(TEXT_MAX);
    expect(d[2]!.text).toBe(`jeton ${REDACTED}`);
    expect(plain('l’un ‘et’ l\'autre')).toBe('l\'un \'et\' l\'autre');
    expect(docsOf('poste', 'abc', ['T\ttool\t$ git status', 'T\tautre\tx'], 0).map((x) => [x.role, x.repo])).toEqual([['tool', ''], ['assistant', '']]);
  });
  it('repoOf : le dépôt distant connu, sinon le dossier — celui qui porte les worktrees', () => {
    expect(repoOf('C:\\code\\Mon Appli', 'moi/Mon.Appli')).toBe('mon-appli');
    expect(repoOf('C:\\code\\Mon Appli')).toBe('mon-appli');
    expect(repoOf('C:/code/depot/.claude/worktrees/auto-dev-hd-111111/app')).toBe('depot');
    expect(repoOf('/home/x/projets/outil/')).toBe('outil');
    expect([repoOf('C:\\'), repoOf(null), repoOf('')]).toEqual(['', '', '']);
  });
  it('sessionDoc : la fiche d\'une session, bornée, sans jeton', () => {
    const doc = sessionDoc('poste', 'abc', { title: 'Export  des\nfactures', cwd: 'C:/code/depot', repo: 'depot', recap: `résumé avec ${fake.gh}`, prs: [{ pr: 42, url: 'https://github.com/exemple/depot/pull/42' }], tags: [{ axis: 'domaine', v: 'Tickets & vues' }, { axis: 'hd', v: 'HD-111111' }, { axis: 'hd', v: 'HD-111111' }], last: 1234.6, purged: false }, 'depot');
    expect(doc).toEqual({ id: 'poste.abc', session: 'abc', machine: 'poste', repo: 'depot', title: 'Export des factures', recap: `résumé avec ${REDACTED}`, cwd: 'C:/code/depot', prs: ['#42 https://github.com/exemple/depot/pull/42'], tags: ['domaine:tickets-vues', 'hd:hd-111111'], last: 1235 });
    // Transcript purgé : la fiche le dit ; sinon le champ est absent.
    expect(sessionDoc('poste', 'abc', { title: null, cwd: null, repo: '', recap: null, prs: [], tags: null, last: 0, purged: true }, '')).toMatchObject({ title: '', recap: '', cwd: '', prs: [], tags: [], last: 0, purged: true });
  });
  it('sessionDoc : le relevé de la session en champs de sa fiche ; sans coût noté, ni coût ni lignes', () => {
    const base = { title: 'x', cwd: null, repo: '', recap: null, prs: [], tags: null, last: 1, purged: false };
    const stats = { ti: 10, tw: 100, tr: 1000, to: 5.4, m: { 'claude-opus-4-5': 5, 'claude-haiku-4-5': 1 }, u: 3, tools: 7, c: 1, w: 90000.4, lt: 7200000, turns: 2, usd: 1.234, add: 12, del: 3, api: 60000, ids: ['m1'] };
    expect(sessionDoc('poste', 'abc', { ...base, stats }, '')).toMatchObject({ tokens: 1115, tin: 10, tcw: 100, tcr: 1000, tout: 5, model: 'claude-opus-4-5', msgs: 3, tools: 7, compacts: 1, worked: 90000, turns: 2, usd: 1.23, added: 12, removed: 3, apims: 60000 });
    expect(sessionDoc('poste', 'abc', { ...base, first: 3600000, stats }, '').span).toBe(3600000);   // durée totale : de la création à la dernière ligne
    expect(sessionDoc('poste', 'abc', { ...base, stats }, '')).not.toHaveProperty('span');   // création inconnue
    const none = sessionDoc('poste', 'abc', { ...base, stats: { ...stats, usd: -1, m: {} } }, '');
    expect(none).toMatchObject({ tokens: 1115, msgs: 3 });
    for (const k of ['usd', 'added', 'removed', 'apims', 'model']) expect(none).not.toHaveProperty(k);
    expect(sessionDoc('poste', 'abc', { ...base, stats: null }, '')).not.toHaveProperty('tokens');
  });
});

describe('champs ajoutés au schéma', () => {
  it('missingFields : les champs facultatifs absents de la collection ; sans liste de champs, rien', () => {
    const schema = [{ name: 'a', type: 'string' }, { name: 'b', type: 'int64', optional: true }, { name: 'c', type: 'bool', optional: true }];
    expect(missingFields(schema, [{ name: 'a' }, { name: 'c' }])).toEqual([{ name: 'b', type: 'int64', optional: true }]);
    expect(missingFields(schema, [{ name: 'b' }, { name: 'c' }])).toEqual([]);
    expect(missingFields(schema, undefined)).toEqual([]);
  });
});

describe('filtres d\'une requête', () => {
  const now = new Date(2026, 11, 7, 12).getTime(), day = 86400000;
  it('dateOf : une durée à rebours, ou une date au début du jour ou du mois', () => {
    expect([dateOf('7j', now), dateOf('7d', now), dateOf('2s', now), dateOf('2w', now), dateOf('1m', now)]).toEqual([now - 7 * day, now - 7 * day, now - 14 * day, now - 14 * day, now - 30 * day]);
    expect(dateOf('2026-11-30', now)).toBe(new Date(2026, 10, 30).getTime());
    expect(dateOf('2026-11', now)).toBe(new Date(2026, 10, 1).getTime());
    expect([dateOf('hier', now), dateOf('2026', now), dateOf('7', now), dateOf('', now)]).toEqual([null, null, null, null]);
  });
  it('findFilters : les filtres sortent de la requête, les mots restent tels que tapés', () => {
    const f = findFilters('  Export depuis:7j des Factures  dépôt:Mon-Appli rôle:outil avant:2026-12 ', now);
    expect(f).toEqual({ q: 'Export des Factures', words: ['export', 'des', 'factures'], since: now - 7 * day, before: new Date(2026, 11, 1).getTime(), repo: 'mon-appli', role: 'tool', bad: [] });
    expect(findFilters('since:2w repo:x role:you facture', now)).toMatchObject({ q: 'facture', since: now - 14 * day, repo: 'x', role: 'user' });
    expect(findFilters('role:claude x', now).role).toBe('assistant');
  });
  it('findFilters : un filtre illisible est dit, jamais appliqué ; un tag reste un mot de la requête', () => {
    expect(findFilters('facture depuis:hier role:robot depot:---', now)).toMatchObject({ q: 'facture', since: null, role: '', repo: '', bad: ['depuis:hier', 'role:robot', 'depot:---'] });
    expect(findFilters('domaine:compta facture', now)).toMatchObject({ q: 'domaine:compta facture', words: ['domaine:compta', 'facture'] });
  });
});

describe('ce qui est demandé et rendu', () => {
  const none = { q: 'factrue l’export', words: [], since: null, before: null, repo: '', role: '' as const, bad: [] };
  it('searchBody : les messages de tous les postes, groupés par session, et les fiches ; sans filtre, pas de clé de filtre', () => {
    const [m, s] = searchBody(none).searches as [Record<string, unknown>, Record<string, unknown>];
    expect(m).toMatchObject({ collection: COLLECTION, q: 'factrue l\'export', query_by: 'text', group_by: 'session', group_limit: 3, per_page: 40, sort_by: '_text_match(buckets: 10):desc,at:desc', enable_typos_for_numerical_tokens: false, include_fields: 'at,role,machine', highlight_fields: 'text' });
    expect(s).toMatchObject({ collection: SESSIONS, q: 'factrue l\'export', query_by: 'title,recap,prs,tags,cwd', drop_tokens_threshold: 0, include_fields: 'session,last,machine,title,cwd,purged', highlight_fields: 'title,recap,prs,tags,cwd' });
    expect('filter_by' in m).toBe(false); expect('filter_by' in s).toBe(false);
  });
  it('searchBody : date et dépôt filtrent les deux, un rôle ne laisse que les messages', () => {
    const [m, s] = searchBody({ ...none, since: 1000.4, before: 2000, repo: 'de`pot' }).searches as [Record<string, unknown>, Record<string, unknown>];
    expect(m.filter_by).toBe('repo:=`depot` && at:>=1000 && at:<2000');
    expect(s.filter_by).toBe('repo:=`depot` && last:>=1000 && last:<2000');
    const only = searchBody({ ...none, role: 'tool' }).searches;
    expect(only.length).toBe(1); expect(only[0]!.filter_by).toBe('role:=tool');
  });
  it('marksOf : le passage balisé devient un texte et des plages', () => {
    expect(marksOf('les \u0001factures\u0002 de \u0001mars\u0002')).toEqual({ text: 'les factures de mars', marks: [[4, 12], [16, 20]] });
    expect(marksOf('rien')).toEqual({ text: 'rien', marks: [] });
    expect(marksOf('\u0002fin \u0001ouvert')).toEqual({ text: 'fin ouvert', marks: [] });
  });
  it('readGroups : les sessions dans l\'ordre reçu, leurs passages, les comptes', () => {
    const r = readGroups({ found: 2, found_docs: 5, grouped_hits: [
      { group_key: ['b'], found: 4, hits: [{ document: { at: 1000, role: 'user', machine: 'autre' }, highlight: { text: { snippet: 'un \u0001mot\u0002' } } }, { document: { role: 'tool' }, highlight: { text: { snippet: 'deux' } } }] },
      { group_key: ['a'], found: 1, hits: [{ document: { at: 2000, role: 'assistant' }, highlight: {} }] },
      { group_key: [], hits: [] },
    ] });
    expect(r).toEqual({ sessions: 2, total: 5, hits: [{ sessionId: 'b', machine: 'autre', count: 4, last: new Date(1000).toISOString(), snippets: [{ at: new Date(1000).toISOString(), role: 'user', text: 'un mot', marks: [[3, 6]] }, { at: '', role: 'tool', text: 'deux', marks: [] }] }] });
    expect(readGroups(null)).toEqual({ hits: [], sessions: 0, total: 0 });
  });
  it('readCards : les champs de la fiche qui portent un mot trouvé, une liste champ par champ', () => {
    const r = readCards({ hits: [
      { document: { session: 'a', last: 3000, machine: 'autre', title: 'Export des factures', cwd: 'C:/x', purged: true }, highlight: { title: { snippet: 'Export des \u0001factures\u0002' }, recap: { snippet: 'sans rien' }, prs: [{ snippet: '#42 \u0001factures\u0002' }, { snippet: 'autre' }] } },
      { document: { session: 'b' }, highlight: { cwd: { snippet: 'pas de marque' } } },
      { document: {}, highlight: { title: { snippet: '\u0001x\u0002' } } },
    ] });
    expect(r).toEqual([{ sessionId: 'a', machine: 'autre', title: 'Export des factures', cwd: 'C:/x', purged: true, last: new Date(3000).toISOString(), matched: [{ field: 'title', text: 'Export des factures', marks: [[11, 19]] }, { field: 'prs', text: '#42 factures', marks: [[4, 12]] }] }]);
    expect(readCards(undefined)).toEqual([]);
    expect([...readInfos({ hits: [{ document: { session: 'a', machine: 'autre', title: 'T', cwd: 'C:/x' } }, { document: { machine: 'x' } }] })]).toEqual([['a', { machine: 'autre', title: 'T', cwd: 'C:/x', purged: false }]]);
    expect(readInfos(null).size).toBe(0);
  });
  it('mergeHits : trouvées par leur fiche d\'abord, avec leurs passages ; puis par leurs messages seuls', () => {
    const g = (id: string) => ({ sessionId: id, machine: 'poste', count: 2, last: 'L' + id, snippets: [{ at: '', role: 'user', text: id, marks: [] as [number, number][] }] });
    const c = (id: string) => ({ sessionId: id, machine: 'autre', title: 'T' + id, cwd: '', purged: false, last: 'C' + id, matched: [{ field: 'title' as const, text: id, marks: [[0, 1]] as [number, number][] }] });
    const m = mergeHits([g('x'), g('y'), g('z')], [c('w'), c('y')]);
    expect(m.map((h) => [h.sessionId, h.count, h.last, h.snippets.length, h.matched.length])).toEqual([['w', 0, 'Cw', 0, 1], ['y', 2, 'Ly', 1, 1], ['x', 2, 'Lx', 1, 0], ['z', 2, 'Lz', 1, 0]]);
    // Le poste et la fiche suivent : une session trouvée par ses seuls messages n'a pas encore de fiche.
    expect(m.map((h) => [h.machine, h.card?.title ?? null])).toEqual([['autre', 'Tw'], ['autre', 'Ty'], ['poste', null], ['poste', null]]);
    // Trouvée par son seul dossier : après les messages ; avec des messages, à leur place, le dossier en plus.
    const path = (id: string) => ({ sessionId: id, machine: 'autre', title: '', cwd: id, purged: false, last: 'C' + id, matched: [{ field: 'cwd' as const, text: id, marks: [[0, 1]] as [number, number][] }] });
    expect(mergeHits([g('x'), g('y')], [path('p'), path('y'), c('w')]).map((h) => [h.sessionId, h.count, h.matched.map((k) => k.field).join()])).toEqual([['w', 0, 'title'], ['x', 2, ''], ['y', 2, 'cwd'], ['p', 0, 'cwd']]);
  });
});

// ── faux Typesense : les deux collections, l'import, le retrait par filtre, une recherche par sous-chaîne ──
interface Fake { server: Server; url: string; docs: Map<string, Doc>; cards: Map<string, SessionDoc>; created: Record<string, number>; calls: string[]; key: string; fail: number; asked: Record<string, unknown>[]; fields: Record<string, string[]>; patched: unknown[] }
async function fakeTypesense(): Promise<Fake> {
  const f: Fake = { server: null as never, url: '', docs: new Map(), cards: new Map(), created: {}, calls: [], key: 'cle-de-test', fail: 0, asked: [], fields: {}, patched: [] };
  f.server = createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://x'); let body = '';
    req.on('data', (c) => { body += c; }).on('end', () => {
      const send = (status: number, o: unknown): void => { res.statusCode = status; res.end(typeof o === 'string' ? o : JSON.stringify(o)); };
      f.calls.push(`${req.method} ${u.pathname}`);
      if (req.headers['x-typesense-api-key'] !== f.key) return send(401, { message: 'clé' });
      if (f.fail) return send(f.fail, { message: 'panne' });
      const one = /^\/collections\/([a-z0-9_]+)(\/documents(?:\/import|\/search)?)?$/.exec(u.pathname);
      if (req.method === 'POST' && u.pathname === '/collections') { const n = JSON.parse(body).name as string; f.created[n] = n === COLLECTION ? 111 : 222; return send(201, { created_at: f.created[n], name: n }); }
      if (req.method === 'POST' && u.pathname === '/multi_search') {
        const searches = (JSON.parse(body) as { searches: Record<string, unknown>[] }).searches; f.asked = searches;
        return send(200, { results: searches.map((s) => {
          const q = String(s.q).toLowerCase(), mark = (t: string): string => t.replace(new RegExp(q, 'i'), (x) => `\u0001${x}\u0002`);
          if (!(String(s.collection) in f.created)) return { code: 404, error: 'Not found.' };
          if (s.collection === SESSIONS) return { hits: [...f.cards.values()].filter((c) => c.title.toLowerCase().includes(q)).map((c) => ({ document: { session: c.session, last: c.last, machine: c.machine, title: c.title, cwd: c.cwd, ...(c.purged ? { purged: true } : {}) }, highlight: { title: { snippet: mark(c.title) } } })) };
          const by = new Map<string, Doc[]>();
          for (const d of f.docs.values()) if (d.text.toLowerCase().includes(q)) by.set(d.session, [...(by.get(d.session) ?? []), d]);
          return { found: by.size, found_docs: [...by.values()].flat().length, grouped_hits: [...by].map(([k, ds]) => ({ group_key: [k], found: ds.length, hits: ds.map((d) => ({ document: { at: d.at, role: d.role, machine: d.machine }, highlight: { text: { snippet: mark(d.text) } } })) })) };
        }) });
      }
      if (!one) return send(400, {});
      const [, name, rest] = one as unknown as [string, string, string | undefined];
      if (req.method === 'DELETE' && !rest) { const had = name in f.created; delete f.created[name]; return send(had ? 200 : 404, {}); }
      if (!(name in f.created)) return send(404, {});
      if (req.method === 'GET' && !rest) return send(200, { created_at: f.created[name], ...(f.fields[name] ? { fields: f.fields[name]!.map((n) => ({ name: n })) } : {}) });
      if (req.method === 'PATCH' && !rest) { f.patched.push(JSON.parse(body)); return send(200, {}); }
      if (req.method === 'POST' && rest === '/documents/import') {
        const out = body.split('\n').map((l) => { const d = JSON.parse(l) as Doc & SessionDoc; if (name === SESSIONS) f.cards.set(d.id, d); else f.docs.set(d.id, d); return '{"success":true}'; });
        return send(200, out.join('\n'));
      }
      if (req.method === 'GET' && rest === '/documents/search') { const ids = [...(u.searchParams.get('filter_by') ?? '').matchAll(/`([^`]+)`/g)].map((x) => x[1]); return send(200, { hits: ids.filter((i) => f.cards.has(i!)).map((i) => ({ document: f.cards.get(i!) })) }); }
      if (req.method === 'DELETE' && rest === '/documents') { const s = /session:=`([^`]+)`/.exec(u.searchParams.get('filter_by') ?? '')?.[1]; for (const [k, d] of f.docs) if (d.session === s) f.docs.delete(k); return send(200, { num_deleted: 1 }); }
      send(400, {});
    });
  });
  await new Promise<void>((ok) => f.server.listen(0, '127.0.0.1', ok));
  f.url = `http://127.0.0.1:${(f.server.address() as AddressInfo).port}`;
  return f;
}

describe('envoi et recherche contre un serveur', () => {
  let dir = '', fake: Fake, mod: SearchModule, bump = 0;
  let metas: Map<string, Record<string, unknown>>, read: string[];
  const put = (name: string, text: string): void => writeFileSync(join(dir, name), text, 'utf8');
  /** Le manifeste de l'index local : les octets lus de chaque transcript, dont la somme sert de signature. La session
   *  « b » est rangée comme un lancement automatique. */
  const manifest = (o: Record<string, number>): void => {
    put('manifest.json', JSON.stringify(Object.fromEntries(Object.entries(o).map(([id, offset]) => [`C:/p/${id === 'b' ? 'C--x-worktrees-auto-dev' : 'dossier'}/${id}.jsonl`, { id, offset }]))));
    bump += 5000; utimesSync(join(dir, 'manifest.json'), new Date(), new Date(Date.now() + bump));
  };
  /** Un index local d'une ligne par session, et son .norm (les fiches en lisent la date). */
  const said = (id: string, text: string): void => { put(id + '.txt', `T\tuser\t${text}\r\n`); put(id + '.norm', text.toLowerCase() + '\r\n'); };
  const remote = (): RemoteSearch => {
    const d = { sf: () => dir, metaCache: metas, meta: (id: string) => { read.push(id); const m = id.startsWith('z') ? { len: -1, title: null, cwd: null } : { len: 1, title: 'Lue ' + id, cwd: 'C:/code/lu' }; metas.set(id, m); return m; }, sessionTags: () => null, reloadTagsManual: () => undefined, tagsManual: new Map(), repoSlug: (p: string) => (p === 'C:/code/depot' ? 'moi/Depot' : null) };
    return new RemoteSearch(new Search(d as unknown as Dashboard));
  };
  const messages = (): string[] => [...fake.docs.keys()];
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'sd-remote-')); fake = await fakeTypesense(); bump = 0; read = [];
    metas = new Map([['a', { len: 1, title: 'Titre A', cwd: 'C:/code/depot', recap: 'Un résumé' }], ['b', { len: 1, title: null, cwd: 'C:/x/.claude/worktrees/auto-dev/app' }]]);
    writeFileSync(join(dir, 'cle.txt'), '\uFEFF' + fake.key + '\r\nautre ligne\r\n', 'utf8');
    mod = { url: fake.url, keyFile: join(dir, 'cle.txt'), machine: 'poste' };
    delete process.env.SD_SEARCH_KEY;
  });
  afterEach(async () => { await new Promise((ok) => fake.server.close(ok)); rmSync(dir, { recursive: true, force: true }); });

  it('les collections sont créées, celle d\'un ancien schéma retirée, puis seule la suite d\'un index part', async () => {
    fake.created.sd_messages_v1 = 1;
    put('a.txt', 'T\tuser\tpremier message\r\nT\tassistant\tsecond message\r\n'); put('a.norm', 'x\r\n'); manifest({ a: 10 });
    const r = remote();
    expect(await r.push(mod)).toBe(3);   // deux messages et la fiche
    expect(fake.calls.slice(0, 5)).toEqual([`GET /collections/${COLLECTION}`, 'POST /collections', `GET /collections/${SESSIONS}`, 'POST /collections', 'DELETE /collections/sd_messages_v1']);
    expect(Object.keys(fake.created).sort()).toEqual([COLLECTION, SESSIONS].sort());
    expect(messages()).toEqual(['poste.a.0', 'poste.a.1']);
    expect([...fake.docs.values()].map((d) => d.repo)).toEqual(['depot', 'depot']);
    expect(await r.push(mod)).toBe(0);
    appendFileSync(join(dir, 'a.txt'), 'T\tuser\ttroisième\r\nT\tuser\tligne sans fin'); manifest({ a: 20 });
    expect(await r.push(mod)).toBe(1);
    expect(fake.docs.get('poste.a.2')!.text).toBe('troisième');
    // La ligne laissée sans fin part quand elle est finie, sous le numéro suivant.
    appendFileSync(join(dir, 'a.txt'), ' enfin\r\n'); manifest({ a: 30 });
    expect(await r.push(mod)).toBe(1);
    expect(fake.docs.get('poste.a.3')!.text).toBe('ligne sans fin enfin');
  });

  it('une collection de fiches qui n\'a pas un champ facultatif ajouté depuis le reçoit, sans être recréée', async () => {
    fake.created[COLLECTION] = 111; fake.created[SESSIONS] = 222;
    fake.fields[SESSIONS] = SESSIONS_SCHEMA.fields.filter((x) => x.name !== 'first').map((x) => x.name);
    said('a', 'premier message'); manifest({ a: 10 });
    metas.set('a', { ...metas.get('a')!, createdAt: 1700000000000 });
    await remote().push(mod);
    expect(fake.patched).toEqual([{ fields: [{ name: 'first', type: 'int64', optional: true }] }]);
    expect(fake.calls).not.toContain('POST /collections');
    expect(fake.cards.get('poste.a')!.first).toBe(1700000000000);
  });

  it('la fiche d\'une session part avec ses messages, et repart quand elle change', async () => {
    said('a', 'premier message'); manifest({ a: 10 });
    const r = remote();
    await r.push(mod);
    expect(fake.cards.get('poste.a')).toMatchObject({ session: 'a', machine: 'poste', repo: 'depot', title: 'Titre A', recap: 'Un résumé', cwd: 'C:/code/depot', tags: [] });
    expect(fake.cards.get('poste.a')!.last).toBeGreaterThan(0);
    expect(await r.push(mod)).toBe(0);
    metas.set('a', { ...metas.get('a')!, customTitle: 'Renommée', prs: [{ pr: 7, url: 'https://github.com/exemple/depot/pull/7' }] });
    expect(await r.push(mod)).toBe(1);
    expect(fake.cards.get('poste.a')).toMatchObject({ title: 'Renommée', prs: ['#7 https://github.com/exemple/depot/pull/7'] });
    expect(messages()).toEqual(['poste.a.0']);
  });

  it('une session que le serveur n\'a jamais lue : son transcript est lu, un nombre borné par passe', async () => {
    const ids = Array.from({ length: 30 }, (_, i) => 'n' + String(i).padStart(2, '0'));
    for (const id of ids) said(id, 'bonjour ' + id);
    manifest(Object.fromEntries(ids.map((id) => [id, 5])));
    const r = remote();
    await r.push(mod);
    expect(read.length).toBe(25); expect(fake.docs.size).toBe(25); expect(fake.cards.size).toBe(25);
    expect(fake.cards.get('poste.n00')).toMatchObject({ title: 'Lue n00', repo: 'lu' });
    // Ce qui a été lu est gardé par le tableau de bord : la passe suivante ne lit que les cinq qui manquaient.
    await r.push(mod);
    expect(read.length).toBe(30); expect(fake.docs.size).toBe(30); expect(fake.cards.size).toBe(30);
  });

  it('des transcripts illisibles (purgés) ne prennent pas la place des autres : lus une fois, leur fiche part quand même', async () => {
    const gone = Array.from({ length: 30 }, (_, i) => 'z' + String(i).padStart(2, '0'));
    for (const id of [...gone, 'zz-apres']) said(id, 'bonjour ' + id);
    said('n-lisible', 'bonjour');
    manifest(Object.fromEntries([...gone, 'n-lisible'].map((id) => [id, 5])));
    const r = remote();
    await r.push(mod); await r.push(mod);
    // Deux passes : les trente illisibles ont été demandés une fois chacun, puis la session lisible a eu son tour.
    expect(read.filter((id) => id.startsWith('z')).length).toBe(30); expect(read).toContain('n-lisible');
    expect(fake.cards.get('poste.n-lisible')).toMatchObject({ title: 'Lue n-lisible' });
    expect(fake.cards.get('poste.z00')).toMatchObject({ title: '', cwd: '' }); expect(fake.docs.has('poste.z00.0')).toBe(true);
    const before = read.length;
    await r.push(mod);
    expect(read.length).toBe(before);
  });

  it('le registre survit à un redémarrage : rien n\'est renvoyé', async () => {
    said('a', 'premier message'); manifest({ a: 10 });
    expect(await remote().push(mod)).toBe(2);
    expect(await remote().push(mod)).toBe(0);
    expect(Object.keys(JSON.parse(readFileSync(join(dir, 'remote.json'), 'utf8')).sessions)).toEqual(['a']);
  });

  it('un index réécrit est repoussé en entier, ses anciens documents retirés', async () => {
    put('a.txt', 'T\tuser\tun\r\nT\tuser\tdeux\r\nT\tuser\ttrois\r\n'); put('a.norm', 'x\r\n'); manifest({ a: 10 });
    const r = remote();
    await r.push(mod);
    put('a.txt', 'T\tuser\tautre contenu, plus long que le premier fichier\r\n'); manifest({ a: 11 });
    await r.push(mod);
    expect([...fake.docs.values()].map((d) => d.text)).toEqual(['autre contenu, plus long que le premier fichier']);
  });

  it('une collection recréée (volume perdu) : tout repart', async () => {
    said('a', 'un'); manifest({ a: 10 });
    const r = remote();
    await r.push(mod);
    fake.docs.clear(); fake.cards.clear(); fake.created[COLLECTION] = 333;
    expect(await r.push(mod)).toBe(2);
  });

  it('clé absente ou refusée, serveur en panne : l\'envoi échoue sans rien noter', async () => {
    said('a', 'un'); manifest({ a: 10 });
    await expect(remote().push({ ...mod, keyFile: join(dir, 'absent.txt') })).rejects.toThrow('clé absente');
    fake.key = 'autre'; await expect(remote().push(mod)).rejects.toThrow('401');
    fake.key = 'cle-de-test'; fake.fail = 503;
    await expect(remote().push(mod)).rejects.toThrow('503');
    fake.fail = 0;
    expect(await remote().push(mod)).toBe(2);
  });

  it('find : la forme de la recherche locale, le moteur nommé, les sessions automatiques après les autres', async () => {
    said('a', 'les factures de mars'); put('b.txt', '2026-11-01T10:00:00.000Z\tassistant\tfactures traitées\r\n'); put('b.norm', 'x\r\n'); manifest({ b: 5, a: 10 });
    const r = remote();
    await r.push(mod);
    const res = await r.find('Factures', mod);
    expect(res).toMatchObject({ q: 'Factures', engine: 'typesense', sessions: 2, total: 2 });
    expect(res.fallback).toBeUndefined(); expect(res.filters).toBeUndefined();
    expect((res.hits as { sessionId: string; title: string | null; count: number; snippets: { role: string; text: string; marks: number[][] }[] }[]).map((h) => [h.sessionId, h.title, h.count, h.snippets[0]!.role, h.snippets[0]!.text, h.snippets[0]!.marks]))
      .toEqual([['a', 'Titre A', 1, 'user', 'les factures de mars', [[4, 12]]], ['b', null, 1, 'assistant', 'factures traitées', [[0, 8]]]]);
  });

  it('find : une session trouvée par son titre seul sort d\'abord, sans passage', async () => {
    metas.set('c', { len: 1, title: 'Export des factures', cwd: 'C:/code/depot' });
    said('a', 'les factures de mars'); said('c', 'rien à voir'); manifest({ a: 10, c: 10 });
    const r = remote();
    await r.push(mod);
    const res = await r.find('factures', mod);
    expect(res).toMatchObject({ engine: 'typesense', sessions: 2, total: 1 });
    expect((res.hits as { sessionId: string; count: number; snippets: unknown[]; matched?: { field: string; text: string }[] }[]).map((h) => [h.sessionId, h.count, h.snippets.length, h.matched?.[0]?.field ?? null]))
      .toEqual([['c', 0, 0, 'title'], ['a', 1, 1, null]]);
  });

  it('find : les filtres partent à Typesense et sont dits dans la réponse ; un filtre illisible aussi', async () => {
    said('a', 'les factures de mars'); manifest({ a: 10 });
    const r = remote();
    await r.push(mod);
    const res = await r.find('factures depot:depot role:toi depuis:hier', mod);
    expect(res).toMatchObject({ engine: 'typesense', filters: { repo: 'depot', role: 'user' }, badFilters: ['depuis:hier'], sessions: 1 });
    expect(fake.asked.length).toBe(1);
    expect(fake.asked[0]).toMatchObject({ q: 'factures', filter_by: 'repo:=`depot` && role:=user' });
  });

  it('find : les sessions d\'un autre poste sont trouvées, nommées par leur fiche, et disent leur poste', async () => {
    said('a', 'les factures de mars'); manifest({ a: 10 });
    const r = remote();
    await r.push(mod);
    // Ce qu'un autre poste a poussé vers le même serveur : une session trouvée par ses messages, une par son titre.
    fake.docs.set('bureau.x.0', { id: 'bureau.x.0', session: 'x', machine: 'bureau', role: 'user', repo: 'compta', at: 5000, n: 0, text: 'relance des factures impayées' });
    fake.cards.set('bureau.x', { id: 'bureau.x', session: 'x', machine: 'bureau', repo: 'compta', title: 'Relances clients', recap: '', cwd: 'D:/code/compta', prs: [], tags: [], last: 5000 });
    fake.cards.set('bureau.y', { id: 'bureau.y', session: 'y', machine: 'bureau', repo: 'compta', title: 'Factures récurrentes', recap: '', cwd: 'D:/code/compta', prs: [], tags: [], last: 4000 });
    read.length = 0;
    const res = await r.find('factures', mod);
    expect(res).toMatchObject({ engine: 'typesense', sessions: 3, total: 2 });
    expect((res.hits as { sessionId: string; machine?: string; title: string | null; cwd: string | null; count: number }[]).map((h) => [h.sessionId, h.machine ?? null, h.title, h.cwd, h.count]))
      .toEqual([['y', 'bureau', 'Factures récurrentes', 'D:/code/compta', 0], ['a', null, 'Titre A', 'C:/code/depot', 1], ['x', 'bureau', 'Relances clients', 'D:/code/compta', 1]]);
    // Rien n'a été lu sur ce poste pour une session qui n'y est pas.
    expect(read).toEqual([]);
    expect(fake.calls.at(-1)).toBe(`GET /collections/${SESSIONS}/documents/search`);
  });

  it('une session dont le transcript a disparu reste trouvée, et dit qu’elle ne se reprend plus', async () => {
    said('a', 'les factures de mars'); said('b', 'les factures d’avril');
    const real = join(dir, 'a.jsonl'), lost = join(dir, 'b.jsonl');
    writeFileSync(real, '{}'); writeFileSync(lost, '{}');
    put('manifest.json', JSON.stringify({ [real]: { id: 'a', offset: 3 }, [lost]: { id: 'b', offset: 3 } }));
    const r = remote();
    await r.push(mod);
    expect('purged' in fake.cards.get('poste.a')!).toBe(false); expect('purged' in fake.cards.get('poste.b')!).toBe(false);
    // Claude Code purge le transcript de b : ses documents restent, sa fiche est renvoyée (une fois l'heure passée,
    // ici un autre serveur de ce poste, qui regarde pour la première fois).
    unlinkSync(lost);
    const r2 = remote();
    expect(await r2.push(mod)).toBe(1);
    expect(fake.cards.get('poste.b')).toMatchObject({ purged: true }); expect('purged' in fake.cards.get('poste.a')!).toBe(false);
    expect(fake.docs.has('poste.b.0')).toBe(true);
    const hits = (await r2.find('factures', mod)).hits as { sessionId: string; purged?: boolean }[];
    expect(hits.map((h) => [h.sessionId, h.purged ?? false]).sort()).toEqual([['a', false], ['b', true]]);
    // Une session d'un autre poste : sa fiche le dit pour lui.
    fake.cards.set('bureau.y', { id: 'bureau.y', session: 'y', machine: 'bureau', repo: '', title: 'Factures anciennes', recap: '', cwd: '', prs: [], tags: [], last: 1, purged: true });
    const far = ((await r2.find('factures', mod)).hits as { sessionId: string; purged?: boolean; machine?: string }[]).find((h) => h.sessionId === 'y');
    expect(far).toMatchObject({ machine: 'bureau', purged: true });
  });

  it('find : les fiches manquent encore — les messages répondent seuls', async () => {
    said('a', 'les factures de mars'); manifest({ a: 10 });
    const r = remote();
    await r.push(mod);
    delete fake.created[SESSIONS];
    expect(await r.find('factures', mod)).toMatchObject({ engine: 'typesense', sessions: 1 });
  });

  it('find : serveur injoignable, clé refusée, index absent ou filtre de tag — la recherche locale répond', async () => {
    put('a.norm', 'les factures de mars\r\n'); put('a.txt', 'T\tuser\tLes factures de mars\r\n'); manifest({ a: 10 });
    const r = remote();
    const local = await r.find('factures depuis:7j', { ...mod, url: 'http://127.0.0.1:9' });
    expect(local).toMatchObject({ engine: 'local', fallback: 'unreachable', sessions: 1, ignored: ['depuis:7j'] });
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
