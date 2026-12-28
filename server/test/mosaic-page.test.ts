// Page : fonctions PURES de la vue « Mosaïque » (mosaicTiles) et de la liaison entre fenêtres (mosaicPick, winOpenKeys),
// extraites de app.js et exécutées seules.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { PAGE_DIR } from './helpers.ts';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
function source(name: string, sig: string): string {
  const m = new RegExp(`\\nfunction ${name}\\(${sig}\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js);
  if (!m) throw new Error(`${name} introuvable dans la page`);
  return m[0];
}
// Les tris (mosaicArrange, chainNext, chainView) appellent tileCmp, qui appelle queueRank : les deux dans chaque portée.
const SORTS = source('queueRank', 't') + source('tileCmp', 'sort');
function extract(name: string, sig: string): (...a: unknown[]) => any {
  return new Function(`${SORTS}${source(name, sig)}; return ${name};`)() as (...a: unknown[]) => any;
}
const mosaicTiles = extract('mosaicTiles', 'items, chats, now');
const mosaicPick = extract('mosaicPick', 'offers');
const mosaicStep = extract('mosaicStep', 'offers, pages, asked, now');
const winOpenKeys = extract('winOpenKeys', 'entries, now');
const mosaicCut = extract('mosaicCut', 'text');
const mosaicWhole = extract('mosaicWhole', 'items, text');
const routeParse = extract('routeParse', 'search');
const routeUrl = extract('routeUrl', 'r');
const runSeenSig = extract('runSeenSig', 'it');
// mosaicUnseen appelle runSeenSig : les deux dans la même portée.
const mosaicUnseen = new Function('runSeenSig', `${js.match(/\nfunction mosaicUnseen\(items, seen\) \{[\s\S]*?\n\}\n/)![0]}; return mosaicUnseen;`)(runSeenSig) as (items: unknown, seen: unknown) => any[];
const mosaicCardRows = extract('mosaicCardRows', 'form');
const mosaicArrange = extract('mosaicArrange', 'tiles, kinds, sort');
const mosaicKindsToggle = extract('mosaicKindsToggle', 'kinds, kind, offered');
const mosaicViewOf = extract('mosaicViewOf', 'raw');
const chainNext = extract('chainNext', 'tiles, cur, sort');
const chainDialogStep = extract('chainDialogStep', 'd, was, none');
const chainView = extract('chainView', 'tiles, cur, sort, key');
const mosbtnAction = extract('mosbtnAction', 'open, shift, inMosaicWin, narrow');
const queueRank = extract('queueRank', 't');
const queueCurOf = extract('queueCurOf', 'keys, cur');
const queueStep = extract('queueStep', 'keys, cur, d');
const queueLine = extract('queueLine', 't');
const sayTiles = extract('sayTiles', 'items, replies, now');
const stallTiles = extract('stallTiles', 'items, hosts, now');
const waitChoices = extract('waitChoices', 'w');

const NOW = 100_000;
const ses = (key: string, state: string, since: number, o: Record<string, unknown> = {}) => ({ kind: 'open', key, sessionId: key, state, since, reply: 'réponse de ' + key, ...o });
const run = (key: string, todo: { kind: string; text: string } | null, o: Record<string, unknown> = {}) => ({ kind: 'run', key, state: 'auto', run: { hd: 'HD-111111', at: 500 }, ...(todo ? { todo } : {}), ...o });
const chat = (chatId: string, ball: string | null, lastAt: number, o: Record<string, unknown> = {}) => ({ chatId, ball, lastAt, excerpt: 'message de ' + chatId, ...o });
const keys = (t: any[]) => t.map((x) => x.key);

describe('mosaicTiles', () => {
  test('sessions : seulement celles qui attendent l’utilisateur (bloquée, décision, à relire)', () => {
    const t = mosaicTiles([ses('w', 'waiting', 30), ses('a', 'ask', 20), ses('d', 'done', 10), ses('b', 'busy', 1), ses('i', 'idle', 2), ses('s', 'shell', 3), ses('t', 'teams', 4)], [], NOW);
    expect(t.map((x: any) => [x.kind, x.key, x.state])).toEqual([['session', 'd', 'done'], ['session', 'a', 'ask'], ['session', 'w', 'waiting']]);
    expect(t[0].text).toBe('réponse de d');
  });
  test('session au travail avec un aparté /btw ouvert : une tuile, à l’état « busy »', () => {
    const t = mosaicTiles([ses('b', 'busy', 1, { btw: true }), ses('c', 'busy', 2), ses('i', 'idle', 3, { btw: true })], [], NOW);
    expect(t.map((x: any) => [x.key, x.state])).toEqual([['b', 'busy']]);
  });
  test('ni fermées, ni automates sans terminal, ni passes ; les sessions d’un autre poste entrent', () => {
    const t = mosaicTiles([
      { kind: 'closed', key: 'c', state: 'closed', since: 1 }, ses('h', 'auto', 2, { headless: true }), { kind: 'pass', key: 'p', state: 'auto:x', since: 3 },
      ses('loin', 'ask', 4, { kind: 'peer', machine: 'poste-b' }),
    ], [], NOW);
    expect(keys(t)).toEqual(['loin']);
  });
  test('lanceur : une tuile par demande « à toi », aucune sans ; livraison refusée en rouge', () => {
    const t = mosaicTiles([
      run('run:1', { kind: 'go', text: '▶ Feu vert attendu' }, { since: 50 }), run('run:2', null, { since: 40 }),
      run('run:3', { kind: 'refused', text: '⚠ Livraison refusée' }, { since: 60 }), run('run:4', { kind: 'question', text: '❓ Question pour toi' }, { state: 'ask' }),
    ], [], NOW);
    expect(t.map((x: any) => [x.kind, x.key, x.state, x.pill])).toEqual([
      ['run', 'run:1', 'ask', '▶ Feu vert attendu'], ['run', 'run:3', 'waiting', '⚠ Livraison refusée'], ['run', 'run:4', 'ask', '❓ Question pour toi'],
    ]);
    expect(t[2].since).toBe(500);   // sans date d'état : celle du run
  });
  test('une demande du lanceur avec carte (état « ask ») n’est pas comptée aussi comme session', () => {
    const t = mosaicTiles([run('run:1', { kind: 'question', text: '❓' }, { state: 'ask', since: 5 })], [], NOW);
    expect(t.map((x: any) => x.kind)).toEqual(['run']);
  });
  test('Teams : seulement « à toi de répondre » ; « à voir » et « à jour » restent sur leur écran', () => {
    const t = mosaicTiles([], [chat('rep', 'reply', 900), chat('vu', null, 800, { unseen: true }), chat('ses', 'session', 700), chat('jour', null, 600)], NOW);
    expect(t.map((x: any) => [x.kind, x.key, x.text])).toEqual([['chat', 'chat:rep', 'message de rep']]);
  });
  test('module coupé (aucune ligne, ou liste absente) : pas de tuile, pas d’erreur', () => {
    expect(mosaicTiles([ses('a', 'ask', 1)], null, NOW).length).toBe(1);
    expect(mosaicTiles(null, undefined, NOW)).toEqual([]);
  });
  test('ordre stable : sessions, lanceur, Teams ; dans chaque sorte la plus ancienne attente d’abord', () => {
    const items = [run('run:1', { kind: 'go', text: 'go' }, { since: 1 }), ses('b', 'done', 20), ses('a', 'waiting', 30), ses('c', 'ask', 10)];
    const chats = [chat('y', 'reply', 5), chat('x', 'reply', 2)];
    expect(keys(mosaicTiles(items, chats, NOW))).toEqual(['c', 'b', 'a', 'run:1', 'chat:x', 'chat:y']);
    // Une tuile qui arrive (attente plus récente) se place après celles de sa sorte, sans les déplacer.
    expect(keys(mosaicTiles(items.concat([ses('n', 'waiting', 40)]), chats, NOW))).toEqual(['c', 'b', 'a', 'n', 'run:1', 'chat:x', 'chat:y']);
    // Même date : départagées par la clé, pas par l'ordre d'arrivée.
    expect(keys(mosaicTiles([ses('z', 'ask', 7), ses('y', 'ask', 7)], [], NOW))).toEqual(['y', 'z']);
  });
  test('propositions : session au repos déjà lue qui affiche une proposition 💡, après les sessions, avant le lanceur', () => {
    const t = mosaicTiles([
      run('run:1', { kind: 'go', text: 'go' }, { since: 1 }),
      ses('i', 'idle', 30, { status: 'idle', suggestion: 'go merge #12' }), ses('s', 'shell', 20, { status: 'shell', suggestion: 'lance les tests' }),
      ses('t', 'teams', 25, { status: 'idle', suggestion: 'ok, attends sa réponse' }), ses('p', 'sched', 26, { status: 'idle', suggestion: 'ok' }),
      ses('d', 'done', 40, { status: 'idle', suggestion: 'go' }),
    ], [], NOW);
    expect(t.map((x: any) => [x.kind, x.key, x.state])).toEqual([
      ['session', 'd', 'done'], ['sug', 's', 'shell'], ['sug', 't', 'teams'], ['sug', 'p', 'sched'], ['sug', 'i', 'idle'], ['run', 'run:1', 'ask'],
    ]);
    expect(t[1].text).toBe('réponse de s');
  });
  test('propositions : ni sans texte, ni remise à plus tard, ni au travail, ni automate, ni fermée', () => {
    const t = mosaicTiles([
      ses('vide', 'idle', 1, { status: 'idle', suggestion: '  ' }), ses('sans', 'idle', 2, { status: 'idle' }),
      ses('tard', 'later', 3, { status: 'idle', suggestion: 'go' }), ses('trav', 'busy', 4, { status: 'busy', suggestion: 'go' }),
      ses('auto', 'auto', 5, { status: 'idle', headless: true, suggestion: 'go' }), { kind: 'closed', key: 'f', state: 'closed', status: 'idle', since: 6, suggestion: 'go' },
      ses('loin', 'idle', 7, { kind: 'peer', machine: 'poste-b', status: 'idle', suggestion: 'go' }),
    ], [], NOW);
    expect(t.map((x: any) => [x.kind, x.key])).toEqual([['sug', 'loin']]);
  });
  test('une session masquée n’apparaît pas ; une réponse absente donne un texte vide', () => {
    const t = mosaicTiles([ses('m', 'done', 1, { hidden: true }), ses('v', 'done', 2, { reply: null })], [], NOW);
    expect(t.map((x: any) => [x.key, x.text])).toEqual([['v', '']]);
  });
});

describe('filtre par sorte et tri (mosaicArrange, mosaicKindsToggle)', () => {
  const tiles = () => mosaicTiles(
    [run('run:1', { kind: 'go', text: 'go' }, { since: 1 }), ses('b', 'done', 20), ses('a', 'waiting', 30), run('run:2', { kind: 'go', text: 'go' }, { since: 25 })],
    [chat('x', 'reply', 2), chat('y', 'reply', 2)], NOW);
  test('sans filtre et tri « par sorte » : l’ordre de mosaicTiles, dans un nouveau tableau', () => {
    const t = tiles(), out = mosaicArrange(t, [], 'kind');
    expect(keys(out)).toEqual(['b', 'a', 'run:1', 'run:2', 'chat:x', 'chat:y']);
    expect(out).not.toBe(t);
    expect(keys(mosaicArrange(t, undefined, undefined))).toEqual(keys(t));
    expect(mosaicArrange(null, [], 'old')).toEqual([]);
  });
  test('filtre : une sorte, plusieurs ; une sorte inconnue ne filtre rien', () => {
    expect(keys(mosaicArrange(tiles(), ['run'], 'kind'))).toEqual(['run:1', 'run:2']);
    expect(keys(mosaicArrange(tiles(), ['chat', 'session'], 'kind'))).toEqual(['b', 'a', 'chat:x', 'chat:y']);
    expect(mosaicArrange(tiles(), ['autre'], 'kind').length).toBe(6);
    const withSug = tiles().concat(mosaicTiles([ses('p', 'idle', 3, { status: 'idle', suggestion: 'go' })], [], NOW));
    expect(keys(mosaicArrange(withSug, ['sug'], 'kind'))).toEqual(['p']);
  });
  test('tri : plus ancienne attente d’abord ou plus récente d’abord, sortes mêlées ; même date : par la clé', () => {
    expect(keys(mosaicArrange(tiles(), [], 'old'))).toEqual(['run:1', 'chat:x', 'chat:y', 'b', 'run:2', 'a']);
    expect(keys(mosaicArrange(tiles(), [], 'new'))).toEqual(['a', 'run:2', 'b', 'chat:x', 'chat:y', 'run:1']);
    expect(keys(mosaicArrange(tiles(), ['session', 'run'], 'new'))).toEqual(['a', 'run:2', 'b', 'run:1']);
  });
  test('clic sur un compteur : la sorte entre ou sort ; toutes cochées = aucun filtre ; une sorte dont le module est coupé est oubliée', () => {
    const all = ['session', 'run', 'chat'];
    expect(mosaicKindsToggle([], 'run', all)).toEqual(['run']);
    expect(mosaicKindsToggle(['run'], 'session', all)).toEqual(['session', 'run']);
    expect(mosaicKindsToggle(['session', 'run'], 'chat', all)).toEqual([]);
    expect(mosaicKindsToggle(['run'], 'run', all)).toEqual([]);
    expect(mosaicKindsToggle(['chat'], 'run', ['session', 'run'])).toEqual(['run']);
    expect(mosaicKindsToggle(null, 'session', ['session'])).toEqual([]);
  });
});

describe('« Écarter » une demande du lanceur', () => {
  const dev = (o: Record<string, unknown> = {}) => run('run:1', { kind: 'other', text: '👉 dev abandonné' }, { run: { hd: 'HD-111111', at: 500, view: { stage: 'dev-abandoned' } }, since: 5, ...o });
  test('écartée et inchangée : sa tuile quitte la mosaïque ; les autres restent', () => {
    const items = [dev(), run('run:2', { kind: 'go', text: 'go' }, { since: 6 }), ses('a', 'done', 1)];
    const t = mosaicTiles(mosaicUnseen(items, { 'run:1': runSeenSig(dev()) }), [], NOW);
    expect(keys(t)).toEqual(['a', 'run:2']);
  });
  test('elle revient au prochain changement : nouveau run, nouvelle étape, nouvelle pastille', () => {
    const seen = { 'run:1': runSeenSig(dev()) };
    for (const changed of [
      dev({ run: { hd: 'HD-111111', at: 900, view: { stage: 'dev-abandoned' } } }),
      dev({ run: { hd: 'HD-111111', at: 500, view: { stage: 'pr-awaiting-approval' } } }),
      dev({ todo: { kind: 'question', text: '❓ Question pour toi' } }),
    ]) expect(keys(mosaicTiles(mosaicUnseen([changed], seen), [], NOW))).toEqual(['run:1']);
  });
  test('rien d’écarté, ou stockage illisible : tout passe tel quel ; une session n’est jamais masquée ainsi', () => {
    const items = [dev(), ses('run:1', 'done', 1)];
    expect(mosaicUnseen(items, {})).toEqual(items);
    expect(mosaicUnseen(items, null)).toEqual(items);
    expect(mosaicUnseen([ses('x', 'done', 1)], { x: runSeenSig(ses('x', 'done', 1)) })[0].hidden).toBeUndefined();
  });
});

describe('mosbtnAction : ce que fait un clic sur ⊞', () => {
  test('par défaut, la mosaïque s’ouvre dans sa propre fenêtre', () => {
    expect(mosbtnAction(false, false, false, false)).toBe('popup');
  });
  test('Maj+clic, fenêtre de la mosaïque ou écran étroit : ici', () => {
    expect(mosbtnAction(false, true, false, false)).toBe('here');
    expect(mosbtnAction(false, false, true, false)).toBe('here');
    expect(mosbtnAction(false, false, false, true)).toBe('here');
  });
  test('déjà affichée ici : le clic la ferme, Maj ou non', () => {
    expect(mosbtnAction(true, false, false, false)).toBe('close');
    expect(mosbtnAction(true, true, true, true)).toBe('close');
  });
});

describe('adresse de la mosaïque', () => {
  test('?view=mosaic : aller-retour sans perte', () => {
    expect(routeUrl({ view: 'mosaic', q: '' })).toBe('?view=mosaic');
    expect(routeParse('?view=mosaic')).toEqual({ view: 'mosaic' });
  });
});

describe('mosaicPick : quelle fenêtre ouvre le détail demandé par la mosaïque', () => {
  test('aucune page habituelle n’a répondu : personne (la mosaïque ouvre elle-même)', () => {
    expect(mosaicPick([])).toBeNull();
    expect(mosaicPick(null)).toBeNull();
  });
  test('une seule : elle', () => {
    expect(mosaicPick([{ win: 'a', focusAt: 0 }])).toBe('a');
  });
  test('plusieurs : celle qui a eu le focus en dernier, quel que soit l’ordre des réponses', () => {
    expect(mosaicPick([{ win: 'a', focusAt: 100 }, { win: 'b', focusAt: 300 }, { win: 'c', focusAt: 200 }])).toBe('b');
    expect(mosaicPick([{ win: 'b', focusAt: 300 }, { win: 'a', focusAt: 100 }])).toBe('b');
  });
  test('à égalité (jamais eu le focus) : la plus petite clé, pas la première arrivée', () => {
    expect(mosaicPick([{ win: 'z', focusAt: 0 }, { win: 'k', focusAt: 0 }])).toBe('k');
    expect(mosaicPick([{ win: 'k', focusAt: 0 }, { win: 'z', focusAt: 0 }])).toBe('k');
  });
  test('une offre sans fenêtre est ignorée', () => {
    expect(mosaicPick([{ focusAt: 900 }, null, { win: 'a', focusAt: 1 }])).toBe('a');
  });
});

describe('mosaicStep : confier, attendre une page occupée, ou ouvrir dans la mosaïque', () => {
  test('une offre est là : confier, même tard', () => {
    expect(mosaicStep(1, [], 1_000, 1_150)).toBe('go');
    expect(mosaicStep(2, [900], 1_000, 2_900)).toBe('go');
  });
  test('aucune offre, aucune page habituelle présente : ouvrir ici sans attendre', () => {
    expect(mosaicStep(0, [], 1_000, 1_150)).toBe('here');
    expect(mosaicStep(0, null, 1_000, 1_150)).toBe('here');
  });
  test('aucune offre mais une page s’est dite présente : attendre son offre, 2 s au plus', () => {
    expect(mosaicStep(0, [900], 1_000, 1_150)).toBe('wait');
    expect(mosaicStep(0, [900], 1_000, 2_999)).toBe('wait');
    expect(mosaicStep(0, [900], 1_000, 3_000)).toBe('here');
  });
  test('une présence de plus de 7 s ne compte plus (fenêtre fermée sans prévenir)', () => {
    expect(mosaicStep(0, [10_000 - 7_000], 10_000, 10_150)).toBe('here');
    expect(mosaicStep(0, [10_000 - 7_000, 9_000], 10_000, 10_150)).toBe('wait');
  });
});

describe('winOpenKeys : ce que les autres fenêtres montrent en ce moment', () => {
  test('annonces récentes : leurs clés ; une annonce de plus de 7 s ne compte plus', () => {
    const k = winOpenKeys([{ key: 'a', at: 10_000 }, { key: 'b', at: 4_000 }, { key: 'c', at: 2_999 }], 10_000);
    expect([...k].sort()).toEqual(['a', 'b']);
  });
  test('deux fenêtres sur la même session : une seule clé ; rien d’annoncé : vide', () => {
    expect([...winOpenKeys([{ key: 'a', at: 1 }, { key: 'a', at: 2 }], 3)]).toEqual(['a']);
    expect(winOpenKeys([], 1).size).toBe(0);
    expect(winOpenKeys(null, 1).size).toBe(0);
  });
});

// ── Dialogue dans la tuile : mosaicDialog s'appuie sur parseDialog (et ses constantes), extraites ensemble.
const dm = /\nconst SEP = [^\n]*\nfunction parseDialog\(text\) \{[\s\S]*?\n\}\n/.exec(js);
if (!dm) throw new Error('parseDialog introuvable dans la page');
const grabFn = (name: string, sig: string): string => {
  const m = new RegExp(`\\nfunction ${name}\\(${sig}\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js);
  if (!m) throw new Error(`${name} introuvable dans la page`);
  return m[0];
};
const dlgFns = new Function(`${dm[0]}${grabFn('mosaicDialog', 'text')}${grabFn('mosaicSameDialog', 'shownSig, dlg')}${grabFn('mosaicOptionKeys', 'dlg, num')}; return { mosaicDialog, mosaicSameDialog, mosaicOptionKeys };`)() as { mosaicDialog: (...a: any[]) => any; mosaicSameDialog: (...a: any[]) => any; mosaicOptionKeys: (...a: any[]) => any };
const { mosaicDialog, mosaicSameDialog, mosaicOptionKeys } = dlgFns;

const PERMISSION = [
  ' Bash command',
  '   npm run build',
  ' Do you want to proceed?',
  ' ❯ 1. Yes',
  '   2. Yes, and don’t ask again for npm run build',
  '   3. No, and tell Claude what to do differently',
  '',
  ' Esc to cancel',
].join('\n');
const MULTI = [' Which checks?', ' ❯ 1. [ ] lint', '   2. [✔] tests', '   Submit', '', ' Enter to select · Esc to cancel'].join('\n');
const SEVERAL = [' ←  ☐ Lot 2  ☐ Lot 3  ✔ Submit  →', '', ' Which rule for lot 2?', ' ❯ 1. Weighted backlog (Recommended)', '   2. Least loaded', '', ' Enter to select · Tab/Arrow keys to navigate · Esc to cancel'].join('\n');
const FREE = [' Which name?', ' ❯ 1. alpha', '   2. beta', '   3. Type something.', '', ' Enter to select · Esc to cancel'].join('\n');

describe('mosaicDialog : ce que la tuile montre d’un écran', () => {
  test('demande de permission : la question, ses options, un dialogue simple', () => {
    const d = mosaicDialog(PERMISSION);
    expect(d.simple).toBe(true);
    expect(d.q).toContain('Do you want to proceed?');
    expect(d.opts.map((o: any) => [o.num, o.label, o.sel, o.free])).toEqual([
      [1, 'Yes', true, false], [2, 'Yes, and don’t ask again for npm run build', false, false], [3, 'No, and tell Claude what to do differently', false, false],
    ]);
    expect(d.opts[0].expect).toBe('1. Yes');
  });
  test('choix multiple : pas simple (se répond dans le détail)', () => {
    expect(mosaicDialog(MULTI).simple).toBe(false);
  });
  test('plusieurs questions à la suite : chacune se répond dans la tuile, qui dit où on en est', () => {
    const d = mosaicDialog(SEVERAL);
    expect(d.simple).toBe(true);
    expect(d.tabs).toContain('Submit');
    expect(d.opts.map((o: any) => o.label)).toEqual(['Weighted backlog (Recommended)', 'Least loaded']);
    expect(mosaicOptionKeys(d, 2)).toEqual([{ t: '2' }]);
    expect(mosaicDialog(PERMISSION).tabs).toBe('');
  });
  test('passer à la question suivante change le dialogue : un clic préparé sur la précédente ne part pas', () => {
    const shown = mosaicDialog(SEVERAL).sig;
    const next = SEVERAL.replace('Which rule for lot 2?', 'Which rule for lot 3?');
    expect(mosaicSameDialog(shown, mosaicDialog(next))).toBe(false);
  });
  test('réponse libre : l’option est repérée (elle s’écrit dans le détail)', () => {
    expect(mosaicDialog(FREE).opts.map((o: any) => o.free)).toEqual([false, false, true]);
  });
  test('écran sans options numérotées (menu, travail en cours), vide ou absent : rien', () => {
    expect(mosaicDialog(' ↑/↓ to navigate · Enter to view · Esc to close')).toBeNull();
    expect(mosaicDialog('')).toBeNull();
    expect(mosaicDialog(null)).toBeNull();
  });
});

describe('mosaicSameDialog : la garde avant d’envoyer une touche', () => {
  const shown = mosaicDialog(PERMISSION).sig;
  test('même écran relu : on envoie', () => {
    expect(mosaicSameDialog(shown, mosaicDialog(PERMISSION))).toBe(true);
  });
  test('autre dialogue aux MÊMES premières options (une autre commande) : rien ne part', () => {
    expect(mosaicSameDialog(shown, mosaicDialog(PERMISSION.replaceAll('npm run build', 'git push --force')))).toBe(false);
  });
  test('curseur déplacé, dialogue refermé, tuile sans dialogue lu : rien ne part', () => {
    expect(mosaicSameDialog(shown, mosaicDialog(PERMISSION.replace(' ❯ 1. Yes', '   1. Yes').replace('   3. No', ' ❯ 3. No')))).toBe(false);
    expect(mosaicSameDialog(shown, null)).toBe(false);
    expect(mosaicSameDialog('', mosaicDialog(PERMISSION))).toBe(false);
    // Compte à rebours d'une demande de permission : la seconde qui passe n'en fait pas un autre dialogue.
    const tick = (left: string): string => PERMISSION.replace(' Do you want', ` ⚠ Claude Code will automatically block this request in ${left}\n Do you want`);
    expect(mosaicSameDialog(mosaicDialog(tick('1:14')).sig, mosaicDialog(tick('1:13')))).toBe(true);
    expect(mosaicDialog(tick('1:14')).tick).toContain('in 1:14');
  });
});

describe('mosaicOptionKeys : les touches d’une option', () => {
  test('dialogue ordinaire : le chiffre', () => {
    expect(mosaicOptionKeys(mosaicDialog(PERMISSION), 2)).toEqual([{ t: '2' }]);
  });
  test('question avec aperçu (sourde aux chiffres) : les flèches depuis le curseur, puis Entrée', () => {
    const d = { ...mosaicDialog(PERMISSION), preview: true, at: 1 };
    expect(mosaicOptionKeys(d, 3)).toEqual([{ k: 'Down' }, { k: 'Enter' }]);
    expect(mosaicOptionKeys(d, 1)).toEqual([{ k: 'Up' }, { k: 'Enter' }]);
    expect(mosaicOptionKeys(d, 2)).toEqual([{ k: 'Enter' }]);
  });
  test('option absente du dialogue, ou pas de dialogue : aucune touche', () => {
    expect(mosaicOptionKeys(mosaicDialog(PERMISSION), 7)).toBeNull();
    expect(mosaicOptionKeys(null, 1)).toBeNull();
  });
});

// ── Placement des tuiles : une tuile déjà à sa place ne sort jamais du document (sinon son défilement repart de zéro).
const placeTiles = extract('placeTiles', 'box, next');
/** Faux conteneur : garde l'ordre des enfants et note chaque nœud retiré du document, même pour être remis. */
function fakeBox(initial: string[]) {
  const children = [...initial]; const detached: string[] = [];
  return {
    children, detached,
    removeChild(c: string) { children.splice(children.indexOf(c), 1); detached.push(c); },
    insertBefore(n: string, ref: string | null) {
      const at = children.indexOf(n); if (at >= 0) { children.splice(at, 1); detached.push(n); }
      const i = ref == null ? children.length : children.indexOf(ref); children.splice(i, 0, n);
    },
  };
}
describe('placeTiles : ne toucher que les tuiles qui changent', () => {
  test('même suite : rien ne bouge', () => {
    const b = fakeBox(['a', 'b', 'c']); placeTiles(b, ['a', 'b', 'c']);
    expect([b.children, b.detached]).toEqual([['a', 'b', 'c'], []]);
  });
  test('une tuile arrive (à la fin, au milieu, en tête) : les autres restent dans le document', () => {
    for (const next of [['a', 'b', 'c', 'n'], ['a', 'n', 'b', 'c'], ['n', 'a', 'b', 'c']]) {
      const b = fakeBox(['a', 'b', 'c']); placeTiles(b, next);
      expect([b.children, b.detached]).toEqual([next, []]);
    }
  });
  test('une tuile part (« Vu », session reprise) : elle seule sort', () => {
    const b = fakeBox(['a', 'b', 'c']); placeTiles(b, ['a', 'c']);
    expect([b.children, b.detached]).toEqual([['a', 'c'], ['b']]);
  });
  test('une tuile refaite (son contenu a changé) : l’ancienne sort, la nouvelle prend sa place, les voisines restent', () => {
    const b = fakeBox(['a', 'b', 'c']); placeTiles(b, ['a', 'b2', 'c']);
    expect([b.children, b.detached]).toEqual([['a', 'b2', 'c'], ['b']]);
  });
  test('départ et arrivée dans le même tour ; liste qui se vide (message « rien ne t’attend ») ; première tuile', () => {
    const b = fakeBox(['a', 'b', 'c']); placeTiles(b, ['b', 'c', 'n']);
    expect([b.children, b.detached]).toEqual([['b', 'c', 'n'], ['a']]);
    const e = fakeBox(['a']); placeTiles(e, ['vide']);
    expect([e.children, e.detached]).toEqual([['vide'], ['a']]);
    const f = fakeBox(['vide']); placeTiles(f, ['a']);
    expect(f.children).toEqual(['a']);
  });
});

// ── Répondre depuis la tuile, et brouillons qui suivent entre fenêtres.
const mosaicCanReply = extract('mosaicCanReply', 'it, write');
const mosaicReplyText = extract('mosaicReplyText', 'value, commands');
const draftEntries = extract('draftEntries', 'store');

const mosaicCanSeen = extract('mosaicCanSeen', 'it, write');
describe('mosaicCanSeen : quand la tuile offre « Vu »', () => {
  test('tour fini pas encore lu : oui, inactive comme en attente de sa commande en arrière-plan', () => {
    expect(mosaicCanSeen({ kind: 'open', status: 'idle', done: true }, true)).toBe(true);
    expect(mosaicCanSeen({ kind: 'open', status: 'shell', done: false }, true)).toBe(true);
    expect(mosaicCanSeen({ kind: 'peer', status: 'shell', machine: 'poste-b' }, true)).toBe(true);
    expect(mosaicCanSeen({ kind: 'open', status: 'idle', done: false, owed: true, state: 'ask' }, true)).toBe(true);   // déjà vue, réponse due : « Rien à répondre »
    expect(mosaicCanSeen({ kind: 'open', status: 'idle', done: false, owed: true, state: 'idle' }, true)).toBe(false);
  });
  test('dialogue ouvert, déjà vue, lecture seule, rien : non', () => {
    expect(mosaicCanSeen({ kind: 'open', status: 'waiting', done: false }, true)).toBe(false);
    expect(mosaicCanSeen({ kind: 'open', status: 'shell', shellSeen: true }, true)).toBe(false);
    expect(mosaicCanSeen({ kind: 'open', status: 'idle', done: true }, false)).toBe(false);
    expect(mosaicCanSeen(null, true)).toBe(false);
  });
});
const mosaicActions = extract('mosaicActions', 'list');
describe('mosaicActions : les actions du détail offertes sur la tuile', () => {
  const ids = (l: { id: string }[]) => l.map(a => a.id);
  test('session inactive : « fermer » en vue, le reste au menu, la remise à plus tard d’abord', () => {
    const list = ['focus', 'copy', 'fav', 'fork', 'write', 'later1h', 'later3h', 'laterDay', 'close', 'relaunch', 'handoff', 'handoffAuto', 'transfer'].map(id => ({ id }));
    const r = mosaicActions(list);
    expect(ids(r.view)).toEqual(['close']);
    expect(ids(r.menu)).toEqual(['later1h', 'later3h', 'laterDay', 'focus', 'fav', 'copy', 'relaunch', 'handoff']);
  });
  test('les actions qui ouvrent un formulaire du détail restent dans le détail', () => {
    const r = mosaicActions(['fork', 'write', 'freshReview', 'transfer', 'handoffAuto', 'unread', 'interrupt'].map(id => ({ id })));
    expect(r).toEqual({ view: [], menu: [] });
  });
  test('session d’un autre poste : ni fermeture ni remise, ce que le détail offre', () => {
    const r = mosaicActions([{ id: 'copy' }, { id: 'write' }, { id: 'fav' }]);
    expect(ids(r.view)).toEqual([]);
    expect(ids(r.menu)).toEqual(['fav', 'copy']);
  });
  test('une action grisée le reste, avec sa raison ; liste absente : rien', () => {
    const close = { id: 'close', disabled: true, why: 'lecture seule à distance' };
    expect(mosaicActions([close]).view[0]).toBe(close);
    expect(mosaicActions(null)).toEqual({ view: [], menu: [] });
  });
});
describe('état d’une session qui attend sa commande en arrière-plan', () => {
  const src = js.match(/\nconst stateOf = [\s\S]*?\n  : it\.status === 'shell'.*\n/);
  if (!src) throw new Error('stateOf introuvable dans la page');
  const stateOf = new Function('asksOf', 'blockedOf', 'LABEL', src[0] + '; return stateOf;')((it: any) => !!it.asks, () => false, { shell: 1, idle: 1, busy: 1, waiting: 1 }) as (it: object) => string;
  test('son dernier message demande quelque chose : « attend ta décision », jusqu’à ce qu’elle soit vue', () => {
    expect(stateOf({ kind: 'open', status: 'shell', asks: true })).toBe('ask');
    expect(stateOf({ kind: 'open', status: 'shell', asks: true, shellSeen: true })).toBe('shell');
    expect(stateOf({ kind: 'open', status: 'shell', asks: false })).toBe('shell');
  });
});
describe('mosaicCanReply : quand la tuile offre « Répondre »', () => {
  test('tour fini, session à son invite (inactive ou commande en arrière-plan) : oui', () => {
    expect(mosaicCanReply({ kind: 'open', status: 'idle' }, true)).toBe(true);
    expect(mosaicCanReply({ kind: 'open', status: 'shell' }, true)).toBe(true);
    expect(mosaicCanReply({ kind: 'peer', status: 'idle', machine: 'poste-b' }, true)).toBe(true);
  });
  test('dialogue ouvert, session au travail : non (le dialogue se répond par ses options)', () => {
    expect(mosaicCanReply({ kind: 'open', status: 'waiting' }, true)).toBe(false);
    expect(mosaicCanReply({ kind: 'open', status: 'busy' }, true)).toBe(false);
  });
  test('lecture seule, automate sans terminal, demande du lanceur, rien : non', () => {
    expect(mosaicCanReply({ kind: 'open', status: 'idle' }, false)).toBe(false);
    expect(mosaicCanReply({ kind: 'open', status: 'idle', headless: true }, true)).toBe(false);
    expect(mosaicCanReply({ kind: 'run', status: 'idle' }, true)).toBe(false);
    expect(mosaicCanReply(null, true)).toBe(false);
  });
});

describe('mosaicReplyText : ce qui part de la zone de réponse', () => {
  test('texte ordinaire : envoyé sans ses espaces de bord, lignes gardées', () => {
    expect(mosaicReplyText('  oui, vas-y\nen deux temps  ')).toEqual({ text: 'oui, vas-y\nen deux temps' });
  });
  test('vide ou blanc : rien', () => {
    expect(mosaicReplyText('   \n ')).toEqual({ refuse: 'empty' });
    expect(mosaicReplyText(null)).toEqual({ refuse: 'empty' });
  });
  const cmds = [{ name: '/ship', dialog: '' }, { name: '/compact', dialog: '' }, { name: '/model', dialog: 'bare' }, { name: '/config', dialog: 'always' }];
  test('commande « / » : part d’ici, y compris complétée sur plusieurs lignes (proposition modifiée)', () => {
    expect(mosaicReplyText('/ship\n\nEt lance aussi la purge', cmds)).toEqual({ text: '/ship\n\nEt lance aussi la purge' });
    expect(mosaicReplyText('  /compact maintenant', cmds)).toEqual({ text: '/compact maintenant' });
    expect(mosaicReplyText('regarde src/app.ts', cmds)).toEqual({ text: 'regarde src/app.ts' });
  });
  test('commande qui ouvre un menu dans le terminal : refusée ici (elle se pilote au détail)', () => {
    expect(mosaicReplyText('/config', cmds)).toEqual({ refuse: 'menu', name: '/config' });
    expect(mosaicReplyText('/model', cmds)).toEqual({ refuse: 'menu', name: '/model' });
    expect(mosaicReplyText('/model sonnet', cmds)).toEqual({ text: '/model sonnet' });
  });
  test('commande absente d’une liste lue : elle part (le serveur la refuse, la page propose de forcer)', () => {
    expect(mosaicReplyText('/inconnue', cmds)).toEqual({ text: '/inconnue' });
  });
  test('liste des commandes vide (illisible) : une commande est refusée ici, un texte ordinaire part', () => {
    expect(mosaicReplyText('/config', undefined)).toEqual({ refuse: 'nolist' });
    expect(mosaicReplyText('/ship', [])).toEqual({ refuse: 'nolist' });
    expect(mosaicReplyText('regarde src/app.ts', [])).toEqual({ text: 'regarde src/app.ts' });
  });
  test('« 📋 Plan » de la tuile : le message derrière /plan part comme une commande ; zone vide, /plan seul', () => {
    const planLine = extract('planLine', 'text') as (t: unknown) => string | null;
    const withPlan = [...cmds, { name: '/plan', dialog: '' }];
    expect(mosaicReplyText(planLine(' corrige le tri\npuis teste '), withPlan)).toEqual({ text: '/plan corrige le tri\npuis teste' });
    expect(mosaicReplyText(planLine(''), withPlan)).toEqual({ text: '/plan' });
    expect(planLine('/ship')).toBeNull();                                            // déjà une commande : rien ne part
    expect(mosaicReplyText(planLine('corrige'), [])).toEqual({ refuse: 'nolist' });   // liste illisible : depuis le détail
  });
});

describe('draftEntries : les brouillons à redire à une fenêtre qui s’ouvre', () => {
  const store = (o: Record<string, string>) => ({ get length() { return Object.keys(o).length; }, key: (i: number) => Object.keys(o)[i] ?? null, getItem: (k: string) => o[k] ?? null });
  test('seulement les brouillons non vides, par clé de session', () => {
    expect(draftEntries(store({ 'cc.draft.b': 'deux', 'cc.sel': 'x', 'cc.draft.a': 'un', 'cc.draft.c': '   ', 'sd.nav': '[]' }))).toEqual([['a', 'un'], ['b', 'deux']]);
  });
  test('aucun brouillon, stockage refusé : liste vide', () => {
    expect(draftEntries(store({}))).toEqual([]);
    expect(draftEntries({ get length(): number { throw new Error('refusé'); } })).toEqual([]);
  });
});

// ── Message en entier : l'état ne porte que la fin de la réponse, la tuile retrouve le message dans la conversation.
describe('mosaicCut, mosaicWhole', () => {
  const long = 'Début du message. ' + 'x'.repeat(1000) + ' Fin : tu valides ?';
  const shown = '… ' + long.slice(long.length - 900);
  const a = (t: string) => ({ at: '', r: 'assistant', t });
  test('coupée : « … » puis 900 caractères ; une réponse courte ne l’est pas, même si elle commence par « … »', () => {
    expect(mosaicCut(shown)).toBe(true);
    expect(mosaicCut('… et donc ?')).toBe(false);
    expect(mosaicCut(long)).toBe(false);
  });
  test('le message entier est le dernier texte de la session qui finit comme la fin affichée', () => {
    const items = [a('plus ancien'), { at: '', r: 'user', t: long }, a('\n' + long + '\n'), { at: '', r: 'tool', t: 'Bash', n: 'Bash' }, { at: '', r: 'result', t: long }];
    expect(mosaicWhole(items, shown)).toBe(long);
    expect(mosaicWhole([a('court')], 'court')).toBe('court');
  });
  test('conversation en avance sur l’état, message coupé par la route, liste absente', () => {
    expect(mosaicWhole([a(long), a('une autre réponse, plus récente')], shown)).toBe(long);
    expect(mosaicWhole([a('une autre réponse')], shown)).toBeNull();
    expect(mosaicWhole([a(long.slice(0, 500) + ' […] (518 caractères de plus)')], shown)).toBeNull();
    expect(mosaicWhole(null, shown)).toBeNull();
  });
});

// ── Tuile de repli : ce qu'on sait dire d'un élément dont la tuile n'a pas pu être construite.
const mosaicBrokenInfo = extract('mosaicBrokenInfo', 't, err');
describe('mosaicBrokenInfo : une tuile qui échoue garde un nom, une couleur et sa raison', () => {
  test('session : son titre, son état, le message de l’erreur', () => {
    expect(mosaicBrokenInfo({ kind: 'session', key: 'abc', state: 'done', it: { title: 'Ma session', sessionId: 'abc' } }, new TypeError('x is undefined')))
      .toEqual({ key: 'abc', kind: 'session', state: 'done', title: 'Ma session', why: 'x is undefined' });
  });
  test('sans titre : le nom, puis le libellé de la conversation, puis l’identifiant, puis la clé', () => {
    expect(mosaicBrokenInfo({ kind: 'session', key: 'k', state: 'ask', it: { name: 'nommée' } }, 'e').title).toBe('nommée');
    expect(mosaicBrokenInfo({ kind: 'chat', key: 'chat:c', state: 'ask', row: { label: 'Alex Example' } }, 'e').title).toBe('Alex Example');
    expect(mosaicBrokenInfo({ kind: 'run', key: 'run:1', state: 'ask', it: { title: '  ', sessionId: 'sid' } }, 'e').title).toBe('sid');
    expect(mosaicBrokenInfo({ kind: 'run', key: 'run:1', state: 'ask' }, 'e').title).toBe('run:1');
  });
  test('ne lève jamais : élément absent ou mal formé, erreur absente, sorte ou état inconnus', () => {
    expect(mosaicBrokenInfo(null, null)).toEqual({ key: '', kind: 'session', state: 'ask', title: '?', why: 'null' });
    expect(mosaicBrokenInfo({ kind: 'autre', key: 7, state: 'busy', it: 'pas un objet', row: 3 }, undefined)).toEqual({ key: '', kind: 'session', state: 'ask', title: '?', why: 'undefined' });
    expect(mosaicBrokenInfo({ key: 'k' }, { get message(): string { throw new Error('piégé'); } }).why).toBe('?');
  });
  test('un message d’erreur très long est coupé', () => {
    expect(mosaicBrokenInfo({ key: 'k' }, new Error('a'.repeat(500))).why.length).toBe(200);
  });
});

describe('tuile d’une demande du lanceur : cartes', () => {
  test('cartes : la question posée (à défaut son intitulé) et ses options, la recommandée marquée', () => {
    const form = { questions: [
      { header: 'Portée', question: 'Corriger aussi les anciens tickets ?', options: [{ label: 'Oui', recommended: true }, { label: 'Non', recommended: false }] },
      { header: 'Précision', question: '', options: [] },
    ] };
    expect(mosaicCardRows(form)).toEqual([{ text: 'Corriger aussi les anciens tickets ?', options: ['★ Oui', 'Non'] }, { text: 'Précision', options: [] }]);
    expect(mosaicCardRows(null)).toEqual([]);
  });
});

describe('runsNews — ce qu’une autre fenêtre vient de faire sur une demande du lanceur', () => {
  const runsNews = extract('runsNews', 'm');
  test('un ordre accepté : la demande, le run de tête retenu pour le feu vert, à suivre de près', () => {
    expect(runsNews({ t: 'runs', hd: '111111', held: '20260101-0900-dev', watch: true })).toEqual({ hd: '111111', held: '20260101-0900-dev', card: null, watch: true, sending: null, at: null, pre: null });
  });
  test('une carte répondue : gardée avec ses réponses', () => {
    const card = { id: 'c1', kind: 'validation', answers: { q1: 'oui' } };
    expect(runsNews({ t: 'runs', hd: 111111, held: null, card })).toEqual({ hd: '111111', held: null, card, watch: false, sending: null, at: null, pre: null });
  });
  test('une vue relue qui a changé : rien à retenir, seulement relire', () => {
    expect(runsNews({ t: 'runs' })).toEqual({ hd: null, held: null, card: null, watch: false, sending: null, at: null, pre: null });
  });
  test('sans demande lisible, rien n’est retenu ni suivi', () => {
    expect(runsNews({ t: 'runs', hd: 'HD-111111', held: 'x', card: { id: 'c1' }, watch: true, sending: 'go', at: 5, pre: 'x' })).toEqual({ hd: null, held: null, card: null, watch: false, sending: null, at: null, pre: null });
    expect(runsNews({ t: 'runs', hd: '111111', held: 42, card: { kind: 'validation' }, watch: 'oui' })).toEqual({ hd: '111111', held: null, card: null, watch: false, sending: null, at: null, pre: null });
  });
  test('un ordre qui part, puis accepté : le libellé du geste, puis l’heure et l’attente d’avant l’ordre', () => {
    expect(runsNews({ t: 'runs', hd: '111111', sending: '↻ Relancer' })).toMatchObject({ hd: '111111', sending: '↻ Relancer', watch: false, at: null, pre: null });
    expect(runsNews({ t: 'runs', hd: '111111', sending: '' })!.sending).toBe('');   // geste inconnu : un envoi quand même
    expect(runsNews({ t: 'runs', hd: '111111', sending: 'x'.repeat(101) })!.sending).toBeNull();
    expect(runsNews({ t: 'runs', hd: '111111', watch: true, at: 1000, pre: 'dev-failed|900|false##' })).toMatchObject({ watch: true, sending: null, at: 1000, pre: 'dev-failed|900|false##' });
    // Sans « à suivre », ou avec une heure illisible : ni heure ni attente — la fenêtre suit sans ligne d'attente.
    expect(runsNews({ t: 'runs', hd: '111111', at: 1000, pre: 'a#b#c' })).toMatchObject({ at: null, pre: null });
    expect(runsNews({ t: 'runs', hd: '111111', watch: true, at: '1000', pre: 'a#b#c' })).toMatchObject({ watch: true, at: null, pre: null });
  });
  test('un autre message, ou rien : null', () => {
    expect(runsNews({ t: 'sel', hd: '111111' })).toBeNull();
    expect(runsNews(null)).toBeNull();
    expect(runsNews('runs')).toBeNull();
  });
});

describe('refocus : le curseur ne revient que dans une fenêtre qui a le focus', () => {
  const src = js.match(/\nlet refocusHeld = null;\nfunction refocus\(el, sel, opts\) \{[\s\S]*?\n\}\nfunction refocusBack\(\) \{[\s\S]*?\n\}\n/)![0];
  const make = () => {
    const doc = { focused: true, activeElement: null as unknown, body: {}, hasFocus() { return this.focused; }, contains: (_: unknown) => true };
    const field = () => { const f = { n: 0, sel: null as unknown, focus() { f.n++; doc.activeElement = f; }, setSelectionRange(a: number, b: number) { f.sel = [a, b]; } }; return f; };
    const { refocus, refocusBack } = new Function('document', `${src}; return { refocus, refocusBack };`)(doc) as { refocus: (...a: unknown[]) => boolean; refocusBack: () => void };
    return { doc, field, refocus, refocusBack };
  };
  test('fenêtre au premier plan : curseur et sélection remis', () => {
    const { field, refocus } = make(); const f = field();
    expect(refocus(f, [2, 5])).toBe(true); expect(f.n).toBe(1); expect(f.sel).toEqual([2, 5]);
  });
  test('fenêtre en arrière-plan : aucun focus() (il amènerait la fenêtre devant), repris à son retour', () => {
    const { doc, field, refocus, refocusBack } = make(); const f = field();
    doc.focused = false; doc.activeElement = doc.body;
    expect(refocus(f, [1, 1])).toBe(false); expect(f.n).toBe(0);
    doc.focused = true; refocusBack(); expect(f.n).toBe(1); expect(f.sel).toEqual([1, 1]);
    refocusBack(); expect(f.n).toBe(1);
  });
  test('au retour, un autre champ a déjà le curseur : il le garde', () => {
    const { doc, field, refocus, refocusBack } = make(); const f = field(), other = field();
    doc.focused = false; refocus(f, null); doc.focused = true; doc.activeElement = other;
    refocusBack(); expect(f.n).toBe(0);
  });
});

const mosaicLeft = extract('mosaicLeft', 'tiles, leaving, now');
describe('mosaicLeft : une tuile part au clic, le temps que la demande se fasse', () => {
  const tile = (key: string, o: Record<string, unknown> = {}) => ({ kind: 'session', key, state: 'done', since: 10, text: 'réponse', ...o });
  const gone = (o: Record<string, unknown> = {}) => ({ state: 'done', since: 10, text: 'réponse', at: 1000, done: false, ...o });
  test('sans départ, toutes les tuiles restent', () => {
    expect(keys(mosaicLeft([tile('a'), tile('b')], new Map(), 2000))).toEqual(['a', 'b']);
    expect(keys(mosaicLeft([tile('a')], null, 2000))).toEqual(['a']);
    expect(mosaicLeft(null, new Map(), 2000)).toEqual([]);
  });
  test('la tuile cliquée est masquée tant que la demande court, les autres restent', () => {
    expect(keys(mosaicLeft([tile('a'), tile('b')], new Map([['a', gone()]]), 5000))).toEqual(['b']);
  });
  test('une demande qui ne revient jamais ne masque pas la tuile pour toujours', () => {
    expect(keys(mosaicLeft([tile('a')], new Map([['a', gone()]]), 1000 + 90_000))).toEqual(['a']);
  });
  test('demande faite : masquée 15 s au plus si l’état ne change pas', () => {
    const left = new Map([['a', gone({ done: true })]]);
    expect(mosaicLeft([tile('a')], left, 1000 + 14_000)).toEqual([]);
    expect(keys(mosaicLeft([tile('a')], left, 1000 + 15_000))).toEqual(['a']);
  });
  test('une tuile qui a changé depuis le clic se montre : nouvelle réponse, nouvel état, nouvelle attente', () => {
    const left = new Map([['a', gone({ done: true })]]);
    expect(keys(mosaicLeft([tile('a', { text: 'autre réponse' })], left, 2000))).toEqual(['a']);
    expect(keys(mosaicLeft([tile('a', { state: 'waiting' })], left, 2000))).toEqual(['a']);
    expect(keys(mosaicLeft([tile('a', { since: 99 })], left, 2000))).toEqual(['a']);
  });
});

const mosaicLeftAsks = extract('mosaicLeftAsks', 'l, shown');
describe('mosaicLeftAsks : une option de dialogue cliquée, la tuile revient à la question suivante', () => {
  test('demande en cours : la tuile reste partie, quel que soit l’écran', () => {
    expect(mosaicLeftAsks({ dlg: 'q1', done: false }, 'q2')).toBe(true);
  });
  test('demande faite, même dialogue ou écran sans dialogue : elle reste partie', () => {
    expect(mosaicLeftAsks({ dlg: 'q1', done: true }, 'q1')).toBe(true);
    expect(mosaicLeftAsks({ dlg: 'q1', done: true }, '')).toBe(true);
  });
  test('demande faite, autre dialogue à l’écran : elle revient', () => {
    expect(mosaicLeftAsks({ dlg: 'q1', done: true }, 'q2')).toBe(false);
  });
  test('un départ sans dialogue (« Vu », « Lancer ») ne dépend pas de l’écran', () => {
    expect(mosaicLeftAsks({ dlg: '', done: true }, 'q2')).toBe(true);
    expect(mosaicLeftAsks(null, 'q2')).toBe(true);
  });
});

describe('enchaîner sur la session suivante qui attend (chainNext, mosaicViewOf)', () => {
  const tile = (key: string, since: number, kind = 'session') => ({ kind, key, since, state: 'done', text: '' });
  test('la suivante dans l’ordre du tri ; « par sorte » vaut la plus ancienne attente d’abord', () => {
    const tiles = [tile('a', 10), tile('b', 20), tile('c', 30)];
    expect(chainNext(tiles, tile('a', 10), 'kind')).toBe('b');
    expect(chainNext(tiles, tile('b', 20), 'old')).toBe('c');
    expect(chainNext(tiles, tile('b', 20), 'new')).toBe('a');
    expect(chainNext(tiles, tile('b', 20), undefined)).toBe('c');
  });
  test('au bout de l’ordre, on reprend au début', () => {
    const tiles = [tile('a', 10), tile('b', 20), tile('c', 30)];
    expect(chainNext(tiles, tile('c', 30), 'old')).toBe('a');
    expect(chainNext(tiles, tile('a', 10), 'new')).toBe('c');
  });
  test('la session quittée n’est plus une tuile (lue à l’ouverture) : sa place vient de son attente', () => {
    const tiles = [tile('a', 10), tile('c', 30)];
    expect(chainNext(tiles, tile('b', 20), 'old')).toBe('c');
    expect(chainNext(tiles, tile('b', 20), 'new')).toBe('a');
    expect(chainNext(tiles, tile('z', 99), 'old')).toBe('a');
  });
  test('seules les sessions s’enchaînent ; rien d’autre n’attend : null', () => {
    const tiles = [tile('run:1', 5, 'run'), tile('a', 10), tile('chat:x', 15, 'chat')];
    expect(chainNext(tiles, tile('a', 10), 'old')).toBeNull();
    expect(chainNext([], tile('a', 10), 'old')).toBeNull();
    expect(chainNext(null, tile('a', 10), 'old')).toBeNull();
    expect(chainNext(tiles, null, 'old')).toBeNull();
  });
  test('à attente égale, l’ordre des clés départage, dans les deux sens', () => {
    const tiles = [tile('a', 10), tile('b', 10), tile('c', 10)];
    expect(chainNext(tiles, tile('a', 10), 'old')).toBe('b');
    expect(chainNext(tiles, tile('a', 10), 'new')).toBe('b');
  });
  test('après une réponse à un dialogue : on enchaîne quand il est refermé, pas sur la question suivante', () => {
    expect(chainDialogStep({ q: 'Question 1' }, 'Question 1', false)).toBe('wait');   // l'écran n'a pas encore bougé
    expect(chainDialogStep({ q: 'Question 2' }, 'Question 1', false)).toBe('stop');
    expect(chainDialogStep({ q: 'Review your answers' }, 'Question 1', true)).toBe('stop');
    expect(chainDialogStep(null, 'Question 1', false)).toBe('wait');                  // une seule lecture sans dialogue ne suffit pas
    expect(chainDialogStep(null, 'Question 1', true)).toBe('go');
    expect(chainDialogStep({ q: 'Autre' }, null, false)).toBe('stop');                // « tout recommandé » : tout dialogue restant arrête
  });
  test('la bande : la suivante et le nombre de sessions qui attendent, comme chainNext', () => {
    const tiles = [tile('a', 10), tile('b', 20), tile('c', 30), tile('run:1', 5, 'run')];
    expect(chainView(tiles, tile('b', 20), 'old', 'b')).toEqual({ waits: true, next: 'c', count: 2 });
    expect(chainView(tiles, tile('b', 20), 'new', 'b')).toEqual({ waits: true, next: 'a', count: 2 });
    expect(chainView(tiles, tile('c', 30), 'kind', 'c')).toEqual({ waits: true, next: 'a', count: 2 });
    for (const [cur, sort] of [[tile('a', 10), 'old'], [tile('c', 30), 'new'], [tile('z', 25), 'old']] as const) expect(chainView(tiles, cur, sort, cur.key).next).toBe(chainNext(tiles, cur, sort));
  });
  test('la bande : session qui n’attendait pas (y répondre n’enchaîne pas), ou seule à attendre', () => {
    const tiles = [tile('a', 10), tile('b', 20)];
    expect(chainView(tiles, null, 'old', 'x')).toEqual({ waits: false, next: 'a', count: 2 });   // « Suivante » : la première de l'ordre
    expect(chainView(tiles, null, 'new', 'x')).toEqual({ waits: false, next: 'b', count: 2 });
    expect(chainView(tiles, null, 'old', 'a')).toEqual({ waits: false, next: 'b', count: 1 });
    expect(chainView([tile('a', 10)], tile('a', 10), 'old', 'a')).toEqual({ waits: true, next: null, count: 0 });
    expect(chainView(null, null, 'old', null)).toEqual({ waits: false, next: null, count: 0 });
  });
  test('mosaicViewOf : ce que le navigateur a retenu, ou les valeurs par défaut', () => {
    expect(mosaicViewOf('{"kinds":["run",3],"sort":"new"}')).toEqual({ kinds: ['run'], sort: 'new' });
    expect(mosaicViewOf('{"sort":"autre"}')).toEqual({ kinds: [], sort: 'kind' });
    expect(mosaicViewOf('{"sort":"urgent"}')).toEqual({ kinds: [], sort: 'urgent' });
    expect(mosaicViewOf('pas du json')).toEqual({ kinds: [], sort: 'kind' });
    expect(mosaicViewOf(null)).toEqual({ kinds: [], sort: 'kind' });
  });
});

describe('la file : par urgence, une tâche dépliée', () => {
  test('queueRank : bloquée, puis décision et lanceur, puis Teams, puis à relire, puis propositions', () => {
    const t = mosaicTiles([ses('d', 'done', 1), ses('a', 'ask', 2), ses('w', 'waiting', 3), ses('b', 'busy', 4, { btw: true }),
      ses('p', 'idle', 5, { status: 'idle', suggestion: 'go' }), run('run:1', { kind: 'go', text: 'go' }, { since: 6 }), run('run:2', { kind: 'refused', text: 'refusée' }, { since: 7 })],
      [chat('x', 'reply', 8)], NOW);
    expect(Object.fromEntries(t.map((x: any) => [x.key, queueRank(x)]))).toEqual({ w: 0, a: 1, 'run:1': 1, 'run:2': 1, 'chat:x': 2, d: 3, b: 3, p: 4 });
    expect(queueRank(null)).toBe(9);
    expect(queueRank({ kind: 'autre' })).toBe(9);
  });
  test('mosaicArrange « urgent » : par rang, puis la plus ancienne attente, puis la clé ; le filtre s’applique', () => {
    const t = mosaicTiles([ses('d', 'done', 1), ses('a2', 'ask', 30), ses('w', 'waiting', 50), ses('a1', 'ask', 20), run('run:1', { kind: 'go', text: 'go' }, { since: 25 }), ses('a3', 'ask', 20)],
      [chat('x', 'reply', 2)], NOW);
    expect(keys(mosaicArrange(t, [], 'urgent'))).toEqual(['w', 'a1', 'a3', 'run:1', 'a2', 'chat:x', 'd']);
    expect(keys(mosaicArrange(t, ['session'], 'urgent'))).toEqual(['w', 'a1', 'a3', 'a2', 'd']);
  });
  test('l’enchaînement suit l’ordre de la file', () => {
    const tl = (key: string, state: string, since: number) => ({ kind: 'session', key, state, since, text: '' });
    const tiles = [tl('d', 'done', 1), tl('a', 'ask', 2), tl('w', 'waiting', 3)];
    expect(chainNext(tiles, tl('w', 'waiting', 3), 'urgent')).toBe('a');
    expect(chainNext(tiles, tl('a', 'ask', 2), 'urgent')).toBe('d');
    expect(chainView(tiles, null, 'urgent', 'x')).toEqual({ waits: false, next: 'w', count: 3 });
  });
  test('queueCurOf : la tâche choisie si elle est encore là, sinon la première', () => {
    expect(queueCurOf(['a', 'b'], 'b')).toBe('b');
    expect(queueCurOf(['a', 'b'], 'z')).toBe('a');
    expect(queueCurOf(['a', 'b'], null)).toBe('a');
    expect(queueCurOf([], 'a')).toBeNull();
    expect(queueCurOf(null, 'a')).toBeNull();
  });
  test('queueStep : j / k sans sortir de la file', () => {
    expect(queueStep(['a', 'b', 'c'], 'a', 1)).toBe('b');
    expect(queueStep(['a', 'b', 'c'], 'c', 1)).toBe('c');
    expect(queueStep(['a', 'b', 'c'], 'a', -1)).toBe('a');
    expect(queueStep(['a', 'b', 'c'], 'c', -1)).toBe('b');
    expect(queueStep(['a', 'b'], 'z', 1)).toBe('a');
    expect(queueStep([], 'a', 1)).toBeNull();
  });
  test('queueLine : la fin du texte, sans Markdown, sur une ligne ; à défaut la pastille', () => {
    expect(queueLine({ text: '**Gras** et `code`\n\n> cité' })).toBe('Gras et code cité');
    expect(queueLine({ text: '_penché_ et category_id' })).toBe('penché et category_id');
    expect(queueLine({ text: '', pill: '▶ Feu vert attendu' })).toBe('▶ Feu vert attendu');
    const long = queueLine({ text: 'x'.repeat(100) + ' Faut-il continuer ?'.padStart(150, 'y') });
    expect(long.length).toBe(180); expect(long.startsWith('…')).toBe(true); expect(long.endsWith('Faut-il continuer ?')).toBe(true);
    expect(queueLine(null)).toBe('');
  });
  test('?view=queue : aller-retour sans perte', () => {
    expect(routeUrl({ view: 'queue', q: '' })).toBe('?view=queue');
    expect(routeParse('?view=queue')).toEqual({ view: 'queue' });
  });
});

describe('mosaicWhen : ce qui suit l’état dans l’en-tête de la tuile', () => {
  const src = pageSource().replace(/\r\n/g, '\n');
  const pick = (re: RegExp): string => { const m = re.exec(src); if (!m) throw new Error(String(re)); return m[0]; };
  const when = new Function('T', 'ago', `${pick(/\nconst spinDur = [^\n]*\n/)}${pick(/\nfunction mosaicWhen\(t, now\) \{[\s\S]*?\n\}\n/)}; return mosaicWhen;`)(
    (fr: string) => fr, (ms: number) => Math.round(ms / 60000) + ' min') as (t: any, now: number) => string;
  test('au travail : la durée du tour et ses tokens, comme sous le verbe du détail', () => {
    expect(when({ state: 'busy', since: 0, it: { spin: { verb: 'Catapulting', tokens: '↓ 2.4k' } } }, 75_000)).toBe('(1m 15s · ↓ 2.4k tokens)');
    expect(when({ state: 'busy', since: 0, it: { spin: null } }, 17_000)).toBe('(17s)');
  });
  test('autres états : depuis quand', () => { expect(when({ state: 'waiting', since: 0, it: {} }, 180_000)).toBe('depuis 3 min'); });
  test('message en partance : dans combien de temps il part', () => {
    expect(when({ kind: 'say', state: 'waiting', since: 0, due: 300_000 }, 61_000)).toBe('part dans 4 min');
    expect(when({ kind: 'say', state: 'waiting', since: 0, due: 300_000 }, 300_000)).toBe('part maintenant');
  });
});

describe('attentes en fin de course (stallTiles)', () => {
  const w = (messageId: string, o: Record<string, unknown> = {}) => ({ messageId, status: 'open', stalledAt: 9, sentAt: 5, excerpt: 'Question ' + messageId, ...o });
  test('une tuile par attente marquée, la plus ancienne d’abord, sur chaque poste ; session sortie de la liste comprise', () => {
    const t = stallTiles([ses('a', 'idle', 1), ses('b', 'idle', 1, { kind: 'peer', machine: 'poste-b' })], [
      { machine: '', sessions: { a: [w('1', { firstSentAt: 3 }), w('2', { stalledAt: undefined }), w('3', { status: 'replied' })], partie: [w('4', { sentAt: 1 })] } },
      { machine: 'poste-b', sessions: { b: [w('5', { full: 'Question entière' })] } }], NOW);
    expect(t.map((x: any) => [x.key, x.it.key, x.state, x.since, x.text])).toEqual([
      ['stall::partie:4', '', 'ask', 1, 'Question 4'], ['stall::a:1', 'a', 'ask', 3, 'Question 1'], ['stall:poste-b:b:5', 'b', 'ask', 5, 'Question entière']]);
    expect(stallTiles(null, [{ machine: 'x' }, null], NOW)).toEqual([]);
    expect(queueRank(t[0])).toBe(1);
    expect(keys(mosaicArrange(t.concat(mosaicTiles([ses('w', 'waiting', 1)], [], NOW)), ['stall'], 'kind'))).toHaveLength(3);
  });
  test('les choix : relancer, vive voix, abandonner ; un brouillon jamais envoyé ne se relance pas', () => {
    expect(waitChoices({}).map((c: any) => c[0])).toEqual(['remind', 'voice', 'dismiss']);
    expect(waitChoices({ pendingSend: true }).map((c: any) => c[0])).toEqual(['voice', 'dismiss']);
  });
});

describe('messages en partance (sayTiles) : en tête de la file', () => {
  const rp = (id: string, dueAt: number, o: Record<string, unknown> = {}) => ({ id, chatId: '19:x', to: 'Camille Exemple', text: 'Texte ' + id, at: dueAt - 600_000, dueAt, state: 'pending', ...o });
  test('une tuile par réponse en attente d’envoi, la plus proche du départ d’abord ; ni retenue, ni partie, ni refusée', () => {
    const t = sayTiles([ses('a', 'done', 1), ses('b', 'idle', 2)], {
      a: [rp('r1', 900_000), rp('r2', 500_000), rp('r3', 400_000, { state: 'held' }), rp('r4', 400_000, { state: 'sent' }), rp('r5', 400_000, { state: 'failed' })],
      b: [rp('r6', 700_000, { kind: 'out' })],
    }, NOW);
    expect(t.map((x: any) => [x.key, x.it.key, x.state, x.due, x.text])).toEqual([
      ['say:r2', 'a', 'waiting', 500_000, 'Texte r2'], ['say:r6', 'b', 'waiting', 700_000, 'Texte r6'], ['say:r1', 'a', 'waiting', 900_000, 'Texte r1']]);
    expect(t[1].r.kind).toBe('out');
  });
  test('ni session d’un autre poste, ni demande du lanceur, ni session sans identifiant ; une session listée deux fois ne compte qu’une fois', () => {
    const t = sayTiles([ses('loin', 'done', 1, { kind: 'peer', machine: 'poste-b' }), run('run:1', null, { sessionId: 'x' }), { kind: 'open', key: 'k' }, ses('a', 'done', 1), { kind: 'closed', key: 'c:a', sessionId: 'a' }],
      { loin: [rp('r1', 1)], x: [rp('r2', 1)], a: [rp('r3', 1)] }, NOW);
    expect(keys(t)).toEqual(['say:r3']);
    expect(sayTiles(null, null, NOW)).toEqual([]);
    expect(sayTiles([ses('a', 'done', 1)], undefined, NOW)).toEqual([]);
  });
  test('passent avant tout le reste dans la file ; se filtrent comme une sorte', () => {
    const say = sayTiles([ses('a', 'done', 1)], { a: [rp('r1', 900_000)] }, NOW);
    expect(queueRank(say[0])).toBe(-1);
    const all = say.concat(mosaicTiles([ses('w', 'waiting', 1), ses('a', 'done', 1)], [], NOW));
    expect(keys(mosaicArrange(all, [], 'urgent'))).toEqual(['say:r1', 'w', 'a']);
    expect(keys(mosaicArrange(all, ['say'], 'kind'))).toEqual(['say:r1']);
    expect(mosaicBrokenInfo({ kind: 'say', key: 'say:r1', state: 'waiting' }, 'x').kind).toBe('say');
  });
});
