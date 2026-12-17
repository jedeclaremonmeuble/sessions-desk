// MODULE « datadog » — suivre les postes sur un tableau de bord Datadog, à la place de la liste de la vue « Postes ».
//
// Deux moitiés, chacune facultative :
//   - ENVOYER (`apiKeyFile`) : le serveur principal de CHAQUE poste envoie ses propres mesures (sessions par état,
//     signes vitaux, quota) à l'API de Datadog, page ouverte ou non. Pas d'agent à installer. Un poste ne parle jamais
//     pour un autre ; les courbes les distinguent par l'étiquette `machine` — pas par `host`, qui ferait naître un hôte
//     dans l'inventaire Datadog ;
//   - MONTRER (`dashboard`) : l'adresse du tableau, et de quoi l'intégrer dans la page. Avec `credentialFile`, l'adresse
//     de l'iframe est signée ici à chaque ouverture (« secure embed » de Datadog) : le secret ne va jamais à la page.
//
// Ce qui part est une liste FERMÉE de nombres (METRICS) : ni titre, ni texte, ni dossier, ni adresse de compte. Les clés
// sont dans des fichiers que la configuration nomme, jamais dans config.json ; aucune n'est écrite dans un message.
// La définition du tableau (`dashboard.definition`) se pousse par une commande du poste (scripts/datadog.ts), jamais
// par le serveur.
import { createHmac, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { hostname } from 'node:os';
import { asksFirm, asksText } from './asks-judge.ts';
import { T } from './i18n.ts';
import { owedDismissed } from './owed-off.ts';
import type { PageMemory } from './page-memory.ts';
import { stripBom } from './util.ts';

export interface DatadogDashboard {
  /** Adresse du tableau dans Datadog (« Ouvrir dans Datadog ») ; '' : inconnue. */
  url: string;
  /** Adresse d'intégration, donnée par le partage du tableau ; '' : pas d'affichage dans la page. */
  embedUrl: string;
  /** Fichier du secret qui signe `embedUrl` ; '' : adresse servie telle quelle (partage par liste de domaines). */
  credentialFile: string;
  /** Définition du tableau : l'objet lui-même, ou le chemin d'un fichier JSON ; null : celle livrée avec l'outil. Un chemin
   *  mal écrit est gardé tel quel : la commande échoue en le nommant, au lieu de pousser une autre définition. */
  definition: Record<string, unknown> | string | null;
}
export interface DatadogModule {
  site: string;
  /** Fichier de la clé d'API ; '' : ce poste n'envoie rien. */
  apiKeyFile: string;
  /** Fichier de la clé d'application, pour la commande qui pousse le tableau. */
  appKeyFile: string;
  everySeconds: number;
  prefix: string;
  /** Nom de ce poste dans l'étiquette `machine` ; '' : son nom sur le tailnet, sinon celui du système. */
  machine: string;
  tags: string[];
  /** Mesures à envoyer ; vide : toutes. */
  metrics: string[];
  dashboard: DatadogDashboard | null;
}

/** Tout ce que le module sait envoyer, sans le préfixe. */
export const METRICS = ['up', 'sessions', 'sessions.owed', 'sessions.heavy_context', 'teams.oldest_wait_days', 'claude.memory_gb', 'claude.processes',
  'vitals.commit_free_gb', 'vitals.disk_free_gb', 'vitals.ram_free_gb', 'vitals.ram_total_gb', 'vitals.ram_used_pct', 'vitals.cpu_pct',
  'server.memory_mb', 'server.lag_ms', 'quota.week_pct', 'quota.projected_pct', 'quota.five_hour_pct', 'quota.model_pct'] as const;
/** États comptés par `sessions` : chacun part toujours, à zéro s'il le faut (une courbe qui s'arrête ne dit pas zéro). */
export const STATES = ['waiting', 'ask', 'done', 'teams', 'busy', 'shell', 'idle'] as const;

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
// Les clés partent vers cet hôte : seulement les domaines de Datadog.
const SITE = /^(?:[a-z0-9]+\.)?(?:datadoghq\.com|datadoghq\.eu|ddog-gov\.com)$/;
const ddUrl = (v: unknown): string => {
  if (typeof v !== 'string' || v.length > 2000) return '';
  try { const u = new URL(v.trim()); return u.protocol === 'https:' && !u.username && !u.port && /(?:^|\.)(?:datadoghq\.com|datadoghq\.eu|ddog-gov\.com)$/.test(u.hostname) ? u.href : ''; } catch { return ''; }
};
/** Valeur d'étiquette : minuscules, ce que Datadog garde tel quel. PURE. */
export const tagValue = (s: string): string => s.toLowerCase().replace(/[^a-z0-9_./-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 100);

/** Réglage `modules.datadog`. `path` : développe un chemin de la configuration ('' s'il n'est pas absolu). null : module
 *  éteint — ni clé d'API, ni tableau à montrer. PURE. */
export function parseDatadog(raw: unknown, path: (v: unknown) => string): DatadogModule | null {
  const o = obj(raw); if (!o) return null;
  const site = o.site === undefined ? 'datadoghq.com' : typeof o.site === 'string' ? o.site.trim().toLowerCase() : '';
  if (!SITE.test(site)) return null;
  const d = obj(o.dashboard);
  const dashboard = d ? { url: ddUrl(d.url), embedUrl: ddUrl(d.embedUrl), credentialFile: path(d.credentialFile), definition: obj(d.definition) ?? (typeof d.definition === 'string' ? path(d.definition) || d.definition : null) } : null;
  const apiKeyFile = path(o.apiKeyFile);
  if (!apiKeyFile && !dashboard) return null;
  const every = num(o.everySeconds);
  const strings = (v: unknown, ok: (s: string) => boolean): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && ok(x)))].slice(0, 20) : []);
  return { site, apiKeyFile, appKeyFile: path(o.appKeyFile), everySeconds: every === null ? 60 : Math.min(Math.max(Math.round(every), 15), 3600),
    prefix: typeof o.prefix === 'string' && /^[a-z][a-z0-9_]{0,39}$/.test(o.prefix) ? o.prefix : 'sessions_desk',
    machine: typeof o.machine === 'string' ? tagValue(o.machine) : '',
    tags: strings(o.tags, (s) => /^[a-z][a-z0-9_./-]*:[a-z0-9_./-]{1,100}$/.test(s)),
    metrics: strings(o.metrics, (s) => (METRICS as readonly string[]).includes(s)), dashboard };
}

