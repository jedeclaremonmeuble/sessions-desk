// Page : une question à choix AVEC APERÇU (un cadre dessiné à droite des options). Le cadre partage les lignes des
// options : il ne doit ni finir dans leur libellé, ni dans le texte que le serveur recherche à l'écran avant de taper.
// parseDialog est extraite de app.js et exécutée seule, sur un écran relevé dans Claude Code.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { PAGE_DIR } from './helpers.ts';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
const m = /\nconst SEP = [^\n]*\nfunction parseDialog\(text\) \{[\s\S]*?\n\}\n/.exec(js);
if (!m) throw new Error('parseDialog introuvable dans la page');
type Opt = { num: number; label: string; sel: boolean; expect: string; desc: string[] };
const parseDialog = new Function(`${m[0]}; return parseDialog;`)() as (text: string) => { opts: Opt[]; q: string; preview: boolean; multi: boolean; foot: string } | null;

const BAR = '─'.repeat(112), W = 52;
const box = (s: string): string => '│ ' + s.padEnd(W - 2) + ' │';
const PREVIEW = ['  Ran 1 shell command', '', BAR, ' ☐ Brouillons', '', '│ Où veux-tu retrouver les brouillons ?', '',
  '❯ 1. Section en tête de liste     ┌' + '─'.repeat(W) + '┐',
  '    (Recommandé)                  ' + box('❖ Brouillons (2)'),
  '  2. Dans le formulaire « + »     ' + box('  • /cadrage HD-111111 … · backend · il y a 2 h'),
  '                                  ' + box('  • regarde pourquoi … · frontend · hier'),
  '                                  ' + box('─────────────'),
  '                                  ' + box('● Actives'),
  '                                  └' + '─'.repeat(W) + '┘', '',
  '                                  Notes: press n to add notes', '', BAR, '  Chat about this', '',
  'Enter to select · ↑/↓ to navigate · n to add notes · Esc to cancel'].join('\n');
const PLAIN = ['  Ran 1 shell command', '', BAR, ' ☐ Couleur', '', 'Quelle couleur ?', '', '❯ 1. Rouge', '     La plus vive', '  2. Bleu', '  3. Type something.', '', BAR, '  Chat about this', '',
  'Enter to select · ↑/↓ to navigate · Esc to cancel'].join('\n');

// ── Question longue : la carte la montre en entier, pas ses dernières lignes.
const fm = /\nfunction dialogFull\(d, asked\) \{[\s\S]*?\n\}\n/.exec(js);
if (!fm) throw new Error('dialogFull introuvable dans la page');
const dialogFull = new Function(`${fm[0]}; return dialogFull;`)() as (d: unknown, asked: unknown) => string | null;
const PLAN = Array.from({ length: 30 }, (_, i) => `│ - Étape ${i + 1} du plan`);
const LONG = ['● Le plan est prêt.', BAR, ' ☐ Plan', '', '│ Approuvez-vous le plan ?', '', ...PLAN.slice(0, 15), '', '', ...PLAN.slice(15), '',
  '❯ 1. Approve Plan', '     Le code est écrit.', '  2. Request Changes', '  3. Type something.', BAR, '  4. Chat about this', '', 'Enter to select · ↑/↓ to navigate · Esc to cancel'].join('\n');
