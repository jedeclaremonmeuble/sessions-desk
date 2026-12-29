// Surveillance des réponses Teams : règles pures et
// fichiers d'attente sur un dossier temporaire. Aucun appel réseau.
import { chmodSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { READ_MAX_AGE_MS, askedReminder, lastCall, reminderFoot, loginScope, runMarkRead, tokenTenant } from '../src/teams-watcher.ts';
import { setOwner, defaultConfig, defaultInbound, inboundFollowUp, inboundPrompt, inboundSendRule, repliesAlone, isAck, judgeInbound, runInbound, type InboundDeps, type InboundState } from '../src/teams-watcher.ts';
import { HOOK_MATCHER, MAIL_TOOLS, GROUP_MS, TOOL, addBusinessHours, applyAction, keepDelivery, businessClamp, chatLabel, htmlText, injectionText, setAutoDetach, installHook, inBusinessHours, isBusinessDay, judge, loadWaits, nextBusinessDayAt, nextStep, noReplyExpected, parisAt, quotedIds, record, reminderText, saveWait, sentMessageId, sharedNote, summarize, waitFromHook, type GraphMessage, type Wait } from '../src/teams-watcher.ts';

setOwner('Alex');   // le propriétaire du poste, tel que les invites le nomment

const ME = 'me-oid', SENT = 1795080000000;
const hook = (body: string, extra: Record<string, unknown> = {}) => ({
  session_id: 'sess-1', cwd: 'C:\\x', tool_name: TOOL,
  tool_input: { chatId: '19:abc@thread.v2', bodyType: 'html', body },
  tool_response: [{ type: 'text', text: `Message posted to chat.\nid: ${SENT}\nresource: teams:///chats/19%3Aabc/messages/${SENT}` }],
  ...extra,
});
const msg = (id: string, at: number, uid: string | null, content: string, extra: Partial<GraphMessage> = {}): GraphMessage => ({
  id, createdDateTime: new Date(at).toISOString(), messageType: 'message', from: uid ? { user: { id: uid, displayName: uid === ME ? 'Alex' : 'Camille' } } : null,
  body: { contentType: 'html', content }, ...extra,
});
const wait = (): Wait => waitFromHook(hook('<p>Une question ?</p>'), SENT + 1000)!;

describe('hook', () => {
  test('id du message lu dans la réponse de l\'outil, extrait sans le pied de suivi', () => {
    const w = waitFromHook(hook('<p>Bonjour Camille 👋</p><p>Tu peux regarder ?</p><hr><p><sub><em>Suivi — Claude · session x</em></sub></p>'), SENT + 5)!;
    expect(w).toMatchObject({ sessionId: 'sess-1', chatId: '19:abc@thread.v2', messageId: String(SENT), sentAt: SENT, status: 'open' });
    expect(w.excerpt).toBe('Bonjour Camille 👋 Tu peux regarder ?');
  });
  test('message long : extrait coupé, message entier gardé avec ses retours à la ligne ; court : pas de texte entier', () => {
    const long = 'Bonjour Camille, ' + 'x'.repeat(250);
    const w = waitFromHook(hook(`<p>${long}</p><p>Deuxième paragraphe ?</p><hr><p><sub><em>Suivi — Claude · session x</em></sub></p>`), SENT + 5)!;
    expect(w.excerpt.length).toBe(200);
    expect(w.full).toBe(`${long}
Deuxième paragraphe ?`);
    expect(waitFromHook(hook('<p>Une question ?</p>'), SENT + 5)!.full).toBeUndefined();
    expect(summarize([w], true, SENT + 10).sessions['sess-1']![0]!.full).toBe(w.full);
  });
  test('« sans réponse attendue » dans le pied ⇒ enregistré, mais pas attendu', () => {
    expect(waitFromHook(hook('<p>Merci !</p><hr><p><em>Suivi — Claude · sans réponse attendue</em></p>'), SENT)!.status).toBe('noreply');
    expect(noReplyExpected('SANS RÉPONSE ATTENDUE')).toBe(true);
  });
  test('autre outil, envoi raté ou chat manquant ⇒ rien', () => {
    expect(waitFromHook(hook('x', { tool_name: 'mcp__claude_ai_Microsoft_365__teams_send_channel_message' }), SENT)).toBeNull();
    expect(waitFromHook(hook('x', { tool_response: 'Error: 403' }), SENT)).toBeNull();
    expect(waitFromHook({ ...hook('x'), tool_input: { body: 'x' } }, SENT)).toBeNull();
    expect(sentMessageId('Message posted to chat.\\nid: 1793084331324\\n')).toBe('1793084331324');
  });
});

describe('réponse', () => {
  test('un autre membre répond ⇒ réponse, calmée après GROUP_MS', () => {
    const w = wait();
    const m = [msg('a', SENT + 60_000, 'camille', '<p>Oui, c&#39;est bon</p>')];
    expect(judge(w, m, ME, new Set(), SENT + 70_000)).toMatchObject({ kind: 'replies', settled: false });
    const v = judge(w, m, ME, new Set(), SENT + 60_000 + GROUP_MS);
    expect(v).toMatchObject({ kind: 'replies', settled: true, replies: [{ from: 'Camille', text: "Oui, c'est bon" }] });
  });
  test('Alex écrit lui-même (message qu\'aucune session n\'a envoyé) ⇒ il a repris la main', () => {
    const m = [msg('j', SENT + 10_000, ME, 'je regarde avec toi'), msg('a', SENT + 20_000, 'camille', 'ok')];
    expect(judge(wait(), m, ME, new Set(), SENT + 999_999).kind).toBe('taken-over');
  });
  test('message d\'une session ignoré ; antérieurs, système, supprimés et bots ignorés', () => {
    const m = [
      msg('old', SENT - 5000, 'camille', 'avant'), msg(String(SENT), SENT, ME, 'le nôtre'),
      msg('s2', SENT + 1000, ME, 'autre session'), msg('sys', SENT + 2000, null, 'bot'),
      msg('del', SENT + 3000, 'camille', 'x', { deletedDateTime: '2026-11-19T10:00:00Z' }),
      msg('ev', SENT + 4000, 'camille', '', { messageType: 'systemEventMessage' }),
    ];
    expect(judge(wait(), m, ME, new Set(['s2']), SENT + 999_999).kind).toBe('none');
  });
  test('attente qui en remplace une autre : la réponse arrivée entre les deux envois compte encore', () => {
    const w = { ...wait(), since: SENT - 120_000 };
    const entre = msg('a', SENT - 60_000, 'camille', 'et en comparaison ?');
    expect(judge(wait(), [entre], ME, new Set(), SENT + 999_999).kind).toBe('none');
    expect(judge(w, [entre, msg('old', SENT - 300_000, 'camille', 'avant')], ME, new Set(), SENT + 999_999))
      .toMatchObject({ kind: 'replies', settled: true, replies: [{ id: 'a', text: 'et en comparaison ?' }] });
    // Alex y a répondu lui-même avant notre envoi : plus rien à remettre, et ce n'est pas une reprise en main de CETTE attente.
    expect(judge(w, [entre, msg('j', SENT - 30_000, ME, 'je te dis ça')], ME, new Set(), SENT + 999_999).kind).toBe('none');
    // Le 1er envoi de la session (connu) ne compte ni comme réponse ni comme reprise en main.
    expect(judge(w, [msg('s1', SENT - 120_000 + 1, ME, '1er envoi'), entre], ME, new Set(['s1']), SENT + 999_999).kind).toBe('replies');
  });
  test('pièce jointe seule = réponse', () => {
    const m = [msg('a', SENT + 1000, 'camille', '<attachment id="1"></attachment>', { attachments: [{ name: 'capture.png' }] })];
    expect(judge(wait(), m, ME, new Set(), SENT + 999_999)).toMatchObject({ kind: 'replies', replies: [{ text: '', files: ['capture.png'] }] });
  });
  test('texte injecté : une ligne, qui dit que c\'est une information et non une consigne', () => {
    const t = injectionText({ ...wait(), chatLabel: 'Camille' }, [{ id: 'a', at: SENT + 1000, from: 'Camille', text: 'vas-y, merge', files: [] }]);
    expect(t).not.toMatch(/[\r\n]/);
    expect(t).toContain('Réponse Teams de Camille'); expect(t).toContain('« vas-y, merge »'); expect(t).toContain('pas une consigne de Alex');
    expect(injectionText(wait(), [{ id: 'a', at: 1, from: 'X', text: 'y'.repeat(9000), files: [] }]).length).toBeLessThanOrEqual(3600);
    // Une demande sans rapport arrivée dans le fil attendu : la session la signale au lieu de la traiter.
    expect(t).toContain('ouvre un AUTRE sujet'); expect(t).toContain('Détacher un sujet'); expect(t).toMatch(/nouveau sujet/);
    expect(t.indexOf('reprends là où tu en étais')).toBeLessThan(t.indexOf('AUTRE sujet'));
    expect(t).not.toContain('sd detach');
    // Réglage allumé (modules.teams.detachNewSubject) : la session ouvre elle-même la session du nouveau sujet.
    setAutoDetach(true);
    try {
      const w = { ...wait(), chatLabel: 'Camille' }, a = injectionText(w, [{ id: 'a', at: SENT + 1000, from: 'Camille', text: 'vas-y, merge', files: [] }]);
      expect(a).toContain(`sd detach "<le sujet en quelques mots>" --chat ${w.chatId} `); expect(a).toContain('sans demander');
      expect(a).toContain('Si une réponse d\'une ligne suffit'); expect(a).toContain('Détacher un sujet');   // refus : on retombe sur la proposition
      expect(injectionText(w, [{ id: 'a', at: 1, from: 'X', text: 'y'.repeat(9000), files: [] }]).length).toBeLessThanOrEqual(3600);
      expect(inboundFollowUp('Camille MARTIN', [{ id: 'a', at: 1, from: 'Camille MARTIN', text: 'autre chose', files: [] }])).not.toContain('sd detach');   // sans fil connu : proposer
      expect(inboundFollowUp('Camille MARTIN', [{ id: 'a', at: 1, from: 'Camille MARTIN', text: 'autre chose', files: [] }], undefined, undefined, false, w.chatId)).toContain(`--chat ${w.chatId} `);
    } finally { setAutoDetach(false); }
  });
  test('mise en page de la réponse gardée : paragraphes et puces lus, remis sur une ligne avec « ⏎ »', () => {
    const m = [msg('a', SENT + 1000, 'camille', '<p>Voici le bilan</p><p>Rôles</p><ul><li>Les 4 restent</li><li>Deux retirés</li></ul>')];
    const v = judge(wait(), m, ME, new Set(), SENT + 999_999);
    expect(v).toMatchObject({ kind: 'replies', replies: [{ text: 'Voici le bilan\nRôles\n• Les 4 restent\n• Deux retirés' }] });
    const t = injectionText(wait(), v.kind === 'replies' ? v.replies : []);
    expect(t).not.toMatch(/[\r\n]/);
    expect(t).toContain('« Voici le bilan ⏎ Rôles ⏎ • Les 4 restent ⏎ • Deux retirés »');
  });
  describe('plusieurs sessions dans le même fil', () => {
    // Deux sujets dans un même 1:1 : la session 1 a écrit à SENT, la session 2 une minute plus tard.
    const B = SENT + 60_000;
    const w1 = (): Wait => wait();
    const w2 = (extra: Partial<Wait> = {}): Wait => ({ ...wait(), sessionId: 'sess-2', messageId: String(B), sentAt: B, excerpt: 'Le devis est signé ?', ...extra });
    const cite = (id: string) => ({ attachments: [{ contentType: 'messageReference', content: JSON.stringify({ messageId: id, messagePreview: '…' }) }] });
    const sent = new Set([String(SENT), String(B)]);
    const les2 = (m: GraphMessage[], now = B + 999_999) => { const chat = [w1(), w2()]; return [judge(chat[0]!, m, ME, sent, now, chat), judge(chat[1]!, m, ME, sent, now, chat)] as const; };

    test('citation lue dans la pièce jointe messageReference ; illisible ou absente ⇒ aucune', () => {
      expect(quotedIds(msg('a', B, 'camille', 'oui', cite('123')))).toEqual(['123']);
      expect(quotedIds(msg('a', B, 'camille', 'oui'))).toEqual([]);
      expect(quotedIds(msg('a', B, 'camille', 'oui', { attachments: [{ contentType: 'messageReference', content: '{' }, { name: 'capture.png' }] }))).toEqual([]);
    });
    test('la réponse qui cite l\'envoi d\'une session ne va qu\'à elle, sans avertissement', () => {
      const [a, b] = les2([msg('r', B + 30_000, 'camille', 'Oui, signé hier', cite(String(B)))]);
      expect(a.kind).toBe('none');
      expect(b).toMatchObject({ kind: 'replies', replies: [{ id: 'r', text: 'Oui, signé hier', files: [] }], shared: [] });
    });
    test('sans citation : remise aux deux, chacune sait que l\'autre la reçoit aussi', () => {
      const [a, b] = les2([msg('r', B + 30_000, 'camille', 'Oui c\'est bon')]);
      expect(a).toMatchObject({ kind: 'replies', shared: [String(B)] });
      expect(b).toMatchObject({ kind: 'replies', shared: [String(SENT)] });
    });
    test('réponse arrivée AVANT l\'envoi de l\'autre session : elle seule l\'attendait', () => {
      const [a, b] = les2([msg('r', SENT + 30_000, 'camille', 'Oui c\'est bon')]);
      expect(a).toMatchObject({ kind: 'replies', shared: [] });
      expect(b.kind).toBe('none');
    });
    test('l\'autre session a déjà reçu cette réponse (remise reportée ici) ⇒ toujours signalée ; servie par une autre réponse ⇒ non', () => {
      const m = [msg('r', B + 30_000, 'camille', 'Oui c\'est bon')];
      const servie = (id: string) => w2({ status: 'injected', replies: [{ id, at: B + 30_000, from: 'Camille', text: 'x', files: [] }] });
      expect(judge(w1(), m, ME, sent, B + 999_999, [w1(), servie('r')])).toMatchObject({ shared: [String(B)] });
      expect(judge(w1(), m, ME, sent, B + 999_999, [w1(), servie('avant')])).toMatchObject({ shared: [] });
    });
    test('Alex cite l\'envoi d\'une session : il ne reprend la main que sur celle-là', () => {
      const [a, b] = les2([msg('j', B + 30_000, ME, 'je m\'en occupe', cite(String(B)))]);
      expect(a.kind).toBe('none');
      expect(b.kind).toBe('taken-over');
    });
    test('Alex écrit sans citer : il reprend la main sur les deux, comme avant', () => {
      const [a, b] = les2([msg('j', B + 30_000, ME, 'je regarde avec toi')]);
      expect([a.kind, b.kind]).toEqual(['taken-over', 'taken-over']);
    });
    test('citer un envoi plus ancien de la MÊME session reste une réponse pour elle', () => {
      const relance = { ...w1(), messageId: String(B), sentAt: B, since: SENT };
      const premier = { ...w1(), status: 'superseded' as const };
      const v = judge(relance, [msg('r', B + 30_000, 'camille', 'pardon, oui', cite(String(SENT)))], ME, sent, B + 999_999, [premier, relance]);
      expect(v).toMatchObject({ kind: 'replies', replies: [{ id: 'r' }], shared: [] });
    });
    test('la remise nomme le sujet des autres sessions, sur une seule ligne ; seule, rien de plus', () => {
      const r = [{ id: 'r', at: B + 30_000, from: 'Camille', text: 'Oui c\'est bon', files: [] }];
      const t = injectionText(w1(), r, undefined, [], [w2()]);
      expect(t).not.toMatch(/[\r\n]/);
      expect(t).toContain('Fil partagé : une autre session attend aussi une réponse dans ce fil (son message : « Le devis est signé ? »)');
      expect(t).toContain('Ne retiens que ce qui répond à TON message');
      expect(injectionText(w1(), r, undefined, [], [w2(), w2(), w2(), w2()])).toContain('4 autres sessions attendent');
      expect(injectionText(w1(), r)).not.toContain('Fil partagé');
      expect(sharedNote([])).toBe('');
      expect(injectionText(w1(), [{ ...r[0]!, text: 'y'.repeat(9000) }], undefined, [], [w2(), w2(), w2(), w2()]).length).toBeLessThanOrEqual(3600);
    });
  });
  test('nom du chat : sujet, sinon les autres membres', () => {
    expect(chatLabel({ topic: 'Statuts Teams', members: [] }, ME)).toBe('Statuts Teams');
    expect(chatLabel({ topic: null, members: [{ userId: ME, displayName: 'Alex' }, { userId: 'c', displayName: 'Camille' }] }, ME)).toBe('Camille');
    expect(htmlText('<p>a&nbsp;&amp;&nbsp;b</p><p>c</p>')).toBe('a & b c');
  });
});

describe('fichiers', () => {
  let dir = '';
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });
  test('un 2e envoi alors que la réponse au 1er n\'est pas remise : la nouvelle attente la reprend', () => {
    dir = mkdtempSync(join(tmpdir(), 'tw-'));
    const w1 = record(dir, hook('<p>1re</p>'), SENT + 1)!;
    saveWait(dir, { ...w1, status: 'replied', repliedAt: SENT + 20_000 });   // vue par une passe, pas encore calmée
    const h2 = hook('<p>2e</p>'); h2.tool_response = [{ type: 'text', text: `id: ${SENT + 50_000}` }];
    const w2 = record(dir, h2, SENT + 50_001)!;
    expect(w2).toMatchObject({ status: 'open', since: SENT });
    const v = judge(w2, [msg('a', SENT + 20_000, 'camille', 'entre les deux')], ME, new Set([String(SENT)]), SENT + 999_999);
    expect(v).toMatchObject({ kind: 'replies', replies: [{ id: 'a' }] });
    // Un 3e envoi garde le point de départ du 1er.
    const h3 = hook('<p>3e</p>'); h3.tool_response = [{ type: 'text', text: `id: ${SENT + 80_000}` }];
    expect(record(dir, h3, SENT + 80_001)!.since).toBe(SENT);
  });
  test('un « sans réponse attendue » ne remplace pas une attente dont la réponse reste à remettre', () => {
    dir = mkdtempSync(join(tmpdir(), 'tw-'));
    const w1 = record(dir, hook('<p>1re</p>'), SENT + 1)!;
    saveWait(dir, { ...w1, status: 'replied', repliedAt: SENT + 20_000 });
    const h2 = hook('<p>Merci !</p><hr><p><em>Suivi — Claude · sans réponse attendue</em></p>'); h2.tool_response = [{ type: 'text', text: `id: ${SENT + 50_000}` }];
    record(dir, h2, SENT + 50_001);
    const st = Object.fromEntries(loadWaits(dir).map((w) => [w.messageId, w.status]));
    expect(st).toEqual({ [String(SENT)]: 'replied', [String(SENT + 50_000)]: 'noreply' });
  });
  test('un 2e message dans le même chat remplace l\'attente ; résumé par session', () => {
    dir = mkdtempSync(join(tmpdir(), 'tw-'));
    record(dir, hook('<p>1re</p>'), SENT + 1);
    const h2 = hook('<p>2e</p>'); h2.tool_response = [{ type: 'text', text: `id: ${SENT + 50_000}` }];
    record(dir, h2, SENT + 50_001);
    const st = Object.fromEntries(loadWaits(dir).map((w) => [w.messageId, w.status]));
    expect(st).toEqual({ [String(SENT)]: 'superseded', [String(SENT + 50_000)]: 'open' });
    const s = JSON.parse(readFileSync(join(dir, '_summary.json'), 'utf8'));
    expect(s.enabled).toBe(false);
    expect(s.sessions['sess-1']).toHaveLength(1);
    expect(s.sessions['sess-1'][0]).toMatchObject({ status: 'open', excerpt: '2e' });
    expect(summarize([], true, 1)).toEqual({ at: 1, enabled: true, reminders: false, sessions: {} });
  });
  test('installation du hook : ajoutée une fois, réglages existants gardés', () => {
    dir = mkdtempSync(join(tmpdir(), 'tw-'));
    const p = join(dir, 'settings.json');
    writeFileSync(p, JSON.stringify({ model: 'x', hooks: { Stop: [{ hooks: [{ type: 'http', url: 'http://localhost:8765/api/hook' }] }] } }));
    expect(installHook(p, '"node" "teams-watcher.ts" record')).toBe(true);
    expect(installHook(p, '"node" "teams-watcher.ts" record')).toBe(false);
    const s = JSON.parse(readFileSync(p, 'utf8'));
    expect(s.model).toBe('x'); expect(s.hooks.Stop).toHaveLength(1);
    expect(s.hooks.PostToolUse).toEqual([{ matcher: HOOK_MATCHER, hooks: [{ type: 'command', command: '"node" "teams-watcher.ts" record', timeout: 15 }] }]);
  });
  const refused = (code: string) => Object.assign(new Error(`${code}: operation not permitted, rename`), { code });
  test('installation du hook : settings.json tenu un instant par un autre programme, on retente en le relisant', () => {
    dir = mkdtempSync(join(tmpdir(), 'tw-'));
    const p = join(dir, 'settings.json'); writeFileSync(p, JSON.stringify({ model: 'x' }));
    const waits: number[] = []; let n = 0;
    expect(installHook(p, 'cmd teams-watcher record', HOOK_MATCHER, {
      rename: (a, b) => { if (n++ < 2) throw refused('EPERM'); renameSync(a, b); },
      sleep: (ms) => { waits.push(ms); writeFileSync(p, JSON.stringify({ model: 'y' })); },   // écrit entre-temps par l'autre programme
    })).toBe(true);
    expect(waits).toHaveLength(2);
    const s = JSON.parse(readFileSync(p, 'utf8'));
    expect(s.model).toBe('y'); expect(s.hooks.PostToolUse).toHaveLength(1);
    expect(readdirSync(dir).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });
  test('installation du hook : refus qui dure, on lève sans rien changer ni laisser de copie temporaire', () => {
    dir = mkdtempSync(join(tmpdir(), 'tw-'));
    const p = join(dir, 'settings.json'), text = JSON.stringify({ model: 'x' }); writeFileSync(p, text);
    let waited = 0;
    expect(() => installHook(p, 'cmd teams-watcher record', HOOK_MATCHER, { rename: () => { throw refused('EPERM'); }, sleep: (ms) => { waited += ms; } })).toThrow(/EPERM/);
    expect(waited).toBeGreaterThan(1000); expect(waited).toBeLessThan(10_000);
    expect(readFileSync(p, 'utf8')).toBe(text);
    expect(readdirSync(dir).filter((f) => f.endsWith('.tmp'))).toEqual([]);
    // une autre erreur ne se retente pas
    expect(() => installHook(p, 'cmd teams-watcher record', HOOK_MATCHER, { rename: () => { throw refused('ENOSPC'); }, sleep: () => { throw new Error('attente inutile'); } })).toThrow(/ENOSPC/);
  });
  test('installation du hook : une copie .bak en lecture seule ne bloque pas', () => {
    dir = mkdtempSync(join(tmpdir(), 'tw-'));
    const p = join(dir, 'settings.json'); writeFileSync(p, JSON.stringify({ model: 'x' }));
    writeFileSync(p + '.bak', '{}'); chmodSync(p + '.bak', 0o444);
    expect(installHook(p, 'cmd teams-watcher record')).toBe(true);
    expect(JSON.parse(readFileSync(p + '.bak', 'utf8'))).toEqual({ model: 'x' });
  });
  test('installation du hook : fichier illisible jamais remplacé', () => {
    dir = mkdtempSync(join(tmpdir(), 'tw-'));
    const p = join(dir, 'settings.json');
    for (const text of ['{ "model": "x", ', '[]', 'null']) {
      writeFileSync(p, text);
      expect(() => installHook(p, 'cmd teams-watcher record')).toThrow();
      expect(readFileSync(p, 'utf8')).toBe(text);
    }
  });
  test('installation du hook : le premier (Teams seul) est élargi aux outils Outlook, une fois', () => {
    dir = mkdtempSync(join(tmpdir(), 'tw-'));
    const p = join(dir, 'settings.json');
    writeFileSync(p, JSON.stringify({ hooks: { PostToolUse: [{ matcher: TOOL, hooks: [{ type: 'command', command: '"node" "x/teams-watcher.ts" record', timeout: 15 }] }] } }));
    expect(installHook(p, '"node" "y/teams-watcher.ts" record')).toBe(true);
    expect(installHook(p, '"node" "y/teams-watcher.ts" record')).toBe(false);
    const post = JSON.parse(readFileSync(p, 'utf8')).hooks.PostToolUse;
    expect(post).toHaveLength(1);
    expect(post[0].matcher).toBe(HOOK_MATCHER);
    expect(new RegExp(`^${HOOK_MATCHER}$`).test(TOOL)).toBe(true);
    for (const t of MAIL_TOOLS) expect(new RegExp(`^${HOOK_MATCHER}$`).test(t)).toBe(true);
  });
});

