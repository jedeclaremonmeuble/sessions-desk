// MODULE « aidlc » — où en est une session qui travaille sous AI-DLC (AI-Driven Development Life Cycle, un cadre de
// travail public qui fait avancer un sujet d'étape en étape, chacune approuvée par l'utilisateur) :
//   "modules": { "aidlc": { "enabled": true } }
//
// Le serveur ne pilote rien et n'écrit rien : il lit ce que le cadre tient déjà sur disque, dans le dossier `aidlc/`
// du projet de la session.
//  - `aidlc/.aidlc-sessions/<id de session>.binding.json` : `{ "space", "intent" }` — le travail que CETTE conversation
//    a sélectionné. Pas de fichier : la session n'est pas sous AI-DLC (ou n'a encore choisi aucun travail), rien n'est
//    montré. Le curseur partagé du dossier (`active-intent`) n'est jamais lu : il désigne le travail de la dernière
//    conversation qui en a choisi un, pas celui de la session.
//  - `aidlc/spaces/<space>/intents/<intent>/aidlc-state.md` : le plan (étapes jouées ou sautées, cases cochées), la
//    phase et l'étape en cours.
//  - le même dossier, par phase puis par étape : les livrables (`inception/requirements-analysis/requirements.md`…).
//
// Le dossier `aidlc/` est cherché dans le dossier de lancement de la session et ses parents, puis dans son worktree
// de travail (`candidates`). Une passe toutes les 15 s, détachée : la boucle d'état n'attend rien. Ce format n'est pas
// un contrat : un fichier d'état qui ne se lit plus ne montre rien.
//
// VARIANTE « command » — un autre cadre de travail, ou un cadre maison, tient son plan ailleurs et autrement : une
// commande du poste le lit à la place du serveur.
//   "modules": { "aidlc": { "command": ["node", "C:\\outils\\plan.mjs"], "everySeconds": 60 } }
// Elle reçoit sur son entrée les sessions ouvertes — { "sessions": [ { "sessionId", "cwd", "wt" } ] } (dossier de
// lancement, worktree de travail ou null) — et imprime le travail de celles qui en ont un :
//   { "works": { "<id de session>": { "label": "Mon cadre", "intent": "261128-mon-sujet", "dir": "C:\\depot\\specs\\mon-sujet",
//       "project": "…", "scope": "…", "plan": "…", "phase": "build", "stage": "tasks", "next": "", "unit": "",
//       "updatedAt": "2026-11-28T10:00:00Z",
//       "stages": [ { "phase": "build", "slug": "tasks", "mark": "doing", "skip": false } ],
//       "files":  [ { "path": "C:\\depot\\specs\\mon-sujet\\tasks.md", "stage": "tasks", "unit": "", "questions": false } ] } } }
// - intent et au moins une étape : obligatoires ; `mark` : todo, doing, gate, revising, done ou jumped ;
// - label : le nom du cadre, montré à la place de « AI-DLC » ; `files[].stage` : une étape du plan.
// Une passe toutes les `everySeconds` (15 à 3600, 60 par défaut). Une commande qui échoue ou dont la sortie ne se lit
// pas garde la lecture précédente. Le dossier `aidlc/` n'est alors pas lu.
//
// JALONS — le plan qui avance est aussi un événement du module « events » (sorte `aidlc`, events.ts) : le travail
// commence (`start`), une phase est terminée (`phase`), le plan est terminé (`end`). Le serveur n'écrit toujours rien
// ailleurs que chez lui : il retient ce qu'il a déjà annoncé (`AidlcMilestones`) et lance la commande du poste, qui
// en fait ce qu'elle veut (une note sur le ticket du sujet, un message…).
import { execFile } from 'node:child_process';
import { readdir, readFile, stat } from 'node:fs/promises';
import { basename, dirname, join, normalize, sep } from 'node:path';

