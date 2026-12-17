// Récap groupé : plusieurs sessions attendent la même personne dans le même fil ⇒ un seul message numéroté, proposé à
// l'échéance d'une relance, envoyé sur le clic de l'utilisateur. Aucun accès à Graph ni à un modèle : tout est injecté.
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import {
  defaultCalendar, digestChat, digestHtml, digestMessageIds, digestPrompt, dismissDigest, judge, loadWaits, normDigest, parisAt, parseDigestLines, planDigest,
  digestOverdue, nextBusinessDayAt, pruneDigests, readDigests, saveWait, sendDigest, summarize, syncDigest, withoutAddressee, loginScope, defaultConfig, type Digest, type GraphMessage, type Summarizer, type Wait,
} from '../src/teams-watcher.ts';
import { teamsDigestsDue } from '../src/teams-waits.ts';

const HOUR = 3_600_000;
/** Mardi 10 mars 2026, 15 h à Paris : un message de 9 h a passé l'échéance de sa première relance (4 h ouvrées). */
const NOW = parisAt({ y: 2026, m: 3, d: 10 }, 15), MORNING = parisAt({ y: 2026, m: 3, d: 10 }, 9), NEXT_DAY = parisAt({ y: 2026, m: 3, d: 11 }, 10);
const cal = defaultCalendar;
const wait = (n: number, o: Partial<Wait> = {}): Wait => ({ v: 1, sessionId: `s${n}`, chatId: 'c1', messageId: String(1000 + n), sentAt: MORNING + n * 60_000, cwd: null, excerpt: `Bonjour, question ${n} en entier`, status: 'open', ...o });
const ids = (() => { let k = 0; return () => `d${++k}`; });
const lines: Summarizer = async (texts) => texts.map((t) => `Résumé de « ${t} »`);
const cfg = { digest: { enabled: true, min: 2 }, calendar: cal };

let root = '', dir = '';
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'tdg-')); dir = join(root, 'teams-waits'); mkdirSync(dir); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });
const put = (...ws: Wait[]) => { for (const w of ws) saveWait(dir, w); return ws; };
const byId = (id: string) => loadWaits(dir).find((w) => w.messageId === id)!;

describe('réglage', () => {
  test('éteint par défaut, seuil de 2 ; un seuil hors bornes revient à 2', () => {
    expect(normDigest(undefined)).toEqual({ enabled: false, min: 2 });
    expect(normDigest({ enabled: true, min: 3 })).toEqual({ enabled: true, min: 3 });
    expect(normDigest({ enabled: 'oui', min: 1 })).toEqual({ enabled: false, min: 2 });
  });
  test('allumé, « login » demande la portée d’envoi', () => {
    expect(loginScope(defaultConfig)).not.toContain('ChatMessage.Send');
    expect(loginScope({ ...defaultConfig, digest: { enabled: true, min: 2 } })).toContain('ChatMessage.Send');
  });
});

