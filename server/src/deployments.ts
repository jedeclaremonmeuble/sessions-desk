// MODULE « deployments » — où en est le déploiement d'une application : ce que chaque composant porte en production,
// les commits de la branche principale qui n'y sont pas encore, et ceux qui viennent d'y arriver. Le serveur
// n'interroge ni dépôt ni hébergeur : il lit un relevé JSON qu'un collecteur du poste tient à jour (un script
// planifié, un orchestrateur…), déclaré dans la configuration : "modules": { "deployments": { "file": "…" } }.
//
// CONTRAT du relevé (les heures : secondes epoch, ou date ISO) :
//   { "at": 1795454755, "label": "MonAppli", "repo": "https://github.com/moi/appli", "error": null,
//     "main": { "sha": "49fc299b3f", "committedAt": 1795453394 },
//     "components": [ { "name": "api", "sha": "49fc299b3f", "rolledOut": true, "pending": 0, "pendingSince": null, "deployedAt": 1795453900 } ],
//     "pending": [ { "sha": "0a1b2c3d4e", "title": "fix: … (#123)", "pr": 123, "at": 1795453000, "components": ["api"] } ] }
// - at         : heure du relevé ; sans elle, le fichier n'est pas un relevé ;
// - repo       : dépôt dont viennent les numéros de PR (absent : la page prend `ui.prUrl`) ;
// - error      : la lecture de la production a échoué — ce qui suit est le dernier état connu, rien n'est conclu ;
// - components : commit porté, `rolledOut` (bascule terminée), nombre de commits en attente et date du plus ancien
//                (`pending` null : le collecteur ne sait pas) ; `deployedAt` (facultatif) : depuis quand ce commit
//                tourne — sans lui, le serveur retient l'heure du relevé où il a vu le commit changer (`observe`) ;
// - pending    : les commits de la branche principale qu'au moins un composant ne porte pas encore (200 au plus),
//                `components` = ceux qui l'attendent, `pr` = sa PR (à défaut, le « (#123) » en fin de titre).
//                Clé absente : ni liste d'attente, ni historique, ni pastille sur les sessions.
// Le bloc `prod` du fichier `versions.json` d'un lanceur a cette forme : il est lu tel quel (`master` vaut `main`).
//
// HISTORIQUE. Le collecteur ne dit que l'état du moment ; c'est ce serveur qui retient ce qui ARRIVE en production :
// un commit qui quitte `pending` est « en cours de bascule » tant qu'un composant n'a pas fini la sienne, puis
// « déployé », daté du relevé qui l'a montré (`advance`, pure). Gardé dans le dossier d'état, 14 jours, 100 au plus.
// Un relevé en erreur, sans liste, ou dont un composant est d'état inconnu (`pending` null : ses commits manquent
// peut-être à la liste) ne fait rien avancer : une lecture ratée ou partielle ne déclare rien déployé.
import type { Dashboard } from './state.ts';
import { nowMs, psString, readJson, setContentAtomic } from './util.ts';
import { T } from './i18n.ts';
import type { ProdSeen } from './point-prod.ts';

type Obj = Record<string, unknown>;

const MAX_COMPONENTS = 40;
const MAX_PENDING = 200;
const MAX_RECENT = 100;
const KEEP_MS = 14 * 24 * 3600e3;

export interface Component { name: string; sha: string; rolledOut: boolean; pending: number | null; pendingSince: number | null; deployedAt: number | null }
/** Commit vu sur un composant, et depuis quel relevé. `sure` faux : il y était déjà au premier relevé (« au moins »). */
export interface Seen { sha: string; at: number; sure: boolean }
export interface Commit { sha: string; title: string; pr: number | null; at: number | null; components: string[] }
export interface Deployed extends Commit { deployedAt: number }
export interface Reading {
  at: number; label: string; repo: string; error: string | null;
  main: { sha: string; committedAt: number | null } | null;
  components: Component[];
  /** null : le collecteur ne publie pas la liste. */
  pending: Commit[] | null;
}
/** Ce que le serveur retient d'un relevé à l'autre. */
export interface Kept { at: number; pending: Commit[]; rolling: Commit[]; recent: Deployed[]; seen?: Record<string, Seen> }