const UNBOUND = [...Array.from({ length: 20 }, (_, i) => ` sortie ${i + 1}`), ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No', '', ' Esc to cancel'].join('\n');

describe('parseDialog — question longue', () => {
  test('tout ce qui suit le trait du dialogue est gardé, paragraphes compris, rien de ce qui le précède', () => {
    const q = parseDialog(LONG)!.q.split('\n');
    expect(q[0]).toBe('☐ Plan'); expect(q).toContain('Approuvez-vous le plan ?');
    for (let i = 1; i <= 30; i++) expect(q).toContain(`- Étape ${i} du plan`);
    expect(q.slice(q.indexOf('- Étape 15 du plan') + 1, q.indexOf('- Étape 16 du plan'))).toEqual(['']);
    expect(q[q.length - 1]).toBe('- Étape 30 du plan'); expect(q.join('\n')).not.toContain('Le plan est prêt');
  });
  test('sans trait au-dessus du dialogue : les 8 dernières lignes seulement', () => {
    expect(parseDialog(UNBOUND)!.q.split('\n')).toEqual([...Array.from({ length: 7 }, (_, i) => `sortie ${i + 14}`), 'Do you want to proceed?']);
  });
});

describe('dialogFull — la question entière, relue dans le transcript', () => {
  const d = parseDialog(LONG)!;
  const TEXT = 'Approuvez-vous le plan ?\n\n- Builds: tout, sans abréviation';
  const asked = (labels: string[], header = 'Plan') => ({ id: 'toolu_1', questions: [{ header, question: TEXT, multi: false, options: labels.map((label) => ({ label, description: '' })) }] });
  test('mêmes options que l’écran, dans l’ordre : le texte du transcript, avec son titre', () => {
    expect(dialogFull(d, asked(['Approve Plan', 'Request Changes']))).toBe('Plan — ' + TEXT);
    expect(dialogFull(d, asked(['Approve  Plan', 'Request Changes'], ''))).toBe(TEXT);
  });
  test('cases à cocher : le libellé se compare sans sa case', () => {
    const multi = parseDialog([BAR, 'Lesquels ?', '❯ 1. [ ] lint', '  2. [✔] tests', '  Submit', '', 'Enter to select · Esc to cancel'].join('\n'))!;
    expect(dialogFull(multi, { id: 'x', questions: [{ header: '', question: 'Lesquels, au complet ?', multi: true, options: [{ label: 'lint' }, { label: 'tests' }] }] })).toBe('Lesquels, au complet ?');
  });
  test('autre question, autre ordre, rien de relu : l’écran fait foi', () => {
    expect(dialogFull(d, asked(['Request Changes', 'Approve Plan']))).toBeNull();
    expect(dialogFull(d, asked(['Oui', 'Non']))).toBeNull();
    expect(dialogFull(d, asked([]))).toBeNull();
    expect(dialogFull(d, asked(['Approve Plan', 'Request Changes', 'Type something.', 'Chat about this', 'Une de plus']))).toBeNull();
    expect(dialogFull(d, null)).toBeNull();
  });
  // Relevé : un questionnaire dont chaque onglet propose « A / B / C » montrait le titre du premier onglet partout.
  test('plusieurs questions aux mêmes options : celle dont l’énoncé est à l’écran, sinon celle dont les descriptions y sont', () => {
    const screen = (q: string[], descs: string[]) => parseDialog([BAR, '←  ☒ Durée  ☐ Équipe  ✔ Submit  →', '', ...q, '',
      '❯ 1. A', '     ' + descs[0], '  2. B', '     ' + descs[1], '  3. Type something.', BAR, '  4. Chat about this', '', 'Enter to select · Tab/Arrow keys to navigate · Esc to cancel'].join('\n'))!;
    const q = (header: string, question: string, descs: string[]) => ({ header, question, multi: false, options: ['A', 'B'].map((label, i) => ({ label, description: descs[i]! })) });
    const D1 = ['Un an', 'Trois ans'], D2 = ['L’équipe en place', 'Une équipe dédiée'];
    const two = { id: 'toolu_1', questions: [q('Durée', 'Q1 — Combien de temps garde-t-on les documents ?', D1), q('Équipe', 'Q2 — Quelle équipe reçoit ces rendez-vous, et sur quel agenda partagé ?', D2)] };
    expect(dialogFull(screen(['Q2 — Quelle équipe reçoit ces rendez-vous, et sur', 'quel agenda partagé ?'], D2), two)).toBe('Équipe — ' + two.questions[1]!.question);
    expect(dialogFull(screen(['Q1 — Combien de temps garde-t-on les documents ?'], D1), two)).toBe('Durée — ' + two.questions[0]!.question);
    expect(dialogFull(screen(['Q2 — Quelle équipe reçoit ces rendez-vous, et sur …'], D2), two)).toBe('Équipe — ' + two.questions[1]!.question);
    // Énoncé rendu autrement à l'écran : les descriptions tranchent.
    expect(dialogFull(screen(['Quelle équipe ?'], D2), two)).toBe('Équipe — ' + two.questions[1]!.question);
    // Rien ne tranche : l'écran fait foi.
    expect(dialogFull(screen(['Quelle équipe ?'], ['Autre', 'Chose']), two)).toBeNull();
    const twins = { id: 'toolu_1', questions: [q('Durée', 'Même énoncé ?', D1), q('Équipe', 'Même énoncé ?', D1)] };
    expect(dialogFull(screen(['Même énoncé ?'], D1), twins)).toBeNull();
  });
});

// ── L'énoncé qui part avec la réponse : le serveur le retrouve à l'écran avant de taper.
const alm = /\nfunction dialogAlso\(d, text\) \{[\s\S]*?\n\}\n/.exec(js);
if (!alm) throw new Error('dialogAlso introuvable dans la page');
const dialogAlso = new Function(`${alm[0]}; return dialogAlso;`)() as (d: unknown, text: string) => string[];

describe('dialogAlso — les lignes de la question, revérifiées avec l’option', () => {
  test('les lignes non vides de l’énoncé, telles qu’elles se lisent à l’écran', () => {
    expect(dialogAlso(parseDialog(PLAIN)!, PLAIN)).toEqual(['☐ Couleur', 'Quelle couleur ?']);
    for (const l of dialogAlso(parseDialog(PREVIEW)!, PREVIEW)) expect(PREVIEW).toContain(l);
    expect(dialogAlso(parseDialog(PREVIEW)!, PREVIEW)).toContain('Où veux-tu retrouver les brouillons ?');
  });
  test('question longue : les 8 dernières lignes ; une ligne absente de l’écran, ou trop longue, ne part pas', () => {
    expect(dialogAlso(parseDialog(LONG)!, LONG)).toEqual(Array.from({ length: 8 }, (_, i) => `- Étape ${i + 23} du plan`));
    expect(dialogAlso({ q: 'présente\nabsente\n' + 'x'.repeat(301) }, 'écran : présente, ' + 'x'.repeat(301))).toEqual(['présente']);
    expect(dialogAlso(null, PLAIN)).toEqual([]); expect(dialogAlso({ q: '' }, PLAIN)).toEqual([]);
  });
});

// ── Demande de permission à compte à rebours : la ligne qui change à chaque seconde ne compte ni dans l'énoncé
// revérifié par le serveur, ni dans ce qui dit que le dialogue a changé.
describe('parseDialog — ligne à compte à rebours', () => {
  const at = (left: string): string => [' Bash command', '   rm -f -- *', ' Dangerous rm operation on working directory',
    ` ⚠ Claude Code will automatically block this request in ${left}, to avoid holding up an unattended session`, '', ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No', '', ' Esc to cancel'].join('\n');
  test('lue à part, hors de la question', () => {
    const d = parseDialog(at('1:14'))! as unknown as { q: string; tick: string };
    expect(d.tick).toBe('⚠ Claude Code will automatically block this request in 1:14, to avoid holding up an unattended session');
    expect(d.q.split('\n')).toEqual(['Bash command', 'rm -f -- *', 'Dangerous rm operation on working directory', 'Do you want to proceed?']);
    expect((parseDialog(at('45s'))! as unknown as { tick: string }).tick).toContain('in 45s');
    expect((parseDialog(PLAIN)! as unknown as { tick: string }).tick).toBe('');
  });
  test('la phrase suffit, quel que soit le format de la durée ; une heure dans une question n’en est pas une', () => {
    for (const left of ['1m 14s', '74 seconds', '0:05', '2 min 3 s']) expect((parseDialog(at(left))! as unknown as { tick: string }).tick).toContain('in ' + left);
    const hour = parseDialog([' Réunion à 17:00, on livre avant ?', ' ❯ 1. Yes', '   2. No', '', ' Esc to cancel'].join('\n'))! as unknown as { q: string; tick: string };
    expect(hour.tick).toBe(''); expect(hour.q).toBe('Réunion à 17:00, on livre avant ?');
  });
  test('une seconde plus tard : mêmes lignes à retrouver à l’écran, toutes encore là', () => {
    const also = dialogAlso(parseDialog(at('1:14'))!, at('1:14'));
    expect(also).toEqual(['Bash command', 'rm -f -- *', 'Dangerous rm operation on working directory', 'Do you want to proceed?']);
    for (const l of also) expect(at('1:13')).toContain(l);
  });
});

// ── Clic en cours dans le panneau : il n'est pas refait dessous.
const prm = /\nfunction pressHolds\(at, now\) \{[\s\S]*?\n\}\n/.exec(js);
if (!prm) throw new Error('pressHolds introuvable dans la page');
const pressHolds = new Function(`${prm[0]}; return pressHolds;`)() as (at: number, now: number) => boolean;

describe('pressHolds — le panneau attend la fin du clic', () => {
  test('appui en cours : oui ; aucun appui, appui de plus de 3 s ou horloge reculée : non', () => {
    expect(pressHolds(1000, 1000)).toBe(true); expect(pressHolds(1000, 3999)).toBe(true);
    expect(pressHolds(0, 1000)).toBe(false); expect(pressHolds(1000, 4000)).toBe(false); expect(pressHolds(1000, 900)).toBe(false);
  });
});

// ── Mettre le dialogue de côté : les touches qui choisissent « Chat about this ».
const am = /\nfunction asideKeys\(d, text\) \{[\s\S]*?\n\}\n/.exec(js);
if (!am) throw new Error('asideKeys introuvable dans la page');
const asideKeys = new Function(`${am[0]}; return asideKeys;`)() as (d: unknown, text: string) => { keys: Array<{ k?: string; t?: string }>; expect: string } | null;

describe('asideKeys — choisir « Chat about this »', () => {
  const down = { k: 'Down' }, enter = { k: 'Enter' };
  test('ligne numérotée : son chiffre', () => {
    expect(asideKeys(parseDialog(LONG)!, LONG)).toEqual({ keys: [{ t: '4' }], expect: '4. Chat about this' });
  });
  test('question avec aperçu : un ↓ de plus que pour la dernière option, puis Entrée', () => {
    expect(asideKeys(parseDialog(PREVIEW)!, PREVIEW)).toEqual({ keys: [down, down, enter], expect: 'Chat about this' });
    const second = PREVIEW.replace('❯ 1. ', '  1. ').replace('  2. Dans', '❯ 2. Dans');
    expect(asideKeys(parseDialog(second)!, second)).toEqual({ keys: [down, enter], expect: 'Chat about this' });
  });
  test('curseur déjà sur la ligne : Entrée seule', () => {
    const on = PREVIEW.replace('❯ 1. ', '  1. ').replace('  Chat about this', '❯ Chat about this');
    expect(asideKeys(parseDialog(on)!, on)).toEqual({ keys: [enter], expect: 'Chat about this' });
  });
  test('ligne absente, curseur introuvable, ou ligne sans numéro hors aperçu : rien', () => {
    const none = PREVIEW.replace('  Chat about this', '');
    expect(asideKeys(parseDialog(none)!, none)).toBeNull();
    const lost = PREVIEW.replace('❯ 1. ', '  1. ');
    expect(asideKeys(parseDialog(lost)!, lost)).toBeNull();
    expect(asideKeys(parseDialog(PLAIN)!, PLAIN)).toBeNull();
  });
});

// ── Menu ouvert sous une réponse qui finit par une liste numérotée (relevé : « /mcp » après trois étapes proposées).
const STEPS = ['● Trois pistes :', '', '  1. Dans ce menu : descends sur la ligne du serveur, puis Entrée.', '     Choisis « Reconnect ».', '  2. Si la croix reste : regarde le connecteur.',
  '  3. Si le connecteur est bien là : le serveur est sans doute en panne.', '', '✻ Crunched for 13s · done 9:17'];
const MENU = ['  MCP servers', '  3 servers', '', '    User MCPs (C:\\Users\\someone\\.claude.json)', '  ❯ ✔ notes                                       12 tools',
  '    ⚠ billing                                     needs sign-in', '', '  Learn more: https://example.com/docs/mcp', '', '  ↑/↓ to navigate · Enter to view · Esc to close'];

describe('parseDialog — menu ouvert sous une liste numérotée de la conversation', () => {
  test('la liste de la réponse précédente n’est pas prise pour les options du menu', () => {
    expect(parseDialog([...STEPS, BAR, ...MENU].join('\n'))).toBeNull();
    expect(parseDialog([...STEPS, '▔'.repeat(60), ...MENU].join('\n'))).toBeNull();
  });
  test('un dialogue garde ses options : « Chat about this » sous son trait, numéroté ou non', () => {
    expect(parseDialog(PLAIN)!.opts).toHaveLength(3); expect(parseDialog(PREVIEW)!.opts).toHaveLength(2);
    expect(parseDialog(LONG)!.opts.map((o) => o.label)).toEqual(['Approve Plan', 'Request Changes', 'Type something.', 'Chat about this']);
  });
  test('la même liste sous un vrai dialogue ouvert plus bas : ce sont ses options à lui', () => {
    expect(parseDialog([...STEPS, ...PLAIN.split('\n')].join('\n'))!.opts.map((o) => o.label)).toEqual(['Rouge', 'Bleu', 'Type something.']);
  });
});

describe('parseDialog — question avec aperçu', () => {
  test('les libellés s\'arrêtent au cadre, la suite de libellé reste une description', () => {
    const d = parseDialog(PREVIEW)!;
    expect(d.opts.map((o) => o.label)).toEqual(['Section en tête de liste', 'Dans le formulaire « + »']);
    expect(d.opts[0]!.desc).toEqual(['(Recommandé)']); expect(d.opts[1]!.desc).toEqual([]);
    expect(d.opts[0]!.sel).toBe(true); expect(d.q).toContain('Où veux-tu retrouver les brouillons ?');
  });
  test('signalée comme telle : la page la pilote aux flèches, pas aux chiffres', () => {
    expect(parseDialog(PREVIEW)!.preview).toBe(true);
  });
  test('le texte recherché à l\'écran avant la frappe y figure tel quel', () => {
    for (const o of parseDialog(PREVIEW)!.opts) { expect(PREVIEW).toContain(o.expect); expect(o.expect).not.toMatch(/[┌│]/); }
  });
  test('question ordinaire : inchangée, pilotée par son chiffre', () => {
    const d = parseDialog(PLAIN)!;
    expect(d.preview).toBe(false); expect(d.opts.map((o) => o.label)).toEqual(['Rouge', 'Bleu', 'Type something.']); expect(d.opts[0]!.desc).toEqual(['La plus vive']);
  });
});