const EVERY_MS = 15_000;
const MAX_STATE_BYTES = 256 * 1024, MAX_BINDING_BYTES = 4096;
const MAX_STAGES = 80, MAX_FILES = 60, MAX_DEPTH = 4, MAX_ENTRIES = 400;
/** Nom d'espace, de travail, d'étape ou d'unité : un seul segment de chemin, sans rien qui en sorte. */
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const SESSION_ID = /^[A-Za-z0-9-]{8,64}$/;
/** Dossiers du travail qui ne portent aucun livrable : état du moteur, journal d'audit, relectures. */
const SKIP_DIRS = new Set(['.aidlc-engine', 'audit', 'reviews']);

/** Case d'une étape : pas commencée, en cours, à approuver, en révision, terminée, sautée par un saut d'étape. */
export type StageMark = 'todo' | 'doing' | 'gate' | 'revising' | 'done' | 'jumped';
export interface AidlcStage { phase: string; slug: string; mark: StageMark; skip: boolean }
/** Un livrable : chemin absolu, étape qui l'a produit, unité de construction (vide hors construction), et si c'est
 *  un questionnaire (questions de décision et leurs réponses). */
export interface AidlcFile { path: string; stage: string; unit: string; questions: boolean }
/** Ce que la session porte dans l'état (`sessions[].aidlc`). */
export interface AidlcWork {
  /** Dossier du travail (`261128-mon-sujet`) et son chemin absolu. */
  intent: string; dir: string;
  /** Nom du cadre, donné par la commande du poste (variante « command ») ; absent : AI-DLC. */
  label?: string;
  project: string; scope: string; plan: string;
  phase: string; stage: string; next: string; status: string; unit: string;
  /** Dernière écriture de l'état par le cadre (ms) ; null si elle ne se lit pas. */
  updatedAt: number | null;
  stages: AidlcStage[];
  files: AidlcFile[];
  /** Livrables au-delà de la borne, non listés. */
  filesHidden: number;
}
export interface AidlcState {
  project: string; scope: string; plan: string; phase: string; stage: string; next: string; status: string; unit: string;
  updatedAt: number | null; stages: AidlcStage[];
}

const MARKS: Record<string, StageMark> = { ' ': 'todo', '-': 'doing', '?': 'gate', R: 'revising', x: 'done', X: 'done', S: 'jumped' };
const line = (v: string, max: number): string => v.replace(/\s+/g, ' ').trim().slice(0, max);

/** Pur : le fichier d'état d'un travail → ce qu'on en montre ; null s'il n'a pas la forme attendue (aucune étape). */
export function parseAidlcState(md: string): AidlcState | null {
  const fields = new Map<string, string>(), stages: AidlcStage[] = [];
  let section = '', phase = '';
  for (const raw of md.split(/\r?\n/)) {
    const h2 = /^##\s+(.+?)\s*$/.exec(raw);
    if (h2 && !raw.startsWith('###')) { section = h2[1]!.toLowerCase(); phase = ''; continue; }
    const h3 = /^###\s+(.+?)\s+PHASE\s*$/i.exec(raw);
    if (h3) { phase = h3[1]!.toLowerCase(); continue; }
    if (section === 'stage progress') {
      const m = /^- \[(.)\]\s+([A-Za-z0-9][A-Za-z0-9._-]*)\s+(?:—|-|–)\s+(EXECUTE|SKIP)\b/.exec(raw);
      if (m && phase && SEGMENT.test(m[2]!) && stages.length < MAX_STAGES) stages.push({ phase, slug: m[2]!, mark: MARKS[m[1]!] ?? 'todo', skip: m[3] === 'SKIP' });
      continue;
    }
    const f = /^- \*\*([^*]+)\*\*:\s*(.*)$/.exec(raw);
    // La première valeur d'un nom fait foi, sauf dans « Current Status », qui dit où en est le travail.
    if (f && (section === 'current status' || !fields.has(f[1]!))) fields.set(f[1]!, f[2]!);
  }
  if (!stages.length) return null;
  const get = (k: string, max = 80): string => line(fields.get(k) ?? '', max);
  const at = Date.parse(get('Last Updated'));
  return {
    project: get('Project', 240), scope: get('Scope'), plan: get('Plan'),
    phase: get('Lifecycle Phase').toLowerCase(), stage: get('Current Stage'), next: get('Next Stage'), status: get('Status'), unit: get('Active Unit'),
    updatedAt: Number.isFinite(at) && at > 0 ? at : null, stages,
  };
}