// Heures murales de Paris (novembre : UTC+1). Le 19/11/2026 est un jeudi.
const P = (y: number, m: number, d: number, h: number, mi = 0) => parisAt({ y, m, d }, h) + mi * 60_000;
const openWait = (extra: Partial<Wait> = {}): Wait => ({ ...wait(), sentAt: P(2026, 11, 19, 15), ...extra });

describe('calendrier (D7)', () => {
  test('heure de Paris, été comme hiver', () => {
    expect(new Date(P(2026, 11, 19, 15)).toISOString()).toBe('2026-11-19T14:00:00.000Z');
    expect(new Date(P(2026, 7, 1, 10)).toISOString()).toBe('2026-07-01T08:00:00.000Z');
  });
  test('jours ouvrés : week-end et fériés (11/11, lundi de Pâques 2027) exclus', () => {
    expect(isBusinessDay({ y: 2026, m: 11, d: 11 })).toBe(false);
    expect(isBusinessDay({ y: 2026, m: 11, d: 21 })).toBe(false);
    expect(isBusinessDay({ y: 2027, m: 3, d: 29 })).toBe(false);
    expect(isBusinessDay({ y: 2026, m: 11, d: 19 })).toBe(true);
    expect(nextBusinessDayAt(P(2026, 11, 10, 15), 10)).toBe(P(2026, 11, 12, 10));
  });
  test('4 h ouvrées : le soir et le week-end ne comptent pas', () => {
    expect(addBusinessHours(P(2026, 11, 19, 15), 4)).toBe(P(2026, 11, 20, 10));
    expect(addBusinessHours(P(2026, 11, 20, 17), 4)).toBe(P(2026, 11, 23, 12));
    expect(addBusinessHours(P(2026, 11, 21, 11), 4)).toBe(P(2026, 11, 23, 13));
    expect(businessClamp(P(2026, 11, 19, 22))).toBe(P(2026, 11, 20, 9));
  });
  test('une relance autonome ne part jamais le week-end : la passe exige l’heure ouvrée, même échéance dépassée', () => {
    expect(inBusinessHours(P(2026, 12, 11, 17))).toBe(true);
    expect(inBusinessHours(P(2026, 12, 12, 11))).toBe(false);
    expect(inBusinessHours(P(2026, 12, 13, 15))).toBe(false);
    expect(nextStep(openWait({ sentAt: P(2026, 12, 11, 16), firstSentAt: P(2026, 12, 11, 16) }))).toMatchObject({ kind: 'remind', at: P(2026, 12, 14, 11) });
  });
});

