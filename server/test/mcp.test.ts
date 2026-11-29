// Serveurs MCP d'une session : repli du transcript (mcp.ts : outils ajoutés et retirés, serveurs en connexion, à
// authentifier, en échec, /compact), groupes tirés de la configuration, lecture incrémentale, et affichage (fonctions
// pures d'app.js, exécutées seules).
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { mcpIsHidden, parseMcpHidden } from '../src/mcp.ts';
import { applyMcpLine, cleanError, emptyConfig, mcpConfig, McpConfigReader, projectRoot, mcpDown, mcpKey, McpScan, mcpServers, newFold, type McpFold } from '../src/mcp.ts';
import { ClaudeJson, trustKey } from '../src/trust.ts';
import { PAGE_DIR } from './helpers.ts';
import { pageSource } from './page-source.ts';

const dir = mkdtempSync(join(tmpdir(), 'sd-mcp-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

let clock = Date.UTC(2026, 10, 20, 9, 0);
const ts = (): string => new Date(clock += 60_000).toISOString();
const delta = (o: Record<string, unknown>): string => JSON.stringify({ parentUuid: 'x', isSidechain: false, attachment: { type: 'deferred_tools_delta', addedNames: [], removedNames: [], ...o }, type: 'attachment', timestamp: ts() });
const instr = (added: string[], removed: string[] = []): string => JSON.stringify({ parentUuid: 'x', isSidechain: false, attachment: { type: 'mcp_instructions_delta', addedNames: added, addedBlocks: added.map((n) => '## ' + n), removedNames: removed }, type: 'attachment', timestamp: ts() });
const org = (uuid: string): string => JSON.stringify({ parentUuid: 'x', isSidechain: false, attachment: { type: 'credential_org', organizationUuid: uuid }, type: 'attachment', timestamp: ts() });
const compact = (): string => JSON.stringify({ parentUuid: null, isSidechain: false, type: 'system', subtype: 'compact_boundary', content: 'Conversation compacted', timestamp: ts() });
const said = (text: string): string => JSON.stringify({ parentUuid: 'x', isSidechain: false, type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] }, timestamp: ts() });
const tools = (server: string, ...names: string[]): string[] => names.map((n) => `mcp__${mcpKey(server)}__${n}`);
const M365 = 'claude.ai Microsoft 365';
const fold = (...lines: string[]): McpFold => { const f = newFold(); for (const l of lines) applyMcpLine(f, l); return f; };
const byName = (f: McpFold, c = emptyConfig()) => Object.fromEntries(mcpServers(f, c).map((s) => [s.name, s]));

