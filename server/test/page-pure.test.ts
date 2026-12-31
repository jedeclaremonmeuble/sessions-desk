// Fonctions PURES d'app.js dont les tests étaient dans la suite PowerShell historique (absente de ce dépôt) : quota,
// attentes Teams, runs du lanceur, en-tête d'une demande, livraison refusée, analyse markdown. Extraites du fichier
// servi — la page n'est pas un module — et exécutées seules ; T rend le français (setup-page-globals.ts).
import { PAGE_TICKETS } from './page-tickets.ts';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { pageSource } from './page-source.ts';
import { DETACH_BRIEF_MAX } from '../src/handoff.ts';

const js = pageSource().replace(/\r\n/g, '\n');
function grab(name: string): string {
  const m = js.match(new RegExp('\\nfunction ' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n'));
  if (!m) throw new Error(name + ' introuvable dans la page');
  return m[0];
}
/** Une constante de la page, sur une ou plusieurs lignes, jusqu'au « ; » de fin de ligne. */
function grabConst(name: string): string {
  const m = js.match(new RegExp('\\nconst ' + name + ' = [\\s\\S]*?;\\n'));
  if (!m) throw new Error(name + ' introuvable dans la page');
  return m[0];
}
type Fn = (...a: any[]) => any;
function load(code: string, names: string[]): Record<string, Fn> {
  return new Function(PAGE_TICKETS + code + '\nreturn { ' + names.join(', ') + ' };')() as Record<string, Fn>;
}

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
// Vendredi 20 novembre 2026, 10:00 à Paris (UTC+1).
const NOW = Date.UTC(2026, 10, 20, 9, 0);

// ───── Quota des comptes Claude ─────
const quota = load(
  'let QUOTA = null; const data = null; const ui = () => (QUOTA ? { quota: QUOTA } : {});\n'
  + 'const setQuota = q => { QUOTA = q; };\n' + grabConst('qLevel') + grabConst('WEEK') + grab('quotaView'),
  ['quotaView', 'setQuota']);
const quotaView = quota.quotaView!;

describe('quotaView', () => {
  const base = { alias: 'perso', active: true, status: 'ok', measuredAt: NOW - MIN, weeklyResetsAt: NOW + 3.5 * DAY };

  test('semaine à mi-chemin : part écoulée, rythme, budget par jour et rythme récent', () => {
    const v = quotaView({ ...base, weeklyPct: 50, weeklyProjectedPct: 64 }, NOW);
    expect(v).toMatchObject({ alias: 'perso', active: true, ok: true, expired: false, stale: false, pct: 50, reset: NOW + 3.5 * DAY,
      elapsed: 50, pace: 0, level: 'busy', fullAt: null, fiveHour: null });
    expect(v.budgetPerDay).toBeCloseTo(50 / 3.5, 6);
    expect(v.recentPerDay).toBeCloseTo(4, 6);
    expect(v.age).toBe(MIN);
  });

  test('consommé plus vite qu’un rythme régulier : écart positif', () => {
    expect(quotaView({ ...base, weeklyPct: 70 }, NOW).pace).toBe(20);
  });

  test('projection sous le relevé : pas de rythme récent', () => {
    expect(quotaView({ ...base, weeklyPct: 50, weeklyProjectedPct: 40 }, NOW).recentPerDay).toBeUndefined();
  });

  test('seuils par défaut 75 / 90, ou ceux du poste (ui.quota)', () => {
    expect(quotaView({ ...base, weeklyPct: 80 }, NOW).level).toBe('ask');
    expect(quotaView({ ...base, weeklyPct: 95 }, NOW).level).toBe('waiting');
    quota.setQuota!({ warn: 40, alert: 60 });
    try { expect(quotaView({ ...base, weeklyPct: 50 }, NOW).level).toBe('ask'); } finally { quota.setQuota!(null); }
  });

  test('remise passée : le relevé ne vaut plus', () => {
    const v = quotaView({ ...base, weeklyPct: 50, weeklyResetsAt: NOW - 1, weeklyFullAt: NOW + DAY }, NOW);
    expect(v).toMatchObject({ expired: true, stale: true, level: 'idle', fullAt: null });
    expect(v.reset).toBeUndefined();
    expect(v.pace).toBeUndefined();
  });

  test('relevé de plus de 30 min, ou statut autre que ok : périmé', () => {
    expect(quotaView({ ...base, weeklyPct: 50, measuredAt: NOW - 31 * MIN }, NOW).stale).toBe(true);
    expect(quotaView({ ...base, weeklyPct: 50, measuredAt: NOW - 29 * MIN }, NOW).stale).toBe(false);
    expect(quotaView({ ...base, weeklyPct: 50, status: 'rejected' }, NOW).stale).toBe(true);
  });

  test('sans pourcentage : rien à montrer', () => {
    expect(quotaView({ ...base }, NOW)).toMatchObject({ ok: false, level: 'idle' });
  });

  test('plein avant la remise : signalé, même sous le seuil', () => {
    const v = quotaView({ ...base, weeklyPct: 50, weeklyFullAt: NOW + DAY }, NOW);
    expect(v).toMatchObject({ fullAt: NOW + DAY, level: 'ask' });
    expect(quotaView({ ...base, weeklyPct: 50, weeklyFullAt: NOW + 4 * DAY }, NOW).fullAt).toBeNull();   // après la remise
    expect(quotaView({ ...base, weeklyPct: 50, weeklyFullAt: NOW - 1 }, NOW).fullAt).toBeNull();          // déjà passé
  });

  test('limites par modèle et fenêtre de 5 h', () => {
    const v = quotaView({ ...base, weeklyPct: 50, fiveHourPct: 12, fiveHourResetsAt: NOW + HOUR,
      limits: [{ model: 'Fable', pct: 80, resetsAt: NOW + DAY }, { model: 'Sonnet', pct: 10, resetsAt: NOW - 1 }, { model: 'Haiku', pct: null }, { pct: 5 }] }, NOW);
    expect(v.models).toHaveLength(2);
    expect(v.models[0]).toMatchObject({ name: 'Fable', pct: 80, reset: NOW + DAY, level: 'ask' });
    expect(v.models[0].elapsed).toBeCloseTo(600 / 7, 6);
    expect(v.models[1]).toMatchObject({ name: 'Sonnet', reset: null, elapsed: 50, level: 'busy' });   // remise passée : repère global
    expect(v.fiveHour).toEqual({ pct: 12, reset: NOW + HOUR });
  });
});

// ───── Changer de compte Claude à distance ─────
describe('loginStep', () => {
  const { loginStep } = load(grab('loginStep'), ['loginStep']);
  test('lien et saisie du code seulement quand la commande attend le code', () => {
    expect(loginStep!({ state: 'code', url: 'https://claude.ai/x', email: 'alex@example.com' })).toMatchObject({ link: 'https://claude.ai/x', input: true, end: false });
    expect(loginStep!({ state: 'code', url: 'https://claude.ai/x', email: '' }).text).not.toContain('()');
    for (const s of ['starting', 'checking']) expect(loginStep!({ state: s, url: 'https://claude.ai/x' }), s).toMatchObject({ link: '', input: false, end: false });
  });
  test('fin : réussite, échec avec sa raison, ou abandon', () => {
    expect(loginStep!({ state: 'done' })).toMatchObject({ text: 'Connexion réussie.', end: true });
    expect(loginStep!({ state: 'failed', error: 'code refusé' })).toMatchObject({ text: 'Échec : code refusé', end: true });
    expect(loginStep!({ state: 'idle' }).end).toBe(true);
    expect(loginStep!(null).end).toBe(true);
  });
});

// ───── Changer de compte Claude ─────
describe('accountSwitch', () => {
  const { accountSwitch } = load(grab('accountSwitch'), ['accountSwitch']);
  const cur = { uuid: 'b-2', email: 'alex@example.com' };
  test('rien tant que le compte est le même, inconnu, ou vu pour la première fois', () => {
    expect(accountSwitch!('b-2', cur, NOW, NOW)).toBeNull();
    expect(accountSwitch!(null, cur, NOW, NOW)).toBeNull();            // premier état reçu : pas une bascule
    expect(accountSwitch!('a-1', null, NOW, NOW)).toBeNull();          // déconnecté ou illisible : on attend
  });
  test('compte changé : annoncé ; la relance n’est proposée qu’à la fenêtre qui l’a demandé il y a moins de 15 min', () => {
    expect(accountSwitch!('a-1', cur, 0, NOW)).toEqual({ email: 'alex@example.com', restart: false });   // bascule faite ailleurs (/login dans une session)
    expect(accountSwitch!('a-1', cur, NOW - 2 * MIN, NOW)).toEqual({ email: 'alex@example.com', restart: true });
    expect(accountSwitch!('a-1', cur, NOW - 16 * MIN, NOW)).toEqual({ email: 'alex@example.com', restart: false });
    expect(accountSwitch!('a-1', { uuid: 'c-3' }, NOW, NOW)).toEqual({ email: '', restart: true });
  });
  test('la page et le serveur admettent les mêmes adresses', async () => {
    const { ACCOUNT_EMAIL } = await import('../src/actions.ts');
    expect(grabConst('ACCOUNT_RX')).toContain(String(ACCOUNT_EMAIL));
  });
});

describe('quotaWithPeers', () => {
  const { quotaWithPeers } = load(grab('quotaWithPeers'), ['quotaWithPeers']);
  const ici = { uuid: 'u1', alias: 'autre@example.com', weeklyPct: 99, measuredAt: NOW - 5 * DAY, active: false };
  const marius = (o: Record<string, unknown>) => ({ name: 'poste-b', host: { quota: [{ uuid: 'u1', alias: 'autre@example.com', weeklyPct: 3, measuredAt: NOW - 2 * MIN, active: true, ...o }] } });
  test('un pair a mesuré le compte plus récemment : son relevé l’emporte, non connecté ici, avec le poste', () => {
    expect(quotaWithPeers!([ici], [marius({})])).toEqual([{ uuid: 'u1', alias: 'autre@example.com', weeklyPct: 3, measuredAt: NOW - 2 * MIN, active: false, from: 'poste-b' }]);
  });
  test('relevé du pair plus vieux, ou d’un autre compte : le relevé d’ici reste', () => {
    expect(quotaWithPeers!([ici], [marius({ measuredAt: NOW - 6 * DAY })])).toEqual([ici]);
    expect(quotaWithPeers!([ici], [marius({ uuid: 'u2' })])).toEqual([ici]);
  });
  test('le compte connecté ici n’est jamais remplacé ; un compte vu seulement ailleurs n’est pas ajouté', () => {
    const moi = { ...ici, active: true };
    expect(quotaWithPeers!([moi], [marius({})])).toEqual([moi]);
    expect(quotaWithPeers!([], [marius({})])).toEqual([]);
  });
  test('pair injoignable : son dernier relevé (`last`) sert ; le plus récent des pairs gagne', () => {
    const last = { name: 'poste-c', last: { at: NOW - HOUR, host: { quota: [{ uuid: 'u1', weeklyPct: 40, measuredAt: NOW - HOUR }] } } };
    expect(quotaWithPeers!([ici], [last])[0]).toMatchObject({ weeklyPct: 40, from: 'poste-c', alias: 'autre@example.com' });
    expect(quotaWithPeers!([ici], [last, marius({})])[0]).toMatchObject({ weeklyPct: 3, from: 'poste-b' });
  });
  test('sans pairs ni relevés : rien ne casse', () => {
    expect(quotaWithPeers!(null, null)).toEqual([]);
    expect(quotaWithPeers!([ici], [{ name: 'x' }, null])).toEqual([ici]);
  });
});

describe('signedIn, hostsOfAccount', () => {
  const { signedIn, hostsOfAccount } = load(grab('signedIn') + grab('hostsOfAccount'), ['signedIn', 'hostsOfAccount']);
  const ici = [{ uuid: 'u1', alias: 'a@example.com', active: true }, { uuid: 'u2', alias: 'b@example.com', active: false }];
  const b = { name: 'poste-b', ok: true, host: { quota: [{ uuid: 'u2', alias: 'b@example.com', active: true }, { uuid: 'u1', alias: 'a@example.com', active: false }] } };
  const c = { name: 'poste-c', ok: false, last: { at: NOW - HOUR, host: { quota: [{ uuid: 'u1', alias: 'a@example.com', active: true }] } } };
  test('ce poste d’abord, puis chaque pair : le compte connecté là-bas ; un pair qui ne répond plus donne la date de son dernier relevé', () => {
    expect(signedIn!(ici, [b, c], 'poste-a')).toEqual([
      { uuid: 'u1', alias: 'a@example.com', name: 'poste-a', self: true, at: 0 },
      { uuid: 'u2', alias: 'b@example.com', name: 'poste-b', self: false, at: 0 },
      { uuid: 'u1', alias: 'a@example.com', name: 'poste-c', self: false, at: NOW - HOUR }]);
  });
  test('les postes d’un compte : même uuid, sinon même adresse sans tenir compte de la casse', () => {
    const s = signedIn!(ici, [b, c], '');
    expect(hostsOfAccount!({ uuid: 'u1', alias: 'a@example.com' }, s).map((h: { name: string }) => h.name)).toEqual(['', 'poste-c']);
    expect(hostsOfAccount!({ alias: 'B@example.com' }, s).map((h: { name: string }) => h.name)).toEqual(['poste-b']);
    expect(hostsOfAccount!({ uuid: 'u9', alias: 'z@example.com' }, s)).toEqual([]);
  });
  test('sans quota ni pairs : rien ne casse', () => {
    expect(signedIn!(null, null, 'x')).toEqual([]);
    expect(signedIn!([null], [null, { name: 'p' }, { name: 'q', ok: true }], 'x')).toEqual([]);
    expect(hostsOfAccount!(null, null)).toEqual([]);
  });
});

describe('hostsLine', () => {
  const { hostsLine } = load('const leftFr = ms => Math.round(ms / 60000) + \' min\';\n' + grab('hostsLine'), ['hostsLine']);   // leftFr tient sur deux lignes : substitut
  test('les postes en direct d’abord, puis ceux qui ne répondent plus avec l’âge de leur dernier relevé', () => {
    const hs = [{ name: 'poste-c', at: NOW - 45 * MIN }, { name: '', self: true, at: 0 }, { name: 'poste-b', at: 0 }];
    expect(hostsLine!(hs, NOW)).toEqual({ text: 'ce poste, poste-b, poste-c (45 min)',
      tip: 'ce poste, poste-b, poste-c — au dernier relevé, il y a 45 min (ne répond plus)' });
  });
  test('aucun poste : rien', () => {
    expect(hostsLine!([], NOW).text).toBe('');
    expect(hostsLine!(undefined, NOW).text).toBe('');
  });
});

describe('devinette automatique de la classe', () => {
  const { guessDue } = load(grabConst('GUESS_MIN') + grab('guessDue'), ['guessDue']);
  test('part pour un texte assez long, pas encore lu', () => {
    expect(guessDue!('corrige le test de pagination', '', false)).toBe(true);
    expect(guessDue!('  corrige le test de pagination \n', 'autre texte', false)).toBe(true);
  });
  test('ne part pas deux fois pour le même texte, espaces de bord compris', () => {
    expect(guessDue!(' corrige le test de pagination ', 'corrige le test de pagination', false)).toBe(false);
  });
  test('ne part pas pour un texte vide ou trop court pour dire une tâche', () => {
    expect(guessDue!('', '', false)).toBe(false);
    expect(guessDue!('   ', '', false)).toBe(false);
    expect(guessDue!('go', '', false)).toBe(false);
    expect(guessDue!(undefined, '', false)).toBe(false);
  });
  test('ne passe jamais par-dessus un choix fait à la main', () => {
    expect(guessDue!('corrige le test de pagination', '', true)).toBe(false);
  });
});

describe('conseil de modèle', () => {
  const { quotaRoom, roomZone, accountRooms, hostRooms, modelLadder, modelAdvice, adviceHost, adviceText, roomChips } = load(
    'const LOCALE = "fr-FR";\n' + grabConst('WEEK') + grabConst('ROOM_DAY') + grabConst('ZONE_FR') + grabConst('roomTimes')
    + ['quotaRoom', 'roomZone', 'accountRooms', 'hostRooms', 'modelLadder', 'modelAdvice', 'adviceHost', 'adviceText', 'roomChips'].map(grab).join(''),
    ['quotaRoom', 'roomZone', 'accountRooms', 'hostRooms', 'modelLadder', 'modelAdvice', 'adviceHost', 'adviceText', 'roomChips']);
  const acc = (week: number, fable: number | null, inDays: number, o: Record<string, unknown> = {}) =>
    ({ alias: 'a@example.com', active: true, status: 'ok', weeklyPct: week, weeklyResetsAt: NOW + inDays * DAY, limits: fable === null ? [] : [{ model: 'Fable', pct: fable, resetsAt: NOW + inDays * DAY }], ...o });
  const LADDER = modelLadder!([{ match: 'opus', label: 'Opus', cost: 1 }, { match: 'sonnet', label: 'Sonnet', cost: 0.5 }, { match: 'haiku', label: 'Haiku', cost: 0.025 },
    { match: 'fable', label: 'Fable', cost: 2 }, { match: 'mythos', label: 'Mythos', cost: 2, offer: false }]);
  // Trois comptes : un entamé trop vite sur Fable, un presque intact à 4 jours de sa remise, un bridé par sa semaine.
  const here = accountRooms!(acc(18, 33, 6), NOW), wide = accountRooms!(acc(6, 6, 4), NOW), mid = accountRooms!(acc(25, 8, 4), NOW);
  const pick = (cls: string, rooms: unknown) => { const a = modelAdvice!(cls, rooms, LADDER); return a && [a.match, a.why]; };

  test('marge : ce qui reste par jour jusqu’à la remise, rapporté au rythme régulier', () => {
    expect(quotaRoom!(0, NOW + 7 * DAY, NOW)).toBeCloseTo(1, 6);
    expect(quotaRoom!(50, NOW + 3.5 * DAY, NOW)).toBeCloseTo(1, 6);
    expect(quotaRoom!(6, NOW + 4 * DAY, NOW)).toBeCloseTo(1.645, 3);
    expect(quotaRoom!(100, NOW + DAY, NOW)).toBe(0);
    expect(quotaRoom!(90, NOW + HOUR, NOW)).toBeCloseTo(1.4, 6);          // moins d'une demi-journée : comptée pour une demi-journée
    for (const [pct, reset] of [[null, NOW + DAY], [50, null], [50, NOW - 1], ['50', NOW + DAY]]) expect(quotaRoom!(pct, reset, NOW)).toBeNull();
  });
  test('zones : large, normale, tendue, fermée — fermée aussi au seuil d’alerte', () => {
    expect([1.5, 1.49, 0.8, 0.79, 0.4, 0.39].map((r) => roomZone!(r, 10))).toEqual(['wide', 'normal', 'normal', 'tight', 'tight', 'closed']);
    expect(roomZone!(2, 90)).toBe('closed');
    expect(roomZone!(2, 85, 80)).toBe('closed');                          // seuil du poste (ui.quota.alert)
    expect(roomZone!(null, 10)).toBe('');
  });
  test('marges d’un compte : la semaine borne chaque limite de modèle', () => {
    expect(here).toMatchObject({ week: { name: '', zone: 'normal' }, models: [{ name: 'Fable', zone: 'tight' }], five: false });
    expect(wide!.models[0]).toMatchObject({ zone: 'wide' });
    expect(mid!.models[0]!.r).toBeCloseTo(mid!.week.r, 6);                // Fable à 8 %, mais la semaine à 25 % : normale
    expect(mid!.models[0]!.zone).toBe('normal');
    expect(accountRooms!(acc(95, 10, 3), NOW)!.models[0]!.zone).toBe('closed');
    expect(accountRooms!(acc(10, null, 3, { fiveHourPct: 95, fiveHourResetsAt: NOW + HOUR }), NOW)!.five).toBe(true);
    expect(accountRooms!(acc(10, null, 3, { fiveHourPct: 95, fiveHourResetsAt: NOW - 1 }), NOW)!.five).toBe(false);
    for (const q of [null, 'x', {}, acc(10, 5, -1), { weeklyPct: null, weeklyResetsAt: NOW + DAY }]) expect(accountRooms!(q, NOW)).toBeNull();
  });
  test('marges du poste : le compte connecté, le plus contraint s’il y en a plusieurs', () => {
    expect(hostRooms!([acc(80, null, 3, { active: false }), acc(10, null, 3)], NOW).week.pct).toBe(10);
    expect(hostRooms!([acc(10, null, 3), acc(60, null, 3)], NOW).week.pct).toBe(60);
    for (const qs of [null, [], [null], [acc(10, null, -1)]]) expect(hostRooms!(qs, NOW)).toBeNull();
  });
  test('échelle : les modèles proposés, du moins cher au plus cher', () => {
    expect(LADDER.map((e: { match: string }) => e.match)).toEqual(['haiku', 'sonnet', 'opus', 'fable']);
    expect(modelLadder!(null)).toEqual([]);
  });
  test('normale : le modèle souhaité de chaque classe', () => {
    expect(['hard', 'usual', 'light'].map((c) => pick(c, mid))).toEqual([['fable', 'want'], ['opus', 'want'], ['sonnet', 'want']]);
  });
  test('large : un cran au-dessus, sauf en haut de l’échelle', () => {
    expect(['hard', 'usual', 'light'].map((c) => pick(c, wide))).toEqual([['fable', 'want'], ['fable', 'wide'], ['opus', 'wide']]);
  });
  test('tendue sur le modèle le plus cher : gardé pour la tâche difficile, les autres ne bougent pas', () => {
    expect(['hard', 'usual', 'light'].map((c) => pick(c, here))).toEqual([['fable', 'kept'], ['opus', 'want'], ['sonnet', 'want']]);
  });
  test('semaine tendue : le plancher, sauf la tâche difficile', () => {
    const tight = accountRooms!(acc(70, null, 3.5), NOW);
    expect(tight!.week.zone).toBe('tight');
    expect(['hard', 'usual', 'light'].map((c) => pick(c, tight))).toEqual([['fable', 'kept'], ['sonnet', 'tight'], ['haiku', 'tight']]);
  });
  test('fermée : le premier modèle du dessous encore ouvert, ou aucun', () => {
    expect(pick('hard', accountRooms!(acc(20, 92, 5), NOW))).toEqual(['opus', 'closed']);
    expect(modelAdvice!('hard', accountRooms!(acc(95, 10, 3), NOW), LADDER)).toMatchObject({ match: null, why: 'none', zone: 'closed' });
  });
  test('fenêtre de 5 heures au seuil : un cran en dessous', () => {
    expect(pick('usual', accountRooms!(acc(25, 8, 4, { fiveHourPct: 93 }), NOW))).toEqual(['sonnet', 'five']);
    expect(pick('light', accountRooms!(acc(70, null, 3.5, { fiveHourPct: 93 }), NOW))).toEqual(['haiku', 'tight']);   // déjà en bas
  });
  test('échelle courte ou relevé absent', () => {
    const three = modelLadder!([{ match: 'opus', label: 'Opus', cost: 1 }, { match: 'sonnet', label: 'Sonnet', cost: 0.5 }, { match: 'haiku', label: 'Haiku', cost: 0.025 }]);
    expect(['hard', 'usual', 'light'].map((c) => modelAdvice!(c, mid, three).match)).toEqual(['opus', 'sonnet', 'haiku']);
    expect(modelAdvice!('hard', null, LADDER)).toBeNull();
    expect(modelAdvice!('hard', mid, [])).toBeNull();
  });
  test('poste conseillé : la plus grande marge sur le modèle souhaité ; jamais un poste sans relevé', () => {
    const rows = [{ host: '', rooms: here }, { host: 'portable', rooms: wide }, { host: 'maison', rooms: mid }, { host: 'muet', rooms: null }];
    expect(adviceHost!('hard', rows, LADDER)).toMatchObject({ host: 'portable', advice: { match: 'fable' } });
    expect(adviceHost!('usual', rows, LADDER)).toMatchObject({ host: 'portable', advice: { match: 'fable', why: 'wide' } });
    expect(adviceHost!('hard', [{ host: '', rooms: mid }, { host: 'maison', rooms: mid }], LADDER)!.host).toBe('');   // égalité : ce poste-ci
    expect(adviceHost!('hard', [{ host: '', rooms: accountRooms!(acc(95, 10, 3), NOW) }, { host: 'maison', rooms: here }], LADDER)!.host).toBe('maison');
    for (const r of [null, [], [null], [{ host: 'muet', rooms: null }]]) expect(adviceHost!('hard', r, LADDER)).toBeNull();
  });
  test('la phrase du conseil et les pastilles', () => {
    expect(adviceText!(modelAdvice!('hard', here, LADDER))).toBe('Fable — marge Fable tendue (×0,8 le rythme régulier) : gardé pour une tâche difficile, à réserver à celles-là');
    expect(adviceText!(modelAdvice!('usual', wide, LADDER))).toBe('Fable — marge de la semaine large (×1,6 le rythme régulier) : un cran au-dessus : ce qui reste serait perdu à la remise');
    expect(adviceText!(modelAdvice!('hard', accountRooms!(acc(95, 10, 3), NOW), LADDER))).toMatch(/^marge Fable fermée .* : aucun modèle ouvert sur ce compte/);
    expect(roomChips!(here).map((c: { text: string; level: string }) => [c.text, c.level])).toEqual([['marge Fable tendue', 'pending']]);
    expect(roomChips!(wide)[0]).toMatchObject({ text: 'marge Fable large', level: 'ok' });
    expect(roomChips!(accountRooms!(acc(25, null, 4), NOW))).toMatchObject([{ text: 'marge normale', level: '' }]);
    expect(roomChips!(accountRooms!(acc(95, null, 3), NOW))[0]).toMatchObject({ text: 'marge fermée', level: 'ko' });
    expect(roomChips!(null)).toEqual([]);
  });
});

describe('quotaPlan', () => {
  const { quotaPlan } = load(grabConst('WEEK') + grab('quotaPlan'), ['quotaPlan']);
  const acc = (alias: string, pct: number, inDays: number, o: Record<string, unknown> = {}) =>
    ({ alias, status: 'ok', weeklyPct: pct, weeklyResetsAt: NOW + inDays * DAY, measuredAt: NOW - 2 * HOUR, ...o });
  test('un seul compte, ou aucun relevé : rien', () => {
    expect(quotaPlan!([acc('a@example.com', 10, 2)], NOW)).toBeNull();
    expect(quotaPlan!([acc('a@example.com', 10, 2), { alias: 'b', status: 'erreur' }], NOW)).toBeNull();
    expect(quotaPlan!(null, NOW)).toBeNull();
  });
  test('aucun compte en usage : marge additionnée, pas de rythme, ni coupure ni perte ; d’abord celui dont la remise vient le plus tôt', () => {
    const p = quotaPlan!([acc('b@example.com', 80, 4), acc('a@example.com', 40, 2)], NOW);
    expect(p).toMatchObject({ accounts: 2, rate: 0, margin: 35, block: null, losses: [], first: 'a@example.com', model: null, unmeasured: ['b@example.com', 'a@example.com'] });
  });
  test('au rythme d’un compte relevé à l’instant, tout s’épuise avant les remises : la coupure dit quand et jusqu’à quand', () => {
    const p = quotaPlan!([acc('a@example.com', 60, 5, { measuredAt: NOW - 5 * MIN }), acc('b@example.com', 80, 4)], NOW);
    expect(p!.rate).toBe(30);                                                   // 60 % en 2 jours depuis le début de sa semaine
    expect(p!.block).toEqual({ from: NOW + 2 * DAY, to: NOW + 4 * DAY });
    expect(p!.unmeasured).toEqual(['b@example.com']);
  });
  test('rythme : la moyenne de la semaine, pas la projection ; moins d’un jour écoulé compte pour un jour', () => {
    expect(quotaPlan!([acc('a@example.com', 20, 5, { measuredAt: NOW }), acc('b@example.com', 50, 3)], NOW)!.rate).toBe(10);
    expect(quotaPlan!([acc('a@example.com', 30, 6.5, { measuredAt: NOW, weeklyProjectedPct: 1130 }), acc('b@example.com', 50, 3)], NOW)!.rate).toBe(30);
  });
  test('rythme faible : ce que chaque compte garde à sa remise est perdu', () => {
    const p = quotaPlan!([acc('a@example.com', 10, 2, { measuredAt: NOW }), acc('b@example.com', 50, 5)], NOW);
    expect(p!.block).toBeNull();
    expect(p!.losses).toEqual([{ alias: 'a@example.com', at: NOW + 2 * DAY, lost: 86 }, { alias: 'b@example.com', at: NOW + 5 * DAY, lost: 44 }]);
  });
  test('une limite propre à un modèle peut couper avant la semaine : elle l’emporte et se nomme', () => {
    const p = quotaPlan!([acc('a@example.com', 40, 2, { measuredAt: NOW, limits: [{ model: 'Fable', pct: 95, resetsAt: NOW + 2 * DAY }] }), acc('b@example.com', 90, 4)], NOW);
    expect(p).toMatchObject({ model: 'Fable', block: { from: NOW + 1.875 * DAY, to: NOW + 2 * DAY }, margin: 5 / 2 + 10 / 4 });
  });
  test('remise passée depuis le relevé : compte plein, prochaine remise une semaine plus tard', () => {
    const p = quotaPlan!([acc('a@example.com', 99, -1), acc('b@example.com', 50, 3)], NOW);
    expect(p!.margin).toBeCloseTo(100 / 6 + 50 / 3);
    expect(p!.first).toBe('b@example.com');
  });
});

describe('planChip', () => {
  const { planChip } = load('const atFr = ms => "@" + ms; const DAY = 864e5;\n' + grab('planChip'), ['planChip']);
  const base = { accounts: 2, rate: 20, margin: 54.4, model: null, block: null, losses: [], first: null, until: NOW + 7 * DAY, unmeasured: [] };
  test('sans coupure : la marge, sans alerte', () => {
    expect(planChip!(base, NOW)).toMatchObject({ b: '∑', text: 'marge 54 %/j', level: '' });
    expect(planChip!(base, NOW).tip).toContain('aucune coupure');
  });
  test('coupure : sa date, en rouge à moins d’un jour, en orange au-delà ; le modèle dans l’infobulle', () => {
    const near = planChip!({ ...base, model: 'Fable', block: { from: NOW + 5 * HOUR, to: NOW + DAY } }, NOW);
    expect(near).toMatchObject({ b: '⛔', text: 'à court @' + (NOW + 5 * HOUR), level: 'waiting' });
    expect(near.tip).toContain('modèle Fable');
    expect(planChip!({ ...base, block: { from: NOW + 2 * DAY, to: null } }, NOW).level).toBe('ask');
  });
});

// ───── Suggestion de bascule, compte attendu par dossier ─────
// ───── Nom court et couleur d'un compte, consommation par compte ─────
describe('accountLook', () => {
  const { accountLook } = load(grab('accountLook'), ['accountLook']);
  const list = [{ account: 'alex@example.com', name: 'pro', color: '#2563eb' }, { account: 'sam@example.com', name: '', color: '#abc' }];
  test('nom et couleur réglés, casse de l’adresse ignorée', () => {
    expect(accountLook!('Alex@Example.com', list)).toEqual({ name: 'pro', color: '#2563eb' });
  });
  test('sans nom : le début de l’adresse ; sans réglage : ni nom choisi ni couleur', () => {
    expect(accountLook!('sam@example.com', list)).toEqual({ name: 'sam', color: '#abc' });
    expect(accountLook!('kim@example.com', list)).toEqual({ name: 'kim', color: '' });
    expect(accountLook!('a1b2c3d4', undefined)).toEqual({ name: 'a1b2c3d4', color: '' });
    expect(accountLook!(null, list)).toEqual({ name: '', color: '' });
  });
});

describe('useView', () => {
  const { useView } = load(grab('useView'), ['useView']);
  const s = (o: Record<string, unknown>) => ({ sid: '11111111-1111-4111-8111-111111111111', weight: 10, share: 0.5, out: 1200, models: ['claude-opus-4'], title: null, cwd: null, ...o });
  test('compte nommé par ui.accounts ; part au dixième ; titre, sinon dossier et début de l’identifiant', () => {
    const v = useView!({ accounts: [{ org: 'o', email: 'Alex@example.com', from: 1, to: 2, weight: 100, out: 5000, count: 2,
      sessions: [s({ title: 'Refonte du panier', share: 0.6667 }), s({ cwd: 'C:\\code\\appli\\', share: 0.3333 })] }] }, [{ account: 'alex@example.com', name: 'pro', color: '#2563eb' }]);
    expect(v).toEqual([{ name: 'pro', email: 'Alex@example.com', color: '#2563eb', from: 1, to: 2, count: 2, out: 5000, rest: 0, rows: [
      { sid: '11111111-1111-4111-8111-111111111111', label: 'Refonte du panier', pct: 66.7, out: 1200, models: ['claude-opus-4'] },
      { sid: '11111111-1111-4111-8111-111111111111', label: 'appli · 11111111', pct: 33.3, out: 1200, models: ['claude-opus-4'] }] }]);
  });
  test('compte non identifié : ni nom ni couleur ; sessions non listées : leur part', () => {
    const v = useView!({ accounts: [{ org: '', email: null, from: 1, to: 2, weight: 100, out: 1, count: 5, sessions: [s({ share: 0.4 }), s({ share: 0.35 })] }] }, undefined);
    expect(v[0]).toMatchObject({ name: '', email: '', color: '', count: 5, rest: 25 });
    expect(v[0].rows[0].label).toBe('11111111');
  });
  test('réponse vide ou absente : rien', () => {
    expect(useView!(null, [])).toEqual([]);
    expect(useView!({ accounts: [] }, [])).toEqual([]);
  });
});

describe('switchHint', () => {
  const { switchHint } = load(grab('switchHint'), ['switchHint']);
  const v = (o: Record<string, unknown>) => ({ alias: 'moi@example.com', active: false, ok: true, expired: false, pct: 10, level: 'busy', models: [], age: 3 * HOUR, ...o });
  const tight = v({ active: true, pct: 85, level: 'ask' });
  test('compte connecté sans alerte, ou sans autre compte : rien', () => {
    expect(switchHint!([v({ active: true, pct: 50 }), v({ alias: 'autre@example.com' })])).toBeNull();
    expect(switchHint!([tight])).toBeNull();
    expect(switchHint!([])).toBeNull();
    expect(switchHint!([v({ alias: 'autre@example.com' })])).toBeNull();        // compte connecté inconnu
  });
  test('en alerte, un autre compte a de la marge : proposé, avec l’âge de son relevé', () => {
    expect(switchHint!([tight, v({ alias: 'autre@example.com', pct: 12 })])).toEqual({ to: 'autre@example.com', pct: 12, expired: false, age: 3 * HOUR });
  });
  test('un modèle presque épuisé suffit, même si la semaine va bien', () => {
    const act = v({ active: true, pct: 40, models: [{ name: 'Opus', pct: 97, level: 'waiting' }] });
    expect(switchHint!([act, v({ alias: 'autre@example.com', pct: 5 })])).toMatchObject({ to: 'autre@example.com' });
  });
  test('l’autre compte est écarté : pas 20 points de mieux, lui-même en alerte, un de ses modèles en alerte, sans adresse', () => {
    expect(switchHint!([tight, v({ alias: 'autre@example.com', pct: 70 })])).toBeNull();
    expect(switchHint!([v({ active: true, pct: 99, level: 'waiting' }), v({ alias: 'autre@example.com', pct: 78, level: 'ask' })])).toBeNull();
    expect(switchHint!([tight, v({ alias: 'autre@example.com', pct: 12, models: [{ name: 'Opus', pct: 90, level: 'ask' }] })])).toBeNull();
    expect(switchHint!([tight, v({ alias: 'a1b2c3d4', pct: 12 })])).toBeNull();
    expect(switchHint!([tight, v({ alias: 'autre@example.com', ok: false, pct: null })])).toBeNull();
  });
  test('remise passée depuis le relevé : compté comme vide, donc préféré', () => {
    const h = switchHint!([tight, v({ alias: 'bas@example.com', pct: 8 }), v({ alias: 'remis@example.com', pct: 96, level: 'idle', expired: true })]);
    expect(h).toMatchObject({ to: 'remis@example.com', pct: 96, expired: true });
  });
  test('le relevé du compte connecté d’avant la remise ne déclenche rien', () => {
    expect(switchHint!([v({ active: true, pct: 99, level: 'idle', expired: true }), v({ alias: 'autre@example.com' })])).toBeNull();
  });
});

describe('accountMismatch', () => {
  const { accountMismatch } = load(grab('accountMismatch'), ['accountMismatch']);
  test('aucune règle, ou le bon compte (casse ignorée) : rien', () => {
    expect(accountMismatch!('', 'moi@example.com')).toBe('');
    expect(accountMismatch!(undefined, null)).toBe('');
    expect(accountMismatch!('Moi@Example.com', 'moi@example.com')).toBe('');
  });
  test('un autre compte, ou aucun compte connu : l’avertissement nomme les deux', () => {
    expect(accountMismatch!('pro@example.com', 'moi@example.com')).toBe('⚠ Ce dossier attend le compte pro@example.com ; le compte connecté est moi@example.com.');
    expect(accountMismatch!('pro@example.com', '')).toContain('aucun compte connecté n’est connu');
  });
});

// ───── Compte d'une session, relance à la fin du tour ─────
describe('accountTag', () => {
  const { accountTag } = load(grab('accountTag'), ['accountTag']);
  test('rien à dire : pas d’étiquette', () => { expect(accountTag!(false, null)).toBeNull(); });
  test('restée sur l’ancien compte : étiquette rouge', () => {
    expect(accountTag!(true, null)).toMatchObject({ text: 'ancien compte', bad: true });
  });
  test('relance demandée : elle l’emporte, et dit ce qu’elle attend', () => {
    const g = accountTag!(true, { at: NOW, why: 'au travail' });
    expect(g).toMatchObject({ text: '↻ relance en fin de tour', bad: false });
    expect(g.tip).toContain('elle passera sur le compte connecté');
    expect(g.tip).toContain('En attente : au travail');
    expect(accountTag!(false, { at: NOW }).tip).not.toContain('compte');
  });
});

describe('reachTag', () => {
  const { reachTag } = load(grab('reachTag'), ['reachTag']);
  test('rien à dire : pas d’étiquette', () => { expect(reachTag!(null, null, '')).toBeNull(); expect(reachTag!([], null, '')).toBeNull(); });
  test('deux process pour la même session : étiquette rouge qui nomme l’autre pid', () => {
    const g = reachTag!([200], null, '');
    expect(g).toMatchObject({ text: '2 process', bad: true });
    expect(g.tip).toContain('autre pid : 200');
  });
  test('envois refusés en boucle : ils l’emportent, et le doublon reste dit', () => {
    const g = reachTag!([200], { n: 517, since: NOW }, '15:19');
    expect(g).toMatchObject({ text: 'console injoignable', bad: true });
    expect(g.tip).toContain('517 envois de suite refusés depuis 15:19');
    expect(g.tip).toContain('autre pid : 200');
    expect(reachTag!(null, { n: 3, since: NOW }, '').tip).not.toContain('pid');
  });
});

describe('laterPlan', () => {
  const { laterPlan } = load(grab('laterPlan'), ['laterPlan']);
  const it = (o: Record<string, unknown>) => ({ kind: 'open', sessionId: 's-' + o.key, status: 'busy', ...o });
  const items = [it({ key: 'a' }), it({ key: 'b', status: 'idle' }), it({ key: 'c', status: 'waiting' }), it({ key: 'd', status: 'shell' }),
    it({ key: 'e', headless: true }), it({ key: 'f', kind: 'peer' }), it({ key: 'g', kind: 'closed' }), it({ key: 'h', sessionId: '' })];
  test('les sessions d’ici, avec terminal, qui ne sont pas inactives', () => {
    expect(laterPlan!(items, null).map((x: { key: string }) => x.key)).toEqual(['a', 'c', 'd']);
  });
  test('une session déjà demandée n’est pas reproposée', () => {
    expect(laterPlan!(items, { 's-a': { at: NOW } }).map((x: { key: string }) => x.key)).toEqual(['c', 'd']);
  });
});

describe('quotaStopped', () => {
  const { quotaStopped } = load(grab('quotaStopped'), ['quotaStopped']);
  const it = (o: Record<string, unknown>) => ({ kind: 'open', sessionId: 's-' + o.key, status: 'waiting', apiError: 'rate_limit', ...o });
  test('arrêtées par la limite, au repos ou sur son dialogue ; ni une autre erreur, ni une session au travail, ni un automate', () => {
    const items = [it({ key: 'a' }), it({ key: 'b', status: 'idle' }), it({ key: 'c', status: 'busy' }), it({ key: 'd', apiError: 'server_error' }), it({ key: 'e', apiError: undefined }),
      it({ key: 'f', headless: true }), it({ key: 'g', kind: 'peer' }), it({ key: 'h', sessionId: '' })];
    expect(quotaStopped!(items).map((x: { key: string }) => x.key)).toEqual(['a', 'b']);
  });
});

describe('reloadPlan', () => {
  const { reloadPlan } = load(grab('reloadPlan'), ['reloadPlan']);
  const it = (o: Record<string, unknown>) => ({ kind: 'open', status: 'idle', ...o });
  const keys = (l: { key: string }[]) => l.map((x) => x.key);
  const p = reloadPlan!([it({ key: 'a' }), it({ key: 'b', status: 'busy' }), it({ key: 'c', status: 'waiting' }), it({ key: 'd', status: 'shell' }),
    it({ key: 'e', headless: true }), it({ key: 'f', kind: 'peer' }), it({ key: 'g', kind: 'closed' }), it({ key: 'h', kind: 'peer', status: 'busy' })]);
  test('inactives (ou en attente d’une commande de fond) tout de suite, d’ici et des autres postes', () => { expect(keys(p.now)).toEqual(['a', 'd', 'f']); });
  test('au travail : en file, pour la fin du tour', () => { expect(keys(p.queued)).toEqual(['b', 'h']); });
  test('bloquée sur une question : annoncée, pas touchée ; ni automate ni session fermée', () => {
    expect(p.skip.map((s: { it: { key: string }; why: string }) => [s.it.key, s.why])).toEqual([['c', 'bloquée sur une question']]);
  });
});

// ───── Attentes Teams ─────
const teams = load(grab('teamsWaitLine') + grab('teamsHeld') + grab('draftOwed') + grab('schedHeld') + grab('laterHeld') + grab('laterUntil') + grab('waitSeenLine') + grab('replyHandled') + grab('lastPromptAt') + grab('inboundAnswered'), ['teamsWaitLine', 'teamsHeld', 'draftOwed', 'schedHeld', 'laterHeld', 'laterUntil', 'waitSeenLine', 'replyHandled', 'lastPromptAt', 'inboundAnswered']);
const replyHandled = teams.replyHandled!, lastPromptAt = teams.lastPromptAt!, inboundAnswered = teams.inboundAnswered!;
const laterHeld = teams.laterHeld!, laterUntil = teams.laterUntil!;
const schedHeld = teams.schedHeld!;
const teamsWaitLine = teams.teamsWaitLine!, teamsHeld = teams.teamsHeld!, draftOwed = teams.draftOwed!, waitSeenLine = teams.waitSeenLine!;

describe('replyHandled', () => {
  const sent = { at: 2000, state: 'sent', chatId: 'c1' }, pending = { at: 2000, state: 'pending', chatId: 'c1' };
  test('tour fini sur une réponse partie seule : plus rien à relire', () => {
    expect(replyHandled('done', [sent], [], 1000)).toBe('idle');
  });
  test('réponse encore en attente de son heure : « part seule », hors de « À traiter »', () => {
    expect(replyHandled('done', [sent, pending], [], 1000)).toBe('leaving');
  });
  test('retenue ou refusée : reste à relire', () => {
    expect(replyHandled('done', [sent, { at: 2000, state: 'held' }], [], 1000)).toBeNull();
    expect(replyHandled('done', [{ at: 2000, state: 'failed' }], [], 1000)).toBeNull();
  });
  test('réponse d’un tour plus ancien que le dernier prompt : ne compte pas', () => {
    expect(replyHandled('done', [sent], [], 3000)).toBeNull();
  });
  test('ni réponse, ni état « à relire », ou une attente Teams en cours : rien ne change', () => {
    expect(replyHandled('done', [], [], 0)).toBeNull();
    for (const s of ['ask', 'waiting', 'busy', 'idle', 'closed']) expect(replyHandled(s, [sent], [], 0)).toBeNull();
    expect(replyHandled('done', [sent], [{ status: 'open' }], 0)).toBeNull();
    expect(replyHandled('done', [sent], [{ status: 'replied' }], 0)).toBeNull();
    expect(replyHandled('done', [sent], [{ status: 'closed' }], 0)).toBe('idle');
  });
});

describe('lastPromptAt', () => {
  test('le plus récent, en ms ou en date ISO ; 0 sans date', () => {
    expect(lastPromptAt([{ at: 5 }, { at: 9 }, { at: null }])).toBe(9);
    expect(lastPromptAt([{ at: '2026-01-02T00:00:00Z' }])).toBe(Date.parse('2026-01-02T00:00:00Z'));
    expect(lastPromptAt(undefined)).toBe(0);
    expect(lastPromptAt([{ at: 'n/a' }])).toBe(0);
  });
});

describe('inboundAnswered', () => {
  test('une réponse en attente ou partie dans le chat de la demande retire le bouton d’envoi', () => {
    const inb = { chatId: 'c1' };
    expect(inboundAnswered(inb, [{ chatId: 'c1', state: 'sent' }])).toBe(true);
    expect(inboundAnswered(inb, [{ chatId: 'c1', state: 'pending' }])).toBe(true);
    expect(inboundAnswered(inb, [{ chatId: 'c1', state: 'held' }])).toBe(false);
    expect(inboundAnswered(inb, [{ chatId: 'c2', state: 'sent' }])).toBe(false);
    expect(inboundAnswered(null, [{ chatId: 'c1', state: 'sent' }])).toBe(false);
  });
});

describe('waitSeenLine', () => {
  const seen = (...n: [string, number][]) => n.map(([name, at]) => ({ name, at }));
  test('lecture inconnue ou attente répondue : rien ; liste vide : vue par personne', () => {
    expect(waitSeenLine({ status: 'open' }, NOW)).toBe('');
    expect(waitSeenLine({ status: 'replied', seen: seen(['Camille Martin', NOW - 5 * MIN]) }, NOW)).toBe('');
    expect(waitSeenLine({ status: 'open', seen: [] }, NOW)).toBe('👁 vue par personne');
    expect(waitSeenLine({ status: 'open', seen: [{ name: 'Camille Martin', at: NOW - 48 * MIN, reaction: '👍' }] }, NOW)).toBe('👁 vue par Camille Martin (👍 09:12)');   // Teams : la réaction
  });
  test('qui et quand, le jour dit quand ce n’est pas aujourd’hui, trois noms au plus', () => {
    expect(waitSeenLine({ status: 'open', seen: seen(['Camille Martin', NOW - 48 * MIN]) }, NOW)).toBe('👁 vue par Camille Martin (09:12)');
    expect(waitSeenLine({ status: 'open', seen: seen(['Camille Martin', NOW - 20 * HOUR], ['Dominique Petit', NOW - MIN]) }, NOW)).toBe('👁 vue par Camille Martin (jeu. 14:00), Dominique Petit (09:59)');
    const many = seen(['A', NOW - 4 * MIN], ['B', NOW - 3 * MIN], ['C', NOW - 2 * MIN], ['D', NOW - MIN]);
    expect(waitSeenLine({ status: 'open', seen: many }, NOW)).toBe('👁 vue par A (09:56), B (09:57), C (09:58) et 1 autre');
    expect(waitSeenLine({ status: 'open', seen: [...many, { name: 'E', at: NOW }] }, NOW)).toBe('👁 vue par A (09:56), B (09:57), C (09:58) et 2 autres');
  });
});

describe('schedHeld — « reprendront seules »', () => {
  const wake = [{ id: 'w', kind: 'wakeup', at: 1 }], agent = [{ id: 'a', kind: 'agent', at: null }];
  test('tour fini (à relire ou inactive) avec une suite programmée ou un sous-agent au travail : oui', () => {
    for (const state of ['done', 'idle']) for (const s of [wake, agent]) expect(schedHeld(state, s, false), state).toBe(true);
  });
  test('rien de programmé : non', () => {
    expect(schedHeld('idle', [], false)).toBe(false);
    expect(schedHeld('idle', null, false)).toBe(false);
  });
  test('sa réponse est encore attendue : elle reste en tête des inactives', () => {
    expect(schedHeld('idle', wake, true)).toBe(false);
  });
  test('les autres états gardent leur groupe : question, travail, attente Teams, brouillon, fermée', () => {
    for (const state of ['ask', 'waiting', 'busy', 'shell', 'teams', 'draft', 'closed', 'auto']) expect(schedHeld(state, wake, false), state).toBe(false);
  });
});

describe('laterHeld, laterUntil — « remises à plus tard »', () => {
  test('au repos et remise à une heure à venir : oui, quel que soit son groupe du repos', () => {
    for (const state of ['ask', 'done', 'idle', 'teams', 'sched', 'blocked']) expect(laterHeld(state, NOW + MIN, NOW), state).toBe(true);
  });
  test('heure passée, pas de remise, ou session qui a repris : non', () => {
    expect(laterHeld('idle', NOW, NOW)).toBe(false);
    expect(laterHeld('idle', null, NOW)).toBe(false);
    for (const state of ['busy', 'waiting', 'shell', 'closed', 'auto']) expect(laterHeld(state, NOW + MIN, NOW), state).toBe(false);
  });
  test('heure de retour : dans 1 h, dans 3 h, demain 9 h', () => {
    expect(laterUntil('1h', NOW)).toBe(NOW + HOUR);
    expect(laterUntil('3h', NOW)).toBe(NOW + 3 * HOUR);
    const d = new Date(laterUntil('day', NOW)), t = new Date(NOW);
    expect([d.getHours(), d.getMinutes()]).toEqual([9, 0]);
    expect(d.getDate()).toBe(new Date(t.getFullYear(), t.getMonth(), t.getDate() + 1).getDate());
  });
});

describe('teamsWaitLine', () => {
  const open = { status: 'open', chatLabel: 'Alex', sentAt: NOW - 90 * MIN };

  test('réponse reçue : qui, depuis quand, transmise ou non', () => {
    const r = { status: 'replied', chatLabel: 'Alex', replyFrom: 'Alex Martin', repliedAt: NOW - 5 * MIN };
    expect(teamsWaitLine(r, NOW, true)).toBe('💬 Alex Martin a répondu il y a 5 min · transmission en cours');
    expect(teamsWaitLine({ ...r, lastError: 'session occupée' }, NOW, true)).toBe('💬 Alex Martin a répondu il y a 5 min · pas encore transmise (session occupée)');
    expect(teamsWaitLine({ ...r, replyFrom: null }, NOW, true)).toBe('💬 Alex a répondu il y a 5 min · transmission en cours');
  });

  test('attente ouverte : durée en minutes, heures puis jours, depuis le premier envoi', () => {
    expect(teamsWaitLine({ ...open, sentAt: NOW - 59 * MIN }, NOW, true)).toBe('⏳ attend Alex depuis 59 min');
    expect(teamsWaitLine(open, NOW, true)).toBe('⏳ attend Alex depuis 1 h');
    expect(teamsWaitLine({ ...open, sentAt: NOW - 3 * DAY }, NOW, true)).toBe('⏳ attend Alex depuis 3 j');
    expect(teamsWaitLine({ ...open, firstSentAt: NOW - 5 * HOUR }, NOW, true)).toBe('⏳ attend Alex depuis 5 h');
    expect(teamsWaitLine({ status: 'open', sentAt: NOW - 2 * MIN }, NOW, true)).toBe('⏳ attend le chat Teams depuis 2 min');
  });

  test('attente portée par un récap à envoyer : pas d’heure de relance, le récap la remplace', () => {
    expect(teamsWaitLine({ ...open, digest: 'proposed', next: { kind: 'remind', at: NOW - 30 * MIN } }, NOW, true)).toBe('⏳ attend Alex depuis 1 h · dans un récap à envoyer (💬)');
  });

  test('relances faites et prochaine relance, à l’heure de Paris', () => {
    const w = { ...open, reminders: 2, next: { kind: 'remind', at: NOW + 30 * MIN } };
    expect(teamsWaitLine(w, NOW, true)).toBe('⏳ attend Alex depuis 1 h · 2 relances faites · relance à 10:30');
    expect(teamsWaitLine({ ...w, reminders: 1 }, NOW, true)).toBe('⏳ attend Alex depuis 1 h · 1 relance faite · relance à 10:30');
    // Relances autonomes éteintes : la prochaine n'est pas annoncée.
    expect(teamsWaitLine(w, NOW, false)).toBe('⏳ attend Alex depuis 1 h · 2 relances faites');
  });

  test('prochaine alerte un autre jour : le jour est donné', () => {
    const line = teamsWaitLine({ ...open, next: { kind: 'alert', at: NOW + DAY } }, NOW, false);
    expect(line).toMatch(/^⏳ attend Alex depuis 1 h · alerte à sam\.? 10:00$/);
  });

  test('alerte envoyée : la ligne le dit, avec les relances restées sans réponse', () => {
    expect(teamsWaitLine({ ...open, sentAt: NOW - 2 * DAY, reminders: 1, alertedAt: NOW - HOUR }, NOW, true)).toBe('🔔 Alex n’a pas répondu depuis 2 j malgré 1 relance');
    expect(teamsWaitLine({ ...open, sentAt: NOW - 2 * DAY, reminders: 3, alertedAt: NOW - HOUR }, NOW, true)).toBe('🔔 Alex n’a pas répondu depuis 2 j malgré 3 relances');
    expect(teamsWaitLine({ ...open, alertedAt: NOW - MIN }, NOW, true)).toBe('🔔 Alex n’a pas répondu depuis 1 h');
    expect(teamsWaitLine({ ...open, reminders: 1, alertedAt: NOW - MIN, stalledAt: NOW - MIN, unsent: true }, NOW, true)).toBe('🔔 Alex n’a pas répondu depuis 1 h malgré 1 relance · la relance demandée n’est pas partie');
    expect(teamsWaitLine({ ...open, pendingSend: true, sentAt: NOW - 6 * DAY, stalledAt: NOW }, NOW, true)).toBe('✉️ brouillon jamais envoyé — Alex, préparé il y a 6 j');
  });

  test('erreur du veilleur : ajoutée en fin de ligne', () => {
    expect(teamsWaitLine({ ...open, lastError: 'jeton expiré' }, NOW, true)).toBe('⏳ attend Alex depuis 1 h (jeton expiré)');
  });
});

describe('waitsOnTicket', () => {
  const waitsOnTicket = load(grab('waitsOnTicket'), ['waitsOnTicket']).waitsOnTicket!;
  test('toutes les attentes ouvertes sont des notes sur un ticket', () => {
    expect(waitsOnTicket([{ status: 'open', channel: 'ticket' }, { status: 'answered' }])).toBe(true);
  });
  test('une attente dans une messagerie, un brouillon à envoyer, ou aucune attente : non', () => {
    expect(waitsOnTicket([{ status: 'open', channel: 'ticket' }, { status: 'open' }])).toBe(false);
    expect(waitsOnTicket([{ status: 'open', channel: 'mail', pendingSend: true }])).toBe(false);
    expect(waitsOnTicket([{ status: 'replied', channel: 'ticket' }])).toBe(false);
    expect(waitsOnTicket(null)).toBe(false);
  });
});

describe('teamsHeld', () => {
  test('rangée dans « Attente Teams » : session au repos avec une attente ouverte', () => {
    for (const s of ['done', 'idle', 'closed']) expect(teamsHeld(s, [{ status: 'replied' }, { status: 'open' }])).toBe(true);
  });
  test('reste dans son groupe : au travail, attend une décision, réponse arrivée, aucune attente', () => {
    for (const s of ['busy', 'ask', 'waiting']) expect(teamsHeld(s, [{ status: 'open' }])).toBe(false);
    expect(teamsHeld('done', [{ status: 'replied' }])).toBe(false);
    expect(teamsHeld('done', [])).toBe(false);
    expect(teamsHeld('done', null)).toBe(false);
  });
  test('un brouillon d’email pas encore envoyé n’est pas une attente : la session passe dans « Brouillons à envoyer »', () => {
    const draft = { status: 'open', channel: 'mail', pendingSend: true }, sent = { status: 'open', channel: 'mail', pendingSend: false };
    for (const s of ['done', 'idle', 'closed']) { expect(teamsHeld(s, [draft])).toBe(false); expect(draftOwed(s, [draft])).toBe(true); }
    expect(teamsHeld('idle', [sent])).toBe(true);
    expect(draftOwed('idle', [sent])).toBe(false);
    // Les deux à la fois : le brouillon se voit, et l'attente reste vraie.
    expect([draftOwed('idle', [draft, { status: 'open' }]), teamsHeld('idle', [draft, { status: 'open' }])]).toEqual([true, true]);
    for (const s of ['busy', 'ask', 'waiting']) expect(draftOwed(s, [draft])).toBe(false);
    expect(draftOwed('done', [{ ...draft, status: 'replied' }])).toBe(false);
    expect(draftOwed('done', null)).toBe(false);
  });
  test('ligne d’un brouillon : à envoyer, pas « attend »', () => {
    expect(teamsWaitLine({ status: 'open', channel: 'mail', pendingSend: true, chatLabel: 'Alex (email « Devis »)', sentAt: NOW - 3 * DAY, next: { kind: 'expire', at: NOW + DAY } }, NOW, true)).toBe('✉️ brouillon à envoyer — Alex (email « Devis »), préparé il y a 3 j');
  });
});

// ───── Runs du lanceur dans la liste ─────
const runs = load(grab('launcherGroup') + grab('runsByHd'), ['launcherGroup', 'runsByHd']);
const launcherGroup = runs.launcherGroup!, runsByHd = runs.runsByHd!;
const SINCE = NOW - 10 * HOUR;
// `running` est toujours un booléen dans ce que rend le serveur (launcher.ts) : le tri en dépend.
const run = (o: Record<string, unknown>) => ({ hd: '111111', phase: 'dev', dir: 'r-' + Math.random().toString(36).slice(2), at: NOW - HOUR, running: false, ...o });

describe('launcherGroup', () => {
  test('runs du jour et runs en cours seulement', () => {
    const { items } = launcherGroup([run({ at: SINCE - 1 }), run({ at: SINCE - 1, running: true }), run({ at: SINCE })], [], [], SINCE);
    expect(items).toHaveLength(2);
  });

  test('couleur : celle que dit le serveur (vue), en cours d’abord ; vue absente : neutre', () => {
    const look = (r: Record<string, unknown>) => launcherGroup([run(r)], [], [], SINCE).items[0].look;
    for (const l of ['waiting', 'ask', 'done', 'idle']) expect(look({ outcome: 'posted', view: { look: l } })).toBe(l);
    expect(look({ running: true, outcome: 'failed', view: { look: 'waiting' } })).toBe('busy');
    expect(look({ running: true })).toBe('busy');
    expect(look({ outcome: 'failed' })).toBe('idle');
  });

  test('run que le serveur dit pas encore soldé (vue `unsettled`) : résultat attendu, pas son code brut', () => {
    const one = (r: Record<string, unknown>) => launcherGroup([run(r)], [], [], SINCE).items[0];
    expect(one({ outcome: 'running', view: { run: 'unsettled', look: 'idle' } })).toMatchObject({ look: 'idle', outcome: 'résultat attendu du lanceur' });
    expect(one({ outcome: 'running', running: true, view: { run: 'running', look: 'busy' } })).toMatchObject({ look: 'busy', outcome: 'en cours' });
    expect(one({ outcome: 'running', view: { run: 'settled', look: 'ask' } })).toMatchObject({ look: 'ask', outcome: 'running' });
  });

  test('l’attente de la demande ne vaut que pour son dernier run', () => {
    const old = run({ at: NOW - 3 * HOUR, outcome: 'posted' }), last = run({ at: NOW - HOUR, outcome: 'pr-open', view: { look: 'ask' } });
    const { items } = launcherGroup([old, last], [{ hd: '111111', stage: 'pr-awaiting-approval', prNumber: 42, prUrl: 'https://example.com/pr/42' }], [], SINCE);
    const byRun = new Map(items.map((i: { run: unknown }) => [i.run, i]));
    expect(byRun.get(last)).toMatchObject({ look: 'ask', pr: 42, prUrl: 'https://example.com/pr/42' });
    expect(byRun.get(old)).toMatchObject({ wait: null, pr: null });
  });

  test('session headless du run : absorbée, et ses données passent avant celles du run', () => {
    const open = [{ headless: true, pid: 10, sessionId: 's-1', model: 'opus', tokens: 1200, reply: 'fini', cwd: 'C:\\work' },
      { headless: false, pid: 11, sessionId: 's-2' }];
    const { items, absorbed } = launcherGroup([run({ pid: 10, running: true, model: 'haiku' }), run({ pid: 11 })], [], open, SINCE);
    expect([...absorbed]).toEqual(['s-1']);
    expect(items[0]).toMatchObject({ sessionId: 's-1', model: 'opus', tokens: 1200, reply: 'fini', cwd: 'C:\\work', pid: 10, outcome: 'en cours' });
    expect(items[1]).toMatchObject({ sessionId: null, cwd: null });   // une session interactive n'est pas celle du run
  });

  test('retrouvée aussi par l’id de session du run en cours', () => {
    const { absorbed, items } = launcherGroup([run({ running: true, liveSessionId: 's-9' })], [], [{ headless: true, sessionId: 's-9' }], SINCE);
    expect([...absorbed]).toEqual(['s-9']);
    expect(items[0].sessionId).toBe('s-9');
  });

  test('run terminé rouvert dans un onglet : il désigne la session interactive, qui n’est pas absorbée', () => {
    const open = [{ headless: false, pid: 20, sessionId: 's-4', model: 'opus' }];
    const { items, absorbed } = launcherGroup([run({ sessionId: 's-4' }), run({ sessionId: 's-5' })], [], open, SINCE);
    expect(absorbed.size).toBe(0);
    expect(items.map((i: { resumed: unknown }) => i.resumed).sort()).toEqual([null, 's-4']);
    // Le groupe de la demande garde le lien, sur la ligne comme sur chacun de ses runs.
    const [g] = runsByHd(items);
    expect(g.runs.map((i: { resumed: unknown }) => i.resumed).sort()).toEqual([null, 's-4']);
    // Run en cours, ou session sans terminal du même identifiant : pas une reprise.
    expect(launcherGroup([run({ running: true, sessionId: 's-4' })], [], open, SINCE).items[0].resumed).toBeNull();
    expect(launcherGroup([run({ sessionId: 's-4' })], [], [{ headless: true, sessionId: 's-4' }], SINCE).items[0].resumed).toBeNull();
  });

  test('tags du run (étiqueteur), à défaut ceux de sa session ouverte', () => {
    const t = [{ axis: 'domaine', v: 'Facturation', src: 'hd' }];
    expect(launcherGroup([run({ tags: t })], [], [], SINCE).items[0].tags).toEqual(t);
    expect(launcherGroup([run({ running: true, liveSessionId: 's-9' })], [], [{ headless: true, sessionId: 's-9', tags: t }], SINCE).items[0].tags).toEqual(t);
    expect(launcherGroup([run({})], [], [], SINCE).items[0].tags).toBeNull();
  });

  test('titre, résultat, fin du run et run scripté', () => {
    const [it] = launcherGroup([run({ phase: 'merge', title: 'Corriger l’export', outcome: 'merged', verdict: 'ok', minutes: 2, at: NOW - HOUR })], [], [], SINCE).items;
    expect(it).toMatchObject({ kind: 'run', title: 'HD-111111 · merge — Corriger l’export', outcome: 'merged · ok', since: NOW - HOUR + 2 * MIN, scripted: true });
    expect(launcherGroup([run({ phase: 'merge', sessionId: 's-3' })], [], [], SINCE).items[0].scripted).toBe(false);
    expect(launcherGroup([run({ phase: 'dev' })], [], [], SINCE).items[0].scripted).toBe(false);
  });

  test('ordre : en cours d’abord, puis le plus récent', () => {
    const a = run({ at: NOW - 3 * HOUR, running: true }), b = run({ at: NOW - HOUR }), c = run({ at: NOW - 2 * HOUR });
    expect(launcherGroup([b, c, a], [], [], SINCE).items.map((i: { run: unknown }) => i.run)).toEqual([a, b, c]);
  });

  test('aucune donnée : liste vide', () => {
    const { items, absorbed } = launcherGroup(null, null, null, SINCE);
    expect(items).toEqual([]);
    expect(absorbed.size).toBe(0);
  });
});

describe('runsByHd', () => {
  const item = (hd: string, at: number, o: Record<string, unknown> = {}, r: Record<string, unknown> = {}) =>
    ({ key: 'run:' + at, at, pr: null, prUrl: null, ...o, run: { hd, phase: 'dev', running: false, costUsd: null, ...r } });

  test('une ligne par demande : tête = run en cours, sinon le plus récent', () => {
    const out = runsByHd([item('1', NOW - 3 * HOUR, {}, { phase: 'diagnostic' }), item('1', NOW - HOUR, {}, { phase: 'dev', running: true }),
      item('1', NOW - 2 * HOUR, {}, { phase: 'relecture' }), item('2', NOW - 30 * MIN)]);
    expect(out.map((o: { key: string }) => o.key)).toEqual(['hd:1', 'hd:2']);
    expect(out[0]).toMatchObject({ runCount: 3, phases: ['diagnostic', 'relecture', 'dev'], at: NOW - HOUR });
    expect(out[0].runs.map((i: { at: number }) => i.at)).toEqual([NOW - HOUR, NOW - 2 * HOUR, NOW - 3 * HOUR]);
  });

  test('tags de la demande : ceux de tous ses runs, sans doublon, le run repris d’abord ; absents sans aucun', () => {
    const dom = { axis: 'domaine', v: 'Facturation', src: 'hd' };
    const out = runsByHd([
      item('1', NOW - 2 * HOUR, { tags: [{ axis: 'origine', v: 'lanceur-diag', src: 'prompt' }, dom] }, { phase: 'diagnostic' }),
      item('1', NOW - HOUR, { tags: [{ axis: 'origine', v: 'lanceur-dev', src: 'prompt' }, dom, { axis: 'fonction', v: 'export-csv', src: 'ia' }] }, { phase: 'dev' }),
      item('2', NOW - 30 * MIN)]);
    const by = (k: string) => out.find((o: { key: string }) => o.key === k);
    expect(by('hd:1').tags.map((t: { axis: string; v: string }) => t.axis + ':' + t.v)).toEqual(['origine:lanceur-dev', 'domaine:Facturation', 'fonction:export-csv', 'origine:lanceur-diag']);
    expect(by('hd:2').tags).toBeNull();
  });

  test('coût total arrondi au centime, absent sans aucun coût', () => {
    const out = runsByHd([item('1', NOW - HOUR, {}, { costUsd: 1.234 }), item('1', NOW - 2 * HOUR, {}, { costUsd: 2.1 }), item('1', NOW - 3 * HOUR), item('2', NOW)]);
    const by = new Map(out.map((o: { key: string }) => [o.key, o]));
    expect((by.get('hd:1') as { costTotal: number }).costTotal).toBe(3.33);
    expect((by.get('hd:2') as { costTotal: null }).costTotal).toBeNull();
  });

  test('PR : celle de la tête, sinon celle d’un autre run de la demande', () => {
    const [o] = runsByHd([item('1', NOW - HOUR), item('1', NOW - 2 * HOUR, { pr: 42, prUrl: 'https://example.com/pr/42' })]);
    expect(o).toMatchObject({ pr: 42, prUrl: 'https://example.com/pr/42' });
  });

  test('ordre : demande en cours d’abord, puis la plus récente', () => {
    const out = runsByHd([item('1', NOW - HOUR), item('2', NOW - 5 * HOUR, {}, { running: true }), item('3', NOW - 30 * MIN)]);
    expect(out.map((o: { key: string }) => o.key)).toEqual(['hd:2', 'hd:3', 'hd:1']);
    expect(runsByHd(null)).toEqual([]);
  });
});

// ───── Abandon refusé : dit tant qu'aucun run n'est parti après lui ─────
const abandonRefusal = load(grab('abandonRefusal'), ['abandonRefusal']).abandonRefusal!;

describe('abandonRefusal', () => {
  const refus = { hd: '111111', at: NOW, reason: 'REFUSED: la demande porte déjà une issue (Fait)' };
  test('le dernier refus de la demande, run `abandon` compris (il démarre avant le refus)', () => {
    expect(abandonRefusal([refus], '111111', [{ at: NOW - 2000 }, { at: NOW - DAY }])).toBe(refus);
    expect(abandonRefusal([refus], 111111, [])).toBe(refus);   // refus d'après l'état : aucun run créé
  });
  test('rien pour une autre demande, sans liste, ou après un run parti depuis', () => {
    expect(abandonRefusal([refus], '222222', [])).toBeNull();
    expect(abandonRefusal(undefined, '111111', [])).toBeNull();
    expect(abandonRefusal([refus], '111111', [{ at: NOW - MIN }, { at: NOW + MIN }])).toBeNull();
    expect(abandonRefusal([{ ...refus, at: 0 }], '111111', [])).toBeNull();
  });
});

// ───── Ce que le lanceur dit de l'étape : son attente, sinon le détail de l'étape (dev abandonné) ─────
const launcherSaid = load(grab('launcherSaid'), ['launcherSaid']).launcherSaid!;

describe('launcherSaid', () => {
  test('attente publiée : son détail, sauf si un ordre est déposé', () => {
    expect(launcherSaid({ detail: 'contrôle rouge' }, { stageDetail: 'autre' })).toBe('contrôle rouge');
    expect(launcherSaid({ detail: 'contrôle rouge', dropped: 'merge' }, { stageDetail: 'autre' })).toBeNull();
    expect(launcherSaid({ detail: null }, { stageDetail: 'autre' })).toBeNull();
  });
  test('sans attente publiée (dev abandonné) : le détail de l’étape, porté par le run', () => {
    expect(launcherSaid(null, { stageDetail: 'déjà traitée ailleurs : PR #42 ouverte' })).toBe('déjà traitée ailleurs : PR #42 ouverte');
    expect(launcherSaid(null, { stageDetail: null })).toBeNull();
    expect(launcherSaid(null, null)).toBeNull();
  });
});

// ───── « À toi » : ce qu'une demande du lanceur attend de l'utilisateur ─────
const runTodo =load(grabConst('STAGE_FR') + grab('runTodo'), ['runTodo']).runTodo!;
const scopingSession = load(grab('scopingSession'), ['scopingSession']).scopingSession!;
const scopeStarting = load(grab('scopeStarting'), ['scopeStarting']).scopeStarting!;
const takeoverSession = load(grabConst('TAKEN_FN') + grab('takeoverSession'), ['takeoverSession']).takeoverSession!;
const sessionRequest = load(grabConst('TAKEN_FN') + grab('sessionRequest'), ['sessionRequest']).sessionRequest!;

// L'étape n'est plus lue par la page : le serveur dit ce qui est « à toi » (run.view.todo — server/test/launcher-view.test.ts).
describe('runTodo', () => {
  const it = (todo: unknown, r: Record<string, unknown> = {}, o: Record<string, unknown> = {}) => ({ run: { hd: '111111', phase: 'diagnostic', running: false, view: { todo }, ...r }, wait: null, ...o });

  test('le « à toi » de la vue, dit en clair', () => {
    expect(runTodo(it({ kind: 'pr', stage: 'pr-awaiting-approval' }), false)).toEqual({ kind: 'pr', text: '🚀 PR à valider' });
    expect(runTodo(it({ kind: 'refused', stage: 'pr-awaiting-approval' }), false)).toEqual({ kind: 'refused', text: '⚠ Livraison refusée' });
    expect(runTodo(it({ kind: 'go', stage: 'diagnosis-held' }), false)).toEqual({ kind: 'go', text: '▶ Feu vert attendu' });
    expect(runTodo(it({ kind: 'close', stage: 'diagnosis-held' }), false)).toEqual({ kind: 'close', text: '✔ Pas de correctif à lancer — à clore' });
    // Cause hors de l'outil : la note peut laisser un geste à faire ailleurs — la pastille ne dit plus « à clore ».
    const outside = { kind: 'close', stage: 'diagnosis-held' };
    expect(runTodo(it(outside, { view: { todo: outside, fixKinds: ['usage', 'external'] } }), false)).toEqual({ kind: 'close', text: '🔎 Cause hors de l’outil — suite à voir' });
    expect(runTodo(it(outside, { view: { todo: outside, fixKinds: ['usage'] } }), false)!.text).toBe('✔ Pas de correctif à lancer — à clore');
    expect(runTodo(it({ kind: 'manual', stage: 'diagnosis-held' }), false)).toEqual({ kind: 'manual', text: '🔧 Geste manuel à faire' });
    expect(runTodo(it({ kind: 'close', stage: 'diagnosis-held' }), true)).toBeNull();
    // Carte « flag à allumer » posée par l'orchestrateur sur une demande livrée : elle prime sur l'étape, sans se dire « question ».
    expect(runTodo(it(null, {}, { cards: [{ kind: 'flag' }] }), false)).toEqual({ kind: 'question', text: '🚩 Flag à allumer en prod' });
    expect(runTodo(it(null, {}, { cards: [{ kind: 'flag' }, { kind: 'arbitrage' }] }), false)).toEqual({ kind: 'question', text: '❓ 2 cartes pour toi' });
    expect(runTodo(it(null, {}, { cards: [{ kind: 'script' }] }), false)).toEqual({ kind: 'question', text: '📜 Script à publier' });
    expect(runTodo(it(null, {}, { cards: [{ kind: 'script' }, { kind: 'flag' }] }), false)).toEqual({ kind: 'question', text: '❓ 2 cartes pour toi' });
    expect(runTodo(it(null, {}, { cards: [{ kind: 'kpi' }] }), false)).toEqual({ kind: 'question', text: '📊 Tableau de suivi à décider' });
    expect(runTodo(it(null, {}, { cards: [{ kind: 'setting' }, { kind: 'setting' }] }), false)).toEqual({ kind: 'question', text: '⚙️ Réglage à poser en prod' });
    expect(runTodo(it(null, {}, { cards: [{ kind: 'setting' }, { kind: 'flag' }] }), false)).toEqual({ kind: 'question', text: '❓ 2 cartes pour toi' });
    // Question rédigée pour un collègue, pas encore partie : la pastille dit à qui l'envoyer.
    const send = { kind: 'send', stage: 'diagnosis-held' }, ask = { referent: 'Alex Martin', subject: 'Facturation', channel: 'teams' };
    expect(runTodo(it(send, { view: { todo: send, ask } }), false)).toEqual({ kind: 'send', text: '✉️ Question à envoyer à Alex Martin' });
    expect(runTodo(it(send), false)).toEqual({ kind: 'send', text: '✉️ Question à envoyer' });
    expect(runTodo(it(send, { view: { todo: send, ask } }), true)).toBeNull();
    // Questions du diagnostic à l'utilisateur, carte non lisible d'ici : une décision, pas un feu vert.
    const answer = { kind: 'answer', stage: 'diagnosis-held' };
    expect(runTodo(it(answer, { view: { todo: answer, answers: 1 } }), false)).toEqual({ kind: 'answer', text: '⚖️ Décision attendue' });
    expect(runTodo(it(answer, { view: { todo: answer, answers: 2 } }), false)).toEqual({ kind: 'answer', text: '⚖️ 2 décisions attendues' });
    expect(runTodo(it(answer, { view: { todo: answer, answers: 2 } }), true)).toBeNull();
    // Carte lisible : c'est elle qui parle.
    expect(runTodo(it(answer, { view: { todo: answer, answers: 1 } }, { cards: [{ kind: 'arbitrage' }] }), false)).toEqual({ kind: 'question', text: '❓ Question pour toi' });
    expect(runTodo(it({ kind: 'other', stage: 'dev-failed' }), false)).toEqual({ kind: 'other', text: '👉 dev en échec' });
    // Étape sans libellé : dite telle quelle.
    expect(runTodo(it({ kind: 'other', stage: 'etape-nouvelle' }), false)).toEqual({ kind: 'other', text: '👉 etape-nouvelle' });
  });

  test('cadrage ouvert depuis la demande : « cadrage à faire », ou « en cours » dès qu’une session le mène', () => {
    const scope = { kind: 'scope', stage: 'diagnosis-held' }, v = { view: { todo: scope, scoping: '222222' } };
    expect(runTodo(it(scope, v), false)).toEqual({ kind: 'scope', text: '📐 Cadrage à faire : demande HD-222222' });
    expect(runTodo(it(scope), false)).toEqual({ kind: 'scope', text: '📐 Cadrage à faire' });
    expect(runTodo(it(scope, v), true)).toBeNull();
    const led = { kind: 'resumed', text: '📐 Cadrage en cours en session', sid: 's-7' };
    expect(runTodo(it(scope, v, { scoped: 's-7' }), false)).toEqual(led);
    expect(runTodo(it(scope, v, { scoped: null, runs: [{ scoped: null }, { scoped: 's-7' }] }), false)).toEqual(led);
    // Une carte passe devant, comme pour tout « à toi » de la vue.
    expect(runTodo(it(scope, v, { cards: [{ kind: 'question' }] }), false)).toMatchObject({ kind: 'question' });
  });

  test('session de cadrage lancée d’ici, pas encore apparue : ni « à faire », ni déjà « en cours »', () => {
    const scope = { kind: 'scope', stage: 'diagnosis-held' }, v = { view: { todo: scope, scoping: '222222' } };
    const starting = { kind: 'resumed', text: '⏳ Session de cadrage lancée', sid: 's-8', starting: true };
    expect(runTodo(it(scope, v, { starting: 's-8' }), false)).toEqual(starting);
    expect(runTodo(it(scope, v, { runs: [{}, { starting: 's-8' }] }), false)).toEqual(starting);
    // Reconnue entre-temps : « en cours » l'emporte.
    expect(runTodo(it(scope, v, { scoped: 's-7', starting: 's-8' }), false)).toMatchObject({ text: '📐 Cadrage en cours en session', sid: 's-7' });
  });

  test('scopeStarting : la session lancée d’ici s’ouvre jusqu’au délai, mène le cadrage dès qu’elle apparaît', () => {
    const held = new Map([['222222', { sid: 's-8', until: 5000 }]]);
    expect(scopeStarting(held, '222222', [], 1000)).toEqual({ sid: 's-8', starting: true });
    expect(scopeStarting(held, 222222, null, 4999)).toEqual({ sid: 's-8', starting: true });
    // Apparue, même sans message lu et même passé le délai : c'est elle.
    expect(scopeStarting(held, '222222', [{ sessionId: 's-8' }], 1000)).toEqual({ sid: 's-8', starting: false });
    expect(scopeStarting(held, '222222', [{ sessionId: 's-8' }], 9000)).toEqual({ sid: 's-8', starting: false });
    // Jamais apparue passé le délai, ou seulement en automate : le lancement n'a pas abouti.
    expect(scopeStarting(held, '222222', [{ sessionId: 's-1' }], 5000)).toBeNull();
    expect(scopeStarting(held, '222222', [{ sessionId: 's-8', headless: true }], 9000)).toBeNull();
    expect(scopeStarting(held, '333333', [], 1000)).toBeNull();
    expect(scopeStarting(null, '222222', [], 1000)).toBeNull();
  });

  test('scopingSession : la session ouverte qui cite la demande de cadrage', () => {
    const open = [
      { sessionId: 's-1', title: 'Autre sujet HD-2222229', prompts: [{ text: 'rien à voir' }] },
      { sessionId: 's-2', title: 'Automate', headless: true, prompts: [{ text: 'HD-222222' }] },
      { sessionId: 's-3', title: 'Chantier', prompts: [{ text: 'bonjour' }, { text: 'hd-222222 — cadrage ouvert depuis HD-111111' }] },
      { sessionId: 's-4', title: 'Cadrage de HD-222222' },
    ];
    expect(scopingSession('222222', open)).toBe('s-3');
    expect(scopingSession('222222', [open[0], open[1]])).toBeNull();
    expect(scopingSession('222222', [open[3]])).toBe('s-4');
    expect(scopingSession('222222', [{ sessionId: 's-5', title: 'Suite', topicHd: 'HD-222222' }])).toBe('s-5');
    for (const bad of [null, '', 'abc', '22.*', undefined]) expect(scopingSession(bad, open), String(bad)).toBeNull();
    expect(scopingSession('222222', null)).toBeNull();
  });

  test('feu vert donné ici à l’instant : plus de pastille, le reste ne change pas', () => {
    expect(runTodo(it({ kind: 'go', stage: 'diagnosis-held' }), true)).toBeNull();
    expect(runTodo(it({ kind: 'pr', stage: 'pr-awaiting-approval' }), true)).toMatchObject({ kind: 'pr' });
  });

  test('cartes : la validation est un feu vert, les autres des questions — avant la vue', () => {
    expect(runTodo(it(null, {}, { cards: [{ kind: 'question' }, { kind: 'validation' }] }), false)).toEqual({ kind: 'go', text: '▶ Feu vert à donner' });
    expect(runTodo(it(null, {}, { cards: [{ kind: 'question' }] }), false)).toEqual({ kind: 'question', text: '❓ Question pour toi' });
    expect(runTodo(it({ kind: 'pr', stage: 'pr-awaiting-approval' }, {}, { cards: [{ kind: 'question' }, { kind: 'arbitrage' }] }), false)).toMatchObject({ kind: 'question', text: '❓ 2 cartes pour toi' });
  });

  test('conversation rouverte dans un onglet : « reprise en session » remplace le geste manuel et la suite à décider, pas un geste du lanceur', () => {
    const tab = { kind: 'resumed', text: '↪ Reprise en session', sid: 's-4' };
    expect(runTodo(it({ kind: 'manual', stage: 'diagnosis-held' }, {}, { resumed: 's-4' }), false)).toEqual(tab);
    expect(runTodo(it({ kind: 'other', stage: 'dev-abandoned' }, {}, { resumed: 's-4' }), false)).toEqual(tab);
    // Un run plus ancien de la demande, rouvert : pareil.
    expect(runTodo(it({ kind: 'manual', stage: 'diagnosis-held' }, {}, { resumed: null, runs: [{ resumed: null }, { resumed: 's-4' }] }), false)).toEqual(tab);
    for (const kind of ['pr', 'refused', 'go', 'close']) expect(runTodo(it({ kind, stage: 'diagnosis-held' }, {}, { resumed: 's-4' }), false)).toMatchObject({ kind });
    expect(runTodo(it({ kind: 'manual', stage: 'diagnosis-held' }, {}, { resumed: 's-4', cards: [{ kind: 'question' }] }), false)).toMatchObject({ kind: 'question' });
  });

  test('sujet repris dans une session neuve : même pastille, et même réserve pour les gestes du lanceur', () => {
    const tab = { kind: 'resumed', text: '↪ Reprise en session', sid: 's-9' };
    expect(runTodo(it({ kind: 'manual', stage: 'diagnosis-held' }, {}, { taken: 's-9' }), false)).toEqual(tab);
    expect(runTodo(it({ kind: 'other', stage: 'dev-failed' }, {}, { taken: null, runs: [{ taken: null }, { taken: 's-9' }] }), false)).toEqual(tab);
    // La conversation d'un run rouverte passe devant : c'est elle que « Voir la session » montre.
    expect(runTodo(it({ kind: 'manual', stage: 'diagnosis-held' }, {}, { resumed: 's-4', taken: 's-9' }), false)).toMatchObject({ sid: 's-4' });
    for (const kind of ['pr', 'refused', 'go', 'close']) expect(runTodo(it({ kind, stage: 'diagnosis-held' }, {}, { taken: 's-9' }), false)).toMatchObject({ kind });
  });

  test('takeoverSession : la session ouverte qui porte un tag de reprise et cite la demande', () => {
    const fn = (v: string) => ({ axis: 'fonction', v });
    const open = [
      { sessionId: 's-1', title: 'HD-111111 — on en parle seulement', prompts: [{ text: 'HD-111111' }] },
      { sessionId: 's-2', title: 'Automate HD-111111', headless: true, tags: [fn('reprise-demande')] },
      { sessionId: 's-3', title: 'Autre demande HD-1111119', tags: [fn('reprise-demande')] },
      { sessionId: 's-4', title: 'Panier', tags: [{ axis: 'domaine', v: 'panier' }, fn('reprise-demande')], prompts: [{ text: 'hd-111111 — Le total du panier est faux' }] },
      { sessionId: 's-5', title: 'Suite', tags: [fn('geste-confie'), { axis: 'hd', v: 'HD-111111' }] },
    ];
    expect(takeoverSession('111111', open)).toBe('s-4');
    expect(takeoverSession('111111', open.slice(0, 3))).toBeNull();
    expect(takeoverSession('111111', [open[4]])).toBe('s-5');
    expect(takeoverSession('111111', [{ sessionId: 's-6', title: 'Réglage', tags: [fn('reglage-applique'), { axis: 'hd', v: 'HD-111111' }] }])).toBe('s-6');
    expect(takeoverSession('111111', [{ sessionId: 's-6', title: 'Dev', topicHd: 'HD-111111', tags: [fn('dev-abandonne')] }])).toBe('s-6');
    expect(takeoverSession('111111', [{ sessionId: 's-7', title: 'Reprendre HD-111111', tags: [fn('cadrage')] }])).toBeNull();
    for (const bad of [null, '', 'abc', '11.*', undefined]) expect(takeoverSession(bad, open), String(bad)).toBeNull();
    expect(takeoverSession('111111', null)).toBeNull();
  });

  test('sessionRequest : la demande que porte une session, et où elle en est chez le lanceur', () => {
    const fn = (v: string) => ({ axis: 'fonction', v });
    const runs = [
      { hd: '111111', at: NOW - DAY, phase: 'dev', title: 'Le total du panier est faux', sessionId: 'r-1', view: { stage: 'dev-abandoned' } },
      { hd: '111111', at: NOW - 2 * DAY, phase: 'diagnostic', sessionId: 'r-0', view: { stage: 'dev-abandoned' } },
      { hd: '222222', at: NOW - MIN, phase: 'relecture', running: true, view: { stage: 'pr-review' } },
    ];
    const waiting = [{ hd: '333333', stage: 'diagnosis-held', title: 'Export vide' }];
    // Sujet repris dans une session neuve : tag de reprise + demande citée.
    expect(sessionRequest({ sessionId: 's-1', title: 'Suite du dev abandonné de HD-111111', tags: [fn('dev-abandonne')] }, runs, waiting))
      .toEqual({ hd: '111111', title: 'Le total du panier est faux', stage: 'dev-abandoned', phase: null, listed: true });
    // Conversation d'un run rouverte dans un onglet : aucun tag à porter.
    expect(sessionRequest({ sessionId: 'r-0', title: 'HD-111111 · diagnostic' }, runs, waiting)).toMatchObject({ hd: '111111', stage: 'dev-abandoned' });
    // Run en cours de la demande ; demande connue par sa seule attente ; demande que le lanceur ne montre plus.
    expect(sessionRequest({ sessionId: 's-2', title: 'Reprendre HD-222222', tags: [fn('reprise-demande')] }, runs, waiting)).toMatchObject({ hd: '222222', phase: 'relecture', listed: true });
    expect(sessionRequest({ sessionId: 's-3', title: 'Suite', tags: [fn('geste-confie'), { axis: 'hd', v: 'HD-333333' }] }, runs, waiting)).toEqual({ hd: '333333', title: 'Export vide', stage: 'diagnosis-held', phase: null, listed: false });
    expect(sessionRequest({ sessionId: 's-4', title: 'Reprendre HD-444444', tags: [fn('reprise-demande')] }, runs, waiting)).toEqual({ hd: '444444', title: '', stage: null, phase: null, listed: false });
    // Plusieurs demandes citées : celle que le lanceur connaît, même citée après.
    expect(sessionRequest({ sessionId: 's-5', title: 'Comme HD-444444', tags: [fn('reprise-demande')], prompts: [{ text: 'hd-111111 — à reprendre' }] }, runs, waiting)).toMatchObject({ hd: '111111' });
    // Un numéro plus long n'est pas le même ; sans tag de reprise, citer ne suffit pas ; session d'un autre poste : rien.
    expect(sessionRequest({ sessionId: 's-6', title: 'HD-1111119', tags: [fn('reprise-demande')] }, runs, waiting)).toMatchObject({ hd: '1111119', listed: false });
    expect(sessionRequest({ sessionId: 's-7', title: 'HD-111111 — on en parle', tags: [fn('cadrage')] }, runs, waiting)).toBeNull();
    expect(sessionRequest({ sessionId: 's-8', title: 'Sans numéro', tags: [fn('reprise-demande')] }, runs, waiting)).toBeNull();
    expect(sessionRequest({ sessionId: 's-1', machine: 'autre', title: 'Reprendre HD-111111', tags: [fn('reprise-demande')] }, runs, waiting)).toBeNull();
    expect(sessionRequest({ sessionId: 's-1', title: 'Reprendre HD-111111', tags: [fn('reprise-demande')] }, null, null)).toMatchObject({ hd: '111111', listed: false });
    expect(sessionRequest(null, runs, waiting)).toBeNull();
  });

  test('rien à faire : run en cours, vue sans « à toi », vue absente', () => {
    expect(runTodo(it({ kind: 'pr', stage: 'pr-awaiting-approval' }, { running: true }), false)).toBeNull();
    expect(runTodo(it({ kind: 'pr', stage: 'pr-awaiting-approval' }, { running: true }, { cards: [{ kind: 'question' }] }), false)).toBeNull();
    expect(runTodo(it(null), false)).toBeNull();
    expect(runTodo({ run: { hd: '111111', phase: 'diagnostic', running: false, stage: 'pr-awaiting-approval' }, wait: { stage: 'pr-awaiting-approval' } }, false)).toBeNull();
    expect(runTodo(null, false)).toBeNull();
  });
});

const hdParts = load(grabConst('HD_STATUS_FR') + grabConst('HD_KIND_FR') + grabConst('HD_PRIO_FR') + grab('hdParts'), ['hdParts']).hdParts!;

describe('hdParts', () => {
  test('les éléments présents, dans l’ordre, traduits', () => {
    const parts = hdParts({ kind: 'Bug', status: 'InProgress', requester: 'Alex Martin', createdAt: '2026-11-20T09:05:00', domain: 'Export',
      severity: 'S2', priority: 'High', assignee: 'Sam', clients: 3 });
    expect(parts).toHaveLength(9);
    expect(parts[0]).toBe('🐞 Bug');
    expect(parts[1]).toBe('En cours');
    expect(parts[2]).toBe('demandée par Alex Martin');
    expect(parts[3]).toMatch(/^le 20\/11 \d\d:05$/);   // heure du poste : la date sans fuseau est lue en UTC
    expect(parts.slice(4)).toEqual(['domaine Export', 'sévérité S2', 'priorité haute', 'assignée à Sam', '3 clients liés']);
  });

  test('valeur inconnue des tables : gardée telle quelle', () => {
    expect(hdParts({ kind: 'Question', status: 'Draft', priority: 'P0' })).toEqual(['Question', 'Draft', 'priorité P0']);
  });

  test('responsables du domaine : juste après le domaine, absents s’il n’y en a pas', () => {
    expect(hdParts({ domain: 'Export', owners: ['DURAND Alex', 'PETIT Sam'], assignee: 'Sam' }))
      .toEqual(['domaine Export', 'responsable du domaine DURAND Alex, PETIT Sam', 'assignée à Sam']);
    expect(hdParts({ domain: 'Export', owners: [] })).toEqual(['domaine Export']);
    expect(hdParts({ domain: 'Export', owners: 'DURAND Alex' })).toEqual(['domaine Export']);
  });

  test('date avec fuseau, date illisible, un seul client, rien', () => {
    expect(hdParts({ createdAt: '2026-11-20T09:05:00+01:00' })[0]).toMatch(/^le 20\/11 \d\d:05$/);
    expect(hdParts({ createdAt: 'pas une date' })).toEqual([]);
    expect(hdParts({ clients: 1 })).toEqual(['1 client lié']);
    expect(hdParts({})).toEqual([]);
  });
});

// ───── Livraison refusée ─────
const NO_PROD = 'Ne lance rien en production (migration, script, correction de données) sans mon go : montre-moi d’abord ce que tu comptes exécuter et le résultat d’un essai à blanc.';
const delivery = load(grabConst('NO_PROD') + grabConst('RESUME_WHAT') + grab('resumePrompt') + grab('resolvedLabel') + grab('redeliverable') + grab('refusalLifted') + grab('diffHeadline'), ['resumePrompt', 'diffHeadline', 'resolvedLabel', 'redeliverable', 'refusalLifted']);
const resumePrompt = delivery.resumePrompt!, diffHeadline = delivery.diffHeadline!, resolvedLabel = delivery.resolvedLabel!, redeliverable = delivery.redeliverable!, refusalLifted = delivery.refusalLifted!;


describe('resumePrompt', () => {
  test('la PR, la demande, la raison nettoyée, la tâche et la règle du go', () => {
    const p = resumePrompt('111111', 42, 'conflict', 'livraison refusée —   conflit\n  sur   main');
    const parts = p.split('\n\n');
    expect(parts).toHaveLength(4);
    expect(parts[0]).toBe('La livraison automatique de la PR #42 (demande HD-111111) a été refusée par le lanceur : « conflit sur main ».');
    expect(parts[1]).toContain('résous le conflit avec la branche principale');
    expect(parts[2]).toBe('Ne merge rien sans mon go : montre-moi d’abord ce que tu as changé et le résultat des contrôles.');
    expect(parts[3]).toBe(NO_PROD);
  });
  test('sans raison, raison trop longue, nature inconnue', () => {
    expect(resumePrompt('111111', 42, 'technical', '').split('\n\n')[0]).toBe('La livraison automatique de la PR #42 (demande HD-111111) a été refusée par le lanceur.');
    expect(resumePrompt('111111', 42, 'technical', 'x'.repeat(800)).split('\n\n')[0]).toContain('« ' + 'x'.repeat(500) + ' »');
    expect(resumePrompt('111111', 42, 'inconnu', null).split('\n\n')[1]).toContain('comprends ce qui bloque');
  });
});

describe('devAbandonedPrompt', () => {
  const devAbandonedPrompt = load(grabConst('NO_PROD') + grab('devAbandonedPrompt'), ['devAbandonedPrompt']).devAbandonedPrompt!;
  test('la demande, ce que le lanceur a dit, le dossier du run, la règle du go et la consigne à compléter', () => {
    const parts = devAbandonedPrompt('111111', 'HD-111111\\20261118-090000-dev', 'contrôles   en\n échec').split('\n\n');
    expect(parts).toHaveLength(5);
    expect(parts[0]).toBe('Le développement automatique de la demande HD-111111 a été abandonné par le lanceur : « contrôles en échec ».');
    expect(parts[1]).toContain('le dossier « HD-111111\\20261118-090000-dev » des runs du lanceur');
    expect(parts[2]).toBe('Hors de ma consigne, ne merge rien et n’écris à personne sans mon go ; le reste suit les règles d’autonomie du dépôt.');
    expect(parts[3]).toBe(NO_PROD);
    expect(parts[4]).toMatch(/^Ma consigne pour la suite \(.*\) : $/);
  });
  test('carte déjà répondue et restée sans suite : la session part de ce qui est décidé', () => {
    const parts = devAbandonedPrompt('111111', null, '', '21/11 15:54 — Suivi → Clore\n en doublon de HD-222222').split('\n\n');
    expect(parts).toHaveLength(6);
    expect(parts[2]).toBe('J’ai déjà répondu à la carte du lanceur (21/11 15:54 — Suivi → Clore en doublon de HD-222222), et aucun run n’a suivi cette réponse : elle reste à appliquer.');
    expect(parts[4]).toBe(NO_PROD);
    expect(parts[5]).toMatch(/^Ma consigne pour la suite/);
  });
  test('sans raison ni dossier, raison trop longue', () => {
    const p = devAbandonedPrompt('111111', null, '').split('\n\n');
    expect(p[0]).toBe('Le développement automatique de la demande HD-111111 a été abandonné par le lanceur.');
    expect(p[1]).toBe('Lis d’abord la demande pour savoir où il s’est arrêté et pourquoi.');
    expect(devAbandonedPrompt('111111', null, 'x'.repeat(800)).split('\n\n')[0]).toContain('« ' + 'x'.repeat(500) + ' »');
  });
});

describe('manualHandoffPrompt', () => {
  const manualHandoffPrompt = load(grabConst('NO_PROD') + grab('manualHandoffPrompt'), ['manualHandoffPrompt']).manualHandoffPrompt!;
  test('le geste revient à quelqu’un d’autre : lire, préparer le message, rien sans go, et le destinataire à compléter', () => {
    const parts = manualHandoffPrompt('111111', 'HD-111111\\20261118-090000-diagnostic', '').split('\n\n');
    expect(parts).toHaveLength(5);
    expect(parts[0]).toContain('HD-111111 conclut à un geste à faire à la main');
    expect(parts[0]).toContain('revient à quelqu’un d’autre que moi');
    expect(parts[1]).toContain('le dossier « HD-111111\\20261118-090000-diagnostic » des runs du lanceur');
    expect(parts[2]).toContain('n’écris à personne, ne clos rien et ne modifie rien sans mon go');
    expect(parts[3]).toBe(NO_PROD);
    expect(parts[4]).toBe('À qui confier le geste, et par quel canal : ');
  });
  test('carte déjà répondue : la session part de ce qui est décidé ; sans dossier de run', () => {
    const parts = manualHandoffPrompt('111111', null, '21/11 15:54 — Suite → Demander\n la correction').split('\n\n');
    expect(parts).toHaveLength(6);
    expect(parts[1]).toMatch(/^Lis d’abord la demande et sa note de diagnostic, pour savoir/);
    expect(parts[2]).toBe('J’ai déjà répondu à la carte du lanceur (21/11 15:54 — Suite → Demander la correction).');
  });
});

describe('configApplyPrompt', () => {
  const configApplyPrompt = load(grab('configApplyPrompt'), ['configApplyPrompt']).configApplyPrompt!;
  test('le réglage proposé : le clic vaut go pour lui seul, essai à blanc, arrêt si rien ne se recoupe, aucun message', () => {
    const parts = configApplyPrompt('111111', 'HD-111111\\20261118-090000-diagnostic', '').split('\n\n');
    expect(parts).toHaveLength(7);
    expect(parts[0]).toContain('HD-111111 conclut à un changement de configuration');
    expect(parts[0]).toContain('mon go pour ce changement-là, et pour lui seul');
    expect(parts[1]).toContain('le dossier « HD-111111\\20261118-090000-diagnostic » des runs du lanceur');
    expect(parts[2]).toContain('essai à blanc d’abord');
    expect(parts[4]).toMatch(/^Arrête-toi et demande-moi avant d’écrire/);
    expect(parts[5]).toContain('N’envoie aucun message à qui que ce soit, hors les notes de suivi');
  });
  test('la clôture suit l’effet constaté, sans annonce, et s’arrête sur une autre question ouverte', () => {
    const last = configApplyPrompt('111111', null, '').split('\n\n').at(-1)!;
    expect(last).toMatch(/^Quand tu as constaté l’effet du réglage/);
    expect(last).toContain('clos la demande comme livrée, sans annonce et sans me redemander');
    expect(last).toContain('ne clos qu’après l’avoir vu');
    expect(last).toContain('une autre question ou carte sans réponse que celle à laquelle ce go répond');
    expect(last).not.toContain('je clos la demande moi-même');
  });
  test('une nouvelle version du script d’un formulaire est un réglage : couverte par le go, bail sur la version relue', () => {
    const parts = configApplyPrompt('111111', null, '').split('\n\n');
    expect(parts[3]).toMatch(/^Une nouvelle version du script d’un formulaire/);
    expect(parts[3]).toContain('au même titre qu’une clé de configuration : ce go la couvre');
    expect(parts[3]).toContain('publie en donnant cette version comme bail');
    expect(parts[3]).toContain('on republie la version précédente');
    expect(parts[5]).toContain('ni script à exécuter');
    expect(parts[5]).not.toMatch(/ni script,/);
  });
  test('carte déjà répondue : la session en tient compte ; sans dossier de run', () => {
    const parts = configApplyPrompt('111111', null, '21/11 15:54 — Suite → Appliquer\n le réglage').split('\n\n');
    expect(parts).toHaveLength(8);
    expect(parts[1]).toMatch(/^Lis d’abord la demande et sa note de diagnostic, et relève/);
    expect(parts[2]).toBe('J’ai déjà répondu à la carte du lanceur (21/11 15:54 — Suite → Appliquer le réglage) : tiens-en compte.');
  });
});

describe('devResumePrompt', () => {
  const devResumePrompt = load(grabConst('NO_PROD') + grab('devResumePrompt'), ['devResumePrompt']).devResumePrompt!;
  test('la demande, ce que le lanceur a dit, le dossier du run et la règle du go', () => {
    const parts = devResumePrompt('111111', 'HD-111111\\20261118-090000-dev', 'RuntimeError:   le dossier\n existe déjà').split('\n\n');
    expect(parts).toHaveLength(4);
    expect(parts[0]).toBe('Le développement automatique de la demande HD-111111 a échoué chez le lanceur : « RuntimeError: le dossier existe déjà ».');
    expect(parts[1]).toContain('lis le dossier « HD-111111\\20261118-090000-dev » des runs du lanceur');
    expect(parts[1]).toContain('dis-moi ce que tu comptes supprimer avant de le faire');
    expect(parts[2]).toBe('N’ouvre aucune PR et ne merge rien sans mon go : montre-moi d’abord ce que tu as trouvé et ce que tu proposes.');
    expect(parts[3]).toBe(NO_PROD);
  });
  test('sans raison ni dossier, raison trop longue', () => {
    const p = devResumePrompt('111111', null, '').split('\n\n');
    expect(p[0]).toBe('Le développement automatique de la demande HD-111111 a échoué chez le lanceur.');
    expect(p[1]).toMatch(/^Comprends d’abord ce qui bloque\. /);
    expect(devResumePrompt('111111', null, 'x'.repeat(800)).split('\n\n')[0]).toContain('« ' + 'x'.repeat(500) + ' »');
  });
});

describe('refusalLifted', () => {
  const open = { state: 'open', merged: false, changed: false };
  test('refus d’un contrôle, même commit, PR redevenue fusionnable : le refus ne tient plus', () => {
    for (const m of ['clean', 'unstable', 'has_hooks']) expect(refusalLifted({ ...open, mergeableState: m }, 'other')).toBe(true);
    expect(refusalLifted({ ...open, mergeableState: 'clean' }, 'quelque-chose-de-neuf')).toBe(true);
  });
  test('toujours bloquée, en calcul, ou état inconnu du lanceur : le refus tient', () => {
    for (const m of ['blocked', 'dirty', 'behind', 'unknown', undefined]) expect(refusalLifted({ ...open, mergeableState: m }, 'other')).toBe(false);
  });
  test('commits ajoutés, PR mergée ou fermée, diff illisible : autre suite', () => {
    expect(refusalLifted({ ...open, changed: true, mergeableState: 'clean' }, 'other')).toBe(false);
    expect(refusalLifted({ ...open, merged: true, mergeableState: 'clean' }, 'other')).toBe(false);
    expect(refusalLifted({ ...open, state: 'closed', mergeableState: 'clean' }, 'other')).toBe(false);
    expect(refusalLifted({ error: 'x', mergeableState: 'clean' }, 'other')).toBe(false);
    expect(refusalLifted(null, 'other')).toBe(false);
    expect(refusalLifted({ loading: true }, 'other')).toBe(false);
  });
  test('conflit, doublon, ou refus déjà relançable : leur suite ne change pas', () => {
    for (const k of ['conflict', 'duplicate', 'technical', 'head-changed', null]) expect(refusalLifted({ ...open, mergeableState: 'clean' }, k)).toBe(false);
  });
  test('le titre du diff le dit', () => {
    expect(diffHeadline({ ...open, mergeableState: 'clean' }, 'other')).toBe('La PR est de nouveau fusionnable telle quelle (même commit, GitHub l’accepte) : le refus ne tient plus, relance la livraison.');
    expect(diffHeadline({ ...open, mergeableState: 'blocked' }, 'other')).toMatch(/^Aucun commit n’est arrivé sur la PR depuis le refus/);
  });
});

describe('diffHeadline', () => {
  test('diff illisible', () => {
    expect(diffHeadline(null)).toBe('⛔ diff illisible');
    expect(diffHeadline({ error: 'PR introuvable' })).toBe('⛔ PR introuvable');
  });
  test('PR plus ouverte', () => {
    expect(diffHeadline({ merged: true })).toBe('La PR n’est plus ouverte (mergée) : rien à livrer.');
    expect(diffHeadline({ state: 'closed' })).toBe('La PR n’est plus ouverte (fermée) : rien à livrer.');
  });
  test('rien de nouveau depuis les contrôles', () => {
    expect(diffHeadline({ changed: false })).toMatch(/^La PR porte de nouveau le commit contrôlé/);
  });
  test('refus pour conflit : PR inchangée = conflit pas encore résolu ; PR rebasée = toute la PR à relire', () => {
    expect(diffHeadline({ changed: false }, 'conflict')).toBe('La PR porte toujours le commit refusé pour conflit : résous-le d’abord (« Reprendre en session »), puis reviens relire.');
    expect(diffHeadline({ changed: true, rewritten: true, commits: [{}], files: [{}] }, 'conflict'))
      .toBe('⚠️ La PR a été réécrite (rebase ou force-push) depuis les contrôles : c’est TOUTE la PR qui est à relire — 1 commit · 1 fichier.');
  });
  test('refus d’un contrôle : PR inchangée = même refus, pas de livraison simple ; PR corrigée = commits à relire', () => {
    expect(diffHeadline({ changed: false }, 'other')).toMatch(/^Aucun commit n’est arrivé sur la PR depuis le refus/);
    expect(diffHeadline({ changed: false }, 'duplicate')).toMatch(/^Aucun commit n’est arrivé/);
    expect(diffHeadline({ changed: false }, 'head-changed')).toMatch(/^La PR porte de nouveau le commit contrôlé/);
    expect(diffHeadline({ changed: true, commits: [{}], files: [{}, {}] }, 'other')).toBe('Arrivé sur la PR après les contrôles du lanceur, lu par personne : 1 commit · 2 fichiers.');
  });
  test('la livraison simple d’une PR inchangée ne vaut que si le refus ne tenait pas à son contenu', () => {
    expect([null, 'head-changed', 'technical'].map((k) => redeliverable(k))).toEqual([true, true, true]);
    expect(['conflict', 'duplicate', 'other'].map((k) => redeliverable(k))).toEqual([false, false, false]);
  });
  test('« relire, puis livrer » se dit selon le refus', () => {
    expect(resolvedLabel('conflict')).toBe('🔎 Conflit résolu : relire, puis livrer');
    expect(resolvedLabel('other')).toBe('🔎 PR corrigée : relire, puis livrer');
  });
  test('commits ajoutés, ou PR réécrite : singulier et pluriel', () => {
    expect(diffHeadline({ changed: true, commits: [{}], files: [{}] })).toBe('Arrivé sur la PR après les contrôles du lanceur, lu par personne : 1 commit · 1 fichier.');
    expect(diffHeadline({ changed: true, rewritten: true, commits: [{}, {}], files: [{}, {}, {}] }))
      .toBe('⚠️ La PR a été réécrite (rebase ou force-push) depuis les contrôles : c’est TOUTE la PR qui est à relire — 2 commits · 3 fichiers.');
  });
});

// ───── Markdown des messages de Claude ─────
const md = load(grab('hostAt') + grab('mdBoldEnd') + grab('mdInline') + grab('mdBlocks'), ['mdInline', 'mdBlocks', 'hostAt']);
const mdInline = md.mdInline!, mdBlocks = md.mdBlocks!;
const t = (s: string) => ({ k: 't', t: s });

describe('mdInline', () => {
  test('gras, italique, barré, code', () => {
    expect(mdInline('a **b** c')).toEqual([t('a '), { k: 'b', c: [t('b')] }, t(' c')]);
    expect(mdInline('__b__')).toEqual([{ k: 'b', c: [t('b')] }]);
    expect(mdInline('*i* et _j_')).toEqual([{ k: 'i', c: [t('i')] }, t(' et '), { k: 'i', c: [t('j')] }]);
    expect(mdInline('~~x~~')).toEqual([{ k: 's', c: [t('x')] }]);
    expect(mdInline('**gras _et italique_**')).toEqual([{ k: 'b', c: [t('gras '), { k: 'i', c: [t('et italique')] }] }]);
  });

  test('gras et italique imbriqués, fermés ensemble', () => {
    expect(mdInline('**gras *italique***')).toEqual([{ k: 'b', c: [t('gras '), { k: 'i', c: [t('italique')] }] }]);
    expect(mdInline('*italique **gras***')).toEqual([{ k: 'i', c: [t('italique '), { k: 'b', c: [t('gras')] }] }]);
    expect(mdInline('***les deux***')).toEqual([{ k: 'b', c: [{ k: 'i', c: [t('les deux')] }] }]);
    expect(mdInline('a ***b*** c')).toEqual([t('a '), { k: 'b', c: [{ k: 'i', c: [t('b')] }] }, t(' c')]);
  });

  test('gras suivi d’une étoile seule, gras sans fermeture', () => {
    expect(mdInline('**gras***')).toEqual([{ k: 'b', c: [t('gras')] }, t('*')]);
    expect(mdInline('**a** et **b**')).toEqual([{ k: 'b', c: [t('a')] }, t(' et '), { k: 'b', c: [t('b')] }]);
    expect(mdInline('**pas fermé')).toEqual([t('**pas fermé')]);
    expect(mdInline('** pas du gras**')).toEqual([t('** pas du gras**')]);
  });

  test('texte plein d’étoiles jamais fermées : reste rapide', () => {
    // Une recherche de fermeture qui recopierait le reste du texte à chaque « ** » prendrait des dizaines de secondes ici.
    for (const s of ['**a '.repeat(4000), '*a **b '.repeat(3000), '**x* '.repeat(3000)]) {
      const t0 = performance.now();
      mdInline(s);
      expect(performance.now() - t0).toBeLessThan(2000);
    }
  });

  test('code : contenu brut, doubles accents graves, espaces de bord retirés', () => {
    expect(mdInline('`a **b**`')).toEqual([{ k: 'code', t: 'a **b**' }]);
    expect(mdInline('`` a`b ``')).toEqual([{ k: 'code', t: 'a`b' }]);
  });

  test('pas d’italique au milieu d’un mot ni autour d’une espace', () => {
    expect(mdInline('snake_case_name')).toEqual([t('snake_case_name')]);
    expect(mdInline('2 * 3 * 4')).toEqual([t('2 * 3 * 4')]);
  });

  test('caractères échappés', () => {
    expect(mdInline('\\*pas en italique\\*')).toEqual([t('*pas en italique*')]);
  });

  test('liens : http(s) seulement, URL nue sans la ponctuation finale', () => {
    expect(mdInline('[doc](https://example.com/a)')).toEqual([{ k: 'a', href: 'https://example.com/a', c: [t('doc')] }]);
    expect(mdInline('[x](javascript:alert(1))')).toEqual([t('[x](javascript:alert(1))')]);
    expect(mdInline('voir https://example.com/b.')).toEqual([t('voir '), { k: 'a', href: 'https://example.com/b', c: [t('https://example.com/b')] }, t('.')]);
    expect(mdInline('xhttps://example.com')).toEqual([t('xhttps://example.com')]);
  });

  test('nom d’hôte sans « https:// » : extension connue, ou localhost et adresse IP avec leur port', () => {
    const hostAt = md.hostAt!;
    expect(hostAt('portal-br7.example.com dans Chrome')).toEqual({ len: 22, href: 'https://portal-br7.example.com' });
    expect(hostAt('example.com.')).toEqual({ len: 11, href: 'https://example.com' });
    expect(hostAt('example.fr:8443/a/b).')).toEqual({ len: 19, href: 'https://example.fr:8443/a/b' });
    expect(hostAt('example.org/wiki/A_(b), puis')).toEqual({ len: 22, href: 'https://example.org/wiki/A_(b)' });
    expect(hostAt('localhost:3000')).toEqual({ len: 14, href: 'http://localhost:3000' });
    expect(hostAt('127.0.0.1:8851/api/state')).toEqual({ len: 24, href: 'http://127.0.0.1:8851/api/state' });
    for (const s of ['app.js', 'config.json', 'README.md', 'console.info', 'this.app', 'localhost', '1.2.3.4', 'example.com.bak', 'example.community', 'java.io.Reader',
      'Example.com', 'nom.example.com@example.org', 'example', '.com', '', null])
      expect(hostAt(s)).toBe(null);
  });

  test('nom d’hôte dans le texte d’un message : un lien, sauf dans une adresse de courriel ou un chemin', () => {
    const a = (s: string, href: string) => ({ k: 'a', href, auto: true, c: [t(s)] });
    expect(mdInline('ouvre portal.example.com, puis localhost:3000.')).toEqual([t('ouvre '), a('portal.example.com', 'https://portal.example.com'), t(', puis '), a('localhost:3000', 'http://localhost:3000'), t('.')]);
    expect(mdInline('**example.com**')).toEqual([{ k: 'b', c: [a('example.com', 'https://example.com')] }]);
    for (const s of ['écrire à nom@example.com', 'dans docs/example.com', 'le fichier app.js', 'C:\\x\\example.com', 'x.example.community'])
      expect(mdInline(s)).toEqual([t(s)]);
    const mdPlain = load(grab('mdPlain'), ['mdPlain']).mdPlain!;
    expect(mdPlain(mdInline('voir example.com/a et [doc](https://example.com/b)'))).toBe('voir example.com/a et doc (https://example.com/b)');
  });

  test('une adresse entre accents graves est un lien, le reste du code ne l’est pas', () => {
    const codeUrl = load(grab('hostAt') + grab('codeUrl'), ['codeUrl']).codeUrl!;
    expect(codeUrl('https://portal-br7.example.com')).toBe('https://portal-br7.example.com');
    expect(codeUrl(' http://localhost:3000/a?b=(c)&d=1 ')).toBe('http://localhost:3000/a?b=(c)&d=1');
    expect(codeUrl('http://[::1]:8851/')).toBe('http://[::1]:8851/');
    expect(codeUrl('portal-br7.example.com')).toBe('https://portal-br7.example.com');
    expect(codeUrl('localhost:3000')).toBe('http://localhost:3000');
    expect(codeUrl('example.com/a/b.html?x=1')).toBe('https://example.com/a/b.html?x=1');
    for (const s of ['app.js', 'server/src/http.ts', 'example.com puis', 'localhost', 'curl https://example.com', 'https://example.com puis', 'javascript:alert(1)', 'file:///c:/x', 'https://', 'https://<hôte>/api', 'https://$HOST/api', '', null])
      expect(codeUrl(s)).toBe('');
  });

  test('écran du terminal : les adresses deviennent des liens, le texte autour est rendu tel quel', () => {
    const screenParts = load(grab('hostAt') + grab('screenParts'), ['screenParts']).screenParts!;
    expect(screenParts('● Ajoute portal-br7.example.com, puis localhost:3000/x. │'))
      .toEqual([{ t: '● Ajoute ' }, { t: 'portal-br7.example.com', href: 'https://portal-br7.example.com' }, { t: ', puis ' }, { t: 'localhost:3000/x', href: 'http://localhost:3000/x' }, { t: '. │' }]);
    for (const s of ['page/app.js et config.json', 'écrire à nom@example.com', 'version 1.2.3.4', 'docs/example.com'])
      expect(screenParts(s)).toEqual([{ t: s }]);
    const u = (s: string) => ({ t: s, href: s }), x = (s: string) => ({ t: s });
    expect(screenParts('● Ouvre https://example.com/a?b=1.\n  puis (https://example.com/c) │'))
      .toEqual([x('● Ouvre '), u('https://example.com/a?b=1'), x('.\n  puis ('), u('https://example.com/c'), x(') │')]);
    expect(screenParts('https://example.com/wiki/A_(b), http://[::1]:8851/x')).toEqual([u('https://example.com/wiki/A_(b)'), x(', '), u('http://[::1]:8851/x')]);
    expect(screenParts('│ https://example.com/x│')).toEqual([x('│ '), u('https://example.com/x'), x('│')]);
    for (const s of ['rien ici', 'xhttps://example.com', 'https://', 'https://<hôte>/a', 'javascript:alert(1)'])
      expect(screenParts(s)).toEqual([x(s)]);
    expect(screenParts('')).toEqual([]);
    expect(screenParts(null)).toEqual([]);
    const s = 'a https://example.com/b… c\nhttps://example.com/d';
    expect(screenParts(s).map((p: { t: string }) => p.t).join('')).toBe(s);
  });

  test('écran du terminal : la police se réduit pour que la console tienne, jamais sous 9 px', () => {
    const screenFit = load(grab('screenFit'), ['screenFit']).screenFit!;
    const line = (n: number) => 'x'.repeat(n), CW = 7;   // 7 px par caractère à 12 px
    // La console tient : 12 px, rien à couper.
    expect(screenFit(line(100) + '\n' + line(40), 700, CW)).toEqual({ size: 12, cols: 0 });
    expect(screenFit(line(60), 2000, CW)).toEqual({ size: 12, cols: 0 });
    // Plus large que le panneau : la police descend juste assez, et la ligne la plus longue tient.
    const f = screenFit('court\n' + line(120), 700, CW);
    expect(f).toEqual({ size: 10, cols: 0 });
    expect(120 * CW * f.size / 12).toBeLessThanOrEqual(700);
    const g = screenFit(line(133), 700, CW);
    expect(g.size).toBe(9); expect(g.cols).toBe(0); expect(133 * CW * g.size / 12).toBeLessThanOrEqual(700);
    // Trop large même à 9 px : on s'arrête à 9, les lignes se replient à ce qui tient.
    expect(screenFit(line(200), 700, CW)).toEqual({ size: 9, cols: 133 });
    // Rien à mesurer (écran vide, panneau masqué, police pas encore mesurée) : la taille normale.
    for (const a of [['', 700, CW], [null, 700, CW], [line(200), 0, CW], [line(200), 700, 0]] as const)
      expect(screenFit(...a)).toEqual({ size: 12, cols: 0 });
  });
});

describe('mdBlocks', () => {
  test('titres, filet, paragraphe sur plusieurs lignes, fins de ligne Windows', () => {
    expect(mdBlocks('# Titre #\r\n\r\nligne 1\r\nligne 2\r\n\r\n---\r\n### Sous-titre')).toEqual([
      { k: 'h', lv: 1, in: [t('Titre')] },
      { k: 'p', in: [t('ligne 1\nligne 2')] },
      { k: 'hr' },
      { k: 'h', lv: 3, in: [t('Sous-titre')] },
    ]);
  });

  test('bloc de code : langage, contenu brut, clôture absente', () => {
    expect(mdBlocks('```ts\nconst a = **1**;\n\n```\napres')).toEqual([{ k: 'code', lang: 'ts', t: 'const a = **1**;\n' }, { k: 'p', in: [t('apres')] }]);
    expect(mdBlocks('~~~\nsans fin')).toEqual([{ k: 'code', lang: '', t: 'sans fin' }]);
  });

  test('tableau : en-tête, lignes, barre verticale échappée', () => {
    expect(mdBlocks('| a | b |\n|---|:--:|\n| 1 | x \\| y |\n\nfin')).toEqual([
      { k: 'table', head: [[t('a')], [t('b')]], rows: [[[t('1')], [t('x | y')]]] },
      { k: 'p', in: [t('fin')] },
    ]);
  });

  test('citation, imbriquée', () => {
    expect(mdBlocks('> un\n> > deux')).toEqual([{ k: 'quote', c: [{ k: 'p', in: [t('un')] }, { k: 'quote', c: [{ k: 'p', in: [t('deux')] }] }] }]);
  });

  test('listes : puces, numéros, niveaux, ligne de suite', () => {
    expect(mdBlocks('- a\n  suite\n  - b\n3. c\n\npara')).toEqual([
      { k: 'list', items: [{ lv: 0, o: null, in: [t('a\nsuite')] }, { lv: 1, o: null, in: [t('b')] }, { lv: 0, o: 3, in: [t('c')] }] },
      { k: 'p', in: [t('para')] },
    ]);
  });

  test('un paragraphe s’arrête au début d’un autre bloc', () => {
    expect(mdBlocks('texte\n## Titre')).toEqual([{ k: 'p', in: [t('texte')] }, { k: 'h', lv: 2, in: [t('Titre')] }]);
  });

  test('rien, ou null', () => {
    expect(mdBlocks('')).toEqual([]);
    expect(mdBlocks(null)).toEqual([]);
    expect(mdBlocks('\n  \n')).toEqual([]);
  });
});

// ───── Échanges d'une demande ─────
const hdExchangeRows = load(grabConst('HD_TYPE_FR') + grab('hdExchangeRows'), ['hdExchangeRows']).hdExchangeRows!;

describe('hdExchangeRows', () => {
  test('le plus récent en haut : la liste reçue (du plus ancien au plus récent) est retournée', () => {
    expect(hdExchangeRows([{ author: 'a', text: 'premier' }, { author: 'a', text: 'deuxième' }, { author: 'a', text: 'dernier' }]).map((r: any) => r.text))
      .toEqual(['dernier', 'deuxième', 'premier']);
  });
  test('une ligne par échange : date, auteur, nature, pièces jointes ; le demandeur est marqué', () => {
    const rows = hdExchangeRows([
      { id: 3, type: 'InternalNote', date: null, author: null, requester: false, teams: true, files: 1, text: '' },
      { id: 2, type: 'InternalNote', date: '2026-11-20T10:15:00+01:00', author: 'sam', requester: false, teams: false, files: 2, text: 'Vu' },
      { id: 1, type: 'PublicResponse', date: '2026-11-20T09:05:00', author: 'Alex Martin', requester: true, teams: false, files: 0, text: 'Bonjour' },
    ]);
    expect(rows[0].head).toMatch(/^20\/11 \d\d:05 · Alex Martin \(demandeur\) · réponse$/);
    expect(rows[0]).toMatchObject({ text: 'Bonjour', mine: true });
    expect(rows[1].head).toMatch(/^20\/11 \d\d:15 · sam · note interne · 2 pièces jointes$/);
    expect(rows[2]).toEqual({ head: 'inconnu · Teams · 1 pièce jointe', text: '', mine: false });
  });
  test('nature inconnue gardée telle quelle ; rien ⇒ aucune ligne', () => {
    expect(hdExchangeRows([{ type: 'Call', author: 'a', text: 't' }])[0].head).toBe('a · Call');
    expect(hdExchangeRows(null)).toEqual([]);
  });
});

// ───── Ce qui a été développé pour la demande ─────
const devRecapOf = load(grab('devRecapOf'), ['devRecapOf']).devRecapOf!;
const devDescText = load(grab('devDescText'), ['devDescText']).devDescText!;

describe('devRecapOf', () => {
  const f = (...names: string[]) => names.map((name) => ({ name, size: 1 }));
  test('le dernier run terminé qui a écrit une description, avec son compte rendu', () => {
    const runs = [
      { dir: 'HD-111111\\d1-dev', at: 10, phase: 'dev', files: f('pr.md', 'result.md') },
      { dir: 'HD-111111\\d2-relecture', at: 20, phase: 'relecture', files: f('pr-body.md', 'result.md') },
      { dir: 'HD-111111\\d3-reprise', at: 30, phase: 'reprise', files: f('pr.md', 'result.md') },
      { dir: 'HD-111111\\d4-relecture', at: 40, phase: 'relecture', files: f('pr-body.md') },
      { dir: 'HD-111111\\d5-reprise', at: 50, phase: 'reprise', running: true, files: f('pr.md') },
    ];
    expect(devRecapOf(runs)).toEqual({ dir: 'HD-111111\\d3-reprise', phase: 'reprise', at: 30, desc: 'pr.md', recap: 'result.md' });
  });
  test('description sans compte rendu ; à défaut la copie reçue par une relecture ; sinon rien', () => {
    expect(devRecapOf([{ dir: 'a', at: 1, phase: 'dev', files: f('pr.md') }])).toMatchObject({ desc: 'pr.md', recap: null });
    expect(devRecapOf([{ dir: 'a', at: 1, phase: 'relecture', files: f('pr-body.md', 'result.md') }, { dir: 'b', at: 2, phase: 'merge', files: f('steps.json') }]))
      .toEqual({ dir: 'a', phase: 'relecture', at: 1, desc: 'pr-body.md', recap: null });
    expect(devRecapOf([{ dir: 'a', at: 1, phase: 'diagnostic', files: f('result.md', 'note.html') }])).toBeNull();
    expect(devRecapOf(null)).toBeNull();
  });
});
// ───── Ce qui a été diagnostiqué pour la demande ─────
const diagRecapOf = load(grab('diagRecapOf'), ['diagRecapOf']).diagRecapOf!;

describe('diagRecapOf', () => {
  const f = (...names: string[]) => names.map((name) => ({ name, size: 1 }));
  const runs = [
    { dir: 'HD-111111\d1-diag', at: 10, phase: 'diagnostic', files: f('result.md', 'note.html') },
    { dir: 'HD-111111\d2-suite', at: 20, phase: 'suite', files: f('result.md', 'note.html') },
    { dir: 'HD-111111\d3-dev', at: 30, phase: 'dev', files: f('pr.md', 'devnote.html') },
    { dir: 'HD-111111\d4-suite', at: 40, phase: 'suite', running: true, files: f('note.html') },
  ];
  test('le dernier diagnostic (ou sa suite) terminé qui a écrit une note', () => {
    expect(diagRecapOf(runs, 'HD-111111\d3-dev')).toEqual({ dir: 'HD-111111\d2-suite', phase: 'suite', at: 20, note: 'note.html' });
  });
  test('rien quand ce diagnostic est déjà le run affiché, sans note, ou sans run', () => {
    expect(diagRecapOf(runs, 'HD-111111\d2-suite')).toBeNull();
    expect(diagRecapOf([{ dir: 'a', at: 1, phase: 'diagnostic', files: f('result.md') }], 'b')).toBeNull();
    expect(diagRecapOf([{ dir: 'a', at: 1, phase: 'dev', files: f('note.html') }], 'b')).toBeNull();
    expect(diagRecapOf(null, null)).toBeNull();
  });
});
// ───── Onglets du détail d'une demande et cartes de « Pour décider » ─────
const mdStart = load(grab('mdStart'), ['mdStart']).mdStart!;
const htmlMd = load(grab('htmlMd'), ['htmlMd']).htmlMd!;
const diffCounts = load(grab('diffCounts'), ['diffCounts']).diffCounts!;
const reviewRecapOf = load(grab('reviewRecapOf'), ['reviewRecapOf']).reviewRecapOf!;
const devDiffOf = load(grab('devDiffOf'), ['devDiffOf']).devDiffOf!;
const rdTabOf = load(grab('rdTabOf'), ['rdTabOf']).rdTabOf!;

describe('mdStart', () => {
  const para = (n: number): string => Array.from({ length: n }, (_, i) => 'Phrase numéro ' + (i + 1) + ' du paragraphe, assez longue pour compter.').join(' ');
  test('un titre en tête : la première section, sans son titre, et il reste à lire', () => {
    const s = mdStart('# fix: le titre de la PR\n\n## En bref\n\n' + para(3) + '\n\n## Ce qui change\n\nLa suite.');
    expect(s).toEqual({ text: para(3), cut: true });
  });
  test('aucun titre : le début du texte ; un texte court tient en entier', () => {
    expect(mdStart(para(3) + '\n\nSecond paragraphe.')).toEqual({ text: para(3) + '\n\nSecond paragraphe.', cut: false });
    expect(mdStart('Une ligne.')).toEqual({ text: 'Une ligne.', cut: false });
  });
  test('une liste sous une ligne toute en gras : la ligne en gras tient lieu de titre', () => {
    const items = ['- Premier point, avec ce que fait le correctif et pourquoi il tient en un seul endroit.', '- Deuxième point : le risque qui reste.', '- Troisième point.'];
    const s = mdStart('## Relecture — HD-111111\n\n**En bref**\n' + items.join('\n') + '\n\n### Points vérifiés\n- autre');
    expect(s).toEqual({ text: items.join('\n'), cut: true });
  });
  test('une salutation avant le premier titre n’est pas la matière : on prend la section suivante', () => {
    const body = '- ' + para(2) + '\n- Deuxième point.';
    expect(mdStart('Bonjour, merci pour votre retour.\n\n**En bref**\n\n' + body + '\n\n**Détail**\n\nSuite.').text).toBe(body);
  });
  test('aucune section assez longue : tout le texte, sans ses titres', () => {
    expect(mdStart('# Titre\n\nCourt.\n\n## Suite\n\nCourt aussi.')).toEqual({ text: 'Court.\n\nCourt aussi.', cut: false });
  });
  test('trop de lignes : coupé entre deux lignes', () => {
    expect(mdStart(Array.from({ length: 9 }, (_, i) => '- point ' + (i + 1) + ' de la liste, avec un peu de texte').join('\n')).text.split('\n').length).toBe(6);   // la borne par défaut
    const lines = Array.from({ length: 12 }, (_, i) => '- point ' + (i + 1) + ' de la liste, avec un peu de texte');
    const s = mdStart(lines.join('\n'), 5);
    expect(s).toEqual({ text: lines.slice(0, 5).join('\n'), cut: true });
  });
  test('trop de caractères : la ligne qui déborde n’est pas prise', () => {
    const a = '- ' + 'a'.repeat(150), b = '- ' + 'b'.repeat(150), c = '- ' + 'c'.repeat(150);
    expect(mdStart([a, b, c].join('\n'), 8, 320)).toEqual({ text: [a, b].join('\n'), cut: true });
  });
  test('un premier paragraphe plus long que la borne : coupé à la fin d’une phrase, sinon d’un mot', () => {
    const s = mdStart(para(40), 8, 300);
    expect(s.cut).toBe(true);
    expect(s.text.length).toBeLessThanOrEqual(302);
    expect(s.text).toMatch(/pour compter\. …$/);
    const w = mdStart(Array.from({ length: 80 }, () => 'mot').join(' '), 8, 100);
    expect(w.text).toMatch(/mot…$/);
    expect(w.text.length).toBeLessThanOrEqual(101);
  });
  test('un « # » dans un bloc de code n’est pas un titre ; un bloc coupé est refermé', () => {
    const code = '```sh\n# un commentaire\n' + Array.from({ length: 6 }, (_, i) => 'commande ' + i + ' --avec une option longue').join('\n') + '\n```';
    expect(mdStart('## Test\n\n' + code + '\n\n## Suite\n\nfin', 20).text).toBe(code);
    const s = mdStart('## Test\n\n' + code, 4);
    expect(s.cut).toBe(true);
    expect(s.text.split('\n').at(-1)).toBe('```');
    expect(s.text.split('\n').filter((l: string) => l.startsWith('```')).length).toBe(2);
  });
  test('vide, blanc, titres seuls ou absent : rien', () => {
    for (const t of ['', '  \n\n ', '# Titre\n\n## Autre', null, undefined]) expect(mdStart(t)).toEqual({ text: '', cut: false });
  });
  test('fins de ligne Windows', () => {
    expect(mdStart('# Titre\r\n\r\n' + para(3) + '\r\n').text).toBe(para(3));
  });
});

describe('htmlMd', () => {
  test('paragraphes, liste, gras et code : le texte d’une note, en markdown simple', () => {
    const html = '<p>Bonjour,</p>\n<p><strong>⚡ En bref</strong></p>\n<ul>\n<li>Premier <strong>point</strong> avec <code>un_nom</code>.</li>\n<li>Second&nbsp;point &amp; fin.</li>\n</ul>\n<p><b>Détail</b></p><p>Ligne une<br>ligne deux</p>';
    expect(htmlMd(html)).toBe('Bonjour,\n\n**⚡ En bref**\n\n- Premier **point** avec `un_nom`.\n- Second point & fin.\n\n**Détail**\n\nLigne une\nligne deux');
  });
  test('titres, liens, entités, style et commentaires', () => {
    expect(htmlMd('<style>p{color:red}</style><!-- note --><h2 class="x">Cause</h2><p>Voir <a href="https://example.com/a?b=1&amp;c=2">la page</a> : 3 &lt; 5, l&#39;export &#x2192; &eacute;chec &inconnue;.</p>'))
      .toBe('## Cause\n\nVoir la page : 3 < 5, l\'export → échec &inconnue;.');
    expect(htmlMd('&amp;lt;')).toBe('&lt;');
  });
  test('avec mdStart : le début d’une note, sans sa salutation ni son titre en gras', () => {
    const li = '<li>Un point assez long pour compter comme de la matière, avec ce qui a été trouvé.</li>';
    expect(mdStart(htmlMd('<p>Bonjour,</p><p><strong>En bref</strong></p><ul>' + li + li + '</ul><p><strong>Détail</strong></p><p>Suite.</p>')))
      .toEqual({ text: Array(2).fill('- Un point assez long pour compter comme de la matière, avec ce qui a été trouvé.').join('\n'), cut: true });
  });
  test('vide ou absent : rien', () => {
    expect(htmlMd('')).toBe('');
    expect(htmlMd(null)).toBe('');
  });
});

describe('diffCounts', () => {
  const diff = ['diff --git a/src/a.ts b/src/a.ts', 'index 111..222 100644', '--- a/src/a.ts', '+++ b/src/a.ts', '@@ -1,3 +1,4 @@', ' const a = 1;', '-const b = 2;', '+const b = 3;', '+const c = 4;',
    'diff --git a/q.sql b/q.sql', 'new file mode 100644', '--- /dev/null', '+++ b/q.sql', '@@ -0,0 +1,2 @@', '+-- un commentaire', '+select 1;',
    'diff --git a/old.sql b/old.sql', 'deleted file mode 100644', '--- a/old.sql', '+++ /dev/null', '@@ -1,1 +0,0 @@', '--- une ligne de code retirée qui commence par deux tirets'].join('\n');
  test('fichiers, lignes ajoutées et retirées — les en-têtes « --- » et « +++ » ne comptent pas', () => {
    expect(diffCounts(diff)).toEqual({ files: 3, added: 4, removed: 2 });
  });
  test('ce qui n’est pas un diff, ou rien : null', () => {
    expect(diffCounts('+ une liste\n- en markdown')).toBeNull();
    expect(diffCounts('')).toBeNull();
    expect(diffCounts(null)).toBeNull();
  });
});

describe('reviewRecapOf', () => {
  const f = (...names: string[]) => names.map((name) => ({ name, size: 1 }));
  test('la dernière relecture terminée, et le fichier où la lire : review.md, sinon sa note', () => {
    const runs = [
      { dir: 'HD-111111\\d1-dev', at: 10, phase: 'dev', files: f('pr.md') },
      { dir: 'HD-111111\\d2-relecture', at: 20, phase: 'relecture', files: f('devnote.html', 'review.md', 'pr.diff') },
      { dir: 'HD-111111\\d3-relecture', at: 30, phase: 'relecture', files: f('devnote.html') },
      { dir: 'HD-111111\\d4-relecture', at: 40, phase: 'relecture', running: true, files: f('review.md') },
    ];
    expect(reviewRecapOf(runs)).toEqual({ dir: 'HD-111111\\d3-relecture', phase: 'relecture', at: 30, text: 'devnote.html' });
    expect(reviewRecapOf(runs.slice(0, 2))).toEqual({ dir: 'HD-111111\\d2-relecture', phase: 'relecture', at: 20, text: 'review.md' });
  });
  test('relecture sans fichier : le verdict seul ; aucune relecture : rien', () => {
    expect(reviewRecapOf([{ dir: 'a', at: 1, phase: 'relecture', files: f('prompt.txt') }])).toMatchObject({ dir: 'a', text: null });
    expect(reviewRecapOf([{ dir: 'a', at: 1, phase: 'dev', files: f('review.md') }])).toBeNull();
    expect(reviewRecapOf(null)).toBeNull();
  });
});

describe('devDiffOf', () => {
  const dev = { dir: 'd2-dev', at: 20 };
  test('le pr.diff de la relecture qui a suivi le développement ; à défaut son propre diff.patch', () => {
    const runs = [
      { dir: 'd1-relecture', at: 10, phase: 'relecture', files: [{ name: 'pr.diff', size: 10 }] },
      { dir: 'd2-dev', at: 20, phase: 'dev', files: [{ name: 'pr.md', size: 10 }, { name: 'diff.patch', size: 10 }] },
      { dir: 'd3-relecture', at: 30, phase: 'relecture', files: [{ name: 'pr.diff', size: 10 }] },
      { dir: 'd4-relecture', at: 40, phase: 'relecture', running: true, files: [{ name: 'pr.diff', size: 10 }] },
    ];
    expect(devDiffOf(runs, dev)).toEqual({ dir: 'd3-relecture', name: 'pr.diff' });
    expect(devDiffOf(runs.slice(0, 2), dev)).toEqual({ dir: 'd2-dev', name: 'diff.patch' });
  });
  test('diff trop gros, absent, ou pas de développement : rien', () => {
    expect(devDiffOf([{ dir: 'd2-dev', at: 20, phase: 'dev', files: [{ name: 'diff.patch', size: 3e6 }] }], dev)).toBeNull();
    expect(devDiffOf([{ dir: 'd2-dev', at: 20, phase: 'dev', files: [{ name: 'pr.md', size: 1 }] }], dev)).toBeNull();
    expect(devDiffOf([{ dir: 'd2-dev', at: 20, phase: 'dev', files: [{ name: 'diff.patch', size: 1 }] }], null)).toBeNull();
  });
});

describe('rdTabOf', () => {
  test('la main à l’utilisateur : « Pour décider », quel que soit le dernier onglet choisi', () => {
    expect(rdTabOf('user', false, 'run', true)).toBe('decide');
    expect(rdTabOf('user', true, undefined, true)).toBe('decide');
  });
  test('un run tourne : le run', () => {
    expect(rdTabOf('launcher', true, 'talk', true)).toBe('run');
  });
  test('sinon le dernier onglet choisi pour la demande ; à défaut « Pour décider » s’il y a de quoi lire', () => {
    expect(rdTabOf('done', false, 'talk', true)).toBe('talk');
    expect(rdTabOf('done', false, undefined, true)).toBe('decide');
    expect(rdTabOf('done', false, 'inconnu', true)).toBe('decide');
  });
  test('rien à lire encore : le run, même quand la main est à l’utilisateur', () => {
    expect(rdTabOf('launcher', true, undefined, false)).toBe('run');
    expect(rdTabOf('user', false, undefined, false)).toBe('run');
    expect(rdTabOf(undefined, false, undefined, false)).toBe('run');
  });
});

describe('rdTabsStick', () => {
  const rdTabsStick = load(grabConst('RD_TABS_MAX') + grab('rdTabsStick'), ['rdTabsStick']).rdTabsStick!;
  test('la barre d’onglets colle tant que le bloc collant entier reste sous 45 % de la zone', () => {
    expect(rdTabsStick(317, 36, 1000)).toBe(true);
    expect(rdTabsStick(317, 36, 690)).toBe(false);
    expect(rdTabsStick(0, 36, 690)).toBe(true);
    expect(rdTabsStick(100, 0, 690)).toBe(false);
  });
});

describe('onglets du détail d’une demande', () => {
  const tabs = /\nconst RD_TABS = \[([^\]]*)\];/.exec(js)![1]!.match(/'[^']+'/g)!.map((s) => s.slice(1, -1));
  const paneOf = [.../(\w+):'(\w+)'/g[Symbol.matchAll](/\nconst RD_PANE_OF = \{([^}]*)\};/.exec(js)![1]!)].map((m) => [m[1]!, m[2]!]);
  test('chaque bloc rangé va dans un onglet qui existe, et le détail le construit sous cet identifiant', () => {
    expect(tabs).toEqual(['decide', 'talk', 'req', 'run']);
    expect(paneOf.length).toBeGreaterThan(5);
    for (const [id, tab] of paneOf) {
      expect(tabs, id).toContain(tab);
      expect(js, id).toMatch(new RegExp("\\.id = '" + id + "'"));
    }
  });
  test('le détail range son corps en onglets, choisit l’onglet avant de le construire, et remplit « Pour décider » à chaque passe', () => {
    const body = grab('renderRunDetail');
    expect(body.indexOf('rdOpen(it, detailKey)')).toBeGreaterThan(-1);
    expect(body.indexOf('rdOpen(it, detailKey)')).toBeLessThan(body.indexOf('detailKey = dk'));
    expect(body.indexOf('rdPanes(it)')).toBeGreaterThan(body.indexOf("ob.id = 'orders'"));
    expect(body.indexOf('rdPanes(it)')).toBeLessThan(body.indexOf('watchRunStick()'));
    expect(body).toContain('fillDecide(it)');
  });
  test('désigner un run montre son onglet : chronologie, run d’une décision, run de livraison, run précis', () => {
    expect(grab('renderTimeline')).toMatch(/row\.onclick = \(\) => \{[^\n]*rdShowTab\(it\.key, 'run'\)/);
    expect(grab('openRunAt')).toContain("rdShowTab(it.key, 'run')");
    // Le parcours : l'onglet avant le défilement, qui ne mesure rien dans un onglet caché.
    const rail = grab('renderRail');
    expect(rail.indexOf("rdShowTab(it.key, 'run')")).toBeGreaterThan(-1);
    expect(rail.indexOf("rdShowTab(it.key, 'run')")).toBeLessThan(rail.indexOf('railReveal()'));
    expect(grab('railReveal')).toContain('!t.offsetParent');
    expect((js.match(/runPick\.set\(it\.key, \w+(\.\w+)?\); runFile = null; rdShowTab\(it\.key, 'run'\)/g) ?? []).length).toBe(3);
  });
});
describe('devDescText', () => {
  test('la première ligne de pr.md devient un titre ; un texte déjà titré ou un autre fichier restent tels quels', () => {
    expect(devDescText('pr.md', 'fix: le titre\n\n## Le besoin')).toBe('# fix: le titre\n\n## Le besoin');
    expect(devDescText('pr.md', '\n# déjà un titre')).toBe('# déjà un titre');
    expect(devDescText('pr-body.md', 'texte')).toBe('texte');
    expect(devDescText('pr.md', null)).toBe('');
  });
});

// ───── Livraison demandée, pas encore prise par le lanceur (pastille en bout de frise) ─────
const pendingDelivery = load(grab('pendingDelivery'), ['pendingDelivery']).pendingDelivery!;

describe('pendingDelivery', () => {
  const runs = [{ run: { phase: 'reprise', at: NOW - 30 * MIN } }, { run: { phase: 'merge', at: NOW - 2 * HOUR } }];
  test('livraison demandée sans run de livraison depuis : pastille à l’heure de la demande', () => {
    expect(pendingDelivery(runs, { stage: 'delivering', since: NOW })).toEqual({ at: NOW });
    expect(pendingDelivery([], { stage: 'delivering' })).toEqual({ at: null });
  });
  test('le run de livraison a démarré, ou autre étape : plus de pastille', () => {
    expect(pendingDelivery([...runs, { run: { phase: 'merge', at: NOW + 20_000 } }], { stage: 'delivering', since: NOW })).toBeNull();
    expect(pendingDelivery(runs, { stage: 'pr-awaiting-approval', since: NOW })).toBeNull();
    expect(pendingDelivery(runs, null)).toBeNull();
  });
});

// ───── Verdict d'un run en clair (frise des runs d'une demande) ─────
const runVerdict = load(grab('runVerdict'), ['runVerdict']).runVerdict!;

describe('runVerdict', () => {
  test('en cours : sablier, quel que soit le résultat déjà écrit', () => {
    expect(runVerdict({ running: true, outcome: 'ready', verdict: 'ok' })).toEqual({ icon: '⏳', text: 'en cours', look: 'busy' });
  });
  test('le verdict prime sur « ready », pour le mot comme pour la couleur : non concluant en orange, OK en violet', () => {
    expect(runVerdict({ outcome: 'ready', verdict: 'inconclusive' })).toEqual({ icon: '❔', text: 'non concluant', look: 'ask' });
    expect(runVerdict({ outcome: 'ready', verdict: 'ok' })).toEqual({ icon: '✅', text: 'OK', look: 'done' });
    expect(runVerdict({ outcome: 'posted', verdict: 'a-reprendre' })).toEqual({ icon: '🔁', text: 'à reprendre', look: 'ask' });
    expect(runVerdict({ outcome: 'ready', verdict: 'KO' })).toEqual({ icon: '❌', text: 'KO', look: 'waiting' });
  });
  test('un résultat en échec l’emporte et garde son code', () => {
    expect(runVerdict({ outcome: 'timeout', verdict: 'ok' })).toEqual({ icon: '❌', text: 'échec (timeout)', look: 'waiting' });
  });
  test('sans verdict : terminé si le résultat est bon, sinon le code brut', () => {
    expect(runVerdict({ outcome: 'pr-open' })).toEqual({ icon: '✅', text: 'terminé', look: 'done' });
    expect(runVerdict({ outcome: 'skipped' })).toEqual({ icon: '•', text: 'skipped', look: null });
    expect(runVerdict({ outcome: 'ready', verdict: 'bizarre' })).toEqual({ icon: '•', text: 'ready · bizarre', look: null });
    expect(runVerdict({})).toEqual({ icon: '•', text: '—', look: null });
    expect(runVerdict({ phase: 'go' })).toEqual({ icon: '▶', text: 'feu vert donné', look: 'done', named: true });
    expect(runVerdict({ phase: 'go', outcome: 'error' })).toEqual({ icon: '❌', text: 'échec (error)', look: 'waiting' });
  });
});

// ───── Pourquoi un run n'a pas abouti : la ligne sous le run, dans la chronologie ─────
const runWhy = load(grab('runWhy'), ['runWhy']).runWhy!;

describe('runWhy', () => {
  test('un run abandonné se dit « abandonné », pas « échec », et porte le motif du lanceur', () => {
    const run = { phase: 'dev', outcome: 'abandon', detail: 'Le correctif est déjà en production.' };
    expect(runVerdict(run)).toEqual({ icon: '🛑', text: 'abandonné', look: 'waiting' });
    expect(runVerdict({ outcome: 'abandoned' })).toEqual({ icon: '🛑', text: 'abandonné', look: 'waiting' });
    expect(runWhy(run, 'waiting')).toEqual(['Le lanceur : Le correctif est déjà en production.']);
    expect(runWhy({ outcome: 'timeout', detail: 'délai dépassé' }, 'waiting')).toEqual(['Le lanceur : délai dépassé']);
    expect(runWhy({ outcome: 'skipped', detail: 'rien à faire' }, null)).toEqual(['Le lanceur : rien à faire']);
  });
  test('rien sous une réussite, un run en cours ou un run sans motif', () => {
    expect(runWhy({ outcome: 'posted', detail: 'note posée' }, 'done')).toEqual([]);
    expect(runWhy({ running: true, detail: 'x', repair: { outcome: 'abandoned' } }, 'busy')).toEqual([]);
    expect(runWhy({ outcome: 'abandon' }, 'waiting')).toEqual([]);
    expect(runWhy(null, 'waiting')).toEqual([]);
  });
  test('un run « terminé » dont la réparation a été abandonnée : ce qui a échoué et ce qu’elle a conclu', () => {
    const repair = { outcome: 'abandoned', reason: 'build en échec (code 1)', detail: 'le rouge vient de l’environnement' };
    expect(runWhy({ outcome: 'ready', repair }, 'done')).toEqual(['⚠ Contrôles en échec, réparation abandonnée — build en échec (code 1) — le rouge vient de l’environnement']);
    expect(runWhy({ outcome: 'ready', repair: { outcome: 'abandoned', reason: '', detail: '' } }, 'done')).toEqual(['⚠ Contrôles en échec, réparation abandonnée']);
    expect(runWhy({ outcome: 'ready', repair: { outcome: 'repaired', reason: 'build en échec', detail: '' } }, 'done')).toEqual([]);
  });
  test('un run « terminé » que le lanceur a classé sans suite : dit, avec le motif', () => {
    expect(runWhy({ outcome: 'ready', ended: 'abandoned', detail: 'test non exécutable sur le poste' }, 'done')).toEqual(['⚠ Terminé, mais rien de livré — test non exécutable sur le poste']);
    expect(runWhy({ outcome: 'ready', ended: 'failed', detail: 'processus arrêté' }, 'done')).toEqual(['⚠ Terminé, mais rien de livré — processus arrêté']);
    expect(runWhy({ outcome: 'ready', ended: 'in-production', detail: 'note' }, 'done')).toEqual([]);
    expect(runWhy({ outcome: 'ready', ended: 'abandoned' }, 'done')).toEqual([]);
  });
  test('réparation abandonnée : une seule ligne, elle porte déjà le motif', () => {
    const repair = { outcome: 'abandoned', reason: 'build en échec', detail: 'environnement' };
    expect(runWhy({ outcome: 'abandon', ended: 'abandoned', detail: 'build en échec — non réparé', repair }, 'waiting')).toEqual(['⚠ Contrôles en échec, réparation abandonnée — build en échec — environnement']);
  });
});

// ───── Validations métier d'une demande ─────
const hdValidations = load(grab('hdValidations'), ['hdValidations']).hdValidations!;

describe('hdValidations', () => {
  test('toutes sessions confondues, « HD-n » ou « n », de la plus ancienne à la plus récente ; les autres tickets écartés', () => {
    const all = {
      s1: { items: [{ q: 'Q1', hd: 'HD-111111', at: 30 }, { q: 'Q2', hd: null, at: 10 }] },
      s2: { items: [{ q: 'Q1', hd: '111111', at: 20 }, { q: 'Q3', hd: 'HD-222222', at: 5 }] },
    };
    expect(hdValidations(all, '111111').map((i: { sessionId: string; q: string }) => i.sessionId + ':' + i.q)).toEqual(['s2:Q1', 's1:Q1']);
    expect(hdValidations(all, '1111')).toEqual([]);
  });
  test('plusieurs personnes sur une question : elle est du ticket dès qu’une des décisions l’est', () => {
    const all = { s1: { items: [{ q: 'Q1', hd: null, at: 1, answers: [{ hd: 'HD-111111' }, { hd: null }] }, { q: 'Q2', hd: 'HD-222222', at: 2, answers: [{ hd: 'HD-222222' }, null] }] } };
    expect(hdValidations(all, '111111').map((i: { q: string }) => i.q)).toEqual(['Q1']);
  });
  test('rien de lisible ⇒ aucune', () => {
    expect(hdValidations(null, '1')).toEqual([]);
    expect(hdValidations({ s: null, t: { items: 'x' } }, '1')).toEqual([]);
  });
});

const valsFoldSig = load(grab('valsFoldSig'), ['valsFoldSig']).valsFoldSig!;

describe('valsFoldSig', () => {
  const a = { sessionId: 's1', q: 'Q1', state: 'tranchee', decision: 'valide', at: 10 };
  test('mêmes décisions ⇒ même signature : le bloc replié le reste', () => {
    expect(valsFoldSig([a])).toBe(valsFoldSig([{ ...a, quote: 'autre citation' }]));
  });
  test('décision nouvelle, modifiée ou retirée ⇒ signature différente : le bloc se rouvre', () => {
    const s = valsFoldSig([a]);
    expect(valsFoldSig([a, { ...a, q: 'Q2' }])).not.toBe(s);
    expect(valsFoldSig([{ ...a, decision: 'refuse', at: 20 }])).not.toBe(s);
    expect(valsFoldSig([{ ...a, withdrawn: true }])).not.toBe(s);
    expect(valsFoldSig([{ ...a, key: 'Q1~2' }])).not.toBe(s);   // même identifiant, autre question
  });
  test('rien de lisible ⇒ signature vide', () => {
    expect(valsFoldSig(null)).toBe('');
  });
});

const valGroups = load(grab('valGroups'), ['valGroups']).valGroups!;

describe('valGroups', () => {
  const q = (n: string, more: object) => ({ sessionId: 's1', q: n, ...more });
  const keys = (items: unknown) => valGroups(items).map((g: { key: string; items: { q: string }[] }) => g.key + ':' + g.items.map((i) => i.q).join(','));
  test('à traiter d’abord, tranchées ensuite, retirées en dernier, dans l’ordre reçu', () => {
    const items = [q('Q1', { state: 'tranchee', decision: 'valide' }), q('Q2', { state: 'attendue' }), q('Q3', { state: 'tranchee', decision: 'valide', withdrawn: true }),
      q('Q4', { state: 'a-preciser', decision: 'a-preciser' }), q('Q5', { state: 'non-qualifiee' }), q('Q6', { state: 'tranchee', decision: 'refuse' }), q('Q7', { state: 'sans-reponse' })];
    expect(keys(items)).toEqual(['todo:Q2,Q4,Q5,Q7', 'done:Q1,Q6', 'gone:Q3']);
    expect(valGroups(items).map((g: { label: string }) => g.label)).toEqual(['À traiter', 'Tranchées', 'Retirées']);
  });
  test('un groupe vide est omis ; rien de lisible ⇒ aucun groupe', () => {
    expect(keys([q('Q1', { state: 'tranchee' })])).toEqual(['done:Q1']);
    expect(keys([q('Q1', { state: 'retiree' }), null])).toEqual(['gone:Q1']);
    expect(valGroups(null)).toEqual([]);
  });
});

// ───── Liste épurée : un signal réduit à son pictogramme ─────
describe('sigShort', () => {
  const sigShort = load(grab('sigShort'), ['sigShort']).sigShort!;

  test('le pictogramme seul quand le texte ne compte rien', () => {
    expect(sigShort('⏳ attend Camille depuis 3 h')).toBe('⏳');
    expect(sigShort('🌐 navigateur sur un autre poste', 1)).toBe('🌐');
  });

  test('le nombre qui suit le pictogramme est gardé', () => {
    expect(sigShort('📌 8 points')).toBe('📌 8');
    expect(sigShort('🔌 5 MCP déconnectés')).toBe('🔌 5');
    expect(sigShort('✅ 1 validée · 1 à préciser')).toBe('✅ 1');
  });

  test('une ligne qui en résume plusieurs dit combien, et non le nombre de son texte', () => {
    expect(sigShort('⏳ attend HD-111111 depuis 2 j', 3)).toBe('⏳ 3');
    expect(sigShort('⏰ 2 tâches', 4)).toBe('⏰ 4');
  });

  test('un nombre collé à autre chose n’est pas un compte ; rien à lire : rien', () => {
    expect(sigShort('🚩 2fa-login éteint')).toBe('🚩');
    expect(sigShort('')).toBe('');
    expect(sigShort(null)).toBe('');
  });

  test('un texte sans pictogramme en tête reste entier', () => {
    expect(sigShort('ancien compte')).toBe('ancien compte');
    expect(sigShort('↻ relance en fin de tour')).toBe('↻');
  });
});

// ───── Réglages d'affichage (bouton Aa) ─────
const disp = load(grabConst('DISPLAY_STEPS') + grabConst('DISPLAY_DEFAULT') + grab('displayPrefs'), ['displayPrefs', 'DISPLAY_DEFAULT']);
const displayPrefs = disp.displayPrefs!;

describe('displayPrefs', () => {
  const DEF = { size: 1, sub: 1, theme: 'auto', density: 'normal', list: 'simple', sound: 'off', dictation: 'off', tabs: 'on' };

  test('rien de gardé, JSON abîmé ou valeur qui n’est pas un objet : réglages par défaut', () => {
    for (const raw of [null, undefined, '', '{pas du json', '42', '"sombre"', 'null', []]) expect(displayPrefs(raw)).toEqual(DEF);
  });

  test('un réglage gardé valide est repris, depuis le texte de localStorage comme depuis un objet', () => {
    const p = { size: 1.25, sub: 1.2, theme: 'dark', density: 'compact', list: 'full', sound: 'on', dictation: 'on', tabs: 'off' };
    expect(displayPrefs(JSON.stringify(p))).toEqual(p);
    expect(displayPrefs(p)).toEqual(p);
  });

  test('chaque valeur inconnue retombe seule sur sa valeur par défaut, les clés en trop sont ignorées', () => {
    expect(displayPrefs({ size: 3, sub: '1.2', theme: 'light', density: 'serré', autre: 1 })).toEqual({ ...DEF, theme: 'light' });
  });

  test('le résultat est une copie : le modifier ne touche pas aux valeurs par défaut', () => {
    displayPrefs(null).size = 1.1;
    expect(disp.DISPLAY_DEFAULT).toEqual(DEF);
  });
});

// ───── Son des notifications ─────
describe('soundDue', () => {
  const soundDue = load(grabConst('SOUND_FRESH_MS') + grab('soundDue'), ['soundDue']).soundDue!;
  const NOW = 1_000_000, n = (kind: string, ago: number) => ({ kind, at: NOW - ago });

  test('une session qui attend passe devant une session qui a fini ; l’heure de la plus récente est retenue', () => {
    expect(soundDue([n('done', 3000)], 0, NOW)).toEqual({ kind: 'done', upTo: NOW - 3000 });
    expect(soundDue([n('waiting', 5000), n('done', 3000)], 0, NOW)).toEqual({ kind: 'waiting', upTo: NOW - 3000 });
  });
  test('déjà entendue, trop ancienne, ou d’un autre genre : pas de son, mais l’heure avance', () => {
    expect(soundDue([n('done', 3000)], NOW - 3000, NOW)).toEqual({ kind: null, upTo: NOW - 3000 });
    expect(soundDue([n('waiting', 90_000)], 0, NOW)).toEqual({ kind: null, upTo: NOW - 90_000 });
    expect(soundDue([n('auto', 2000), n('deploy', 1000), n('launcher', 500)], 0, NOW)).toEqual({ kind: null, upTo: NOW - 500 });
  });
  test('rien, ou une liste illisible : pas de son, l’heure ne bouge pas', () => {
    for (const raw of [[], null, undefined, 'x', [null, {}, { kind: 'done' }]]) expect(soundDue(raw, 42, NOW)).toEqual({ kind: null, upTo: 42 });
  });
});

// ───── Contexte d'une session et passations ─────
const ctx = load(grabConst('CTX_DEFAULT') + grab('ctxLevel') + grab('handoffOf') + grab('handoffHeir'), ['ctxLevel', 'handoffOf', 'handoffHeir']);

describe('handoffHeir', () => {
  const jobs = [{ from: 'a', to: 'b', at: 1, stage: 'done' }, { from: 'b', to: 'c', at: 2, stage: 'closing' }, { from: 'c', to: 'd', at: 3, stage: 'failed' }, { from: 'x', to: 'y', at: 1, stage: 'writing' }];
  test('la session qui continue : la dernière de la chaîne des passations abouties', () => {
    expect(ctx.handoffHeir!('a', { jobs })).toBe('c');
    expect(ctx.handoffHeir!('b', { jobs })).toBe('c');
  });
  test('pas de passation aboutie (ratée, en cours d’écriture, aucune, état absent) : null', () => {
    expect(ctx.handoffHeir!('c', { jobs })).toBeNull();
    expect(ctx.handoffHeir!('x', { jobs })).toBeNull();
    expect(ctx.handoffHeir!('z', { jobs })).toBeNull();
    expect(ctx.handoffHeir!('a', null)).toBeNull();
  });
  test('un sujet détaché ne fait pas d’héritier, et n’est pas la passation de la session : elle continue', () => {
    const h = { jobs: [{ from: 'a', to: 's', at: 5, stage: 'done', subject: 'les exports' }, { from: 'a', to: 'b', at: 1, stage: 'done' }, { from: 'a', to: 't', at: 3, stage: 'failed', subject: 'autre' }] };
    expect(ctx.handoffHeir!('a', h)).toBe('b');
    expect(ctx.handoffHeir!('a', { jobs: h.jobs.filter((j) => j.subject) })).toBeNull();
    const v = ctx.handoffOf!('a', h) as { out: { to: string }; parts: { to: string }[] };
    expect(v.out.to).toBe('b'); expect(v.parts.map((p) => p.to)).toEqual(['s', 't']);
    expect((ctx.handoffOf!('s', h) as { in: { subject: string } }).in.subject).toBe('les exports');
  });
  test('fusion : ce que deviennent les mandats de l’absorbée', () => {
    const f = load(grab('mergeMandates'), ['mergeMandates']).mergeMandates as (g: object, k: object, hds: string[]) => string[];
    const k = { name: 'Y' };
    expect(f({ name: 'X' }, k, [])).toEqual([]);
    const l = f({ name: 'X', own: true, deleg: true }, { ...k, deleg: true }, ['HD-111111']);
    expect(l).toHaveLength(3);
    expect(l[0]).toMatch(/mandat de merge : il ne passe pas à « Y »\. Si tu le veux/);
    expect(l[1]).toMatch(/délégation : il ne passe pas à « Y »\.$/);   // elle a déjà le sien
    expect(l[2]).toBe('⚖ Le mandat sur HD-111111 tient au ticket : il vaudra aussi dans « Y ».');
    expect((f as (...a: unknown[]) => string[])({ name: 'X' }, k, ['HD-111111'], true)[0]).toMatch(/HD-111111 est gardé par ce poste : il ne vaudra pas dans « Y »/);
  });
  test('boucle dans l’état : s’arrête', () => {
    expect(ctx.handoffHeir!('a', { jobs: [{ from: 'a', to: 'b', at: 1, stage: 'done' }, { from: 'b', to: 'a', at: 2, stage: 'done' }] })).toBe('b');
  });
});

describe('fusion de deux sessions', () => {
  const m = load(grabConst('TITLE_STOP') + grabConst('isLive') + ['tkRef', 'tkIds', 'ticketsOf', 'titleWords', 'sameWork', 'sharedPrs', 'mergeChoices', 'mergeKeep', 'twinsOf', 'ticketHolders'].map((n) => grab(n)).join('') + grabConst('twinKey') + grabConst('sameRank'), ['sameWork', 'sharedPrs', 'mergeChoices', 'mergeKeep', 'twinsOf', 'ticketHolders', 'twinKey']);
  const TK = { pattern: 'HD-\\d{6}', prefix: 'HD-' }, PR = 'https://github.com/example/depot/pull/12';
  const s = (id: string, o: Record<string, unknown> = {}) => ({ sessionId: id, kind: 'open', status: 'idle', title: id, ...o });
  test('même ticket, puis même pull request, puis titre proche ; deux tickets différents ne sont pas le même sujet', () => {
    const a = s('a', { title: 'HD-111111 export des factures' });
    expect(m.sameWork!(a, s('b', { title: 'Autre', openHd: 'HD-111111' }), TK, null)).toMatchObject({ by: 'ticket', maybe: false });
    expect(m.sameWork!(a, s('b', { title: 'Autre', topicHd: 'HD-111111' }), TK, null)).toMatchObject({ by: 'ticket', maybe: true });   // cité plus tard
    expect(m.sameWork!(s('a', { title: '🔔 Relance Teams 1/2 — pas de réponse de Alex' }), s('b', { title: '🔔 Relance Teams 1/2 — pas de réponse de Camille' }), null, null)).toBeNull();
    const hd = (...l: string[]) => l.map((v) => ({ axis: 'hd', v }));
    expect(m.sameWork!(a, s('b', { title: 'Autre', tags: hd('HD-111111') }), TK, null)).toMatchObject({ by: 'ticket', maybe: false });
    expect(m.sameWork!(a, s('b', { title: 'Autre', tags: hd('HD-111111', 'HD-222222') }), TK, null)).toBeNull();   // tickets touchés, pas son sujet
    expect(m.sameWork!(s('x', { topicHd: 'HD-111111' }), s('y', { topicHd: 'HD-111111' }), TK, null)).toBeNull();   // cité en passant aux deux
    expect(m.sameWork!(a, s('b', { title: 'HD-222222 export des factures' }), TK, null)).toBeNull();
    const p = s('p', { pr: 12, prUrl: PR }), q = s('q', { pr: 12, prUrl: PR });
    expect(m.sameWork!(p, q, TK, null)).toEqual({ by: 'pr', ref: '#12', maybe: false });
    expect(m.sameWork!(p, q, TK, m.sharedPrs!([p, q, s('r', { prUrl: PR })]))).toBeNull();   // branche du dossier
    expect(m.sameWork!(s('a', { title: 'Export des factures clients' }), s('b', { title: 'Exporter les factures' }), null, null)).toEqual({ by: 'title', ref: '', maybe: true });
    expect(m.sameWork!(s('a', { title: 'Export des factures' }), s('b', { title: 'Export des factures du portail partenaire vers la comptabilité' }), null, null)).toBeNull();
    expect(m.sameWork!(s('a', { title: 'Export des factures' }), s('b', { title: 'Export des contacts' }), null, null)).toBeNull();
    expect(m.sameWork!(a, a, TK, null)).toBeNull();
  });
  test('choix : même sujet d’abord, puis le même poste, puis la plus récemment active ; sans automate ni fermée', () => {
    const a = s('a', { title: 'HD-111111' });
    const l = m.mergeChoices!(a, [a, s('old', { lastActivity: 1 }), s('new', { lastActivity: 9 }), s('tk', { title: 'HD-111111 bis' }), s('far', { kind: 'peer', machine: 'portable' }), s('bot', { headless: true }), s('closed', { kind: 'closed' })], TK) as { it: { sessionId: string } }[];
    expect(l.map((x) => x.it.sessionId)).toEqual(['tk', 'new', 'old', 'far']); expect(l.map((x) => (x as unknown as { far: boolean }).far)).toEqual([false, false, false, true]);
    const t = m.mergeChoices!(a, [a, s('new', { lastActivity: 9 }), s('far', { kind: 'peer', machine: 'portable', title: 'HD-111111 bis' })], TK) as { it: { sessionId: string } }[];
    expect(t.map((x) => x.it.sessionId)).toEqual(['far', 'new']);
  });
  test('session à garder : celle qui travaille, puis la pull request ouverte, les réponses attendues, l’activité', () => {
    const k = (a: object, b: object, wa = 0, wb = 0) => (m.mergeKeep!(a, b, wa, wb) as { keep: string }).keep;
    expect(k(s('a'), s('b', { status: 'busy' }), 3)).toBe('b');
    expect(k(s('a'), s('b', { prInfo: { state: 'OPEN' } }), 3)).toBe('b');
    expect(k(s('a', { lastActivity: 1 }), s('b', { lastActivity: 2 }), 1)).toBe('a');
    expect(k(s('a', { lastActivity: 1 }), s('b', { lastActivity: 2 }))).toBe('b');
  });
  test('bandeau « même sujet » : tous les postes, sans la parenté, les paires écartées ni celles qui fusionnent', () => {
    const a = s('a', { title: 'HD-111111 export' }), b = s('b', { title: 'HD-111111 bis' }), far = s('far', { kind: 'peer', machine: 'portable', topicHd: 'HD-111111' });
    const ids = (lin: object | null = null, off: string[] = [], jobs: object[] = [], it: object = a) => (m.twinsOf!(it, [a, b, far, s('autre')], TK, lin, off, jobs) as { it: { sessionId: string } }[]).map((x) => x.it.sessionId);
    expect(ids()).toEqual(['b', 'far']);
    expect(ids({ b: 'a' })).toEqual(['far']); expect(ids({ a: 'b' })).toEqual(['far']); expect(ids({ a: 'm', b: 'm' })).toEqual(['far']);
    expect(ids(null, [m.twinKey!('b', 'a') as string])).toEqual(['far']);
    expect(ids(null, [], [{ from: 'b', to: 'a', merge: true, stage: 'writing' }])).toEqual(['far']);
    expect(ids(null, [], [{ from: 'b', to: 'a', merge: true, stage: 'failed' }])).toEqual(['b', 'far']);
    expect(ids(null, [], [{ from: 'a', to: 'far', merge: true, far: 'portable', stage: 'done' }])).toEqual(['b']);   // absorbée restée ouverte
    expect(ids(null, [], [], s('a', { kind: 'closed', title: 'HD-111111' }))).toEqual([]);
  });
  test('lancement : les sessions ouvertes qui traitent un ticket cité dans le premier message', () => {
    const items = [s('b', { title: 'HD-111111 bis', lastActivity: 1 }), s('c', { topicHd: 'HD-111111', lastActivity: 2 }), s('d', { title: 'HD-222222' }), s('e', { kind: 'closed', title: 'HD-111111' })];
    expect((m.ticketHolders!('reprends HD-111111 stp', items, TK) as { it: { sessionId: string } }[]).map((x) => x.it.sessionId)).toEqual(['c', 'b']);
    expect(m.ticketHolders!('rien à voir', items, TK)).toEqual([]); expect(m.ticketHolders!('HD-111111', items, null)).toEqual([]);
  });
  test('la session gardée montre celles qui ont fusionné dans elle, sans en faire son origine ; l’absorbée a un héritier', () => {
    const h = { jobs: [{ from: 'a', to: 'b', at: 2, stage: 'done', merge: true }] };
    const v = ctx.handoffOf!('b', h) as { in: unknown; merged: { from: string }[] };
    expect(v.in).toBeNull(); expect(v.merged.map((x) => x.from)).toEqual(['a']);
    expect(ctx.handoffHeir!('a', h)).toBe('b');
  });
});

describe('detachChatLine', () => {
  const line = load(grab('detachChatLine'), ['detachChatLine']).detachChatLine!;
  test('nom du fil, ce qu’il est pour la session, extrait de la question posée', () => {
    expect(line({ chatId: 'c', label: 'Camille MARTIN', what: ['wait', 'question'], excerpt: 'On garde la règle ?' })).toBe('Camille MARTIN — réponse attendue, question métier : « On garde la règle ? »');
    expect(line({ chatId: 'c', label: 'Projet', what: ['room', 'inconnu'] })).toBe('Projet — fil de la session');
    expect(line({ chatId: 'c' })).toBe('?');
  });
});

describe('detachParts', () => {
  const f = load(grab('detachParts'), ['detachParts']).detachParts!;
  test('sujet court : une ligne, sans consigne à côté', () => {
    expect(f('  l’écran "des"  préférences ')).toEqual({ subject: 'l’écran des préférences', brief: '', over: 0 });
    expect(f('')).toEqual({ subject: '', brief: '', over: 0 });
  });
  test('plusieurs lignes : la première nomme, tout le texte part en consigne', () => {
    expect(f('HD-111111 : le lot 1\r\nLis le cadrage.\nPuis code.')).toEqual({ subject: 'HD-111111 : le lot 1', brief: 'HD-111111 : le lot 1\nLis le cadrage.\nPuis code.', over: 0 });
  });
  test('une longue ligne : intitulé abrégé au mot, texte entier gardé', () => {
    const t = 'exporter les factures '.repeat(30).trim(), r = f(t);
    expect(r.subject.length).toBeLessThanOrEqual(200); expect(r.subject).toMatch(/(exporter|les|factures)…$/);
    expect(r.brief).toBe(t); expect(r.over).toBe(0);
  });
  test('au-delà de 2 700 caractères (la limite du serveur) : compté, jamais coupé', () => {
    const r = f('x'.repeat(DETACH_BRIEF_MAX + 12)); expect(r.over).toBe(12); expect(r.brief).toHaveLength(DETACH_BRIEF_MAX + 12);
  });
});

describe('detachForkable', () => {
  const f = load(grab('detachForkable'), ['detachForkable']).detachForkable!;
  test('au travail ou devant une question : copie de la conversation ; au repos : note', () => {
    expect([f({ status: 'busy' }), f({ status: 'waiting' }), f({ status: 'idle' }), f({ status: 'shell' }), f(null)]).toEqual([true, true, false, false, false]);
  });
});

describe('ctxLevel', () => {
  test('seuils absolus, inclus ; seuils absents ou incomplets : 150k / 300k', () => {
    expect(ctx.ctxLevel!(null)).toBe('ok');
    expect(ctx.ctxLevel!(149_999)).toBe('ok');
    expect(ctx.ctxLevel!(150_000)).toBe('warn');
    expect(ctx.ctxLevel!(336_406, { warn: 1 })).toBe('alert');
    expect(ctx.ctxLevel!(90_000, { warn: 50_000, alert: 80_000 })).toBe('alert');
  });
});

describe('handoffOf', () => {
  const A = 'a', B = 'b', C = 'c';
  const h = { auto: [B], jobs: [{ from: A, to: B, at: 1, stage: 'done' }, { from: B, to: C, at: 3, stage: 'failed' }, { from: B, to: 'd', at: 2, stage: 'done' }] };
  test('la dernière passation partie d’elle, celle qui l’a ouverte, sa case « auto »', () => {
    const v = ctx.handoffOf!(B, h);
    expect(v.out.at).toBe(3); expect(v.in.from).toBe(A); expect(v.auto).toBe(true);
    expect(ctx.handoffOf!(A, h)).toMatchObject({ in: null, auto: false });
  });
  test('rien à lire (serveur plus ancien, autre poste) : rien', () => {
    expect(ctx.handoffOf!(A, null)).toEqual({ out: null, in: null, auto: false, parts: [], merged: [] });
    expect(ctx.handoffOf!(A, {})).toEqual({ out: null, in: null, auto: false, parts: [], merged: [] });
  });
});

// ───── Pastille de l'icône d'onglet ─────
describe('icône d\'onglet à pastille (faviconBadged)', () => {
  const { faviconBadged } = load(grab('faviconBadged'), ['faviconBadged']);
  const svg = readFileSync(fileURLToPath(new URL('../../page/favicon.svg', import.meta.url)), 'utf8');
  test('favicon.svg servi : la pastille est ajoutée en dernier, le reste intact', () => {
    const b = faviconBadged!(svg) as string;
    expect(b.startsWith(svg.replace(/<\/svg>\s*$/, ''))).toBe(true);
    expect(b).toMatch(/<circle [^>]*fill="#ff3b30"[^>]*\/>\n<\/svg>\n$/);
    expect(b.match(/<\/svg>/g)).toHaveLength(1);
  });
  test('pas un SVG complet (page d\'erreur, réponse vide) : rien', () => {
    expect(faviconBadged!('')).toBeNull();
    expect(faviconBadged!('{"error":"x"}')).toBeNull();
    expect(faviconBadged!(null)).toBeNull();
  });
});

// ───── Amorces du formulaire « Nouvelle session » ─────
describe('amorces « branche neuve » (newSession.starters, newBranch)', () => {
  const { startersShown, branchStarter, branchProposal } = load(grab('starterCommand') + grab('startersShown') + grab('branchStarter') + grab('branchProposal'), ['startersShown', 'branchStarter', 'branchProposal']);
  const flux = { label: 'Flux', command: '/flux', newBranch: true }, revue = { label: 'Revue', command: '/revue' };
  test('montrée quand le dossier ou la branche de base a la commande ; branche exigée si le dossier ne l’a pas', () => {
    expect(startersShown!([flux, revue], ['/revue'], ['/flux'])).toEqual([{ ...flux, cmd: '/flux', needsBranch: true }, { ...revue, cmd: '/revue', needsBranch: false }]);
    expect(startersShown!([flux], ['/flux'], ['/flux'])).toEqual([{ ...flux, cmd: '/flux', needsBranch: false }]);
    expect(startersShown!([flux, revue], [], [])).toEqual([]);
    expect(startersShown!([revue], [], ['/revue'])).toEqual([]);        // sans `newBranch`, la branche de base ne compte pas
  });
  test('amorce qui exige une branche : seulement en tête du message', () => {
    const shown = startersShown!([flux, revue], ['/revue'], ['/flux']);
    expect(branchStarter!('/flux refonte', shown).cmd).toBe('/flux');
    expect(branchStarter!(' /flux\nsuite', shown).cmd).toBe('/flux');
    expect(branchStarter!('/revue tout', shown)).toBeNull();
    expect(branchStarter!('parle de /flux', shown)).toBeNull();
    expect(branchStarter!('/flux x', startersShown!([flux], ['/flux'], []))).toBeNull();
  });
  test('nom proposé : les premiers mots du sujet, sans accents, 5 mots et 40 caractères au plus', () => {
    expect(branchProposal!('/flux Restreindre les notes internes à un droit dédié', '/flux')).toBe('feat/restreindre-les-notes-internes-a');
    expect(branchProposal!('/flux\n\n  Écran d’export\nsuite', '/flux')).toBe('feat/ecran-d-export');
    expect(branchProposal!('/flux', '/flux')).toBe('');
    expect(branchProposal!('/flux  « ! »', '/flux')).toBe('');
    // Les arguments d'office de l'amorce ne sont pas le sujet.
    expect(branchProposal!('/flux --depth minimal Écran d’export', '/flux', '--depth minimal')).toBe('feat/ecran-d-export');
    expect(branchProposal!('/flux --depth minimal ', '/flux', '--depth minimal')).toBe('');
  });
  test('arguments d’office : posés après la commande, devant le sujet déjà tapé', () => {
    const { withCommand } = load(grab('withCommand'), ['withCommand']);
    expect(withCommand!('refonte', '/flux', [], '--depth minimal')).toBe('/flux --depth minimal refonte');
    expect(withCommand!('', '/flux', [], '--depth minimal')).toBe('/flux --depth minimal ');
    expect(withCommand!('/flux --depth standard x', '/flux', [], '--depth minimal')).toBe('/flux --depth standard x');   // déjà en tête : rien n'est réécrit
    expect(branchProposal!('/flux ' + 'anticonstitutionnellement '.repeat(4), '/flux')).toBe('feat/anticonstitutionnellement');
  });
});

describe('options d’une amorce (newSession.starters, options)', () => {
  const { optionDefaults, starterHead, readHead, dropHead, optionStarter, withCommand, branchProposal } = load(
    grab('optionDefaults') + grab('starterHead') + grab('readHead') + grab('dropHead') + grab('optionStarter') + grab('withCommand') + grab('branchProposal'),
    ['optionDefaults', 'starterHead', 'readHead', 'dropHead', 'optionStarter', 'withCommand', 'branchProposal']);
  const depth = { label: 'Profondeur', default: 'minimal', choices: [{ label: 'standard', text: '--depth standard' }, { label: 'minimal', text: '--depth minimal' }, { label: 'mini', text: '--depth min' }] };
  const scope = { label: 'Périmètre', choices: [{ label: 'auto', text: '' }, { label: 'correctif', text: '--scope bugfix' }] };
  const flux = { label: 'Flux', command: '/flux', cmd: '/flux', hint: '', options: [depth, scope] };
  const fixe = { label: 'Fixe', command: '/fixe', cmd: '/fixe', hint: '', args: '--review none' };
  const revue = { label: 'Revue', command: '/revue', cmd: '/revue', hint: '' };
  test('valeurs de départ : celle que default nomme, sinon la première', () => {
    expect(optionDefaults!(flux.options)).toEqual([1, 0]);
    expect(optionDefaults!([{ label: 'X', default: 'absente', choices: [{ label: 'a', text: 'a' }] }])).toEqual([0]);
    expect(optionDefaults!(undefined)).toEqual([]);
  });
  test('début du message : commande, arguments d’office, un morceau par option ; morceau vide : rien', () => {
    expect(starterHead!('/flux', '', flux.options, [1, 0])).toBe('/flux --depth minimal ');
    expect(starterHead!('/flux', '--review none', flux.options, [0, 1])).toBe('/flux --review none --depth standard --scope bugfix ');
    expect(starterHead!('/revue', '', undefined, [])).toBe('/revue ');
  });
  test('relecture du début : la valeur de chaque option et le sujet', () => {
    expect(readHead!('/flux --depth minimal Écran d’export', '/flux', '', flux.options)).toEqual({ picks: [1, 0], rest: 'Écran d’export' });
    expect(readHead!('  /flux --depth standard   --scope bugfix\nsuite', '/flux', '', flux.options)).toEqual({ picks: [0, 1], rest: '\nsuite' });
    expect(readHead!('/flux --depth min', '/flux', '', flux.options)).toEqual({ picks: [2, 0], rest: '' });       // le morceau le plus long d'abord, mot entier
    expect(readHead!('/flux --review none --depth minimal x', '/flux', '--review none', flux.options)).toEqual({ picks: [1, 0], rest: 'x' });
    expect(readHead!('/fixe --review none sujet', '/fixe', '--review none', undefined)).toEqual({ picks: [], rest: 'sujet' });
  });
  test('début retouché à la main : null', () => {
    expect(readHead!('/flux --depth complet x', '/flux', '', flux.options)).toBeNull();      // profondeur sans valeur au texte vide
    expect(readHead!('/flux sujet', '/flux', '', flux.options)).toBeNull();
    expect(readHead!('/flux --depth minimalx', '/flux', '', flux.options)).toBeNull();
    expect(readHead!('/flux --depth minimal x', '/flux', '--review none', flux.options)).toBeNull();   // arguments d'office retirés
    expect(readHead!('/fluxion x', '/flux', '', flux.options)).toBeNull();
    expect(readHead!('sujet', '/flux', '', flux.options)).toBeNull();
  });
  test('changer une valeur réécrit le début et garde le sujet', () => {
    const text = '/flux --depth minimal Écran d’export', now = readHead!(text, '/flux', '', flux.options);
    expect(starterHead!('/flux', '', flux.options, [0, 1]) + now.rest).toBe('/flux --depth standard --scope bugfix Écran d’export');
    const back = readHead!('/flux --depth standard --scope bugfix Écran d’export', '/flux', '', flux.options);
    expect(starterHead!('/flux', '', flux.options, [back.picks[0], 0]) + back.rest).toBe('/flux --depth standard Écran d’export');
  });
  test('changer d’amorce : le début de la première part avec elle, arguments et options compris', () => {
    const shown = [flux, fixe, revue], cmds = shown.map(s => s.cmd);
    expect(withCommand!(dropHead!('/flux --depth minimal --scope bugfix refonte', shown), '/revue', cmds)).toBe('/revue refonte');
    expect(withCommand!(dropHead!('/fixe --review none refonte', shown), '/revue', cmds)).toBe('/revue refonte');
    expect(withCommand!(dropHead!('/revue refonte', shown), '/flux', cmds, '--depth minimal')).toBe('/flux --depth minimal refonte');
    // La même amorce recliquée : ses valeurs de départ reviennent, le sujet reste.
    expect(withCommand!(dropHead!('/flux --depth standard --scope bugfix refonte', shown), '/flux', cmds, '--depth minimal')).toBe('/flux --depth minimal refonte');
    // Début illisible : rien n'est retiré, la commande déjà en tête reste telle quelle.
    expect(dropHead!('/flux --depth complet refonte', shown)).toBe('/flux --depth complet refonte');
    expect(withCommand!(dropHead!('/flux --depth complet refonte', shown), '/flux', cmds, '--depth minimal')).toBe('/flux --depth complet refonte');
    expect(dropHead!('refonte', shown)).toBe('refonte');
  });
  test('amorce à options dont la commande ouvre le message', () => {
    expect(optionStarter!('/flux --depth complet x', [revue, flux]).cmd).toBe('/flux');
    expect(optionStarter!(' /flux', [revue, flux]).cmd).toBe('/flux');
    expect(optionStarter!('/revue x', [revue, flux])).toBeNull();
    expect(optionStarter!('/fixe --review none', [fixe, flux])).toBeNull();
    expect(optionStarter!('/fluxion', [flux])).toBeNull();
  });
  test('nom de branche proposé : le début posé par l’amorce n’est pas le sujet', () => {
    const head = readHead!('/flux --depth minimal --scope bugfix Écran d’export', '/flux', '', flux.options);
    expect(branchProposal!('/flux ' + head.rest, '/flux')).toBe('feat/ecran-d-export');
    expect(branchProposal!('/flux ' + readHead!('/flux --depth minimal ', '/flux', '', flux.options).rest, '/flux')).toBe('');
  });
});

describe('amorces au lancement (newSession.starters)', () => {
  const { starterCommand, withCommand } = load(grab('starterCommand') + grab('withCommand'), ['starterCommand', 'withCommand']);
  test('commande : le nom tel quel, sinon celui d’un plugin ; absente : null', () => {
    expect(starterCommand!(['/mcp', '/outil:grill-with-docs', '/grill-with-docs'], '/grill-with-docs')).toBe('/grill-with-docs');
    expect(starterCommand!(['/mcp', '/outil:grill-with-docs'], '/grill-with-docs')).toBe('/outil:grill-with-docs');
    expect(starterCommand!(['/mcp', '/outil:grill', '/grill-with-docs-v2'], '/grill-with-docs')).toBeNull();
  });
  test('commande donnée avec son plugin : celle-là seulement', () => {
    expect(starterCommand!(['/outil:revue', '/autre:revue'], '/autre:revue')).toBe('/autre:revue');
    expect(starterCommand!(['/revue', '/outil:revue'], '/autre:revue')).toBeNull();
  });
  test('une autre amorce déjà en tête est remplacée, le sujet gardé', () => {
    expect(withCommand!('/grill-with-docs refonte', '/revue', ['/grill-with-docs', '/revue'])).toBe('/revue refonte');
    expect(withCommand!('/grill-with-docs', '/revue', ['/grill-with-docs', '/revue'])).toBe('/revue ');
    expect(withCommand!('/revue refonte', '/revue', ['/grill-with-docs', '/revue'])).toBe('/revue refonte');
    expect(withCommand!('/compact puis', '/revue', ['/grill-with-docs', '/revue'])).toBe('/revue /compact puis');
  });
  test('posée en tête du premier message, une seule fois', () => {
    expect(withCommand!('', '/grill-with-docs')).toBe('/grill-with-docs ');
    expect(withCommand!('  refonte du lanceur', '/grill-with-docs')).toBe('/grill-with-docs refonte du lanceur');
    expect(withCommand!('/grill-with-docs refonte', '/grill-with-docs')).toBe('/grill-with-docs refonte');
    expect(withCommand!('/grill-with-docs-v2 x', '/grill-with-docs')).toBe('/grill-with-docs /grill-with-docs-v2 x');
  });
});

// ───── Une session sur une entrée d'un message de passe ─────
const topic = load('const T = globalThis.T;\n' + grab('mdPlain') + grab('passTopic'), ['mdPlain', 'passTopic']);

describe('passTopic', () => {
  const list = (text: string) => mdBlocks(text)[0].items;
  const src = { label: 'Rapport', when: '20/11 08:00', run: '20261120-080001', sessionId: 'aaaaaaaa-1111-2222-3333-444444444444', files: ['recap.md'] };

  test('mdPlain : texte brut, code entre accents graves, adresse du lien à la suite', () => {
    expect(topic.mdPlain!(mdInline('**Gras** et `code`, [doc](https://example.com/a) https://example.com/b'))).toBe('Gras et `code`, doc (https://example.com/a) https://example.com/b');
  });

  test('titre coupé au « : », message avec le texte de l’entrée et sa provenance', () => {
    const v = topic.passTopic!(list('- **Files d’attente :** rien de neuf.\n- **Contrôle des documents :** 11 non conformes sur 260 (HD-111111).'), 1, src);
    expect(v.title).toBe('Rapport — Contrôle des documents');
    expect(v.prompt).toContain('automate « Rapport » (passe du 20/11 08:00) :\n\nContrôle des documents : 11 non conformes sur 260 (HD-111111).\n\n');
    expect(v.prompt).toContain('dossier de la passe : 20261120-080001 · fichiers : recap.md · session de la passe : aaaaaaaa-1111-2222-3333-444444444444');
    expect(v.prompt).not.toContain('Files d’attente');
  });

  test('les sous-entrées suivent, pas l’entrée voisine', () => {
    const v = topic.passTopic!(list('- un\n  - détail a\n    - plus fin\n- deux'), 0, { label: 'Rapport', when: 'x' });
    expect(v.prompt).toContain('\n\nun\n  - détail a\n    - plus fin\n\nÉtudie');
    expect(v.prompt).not.toContain('Provenance');
  });

  test('titre sans séparateur : 70 caractères au plus', () => {
    expect(topic.passTopic!(list('- ' + 'mot '.repeat(40)), 0, src).title).toBe('Rapport — ' + 'mot '.repeat(40).trim().slice(0, 70) + '…');
  });
});

// ───── Motif d'abandon tiré du diagnostic : pré-remplissage du mot ─────
const aiPrefill = load(grab('aiPrefill'), ['aiPrefill']).aiPrefill!;

describe('aiPrefill', () => {
  const MOT_TYPE = 'Rien à corriger côté outil.';
  test('clôture : le motif remplace le mot type laissé tel quel, ou un mot vide', () => {
    expect(aiPrefill(ready, { open: 'close', text: MOT_TYPE }, MOT_TYPE)).toBe('Corrigé à la main entre-temps.');
    expect(aiPrefill(ready, { open: 'close', text: '' }, MOT_TYPE)).toBe('Corrigé à la main entre-temps.');
  });
  test('clôture : un mot type retouché n’est pas écrasé', () => {
    expect(aiPrefill(ready, { open: 'close', text: MOT_TYPE + ' Merci.' }, MOT_TYPE)).toBe('');
  });
  test('abandon : le mot type n’est pas un mot vide', () => {
    expect(aiPrefill(ready, { open: 'abandon', text: MOT_TYPE }, MOT_TYPE)).toBe('');
  });
  const ready = { state: 'ready', text: 'Corrigé à la main entre-temps.', filled: false };
  const open = { open: 'abandon', text: '' };

  test('mot vide, formulaire ouvert : le motif le remplit', () => {
    expect(aiPrefill(ready, open)).toBe('Corrigé à la main entre-temps.');
    expect(aiPrefill(ready, { open: 'abandon', text: '  \n' })).toBe('Corrigé à la main entre-temps.');
  });
  test('mot déjà tapé ou choisi : décidé, rien n’est écrasé', () => {
    expect(aiPrefill(ready, { open: 'abandon', text: 'Doublon' })).toBe('');
  });
  test('déjà pré-rempli une fois : plus jamais, même vidé', () => {
    expect(aiPrefill({ ...ready, filled: true }, open)).toBeNull();
  });
  test('consigne du feu vert : remplit le formulaire du feu vert seulement', () => {
    const go = { ...ready, forms: ['go'] };
    expect(aiPrefill(go, { open: 'go', text: '' })).toBe('Corrigé à la main entre-temps.');
    expect(aiPrefill(go, { open: 'go', text: 'charge les agents à part' })).toBe('');
    expect(aiPrefill(go, { open: 'abandon', text: '' })).toBeNull();
    expect(aiPrefill(ready, { open: 'go', text: '' })).toBeNull();
  });
  test('motif pas prêt ou formulaire fermé : pas encore', () => {
    expect(aiPrefill({ ...ready, state: 'pending', text: '' }, open)).toBeNull();
    expect(aiPrefill({ ...ready, state: 'failed' }, open)).toBeNull();
    expect(aiPrefill({ ...ready, text: '' }, open)).toBeNull();
    expect(aiPrefill(ready, { open: null, text: '' })).toBeNull();
  });
});

// ───── Récap groupé ─────
const digestForm = load(grab('digestForm'), ['digestForm']).digestForm!;
describe('digestForm', () => {
  const d = { chatId: 'c1', intro: 'Bonjour,', outro: 'Merci', items: [{ n: 1, sessionId: 's1', messageId: '1001', line: 'Un ?' }, { n: 2, sessionId: 's2', messageId: '1002', line: 'Deux ?' }, { n: 3, sessionId: 's3', messageId: '1003', line: 'Trois ?' }] };
  test('sans retouche : tous les points partent, tels que proposés', () => {
    const f = digestForm(d, undefined);
    expect(f.send).toEqual([{ messageId: '1001', line: 'Un ?' }, { messageId: '1002', line: 'Deux ?' }, { messageId: '1003', line: 'Trois ?' }]);
    expect([f.intro, f.outro]).toEqual(['Bonjour,', 'Merci']);
    expect(f.rows.map((r: { on: boolean }) => r.on)).toEqual([true, true, true]);
  });
  test('ligne corrigée, point décoché, ligne vidée, phrases changées', () => {
    const f = digestForm(d, { lines: { '1001': ' Un, corrigé ? ', '1003': '  ' }, off: { '1002': true }, intro: 'Salut,', outro: '' });
    expect(f.send).toEqual([{ messageId: '1001', line: 'Un, corrigé ?' }]);
    expect(f.rows.map((r: { on: boolean; line: string }) => [r.on, r.line])).toEqual([[true, ' Un, corrigé ? '], [false, 'Deux ?'], [true, '  ']]);
    expect([f.intro, f.outro]).toEqual(['Salut,', '']);
  });
});

const digestSettled = load(grab('digestSettled'), ['digestSettled']).digestSettled!;
describe('digestSettled : un récap envoyé en arrière-plan', () => {
  const pending = new Map([['c1', 1000], ['c2', 1000], ['c3', 50000]]);
  test('sorti de la liste : parti ; toujours là après le délai : raté ; sinon toujours en cours', () => {
    expect(digestSettled(pending, [{ chatId: 'c2' }, { chatId: 'c3' }], 92000, 90000)).toEqual({ sent: ['c1'], failed: ['c2'] });
  });
  test('liste absente : tous partis ; rien en cours : rien à dire', () => {
    expect(digestSettled(pending, null, 2000, 90000)).toEqual({ sent: ['c1', 'c2', 'c3'], failed: [] });
    expect(digestSettled(new Map(), [{ chatId: 'c1' }], 2000, 90000)).toEqual({ sent: [], failed: [] });
  });
});

// ───── Validations métier : la ligne dit sur quel ticket la décision est en note, ou qu'elle n'en a aucun ─────
const valLine = load('const LOCALE = "fr-FR";\n' + grabConst('VAL_FR') + grabConst('VAL_CH') + grabConst('valAge') + grab('valCopyNote') + grab('valCanHold') + grab('valChanged') + grab('valMany') + grab('valAnswerLine') + grab('validationLine') + grab('valLineParts') + grab('valNeedsTicket'), ['validationLine', 'valNeedsTicket', 'valAnswerLine', 'valLineParts', 'valCanHold']);

describe('validationLine : une question posée dans l’outil de tickets', () => {
  const q = { q: 'Q1', state: 'attendue', to: 'Camille Martin', withdrawn: false, at: NOW, tool: { dueAt: NOW + 600_000 } };
  test('avant l’heure : elle n’y est pas encore, et peut être retenue ; après : attendue dans l’outil', () => {
    expect(valLine.validationLine!(q, NOW)).toMatch(/^Q1 · ⏳ sera posée dans l’outil à \d\d\/\d\d \d\d:\d\d, à Camille Martin$/);
    expect(valLine.valCanHold!(q, NOW)).toBe(true);
    expect(valLine.validationLine!(q, NOW + 600_000)).toBe('Q1 · ⏳ attendue de Camille Martin dans l’outil');
    expect(valLine.valCanHold!(q, NOW + 600_000)).toBe(false);
    expect(valLine.valCanHold!({ ...q, withdrawn: true }, NOW)).toBe(false);
    expect(valLine.valCanHold!({ ...q, tool: undefined }, NOW)).toBe(false);
  });
  test('tranchée là-bas : le canal le dit', () => {
    expect(valLine.validationLine!({ ...q, state: 'tranchee', decision: 'valide', validator: 'Camille Martin', channel: 'tool', changes: 0 }, NOW)).toContain('(dans l’outil de tickets)');
  });
});
describe('validationLine : qui a vu la question', () => {
  const q = { q: 'Q1', state: 'attendue', to: 'Camille Martin', at: NOW, changes: 0, seenBy: [{ name: 'Camille Martin', at: NOW - 48 * MIN }] };
  test('dit tant que la question attend ou a expiré ; jamais comme une décision', () => {
    expect(valLine.validationLine!(q, NOW)).toBe('Q1 · ⏳ attendue de Camille Martin · 👁 vue par Camille Martin (20/11 09:12)');
    expect(valLine.validationLine!({ ...q, state: 'sans-reponse' }, NOW)).toBe('Q1 · sans réponse de Camille Martin (attente expirée) · 👁 vue par Camille Martin (20/11 09:12)');
    expect(valLine.validationLine!({ ...q, seenBy: [] }, NOW)).toBe('Q1 · ⏳ attendue de Camille Martin');
    expect(valLine.validationLine!({ ...q, state: 'tranchee', decision: 'valide', validator: 'Camille Martin', channel: 'ticket' }, NOW)).not.toContain('👁');
  });
});

describe('valLineParts : l’état d’un côté, le reste de l’autre', () => {
  test('le numéro de la question est retiré, la coupe se fait au premier séparateur', () => {
    expect(valLine.valLineParts!('Q1 · ⏳ attendue de Camille Martin · 👁 vue par Camille Martin (20/11 09:12)', 'Q1'))
      .toEqual({ state: '⏳ attendue de Camille Martin', meta: '👁 vue par Camille Martin (20/11 09:12)' });
    expect(valLine.valLineParts!('Q2 · validé · Camille Martin · 20/11 10:00 (Teams) · 📌 recopiée sur HD-111111', 'Q2'))
      .toEqual({ state: 'validé', meta: 'Camille Martin · 20/11 10:00 (Teams) · 📌 recopiée sur HD-111111' });
  });
  test('une ligne sans reste, ou sans numéro reconnu, reste entière dans l’état', () => {
    expect(valLine.valLineParts!('Q1 · ⏳ attendue de Camille Martin', 'Q1')).toEqual({ state: '⏳ attendue de Camille Martin', meta: '' });
    expect(valLine.valLineParts!('retirée', 'Q9')).toEqual({ state: 'retirée', meta: '' });
    expect(valLine.valLineParts!(null, 'Q1')).toEqual({ state: '', meta: '' });
  });
});

describe('validationLine : une demande de précision dit à qui est la balle', () => {
  const H = 3_600_000;
  const d = { q: 'Q3', state: 'a-preciser', decision: 'a-preciser', validator: 'Camille Martin', channel: 'teams', at: NOW - 50 * H, changes: 0, evt: 'e1' };
  test('à nous tant que rien n’est reparti ; au collègue une fois la précision donnée', () => {
    const ours = valLine.validationLine!({ ...d, ball: 'ours' }, NOW) as string;
    expect(ours).toMatch(/^Q3 · ↩ précision demandée par Camille Martin · à nous de répondre depuis 2 j · .* \(Teams\)$/);
    expect(valLine.validationLine!(d, NOW)).toBe(ours);   // sans `ball` (résumé plus ancien) : à nous
    expect(valLine.valLineParts!(ours, 'Q3').state).toBe('↩ précision demandée par Camille Martin');
    const theirs = valLine.validationLine!({ ...d, ball: 'theirs', clarifiedAt: NOW - 3 * H, hd: 'HD-111111', exported: 'ok' }, NOW) as string;
    expect(theirs).toMatch(/^Q3 · ⏳ précision donnée, réponse attendue de Camille Martin depuis 3 h · .* \(Teams\) · 📌 recopiée sur HD-111111$/);
    expect(valLine.validationLine!({ ...d, withdrawn: true }, NOW)).toContain('Q3 · retirée');
  });
});

const valReply = load(grab('valMany') + grab('valOurTurn') + grab('clarifyOrder'), ['valOurTurn', 'clarifyOrder']);
describe('« Répondre » sur une précision attendue de nous', () => {
  const i = { q: 'Q3', question: 'Les clients de la liste ont aussi la remise ?', state: 'a-preciser', decision: 'a-preciser', validator: 'Camille Martin', reserve: 'combien de clients ?' };
  test('offert tant que la balle est à nous, pas après ni sur une question retirée ou tranchée', () => {
    expect([i, { ...i, ball: 'ours' }, { ...i, ball: 'theirs' }, { ...i, withdrawn: true }, { ...i, state: 'tranchee' }, null].map((x) => valReply.valOurTurn!(x))).toEqual([true, true, false, false, false, false]);
  });
  test('la ligne tapée : qui demande quoi, la précision donnée ou la consigne de l’établir, puis la redéclaration', () => {
    const mine = valReply.clarifyOrder!(i, '  12 clients,\n tous Prestige ') as string;
    expect(mine).toBe('Camille Martin attend une précision sur Q3 (« Les clients de la liste ont aussi la remise ? ») — sa demande : « combien de clients ? ». Ma précision : « 12 clients, tous Prestige ». Prépare le message qui la lui donne dans le fil de la question, par la voie habituelle de tes messages, puis redéclare la question (validation expect, même --q Q3).');
    const none = valReply.clarifyOrder!(i, '') as string;
    expect(none).toContain('établis-le et prépare le message qui le lui donne ; si la précision ouvre un choix, pose-moi la question au lieu de répondre.');
    expect(none).not.toContain('Ma précision');
    // plusieurs personnes : seules celles qui demandent une précision sont nommées
    const many = { ...i, answers: [{ validator: 'Dominique Petit', decision: 'valide', reserve: null }, { validator: 'Camille Martin', decision: 'a-preciser', reserve: 'combien de clients ?' }] };
    expect(valReply.clarifyOrder!(many, 'x')).toMatch(/^Camille Martin attend une précision sur Q3 /);
  });
});

const valBadge = load(grab('validationBadge'), ['validationBadge']).validationBadge!;
describe('validationBadge : une précision attendue de nous passe en tête, hors du ✅', () => {
  const v = (o: object) => ({ total: 3, settled: 0, refused: 0, pending: 0, expected: 0, unqualified: 0, unanswered: 0, diverging: 0, ...o });
  test('seule, avec des validées, avec des attendues', () => {
    expect(valBadge(v({ pending: 1 }))).toBe('↩ 1 à nous de répondre');
    expect(valBadge(v({ pending: 1, settled: 2, expected: 1 }))).toBe('↩ 1 à nous de répondre · ✅ 2 validées · ⏳ 1 attendue');
    expect(valBadge(v({ settled: 1 }))).toBe('✅ 1 validée');
    expect(valBadge(v({ expected: 2 }))).toBe('⏳ 2 attendues');
    expect(valBadge(v({}))).toBe('3 questions');
    expect(valBadge(null)).toBeNull();
  });
});

describe('validationLine : la recopie sur le ticket', () => {
  const d = { q: 'Q1', state: 'tranchee', decision: 'valide', validator: 'Camille Martin', channel: 'teams', at: NOW, changes: 0, evt: 'e1' };
  const line = (x: object) => valLine.validationLine!({ ...d, ...x }, NOW) as string;
  test('recopiée : le ticket est nommé ; module éteint : rien', () => {
    expect(line({ hd: 'HD-111111', exported: 'ok' })).toContain(' · 📌 recopiée sur HD-111111');
    expect(line({ exported: 'ok' })).toContain('📌 recopiée sur le ticket');
    expect(line({ hd: 'HD-111111' })).toMatch(/\(Teams\)$/);
    expect(line({ hd: 'HD-111111', exported: 'echec' })).toContain('⚠️ recopie en échec sur HD-111111');
  });
  test('sans ticket nommé : alerte ; « aucun ticket » choisi : dit sans alerte ; nommé après coup : note à venir', () => {
    expect(line({ exported: 'skip:sans --hd' })).toContain('⚠️ aucun ticket nommé : pas de note');
    expect(line({ noTicket: true, exported: 'skip:aucun ticket' })).toMatch(/ · sans ticket$/);
    expect(line({ noTicket: true, exported: 'skip:sans --hd' })).toMatch(/ · sans ticket$/);
    expect(line({ hd: 'HD-111111', exported: 'a-venir' })).toContain('⏳ note à venir sur HD-111111');
    expect(line({ hd: 'AUTRE-1', exported: 'skip:ticket non reconnu' })).toContain('non recopiée (ticket non reconnu)');
    expect(line({ withdrawn: true, exported: 'skip:sans --hd' })).not.toContain('ticket');
  });
  test('non qualifiée : la ligne nomme l’auteur du message transmis, jamais le destinataire à sa place', () => {
    const q = { q: 'Q1', state: 'non-qualifiee', to: 'Camille Martin', at: NOW, expectedAt: NOW, changes: 0, evt: null };
    expect(valLine.validationLine!({ ...q, repliedBy: ['Compte Technique'] }, NOW)).toBe('Q1 · ⚠️ message de Compte Technique transmis, la session n’a rien enregistré');
    expect(valLine.validationLine!(q, NOW)).toBe('Q1 · ⚠️ une réponse a été transmise, la session n’a rien enregistré');
    expect(valLine.validationLine!(q, NOW)).not.toContain('Camille Martin');
  });
  test('valNeedsTicket : une décision pas en note, tant qu’elle peut encore l’être', () => {
    const needs = (x: object) => valLine.valNeedsTicket!({ ...d, ...x });
    expect(['skip:sans --hd', 'skip:aucun ticket', 'skip:ticket non reconnu', 'a-venir'].map((exported) => needs({ exported }))).toEqual([true, true, true, true]);
    expect(['ok', 'echec', 'attente', undefined].map((exported) => needs({ exported }))).toEqual([false, false, false, false]);
    expect(needs({ exported: 'skip:sans --hd', withdrawn: true })).toBe(false);
    expect(needs({ exported: 'skip:sans --hd', evt: null })).toBe(false);   // attendue : pas encore de décision
    expect(valLine.valNeedsTicket!(null)).toBe(false);
  });
  test('plusieurs personnes : la ligne dit qui a dit quoi, l’alerte quand un accord et un refus se font face', () => {
    const a1 = { validator: 'Camille Martin', decision: 'valide', channel: 'teams', at: NOW, evt: 'e1', changes: 0, hd: 'HD-111111', exported: 'ok' };
    const a2 = { validator: 'Dominique Petit', decision: 'refuse', channel: 'relayed', at: NOW, evt: 'e2', changes: 1, hd: null, exported: 'skip:sans --hd' };
    expect(line({ state: 'divergente', decision: 'refuse', answers: [a1, a2] })).toBe('Q1 · ⚠️ avis divergents · Camille Martin : validé · Dominique Petit : refusé');
    expect(line({ answers: [a1, { ...a2, decision: 'valide-reserve' }], changes: 1 })).toBe('Q1 · 2 avis · Camille Martin : validé · Dominique Petit : validé sous réserve · modifiée 1 fois');
    expect(line({ state: 'a-preciser', answers: [a1, { ...a2, decision: 'a-preciser' }] })).toContain('Q1 · ↩ à nous de répondre · Camille Martin : validé');
    expect(line({ state: 'a-preciser', ball: 'theirs', answers: [a1, { ...a2, decision: 'a-preciser' }] })).toContain('Q1 · ⏳ précision donnée · Camille Martin : validé');
    // une seule décision, ou une question retirée : la ligne d'avant
    expect(line({ answers: [a1] })).toMatch(/^Q1 · validé · Camille Martin · /);
    expect(line({ withdrawn: true, answers: [a1, a2] })).toMatch(/^Q1 · retirée · /);
    // dépliée : chaque personne a sa ligne, avec sa recopie
    expect(valLine.valAnswerLine!(a1)).toMatch(/^Camille Martin · validé · .+ \(Teams\) · 📌 recopiée sur HD-111111$/);
    expect(valLine.valAnswerLine!(a2)).toMatch(/^Dominique Petit · refusé · .+ \(rapportée, sans écrit\) · modifiée 1 fois · ⚠️ aucun ticket nommé : pas de note$/);
    expect(valLine.valNeedsTicket!(a2)).toBe(true);
    expect(valLine.valNeedsTicket!(a1)).toBe(false);
  });
});

const domainOwners = load(grab('domainOwners'), ['domainOwners']).domainOwners!;

describe('domainOwners : la puce « resp. domaine » d’une session', () => {
  test('les personnes de rôle owner, sans doublon, trois au plus', () => {
    expect(domainOwners([{ name: 'MARTIN Camille', role: 'requester' }, { name: ' DURAND Alex ', role: 'owner' }, { name: 'DURAND Alex', role: 'owner' },
      { name: 'PETIT Sam', role: 'owner' }, { name: 'LEROY Lou', role: 'owner' }, { name: 'ROUX Max', role: 'owner' }, { name: 'BLANC Eva', role: 'follower' }]))
      .toEqual(['DURAND Alex', 'PETIT Sam', 'LEROY Lou']);
  });
  test('rien d’exploitable ⇒ liste vide', () => {
    for (const p of [undefined, null, 'x', [], [null, 7, { role: 'owner' }, { name: '  ', role: 'owner' }]]) expect(domainOwners(p)).toEqual([]);
  });
});

describe('refusalHelp : pourquoi la livraison est refusée, et quoi faire', () => {
  const refusalHelp = load(grabConst('MACHINE_FR') + grab('refusalHelp'), ['refusalHelp']).refusalHelp!;
  const base = { step: 'Contrôles backend (build, tests)', detail: 'build de TestSuites en échec (code 1)', log: 'checks-backend.log' };
  test('disque plein : la PR n’est pas en cause, relancer la livraison passe en tête', () => {
    const h = refusalHelp({ ...base, machine: 'disk', errors: ['error MSB3021: Espace insuffisant sur le disque.'] });
    expect(h.why).toBe('« Contrôles backend (build, tests) » a échoué parce que le disque de ce poste était plein pendant le contrôle : la PR n’est pas en cause.');
    expect(h.todo).toMatch(/^Libère de la place .*, puis « Relancer la livraison »/);
    expect(h.lead).toBe('retry');
    expect(h.errors).toEqual(['error MSB3021: Espace insuffisant sur le disque.']);
  });
  test('aucune panne reconnue : le détail du lanceur, et la façon de trancher selon les erreurs', () => {
    const h = refusalHelp({ ...base, machine: null, errors: ['error CS1002: ; attendu'] });
    expect(h.why).toBe('« Contrôles backend (build, tests) » a échoué : build de TestSuites en échec (code 1).');
    expect(h.todo).toMatch(/^Lis les erreurs ci-dessous\./);
    expect(h.lead).toBeNull();
    expect(refusalHelp({ ...base, machine: null, errors: [] }).todo).toMatch(/^Le journal du contrôle ne dit rien de plus/);
  });
  test('sans cause lue (lanceur sans journal d’étapes) : null', () => {
    expect(refusalHelp(null)).toBeNull();
    expect(refusalHelp({ machine: 'disk' })).toBeNull();
  });
});

// ───── Mandat par ticket : quels tickets la session montre, et ce que dit le bandeau des validations ─────
const mandatePage = load(grab('mandateKey') + grab('mandateTickets') + grab('mandateHead') + grab('mandateTag') + grab('mandateWake') + grab('ownMandateWake') + grabConst('MANDATE_WHAT') + 'const LOCALE = "fr-FR";' + grab('mandateActLine'), ['mandateKey', 'mandateTickets', 'mandateHead', 'mandateActLine', 'mandateTag', 'mandateWake', 'ownMandateWake']);
describe('mandat par ticket (page)', () => {
  const { mandateKey, mandateTickets, mandateHead, mandateActLine, mandateTag, mandateWake, ownMandateWake } = mandatePage as Record<string, Fn>;
  const M = { 'hd-111111': { hd: 'HD-111111', at: 10, until: 99, acts: [{ at: 20, what: 'code', text: 'champ de page', sessionId: 's1' }] } };
  test('un ticket se reconnaît sans casse ni espaces', () => {
    expect(mandateKey!(' HD-111111 ')).toBe('hd-111111');
    expect(mandateKey!(null)).toBe('');
  });
  test('tickets des questions (récentes d’abord, retirées exclues), puis celui de la session, chacun une fois', () => {
    const items = [{ hd: 'HD-222222', at: 1 }, { hd: 'hd-111111', at: 5 }, { hd: 'HD-333333', at: 9, withdrawn: true }, { hd: null, at: 7 }];
    expect(mandateTickets!(items, 'HD-222222', M, 's9')).toEqual([{ hd: 'HD-111111', mandate: M['hd-111111'] }, { hd: 'HD-222222', mandate: null }]);
  });
  test('sans question : le ticket de la session, et un mandat qu’elle a déjà servi', () => {
    expect(mandateTickets!([], 'HD-444444', M, 's1')).toEqual([{ hd: 'HD-444444', mandate: null }, { hd: 'HD-111111', mandate: M['hd-111111'] }]);
    expect(mandateTickets!(null, null, M, 's2')).toEqual([]);
    expect(mandateTickets!(null, null, null, 's1')).toEqual([]);
  });
  test('le bandeau : la règle sans mandat, le ticket sous mandat sinon', () => {
    expect(mandateHead!([{ hd: 'HD-222222', mandate: null }])).toBe('une validation n’est pas un go');
    expect(mandateHead!([{ hd: 'HD-111111', mandate: M['hd-111111'] }, { hd: 'HD-222222', mandate: null }])).toBe('⚖ mandat sur HD-111111 : une validation y vaut go');
    expect(mandateHead!(null)).toBe('une validation n’est pas un go');
  });
  test('mandat donné : la session est prévenue d’une ligne, qui la renvoie aux limites et ne donne aucun go', () => {
    const w = mandateWake!('HD-111111') as string;
    expect(w).not.toContain('\n'); expect(w.length).toBeLessThan(600);
    expect(w.startsWith('⚖ Mandat posé à l’instant sur HD-111111')).toBe(true);
    expect(w).toContain('mandate status --hd HD-111111'); expect(w).toContain('dans ces limites seulement');
    expect(/\b(go|ok|oui|vas-y|feu vert|envoie)\b/i.test(w)).toBe(false);   // la ligne n’est pas un go : seul le mandat en est un
  });
  test('en tête de session : le mandat en vigueur se nomme, rien sans mandat', () => {
    expect(mandateTag!([{ hd: 'HD-111111', mandate: M['hd-111111'] }, { hd: 'HD-222222', mandate: null }])).toBe('⚖ Sous mandat · HD-111111');
    expect(mandateTag!([{ hd: 'HD-111111', mandate: M['hd-111111'] }, { hd: 'HD-333333', mandate: { hd: 'HD-333333', at: 1 } }])).toBe('⚖ Sous mandat · HD-111111, HD-333333');
    expect(mandateTag!([{ hd: 'HD-222222', mandate: null }])).toBe('');
    expect(mandateTag!(null)).toBe('');
  });
  test('mandat de la session : nommé seul, ou après ses tickets', () => {
    expect(mandateTag!([], true)).toBe('⚖ Sous mandat · merge de sa PR');
    expect(mandateTag!(null, true)).toBe('⚖ Sous mandat · merge de sa PR');
    expect(mandateTag!([{ hd: 'HD-111111', mandate: M['hd-111111'] }], true)).toBe('⚖ Sous mandat · HD-111111, merge de sa PR');
    expect(mandateTag!([{ hd: 'HD-222222', mandate: null }], false)).toBe('');
  });
  test('mandat de session donné : une ligne, qui renvoie aux limites et ne donne aucun go', () => {
    const w = ownMandateWake!() as string;
    expect(w).not.toContain('\n'); expect(w.length).toBeLessThan(600);
    expect(w.startsWith('⚖ Mandat posé à l’instant sur cette session')).toBe(true);
    expect(w).toContain('mandate status)'); expect(w).not.toContain('--hd'); expect(w).toContain('dans ces limites seulement');
    expect(/\b(go|ok|oui|vas-y|feu vert|envoie)\b/i.test(w)).toBe(false);
  });
  test('une ligne du journal : l’heure, le geste, son texte ; l’arrêt se voit', () => {
    expect(mandateActLine!({ at: NOW, what: 'merge', text: 'PR de la barre du lecteur' })).toBe('20/11 10:00 · merge : PR de la barre du lecteur');
    expect(mandateActLine!({ at: NOW, what: 'stop', text: 'touche un réglage' })).toContain('⚠ rend la main : touche un réglage');
    expect(mandateActLine!({ at: NOW, what: 'off', text: '' })).toBe('20/11 10:00 · mandat retiré');
  });
});

describe('suivi des mandats (page)', () => {
  const { mandateLogCounts, mandateLogLines, mandateLogState, mandateDecisionLine } = load(grabConst('MANDATE_DEC') + grab('mandateLogCounts') + grab('mandateLogLines') + grab('mandateLogState') + grab('mandateDecisionLine'),
    ['mandateLogCounts', 'mandateLogLines', 'mandateLogState', 'mandateDecisionLine']) as Record<string, Fn>;
  const D = { at: 15, q: 'Q1', decision: 'valide', validator: 'Camille Martin', channel: 'teams' };
  const P = { hd: 'HD-111111', at: 10, until: 99, ended: null, endAt: null, acts: [{ at: 20, what: 'code', text: 'champ' }, { at: 30, what: 'stop', text: 'réglage' }], decisions: [D] };
  test('les compteurs : en vigueur et finis, décisions, gestes faits, mains rendues', () => {
    expect(mandateLogCounts!([P, { ...P, ended: 'off', endAt: 40, acts: [{ at: 20, what: 'merge', text: '' }], decisions: [] }, null])).toEqual({ on: 1, ended: 1, decisions: 1, done: 2, stops: 1 });
    expect(mandateLogCounts!(null)).toEqual({ on: 0, ended: 0, decisions: 0, done: 0, stops: 0 });
  });
  test('le fil d’un mandat : décisions et gestes dans l’ordre du temps', () => {
    expect((mandateLogLines!(P) as { at: number; a?: unknown; d?: unknown }[]).map((x) => [x.at, x.d ? 'd' : 'a'])).toEqual([[15, 'd'], [20, 'a'], [30, 'a']]);
    expect(mandateLogLines!({})).toEqual([]);
    // Une décision d’avant le mandat est rangée à part : elle n’est pas dans le fil.
    expect(mandateLogLines!({ decisions: [{ ...D, before: true }], acts: [] })).toEqual([]);
  });
  test('l’état : en vigueur jusqu’à sa date, retiré, ou éteint', () => {
    const day = (n: number) => 'J' + n;
    expect(mandateLogState!(P, day)).toBe('en vigueur jusqu’au J99');
    expect(mandateLogState!({ ...P, ended: 'off', endAt: 40 }, day)).toBe('retiré le J40');
    expect(mandateLogState!({ ...P, ended: 'expired', endAt: 99 }, day)).toBe('éteint le J99 (30 jours)');
  });
  test('une décision : quand, laquelle, par qui', () => {
    const at = (n: number) => 'T' + n;
    expect(mandateDecisionLine!(D, at)).toBe('T15 · Q1 ✅ validé par Camille Martin (teams)');
    expect(mandateDecisionLine!({ ...D, decision: 'refuse', channel: null }, at)).toBe('T15 · Q1 ⛔ refusé par Camille Martin');
  });
});

describe('réponse passée par le veilleur : une ligne par état', () => {
  const { replyLine } = load(grabConst('REPLY_LEVEL') + 'const LOCALE = "fr-FR";' + grab('replyLine'), ['replyLine']) as Record<string, Fn>;
  const NOW = Date.UTC(2026, 10, 20, 9, 0), r = { to: 'Camille MARTIN', level: 'lu', at: NOW, dueAt: NOW + 600_000 };
  test('en attente : l’heure de départ, le temps restant, le niveau', () => {
    expect(replyLine!({ ...r, state: 'pending' }, NOW + 60_000)).toBe('⏳ Réponse à Camille MARTIN · part à 10:10 (dans 9 min) · lu, non vérifié sur le cas');
    expect(replyLine!({ ...r, state: 'pending' }, NOW + 600_000)).toContain('(imminent)');
    // Un message que la session écrit de son propre chef : ni niveau ni preuve.
    expect(replyLine!({ ...r, kind: 'out', state: 'pending' }, NOW + 60_000)).toBe('⏳ Message pour Camille MARTIN · part à 10:10 (dans 9 min)');
    expect(replyLine!({ ...r, kind: 'out', state: 'sent', doneAt: NOW }, NOW)).toBe('✉ Parti seul à 10:00 pour Camille MARTIN');
  });
  test('partie, retenue, refusée', () => {
    expect(replyLine!({ ...r, level: 'constate', state: 'sent', doneAt: NOW }, NOW)).toBe('✉ Partie seule à 10:00 pour Camille MARTIN · constaté sur le cas');
    expect(replyLine!({ ...r, state: 'held', doneAt: NOW }, NOW)).toBe('✋ Retenue à 10:00 : reste un brouillon pour Camille MARTIN');
    expect(replyLine!({ ...r, state: 'failed', error: '403' }, NOW)).toBe('⚠ Envoi à Camille MARTIN refusé : 403');
  });
});

describe('mandat proposé au lancement', () => {
  const { newMandateTicket } = load(grab('mandateKey') + grab('newMandateTicket'), ['newMandateTicket']) as Record<string, Fn>;
  const ok = { teams: true, far: false, write: true };
  test('le premier ticket cité, s’il n’a pas déjà un mandat', () => {
    expect(newMandateTicket!(['HD-111111', 'HD-222222'], {}, ok)).toBe('HD-111111');
    expect(newMandateTicket!(['hd-111111'], { 'hd-111111': { hd: 'HD-111111', at: 1 } }, ok)).toBeNull();
    expect(newMandateTicket!(['HD-111111'], null, ok)).toBe('HD-111111');
  });
  test('rien à proposer : aucun ticket, module éteint, autre poste, lecture seule', () => {
    expect(newMandateTicket!([], {}, ok)).toBeNull();
    expect(newMandateTicket!(null, {}, ok)).toBeNull();
    for (const o of [{ ...ok, teams: false }, { ...ok, far: true }, { ...ok, write: false }, null]) expect(newMandateTicket!(['HD-111111'], {}, o)).toBeNull();
  });
});

const asks = load(grabConst('ASK_PHASES') + grab('askTarget') + grab('askRows') + grab('askLine'), ['askTarget', 'askRows', 'askLine']);

describe('questions complémentaires à un diagnostic', () => {
  const runs = [
    { dir: 'HD-111111\\20261120-081500', at: 10, phase: 'diagnostic', sessionId: 's1' },
    { dir: 'HD-111111\\20261120-091500-suite', at: 20, phase: 'suite', sessionId: 's2' },
    { dir: 'HD-111111\\20261120-101500-dev', at: 30, phase: 'dev', sessionId: 's3' },
    { dir: 'HD-111111\\20261120-111500-suite', at: 40, phase: 'suite', sessionId: 's4', running: true },
  ];
  test('askTarget : le dernier diagnostic terminé dont la conversation se retrouve', () => {
    expect(asks.askTarget!(runs)).toEqual({ dir: 'HD-111111\\20261120-091500-suite', run: '20261120-091500-suite', phase: 'suite', at: 20 });
    expect(asks.askTarget!([{ ...runs[1], cwdGone: true }, runs[0]])).toMatchObject({ run: '20261120-081500' });
    expect(asks.askTarget!([{ ...runs[0], sessionId: null }, runs[2], runs[3]])).toBeNull();
    expect(asks.askTarget!(null)).toBeNull();
  });
  test('askRows : les questions de la demande, de la plus ancienne à la plus récente', () => {
    const all = [{ hd: '111111', at: 30, dir: 'c' }, { hd: '222222', at: 20, dir: 'b' }, { hd: 111111, at: 10, dir: 'a' }];
    expect(asks.askRows!(all, '111111').map((a: { dir: string }) => a.dir)).toEqual(['a', 'c']);
    expect(asks.askRows!(undefined, '111111')).toEqual([]);
  });
  test('askLine : en cours, répondu avec durée et coût, perdue, en échec avec son détail', () => {
    expect(asks.askLine!({ status: 'running' })).toEqual({ look: 'busy', text: '⏳ réponse en cours…' });
    expect(asks.askLine!({ status: 'done', seconds: 27, costUsd: 1.806 })).toEqual({ look: 'done', text: '✅ répondu · 27 s · 1.81 $' });
    expect(asks.askLine!({ status: 'done' }).text).toBe('✅ répondu');
    expect(asks.askLine!({ status: 'lost' }).look).toBe('waiting');
    expect(asks.askLine!({ status: 'failed', detail: 'budget dépassé' }).text).toBe('⛔ pas de réponse — budget dépassé');
  });
});
