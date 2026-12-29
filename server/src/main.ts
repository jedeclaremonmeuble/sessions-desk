// Point d'entrée du serveur.
//
//   node server/src/main.ts [--port 8767] [--allow-write] [--no-background] [--primary] [--driver <exe>] [--tmux-socket <nom>]
//
// Sur 8765 : rôle « primary », écriture permise (le serveur du poste).
// Ailleurs (défaut, 8767 + relais 8768) : à côté du principal, lecture seule, sans notification ni tâche de fond partagée.
import { join } from 'node:path';
import { parseArgs, watchConfig } from './config.ts';
import { DriverClient, type Driver } from './driver.ts';
import { TmuxDriver } from './driver-tmux.ts';
import { Server } from './http.ts';
import { Dashboard } from './state.ts';
import { purgeUploads } from './upload.ts';
import { startReadGuard } from './slowfs.ts';
import { perfLine, startStallWatch, startupLine, traceSyncOps } from './stall.ts';
import { registerFocusProtocol } from './watch.ts';

export async function start(argv: string[]): Promise<Server> {
  // Trace de démarrage : performance.now() compte depuis le lancement du process (chargement des modules compris).
  const steps: [string, number][] = []; let mark = 0;   // 0 = lancement du process : « modules » compte le chargement
  const step = (name: string): void => { const t = performance.now(); steps.push([name, t - mark]); mark = t; };
  step('modules');
  const cfg = parseArgs(argv);
  const perf = join(cfg.temp, `sessions-desk-node-${cfg.port}.perf.log`);
  // Vitalité (stall.ts) : lue par le guetteur du poste avant d'arrêter un serveur muet — il épargne celui qui attend le disque.
  const stall = startStallWatch(perf, { aliveFile: join(cfg.temp, `sessions-desk-node-${cfg.port}.alive.json`) });
  traceSyncOps();   // chaque gel désigne l'appel synchrone en cours (fichier lu, programme lancé)
  const reads = startReadGuard({ file: perf });   // une ouverture de fichier qui traîne ne fige plus le serveur
  // Windows : le pilote .NET (API console Win32, Windows Terminal). Ailleurs : tmux, piloté d'ici (driver-tmux.ts).
  const driver: Driver = process.platform === 'win32'
    ? new DriverClient({ exe: cfg.driverExe, log: (l) => process.stderr.write(l + '\n') })
    : new TmuxDriver(cfg.tmuxSocket ? { socket: cfg.tmuxSocket } : {});
  const d = new Dashboard(cfg, driver);
  const srv = new Server(d);
  step('préparation');
  if (!cfg.noBackground && cfg.primary && process.platform === 'win32') { try { await registerFocusProtocol(cfg.legacyDir, cfg.url); } catch { /* idem */ } }
  step('protocole');
  await srv.checkRelay(true);   // identité Tailscale : relue ensuite par la boucle tant qu'elle manque (relay.ts)
  step('identité');
  if (srv.uploadDir) { try { purgeUploads(srv.uploadDir, 30); } catch { /* idem */ } }
  step('purge');
  await srv.listen();
  step('écoute');
  process.stdout.write(`Suivi des sessions (Node) : ${cfg.url}  ${cfg.allowWrite ? 'écriture permise' : 'LECTURE SEULE'}${cfg.primary ? '' : ', à côté du serveur principal'}\n`);
  if (!cfg.noBackground) void srv.search.warm();
  // Fin du démarrage : le premier état calculé (la page attend /api/state, pas seulement le ping).
  void srv.firstState.then(() => { step('1er état'); const c = process.cpuUsage(); perfLine(perf, startupLine(steps, performance.now(), (c.user + c.system) / 1000)); });
  const unwatch = watchConfig(cfg, (line) => process.stdout.write(`${line}
`));
  srv.onStop = () => { unwatch(); void stall.stop(); void reads.stop(); driver.close(); process.exit(0); };
  for (const sig of ['SIGINT', 'SIGBREAK', ...(process.platform === 'win32' ? [] : ['SIGTERM'])] as NodeJS.Signals[]) process.once(sig, () => { void srv.shutdown(); });   // Ctrl+C / Ctrl+Pause, et l'arrêt demandé par le système hors de Windows : arrêt propre
  srv.loop().catch((e) => { srv.logError(`boucle : ${(e as Error).message}`); process.exit(1); });
  return srv;
}

if (import.meta.url === `file:///${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('main.ts')) {
  start(process.argv.slice(2)).catch((e) => { process.stderr.write(`${(e as Error).message}\n`); process.exit(1); });
}
