// COMPTE RENDU À LA SESSION QUI A LANCÉ — `sd new … --report`.
//
// Une session qui en lance une autre (`sd new`) devait jusqu'ici l'attendre elle-même (`sd wait`, puis `sd read`) :
// un tour tenu ouvert, ou un compte rendu oublié. Avec `--report`, la demande est gardée ici (POST /api/new avec
// `reportTo`) et le serveur principal fait le reste, à chaque passage de sa boucle :
//   · la session lancée finit son premier tour → sa réponse est tapée dans la session qui l'a lancée, marquée comme
//     tout message d'une session (quiet.ts), puis la demande tombe : un seul compte rendu, la suite est une
//     conversation ordinaire (`sd send`, `sd ask`) ;
//   · elle se bloque sur une question ou une demande de permission → la session mère en est prévenue, une fois par
//     blocage : seule la personne peut répondre, et la mère peut le lui dire ;
//   · elle se ferme sans avoir répondu, ou n'apparaît jamais → la session mère est prévenue aussi.
// La session mère n'a donc rien à attendre ni à relire : elle finit son tour et est réveillée par le message.
//
// L'envoi est celui de la page (Actions.send) : jamais dans une boîte de dialogue ni par-dessus une invite déjà
// remplie — refusé, il est retenté plus tard ; mis en file par Claude Code quand la mère travaille. La liste est
// gardée sur disque (fusionner, c'est redéployer : le serveur redémarre) et une demande tombe au bout de 24 h.
import type { Session } from './state.ts';
import { T } from './i18n.ts';
import { FROM_SESSION_MARK } from './quiet.ts';
import { GUID, ieq, psString, readJson, setContentAtomic } from './util.ts';

export const REPORT_MAX_MS = 24 * 3600e3, REPORT_MAX = 60;
/** Délai laissé à une session lancée pour apparaître dans la liste avant de la dire jamais démarrée. */
export const REPORT_APPEAR_MS = 180_000;
/** Au repos depuis ce délai avant de rendre compte : le statut vient de changer, la réponse finit de s'écrire. */
export const REPORT_SETTLE_MS = 4000;
/** Au repos sans aucune réponse depuis le lancement : on attend ce délai (conversation encore en chargement) avant de le dire. */
export const REPORT_EMPTY_MS = 60_000;
/** Ce qui est repris de la réponse dans le message ; le reste se lit par `sd read`. */
export const REPORT_REPLY_MAX = 1500;

export interface ReportAsk { parent: string; at: number; seen?: boolean; blockedAt?: number }
export type ReportStep = { kind: 'wait'; seen?: true } | { kind: 'drop'; why: string | null } | { kind: 'send'; what: 'reply' | 'blocked' | 'closed' | 'never'; final: boolean };

/** Le sort de la demande `ask` posée pour la session lancée `child` (absente : pas ou plus ouverte), à rendre à
 *  `parent` (absente : fermée). Pure. */
export function reportStep(ask: ReportAsk, child: Session | undefined, parent: Session | undefined, now: number): ReportStep {
  if (now - ask.at > REPORT_MAX_MS) return { kind: 'drop', why: T('toujours pas de réponse après 24 h : demande abandonnée', 'still no reply after 24 h: request dropped') };
  if (!parent) return { kind: 'drop', why: child || !ask.seen ? T('la session qui l’a lancée est fermée : compte rendu non remis', 'the session that started it is closed: report not delivered') : null };
  if (!child) {
    if (ask.seen) return { kind: 'send', what: 'closed', final: true };
    return now - ask.at < REPORT_APPEAR_MS ? { kind: 'wait' } : { kind: 'send', what: 'never', final: true };
  }
  const seen = ask.seen ? {} : { seen: true as const };
  if (ieq(child.status, 'waiting')) return ask.blockedAt === Number(child.statusSince) ? { kind: 'wait', ...seen } : { kind: 'send', what: 'blocked', final: false };
  if (!ieq(child.status, 'idle')) return { kind: 'wait', ...seen };
  // Tour fini, travail en cours : un sous-agent d'arrière-plan écrit encore pour elle (bg-agents.ts).
  if (Array.isArray(child.scheduled) && (child.scheduled as { kind?: string }[]).some((j) => j.kind === 'agent')) return { kind: 'wait', ...seen };
  const idleFor = now - Number(child.statusSince || 0);
  if (idleFor < REPORT_SETTLE_MS) return { kind: 'wait', ...seen };
  // Rien écrit depuis le lancement : la conversation finit peut-être de se charger — on laisse une minute.
  const replied = Number((child as { replyAt?: unknown }).replyAt) > ask.at || (!('replyAt' in child) && !!psString(child.reply).trim());
  if (!replied && idleFor < REPORT_EMPTY_MS) return { kind: 'wait', ...seen };
  return { kind: 'send', what: 'reply', final: true };
}

const who = (s: Session | undefined, id: string): string =>
  `« ${psString(s?.title ?? s?.name).replace(/[«»]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80) || id.slice(0, 8)} » (${id.slice(0, 8)})`;

