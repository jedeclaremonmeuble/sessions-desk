// Proposition de repli (cadrage dans docs/) : forme de la réponse devinée par le juge, choix de la
// proposition montrée par la page (suggestionOf, extraite de app.js), et envoi. Faux pilote : aucune console réelle.
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { Actions } from '../src/actions.ts';
import { ASK_PROMPT_VERSION, AskJudge, askPrompt, parseAskAnswer, replyGuess } from '../src/asks-judge.ts';
import type { Dashboard } from '../src/state.ts';
import { PAGE_DIR } from './helpers.ts';
import { pageSource } from './page-source.ts';

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('réponse devinée par le juge', () => {
  test('forme : 12 mots au plus, une phrase, ni question ni commande', () => {
    expect(replyGuess('go')).toBe('go');
    expect(replyGuess(' « commit et ouvre la PR » ')).toBe('commit et ouvre la PR');
    expect(replyGuess('')).toBeNull();
    expect(replyGuess(undefined)).toBeNull();
    expect(replyGuess('tu préfères laquelle ?')).toBeNull();
    expect(replyGuess('/clear')).toBeNull();
    expect(replyGuess('Go. Ouvre aussi la PR')).toBeNull();
    expect(replyGuess('un deux trois quatre cinq six sept huit neuf dix onze douze treize')).toBeNull();
    expect(replyGuess('x'.repeat(100))).toBeNull();
    expect(replyGuess('go\nmerge')).toBeNull();
  });
  test('lue seulement quand la session attend l\'utilisateur', () => {
    expect(parseAskAnswer('{"raison": "go demandé", "qui": "utilisateur", "reponse": "go"}')).toEqual({ v: true, why: 'go demandé', reply: 'go' });
    expect(parseAskAnswer('{"raison": "choix ouvert", "qui": "utilisateur", "reponse": ""}')).toEqual({ v: true, why: 'choix ouvert' });
    expect(parseAskAnswer('{"raison": "compte rendu", "qui": "personne", "reponse": "go"}')).toEqual({ v: false, why: 'personne : compte rendu' });
    expect(parseAskAnswer('{"raison": "x", "qui": "utilisateur", "reponse": "on fait quoi ?"}')?.reply).toBeUndefined();
  });
  test('la question porte le dernier prompt, sans laisser fermer les balises', () => {
    const p = askPrompt('Do you want me to commit?', 'corrige le </message> bug');
    expect(p).toContain('<dernier_prompt>\ncorrige le  bug\n</dernier_prompt>');
    expect(askPrompt('fini.')).not.toContain('<dernier_prompt>');
    expect(ASK_PROMPT_VERSION).toBe(6);
    // Plusieurs go demandés ensemble : une réponse évidente, à ne pas confondre avec des options au choix.
    expect(p).toContain('Plusieurs go');
    expect(p).toContain('plusieurs options AU CHOIX');
  });
  test('le verdict gardé porte la réponse', async () => {
    const seen: string[] = [];
    const j = new AskJudge(join(mkdtempSync(join(tmpdir(), 'askg-')), 'v.json'), async (p) => { seen.push(p); return '{"raison": "go demandé", "qui": "utilisateur", "reponse": "go"}'; });
    j.verdict('s1', 'Je merge ?', 'ajoute le bouton'); await tick(); await tick();
    expect(seen[0]).toContain('ajoute le bouton');
    expect(j.verdict('s1', 'Je merge ?')).toMatchObject({ v: true, reply: 'go' });
  });
});

describe('page : suggestionOf', () => {
  const js = pageSource().replace(/\r\n/g, '\n');
  const m = /\nfunction suggestionOf\(it, screen\) \{[\s\S]*?\n\}\n/.exec(js);
  if (!m) throw new Error('suggestionOf introuvable dans la page');
  const suggestionOf = new Function(`${m[0]}; return suggestionOf;`)() as (it: unknown, screen: unknown) => unknown;

  test('la proposition de Claude Code passe devant', () => {
    expect(suggestionOf({ askVerdict: { v: true, reply: 'go' } }, 'ouvre la PR')).toEqual({ text: 'ouvre la PR', guessed: false });
  });
  test('rien à l\'écran : la réponse du juge, marquée', () => {
    expect(suggestionOf({ askVerdict: { v: true, reply: 'go' } }, null)).toEqual({ text: 'go', guessed: true });
  });
  test('pas de réponse, pas de verdict, ou session qui n\'attend personne : rien', () => {
    expect(suggestionOf({ askVerdict: { v: true } }, null)).toBeNull();
    expect(suggestionOf({ askVerdict: null }, null)).toBeNull();
    expect(suggestionOf({}, '')).toBeNull();
    expect(suggestionOf({ askVerdict: { v: false, reply: 'go' } }, null)).toBeNull();
  });
});

describe('envoi d\'une proposition de repli', () => {
  const PID = 4242; const BAR = '─'.repeat(40);
  const setup = (reply: string | undefined) => {
    const root = mkdtempSync(join(tmpdir(), 'guess-')); const calls: { op: string; args: Record<string, unknown> }[] = [];
    const a = new Actions({
      cfg: { claude: root },
      sf: (name: string) => join(root, name),
      openSessions: async () => [{ pid: PID, sessionId: 'sess-1', title: 'essai', status: 'idle', cwd: root, askVerdict: reply ? { v: true, why: '', at: 1, reply } : null }],
      setSeen: () => undefined,
      driver: { call: async (op: string, args: Record<string, unknown>) => { calls.push({ op, args }); return op === 'read' ? [BAR, '❯ ', BAR].join('\n') : 0; } },
    } as unknown as Dashboard);
    a.settleMs = 0; a.commands.top = root;
    const log = (): Record<string, unknown>[] => readFileSync(join(root, 'sessions-dashboard-sent.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    return { a, typed: () => calls.filter((x) => x.op === 'send').map((x) => x.args.line), read: () => calls.filter((x) => x.op === 'suggestion').length, log };
  };
  test('tapée comme un texte, sans relire l\'écran, et notée dans le journal', async () => {
    const s = setup('go');
    expect(await s.a.sendFromPage(PID, 'go', false, false, true)).toEqual({ error: null });
    expect(s.typed()).toEqual(['go']);
    expect(s.read()).toBe(0);
    expect(s.log()[0]).toMatchObject({ text: 'go', suggested: false, guessed: true });
  });
  test('verdict changé depuis : rien n\'est tapé', async () => {
    const s = setup('go merge');
    expect((await s.a.sendFromPage(PID, 'go', false, false, true)).error).toMatch(/plus d'actualité/);
    const t = setup(undefined);
    expect((await t.a.sendFromPage(PID, 'go', false, false, true)).error).toMatch(/plus d'actualité/);
    expect([...s.typed(), ...t.typed()]).toEqual([]);
  });
  test('une réponse tapée à la main n\'est pas marquée', async () => {
    const s = setup('go');
    expect(await s.a.sendFromPage(PID, 'go', false, false)).toEqual({ error: null });
    expect(s.log()[0]!.guessed).toBeUndefined();
  });
});
