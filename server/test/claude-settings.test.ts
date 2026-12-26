// Réglages de Claude Code depuis la page : lecture et écriture du settings.json de l'utilisateur (claude-settings.ts),
// et ce que la page en affiche (ccsShown, app.js). Fichiers jetables : rien du vrai ~/.claude.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { CATALOG, claudeSettingsOf, questionTimeoutOf, readClaudeSettings, setClaudeSetting } from '../src/claude-settings.ts';
import { pageSource } from './page-source.ts';

const root = mkdtempSync(join(tmpdir(), 'sd-ccset-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
let n = 0;
const fresh = (content: string | null): string => {
  const dir = join(root, `p${++n}`); mkdirSync(dir);
  const f = join(dir, 'settings.json'); if (content !== null) writeFileSync(f, content); return f;
};
const J = (v: unknown): string => JSON.stringify(v, null, 2) + '\n';
const item = (text: string | null, id: string) => claudeSettingsOf(text, 'f').items.find((i) => i.id === id)!;
const onDisk = (f: string): Record<string, any> => JSON.parse(readFileSync(f, 'utf8'));

describe('catalogue', () => {
  test('clés uniques, bornes cohérentes, défaut dans les bornes', () => {
    expect(new Set(CATALOG.map((d) => d.key)).size).toBe(CATALOG.length);
    for (const d of CATALOG) {
      if (d.kind === 'int') { expect(typeof d.min, d.key).toBe('number'); expect(d.max! > d.min!, d.key).toBe(true); if (d.def !== null) expect((d.def as number) >= d.min! && (d.def as number) <= d.max!, d.key).toBe(true); }
      if (d.kind === 'enum') expect(d.values!.length, d.key).toBeGreaterThan(1);
      if (d.kind === 'flag') expect(d.key.startsWith('env.'), d.key).toBe(true);
    }
  });
  test('rien qui exécute un programme ou élargit un accès', () => {
    for (const d of CATALOG) expect(d.key).not.toMatch(/hook|permission|mcpServers|apiKeyHelper|statusLine|command/i);
  });
});

describe('lecture', () => {
  test('fichier absent : tout au défaut, sans erreur', () => {
    const v = readClaudeSettings(join(root, 'absent', 'settings.json'));
    expect(v).toMatchObject({ exists: false, error: null });
    expect(v.items.every((i) => !i.set && !i.invalid && i.value === null)).toBe(true);
    expect(item(null, 'cleanupPeriodDays')).toMatchObject({ def: 30, min: 1, unit: 'days', kind: 'int' });
  });
  test('clé de premier niveau et entrée du bloc env, typées', () => {
    const t = J({ cleanupPeriodDays: 90, autoCompactEnabled: false, autoUpdatesChannel: 'stable', env: { BASH_MAX_TIMEOUT_MS: '900000', DISABLE_AUTOUPDATER: '1', AUTRE: 'x' } });
    expect(item(t, 'cleanupPeriodDays')).toMatchObject({ set: true, invalid: false, value: 90 });
    expect(item(t, 'autoCompactEnabled')).toMatchObject({ set: true, value: false });
    expect(item(t, 'autoUpdatesChannel')).toMatchObject({ set: true, value: 'stable' });
    expect(item(t, 'env.BASH_MAX_TIMEOUT_MS')).toMatchObject({ set: true, value: 900000 });
    expect(item(t, 'env.DISABLE_AUTOUPDATER')).toMatchObject({ set: true, value: true });
    expect(item(t, 'idleCompaction')).toMatchObject({ set: false, value: null, def: true });
  });
  test('valeur présente mais pas du type attendu : montrée telle quelle, pas masquée', () => {
    const t = J({ cleanupPeriodDays: 0, promptCacheTtl: '2h', autoMemoryEnabled: 'oui', env: { BASH_DEFAULT_TIMEOUT_MS: 'vite' } });
    expect(item(t, 'cleanupPeriodDays')).toMatchObject({ set: true, invalid: true, value: null, raw: '0' });
    expect(item(t, 'promptCacheTtl')).toMatchObject({ invalid: true, raw: '"2h"' });
    expect(item(t, 'autoMemoryEnabled')).toMatchObject({ invalid: true });
    expect(item(t, 'env.BASH_DEFAULT_TIMEOUT_MS')).toMatchObject({ invalid: true, raw: '"vite"' });
  });
  test('fichier illisible : l’erreur est dite, la liste reste rendue', () => {
    const v = claudeSettingsOf('{ "cleanupPeriodDays": ', 'f');
    expect(v.error).toMatch(/illisible/); expect(v.items.length).toBe(CATALOG.length);
    expect(claudeSettingsOf('[1]', 'f').error).toMatch(/objet/);
  });
});

describe('écriture', () => {
  const others = { permissions: { allow: ['Bash(ls:*)'] }, hooks: { Stop: [{ hooks: [{ type: 'command', command: 'x' }] }] }, env: { AUTRE: 'x' }, model: 'opus' };
  test('une clé de premier niveau : seule elle change, sauvegarde gardée', () => {
    const f = fresh(J(others));
    const r = setClaudeSetting(f, 'cleanupPeriodDays', 90, new Date('2030-01-02T03:04:05Z'));
    expect(r).toMatchObject({ saved: true, error: null });
    expect(onDisk(f)).toEqual({ ...others, cleanupPeriodDays: 90 });
    expect(r.backup).toMatch(/settings\.json\.bak-page-20300102-030405$/);
    expect(JSON.parse(readFileSync(r.backup!, 'utf8'))).toEqual(others);
    expect(r.view.items.find((i) => i.id === 'cleanupPeriodDays')).toMatchObject({ set: true, value: 90 });
  });
  test('une entrée de env : écrite en chaîne, les autres entrées gardées ; interrupteur écrit « 1 »', () => {
    const f = fresh(J(others));
    expect(setClaudeSetting(f, 'env.BASH_MAX_TIMEOUT_MS', 900000).saved).toBe(true);
    expect(setClaudeSetting(f, 'env.DISABLE_AUTOUPDATER', true).saved).toBe(true);
    expect(onDisk(f).env).toEqual({ AUTRE: 'x', BASH_MAX_TIMEOUT_MS: '900000', DISABLE_AUTOUPDATER: '1' });
  });
  test('null retire la clé (retour au défaut) ; un interrupteur à « non » aussi', () => {
    const f = fresh(J({ ...others, cleanupPeriodDays: 90, env: { AUTRE: 'x', DISABLE_AUTOUPDATER: '1' } }));
    expect(setClaudeSetting(f, 'cleanupPeriodDays', null).saved).toBe(true);
    expect(setClaudeSetting(f, 'env.DISABLE_AUTOUPDATER', false).saved).toBe(true);
    expect(onDisk(f)).toEqual(others);
  });
  test('fichier absent : créé avec la seule clé ; mise en forme du fichier gardée (indentation)', () => {
    const f = fresh(null);
    expect(setClaudeSetting(f, 'idleCompaction', false)).toMatchObject({ saved: true, backup: null });
    expect(onDisk(f)).toEqual({ idleCompaction: false });
    const g = fresh('{\n\t"model": "opus"\n}\n');
    setClaudeSetting(g, 'promptCacheTtl', '1h');
    expect(readFileSync(g, 'utf8')).toBe('{\n\t"model": "opus",\n\t"promptCacheTtl": "1h"\n}\n');
  });
  test('refus sans rien écrire : hors catalogue, hors type, hors bornes, rien à changer, fichier illisible', () => {
    const f = fresh(J(others)), before = readFileSync(f, 'utf8');
    for (const [id, v] of [['hooks', {}], ['permissions', null], ['model', 'x'], ['env.AUTRE', 'y'], ['cleanupPeriodDays', 0], ['cleanupPeriodDays', 1.5], ['cleanupPeriodDays', '30'],
      ['autoCompactEnabled', 'true'], ['autoUpdatesChannel', 'beta'], ['env.CLAUDE_AUTOCOMPACT_PCT_OVERRIDE', 101], ['cleanupPeriodDays', null], [42, 1]] as [unknown, unknown][]) {
      const r = setClaudeSetting(f, id, v);
      expect(r.saved, String(id)).toBe(false); expect(r.error, String(id)).toBeTruthy();
    }
    expect(readFileSync(f, 'utf8')).toBe(before);
    expect(readdirSync(join(f, '..'))).toEqual(['settings.json']);
    const bad = fresh('{ pas du json');
    expect(setClaudeSetting(bad, 'cleanupPeriodDays', 90)).toMatchObject({ saved: false });
    expect(readFileSync(bad, 'utf8')).toBe('{ pas du json');
    const env = fresh(J({ env: 'x' }));
    expect(setClaudeSetting(env, 'env.MCP_TIMEOUT', 60000).error).toMatch(/env/);
  });
});

describe('page : ce qui s’applique (ccsShown)', () => {
  const m = /\nfunction ccsShown\(it\) \{[\s\S]*?\n\}\n/.exec(pageSource().replace(/\r\n/g, '\n'));
  if (!m) throw new Error('ccsShown introuvable dans la page');
  const ccsShown = new Function(`${m[0]}; return ccsShown;`)() as (it: unknown) => { text: string; cls: string };
  test('au défaut, réglé, non reconnu, défaut non documenté', () => {
    expect(ccsShown({ set: false, def: 30, unit: 'days' })).toEqual({ text: 'défaut : 30 j', cls: '' });
    expect(ccsShown({ set: true, value: 90, def: 30, unit: 'days' })).toEqual({ text: 'réglé : 90 j — défaut : 30 j', cls: 'set' });
    expect(ccsShown({ set: true, value: 900000, def: 600000, unit: 'ms' }).text).toBe('réglé : 900000 ms (15 min) — défaut : 600000 ms (10 min)');
    expect(ccsShown({ set: true, value: false, def: true }).text).toBe('réglé : non — défaut : oui');
    expect(ccsShown({ set: true, value: '1h', def: null }).text).toBe('réglé : 1h — défaut non documenté');
    expect(ccsShown({ set: true, invalid: true, raw: '"2h"', value: null, def: null })).toEqual({ text: 'valeur du fichier non reconnue : "2h" — défaut non documenté', cls: 'bad' });
    expect(ccsShown({ set: false, def: null, unit: 'tokens' }).text).toBe('défaut non documenté');
  });
});

describe('réessais sans surveillance', () => {
  const env = (o: Record<string, string>): string => JSON.stringify({ env: o });
  test('l’interrupteur et ses quatre délais sont au catalogue, sans défaut inventé', () => {
    expect(item(env({ CLAUDE_CODE_RETRY_WATCHDOG: '1' }), 'env.CLAUDE_CODE_RETRY_WATCHDOG').value).toBe(true);
    const waits = CATALOG.filter((d) => d.key.startsWith('env.CLAUDE_CODE_RETRY_WATCHDOG_'));
    expect(waits.map((d) => d.key.slice(31))).toEqual(['MAX_WAIT_MS', 'MAX_USAGE_LIMIT_WAIT_MS', 'MAX_SUBAGENT_MODEL_LIMIT_WAIT_MS', 'USAGE_LIMIT_RECHECK_MS']);
    for (const d of waits) expect(d.def, d.key).toBeNull();
  });
  test('la revérification refuse une valeur hors de l’intervalle documenté', () => {
    const id = 'env.CLAUDE_CODE_RETRY_WATCHDOG_USAGE_LIMIT_RECHECK_MS';
    expect(item(env({ CLAUDE_CODE_RETRY_WATCHDOG_USAGE_LIMIT_RECHECK_MS: '60000' }), id).value).toBe(60000);
    expect(item(env({ CLAUDE_CODE_RETRY_WATCHDOG_USAGE_LIMIT_RECHECK_MS: '59999' }), id).invalid).toBe(true);
    expect(item(env({ CLAUDE_CODE_RETRY_WATCHDOG_USAGE_LIMIT_RECHECK_MS: '10800001' }), id).invalid).toBe(true);
  });
});

describe('sous-agents', () => {
  const env = (o: Record<string, string>): string => JSON.stringify({ env: o });
  test('l’effort est un choix dans la liste documentée, sans défaut inventé', () => {
    const id = 'env.CLAUDE_CODE_SUBAGENT_EFFORT';
    expect(item(env({ CLAUDE_CODE_SUBAGENT_EFFORT: 'xhigh' }), id).value).toBe('xhigh');
    expect(item(env({ CLAUDE_CODE_SUBAGENT_EFFORT: 'extreme' }), id).invalid).toBe(true);
    expect(item(null, id).def).toBeNull();
  });
  test('les résumés d’avancement se coupent par un interrupteur', () => {
    expect(item(env({ CLAUDE_CODE_DISABLE_AGENT_PROGRESS_SUMMARIES: '1' }), 'env.CLAUDE_CODE_DISABLE_AGENT_PROGRESS_SUMMARIES').value).toBe(true);
  });
});

describe('délai des questions sans réponse', () => {
  test('valeurs connues en millisecondes ; absent, « never », inconnu ou illisible : jamais', () => {
    expect(questionTimeoutOf(J({ askUserQuestionTimeout: '60s' }))).toBe(60_000);
    expect(questionTimeoutOf(J({ askUserQuestionTimeout: '10m' }))).toBe(600_000);
    for (const t of [null, '', '{', '[]', J({}), J({ askUserQuestionTimeout: 'never' }), J({ askUserQuestionTimeout: '2h' }), J({ askUserQuestionTimeout: 5 })]) expect(questionTimeoutOf(t)).toBeNull();
  });
  test('s’écrit depuis la page', () => {
    const f = fresh(J({ model: 'opus' }));
    expect(setClaudeSetting(f, 'askUserQuestionTimeout', '10m')).toMatchObject({ saved: true, error: null });
    expect(onDisk(f)).toEqual({ model: 'opus', askUserQuestionTimeout: '10m' });
    expect(setClaudeSetting(f, 'askUserQuestionTimeout', '2h').saved).toBe(false);
  });
});
