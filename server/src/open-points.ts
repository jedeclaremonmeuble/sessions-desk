// POINTS RESTÉS OUVERTS — ce qu'une session annonce pour plus tard à la fin d'un message (« Il reste trois points
// ouverts : re-vérifier la fiche…, relancer la carte quand le ticket sera fini… »). Ces points ne vivaient que dans
// le texte : le juge « attend l'utilisateur ? » les range « personne » (un reste mentionné pour plus tard), la
// session passe au repos, et la personne devait les retrouver et les retaper.
//
// À la fin d'un tour, un petit modèle lit le dernier message et la liste déjà notée : il rend les points NOUVEAUX et
// ceux que le message dit FAITS. Un point dont le message ne parle plus RESTE ouvert : seuls le modèle (« fait ») et
// la personne (cocher, abandonner sur la page) le ferment. Un appel par (session, message), comme le juge, sur le
// serveur en écriture seulement, hors --no-background.
import { createHash } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';

export type PointState = 'open' | 'done' | 'dropped';
/** `wait` : ce dont le point dépend, quand le message le dit (« fin du ticket … ») ; `by` : qui l'a fermé. */
export interface OpenPoint { id: string; text: string; wait: string; since: number; state: PointState; closedAt?: number; by?: 'model' | 'user' }
export interface PointView { id: string; text: string; wait: string; since: number }
export interface PointsAnswer { done: number[]; fresh: { text: string; wait: string }[] }

export const POINTS_PROMPT_VERSION = 1;
/** Fin du message lue par le modèle : une liste de restes vient en fin de compte rendu, mais pas dans ses 900 derniers caractères seulement. */
export const MESSAGE_MAX = 6000;
/** Points ouverts gardés par session : au-delà, les plus anciens tombent. */
export const OPEN_MAX = 12;
const TEXT_MAX = 200, WAIT_MAX = 120, CLOSED_KEEP = 20;

const clean = (s: string): string => s.replace(/<\/?(message|ouverts)>/gi, '');
export const openOf = (points: readonly OpenPoint[]): OpenPoint[] => points.filter((p) => p.state === 'open');

/** Question posée au modèle. Pure : testée. */
export function pointsPrompt(message: string, open: readonly OpenPoint[]): string {
  return [
    'Tu tiens la liste des points restés ouverts d\'une session de travail entre un assistant de code et son utilisateur.',
    'Entre les balises <message>, le dernier message de l\'assistant. Entre <ouverts>, les points déjà notés, numérotés (parfois aucun).',
    'Un POINT OUVERT est une action concrète que le message remet à PLUS TARD : une vérification à refaire, une relance,',
    'une suite à donner quand autre chose sera fini, un reste annoncé (« il reste… », « à re-vérifier », « à faire plus tard »,',
    '« quand X aura fini… », « non traité dans cette PR »).',
    'Il peut être à faire par l\'assistant ou par l\'utilisateur (« ton test à l\'écran reste nécessaire »).',
    'N\'en sont PAS :',
    '- ce qui a été fait dans ce message ;',
    '- ce que le message demande MAINTENANT à l\'utilisateur : une question, un go, un accord, un choix entre des options, un mot',
    '  à taper (« dis-moi… », « sur ton go, je… », « ce qui attend ton go ») — même présenté comme un reste, et même si',
    '  l\'action suivra ce go ;',
    '- ce que l\'assistant poursuit de lui-même sans qu\'on le relance : une commande, un build, des tests, une surveillance ou',
    '  un sous-agent en cours, un rappel programmé (« je reprends dès que… », « je serai notifié », « j\'enchaîne ») ;',
    '- la réponse attendue d\'une personne à une question déjà posée, et ce qu\'il faudra en faire à son arrivée ;',
    '- un conseil général, un risque ou une remarque sans action précise ; une limite connue que personne ne compte lever.',
    '"nouveaux" : les points ouverts du message qui ne sont pas déjà dans <ouverts>, même reformulés. Pour chacun,',
    '"texte" : l\'action à l\'infinitif, compréhensible seule, 20 mots au plus, ses identifiants recopiés tels quels (numéros,',
    'tickets, noms), dans la langue du message ; "attend" : ce dont elle dépend si le message le dit (« fin du ticket',
    'HD-111111 »), sinon "".',
    '"faits" : les numéros de <ouverts> dont le message dit EXPLICITEMENT que l\'action a été faite, vérifiée, ou qu\'elle n\'a',
    'plus lieu d\'être. Un point dont le message ne parle pas reste ouvert ; un point reporté, rappelé, programmé pour plus',
    'tard ou encore en attente reste ouvert aussi : ne les mets pas.',
    'Dans le doute, ne note rien : la plupart des messages n\'ont aucun point ouvert.',
    'Réponds UNIQUEMENT par une ligne JSON : {"faits": [<numéros>], "nouveaux": [{"texte": "…", "attend": "…"}]}',
    '',
    '<ouverts>',
    ...open.map((p, i) => `${i + 1}. ${clean(p.text)}${p.wait ? ` (attend : ${clean(p.wait)})` : ''}`),
    '</ouverts>',
    '<message>',
    clean(message.slice(-MESSAGE_MAX)),
    '</message>',
  ].join('\n');
}

