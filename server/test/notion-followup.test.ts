// Pages de suivi tenues par le veilleur du module « notion » (notion-watcher.ts) : le réglage, le document lu du
// serveur, les blocs et les propriétés, le plan des gestes, et des passes complètes contre un faux Notion qui garde
// les blocs d'une page — jamais le vrai.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { takeNews, BOX_MARK, recordEditedAt, trackFeatures, type Feature, type TasksFile, boardOf, commentPrompt, editStep, moveFollowups, moveLinks, readLinks, runPass, statusStep, applyFollowup, FOLLOWUP_NAMES, followedSessions, followupBlocks, followupBoard, followupPlan, followupProps, MAX_FOLLOWED, parseFollowup, parseNotionConfig, readDoc, readFollowups, richText, syncFollowups, wantFollowup,
  type FBlock, type FDoc, type FollowPage, type NotionCall, type PassDeps, type PassResult } from '../src/notion-watcher.ts';
import { PROTECTED } from '../src/config-edit.ts';
import { followupDoc } from '../src/followup.ts';
import { peerHost } from '../src/peers.ts';

const root = mkdtempSync(join(tmpdir(), 'sd-notion-followup-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const tmp = () => mkdtempSync(join(root, 'd-'));
const NOW = Date.parse('2026-12-07T10:00:00Z');
const BASE = 'cccccccc-cccc-cccc-cccc-cccccccccccc', S1 = '22222222-2222-2222-2222-222222222222', S2 = '33333333-3333-3333-3333-333333333333';
const cfg = (followup: unknown = { base: BASE, auto: true }) => parseNotionConfig({ enabled: true, followup });
const res = (): PassResult => ({ bases: 0, tasks: 0, opened: 0, delivered: 0, deferred: 0, told: 0, commented: 0, said: 0, answered: 0, auto: 0, written: 0, followed: 0, handed: 0, reminded: 0, created: 0, errors: [] });
const item = (key: string, sig: string, ...blocks: FBlock[]) => ({ key, sig, blocks });
const doc = (o: Partial<FDoc> = {}): FDoc => ({ key: 'session:' + S1, sessionId: S1, title: 'Rappels', sig: 'a1',
  props: { ticket: 'HD-111111', phase: 'inception', progress: '1/3', pending: 1, state: 'waiting', session: 'Rappels', pr: 'https://github.com/acme/shop/pull/42' },
  sections: [
    { id: 'brief', title: 'En bref', items: [item('brief', 'b1', { t: 'li', text: 'Session : Rappels' })] },
    { id: 'pending', title: 'Questions en attente', items: [item('q:Q1', 'p1', { t: 'h', text: 'Q1 — Le week-end ?' }, { t: 'p', text: 'réponse attendue' })] },
  ], ...o });

/** Un faux Notion : une base, ses pages, et les blocs de chaque page dans l'ordre. */
function fake(o: { schema?: Record<string, string>; deny?: string; comments?: unknown[]; docs?: Record<string, unknown>; sessions?: { sessionId: string; pid: number; status: string; headless?: boolean; aidlc?: unknown; startedAt?: number; title?: string; statusSince?: number }[] | null } = {}) {
  const calls: string[] = [], sent: { pid: string | number; text: string }[] = [], pages: Record<string, { properties: Record<string, unknown>; blocks: { id: string; type: string; text: string; checked?: boolean }[] }> = {};
  let n = 0; const id = (k: string): string => `${k.repeat(8)}-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  const textOf = (b: Record<string, unknown>): { type: string; text: string; checked?: boolean } => {
    const type = String(b.type ?? Object.keys(b)[0]), v = b[type] as { rich_text: { text: { content: string } }[]; checked?: boolean };
    return { type, text: v.rich_text.map((r) => r.text.content).join(''), ...(v.checked === undefined ? {} : { checked: v.checked }) };
  };
  const notion: NotionCall = (async (method: string, path: string, body?: unknown) => {
    calls.push(`${method} ${path}`);
    if (o.deny && method !== 'GET') throw new Error(o.deny);
    if (method === 'GET' && path === `/databases/${BASE}`) return { properties: Object.fromEntries(Object.entries(o.schema ?? { Nom: 'title', Ticket: 'rich_text', Phase: 'select', Avancement: 'rich_text', 'Questions en attente': 'number', 'État': 'status', Session: 'rich_text', 'Pull request': 'url', 'Mis à jour': 'date' }).map(([k, type]) => [k, { type }])) };
    if (method === 'POST' && path === '/pages') { const pid = id('e'); pages[pid] = { properties: (body as { properties: Record<string, unknown> }).properties, blocks: [] }; return { id: pid, url: `https://www.notion.so/${pid.replace(/-/g, '')}` }; }
    const pg = /^\/pages\/([\w-]+)$/.exec(path);
    if (method === 'GET' && pg && pages[pg[1]!]) return { object: 'page', id: pg[1], url: `https://www.notion.so/${pg[1]!.replace(/-/g, '')}`, last_edited_time: '2026-12-08T09:00:00Z', created_time: '2026-12-07T09:00:00Z', properties: { Nom: { type: 'title', title: [{ plain_text: 'Rappels' }] } } };
    if (method === 'GET' && path.startsWith('/comments?block_id=')) return { results: o.comments ?? [] };
    if (method === 'GET' && path.startsWith('/users/')) return { name: 'Camille Martin' };
    if (method === 'PATCH' && pg) { const p = pages[pg[1]!]; if (!p) throw new Error('Notion 404 object_not_found'); Object.assign(p.properties, (body as { properties: Record<string, unknown> }).properties); return {}; }
    const list = /^\/blocks\/([\w-]+)\/children\?/.exec(path);
    if (method === 'GET' && list) { const p = pages[list[1]!]; if (!p) throw new Error('Notion 404 object_not_found'); return { results: p.blocks.map((b) => ({ id: b.id, type: b.type, [b.type]: { rich_text: [{ plain_text: b.text }] } })), has_more: false }; }
    const kids = /^\/blocks\/([\w-]+)\/children$/.exec(path);
    if (method === 'PATCH' && kids) {
      const p = pages[kids[1]!]; if (!p) throw new Error('Notion 404 object_not_found');
      const { children, after } = body as { children: Record<string, unknown>[]; after?: string }, made = children.map((c) => ({ id: id('f'), ...textOf(c) }));
      const at = after ? p.blocks.findIndex((b) => b.id === after) : -1; if (after && at < 0) throw new Error('Notion 400 validation_error : after');
      if (after) p.blocks.splice(at + 1, 0, ...made); else p.blocks.push(...made);
      for (const b of made) if (b.type === 'callout') pages[b.id] = { properties: {}, blocks: [] };   // un cadre : ses blocs se rangent dessous
      return { results: made.map((b) => ({ id: b.id })) };
    }
    const blk = /^\/blocks\/([\w-]+)$/.exec(path);
    if (blk) for (const p of Object.values(pages)) {
      const i = p.blocks.findIndex((b) => b.id === blk[1]); if (i < 0) continue;
      if (method === 'DELETE') { p.blocks.splice(i, 1); delete pages[blk[1]!]; } else Object.assign(p.blocks[i]!, textOf(body as Record<string, unknown>));
      return {};
    }
    throw new Error('Notion 404 object_not_found');
  }) as NotionCall;
  const deps: PassDeps = { notion, sessions: async () => (o.sessions === undefined ? [{ sessionId: S1, pid: 1, status: 'idle', aidlc: { intent: 'x' } }] : o.sessions), send: async (pid, text) => { sent.push({ pid, text }); return null; }, open: async () => null,
    followup: async (sid) => o.docs?.[sid] ?? null };
  const only = () => Object.values(pages)[0]!;
  return { deps, calls, sent, pages, only, texts: () => only().blocks.map((b) => `${b.type}:${b.text}${b.checked === undefined ? '' : b.checked ? ' [x]' : ' [ ]'}`), writes: () => calls.filter((c) => !c.startsWith('GET')) };
}

