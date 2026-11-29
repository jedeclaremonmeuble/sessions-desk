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

export interface AidlcSession { sessionId: string; cwd: string | null; wt: string | null }
export type AidlcReader = (sessionId: string, cwd: string | null, wt: string | null) => Promise<AidlcWork | null>;

export class AidlcProbe {
  readonly #read: AidlcReader;
  #works = new Map<string, AidlcWork>();
  #started = 0; #running = false;

  constructor(read: AidlcReader = readWork) { this.#read = read; }

  /** Le travail de la session, tel que lu à la dernière passe ; null sans travail. */
  of(sessionId: string): AidlcWork | null { return this.#works.get(sessionId) ?? null; }

  /** Appelée par la boucle d'état : une passe détachée par période, jamais deux à la fois, ne lève jamais. */
  maybeRun(now: number, sessions: AidlcSession[]): void {
    if (this.#running || (this.#started && now - this.#started < EVERY_MS)) return;
    this.#started = now; this.#running = true;
    void this.pass(sessions).catch(() => { /* une passe manquée garde la lecture précédente */ }).finally(() => { this.#running = false; });
  }

  /** Module éteint : plus rien n'est porté. */
  clear(): void { this.#works = new Map(); this.#started = 0; }

  async pass(sessions: AidlcSession[]): Promise<void> {
    const next = new Map<string, AidlcWork>();
    for (const s of sessions) {
      let w: AidlcWork | null = null;
      try { w = await this.#read(s.sessionId, s.cwd, s.wt); } catch { w = this.#works.get(s.sessionId) ?? null; }   // lecture manquée : la précédente reste
      if (w) next.set(s.sessionId, w);
    }
    this.#works = next;
  }
}
