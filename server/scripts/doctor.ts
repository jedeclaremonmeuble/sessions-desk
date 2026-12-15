// Bilan du poste : `npm run doctor [-- --port <n>] [--config <fichier>] [--json]`.
// Passe en revue ce dont le serveur dépend HORS du dépôt et qui casse sans bruit : Node, outils du PATH, fichier de
// configuration, serveur qui répond, pilote compilé, hook et skill de Claude Code, dossier d'état, copie déployée et
// tâches planifiées, fichiers et programmes nommés par les modules allumés. Chaque ligne en défaut dit quoi lancer.
// Lecture seule : rien n'est écrit, installé ni réparé, et aucun `git fetch` n'est fait (le retard de la copie
// déployée se lit sur ce que le clone connaît déjà). La seule requête va à /api/ping du serveur du poste.
// Les décisions sont des fonctions pures (testées) ; `main` ne fait que relever les faits. Elles s'appuient sur le code
// qui fait déjà le travail (install-hook, install-skill, modules.ts, version.ts), pour ne pas dériver.
// --port : serveur visé (8765 par défaut). --config : comme le serveur (puis SD_CONFIG, puis le fichier du poste).
// --json : les sections telles quelles, pour un programme.
// Code de sortie : 0 sans erreur (les avertissements n'en sont pas), 1 au moins une erreur, 2 option invalide.
import { execFileSync, spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, lstatSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from '../src/config.ts';
import type { Modules } from '../src/modules.ts';
import { parseDeployed, type AppVersion } from '../src/version.ts';
import { addHooks, hookUrl } from './install-hook.ts';
import { defaultDir, FILES } from './install-skill.ts';

export type Level = 'ok' | 'info' | 'warn' | 'error';
/** Un contrôle : ce qui a été constaté, ses détails, et quoi lancer quand il est en défaut. */
export interface Check { level: Level; text: string; details?: string[]; fix?: string }
export interface Section { title: string; checks: Check[] }

const ok = (text: string): Check => ({ level: 'ok', text });
const info = (text: string, fix?: string): Check => ({ level: 'info', text, ...(fix ? { fix } : {}) });
const warn = (text: string, fix?: string): Check => ({ level: 'warn', text, ...(fix ? { fix } : {}) });
const error = (text: string, fix?: string): Check => ({ level: 'error', text, ...(fix ? { fix } : {}) });

// ───────────── environnement ─────────────

/** Node 22.18 au moins : le serveur lance ses sources TypeScript telles quelles. */
export function nodeCheck(version: string): Check {
  const m = /^v?(\d+)\.(\d+)/.exec(version);
  const good = !!m && (Number(m[1]) > 22 || (Number(m[1]) === 22 && Number(m[2]) >= 18));
  return good ? ok(`Node.js ${version}`) : error(`Node.js ${version} : 22.18 ou plus est attendu`, 'installer une version récente de Node.js (https://nodejs.org/)');
}

const isFile = (p: string): boolean => { try { return !lstatSync(p).isDirectory(); } catch { return false; } };

/** Chemin d'un programme : tel quel s'il est absolu, sinon cherché dans le PATH (avec PATHEXT sous Windows). */
export function findOnPath(name: string, env: NodeJS.ProcessEnv = process.env, platform: string = process.platform): string | null {
  if (isAbsolute(name)) return isFile(name) ? name : null;
  const exts = platform === 'win32' ? ['', ...(env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)] : [''];
  for (const dir of (env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean)) {
    for (const e of exts) { const p = join(dir, name + e); if (isFile(p)) return p; }
  }
  return null;
}

export interface ToolFacts {
  platform: string;
  has: (name: string) => boolean;
  /** gh a un jeton enregistré : true, false, null non vérifié (gh absent). */
  ghAuth: boolean | null;
  /** Réglage en vigueur : '' = accès distant coupé. */
  tailscaleExe: string;
}
export function toolChecks(f: ToolFacts): Check[] {
  const out: Check[] = [];
  out.push(f.has('claude') ? ok('claude : dans le PATH') : warn('claude : absent du PATH — la page ne pourra ni ouvrir ni rouvrir une session', 'installer Claude Code et s\'y connecter'));
  if (f.platform === 'win32') {
    out.push(f.has('wt') ? ok('Windows Terminal : présent') : warn('Windows Terminal (wt) : absent du PATH — les sessions doivent tourner dans ses onglets', 'winget install --id Microsoft.WindowsTerminal -e'));
    out.push(f.has('pwsh') ? ok('PowerShell 7 : présent') : info('PowerShell 7 (pwsh) : absent — nécessaire aux scripts de server/watchdog seulement', 'winget install Microsoft.PowerShell'));
  } else {
    out.push(f.has('tmux') ? ok('tmux : présent') : error('tmux : absent du PATH — hors de Windows, le serveur ne pilote que les sessions lancées dans tmux', 'brew install tmux (ou le paquet de la distribution)'));
  }
  out.push(f.has('git') ? ok('git : présent') : warn('git : absent du PATH — ni branche ni état des worktrees', 'installer Git'));
  if (!f.has('gh')) out.push(info('gh : absent — pas d\'état des pull requests (facultatif)', 'installer la CLI GitHub, puis gh auth login'));
  else out.push(f.ghAuth === false ? warn('gh : présent mais non connecté — pas d\'état des pull requests', 'gh auth login') : ok('gh : présent et connecté'));
  if (f.tailscaleExe === '') out.push(info('Tailscale : accès distant coupé (tailscaleExe vide)'));
  else out.push(f.has(f.tailscaleExe) ? ok('Tailscale : présent') : info(`Tailscale : absent (${f.tailscaleExe}) — pas d'accès depuis le téléphone (facultatif)`));
  return out;
}

// ───────────── configuration ─────────────

export interface ConfigFacts { file: string; exists: boolean; error: string | null; warnings: string[] }
export function configCheck(f: ConfigFacts): Check {
  if (!f.exists) return info(`${f.file} : absent — aucun module allumé, réglages par défaut`, 'npm run init-config');
  if (f.error) return error(`fichier illisible, tout ce qu'il règle est éteint — ${f.error}`, 'corriger le JSON du fichier');
  if (f.warnings.length) return { ...warn(`${f.file} : ${f.warnings.length} écart(s) au schéma, ces réglages sont ignorés`, 'npm run check-config'), details: f.warnings };
  return ok(`${f.file} : conforme au schéma`);
}

// ───────────── serveur ─────────────

/** Réponse de /api/ping ; null : personne ne répond. */
export interface Ping { status: number; body: unknown }
export function serverCheck(ping: Ping | null, port: number): Check {
  const url = `http://localhost:${port}/`;
  if (!ping) return warn(`aucun serveur ne répond sur ${url}`, `node src/main.ts --port ${port} (ou la tâche du chien de garde, voir « Déploiement »)`);
  const b = (ping.body && typeof ping.body === 'object' ? ping.body : {}) as Record<string, unknown>;
  if (ping.status === 200 && b.ok === true) return ok(`le serveur répond sur ${url}`);
  if (ping.status === 503 && b.ok === false) {
    const step = typeof b.step === 'string' && b.step ? `, arrêtée sur « ${b.step} »` : '';
    return error(`le serveur répond sur ${url}, mais sa boucle d'état ne tourne plus depuis ${Number(b.stale) || '?'} s${step}`, 'redémarrer le serveur ; la raison est dans le journal de performance (%TEMP%)');
  }
  return warn(`${url} répond ${ping.status} à /api/ping : est-ce bien Sessions Desk ?`);
}

export interface DriverFacts { cloneExe: string; cloneHas: boolean; deployedExe: string | null; deployedHas: boolean }
/** Le pilote Windows : celui de la copie déployée s'il y en a une, celui du clone sinon. */
export function driverChecks(f: DriverFacts): Check[] {
  const build = 'npm run build:driver';
  if (f.deployedExe === null) return [f.cloneHas ? ok(`pilote compilé : ${f.cloneExe}`) : error(`pilote absent : ${f.cloneExe} — sans lui, ni écran ni envoi`, build)];
  return [
    f.deployedHas ? ok(`pilote de la copie déployée : ${f.deployedExe}`) : error(`pilote absent de la copie déployée : ${f.deployedExe} — sans lui, ni écran ni envoi`, 'pwsh -NoProfile -File server/watchdog/Deploy.ps1'),
    f.cloneHas ? ok(`pilote du clone : ${f.cloneExe}`) : info(`pilote du clone absent : ${f.cloneExe} — utile seulement pour lancer le serveur ou les tests depuis ce clone`, build),
  ];
}

// ───────────── Claude Code ─────────────

/** Les hooks vers ce serveur (fin de tour, interruption) sont-ils dans settings.json ? `text` : son contenu, null s'il est absent. */
export function hookCheck(text: string | null, url: string, file: string): Check {
  const install = 'npm run install-hook';
  const absent = (): Check => info(`hooks « tour terminé » et « interruption » absents de ${file}, ou l'un des deux — « terminé » s'affiche avec quelques secondes de retard, l'auteur d'une interruption n'est pas connu (facultatif)`, install);
  if (text === null || !text.trim()) return absent();
  try {
    const value: unknown = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
    return addHooks(value, url) === null ? ok(`hooks « tour terminé » et « interruption » posés (${url})`) : absent();
  } catch (e) { return warn(`${file} : illisible (${(e as Error).message}) — le hook « tour terminé » ne peut pas y être vérifié`); }
}

/** La skill installée est-elle celle de ce clone ? Compare les fichiers posés à leurs sources. */
export function skillCheck(dir: string, files: Record<string, string> = FILES): Check {
  const install = 'npm run install-skill';
  const absent: string[] = [], stale: string[] = [];
  for (const [name, src] of Object.entries(files)) {
    let have: Buffer; try { have = readFileSync(join(dir, name)); } catch { absent.push(name); continue; }
    let want: Buffer; try { want = readFileSync(src); } catch { continue; }
    if (!have.equals(want)) stale.push(name);
  }
  if (absent.length === Object.keys(files).length) return info('skill « sessions-desk » non installée — les sessions ne se parlent pas entre elles (facultatif)', install);
  if (absent.length) return warn(`skill « sessions-desk » incomplète dans ${dir} (manque : ${absent.join(', ')})`, install);
  if (stale.length) return warn(`skill « sessions-desk » : ${stale.join(', ')} diffère de la version de ce clone`, install);
  return ok(`skill « sessions-desk » à jour dans ${dir}`);
}

const mb = (n: number): string => `${Math.round(n / 1024 / 1024)} Mo`;
export const BIG_JOURNAL_BYTES = 50 * 1024 * 1024;
export const MANY_BACKUPS = 30;
export interface StateFacts {
  claudeDir: string; hasClaude: boolean; hasProjects: boolean;
  /** Dossier d'état : null s'il n'existe pas encore. */
  stateWritable: boolean | null;
  journals: { name: string; size: number }[];
  /** Sauvegardes de config.json posées à côté de lui (éditeur de la page, init-config). */
  configBackups: number;
}
export function stateChecks(f: StateFacts): Check[] {
  if (!f.hasClaude) return [error(`${f.claudeDir} : absent — Claude Code n'a jamais tourné sur ce compte`, 'lancer `claude` une fois et s\'y connecter')];
  const out: Check[] = [];
  out.push(f.hasProjects ? ok(`conversations de Claude Code : ${join(f.claudeDir, 'projects')}`) : warn(`${join(f.claudeDir, 'projects')} : absent — aucune conversation à lister`, 'lancer une session `claude`'));
  const state = join(f.claudeDir, 'state');
  if (f.stateWritable === null) out.push(info(`${state} : pas encore créé (le serveur le crée à son premier démarrage)`));
  else out.push(f.stateWritable ? ok(`dossier d'état accessible en écriture : ${state}`) : error(`${state} : écriture refusée — favoris, « vu » et journaux ne sont plus tenus`, 'rendre le dossier accessible en écriture'));
  for (const j of f.journals.filter((x) => x.size > BIG_JOURNAL_BYTES)) out.push(warn(`${j.name} : ${mb(j.size)} — un journal de cette taille ralentit le démarrage`, 'serveur arrêté, archiver ou tronquer le fichier'));
  if (f.configBackups > MANY_BACKUPS) out.push(info(`${f.configBackups} sauvegardes de config.json à côté du fichier : les plus anciennes peuvent être supprimées`));
  return out;
}

// ───────────── déploiement (Windows) ─────────────

export interface Task { name: string; state: string }
/** Sortie de la commande PowerShell de `main` : une tâche par ligne, « nom<TAB>état ». */
export function parseTasks(stdout: string): Task[] {
  return stdout.split(/\r?\n/).map((l) => l.split('\t')).filter((p) => p.length === 2 && p[0]!.trim()).map((p) => ({ name: p[0]!.trim(), state: p[1]!.trim() }));
}

/** auto-update.txt : la date de la dernière passe, puis « action : raison ». */
export function parseDecision(text: string): { at: number; action: string; why: string } | null {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  const at = Date.parse(lines[0] ?? ''); const m = /^(\w+) : (.*)$/.exec(lines[1] ?? '');
  return Number.isFinite(at) && m ? { at, action: m[1]!, why: m[2]! } : null;
}

export const STALE_UPDATE_HOURS = 6;
export interface DeployFacts {
  port: number; runDir: string;
  /** DEPLOYED.txt de la copie en service ; null : pas de copie. */
  deployed: AppVersion | null;
  /** Commits qui séparent la copie de `target`, d'après ce que le clone connaît ; null : illisible. */
  behind: number | null; target: string;
  /** Tâches planifiées « sessions-desk… » ; null : illisibles. */
  tasks: Task[] | null;
  /** Contenu de auto-update.txt ; null : absent. */
  decision: string | null;
  now: number;
}
export function deployChecks(f: DeployFacts): Check[] {
  const install = `pwsh -NoProfile -File server/watchdog/Install-NodeWatchdog.ps1 -Port ${f.port}${f.port === 8765 ? ' -Primary' : ''}`;
  const deploy = 'pwsh -NoProfile -File server/watchdog/Deploy.ps1';
  if (!f.deployed) return [info(`aucune copie déployée dans ${f.runDir} : le serveur ne démarre pas tout seul à l'ouverture de session (facultatif)`, install)];
  const out: Check[] = [];
  const what = `copie déployée : version ${f.deployed.version ?? '?'}${f.deployed.commit ? ` (commit ${f.deployed.commit.slice(0, 10)})` : ''}`;
  if (f.behind === null) out.push(info(`${what} — retard sur ${f.target} illisible depuis ce clone`));
  else out.push(f.behind > 0 ? warn(`${what}, ${f.behind} commit(s) derrière ${f.target} (d'après le dernier git fetch de ce clone)`, deploy) : ok(`${what}, à jour avec ${f.target} (d'après le dernier git fetch de ce clone)`));
  if (f.tasks === null) { out.push(info('tâches planifiées illisibles : chien de garde et mise à jour automatique non vérifiés')); return out; }
  const dogName = `sessions-desk - Node ${f.port} (watchdog)`;
  const dog = f.tasks.find((t) => t.name === dogName);
  if (!dog) out.push(warn(`tâche « ${dogName} » absente : le serveur n'est ni lancé à l'ouverture de session ni relancé s'il tombe`, install));
  else out.push(/^disabled$/i.test(dog.state) ? warn(`tâche « ${dogName} » désactivée (un déploiement en cours la coupe un instant ; sinon elle est restée coupée)`, deploy) : ok(`chien de garde : tâche « ${dogName} » active`));
  // Le nom de la tâche porte des accents : seul son début, sans accent, est comparé (sortie de PowerShell en page de code OEM).
  if (!f.tasks.some((t) => t.name.startsWith('sessions-desk - mise'))) { out.push(info('mise à jour automatique non installée : ce poste ne suit pas main tout seul (facultatif)', 'pwsh -NoProfile -File server/watchdog/Auto-Update.ps1 -Install')); return out; }
  const d = f.decision === null ? null : parseDecision(f.decision);
  if (!d) { out.push(warn('mise à jour automatique installée, mais aucune passe n\'a encore laissé de décision', 'pwsh -NoProfile -File server/watchdog/Auto-Update.ps1 -DryRun')); return out; }
  const hours = (f.now - d.at) / 3_600_000; const line = `${d.action} : ${d.why}`;
  if (hours > STALE_UPDATE_HOURS) out.push(warn(`mise à jour automatique : dernière passe il y a ${Math.round(hours)} h (${line}) — la tâche tourne-t-elle encore ?`, 'pwsh -NoProfile -File server/watchdog/Auto-Update.ps1 -DryRun'));
  else if (d.action === 'failed') out.push(error(`mise à jour automatique en échec — ${d.why}`, deploy));
  else if (d.action === 'refuse') out.push(warn(`mise à jour automatique refusée — ${d.why}`, 'remettre le clone sur un main propre'));
  else out.push(ok(`mise à jour automatique : ${line}`));
  return out;
}

// ───────────── modules ─────────────

export interface Probe { exists: (path: string) => boolean; has: (program: string) => boolean }
/** Ce que les modules allumés nomment hors du dépôt : dossiers, fichiers, programmes. */
export function moduleChecks(m: Modules, extra: { newFolders: string[]; pathPrefix: string }, p: Probe): Check[] {
  const out: Check[] = [];
  const need = (level: 'warn' | 'error', label: string, path: string): boolean => { if (!path || p.exists(path)) return true; out.push({ level, text: `${label} : ${path} n'existe pas` }); return false; };
  const program = (level: 'warn' | 'error', label: string, name: string | undefined): boolean => { if (!name || p.has(name)) return true; out.push({ level, text: `${label} : le programme « ${name} » est introuvable` }); return false; };
  const fine = (all: boolean[], text: string): void => { if (all.every(Boolean)) out.push(ok(text)); };
  if (m.launcher) {
    const l = m.launcher;
    fine([need('error', 'launcher.root', l.root), need('error', 'launcher.cli', l.cli), need('warn', 'launcher.cardsApi', l.cardsApi),
      l.cli || l.cardsApi ? program('error', 'launcher.python', l.python) : true], 'launcher : dossier, commandes et python présents');
  }
  if (m.quota) {
    if (m.quota.probe) out.push(ok('quota : sonde intégrée'));
    else fine([need('warn', 'quota.file (le collecteur a-t-il tourné ?)', m.quota.file)], 'quota : relevé présent');
  }
  if (m.deployments) fine([need('warn', 'deployments.file (le collecteur a-t-il tourné ?)', m.deployments.file)], 'deployments : relevé présent');
  if (m.gestures) fine([need('warn', 'gestures.file (aucun geste encore journalisé ?)', m.gestures.file)], 'gestures : journal présent');
  for (const a of m.automations) {
    const id = `automations « ${a.id} »`;
    const good = [need('error', `${id}, cli`, a.cli), a.cli ? program('error', `${id}, python`, a.python) : true];
    if (a.run) good.push(need('error', `${id}, run.promptFile`, a.run.promptFile), need('error', `${id}, run.cwd`, a.run.cwd), program('error', `${id}, claude`, 'claude'));
    if (!p.exists(a.history) && !(a.run && good.some((g) => !g))) out.push(info(`${id} : pas encore d'historique (${a.history})`));
    else fine(good, `${id} : historique${a.cli ? ' et commande' : ''} présents`);
  }
  if (m.workflows?.command) fine([program('error', 'workflows.command', m.workflows.command[0])], 'workflows : commande du poste présente');
  else if (m.workflows) fine([program('error', 'workflows (lus par gh)', 'gh')], `workflows : gh présent (${m.workflows.repos.length} dépôt(s))`);
  if (m.environments) fine([program('error', 'environments.command', m.environments.command[0])], 'environments : commande présente');
  if (m.flags) fine([program('error', 'flags.command', m.flags.command[0])], 'flags : commande présente');
  if (m.tracking) fine([program('error', 'tracking.command', m.tracking.command[0])], 'tracking : commande présente');
  if (m.datadog?.apiKeyFile) need('error', 'datadog.apiKeyFile', m.datadog.apiKeyFile);
  if (m.datadog?.dashboard?.embedUrl && m.datadog.dashboard.credentialFile) need('warn', 'datadog.dashboard.credentialFile', m.datadog.dashboard.credentialFile);
  if (m.events.length) fine(m.events.map((e) => program('error', `events « ${e.label} »`, e.command[0])), `events : ${m.events.length} commande(s) présente(s)`);
  if (m.connections.length) fine(m.connections.map((c) => program('warn', `connections « ${c.id} »`, c.check[0])), `connections : ${m.connections.length} outil(s) présent(s)`);
  if (m.search) {
    if (m.search.keyFile) fine([need('error', 'search.keyFile', m.search.keyFile)], `search : fichier de clé présent (${m.search.url})`);
    else out.push(info(`search : clé attendue dans SD_SEARCH_KEY (${m.search.url})`));
  }
  for (const dir of extra.newFolders) need('warn', 'newSession.folders', dir);
  need('warn', 'ui.pathPrefix', extra.pathPrefix);
  const unchecked = [m.teams ? 'teams' : '', m.tickets ? 'tickets' : '', m.team ? 'team' : ''].filter(Boolean);
  if (unchecked.length) out.push(info(`allumés, sans rien à vérifier ici : ${unchecked.join(', ')}`));
  if (!out.length) out.push(info('aucun module allumé'));
  return out;
}

// ───────────── rendu ─────────────

const MARK: Record<Level, string> = { ok: '✓', info: '·', warn: '!', error: '✗' };
export function count(sections: Section[], level: Level): number {
  return sections.reduce((n, s) => n + s.checks.filter((c) => c.level === level).length, 0);
}
export function render(sections: Section[], port: number): string {
  const lines = [`Sessions Desk — bilan du poste (serveur du port ${port})`];
  for (const s of sections.filter((x) => x.checks.length)) {
    lines.push('', s.title);
    for (const c of s.checks) {
      lines.push(`  ${MARK[c.level]} ${c.text}`);
      for (const d of c.details ?? []) lines.push(`      ${d}`);
      if (c.fix) lines.push(`      → ${c.fix}`);
    }
  }
  const e = count(sections, 'error'), w = count(sections, 'warn');
  lines.push('', e || w ? `Bilan : ${e} erreur(s), ${w} avertissement(s).` : 'Bilan : rien à signaler.', '✓ en ordre   · à savoir   ! à regarder   ✗ à corriger');
  return lines.join('\n') + '\n';
}

// ───────────── relevé des faits ─────────────

const run = (exe: string, args: string[], timeout = 15000): { status: number | null; stdout: string } => {
  const r = spawnSync(exe, args, { encoding: 'utf8', timeout, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  return { status: r.error ? null : r.status, stdout: r.stdout ?? '' };
};

/** gh a-t-il un jeton enregistré ? `gh auth token` ne passe pas par le réseau, et sa sortie (le jeton) n'est pas lue.
 *  `gh auth status` n'est pas fiable ici : il dit « invalide » pour des jetons avec lesquels gh fonctionne. */
const ghSignedIn = (): boolean => spawnSync('gh', ['auth', 'token'], { timeout: 15000, windowsHide: true, stdio: 'ignore' }).status === 0;

async function ping(port: number): Promise<Ping | null> {
  try {
    const r = await fetch(`http://localhost:${port}/api/ping`, { signal: AbortSignal.timeout(3000) });
    let body: unknown = null; try { body = await r.json(); } catch { /* pas du JSON : un autre programme */ }
    return { status: r.status, body };
  } catch { return null; }
}

/** Retard de `commit` sur deploy/green (ou main sans elle), d'après les références que le clone a déjà. */
function behindOf(repo: string, commit: string | null): { behind: number | null; target: string } {
  const git = (...a: string[]): string => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8', timeout: 5000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  let target = 'origin/deploy/green';
  try { git('rev-parse', '--verify', '-q', target); } catch { target = 'origin/main'; }
  if (!commit) return { behind: null, target };
  try { return { behind: Number(git('rev-list', '--count', `${commit}..${target}`)), target }; } catch { return { behind: null, target }; }
}

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Le serveur Typesense du module « search » répond-il ? (`/health`, sans clé) */
export function searchCheck(url: string, up: boolean): Check {
  return up ? ok(`search : Typesense répond (${url})`) : warn(`search : Typesense ne répond pas (${url}) — la recherche locale répond à sa place`, 'démarrer le serveur Typesense (README, « Search through Typesense »)');
}

export async function collect(argv: string[]): Promise<{ port: number; sections: Section[] }> {
  const cfg = parseArgs(argv.includes('--port') ? argv : ['--port', '8765', ...argv]);
  if (!Number.isInteger(cfg.port) || cfg.port < 1 || cfg.port > 65535) throw new Error(`--port : ${cfg.port} n'est pas un port`);
  const win = process.platform === 'win32';
  const has = (name: string): boolean => findOnPath(name) !== null;

  const environment: Check[] = [nodeCheck(process.version),
    ...toolChecks({ platform: process.platform, has, ghAuth: has('gh') ? ghSignedIn() : null, tailscaleExe: cfg.tailscaleExe })];

  const configuration: Check[] = [configCheck({ file: cfg.configFile, exists: existsSync(cfg.configFile), error: cfg.configError, warnings: cfg.configWarnings })];

  const runDir = join(cfg.localAppData, 'sessions-desk', `node-${cfg.port}`);
  let deployed: AppVersion | null = null;
  try { deployed = parseDeployed(readFileSync(join(runDir, 'DEPLOYED.txt'), 'utf8')); } catch { /* pas de copie déployée */ }

  const server: Check[] = [serverCheck(await ping(cfg.port), cfg.port)];
  if (win) {
    const deployedExe = deployed ? join(runDir, '.build', 'driver', basename(cfg.driverExe)) : null;
    server.push(...driverChecks({ cloneExe: cfg.driverExe, cloneHas: existsSync(cfg.driverExe), deployedExe, deployedHas: !!deployedExe && existsSync(deployedExe) }));
  }

  const settingsFile = join(cfg.claude, 'settings.json');
  let settingsText: string | null = null; try { settingsText = readFileSync(settingsFile, 'utf8'); } catch { /* absent */ }
  const stateDir = join(cfg.claude, 'state');
  let stateWritable: boolean | null = null;
  if (existsSync(stateDir)) { try { accessSync(stateDir, constants.W_OK); stateWritable = true; } catch { stateWritable = false; } }
  const journals: { name: string; size: number }[] = [];
  try { for (const n of readdirSync(stateDir)) if (n.endsWith('.jsonl')) { try { journals.push({ name: n, size: statSync(join(stateDir, n)).size }); } catch { /* disparu entre-temps */ } } } catch { /* pas de dossier */ }
  let configBackups = 0;
  try { const base = `${basename(cfg.configFile)}.bak-`; configBackups = readdirSync(dirname(cfg.configFile)).filter((n) => n.startsWith(base)).length; } catch { /* pas de dossier */ }
  const claudeCode: Check[] = [
    ...stateChecks({ claudeDir: cfg.claude, hasClaude: existsSync(cfg.claude), hasProjects: existsSync(join(cfg.claude, 'projects')), stateWritable, journals, configBackups }),
    hookCheck(settingsText, hookUrl(cfg.port), settingsFile),
    skillCheck(defaultDir(cfg.home)),
  ];

  const deployment: Check[] = [];
  if (win) {
    let tasks: Task[] | null = null;
    if (deployed) {
      const r = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "Get-ScheduledTask -TaskName 'sessions-desk*' -ErrorAction SilentlyContinue | ForEach-Object { $_.TaskName + [char]9 + $_.State }"], 30000);
      if (r.status === 0) tasks = parseTasks(r.stdout);
    }
    let decision: string | null = null; try { decision = readFileSync(join(cfg.localAppData, 'sessions-desk', 'auto-update.txt'), 'utf8'); } catch { /* jamais passée */ }
    deployment.push(...deployChecks({ port: cfg.port, runDir, deployed, ...behindOf(REPO, deployed?.commit ?? null), tasks, decision, now: Date.now() }));
  }

  const modules = moduleChecks(cfg.modules, { newFolders: cfg.newFolders, pathPrefix: cfg.ui.pathPrefix }, { exists: existsSync, has });

  if (cfg.modules.search) {
    let up = false; try { up = (await fetch(cfg.modules.search.url + '/health', { signal: AbortSignal.timeout(3000) })).ok; } catch { /* injoignable */ }
    modules.push(searchCheck(cfg.modules.search.url, up));
  }

  return { port: cfg.port, sections: [
    { title: 'Environnement', checks: environment },
    { title: 'Configuration', checks: configuration },
    { title: 'Serveur', checks: server },
    { title: 'Claude Code', checks: claudeCode },
    { title: 'Déploiement', checks: deployment },
    { title: 'Modules', checks: modules },
  ] };
}

async function main(argv: string[]): Promise<number> {
  let result: { port: number; sections: Section[] };
  try { result = await collect(argv); } catch (e) { console.error(`${(e as Error).message}\nusage : npm run doctor [-- --port <n>] [--config <fichier>] [--json]`); return 2; }
  process.stdout.write(argv.includes('--json') ? JSON.stringify(result, null, 2) + '\n' : render(result.sections, result.port));
  return count(result.sections, 'error') ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