describe('réglage followup', () => {
  test('sans base lisible : rien ; noms des propriétés et des états par défaut, ou donnés', () => {
    for (const v of [undefined, {}, { base: 'x' }, 'oui']) expect(parseFollowup(v)).toBeNull();
    expect(parseFollowup({ base: BASE.replace(/-/g, '') })).toEqual({ base: BASE, auto: false, names: FOLLOWUP_NAMES });
    const c = parseFollowup({ base: `https://www.notion.so/equipe/${BASE.replace(/-/g, '')}?v=1`, auto: true, props: { ticket: 'Demande', pending: 4 }, states: { done: 'Livré' } })!;
    expect(c).toMatchObject({ base: BASE, auto: true, names: { ticket: 'Demande', pending: 'Questions en attente', states: { running: 'En cours', done: 'Livré' } } });
    expect(parseNotionConfig({ enabled: true, followup: { base: BASE } }).followup).toMatchObject({ base: BASE, auto: false });
  });
  test('protégé : il envoie le texte de sessions à Notion, la page ne le change pas', () => { expect(PROTECTED).toContain('modules.notion.followup'); });
});

describe('readDoc', () => {
  test('le document du serveur (followup.ts) se lit tel quel', () => {
    const d = followupDoc({ sessionId: S1, title: 'Rappels', topicHd: 'HD-111111', tasks: { items: [{ id: '1', text: 'Lot 1', state: 'done' }] } }, [], []);
    expect(readDoc(JSON.parse(JSON.stringify(d)))).toEqual({ key: d.key, sessionId: S1, title: d.title, sig: d.sig, props: d.props, sections: d.sections });
  });
  test('forme inattendue : null ; blocs inconnus, entrées vides et doublons écartés', () => {
    for (const v of [null, 'x', {}, { key: 'k', title: 't', sig: 's' }, { ...doc(), key: '' }, { ...doc(), sections: 'x' }]) expect(readDoc(v)).toBeNull();
    const d = readDoc({ ...doc(), props: { state: 'autre', pending: 'x', pr: 'javascript:alert(1)' }, sections: [
      { id: 'brief', title: '', items: [{ key: 'a', sig: '1', blocks: [{ t: 'script', text: 'x' }, { t: 'todo', text: 'fait', done: 1 }, { t: 'p', text: '  ' }] }, { key: 'a', sig: '2', blocks: [{ t: 'p', text: 'doublon' }] }, { key: 'b', sig: '3', blocks: [] }] },
      { id: 'brief', title: 'bis', items: [{ key: 'c', sig: '4', blocks: [{ t: 'p', text: 'x' }] }] }, { id: 'vide', title: 'Vide', items: [] }, { id: 'pas un id !', items: [] }] })!;
    expect(d.props).toEqual({ ticket: null, phase: '', progress: '', pending: 0, state: 'running', session: '', pr: null });
    expect(d.sections).toEqual([{ id: 'brief', title: 'brief', items: [{ key: 'a', sig: '1', blocks: [{ t: 'todo', text: 'fait', done: false }] }] }]);
  });
});

