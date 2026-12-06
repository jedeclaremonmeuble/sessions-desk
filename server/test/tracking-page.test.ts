// Page : les tableaux de suivi d'une session (it.tracking) — l'état d'un tableau (trackStateView), la pastille de la
// ligne (trackTag) et les lignes du bloc (trackRows). Fonctions pures, découpées dans page/app.js.
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (name: string): string => readFileSync(join(import.meta.dirname, '..', '..', 'page', name), 'utf8').replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
const js = read('app.js');
const cut = (name: string): string => { const m = new RegExp(`\\nfunction ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js); if (!m) throw new Error(`${name} introuvable dans la page`); return m[0]; };
type Tag = { level: string; url: string; text: string; tip: string } | null;
type Row = { id: string; title: string; url: string; live: boolean; level: string; text: string; since: number | null; pr: number | null; kpis: { name: string; target: string; why: string }[]; next: { text: string; url: string } | null };
const page = new Function(`const T = (fr) => fr;${cut('trackStateView')}${cut('trackRows')}${cut('trackTag')}; return { trackStateView, trackRows, trackTag };`)() as {
  trackStateView: (state: unknown) => { level: string; text: string };
  trackRows: (tr: unknown) => Row[];
  trackTag: (tr: unknown) => Tag;
};
const board = (id: string, state: string, o: Record<string, unknown> = {}) => ({ id, title: `Tableau ${id}`, url: `https://tableaux.example.com/dashboard/${id}`, state, kpis: [], since: null, pr: null, ...o });
const tr = (...list: unknown[]) => ({ at: 1000, error: false, list });

describe('état d\'un tableau', () => {
  test('publié, indicateurs proposés, en préparation, en relecture', () => {
    expect(page.trackStateView('live')).toEqual({ level: 'ok', text: 'publié' });
    expect(page.trackStateView('proposed')).toEqual({ level: 'pending', text: 'indicateurs proposés' });
    expect(page.trackStateView('drafting')).toEqual({ level: 'pending', text: 'en préparation' });
    expect(page.trackStateView('review')).toEqual({ level: 'pending', text: 'en relecture' });
  });
  test('un état inconnu est montré tel quel, en gris ; absent : « inconnu »', () => {
    expect(page.trackStateView('archivé')).toEqual({ level: 'draft', text: 'archivé' });
    for (const s of ['', null, undefined, 3]) expect(page.trackStateView(s)).toEqual({ level: 'draft', text: 'inconnu' });
  });
});

describe('pastille de la ligne', () => {
  test('un seul tableau publié, avec son adresse : elle y mène', () => {
    expect(page.trackTag(tr(board('612', 'live')))).toMatchObject({ level: 'ok', url: 'https://tableaux.example.com/dashboard/612', text: 'suivi' });
    const t = page.trackTag(tr(board('612', 'live'), board('7', 'proposed')))!;
    expect(t).toMatchObject({ level: 'ok', url: 'https://tableaux.example.com/dashboard/612' });
    expect(t.tip).toContain('Tableau 612 — publié'); expect(t.tip).toContain('Tableau 7 — indicateurs proposés');
  });
  test('publié sans adresse, ou plusieurs publiés : présente, sans lien', () => {
    expect(page.trackTag(tr(board('612', 'live', { url: '' })))).toMatchObject({ level: 'ok', url: '' });
    expect(page.trackTag(tr(board('612', 'live'), board('613', 'live')))).toMatchObject({ level: 'ok', url: '' });
  });
  test('rien de publié : grisée, sans lien même si le tableau a une adresse', () => {
    for (const s of ['proposed', 'drafting', 'review', 'archivé', '']) expect(page.trackTag(tr(board('612', s)))).toMatchObject({ level: 'draft', url: '' });
  });
  test('sans tableau : rien', () => {
    expect(page.trackTag(tr())).toBeNull(); expect(page.trackTag(null)).toBeNull(); expect(page.trackTag({})).toBeNull();
  });
});

describe('lignes du bloc', () => {
  test('l\'ordre reçu, avec état, date, PR et indicateurs', () => {
    const rows = page.trackRows(tr(
      board('612', 'live', { since: 5000, pr: 42, kpis: [{ name: 'Envois par jour', why: 'zéro = rien ne tourne', target: 'au moins 5' }, { name: 'Taux de réponse' }, { why: 'sans nom' }, null] }),
      board('7', 'review', { url: '' })));
    expect(rows).toEqual([
      { id: '612', title: 'Tableau 612', url: 'https://tableaux.example.com/dashboard/612', live: true, level: 'ok', text: 'publié', since: 5000, pr: 42,
        kpis: [{ name: 'Envois par jour', target: 'au moins 5', why: 'zéro = rien ne tourne' }, { name: 'Taux de réponse', target: '', why: '' }], next: null },
      { id: '7', title: 'Tableau 7', url: '', live: false, level: 'pending', text: 'en relecture', since: null, pr: null, kpis: [], next: null },
    ]);
  });
  test('une adresse qui n\'est pas http n\'est jamais un lien (relevé d\'un autre poste)', () => {
    expect(page.trackRows(tr(board('a', 'live', { url: 'javascript:alert(1)' })))[0]!.url).toBe('');
    expect(page.trackTag(tr(board('a', 'live', { url: 'javascript:alert(1)' })))!.url).toBe('');
  });
  test("l'étape suivante d'un tableau en préparation : sa ligne, et l'infobulle de la pastille", () => {
    const next = { text: 'PR #57 du tableau à relire et merger', url: 'https://github.com/acme/app/pull/57' };
    expect(page.trackRows(tr(board('a', 'drafting', { next })))[0]!.next).toEqual(next);
    expect(page.trackRows(tr(board('a', 'drafting', { next: { text: 'x', url: 'javascript:alert(1)' } })))[0]!.next).toEqual({ text: 'x', url: '' });
    for (const n of [null, {}, { text: '' }, { url: 'https://example.com' }, 'x']) expect(page.trackRows(tr(board('a', 'drafting', { next: n })))[0]!.next).toBeNull();
    const t = page.trackTag(tr(board('a', 'drafting', { next })))!;
    expect(t).toMatchObject({ level: 'draft', url: '' });
    expect(t.tip).toContain('Tableau a — en préparation — PR #57 du tableau à relire et merger');
  });
  test('relevé absent ou mal formé : aucune ligne', () => {
    expect(page.trackRows(null)).toEqual([]); expect(page.trackRows({})).toEqual([]); expect(page.trackRows(tr(null, { id: 3, title: 'x' }, { id: 'a' }, { id: 'a', title: '' }))).toEqual([]);
  });
});

describe('pastille de la ligne d\'une demande du lanceur', () => {
  // Faux document : juste ce que la pastille pose sur son élément.
  type Node = { tag: string; className: string; textContent: string; title: string; href?: string; target?: string; rel?: string; addEventListener: () => void };
  const el = (tag: string, cls: string, text: string): Node => ({ tag, className: cls, textContent: text, title: '', addEventListener: () => {} });
  const line = (name: string): string => { const m = new RegExp(`\\nfunction ${name}\\([^)]*\\) \\{.*\\}\\n`).exec(js); if (!m) throw new Error(`${name} introuvable dans la page`); return m[0]; };
  const runTrackTagEl = new Function('el', `const T = (fr) => fr;${cut('trackStateView')}${cut('trackRows')}${cut('trackTag')}${cut('trackPill')}${line('runTrackTagEl')}; return runTrackTagEl;`)(el) as (it: unknown, cls: string) => Node | null;
  const request = (tracking: unknown) => ({ kind: 'run', run: { hd: '111111', view: { stage: 'in-production', ...(tracking ? { tracking } : {}) } } });
  test('un seul tableau publié avec adresse : un lien direct, même pour une demande livrée', () => {
    const x = runTrackTagEl(request(tr(board('612', 'live'))), 'tag')!;
    expect(x).toMatchObject({ tag: 'a', className: 'tag tracktag ok', textContent: '📊 suivi', href: 'https://tableaux.example.com/dashboard/612', target: '_blank', rel: 'noopener' });
    expect(x.title).toContain('Tableau 612 — publié');
  });
  test('rien de publié : grisée, sans lien ; plusieurs publiés : sans lien', () => {
    expect(runTrackTagEl(request(tr(board('612', 'proposed'))), 'tag')).toMatchObject({ tag: 'span', className: 'tag tracktag draft' });
    expect(runTrackTagEl(request(tr(board('612', 'live'), board('613', 'live'))), 'tag')).toMatchObject({ tag: 'span', className: 'tag tracktag ok' });
  });
  test('demande sans tableau, ou élément qui n\'est pas une demande : rien', () => {
    expect(runTrackTagEl(request(null), 'tag')).toBeNull(); expect(runTrackTagEl(request(tr()), 'tag')).toBeNull();
    expect(runTrackTagEl({ kind: 'open', tracking: tr(board('612', 'live')) }, 'tag')).toBeNull(); expect(runTrackTagEl(null, 'tag')).toBeNull();
  });
  test('posée sur la ligne de la liste, la ligne de la boîte et la tuile', () => {
    expect(cut('todoPill')).toContain("runTrackTagEl(it, 'tag')");
    expect(read('launcher.js').match(/runTrackTagEl\(it, 'tag'\)/g)).toHaveLength(2);
  });
});

describe('branchement dans la page', () => {
  test('le texte venu de la commande n\'est jamais posé en HTML', () => {
    const src = cut('trackBlock') + cut('trackPill');
    expect(src).not.toMatch(/innerHTML|insertAdjacentHTML|outerHTML/);
  });
  test('la fiche d\'une session, sa ligne, sa tuile et son en-tête, et la fiche d\'une demande du lanceur', () => {
    expect(js).toContain('isLive(it) && it.tracking ? trackBlock(it) : null');
    expect(js.match(/[^n]trackTagEl\(it, '(tag|tw)'\)/g)).toHaveLength(3);
    expect(read('launcher.js')).toContain('vw.tracking ? trackBlock({ tracking: vw.tracking }) : null');
  });
});
