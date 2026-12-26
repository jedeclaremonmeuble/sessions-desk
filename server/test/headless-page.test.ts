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
  htCopyForm: cut('htCopyForm', 'it, host, title'), htAgain: cut('htAgain', 't'), htCell: cut('htCell', 'tasks, since'), htGroupOf: cut('htGroupOf', 'tasks, ids, open'), newFormMode: cut('newFormMode', 'offered, fork, prefill, cwd, want, kept'),
  htDraft: cut('htDraft', 'f, id'), htKindPick: cut('htKindPick', 'kinds, want'), headlessBanner: cut('headlessBanner', 'entrypoint, task'),
  htFarTasks: cut('htFarTasks', 'machine, tasks, shift, at, down'), htShift: cut('htShift', 'prev, raw'), htMerge: cut('htMerge', 'own, far'), htShown: cut('htShown', 'tasks, pick'), htLive: cut('htLive', 'tasks'),
  htSpread: cut('htSpread', 'tasks, since, hosts'), htHostChoices: cut('htHostChoices', 'here, peers, no, keep'),
  htPassRows: cut('htPassRows', 'autos, open, since, locale'), htWider: cut('htWider', 'autos, wide'), htRunRows: cut('htRunRows', 'items, ref'), htOtherView: cut('htOtherView', 't, now'),
  htRecent: cut('htRecent', 'rows, from'), htByOrigin: cut('htByOrigin', 'rows, origin'), htOrigins: cut('htOrigins', 'rows, on'), htOriginSpread: cut('htOriginSpread', 'rows, since'), htHostsOf: cut('htHostsOf', 'hosts, rows'),
  htAnswer: cut('htAnswer', 't, write'), htFollow: cut('htFollow', 't, write'), htTurns: cut('htTurns', 't'),
  htLines: cut('htLines', 'text, max'), htWhenRead: cut('htWhenRead', 'value, now, maxMs'), htWhenValue: cut('htWhenValue', 'at'), htWhen: cut('htWhen', 'at, now, locale'),
  htGoLabel: cut('htGoLabel', 'n, later'), htStarted: cut('htStarted', 'r, when'), htFormPlan: cut('htFormPlan', 'F, L'),
  htLinkKind: cut('htLinkKind', 'l, ids'), htLeft: cut('htLeft', 't'), htPill: cut('htPill', 'rows'), htTicketAt: cut('htTicketAt', 't, runs, ids'),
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
const htActs = load('htActs', 'htSection', 'htFollow');
const htAgain = load('htAgain');
const htCopyForm = load('htCopyForm');
const htCell = load('htCell', 'htSection', 'htCounts');
const htGroupOf = load('htGroupOf', 'htLook');
const newFormMode = load('newFormMode');
const htDraft = load('htDraft');
const htKindPick = load('htKindPick');
const headlessBanner = load('headlessBanner');
const htFarTasks = load('htFarTasks');
const htMerge = load('htMerge', 'htFarTasks');
const htShift = load('htShift');
const htShown = load('htShown');
const htLive = load('htLive');
const htSpread = load('htSpread', 'htSection', 'htCounts');
const htHostChoices = load('htHostChoices');
const htPassRows = load('htPassRows');
const htWider = load('htWider');
const htRunRows = load('htRunRows');
const htOtherView = load('htOtherView', 'htSpan');
const htRecent = load('htRecent');
const htByOrigin = load('htByOrigin');
const htOrigins = load('htOrigins');
const htOriginSpread = load('htOriginSpread', 'htSection', 'htCounts');
const htHostsOf = load('htHostsOf');
const htLinkKind = load('htLinkKind');
const htAnswer = load('htAnswer');
const htFollow = load('htFollow');
const htTurns = load('htTurns');
const htLeft = load('htLeft');
const htPill = load('htPill');
const htTicketAt = load('htTicketAt');
const htLines = load('htLines');
const htWhenRead = load('htWhenRead');
const htWhenValue = load('htWhenValue');
const htWhen = load('htWhen');
const htGoLabel = load('htGoLabel');
const htStarted = load('htStarted');
const htFormPlan = load('htFormPlan', 'htLines');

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
    expect(htSections(null)).toEqual({ mine: [], running: [], scheduled: [], done: [] });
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
    expect(htCounts([task({ state: 'stopped', costUsd: null })], DAY)).toEqual({ running: 0, mine: 0, failed: 0, today: 1, cost: null, scheduled: 0 });
    expect(htCounts(undefined, DAY)).toEqual({ running: 0, mine: 0, failed: 0, today: 0, cost: null, scheduled: 0 });
  });
});

