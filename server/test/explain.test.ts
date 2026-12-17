// « Pourquoi ce statut ? » : l'explication calculée par le serveur (explain.ts), la preuve lue à l'écran
// (Dashboard.busyProof), le verdict du juge lu sans l'appeler (AskJudge.peek), et les lignes que la page en tire
// (whyLines, extraite de app.js et exécutée seule).
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { AskJudge } from '../src/asks-judge.ts';
import { explainStatus, type ExplainInput } from '../src/explain.ts';
import { Dashboard } from '../src/state.ts';
import { PAGE_DIR } from './helpers.ts';
import { pageSource } from './page-source.ts';

const NOW = 1_000_000;
const input = (o: Partial<ExplainInput> = {}): ExplainInput => ({
  now: NOW, file: { pid: 4242, sessionId: '11111111-2222-3333-4444-555555555555', status: 'idle', statusUpdatedAt: NOW - 60_000, entrypoint: 'cli' },
  stop: 0, chk: null, seen: 0, quiet: null, known: true, reply: null, judge: true, verdict: null, ...o,
});
const busy = (ageMs: number): Record<string, unknown> => ({ pid: 4242, status: 'busy', statusUpdatedAt: NOW - ageMs, entrypoint: 'cli' });

describe('explainStatus : ce que dit le fichier', () => {
  test('statut repris tel quel : ni vérification ni correction', () => {
    const e = explainStatus(input({ file: { status: 'waiting', waitingFor: 'permission', statusUpdatedAt: NOW - 5000, entrypoint: 'cli' } }));
    expect(e.file).toEqual({ status: 'waiting', waitingFor: 'permission', updatedAt: NOW - 5000 });
    expect(e.busy).toBeNull(); expect(e.fix).toBeNull();
    expect(e.shown).toEqual({ status: 'waiting', since: NOW - 5000 });
    expect(e.done).toBeNull(); expect(e.ask).toBeNull();
  });
  test('fichier sans statut ni date : inconnus, pas devinés', () => {
    const e = explainStatus(input({ file: {} }));
    expect(e.file).toEqual({ status: null, waitingFor: null, updatedAt: 0 });
    expect(e.shown.status).toBeNull();
  });
  test('session sans terminal : jamais de vérification d’écran ni de question « attend l’utilisateur »', () => {
    const e = explainStatus(input({ file: { ...busy(120_000), entrypoint: 'sdk-cli' }, stop: NOW - 5000 }));
    expect(e.headless).toBe(true); expect(e.busy).toBeNull(); expect(e.fix).toBeNull(); expect(e.shown.status).toBe('busy');
    expect(explainStatus(input({ file: { status: 'idle', statusUpdatedAt: 1, entrypoint: 'sdk-cli' } })).ask).toBeNull();
  });
});

describe('explainStatus : « busy » périmé, mêmes seuils que busyFix', () => {
  test('moins de 30 s et pas de hook : l’écran n’est pas consulté', () => {
    const e = explainStatus(input({ file: busy(10_000), chk: { mark: NOW - 10_000, at: NOW - 1000, idleSince: NOW - 1000 } }));
    expect(e.busy).toEqual({ check: 'early', hooked: false, screen: null });
    expect(e.shown.status).toBe('busy');
  });
  test('hook reçu depuis moins de 1,5 s : pas encore pris en compte', () => {
    const e = explainStatus(input({ file: busy(10_000), stop: NOW - 1000 }));
    expect(e.hook).toEqual({ stopAt: NOW - 1000, afterStatus: true });
    expect(e.busy?.check).toBe('early'); expect(e.busy?.hooked).toBe(false);
  });
  test('à vérifier, lecture pas encore faite (ou faite pour un autre changement de statut)', () => {
    expect(explainStatus(input({ file: busy(40_000) })).busy).toEqual({ check: 'pending', hooked: false, screen: null });
    expect(explainStatus(input({ file: busy(40_000), chk: { mark: 1, at: NOW - 100, idleSince: NOW - 100 } })).busy?.check).toBe('pending');
  });
  test('l’écran montre le tour en cours : la ligne lue est rendue', () => {
    const e = explainStatus(input({ file: busy(40_000), chk: { mark: NOW - 40_000, at: NOW - 2000, idleSince: 0, read: 'ok', proof: '✻ Pondering… (12s · esc to interrupt)' } }));
    expect(e.busy).toEqual({ check: 'busy', hooked: false, screen: { at: NOW - 2000, read: 'ok', proof: '✻ Pondering… (12s · esc to interrupt)', idleSince: 0 } });
    expect(e.fix).toBeNull();
  });
  test('écran calme depuis moins de 3 s, sans hook : en cours de confirmation', () => {
    const e = explainStatus(input({ file: busy(40_000), chk: { mark: NOW - 40_000, at: NOW - 1000, idleSince: NOW - 1000, read: 'ok', proof: null } }));
    expect(e.busy?.check).toBe('confirm'); expect(e.fix).toBeNull(); expect(e.shown.status).toBe('busy');
  });
  test('écran calme depuis 3 s : corrigé d’après l’écran, daté du premier écran calme', () => {
    const e = explainStatus(input({ file: busy(40_000), chk: { mark: NOW - 40_000, at: NOW - 500, idleSince: NOW - 4000, read: 'ok', proof: null } }));
    expect(e.busy?.check).toBe('fixed');
    expect(e.fix).toEqual({ via: 'screen', since: NOW - 4000 });
    expect(e.shown).toEqual({ status: 'idle', since: NOW - 4000 });
  });
  test('hook après le dernier changement de statut : corrigé sans attendre, daté du hook ; écran illisible noté', () => {
    const e = explainStatus(input({ file: busy(10_000), stop: NOW - 2000, chk: { mark: NOW - 10_000, at: NOW - 400, idleSince: NOW - 400, read: 'unreadable', proof: null } }));
    expect(e.fix).toEqual({ via: 'hook', since: NOW - 2000 });
    expect(e.busy?.screen?.read).toBe('unreadable');
  });
  test('hook d’avant le dernier changement de statut : il ne compte pas', () => {
    const e = explainStatus(input({ file: busy(10_000), stop: NOW - 20_000 }));
    expect(e.hook.afterStatus).toBe(false); expect(e.busy?.check).toBe('early');
  });
});

