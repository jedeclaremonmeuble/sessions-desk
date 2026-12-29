// Le geste se voit au clic : la page l'applique à l'état qu'elle tient, puis à chaque état reçu tant que le serveur
// ne le montre pas lui-même. Fonctions PURES de la page, extraites du fichier servi — la page n'est pas un module.
import { describe, expect, test } from 'vitest';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');
function grab(name: string): string {
  const m = js.match(new RegExp('\\nfunction ' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n'));
  if (!m) throw new Error(name + ' introuvable dans la page');
  return m[0];
}
type Mark = { apply: (d: any) => boolean; at: number; done: boolean };
const NAMES = ['aheadStep', 'aheadHost', 'aheadSession', 'aheadSeen', 'aheadSnooze', 'aheadHold', 'aheadPoint', 'aheadWait', 'aheadTag', 'aheadEntry', 'aheadChat', 'aheadAutoSeen', 'aheadNotionSeen', 'aheadTaskSeen'];
const P = new Function(NAMES.map(grab).join('\n') + '\nreturn { ' + NAMES.join(', ') + ' };')() as {
  aheadStep: (marks: Map<string, Mark>, state: any, now: number) => void;
  aheadSeen: (d: any, machine: string, id: string, since: number, on: boolean) => boolean;
  aheadSnooze: (d: any, machine: string, id: string, until: number | null) => boolean;
  aheadHold: (d: any, machine: string, id: string, on: boolean) => boolean;
  aheadPoint: (d: any, machine: string, id: string, points: string[], state: string) => boolean;
  aheadWait: (d: any, machine: string, id: string, messageId: string) => boolean;
  aheadTag: (d: any, machine: string, id: string, axis: string, v: string, on: boolean) => boolean;
  aheadEntry: (d: any, machine: string, map: string, id: string, value: unknown) => boolean;
  aheadChat: (d: any, chatId: string, action: string, at: number) => boolean;
  aheadAutoSeen: (d: any, id: string, now: number) => boolean;
  aheadNotionSeen: (d: any, pageId: string, action: string) => boolean;
  aheadTaskSeen: (d: any, id: string, now: number) => boolean;
};
const state = (): any => ({
  sessions: [{ sessionId: 'a', status: 'idle', statusSince: 10, done: true }, { sessionId: 'b', status: 'shell', statusSince: 20 }, { sessionId: 'c', status: 'busy', statusSince: 30 }],
  peers: [{ name: 'autre', ok: true, sessions: [{ sessionId: 'p', status: 'idle', statusSince: 5, done: true }], host: {} }],
});

describe('« Vu » et « non lue »', () => {
  test('un tour fini est vu au clic, puis l’état reçu ne demande plus rien', () => {
    const d = state();
    expect(P.aheadSeen(d, '', 'a', 10, true)).toBe(true);
    expect(d.sessions[0].done).toBe(false);
    expect(P.aheadSeen(d, '', 'a', 10, true)).toBe(false);
  });
  test('une commande en arrière-plan est vue par sa propre marque', () => {
    const d = state();
    expect(P.aheadSeen(d, '', 'b', 20, true)).toBe(true);
    expect(d.sessions[1].shellSeen).toBe(true);
    expect(P.aheadSeen(d, '', 'b', 20, false)).toBe(true);
    expect('shellSeen' in d.sessions[1]).toBe(false);
  });
  test('remise en non lue', () => {
    const d = state(); d.sessions[0].done = false;
    expect(P.aheadSeen(d, '', 'a', 10, false)).toBe(true);
    expect(d.sessions[0].done).toBe(true);
  });
  test('une session qui a changé d’état depuis le clic n’est pas touchée', () => {
    const d = state();
    expect(P.aheadSeen(d, '', 'a', 9, true)).toBe(false);
    expect(d.sessions[0].done).toBe(true);
    expect(P.aheadSeen(d, '', 'c', 30, true)).toBe(false);
    expect(P.aheadSeen(d, '', 'absente', 1, true)).toBe(false);
  });
  test('la session d’un autre poste se cherche chez lui', () => {
    const d = state();
    expect(P.aheadSeen(d, '', 'p', 5, true)).toBe(false);
    expect(P.aheadSeen(d, 'autre', 'p', 5, true)).toBe(true);
    expect(d.peers[0].sessions[0].done).toBe(false);
    expect(P.aheadSeen(d, 'inconnu', 'p', 5, true)).toBe(false);
  });
});

describe('les autres gestes', () => {
  test('remise à plus tard : posée, déjà dite par le serveur à une minute près, annulée', () => {
    const d = state();
    expect(P.aheadSnooze(d, '', 'a', 5_000_000)).toBe(true);
    expect(d.snoozed.a.until).toBe(5_000_000);
    d.snoozed.a = { until: 5_000_400, since: 10 };
    expect(P.aheadSnooze(d, '', 'a', 5_000_000)).toBe(false);
    expect(d.snoozed.a.until).toBe(5_000_400);
    expect(P.aheadSnooze(d, '', 'a', 9_000_000)).toBe(true);
    expect(d.snoozed.a).toEqual({ until: 9_000_000, since: 10 });
    expect(P.aheadSnooze(d, '', 'a', 0)).toBe(true);
    expect(d.snoozed.a).toBeUndefined();
    expect(P.aheadSnooze(d, '', 'a', null)).toBe(false);
  });
  test('remise à plus tard sur un autre poste', () => {
    const d = state();
    expect(P.aheadSnooze(d, 'autre', 'p', 7_000_000)).toBe(true);
    expect(d.peers[0].host.snoozed.p.until).toBe(7_000_000);
    expect(d.snoozed).toBeUndefined();
  });
  test('proposition qui part seule : retenue, relâchée, rien sans proposition', () => {
    const d = state(); d.autoLaunch = { a: { text: 'suite', at: 99 } };
    expect(P.aheadHold(d, '', 'a', true)).toBe(true);
    expect(d.autoLaunch.a.held).toBe(true);
    expect(P.aheadHold(d, '', 'a', true)).toBe(false);
    expect(P.aheadHold(d, '', 'a', false)).toBe(true);
    expect(P.aheadHold(d, '', 'b', true)).toBe(false);
  });
  test('points : vu garde la ligne, fait la retire', () => {
    const d = state(); d.sessions[0].points = [{ id: 'p1', text: 'un' }, { id: 'p2', text: 'deux' }, { id: 'p3', text: 'trois' }];
    expect(P.aheadPoint(d, '', 'a', ['p1'], 'seen')).toBe(true);
    expect(d.sessions[0].points[0].state).toBe('seen');
    expect(P.aheadPoint(d, '', 'a', ['p1'], 'seen')).toBe(false);
    expect(P.aheadPoint(d, '', 'a', ['p2', 'p3'], 'done')).toBe(true);
    expect(d.sessions[0].points.map((p: any) => p.id)).toEqual(['p1']);
    expect(P.aheadPoint(d, '', 'a', ['p2', 'p3'], 'done')).toBe(false);
    expect(P.aheadPoint(d, '', 'b', ['p1'], 'dropped')).toBe(false);
  });
  test('attente Teams fermée : elle quitte la liste de la session', () => {
    const d = state(); d.teams = { sessions: { a: [{ messageId: '1', status: 'open' }, { messageId: '2', status: 'open' }] } };
    expect(P.aheadWait(d, '', 'a', '1')).toBe(true);
    expect(d.teams.sessions.a).toEqual([{ messageId: '2', status: 'open' }]);
    expect(P.aheadWait(d, '', 'a', '1')).toBe(false);
    expect(P.aheadWait(d, '', 'b', '2')).toBe(false);
  });
  test('tags : ajout, retrait, un seul thème', () => {
    const d = state(); d.sessions[0].tags = [{ axis: 'theme', v: 'ancien', src: 'manuel' }, { axis: 'sujet', v: 'x', src: 'auto' }];
    expect(P.aheadTag(d, '', 'a', 'sujet', 'y', true)).toBe(true);
    expect(P.aheadTag(d, '', 'a', 'sujet', 'y', true)).toBe(false);
    expect(P.aheadTag(d, '', 'a', 'theme', 'neuf', true)).toBe(true);
    expect(d.sessions[0].tags.map((t: any) => t.axis + ':' + t.v)).toEqual(['sujet:x', 'sujet:y', 'theme:neuf']);
    expect(P.aheadTag(d, '', 'a', 'sujet', 'x', false)).toBe(true);
    expect(P.aheadTag(d, '', 'a', 'sujet', 'x', false)).toBe(false);
    expect(P.aheadTag(d, '', 'b', 'sujet', 'z', true)).toBe(true);
    expect(d.sessions[1].tags).toEqual([{ axis: 'sujet', v: 'z', src: 'manuel' }]);
  });
  test('entrée d’une table de l’état : posée une fois, retirée une fois', () => {
    const d = state();
    expect(P.aheadEntry(d, '', 'delegations', 'a', { max: 3, used: 0 })).toBe(true);
    expect(P.aheadEntry(d, '', 'delegations', 'a', { max: 3, used: 0 })).toBe(false);
    expect(P.aheadEntry(d, '', 'delegations', 'a', null)).toBe(true);
    expect(P.aheadEntry(d, '', 'delegations', 'a', null)).toBe(false);
    expect(P.aheadEntry(d, 'inconnu', 'delegations', 'a', {})).toBe(false);
  });
});

describe('les « Vu » des écrans de module', () => {
  const CH = 'canal:equipe:salon';
  const chats = (): any => ({ rows: [
    { chatId: 'c1', type: 'oneOnOne', unseen: true, ball: null, lastAt: 100 },
    { chatId: 'c2', type: 'group', unseen: true, ball: 'reply', lastAt: 100 },
    { chatId: CH + ':1', type: 'channel', unseen: true, ball: null, lastAt: 100 },
    { chatId: CH + ':2', type: 'channel', unseen: true, ball: null, lastAt: 500 },
  ] });
  test('conversation : vue, « rien à répondre », remise à voir', () => {
    const d = chats();
    expect(P.aheadChat(d, 'c1', 'seen', 100)).toBe(true);
    expect(d.rows[0].unseen).toBe(false);
    expect(P.aheadChat(d, 'c1', 'seen', 100)).toBe(false);
    expect(P.aheadChat(d, 'c2', 'seen', 100)).toBe(true);
    expect(d.rows[1]).toMatchObject({ unseen: false, ball: null });
    expect(P.aheadChat(d, 'c1', 'unseen', 100)).toBe(true);
    expect(d.rows[0].unseen).toBe(true);
  });
  test('un message arrivé après ce qui était affiché reste à voir', () => {
    const d = chats();
    expect(P.aheadChat(d, CH + ':2', 'seen', 100)).toBe(false);
    expect(d.rows[3].unseen).toBe(true);
  });
  test('pointage en nombre : un canal, tous les canaux, tout — sans toucher à qui doit répondre', () => {
    let d = chats();
    expect(P.aheadChat(d, CH, 'seen', 1000)).toBe(true);
    expect(d.rows.map((r: any) => r.unseen)).toEqual([true, true, false, false]);
    d = chats();
    expect(P.aheadChat(d, 'canal:*', 'seen', 200)).toBe(true);
    expect(d.rows.map((r: any) => r.unseen)).toEqual([true, true, false, true]);
    d = chats();
    expect(P.aheadChat(d, '*', 'seen', 1000)).toBe(true);
    expect(d.rows.map((r: any) => r.unseen)).toEqual([false, false, false, false]);
    expect(d.rows[1].ball).toBe('reply');
  });
  test('automate : vu à l’heure du clic, échecs non vus remis à zéro, jamais celui d’un autre poste', () => {
    const d: any = { automations: [{ id: 'a', seenAt: 10, week: { failuresUnseen: 2 } }, { id: 'b', far: { name: 'autre' } }] };
    expect(P.aheadAutoSeen(d, 'a', 50)).toBe(true);
    expect(d.automations[0]).toMatchObject({ seenAt: 50, week: { failuresUnseen: 0 } });
    expect(P.aheadAutoSeen(d, 'a', 50)).toBe(false);
    d.automations[0].seenAt = 60;
    expect(P.aheadAutoSeen(d, 'a', 50)).toBe(false);
    expect(P.aheadAutoSeen(d, 'b', 50)).toBe(false);
  });
  test('tâche Notion : vue, non vue, toutes celles à traiter', () => {
    const d: any = { rows: [{ pageId: 'p1', rank: 'todo' }, { pageId: 'p2', rank: 'reply' }, { pageId: 'p3', rank: 'held' }, { pageId: 'p4', rank: 'seen' }] };
    expect(P.aheadNotionSeen(d, 'p1', 'seen')).toBe(true);
    expect(P.aheadNotionSeen(d, 'p1', 'seen')).toBe(false);
    expect(P.aheadNotionSeen(d, 'p4', 'unseen')).toBe(true);
    expect(P.aheadNotionSeen(d, '*', 'seen')).toBe(true);
    expect(d.rows.map((r: any) => r.rank)).toEqual(['seen', 'seen', 'held', 'seen']);
    expect(P.aheadNotionSeen(d, 'p3', 'seen')).toBe(false);
  });
  test('tâche sans terminal : vue une fois', () => {
    const d: any = { tasks: [{ id: 't1', state: 'unread' }, { id: 't2', state: 'failed', seenAt: 5 }] };
    expect(P.aheadTaskSeen(d, 't1', 40)).toBe(true);
    expect(d.tasks[0].seenAt).toBe(40);
    expect(P.aheadTaskSeen(d, 't1', 40)).toBe(false);
    expect(P.aheadTaskSeen(d, 't2', 40)).toBe(false);
    expect(P.aheadTaskSeen(d, 'absente', 40)).toBe(false);
  });
});

describe('ouvrir une session', () => {
  test('elle est marquée lue par le même mécanisme, après la note de l’enchaînement et avant le rendu', () => {
    const m = js.match(/\nfunction select\(key, scroll\) \{[\s\S]*?\n\}\n/);
    expect(m).not.toBeNull();
    const body = m![0], note = body.indexOf('chainNote();'), seen = body.indexOf("void ahead('seen:' + it.sessionId"), draw = body.indexOf('renderList(); renderDetail(true);');
    expect(note).toBeGreaterThan(-1);
    expect(seen).toBeGreaterThan(note);
    expect(draw).toBeGreaterThan(seen);
    // Rien ne se dit en lecture seule ni serveur injoignable : on ne fait qu'ouvrir.
    expect(body).toContain("if (it && canWrite && !link.down && (it.state === 'done' || it.state === 'ask'))");
    expect(body).not.toContain("post(sx(it, '/api/ack");
  });
});

describe('marques tenues d’un état reçu à l’autre', () => {
  const seen = (): Mark => ({ apply: (d) => P.aheadSeen(d, '', 'a', 10, true), at: 1000, done: false });
  test('demande en vol : chaque état reçu est corrigé, la marque reste', () => {
    const marks = new Map([['seen:a', seen()]]);
    for (const now of [2000, 4000]) { const d = state(); P.aheadStep(marks, d, now); expect(d.sessions[0].done).toBe(false); }
    expect(marks.size).toBe(1);
  });
  test('demande faite : la marque tient tant que l’état reçu date d’avant, et tombe dès qu’il dit pareil', () => {
    const m = seen(); m.done = true; m.at = 3000;
    const marks = new Map([['seen:a', m]]);
    const old = state(); P.aheadStep(marks, old, 4000);
    expect(old.sessions[0].done).toBe(false); expect(marks.size).toBe(1);
    const fresh = state(); fresh.sessions[0].done = false; P.aheadStep(marks, fresh, 5000);
    expect(marks.size).toBe(0);
  });
  test('après la réponse, une marque ne cache pas un nouveau tour', () => {
    const m = seen(); m.done = true; m.at = 3000;
    const marks = new Map([['seen:a', m]]);
    const d = state(); d.sessions[0].statusSince = 99; P.aheadStep(marks, d, 4000);
    expect(d.sessions[0].done).toBe(true); expect(marks.size).toBe(0);
  });
  test('durées : 15 s après la réponse, 90 s sans réponse', () => {
    const done = seen(); done.done = true; done.at = 1000;
    const marks = new Map([['x', done], ['y', seen()]]);
    const d = state(); P.aheadStep(marks, d, 16_000);
    expect([...marks.keys()]).toEqual(['y']);
    P.aheadStep(marks, state(), 91_000);
    expect(marks.size).toBe(0);
  });
  test('une marque qui échoue sur un état ne casse pas les autres', () => {
    const marks = new Map<string, Mark>([['k', { apply: () => { throw new Error('état sans ce champ'); }, at: 1000, done: false }], ['seen:a', seen()]]);
    const d = state(); P.aheadStep(marks, d, 2000);
    expect(d.sessions[0].done).toBe(false); expect(marks.size).toBe(2);
  });
});