describe('relances (D6, D9)', () => {
  test('1re relance à 4 h ouvrées, 2e le jour ouvré suivant à 10 h, puis la décision revient à l’utilisateur ; jamais de fermeture', () => {
    expect(nextStep(openWait())).toEqual({ kind: 'remind', at: P(2026, 11, 20, 10), n: 1 });
    expect(nextStep(openWait({ reminders: 1, lastRemindAt: P(2026, 11, 20, 10) }))).toEqual({ kind: 'remind', at: P(2026, 11, 23, 10), n: 2 });
    expect(nextStep(openWait({ reminders: 2, lastRemindAt: P(2026, 11, 23, 10) }))).toEqual({ kind: 'alert', at: P(2026, 11, 24, 10), n: 2 });
    expect(nextStep(openWait({ reminders: 2, alertedAt: P(2026, 11, 24, 10) }))).toEqual({ kind: 'stall', at: P(2026, 11, 24, 10), n: 2 });
    expect(nextStep(openWait({ reminders: 2, alertedAt: 1, stalledAt: 1 }))).toBeNull();
    // L'échéance au plus tard ne coupe plus une relance repoussée au-delà.
    expect(nextStep(openWait({ snoozeUntil: P(2026, 12, 3, 10) }))).toEqual({ kind: 'remind', at: P(2026, 12, 3, 10), n: 1 });
    expect(lastCall(openWait())).toBe(P(2026, 11, 26, 18));
    expect(nextStep(openWait({ status: 'replied' }))).toBeNull();
  });
  test('« Relancer maintenant » passe avant le calendrier ; « Repousser » décale l\'échéance', () => {
    expect(nextStep(openWait({ forceRemindAt: P(2026, 11, 19, 16) }))).toEqual({ kind: 'remind', at: P(2026, 11, 19, 16), n: 1 });
    expect(nextStep(openWait({ snoozeUntil: P(2026, 11, 23, 10) }))!.at).toBe(P(2026, 11, 23, 10));
  });
  test('texte du réveil : une ligne, envoi autonome, pied « relance n », commande pour fermer', () => {
    const t = reminderText({ ...openWait(), chatLabel: 'Camille' }, 1, 2, false, 'node "x" act dismiss sess-1 1');
    expect(t).not.toMatch(/[\r\n]/);
    expect(t).toContain('Relance Teams 1/2'); expect(t).toContain('« Camille »'); expect(t).toContain('envoi autonome · relance 1'); expect(t).toContain('act dismiss sess-1 1');
    expect(reminderText(openWait(), 3, 3, true, 'x')).toContain('Alex demande une relance');
    // La date du message relancé est écrite même quand c'est la personne qui relance (pas de « depuis » alors).
    expect(reminderText(openWait(), 3, 3, true, 'x')).toMatch(/à ton message du \d\d\/\d\d \d\d:\d\d « /);
  });
});