/** Ce que le module lit de l'état du serveur. */
export interface Sample { now?: number; memory?: PageMemory; context?: { warn: number; alert: number }; teams?: unknown; snoozed?: Record<string, { until: number }>; sessions?: unknown; quota?: unknown; vitals?: unknown; version?: string | null; claude?: string | null; accounts?: { account: string; name: string }[] }
export interface Point { name: string; value: number; tags: string[] }

/** Son dernier message te demande quelque chose, au texte ou selon le juge (`asksOf` de la page). */
const asking = (r: Record<string, unknown>): boolean => asksText(typeof r.reply === 'string' ? r.reply : '') || obj(r.askVerdict)?.v === true;

/** État compté pour une session ; `ask` : « attend ta décision », comme la page (`stateOf`, `owesYou`) — tour fini pas encore vu dont
 *  la fin demande quelque chose, au texte ou selon le juge, ou déjà vu dont la demande est ferme (`asksFirm`) et pas écartée (`off`). Pas une session remise à plus tard, ni arrêtée par une
 *  erreur de l'API : elle garde son état d'avant. `teams` : au repos, relue ou non, avec une attente ouverte chez quelqu'un
 *  (`teamsHeld` de la page) ; un message préparé mais pas envoyé (`pendingSend`) la laisse où elle est. PURE. */
export function countedState(r: Record<string, unknown>, later = false, waits: unknown = null, off = false): string {
  const st = typeof r.status === 'string' ? r.status.toLowerCase() : '', fresh = st === 'idle' ? !!r.done : st === 'shell' && !r.shellSeen;
  const firm = !off && (st === 'idle' || st === 'shell') && asksFirm(typeof r.reply === 'string' ? r.reply : '', obj(r.askVerdict));
  if ((fresh ? asking(r) : firm) && !later && !(st === 'idle' && r.apiError)) return 'ask';
  if (st === 'idle' && !later && !r.apiError) {
    const open = (Array.isArray(waits) ? waits : []).map(obj).filter((w) => w?.status === 'open');
    if (open.length && !open.some((w) => w!.pendingSend)) return 'teams';
  }
  return st === 'idle' && r.done ? 'done' : st;
}

