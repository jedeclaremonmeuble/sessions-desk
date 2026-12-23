// Send-TeamsAlerts porté dans Node (serveur principal) : une alerte par message, jamais deux, et
// rien pour une alerte déjà ancienne au démarrage.
import { describe, expect, it, test } from 'vitest';
import type { Session } from '../src/state.ts';
import { teamsHolding, teamsAlertsDue, teamsUndeliveredDue, teamsLinksUndeliveredDue, teamsInboundUndeliveredDue, INBOUND_STALE_MS, UNDELIVERED_AFTER_MS, UNDELIVERED_AGAIN_MS } from '../src/teams-waits.ts';
import { inboundFail, type InboundChat } from '../src/teams-watcher.ts';
import { waitAlertsGrouped as teamsAlertsGrouped } from '../src/waits.ts';

const now = 1_800_000_000_000;
const sess = [{ sessionId: 'aaaaaaaa-1111', pid: 42, title: 'Fil Camille', name: 'nom' } as unknown as Session];
const wait = (o: Record<string, unknown>) => ({ messageId: 'm1', chatLabel: 'Camille', reminders: 2, excerpt: 'tu as vu ?', ...o });

describe('teamsAlertsDue', () => {
  it('notifie une attente alertée, une seule fois', () => {
    const seen = new Set<string>();
    const summary = { sessions: { 'aaaaaaaa-1111': [wait({ alertedAt: now - 1000 })] } };
    const a = teamsAlertsDue(summary, seen, { now, sessions: sess });
    expect(a).toEqual([{ session: { sessionId: 'aaaaaaaa-1111', pid: 42 }, title: "🔔 Camille n'a pas répondu (2 relances)", text: 'Fil Camille — « tu as vu ? »', who: 'Camille' }]);
    expect(teamsAlertsDue(summary, seen, { now, sessions: sess })).toEqual([]);
  });
  it('lecture de la question connue à l’échéance : le titre dit « pas vue » ou « vue », pas un nombre de relances', () => {
    const a = teamsAlertsDue({ sessions: { 'aaaaaaaa-1111': [wait({ chatLabel: 'ticket HD-111111', reminders: 0, alertedAt: now, seenNote: 'pas vue par Camille Martin (vue par personne)' })] } }, new Set(), { now, sessions: sess });
    expect(a[0]!.title).toBe('🔔 ticket HD-111111 : sans réponse, pas vue par Camille Martin (vue par personne)');
  });
  it('ignore les attentes non alertées et les alertes de plus de 10 min (sans les renotifier ensuite)', () => {
    const seen = new Set<string>();
    const summary = { sessions: { 'aaaaaaaa-1111': [wait({}), wait({ messageId: 'm2', alertedAt: now - 700000 })] } };
    expect(teamsAlertsDue(summary, seen, { now, sessions: sess })).toEqual([]);
    expect(seen.has('m2')).toBe(true);
    expect(seen.has('m1')).toBe(false);
  });
  it('session fermée : libellé = début de l’id, pid 0 ; chat sans nom', () => {
    const a = teamsAlertsDue({ sessions: { 'bbbbbbbb-2222': wait({ chatLabel: '', alertedAt: now }) } }, new Set(), { now, sessions: [] });
    expect(a[0]).toMatchObject({ session: { sessionId: 'bbbbbbbb-2222', pid: 0 }, title: "🔔 le chat Teams n'a pas répondu (2 relances)", text: 'bbbbbbbb — « tu as vu ? »' });
  });
  it('résumé absent ou mal formé : rien', () => {
    expect(teamsAlertsDue(null, new Set(), { now, sessions: [] })).toEqual([]);
    expect(teamsAlertsDue({ sessions: [] }, new Set(), { now, sessions: [] })).toEqual([]);
  });
});

