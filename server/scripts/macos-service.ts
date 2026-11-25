// macOS : le serveur lancé à l'ouverture de session par launchd, et sa mise à jour automatique.
//
//   npm run service -- install [--port 8765] [--auto-update] [--every <minutes>]
//   npm run service -- status
//   npm run service -- update [--dry-run] [--port 8765]
//   npm run service -- uninstall
//
// `install` écrit un agent launchd (~/Library/LaunchAgents/sessions-desk.server.plist) qui lance le serveur DE CE
// CLONE (`node server/src/main.ts --port <port>`) à l'ouverture de session et le relance s'il s'arrête (KeepAlive).
// Le PATH de l'agent est celui du terminal qui lance `install` : tmux, git, gh et claude s'y trouvent comme ici.
// Avec --auto-update, un second agent (sessions-desk.update) lance une passe `update` toutes les --every minutes (5).
//
// Une passe `update` : `git fetch`, puis avance le clone jusqu'à `deploy/green` — la branche que la CI pousse jusqu'au
// dernier commit de `main` dont tous les contrôles sont verts — et relance le serveur si son code a changé. Page
// seule changée : rien à relancer, le serveur relit la page sur disque et les pages ouvertes se rechargent. Elle ne
// fait rien, et dit pourquoi, si le clone n'est pas sur `main`, a des modifications ou des commits locaux, ou est
// déjà plus loin que `deploy/green`. Si le serveur relancé ne répond pas, le clone revient au commit d'avant, le
// serveur est relancé, et ce commit-là n'est plus retenté.
//
// Différences voulues avec Windows (server/watchdog) : le serveur tourne dans le clone, pas dans une copie — un clone
// réservé à cet usage est donc préférable ; pas de détection d'un serveur vivant mais figé ; ni étiqueteur ni
// surveillant Teams posés. Décisions de mise à jour : <données>/sessions-desk/auto-update.json ; journaux :
// ~/Library/Logs/sessions-desk/.
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SERVER_LABEL = 'sessions-desk.server';
export const UPDATE_LABEL = 'sessions-desk.update';
const REPO = resolve(fileURLToPath(import.meta.url), '..', '..', '..');
const SELF = fileURLToPath(import.meta.url);

