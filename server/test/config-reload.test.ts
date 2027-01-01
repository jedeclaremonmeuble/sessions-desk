// Rechargement à chaud de config.json (config.ts : applySettings, reloadConfig, watchConfig).
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { parseArgs, reloadConfig, watchConfig } from '../src/config.ts';

const root = mkdtempSync(join(tmpdir(), 'sd-reload-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
let n = 0;
/** Un fichier de configuration neuf, et le serveur (Config) qui l'a lu au démarrage. */
function boot(content: unknown, extra: string[] = []) {
  const file = join(root, `config-${++n}.json`);
  writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
  const env = { USERPROFILE: join(root, 'home'), LOCALAPPDATA: join(root, 'lad'), TEMP: join(root, 'tmp') } as NodeJS.ProcessEnv;
  const cfg = parseArgs(['--port', '18999', '--config', file, '--tailscale', '', ...extra], env);
  const write = (c: unknown): void => writeFileSync(file, typeof c === 'string' ? c : JSON.stringify(c));
  return { cfg, file, write };
}

describe('reloadConfig', () => {
  test('module « prompts » : allumé, changé puis éteint sans redémarrage', () => {
    const { cfg, write } = boot({});
    expect(cfg.modules.prompts).toBeNull();
    write({ modules: { prompts: {} } });
    expect(reloadConfig(cfg)).toBe('config.json relu');
    expect(cfg.modules.prompts?.recipes.map((r) => r.id)).toEqual(['teams-message']);
    expect(cfg.configRestart).toEqual([]);
    write({ modules: { prompts: { model: 'sonnet', recipes: [{ id: 'reformuler', label: 'Reformuler', instruction: 'Reformule ce texte.' }] } } });
    reloadConfig(cfg);
    expect(cfg.modules.prompts).toMatchObject({ model: 'sonnet' });
    expect(cfg.modules.prompts?.recipes.map((r) => r.id)).toEqual(['teams-message', 'reformuler']);
    write({ modules: {} });
    reloadConfig(cfg);
    expect(cfg.modules.prompts).toBeNull();
  });
  test('affichage, délais, options de claude, motif des tickets, dossiers : appliqués sans redémarrage', () => {
    const { cfg, write } = boot({ ui: { quota: { warn: 75, alert: 90 } }, delays: { closedDays: 14 }, claudeArgs: '' });
    write({ ui: { quota: { warn: 50, alert: 80 }, models: [{ match: 'opus', cost: 1 }] }, delays: { closedDays: 3, notifyAfterSeconds: 60 }, claudeArgs: '--model sonnet',
      modules: { tickets: { pattern: 'ABC-\\d{4}' } }, newSession: { folders: ['C:\\code\\repo'], starters: [{ label: 'Revue', command: '/code-review' }] } });
    const line = reloadConfig(cfg);
    expect(line).toBe('config.json relu');
    expect(cfg.ui.quota).toEqual({ warn: 50, alert: 80 });
    expect(cfg.ui.models.map((m) => m.match)).toEqual(['opus']);
    expect(cfg.closedDays).toBe(3);
    expect(cfg.notifyAfterSeconds).toBe(60);
    expect(cfg.notifyDoneAfterMinutes).toBe(3);   // absent : la valeur par défaut
    expect(cfg.claudeArgs).toBe('--model sonnet');
    expect(cfg.modules.tickets).toEqual({ pattern: 'ABC-\\d{4}', ref: 'ABC-{id}', url: '', label: '', lookup: [], done: [] });
    expect(cfg.newFolders).toEqual(['C:\\code\\repo']);
    expect(cfg.newStarters).toEqual([{ label: 'Revue', command: '/code-review', hint: '' }]);
    expect(cfg.configRestart).toEqual([]);
  });
  test('module aidlc : allumé puis éteint sans redémarrage', () => {
    const { cfg, write } = boot({});
    expect(cfg.modules.aidlc).toBeNull();
    write({ modules: { aidlc: { enabled: true } } });
    expect(reloadConfig(cfg)).toBe('config.json relu');
    expect(cfg.modules.aidlc).toEqual({ command: [], everySeconds: 0 }); expect(cfg.configRestart).toEqual([]);
    write({ modules: { aidlc: { command: ['node', 'plan.mjs'] } } }); reloadConfig(cfg);
    expect(cfg.modules.aidlc).toEqual({ command: ['node', 'plan.mjs'], everySeconds: 60 }); expect(cfg.configRestart).toEqual([]);
    write({}); reloadConfig(cfg);
    expect(cfg.modules.aidlc).toBeNull();
  });
  test('module flags : allumé puis éteint sans redémarrage', () => {
    const { cfg, write } = boot({});
    expect(cfg.modules.flags).toBeNull();
    write({ modules: { flags: { command: ['python', 'flags.py'], everyMinutes: 10 } } });
    expect(reloadConfig(cfg)).toBe('config.json relu');
    expect(cfg.modules.flags).toEqual({ command: ['python', 'flags.py'], everyMinutes: 10 }); expect(cfg.configRestart).toEqual([]);
    write({}); reloadConfig(cfg);
    expect(cfg.modules.flags).toBeNull();
  });
  test('module tracking : allumé puis éteint sans redémarrage', () => {
    const { cfg, write } = boot({});
    expect(cfg.modules.tracking).toBeNull();
    write({ modules: { tracking: { command: ['python', 'suivi.py'], everyMinutes: 30 } } });
    expect(reloadConfig(cfg)).toBe('config.json relu');
    expect(cfg.modules.tracking).toEqual({ command: ['python', 'suivi.py'], everyMinutes: 30 }); expect(cfg.configRestart).toEqual([]);
    write({}); reloadConfig(cfg);
    expect(cfg.modules.tracking).toBeNull();
  });
  test('une option de la ligne de commande garde la main', () => {
    const { cfg, write } = boot({ claudeArgs: '--model opus' }, ['--claude-args', '--model haiku', '--closed-days', '7']);
    write({ claudeArgs: '--model sonnet', delays: { closedDays: 30 } });
    reloadConfig(cfg);
    expect(cfg.claudeArgs).toBe('--model haiku');
    expect(cfg.closedDays).toBe(7);
  });
  test('modules, Tailscale et autres postes : signalés « au prochain démarrage », sans être appliqués', () => {
    const { cfg, write } = boot({ modules: { teams: { enabled: false } } });
    write({ modules: { teams: { enabled: true }, quota: { source: 'usage-probe' } }, peers: ['laptop'] });
    const line = reloadConfig(cfg);
    expect(cfg.configRestart).toEqual(['modules.teams', 'modules.quota', 'peers']);
    expect(line).toMatch(/au prochain démarrage : modules\.teams, modules\.quota, peers$/);
    expect(cfg.modules.teams).toBe(false);
    expect(cfg.modules.quota).toBeNull();
    // Revenu à l'état du démarrage : plus rien à signaler.
    write({ modules: { teams: { enabled: false } } });
    reloadConfig(cfg);
    expect(cfg.configRestart).toEqual([]);
  });
  test('allumer le module Notion attend le prochain démarrage ; changer ses bases, non', () => {
    const { cfg, write } = boot({});
    write({ modules: { notion: { enabled: true, bases: [{ id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' }] } } });
    expect(reloadConfig(cfg)).toMatch(/au prochain démarrage : modules\.notion$/);
    expect(cfg.configRestart).toEqual(['modules.notion']); expect(cfg.modules.notion).toBe(false);
    const on = boot({ modules: { notion: { enabled: true } } });
    on.write({ modules: { notion: { enabled: true, bases: [{ id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', tag: 'Tags', tags: ['Site'] }] } } });
    reloadConfig(on.cfg);
    expect(on.cfg.configRestart).toEqual([]);
  });
  test('motifs d’abandon du lanceur : appliqués sans redémarrage, le reste du lanceur attend', () => {
    // Le lanceur s'appuie sur le module « tickets » : sans lui, la relecture le signalerait (moduleWarnings).
    const tickets = { pattern: 'HD-(\\d+)' };
    const { cfg, write } = boot({ modules: { launcher: { root: 'C:\\lanceur', abandonReasons: ['Doublon'] }, tickets } });
    expect(cfg.modules.launcher?.abandonReasons).toEqual(['Doublon']);
    write({ modules: { launcher: { root: 'C:\\lanceur', abandonReasons: ['Doublon', 'Plus d’actualité'] }, tickets } });
    expect(reloadConfig(cfg)).toBe('config.json relu');
    expect(cfg.modules.launcher?.abandonReasons).toEqual(['Doublon', 'Plus d’actualité']);
    expect(cfg.configRestart).toEqual([]);
    write({ modules: { launcher: { root: 'C:\\autre', abandonReasons: [] } } });
    reloadConfig(cfg);
    expect(cfg.configRestart).toEqual(['modules.launcher']);
    expect(cfg.modules.launcher?.root).toBe('C:\\lanceur');
    expect(cfg.modules.launcher?.abandonReasons).toEqual([]);
  });
  test('demandeurs masqués du lanceur : appliqués sans redémarrage', () => {
    const tickets = { pattern: 'HD-(\\d+)' };
    const { cfg, write } = boot({ modules: { launcher: { root: 'C:\\lanceur' }, tickets } });
    expect(cfg.modules.launcher?.hiddenRequesters).toEqual([]);
    write({ modules: { launcher: { root: 'C:\\lanceur', hiddenRequesters: ['MARTIN Camille'] }, tickets } });
    reloadConfig(cfg);
    expect(cfg.modules.launcher?.hiddenRequesters).toEqual(['MARTIN Camille']);
    expect(cfg.configRestart).toEqual([]);
  });
  test('note de reprise du lanceur : appliquée sans redémarrage', () => {
    const { cfg, write } = boot({ modules: { launcher: { root: 'C:\\lanceur' } } });
    expect(cfg.modules.launcher?.takeoverNote).toBe('');
    write({ modules: { launcher: { root: 'C:\\lanceur', takeoverNote: 'Rends compte sur HD-{hd}.' } } });
    reloadConfig(cfg);
    expect(cfg.modules.launcher?.takeoverNote).toBe('Rends compte sur HD-{hd}.');
    expect(cfg.configRestart).toEqual([]);
  });
  test('devenu illisible : on le dit, et les réglages en service restent', () => {
    const { cfg, write } = boot({ ui: { quota: { warn: 60, alert: 70 } }, modules: { tickets: { pattern: 'ABC-\\d{4}' } } });
    write('{ "ui": ');
    const line = reloadConfig(cfg);
    expect(line).toMatch(/^config\.json illisible, réglages précédents gardés/);
    expect(cfg.configError).not.toBeNull();
    expect(cfg.configErrorKept).toBe(true);
    expect(cfg.ui.quota).toEqual({ warn: 60, alert: 70 });
    expect(cfg.modules.tickets).toEqual({ pattern: 'ABC-\\d{4}', ref: 'ABC-{id}', url: '', label: '', lookup: [], done: [] });
    write({ ui: { quota: { warn: 60, alert: 70 } }, modules: { tickets: { pattern: 'ABC-\\d{4}' } } });
    reloadConfig(cfg);
    expect(cfg.configError).toBeNull();
    expect(cfg.configErrorKept).toBe(false);
  });
  test('illisible au démarrage puis corrigé : l’affichage s’applique, les modules attendent le redémarrage', () => {
    const { cfg, write } = boot('{ oops');
    expect(cfg.configError).not.toBeNull();
    expect(cfg.configErrorKept).toBe(false);
    write({ ui: { prUrl: 'https://example.com/Ticket/' }, modules: { teams: { enabled: true } } });
    reloadConfig(cfg);
    expect(cfg.configError).toBeNull();
    expect(cfg.ui.prUrl).toBe('https://example.com/Ticket/');
    expect(cfg.configRestart).toEqual(['modules.teams']);
  });
  test('les écarts au schéma suivent le fichier', () => {
    const { cfg, write } = boot({});
    write({ ui: { qouta: {} } });
    expect(reloadConfig(cfg)).toBe('config.json relu (1 réglage(s) ignoré(s))');
    expect(cfg.configWarnings).toEqual(['ui.qouta : clé inconnue, ignorée']);
  });
});

describe('watchConfig', () => {
  test('relit le fichier quand il change', async () => {
    const { cfg, write } = boot({ ui: { prUrl: 'https://example.com/A/' } });
    const lines: string[] = [];
    const stop = watchConfig(cfg, (l) => lines.push(l), 50);
    try {
      await new Promise((r) => setTimeout(r, 120));
      write({ ui: { prUrl: 'https://example.com/Bb/' } });
      for (let i = 0; i < 60 && !lines.length; i++) await new Promise((r) => setTimeout(r, 50));
      expect(lines).toEqual(['config.json relu']);
      expect(cfg.ui.prUrl).toBe('https://example.com/Bb/');
    } finally { stop(); }
  });
});
