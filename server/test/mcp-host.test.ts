// Serveurs MCP du poste, sans session (mcp-host.ts), avec une fausse commande : aucun vrai `claude mcp list` ne part,
// aucun serveur n'est contacté. Et la fonction PURE de la page qui en fait des lignes (mcpHostRows).
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { describe, expect, test } from 'vitest';
import { McpHost, mcpLoginScript, parseMcpList } from '../src/mcp-host.ts';
import { ACTIONS, REMOTE_NEVER, REMOTE_OK } from '../src/http.ts';
import { pageSource } from './page-source.ts';

const OUT = [
  'Checking MCP server health…', '',
  'claude.ai Agenda Demo: https://mcp.example.com/agenda - ✔ Connected',
  'plugin:design:tableau: https://mcp.example.com/mcp (HTTP) - ! Needs authentication',
  'plugin:design:google calendar:  (HTTP) - - Not configured',
  'plugin:data:entrepot: https://user:secret@api.example.com/mcp (HTTP) - ✘ Failed to connect — MCP endpoint not found at https://api.example.com/x?token=abc. Check the URL.',
  'crm-demo: https://api.example.com/mcp/crm (HTTP) - ✔ Connected',
  'outil-local: node C:\\outils\\serveur.js --port 1 - ✔ Connected',
  'projet: https://api.example.com/p (HTTP) - ⏸ Pending approval',
  'une ligne qui ne dit rien',
].join('\r\n');

describe('lecture de la sortie de claude mcp list', () => {
  test('un serveur par ligne : nom, état, message d’échec', () => {
    expect(parseMcpList(OUT)).toEqual([
      { name: 'claude.ai Agenda Demo', status: 'connected', error: null },
      { name: 'plugin:design:tableau', status: 'needs-auth', error: null },
      { name: 'plugin:design:google calendar', status: 'not-configured', error: null },
      { name: 'plugin:data:entrepot', status: 'failed', error: 'MCP endpoint not found at https://api.example.com/x?… Check the URL.' },
      { name: 'crm-demo', status: 'connected', error: null },
      { name: 'outil-local', status: 'connected', error: null },
      { name: 'projet', status: 'pending', error: null },
    ]);
  });
  test('l’adresse du serveur ne sort pas, ni ses identifiants', () => {
    const j = JSON.stringify(parseMcpList(OUT));
    expect(j).not.toContain('secret'); expect(j).not.toContain('token=abc'); expect(j).not.toContain('mcp.example.com');
  });
  test('le signe mal codé par la console ne gêne pas : l’état est lu en clair', () => {
    expect(parseMcpList('crm-demo: https://api.example.com/mcp (HTTP) - Ô£ö Connected\ncouleur: x - \x1b[33m!\x1b[0m Needs authentication')).toEqual([
      { name: 'crm-demo', status: 'connected', error: null }, { name: 'couleur', status: 'needs-auth', error: null }]);
  });
  test('sortie vide ou étrangère : aucun serveur', () => {
    expect(parseMcpList('')).toEqual([]);
    expect(parseMcpList('No MCP servers configured. Use `claude mcp add` to add a server.')).toEqual([]);
  });
});

describe('la commande de connexion', () => {
  test('le nom entre apostrophes ; sous Windows l’onglet se ferme sur un succès', () => {
    expect(mcpLoginScript('crm-demo', true)).toBe("claude mcp login 'crm-demo'");
    expect(mcpLoginScript('claude.ai Agenda Demo', true)).toBe("claude mcp login 'claude.ai Agenda Demo'");
    expect(mcpLoginScript('plugin:design:tableau', false)).toBe("claude mcp login 'plugin:design:tableau'; if ($? -and -not $LASTEXITCODE) { exit }");
  });
  test('rien d’autre qu’un nom de serveur n’entre dans la ligne de commande', () => {
    for (const bad of ['', '--no-browser', '-x', "a'b", 'a; calc', 'a$(x)', 'a`b', 'a"b', 'a\nb', ' a', 'a ', 'a|b', 'a&b', 'é', 'x'.repeat(121), null, 12])
      expect(mcpLoginScript(bad as never, false), String(bad)).toBeNull();
  });
  test('routes : lire l’état à distance, relire en propriétaire, se connecter sur le poste seulement', () => {
    expect(REMOTE_OK.has('/api/mcp-host')).toBe(true); expect(ACTIONS.has('/api/mcp-host')).toBe(false);
    expect(ACTIONS.has('/api/mcp-host/refresh')).toBe(true); expect(REMOTE_NEVER.has('/api/mcp-host/refresh')).toBe(false); expect(REMOTE_OK.has('/api/mcp-host/refresh')).toBe(false);
    expect(ACTIONS.has('/api/mcp-host/login')).toBe(true); expect(REMOTE_NEVER.has('/api/mcp-host/login')).toBe(true); expect(REMOTE_OK.has('/api/mcp-host/login')).toBe(false);
  });
});

