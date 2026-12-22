// Page : fonctions PURES des tâches sans terminal (module « headless »), découpées dans page/headless.js (et le bandeau
// d'une session sans terminal, dans app.js) et exécutées seules.
import { describe, expect, test } from 'vitest';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
const T = (fr: string) => fr;
function cut(name: string, sig: string): string {
  const m = new RegExp(`\\nfunction ${name}\\(${sig}\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js);
  if (!m) throw new Error(`${name} introuvable dans la page`);
  return m[0];
}
const SRC = {
  htSection: cut('htSection', 't'), htSections: cut('htSections', 'tasks'), htCounts: cut('htCounts', 'tasks, since'), htCost: cut('htCost', 't, locale'),
  htSpan: cut('htSpan', 'seconds'), htLinks: cut('htLinks', 't'), htLook: cut('htLook', 't'), htView: cut('htView', 't, now'), htActs: cut('htActs', 't, write, live'),
  htAgain: cut('htAgain', 't'), htCell: cut('htCell', 'tasks, since'), htGroupOf: cut('htGroupOf', 'tasks, ids, open'), newFormMode: cut('newFormMode', 'offered, fork, prefill, cwd, want, kept'),
  htDraft: cut('htDraft', 'f, id'), htKindPick: cut('htKindPick', 'kinds, want'), headlessBanner: cut('headlessBanner', 'entrypoint, task'),
  htFarTasks: cut('htFarTasks', 'machine, tasks, shift, at, down'), htMerge: cut('htMerge', 'own, far'), htShown: cut('htShown', 'tasks, pick'), htLive: cut('htLive', 'tasks'),
  htSpread: cut('htSpread', 'tasks, since, hosts'), htHostChoices: cut('htHostChoices', 'here, peers, no, keep'),
};
/** La fonction `name`, avec celles dont elle se sert (`deps`), et `T` en français. */
function load(name: keyof typeof SRC, ...deps: (keyof typeof SRC)[]): (...a: unknown[]) => any {
  return new Function('T', `${deps.map((d) => SRC[d]).join('')}${SRC[name]}; return ${name};`)(T) as (...a: unknown[]) => any;
}
const htSection = load('htSection');
const htSections = load('htSections', 'htSection');
const htCounts = load('htCounts', 'htSection');
const htCost = load('htCost');
const htSpan = load('htSpan');
const htLinks = load('htLinks');
const htLook = load('htLook');
const htView = load('htView', 'htLook', 'htSpan');
const htActs = load('htActs', 'htSection');
const htAgain = load('htAgain');
const htCell = load('htCell', 'htSection', 'htCounts');
const htGroupOf = load('htGroupOf', 'htLook');
const newFormMode = load('newFormMode');
const htDraft = load('htDraft');
const htKindPick = load('htKindPick');
const headlessBanner = load('headlessBanner');
const htFarTasks = load('htFarTasks');
const htMerge = load('htMerge', 'htFarTasks');
const htShown = load('htShown');
const htLive = load('htLive');
const htSpread = load('htSpread', 'htSection', 'htCounts');
const htHostChoices = load('htHostChoices');

const NOW = Date.UTC(2026, 10, 20, 14, 0); const M = 60000; const DAY = NOW - 14 * 60 * M;   // « minuit » : 14 h plus tôt
const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const task = (o: Record<string, unknown>) => ({ id: ID(1), kind: { id: 'ticket', label: 'Créer un ticket', icon: '🎫' }, head: 'L’export oublie les avoirs', text: 'L’export oublie les avoirs', cwd: 'C:\\src\\app', model: 'sonnet',
  by: 'page', notify: false, state: 'done', outcome: 'done', stopping: null, startedAt: NOW - 10 * M, endedAt: NOW - 9 * M, seconds: 40, timeoutMs: 10 * M, costUsd: 0.06, summary: 'ticket créé',
  created: [], links: [], question: '', error: '', denials: 0, seenAt: null, resumedAt: null, files: [], session: null, ...o });

describe('sections de l’écran « Sans terminal »', () => {
  test('« À toi » : bute, à lire, échec, lancement impossible, délai, interrompue — tant qu’elle n’est pas vue', () => {
    for (const state of ['blocked', 'unread', 'failed', 'nostart', 'timeout', 'interrupted']) {
      expect(htSection(task({ state })), state).toBe('mine');
      expect(htSection(task({ state, seenAt: NOW })), state + ' vue').toBe('done');
    }
    for (const state of ['done', 'stopped', 'resumed']) expect(htSection(task({ state })), state).toBe('done');
    expect(htSection(task({ state: 'running', endedAt: null }))).toBe('running');
  });
  test('tri : « À toi » et « Terminées », la fin la plus récente d’abord ; « En cours », la plus ancienne d’abord', () => {
    const s = htSections([
      task({ id: ID(1), state: 'done', endedAt: NOW - 30 * M }), task({ id: ID(2), state: 'failed', endedAt: NOW - 20 * M }), task({ id: ID(3), state: 'blocked', endedAt: NOW - 5 * M }),
      task({ id: ID(4), state: 'running', startedAt: NOW - 2 * M, endedAt: null }), task({ id: ID(5), state: 'running', startedAt: NOW - 8 * M, endedAt: null }),
      task({ id: ID(6), state: 'stopped', endedAt: NOW - 1 * M }), task({ id: ID(7), state: 'failed', seenAt: NOW, endedAt: NOW - 50 * M }), null, { state: 'done' },
    ]);
    expect(s.mine.map((t: any) => t.id)).toEqual([ID(3), ID(2)]);
    expect(s.running.map((t: any) => t.id)).toEqual([ID(5), ID(4)]);
    expect(s.done.map((t: any) => t.id)).toEqual([ID(6), ID(1), ID(7)]);
    expect(htSections(null)).toEqual({ mine: [], running: [], done: [] });
  });
});

describe('compteurs', () => {
  test('en cours, à toi, échecs non vus, finies aujourd’hui, coût du jour', () => {
    const c = htCounts([
      task({ state: 'running', endedAt: null, costUsd: null }), task({ state: 'running', endedAt: null, costUsd: 9 }),
      task({ state: 'blocked', costUsd: 0.1 }), task({ state: 'failed', costUsd: 0.2 }), task({ state: 'failed', seenAt: NOW, costUsd: 0.3 }),
      task({ state: 'done', costUsd: 0.24 }), task({ state: 'stopped', costUsd: null }), task({ state: 'done', endedAt: DAY - M, costUsd: 5 }),
    ], DAY);
    expect(c).toMatchObject({ running: 2, mine: 2, failed: 1, today: 5 });
    expect(c.cost).toBeCloseTo(0.84, 5);   // ni la tâche en cours, ni celle d'hier, ni celle dont le coût n'est pas connu
    expect(htCounts([task({ state: 'stopped', costUsd: null })], DAY)).toEqual({ running: 0, mine: 0, failed: 0, today: 1, cost: null });
    expect(htCounts(undefined, DAY)).toEqual({ running: 0, mine: 0, failed: 0, today: 0, cost: null });
  });
});

describe('coût et durée affichés', () => {
  test('jamais de coût pour une tâche en cours ; rien quand il n’est pas connu ; « < 0,01 $ » pour zéro', () => {
    expect(htCost(task({ state: 'running', costUsd: 0.5 }), 'fr-FR')).toBe('');
    expect(htCost(task({ state: 'stopped', costUsd: null }), 'fr-FR')).toBe('');
    expect(htCost(task({ costUsd: 0 }), 'fr-FR')).toBe('< 0,01 $');
    expect(htCost(task({ costUsd: 0.06 }), 'fr-FR')).toBe('0,06 $');
    expect(htCost(task({ costUsd: 1.5 }), 'fr-FR')).toBe('1,50 $');
    expect(htCost(task({ costUsd: 0.84 }), 'en-US')).toBe('0.84 $');
    expect(htCost(null, 'fr-FR')).toBe('');
  });
  test('durée : secondes, minutes, heures', () => {
    expect([0, 40, 60, 245, 3600, 3900].map((s) => htSpan(s))).toEqual(['0 s', '40 s', '1 min', '4 min', '1 h 00', '1 h 05']);
    expect(htSpan(undefined)).toBe('0 s');
  });
});

describe('liens d’une tâche', () => {
  test('http(s) seulement, hôte donné pour le survol ; ce qu’elle a créé d’abord', () => {
    const l = htLinks(task({
      created: [{ label: 'HD-111111', url: 'https://tickets.example.com/t/111111' }, { label: 'HD-222222' }],
      links: [{ label: 'la pull request', url: 'http://git.example.com/pr/7' }, { label: 'piège', url: 'javascript:alert(1)' }, { label: 'fichier', url: 'file:///C:/secret.txt' },
        { label: 'données', url: 'data:text/html,<script>1</script>' }, { label: 'faux hôte', url: 'https://tickets.example.com@evil.example.com/x' }, { label: 'cassé', url: 'pas une adresse' }, { label: '', url: 'https://sans-nom.example.com/' }],
    }));
    expect(l).toEqual([
      { label: 'HD-111111', url: 'https://tickets.example.com/t/111111', host: 'tickets.example.com', made: true },
      { label: 'HD-222222', url: null, host: '', made: true },                      // créé sans adresse : reste lisible, en texte
      { label: 'la pull request', url: 'http://git.example.com/pr/7', host: 'git.example.com', made: false },
      { label: 'sans-nom.example.com', url: 'https://sans-nom.example.com/', host: 'sans-nom.example.com', made: false },
    ]);
  });
  test('un « créé » dont l’adresse n’est pas sûre garde son nom, sans lien ; une adresse déjà rendue n’est pas redite', () => {
    const l = htLinks(task({ created: [{ label: 'HD-111111', url: 'javascript:void(0)' }, { label: 'page', url: 'https://pages.example.com/a' }], links: [{ label: 'la même', url: 'https://pages.example.com/a' }] }));
    expect(l).toEqual([{ label: 'HD-111111', url: null, host: '', made: true }, { label: 'page', url: 'https://pages.example.com/a', host: 'pages.example.com', made: true }]);
    expect(htLinks(task({ created: null, links: undefined }))).toEqual([]);
    expect(htLinks(null)).toEqual([]);
  });
});

describe('ligne d’une tâche', () => {
  test('en cours : ce que dit sa session, sa durée depuis le lancement ; une erreur de l’API se lit à part', () => {
    const v = htView(task({ state: 'running', endedAt: null, startedAt: NOW - 4 * M, session: { status: 'busy', reply: 'Je lis les tests.\n\n**Je compare** avec `main`.', apiError: null } }), NOW);
    expect(v).toMatchObject({ look: 'busy', mark: '⏳', word: 'en cours', kind: '🎫 Créer un ticket', head: 'L’export oublie les avoirs', text: 'Je compare avec main.', apiError: null, bad: false, span: '4 min', by: '' });
    expect(htView(task({ state: 'running', endedAt: null, session: null }), NOW).text).toBe('démarre…');
    expect(htView(task({ state: 'running', endedAt: null, stopping: 'stopped', session: { reply: 'x' } }), NOW).text).toBe('arrêt demandé…');
    expect(htView(task({ state: 'running', endedAt: null, session: { status: 'idle', reply: null, apiError: 'rate_limit' } }), NOW).apiError).toBe('rate_limit');
  });
  test('finie : son résumé ; elle bute : sa question ; échec : son erreur, en rouge ; délai : sa durée permise', () => {
    expect(htView(task({}), NOW)).toMatchObject({ look: 'done', mark: '✓', word: 'finie', text: 'ticket créé', bad: false, span: '40 s' });
    expect(htView(task({ state: 'blocked', summary: 'deux voisins', question: 'Lequel des deux tickets voisins ?' }), NOW)).toMatchObject({ look: 'ask', mark: '❓', word: 'bute', text: 'Lequel des deux tickets voisins ?', bad: false });
    expect(htView(task({ state: 'unread', summary: '' }), NOW)).toMatchObject({ look: 'ask', word: 'finie, à lire', text: '' });
    expect(htView(task({ state: 'failed', summary: '', error: 'quota épuisé' }), NOW)).toMatchObject({ look: 'waiting', mark: '✗', word: 'échec', text: 'quota épuisé', bad: true });
    expect(htView(task({ state: 'nostart', summary: '', error: 'claude introuvable' }), NOW)).toMatchObject({ look: 'waiting', word: 'lancement impossible', bad: true });
    expect(htView(task({ state: 'timeout', summary: '', timeoutMs: 30 * M }), NOW)).toMatchObject({ look: 'waiting', word: 'délai dépassé', text: 'arrêtée au bout de 30 min', bad: true });
    expect(htView(task({ state: 'stopped', summary: '' }), NOW)).toMatchObject({ look: 'idle', mark: '■', word: 'arrêtée', bad: false });
    expect(htView(task({ state: 'resumed' }), NOW)).toMatchObject({ look: 'idle', mark: '↻', word: 'reprise dans un terminal' });
  });
  test('une fois vue, une tâche en échec ou qui bute n’est plus en couleur ; la provenance se dit quand ce n’est pas la page', () => {
    expect(htLook(task({ state: 'failed', seenAt: NOW }))).toBe('idle');
    expect(htLook(task({ state: 'blocked', seenAt: NOW }))).toBe('idle');
    expect(htLook(task({ state: 'done', seenAt: NOW }))).toBe('done');
    expect(['page', 'remote', 'peer', 'local'].map((by) => htView(task({ by }), NOW).by)).toEqual(['', 'lancée à distance', 'lancée d’un autre poste', 'lancée par un process du poste']);
    expect(htView(task({ head: '', text: 'ligne une\n  ligne deux' }), NOW).head).toBe('ligne une ligne deux');
  });
});

describe('gestes d’une tâche', () => {
  test('selon l’état', () => {
    expect(htActs(task({ state: 'running', endedAt: null }), true, false)).toEqual(['stop']);
    expect(htActs(task({ state: 'running', endedAt: null, stopping: 'stopped' }), true, false)).toEqual(['stopping']);
    expect(htActs(task({ state: 'done' }), true, false)).toEqual(['resume', 'again']);
    expect(htActs(task({ state: 'blocked' }), true, false)).toEqual(['resume', 'seen', 'again']);
    expect(htActs(task({ state: 'failed', seenAt: NOW }), true, false)).toEqual(['resume', 'again']);
    expect(htActs(task({ state: 'nostart' }), true, false)).toEqual(['seen', 'again']);              // jamais partie : aucune conversation à reprendre
    expect(htActs(task({ state: 'stopped' }), true, false)).toEqual(['resume', 'again']);
  });
  test('reprise dans un terminal : on va à la session ouverte au lieu de la rouvrir ; en lecture seule, aucun ordre', () => {
    expect(htActs(task({ state: 'resumed' }), true, true)).toEqual(['session', 'again']);
    expect(htActs(task({ state: 'resumed' }), true, false)).toEqual(['resume', 'again']);            // sa session est fermée depuis
    expect(htActs(task({ state: 'running', endedAt: null }), false, false)).toEqual([]);
    expect(htActs(task({ state: 'running', endedAt: null, stopping: 'timeout' }), false, false)).toEqual(['stopping']);
    expect(htActs(task({ state: 'blocked' }), false, false)).toEqual([]);
    expect(htActs(task({ state: 'resumed' }), false, true)).toEqual(['session']);
    expect(htActs(null, true, false)).toEqual([]);
  });
  test('relancer : même poste, même type, même consigne, même dossier ; prévient quand la tentative a déjà créé quelque chose', () => {
    const a = htAgain(task({ created: [{ label: 'HD-111111', url: 'https://tickets.example.com/t/111111' }, { label: '  ' }], notify: true }));
    expect(a.form).toEqual({ host: '', kind: 'ticket', text: 'L’export oublie les avoirs', cwd: 'C:\\src\\app', model: 'sonnet', notify: true });
    expect(htAgain(task({ machine: 'portable' })).form.host).toBe('portable');
    expect(a.made).toEqual(['HD-111111']);
    expect(htAgain(task({})).made).toEqual([]);
  });
});

describe('case de la ligne des signaux', () => {
  test('« n en cours, m à toi » ; orange quand une tâche attend, rouge sur un échec non vu', () => {
    const run = task({ state: 'running', endedAt: null });
    expect(htCell([run, run], DAY)).toMatchObject({ key: 'headless', big: '2 en cours', level: 'busy', stale: false, go: { view: 'headless' } });
    expect(htCell([run, run, task({ state: 'blocked' })], DAY)).toMatchObject({ big: '2 en cours, 1 à toi', level: 'ask' });
    expect(htCell([task({ state: 'unread' }), task({ state: 'failed' })], DAY)).toMatchObject({ big: '2 à toi', level: 'waiting' });
    expect(htCell([task({ state: 'failed' })], DAY)!.tip).toMatch(/1 en échec, pas encore vue/);
  });
  test('rien à dire : pas de case', () => {
    expect(htCell([task({}), task({ state: 'failed', seenAt: NOW }), task({ state: 'stopped' })], DAY)).toBeNull();
    expect(htCell([], DAY)).toBeNull();
    expect(htCell(null, DAY)).toBeNull();
  });
});

describe('une session n’apparaît qu’une fois', () => {
  const open = [
    { sessionId: ID(1), pid: 11, headless: true, model: 'claude-sonnet-5-6', tokens: 900 },   // la session sans terminal de la tâche en cours
    { sessionId: ID(2), pid: 12, headless: false },                                           // une tâche reprise dans un terminal
    { sessionId: ID(8), pid: 18, headless: true },                                            // une tâche ancienne, hors de la liste lue
    { sessionId: ID(9), pid: 19, headless: true }, { sessionId: 'autre', pid: 20, headless: false },   // rien à voir avec les tâches
  ];
  const g = htGroupOf([task({ id: ID(1), state: 'running', endedAt: null }), task({ id: ID(2), state: 'resumed' }), task({ id: ID(3), state: 'nostart' }), null], [ID(1), ID(2), ID(3), ID(8)], open);
  test('la session sans terminal d’une tâche est absorbée, même ancienne ; une session interactive du même identifiant reste', () => {
    expect([...g.absorbed].sort()).toEqual([ID(1), ID(8)]);
    expect(g.absorbed.has(ID(2))).toBe(false);
    expect([...g.ids].sort()).toEqual([ID(1), ID(2), ID(3), ID(8)]);      // écartés de « Fermées »
  });
  test('un élément par tâche lue : clé « task:<id> », couleur, modèle et contexte de sa session, session ouverte à laquelle renvoyer', () => {
    expect(g.items.map((i: any) => [i.kind, i.key, i.look, i.running, i.sessionId, i.resumed])).toEqual([
      ['task', 'task:' + ID(1), 'busy', true, ID(1), null], ['task', 'task:' + ID(2), 'idle', false, ID(2), ID(2)], ['task', 'task:' + ID(3), 'waiting', false, null, null]]);
    expect(g.items[0]).toMatchObject({ model: 'claude-sonnet-5-6', tokens: 900, title: '🎫 Créer un ticket · L’export oublie les avoirs', at: NOW - 10 * M });
    expect(g.items[1]).toMatchObject({ model: 'sonnet', tokens: null });
    expect(g.items.every((i: any) => i.cwd === undefined && i.status === undefined)).toBe(true);   // rien qui le ferait prendre pour une session
  });
  test('serveur d’avant (sans `ids`) : les tâches lues suffisent ; sans tâche : rien', () => {
    expect([...htGroupOf([task({ id: ID(1) })], undefined, open).absorbed]).toEqual([ID(1)]);
    const none = htGroupOf(null, null, open);
    expect([none.items, [...none.absorbed], [...none.ids]]).toEqual([[], [], []]);
  });
});

describe('tâches de plusieurs postes', () => {
  const own = { now: NOW, tasks: [task({ id: ID(1), state: 'running', endedAt: null }), task({ id: ID(2), state: 'blocked' })], ids: [ID(1), ID(2), ID(7)] };
  const far = (tasks: unknown[], o: Record<string, unknown> = {}) => ({ view: { now: NOW, tasks, ids: (tasks as { id: string }[]).map((t) => t.id) }, at: NOW, down: false, shift: 0, ...o });
  test('une tâche d’ailleurs porte son poste, la date de son relevé, et ses dates à l’horloge d’ici', () => {
    const [t] = htFarTasks('portable', [task({ id: ID(3), startedAt: 1000, endedAt: 2000, seenAt: null, resumedAt: 3000 }), null, { state: 'done' }], 500, NOW, false);
    expect(t).toMatchObject({ id: ID(3), machine: 'portable', far: { at: NOW, down: false }, startedAt: 1500, endedAt: 2500, seenAt: null, resumedAt: 3500 });
    expect(htFarTasks('portable', [task({ id: ID(3), endedAt: null })], NaN, NOW, true)[0]).toMatchObject({ endedAt: null, startedAt: NOW - 10 * M, far: { down: true } });
    expect(htFarTasks('portable', null, 0, NOW, false)).toEqual([]);
    expect(JSON.stringify(htFarTasks('portable', [task({ id: ID(3) })], 0, NOW, false))).not.toContain('args');
  });
  test('fusion : celles d’ici d’abord, puis les postes par ordre de nom ; tous les identifiants gardés ; un poste par vue lue', () => {
    const m = htMerge(own, { portable: far([task({ id: ID(4), state: 'failed' })]), fixe: far([task({ id: ID(5) }), task({ id: ID(1) })], { down: true, at: NOW - 5 * M }), jamais: null, vide: { view: null } });
    expect(m.tasks.map((t: any) => [t.id, t.machine || ''])).toEqual([[ID(1), ''], [ID(2), ''], [ID(5), 'fixe'], [ID(4), 'portable']]);   // ID(1) d'un autre poste : pas redit
    expect(m.ids).toEqual([ID(1), ID(2), ID(7), ID(5), ID(1), ID(4)]);
    expect(m.hosts).toEqual([{ name: '', n: 2, at: 0, down: false }, { name: 'fixe', n: 1, at: NOW - 5 * M, down: true }, { name: 'portable', n: 1, at: NOW, down: false }]);
    expect(m.tasks[2].far).toEqual({ at: NOW - 5 * M, down: true });
  });
  test('module éteint ici : les tâches des autres postes seulement ; rien de lu : rien', () => {
    const m = htMerge(null, { portable: far([task({ id: ID(4) })]) });
    expect(m.tasks.map((t: any) => t.machine)).toEqual(['portable']); expect(m.hosts.map((h: any) => h.name)).toEqual(['portable']);
    expect(htMerge(null, {})).toEqual({ tasks: [], ids: [], hosts: [] });
    expect(htMerge({ tasks: [task({})] }, null).hosts).toEqual([{ name: '', n: 1, at: 0, down: false }]);
  });
  const all = htMerge(own, { portable: far([task({ id: ID(4), state: 'failed' }), task({ id: ID(6), state: 'running', endedAt: null })]), fixe: far([task({ id: ID(5), state: 'unread' })], { down: true }) });
  test('filtre par poste : tous, celui-ci, ou un autre', () => {
    expect(htShown(all.tasks, null)).toHaveLength(5); expect(htShown(all.tasks, undefined)).toHaveLength(5);
    expect(htShown(all.tasks, '').map((t: any) => t.id)).toEqual([ID(1), ID(2)]);
    expect(htShown(all.tasks, 'portable').map((t: any) => t.id)).toEqual([ID(4), ID(6)]);
    expect(htShown(all.tasks, 'absent')).toEqual([]); expect(htShown(null, 'portable')).toEqual([]);
  });
  test('les compteurs ne comptent que les postes qui répondent ; le dernier relevé d’un poste muet reste affiché', () => {
    expect(htLive(all.tasks).map((t: any) => t.id)).toEqual([ID(1), ID(2), ID(4), ID(6)]);
    expect(htCounts(htLive(all.tasks), DAY)).toMatchObject({ running: 2, mine: 2, failed: 1 });
    expect(htSections(htShown(all.tasks, 'fixe')).mine.map((t: any) => t.id)).toEqual([ID(5)]);
    expect(htLive(null)).toEqual([]);
    // La case des signaux, tous postes joignables confondus.
    expect(htCell(htLive(all.tasks), DAY)).toMatchObject({ big: '2 en cours, 2 à toi', level: 'waiting' });
  });
  test('répartition par poste, pour le survol : celui-ci d’abord ; un poste sans rien n’est pas dit ; un poste muet l’est, sans chiffres', () => {
    expect(htSpread(htLive(all.tasks), DAY, all.hosts)).toEqual(['ce poste : 1 en cours, 1 à toi', '🖧 fixe : ne répond plus', '🖧 portable : 1 en cours, 1 à toi']);
    const calm = htMerge(own, { portable: far([task({ id: ID(4), state: 'done' })]) });
    expect(htSpread(calm.tasks, DAY, calm.hosts)).toEqual(['ce poste : 1 en cours, 1 à toi']);
    expect(htSpread(own.tasks, DAY, htMerge(own, {}).hosts)).toEqual([]);   // un seul poste : rien à répartir
    expect(htSpread([], DAY, null)).toEqual([]);
  });
  test('dans la liste : la tâche d’un autre poste porte ce poste (conversation par le relais) ; reprise là-bas, elle renvoie à la session de ce poste', () => {
    const g = htGroupOf(all.tasks, all.ids, [{ sessionId: ID(1), pid: 11, headless: true }, { sessionId: ID(4), pid: 44, machine: 'portable', headless: false }]);
    const by = (id: string) => g.items.find((i: any) => i.key === 'task:' + id);
    expect(by(ID(1))).not.toHaveProperty('machine');
    expect(by(ID(4))).toMatchObject({ machine: 'portable', resumed: ID(4), sessionId: ID(4) });
    expect(by(ID(6))).toMatchObject({ machine: 'portable', resumed: null, running: true });
    expect([...g.absorbed]).toEqual([ID(1)]);
  });
});

describe('postes du formulaire', () => {
  const peers = [{ name: 'portable', ok: true, host: { headless: true } }, { name: 'ancien', ok: true, host: { server: { version: '1.0.0' } } }, { name: 'eteint', ok: false, host: null }, null, { ok: true }];
  test('celui-ci, puis chaque autre poste qui répond ; sans le module ou plus ancien : listé, non proposé', () => {
    expect(htHostChoices(true, peers, [], '')).toEqual([{ host: '', ok: true, offered: true }, { host: 'portable', ok: true, offered: true }, { host: 'ancien', ok: true, offered: false }]);
  });
  test('module éteint ici : ce poste reste listé, non proposé — on lance chez un autre', () => {
    const c = htHostChoices(false, peers, [], '');
    expect(c[0]).toEqual({ host: '', ok: true, offered: false });
    expect(c.find((x: any) => x.offered)).toEqual({ host: 'portable', ok: true, offered: true });
  });
  test('un poste qui annonce le module et dont la liste n’existe pas (404) n’est pas proposé', () => {
    expect(htHostChoices(true, peers, ['portable'], '').find((x: any) => x.host === 'portable')).toEqual({ host: 'portable', ok: true, offered: false });
  });
  test('le poste d’un brouillon reste listé quand il ne répond plus, ou n’est plus configuré', () => {
    expect(htHostChoices(true, peers, [], 'eteint').at(-1)).toEqual({ host: 'eteint', ok: false, offered: false });
    expect(htHostChoices(true, peers, [], 'retire').at(-1)).toEqual({ host: 'retire', ok: false, offered: false });
    expect(htHostChoices(true, null, null, '')).toEqual([{ host: '', ok: true, offered: true }]);
  });
  test('le brouillon garde le poste', () => {
    expect(htDraft({ host: 'portable', kind: 'ticket', text: 'q' }, 'd1')).toMatchObject({ id: 'd1', host: 'portable', headless: true, kind: 'ticket' });
  });
});

describe('formulaire « Nouvelle session », mode sans terminal', () => {
  const draft = (o: Record<string, unknown>) => ({ title: 't', prompt: 'p', tags: [], draft: { id: 'd1', prompt: 'p', ...o } });
  test('le mode à l’ouverture : module éteint ou session source, jamais ; un brouillon garde le sien ; une demande l’impose ; sinon le dernier choisi', () => {
    expect(newFormMode(false, null, null, null, { form: null }, 'headless')).toBe(false);
    expect(newFormMode(true, { sessionId: 's' }, null, null, { form: null }, 'headless')).toBe(false);
    expect(newFormMode(true, null, draft({ headless: true }), null, null, '')).toBe(true);
    expect(newFormMode(true, null, draft({}), null, null, 'headless')).toBe(false);
    expect(newFormMode(true, null, null, null, { form: null }, '')).toBe(true);
    expect(newFormMode(true, null, { title: 'prérempli', prompt: 'p', tags: [] }, null, null, 'headless')).toBe(false);
    expect(newFormMode(true, null, null, 'C:\\src\\app', null, 'headless')).toBe(false);
    expect(newFormMode(true, null, null, null, null, 'headless')).toBe(true);
    expect(newFormMode(true, null, null, null, null, '')).toBe(false);
  });
  test('le brouillon garde le mode et le type, avec la consigne, le dossier, le modèle et « me prévenir »', () => {
    expect(htDraft({ host: '', kind: 'ticket', text: 'une phrase', cwd: 'C:\\src\\app', model: 'sonnet', notify: true }, 'd1')).toEqual({
      id: 'd1', cwd: 'C:\\src\\app', host: '', prompt: 'une phrase', model: 'sonnet', branch: '', forkFrom: '', forkTitle: '', tags: [], attachments: [], headless: true, kind: 'ticket', notify: true });
    expect(htDraft({ kind: 'read', text: 'q' }, '')).toMatchObject({ id: '', headless: true, kind: 'read', notify: false, cwd: '', model: '' });
  });
  test('le type choisi : celui demandé s’il est proposé, sinon le premier', () => {
    const kinds = [{ id: 'read' }, { id: 'ticket' }];
    expect(htKindPick(kinds, 'ticket')).toBe(kinds[1]);
    expect(htKindPick(kinds, 'retiré')).toBe(kinds[0]);
    expect(htKindPick(kinds, '')).toBe(kinds[0]);
    expect(htKindPick([], 'ticket')).toBeNull();
    expect(htKindPick(null, 'ticket')).toBeNull();
  });
});

describe('bandeau d’une session sans terminal', () => {
  test('une tâche à la demande se pilote depuis l’écran « Sans terminal » ; un automate, depuis son lanceur', () => {
    expect(headlessBanner('sdk-cli', true)).toMatch(/Tâche sans terminal, lancée à la demande.*écran « Sans terminal »/);
    expect(headlessBanner('sdk-cli', true)).not.toMatch(/lanceur/);
    expect(headlessBanner('sdk-cli', false)).toMatch(/Automate sans terminal.*\(sdk-cli\).*depuis son lanceur/);
    expect(headlessBanner(undefined, false)).toMatch(/\(sdk\)/);
  });
});
