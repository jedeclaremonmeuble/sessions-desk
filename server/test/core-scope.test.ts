// Cadrage du cœur : un nom propre à un outil du poste (le champ d'une réponse de son outil de tickets, l'adresse d'une
// API, une commande) ne s'écrit que dans le fichier du module qui parle à cet outil. Partout ailleurs le serveur et la
// page lisent un contrat neutre (tickets.ts pour un ticket). Un nom qui apparaît dans un fichier absent de sa liste
// casse ce test : passer par le contrat, ou ajouter le fichier ICI en disant pourquoi.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const dir = (rel: string): string => fileURLToPath(new URL(rel, import.meta.url));
const FILES = [
  ...readdirSync(dir('../src/')).filter((f) => f.endsWith('.ts')).map((f) => 'server/src/' + f),
  ...readdirSync(dir('../../page/')).filter((f) => f.endsWith('.js')).map((f) => 'page/' + f),
];
const read = (f: string): string => readFileSync(dir('../../' + f), 'utf8');

/** Pour chaque nom d'outil, les seuls fichiers qui peuvent le porter. */
const TOOL_NAMES: { name: string; re: RegExp; only: string[] }[] = [
  // Champs de la réponse d'un outil de tickets : plus aucun fichier. La commande de lecture rend le contrat de tickets.ts.
  { name: 'internalRequest', re: /internalRequest/, only: [] },
  { name: 'teamsWebUrl', re: /teamsWebUrl/, only: [] },
  // Le tube de l'extension du navigateur : la sonde « chrome » du module « connections » (probes.ts).
  { name: 'claude-mcp-browser-bridge', re: /claude-mcp-browser-bridge/, only: ['server/src/probe-chrome.ts'] },
  // L'API de la messagerie : le veilleur du module « teams ».
  { name: 'graph.microsoft', re: /graph\.microsoft/, only: ['server/src/teams-watcher.ts'] },
  // L'API de Notion : le veilleur du module « notion ».
  { name: 'api.notion.com', re: /api\.notion\.com/, only: ['server/src/notion-watcher.ts'] },
  // Le résumé des attentes du veilleur : le veilleur l'écrit, la source d'attentes du module le lit pour le cœur (waits.ts).
  { name: '_summary.json', re: /_summary\.json/, only: ['server/src/teams-waits.ts', 'server/src/teams-watcher.ts'] },
  // La commande des exécutions de workflows : le module « workflows », et la ligne de la page qui la donne à copier.
  // pr-feedback.ts : le journal du job en échec d'un check de PR, lu à la demande — la PR elle-même est déjà lue par
  // `gh` dans le cœur (gitpr.ts), et un check d'un autre outil y reste listé sans journal.
  { name: 'gh run', re: /\bgh run\b/, only: ['server/src/workflows.ts', 'server/src/pr-feedback.ts', 'page/app.js'] },
];

describe('noms d\'outil hors du cœur', () => {
  test('les fichiers du serveur et de la page sont bien lus', () => {
    expect(FILES).toContain('server/src/tickets.ts');
    expect(FILES).toContain('page/app.js');
  });

  test.each(TOOL_NAMES)('« $name » ne s\'écrit que dans les fichiers de son module', ({ re, only }) => {
    const found = FILES.filter((f) => re.test(read(f)));
    expect(found.filter((f) => !only.includes(f))).toEqual([]);
    // Une exception qui ne sert plus se retire : la liste reste ce que le code fait.
    expect(only.filter((f) => !found.includes(f))).toEqual([]);
  });

  // Le cœur ne connaît d'un module que son contrat : seul celui qui assemble le serveur importe ses fichiers.
  test('les fichiers du module « teams » ne sont importés que par http.ts, par ses deux portes', () => {
    const TEAMS = /from '\.\/teams-(?:watcher|call-waits|kick|waits|http)\.ts'/;
    const own = ['server/src/teams-watcher.ts', 'server/src/teams-call-waits.ts', 'server/src/teams-kick.ts', 'server/src/teams-waits.ts', 'server/src/teams-http.ts'];
    expect(FILES.filter((f) => !own.includes(f) && TEAMS.test(read(f)))).toEqual(['server/src/http.ts']);
    // Et http.ts n'en connaît que les deux portes : la source d'attentes et les routes du module.
    expect([...read('server/src/http.ts').matchAll(/from '\.\/(teams-[a-z-]+)\.ts'/g)].map((m) => m[1]).sort()).toEqual(['teams-http', 'teams-waits']);
  });
  test('les fichiers du module « notion » ne sont importés que par http.ts, par sa porte', () => {
    const NOTION = /from '\.\/notion-(?:watcher|http)\.ts'/;
    const own = ['server/src/notion-watcher.ts', 'server/src/notion-http.ts'];
    expect(FILES.filter((f) => !own.includes(f) && NOTION.test(read(f)))).toEqual(['server/src/http.ts']);
    expect([...read('server/src/http.ts').matchAll(/from '\.\/(notion-[a-z]+)\.ts'/g)].map((m) => m[1])).toEqual(['notion-http']);
  });
});