describe('repli du transcript', () => {
  test('clé d\'un serveur = son nom dans celui de ses outils', () => {
    expect(mcpKey(M365)).toBe('claude_ai_Microsoft_365');
    expect(mcpKey('plugin:datadog:mcp')).toBe('plugin_datadog_mcp');
    expect(mcpKey('crm-demo')).toBe('crm-demo');
    // connecteur claude.ai : les `_` qui se suivent sont fusionnés, ceux des bords retirés (comme Claude Code)
    expect(mcpKey('claude.ai Acme & CRM')).toBe('claude_ai_Acme_CRM');
    expect(mcpKey('claude.ai Acme - CRM')).toBe('claude_ai_Acme_-_CRM');
    expect(mcpKey('claude.ai Démo (test)')).toBe('claude_ai_D_mo_test');
    expect(mcpKey('crm  demo')).toBe('crm__demo');                            // pas pour les autres
    const f = fold(delta({ addedNames: ['mcp__claude_ai_Acme_CRM__a'] }), instr(['claude.ai Acme & CRM']));
    expect(mcpServers(f, emptyConfig()).map((x) => x.name)).toEqual(['claude.ai Acme & CRM']);   // une seule ligne
  });

  test('connecté, en connexion, puis connecté', () => {
    const f = fold(
      delta({ addedNames: ['WebFetch', ...tools('crm-demo', 'whoami', 'search')], pendingMcpServers: [M365] }),
    );
    expect(byName(f)[M365]).toMatchObject({ status: 'pending', alert: false });
    expect(byName(f)['crm-demo']).toMatchObject({ status: 'connected', tools: 2, group: 'other' });
    applyMcpLine(f, delta({ addedNames: tools(M365, 'outlook_email_search', 'teams_list_chats'), pendingMcpServers: [] }));
    expect(byName(f)[M365]).toMatchObject({ status: 'connected', tools: 2, group: 'claudeai', alert: false });
    expect(mcpDown(f)).toEqual([]);
  });

  test('tous ses outils retirés : déconnecté et signalé, depuis quand ; revenu : plus signalé', () => {
    const f = fold(delta({ addedNames: tools(M365, 'a', 'b') }));
    const lost = delta({ removedNames: tools(M365, 'a', 'b') }), at = clock;
    applyMcpLine(f, lost);
    expect(byName(f)[M365]).toMatchObject({ status: 'lost', tools: 0, alert: true, lostAt: at });
    expect(mcpDown(f)).toEqual([M365]);
    applyMcpLine(f, delta({ addedNames: tools(M365, 'a', 'b') }));
    expect(byName(f)[M365]).toMatchObject({ status: 'connected', alert: false, lostAt: null });
  });

  test('une partie des outils retirée : toujours connecté', () => {
    const f = fold(delta({ addedNames: tools(M365, 'a', 'b') }), delta({ removedNames: tools(M365, 'a') }));
    expect(byName(f)[M365]).toMatchObject({ status: 'connected', tools: 1 });
  });

  test('à authentifier : signalé seulement s\'il a été connecté plus tôt dans la session', () => {
    const jamais = fold(delta({ addedNames: tools('plugin:demo:tickets', 'authenticate', 'complete_authentication') }));
    expect(byName(jamais)['plugin:demo:tickets']).toMatchObject({ status: 'needs-auth', group: 'plugin', tools: 0, alert: false });
    const expire = fold(
      delta({ addedNames: tools('claude.ai Calendrier', 'list_events', 'create_event') }),
      delta({ removedNames: tools('claude.ai Calendrier', 'list_events', 'create_event'), addedNames: tools('claude.ai Calendrier', 'authenticate'), needsAuthMcpServers: ['claude.ai Calendrier'] }),
    );
    expect(byName(expire)['claude.ai Calendrier']).toMatchObject({ status: 'needs-auth', alert: true });
    expect(mcpDown(expire)).toEqual(['claude.ai Calendrier']);
  });

  test('en échec dès le départ (plugin qui échoue à chaque démarrage) : montré, jamais signalé', () => {
    const f = fold(delta({ failedMcpServers: [{ name: 'plugin:demo:data', errorCode: 'ENDPOINT_NOT_FOUND', error: 'MCP endpoint not found at https://example.com' }] }));
    expect(byName(f)['plugin:demo:data']).toMatchObject({ status: 'failed', alert: false, error: 'MCP endpoint not found at https://example.com' });
    expect(mcpDown(f)).toEqual([]);
  });

  test('en échec après avoir été connecté : signalé', () => {
    const f = fold(delta({ addedNames: tools('plugin:demo:data', 'a') }),
      delta({ removedNames: tools('plugin:demo:data', 'a'), failedMcpServers: [{ name: 'plugin:demo:data', error: 'connexion refusée' }] }));
    expect(byName(f)['plugin:demo:data']).toMatchObject({ status: 'failed', alert: true });
    expect(mcpDown(f)).toEqual(['plugin:demo:data']);
  });

  test('message d\'erreur : ni identifiants ni paramètres d\'une URL', () => {
    expect(cleanError('MCP endpoint not found at https://user:secret@example.com/mcp?api_key=abc&x=1 (404)'))
      .toBe('MCP endpoint not found at https://example.com/mcp?… (404)');
    expect(cleanError('timeout')).toBe('timeout');
    const f = fold(delta({ failedMcpServers: [{ name: 'crm-demo', error: 'échec sur https://example.com/mcp?token=abc' }] }));
    expect(byName(f)['crm-demo']!.error).toBe('échec sur https://example.com/mcp?…');
  });

  test('outils retirés exprès (bloqués, retirés de la configuration) : « retiré », jamais signalé', () => {
    const bloque = fold(delta({ addedNames: tools('docs-demo', 'a', 'b') }), delta({ removedNames: tools('docs-demo', 'a', 'b'), removedByBlock: tools('docs-demo', 'a') }));
    expect(byName(bloque)['docs-demo']).toMatchObject({ status: 'removed', alert: false });
    const retire = fold(delta({ addedNames: tools(M365, 'a') }),
      delta({ removedNames: tools(M365, 'a'), retractedTools: [{ name: 'Artifact', cause: 'replaced' }, { name: tools(M365, 'a')[0], cause: 'not_configured' }] }));
    expect(byName(retire)[M365]).toMatchObject({ status: 'removed', alert: false });
    applyMcpLine(retire, delta({ addedNames: tools(M365, 'a') }));
    expect(byName(retire)[M365]!.status).toBe('connected');
  });

  test('connecté puis disparu et déclaré nulle part (configuration lue) : retiré de la configuration, pas déconnecté', () => {
    const f = fold(delta({ addedNames: [...tools('ancien-demo', 'a'), ...tools('crm-demo', 'a'), ...tools(M365, 'a')] }),
      delta({ removedNames: [...tools('ancien-demo', 'a'), ...tools('crm-demo', 'a'), ...tools(M365, 'a')] }));
    const c = { ...emptyConfig(), user: ['crm-demo'], files: { user: 'C:/demo/.claude.json', project: null } };
    expect(mcpServers(f, c).map((s) => `${s.name}/${s.status}/${s.alert}`)).toEqual(['crm-demo/lost/true', `${M365}/lost/true`, 'ancien-demo/removed/false']);
    expect(byName(f)['ancien-demo']!.status).toBe('lost');                    // configuration non lue : on ne peut pas le dire
  });

  test('changement de compte : les serveurs de l’ancien compte qui s’en vont sont « retirés », jamais signalés', () => {
    const A = '00000000-0000-4000-8000-00000000000a', B = '00000000-0000-4000-8000-00000000000b';
    const f = fold(org(A), delta({ addedNames: [...tools(M365, 'a'), ...tools('claude.ai Drive', 'a'), ...tools('crm-demo', 'a')] }), org(B),
      delta({}),                                                                // un tour plus tard : rien encore
      delta({ removedNames: [...tools(M365, 'a'), ...tools('claude.ai Drive', 'a')], addedNames: tools('claude.ai Drive', 'authenticate') }));
    expect(byName(f)[M365]).toMatchObject({ status: 'removed', why: 'account', alert: false });
    expect(byName(f)['claude.ai Drive']).toMatchObject({ status: 'removed', why: 'account', alert: false });   // pas « à authentifier »
    expect(mcpDown(f)).toEqual([]);
    // reconnecté sous le nouveau compte, puis tombé : une vraie panne
    applyMcpLine(f, delta({ addedNames: tools(M365, 'a') }));
    expect(byName(f)[M365]!.status).toBe('connected');
    applyMcpLine(f, delta({ removedNames: tools(M365, 'a') }));
    expect(byName(f)[M365]).toMatchObject({ status: 'lost', why: null, alert: true });
    // resté connecté pendant le changement puis tombé : toujours compté comme l'ancien compte (il s'était connecté sous A)
    applyMcpLine(f, delta({ removedNames: tools('crm-demo', 'a') }));
    expect(byName(f)['crm-demo']).toMatchObject({ status: 'removed', why: 'account' });
  });

  test('même compte, ou compte inconnu : une perte reste une panne', () => {
    const A = '00000000-0000-4000-8000-00000000000a';
    expect(byName(fold(org(A), delta({ addedNames: tools(M365, 'a') }), org(A), delta({ removedNames: tools(M365, 'a') })))[M365]!.status).toBe('lost');
    expect(byName(fold(delta({ addedNames: tools(M365, 'a') }), org(A), delta({ removedNames: tools(M365, 'a') })))[M365]!.status).toBe('lost');
  });

  test('désactivé par /mcp disable en cours de session : « désactivé », jamais signalé', () => {
    const f = fold(delta({ addedNames: tools('notes-demo', 'a') }), delta({ removedNames: tools('notes-demo', 'a') }));
    const c = { ...emptyConfig(), user: ['notes-demo'], disabled: ['notes-demo'] };
    expect(byName(f, c)['notes-demo']).toMatchObject({ status: 'disabled', alert: false });
    expect(mcpDown(f, c)).toEqual([]);
  });

  test('les listes de serveurs sont l\'état du moment : un champ absent vaut liste vide', () => {
    const f = fold(delta({ pendingMcpServers: [M365] }), delta({ addedNames: tools('crm-demo', 'a') }));
    expect(byName(f)[M365]).toBeUndefined();               // nommé une fois, jamais connecté, déclaré nulle part : pas de ligne
    const c = { ...emptyConfig(), user: [M365] };
    expect(byName(f, c)[M365]).toMatchObject({ status: 'absent', alert: false });   // déclaré : « non chargé »
  });

  test('après un /compact, l\'annonce complète (sans listes de serveurs) garde les listes d\'avant', () => {
    const f = fold(
      delta({ addedNames: tools('crm-demo', 'a'), failedMcpServers: [{ name: 'plugin:demo:data', error: 'refusé' }], needsAuthMcpServers: ['plugin:demo:tickets'] }),
      compact(),
      delta({ addedNames: tools('crm-demo', 'a') }),
    );
    expect(byName(f)['plugin:demo:data']).toMatchObject({ status: 'failed', error: 'refusé' });
    expect(byName(f)['plugin:demo:tickets']!.status).toBe('needs-auth');
    applyMcpLine(f, delta({ failedMcpServers: [] }));      // le delta suivant porte de nouveau les listes : elles font foi
    expect(byName(f)['plugin:demo:data']).toBeUndefined();
  });

  test('consignes publiées mais outils tous perdus, ou à authentifier : plus « connecté »', () => {
    const expire = fold(instr([M365]), delta({ addedNames: tools(M365, 'a') }),
      delta({ removedNames: tools(M365, 'a'), addedNames: tools(M365, 'authenticate'), needsAuthMcpServers: [M365] }));
    expect(byName(expire)[M365]).toMatchObject({ status: 'needs-auth', alert: true });
    const perdu = fold(instr([M365]), delta({ addedNames: tools(M365, 'a') }), delta({ removedNames: tools(M365, 'a') }));
    expect(byName(perdu)[M365]).toMatchObject({ status: 'lost', alert: true });
  });

  test('après un /compact, la nouvelle annonce remplace la liste (un serveur absent de l\'annonce est déconnecté)', () => {
    const f = fold(
      delta({ addedNames: [...tools(M365, 'a'), ...tools('crm-demo', 'a')] }),
      compact(),
    );
    expect(byName(f)[M365]!.status).toBe('connected');            // rien n'est oublié avant l'annonce suivante
    applyMcpLine(f, delta({ addedNames: tools('crm-demo', 'a') }));
    expect(byName(f)[M365]).toMatchObject({ status: 'lost', alert: true });
    expect(byName(f)[M365]!.lostAt).toBeTypeOf('number');                     // avec son heure, comme hors /compact
    expect(byName(f)['crm-demo']!.status).toBe('connected');
  });

  test('un serveur qui ne publie que des consignes compte comme connecté ; ses consignes retirées : déconnecté', () => {
    const f = fold(instr(['docs-demo']));
    expect(byName(f)['docs-demo']).toMatchObject({ status: 'connected', tools: 0 });
    applyMcpLine(f, instr([], ['docs-demo']));
    expect(byName(f)['docs-demo']).toMatchObject({ status: 'lost', alert: true });
  });

  test('lignes ignorées : sous-agent, citation dans un message, JSON cassé', () => {
    const side = JSON.stringify({ parentUuid: 'x', isSidechain: true, attachment: { type: 'deferred_tools_delta', addedNames: tools(M365, 'a') }, type: 'attachment', timestamp: ts() });
    const f = fold(side, said(delta({ addedNames: tools(M365, 'a') })), '{"type":"attachment","attachment":{"type":"deferred_tools_delta"');
    expect(mcpServers(f, emptyConfig())).toEqual([]);
  });

  test('un nom de serveur qui contient « __ » : ses outils vont au serveur connu, pas à une coupure au premier « __ »', () => {
    const f = fold(delta({ addedNames: ['mcp__crm__demo__whoami', 'mcp__crm__demo__search'] }));
    expect(Object.keys(byName(f))).toEqual(['crm']);                          // inconnu : coupure au premier « __ »
    const g = fold(instr(['crm  demo']), delta({ addedNames: ['mcp__crm__demo__whoami', 'mcp__crm__demo__search'] }));
    expect(mcpServers(g, emptyConfig()).map((x) => `${x.name}/${x.status}/${x.tools}`)).toEqual(['crm  demo/connected/2']);
    const h = fold(delta({ addedNames: ['mcp__crm__demo__authenticate'], needsAuthMcpServers: ['crm  demo'] }));
    expect(mcpServers(h, emptyConfig()).map((x) => `${x.name}/${x.status}`)).toEqual(['crm  demo/needs-auth']);
  });

  test('nom lisible d\'un serveur connu seulement par ses outils', () => {
    const f = fold(delta({ addedNames: [...tools(M365, 'a'), 'mcp__plugin_datadog_mcp__search', 'mcp__claude-in-chrome__navigate'] }));
    expect(mcpServers(f, emptyConfig()).map((s) => [s.name, s.group])).toEqual([
      [M365, 'claudeai'], ['plugin:datadog:mcp', 'plugin'], ['claude-in-chrome', 'builtin'],
    ]);
  });
});

