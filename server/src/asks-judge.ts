// JUGE « attend l’utilisateur ? » : à la fin d'un tour, un petit modèle lit la fin du dernier message d'une session et dit si
// elle attend quelque chose de l'utilisateur (décision, go, mot à taper, essai à faire, proposition à accepter) ou si
// c'est un compte rendu / une attente de tiers. Il remplace l'heuristique `asks()` de la page, qui rate les formes
// non prévues (« I'll do it when you give the go », « Une fois ces deux essais faits, je… », « Je peux regarder… ») et
// rangeait ces sessions « à relire » — puis dans ⏳ Attente Teams si elles avaient aussi écrit à un collègue.
//
// Un appel par (session, fin de message) : verdict mis en cache en mémoire et sur disque, la page garde `asks()` tant
// qu'il n'est pas là (ou si le modèle échoue : quota épuisé, réseau). Appels asynchrones, au plus 2 à la fois — le
// serveur ne se bloque jamais dessus. Serveur en écriture seulement, hors --no-background (tests).
//
// PROPOSITION DE REPLI : quand la session attend l'utilisateur, le même appel rend aussi la réponse la plus probable
// (`reponse`). La page la montre seulement si Claude Code n'a pas affiché sa propre proposition de prompt — il n'en
// génère pas quand son terminal n'a pas le focus à la fin du tour, ce qui est le cas quand on travaille depuis la page
// (cadrage de la proposition de repli, dans docs/).
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync } from 'node:fs';

/** `offer` : le message ne fait que PROPOSER une suite, rien n'attend l'utilisateur (présent avec `v` vrai seulement). */
export interface AskVerdict { v: boolean; why: string; at: number; reply?: string; offer?: boolean }
interface Entry { key: string; verdict?: AskVerdict; fails: number; nextTry: number }

export const ASK_PROMPT_VERSION = 7;
/** Question posée au modèle. `lastPrompt` : le dernier prompt de l'utilisateur, pour la langue et le style de la
 *  proposition de repli. Pure : testée. */
export function askPrompt(reply: string, lastPrompt = ''): string {
  const last = lastPrompt.trim().slice(0, 300).replace(/<\/?(message|dernier_prompt)>/gi, '');
  return [
    'Tu tries des sessions de travail. Entre les balises <message>, la FIN du dernier message qu\'un assistant de code a écrit à son utilisateur.',
    'Question : QUI doit agir maintenant pour que le travail avance ? Ne juge que le texte entre les balises.',
    '"utilisateur" si le message lui pose une question, lui demande un go / un accord / une validation, lui dit quoi taper,',
    'lui demande de faire un essai ou une action, ou lui propose quelque chose à accepter ou refuser (« je peux … »).',
    '"tiers" si la suite attend seulement la réponse d\'une autre personne nommée (collègue), sans rien demander à l\'utilisateur.',
    'Une OFFRE en fin de message (« je peux … », « … si tu veux », « veux-tu que … ») compte "utilisateur", même si le début',
    'est un compte rendu ou dit que rien n\'est exigé : la réponse probable est de l\'accepter (« Je peux préparer ce message',
    'si tu veux » → "prépare le message").',
    '"personne" si c\'est un compte rendu de travail fini, ou si ce qui reste est seulement mentionné pour plus tard.',
    'Si le message demande quelque chose à l\'utilisateur ET attend un tiers, réponds "utilisateur".',
    'Si "utilisateur", ajoute "offre" : true quand le travail demandé est fini et que le message ne fait que PROPOSER un',
    'supplément facultatif (« je peux aussi … si tu veux ») ; false dès qu\'il reste une question, un choix, un go, une',
    'validation ou un geste attendu de lui, même accompagné d\'une offre.',
    'Si "utilisateur" ET que sa réponse la plus probable est évidente (un go demandé, une seule action proposée, une option',
    'recommandée), ajoute "reponse" : ce qu\'il taperait, 1 à 12 mots, une seule phrase, sans question ni politesse, dans la',
    'langue et le style de son dernier prompt (« go », « oui », « go option 2 », « commit et ouvre la PR »). Plusieurs go',
    'demandés ENSEMBLE, sans alternative entre eux (« Ce qui attend ton go : 1. le merge 2. la bascule ») : la réponse',
    'évidente les accorde tous (« go les 2 », « go pour tout »). Si le choix n\'est pas évident (plusieurs options AU CHOIX',
    'sans préférence, information que lui seul connaît) : "reponse": "".',
    'Réponds UNIQUEMENT par une ligne JSON, la raison d\'abord : {"raison": "<10 mots au plus>", "qui": "utilisateur"|"tiers"|"personne", "offre": true|false, "reponse": "<texte ou vide>"}',
    '',
    ...(last ? ['<dernier_prompt>', last, '</dernier_prompt>'] : []),
    '<message>',
    reply.slice(-1200).replace(/<\/?(message|dernier_prompt)>/gi, ''),
    '</message>',
  ].join('\n');
}
/** Forme d'une proposition de repli, mêmes bornes que celles de Claude Code : 12 mots au plus, moins de 100 caractères,
 *  une phrase, pas une question. Pas de commande « / » non plus : une commande ne se devine pas. Rend le texte
 *  nettoyé, ou null. Pure : testée. */
