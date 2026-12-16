// MÉNAGE DES SESSIONS AU REPOS — un automate livré avec le serveur, éteint tant qu'il n'est pas déclaré dans
// `modules.automations` (une entrée dont `cli` est ce fichier). Deploy.ps1 pose alors sa tâche planifiée.
//
//   node idle-cleanup.ts run [--dry-run] [--after-hours 24] [--max-points 3] [--port 8765]
//   node idle-cleanup.ts declared      code 0 : déclaré dans la configuration du poste ; 1 : non
//
// POURQUOI EN PLUS DE `autoClose` (auto-close.ts). La fermeture automatique ne ferme qu'une session sans rien qui
// reste : un seul point à traiter la retient pour toujours. Or presque toute session finie en laisse un ou deux
// (« vérifier à l'écran »), et elles s'accumulent avec leur mémoire. Ces points survivent à la fermeture (points.ts) :
// au bout d'un jour sans un mot, peu de points ne justifient plus un terminal ouvert. Tout le reste retient toujours.
//
// Le script ne ferme rien lui-même : il lit l'état du serveur du poste et lui demande la fermeture ordinaire
// (/api/close-many, règle « idle »), qui revérifie au dernier moment que chaque session est encore au repos.
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { asksText } from './asks-judge.ts';
import { workLeft } from './auto-close.ts';
import { parseAutomations, type AutomationDef, type PathEnv } from './modules.ts';
import { owedDismissed } from './owed-off.ts';
import type { PageMemory } from './page-memory.ts';
import type { Session } from './state.ts';
import { ieq, psString, stripBom } from './util.ts';

export interface CleanupRule { afterHours: number; maxPoints: number }
export const DEFAULT_RULE: CleanupRule = Object.freeze({ afterHours: 24, maxPoints: 3 });
/** Ce que le ménage lit de /api/state. */
export interface CleanupState {
  now: number; sessions: Session[]; favs?: string[]; memory?: PageMemory; teams?: { sessions?: Record<string, unknown> } | null;
  snoozed?: Record<string, unknown>; closing?: { id: number; running: boolean; result: CloseResult | null } | null;
}
export interface CloseResult { closed?: { title?: string; forced?: boolean }[]; skipped?: { title?: string; why?: string }[]; error?: string }
/** Une session au repos depuis assez longtemps : à fermer (`why` null), ou gardée et pourquoi. */
export interface CleanupItem { pid: number; title: string; hours: number; points: number; why: string | null }

/** Une de ses attentes est ouverte, ou sa réponse est arrivée sans lui être encore remise. PURE. */
const awaiting = (waits: unknown): boolean => (Array.isArray(waits) ? waits : []).some((w: { status?: unknown } | null) => w?.status === 'open' || w?.status === 'replied');

/** Le sort des sessions au repos depuis plus de `afterHours`, la plus ancienne d'abord ; les autres n'y sont pas. Un
 *  doute garde la session ouverte (état git inconnu, branche pas intégrée). PURE. */
export function cleanupPlan(d: CleanupState, rule: CleanupRule): CleanupItem[] {
  const favs = new Set(d.favs ?? []), off = owedDismissed(d.memory ?? {}, d.sessions);
  const out: CleanupItem[] = [];
  for (const s of d.sessions) {
    const since = Number(s.statusSince) || 0, hours = (d.now - since) / 3600e3;
    if (s.headless || !ieq(s.status, 'idle') || !since || hours < rule.afterHours) continue;
    const r = s as unknown as Record<string, unknown>, some = (v: unknown): boolean => Array.isArray(v) && v.length > 0;
    const left = workLeft(s), g = s.git, pr = psString(s.prInfo?.state), merged = ieq(pr, 'MERGED');
    const asks = asksText(s.reply ?? '') || (r.askVerdict as { v?: boolean } | null | undefined)?.v === true;
    const why = favs.has(s.sessionId) ? 'favorite'
      : d.snoozed?.[s.sessionId] ? 'remise à plus tard'
      : s.done ? 'pas encore lue'
      : asks && !off.has(s.sessionId) ? 'réponse attendue de toi'
      : awaiting(d.teams?.sessions?.[s.sessionId]) ? 'attend une réponse de quelqu’un'
      : some(r.scheduled) ? 'tâche programmée'
      : some(r.bgTasks) ? 'commande de fond en cours'
      : some(r.queued) ? 'message en file'
      : ieq(pr, 'OPEN') || left.prs ? 'pull request ouverte'
      : left.tasks ? `${left.tasks} étape(s) pas terminée(s)`
      : !g ? 'état git inconnu'
      : g.worktree && ((Number(g.nFiles) || 0) > 0 || (Number(g.ahead) || 0) > 0) ? 'travail pas poussé'
      : g.worktree && !merged && !(g.upstream && g.merged) ? 'branche pas intégrée'
      : left.points > rule.maxPoints ? `${left.points} points à traiter`
      : left.points && !merged ? `${left.points} point(s) à traiter, sans pull request mergée`
      : null;
    out.push({ pid: Number(s.pid), title: psString(s.title) || s.sessionId.slice(0, 8), hours: Math.floor(hours), points: left.points, why });
  }
  return out.sort((a, b) => b.hours - a.hours);
}