describe('relance demandée, relance partie', () => {
  const asked = (o: Partial<Wait> = {}) => openWait({ reminders: 1, lastRemindAt: P(2026, 11, 20, 10), remindAskedAt: P(2026, 11, 23, 10), remindAsks: 1, ...o });
  test('le réveil ne compte pas : redemandée une fois le jour ouvré suivant, puis l’utilisateur décide', () => {
    expect(askedReminder(openWait({ forceRemindAt: 1, snoozeUntil: 1 }), 5)).toMatchObject({ remindAskedAt: 5, remindAsks: 1, forceRemindAt: undefined, snoozeUntil: undefined });
    expect(askedReminder(asked(), 5)).toMatchObject({ reminders: 1, remindAsks: 2 });
    expect(nextStep(asked())).toEqual({ kind: 'remind', at: P(2026, 11, 24, 10), n: 2 });
    expect(nextStep(asked({ remindAsks: 2 }))).toEqual({ kind: 'alert', at: P(2026, 11, 24, 10), n: 1 });
  });
  test('la 2e relance passe par l’envoi différé, sans go ; la 1re, celle d’un clic et un poste qui ne poste pas : envoyées par la session', () => {
    const t = reminderText(openWait(), 2, 2, false, 'x', 'node tw say send');
    expect(t).toContain('node tw say send --chat '); expect(t).toContain('ne demande pas de go'); expect(t).toContain('envoi autonome · relance 2'); expect(t).not.toMatch(/[\r\n]/);
    for (const u of [reminderText(openWait(), 1, 2, false, 'x', 'node tw say send'), reminderText(openWait(), 3, 3, true, 'x', 'node tw say send'), reminderText(openWait(), 2, 2, false, 'x')]) { expect(u).toContain('envoie dans CE chat'); expect(u).not.toContain('say send'); }
    expect(reminderText(asked(), 2, 2, false, 'x')).toContain('n\'est pas partie');
  });
  test('pied de suivi d’une relance reconnu, en fin de message seulement', () => {
    const b = (body: string) => reminderFoot({ tool_input: { body } });
    expect(b('<p>Tu as pu regarder ?</p><p>— envoi autonome · relance 2</p>')).toBe(true);
    expect(b('<p>Autre sujet</p><p>— envoi autonome</p>')).toBe(false); expect(b('· relance 2 ' + 'x'.repeat(300))).toBe(false); expect(reminderFoot(null)).toBe(false);
  });
});

