// MODULE « prompts » — des demandes courtes rédigées par un modèle, sans ouvrir de session.
//
// La page ouvre une boîte « ⚡ Prompt rapide » : l'utilisateur choisit une RECETTE, dicte ou tape ce qu'il veut, et le
// serveur lui rend un texte rédigé qu'il relit et corrige. Selon la recette, ce texte part dans un chat Teams 1:1 (module
// « teams » : c'est le veilleur qui poste, au nom de l'utilisateur, sur son clic) ou se copie.
//
// POURQUOI PAS UNE SESSION. Une session interactive charge un terminal, les serveurs MCP et le contexte d'un dépôt :
// trop pour trois phrases. Une session gardée ouverte pour cela resterait en mémoire et mêlerait les messages entre
// eux. Chaque demande est donc un `claude -p` sans outil ni MCP, sur un petit modèle (claudeAskAsync, celui du juge des
// questions) : quelques secondes, puis plus rien ne tourne. Rien n'est gardé d'une demande à l'autre.
//
// RECETTES. `modules.prompts` de config.json :
//   {}                                        la recette intégrée « Message Teams »
//   { "model": "sonnet",                      le modèle de toutes les recettes (« haiku » par défaut)
//     "builtin": false,                       sans la recette intégrée
//     "recipes": [ { "id": "reformuler", "label": "Reformuler", "icon": "✍", "output": "text",
//                    "instruction": "Reformule ce texte en français clair…", "hint": "Le texte à reformuler" } ] }
// Une recette = une consigne de rédaction et une destination (`output` : « teams » ou « text »). Ajouter un prompt,
// c'est ajouter une entrée : pas de code. Une recette mal décrite est ignorée sans éteindre les autres. Rechargé à chaud.
//
// Routes : `GET /api/prompts` (les recettes, sans leur consigne) dans la file ; `POST /api/prompts-draft` hors de la
// file des actions (elle attend le modèle). Rien n'est envoyé ici : l'envoi est une route du module « teams ».

import { T } from './i18n.ts';

export type PromptOutput = 'teams' | 'text';
export interface PromptRecipe {
  id: string; label: string; icon: string;
  /** Où va le texte rédigé : un chat Teams 1:1 (il faut un destinataire), ou le presse-papiers. */
  output: PromptOutput;
  /** La consigne de rédaction donnée au modèle. */
  instruction: string;
  /** Ce que la zone de saisie attend, dit à l'utilisateur. */
  hint: string;
  /** Recette intégrée : son libellé et son aide suivent la langue de la page. */
  builtin?: boolean;
}
export interface PromptsModule { model: string; recipes: PromptRecipe[] }

const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const MODEL = /^[a-z0-9][a-z0-9.-]{0,59}$/i;
export const PROMPT_MODEL = 'haiku';
export const PROMPT_RECIPES_MAX = 12;
export const PROMPT_INPUT_MAX = 4000;
export const PROMPT_INSTRUCTION_MAX = 4000;
/** Demandes au modèle en même temps : au-delà, la suivante est refusée (un double clic, une page restée ouverte ailleurs). */
export const PROMPT_CONCURRENT = 2;

/** La recette intégrée : un message de chat à un collègue. */
export const TEAMS_RECIPE: PromptRecipe = Object.freeze({
  id: 'teams-message', label: 'Message Teams', icon: '💬', output: 'teams', builtin: true, hint: '',
  instruction: [
    'Tu rédiges un message de chat Teams que l\'utilisateur enverra en son nom à un collègue.',
    'Sa demande, dictée ou tapée, dit ce qu\'il veut lui dire ; elle peut contenir des erreurs de transcription (noms propres, mots proches).',
    'Écris le message prêt à envoyer : dans la langue de la demande, court (une à quatre phrases), naturel, comme on écrit à un collègue.',
    'Commence par saluer le destinataire par son prénom. Tutoie, sauf si la demande vouvoie.',
    'Ni objet, ni signature, ni mise en forme (pas de markdown, pas de liste).',
    'N\'ajoute aucun fait, aucune date, aucun engagement que la demande ne contient pas ; ne réponds pas à la demande, rédige-la.',
  ].join(' '),
});

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null);
const line = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max) : '');

/** `modules.prompts` : un objet allume le module. La recette intégrée vient en tête, sauf `builtin: false` ou une
 *  recette du même id, qui la remplace. Sans aucune recette : module éteint. PURE. */