describe('explainStatus : « à relire » et « attend l’utilisateur »', () => {
  test('non lue : fin de tour après le dernier « vu »', () => {
    const e = explainStatus(input({ seen: NOW - 90_000 }));
    expect(e.done).toEqual({ value: true, turnEnd: NOW - 60_000, seenAt: NOW - 90_000, quiet: null, known: true });
    expect(explainStatus(input({ seen: NOW - 1000 })).done?.value).toBe(false);
  });
  test('tours sans nouveauté : c’est la fin du dernier tour utile qui compte', () => {
    const e = explainStatus(input({ seen: NOW - 90_000, quiet: { at: NOW - 120_000, why: 'réveil' } }));
    expect(e.done?.value).toBe(false); expect(e.done?.quiet).toEqual({ at: NOW - 120_000, why: 'réveil' });
  });
  test('process relancé sans nouveau tour : la dernière réponse du transcript fait foi, pas l’heure du démarrage', () => {
    const file = { pid: 4242, status: 'idle', statusUpdatedAt: NOW - 58_000, startedAt: NOW - 60_000, entrypoint: 'cli' };
    // Vue après sa dernière réponse, puis relancée (changement de compte) : elle ne revient pas « à relire ».
    const e = explainStatus(input({ file, replyAt: NOW - 600_000, seen: NOW - 300_000 }));
    expect(e.done).toEqual({ value: false, turnEnd: NOW - 600_000, seenAt: NOW - 300_000, quiet: null, known: true, restarted: true });
    expect(e.shown.since).toBe(NOW - 58_000);
    // Jamais vue depuis cette réponse : elle reste à relire, relancée ou non.
    expect(explainStatus(input({ file, replyAt: NOW - 600_000, seen: NOW - 900_000 })).done).toMatchObject({ value: true, restarted: true });
    // Elle a répondu depuis la relance : c'est un vrai tour.
    const worked = explainStatus(input({ file: { ...file, statusUpdatedAt: NOW - 10_000 }, replyAt: NOW - 11_000, seen: NOW - 300_000 }));
    expect(worked.done).toEqual({ value: true, turnEnd: NOW - 10_000, seenAt: NOW - 300_000, quiet: null, known: true });
    // Transcript pas encore lu : comme avant.
    expect(explainStatus(input({ file, seen: NOW - 300_000 })).done).toMatchObject({ value: true, turnEnd: NOW - 58_000 });
  });
  test('une session corrigée est jugée sur la date de la correction', () => {
    const e = explainStatus(input({ file: busy(40_000), seen: NOW - 5000, chk: { mark: NOW - 40_000, at: NOW - 500, idleSince: NOW - 4000 } }));
    expect(e.done).toMatchObject({ value: true, turnEnd: NOW - 4000 });
  });
  test('juge : verdict rendu, absent, ou juge inactif ; offre en fin de message', () => {
    const v = { v: true, why: 'go attendu', at: NOW - 3000, reply: 'go' };
    expect(explainStatus(input({ reply: 'Je lance ?', verdict: v })).ask).toEqual({ judge: true, verdict: { v: true, why: 'go attendu', at: NOW - 3000 }, offer: false, hasReply: true });
    expect(explainStatus(input({ reply: 'Fait. Je peux préparer le message si tu veux.', judge: false })).ask).toEqual({ judge: false, verdict: null, offer: true, hasReply: true });
    expect(explainStatus(input({ file: { status: 'shell', statusUpdatedAt: 1, entrypoint: 'cli' } })).ask).toEqual({ judge: true, verdict: null, offer: false, hasReply: false });
  });
});