const age = (h: number): string => (h >= 48 ? `${Math.floor(h / 24)} j` : `${h} h`);
const line = (i: CleanupItem, extra: string): string => `${i.title} — au repos depuis ${age(i.hours)}${extra}`;
const many = (n: number, one: string, more: string): string => `${n} ${n > 1 ? more : one}`;

/** La clé `pass` de la ligne d'historique (contrat : automations.ts). `result` null : rien n'a été demandé au serveur. PURE. */
export function cleanupPass(plan: CleanupItem[], result: CloseResult | null, dryRun: boolean, startedAt: number, endedAt: number): Record<string, unknown> {
  const go = plan.filter((i) => i.why === null), kept = plan.filter((i) => i.why !== null);
  const closed = result?.closed ?? [], skipped = result?.skipped ?? [], bad = !!result?.error;
  const forced = closed.filter((c) => c.forced).length;
  const pts = (i: CleanupItem): string => (i.points ? ` · ${many(i.points, 'point', 'points')} à traiter` : '');
  const summary = bad ? `Ménage interrompu : ${result!.error}`
    : dryRun ? `À blanc : ${many(go.length, 'session serait fermée', 'sessions seraient fermées')}, ${many(kept.length, 'gardée', 'gardées')}`
    : !go.length ? `Rien à fermer · ${many(kept.length, 'session au repos gardée', 'sessions au repos gardées')}`
    : `${many(closed.length, 'session fermée', 'sessions fermées')}${forced ? `, dont ${forced} de force` : ''}${skipped.length ? ` · ${many(skipped.length, 'refusée', 'refusées')}` : ''} · ${many(kept.length, 'gardée', 'gardées')}`;
  const details = [
    { title: dryRun ? 'Seraient fermées' : 'À fermer, choisies par la règle', items: go.map((i) => line(i, pts(i))), open: true },
    ...(closed.length ? [{ title: 'Fermées (à rouvrir depuis « Fermées »)', items: closed.map((c) => `${c.title ?? '?'}${c.forced ? ' — arrêtée de force' : ''}`), open: true }] : []),
    ...(skipped.length ? [{ title: 'Refusées par le serveur', items: skipped.map((c) => `${c.title ?? '?'} — ${c.why ?? '?'}`), open: true }] : []),
    { title: 'Gardées ouvertes', items: kept.map((i) => line(i, ` · ${i.why}`)), open: false },
  ];
  return {
    v: 1, status: bad ? 'failed' : dryRun ? 'dry-run' : go.length ? 'ok' : 'nothing', level: bad || skipped.length ? 'warn' : 'ok', summary,
    startedAt: new Date(startedAt).toISOString(), minutes: Math.round((endedAt - startedAt) / 6000) / 10,
    runDir: null, sessionId: null, costUsd: null, files: [], quiet: !bad && !dryRun && !go.length, dryRun, details,
  };
}

/** L'entrée de `modules.automations` qui déclare ce ménage ; null : le poste n'en veut pas. PURE. */
export function cleanupDef(config: unknown, env: PathEnv): AutomationDef | null {
  const m = (config as { modules?: { automations?: unknown } } | null)?.modules;
  return parseAutomations(m?.automations, env).find((a) => basename(a.cli.replaceAll('\\', '/')).toLowerCase() === 'idle-cleanup.ts') ?? null;
}