describe('teamsAlertsGrouped', () => {
  const alert = (who: string, sid = 'aaaaaaaa-1111') => ({ session: { sessionId: sid, pid: 42 }, title: `🔔 ${who} n'a pas répondu (0 relances)`, text: 'Fil — « tu as vu ? »', who });
  it('une seule alerte : telle quelle ; aucune : rien', () => {
    expect(teamsAlertsGrouped([])).toEqual([]);
    expect(teamsAlertsGrouped([alert('Camille')])).toEqual([alert('Camille')]);
  });
  it('plusieurs au même tour : une notification qui les compte, nomme les trois premières et ouvre la page', () => {
    const many = ['ticket AB-111111 « Espace client »', 'Camille', 'Camille', 'ticket AB-222222 « ' + 'x'.repeat(60) + ' »', 'Dominique'].map((w) => alert(w));
    expect(teamsAlertsGrouped(many)).toEqual([{ session: { sessionId: null, pid: 0 }, title: '🔔 5 attentes restées sans réponse',
      text: 'ticket AB-111111 « Espace client » · Camille · ticket AB-222222 « ' + 'x'.repeat(28) + '… · +1', who: many.map((a) => a.who).filter((w, i, l) => l.indexOf(w) === i).join(', ') }]);
    expect(teamsAlertsGrouped([alert('Camille'), alert('Dominique', 'bbbbbbbb-2222')])[0]).toMatchObject({ title: '🔔 2 attentes restées sans réponse', text: 'Camille · Dominique' });
  });
  it('alertes sorties d’un résumé : huit tickets à la même échéance ne font qu’une notification', () => {
    const list = Array.from({ length: 8 }, (_, i) => wait({ messageId: 'm' + i, chatLabel: 'ticket AB-11111' + i, reminders: 0, alertedAt: now, channel: 'ticket' }));
    const due = teamsAlertsDue({ sessions: { 'aaaaaaaa-1111': list } }, new Set(), { now, sessions: sess });
    expect(due).toHaveLength(8);
    expect(teamsAlertsGrouped(due)).toHaveLength(1);
  });
});

test('fin de course : un brouillon jamais envoyé et une relance pas partie se disent ; la session n’est plus retenue', () => {
  const now = 1_000_000_000, one = (o: Record<string, unknown>) => teamsAlertsDue({ sessions: { s: [wait({ alertedAt: now, ...o })] } }, new Set(), { now, sessions: [] } as unknown as Parameters<typeof teamsAlertsDue>[2])[0]!.title;
  expect(one({ pendingSend: true })).toBe('✉️ Camille : brouillon jamais envoyé');
  expect(one({ unsent: true })).toBe("🔔 Camille n'a pas répondu (la relance demandée n'est pas partie)");
  expect(one({})).toBe("🔔 Camille n'a pas répondu (2 relances)");
  expect([...teamsHolding({ sessions: { a: [{ status: 'open', stalledAt: 1 }], b: [{ status: 'open' }] } })]).toEqual([['b', 'open']]);
});