// ───── plist ─────
export type PlistValue = string | number | boolean | PlistValue[] | { [key: string]: PlistValue };
const xml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function node(v: PlistValue, pad: string): string {
  if (typeof v === 'string') return `${pad}<string>${xml(v)}</string>\n`;
  if (typeof v === 'number') return `${pad}<integer>${Math.trunc(v)}</integer>\n`;
  if (typeof v === 'boolean') return `${pad}<${v}/>\n`;
  if (Array.isArray(v)) return `${pad}<array>\n${v.map((x) => node(x, pad + '  ')).join('')}${pad}</array>\n`;
  return `${pad}<dict>\n${Object.entries(v).map(([k, x]) => `${pad}  <key>${xml(k)}</key>\n${node(x, pad + '  ')}`).join('')}${pad}</dict>\n`;
}
/** Un fichier .plist (XML) pour launchd. */
export function plist(v: { [key: string]: PlistValue }): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n${node(v, '')}</plist>\n`;
}

export interface AgentOptions {
  label: string; node: string; repo: string; port: number; logDir: string; path: string;
  /** Variables d'environnement de plus (tests : profil jetable). */
  env?: Record<string, string>;
  /** Options du serveur de plus (tests : --no-background…). */
  args?: string[];
}
/** L'agent du serveur : lancé à l'ouverture de session, relancé s'il s'arrête (10 s au moins entre deux lancements). */
export function serverAgent(o: AgentOptions): { [key: string]: PlistValue } {
  return {
    Label: o.label,
    ProgramArguments: [o.node, join(o.repo, 'server', 'src', 'main.ts'), '--port', String(o.port), ...(o.args ?? [])],
    WorkingDirectory: o.repo,
    EnvironmentVariables: { PATH: o.path, ...(o.env ?? {}) },
    RunAtLoad: true, KeepAlive: true, ThrottleInterval: 10,
    StandardOutPath: join(o.logDir, 'server.out.log'), StandardErrorPath: join(o.logDir, 'server.err.log'),
  };
}
/** L'agent de mise à jour : une passe `update` toutes les `everyMinutes`. */
export function updateAgent(o: AgentOptions & { everyMinutes: number }): { [key: string]: PlistValue } {
  return {
    Label: o.label,
    ProgramArguments: [o.node, join(o.repo, 'server', 'scripts', 'macos-service.ts'), 'update', '--port', String(o.port)],
    WorkingDirectory: o.repo,
    EnvironmentVariables: { PATH: o.path, ...(o.env ?? {}) },
    RunAtLoad: false, StartInterval: o.everyMinutes * 60,
    StandardOutPath: join(o.logDir, 'update.out.log'), StandardErrorPath: join(o.logDir, 'update.err.log'),
  };
}

// ───── décisions de mise à jour (pures) ─────
export type Plan = 'none' | 'page' | 'restart';
/** Fichiers modifiés entre deux commits → faut-il relancer le serveur ? Même règle que Get-DeployPlan (Deploy-Plan.ps1),
 *  pour ce qui existe ici : le code du serveur relance, la page seule se remplace à chaud, le reste ne compte pas. */
export function updatePlan(changed: string[]): Plan {
  const files = changed.map((f) => f.trim().replace(/\\/g, '/')).filter(Boolean);
  if (files.some((f) => f.startsWith('server/src/') || f === 'server/package.json')) return 'restart';
  return files.some((f) => f.startsWith('page/')) ? 'page' : 'none';
}

export interface CloneState {
  branch: string; dirty: boolean; ahead: number; head: string;
  /** `deploy/green` du dépôt distant ; null : la branche n'existe pas. */
  target: string | null;
  /** HEAD est-il un ancêtre de la cible (la cible est en avant) ? */
  targetAhead: boolean;
  /** Commit dont le serveur n'a pas démarré à la dernière tentative. */
  failed?: string | null;
}
export interface Decision { action: 'none' | 'refuse' | 'wait' | 'update'; why: string }
export function updateDecision(s: CloneState): Decision {
  const short = (c: string): string => c.slice(0, 10);
  if (!s.target) return { action: 'wait', why: 'branche deploy/green absente du dépôt distant' };
  if (s.head === s.target) return { action: 'none', why: 'déjà sur la dernière version' };
  if (s.branch !== 'main') return { action: 'refuse', why: `clone sur la branche « ${s.branch} », pas main` };
  if (s.dirty) return { action: 'refuse', why: 'modifications non commitées dans le clone' };
  if (s.ahead > 0) return { action: 'refuse', why: `${s.ahead} commit(s) local(aux) absents de main` };
  if (!s.targetAhead) return { action: 'wait', why: `clone plus loin que la dernière version verte (${short(s.target)}) : attente de ses contrôles` };
  if (s.failed === s.target) return { action: 'wait', why: `${short(s.target)} n'a pas démarré à la dernière tentative : attente d'une version suivante` };
  return { action: 'update', why: `main est passé à ${short(s.target)}, contrôles verts` };
}

// ───── launchd ─────
const domain = (): string => `gui/${userInfo().uid}`;
const agentsDir = (): string => join(homedir(), 'Library', 'LaunchAgents');
const logsDir = (): string => join(homedir(), 'Library', 'Logs', 'sessions-desk');
const launchctl = (...a: string[]): { code: number; out: string } => {
  const r = spawnSync('launchctl', a, { encoding: 'utf8' });
  return { code: r.status ?? 1, out: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() };
};
/** Pose (ou remplace) un agent et le charge. Rend le chemin de son fichier. */
export function loadAgent(def: { [key: string]: PlistValue }, dir = agentsDir()): string {
  const label = String(def.Label); const file = join(dir, `${label}.plist`);
  mkdirSync(dir, { recursive: true });
  for (const k of ['StandardOutPath', 'StandardErrorPath']) if (typeof def[k] === 'string') mkdirSync(resolve(def[k] as string, '..'), { recursive: true });
  launchctl('bootout', `${domain()}/${label}`);          // déjà chargé : remplacé ; sinon l'échec est attendu
  writeFileSync(file, plist(def), { encoding: 'utf8', mode: 0o644 });
  // Un agent que l'on vient de retirer peut mettre un instant à disparaître : bootstrap répond alors « Input/output error ».
  let r = launchctl('bootstrap', domain(), file);
  for (let i = 0; i < 10 && r.code !== 0; i++) { spawnSync('sleep', ['0.5']); r = launchctl('bootstrap', domain(), file); }
  if (r.code !== 0) throw new Error(`launchctl bootstrap ${label} : ${r.out || `code ${r.code}`}`);
  return file;
}
/** Retire un agent (déchargé, fichier supprimé). Faux s'il n'y en avait pas. */
export function unloadAgent(label: string, dir = agentsDir()): boolean {
  const file = join(dir, `${label}.plist`);
  const was = launchctl('bootout', `${domain()}/${label}`).code === 0 || existsSync(file);
  rmSync(file, { force: true });
  return was;
}
export const agentLoaded = (label: string): boolean => launchctl('print', `${domain()}/${label}`).code === 0;
export const restartAgent = (label: string): boolean => launchctl('kickstart', '-k', `${domain()}/${label}`).code === 0;

export async function pingUp(port: number, seconds: number): Promise<boolean> {
  const until = Date.now() + seconds * 1000;
  do {
    try { if ((await fetch(`http://localhost:${port}/api/ping`, { signal: AbortSignal.timeout(3000) })).ok) return true; } catch { /* pas encore */ }
    await new Promise((ok) => setTimeout(ok, 500));
  } while (Date.now() < until);
  return false;
}