export function replyGuess(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim().replace(/^[«"“\s]+|[»"”\s]+$/g, '');
  if (!s || s.length >= 100 || /[\r\n]/.test(s) || s.startsWith('/') || /[?？]$/.test(s)) return null;
  if (s.split(/\s+/).length > 12 || /[.!?]\s+\p{Lu}/u.test(s)) return null;
  return s;
}
/** Lit la réponse du modèle. Pure : testée. undefined = illisible. */
export function parseAskAnswer(out: string | undefined): { v: boolean; why: string; reply?: string; offer?: boolean } | undefined {
  if (!out) return undefined;
  const m = /\{[\s\S]*?\}/.exec(out); if (!m) return undefined;
  try {
    const j = JSON.parse(m[0]) as { qui?: unknown; raison?: unknown; reponse?: unknown; offre?: unknown };
    if (j.qui !== 'utilisateur' && j.qui !== 'tiers' && j.qui !== 'personne') return undefined;
    const reply = j.qui === 'utilisateur' ? replyGuess(j.reponse) : null;
    return { v: j.qui === 'utilisateur', why: (j.qui === 'utilisateur' ? '' : j.qui + ' : ') + String(j.raison ?? '').slice(0, 120), ...(reply ? { reply } : {}), ...(j.qui === 'utilisateur' && j.offre === true ? { offer: true } : {}) };
  } catch { return undefined; }
}
/** OFFRE EN FIN DE MESSAGE : la dernière phrase propose quelque chose (« Je peux préparer ce message si tu veux »,
 *  « On pourrait … », « Want me to … »). Le petit modèle les range souvent « personne » quand le début du message se
 *  présente comme un compte rendu clos (« simple accusé de réception, rien ne l'exige ») : ce verdict est corrigé ici,
 *  sans modèle. Même règle que `offers()` dans page/app.js. Pure : testée. */
