// ÉDITEUR MONACO EMBARQUÉ (page/vendor/monaco) — recopie, depuis le paquet npm décompressé, ce que l'éditeur de la
// configuration du poste charge : le cœur, le mode JSON, leurs deux workers et les libellés français. Le reste du
// paquet (80 langages, workers CSS, HTML et TypeScript : 12 Mo) n'est pas copié.
//
//   npm pack monaco-editor@<version>     puis décompresser l'archive (tar -xzf)
//   node server/scripts/vendor-monaco.mjs <dossier « package » décompressé>
//
// Les fichiers du paquet portent une empreinte dans leur nom, qui change à chaque version : la liste est donc
// calculée, pas écrite. On part de vs/editor/editor.main et on suit les dépendances déclarées (`define(id, [deps])`).
// Deux choses ne s'y lisent pas : le mode JSON, chargé à la demande par sa contribution, et les workers, désignés par
// `toUrl("./assets/…")`. Le dossier de destination est vidé d'abord : une montée de version ne laisse rien derrière.
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const pkg = resolve(process.argv[2] ?? '');
const src = join(pkg, 'min', 'vs');
if (!process.argv[2] || !existsSync(join(src, 'loader.js'))) { console.error('usage : node server/scripts/vendor-monaco.mjs <dossier du paquet monaco-editor décompressé>'); process.exit(2); }
const dst = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'page', 'vendor', 'monaco');

/** Workers gardés : celui de l'éditeur et celui du JSON. */
const WORKER = /^(editor|json)\.worker-|^editorWebWorkerMain-/;
const read = (id) => readFileSync(join(src, id + '.js'), 'utf8');
/** Dépendance écrite dans le module `from` → identifiant relatif à vs/ (« editor/editor.main »), ou null. */
function resolveDep(from, dep) {
  const d = dep.replace(/!$/, '');
  if (d === 'require' || d === 'exports' || d === 'module') return null;
  if (d.startsWith('vs/')) return d.slice(3);
  return d.startsWith('.') ? posix.join(posix.dirname(from), d) : null;
}
const deps = (id) => { const m = /define\(\s*"[^"]+"\s*,\s*\[([^\]]*)\]/.exec(read(id)); return m ? [...m[1].matchAll(/"([^"]+)"/g)].map((x) => resolveDep(id, x[1])).filter(Boolean) : []; };

const mods = new Set(); const assets = new Set();
function walk(id) {
  if (mods.has(id)) return;
  mods.add(id);
  for (const a of read(id).matchAll(/toUrl\("\.\.?\/assets\/([^"]+)"\)/g)) if (WORKER.test(a[1])) assets.add(a[1]);
  for (const d of deps(id)) walk(d);
}
walk('editor/editor.main');
// Mode JSON : chargé par `require(["./jsonMode-…"])` depuis la contribution que désigne vs/language/json.
for (const c of deps('language/json/monaco.contribution')) for (const m of read(c).matchAll(/\(\["(\.\/[^"]+)"\]/g)) walk(resolveDep(c, m[1]));

const files = ['loader.js', 'editor/editor.main.css', 'nls/lang/fr.js', ...[...mods].map((m) => m + '.js'), ...[...assets].map((a) => 'assets/' + a)];
rmSync(dst, { recursive: true, force: true });
let bytes = 0;
for (const f of files) {
  const to = join(dst, 'vs', f);
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(join(src, f), to); bytes += statSync(to).size;
}
for (const f of ['LICENSE', 'ThirdPartyNotices.txt']) copyFileSync(join(pkg, f), join(dst, f));
const version = JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8')).version;
writeFileSync(join(dst, 'VERSION'), `monaco-editor ${version}\n`);
console.log(`monaco-editor ${version} : ${files.length} fichiers, ${(bytes / 1048576).toFixed(1)} Mo → ${dst}`);
