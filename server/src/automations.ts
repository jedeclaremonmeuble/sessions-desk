// MODULE « automations » — les passes des scripts planifiés du poste (ménage, rapports, purges…), lues dans
// l'historique JSONL que chacun tient. Déclarés dans la configuration du poste (modules.ts, AutomationDef) : le code
// ne connaît aucun automate.
//
// CONTRAT. Chaque ligne d'historique porte une clé `pass`, au même format pour tous les automates :
//   {"pass": {"v": 1, "status": "ok", "level": "ok", "summary": "…", "startedAt": "2026-11-20T08:00:16Z",
//             "minutes": 2.4, "runDir": "C:\\…\\runs\\20261120-080001", "sessionId": "…", "costUsd": 2.48,
//             "files": ["recap.md"], "quiet": false, "dryRun": false,
//             "details": [{"title": "Supprimés", "items": ["…"], "open": true}]}}
// - status : ok (la passe a agi), nothing (rien à faire), dry-run, conflict, rejected, failed, stopped (arrêtée
//            depuis la page, écrit par le serveur pour un automate « prompt ») ;
// - level  : santé de la PASSE (ok, warn, error), pas celle de ce qu'elle surveille ; la page notifie sur error ;
// - quiet  : passe sans effet ni problème, résumée dans l'en-tête du groupe au lieu d'une ligne ;
// - files  : noms de fichiers présents dans runDir, les seuls que GET /api/automations/file accepte de servir ;
// - details: compte rendu de la passe en sections (titre, lignes, ouverte ou repliée), facultatif : le détail de la
//            passe le montre, pour un script qui n'a ni conversation ni fichier. Lu par GET /api/automations/details.
// - proposals: gestes que la passe propose (titre, raison, gain, prompt), facultatif, pour TOUT automate — script du
//            poste comme prompt : le détail de la passe montre chacun avec un bouton qui ouvre une session sur son
//            prompt (POST /api/automations/propose), dans le dossier que dit `proposalCwd`.
// Le reste de la ligne appartient à l'automate et n'est pas lu. Une ligne sans `pass` compte comme une passe
// silencieuse « issue inconnue ».
//
// SANTÉ DE CE QUI EST SURVEILLÉ. Un automate déclaré avec `health` (modules.ts) dit, à chaque passe, comment va ce
// qu'il surveille : la clé nommée (`field`) de la ligne, hors `pass`, rangée en ok / warn / error par ses listes ;
// une valeur qu'aucune liste ne range est montrée telle quelle (`unknown`). La vue porte la dernière passe qui en dit
// une (`health`), passe à blanc comprise : elle a mesuré comme une autre.
//
// HISTORIQUE. GET /api/automations/history?id=&n=&before= donne les passes gardées en mémoire (8 jours), silencieuses
// comprises, de la plus récente à la plus ancienne, par pages ; `run=` n'en demande qu'une (un lien vers une passe
// d'avant minuit). La liste de /api/automations, relue toutes les 30 s, ne porte que les passes du jour qui ont agi.
//
// PASSE EN COURS. Une session `claude -p` dont la ligne de commande cite un dossier sous `runs` est la passe en cours
// de cet automate : la page l'affiche dans son groupe (conversation en direct) et la retire de la liste des sessions.
//
// « VU ». POST /api/automations/seen {id} note l'heure à laquelle l'utilisateur a vu ce qu'un automate signale (échecs
// des 7 jours, alerte de la dernière passe, état surveillé) : la vue porte `seenAt` et `week.failuresUnseen`, et la page
// ne range plus l'automate « à regarder » tant que rien de plus récent ne le redit. Gardé dans le dossier d'état
// (automations-seen.json), donc commun aux navigateurs ; rien n'est effacé de l'historique ni des comptes.
//
// AUTOMATE « PROMPT ». Déclaré avec `run`, l'automate n'a pas de script : le serveur principal joue son fichier de
// prompt en `claude -p` aux heures dites et écrit lui-même la ligne d'historique (automation-run.ts). `runTick` le
// lance, l'ordre « run » aussi ; `healthAlerts` notifie ce que ses passes disent de ce qu'il surveille.
//
// LIVRAISONS DE L'ÉQUIPE. Déclaré avec `deliveries`, l'automate n'a ni script ni prompt : le serveur principal relève
// lui-même, aux heures dites, ce que les personnes nommées ont mis en production (deliveries.ts). Mêmes créneaux
// (`runTick`) et même ordre « run » que ci-dessus.
//
// ARRÊTER UNE PASSE. POST /api/automations/stop {id} arrête la passe en cours d'un automate « prompt » (l'écran « Sans
// terminal » de la page le propose). Rien n'est arrêté à l'aveugle : le process visé est celui d'une session sans
// terminal dont la ligne de commande, RELUE À L'INSTANT, cite le dossier d'une passe de cet automate, et ce dossier
// porte encore le témoin que le lanceur y a écrit (`PromptRunner.stop`). L'arbre du process est tué (`killTree`), sans
// attendre : la route répond tout de suite, la fin (`stopped`) est constatée ensuite. Comme tout ordre d'un automate,
// il reste sur son poste : jamais relayé vers un autre (peers.ts).
import { spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, resolve, sep } from 'node:path';
import type { AutomationDef, AutomationHealth } from './modules.ts';
import type { Dashboard } from './state.ts';
import { dueSlot, nextSlot, type PromptRunner } from './automation-run.ts';
import type { DeliveriesRunner } from './deliveries.ts';
import { killTree } from './detached-run.ts';
import { nowMs, setContentAtomic } from './util.ts';
import { T } from './i18n.ts';

