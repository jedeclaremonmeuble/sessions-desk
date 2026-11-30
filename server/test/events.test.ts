// Module « events » : réglage, choix des entrées qu'un événement déclenche, ce que la commande reçoit, plafond de
// lancements et rapport d'échec (lanceur injecté) — puis un vrai lancement d'un script jetable, sans shell.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { EventCommands, eventEnv, KINDS, matching, MAX_ENTRIES, MAX_RUNNING, parseEvents, type EventRunner, type SdEvent } from '../src/events.ts';
import { PROTECTED } from '../src/config-edit.ts';
import { applySettings, RESTART_KEYS } from '../src/config.ts';
import { Watch } from '../src/watch.ts';

const ev = (o: Partial<SdEvent> = {}): SdEvent => ({ kind: 'waiting', at: 1795453394000, title: 'Refonte du panier attend une réponse', text: 'Je lance la migration ?',
  sessionId: 'aaaa1111-0000-4000-8000-000000000001', url: 'http://localhost:8881/?sel=aaaa1111-0000-4000-8000-000000000001', remoteUrl: null, machine: 'poste', ...o });
const CMD = ['node', 'C:\\outils\\prevenir.mjs'];

describe('réglage', () => {
  test('une entrée : commande, sortes voulues, étiquette (le nom du programme par défaut)', () => {
    expect(parseEvents([{ label: ' Téléphone ', on: ['waiting', 'done', 'waiting'], command: CMD }])).toEqual([{ label: 'Téléphone', on: ['waiting', 'done'], command: CMD }]);
    expect(parseEvents([{ command: ['C:\\outils\\prevenir.exe', '--bref'] }])).toEqual([{ label: 'prevenir.exe', on: [], command: ['C:\\outils\\prevenir.exe', '--bref'] }]);
  });
  test('absent, mal décrit ou sorte inconnue : entrée ignorée, jamais élargie à « toutes »', () => {
    for (const v of [undefined, null, {}, 'node x', [{}], [{ command: [] }], [{ command: 'node x' }], [{ command: ['node', 'a\nb'] }], [{ command: CMD, on: ['fini'] }], [{ command: CMD, on: 'waiting' }], [{ command: CMD, on: ['event'] }]])
      expect(parseEvents(v), JSON.stringify(v)).toEqual([]);
    expect(parseEvents([{ command: CMD, on: ['fini'] }, { command: CMD, on: ['done'] }])).toHaveLength(1);
    expect(parseEvents(Array(MAX_ENTRIES + 3).fill({ command: CMD }))).toHaveLength(MAX_ENTRIES);
  });
  test('réglage protégé (il lance un programme) et relu à chaud', () => {
    expect(PROTECTED).toContain('modules.events');
    expect(RESTART_KEYS).not.toContain('modules.events');
    const cfg = { modules: { events: [] }, pinned: {}, bootKeys: {} } as never as Parameters<typeof applySettings>[0];
    const entries = parseEvents([{ command: CMD }]);
    applySettings(cfg, { error: null, warnings: [], ui: {}, modules: { tickets: null, team: null, events: entries }, delays: {}, peers: [] } as never);
    expect(cfg.modules.events).toBe(entries);
  });
});

describe('ce qu’un événement déclenche', () => {
  const entries = parseEvents([{ label: 'tout', command: CMD }, { label: 'attente', on: ['waiting'], command: CMD }, { label: 'fin', on: ['done', 'handoff'], command: CMD }]);
  test('sans `on` : toutes les sortes ; avec : celles nommées', () => {
    expect(matching(entries, 'waiting').map((e) => e.label)).toEqual(['tout', 'attente']);
    expect(matching(entries, 'handoff').map((e) => e.label)).toEqual(['tout', 'fin']);
    for (const k of KINDS) expect(matching(entries, k).length).toBeGreaterThan(0);
  });
  test('l’échec d’une commande (« event ») et une sorte inconnue ne déclenchent rien', () => {
    expect(matching(entries, 'event')).toEqual([]);
    expect(matching(entries, 'auto')).toEqual([]);
  });
  test('la commande reçoit l’événement dans son environnement ; le lien distant passe avant le local', () => {
    expect(eventEnv(ev())).toEqual({ SD_EVENT_KIND: 'waiting', SD_EVENT_TITLE: 'Refonte du panier attend une réponse', SD_EVENT_TEXT: 'Je lance la migration ?',
      SD_EVENT_SESSION_ID: 'aaaa1111-0000-4000-8000-000000000001', SD_EVENT_URL: 'http://localhost:8881/?sel=aaaa1111-0000-4000-8000-000000000001' });
    expect(eventEnv(ev({ sessionId: null, remoteUrl: 'https://poste.example.ts.net/?view=launcher' }))).toMatchObject({ SD_EVENT_SESSION_ID: '', SD_EVENT_URL: 'https://poste.example.ts.net/?view=launcher' });
    expect(eventEnv(ev({ kind: 'aidlc', ticket: 'HD-111111' }))).toMatchObject({ SD_EVENT_KIND: 'aidlc', SD_EVENT_TICKET: 'HD-111111' });
  });
});