describe('planDigest', () => {
  test('pas de récap sous le seuil, ni tant qu’aucune relance n’est à l’échéance', () => {
    expect(planDigest(undefined, 'c1', 'Alex', [wait(1)], NOW, cal, 2, ids())).toBeNull();
    expect(planDigest(undefined, 'c1', 'Alex', [wait(1), wait(2)], MORNING + HOUR, cal, 2, ids())).toBeNull();
    expect(planDigest(undefined, 'c1', 'Alex', [wait(1), wait(2), wait(3, { chatId: 'autre' })], NOW, cal, 3, ids())).toBeNull();
  });
  test('à l’échéance : un point par attente, du plus ancien au plus récent, toutes à résumer', () => {
    // La troisième vient d'être envoyée : elle rejoint le récap, qui porte tous les points en attente.
    const p = planDigest(undefined, 'c1', 'Alex', [wait(3, { sentAt: NOW - 60_000 }), wait(2), wait(1)], NOW, cal, 2, ids())!;
    expect(p.digest).toMatchObject({ id: 'd1', chatId: 'c1', label: 'Alex', at: NOW });
    expect(p.digest.items.map((i) => [i.n, i.sessionId, i.messageId, i.raw])).toEqual([[1, 's1', '1001', true], [2, 's2', '1002', true], [3, 's3', '1003', true]]);
    expect(p.todo).toEqual(['1001', '1002', '1003']);
    expect(p.digest.intro).toMatch(/points en attente/);
  });
  test('une attente repoussée, relancée à la main, close, ou d’un autre canal n’y entre pas', () => {
    const ws = [wait(1), wait(2, { snoozeUntil: NOW + HOUR }), wait(3, { forceRemindAt: NOW }), wait(4, { status: 'replied' }), wait(5, { channel: 'ticket' }), wait(6)];
    expect(planDigest(undefined, 'c1', null, ws, NOW, cal, 2, ids())!.digest.items.map((i) => i.messageId)).toEqual(['1001', '1006']);
    expect(digestChat(ws, NOW, { enabled: true, min: 2 })).toBe(true);
    expect(digestChat(ws, NOW, { enabled: true, min: 3 })).toBe(false);
    expect(digestChat(ws, NOW, { enabled: false, min: 2 })).toBe(false);
  });
  test('récap déjà proposé : son id, sa date et ses lignes sont gardés ; seul le point neuf est à résumer', () => {
    const prev: Digest = { id: 'x', chatId: 'c1', label: 'Alex', at: NOW - 2 * HOUR, intro: 'Salut,', outro: 'Merci', items: [{ n: 1, sessionId: 's1', messageId: '1001', line: 'La question 1 ?' }, { n: 2, sessionId: 's9', messageId: '1009', line: 'partie' }] };
    const p = planDigest(prev, 'c1', 'Alex', [wait(1), wait(2)], NOW, cal, 2, ids())!;
    expect(p.digest).toMatchObject({ id: 'x', at: NOW - 2 * HOUR, intro: 'Salut,', outro: 'Merci' });
    expect(p.digest.items).toEqual([{ n: 1, sessionId: 's1', messageId: '1001', line: 'La question 1 ?' }, { n: 2, sessionId: 's2', messageId: '1002', line: 'Bonjour, question 2 en entier', raw: true }]);
    expect(p.todo).toEqual(['1002']);
  });
  test('une ligne restée à l’extrait est résumée de nouveau pendant 30 min, puis laissée', () => {
    const prev = (at: number): Digest => ({ id: 'x', chatId: 'c1', label: null, at, intro: '', outro: '', items: [{ n: 1, sessionId: 's1', messageId: '1001', line: 'extrait', raw: true }, { n: 2, sessionId: 's2', messageId: '1002', line: 'résumé' }] });
    expect(planDigest(prev(NOW - 10 * 60_000), 'c1', null, [wait(1), wait(2)], NOW, cal, 2, ids())!.todo).toEqual(['1001']);
    expect(planDigest(prev(NOW - 40 * 60_000), 'c1', null, [wait(1), wait(2)], NOW, cal, 2, ids())!.todo).toEqual([]);
  });
});

describe('résumé des points', () => {
  test('la demande numérote les messages et les tient pour des données', () => {
    const p = digestPrompt(['un', 'deux']);
    expect(p).toContain('<message n="2">\ndeux\n</message>');
    expect(p).toMatch(/DONNÉES/);
  });
  test('réponse du modèle : le tableau attendu, même entouré de texte ; sinon rien', () => {
    expect(parseDigestLines('Voici :\n["  La  question ? ", ""]', 2)).toEqual(['La question ?', null]);
    expect(parseDigestLines('["une seule"]', 2)).toBeNull();
    expect(parseDigestLines('pas de tableau', 1)).toBeNull();
    expect(parseDigestLines(undefined, 1)).toBeNull();
  });
});