export function endsWithOffer(reply: string | null | undefined): boolean {
  const t = (reply ?? '').replace(/[*_`#>]/g, '').trim();
  if (!t) return false;
  const last = (t.split(/\n\s*\n/).pop() ?? '').split(/(?<=[.!?…])\s+/).filter((x) => x.trim()).pop() ?? '';
  return /^(je peux|je pourrais|on peut|on pourrait|i can|i could|want me to|shall i)\b/i.test(last.trim())
    || /(^|[^\p{L}])(si tu veux|si vous voulez|si tu le souhaites|si vous le souhaitez|if you want|if you'd like|if you like)([^\p{L}]|$)/iu.test(last);
}
/** Le dernier message demande-t-il quelque chose, à sa seule lecture (question, accord sollicité, mot à taper, offre) ?
 *  Même règle que `asks()` dans page/app.js : un test les tient identiques. Pure. */
export function asksText(reply: string | null | undefined): boolean {
  const t = (reply ?? '').trim().split(/\n\s*\n/).slice(-2).join('\n');
  return /\?\s*$/m.test(t) || /\b(le go|ton go|votre go|ton accord|votre accord|feu vert|dis-moi|dites-moi|donne-moi|donnez-moi|veux-tu|voulez-vous|souhaites-tu|souhaitez-vous|à toi de|à vous de|dès que tu|j'attends ton|j'attends ta|let me know|should i)\b/i.test(t)
    || /(^|[^\p{L}])(dis|dites|réponds|répondez|tape|tapez|écris|écrivez|say|reply|type)\s*[«"“]/iu.test(t) || endsWithOffer(reply);
}
/** DEMANDE FERME : la suite du travail attend vraiment l'utilisateur (question, choix, go, geste à faire), et pas une
 *  simple offre. Une session qui en porte une reste « à traiter » une fois vue, jusqu'à sa réponse. Le verdict du juge
 *  fait foi ; sans lui, le texte. Même règle que `asksFirm()` dans page/app.js : un test les tient identiques. Pure. */
export function asksFirm(reply: string | null | undefined, verdict: { v?: unknown; offer?: unknown } | null | undefined): boolean {
  return verdict ? verdict.v === true && verdict.offer !== true : asksText(reply) && !endsWithOffer(reply);
}
export const askKey = (sessionId: string, reply: string): string =>
  sessionId + ':' + createHash('sha1').update(ASK_PROMPT_VERSION + '\n' + reply.trim()).digest('hex').slice(0, 16);

/** `claude -p` sur le petit modèle, ASYNCHRONE (le serveur ne doit pas attendre). Mêmes options que l'étiqueteur. */
export function claudeAskAsync(exe: string, model: string): (prompt: string) => Promise<string | undefined> {
  return (prompt) => new Promise((ok) => {
    const env: Record<string, string | undefined> = { ...process.env };
    for (const k of ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SSE_PORT']) delete env[k];
    const child = execFile(exe, ['-p', '--model', model, '--tools', '', '--strict-mcp-config', '--no-session-persistence',
      '--output-format', 'json', '--max-budget-usd', '0.20', '--max-turns', '1'],
    { encoding: 'utf8', timeout: 120000, windowsHide: true, env, maxBuffer: 4 * 1024 * 1024 }, (err, out) => {
      if (err) { ok(undefined); return; }
      try { const j = JSON.parse(out) as { is_error?: unknown; result?: unknown }; ok(j.is_error ? undefined : typeof j.result === 'string' ? j.result : undefined); }
      catch { ok(undefined); }
    });
    child.stdin?.end(prompt, 'utf8');
  });
}

export class AskJudge {
  private entries = new Map<string, Entry>();
  private running = 0;
  private queue: { key: string; reply: string; lastPrompt: string }[] = [];
  private dirty = false;
  private file: string;
  private ask: (prompt: string) => Promise<string | undefined>;
  private opts: { maxConcurrent?: number; now?: () => number };
  constructor(file: string, ask: (prompt: string) => Promise<string | undefined>, opts: { maxConcurrent?: number; now?: () => number } = {}) {
    this.file = file; this.ask = ask; this.opts = opts;
    try {
      const j = JSON.parse(readFileSync(file, 'utf8')) as Record<string, AskVerdict>;
      for (const [key, verdict] of Object.entries(j)) this.entries.set(key, { key, verdict, fails: 0, nextTry: 0 });
    } catch { /* pas encore de fichier */ }
  }
  private now(): number { return this.opts.now ? this.opts.now() : Date.now(); }
  /** Verdict connu pour cette fin de message, sinon null — et la question part en arrière-plan. `lastPrompt` ne
   *  fait pas partie de la clé : il ne sert qu'au style de la proposition de repli. */
  verdict(sessionId: string, reply: string | null, lastPrompt = ''): AskVerdict | null {
    if (!reply || !reply.trim()) return null;
    const key = askKey(sessionId, reply);
    let e = this.entries.get(key);
    if (e?.verdict) return e.verdict;
    if (!e) { e = { key, fails: 0, nextTry: 0 }; this.entries.set(key, e); }
    if (e.fails < 3 && e.nextTry <= this.now() && !this.queue.some((q) => q.key === key)) { this.queue.push({ key, reply, lastPrompt }); this.pump(); }
    return null;
  }
  /** Verdict déjà rendu pour cette fin de message, sans rien demander au modèle (explication du statut, explain.ts). */
  peek(sessionId: string, reply: string | null): AskVerdict | null {
    return reply && reply.trim() ? this.entries.get(askKey(sessionId, reply))?.verdict ?? null : null;
  }
  private pump(): void {
    const max = this.opts.maxConcurrent ?? 2;
    while (this.running < max && this.queue.length) {
      const job = this.queue.shift()!; const e = this.entries.get(job.key); if (!e) continue;
      e.nextTry = this.now() + 10 * 60000;        // pas de relance pendant l'appel ; un échec réessaie dans 10 min
      this.running++;
      this.ask(askPrompt(job.reply, job.lastPrompt)).then((out) => {
        let r = parseAskAnswer(out);
        if (r && !r.v && endsWithOffer(job.reply)) r = { v: true, why: 'offre en fin de message (' + r.why + ')', offer: true };
        if (r) { e.verdict = { ...r, at: this.now() }; this.dirty = true; this.save(); } else e.fails++;
      }).catch(() => { e.fails++; }).finally(() => { this.running--; this.pump(); });
    }
  }
  /** Garde les 400 verdicts les plus récents. */
  private save(): void {
    if (!this.dirty) return; this.dirty = false;
    const done = [...this.entries.values()].filter((e) => e.verdict).sort((a, b) => b.verdict!.at - a.verdict!.at).slice(0, 400);
    const keep = new Set(done.map((e) => e.key));
    for (const k of [...this.entries.keys()]) if (!keep.has(k) && this.entries.get(k)!.verdict) this.entries.delete(k);
    try { const tmp = this.file + '.tmp'; writeFileSync(tmp, JSON.stringify(Object.fromEntries(done.map((e) => [e.key, e.verdict])))); renameSync(tmp, this.file); }
    catch { /* le cache mémoire suffit */ }
  }
}
