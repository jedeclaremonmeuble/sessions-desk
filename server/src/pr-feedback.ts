// RETOURS D'UNE PULL REQUEST — ce que GitHub dit de la PR d'une session et que la session doit traiter : ses checks en
// échec (avec la fin du journal du job quand c'est une exécution GitHub Actions) et ses fils de revue non résolus,
// plus les revues qui demandent des modifications. Lu À LA DEMANDE (`GET /api/pr-feedback?id=<session>`, hors de la
// file des actions : trois à six appels `gh`, quelques secondes), jamais par la boucle d'état, qui ne tient de la PR
// que son état, la couleur de sa CI et la décision de revue (gitpr.ts).
//
// Lecture seule : rien n'est écrit sur GitHub, aucun fil n'est résolu, aucun check relancé. La page en fait un
// fichier Markdown déposé parmi les pièces jointes, puis une ligne tapée dans la session — le chemin des commentaires
// de la relecture du diff (`prFeedbackMarkdown`, `sendPrFeedback` dans page/app.js).
//
// Ce qui revient de GitHub est écrit par d'autres : tout est borné ici (nombre, longueur), et la page le présente à
// la session comme des remarques à juger, pas comme des consignes.
import { run } from './gitpr.ts';

export interface FailedCheck { name: string; workflow: string | null; link: string | null; log: string[] }
export interface ReviewThread { path: string; line: number | null; outdated: boolean; url: string | null; comments: { author: string; body: string }[] }
export interface ReviewNote { author: string; state: string; body: string }
export interface PrFeedback {
  url: string; pr: number;
  /** Checks en échec ; `pending` : ceux qui tournent encore (leur verdict manque). */
  checks: FailedCheck[]; pending: number;
  /** Fils de revue non résolus ; `reviews` : revues qui demandent des modifications ou portent un texte. */
  threads: ReviewThread[]; reviews: ReviewNote[];
  /** CHANGES_REQUESTED, APPROVED, REVIEW_REQUIRED ou null. */
  decision: string | null;
  /** Ce qui n'a pas pu être lu (une phrase par lecture en échec) : le reste est rendu quand même. */
  errors: string[];
}

