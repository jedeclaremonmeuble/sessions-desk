// Page : le module « notion » — les groupes de l'écran (notionGroups), ce qu'on dit d'une page (notionFacts), son
// adresse (notionUrl), et la page d'une session (notionPagesOf, notionHeadText). Fonctions pures, découpées dans
// page/notion.js.
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const js = readFileSync(join(import.meta.dirname, '..', '..', 'page', 'notion.js'), 'utf8').replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
const cut = (name: string): string => { const m = new RegExp(`\\nfunction ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js); if (!m) throw new Error(`${name} introuvable dans la page`); return m[0]; };
const line = (name: string): string => { const m = new RegExp(`\\nfunction ${name}\\([^)]*\\) \\{.*\\}\\n`).exec(js); if (!m) throw new Error(`${name} introuvable dans la page`); return m[0]; };
type Page = { pageId?: string; title?: string; url?: string; status?: string; base?: string; baseLabel?: string; people?: string[]; editedAt?: number; gone?: boolean; rank?: string; created?: boolean; unreadable?: boolean };
const page = new Function(`const T = (fr) => fr; const ago = (ms) => Math.round(ms / 60000) + ' min';${cut('notionGroups')}${cut('notionCommentText')}${cut('notionFacts')}${line('notionUrl')}${cut('notionPagesOf')}${cut('notionHeadText')}${cut('notionPageRef')}${cut('followupView')}${cut('notionFeatureOf')}${cut('notionOtherHolders')}${cut('notionOwnHolder')}${cut('notionFeatureSync')}${cut('notionFeatureOrder')}${cut('notionHolderMarks')}${cut('notionSharedCount')}${cut('notionFeatureFacts')}; return { notionFeatureOf, notionOtherHolders, notionOwnHolder, notionFeatureSync, notionFeatureOrder, notionHolderMarks, notionSharedCount, notionFeatureFacts, notionGroups, notionFacts, notionUrl, notionPagesOf, notionHeadText, notionPageRef, notionCommentText, followupView };`)() as {
  notionFeatureOf: (it: unknown, host: unknown) => Fiche | null;
  notionOtherHolders: (f: Fiche | null, sessionId: string) => { sessionId: string }[];
  notionOwnHolder: (f: Fiche | null, sessionId: string) => { sessionId: string; toldAt?: number } | null;
  notionFeatureSync: (f: Fiche | null, it: unknown) => 'late' | 'ok' | null;
  notionFeatureOrder: (features: unknown, open: Set<string>) => { title: string }[];
  notionHolderMarks: (list: unknown) => string[];
  notionSharedCount: (features: unknown) => number;
  notionFeatureFacts: (f: Fiche, now: number) => string;
  followupView: (it: unknown, host: unknown) => { state: string; url?: string; title?: string; at?: number; error?: string } | null;
  notionGroups: (rows: unknown) => { reply: Page[]; todo: Page[]; held: Page[]; seen: Page[] };
  notionCommentText: (c: { who?: string; me?: boolean; at?: number; text?: string }, now: number) => string;
  notionFacts: (p: Page, now: number) => string;
  notionUrl: (u: unknown) => string;
  notionPagesOf: (it: unknown, host: unknown) => Page[] | null;
  notionHeadText: (pages: Page[]) => string;
  notionPageRef: (v: unknown) => boolean;
};
const NOW = 1_800_000_000_000;
type Fiche = { pageId?: string; title?: string; ticket?: string; status?: string; people?: string[]; editedAt?: number; holders?: { sessionId: string; last?: number; label?: string }[] };

describe('écran des tâches Notion', () => {
  test('trois groupes, dans l\'ordre du serveur ; un rang inconnu n\'est pas montré', () => {
    const g = page.notionGroups([{ pageId: 'a', rank: 'todo' }, { pageId: 'b', rank: 'held' }, { pageId: 'c', rank: 'todo' }, { pageId: 'd', rank: 'seen' }, { pageId: 'e', rank: 'off' }]);
    expect(g.todo.map((r) => r.pageId)).toEqual(['a', 'c']); expect(g.held.map((r) => r.pageId)).toEqual(['b']); expect(g.seen.map((r) => r.pageId)).toEqual(['d']);
    expect(page.notionGroups(null)).toEqual({ reply: [], todo: [], held: [], seen: [] });
    expect(page.notionGroups([{ pageId: 'r', rank: 'reply' }]).reply).toHaveLength(1);
    expect(page.notionCommentText({ who: 'Alex Martin', at: 60_000, text: 'Tu peux\n regarder ?' }, 180_000)).toBe('Alex Martin · il y a 2 min : Tu peux regarder ?');
    expect(page.notionCommentText({ me: true, text: 'x'.repeat(300) }, 0)).toBe('toi : ' + 'x'.repeat(220) + '…');
  });
  test('ce qu\'on dit d\'une page : base, état, personnes, dernière modification', () => {
    expect(page.notionFacts({ baseLabel: 'Tâches', status: 'À faire', people: ['Alex Martin', 'Camille Durand'], editedAt: NOW - 600_000 }, NOW)).toBe('Tâches · À faire · Alex Martin, Camille Durand · modifiée il y a 10 min');
    expect(page.notionFacts({ base: 'Tâches', gone: true }, 0)).toBe('Tâches · supprimée dans Notion');
    expect(page.notionFacts({}, NOW)).toBe('');
    expect(page.notionFacts({ created: true }, 0)).toBe('créée par la session');
    expect(page.notionFacts({ created: true, unreadable: true }, 0)).toBe('créée par la session · hors de portée de l’intégration : ni modification ni commentaire ne reviendra');
  });
  test('une adresse qui n\'est pas https n\'est pas un lien', () => {
    expect(page.notionUrl('https://www.notion.so/x')).toBe('https://www.notion.so/x');
    for (const u of ['javascript:alert(1)', 'http://www.notion.so/x', '', null, 3]) expect(page.notionUrl(u)).toBe('');
  });
});

describe('la page d\'une session', () => {
  const host = { notion: { sessions: { s1: [{ pageId: 'a', title: 'Corriger l\'export' }, { pageId: 'b', title: 'Autre' }], s2: [] } } };
  test('lue dans l\'état du poste de la session ; aucune : null', () => {
    expect(page.notionPagesOf({ sessionId: 's1' }, host)!.map((p) => p.pageId)).toEqual(['a', 'b']);
    for (const [it, h] of [[{ sessionId: 's2' }, host], [{ sessionId: 'x' }, host], [{ sessionId: 's1' }, {}], [{ sessionId: 's1' }, null], [{}, host]] as const) expect(page.notionPagesOf(it, h)).toBeNull();
  });
  test('en-tête : le titre de la première, coupé à 48 caractères, et le nombre des autres', () => {
    expect(page.notionHeadText([{ title: 'Corriger l\'export' }, { title: 'Autre' }])).toBe('📄 Corriger l\'export +1');
    expect(page.notionHeadText([{ title: 'x'.repeat(60) }])).toBe('📄 ' + 'x'.repeat(47) + '…');
  });
});

describe('confier une page par son adresse', () => {
  test('une adresse de page ou un id, tirets admis ; rien d\'autre', () => {
    for (const v of ['https://www.notion.so/equipe/Ma-page-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb1?pvs=4', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb1', ' BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB1 ']) expect(page.notionPageRef(v), v).toBe(true);
    for (const v of ['', 'https://www.notion.so/equipe', 'ma page', null, 'https://']) expect(page.notionPageRef(v), String(v)).toBe(false);
  });
});

describe('followupView : la page de suivi d’une session', () => {
  const host = (sessions: Record<string, unknown>, on = true) => ({ notion: { followup: { on, sessions } } });
  test('rien sans base de suivi, pour un automate ou sans session', () => {
    for (const [it, h] of [[{ sessionId: 's1' }, {}], [{ sessionId: 's1' }, null], [{ sessionId: 's1' }, { notion: {} }], [{ sessionId: 's1' }, host({}, false)], [{ sessionId: 's1', headless: true }, host({})], [{}, host({})]] as const) expect(page.followupView(it, h)).toBeNull();
  });
  test('pas de page : on peut la demander ; demandée : en attente du veilleur', () => {
    expect(page.followupView({ sessionId: 's1' }, host({}))).toEqual({ state: 'none' });
    expect(page.followupView({ sessionId: 's1' }, host({ s1: { url: '', title: '', at: 0, pending: true } }))).toEqual({ state: 'pending' });
  });
  test('page écrite, ou en erreur ; une adresse qui n’est pas https n’est pas gardée', () => {
    expect(page.followupView({ sessionId: 's1' }, host({ s1: { url: 'https://www.notion.so/abc', title: 'AI-DLC · 260105-rappel', at: NOW } }))).toEqual({ state: 'ok', url: 'https://www.notion.so/abc', title: 'AI-DLC · 260105-rappel', at: NOW, error: '' });
    expect(page.followupView({ sessionId: 's1' }, host({ s1: { url: 'javascript:alert(1)', title: 'x', at: NOW, error: 'Notion 403' } }))).toEqual({ state: 'error', url: '', title: 'x', at: NOW, error: 'Notion 403' });
  });
});

describe('fiche de fonctionnalité', () => {
  const f1: Fiche = { pageId: 'f1', title: 'Lecteur PDF', ticket: 'HD-111111', status: 'En cours', people: ['Alex Martin'], editedAt: NOW - 120_000, holders: [{ sessionId: 's2', last: 20 }, { sessionId: 's1', last: 10 }] };
  const f2: Fiche = { pageId: 'f2', title: 'Export', ticket: 'HD-222222', holders: [{ sessionId: 's3' }] };
  const host = { notion: { features: [f1, f2] } };
  test('la fiche d\'une session est celle qui la compte parmi ses sessions', () => {
    expect(page.notionFeatureOf({ sessionId: 's1' }, host)?.pageId).toBe('f1');
    expect(page.notionFeatureOf({ sessionId: 's3' }, host)?.pageId).toBe('f2');
    expect(page.notionFeatureOf({ sessionId: 's9' }, host)).toBeNull();
    for (const h of [null, {}, { notion: {} }, { notion: { features: 'x' } }]) expect(page.notionFeatureOf({ sessionId: 's1' }, h)).toBeNull();
    expect(page.notionFeatureOf({}, host)).toBeNull();
  });
  test('les autres sessions de la fiche, dans l\'ordre du serveur ; le nombre de fiches partagées', () => {
    expect(page.notionOtherHolders(f1, 's1').map((h) => h.sessionId)).toEqual(['s2']);
    expect(page.notionOtherHolders(f2, 's3')).toEqual([]);
    expect(page.notionOtherHolders(null, 's1')).toEqual([]);
    expect(page.notionSharedCount([f1, f2])).toBe(1);
    expect(page.notionOwnHolder(f1, 's1')).toMatchObject({ sessionId: 's1', last: 10 });
    expect(page.notionOwnHolder(f1, 's9')).toBeNull(); expect(page.notionOwnHolder(null, 's1')).toBeNull();
    expect(page.notionSharedCount(null)).toBe(0);
  });
  test('en retard quand une tâche de ce ticket a changé après la fiche ; rien sans tâche de ce ticket', () => {
    const it = (...at: number[]) => ({ tasks: { items: at.map((a) => ({ at: a, text: 'HD-111111 — lot' })) } });
    expect(page.notionFeatureSync(f1, it(NOW - 300_000, NOW - 60_000))).toBe('late');
    expect(page.notionFeatureSync(f1, it(NOW - 300_000))).toBe('ok');
    expect(page.notionFeatureSync(f1, { tasks: { items: [{ at: NOW, text: 'Autre sujet' }, { at: NOW, text: 'HD-1111112' }] } })).toBeNull();
    expect(page.notionFeatureSync(f1, { tasks: { items: [{ at: NOW, text: 'Lot 2', links: { ticket: 'HD-111111' } }] } })).toBe('late');
    expect(page.notionFeatureSync(f1, {})).toBeNull(); expect(page.notionFeatureSync(f1, { tasks: { items: [] } })).toBeNull();
    expect(page.notionFeatureSync({ title: 'x' }, it(NOW))).toBeNull(); expect(page.notionFeatureSync(null, it(NOW))).toBeNull();
  });
  test('à l\'écran : les fiches qu\'aucune session ouverte ne tient d\'abord, puis la plus récemment modifiée', () => {
    const a = { title: 'a', editedAt: 30, holders: [{ sessionId: 's1' }] }, b = { title: 'b', editedAt: 10, holders: [{ sessionId: 'fermee' }] }, c = { title: 'c', editedAt: 20 }, d = { title: 'd', editedAt: 5, holders: [{ sessionId: 's1' }] };
    expect(page.notionFeatureOrder([a, b, c, d], new Set(['s1'])).map((f) => f.title)).toEqual(['c', 'b', 'a', 'd']);
    expect(page.notionFeatureOrder(null, new Set())).toEqual([]);
  });
  test('des sessions de même nom sur une fiche se distinguent par le début de leur identifiant ; un nom unique reste nu', () => {
    const list = [{ name: 'Lecteur (Branch)', sessionId: 'c317ead7-eff3-4561-a714-f460346ce47d' }, { name: 'lecteur (branch) ', sessionId: '653c15c5-0000-4000-8000-000000000000' }, { name: 'Lecteur (Branch 2)', sessionId: '1e6d582c-0000-4000-8000-000000000000' }];
    expect(page.notionHolderMarks(list)).toEqual(['#c317ea', '#653c15', '']);
    expect(page.notionHolderMarks([{ name: '', sessionId: 'aaaaaaaa' }, { name: '', sessionId: 'bbbbbbbb' }])).toEqual(['#aaaaaa', '#bbbbbb']);
    expect(page.notionHolderMarks(null)).toEqual([]);
  });
  test('en une ligne : ticket, état, personnes, dernière modification', () => {
    expect(page.notionFeatureFacts(f1, NOW)).toBe('HD-111111 · En cours · Alex Martin · modifiée il y a 2 min');
    expect(page.notionFeatureFacts({ title: 'x' }, NOW)).toBe('');
  });
});
