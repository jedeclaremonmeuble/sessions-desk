// INDICATEURS D'UNE SESSION (/api/indicators?id=<sessionId>) : le temps passé au travail et les sous-agents lancés,
// que Claude Code n'affiche que dans son terminal (« Worked for 5m 12s », « Done (8 tool uses · 91k tokens · 1m 4s) »).
//  - temps de travail : somme des lignes `turn_duration` du transcript, une par tour terminé. Le tour en cours n'y est
//    pas : la page le dit à part (statut « au travail depuis… »).
//  - sous-agents : un fichier `<transcript sans .jsonl>/subagents/agent-<id>.jsonl` par sous-agent, et à côté
//    `agent-<id>.meta.json` (type, description, premier plan ou arrière-plan, fini ou non). Pour un sous-agent dont la
//    fin n'est pas notée, son dernier appel d'outil : la page le montre sous la conversation tant qu'il travaille.
//  - fichiers et livrables : ce que les outils de la session (et de ses sous-agents) ont réellement écrit, lu dans le
//    résultat de chaque outil (`toolUseResult` : `filePath` d'un Write ou d'un Edit réussi, `gitOperation.pr` d'une
//    pull request créée). Un outil refusé n'y est pas.
//  - fichiers cités : les noms entre accents graves des messages de Claude qui ressemblent à un fichier (« voir
//    `docs/note.md` »), comme la page en fait des liens dans la conversation. Ce ne sont que des candidats : le
//    serveur ne garde que ceux qui désignent un fichier de la session (files.ts, mêmes dossiers que /api/files),
//    ou un fichier cité par son chemin absolu, où qu'il soit.
//  - résumés : ce que Claude Code écrit quand il résume la session en une ou deux phrases (où elle en est, ce qui
//    vient ensuite) : une ligne `away_summary` de lui-même au retour de la personne, la sortie de la commande
//    locale à la demande (« /recap »).
// Lecture hors de la boucle (asynchrone, par tranches) et gardée en mémoire : le transcript n'est relu qu'à partir de
// l'octet déjà lu, un sous-agent seulement quand son fichier a changé. Format non documenté de Claude Code : une
// ligne illisible est ignorée, jamais fatale.
import { open, readdir, readFile, stat } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathKey } from './files.ts';
import { requestCopyAt } from './util.ts';
import { HOOK_NEEDLE, hooksView, newHooks, scanHooks, type HookScan, type HooksView } from './session-hooks.ts';
import { CONTEXT_MIN, contextView, newContext, scanContext, type ContextScan, type ContextView } from './session-context.ts';
import { DIAG_NEEDLE, diagnosticsView, newDiagnostics, scanDiagnostics, type DiagScan, type DiagnosticsView } from './session-diagnostics.ts';
import { DENIAL_NEEDLE, denialsView, newDenials, scanDenials, type DenialScan, type DenialsView } from './session-denials.ts';
import { RATE, foldChunk, modelRate, newUseFold, type UseFold } from './consumption.ts';
import type { ModelCost } from './modules.ts';
import { FlowReader, type AgentFlow, type FlowRun } from './session-workflows.ts';
import { TOTALS_MIN, compactionsView, newTotals, scanTotals, type CompactionsView, type CostState, type TotalScan } from './session-totals.ts';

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
  /** Son dernier appel d'outil (« Read src/app.ts »), tant que sa fin n'est pas notée : ce qu'il fait en ce moment. */
  doing: string | null;
  /** L'appel `Agent` de la session qui l'a lancé (`toolUseId` du .meta.json) : la page le retrouve dans le fil. */
  toolUseId: string | null;
  /** Ses trois derniers appels d'outils, du plus ancien au plus récent, comme le terminal les montre sous l'appel. */
  steps: string[];
  /** Les fichiers que ses outils ont écrits, du plus récent au plus ancien (MAX_AGENT_FILES au plus). */
  files: FileOut[];
  filesHidden: number;
  /** Sa part des tokens de la session (elle et tous ses sous-agents), pondérés comme la vue Consommation (sorte de
   *  token, coût relatif du modèle) : de 0 à 1 ; null tant que rien n'est compté. */
  share: number | null;
  /** L'exécution d'un workflow qui l'a lancé (session-workflows.ts) : sa fin vient alors du journal de l'exécution, et
   *  sa consigne courte est le libellé que le script lui donne. Absent pour un sous-agent lancé par la session. */
  flow?: AgentFlow;
}
/** Fichiers écrits listés par sous-agent. */
export const MAX_AGENT_FILES = 30;
/** Poids d'un relevé de tokens (consumption.ts) : chaque sorte de token à son tarif relatif (RATE), fois le coût
 *  relatif du modèle (`ui.models`). PURE. */
