// Module « prompts » (prompts.ts) : la lecture de `modules.prompts`, ce que la page en reçoit, le texte donné au modèle,
// le nettoyage de sa réponse, et la rédaction d'une demande — le modèle est remplacé : aucun `claude` n'est lancé.
import { describe, expect, test } from 'vitest';
import { cleanDraft, draftPrompt, parsePrompts, PROMPT_CONCURRENT, PROMPT_INPUT_MAX, PROMPT_MODEL, PROMPT_RECIPES_MAX, Prompts, promptsView, TEAMS_RECIPE, type PromptsModule } from '../src/prompts.ts';

const recipe = (o: Record<string, unknown> = {}) => ({ id: 'reformuler', label: 'Reformuler', instruction: 'Reformule ce texte.', ...o });

describe('parsePrompts', () => {
  test('absent ou pas un objet : module éteint', () => {
    for (const v of [undefined, null, false, true, 3, 'oui', []]) expect(parsePrompts(v), String(v)).toBeNull();
  });
  test('{} : la recette intégrée « message Teams », sur le petit modèle', () => {
    expect(parsePrompts({})).toEqual({ model: PROMPT_MODEL, recipes: [TEAMS_RECIPE] });
    expect(TEAMS_RECIPE.output).toBe('teams');
  });
  test('recettes du poste : après l’intégrée, une recette mal décrite ignorée sans éteindre les autres', () => {
    const m = parsePrompts({ model: 'sonnet', recipes: [recipe({ icon: '✍', hint: 'Le texte' }), recipe({ id: 'Pas Un Id' }), recipe({ id: 'sans-consigne', instruction: ' ' }), recipe({ id: 'sans-nom', label: '' }),
      recipe(), 'x', null, recipe({ id: 'mail', label: 'Réponse', output: 'teams' }), recipe({ id: 'autre', output: 'fichier' })] })!;
    expect(m.model).toBe('sonnet');
    expect(m.recipes.map((r) => [r.id, r.output])).toEqual([['teams-message', 'teams'], ['reformuler', 'text'], ['mail', 'teams'], ['autre', 'text']]);
    expect(m.recipes[1]).toEqual({ id: 'reformuler', label: 'Reformuler', icon: '✍', output: 'text', instruction: 'Reformule ce texte.', hint: 'Le texte' });
  });
  test('builtin: false, ou une recette du même id : l’intégrée n’y est plus ; sans aucune recette : éteint', () => {
    expect(parsePrompts({ builtin: false, recipes: [recipe()] })!.recipes.map((r) => r.id)).toEqual(['reformuler']);
    const own = parsePrompts({ recipes: [recipe({ id: 'teams-message', label: 'À ma façon', output: 'teams' })] })!;
    expect(own.recipes).toHaveLength(1);
    expect(own.recipes[0]).toMatchObject({ label: 'À ma façon', output: 'teams' });
    expect(own.recipes[0]!.builtin).toBeUndefined();
    expect(parsePrompts({ builtin: false })).toBeNull();
    expect(parsePrompts({ builtin: false, recipes: [recipe({ instruction: 'x'.repeat(4001) })] })).toBeNull();
  });
  test('bornes : modèle douteux ramené au défaut, libellé et aide sur une ligne, douze recettes au plus', () => {
    for (const model of ['', 'haiku; rm -rf', '--tools', 'a b', 3]) expect(parsePrompts({ model })!.model, String(model)).toBe(PROMPT_MODEL);
    expect(parsePrompts({ model: ' claude-haiku-5-5 ' })!.model).toBe('claude-haiku-5-5');
    const r = parsePrompts({ builtin: false, recipes: [recipe({ label: 'Deux\nlignes ' + 'x'.repeat(60), hint: 'a\tb' })] })!.recipes[0]!;
    expect(r.label).toHaveLength(40); expect(r.label.startsWith('Deux lignes')).toBe(true); expect(r.hint).toBe('a b');
    const many = Array.from({ length: 30 }, (_, i) => recipe({ id: 'r' + i }));
    expect(parsePrompts({ recipes: many })!.recipes).toHaveLength(PROMPT_RECIPES_MAX);
    expect(parsePrompts({ recipes: many })!.recipes[0]!.id).toBe('teams-message');
  });
});

describe('promptsView', () => {
  test('la page ne reçoit pas la consigne ; une aide par défaut selon la destination', () => {
    const v = promptsView(parsePrompts({ recipes: [recipe(), recipe({ id: 'b', label: 'B', hint: 'Colle le texte' })] }));
    expect(v.recipes).toEqual([
      { id: 'teams-message', label: 'Message Teams', icon: '💬', output: 'teams', hint: 'Ce que tu veux lui dire, en quelques mots' },
      { id: 'reformuler', label: 'Reformuler', icon: '', output: 'text', hint: 'Ta demande' },
      { id: 'b', label: 'B', icon: '', output: 'text', hint: 'Colle le texte' }]);
    expect(JSON.stringify(v)).not.toContain('instruction');
    expect(promptsView(null)).toEqual({ recipes: [] });
  });
});