describe('Dashboard.busyProof : la ligne qui dit « au travail »', () => {
  test('d’accord avec screenIdle sur chaque écran', () => {
    for (const t of ['❯ \n────\n  ? for shortcuts', 'x\n✻ Pondering… (12s · esc to interrupt)\n❯ ', '✻ Pondering… (3s)\n❯ ', 'a\nFoo… (1\n❯ ', 'x\nFoo…\n(1 fichier)'])
      expect(Dashboard.busyProof(t) === null, t).toBe(Dashboard.screenIdle(t));
  });
  test('pied « esc to interrupt » d’abord, sinon la ligne d’activité ; rien sur un écran calme ou illisible', () => {
    expect(Dashboard.busyProof('x\n  ✻ Pondering… (12s · esc to interrupt)  \n❯ ')).toBe('✻ Pondering… (12s · esc to interrupt)');
    expect(Dashboard.busyProof('✻ Pondering… (3s)\n❯ ')).toBe('✻ Pondering… (3s)');
    expect(Dashboard.busyProof('❯ \n────\n  ? for shortcuts')).toBeNull();
    expect(Dashboard.busyProof(null)).toBeNull(); expect(Dashboard.busyProof('')).toBeNull();
    expect(Dashboard.busyProof('· ' + 'a'.repeat(400) + '… (esc to interrupt)')!.length).toBe(200);
  });
});

describe('AskJudge.peek', () => {
  test('rend le verdict connu sans jamais appeler le modèle', async () => {
    let calls = 0;
    const j = new AskJudge(join(mkdtempSync(join(tmpdir(), 'askp-')), 'v.json'), async () => { calls++; return '{"raison": "go attendu", "qui": "utilisateur"}'; });
    const id = '11111111-2222-3333-4444-555555555555';
    expect(j.peek(id, 'Je lance ?')).toBeNull(); expect(j.peek(id, null)).toBeNull(); expect(j.peek(id, '  ')).toBeNull();
    expect(calls).toBe(0);
    j.verdict(id, 'Je lance ?');
    await new Promise((r) => setTimeout(r, 20));
    expect(calls).toBe(1);
    expect(j.peek(id, 'Je lance ?')).toMatchObject({ v: true });
    expect(j.peek(id, 'Autre message')).toBeNull();
    expect(calls).toBe(1);
  });
});

