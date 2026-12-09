// DOCUMENT DE SUIVI D'UNE SESSION — ce qu'une page de suivi montre d'une session à ceux qui ne sont pas devant ce
// poste : les questions posées au métier et encore attendues, les décisions rendues (journal des validations du module
// `teams`), le plan AI-DLC et le contenu de ses questionnaires (aidlc.ts), les points que la session a déclarés
// (points.ts) et ses étapes (tasks.ts).
//
// Le serveur COMPOSE, il n'écrit nulle part : `GET /api/followup?id=<session>` rend ce document, neutre — des titres,
// des paragraphes, des puces, des cases, des citations, rien de propre à un support. Le veilleur du module `notion`,
// seul à avoir le jeton, le lit et tient la page.
//
// Le document est découpé en sections, chaque section en entrées (`items`) qui portent une clé stable et une signature
// de leur contenu : celui qui écrit la page ne touche qu'aux entrées dont la signature a changé — réécrire une page
// entière emporterait les commentaires posés sur ses blocs. Rien n'y dépend de l'heure de la lecture : deux lectures
// d'un même état rendent la même signature.
//
// `followupDoc`, `followupKey`, `mdBlocks` et `progressOf` sont PURS. Seul `readQuestionnaires` lit le disque : les
// questionnaires que le plan de la session liste, sous le dossier de son travail, bornés en nombre et en taille.

import { createHash } from 'node:crypto';
import { stat, readFile } from 'node:fs/promises';
import { basename, relative, resolve, sep } from 'node:path';
import type { AidlcStage, AidlcWork } from './aidlc.ts';
import { T } from './i18n.ts';

/** Un bloc : titre, paragraphe, puce, case (cochée ou non), citation. */
export interface FBlock { t: 'h' | 'p' | 'li' | 'todo' | 'quote'; text: string; done?: boolean }
/** Une entrée d'une section : `key` la nomme d'une lecture à l'autre, `sig` change quand son contenu change. */
export interface FItem { key: string; sig: string; blocks: FBlock[] }
export interface FSection { id: string; title: string; items: FItem[] }
export type FollowupState = 'running' | 'waiting' | 'done';
/** Ce que la ligne de la page porte en propriétés. `progress` : « 8/11 », vide sans plan. */
export interface FollowupProps { ticket: string | null; phase: string; progress: string; pending: number; state: FollowupState; session: string; pr: string | null }
export interface FollowupDoc { v: 1; key: string; sessionId: string; title: string; props: FollowupProps; sections: FSection[]; sig: string }

/** Un questionnaire lu : son chemin relatif au dossier du travail, son étape, son texte. */
export interface Questionnaire { path: string; stage: string; unit: string; text: string }

/** Ce que l'état porte d'une session, pour ce qu'on en lit ici. */
export interface FollowupSession {
  sessionId: string; title?: string | null; name?: string | null; topic?: string | null; topicHd?: string | null; prUrl?: string | null;
  aidlc?: AidlcWork | null;
  points?: { id: string; kind?: string; text: string; wait?: string; ticket?: string }[];
  tasks?: { items: { id: string; text: string; state: string; desc?: string; links?: Record<string, string | undefined> }[] } | null;
}
/** Une question du journal des validations (`ValItem` de teams-watcher.ts), pour ce qu'on en lit ici. */
export interface FollowupQuestion {
  key: string; q: string; question: string; state: string; decision: string | null; reserve: string | null; validator: string | null; channel: string | null;
  at: number; quote: string; to: string | null; expectedAt: number | null; hd?: string | null; ball?: string;
  answers?: { validator: string; decision: string; reserve: string | null; channel: string | null; at: number; quote: string }[];
}

export const MAX_QUESTIONNAIRES = 20, MAX_QUESTIONNAIRE_BYTES = 64 * 1024, MAX_MD_BLOCKS = 300, TEXT_MAX = 2000;
const one = (v: unknown, max = TEXT_MAX): string => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const sigOf = (v: unknown): string => createHash('sha1').update(JSON.stringify(v)).digest('hex').slice(0, 16);
const item = (key: string, blocks: FBlock[]): FItem => ({ key, sig: sigOf(blocks), blocks });
/** Le jour d'une date, sans l'heure : le document ne doit pas changer d'un fuseau de lecture à l'autre dans la journée. */
const day = (ms: number): string => { const d = new Date(ms); return ms > 0 ? `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}` : ''; };

/** PUR : ce qui nomme la page d'une session — le travail AI-DLC qu'elle a sélectionné (plusieurs sessions d'un même
 *  travail alimentent la même page), sinon la session elle-même. */