describe('withoutAddressee', () => {
  test('le prénom du destinataire en tête de ligne est retiré quand il est dans le nom du chat', () => {
    expect(withoutAddressee('Alex, peux-tu valider le devis ?', 'Alex MARTIN')).toBe('Peux-tu valider le devis ?');
    expect(withoutAddressee('MARTIN, valides-tu ?', 'Alex MARTIN')).toBe('Valides-tu ?');
    expect(withoutAddressee('Élodie, où en est le lot 2 ?', 'Elodie Durand')).toBe('Où en est le lot 2 ?');
  });
  test('laissée telle quelle : autre mot, chat sans nom, pas de virgule', () => {
    expect(withoutAddressee('Enfin, peux-tu valider ?', 'Alex MARTIN')).toBe('Enfin, peux-tu valider ?');
    expect(withoutAddressee('Alex, peux-tu valider ?', null)).toBe('Alex, peux-tu valider ?');
    expect(withoutAddressee('Alex peux-tu valider ?', 'Alex MARTIN')).toBe('Alex peux-tu valider ?');
    expect(withoutAddressee('Alex, peux-tu valider ?', 'Devis du lot 2')).toBe('Alex, peux-tu valider ?');
  });
});

describe('syncDigest', () => {
  test('propose le récap à l’échéance, avec les lignes résumées du message d’origine', async () => {
    const ws = put(wait(1), wait(2));
    expect(await syncDigest(dir, 'c1', 'Alex', ws, (w) => (w.messageId === '1001' ? 'Le message 1 en entier' : null), NOW, cal, 2, lines, ids())).toBe('new');
    expect(readDigests(dir).open.c1!.items).toEqual([
      { n: 1, sessionId: 's1', messageId: '1001', line: 'Résumé de « Le message 1 en entier »' },
      { n: 2, sessionId: 's2', messageId: '1002', line: 'Résumé de « Bonjour, question 2 en entier »' },
    ]);
    expect(await syncDigest(dir, 'c1', 'Alex', ws, () => null, NOW + 120_000, cal, 2, async () => { throw new Error('pas rappelé'); }, ids())).toBe('kept');
  });
  test('modèle en panne : la ligne reste l’extrait, marquée à résumer', async () => {
    const ws = put(wait(1), wait(2));
    expect(await syncDigest(dir, 'c1', null, ws, () => null, NOW, cal, 2, async () => null, ids())).toBe('new');
    expect(readDigests(dir).open.c1!.items.map((i) => [i.line, i.raw])).toEqual([['Bonjour, question 1 en entier', true], ['Bonjour, question 2 en entier', true]]);
  });
  test('une réponse arrivée : sous le seuil, le récap proposé tombe', async () => {
    const ws = put(wait(1), wait(2));
    await syncDigest(dir, 'c1', null, ws, () => null, NOW, cal, 2, lines, ids());
    expect(await syncDigest(dir, 'c1', null, [ws[0]!], () => null, NOW + 120_000, cal, 2, lines, ids())).toBe('dropped');
    expect(readDigests(dir).open).toEqual({});
    expect(await syncDigest(dir, 'c1', null, [ws[0]!], () => null, NOW + 240_000, cal, 2, lines, ids())).toBe('none');
  });
  test('récap envoyé pendant la passe : les attentes relues sur disque ne le font pas renaître', async () => {
    const stale = put(wait(1), wait(2));
    await syncDigest(dir, 'c1', null, stale, () => null, NOW, cal, 2, lines, ids());
    expect(await sendDigest(dir, cfg, 'c1', { items: [{ messageId: '1001', line: 'un' }, { messageId: '1002', line: 'deux' }] }, NOW + 60_000, async () => ({ id: '9000' }))).toBeNull();
    // La passe en cours tient encore les attentes d'avant l'envoi.
    expect(await syncDigest(dir, 'c1', null, stale, () => null, NOW + 61_000, cal, 2, lines, ids())).toBe('none');
    expect(readDigests(dir).open).toEqual({});
  });
  test('fin de passe : le récap d’un fil sans attente vivante tombe', async () => {
    await syncDigest(dir, 'c1', null, put(wait(1), wait(2)), () => null, NOW, cal, 2, lines, ids());
    pruneDigests(dir, new Set(['c1']), NOW);
    expect(Object.keys(readDigests(dir).open)).toEqual(['c1']);
    pruneDigests(dir, new Set(), NOW);
    expect(readDigests(dir).open).toEqual({});
  });
});

test('récap proposé depuis un jour ouvré et pas traité : il ne retient plus les relances', () => {
  const at = nextBusinessDayAt(NOW, 11);
  expect(digestOverdue(undefined, at)).toBe(false);
  expect(digestOverdue({ at }, at + HOUR)).toBe(false);
  expect(digestOverdue({ at }, nextBusinessDayAt(at, 10))).toBe(true);
});