const STATUSES = new Set(['ok', 'nothing', 'dry-run', 'conflict', 'rejected', 'failed', 'stopped']);
const LEVELS = new Set(['ok', 'warn', 'error']);
const DAY = 24 * 3600e3;
/** Historique gardé en mémoire : 8 jours (la carte compte sur 7). */
export const KEEP_MS = 8 * DAY;
const CHUNK = 1024 * 1024;
const MAX_FILE = 5 * 1024 * 1024;
/** Passes du jour renvoyées au plus par automate (les plus récentes). */
const MAX_PASSES = 100;
/** Passes d'une page d'historique : par défaut, au plus. */
export const HISTORY_PAGE = 60;
export const HISTORY_MAX = 200;

export interface Pass {
  run: string;                  // identifiant de la passe : nom de son dossier, à défaut son heure de début
  at: number;                   // début (ms)
  status: string; level: string; summary: string;
  minutes: number | null; costUsd: number | null; sessionId: string | null;
  files: string[]; quiet: boolean; dryRun: boolean;
  health: PassHealth | null;    // ce que la passe dit de ce qu'elle surveille (automate déclaré avec `health`)
  details: PassSection[];       // compte rendu en sections ; la page ne reçoit que leur nombre et le demande à part
  proposals: PassProposal[];    // gestes proposés ; la page ne reçoit que leur nombre, puis titre, raison et gain à part
  runDir: string | null;        // gardé côté serveur (fichiers) ; jamais envoyé à la page
}
/** Une section du compte rendu d'une passe : un titre, des lignes, ouverte d'emblée ou repliée. */
export interface PassSection { title: string; items: string[]; open: boolean }
/** Un geste proposé par une passe : ce qu'il fait, pourquoi, ce qu'il rapporte, et le prompt de la session qui le fera. */
export interface PassProposal { title: string; why: string; gain: string; prompt: string }
export interface PassHealth { level: 'ok' | 'warn' | 'error' | 'unknown'; label: string }
export interface RunningPass { run: string; runDir: string; sessionId: string; pid: number; at: number }

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const SID = /^[0-9a-f-]{36}$/i;

/** La valeur de la clé `health.field` d'une ligne, rangée par les listes de l'automate ; null si la ligne ne la porte pas. */
export function healthOf(line: Record<string, unknown>, h: AutomationHealth | null | undefined): PassHealth | null {
  const v = h ? line[h.field] : null;
  if (!h || typeof v !== 'string' || !v.trim()) return null;
  const label = v.trim().slice(0, 40);
  return { level: h.error.includes(label) ? 'error' : h.warn.includes(label) ? 'warn' : h.ok.includes(label) ? 'ok' : 'unknown', label };
}

/** `pass.details` → sections lisibles : 12 sections au plus, titre de 80 caractères, 200 lignes de 300 caractères
 *  par section ; une section sans titre est ignorée, une ligne vide ou qui n'est pas du texte aussi. Pure. */
export function detailsOf(v: unknown): PassSection[] {
  if (!Array.isArray(v)) return [];
  const out: PassSection[] = [];
  for (const x of v) {
    if (out.length >= 12) break;
    if (!x || typeof x !== 'object' || Array.isArray(x)) continue;
    const s = x as Record<string, unknown>;
    const title = typeof s.title === 'string' ? s.title.trim().slice(0, 80) : '';
    if (!title) continue;
    const items = Array.isArray(s.items) ? s.items.filter((i): i is string => typeof i === 'string' && !!i.trim()).slice(0, 200).map((i) => i.trim().slice(0, 300)) : [];
    out.push({ title, items, open: s.open === true });
  }
  return out;
}

/** `pass.proposals` → gestes lisibles : 10 au plus, titre de 120 caractères, raison et gain de 300, prompt de 8 Ko ;
 *  un geste sans titre ou sans prompt est ignoré. Pure. */
export function proposalsOf(v: unknown): PassProposal[] {
  if (!Array.isArray(v)) return [];
  const out: PassProposal[] = [];
  const text = (x: unknown, n: number): string => (typeof x === 'string' ? x.trim().slice(0, n) : '');
  for (const x of v) {
    if (out.length >= 10) break;
    if (!x || typeof x !== 'object' || Array.isArray(x)) continue;
    const s = x as Record<string, unknown>;
    const title = text(s.title, 120); const prompt = text(s.prompt, 8192);
    if (!title || !prompt) continue;
    out.push({ title, why: text(s.why, 300), gain: text(s.gain, 300), prompt });
  }
  return out;
}

/**
 * Dossier où s'ouvre la session d'un geste proposé par une passe : le `sessionCwd` déclaré ; à défaut le dossier du
 * prompt (`run.cwd`) ; à défaut, pour un script, le dépôt git qui le contient (premier dossier portant `.git` en
 * remontant depuis `cli`), sinon le dossier du script. '' : l'automate n'a ni l'un ni l'autre. Pure, hors `isGit`.
 */
export function proposalCwd(d: Pick<AutomationDef, 'sessionCwd' | 'run' | 'cli'>, isGit: (dir: string) => boolean = (dir) => existsSync(join(dir, '.git'))): string {
  if (d.sessionCwd) return d.sessionCwd;
  if (d.run) return d.run.cwd;
  if (!d.cli) return '';
  const home = dirname(d.cli);
  for (let dir = home, n = 0; n < 40; n++) {
    if (isGit(dir)) return dir;
    const up = dirname(dir); if (up === dir) break;
    dir = up;
  }
  return home;
}

