// TOURS SANS NOUVEAUTÉ — une session inactive revient « à relire » à chaque fin de tour, or tous les tours ne sont pas
// lancés par toi. Deux d'entre eux n'apportent rien à lire :
//   · le RÉVEIL PROGRAMMÉ (boucle de surveillance) dont la réponse finale est la même qu'au tour d'avant
//     (« Rien de nouveau… » toutes les 15 min) ;
//   · la RELANCE du veilleur (« 🔔 Relance Teams 1/2 — … ») : la session relance le collègue, rien n'est attendu de toi.
// Tout le reste ramène la session : ton message, la réponse d'un collègue, une tâche de fond terminée, un réveil qui
// dit autre chose que la fois d'avant. Dans le doute (fenêtre de lecture coupée, ligne illisible) : le tour compte.
import { netTrim } from './util.ts';

/** Début de la ligne qu'injecte le veilleur pour faire relancer un collègue (Teams ou email). */
export const RELANCE_MARK = '🔔 Relance ';
const PASTED_RX = /^<pasted_content[^>]*>\s*/;

/** Début de la ligne qu'une session tape dans une autre par la commande `sd` (src/sd.ts, même texte : ce fichier-là
 *  se copie seul dans la skill et n'importe rien). Suivi du titre et du début d'identifiant de l'expéditrice. */
export const FROM_SESSION_MARK = '📨 Session ';
/** Le texte vient-il d'une autre session ? Ce n'est pas la personne : il ne marque pas « vue » une réponse qu'elle n'a
 *  pas encore lue. Ce n'est pas non plus une relance : le tour qu'il déclenche compte comme une nouveauté. */
export function isFromSession(text: string): boolean { return netTrim(text).replace(PASTED_RX, '').startsWith(FROM_SESSION_MARK + '«') || netTrim(text).replace(PASTED_RX, '').startsWith(FROM_SESSION_MARK + '('); }

/** Même question pour une ligne de `history.jsonl` : Claude Code y remplace le début d'une longue ligne collée par
 *  « [Pasted text #N] » et garde le texte dans `pastedContents` ; la marque est alors dans le collage. PURE. */
