// Page : le lanceur d'un AUTRE poste (réglage modules.launcher.host, porté par l'état : launcherHost). Fonctions PURES
// de page/launcher.js extraites du fichier servi, et un garde : tout appel au lanceur passe par launcherApi — donc par
// le relais quand le lanceur tourne ailleurs —, hormis les modes d'enchaînement, qui ne se changent que sur son poste.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');
const grab = (re: RegExp, name: string): string => { const m = js.match(re); if (!m) throw new Error(name + ' introuvable dans la page'); return m[0]; };
const src = grab(/\nconst sx = .*\n/, 'sx') + grab(/\nfunction launcherHost\([^)]*\) \{.*\n/, 'launcherHost')
  + grab(/\nfunction launcherFarNote\([^)]*\) \{[\s\S]*?\n\}\n/, 'launcherFarNote') + grab(/\nfunction sessionRequest\([^)]*\) \{[\s\S]*?\n\}\n/, 'sessionRequest');
const page = new Function('const T = (fr, en) => fr;' + src + '\nreturn { sx, launcherHost, launcherFarNote, sessionRequest };')() as {
  sx: (it: unknown, path: string) => string; launcherHost: (d: unknown) => string;
  launcherFarNote: (host: string, peers: unknown, down: boolean) => string;
  sessionRequest: (it: unknown, runs: unknown, waiting: unknown, host?: string) => { hd: string } | null;
};

describe('le lanceur d’un autre poste, vu de la page', () => {
  test('launcherHost : le nom du poste que l’état donne, rien quand le lanceur est ici', () => {
    expect(page.launcherHost({ launcherHost: 'fixe' })).toBe('fixe');
    for (const d of [null, {}, { launcherHost: '' }, { launcherHost: 3 }, { launcherHost: null }]) expect(page.launcherHost(d)).toBe('');
  });
  test('le chemin appelé : celui d’ici, ou le relais vers le poste du lanceur', () => {
    const api = (host: string, path: string) => page.sx({ machine: host }, path);
    expect(api('', '/api/launcher?hours=24&requests=1')).toBe('/api/launcher?hours=24&requests=1');
    expect(api('fixe', '/api/launcher?hours=24&requests=1')).toBe('/api/peer/fixe/launcher?hours=24&requests=1');
    // Le début du chemin suffit : la suite (numéro de demande, fichier) est ajoutée après.
    expect(api('fixe', '/api/launcher/file?path=') + encodeURIComponent('C:\\runs\\a.txt')).toBe('/api/peer/fixe/launcher/file?path=C%3A%5Cruns%5Ca.txt');
    expect(api('fixe', '/api/launcher/order')).toBe('/api/peer/fixe/launcher/order');
    expect(api('fixe', '/api/reopen?id=') + 's-1').toBe('/api/peer/fixe/reopen?id=s-1');
  });
  test('launcherFarNote : où tourne le lanceur, et s’il ne répond pas', () => {
    expect(page.launcherFarNote('', [], false)).toBe('');
    expect(page.launcherFarNote('fixe', [{ name: 'fixe', ok: true }], false)).toBe('Lanceur du poste « fixe ».');
    expect(page.launcherFarNote('fixe', [{ name: 'fixe', ok: false, error: 'délai dépassé' }], false)).toContain('injoignable (délai dépassé)');
    // Le poste répond à la lecture d'état mais la lecture du lanceur a échoué : dit aussi.
    expect(page.launcherFarNote('fixe', [{ name: 'fixe', ok: true }], true)).toContain('injoignable');
    expect(page.launcherFarNote('fixe', [{ name: 'portable', ok: true }], false)).toContain('n’est pas lu d’ici');
    expect(page.launcherFarNote('fixe', null, false)).toContain('n’est pas lu d’ici');
  });
  test('sessionRequest : la demande que porte une session du POSTE DU LANCEUR, jamais celle d’un autre poste', () => {
    const runs = [{ hd: '111111', sessionId: 's-1', at: 5, title: 'Sujet', stage: 'dev' }];
    // Lanceur ici : une session d'ici, pas celle d'un pair (comportement d'avant, quatrième argument absent).
    expect(page.sessionRequest({ sessionId: 's-1' }, runs, [])).toMatchObject({ hd: '111111' });
    expect(page.sessionRequest({ sessionId: 's-1', machine: 'fixe' }, runs, [])).toBeNull();
    // Lanceur sur « fixe » : une session de « fixe », ni une d'ici ni celle d'un troisième poste.
    expect(page.sessionRequest({ sessionId: 's-1', machine: 'fixe' }, runs, [], 'fixe')).toMatchObject({ hd: '111111' });
    expect(page.sessionRequest({ sessionId: 's-1' }, runs, [], 'fixe')).toBeNull();
    expect(page.sessionRequest({ sessionId: 's-1', machine: 'portable' }, runs, [], 'fixe')).toBeNull();
  });
  test('garde : tout appel au lanceur passe par launcherApi, sauf les modes d’enchaînement', () => {
    const file = readFileSync(new URL('../../page/launcher.js', import.meta.url), 'utf8');
    const bare = [...file.matchAll(/(launcherApi\()?'(\/api\/launcher[^']*)'/g)].filter((m) => !m[1]).map((m) => m[2]);
    expect(bare).toEqual(['/api/launcher/mode']);
    expect(file).not.toMatch(/post\('\/api\/reopen/);
    // Une session ouverte depuis une demande se lance sur le poste du lanceur.
    const opens = [...file.matchAll(/openNew\(null, /g)].length;
    expect(opens).toBeGreaterThan(0);
    expect([...file.matchAll(/, null, launcherHost\(data\)\)/g)].length).toBe(opens);
  });
});