/** Une ligne d'historique → passe ; null si elle n'est pas datée (illisible ou sans heure de début). Pure. */
export function passOf(line: unknown, healthDef: AutomationHealth | null = null): Pass | null {
  if (!line || typeof line !== 'object' || Array.isArray(line)) return null;
  const l = line as Record<string, unknown>;
  const p = l.pass && typeof l.pass === 'object' && !Array.isArray(l.pass) ? l.pass as Record<string, unknown> : null;
  const started = str(p?.startedAt) ?? str(l.startedAt) ?? str(l.at);
  const at = started ? Date.parse(started) : NaN;
  if (!Number.isFinite(at)) return null;
  const health = healthOf(l, healthDef);
  if (!p) return { run: started!, at, status: 'unknown', level: 'ok', summary: 'issue inconnue (ligne sans clé « pass »)', minutes: null, costUsd: null, sessionId: null, files: [], quiet: true, dryRun: false, health, details: [], proposals: [], runDir: null };
  const runDir = str(p.runDir);
  const status = typeof p.status === 'string' && STATUSES.has(p.status) ? p.status : 'unknown';
  const level = typeof p.level === 'string' && LEVELS.has(p.level) ? p.level : status === 'failed' || status === 'rejected' ? 'error' : 'ok';
  const files = Array.isArray(p.files) ? p.files.filter((f): f is string => typeof f === 'string' && plainName(f)).slice(0, 30) : [];
  const sessionId = str(p.sessionId);
  return {
    run: runDir ? basename(runDir) : started!, at, status, level,
    summary: typeof p.summary === 'string' && p.summary.trim() ? p.summary.trim().slice(0, 300) : status === 'unknown' ? 'issue inconnue' : status,
    minutes: num(p.minutes), costUsd: num(p.costUsd), sessionId: sessionId && SID.test(sessionId) ? sessionId.toLowerCase() : null,
    files, quiet: p.quiet === true, dryRun: p.dryRun === true, health, details: detailsOf(p.details), proposals: proposalsOf(p.proposals), runDir,
  };
}
/** Un nom de fichier seul : ni séparateur, ni « . » / « .. », ni lecteur. */
export const plainName = (n: string): boolean => n.length > 0 && n.length <= 120 && !/[\\/:\0]/.test(n) && n !== '.' && n !== '..';

/**
 * Fin d'un historique JSONL, tenue à jour sans le relire : au premier passage, lecture DEPUIS LA FIN jusqu'aux lignes
 * plus vieilles que `keepMs` (un historique peut peser des dizaines de Mo) ; ensuite, seulement les octets ajoutés.
 * Fichier raccourci ou remplacé ⇒ relu. Une dernière ligne sans saut de ligne est en cours d'écriture : lue au
 * passage suivant.
 */
export class HistoryTail {
  readonly file: string;
  readonly keepMs: number;
  readonly health: AutomationHealth | null;
  passes: Pass[] = [];
  #size = -1; #mtime = 0; #offset = 0; #ino = 0;

  constructor(file: string, keepMs = KEEP_MS, health: AutomationHealth | null = null) { this.file = file; this.keepMs = keepMs; this.health = health; }

