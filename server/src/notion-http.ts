// MODULE « notion », côté HTTP — ce que le serveur fait pour le module, hors du cœur : ses routes (l'écran des tâches,
// le pointage « Vu », une page confiée à une session ou détachée, la page de suivi d'une session), le résumé publié dans l'état (`notion`), les
// lancements du veilleur (notion-watcher.ts) et ce qui suit une session lors d'une passation. http.ts ne fait que
// l'assembler : il lui donne le dossier d'état du veilleur et de quoi savoir si le module est allumé, et lui passe les
// requêtes de NOTION_ROUTES. Le serveur n'appelle jamais Notion : seul le veilleur a le jeton.

import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { T } from './i18n.ts';
import { askDone, askResume, boardFile, linkPage, markSeen, moveLinks, notionId, readLinks, parseNotionConfig, tasksView, unlinkPage, wantFollowup } from './notion-watcher.ts';
import { agoText, undeliveredCrossed } from './waits.ts';
import type { Hold, WaitAlert, WaitsSource } from './waits.ts';
import { exists, fileStamp, isObjBody, nowMs, pget, psString, psTruthy, readJson } from './util.ts';

/** Les routes du module : refusées par le serveur quand il est éteint (404), servies par `NotionHttp.handle` sinon. */
export const NOTION_ROUTES = new Set(['/api/notion-tasks', '/api/notion-seen', '/api/notion-link', '/api/notion-followup']);

/** Sessions retenues par une attente Notion, d'après le résumé du veilleur : `replied` si une réponse est arrivée et
 *  n'a pas encore été remise, `open` sinon. PURE. */
export function notionHolding(board: unknown): Map<string, Hold> {
  const out = new Map<string, Hold>(), sessions = (board as { sessions?: unknown } | null)?.sessions;
  if (!sessions || typeof sessions !== 'object') return out;
  for (const [id, pages] of Object.entries(sessions as Record<string, unknown>)) {
    const w = (Array.isArray(pages) ? pages : []).map((p) => (p as { waiting?: { status?: unknown } } | null)?.waiting).filter((x) => !!x);
    if (w.length) out.set(id, w.some((x) => x!.status === 'replied') ? 'replied' : 'open');
  }
  return out;
}
/** Attentes Notion restées sans réponse depuis `ALERT_MS` : à notifier une fois chacune (`alerted` s'en souvient). PURE hors `alerted`. */
export const ALERT_MS = 24 * 3_600_000;
export function notionAlertsDue(board: unknown, alerted: Set<string>, st: { now: number; sessions: readonly { sessionId: string; pid: number }[] }): WaitAlert[] {
  const out: WaitAlert[] = [], sessions = (board as { sessions?: unknown } | null)?.sessions;
  if (!sessions || typeof sessions !== 'object') return out;
  for (const [id, pages] of Object.entries(sessions as Record<string, unknown>)) for (const p of Array.isArray(pages) ? pages as { pageId?: unknown; title?: unknown; waiting?: { at?: unknown; status?: unknown } }[] : []) {
    const at = typeof p?.waiting?.at === 'number' ? p.waiting.at : 0, key = `${id}:${String(p?.pageId)}:${at}`;
    if (!at || p.waiting!.status !== 'open' || st.now - at < ALERT_MS || alerted.has(key)) continue;
    const s = st.sessions.find((x) => x.sessionId === id); if (!s) continue;
    alerted.add(key);
    out.push({ session: { sessionId: id, pid: s.pid }, title: T('🔔 Question Notion restée sans réponse', '🔔 Notion question still unanswered'), text: String(p.title ?? ''), who: String(p.title ?? '') });
  }
  return out;
}

