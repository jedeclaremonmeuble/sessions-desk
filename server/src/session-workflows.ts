// WORKFLOWS D'UNE SESSION — une session Claude Code peut confier un travail à un « workflow » : un script qui lance des
// sous-agents par phases, en arrière-plan, et lui remet un seul résultat à la fin. Rien de cela n'est dans son
// transcript ; le terminal ne le montre que par la commande « /workflows ». (Sans rapport avec le module « workflows »,
// workflows.ts, qui suit les exécutions d'intégration continue des dépôts.)
//
// Ce que Claude Code écrit, à côté du transcript (`<transcript sans .jsonl>/`), par exécution `wf_<id>` :
//  - au lancement, `workflows/scripts/<nom>-wf_<id>.js` : le script, qui commence par `export const meta = { name,
//    description, phases: [{ title, detail }] }` (un littéral) ;
//  - pendant l'exécution, `subagents/workflows/wf_<id>/journal.jsonl` : une ligne `started` par agent lancé (`agentId`,
//    `label`, `phase`), une ligne `result` par agent fini (`agentId`), et à côté le transcript de chaque agent
//    (`agent-<id>.jsonl`, `agent-<id>.meta.json`, lus par indicators.ts comme ceux des autres sous-agents) ;
//  - à la fin seulement, `workflows/wf_<id>.json` : `status`, `workflowName`, `summary`, `startTime`, `durationMs`,
//    `agentCount`, `totalTokens`, `totalToolCalls`, `phases`.
// Format non documenté : un fichier illisible ne dit rien, jamais fatal. Une exécution sans fichier de fin est en cours,
// ou interrompue avec sa session : c'est la page qui tranche, d'après sa dernière écriture (flowState).
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

/** Identifiant d'une exécution tel que Claude Code le donne (nom de dossier et de fichier). */
export const FLOW_ID = /^wf_[A-Za-z0-9-]{4,60}$/;
/** Exécutions rendues par session ; au-delà, les plus anciennes sont seulement comptées. */
export const MAX_FLOWS = 30;
const MAX_PHASES = 20, MAX_FILE = 32 * 1024 * 1024, SCRIPT_HEAD = 16 * 1024;

export interface FlowRun {
  id: string;
  /** Nom donné par le script (`meta.name`) ; null tant que rien ne le dit. */
  name: string | null;
  /** Ce que le workflow fait, en une phrase (`meta.description`). */
  summary: string | null;
  /** Claude Code a écrit la fin de l'exécution ; `status` tel qu'il l'écrit (« completed »…), null sinon. */
  ended: boolean; status: string | null;
  startedAt: number | null;
  /** Sa fin si elle est écrite, sinon sa dernière écriture (journal ou agent). */
  lastAt: number | null;
  durationMs: number | null;
  /** Les phases, dans l'ordre : celles que le script déclare, puis celles que seuls ses agents nomment. */
  phases: string[];
  /** Agents lancés, et ceux dont la fin est écrite. */
  agents: number; done: number;
  /** Totaux écrits à la fin de l'exécution ; null avant. */
  tokens: number | null; tools: number | null;
  /** Le fichier du script que Claude Code a gardé pour cette exécution ; null s'il manque. Sert à la reprendre ou à
   *  relancer le même script depuis la page. */
  script: string | null;
}
/** L'exécution d'un workflow à laquelle un sous-agent appartient (AgentRun.flow). */
export interface AgentFlow { run: string; phase: string | null; ended: boolean }

export interface ScriptMeta { name: string | null; summary: string | null; phases: string[] }
export interface Journal { agents: Map<string, { label: string | null; phase: string | null }>; done: Set<string>; phases: string[] }
export interface Final { status: string | null; name: string | null; summary: string | null; startedAt: number | null; durationMs: number | null; agents: number; tokens: number | null; tools: number | null; phases: string[] }

const text = (v: unknown, max: number): string | null => { const s = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : ''; return s || null; };
const count = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : null);
const titles = (list: string[]): string[] => [...new Set(list)].slice(0, MAX_PHASES);

/** Une chaîne littérale du script, sans ses guillemets : `'l\'assistant'` → « l'assistant ». */
const LIT = String.raw`(['"\`])((?:\\[\s\S]|(?!\1)[^\\])*)\1`;
const unquote = (s: string): string => s.replace(/\\(?:u\{([0-9a-fA-F]{1,6})\}|u([0-9a-fA-F]{4})|([\s\S]))/g, (_m, a?: string, b?: string, c?: string) =>
  a || b ? String.fromCodePoint(parseInt(a ?? b!, 16) || 0xfffd) : c === 'n' || c === '\n' ? ' ' : c === 't' ? ' ' : c ?? '');

