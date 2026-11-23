// INDICATEURS D'UNE SESSION (/api/indicators?id=<sessionId>) : le temps passé au travail et les sous-agents lancés,
// que Claude Code n'affiche que dans son terminal (« Worked for 5m 12s », « Done (8 tool uses · 91k tokens · 1m 4s) »).
//  - temps de travail : somme des lignes `turn_duration` du transcript, une par tour terminé. Le tour en cours n'y est
//    pas : la page le dit à part (statut « au travail depuis… »).
//  - sous-agents : un fichier `<transcript sans .jsonl>/subagents/agent-<id>.jsonl` par sous-agent, et à côté
//    `agent-<id>.meta.json` (type, description, premier plan ou arrière-plan, fini ou non).
// Lecture hors de la boucle (asynchrone, par tranches) et gardée en mémoire : le transcript n'est relu qu'à partir de
// l'octet déjà lu, un sous-agent seulement quand son fichier a changé. Format non documenté de Claude Code : une
// ligne illisible est ignorée, jamais fatale.
import { open, readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

export interface AgentRun {
  id: string;
  /** `Explore`, `general-purpose`, `fork`… ; null si le fichier .meta.json manque. */
  type: string | null;
  description: string | null;
  model: string | null;
  background: boolean;
  /** Claude Code a noté la fin du sous-agent. Faux : en cours, ou interrompu avec sa session. */
  finished: boolean;
  /** 1 = lancé par la session, 2 = lancé par un sous-agent… */
  depth: number;
  startedAt: number | null;
  /** Dernière ligne écrite : la fin s'il est fini, sinon sa dernière activité. */
  lastAt: number | null;
  tools: number;
  /** Contexte de son dernier appel au modèle (entrée + cache + sortie), le chiffre que montre le terminal. */
  tokens: number | null;
}
export interface Indicators { workedMs: number; turns: number; longestMs: number; agents: AgentRun[]; agentsHidden: number }

const NEEDLE = Buffer.from('"subtype":"turn_duration","durationMs":');
const CHUNK = 4 * 1024 * 1024;
const MAX_AGENT_FILE = 64 * 1024 * 1024;
export const MAX_AGENTS = 200;

export interface TurnScan { offset: number; workedMs: number; turns: number; longestMs: number }
/** Compte les `turn_duration` de `buf` (lu à l'octet `base` du fichier) dans `acc`, et renvoie l'octet d'où reprendre.
 *  Un nombre coupé par la fin du tampon n'est pas compté : il est relu à la tranche suivante. PURE. */
export function scanTurns(buf: Buffer, base: number, acc: TurnScan): number {
  let i = 0, resume = Math.max(0, buf.length - NEEDLE.length);
  for (;;) {
    const at = buf.indexOf(NEEDLE, i);
    if (at < 0) break;
    let j = at + NEEDLE.length, n = 0;
    while (j < buf.length && buf[j]! >= 48 && buf[j]! <= 57) { n = n * 10 + (buf[j]! - 48); j++; }
    if (j >= buf.length) { resume = at; break; }          // nombre peut-être incomplet
    if (j > at + NEEDLE.length && n < 30 * 24 * 3600 * 1000) { acc.workedMs += n; acc.turns++; if (n > acc.longestMs) acc.longestMs = n; }
    i = j; resume = Math.max(resume, j);
  }
  return base + Math.max(resume, i);
}

const num = (s: string, key: string): number => { const m = new RegExp(`"${key}":(\\d+)`).exec(s); return m ? Number(m[1]) : 0; };
const when = (s: string | undefined): number | null => { const t = s ? Date.parse(s) : NaN; return Number.isFinite(t) ? t : null; };
const str = (v: unknown, max: number): string | null => typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;

/** Ce que le transcript d'un sous-agent dit de lui (`text`) complété par son .meta.json (`meta`, null s'il manque). PURE. */
export function agentRun(id: string, text: string, meta: unknown): AgentRun {
  const m = meta && typeof meta === 'object' && !Array.isArray(meta) ? meta as Record<string, unknown> : {};
  const first = /"timestamp":"([^"]+)"/.exec(text);
  const lastI = text.lastIndexOf('"timestamp":"');
  const last = lastI >= 0 ? /"timestamp":"([^"]+)"/.exec(text.slice(lastI, lastI + 80)) : null;
  const tools = new Set<string>();
  for (const t of text.matchAll(/"type":"tool_use","id":"([A-Za-z0-9_-]+)"/g)) tools.add(t[1]!);
  const uI = text.lastIndexOf('"usage":{"input_tokens":');
  const u = uI >= 0 ? text.slice(uI, uI + 600) : '';
  const tokens = u ? num(u, 'input_tokens') + num(u, 'cache_creation_input_tokens') + num(u, 'cache_read_input_tokens') + num(u, 'output_tokens') : 0;
  let model = str(m.model, 80);
  if (!model) { const mI = text.lastIndexOf('"model":"claude-'); const mm = mI >= 0 ? /"model":"([^"]+)"/.exec(text.slice(mI, mI + 120)) : null; model = mm ? mm[1]! : null; }
  return {
    id, type: str(m.agentType, 80), description: str(m.description, 200), model,
    background: m.requestShape === 'background', finished: m.finished === true,
    depth: typeof m.spawnDepth === 'number' && m.spawnDepth >= 1 && m.spawnDepth <= 9 ? Math.floor(m.spawnDepth) : 1,
    startedAt: when(first?.[1]), lastAt: when(last?.[1]), tools: tools.size, tokens: tokens || null,
  };
}