export const MAX_CHECKS = 12, MAX_LOGS = 3, LOG_LINES = 60, LOG_WIDTH = 300, MAX_THREADS = 40, MAX_COMMENTS = 10, MAX_REVIEWS = 10, MAX_BODY = 4000;
const PR_URL = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)$/;
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const cut = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n)}…` : s);

/** Adresse d'une PR GitHub → dépôt et numéro, ou null. Pure. */
export function prParts(url: string): { owner: string; repo: string; n: number } | null {
  const m = PR_URL.exec(url);
  return m ? { owner: m[1]!, repo: m[2]!, n: Number(m[3]) } : null;
}

/** Sortie de `gh pr checks --json name,state,bucket,link,workflow` → les checks en échec et le nombre de ceux qui
 *  tournent encore. Un check rejoué porte plusieurs lignes du même nom : la dernière compte. Pure. */
export function failedChecks(out: string): { failed: Omit<FailedCheck, 'log'>[]; pending: number } | null {
  let j: unknown;
  try { j = JSON.parse(out); } catch { return null; }
  if (!Array.isArray(j)) return null;
  const last = new Map<string, { name: string; workflow: string | null; link: string | null; bucket: string }>();
  for (const x of j as Record<string, unknown>[]) {
    const name = str(x?.name); if (!name) continue;
    const workflow = str(x.workflow) || null;
    last.set(`${workflow ?? ''}\n${name}`, { name, workflow, link: /^https:\/\//.test(str(x.link)) ? str(x.link) : null, bucket: str(x.bucket).toLowerCase() });
  }
  const all = [...last.values()];
  return { failed: all.filter((c) => c.bucket === 'fail').slice(0, MAX_CHECKS).map(({ name, workflow, link }) => ({ name, workflow, link })),
    pending: all.filter((c) => c.bucket === 'pending').length };
}

/** Lien d'un check → l'exécution et le job GitHub Actions qu'il nomme, ou null (un check d'un autre outil). Pure. */
export function jobOfLink(link: string | null): { repo: string; run: string; job: string } | null {
  const m = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/actions\/runs\/(\d+)\/job\/(\d+)/.exec(link ?? '');
  return m ? { repo: m[1]!, run: m[2]!, job: m[3]! } : null;
}

/** Sortie de `gh run view --log-failed` (« job⇥étape⇥horodatage texte ») → ses dernières lignes, sans le nom du job,
 *  l'horodatage ni les séquences de couleur (gh les imprime en clair, « ^[[36;1m », hors d'un terminal), chacune bornée. L'étape est gardée en tête de ligne quand elle change. Pure. */
export function logTail(out: string, n = LOG_LINES): string[] {
  const rows: string[] = [];
  let step = '';
  for (const raw of out.split(/\r?\n/)) {
    const parts = raw.split('\t');
    const s = parts.length >= 3 ? parts[1]! : '', text = (parts.length >= 3 ? parts.slice(2).join('\t') : raw)
      .replace(/(?:\x1b|\^\[)\[[0-9;]*[A-Za-z]/g, '').replace(/^﻿?\d{4}-\d\d-\d\dT[\d:.]+Z ?/, '').replace(/\s+$/, '');
    if (!text.trim() || /^##\[(?:group|endgroup)\]/.test(text)) continue;
    if (s && s !== step) { step = s; rows.push(`── ${cut(s, 120)}`); }
    rows.push(cut(text, LOG_WIDTH));
  }
  return rows.slice(-n);
}

const QUERY = 'query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){pullRequest(number:$n){author{login} reviewDecision '
  + `reviewThreads(first:100){nodes{isResolved isOutdated path line originalLine comments(first:${MAX_COMMENTS}){nodes{author{login} body url}}}} `
  + 'reviews(last:40){nodes{author{login} state body}}}}}';

/** Réponse de la requête GraphQL → fils non résolus, revues à lire, décision. Une revue compte quand elle demande des
 *  modifications, ou qu'elle porte un texte sans être de l'auteur de la PR ni une approbation. Pure. */
export function readReviews(out: string): Pick<PrFeedback, 'threads' | 'reviews' | 'decision'> | null {
  let j: unknown;
  try { j = JSON.parse(out); } catch { return null; }
  const pr = (j as { data?: { repository?: { pullRequest?: Record<string, unknown> | null } | null } })?.data?.repository?.pullRequest;
  if (!pr || typeof pr !== 'object') return null;
  const login = (a: unknown): string => str((a as { login?: unknown } | null)?.login) || '?';
  const nodes = (v: unknown): Record<string, unknown>[] => { const n = (v as { nodes?: unknown } | null)?.nodes; return Array.isArray(n) ? n.filter((x) => x && typeof x === 'object') as Record<string, unknown>[] : []; };
  const me = login(pr.author);
  const threads: ReviewThread[] = [];
  for (const t of nodes(pr.reviewThreads)) {
    if (t.isResolved === true) continue;
    const cs = nodes(t.comments).map((c) => ({ author: login(c.author), body: cut(str(c.body).trim(), MAX_BODY), url: str(c.url) })).filter((c) => c.body);
    if (!cs.length) continue;
    const line = typeof t.line === 'number' ? t.line : typeof t.originalLine === 'number' ? t.originalLine : null;
    threads.push({ path: str(t.path), line, outdated: t.isOutdated === true, url: /^https:\/\/github\.com\//.test(cs[0]!.url) ? cs[0]!.url : null, comments: cs.map(({ author, body }) => ({ author, body })) });
    if (threads.length >= MAX_THREADS) break;
  }
  const reviews = nodes(pr.reviews).map((r) => ({ author: login(r.author), state: str(r.state).toUpperCase(), body: cut(str(r.body).trim(), MAX_BODY) }))
    .filter((r) => r.state === 'CHANGES_REQUESTED' || (r.body && r.author !== me && r.state !== 'APPROVED' && r.state !== 'DISMISSED' && r.state !== 'PENDING')).slice(-MAX_REVIEWS);
  return { threads, reviews, decision: str(pr.reviewDecision) || null };
}

type Runner = (cmd: string, args: string[], timeoutMs?: number) => Promise<{ code: number; out: string }>;

/** Lit les retours de la PR `url` avec `gh`. Chaque lecture en échec devient une ligne de `errors` ; null quand
 *  l'adresse n'est pas celle d'une PR GitHub. `exec` : remplacé dans les tests. */
export async function readPrFeedback(url: string, exec: Runner = run): Promise<PrFeedback | null> {
  const p = prParts(url);
  if (!p) return null;
  const fb: PrFeedback = { url, pr: p.n, checks: [], pending: 0, threads: [], reviews: [], decision: null, errors: [] };
  const [c, g] = await Promise.all([
    // gh sort en 1 (un check en échec) ou 8 (en cours) tout en imprimant la liste : seule la sortie compte.
    exec('gh', ['pr', 'checks', url, '--json', 'name,state,bucket,link,workflow'], 45000),
    exec('gh', ['api', 'graphql', '-f', `query=${QUERY}`, '-f', `o=${p.owner}`, '-f', `r=${p.repo}`, '-F', `n=${p.n}`], 45000),
  ]);
  // Aucun check sur la PR : gh n'imprime rien (et sort en erreur) — ce n'est pas une lecture en échec.
  const fc = c.out.trim() ? failedChecks(c.out) : { failed: [], pending: 0 };
  if (!fc) fb.errors.push('checks');
  else {
    fb.pending = fc.pending;
    let logs = 0;
    for (const f of fc.failed) {
      const job = logs < MAX_LOGS ? jobOfLink(f.link) : null;
      let log: string[] = [];
      if (job) { logs++; const r = await exec('gh', ['run', 'view', job.run, '--repo', job.repo, '--job', job.job, '--log-failed'], 45000); log = logTail(r.out); }
      fb.checks.push({ ...f, log });
    }
  }
  const rv = g.code === 0 ? readReviews(g.out) : null;
  if (!rv) fb.errors.push('reviews'); else Object.assign(fb, rv);
  return fb;
}