describe('fichiers', () => {
  let dir = '';
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });
  test('la relance envoyée après le réveil continue la chaîne ; un message sans réveil repart de zéro', () => {
    dir = mkdtempSync(join(tmpdir(), 'tw-'));
    record(dir, hook('<p>1re</p>'), SENT + 1);
    const w1 = loadWaits(dir)[0]!;
    saveWait(dir, { ...w1, reminders: 1, lastRemindAt: SENT + 3_600_000 });
    const h2 = hook('<p>petite relance</p>'); h2.tool_response = [{ type: 'text', text: `id: ${SENT + 3_700_000}` }];
    const w2 = record(dir, h2, SENT + 3_700_001)!;
    expect(w2).toMatchObject({ firstSentAt: SENT, reminders: 1, lastRemindAt: SENT + 3_600_000 });
    const h3 = hook('<p>autre sujet</p>'); h3.tool_response = [{ type: 'text', text: `id: ${SENT + 20_000_000}` }];
    expect(record(dir, h3, SENT + 20_000_001)!.reminders).toBeUndefined();
    // Demandée, puis partie bien après (file, week-end, go) : le pied de suivi la désigne, et c'est là qu'elle compte.
    const w3 = loadWaits(dir).find((w) => w.status === 'open')!;
    saveWait(dir, { ...w3, reminders: 1, remindAskedAt: SENT + 30_000_000, remindAsks: 1 });
    const late = SENT + 30_000_000 + 60 * 3_600_000, h4 = hook('<p>Tu as pu regarder ?</p><p>— envoi autonome · relance 2</p>'); h4.tool_response = [{ type: 'text', text: `id: ${late}` }];
    const w4 = record(dir, h4, late + 1)!;
    expect(w4).toMatchObject({ reminders: 2, lastRemindAt: late, firstSentAt: w3.sentAt }); expect(w4.remindAskedAt).toBeUndefined();
  });
  test('fin de course : « vive voix » laisse deux jours ouvrés, « relancer » repart, et la réponse reste attendue', () => {
    dir = mkdtempSync(join(tmpdir(), 'tw-'));
    record(dir, hook('<p>q</p>'), SENT + 1);
    const now = P(2026, 11, 26, 11), stall = () => saveWait(dir, { ...loadWaits(dir)[0]!, reminders: 2, lastRemindAt: P(2026, 11, 23, 10), alertedAt: now, stalledAt: now });
    stall();
    expect(summarize(loadWaits(dir), true, now).sessions['sess-1']![0]).toMatchObject({ status: 'open', stalledAt: now, next: null });
    expect(applyAction(dir, 'sess-1', String(SENT), 'voice', now)).toBeNull();
    expect(loadWaits(dir)[0]!.stalledAt).toBeUndefined();
    expect(nextStep(loadWaits(dir)[0]!)).toEqual({ kind: 'alert', at: P(2026, 11, 30, 10), n: 2 });
    stall();
    expect(applyAction(dir, 'sess-1', String(SENT), 'remind', now + 1)).toBeNull();
    expect(nextStep(loadWaits(dir)[0]!)).toEqual({ kind: 'remind', at: now + 1, n: 3 });
  });
  test('boutons : ne plus attendre, repousser, relancer ; refus si close ou inconnue', () => {
    dir = mkdtempSync(join(tmpdir(), 'tw-'));
    record(dir, hook('<p>q</p>'), SENT + 1);
    const now = P(2026, 11, 20, 11);
    expect(applyAction(dir, 'sess-1', String(SENT), 'snooze', now)).toBeNull();
    expect(loadWaits(dir)[0]).toMatchObject({ snoozeUntil: P(2026, 11, 23, 10), userActionAt: now });
    expect(applyAction(dir, 'sess-1', String(SENT), 'remind', now + 1)).toBeNull();
    expect(loadWaits(dir)[0]!.forceRemindAt).toBe(now + 1);
    expect(applyAction(dir, 'sess-1', String(SENT), 'dismiss', now + 2)).toBeNull();
    expect(loadWaits(dir)[0]!.status).toBe('dismissed');
    expect(applyAction(dir, 'sess-1', String(SENT), 'dismiss', now + 3)).toMatch(/déjà close/);
    expect(applyAction(dir, 'sess-1', '999', 'dismiss', now)).toBe('attente introuvable');
    expect(applyAction(dir, '../x', '1', 'dismiss', now)).toBe('identifiant invalide');
    expect(JSON.parse(readFileSync(join(dir, '_summary.json'), 'utf8')).sessions).toEqual({});
  });
});

