// Nouveautés de Claude Code : les notes de version que Claude Code garde lui-même sur le poste
// (`~/.claude/cache/changelog.md`, réécrit à chaque mise à jour), servies à la page pour un intervalle de versions —
// celles que les sessions ouvertes n'ont pas encore, en général. Lecture seule : le fichier n'est jamais écrit, et son
// format n'est pas documenté (« ## <version> » puis des puces « - ») : ce qui ne se lit pas est ignoré, jamais deviné.
// Chaque puce porte, quand elle touche à ce que Sessions Desk lit ou pilote, le thème qui la rend intéressante pour lui
// (sdTheme) : une piste à regarder, pas une décision.
import { readFile, stat } from 'node:fs/promises';
import { readJson, setContentAtomic } from './util.ts';

export interface ChangelogVersion { version: string; items: string[] }
export interface ChangelogItem { text: string; theme: string | null }
export interface ChangelogView { at: number; from: string | null; to: string | null; versions: { version: string; items: ChangelogItem[] }[]; more: number }

const VERSION = /^\d+(?:\.\d+){1,3}$/;
/** Au plus autant de versions servies, et de puces par version : la page n'en montre pas plus. */
export const MAX_VERSIONS = 120, MAX_ITEMS = 400, MAX_TEXT = 600;

/** « 2.1.332 » comparées partie par partie : -1, 0, 1 (même règle que verCmp de la page). */
export function cmpVersion(a: string, b: string): number {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const m = x[i] ?? 0, n = y[i] ?? 0; if (m !== n) return m < n ? -1 : 1; }
  return 0;
}

/** Le texte du fichier → ses versions, dans l'ordre du fichier. Une puce qui court sur plusieurs lignes est recollée. */
export function parseChangelog(text: string): ChangelogVersion[] {
  const out: ChangelogVersion[] = []; let cur: ChangelogVersion | null = null;
  for (const raw of text.replace(/^﻿/, '').split(/\r?\n/)) {
    const h = /^##\s+v?(\S+)\s*$/.exec(raw);
    if (h) { cur = VERSION.test(h[1]!) ? { version: h[1]!, items: [] } : null; if (cur) out.push(cur); continue; }
    if (!cur) continue;
    const b = /^[-*]\s+(.*\S)\s*$/.exec(raw);
    if (b) cur.items.push(b[1]!);
    else if (/^\s+\S/.test(raw) && cur.items.length) cur.items[cur.items.length - 1] += ' ' + raw.trim();
  }
  return out;
}

// Ce que Sessions Desk lit ou pilote dans Claude Code. Seules les nouveautés et les changements comptent (une puce
// « Fixed … » corrige ce qui existait déjà, une « Improved … » le rend plus rapide ou plus sûr) ; premier thème qui correspond, du plus précis au plus général. Le nom
// est un identifiant : la page le traduit (ccThemeLabel).
const THEMES: [string, RegExp][] = [
  ['hooks', /\bhooks? (?:event|input|output)|\b(?:Stop|SessionStart|SessionEnd|UserPromptSubmit|Notification|Interrupt|PreToolUse|PostToolUse|SubagentStop)\b hook|`(?:Stop|SessionStart|SessionEnd|Interrupt|Notification)`/],
  ['session-files', /~\/\.claude\/sessions|session (?:file|metadata)|\bsessionId\b|session ID/i],
  ['transcript', /\btranscripts?\b|\.jsonl\b/i],
  ['resume', /--resume\b|--continue\b|\/resume\b/],
  ['background', /background (?:jobs?|tasks?|commands?|agents?|subagents?)\b|run_in_background/i],
  ['plugins', /\/reload-plugins|plugin (?:update|reload)|plugins? (?:are|is) (?:reloaded|updated)/i],
  ['quota', /\/usage\b|\brate limits?\b|\bclaude auth\b|\/login\b/],
  ['update', /auto-?updat|\bclaude update\b|last-update-result/i],
  ['permissions', /permission mode|bypassPermissions|acceptEdits|\bdontAsk\b/],
  ['remote-control', /Remote Control/],
  ['statusline', /status ?line/i],
  ['print', /`claude -p`|--print\b|stream-json|--output-format/],
  ['windows', /\bWindows Terminal\b|\bConPTY\b|\bconhost\b/],
];
export function sdTheme(item: string): string | null {
  if (!/^(?:Added|Changed|Removed|Deprecated|Renamed|\w+: (?:Added|Changed|Removed))\b/.test(item)) return null;
  for (const [name, re] of THEMES) if (re.test(item)) return name;
  return null;
}