/** Pur : le fichier de rattachement d'une conversation → son espace et son travail ; null s'il n'en désigne aucun. */
export function readBinding(raw: string): { space: string; intent: string } | null {
  let j: unknown; try { j = JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw); } catch { return null; }
  if (!j || typeof j !== 'object' || Array.isArray(j)) return null;
  const { space, intent } = j as { space?: unknown; intent?: unknown };
  return typeof space === 'string' && typeof intent === 'string' && SEGMENT.test(space) && SEGMENT.test(intent) ? { space, intent } : null;
}

/** Pur : les dossiers où chercher `aidlc/`, du plus probable au moins probable — le dossier de lancement et trois de
 *  ses parents, puis le worktree de travail et ce même worktree suivi des derniers segments du dossier de lancement
 *  (une session lancée dans `depot/appli/serveur` qui travaille dans un worktree y a son projet sous `appli/serveur`). */
export function candidates(cwd: string | null, wt: string | null): string[] {
  const out: string[] = [], add = (p: string): void => { const n = normalize(p); if (n && !out.some((o) => o.toLowerCase() === n.toLowerCase())) out.push(n); };
  if (cwd) { let d = normalize(cwd); for (let i = 0; i < 4; i++) { add(d); const up = dirname(d); if (up === d) break; d = up; } }
  if (wt) {
    const parts = cwd ? normalize(cwd).split(sep).filter(Boolean) : [];
    for (let k = Math.min(3, Math.max(0, parts.length - 1)); k >= 1; k--) add(join(wt, ...parts.slice(-k)));
    add(wt);
  }
  return out;
}

/** Pur : un fichier du dossier du travail (chemin relatif, segments) → son livrable ; null si ce n'en est pas un
 *  (hors d'un dossier d'étape, pas du Markdown, journal `memory.md` que le cadre tient pour lui-même). */
export function fileOf(parts: string[], stages: ReadonlySet<string>): { stage: string; unit: string; questions: boolean } | null {
  const name = parts[parts.length - 1] ?? '';
  if (!/\.md$/i.test(name) || /^memory\.md$/i.test(name)) return null;
  const i = parts.findIndex((p, k) => k > 0 && k < parts.length - 1 && stages.has(p));
  if (i < 0) return null;
  return { stage: parts[i]!, unit: i === 2 && SEGMENT.test(parts[1]!) ? parts[1]! : '', questions: /-questions\.md$/i.test(name) };
}

/** Les fichiers Markdown du dossier du travail, en chemins relatifs (segments) ; bornés en profondeur et en nombre. */
async function walk(root: string): Promise<{ parts: string[]; mtime: number }[]> {
  const out: { parts: string[]; mtime: number }[] = []; let seen = 0;
  const visit = async (parts: string[]): Promise<void> => {
    let names: string[]; try { names = await readdir(join(root, ...parts)); } catch { return; }
    for (const n of names.sort()) {
      if (++seen > MAX_ENTRIES) return;
      if (SKIP_DIRS.has(n) || n.startsWith('.')) continue;
      const p = [...parts, n];
      try {
        const st = await stat(join(root, ...p));
        if (st.isDirectory()) { if (p.length < MAX_DEPTH) await visit(p); }
        else if (st.isFile() && /\.md$/i.test(n)) out.push({ parts: p, mtime: Math.round(st.mtimeMs) });
      } catch { /* parti entre-temps : ignoré */ }
    }
  };
  await visit([]);
  return out;
}

async function small(file: string, max: number): Promise<string | null> {
  try { const st = await stat(file); if (!st.isFile() || st.size > max) return null; return await readFile(file, 'utf8'); } catch { return null; }
}