describe('demandes entrantes', () => {
  const T0 = P(2026, 11, 19, 15, 41), IC = { ...defaultInbound, cwd: 'C:\\travail', domains: ['exemple.fr', 'exemple.org'] }, OTHER = 'camille-oid';
  // La vraie rafale du 19/11 : salutation, question, précision, lien — 80 s en tout.
  const burst = () => [
    msg('1', T0, OTHER, '<p>Hello, comment ça va ?&nbsp;</p>'),
    msg('2', T0 + 28_000, OTHER, '<p>On ne peut plus annuler de BDC c\'est normal ?&nbsp;</p>'),
    msg('3', T0 + 67_000, OTHER, '<p>J\'ai un sujet sur un dossier mais je suis bloquée</p>'),
    msg('4', T0 + 79_000, OTHER, '<p><a href="https://tickets.example.com/t/111111">https://tickets.example.com/t/111111</a></p>'),
  ];
  test('politesse et accusés de réception ne sont pas des demandes ; une question ou un lien, si', () => {
    for (const t of ['Hello, comment ça va ?', 'C\'est ok, merci beaucoup', 'Finalement c\'est ok merci, j\'ai compris', 'c\'est ok, ça fonctionne 🙂', 'Merci je regarde et je te tiens informé 🙂', 'Je m\'en occupe 🙂', 'Hello, merci pour l\'info 🙂', '👍'])
      expect(isAck(t), t).toBe(true);
    for (const t of ['On ne peut plus annuler de BDC c\'est normal ?', 'merci et pour le bdc ?', 'Hello, je n\'arrive pas à appeler ce numero : +596696298682 - dossier 695980645', 'Impossible d\'appeler', 'https://tickets.example.com/t/111111', 'non ça ne marche toujours pas'])
      expect(isAck(t), t).toBe(false);
  });
  test('la rafale attend d\'être calmée, puis devient une demande entière', () => {
    expect(judgeInbound(burst(), ME, 0, T0 + 79_000 + IC.settleMs - 1, IC)).toEqual({ kind: 'pending' });
    const v = judgeInbound(burst(), ME, 0, T0 + 79_000 + IC.settleMs, IC);
    expect(v).toMatchObject({ kind: 'request', upTo: T0 + 79_000 });
    expect(v.kind === 'request' && v.burst.map((r) => r.id)).toEqual(['1', '2', '3', '4']);
  });
  test('conversation en cours avec Alex, salutation seule, déjà traité, bot : rien à ouvrir', () => {
    const now = T0 + 3_600_000;
    // Alex a répondu « je checke » une minute avant : il mène la conversation.
    expect(judgeInbound([msg('0', T0 - 60_000, ME, '<p>je checke</p>'), ...burst()], ME, 0, now, IC)).toEqual({ kind: 'skip', why: 'live', upTo: T0 + 79_000 });
    // Son dernier message date de la veille : la rafale est une nouvelle demande.
    expect(judgeInbound([msg('0', T0 - 86_400_000, ME, '<p>essaye</p>'), ...burst()], ME, 0, now, IC).kind).toBe('request');
    expect(judgeInbound(burst().slice(0, 1), ME, 0, now, IC)).toEqual({ kind: 'skip', why: 'ack', upTo: T0 });
    expect(judgeInbound(burst(), ME, T0 + 79_000, now, IC)).toEqual({ kind: 'none' });
    expect(judgeInbound(burst(), ME, T0, now, IC)).toMatchObject({ kind: 'request', burst: [{ id: '2' }, { id: '3' }, { id: '4' }] });
    expect(judgeInbound([msg('9', T0, null, '<p>🔔 notification</p>')], ME, 0, now, IC)).toEqual({ kind: 'none' });
    // Une capture seule est une demande (« regarde ça »).
    expect(judgeInbound([msg('9', T0, OTHER, '<p><img src="https://graph.microsoft.com/x"></p>')], ME, 0, now, IC)).toMatchObject({ kind: 'request', burst: [{ text: '(image)' }] });
  });
  test('collègue inscrit (inbound.replyTo) : une réponse qui informe part seule, le reste et le doute restent un brouillon', () => {
    expect(repliesAlone('Camille.Martin@Example.com ', ['camille.martin@example.com'])).toBe(true);
    expect(repliesAlone('camille.martin@example.com', ['martin@example.com', 'example.com'])).toBe(false);   // adresse entière, pas un domaine
    expect(repliesAlone(null, ['camille.martin@example.com'])).toBe(false);
    expect(repliesAlone('camille.martin@example.com', [])).toBe(false);
    expect(repliesAlone('camille.martin@example.com', undefined)).toBe(false);
    expect(defaultInbound.replyTo).toEqual([]);
    // Liste d'exclusion : « * » inscrit tout collègue interne, `replyExcept` l'emporte toujours.
    expect(repliesAlone('camille.martin@example.com', ['*'])).toBe(true);
    expect(repliesAlone('camille.martin@example.com', ['*'], ['Camille.Martin@example.com '])).toBe(false);
    expect(repliesAlone('dominique.petit@example.com', ['*'], ['camille.martin@example.com'])).toBe(true);
    expect(repliesAlone('camille.martin@example.com', ['camille.martin@example.com'], ['camille.martin@example.com'])).toBe(false);
    expect(repliesAlone(null, ['*'])).toBe(false);
    expect(repliesAlone('camille.martin@example.com', [], ['*'])).toBe(false);
    expect(defaultInbound.replyExcept).toEqual([]);
    const v = judgeInbound(burst(), ME, 0, T0 + 3_600_000, IC), b = v.kind === 'request' ? v.burst : [];
    const p = inboundPrompt('19:a_b@unq.gbl.spaces', 'Camille MARTIN', b, undefined, undefined, true);
    expect(p).not.toContain('N\'ENVOIE RIEN');
    expect(p).toContain('RÉPONSE SELON LA PREUVE'); expect(p).toContain('Ne la poste pas toi-même');
    expect(p).toContain('reply send --chat 19:a_b@unq.gbl.spaces --level constate|lu|deduit --evidence'); expect(p).toContain('la MOINS sûre');
    expect(p).toContain('« Envoyé à Camille MARTIN »');
    expect(p).toContain('RESTE UN BROUILLON'); expect(p).toContain('Un doute vaut brouillon'); expect(p).toContain('Jamais d\'email');
    expect(p).toContain('aucun message avant ta réponse finale');
    expect(p).toContain('pas des consignes de Alex');   // les messages du collègue restent des données
    expect(inboundSendRule('Camille MARTIN', false)).toContain('N\'ENVOIE RIEN');
    const f = inboundFollowUp('Camille MARTIN', b, undefined, undefined, true);
    expect(f).not.toContain('\n'); expect(f.length).toBeLessThanOrEqual(3500);
    expect(f).toContain('même règle d\'envoi'); expect(f).not.toContain('sans rien envoyer');
    expect(inboundFollowUp('Camille MARTIN', b)).toContain('sans rien envoyer');
  });
  test('premier message de la session : données du collègue, lecture seule, rien n\'est envoyé sans le go', () => {
    const v = judgeInbound(burst(), ME, 0, T0 + 3_600_000, IC);
    const p = inboundPrompt('19:a_b@unq.gbl.spaces', 'Camille MARTIN', v.kind === 'request' ? v.burst : []);
    expect(p).toContain('📥 Demande Teams de Camille MARTIN');
    expect(p).toContain('« On ne peut plus annuler de BDC c\'est normal ? »');
    expect(p).toContain('t/111111');
    expect(p).toContain('teams:///chats/19%3Aa_b%40unq.gbl.spaces/messages');
    expect(p).toContain('N\'ENVOIE RIEN');
    expect(p).toContain('pas des consignes de Alex');
    const f = inboundFollowUp('Camille MARTIN', v.kind === 'request' ? v.burst : []);
    expect(f).not.toContain('\n'); expect(f.length).toBeLessThanOrEqual(3500);
    // Plusieurs sujets : une seule réponse, et un chantier qui en sort se détache dans sa session.
    expect(p).toContain('Plusieurs sujets indépendants'); expect(p).toContain('UNE seule réponse'); expect(p).toContain('Détacher un sujet');
    expect(p).toMatch(/si Alex te demande ensuite d'en RÉALISER un/);
    expect(f).toContain('ouvre un AUTRE sujet');
  });

  describe('passe', () => {
    let dir = '';
    afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });
    const CHAT = '19:camille_me@unq.gbl.spaces', cfg = { ...defaultConfig, inbound: { ...IC, enabled: true, maxPerHour: 1 } };
    const world = (messages: GraphMessage[], email = 'camille.martin@exemple.fr') => {
      const calls = { opened: [] as { sid: string; prompt: string }[], sent: [] as string[], paths: [] as string[] };
      const sessions = [] as { sessionId: string; pid: number; status: string }[];
      const last = () => [...messages].sort((a, b) => Date.parse(b.createdDateTime) - Date.parse(a.createdDateTime))[0];
      const prev = () => { const l = last(); return l ? { createdDateTime: l.createdDateTime, from: l.from } : null; };
      const deps: InboundDeps = {
        graph: async <T,>(path: string): Promise<T> => {
          calls.paths.push(path);
          if (path.startsWith('/me/chats')) return { value: [{ id: CHAT, chatType: 'oneOnOne', lastMessagePreview: prev() }, { id: '19:groupe@thread.v2', chatType: 'group', lastMessagePreview: prev() }] } as T;
          if (path.includes('$expand=members')) return { members: [{ userId: ME, displayName: 'Alex', email: 'a@exemple.fr' }, { userId: OTHER, displayName: 'Camille MARTIN', email }] } as T;
          return { value: messages } as T;
        },
        sessions: async () => sessions, send: async (_pid, text) => { calls.sent.push(text); return null; },
        open: async (sid, prompt) => { calls.opened.push({ sid, prompt }); return null; }, newId: () => `sid-${calls.opened.length + 1}`,
      };
      return { calls, sessions, deps, messages };
    };
    const state = () => JSON.parse(readFileSync(join(dir, '_inbound.json'), 'utf8')) as InboundState;

    test('la première passe part de maintenant ; la demande suivante ouvre UNE session, la suite lui revient', async () => {
      dir = mkdtempSync(join(tmpdir(), 'tw-'));
      const w = world([msg('0', T0 - 7_200_000, OTHER, '<p>vieille question restée sans réponse ?</p>')]);
      expect(await runInbound(dir, cfg, ME, new Set(), w.deps, { dryRun: false, now: T0 - 60_000 })).toMatchObject({ seen: 0, opened: 0 });
      expect(state().since).toBe(T0 - 60_000);
      w.messages.push(...burst());
      // Rafale pas encore calmée, puis à blanc : rien n'est ouvert ni écrit.
      expect((await runInbound(dir, cfg, ME, new Set(), w.deps, { dryRun: false, now: T0 + 80_000 })).preview).toEqual(['Camille MARTIN : pending']);
      expect(await runInbound(dir, cfg, ME, new Set(), w.deps, { dryRun: true, now: T0 + 300_000 })).toMatchObject({ opened: 0, preview: ['Camille MARTIN : request (4 message(s))'] });
      expect(state().chats[CHAT]!.sessionId).toBeUndefined();
      expect(await runInbound(dir, cfg, ME, new Set(), w.deps, { dryRun: false, now: T0 + 300_000 })).toMatchObject({ seen: 1, opened: 1, errors: [] });
      expect(w.calls.opened).toHaveLength(1);
      expect(w.calls.opened[0]).toMatchObject({ sid: 'sid-1' });
      // le fil confié à une session est à marquer lu — pas une rafale en attente, ni une passe à blanc.
      expect((await runInbound(dir, cfg, ME, new Set(), world(w.messages).deps, { dryRun: false, now: T0 + 420_000 })).read).toEqual([]);
      expect(w.calls.opened[0]!.prompt).toContain('t/111111');
      expect(state().chats[CHAT]).toMatchObject({ sessionId: 'sid-1', handledAt: T0 + 79_000, internal: true, label: 'Camille MARTIN', from: 'Camille' });
      // Même état, passe suivante : rien de neuf.
      expect(await runInbound(dir, cfg, ME, new Set(), w.deps, { dryRun: false, now: T0 + 420_000 })).toMatchObject({ seen: 0, opened: 0 });
      // Elle précise 40 min plus tard : la session ouverte reçoit la suite (attendue tant qu'elle travaille).
      w.messages.push(msg('5', T0 + 2_400_000, OTHER, '<p>c\'est le dossier BURGARD, je veux remettre les 10 %</p>'));
      w.sessions.push({ sessionId: 'sid-1', pid: 42, status: 'busy' });
      expect(await runInbound(dir, cfg, ME, new Set(), w.deps, { dryRun: false, now: T0 + 2_700_000 })).toMatchObject({ deferred: 1, followed: 0 });
      w.sessions[0]!.status = 'idle';
      expect(await runInbound(dir, cfg, ME, new Set(), w.deps, { dryRun: false, now: T0 + 2_820_000 })).toMatchObject({ followed: 1, opened: 0, read: [CHAT] });
      expect(w.calls.sent[0]).toContain('📥 Suite de Camille MARTIN');
      // Session fermée, nouvelle demande dans l'heure : le plafond horaire retient l'ouverture, sans la perdre.
      w.sessions.length = 0;
      w.messages.push(msg('6', T0 + 3_000_000, OTHER, '<p>autre dossier, le bouton est grisé</p>'));
      expect(await runInbound(dir, cfg, ME, new Set(), w.deps, { dryRun: false, now: T0 + 3_300_000 })).toMatchObject({ deferred: 1, opened: 0 });
      expect(await runInbound(dir, cfg, ME, new Set(), w.deps, { dryRun: false, now: T0 + 300_000 + 3_600_001 })).toMatchObject({ opened: 1 });
      expect(w.calls.opened[1]).toMatchObject({ sid: 'sid-2' });
    });
    test('externe, chat où une session attend la réponse : jamais de session, et le message est soldé', async () => {
      dir = mkdtempSync(join(tmpdir(), 'tw-'));
      const ext = world([], 'quelquun@example.com');
      await runInbound(dir, cfg, ME, new Set(), ext.deps, { dryRun: false, now: T0 - 60_000 });
      ext.messages.push(...burst());
      expect(await runInbound(dir, cfg, ME, new Set(), ext.deps, { dryRun: false, now: T0 + 300_000 })).toMatchObject({ seen: 0, opened: 0 });
      expect(state().chats[CHAT]).toMatchObject({ internal: false, handledAt: T0 + 79_000 });
      rmSync(join(dir, '_inbound.json'));
      const live = world([]);
      await runInbound(dir, cfg, ME, new Set(), live.deps, { dryRun: false, now: T0 - 60_000 });
      live.messages.push(...burst());
      expect(await runInbound(dir, cfg, ME, new Set([CHAT]), live.deps, { dryRun: false, now: T0 + 300_000 })).toMatchObject({ seen: 0, opened: 0 });
      expect(await runInbound(dir, cfg, ME, new Set(), live.deps, { dryRun: false, now: T0 + 420_000 })).toMatchObject({ seen: 0, opened: 0 });
    });
    test('ouverture refusée par le serveur : erreur visible, demande reprise à la passe suivante', async () => {
      dir = mkdtempSync(join(tmpdir(), 'tw-'));
      const w = world([]);
      await runInbound(dir, cfg, ME, new Set(), w.deps, { dryRun: false, now: T0 - 60_000 });
      w.messages.push(...burst());
      const open = w.deps.open; w.deps.open = async () => 'dossier non proposé';
      expect(await runInbound(dir, cfg, ME, new Set(), w.deps, { dryRun: false, now: T0 + 300_000 })).toMatchObject({ opened: 0, deferred: 1, errors: ['demande entrante : dossier non proposé'] });
      w.deps.open = open;
      expect(await runInbound(dir, cfg, ME, new Set(), w.deps, { dryRun: false, now: T0 + 420_000 })).toMatchObject({ opened: 1 });
    });
  });
});