export function useWeight(f: UseFold, models: readonly ModelCost[]): number {
  let w = 0;
  for (const [key, u] of f.cells) {
    const model = key.slice(key.lastIndexOf('|') + 1), rate = modelRate(models, model);
    for (let i = 0; i < 5; i++) w += u[i]! * RATE[i]! * rate;
  }
  return w;
}
/** Fichier écrit par un outil de la session. */
export interface FileOut {
  path: string;
  /** Créé par la session (Write sur un fichier absent) ; faux : fichier existant modifié. */
  created: boolean;
  /** Nombre d'écritures (Write et Edit réussis). */
  edits: number;
  /** Dernière écriture. */
  at: number | null;
}
/** Fichier cité par un message de Claude. `path` : le fichier trouvé dans les dossiers de la session. */
export interface CitedFile { name: string; path: string | null; at: number | null }
/** Pull request créée par la session. */
export interface PrOut { number: number; url: string; at: number | null }
export interface Indicators {
  workedMs: number; turns: number; longestMs: number; agents: AgentRun[]; agentsHidden: number;
  /** Les plus récents d'abord ; `filesHidden` plus anciens non listés. */
  files: FileOut[]; filesHidden: number;
  /** Les plus récentes d'abord (date de création, sinon numéro). */
  prs: PrOut[];
  /** Candidats du plus récent au plus ancien (`path` null) ; /api/indicators ne rend que ceux qui existent. */
  cited: CitedFile[];
  /** Résumés écrits par Claude Code, du plus récent au plus ancien ; `recapsHidden` plus anciens non listés. */
  recaps: Recap[]; recapsHidden: number;
  /** Hooks de la session (session-hooks.ts) : temps cumulé, erreurs ; absent quand elle n'en a exécuté aucun. */
  hooks?: HooksView;
  /** Compactions du contexte et dernier relevé de coût écrit par Claude Code (session-totals.ts) : absents quand le
   *  transcript n'en porte pas. */
  compactions?: CompactionsView; cost?: CostState;
  /** Outils refusés à la session (session-denials.ts) : absent quand rien ne lui a été refusé. */
  denials?: DenialsView;
  /** Fichiers d'instructions chargés et sessions dont celle-ci est issue (session-context.ts) : absent quand le
   *  transcript ne dit ni l'un ni l'autre. */
  context?: ContextView;
  /** Erreurs et avertissements que le serveur de langage a signalés à la session (session-diagnostics.ts) : absent
   *  sans signalement. */
  diagnostics?: DiagnosticsView;
  /** Workflows lancés par la session (session-workflows.ts), du plus ancien au plus récent ; `flowsHidden` plus anciens
   *  non listés. Absents quand elle n'en a lancé aucun. Leurs agents sont dans `agents`, marqués `flow`. */
  flows?: FlowRun[]; flowsHidden?: number;
}
/** Résumé de la session écrit par Claude Code (ligne `away_summary`). */
export interface Recap { text: string; at: number | null }

const NEEDLE = Buffer.from('"subtype":"turn_duration","durationMs":');
const CHUNK = 4 * 1024 * 1024;
const MAX_AGENT_FILE = 64 * 1024 * 1024;
export const MAX_AGENTS = 200;
/** Fichiers listés par /api/indicators ; au-delà, les plus anciens sont seulement comptés. */
export const MAX_FILES = 100;
const MAX_KEPT = 2000;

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

export interface OutScan { offset: number; files: Map<string, FileOut>; prs: Map<string, PrOut> }
export const newOuts = (): OutScan => ({ offset: 0, files: new Map(), prs: new Map() });
const RESULT = Buffer.from('"toolUseResult":{'), GITOP = Buffer.from('"gitOperation":{');
const FILE_RESULT = /^"toolUseResult":\{(?:"type":"(create|update)",)?"filePath":"((?:[^"\\]|\\.)*)"(,"oldString":)?/;
const PR_RESULT = /"pr":\{"number":(\d+),"url":"(https?:\/\/[^"\\\s]+)","action":"created"/;
/** Même fichier, quelle que soit la casse d'un chemin Windows. */
const fileKey = (p: string): string => /^[A-Za-z]:[\\/]/.test(p) ? p.toLowerCase() : p;
function addFile(acc: OutScan, f: FileOut): void {
  const k = fileKey(f.path), old = acc.files.get(k);
  acc.files.delete(k);                                     // le plus récent en dernier
  acc.files.set(k, old ? { path: f.path, created: old.created || f.created, edits: old.edits + f.edits, at: Math.max(old.at ?? 0, f.at ?? 0) || null } : f);
  if (acc.files.size > MAX_KEPT) acc.files.delete(acc.files.keys().next().value!);
}
function addPr(acc: OutScan, p: PrOut): void { if (!acc.prs.has(p.url) && acc.prs.size < 200) acc.prs.set(p.url, p); }
/** Relève dans `buf` (lu à l'octet `base`) les fichiers écrits et les pull requests créées, d'après le résultat des
 *  outils, et renvoie l'octet d'où reprendre. Une ligne pas encore finie est relue à la tranche suivante ; `whole` :
 *  `buf` est le fichier entier, sa dernière ligne compte même sans retour à la ligne. Le même texte cité dans un
 *  message (guillemets échappés) ne compte pas. PURE. */
