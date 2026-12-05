// Édition de config.json depuis la page : contrôles (config-edit.ts) et compte rendu affiché (cfgLines, app.js).
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { CHANNELS_MAX, normChannels } from '../src/teams-watcher.ts';
import { channelEntries, editChannelList, MAX_CHANNELS, withChannelList, changedPaths, checkConfig, editFolders, jsonValueSpan, KEEP_BACKUPS, openConfig, protectedChanges, saveConfig, textHash, withFolders } from '../src/config-edit.ts';
import { PAGE_DIR } from './helpers.ts';
import { pageSource } from './page-source.ts';

const root = mkdtempSync(join(tmpdir(), 'sd-cfgedit-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
let n = 0;
const fresh = (content: string | null): string => {
  const dir = join(root, `p${++n}`); mkdirSync(dir);
  const f = join(dir, 'config.json'); if (content !== null) writeFileSync(f, content); return f;
};
const J = (v: unknown): string => JSON.stringify(v, null, 2);

describe('clés protégées', () => {
  test('ajoutée, retirée ou changée : refusée ; identique : admise', () => {
    const before = { claudeArgs: '--model opus', modules: { teams: { enabled: true, inbound: { cwd: 'C:\\a', domains: ['example.com'] } } } };
    expect(protectedChanges(before, before)).toEqual([]);
    expect(protectedChanges(before, { ...before, claudeArgs: '--model opus --dangerously-skip-permissions' })).toEqual(['claudeArgs']);
    expect(protectedChanges(before, { modules: before.modules })).toEqual(['claudeArgs']);
    expect(protectedChanges(before, { ...before, tailscaleExe: 'C:\\evil.exe' })).toEqual(['tailscaleExe']);
    expect(protectedChanges(before, { ...before, editor: ['C:\\evil.exe'] })).toEqual(['editor']);
    expect(protectedChanges(before, { ...before, modules: { teams: { enabled: true, inbound: { cwd: 'C:\\a', domains: ['example.com', 'other.example'] } } } })).toEqual(['modules.teams.inbound.domains']);
    expect(protectedChanges({}, { modules: { automations: [] } })).toEqual(['modules.automations']);
    expect(protectedChanges({}, { modules: { teams: { export: { command: ['calc'], ticketPattern: 'A-(\\d+)' } } } })).toEqual(['modules.teams.export']);
  });
  test('ce qui n’exécute rien reste modifiable : affichage, Teams sans commande, étiqueteur, délais', () => {
    const before = { modules: { teams: { enabled: false, reminders: false, inbound: { enabled: false, cwd: 'C:\\a' } } } };
    const after = { ui: { quota: { warn: 50, alert: 80 } }, delays: { closedDays: 3 }, tagger: { domains: ['Billing'] },
      modules: { teams: { enabled: true, reminders: true, inbound: { enabled: true, cwd: 'C:\\a' } }, tickets: { pattern: 'ABC-\\d{4}' } } };
    expect(protectedChanges(before, after)).toEqual([]);
  });
});

describe('changedPaths', () => {
  test('au niveau le plus fin qui reste un objet ; une liste en entier', () => {
    expect(changedPaths({ ui: { quota: { warn: 75, alert: 90 }, language: 'fr' } }, { ui: { quota: { warn: 60, alert: 90 }, language: 'fr' }, delays: { closedDays: 3 } }))
      .toEqual(['ui.quota.warn', 'delays']);
    expect(changedPaths({ tagger: { domains: ['A'] } }, { tagger: { domains: ['A', 'B'] } })).toEqual(['tagger.domains']);
    expect(changedPaths({ a: 1 }, { a: 1 })).toEqual([]);
  });
});

describe('checkConfig', () => {
  test('JSON illisible, ou autre chose qu’un objet', () => {
    expect(checkConfig('{}', '{ "ui": ').error).toMatch(/JSON|Unexpected|position/i);
    expect(checkConfig('{}', '[]')).toMatchObject({ ok: false, error: 'un objet { … } est attendu' });
  });
  test('écarts au schéma : non enregistrable, chacun à sa place', () => {
    const c = checkConfig('{}', J({ ui: { qouta: {} } }));
    expect(c).toMatchObject({ ok: false, error: null, problems: ['ui.qouta : clé inconnue, ignorée'], changed: ['ui'] });
  });
  test('fichier actuel illisible : une clé protégée présente compte comme ajoutée', () => {
    expect(checkConfig('{ oops', J({ claudeArgs: '' })).protectedChanged).toEqual(['claudeArgs']);
    expect(checkConfig('{ oops', J({ ui: { prUrl: 'https://example.com/T/' } })).ok).toBe(true);
  });
});

describe('saveConfig', () => {
  test('enregistre le texte tel que tapé, garde la version précédente', () => {
    const cur = J({ claudeArgs: '--model opus', ui: { prUrl: 'https://example.com/A/' } });
    const f = fresh(cur);
    const next = '{\n  "claudeArgs": "--model opus",\n  "ui": { "prUrl": "https://example.com/B/" }   \n}';
    const r = saveConfig(f, textHash(cur), next, new Date('2026-11-21T10:20:30Z'));
    expect(r).toMatchObject({ ok: true, saved: true, conflict: false, changed: ['ui.prUrl'] });
    expect(readFileSync(f, 'utf8')).toBe(next + '\n');
    expect(r.backup).toBe(`${f}.bak-page-20261121-102030`);
    expect(readFileSync(r.backup!, 'utf8')).toBe(cur);
  });
  test('fichier changé depuis l’ouverture : 409, rien d’écrit', () => {
    const f = fresh(J({ ui: { prUrl: 'https://example.com/A/' } }));
    const base = openConfig(f).base;
    writeFileSync(f, J({ ui: { prUrl: 'https://example.com/change-a-la-main/' } }));
    const r = saveConfig(f, base, J({ ui: { prUrl: 'https://example.com/B/' } }));
    expect(r).toMatchObject({ saved: false, conflict: true });
    expect(JSON.parse(readFileSync(f, 'utf8')).ui.prUrl).toBe('https://example.com/change-a-la-main/');
  });
  test('clé protégée touchée ou schéma non respecté : refusé, rien d’écrit ni sauvegardé', () => {
    const cur = J({ claudeArgs: '' }); const f = fresh(cur);
    expect(saveConfig(f, textHash(cur), J({ claudeArgs: '--dangerously-skip-permissions' }))).toMatchObject({ saved: false, protectedChanged: ['claudeArgs'] });
    expect(saveConfig(f, textHash(cur), J({ claudeArgs: '', ui: { language: 'de' } }))).toMatchObject({ saved: false });
    expect(readFileSync(f, 'utf8')).toBe(cur);
    expect(readdirSync(join(f, '..')).filter((x) => x.includes('.bak-page-'))).toEqual([]);
  });
  test('fichier absent : créé, sans sauvegarde', () => {
    const f = fresh(null);
    const o = openConfig(f);
    expect(o.exists).toBe(false);
    const r = saveConfig(f, o.base, J({ ui: { prUrl: 'https://example.com/T/' } }));
    expect(r).toMatchObject({ saved: true, backup: null });
    expect(existsSync(f)).toBe(true);
  });
  test(`garde les ${KEEP_BACKUPS} sauvegardes les plus récentes`, () => {
    let cur = J({ ui: { prUrl: 'https://example.com/v0/' } }); const f = fresh(cur);
    for (let i = 1; i <= KEEP_BACKUPS + 3; i++) {
      const next = J({ ui: { prUrl: `https://example.com/v${i}/` } });
      expect(saveConfig(f, textHash(cur), next, new Date(Date.UTC(2026, 10, 21, 10, 0, i))).saved).toBe(true);
      cur = next + '\n';
    }
    const baks = readdirSync(join(f, '..')).filter((x) => x.includes('.bak-page-')).sort();
    expect(baks).toHaveLength(KEEP_BACKUPS);
    expect(baks[0]).toBe('config.json.bak-page-20261121-100004');
  });
});

describe('dossiers de « Nouvelle session » : seule la liste est réécrite (withFolders, jsonValueSpan)', () => {
  test('liste présente : remplacée à son indentation, le reste du texte gardé octet pour octet', () => {
    const t = '{\n  "ui": { "prUrl": "https://example.com/A/" },\n  "newSession": {\n    "folders": ["C:\\\\a"],\n    "starters": []\n  },\n  "autoClose": { "afterMinutes": 30 }\n}';
    expect(withFolders(t, ['C:\\a', 'C:\\b'])).toBe('{\n  "ui": { "prUrl": "https://example.com/A/" },\n  "newSession": {\n    "folders": [\n      "C:\\\\a",\n      "C:\\\\b"\n    ],\n    "starters": []\n  },\n  "autoClose": { "afterMinutes": 30 }\n}');
    expect(withFolders(t, [])).toContain('"folders": [],');
  });
  test('liste absente : ajoutée dans newSession, ou newSession créé ; le résultat se relit', () => {
    const a = withFolders('{\n  "newSession": { "starters": [] }\n}', ['C:\\x']);
    expect(JSON.parse(a)).toEqual({ newSession: { folders: ['C:\\x'], starters: [] } });
    const b = withFolders('{\n  "ui": {}\n}\n', ['C:\\x']);
    expect(JSON.parse(b)).toEqual({ newSession: { folders: ['C:\\x'] }, ui: {} });
    expect(JSON.parse(withFolders('{}', ['C:\\x']))).toEqual({ newSession: { folders: ['C:\\x'] } });
    expect(JSON.parse(withFolders('{ "newSession": {} }', ['C:\\x']))).toEqual({ newSession: { folders: ['C:\\x'] } });
  });
  test('une clé « folders » ailleurs, ou dans une chaîne, n’est pas prise pour la liste', () => {
    const t = J({ note: '"newSession": { "folders": [] }', newSession: { accounts: [{ account: 'moi@example.com', folders: ['C:\\y'] }], folders: ['C:\\a'] } });
    expect(JSON.parse(withFolders(t, ['C:\\b']))).toEqual({ note: '"newSession": { "folders": [] }', newSession: { accounts: [{ account: 'moi@example.com', folders: ['C:\\y'] }], folders: ['C:\\b'] } });
    const t2 = '{ "a": [1, "]", {"b": 2}] }', sp = jsonValueSpan(t2, ['a'])!; expect(t2.slice(sp[0], sp[1])).toBe('[1, "]", {"b": 2}]');
    expect(jsonValueSpan('{ oops', ['a'])).toBeNull();
  });
});

describe('editFolders', () => {
  const env = { home: root, localAppData: root, temp: root };
  const dirA = join(root, 'depot-a'), dirB = join(root, 'depot-b'); mkdirSync(dirA); mkdirSync(dirB);
  test('ajouter un dossier existant : enregistré avec sauvegarde, le reste du fichier intact', () => {
    const cur = '{\n  "ui": { "prUrl": "https://example.com/A/" },\n  "newSession": { "folders": [] }\n}\n'; const f = fresh(cur);
    const r = editFolders(f, 'add', dirA + '\\', env, new Date('2026-11-21T10:20:30Z'));
    expect(r).toMatchObject({ saved: true, error: null, folders: [{ entry: dirA, path: dirA, missing: false }] });
    expect(readFileSync(r.backup!, 'utf8')).toBe(cur);
    expect(readFileSync(f, 'utf8')).toBe(`{\n  "ui": { "prUrl": "https://example.com/A/" },\n  "newSession": { "folders": [\n    ${JSON.stringify(dirA)}\n  ] }\n}\n`);
  });
  test('refus dits, rien d’écrit : introuvable, relatif, déjà là, guillemet, vide', () => {
    const cur = J({ newSession: { folders: [dirA] } }); const f = fresh(cur);
    expect(editFolders(f, 'add', join(root, 'absent'), env).error).toMatch(/introuvable/);
    expect(editFolders(f, 'add', 'relatif\\x', env).error).toMatch(/absolu/);
    expect(editFolders(f, 'add', dirA.toUpperCase(), env).error).toMatch(/déjà/);
    expect(editFolders(f, 'add', 'C:\\a"b', env).error).toMatch(/« ; »/);
    expect(editFolders(f, 'add', '  ', env).error).toMatch(/vide/);
    expect(editFolders(f, 'remove', dirB, env).error).toMatch(/pas dans la liste/);
    expect(readFileSync(f, 'utf8')).toBe(cur);
    expect(readdirSync(join(f, '..')).filter((x) => x.includes('.bak-page-'))).toEqual([]);
  });
  test('retirer : par l’entrée écrite ou par le chemin qu’elle désigne ; un dossier disparu se retire aussi', () => {
    const f = fresh(J({ newSession: { folders: ['~\\depot-a', dirB, join(root, 'disparu')] } }));
    expect(editFolders(f, 'remove', '~\\depot-a', env)).toMatchObject({ saved: true });
    expect(editFolders(f, 'remove', join(root, 'disparu'), env).folders).toEqual([{ entry: dirB, path: dirB, missing: false }]);
  });
  test('les autres clés protégées ne bougent pas, et le texte qui ne se lit pas est refusé', () => {
    const f = fresh(J({ claudeArgs: '--model opus', newSession: { folders: [] } }));
    expect(editFolders(f, 'add', dirB, env).saved).toBe(true);
    expect(JSON.parse(readFileSync(f, 'utf8'))).toEqual({ claudeArgs: '--model opus', newSession: { folders: [dirB] } });
    expect(editFolders(fresh('{ oops'), 'add', dirB, env).error).toMatch(/illisible/);
  });
});

describe('page : compte rendu (cfgLines)', () => {
  const js = pageSource().replace(/\r\n/g, '\n');
  const m = /\nfunction cfgLines\(r, kind\) \{[\s\S]*?\n\}\n/.exec(js);
  if (!m) throw new Error('cfgLines introuvable dans la page');
  const cfgLines = new Function(`${m[0]}; return cfgLines;`)() as (r: unknown, kind: string) => [string, string][];
  test('refus : clés protégées, puis écarts, puis ce qui a changé', () => {
    expect(cfgLines({ ok: false, error: null, problems: ['ui.qouta : clé inconnue, ignorée'], protectedChanged: ['claudeArgs'], changed: ['claudeArgs', 'ui'] }, 'save')).toEqual([
      ['bad', 'Clés protégées modifiées (à changer dans le fichier) : claudeArgs'],
      ['bad', 'ui.qouta : clé inconnue, ignorée'],
      ['', 'Modifié : claudeArgs, ui'],
    ]);
  });
  test('enregistré : la sauvegarde, puis appliqué ou à redémarrer', () => {
    expect(cfgLines({ ok: true, saved: true, backup: 'C:\\x.bak', restart: [], changed: ['ui.prUrl'], problems: [], protectedChanged: [] }, 'save')).toEqual([
      ['ok', 'Enregistré — version précédente : C:\\x.bak.'], ['ok', 'Appliqué tout de suite.'], ['', 'Modifié : ui.prUrl'],
    ]);
    expect(cfgLines({ ok: true, saved: true, backup: null, restart: ['modules.teams'], changed: ['modules.teams.enabled'], problems: [], protectedChanged: [] }, 'save')[1])
      .toEqual(['warn', 'Au prochain démarrage du serveur : modules.teams']);
  });
  test('conflit et JSON illisible', () => {
    expect(cfgLines({ conflict: true, ok: false, error: null, problems: [], protectedChanged: [], changed: ['ui'] }, 'save')).toHaveLength(1);
    expect(cfgLines({ ok: false, error: 'Unexpected end of JSON input' }, 'check')).toEqual([['bad', 'JSON illisible : Unexpected end of JSON input']]);
    expect(cfgLines(null, 'check')[0]![0]).toBe('bad');
  });
});

describe('page : schémas donnés à l’éditeur (cfgSchemas)', () => {
  const js = pageSource().replace(/\r\n/g, '\n');
  const m = /\nfunction cfgSchemas\(schema, own, text\) \{[\s\S]*?\n\}\n/.exec(js);
  if (!m) throw new Error('cfgSchemas introuvable dans la page');
  const cfgSchemas = new Function(`${m[0]}; return cfgSchemas;`)() as (schema: unknown, own: string, text: string) => { uri: string; fileMatch?: string[]; schema: unknown }[];
  const schema = { type: 'object' }; const own = 'http://localhost:8891/config.schema.json';
  test('le schéma du serveur vaut pour tout texte', () => {
    expect(cfgSchemas(schema, own, '{}')).toEqual([{ uri: own, fileMatch: ['*'], schema }]);
    expect(cfgSchemas(schema, own, `{ "$schema": "${own}" }`)).toHaveLength(1);
  });
  test('« $schema » qui cite une autre adresse : le même schéma sous cette adresse, rien à aller lire', () => {
    expect(cfgSchemas(schema, own, '{ "$schema": "http://localhost:8765/config.schema.json" }')[1]).toEqual({ uri: 'http://localhost:8765/config.schema.json', schema });
  });
  test('texte illisible ou « $schema » qui n’est pas une adresse : le schéma du serveur seul', () => {
    for (const t of ['{ "ui": ', '', '{ "$schema": 3 }', '{ "$schema": "" }', '[]', 'null']) expect(cfgSchemas(schema, own, t), t).toHaveLength(1);
  });
});

describe('page : la configuration est un écran, plus une fenêtre de dialogue', () => {
  const js = pageSource().replace(/\r\n/g, '\n');
  const html =readFileSync(join(PAGE_DIR, 'index.html'), 'utf8');
  test('index.html porte le nœud de l’écran et ses trois onglets, aucun <dialog>', () => {
    expect(html).not.toMatch(/<dialog\b/);
    expect(html).toMatch(/<section id="cfgpage" class="cfgpage" hidden>/);
    for (const t of ['file', 'folders', 'claude']) expect(html, t).toContain(`id="cfgp-${t}"`);
  });
  test('adresse, bouton, palette et retour mènent à l’écran et en sortent', () => {
    expect(js).toContain("if (cfgMode) return { view: 'config', tab: cfgTab };");
    expect(js).toContain("else if (r.view === 'config') openCfg(r.tab);");
    expect(js).toContain("$('cfgbtn').onclick = () => cfgMode ? closeCfg() : openCfg();");
    expect(js).toContain('if (cfgMode) { renderCfg(); return; }');
    expect(js).toContain('else if (cfgMode) closeCfg();');
  });
  test('ouvrir un autre écran ou une session ferme celui-ci', () => {
    for (const f of ['openBoard', 'openMosaic', 'openChats', 'openLauncher', 'openDeploys', 'openWorktrees', 'openHosts', 'openPoints', 'openNew', 'openBc']) expect(js, f).toMatch(new RegExp(`\\nfunction ${f}\\([^)]*\\) \\{[^\\n]*\\n?[^\\n]*cfgMode = false;`));
    expect(js).toMatch(/\n {2}selected = key; lastScreen = null;[^\n]*cfgMode = false;/);
    expect(js).toMatch(/\n {2}findMode = false;[^\n]*cfgMode = false;[^\n]*clearInterval\(wtTimer\);/);   // openReview
  });
  test('hors de l’écran son nœud n’est plus dans le document : rien ne s’y lit par $()', () => {
    const body = /\nconst cfgRoot = [\s\S]*?\nasync function post\(path\) \{/.exec(js);
    if (!body) throw new Error('section de la configuration introuvable dans la page');
    expect(body[0]).not.toMatch(/\$\('cfg/);
  });
  test('un texte modifié et pas enregistré retient le rechargement à chaud de la page', () => {
    expect(js).toMatch(/\nfunction typing\(\) \{[\s\S]*?cfgDirty\(\)[\s\S]*?\n\}\n/);
  });
});

describe('canaux Teams suivis : seule la liste est réécrite (withChannelList, editChannelList)', () => {
  const TEAM = '00000000-0000-4000-8000-000000000001', A = '19:aaaa@thread.v2', B = '19:bbbb@thread.v2';
  const at = new Date('2026-11-21T10:20:30Z');
  const base = '{\n  "modules": {\n    "teams": {\n      "enabled": true,\n      "channels": {\n        "enabled": true,\n        "reply": true,\n        "list": []\n      }\n    }\n  }\n}\n';
  test('suivre un canal : enregistré avec sauvegarde, le reste du fichier intact ; changer son niveau ; le retirer', () => {
    const f = fresh(base);
    const r = editChannelList(f, 'set', { team: TEAM.toUpperCase(), channel: A, level: 'mine' }, at);
    expect(r).toMatchObject({ saved: true, error: null, enabled: true, list: [{ team: TEAM, channel: A, level: 'mine' }] });
    expect(readFileSync(r.backup!, 'utf8')).toBe(base);
    expect(readFileSync(f, 'utf8')).toBe(base.replace('"list": []', `"list": [\n          { "team": "${TEAM}", "channel": "${A}", "level": "mine" }\n        ]`));
    expect(editChannelList(f, 'set', { team: TEAM, channel: B, level: 'all' }, at).list).toHaveLength(2);
    expect(editChannelList(f, 'set', { team: TEAM, channel: A, level: 'all' }, at).list).toEqual([{ team: TEAM, channel: A, level: 'all' }, { team: TEAM, channel: B, level: 'all' }]);
    expect(editChannelList(f, 'remove', { team: TEAM, channel: A }, at)).toMatchObject({ saved: true, list: [{ team: TEAM, channel: B, level: 'all' }] });
    const end = JSON.parse(readFileSync(f, 'utf8'));
    expect(end.modules.teams).toEqual({ enabled: true, channels: { enabled: true, reply: true, list: [{ team: TEAM, channel: B, level: 'all' }] } });
    // Ce que le veilleur en lit est la même liste.
    expect(normChannels(end.modules.teams.channels).list).toEqual(channelEntries(readFileSync(f, 'utf8')).list);
  });
  test('refusé sans rien écrire : canal ou niveau mal formé, déjà suivi à ce niveau, pas suivi, plafond, module absent, fichier illisible', () => {
    const f = fresh(base);
    for (const [op, pick, why] of [
      ['set', { team: 'x', channel: A, level: 'mine' }, /invalide/], ['set', { team: TEAM, channel: '19:x/../y@thread.v2', level: 'mine' }, /invalide/],
      ['set', { team: TEAM, channel: A, level: 'tout' }, /niveau/], ['set', { team: TEAM, channel: A }, /niveau/], ['remove', { team: TEAM, channel: A }, /pas suivi/],
    ] as const) expect(editChannelList(f, op, pick, at)).toMatchObject({ saved: false, error: expect.stringMatching(why), backup: null });
    expect(readFileSync(f, 'utf8')).toBe(base);
    editChannelList(f, 'set', { team: TEAM, channel: A, level: 'mine' }, at);
    expect(editChannelList(f, 'set', { team: TEAM, channel: A, level: 'mine' }, at).error).toMatch(/déjà suivi/);
    expect(MAX_CHANNELS).toBe(CHANNELS_MAX);
    const full = fresh(J({ modules: { teams: { channels: { enabled: true, list: Array.from({ length: MAX_CHANNELS }, (_, i) => ({ team: TEAM, channel: `19:canal${i}@thread.v2`, level: 'mine' })) } } } }));
    expect(editChannelList(full, 'set', { team: TEAM, channel: A, level: 'mine' }, at).error).toMatch(/15 canaux suivis au plus/);
    expect(editChannelList(full, 'set', { team: TEAM, channel: '19:canal3@thread.v2', level: 'all' }, at).saved).toBe(true);   // changer un niveau reste possible
    expect(editChannelList(fresh('{ "modules": {} }'), 'set', { team: TEAM, channel: A, level: 'mine' }, at).error).toMatch(/module « teams » absent/);
    expect(editChannelList(fresh(null), 'set', { team: TEAM, channel: A, level: 'mine' }, at).error).toMatch(/module « teams » absent/);
    expect(editChannelList(fresh('{ oops'), 'set', { team: TEAM, channel: A, level: 'mine' }, at).error).toMatch(/illisible/);
  });
  test('sans réglage « channels » : créé allumé ; sans « list » : ajoutée ; les réglages protégés ne bougent pas', () => {
    const f = fresh('{\n  "modules": {\n    "teams": {\n      "enabled": true\n    }\n  }\n}\n');
    expect(editChannelList(f, 'set', { team: TEAM, channel: A, level: 'all' }, at)).toMatchObject({ saved: true, enabled: true });
    expect(JSON.parse(readFileSync(f, 'utf8')).modules.teams).toEqual({ channels: { enabled: true, list: [{ team: TEAM, channel: A, level: 'all' }] }, enabled: true });
    const open = [{ team: TEAM, channel: A, cwd: 'C:\\travail' }];
    const g = fresh(J({ modules: { teams: { channels: { enabled: false, reply: true, open, openMax: 2 } } } }));
    expect(editChannelList(g, 'set', { team: TEAM, channel: A, level: 'mine' }, at)).toMatchObject({ saved: true, enabled: false });
    expect(JSON.parse(readFileSync(g, 'utf8')).modules.teams.channels).toEqual({ list: [{ team: TEAM, channel: A, level: 'mine' }], enabled: false, reply: true, open, openMax: 2 });
    // Retirer un canal qui ouvre des sessions : sa ligne de « open » reste telle quelle (réglage protégé), le veilleur l'ignore.
    expect(editChannelList(g, 'remove', { team: TEAM, channel: A }, at).saved).toBe(true);
    expect(JSON.parse(readFileSync(g, 'utf8')).modules.teams.channels.open).toEqual(open);
    expect(normChannels(JSON.parse(readFileSync(g, 'utf8')).modules.teams.channels).open).toEqual([]);
    expect(() => withChannelList('{ "modules": { "teams": { "channels": 3 } } }', [])).toThrow(/absent|illisible/);
    expect(channelEntries(null)).toEqual({ enabled: false, list: [] });
    expect(channelEntries(J({ modules: { teams: { channels: { enabled: true, list: [{ team: TEAM, channel: A }, { team: TEAM, channel: A, level: 'all' }, { team: 'x', channel: A }, 'rien'] } } } }))).toEqual({ enabled: true, list: [{ team: TEAM, channel: A, level: 'mine' }] });
  });
});