const obj = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : null);
const text = (v: unknown, max: number): string => psString(v).replace(/[\r\n]+/g, ' ').trim().slice(0, max);
const count = (v: unknown): number | null => { const n = Number(v); return v != null && v !== '' && Number.isInteger(n) && n >= 0 ? n : null; };
/** Une heure du relevé → ms : nombre = secondes epoch, chaîne = date ISO ; null si elle manque ou ne se lit pas. */
export function when(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? Math.round(v * 1000) : null;
  if (typeof v !== 'string' || !v.trim()) return null;
  const t = Date.parse(v); return Number.isFinite(t) && t > 0 ? t : null;
}
const SHA = /^[0-9a-f]{7,40}$/i;
const REPO = /^https:\/\/[\w.-]+\/[\w.-]+\/[\w.-]+$/;

function commitOf(v: unknown): Commit | null {
  const c = obj(v); if (!c) return null;
  const sha = text(c.sha, 40).toLowerCase(); if (!SHA.test(sha)) return null;
  const title = text(c.title, 200);
  const n = count(c.pr), inTitle = /\(#(\d{1,9})\)$/.exec(title);
  return { sha, title, pr: n && n > 0 ? n : inTitle ? Number(inTitle[1]) : null, at: when(c.at),
    components: Array.isArray(c.components) ? c.components.map((x) => text(x, 80)).filter(Boolean).slice(0, MAX_COMPONENTS) : [] };
}

/** Le contenu du fichier → relevé ; null s'il manque, n'est pas daté ou n'a pas la forme attendue. Pure. */
export function readDeployments(raw: unknown): Reading | null {
  const r = obj(raw); if (!r) return null;
  const p = obj(r.prod) ?? r;                       // forme « lanceur » : tout est sous `prod`
  const at = when(p.at) ?? when(r.at); if (at == null) return null;
  if (!Array.isArray(p.components) && !Array.isArray(p.pending) && !Array.isArray(r.pending)) return null;
  const components: Component[] = [];
  for (const x of Array.isArray(p.components) ? p.components.slice(0, MAX_COMPONENTS) : []) {
    const c = obj(x); const name = c ? text(c.name, 80) : ''; if (!c || !name) continue;
    const pending = count(c.pending);
    components.push({ name, sha: text(c.sha, 40), rolledOut: c.rolledOut === true, pending, pendingSince: pending ? when(c.pendingSince) : null, deployedAt: when(c.deployedAt) });
  }
  const list = Array.isArray(p.pending) ? p.pending : Array.isArray(r.pending) ? r.pending : null;
  let pending: Commit[] | null = null;
  if (list) {
    pending = []; const seen = new Set<string>();
    for (const x of list.slice(0, MAX_PENDING)) { const c = commitOf(x); if (c && !seen.has(c.sha)) { seen.add(c.sha); pending.push(c); } }
  }
  const m = obj(r.main) ?? obj(r.master) ?? obj(p.main);
  const repo = text(p.repo ?? r.repo, 200).replace(/\/+$/, '');
  const err = p.error ?? r.error;
  return { at, label: text(p.label ?? r.label, 40), repo: REPO.test(repo) ? repo : '', error: err ? text(err, 300) || 'erreur' : null,
    main: m && text(m.sha, 40) ? { sha: text(m.sha, 40), committedAt: when(m.committedAt) } : null, components, pending };
}

/**
 * Ce qui a changé d'un relevé au suivant. Pure.
 * - premier relevé (`prev` null) : rien n'« arrive », la liste d'attente est seulement retenue ;
 * - relevé en erreur, sans liste, avec un composant d'état inconnu, ou pas plus récent que le dernier vu : rien ne bouge ;
 * - un commit qui n'attend plus : déployé si tous les composants ont fini leur bascule, sinon « en cours de bascule »
 *   jusqu'au relevé qui les montre tous à jour. Un commit qui revient en attente y retourne.
 */
export function advance(prev: Kept | null, r: Reading, now: number): { kept: Kept; arrived: Deployed[] } {
  if (r.error || !r.pending) return { kept: prev ?? { at: 0, pending: [], rolling: [], recent: [] }, arrived: [] };
  if (!prev) return { kept: { at: r.at, pending: r.pending, rolling: [], recent: [] }, arrived: [] };
  if (r.at <= prev.at || r.components.some((c) => c.pending === null)) return { kept: prev, arrived: [] };
  const cur = new Set(r.pending.map((c) => c.sha));
  const gone = [...prev.pending, ...prev.rolling].filter((c, i, a) => !cur.has(c.sha) && a.findIndex((x) => x.sha === c.sha) === i);
  const settled = r.components.every((c) => c.rolledOut);
  const arrived: Deployed[] = settled ? gone.map((c) => ({ ...c, components: [], deployedAt: r.at })) : [];
  const live = new Set(arrived.map((c) => c.sha));
  const recent = [...arrived, ...prev.recent.filter((c) => !live.has(c.sha) && !cur.has(c.sha))]
    .filter((c) => now - c.deployedAt < KEEP_MS).slice(0, MAX_RECENT);
  return { kept: { at: r.at, pending: r.pending, rolling: settled ? [] : gone, recent }, arrived };
}

/**
 * Depuis quand chaque composant porte son commit, d'après les relevés vus. Pure ; rend `prev` lui-même si rien ne change.
 * - commit inchangé : la date retenue reste ; commit qui change : l'heure de ce relevé ;
 * - composant jamais vu : l'heure de ce relevé, « au moins » (`sure` faux) — le commit y tournait déjà ;
 * - relevé en erreur : rien ne bouge. Un composant sorti du relevé est oublié.
 */
export function observe(prev: Record<string, Seen> | null, r: Reading): Record<string, Seen> | null {
  if (r.error) return prev;
  const next: Record<string, Seen> = {}; let same = !!prev;
  for (const c of r.components) {
    if (!c.sha) continue;
    const p = prev?.[c.name];
    if (p && p.sha === c.sha) next[c.name] = p; else { next[c.name] = { sha: c.sha, at: r.at, sure: !!p }; same = false; }
  }
  if (same && Object.keys(prev!).length === Object.keys(next).length) return prev;
  return next;
}

function seenOf(raw: unknown): Record<string, Seen> | undefined {
  const o = obj(raw); if (!o) return undefined;
  const out: Record<string, Seen> = {};
  for (const [name, v] of Object.entries(o).slice(0, MAX_COMPONENTS)) {
    const s = obj(v); if (s && typeof s.sha === 'string' && typeof s.at === 'number') out[name] = { sha: s.sha, at: s.at, sure: s.sure === true };
  }
  return out;
}

function keptOf(raw: unknown): Kept | null {
  const k = obj(raw); if (!k || typeof k.at !== 'number') return null;
  const commits = (v: unknown): Commit[] => (Array.isArray(v) ? v.map((x) => { const c = commitOf(x); const o = obj(x); return c ? { ...c, at: typeof o?.at === 'number' ? o.at : null } : null; }).filter((c): c is Commit => !!c) : []);
  const recent: Deployed[] = [];
  for (const x of Array.isArray(k.recent) ? k.recent : []) { const c = commits([x])[0]; const d = obj(x)?.deployedAt; if (c && typeof d === 'number') recent.push({ ...c, deployedAt: d }); }
  const seen = seenOf(k.seen);
  return { at: k.at, pending: commits(k.pending), rolling: commits(k.rolling), recent, ...(seen ? { seen } : {}) };
}

/** Adresse de la PR d'un commit : celle du dépôt du relevé, à défaut le préfixe `ui.prUrl` du poste. */
export const prUrlOf = (repo: string, prBase: string, pr: number | null): string | null =>
  (pr == null ? null : repo ? `${repo}/pull/${pr}` : prBase ? prBase + pr : null);

export class Deployments {
  readonly d: Dashboard;
  readonly file: string | null;
  #kept: Kept | null = null;
  #loaded = false;
  #arrived: Deployed[] = [];
  #reading: Reading | null = null;

  constructor(d: Dashboard) { this.d = d; this.file = d.cfg.modules.deployments?.file ?? null; }
  get enabled(): boolean { return !!this.file; }
  get stateFile(): string { return this.d.sf(`sessions-dashboard-deployments${this.d.cfg.suffix}.json`); }

  /** Relit le relevé et fait avancer l'historique ; ce qui vient d'arriver attend `alerts`. */
  refresh(now = nowMs()): Reading | null {
    if (!this.file) return null;
    if (!this.#loaded) { this.#loaded = true; this.#kept = keptOf(readJson(this.stateFile)); }
    const r = this.#reading = readDeployments(readJson(this.file));
    if (!r) return null;
    const step = advance(this.#kept, r, now);
    const was = this.#kept?.seen ?? null, seen = observe(was, r);
    if (step.kept !== this.#kept || seen !== was) {
      this.#kept = seen ? { ...step.kept, seen } : step.kept;
      try { setContentAtomic(this.stateFile, JSON.stringify(this.#kept), `${this.stateFile}.${process.pid}.tmp`); } catch { /* relu et réécrit au relevé suivant */ }
    }
    if (step.arrived.length) this.#arrived.push(...step.arrived);
    return r;
  }

  /** Où en est cette pull request par rapport à la production (point-prod.ts), d'après le dernier relevé lu — relu
   *  seulement s'il ne l'a jamais été : la boucle de surveillance le relit déjà. null : module éteint, relevé absent,
   *  en erreur ou sans liste d'attente, ou pull request d'un autre dépôt que celui du relevé. */
  stageOf(url: string): ProdSeen | null {
    const r = this.#reading ?? this.refresh(), k = this.#kept;
    if (!r || !k || r.error || r.pending === null) return null;
    const m = /^(.+)\/pull\/(\d+)$/.exec(url); if (!m) return null;
    const repo = r.repo || this.d.cfg.ui.prUrl.replace(/\/pull\/?$/, '');
    if (!repo || m[1]!.toLowerCase() !== repo.toLowerCase()) return null;
    const n = Number(m[2]);
    if (r.pending.some((c) => c.pr === n)) return { stage: 'pending', at: r.at };
    if (k.rolling.some((c) => c.pr === n)) return { stage: 'rolling', at: r.at };
    const d = k.recent.find((c) => c.pr === n); if (d) return { stage: 'deployed', at: d.deployedAt };
    return { stage: 'absent', at: r.at, sure: r.components.every((c) => c.pending !== null) };
  }

  /** Ce que la page reçoit (GET /api/deployments). */
  view(now = nowMs()): Obj {
    const r = this.refresh(now); const k = this.#kept;
    if (!r) return { present: false, now };
    const listed = r.pending !== null;
    return { present: true, now, at: r.at, label: r.label, repo: r.repo, error: r.error, main: r.main, listed,
      // Depuis quand chaque composant porte son commit : la date du collecteur, à défaut celle que ce serveur a observée.
      components: r.components.map((c) => { const s = k?.seen?.[c.name]; const o = s && s.sha === c.sha ? s : null;
        return { ...c, since: c.deployedAt ?? o?.at ?? null, sinceSure: c.deployedAt != null || !!o?.sure }; }),
      pending: listed ? (r.error && k ? k.pending : r.pending) : [], rolling: listed && k ? k.rolling : [],
      recent: listed && k ? k.recent.filter((c) => now - c.deployedAt < KEEP_MS) : [] };
  }

  /** Commits arrivés en production depuis le dernier appel dont la PR est celle d'une session ouverte : une
   *  notification chacun, une seule fois (boucle de surveillance du serveur principal). Aucune session ouverte sur
   *  la PR : `closed` donne la dernière session FERMÉE qui la portait (pid 0 : le clic ouvre la page sur elle) — une
   *  session dont la PR est mergée est justement celle qui se ferme avant la mise en production. */
  alerts(sessions: { sessionId: string; pid: unknown; prUrl?: unknown; title?: unknown; name?: unknown }[], now = nowMs(),
      closed?: (prUrl: string, open: ReadonlySet<string>) => { sessionId: string; title: string } | null): { session: { sessionId: string; pid: number }; title: string; text: string }[] {
    const r = this.refresh(now); const arrived = this.#arrived; this.#arrived = [];
    if (!r || !arrived.length) return [];
    const out: { session: { sessionId: string; pid: number }; title: string; text: string }[] = [];
    for (const c of arrived) {
      const url = prUrlOf(r.repo, this.d.cfg.ui.prUrl, c.pr); if (!url) continue;
      const title = `🚀 PR #${c.pr} ${T('en production', 'in production')}${r.label ? ` (${r.label})` : ''}`;
      const mine = sessions.filter((s) => s.prUrl === url);
      for (const s of mine) out.push({ session: { sessionId: s.sessionId, pid: Number(s.pid) }, title, text: `${psString(s.title ?? s.name)} — ${c.title || c.sha}` });
      if (mine.length || !closed) continue;
      const was = closed(url, new Set(sessions.map((s) => s.sessionId)));
      if (was) out.push({ session: { sessionId: was.sessionId, pid: 0 }, title, text: `${was.title} ${T('(session fermée)', '(closed session)')} — ${c.title || c.sha}` });
    }
    return out;
  }
}
