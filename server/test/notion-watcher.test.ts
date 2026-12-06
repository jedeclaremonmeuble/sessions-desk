// Le veilleur du module « notion » (notion-watcher.ts) : réglages, lecture d'une ligne, classement d'une tâche, vue de
// l'écran, résumé de l'état, liens page → session, et une passe complète contre un faux Notion — jamais le vrai.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { boardFile, editPrompt, editStep, linkPage, markSeen, moveLinks, notionId, pagePrompt, parseNotionConfig, readLinks, rowOf, runPass, taskRank, tasksView, unlinkPage, type NotionCall, type PassDeps } from '../src/notion-watcher.ts';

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
    expect(parseNotionConfig(undefined)).toEqual({ enabled: false, me: '', everyMinutes: 5, bases: [], serverUrl: 'http://localhost:8765' });
    const c = parseNotionConfig({ enabled: true, everyMinutes: 500, bases: [{ id: 'x' }, { id: BASE, cwd: 'C:\\code\\depot\\' }, { id: BASE }], serverUrl: 'javascript:alert(1)' });
    expect(c.bases).toEqual([{ id: BASE, label: '', person: '', status: '', todo: [], cwd: 'C:\\code\\depot', model: '' }]);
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
    expect(rowOf(page(P1, 'x', 'Fait', []), { ...base, person: '', todo: [] }, ME)!.todo).toBe(true);
    expect(rowOf(page(P1, 'x', 'À faire'), null, ME)).toMatchObject({ todo: false, status: 'À faire', base: '' });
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
function fake(pages: unknown[], o: { fail?: string; sessions?: { sessionId: string; pid: number; status: string; headless?: boolean }[] | null } = {}) {
  const calls: string[] = [], opened: { sessionId: string; prompt: string; cwd: string }[] = [], sent: { pid: string | number; text: string }[] = [];
  const notion: NotionCall = (async (method: string, path: string, body?: unknown) => {
    calls.push(`${method} ${path}${body ? ' ' + JSON.stringify((body as { filter?: unknown }).filter ?? null) : ''}`);
    if (o.fail) throw new Error(o.fail);
    if (path.endsWith('/query')) return { results: pages };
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