describe('sendDigest', () => {
  const posts: { path: string; body: unknown }[] = [];
  const post = async (path: string, body: unknown) => { posts.push({ path, body }); return { id: '9000', createdDateTime: new Date(NOW + 1000).toISOString() }; };
  beforeEach(async () => { posts.length = 0; await syncDigest(dir, 'c1', 'Alex', put(wait(1), wait(2), wait(3)), () => null, NOW, cal, 2, lines, ids()); });

  test('éteint, fil sans récap, aucun point retenu : rien ne part', async () => {
    expect(await sendDigest(dir, { ...cfg, digest: { enabled: false, min: 2 } }, 'c1', { items: [{ messageId: '1001', line: 'un' }] }, NOW, post)).toMatch(/éteint/);
    expect(await sendDigest(dir, cfg, 'inconnu', { items: [{ messageId: '1001', line: 'un' }] }, NOW, post)).toMatch(/introuvable/);
    expect(await sendDigest(dir, cfg, 'c1', { items: [{ messageId: '4242', line: 'pas un point du récap' }, { messageId: '1001', line: '   ' }] }, NOW, post)).toBe('aucun point à envoyer');
    expect(posts).toEqual([]);
  });
  test('un message numéroté, texte échappé ; les points retenus sont relancés, le point retiré est repoussé', async () => {
    expect(await sendDigest(dir, cfg, 'c1', { items: [{ messageId: '1003', line: 'Trois <b>?</b>' }, { messageId: '1001', line: ' Un  ? ' }], intro: 'Salut Alex,', outro: '' }, NOW, post)).toBeNull();
    expect(posts).toEqual([{ path: '/chats/c1/messages', body: { body: { contentType: 'html', content: '<p>Salut Alex,</p><ol><li>Un ?</li><li>Trois &lt;b&gt;?&lt;/b&gt;</li></ol>' } } }]);
    expect(byId('1001')).toMatchObject({ status: 'open', reminders: 1, lastRemindAt: NOW, digest: { id: '9000', n: 1 }, userActionAt: NOW });
    expect(byId('1003')).toMatchObject({ reminders: 1, digest: { id: '9000', n: 2 } });
    expect(byId('1002')).toMatchObject({ snoozeUntil: NEXT_DAY, userActionAt: NOW });
    expect(byId('1002').reminders ?? 0).toBe(0);
    const st = readDigests(dir);
    expect(st.open).toEqual({});
    expect(st.sent).toMatchObject([{ chatId: 'c1', intro: 'Salut Alex,', outro: '', sent: { id: '9000', at: NOW + 1000 }, items: [{ n: 1, messageId: '1001', line: 'Un ?' }, { n: 2, messageId: '1003', line: 'Trois <b>?</b>' }] }]);
    expect(digestMessageIds(dir)).toEqual(['9000']);
    expect(await sendDigest(dir, cfg, 'c1', { items: [{ messageId: '1001', line: 'un' }] }, NOW, post)).toMatch(/introuvable/);
  });
  test('sans phrases envoyées par la page : celles du récap proposé', async () => {
    await sendDigest(dir, cfg, 'c1', { items: [{ messageId: '1001', line: 'Un ?' }] }, NOW, post);
    expect((posts[0]!.body as { body: { content: string } }).body.content).toBe('<p>Bonjour, je regroupe ici les points en attente de réponse :</p><ol><li>Un ?</li></ol><p>Une réponse par numéro suffit. Merci !</p>');
  });
  test('une attente close entre-temps ne part pas', async () => {
    saveWait(dir, { ...byId('1002'), status: 'injected' });
    await sendDigest(dir, cfg, 'c1', { items: [{ messageId: '1001', line: 'Un ?' }, { messageId: '1002', line: 'Deux ?' }] }, NOW, post);
    expect((posts[0]!.body as { body: { content: string } }).body.content).toContain('<ol><li>Un ?</li></ol>');
    expect(byId('1002').status).toBe('injected');
  });
  test('envoi refusé par Graph : l’erreur remonte, le récap reste proposé, aucune relance comptée', async () => {
    expect(await sendDigest(dir, cfg, 'c1', { items: [{ messageId: '1001', line: 'Un ?' }] }, NOW, async () => { throw new Error('Graph 403'); })).toBe('envoi refusé : Graph 403');
    expect(Object.keys(readDigests(dir).open)).toEqual(['c1']);
    expect(byId('1001').reminders ?? 0).toBe(0);
  });
  test('le récap envoyé n’est pas une reprise en main par l’utilisateur', () => {
    const m: GraphMessage = { id: '9000', createdDateTime: new Date(NOW).toISOString(), from: { user: { id: 'moi', displayName: 'Moi' } }, body: { contentType: 'html', content: '<ol><li>Un ?</li></ol>' } };
    expect(judge(wait(1), [m], 'moi', new Set(['1001']), NOW + 60_000).kind).toBe('taken-over');
    expect(judge(wait(1), [m], 'moi', new Set(['1001', '9000']), NOW + 60_000).kind).toBe('none');
  });
  test('« Pas maintenant » : le récap tombe, ses points sont repoussés au jour ouvré suivant, où il est reproposé', async () => {
    expect(dismissDigest(dir, 'inconnu', NOW)).toMatch(/introuvable/);
    expect(dismissDigest(dir, 'c1', NOW)).toBeNull();
    expect(readDigests(dir).open).toEqual({});
    expect(loadWaits(dir).map((w) => w.snoozeUntil)).toEqual([NEXT_DAY, NEXT_DAY, NEXT_DAY]);
    expect(await syncDigest(dir, 'c1', null, loadWaits(dir), () => null, NOW + 120_000, cal, 2, lines, ids())).toBe('none');
    expect(await syncDigest(dir, 'c1', null, loadWaits(dir), () => null, NEXT_DAY + 60_000, cal, 2, lines, ids())).toBe('new');
  });
});

