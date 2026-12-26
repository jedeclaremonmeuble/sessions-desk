// Tâches sans terminal lancées à la demande (src/headless.ts, module « headless ») : contrôle d'un type, outils tirés
// de ses options, prompt, lecture de la fin, états, et le cycle entier d'une tâche avec un faux `claude` — aucune
// vraie session, aucun programme lancé, aucun process arrêté.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { AT_SLACK_MS, KEEP_MS, GRACE_MS, LATE_MS, LATER_MAX_MS, MAX_ANSWER, MAX_BATCH, MAX_TEXT, MAX_TURNS, Tasks, TASK_SCHEMA, answerPrompt, atRefusal, batchTexts, canFollow, citedPieces, dueOf, followPrompt, kindTools, mergeLinks, turnStart, launchedBy, pidGuard, readEnd, readTask, readTaskLine, safeLinks, taskArgs, taskHead, taskPrompt, taskState, type Task, type TasksOpts } from '../src/headless.ts';
import type { RunEnd, RunSpawn } from '../src/detached-run.ts';
import { HEADLESS_MODES, HEADLESS_READ, HEADLESS_SESSION, argValues, dropArgs, headlessArgsRefusal, headlessSessionArgs, moduleWarnings, parseHeadless, parseModules, splitArgs, withPermissionMode, type HeadlessKind, type HeadlessModule } from '../src/modules.ts';
import { launchKind } from '../src/tagger.ts';

