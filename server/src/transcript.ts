// CONVERSATION COMPLÈTE (/api/transcript?id=<sessionId>[&agent=<agentId>][&before=<octet>|&after=<octet>]) — portage
// de Front.Transcript et Front.TranscriptLine. Tranches d'1 Mo depuis la fin, élargies jusqu'au dernier message reçu
// (PROMPT_READ) ; jamais la réflexion, ni les entrées techniques, ni les sous-agents — sauf avec `agent` : le transcript
// de CE sous-agent (lecteur de sous-agent de la page).
// Lecture à l'octet près : start/end sont des positions d'octets du fichier, comme dans la façade C#.
import { closeSync, existsSync, fstatSync, openSync, readdirSync, readFileSync, readSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { netTrim, netTrimEnd } from './util.ts';
import { T } from './i18n.ts';
import { absorbedOf } from './queued.ts';

export const CHUNK = 1024 * 1024;
const MAX_READ = 64 * 1024 * 1024;
const RX_CMD_NAME = /<command-name>([^<]*)<\/command-name>/;
const RX_CMD_ARGS = /<command-args>([^<]*)<\/command-args>/s;
const RX_STDOUT = /^<local-command-std(out|err)>(.*)<\/local-command-std(out|err)>$/s;
// Commande shell tapée avec « ! » dans Claude Code, puis sa sortie : deux lignes « user » à balises, le texte échappé
// comme du XML (`&&` écrit `&amp;&amp;`).
const RX_BASH_IN = /^<bash-input>([\s\S]*)<\/bash-input>$/;
const RX_BASH_OUT = /^<bash-stdout>([\s\S]*?)<\/bash-stdout>\s*<bash-stderr>([\s\S]*?)<\/bash-stderr>$/;
const NO_OUTPUT = '(Bash completed with no output)';
const unxml = (v: string): string => v.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const nf = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });

/** Identifiant d'un sous-agent tel que Claude Code le donne (`agent-<id>.jsonl`, `<task-id>` d'une notification). */
export const AGENT_ID = /^[A-Za-z0-9]{1,64}$/;
/** Le transcript du sous-agent `agentId` de la session dont `transcript` est le fichier : `<transcript sans .jsonl>/
 *  subagents/agent-<id>.jsonl`. null si l'identifiant n'a pas la forme attendue (rien ne sort du dossier). Pure. */
export function subagentFile(transcript: string, agentId: string): string | null {
  if (!AGENT_ID.test(agentId) || !/\.jsonl$/i.test(transcript)) return null;
  return join(transcript.slice(0, -6), 'subagents', `agent-${agentId}.jsonl`);
}
/** Le transcript du sous-agent `agentId` quand un workflow de la session l'a lancé : Claude Code le range dans le dossier
 *  de l'exécution (`subagents/workflows/wf_<id>/agent-<id>.jsonl`, session-workflows.ts). null s'il n'y est pas. */
export function flowAgentFile(transcript: string, agentId: string): string | null {
  const flat = subagentFile(transcript, agentId);
  if (!flat) return null;
  const root = join(dirname(flat), 'workflows');
  let runs: string[];
  try { runs = readdirSync(root); } catch { return null; }
  for (const r of runs) {
    if (!/^wf_[A-Za-z0-9-]{4,60}$/.test(r)) continue;
    const f = join(root, r, basename(flat));
    if (existsSync(f)) return f;
  }
  return null;
}
/** Ce que `agent-<id>.meta.json` dit du sous-agent : type, consigne courte, modèle, fini. {} s'il manque ou est illisible. */
export function subagentMeta(file: string): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  try {
    const m = JSON.parse(readFileSync(file.replace(/\.jsonl$/i, '.meta.json'), 'utf8')) as Record<string, unknown>;
    if (typeof m.agentType === 'string') out.type = m.agentType;
    if (typeof m.description === 'string') out.description = m.description;
    if (typeof m.model === 'string') out.model = m.model;
    if (m.requestShape === 'background') out.background = true;
    if (typeof m.finished === 'boolean') out.finished = m.finished;
  } catch { /* absent ou en cours d'écriture */ }
  return out;
}

/** Cut : « […] (1 234 caractères de plus) », nombre au format N0 de la culture courante. */
export function cut(s: string | null | undefined, max: number): string {
  const v = s ?? '';
  return v.length <= max ? v : v.slice(0, max) + T(' […] (' + nf.format(v.length - max) + ' caractères de plus)', ' […] (' + nf.format(v.length - max) + ' more characters)');
}
type J = unknown;
const isObj = (e: J): e is Record<string, J> => e !== null && typeof e === 'object' && !Array.isArray(e);
/** Prop : texte, « true », sinon null. */
function prop(e: J, name: string): string | null {
  if (!isObj(e) || !(name in e)) return null;
  const v = e[name];
  return typeof v === 'string' ? v : v === true ? 'true' : null;
}
const blank = (s: string | null): boolean => s === null || netTrim(s).length === 0;