export function isHistoryFromSession(display: string, pasted: unknown): boolean {
  const m = /^\s*\[Pasted text #(\d+)[^\]]*\]/.exec(display);
  if (!m) return isFromSession(display);
  const c = pasted && typeof pasted === 'object' ? (pasted as Record<string, { content?: unknown } | null>)[m[1]!]?.content : null;
  return typeof c === 'string' && isFromSession(c);
}

/** Un même texte reçu par au moins ce nombre de sessions, en moins de ce délai, est une DIFFUSION. */
export const BROADCAST_SESSIONS = 3, BROADCAST_WINDOW_MS = 10 * 60_000;
/** Les lignes de `history.jsonl` (par leur rang) qui sont une diffusion : le même texte, tapé dans plusieurs sessions
 *  presque en même temps (une consigne envoyée à toutes, par la page ou par un outil qui ne pose pas la marque). Comme
 *  un message d'une autre session, elle ne dit pas le sujet de celle qui la reçoit. Les textes se comparent sans leurs
 *  « [Pasted text #N] », dont le numéro change d'une session à l'autre. Le même texte repris dans d'autres sessions à
 *  des jours d'écart (relancer un travail sur le même ticket) n'en est pas une. Une ligne sans heure ne compte pas. PURE. */
export function broadcastRows(rows: readonly { sid: string; at: unknown; display: string }[]): Set<number> {
  const groups = new Map<string, { i: number; sid: string; at: number }[]>();
  rows.forEach((r, i) => {
    if (typeof r.at !== 'number' || !Number.isFinite(r.at)) return;
    const k = r.display.replace(/\[Pasted text #\d+[^\]]*\]/g, '').trim(); if (!k) return;
    let g = groups.get(k); if (!g) groups.set(k, g = []);
    g.push({ i, sid: r.sid, at: r.at });
  });
  const out = new Set<number>();
  for (const g of groups.values()) {
    if (g.length < BROADCAST_SESSIONS || new Set(g.map((x) => x.sid)).size < BROADCAST_SESSIONS) continue;
    g.sort((a, b) => a.at - b.at);
    for (let a = 0, b = 0; a < g.length; a++) {
      while (b < g.length && g[b]!.at - g[a]!.at <= BROADCAST_WINDOW_MS) b++;
      const win = g.slice(a, b);
      if (new Set(win.map((x) => x.sid)).size >= BROADCAST_SESSIONS) for (const x of win) out.add(x.i);
    }
  }
  return out;
}

/** Le texte est-il une relance du veilleur ? (Claude Code enveloppe parfois une longue ligne collée.) */
export function isRelance(text: string): boolean { return netTrim(text).replace(PASTED_RX, '').startsWith(RELANCE_MARK); }

interface Turn { relance: boolean; scheduled: boolean; reply: string; end: number }
const norm = (s: string): string => s.replace(/\s+/g, ' ').trim();

/** Texte d'un déclencheur de tour (message, réveil, notification) ; null pour un simple retour d'outil. */
function triggerText(content: unknown): string | null {
  if (typeof content === 'string') return netTrim(content) ? content : null;
  if (!Array.isArray(content)) return null;
  const t = content.filter((b) => b && typeof b === 'object' && (b as { type?: unknown }).type === 'text').map((b) => String((b as { text?: unknown }).text ?? '')).join(' ');
  return netTrim(t) ? t : null;
}

/**
 * Fin du dernier tour QUI APPORTE QUELQUE CHOSE, lue dans la fin du transcript (lignes dans l'ordre du fichier) :
 *   · null  — le dernier tour compte : l'horodatage de statut de la session fait foi ;
 *   · { at } — le ou les derniers tours sont sans nouveauté ; `at` (ms) est la fin du dernier tour qui comptait,
 *     0 s'il est hors de la fenêtre lue. La session n'est « à relire » que si `at` est après le dernier « vu ».
 */
export function lastNewsAt(lines: string[]): { at: number; why: 'relance' | 'réveil' } | null {
  let i = lines.length - 1;
  // Tour précédent, lu à reculons : sa dernière réponse, puis ce qui l'a lancé.
  const prevTurn = (): Turn | null => {
    let reply = ''; let end = 0;
    for (; i >= 0; i--) {
      const l = lines[i]!;
      if (!l.startsWith('{"parentUuid"') || l.includes('"isSidechain":true')) continue;
      const isA = l.includes('"type":"assistant"'); const isU = l.includes('"type":"user"');
      if (!isA && !isU) continue;
      if (isA && (reply || !l.includes('"type":"text"'))) continue;
      let j: { type?: unknown; isSidechain?: unknown; timestamp?: unknown; turnOrigin?: unknown; wakeupSource?: unknown; message?: { content?: unknown } };
      try { j = JSON.parse(l); } catch { continue; }
      if (j.isSidechain) continue;
      const at = Date.parse(String(j.timestamp ?? '')) || 0;
      if (j.type === 'assistant') {
        const c = j.message?.content;
        const texts = Array.isArray(c) ? c.filter((b) => b && typeof b === 'object' && (b as { type?: unknown }).type === 'text') : [];
        const t = texts.length ? norm(String((texts[texts.length - 1] as { text?: unknown }).text ?? '')) : '';
        if (t) { reply = t; end = at; }
      } else if (j.type === 'user') {
        const t = triggerText(j.message?.content);
        if (t === null) continue;
        i--;
        return { relance: isRelance(t), scheduled: j.turnOrigin === 'scheduled' || Boolean(j.wakeupSource), reply, end: end || at };
      }
    }
    return null;
  };
  let cur = prevTurn();
  let why: 'relance' | 'réveil' | null = null;
  while (cur) {
    const prev = prevTurn();
    const quiet = cur.relance ? 'relance' : cur.scheduled && prev !== null && cur.reply !== '' && cur.reply === prev.reply ? 'réveil' : null;
    if (!quiet) return why ? { at: cur.end, why } : null;
    why ??= quiet;
    cur = prev;
  }
  return why ? { at: 0, why } : null;
}

/** Heure (ms) de la dernière réponse de l'agent dans la fin du transcript, 0 si la fenêtre lue n'en porte aucune. */
export function lastReplyAt(lines: string[]): number {
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i]!;
    if (!l.startsWith('{"parentUuid"') || !l.includes('"type":"assistant"') || l.includes('"isSidechain":true')) continue;
    let j: { type?: unknown; isSidechain?: unknown; timestamp?: unknown };
    try { j = JSON.parse(l); } catch { continue; }
    if (j.type !== 'assistant' || j.isSidechain) continue;
    const at = Date.parse(String(j.timestamp ?? '')) || 0;
    if (at) return at;
  }
  return 0;
}

/**
 * Fin de tour à comparer à la marque « vu ». Un process qui vient de démarrer (relance après un changement de compte,
 * réouverture, reprise à la main) écrit « au repos » à son heure de démarrage : ce n'est pas une fin de tour, et une
 * session déjà vue ne doit pas revenir « à relire » pour autant. Tant que le process n'a rien répondu — la dernière
 * réponse du transcript (`replyAt`) date d'avant son démarrage — c'est elle qui fait foi. Sans réponse connue
 * (session neuve, fenêtre de lecture coupée) ou sans heure de démarrage : l'horodatage de statut, comme avant. Pure.
 */
export function turnEndOf(since: number, startedAt: number, replyAt: number): number {
  return replyAt > 0 && startedAt > replyAt && since >= startedAt ? replyAt : since;
}