describe('serveurs masqués (ui.mcpHidden)', () => {
  test('motif = nom affiché, sans égard à la casse ; * vaut n\'importe quelle suite', () => {
    expect(mcpIsHidden('plugin:demo:notes', ['plugin:demo:*'])).toBe(true);
    expect(mcpIsHidden('plugin:autre:notes', ['plugin:demo:*'])).toBe(false);
    expect(mcpIsHidden('claude.ai Agenda', ['CLAUDE.AI agenda'])).toBe(true);
    expect(mcpIsHidden('claudeXai Agenda', ['claude.ai Agenda'])).toBe(false);       // le point n'est pas un joker
    expect(mcpIsHidden('claude.ai Agenda partagé', ['claude.ai Agenda'])).toBe(false); // nom entier
    expect(mcpIsHidden('a(b)[c]', ['a(b)[c]'])).toBe(true);
    expect(mcpIsHidden('crm-demo', [])).toBe(false);
  });
  test('réglage : chaînes non vides de 100 caractères au plus, 50 au plus, sans doublon', () => {
    expect(parseMcpHidden([' plugin:demo:* ', '', 3, null, 'plugin:demo:*', 'x'.repeat(101), 'crm-demo'])).toEqual(['plugin:demo:*', 'crm-demo']);
    expect(parseMcpHidden('plugin:demo:*')).toEqual([]);
    expect(parseMcpHidden(Array.from({ length: 60 }, (_, i) => 's' + i))).toHaveLength(50);
  });
  test('un serveur masqué n\'est ni listé ni signalé, même tombé en cours de session', () => {
    const f = fold(delta({ addedNames: [...tools(M365, 'a'), ...tools('plugin:demo:notes', 'a'), ...tools('crm-demo', 'a')], needsAuthMcpServers: ['plugin:demo:agenda'] }),
      delta({ removedNames: [...tools(M365, 'a'), ...tools('plugin:demo:notes', 'a')], needsAuthMcpServers: ['plugin:demo:agenda'] }));
    expect(mcpServers(f, emptyConfig()).map((s) => s.name).sort()).toEqual([M365, 'crm-demo', 'plugin:demo:agenda', 'plugin:demo:notes']);
    expect(mcpDown(f).sort()).toEqual([M365, 'plugin:demo:notes']);
    const hide = ['plugin:demo:*'];
    expect(mcpServers(f, emptyConfig(), hide).map((s) => s.name).sort()).toEqual([M365, 'crm-demo']);
    expect(mcpDown(f, emptyConfig(), hide)).toEqual([M365]);
  });
});

