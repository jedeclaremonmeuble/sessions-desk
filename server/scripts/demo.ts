// DEMO PROFILE: starts the server on a fake profile with a handful of made-up sessions, to look around, take
// screenshots or record the README animation. Nothing of your real ~/.claude is read or written: USERPROFILE and
// LOCALAPPDATA point to a temporary folder, and every "session" is the driver in --fake-console mode (a copy named
// claude.exe, the name the server looks for). Ctrl+C stops everything and removes the folder. Killed without
// notice, the same happens a moment later: the fake consoles watch this process, and so does demo-watch.ts, which
// stops the server and removes the folder.
//
//   npm run build:driver   (once)
//   npm run demo [-- --port 8851] [--root C:\src]   (--root: an EMPTY folder, so the paths shown look like real ones)
import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { DRIVER_EXE, REPO, TestConsole } from '../test/helpers.ts';

const arg = (name: string): string | undefined => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : undefined; };
const PORT = Number(arg('--port') ?? 8851);
if (!existsSync(DRIVER_EXE)) { console.error(`Driver not found (${DRIVER_EXE}): run "npm run build:driver" first.`); process.exit(1); }

const t0 = Date.now();
const rootArg = arg('--root');
if (rootArg && existsSync(rootArg) && readdirSync(rootArg).length) { console.error(`--root ${rootArg}: the folder must be empty (it is removed on exit).`); process.exit(1); }
if (rootArg) mkdirSync(rootArg, { recursive: true });
const root = rootArg ? realpathSync.native(rootArg) : realpathSync.native(mkdtempSync(join(tmpdir(), 'sd-demo-')));
const home = join(root, 'home'); const claude = join(home, '.claude'); const lad = join(home, 'AppData', 'Local');
for (const d of ['sessions', 'projects', 'state', 'state\\search-index']) mkdirSync(join(claude, d), { recursive: true });

// Two small git repositories, one branch per piece of work.
const repo = (name: string, branch: string): string => {
  const dir = join(root, name); mkdirSync(dir, { recursive: true });
  const git = (...a: string[]): void => { execFileSync('git', ['-C', dir, ...a], { stdio: 'ignore', windowsHide: true }); };
  git('init', '-q', '-b', 'main'); git('config', 'user.email', 'demo@example.com'); git('config', 'user.name', 'demo'); git('config', 'commit.gpgsign', 'false');
  writeFileSync(join(dir, 'README.md'), `# ${name}\n`);
  writeFileSync(join(dir, 'total.js'), 'export function total(items) {\n  let sum = 0;\n  for (const i of items) sum += i.price;\n  return sum;\n}\n');
  git('add', '.'); git('commit', '-q', '-m', 'initial commit');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');   // a main branch to compare with (diff review), without a remote
  git('checkout', '-q', '-b', branch);
  writeFileSync(join(dir, 'total.js'), 'export function total(items, taxRate = 0) {\n  let sum = 0;\n  for (const i of items) sum += i.price * (i.quantity ?? 1);\n  return Math.round(sum * (1 + taxRate) * 100) / 100;\n}\n');
  writeFileSync(join(dir, 'total.test.js'), "import { total } from './total.js';\n\nconsole.assert(total([{ price: 2, quantity: 3 }]) === 6);\n");
  git('add', '.'); git('commit', '-q', '-m', `${branch}: quantities and tax`);
  writeFileSync(join(dir, 'CHANGES.md'), 'wip\n');
  return dir;
};
const shop = repo('acme-shop', 'feat/dark-mode');
const api = repo('acme-api', 'fix/search-latency');
const docs = repo('acme-docs', 'docs/release-2.3');

const bin = join(root, 'bin'); cpSync(join(DRIVER_EXE, '..'), bin, { recursive: true });
copyFileSync(DRIVER_EXE, join(bin, 'claude.exe'));
const exe = join(bin, 'claude.exe');

const WORKING = (verb: string, s: number): string => `✻ ${verb}… (${s}s · ↓ 2.1k tokens · esc to interrupt)`;
const DIALOG = ' Bash command\n\n   git push -u origin fix/search-latency\n   Push the branch to open the pull request\n\n Do you want to proceed?\n ❯ 1. Yes\n   2. Yes, and don\'t ask again for git push commands\n   3. No, and tell Claude what to do differently';