export function scanOutputs(buf: Buffer, base: number, acc: OutScan, whole = false): number {
  let i = 0;
  for (;;) {
    const at = buf.indexOf(RESULT, i);
    if (at < 0) break;
    const start = buf.lastIndexOf(10, at) + 1;              // début de la ligne : son heure précède le résultat
    let end = buf.indexOf(10, at);
    if (end < 0) {
      if (!whole && buf.length < CHUNK) return base + Math.max(i, start);   // ligne pas finie : relue en entier
      end = buf.length;                                     // ligne plus longue qu'une tranche : prise telle quelle
    }
    const head = buf.toString('utf8', at, Math.min(end, at + 4096));
    const lead = buf.toString('utf8', Math.max(start, at - 400), at), tI = lead.lastIndexOf('"timestamp":"');
    const time = when(tI >= 0 ? /"timestamp":"([^"]+)"/.exec(lead.slice(tI, tI + 80))?.[1] : undefined);
    const m = FILE_RESULT.exec(head);
    if (m && (m[1] || m[3])) {
      let path: unknown = null;
      try { path = JSON.parse(`"${m[2]}"`); } catch { /* chemin illisible */ }
      if (typeof path === 'string' && path && path.length <= 1024) addFile(acc, { path, created: m[1] === 'create', edits: 1, at: time });
    } else if (!m) {
      const g = buf.indexOf(GITOP, at);
      const pr = g >= 0 && g < end ? PR_RESULT.exec(buf.toString('utf8', g, Math.min(end, g + 2000))) : null;
      if (pr) addPr(acc, { number: Number(pr[1]), url: pr[2]!, at: time });
    }
    i = Math.min(buf.length, end + 1);
  }
  return base + (whole ? buf.length : Math.max(i, buf.lastIndexOf(10) + 1));
}
/** Le texte d'un `code` peut-il être un nom de fichier ? Même règle que `fileRef` de la page : une extension, pas
 *  d'URL, pas d'espace hors d'un chemin absolu, aucun caractère de code. PURE. */
export function fileRef(raw: string): boolean {
  const s = raw.trim();
  if (s.length < 3 || s.length > 300 || /^[a-z][a-z0-9+.-]*:\/\//i.test(s) || /[\u0000-\u001f"<>|?*…()\[\]{}=,;$%@!`'^]/.test(s)) return false;
  if (/^[\\/]{2}/.test(s) || /\s/.test(s) && !/^[A-Za-z]:[\\/]/.test(s) || /^-/.test(s)) return false;
  return /(?:^|[\\/])[^\\/]*[^\s\\/.]\.[A-Za-z][A-Za-z0-9]{0,7}$/.test(s);
}
/** Noms de fichiers cités entre accents graves par un message, hors blocs de code, sans doublon. PURE. */
export function citedNames(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.replace(/```[\s\S]*?(?:```|$)/g, ' ').matchAll(/`([^`\n]{3,300})`/g)) { const n = m[1]!.trim(); if (fileRef(n)) out.add(n); }
  return [...out];
}
export interface CitedScan { offset: number; cited: Map<string, CitedFile> }
export const newCited = (): CitedScan => ({ offset: 0, cited: new Map() });
/** Candidats rendus par le lecteur ; le serveur vérifie les plus récents seulement. */
export const MAX_CITED = 300;
const TEXT = Buffer.from('{"type":"text","text":"');
/** Relève dans `buf` les noms de fichiers cités par les messages de Claude (les blocs de texte des lignes
 *  « assistant »), le plus récent en dernier, et renvoie l'octet d'où reprendre. Mêmes règles de reprise que
 *  scanOutputs. PURE. */
export function scanCited(buf: Buffer, base: number, acc: CitedScan, whole = false): number {
  let i = 0;
  for (;;) {
    const at = buf.indexOf(TEXT, i);
    if (at < 0) break;
    const start = buf.lastIndexOf(10, at) + 1;
    let end = buf.indexOf(10, at);
    if (end < 0) {
      if (!whole && buf.length < CHUNK) return base + Math.max(i, start);   // ligne pas finie : relue en entier
      end = buf.length;
    }
    const lead = buf.toString('latin1', start, Math.min(at, start + 800));   // le rôle précède le texte
    if (requestCopyAt(buf, start) || !lead.includes('"role":"assistant"') && !lead.includes('"type":"assistant"')) { i = Math.min(buf.length, end + 1); continue; }
    const from = at + TEXT.length;
    let j = from;
    while (j < end && buf[j] !== 34) j += buf[j] === 92 ? 2 : 1;
    if (j < end && j - from <= 400_000) {
      let text: unknown = null;
      try { text = JSON.parse(`"${buf.toString('utf8', from, j)}"`); } catch { /* texte illisible */ }
      const names = typeof text === 'string' && text.includes('`') ? citedNames(text) : [];
      if (names.length) {
        // L'heure du message : à la fin de sa ligne, sinon avant le message.
        const tail = buf.toString('latin1', Math.max(j, end - 1500), end), tI = tail.lastIndexOf('"timestamp":"');
        const stamp = tI >= 0 ? tail.slice(tI, tI + 80) : lead.slice(Math.max(0, lead.lastIndexOf('"timestamp":"')));
        const time = when(/"timestamp":"([^"]+)"/.exec(stamp)?.[1]);
        for (const name of names) {
          const k = fileKey(name);
          acc.cited.delete(k); acc.cited.set(k, { name, path: null, at: time });
          if (acc.cited.size > MAX_KEPT) acc.cited.delete(acc.cited.keys().next().value!);
        }
      }
    }
    i = Math.min(buf.length, Math.max(j, at) + 1);
  }
  return base + (whole ? buf.length : Math.max(i, buf.lastIndexOf(10) + 1));
}
export interface RecapScan { offset: number; recaps: Recap[]; dropped: number }
export const newRecaps = (): RecapScan => ({ offset: 0, recaps: [], dropped: 0 });
/** Résumés listés par /api/indicators ; au-delà, les plus anciens sont seulement comptés. */
export const MAX_RECAPS = 20;
const RECAP = Buffer.from('"subtype":"away_summary","content":"');
// Un résumé demandé (« /recap ») est écrit comme la sortie d'une commande locale, pas comme une ligne `away_summary`.
const RECAP_CMD = Buffer.from('"subtype":"local_command","content":"<local-command-stdout>');
const RECAP_RUN = '"commandRun":{"command":"recap"';
/** Ce que Claude Code ajoute à ses premiers résumés, et qui ne dit rien de la session. */
const RECAP_HINT = /\s*\(turn off recaps in \/config\)\s*$/;
/** Relève dans `buf` (lu à l'octet `base`) les résumés de la session, le plus récent en dernier, et renvoie l'octet
 *  d'où reprendre. Mêmes règles de reprise que scanOutputs ; le même texte cité dans un message (guillemets
 *  échappés) ne compte pas. PURE. */
