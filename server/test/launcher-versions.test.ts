// Versions publiées par le lanceur (`versions.json`) : ce que le serveur en retient (`readVersions`), ce que la vue
// du lanceur en porte, et ce que la page en montre (`versionsView`, extraite du fichier servi). Dossier du lanceur
// fictif, faux pilote : aucune session réelle, aucun port.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, test } from 'vitest';
import type { Dashboard } from '../src/state.ts';
import { Launcher } from '../src/launcher.ts';
import { LauncherVersion, readVersions, seenStep } from '../src/launcher-versions.ts';
import { pageSource } from './page-source.ts';

const MIN = 60_000;
// Heures du fichier : des secondes. 1 800 000 000 s = 1 800 000 000 000 ms.
const T0 = 1_800_000_000;
const file = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  at: T0,
  launcher: { number: 166, sha: 'aaaaaaaaaa', committedAt: T0 - 3600, pending: 0, pendingSince: null },
  master: { sha: 'bbbbbbbbbb', committedAt: T0 - 60 },
  prod: { label: 'Produit', at: T0, error: null, components: [
    { name: 'api', sha: 'aaaaaaaaaa', rolledOut: true, pending: 0, pendingSince: null },
    { name: 'frontend', sha: 'cccccccccc', rolledOut: true, pending: 2, pendingSince: T0 - 2400 },
  ] },
  ...over,
});

describe('readVersions', () => {
  test('convertit les heures en millisecondes et garde chaque composant', () => {
    const v = readVersions(file()) as any;
    expect(v.at).toBe(T0 * 1000);
    expect(v.launcher).toEqual({ number: 166, sha: 'aaaaaaaaaa', committedAt: (T0 - 3600) * 1000, deployedAt: null, pending: 0, pendingSince: null });
    expect(v.master).toEqual({ sha: 'bbbbbbbbbb', committedAt: (T0 - 60) * 1000 });
    expect(v.prod.label).toBe('Produit');
    expect(v.prod.components).toEqual([
      { name: 'api', sha: 'aaaaaaaaaa', rolledOut: true, pending: 0, pendingSince: null },
      { name: 'frontend', sha: 'cccccccccc', rolledOut: true, pending: 2, pendingSince: (T0 - 2400) * 1000 },
    ]);
  });
  test('fichier absent, vide ou d’une autre forme : rien à montrer', () => {
    for (const raw of [undefined, null, [], 'x', {}, { at: T0 }, { at: 'hier', launcher: { number: 1 } }]) expect(readVersions(raw)).toBeNull();
  });
  test('ce que le lanceur dit savoir faire : des mots simples seulement ; rien de publié : liste vide', () => {
    expect((readVersions(file()) as any).abilities).toEqual([]);
    expect((readVersions(file({ abilities: ['question', 'Autre chose', 7, '--x', 'relance-2'] })) as any).abilities).toEqual(['question', 'relance-2']);
    expect((readVersions(file({ abilities: 'question' })) as any).abilities).toEqual([]);
  });
  test('un écart inconnu reste inconnu, jamais « à jour »', () => {
    const v = readVersions(file({ launcher: { number: 166, sha: 'aaaaaaaaaa', pending: null, pendingSince: null } })) as any;
    expect(v.launcher.pending).toBeNull();
    const w = readVersions(file({ launcher: { number: 166, sha: 'aaaaaaaaaa', pending: -3 } })) as any;
    expect(w.launcher.pending).toBeNull();
  });
  test('borne ce qu’il lit : composants sans nom écartés, liste et textes coupés', () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ name: 'c' + i, sha: 'a'.repeat(200), rolledOut: 'oui', pending: 0 }));
    const v = readVersions(file({ prod: { label: 'P'.repeat(100), at: T0, error: 'e'.repeat(900), components: [{ sha: 'sans nom' }, null, ...many] } })) as any;
    expect(v.prod.components).toHaveLength(38);   // 40 lus, les deux premiers écartés
    expect(v.prod.components[0]).toEqual({ name: 'c0', sha: 'a'.repeat(40), rolledOut: false, pending: 0, pendingSince: null });
    expect(v.prod.label).toHaveLength(40);
    expect(v.prod.error).toHaveLength(300);
  });
  test('le lanceur seul suffit (cluster jamais lu)', () => {
    const v = readVersions(file({ prod: undefined })) as any;
    expect(v.prod).toBeNull();
    expect(v.launcher.number).toBe(166);
  });
});

