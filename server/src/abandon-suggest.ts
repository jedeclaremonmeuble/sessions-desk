// MOTIF D'ABANDON TIRÉ DU DIAGNOSTIC : quand on ouvre « Abandonner le sujet », un petit modèle lit le dernier compte
// rendu d'un run de la demande (`result.md`) et propose le mot au demandeur, en une ou deux phrases. Il s'ajoute aux
// motifs tout faits (modules.launcher.abandonReasons) : un clic remplit le mot, qui reste modifiable avant l'envoi.
//
// Calculé à la demande seulement (formulaire ouvert), jamais pour toutes les demandes. Un appel par compte rendu :
// le texte est gardé en mémoire et sur disque, clé = demande + empreinte du compte rendu (un nouveau run le refait).
// Appel asynchrone, un seul à la fois : la route répond tout de suite (« en cours ») et la page redemande.
// Serveur en écriture seulement, hors --no-background (tests) ; SD_ABANDON_SUGGEST=0 l'éteint.
//
// Seconde sorte, `go` : la CONSIGNE du feu vert, pour la session de développement — le correctif que le compte rendu
// recommande, dit en tête. Même compte rendu, même cache (clé distincte), autre question (goPrompt).
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const ABANDON_PROMPT_VERSION = 1;
export type SuggestState = 'off' | 'none' | 'pending' | 'ready' | 'failed';
/** `word` : mot au demandeur (abandon, clôture) ; `go` : consigne du feu vert. */
export type SuggestKind = 'word' | 'go';
export interface Suggestion { state: SuggestState; text?: string }

/** Question posée au modèle. Pure : testée. */
export function abandonPrompt(report: string): string {
  return [
    'Un sujet de support technique va être ABANDONNÉ (clos sans correctif). Entre les balises <compte_rendu>, le compte rendu',
    'du dernier diagnostic de la demande, écrit pour l\'équipe technique (il peut être en anglais).',
    'Écris le mot qui dit au DEMANDEUR pourquoi la demande est close. Le demandeur est le collègue (non technique) qui a',
    'ouvert la demande, souvent pour quelqu\'un d\'autre : ne le confonds pas avec la personne concernée. Désigne celle-ci',
    'par le rôle que le compte rendu lui donne (client, partenaire, agent…), jamais par « ton compte » ; sans personne concernée, n\'en invente pas.',
    'Règles : en français ; une ou deux phrases, 300 caractères au plus ; ton direct et neutre, tutoiement ;',
    'commence directement par la cause (pas de « ta demande est close », la note le dit déjà) ;',
    'pas de formule de politesse, pas de signature, pas de mise en forme, pas de nom de table, de fichier ni de code ;',
    'dis la cause en clair et, s\'il y en a une, ce que le demandeur peut faire ou conseiller. N\'invente rien.',
    'Le message est fait de phrases complètes, jamais un mot-clé ni une catégorie (« Doublon », « Arbitrage » ne suffisent pas).',
    'Réponds UNIQUEMENT par une ligne JSON : {"message": "<les une ou deux phrases>"}',
    '',
    '<compte_rendu>',
    report.replace(/<\/?compte_rendu>/gi, ''),
    '</compte_rendu>',
  ].join('\n');
}

/** Question posée au modèle pour la consigne du feu vert. Pure : testée. */
export function goPrompt(report: string): string {
  return [
    'Le diagnostic d\'une demande de support technique conclut à un correctif de code, et le feu vert va être donné : une',
    'session de développement va écrire ce correctif. Entre les balises <compte_rendu>, le compte rendu de ce diagnostic.',
    'La session le lira aussi ; ta consigne, placée en tête, lui dit le correctif à faire.',
    'Écris cette consigne : le correctif que le compte rendu recommande, ce qu\'il faut changer et où.',
    'Règles : en français ; une à trois phrases à l\'impératif, tutoiement (« corrige », jamais « corrigez »), 400 caractères au plus ; pas de formule de politesse ni de mise en forme ;',
    'si le compte rendu propose plusieurs options, reprends celle qu\'il recommande ; s\'il n\'en recommande aucune, la plus simple et la plus sûre ;',
    'les noms de fichiers, de classes ou de méthodes que cite le compte rendu sont bienvenus, n\'en invente aucun ;',
    'n\'ajoute ni test, ni livraison, ni relecture : la session les fait déjà. N\'invente rien.',
    'Le compte rendu peut se terminer par des « Précisions demandées depuis » (questions posées au diagnostic et ses réponses) :',
    'tiens-en compte, et là où une réponse corrige ou précise le compte rendu, c\'est elle qui compte.',
    'La consigne est faite de phrases complètes, jamais un mot-clé.',
    'Réponds UNIQUEMENT par une ligne JSON : {"message": "<la consigne>"}',
    '',
    '<compte_rendu>',
    report.replace(/<\/?compte_rendu>/gi, ''),
    '</compte_rendu>',
  ].join('\n');
}

/** Lit la réponse du modèle : le mot nettoyé, ou null. Pure : testée. */
export function parseAbandonAnswer(out: string | undefined): string | null {
  if (!out) return null;
  const m = /\{[\s\S]*\}/.exec(out); if (!m) return null;
  try {
    const j = JSON.parse(m[0]) as { message?: unknown };
    if (typeof j.message !== 'string') return null;
    const t = j.message.replace(/\s+/g, ' ').trim().replace(/^[«"“]\s*|\s*[»"”]$/g, '');
    // Un mot-clé seul (« Arbitrage ») n'est pas un mot au demandeur : refusé comme une réponse illisible.
    return t && t.split(' ').length >= 4 ? t.slice(0, 500) : null;
  } catch { return null; }
}

