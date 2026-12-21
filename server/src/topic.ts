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
// Un sujet qui redit le titre n'est pas montré. Une pull request ne compte que si son titre S'ÉLOIGNE du titre de la
// session — aucun mot en commun (sameSubject) : le lot suivant du même chantier n'est pas un changement de sujet — et
// si elle est bien celle de la session : une pull request que plusieurs sessions portent à la fois (`shared`) leur
// vient de la branche du dossier où elles tournent, pas de leur travail. Tout est pur ici : testé sans transcript.

/** Ce que la page montre à côté du titre. `ref` : la pull request (« #12 ») ou le ticket d'où vient le texte. */
export interface Topic { text: string; from: 'pr' | 'ticket' | 'recap'; ref?: string }
export interface TopicInput {
  title: string | null;
  /** Dernier ticket cité dans les messages tapés (référence complète), et son titre s'il est connu. */
  ticket?: { ref: string; title: string | null } | null;
  /** Pull request courante. `later` : la session en a lié une autre avant elle. `shared` : plusieurs sessions la
   *  portent à la fois — elle ne dit rien de celle-ci. */
  pr?: { n: number; title: string | null; open: boolean; later: boolean; shared?: boolean } | null;
  /** Dernier résumé écrit par Claude Code. */
  recap?: string | null;
  /** Nombre de messages tapés dans la session par la personne. */
  prompts?: number;
}
/** Passé ce nombre de messages tapés, une session sans autre signe montre son dernier résumé. */
export const TOPIC_LONG = 20;
/** Longueur du sujet tiré d'un résumé. */
export const TOPIC_MAX = 90;
/** À partir de ce nombre de sessions qui portent la même pull request courante, elle n'est le sujet d'aucune. */
export const PR_SHARED = 3;

const flat = (s: string | null | undefined): string => String(s ?? '').replace(/\s+/g, ' ').trim();
const fold = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Mots vides d'un titre : articles et prépositions, types de commit conventionnel, mots de découpage. */
const STOP = new Set('feat fix chore docs refactor test perf build ci style revert pour avec dans des les une sur par que qui est aux pas plus the and for with from into that this not its lot suite'.split(' '));
/** Mots qui portent le sens d'un titre : sans accents, 3 lettres au moins, ni mot vide ni nombre, réduits à leurs 5
 *  premières lettres (pluriels, conjugaisons). Pure. */
export function subjectWords(text: string | null | undefined): string[] {
  const w = String(text ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/[^a-z0-9]+/);
  return [...new Set(w.filter((x) => x.length >= 3 && !STOP.has(x) && !/^d+$/.test(x)).map((x) => x.slice(0, 5)))];
}
/** Deux titres parlent-ils du même sujet ? Oui dès qu'ils ont un mot de sens en commun. Pure. */
export function sameSubject(a: string | null | undefined, b: string | null | undefined): boolean {
  const wb = new Set(subjectWords(b));
  return subjectWords(a).some((x) => wb.has(x));
}

/** Première phrase d'un résumé, coupée à `max` caractères sur un mot. Pure. */
export function recapHead(text: string | null | undefined, max = TOPIC_MAX): string {
  const t = flat(text); if (!t) return '';
  const m = /^(.+?[.!?…])(?=\s+\S)/u.exec(t);
  const s = m && m[1]!.length >= 12 ? m[1]!.replace(/\.$/, '') : t;
  return cutWords(s, max);
}
/** Texte coupé à `max` caractères sur un mot, « … » au bout s'il a été coupé. Pure. */
export function cutWords(s: string, max: number): string {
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
  const pr = i.pr && i.pr.later && !i.pr.shared ? i.pr : null;
  const ofPr = (): Topic | null => { const t = flat(pr?.title); return pr && t && !says(t) && !sameSubject(title, t) ? { text: t, from: 'pr', ref: `#${pr.n}` } : null; };
  const ofTicket = (): Topic | null => { const t = flat(tk?.title); return tk && t && !says(t) ? { text: t, from: 'ticket', ref: tk.ref } : null; };
  const found = (pr?.open ? ofPr() : null) ?? ofTicket() ?? (pr && !pr.open ? ofPr() : null);
  if (found) return found;
  // Une pull request du même sujet que le titre n'est pas un signe de changement.
  const moved = !!tk || (!!pr && !sameSubject(title, pr.title));
  if (!moved && (i.prompts ?? 0) < TOPIC_LONG) return null;
  const r = recapHead(i.recap);
  return r && !says(r) ? { text: r, from: 'recap' } : null;
}

/** Le début des messages que les veilleurs (Teams, Notion) écrivent dans une session : l'emoji ET les mots, pour ne pas
 *  écarter un titre que la personne a choisi avec le même emoji. */
const WATCHER_RX = /^\s*(?:🧵 (?:La fiche de|Fiche de|Reprise |Une tâche de ce ticket)|📄 (?:La page|Page) Notion|💬 (?:Réponse |Nouveau commentaire|\d+ nouveaux commentaires)|🔔 Relance |📥 (?:Demande|Suite) |🔗 (?:Fil |Conversation |Suite |.{1,60} te confie ))/u;
/** Ce texte est-il un message d'un veilleur, ou un titre que Claude Code en a tiré ? Il ne nomme pas le travail. Pure. */
export const isWatcherText = (v: unknown): boolean => typeof v === 'string' && WATCHER_RX.test(v);

/** Ce qui peut nommer une session sans titre. */
export interface StopgapInput {
  pr?: { n: number; title: string | null; shared?: boolean } | null;
  ticket?: { ref: string; title: string | null } | null;
  recap?: string | null;
  /** Premier message tapé par la personne. */
  firstPrompt?: string | null;
}
/** Longueur d'un titre de secours tiré d'un message. */
export const STOPGAP_PROMPT_MAX = 60;

/** Titre de secours d'une session que Claude Code n'a pas titrée : il n'écrit pas toujours de ligne ai-title, et le
 *  nom qu'il donne en attendant (« backend-0a » : le dossier et deux caractères, `nameSource: "derived"`) ne dit rien
 *  du travail. Dans l'ordre : la pull request courante (pas celle que plusieurs sessions portent : elle vient de la
 *  branche du dossier), le ticket cité, la première phrase du dernier résumé, le début du premier message tapé, sans
 *  ses adresses, ses balises ni une commande (« /clear »). null : rien de tout cela. Pure. */
export function stopgapTitle(i: StopgapInput): string | null {
  const pr = i.pr && !i.pr.shared ? flat(i.pr.title) : '';
  if (pr) return cutWords(pr, TOPIC_MAX);
  if (i.ticket && i.ticket.ref) { const t = flat(i.ticket.title); return t ? `${i.ticket.ref} — ${t}` : i.ticket.ref; }
  const r = recapHead(i.recap); if (r) return r;
  const p = flat(String(i.firstPrompt ?? '').replace(/<([\w-]+)[^>]*>[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]*>/g, ' ').replace(/\bhttps?:\/\/\S+/g, ' '));
  return p && !p.startsWith('/') && /\p{L}{3}/u.test(p) ? recapHead(p, STOPGAP_PROMPT_MAX) : null;
}
