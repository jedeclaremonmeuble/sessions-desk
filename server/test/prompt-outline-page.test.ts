// Page : le sommaire des prompts de la colonne « Contexte » (promptOutline), le repère du tour affiché dans le fil
// (outlineAt), le compte de la section « En attente » (waitCount) et l'onglet affiché de la colonne (ctxTabPick). Fonctions pures, découpées dans page/app.js.
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
const cut = (name: string): string => { const m = new RegExp(`\\nfunction ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js); if (!m) throw new Error(`${name} introuvable dans la page`); return m[0]; };
type Line = { i: number; at: number | null; kind: string; text: string };
const page = new Function(`${cut('promptOutline')}${cut('outlineAt')}${cut('waitCount')}${cut('ctxTabPick')}; return { promptOutline, outlineAt, waitCount, ctxTabPick };`)() as {
  ctxTabPick: (avail: string[], cur: string | null, saved: string | null, fresh: boolean, todo: number) => string | null;
  waitCount: (w: Record<string, unknown>) => number;
  promptOutline: (items: unknown[], origin: (m: any) => any) => Line[];
  outlineAt: (tops: number[], y: number) => number;
};
// Provenance simplifiée : le champ `c` du message de test tient lieu de classe.
const origin = (m: any) => ({ cls: m.c ?? '', who: m.w, text: m.x });

describe('promptOutline', () => {
  test('ne garde que ce que quelqu’un a écrit à la session, avec son rang dans la conversation', () => {
    const items = [
      { r: 'user', t: 'premier prompt', at: 10 },
      { r: 'assistant', t: 'réponse' },
      { r: 'tool', t: 'Bash', n: 'Bash' },
      { r: 'user', t: '<task-notification>…</task-notification>', c: 'task' },
      { r: 'user', t: 'consigne de lancement', c: 'auto' },
      { r: 'user', t: 'brut', c: 'paste', x: 'texte collé', at: 20 },
      { r: 'user', t: 'brut', c: 'relay', w: '💬 Teams · Camille Martin', at: 30 },
      { r: 'user', t: 'brut', c: 'ses', w: '📨 Session « Tests »', x: 'où en es-tu ?', at: 40 },
      { r: 'user', t: 'git status', n: '!', c: 'shell', x: '! git status', at: 50 },
      { r: 'shell', t: 'sortie' },
    ];
    expect(page.promptOutline(items, origin)).toEqual([
      { i: 0, at: 10, kind: 'you', text: 'premier prompt' },
      { i: 5, at: 20, kind: 'paste', text: 'texte collé' },
      { i: 6, at: 30, kind: 'relay', text: '💬 Teams · Camille Martin' },
      { i: 7, at: 40, kind: 'ses', text: '📨 Session « Tests » : où en es-tu ?' },
      { i: 8, at: 50, kind: 'shell', text: '! git status' },
    ]);
  });
  test('une ligne : espaces et retours à la ligne réduits, coupée à 160 caractères', () => {
    const [a, b] = page.promptOutline([{ r: 'user', t: '  oui,\n\n  code   le lot ' }, { r: 'user', t: 'x'.repeat(200) }], origin);
    expect(a!.text).toBe('oui, code le lot');
    expect(a!.at).toBeNull();
    expect(b!.text).toBe('x'.repeat(160) + '…');
  });
  test('rien pour un message vide ou une liste absente', () => {
    expect(page.promptOutline([{ r: 'user', t: '   ' }, { r: 'user', t: null }], origin)).toEqual([]);
    expect(page.promptOutline(undefined as never, origin)).toEqual([]);
  });
});

describe('outlineAt', () => {
  test('le dernier message commencé au-dessus du repère', () => {
    expect(page.outlineAt([0, 100, 400], 250)).toBe(1);
    expect(page.outlineAt([0, 100, 400], 400)).toBe(2);
    expect(page.outlineAt([0, 100, 400], 9999)).toBe(2);
  });
  test('avant le premier message, ou sans message : aucun', () => {
    expect(page.outlineAt([50, 100], 20)).toBe(-1);
    expect(page.outlineAt([], 20)).toBe(-1);
  });
});

describe('waitCount', () => {
  test('compte ce qui est encore attendu', () => {
    expect(page.waitCount({
      queued: [{ text: 'a' }, { text: 'b' }], sched: [{ at: 1 }], inbound: { from: 'Camille Martin' },
      waits: [{ status: 'open' }, { status: 'replied' }, { status: 'open' }], vals: { expected: 2, settled: 5 },
    })).toBe(8);
  });
  test('une réponse arrivée ou une validation tranchée ne compte plus ; rien du tout : zéro', () => {
    expect(page.waitCount({ waits: [{ status: 'replied' }], vals: { expected: 0, settled: 3 } })).toBe(0);
    expect(page.waitCount({ queued: null, sched: undefined, inbound: null, waits: null, vals: null })).toBe(0);
    expect(page.waitCount({})).toBe(0);
  });
});

describe('ctxTabPick', () => {
  const all = ['todo', 'session', 'files', 'prompts'];
  test('une session qu’on ouvre avec quelque chose à traiter s’ouvre sur « À traiter »', () => {
    expect(page.ctxTabPick(all, 'files', 'files', true, 2)).toBe('todo');
  });
  test('sans rien à traiter, elle s’ouvre sur le dernier onglet choisi à la main', () => {
    expect(page.ctxTabPick(all, 'todo', 'files', true, 0)).toBe('files');
    expect(page.ctxTabPick(all, null, null, true, 0)).toBe('todo');
  });
  test('ensuite l’onglet ne change plus tout seul, même si quelque chose arrive', () => {
    expect(page.ctxTabPick(all, 'files', 'session', false, 3)).toBe('files');
  });
  test('un onglet qui n’a plus rien à montrer cède la place', () => {
    expect(page.ctxTabPick(['session', 'prompts'], 'todo', 'prompts', false, 0)).toBe('prompts');
    expect(page.ctxTabPick(['session', 'prompts'], 'todo', 'files', false, 0)).toBe('session');
    expect(page.ctxTabPick(['session', 'prompts'], null, 'todo', true, 4)).toBe('session');
  });
  test('aucun onglet : rien', () => {
    expect(page.ctxTabPick([], 'todo', 'todo', true, 1)).toBeNull();
  });
});