describe('lancements', () => {
  test('une commande par entrée concernée, l’événement en JSON sur l’entrée, rien dans les arguments', async () => {
    const calls: Array<{ command: string[]; stdin: string; env: Record<string, string> }> = [];
    const run: EventRunner = async (command, stdin, env) => { calls.push({ command, stdin, env }); return null; };
    const c = new EventCommands(() => { throw new Error('aucun échec attendu'); }, run);
    const entries = parseEvents([{ command: CMD, on: ['done'] }, { command: ['autre'], on: ['waiting'] }]);
    await Promise.all(c.emit(entries, ev({ text: '"; rm -rf / #' })));
    expect(calls).toHaveLength(1);
    expect(calls[0]!.command).toEqual(['autre']);
    expect(JSON.parse(calls[0]!.stdin)).toEqual(ev({ text: '"; rm -rf / #' }));
    expect(calls[0]!.env.SD_EVENT_TEXT).toBe('"; rm -rf / #');
  });
  test('quatre en cours au plus : le reste d’une rafale est abandonné, et compté', async () => {
    let free: () => void = () => undefined; const gate = new Promise<void>((ok) => { free = ok; });
    let started = 0;
    const c = new EventCommands(() => undefined, async () => { started++; await gate; return null; });
    const entries = parseEvents([{ command: CMD }]);
    const all: Promise<void>[] = [];
    for (let i = 0; i < MAX_RUNNING + 3; i++) all.push(...c.emit(entries, ev()));
    expect(started).toBe(MAX_RUNNING); expect(c.dropped).toBe(3);
    free(); await Promise.all(all);
    await Promise.all(c.emit(entries, ev()));
    expect(started).toBe(MAX_RUNNING + 1);
  });
  test('échec : rapporté une fois par série, de nouveau après un succès ; un lanceur qui lève ne casse rien', async () => {
    const failed: string[] = []; const results: Array<string | null | Error> = ['exit 1 — jeton refusé', 'exit 1', null, new Error('introuvable')];
    const c = new EventCommands((label, why) => failed.push(`${label}: ${why}`), async () => { const r = results.shift()!; if (r instanceof Error) throw r; return r; });
    const entries = parseEvents([{ label: 'Téléphone', command: CMD }]);
    for (let i = 0; i < 4; i++) await Promise.all(c.emit(entries, ev()));
    expect(failed).toEqual(['Téléphone: exit 1 — jeton refusé', 'Téléphone: introuvable']);
  });
});