/**
 * Pur : le début d'un script de workflow → ce que son `meta` déclare. Le script n'est jamais exécuté : `meta` est un
 * littéral, lu par motif jusqu'à la première accolade fermante en début de ligne. Rien de lisible : tout est null.
 */
export function scriptMeta(script: string): ScriptMeta {
  const at = script.search(/\bexport\s+const\s+meta\s*=\s*\{/);
  if (at < 0) return { name: null, summary: null, phases: [] };
  const rest = script.slice(at, at + SCRIPT_HEAD), end = rest.search(/\n\}/), body = end < 0 ? rest : rest.slice(0, end);
  const one = (key: string): string | null => { const m = new RegExp(String.raw`\b${key}\s*:\s*` + LIT).exec(body); return m ? text(unquote(m[2]!), key === 'name' ? 120 : 400) : null; };
  const phases: string[] = [];
  for (const m of body.matchAll(new RegExp(String.raw`\btitle\s*:\s*` + LIT, 'g'))) { const t = text(unquote(m[2]!), 80); if (t) phases.push(t); }
  return { name: one('name'), summary: one('description'), phases: titles(phases) };
}

/** Pur : le journal d'une exécution → ses agents lancés (libellé, phase), ceux qui ont fini, les phases dans l'ordre de
 *  leur premier agent. Une ligne illisible est ignorée. */
export function readJournal(body: string): Journal {
  const j: Journal = { agents: new Map(), done: new Set(), phases: [] };
  for (const line of body.split('\n')) {
    if (!line.startsWith('{"type":"')) continue;
    const kind = line.startsWith('{"type":"started"') ? 'started' : line.startsWith('{"type":"result"') ? 'result' : null;
    if (!kind) continue;
    if (kind === 'result') {
      // Le résultat d'un agent peut peser lourd : seul son identifiant est lu, là où Claude Code l'écrit, avant lui.
      const m = /^\{"type":"result","key":"[^"]{0,200}","agentId":"([A-Za-z0-9]{1,64})"/.exec(line);
      if (m) { j.done.add(m[1]!); continue; }
    }
    let o: Record<string, unknown>;
    try { o = JSON.parse(line) as Record<string, unknown>; } catch { continue; }
    const id = typeof o.agentId === 'string' && /^[A-Za-z0-9]{1,64}$/.test(o.agentId) ? o.agentId : null;
    if (!id) continue;
    if (kind === 'result') { j.done.add(id); continue; }
    const phase = text(o.phase, 80);
    j.agents.set(id, { label: text(o.label, 200), phase });
    if (phase && !j.phases.includes(phase) && j.phases.length < MAX_PHASES) j.phases.push(phase);
  }
  return j;
}

/** Pur : le fichier de fin d'une exécution ; null s'il n'est pas l'objet attendu. */
export function readFinal(body: string): Final | null {
  let o: Record<string, unknown>;
  try { const v: unknown = JSON.parse(body); if (!v || typeof v !== 'object' || Array.isArray(v)) return null; o = v as Record<string, unknown>; } catch { return null; }
  const phases: string[] = [];
  for (const p of Array.isArray(o.phases) ? o.phases : []) { const t = p && typeof p === 'object' ? text((p as Record<string, unknown>).title, 80) : null; if (t) phases.push(t); }
  return { status: text(o.status, 30), name: text(o.workflowName, 120), summary: text(o.summary, 400), startedAt: count(o.startTime) || null, durationMs: count(o.durationMs),
    agents: count(o.agentCount) ?? 0, tokens: count(o.totalTokens), tools: count(o.totalToolCalls), phases: titles(phases) };
}

/**
 * Pur : ce qu'une exécution montre, de son journal, de son fichier de fin et de son script (chacun null s'il manque).
 * `journalAt`, `scriptAt` : dernière écriture du journal et du script. Les dates sont affinées par le lecteur avec
 * celles de ses agents.
 */