/** Compte rendu du dernier DIAGNOSTIC d’une demande, lu dans son dossier de runs (`<horodatage>[-suite]/result.md` : le diagnostic et
 *  ses suites après réponse aux questions ; pas le dev, la livraison ni les relances), sans la ligne de marque finale
 *  du lanceur (« AUTO-…: … », en capitales) et borné à 6000 caractères. Null : aucun. */
export function lastReport(dir: string): string | null { return lastReportRun(dir)?.text ?? null; }
/** Le même, avec le nom du dossier du run qui l'a écrit. */
export function lastReportRun(dir: string): { run: string; text: string } | null {
  let names: string[];
  try { names = readdirSync(dir).filter((n) => /^\d{8}-\d{6}(-suite)?$/.test(n)).sort().reverse(); } catch { return null; }
  for (const n of names) {
    let text: string;
    try { const f = join(dir, n, 'result.md'); if (!statSync(f).isFile()) continue; text = readFileSync(f, 'utf8'); } catch { continue; }
    text = text.replace(/^\s*AUTO-[A-Z-]+:.*$/gm, '').trim();
    if (text) return { run: n, text: text.slice(0, 6000) };
  }
  return null;
}

/** Précisions demandées au diagnostic APRÈS le run `after` (dossiers `<horodatage>-question` qui ont une réponse) :
 *  les trois dernières, question et réponse bornées, en un bloc à mettre à la suite du compte rendu. '' : aucune. */
export function answersSince(dir: string, after: string): string {
  let names: string[];
  try { names = readdirSync(dir).filter((n) => /^\d{8}-\d{6}-question$/.test(n) && n.slice(0, 15) > after.slice(0, 15)).sort(); } catch { return ''; }
  const parts: string[] = [];
  for (const n of names) {
    try {
      const q = readFileSync(join(dir, n, 'question.txt'), 'utf8').trim(), a = readFileSync(join(dir, n, 'answer.md'), 'utf8').trim();
      if (q && a) parts.push('Question : ' + q.slice(0, 600) + '\nRéponse : ' + a.slice(0, 1500));
    } catch { /* question sans réponse (en cours, en échec) */ }
  }
  return parts.length ? '\n\nPrécisions demandées depuis :\n\n' + parts.slice(-3).join('\n\n') : '';
}

interface Entry { text?: string; fails: number; nextTry: number; running?: boolean }
const PROMPTS: Record<SuggestKind, (report: string) => string> = { word: abandonPrompt, go: goPrompt };

export class AbandonSuggest {
  #entries = new Map<string, Entry>();
  #queue: { key: string; report: string; kind: SuggestKind }[] = [];
  #running = false;
  #file: string; #dirOf: (hd: string) => string;
  #ask: (prompt: string) => Promise<string | undefined>;
  #now: () => number;
  /** `dirOf` : le dossier de runs d’une demande (le lanceur le nomme d’après le module « tickets »). */
  constructor(file: string, dirOf: (hd: string) => string, ask: (prompt: string) => Promise<string | undefined>, now: () => number = Date.now) {
    this.#file = file; this.#dirOf = dirOf; this.#ask = ask; this.#now = now;
    try {
      const j = JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>;
      for (const [k, text] of Object.entries(j)) if (typeof text === 'string') this.#entries.set(k, { text, fails: 0, nextTry: 0 });
    } catch { /* pas encore de fichier */ }
  }
  /** Le texte proposé pour cette demande ; s'il n'est pas encore là, la question part en arrière-plan. */
  get(hd: string, kind: SuggestKind = 'word'): Suggestion {
    const dir = this.#dirOf(hd), last = lastReportRun(dir);
    if (!last) return { state: 'none' };
    // La consigne du feu vert tient compte de ce qui a été demandé au diagnostic depuis ; le mot au demandeur, non.
    const report = last.text + (kind === 'go' ? answersSince(dir, last.run) : '');
    const key = hd + (kind === 'go' ? ':go' : '') + ':' + createHash('sha1').update(ABANDON_PROMPT_VERSION + '\n' + report).digest('hex').slice(0, 16);
    let e = this.#entries.get(key);
    if (e?.text) return { state: 'ready', text: e.text };
    if (!e) { e = { fails: 0, nextTry: 0 }; this.#entries.set(key, e); }
    if (e.running || this.#queue.some((q) => q.key === key)) return { state: 'pending' };
    if (e.fails >= 3 || e.nextTry > this.#now()) return { state: 'failed' };
    this.#queue.push({ key, report, kind }); this.#pump();
    return { state: 'pending' };
  }
  #pump(): void {
    if (this.#running) return;
    const job = this.#queue.shift(); if (!job) return;
    const e = this.#entries.get(job.key); if (!e) { this.#pump(); return; }
    this.#running = true; e.running = true;
    this.#ask(PROMPTS[job.kind](job.report)).then((out) => parseAbandonAnswer(out), () => null).then((text) => {
      e.running = false;
      if (text) { e.text = text; this.#save(); }
      else { e.fails++; e.nextTry = this.#now() + 2 * 60000; }   // échec (quota, réseau) : réessai dans 2 min, 3 fois au plus
      this.#running = false; this.#pump();
    });
  }
  #save(): void {
    const out: Record<string, string> = {};
    // 300 derniers mots au plus : une demande abandonnée ne revient guère.
    for (const [k, e] of [...this.#entries].filter(([, x]) => x.text).slice(-300)) out[k] = e.text!;
    try { writeFileSync(this.#file + '.tmp', JSON.stringify(out)); renameSync(this.#file + '.tmp', this.#file); } catch { /* disque : on garde la mémoire */ }
  }
}