describe('groupes, d\'après la configuration', () => {
  const claudeJson = {
    mcpServers: { 'crm-demo': { type: 'http', url: 'https://example.com/mcp', headers: { Authorization: 'jamais lu' } } },
    projects: {
      'C:/code/demo': { mcpServers: { 'paiement-demo': { type: 'http', url: 'https://example.com/pay' } }, disabledMcpServers: ['vieux-demo'] },
      'C:/code/autre': { mcpServers: { 'ailleurs': {} } },
    },
  };
  test('utilisateur, local (dossier exact, toute forme de chemin), projet, désactivé', () => {
    const c = mcpConfig(claudeJson, 'C:\\code\\demo\\', { mcpServers: { 'projet-demo': {} } });
    expect(c).toMatchObject({ user: ['crm-demo'], local: ['paiement-demo'], project: ['projet-demo'], disabled: ['vieux-demo'] });
    expect(JSON.stringify(c)).not.toContain('jamais lu');
    expect(mcpConfig(claudeJson, 'C:\\code\\demo\\sous', undefined).local).toEqual([]);
  });
  test('liste complète : déclarés jamais annoncés compris, rangés dans l\'ordre de /mcp', () => {
    const c = mcpConfig(claudeJson, 'C:\\code\\demo', { mcpServers: { 'projet-demo': {} } });
    const f = fold(delta({ addedNames: [...tools('crm-demo', 'a'), ...tools(M365, 'a'), ...tools('paiement-demo', 'authenticate')] }));
    expect(mcpServers(f, c).map((s) => `${s.group}/${s.name}/${s.status}`)).toEqual([
      'local/paiement-demo/needs-auth', 'project/projet-demo/absent', 'user/crm-demo/connected', `claudeai/${M365}/connected`,
    ]);
    expect(byName(fold(), c)['vieux-demo']).toBeUndefined();               // désactivé ET jamais déclaré ailleurs : rien
  });
  test('configuration illisible : tout est accepté sans erreur', () => {
    expect(mcpConfig(undefined, null, undefined)).toMatchObject({ user: [], local: [], project: [] });
    expect(mcpConfig({ projects: 'x', mcpServers: [] }, 'C:\\x', 42)).toMatchObject({ user: [], local: [], project: [] });
  });
});