export function followupKey(s: { sessionId: string; aidlc?: { dir: string; intent: string } | null }): string {
  return s.aidlc?.intent ? `aidlc:${s.aidlc.dir.replace(/\\/g, '/').toLowerCase()}|${s.aidlc.intent}` : `session:${s.sessionId}`;
}

/** PUR : avancement d'un plan — étapes jouées (hors `SKIP`), dont celles passées (terminées ou sautées). */
export function progressOf(stages: readonly AidlcStage[]): { done: number; total: number; over: boolean } {
  const played = stages.filter((s) => !s.skip), done = played.filter((s) => s.mark === 'done' || s.mark === 'jumped').length;
  return { done, total: played.length, over: played.length > 0 && done === played.length };
}

/** PUR : du Markdown → des blocs. Titres, puces et listes numérotées, cases, citations ; des lignes qui se suivent
 *  font un paragraphe ; tout le reste (tableau, code) reste du texte, ligne à ligne. Borné : `MAX_MD_BLOCKS` blocs. */
export function mdBlocks(md: string): FBlock[] {
  const out: FBlock[] = []; let para: string[] = [], fence = false;
  const flush = (): void => { if (para.length) { out.push({ t: 'p', text: one(para.join(' ')) }); para = []; } };
  for (const raw of md.replace(/^﻿/, '').split(/\r?\n/)) {
    if (out.length >= MAX_MD_BLOCKS) break;
    const l = raw.trimEnd();
    if (/^\s*(```|~~~)/.test(l)) { flush(); fence = !fence; continue; }
    if (fence) { if (l.trim()) out.push({ t: 'p', text: l.slice(0, TEXT_MAX) }); continue; }
    if (!l.trim()) { flush(); continue; }
    const h = /^\s{0,3}#{1,6}\s+(.+?)\s*#*$/.exec(l), todo = /^\s*[-*+]\s+\[([ xX])\]\s+(.*)$/.exec(l), li = /^\s*(?:[-*+]|\d{1,3}[.)])\s+(.*)$/.exec(l), q = /^\s*>\s?(.*)$/.exec(l);
    if (h) { flush(); out.push({ t: 'h', text: one(h[1]) }); }
    else if (todo) { flush(); out.push({ t: 'todo', text: one(todo[2]), done: todo[1] !== ' ' }); }
    else if (li) { flush(); out.push({ t: 'li', text: one(li[1]) }); }
    else if (q) { flush(); if (q[1]!.trim()) out.push({ t: 'quote', text: one(q[1]) }); }
    else if (/^\s*\|/.test(l) || /^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { flush(); if (!/^[\s|:-]+$/.test(l) && /[^\s\-*_]/.test(l)) out.push({ t: 'p', text: one(l) }); }
    else para.push(l.trim());
  }
  flush();
  return out.filter((b) => b.text).slice(0, MAX_MD_BLOCKS);
}

/** Les questionnaires du plan (`files` marqués `questions`), lus sous le dossier du travail seulement. Un fichier
 *  trop gros, parti ou hors du dossier est passé. */
export async function readQuestionnaires(work: Pick<AidlcWork, 'dir' | 'files'>): Promise<Questionnaire[]> {
  const out: Questionnaire[] = [], root = resolve(work.dir);
  for (const f of work.files.filter((x) => x.questions).slice(0, MAX_QUESTIONNAIRES)) {
    const p = resolve(f.path), rel = relative(root, p);
    if (!rel || rel.startsWith('..') || resolve(root, rel) !== p || rel.split(sep).includes('..')) continue;
    try {
      const st = await stat(p);
      if (!st.isFile() || st.size > MAX_QUESTIONNAIRE_BYTES) continue;
      out.push({ path: rel.split(sep).join('/'), stage: f.stage, unit: f.unit, text: await readFile(p, 'utf8') });
    } catch { /* parti entre-temps : passé */ }
  }
  return out;
}

const DECISION: Record<string, () => string> = {
  valide: () => T('validé', 'approved'), 'valide-reserve': () => T('validé sous réserve', 'approved with a reservation'),
  refuse: () => T('refusé', 'refused'), 'a-preciser': () => T('à préciser', 'needs clarifying'),
};
const CHANNEL: Record<string, () => string> = {
  teams: () => 'Teams', mail: () => T('email', 'email'), inbound: () => 'Teams', ticket: () => T('note sur le ticket', 'note on the ticket'), relayed: () => T('rapporté de vive voix', 'reported verbally'),
};
const PENDING: Record<string, () => string> = {
  attendue: () => T('réponse attendue', 'answer expected'), 'non-qualifiee': () => T('réponse reçue, pas encore enregistrée', 'answer received, not recorded yet'),
  'sans-reponse': () => T('restée sans réponse', 'left unanswered'), 'a-preciser': () => T('précision demandée', 'clarification asked'), divergente: () => T('avis divergents', 'diverging opinions'),
};
const MARK: Record<string, () => string> = {
  todo: () => '', doing: () => T('en cours', 'in progress'), gate: () => T('à approuver', 'to approve'), revising: () => T('en révision', 'being revised'),
  done: () => T('terminée', 'done'), jumped: () => T('sautée', 'jumped'),
};
const label = (table: Record<string, () => string>, k: string | null | undefined): string => (k && Object.hasOwn(table, k) ? table[k]!() : one(k, 40));

/** Une décision rendue, en blocs : la question, puis qui a tranché quoi, la réserve et la citation. */
function decisionBlocks(v: FollowupQuestion): FBlock[] {
  const out: FBlock[] = [{ t: 'h', text: `${one(v.q, 20)} — ${one(v.question, 600)}` }];
  const answers = v.answers?.length ? v.answers : [{ validator: v.validator ?? '', decision: v.decision ?? '', reserve: v.reserve, channel: v.channel, at: v.at, quote: v.quote }];
  for (const a of answers) {
    out.push({ t: 'p', text: [`${label(DECISION, a.decision)}${a.validator ? ` — ${one(a.validator, 80)}` : ''}`, label(CHANNEL, a.channel), day(a.at)].filter(Boolean).join(' · ') });
    if (a.reserve) out.push({ t: 'li', text: `${T('Réserve', 'Reservation')} : ${one(a.reserve, 600)}` });
    if (a.quote) out.push({ t: 'quote', text: one(a.quote, 600) });
  }
  if (v.hd) out.push({ t: 'p', text: `${T('Ticket', 'Ticket')} : ${one(v.hd, 40)}` });
  return out;
}
/** Une question encore attendue, en blocs. */
function pendingBlocks(v: FollowupQuestion): FBlock[] {
  const out: FBlock[] = [{ t: 'h', text: `${one(v.q, 20)} — ${one(v.question, 600)}` }];
  const who = v.to ? `${T('posée à', 'asked to')} ${one(v.to, 80)}` : '', when = v.expectedAt ? `${T('le', 'on')} ${day(v.expectedAt)}` : '';
  out.push({ t: 'p', text: [label(PENDING, v.state), [who, when].filter(Boolean).join(' ')].filter(Boolean).join(' · ') });
  if (v.state === 'a-preciser' && v.reserve) out.push({ t: 'li', text: `${T('Demande', 'Request')} : ${one(v.reserve, 600)}` });
  if (v.state === 'a-preciser' && v.ball) out.push({ t: 'li', text: v.ball === 'ours' ? T('Le collègue attend notre précision.', 'The colleague waits for our clarification.') : T('Précision donnée : sa réponse est de nouveau attendue.', 'Clarification given: their answer is expected again.') });
  if (v.state === 'divergente') for (const a of v.answers ?? []) out.push({ t: 'li', text: `${one(a.validator, 80)} : ${label(DECISION, a.decision)}${a.reserve ? ` — ${one(a.reserve, 300)}` : ''}` });
  return out;
}

/** PUR : le document de suivi d'une session. `questions` : les questions du journal des validations (toutes, retirées
 *  comprises : elles sont écartées ici) ; `questionnaires` : ceux que `readQuestionnaires` a lus. */
export function followupDoc(s: FollowupSession, questions: readonly FollowupQuestion[], questionnaires: readonly Questionnaire[]): FollowupDoc {
  const a = s.aidlc ?? null, live = questions.filter((v) => v.state !== 'retiree');
  const settled = live.filter((v) => v.state === 'tranchee'), pending = live.filter((v) => v.state !== 'tranchee');
  const prog = a ? progressOf(a.stages) : null;
  const session = one(s.title ?? s.name ?? '', 200), ticket = one(s.topicHd ?? '', 40) || null, pr = one(s.prUrl ?? '', 300) || null;
  const title = a ? `${a.label ? one(a.label, 24) : 'AI-DLC'} · ${one(a.intent, 80)}` : session || s.sessionId;
  const props: FollowupProps = {
    ticket, phase: a ? one(a.phase, 80) : '', progress: prog?.total ? `${prog.done}/${prog.total}` : '', pending: pending.length,
    state: pending.length ? 'waiting' : prog?.over ? 'done' : 'running', session, pr,
  };

  const brief: FBlock[] = [];
  if (a) {
    if (a.project) brief.push({ t: 'p', text: one(a.project, 240) });
    brief.push({ t: 'li', text: `${T('Travail', 'Work')} : ${one(a.intent, 80)}${[a.scope, a.plan].filter(Boolean).length ? ` (${[a.scope, a.plan].filter(Boolean).map((x) => one(x, 80)).join(', ')})` : ''}` });
    if (a.phase || a.stage) brief.push({ t: 'li', text: `${T('Phase', 'Phase')} : ${one(a.phase, 80) || '—'}${a.stage ? ` · ${T('étape', 'stage')} ${one(a.stage, 80)}` : ''}${a.unit ? ` · ${T('unité', 'unit')} ${one(a.unit, 80)}` : ''}` });
    if (prog?.total) brief.push({ t: 'li', text: `${T('Avancement', 'Progress')} : ${prog.done}/${prog.total} ${T('étapes', 'stages')}${prog.over ? ` — ${T('plan terminé', 'plan finished')}` : ''}` });
  }
  if (session) brief.push({ t: 'li', text: `${T('Session', 'Session')} : ${session}` });
  if (s.topic && one(s.topic, 200) !== session) brief.push({ t: 'li', text: `${T('Sujet en cours', 'Current topic')} : ${one(s.topic, 200)}` });
  if (ticket) brief.push({ t: 'li', text: `${T('Ticket', 'Ticket')} : ${ticket}` });
  if (pr) brief.push({ t: 'li', text: `${T('Pull request', 'Pull request')} : ${pr}` });
  brief.push({ t: 'li', text: `${T('Questions au métier', 'Questions to the business')} : ${pending.length} ${T('en attente', 'pending')}, ${settled.length} ${T('tranchées', 'settled')}` });

  const sections: FSection[] = [{ id: 'brief', title: T('En bref', 'In short'), items: [item('brief', brief)] }];
  sections.push({ id: 'pending', title: T('Questions en attente', 'Pending questions'), items: pending.map((v) => item(`q:${v.key}`, pendingBlocks(v))) });
  sections.push({ id: 'decisions', title: T('Décisions', 'Decisions'), items: settled.map((v) => item(`q:${v.key}`, decisionBlocks(v))) });

  if (a) {
    // Une entrée par phase jouée : une étape qui avance ne réécrit que sa phase.
    const phases = [...new Set(a.stages.map((x) => x.phase))];
    sections.push({ id: 'plan', title: T('Plan', 'Plan'), items: phases.map((ph) => {
      const played = a.stages.filter((x) => x.phase === ph && !x.skip), skipped = a.stages.filter((x) => x.phase === ph && x.skip).length;
      const blocks: FBlock[] = [{ t: 'h', text: `${one(ph, 80)}${skipped ? ` (${skipped} ${T('non jouées', 'not played')})` : ''}` }];
      for (const st of played) { const m = label(MARK, st.mark); blocks.push({ t: 'todo', text: `${st.slug}${m && st.mark !== 'done' ? ` — ${m}` : ''}`, done: st.mark === 'done' || st.mark === 'jumped' }); }
      return played.length ? item(`phase:${ph}`, blocks) : null;
    }).filter((x): x is FItem => x !== null) });
    sections.push({ id: 'questionnaires', title: T('Questionnaires', 'Questionnaires'), items: questionnaires.slice(0, MAX_QUESTIONNAIRES).map((qn) => {
      const blocks = mdBlocks(qn.text);
      return item(`file:${qn.path}`, [{ t: 'h', text: `${qn.unit ? `${one(qn.unit, 80)} / ` : ''}${one(qn.stage, 80)} — ${basename(qn.path)}` }, ...blocks]);
    }) });
  }

  const points = (s.points ?? []).filter((p) => p && p.text);
  sections.push({ id: 'points', title: T('Réserves et points ouverts', 'Caveats and open points'), items: points.map((p) => item(`point:${p.id}`,
    [{ t: 'li', text: `${p.kind === 'note' ? `${T('Réserve', 'Caveat')} : ` : p.kind === 'default' ? `${T('Tranché par défaut', 'Settled by default')} : ` : ''}${one(p.text, 600)}${p.wait ? ` (${T('attend', 'waits for')} ${one(p.wait, 120)})` : ''}${p.ticket ? ` — ${one(p.ticket, 40)}` : ''}` }])) });

  const tasks = s.tasks?.items ?? [];
  sections.push({ id: 'steps', title: T('Étapes', 'Steps'), items: tasks.map((t) => item(`task:${t.id}`, [
    { t: 'todo', text: `${one(t.text, 300)}${t.state === 'cur' ? ` — ${T('en cours', 'in progress')}` : ''}`, done: t.state === 'done' },
    ...(t.links?.pr ? [{ t: 'li' as const, text: `${T('Pull request', 'Pull request')} : ${one(t.links.pr, 300)}` }] : []),
  ])) });

  const kept = sections.filter((x) => x.items.length);
  return { v: 1, key: followupKey(s), sessionId: s.sessionId, title, props, sections: kept, sig: sigOf([title, props, kept.map((x) => [x.id, x.title, x.items.map((i) => [i.key, i.sig])])]) };
}
