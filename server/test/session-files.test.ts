// Fichiers cités par une session : reconnaissance des noms par la page (fileRef, sessionHints, extraites de app.js et
// exécutées seules) et résolution côté serveur (files.ts : dossiers de la session, scratchpads, garde-fous).
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { editorArgs, editorReady, fileHeaders, fileNameOk, MAX_FILE, openInEditor, parseHints, pathKey, readSessionFile, resolveFile, revealArgs, revealFile, scratchpads, secretPath } from '../src/files.ts';
import { PAGE_DIR } from './helpers.ts';
import { pageSource } from './page-source.ts';

const js = pageSource().replace(/\r\n/g, '\n');
const cut = (name: string): string => { const m = new RegExp(`\\nfunction ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(js); if (!m) throw new Error(`${name} introuvable dans la page`); return m[0]; };
const fileRef = new Function(`${cut('fileRef')}; return fileRef;`)() as (s: unknown) => boolean;
const sessionHints = new Function(`${cut('sessionHints')}; return sessionHints;`)() as (s: unknown) => string[];
const sesRefParts = new Function(`${cut('sesRefParts')}; return sesRefParts;`)() as (s: unknown, known: (id: string) => string | null) => (string | { id: string; t: string })[];
const attachParts =new Function(`${cut('fileRef')}${cut('attachParts')}; return attachParts;`)() as (s: unknown) => (string | { path: string })[];

const SID = '6d193f22-7f51-4a6e-83d9-5af5500202b1', OWN = '0a1b2c3d-0000-4000-8000-000000000001';
const dir = mkdtempSync(join(tmpdir(), 'sd-fichiers-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const put = (p: string, body: Buffer | string = 'x'): string => { mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, body); return p; };

describe('page : un `code` qui peut être un fichier', () => {
  test('nom, chemin relatif ou absolu, avec une extension', () => {
    for (const s of ['simulate_snippet_2311.js', 'plan_steps_2311.js', 'server/src/http.ts', 'docs\\ARCHITECTURE.md', 'C:\\Users\\a\\My Docs\\note.txt', '.github/workflows/tests.yml', 'rapport-é.csv'])
      expect(fileRef(s), s).toBe(true);
  });
  test('pas un fichier : commande, appel, URL, version, flag, phrase', () => {
    for (const s of ['validate', 'npm run test', 'foo.bar()', 'https://example.com/a.js', 'v1.2', '1.2.3', '--fix.js', 'a = b.c', 'x.', '\\\\serveur\\x.txt', 'a b.txt', 'e.g.', '6d193f22-…\\scratchpad\\', '', null])
      expect(fileRef(s), String(s)).toBe(false);
  });
  test('sessions citées par le début de leur identifiant', () => {
    expect(sessionHints('dossier de la session `6d193f22-…\\scratchpad\\`')).toEqual(['6d193f22']);
    expect(sessionHints(`session ${SID} puis ${SID} et 0a1b2c3d`)).toEqual(['6d193f22', '0a1b2c3d']);
    expect(sessionHints('hash 6d193f22aa, mot ABCDEF12, x6d193f22')).toEqual([]);
  });
  test('session citée dans un message : un lien quand la page la liste', () => {
    const known = (id: string): string | null => id === '6d193f22' ? SID : null;
    expect(sesRefParts('C’est la session 6d193f22 — « Titre » (ouverte).', known)).toEqual(['C’est la session ', { id: '6d193f22', t: '6d193f22' }, ' — « Titre » (ouverte).']);
    expect(sesRefParts(`${SID}, puis (6d193f22)`, known)).toEqual([{ id: '6d193f22', t: SID }, ', puis (', { id: '6d193f22', t: '6d193f22' }, ')']);
    // une session que la page ne liste pas, un hash plus long, un autre identifiant qui commence pareil : du texte
    expect(sesRefParts('session 0a1b2c3d, hash 6d193f22aa, x6d193f22', known)).toEqual(['session 0a1b2c3d, hash 6d193f22aa, x6d193f22']);
    expect(sesRefParts('6d193f22-0000-4000-8000-000000000009', known)).toEqual(['6d193f22-0000-4000-8000-000000000009']);
    expect(sesRefParts('', known)).toEqual(['']);
    expect(sesRefParts(null, known)).toEqual(['']);
  });
});

describe('fichier hors des dossiers de la session', () => {
  const cwd = join(dir, 'hors', 'projet'), away = join(dir, 'hors', 'autre-worktree');
  const note = put(join(away, 'docs', 'note.md')), env = put(join(away, '.env')), head = put(join(away, '.git', 'HEAD')); put(join(cwd, 'a.txt'));
  const roots = (...known: string[]) => ({ dirs: [cwd], tempDir: join(dir, 'hors', 'temp'), known: new Set(known.map(pathKey)) });

  test('servi seulement si la session l\'a écrit ou cité par ce chemin absolu', () => {
    expect(resolveFile(note, roots())).toBeNull();
    expect(resolveFile(note, { dirs: [cwd], tempDir: join(dir, 'hors', 'temp') })).toBeNull();
    expect(resolveFile(note, roots(note))).toMatch(/note\.md$/);
    expect(resolveFile(join(away, 'docs', '..', 'docs', 'note.md'), roots(note))).toMatch(/note\.md$/);   // même chemin, normalisé
    expect(resolveFile(join(away, 'docs', 'absent.md'), roots(join(away, 'docs', 'absent.md')))).toBeNull();
  });
  test('un nom relatif reste cherché dans les dossiers de la session', () => {
    expect(resolveFile('docs/note.md', roots(note))).toBeNull();
    expect(resolveFile('a.txt', roots(note))).toMatch(/a\.txt$/);
  });
  test('les refus demeurent : secrets, dépôt git, dossier', () => {
    expect(resolveFile(env, roots(env))).toBeNull();
    expect(resolveFile(head, roots(head))).toBeNull();
    expect(resolveFile(join(away, 'docs'), roots(join(away, 'docs')))).toBeNull();
  });
});

describe('page : pièces jointes citées dans un message envoyé', () => {
  test('texte collé et fichier : le chemin devient un lien, le reste du texte est gardé', () => {
    const t = 'go pour les trois Texte collé (5 lignes) : "C:\\Users\\u\\.claude\\uploads\\2026-11-24\\75abbd84-texte-colle-080020.txt" et Fichier : "C:\\u\\uploads\\j\\a b.csv".';
    expect(attachParts(t)).toEqual([
      'go pour les trois Texte collé (5 lignes) : "', { path: 'C:\\Users\\u\\.claude\\uploads\\2026-11-24\\75abbd84-texte-colle-080020.txt' },
      '" et Fichier : "', { path: 'C:\\u\\uploads\\j\\a b.csv' }, '".']);
    expect(attachParts('Texte collé (1 ligne) : "C:/u/a.txt"')).toEqual(['Texte collé (1 ligne) : "', { path: 'C:/u/a.txt' }, '"']);
  });
  test('rien à lier : texte tel quel (capture, chemin relatif, réseau, autre libellé)', () => {
    for (const t of ['bonjour', 'Capture : "C:\\u\\x.png"', 'Fichier : "a.txt"', 'Fichier : "\\\\srv\\a.txt"', 'voir "C:\\u\\a.txt"'])
      expect(attachParts(t), t).toEqual([t]);
    expect(attachParts(null)).toEqual(['']);
  });
});

describe('serveur : noms admis', () => {
  test('relatif sans « .. », absolu local', () => {
    for (const n of ['a.js', 'src/a.ts', 'C:\\x\\a.txt', 'c:/x/a.txt']) expect(fileNameOk(n, 'win32'), n).toBe(true);
    for (const n of ['..\\a.js', 'src/../../a.js', '\\\\srv\\x.txt', '//srv/x.txt', 'C:\\x.txt:flux', 'a:b.txt', '\\a.txt', 'a\n.txt', ' a.js', 'dir/', '', 'a…/b.js', null])
      expect(fileNameOk(n, 'win32'), String(n)).toBe(false);
  });
  test('secrets et dépôt git : jamais', () => {
    for (const p of ['C:\\p\\.env', 'C:\\p\\.env.local', 'C:\\p\\id_rsa', 'C:\\p\\cert.pem', 'C:\\p\\a.pfx', 'C:\\p\\.git\\config', 'C:\\p\\credentials.json', 'C:\\p\\.npmrc'])
      expect(secretPath(p), p).toBe(true);
    for (const p of ['C:\\p\\env.md', 'C:\\p\\keys.ts', 'C:\\p\\a.gitignore']) expect(secretPath(p), p).toBe(false);
  });
  test('indices : 8 chiffres hexadécimaux, 4 au plus', () => {
    expect(parseHints('6d193f22,zz,6D193F22,12345678,abcdef01,11111111,22222222')).toEqual(['6d193f22', '12345678', 'abcdef01', '11111111']);
    expect(parseHints(null)).toEqual([]);
  });
});

describe('serveur : résolution dans les dossiers de la session', () => {
  const temp = join(dir, 'temp'), cwd = join(dir, 'projet'), other = join(dir, 'ailleurs');
  const own = join(temp, 'claude', 'h1', OWN, 'scratchpad'), cited = join(temp, 'claude', 'h2', SID, 'scratchpad');
  put(join(cwd, 'server', 'src', 'http.ts')); put(join(cwd, '.env')); put(join(cwd, 'commun.txt'), 'cwd');
  put(join(own, 'commun.txt'), 'own'); put(join(own, 'mien.js'));
  put(join(cited, 'simulate_snippet_2311.js'), 'console.log(1)');
  put(join(other, 'secret.txt'));
  const rootsFor = async (hints: string[]) => ({ dirs: [cwd, ...await scratchpads(temp, OWN, hints)], tempDir: temp });

  test('scratchpads : celui de la session d\'abord, puis ceux des sessions citées', async () => {
    expect(await scratchpads(temp, OWN, ['6d193f22'])).toEqual([own, cited]);
    expect(await scratchpads(temp, OWN, [])).toEqual([own]);
    expect(await scratchpads(join(dir, 'pas-de-temp'), OWN, [])).toEqual([]);
  });
  test('nom relatif : dossier de travail, scratchpad, scratchpad d\'une session citée', async () => {
    expect(resolveFile('server/src/http.ts', await rootsFor([]))).toMatch(/http\.ts$/);
    expect(resolveFile('mien.js', await rootsFor([]))).toMatch(/mien\.js$/);
    expect(resolveFile('simulate_snippet_2311.js', await rootsFor([]))).toBeNull();
    expect(resolveFile('simulate_snippet_2311.js', await rootsFor(['6d193f22']))).toMatch(/simulate_snippet_2311\.js$/);
    expect(readFileSync(resolveFile('commun.txt', await rootsFor([]))!, 'utf8')).toBe('cwd');   // l'ordre des dossiers compte
  });
  test('chemin absolu : dans un dossier de la session ou un scratchpad, rien d\'autre', async () => {
    expect(resolveFile(join(cited, 'simulate_snippet_2311.js'), await rootsFor([]))).not.toBeNull();
    expect(resolveFile(join(other, 'secret.txt'), await rootsFor([]))).toBeNull();
    expect(resolveFile(join(temp, 'claude', 'h2', SID, 'hors-scratchpad.txt'), await rootsFor([]))).toBeNull();
  });
  test('pièce jointe envoyée depuis la page : ~/.claude/uploads…/<jour>/<fichier>, rien d\'autre sous ~/.claude', async () => {
    const claude = join(dir, 'dot-claude'), roots = { ...(await rootsFor([])), claudeDir: claude };
    const pasted = put(join(claude, 'uploads', '2026-11-24', '75abbd84-texte-colle-080020.txt'), 'collé');
    const second = put(join(claude, 'uploads-8767', '2026-11-24', 'a1b2c3d4-note.txt'));
    const settings = put(join(claude, 'settings.json')), deep = put(join(claude, 'uploads', 'j', 'sous', 'x.txt')), loose = put(join(claude, 'uploads', 'x.txt'));
    const other = put(join(claude, 'uploadsX', 'j', 'x.txt')), secret = put(join(claude, 'uploads', 'j', 'cle.pem'));
    expect(readFileSync(resolveFile(pasted, roots)!, 'utf8')).toBe('collé');
    expect(resolveFile(second, roots)).not.toBeNull();
    for (const p of [settings, deep, loose, other, secret]) expect(resolveFile(p, roots), p).toBeNull();
    expect(resolveFile(pasted, await rootsFor([]))).toBeNull();                         // sans ~/.claude connu : rien
    expect(resolveFile('75abbd84-texte-colle-080020.txt', roots)).toBeNull();      // par chemin absolu seulement
  });
  test('refusés : secret, dossier, absent, remontée', async () => {
    expect(resolveFile('.env', await rootsFor([]))).toBeNull();
    expect(resolveFile('server', await rootsFor([]))).toBeNull();
    expect(resolveFile('absent.js', await rootsFor([]))).toBeNull();
    expect(resolveFile('../ailleurs/secret.txt', await rootsFor([]))).toBeNull();
  });
  test('un lien qui sort du dossier de la session : refusé', async () => {
    const link = join(cwd, 'sortie');
    try { symlinkSync(other, link, 'junction'); } catch { return; }   // pas de droit de lien : rien à vérifier
    expect(resolveFile('sortie/secret.txt', await rootsFor([]))).toBeNull();
  });
});

describe('serveur : lecture et en-têtes', () => {
  test('texte brut, image vérifiée, binaire inconnu', () => {
    const t = readSessionFile(put(join(dir, 'lu', 'page.html'), '<script>alert(1)</script>'));
    expect(t.status).toBe(200); expect(t.type).toBe('text/plain; charset=utf-8'); expect(t.name).toBe('page.html');
    expect(readSessionFile(put(join(dir, 'lu', 'x.dat'), Buffer.from([1, 0, 2]))).type).toBe('application/octet-stream');
    expect(readSessionFile(put(join(dir, 'lu', 'c.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).type).toBe('image/png');
    expect(readSessionFile(put(join(dir, 'lu', 'd.pdf'), '%PDF-1.7')).type).toBe('application/pdf');
    expect(readSessionFile(put(join(dir, 'lu', 'gros.txt'), Buffer.alloc(MAX_FILE + 1, 0x61))).status).toBe(413);
    expect(readSessionFile(null).status).toBe(404);
  });
  test('jamais exécuté sur l\'origine ; binaire = téléchargement', () => {
    expect(fileHeaders('text/plain; charset=utf-8', 'a b.js', false)).toMatchObject({ 'Content-Security-Policy': 'sandbox', 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': "inline; filename*=UTF-8''a%20b.js" });
    expect(fileHeaders('text/plain; charset=utf-8', 'a.js', true)['Content-Disposition']).toMatch(/^attachment;/);
    expect(fileHeaders('application/octet-stream', 'a.bin', false)['Content-Disposition']).toMatch(/^attachment;/);
  });
});

describe('serveur : ouvrir dans l\'explorateur', () => {
  test('fichier sélectionné, chemin entre guillemets dans l\'argument (passé tel quel)', () => {
    expect(revealArgs('C:\\a b\\x.txt')).toEqual(['/select,"C:\\a b\\x.txt"']);
  });
  test('lancé sans attendre ; refusé hors Windows ou avec un guillemet ; un échec de lancement est un message', () => {
    const calls: [string, string[]][] = [];
    expect(revealFile('C:\\a\\x.txt', (c, a) => { calls.push([c, a]); }, 'win32')).toBeNull();
    expect(calls).toEqual([['explorer.exe', ['/select,"C:\\a\\x.txt"']]]);
    expect(revealFile('/tmp/x.txt', () => { throw new Error('jamais'); }, 'linux')).toMatch(/Windows/);
    expect(revealFile('C:\\a"b.txt', () => { throw new Error('jamais'); }, 'win32')).toMatch(/invalide/);
    expect(revealFile('C:\\a\\x.txt', () => { throw new Error('ENOENT'); }, 'win32')).toMatch(/ENOENT/);
  });
});

describe('serveur : ouvrir dans l’éditeur déclaré', () => {
  const CODE = 'C:\\apps\\Code.exe', FILE = 'C:\\a b\\x.md';
  test('le chemin remplace {path}, ou s’ajoute à la fin', () => {
    expect(editorArgs([CODE, '--goto', '{path}:1'], FILE)).toEqual({ exe: CODE, args: ['--goto', FILE + ':1'] });
    expect(editorArgs([CODE, '-n'], FILE)).toEqual({ exe: CODE, args: ['-n', FILE] });
    expect(editorArgs([CODE], FILE)).toEqual({ exe: CODE, args: [FILE] });
  });
  test('lancé sans interpréteur, le chemin en un seul argument', () => {
    const calls: [string, string[]][] = [];
    expect(openInEditor([CODE, '--goto', '{path}'], FILE, (c, a) => { calls.push([c, a]); }, () => true)).toBeNull();
    expect(calls).toEqual([[CODE, ['--goto', FILE]]]);
  });
  test('aucun éditeur, programme absent, .cmd ou échec du lancement : un message, rien de lancé', () => {
    const never = (): void => { throw new Error('jamais'); };
    expect(openInEditor(null, FILE, never, () => true)).toMatch(/aucun éditeur/);
    expect(openInEditor([], FILE, never, () => true)).toMatch(/aucun éditeur/);
    expect(openInEditor([CODE], FILE, never, () => false)).toMatch(/introuvable/);
    expect(openInEditor(['C:\\apps\\code.CMD'], FILE, never, () => true)).toMatch(/\.exe/);
    expect(openInEditor([CODE], FILE, () => { throw new Error('EACCES'); }, () => true)).toMatch(/EACCES/);
  });
  test('la fenêtre n’offre le bouton que si le programme déclaré existe', () => {
    expect(editorReady([CODE], () => true)).toBe(true);
    expect(editorReady([CODE], () => false)).toBe(false);
    expect(editorReady(['C:\\apps\\code.cmd'], () => true)).toBe(false);
    expect(editorReady(null, () => true)).toBe(false);
  });
});

describe('page : la fenêtre d’un fichier (visionneuse)', () => {
  const fileViewKind = new Function(`${cut('fileViewKind')}; return fileViewKind;`)() as (s: unknown) => string;
  const fileViewUrl = new Function(`${cut('fileViewUrl')}; return fileViewUrl;`)() as (f: { id: string; hints?: string; machine?: string | null }, name: string) => string;
  const fileViewParse = new Function(`${cut('fileViewParse')}; return fileViewParse;`)() as (s: string) => { id: string; name: string; hints: string; machine: string | null } | null;
  const fileRelPath = new Function(`${cut('fileRelPath')}; return fileRelPath;`)() as (base: unknown, rel: unknown) => string;
  const mdRelLinks = new Function(`${cut('fileRelPath')}${cut('mdRelLinks')}; return mdRelLinks;`)() as (t: unknown, base: string) => { text: string; links: { path: string; label: string }[] };

  test('un fichier de code se reconnaît à son nom ; un document, un journal ou des données n’en sont pas', () => {
    const fileIsCode = new Function(`${cut('fileIsCode')}; return fileIsCode;`)() as (s: unknown) => boolean;
    for (const s of ['server/src/http.ts', 'C:\\w\\Models\\CallModels.cs', 'script.PS1', 'app.csproj', 'deploy.yml', 'style.css', 'Dockerfile', 'src/Makefile']) expect(fileIsCode(s), s).toBe(true);
    for (const s of ['README.md', 'data.json', 'x.csv', 'page.html', 'journal.log', 'notes.txt', 'capture.png', 'archive.zip', 'LICENSE', 'dossier.ts/notes', '', null]) expect(fileIsCode(s), String(s)).toBe(false);
  });
  test('chaque type a sa vue ; une archive ou un document bureautique sont laissés au navigateur', () => {
    for (const s of ['README.md', 'docs/Plan.MD', 'a.markdown', 'C:\\w\\notes.mdx']) expect(fileViewKind(s), s).toBe('md');
    for (const s of ['server/src/http.ts', 'journal.log', 'Dockerfile', 'script.ps1', 'schema.svg', 'notes.txt']) expect(fileViewKind(s), s).toBe('text');
    for (const [s, k] of [['x.csv', 'csv'], ['x.TSV', 'csv'], ['data.json', 'json'], ['transcript.jsonl', 'json'], ['page.html', 'html'], ['a.htm', 'html'], ['capture.PNG', 'image'], ['photo.jpeg', 'image'], ['rapport.pdf', 'pdf']] as const) expect(fileViewKind(s), s).toBe(k);
    for (const s of ['export.xlsx', 'note.docx', 'archive.zip', 'outil.exe']) expect(fileViewKind(s), s).toBe('');
    expect(fileViewKind(null)).toBe('text');
  });
  test('l’adresse de la fenêtre se relit telle qu’elle a été écrite', () => {
    const name = 'C:\\w\\docs\\Plan & suite.md';
    const u = fileViewUrl({ id: SID, hints: '6d193f22,0a1b2c3d', machine: 'portable' }, name);
    expect(u.startsWith('?view=file&')).toBe(true);
    expect(fileViewParse(u)).toEqual({ id: SID, name, hints: '6d193f22,0a1b2c3d', machine: 'portable' });
    expect(fileViewParse(fileViewUrl({ id: SID, hints: '', machine: null }, 'README.md'))).toEqual({ id: SID, name: 'README.md', hints: '', machine: null });
  });
  test('une adresse qui n’est pas celle d’un fichier, ou mal formée, n’ouvre pas la visionneuse', () => {
    for (const s of ['', '?view=mosaic', '?sel=' + SID, '?view=file', '?view=file&id=' + SID, '?view=file&id=pas-un-id&name=a.md', `?view=file&id=${SID}&name=a.md&hints=zz`, `?view=file&id=${SID}&name=${'a'.repeat(1025)}`])
      expect(fileViewParse(s), s).toBeNull();
  });
  test('un lien relatif se lit depuis le dossier du document', () => {
    expect(fileRelPath('C:\\w\\docs\\plan.md', 'suite.md')).toBe('C:\\w\\docs\\suite.md');
    expect(fileRelPath('C:\\w\\docs\\plan.md', './img/a%20b.png')).toBe('C:\\w\\docs\\img\\a b.png');
    expect(fileRelPath('C:\\w\\docs\\plan.md', '../README.md#installation')).toBe('C:\\w\\README.md');
    expect(fileRelPath('/home/u/w/docs/plan.md', '../src/x.ts?raw=1')).toBe('/home/u/w/src/x.ts');
  });
  test('ni une adresse, ni une ancre, ni un chemin absolu, ni un lien qui sort du disque', () => {
    for (const rel of ['https://example.com/a.md', 'mailto:nom@example.com', '#titre', '', '/etc/hosts', '\\\\serveur\\partage\\a.md', 'C:\\autre\\a.md', '../../../a.md'])
      expect(fileRelPath('C:\\w\\plan.md', rel), rel).toBe('');
    expect(fileRelPath('plan.md', 'suite.md')).toBe('');
    expect(fileRelPath(null, 'suite.md')).toBe('');
  });
  test('les liens relatifs d’un document deviennent des fichiers ; le code et les adresses restent tels quels', () => {
    const doc = ['Voir [la suite](suite.md) et ![le schéma](img/s.png), puis [le site](https://example.com).', '`[pas un lien](a.md)`', '```', '[dans un bloc](b.md)', '```', '| [c](../c.md) | x |'].join('\n');
    const r = mdRelLinks(doc, 'C:\\w\\docs\\plan.md');
    expect(r.links).toEqual([{ path: 'C:\\w\\docs\\suite.md', label: 'la suite' }, { path: 'C:\\w\\docs\\img\\s.png', label: 'le schéma' }, { path: 'C:\\w\\c.md', label: 'c' }]);
    expect(r.text.split('\n')).toEqual(['Voir `\uE0000` et `\uE0001`, puis [le site](https://example.com).', '`[pas un lien](a.md)`', '```', '[dans un bloc](b.md)', '```', '| `\uE0002` | x |']);
    expect(mdRelLinks(doc, '')).toEqual({ text: doc, links: [] });
  });
  test('CSV : le séparateur se lit sur la première ligne, hors guillemets', () => {
    const csvSep = new Function(`${cut('csvSep')}; return csvSep;`)() as (t: unknown) => string;
    expect(csvSep('a,b,c\n1;2;3')).toBe(',');
    expect(csvSep('nom;prix;"a,b,c,d"\n')).toBe(';');
    expect(csvSep('a\tb\tc')).toBe('\t');
    expect(csvSep('une seule colonne')).toBe(',');
    expect(csvSep(null)).toBe(',');
  });
  test('CSV : guillemets, guillemet doublé, saut de ligne dans un champ, plafond de lignes', () => {
    const csvRows = new Function(`${cut('csvRows')}; return csvRows;`)() as (t: unknown, sep: string, max: number) => { rows: string[][]; more: boolean };
    expect(csvRows('a;b\r\n1;"x;y"\n2;"il dit ""oui"""\n', ';', 10)).toEqual({ rows: [['a', 'b'], ['1', 'x;y'], ['2', 'il dit "oui"']], more: false });
    expect(csvRows('a,b\n"deux\nlignes",2', ',', 10)).toEqual({ rows: [['a', 'b'], ['deux\nlignes', '2']], more: false });
    expect(csvRows('a,\n,', ',', 10).rows).toEqual([['a', ''], ['', '']]);
    expect(csvRows('1\n2\n3\n', ',', 2)).toEqual({ rows: [['1'], ['2']], more: true });
    expect(csvRows('1\n2\n', ',', 2)).toEqual({ rows: [['1'], ['2']], more: false });
    expect(csvRows('', ',', 10)).toEqual({ rows: [], more: false });
  });
  test('JSON : un fichier entier, ou une valeur par ligne ; ce qu’un bloc replié dit de lui', () => {
    const jsonDoc = new Function(`${cut('jsonDoc')}; return jsonDoc;`)() as (t: unknown, lines: boolean) => { ok: boolean; value: unknown; bad: number };
    const jsonBrief = new Function(`${cut('jsonBrief')}; return jsonBrief;`)() as (v: unknown) => string;
    expect(jsonDoc('{"a":[1,2]}', false)).toEqual({ ok: true, value: { a: [1, 2] }, bad: 0 });
    expect(jsonDoc('{"a":', false)).toEqual({ ok: false, value: null, bad: 0 });
    expect(jsonDoc('{"a":1}\n\n{"b":2}\n{"coupé', true)).toEqual({ ok: true, value: [{ a: 1 }, { b: 2 }], bad: 1 });
    expect(jsonDoc('pas du json', true)).toEqual({ ok: false, value: [], bad: 1 });
    expect(jsonBrief([1, 2, 3])).toBe('[ 3 ]');
    expect(jsonBrief({ id: 1, nom: 'x' })).toBe('{ id, nom }');
    expect(jsonBrief({ a: 1, b: 2, c: 3, d: 4, e: 5 })).toBe('{ a, b, c, d, … }');
    expect(jsonBrief({})).toBe('{ }');
    expect(jsonBrief('x')).toBe('"x"');
  });
});