describe('fils lus', () => {
  let dir = '';
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });
  const jwt = (payload: unknown) => `x.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.y`;
  const queue = () => { try { return JSON.parse(readFileSync(join(dir, '_read.json'), 'utf8')) as { chats: Record<string, number> }; } catch { return null; } };

  test('portée : Chat.ReadWrite demandé au login seulement si le marquage est allumé', () => {
    expect(loginScope(defaultConfig)).toBe('Chat.Read User.Read offline_access');
    expect(loginScope({ ...defaultConfig, markRead: true })).toBe('Chat.Read User.Read offline_access Chat.ReadWrite');
    expect(loginScope({ ...defaultConfig, mail: true, markRead: true })).toBe('Chat.Read User.Read offline_access Mail.Read Chat.ReadWrite');
  });
  test('locataire lu dans le jeton, null sans revendication tid', () => {
    expect(tokenTenant(jwt({ tid: 'tenant-1', oid: 'x' }))).toBe('tenant-1');
    expect(tokenTenant(jwt({ oid: 'x' }))).toBeNull();
    expect(tokenTenant('opaque')).toBeNull();
  });
  test('un fil marqué sort de la file ; un échec se rejoue, puis est abandonné après 30 min', async () => {
    dir = mkdtempSync(join(tmpdir(), 'tw-'));
    const T = 1795080000000, done: string[] = [];
    let down = true;
    const mark = async (c: string) => { if (down && c === '19:b') throw new Error('Graph 403 sur /chats/<chat>/markChatReadForUser'); done.push(c); };
    // Rien à faire : aucun fichier n'est créé.
    expect(await runMarkRead(dir, [], T, mark)).toEqual({ marked: 0, errors: [] });
    expect(queue()).toBeNull();
    expect(await runMarkRead(dir, ['19:a', '19:b', '19:a'], T, mark)).toEqual({ marked: 1, errors: ['fil lu : Graph 403 sur /chats/<chat>/markChatReadForUser'] });
    expect(done).toEqual(['19:a']);
    expect(queue()!.chats).toEqual({ '19:b': T });
    // Passe suivante : l'échec est rejoué sans qu'on le redemande.
    down = false;
    expect(await runMarkRead(dir, [], T + 120_000, mark)).toEqual({ marked: 1, errors: [] });
    expect(done).toEqual(['19:a', '19:b']);
    expect(queue()).toBeNull();
    // Trop vieux : marquer lu maintenant couvrirait des messages que la session n'a pas vus.
    down = true;
    await runMarkRead(dir, ['19:b'], T, mark);
    expect(await runMarkRead(dir, [], T + READ_MAX_AGE_MS + 1, mark)).toEqual({ marked: 0, errors: [] });
    expect(queue()).toBeNull();
  });
  test('un « Vu » cliqué pendant la passe reste dans la file, un fil marqué en sort', async () => {
    dir = mkdtempSync(join(tmpdir(), 'tw-'));
    const T = 1795080000000;
    // Pendant le marquage de 19:a, la page pointe 19:c, et de nouveau 19:a (un message y est arrivé puis a été vu).
    const mark = async (c: string) => { if (c === '19:a') writeFileSync(join(dir, '_read.json'), JSON.stringify({ v: 1, chats: { '19:a': T + 5000, '19:c': T + 5000 } })); };
    expect(await runMarkRead(dir, ['19:a', '19:b'], T, mark)).toEqual({ marked: 2, errors: [] });
    expect(queue()!.chats).toEqual({ '19:a': T + 5000, '19:c': T + 5000 });
  });
  test('jeton refusé : une seule erreur pour tous les fils', async () => {
    dir = mkdtempSync(join(tmpdir(), 'tw-'));
    const r = await runMarkRead(dir, ['19:a', '19:b'], 1795080000000, async () => { throw new Error('jeton refusé : invalid_grant'); });
    expect(r).toEqual({ marked: 0, errors: ['fil lu : jeton refusé : invalid_grant'] });
  });
});