/** PAGE CONFIÉE, JAMAIS REMISE : un lien du veilleur sans `deliveredAt` dont la remise échoue (`error`) depuis
 *  `errorSince` — session fermée, dialogue ouvert dans le terminal, console inaccessible, ouverture impossible. Le
 *  veilleur réessaie à chaque passe et la page le montre, mais rien ne le disait. Notifiée quand une échéance est
 *  franchie entre deux passes (`undeliveredCrossed`), pas pour une session au travail : la page lui sera remise à la
 *  fin de son tour. Une notification par session, pour sa page en échec depuis le plus longtemps. PURE. */
export function notionUndeliveredDue(links: unknown, st: Parameters<WaitsSource['alerts']>[0], prev: number): WaitAlert[] {
  const out: WaitAlert[] = [];
  if (!links || typeof links !== 'object' || Array.isArray(links)) return out;
  type L = { sessionId: string; title?: unknown; error: string; errorSince: number };
  const worst = new Map<string, L>();
  for (const v of Object.values(links as Record<string, unknown>)) {
    const l = v as Partial<L> & { deliveredAt?: unknown } | null;
    if (!l || typeof l !== 'object' || l.deliveredAt || typeof l.sessionId !== 'string' || typeof l.error !== 'string' || !l.error || !(Number(l.errorSince) > 0)) continue;
    const cur = worst.get(l.sessionId);
    if (!cur || Number(l.errorSince) < cur.errorSince) worst.set(l.sessionId, l as L);
  }
  for (const [sid, l] of worst) {
    const s = st.sessions.find((x) => x.sessionId === sid);
    if (s && psString(s.status).toLowerCase() === 'busy') continue;
    if (!undeliveredCrossed(l.errorSince, st.now, prev)) continue;
    const page = psString(l.title) || T('(page Notion)', '(Notion page)'), since = agoText(st.now - l.errorSince);
    out.push({ session: { sessionId: s ? sid : null, pid: s ? Number(s.pid) : 0 }, title: T(`📄 Page Notion non remise depuis ${since}`, `📄 Notion page not delivered for ${since}`), text: T(`${page} — raison : ${l.error}. Le veilleur réessaie, mais la session ne l'a pas reçue.`, `${page} — reason: ${l.error}. The watcher keeps trying, but the session has not received it.`), who: page, solo: true });
  }
  return out;
}

/** Ce que le serveur donne au module. */
export interface NotionHttpDeps {
  /** Dossier d'état du veilleur. */
  dir: () => string;
  /** Le module est-il allumé (lu à chaque appel). */
  on: () => boolean;
  /** Dossier ~/.claude du profil (le veilleur installé s'y trouve) et fichier de configuration du poste. */
  claude: string; configFile: string;
  /** Les dossiers proposés pour une nouvelle session (ceux de /api/new). */
  folders: () => Promise<{ path: string }[]>;
  /** Tests : remplace le lancement d'une passe du veilleur. */
  pass?: () => void;
}

