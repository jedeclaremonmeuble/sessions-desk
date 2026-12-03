// SUJET ACTUEL D'UNE SESSION — Claude Code écrit le titre d'une session (ai-title) à son premier message et le recopie
// ensuite tel quel : une session qui a enchaîné plusieurs sujets garde le titre du premier. Rien n'est écrit dans la
// session pour corriger cela : la page montre, à côté du titre, de quoi elle parle maintenant.
//
// D'où vient ce sujet, dans l'ordre :
//   1. la pull request courante, encore ouverte, quand la session en a lié une autre avant elle : son titre ;
//   2. le dernier ticket cité dans ses messages tapés, quand le titre ne le cite pas : le titre du ticket ;
//   3. la pull request courante déjà mergée ou fermée, dans le même cas qu'en 1 ;
//   4. à défaut, le dernier résumé que Claude Code a écrit de la session (retour d'absence, « /recap »), réduit à sa
//      première phrase — quand un des signes ci-dessus existe sans titre connu, ou quand la session est longue.
// Un sujet qui redit le titre n'est pas montré. Tout est pur ici : testé sans transcript.

/** Ce que la page montre à côté du titre. `ref` : la pull request (« #12 ») ou le ticket d'où vient le texte. */
export interface Topic { text: string; from: 'pr' | 'ticket' | 'recap'; ref?: string }
export interface TopicInput {
  title: string | null;
  /** Dernier ticket cité dans les messages tapés (référence complète), et son titre s'il est connu. */
  ticket?: { ref: string; title: string | null } | null;
  /** Pull request courante. `later` : la session en a lié une autre avant elle. */
  pr?: { n: number; title: string | null; open: boolean; later: boolean } | null;
  /** Dernier résumé écrit par Claude Code. */
  recap?: string | null;
  /** Nombre de messages tapés dans la session par la personne. */
  prompts?: number;
}
/** Passé ce nombre de messages tapés, une session sans autre signe montre son dernier résumé. */
export const TOPIC_LONG = 20;
/** Longueur du sujet tiré d'un résumé. */
export const TOPIC_MAX = 90;

const flat = (s: string | null | undefined): string => String(s ?? '').replace(/\s+/g, ' ').trim();
const fold = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Première phrase d'un résumé, coupée à `max` caractères sur un mot. Pure. */
export function recapHead(text: string | null | undefined, max = TOPIC_MAX): string {
  const t = flat(text); if (!t) return '';
  const m = /^(.+?[.!?…])(?=\s+\S)/u.exec(t);
  const s = m && m[1]!.length >= 12 ? m[1]!.replace(/\.$/, '') : t;
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1), sp = cut.lastIndexOf(' ');
  return (sp > max / 2 ? cut.slice(0, sp) : cut).replace(/[\s,;:]+$/, '') + '…';
}

/** Le résumé que porte une ligne de transcript : ligne `away_summary`, ou sortie de la commande « /recap ». null :
 *  aucune. Le même texte cité dans un message n'en est pas un (la ligne est lue comme du JSON). Pure. */
export function recapOfLine(line: string): string | null {
  const away = line.includes('"subtype":"away_summary"');
  if (!away && !line.includes('"commandRun":{"command":"recap"')) return null;
  let j: { type?: unknown; subtype?: unknown; content?: unknown; commandRun?: { command?: unknown } | null };
  try { j = JSON.parse(line); } catch { return null; }
  if (!j || j.type !== 'system' || typeof j.content !== 'string') return null;
  let t: string;
  if (j.subtype === 'away_summary') t = j.content;
  else if (j.subtype === 'local_command' && j.commandRun?.command === 'recap') t = j.content.replace(/^\s*<local-command-stdout>/, '').replace(/<\/local-command-stdout>\s*$/, '');
  else return null;
  t = flat(t.replace(/\s*\(turn off recaps in \/config\)\s*$/, ''));
  return t ? t.slice(0, 600) : null;
}

/** Le sujet actuel à montrer à côté du titre ; null : le titre suffit. Pure. */
export function currentTopic(i: TopicInput): Topic | null {
  const title = flat(i.title), ft = fold(title);
  const says = (text: string): boolean => { const f = fold(text); return !f || (!!ft && (ft === f || ft.includes(f))); };
  const tk = i.ticket && i.ticket.ref && !title.toUpperCase().includes(i.ticket.ref.toUpperCase()) ? i.ticket : null;
  const pr = i.pr && i.pr.later ? i.pr : null;
  const ofPr = (): Topic | null => { const t = flat(pr?.title); return pr && t && !says(t) ? { text: t, from: 'pr', ref: `#${pr.n}` } : null; };
  const ofTicket = (): Topic | null => { const t = flat(tk?.title); return tk && t && !says(t) ? { text: t, from: 'ticket', ref: tk.ref } : null; };
  const found = (pr?.open ? ofPr() : null) ?? ofTicket() ?? (pr && !pr.open ? ofPr() : null);
  if (found) return found;
  if (!tk && !pr && (i.prompts ?? 0) < TOPIC_LONG) return null;
  const r = recapHead(i.recap);
  return r && !says(r) ? { text: r, from: 'recap' } : null;
}