class FakeChild extends EventEmitter {
  stdout = new PassThrough(); stderr = new PassThrough(); killed = false;
  kill(): boolean { this.killed = true; return true; }
}
function harness(ttl = 60_000) {
  const runs: { args: string[]; cwd: string; child: FakeChild }[] = [];
  const host = new McpHost('C:\\Users\\alex', (args, cwd) => { const child = new FakeChild(); runs.push({ args, cwd, child }); return child as never; }, ttl);
  return { host, runs };
}
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

describe('McpHost', () => {
  test('une lecture à la fois, dans le dossier personnel ; le résultat arrive à la fin de la commande', async () => {
    const { host, runs } = harness();
    expect(host.view()).toEqual({ state: 'idle', at: null, error: '', servers: [], hidden: 0 });
    host.refresh(); host.refresh();
    expect(runs).toHaveLength(1);
    expect(runs[0]!.args).toEqual(['mcp', 'list']); expect(runs[0]!.cwd).toBe('C:\\Users\\alex');
    expect(host.view().state).toBe('running');
    runs[0]!.child.stdout.write(OUT); await tick();
    runs[0]!.child.emit('close', 0);
    const v = host.view();
    expect(v.state).toBe('idle'); expect(v.at).toBeGreaterThan(0); expect(v.servers).toHaveLength(7);
    host.refresh(); expect(runs).toHaveLength(2);
  });
  test('serveurs masqués par ui.mcpHidden : comptés, pas listés', async () => {
    const { host, runs } = harness();
    host.refresh(); runs[0]!.child.stdout.write(OUT); await tick(); runs[0]!.child.emit('close', 0);
    const v = host.view(['plugin:*']);
    expect(v.servers.map((s) => s.name)).toEqual(['claude.ai Agenda Demo', 'crm-demo', 'outil-local', 'projet']);
    expect(v.hidden).toBe(3);
  });
  test('échec : l’ancienne liste reste, la raison est dite', async () => {
    const { host, runs } = harness();
    host.refresh(); runs[0]!.child.stdout.write(OUT); await tick(); runs[0]!.child.emit('close', 0);
    host.refresh(); runs[1]!.child.emit('close', 1);
    expect(host.view()).toMatchObject({ state: 'idle', error: '« claude mcp list » a échoué (code 1)' });
    expect(host.view().servers).toHaveLength(7);
    host.refresh(); runs[2]!.child.emit('error', new Error('ENOENT'));
    expect(host.view().error).toBe('commande claude introuvable : ENOENT');
  });
  test('commande muette : arrêtée au bout du délai ; arrêt du serveur : arrêtée aussi', async () => {
    const { host, runs } = harness(20);
    host.refresh(); await tick(60);
    expect(runs[0]!.child.killed).toBe(true);
    expect(host.view()).toMatchObject({ state: 'idle', error: '« claude mcp list » n’a pas répondu à temps' });
    host.refresh(); host.cancel();
    expect(runs[1]!.child.killed).toBe(true); expect(host.view().state).toBe('idle');
    runs[1]!.child.emit('close', 0);   // la fin d'une commande abandonnée ne change rien
    expect(host.view().at).toBeNull();
  });
});

describe('mcpHostRows (page)', () => {
  const js = pageSource().replace(/\r\n/g, '\n');
  const m = js.match(/\nfunction mcpHostRows\([^)]*\) \{[\s\S]*?\n\}\n/);
  if (!m) throw new Error('mcpHostRows introuvable dans la page');
  const mcpHostRows = new Function(m[0] + '\nreturn mcpHostRows;')() as (v: unknown, s: unknown) => { head: string; rows: { name: string; text: string; signIn: boolean; down: number; tip: string }[] };
  const view = { state: 'idle', at: 1, error: '', hidden: 0, servers: parseMcpList(OUT) };
  test('ceux qui demandent un geste d’abord ; un serveur tombé dans une session avant tout', () => {
    const r = mcpHostRows(view, [{ down: ['crm-demo'] }, { down: ['crm-demo', 'autre'] }, {}]);
    expect(r.rows.map((x) => x.name)).toEqual(['crm-demo', 'plugin:design:tableau', 'plugin:data:entrepot', 'projet', 'claude.ai Agenda Demo', 'outil-local', 'plugin:design:google calendar']);
    expect(r.rows[0]).toMatchObject({ down: 2, signIn: false, text: 'connecté' });
    expect(r.rows[1]).toMatchObject({ down: 0, signIn: true, text: 'à authentifier' });
    expect(r.rows[2]!.tip).toContain('MCP endpoint not found');
    expect(r.head).toBe('1 à authentifier');
  });
  test('l’en-tête : pas encore lu, lecture en cours, échec, masqués', () => {
    expect(mcpHostRows(null, []).head).toBe('État pas encore lu.');
    expect(mcpHostRows({ state: 'running', at: null, servers: [] }, []).head).toBe('Lecture de l’état des serveurs (claude mcp list)…');
    expect(mcpHostRows({ ...view, state: 'running' }, []).head).toBe('1 à authentifier · nouvelle lecture en cours…');
    expect(mcpHostRows({ state: 'idle', at: 1, servers: [], error: 'boum', hidden: 2 }, []).head).toBe('Aucun serveur à authentifier · dernière lecture en échec : boum · 2 masqués (ui.mcpHidden)');
  });
});