interface Demo { id: string; cwd: string; title: string; status: 'idle' | 'busy' | 'waiting'; ageMin: number; model: string;
  screen: { mode: 'empty' | 'suggestion'; text?: string; suggestion?: string }; talk: [string, string][]; pr?: number; merged?: boolean; prompts: string[];
  /** Contexte du dernier appel (tokens) : montre la jauge à l'orange ou au rouge. */
  ctx?: number;
  /** Sous-agents lancés par la session : début il y a `startMin` minutes, `minutes` de travail (le dernier appel d'un agent en cours est d'à l'instant). */
  /** Files the session wrote (relative to its folder): [path, created, number of writes]. */
  wrote?: [string, boolean, number][];
  /** Files a message names without the session having written them with a tool (relative to its folder, or absolute). */
  names?: string[];
  agents?: { type: string; description: string; model: string; startMin: number; minutes: number; tools: number; background?: boolean; running?: boolean }[];
  /** A workflow the session started and that still runs: its phases, and the agents started so far. */
  flow?: { name: string; description: string; phases: string[]; agents: { label: string; phase: string; startMin: number; minutes: number; tools: number; running?: boolean }[] };
  /** Serveurs MCP tombés pendant la session (mcp.ts) : leurs outils sont retirés au début de son dernier tour. */
  mcpLost?: string[];
  /** Summaries Claude Code wrote for the session (`away_summary` lines): minutes ago, text. */
  recaps?: [number, string][] }
const id = (n: number): string => `${String(n).repeat(8)}-0000-4000-8000-00000000000${n}`;
const demos: Demo[] = [
  { id: id(1), cwd: api, title: 'Search endpoint is slow on large catalogs', status: 'waiting', ageMin: 1, model: 'claude-opus-5-5',
    screen: { mode: 'empty', text: DIALOG },
    talk: [['/search takes 4 s on the big catalog, find out why and fix it', 'Found it: the category filter runs one query per product (N+1). I replaced it with a single join and added an index on products(category_id).\n\np95 on the seeded catalog: **4.1 s → 180 ms**. Tests pass. Ready to push the branch and open the PR.']],
    prompts: ['/search takes 4 s on the big catalog, find out why and fix it', 'good, push it and open the PR'],
    wrote: [['src/search/query.ts', false, 3], ['migrations/0042_products_category_index.sql', true, 1], ['test/search.test.ts', false, 2]],
    agents: [{ type: 'Explore', description: 'Find every query run by the search endpoint', model: 'claude-haiku-5-5', startMin: 28, minutes: 2, tools: 14 }] },
  { id: id(2), cwd: shop, title: 'Dark mode for the settings page', status: 'idle', ageMin: 3, model: 'claude-opus-5-5',
    screen: { mode: 'suggestion', suggestion: 'merge the PR once the checks are green' },
    talk: [['add a dark mode toggle to the settings page, follow the system theme by default', 'Done. The toggle has three states (system, light, dark) and is saved per user. I also fixed two hard-coded colors in the header that ignored the theme.\n\nPull request **#128** is open, checks are green.']],
    wrote: [['src/settings/ThemeToggle.tsx', true, 2], ['src/settings/theme.ts', true, 1], ['src/header/Header.css', false, 2]],
    pr: 128, prompts: ['add a dark mode toggle to the settings page, follow the system theme by default', 'open the PR'], mcpLost: ['claude.ai Microsoft 365'],
    recaps: [[21, 'Goal: a dark mode toggle on the settings page that follows the system theme by default. The toggle and its storage are written; the header still has two hard-coded colors to fix.'],
      [2, 'The dark mode toggle is done and pull request #128 is open with green checks. Next step: your go-ahead to merge it.']] },
  { id: id(3), cwd: shop, title: 'Flaky checkout test on CI', status: 'busy', ageMin: 0, model: 'claude-sonnet-5-5',
    screen: { mode: 'empty', text: WORKING('Reproducing', 42) },
    talk: [['the checkout e2e test fails one run out of five on CI, make it reliable', 'Running the test 50 times in a loop to reproduce the failure…']],
    prompts: ['the checkout e2e test fails one run out of five on CI, make it reliable'],
    agents: [{ type: 'Explore', description: 'List the timers and network waits of the checkout test', model: 'claude-haiku-5-5', startMin: 9, minutes: 3, tools: 9 },
      { type: 'general-purpose', description: 'Run the checkout test 50 times and collect the failures', model: 'claude-sonnet-5-5', startMin: 4, minutes: 4, tools: 6, background: true, running: true }] },
  { id: id(4), cwd: docs, title: 'Release notes for 2.3', status: 'busy', ageMin: 0, model: 'claude-haiku-5-5', ctx: 176_000,
    screen: { mode: 'empty', text: WORKING('Writing', 17) },
    talk: [['write the release notes for 2.3 from the merged PRs since 2.2', 'Reading the 23 pull requests merged since v2.2…']],
    prompts: ['write the release notes for 2.3 from the merged PRs since 2.2'],
    flow: { name: 'release-notes-2-3', description: 'Read the pull requests merged since 2.2 by area, check each summary against the code, then write the notes',
      phases: ['Read', 'Check', 'Write'], agents: [
        { label: 'read:api', phase: 'Read', startMin: 12, minutes: 4, tools: 11 }, { label: 'read:shop', phase: 'Read', startMin: 12, minutes: 6, tools: 17 },
        { label: 'read:docs', phase: 'Read', startMin: 12, minutes: 3, tools: 7 }, { label: 'check:api', phase: 'Check', startMin: 8, minutes: 5, tools: 9 },
        { label: 'check:shop', phase: 'Check', startMin: 6, minutes: 6, tools: 8, running: true }, { label: 'check:docs', phase: 'Check', startMin: 9, minutes: 9, tools: 5, running: true }] } },
  { id: id(5), cwd: api, title: 'Upgrade to Node 22', status: 'idle', ageMin: 26, model: 'claude-sonnet-5-5', ctx: 332_000,
    // Steps: Claude's numbered list, "start with 1" typed, and a suggestion that points to the second one.
    screen: { mode: 'suggestion', suggestion: 'continue with step 2' },
    talk: [['upgrade the API to Node 22 and fix whatever breaks', 'Two pieces of work, in this order:\n\n1. **Upgrade the API to Node 22** and fix what breaks in the code and the tests.\n2. **Move the CI images and the Dockerfile to Node 22**, once the first one is merged.\n\nWhich one do I start with?'],
      ['start with 1', 'Upgraded to Node 22. Two changes were needed: the `url.parse` calls now use `new URL()`, and the test runner config moved to `node:test`. All 412 tests pass, the run is in `reports/node22-tests.txt`.\n\nPull request **#131** is merged. The upgrade notes for the other teams are in `' + join(docs, 'upgrade-node22.md') + '`.']],
    names: ['reports/node22-tests.txt', join(docs, 'upgrade-node22.md')],
    pr: 131, merged: true, prompts: ['upgrade the API to Node 22 and fix whatever breaks', 'start with 1'],
    recaps: [[25, 'The API runs on Node 22 and pull request #131 is merged; all 412 tests pass. Nothing is left to do here, the upgrade notes for the other teams are written.']] },
];