function toolSummary(input: J): string {
  const parts: string[] = [];
  for (const k of ['description', 'command', 'file_path', 'pattern', 'path', 'url', 'query', 'skill', 'subagent_type', 'prompt', 'old_string']) {
    const v = prop(input, k);
    if (!blank(v)) { parts.push(cut(netTrim(v!), k === 'command' ? 600 : 240)); if (parts.length === 2) break; }
  }
  if (parts.length) return parts.join('\n');
  // input absent : JsonElement par défaut, GetRawText lève — la route répond 500, comme la façade.
  if (input === undefined) throw new Error('outil sans input');
  return cut(JSON.stringify(input), 300);
}
function resultText(content: J): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  let sb = '';
  for (const b of content) { const t = prop(b, 'type'); if (t === 'text') sb += (prop(b, 'text') ?? '') + '\n'; else if (t === 'image') sb += '[image]\n'; }
  return netTrimEnd(sb);
}

/** `n` : nom de l'outil (r = 'tool'), « ! » sur une commande shell tapée par la personne (r = 'user'). r = 'shell' : la
 *  sortie de cette commande, `t` la sortie standard, `se` la sortie d'erreur.
 *  `o` : provenance d'un message « user » qui ne vient PAS de la personne — 'task' (fin d'une tâche de fond, injectée par
 *  Claude Code) ou 'sdk' (consigne d'un lancement sans terminal, `claude -p`). Absent : tapé ou collé dans la session. */
/** `u` : l'identifiant d'un appel `Agent` (ou `Task`), que la page relie au sous-agent qu'il a lancé. */
export interface Item { at: string; r: string; t: string; n?: string; e?: true; o?: 'task' | 'sdk'; se?: string; u?: string; id?: string }
function item(out: Item[], at: string | null, role: string, text: string | null, name: string | null, err: boolean, origin: 'task' | 'sdk' | null = null): void {
  const it: Item = { at: at ?? '', r: role, t: text ?? '' };
  if (name !== null) it.n = name;
  if (err) it.e = true;
  if (origin !== null) it.o = origin;
  out.push(it);
}
/** Provenance d'une ligne « user », telle que Claude Code l'écrit (`origin.kind`, `promptSource`) ; null = la personne. */
function userOrigin(r: Record<string, J>): 'task' | 'sdk' | null {
  if (prop(r.origin, 'kind') === 'task-notification') return 'task';
  return prop(r, 'promptSource') === 'sdk' ? 'sdk' : null;
}

/** Message pris par Claude Code EN COURS de tour (absorbedOf, queued.ts) : le tien, ou la fin d'une tâche de fond. */
function absorbed(r: J, out: Item[]): void {
  const a = absorbedOf(r); if (!a) return;
  const origin = a.kind === 'task' ? 'task' : null;
  for (const t of a.texts) item(out, a.at, 'user', cut(t, 30000), null, false, origin);
  for (let n = 0; n < a.images; n++) item(out, a.at, 'user', '[image jointe]', null, false);
}

/** Une ligne du transcript → 0..n éléments affichables. `sidechain` : le transcript d'un sous-agent
 *  (`subagents/agent-<id>.jsonl`), dont toutes les lignes portent `isSidechain` ; ailleurs elles sont écartées. */
export function transcriptLine(line: string, out: Item[], sidechain = false): void {
  let r: J;
  try { r = JSON.parse(line); } catch { return; }
  const type = prop(r, 'type');
  if (type === 'attachment') { absorbed(r, out); return; }
  if ((type !== 'user' && type !== 'assistant') || (!sidechain && prop(r, 'isSidechain') === 'true')) return;
  const o = r as Record<string, J>;
  const msg = o.message;
  if (!isObj(msg) || !('content' in msg)) return;
  const content = msg.content;
  const at = prop(r, 'timestamp');
  const origin = type === 'user' ? userOrigin(o) : null;
  if (prop(r, 'isCompactSummary') === 'true') { item(out, at, 'summary', cut(resultText(content), 4000), null, false); return; }
  if (prop(r, 'isMeta') === 'true') return;
  const n0 = out.length, uuid = type === 'assistant' ? prop(r, 'uuid') : null;
  if (typeof content === 'string') {
    let s = content;
    if (type === 'user') {
      if (s.startsWith('<local-command-caveat>')) return;
      const t0 = netTrim(s); let b: RegExpExecArray | null;
      if ((b = RX_BASH_IN.exec(t0))) { const c = netTrim(unxml(b[1]!)); if (c) item(out, at, 'user', cut(c, 30000), '!', false); return; }
      if ((b = RX_BASH_OUT.exec(t0))) {
        const o1 = netTrimEnd(unxml(b[1]!)), e1 = netTrimEnd(unxml(b[2]!));
        const it: Item = { at: at ?? '', r: 'shell', t: o1 === NO_OUTPUT ? '' : cut(o1, 20000) };
        if (e1) it.se = cut(e1, 20000);
        out.push(it); return;
      }
      const m = RX_CMD_NAME.exec(s);
      if (m) { const a = RX_CMD_ARGS.exec(s); s = netTrim(m[1] + ' ' + (a ? a[1] : '')); }
      else {
        const so = RX_STDOUT.exec(netTrim(s));
        if (so) { if (netTrim(so[2]!).length > 0) item(out, at, 'result', cut(netTrim(so[2]!), 1500), null, so[1] === 'err'); return; }
      }
    }
    if (netTrim(s).length > 0) item(out, at, type, cut(s, 30000), null, false, origin);
    return;
  }
  if (!Array.isArray(content)) return;
  blocks(content, out, type, at, origin);
  // Réponse de Claude : son identifiant de ligne (`id`), auquel s'attache la proposition gardée de ce tour.
  const last = out[out.length - 1];
  if (uuid && out.length > n0 && last && last.r === 'assistant') last.id = uuid;
}