/** Les versions de l'intervalle ]from, to] (bornes absentes : ouvertes), de la plus récente à la plus ancienne, bornées ;
 *  `n` : au plus autant de versions, les plus récentes ; `more` : les versions de l'intervalle laissées de côté. */
export function changelogView(all: ChangelogVersion[], from: string | null, to: string | null, at: number, n = MAX_VERSIONS): ChangelogView {
  const max = Math.max(1, Math.min(MAX_VERSIONS, Math.floor(n) || MAX_VERSIONS));
  const f = from && VERSION.test(from) ? from : null, t = to && VERSION.test(to) ? to : null;
  const pick = all.filter((v) => (!f || cmpVersion(v.version, f) > 0) && (!t || cmpVersion(v.version, t) <= 0))
    .sort((a, b) => cmpVersion(b.version, a.version));
  return {
    at, from: f, to: t, more: Math.max(0, pick.length - max),
    versions: pick.slice(0, max).map((v) => ({ version: v.version, items: v.items.slice(0, MAX_ITEMS).map((x) => { const text = x.slice(0, MAX_TEXT); return { text, theme: sdTheme(text) }; }) })),
  };
}

/** Le fichier relu seulement quand il a changé (date et taille). Absent ou illisible : null. */
export class ChangelogReader {
  #stamp = ''; #at = 0; #all: ChangelogVersion[] = [];
  readonly file: string;
  constructor(file: string) { this.file = file; }
  /** Toutes les versions du fichier ; aucune s'il est absent ou illisible. */
  async all(): Promise<ChangelogVersion[]> { return await this.#load() ? this.#all : []; }
  async view(from: string | null, to: string | null, n?: number): Promise<ChangelogView | null> {
    return await this.#load() ? changelogView(this.#all, from, to, this.#at, n) : null;
  }
  async #load(): Promise<boolean> {
    let st;
    try { st = await stat(this.file); } catch { return false; }
    const stamp = `${st.mtimeMs}.${st.size}`;
    if (stamp !== this.#stamp) {
      try { this.#all = parseChangelog(await readFile(this.file, 'utf8')); } catch { return false; }
      this.#stamp = stamp; this.#at = Math.round(st.mtimeMs);
    }
    return true;
  }
}

/** Ce qu'une nouvelle version installée apporte à Sessions Desk : les versions de ]from, to], leurs nouveautés et, parmi
 *  elles, les pistes (sdTheme). null : les notes ne portent pas encore `to` (Claude Code les réécrit après s'être mis à
 *  jour), à relire plus tard. Pure. */
export function newsBetween(all: ChangelogVersion[], from: string, to: string): { versions: number; items: number; leads: ChangelogItem[] } | null {
  if (!all.some((v) => v.version === to)) return null;
  const view = changelogView(all, from, to, 0), items = view.versions.flatMap((v) => v.items);
  return { versions: view.versions.length, items: items.length, leads: items.filter((i) => i.theme) };
}

const NEWS_CHECK_MS = 5 * 60_000;
/** Veille des nouveautés : la version annoncée en dernier, gardée dans `file` ; une version plus récente installée est
 *  annoncée une fois, et seulement si ses notes portent au moins une piste. */
export class ClaudeNews {
  readonly #reader: ChangelogReader;
  readonly #file: string;
  readonly #say: (to: string, leads: ChangelogItem[], items: number) => void;
  #at = 0; #running = false;
  constructor(reader: ChangelogReader, file: string, say: (to: string, leads: ChangelogItem[], items: number) => void) { this.#reader = reader; this.#file = file; this.#say = say; }

  /** Appelée par la boucle d'état : rien entre deux cadences, ne lève jamais, n'attend rien. */
  maybeRun(now: number, installed: string | null): Promise<void> | null {
    if (this.#running || !installed || !VERSION.test(installed) || (this.#at && now - this.#at < NEWS_CHECK_MS)) return null;
    this.#at = now; this.#running = true;
    return this.#pass(installed).catch(() => { /* relu à la passe suivante */ }).finally(() => { this.#running = false; });
  }
  async #pass(to: string): Promise<void> {
    const j = readJson(this.#file) as { version?: unknown } | null, from = typeof j?.version === 'string' && VERSION.test(j.version) ? j.version : null;
    const keep = (): void => setContentAtomic(this.#file, JSON.stringify({ version: to }));
    if (!from) { keep(); return; }                          // premier passage : point de départ, rien à annoncer
    if (cmpVersion(to, from) <= 0) return;
    const news = newsBetween(await this.#reader.all(), from, to);
    if (!news) return;
    keep();                                                 // avant l'annonce : jamais deux fois la même
    if (news.leads.length) this.#say(to, news.leads, news.items);
  }
}
