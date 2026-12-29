// Page : fonctions PURES de l'écran « Toutes les sessions » (📚), extraites de app.js et exécutées seules — la
// requête au serveur, et le tableau dressé par la page quand Typesense ne répond pas.
import { describe, expect, test } from 'vitest';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
const cut = (sig: string): string => {
  const m = new RegExp(`\\nfunction ${sig.replace(/[()[\]]/g, '\\$&')} \\{[\\s\\S]*?\\n\\}\\n`).exec(js);
  if (!m) throw new Error(`${sig} introuvable dans la page`);
  return m[0];
};
const line = (re: RegExp): string => { const m = re.exec(js); if (!m) throw new Error(`${re} introuvable dans la page`); return m[0] + '\n'; };
const src = line(/\nconst norm = [^\n]*/) + line(/\nconst tagSlug = [^\n]*/) + line(/\nconst HIST_PER_PAGE = [^\n]*/)
  + ['histOpenIds(items)', 'histParams(h, open)', 'histRepo(cwd)', 'histRepos(v)', 'histLocal(items, h, now, seen)', 'histTagLabel(t)', 'histThemes(tags)', 'histNum(n, sep)', 'histModel(m)', 'indicDur(ms)', 'histSpan(ms)', 'histShare(worked, span)', 'histSorts(h, stats)'].map(cut).join('');
type Row = { sessionId: string; machine: string; repo: string; tags: string[]; first: number; last: number; open: boolean; prs: { n: number; url: string }[] };
type Res = { rows: Row[]; found: number; pages: number; facets: Record<string, { v: string; n: number }[]> };
const f = new Function('T', `${src}; return { histOpenIds, histParams, histRepo, histRepos, histLocal, histTagLabel, histThemes, histNum, histModel, histSpan, histShare, histSorts };`)((fr: string) => fr) as {
  histOpenIds: (items: unknown[]) => string[];
  histParams: (h: Record<string, unknown>, open: string[]) => string;
  histRepo: (cwd: string) => string;
  histRepos: (v: string) => string[];
  histLocal: (items: unknown[], h: Record<string, unknown>, now: number, seen?: { k: string; at: number }[]) => Res;
  histTagLabel: (t: string) => string;
  histThemes: (tags: unknown) => { themes: { v: string; n: number }[]; others: { v: string; n: number }[] };
  histNum: (n: number, sep: string) => string;
  histModel: (m: string) => string;
  histSpan: (ms: number) => string;
  histShare: (worked: number, span: number) => string;
  histSorts: (h: Record<string, unknown>, stats: boolean) => [string, string][];
};
const H = { q: '', sort: 'last', dir: 'desc', state: 'all', days: 0, repo: '', machine: '', tag: '', model: '', active: '', page: 1 };
const DAY = 86400000, now = 100 * DAY;

describe('requête au serveur', () => {
  test('les ouvertes connues de la page, ici et ailleurs ; jamais les fermées', () => {
    expect(f.histOpenIds([{ kind: 'open', sessionId: 'a' }, { kind: 'peer', sessionId: 'b' }, { kind: 'closed', sessionId: 'c' }, { kind: 'run' }, { kind: 'open', sessionId: 'a' }])).toEqual(['a', 'b']);
  });
  test('seulement ce qui diffère du défaut ; la liste des ouvertes seulement pour le filtre d’état', () => {
    expect(f.histParams(H, ['a'])).toBe('');
    expect(f.histParams({ ...H, q: 'export', sort: 'first', dir: 'asc', state: 'open', days: 7, repo: 'depot', tag: 'hd:hd-111111', page: 2 }, ['a', 'b'])).toBe('q=export&sort=first&dir=asc&state=open&days=7&repo=depot&tag=hd%3Ahd-111111&page=2&open=a%2Cb');
  });
});