const consoles: TestConsole[] = [];
const stop = (): void => { for (const c of consoles) c.close(); try { rmSync(root, { recursive: true, force: true }); } catch { /* still open */ } };
// A console also watches this process (--parent): killed without notice, the demo leaves none behind.
for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP'] as const) process.on(sig, () => { stop(); process.exit(0); });

const slugOf = (p: string): string => p.replace(/[^A-Za-z0-9]/g, '-');
const jl = (...o: unknown[]): string => o.map((x) => JSON.stringify(x)).join('\n') + '\n';
const at = (minAgo: number): string => new Date(t0 - minAgo * 60000).toISOString();
const history: unknown[] = [];
const prState: Record<string, unknown> = {};

for (const d of demos) {
  const c = await TestConsole.open(d.screen.mode, { exe, ttl: 24 * 3600, parent: process.pid, noBanner: true, ...(d.screen.text ? { text: d.screen.text } : {}), ...(d.screen.suggestion ? { suggestion: d.screen.suggestion } : {}) });
  consoles.push(c);
  writeFileSync(join(claude, 'sessions', `${c.pid}.json`), JSON.stringify({ pid: c.pid, sessionId: d.id, cwd: d.cwd, startedAt: t0 - 3600000, version: '2.1.327',
    kind: 'interactive', entrypoint: 'cli', status: d.status, statusUpdatedAt: t0 - d.ageMin * 60000, updatedAt: t0,
    ...(d.status === 'waiting' ? { waitingFor: 'permission' } : {}) }));
  const proj = join(claude, 'projects', slugOf(d.cwd)); mkdirSync(proj, { recursive: true });
  const lines: unknown[] = [{ type: 'ai-title', aiTitle: d.title }];
  // Serveurs MCP annoncés au premier tour (mcp.ts) ; ceux de `mcpLost` retirés au dernier.
  const mcpTools = (server: string, n: number): string[] => Array.from({ length: n }, (_, k) => `mcp__${server.replace(/[^A-Za-z0-9_-]/g, '_')}__tool_${k}`);
  const MCP: [string, number][] = [['github', 26], ['claude.ai Microsoft 365', 50], ['claude.ai Google Drive', 14], ['plugin:datadog:mcp', 80], ['claude-in-chrome', 20]];
  lines.push({ parentUuid: null, isSidechain: false, type: 'attachment', timestamp: at(30), attachment: { type: 'deferred_tools_delta',
    addedNames: [...MCP.flatMap(([n, k]) => mcpTools(n, k)), 'mcp__plugin_linear_mcp__authenticate'], removedNames: [], pendingMcpServers: [], failedMcpServers: [] } });
  d.talk.forEach(([u, a], i) => {
    lines.push({ parentUuid: null, type: 'user', cwd: d.cwd, timestamp: at(30 - i * 3), message: { role: 'user', content: u } });
    // The last reply ends the turn; an earlier one comes a minute after its prompt.
    lines.push({ parentUuid: 'p', type: 'assistant', timestamp: at(i === d.talk.length - 1 ? d.ageMin : 29 - i * 3), message: { model: d.model, content: [{ type: 'text', text: a }],
      usage: { input_tokens: 12, cache_creation_input_tokens: 4200, cache_read_input_tokens: (d.ctx ?? 38000) + i * 9000, output_tokens: 900 } } });
  });
  // Files and deliverables: the result of each write tool, as Claude Code records it, and the files themselves.
  for (const [n, [rel, created, writes]] of (d.wrote ?? []).entries()) {
    const file = join(d.cwd, ...rel.split('/'));
    mkdirSync(join(file, '..'), { recursive: true }); writeFileSync(file, `// ${rel}
`);
    for (let k = 0; k < writes; k++) lines.push({ parentUuid: 'p', type: 'user', message: { role: 'user', content: [{ tool_use_id: `toolu_w${n}x${k}`, type: 'tool_result', content: 'ok' }] }, timestamp: at(d.ageMin + 12 - n * 3 - k),
      // The content of a created file and the patch of an edit: what the "Last turn" scope of the diff review reads.
      toolUseResult: created && k === 0 ? { type: 'create', filePath: file, content: `// ${rel}\n// draft\n`, structuredPatch: [], originalFile: null }
        : { filePath: file, oldString: 'a', newString: 'b', structuredPatch: [{ oldStart: 1, oldLines: 2, newStart: 1, newLines: 2, lines: [`-// ${rel}`, `+// ${rel} (step ${k + 1})`, ' // draft'] }] } });
  }
  for (const rel of d.names ?? []) { const file = isAbsolute(rel) ? rel : join(d.cwd, ...rel.split('/')); mkdirSync(join(file, '..'), { recursive: true }); writeFileSync(file, `${rel}\n`); }
  if (d.mcpLost) lines.push({ parentUuid: null, isSidechain: false, type: 'attachment', timestamp: at(29), attachment: { type: 'deferred_tools_delta', addedNames: [],
    removedNames: MCP.filter(([n]) => d.mcpLost!.includes(n)).flatMap(([n, k]) => mcpTools(n, k)), pendingMcpServers: [], failedMcpServers: [] } });
  if (d.pr) {
    const url = `https://github.com/acme/shop/pull/${d.pr}`;
    if (!d.merged) lines.push({ parentUuid: 'p', type: 'user', message: { role: 'user', content: [{ tool_use_id: 'toolu_pr', type: 'tool_result', content: url }] }, timestamp: at(d.ageMin + 1),
      toolUseResult: { stdout: url, stderr: '', interrupted: false, gitOperation: { pr: { number: d.pr, url, action: 'created' } } } });
    lines.push({ type: 'pr-link', prNumber: d.pr, prUrl: url });
    prState[url] = d.merged ? { state: 'MERGED', draft: false, checks: null } : { state: 'OPEN', draft: false, checks: 'ok' };
  }
  // Indicateurs : un tour terminé par échange (le tour d'une session au travail ne l'est pas), et des sous-agents.
  d.talk.slice(0, d.status === 'busy' ? -1 : undefined).forEach((_, i) => lines.push({ parentUuid: 'p', isSidechain: false, type: 'system', subtype: 'turn_duration', durationMs: 312_000 + i * 95_000 + d.ageMin * 1000, timestamp: at(d.ageMin) }));
  for (const [min, content] of d.recaps ?? []) lines.push({ parentUuid: 'p', isSidechain: false, type: 'system', subtype: 'away_summary', content, timestamp: at(min), uuid: 'r', isMeta: false });
  writeFileSync(join(proj, `${d.id}.jsonl`), jl(...lines));
  const agentFiles = (sub: string, name: string, a: { description: string; model: string; startMin: number; minutes: number; tools: number }, meta: Record<string, unknown>): void => {
    mkdirSync(sub, { recursive: true });
    const tools = Array.from({ length: a.tools }, (_, k) => ({ parentUuid: 'p', isSidechain: true, type: 'assistant', timestamp: at(a.startMin - (a.minutes * (k + 1)) / a.tools),
      message: { model: a.model, content: [{ type: 'tool_use', id: `toolu_${name}x${k}`, name: 'Grep', input: { pattern: 'checkout' } }],
        usage: { input_tokens: 3, cache_creation_input_tokens: 2100, cache_read_input_tokens: 21_000 + k * 6400, output_tokens: 310 } } }));
    writeFileSync(join(sub, `agent-${name}.jsonl`), jl({ parentUuid: null, isSidechain: true, type: 'user', timestamp: at(a.startMin), message: { role: 'user', content: a.description } }, ...tools));
    writeFileSync(join(sub, `agent-${name}.meta.json`), JSON.stringify({ description: a.description, spawnDepth: 1, ...meta }));
  };
  for (const [n, a] of (d.agents ?? []).entries())
    agentFiles(join(proj, d.id, 'subagents'), `a${n}d${d.id.slice(0, 6)}`, a, { agentType: a.type, requestShape: a.background ? 'background' : 'foreground', ...(a.running ? {} : { finished: true }) });
  // A workflow still running (session-workflows.ts): its script, its journal, and one transcript per agent it started.
  if (d.flow) {
    const run = `wf_demo${d.id.slice(0, 4)}-0a1`, ends = join(proj, d.id, 'workflows', 'scripts'), sub = join(proj, d.id, 'subagents', 'workflows', run);
    mkdirSync(ends, { recursive: true });
    writeFileSync(join(ends, `${d.flow.name}-${run}.js`), `export const meta = {\n  name: ${JSON.stringify(d.flow.name)},\n  description: ${JSON.stringify(d.flow.description)},\n  phases: [\n`
      + d.flow.phases.map((p) => `    { title: ${JSON.stringify(p)} },\n`).join('') + '  ],\n}\n');
    const journal: unknown[] = [{ type: 'launched' }];
    for (const [n, a] of d.flow.agents.entries()) {
      const name = `w${n}d${d.id.slice(0, 6)}`;
      agentFiles(sub, name, { ...a, description: a.label, model: d.model }, { agentType: 'workflow-subagent', requestShape: 'foreground', workflowPhase: a.phase, inWorkflowRun: true });
      journal.push({ type: 'started', key: `v2:${name}`, agentId: name, label: a.label, phase: a.phase });
      if (!a.running) journal.push({ type: 'result', key: `v2:${name}`, agentId: name, result: { status: 'done' } });
    }
    writeFileSync(join(sub, 'journal.jsonl'), jl(...journal));
  }
  d.prompts.forEach((p, i) => history.push({ display: p, timestamp: t0 - (d.prompts.length - i) * 60000 - d.ageMin * 60000, sessionId: d.id, project: d.cwd }));
}