export function parsePrompts(v: unknown): PromptsModule | null {
  const o = obj(v); if (!o) return null;
  const model = typeof o.model === 'string' && MODEL.test(o.model.trim()) ? o.model.trim() : PROMPT_MODEL;
  const own: PromptRecipe[] = [];
  for (const x of (Array.isArray(o.recipes) ? o.recipes : []).slice(0, 50)) {
    const r = obj(x); if (!r) continue;
    const id = typeof r.id === 'string' ? r.id : '', label = line(r.label, 40);
    const instruction = typeof r.instruction === 'string' ? r.instruction.trim() : '';
    if (!ID.test(id) || !label || !instruction || instruction.length > PROMPT_INSTRUCTION_MAX || own.some((e) => e.id === id)) continue;
    own.push({ id, label, icon: line(r.icon, 8), output: r.output === 'teams' ? 'teams' : 'text', instruction, hint: line(r.hint, 200) });
    if (own.length >= PROMPT_RECIPES_MAX) break;
  }
  const recipes = o.builtin === false || own.some((r) => r.id === TEAMS_RECIPE.id) ? own : [{ ...TEAMS_RECIPE }, ...own].slice(0, PROMPT_RECIPES_MAX);
  return recipes.length ? { model, recipes } : null;
}

/** Ce que la page reçoit : les recettes sans leur consigne (elle ne sert qu'au modèle). */
export function promptsView(m: PromptsModule | null): { recipes: { id: string; label: string; icon: string; output: PromptOutput; hint: string }[] } {
  return { recipes: (m?.recipes ?? []).map((r) => ({ id: r.id, icon: r.icon, output: r.output,
    label: r.builtin ? T('Message Teams', 'Teams message') : r.label,
    hint: r.hint || (r.output === 'teams' ? T('Ce que tu veux lui dire, en quelques mots', 'What you want to tell them, in a few words') : T('Ta demande', 'Your request')) })) };
}

/** Le texte donné au modèle : la consigne de la recette, le destinataire s'il y en a un, la demande entre deux marques.
 *  PURE. */
export function draftPrompt(r: Pick<PromptRecipe, 'instruction' | 'output'>, a: { input: string; to?: string }): string {
  const to = r.output === 'teams' && a.to ? `Destinataire : ${a.to}\n\n` : '';
  return `${r.instruction}\n\n${to}Demande de l'utilisateur :\n<<<\n${a.input.trim()}\n>>>\n\nRéponds par le texte rédigé seul : sans introduction, sans guillemets autour, sans commentaire.`;
}

/** La réponse du modèle, débarrassée de ce qu'il ajoute malgré la consigne : bloc de code, guillemets qui entourent
 *  tout le texte, ligne d'annonce (« Voici le message : »). PURE. */
export function cleanDraft(out: string): string {
  let s = out.replace(/\r\n/g, '\n').trim();
  const fence = /^```[a-z]*\n([\s\S]*?)\n```$/i.exec(s); if (fence) s = fence[1]!.trim();
  const lead = /^(?:voici|voilà|here is|here's)[^\n]{0,80}:\s*\n+/i.exec(s); if (lead) s = s.slice(lead[0].length).trim();
  const q = /^(["«“])\s*([\s\S]*?)\s*(["»”])$/.exec(s);
  if (q && !/["«»“”]/.test(q[2]!)) s = q[2]!.trim();
  return s;
}

/** Une question au modèle `model` : son texte, ou undefined (programme absent, délai, erreur). */
export type PromptAsk = (model: string) => (prompt: string) => Promise<string | undefined>;

export class Prompts {
  readonly #get: () => PromptsModule | null;
  readonly #ask: PromptAsk;
  #running = 0;
  constructor(get: () => PromptsModule | null, ask: PromptAsk) { this.#get = get; this.#ask = ask; }
  get enabled(): boolean { return !!this.#get(); }
  view(): ReturnType<typeof promptsView> { return promptsView(this.#get()); }

  /** `POST /api/prompts-draft` `{ id, input, to }` : le texte rédigé (`text`), ou ce qui l'a empêché (`error`). */
  async draft(raw: unknown): Promise<{ status: number; body: { text?: string; error?: string } }> {
    const m = this.#get(); if (!m) return { status: 404, body: {} };
    const j = obj(raw); if (!j) return { status: 400, body: {} };
    const r = m.recipes.find((x) => x.id === j.id);
    if (!r) return { status: 200, body: { error: T('recette inconnue (la configuration a changé : rouvre la boîte)', 'unknown recipe (the configuration changed: reopen the box)') } };
    const input = typeof j.input === 'string' ? j.input.trim() : '';
    if (!input) return { status: 200, body: { error: T('demande vide', 'empty request') } };
    if (input.length > PROMPT_INPUT_MAX) return { status: 200, body: { error: T(`demande trop longue (${PROMPT_INPUT_MAX} caractères au plus)`, `request too long (${PROMPT_INPUT_MAX} characters at most)`) } };
    if (this.#running >= PROMPT_CONCURRENT) return { status: 200, body: { error: T('une rédaction est déjà en cours : attends sa fin', 'a draft is already being written: wait for it') } };
    this.#running++;
    try {
      const out = await this.#ask(m.model)(draftPrompt(r, { input, to: line(j.to, 120) })).catch(() => undefined);
      const text = out ? cleanDraft(out) : '';
      return { status: 200, body: text ? { text } : { error: T('le modèle n’a rien rendu (claude absent, délai dépassé ou quota atteint)', 'the model returned nothing (claude missing, timed out or quota reached)') } };
    } finally { this.#running--; }
  }
}