interface TurnCache extends TurnScan { path: string }
interface AgentCache { sig: string; run: AgentRun }

/** Lecteur gardé par le serveur : une entrée par session demandée, les plus anciennes oubliées. */
export class IndicatorReader {
  #turns = new Map<string, TurnCache>();
  #agents = new Map<string, AgentCache>();
  #pending = new Map<string, Promise<Indicators>>();

  /** `transcript` : chemin du .jsonl de la session. Deux demandes en même temps partagent la même lecture. */
  read(id: string, transcript: string): Promise<Indicators> {
    let p = this.#pending.get(id);
    if (!p) {
      p = this.#read(id, transcript).finally(() => this.#pending.delete(id));
      this.#pending.set(id, p);
    }
    return p;
  }

  async #read(id: string, transcript: string): Promise<Indicators> {
    const t = await this.#turnsOf(id, transcript);
    const { agents, hidden } = await this.#agentsOf(transcript.replace(/\.jsonl$/i, ''));
    return { workedMs: t.workedMs, turns: t.turns, longestMs: t.longestMs, agents, agentsHidden: hidden };
  }

  async #turnsOf(id: string, path: string): Promise<TurnScan> {
    let c = this.#turns.get(id);
    let size = 0;
    try { size = (await stat(path)).size; } catch { return c ?? { offset: 0, workedMs: 0, turns: 0, longestMs: 0 }; }
    if (!c || c.path !== path || size < c.offset) c = { path, offset: 0, workedMs: 0, turns: 0, longestMs: 0 };
    this.#turns.delete(id); this.#turns.set(id, c);       // la plus récente en dernier
    for (const k of [...this.#turns.keys()].slice(0, Math.max(0, this.#turns.size - 300))) this.#turns.delete(k);
    if (size - c.offset <= NEEDLE.length) return c;
    const fd = await open(path, 'r');
    try {
      const buf = Buffer.allocUnsafe(Math.min(CHUNK, size - c.offset));
      while (c.offset < size) {
        const { bytesRead } = await fd.read(buf, 0, Math.min(buf.length, size - c.offset), c.offset);
        if (bytesRead <= 0) break;
        const next = scanTurns(buf.subarray(0, bytesRead), c.offset, c);
        if (next <= c.offset) break;                        // rien de neuf à cet endroit : repris à la prochaine demande
        c.offset = next;
        if (bytesRead < buf.length) break;
      }
    } finally { await fd.close(); }
    return c;
  }

  async #agentsOf(dir: string): Promise<{ agents: AgentRun[]; hidden: number }> {
    const sub = join(dir, 'subagents');
    let names: string[];
    try { names = await readdir(sub); } catch { return { agents: [], hidden: 0 }; }
    const out: AgentRun[] = [];
    for (const n of names) {
      const m = /^agent-([A-Za-z0-9]+)\.jsonl$/.exec(n);
      if (!m) continue;
      const file = join(sub, n), metaFile = join(sub, `agent-${m[1]}.meta.json`);
      let sig: string;
      try {
        const st = await stat(file);
        if (st.size > MAX_AGENT_FILE) continue;
        let ms = '-'; try { const mt = await stat(metaFile); ms = `${mt.size}.${Math.round(mt.mtimeMs)}`; } catch { /* pas de .meta.json */ }
        sig = `${st.size}.${Math.round(st.mtimeMs)}/${ms}`;
      } catch { continue; }
      const known = this.#agents.get(file);
      if (known && known.sig === sig) { out.push(known.run); continue; }
      try {
        let meta: unknown = null;
        try { meta = JSON.parse(await readFile(metaFile, 'utf8')); } catch { /* absent ou en cours d'écriture */ }
        const run = agentRun(m[1]!, await readFile(file, 'utf8'), meta);
        this.#agents.delete(file); this.#agents.set(file, { sig, run });
        out.push(run);
      } catch { /* fichier retiré entre-temps */ }
    }
    for (const k of [...this.#agents.keys()].slice(0, Math.max(0, this.#agents.size - 3000))) this.#agents.delete(k);
    out.sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0) || a.id.localeCompare(b.id));
    const hidden = Math.max(0, out.length - MAX_AGENTS);
    return { agents: hidden ? out.slice(hidden) : out, hidden };
  }
}