describe('blocs et propriétés', () => {
  test('chaque bloc a son type Notion ; une adresse https devient un lien', () => {
    expect(followupBlocks([{ t: 'h', text: 'Q1' }, { t: 'todo', text: 'fait', done: true }, { t: 'quote', text: 'oui' }]).map((b) => b.type)).toEqual(['heading_3', 'to_do', 'quote']);
    expect(followupBlocks([{ t: 'todo', text: 'fait', done: true }])[0]!.to_do).toEqual({ rich_text: [{ type: 'text', text: { content: 'fait' } }], checked: true });
    expect(richText('Pull request : https://github.com/acme/shop/pull/42.')).toEqual([{ type: 'text', text: { content: 'Pull request : ' } }, { type: 'text', text: { content: 'https://github.com/acme/shop/pull/42', link: { url: 'https://github.com/acme/shop/pull/42' } } }, { type: 'text', text: { content: '.' } }]);
  });
  test('seules les propriétés que la base a, écrites selon leur type', () => {
    const schema = { Nom: 'title', Ticket: 'rich_text', Phase: 'select', 'Questions en attente': 'number', 'État': 'status', 'Pull request': 'url', 'Mis à jour': 'date', Session: 'people' };
    const p = followupProps(doc(), schema, FOLLOWUP_NAMES, NOW);
    expect(Object.keys(p).sort()).toEqual(['Mis à jour', 'Nom', 'Phase', 'Pull request', 'Questions en attente', 'Ticket', 'État']);
    expect(p).toMatchObject({ Phase: { select: { name: 'inception' } }, 'Questions en attente': { number: 1 }, 'État': { status: { name: 'Attend le métier' } }, 'Pull request': { url: 'https://github.com/acme/shop/pull/42' }, 'Mis à jour': { date: { start: '2026-12-07T10:00:00.000Z' } } });
    const empty = followupProps(doc({ props: { ...doc().props, ticket: null, phase: '', pr: null } }), schema, FOLLOWUP_NAMES, NOW);
    expect(empty).toMatchObject({ Ticket: { rich_text: [] }, Phase: { select: null }, 'Pull request': { url: null } });
    expect(followupProps(doc(), {}, FOLLOWUP_NAMES, NOW)).toEqual({});
  });
});

describe('followupPlan', () => {
  const page = (): Pick<FollowPage, 'heads' | 'items'> => ({ heads: { brief: 'h1', pending: 'h2' }, items: { 'brief/brief': { ids: ['b1'], shape: 'li', sig: 'b1' }, 'pending/q:Q1': { ids: ['b2', 'b3'], shape: 'h,p', sig: 'p1' } } });
  test('page neuve : chaque titre puis ses entrées, à la suite', () => {
    expect(followupPlan(null, doc()).map((o) => [o.op, 'section' in o ? o.section : o.item, 'after' in o ? o.after : undefined])).toEqual([
      ['head', 'brief', null], ['add', 'brief/brief', { head: 'brief' }], ['head', 'pending', { item: 'brief/brief' }], ['add', 'pending/q:Q1', { head: 'pending' }]]);
  });
  test('rien n’a changé : aucun geste', () => { expect(followupPlan(page(), doc())).toEqual([]); });
  test('même forme : récrite en place ; autre forme : remplacée ; nouvelle entrée : après la précédente', () => {
    const d = doc({ sections: [
      { id: 'brief', title: 'En bref', items: [item('brief', 'b2', { t: 'li', text: 'Session : Rappels du soir' })] },
      { id: 'pending', title: 'Questions en attente', items: [item('q:Q1', 'p2', { t: 'h', text: 'Q1' }, { t: 'p', text: 'précision demandée' }, { t: 'li', text: 'Demande : quel fuseau ?' }), item('q:Q2', 'p3', { t: 'h', text: 'Q2' })] }] });
    expect(followupPlan(page(), d).map((o) => [o.op, 'item' in o ? o.item : '', 'after' in o ? o.after : undefined])).toEqual([
      ['patch', 'brief/brief', { item: 'brief/brief' }], ['replace', 'pending/q:Q1', { item: 'pending/q:Q1' }], ['add', 'pending/q:Q2', { item: 'pending/q:Q1' }]]);
  });
  test('une question tranchée quitte sa section : retirée là, ajoutée ici, le titre vide retiré', () => {
    const d = doc({ sections: [doc().sections[0]!, { id: 'decisions', title: 'Décisions', items: [item('q:Q1', 'd1', { t: 'h', text: 'Q1' }, { t: 'p', text: 'validé' })] }] });
    expect(followupPlan(page(), d)).toEqual([
      { op: 'head', section: 'decisions', title: 'Décisions', after: { item: 'brief/brief' } }, { op: 'add', item: 'decisions/q:Q1', sig: 'd1', blocks: d.sections[1]!.items[0]!.blocks, after: { head: 'decisions' } },
      { op: 'drop', item: 'pending/q:Q1' }, { op: 'drop', section: 'pending' }]);
  });
});

describe('followedSessions', () => {
  const s = (sessionId: string, o: object = {}) => ({ sessionId, ...o });
  test('demandées depuis la page, ou AI-DLC avec `auto` ; jamais un automate ni un suivi arrêté ; les plus récentes d’abord', () => {
    const list = [s('a', { aidlc: { intent: 'x' }, startedAt: 1 }), s('b', { startedAt: 3 }), s('c', { aidlc: { intent: 'y' }, headless: true }), s('d', { aidlc: { intent: 'z' }, startedAt: 2 }), s('e')];
    expect(followedSessions(list, { b: { at: 1 }, d: { at: 1, off: true } }, true)).toEqual(['b', 'a']);
    expect(followedSessions(list, { b: { at: 1 } }, false)).toEqual(['b']);
    expect(followedSessions(Array.from({ length: MAX_FOLLOWED + 5 }, (_, i) => s(`s${i}`, { aidlc: {} })), {}, true)).toHaveLength(MAX_FOLLOWED);
  });
});