describe('coût et durée affichés', () => {
  test('jamais de coût pour une tâche en cours ; « < 0,01 $ » pour zéro', () => {
    expect(htCost(task({ state: 'running', costUsd: 0.5 }), 'fr-FR')).toBe('');
    expect(htCost(task({ state: 'running', costUsd: null }), 'fr-FR')).toBe('');
    expect(htCost(task({ costUsd: 0 }), 'fr-FR')).toBe('< 0,01 $');
    expect(htCost(task({ costUsd: 0.06 }), 'fr-FR')).toBe('0,06 $');
    expect(htCost(task({ costUsd: 1.5 }), 'fr-FR')).toBe('1,50 $');
    expect(htCost(task({ costUsd: 0.84 }), 'en-US')).toBe('0.84 $');
    expect(htCost(null, 'fr-FR')).toBe('');
  });
  test('finie sans coût lisible (arrêtée, hors délai) : « coût inconnu », plutôt que rien ; jamais partie, passe ou run : rien', () => {
    for (const state of ['stopped', 'timeout', 'interrupted', 'failed', 'done']) expect(htCost(task({ state, costUsd: null }), 'fr-FR'), state).toBe('coût inconnu');
    expect(htCost(task({ state: 'nostart', costUsd: null }), 'fr-FR')).toBe('');
    expect(htCost({ origin: 'auto', state: 'done', costUsd: null }, 'fr-FR')).toBe(''); expect(htCost({ origin: 'run', state: 'failed', costUsd: null }, 'fr-FR')).toBe('');
  });
  test('coût lu dans le transcript faute de réponse finale : dit approché', () => {
    expect(htCost(task({ state: 'stopped', costUsd: 0.12, costFrom: 'transcript' }), 'fr-FR')).toBe('≈ 0,12 $');
    expect(htCost(task({ state: 'timeout', costUsd: 0, costFrom: 'transcript' }), 'fr-FR')).toBe('≈ < 0,01 $');
    expect(htCost(task({ costUsd: 0.12, costFrom: null }), 'fr-FR')).toBe('0,12 $');
    // Le coût du jour le compte comme un autre.
    expect(htCounts([task({ id: ID(1), costUsd: 0.5 }), task({ id: ID(2), state: 'stopped', costUsd: 0.12, costFrom: 'transcript' }), task({ id: ID(3), state: 'stopped', costUsd: null })], DAY).cost).toBeCloseTo(0.62);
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
    // La copie d'une conversation se relance de la même source ; une tâche ordinaire n'en porte pas.
    expect(htAgain(task({ from: { id: 's1', title: 'HD-111111 · dev', costUsd: 2 } })).form.from).toEqual({ id: 's1', title: 'HD-111111 · dev' });
    expect(htAgain(task({})).form).not.toHaveProperty('from');
  });
  test('htCopyForm : un run terminé, sur le poste du lanceur ; rien pour un run en cours, sans conversation, ou au dossier disparu', () => {
    const run = (o: Record<string, unknown> = {}): unknown => ({ kind: 'run', run: { hd: '111111', phase: 'dev', running: false, sessionId: 's1', ...o } });
    expect(htCopyForm(run(), 'portable', 'HD-111111 · dev')).toMatchObject({ host: 'portable', kind: 'session', text: '', from: { id: 's1', title: 'HD-111111 · dev' } });
    for (const o of [{ running: true }, { sessionId: null }, { cwdGone: true }]) expect(htCopyForm(run(o), '', 'x')).toBeNull();
    expect(htCopyForm({ kind: 'open', sessionId: 's1' }, '', 'x')).toBeNull();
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

describe('répondre à une tâche qui bute', () => {
  const Q = 'Lequel de ces deux tickets : HD-111111 ou HD-222222 ?';
  const stuck = (o: Record<string, unknown> = {}) => task({ state: 'blocked', summary: 'deux voisins', question: Q, answer: { can: true, why: '' }, turns: [], ...o });
  test('elle bute sur une question : la question, et le champ de réponse quand son serveur dit qu’on peut', () => {
    expect(htAnswer(stuck(), true)).toEqual({ question: Q, can: true, why: '', n: 0 });
    expect(htAnswer(stuck({ question: '  ' + Q + '\n', turns: [{ question: 'a', answer: 'b' }, { question: 'c', answer: 'd' }] }), true)).toEqual({ question: Q, can: true, why: '', n: 2 });
    // Vue : elle reste à répondre (« Vu » ne retire que la couleur).
    expect(htAnswer(stuck({ seenAt: NOW }), true)).toMatchObject({ can: true });
  });
  test('rien à demander : elle ne bute pas, n’a pas posé de question, est reprise dans un terminal, ou c’est une passe ou un run', () => {
    for (const state of ['running', 'done', 'unread', 'failed', 'nostart', 'stopped', 'interrupted', 'timeout', 'resumed']) expect(htAnswer(stuck({ state }), true), state).toBeNull();
    expect(htAnswer(stuck({ question: '' }), true)).toBeNull(); expect(htAnswer(stuck({ question: '   ' }), true)).toBeNull(); expect(htAnswer(stuck({ question: null }), true)).toBeNull();
    expect(htAnswer(stuck({ origin: 'auto' }), true)).toBeNull(); expect(htAnswer(null, true)).toBeNull();
  });
  test('pas de champ, et la raison : poste qui ne répond plus, lecture seule, poste d’une version sans réponse, refus de son serveur', () => {
    // Le serveur de la tâche dit pourquoi pas : il ne lance pas, type retiré, trop de réponses.
    expect(htAnswer(stuck({ answer: { can: false, why: 'son type n’est plus déclaré sur ce poste : reprends-la dans un terminal' } }), true)).toEqual({ question: Q, can: false, why: 'son type n’est plus déclaré sur ce poste : reprends-la dans un terminal', n: 0 });
    expect(htAnswer(stuck({ answer: { can: false, why: '' } }), true)).toMatchObject({ can: false, why: 'ce poste ne peut pas relancer cette tâche' });
    // Une liste d'avant ce lot ne porte pas `answer` : son poste ne sait pas répondre.
    expect(htAnswer(stuck({ answer: undefined }), true)).toMatchObject({ can: false, why: expect.stringMatching(/ce poste ne sait pas encore répondre.*terminal/) });
    expect(htAnswer(stuck({ answer: undefined, machine: 'portable' }), true)).toMatchObject({ can: false, why: expect.stringMatching(/« portable » ne sait pas encore répondre.*version plus ancienne/) });
    // Ce que la page seule sait passe d'abord.
    expect(htAnswer(stuck(), false)).toMatchObject({ can: false, why: 'page en lecture seule' });
    expect(htAnswer(stuck({ machine: 'portable', far: { at: NOW, down: true } }), true)).toMatchObject({ can: false, why: expect.stringMatching(/« portable » ne répond plus/) });
    expect(htAnswer(stuck({ machine: 'portable', far: { at: NOW, down: false } }), true)).toMatchObject({ can: true, why: '' });
  });
  test('enchaîner sur une tâche finie : le champ quand son serveur le permet, un bouton sur sa ligne ; rien sur un poste d’avant', () => {
    const done = (o: Record<string, unknown> = {}) => task({ state: 'done', follow: { can: true, why: '' }, turns: [], seenAt: NOW, ...o });
    expect(htFollow(done(), true)).toEqual({ question: '', can: true, why: '', n: 0 });
    expect(htActs(done(), true, false)).toEqual(['follow', 'resume', 'again']);
    expect(htActs(done(), true, true)).toEqual(['session', 'again']);                     // ouverte dans un terminal : c'est là qu'on lui écrit
    expect(htFollow(done({ follow: undefined }), true)).toBeNull(); expect(htActs(done({ follow: undefined }), true, false)).toEqual(['resume', 'again']);
    expect(htFollow(stuck(), true)).toBeNull(); expect(htFollow(done({ state: 'running' }), true)).toBeNull(); expect(htFollow(done({ origin: 'auto' }), true)).toBeNull(); expect(htFollow(null, true)).toBeNull();
    expect(htFollow(done({ follow: { can: false, why: 'type retiré' } }), true)).toMatchObject({ can: false, why: 'type retiré' }); expect(htActs(done({ follow: { can: false, why: 'x' } }), true, false)).toEqual(['resume', 'again']);
    expect(htFollow(done(), false)).toMatchObject({ can: false, why: 'page en lecture seule' });
    expect(htFollow(done({ machine: 'portable', far: { at: NOW, down: true } }), true)).toMatchObject({ can: false, why: expect.stringMatching(/ne répond plus/) });
    const turns = [{ question: '', answer: 'Ajoute la capture.', after: ' Ticket créé. ', askedAt: NOW - M, answeredAt: NOW, by: 'page' }];
    expect(htTurns(task({ turns }))).toEqual([{ ...turns[0], after: 'Ticket créé.' }]);
    expect(htView(task({ state: 'running', endedAt: null, turnAt: NOW, turns, session: null }), NOW).text).toBe('reprend avec ton message…');
  });
  test('historique des questions et réponses : dans l’ordre, ce qui se lit seulement', () => {
    expect(htTurns(stuck())).toEqual([]); expect(htTurns(null)).toEqual([]); expect(htTurns(task({ turns: 'x' }))).toEqual([]);
    expect(htTurns(task({ turns: [{ question: ' Lequel ? ', answer: ' Le second. ', askedAt: NOW - 5 * M, answeredAt: NOW - 4 * M, by: 'remote' }, null, 'x', { question: '', answer: '' }, { question: 'Et HD-111111 ?', answer: 'Ferme-le.', askedAt: 0, by: 7 }] })))
      .toEqual([{ question: 'Lequel ?', answer: 'Le second.', askedAt: NOW - 5 * M, answeredAt: NOW - 4 * M, by: 'remote' }, { question: 'Et HD-111111 ?', answer: 'Ferme-le.', askedAt: null, answeredAt: null, by: '' }]);
  });
  test('après l’envoi, la ligne est « En cours » : elle dit qu’elle reprend, et sa durée est celle du travail, pas de l’attente', () => {
    const turns = [{ question: Q, answer: 'Le second.', askedAt: NOW - 3 * 60 * M, answeredAt: NOW - 2 * M, by: 'page' }];
    const t = task({ state: 'running', endedAt: null, startedAt: NOW - 3 * 60 * M - M, turnAt: NOW - 2 * M, worked: 60, turns, session: null });
    expect(htSection(t)).toBe('running'); expect(htAnswer(t, true)).toBeNull();
    expect(htView(t, NOW)).toMatchObject({ look: 'busy', word: 'en cours', text: 'reprend avec ta réponse…', span: '3 min' });   // 1 min au premier tour + 2 min à celui-ci
    expect(htView({ ...t, session: { reply: 'Je rattache la demande.' } }, NOW).text).toBe('Je rattache la demande.');
    // Elle rebute : de nouveau « à toi », avec sa nouvelle question.
    const again = stuck({ question: 'Faut-il fermer HD-111111 ?', turns, seenAt: null });
    expect(htSection(again)).toBe('mine'); expect(htAnswer(again, true)).toEqual({ question: 'Faut-il fermer HD-111111 ?', can: true, why: '', n: 1 });
    expect(htActs(again, true, false)).toEqual(['resume', 'seen', 'again']);          // « Reprendre dans un terminal » reste proposé
  });
  test('tâche d’un autre poste : les dates de ses tours sont ramenées à l’horloge d’ici', () => {
    const [t] = htFarTasks('portable', [stuck({ id: ID(3), turnAt: 5000, turns: [{ question: 'q', answer: 'a', askedAt: 1000, answeredAt: 2000, by: 'peer' }] })], 500, NOW, false);
    expect(t).toMatchObject({ machine: 'portable', turnAt: 5500, turns: [{ question: 'q', answer: 'a', askedAt: 1500, answeredAt: 2500, by: 'peer' }], answer: { can: true } });
    expect(htFarTasks('portable', [task({ id: ID(3) })], 500, NOW, false)[0]).not.toHaveProperty('turnAt');
  });
  test('coût dit approché quand il n’est que celui des tours d’avant', () => {
    expect(htCost(task({ state: 'stopped', costUsd: 0.06, costFrom: 'turns' }), 'fr-FR')).toBe('≈ 0,06 $');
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
  test('écart d’horloge d’un poste : stable d’un relevé à l’autre, les dates de ses tâches ne bougent pas', () => {
    expect(htShift(NaN, 420)).toBe(420);                 // premier relevé
    expect(htShift(420, 437)).toBe(420);                 // quelques ms de trajet en plus ou en moins : rien ne bouge
    expect(htShift(420, 395)).toBe(420);
    expect(htShift(420, 9000)).toBe(420);                // une réponse lente n’est pas un changement d’heure
    expect(htShift(420, 60420)).toBe(60420);             // l’horloge d’un poste a changé
    expect(htShift(420, -2000)).toBe(-2000);
    expect(htShift(420, NaN)).toBe(420);                 // relevé sans heure : l’écart retenu reste
    expect(htShift(NaN, NaN)).toBe(0);
    const at = (shift: number) => htFarTasks('portable', [task({ id: ID(3), endedAt: 2000 })], shift, NOW, false)[0].endedAt;
    expect(at(htShift(420, 437))).toBe(at(420));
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
    // « Comme une session » est proposée en premier : choisie d'office. Un poste plus ancien ne l'a pas : son premier type.
    const now = [{ id: 'session' }, { id: 'read' }, { id: 'ticket' }];
    expect(htKindPick(now, '')).toBe(now[0]); expect(htKindPick(now, 'read')).toBe(now[1]);
    expect(htKindPick(kinds, 'session')).toBe(kinds[0]);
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

// ── L'écran unique : les passes des automatisations et les runs du lanceur dans la même liste ──────────────────────────
describe('écran unique : passes des automatisations et runs du lanceur', () => {
  const hm = (at: number) => new Date(at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  const pass = (o: Record<string, unknown>) => ({ run: '20261120-083000', at: NOW - 30 * M, status: 'ok', level: 'ok', summary: 'deux factures en hausse', minutes: 2, costUsd: 0.4, sessionId: null, files: [], quiet: false, dryRun: false, health: null, ...o });
  const auto = (o: Record<string, unknown>) => ({ id: 'couts', label: 'Veille des coûts', icon: '🩺', prompt: true, seenAt: 0, running: null, passes: [], last: null, orders: [{ id: 'run' }], ...o });
  const ok = pass({}), failed = pass({ run: 'r-echec', at: NOW - 20 * M, status: 'failed', level: 'error', summary: 'délai dépassé, passe arrêtée', costUsd: null });
  const warn = pass({ run: 'r-alerte', at: NOW - 10 * M, level: 'warn', summary: 'un coût à surveiller' });
  const rows = (a: Record<string, unknown>, open: unknown[] = []) => htPassRows([a], open, DAY, 'fr-FR') as any[];

  test('une passe finie : même forme qu’une tâche — état, automate, heure de la passe, résumé, durée, coût', () => {
    const [r] = rows(auto({ passes: [ok], last: ok }));
    expect(r).toMatchObject({ origin: 'auto', id: 'pass:couts:20261120-083000', auto: 'couts', run: '20261120-083000', machine: '', kind: '🩺 Veille des coûts', state: 'ok', mark: '✓', word: 'a agi', look: 'done',
      startedAt: NOW - 30 * M, endedAt: NOW - 28 * M, seconds: 120, costUsd: 0.4, summary: 'deux factures en hausse', mine: false, bad: false });
    expect(r.head).toBe('automatisation · passe de ' + hm(NOW - 30 * M));
    expect(htSection(r)).toBe('done');
    expect(htOtherView(r, NOW)).toMatchObject({ look: 'done', mark: '✓', word: 'a agi', kind: '🩺 Veille des coûts', text: 'deux factures en hausse', bad: false, span: '2 min', by: '', apiError: null });
    expect(htCost(r, 'fr-FR')).toBe('0,40 $');
    expect(htActs(r, true, false)).toEqual([]);                                       // ses gestes restent sur son écran
  });
  test('une passe d’avant minuit porte son jour ; une passe sans effet n’a pas de ligne', () => {
    const old = pass({ run: 'r-hier', at: DAY - 3 * 60 * M });
    const d = new Date(DAY - 3 * 60 * M), two = (n: number) => String(n).padStart(2, '0');
    expect(rows(auto({ passes: [old, pass({ run: 'r-calme', status: 'nothing', quiet: true })] })).map((r) => r.head)).toEqual([`automatisation · passe du ${two(d.getDate())}/${two(d.getMonth() + 1)} à ${hm(d.getTime())}`]);
  });
  test('passe en cours : « En cours », son dernier message ; « Arrêter » pour un automate « prompt » de ce poste seulement', () => {
    const running = { run: 'r-cours', sessionId: ID(9), pid: 4242, at: NOW - 2 * M };
    const open = [{ sessionId: ID(9), pid: 4242, headless: true, reply: 'Je lis les factures\n**Trois postes** en hausse' }, { sessionId: ID(8), pid: 1, headless: false, reply: 'autre' }];
    const [r] = rows(auto({ running, passes: [pass({ run: 'r-cours' })] }), open);    // la passe en cours n'est pas redite comme finie
    expect(rows(auto({ running, passes: [pass({ run: 'r-cours' })] }), open)).toHaveLength(1);
    expect(r).toMatchObject({ id: 'pass:couts:r-cours', state: 'running', look: 'busy', stop: true, stopping: false, startedAt: NOW - 2 * M, endedAt: null });
    expect(htSection(r)).toBe('running');
    expect(htOtherView(r, NOW)).toMatchObject({ mark: '⏳', word: 'en cours', text: 'Trois postes en hausse', span: '2 min', bad: false });
    expect(htCost(r, 'fr-FR')).toBe('');
    expect(htActs(r, true, false)).toEqual(['stop']); expect(htActs(r, false, false)).toEqual([]);
    // Arrêt demandé : dit, sans bouton.
    const [s] = rows(auto({ running: { ...running, stopping: true } }), open);
    expect(htActs(s, true, false)).toEqual(['stopping']); expect(htOtherView(s, NOW).text).toBe('arrêt demandé…');
    // Un script planifié (pas un prompt) : sa passe ne s'arrête pas d'ici.
    expect(htActs(rows(auto({ running, prompt: false }))[0], true, false)).toEqual([]);
    // Un autre poste : jamais d'arrêt (les ordres d'un automate restent chez lui), et pas de dernier message lu d'ici.
    const [f] = rows(auto({ id: 'couts@fixe', label: 'Veille des coûts · fixe', running, far: { machine: 'fixe', id: 'couts', at: NOW - M, down: false } }), open);
    expect(f).toMatchObject({ machine: 'fixe', far: { at: NOW - M, down: false }, kind: '🩺 Veille des coûts', stop: false, reply: '', auto: 'couts@fixe' });
    expect(htActs(f, true, false)).toEqual([]);
  });
  test('« À toi » seulement si l’écran des automates la tient pour à regarder : échec plus récent que le « vu », alerte de la dernière passe', () => {
    const [f] = rows(auto({ passes: [failed], last: failed }));
    expect(f).toMatchObject({ state: 'failed', mine: true, bad: true, look: 'waiting', mark: '✗', word: 'échec' });
    expect(htSection(f)).toBe('mine');
    // Vue sur l'écran des automates : « Terminées », son échec toujours visible.
    const [seen] = rows(auto({ passes: [failed], last: failed, seenAt: NOW - M }));
    expect(seen).toMatchObject({ mine: false, bad: true, look: 'idle', word: 'échec' });
    expect(htSection(seen)).toBe('done'); expect(htOtherView(seen, NOW).bad).toBe(true);
    // Alerte : celle de la dernière passe seulement.
    const w = rows(auto({ passes: [warn, pass({ run: 'r-alerte-2', at: NOW - 50 * M, level: 'warn' })], last: warn }));
    expect(w.map((r) => [r.run, r.mine, r.look, r.bad])).toEqual([['r-alerte', true, 'ask', false], ['r-alerte-2', false, 'idle', false]]);
    // Arrêtée depuis la page : ni échec ni « à toi ».
    const [st] = rows(auto({ passes: [pass({ status: 'stopped', summary: 'arrêtée depuis la page' })] }));
    expect(st).toMatchObject({ state: 'stopped', mark: '■', word: 'arrêtée', look: 'idle', mine: false, bad: false });
    expect(htPassRows(null, null, DAY, 'fr-FR')).toEqual([]);
  });
  test('passes d’avant minuit : ajoutées à celles que l’écran des automates tient, sans rien redire', () => {
    const a = auto({ passes: [ok], seenAt: 5 }), old = pass({ run: 'r-hier', at: DAY - 60 * M });
    const w = htWider([a, auto({ id: 'autre' })], [auto({ passes: [pass({ summary: 'relu' }), old], seenAt: 0 }), auto({ id: 'inconnu', passes: [old] })]) as any[];
    expect(w[0].passes.map((p: any) => [p.run, p.summary])).toEqual([['20261120-083000', 'deux factures en hausse'], ['r-hier', 'deux factures en hausse']]);
    expect(w[0].seenAt).toBe(5); expect(w[1].id).toBe('autre'); expect(w).toHaveLength(2);
    expect(htWider([a], null)).toEqual([a]); expect(htWider(null, [a])).toEqual([]);
  });

  const ref = (hd: unknown) => 'HD-' + hd;
  const run = (o: Record<string, unknown>) => ({ hd: 111111, dir: 'd1', phase: 'diagnostic', title: 'Export des factures', at: NOW - 20 * M, running: false, minutes: 12, costUsd: 1.5, ...o });
  const item = (r: Record<string, unknown>, o: Record<string, unknown> = {}) => ({ kind: 'run', key: 'run:' + r.dir, run: r, look: 'done', outcome: 'diagnostic rendu', reply: null, scripted: false, ...o });
  test('un run du lanceur : ticket et étape, résultat, durée, coût ; une étape scriptée n’est pas un claude -p', () => {
    const d1 = item(run({})), go = item(run({ dir: 'd0', phase: 'go' }), { scripted: true });
    const [r, ...more] = htRunRows([{ ...d1, key: 'hd:111111', runs: [d1, go] }], ref) as any[];
    expect(more).toEqual([]);
    expect(r).toMatchObject({ origin: 'run', id: 'run:d1', hd: 111111, dir: 'd1', machine: '', kind: '🤖 Lanceur', head: 'HD-111111 · diagnostic — Export des factures', state: 'done', look: 'done', mark: '✓',
      startedAt: NOW - 20 * M, endedAt: NOW - 8 * M, seconds: 720, costUsd: 1.5, summary: 'diagnostic rendu', mine: false, bad: false });
    expect(htSection(r)).toBe('done'); expect(htActs(r, true, false)).toEqual([]);
    expect(htOtherView(r, NOW)).toMatchObject({ text: 'diagnostic rendu', span: '12 min', bad: false });
  });
  test('run en cours ; run en échec ; marqué « t’attend » quand l’écran du lanceur le dit, sur le run que la demande reprend — sans entrer dans « À toi »', () => {
    const live = item(run({ hd: 222222, dir: 'd2', phase: 'dev', running: true, minutes: null, costUsd: null, at: NOW - 4 * M }), { look: 'busy', outcome: 'en cours', reply: 'lit les tests' });
    const old = item(run({ hd: 222222, dir: 'd1', at: NOW - 60 * M }));
    const [a, b] = htRunRows([{ ...live, key: 'hd:222222', runs: [live, old], todo: { kind: 'go', text: '👉 Feu vert' }, machine: 'fixe' }], ref) as any[];
    expect(a).toMatchObject({ state: 'running', look: 'busy', mine: false, machine: 'fixe', endedAt: null, reply: 'lit les tests' });   // en cours : jamais « à toi »
    expect(htOtherView(a, NOW)).toMatchObject({ mark: '⏳', text: 'lit les tests', span: '4 min' });
    expect(b).toMatchObject({ id: 'run:d1', mine: false, machine: 'fixe' });           // un run plus ancien de la demande ne t'attend pas
    const wait = item(run({ dir: 'd3', phase: 'relecture' }), { look: 'done' });
    const [m] = htRunRows([{ ...wait, key: 'hd:111111', look: 'ask', todo: { kind: 'pr', text: '👉 PR à valider' }, runs: [wait] }], ref) as any[];
    expect(m).toMatchObject({ mine: true, bad: false, look: 'ask', summary: '👉 PR à valider', mark: '👉', state: 'done' });
    expect(htSection(m)).toBe('done');   // marquée « t'attend », mais jamais dans « À toi » : cela se traite sur l'écran du lanceur
    expect(htSection({ ...m, origin: 'auto' })).toBe('mine');   // une passe qui t'attend, elle, y va
    const ko = item(run({ dir: 'd4', phase: 'dev' }), { look: 'waiting', outcome: 'échec · tests rouges' });
    const [f] = htRunRows([{ ...ko, key: 'hd:111111', runs: [ko] }], ref) as any[];     // en échec sans rien demander : « Terminées », échec visible
    expect(f).toMatchObject({ mine: false, bad: true, state: 'failed', mark: '✗', word: 'échec', summary: 'échec · tests rouges' });
    expect(htSection(f)).toBe('done');
    expect(htRunRows([{ ...ko, key: 'hd:111111', runs: [ko], todo: { kind: 'other', text: '👉 À toi' } }], ref)[0]).toMatchObject({ mine: true, bad: true });
    expect(htRunRows(null, ref)).toEqual([]); expect(htRunRows([item(run({}))], ref)).toHaveLength(1);   // un élément sans `runs` est son propre run
  });

  // Trois origines, deux postes.
  const T1 = task({ id: ID(1), state: 'running', endedAt: null }), T2 = task({ id: ID(2), state: 'blocked' }), T3 = task({ id: ID(3), machine: 'fixe', far: { at: NOW, down: false } });
  const P = htPassRows([auto({ running: { run: 'r-cours', sessionId: ID(9), pid: 1, at: NOW - M }, passes: [failed, ok], last: ok }),
    auto({ id: 'veille@fixe', label: 'Veille · fixe', passes: [pass({ run: 'r-fixe' })], far: { machine: 'fixe', id: 'veille', at: NOW, down: false } })], [], DAY, 'fr-FR') as any[];
  const R = htRunRows([item(run({ dir: 'd9', running: true, minutes: null }), { look: 'busy' })], ref) as any[];
  const ALL = [T1, T2, T3, ...P, ...R];
  test('sections et compteurs : les trois origines ensemble', () => {
    const S = htSections(ALL);
    expect(S.running.map((t: any) => t.id)).toEqual(['run:d9', ID(1), 'pass:couts:r-cours']);   // la plus ancienne d'abord
    expect(S.mine.map((t: any) => t.id)).toEqual([ID(2), 'pass:couts:r-echec']);
    expect(S.done.map((t: any) => t.id)).toEqual([ID(3), 'pass:couts:20261120-083000', 'pass:veille@fixe:r-fixe']);
    expect(htCounts(ALL, DAY)).toMatchObject({ running: 3, mine: 2, failed: 1, today: 5 });
    expect(htCounts(ALL, DAY).cost).toBeCloseTo(0.06 * 2 + 0.4 * 2);                // coûts connus des lignes finies aujourd'hui (l'échec n'en a pas)
    expect(htCell(ALL, DAY)).toMatchObject({ big: '3 en cours, 2 à toi', level: 'waiting' });
    expect(htCell(ALL, DAY)!.tip).toMatch(/^Tout ce qui tourne sans terminal/);
    expect(htCell(ALL, DAY)!.tip).toMatch(/1 en échec, pas encore vue\n1 t’attend/);
    expect(htCell([T1], DAY)!.tip).toMatch(/^Tâches sans terminal, lancées à la demande\./);   // sans passe ni run : la case d'avant
  });
  test('filtre par origine, seul et combiné au filtre par poste', () => {
    expect(htByOrigin(ALL, null)).toHaveLength(8);
    expect(htByOrigin(ALL, 'task').map((t: any) => t.id)).toEqual([ID(1), ID(2), ID(3)]);
    expect(htByOrigin(ALL, 'auto')).toHaveLength(4); expect(htByOrigin(ALL, 'run').map((t: any) => t.id)).toEqual(['run:d9']);
    expect(htByOrigin(htShown(ALL, 'fixe'), 'auto').map((t: any) => t.id)).toEqual(['pass:veille@fixe:r-fixe']);
    expect(htByOrigin(htShown(ALL, ''), 'task').map((t: any) => t.id)).toEqual([ID(1), ID(2)]);
    expect(htByOrigin(htShown(ALL, 'fixe'), 'run')).toEqual([]); expect(htByOrigin(null, 'auto')).toEqual([]);
    // Les compteurs suivent les filtres.
    expect(htCounts(htByOrigin(htShown(ALL, ''), 'auto'), DAY)).toMatchObject({ running: 1, mine: 1, failed: 1, today: 2 });
    expect(htCounts(htByOrigin(htShown(ALL, 'fixe'), null), DAY)).toMatchObject({ running: 0, mine: 0, today: 2 });
  });
  test('le filtre n’existe que s’il y a plus d’une origine : un module allumé, ou une de ses lignes', () => {
    expect(htOrigins([T1, T2], { auto: false, run: false })).toEqual([]);              // modules éteints : l'écran d'avant
    expect(htOrigins([], null)).toEqual([]);
    expect(htOrigins([T1], { auto: true, run: false })).toEqual([{ origin: 'task', n: 1 }, { origin: 'auto', n: 0 }]);
    expect(htOrigins(ALL, { auto: true, run: true })).toEqual([{ origin: 'task', n: 3 }, { origin: 'auto', n: 4 }, { origin: 'run', n: 1 }]);
    expect(htOrigins(R, { auto: false, run: false })).toEqual([{ origin: 'task', n: 0 }, { origin: 'run', n: 1 }]);
  });
  test('répartition par origine, pour le survol ; rien à dire avec une seule', () => {
    expect(htOriginSpread(ALL, DAY)).toEqual(['à la demande : 1 en cours, 1 à toi', 'automatisations : 1 en cours, 1 à toi', 'lanceur : 1 en cours']);
    expect(htOriginSpread([T1, T2], DAY)).toEqual([]); expect(htOriginSpread(null, DAY)).toEqual([]);
    expect(htOriginSpread([T3, ...R], DAY)).toEqual(['lanceur : 1 en cours']);         // une origine sans rien en cours ni à toi n'est pas dite
    // Par poste : les lignes des trois origines comptent pour leur poste.
    expect(htSpread(ALL, DAY, htHostsOf([{ name: '', n: 2, at: 0, down: false }], ALL))).toEqual(['ce poste : 3 en cours, 2 à toi']);
  });
  test('postes de l’écran : ceux des tâches, plus ceux que seules les passes ou les runs amènent ; le compte suit les lignes données', () => {
    const base = [{ name: '', n: 2, at: 0, down: false }, { name: 'portable', n: 0, at: NOW, down: true }];
    expect(htHostsOf(base, ALL)).toEqual([{ name: '', n: 6, at: 0, down: false }, { name: 'fixe', n: 2, at: NOW, down: false }, { name: 'portable', n: 0, at: NOW, down: true }]);
    expect(htHostsOf(htHostsOf(base, ALL), htByOrigin(ALL, 'run')).map((h: any) => [h.name, h.n])).toEqual([['', 1], ['fixe', 0], ['portable', 0]]);
    expect(htHostsOf(null, P.slice(-1))).toEqual([{ name: 'fixe', n: 1, at: NOW, down: false }]);
    expect(htHostsOf(null, null)).toEqual([]);
    // Le relevé d'un poste qui ne répond plus reste affiché, hors compteurs.
    const down = htPassRows([auto({ id: 'v@fixe', label: 'V · fixe', passes: [failed], last: failed, far: { machine: 'fixe', id: 'v', at: NOW - 9 * M, down: true } })], [], DAY, 'fr-FR') as any[];
    expect(htLive(down)).toEqual([]); expect(htHostsOf([], down)).toEqual([{ name: 'fixe', n: 1, at: NOW - 9 * M, down: true }]);
  });
  test('fenêtre de l’écran : en cours, « à toi », ou finie depuis le début de la fenêtre', () => {
    const oldFail = { ...P[1], endedAt: NOW - 100 * 60 * M }, oldOk = { ...P[2], endedAt: NOW - 100 * 60 * M };
    expect(htRecent([P[0], oldFail, oldOk, P[2]], NOW - 48 * 60 * M).map((t: any) => t.id)).toEqual(['pass:couts:r-cours', 'pass:couts:r-echec', 'pass:couts:20261120-083000']);
    expect(htRecent(null, 0)).toEqual([]);
  });
});

describe('ce qu’une tâche rend', () => {
  const ids = (text: unknown) => [...String(text || '').matchAll(/\bHD-(\d{6})\b/g)].map((m) => m[1]);
  const link = (o: Record<string, unknown>) => ({ label: 'x', url: null, host: '', made: false, ...o });
  test('lien vers un fichier : seulement un nom que la tâche a laissé dans son dossier, jamais un chemin', () => {
    const t = task({ files: ['report.md', 'export.csv'], created: [{ label: 'Tableau', file: 'export.csv' }, { label: 'Fantôme', file: 'absent.csv' }],
      links: [{ label: 'Le même', file: 'export.csv' }, { label: 'Chemin', file: '..\\export.csv' }, { label: 'Ailleurs', file: 'C:/secret.txt' }, { file: 'report.md' }, { label: 'Adresse d’abord', url: 'https://example.com/a', file: 'export.csv' }] });
    expect(htLinks(t)).toEqual([
      { label: 'Tableau', url: null, host: '', made: true, file: 'export.csv' },
      { label: 'Fantôme', url: null, host: '', made: true },                         // créé, fichier absent : reste lisible, en texte
      { label: 'report.md', url: null, host: '', made: false, file: 'report.md' },   // un fichier déjà rendu n'est pas redit ; sans libellé : son nom
      { label: 'Adresse d’abord', url: 'https://example.com/a', host: 'example.com', made: false },
    ]);
    expect(htLinks(task({ links: [{ label: 'Sans fichiers', file: 'a.txt' }], files: undefined }))).toEqual([]);
  });
  test('pull request : son dépôt et son numéro, quelle que soit la forge', () => {
    const pr = (url: string) => { const k = htLinkKind(link({ label: 'la pull request', url, host: new URL(url).host }), ids); return [k.type, k.icon, k.text]; };
    expect(pr('https://git.example.com/equipe/app/pull/412')).toEqual(['pr', '🔀', 'equipe/app #412']);
    expect(pr('https://git.example.com/equipe/app/pull/412/files')).toEqual(['pr', '🔀', 'equipe/app #412']);
    expect(pr('https://git.example.com/equipe/app/pulls/7')).toEqual(['pr', '🔀', 'equipe/app #7']);
    expect(pr('https://git.example.com/groupe/sous-groupe/app/-/merge_requests/31')).toEqual(['pr', '🔀', 'sous-groupe/app #31']);
    expect(pr('https://git.example.com/projets/APP/repos/app/pull-requests/9')).toEqual(['pr', '🔀', 'repos/app #9']);
    expect(pr('https://git.example.com/org/projet/_git/app/pullrequest/12')).toEqual(['pr', '🔀', 'app #12']);
    expect(htLinkKind(link({ label: 'la pull request', url: 'https://git.example.com/equipe/app/pull/412', host: 'git.example.com' }), ids)).toMatchObject({ repo: 'equipe/app', n: 412, host: 'git.example.com', tip: 'Pull request 412 du dépôt equipe/app' });
    expect(pr('https://git.example.com/equipe/app/pull/abc')[0]).toBe('link');       // pas de numéro : un lien simple
    expect(pr('https://git.example.com/pull/3')[0]).toBe('link');                    // pas de dépôt
  });
  test('ticket : son adresse en cite un, ou son libellé n’est guère que sa référence ; sans module « tickets », aucun', () => {
    expect(htLinkKind(link({ label: 'HD-111111', url: 'https://tickets.example.com/t/111111', host: 'tickets.example.com' }), ids)).toMatchObject({ type: 'ticket', icon: '🎫', text: 'HD-111111', id: '111111' });
    expect(htLinkKind(link({ label: 'le ticket', url: 'https://tickets.example.com/HD-222222', host: 'tickets.example.com' }), ids)).toMatchObject({ type: 'ticket', id: '222222' });
    expect(htLinkKind(link({ label: 'Ticket HD-111111', url: 'https://tickets.example.com/t/1', host: 'tickets.example.com' }), ids).type).toBe('ticket');
    expect(htLinkKind(link({ label: 'La documentation citée par HD-111111 et ses voisins', url: 'https://example.com/doc', host: 'example.com' }), ids).type).toBe('link');
    expect(htLinkKind(link({ label: 'HD-111111', url: 'https://tickets.example.com/t/111111', host: 'tickets.example.com' }), () => []).type).toBe('link');
    expect(htLinkKind(link({ label: 'HD-111111', url: 'https://tickets.example.com/t/111111', host: 'tickets.example.com' }), null).type).toBe('link');
    // La pull request d'un ticket reste une pull request.
    expect(htLinkKind(link({ label: 'PR de HD-111111', url: 'https://git.example.com/equipe/app/pull/5', host: 'git.example.com' }), ids).type).toBe('pr');
  });
  test('page, fichier, lien simple avec son hôte, « créé » sans adresse', () => {
    expect(htLinkKind(link({ label: 'Suivi des livraisons', url: 'https://wiki.example.com/suivi', host: 'wiki.example.com' }), ids)).toMatchObject({ type: 'page', icon: '📄', text: 'Suivi des livraisons' });
    expect(htLinkKind(link({ label: 'Suivi', url: 'https://outils.example.com/wiki/Suivi', host: 'outils.example.com' }), ids).type).toBe('page');
    expect(htLinkKind(link({ label: 'Tableau', file: 'export.csv' }), ids)).toMatchObject({ type: 'file', icon: '📎', text: 'Tableau', tip: 'Fichier laissé par la tâche dans son dossier : export.csv' });
    expect(htLinkKind(link({ label: 'La mesure', url: 'https://mesures.example.com/d/12', host: 'mesures.example.com' }), ids)).toMatchObject({ type: 'link', icon: '🔗', text: 'La mesure', host: 'mesures.example.com' });
    expect(htLinkKind(link({ label: 'mesures.example.com', url: 'https://mesures.example.com/', host: 'mesures.example.com' }), ids).host).toBe('');   // l'hôte n'est pas redit
    expect(htLinkKind(link({ label: 'HD-222222' }), ids)).toMatchObject({ type: 'text', icon: '', text: 'HD-222222' });
  });
  test('ce qu’elle a laissé : compte rendu, texte à copier, autres fichiers', () => {
    expect(htLeft(task({ files: ['report.md', 'draft.txt', 'export.csv', 'stderr.txt'] }))).toEqual({ report: true, paste: true, others: ['export.csv', 'stderr.txt'] });
    expect(htLeft(task({ files: [] }))).toEqual({ report: false, paste: false, others: [] });
    expect(htLeft(null)).toEqual({ report: false, paste: false, others: [] });
  });
  test('pastille d’une section : comme les tuiles, sans les lignes d’un poste qui ne répond plus, dites à part', () => {
    const rows = [task({ id: ID(1) }), task({ id: ID(2), machine: 'fixe', far: { at: NOW, down: false } }), task({ id: ID(3), machine: 'vieux', far: { at: NOW - 60 * M, down: true } }), task({ id: ID(4), machine: 'vieux', far: { at: NOW - 60 * M, down: true } })];
    expect(htPill(rows)).toEqual({ n: 2, stale: 2 });
    expect(htPill(rows).n).toBe(htLive(rows).length);              // le même compte que les compteurs de l'en-tête
    expect(htPill(rows.slice(0, 2))).toEqual({ n: 2, stale: 0 }); expect(htPill(null)).toEqual({ n: 0, stale: 0 });
  });

  const ref = (hd: unknown) => 'HD-' + hd;
  const run = (o: Record<string, unknown>) => ({ hd: 111111, dir: 'd1', phase: 'diagnostic', title: 'Export des factures', at: NOW - 20 * M, running: false, minutes: 12, costUsd: 1.5, ...o });
  const item = (r: Record<string, unknown>, o: Record<string, unknown> = {}) => ({ kind: 'run', key: 'run:' + r.dir, run: r, look: 'done', outcome: 'diagnostic rendu', reply: null, scripted: false, ...o });
  const made = task({ created: [{ label: 'HD-111111', url: 'https://tickets.example.com/t/111111' }] });
  test('état du ticket chez le lanceur : en cours (avec l’étape), fini, pris, en échec, t’attend — le run en cours d’abord, sinon le plus récent', () => {
    const old = item(run({ dir: 'd1', at: NOW - 60 * M })), live = item(run({ dir: 'd2', phase: 'dev', running: true, minutes: null, at: NOW - 4 * M }), { look: 'busy' });
    const rows = htRunRows([{ ...live, key: 'hd:111111', runs: [live, old] }], ref);
    expect(rows[0]).toMatchObject({ phase: 'dev' });
    expect(htTicketAt(made, rows, ids)).toEqual({ hd: 111111, dir: 'd2', phase: 'dev', look: 'busy', state: 'running', word: 'en cours' });
    expect(htTicketAt(made, htRunRows([{ ...old, key: 'hd:111111', runs: [old, item(run({ dir: 'd0', at: NOW - 90 * M }))] }], ref), ids)).toMatchObject({ dir: 'd1', state: 'done', word: 'fini', phase: 'diagnostic' });
    const idle = item(run({}), { look: 'idle' }), ko = item(run({}), { look: 'waiting' }), wait = item(run({ phase: 'relecture' }));
    expect(htTicketAt(made, htRunRows([{ ...idle, key: 'hd:111111', runs: [idle] }], ref), ids)).toMatchObject({ state: 'taken', word: 'pris' });
    expect(htTicketAt(made, htRunRows([{ ...ko, key: 'hd:111111', runs: [ko] }], ref), ids)).toMatchObject({ state: 'failed', word: 'en échec', look: 'waiting' });
    expect(htTicketAt(made, htRunRows([{ ...wait, key: 'hd:111111', look: 'ask', todo: { kind: 'pr', text: '👉 PR à valider' }, runs: [wait] }], ref), ids)).toMatchObject({ state: 'mine', word: 't’attend', look: 'ask' });
  });
  test('ticket créé d’abord, puis cité ; lanceur éteint, ticket qu’il ne connaît pas, passe ou run : rien', () => {
    const a = item(run({ hd: 111111, dir: 'a' })), b = item(run({ hd: 222222, dir: 'b' }));
    const rows = htRunRows([{ ...a, key: 'hd:111111', runs: [a] }, { ...b, key: 'hd:222222', runs: [b] }], ref);
    const both = task({ created: [{ label: 'HD-222222' }], links: [{ label: 'voisin', url: 'https://tickets.example.com/HD-111111' }] });
    expect(htTicketAt(both, rows, ids)).toMatchObject({ hd: 222222, dir: 'b' });                       // celui qu'elle a créé
    expect(htTicketAt(task({ links: [{ label: 'voisin', url: 'https://tickets.example.com/HD-111111' }] }), rows, ids)).toMatchObject({ hd: 111111, dir: 'a' });   // cité seulement
    expect(htTicketAt(task({ created: [{ label: 'HD-333333' }, { label: 'HD-111111' }] }), rows, ids)).toMatchObject({ hd: 111111 });   // le premier que le lanceur connaît
    expect(htTicketAt(made, [], ids)).toBeNull(); expect(htTicketAt(made, null, ids)).toBeNull();      // module « launcher » éteint : aucun run
    expect(htTicketAt(task({ created: [{ label: 'HD-333333' }] }), rows, ids)).toBeNull();             // inconnu du lanceur
    expect(htTicketAt(task({ summary: 'voir HD-111111' }), rows, ids)).toBeNull();                     // ni créé ni cité en lien
    expect(htTicketAt(made, rows, null)).toBeNull(); expect(htTicketAt(made, rows, () => [])).toBeNull();   // sans module « tickets »
    expect(htTicketAt({ ...made, origin: 'run' }, rows, ids)).toBeNull(); expect(htTicketAt(null, rows, ids)).toBeNull();
  });
});

describe('plusieurs d’un coup : « Une tâche par ligne »', () => {
  test('une consigne par ligne non vide, espaces de bord retirés ; fins de ligne de toutes sortes', () => {
    expect(htLines('  Crée le ticket HD-111111  \r\n\n   \nRésume HD-222222\rTrie les branches\n', 20)).toEqual({ lines: ['Crée le ticket HD-111111', 'Résume HD-222222', 'Trie les branches'], error: '' });
    expect(htLines('une seule', 20)).toEqual({ lines: ['une seule'], error: '' });
  });
  test('borne : vingt lignes passent, vingt et une sont refusées avec la raison — et rien ne part', () => {
    const l = (n: number) => Array.from({ length: n }, (_, i) => 'tâche ' + (i + 1)).join('\n');
    expect(htLines(l(20), 20).error).toBe(''); expect(htLines(l(20), 20).lines).toHaveLength(20);
    const over = htLines(l(21), 20);
    expect(over.error).toMatch(/21 lignes : 20 tâches au plus.*rien n’est lancé/); expect(over.lines).toHaveLength(21);
    expect(htLines(' \n\n ', 20)).toEqual({ lines: [], error: 'consigne vide' }); expect(htLines(null, 20).error).toBe('consigne vide');
  });
  test('ce que le formulaire lancerait, et ce que dit son bouton', () => {
    const L = { maxTasks: 20, maxMs: 7 * 86400000 };
    expect(htFormPlan({ text: 'a\nb\n\nc', lines: true, later: false }, L)).toEqual({ many: true, n: 3, later: false });
    expect(htFormPlan({ text: 'a\nb', lines: false, later: true }, L)).toEqual({ many: false, n: 1, later: true });
    // Un poste d'une version d'avant ne dit pas `later` : ni plusieurs, ni plus tard, quoi que porte le formulaire.
    expect(htFormPlan({ text: 'a\nb', lines: true, later: true }, null)).toEqual({ many: false, n: 1, later: false });
    expect([htGoLabel(1, false), htGoLabel(5, false), htGoLabel(1, true), htGoLabel(5, true), htGoLabel(0, false)]).toEqual(['Lancer', 'Lancer 5 tâches', 'Programmer', 'Programmer 5 tâches', 'Lancer']);
  });
  test('le message après le lancement dit combien sont parties, et ce qui n’a pas pu l’être', () => {
    expect(htStarted({ id: ID(1) }, '')).toEqual({ n: 1, text: 'Tâche lancée', one: ID(1), link: 'voir sa ligne' });
    expect(htStarted({ id: ID(1), ids: [ID(1), ID(2), ID(3), ID(4), ID(5)], failed: [] }, '')).toEqual({ n: 5, text: '5 tâches lancées', one: null, link: 'voir l’écran' });
    expect(htStarted({ id: ID(1), ids: [ID(1), ID(2)], failed: [{ line: 3, error: 'dossier de la tâche impossible' }] }, '').text).toBe('2 tâches lancées · 1 pas partie (ligne 3 : dossier de la tâche impossible)');
    expect(htStarted({ id: ID(1), at: NOW }, 'à 22:00')).toMatchObject({ n: 1, text: 'Tâche programmée à 22:00', one: ID(1) });
    expect(htStarted({ id: ID(1), ids: [ID(1), ID(2), ID(3)], failed: [] }, 'demain à 08:00').text).toBe('3 tâches programmées demain à 08:00');
  });
  test('le brouillon garde la case', () => {
    expect(htDraft({ kind: 'read', text: 'a\nb', lines: true }, 'd1')).toMatchObject({ headless: true, lines: true });
    expect(htDraft({ kind: 'read', text: 'a' }, 'd1')).not.toHaveProperty('lines');
  });
});

describe('plus tard : « Quand », et la section « Programmées »', () => {
  const local = (y: number, mo: number, d: number, h: number, mi: number) => new Date(y, mo - 1, d, h, mi, 0, 0).getTime();
  const N = local(2026, 12, 22, 14, 0), WEEK = 7 * 86400000;
  test('l’heure saisie : lue à l’heure du navigateur ; vide, passée ou trop lointaine, refusée avec la raison', () => {
    expect(htWhenRead('2026-12-22T22:00', N, WEEK)).toEqual({ at: local(2026, 12, 22, 22, 0), error: '' });
    expect(htWhenRead('2026-12-29T14:00', N, WEEK)).toEqual({ at: local(2026, 12, 29, 14, 0), error: '' });      // sept jours pile
    expect(htWhenRead('2026-12-22T14:00', N + 30000, WEEK).error).toBe('');                                       // la minute en cours passe
    expect(htWhenRead('2026-12-22T13:58', N, WEEK)).toEqual({ at: null, error: 'cette heure est déjà passée' });
    expect(htWhenRead('2026-12-29T14:01', N, WEEK)).toEqual({ at: null, error: 'trop loin : 7 jours au plus' });
    for (const v of ['', '   ', 'demain', '22:00', null, undefined]) expect(htWhenRead(v, N, WEEK), String(v)).toEqual({ at: null, error: 'choisis une date et une heure' });
    expect(htWhenValue(local(2026, 1, 5, 8, 7))).toBe('2026-01-05T08:07');
    expect(htWhenRead(htWhenValue(N + 3600000), N, WEEK).at).toBe(N + 3600000);
  });
  test('l’heure prévue, en clair : le jour même, demain, plus loin', () => {
    expect(htWhen(local(2026, 12, 22, 22, 0), N, 'fr-FR')).toBe('à 22:00');
    expect(htWhen(local(2026, 12, 23, 8, 0), N, 'fr-FR')).toBe('demain à 08:00');
    expect(htWhen(local(2026, 12, 24, 8, 30), N, 'fr-FR')).toBe('le 24/12 à 08:30');
    expect(htWhen(local(2026, 12, 23, 0, 5), local(2026, 12, 22, 23, 50), 'fr-FR')).toBe('demain à 00:05');
    expect(htWhen(null, N, 'fr-FR')).toBe(''); expect(htWhen(0, N, 'fr-FR')).toBe('');
  });
  const sched = (o: Record<string, unknown> = {}) => task({ state: 'scheduled', outcome: null, endedAt: null, seconds: 0, costUsd: null, summary: '', at: NOW + 60 * M, ...o });
  test('une tâche programmée a sa section : ni « en cours », ni « à toi », ni « terminée » ; la prochaine à partir d’abord', () => {
    expect(htSection(sched())).toBe('scheduled');
    const s = htSections([sched({ id: ID(1), at: NOW + 8 * 60 * M }), task({ id: ID(2), state: 'running', endedAt: null }), sched({ id: ID(3), at: NOW + 30 * M }), task({ id: ID(4), state: 'cancelled' }), task({ id: ID(5), state: 'nostart', error: 'heure dépassée' })]);
    expect(s.scheduled.map((t: any) => t.id)).toEqual([ID(3), ID(1)]);
    // Même heure (plusieurs lignes d'une même demande) : dans l'ordre des lignes.
    expect(htSections([sched({ id: ID(3), startedAt: NOW + 2 }), sched({ id: ID(1), startedAt: NOW }), sched({ id: ID(2), startedAt: NOW + 1 })]).scheduled.map((t: any) => t.id)).toEqual([ID(1), ID(2), ID(3)]);
    expect(s.running.map((t: any) => t.id)).toEqual([ID(2)]);
    expect(s.done.map((t: any) => t.id)).toEqual([ID(4)]);                 // annulée : « Terminées », jamais « À toi »
    expect(s.mine.map((t: any) => t.id)).toEqual([ID(5)]);                 // pas partie (heure dépassée, type retiré) : « À toi », avec la raison
    expect(htSection(task({ state: 'cancelled', seenAt: null }))).toBe('done');
  });
  test('compteurs : les programmées sont comptées à part ; une annulée n’est pas « finie aujourd’hui »', () => {
    const c = htCounts([sched({ id: ID(1) }), sched({ id: ID(2) }), task({ id: ID(3), state: 'running', endedAt: null }), task({ id: ID(4), state: 'cancelled', costUsd: null }), task({ id: ID(5), state: 'done' }), task({ id: ID(6), state: 'nostart', costUsd: null })], DAY);
    expect(c).toEqual({ running: 1, mine: 1, failed: 1, today: 2, cost: 0.06, scheduled: 2 });
  });
  test('la case des signaux ne compte pas les programmées : seules, pas de case ; avec d’autres, son survol les dit', () => {
    expect(htCell([sched({ id: ID(1) }), sched({ id: ID(2) })], DAY)).toBeNull();
    const cell = htCell([sched({ id: ID(1) }), sched({ id: ID(2) }), task({ id: ID(3), state: 'running', endedAt: null })], DAY);
    expect(cell.big).toBe('1 en cours'); expect(cell.level).toBe('busy');
    expect(cell.tip).toContain('2 programmées, pas encore parties');
    expect(htCell([sched({ id: ID(1) }), task({ id: ID(3), state: 'running', endedAt: null })], DAY).tip).toContain('1 programmée, pas encore partie');
  });
  test('ce que sa ligne dit : programmée, sans durée ni coût ; heure passée, elle attend son poste ; annulée', () => {
    const v = htView(sched(), NOW);
    expect(v).toMatchObject({ look: 'idle', mark: '🕗', word: 'programmée', text: '', span: '', bad: false });
    expect(htCost(sched(), 'fr-FR')).toBe('');
    expect(htView(sched({ at: NOW - 5 * M }), NOW).text).toMatch(/heure passée : elle part dès que son poste lance/);
    expect(htView(sched({ at: NOW - 30000 }), NOW).text).toBe('');           // dans la minute : elle part au prochain tour de boucle
    // Programmée et jamais partie : la raison, en rouge, sans durée ; un lancement immédiat impossible garde la sienne.
    expect(htView(task({ state: 'nostart', at: NOW - 7 * 60 * M, seconds: 0, summary: '', error: 'heure dépassée' }), NOW)).toMatchObject({ word: 'lancement impossible', text: 'heure dépassée', span: '', bad: true });
    expect(htView(task({ state: 'nostart', seconds: 0, summary: '', error: 'claude introuvable' }), NOW).span).toBe('0 s');
    const x = task({ state: 'cancelled', costUsd: null, summary: '', seconds: 0 });
    expect(htView(x, NOW)).toMatchObject({ look: 'idle', mark: '⊘', word: 'annulée', text: 'annulée avant son heure', span: '', bad: false });
    expect(htCost(x, 'fr-FR')).toBe('');
  });
  test('ses gestes : « Annuler » et « Lancer maintenant », rien d’autre ; annulée : « Relancer », sans conversation à reprendre', () => {
    expect(htActs(sched(), true, false)).toEqual(['cancel', 'now']);
    expect(htActs(sched(), false, false)).toEqual([]);                       // lecture seule
    expect(htActs(task({ state: 'cancelled' }), true, false)).toEqual(['again']);
    expect(htActs(task({ state: 'nostart', error: 'heure dépassée' }), true, false)).toEqual(['seen', 'again']);
  });
  test('ni programmée, ni annulée n’a de session à lire ; l’heure prévue d’un autre poste est ramenée à l’horloge d’ici', () => {
    const g = htGroupOf([sched({ id: ID(1) }), task({ id: ID(2), state: 'cancelled' }), task({ id: ID(3), state: 'done' })], [], []);
    expect(g.items.map((i: any) => i.sessionId)).toEqual([null, null, ID(3)]);
    expect(g.items[0]).toMatchObject({ running: false, look: 'idle' });
    expect(htFarTasks('portable', [sched({ at: NOW + 60 * M })], 5000, NOW, false)[0]).toMatchObject({ at: NOW + 60 * M + 5000, machine: 'portable' });
    expect(htFarTasks('portable', [task({})], 5000, NOW, false)[0]).not.toHaveProperty('at');
  });
});