// ───── commandes ─────
const opt = (argv: string[], name: string): string | undefined => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
function portOf(argv: string[]): number {
  const p = Number(opt(argv, '--port') ?? 8765);
  if (!Number.isInteger(p) || p < 1024 || p > 65535) throw new Error('--port : un port entre 1024 et 65535');
  return p;
}
const dataDir = (): string => join(homedir(), 'Library', 'Application Support', 'sessions-desk');

async function install(argv: string[]): Promise<number> {
  const port = portOf(argv); const every = Number(opt(argv, '--every') ?? 5);
  if (!Number.isInteger(every) || every < 2) throw new Error('--every : 2 minutes au moins');
  const base: AgentOptions = { label: SERVER_LABEL, node: process.execPath, repo: REPO, port, logDir: logsDir(), path: process.env.PATH ?? '/usr/bin:/bin:/usr/sbin:/sbin' };
  if (spawnSync('tmux', ['-V'], { stdio: 'ignore' }).status !== 0) console.log('Attention : tmux introuvable dans le PATH. Sans lui, les sessions sont listées mais ni lues ni pilotées (brew install tmux, puis relancer install).');
  const file = loadAgent(serverAgent(base));
  console.log(`Agent ${SERVER_LABEL} posé : ${file}`);
  if (argv.includes('--auto-update')) {
    console.log(`Agent ${UPDATE_LABEL} posé : ${loadAgent(updateAgent({ ...base, label: UPDATE_LABEL, everyMinutes: every }))} (toutes les ${every} min)`);
    console.log('Ce poste exécutera, sans relecture, ce qui arrive sur main une fois ses contrôles verts.');
  }
  if (await pingUp(port, 30)) { console.log(`Serveur en service : http://localhost:${port}/`); return 0; }
  console.error(`Le serveur ne répond pas sur le port ${port} après 30 s. Voir ${join(logsDir(), 'server.err.log')}`);
  return 1;
}

function status(): number {
  for (const label of [SERVER_LABEL, UPDATE_LABEL]) console.log(`${label} : ${agentLoaded(label) ? 'chargé' : existsSync(join(agentsDir(), `${label}.plist`)) ? 'posé, non chargé' : 'absent'}`);
  const f = join(dataDir(), 'auto-update.json');
  if (existsSync(f)) console.log(`dernière passe de mise à jour : ${readFileSync(f, 'utf8').trim()}`);
  console.log(`journaux : ${logsDir()}`);
  return 0;
}

function uninstall(): number {
  for (const label of [UPDATE_LABEL, SERVER_LABEL]) console.log(`${label} : ${unloadAgent(label) ? 'retiré' : 'absent'}`);
  return 0;
}

/** Ce dont une passe de mise à jour a besoin : le clone, ses dossiers, et de quoi relancer le serveur (launchd ; simulé
 *  dans les tests, qui font tourner la passe sur un dépôt jetable). */