/** Ce que le prompt exclut et que le petit modèle laisse parfois passer : une décision à prendre (« Trancher… »),
 *  ou une action suspendue au go ou à la réponse de quelqu'un — le juge « attend l'utilisateur ? » et les attentes
 *  sur une personne suivent déjà ces cas. Pure : testée. */
export function notAPoint(text: string, wait: string): boolean {
  const lead = (s: string): string => s.toLowerCase().replace(/^(?:(?:le|la|les|un|une|the|an?)\s+|l['’])/, '');
  return /^(décider|trancher|choisir|decide|choose)(?![\p{L}-])/u.test(lead(text))
    || /^(go|feu vert|accord|choix|décision|réponse|validation|arbitrage|go-ahead|approval|decision|answer|reply|choice)(?![\p{L}-])/u.test(lead(wait));
}

/** Lit la réponse du modèle ; `openCount` borne les numéros de « faits ». Pure : testée. undefined = illisible. */
export function parsePointsAnswer(out: string | undefined, openCount: number): PointsAnswer | undefined {
  if (!out) return undefined;
  const a = out.indexOf('{'), b = out.lastIndexOf('}'); if (a < 0 || b <= a) return undefined;
  let j: { faits?: unknown; nouveaux?: unknown };
  try { j = JSON.parse(out.slice(a, b + 1)) as typeof j; } catch { return undefined; }
  if (!j || typeof j !== 'object' || (!Array.isArray(j.faits) && !Array.isArray(j.nouveaux))) return undefined;
  const done = [...new Set((Array.isArray(j.faits) ? j.faits : []).map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= openCount))];
  const fresh: PointsAnswer['fresh'] = [];
  for (const n of Array.isArray(j.nouveaux) ? j.nouveaux : []) {
    const o = n && typeof n === 'object' ? n as { texte?: unknown; attend?: unknown } : null;
    const text = typeof o?.texte === 'string' ? o.texte.replace(/\s+/g, ' ').trim().slice(0, TEXT_MAX) : '';
    const wait = typeof o?.attend === 'string' ? o.attend.replace(/\s+/g, ' ').trim().slice(0, WAIT_MAX) : '';
    if (text && !notAPoint(text, wait)) fresh.push({ text, wait });
  }
  return { done, fresh: fresh.slice(0, OPEN_MAX) };
}

const norm = (s: string): string => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, ' ').trim();
const pointId = (text: string, now: number): string => createHash('sha1').update(now + '\n' + text).digest('hex').slice(0, 10);

/** La liste d'une session après un message : les « faits » fermés (numéros dans la liste des OUVERTS, tels que le
 *  modèle les a vus), les nouveaux ajoutés sauf doublon d'un point ouvert. Pure : testée. */
export function foldPoints(points: readonly OpenPoint[], answer: PointsAnswer, now: number): OpenPoint[] {
  const open = openOf(points); const closing = new Set(answer.done.map((n) => open[n - 1]?.id));
  const out: OpenPoint[] = points.map((p) => (closing.has(p.id) ? { ...p, state: 'done', closedAt: now, by: 'model' } : p));
  const seen = new Set(openOf(out).map((p) => norm(p.text)));
  for (const f of answer.fresh) {
    const k = norm(f.text); if (!k || seen.has(k)) continue;
    seen.add(k); out.push({ id: pointId(f.text, now), text: f.text, wait: f.wait, since: now, state: 'open' });
  }
  return trimPoints(out);
}
/** Le geste de la personne sur un point ouvert : fait, ou abandonné. Pure : testée. */
export function setPoint(points: readonly OpenPoint[], id: string, state: 'done' | 'dropped', now: number): OpenPoint[] {
  return trimPoints(points.map((p) => (p.id === id && p.state === 'open' ? { ...p, state, closedAt: now, by: 'user' as const } : p)));
}
function trimPoints(points: OpenPoint[]): OpenPoint[] {
  const open = openOf(points).slice(-OPEN_MAX);
  const closed = points.filter((p) => p.state !== 'open').sort((a, b) => (a.closedAt ?? 0) - (b.closedAt ?? 0)).slice(-CLOSED_KEEP);
  const keep = new Set([...open, ...closed].map((p) => p.id));
  return points.filter((p) => keep.has(p.id));
}

/** Le dernier message de l'assistant, d'après la fin d'un transcript (lignes dans l'ordre) : le dernier bloc de texte
 *  de sa dernière ligne qui en porte un, hors sous-agents. Pur : testé. */
export function lastMessageOf(lines: readonly string[]): string | null {
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i]!;
    if (!l.includes('"type":"assistant"') || !l.includes('"type":"text"') || l.includes('"isSidechain":true')) continue;
    try {
      const j = JSON.parse(l) as { type?: unknown; isSidechain?: unknown; message?: { content?: unknown } };
      if (j.type !== 'assistant' || j.isSidechain) continue;
      const c = j.message?.content;
      const texts = (Array.isArray(c) ? c : []).filter((b): b is { type: 'text'; text: string } => !!b && typeof b === 'object' && (b as { type?: unknown }).type === 'text' && typeof (b as { text?: unknown }).text === 'string');
      const t = texts.length ? texts[texts.length - 1]!.text.trim() : '';
      if (t) return t;
    } catch { /* ligne cassée */ }
  }
  return null;
}

