// Page : le sommaire des prompts de la colonne « Contexte » (promptOutline) et le repère du tour affiché dans le fil
// (outlineAt). Fonctions pures, découpées dans page/app.js.
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const js = readFileSync(join(import.meta.dirname, '..', '..', 'page', 'app.js'), 'utf8').replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
const cut = (name: string): string => { const m = new RegExp(`\\nfunction ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js); if (!m) throw new Error(`${name} introuvable dans la page`); return m[0]; };
type Line = { i: number; at: number | null; kind: string; text: string };
const page = new Function(`${cut('promptOutline')}${cut('outlineAt')}; return { promptOutline, outlineAt };`)() as {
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
    ];
    expect(page.promptOutline(items, origin)).toEqual([
      { i: 0, at: 10, kind: 'you', text: 'premier prompt' },
      { i: 5, at: 20, kind: 'paste', text: 'texte collé' },
      { i: 6, at: 30, kind: 'relay', text: '💬 Teams · Camille Martin' },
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