describe('version du lanceur pour la ligne de signaux', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sd-version-lanceur-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const f = join(dir, 'versions.json'), state = join(dir, 'etat.json');
  // Chaque écriture change la taille du fichier : il est relu sans attendre que sa date bouge.
  let n = 0; const write = (over: Record<string, unknown>) => writeFileSync(f, JSON.stringify({ ...file(over), pad: 'x'.repeat(++n) }), 'utf8');
  test('seenStep : même version, même objet ; version qui change, datée et sûre ; première vue, « au moins »', () => {
    const s0 = seenStep(null, 'aaaaaaaaaa', 1000);
    expect(s0).toEqual({ id: 'aaaaaaaaaa', at: 1000, sure: false });
    expect(seenStep(s0, 'aaaaaaaaaa', 2000)).toBe(s0);
    expect(seenStep(s0, 'bbbbbbbbbb', 2000)).toEqual({ id: 'bbbbbbbbbb', at: 2000, sure: true });
  });
  test('sans fichier ou sans lanceur dans le fichier : rien', () => {
    const lv = new LauncherVersion(f, () => state);
    expect(lv.view()).toBeNull();
    write({ launcher: undefined });
    expect(lv.view()).toBeNull();
  });
  test('depuis quand : observé par le serveur, gardé au redémarrage ; la date du lanceur l’emporte', () => {
    const lv = new LauncherVersion(f, () => state);
    write({});
    expect(lv.view()).toEqual({ at: T0 * 1000, number: 166, sha: 'aaaaaaaaaa', pending: 0, pendingSince: null, since: T0 * 1000, sinceSure: false });
    write({ at: T0 + 300, launcher: { number: 167, sha: 'dddddddddd', pending: 1, pendingSince: T0 + 240 } });
    expect(lv.view()).toMatchObject({ number: 167, sha: 'dddddddddd', pending: 1, since: (T0 + 300) * 1000, sinceSure: true });
    expect(JSON.parse(readFileSync(state, 'utf8'))).toEqual({ id: 'dddddddddd', at: (T0 + 300) * 1000, sure: true });
    const again = new LauncherVersion(f, () => state);   // redémarrage du serveur
    write({ at: T0 + 600, launcher: { number: 167, sha: 'dddddddddd', pending: 0 } });
    expect(again.view()).toMatchObject({ at: (T0 + 600) * 1000, since: (T0 + 300) * 1000, sinceSure: true });
    write({ at: T0 + 900, launcher: { number: 167, sha: 'dddddddddd', pending: 0, deployedAt: T0 + 120 } });
    expect(again.view()).toMatchObject({ since: (T0 + 120) * 1000, sinceSure: true });
  });
});

describe('vue du lanceur', () => {
  const root = mkdtempSync(join(tmpdir(), 'sd-versions-'));
  mkdirSync(join(root, 'runs'), { recursive: true });
  const d = { cfg: { modules: { launcher: { root, cli: '', python: '' }, quota: null }, temp: root, suffix: '' },
    driver: { call: async () => [] }, openSessions: async () => [], sessionTags: () => null } as unknown as Dashboard;
  const launcher = new Launcher(d);
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  test('sans fichier : versions à null ; avec : le relevé', async () => {
    expect((await launcher.view(24)).versions).toBeNull();
    writeFileSync(join(root, 'versions.json'), JSON.stringify(file()), 'utf8');
    launcher.invalidate();
    expect(((await launcher.view(24)).versions as any).launcher.number).toBe(166);
  });
  test('fichier illisible : versions à null, la vue reste servie', async () => {
    writeFileSync(join(root, 'versions.json'), '{ à moitié', 'utf8');
    launcher.invalidate();
    const v = await launcher.view(24);
    expect(v.present).toBe(true);
    expect(v.versions).toBeNull();
  });
});

// ───── La page ─────
const js = pageSource().replace(/\r\n/g, '\n');
function cut(re: RegExp, what: string): string {
  const m = js.match(re);
  if (!m) throw new Error(what + ' introuvable dans la page');
  return m[0];
}
const versionsView = new Function(
  cut(/\nconst ago = .*;\n/, 'ago') + cut(/\nconst VERS_LATE = .*;\n/, 'VERS_LATE')
  + cut(/\nfunction versionsView\([^)]*\) \{[\s\S]*?\n\}\n/, 'versionsView') + '\nreturn versionsView;')() as (v: unknown, now: number) => any;