export interface UpdateEnv {
  repo: string; dataDir: string; logDir: string; dry: boolean;
  loaded: () => boolean; restart: () => void; up: (seconds: number) => Promise<boolean>; say?: (line: string) => void;
}
export async function runUpdate(e: UpdateEnv): Promise<number> {
  const { dry } = e; const say = e.say ?? ((l: string) => console.log(l));
  const git = (...a: string[]): string => execFileSync('git', ['-C', e.repo, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const gitOk = (...a: string[]): boolean => spawnSync('git', ['-C', e.repo, ...a], { stdio: 'ignore' }).status === 0;
  const stateFile = join(e.dataDir, 'auto-update.json');
  let last: { action?: string; why?: string; failed?: string | null } = {};
  try { last = JSON.parse(readFileSync(stateFile, 'utf8')) as typeof last; } catch { /* première passe */ }
  const save = (action: string, why: string, failed: string | null = last.failed ?? null): void => {
    say(`${action} : ${why}`);
    if (dry) return;
    mkdirSync(e.dataDir, { recursive: true }); mkdirSync(e.logDir, { recursive: true });
    writeFileSync(stateFile, `${JSON.stringify({ at: new Date().toISOString(), action, why, failed })}\n`);
    // Le journal ne répète pas la même raison à chaque passe.
    if (action !== 'none' && (action !== last.action || why !== last.why)) appendFileSync(join(e.logDir, 'update.log'), `${new Date().toISOString()} ${action} : ${why}\n`);
  };
  if (!gitOk('fetch', '-q', 'origin', 'main')) { save('wait', 'git fetch en échec (réseau ?)'); return 0; }
  const hasGreen = gitOk('fetch', '-q', 'origin', '+refs/heads/deploy/green:refs/remotes/origin/deploy/green');
  const head = git('rev-parse', 'HEAD'); const target = hasGreen ? git('rev-parse', 'origin/deploy/green') : null;
  const d = updateDecision({
    branch: git('rev-parse', '--abbrev-ref', 'HEAD'), dirty: git('status', '--porcelain') !== '', ahead: Number(git('rev-list', '--count', 'origin/main..HEAD')),
    head, target, targetAhead: !!target && gitOk('merge-base', '--is-ancestor', head, target), failed: last.failed ?? null,
  });
  if (d.action !== 'update' || !target) { save(d.action, d.why); return 0; }
  const plan = updatePlan(git('diff', '--name-only', head, target).split('\n'));
  if (dry) { say(`update : ${d.why} (${plan === 'restart' ? 'serveur relancé' : plan === 'page' ? 'page seule, sans relance' : 'rien à relancer'} ; à blanc : rien n'est fait)`); return 0; }
  const short = target.slice(0, 10);
  if (!gitOk('merge', '-q', '--ff-only', target)) { save('failed', `${short} : git merge --ff-only en échec`); return 1; }
  if (plan !== 'restart') { save('updated', `${short} en service (${plan === 'page' ? 'page remplacée à chaud, serveur non relancé' : 'rien qui concerne le serveur'})`, null); return 0; }
  if (!e.loaded()) { save('updated', `${short} dans le clone ; agent ${SERVER_LABEL} non chargé : serveur non relancé`, null); return 0; }
  e.restart();
  if (await e.up(60)) { save('updated', `${short} en service (serveur relancé)`, null); return 0; }
  // Le nouveau serveur reste muet : retour au commit d'avant (le clone était propre et sans commit local, vérifié plus haut).
  const back = gitOk('reset', '-q', '--hard', head); e.restart();
  const up = back && await e.up(60);
  save('failed', `${short} : le serveur ne répond pas après relance ; ${back ? `clone revenu à ${head.slice(0, 10)}, ${up ? 'serveur de nouveau en service' : 'serveur TOUJOURS muet'}` : 'retour en arrière en échec'}`, target);
  return 1;
}

async function main(argv: string[]): Promise<number> {
  const cmd = argv[0];
  if (!cmd || !['install', 'uninstall', 'status', 'update'].includes(cmd)) { console.error('usage : npm run service -- install [--port 8765] [--auto-update] [--every <minutes>] | status | update [--dry-run] | uninstall'); return 2; }
  if (process.platform !== 'darwin') { console.error('macOS seulement (launchd). Sous Windows : server/watchdog.'); return 2; }
  if (cmd === 'install') return install(argv);
  if (cmd === 'update') { const port = portOf(argv); return runUpdate({ repo: REPO, dataDir: dataDir(), logDir: logsDir(), dry: argv.includes('--dry-run'), loaded: () => agentLoaded(SERVER_LABEL), restart: () => { restartAgent(SERVER_LABEL); }, up: (s) => pingUp(port, s) }); }
  return cmd === 'status' ? status() : uninstall();
}

if (process.argv[1] && resolve(process.argv[1]) === SELF) {
  main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.error((e as Error).message); process.exit(1); });
}
