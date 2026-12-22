// La page entière doit se compiler. Les autres tests de la page n'en extraient que des fonctions : une erreur de syntaxe
// ailleurs dans app.js passait la CI et donnait une page vide (liste des sessions jamais remplie).
// La page est faite de scripts chargés l'un après l'autre (index.html) : le cœur, le script de chaque module de la page
// (src/page-modules.ts) — ou son remplaçant vide quand le module est éteint — et le démarrage. Ils partagent la même
// portée : un nom déclaré deux fois la casse.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';
import { describe, expect, test } from 'vitest';
import { pageFile } from '../src/http.ts';
import { PAGE_MODULES, PAGE_SCRIPTS, servedFile } from '../src/page-modules.ts';

const read = (f: string): string => readFileSync(fileURLToPath(new URL('../../page/' + f, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
const FILES = [...PAGE_SCRIPTS, ...PAGE_MODULES.map((m) => m.off)];

/** Noms déclarés au premier niveau d'un script (fonctions, const, let, var). */
function topNames(js: string): Set<string> {
  const out = new Set<string>();
  for (const l of js.split('\n')) {
    let m = /^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/.exec(l); if (m) { out.add(m[1]!); continue; }
    m = /^(?:const|let|var)\s+(.*)$/.exec(l); if (!m) continue;
    for (const x of m[1]!.matchAll(/(?:^|,\s*)([A-Za-z_$][\w$]*)\s*=/g)) out.add(x[1]!);
  }
  return out;
}
/** Le code hors lignes de commentaire, pour chercher les noms qu'il cite. */
const code = (js: string): string => js.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
const cites = (js: string, name: string): boolean => new RegExp('(?<![\\w$.])' + name.replace(/\$/g, '\\$') + '(?![\\w$])').test(js);

/** Toutes les façons d'allumer ou d'éteindre les modules de la page : pour chacune, les scripts que le navigateur reçoit. */
const COMBOS: string[][] = PAGE_MODULES.reduce<string[][]>((acc, m) => acc.flatMap((c) => [[...c, m.script], [...c, m.off]]), [[]]);
/** Noms relevés dans le script d'un module que le reste de la page emploie sans parler de lui. Homonymes, pas des
 *  appels : « of » (« for (const x of …) », relevé dans une ligne `const a = …, of = …`), « ais » (« français »). */
const HOMONYMS: Record<string, string[]> = { launcher: ['of', 'ais'] };

describe('scripts de la page', () => {
  test.each(FILES)('page/%s se compile', (f) => {
    expect(() => new Script(read(f), { filename: 'page/' + f })).not.toThrow();
  });
  test('index.html les charge dans l’ordre : cœur, modules de la table, démarrage — et aucun autre', () => {
    const html = read('index.html');
    const loaded = [...html.matchAll(/<script src="\/([^"]+)"><\/script>/g)].map((m) => m[1]);
    expect(loaded).toEqual([...PAGE_SCRIPTS]);
  });
  test('la table : un script et un remplaçant par module, tous distincts', () => {
    const names = PAGE_MODULES.flatMap((m) => [m.script, m.off]);
    expect(new Set(names).size).toBe(names.length);
    expect(new Set(PAGE_MODULES.map((m) => m.name)).size).toBe(PAGE_MODULES.length);
    for (const n of names) expect(n, n).toMatch(/^[a-z][a-z0-9-]*\.js$/);
    expect(PAGE_SCRIPTS[0]).toBe('app.js');
    expect(PAGE_SCRIPTS[PAGE_SCRIPTS.length - 1]).toBe('start.js');
  });
  test('assemblés, chaque module allumé ou éteint : aucun nom déclaré deux fois', () => {
    for (const mods of COMBOS) {
      const files = ['app.js', ...mods, 'start.js'];
      expect(() => new Script(files.map(read).join('\n'), { filename: files.join('+') }), files.join('+')).not.toThrow();
    }
  }, 120000);   // chaque module double le nombre d'assemblages : le délai par défaut ne suffit plus quand la suite entière tourne
  test.each(PAGE_MODULES.map((m) => [m.name, m] as const))('le serveur ne sert le code du module « %s » que s’il est allumé', (_n, m) => {
    const others = Object.fromEntries(PAGE_MODULES.filter((x) => x !== m).map((x) => [x.name, null]));
    expect(m.on({ ...others, [m.name]: { enabled: true } })).toBe(true);
    for (const off of [null, undefined, false]) expect(m.on({ ...others, [m.name]: off }), String(off)).toBe(false);
    expect(m.on({})).toBe(false);
    expect(servedFile(m.script, { [m.name]: {} })).toBe(m.script);
    expect(servedFile(m.script, {})).toBe(m.off);
    // Le lanceur d'un autre poste (modules.launcher.host) : sa page est servie ici aussi.
    // Les automates d'un autre poste se lisent d'ici : son script est servi dès que le poste a des pairs.
    if (m.name === 'automations') { expect(servedFile(m.script, { automations: [], peers: true })).toBe(m.script); expect(servedFile(m.script, { automations: [], peers: false })).toBe(m.off); expect(servedFile(m.script, { automations: [{}] })).toBe(m.script); }
    // Les tâches sans terminal d'un autre poste se lancent et se suivent d'ici, module éteint ici compris.
    if (m.name === 'headless') { expect(servedFile(m.script, { headless: null, peers: true })).toBe(m.script); expect(servedFile(m.script, { headless: null, peers: false })).toBe(m.off); expect(pageFile('/' + m.script, { peers: true })).toBe(m.script); }
    if (m.name === 'launcher') { expect(servedFile(m.script, { launcher: null, launcherHost: 'fixe' })).toBe(m.script); expect(servedFile(m.script, { launcher: null, launcherHost: null })).toBe(m.off); }
    expect(pageFile('/' + m.script, { [m.name]: {} })).toBe(m.script);
    expect(pageFile('/' + m.script, { [m.name]: null })).toBe(m.off);
  });
  test('le reste de la page est servi tel quel ; un remplaçant n’a pas d’adresse', () => {
    expect(pageFile('/', {})).toBe('index.html');
    expect(pageFile('/app.js', {})).toBe('app.js');
    expect(pageFile('/start.js', {})).toBe('start.js');
    expect(pageFile('/app.css', {})).toBe('app.css');
    for (const m of PAGE_MODULES) expect(pageFile('/' + m.off, { [m.name]: {} })).toBe('');
    for (const p of ['/absent.js', '/toString', '/__proto__', '']) expect(pageFile(p, {}), p).toBe('');
  });
  test.each(PAGE_MODULES.map((m) => [m.name, m] as const))('le remplaçant de « %s » définit tout ce que le reste de la page appelle du module, et rien d’autre', (_n, m) => {
    // Le reste de la page : le cœur, le démarrage et les scripts des autres modules (un module peut être allumé sans l'autre).
    const rest = code(PAGE_SCRIPTS.filter((f) => f !== m.script).map(read).join('\n'));
    const plug = topNames(read(m.script)), off = topNames(read(m.off));
    const homonyms = new Set(HOMONYMS[m.name] ?? []);
    const needed = [...plug].filter((n) => !homonyms.has(n) && cites(rest, n)).sort();
    expect(needed.filter((n) => !off.has(n)), 'appelés par le reste de la page, absents de ' + m.off).toEqual([]);
    expect([...off].filter((n) => !plug.has(n)).sort(), 'dans ' + m.off + ' sans être dans ' + m.script).toEqual([]);
    expect([...off].filter((n) => !needed.includes(n)).sort(), 'dans ' + m.off + ' sans que le reste de la page les appelle').toEqual([]);
  });
});
