// Le veilleur du module « notion » (notion-watcher.ts) : réglages, lecture d'une ligne, classement d'une tâche, vue de
// l'écran, résumé de l'état, liens page → session, et une passe complète contre un faux Notion — jamais le vrai.
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, test } from 'vitest';
import { createdFromHook, createdStep, recordCreated, askDone, statusProp, statusStep, autoPick, readAuto, type AutoState, HOOK_MATCHER, readWaits, recordWait, waitFromHook, waitPrompt, withHook, boardFile, commentOf, commentPrompt, replyDue, editPrompt, editStep, linkPage, markSeen, moveLinks, notionId, pagePrompt, parseNotionConfig, readLinks, rowOf, runPass, taskRank, tasksView, unlinkPage, type NotionCall, type PassDeps } from '../src/notion-watcher.ts';

const root = mkdtempSync(join(tmpdir(), 'sd-notion-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const tmp = () => mkdtempSync(join(root, 'd-'));
const NOW = Date.parse('2026-12-07T10:00:00Z');
const ME = '11111111-1111-1111-1111-111111111111', BASE = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const P1 = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb1', P2 = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb2', P3 = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb3';
const S1 = '22222222-2222-2222-2222-222222222222';
const page = (id: string, title: string, status: string, people: string[] = [ME], edited = '2026-12-07T09:00:00Z', extra: Record<string, unknown> = {}) => ({
  object: 'page', id, url: `https://www.notion.so/${id.replace(/-/g, '')}`, last_edited_time: edited, created_time: '2026-12-01T09:00:00Z',
  properties: { Nom: { type: 'title', title: [{ plain_text: title }] }, 'État': { type: 'status', status: { name: status } }, 'Assigné': { type: 'people', people: people.map((p) => ({ id: p, name: p === ME ? 'Alex Martin' : 'Camille Durand' })) } }, ...extra });
const cfg = (o: Record<string, unknown> = {}) => parseNotionConfig({ enabled: true, me: ME, bases: [{ id: BASE, label: 'Tâches', person: 'Assigné', status: 'État', todo: ['À faire'], cwd: 'C:\\code\\depot' }], ...o });

describe('réglages', () => {
  test('un id s\'écrit avec ou sans tirets, ou vient de l\'adresse d\'une page', () => {
    expect(notionId('BBBBBBBBbbbbbbbbbbbbbbbbbbbbbbb1')).toBe(P1);
    expect(notionId(P1)).toBe(P1);
    expect(notionId(`https://www.notion.so/equipe/Ma-page-${P1.replace(/-/g, '')}?pvs=4`)).toBe(P1);
    for (const v of ['', 'abc', null, 12, 'https://example.com/page']) expect(notionId(v)).toBeNull();
  });
  test('éteint par défaut ; une base sans id lisible est ignorée, un doublon aussi', () => {
    expect(parseNotionConfig(undefined)).toEqual({ enabled: false, me: '', everyMinutes: 5, pages: [], comments: false, commentsOpen: false, bases: [], serverUrl: 'http://localhost:8765', followup: null, ticketPattern: '' });
    const c = parseNotionConfig({ enabled: true, everyMinutes: 500, bases: [{ id: 'x' }, { id: BASE, cwd: 'C:\\code\\depot\\' }, { id: BASE }], serverUrl: 'javascript:alert(1)' });
    expect(c.bases).toEqual([{ id: BASE, label: '', person: [], status: '', todo: [], tag: '', tags: [], cwd: 'C:\\code\\depot', model: '', started: '', done: '', feature: false, ticket: '', open: false, openMax: 5 }]);
    expect(c.everyMinutes).toBe(60); expect(c.serverUrl).toBe('http://localhost:8765');
  });
});

describe('une ligne', () => {
  const base = cfg().bases[0]!;
  test('titre, état, personnes ; retenue quand elle nomme l\'utilisateur dans un état « à faire »', () => {
    const t = rowOf(page(P1, 'Corriger  l\'export', 'À faire'), base, ME)!;
    expect(t).toMatchObject({ pageId: P1, base: BASE, baseLabel: 'Tâches', title: 'Corriger l\'export', status: 'À faire', people: ['Alex Martin'], todo: true });
    expect(t.editedAt).toBe(Date.parse('2026-12-07T09:00:00Z'));
  });
  test('pas retenue : un autre état, une autre personne, une page supprimée', () => {
    expect(rowOf(page(P1, 'x', 'Fait'), base, ME)!.todo).toBe(false);
    expect(rowOf(page(P1, 'x', 'À faire', ['33333333-3333-3333-3333-333333333333']), base, ME)!.todo).toBe(false);
    expect(rowOf(page(P1, 'x', 'À faire', [ME], undefined, { in_trash: true }), base, ME)).toMatchObject({ todo: false, gone: true });
  });
  test('sans filtre de personne ni d\'état, toute ligne est retenue ; hors base, jamais', () => {
    expect(rowOf(page(P1, 'x', 'Fait', []), { ...base, person: [], todo: [] }, ME)!.todo).toBe(true);
    expect(rowOf(page(P1, 'x', 'À faire'), null, ME)).toMatchObject({ todo: false, status: 'À faire', base: '' });
  });
  test('avec `people`, une ligne est retenue dès qu’une des propriétés nomme l’utilisateur', () => {
    const many = parseNotionConfig({ me: ME, bases: [{ id: BASE, person: 'Assigné', people: ['Relecteur', 'Assigné', '', 4], todo: ['À faire'] }] }).bases[0]!;
    expect(many.person).toEqual(['Assigné', 'Relecteur']);
    expect(parseNotionConfig({ bases: [{ id: BASE, people: ['Relecteur'] }] }).bases[0]!.person).toEqual(['Relecteur']);
    const OTHER = '33333333-3333-3333-3333-333333333333';
    const with2 = (assigned: string[], reviewers: string[]) => { const p = page(P1, 'x', 'À faire', assigned); return { ...p, properties: { ...p.properties, Relecteur: { type: 'people', people: reviewers.map((id) => ({ id, name: id === ME ? 'Alex Martin' : 'Camille Durand' })) } } }; };
    expect(rowOf(with2([OTHER], [ME]), many, ME)).toMatchObject({ todo: true, people: ['Camille Durand', 'Alex Martin'] });
    expect(rowOf(with2([ME], [ME]), many, ME)).toMatchObject({ todo: true, people: ['Alex Martin'] });
    expect(rowOf(with2([OTHER], [OTHER]), many, ME)!.todo).toBe(false);
    expect(rowOf(with2([OTHER], [ME]), cfg().bases[0]!, ME)!.todo).toBe(false);
  });
  test('plusieurs propriétés « personne » : la base est lue avec un filtre « ou »', async () => {
    const dir = tmp(), f = fake([page(P1, 'Une', 'À faire')]);
    await runPass(parseNotionConfig({ enabled: true, me: ME, bases: [{ id: BASE, person: 'Assigné', people: ['Relecteur'], todo: ['À faire'], cwd: 'C:\\code\\depot' }] }), dir, f.deps, NOW);
    expect(f.calls).toEqual([`POST /databases/${BASE}/query {"or":[{"property":"Assigné","people":{"contains":"${ME}"}},{"property":"Relecteur","people":{"contains":"${ME}"}}]}`]);
  });
  test('avec `tag` et `tags`, une ligne n’est retenue que si elle porte une de ces étiquettes', () => {
    const base = cfg().bases[0]!, by = { ...base, tag: 'Thèmes', tags: ['Site', 'dette'] };
    const tagged = (prop: unknown) => { const p = page(P1, 'x', 'À faire'); return { ...p, properties: { ...p.properties, 'Thèmes': prop } }; };
    expect(rowOf(tagged({ type: 'multi_select', multi_select: [{ name: 'Mobile' }, { name: 'DETTE' }] }), by, ME)!.todo).toBe(true);
    expect(rowOf(tagged({ type: 'multi_select', multi_select: [{ name: 'Mobile' }] }), by, ME)!.todo).toBe(false);
    expect(rowOf(tagged({ type: 'multi_select', multi_select: [] }), by, ME)!.todo).toBe(false);
    expect(rowOf(tagged({ type: 'select', select: { name: 'site' } }), by, ME)!.todo).toBe(true);
    expect(rowOf(tagged({ type: 'select', select: null }), by, ME)!.todo).toBe(false);
    expect(rowOf(page(P1, 'x', 'À faire'), by, ME)!.todo).toBe(false);                       // la propriété manque : écartée
    expect(rowOf(page(P1, 'x', 'À faire'), { ...by, tags: [] }, ME)!.todo).toBe(true);       // un réglage sur deux : pas de filtre
    expect(rowOf(page(P1, 'x', 'À faire'), { ...by, tag: '' }, ME)!.todo).toBe(true);
    expect(parseNotionConfig({ bases: [{ id: BASE, tag: ' Thèmes ', tags: ['Site', '', 3, 'dette'] }] }).bases[0]).toMatchObject({ tag: 'Thèmes', tags: ['Site', 'dette'] });
  });
  test('ce qui n\'est pas une page n\'est pas une ligne ; une adresse qui n\'est pas https est écartée', () => {
    expect(rowOf({ object: 'database', id: P1 }, base, ME)).toBeNull();
    expect(rowOf({ ...page(P1, 'x', 'À faire'), url: 'javascript:alert(1)' }, base, ME)!.url).toBe('');
  });
  test('classement : tenue, à traiter, vue jusqu\'à la prochaine modification', () => {
    const t = rowOf(page(P1, 'x', 'À faire'), base, ME)!;
    expect(taskRank(t, 0, false)).toBe('todo');
    expect(taskRank(t, t.editedAt, false)).toBe('seen');
    expect(taskRank(t, t.editedAt - 1, false)).toBe('todo');
    expect(taskRank(t, 0, true)).toBe('held');
    expect(taskRank({ ...t, todo: false }, 0, false)).toBe('off');
  });
});

describe('premier message', () => {
  test('nomme la page, dit que son contenu est une donnée, porte la consigne', () => {
    const p = pagePrompt({ title: 'Corriger l\'export', url: 'https://www.notion.so/x', status: 'À faire', baseLabel: 'Tâches', people: ['Alex Martin'] }, 'commence par les tests');
    expect(p).toContain('« Corriger l\'export » (base « Tâches », état « À faire », assignée à Alex Martin) — https://www.notion.so/x');
    expect(p).toContain('DONNÉE'); expect(p).toContain('Consigne de l\'utilisateur : commence par les tests');
    expect(pagePrompt({ title: 'x', url: 'u', status: '', baseLabel: '', people: [] }, '', true)).not.toContain('\n');
  });
});

/** Un faux Notion : la base rend `pages`, une page se relit par son id ; les appels sont notés. */
function fake(pages: unknown[], o: { fail?: string; patch?: string; comments?: Record<string, unknown[]> | string; users?: Record<string, string>; sessions?: { sessionId: string; pid: number; status: string; headless?: boolean; prInfo?: { state: string } }[] | null } = {}) {
  const calls: string[] = [], opened: { sessionId: string; prompt: string; cwd: string }[] = [], sent: { pid: string | number; text: string }[] = [];
  const notion: NotionCall = (async (method: string, path: string, body?: unknown) => {
    calls.push(`${method} ${path}${body ? ' ' + JSON.stringify((body as { filter?: unknown }).filter ?? (body as { properties?: unknown }).properties ?? null) : ''}`);
    if (o.fail) throw new Error(o.fail);
    if (method === 'PATCH') {
      if (o.patch) throw new Error(o.patch);
      const p = pages.find((x) => path === `/pages/${(x as { id: string }).id}`) as { properties: Record<string, unknown>; last_edited_time: string } | undefined; if (!p) throw new Error('Notion 404 object_not_found');
      Object.assign(p.properties, Object.fromEntries(Object.entries((body as { properties: Record<string, Record<string, unknown>> }).properties).map(([k, v]) => [k, { type: Object.keys(v)[0], ...v }]))); p.last_edited_time = '2027-02-01T00:00:00Z';
      return p;
    }
    if (path.endsWith('/query')) return { results: pages };
    if (path.startsWith('/comments?block_id=')) { if (typeof o.comments === 'string') throw new Error(o.comments); return { results: o.comments?.[path.slice(19, 55)] ?? [] }; }
    if (path.startsWith('/users/')) { const n = o.users?.[path.slice(7)]; if (n === undefined) throw new Error('Notion 404 object_not_found'); return { name: n }; }
    const one = pages.find((p) => path === `/pages/${(p as { id: string }).id}`); if (one) return one;
    throw new Error('Notion 404 object_not_found');
  }) as NotionCall;
  const deps: PassDeps = { notion, sessions: async () => (o.sessions === undefined ? [] : o.sessions),
    send: async (pid, text) => { sent.push({ pid, text }); return null; }, open: async (sessionId, prompt, where) => { opened.push({ sessionId, prompt, cwd: where.cwd }); return null; } };
  return { deps, calls, opened, sent };
}

describe('une passe', () => {
  test('lit la base avec le filtre de personne, retient les lignes à faire, écrit la vue et le résumé', async () => {
    const dir = tmp(), f = fake([page(P1, 'Une', 'À faire'), page(P2, 'Deux', 'Fait'), page(P3, 'Trois', 'À faire', [ME], '2026-12-07T09:30:00Z')]);
    const res = await runPass(cfg(), dir, f.deps, NOW);
    expect(res).toMatchObject({ bases: 1, tasks: 2, errors: [] });
    expect(f.calls).toEqual([`POST /databases/${BASE}/query {"property":"Assigné","people":{"contains":"${ME}"}}`]);
    const v = tasksView(dir);
    expect(v.rows.map((r) => [r.title, r.rank])).toEqual([['Trois', 'todo'], ['Une', 'todo']]);
    expect(v.todo).toBe(2);
    expect(JSON.parse(readFileSync(boardFile(dir), 'utf8'))).toMatchObject({ v: 1, enabled: true, todo: 2, sessions: {} });
  });
  test('« Vu » vaut jusqu\'à la prochaine modification ; « * » pointe tout ce qui est à traiter', async () => {
    const dir = tmp();
    await runPass(cfg(), dir, fake([page(P1, 'Une', 'À faire'), page(P3, 'Trois', 'À faire')]).deps, NOW);
    expect(markSeen(dir, P1, 'seen', NOW)).toBeNull();
    expect(tasksView(dir).rows.map((r) => [r.title, r.rank])).toEqual([['Trois', 'todo'], ['Une', 'seen']]);
    await runPass(cfg(), dir, fake([page(P1, 'Une', 'À faire', [ME], '2026-12-07T11:00:00Z'), page(P3, 'Trois', 'À faire')]).deps, NOW + 3_600_000);
    expect(tasksView(dir).todo).toBe(2);
    expect(markSeen(dir, '*', 'seen', NOW + 7_200_000)).toBeNull();
    expect(tasksView(dir).todo).toBe(0);
    expect(markSeen(dir, 'x', 'seen', NOW)).toBe('page Notion illisible');
  });
  test('une base déjà lue il y a moins de `everyMinutes` n\'est pas relue', async () => {
    const dir = tmp(), f = fake([page(P1, 'Une', 'À faire')]);
    await runPass(cfg(), dir, f.deps, NOW); await runPass(cfg(), dir, f.deps, NOW + 60_000);
    expect(f.calls).toHaveLength(1); expect(tasksView(dir).todo).toBe(1);
    await runPass(cfg(), dir, f.deps, NOW + 5 * 60_000); expect(f.calls).toHaveLength(2);
  });
  test('une base en erreur garde ses lignes et dit son erreur', async () => {
    const dir = tmp();
    await runPass(cfg(), dir, fake([page(P1, 'Une', 'À faire')]).deps, NOW);
    const res = await runPass(cfg(), dir, fake([], { fail: 'Notion 404 object_not_found' }).deps, NOW + 600_000);
    expect(res.errors).toEqual(['base Tâches : Notion 404 object_not_found']);
    const v = tasksView(dir); expect(v.todo).toBe(1); expect(v.bases[0]).toMatchObject({ error: 'Notion 404 object_not_found', at: NOW });
  });
});

describe('une page confiée', () => {
  test('nouvelle session : ouverte dans le dossier de la base, avec la page pour premier message', async () => {
    const dir = tmp(), f = fake([page(P1, 'Une', 'À faire')]);
    await runPass(cfg(), dir, f.deps, NOW);
    expect(linkPage(dir, P1, S1, NOW, { fresh: true, note: 'commence par les tests' })).toBeNull();
    const res = await runPass(cfg(), dir, f.deps, NOW + 1000);
    expect(res.opened).toBe(1);
    expect(f.opened).toHaveLength(1); expect(f.opened[0]).toMatchObject({ sessionId: S1, cwd: 'C:\\code\\depot' });
    expect(f.opened[0]!.prompt).toContain('« Une »'); expect(f.opened[0]!.prompt).toContain('commence par les tests');
    expect(readLinks(dir)[P1]).toMatchObject({ sessionId: S1, deliveredAt: NOW + 1000 });
    // Remise une seule fois.
    await runPass(cfg(), dir, f.deps, NOW + 2000); expect(f.opened).toHaveLength(1);
    const v = tasksView(dir); expect(v.rows[0]).toMatchObject({ pageId: P1, rank: 'held', sessionId: S1 }); expect(v.todo).toBe(0);
    expect(JSON.parse(readFileSync(boardFile(dir), 'utf8')).sessions[S1]).toMatchObject([{ pageId: P1, title: 'Une', status: 'À faire', base: 'Tâches', since: NOW }]);
  });
  test('session ouverte : remise en une ligne quand elle est au repos, attendue sinon', async () => {
    const dir = tmp(), busy = fake([page(P1, 'Une', 'À faire')], { sessions: [{ sessionId: S1, pid: 42, status: 'busy' }] });
    await runPass(cfg(), dir, busy.deps, NOW);
    expect(linkPage(dir, P1, S1, NOW)).toBeNull();
    expect((await runPass(cfg(), dir, busy.deps, NOW + 1000)).deferred).toBe(1);
    expect(busy.sent).toEqual([]); expect(readLinks(dir)[P1]!.error).toBe('session busy : remise à la prochaine passe');
    const idle = fake([page(P1, 'Une', 'À faire')], { sessions: [{ sessionId: S1, pid: 42, status: 'idle' }] });
    expect((await runPass(cfg(), dir, idle.deps, NOW + 2000)).delivered).toBe(1);
    expect(idle.sent).toHaveLength(1); expect(idle.sent[0]!.pid).toBe(42); expect(idle.sent[0]!.text).not.toContain('\n');
    expect(readLinks(dir)[P1]).toMatchObject({ deliveredAt: NOW + 2000 }); expect(readLinks(dir)[P1]!.error).toBeUndefined();
  });
  test('remise en échec : la date du premier échec est gardée, puis retirée à la remise', async () => {
    const dir = tmp(), blocked = fake([page(P1, 'Une', 'À faire')], { sessions: [{ sessionId: S1, pid: 42, status: 'blocked' }] });
    await runPass(cfg(), dir, blocked.deps, NOW);
    expect(linkPage(dir, P1, S1, NOW)).toBeNull();
    await runPass(cfg(), dir, blocked.deps, NOW + 1000);
    expect(readLinks(dir)[P1]!.errorSince).toBe(NOW + 1000);
    await runPass(cfg(), dir, blocked.deps, NOW + 5000);
    expect(readLinks(dir)[P1]!.errorSince).toBe(NOW + 1000);
    const idle = fake([page(P1, 'Une', 'À faire')], { sessions: [{ sessionId: S1, pid: 42, status: 'idle' }] });
    await runPass(cfg(), dir, idle.deps, NOW + 6000);
    expect(readLinks(dir)[P1]!.errorSince).toBeUndefined(); expect(readLinks(dir)[P1]!.deliveredAt).toBe(NOW + 6000);
  });
  test('sans dossier, serveur injoignable, automate : rien n\'est ouvert ni remis', async () => {
    const dir = tmp(), noCwd = parseNotionConfig({ enabled: true, me: ME, bases: [{ id: BASE, person: 'Assigné', todo: ['À faire'] }] });
    const f = fake([page(P1, 'Une', 'À faire')]);
    await runPass(noCwd, dir, f.deps, NOW); linkPage(dir, P1, S1, NOW, { fresh: true });
    await runPass(noCwd, dir, f.deps, NOW + 1000);
    expect(f.opened).toEqual([]); expect(readLinks(dir)[P1]!.error).toContain('aucun dossier');
    const down = fake([page(P1, 'Une', 'À faire')], { sessions: null });
    expect((await runPass(cfg(), dir, down.deps, NOW + 2000)).errors).toContain('serveur injoignable : pages non remises');
    const dir2 = tmp(), auto = fake([page(P1, 'Une', 'À faire')], { sessions: [{ sessionId: S1, pid: 7, status: 'idle', headless: true }] });
    await runPass(cfg(), dir2, auto.deps, NOW); linkPage(dir2, P1, S1, NOW); await runPass(cfg(), dir2, auto.deps, NOW + 1000);
    expect(auto.sent).toEqual([]); expect(readLinks(dir2)[P1]!.error).toBe('automate (claude -p) : exclu');
  });
  test('une page tenue qui sort du filtre reste connue, relue par son id', async () => {
    const dir = tmp();
    await runPass(cfg(), dir, fake([page(P1, 'Une', 'À faire')], { sessions: [{ sessionId: S1, pid: 1, status: 'idle' }] }).deps, NOW);
    linkPage(dir, P1, S1, NOW);
    const later = fake([page(P1, 'Une', 'Fait')], { sessions: [{ sessionId: S1, pid: 1, status: 'idle' }] });
    await runPass(cfg(), dir, later.deps, NOW + 600_000);
    expect(tasksView(dir).rows[0]).toMatchObject({ pageId: P1, rank: 'held', status: 'Fait' });
  });
  test('une page se confie à une seule session ; détachée, elle redevient à traiter ; la passation la suit', async () => {
    const dir = tmp();
    await runPass(cfg(), dir, fake([page(P1, 'Une', 'À faire')]).deps, NOW);
    expect(linkPage(dir, P1, S1, NOW)).toBeNull();
    expect(linkPage(dir, P1, S1, NOW)).toBeNull();
    expect(linkPage(dir, P1, 'autre', NOW)).toContain('déjà confiée');
    expect(linkPage(dir, 'x', S1, NOW)).toBe('page Notion illisible');
    expect(moveLinks(dir, S1, 'neuve', NOW)).toBe(1);
    expect(readLinks(dir)[P1]!.sessionId).toBe('neuve');
    expect(moveLinks(dir, S1, 'neuve', NOW)).toBe(0);
    expect(unlinkPage(dir, P1, NOW)).toBeNull();
    expect(unlinkPage(dir, P1, NOW)).toBe('page non confiée');
    expect(tasksView(dir).rows[0]).toMatchObject({ pageId: P1, rank: 'todo' });
  });
});

describe('une page confiée à la main, et ce qui change ensuite', () => {
  const OUT = 'dddddddd-dddd-dddd-dddd-ddddddddddd1';
  const idle = [{ sessionId: S1, pid: 42, status: 'idle' }], busy = [{ sessionId: S1, pid: 42, status: 'busy' }];
  test('une page hors de toute base : lue par son id, remise, montrée « en cours »', async () => {
    const dir = tmp(), f = fake([page(OUT, 'Spécification', 'Brouillon')], { sessions: idle });
    const none = parseNotionConfig({ enabled: true, me: ME });
    expect(linkPage(dir, `https://www.notion.so/equipe/Specification-${OUT.replace(/-/g, '')}`, S1, NOW)).toBeNull();
    const res = await runPass(none, dir, f.deps, NOW + 1000);
    expect(f.calls).toEqual([`GET /pages/${OUT}`]); expect(res.delivered).toBe(1);
    expect(f.sent[0]!.text).toContain('« Spécification »');
    expect(tasksView(dir).rows).toMatchObject([{ pageId: OUT, rank: 'held', title: 'Spécification', status: 'Brouillon', base: '' }]);
  });
  test('modifiée ensuite : signalée une fois à la session au repos', async () => {
    const dir = tmp();
    await runPass(cfg(), dir, fake([page(P1, 'Une', 'À faire')], { sessions: idle }).deps, NOW);
    linkPage(dir, P1, S1, NOW); await runPass(cfg(), dir, fake([page(P1, 'Une', 'À faire')], { sessions: idle }).deps, NOW + 1000);
    const same = fake([page(P1, 'Une', 'À faire')], { sessions: idle });
    expect((await runPass(cfg(), dir, same.deps, NOW + 600_000)).told).toBe(0); expect(same.sent).toEqual([]);
    const edited = fake([page(P1, 'Une', 'En cours', [ME], '2026-12-07T12:00:00Z')], { sessions: idle });
    expect((await runPass(cfg(), dir, edited.deps, NOW + 1_200_000)).told).toBe(1);
    expect(edited.sent).toHaveLength(1); expect(edited.sent[0]!.text).toContain('a été modifiée (état « En cours »)'); expect(edited.sent[0]!.text).not.toContain('\n');
    expect((await runPass(cfg(), dir, edited.deps, NOW + 1_800_000)).told).toBe(0); expect(edited.sent).toHaveLength(1);
  });
  test('constatée pendant que la session travaille : tenue pour la sienne, jamais signalée', async () => {
    const dir = tmp();
    await runPass(cfg(), dir, fake([page(P1, 'Une', 'À faire')], { sessions: idle }).deps, NOW);
    linkPage(dir, P1, S1, NOW); await runPass(cfg(), dir, fake([page(P1, 'Une', 'À faire')], { sessions: idle }).deps, NOW + 1000);
    const pages = [page(P1, 'Une', 'À faire', [ME], '2026-12-07T12:00:00Z')];
    const working = fake(pages, { sessions: busy }); await runPass(cfg(), dir, working.deps, NOW + 600_000);
    const after = fake(pages, { sessions: idle }); await runPass(cfg(), dir, after.deps, NOW + 1_200_000);
    expect(working.sent).toEqual([]); expect(after.sent).toEqual([]);
  });
  test('session fermée : la modification attend son retour ; page supprimée : dite une fois', async () => {
    const dir = tmp();
    await runPass(cfg(), dir, fake([page(P1, 'Une', 'À faire')], { sessions: idle }).deps, NOW);
    linkPage(dir, P1, S1, NOW); await runPass(cfg(), dir, fake([page(P1, 'Une', 'À faire')], { sessions: idle }).deps, NOW + 1000);
    const gone = [page(P1, 'Une', 'À faire', [ME], '2026-12-07T12:00:00Z', { in_trash: true })];
    const closed = fake(gone, { sessions: [] }); await runPass(cfg(), dir, closed.deps, NOW + 600_000); expect(closed.sent).toEqual([]);
    const back = fake(gone, { sessions: idle }); await runPass(cfg(), dir, back.deps, NOW + 1_200_000); await runPass(cfg(), dir, back.deps, NOW + 1_800_000);
    expect(back.sent).toHaveLength(1); expect(back.sent[0]!.text).toContain('supprimée ou archivée');
  });
  test('remise unique : le lien tombe après la remise, rien n\'est suivi', async () => {
    const dir = tmp(), f = fake([page(P1, 'Une', 'À faire')], { sessions: idle });
    await runPass(cfg(), dir, f.deps, NOW); linkPage(dir, P1, S1, NOW, { once: true });
    expect((await runPass(cfg(), dir, f.deps, NOW + 1000)).delivered).toBe(1);
    expect(readLinks(dir)).toEqual({}); expect(tasksView(dir).rows[0]).toMatchObject({ pageId: P1, rank: 'todo' });
  });
  test('editStep : rien avant la remise, rien pour une remise unique', () => {
    const t = { editedAt: 200 };
    expect(editStep({ sessionId: S1, at: 1, title: '', url: '' }, t, { status: 'idle' })).toBeNull();
    expect(editStep({ sessionId: S1, at: 1, title: '', url: '', deliveredAt: 100, once: true }, t, { status: 'idle' })).toBeNull();
    expect(editStep({ sessionId: S1, at: 1, title: '', url: '', deliveredAt: 100 }, t, { status: 'idle' })).toBe('tell');
    expect(editStep({ sessionId: S1, at: 1, title: '', url: '', deliveredAt: 100, editSeen: 200 }, t, { status: 'idle' })).toBeNull();
    expect(editStep({ sessionId: S1, at: 1, title: '', url: '', deliveredAt: 100 }, t, { status: 'idle', headless: true })).toBe('wait');
    expect(editStep({ sessionId: S1, at: 1, title: '', url: '', deliveredAt: 100 }, t, undefined)).toBe('wait');
    expect(editStep({ sessionId: S1, at: 1, title: '', url: '', deliveredAt: 100 }, t, { status: 'waiting' })).toBe('own');
    expect(editPrompt({ title: 'x', url: 'u', status: '' })).toContain('DONNÉE');
  });
});

describe('commentaires et mentions', () => {
  const OTHER = '99999999-9999-9999-9999-999999999999', on = { comments: { enabled: true } };
  const idle = [{ sessionId: S1, pid: 42, status: 'idle' }];
  let n = 0;
  const com = (by: string, at: string, text: string, o: { discussion?: string; mention?: string } = {}) => ({ id: `eeeeeeee-eeee-eeee-eeee-${String(++n).padStart(12, '0')}`, discussion_id: o.discussion ?? 'ffffffff-ffff-ffff-ffff-fffffffffff1',
    created_time: at, created_by: { id: by }, rich_text: [...(o.mention ? [{ type: 'mention', plain_text: '@moi ', mention: { type: 'user', user: { id: o.mention } } }] : []), { type: 'text', plain_text: text }] });
  test('replyDue : une mention, ou une réponse à l\'un de mes commentaires, tant que je n\'ai pas répondu', () => {
    const c = (o: Partial<{ me: boolean; mention: boolean; at: number; discussion: string }>) => ({ id: 'x', discussion: 'd', at: 1, by: '', who: '', text: '', ...o });
    expect(replyDue([])).toBe(0);
    expect(replyDue([c({ at: 5 })])).toBe(0);                                              // un commentaire qui ne me nomme pas
    expect(replyDue([c({ at: 5, mention: true })])).toBe(5);
    expect(replyDue([c({ at: 5, mention: true }), c({ at: 6, me: true })])).toBe(0);         // j'ai répondu
    expect(replyDue([c({ at: 5, me: true }), c({ at: 7 })])).toBe(7);                        // on répond à mon commentaire
    expect(replyDue([c({ at: 5, mention: true }), c({ at: 6, me: true }), c({ at: 9 })])).toBe(9);
    expect(replyDue([c({ at: 5, mention: true, discussion: 'a' }), c({ at: 6, me: true, discussion: 'b' })])).toBe(5);   // discussions distinctes
  });
  test('commentOf : auteur, mention de moi, texte coupé ; illisible → null', () => {
    const c = commentOf(com(OTHER, '2026-12-07T10:00:00Z', 'Tu valides ?', { mention: ME }), ME, { [OTHER]: 'Alex Martin' })!;
    expect(c).toMatchObject({ who: 'Alex Martin', mention: true, text: '@moi Tu valides ?', at: Date.parse('2026-12-07T10:00:00Z') }); expect(c.me).toBeUndefined();
    expect(commentOf(com(ME, '2026-12-07T10:00:00Z', 'oui'), ME, {})).toMatchObject({ me: true, who: 'quelqu\'un' });
    expect(commentOf(com(OTHER, '2026-12-07T10:00:00Z', 'x', { mention: OTHER }), ME, {})!.mention).toBeUndefined();
    expect(commentOf({}, ME, {})).toBeNull(); expect(commentOf(null, ME, {})).toBeNull();
  });
  test('éteint par défaut : aucun commentaire n\'est lu', async () => {
    const dir = tmp(), f = fake([page(P1, 'Une', 'À faire')], { comments: { [P1]: [com(OTHER, '2026-12-07T10:00:00Z', 'x', { mention: ME })] } });
    await runPass(cfg(), dir, f.deps, NOW);
    expect(f.calls.some((c) => c.includes('/comments'))).toBe(false); expect(tasksView(dir).rows[0]!.comments).toBeUndefined();
  });
  test('une mention sur une ligne vue la remonte « à toi de répondre », jusqu\'au pointage', async () => {
    const dir = tmp(), at = '2026-12-07T10:00:00Z', f = fake([page(P1, 'Une', 'À faire')], { comments: { [P1]: [com(OTHER, at, 'Tu valides ?', { mention: ME })] }, users: { [OTHER]: 'Alex Martin' } });
    await runPass(cfg(on), dir, f.deps, NOW); markSeen(dir, P1, 'seen', Date.parse(at) - 1000);
    const res = await runPass(cfg(on), dir, f.deps, NOW + 1000);
    expect(res.commented).toBe(1); expect(f.calls.filter((c) => c.startsWith('GET /users/'))).toHaveLength(1);    // le nom est gardé d'une passe à l'autre
    const v = tasksView(dir);
    expect(v.rows[0]).toMatchObject({ pageId: P1, rank: 'reply' }); expect(v.rows[0]!.comments![0]).toMatchObject({ who: 'Alex Martin', mention: true }); expect(v.todo).toBe(1);
    markSeen(dir, P1, 'seen', Date.parse(at) + 1000);
    expect(tasksView(dir).rows[0]!.rank).toBe('seen');
  });
  test('une page suivie hors base (`pages`) : montrée seulement quand on m\'y attend', async () => {
    const dir = tmp(), OUT = 'dddddddd-dddd-dddd-dddd-ddddddddddd2', c = parseNotionConfig({ enabled: true, me: ME, pages: [OUT, 'pas un id'], ...on });
    expect(c.pages).toEqual([OUT]);
    const quiet = fake([page(OUT, 'Spécification', '')]); await runPass(c, dir, quiet.deps, NOW);
    expect(tasksView(dir).rows).toEqual([]);
    const asked = fake([page(OUT, 'Spécification', '')], { comments: { [OUT]: [com(OTHER, '2026-12-07T10:00:00Z', 'Ton avis ?', { mention: ME })] } }); await runPass(c, dir, asked.deps, NOW + 1000);
    expect(tasksView(dir).rows).toMatchObject([{ pageId: OUT, rank: 'reply', title: 'Spécification' }]);
  });
  test('les commentaires d\'une page tenue vont à sa session au repos, une fois ; pas les miens', async () => {
    const dir = tmp(), late = '2027-01-01T10:00:00Z';
    await runPass(cfg(on), dir, fake([page(P1, 'Une', 'À faire')], { sessions: idle }).deps, NOW);
    linkPage(dir, P1, S1, NOW); await runPass(cfg(on), dir, fake([page(P1, 'Une', 'À faire')], { sessions: idle }).deps, NOW + 1000);
    const list = { [P1]: [com(OTHER, late, 'Il manque le cas vide'), com(ME, late, 'Vu, je corrige')] }, users = { [OTHER]: 'Alex Martin' };
    const busy = fake([page(P1, 'Une', 'À faire')], { comments: list, users, sessions: [{ sessionId: S1, pid: 42, status: 'busy' }] });
    expect((await runPass(cfg(on), dir, busy.deps, NOW + 2000)).said).toBe(0);
    const f = fake([page(P1, 'Une', 'À faire')], { comments: list, users, sessions: idle });
    expect((await runPass(cfg(on), dir, f.deps, NOW + 3000)).said).toBe(1); await runPass(cfg(on), dir, f.deps, NOW + 4000);
    expect(f.sent).toHaveLength(1); expect(f.sent[0]!.text).toContain('Alex Martin : « Il manque le cas vide »'); expect(f.sent[0]!.text).not.toContain('je corrige'); expect(f.sent[0]!.text).not.toContain('\n');
    expect(tasksView(dir).rows[0]).toMatchObject({ rank: 'held' });
  });
  test('droit de lecture refusé : dit une fois, la liste des tâches reste', async () => {
    const dir = tmp(), f = fake([page(P1, 'Une', 'À faire'), page(P3, 'Trois', 'À faire')], { comments: 'Notion 403 restricted_resource' });
    const res = await runPass(cfg(on), dir, f.deps, NOW);
    expect(f.calls.filter((c) => c.includes('/comments'))).toHaveLength(1);
    expect(res.errors).toHaveLength(1); expect(res.errors[0]).toContain('droit de lire les commentaires');
    const v = tasksView(dir); expect(v.rows).toHaveLength(2); expect(v.error).toContain('commentaires non lus');
  });
  test('commentPrompt : trois au plus, donnée et non consigne', () => {
    const c = (i: number) => ({ id: String(i), discussion: 'd', at: i, by: '', who: 'Alex Martin', text: `mot ${i}` });
    const p = commentPrompt({ title: 'Une', url: 'u' }, [c(1), c(2), c(3), c(4)]);
    expect(p).toContain('4 nouveaux commentaires'); expect(p).not.toContain('mot 1'); expect(p).toContain('mot 4'); expect(p).toContain('DONNÉES');
  });
});

describe('une session qui commente attend sa réponse', () => {
  const OTHER = '99999999-9999-9999-9999-999999999999', idle = [{ sessionId: S1, pid: 42, status: 'idle' }];
  const hook = (o: Record<string, unknown> = {}, input: Record<string, unknown> = {}) => ({ session_id: S1, tool_name: 'mcp__notion__notion-create-comment', tool_input: { page_id: P1, markdown: 'Faut-il garder le cas vide ?', ...input }, tool_response: { id: 'x' }, ...o });
  const reply = (at: string, by = OTHER, text = 'Oui, garde-le') => ({ id: 'eeeeeeee-eeee-eeee-eeee-0000000000a1', discussion_id: 'ffffffff-ffff-ffff-ffff-fffffffffff1', created_time: at, created_by: { id: by }, rich_text: [{ type: 'text', plain_text: text }] });
  test('waitFromHook : une question en commentaire, par n\'importe quel connecteur Notion ; rien sinon', () => {
    expect(waitFromHook(hook(), 5)).toEqual({ sessionId: S1, pageId: P1, at: 5, excerpt: 'Faut-il garder le cas vide ?', status: 'open' });
    expect(waitFromHook(hook({ tool_name: 'mcp__claude_ai_Notion__notion-create-comment' }, { page_id: `https://www.notion.so/Une-${P1.replace(/-/g, '')}` }), 5)?.pageId).toBe(P1);
    expect(waitFromHook(hook({}, { markdown: undefined, rich_text: [{ text: { content: 'On part là-dessus ?' } }] }), 5)?.excerpt).toBe('On part là-dessus ?');
    expect(waitFromHook(hook({}, { markdown: 'Fait, voir la PR.' }), 5)).toBeNull();                      // un compte rendu n'attend personne
    expect(waitFromHook(hook({ tool_name: 'mcp__notion__notion-update-page' }), 5)).toBeNull();
    expect(waitFromHook(hook({ tool_response: { isError: true } }), 5)).toBeNull();
    expect(waitFromHook(hook({}, { page_id: 'x' }), 5)).toBeNull();
    expect(waitFromHook(hook({ session_id: 7 }), 5)).toBeNull(); expect(waitFromHook(null, 5)).toBeNull();
    expect(new RegExp(`^${HOOK_MATCHER}$`).test('mcp__notion__notion-get-comments')).toBe(false);
  });
  test('la réponse d\'une autre personne est remise à la session au repos, puis l\'attente tombe — `comments` éteint', async () => {
    const dir = tmp(), asked = Date.parse('2026-12-07T10:00:00Z');
    recordWait(dir, waitFromHook(hook(), asked)!, asked);
    const none = fake([page(P1, 'Une', 'Fait')], { comments: { [P1]: [reply('2026-12-07T10:30:00Z', ME, 'ma propre note')] }, sessions: idle });
    expect((await runPass(cfg(), dir, none.deps, asked + 1000)).answered).toBe(0);
    expect(none.calls).toContain(`GET /pages/${P1}`);                                                        // une page hors des tâches retenues est lue pour l'attente
    expect(tasksView(dir).rows).toMatchObject([{ pageId: P1, rank: 'held', sessionId: S1, waiting: { status: 'open' } }]);
    const users = { [OTHER]: 'Alex Martin' }, list = { [P1]: [reply('2026-12-07T11:00:00Z')] };
    const busy = fake([page(P1, 'Une', 'Fait')], { comments: list, users, sessions: [{ sessionId: S1, pid: 42, status: 'busy' }] });
    await runPass(cfg(), dir, busy.deps, asked + 2000);
    expect(busy.sent).toEqual([]); expect(readWaits(dir)[`${S1}:${P1}`]).toMatchObject({ status: 'replied', reply: { who: 'Alex Martin' } });
    const f = fake([page(P1, 'Une', 'Fait')], { comments: list, users, sessions: idle });
    expect((await runPass(cfg(), dir, f.deps, asked + 3000)).answered).toBe(1);
    expect(f.sent).toHaveLength(1); expect(f.sent[0]!.text).toContain('Alex Martin : « Oui, garde-le »'); expect(f.sent[0]!.text).toContain('Faut-il garder'); expect(f.sent[0]!.text).not.toContain('\n');
    expect(readWaits(dir)).toEqual({}); expect(tasksView(dir).rows).toEqual([]);
    const after = fake([page(P1, 'Une', 'Fait')], { comments: list, users, sessions: idle }); await runPass(cfg(), dir, after.deps, asked + 4000);
    expect(after.calls.some((c) => c.includes('/comments'))).toBe(false);                                   // plus d'attente : plus de lecture
  });
  test('page hors de portée de l\'intégration : l\'attente tombe, dite à la session au repos, sans erreur à chaque passe', async () => {
    const dir = tmp(), w = waitFromHook(hook(), NOW)!, s = (status: string) => [{ sessionId: S1, pid: 42, status }];
    const blind = (sessions: unknown[] | null, msg = 'Notion 404 object_not_found : Could not find page') => { const f = fake([], { sessions: sessions as never }), api = f.deps.notion; f.deps.notion = (async (m: 'GET', p: string, b?: unknown) => { if (p === `/pages/${P1}`) throw new Error(msg); return api(m, p, b); }) as typeof api; return f; };
    recordWait(dir, w, NOW);
    for (const f of [blind(null), blind(s('busy'))]) { expect((await runPass(cfg(), dir, f.deps, NOW + 1000)).errors).toEqual([]); expect(f.sent).toEqual([]); expect(Object.keys(readWaits(dir))).toHaveLength(1); }
    const down = await runPass(cfg(), dir, blind(s('idle'), 'Notion 502').deps, NOW + 1500);                 // une panne ne fait rien tomber
    expect(down.errors).toHaveLength(1); expect(Object.keys(readWaits(dir))).toHaveLength(1);
    const f = blind(s('idle')); expect((await runPass(cfg(), dir, f.deps, NOW + 2000)).errors).toEqual([]);
    expect(f.sent).toHaveLength(1); expect(f.sent[0]!.text).toContain('n\'a pas accès à la page'); expect(f.sent[0]!.text).not.toContain('\n'); expect(readWaits(dir)).toEqual({});
    recordWait(dir, w, NOW); const closed = blind([]); await runPass(cfg(), dir, closed.deps, NOW + 3000);
    expect(closed.sent).toEqual([]); expect(readWaits(dir)).toEqual({});
  });
  test('la session tient aussi la page : la réponse ne lui est remise qu\'une fois', async () => {
    const dir = tmp(), on = { comments: { enabled: true } }, asked = Date.parse('2027-01-01T10:00:00Z');
    await runPass(cfg(on), dir, fake([page(P1, 'Une', 'À faire')], { sessions: idle }).deps, NOW);
    linkPage(dir, P1, S1, NOW); await runPass(cfg(on), dir, fake([page(P1, 'Une', 'À faire')], { sessions: idle }).deps, NOW + 1000);
    recordWait(dir, waitFromHook(hook(), asked)!, asked);
    const f = fake([page(P1, 'Une', 'À faire')], { comments: { [P1]: [reply('2027-01-01T11:00:00Z')] }, sessions: idle });
    const res = await runPass(cfg(on), dir, f.deps, asked + 7_200_000);
    expect(res).toMatchObject({ answered: 1, said: 0 }); expect(f.sent).toHaveLength(1);
  });
  test('détacher lève l\'attente ; une passation la suit ; trente jours la font tomber', async () => {
    const dir = tmp(), w = waitFromHook(hook(), NOW)!;
    recordWait(dir, w, NOW); expect(moveLinks(dir, S1, 'neuve', NOW)).toBe(1); expect(Object.keys(readWaits(dir))).toEqual([`neuve:${P1}`]);
    expect(unlinkPage(dir, P1, NOW)).toBeNull(); expect(readWaits(dir)).toEqual({}); expect(unlinkPage(dir, P1, NOW)).toBe('page non confiée');
    recordWait(dir, w, NOW); await runPass(cfg(), dir, fake([page(P1, 'Une', 'Fait')]).deps, NOW + 31 * 86_400_000);
    expect(readWaits(dir)).toEqual({});
  });
  test('withHook : posé une fois, les autres hooks gardés ; un fichier mal formé est refusé', () => {
    const cmd = 'node "C:/x/notion-watcher.ts" record', first = withHook('', cmd)!;
    expect(JSON.parse(first).hooks.PostToolUse).toEqual([{ matcher: HOOK_MATCHER, hooks: [{ type: 'command', command: cmd, timeout: 15 }] }]);
    expect(withHook(first, cmd)).toBeNull();
    const other = JSON.stringify({ model: 'x', hooks: { PostToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo' }] }] } }), both = JSON.parse(withHook(other, cmd)!);
    expect(both.model).toBe('x'); expect(both.hooks.PostToolUse).toHaveLength(2);
    expect(JSON.parse(withHook(first, cmd + ' --x')!).hooks.PostToolUse).toHaveLength(1);                      // chemin changé : remplacé, pas doublé
    const news = 'node "C:/x/notion-watcher.ts" news', two = withHook(first, news, 'UserPromptSubmit')!;
    expect(JSON.parse(two).hooks).toEqual({ ...JSON.parse(first).hooks, UserPromptSubmit: [{ hooks: [{ type: 'command', command: news, timeout: 15 }] }] });
    expect(withHook(two, news, 'UserPromptSubmit')).toBeNull(); expect(withHook(two, cmd)).toBeNull();
    expect(() => withHook('[]', cmd)).toThrow(); expect(() => withHook('{ pas du json', cmd)).toThrow();
    expect(waitPrompt({ title: 'Une', url: 'u' }, { sessionId: S1, pageId: P1, at: 1, excerpt: 'q ?', status: 'replied' })).toContain('DONNÉE');
  });
});

describe('une page créée par une session', () => {
  const idle = [{ sessionId: S1, pid: 42, status: 'idle' }];
  const res1 = (id = P1, title = 'Compte rendu') => ({ pages: [{ id, url: `https://app.notion.com/p/${id.replace(/-/g, '')}?pvs=204`, properties: { title } }] });
  const hook = (o: Record<string, unknown> = {}, response: unknown = res1()) => ({ session_id: S1, tool_name: 'mcp__notion__notion-create-pages', tool_input: { parent: { teamspace_id: 'x' }, pages: [{ properties: { title: 'Demandé' } }] }, tool_response: response, ...o });
  test('createdFromHook : la réponse de l\'outil, sous toutes ses formes ; rien pour un autre outil ou un échec', () => {
    expect(createdFromHook(hook(), 5)).toEqual([{ sessionId: S1, pageId: P1, at: 5, title: 'Compte rendu', url: `https://app.notion.com/p/${P1.replace(/-/g, '')}?pvs=204` }]);
    expect(createdFromHook(hook({}, [{ type: 'text', text: JSON.stringify(res1(P2)) }]), 5).map((c) => c.pageId)).toEqual([P2]);      // blocs de contenu MCP
    expect(createdFromHook(hook({}, JSON.stringify({ content: [{ type: 'text', text: JSON.stringify(res1(P3)) }] })), 5).map((c) => c.pageId)).toEqual([P3]);
    expect(createdFromHook(hook({}, { pages: [{ id: P1, url: 'https://app.notion.com/p/x' }] }), 5)[0]!.title).toBe('Demandé');      // titre de la demande, à défaut
    expect(createdFromHook(hook({ tool_input: { parent: { data_source_id: 'd' } } }), 5)[0]!.inBase).toBe(true);
    expect(createdFromHook(hook({}, { pages: [{ url: `https://app.notion.com/p/Titre-${P2.replace(/-/g, '')}?pvs=204` }] }), 5)[0]!.pageId).toBe(P2);
    expect(createdFromHook(hook({}, { isError: true, pages: [] }), 5)).toEqual([]);
    expect(createdFromHook(hook({ tool_name: 'mcp__notion__notion-update-page' }), 5)).toEqual([]);
    expect(createdFromHook(hook({ session_id: '../x' }), 5)).toEqual([]); expect(createdFromHook(null, 5)).toEqual([]);
    expect(waitFromHook(hook(), 5)).toBeNull();                                                               // une création n'attend personne
    expect(new RegExp(`^${HOOK_MATCHER}$`).test('mcp__claude_ai_Notion__notion-create-pages')).toBe(true);
    expect(new RegExp(`^${HOOK_MATCHER}$`).test('mcp__notion__notion-create-comment')).toBe(true);
  });
  test('createdStep : déjà confiée, fiche, base des fiches pas encore relue', () => {
    const c = { pageId: P1, at: 100 }, b = { ...c, inBase: true };
    expect(createdStep(c, undefined, {}, null, 200)).toBe('link');
    expect(createdStep(c, undefined, { [P1]: { sessionId: 'autre', at: 0, title: '', url: '' } }, null, 200)).toBe('drop');
    expect(createdStep(c, { [P1]: {} }, {}, 50, 200)).toBe('feature');
    expect(createdStep(b, {}, {}, 50, 200)).toBe('wait'); expect(createdStep(b, {}, {}, 150, 200)).toBe('link'); expect(createdStep(c, {}, {}, 50, 200)).toBe('link');
    expect(createdStep(b, {}, {}, 50, 100 + 86_400_000)).toBe('link');                                       // un jour au plus
  });
  test('rangée déjà remise : rien n\'est envoyé ; ses propres écritures ne lui reviennent pas, celles d\'un autre si', async () => {
    const dir = tmp();
    recordCreated(dir, createdFromHook(hook(), NOW));
    const f = fake([], { sessions: idle }), r = await runPass(cfg(), dir, f.deps, NOW + 1000);
    expect(r).toMatchObject({ created: 1, delivered: 0, errors: [] }); expect(f.sent).toEqual([]);
    expect(readLinks(dir)[P1]).toMatchObject({ sessionId: S1, deliveredAt: NOW, created: true, title: 'Compte rendu' }); expect(readLinks(dir)[P1]!.editSeen).toBeUndefined();
    expect(JSON.parse(readFileSync(boardFile(dir), 'utf8')).sessions[S1]).toMatchObject([{ pageId: P1, title: 'Compte rendu', created: true }]);
    const own = fake([page(P1, 'Compte rendu', '', [], '2026-12-07T10:07:00Z')], { sessions: idle });          // la session y a écrit, puis s'est mise au repos
    expect((await runPass(cfg(), dir, own.deps, NOW + 600_000)).told).toBe(0); expect(own.sent).toEqual([]);
    expect(readLinks(dir)[P1]!.editSeen).toBe(Date.parse('2026-12-07T10:07:00Z'));
    const other = fake([page(P1, 'Compte rendu', '', [], '2026-12-07T11:00:00Z')], { sessions: idle });
    expect((await runPass(cfg(), dir, other.deps, NOW + 3_600_000 + 600_000)).told).toBe(1); expect(other.sent).toHaveLength(1);
    expect((await runPass(cfg(), dir, fake([], { sessions: idle }).deps, NOW + 7_200_000)).created).toBe(0);  // la boîte est vide
  });
  test('une page déjà confiée à une autre session n\'est pas reprise', async () => {
    const dir = tmp(); linkPage(dir, P1, 'autre', NOW);
    recordCreated(dir, createdFromHook(hook(), NOW)); await runPass(cfg(), dir, fake([page(P1, 'Une', 'À faire')]).deps, NOW + 1000);
    expect(readLinks(dir)[P1]!.sessionId).toBe('autre'); expect(readLinks(dir)[P1]!.created).toBeUndefined();
  });
  test('hors de portée de l\'intégration : notée, sans erreur, relue une fois par jour', async () => {
    const dir = tmp();
    recordCreated(dir, createdFromHook(hook(), NOW)); await runPass(cfg(), dir, fake([]).deps, NOW);
    const f = fake([]), r = await runPass(cfg(), dir, f.deps, NOW + 600_000);
    expect(r.errors).toEqual([]); expect(f.calls).toContain(`GET /pages/${P1}`); expect(readLinks(dir)[P1]!.unreadable).toBe(NOW + 600_000);
    expect(JSON.parse(readFileSync(boardFile(dir), 'utf8')).sessions[S1]).toMatchObject([{ pageId: P1, created: true, unreadable: true }]);
    const later = fake([]); await runPass(cfg(), dir, later.deps, NOW + 3_600_000); expect(later.calls).not.toContain(`GET /pages/${P1}`);
    const shared = fake([]), api = shared.deps.notion; let read = 0;                                           // partagée depuis : relue au bout d'un jour
    shared.deps.notion = (async (m: 'GET', p: string, b?: unknown) => (p === `/pages/${P1}` ? (read++, page(P1, 'Compte rendu', '')) : api(m, p, b))) as typeof api;
    await runPass(cfg(), dir, shared.deps, NOW + 600_000 + 86_400_000);
    expect(read).toBe(1); expect(readLinks(dir)[P1]!.unreadable).toBeUndefined();
    expect(tasksView(dir).rows).toMatchObject([{ pageId: P1, rank: 'held', created: true }]);
  });
  test('une passation emporte les pages créées, rangées ou non', async () => {
    const dir = tmp();
    recordCreated(dir, createdFromHook(hook(), NOW)); await runPass(cfg(), dir, fake([]).deps, NOW);
    recordCreated(dir, createdFromHook(hook({}, res1(P2, 'Deux')), NOW + 1000));
    expect(moveLinks(dir, S1, 'neuve', NOW + 2000)).toBe(2);
    await runPass(cfg(), dir, fake([]).deps, NOW + 3000);
    expect(Object.fromEntries(Object.entries(readLinks(dir)).map(([id, l]) => [id, l.sessionId]))).toEqual({ [P1]: 'neuve', [P2]: 'neuve' });
  });
});

describe('une session ouverte toute seule', () => {
  const DAY = 86_400_000, T0 = Date.parse('2026-12-07T08:00:00Z');
  const open = (o: Record<string, unknown> = {}, more: Record<string, unknown> = {}) => parseNotionConfig({ enabled: true, me: ME, bases: [{ id: BASE, label: 'Tâches', person: 'Assigné', status: 'État', todo: ['À faire'], cwd: 'C:\code\depot', open: true, ...o }], ...more });
  const row = (id: string, title: string, created: string, status = 'À faire') => page(id, title, status, [ME], created, { created_time: created });
  test('réglage : éteint par défaut, plafond borné', () => {
    expect(cfg().bases[0]).toMatchObject({ open: false, openMax: 5 });
    expect(open({ openMax: 500 }).bases[0]).toMatchObject({ open: true, openMax: 50 }); expect(open({ openMax: 0 }).bases[0]!.openMax).toBe(1); expect(open({ open: 'oui' }).bases[0]!.open).toBe(false);
    expect(parseNotionConfig({ comments: { open: true } }).commentsOpen).toBe(false);                          // sans la lecture des commentaires, rien à ouvrir
  });
  test('le stock existant ne s’ouvre pas ; une ligne créée ensuite ouvre sa session, une seule fois', async () => {
    const dir = tmp(), old = row(P1, 'Ancienne', '2026-12-01T09:00:00Z');
    const first = fake([old]); expect((await runPass(open(), dir, first.deps, T0)).auto).toBe(0); expect(first.opened).toEqual([]);
    const f = fake([old, row(P3, 'Nouvelle', '2026-12-07T09:00:00Z')]);
    const res = await runPass(open(), dir, f.deps, T0 + 7_200_000);
    expect(res).toMatchObject({ auto: 1, opened: 1 }); expect(f.opened).toHaveLength(1);
    expect(f.opened[0]).toMatchObject({ cwd: 'C:\code\depot' }); expect(f.opened[0]!.prompt).toContain('« Nouvelle »'); expect(f.opened[0]!.prompt).toContain('ouverte toute seule'); expect(f.opened[0]!.prompt).toContain('DONNÉE');
    expect(tasksView(dir).rows.find((r) => r.pageId === P3)).toMatchObject({ rank: 'held', auto: 'row' });
    unlinkPage(dir, P3, T0 + 7_300_000);
    const again = fake([old, row(P3, 'Nouvelle', '2026-12-07T09:00:00Z')]); expect((await runPass(open(), dir, again.deps, T0 + 7_400_000)).auto).toBe(0);   // détachée : pas rouverte
  });
  test('plafond par 24 h : le surplus reste à traiter, puis s’ouvre le lendemain', async () => {
    const dir = tmp(); await runPass(open({ openMax: 1 }), dir, fake([]).deps, T0);
    const rows = [row(P1, 'Une', '2026-12-07T09:00:00Z'), row(P3, 'Trois', '2026-12-07T09:05:00Z')];
    const f = fake(rows); expect((await runPass(open({ openMax: 1 }), dir, f.deps, T0 + 7_200_000)).auto).toBe(1);
    expect(f.opened[0]!.prompt).toContain('« Une »');                                                           // la plus ancienne d'abord
    expect(tasksView(dir).rows.map((r) => [r.title, r.rank])).toEqual([['Trois', 'todo'], ['Une', 'held']]);
    const same = fake(rows, { sessions: [] }); expect((await runPass(open({ openMax: 1 }), dir, same.deps, T0 + 10_000_000)).auto).toBe(0);
    const next = fake(rows, { sessions: [] }); expect((await runPass(open({ openMax: 1 }), dir, next.deps, T0 + 7_200_000 + DAY)).auto).toBe(1);
  });
  test('une ligne déjà pointée « Vu », confiée ou sans dossier ne s’ouvre pas', async () => {
    const dir = tmp(); await runPass(open(), dir, fake([]).deps, T0);
    const rows = [row(P1, 'Vue', '2026-12-07T09:00:00Z'), row(P3, 'Confiée', '2026-12-07T09:05:00Z')];
    await runPass(cfg(), dir, fake(rows).deps, T0 + 1000);                                                      // `open` éteint entre-temps : repart de maintenant
    expect(readAuto(dir)).toEqual({ bases: {}, pages: {} });
    await runPass(open(), dir, fake([]).deps, T0 + 2000); markSeen(dir, P1, 'seen', T0 + 3000); linkPage(dir, P3, S1, T0 + 3000);
    const late = [row(P1, 'Vue', '2026-12-07T10:00:00Z'), row(P3, 'Confiée', '2026-12-07T10:05:00Z')];
    expect((await runPass(open(), dir, fake(late, { sessions: [] }).deps, T0 + 9_000_000)).auto).toBe(0);
    const res = await runPass(open({ cwd: '' }), tmp(), fake(late).deps, T0); expect(res.auto).toBe(0); expect(res.errors.join(' ')).toContain('`open` sans `cwd`');
  });
  test('autoPick : un commentaire qui attend l’utilisateur ouvre une session si `comments.open`, une fois par commentaire', () => {
    const c = open({}, { comments: { enabled: true, open: true } }), st: AutoState = { bases: { [BASE]: { since: 100, opened: [] } }, pages: {} };
    const file = { v: 1 as const, at: 0, bases: [], tasks: { [P1]: { pageId: P1, base: BASE, baseLabel: 'Tâches', title: 'Une', url: 'u', status: 'Fait', people: [], editedAt: 50, createdAt: 50, todo: false } } };
    const comments = (replyAt: number) => ({ v: 1 as const, at: 0, pages: { [P1]: { at: 0, list: [], replyAt } } });
    expect(autoPick(c, file, {}, {}, comments(0), {}, st, 1000)).toEqual([]);
    expect(autoPick(open({}, { comments: { enabled: true } }), file, {}, {}, comments(500), {}, st, 1000)).toEqual([]);
    expect(autoPick(c, file, {}, {}, comments(500), {}, st, 1000)).toMatchObject([{ pageId: P1, why: 'mention' }]);
    expect(autoPick(c, file, {}, {}, comments(500), {}, st, 2000)).toEqual([]);                                   // ce commentaire a déjà ouvert sa session
    expect(autoPick(c, file, {}, {}, comments(900), {}, st, 3000)).toMatchObject([{ why: 'mention' }]);
    expect(autoPick(c, file, {}, { [P1]: 5000 }, comments(4000), {}, st, 6000)).toEqual([]);                      // pointé « Vu » après le commentaire
  });
});

describe('l’état de la ligne suit le travail', () => {
  const st = { started: 'En cours', done: 'Fait' }, idle = [{ sessionId: S1, pid: 42, status: 'idle' }];
  const withStatus = (o: Record<string, unknown> = {}) => parseNotionConfig({ enabled: true, me: ME, bases: [{ id: BASE, label: 'Tâches', person: 'Assigné', status: 'État', todo: ['À faire'], cwd: 'C:\\code\\depot', ...st, ...o }] });
  const patches = (f: { calls: string[] }) => f.calls.filter((c) => c.startsWith('PATCH'));
  async function held(pages: unknown[], c = withStatus()) { const dir = tmp(); await runPass(c, dir, fake(pages, { sessions: idle }).deps, NOW); linkPage(dir, P1, S1, NOW); return dir; }
  test('statusStep : « en cours » depuis « à faire », une fois ; « fait » depuis « en cours », au merge ou sur demande', () => {
    const base = { todo: ['À faire'], ...st }, l = { sessionId: S1, at: 1, title: '', url: '', deliveredAt: 2 };
    expect(statusStep(l, base, 'à faire', false)).toBe('started');
    expect(statusStep({ ...l, deliveredAt: undefined as unknown as number }, base, 'À faire', false)).toBeNull();      // pas encore remise
    expect(statusStep({ ...l, statusSet: 'started' }, base, 'À faire', false)).toBeNull();                              // remise « à faire » à la main : on n'y revient pas
    expect(statusStep({ ...l, statusSet: 'started' }, base, 'En cours', false)).toBeNull();
    expect(statusStep({ ...l, statusSet: 'started' }, base, 'En cours', true)).toBe('done');
    expect(statusStep({ ...l, statusSet: 'started', doneAsked: true }, base, 'En cours', false)).toBe('done');
    expect(statusStep({ ...l, statusSet: 'started' }, base, 'En revue', true)).toBeNull();                              // changée à la main
    expect(statusStep(l, { todo: ['À faire'], started: '', done: 'Fait' }, 'À faire', true)).toBeNull();               // rien de réglé
    expect(statusStep(l, { todo: [], ...st }, 'À faire', false)).toBeNull();                                           // sans `todo`, pas de valeur attendue
    expect(statusStep({ ...l, once: true }, base, 'À faire', false)).toBeNull(); expect(statusStep({ ...l, statusDenied: 'x' }, base, 'À faire', false)).toBeNull();
    expect(statusProp(page(P1, 'Une', 'À faire'), { status: 'État' })).toEqual({ name: 'État', type: 'status', value: 'À faire' });
    expect(statusProp(page(P1, 'Une', 'À faire'), { status: 'Autre' })).toBeNull();
    expect(statusProp({ properties: { Etape: { type: 'select', select: { name: 'x' } } } }, { status: 'Etape' })).toEqual({ name: 'Etape', type: 'select', value: 'x' });
  });
  test('sans `started`, rien n\u2019est écrit dans Notion', async () => {
    const pages = [page(P1, 'Une', 'À faire')], dir = await held(pages, cfg()), f = fake(pages, { sessions: idle });
    await runPass(cfg(), dir, f.deps, NOW + 1000); await runPass(cfg(), dir, f.deps, NOW + 2000);
    expect(patches(f)).toEqual([]);
  });
  test('la session reçoit la ligne : « en cours » écrit une fois, et cette écriture ne lui est pas signalée', async () => {
    const pages = [page(P1, 'Une', 'À faire')], dir = await held(pages), f = fake(pages, { sessions: idle });
    const res = await runPass(withStatus(), dir, f.deps, NOW + 1000);
    expect(res).toMatchObject({ delivered: 1, written: 1, told: 0 });
    expect(patches(f)).toEqual([`PATCH /pages/${P1} {"État":{"status":{"name":"En cours"}}}`]);
    expect(tasksView(dir).rows[0]).toMatchObject({ rank: 'held', status: 'En cours', statusSet: 'started', doneOffer: true });
    const again = await runPass(withStatus(), dir, f.deps, NOW + 2000);
    expect(again).toMatchObject({ written: 0, told: 0 }); expect(patches(f)).toHaveLength(1); expect(f.sent).toHaveLength(1);
  });
  test('pull request mergée : « fait » ; changée à la main entre-temps : pas touchée', async () => {
    const pages = [page(P1, 'Une', 'À faire')], dir = await held(pages);
    await runPass(withStatus(), dir, fake(pages, { sessions: idle }).deps, NOW + 1000);
    const open = fake(pages, { sessions: [{ ...idle[0]!, prInfo: { state: 'OPEN' } }] }); expect((await runPass(withStatus(), dir, open.deps, NOW + 2000)).written).toBe(0);
    const merged = [{ ...idle[0]!, prInfo: { state: 'MERGED' } }], f = fake(pages, { sessions: merged });
    expect((await runPass(withStatus(), dir, f.deps, NOW + 3000)).written).toBe(1);
    expect(patches(f)).toEqual([`PATCH /pages/${P1} {"État":{"status":{"name":"Fait"}}}`]);
    expect(tasksView(dir).rows[0]).toMatchObject({ status: 'Fait', statusSet: 'done' }); expect(tasksView(dir).rows[0]!.doneOffer).toBeUndefined();
    const byHand = [page(P1, 'Une', 'À faire')], dir2 = await held(byHand);
    await runPass(withStatus(), dir2, fake(byHand, { sessions: idle }).deps, NOW + 1000);
    (byHand[0]!.properties['État'] as { status: { name: string } }).status.name = 'En revue';
    const g = fake(byHand, { sessions: merged }); expect((await runPass(withStatus(), dir2, g.deps, NOW + 3000)).written).toBe(0); expect(patches(g)).toEqual([]);
  });
  test('la liste dit « en cours » mais la page relue ne le porte plus : rien n\u2019est écrit', async () => {
    const pages = [page(P1, 'Une', 'À faire')], dir = await held(pages), f = fake(pages, { sessions: idle });
    const stale: NotionCall = (async (m: string, p: string, b?: unknown) => { const r = await f.deps.notion(m as 'GET', p, b); return m === 'GET' && p === `/pages/${P1}` ? page(P1, 'Une', 'Bloqué') : r; }) as NotionCall;
    const res = await runPass(withStatus(), dir, { ...f.deps, notion: stale }, NOW + 1000);
    expect(res.written).toBe(0); expect(patches(f)).toEqual([]);
  });
  test('« Fait » depuis la page : écrit à la passe suivante ; refusé hors de propos', async () => {
    const pages = [page(P1, 'Une', 'À faire')], dir = await held(pages);
    expect(askDone(dir, P1, NOW)).toContain('pas d\u2019état'.replace('\u2019', "'"));
    await runPass(withStatus(), dir, fake(pages, { sessions: idle }).deps, NOW + 1000);
    expect(askDone(dir, P3, NOW)).toBe('page non confiée'); expect(askDone(dir, P1, NOW + 1500)).toBeNull();
    expect(tasksView(dir).rows[0]!.doneOffer).toBeUndefined();
    const f = fake(pages, { sessions: [] }); expect((await runPass(withStatus(), dir, f.deps, NOW + 2000)).written).toBe(1);   // session fermée : « Fait » s'écrit quand même
    expect(tasksView(dir).rows[0]).toMatchObject({ status: 'Fait', statusSet: 'done' });
  });
  test('droit de modifier refusé : dit, puis la ligne n\u2019est plus tentée', async () => {
    const pages = [page(P1, 'Une', 'À faire')], dir = await held(pages), f = fake(pages, { sessions: idle, patch: 'Notion 403 restricted_resource' });
    const res = await runPass(withStatus(), dir, f.deps, NOW + 1000);
    expect(res.written).toBe(0); expect(res.errors.join(' ')).toContain('état non écrit');
    expect(tasksView(dir).rows[0]!.statusDenied).toContain('droit de modifier le contenu');
    await runPass(withStatus(), dir, f.deps, NOW + 2000); expect(patches(f)).toHaveLength(1);
  });
});


describe('le journal des passes, écrit par le programme', () => {
  const WATCHER = fileURLToPath(new URL('../src/notion-watcher.ts', import.meta.url)), TOKEN = 'jeton-de-test-000000000000000';
  /** Une passe du programme contre un faux Notion local, qui répond `status` à toute lecture de page ; sa ligne de journal. */
  const passLine = async (pages: string[], status: number): Promise<{ line: Record<string, unknown>; text: string }> => {
    const dir = tmp(), srv = createServer((q, r) => {
      const id = /^\/v1\/pages\/(.+)$/.exec(q.url ?? '')?.[1], ko = !!id && status !== 200;
      r.writeHead(ko ? status : 200, { 'content-type': 'application/json' });
      r.end(JSON.stringify(ko ? { code: 'internal_server_error', message: 'Unexpected error' } : id ? page(id, 'Une', 'Fait') : { sessions: [], results: [] }));
    });
    await new Promise<void>((ok) => { srv.listen(0, '127.0.0.1', ok); });
    try {
      const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, conf = join(dir, 'config.json');
      writeFileSync(conf, JSON.stringify({ modules: { notion: { enabled: true, bases: [], pages, serverUrl: url } } }));
      await new Promise<void>((ok, ko) => { execFile(process.execPath, [WATCHER], { env: { ...process.env, SD_NOTION_DIR: dir, SD_CONFIG: conf, SD_NOTION_API: url, SD_NOTION_TOKEN: TOKEN } }, (e) => (e ? ko(e) : ok())); });
      const text = readFileSync(join(dir, '_watcher.log'), 'utf8'), lines = text.trim().split('\n');
      expect(lines).toHaveLength(1);
      return { line: JSON.parse(lines[0]!) as Record<string, unknown>, text };
    } finally { srv.closeAllConnections(); srv.close(); }
  };
  test('le nombre d\'erreurs et le texte des cinq premières, sans le jeton', async () => {
    const ids = [1, 2, 3, 4, 5, 6].map((n) => `cccccccc-cccc-cccc-cccc-ccccccccccc${n}`), { line, text } = await passLine(ids, 500);
    expect(line.errors).toBe(6);
    expect(line.why).toEqual(Array(5).fill('page cccccccc : Notion 500 internal_server_error : Unexpected error'));
    expect(text).not.toContain(TOKEN);
  });
  test('le hook `record` note une page créée par la session, sans rien demander à Notion', async () => {
    const dir = tmp(), conf = join(dir, 'config.json'), env: NodeJS.ProcessEnv = { ...process.env, SD_NOTION_DIR: dir, SD_CONFIG: conf, CLAUDE_CODE_ENTRYPOINT: 'cli' };
    delete env.SD_NOTION_TOKEN;                                                                               // pas connecté : aucune passe lancée
    writeFileSync(conf, JSON.stringify({ modules: { notion: { enabled: true, bases: [] } } }));
    const hook = { session_id: S1, tool_name: 'mcp__notion__notion-create-pages', tool_input: { pages: [{ properties: { title: 'Note' } }] }, tool_response: [{ type: 'text', text: JSON.stringify({ pages: [{ id: P1, url: 'https://app.notion.com/p/x' }] }) }] };
    const out = await new Promise<string>((ok, ko) => { const c = execFile(process.execPath, [WATCHER, 'record'], { env }, (e, so) => (e ? ko(e) : ok(so))); c.stdin!.end(JSON.stringify(hook)); });
    expect(out).toContain('rattachée à ta session');
    expect(JSON.parse(readFileSync(join(dir, '_created', `${S1}.json`), 'utf8')).pages[P1]).toMatchObject({ sessionId: S1, title: 'Note' });
  });
  test('une passe sans erreur n\'écrit pas de texte', async () => {
    const { line } = await passLine([P1], 200);
    expect(line.errors).toBe(0); expect(line).not.toHaveProperty('why');
  });
});