describe('résumé lu par la page', () => {
  test('le récap proposé, ses points encore ouverts, et la marque sur chaque attente', async () => {
    const ws = put(wait(1), wait(2), wait(3));
    await syncDigest(dir, 'c1', 'Alex', ws, () => null, NOW, cal, 2, lines, ids());
    const closed = [ws[0]!, ws[1]!, { ...ws[2]!, status: 'dismissed' as const }];
    const s = summarize(closed, true, NOW, true, cal, readDigests(dir));
    expect(s.digests).toMatchObject([{ chatId: 'c1', label: 'Alex', at: NOW, items: [{ n: 1, sessionId: 's1', messageId: '1001' }, { n: 2, sessionId: 's2', messageId: '1002' }] }]);
    expect(s.sessions.s1![0]!.digest).toBe('proposed');
    expect(summarize(ws, true, NOW, true, cal).digests).toBeUndefined();
    await sendDigest(dir, cfg, 'c1', { items: [{ messageId: '1001', line: 'Un ?' }] }, NOW, async () => ({ id: '9000' }));
    const after = summarize(loadWaits(dir), true, NOW, true, cal, readDigests(dir));
    expect(after.digests).toBeUndefined();
    expect(after.sessions.s1![0]).toMatchObject({ digest: 'sent', reminders: 1, next: { kind: 'remind', at: NEXT_DAY } });
    expect(JSON.parse(readFileSync(join(dir, '_summary.json'), 'utf8')).sessions.s1[0].digest).toBe('sent');
  });
  test('corps du récap : liste numérotée, phrases facultatives', () => {
    expect(digestHtml('', ['a & b'], '')).toBe('<ol><li>a &amp; b</li></ol>');
  });
});