/** Le travail AI-DLC d'une session, lu sur disque ; null quand elle n'en a sélectionné aucun. */
export async function readWork(sessionId: string, cwd: string | null, wt: string | null): Promise<AidlcWork | null> {
  if (!SESSION_ID.test(sessionId)) return null;
  for (const project of candidates(cwd, wt)) {
    const raw = await small(join(project, 'aidlc', '.aidlc-sessions', `${sessionId}.binding.json`), MAX_BINDING_BYTES);
    const b = raw === null ? null : readBinding(raw); if (!b) continue;
    const dir = join(project, 'aidlc', 'spaces', b.space, 'intents', b.intent);
    const md = await small(join(dir, 'aidlc-state.md'), MAX_STATE_BYTES), st = md === null ? null : parseAidlcState(md);
    if (!st) return null;
    const slugs = new Set(st.stages.map((s) => s.slug)), order = new Map(st.stages.map((s, i) => [s.slug, i]));
    const all = (await walk(dir)).map((f) => ({ f, d: fileOf(f.parts, slugs) })).filter((x): x is { f: { parts: string[]; mtime: number }; d: NonNullable<ReturnType<typeof fileOf>> } => x.d !== null);
    // Dans l'ordre du plan ; dans une étape, les livrables avant les questionnaires, puis par nom.
    all.sort((a, b2) => (order.get(a.d.stage)! - order.get(b2.d.stage)!) || a.d.unit.localeCompare(b2.d.unit) || (Number(a.d.questions) - Number(b2.d.questions)) || basename(a.f.parts.join('/')).localeCompare(basename(b2.f.parts.join('/'))));
    const files = all.slice(0, MAX_FILES).map(({ f, d }) => ({ path: join(dir, ...f.parts), ...d }));
    return { intent: b.intent, dir, ...st, files, filesHidden: Math.max(0, all.length - files.length) };
  }
  return null;
}

/** Un jalon du plan : le travail commence, une phase est terminée, le plan est terminé. */
export type MilestoneStep = 'start' | 'phase' | 'end';
/** `phase` : celle qui vient de se terminer (`phase`, `end`) ou celle en cours (`start`) ; `done` sur `total` : étapes
 *  jouées par le plan et passées. */
export interface AidlcMilestone { step: MilestoneStep; phase: string; done: number; total: number }
/** Ce qui a déjà été annoncé d'un travail : ses phases terminées, et sa fin. */
export interface MilestoneSeen { at: number; phases: string[]; end: boolean }

const passed = (s: AidlcStage): boolean => s.mark === 'done' || s.mark === 'jumped';

/** Pur : les phases terminées, dans l'ordre du plan — au moins une étape jouée, et toutes celles jouées passées. */
export function phasesDone(stages: readonly AidlcStage[]): string[] {
  const out: string[] = [];
  for (const phase of new Set(stages.map((s) => s.phase))) {
    const played = stages.filter((s) => s.phase === phase && !s.skip);
    if (phase && played.length && played.every(passed)) out.push(phase);
  }
  return out;
}

/** Pur : le jalon qu'une lecture du plan apporte, et ce qui est désormais annoncé. Un travail vu pour la première
 *  fois (`seen` null) ne donne que `start` : ses phases déjà terminées sont tenues pour dites. Un jalon au plus par
 *  lecture — la fin du plan passe devant la fin de sa dernière phase, et de plusieurs phases la dernière. */
export function milestone(seen: MilestoneSeen | null, work: Pick<AidlcWork, 'phase' | 'stages'>, now: number): { seen: MilestoneSeen; m: AidlcMilestone | null } {
  const played = work.stages.filter((s) => !s.skip), done = played.filter(passed).length, total = played.length;
  const phases = phasesDone(work.stages), end = total > 0 && done === total;
  if (!seen) return { seen: { at: now, phases, end }, m: { step: 'start', phase: work.phase, done, total } };
  const news = phases.filter((p) => !seen.phases.includes(p));
  if (!news.length && (seen.end || !end)) return { seen, m: null };
  const last = news[news.length - 1] ?? phases[phases.length - 1] ?? work.phase;
  // Une phase rouverte puis refermée ne se redit pas, une fin de plan non plus.
  return { seen: { at: now, phases: [...seen.phases, ...news], end: seen.end || end },
    m: end && !seen.end ? { step: 'end', phase: last, done, total } : end ? null : { step: 'phase', phase: last, done, total } };
}