describe('teamsUndeliveredDue', () => {
  const SID = 'aaaaaaaa-1111', MIN = 60_000;
  const replied = (o: Record<string, unknown> = {}) => ({ sessions: { [SID]: [wait({ status: 'replied', repliedAt: now - UNDELIVERED_AFTER_MS, replyFrom: 'Camille Martin', lastError: 'console de la session inaccessible', ...o })] } });
  const idle = [{ ...sess[0]!, status: 'idle' } as unknown as Session];
  test('réponse non remise depuis le délai : annoncée quand l’échéance est franchie, avec la raison', () => {
    const a = teamsUndeliveredDue(replied(), { now, sessions: idle }, now - 2000);
    expect(a).toHaveLength(1);
    expect(a[0]!.title).toBe('💬 Fil Camille : réponse de Camille Martin non remise depuis 15 min');
    expect(a[0]!.text).toContain('Raison : console de la session inaccessible');
    expect(a[0]!.session).toEqual({ sessionId: SID, pid: 42 });
    expect(a[0]!.solo).toBe(true);
  });
  test('pas avant le délai, pas deux fois, pas à la première passe après un démarrage', () => {
    expect(teamsUndeliveredDue(replied({ repliedAt: now - UNDELIVERED_AFTER_MS + 5000 }), { now, sessions: idle }, now - 2000)).toEqual([]);
    expect(teamsUndeliveredDue(replied(), { now: now + 2000, sessions: idle }, now)).toEqual([]);
    expect(teamsUndeliveredDue(replied(), { now, sessions: idle }, 0)).toEqual([]);
  });
  test('toujours pas remise : redite au rythme prévu', () => {
    const at = now - UNDELIVERED_AFTER_MS - UNDELIVERED_AGAIN_MS;
    const a = teamsUndeliveredDue(replied({ repliedAt: at }), { now, sessions: idle }, now - 2000);
    expect(a).toHaveLength(1);
    expect(a[0]!.title).toContain('non remise depuis 2 h');
    expect(teamsUndeliveredDue(replied({ repliedAt: at }), { now: now + 30 * MIN, sessions: idle }, now + 30 * MIN - 2000)).toEqual([]);
  });
  test('session au travail : la réponse lui sera remise à la fin du tour, rien à dire', () => {
    expect(teamsUndeliveredDue(replied(), { now, sessions: [{ ...sess[0]!, status: 'busy' } as unknown as Session] }, now - 2000)).toEqual([]);
  });
  test('session fermée, ou attente encore ouverte', () => {
    const a = teamsUndeliveredDue(replied({ lastError: null }), { now, sessions: [] }, now - 2000);
    expect(a[0]!.text).toContain('Raison : session fermée');
    expect(a[0]!.session.pid).toBe(0);
    expect(teamsUndeliveredDue(replied({ status: 'open' }), { now, sessions: idle }, now - 2000)).toEqual([]);
  });
  test('jamais fondue dans « N attentes restées sans réponse »', () => {
    const u = teamsUndeliveredDue(replied(), { now, sessions: idle }, now - 2000)[0]!;
    const other = { session: { sessionId: 'b', pid: 1 }, title: 't', text: 'x', who: 'A' };
    const g = teamsAlertsGrouped([other, { ...other, who: 'B' }, u]);
    expect(g).toHaveLength(2);
    expect(g[1]).toBe(u);
    expect(teamsAlertsGrouped([other, u])).toEqual([other, u]);
  });
});

describe('teamsLinksUndeliveredDue', () => {
  const SID = 'aaaaaaaa-1111';
  const idle = [{ ...sess[0]!, status: 'idle' } as unknown as Session];
  const links = (o: Record<string, unknown> = {}) => ({ v: 1, chats: { 'chat-1': { sessionId: SID, at: 1, upTo: 0, lastError: 'invite non vide', errorSince: now - UNDELIVERED_AFTER_MS, ...o } } });
  test('fil confié en échec depuis le délai : annoncé une fois, avec la raison', () => {
    const a = teamsLinksUndeliveredDue(links(), { now, sessions: idle }, now - 2000);
    expect(a).toHaveLength(1);
    expect(a[0]!.title).toBe('💬 Fil Camille : fil Teams confié non remis depuis 15 min');
    expect(a[0]!.text).toContain('Raison : invite non vide');
    expect(a[0]!.solo).toBe(true);
    expect(teamsLinksUndeliveredDue(links(), { now: now + 2000, sessions: idle }, now)).toEqual([]);
  });
  test('remise passée, échec sans date, session au travail, fichier absent : rien', () => {
    expect(teamsLinksUndeliveredDue(links({ lastError: null }), { now, sessions: idle }, now - 2000)).toEqual([]);
    expect(teamsLinksUndeliveredDue(links({ errorSince: undefined }), { now, sessions: idle }, now - 2000)).toEqual([]);
    expect(teamsLinksUndeliveredDue(links(), { now, sessions: [{ ...sess[0]!, status: 'busy' } as unknown as Session] }, now - 2000)).toEqual([]);
    expect(teamsLinksUndeliveredDue(null, { now, sessions: idle }, now - 2000)).toEqual([]);
  });
});