describe('teamsDigestsDue', () => {
  const now = 1_800_000_000_000;
  const d = (o: Record<string, unknown> = {}) => ({ chatId: 'c1', label: 'Alex', at: now - 1000, items: [{}, {}, {}], ...o });
  test('notifie un récap proposé, une seule fois ; le même fil reproposé plus tard est renotifié', () => {
    const seen = new Set<string>();
    expect(teamsDigestsDue({ digests: [d()] }, seen, now)).toEqual([{ title: '📋 Récap à envoyer — Alex', text: '3 points en attente de réponse : un seul message à la place des relances (💬 Conversations)' }]);
    expect(teamsDigestsDue({ digests: [d()] }, seen, now)).toEqual([]);
    expect(teamsDigestsDue({ digests: [d({ at: now })] }, seen, now)).toHaveLength(1);
  });
  test('rien pour un récap ancien au démarrage, ni pour un résumé sans récap ou mal formé', () => {
    const seen = new Set<string>();
    expect(teamsDigestsDue({ digests: [d({ at: now - 700000 })] }, seen, now)).toEqual([]);
    expect(teamsDigestsDue({ digests: [d({ at: now - 700000 })] }, seen, now + 1000)).toEqual([]);
    expect(teamsDigestsDue({ sessions: {} }, seen, now)).toEqual([]);
    expect(teamsDigestsDue({ digests: 'x' }, seen, now)).toEqual([]);
    expect(teamsDigestsDue(null, seen, now)).toEqual([]);
    expect(teamsDigestsDue({ digests: [d({ label: null })] }, new Set(), now)[0]!.title).toBe('📋 Récap à envoyer — un chat Teams');
  });
});

// ───── Redistribution des réponses à un récap envoyé ─────
import { digestKeeps, digestNote, injectionText, parseRoute, record, replyLines, routeDigestReplies, routePrompt, splitByNumber, GROUP_MS, TOOL, type Router } from '../src/teams-watcher.ts';

describe('découpage par numéro', () => {
  test('une ligne qui commence par le numéro d’un point ouvre sa part ; la suite lui revient', () => {
    expect(splitByNumber('Hello,\n1. oui\n3) non, pas avant mars\ncar le lot 2 bloque\nQ2 : à voir', 3)).toEqual({ '1': 'oui', '2': 'à voir', '3': 'non, pas avant mars car le lot 2 bloque' });
    expect(splitByNumber('Point 2 - d’accord\n#1: ok', 2)).toEqual({ '1': 'ok', '2': 'd’accord' });
  });
  test('un chiffre en début de ligne n’est pas toujours un point', () => {
    for (const t of ['2 semaines de délai', '1-2 jours', '10/12 au plus tôt', '4. hors du récap', '1.5 jour', 'oui pour tout']) expect(splitByNumber(t, 3), t).toBeNull();
  });
  test('liste numérotée de Teams : les numéros sont rétablis', () => {
    const html = '<p>Voilà :</p><ol><li>oui</li><li>non</li></ol>';
    expect(splitByNumber(replyLines(html), 2)).toEqual({ '1': 'oui', '2': 'non' });
    expect(replyLines('<ul><li>sans numéro</li></ul>')).toBe('• sans numéro');
  });
});

describe('découpage par le modèle', () => {
  test('la demande porte le récap numéroté et la réponse, comme des données', () => {
    const p = routePrompt(['Un ?', 'Deux ?'], 'oui pour le premier');
    expect(p).toContain('<recap>\n1. Un ?\n2. Deux ?\n</recap>');
    expect(p).toContain('<reponse>\noui pour le premier\n</reponse>');
    expect(p).toMatch(/DONNÉES/);
  });
  test('réponse du modèle : les numéros valides seulement ; objet vide ou illisible ⇒ il ne sait pas', () => {
    expect(parseRoute('Voici : {"1": " oui ", "7": "hors récap", "2": ""}', 3)).toEqual({ '1': 'oui' });
    expect(parseRoute('{}', 3)).toBeNull();
    expect(parseRoute('["oui"]', 3)).toBeNull();
    expect(parseRoute('je ne sais pas', 3)).toBeNull();
    expect(parseRoute(undefined, 3)).toBeNull();
  });
});