/** Pur : le ticket du sujet — celui que la session suit (`topic`), sinon le premier que citent ces textes (titre de
 *  la session, description du travail) ; null sans motif (module « tickets » éteint) ou sans référence. */
export function ticketIn(pattern: string | undefined, topic: string | null, ...texts: string[]): string | null {
  if (!pattern) return null;
  if (topic) return topic;
  let rx: RegExp; try { rx = new RegExp('\\b(?:' + pattern + ')\\b', 'i'); } catch { return null; }
  for (const t of texts) { const m = rx.exec(t); if (m) return m[0].toUpperCase(); }
  return null;
}

const MAX_SEEN = 400;
/** Les jalons déjà annoncés, par session et par travail, gardés d'un redémarrage à l'autre (merger redémarre le
 *  serveur : sans cela une phase terminée pendant l'arrêt ne serait jamais dite, et un début le serait deux fois).
 *  PREMIÈRE lecture sans fichier : tout ce qui est en cours est tenu pour dit — allumer les jalons n'annonce pas le
 *  passé. */
export class AidlcMilestones {
  readonly #file: { read: () => unknown; write: (text: string) => void };
  readonly #emit: (sessionId: string, work: AidlcWork, m: AidlcMilestone) => void;
  #seen: Map<string, MilestoneSeen> | null = null;
  #fresh = false;

