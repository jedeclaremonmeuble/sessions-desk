// CONSOLE DE TEST pour le pilote tmux — le pendant de `--fake-console` du pilote Windows (driver/src/FakeConsole.cs).
// Tient le rôle d'une session Claude Code dans un panneau tmux : affiche un écran connu et une invite « ❯ » dans l'un
// des trois états que le pilote distingue — vide (curseur juste après « ❯ »), avec une proposition (même curseur),
// avec un brouillon (curseur déplacé) — puis journalise ce qu'elle reçoit dans --log (une ligne JSON par lecture),
// sans rien afficher : le curseur ne bouge pas. Écrit son pid dans --pidfile une fois l'écran prêt ; s'arrête seule
// après --ttl secondes. Jamais une vraie session.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';

const argv = process.argv.slice(2);
const opt = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const log = opt('--log'); const pidfile = opt('--pidfile'); const mode = opt('--mode') ?? 'empty';
const suggestion = opt('--suggestion') ?? 'ouvre la PR'; const ttl = Number(opt('--ttl') ?? 120);
const title = opt('--title') ?? `sessions-desk-test-${process.pid}`; const textFile = opt('--text-file');
if (!log) { process.stderr.write('--log manquant\n'); process.exit(2); }

setTimeout(() => process.exit(0), ttl * 1000);
const out = [];
out.push(`\x1b]2;${title}\x07`, '\x1b[2J\x1b[H');
if (!argv.includes('--no-banner')) out.push('Console de test du pilote sessions-desk — à ne pas utiliser.\r\n', 'Ligne accentuée : é à ç ✓ « guillemets »\r\n');
if (textFile) for (const l of readFileSync(textFile, 'utf8').split(/\r?\n/)) out.push(`${l}\r\n`);
out.push(`${'─'.repeat(40)}\r\n`);
// \x1b7 retient la place du curseur, \x1b8 l'y remet une fois le reste de l'écran écrit.
if (mode === 'suggestion') out.push(`❯ \x1b7\x1b[2m${suggestion}\x1b[0m`);
else if (mode === 'draft') out.push('❯ brouillon en cours\x1b7');
else out.push('❯ \x1b7');
out.push(`\r\n${'─'.repeat(40)}\r\n  ? for shortcuts\x1b8`);
process.stdout.write(out.join(''));

process.stdin.setRawMode(true);          // ni écho, ni ligne : les touches brutes
process.stdin.on('data', (b) => {
  const data = b.toString('utf8');
  if (data === '\x11') process.exit(0);  // Ctrl+Q : sortie propre
  appendFileSync(log, `${JSON.stringify({ at: Date.now(), data })}\n`);
});
process.stdin.on('end', () => process.exit(0));
if (pidfile) writeFileSync(pidfile, String(process.pid));