describe('depuis la surveillance', () => {
  const watch = (entries: unknown, remote: string | null = null) => {
    const kept: Array<Record<string, unknown>> = [], sent: SdEvent[] = [];
    const d = { cfg: { url: 'http://localhost:8881/', modules: { events: parseEvents(entries) } }, notifs: kept, sf: () => join(dir, 'notifs.jsonl'), driver: { call: async () => undefined } };
    const w = new Watch(d as never, {} as never);
    w.events = new EventCommands(() => undefined, async (_c, stdin) => { sent.push(JSON.parse(stdin) as SdEvent); return null; });
    w.remoteOrigin = () => remote;
    return { w, kept, sent };
  };
  const dir = mkdtempSync(join(tmpdir(), 'sd-events-'));
  afterAll(() => { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });

  test('une notification part aussi à la commande, avec le lien de la page vers la session', () => {
    const { w, sent } = watch([{ command: CMD }], 'https://poste.example.ts.net');
    w.notify('waiting', { sessionId: 'aaaa1111', pid: 101 }, 'Refonte du panier attend une réponse', 'Je lance ?');
    w.notify('launcher', { sessionId: null, pid: 0 }, 'Lanceur : une demande t’attend', 'HD-111111', '111111');
    w.notify('launcher', { sessionId: null, pid: 0 }, 'Lanceur à l’arrêt', '');
    expect(sent.map((e) => [e.kind, e.url, e.remoteUrl])).toEqual([
      ['waiting', 'http://localhost:8881/?sel=aaaa1111', 'https://poste.example.ts.net/?sel=aaaa1111'],
      ['launcher', 'http://localhost:8881/?run=111111', 'https://poste.example.ts.net/?run=111111'],
      ['launcher', 'http://localhost:8881/?view=launcher', 'https://poste.example.ts.net/?view=launcher']]);
    expect(sent[0]).toMatchObject({ title: 'Refonte du panier attend une réponse', text: 'Je lance ?', sessionId: 'aaaa1111' });
  });
  test('un jalon AI-DLC : une ligne de la page sans toast, et la commande reçoit le jalon et le ticket', () => {
    const toasts: unknown[] = [];
    const { w, sent, kept } = watch([{ label: 'ticket', on: ['aidlc'], command: CMD }, { label: 'attente', on: ['waiting'], command: CMD }]);
    (w.d as unknown as { driver: { call: (...a: unknown[]) => Promise<void> } }).driver.call = async (...a) => { toasts.push(a); };
    const aidlc = { step: 'phase' as const, label: 'AI-DLC', intent: '261128-rappel', project: 'HD-111111 — rappel', scope: 'feature', plan: '', phase: 'inception', done: 5, total: 8,
      files: [{ path: 'C:\\depot\\aidlc\\exigences.md', stage: 'exigences', questions: false }] };
    w.signal('aidlc', 'aaaa1111', 'Rappel : AI-DLC, phase « inception » terminée', '261128-rappel — 5 étapes sur 8', { ticket: 'HD-111111', aidlc });
    expect(toasts).toEqual([]);
    expect(kept).toMatchObject([{ kind: 'aidlc', sessionId: 'aaaa1111', title: 'Rappel : AI-DLC, phase « inception » terminée' }]);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ kind: 'aidlc', sessionId: 'aaaa1111', url: 'http://localhost:8881/?sel=aaaa1111', ticket: 'HD-111111', aidlc });
  });
  test('module éteint (liste vide) : rien ne part ; l’échec d’une commande se note sans rien relancer', () => {
    const off = watch([]); off.w.notify('done', { sessionId: 'aaaa1111', pid: 101 }, 'fini', '');
    expect(off.sent).toEqual([]); expect(off.kept).toHaveLength(1);
    const on = watch([{ command: CMD }]); on.w.note('event', 'Commande d’événement « Téléphone » en échec', 'exit 1');
    expect(on.sent).toEqual([]); expect(on.kept).toMatchObject([{ kind: 'event', sessionId: null, text: 'exit 1' }]);
  });
});

describe('vrai lancement (sans shell)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sd-events-run-'));
  afterAll(() => { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });
  const script = join(dir, 'recoit.mjs'), out = join(dir, 'recu.json');
  writeFileSync(script, `import { writeFileSync } from 'node:fs';
let s = ''; for await (const c of process.stdin) s += c;
const e = JSON.parse(s);
if (e.text === 'rate') { console.error('service injoignable'); process.exit(3); }
writeFileSync(process.argv[2], JSON.stringify({ stdin: e, kind: process.env.SD_EVENT_KIND, text: process.env.SD_EVENT_TEXT, args: process.argv.slice(3) }));
`);
  test('le script lit l’événement sur son entrée et dans son environnement ; un texte hostile reste du texte', async () => {
    const failed: string[] = [];
    const c = new EventCommands((l, w) => failed.push(`${l}: ${w}`));
    const entries = parseEvents([{ label: 'Essai', command: [process.execPath, script, out] }]);
    const hostile = 'a & echo b | "c" %PATH% $(d)';
    await Promise.all(c.emit(entries, ev({ text: hostile })));
    expect(failed).toEqual([]);
    expect(JSON.parse(readFileSync(out, 'utf8'))).toEqual({ stdin: ev({ text: hostile }), kind: 'waiting', text: hostile, args: [] });
    await Promise.all(c.emit(entries, ev({ text: 'rate' })));
    expect(failed).toEqual(['Essai: exit 3 — service injoignable']);
    await Promise.all(c.emit(parseEvents([{ label: 'Absent', command: [join(dir, 'pas-la.exe')] }]), ev()));
    expect(failed[1]).toMatch(/^Absent: /);
  });
});