describe('versionsView', () => {
  const NOW = T0 * 1000 + 2 * MIN;
  const view = (over: Record<string, unknown> = {}): any => versionsView(readVersions(file(over)), NOW);

  test('rien de publié : rien à afficher', () => {
    expect(versionsView(null, NOW)).toBeNull();
  });
  test('lanceur à jour : son numéro, son commit, discret', () => {
    expect(view().launcher).toEqual({ big: 'n° 166', level: 'idle', sub: 'version du lanceur · aaaaaaaaaa' });
  });
  test('correctif du lanceur mergé depuis plus de 30 min et pas pris : orange', () => {
    const l = view({ launcher: { number: 166, sha: 'aaaaaaaaaa', pending: 1, pendingSince: T0 - 45 * 60 } }).launcher;
    expect(l.level).toBe('ask');
    expect(l.sub).toBe('version du lanceur · aaaaaaaaaa · 1 commit en attente depuis 47 min');
  });
  test('commit en attente depuis moins de 30 min : dit, sans alerte', () => {
    const l = view({ launcher: { number: 166, sha: 'aaaaaaaaaa', pending: 2, pendingSince: T0 - 5 * 60 } }).launcher;
    expect(l.level).toBe('idle');
    expect(l.sub).toContain('2 commits en attente depuis 7 min');
  });
  test('production : un composant en retard suffit à passer en orange, le détail dit lequel', () => {
    const p = view().prod;
    expect(p.big).toBe('1 en retard');
    expect(p.level).toBe('ask');
    expect(p.sub).toBe('Produit en prod · 2 versions');
    expect(p.lines).toEqual([
      { name: 'api', sha: 'aaaaaaaaaa', level: 'idle', age: '', text: 'à jour' },
      { name: 'frontend', sha: 'cccccccccc', level: 'ask', age: '', text: '2 commits en attente depuis 42 min' },
    ]);
    expect([p.sha, p.nSha, p.since]).toEqual(['', 2, null]);
  });
  test('depuis quand : la dernière bascule date la version en service ; « au moins » quand elle était déjà là', () => {
    const p = versionsView({ at: NOW, launcher: null, prod: { label: 'Produit', at: NOW, error: null, components: [
      { name: 'api', sha: 'aaaaaaaaaa', rolledOut: true, pending: 0, since: NOW - 25 * MIN, sinceSure: true },
      { name: 'frontend', sha: 'aaaaaaaaaa', rolledOut: true, pending: 0, since: NOW - 3 * 60 * MIN, sinceSure: false }] } }, NOW).prod;
    expect([p.sha, p.nSha, p.since, p.sinceSure]).toEqual(['aaaaaaaaaa', 1, NOW - 25 * MIN, true]);
    expect(p.lines.map((l: any) => l.age)).toEqual(['depuis 25 min', 'depuis au moins 3 h 00']);
  });
  const prod = (components: unknown[], over: Record<string, unknown> = {}): any =>
    view({ prod: { label: 'Produit', at: T0, error: null, components, ...over } }).prod;
  test('tout sur le même commit et rien en attente : à jour, avec la version commune', () => {
    const p = prod([{ name: 'api', sha: 'aaaaaaaaaa', rolledOut: true, pending: 0 }, { name: 'frontend', sha: 'aaaaaaaaaa', rolledOut: true, pending: 0 }]);
    expect([p.big, p.level, p.sub]).toEqual(['à jour', 'idle', 'Produit en prod · aaaaaaaaaa']);
  });
  test('des versions différentes ne sont pas un retard si rien n’attend', () => {
    const p = prod([{ name: 'api', sha: 'aaaaaaaaaa', rolledOut: true, pending: 0 }, { name: 'frontend', sha: 'cccccccccc', rolledOut: true, pending: 0 }]);
    expect([p.big, p.level]).toEqual(['à jour', 'idle']);
  });
  test('déploiement en cours : commit récent en attente ou rollout pas terminé', () => {
    expect(prod([{ name: 'api', sha: 'aaaaaaaaaa', rolledOut: true, pending: 1, pendingSince: T0 - 600 }]).big).toBe('déploiement');
    const rolling = prod([{ name: 'api', sha: 'aaaaaaaaaa', rolledOut: false, pending: 0 }]);
    expect([rolling.big, rolling.level, rolling.lines[0].text]).toEqual(['déploiement', 'idle', 'déploiement en cours']);
  });
  test('écart inconnu : un point d’interrogation, pas « à jour »', () => {
    const p = prod([{ name: 'api', sha: 'latest', rolledOut: true, pending: null }]);
    expect([p.big, p.lines[0].text]).toEqual(['?', 'écart avec la branche principale inconnu']);
  });
  test('lecture en échec : les composants d’avant restent, datés', () => {
    const p = prod([{ name: 'api', sha: 'aaaaaaaaaa', rolledOut: true, pending: 0 }], { at: T0 - 3600, error: 'TimeoutExpired' });
    expect(p.sub).toBe('Produit en prod · aaaaaaaaaa · lecture en échec · relevé il y a 1 h 02');
    expect(prod([], { at: null, error: 'TimeoutExpired' }).big).toBe('?');
  });
  test('lanceur arrêté : le relevé périmé se dit', () => {
    const v = versionsView(readVersions(file()), T0 * 1000 + 3 * 60 * MIN);
    expect(v.launcher.sub).toContain('relevé il y a 3 h 00');
  });
});