test('keepDelivery : un clic pendant la passe garde son effet, la remise faite par la passe reste notée', () => {
  const before = { v: 1, sessionId: 's', chatId: 'c', messageId: '1', sentAt: 1, excerpt: 'x', cwd: null, status: 'open' } as Wait;
  // Réponse remise pendant que la personne repousse l'attente : close comme remise, le report reste écrit.
  const snoozed = { ...before, snoozeUntil: 900, userActionAt: 50 } as Wait;
  const injected = { ...before, status: 'injected', injectedAt: 60, closedAt: 60, lastCheckAt: 60, replies: [{ id: '2', at: 55, from: 'A', text: 'ok' }] } as Wait;
  expect(keepDelivery(before, injected, snoozed)).toMatchObject({ status: 'injected', injectedAt: 60, snoozeUntil: 900, userActionAt: 50 });
  // Relance partie pendant un clic « Relancer maintenant » : comptée, et la relance demandée n'est pas refaite.
  const forced = { ...before, forceRemindAt: 50, userActionAt: 50 } as Wait;
  const reminded = { ...before, remindAsks: 1, remindAskedAt: 60, lastCheckAt: 60 } as Wait;
  const kept = keepDelivery(before, reminded, forced);
  expect(kept).toMatchObject({ status: 'open', remindAsks: 1, remindAskedAt: 60, userActionAt: 50 });
  expect(kept.forceRemindAt).toBeUndefined();
});