describe('draftPrompt et cleanDraft', () => {
  test('la consigne, le destinataire d’un message, la demande entre deux marques', () => {
    const p = draftPrompt(TEAMS_RECIPE, { input: '  dis-lui ok pour demain  ', to: 'Camille Martin' });
    expect(p.startsWith(TEAMS_RECIPE.instruction)).toBe(true);
    expect(p).toContain('Destinataire : Camille Martin\n');
    expect(p).toContain('<<<\ndis-lui ok pour demain\n>>>');
    expect(draftPrompt(TEAMS_RECIPE, { input: 'x' })).not.toContain('Destinataire');
    // Une recette « texte » n'a pas de destinataire, même si la page en envoie un.
    expect(draftPrompt({ instruction: 'Reformule.', output: 'text' }, { input: 'x', to: 'Camille' })).not.toContain('Destinataire');
  });
  test('ce que le modèle ajoute malgré la consigne est retiré, le reste gardé tel quel', () => {
    expect(cleanDraft('  Bonjour Camille,\r\nok pour demain ?  ')).toBe('Bonjour Camille,\nok pour demain ?');
    expect(cleanDraft('```\nBonjour Camille\n```')).toBe('Bonjour Camille');
    expect(cleanDraft('Voici le message :\n\nBonjour Camille')).toBe('Bonjour Camille');
    expect(cleanDraft('« Bonjour Camille, ok ? »')).toBe('Bonjour Camille, ok ?');
    expect(cleanDraft('"Bonjour Camille"')).toBe('Bonjour Camille');
    // Des guillemets DANS le texte : ceux du début et de la fin ne l'entourent pas forcément, on n'y touche pas.
    expect(cleanDraft('"Oui" a dit Alex, puis "non"')).toBe('"Oui" a dit Alex, puis "non"');
    expect(cleanDraft('Bonjour Camille, voici le devis : il part demain.')).toBe('Bonjour Camille, voici le devis : il part demain.');
  });
});

describe('Prompts.draft', () => {
  const on: PromptsModule = parsePrompts({ model: 'sonnet', recipes: [recipe()] })!;
  const make = (m: PromptsModule | null, answer: (prompt: string) => Promise<string | undefined>) => {
    const asked: [string, string][] = [];
    return { p: new Prompts(() => m, (model) => (prompt) => { asked.push([model, prompt]); return answer(prompt); }), asked };
  };
  test('module éteint : 404 ; corps qui n’est pas un objet : 400 ; rien n’est demandé au modèle', async () => {
    const off = make(null, async () => 'x');
    expect(off.p.enabled).toBe(false);
    expect(await off.p.draft({ id: 'teams-message', input: 'x' })).toEqual({ status: 404, body: {} });
    const { p, asked } = make(on, async () => 'x');
    expect(p.enabled).toBe(true);
    for (const raw of [null, 'x', [], 3]) expect((await p.draft(raw)).status).toBe(400);
    expect(asked).toEqual([]); expect(off.asked).toEqual([]);
  });
  test('recette inconnue, demande vide ou trop longue : dit, sans appeler le modèle', async () => {
    const { p, asked } = make(on, async () => 'x');
    expect((await p.draft({ id: 'absente', input: 'x' })).body.error).toMatch(/recette inconnue/);
    expect((await p.draft({ id: 'reformuler', input: '   ' })).body).toEqual({ error: 'demande vide' });
    expect((await p.draft({ id: 'reformuler' })).body).toEqual({ error: 'demande vide' });
    expect((await p.draft({ id: 'reformuler', input: 'x'.repeat(PROMPT_INPUT_MAX + 1) })).body.error).toMatch(/trop longue/);
    expect(asked).toEqual([]);
  });
  test('rédaction : le modèle du module, la consigne de la recette, la réponse nettoyée', async () => {
    const { p, asked } = make(on, async () => '« Bonjour Camille, ok pour demain ? »');
    expect(await p.draft({ id: 'teams-message', input: 'dis ok pour demain', to: 'Camille\nMartin' })).toEqual({ status: 200, body: { text: 'Bonjour Camille, ok pour demain ?' } });
    expect(asked).toHaveLength(1);
    expect(asked[0]![0]).toBe('sonnet');
    expect(asked[0]![1]).toContain('Destinataire : Camille Martin\n');
    expect(asked[0]![1]).toContain('<<<\ndis ok pour demain\n>>>');
  });
  test('le modèle ne rend rien, ou échoue : une erreur dite, et la place est rendue', async () => {
    let n = 0;
    const { p } = make(on, async () => { n++; if (n === 1) return undefined; if (n === 2) throw new Error('boum'); return '   '; });
    for (let i = 0; i < 3; i++) expect((await p.draft({ id: 'reformuler', input: 'x' })).body.error).toMatch(/rien rendu/);
    expect(n).toBe(3);
  });
  test('deux rédactions à la fois au plus : la suivante est refusée, puis admise quand une place se libère', async () => {
    const ends: ((v: string) => void)[] = [];
    const { p, asked } = make(on, () => new Promise((ok) => { ends.push(ok); }));
    const running = Array.from({ length: PROMPT_CONCURRENT }, () => p.draft({ id: 'reformuler', input: 'x' }));
    expect((await p.draft({ id: 'reformuler', input: 'x' })).body.error).toMatch(/déjà en cours/);
    expect(asked).toHaveLength(PROMPT_CONCURRENT);
    ends[0]!('un'); expect((await running[0]!).body).toEqual({ text: 'un' });
    const next = p.draft({ id: 'reformuler', input: 'x' });
    ends[1]!('deux'); ends[2]!('trois');
    expect((await running[1]!).body).toEqual({ text: 'deux' }); expect((await next).body).toEqual({ text: 'trois' });
  });
});
