// Page : un menu du terminal SANS options numérotées (/mcp, /permissions…) reconnu à son pied, pour le piloter au pavé
// de touches. parseKeyMenu est extraite de app.js et exécutée seule, sur des écrans relevés dans Claude Code 2.1.330.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { PAGE_DIR } from './helpers.ts';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');   // poste en autocrlf : fins de ligne CRLF
const m = /\nfunction parseKeyMenu\(text\) \{[\s\S]*?\n\}\n/.exec(js);
if (!m) throw new Error('parseKeyMenu introuvable dans la page');
const parseKeyMenu = new Function(`${m[0]}; return parseKeyMenu;`)() as (text: string) => { body: string; foot: string } | null;

const b = /\nfunction parseBlindMenu\(text\) \{[\s\S]*?\n\}\n/.exec(js);
if (!b) throw new Error('parseBlindMenu introuvable dans la page');
const parseBlindMenu = new Function(`${b[0]}; return parseBlindMenu;`)() as (text: string) => { body: string; foot: string; blind: boolean };

const BAR = '─'.repeat(60), TOP = '▔'.repeat(60);
const BEFORE = ['❯ bonjour', '', '● OK', '', '✻ Brewed for 6s · done 8:16'];
const MCP = [...BEFORE, TOP, '  MCP servers', '  3 servers', '', '    Local MCPs (C:\\Users\\someone\\.claude.json)', '  ❯ ✔ notes                                       12 tools',
  '    ⚠ billing                                     needs sign-in', '', '  Learn more: https://example.com/docs/mcp', '', '  ↑/↓ to navigate · Enter to view · Esc to close'].join('\n');
const SERVER = [...BEFORE, TOP, '  notes', '  MCP server', '', '  Status:           ✔ connected', '', '  ❯ View tools', '    Re-authenticate', '    Reconnect', '    Back', '',
  '  ↑/↓ to navigate · Enter to select · Esc to go back'].join('\n');
const PERMS = [...BEFORE, TOP, '  Permissions  Recently blocked   Allow   Ask   Deny   Workspace', '', '  Claude Code won\'t ask before using allowed tools.', '',
  '  ╭──────────────────────────────╮', '  │ ⌕ Search…                    │', '  ╰──────────────────────────────╯', '  ❯ Add a new rule…', '    Bash(cat:*)', '    ↓ 39 more', '',
  '  ↓ to navigate · ←/→ to switch · / to search · Esc to close'].join('\n');
const PROMPT = [...BEFORE, '', BAR, '❯ ', BAR, '  ⏵⏵ accept edits on (shift+tab to cycle) · esc to interrupt'].join('\n');

const ms = /\nfunction menuSig\(m\) \{[\s\S]*?\n\}\n/.exec(js);
if (!ms) throw new Error('menuSig introuvable dans la page');
const menuSig = new Function(`${ms[0]}; return menuSig;`)() as (m: { body: string; foot: string; blind?: boolean }) => string;

describe('menuSig — un menu dont seul le contenu change reste le même panneau', () => {
  test('corps différent : même signature ; pied, forme ou corps vide : une autre', () => {
    const foot = 'Enter to confirm · Esc to cancel';
    expect(menuSig({ body: 'bloqué dans 1:14', foot })).toBe(menuSig({ body: 'bloqué dans 1:13', foot }));
    expect(menuSig({ body: 'a', foot })).not.toBe(menuSig({ body: 'a', foot: 'Esc to close' }));
    expect(menuSig({ body: 'a', foot: '' })).not.toBe(menuSig({ body: 'a', foot: '', blind: true }));
    expect(menuSig({ body: '', foot })).not.toBe(menuSig({ body: 'a', foot }));
  });
});

describe('parseKeyMenu', () => {
  test('/mcp : le menu depuis son trait d\'ouverture, le pied comme repère', () => {
    const r = parseKeyMenu(MCP)!;
    expect(r.foot).toBe('↑/↓ to navigate · Enter to view · Esc to close');
    expect(r.body.split('\n')[0]).toBe('  MCP servers');
    expect(r.body).toContain('❯ ✔ notes'); expect(r.body).not.toContain('Brewed'); expect(r.body).not.toContain('Esc to close');
    expect(MCP).toContain(r.foot);                      // le serveur le cherche tel quel à l'écran
  });
  test('sous-écran d\'un serveur : pied « Esc to go back »', () => {
    const r = parseKeyMenu(SERVER)!;
    expect(r.foot).toBe('↑/↓ to navigate · Enter to select · Esc to go back'); expect(r.body).toContain('❯ View tools');
  });
  test('/permissions : onglets et cadre de recherche rendus tels quels', () => {
    const r = parseKeyMenu(PERMS)!;
    expect(r.foot).toMatch(/\/ to search · Esc to close$/);
    expect(r.body.split('\n')[0]).toBe('  Permissions  Recently blocked   Allow   Ask   Deny   Workspace');
    expect(r.body).toContain('│ ⌕ Search…'); expect(r.body.split('\n').at(-1)).toBe('    ↓ 39 more');
  });
  test('invite ordinaire, écran vide, session au travail : pas un menu', () => {
    expect(parseKeyMenu(PROMPT)).toBeNull(); expect(parseKeyMenu('')).toBeNull();
    expect(parseKeyMenu([...BEFORE, '✽ Orbiting… (2s · esc to interrupt)', BAR, '❯ ', BAR].join('\n'))).toBeNull();
  });
  test('pied trop haut dans l\'écran (texte de conversation qui le cite) : ignoré', () => {
    expect(parseKeyMenu(['  ↑/↓ to navigate · Enter to view · Esc to close', ...Array.from({ length: 20 }, () => 'ligne'), BAR, '❯ ', BAR].join('\n'))).toBeNull();
  });
});

// /status dans une fenêtre de 29 lignes : la liste des diagnostics pousse le pied hors de l'écran (relevé en 2.1.330).
const STATUS = ['✻ Cogitated for 11s · done 18:45', BAR, '  Settings  Status   Config   Usage   Stats', '', '  Version:           2.1.330', '  Session name:      Essai',
  '  cwd:               C:\\Projets\\essai', '', '  Model:             sonnet', '', '  System diagnostics',
  ...Array.from({ length: 18 }, (_, i) => `  ⚠ /skill-${i + 1} frontmatter: did not parse as YAML (YAML Parse error: Unexpected token)`)].join('\n');

describe('parseBlindMenu', () => {
  test('/status au pied coupé : pas un menu reconnu, mais la fin de l\'écran depuis le dernier trait', () => {
    expect(parseKeyMenu(STATUS)).toBeNull();
    const r = parseBlindMenu(STATUS);
    expect(r.blind).toBe(true); expect(r.foot).toBe('');   // rien à revérifier à l'écran
    expect(r.body.split('\n')[0]).toBe('  Settings  Status   Config   Usage   Stats');
    expect(r.body).not.toContain('Cogitated'); expect(r.body.split('\n').at(-1)).toContain('/skill-18');
  });
  test('écran sans trait : les 60 dernières lignes au plus, sans lignes vides autour', () => {
    const r = parseBlindMenu(['', ...Array.from({ length: 80 }, (_, i) => 'ligne ' + (i + 1)), '', ''].join('\n'));
    expect(r.body.split('\n')).toHaveLength(58); expect(r.body.split('\n')[0]).toBe('ligne 23'); expect(r.body.split('\n').at(-1)).toBe('ligne 80');
  });
});