/** Les mesures d'un relevé. Un nombre absent n'est pas envoyé : jamais un zéro inventé. PURE. */
export function points(s: Sample): Point[] {
  const out: Point[] = [];
  const add = (name: typeof METRICS[number], value: unknown, tags: string[] = []): void => { const v = num(value); if (v !== null) out.push({ name, value: v, tags }); };
  add('up', 1, [...(s.version ? [`version:${tagValue(s.version)}`] : []), ...(s.claude ? [`claude_code:${tagValue(s.claude)}`] : [])]);
  if (Array.isArray(s.sessions)) {
    const waits = obj(obj(s.teams)?.sessions);
    const by = new Map<string, number>(STATES.map((x) => [x, 0])), now = s.now ?? 0;
    const off = owedDismissed(s.memory ?? {}, s.sessions.filter((x) => obj(x)?.sessionId) as { sessionId: string; reply: string | null }[]);
    let owed = 0, warn = 0, alert = 0, oldest = now;
    for (const x of s.sessions) {
      const r = obj(x); if (!r || r.headless) continue;   // un automate sans terminal n'est pas une session à suivre
      const id = String(r.sessionId), later = (s.snoozed?.[id]?.until ?? 0) > now, mine = waits?.[id], k = countedState(r, later, mine, off.has(id));
      const open = (Array.isArray(mine) ? mine : []).map(obj).filter((w) => w?.status === 'open');
      // Réponse que tu dois encore : déjà vue, sans suite, et pas écartée (« rien à répondre ») — la pastille de la page.
      // Une demande ferme est comptée `ask` aussi ; une simple offre laisse la session inactive, et pas devant un brouillon à envoyer.
      const seen = String(r.status).toLowerCase() === 'idle' ? !r.done : !!r.shellSeen;
      if (seen && (k === 'ask' || (k === 'idle' && !later && !open.some((w) => w!.pendingSend) && !r.apiError && asking(r) && !off.has(id)))) owed++;
      const tokens = num(r.tokens) ?? 0;
      if (s.context && tokens >= s.context.alert) alert++; else if (s.context && tokens >= s.context.warn) warn++;
      for (const w of open) if (!w!.pendingSend) oldest = Math.min(oldest, num(w!.firstSentAt) ?? num(w!.sentAt) ?? now);
      if (by.has(k)) by.set(k, by.get(k)! + 1);
    }
    for (const [k, n] of by) add('sessions', n, [`state:${k}`]);
    add('sessions.owed', owed);
    if (s.context) { add('sessions.heavy_context', warn, ['level:warn']); add('sessions.heavy_context', alert, ['level:alert']); }
    if (waits && now) add('teams.oldest_wait_days', Math.round((now - oldest) / 864e4) / 10);
  }
  const v = obj(s.vitals);
  if (v) {
    const ram = obj(v.ram), free = num(ram?.freeGb), total = num(ram?.totalGb), self = obj(v.self);
    add('vitals.commit_free_gb', obj(v.commit)?.freeGb); add('vitals.disk_free_gb', obj(v.disk)?.freeGb);
    add('vitals.ram_free_gb', free); add('vitals.ram_total_gb', total);
    if (free !== null && total) add('vitals.ram_used_pct', Math.round((1 - free / total) * 1000) / 10);
    // Seulement les plus gros processus sont relevés : « claude » absent de la liste, on ne sait pas, on n'envoie rien.
    const claude = (Array.isArray(v.procs) ? v.procs : []).map(obj).find((p) => typeof p?.name === 'string' && p.name.toLowerCase() === 'claude');
    add('claude.memory_gb', claude?.gb); add('claude.processes', claude?.count);
    add('vitals.cpu_pct', v.cpu); add('server.memory_mb', self?.commitMb ?? self?.rssMb); add('server.lag_ms', self?.lagMs);
  }
  for (const x of Array.isArray(s.quota) ? s.quota : []) {
    const q = obj(x); if (!q || !q.active) continue;   // le compte connecté ici : c'est lui que les sessions consomment
    // Le nom court choisi dans `ui.accounts`, sinon le début de l'identifiant : jamais l'adresse du compte.
    const mail = typeof q.alias === 'string' ? q.alias.toLowerCase() : '', name = s.accounts?.find((a) => a.account === mail)?.name;
    const t = [`account:${tagValue(name || (typeof q.uuid === 'string' ? q.uuid.slice(0, 8) : '')) || 'inconnu'}`];
    add('quota.week_pct', q.weeklyPct, t); add('quota.projected_pct', q.weeklyProjectedPct, t); add('quota.five_hour_pct', q.fiveHourPct, t);
    for (const l of Array.isArray(q.limits) ? q.limits : []) { const m = obj(l); if (m && typeof m.model === 'string' && tagValue(m.model)) add('quota.model_pct', m.pct, [...t, `model:${tagValue(m.model)}`]); }
  }
  return out;
}

/** Corps de `POST /api/v2/series` : des jauges (type 3), étiquetées du poste. PURE. */
export function seriesBody(mod: DatadogModule, machine: string, pts: Point[], now: number): { series: { metric: string; type: 3; points: { timestamp: number; value: number }[]; tags: string[] }[] } {
  const timestamp = Math.floor(now / 1000), base = [`machine:${tagValue(machine) || 'poste'}`, ...mod.tags];
  return { series: pts.filter((p) => !mod.metrics.length || mod.metrics.includes(p.name))
    .map((p) => ({ metric: `${mod.prefix}.${p.name}`, type: 3 as const, points: [{ timestamp, value: p.value }], tags: [...base, ...p.tags] })) };
}