// One closed session, offered for reopening, found by full-text search ("stripe").
const closed = id(6); const closedProj = join(claude, 'projects', slugOf(shop)); const closedFile = join(closedProj, `${closed}.jsonl`);
writeFileSync(closedFile, jl({ type: 'ai-title', aiTitle: 'Stripe webhook retries' },
  { parentUuid: null, type: 'user', cwd: shop, timestamp: at(180), message: { role: 'user', content: 'Stripe retries the webhook and we create the order twice' } },
  { parentUuid: 'p', type: 'assistant', timestamp: at(170), message: { model: 'claude-opus-5-5', content: [{ type: 'text', text: 'The handler is now idempotent: the Stripe event id is stored and a replayed event is acknowledged without side effects.' }] } }));
const h3 = new Date(t0 - 3 * 3600000); utimesSync(closedFile, h3, h3);
const idx = join(claude, 'state', 'search-index');
writeFileSync(join(idx, `${closed}.txt`), `${at(180)}\tuser\tStripe retries the webhook and we create the order twice\r\n${at(170)}\tassistant\tThe handler is now idempotent: the Stripe event id is stored.\r\n`);
writeFileSync(join(idx, `${closed}.norm`), 'stripe retries the webhook and we create the order twice\r\nthe handler is now idempotent: the stripe event id is stored.\r\n');
writeFileSync(join(idx, 'manifest.json'), JSON.stringify({ [closedFile]: { id: closed, offset: 10 } }));