  constructor(file: { read: () => unknown; write: (text: string) => void }, emit: (sessionId: string, work: AidlcWork, m: AidlcMilestone) => void) { this.#file = file; this.#emit = emit; }

  #load(): Map<string, MilestoneSeen> {
    if (this.#seen) return this.#seen;
    const j = asObj(this.#file.read()), seen = new Map<string, MilestoneSeen>();
    this.#fresh = !j;
    for (const k of Object.keys(j ?? {})) {
      const v = asObj(j![k]); if (!v) continue;
      seen.set(k, { at: Number(v.at) || 0, phases: Array.isArray(v.phases) ? v.phases.filter((p): p is string => typeof p === 'string').slice(0, MAX_STAGES) : [], end: v.end === true });
    }
    return (this.#seen = seen);
  }

  /** Après une passe de la sonde : retient ce qui est dit, puis annonce le jalon de chaque travail. Le fichier est
   *  écrit AVANT d'annoncer : un jalon perdu vaut mieux qu'un jalon redit à chaque redémarrage. */
  note(works: ReadonlyMap<string, AidlcWork>, now: number): void {
    const seen = this.#load(), due: Array<[string, AidlcWork, AidlcMilestone]> = [];
    let changed = this.#fresh;
    for (const [sessionId, work] of works) {
      const key = `${sessionId}|${work.intent}`, before = seen.get(key) ?? null;
      const r = milestone(before, work, now);
      if (r.seen !== before) { seen.set(key, r.seen); changed = true; }
      if (r.m && !this.#fresh) due.push([sessionId, work, r.m]);
    }
    this.#fresh = false;
    if (!changed) return;
    if (seen.size > MAX_SEEN) for (const [k] of [...seen].sort((a, b) => a[1].at - b[1].at).slice(0, seen.size - MAX_SEEN)) seen.delete(k);
    this.#file.write(JSON.stringify(Object.fromEntries(seen)));
    for (const [sessionId, work, m] of due) this.#emit(sessionId, work, m);
  }
}
const asObj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null);

export interface AidlcSession { sessionId: string; cwd: string | null; wt: string | null }
export type AidlcReader = (sessionId: string, cwd: string | null, wt: string | null) => Promise<AidlcWork | null>;

/** `modules.aidlc` : `command` vide = le dossier `aidlc/` est lu par le serveur ; sinon la commande du poste qui lit
 *  le plan à sa place, et sa période en secondes. */
export interface AidlcModule { command: string[]; everySeconds: number }
export const DEFAULT_EVERY_S = 60;
const COMMAND_TIMEOUT_MS = 30_000;

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : null);
const str = (v: unknown, max: number): string => (typeof v === 'string' || typeof v === 'number' ? line(String(v), max) : '');

/** `modules.aidlc` : `{ "enabled": true }`, ou une commande (programme puis arguments, 20 chaînes au plus, sans saut
 *  de ligne) et sa période (15 à 3600 s, 60 par défaut) ; null : module éteint, ou commande mal décrite. */
export function parseAidlc(v: unknown): AidlcModule | null {
  const o = obj(v); if (!o) return null;
  const c = o.command;
  if (c === undefined) return o.enabled === true ? { command: [], everySeconds: 0 } : null;
  if (!Array.isArray(c) || !c.length || c.length > 20) return null;
  if (!c.every((a) => typeof a === 'string' && a.length > 0 && a.length <= 400 && !/[\r\n]/.test(a)) || !(c[0] as string).trim()) return null;
  const e = o.everySeconds;
  return { command: c as string[], everySeconds: typeof e === 'number' && Number.isFinite(e) && e >= 15 && e <= 3600 ? e : DEFAULT_EVERY_S };
}

const MARK_NAMES: ReadonlySet<string> = new Set(Object.values(MARKS));
/** Une heure donnée par la commande → ms : nombre = secondes epoch, chaîne = date ISO ; null sinon. */
function when(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? Math.round(v * 1000) : null;
  if (typeof v !== 'string' || !v.trim()) return null;
  const t = Date.parse(v); return Number.isFinite(t) && t > 0 ? t : null;
}

/** Pur : la sortie de la commande → le travail de chaque session demandée ; null si ce n'est pas le contrat. Un
 *  travail sans nom ou sans étape est ignoré, une session qui n'a pas été demandée aussi. */
export function readWorks(out: string, asked: ReadonlySet<string>): Map<string, AidlcWork> | null {
  let j: unknown; try { j = JSON.parse(out.charCodeAt(0) === 0xfeff ? out.slice(1) : out); } catch { return null; }
  const all = obj(obj(j)?.works); if (!all) return null;
  const works = new Map<string, AidlcWork>();
  for (const id of Object.keys(all)) {
    const w = obj(all[id]); if (!w || !asked.has(id) || !SESSION_ID.test(id)) continue;
    const intent = str(w.intent, 80); if (!intent) continue;
    const stages: AidlcStage[] = [];
    for (const x of Array.isArray(w.stages) ? w.stages : []) {
      const s = obj(x); const slug = s ? str(s.slug, 80) : '', mark = s ? String(s.mark ?? 'todo') : '';
      if (!s || !SEGMENT.test(slug) || !MARK_NAMES.has(mark) || stages.some((t) => t.slug === slug)) continue;
      stages.push({ phase: str(s.phase, 40).toLowerCase(), slug, mark: mark as StageMark, skip: s.skip === true });
      if (stages.length >= MAX_STAGES) break;
    }
    if (!stages.length) continue;
    const slugs = new Set(stages.map((s) => s.slug)), files: AidlcFile[] = []; let hidden = 0;
    for (const x of Array.isArray(w.files) ? w.files : []) {
      const f = obj(x); const path = f && typeof f.path === 'string' && f.path.length <= 400 && !/[\r\n]/.test(f.path) ? f.path.trim() : '', stage = f ? str(f.stage, 80) : '';
      if (!f || !path || !slugs.has(stage)) continue;
      if (files.length >= MAX_FILES) { hidden++; continue; }
      const unit = str(f.unit, 80);
      files.push({ path, stage, unit: SEGMENT.test(unit) ? unit : '', questions: f.questions === true });
    }
    const label = str(w.label, 24);
    works.set(id, { intent, dir: str(w.dir, 400), ...(label ? { label } : {}), project: str(w.project, 240), scope: str(w.scope, 80), plan: str(w.plan, 80),
      phase: str(w.phase, 80).toLowerCase(), stage: str(w.stage, 80), next: str(w.next, 80), status: str(w.status, 80), unit: str(w.unit, 80),
      updatedAt: when(w.updatedAt), stages, files, filesHidden: hidden });
  }
  return works;
}

/** Lance la commande, les sessions sur son entrée ; rend sa sortie, ou null si elle échoue. */
export type AidlcRunner = (command: string[], input: string) => Promise<string | null>;
const runner: AidlcRunner = (command, input) => new Promise((ok) => {
  try {
    const p = execFile(command[0]!, command.slice(1), { windowsHide: true, timeout: COMMAND_TIMEOUT_MS, maxBuffer: 4 << 20, encoding: 'utf8' }, (err, stdout) => ok(err ? null : stdout));
    p.stdin?.on('error', () => { /* commande partie sans lire son entrée */ });
    p.stdin?.end(input);
  } catch { ok(null); }
});

export class AidlcProbe {
  readonly #read: AidlcReader;
  readonly #run: AidlcRunner;
  #works = new Map<string, AidlcWork>();
  #started = 0; #running = false; #source = '[]';
  /** Appelée après chaque passe lue (jalons, `AidlcMilestones`) ; null : personne n'écoute. */
  onPass: ((works: ReadonlyMap<string, AidlcWork>) => void) | null = null;

  constructor(read: AidlcReader = readWork, run: AidlcRunner = runner) { this.#read = read; this.#run = run; }

  /** Le travail de la session, tel que lu à la dernière passe ; null sans travail. */
  of(sessionId: string): AidlcWork | null { return this.#works.get(sessionId) ?? null; }

  /** Appelée par la boucle d'état : une passe détachée par période, jamais deux à la fois, ne lève jamais. Sans
   *  `command`, le dossier `aidlc/` est lu ; avec, la commande du poste l'est à sa place. */
  maybeRun(now: number, sessions: AidlcSession[], command: string[] = [], everySeconds = DEFAULT_EVERY_S): void {
    if (this.#running) return;
    // La source a changé (réglage relu à chaud) : ce qu'elle a lu ne vaut plus.
    const source = JSON.stringify(command); if (source !== this.#source) { this.clear(); this.#source = source; }
    if (this.#started && now - this.#started < (command.length ? everySeconds * 1000 : EVERY_MS)) return;
    this.#started = now; this.#running = true;
    void (command.length ? this.passCommand(command, sessions) : this.pass(sessions)).catch(() => { /* une passe manquée garde la lecture précédente */ }).finally(() => { this.#running = false; });
  }

  /** Module éteint : plus rien n'est porté. */
  clear(): void { this.#works = new Map(); this.#started = 0; }

  /** Une passe par la commande du poste ; un échec ou une sortie illisible garde la lecture précédente. */
  async passCommand(command: string[], sessions: AidlcSession[]): Promise<void> {
    const out = await this.#run(command, JSON.stringify({ sessions }));
    const works = out === null ? null : readWorks(out, new Set(sessions.map((s) => s.sessionId)));
    if (works) { this.#works = works; this.#passed(); }
  }

  #passed(): void { try { this.onPass?.(this.#works); } catch { /* un jalon manqué ne casse pas la lecture */ } }

  async pass(sessions: AidlcSession[]): Promise<void> {
    const next = new Map<string, AidlcWork>();
    for (const s of sessions) {
      let w: AidlcWork | null = null;
      try { w = await this.#read(s.sessionId, s.cwd, s.wt); } catch { w = this.#works.get(s.sessionId) ?? null; }   // lecture manquée : la précédente reste
      if (w) next.set(s.sessionId, w);
    }
    this.#works = next; this.#passed();
  }
}