describe('McpConfigReader : configuration lue sur disque', () => {
  test('serveurs locaux : rangés sous la racine du dépôt principal (worktree, sous-dossier), sinon sous le dossier', () => {
    const d = join(dir, 'cfg-depot'), repo = join(d, 'repo'), wt = join(d, 'repo', '.claude', 'worktrees', 'essai');
    mkdirSync(join(repo, '.git', 'worktrees', 'essai'), { recursive: true }); mkdirSync(join(wt, 'web'), { recursive: true });
    writeFileSync(join(wt, '.git'), `gitdir: ${join(repo, '.git', 'worktrees', 'essai')}\n`);
    writeFileSync(join(repo, '.git', 'worktrees', 'essai', 'commondir'), '../..\n');
    mkdirSync(join(d, 'hors-depot'), { recursive: true });
    expect(trustKey(projectRoot(join(wt, 'web')))).toBe(trustKey(repo));
    expect(trustKey(projectRoot(join(repo)))).toBe(trustKey(repo));
    const cj = join(d, '.claude.json');
    writeFileSync(cj, JSON.stringify({ projects: { [repo.replace(/\\/g, '/')]: { mcpServers: { 'paiement-demo': {} }, disabledMcpServers: ['notes-demo'] } } }));
    const c = new McpConfigReader(new ClaudeJson(() => cj), () => null).read(join(wt, 'web'));
    expect(c).toMatchObject({ local: ['paiement-demo'], disabled: ['notes-demo'] });
    // hors dépôt : la clé est le dossier lui-même (projectRoot remonte jusqu'à la racine sans trouver de .git)
    expect(mcpConfig({ projects: { 'C:/x/y': { mcpServers: { a: {} } } } }, ['C:/x', 'C:\\x\\y'], undefined).local).toEqual(['a']);
  });
  test('.claude.json : la boucle MCP se contente d’un contenu de moins de 30 s, la vérification d’un lancement le relit', () => {
    const d = join(dir, 'cfg-frais'); mkdirSync(d, { recursive: true });
    const cj = join(d, '.claude.json'); writeFileSync(cj, JSON.stringify({ mcpServers: { 'a-demo': {} } }));
    const src = new ClaudeJson(() => cj), r = new McpConfigReader(src, () => null);
    expect(r.read(d).user).toEqual(['a-demo']);
    writeFileSync(cj, JSON.stringify({ mcpServers: { 'a-demo': {}, 'b-demo': {} } }));
    expect(r.read(d).user).toEqual(['a-demo']);                              // pas relu à chaque tour
    expect(Object.keys((src.read() as { mcpServers: object }).mcpServers)).toEqual(['a-demo', 'b-demo']);   // relu sur demande
    expect(r.read(d).user).toEqual(['a-demo', 'b-demo']);
  });
  test('.claude.json illisible : rien n\'est « connu », un serveur tombé reste déconnecté (pas « retiré »)', () => {
    const d = join(dir, 'cfg-illisible'); mkdirSync(d, { recursive: true });
    const cj = join(d, '.claude.json'); writeFileSync(cj, '{"mcpServers": {"crm-demo"');   // en cours d'écriture
    const c = new McpConfigReader(new ClaudeJson(() => cj), () => null).read(d);
    expect(c.files.user).toBeNull();
    const f = fold(delta({ addedNames: tools('crm-demo', 'a') }), delta({ removedNames: tools('crm-demo', 'a') }));
    expect(byName(f, c)['crm-demo']).toMatchObject({ status: 'lost', alert: true });
  });
  test('déclarés ailleurs : .mcp.json d\'un dossier parent, configuration gérée — jamais « retirés »', () => {
    const d = join(dir, 'cfg-parents'), sous = join(d, 'app', 'web'); mkdirSync(sous, { recursive: true });
    const cj = join(d, '.claude.json'); writeFileSync(cj, JSON.stringify({ mcpServers: {} }));
    writeFileSync(join(d, '.mcp.json'), JSON.stringify({ mcpServers: { 'parent-demo': {} } }));
    writeFileSync(join(d, 'app', '.mcp.json'), JSON.stringify({ mcpServers: { 'proche-demo': {} } }));
    const gere = join(d, 'managed-mcp.json'); writeFileSync(gere, JSON.stringify({ mcpServers: { 'gere-demo': {} } }));
    const c = new McpConfigReader(new ClaudeJson(() => cj), () => gere).read(sous);
    expect(c).toMatchObject({ project: ['proche-demo', 'parent-demo'], managed: ['gere-demo'], files: { user: cj, project: join(d, 'app', '.mcp.json') } });
    const all = ['parent-demo', 'gere-demo', 'inconnu-demo'];
    const f = fold(delta({ addedNames: all.flatMap((n) => tools(n, 'a')) }), delta({ removedNames: all.flatMap((n) => tools(n, 'a')) }));
    expect(mcpServers(f, c).map((x) => `${x.name}/${x.status}`)).toEqual(['parent-demo/lost', 'proche-demo/absent', 'gere-demo/lost', 'inconnu-demo/removed']);
  });
});