describe('whyLines (page)', () => {
  const js = pageSource().replace(/\r\n/g, '\n');
  const m = /\nfunction whyLines\(ex, c\) \{[\s\S]*?\n\}\n/.exec(js);
  if (!m) throw new Error('whyLines introuvable dans la page');
  const ago = (ms: number): string => Math.round(ms / 1000) + ' s';
  const whyLines = new Function('ago', `${m[0]}; return whyLines;`)(ago) as (ex: unknown, c: unknown) => { k: string; v: string }[];
  const ctx = (o: Record<string, unknown> = {}) => ({ now: NOW, label: 'terminé, à relire', heur: false, offer: false, dialog: null, screen: true, ...o });
  const line = (rows: { k: string; v: string }[], k: string): string | undefined => rows.find((r) => r.k === k)?.v;

  test('statut repris du fichier, session non lue, juge pas encore rendu', () => {
    const rows = whyLines(explainStatus(input({ reply: 'Terminé.' })), ctx());
    expect(rows.map((r) => r.k)).toEqual(['Affiché', 'Fichier de session', 'Hook de fin de tour', 'Correction', 'À relire ?', 'Attend ta décision ?']);
    expect(line(rows, 'Affiché')).toBe('« terminé, à relire »');
    expect(line(rows, 'Fichier de session')).toBe('statut « idle » · depuis 60 s');
    expect(line(rows, 'Hook de fin de tour')).toContain('aucun reçu');
    expect(line(rows, 'Correction')).toBe('aucune : le statut du fichier est repris tel quel');
    expect(line(rows, 'À relire ?')).toBe('tour fini il y a 60 s ; jamais marquée vue → non lue');
    expect(line(rows, 'Attend ta décision ?')).toBe('règles de la page sur la fin du message : non ; petit modèle : verdict pas encore rendu, ou appel en échec → non');
  });
  test('correction par le hook, puis par l’écran, avec ce que l’écran montrait', () => {
    const hook = whyLines(explainStatus(input({ file: busy(10_000), stop: NOW - 2000, chk: { mark: NOW - 10_000, at: NOW - 1000, idleSince: NOW - 1000, read: 'ok', proof: null } })), ctx());
    expect(line(hook, 'Hook de fin de tour')).toBe('reçu il y a 2 s, après le dernier changement de statut');
    expect(line(hook, 'Correction')).toBe('« busy » corrigé en « au repos » par le hook de fin de tour ; écran lu il y a 1 s : ni « esc to interrupt » ni ligne d’activité');
    const scr = whyLines(explainStatus(input({ file: busy(40_000), chk: { mark: NOW - 40_000, at: NOW - 1000, idleSince: NOW - 4000, read: 'ok', proof: null } })), ctx());
    expect(line(scr, 'Correction')).toBe('« busy » corrigé en « au repos » d’après l’écran : écran lu il y a 1 s, calme depuis 4 s (ni « esc to interrupt » ni ligne d’activité)');
    const run = whyLines(explainStatus(input({ file: busy(40_000), chk: { mark: NOW - 40_000, at: NOW - 2000, idleSince: 0, read: 'ok', proof: '✻ Pondering… (12s · esc to interrupt)' } })), ctx({ label: 'travaille' }));
    expect(line(run, 'Correction')).toBe('aucune : écran lu il y a 2 s, le tour est en cours — « ✻ Pondering… (12s · esc to interrupt) »');
    expect(line(run, 'À relire ?')).toBeUndefined(); expect(line(run, 'Attend ta décision ?')).toBeUndefined();
    const early = whyLines(explainStatus(input({ file: busy(5000) })), ctx({ label: 'travaille' }));
    expect(line(early, 'Correction')).toContain('moins de 30 s');
  });
  test('tours sans nouveauté, verdict du juge, offre, dialogue lu à l’écran', () => {
    const rows = whyLines(explainStatus(input({ seen: NOW - 90_000, quiet: { at: NOW - 120_000, why: 'réveil' }, reply: 'Fait. Je peux préparer le message si tu veux.', verdict: { v: true, why: 'offre', at: NOW - 3000, offer: true } })), ctx({ dialog: 'Do you want to proceed?' }));
    expect(line(rows, 'À relire ?')).toBe('derniers tours sans nouveauté (réveil) écartés ; dernier tour utile fini il y a 120 s ; vue il y a 90 s → déjà vue');
    expect(line(rows, 'Attend ta décision ?')).toBe('règles de la page sur la fin du message : non (offre en fin de message) ; petit modèle : oui — offre (rendu il y a 3 s) → oui (simple offre : une fois vue, elle quitte « À traiter »)');
    const firm = whyLines(explainStatus(input({ reply: 'Je merge ?', verdict: { v: true, why: 'go demandé', at: NOW - 3000 } })), ctx());
    expect(line(firm, 'Attend ta décision ?')).toContain('→ oui (demande ferme : elle reste « à traiter » jusqu’à ta réponse)');
    expect(line(rows, 'Écran')).toBe('dialogue ou menu lu à l’écran : « Do you want to proceed? »');
  });
  test('bloquée sans dialogue reconnu, session sans terminal, juge inactif', () => {
    const w = explainStatus(input({ file: { status: 'waiting', waitingFor: 'permission', statusUpdatedAt: NOW - 5000, entrypoint: 'cli' } }));
    expect(line(whyLines(w, ctx()), 'Fichier de session')).toBe('statut « waiting » · attend : permission · depuis 5 s');
    expect(line(whyLines(w, ctx()), 'Écran')).toContain('aucun dialogue ni menu reconnu');
    expect(line(whyLines(w, ctx({ screen: false })), 'Écran')).toBe('écran pas encore lu par la page');
    const h = whyLines(explainStatus(input({ file: { status: 'busy', statusUpdatedAt: NOW - 5000, entrypoint: 'sdk-cli' } })), ctx());
    expect(line(h, 'Terminal')).toContain('sans terminal'); expect(line(h, 'Correction')).toBeUndefined();
    expect(line(whyLines(explainStatus(input({ judge: false })), ctx()), 'Attend ta décision ?')).toContain('petit modèle : inactif sur ce serveur');
  });
});