  get present(): boolean { return this.#size >= 0; }

  refresh(now = nowMs()): void {
    let st;
    try { st = statSync(this.file); } catch { this.passes = []; this.#size = -1; this.#offset = 0; return; }
    if (st.size === this.#size && st.mtimeMs === this.#mtime && st.ino === this.#ino) { this.#prune(now); return; }
    try {
      if (this.#size < 0 || st.size < this.#offset || st.ino !== this.#ino || st.size - this.#offset > 64 * CHUNK) this.#scan(st.size, now);
      else this.#append(st.size);
      this.#size = st.size; this.#mtime = st.mtimeMs; this.#ino = st.ino;
    } catch { /* illisible à cet instant (écriture en cours) : relu au passage suivant */ }
    this.#prune(now);
  }

  #prune(now: number): void {
    const cut = now - this.keepMs;
    if (this.passes.length && this.passes[0]!.at < cut) this.passes = this.passes.filter((p) => p.at >= cut);
  }

  #scan(size: number, now: number): void {
    const cut = now - this.keepMs;
    const fd = openSync(this.file, 'r');
    try {
      const found: Pass[] = [];               // du plus récent au plus ancien
      let pos = size; let rest = Buffer.alloc(0); let end = -1; let done = false;
      while (pos > 0 && !done) {
        const n = Math.min(CHUNK, pos); pos -= n;
        const b = Buffer.alloc(n); readSync(fd, b, 0, n, pos);
        let buf = rest.length ? Buffer.concat([b, rest]) : b;
        if (end < 0) {                        // fin des lignes complètes : là où reprendra la lecture suivante
          const k = buf.lastIndexOf(10);
          if (k < 0) { rest = buf; continue; }
          end = pos + k + 1; buf = buf.subarray(0, k + 1);
        }
        let start = 0;
        if (pos > 0) { const k = buf.indexOf(10); if (k < 0) { rest = buf; continue; } start = k + 1; }
        rest = buf.subarray(0, start);
        const lines = buf.subarray(start).toString('utf8').split('\n');
        for (let i = lines.length - 1; i >= 0; i--) {
          const p = parseLine(lines[i]!, this.health); if (!p) continue;
          if (p.at < cut) { done = true; break; }
          found.push(p);
        }
      }
      this.passes = found.reverse();
      this.#offset = end < 0 ? 0 : end;
    } finally { closeSync(fd); }
  }

  #append(size: number): void {
    if (size <= this.#offset) return;
    const fd = openSync(this.file, 'r');
    try {
      const b = Buffer.alloc(size - this.#offset); readSync(fd, b, 0, b.length, this.#offset);
      const k = b.lastIndexOf(10); if (k < 0) return;
      for (const l of b.subarray(0, k).toString('utf8').split('\n')) { const p = parseLine(l, this.health); if (p) this.passes.push(p); }
      this.#offset += k + 1;
    } finally { closeSync(fd); }
  }
}
function parseLine(l: string, health: AutomationHealth | null): Pass | null {
  const t = l.trim(); if (!t) return null;
  try { return passOf(JSON.parse(t), health); } catch { return null; }
}

/**
 * Passes EN COURS : une session sans terminal (`claude -p`) dont la ligne de commande cite un dossier sous le `runs`
 * d'un automate (« --add-dir C:\…\runs\20261120-080001 »). Pure : sessions et lignes de commande sont données.
 */
export function runningPasses(defs: AutomationDef[], sessions: { pid: number; sessionId: string; headless: boolean; startedAt?: unknown }[],
  commandLines: Map<number, string>): Map<string, RunningPass> {
  const out = new Map<string, RunningPass>();
  for (const s of sessions) {
    if (!s.headless) continue;
    const cl = commandLines.get(Number(s.pid)); if (!cl) continue;
    const low = cl.replace(/\//g, '\\').toLowerCase();
    for (const d of defs) {
      if (!d.runs || out.has(d.id)) continue;
      const root = d.runs.replace(/[\\/]+$/, '').toLowerCase() + '\\';
      const k = low.indexOf(root); if (k < 0) continue;
      const m = /^[^\\"'\s]+/.exec(cl.replace(/\//g, '\\').slice(k + root.length)); if (!m || !plainName(m[0])) continue;
      const started = typeof s.startedAt === 'number' ? s.startedAt : Date.parse(String(s.startedAt ?? ''));
      out.set(d.id, { run: m[0], runDir: join(d.runs, m[0]), sessionId: String(s.sessionId), pid: Number(s.pid), at: Number.isFinite(started) ? started : nowMs() });
    }
  }
  return out;
}

/**
 * Passes qui méritent une notification parmi celles commencées après `after` (dans l'ordre) : toute passe en
 * `error`, et la deuxième `warn` d'affilée (une seule fois, jusqu'à ce que ça se rétablisse). Pure.
 */
export function passAlerts(passes: Pass[], after: number): Pass[] {
  const out: Pass[] = [];
  for (let i = 0; i < passes.length; i++) {
    const p = passes[i]!; if (p.at <= after) continue;
    if (p.level === 'error') out.push(p);
    else if (p.level === 'warn' && i >= 1 && passes[i - 1]!.level === 'warn' && (i < 2 || passes[i - 2]!.level !== 'warn')) out.push(p);
  }
  return out;
}

/**
 * Passes d'un automate « prompt » dont l'ÉTAT SURVEILLÉ mérite une notification, parmi celles commencées après
 * `after` : toute passe qui le dit `error`, et une passe `warn` quand la précédente qui en disait un ne disait pas la
 * même valeur. Une passe à blanc ne notifie pas. Pure.
 */
export function healthAlerts(passes: Pass[], after: number): Pass[] {
  const out: Pass[] = []; let prev: PassHealth | null = null;
  for (const p of passes) {
    if (!p.health) continue;
    if (p.at > after && !p.dryRun && (p.health.level === 'error' || (p.health.level === 'warn' && prev?.label !== p.health.label))) out.push(p);
    prev = p.health;
  }
  return out;
}

/** Ce que la page reçoit d'une passe : jamais le chemin de son dossier ; de son compte rendu, le nombre de sections
 *  (la page le demande à l'ouverture de la passe : la liste est relue toutes les quelques secondes). */
export const passView = (p: Pass): Omit<Pass, 'runDir' | 'details' | 'proposals'> & { hasDir: boolean; details: number; proposals: number } => {
  const { runDir: dir, details, proposals, ...v } = p; return { ...v, hasDir: !!dir, details: details.length, proposals: proposals.length };
};

/**
 * Une page de l'historique d'un automate, de la plus récente à la plus ancienne : `n` passes (HISTORY_PAGE par
 * défaut, HISTORY_MAX au plus) commencées avant `before` s'il est donné ; `more` dit s'il en reste de plus anciennes.
 * Avec `run`, cette passe seule (la plus récente de ce nom), ou aucune. Avec `kind`, les passes de ce genre seulement
 * (`passKind` ; un genre inconnu ne filtre pas). `total` : les passes gardées ; `counts` : combien de chaque genre
 * parmi elles, pour les filtres de la page. Pure.
 */
export function historyPage(passes: Pass[], n: number | null, before: number | null, run: string | null = null, kind: string | null = null) {
  const counts = { quiet: 0, acted: 0, warn: 0, error: 0 };
  for (const p of passes) counts[passKind(p)]++;
  if (run) { const p = passes.findLast((x) => x.run === run); return { total: passes.length, counts, passes: p ? [passView(p)] : [], more: false }; }
  const k = n && n > 0 ? Math.min(Math.floor(n), HISTORY_MAX) : HISTORY_PAGE;
  const of = kind && (PASS_KINDS as readonly string[]).includes(kind) ? passes.filter((p) => passKind(p) === kind) : passes;
  const older = before && before > 0 ? of.filter((p) => p.at < before) : of;
  return { total: passes.length, counts, passes: older.slice(-k).reverse().map(passView), more: older.length > k };
}

/**
 * Prochaine passe d'une tâche planifiée toutes les `everyMinutes` : à l'heure HABITUELLE des passes de la semaine
 * (décalage dans la période le plus fréquent, à la minute), pas une période après la dernière passe — une passe
 * lancée à la main décalerait tout. Pure.
 */
export function nextPass(passes: Pass[], everyMinutes: number | null, now: number): number | null {
  if (!everyMinutes || !passes.length) return null;
  const period = everyMinutes * 60000; const count = new Map<number, number>();
  for (const p of passes) { const k = Math.round((p.at % period) / 60000) % everyMinutes; count.set(k, (count.get(k) ?? 0) + 1); }
  let best = 0, n = -1;
  for (const [k, c] of count) if (c > n || (c === n && k < best)) { best = k; n = c; }
  let next = Math.floor(now / period) * period + best * 60000;
  if (next <= now) next += period;
  return next;
}

/** Genres de passe, du plus calme au plus grave : ce que les filtres de l'historique et la frise distinguent. */
export const PASS_KINDS = ['quiet', 'acted', 'warn', 'error'] as const;
export type PassKind = typeof PASS_KINDS[number];
const kindRank = (p: Pass): number => (p.level === 'error' || p.health?.level === 'error' ? 3 : p.level === 'warn' || p.health?.level === 'warn' ? 2 : !p.quiet && p.status === 'ok' ? 1 : 0);
/** Genre d'une passe : en erreur, ou qui dit en erreur ce qu'elle surveille (error) ; une alerte (warn) ; elle a agi
 *  (acted) ; sinon sans effet (quiet). Pure. */
export const passKind = (p: Pass): PassKind => PASS_KINDS[kindRank(p)]!;

/** Un jour de la frise d'un automate : son pire état, le nombre de passes, et la passe à ouvrir (la plus récente de cet état). */
export interface DayView { at: number; level: 'error' | 'warn' | 'acted' | 'quiet' | 'none'; count: number; pass: ReturnType<typeof passView> | null }

/**
 * Les 7 derniers jours d'un automate, du plus ancien à aujourd'hui (le jour commence à `since`, minuit de la page ;
 * sans minuit plausible, des tranches de 24 h finissant maintenant). Pire état du jour : une passe en erreur ou qui dit
 * en erreur ce qu'elle surveille (error), puis une alerte (warn), puis une passe qui a agi (acted), sinon des passes
 * sans effet (quiet), ou aucune passe (none). Pure.
 */
export function weekDays(passes: Pass[], since: number, now: number): DayView[] {
  const start = since > now - DAY && since <= now ? since : now - DAY;
  const rank = kindRank; const names = PASS_KINDS;
  const out: DayView[] = [];
  for (let i = 6; i >= 0; i--) {
    const from = start - i * DAY; const to = i ? from + DAY : Infinity;
    let worst: Pass | null = null; let count = 0;
    for (const p of passes) {
      if (p.at < from || p.at >= to) continue;
      count++;
      if (!worst || rank(p) >= rank(worst)) worst = p;
    }
    out.push({ at: from, level: worst ? names[rank(worst)]! : 'none', count, pass: worst ? passView(worst) : null });
  }
  return out;
}

/** Le fichier des « vu » → automate → heure (ms) ; ce qui ne se lit pas est ignoré. Pure. */
export function seenOf(text: string): Record<string, number> {
  const out: Record<string, number> = {};
  try {
    const j: unknown = JSON.parse(text);
    if (j && typeof j === 'object' && !Array.isArray(j)) for (const [k, v] of Object.entries(j)) if (typeof v === 'number' && Number.isFinite(v) && v > 0) out[k] = v;
  } catch { /* fichier abîmé : rien de vu */ }
  return out;
}

/** Vue d'un automate (GET /api/automations). Pure : historique et passe en cours sont donnés. `seenAt` : l'heure du
 *  dernier « vu » (0 : jamais). */
export function automationView(d: AutomationDef, passes: Pass[], present: boolean, running: RunningPass | null, since: number, now: number, seenAt = 0, stopping = false) {
  const today = passes.filter((p) => p.at >= since);
  const loud = today.filter((p) => !p.quiet && !(running && p.run === running.run));
  const week = passes.filter((p) => p.at >= now - 7 * DAY);
  const costs = week.filter((p) => p.costUsd !== null);
  const last = passes.length ? passes[passes.length - 1]! : null;
  const fails = week.filter((p) => p.level === 'error');
  const seen = d.health ? passes.findLast((p) => p.health) : undefined;
  return {
    // Ce que l'automate surveille, d'après sa dernière passe qui le dit (null : automate sans `health`, ou rien dit en 8 jours).
    health: seen ? { ...seen.health!, at: seen.at, run: seen.run, summary: seen.summary, dryRun: seen.dryRun } : null,
    id: d.id, label: d.label, icon: d.icon, everyMinutes: d.everyMinutes, present, files: !!d.runs, seenAt,
    // Automate « prompt » : sa passe est un `claude -p` que ce serveur lance, et peut arrêter (`stop`).
    prompt: !!d.run,
    orders: [...(d.run || d.deliveries ? [{ id: 'run', label: T('Lancer maintenant', 'Run now'), confirm: '', session: false }] : []),
      ...d.orders.map((o) => ({ id: o.id, label: o.label, confirm: o.confirm, session: !!o.session }))],
    running: running ? { run: running.run, sessionId: running.sessionId, pid: running.pid, at: running.at, ...(stopping ? { stopping: true } : {}) } : null,
    passes: loud.slice(-MAX_PASSES).reverse().map(passView),
    quietToday: today.length - loud.length,
    last: last ? passView(last) : null,
    next: d.run || d.deliveries ? nextSlot((d.run ?? d.deliveries)!, now) : nextPass(week, d.everyMinutes, now),
    // Aucune passe depuis une fois et demie la période (+ 2 min) : la tâche planifiée ne tourne plus ?
    late: !!(d.everyMinutes && !running && (!last || now - last.at > d.everyMinutes * 90000 + 120000)) && present,
    // Frise de la page : le pire état de chacun des 7 derniers jours.
    days: weekDays(passes, since, now),
    week: {
      count: week.length, failures: fails.length, failuresUnseen: fails.filter((p) => p.at > seenAt).length, warnings: week.filter((p) => p.level === 'warn').length,
      costUsd: costs.length ? Math.round(costs.reduce((s, p) => s + p.costUsd!, 0) * 100) / 100 : null,
      costAvg: costs.length ? Math.round(costs.reduce((s, p) => s + p.costUsd!, 0) / costs.length * 100) / 100 : null,
      lastFailure: fails.length ? passView(fails[fails.length - 1]!) : null,
    },
  };
}

const FILE_TYPES: Record<string, string> = { '.png': 'image/png' };

export class Automations {
  readonly d: Dashboard;
  readonly defs: AutomationDef[];
  #tails = new Map<string, HistoryTail>();
  #cmd: { at: number; map: Map<number, string> } = { at: 0, map: new Map() };
  #alertFrom = new Map<string, number>();
  /** Ouvre une session interactive (ordre `session`) : null si l'onglet s'ouvre, sinon la raison. Posé par le serveur. */
  openSession: ((cwd: string, prompt: string, name: string) => Promise<string | null>) | null = null;
  /** Lance les automates « prompt » (automation-run.ts). Posé par le serveur principal, en écriture, hors --no-background. */
  runner: PromptRunner | null = null;
  /** Relève les livraisons de l'équipe (deliveries.ts). Posé par le même serveur que `runner`. */
  deliveries: DeliveriesRunner | null = null;
  /** Arrête l'arbre du process `pid` : appelé seulement après les contrôles de `stop`. */
  kill: (pid: number) => Promise<boolean> = killTree;
  #runTickAt = 0;

  constructor(d: Dashboard) {
    this.d = d; this.defs = d.cfg.modules.automations;
    for (const a of this.defs) this.#tails.set(a.id, new HistoryTail(a.history, KEEP_MS, a.health));
  }
  get enabled(): boolean { return this.defs.length > 0; }

  #tail(id: string): HistoryTail { const t = this.#tails.get(id)!; t.refresh(); return t; }

  /** Lignes de commande des `claude` en cours, relues au plus toutes les 10 s et seulement s'il y a un automate. */
  async #commandLines(sessions: { headless: boolean }[]): Promise<Map<number, string>> {
    if (!sessions.some((s) => s.headless)) return new Map();
    if (nowMs() - this.#cmd.at < 10000) return this.#cmd.map;
    try {
      const list = await this.d.driver.call('procs', { name: 'claude', commandLine: true }) as { pid: number; commandLine: string | null }[];
      this.#cmd = { at: nowMs(), map: new Map(list.filter((p) => p.commandLine).map((p) => [p.pid, p.commandLine!])) };
    } catch { this.#cmd = { at: nowMs(), map: new Map() }; }
    return this.#cmd.map;
  }
  async running(sessions?: { pid: number; sessionId: string; headless: boolean; startedAt?: unknown }[]): Promise<Map<string, RunningPass>> {
    const open = sessions ?? await this.d.openSessions();
    return runningPasses(this.defs, open, await this.#commandLines(open));
  }

  async view(since: number): Promise<unknown> {
    const now = nowMs(); const run = await this.running();
    const seen = this.#readSeen();
    return { now, since, automations: this.defs.map((a) => { const t = this.#tail(a.id); const r = run.get(a.id) ?? null; return automationView(a, t.passes, t.present, r, since, now, seen[a.id] ?? 0, !!r && !!this.runner?.stopping(r.runDir)); }) };
  }

  /** Les « vu », relus à chaque vue : le serveur en lecture seule du poste lit le fichier que le principal écrit. */
  #readSeen(): Record<string, number> {
    try { return seenOf(readFileSync(this.d.sf('automations-seen.json'), 'utf8')); } catch { return {}; }
  }

  /** « Vu » : ce que l'automate signale jusqu'à maintenant ne le range plus « à regarder ». Les automates retirés de
   *  la configuration quittent le fichier au passage. */
  seen(id: string): { status: number; body: Record<string, unknown> } {
    if (!this.defs.some((x) => x.id === id)) return { status: 404, body: { error: T('automate inconnu', 'unknown automation') } };
    const now = nowMs(); const old = this.#readSeen(); const next: Record<string, number> = {};
    for (const a of this.defs) if (old[a.id]) next[a.id] = old[a.id]!;
    next[id] = now;
    try { mkdirSync(this.d.stateDir, { recursive: true }); setContentAtomic(this.d.sf('automations-seen.json'), JSON.stringify(next)); }
    catch (e) { return { status: 500, body: { error: T(`écriture impossible : ${(e as Error).message}`, `could not write: ${(e as Error).message}`) } }; }
    return { status: 200, body: { id, seenAt: now } };
  }

  /** Un fichier annoncé par une passe (`files`), dans SON dossier, lui-même sous le `runs` déclaré. */
  file(id: string, run: string, name: string): { status: number; type?: string; body?: Buffer } {
    if (!plainName(name) || isAbsolute(name)) return { status: 403 };
    const a = this.defs.find((x) => x.id === id); if (!a || !a.runs) return { status: 404 };
    const p = this.#tail(id).passes.find((x) => x.run === run); if (!p || !p.runDir || !p.files.includes(name)) return { status: 404 };
    const root = resolve(a.runs); const dir = resolve(p.runDir);
    if (!(dir.toLowerCase() + sep).startsWith(root.toLowerCase() + sep) || dir.toLowerCase() === root.toLowerCase()) return { status: 403 };
    const f = join(dir, name);
    try {
      if (statSync(f).size > MAX_FILE) return { status: 413 };
      return { status: 200, type: FILE_TYPES[extname(name).toLowerCase()] ?? 'text/plain; charset=utf-8', body: readFileSync(f) };
    } catch { return { status: 404 }; }
  }

  /** Compte rendu d'une passe (`details`), pour son détail dans la page. */
  /** Les gestes proposés y sont, sans leur prompt (titre, raison, gain) : la page ne le montre pas. */
  details(id: string, run: string): { status: number; body: { sections: PassSection[]; proposals: Omit<PassProposal, 'prompt'>[] } | Record<string, never> } {
    if (!this.defs.some((x) => x.id === id)) return { status: 404, body: {} };
    const p = this.#tail(id).passes.find((x) => x.run === run);
    return p ? { status: 200, body: { sections: p.details, proposals: p.proposals.map(({ title, why, gain }) => ({ title, why, gain })) } } : { status: 404, body: {} };
  }

  /** « Ouvrir une session » sur le geste n° `n` proposé par une passe gardée en mémoire : une session interactive dans
   *  le dossier de l'automate (`proposalCwd`), sur le prompt du geste — que la passe vienne d'un prompt ou d'un script
   *  du poste. 404 si l'automate, la passe ou le geste manque ; 409 si l'automate n'a aucun dossier où l'ouvrir. */
  async propose(id: string, run: string, n: number): Promise<{ status: number; body: Record<string, unknown> }> {
    const a = this.defs.find((x) => x.id === id);
    const p = a ? this.#tail(id).passes.find((x) => x.run === run) : undefined;
    const g = p && Number.isInteger(n) && n >= 0 ? p.proposals[n] : undefined;
    if (!a || !g) return { status: 404, body: { error: T('geste introuvable (passe trop ancienne ?)', 'proposal not found (pass too old?)') } };
    const cwd = proposalCwd(a);
    if (!cwd) return { status: 409, body: { error: T('aucun dossier où ouvrir la session : déclarez `sessionCwd` sur cet automate', 'no folder to open the session in: declare `sessionCwd` on this automation') } };
    if (!this.openSession) return { status: 500, body: { error: T('ouverture de session indisponible', 'cannot open a session') } };
    const err = await this.openSession(cwd, g.prompt, `${a.label} — ${g.title}`);
    return err ? { status: 409, body: { error: err } } : { status: 200, body: { session: true } };
  }

  /** Historique d'un automate (`historyPage`), pour le détail d'une passe dans la page. */
  history(id: string, n: number | null, before: number | null, run: string | null, kind: string | null = null): { status: number; body: Record<string, unknown> } {
    if (!this.defs.some((x) => x.id === id)) return { status: 404, body: {} };
    return { status: 200, body: { id, ...historyPage(this.#tail(id).passes, n, before, run, kind) } };
  }

  /** Compte rendu de la dernière passe qui en a laissé un : donné à la suivante pour qu'elle compare. */
  #previousReport(a: AutomationDef): { at: number; file: string } | null {
    const p = this.#tail(a.id).passes.findLast((x) => x.runDir && x.files.includes('report.md') && x.status !== 'failed');
    return p ? { at: p.at, file: join(p.runDir!, 'report.md') } : null;
  }

  /** Passe d'un automate « prompt » : refusée tant qu'une autre tourne, ici ou lancée par un serveur d'avant. */
  async #runNow(a: AutomationDef): Promise<string | null> {
    if (!this.runner) return T('lancement indisponible sur ce serveur', 'cannot run on this server');
    if ((await this.running()).has(a.id)) return T('une passe de cet automate tourne déjà', 'a pass of this automation is already running');
    const r = this.runner.start(a, this.#previousReport(a));
    this.#cmd.at = 0;
    return r.error;
  }

  /** « Arrêter » la passe en cours d'un automate « prompt ». Le process visé est celui d'une session sans terminal
   *  dont la ligne de commande, relue à l'instant (un pid se réattribue), cite le dossier d'une passe de CET automate ;
   *  et ce dossier porte encore le témoin du lanceur (`PromptRunner.stop`). L'ordre part sans attendre : la fin
   *  (`stopped`) est constatée quand le process a disparu. 409 quand rien n'est arrêté, avec la raison. */
  async stop(id: string): Promise<{ status: number; body: Record<string, unknown> }> {
    const a = this.defs.find((x) => x.id === id);
    if (!a) return { status: 404, body: { error: T('automate inconnu', 'unknown automation') } };
    if (!a.run) return { status: 400, body: { error: T('cet automate n\'est pas un prompt : sa passe ne s\'arrête pas d\'ici', 'this automation is not a prompt: its pass cannot be stopped from here') } };
    if (!this.runner) return { status: 409, body: { error: T('arrêt indisponible sur ce serveur', 'cannot stop on this server') } };
    this.#cmd.at = 0;
    const r = (await this.running()).get(id);
    if (!r) return { status: 409, body: { error: T('rien n\'est arrêté : aucune passe de cet automate ne tourne, ou sa session n\'est pas encore visible — réessaie dans un instant', 'nothing was stopped: no pass of this automation is running, or its session is not visible yet — try again in a moment') } };
    if (this.runner.stopping(r.runDir)) return { status: 200, body: { id, run: r.run, stopping: true } };
    if (!this.runner.stop(a, r.runDir)) return { status: 409, body: { error: T('rien n\'est arrêté : cette passe n\'a pas été lancée par ce serveur', 'nothing was stopped: this pass was not started by this server') } };
    void this.kill(r.pid).catch(() => false);
    return { status: 200, body: { id, run: r.run, stopping: true } };
  }

  /** Créneaux des automates que le serveur joue (« prompt », livraisons) : au plus toutes les 30 s, une passe lancée
   *  par appel. Ne lève rien, n'attend pas la fin de la passe. */
  async runTick(now = nowMs()): Promise<void> {
    const free = (r: { busy: unknown } | null): boolean => !!r && !r.busy;
    if ((!free(this.runner) && !free(this.deliveries)) || now - this.#runTickAt < 30000) return;
    this.#runTickAt = now;
    for (const a of this.defs) {
      const slots = a.run ?? a.deliveries, by = a.run ? this.runner : this.deliveries;
      if (!slots?.at.length || !by || by.busy) continue;
      const passes = this.#tail(a.id).passes;
      const lastAt = Math.max(passes.length ? passes[passes.length - 1]!.at : 0, by.lastStart(a.id));
      if (dueSlot(slots, lastAt, now) === null) continue;
      try { if (a.run) await this.#runNow(a); else this.deliveries!.start(a); } catch { /* au prochain passage */ }
      return;
    }
  }

  /** « Lancer maintenant » : `python <cli> <args>` détaché, sortie dans un journal du dossier temporaire. Réponse
   *  après 1,5 s au plus : la commande tourne encore, a fini, ou s'est arrêtée en erreur (verrou d'une passe en cours…). */
  async order(id: string, orderId: string): Promise<{ status: number; body: Record<string, unknown> }> {
    const a = this.defs.find((x) => x.id === id); const o = a?.orders.find((x) => x.id === orderId);
    if (a?.run && orderId === 'run') { const err = await this.#runNow(a); return err ? { status: 409, body: { error: err } } : { status: 200, body: { started: true } }; }
    if (a?.deliveries && orderId === 'run') {
      const err = this.deliveries ? this.deliveries.start(a).error : T('lancement indisponible sur ce serveur', 'cannot run on this server');
      return err ? { status: 409, body: { error: err } } : { status: 200, body: { started: true } };
    }
    if (!a || !o) return { status: 400, body: { error: T('ordre inconnu', 'unknown order') } };
    if (o.session) {
      if (!this.openSession) return { status: 500, body: { error: T('ouverture de session indisponible', 'cannot open a session') } };
      const err = await this.openSession(o.session.cwd, o.session.prompt, `${a.label} — ${o.label}`);
      return err ? { status: 409, body: { error: err } } : { status: 200, body: { session: true } };
    }
    const log = join(this.d.cfg.temp, `sessions-desk-automation-${a.id}-${new Date().toISOString().replace(/[:.]/g, '-')}.log`);
    let fd: number;
    try { fd = openSync(log, 'a'); } catch (e) { return { status: 500, body: { error: T(`journal impossible : ${(e as Error).message}`, `could not open the log: ${(e as Error).message}`) } }; }
    const env: NodeJS.ProcessEnv = { ...process.env, PYTHONIOENCODING: 'utf-8' };
    for (const k of ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SSE_PORT']) delete env[k];
    const exit = await new Promise<{ code: number | null; error?: string }>((ok) => {
      let child;
      try { child = spawn(a.python, [a.cli, ...o.args], { cwd: dirname(a.cli), detached: true, windowsHide: true, stdio: ['ignore', fd, fd], env }); }
      catch (e) { ok({ code: null, error: (e as Error).message }); return; }
      const t = setTimeout(() => { child.unref(); ok({ code: null }); }, 1500);
      child.once('error', (e) => { clearTimeout(t); ok({ code: null, error: e.message }); });
      child.once('exit', (code) => { clearTimeout(t); ok({ code: code ?? -1 }); });
    });
    try { closeSync(fd); } catch { /* idem */ }
    this.#cmd.at = 0;                          // la passe lancée doit apparaître sans attendre 10 s
    if (exit.error) return { status: 500, body: { error: T(`lancement impossible : ${exit.error}`, `could not start: ${exit.error}`) } };
    if (exit.code === null) return { status: 200, body: { started: true } };
    const last = lastLine(log);
    if (exit.code !== 0) return { status: 409, body: { error: T(`la commande s'est arrêtée (code ${exit.code})${last ? ' : ' + last : ''}`, `the command stopped (code ${exit.code})${last ? ': ' + last : ''}`), code: exit.code } };
    return { status: 200, body: { done: true, output: last } };
  }

  /** Notifications : passes ajoutées depuis le dernier passage, en échec (`passAlerts`) ou, pour un automate
   *  « prompt », qui disent mal aller ce qu'il surveille (`health`). Le premier passage ne fait que se caler. */
  alerts(): { def: AutomationDef; pass: Pass; health?: boolean }[] {
    const out: { def: AutomationDef; pass: Pass; health?: boolean }[] = [];
    for (const a of this.defs) {
      const passes = this.#tail(a.id).passes; const lastAt = passes.length ? passes[passes.length - 1]!.at : 0;
      const from = this.#alertFrom.get(a.id);
      if (from !== undefined) for (const p of passAlerts(passes, from)) out.push({ def: a, pass: p });
      if (from !== undefined && a.run) for (const p of healthAlerts(passes, from)) out.push({ def: a, pass: p, health: true });
      this.#alertFrom.set(a.id, Math.max(from ?? 0, lastAt));
    }
    return out;
  }
}

function lastLine(file: string): string {
  try {
    const t = readFileSync(file, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    return (t[t.length - 1] ?? '').slice(0, 300);
  } catch { return ''; }
}