export const pointsKey = (message: string): string => createHash('sha1').update(POINTS_PROMPT_VERSION + '\n' + message.trim()).digest('hex').slice(0, 16);

interface Entry { points: OpenPoint[]; key: string; at: number }
interface Job { fails: number; nextTry: number; running: boolean }

/** Les points de chaque session, gardés sur disque. `ask` : le petit modèle (asynchrone, undefined en cas d'échec). */
export class OpenPoints {
  private entries = new Map<string, Entry>();
  private jobs = new Map<string, Job>();
  private running = 0;
  private loadedAt = 0;
  private reads = { at: 0, n: 0 };
  private file: string;
  private ask: ((prompt: string) => Promise<string | undefined>) | null;
  private opts: { maxConcurrent?: number; now?: () => number };
  constructor(file: string, ask: ((prompt: string) => Promise<string | undefined>) | null, opts: { maxConcurrent?: number; now?: () => number } = {}) {
    this.file = file; this.ask = ask; this.opts = opts; this.load();
  }
  private load(): void {
    try {
      const j = JSON.parse(readFileSync(this.file, 'utf8')) as Record<string, Entry>; const m = new Map<string, Entry>();
      for (const [sid, e] of Object.entries(j)) if (e && Array.isArray(e.points)) m.set(sid, { points: e.points, key: String(e.key ?? ''), at: Number(e.at) || 0 });
      this.entries = m;
    } catch { /* pas encore de fichier */ }
    this.loadedAt = this.now();
  }
  private now(): number { return this.opts.now ? this.opts.now() : Date.now(); }
  /** Les points de la session, ouverts d'abord puis fermés récents ; vide : rien de noté. */
  of(sessionId: string): OpenPoint[] {
    // Sans modèle (serveur en lecture seule), c'est un autre serveur qui écrit le fichier : relu toutes les 15 s.
    if (!this.ask && this.now() - this.loadedAt > 15000) this.load();
    return this.entries.get(sessionId)?.points ?? [];
  }
  /** Ce que l'état porte pour une session : ses points ouverts, sans leur histoire. */
  view(sessionId: string): PointView[] {
    return openOf(this.of(sessionId)).map((p) => ({ id: p.id, text: p.text, wait: p.wait, since: p.since }));
  }
  /** Fin de tour : `message` lit le dernier message (appelé seulement si `mark` — ce qui change quand le transcript
   *  change — n'a pas déjà été traité). Ne bloque jamais : l'appel au modèle part en arrière-plan. */
  note(sessionId: string, mark: string, message: () => string | null): void {
    if (!this.ask) return;
    const jk = sessionId + '|' + mark; let job = this.jobs.get(jk);
    if (job && (job.running || job.fails >= 3 || job.nextTry > this.now())) return;
    if (this.running >= (this.opts.maxConcurrent ?? 2)) return;      // repris au prochain état
    // Au démarrage, toutes les sessions au repos se présentent d'un coup : pas plus de 6 lectures de transcript par 2 s.
    if (this.now() - this.reads.at >= 2000) this.reads = { at: this.now(), n: 0 };
    if (this.reads.n >= 6) return;
    this.reads.n++;
    const text = message(); if (!text || !text.trim()) { this.jobs.set(jk, { fails: 3, nextTry: 0, running: false }); return; }
    const key = pointsKey(text); const e = this.entries.get(sessionId);
    if (e?.key === key) { this.jobs.set(jk, { fails: 3, nextTry: 0, running: false }); return; }   // message déjà lu
    if (!job) { job = { fails: 0, nextTry: 0, running: false }; this.jobs.set(jk, job); }
    job.running = true; job.nextTry = this.now() + 10 * 60000; this.running++;
    const open = openOf(e?.points ?? []); const j = job;
    this.ask(pointsPrompt(text, open)).then((out) => {
      const a = parsePointsAnswer(out, open.length);
      if (!a) { j.fails++; return; }
      // La liste a pu bouger pendant l'appel (un clic de la personne) : les numéros valent pour la liste envoyée.
      const cur = this.entries.get(sessionId)?.points ?? [];
      const ids = new Set(a.done.map((n) => open[n - 1]?.id));
      const nowOpen = openOf(cur);
      const done = nowOpen.map((p, i) => (ids.has(p.id) ? i + 1 : 0)).filter(Boolean);
      const points = foldPoints(cur, { done, fresh: a.fresh }, this.now());
      j.fails = 3;
      this.entries.set(sessionId, { points, key, at: this.now() }); this.save();
    }).catch(() => { j.fails++; }).finally(() => { j.running = false; this.running--; if (this.jobs.size > 800) this.pruneJobs(); });
  }
  /** Vue transverse : les points ouverts des sessions qui ne sont PAS dans `openIds` (fermées depuis) — les sessions
   *  ouvertes portent déjà les leurs. Les 60 touchées le plus récemment ; `titleOf` : le titre connu, sinon null. */
  others(openIds: ReadonlySet<string>, titleOf: (sessionId: string) => string | null): { sessionId: string; title: string | null; points: PointView[] }[] {
    if (!this.ask && this.now() - this.loadedAt > 15000) this.load();
    const out: { sessionId: string; title: string | null; points: PointView[]; at: number }[] = [];
    for (const [sid, e] of this.entries) {
      if (openIds.has(sid) || !e.points.some((p) => p.state === 'open')) continue;
      out.push({ sessionId: sid, title: titleOf(sid), points: this.view(sid), at: e.at });
    }
    return out.sort((a, b) => b.at - a.at).slice(0, 60).map(({ at: _at, ...r }) => r);
  }
  /** Le geste de la personne ; false : point inconnu. */
  set(sessionId: string, id: string, state: 'done' | 'dropped'): boolean {
    if (!this.ask) this.load();
    const e = this.entries.get(sessionId); if (!e || !e.points.some((p) => p.id === id && p.state === 'open')) return false;
    e.points = setPoint(e.points, id, state, this.now()); e.at = this.now(); this.save(); return true;
  }
  /** Passation : les points suivent la session neuve (handoff.ts). */
  move(from: string, to: string): void {
    const e = this.entries.get(from); if (!e || from === to) return;
    const t = this.entries.get(to);
    this.entries.set(to, { points: [...(t?.points ?? []), ...e.points], key: t?.key ?? '', at: this.now() });
    this.entries.delete(from); this.save();
  }
  private pruneJobs(): void { for (const [k, j] of this.jobs) if (!j.running) this.jobs.delete(k); }
  /** Garde les 300 sessions touchées le plus récemment ; une session sans point ouvert ni fermé garde sa clé seule. */
  private save(): void {
    const keep = [...this.entries.entries()].sort((a, b) => b[1].at - a[1].at).slice(0, 300);
    this.entries = new Map(keep);
    try { const tmp = this.file + '.tmp'; writeFileSync(tmp, JSON.stringify(Object.fromEntries(keep))); renameSync(tmp, this.file); }
    catch { /* la mémoire suffit */ }
  }
}