writeFileSync(join(claude, 'history.jsonl'), jl(...history));
writeFileSync(join(claude, 'state', 'sessions-dashboard-pr.json'), JSON.stringify(prState));
writeFileSync(join(claude, 'state', 'sessions-dashboard-favs.json'), JSON.stringify([demos[1]!.id]));
writeFileSync(join(claude, 'state', 'sessions-dashboard-seen.json'), JSON.stringify({ [demos[4]!.id]: t0 }));
// Points of the idle "Upgrade to Node 22" session (points.ts): what it put off at the end of its last message, and
// the caveats it declared when delivering.
writeFileSync(join(claude, 'state', 'sessions-dashboard-points.json'), JSON.stringify({ [demos[4]!.id]: { key: 'demo', at: t0, points: [
  { id: 'demo-1', text: 'Re-run the load test once the staging database is restored', wait: 'OPS-412 done (staging database restored)', since: t0 - 26 * 60000, state: 'open' },
  { id: 'demo-2', text: 'Remove the Node 20 image from the CI matrix', wait: '', since: t0 - 26 * 60000, state: 'open' },
  { id: 'demo-3', kind: 'note', from: 'session', text: 'Node 22 drops the legacy OpenSSL provider: the export to the old billing gateway is not covered by the tests', wait: '', since: t0 - 26 * 60000, state: 'open' },
  { id: 'demo-4', kind: 'default', from: 'session', text: 'Kept npm 10 rather than moving to npm 11, since nobody answered the question', wait: '', since: t0 - 26 * 60000, state: 'open' }] },
  // A closed session keeps its points: the "Points to handle" screen is where they still show.
  [closed]: { key: 'demo', at: t0 - 170 * 60000, points: [
    { id: 'demo-5', text: 'Check the duplicate orders report after the next Stripe retry', wait: 'next retried webhook', since: t0 - 170 * 60000, state: 'open' }] } }));