function blocks(content: J[], out: Item[], type: string, at: string | null, origin: 'task' | 'sdk' | null): void {
  for (const b of content) {
    switch (prop(b, 'type')) {
      case 'text': { const s = prop(b, 'text'); if (!blank(s)) item(out, at, type, cut(s, 30000), null, false, origin); break; }
      case 'image': item(out, at, type, '[image jointe]', null, false); break;
      case 'tool_use': {
        const name = prop(b, 'name') ?? 'outil', id = prop(b, 'id');
        item(out, at, 'tool', toolSummary(isObj(b) ? b.input : undefined), name, false);
        if ((name === 'Agent' || name === 'Task') && id && /^[A-Za-z0-9_-]{1,100}$/.test(id)) out[out.length - 1]!.u = id;
        break;
      }
      case 'tool_result': {
        const s = isObj(b) && 'content' in b ? resultText(b.content) : '';
        item(out, at, 'result', cut(netTrim(s), 1500), null, prop(b, 'is_error') === 'true'); break;
      }
    }
  }
}

/** long.TryParse */
function tryLong(s: string | null): number | null { return s !== null && /^\s*[+-]?\d+\s*$/.test(s) ? Number(s.trim()) : null; }

/** Lecture en arrière qui ne rapporte aucun message reçu (prompt, consigne d'un lancement, message relayé) : la tranche
 *  double, jusqu'à PROMPT_READ, pour remonter au message auquel répondent les dernières réponses — sans quoi la page
 *  s'ouvrait sur des outils et une réponse, la demande cachée derrière « charger plus ancien ». */
export const PROMPT_READ = 16 * CHUNK;
/** Un message reçu par la session : « user » écrit, hors fin de tâche de fond ; ou le résumé d'une compaction. Pure. */
export const isPrompt = (m: Item): boolean => (m.r === 'user' && m.o !== 'task') || m.r === 'summary';

export function readTranscript(file: string, beforeQ: string | null, afterQ: string | null, sidechain = false): Record<string, unknown> {
  const afterN = tryLong(afterQ); const forward = afterN !== null; const before = tryLong(beforeQ) ?? 0; const after = afterN ?? 0;
  const fd = openSync(file, 'r');
  let size: number; let to: number; let span: number;
  const items: Item[] = []; let start = 0; let end = 0;
  try {
    size = fstatSync(fd).size;
    if (forward) {
      if (after > size || size - after > 4 * CHUNK) return { reset: true, size };
      to = size; span = size - after;
    } else {
      to = before > 0 && before <= size ? before : size; span = CHUNK;
    }
    for (;;) {
      let from = Math.max(0, to - span), buf: Buffer;
      for (;;) {
        buf = Buffer.alloc(to - from);
        let got = 0;
        while (got < buf.length) { const n = readSync(fd, buf, got, buf.length - got, from + got); if (n <= 0) break; got += n; }
        if (got < buf.length) buf = buf.subarray(0, got);
        if (forward || from === 0 || to - from >= MAX_READ) break;
        const nl = buf.indexOf(10), last = buf.lastIndexOf(10);
        if (nl >= 0 && nl < last) break;
        from = Math.max(0, to - Math.min(MAX_READ, (to - from) * 4));
      }
      let s0 = 0;
      if (!forward && from > 0) { const nl = buf.indexOf(10); s0 = nl < 0 ? buf.length : nl + 1; }
      const lastNl = buf.lastIndexOf(10); const e0 = lastNl < s0 ? s0 : lastNl + 1;
      items.length = 0;
      let i = s0;
      while (i < e0) {
        let j = buf.indexOf(10, i); if (j < 0 || j > e0) j = e0;
        if (j > i) transcriptLine(buf.toString('utf8', i, j), items, sidechain);
        i = j + 1;
      }
      start = from + s0; end = from + e0;
      if (forward || from === 0 || to - from >= PROMPT_READ || items.some(isPrompt)) break;
      span = Math.min(PROMPT_READ, Math.max(span, to - from) * 2);
    }
  } finally { closeSync(fd); }
  return { items, start, end, size };
}