describe('McpScan : lecture incrémentale', () => {
  test('ne relit que la suite ; une ligne coupée attend sa fin ; fichier réécrit : reprise du début', () => {
    const p = join(dir, 'session.jsonl');
    writeFileSync(p, delta({ addedNames: tools(M365, 'a') }) + '\n' + said('bonjour') + '\n');
    const scan = new McpScan();
    expect(mcpServers(scan.fold(p), emptyConfig()).map((s) => s.status)).toEqual(['connected']);
    const lost = delta({ removedNames: tools(M365, 'a') });
    appendFileSync(p, lost.slice(0, 50));
    expect(mcpDown(scan.fold(p))).toEqual([]);
    appendFileSync(p, lost.slice(50) + '\n');
    expect(mcpDown(scan.fold(p))).toEqual([M365]);
    writeFileSync(p, delta({ addedNames: tools('crm-demo', 'a') }) + '\n');
    expect(mcpServers(scan.fold(p), emptyConfig()).map((s) => s.name)).toEqual(['crm-demo']);
  });
  test('peek : l\'état déjà lu et le dossier de la session, sans rien lire', () => {
    const scan = new McpScan(), p = join(dir, 'peek.jsonl');
    writeFileSync(p, delta({ addedNames: tools(M365, 'a') }) + '\n');
    expect(scan.peek(p)).toBeNull();
    scan.fold(p, undefined, 'C:\\code\\demo');
    appendFileSync(p, delta({ removedNames: tools(M365, 'a') }) + '\n');
    expect(mcpDown(scan.peek(p)!.fold)).toEqual([]);                            // peek ne lit pas la suite
    expect(scan.peek(p)!.cwd).toBe('C:\\code\\demo');
    expect(mcpDown(scan.fold(p))).toEqual([M365]);
    expect(scan.peek(p)!.cwd).toBe('C:\\code\\demo');                         // gardé quand l'appelant ne le redonne pas
  });
  test('un transcript que la boucle ne lit plus est oublié des deux lecteurs, puis relu en entier s’il revient', () => {
    const scan = new McpScan(0), p = join(dir, 'oubli.jsonl'), q = join(dir, 'autre.jsonl');
    writeFileSync(p, delta({ addedNames: tools(M365, 'a') }) + '\n'); writeFileSync(q, '');
    scan.fold(p);
    const t0 = Date.now(); while (Date.now() === t0) { /* une milliseconde passe */ }
    scan.fold(q);                                                               // p n'est plus lu : oublié
    expect(scan.peek(p)).toBeNull();
    expect(mcpServers(scan.fold(p), emptyConfig()).map((x) => x.status)).toEqual(['connected']);   // relu depuis le début
  });
  test('une seule lecture du transcript pour les tâches planifiées et les serveurs MCP', () => {
    const scan = new McpScan(), p = join(dir, 'partage.jsonl');
    const cron = JSON.stringify({ type: 'assistant', isSidechain: false, timestamp: ts(), message: { content: [{ type: 'tool_use', id: 't1', name: 'CronCreate', input: { cron: '0 9 * * *', prompt: 'x' } }] } });
    writeFileSync(p, delta({ addedNames: tools(M365, 'a') }) + '\n' + cron + '\n');
    const lines = scan.scan.lines(p);                                           // lu par le lecteur des tâches planifiées…
    expect(lines.some((l) => l.includes('CronCreate'))).toBe(true);
    expect(mcpServers(scan.peek(p)!.fold, emptyConfig()).map((x) => x.status)).toEqual(['connected']);   // …replié au passage
  });
  test('transcript absent : rien, sans erreur', () => {
    expect(mcpServers(new McpScan().fold(join(dir, 'absent.jsonl')), emptyConfig())).toEqual([]);
  });
});