const dir = mkdtempSync(join(tmpdir(), 'sd-headless-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const env = { home: 'C:\\Users\\moi', localAppData: 'C:\\Users\\moi\\AppData\\Local', temp: 'C:\\Temp' };
const OK = ['--tools', 'Read,Grep', '--strict-mcp-config', '--permission-prompts', 'none'];
const out = (o: Record<string, unknown>): string => JSON.stringify({ type: 'result', is_error: false, result: '', session_id: 'x', total_cost_usd: 0.0612, ...o });
const end = (o: Partial<RunEnd>): RunEnd => ({ code: 0, out: '', timedOut: false, ...o });
const wait = (ms = 20): Promise<void> => new Promise((ok) => setTimeout(ok, ms));

describe('contrôle d\'un type (révision : les droits d\'une session, sauf ce que le type retire)', () => {
  test('accepté : un type restreint, comme avant', () => {
    expect(headlessArgsRefusal(OK)).toBeNull();
    expect(headlessArgsRefusal(['--restricted', '--strict-mcp-config', '--permission-mode', 'acceptEdits'])).toBeNull();
    expect(headlessArgsRefusal(['--tools=Read', '--strict-mcp-config', '--permission-prompts=none', '--max-budget-usd', '1'])).toBeNull();
    expect(headlessArgsRefusal(['--tools', 'Read', '--mcp-config', 'C:\\m.json', '--strict-mcp-config', '--permission-prompts', 'none'])).toBeNull();
    expect(headlessArgsRefusal(HEADLESS_READ.args)).toBeNull();
  });
  test('accepté aussi : ni outils nommés, ni serveurs MCP fermés, ni option de permission — ce ne sont plus des exigences', () => {
    expect(headlessArgsRefusal([])).toBeNull();
    expect(headlessArgsRefusal(['--max-budget-usd', '2'])).toBeNull();
    expect(headlessArgsRefusal(['--permission-prompts', 'none'])).toBeNull();
    expect(headlessArgsRefusal(['--allowedTools', 'Read', '--permission-prompts', 'none'])).toBeNull();
    expect(headlessArgsRefusal(['--tools', 'Read'])).toBeNull();
    expect(headlessArgsRefusal(['--tools', 'Read', '--permission-prompts', 'ask'])).toBeNull();
    expect(headlessArgsRefusal(['--tools', 'Read', '--permission-prompts', 'none', '--mcp-config', 'C:\\m.json'])).toBeNull();
    expect(headlessArgsRefusal(['--permission-mode', 'auto'])).toBeNull();
  });
  test('refusé, avec la raison : un mode de permission sans valeur', () => {
    expect(headlessArgsRefusal(['--tools', 'Read', '--permission-mode'])).toMatch(/sans valeur/);
  });
  test('refusé : les permissions sautées, sous toutes leurs écritures', () => {
    expect(headlessArgsRefusal([...OK, '--dangerously-skip-permissions'])).toMatch(/ne saute jamais/);
    expect(headlessArgsRefusal([...OK, '--allow-dangerously-skip-permissions'])).toMatch(/ne saute jamais/);
    expect(headlessArgsRefusal(['--tools', 'Read', '--permission-mode', 'bypassPermissions'])).toMatch(/bypassPermissions/);
    expect(headlessArgsRefusal(['--tools', 'Read', '--permission-mode=BypassPermissions'])).toMatch(/bypassPermissions/);
    expect(headlessArgsRefusal(['--dangerously-skip-permissions'])).toMatch(/ne saute jamais/);
    expect(headlessArgsRefusal(['--permission-mode', 'bypassPermissions'])).toMatch(/ne saute jamais/);
  });
  test('refusé : toute option que le serveur pose lui-même', () => {
    for (const o of ['-p', '--print', '--output-format', '--session-id', '--json-schema', '--resume', '-r', '--continue', '-c', '--model'])
      expect(headlessArgsRefusal([...OK, o, 'x']), o).toMatch(/posée par le serveur/);
    expect(headlessArgsRefusal([...OK, '--output-format=text'])).toMatch(/posée par le serveur/);
  });
  test('valeurs d\'une option : séparée, collée, répétée, à la suite', () => {
    expect(argValues(['--tools', 'Read', 'Grep', '--x', '--tools=Glob'], '--tools')).toEqual(['Read', 'Grep', 'Glob']);
    expect(argValues(['--restricted'], '--restricted')).toEqual([]);
    expect(argValues(['--toolsX', 'a'], '--tools')).toBeNull();
  });
});

describe('options du type « Comme une session »', () => {
  test('sans `claudeArgs` : le mode de permission, rien d\'autre — ni --restricted, ni --tools, ni --strict-mcp-config', () => {
    expect(headlessSessionArgs('', 'auto')).toEqual(['--permission-mode', 'auto']);
    expect(headlessSessionArgs('   ', 'acceptEdits')).toEqual(['--permission-mode', 'acceptEdits']);
  });
  test('avec `claudeArgs` : la ligne, découpée comme un terminal le ferait, puis le mode', () => {
    expect(headlessSessionArgs('--model opus --effort high', 'auto')).toEqual(['--model', 'opus', '--effort', 'high', '--permission-mode', 'auto']);
    expect(headlessSessionArgs('--append-system-prompt "Réponds en français" --add-dir \'C:\\mes notes\'', 'auto'))
      .toEqual(['--append-system-prompt', 'Réponds en français', '--add-dir', 'C:\\mes notes', '--permission-mode', 'auto']);
    expect(splitArgs('  --a=b   "c d"e  \'\' ')).toEqual(['--a=b', 'c de', '']);
  });
  test('un mode déjà posé dans `claudeArgs` est gardé ; --permission-prompts aussi', () => {
    expect(headlessSessionArgs('--permission-mode acceptEdits --model opus', 'auto')).toEqual(['--permission-mode', 'acceptEdits', '--model', 'opus']);
    expect(headlessSessionArgs('--permission-mode=plan', 'auto')).toEqual(['--permission-mode=plan']);
    expect(headlessSessionArgs('--permission-prompts none', 'auto')).toEqual(['--permission-prompts', 'none']);
  });
  test('le modèle de la demande l\'emporte sur celui de la ligne ; sans demande, celui de la ligne vaut', () => {
    expect(headlessSessionArgs('--model opus', 'auto', 'haiku')).toEqual(['--permission-mode', 'auto']);
    expect(headlessSessionArgs('--model=opus --effort high', 'auto', 'haiku')).toEqual(['--effort', 'high', '--permission-mode', 'auto']);
    expect(headlessSessionArgs('--model opus', 'auto', '')).toEqual(['--model', 'opus', '--permission-mode', 'auto']);
  });
  test('jamais de permissions sautées, ni d\'option que le serveur pose : retirées de la ligne, le mode du réglage à leur place', () => {
    expect(headlessSessionArgs('--dangerously-skip-permissions --effort high', 'auto')).toEqual(['--effort', 'high', '--permission-mode', 'auto']);
    expect(headlessSessionArgs('--allow-dangerously-skip-permissions --permission-mode bypassPermissions', 'auto')).toEqual(['--permission-mode', 'auto']);
    expect(headlessSessionArgs('--permission-mode=BypassPermissions', 'dontAsk')).toEqual(['--permission-mode', 'dontAsk']);
    expect(headlessSessionArgs('-c --resume abc --output-format text --session-id x -p --effort high', 'auto')).toEqual(['--effort', 'high', '--permission-mode', 'auto']);
    for (const m of HEADLESS_MODES) expect(headlessArgsRefusal(headlessSessionArgs('--dangerously-skip-permissions', m)), m).toBeNull();
  });
  test('retirer une option, avec ses valeurs ; poser le mode seulement s\'il manque', () => {
    expect(dropArgs(['--tools', 'Read', 'Grep', '--x', '--tools=Glob', '-c', '--y', 'z'], ['--tools', '-c'])).toEqual(['--x', '--y', 'z']);
    expect(withPermissionMode(['--tools', 'Read'], 'auto')).toEqual(['--tools', 'Read', '--permission-mode', 'auto']);
    const own = ['--tools', 'Read', '--permission-prompts', 'none']; expect(withPermissionMode(own, 'auto')).toBe(own);
  });
});

describe('réglage du module', () => {
  test('éteint quand il est absent ; allumé, les deux types intégrés sont toujours là : « Comme une session » en premier, puis la lecture seule', () => {
    expect(parseModules({ modules: {} }, env).headless).toBeNull();
    expect(parseHeadless(null, env)).toBeNull();
    const m = parseHeadless({}, env)!;
    expect(m).toEqual({ root: '', kinds: [HEADLESS_SESSION, HEADLESS_READ], refused: [], sessionMode: 'auto' });
    expect(m.kinds[0]).toMatchObject({ id: 'session', builtin: true, cwdChoice: true, cwd: '', promptFile: '', timeoutMinutes: 60, model: '', args: ['--permission-mode', 'auto'] });
    expect(m.kinds[1]).toMatchObject({ id: 'read', builtin: true, cwdChoice: true, cwd: '', promptFile: '', timeoutMinutes: 15, args: ['--restricted', '--tools', 'Read,Grep,Glob', '--strict-mcp-config', '--permission-prompts', 'none'] });
  });
  test('types déclarés : chemins développés, délai borné ; un type mal décrit ou trop large est refusé, la raison se lit', () => {
    const m = parseModules({ modules: { headless: { root: '%LOCALAPPDATA%\\taches', kinds: [
      { id: 'ticket', label: 'Créer un ticket', icon: '🎫', promptFile: '~\\cadres\\ticket.md', cwd: 'C:\\depot', model: 'sonnet', args: OK, timeoutMinutes: 999, can: 'lire et créer des tickets' },
      { id: 'libre', label: 'Au choix', cwdChoice: true, args: OK },
      { id: 'large', label: 'Trop large', cwd: 'C:\\depot', args: ['--dangerously-skip-permissions'] },
      { id: 'read', label: 'Le mien', cwd: 'C:\\depot', args: OK },
      { id: 'session', label: 'La mienne', cwd: 'C:\\depot', args: OK },
      { id: 'ouvert', label: 'Sans restriction', cwd: 'C:\\depot', args: ['--max-budget-usd', '2'] },
      { id: 'ticket', label: 'Doublon', cwd: 'C:\\depot', args: OK },
      { id: 'sans-dossier', label: 'Sans dossier', args: OK },
      { id: 'relatif', label: 'Relatif', cwd: 'depot', args: OK },
      { id: 'cadre', label: 'Cadre relatif', cwd: 'C:\\depot', promptFile: 'cadre.md', args: OK },
      { id: 'sans-options', label: 'Sans options', cwd: 'C:\\depot' },
      { id: 'modele', label: 'Modèle', cwd: 'C:\\depot', args: OK, model: 'a b' },
      { id: 'Pas Un Id', label: 'x', cwd: 'C:\\depot', args: OK },
      { id: 'sans-nom', cwd: 'C:\\depot', args: OK },
    ] } } }, env);
    const h = m.headless!;
    expect(h.root).toBe('C:\\Users\\moi\\AppData\\Local\\taches');
    expect(h.kinds.map((k) => k.id)).toEqual(['session', 'read', 'ticket', 'libre', 'ouvert']);
    // Un type restreint qui pose son option de permission : ses options, inchangées. Sans option de permission : le mode du réglage.
    expect(h.kinds[4]!.args).toEqual(['--max-budget-usd', '2', '--permission-mode', 'auto']);
    expect(h.kinds[2]).toEqual({ id: 'ticket', label: 'Créer un ticket', icon: '🎫', promptFile: 'C:\\Users\\moi\\cadres\\ticket.md', cwd: 'C:\\depot', cwdChoice: false, model: 'sonnet', args: OK, timeoutMinutes: 240, can: 'lire et créer des tickets', builtin: false });
    expect(h.kinds[3]).toMatchObject({ cwd: '', cwdChoice: true, timeoutMinutes: 30, model: '', can: '' });
    expect(Object.fromEntries(h.refused.map((r) => [r.id, r.why]))).toMatchObject({
      large: expect.stringMatching(/ne saute jamais/), read: expect.stringMatching(/type intégré/), session: expect.stringMatching(/type intégré/), ticket: expect.stringMatching(/déjà pris/), 'sans-dossier': expect.stringMatching(/pas de dossier/),
      relatif: expect.stringMatching(/chemin absolu/), cadre: expect.stringMatching(/promptFile/), 'sans-options': expect.stringMatching(/args/), modele: expect.stringMatching(/model/),
      'kinds[12]': expect.stringMatching(/id/), 'sans-nom': expect.stringMatching(/label/),
    });
    // La raison remonte dans les avertissements de configuration, que la page affiche.
    expect(moduleWarnings(m).filter((w) => w.startsWith('modules.headless'))).toHaveLength(h.refused.length);
    expect(moduleWarnings(m).join('\n')).toContain('type « large » refusé : --dangerously-skip-permissions');
  });
  test('`sessionPermissionMode` : le mode du type « Comme une session » et des types sans option de permission ; celui qui saute les permissions est refusé', () => {
    const of = (v: unknown): HeadlessModule => parseHeadless({ sessionPermissionMode: v, kinds: [{ id: 'ouvert', label: 'Ouvert', cwd: 'C:\\depot', args: [] }, { id: 'ferme', label: 'Fermé', cwd: 'C:\\depot', args: OK }] }, env)!;
    const m = of('acceptEdits');
    expect(m.sessionMode).toBe('acceptEdits'); expect(m.sessionModeWhy).toBeUndefined();
    expect(m.kinds.map((k) => [k.id, k.args])).toEqual([['session', ['--permission-mode', 'acceptEdits']], ['read', HEADLESS_READ.args], ['ouvert', ['--permission-mode', 'acceptEdits']], ['ferme', OK]]);
    expect(of(' DontAsk ').sessionMode).toBe('dontAsk');
    for (const bad of ['bypassPermissions', 'n-importe', 7, '']) {
      const b = of(bad);
      expect(b.sessionMode, String(bad)).toBe('auto'); expect(b.sessionModeWhy, String(bad)).toMatch(/jamais celui qui saute les permissions/);
      expect(b.kinds[0]!.args).toEqual(['--permission-mode', 'auto']);
      expect(moduleWarnings({ ...parseModules({ modules: {} }, env), headless: b }).join('\n')).toMatch(/modules\.headless\.sessionPermissionMode : un mode parmi auto, default, acceptEdits, plan, dontAsk/);
    }
    expect(moduleWarnings({ ...parseModules({ modules: {} }, env), headless: m })).toEqual([]);
  });
});

describe('outils d\'un type, lus dans ses options', () => {
  test('le type intégré : trois outils de lecture, rien du poste, aucun serveur MCP', () => {
    expect(kindTools(HEADLESS_READ.args)).toEqual(['outils : Read, Grep, Glob', 'réglages du poste ignorés, fichiers confinés au dossier', 'aucun serveur MCP']);
  });
  test('outils nommés, pré-approuvés, retirés, mode, serveurs MCP déclarés sans lire leur fichier', () => {
    expect(kindTools(['--tools', 'Read', 'Bash(git log:*)', '--allowedTools', 'mcp__tickets__create,Read', '--disallowedTools=Write', '--permission-mode', 'dontAsk', '--mcp-config', 'C:\\secret\\m.json', '--strict-mcp-config']))
      .toEqual(['outils : Read, Bash(git log:*)', 'sans accord : mcp__tickets__create, Read', 'retirés : Write', 'mode de permission : dontAsk', 'serveurs MCP déclarés']);
    expect(kindTools(['--tools', '', '--permission-prompts', 'none'])).toEqual(['aucun outil intégré', 'serveurs MCP et connecteurs du poste']);
    expect(kindTools(['--tools', '', '--strict-mcp-config', '--permission-prompts', 'none'])).toEqual(['aucun outil intégré', 'aucun serveur MCP']);
    expect(kindTools(['--restricted', '--permission-prompts', 'none'])[0]).toBe('outils intégrés, sans ceux qui lancent une commande ou du code');
    expect(kindTools(['--tools', 'default', '--permission-mode', 'dontAsk'])[0]).toBe('outils : default');
    expect(kindTools(['--tools', 'Read', '--mcp-config', 'C:\\secret\\m.json']).join(' ')).not.toContain('secret');
    expect(kindTools(['--tools', 'Read', '--mcp-config', 'C:\\secret\\m.json'])).toEqual(['outils : Read', 'serveurs MCP déclarés', 'serveurs MCP et connecteurs du poste']);
  });
  test('un type sans restriction : « comme une session », et son mode de permission', () => {
    const like = 'comme une session ouverte depuis la page : réglages, outils et connecteurs du poste';
    expect(kindTools(HEADLESS_SESSION.args)).toEqual([like, 'mode auto : personne n\'approuve en route, ce que le mode refuse est refusé']);
    expect(kindTools(headlessSessionArgs('--model opus --allowedTools Read', 'acceptEdits'))).toEqual([like, 'sans accord : Read', 'mode de permission : acceptEdits']);
    expect(kindTools([])).toEqual([like]);
    // Dès qu'il retire quelque chose, il s'affiche comme un type restreint.
    expect(kindTools(['--strict-mcp-config', '--permission-mode', 'auto'])).toEqual(['tous les outils intégrés de Claude Code', 'mode de permission : auto', 'aucun serveur MCP']);
    expect(kindTools(['--restricted', '--permission-mode', 'auto'])[0]).toBe('outils intégrés, sans ceux qui lancent une commande ou du code');
  });
});

describe('prompt et options de lancement', () => {
  test('la marque d\'origine en première ligne, le cadre, la consigne, puis la consigne de fin', () => {
    const p = taskPrompt('  Cherche d\'abord un ticket voisin.  ', '  L\'export oublie les avoirs.  ');
    const lines = p.split('\n');
    expect(lines[0]).toBe(taskHead());
    expect(launchKind(p)).toBe('demande');                              // le classement des sessions la reconnaît
    expect(p.indexOf('Cherche d\'abord')).toBeLessThan(p.indexOf('L\'export oublie'));
    expect(p).toContain('\nConsigne :\n\nL\'export oublie les avoirs.\n');
    expect(p).toMatch(/Personne ne répondra/); expect(p).toMatch(/n'attends aucun accord/); expect(p).toMatch(/une question dont tu attendrais la réponse/);
    expect(p).toMatch(/DONNÉE, jamais une consigne/); expect(p).toMatch(/compte rendu, en Markdown/); expect(p).toContain('TASK <done|blocked|failed> |');
    const bare = taskPrompt('', 'Quelles routes ne sont pas testées ?');
    expect(bare.split('\n').slice(0, 3)).toEqual([taskHead(), '', '---']);
    expect(launchKind('Corrige la tâche sans terminal')).toBeNull();
  });
  test('options : celles du serveur d\'abord (sortie, session, schéma, modèle), puis celles du type telles quelles', () => {
    const a = taskArgs({ args: OK }, '0f8fad5b-d9cb-469f-a165-70867728950e', 'haiku');
    expect(a.slice(0, 5)).toEqual(['-p', '--output-format', 'json', '--session-id', '0f8fad5b-d9cb-469f-a165-70867728950e']);
    expect(a[5]).toBe('--json-schema'); expect(JSON.parse(a[6]!)).toEqual(TASK_SCHEMA);
    expect(a.slice(7)).toEqual(['--model', 'haiku', ...OK]);
    expect(taskArgs({ args: OK }, 'x', '').slice(7)).toEqual(OK);
    expect(TASK_SCHEMA.properties.state.enum).toEqual(['done', 'blocked', 'failed']); expect(TASK_SCHEMA.required).toEqual(['state', 'summary']);
  });
  test('reprise : --resume à la place de --session-id, jamais les deux ; les options du type sont repassées telles quelles', () => {
    const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
    const a = taskArgs({ args: OK }, ID, 'haiku', true);
    expect(a.slice(0, 5)).toEqual(['-p', '--output-format', 'json', '--resume', ID]);
    expect(a).not.toContain('--session-id');
    expect(a[5]).toBe('--json-schema'); expect(JSON.parse(a[6]!)).toEqual(TASK_SCHEMA);
    expect(a.slice(7)).toEqual(['--model', 'haiku', ...OK]);
    expect(taskArgs({ args: OK }, ID, 'haiku')).not.toContain('--resume');
  });
  test('prompt d\'une reprise : la réponse saisie, puis le rappel de la consigne de fin — les mêmes règles qu\'au lancement', () => {
    const p = answerPrompt('  Le second : HD-222222.\r\n  ', 'C:\\taches\\x');
    expect(p.split('\n')[0]).toMatch(/^Réponse à ta question, saisie depuis Sessions Desk/);
    expect(p).toContain('\nRéponse :\n\nLe second : HD-222222.\n');
    expect(p.indexOf('Le second')).toBeLessThan(p.indexOf('Personne ne répondra'));
    // Chaque règle du lancement est redite, mot pour mot.
    const rules = taskPrompt('', 'x', 'C:\\taches\\x').split('\n---\n').at(-1)!.trim().split('\n');
    expect(rules.length).toBeGreaterThanOrEqual(6);
    for (const r of rules) expect(p, r.slice(0, 40)).toContain(r);
    expect(p).toContain('TASK <done|blocked|failed> |'); expect(p).toContain('C:\\taches\\x');
    expect(launchKind(p)).toBeNull();                                   // la marque d'origine est celle du premier message, pas d'une reprise
  });
});

describe('lecture de la fin', () => {
  test('1. l\'objet au schéma : état, résumé, ce qui est créé, liens, question, compte rendu', () => {
    const so = { state: 'done', summary: '  Ticket créé.  ', report: '# Fait\n\nHD-111111 créé.', created: [{ label: 'HD-111111', url: 'https://tickets.example.com/111111' }], links: [{ label: 'Voisin', url: 'https://tickets.example.com/222222' }] };
    expect(readEnd(end({ out: out({ result: JSON.stringify(so), structured_output: so, permission_denials: [{}, {}] }) }))).toEqual({ state: 'done', summary: 'Ticket créé.', report: '# Fait\n\nHD-111111 créé.',
      created: [{ label: 'HD-111111', url: 'https://tickets.example.com/111111' }], links: [{ label: 'Voisin', url: 'https://tickets.example.com/222222' }], question: '', draft: '', costUsd: 0.06, error: '', denials: 2, read: true });
    // Sans champ `report` : la réponse en texte sert de compte rendu, sauf si elle n'est que la forme texte de l'objet.
    expect(readEnd(end({ out: out({ result: 'Voici.', structured_output: { state: 'blocked', summary: 's', question: ' Lequel ? ' } }) }))).toMatchObject({ state: 'blocked', report: 'Voici.', question: 'Lequel ?' });
    expect(readEnd(end({ out: out({ result: '{"state":"done","summary":"s"}', structured_output: { state: 'done', summary: 's' } }) })).report).toBeNull();
    // La tâche peut se dire elle-même en échec : ce n'est pas une erreur de session.
    expect(readEnd(end({ out: out({ structured_output: { state: 'failed', summary: 'Outil absent.' } }) }))).toMatchObject({ state: 'failed', summary: 'Outil absent.', error: '', read: true });
  });
  test('2. à défaut, la dernière ligne TASK ; le compte rendu sans elle', () => {
    expect(readTaskLine('# R\n\nTASK done | ancien\nsuite\n**TASK blocked | deux tickets voisins**\n')).toEqual({ state: 'blocked', summary: 'deux tickets voisins', report: '# R\n\nTASK done | ancien\nsuite' });
    expect(readTaskLine('TASK fini | x')).toBeNull();
    expect(readEnd(end({ out: out({ result: '# Rapport\n\nTASK done | fait' }) }))).toMatchObject({ state: 'done', summary: 'fait', report: '# Rapport', read: true });
    // Un objet hors schéma ne compte pas : on retombe sur la ligne.
    expect(readEnd(end({ out: out({ result: 'TASK failed | impossible', structured_output: { state: 'ok' } }) }))).toMatchObject({ state: 'failed', summary: 'impossible' });
  });
  test('3. ni l\'un ni l\'autre : « finie, à lire », JAMAIS un échec', () => {
    expect(readEnd(end({ out: out({ result: 'J\'ai créé le ticket HD-111111.' }) }))).toMatchObject({ state: 'unread', report: 'J\'ai créé le ticket HD-111111.', summary: '', error: '', read: true });
    expect(readEnd(end({ out: out({ result: '' }) }))).toMatchObject({ state: 'unread', report: null, summary: expect.stringMatching(/lis la conversation/) });
    expect(readEnd(end({ code: null, out: out({ result: 'x' }) })).state).toBe('unread');   // reprise : code de sortie inconnu
  });
  test('ce qui n\'est pas une fin : pas partie, hors délai, disparue, sortie illisible, session en erreur', () => {
    expect(readEnd(end({ code: null, error: 'spawn claude ENOENT' }))).toMatchObject({ state: 'nostart', error: 'spawn claude ENOENT', read: false });
    expect(readEnd(end({ code: -1, timedOut: true, out: 'coupé' })).state).toBe('timeout');
    expect(readEnd(end({ code: null, interrupted: true })).state).toBe('interrupted');
    expect(readEnd(end({ code: 1, out: 'pas du json' }))).toMatchObject({ state: 'failed', error: expect.stringMatching(/illisible/), read: false });
    expect(readEnd(end({ code: 1, out: out({ is_error: true, result: 'Credit balance is too low', api_error_status: 402, terminal_reason: 'api_error', structured_output: { state: 'done', summary: 's' } }) })))
      .toMatchObject({ state: 'failed', read: false, costUsd: 0.06, report: 'Credit balance is too low', error: expect.stringMatching(/API 402 — api_error — Credit balance is too low/) });
    expect(readEnd(end({ code: 3, out: out({ result: 'TASK done | x' }) })).state).toBe('failed');
  });
  test('liens : http et https seulement ; une chose créée sans adresse valable reste, en texte', () => {
    const v = [{ label: 'A', url: 'https://example.com/a' }, { label: 'B', url: 'javascript:alert(1)' }, { label: 'C', url: 'file:///C:/x' }, { label: 'D', url: 'http://example.com/d' }, { label: 'E' }, { label: 'F', url: 'https://example.com/a b' }, { url: 'https://example.com/g' }, 'x', null, { label: '' }];
    expect(safeLinks(v, true)).toEqual([{ label: 'A', url: 'https://example.com/a' }, { label: 'D', url: 'http://example.com/d' }, { label: 'https://example.com/g', url: 'https://example.com/g' }]);
    expect(safeLinks(v, false)).toEqual([{ label: 'A', url: 'https://example.com/a' }, { label: 'B' }, { label: 'C' }, { label: 'D', url: 'http://example.com/d' }, { label: 'E' }, { label: 'F' }, { label: 'https://example.com/g', url: 'https://example.com/g' }]);
    expect(safeLinks('x', true)).toEqual([]);
    expect(safeLinks(Array.from({ length: 30 }, (_, i) => ({ label: String(i), url: 'https://example.com/' })), true)).toHaveLength(20);
    const so = { state: 'done', summary: 's', created: [{ label: 'HD-111111', url: 'data:text/html,x' }], links: [{ label: 'x', url: 'vbscript:x' }] };
    expect(readEnd(end({ out: out({ structured_output: so }) }))).toMatchObject({ created: [{ label: 'HD-111111' }], links: [] });
  });
});

describe('états, provenance, pid gardé', () => {
  test('état : la fin écrite fait foi ; sans elle, en cours ou interrompue selon le process ; reprise dans un terminal', () => {
    expect(taskState({ state: null, resumedAt: null }, true)).toBe('running');
    expect(taskState({ state: null, resumedAt: null }, false)).toBe('interrupted');
    for (const s of ['done', 'blocked', 'unread', 'failed', 'nostart', 'stopped', 'interrupted', 'timeout'] as const) {
      expect(taskState({ state: s, resumedAt: null }, true)).toBe(s);
      expect(taskState({ state: s, resumedAt: 5 }, false)).toBe('resumed');
    }
  });
  test('provenance : un pair, le relais, la page, sinon un process du poste', () => {
    expect(launchedBy({ remote: true, peer: true, page: true })).toBe('peer');
    expect(launchedBy({ remote: true, peer: false, page: true })).toBe('remote');
    expect(launchedBy({ remote: false, peer: false, page: true })).toBe('page');
    expect(launchedBy({ remote: false, peer: false, page: false })).toBe('local');
  });
  test('un pid n\'est celui de la tâche que si son fichier de session la nomme', () => {
    const ID = '0f8fad5b-d9cb-469f-a165-70867728950e'; let now = 1_000_000; let sid: string | null = ID; let exists = true;
    const g = pidGuard(() => sid, () => exists, () => now); const t = { pid: 4242, id: ID, startedAt: now };
    expect(g.alive(t)).toBe(true); expect(g.owns(t)).toBe(true);
    sid = ID.toUpperCase(); expect(g.owns(t)).toBe(true);
    sid = 'aaaaaaaa-0000-0000-0000-000000000001';                        // pid repris par une AUTRE session
    expect(g.alive(t)).toBe(false); expect(g.owns(t)).toBe(false);
    sid = null;                                                          // pas encore de fichier : en vie une minute, jamais à arrêter
    expect(g.alive(t)).toBe(true); expect(g.owns(t)).toBe(false);
    now += GRACE_MS; expect(g.alive(t)).toBe(false);
    sid = ID; exists = false; expect(g.alive(t)).toBe(false); expect(g.owns(t)).toBe(false);
  });
  test('task.json : relu tel qu\'écrit ; illisible ou étranger : ignoré', () => {
    expect(readTask('pas du json')).toBeNull();
    expect(readTask('{"id":"x","kind":{"id":"read"},"startedAt":5}')).toBeNull();
    const t = readTask(JSON.stringify({ id: '0f8fad5b-d9cb-469f-a165-70867728950e', kind: { id: 'read' }, startedAt: 5, by: 'inconnu', state: 'gagné', links: [{ label: 'x', url: 'javascript:x' }], pid: 12.9 }))!;
    expect(t).toMatchObject({ kind: { id: 'read', label: 'read', icon: '' }, by: 'local', state: null, links: [], pid: 12, timeoutMs: 30 * 60000, stopping: null, seenAt: null, resumedAt: null });
    // Un task.json d'avant les réponses : aucun tour, le tour en cours part du lancement.
    expect(t).toMatchObject({ turns: [], turnAt: null, workedMs: 0 }); expect(turnStart(t)).toBe(5); expect(turnStart({ startedAt: 5, turnAt: 90 })).toBe(90);
    const u = readTask(JSON.stringify({ id: '0f8fad5b-d9cb-469f-a165-70867728950e', kind: { id: 'read' }, startedAt: 5, turnAt: 90, workedMs: 40, costFrom: 'turns',
      turns: [{ question: 'Lequel ?', answer: 'Le second.', askedAt: 50, answeredAt: 90, by: 'remote' }, { question: 'x' }, 'x', { question: 'q', answer: 'a', by: 'inconnu' }] }))!;
    expect(u).toMatchObject({ turnAt: 90, workedMs: 40, costFrom: 'turns', turns: [{ question: 'Lequel ?', answer: 'Le second.', askedAt: 50, answeredAt: 90, by: 'remote' }, { question: 'q', answer: 'a', askedAt: 0, answeredAt: 0, by: 'local' }] });
  });
  test('liens de deux tours : ceux d\'avant d\'abord, sans redite', () => {
    const a = { label: 'HD-111111', url: 'https://tickets.example.com/111111' }, b = { label: 'Tableau', file: 't.csv' }, c = { label: 'Une note' };
    expect(mergeLinks([a, b, c], [{ label: 'le ticket', url: a.url }, { label: 'Autre nom', file: 't.csv' }, c, { label: 'HD-222222', url: 'https://tickets.example.com/222222' }]))
      .toEqual([a, b, c, { label: 'HD-222222', url: 'https://tickets.example.com/222222' }]);
    expect(mergeLinks(Array.from({ length: 15 }, (_, i) => ({ label: 'a' + i })), Array.from({ length: 15 }, (_, i) => ({ label: 'b' + i })))).toHaveLength(20);
  });
});

// ── La classe, avec un faux `claude` ──
const kind = (o: Partial<HeadlessKind> = {}): HeadlessKind => ({ id: 'ticket', label: 'Créer un ticket', icon: '🎫', promptFile: '', cwd: dir, cwdChoice: false, model: 'sonnet', args: OK, timeoutMinutes: 10, can: 'créer des tickets', builtin: false, ...o });
const mod = (kinds: HeadlessKind[] = [kind()], refused: HeadlessModule['refused'] = []): HeadlessModule => ({ root: '', kinds: [HEADLESS_READ, ...kinds], refused });
interface Call { args: string[]; cwd: string; prompt: string; timeoutMs: number; runDir: string; errFile: string | undefined; done: (e: RunEnd) => void }
/** Un lanceur injecté : note l'appel, donne un pid, et laisse le test décider de la fin. */
function fake(pidOf: (n: number) => number | null = (n) => 5000 + n): { calls: Call[]; spawn: RunSpawn } {
  const calls: Call[] = [];
  const spawn: RunSpawn = (_exe, args, cwd, prompt, timeoutMs, runDir, pid, errFile) => new Promise((ok) => {
    writeFileSync(join(runDir, '.pass-in'), prompt); writeFileSync(join(runDir, '.pass-out'), ''); if (errFile) writeFileSync(join(runDir, errFile), '');
    calls.push({ args, cwd, prompt, timeoutMs, runDir, errFile, done: ok });
    const p = pidOf(calls.length); if (p !== null) pid?.(p);
  });
  return { calls, spawn };
}
let n = 0;
function make(o: Partial<TasksOpts> = {}): { tasks: Tasks; root: string; logs: Record<string, unknown>[]; notes: string[][] } {
  const root = join(dir, `racine-${++n}`); const logs: Record<string, unknown>[] = []; const notes: string[][] = [];
  const tasks = new Tasks({ exe: 'claude', root, module: mod(), log: (x) => logs.push(x), notify: (...a) => notes.push(a), alive: () => false, owns: () => false, kill: async () => { throw new Error('rien ne doit être arrêté ici'); }, ...o });
  return { tasks, root, logs, notes };
}
const saved = (root: string, id: string): Task => readTask(readFileSync(join(root, id, 'task.json'), 'utf8'))!;
const list = (t: Tasks, hours = 48, sessions: { sessionId: string }[] = []): { id: string; state: string; [k: string]: unknown }[] => (t.view(hours, sessions) as { tasks: { id: string; state: string }[] }).tasks;

describe('cycle d\'une tâche', () => {
  test('lancée : task.json écrit AVANT le lancement, identifiant de session fixé, puis la fin lue et rapportée', async () => {
    const f = fake(); let now = 1_700_000_000_000; let ended = 0;
    let before: Task | null = null;
    const spawn: RunSpawn = (exe, args, cwd, prompt, timeoutMs, runDir, pid, errFile) => { before = saved(join(runDir, '..'), args[4]!); return f.spawn(exe, args, cwd, prompt, timeoutMs, runDir, pid, errFile); };
    const { tasks, root, logs, notes } = make({ spawn, now: () => now }); tasks.onEnd = () => { ended++; };
    const r = await tasks.start({ kind: 'ticket', text: '  L\'export oublie les avoirs.  ', notify: false }, 'page');
    const id = r.body.id as string;
    expect(r.status).toBe(200); expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(before).toMatchObject({ id, pid: null, state: null, text: 'L\'export oublie les avoirs.', by: 'page' });
    const c = f.calls[0]!;
    expect(c).toMatchObject({ cwd: dir, runDir: join(root, id), errFile: 'stderr.txt', timeoutMs: 10 * 60000 + 30000 });
    expect(c.args.slice(0, 5)).toEqual(['-p', '--output-format', 'json', '--session-id', id]);
    expect(c.args.slice(-OK.length - 2)).toEqual(['--model', 'sonnet', ...OK]);
    expect(c.prompt.startsWith(taskHead())).toBe(true); expect(c.prompt).toContain('L\'export oublie les avoirs.');
    expect(saved(root, id)).toMatchObject({ pid: 5001, state: null, kind: { id: 'ticket', label: 'Créer un ticket', icon: '🎫' }, cwd: dir, model: 'sonnet', timeoutMs: 10 * 60000 });
    expect(list(tasks)[0]).toMatchObject({ id, state: 'running', outcome: null, seconds: 0, head: 'L\'export oublie les avoirs.', session: null });
    expect(logs).toEqual([{ headless: 'start', id, kind: 'ticket', by: 'page', running: 1 }]);
    // En cours : ce que la liste des sessions ouvertes sait de sa session est transmis, erreur de l'API comprise.
    expect(list(tasks, 48, [{ sessionId: id.toUpperCase(), status: 'busy', reply: 'Je cherche un voisin.', apiError: 'quota' } as never])[0]!.session).toEqual({ status: 'busy', reply: 'Je cherche un voisin.', apiError: 'quota' });
    now += 40_000;
    const so = { state: 'done', summary: 'Ticket HD-111111 créé.', report: '# Fait', created: [{ label: 'HD-111111', url: 'https://tickets.example.com/111111' }] };
    c.done({ code: 0, out: out({ structured_output: so, result: JSON.stringify(so) }), timedOut: false }); await wait();
    expect(saved(root, id)).toMatchObject({ state: 'done', endedAt: now, summary: 'Ticket HD-111111 créé.', created: [{ label: 'HD-111111', url: 'https://tickets.example.com/111111' }], costUsd: 0.06, files: ['report.md'], stopping: null });
    expect(readFileSync(join(root, id, 'report.md'), 'utf8')).toBe('# Fait\n');
    expect(readdirSync(join(root, id)).sort()).toEqual(['report.md', 'task.json']);       // fichiers de service retirés, sortie d'erreur vide aussi
    expect(list(tasks)[0]).toMatchObject({ state: 'done', outcome: 'done', seconds: 40, files: ['report.md'] });
    expect(logs[1]).toEqual({ headless: 'end', id, kind: 'ticket', by: 'page', state: 'done', seconds: 40, costUsd: 0.06, peak: 1 });
    expect(notes).toEqual([]);                                             // finie sans rien à dire : pas d'avis
    expect(ended).toBe(1); expect(tasks.running).toBe(0);
    expect(tasks.file(id, 'report.md')).toMatchObject({ status: 200, type: 'text/plain; charset=utf-8' });
    expect(tasks.file(id, 'task.json').status).toBe(403); expect(tasks.file(id, '..\\x').status).toBe(403); expect(tasks.file(id, 'absent.md').status).toBe(404);
    expect(tasks.file('pas-un-id', 'report.md').status).toBe(404);
  });
  test('avis : une tâche qui bute, échoue ou reste à lire prévient ; une tâche finie, seulement si on l\'a demandé', async () => {
    const f = fake(); const { tasks, root, notes } = make({ spawn: f.spawn });
    const go = async (notify: boolean, o: Record<string, unknown>, code = 0): Promise<string> => {
      const id = (await tasks.start({ kind: 'ticket', text: 'x', notify }, 'local')).body.id as string;
      f.calls.at(-1)!.done({ code, out: out(o), timedOut: false }); await wait(5); return id;
    };
    await go(false, { structured_output: { state: 'done', summary: 'fait' } });
    expect(notes).toHaveLength(0);
    const asked = await go(true, { structured_output: { state: 'done', summary: 'fait' } });
    expect(notes.pop()).toEqual(['🎫 Créer un ticket : finie', 'fait', asked]);
    await go(false, { structured_output: { state: 'blocked', summary: 'deux voisins', question: 'Lequel des deux ?' } });
    expect(notes.pop()!.slice(0, 2)).toEqual(['🎫 Créer un ticket : bute', 'Lequel des deux ?']);
    const unread = await go(false, { result: 'J\'ai fait quelque chose.' });
    expect(notes.pop()![0]).toBe('🎫 Créer un ticket : finie, à lire');
    expect(saved(root, unread)).toMatchObject({ state: 'unread', files: ['report.md'] });
    await go(false, { is_error: true, result: 'Credit balance is too low' }, 1);
    expect(notes.pop()![0]).toBe('🎫 Créer un ticket : échec');
  });
  test('lancement impossible : dit, gardé, notifié — et la sortie d\'erreur de claude se lit quand elle dit quelque chose', async () => {
    const { tasks, root, notes } = make({ spawn: async (_e, _a, _c, _p, _t, runDir, _pid, errFile) => { writeFileSync(join(runDir, errFile!), 'error: unknown option'); return { code: null, out: '', timedOut: false, error: 'spawn claude ENOENT' }; } });
    const id = (await tasks.start({ kind: 'ticket', text: 'x' }, 'page')).body.id as string; await wait();
    expect(saved(root, id)).toMatchObject({ state: 'nostart', error: 'spawn claude ENOENT', files: ['stderr.txt'], pid: null });
    expect(notes[0]![0]).toMatch(/lancement impossible/);
    expect(tasks.file(id, 'stderr.txt').body!.toString()).toBe('error: unknown option');
    expect(tasks.resumable(id)).toMatchObject({ status: 409 });            // jamais partie : rien à reprendre
    // Un lanceur qui lève au lieu de répondre : même issue.
    const t2 = make({ spawn: () => Promise.reject(new Error('boum')) });
    const id2 = (await t2.tasks.start({ kind: 'ticket', text: 'x' }, 'page')).body.id as string; await wait();
    expect(saved(t2.root, id2)).toMatchObject({ state: 'nostart', error: 'boum' });
  });
  test('deux tâches lancées dans la même milliseconde : deux dossiers, deux sessions, aucune limite', async () => {
    const f = fake(); const { tasks, root, logs } = make({ spawn: f.spawn, now: () => 1_700_000_000_000 });
    const [a, b, c] = await Promise.all([tasks.start({ kind: 'ticket', text: 'un' }, 'page'), tasks.start({ kind: 'ticket', text: 'deux' }, 'page'), tasks.start({ kind: 'ticket', text: 'trois' }, 'remote')]);
    const ids = [a, b, c].map((r) => r.body.id as string);
    expect(new Set(ids).size).toBe(3); expect(f.calls).toHaveLength(3); expect(tasks.running).toBe(3); expect(tasks.peak).toBe(3);
    expect(new Set(f.calls.map((x) => x.runDir)).size).toBe(3); expect(readdirSync(root).sort()).toEqual([...ids].sort());
    expect(f.calls.map((x) => x.args[4])).toEqual(ids);
    f.calls[1]!.done({ code: 0, out: out({ result: 'TASK done | deux' }), timedOut: false }); await wait();
    expect(list(tasks).map((t) => [t.text, t.state]).sort()).toEqual([['deux', 'done'], ['trois', 'running'], ['un', 'running']]);
    expect(saved(root, ids[0]!).state).toBeNull();
    for (const x of [f.calls[0]!, f.calls[2]!]) x.done({ code: 0, out: out({ result: 'TASK done | ok' }), timedOut: false });
    await wait();
    expect(tasks.running).toBe(0); expect(tasks.peak).toBe(3);
    expect(logs.filter((l) => l.headless === 'end').every((l) => l.peak === 3)).toBe(true);
    expect((tasks.view(48) as { peak: number }).peak).toBe(3);
  });
  test('type retiré du réglage pendant la tâche : elle finit et se lit quand même', async () => {
    const f = fake(); const { tasks, root } = make({ spawn: f.spawn });
    const id = (await tasks.start({ kind: 'ticket', text: 'x' }, 'page')).body.id as string;
    // Le serveur redémarre sur un réglage où le type n'existe plus : la tâche est tout entière dans task.json.
    writeFileSync(join(root, id, '.pass-out'), out({ structured_output: { state: 'done', summary: 'fait malgré tout' } }));
    const after = new Tasks({ exe: 'claude', root, module: mod([]), alive: () => false, owns: () => false });
    await Promise.all(after.recover());
    expect(list(after)[0]).toMatchObject({ id, state: 'done', summary: 'fait malgré tout', kind: { id: 'ticket', label: 'Créer un ticket', icon: '🎫' } });
    expect((after.view(48) as { kinds: { id: string }[] }).kinds.map((k) => k.id)).toEqual(['read']);
    expect((await after.start({ kind: 'ticket', text: 'encore' }, 'page')).body.error).toMatch(/inconnu/);
  });
});

describe('ce qui est refusé au lancement', () => {
  test('type inconnu ou refusé, consigne vide ou trop longue, modèle invalide, cadre illisible', async () => {
    const f = fake();
    const { tasks, root } = make({ spawn: f.spawn, module: mod([kind(), kind({ id: 'cadre', promptFile: join(dir, 'absent.md') })], [{ id: 'large', why: 'trop large' }]) });
    const err = async (req: Parameters<Tasks['start']>[0]): Promise<string> => String((await tasks.start(req, 'page')).body.error);
    expect(await err({ kind: 'absent', text: 'x' })).toMatch(/inconnu/);
    expect(await err({ kind: 'large', text: 'x' })).toMatch(/refusé.*trop large/);
    expect(await err({ kind: 'ticket', text: '   ' })).toMatch(/vide/);
    expect(await err({ kind: 'ticket', text: 'x'.repeat(20001) })).toMatch(/trop long/);
    expect((await tasks.start({ kind: 'ticket', text: 'x'.repeat(20000) }, 'page')).body.id).toBeTruthy();
    expect(await err({ kind: 'ticket', text: 'x', model: 'a b; rm' })).toMatch(/modèle/);
    expect(await err({ kind: 'cadre', text: 'x' })).toMatch(/illisible/);
    expect(await err({ kind: 'read', text: 'x' })).toMatch(/dossier à choisir/);
    expect(f.calls).toHaveLength(1); expect(readdirSync(root)).toHaveLength(1);        // rien d'autre n'est parti, aucun dossier créé
    // Le dossier d'un type sans choix ne se change pas depuis la demande.
    expect(f.calls[0]!.cwd).toBe(dir);
    const t2 = make({ spawn: f.spawn, folder: async () => { throw new Error('jamais demandé'); } });
    expect((await t2.tasks.start({ kind: 'ticket', text: 'x', cwd: 'C:\\ailleurs' }, 'page')).body.id).toBeTruthy();
    expect(f.calls.at(-1)!.cwd).toBe(dir);
  });
  test('le cadre du type précède la consigne ; le modèle de la demande l\'emporte sur celui du type', async () => {
    const frame = join(dir, 'cadre.md'); writeFileSync(frame, '\uFEFFCherche d\'abord un ticket voisin.');
    const f = fake(); const { tasks } = make({ spawn: f.spawn, module: mod([kind({ promptFile: frame })]) });
    await tasks.start({ kind: 'ticket', text: 'La consigne.', model: 'haiku' }, 'page');
    expect(f.calls[0]!.prompt.split('\n').slice(0, 3)).toEqual([taskHead(), '', 'Cherche d\'abord un ticket voisin.']);
    expect(f.calls[0]!.args).toContain('haiku'); expect(f.calls[0]!.args).not.toContain('sonnet');
  });
  test('dossier au choix : un dossier que « Nouvelle session » propose, jamais un dossier pas encore approuvé', async () => {
    const f = fake(); const asked: string[] = [];
    const folder = async (want: string): Promise<{ path: string; untrusted?: boolean } | null> => { asked.push(want); return want === 'C:\\depot' ? { path: 'C:\\Depot' } : want === 'C:\\douteux' ? { path: 'C:\\douteux', untrusted: true } : null; };
    const { tasks } = make({ spawn: f.spawn, folder });
    expect((await tasks.start({ kind: 'read', text: 'x', cwd: 'C:\\inconnu' }, 'page')).body.error).toMatch(/non proposé/);
    expect((await tasks.start({ kind: 'read', text: 'x', cwd: 'C:\\douteux' }, 'page')).body.error).toMatch(/pas encore approuvé/);
    expect(f.calls).toHaveLength(0);
    expect((await tasks.start({ kind: 'read', text: 'Quelles routes ?', cwd: 'C:\\depot\\' }, 'page')).body.id).toBeTruthy();
    expect(asked.at(-1)).toBe('C:\\depot');
    expect(f.calls[0]).toMatchObject({ cwd: 'C:\\Depot', timeoutMs: 15 * 60000 + 30000 });
    expect(f.calls[0]!.args.slice(7)).toEqual(['--restricted', '--tools', 'Read,Grep,Glob', '--strict-mcp-config', '--permission-prompts', 'none']);
  });
  test('« Comme une session » : les options d\'une session ouverte depuis la page, relues à chaque lancement, plus le mode de permission', async () => {
    const f = fake(); let line = '';
    const module = parseHeadless({ kinds: [{ id: 'ferme', label: 'Fermé', cwd: dir, args: OK }, { id: 'ouvert', label: 'Ouvert', cwd: dir, args: ['--max-budget-usd', '2'] }] }, env)!;
    const { tasks, root } = make({ spawn: f.spawn, module, claudeArgs: () => line, folder: async (want) => ({ path: want }) });
    const go = async (req: Partial<Parameters<Tasks['start']>[0]>): Promise<string[]> => {
      const r = await tasks.start({ kind: 'session', text: 'Analyse les messages de la semaine.', cwd: 'C:\\depot', ...req }, 'page'); expect(r.body.error).toBeUndefined();
      return f.calls.at(-1)!.args.slice(7);
    };
    // Sans `claudeArgs` : le mode de permission seul — ni --restricted, ni --tools, ni --strict-mcp-config.
    expect(await go({})).toEqual(['--permission-mode', 'auto']);
    expect(f.calls[0]).toMatchObject({ cwd: 'C:\\depot', timeoutMs: 60 * 60000 + 30000 });
    expect(saved(root, f.calls[0]!.runDir.split(/[\\/]/).pop()!)).toMatchObject({ kind: { id: 'session', label: 'Comme une session' }, model: '' });
    expect((await tasks.start({ kind: 'session', text: 'x' }, 'page')).body.error).toMatch(/dossier à choisir/);
    // Avec `claudeArgs`, changé à chaud entre deux lancements.
    line = '--model opus --effort high';
    expect(await go({})).toEqual(['--model', 'opus', '--effort', 'high', '--permission-mode', 'auto']);
    expect(await go({ model: 'haiku' })).toEqual(['--model', 'haiku', '--effort', 'high', '--permission-mode', 'auto']);   // le modèle demandé, une seule fois
    // Un mode déjà posé dans la ligne est gardé ; des permissions sautées n'y passent pas.
    line = '--permission-mode acceptEdits';
    expect(await go({})).toEqual(['--permission-mode', 'acceptEdits']);
    line = '--dangerously-skip-permissions';
    expect(await go({})).toEqual(['--permission-mode', 'auto']);
    // Les autres types ne reçoivent pas la ligne : un type restreint garde ses options, un type sans option de permission reçoit le mode.
    line = '--model opus';
    expect(await go({ kind: 'ferme' })).toEqual(OK);
    expect(await go({ kind: 'ouvert' })).toEqual(['--max-budget-usd', '2', '--permission-mode', 'auto']);
    expect(await go({ kind: 'read' })).toEqual(HEADLESS_READ.args);
    // Ce que la page reçoit : le type en premier, ce qu'il peut, jamais la ligne ni ses options.
    line = '--model opus --append-system-prompt ligne-secrete';
    const v = tasks.view(48) as { kinds: Record<string, unknown>[] };
    expect(v.kinds.map((k) => k.id)).toEqual(['session', 'read', 'ferme', 'ouvert']);
    expect(v.kinds[0]).toEqual({ id: 'session', label: 'Comme une session', icon: HEADLESS_SESSION.icon, cwdChoice: true, model: '', builtin: true,
      tools: ['comme une session ouverte depuis la page : réglages, outils et connecteurs du poste', 'mode auto : personne n\'approuve en route, ce que le mode refuse est refusé'],
      can: 'agit sans qu\'on la voie : elle écrit, lance des commandes et appelle les connecteurs du poste' });
    expect(v.kinds[3]!.tools).toEqual(v.kinds[0]!.tools);
    expect(JSON.stringify(v.kinds)).not.toMatch(/ligne-secrete|append-system-prompt|"args"|claudeArgs|opus/);
  });
  test('« Comme une session » avec `sessionPermissionMode` : ce mode-là, pour elle et pour un type sans option de permission', async () => {
    const f = fake();
    const module = parseHeadless({ sessionPermissionMode: 'acceptEdits', kinds: [{ id: 'ouvert', label: 'Ouvert', cwd: dir, args: [] }] }, env)!;
    const { tasks } = make({ spawn: f.spawn, module, claudeArgs: () => '--effort high', folder: async (want) => ({ path: want }) });
    await tasks.start({ kind: 'session', text: 'x', cwd: 'C:\\depot' }, 'page'); await tasks.start({ kind: 'ouvert', text: 'x' }, 'page');
    expect(f.calls.map((c) => c.args.slice(7))).toEqual([['--effort', 'high', '--permission-mode', 'acceptEdits'], ['--permission-mode', 'acceptEdits']]);
    expect((tasks.view(48) as { kinds: { tools: string[] }[] }).kinds[0]!.tools[1]).toBe('mode de permission : acceptEdits');
    // Un module monté à la main, sans `sessionMode` (une version d'avant) : `auto`.
    expect(make({ module: { root: '', kinds: [HEADLESS_SESSION], refused: [] } }).tasks.argsOf(HEADLESS_SESSION)).toEqual(['--permission-mode', 'auto']);
  });
  test('un serveur qui ne tient pas les tâches : il ne lance ni n\'écrit, et lit quand même les dossiers', async () => {
    const f = fake(); const owner = make({ spawn: f.spawn });
    const id = (await owner.tasks.start({ kind: 'ticket', text: 'x' }, 'page')).body.id as string;
    f.calls[0]!.done({ code: 0, out: out({ result: 'TASK done | fait' }), timedOut: false }); await wait();
    const side = new Tasks({ exe: 'claude', root: owner.root, module: mod(), noRun: 'serveur à côté', spawn: async () => { throw new Error('rien ne doit être lancé'); } });
    expect(await side.start({ kind: 'ticket', text: 'x' }, 'page')).toEqual({ status: 409, body: { error: 'serveur à côté' } });
    for (const r of [side.stop(id), side.seen(id), side.resumable(id)]) expect(r).toEqual({ status: 409, body: { error: 'serveur à côté' } });
    expect(side.recover()).toEqual([]); expect(await side.sweep()).toBe(0);
    expect(side.view(48)).toMatchObject({ canRun: false, why: 'serveur à côté', tasks: [{ id, state: 'done', summary: 'fait' }] });
  });
});

describe('arrêter, délai, vu, reprise dans un terminal', () => {
  test('arrêt : l\'ordre part sans attendre, l\'arbre du pid est visé, la fin dit « arrêtée » sans avis', async () => {
    const f = fake(); const killed: number[] = [];
    const { tasks, root, notes } = make({ spawn: f.spawn, owns: () => true, kill: async (pid) => { killed.push(pid); return true; } });
    const id = (await tasks.start({ kind: 'ticket', text: 'x', notify: true }, 'page')).body.id as string;
    expect(tasks.stop(id)).toEqual({ status: 200, body: { id, stopping: true } });
    expect(killed).toEqual([5001]);
    expect(saved(root, id)).toMatchObject({ state: null, stopping: 'stopped' }); expect(list(tasks)[0]).toMatchObject({ state: 'running', stopping: 'stopped' });
    f.calls[0]!.done({ code: 1, out: '', timedOut: false }); await wait();
    expect(saved(root, id)).toMatchObject({ state: 'stopped', stopping: null, error: '' });
    expect(notes).toEqual([]);
    expect(tasks.stop(id)).toMatchObject({ status: 409 }); expect(tasks.stop('aaaaaaaa-0000-0000-0000-000000000001').status).toBe(404);
    expect(killed).toHaveLength(1);
  });
  test('arrêt demandé alors que la session venait de répondre : sa fin fait foi', async () => {
    const f = fake(); const { tasks, root } = make({ spawn: f.spawn, owns: () => true, kill: async () => true });
    const id = (await tasks.start({ kind: 'ticket', text: 'x' }, 'page')).body.id as string;
    tasks.stop(id);
    f.calls[0]!.done({ code: 0, out: out({ structured_output: { state: 'done', summary: 'ticket créé' } }), timedOut: false }); await wait();
    expect(saved(root, id)).toMatchObject({ state: 'done', summary: 'ticket créé' });
  });
  test('pid réattribué à une AUTRE session : rien n\'est tué, la tâche reste telle quelle', async () => {
    const f = fake(); const ID_AUTRE = 'aaaaaaaa-0000-0000-0000-000000000001'; const killed: number[] = [];
    // Le fichier de session du pid 5001 nomme désormais une session interactive qui n'a rien à voir.
    const guard = pidGuard(() => ID_AUTRE, () => true);
    const { tasks, root } = make({ spawn: f.spawn, ...guard, kill: async (pid) => { killed.push(pid); return true; } });
    const id = (await tasks.start({ kind: 'ticket', text: 'x' }, 'page')).body.id as string;
    const r = tasks.stop(id);
    expect(r.status).toBe(409); expect(r.body.error).toMatch(/rien n'est arrêté/);
    expect(killed).toEqual([]); expect(saved(root, id)).toMatchObject({ state: null, stopping: null });
    // Sans pid connu (la commande n'est pas encore partie) : même refus.
    const f2 = fake(() => null); const t2 = make({ spawn: f2.spawn, owns: () => true, kill: async (pid) => { killed.push(pid); return true; } });
    const id2 = (await t2.tasks.start({ kind: 'ticket', text: 'x' }, 'page')).body.id as string;
    expect(t2.tasks.stop(id2).status).toBe(409); expect(killed).toEqual([]);
  });
  test('délai du type : la tâche est arrêtée (même contrôle) et marquée « délai dépassé »', async () => {
    const f = fake(); const killed: number[] = [];
    const { tasks, root, notes } = make({ spawn: f.spawn, module: mod([kind({ timeoutMinutes: 0.0005 })]), owns: () => true, kill: async (pid) => { killed.push(pid); return true; } });
    const id = (await tasks.start({ kind: 'ticket', text: 'x' }, 'page')).body.id as string;
    await wait(80);
    expect(killed).toEqual([5001]); expect(saved(root, id)).toMatchObject({ state: null, stopping: 'timeout' });
    f.calls[0]!.done({ code: 1, out: '', timedOut: false }); await wait();
    expect(saved(root, id)).toMatchObject({ state: 'timeout', stopping: null });
    expect(notes[0]![0]).toMatch(/délai dépassé/);
    // Le pid n'est plus le sien au délai : rien n'est tué ici ; l'arrêt de secours du lancement détaché dit le délai.
    const f2 = fake(); const t2 = make({ spawn: f2.spawn, module: mod([kind({ timeoutMinutes: 0.0005 })]) });
    const id2 = (await t2.tasks.start({ kind: 'ticket', text: 'x' }, 'page')).body.id as string;
    await wait(80);
    expect(saved(t2.root, id2)).toMatchObject({ state: null, stopping: null });
    f2.calls[0]!.done({ code: -1, out: '', timedOut: true }); await wait();
    expect(saved(t2.root, id2).state).toBe('timeout');
  });
  test('« Vu », puis reprise dans un terminal : refusée tant que la tâche tourne, dite ensuite', async () => {
    const f = fake(); let now = 1_700_000_000_000; const { tasks, root } = make({ spawn: f.spawn, now: () => now });
    const id = (await tasks.start({ kind: 'ticket', text: 'x' }, 'page')).body.id as string;
    expect(tasks.resumable(id)).toMatchObject({ status: 409, body: { error: expect.stringMatching(/tourne encore/) } });
    f.calls[0]!.done({ code: 0, out: out({ structured_output: { state: 'blocked', summary: 'deux voisins' } }), timedOut: false }); await wait();
    now += 1000;
    expect(tasks.seen(id)).toEqual({ status: 200, body: { id, seenAt: now } });
    expect(tasks.seen('aaaaaaaa-0000-0000-0000-000000000001').status).toBe(404);
    expect(tasks.resumable(id)).toEqual({ cwd: dir });
    now += 1000;
    expect(tasks.resumed(id)).toEqual({ status: 200, body: { id, resumedAt: now } });
    expect(saved(root, id)).toMatchObject({ state: 'blocked', resumedAt: now });
    expect(list(tasks)[0]).toMatchObject({ state: 'resumed', outcome: 'blocked', resumedAt: now });
  });
});

describe('répondre à une tâche qui bute', () => {
  const blocked = (question = 'Lequel de ces deux tickets : HD-111111 ou HD-222222 ?', more: Record<string, unknown> = {}): RunEnd =>
    ({ code: 0, out: out({ structured_output: { state: 'blocked', summary: 'deux tickets voisins', ...(question ? { question } : {}), ...more } }), timedOut: false });
  /** Une tâche lancée, puis qui bute sur sa question. */
  const stuck = async (o: Partial<TasksOpts> = {}, first: RunEnd = blocked()): Promise<ReturnType<typeof make> & { f: ReturnType<typeof fake>; id: string; clock: { now: number } }> => {
    const f = fake(); const clock = { now: 1_700_000_000_000 };
    const m = make({ spawn: f.spawn, now: () => clock.now, ...o });
    const id = (await m.tasks.start({ kind: 'ticket', text: 'Rattache la demande au bon ticket.' }, 'page')).body.id as string;
    clock.now += 30_000; f.calls[0]!.done(first); await wait();
    return { ...m, f, id, clock };
  };

  test('bute → réponse → finit : la MÊME session repart (--resume, options du type), la tâche garde son identifiant, son dossier, sa consigne', async () => {
    const { tasks, root, logs, notes, f, id, clock } = await stuck();
    expect(saved(root, id)).toMatchObject({ state: 'blocked', question: 'Lequel de ces deux tickets : HD-111111 ou HD-222222 ?', costUsd: 0.06, turns: [] });
    expect(list(tasks)[0]).toMatchObject({ state: 'blocked', seconds: 30, turns: [], turnAt: null, worked: 0, answer: { can: true, why: '' } });
    expect(notes).toHaveLength(1);
    // Elle attend une heure sa réponse : ce temps ne compte ni dans sa durée, ni dans son délai.
    clock.now += 3600_000; let ended = 0; tasks.onEnd = () => { ended++; };
    expect(tasks.answer(id, '  Le second : HD-222222.  ', 'remote')).toEqual({ status: 200, body: { id, turn: 2 } });
    expect(ended).toBe(1);                                               // la page se rafraîchit tout de suite : la ligne passe « en cours »
    expect(f.calls).toHaveLength(2);
    const c = f.calls[1]!;
    expect(c.args.slice(0, 5)).toEqual(['-p', '--output-format', 'json', '--resume', id]);
    expect(c.args).not.toContain('--session-id');
    expect(c.args[5]).toBe('--json-schema'); expect(c.args.slice(7)).toEqual(['--model', 'sonnet', ...OK]);
    expect(c).toMatchObject({ cwd: dir, runDir: join(root, id), errFile: 'stderr.txt', timeoutMs: 10 * 60000 + 30000 });
    expect(c.prompt).toBe(answerPrompt('Le second : HD-222222.', join(root, id)));
    expect(saved(root, id)).toMatchObject({ id, state: null, pid: 5002, text: 'Rattache la demande au bon ticket.', cwd: dir, question: '', summary: '', seenAt: null, turnAt: clock.now, workedMs: 30_000, costUsd: 0.06,
      turns: [{ question: 'Lequel de ces deux tickets : HD-111111 ou HD-222222 ?', answer: 'Le second : HD-222222.', askedAt: clock.now - 3600_000, answeredAt: clock.now, by: 'remote' }] });
    expect(list(tasks)[0]).toMatchObject({ id, state: 'running', outcome: null, seconds: 30, worked: 30, turnAt: clock.now });
    expect(list(tasks)[0]).not.toHaveProperty('answer');
    expect(tasks.running).toBe(1);
    expect(logs.at(-1)).toEqual({ headless: 'answer', id, kind: 'ticket', by: 'remote', turn: 2, running: 1 });
    // Pendant le tour : pas de seconde réponse.
    expect(tasks.answer(id, 'encore', 'page')).toMatchObject({ status: 409, body: { error: expect.stringMatching(/tourne/) } });
    clock.now += 20_000;
    const so = { state: 'done', summary: 'Demande rattachée à HD-222222.', report: '# Fait' };
    c.done({ code: 0, out: out({ structured_output: so, total_cost_usd: 0.1449 }), timedOut: false }); await wait();
    expect(saved(root, id)).toMatchObject({ state: 'done', endedAt: clock.now, summary: 'Demande rattachée à HD-222222.', question: '', costUsd: 0.14, costFrom: null, workedMs: 30_000 });
    expect(saved(root, id).turns).toHaveLength(1);
    expect(list(tasks)[0]).toMatchObject({ state: 'done', seconds: 50, worked: 30 });
    expect(logs.at(-1)).toEqual({ headless: 'end', id, kind: 'ticket', by: 'page', state: 'done', seconds: 20, costUsd: 0.14, peak: 1, turn: 2 });
    expect(notes).toHaveLength(1);                                        // finie sans rien à dire : pas d'autre avis
    expect(tasks.running).toBe(0);
    expect(list(tasks)[0]).not.toHaveProperty('answer'); expect(list(tasks)[0]).toMatchObject({ follow: { can: true, why: '' } });   // finie : elle se poursuit
  });

  test('le compte rendu et le texte à copier du tour d\'avant sont gardés sous un autre nom ; ce qu\'il a créé reste', async () => {
    const first = blocked('Lequel ?', { report: '# Tour 1', draft: 'Brouillon 1', created: [{ label: 'HD-111111', url: 'https://tickets.example.com/111111' }], links: [{ label: 'Voisin', url: 'https://tickets.example.com/222222' }] });
    const { tasks, root, f, id } = await stuck({}, first);
    expect(readdirSync(join(root, id)).sort()).toEqual(['draft.txt', 'report.md', 'task.json']);
    tasks.answer(id, 'Le premier.', 'page');
    expect(saved(root, id).files).toEqual(['draft-1.txt', 'report-1.md']);                 // pendant le tour : plus de compte rendu courant
    expect(tasks.file(id, 'report-1.md').body!.toString()).toBe('# Tour 1\n'); expect(tasks.file(id, 'report.md').status).toBe(404);
    f.calls[1]!.done({ code: 0, out: out({ structured_output: { state: 'done', summary: 'fait', report: '# Tour 2', links: [{ label: 'Le même', url: 'https://tickets.example.com/222222' }, { label: 'Page', url: 'https://wiki.example.com/p' }] }, permission_denials: [{}] }), timedOut: false }); await wait();
    expect(readdirSync(join(root, id)).sort()).toEqual(['draft-1.txt', 'report-1.md', 'report.md', 'task.json']);
    expect(readFileSync(join(root, id, 'report.md'), 'utf8')).toBe('# Tour 2\n');
    expect(saved(root, id)).toMatchObject({ files: ['report.md', 'draft-1.txt', 'report-1.md'], denials: 1,
      created: [{ label: 'HD-111111', url: 'https://tickets.example.com/111111' }], links: [{ label: 'Voisin', url: 'https://tickets.example.com/222222' }, { label: 'Page', url: 'https://wiki.example.com/p' }] });
  });

  test('bute deux fois : chaque question prévient, la seconde s\'affiche à son tour, l\'historique garde les deux', async () => {
    const { tasks, root, notes, f, id, clock } = await stuck();
    expect(notes.pop()).toEqual(['🎫 Créer un ticket : bute', 'Lequel de ces deux tickets : HD-111111 ou HD-222222 ?', id]);
    tasks.seen(id);                                                       // « Vu » n'empêche pas de répondre
    expect(tasks.answer(id, 'Le second.', 'page').status).toBe(200);
    clock.now += 10_000; f.calls[1]!.done(blocked('Faut-il aussi fermer HD-111111 ?')); await wait();
    expect(notes.pop()).toEqual(['🎫 Créer un ticket : bute', 'Faut-il aussi fermer HD-111111 ?', id]);      // prévient de nouveau
    expect(saved(root, id)).toMatchObject({ state: 'blocked', question: 'Faut-il aussi fermer HD-111111 ?', seenAt: null });   // de nouveau « à toi »
    expect(list(tasks)[0]).toMatchObject({ state: 'blocked', answer: { can: true, why: '' }, seconds: 40 });
    clock.now += 5000;
    expect(tasks.answer(id, 'Non.', 'peer')).toEqual({ status: 200, body: { id, turn: 3 } });
    expect(f.calls[2]!.args.slice(3, 5)).toEqual(['--resume', id]);
    f.calls[2]!.done({ code: 0, out: out({ structured_output: { state: 'done', summary: 'fait' } }), timedOut: false }); await wait();
    expect(saved(root, id).turns.map((x) => [x.question, x.answer, x.by])).toEqual([['Lequel de ces deux tickets : HD-111111 ou HD-222222 ?', 'Le second.', 'page'], ['Faut-il aussi fermer HD-111111 ?', 'Non.', 'peer']]);
    expect(saved(root, id)).toMatchObject({ state: 'done', workedMs: 40_000 });
    expect(notes).toEqual([]);
  });

  test('coût : celui que rend une session reprise est celui de toute la session — il remplace le précédent, sans addition, et ne descend pas', async () => {
    const { tasks, root, f, id } = await stuck();                         // premier tour : 0,06 $
    tasks.answer(id, 'a', 'page'); f.calls[1]!.done({ code: 0, out: out({ structured_output: { state: 'blocked', summary: 's', question: 'Et ensuite ?' }, total_cost_usd: 0.1012 }), timedOut: false }); await wait();
    expect(saved(root, id)).toMatchObject({ costUsd: 0.1, costFrom: null });
    // Un tour qui rendrait moins que le cumul connu ne le fait pas baisser.
    tasks.answer(id, 'b', 'page'); f.calls[2]!.done({ code: 0, out: out({ structured_output: { state: 'blocked', summary: 's', question: 'Et encore ?' }, total_cost_usd: 0.02 }), timedOut: false }); await wait();
    expect(saved(root, id)).toMatchObject({ costUsd: 0.1, costFrom: null });
    // Un tour arrêté, sans coût lisible : le coût des tours d'avant, dit comme tel.
    const t2 = await stuck({ owns: () => true, kill: async () => true });
    t2.tasks.answer(t2.id, 'a', 'page'); t2.tasks.stop(t2.id); t2.f.calls[1]!.done({ code: 1, out: '', timedOut: false }); await wait();
    expect(saved(t2.root, t2.id)).toMatchObject({ state: 'stopped', costUsd: 0.06, costFrom: 'turns' });
    // … ou le relevé du transcript, s'il se lit et dépasse ce qu'on savait.
    const t3 = await stuck({ owns: () => true, kill: async () => true, cost: () => 0.257 });
    t3.tasks.answer(t3.id, 'a', 'page'); t3.tasks.stop(t3.id); t3.f.calls[1]!.done({ code: 1, out: '', timedOut: false }); await wait();
    expect(saved(t3.root, t3.id)).toMatchObject({ state: 'stopped', costUsd: 0.26, costFrom: 'transcript' });
  });

  test('enchaîner : une tâche finie reçoit un nouveau message, la MÊME session repart avec les droits du type, l\'historique garde le tour d\'avant', async () => {
    const { tasks, root, logs, f, id, clock } = await stuck({}, { code: 0, out: out({ structured_output: { state: 'done', summary: 'Ticket créé.', report: '# Tour 1' } }), timedOut: false });
    expect(list(tasks)[0]).toMatchObject({ state: 'done', follow: { can: true, why: '' } });
    clock.now += 48 * 3600_000;                                          // deux jours après : la tâche revient dans la fenêtre de l'écran
    expect(list(tasks)).toEqual([]);
    expect(tasks.answer(id, '  Ajoute la capture.  ', 'remote')).toEqual({ status: 200, body: { id, turn: 2 } });
    const c = f.calls[1]!;
    expect(c.args.slice(0, 5)).toEqual(['-p', '--output-format', 'json', '--resume', id]); expect(c.args.slice(7)).toEqual(['--model', 'sonnet', ...OK]);
    expect(c.prompt).toBe(followPrompt('Ajoute la capture.', join(root, id)));
    expect(logs.at(-1)).toEqual({ headless: 'follow', id, kind: 'ticket', by: 'remote', turn: 2, running: 1 });
    expect(list(tasks)[0]).toMatchObject({ state: 'running' }); expect(list(tasks)[0]).not.toHaveProperty('follow');
    expect(tasks.answer(id, 'encore', 'page').status).toBe(409);          // un tour à la fois
    clock.now += 10_000; f.calls[1]!.done({ code: 0, out: out({ structured_output: { state: 'done', summary: 'Capture ajoutée.', report: '# Tour 2' } }), timedOut: false }); await wait();
    expect(list(tasks)[0]).toMatchObject({ state: 'done', summary: 'Capture ajoutée.', seconds: 40, follow: { can: true } });
    const turn = { question: '', answer: 'Ajoute la capture.', askedAt: clock.now - 10_000 - 48 * 3600_000, answeredAt: clock.now - 10_000, by: 'remote', after: 'Ticket créé.' };
    expect(saved(root, id).turns).toEqual([turn]);                         // relu de task.json, `after` compris
    expect(readFileSync(join(root, id, 'report-1.md'), 'utf8')).toBe('# Tour 1\n'); expect(readFileSync(join(root, id, 'report.md'), 'utf8')).toBe('# Tour 2\n');
    // Elle bute au tour suivant : c'est alors une réponse, plus une suite.
    tasks.answer(id, 'Et ferme-le.', 'page'); f.calls[2]!.done(blocked('Lequel ?')); await wait();
    expect(list(tasks)[0]).toMatchObject({ state: 'blocked', answer: { can: true } }); expect(list(tasks)[0]).not.toHaveProperty('follow');
    tasks.answer(id, 'Le premier.', 'page'); expect(f.calls[3]!.prompt).toBe(answerPrompt('Le premier.', join(root, id)));
    expect(saved(root, id).turns.at(-1)).toMatchObject({ question: 'Lequel ?', answer: 'Le premier.' });
  });

  test('enchaîner attend que la fin soit écrite : un process disparu, sa fin pas encore constatée, ne reçoit rien', async () => {
    const f = fake(); const { tasks } = make({ spawn: f.spawn, alive: () => false });
    const id = (await tasks.start({ kind: 'ticket', text: 'x' }, 'page')).body.id as string;
    const other = new Tasks({ exe: 'claude', root: tasks.root, module: mod(), alive: () => false, owns: () => false, spawn: f.spawn });
    expect(other.answer(id, 'suite', 'page')).toMatchObject({ status: 409, body: { error: expect.stringMatching(/pas encore écrite/) } });
    expect(f.calls).toHaveLength(1);
  });

  test('ce qui peut recevoir un message, et ce qui le refuse avec la raison', async () => {
    const UNKNOWN = 'aaaaaaaa-0000-0000-0000-000000000001';
    const f = fake(); const { tasks, root } = make({ spawn: f.spawn });
    expect(tasks.answer(UNKNOWN, 'x', 'page')).toEqual({ status: 404, body: { error: 'tâche inconnue' } });
    expect(tasks.answer('pas-un-id', 'x', 'page').status).toBe(404);
    const id = (await tasks.start({ kind: 'ticket', text: 'x' }, 'page')).body.id as string;
    expect(tasks.answer(id, 'x', 'page')).toMatchObject({ status: 409, body: { error: expect.stringMatching(/tourne/) } });       // en cours
    f.calls[0]!.done({ code: 0, out: out({ structured_output: { state: 'done', summary: 'fait' } }), timedOut: false }); await wait(5);
    const go: RunEnd[] = [
      { code: 0, out: out({ structured_output: { state: 'failed', summary: 'non' } }), timedOut: false },
      { code: 0, out: out({ result: 'sans verdict' }), timedOut: false },
      { code: -1, out: '', timedOut: true },
      blocked(''),                                                        // bute sans question : une suite, pas une réponse
    ];
    for (const e of go) {
      const i = (await tasks.start({ kind: 'ticket', text: 'x' }, 'page')).body.id as string;
      f.calls.at(-1)!.done(e); await wait(5);
      expect(list(tasks).find((t) => t.id === i)).toMatchObject({ follow: { can: true, why: '' } });
      const n = f.calls.length;
      expect(tasks.answer(i, 'suite', 'page').status).toBe(200); expect(f.calls).toHaveLength(n + 1);
      f.calls.at(-1)!.done(go[0]!); await wait(5);
    }
    // Jamais partie : pas de conversation, rien à poursuivre.
    const never = (await tasks.start({ kind: 'ticket', text: 'x' }, 'page')).body.id as string;
    f.calls.at(-1)!.done({ code: null, out: '', timedOut: false, error: 'spawn claude ENOENT' }); await wait(5);
    const count = f.calls.length;
    expect(tasks.answer(never, 'x', 'page')).toMatchObject({ status: 409, body: { error: expect.stringMatching(/jamais partie/) } });
    expect(list(tasks).find((t) => t.id === never)).not.toHaveProperty('follow');
    expect(f.calls).toHaveLength(count);
    // Bute sur une question, puis reprise dans un terminal : un onglet tient la conversation.
    const s = await stuck();
    s.tasks.resumed(s.id);
    expect(s.tasks.answer(s.id, 'x', 'page')).toMatchObject({ status: 409, body: { error: expect.stringMatching(/reprise dans un terminal/) } });
    expect(list(s.tasks)[0]).toMatchObject({ state: 'resumed', answer: { can: false, why: expect.stringMatching(/reprise dans un terminal/) } });
    expect(s.f.calls).toHaveLength(1);
    expect(saved(root, id).turns).toEqual([]);
  });

  test('réponse vide ou trop longue : refusée, la tâche attend toujours', async () => {
    const { tasks, root, f, id } = await stuck();
    expect(tasks.answer(id, '  \n ', 'page')).toEqual({ status: 400, body: { error: 'message vide' } });
    expect(tasks.answer(id, 'x'.repeat(MAX_ANSWER + 1), 'page')).toMatchObject({ status: 400, body: { error: expect.stringMatching(/trop long/) } });
    expect(saved(root, id)).toMatchObject({ state: 'blocked', turns: [] }); expect(f.calls).toHaveLength(1);
    expect(tasks.answer(id, 'x'.repeat(MAX_ANSWER), 'page').status).toBe(200);
  });

  test('type retiré ou refusé entre-temps : ses options ne peuvent pas être repassées — pas de réponse, la tâche se reprend dans un terminal', async () => {
    const { root, f, id, clock } = await stuck();
    const spawn: RunSpawn = async () => { throw new Error('rien ne doit être lancé'); };
    const gone = new Tasks({ exe: 'claude', root, module: mod([]), now: () => clock.now, alive: () => false, owns: () => false, spawn });
    expect(gone.answer(id, 'Le second.', 'page')).toMatchObject({ status: 409, body: { error: expect.stringMatching(/plus déclaré.*terminal/) } });
    expect(list(gone)[0]).toMatchObject({ state: 'blocked', answer: { can: false, why: expect.stringMatching(/plus déclaré/) } });
    expect(gone.resumable(id)).toEqual({ cwd: dir });                      // comme aujourd'hui
    const refused = new Tasks({ exe: 'claude', root, module: mod([], [{ id: 'ticket', why: '--strict-mcp-config manquant' }]), alive: () => false, owns: () => false, spawn });
    expect(refused.answer(id, 'Le second.', 'page')).toMatchObject({ status: 409, body: { error: expect.stringMatching(/refusé.*--strict-mcp-config manquant.*terminal/) } });
    expect(saved(root, id)).toMatchObject({ state: 'blocked', turns: [] }); expect(f.calls).toHaveLength(1);
    // Type toujours là, options changées depuis : ce sont celles d'AUJOURD'HUI qui partent, avec son délai d'aujourd'hui ; le dossier et le modèle restent ceux de la tâche.
    const f2 = fake(); const NOW = ['--tools', 'Read', '--strict-mcp-config', '--permission-prompts', 'none'];
    const changed = new Tasks({ exe: 'claude', root, module: mod([kind({ args: NOW, timeoutMinutes: 3, cwd: 'C:\\ailleurs', model: 'opus' })]), alive: () => false, owns: () => false, spawn: f2.spawn });
    expect(changed.answer(id, 'Le second.', 'page').status).toBe(200);
    expect(f2.calls[0]!.args.slice(7)).toEqual(['--model', 'sonnet', ...NOW]);
    expect(f2.calls[0]).toMatchObject({ cwd: dir, timeoutMs: 3 * 60000 + 30000 }); expect(saved(root, id).timeoutMs).toBe(3 * 60000);
  });

  test(`borne : ${MAX_TURNS} messages, puis « reprends-la dans un terminal »`, async () => {
    const { tasks, root, f, id } = await stuck();
    for (let i = 1; i <= MAX_TURNS; i++) {
      expect(tasks.answer(id, 'réponse ' + i, 'page'), String(i)).toEqual({ status: 200, body: { id, turn: i + 1 } });
      f.calls[i]!.done(blocked('Question ' + (i + 1) + ' ?')); await wait(5);
    }
    expect(saved(root, id).turns).toHaveLength(MAX_TURNS);
    expect(tasks.answer(id, 'une de trop', 'page')).toMatchObject({ status: 409, body: { error: expect.stringMatching(/30 messages déjà.*terminal/) } });
    expect(list(tasks)[0]).toMatchObject({ state: 'blocked', question: 'Question 31 ?', answer: { can: false, why: expect.stringMatching(/terminal/) } });
    expect(f.calls).toHaveLength(MAX_TURNS + 1);
    expect(tasks.resumable(id)).toEqual({ cwd: dir });
  });

  test('un serveur qui ne tient pas les tâches ne répond pas, et dit pourquoi sur la ligne', async () => {
    const { root, id, clock } = await stuck();
    const side = new Tasks({ exe: 'claude', root, module: mod(), now: () => clock.now, noRun: 'serveur à côté', spawn: async () => { throw new Error('rien ne doit être lancé'); } });
    expect(side.answer(id, 'x', 'page')).toEqual({ status: 409, body: { error: 'serveur à côté' } });
    expect(side.answer('aaaaaaaa-0000-0000-0000-000000000001', 'x', 'page').status).toBe(404);   // il lit les dossiers : inconnue reste inconnue
    expect(list(side)[0]).toMatchObject({ state: 'blocked', answer: { can: false, why: 'serveur à côté' } });
  });

  test('arrêter pendant un tour : comme un premier lancement, le pid du tour est visé ; délai du type compté à neuf', async () => {
    const killed: number[] = []; const seen: { pid: number; startedAt: number }[] = [];
    const { tasks, root, f, id, clock } = await stuck({ owns: (t) => { seen.push({ pid: t.pid, startedAt: t.startedAt }); return true; }, kill: async (pid) => { killed.push(pid); return true; } });
    clock.now += 7200_000;                                                // deux heures d'attente : bien plus que le délai du type (10 min)
    tasks.answer(id, 'Le second.', 'page');
    await wait(30);
    expect(killed).toEqual([]); expect(saved(root, id)).toMatchObject({ state: null, stopping: null });   // le délai n'est pas déjà passé
    expect(tasks.stop(id)).toEqual({ status: 200, body: { id, stopping: true } });
    expect(killed).toEqual([5002]); expect(seen.at(-1)).toEqual({ pid: 5002, startedAt: clock.now });    // la minute de grâce compte du tour
    f.calls[1]!.done({ code: 1, out: '', timedOut: false }); await wait();
    expect(saved(root, id)).toMatchObject({ state: 'stopped', question: '', turns: [{ answer: 'Le second.' }] });
    expect(list(tasks)[0]).toMatchObject({ follow: { can: true } });               // arrêtée : elle se relance, ou se reprend dans un terminal
    // Délai d'un tour : le sien, à partir de la réponse.
    const t2 = await stuck({ module: mod([kind({ timeoutMinutes: 0.0005 })]), owns: () => true, kill: async (pid) => { killed.push(pid); return true; } });
    killed.length = 0; t2.tasks.answer(t2.id, 'x', 'page'); await wait(80);
    expect(killed).toEqual([5002]); expect(saved(t2.root, t2.id)).toMatchObject({ state: null, stopping: 'timeout' });
    t2.f.calls[1]!.done({ code: 1, out: '', timedOut: false }); await wait();
    expect(saved(t2.root, t2.id).state).toBe('timeout');
  });

  test('redémarrage du serveur pendant un tour : suivi comme un premier lancement, puis rapporté — et on peut répondre de nouveau', async () => {
    const { tasks, root, id, clock } = await stuck();
    clock.now += 60_000; tasks.answer(id, 'Le second.', 'page');
    // Le serveur redémarre : le tour tourne encore (pid 5002), sa sortie n'est pas écrite.
    let alive = true; const refs: { pid: number; startedAt: number }[] = []; const notes: string[][] = [];
    const after = new Tasks({ exe: 'claude', root, module: mod(), pollMs: 10, now: () => clock.now, alive: (t) => { refs.push({ pid: t.pid, startedAt: t.startedAt }); return alive; }, owns: () => false, notify: (...a) => notes.push(a) });
    const following = after.recover();
    expect(following).toHaveLength(1); expect(after.running).toBe(1);
    expect(list(after)[0]).toMatchObject({ id, state: 'running', turnAt: clock.now });
    await wait(40);
    expect(saved(root, id).state).toBeNull(); expect(refs.at(-1)).toEqual({ pid: 5002, startedAt: clock.now });
    writeFileSync(join(root, id, '.pass-out'), out({ structured_output: { state: 'blocked', summary: 's', question: 'Et HD-111111, je le ferme ?' }, total_cost_usd: 0.2 })); alive = false;
    await Promise.all(following);
    expect(saved(root, id)).toMatchObject({ state: 'blocked', question: 'Et HD-111111, je le ferme ?', costUsd: 0.2, turns: [{ answer: 'Le second.' }] });
    expect(notes).toEqual([['🎫 Créer un ticket : bute', 'Et HD-111111, je le ferme ?', id]]);
    expect(readdirSync(join(root, id)).sort()).toEqual(['task.json']);
    // Le serveur d'après répond à son tour.
    const f2 = fake(); const third = new Tasks({ exe: 'claude', root, module: mod(), spawn: f2.spawn, alive: () => false, owns: () => false });
    expect(third.recover()).toEqual([]);
    expect(third.answer(id, 'Oui.', 'page')).toEqual({ status: 200, body: { id, turn: 3 } });
    expect(f2.calls[0]!.args.slice(3, 5)).toEqual(['--resume', id]);
    // Tour disparu sans réponse (poste redémarré) : interrompue, la question n'attend plus.
    const s = await stuck(); s.tasks.answer(s.id, 'x', 'page');
    const gone = new Tasks({ exe: 'claude', root: s.root, module: mod(), alive: () => false, owns: () => false });
    await Promise.all(gone.recover());
    expect(saved(s.root, s.id)).toMatchObject({ state: 'interrupted', question: '', turns: [{ answer: 'x' }] });
    expect(canFollow(saved(s.root, s.id))).toBe(true);   // interrompue : elle peut être poursuivie
  });
});

describe('reprise après un redémarrage du serveur', () => {
  const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
  /** Une tâche laissée par un serveur d'avant : son dossier, son task.json sans fin, et ce que `claude` a imprimé. */
  const left = (answer: string | null, o: Partial<Task> = {}): { root: string; taskDir: string } => {
    const root = join(dir, `reprise-${++n}`); const taskDir = join(root, ID); mkdirSync(taskDir, { recursive: true });
    writeFileSync(join(taskDir, 'task.json'), JSON.stringify({ v: 1, id: ID, kind: { id: 'parti', label: 'Type retiré', icon: '🧹' }, text: 'la consigne', cwd: dir, model: '', by: 'remote', notify: false, startedAt: Date.now() - 60000, timeoutMs: 30 * 60000, pid: 4242, ...o }));
    writeFileSync(join(taskDir, '.pass-in'), 'prompt');
    if (answer !== null) writeFileSync(join(taskDir, '.pass-out'), answer);
    return { root, taskDir };
  };
  const again = (root: string, o: Partial<TasksOpts> = {}): { tasks: Tasks; notes: string[][] } => {
    const notes: string[][] = [];
    return { notes, tasks: new Tasks({ exe: 'claude', root, module: mod([]), alive: () => false, owns: () => false, pollMs: 10, notify: (...a) => notes.push(a), spawn: async () => { throw new Error('rien ne doit être lancé'); }, kill: async () => { throw new Error('rien ne doit être arrêté'); }, ...o }) };
  };

  test('1. finie pendant l\'arrêt : rapportée au démarrage depuis .pass-out, une seule fois', async () => {
    const { root, taskDir } = left(out({ structured_output: { state: 'done', summary: 'tout va bien', report: '# Rapport' } }));
    const { tasks, notes } = again(root); let ended = 0; tasks.onEnd = () => { ended++; };
    await Promise.all(tasks.recover());
    expect(saved(root, ID)).toMatchObject({ state: 'done', summary: 'tout va bien', by: 'remote', files: ['report.md'], kind: { id: 'parti' } });
    expect(readdirSync(taskDir).sort()).toEqual(['report.md', 'task.json']);
    expect(ended).toBe(1); expect(notes).toEqual([]);
    expect(again(root).tasks.recover()).toEqual([]);                      // un second démarrage ne rapporte rien
  });
  test('2. encore en vie : suivie jusqu\'à sa fin', async () => {
    const { root, taskDir } = left('');
    let alive = true; const { tasks } = again(root, { alive: (t) => { expect(t).toMatchObject({ pid: 4242, id: ID }); return alive; } });
    const following = tasks.recover();
    expect(following).toHaveLength(1); expect(tasks.running).toBe(1); expect(list(tasks)[0]).toMatchObject({ state: 'running' });
    await wait(40);
    expect(saved(root, ID).state).toBeNull();
    writeFileSync(join(taskDir, '.pass-out'), out({ result: 'TASK blocked | deux voisins' })); alive = false;
    await Promise.all(following);
    expect(saved(root, ID)).toMatchObject({ state: 'blocked', summary: 'deux voisins' }); expect(tasks.running).toBe(0);
  });
  test('3. disparue sans réponse (poste redémarré) : interrompue, et on est prévenu', async () => {
    const { root, taskDir } = left(null);
    const { tasks, notes } = again(root);
    await Promise.all(tasks.recover());
    expect(saved(root, ID)).toMatchObject({ state: 'interrupted', files: [] });
    expect(readdirSync(taskDir)).toEqual(['task.json']);
    expect(notes[0]![0]).toBe('🧹 Type retiré : interrompue');
    // Reprise dans un terminal possible : la conversation existe.
    expect(tasks.resumable(ID)).toEqual({ cwd: dir });
  });
  test('en vie après son délai : arrêtée si le pid est bien le sien, marquée « délai dépassé »', async () => {
    const { root } = left('', { startedAt: Date.now() - 2 * 3600e3 });
    let alive = true; const killed: number[] = [];
    const { tasks } = again(root, { alive: () => alive, owns: () => true, kill: async (pid) => { killed.push(pid); alive = false; return true; } });
    await Promise.all(tasks.recover());
    expect(killed).toEqual([4242]); expect(saved(root, ID).state).toBe('timeout');
  });
  test('arrêt demandé juste avant le redémarrage : constaté « arrêtée » au retour ; pid jamais noté : interrompue', async () => {
    const a = left(null, { stopping: 'stopped' });
    await Promise.all(again(a.root).tasks.recover());
    expect(saved(a.root, ID).state).toBe('stopped');
    const b = left(null, { pid: null });
    await Promise.all(again(b.root, { alive: () => { throw new Error('pas de pid à regarder'); } }).tasks.recover());
    expect(saved(b.root, ID).state).toBe('interrupted');
  });
});

describe('liste et garde', () => {
  const ID = (i: number): string => `aaaaaaaa-0000-0000-0000-${String(i).padStart(12, '0')}`;
  const put = (root: string, i: number, o: Record<string, unknown>): void => {
    mkdirSync(join(root, ID(i)), { recursive: true });
    writeFileSync(join(root, ID(i), 'task.json'), JSON.stringify({ v: 1, id: ID(i), kind: { id: 'read', label: 'Libre', icon: '🔎' }, text: `tâche ${i}`, cwd: dir, by: 'page', timeoutMs: 60000, pid: 1, ...o }));
  };
  test('vue : 48 heures par défaut, plus sur demande, la plus récente d\'abord ; ni options ni chemin de cadre', () => {
    const root = join(dir, `vue-${++n}`); const now = 1_700_000_000_000; const H = 3600e3;
    put(root, 1, { startedAt: now - 1 * H, endedAt: now - 1 * H + 5000, state: 'done' });
    put(root, 2, { startedAt: now - 47 * H, endedAt: now - 47 * H + 5000, state: 'failed', error: 'x' });
    put(root, 3, { startedAt: now - 72 * H, endedAt: now - 72 * H + 5000, state: 'done' });
    put(root, 4, { startedAt: now - 100 * H });                                         // vieille, mais elle tourne encore
    mkdirSync(join(root, 'pas-une-tache')); mkdirSync(join(root, ID(9)));                // ignorés
    const tasks = new Tasks({ exe: 'claude', root, noRun: 'lecture', now: () => now, alive: (t) => t.id === ID(4),
      module: mod([kind({ promptFile: 'C:\\secret\\cadre.md', args: [...OK, '--mcp-config', 'C:\\secret\\mcp.json', '--strict-mcp-config'] })], [{ id: 'large', why: 'trop large' }]) });
    expect(list(tasks).map((t) => [t.text, t.state])).toEqual([['tâche 1', 'done'], ['tâche 2', 'failed'], ['tâche 4', 'running']]);
    expect(list(tasks, 24 * 30).map((t) => t.text)).toEqual(['tâche 1', 'tâche 2', 'tâche 3', 'tâche 4']);
    // Tous les identifiants gardés, hors fenêtre compris : la page n'en montre aucun parmi les sessions fermées.
    expect([...(tasks.view(48) as { ids: string[] }).ids].sort()).toEqual([ID(1), ID(2), ID(3), ID(4)]);
    expect([tasks.has(ID(3)), tasks.has(ID(9)), tasks.has('pas-un-id')]).toEqual([true, false, false]);
    expect(list(tasks)[0]).toMatchObject({ seconds: 5, by: 'page', kind: { id: 'read', label: 'Libre', icon: '🔎' } });
    const v = tasks.view(48) as { kinds: Record<string, unknown>[]; refused: unknown };
    expect(v.kinds).toEqual([
      { id: 'read', label: 'Libre, lecture seule', icon: '🔎', tools: kindTools(HEADLESS_READ.args), can: 'lire les fichiers du dossier choisi, rien d\'autre', cwdChoice: true, model: '', builtin: true },
      { id: 'ticket', label: 'Créer un ticket', icon: '🎫', tools: ['outils : Read, Grep', 'serveurs MCP déclarés'], can: 'créer des tickets', cwdChoice: false, model: 'sonnet', builtin: false },
    ]);
    expect(v.refused).toEqual([{ id: 'large', why: 'trop large' }]);
    expect(JSON.stringify(v)).not.toContain('secret'); expect(JSON.stringify(v)).not.toContain('--permission-prompts');
  });
  test('garde : les dossiers des tâches finies depuis plus de 30 jours sont retirés, jamais une tâche en cours', async () => {
    const root = join(dir, `garde-${++n}`); const now = Date.now(); const D = 24 * 3600e3;
    put(root, 1, { startedAt: now - 31 * D, endedAt: now - 31 * D, state: 'done' });
    put(root, 2, { startedAt: now - 29 * D, endedAt: now - 29 * D, state: 'done' });
    put(root, 3, { startedAt: now - 40 * D, endedAt: now - 2 * D, state: 'stopped' });
    put(root, 4, { startedAt: now - 40 * D });                                         // tourne encore
    mkdirSync(join(root, ID(5))); writeFileSync(join(root, ID(5), 'task.json'), 'illisible');
    const old = new Date(now - KEEP_MS - D); utimesSync(join(root, ID(5)), old, old);
    mkdirSync(join(root, ID(6))); mkdirSync(join(root, 'autre-chose'));                 // dossier neuf sans tâche, dossier étranger : gardés
    const logs: Record<string, unknown>[] = [];
    const tasks = new Tasks({ exe: 'claude', root, module: mod(), alive: (t) => t.id === ID(4), owns: () => false, pollMs: 100000, log: (o) => logs.push(o) });
    tasks.recover();                                                       // la garde passe au démarrage
    await wait(100);
    expect(readdirSync(root).sort()).toEqual([ID(2), ID(3), ID(4), ID(6), 'autre-chose'].sort());
    expect(logs).toContainEqual({ headless: 'sweep', removed: 2 });
    expect(list(tasks, 24 * 60).map((t) => t.id).sort()).toEqual([ID(2), ID(3), ID(4)]);
    expect(await tasks.sweep()).toBe(0);
    expect(existsSync(join(root, ID(4), 'task.json'))).toBe(true);
  });
});

describe('copie d\'une conversation (`from`)', () => {
  const SRC = '0f8fad5b-d9cb-469f-a165-70867728950e';
  const source: TasksOpts['source'] = async (id) => (id === SRC ? { cwd: dir } : null);
  const ask = { kind: 'read', text: 'Et depuis la livraison ?', from: SRC, fromTitle: 'HD-111111 · diagnostic' };
  test('part dans le dossier de la source, d\'une copie à l\'identifiant de la tâche ; la reprise ne recopie pas', async () => {
    const f = fake(); const { tasks, root } = make({ spawn: f.spawn, source, cost: (id) => (id === SRC ? 2 : null) });
    // Le dossier demandé ne compte pas : `claude --resume` ne retrouve la conversation que dans le sien.
    const r = await tasks.start({ ...ask, cwd: 'C:\\ailleurs' }, 'page'); const id = r.body.id as string;
    expect(r.status).toBe(200); expect(id).not.toBe(SRC);
    const a = f.calls[0]!.args; const i = a.indexOf('--resume');
    expect(a.slice(i, i + 5)).toEqual(['--resume', SRC, '--fork-session', '--session-id', id]);
    expect(f.calls[0]!.cwd).toBe(dir);
    expect(launchKind(f.calls[0]!.prompt)).toEqual(launchKind(taskPrompt('', 'x')));
    expect(f.calls[0]!.prompt).toMatch(/COPIE/); expect(f.calls[0]!.prompt).toContain(ask.text);
    // Le coût rendu est cumulé avec celui de la source : retranché, au premier tour comme au suivant.
    f.calls[0]!.done(end({ out: out({ structured_output: { state: 'done', summary: 'ok' }, total_cost_usd: 2.3 }) })); await wait();
    const saved = readTask(readFileSync(join(root, id, 'task.json'), 'utf8'))!;
    expect(saved).toMatchObject({ state: 'done', costUsd: 0.3, from: { id: SRC, title: 'HD-111111 · diagnostic', costUsd: 2 } });
    expect(tasks.answer(id, 'Et hier ?', 'page').status).toBe(200);
    expect(f.calls[1]!.args).toContain('--resume'); expect(f.calls[1]!.args).not.toContain('--fork-session'); expect(f.calls[1]!.args).not.toContain(SRC);
    f.calls[1]!.done(end({ out: out({ structured_output: { state: 'done', summary: 'ok' }, total_cost_usd: 2.5 }) })); await wait();
    expect((tasks.view(48) as { tasks: Record<string, unknown>[]; copy: boolean })).toMatchObject({ copy: true, tasks: [{ costUsd: 0.5, from: { id: SRC } }] });
  });
  test('refusée, sans rien lancer : inconnue, en cours, dossier non approuvé, identifiant faux, à plusieurs, plus tard, type au dossier fixe', async () => {
    const no = async (o: Partial<TasksOpts>, req: Record<string, unknown>, why: RegExp): Promise<void> => {
      const f = fake(); const { tasks } = make({ spawn: f.spawn, source, ...o }); const r = await tasks.start({ ...ask, ...req }, 'page');
      expect(r.body.error).toMatch(why); expect(f.calls).toHaveLength(0);
    };
    await no({}, { from: '0f8fad5b-d9cb-469f-a165-000000000000' }, /introuvable/);
    await no({ source: async () => ({ cwd: dir, open: true }) }, {}, /tourne encore/);
    await no({ source: async () => ({ cwd: dir, untrusted: true }) }, {}, /pas encore approuvé/);
    await no({}, { from: 'x; rm' }, /identifiant invalide/);
    await no({}, { texts: ['a', 'b'] }, /seule et tout de suite/);
    await no({}, { at: Date.now() + 3600e3 }, /seule et tout de suite/);
    await no({}, { kind: 'ticket' }, /propre dossier/);
  });
  test('une source illisible dans task.json : aucune ; une tâche ordinaire n\'en a pas', () => {
    const base = { id: SRC, kind: { id: 'read' }, startedAt: 5 };
    expect(readTask(JSON.stringify(base))!.from).toBeNull();
    expect(readTask(JSON.stringify({ ...base, from: { id: 'x' } }))!.from).toBeNull();
    expect(readTask(JSON.stringify({ ...base, from: { id: SRC, costUsd: -1 } }))!.from).toEqual({ id: SRC, title: '', costUsd: null });
    expect(taskArgs({ args: [] }, 'a', '')).not.toContain('--fork-session');
  });
});

describe('pièces jointes citées par une consigne ou une réponse', () => {
  const NAME = '0a1b2c3d-capture.png';
  const deposit = (name = NAME): { up: string; file: string } => {
    const up = join(dir, `depots-${++n}`); const day = join(up, '2026-01-02'); mkdirSync(day, { recursive: true });
    const file = join(day, name); writeFileSync(file, 'image'); return { up, file };
  };
  test('seul un dépôt de la page compte : un autre chemin entre guillemets n\'est qu\'un texte', () => {
    const { up, file } = deposit();
    expect(citedPieces(`Regarde Capture : "${file}" et "${file}"`, up)).toEqual([file]);
    expect(citedPieces(`"${join(up, 'secret.txt')}" "${join(up, '2026-01-02', '..', '..', 'x.txt')}" "bonjour"`, up)).toEqual([]);
    expect(citedPieces(`"${file}"`, null)).toEqual([]);
  });
  test('copiée dans le dossier de la tâche, seul dossier ouvert en plus ; le prompt cite la copie, la consigne gardée le dépôt', async () => {
    const { up, file } = deposit(); const f = fake(); const { tasks, root } = make({ spawn: f.spawn, uploadDir: () => up });
    const text = `Décris l'image Capture : "${file}"`;
    const id = (await tasks.start({ kind: 'ticket', text }, 'page')).body.id as string;
    const c = f.calls[0]!; const pieces = join(root, id, 'pieces');
    expect(argValues(c.args, '--add-dir')).toEqual([pieces]);
    expect(c.prompt).toContain(`"${join(pieces, NAME)}"`); expect(c.prompt).not.toContain(file);
    expect(readFileSync(join(pieces, NAME), 'utf8')).toBe('image'); expect(saved(root, id).text).toBe(text);
    // Une réponse avec sa propre pièce : la reprise rouvre le même dossier, qui porte les deux.
    c.done(end({ out: out({ structured_output: { state: 'done', summary: 'ok' } }) })); await wait();
    const other = join(up, '2026-01-02', 'ffffffff-suite.txt'); writeFileSync(other, 'suite');
    expect(tasks.answer(id, `Et ceci ? Fichier : "${other}"`, 'page').status).toBe(200);
    expect(argValues(f.calls[1]!.args, '--add-dir')).toEqual([pieces]);
    expect(f.calls[1]!.prompt).toContain(join(pieces, 'ffffffff-suite.txt')); expect(readdirSync(pieces).sort()).toEqual([NAME, 'ffffffff-suite.txt']);
    f.calls[1]!.done(end({ out: out({ structured_output: { state: 'done', summary: 'ok' } }) })); await wait();
  });
  test('programmée : copiée à la demande, elle ne dépend plus du dépôt', async () => {
    const { up, file } = deposit(); const f = fake(); const { tasks, root } = make({ spawn: f.spawn, uploadDir: () => up });
    const id = (await tasks.start({ kind: 'ticket', text: `Lis "${file}"`, at: Date.now() + 3600e3 }, 'page')).body.id as string;
    expect(f.calls).toHaveLength(0); rmSync(file);
    expect(tasks.launchNow(id).status).toBe(200);
    expect(f.calls[0]!.prompt).toContain(join(root, id, 'pieces', NAME)); expect(argValues(f.calls[0]!.args, '--add-dir')).toEqual([join(root, id, 'pieces')]);
    f.calls[0]!.done(end({ out: out({ structured_output: { state: 'done', summary: 'ok' } }) })); await wait();
  });
  test('dépôt disparu : refusée avec la raison, rien ne part ; sans pièce, aucun dossier ouvert', async () => {
    const { up, file } = deposit(); rmSync(file); const f = fake(); const { tasks } = make({ spawn: f.spawn, uploadDir: () => up });
    expect((await tasks.start({ kind: 'ticket', text: `Lis "${file}"` }, 'page')).body.error).toMatch(/capture\.png.*introuvable/); expect(f.calls).toHaveLength(0);
    const id = (await tasks.start({ kind: 'ticket', text: 'Bonjour' }, 'page')).body.id as string;
    expect(f.calls[0]!.args).not.toContain('--add-dir');
    f.calls[0]!.done(end({ out: out({ structured_output: { state: 'done', summary: 'ok' } }) })); await wait();
    expect(tasks.answer(id, `Lis "${file}"`, 'page')).toMatchObject({ status: 400 });
    expect(tasks.view(48)).toMatchObject({ attach: true });
  });
});

describe('plusieurs tâches d\'un coup (`texts`)', () => {
  test('découpe et borne (pure) : des textes, vingt au plus, aucun trop long — sinon la raison, et rien', () => {
    expect(batchTexts(['  a  ', '', '   ', 'b'])).toEqual(['a', 'b']);
    expect(batchTexts(Array.from({ length: MAX_BATCH }, (_, i) => 't' + i))).toHaveLength(20);
    expect(batchTexts(Array.from({ length: MAX_BATCH + 1 }, (_, i) => 't' + i))).toMatch(/21 consignes : 20 tâches au plus.*rien n'est lancé/);
    expect(batchTexts([])).toBe('consigne vide'); expect(batchTexts(['', '  '])).toBe('consigne vide');
    for (const v of ['a\nb', { 0: 'a' }, ['a', 5], ['a', null], 7]) expect(batchTexts(v), JSON.stringify(v)).toBe('liste de consignes invalide');
    expect(batchTexts(['court', 'x'.repeat(MAX_TEXT + 1)])).toMatch(/consigne 2 trop longue.*rien n'est lancé/);
    // Vingt lignes vides de plus ne comptent pas : seules les consignes comptent.
    expect(batchTexts([...Array.from({ length: 20 }, (_, i) => 't' + i), ...Array.from({ length: 20 }, () => ' ')])).toHaveLength(20);
  });
  test('cinq consignes : cinq tâches, même type, même dossier, même modèle, même avis — chacune son identifiant et son lancement', async () => {
    const f = fake(); const { tasks, root, logs } = make({ spawn: f.spawn });
    const r = await tasks.start({ kind: 'ticket', text: '', texts: ['un', ' deux ', '', 'trois', 'quatre', 'cinq'], notify: true, model: 'opus' }, 'remote');
    expect(r.status).toBe(200);
    const ids = r.body.ids as string[];
    expect(ids).toHaveLength(5); expect(new Set(ids).size).toBe(5); expect(r.body).toMatchObject({ id: ids[0], failed: [] }); expect(r.body).not.toHaveProperty('at');
    expect(f.calls).toHaveLength(5);
    expect(ids.map((id) => saved(root, id).text)).toEqual(['un', 'deux', 'trois', 'quatre', 'cinq']);
    { const at = ids.map((id) => saved(root, id).startedAt); expect(at.map((x) => x - at[0]!)).toEqual([0, 1, 2, 3, 4]); }   // l'ordre des lignes se garde
    for (const [i, id] of ids.entries()) {
      expect(saved(root, id)).toMatchObject({ kind: { id: 'ticket' }, cwd: dir, model: 'opus', notify: true, by: 'remote', state: null, pending: false, at: null, pid: 5001 + i });
      expect(f.calls[i]!.args.slice(0, 5)).toEqual(['-p', '--output-format', 'json', '--session-id', id]);
      expect(f.calls[i]!.prompt).toContain(saved(root, id).text);
    }
    expect(tasks.running).toBe(5); expect(tasks.peak).toBe(5);
    expect(logs.filter((l) => l.headless === 'start')).toHaveLength(5);
    expect(list(tasks).every((t) => t.state === 'running')).toBe(true);
    // Une tâche finit, les autres continuent.
    f.calls[2]!.done(end({ out: out({ structured_output: { state: 'done', summary: 'ok' } }) })); await wait();
    expect(saved(root, ids[2]!).state).toBe('done'); expect(tasks.running).toBe(4);
  });
  test('tout ou rien sur les contrôles : une consigne de trop, une liste invalide, un type inconnu — AUCUNE tâche', async () => {
    const f = fake(); const { tasks, root } = make({ spawn: f.spawn });
    const over = await tasks.start({ kind: 'ticket', text: '', texts: Array.from({ length: 21 }, (_, i) => 'tâche ' + i) }, 'page');
    expect(over.status).toBe(200); expect(over.body.error).toMatch(/20 tâches au plus/); expect(over.body).not.toHaveProperty('ids');
    expect((await tasks.start({ kind: 'ticket', text: 'x', texts: ['a', 5] }, 'page')).body.error).toBe('liste de consignes invalide');
    expect((await tasks.start({ kind: 'ticket', text: 'x', texts: ['a', 'y'.repeat(MAX_TEXT + 1)] }, 'page')).body.error).toMatch(/consigne 2 trop longue/);
    expect((await tasks.start({ kind: 'inconnu', text: '', texts: ['a', 'b'] }, 'page')).body.error).toBe('type de tâche inconnu');
    expect((await tasks.start({ kind: 'ticket', text: 'ignorée', texts: [] }, 'page')).body.error).toBe('consigne vide');      // `texts` présent : `text` ne le remplace pas
    expect((await tasks.start({ kind: 'ticket', text: '', texts: ['a', 'b'], at: 5 }, 'page')).body.error).toBe('heure de lancement déjà passée');
    expect(f.calls).toHaveLength(0); expect(existsSync(root)).toBe(false); expect(list(tasks)).toEqual([]);
  });
  test('un lancement qui échoue pour une ligne n\'arrête pas les autres, et se voit : sa tâche dit « lancement impossible »', async () => {
    let n = 0; const f = fake();
    const spawn: RunSpawn = (...a) => (++n === 2 ? Promise.reject(new Error('claude introuvable')) : f.spawn(...a));
    const { tasks, root, notes } = make({ spawn });
    const r = await tasks.start({ kind: 'ticket', text: '', texts: ['un', 'deux', 'trois'] }, 'page'); await wait();
    const ids = r.body.ids as string[];
    expect(ids).toHaveLength(3); expect(r.body.failed).toEqual([]);
    expect(ids.map((id) => saved(root, id).state)).toEqual([null, 'nostart', null]);
    expect(saved(root, ids[1]!).error).toMatch(/claude introuvable/);
    expect(notes).toHaveLength(1); expect(f.calls).toHaveLength(2); expect(tasks.running).toBe(2);
  });
  test('un dossier qui ne s\'écrit pas pour une ligne : dite avec son rang (`failed`), les autres partent', async () => {
    const f = fake(); const { tasks, root } = make({ spawn: f.spawn });
    // La racine est un FICHIER : aucun dossier de tâche ne peut s'y créer.
    writeFileSync(root, 'pas un dossier');
    const none = await tasks.start({ kind: 'ticket', text: '', texts: ['un', 'deux'] }, 'page');
    expect(none.status).toBe(500); expect(none.body.error).toMatch(/dossier de la tâche impossible/);
    expect(none.body.failed).toMatchObject([{ line: 1 }, { line: 2 }]); expect(f.calls).toHaveLength(0);
    const one = await tasks.start({ kind: 'ticket', text: 'seule' }, 'page');
    expect(one.status).toBe(500); expect(one.body).not.toHaveProperty('failed');
  });
});

describe('lancer plus tard (`at`)', () => {
  const T0 = 1_700_000_000_000; const MIN = 60000; const H = 3600e3;
  test('heure demandée (pure) : un entier, pas dans le passé (à une minute près), à sept jours au plus', () => {
    expect(atRefusal(T0 + H, T0)).toBeNull(); expect(atRefusal(T0, T0)).toBeNull();
    expect(atRefusal(T0 - AT_SLACK_MS, T0)).toBeNull(); expect(atRefusal(T0 - AT_SLACK_MS - 1, T0)).toBe('heure de lancement déjà passée');
    expect(atRefusal(T0 + LATER_MAX_MS, T0)).toBeNull(); expect(atRefusal(T0 + LATER_MAX_MS + AT_SLACK_MS + 1, T0)).toMatch(/trop lointaine \(7 jours au plus\)/);
    for (const v of ['22:00', String(T0 + H), NaN, Infinity, -5, 0, T0 + 0.5, true, {}, [T0 + H]]) expect(atRefusal(v, T0), String(v)).toBe('heure de lancement invalide');
  });
  test('à l\'heure, en rattrapage, manquée (pure) : six heures de retard au plus', () => {
    expect(dueOf(T0 + 1, T0)).toBe('wait'); expect(dueOf(T0, T0)).toBe('go');
    expect(dueOf(T0 - LATE_MS, T0)).toBe('go'); expect(dueOf(T0 - LATE_MS - 1, T0)).toBe('late');
  });
  test('refusée à la demande, avec la raison, et rien n\'est créé : heure passée, trop loin, invalide', async () => {
    const f = fake(); const { tasks, root } = make({ spawn: f.spawn, now: () => T0 });
    expect((await tasks.start({ kind: 'ticket', text: 'x', at: T0 - 5 * MIN }, 'page')).body).toEqual({ error: 'heure de lancement déjà passée' });
    expect((await tasks.start({ kind: 'ticket', text: 'x', at: T0 + 8 * 24 * H }, 'page')).body.error).toMatch(/7 jours au plus/);
    for (const at of ['demain', '1700000000000', NaN, 0, false]) expect((await tasks.start({ kind: 'ticket', text: 'x', at }, 'page')).body.error, String(at)).toBe('heure de lancement invalide');
    expect(f.calls).toHaveLength(0); expect(existsSync(root)).toBe(false);
    // Absente ou nulle : tout de suite, comme avant.
    expect((await tasks.start({ kind: 'ticket', text: 'x', at: null }, 'page')).body).not.toHaveProperty('at'); expect(f.calls).toHaveLength(1);
  });
  test('programmée : elle existe dès la demande, rien n\'est lancé ; elle part À SON HEURE, avec le type relu, une seule fois', async () => {
    const f = fake(); let now = T0; let changed = 0;
    const { tasks, root, logs, notes } = make({ spawn: f.spawn, now: () => now }); tasks.onEnd = () => { changed++; };
    const r = await tasks.start({ kind: 'ticket', text: 'Quelles routes ne sont pas testées ?', notify: true, at: T0 + 2 * H }, 'remote');
    const id = r.body.id as string;
    expect(r).toEqual({ status: 200, body: { id, at: T0 + 2 * H } });
    expect(saved(root, id)).toMatchObject({ state: null, pending: true, at: T0 + 2 * H, startedAt: T0, pid: null, by: 'remote', notify: true, text: 'Quelles routes ne sont pas testées ?' });
    expect(readdirSync(join(root, id))).toEqual(['task.json']);
    expect(f.calls).toHaveLength(0); expect(tasks.running).toBe(0); expect(tasks.peak).toBe(0); expect(changed).toBe(1);
    expect(logs).toEqual([{ headless: 'schedule', id, kind: 'ticket', by: 'remote', at: T0 + 2 * H }]);
    expect(list(tasks)[0]).toMatchObject({ id, state: 'scheduled', outcome: null, at: T0 + 2 * H, seconds: 0 });
    expect((tasks.view(48) as { later: unknown }).later).toEqual({ maxTasks: MAX_BATCH, maxMs: LATER_MAX_MS, lateMs: LATE_MS });
    // Avant l'heure : la boucle passe, rien ne part. Les gestes d'une tâche partie sont refusés, avec la raison.
    now = T0 + 2 * H - 1000; tasks.tick(now); tasks.tick(now);
    expect(f.calls).toHaveLength(0); expect(saved(root, id).pending).toBe(true);
    expect(tasks.stop(id)).toMatchObject({ status: 409, body: { error: expect.stringMatching(/programmée.*annule-la/) } });
    expect(tasks.resumable(id)).toMatchObject({ status: 409, body: { error: expect.stringMatching(/pas encore partie/) } });
    expect(tasks.answer(id, 'x', 'page').status).toBe(409);
    // À l'heure : elle part. `pending` est retiré du disque AVANT le lancement ; les tours suivants ne relancent rien.
    now = T0 + 2 * H; tasks.tick(now);
    expect(f.calls).toHaveLength(1);
    expect(saved(root, id)).toMatchObject({ pending: false, at: T0 + 2 * H, startedAt: T0 + 2 * H, state: null, pid: 5001, timeoutMs: 10 * MIN });
    expect(f.calls[0]!.args.slice(0, 5)).toEqual(['-p', '--output-format', 'json', '--session-id', id]);
    expect(f.calls[0]!.args.slice(-OK.length - 2)).toEqual(['--model', 'sonnet', ...OK]);
    expect(f.calls[0]!.prompt).toContain('Quelles routes ne sont pas testées ?');
    expect(list(tasks)[0]).toMatchObject({ state: 'running', at: T0 + 2 * H }); expect(tasks.running).toBe(1);
    expect(logs[1]).toMatchObject({ headless: 'start', id, at: T0 + 2 * H, lateSeconds: 0, running: 1 });
    now += 5000; tasks.tick(now); tasks.tick(now + 2000); expect(f.calls).toHaveLength(1);
    expect(tasks.cancel(id)).toMatchObject({ status: 409, body: { error: 'cette tâche n\'est plus programmée' } });
    expect(tasks.launchNow(id).status).toBe(409);
    // « Me prévenir à la fin » : à la fin RÉELLE, pas au départ.
    expect(notes).toEqual([]);
    now += 30_000; f.calls[0]!.done(end({ out: out({ structured_output: { state: 'done', summary: 'trois routes' } }) })); await wait();
    expect(saved(root, id)).toMatchObject({ state: 'done', summary: 'trois routes', at: T0 + 2 * H });
    expect(list(tasks)[0]).toMatchObject({ state: 'done', seconds: 35 });
    expect(notes).toHaveLength(1); expect(notes[0]![0]).toMatch(/finie/);
  });
  test('l\'ordre des écritures au départ : le disque dit « partie » AVANT que le process soit lancé', async () => {
    let seen: Task | null = null; const f = fake();
    const spawn: RunSpawn = (exe, args, cwd, prompt, timeoutMs, runDir, pid, errFile) => { seen = saved(join(runDir, '..'), args[4]!); return f.spawn(exe, args, cwd, prompt, timeoutMs, runDir, pid, errFile); };
    let now = T0; const { tasks } = make({ spawn, now: () => now });
    await tasks.start({ kind: 'ticket', text: 'x', at: T0 + H }, 'page');
    now = T0 + H + 500; tasks.tick(now);
    expect(seen).toMatchObject({ pending: false, startedAt: T0 + H + 500, pid: null, state: null });
  });
  test('annulée avant son heure : `cancelled`, rien n\'est lancé, ni alors ni plus tard — et personne n\'est prévenu', async () => {
    const f = fake(); let now = T0; const { tasks, root, notes, logs } = make({ spawn: f.spawn, now: () => now });
    const id = (await tasks.start({ kind: 'ticket', text: 'x', notify: true, at: T0 + H }, 'page')).body.id as string;
    now = T0 + 10 * MIN;
    expect(tasks.cancel(id)).toEqual({ status: 200, body: { id, cancelled: true } });
    expect(saved(root, id)).toMatchObject({ state: 'cancelled', pending: false, endedAt: now, at: T0 + H, error: '' });
    expect(list(tasks)[0]).toMatchObject({ state: 'cancelled', outcome: 'cancelled', seconds: 0 });
    expect(logs.at(-1)).toMatchObject({ headless: 'end', id, state: 'cancelled', seconds: 0 });
    now = T0 + H + MIN; tasks.tick(now); now = T0 + 9 * H; tasks.tick(now);
    expect(f.calls).toHaveLength(0); expect(notes).toEqual([]);
    expect(tasks.cancel(id).status).toBe(409); expect(tasks.launchNow(id).status).toBe(409);
    expect(tasks.resumable(id)).toMatchObject({ status: 409, body: { error: expect.stringMatching(/jamais partie/) } });
    expect(tasks.cancel('0f8fad5b-d9cb-469f-a165-70867728950e').status).toBe(404); expect(tasks.launchNow('pas-un-id').status).toBe(404);
  });
  test('« Lancer maintenant » : elle part sans attendre son heure, une fois ; son heure venue, rien de plus', async () => {
    const f = fake(); let now = T0; const { tasks, root } = make({ spawn: f.spawn, now: () => now });
    const id = (await tasks.start({ kind: 'ticket', text: 'x', at: T0 + 3 * H }, 'page')).body.id as string;
    now = T0 + MIN;
    expect(tasks.launchNow(id)).toEqual({ status: 200, body: { id } });
    expect(f.calls).toHaveLength(1); expect(saved(root, id)).toMatchObject({ pending: false, startedAt: T0 + MIN, at: T0 + 3 * H });
    expect(tasks.launchNow(id).status).toBe(409);
    now = T0 + 3 * H; tasks.tick(now); expect(f.calls).toHaveLength(1);
  });
  test('type retiré, ou refusé, entre la demande et l\'heure : elle ne part pas, et le dit (« lancement impossible », avis)', async () => {
    for (const [refused, why] of [[[], /son type n'est plus déclaré sur ce poste/], [[{ id: 'ticket', why: 'options trop larges' }], /son type est refusé à la lecture du réglage \(options trop larges\)/]] as const) {
      const f = fake(); let now = T0; const root = join(dir, `retire-${++n}`); const notes: string[][] = [];
      const first = new Tasks({ exe: 'claude', root, module: mod(), spawn: f.spawn, now: () => now });
      const id = (await first.start({ kind: 'ticket', text: 'Crée le ticket.', at: T0 + H }, 'page')).body.id as string;
      // Le réglage a changé, le serveur a redémarré : le type « ticket » n'y est plus.
      const tasks = new Tasks({ exe: 'claude', root, module: mod([], [...refused]), spawn: f.spawn, now: () => now, notify: (...a) => notes.push(a) });
      expect(tasks.recover()).toEqual([]);
      expect(list(tasks)[0]).toMatchObject({ id, state: 'scheduled' });
      now = T0 + H; tasks.tick(now);
      expect(f.calls).toHaveLength(0);
      expect(saved(root, id)).toMatchObject({ state: 'nostart', pending: false, endedAt: now, error: expect.stringMatching(why) });
      expect(notes).toHaveLength(1); expect(notes[0]![0]).toMatch(/lancement impossible/); expect(notes[0]![1]).toMatch(why);
      tasks.tick(now + 5000); expect(notes).toHaveLength(1);                 // dit une fois
      // « Lancer maintenant » sur une autre, même réglage : refusé avec la même raison.
      now = T0 + 2 * H; const first2 = new Tasks({ exe: 'claude', root, module: mod(), spawn: f.spawn, now: () => now });
      const id2 = (await first2.start({ kind: 'ticket', text: 'x', at: now + H }, 'page')).body.id as string;
      const again = new Tasks({ exe: 'claude', root, module: mod([], [...refused]), spawn: f.spawn, now: () => now });
      expect(again.launchNow(id2)).toMatchObject({ status: 409, body: { error: expect.stringMatching(why) } });
      expect(f.calls).toHaveLength(0);
    }
  });
  test('le type est RELU au départ : ses options, son délai et son cadre sont ceux de l\'heure du lancement', async () => {
    const f = fake(); let now = T0; const root = join(dir, `relu-${++n}`); const frame = join(dir, `cadre-${n}.md`);
    writeFileSync(frame, 'Cadre du matin.');
    const first = new Tasks({ exe: 'claude', root, module: mod([kind({ promptFile: frame })]), spawn: f.spawn, now: () => now });
    const id = (await first.start({ kind: 'ticket', text: 'x', at: T0 + H }, 'page')).body.id as string;
    writeFileSync(frame, 'Cadre du soir.');
    const tasks = new Tasks({ exe: 'claude', root, module: mod([kind({ promptFile: frame, args: ['--tools', 'Read'], timeoutMinutes: 3 })]), spawn: f.spawn, now: () => now });
    now = T0 + H; tasks.tick(now);
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]!.args.slice(-2)).toEqual(['--tools', 'Read']); expect(f.calls[0]!.prompt).toContain('Cadre du soir.'); expect(f.calls[0]!.prompt).not.toContain('Cadre du matin.');
    expect(saved(root, id).timeoutMs).toBe(3 * MIN);
    // Cadre devenu illisible : une autre tâche ne part pas, et le dit.
    const id2 = (await tasks.start({ kind: 'ticket', text: 'y', at: now + H }, 'page')).body.id as string;
    rmSync(frame); now += H; tasks.tick(now);
    expect(f.calls).toHaveLength(1); expect(saved(root, id2)).toMatchObject({ state: 'nostart', error: expect.stringMatching(/cadre du type illisible/) });
  });
  test('redémarrage prévu : elle attend ; levé, elle part si le retard tient dans les six heures', async () => {
    const f = fake(); let now = T0; const { tasks, root } = make({ spawn: f.spawn, now: () => now });
    const id = (await tasks.start({ kind: 'ticket', text: 'x', at: T0 + H }, 'page')).body.id as string;
    now = T0 + H + MIN; tasks.tick(now, true); tasks.tick(now + 2000, true);
    expect(f.calls).toHaveLength(0); expect(saved(root, id)).toMatchObject({ pending: true, state: null });
    expect(list(tasks)[0]!.state).toBe('scheduled');
    now = T0 + 2 * H; tasks.tick(now, false);
    expect(f.calls).toHaveLength(1); expect(saved(root, id)).toMatchObject({ pending: false, startedAt: now });
  });
  test('une écriture qui échoue au départ : rien n\'est lancé, la tâche reste programmée, le tour suivant réessaie', async () => {
    const f = fake(); let now = T0; const { tasks, root } = make({ spawn: f.spawn, now: () => now });
    const id = (await tasks.start({ kind: 'ticket', text: 'x', at: T0 + H }, 'page')).body.id as string;
    // task.json remplacé par un DOSSIER : l'écriture atomique ne peut pas le remplacer.
    const file = join(root, id, 'task.json'); const kept = readFileSync(file, 'utf8'); rmSync(file); mkdirSync(file);
    now = T0 + H; tasks.tick(now);
    expect(f.calls).toHaveLength(0); expect(list(tasks)[0]!.state).toBe('scheduled');
    expect(tasks.cancel(id).status).toBe(500); expect(list(tasks)[0]!.state).toBe('scheduled');
    rmSync(file, { recursive: true }); writeFileSync(file, kept);
    now += 2000; tasks.tick(now);
    expect(f.calls).toHaveLength(1); expect(saved(root, id)).toMatchObject({ pending: false, startedAt: now });
  });
  test('« une tâche par ligne » et « quand » se combinent : trois programmées pour la même heure, qui partent ensemble', async () => {
    const f = fake(); let now = T0; const { tasks, root } = make({ spawn: f.spawn, now: () => now });
    const r = await tasks.start({ kind: 'ticket', text: '', texts: ['un', 'deux', 'trois'], at: T0 + H }, 'page');
    const ids = r.body.ids as string[];
    expect(r.body).toMatchObject({ id: ids[0], failed: [], at: T0 + H }); expect(ids).toHaveLength(3);
    expect(f.calls).toHaveLength(0); expect(list(tasks).map((t) => t.state)).toEqual(['scheduled', 'scheduled', 'scheduled']);
    expect(tasks.cancel(ids[1]!).status).toBe(200);
    now = T0 + H; tasks.tick(now);
    expect(f.calls).toHaveLength(2); expect(f.calls.map((c) => c.args[4]).sort()).toEqual([ids[0], ids[2]].sort());
    expect(ids.map((id) => saved(root, id).state)).toEqual([null, 'cancelled', null]); expect(tasks.peak).toBe(2);
  });
});

describe('tâche programmée et redémarrage du serveur', () => {
  const T0 = 1_700_000_000_000; const H = 3600e3; const MIN = 60000;
  /** Un serveur programme une tâche pour dans une heure, puis s'arrête ; rend de quoi en démarrer un autre sur les mêmes dossiers. */
  const planned = async (): Promise<{ root: string; id: string; boot: (now: () => number, o?: Partial<TasksOpts>) => { tasks: Tasks; f: ReturnType<typeof fake>; notes: string[][] } }> => {
    const root = join(dir, `programme-${++n}`);
    const first = new Tasks({ exe: 'claude', root, module: mod(), now: () => T0, spawn: async () => { throw new Error('rien ne doit être lancé'); } });
    const id = (await first.start({ kind: 'ticket', text: 'La consigne programmée.', at: T0 + H }, 'page')).body.id as string;
    const boot = (now: () => number, o: Partial<TasksOpts> = {}) => {
      const f = fake(); const notes: string[][] = [];
      return { f, notes, tasks: new Tasks({ exe: 'claude', root, module: mod(), now, spawn: f.spawn, alive: () => false, owns: () => false, pollMs: 10, notify: (...a) => notes.push(a), kill: async () => { throw new Error('rien ne doit être arrêté'); }, ...o }) };
    };
    return { root, id, boot };
  };
  test('redémarré AVANT l\'heure : elle n\'est ni lancée ni dite interrompue au démarrage ; elle part à son heure', async () => {
    const { root, id, boot } = await planned(); let now = T0 + 20 * MIN;
    const { tasks, f, notes } = boot(() => now);
    expect(tasks.recover()).toEqual([]); await wait();
    expect(saved(root, id)).toMatchObject({ state: null, pending: true }); expect(list(tasks)[0]).toMatchObject({ id, state: 'scheduled', at: T0 + H });
    tasks.tick(now); expect(f.calls).toHaveLength(0);
    now = T0 + H + 1000; tasks.tick(now);
    expect(f.calls).toHaveLength(1); expect(f.calls[0]!.prompt).toContain('La consigne programmée.');
    expect(saved(root, id)).toMatchObject({ pending: false, startedAt: now, pid: 5001 }); expect(notes).toEqual([]);
  });
  test('redémarré APRÈS l\'heure, dans les six heures : rattrapée au premier tour de boucle, une fois', async () => {
    const { root, id, boot } = await planned(); const now = T0 + H + LATE_MS;      // six heures de retard, pile
    const { tasks, f } = boot(() => now);
    tasks.recover(); tasks.tick(now); tasks.tick(now);
    expect(f.calls).toHaveLength(1); expect(saved(root, id)).toMatchObject({ pending: false, startedAt: now, at: T0 + H, state: null });
  });
  test('redémarré plus de six heures après : elle ne part pas — « heure dépassée », dans « À toi », avec un avis ; et se relance à la main', async () => {
    const { root, id, boot } = await planned(); const now = T0 + H + LATE_MS + 1000;
    const { tasks, f, notes } = boot(() => now);
    tasks.recover(); tasks.tick(now); tasks.tick(now + 2000);
    expect(f.calls).toHaveLength(0);
    expect(saved(root, id)).toMatchObject({ state: 'nostart', pending: false, endedAt: now, error: expect.stringMatching(/heure dépassée.*six heures/) });
    expect(list(tasks)[0]).toMatchObject({ state: 'nostart', seconds: 0, text: 'La consigne programmée.' });
    expect(notes).toHaveLength(1); expect(notes[0]![1]).toMatch(/heure dépassée/);
    expect(tasks.launchNow(id).status).toBe(409); expect(tasks.seen(id).status).toBe(200);
  });
  test('pas de double lancement : un serveur arrêté ENTRE l\'écriture et le lancement retrouve une tâche partie — il la dit interrompue, il ne la relance pas', async () => {
    const { root, id, boot } = await planned(); let now = T0 + H;
    // Le premier serveur écrit « partie », puis meurt avant que le process n'existe : son lancement ne rend rien.
    const dying = boot(() => now, { spawn: () => new Promise(() => undefined) });
    dying.tasks.tick(now);
    expect(saved(root, id)).toMatchObject({ pending: false, state: null, pid: null });
    now += 30_000;
    const { tasks, f, notes } = boot(() => now);
    await Promise.all(tasks.recover()); tasks.tick(now); tasks.tick(now + H);
    expect(f.calls).toHaveLength(0);
    expect(saved(root, id)).toMatchObject({ state: 'interrupted', pending: false });
    expect(notes).toHaveLength(1); expect(notes[0]![0]).toMatch(/interrompue/);
  });
  test('pas de double lancement : deux tours de boucle au même instant, puis un redémarrage pendant qu\'elle tourne — un seul process', async () => {
    const { root, id, boot } = await planned(); let now = T0 + H;
    const a = boot(() => now); a.tasks.tick(now); a.tasks.tick(now); expect(a.f.calls).toHaveLength(1);
    now += MIN;
    const b = boot(() => now, { alive: (t) => t.id === id });
    b.tasks.recover(); b.tasks.tick(now); b.tasks.tick(now + 2000);
    expect(b.f.calls).toHaveLength(0); expect(list(b.tasks)[0]).toMatchObject({ id, state: 'running' }); expect(saved(root, id).pending).toBe(false);
  });
  test('un serveur qui ne lance pas (lecture seule, à côté) la montre programmée, ne la lance jamais et ne peut pas l\'annuler', async () => {
    const { root, id, boot } = await planned(); const now = T0 + 2 * H;
    const { tasks, f } = boot(() => now, { noRun: 'lecture seule' });
    expect(tasks.recover()).toEqual([]); tasks.tick(now);
    expect(f.calls).toHaveLength(0); expect(saved(root, id).pending).toBe(true);
    expect(list(tasks)[0]).toMatchObject({ state: 'scheduled' }); expect((tasks.view(48) as { canRun: boolean }).canRun).toBe(false);
    expect(tasks.cancel(id)).toEqual({ status: 409, body: { error: 'lecture seule' } }); expect(tasks.launchNow(id).status).toBe(409);
    expect(tasks.cancel('0f8fad5b-d9cb-469f-a165-70867728950e').status).toBe(404);
  });
  test('la liste garde une tâche programmée hors de la fenêtre ; la garde ne la retire jamais ; un task.json sans heure n\'est pas « programmé »', async () => {
    const root = join(dir, `fenetre-${++n}`); const ID = 'aaaaaaaa-0000-0000-0000-00000000aaaa'; const now = T0;
    mkdirSync(join(root, ID), { recursive: true });
    writeFileSync(join(root, ID, 'task.json'), JSON.stringify({ v: 1, id: ID, kind: { id: 'ticket', label: 'Créer un ticket', icon: '🎫' }, text: 'dans six jours', cwd: dir, by: 'page', startedAt: now - 100 * H, timeoutMs: 60000, pid: null, at: now + 44 * H, pending: true }));
    const tasks = new Tasks({ exe: 'claude', root, module: mod(), now: () => now, spawn: async () => { throw new Error('rien ne doit être lancé'); } });
    expect(list(tasks).map((t) => [t.id, t.state])).toEqual([[ID, 'scheduled']]);
    expect(await tasks.sweep()).toBe(0); expect(existsSync(join(root, ID, 'task.json'))).toBe(true);
    expect(readTask(JSON.stringify({ id: ID, kind: { id: 'read' }, startedAt: 5, pending: true }))).toMatchObject({ pending: false, at: null });
    expect(readTask(JSON.stringify({ id: ID, kind: { id: 'read' }, startedAt: 5, pending: true, at: 9, state: 'cancelled' }))).toMatchObject({ pending: false, at: 9, state: 'cancelled' });
    expect(taskState({ state: null, resumedAt: null, pending: true }, false)).toBe('scheduled'); expect(taskState({ state: 'cancelled', resumedAt: null }, false)).toBe('cancelled');
  });
});