export function scanRecaps(buf: Buffer, base: number, acc: RecapScan, whole = false): number {
  let i = 0, a = -2, b = -2;
  for (;;) {
    // Les deux formes, dans l'ordre du fichier ; chacune n'est recherchée que quand la précédente est dépassée.
    if (a !== -1 && a < i) a = buf.indexOf(RECAP, i);
    if (b !== -1 && b < i) b = buf.indexOf(RECAP_CMD, i);
    const cmd = b >= 0 && (a < 0 || b < a), at = cmd ? b : a;
    if (at < 0) break;
    const start = buf.lastIndexOf(10, at) + 1;
    let end = buf.indexOf(10, at);
    if (end < 0) {
      if (!whole && buf.length < CHUNK) return base + Math.max(i, start);   // ligne pas finie : relue en entier
      end = buf.length;
    }
    const from = at + (cmd ? RECAP_CMD : RECAP).length;
    let j = from;
    while (j < end && buf[j] !== 34) j += buf[j] === 92 ? 2 : 1;
    // Une sortie de commande n'est un résumé que si la commande est « /recap ».
    if (j < end && j - from <= 40_000 && (!cmd || buf.toString('latin1', j, Math.min(end, j + 2000)).includes(RECAP_RUN))) {
      let text: unknown = null;
      try { text = JSON.parse(`"${buf.toString('utf8', from, j)}"`); } catch { /* texte illisible */ }
      const t = typeof text === 'string' ? (cmd ? text.replace(/<\/local-command-stdout>\s*$/, '') : text).replace(RECAP_HINT, '').trim() : '';
      if (t) {
        // L'heure du résumé : après son texte, sinon avant.
        const tail = /"timestamp":"([^"]+)"/.exec(buf.toString('latin1', j, Math.min(end, j + 400)));
        const lead = tail ? null : buf.toString('latin1', Math.max(start, at - 400), at), lI = lead ? lead.lastIndexOf('"timestamp":"') : -1;
        acc.recaps.push({ text: t.slice(0, 4000), at: when(tail ? tail[1] : lI >= 0 ? /"timestamp":"([^"]+)"/.exec(lead!.slice(lI, lI + 80))?.[1] : undefined) });
        if (acc.recaps.length > MAX_RECAPS) { acc.recaps.shift(); acc.dropped++; }
      }
    }
    i = Math.min(buf.length, end + 1);
  }
  return base + (whole ? buf.length : Math.max(i, buf.lastIndexOf(10) + 1));
}

/** Fichiers cités à montrer : parmi les candidats (du plus récent au plus ancien), ceux que `resolve` trouve, sans
 *  ceux que la session a écrits (déjà listés) ni deux noms du même fichier. PURE. */
export function resolveCited(cands: CitedFile[], written: FileOut[], resolve: (name: string) => string | null, max = MAX_FILES): CitedFile[] {
  const seen = new Set(written.map((f) => fileKey(f.path))), out: CitedFile[] = [];
  for (const c of cands) {
    if (out.length >= max) break;
    const path = resolve(c.name), k = path ? fileKey(path) : '';
    if (!path || seen.has(k)) continue;
    seen.add(k); out.push({ name: c.name, path, at: c.at });
  }
  return out;
}

/** Les relevés réunis (session et sous-agents) : fichiers et pull requests du plus récent au plus ancien. PURE. */
export function mergeOutputs(scans: Array<Pick<OutScan, 'files' | 'prs'>>, max = MAX_FILES): { files: FileOut[]; filesHidden: number; prs: PrOut[] } {
  const all = newOuts();
  for (const s of scans) { for (const f of s.files.values()) addFile(all, f); for (const p of s.prs.values()) addPr(all, p); }
  const files = [...all.files.values()].sort((a, b) => (b.at ?? 0) - (a.at ?? 0) || a.path.localeCompare(b.path));
  return { files: files.slice(0, max), filesHidden: Math.max(0, files.length - max), prs: [...all.prs.values()].sort((a, b) => (b.at ?? 0) - (a.at ?? 0) || b.number - a.number || a.url.localeCompare(b.url)) };
}

const num = (s: string, key: string): number => { const m = new RegExp(`"${key}":(\\d+)`).exec(s); return m ? Number(m[1]) : 0; };
const when = (s: string | undefined): number | null => { const t = s ? Date.parse(s) : NaN; return Number.isFinite(t) ? t : null; };
const str = (v: unknown, max: number): string | null => typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;

const DOING_KEYS = ['description', 'command', 'file_path', 'pattern', 'path', 'url', 'query', 'skill', 'prompt'];
/** Un appel d'outil en une ligne courte : le nom de l'outil et ce qu'il vise (un fichier par ses deux derniers
 *  segments). null sans nom. PURE. */