describe('thèmes : une liste de choix à eux, tirée des tags comptés', () => {
  test('« theme:… » d’un côté, les autres tags de l’autre, dans l’ordre reçu', () => {
    const tags = [{ v: 'hd:hd-111111', n: 3 }, { v: 'theme:outillage', n: 2 }, { v: 'fonction:export', n: 1 }, { v: 'theme:compta', n: 1 }];
    expect(f.histThemes(tags)).toEqual({ themes: [tags[1], tags[3]], others: [tags[0], tags[2]] });
    expect(f.histThemes(undefined)).toEqual({ themes: [], others: [] });
  });
  test('le filtre est celui des tags : la session qui porte le thème, comptée avec les autres', () => {
    const items = [{ kind: 'open', sessionId: 'a', title: 'A', cwd: '/x/depot', tags: [{ axis: 'theme', v: 'Offre premium' }], statusSince: 2 }, { kind: 'closed', sessionId: 'b', title: 'B', cwd: '/x/depot', tags: [{ axis: 'theme', v: 'Outillage' }], lastActivity: 1 }];
    const r = f.histLocal(items, { ...H, tag: 'theme:offre-premium' }, now);
    expect(r.rows.map((x) => x.sessionId)).toEqual(['a']);
    expect(f.histThemes(r.facets.tags).themes).toEqual([{ v: 'theme:offre-premium', n: 1 }, { v: 'theme:outillage', n: 1 }]);
  });
});

