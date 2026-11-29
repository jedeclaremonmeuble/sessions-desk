// Page : poste distant affiché dans l'en-tête et le titre de fenêtre (remoteHost, appTitle) — en PWA il n'y a pas
// de barre d'adresse pour dire sur quel poste on est. Fonctions extraites de app.js et exécutées seules.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { PAGE_DIR } from './helpers.ts';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
function cut(name: string, sig: string): string {
  const m = new RegExp(`\\nfunction ${name}\\(${sig}\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js);
  if (!m) throw new Error(`${name} introuvable dans la page`);
  return m[0];
}
const src = cut('remoteHost', 'hostname') + cut('appTitle', 'text, hostname');
const remoteHost = new Function(`${src}; return remoteHost;`)() as (h: string) => string;
const appTitle = new Function(`${src}; return appTitle;`)() as (t: string, h: string) => string;

describe('remoteHost', () => {
  test('rien en local', () => {
    for (const h of ['localhost', '127.0.0.1', '[::1]']) expect(remoteHost(h)).toBe('');
  });
  test('le nom complet du poste à distance', () => {
    expect(remoteHost('poste-a.exemple.ts.net')).toBe('poste-a.exemple.ts.net');
  });
});

describe('appTitle', () => {
  test('en local, le titre tel quel', () => {
    expect(appTitle('HD-111111 — Sessions Claude Code', 'localhost')).toBe('HD-111111 — Sessions Claude Code');
  });
  test('à distance, le nom court du poste en tête (le titre d’une PWA est coupé à la fin)', () => {
    expect(appTitle('HD-111111 — Sessions Claude Code', 'poste-a.exemple.ts.net')).toBe('poste-a — HD-111111 — Sessions Claude Code');
  });
});