function toolText(b: Record<string, unknown>): string | null {
  const name = str(b.name, 60);
  if (!name) return null;
  const input = b.input && typeof b.input === 'object' ? b.input as Record<string, unknown> : {};
  for (const k of DOING_KEYS) {
    const v = str(input[k], 4000);
    if (!v) continue;
    const one = k === 'file_path' || k === 'path' ? v.split(/[\\/]/).filter(Boolean).slice(-2).join('/') : v.split(/\r?\n/)[0]!.trim();
    return `${name} ${one.length > 100 ? one.slice(0, 100) + '…' : one}`;
  }
  return name;
}
/** Les `n` derniers appels d'outils d'un transcript, du plus ancien au plus récent, chacun en une ligne courte
 *  (toolText). Un message écrit en plusieurs lignes (un bloc par ligne) ne compte qu'une fois par appel ; le même texte
 *  cité dans un message (guillemets échappés) ne compte pas, une ligne illisible non plus. PURE. */
export function lastTools(text: string, n: number): string[] {
  const out: string[] = [], seen = new Set<string>();
  let at = text.length;
  for (let lines = 0; out.length < n && lines < 40 && at >= 0; lines++) {
    const i = text.lastIndexOf('"type":"tool_use"', at);
    if (i < 0) break;
    const start = text.lastIndexOf('\n', i) + 1, nl = text.indexOf('\n', i), end = nl < 0 ? text.length : nl;
    at = start - 1;
    if (end - start > 2_000_000) continue;
    try {
      const j = JSON.parse(text.slice(start, end)) as { message?: { content?: unknown } };
      const blocks = Array.isArray(j.message?.content) ? j.message.content as Array<Record<string, unknown>> : [];
      for (const b of blocks.filter((x) => x && typeof x === 'object' && x.type === 'tool_use').reverse()) {
        const id = typeof b.id === 'string' ? b.id : null;
        if (id && seen.has(id)) continue;
        if (id) seen.add(id);
        const t = toolText(b);
        if (t && out.length < n) out.unshift(t);
      }
    } catch { /* ligne coupée */ }
  }
  return out;
}
/** Le dernier appel d'outil d'un transcript (lastTools), ou null. PURE. */
export function lastTool(text: string): string | null {
  return lastTools(text, 1)[0] ?? null;
}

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
  const finished = m.finished === true;
  return {
    id, type: str(m.agentType, 80), description: str(m.description, 200), model,
    background: m.requestShape === 'background', finished, doing: finished ? null : lastTool(text),
    toolUseId: str(m.toolUseId, 100), steps: lastTools(text, 3), files: [], filesHidden: 0, share: null,
    depth: typeof m.spawnDepth === 'number' && m.spawnDepth >= 1 && m.spawnDepth <= 9 ? Math.floor(m.spawnDepth) : 1,
    startedAt: when(first?.[1]), lastAt: when(last?.[1]), tools: tools.size, tokens: tokens || null,
  };
}

interface TurnCache extends TurnScan { path: string }
interface OutCache extends OutScan { path: string }
interface CitedCache extends CitedScan { path: string }
interface RecapCache extends RecapScan { path: string }
interface HookCache extends HookScan { path: string }
interface TotalCache extends TotalScan { path: string }
interface DenialCache extends DenialScan { path: string }
interface DiagCache extends DiagScan { path: string }
interface ContextCache extends ContextScan { path: string; statAt: number; mtimes: Map<string, number | null> }
interface AgentCache { sig: string; run: AgentRun; outs: OutScan; use: UseFold }
interface UseCache { path: string; offset: number; fold: UseFold }

/** Lecteur gardé par le serveur : une entrée par session demandée, les plus anciennes oubliées. */
export class IndicatorReader {
  /** `models` : le coût relatif de chaque modèle (`ui.models`), relu à chaque lecture (la configuration se recharge). */
  readonly models: () => readonly ModelCost[];
  constructor(models: () => readonly ModelCost[] = () => []) { this.models = models; }
  #turns = new Map<string, TurnCache>();
  #uses = new Map<string, UseCache>();
  #agents = new Map<string, AgentCache>();
  readonly #flows = new FlowReader();
  #outs = new Map<string, OutCache>();
  #cited = new Map<string, CitedCache>();
  #recaps = new Map<string, RecapCache>();
  #hooks = new Map<string, HookCache>();
  #totals = new Map<string, TotalCache>();
  #denials = new Map<string, DenialCache>();
  #contexts = new Map<string, ContextCache>();
  #diags = new Map<string, DiagCache>();
  #known = new Map<string, Set<string>>();
  /** Tous les fichiers écrits par la session et ses sous-agents, d'après sa dernière lecture (sans le plafond de la page). */
  #written = new Map<string, FileOut[]>();

