// La page entière doit se compiler. Les autres tests de la page n'en extraient que des fonctions : une erreur de syntaxe
// ailleurs dans app.js passait la CI et donnait une page vide (liste des sessions jamais remplie).
// La page est faite de scripts chargés l'un après l'autre (index.html) : le cœur, le module lanceur — ou son remplaçant
// vide quand le module est éteint — et le démarrage. Ils partagent la même portée : un nom déclaré deux fois la casse.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';
import { describe, expect, test } from 'vitest';
import { pageFile } from '../src/http.ts';

const read = (f: string): string => readFileSync(fileURLToPath(new URL('../../page/' + f, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
const FILES = ['app.js', 'launcher.js', 'launcher-off.js', 'start.js'];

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

describe('scripts de la page', () => {
  test.each(FILES)('page/%s se compile', (f) => {
    expect(() => new Script(read(f), { filename: 'page/' + f })).not.toThrow();
  });
  test('index.html les charge dans l’ordre : cœur, module lanceur, démarrage', () => {
    const html = read('index.html');
    const at = (s: string): number => html.indexOf('<script src="/' + s + '"></script>');
    expect(at('app.js')).toBeGreaterThan(0);
    expect(at('launcher.js')).toBeGreaterThan(at('app.js'));
    expect(at('start.js')).toBeGreaterThan(at('launcher.js'));
  });
  test('assemblés, lanceur allumé ou éteint : aucun nom déclaré deux fois', () => {
    for (const mod of ['launcher.js', 'launcher-off.js']) {
      const files = ['app.js', mod, 'start.js'];
      expect(() => new Script(files.map(read).join('\n'), { filename: files.join('+') }), mod).not.toThrow();
    }
  });
  test('le serveur ne sert le code du lanceur que si le module est allumé', () => {
    expect(pageFile('/launcher.js', { launcher: { root: 'C:\\lanceur' } })).toBe('launcher.js');
    expect(pageFile('/launcher.js', { launcher: null })).toBe('launcher-off.js');
    expect(pageFile('/app.js', { launcher: null })).toBe('app.js');
    expect(pageFile('/start.js', { launcher: null })).toBe('start.js');
  });
  test('le remplaçant définit tout ce que le cœur appelle du lanceur, et rien d’autre', () => {
    const core = code(read('app.js') + '\n' + read('start.js'));
    const plug = topNames(read('launcher.js')), off = topNames(read('launcher-off.js'));
    // Noms relevés dans launcher.js que le cœur emploie sans parler du lanceur : « of » (« for (const x of …) », relevé
    // dans une ligne `const a = …, of = …`), « ais » (« français »). Homonymes, pas des appels.
    const homonyms = new Set(['of', 'ais']);
    const needed = [...plug].filter((n) => !homonyms.has(n) && cites(core, n)).sort();
    expect(needed.filter((n) => !off.has(n)), 'appelés par le cœur, absents de launcher-off.js').toEqual([]);
    expect([...off].filter((n) => !plug.has(n)).sort(), 'dans launcher-off.js sans être dans launcher.js').toEqual([]);
    expect([...off].filter((n) => !needed.includes(n)).sort(), 'dans launcher-off.js sans que le cœur les appelle').toEqual([]);
  });
});