describe('routeDigestReplies', () => {
  const ME = 'moi', SENT = NOW + 1000;
  const gm = (id: string, at: number, html: string, o: Partial<GraphMessage> = {}): GraphMessage => ({ id, createdDateTime: new Date(at).toISOString(), from: { user: { id: 'alex', displayName: 'Alex Martin' } }, body: { contentType: 'html', content: html }, ...o });
  const quote = (id: string) => ({ attachments: [{ contentType: 'messageReference', content: JSON.stringify({ messageId: id }) }] });
  const never: Router = async () => { throw new Error('modèle appelé à tort'); };
  const ALL = new Set(['1001', '1002', '1003']);
  const routes = () => readDigests(dir).sent[0]!.routes ?? {};
  beforeEach(async () => {
    await syncDigest(dir, 'c1', 'Alex', put(wait(1), wait(2), wait(3)), () => null, NOW, cal, 2, lines, ids());
    await sendDigest(dir, cfg, 'c1', { items: [{ messageId: '1001', line: 'Un ?' }, { messageId: '1002', line: 'Deux ?' }, { messageId: '1003', line: 'Trois ?' }] }, NOW, async () => ({ id: '9000', createdDateTime: new Date(SENT).toISOString() }));
  });

  test('réponse numérotée : chaque point reçoit sa part, sans modèle', async () => {
    const msgs = [gm('9100', SENT + 60_000, '<p>1. oui</p><p>3. non</p>')];
    const ds = await routeDigestReplies(dir, 'c1', msgs, ME, ALL, ALL, SENT + 60_000 + GROUP_MS, never);
    expect(routes()).toEqual({ '9100': { to: [1, 3], by: 'number', parts: { '1': 'oui', '3': 'non' } } });
    expect(['1001', '1002', '1003'].map((id) => digestKeeps(byId(id), '9100', ds))).toEqual([true, false, true]);
    // Une attente du fil hors du récap ne reçoit pas une réponse numérotée.
    expect(digestKeeps(wait(4), '9100', ds)).toBe(false);
    // Déjà répartie : pas de second passage.
    await routeDigestReplies(dir, 'c1', msgs, ME, ALL, ALL, SENT + 10 * GROUP_MS, never);
    expect(Object.keys(routes())).toEqual(['9100']);
  });
  test('rafale pas encore calmée, message de l’utilisateur, message d’avant le récap : rien n’est réparti', async () => {
    const msgs = [gm('9100', SENT + 60_000, '1. oui'), gm('8000', SENT - 60_000, '2. avant le récap'), gm('9050', SENT + 30_000, '3. moi', { from: { user: { id: ME } } })];
    await routeDigestReplies(dir, 'c1', msgs, ME, ALL, ALL, SENT + 60_000 + GROUP_MS - 1, never);
    expect(routes()).toEqual({});
    await routeDigestReplies(dir, 'c1', msgs, ME, ALL, ALL, SENT + 60_000 + GROUP_MS, never);
    expect(Object.keys(routes())).toEqual(['9100']);
  });
  test('une rafale est répartie d’un bloc : chaque message porte la même décision', async () => {
    const msgs = [gm('9100', SENT + 60_000, '1. oui'), gm('9101', SENT + 70_000, 'sauf pour mars')];
    await routeDigestReplies(dir, 'c1', msgs, ME, ALL, ALL, SENT + 70_000 + GROUP_MS, never);
    expect(routes()['9100']).toEqual({ to: [1], by: 'number', parts: { '1': 'oui sauf pour mars' } });
    expect(routes()['9101']).toEqual(routes()['9100']);
  });
  test('sans numéro : le modèle tranche ; une attente hors récap la reçoit encore, sauf si le collègue a cité le récap', async () => {
    const asked: string[][] = [];
    const model: Router = async (points, reply) => { asked.push([...points, reply]); return { '2': 'ok pour le deuxième' }; };
    let ds = await routeDigestReplies(dir, 'c1', [gm('9100', SENT + 60_000, 'ok pour le deuxième')], ME, ALL, ALL, SENT + 60_000 + GROUP_MS, model);
    expect(asked).toEqual([['Un ?', 'Deux ?', 'Trois ?', 'ok pour le deuxième']]);
    expect(routes()['9100']).toEqual({ to: [2], by: 'model', parts: { '2': 'ok pour le deuxième' } });
    expect([digestKeeps(byId('1001'), '9100', ds), digestKeeps(byId('1002'), '9100', ds), digestKeeps(wait(4), '9100', ds)]).toEqual([false, true, true]);
    ds = await routeDigestReplies(dir, 'c1', [gm('9200', SENT + 600_000, 'et le troisième aussi', quote('9000'))], ME, ALL, ALL, SENT + 600_000 + GROUP_MS, async () => ({ '3': 'le troisième aussi' }));
    expect(routes()['9200']).toMatchObject({ to: [3], by: 'model', quoted: true });
    expect(digestKeeps(wait(4), '9200', ds)).toBe(false);
  });
  test('le modèle ne sait pas, ou tombe : la réponse reste remise à tous', async () => {
    let ds = await routeDigestReplies(dir, 'c1', [gm('9100', SENT + 60_000, 'je regarde')], ME, ALL, ALL, SENT + 60_000 + GROUP_MS, async () => null);
    expect(routes()['9100']).toEqual({ to: 'all', by: 'all' });
    ds = await routeDigestReplies(dir, 'c1', [gm('9200', SENT + 600_000, 'hum')], ME, ALL, ALL, SENT + 600_000 + GROUP_MS, async () => { throw new Error('panne'); });
    expect(routes()['9200']).toEqual({ to: 'all', by: 'all' });
    expect(['1001', '1002', '1003'].map((id) => digestKeeps(byId(id), '9200', ds))).toEqual([true, true, true]);
    expect(digestKeeps(wait(4), '9200', ds)).toBe(true);
  });
  test('un message qui cite l’envoi d’une session n’est pas réparti : la citation désigne déjà sa session', async () => {
    const ds = await routeDigestReplies(dir, 'c1', [gm('9100', SENT + 60_000, '1. oui', quote('1002'))], ME, ALL, ALL, SENT + 60_000 + GROUP_MS, never);
    expect(routes()).toEqual({});
    expect(digestKeeps(byId('1001'), '9100', ds)).toBe(true);
  });
  test('plus aucune attente vivante dans le récap : le modèle n’est pas appelé', async () => {
    await routeDigestReplies(dir, 'c1', [gm('9100', SENT + 60_000, 'merci')], ME, ALL, new Set(), SENT + 60_000 + GROUP_MS, never);
    expect(routes()['9100']).toEqual({ to: 'all', by: 'all' });
  });
  test('fil sans récap envoyé : rien', async () => {
    expect(await routeDigestReplies(dir, 'autre', [gm('9100', SENT + 60_000, '1. oui')], ME, ALL, ALL, SENT + 10 * GROUP_MS, never)).toEqual([]);
    expect(routes()).toEqual({});
  });
  test('la remise dit le point de la session et la part qui lui revient, à la place de l’avertissement « fil partagé »', async () => {
    const ds = await routeDigestReplies(dir, 'c1', [gm('9100', SENT + 60_000, '<p>1. oui</p><p>3. non</p>')], ME, ALL, ALL, SENT + 60_000 + GROUP_MS, never);
    const reply = { id: '9100', at: SENT + 60_000, from: 'Alex Martin', text: '1. oui 3. non', files: [] };
    const note = digestNote(byId('1003'), [reply], ds);
    expect(note).toContain('ta question était le point 3 (« Trois ? »)');
    expect(note).toContain('Ce qui répond à ton point : « non ».');
    expect(digestNote(byId('1002'), [reply], ds)).toBe('');
    const text = injectionText(byId('1003'), [reply], undefined, [], [wait(1)], note);
    expect(text).toContain('une réponse au récap groupé');
    expect(text).not.toContain('Fil partagé');
    expect(injectionText(byId('1003'), [reply], undefined, [], [wait(1)])).toContain('Fil partagé');
  });
  test('la session qui relance elle-même dans le fil garde son point du récap', async () => {
    const hook = { session_id: 's2', tool_name: TOOL, cwd: null, tool_input: { chatId: 'c1', body: 'Petit complément sur ma question' }, tool_response: `Message posted to chat.\nid: ${SENT + 30_000}` };
    const w = record(dir, hook, SENT + 31_000)!;
    expect(w).toMatchObject({ sessionId: 's2', status: 'open', digest: { id: '9000', n: 2 } });
    const ds = await routeDigestReplies(dir, 'c1', [gm('9100', SENT + 60_000, '2. oui')], ME, new Set([...ALL, w.messageId]), ALL, SENT + 60_000 + GROUP_MS, never);
    expect(digestKeeps(w, '9100', ds)).toBe(true);
    expect(digestKeeps(byId('1001'), '9100', ds)).toBe(false);
  });
});
