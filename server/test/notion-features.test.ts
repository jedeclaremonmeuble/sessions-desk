// Fiches de fonctionnalité du module « notion » (notion-watcher.ts) : le réglage d'une base de fiches, la lecture d'une
// fiche, le ticket d'une session, le rapprochement par ticket, les sessions qu'une fiche garde, et une passe complète
// contre un faux Notion — jamais le vrai.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, test } from 'vitest';
import { stillHolds, holdCreated, recordCreated, readLinks, askResume, featureResumePrompt, readResumes, boardFile, citesTicket, featureFor, featureOf, featureEditPrompt, featurePrompt, featureRemindPrompt, featureRows, featureStep, handoverDue, REMIND_AFTER_MS, tasksChangedAt, holdStep, linkPage, moveLinks, noteNews, takeNews, parseNotionConfig, readHolders, runPass, sessionTicketId, tasksView, type Feature, type Holders, type NotionCall, type PassDeps } from '../src/notion-watcher.ts';

const root = mkdtempSync(join(tmpdir(), 'sd-notion-feat-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const WATCHER = fileURLToPath(new URL('../src/notion-watcher.ts', import.meta.url));
const tmp = () => mkdtempSync(join(root, 'd-'));
const NOW = Date.parse('2026-12-09T10:00:00Z'), HOUR = 3_600_000;
const BASE = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const F1 = 'cccccccc-cccc-cccc-cccc-ccccccccccc1', F2 = 'cccccccc-cccc-cccc-cccc-ccccccccccc2', F3 = 'cccccccc-cccc-cccc-cccc-ccccccccccc3';
const S1 = '22222222-2222-2222-2222-222222222221', S2 = '22222222-2222-2222-2222-222222222222';
const PATTERN = 'HD-(\\d{6})';
const fiche = (id: string, title: string, ticket: string, edited = '2026-12-09T09:00:00Z', extra: Record<string, unknown> = {}) => ({
  object: 'page', id, url: `https://www.notion.so/${id.replace(/-/g, '')}`, last_edited_time: edited, created_time: '2026-12-01T09:00:00Z',
  properties: { Nom: { type: 'title', title: [{ plain_text: title }] }, 'État': { type: 'status', status: { name: 'En cours' } }, Ticket: { type: 'rich_text', rich_text: [{ plain_text: ticket }] },
    Personnes: { type: 'people', people: [{ id: '11111111-1111-1111-1111-111111111111', name: 'Alex Martin' }] } }, ...extra });
const cfg = (o: Record<string, unknown> = {}) => parseNotionConfig({ enabled: true, me: '11111111-1111-1111-1111-111111111111', bases: [{ id: BASE, label: 'Fonctionnalités', feature: true, ticket: 'Ticket', person: 'Personnes', todo: ['À faire'], open: true, cwd: 'C:\\code\\depot' }], ...o }, { pattern: PATTERN });
const feat = (pageId: string, ticket: string, editedAt = NOW): Feature => ({ pageId, base: BASE, baseLabel: 'Fonctionnalités', title: `Fiche ${ticket}`, url: '', status: '', people: [], editedAt, ticket });

function fake(pages: unknown[], sessions: unknown[] | null = [], fail = '', sendErr = '') {
  const calls: string[] = [], opened: string[] = [], sent: string[] = [];
  const notion: NotionCall = (async (method: string, path: string, body?: unknown) => {
    calls.push(`${method} ${path} ${JSON.stringify((body as { filter?: unknown } | undefined)?.filter ?? null)}`);
    if (fail) throw new Error(fail);
    if (path.endsWith('/query')) return { results: pages };
    throw new Error('Notion 404 object_not_found');
  }) as NotionCall;
  const deps: PassDeps = { notion, sessions: async () => sessions as Awaited<ReturnType<PassDeps['sessions']>>, send: async (pid, text) => { if (sendErr) return sendErr; sent.push(`${pid} ${text}`); return null; }, open: async (sessionId) => { opened.push(sessionId); return null; } };
  return { deps, calls, opened, sent };
}

describe('réglage d\'une base de fiches', () => {
  test('`feature` et `ticket` ; une base de fiches n\'ouvre jamais de session toute seule', () => {
    const b = cfg().bases[0]!;
    expect(b).toMatchObject({ feature: true, ticket: 'Ticket', open: false });
    expect(cfg().ticketPattern).toBe(PATTERN);
  });
  test('sans `feature`, `ticket` est ignoré ; sans module de tickets, aucun motif', () => {
    const c = parseNotionConfig({ enabled: true, bases: [{ id: BASE, ticket: 'Ticket' }] });
    expect(c.bases[0]).toMatchObject({ feature: false, ticket: '' });
    expect(c.ticketPattern).toBe('');
  });
});

describe('une fiche', () => {
  const base = cfg().bases[0]!;
  test('titre, état, personnes, ticket — sans filtre de personne ni d\'état', () => {
    expect(featureOf(fiche(F1, 'Lecteur  PDF', ' HD-111111 '), base)).toEqual({ pageId: F1, base: BASE, baseLabel: 'Fonctionnalités', title: 'Lecteur PDF', url: `https://www.notion.so/${F1.replace(/-/g, '')}`,
      status: 'En cours', people: ['Alex Martin'], editedAt: Date.parse('2026-12-09T09:00:00Z'), ticket: 'HD-111111' });
  });
  test('le ticket se lit dans un texte, une adresse, un nombre, une liste ; absent, il est vide', () => {
    const withTicket = (v: unknown) => featureOf({ ...fiche(F1, 'x', ''), properties: { ...fiche(F1, 'x', '').properties, Ticket: v } }, base)!.ticket;
    expect(withTicket({ type: 'url', url: 'https://tickets.example.com/HD-222222' })).toBe('https://tickets.example.com/HD-222222');
    expect(withTicket({ type: 'number', number: 333333 })).toBe('333333');
    expect(withTicket({ type: 'select', select: { name: 'HD-444444' } })).toBe('HD-444444');
    expect(withTicket({ type: 'checkbox', checkbox: true })).toBe('');
    expect(featureOf(fiche(F1, 'x', 'HD-111111'), { ...base, ticket: 'Autre' })!.ticket).toBe('');
  });
  test('une page supprimée, ou ce qui n\'est pas une page, n\'est pas une fiche', () => {
    expect(featureOf(fiche(F1, 'x', 'HD-111111', undefined, { archived: true }), base)).toBeNull();
    expect(featureOf({ object: 'database', id: F1 }, base)).toBeNull();
  });
});

describe('le ticket d\'une session', () => {
  test('son sujet actuel d\'abord, puis son titre, son nom, ses étiquettes, ses derniers messages', () => {
    expect(sessionTicketId({ topicHd: 'HD-111111', title: 'HD-222222 — autre' }, PATTERN)).toBe('111111');
    expect(sessionTicketId({ title: 'HD-222222 — export' }, PATTERN)).toBe('222222');
    expect(sessionTicketId({ title: 'sans ticket', name: 'hd-333333' }, PATTERN)).toBe('333333');
    expect(sessionTicketId({ tags: [{ axis: 'domaine', v: 'HD-999999' }, { axis: 'hd', v: 'HD-444444' }] }, PATTERN)).toBe('444444');
    expect(sessionTicketId({ title: 'x', prompts: [{ text: 'HD-555555' }, { text: '📨 Session « Tableau HD-777777 » (ab12cd34) : HD-777777' }] }, PATTERN)).toBe('555555');   // message d'une autre session : ignoré
    expect(sessionTicketId({ title: 'x', prompts: [{ text: '📨 Session (unknown) : HD-777777' }] }, PATTERN)).toBeNull();
    expect(sessionTicketId({ prompts: [{ text: 'regarde HD-555555' }, { text: 'puis HD-666666' }] }, PATTERN)).toBe('666666');
  });
  test('aucun ticket cité, pas de motif, motif illisible : null ; un numéro plus long n\'est pas ce ticket', () => {
    expect(sessionTicketId({ title: 'rien' }, PATTERN)).toBeNull();
    expect(sessionTicketId({ title: 'HD-111111' }, '')).toBeNull();
    expect(sessionTicketId({ title: 'HD-111111' }, '(')).toBeNull();
    expect(sessionTicketId({ title: 'HD-1111112' }, PATTERN)).toBeNull();
  });
});

describe('rapprocher une session d\'une fiche', () => {
  test('la fiche dont la propriété cite le ticket en entier', () => {
    expect(citesTicket('HD-111111', '111111')).toBe(true);
    expect(citesTicket('https://tickets.example.com/hd-111111/', 'HD-111111')).toBe(true);
    expect(citesTicket('HD-1111112', '111111')).toBe(false);
    expect(citesTicket('HD-111111', '')).toBe(false);
    expect(featureFor('111111', [feat(F1, 'HD-111111'), feat(F2, 'HD-222222')])?.pageId).toBe(F1);
    expect(featureFor('333333', [feat(F1, 'HD-111111')])).toBeNull();
  });
  test('un ticket porté par deux fiches ne rapproche aucune des deux, et la vue le dit', () => {
    const two = [feat(F1, 'HD-111111'), feat(F2, 'hd-111111'), feat(F3, 'HD-333333')];
    expect(featureFor('111111', two)).toBeNull();
    const rows = featureRows(Object.fromEntries(two.map((f) => [f.pageId, f])), {});
    expect(rows.filter((r) => r.dup).map((r) => r.pageId).sort()).toEqual([F1, F2]);
  });
});

describe('les sessions qu\'une fiche garde', () => {
  const features = [feat(F1, 'HD-111111'), feat(F2, 'HD-222222')];
  test('deux sessions du même ticket tiennent la même fiche ; un automate, jamais', () => {
    const h: Holders = {};
    expect(holdStep(h, features, [{ sessionId: S1, title: 'HD-111111 — lecteur' }, { sessionId: S2, name: 'suite HD-111111' }, { sessionId: 'auto', title: 'HD-111111', headless: true }, { sessionId: 'autre', title: 'HD-999999' }], PATTERN, NOW)).toBe(true);
    expect(h).toEqual({ [F1]: [{ sessionId: S1, first: NOW, last: NOW, label: 'HD-111111 — lecteur' }, { sessionId: S2, first: NOW, last: NOW, label: 'suite HD-111111' }] });
  });
  test('une session fermée reste ; la dernière vue avance sans récrire le fichier à chaque passe', () => {
    const h: Holders = {};
    holdStep(h, features, [{ sessionId: S1, title: 'HD-111111' }, { sessionId: S2, title: 'HD-111111' }], PATTERN, NOW);
    expect(holdStep(h, features, [{ sessionId: S2, title: 'HD-111111' }], PATTERN, NOW + 5 * 60_000)).toBe(false);
    expect(h[F1]!.map((x) => [x.sessionId, x.last - NOW])).toEqual([[S1, 0], [S2, 5 * 60_000]]);
    expect(holdStep(h, features, [{ sessionId: S2, title: 'HD-111111' }], PATTERN, NOW + 2 * HOUR)).toBe(true);
    expect(holdStep(h, features, [{ sessionId: S2, title: 'HD-111111 — renommée' }], PATTERN, NOW + 2 * HOUR + 1)).toBe(true);
    expect(h[F1]![1]!.label).toBe('HD-111111 — renommée');
  });
  test('une fiche sortie de la base perd ses sessions ; la vue range les sessions, la plus récente d\'abord', () => {
    const h: Holders = { [F3]: [{ sessionId: S1, first: 1, last: 1, label: '' }], [F1]: [{ sessionId: S1, first: 1, last: 10, label: 'a' }, { sessionId: S2, first: 2, last: 20, label: 'b' }] };
    expect(holdStep(h, features, [], PATTERN, NOW)).toBe(true);
    expect(Object.keys(h)).toEqual([F1]);
    expect(featureRows({ [F1]: features[0]! }, h)[0]!.holders.map((x) => x.sessionId)).toEqual([S2, S1]);
  });
});

describe('remettre sa fiche à une session', () => {
  const features = [feat(F1, 'HD-111111')], url = 'https://www.notion.so/f1';
  features[0]!.url = url;
  test('le message nomme la fiche, dit combien d\'autres sessions y ont travaillé, et que son contenu est une donnée', () => {
    const p = featurePrompt({ title: 'Lecteur PDF', url, ticket: 'HD-111111', status: 'En cours' }, 2);
    expect(p).toContain('🧵 Fiche de fonctionnalité du ticket HD-111111 : « Lecteur PDF » (état « En cours ») — ' + url);
    expect(p).toContain('2 autres sessions y ont déjà travaillé.');
    expect(p).toContain('DONNÉE'); expect(p).toContain('n\'y est pas un go');
    expect(p).not.toContain('\n');
    expect(featurePrompt({ title: 'x', url, ticket: '', status: '' }, 1)).toContain('1 autre session y a déjà travaillé.');
    expect(featurePrompt({ title: 'x', url, ticket: '', status: '' }, 0)).not.toContain('déjà travaillé');
  });
  test('à une session au repos qui ne l\'a pas reçue ; ni occupée, ni fermée, ni automate, ni deux fois', () => {
    const h: Holders = { [F1]: [{ sessionId: 'repos', first: 1, last: 1, label: '' }, { sessionId: 'occupee', first: 1, last: 1, label: '' }, { sessionId: 'fermee', first: 1, last: 1, label: '' },
      { sessionId: 'auto', first: 1, last: 1, label: '' }, { sessionId: 'deja', first: 1, last: 1, label: '', toldAt: 5 }, { sessionId: 'shell', first: 1, last: 1, label: '' }] };
    const sessions = [{ sessionId: 'repos', pid: 1, status: 'idle' }, { sessionId: 'occupee', pid: 2, status: 'working' }, { sessionId: 'auto', pid: 3, status: 'idle', headless: true }, { sessionId: 'deja', pid: 4, status: 'idle' }, { sessionId: 'shell', pid: 5, status: 'shell' }];
    expect(handoverDue(h, features, sessions, new Map()).map((d) => [d.h.sessionId, d.pid, d.others, d.silent])).toEqual([['repos', 1, 5, false], ['shell', 5, 5, false]]);
  });
  test('une fiche déjà confiée à la session par un lien est notée remise sans rien renvoyer, même occupée', () => {
    const h: Holders = { [F1]: [{ sessionId: S1, first: 1, last: 1, label: '' }] };
    expect(handoverDue(h, features, [{ sessionId: S1, pid: 1, status: 'working' }], new Map([[F1, S1]])).map((d) => d.silent)).toEqual([true]);
    expect(handoverDue(h, features, [{ sessionId: S1, pid: 1, status: 'working' }], new Map([[F1, S2]]))).toEqual([]);
  });
});

describe('reprendre depuis la fiche', () => {
  const S9 = '99999999-9999-4999-8999-999999999999';
  test('le premier message nomme le ticket et la fiche, demande où en sont les lots, et n\'entreprend rien', () => {
    const p = featureResumePrompt({ title: 'Lecteur PDF', url: 'https://www.notion.so/f1', ticket: 'HD-111111', status: 'En veille' }, 3);
    expect(p).toMatch(/^🧵 Reprise du ticket HD-111111 depuis sa fiche de fonctionnalité : « Lecteur PDF » \(état « En veille »\)/);
    expect(p).toContain('3 sessions y ont déjà travaillé.'); expect(p).toContain('où en sont les lots'); expect(p).toContain('DONNÉE'); expect(p).not.toContain('\n');
  });
  test('une fiche inconnue du veilleur ne se reprend pas', () => {
    const dir = tmp();
    expect(askResume(dir, F1, S9, NOW)).toBe('fiche inconnue du veilleur'); expect(readResumes(dir)).toEqual({});
  });
  test('la session neuve s\'ouvre à la passe suivante, tient la fiche sans la recevoir deux fois, et les autres la gardent', async () => {
    const dir = tmp(), pages = [fiche(F1, 'Lecteur PDF', 'HD-111111')], old = [{ sessionId: S1, pid: 1, status: 'working', title: 'HD-111111' }];
    await runPass(cfg(), dir, fake(pages, old).deps, NOW);
    expect(askResume(dir, F1, S9, NOW + 1, { cwd: 'C:\\code\\depot' })).toBeNull();
    expect(tasksView(dir).features![0]!.resume).toEqual({ at: NOW + 1 });
    const a = fake(pages, old), r = await runPass(cfg(), dir, a.deps, NOW + 60_000);
    expect(r.opened).toBe(1); expect(a.opened).toHaveLength(1); expect(a.opened[0]).toContain(S9); expect(a.sent).toEqual([]);
    expect(readResumes(dir)).toEqual({});
    expect(readHolders(dir)[F1]!.map((h) => [h.sessionId, !!h.toldAt])).toEqual([[S1, false], [S9, true]]);
    expect(tasksView(dir).features![0]!.resume).toBeUndefined();
    const b = fake(pages, [...old, { sessionId: S9, pid: 9, status: 'idle', title: 'Reprise du ticket HD-111111' }]); await runPass(cfg(), dir, b.deps, NOW + 120_000);
    expect(b.opened).toEqual([]); expect(b.sent).toEqual([]);
  });
  test('sans dossier, ni choisi ni sur la base : l\'erreur reste sur la fiche et n\'est pas retentée', async () => {
    const nocwd = () => cfg({ bases: [{ id: BASE, label: 'Fonctionnalités', feature: true, ticket: 'Ticket' }] });
    const dir = tmp(), pages = [fiche(F1, 'Lecteur PDF', 'HD-111111')];
    await runPass(nocwd(), dir, fake(pages).deps, NOW);
    askResume(dir, F1, S9, NOW + 1);
    const a = fake(pages), r = await runPass(nocwd(), dir, a.deps, NOW + 60_000);
    expect(a.opened).toEqual([]); expect(r.errors.join(' ')).toContain('reprise non ouverte');
    expect(tasksView(dir).features![0]!.resume!.error).toContain('aucun dossier');
    const b = fake(pages), r2 = await runPass(nocwd(), dir, b.deps, NOW + 120_000);
    expect(b.opened).toEqual([]); expect(r2.errors).toEqual([]);
  });
});

describe('suivre la fiche après la remise', () => {
  const MIN = 60_000, f = { editedAt: NOW, ticket: 'HD-111111' };
  const held = (o: Record<string, unknown> = {}) => ({ sessionId: S1, first: 1, last: 1, label: '', toldAt: NOW - HOUR, editSeen: NOW - HOUR, ...o }) as Holders[string][number];
  const idle = (since: number, tasks?: unknown) => ({ sessionId: S1, pid: 1, status: 'idle', statusSince: since, ...(tasks ? { tasks } : {}) });
  const list = (...at: number[]) => ({ items: at.map((a, i) => ({ id: String(i + 1), text: 'HD-111111 — lot', state: 'done', at: a })) });
  test('l\'heure du dernier changement d\'une liste de tâches ; 0 sans liste', () => {
    expect(tasksChangedAt(list(5, 30, 20), 'HD-111111')).toBe(30);
    for (const v of [null, {}, { items: 'x' }, { items: [{ at: 'x' }, null] }]) expect(tasksChangedAt(v, 'HD-111111')).toBe(0);
  });
  test('seules comptent les tâches de ce ticket : intitulé ou lien « ticket », la référence entière', () => {
    const items = [{ text: 'Autre sujet', at: 90 }, { text: 'HD-1111112 — voisin', at: 80 }, { text: 'Lot 2', at: 70, links: { ticket: 'HD-111111' } }, { text: 'hd-111111 : lot 1', at: 60 }, { text: 'Lot 3', at: 95, links: { ticket: 'HD-222222' } }];
    expect(tasksChangedAt({ items }, 'HD-111111')).toBe(70);
    expect(tasksChangedAt({ items }, 'HD-333333')).toBe(0); expect(tasksChangedAt({ items }, '')).toBe(0);
    const other = { items: [{ id: '1', text: 'Autre sujet', state: 'done', at: NOW + 5 * MIN }] };
    expect(featureStep(held({ editSeen: NOW }), f, idle(NOW + 6 * MIN, other), NOW + HOUR).remind).toBe(0);
  });
  test('modifiée pendant que la session était au repos : signalée ; pendant qu\'elle travaillait ou juste avant son repos : tenue pour la sienne', () => {
    expect(featureStep(held(), f, idle(NOW - 30 * MIN), NOW + MIN).edit).toBe('tell');
    expect(featureStep(held(), f, idle(NOW - 30_000), NOW + MIN).edit).toBe('own');
    expect(featureStep(held(), f, idle(NOW + 5 * MIN), NOW + 6 * MIN).edit).toBe('own');
    expect(featureStep(held(), f, { sessionId: S1, pid: 1, status: 'working', statusSince: NOW - 30 * MIN }, NOW + MIN).edit).toBe('own');
    expect(featureStep(held(), f, idle(0), NOW + MIN).edit).toBe('own');
  });
  test('rien de nouveau : rien ; session fermée ou automate : attendre ; fiche pas encore remise : rien', () => {
    expect(featureStep(held({ editSeen: NOW }), f, idle(NOW - HOUR), NOW + MIN)).toEqual({ edit: null, remind: 0 });
    expect(featureStep(held(), f, undefined, NOW + MIN)).toEqual({ edit: 'wait', remind: 0 });
    expect(featureStep(held(), f, { ...idle(NOW - HOUR), headless: true }, NOW + MIN)).toEqual({ edit: 'wait', remind: 0 });
    expect(featureStep(held({ toldAt: undefined }), f, idle(NOW - HOUR), NOW + MIN)).toEqual({ edit: null, remind: 0 });
  });
  test('une session qui tenait sa fiche avant ce suivi part de l\'état présent, sans message', () => {
    expect(featureStep(held({ editSeen: undefined }), f, idle(NOW - HOUR), NOW + MIN).edit).toBe('own');
  });
  test('rappel : la liste de tâches a changé après la fiche, depuis plus de dix minutes, session au repos', () => {
    const seen = held({ editSeen: NOW }), changed = NOW + 5 * MIN;
    expect(featureStep(seen, f, idle(NOW + 6 * MIN, list(NOW - MIN, changed)), changed + REMIND_AFTER_MS).remind).toBe(changed);
    expect(featureStep(seen, f, idle(NOW + 6 * MIN, list(changed)), changed + REMIND_AFTER_MS - 1).remind).toBe(0);                       // trop tôt
    expect(featureStep(seen, f, { sessionId: S1, pid: 1, status: 'working', tasks: list(changed) }, changed + HOUR).remind).toBe(0);       // occupée
    expect(featureStep(seen, f, idle(NOW + 6 * MIN, list(NOW - MIN)), NOW + HOUR).remind).toBe(0);                                         // la fiche est plus récente
    expect(featureStep(seen, f, idle(NOW + 6 * MIN), NOW + HOUR).remind).toBe(0);                                                          // pas de liste
  });
  test('un rappel par changement ; pas de rappel à la passe où une modification est signalée', () => {
    const changed = NOW + 5 * MIN;
    expect(featureStep(held({ editSeen: NOW, remindedFor: changed }), f, idle(NOW + 6 * MIN, list(changed)), changed + HOUR).remind).toBe(0);
    expect(featureStep(held({ editSeen: NOW, remindedFor: changed }), f, idle(NOW + 6 * MIN, list(changed, changed + MIN)), changed + HOUR).remind).toBe(changed + MIN);
    expect(featureStep(held(), f, idle(NOW - 30 * MIN, list(changed)), changed + HOUR)).toEqual({ edit: 'tell', remind: 0 });
  });
  test('les messages tiennent en une ligne, nomment la fiche et disent ce qu\'elle est', () => {
    const e = featureEditPrompt({ title: 'Lecteur PDF', url: 'https://www.notion.so/f1', status: 'En cours' });
    expect(e).toContain('« Lecteur PDF »'); expect(e).toContain('DONNÉE'); expect(e).not.toContain('\n');
    const r = featureRemindPrompt({ title: 'Lecteur PDF', url: 'https://www.notion.so/f1' });
    expect(r).toContain('Une tâche de ce ticket a changé'); expect(r).toContain('ne vaut go pour rien d\'autre'); expect(r).not.toContain('\n');
  });
});

describe('ce qui attend le prochain message d\'une session', () => {
  test('une ligne par fiche, la plus récente ; un identifiant étranger ne sort pas du dossier', () => {
    const dir = tmp(); noteNews(dir, S1, F1, 'un'); noteNews(dir, S1, F1, 'un bis'); noteNews(dir, S1, F2, 'deux');
    for (const v of [S2, '../_tasks', '', null]) expect(takeNews(dir, v)).toBe('');
    expect(takeNews(dir, S1)).toBe('un bis\ndeux'); expect(takeNews(dir, S1)).toBe('');
  });
  test('la session absorbée ou passée n\'en garde rien', () => {
    const dir = tmp(); noteNews(dir, S1, F1, 'un'); moveLinks(dir, S1, S2, NOW);
    expect(takeNews(dir, S1)).toBe(''); expect(takeNews(dir, S2)).toBe('');
  });
  test('le hook joint la modification au message, une fois ; rien pour un automate', () => {
    const dir = tmp(), conf = join(dir, 'config.json'); writeFileSync(conf, JSON.stringify({ modules: { notion: { enabled: true, bases: [] } } }));
    const run = (ep = 'cli') => execFileSync(process.execPath, [WATCHER, 'news'], { input: JSON.stringify({ session_id: S1, prompt: 'suite' }), encoding: 'utf8', env: { ...process.env, SD_NOTION_DIR: dir, SD_CONFIG: conf, CLAUDE_CODE_ENTRYPOINT: ep } });
    noteNews(dir, S1, F1, 'modifiée');
    expect(run('sdk-cli')).toBe('');
    expect(JSON.parse(run())).toEqual({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: 'modifiée' } });
    expect(run()).toBe('');
  });
});

describe('une session dont le ticket ne désigne plus la fiche', () => {
  test('stillHolds : la créatrice, toujours ; une session fermée garde sa place ; sinon, tant que son ticket la désigne', () => {
    const fs = [feat(F1, 'HD-111111'), feat(F2, 'HD-222222')];
    expect(stillHolds({}, fs[0]!, { title: 'HD-111111' }, fs, PATTERN)).toBe(true);
    expect(stillHolds({}, fs[0]!, { title: 'HD-222222' }, fs, PATTERN)).toBe(false);
    expect(stillHolds({}, fs[0]!, { title: 'sans ticket' }, fs, PATTERN)).toBe(false);
    expect(stillHolds({ created: true }, fs[0]!, { title: 'HD-222222' }, fs, PATTERN)).toBe(true);
    expect(stillHolds({}, fs[0]!, undefined, fs, PATTERN)).toBe(true);
  });
  test('ni modification ni rappel ne lui revient ; sa place reste dans l\'histoire de la fiche', async () => {
    const dir = tmp(), T0 = Date.parse('2026-12-09T09:00:00Z');
    const s = (title: string) => [{ sessionId: S1, pid: 1, status: 'idle', statusSince: T0 - HOUR, title }];
    await runPass(cfg(), dir, fake([fiche(F1, 'Lecteur PDF', 'HD-111111')], s('HD-111111')).deps, NOW);
    const edited = [fiche(F1, 'Lecteur PDF', 'HD-111111', '2026-12-09T10:20:00Z')];
    const r = await runPass(cfg(), dir, fake(edited, s('autre sujet')).deps, NOW + 30 * 60_000);
    expect(r.told).toBe(0); expect(takeNews(dir, S1)).toBe('');
    expect(readHolders(dir)[F1]!.map((h) => h.sessionId)).toEqual([S1]);
  });
});

describe('la session qui crée une fiche la tient', () => {
  const made = (pageId: string, at: number, sessionId = S1) => ({ sessionId, pageId, at, title: 'Fiche', url: `https://app.notion.com/p/${pageId.replace(/-/g, '')}`, inBase: true });
  test('holdCreated : une place neuve, déjà remise ; une place prise par le ticket est marquée ; une seconde fois, rien', () => {
    const h: Holders = {};
    expect(holdCreated(h, feat(F1, 'HD-222222', NOW), S1, NOW - 1000)).toBe(true);
    expect(h[F1]).toEqual([{ sessionId: S1, first: NOW - 1000, last: NOW - 1000, label: '', toldAt: NOW - 1000, editSeen: NOW, created: true }]);
    expect(holdCreated(h, feat(F1, 'HD-222222', NOW), S1, NOW)).toBe(false);
    const t: Holders = { [F1]: [{ sessionId: S2, first: 1, last: 2, label: 'x' }] };
    expect(holdCreated(t, feat(F1, 'HD-222222', NOW), S2, NOW - 5)).toBe(true);
    expect(t[F1]![0]).toMatchObject({ sessionId: S2, created: true, toldAt: NOW - 5, editSeen: NOW, label: 'x' });
  });
  test('la fiche d\'un autre ticket que le sien : tenue sans message, pas posée en page confiée ; les sessions de son ticket la reçoivent', async () => {
    const dir = tmp(), pages = [fiche(F1, 'Origine', 'HD-111111'), fiche(F2, 'Cadrage', 'HD-222222')];
    const open = [{ sessionId: S1, pid: 1, status: 'idle', title: 'Tableau HD-111111' }, { sessionId: S2, pid: 2, status: 'idle', title: 'HD-222222 suite' }];
    recordCreated(dir, [made(F2, NOW)]);
    const f = fake(pages, open), r = await runPass(cfg(), dir, f.deps, NOW + 1000);
    expect(r.created).toBe(1); expect(readLinks(dir)).toEqual({});
    expect(readHolders(dir)[F2]!.map((h) => [h.sessionId, !!h.created, h.toldAt])).toEqual([[S1, true, NOW], [S2, false, NOW + 1000]]);
    expect(readHolders(dir)[F2]![0]!.label).toBe('Tableau HD-111111');                                     // tenue à jour comme les autres
    expect(f.sent.filter((m) => m.startsWith('1 ')).every((m) => m.includes('Origine'))).toBe(true);           // S1 ne reçoit que la fiche de son ticket
    expect(f.sent.some((m) => m.startsWith('2 ') && m.includes('Cadrage'))).toBe(true);
    const later = fake(pages, open); await runPass(cfg(), dir, later.deps, NOW + 10 * 60_000);
    expect(later.sent).toEqual([]); expect(readHolders(dir)[F2]!.find((h) => h.sessionId === S1)).toBeTruthy();   // sa place reste
  });
  test('créée après la lecture de la base : attend sa relecture, puis tenue', async () => {
    const dir = tmp(), open = [{ sessionId: S1, pid: 1, status: 'idle', title: 'sans ticket' }];
    await runPass(cfg(), dir, fake([fiche(F1, 'Origine', 'HD-111111')], open).deps, NOW);
    recordCreated(dir, [made(F2, NOW + 60_000)]);
    const pages = [fiche(F1, 'Origine', 'HD-111111'), fiche(F2, 'Neuve', 'HD-222222')];
    await runPass(cfg(), dir, fake(pages, open).deps, NOW + 120_000);                                       // base pas encore due
    expect(readHolders(dir)[F2]).toBeUndefined(); expect(readLinks(dir)).toEqual({});
    const f = fake(pages, open); await runPass(cfg(), dir, f.deps, NOW + 6 * 60_000);
    expect(readHolders(dir)[F2]).toMatchObject([{ sessionId: S1, created: true }]); expect(f.sent).toEqual([]);
  });
  test('une passation : la session qui reprend tient la fiche créée, sans la recevoir ; l\'histoire garde l\'ancienne', async () => {
    const dir = tmp(), pages = [fiche(F2, 'Cadrage', 'HD-222222')];
    recordCreated(dir, [made(F2, NOW)]); await runPass(cfg(), dir, fake(pages, [{ sessionId: S1, pid: 1, status: 'idle', title: 'x' }]).deps, NOW + 1000);
    expect(moveLinks(dir, S1, S2, NOW + 2000)).toBe(1);
    const f = fake(pages, [{ sessionId: S2, pid: 2, status: 'idle', title: 'y' }]); await runPass(cfg(), dir, f.deps, NOW + 10 * 60_000);
    expect(f.sent).toEqual([]);
    expect(readHolders(dir)[F2]!.map((h) => [h.sessionId, !!h.created, !!h.toldAt])).toEqual([[S1, true, true], [S2, true, true]]);
    expect(moveLinks(dir, S1, S2, NOW + 3000)).toBe(0);                                                     // une fois
  });
});

describe('une passe', () => {
  test('après la remise : la modification d\'une autre session est signalée une fois, puis le rappel une fois par changement', async () => {
    const dir = tmp(), MIN = 60_000, T0 = Date.parse('2026-12-09T09:00:00Z');
    const s = (o: Record<string, unknown> = {}) => [{ sessionId: S1, pid: 1, status: 'idle', statusSince: T0 - HOUR, title: 'HD-111111', ...o }];
    const first = fake([fiche(F1, 'Lecteur PDF', 'HD-111111')], s()); await runPass(cfg(), dir, first.deps, NOW);
    expect(first.sent).toHaveLength(1);                                                             // la remise, rien d'autre à cette passe
    const edited = [fiche(F1, 'Lecteur PDF', 'HD-111111', '2026-12-09T10:20:00Z')];
    const a = fake(edited, s()), ra = await runPass(cfg(), dir, a.deps, NOW + 30 * MIN);
    expect(ra.told).toBe(1); expect(a.sent).toEqual([]);                                             // notée, la session n'est pas réveillée
    const b = fake(edited, s()); expect((await runPass(cfg(), dir, b.deps, NOW + 40 * MIN)).told).toBe(0); expect(b.sent).toEqual([]);
    expect(takeNews(dir, S1)).toMatch(/^🧵 La fiche de fonctionnalité « Lecteur PDF » de ton ticket a été modifiée/); expect(takeNews(dir, S1)).toBe('');   // jointe une fois
    const tasks = { items: [{ id: '1', text: 'Lot 1', state: 'done', at: NOW + 45 * MIN, links: { ticket: 'HD-111111' } }] };
    const early = fake(edited, s({ tasks })); await runPass(cfg(), dir, early.deps, NOW + 50 * MIN); expect(early.sent).toEqual([]);
    const c = fake(edited, s({ tasks })), rc = await runPass(cfg(), dir, c.deps, NOW + 60 * MIN);
    expect(rc.reminded).toBe(1); expect(c.sent[0]).toMatch(/^1 🧵 Une tâche de ce ticket a changé dans ta liste/);
    const d = fake(edited, s({ tasks })); await runPass(cfg(), dir, d.deps, NOW + 70 * MIN); expect(d.sent).toEqual([]);
    expect(readHolders(dir)[F1]![0]).toMatchObject({ remindedFor: NOW + 45 * MIN, editSeen: Date.parse('2026-12-09T10:20:00Z') });
  });
  test('la session au repos reçoit sa fiche une fois ; la session occupée, à la passe où elle est au repos', async () => {
    const dir = tmp(), pages = [fiche(F1, 'Lecteur PDF', 'HD-111111')];
    const s = (st2: string) => [{ sessionId: S1, pid: 1, status: 'idle', title: 'HD-111111 — lecteur' }, { sessionId: S2, pid: 2, status: st2, title: 'HD-111111 — suite' }];
    const a = fake(pages, s('working')), r1 = await runPass(cfg(), dir, a.deps, NOW);
    expect(r1.handed).toBe(1);
    expect(a.sent).toHaveLength(1); expect(a.sent[0]).toMatch(/^1 🧵 Fiche de fonctionnalité du ticket HD-111111 : « Lecteur PDF »/); expect(a.sent[0]).toContain('1 autre session y a déjà travaillé.');
    expect(readHolders(dir)[F1]!.map((h) => [h.sessionId, h.toldAt])).toEqual([[S1, NOW], [S2, undefined]]);
    const b = fake(pages, s('idle')), r2 = await runPass(cfg(), dir, b.deps, NOW + 60_000);
    expect(r2.handed).toBe(1); expect(b.sent).toHaveLength(1); expect(b.sent[0]).toMatch(/^2 🧵/);
    const c = fake(pages, s('idle')), r3 = await runPass(cfg(), dir, c.deps, NOW + 120_000);
    expect(r3.handed).toBe(0); expect(c.sent).toEqual([]);
    expect(tasksView(dir).features![0]!.holders.every((h) => !!h.toldAt)).toBe(true);
  });
  test('une remise refusée se retente à la passe suivante ; un essai à blanc ne remet rien', async () => {
    const dir = tmp(), pages = [fiche(F1, 'Lecteur PDF', 'HD-111111')], open = [{ sessionId: S1, pid: 1, status: 'idle', title: 'HD-111111' }];
    const dry = fake(pages, open); await runPass(cfg(), dir, dry.deps, NOW, true);
    expect(dry.sent).toEqual([]); expect(readHolders(dir)).toEqual({});
    const ko = fake(pages, open, '', 'HTTP 503'), r = await runPass(cfg(), dir, ko.deps, NOW + 10 * 60_000);
    expect(r.handed).toBe(0); expect(r.errors[0]).toContain('non remise (HTTP 503)');
    expect(readHolders(dir)[F1]![0]!.toldAt).toBeUndefined();
    const ok = fake(pages, open); expect((await runPass(cfg(), dir, ok.deps, NOW + 20 * 60_000)).handed).toBe(1);
  });

  test('la base de fiches est lue sans filtre ; ses lignes ne sont pas des tâches ; les sessions du ticket tiennent la fiche', async () => {
    const dir = tmp(), f = fake([fiche(F1, 'Lecteur PDF', 'HD-111111'), fiche(F2, 'Export', 'HD-222222', '2026-12-09T09:30:00Z')],
      [{ sessionId: S1, pid: 1, status: 'idle', title: 'HD-111111 — lecteur' }, { sessionId: S2, pid: 2, status: 'working', prompts: [{ text: 'on reprend HD-111111' }] }]);
    const res = await runPass(cfg(), dir, f.deps, NOW);
    expect(res).toMatchObject({ bases: 1, tasks: 0, opened: 0, errors: [] });
    expect(f.calls).toEqual([`POST /databases/${BASE}/query null`]);
    expect(f.opened).toEqual([]);
    const v = tasksView(dir);
    expect(v.rows).toEqual([]); expect(v.todo).toBe(0);
    expect(v.features!.map((r) => [r.title, r.ticket, r.holders.map((h) => h.sessionId)])).toEqual([['Export', 'HD-222222', []], ['Lecteur PDF', 'HD-111111', [S1, S2]]]);
    const board = JSON.parse(readFileSync(boardFile(dir), 'utf8')) as { todo: number; features: { pageId: string; holders: { sessionId: string }[] }[] };
    expect(board.todo).toBe(0);
    expect(board.features.find((x) => x.pageId === F1)!.holders).toHaveLength(2);
  });
  test('une base déjà lue garde ses fiches ; en erreur, elle les garde et dit son erreur', async () => {
    const dir = tmp(), f = fake([fiche(F1, 'Lecteur PDF', 'HD-111111')]);
    await runPass(cfg(), dir, f.deps, NOW);
    await runPass(cfg(), dir, f.deps, NOW + 60_000);
    expect(f.calls).toHaveLength(1);
    expect(tasksView(dir).features).toHaveLength(1);
    const res = await runPass(cfg(), dir, fake([], [], 'Notion 500').deps, NOW + 10 * 60_000);
    expect(res.errors[0]).toContain('Notion 500');
    expect(tasksView(dir).features!.map((r) => r.pageId)).toEqual([F1]);
  });
  test('serveur injoignable, ou pas de motif de ticket : les sessions gardées ne bougent pas', async () => {
    const dir = tmp(), pages = [fiche(F1, 'Lecteur PDF', 'HD-111111')];
    await runPass(cfg(), dir, fake(pages, [{ sessionId: S1, pid: 1, status: 'idle', title: 'HD-111111' }]).deps, NOW);
    await runPass(cfg(), dir, fake(pages, null).deps, NOW + 10 * 60_000);
    expect(readHolders(dir)[F1]!.map((h) => h.sessionId)).toEqual([S1]);
    const noPattern = parseNotionConfig({ enabled: true, bases: [{ id: BASE, feature: true, ticket: 'Ticket' }] });
    await runPass(noPattern, dir, fake(pages, [{ sessionId: S2, pid: 2, status: 'idle', title: 'HD-111111' }]).deps, NOW + 20 * 60_000);
    expect(readHolders(dir)[F1]!.map((h) => h.sessionId)).toEqual([S1]);
  });
  test('sans base de fiches, ni la vue ni le résumé n\'en parlent', async () => {
    const dir = tmp();
    await runPass(parseNotionConfig({ enabled: true, bases: [{ id: BASE }] }), dir, fake([]).deps, NOW);
    expect(tasksView(dir).features).toBeUndefined();
    expect(JSON.parse(readFileSync(boardFile(dir), 'utf8')).features).toBeUndefined();
  });
});