/** Le message tapé dans la session mère : marqué et signé de la session lancée, comme `sd send` (sd.ts, `wrap`). Pure. */
export function reportText(what: 'reply' | 'blocked' | 'closed' | 'never', childId: string, child: Session | undefined): string {
  const head = `${FROM_SESSION_MARK}${who(child, childId)} : `, id = childId.slice(0, 8);
  if (what === 'never') return head + T(`[compte rendu automatique] la session que tu as lancée n’apparaît pas après 3 min : son onglet attend peut-être une question (confiance du dossier) à laquelle seule la personne peut répondre. Dis-le-lui ; ne la relance pas.`,
    `[automatic report] the session you started is not listed after 3 min: its tab may be waiting on a question (folder trust) only the person can answer. Tell them; do not start it again.`);
  if (what === 'closed') return head + T(`[compte rendu automatique] la session que tu as lancée s’est fermée sans avoir rendu de réponse. Sa conversation reste lisible : sd read ${id}.`,
    `[automatic report] the session you started closed without giving a reply. Its conversation can still be read: sd read ${id}.`);
  if (what === 'blocked') return head + T(`[compte rendu automatique] la session que tu as lancée est bloquée sur une question ou une demande de permission : seule la personne peut y répondre. Dis-le-lui ; tu seras prévenue quand elle aura fini son tour.`,
    `[automatic report] the session you started is blocked on a question or a permission request: only the person can answer it. Tell them; you will be told when its turn is over.`);
  // Les retours à la ligne de la réponse voyagent en « ⏎ », comme ceux de `sd send` (sd.ts, `oneLine`).
  const reply = psString(child?.reply).replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').trim().replace(/\n{3,}/g, '\n\n').replace(/\n/g, ' ⏎ ').replace(/⏎ {2}⏎/g, '⏎ ⏎');
  if (!reply) return head + T(`[compte rendu automatique] la session que tu as lancée a fini son tour sans réponse écrite. Son écran : sd read ${id} --screen.`,
    `[automatic report] the session you started ended its turn without a written reply. Its screen: sd read ${id} --screen.`);
  const cut = reply.length > REPORT_REPLY_MAX;
  const sep = reply.includes(' ⏎ ') ? ' ⏎ ⏎ ' : ' ';   // réponse sur plusieurs lignes : l'en-tête à part, pour que son premier titre en reste un
  return head + T(`[compte rendu automatique, fin de son tour]${sep}${cut ? reply.slice(0, REPORT_REPLY_MAX) + '…' : reply}${cut ? ` [coupé — réponse entière : sd read ${id}]` : ''}`,
    `[automatic report, end of its turn]${sep}${cut ? reply.slice(0, REPORT_REPLY_MAX) + '…' : reply}${cut ? ` [cut — whole reply: sd read ${id}]` : ''}`);
}

/** Les demandes en attente, par identifiant de la session lancée, gardées dans `file`. */
export class Reports {
  readonly #file: string;
  #asks: Map<string, ReportAsk> | null = null;
  constructor(file: string) { this.#file = file; }

  #load(): Map<string, ReportAsk> {
    if (this.#asks) return this.#asks;
    const m = new Map<string, ReportAsk>(), j = readJson(this.#file);
    if (j && typeof j === 'object' && !Array.isArray(j)) for (const [k, v] of Object.entries(j as Record<string, Record<string, unknown> | null>)) {
      if (!GUID.test(k) || !v || typeof v !== 'object' || !GUID.test(psString(v.parent)) || typeof v.at !== 'number' || !Number.isFinite(v.at) || m.size >= REPORT_MAX) continue;
      m.set(k, { parent: psString(v.parent), at: v.at, ...(v.seen === true ? { seen: true } : {}), ...(typeof v.blockedAt === 'number' ? { blockedAt: v.blockedAt } : {}) });
    }
    return (this.#asks = m);
  }
  #save(): void { try { setContentAtomic(this.#file, JSON.stringify(Object.fromEntries(this.#load()))); } catch { /* gardé en mémoire */ } }

  entries(): [string, ReportAsk][] { return [...this.#load()]; }
  /** Pose la demande : `child` rendra compte à `parent`. Refusée (false) : identifiants invalides, la même session, ou liste pleine. */
  set(child: string, parent: string, now: number): boolean {
    const c = child.toLowerCase(), p = parent.toLowerCase(), m = this.#load();
    if (!GUID.test(c) || !GUID.test(p) || c === p || (!m.has(c) && m.size >= REPORT_MAX)) return false;
    m.set(c, { parent: p, at: now }); this.#save();
    return true;
  }
  /** Note ce que la boucle a constaté (session vue, blocage déjà signalé). */
  mark(child: string, more: Partial<Pick<ReportAsk, 'seen' | 'blockedAt'>>): void {
    const a = this.#load().get(child); if (!a) return;
    Object.assign(a, more); this.#save();
  }
  drop(child: string): void { if (this.#load().delete(child)) this.#save(); }
  /** Passation : la session `from` laisse la place à `to` — comme session lancée, et comme session à qui rendre compte. */
  move(from: string, to: string, keep = false): void {
    const m = this.#load(); let changed = false;
    const own = m.get(from);
    if (own) { m.delete(from); if (own.parent !== to && !(keep && m.has(to))) m.set(to, own); changed = true; }
    for (const [k, a] of m) if (a.parent === from) { if (k === to) m.delete(k); else a.parent = to; changed = true; }
    if (changed) this.#save();
  }
}