describe('une passe', () => {
  test('sans base de suivi : rien n’est lu ni écrit, et la page ne propose rien', async () => {
    const dir = tmp(), f = fake({ docs: { [S1]: doc() } }), r = res();
    await syncFollowups(cfg(null), dir, f.deps, NOW, r);
    expect(f.calls).toEqual([]); expect(followupBoard(readFollowups(dir))).toBeNull();
    expect(wantFollowup(dir, S1, true, NOW)).toContain('aucune base de suivi');
  });
  test('première passe : une ligne dans la base, sa page écrite section par section', async () => {
    const dir = tmp(), f = fake({ docs: { [S1]: doc() } }), r = res();
    await syncFollowups(cfg(), dir, f.deps, NOW, r);
    expect(r).toMatchObject({ followed: 1, errors: [] });
    expect(f.calls.slice(0, 2)).toEqual([`GET /databases/${BASE}`, 'POST /pages']);
    expect(f.only().properties).toMatchObject({ Nom: { title: [{ type: 'text', text: { content: 'Rappels' } }] }, 'État': { status: { name: 'Attend le métier' } } });
    expect(f.texts()).toEqual(['heading_2:En bref', 'bulleted_list_item:Session : Rappels', 'heading_2:Questions en attente', 'heading_3:Q1 — Le week-end ?', 'paragraph:réponse attendue']);
    const p = readFollowups(dir).pages['session:' + S1]!;
    expect(p).toMatchObject({ title: 'Rappels', sessions: [S1], at: NOW, sig: 'a1' });
    expect(p.url).toMatch(/^https:\/\/www\.notion\.so\//);
    expect(followupBoard(readFollowups(dir))).toEqual({ on: true, sessions: { [S1]: { url: p.url, title: 'Rappels', at: NOW } } });
  });
  test('rien n’a changé : aucune écriture ; une entrée changée : elle seule, les autres blocs gardent leur id', async () => {
    const dir = tmp(), docs: Record<string, unknown> = { [S1]: doc() }, f = fake({ docs });
    await syncFollowups(cfg(), dir, f.deps, NOW, res());
    const before = f.only().blocks.map((b) => b.id), n = f.calls.length;
    await syncFollowups(cfg(), dir, f.deps, NOW + 60_000, res());
    expect(f.calls.length).toBe(n);
    const d = doc({ sig: 'a2' }); d.sections[1]!.items[0] = item('q:Q1', 'p2', { t: 'h', text: 'Q1 — Le week-end ?' }, { t: 'p', text: 'précision demandée' });
    docs[S1] = d; f.calls.length = 0;
    const r = res(); await syncFollowups(cfg(), dir, f.deps, NOW + 120_000, r);
    expect(r.followed).toBe(1);
    expect(f.writes().filter((c) => c.startsWith('PATCH /blocks/')).length).toBe(2);           // les deux blocs de la question, en place
    expect(f.writes().some((c) => c.startsWith('DELETE') || c.endsWith('/children'))).toBe(false);
    expect(f.only().blocks.map((b) => b.id)).toEqual(before);
    expect(f.texts()[4]).toBe('paragraph:précision demandée');
    expect(readFollowups(dir).pages['session:' + S1]!.at).toBe(NOW + 120_000);
  });
  test('question tranchée : sa section d’arrivée s’insère à sa place, l’ancienne est retirée', async () => {
    const dir = tmp(), docs: Record<string, unknown> = { [S1]: doc({ sections: [...doc().sections, { id: 'steps', title: 'Étapes', items: [item('task:1', 't1', { t: 'todo', text: 'Lot 1', done: false })] }] }) }, f = fake({ docs });
    await syncFollowups(cfg(), dir, f.deps, NOW, res());
    const lot = f.only().blocks.at(-1)!.id;
    docs[S1] = doc({ sig: 'a3', sections: [doc().sections[0]!, { id: 'decisions', title: 'Décisions', items: [item('q:Q1', 'd1', { t: 'h', text: 'Q1 — Le week-end ?' }, { t: 'p', text: 'validé — Camille Martin' }, { t: 'quote', text: 'oui' })] },
      { id: 'steps', title: 'Étapes', items: [item('task:1', 't2', { t: 'todo', text: 'Lot 1', done: true })] }] });
    await syncFollowups(cfg(), dir, f.deps, NOW + 60_000, res());
    expect(f.texts()).toEqual(['heading_2:En bref', 'bulleted_list_item:Session : Rappels', 'heading_2:Décisions', 'heading_3:Q1 — Le week-end ?', 'paragraph:validé — Camille Martin', 'quote:oui', 'heading_2:Étapes', 'to_do:Lot 1 [x]']);
    expect(f.only().blocks.at(-1)!.id).toBe(lot);                                              // cochée en place
    expect(Object.keys(readFollowups(dir).pages['session:' + S1]!.heads).sort()).toEqual(['brief', 'decisions', 'steps']);
  });
  test('deux sessions d’un même travail : une seule page, écrite par la plus récente', async () => {
    const dir = tmp(), key = 'aidlc:c:/depot|260105-rappel';
    const f = fake({ docs: { [S1]: doc({ key, title: 'AI-DLC · 260105-rappel' }), [S2]: doc({ key, title: 'AI-DLC · 260105-rappel', sessionId: S2, sig: 'z9' }) },
      sessions: [{ sessionId: S1, pid: 1, status: 'idle', aidlc: {}, startedAt: 1 }, { sessionId: S2, pid: 2, status: 'busy', aidlc: {}, startedAt: 2 }] });
    await syncFollowups(cfg(), dir, f.deps, NOW, res());
    expect(Object.keys(f.pages)).toHaveLength(1);
    expect(readFollowups(dir).pages[key]).toMatchObject({ sig: 'z9', sessions: [S2] });
  });
  test('suivi demandé pour une session sans AI-DLC, puis arrêté : plus rien n’est écrit, la page reste', async () => {
    const dir = tmp(), f = fake({ docs: { [S1]: doc() }, sessions: [{ sessionId: S1, pid: 1, status: 'idle' }] });
    await syncFollowups(cfg(), dir, f.deps, NOW, res());
    expect(f.writes()).toEqual([]);
    expect(wantFollowup(dir, S1, true, NOW)).toBeNull();
    expect(followupBoard(readFollowups(dir))!.sessions[S1]).toEqual({ url: '', title: '', at: 0, pending: true });
    await syncFollowups(cfg(), dir, f.deps, NOW, res());
    expect(Object.keys(f.pages)).toHaveLength(1);
    expect(wantFollowup(dir, S1, false, NOW)).toBeNull(); f.calls.length = 0;
    (f.deps.followup as unknown) = async () => doc({ sig: 'autre' });
    await syncFollowups(cfg(), dir, f.deps, NOW + 60_000, res());
    expect(f.calls).toEqual([]); expect(followupBoard(readFollowups(dir))!.sessions).toEqual({});
    expect(Object.keys(f.pages)).toHaveLength(1);
  });
  test('la base refuse l’écriture : l’erreur est dite avec ce qui manque, rien n’est gardé', async () => {
    const dir = tmp(), f = fake({ docs: { [S1]: doc() }, deny: 'Notion 403 restricted_resource' }), r = res();
    await syncFollowups(cfg(), dir, f.deps, NOW, r);
    expect(r.followed).toBe(0);
    expect(r.errors[0]).toContain('l\'intégration doit être connectée à la base');
    expect(readFollowups(dir).pages).toEqual({});
  });
  test('une écriture échoue en route : l’erreur reste sur la page, ce qui est écrit est retenu, la passe suivante reprend', async () => {
    const dir = tmp(), f = fake({ docs: { [S1]: doc() } }), real = f.deps.notion; let n = 0;
    f.deps.notion = (async (m: string, p: string, b?: unknown) => { if (p.endsWith('/children') && ++n === 3) throw new Error('Notion 502'); return real(m as 'GET', p, b); }) as NotionCall;
    const r = res(); await syncFollowups(cfg(), dir, f.deps, NOW, r);
    expect(r.followed).toBe(0); expect(r.errors[0]).toContain('Notion 502');
    const p = readFollowups(dir).pages['session:' + S1]!;
    expect(p).toMatchObject({ error: 'Notion 502', sig: '' }); expect(Object.keys(p.items)).toEqual(['brief/brief']);
    expect(followupBoard(readFollowups(dir))!.sessions[S1]!.error).toBe('Notion 502');
    await syncFollowups(cfg(), dir, f.deps, NOW + 60_000, res());
    expect(f.texts()).toEqual(['heading_2:En bref', 'bulleted_list_item:Session : Rappels', 'heading_2:Questions en attente', 'heading_3:Q1 — Le week-end ?', 'paragraph:réponse attendue']);
    expect(readFollowups(dir).pages['session:' + S1]!.error).toBeUndefined();
  });
  test('serveur injoignable ou document illisible : rien n’est écrit', async () => {
    const dir = tmp();
    for (const f of [fake({ sessions: null, docs: { [S1]: doc() } }), fake({ docs: { [S1]: { nope: true } } }), fake({})]) { await syncFollowups(cfg(), dir, f.deps, NOW, res()); expect(f.writes()).toEqual([]); }
  });
});

describe('applyFollowup', () => {
  test('plus de cent blocs : ajoutés par paquets, à la suite', async () => {
    const f = fake(), made = await f.deps.notion<{ id: string }>('POST', '/pages', { properties: {} });
    const page: FollowPage = { pageId: made.id, url: '', title: '', sessions: [], at: 0, sig: '', heads: {}, items: {} };
    const blocks = Array.from({ length: 230 }, (_, i): FBlock => ({ t: 'li', text: `ligne ${i}` }));
    await applyFollowup(f.deps.notion, page, followupPlan(null, doc({ sections: [{ id: 'q', title: 'Questionnaires', items: [item('file:a', 's', ...blocks)] }] })));
    expect(f.calls.filter((c) => c.endsWith('/children'))).toHaveLength(4);
    expect(f.texts().slice(0, 2)).toEqual(['heading_2:Questionnaires', 'bulleted_list_item:ligne 0']);
    expect(f.texts().at(-1)).toBe('bulleted_list_item:ligne 229');
    expect(page.items['q/file:a']!.ids).toHaveLength(230);
  });
});

describe('commentaires et passation', () => {
  const OTHER = '44444444-4444-4444-4444-444444444444';
  const com = (at: string, text: string) => ({ object: 'comment', id: `99999999-9999-9999-9999-${String(Date.parse(at)).slice(-12).padStart(12, '0')}`, discussion_id: '88888888-8888-8888-8888-888888888888', created_time: at, created_by: { id: OTHER }, rich_text: [{ plain_text: text }] });
  test('la session tient sa page de suivi : un lien déjà remis, hors de ses « pages Notion »', async () => {
    const dir = tmp(), f = fake({ docs: { [S1]: doc() } });
    await syncFollowups(cfg(), dir, f.deps, NOW, res());
    const pageId = readFollowups(dir).pages['session:' + S1]!.pageId, l = readLinks(dir)[pageId]!;
    expect(l).toMatchObject({ sessionId: S1, followup: true, deliveredAt: NOW, title: 'Rappels' });
    expect(editStep(l, { editedAt: NOW + 5000 }, { status: 'idle' })).toBeNull();               // ses modifications sont les nôtres
    expect(statusStep(l, { todo: ['À faire'], started: 'En cours', done: 'Fait' }, 'À faire', false)).toBeNull();
    expect(boardOf({ v: 1, at: NOW, bases: [], tasks: { [pageId]: { pageId, base: '', baseLabel: '', title: 'Rappels', url: l.url, status: '', people: [], todo: false, editedAt: NOW, createdAt: NOW } } }, readLinks(dir), {}, { enabled: true, connected: true, now: NOW }).sessions).toEqual({});
    expect(f.sent).toEqual([]);
  });
  test('un commentaire posé sur la page est remis à la session au repos, même `comments` éteint, une seule fois', async () => {
    const dir = tmp(), f = fake({ docs: { [S1]: doc() }, comments: [com('2026-12-07T11:00:00Z', 'Le samedi aussi, pas le dimanche')] });
    await runPass(cfg(), dir, f.deps, NOW);                                                    // la page est créée
    expect(f.sent).toEqual([]);
    const r = await runPass(cfg(), dir, f.deps, NOW + 3_700_000);
    expect(r).toMatchObject({ said: 1 });
    expect(f.sent).toHaveLength(1);
    expect(f.sent[0]!.text).toContain('page Notion de suivi de cette session'); expect(f.sent[0]!.text).toContain('Camille Martin : « Le samedi aussi, pas le dimanche »'); expect(f.sent[0]!.text).toContain('DONNÉES');
    await runPass(cfg(), dir, f.deps, NOW + 3_800_000);
    expect(f.sent).toHaveLength(1);
    expect(f.sent.some((x) => x.text.startsWith('📄'))).toBe(false);                            // ni page confiée, ni « modifiée »
  });
  test('commentPrompt : la page de suivi est nommée comme telle', () => {
    const c = { id: 'c', discussion: 'd', at: 1, by: OTHER, who: 'Camille Martin', text: 'ok' };
    expect(commentPrompt({ title: 'Rappels', url: 'u' }, [c], true)).toContain('sur la page Notion de suivi de cette session, « Rappels »');
    expect(commentPrompt({ title: 'Rappels', url: 'u' }, [c])).toContain('sur la page Notion « Rappels » que tu tiens');
  });
  test('suivi arrêté : la session ne tient plus la page ; redemandé, elle la reprend', async () => {
    const dir = tmp(), f = fake({ docs: { [S1]: doc() }, sessions: [{ sessionId: S1, pid: 1, status: 'idle' }] });
    wantFollowup(dir, S1, true, NOW); expect(wantFollowup(dir, S1, true, NOW)).toContain('aucune base');
    await syncFollowups(cfg(), dir, f.deps, NOW, res()); wantFollowup(dir, S1, true, NOW);
    await syncFollowups(cfg(), dir, f.deps, NOW, res());
    expect(Object.keys(readLinks(dir))).toHaveLength(1);
    wantFollowup(dir, S1, false, NOW); expect(readLinks(dir)).toEqual({});
    wantFollowup(dir, S1, true, NOW); await syncFollowups(cfg(), dir, f.deps, NOW + 60_000, res());
    expect(Object.values(readLinks(dir))[0]).toMatchObject({ sessionId: S1, followup: true });
    expect(Object.keys(f.pages)).toHaveLength(1);
  });
  test('passation : la page, son lien et la demande suivent la session neuve, qui écrit la même page', async () => {
    const dir = tmp(), docs: Record<string, unknown> = { [S1]: doc() }, f = fake({ docs, sessions: [{ sessionId: S1, pid: 1, status: 'idle' }] });
    await syncFollowups(cfg(), dir, f.deps, NOW, res()); wantFollowup(dir, S1, true, NOW); await syncFollowups(cfg(), dir, f.deps, NOW, res());
    expect(moveLinks(dir, S1, S2, NOW)).toBe(2);                                               // le lien, et la page
    const fu = readFollowups(dir);
    expect(fu.pages['session:' + S1]!.sessions).toEqual([S2]); expect(fu.wanted).toEqual({ [S2]: { at: NOW } }); expect(fu.alias).toEqual({ ['session:' + S2]: 'session:' + S1 });
    expect(Object.values(readLinks(dir))[0]!.sessionId).toBe(S2);
    expect(followupBoard(fu)!.sessions[S2]).toMatchObject({ title: 'Rappels' });
    const f2 = fake({ docs: { [S2]: doc({ key: 'session:' + S2, sessionId: S2, sig: 'b7' }) }, sessions: [{ sessionId: S2, pid: 2, status: 'idle' }] });
    Object.assign(f2.pages, f.pages);
    await syncFollowups(cfg(), dir, f2.deps, NOW + 60_000, res());
    expect(Object.keys(f2.pages)).toHaveLength(1); expect(f2.calls).not.toContain('POST /pages');
    expect(readFollowups(dir).pages['session:' + S1]!.sig).toBe('b7');
    expect(moveFollowups(dir, 'inconnue', 'autre')).toBe(0);
    expect(moveFollowups(dir, S2, S1)).toBe(1); expect(readFollowups(dir).alias).toEqual({ ['session:' + S1]: 'session:' + S1 });   // une seconde passation garde la page d'origine
  });
  test('autre poste : son résumé garde les pages de suivi de ses sessions', () => {
    const st = { now: 1, notion: { enabled: true, connected: true, sessions: {}, followup: { on: true, sessions: { a: { url: 'https://www.notion.so/x', title: 'A', at: 1 }, b: { url: '', title: '', at: 0, pending: true } } } } };
    expect((peerHost(st, new Set(['a']), 1) as { notion: unknown }).notion).toEqual({ enabled: true, connected: true, sessions: {}, followup: { on: true, sessions: { a: { url: 'https://www.notion.so/x', title: 'A', at: 1 } } } });
    expect((peerHost({ now: 1, notion: { enabled: true, connected: true, sessions: {} } }, new Set(['a']), 1) as { notion: object }).notion).not.toHaveProperty('followup');
  });
});

describe('suivi écrit dans la fiche de fonctionnalité du ticket (`records`)', () => {
  const FB = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', REC = 'dddddddd-dddd-dddd-dddd-dddddddddddd', E0 = NOW - 3_600_000;
  const cfgR = (auto = true) => parseNotionConfig({ enabled: true, followup: { records: true, auto }, bases: [{ id: FB, label: 'Fiches', feature: true, ticket: 'Ticket' }] }, { pattern: 'HD-(\\d{6})' });
  const feat = (o: Partial<Feature> = {}): Feature => ({ pageId: REC, base: FB, baseLabel: 'Fiches', title: 'HD-111111 — Rappels', url: 'https://www.notion.so/rec', status: 'En cours', people: [], editedAt: E0, ticket: 'HD-111111', ...o });
  const file = (...fs: Feature[]): TasksFile => ({ v: 1, at: NOW, bases: [], tasks: {}, features: Object.fromEntries(fs.map((x) => [x.pageId, x])) });
  const sess = (o: object = {}) => [{ sessionId: S1, pid: 1, status: 'idle', statusSince: NOW - 7_200_000, title: 'HD-111111 rappels', aidlc: { intent: 'x' }, ...o }];
  const sheet = (f: ReturnType<typeof fake>) => { f.pages[REC] = { properties: { 'État': 'En cours' }, blocks: [{ id: 'aaaaaaaa-0000-0000-0000-000000000001', type: 'heading_2', text: 'Besoin initial' }, { id: 'aaaaaaaa-0000-0000-0000-000000000002', type: 'paragraph', text: 'Rappeler le week-end' }] }; return f; };
  const box = (f: ReturnType<typeof fake>) => f.pages[f.pages[REC]!.blocks.find((b) => b.type === 'callout')!.id]!.blocks.map((b) => `${b.type}:${b.text}`);

  test('réglage : `records` se passe de base', () => {
    expect(parseFollowup({ records: true, auto: true })).toEqual({ base: '', auto: true, records: true, names: FOLLOWUP_NAMES });
    expect(parseFollowup({ records: false })).toBeNull();
  });
  test('le document s’écrit dans un cadre en fin de fiche ; ni page créée, ni propriété, ni le reste du contenu', async () => {
    const dir = tmp(), f = sheet(fake({ docs: { [S1]: doc() }, sessions: sess() }));
    const r = res(); await syncFollowups(cfgR(), dir, f.deps, NOW, r, file(feat()));
    expect(r).toMatchObject({ followed: 1, errors: [] });
    expect(f.calls.some((c) => c === 'POST /pages' || c.startsWith('PATCH /pages') || c.startsWith('GET /databases'))).toBe(false);
    expect(f.pages[REC]!.properties).toEqual({ 'État': 'En cours' });
    const top = f.pages[REC]!.blocks.map((b) => `${b.type}:${b.text.slice(0, 30)}`);
    expect(top).toEqual(['heading_2:Besoin initial', 'paragraph:Rappeler le week-end', `callout:${BOX_MARK}`]);
    expect(box(f)).toEqual(['heading_3:En bref', 'bulleted_list_item:Session : Rappels', 'heading_3:Questions en attente', 'heading_3:Q1 — Le week-end ?', 'paragraph:réponse attendue']);
    const fu = readFollowups(dir), page = fu.pages['record:' + REC]!;
    expect(page).toMatchObject({ pageId: REC, url: 'https://www.notion.so/rec', title: 'HD-111111 — Rappels', sessions: [S1], at: NOW, before: E0, sig: 'a1' });
    expect(readLinks(dir)[REC]).toMatchObject({ sessionId: S1, followup: true });
    expect(followupBoard(fu)).toMatchObject({ on: true, records: true, sessions: { [S1]: { url: 'https://www.notion.so/rec', title: 'HD-111111 — Rappels' } } });
  });
  test('une entrée qui change est récrite en place, dans le même cadre ; rien quand rien ne bouge', async () => {
    const dir = tmp(), docs: Record<string, unknown> = { [S1]: doc() }, f = sheet(fake({ docs, sessions: sess() }));
    await syncFollowups(cfgR(), dir, f.deps, NOW, res(), file(feat()));
    const boxId = readFollowups(dir).pages['record:' + REC]!.box, n = f.calls.length;
    await syncFollowups(cfgR(), dir, f.deps, NOW + 300_000, res(), file(feat()));
    expect(f.calls.length).toBe(n);
    docs[S1] = doc({ sig: 'a2', sections: [doc().sections[0]!, { id: 'pending', title: 'Questions en attente', items: [item('q:Q1', 'p2', { t: 'h', text: 'Q1 — Le week-end ?' }, { t: 'p', text: 'relancée le 08/12' })] }] });
    await syncFollowups(cfgR(), dir, f.deps, NOW + 600_000, res(), file(feat()));
    expect(f.calls.slice(n).filter((c) => !c.startsWith('GET'))).toHaveLength(2);
    expect(f.calls.slice(n).every((c) => /^PATCH \/blocks\/[\w-]+$/.test(c))).toBe(true);
    expect(readFollowups(dir).pages['record:' + REC]!.box).toBe(boxId);
    expect(box(f).at(-1)).toBe('paragraph:relancée le 08/12');
  });
  test('sans ticket, sans fiche, ou avec deux fiches : rien n’est écrit ; la page dit pourquoi quand le suivi a été demandé', async () => {
    for (const [sessions, features, why] of [
      [sess({ title: 'rappels', aidlc: undefined }), [feat()], 'la session ne nomme aucun ticket'],
      [sess({ title: 'HD-222222 autre', aidlc: undefined }), [feat()], 'aucune fiche de fonctionnalité pour le ticket 222222'],
      [sess({ aidlc: undefined }), [feat(), feat({ pageId: FB })], 'plusieurs fiches portent le ticket 111111'],
    ] as const) {
      const dir = tmp(), f = sheet(fake({ docs: { [S1]: doc() }, sessions: [...sessions] }));
      await syncFollowups(cfgR(false), dir, f.deps, NOW, res(), file(...features)); wantFollowup(dir, S1, true, NOW);
      const r = res(); await syncFollowups(cfgR(false), dir, f.deps, NOW, r, file(...features));
      expect(r).toMatchObject({ followed: 0, errors: [] }); expect(f.writes()).toEqual([]);
      expect(followupBoard(readFollowups(dir))!.sessions[S1]).toEqual({ url: '', title: '', at: 0, pending: true, note: why });
    }
    const dir = tmp(), f = sheet(fake({ docs: { [S1]: doc() }, sessions: sess({ title: 'rappels' }) }));     // suivie d'elle-même (AI-DLC) : rien n'est dit
    await syncFollowups(cfgR(), dir, f.deps, NOW, res(), file(feat()));
    expect(followupBoard(readFollowups(dir))!.sessions).toEqual({}); expect(f.writes()).toEqual([]);
  });
  test('fiche récrite d’un bloc : le cadre perdu est reposé à la passe suivante, sans doublon', async () => {
    const dir = tmp(), docs: Record<string, unknown> = { [S1]: doc() }, f = sheet(fake({ docs, sessions: sess() }));
    await syncFollowups(cfgR(), dir, f.deps, NOW, res(), file(feat()));
    const old = f.pages[REC]!.blocks.pop()!; delete f.pages[old.id];                           // la session a récrit la fiche…
    f.pages[REC]!.blocks.push({ id: 'aaaaaaaa-0000-0000-0000-000000000009', type: 'callout', text: `${BOX_MARK} — copie` });   // …en recopiant le cadre
    docs[S1] = doc({ sig: 'a2', sections: [{ id: 'brief', title: 'En bref', items: [item('brief', 'b2', { t: 'li', text: 'Session : Rappels du samedi' })] }] });
    const r = res(); await syncFollowups(cfgR(), dir, f.deps, NOW + 300_000, r, file(feat()));
    expect(r.errors).toHaveLength(1); expect(readFollowups(dir).pages['record:' + REC]).toMatchObject({ sig: '', heads: {}, items: {} });
    const r2 = res(); await syncFollowups(cfgR(), dir, f.deps, NOW + 600_000, r2, file(feat()));
    expect(r2).toMatchObject({ followed: 1, errors: [] });
    expect(f.pages[REC]!.blocks.filter((b) => b.type === 'callout')).toHaveLength(1);
    expect(f.pages[REC]!.blocks.slice(0, 2).map((b) => b.text)).toEqual(['Besoin initial', 'Rappeler le week-end']);
    expect(box(f)).toEqual(['heading_3:En bref', 'bulleted_list_item:Session : Rappels du samedi']);
  });
  test('recordEditedAt : notre écriture n’est la modification de personne', () => {
    const page = { at: NOW, before: E0 };
    expect(recordEditedAt(NOW - 40_000, page)).toBe(E0); expect(recordEditedAt(NOW + 60_000, page)).toBe(E0);
    expect(recordEditedAt(NOW + 600_000, page)).toBe(NOW + 600_000); expect(recordEditedAt(E0, page)).toBe(E0);
    expect(recordEditedAt(NOW, undefined)).toBe(NOW); expect(recordEditedAt(NOW, { at: 0 })).toBe(NOW);
  });
  test('la session reçoit quand même sa fiche, et l’écriture du veilleur ne lui est pas signalée comme une modification', async () => {
    const dir = tmp(), docs: Record<string, unknown> = { [S1]: doc() }, f = sheet(fake({ docs, sessions: sess() })), c = cfgR();
    await syncFollowups(c, dir, f.deps, NOW, res(), file(feat()));                              // le lien de suivi existe avant la remise
    await trackFeatures(c, dir, f.deps, file(feat()), NOW, res());
    expect(f.sent).toHaveLength(1); expect(f.sent[0]!.text).toContain('🧵 Fiche de fonctionnalité du ticket HD-111111');
    const W = NOW + 600_000; docs[S1] = doc({ sig: 'a2' });
    await syncFollowups(c, dir, f.deps, W, res(), file(feat()));
    const r = res(); await trackFeatures(c, dir, f.deps, file(feat({ editedAt: W - 30_000 })), W + 300_000, r);
    expect(f.sent).toHaveLength(1); expect(r.told).toBe(0);
    const r2 = res(); await trackFeatures(c, dir, f.deps, file(feat({ editedAt: W + 1_200_000 })), W + 1_500_000, r2);   // quelqu'un d'autre, plus tard
    expect(r2.told).toBe(1); expect(f.sent).toHaveLength(1); expect(takeNews(dir, S1)).toContain('a été modifiée');
  });
});