describe('page : ce qui s\'affiche', () => {
  const js = pageSource().replace(/\r\n/g, '\n');
  const cutFn = (name: string): string => { const m = new RegExp(`\\nfunction ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js); if (!m) throw new Error(`${name} introuvable dans la page`); return m[0]; };
  const cutConst = (name: string): string => { const m = new RegExp(`\\nconst ${name} = [^\\n]*\\n`).exec(js); if (!m) throw new Error(`${name} introuvable dans la page`); return m[0]; };
  const consts = ['MCP_ORDER', 'mcpBad', 'mcpShort'], fns = ['mcpStatusText', 'mcpLine', 'mcpGroups', 'mcpSummary', 'mcpOkLine', 'mcpDownTag', 'mcpFix'];
  const page = new Function('LOCALE', [...consts.map(cutConst), ...fns.map(cutFn)].join('\n') + `\nreturn { ${fns.join(', ')} };`)('fr-FR') as Record<string, (...a: any[]) => any>;
  const srv = (o: Record<string, unknown>) => ({ name: 'crm-demo', group: 'user', status: 'connected', tools: 30, error: null, lostAt: null, alert: false, ...o });

  test('ligne d\'un serveur', () => {
    expect(page.mcpLine!(srv({}))).toBe('✔ crm-demo · connecté · 30 outils');
    expect(page.mcpLine!(srv({ tools: 1 }))).toBe('✔ crm-demo · connecté · 1 outil');
    expect(page.mcpLine!(srv({ name: M365, status: 'lost', tools: 0, alert: true, lostAt: Date.UTC(2026, 10, 20, 12, 4) }))).toMatch(/^✘ claude\.ai Microsoft 365 · déconnecté · depuis le 20\/11/);
    expect(page.mcpLine!(srv({ status: 'failed', tools: 0, error: 'endpoint introuvable' }))).toBe('✘ crm-demo · échec · endpoint introuvable');
    expect(page.mcpLine!(srv({ status: 'needs-auth', tools: 0 }))).toBe('🔑 crm-demo · à authentifier');
    expect(page.mcpLine!(srv({ status: 'pending', tools: 0 }))).toBe('… crm-demo · connexion en cours');
  });
  test('groupes non vides, dans l\'ordre de /mcp', () => {
    const g = page.mcpGroups!([srv({ name: 'b', group: 'plugin' }), srv({ name: 'a', group: 'claudeai' }), srv({ name: 'c', group: 'local' }), srv({ name: 'd', group: 'plugin' })]);
    expect(g.map((x: { label: string; servers: { name: string }[] }) => x.label + ':' + x.servers.map((s) => s.name).join(','))).toEqual(['Local:c', 'claude.ai:a', 'Plugins:b,d']);
  });
  test('résumé : les serveurs tombés d\'abord', () => {
    // un ou deux serveurs à authentifier sont nommés ; au-delà, leur nombre
    expect(page.mcpSummary!([srv({}), srv({ name: 'x' }), srv({ name: 'p', status: 'needs-auth' })])).toBe('🔌 MCP · 2 connectés · 🔑 p à authentifier');
    expect(page.mcpSummary!([srv({}), srv({ name: 'p', status: 'needs-auth' }), srv({ name: 'claude.ai Agenda', status: 'needs-auth' })])).toBe('🔌 MCP · 1 connecté · 🔑 p, Agenda à authentifier');
    expect(page.mcpSummary!([srv({}), ...['p', 'q', 'r'].map((name) => srv({ name, status: 'needs-auth' }))])).toBe('🔌 MCP · 1 connecté · 3 à authentifier');
    expect(page.mcpSummary!([srv({}), srv({ name: M365, status: 'lost', alert: true }), srv({ name: 'q', status: 'pending' })])).toBe('🔌 MCP · ⚠ Microsoft 365 déconnecté · 1 connecté · 1 en connexion');
    // un serveur cité dans « ⚠ » ne compte pas deux fois
    expect(page.mcpSummary!([srv({}), srv({ name: 'claude.ai Calendrier', status: 'needs-auth', alert: true }), srv({ name: 'p', status: 'needs-auth' })]))
      .toBe('🔌 MCP · ⚠ Calendrier à authentifier · 1 connecté · 🔑 p à authentifier');
    expect(page.mcpStatusText!(srv({ status: 'removed' }))).toBe('retiré');
    expect(page.mcpLine!(srv({ name: M365, status: 'removed', tools: 0, why: 'account' }))).toBe('◌ claude.ai Microsoft 365 · retiré · compte changé');
  });
  test('les serveurs connectés d\'un groupe tiennent sur une ligne', () => {
    expect(page.mcpOkLine!([srv({}), srv({ name: 'p', status: 'needs-auth' }), srv({ name: M365 })])).toBe('✔ crm-demo · claude.ai Microsoft 365');
    expect(page.mcpOkLine!([srv({ status: 'failed' }), srv({ name: 'p', status: 'pending' })])).toBe('');
    expect(page.mcpOkLine!(undefined)).toBe('');
  });
  test('que proposer : reconnecter (déconnecté, en échec), ou se connecter de nouveau au service (à authentifier)', () => {
    expect(page.mcpFix!([srv({}), srv({ name: M365, status: 'lost', alert: true })])).toEqual({ reconnect: true, signIn: [] });
    expect(page.mcpFix!([srv({ name: 'claude.ai Calendrier', status: 'needs-auth', alert: true }), srv({ name: 'p', status: 'needs-auth' })])).toEqual({ reconnect: false, signIn: ['claude.ai Calendrier'] });
    expect(page.mcpFix!([srv({ status: 'failed', alert: true }), srv({ name: 'g', status: 'needs-auth', alert: true })])).toEqual({ reconnect: true, signIn: ['g'] });
  });
  test('pastille du tableau', () => {
    expect(page.mcpDownTag!(undefined)).toBe('');
    expect(page.mcpDownTag!([])).toBe('');
    expect(page.mcpDownTag!([M365])).toBe('🔌 Microsoft 365 déconnecté');
    expect(page.mcpDownTag!([M365, 'crm-demo'])).toBe('🔌 2 MCP déconnectés');
  });
});