  /** Chemins absolus (pathKey) que la session `id` a écrits ou cités, d'après sa dernière lecture ; vide avant elle.
   *  files.ts sert ces fichiers même hors des dossiers de la session. */
  known(id: string): ReadonlySet<string> { return this.#known.get(id) ?? new Set(); }
  /** Les mêmes chemins, à jour : le transcript est d'abord lu (seule sa suite, s'il l'a déjà été). La page demande un
   *  fichier cité dès qu'elle dessine le message, souvent avant d'avoir lu les indicateurs de la session. */
  async knownNow(id: string, transcript: string): Promise<ReadonlySet<string>> {
    try { await this.read(id, transcript); } catch { /* transcript illisible : ce qui était connu le reste */ }
    return this.known(id);
  }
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

  /** Tous les fichiers que la session et ses sous-agents ont écrits, du plus récent au plus ancien, sans plafond
   *  (lieux de la relecture, review-places.ts). Passe par `read` : une seule lecture du transcript à la fois. */
  async written(id: string, transcript: string): Promise<FileOut[]> {
    await this.read(id, transcript);
    return this.#written.get(id) ?? [];
  }

  async #read(id: string, transcript: string): Promise<Indicators> {
    const t = await this.#turnsOf(id, transcript);
    const o = await this.#outsOf(id, transcript);
    const cited = [...(await this.#citedOf(id, transcript)).cited.values()].reverse().slice(0, MAX_CITED);
    const rc = await this.#recapsOf(id, transcript);
    const hooks = hooksView(await this.#hooksOf(id, transcript));
    const tot = await this.#totalsOf(id, transcript), compactions = compactionsView(tot);
    const denials = denialsView(await this.#denialsOf(id, transcript));
    const context = await this.#contextOf(id, transcript);
    const { agents, hidden, outs, uses, flows, flowsHidden } = await this.#agentsOf(transcript.replace(/\.jsonl$/i, ''));
    // Part de chaque sous-agent : son poids sur celui de la session entière (elle, plus tous ses sous-agents).
    const models = this.models(), weights = new Map([...uses].map(([k, u]) => [k, useWeight(u, models)] as const));
    let total = useWeight(await this.#useOf(id, transcript), models);
    for (const w of weights.values()) total += w;
    // Posée sur le sous-agent gardé en cache (un sous-agent inchangé reste le même objet) : recalculée à chaque lecture.
    for (const a of agents) a.share = total > 0 ? Math.round((weights.get(a.id) ?? 0) / total * 10000) / 10000 : null;
    const whole = mergeOutputs([o, ...outs], Infinity);
    const merged = { ...whole, files: whole.files.slice(0, MAX_FILES), filesHidden: Math.max(0, whole.files.length - MAX_FILES) };
    this.#written.delete(id); this.#written.set(id, whole.files);
    // Un fichier que la session (ou un de ses sous-agents) a écrit après son signalement est peut-être corrigé.
    const wKey = (p: string): string => /^[A-Za-z]:[\\/]/.test(p) ? p.toLowerCase() : p, edited = new Map(whole.files.map((f) => [wKey(f.path), f.at] as const));
    const diagnostics = diagnosticsView(await this.#diagsOf(id, transcript), (p) => edited.get(wKey(p)) ?? null);
    for (const k of [...this.#written.keys()].slice(0, Math.max(0, this.#written.size - 300))) this.#written.delete(k);
    const known = new Set<string>();
    for (const p of [...merged.files.map((x) => x.path), ...cited.map((c) => c.name)]) if (isAbsolute(p) || /^[A-Za-z]:[\\/]/.test(p)) known.add(pathKey(p));
    this.#known.delete(id); this.#known.set(id, known);
    for (const k of [...this.#known.keys()].slice(0, Math.max(0, this.#known.size - 300))) this.#known.delete(k);
    return { workedMs: t.workedMs, turns: t.turns, longestMs: t.longestMs, agents, agentsHidden: hidden, ...merged, cited, recaps: rc.recaps.slice().reverse(), recapsHidden: rc.dropped, ...(hooks ? { hooks } : {}), ...(compactions ? { compactions } : {}), ...(tot.cost ? { cost: tot.cost } : {}), ...(denials ? { denials } : {}), ...(context ? { context } : {}), ...(diagnostics ? { diagnostics } : {}), ...(flows.length ? { flows, flowsHidden } : {}) };
  }

  async #turnsOf(id: string, path: string): Promise<TurnScan> {
    let c = this.#turns.get(id);
    let size = 0;
    try { size = (await stat(path)).size; } catch { return c ?? { offset: 0, workedMs: 0, turns: 0, longestMs: 0 }; }
    if (!c || c.path !== path || size < c.offset) c = { path, offset: 0, workedMs: 0, turns: 0, longestMs: 0 };
    this.#turns.delete(id); this.#turns.set(id, c);       // la plus récente en dernier
    for (const k of [...this.#turns.keys()].slice(0, Math.max(0, this.#turns.size - 300))) this.#turns.delete(k);
    if (size - c.offset <= NEEDLE.length) return c;
    const acc = c;
    await this.#scan(path, size, acc, (buf, base) => scanTurns(buf, base, acc));
    return c;
  }

  async #outsOf(id: string, path: string): Promise<OutScan> {
    let c = this.#outs.get(id);
    let size = 0;
    try { size = (await stat(path)).size; } catch { return c ?? newOuts(); }
    if (!c || c.path !== path || size < c.offset) c = { path, ...newOuts() };
    this.#outs.delete(id); this.#outs.set(id, c);
    for (const k of [...this.#outs.keys()].slice(0, Math.max(0, this.#outs.size - 300))) this.#outs.delete(k);
    if (size - c.offset <= RESULT.length) return c;
    const acc = c;
    await this.#scan(path, size, acc, (buf, base) => scanOutputs(buf, base, acc));
    return c;
  }

  async #citedOf(id: string, path: string): Promise<CitedScan> {
    let c = this.#cited.get(id);
    let size = 0;
    try { size = (await stat(path)).size; } catch { return c ?? newCited(); }
    if (!c || c.path !== path || size < c.offset) c = { path, ...newCited() };
    this.#cited.delete(id); this.#cited.set(id, c);
    for (const k of [...this.#cited.keys()].slice(0, Math.max(0, this.#cited.size - 300))) this.#cited.delete(k);
    if (size - c.offset <= TEXT.length) return c;
    const acc = c;
    await this.#scan(path, size, acc, (buf, base) => scanCited(buf, base, acc));
    return c;
  }

  async #recapsOf(id: string, path: string): Promise<RecapScan> {
    let c = this.#recaps.get(id);
    let size = 0;
    try { size = (await stat(path)).size; } catch { return c ?? newRecaps(); }
    if (!c || c.path !== path || size < c.offset) c = { path, ...newRecaps() };
    this.#recaps.delete(id); this.#recaps.set(id, c);
    for (const k of [...this.#recaps.keys()].slice(0, Math.max(0, this.#recaps.size - 300))) this.#recaps.delete(k);
    if (size - c.offset <= RECAP.length) return c;
    const acc = c;
    await this.#scan(path, size, acc, (buf, base) => scanRecaps(buf, base, acc));
    return c;
  }

  async #hooksOf(id: string, path: string): Promise<HookScan> {
    let c = this.#hooks.get(id);
    let size = 0;
    try { size = (await stat(path)).size; } catch { return c ?? newHooks(); }
    if (!c || c.path !== path || size < c.offset) c = { path, ...newHooks() };
    this.#hooks.delete(id); this.#hooks.set(id, c);
    for (const k of [...this.#hooks.keys()].slice(0, Math.max(0, this.#hooks.size - 300))) this.#hooks.delete(k);
    if (size - c.offset <= HOOK_NEEDLE.length) return c;
    const acc = c;
    await this.#scan(path, size, acc, (buf, base) => scanHooks(buf, base, acc));
    return c;
  }

  async #diagsOf(id: string, path: string): Promise<DiagScan> {
    let c = this.#diags.get(id);
    let size = 0;
    try { size = (await stat(path)).size; } catch { return c ?? newDiagnostics(); }
    if (!c || c.path !== path || size < c.offset) c = { path, ...newDiagnostics() };
    this.#diags.delete(id); this.#diags.set(id, c);
    for (const k of [...this.#diags.keys()].slice(0, Math.max(0, this.#diags.size - 300))) this.#diags.delete(k);
    if (size - c.offset <= DIAG_NEEDLE.length) return c;
    const acc = c;
    await this.#scan(path, size, acc, (buf, base) => scanDiagnostics(buf, base, acc));
    return c;
  }

  /** Instructions chargées et filiation. La date sur disque de chaque fichier est relue au plus toutes les 30 s, ou
   *  quand la liste change : c'est elle qui dit qu'un fichier a changé depuis son chargement. */
  async #contextOf(id: string, path: string): Promise<ContextView | null> {
    let c = this.#contexts.get(id);
    let size = 0;
    try { size = (await stat(path)).size; } catch { return c ? contextView(c, (p) => c!.mtimes.get(p)) : null; }
    if (!c || c.path !== path || size < c.offset) c = { path, ...newContext(), statAt: 0, mtimes: new Map() };
    this.#contexts.delete(id); this.#contexts.set(id, c);
    for (const k of [...this.#contexts.keys()].slice(0, Math.max(0, this.#contexts.size - 300))) this.#contexts.delete(k);
    const before = c.files.size, acc = c;
    if (size - c.offset > CONTEXT_MIN) await this.#scan(path, size, acc, (buf, base) => scanContext(buf, base, acc));
    const now = Date.now();
    if (c.files.size && (c.files.size !== before || now - c.statAt >= 30_000)) {
      c.statAt = now;
      const shown = (contextView(c, () => undefined)?.files ?? []).map((f) => f.path), mtimes = new Map<string, number | null>();
      await Promise.all(shown.map(async (p) => { try { mtimes.set(p, (await stat(p)).mtimeMs); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') mtimes.set(p, null); } }));
      c.mtimes = mtimes;
    }
    return contextView(c, (p) => c!.mtimes.get(p));
  }

  async #denialsOf(id: string, path: string): Promise<DenialScan> {
    let c = this.#denials.get(id);
    let size = 0;
    try { size = (await stat(path)).size; } catch { return c ?? newDenials(); }
    if (!c || c.path !== path || size < c.offset) c = { path, ...newDenials() };
    this.#denials.delete(id); this.#denials.set(id, c);
    for (const k of [...this.#denials.keys()].slice(0, Math.max(0, this.#denials.size - 300))) this.#denials.delete(k);
    if (size - c.offset <= DENIAL_NEEDLE.length) return c;
    const acc = c;
    await this.#scan(path, size, acc, (buf, base) => scanDenials(buf, base, acc));
    return c;
  }

  async #totalsOf(id: string, path: string): Promise<TotalScan> {
    let c = this.#totals.get(id);
    let size = 0;
    try { size = (await stat(path)).size; } catch { return c ?? newTotals(); }
    if (!c || c.path !== path || size < c.offset) c = { path, ...newTotals() };
    this.#totals.delete(id); this.#totals.set(id, c);
    for (const k of [...this.#totals.keys()].slice(0, Math.max(0, this.#totals.size - 300))) this.#totals.delete(k);
    if (size - c.offset <= TOTALS_MIN) return c;
    const acc = c;
    await this.#scan(path, size, acc, (buf, base) => scanTotals(buf, base, acc));
    return c;
  }

  /** Lit `path` par tranches depuis `c.offset` ; `scan` rend l'octet d'où reprendre. */
  async #scan(path: string, size: number, c: { offset: number }, scan: (buf: Buffer, base: number) => number): Promise<void> {
    const fd = await open(path, 'r');
    try {
      const buf = Buffer.allocUnsafe(Math.min(CHUNK, size - c.offset));
      while (c.offset < size) {
        const { bytesRead } = await fd.read(buf, 0, Math.min(buf.length, size - c.offset), c.offset);
        if (bytesRead <= 0) break;
        const next = scan(buf.subarray(0, bytesRead), c.offset);
        if (next <= c.offset) break;                        // rien de neuf à cet endroit : repris à la prochaine demande
        c.offset = next;
        if (bytesRead < buf.length) break;
      }
    } finally { await fd.close(); }
  }

  /** Les tokens de la session elle-même (sans ses sous-agents), relevés depuis l'octet déjà lu. */
  async #useOf(id: string, path: string): Promise<UseFold> {
    let c = this.#uses.get(id);
    let size = 0;
    try { size = (await stat(path)).size; } catch { return c?.fold ?? newUseFold(); }
    if (!c || c.path !== path || size < c.offset) c = { path, offset: 0, fold: newUseFold() };
    this.#uses.delete(id); this.#uses.set(id, c);
    for (const k of [...this.#uses.keys()].slice(0, Math.max(0, this.#uses.size - 300))) this.#uses.delete(k);
    if (size <= c.offset) return c.fold;
    const acc = c;
    await this.#scan(path, size, acc, (buf, base) => { const end = buf.lastIndexOf(10) + 1; if (end > 0) foldChunk(acc.fold, buf, end); return base + end; });
    return c.fold;
  }

  /** Les sous-agents de la session : ceux qu'elle a lancés (`subagents/`), puis ceux de ses workflows (un dossier par
   *  exécution, session-workflows.ts), marqués `flow` et tenus pour finis quand le journal de l'exécution le dit. */
  async #agentsOf(dir: string): Promise<{ agents: AgentRun[]; hidden: number; outs: OutScan[]; uses: Map<string, UseFold>; flows: FlowRun[]; flowsHidden: number }> {
    const out: AgentRun[] = [], outs: OutScan[] = [], uses = new Map<string, UseFold>();
    await this.#agentFiles(join(dir, 'subagents'), out, outs, uses);
    const { flows, hidden: flowsHidden } = await this.#flows.read(dir);
    for (const f of flows) {
      if (!f.agentsDir) continue;
      const mine: AgentRun[] = [];
      await this.#agentFiles(f.agentsDir, mine, outs, uses);
      for (const a of mine) {
        const j = f.journal?.agents.get(a.id), finished = f.run.status === 'completed' || !!f.journal?.done.has(a.id);
        // Une copie : le sous-agent gardé en cache ne porte pas ce que le journal dit de lui, qui change sans que son fichier change.
        out.push({ ...a, description: a.description ?? j?.label ?? null, finished, doing: finished ? null : a.doing,
          flow: { run: f.run.id, phase: j?.phase ?? null, ended: f.run.ended } });
        if (a.startedAt && (!f.run.startedAt || a.startedAt < f.run.startedAt)) f.run.startedAt = a.startedAt;
        if (!f.run.ended && a.lastAt && (!f.run.lastAt || a.lastAt > f.run.lastAt)) f.run.lastAt = a.lastAt;
      }
    }
    for (const k of [...this.#agents.keys()].slice(0, Math.max(0, this.#agents.size - 3000))) this.#agents.delete(k);
    out.sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0) || a.id.localeCompare(b.id));
    const hidden = Math.max(0, out.length - MAX_AGENTS);
    return { agents: hidden ? out.slice(hidden) : out, hidden, outs, uses, flows: flows.map((f) => f.run), flowsHidden };
  }

  /** Lit les sous-agents du dossier `sub` (un `agent-<id>.jsonl` chacun) dans `out`, `outs` et `uses` ; un fichier
   *  inchangé n'est pas relu. */
  async #agentFiles(sub: string, out: AgentRun[], outs: OutScan[], uses: Map<string, UseFold>): Promise<void> {
    let names: string[];
    try { names = await readdir(sub); } catch { return; }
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
      if (known && known.sig === sig) { out.push(known.run); outs.push(known.outs); uses.set(known.run.id, known.use); continue; }
      try {
        let meta: unknown = null;
        try { meta = JSON.parse(await readFile(metaFile, 'utf8')); } catch { /* absent ou en cours d'écriture */ }
        const raw = await readFile(file), run = agentRun(m[1]!, raw.toString('utf8'), meta), o = newOuts(), use = newUseFold();
        scanOutputs(raw, 0, o, true);
        const end = raw.lastIndexOf(10) + 1; if (end > 0) foldChunk(use, raw, end);
        const files = [...o.files.values()].sort((a, b) => (b.at ?? 0) - (a.at ?? 0) || a.path.localeCompare(b.path));
        run.files = files.slice(0, MAX_AGENT_FILES); run.filesHidden = Math.max(0, files.length - MAX_AGENT_FILES);
        this.#agents.delete(file); this.#agents.set(file, { sig, run, outs: o, use });
        out.push(run); outs.push(o); uses.set(run.id, use);
      } catch { /* fichier retiré entre-temps */ }
    }
  }
}