describe('tableau dressé par la page (sans Typesense)', () => {
  const items = [
    { kind: 'open', sessionId: 'o1', title: 'Export des factures', cwd: 'C:\\code\\depot\\.claude\\worktrees\\x', tags: [{ axis: 'hd', v: 'HD-111111' }], createdAt: 90 * DAY, statusSince: 99 * DAY, pr: 12, prUrl: 'https://github.com/exemple/depot/pull/12' },
    { kind: 'peer', machine: 'poste-2', sessionId: 'p1', title: 'Relance', cwd: '/home/x/autre', tags: [], createdAt: 50 * DAY, statusSince: 98 * DAY },
    { kind: 'closed', sessionId: 'c1', title: 'Vieille session', cwd: 'C:\\code\\depot', tags: [{ axis: 'hd', v: 'HD-111111' }], createdAt: 10 * DAY, lastActivity: 20 * DAY },
    { kind: 'closed', sessionId: 'c2', title: 'Autre fermée', cwd: 'D:', tags: null, createdAt: 95 * DAY, lastActivity: 96 * DAY },
    { kind: 'run', sessionId: 'r1', title: 'un run du lanceur' },
  ];
  const ids = (r: Res): string[] => r.rows.map((x) => x.sessionId);
  test('tri par dernière consultation : les jamais consultées à la fin dans les deux sens, par dernière activité', () => {
    const seen = [{ k: 'c1', at: 99 * DAY }, { k: 'p1', at: 98 * DAY }];
    expect(ids(f.histLocal(items, { ...H, sort: 'seen' }, now, seen))).toEqual(['c1', 'p1', 'o1', 'c2']);
    expect(ids(f.histLocal(items, { ...H, sort: 'seen', dir: 'asc' }, now, seen))).toEqual(['p1', 'c1', 'o1', 'c2']);
  });
  test('par défaut : sessions et fermées, la plus récemment active d’abord ; les runs n’en sont pas', () => {
    const r = f.histLocal(items, H, now);
    expect(ids(r)).toEqual(['o1', 'p1', 'c2', 'c1']);
    expect(r.found).toBe(4);
    expect(r.rows[0]).toMatchObject({ repo: 'depot', tags: ['hd:hd-111111'], prs: [{ n: 12, url: 'https://github.com/exemple/depot/pull/12' }], first: 90 * DAY, last: 99 * DAY, open: true });
    expect(r.rows[1]).toMatchObject({ machine: 'poste-2', repo: 'autre', open: true });
  });
  test('tri par création, dans un sens puis dans l’autre', () => {
    expect(ids(f.histLocal(items, { ...H, sort: 'first' }, now))).toEqual(['c2', 'o1', 'p1', 'c1']);
    expect(ids(f.histLocal(items, { ...H, sort: 'first', dir: 'asc' }, now))).toEqual(['c1', 'p1', 'o1', 'c2']);
  });
  test('état, période, mots (titre, dossier, tags, PR) : tous à la fois', () => {
    expect(ids(f.histLocal(items, { ...H, state: 'closed' }, now))).toEqual(['c2', 'c1']);
    expect(ids(f.histLocal(items, { ...H, state: 'open' }, now))).toEqual(['o1', 'p1']);
    expect(ids(f.histLocal(items, { ...H, days: 30 }, now))).toEqual(['o1', 'p1', 'c2']);
    expect(ids(f.histLocal(items, { ...H, q: 'hd-111111' }, now))).toEqual(['o1', 'c1']);
    expect(ids(f.histLocal(items, { ...H, q: 'facture #12' }, now))).toEqual(['o1']);
    expect(ids(f.histLocal(items, { ...H, q: 'VIEILLE' }, now))).toEqual(['c1']);
  });
  test('dépôt, poste, tag ; les comptes de chaque filtre ignorent ce filtre-là, pas les autres', () => {
    const r = f.histLocal(items, { ...H, repo: 'depot' }, now);
    expect(ids(r)).toEqual(['o1', 'c1']);
    expect(r.facets.repo).toEqual([{ v: 'depot', n: 2 }, { v: 'autre', n: 1 }]);
    expect(r.facets.tags).toEqual([{ v: 'hd:hd-111111', n: 2 }]);
    // Plusieurs dépôts séparés par des virgules : l'un d'eux suffit.
    expect(f.histRepos(' depot, autre,,depot ')).toEqual(['depot', 'autre']);
    expect(f.histRepos('')).toEqual([]);
    expect(ids(f.histLocal(items, { ...H, repo: 'depot,autre' }, now)).sort()).toEqual(['c1', 'o1', 'p1']);
    expect(ids(f.histLocal(items, { ...H, repo: 'absent,depot' }, now))).toEqual(['o1', 'c1']);
    expect(f.histParams({ ...H, repo: 'depot,autre' }, [])).toBe('repo=depot%2Cautre');
    expect(ids(f.histLocal(items, { ...H, machine: 'poste-2' }, now))).toEqual(['p1']);
    expect(ids(f.histLocal(items, { ...H, tag: 'hd:hd-111111', state: 'closed' }, now))).toEqual(['c1']);
  });
  test('par pages de 50', () => {
    const many = Array.from({ length: 120 }, (_, i) => ({ kind: 'closed', sessionId: 's' + i, title: 't', cwd: '', tags: [], lastActivity: i + 1 }));
    const p3 = f.histLocal(many, { ...H, page: 3 }, now);
    expect(p3.pages).toBe(3);
    expect(p3.found).toBe(120);
    expect(ids(p3)).toEqual(Array.from({ length: 20 }, (_, i) => 's' + (19 - i)));
  });
  test('rien à montrer', () => {
    expect(f.histLocal([], H, now)).toEqual({ rows: [], found: 0, pages: 0, facets: { repo: [], machine: [], tags: [], model: [] } });
  });
});

describe('lecture', () => {
  test('le dépôt d’après le dossier : celui qui porte les worktrees, sinon le dernier ; un lecteur seul n’en est pas un', () => {
    expect(f.histRepo('C:\\code\\Mon Depot\\.claude\\worktrees\\feat-x')).toBe('mon-depot');
    expect(f.histRepo('/home/x/appli')).toBe('appli');
    expect(f.histRepo('D:\\')).toBe('');
    expect(f.histRepo('')).toBe('');
  });
  test('un ticket en majuscules, un autre tag « axe : valeur »', () => {
    expect(f.histTagLabel('hd:hd-111111')).toBe('HD-111111');
    expect(f.histTagLabel('domaine:facturation')).toBe('domaine : facturation');
    expect(f.histTagLabel('seul')).toBe('seul');
  });
});