// The ticket the first point waits for (point-tickets.ts): read as finished, so the point shows as ready to resume.
writeFileSync(join(claude, 'state', 'sessions-dashboard-point-tickets.json'), JSON.stringify({ readings: { 412: { status: 'Done', title: 'Restore the staging database', at: t0 - 4 * 60000 } }, told: {} }));
// Bandeau d'usage : un relevé au format de la sonde (usage-probe.ts), pour le compte « connecté » de la démo.
const reset = new Date(t0 + 4.2 * 86_400_000).toISOString();
writeFileSync(join(home, '.claude.json'), JSON.stringify({ oauthAccount: { accountUuid: 'demo-account', emailAddress: 'you@example.com', planDisplayName: 'Max' },
  mcpServers: { github: { type: 'http', url: 'https://example.com/mcp' } } }));
writeFileSync(join(root, 'usage.json'), JSON.stringify({ 'demo-account': { alias: 'you@example.com', plan: 'Max', status: 'ok',
  weeklyPct: 41, weeklyResetsAt: reset, weeklyProjectedPct: 78, weeklyFullAt: null, fiveHourPct: 18, fiveHourResetsAt: new Date(t0 + 2 * 3_600_000).toISOString(),
  measuredAt: new Date(t0 - 5 * 60_000).toISOString(), limitsJson: JSON.stringify([
    { kind: 'weekly_all', percent: 41, resets_at: reset, is_active: true, severity: 'normal' },
    { kind: 'weekly_scoped', percent: 63, resets_at: reset, scope: { model: { display_name: 'Opus' } }, is_active: true, severity: 'normal' }]) } }));