export class NotionHttp {
  readonly #c: NotionHttpDeps;
  /** Le résumé gardé, relu quand son fichier change (date et taille). */
  #cache: { k: string; value: unknown } = { k: '', value: null };
  /** Attentes déjà notifiées : mémoire du process. */
  #alerted = new Set<string>();
  constructor(deps: NotionHttpDeps) { this.#c = deps; }
  /** Contrat des attentes (waits.ts) : les sessions qui attendent une réponse en commentaire, et celles à notifier. */
  holding(): Map<string, Hold> { return this.#c.on() ? notionHolding(this.summary()) : new Map(); }
  /** Heure de la passe précédente (notionUndeliveredDue). */
  #prev = 0;
  alerts(st: Parameters<WaitsSource['alerts']>[0]): WaitAlert[] {
    const prev = this.#prev; this.#prev = st.now;
    if (!this.#c.on()) return [];
    let links: unknown = null;
    try { links = readLinks(this.#dir()); } catch { /* illisible : rien à dire des pages */ }
    return [...notionAlertsDue(this.summary(), this.#alerted, st), ...notionUndeliveredDue(links, st, prev)];
  }
  #dir(): string { return this.#c.dir(); }

  /** Le résumé du veilleur, publié tel quel dans l'état (`notion`) ; null : module éteint. */
  summary(): unknown {
    if (!this.#c.on()) return null;
    const p = boardFile(this.#dir()), st = fileStamp(p);
    // Allumé, mais le veilleur n'a encore rien écrit (pas de « login ») : la page montre l'écran, qui dit quoi faire.
    if (!st) { this.#cache = { k: '', value: null }; return { v: 1, at: 0, enabled: true, connected: false, error: null, todo: 0, sessions: {} }; }
    const k = `${st.mtimeMs}/${st.size}`;
    if (this.#cache.k !== k) {
      const v = readJson(p) as { v?: unknown; sessions?: unknown } | undefined;
      this.#cache = { k, value: v && v.v === 1 && v.sessions && typeof v.sessions === 'object' ? v : null };
    }
    return this.#cache.value;
  }

  /** Passation : les pages que tenait l'ancienne session suivent la neuve. null : fait, ou module éteint ; sinon l'erreur. */
  follow(from: string, to: string, now: number): string | null {
    if (!this.#c.on()) return null;
    try { moveLinks(this.#dir(), from, to, now); return null; } catch (e) { return (e as Error).message; }
  }

  /** Le veilleur INSTALLÉ sur le poste (~/.claude/scripts/notion-watcher : c'est lui que lance la tâche planifiée) ; à
   *  défaut la copie du serveur. Ses réglages : `modules.notion` du même fichier de configuration (SD_CONFIG). */
  #script(): string {
    const installed = join(this.#c.claude, 'scripts', 'notion-watcher', 'notion-watcher.ts');
    return exists(installed) ? installed : fileURLToPath(new URL('./notion-watcher.ts', import.meta.url));
  }
  /** Une passe du veilleur tout de suite, détachée (si une passe tourne déjà, son verrou la fait renoncer). */
  #pass(): void {
    if (this.#c.pass) { this.#c.pass(); return; }
    spawn(process.execPath, [this.#script()], { detached: true, stdio: 'ignore', windowsHide: true, env: { ...process.env, SD_CONFIG: this.#c.configFile, SD_NOTION_DIR: this.#dir() } }).unref();
  }

  /** Une requête de NOTION_ROUTES, module allumé. `payload` : le corps JSON, lu à la demande. */
  async handle(path: string, payload: () => Promise<unknown>): Promise<{ status: number; body: string }> {
    let status = 200, body = '{}';
    switch (path) {
    case '/api/notion-tasks': {                      // l'écran « Notion » : tâches retenues et pages confiées, calculé à la demande
      body = JSON.stringify(tasksView(this.#dir()));
      break;
    }
    case '/api/notion-seen': {                       // pointage « Vu » d'une tâche (ou de toutes : pageId « * »)
      const j = await payload();
      if (!isObjBody(j)) { status = 400; break; }
      const action = psString(pget(j, 'action')), pageId = psString(pget(j, 'pageId'));
      const err = ['seen', 'unseen'].includes(action) && (pageId === '*' || notionId(pageId)) ? markSeen(this.#dir(), pageId, action, nowMs()) : T('demande invalide', 'invalid request');
      body = JSON.stringify({ error: err });
      break;
    }
    case '/api/notion-link': {                       // « Ouvrir une session » / « Confier » / « Détacher » : lien page → session, remise par le veilleur
      const j = await payload();
      if (!isObjBody(j)) { status = 400; break; }
      const action = psString(pget(j, 'action')), pageId = notionId(psString(pget(j, 'pageId'))), sid = psString(pget(j, 'sessionId')), note = psString(pget(j, 'note')).slice(0, 2000), once = psTruthy(pget(j, 'once'));
      // Nouvelle session : dossier (parmi ceux proposés, comme /api/new) et modèle choisis dans la page ; vides : ceux de la base.
      const cwd = psString(pget(j, 'cwd')).replace(/\\+$/, ''), model = psString(pget(j, 'model')).trim();
      const fresh = action === 'resume' || (action === 'attach' && sid === 'new');
      const dirOk = !fresh || !cwd ? null : (await this.#c.folders()).find((f) => f.path.toLowerCase() === cwd.toLowerCase()) ?? false;
      let err: string | null = T('demande invalide', 'invalid request');
      if (dirOk === false) err = T('dossier non proposé', 'folder not offered');
      else if (pageId) {
        if (action === 'detach') err = unlinkPage(this.#dir(), pageId, nowMs());
        else if (action === 'done') err = askDone(this.#dir(), pageId, nowMs());                // « Fait » : écrit par la prochaine passe du veilleur
        else if (action === 'resume') {            // « Reprendre » une fiche de fonctionnalité : une session neuve, ouverte par le veilleur
          const conf = parseNotionConfig((readJson(this.#c.configFile) as { modules?: { notion?: unknown } } | undefined)?.modules?.notion);
          const f = (tasksView(this.#dir()).features ?? []).find((x) => x.pageId === pageId), known = f ? conf.bases.find((b) => b.id === f.base) : undefined;
          err = !f ? T('fiche inconnue du veilleur', 'record unknown to the watcher')
            : dirOk || known?.cwd ? askResume(this.#dir(), pageId, randomUUID(), nowMs(), { ...(dirOk ? { cwd: dirOk.path } : {}), ...(model ? { model } : {}) })
            : T('aucun dossier pour la session : en choisir un, ou donner `cwd` à la base dans modules.notion', 'no folder for the session: pick one, or give the base a `cwd` in modules.notion');
        }
        else if (action === 'attach' && sid === 'new') {
          // Sans dossier choisi, la base de la page doit en donner un : sinon la session ne s'ouvrirait jamais.
          const conf = parseNotionConfig((readJson(this.#c.configFile) as { modules?: { notion?: unknown } } | undefined)?.modules?.notion);
          const base = tasksView(this.#dir()).rows.find((r) => r.pageId === pageId)?.base, known = conf.bases.find((b) => b.id === base);
          err = dirOk || known?.cwd ? linkPage(this.#dir(), pageId, randomUUID(), nowMs(), { fresh: true, ...(dirOk ? { cwd: dirOk.path } : {}), ...(model ? { model } : {}), ...(note ? { note } : {}), ...(once ? { once } : {}) })
            : T('aucun dossier pour la session : en choisir un, ou donner `cwd` à la base dans modules.notion', 'no folder for the session: pick one, or give the base a `cwd` in modules.notion');
        }
        else if (action === 'attach' && /^[\w-]{1,80}$/.test(sid)) err = linkPage(this.#dir(), pageId, sid, nowMs(), { ...(note ? { note } : {}), ...(once ? { once } : {}) });
      }
      // Une passe tout de suite : la session reçoit la page sans attendre la tâche planifiée.
      if (!err && (action === 'attach' || action === 'done' || action === 'resume')) this.#pass();
      body = JSON.stringify({ error: err });
      break;
    }
    case '/api/notion-followup': {                   // « Page de suivi » / « Arrêter le suivi » d'une session : écrite par le veilleur
      const j = await payload();
      if (!isObjBody(j)) { status = 400; break; }
      const action = psString(pget(j, 'action')), sid = psString(pget(j, 'sessionId')).toLowerCase();
      const err = action === 'on' || action === 'off' ? wantFollowup(this.#dir(), sid, action === 'on', nowMs()) : T('demande invalide', 'invalid request');
      // Une passe tout de suite : la page de suivi existe sans attendre la tâche planifiée.
      if (!err && action === 'on') this.#pass();
      body = JSON.stringify({ error: err });
      break;
    }
    }
    return { status, body };
  }
}