describe('teamsInboundUndeliveredDue', () => {
  const SID = 'aaaaaaaa-1111';
  const idle = [{ ...sess[0]!, status: 'idle' } as unknown as Session];
  const inbound = (o: Record<string, unknown> = {}) => ({ v: 1, since: 0, opened: [], chats: { 'chat-1': { handledAt: 1, label: 'Camille', sessionId: SID, lastError: 'invite non vide', errorSince: now - UNDELIVERED_AFTER_MS, errorAt: now - 1000, ...o } } });
  test('message entrant en échec depuis le délai : annoncé une fois, avec la raison et la session', () => {
    const a = teamsInboundUndeliveredDue(inbound(), { now, sessions: idle }, now - 2000);
    expect(a).toHaveLength(1);
    expect(a[0]!.title).toBe('💬 Message de Camille non remis depuis 15 min');
    expect(a[0]!.text).toContain('Raison : invite non vide');
    expect(a[0]!.session).toEqual({ sessionId: SID, pid: Number(sess[0]!.pid) });
    expect(a[0]!.solo).toBe(true);
    expect(teamsInboundUndeliveredDue(inbound(), { now: now + 2000, sessions: idle }, now)).toEqual([]);
  });
  test('aucune session ouverte pour lui (plafond, ouverture impossible) : annoncé sans session', () => {
    const a = teamsInboundUndeliveredDue(inbound({ sessionId: undefined, lastError: 'plafond horaire atteint' }), { now, sessions: idle }, now - 2000);
    expect(a).toHaveLength(1);
    expect(a[0]!.session).toEqual({ sessionId: null, pid: 0 });
  });
  test('refus qui n\'est plus renouvelé, remise passée, session au travail, fichier absent : rien', () => {
    expect(teamsInboundUndeliveredDue(inbound({ errorAt: now - INBOUND_STALE_MS - 1 }), { now, sessions: idle }, now - 2000)).toEqual([]);
    expect(teamsInboundUndeliveredDue(inbound({ errorAt: undefined }), { now, sessions: idle }, now - 2000)).toEqual([]);
    expect(teamsInboundUndeliveredDue(inbound({ lastError: null, errorSince: null }), { now, sessions: idle }, now - 2000)).toEqual([]);
    expect(teamsInboundUndeliveredDue(inbound(), { now, sessions: [{ ...sess[0]!, status: 'busy' } as unknown as Session] }, now - 2000)).toEqual([]);
    expect(teamsInboundUndeliveredDue(null, { now, sessions: idle }, now - 2000)).toEqual([]);
  });
});

describe('inboundFail', () => {
  test('la date du premier échec tient tant que les échecs se suivent, et repart après un trou', () => {
    const e: InboundChat = { handledAt: 0 };
    inboundFail(e, 'session blocked', 1000);
    expect(e).toMatchObject({ lastError: 'session blocked', errorSince: 1000, errorAt: 1000 });
    inboundFail(e, 'invite non vide', 1000 + 120_000);
    expect(e).toMatchObject({ lastError: 'invite non vide', errorSince: 1000, errorAt: 121_000 });
    inboundFail(e, 'invite non vide', 121_000 + 3600_000);
    expect(e.errorSince).toBe(121_000 + 3600_000);
  });
  test('après une remise (errorSince vidé), l\'échec suivant repart de maintenant', () => {
    const e: InboundChat = { handledAt: 0, lastError: null, errorSince: null, errorAt: 1000 };
    inboundFail(e, 'x', 2000);
    expect(e.errorSince).toBe(2000);
  });
});