/** Adresse d'intégration signée : HMAC-SHA256 de « nonce|secondes », valable une fois, 30 minutes. PURE. */
export function signedEmbed(embedUrl: string, credential: string, now: number, nonce: string): string {
  const ts = String(Math.floor(now / 1000)), u = new URL(embedUrl);
  u.searchParams.set('token', createHmac('sha256', credential).update(`${nonce}|${ts}`).digest('hex'));
  u.searchParams.set('nonce', nonce); u.searchParams.set('ts', ts);
  return u.href;
}

/** Première ligne d'un fichier de clé ; '' : absent, illisible ou vide. */
export async function readKey(file: string): Promise<string> {
  if (!file) return '';
  try { return stripBom(await readFile(file, 'utf8')).split(/\r?\n/)[0]!.trim(); } catch { return ''; }
}

type FetchFn = (url: string, init: RequestInit) => Promise<Response>;
const TIMEOUT_MS = 10_000;

export class Datadog {
  /** Dernier envoi accepté, et raison du dernier échec (null : le dernier envoi est passé). */
  #at = 0; #error: string | null = null;
  #tried = 0; #busy = false;
  readonly #fetch: FetchFn;
  constructor(fetchFn: FetchFn = (u, i) => fetch(u, i)) { this.#fetch = fetchFn; }

  /** Appelée par la boucle d'état : un envoi par période, jamais attendu, jamais doublé, ne lève jamais. */
  maybeSend(mod: DatadogModule, relayName: string, sample: () => Sample, now: number): Promise<void> | null {
    if (!mod.apiKeyFile || this.#busy || now - this.#tried < mod.everySeconds * 1000) return null;
    this.#tried = now; this.#busy = true;
    return this.#send(mod, mod.machine || relayName || hostname(), sample, now).then((e) => { this.#error = e; if (e === null) this.#at = now; })
      .catch((e: unknown) => { this.#error = (e as Error).message; }).finally(() => { this.#busy = false; });
  }
  async #send(mod: DatadogModule, machine: string, sample: () => Sample, now: number): Promise<string | null> {
    const body = seriesBody(mod, machine, points(sample()), now);
    const key = await readKey(mod.apiKeyFile);
    if (!key) return T('clé d’API absente ou illisible (modules.datadog.apiKeyFile)', 'API key missing or unreadable (modules.datadog.apiKeyFile)');
    let r: Response;
    try {
      r = await this.#fetch(`https://api.${mod.site}/api/v2/series`, { method: 'POST', headers: { 'DD-API-KEY': key, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'error' });
    } catch { return T('Datadog injoignable', 'Datadog unreachable'); }
    await r.body?.cancel();
    if (r.ok) return null;
    return r.status === 403 ? T(`clé d’API refusée par ${mod.site} (403)`, `API key refused by ${mod.site} (403)`) : T(`Datadog répond ${r.status}`, `Datadog answers ${r.status}`);
  }

  /** Ce que la page lit dans l'état : jamais un chemin, une clé ni l'adresse d'intégration. */
  view(mod: DatadogModule, sends: boolean): { sending: boolean; at: number; error: string | null; url: string; embed: boolean } {
    const sending = sends && !!mod.apiKeyFile;
    return { sending, at: this.#at, error: sending ? this.#error : null, url: mod.dashboard?.url ?? '', embed: !!mod.dashboard?.embedUrl };
  }
}

/** `GET /api/datadog/embed` : l'adresse à mettre dans l'iframe, signée à l'instant quand un secret est déclaré. */
export async function embedAnswer(mod: DatadogModule, now: number): Promise<{ url: string; signed: boolean } | { error: string }> {
  const d = mod.dashboard;
  if (!d?.embedUrl) return { error: T('aucune adresse d’intégration (modules.datadog.dashboard.embedUrl)', 'no embed address (modules.datadog.dashboard.embedUrl)') };
  if (!d.credentialFile) return { url: d.embedUrl, signed: false };
  const credential = await readKey(d.credentialFile);
  if (!credential) return { error: T('secret d’intégration absent ou illisible (modules.datadog.dashboard.credentialFile)', 'embed credential missing or unreadable (modules.datadog.dashboard.credentialFile)') };
  return { url: signedEmbed(d.embedUrl, credential, now, randomBytes(16).toString('hex')), signed: true };
}