// Écran Déploiements : un relevé au format du module (deployments.ts), et l'historique que le serveur aurait tenu.
const sec = (minAgo: number): number => Math.round((t0 - minAgo * 60000) / 1000);
const commit = (sha: string, title: string, pr: number, minAgo: number, components: string[]): Record<string, unknown> => ({ sha, title: `${title} (#${pr})`, pr, at: sec(minAgo), components });
const waiting = [commit('7c1d2e3f4a', 'chore: upgrade to Node 22', 131, 12, ['api', 'worker']), commit('5b6a7c8d9e', 'fix: cart total rounding', 130, 25, ['api'])];
writeFileSync(join(root, 'deployments.json'), JSON.stringify({ at: sec(1), label: 'Acme shop', repo: 'https://github.com/acme/shop', error: null,
  main: { sha: '7c1d2e3f4a', committedAt: sec(12) },
  components: [
    { name: 'api', sha: '1f2e3d4c5b', rolledOut: true, pending: 2, pendingSince: sec(25) },
    { name: 'worker', sha: '5b6a7c8d9e', rolledOut: true, pending: 1, pendingSince: sec(12) },
    { name: 'frontend', sha: '7c1d2e3f4a', rolledOut: true, pending: 0, pendingSince: null }],
  pending: waiting }));
writeFileSync(join(claude, 'state', `sessions-dashboard-deployments-${PORT}.json`), JSON.stringify({ at: t0 - 6 * 60000, rolling: [],
  pending: waiting.map((c) => ({ ...c, at: (c.at as number) * 1000 })),
  recent: [['1f2e3d4c5b', 'feat: saved carts', 127, 95], ['9a8b7c6d5e', 'fix: search pagination', 126, 260], ['3e4f5a6b7c', 'docs: API changelog', 124, 1500]]
    .map(([sha, title, pr, min]) => ({ sha, title: `${title} (#${pr})`, pr, at: t0 - (min as number) * 60000 - 20 * 60000, components: [], deployedAt: t0 - (min as number) * 60000 })) }));
// Ligne de signaux : un automate qui surveille la production (clé `state` de sa ligne, rangée par `health`).
writeFileSync(join(root, 'health.jsonl'), [[185, 'calm', 'baseline, nothing new'], [125, 'degraded', '1 new error on checkout'], [65, 'degraded', 'checkout error still there'], [5, 'calm', 'back to baseline']]
  .map(([min, state, summary]) => { const startedAt = new Date(t0 - (min as number) * 60000).toISOString(); return JSON.stringify({ startedAt, state, pass: { v: 1, status: 'ok', level: 'ok', summary, startedAt, minutes: 2, quiet: false, dryRun: false } }); }).join('\n') + '\n');
writeFileSync(join(root, 'config.json'), JSON.stringify({ modules: { tickets: { pattern: 'OPS-(\\d{3})', label: 'Ops ticket', done: ['Done'] }, quota: { file: join(root, 'usage.json') }, deployments: { file: join(root, 'deployments.json') },
  automations: [{ id: 'prod-health', label: 'Prod health', icon: '🩺', everyMinutes: 60, history: join(root, 'health.jsonl'), health: { field: 'state', ok: ['calm'], warn: ['degraded'], error: ['incident'] } }] } }));

const env = { ...process.env, USERPROFILE: home, LOCALAPPDATA: lad };
const server = spawn(process.execPath, [join(REPO, 'server', 'src', 'main.ts'), '--port', String(PORT), '--no-background', '--allow-write',
  '--driver', DRIVER_EXE, '--config', join(root, 'config.json'), '--tailscale', ''], { env, stdio: 'inherit', windowsHide: true });
server.on('exit', (code) => { stop(); process.exit(code ?? 0); });
// Killed without notice, none of the above runs: a detached watcher then stops the server and removes the folder.
// Started from the temporary folder, so that it holds no folder of the repository.
spawn(process.execPath, [join(REPO, 'server', 'scripts', 'demo-watch.ts'), String(process.pid), String(server.pid ?? 0), root],
  { cwd: tmpdir(), detached: true, stdio: 'ignore', windowsHide: true }).unref();
console.log(`Demo profile in ${root}\nOpen http://localhost:${PORT}/ — Ctrl+C to stop.`);