export interface Io {
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  sleep: (ms: number) => Promise<void>; now: () => number;
}
const IO: Io = { fetch: (u, i) => fetch(u, { signal: AbortSignal.timeout(30_000), ...i }), sleep: (ms) => new Promise((ok) => setTimeout(ok, ms)), now: () => Date.now() };

/** Une passe : lit l'état, demande la fermeture, attend son résultat. Rend la clé `pass` ; ne lève jamais. */
export async function cleanup(base: string, rule: CleanupRule, dryRun: boolean, io: Io = IO): Promise<Record<string, unknown>> {
  const t0 = io.now(); let plan: CleanupItem[] = [];
  const state = async (): Promise<CleanupState> => {
    for (let n = 1; ; n++) {        // un déploiement coupe le serveur quelques secondes : on insiste un peu
      try { const r = await io.fetch(`${base}/api/state`); if (!r.ok) throw new Error(`le serveur répond ${r.status}`); return await r.json() as CleanupState; }
      catch (e) { if (n >= 4) throw e; await io.sleep(10_000); }
    }
  };
  try {
    plan = cleanupPlan(await state(), rule);
    const pids = plan.filter((i) => i.why === null).map((i) => i.pid);
    if (dryRun || !pids.length) return cleanupPass(plan, null, dryRun, t0, io.now());
    // Une action n'est acceptée qu'avec l'origine de la page (http.ts, fromPage) : sans elle, 403 au corps vide.
    const r = await io.fetch(`${base}/api/close-many`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ pids, rule: 'idle', async: true }) });
    const text = await r.text(); let j: { id?: number; error?: string } = {};
    try { if (text) j = JSON.parse(text) as typeof j; } catch { /* corps illisible : le statut parle */ }
    if (!r.ok || j.id === undefined) throw new Error(j.error ?? `fermeture refusée (${r.status})`);
    for (let n = 0; n < 120; n++) {
      await io.sleep(5000);
      const c = (await state()).closing;
      if (c?.id === j.id && !c.running) return cleanupPass(plan, c.result ?? { error: 'résultat absent' }, false, t0, io.now());
    }
    throw new Error('la fermeture n’a pas fini en dix minutes');
  } catch (e) { return cleanupPass(plan, { error: (e as Error).message }, dryRun, t0, io.now()); }
}

async function main(argv: string[]): Promise<number> {
  const verb = argv[0], opt = (k: string): string | undefined => { const i = argv.indexOf(k); return i > 0 ? argv[i + 1] : undefined; };
  if (verb !== 'run' && verb !== 'declared') { console.error('usage : node idle-cleanup.ts run [--dry-run] [--after-hours N] [--max-points N] [--port N] | declared'); return 2; }
  const home = process.env.USERPROFILE ?? homedir();
  const env: PathEnv = { home, localAppData: process.env.LOCALAPPDATA ?? join(home, '.local', 'share'), temp: tmpdir() };
  const file = opt('--config') ?? process.env.SD_CONFIG ?? join(home, '.claude', 'sessions-desk', 'config.json');
  let raw: unknown; try { raw = JSON.parse(stripBom(readFileSync(file, 'utf8'))); } catch { raw = null; }
  const def = cleanupDef(raw, env);
  if (verb === 'declared') return def ? 0 : 1;
  if (!def) { console.error('ménage non déclaré : aucune entrée de modules.automations n’a ce fichier pour « cli »'); return 2; }
  const n = (k: string, d: number, min: number): number | null => { const v = opt(k); if (v === undefined) return d; const x = Number(v); return v.trim() && Number.isFinite(x) && x >= min ? x : null; };
  const afterHours = n('--after-hours', DEFAULT_RULE.afterHours, 1), maxPoints = n('--max-points', DEFAULT_RULE.maxPoints, 0), port = n('--port', 8765, 1);
  if (afterHours === null || maxPoints === null || port === null) { console.error('option invalide : un nombre est attendu'); return 2; }
  const pass = await cleanup(`http://localhost:${port}`, { afterHours, maxPoints }, argv.includes('--dry-run'));
  mkdirSync(dirname(def.history), { recursive: true }); appendFileSync(def.history, JSON.stringify({ pass }) + '\n');
  console.log(String(pass.summary));
  return pass.status === 'failed' ? 1 : 0;
}
if (process.argv[1] && basename(process.argv[1]) === basename(fileURLToPath(import.meta.url))) process.exitCode = await main(process.argv.slice(2));