describe('menu de tri', () => {
  const keys = (h: Record<string, unknown>, stats: boolean): string[] => f.histSorts({ ...H, ...h }, stats).map((x) => x[0]);
  const dates = ['last|desc', 'last|asc', 'seen|desc', 'seen|asc', 'first|desc', 'first|asc'];
  test('dernière activité et création dans les deux sens ; la pertinence avec des mots, le relevé avec Typesense', () => {
    expect(keys({}, false)).toEqual(dates);
    expect(keys({ q: 'export' }, false)).toEqual(['match|desc', ...dates]);
    expect(keys({}, true)).toEqual([...dates, 'msgs|desc', 'worked|desc', 'span|desc', 'tokens|desc', 'usd|desc']);
  });
  test('le tri choisi par un en-tête y figure toujours', () => {
    expect(keys({ sort: 'usd', dir: 'asc' }, false)).toEqual([...dates, 'usd|desc', 'usd|asc']);
  });
});

describe('relevé de la session', () => {
  test('tokens en court, au séparateur de la page', () => {
    expect([0, 950, 1234, 12345, 999999, 4_560_000, 12_345_678, 2_500_000_000].map((n) => f.histNum(n, ','))).toEqual(['0', '950', '1,2 k', '12 k', '1000 k', '4,56 M', '12,3 M', '2,50 G']);
    expect(f.histNum(1234, '.')).toBe('1.2 k');
    expect(f.histNum(Number.NaN, ',')).toBe('0');
  });
  test('durée totale : heures et minutes jusqu’à deux jours, puis jours et heures ; part active en pourcentage', () => {
    const H1 = 3600000;
    expect([f.histSpan(45000), f.histSpan(25 * 60000), f.histSpan(47 * H1 + 12 * 60000), f.histSpan(190.5 * H1), f.histSpan(Number.NaN)]).toEqual(['45 s', '25 min', '47 h 12', '7 j 22 h', '0 s']);
    expect([f.histShare(20.3 * H1, 190.5 * H1), f.histShare(1, 1e6), f.histShare(5, 4), f.histShare(0, 10)]).toEqual(['11 %', '< 1 %', '100 %', '0 %']);
  });
  test('modèle : sans « claude- » ni date de version', () => {
    expect([f.histModel('claude-opus-4-5-20251101'), f.histModel('claude-sonnet-4-5'), f.histModel(''), f.histModel('autre')]).toEqual(['opus-4-5', 'sonnet-4-5', '', 'autre']);
  });
  test('le filtre de modèle part au serveur ; sans Typesense, il ne garde aucune ligne', () => {
    expect(f.histParams({ ...H, model: 'claude-opus-4-5', sort: 'tokens' }, [])).toBe('sort=tokens&model=claude-opus-4-5');
    expect(f.histLocal([{ kind: 'open', sessionId: 'o1', title: 'x', cwd: 'C:\\code\\depot', tags: [], createdAt: 1, statusSince: 2 }], { ...H, model: 'claude-opus-4-5' }, now).rows).toEqual([]);
  });
  test('le filtre de durée active part au serveur ; sans Typesense, il ne garde aucune ligne', () => {
    expect(f.histParams({ ...H, active: '30', sort: 'worked' }, [])).toBe('sort=worked&active=30');
    const one = [{ kind: 'open', sessionId: 'o1', title: 'x', cwd: 'C:\\code\\depot', tags: [], createdAt: 1, statusSince: 2 }];
    expect(f.histLocal(one, H, now).rows.length).toBe(1);
    expect(f.histLocal(one, { ...H, active: 'lt5' }, now).rows).toEqual([]);
  });
});