export function flowRun(id: string, j: Journal | null, f: Final | null, s: ScriptMeta | null, journalAt: number | null, scriptAt: number | null): FlowRun {
  const agents = Math.max(j?.agents.size ?? 0, f?.agents ?? 0), done = f?.status === 'completed' ? agents : Math.min(agents, j?.done.size ?? 0);
  const startedAt = f?.startedAt ?? scriptAt ?? null;
  return { id, name: f?.name ?? s?.name ?? null, summary: f?.summary ?? s?.summary ?? null, ended: !!f, status: f?.status ?? null, startedAt,
    lastAt: f ? (startedAt !== null && f.durationMs !== null ? startedAt + f.durationMs : journalAt) : journalAt, durationMs: f?.durationMs ?? null,
    phases: titles([...(f?.phases.length ? f.phases : s?.phases ?? []), ...(j?.phases ?? [])]), agents, done, tokens: f?.tokens ?? null, tools: f?.tools ?? null, script: null };
}

/** Une exécution lue : ce qu'elle montre, son journal (null s'il manque), et le dossier de ses agents (null s'il manque). */
export interface FlowRead { run: FlowRun; journal: Journal | null; agentsDir: string | null }

/** Lecteur gardé par le serveur : un fichier n'est relu que quand il a changé (taille, date). */
export class FlowReader {
  readonly #files = new Map<string, { sig: string; value: unknown }>();

  async #cached<V>(file: string, max: number, parse: (body: string) => V): Promise<{ value: V; at: number } | null> {
    let st; try { st = await stat(file); } catch { return null; }
    if (!st.isFile() || st.size > max) return null;
    const sig = `${st.size}.${Math.round(st.mtimeMs)}`, known = this.#files.get(file);
    if (known && known.sig === sig) return { value: known.value as V, at: st.mtimeMs };
    let value: V; try { value = parse(await readFile(file, 'utf8')); } catch { return null; }
    this.#files.delete(file); this.#files.set(file, { sig, value });
    for (const k of [...this.#files.keys()].slice(0, Math.max(0, this.#files.size - 2000))) this.#files.delete(k);
    return { value, at: st.mtimeMs };
  }

  /** Les exécutions de la session dont `dir` est le dossier (son transcript sans `.jsonl`), de la plus ancienne à la
   *  plus récente ; `hidden` plus anciennes non rendues. */
  async read(dir: string): Promise<{ flows: FlowRead[]; hidden: number }> {
    const names = async (d: string): Promise<string[]> => { try { return await readdir(d); } catch { return []; } };
    const live = join(dir, 'subagents', 'workflows'), ends = join(dir, 'workflows'), scripts = join(ends, 'scripts');
    const ids = new Set<string>(), withDir = new Set<string>();
    for (const n of await names(live)) if (FLOW_ID.test(n)) { ids.add(n); withDir.add(n); }
    for (const n of await names(ends)) if (n.endsWith('.json') && FLOW_ID.test(n.slice(0, -5))) ids.add(n.slice(0, -5));
    if (!ids.size) return { flows: [], hidden: 0 };
    const scriptOf = new Map<string, string>();
    for (const n of await names(scripts)) { const m = /-(wf_[A-Za-z0-9-]{4,60})\.js$/.exec(n); if (m && ids.has(m[1]!)) scriptOf.set(m[1]!, n); }
    const out: FlowRead[] = [];
    for (const id of ids) {
      const j = withDir.has(id) ? await this.#cached(join(live, id, 'journal.jsonl'), MAX_FILE, readJournal) : null;
      const f = await this.#cached(join(ends, `${id}.json`), MAX_FILE, readFinal);
      const sn = scriptOf.get(id), s = sn ? await this.#cached(join(scripts, sn), MAX_FILE, scriptMeta) : null;
      const run = flowRun(id, j?.value ?? null, f?.value ?? null, s?.value ?? null, j?.at ?? null, s?.at ?? null);
      // Sans nom déclaré : celui du fichier du script (« <nom>-wf_<id>.js »).
      if (sn) run.script = join(scripts, sn);
      if (!run.name && sn) run.name = sn.slice(0, -(id.length + 4)).slice(0, 120) || null;
      out.push({ run, journal: j?.value ?? null, agentsDir: withDir.has(id) ? join(live, id) : null });
    }
    out.sort((a, b) => (a.run.startedAt ?? 0) - (b.run.startedAt ?? 0) || a.run.id.localeCompare(b.run.id));
    const hidden = Math.max(0, out.length - MAX_FLOWS);
    return { flows: hidden ? out.slice(hidden) : out, hidden };
  }
}
