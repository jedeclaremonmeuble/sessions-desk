// MODULES OPTIONNELS — ce qui n'appartient pas au cœur (liste des sessions, écran, conversation, envoi).
//
// Le cœur ne lit que ~/.claude et pilote des consoles. Tout le reste est une intégration propre à un poste ou à
// une équipe : elle est ÉTEINTE tant que le fichier de configuration ne la nomme pas.
//
//   ~/.claude/sessions-desk/config.json      (autre chemin : --config <fichier>, ou SD_CONFIG)
//   {
//     "modules": {
//       "launcher": { "root": "%LOCALAPPDATA%\\mon-orchestrateur", "cli": "C:\\chemin\\orchestrateur.py", "python": "python" },
//       "teams":    { "enabled": true },
//       "tickets":  { "pattern": "ABC-\\d{4}" },
//       "quota":    { "file": "%LOCALAPPDATA%\\mon-orchestrateur\\claude-usage.json" },
//       "automations": [
//         { "id": "nettoyage", "label": "Nettoyage", "icon": "🧹", "everyMinutes": 60,
//           "history": "%LOCALAPPDATA%\\nettoyage\\history.jsonl", "runs": "%LOCALAPPDATA%\\nettoyage\\runs",
//           "cli": "C:\\chemin\\nettoyage.py", "python": "python",
//           "orders": [ { "id": "essai", "label": "À blanc", "args": ["run", "--dry-run"] },
//                       { "id": "vrai", "label": "Passe réelle", "args": ["run"], "confirm": "Lancer une vraie passe ?" } ] }
//       ]
//     },
//     "ui": { "pathPrefix": "C:\\code\\mon-depot", "prUrl": "https://github.com/moi/depot/pull/" },
//     "claudeArgs": "--model opus",
//     "delays": { "notifyAfterSeconds": 15, "notifyDoneAfterMinutes": 3, "notifyOwedAfterMinutes": 0, "closedDays": 14 },
//     "tailscaleExe": "C:\\Program Files\\Tailscale\\tailscale.exe",
//     "newSession": { "folders": ["C:\\code\\mon-depot", "~\\outils"], "starters": [{ "label": "Revue", "command": "/code-review" }] }
//   }
//
// - ui.quota : { "warn": 75, "alert": 90 } — seuils (en %) du quota hebdomadaire : orange, puis rouge + alerte.
// - ui.vitals : { "commitWarnGb": 12, "commitAlertGb": 8, "diskWarnGb": 20, "diskAlertGb": 15 } — seuils (en Go LIBRES)
//   des signes vitaux du poste (vitals.ts) : orange sous `…WarnGb`, rouge sous `…AlertGb`.
// - ui.context : { "warn": 150000, "alert": 300000 } — seuils (en tokens) du contexte d'une session : orange, puis
//   rouge + passation à une session neuve proposée, ou faite seule si la session l'a demandé (handoff.ts).
// - delays : notification d'une session qui attend (s), d'une session terminée après un long tour (min), fenêtre
//   des sessions fermées (jours). Les options --notify-after, --notify-done-after, --closed-days passent avant.
// - autoLaunch : { "suggestions": ["^purge le worktree"], "afterSeconds": 20 } — propositions de prompt que le serveur
//   lance seul quand une session au repos les affiche (auto-launch.ts). Absente : aucune.
// - autoClose : { "afterMinutes": 30 } — les sessions qui peuvent se fermer (au repos, tout est mergé) sont fermées par
//   le serveur après ce délai (auto-close.ts). Absente : aucune. `outsideWorktreeAfterMinutes` : celles qui ne
//   travaillent dans aucun worktree (pas de PR à merger) aussi, après ce délai-là. Absent : jamais.
// - autoReopen : { "afterSeconds": 30, "max": 15 } — après un redémarrage de la machine, les sessions qui étaient
//   ouvertes sont rouvertes par le serveur, une fois (auto-reopen.ts). Absente : la page les propose, sans plus.
// - autoRestart : { "hours": "03:00-06:00", "idleMinutes": 120, "everyDays": 3 } — les sessions au repos lancées sur une
//   version de Claude Code plus ancienne que celle installée sont relancées par le serveur (auto-restart.ts). Absente : aucune.
// - tailscaleExe : chemin de tailscale.exe ("" : pas d'accès distant). L'option --tailscale passe avant.
// - editor : le programme qui ouvre un fichier cité depuis sa fenêtre (bouton « ✎ », sur le poste seulement) :
//   ["<chemin absolu du programme>", "--goto", "{path}"]. Absente : pas de bouton. Voir parseEditor.
// - peers : ["autre-poste"] — noms, sur le tailnet, de tes autres postes qui font tourner ce serveur : leurs sessions
//   s'ajoutent à la liste de celui-ci (peers.ts). Absente : rien ne change.
// - autoAccountCopy : true — une session reprise sous un autre compte que celui où elle a commencé (relance après un
//   changement de compte) : le serveur valide seul le dialogue de Claude Code qui le demande (account-copy.ts).
//   Absent ou false : la page le montre et l'utilisateur y répond.
// - autoUpdate.repos : ["~\\.claude"] — clones qu'Auto-Update.ps1 avance sur leur main à chaque passe, sans lire de
//   contrôle (Sync-ExtraRepo, Deploy-Plan.ps1). Le serveur ne le lit pas ; seul le schéma le connaît.
// - peerDiscovery : true — tes autres postes connectés au tailnet (même utilisateur Tailscale) qui font tourner ce
//   serveur s'y ajoutent d'eux-mêmes, sans les nommer dans `peers`. Absente ou false : seuls ceux de `peers`.
// - newSession.folders : dossiers TOUJOURS proposés par le formulaire « Nouvelle session », même sans session récente
//   (sinon seuls ceux où une session a tourné le sont). Seuls ces dossiers-là s'ajoutent à ce que le serveur accepte.
// - newSession.starters : boutons du même formulaire qui posent une commande (un skill) en tête du premier message —
//   [{ "label": "📐 Cadrage", "command": "/grill-with-docs", "hint": "" }], 8 au plus ; un bouton n'est montré que si sa
//   commande existe sur le poste. Absente : l'amorce par défaut (commands.ts). Liste vide : aucun bouton.
//   `"newBranch": true` : la commande vient du dépôt (un flux de travail qu'il installe dans son `.claude`) — le bouton
//   est montré quand la branche de base du dépôt choisi la contient, et la session part d'une branche neuve
//   (branch-commands.ts). `"args": "--option valeur"` : arguments posés d'office après la commande.
//
// - ui.models : coût relatif de chaque modèle, pour que la page dise d'un coup d'œil qu'une session coûte plus cher.
//   `match` = morceau de l'identifiant du modèle (« fable », « claude-opus-5-5 » ; la première entrée qui correspond
//   l'emporte), `cost` = multiplicateur par rapport au modèle de référence (celui à 1), `note` = précision affichée
//   au survol (tarif…). Absente : la table publique ci-dessous (DEFAULT_MODELS). Présente, elle la REMPLACE.
//
// - ui.shortcuts : boutons de la page qui envoient une commande « / », ou un message (`text`), tout fait à une session —
//   [{ "label": "Reconnecter", "command": "/mcp reconnect all", "confirm": "" }], 8 au plus. Absente : deux
//   raccourcis par défaut (reconnecter les serveurs MCP, compacter). Liste vide : aucun bouton.
//
// - ui.mcpHidden : serveurs MCP à ne pas montrer dans le détail d'une session ni signaler quand ils tombent —
//   ["plugin:demo:*", "claude.ai Agenda"] : le nom tel que la page l'affiche, sans égard à la casse, `*` pour
//   n'importe quelle suite de caractères ; 50 au plus. Absente ou vide : tous sont montrés. Ne change rien à Claude Code.
//
// - ui.mcpLogos : logo de chaque serveur MCP dans la page — { "notion": "https://…/favicon.ico", "crm-*": "📇" } : clé =
//   motif du nom, comme ui.mcpHidden ; valeur = image https:, data:image/ ou texte court. Sans logo : l'initiale.
//
// - ui.autoSubmitAnswers : true ⇒ après plusieurs questions à la suite, le récapitulatif « Submit answers » est validé
//   dès que la dernière réponse a été donnée depuis la page, s'il n'en manque aucune. false par défaut.
//
// - claudeArgs : options passées à `claude` quand la page ouvre, rouvre ou relance une session. Aucune par défaut ;
//   l'option --claude-args de la ligne de commande passe avant.
//
// - launcher : un orchestrateur externe qui lance des sessions sans terminal. `root` = son dossier de données
//   (runs\, state.json, stages.json, heartbeat.stamp) ; `cli` = la commande qui reçoit les ordres tapés dans la page.
//   `abandonReasons` = motifs proposés quand on abandonne un sujet (un clic remplit le mot au demandeur, qui reste
//   modifiable), 20 au plus ; absente ou vide : aucun motif proposé. Rechargée à chaud.
//   `takeoverNote` = texte ajouté au premier message prérempli d'une session qui reprend une demande (dev abandonné ou
//   en échec, geste confié, livraison refusée, session neuve) : ce que CE poste attend d'elle — où rendre compte, par
//   quelle commande. `{id}` (ou `{hd}`) y devient le numéro de la demande, `{ref}` sa référence (module « tickets »). 2000 caractères au plus ; vide : rien. Rechargé à chaud.
//   `hiddenRequesters` = demandeurs dont l'écran des demandes masque les demandes (le nom tel que l'écran l'affiche, sans
//   égard à la casse, aux accents ni à l'ordre des mots), 50 au plus ; une ligne dit combien et les réaffiche. Rechargé à chaud.
//   Sur un poste où le lanceur ne tourne PAS : `{ "host": "<poste>" }`, sans `root` — le nom du poste du même
//   propriétaire qui le fait tourner (un de `peers`, ou découvert). Rien ne tourne alors ici (`launcher` reste nul,
//   `launcherHost` porte le nom) : la page lit et commande le lanceur de ce poste-là par le relais (peers.ts).
// - teams    : attentes de réponse Teams tenues par teams-watcher.ts (state/teams-waits).
// - notion   : `{ "enabled": true, "me": "<id Notion>", "bases": [{ "id": "…", "label": "Tâches", "person": "Assigné",
//              "todo": ["À faire"], "cwd": "C:\code\depot" }] }` — les tâches qui viennent de pages Notion, lues par
//              notion-watcher.ts (state/notion-tasks) avec le jeton d'une intégration interne : un écran, et la page
//              que tient chaque session sur sa fiche. `followup` (`{ "base": "…", "auto": true }`, ou `{ "records": true }` pour écrire dans la fiche de fonctionnalité du ticket) : la base où le
//              veilleur tient la page de suivi d'une session (questions, décisions, plan), protégé. Une base
//              `"feature": true, "ticket": "Ticket"` porte des fiches de fonctionnalité : une par ticket, tenue par
//              les sessions de ce ticket (le motif de `tickets` les rapproche), jamais une tâche.
// - tickets  : connecteur vers l'outil de tickets (tickets.ts) — motif d'une référence (le « sujet actuel » d'une
//              session), son écriture (`ref`), l'adresse d'un ticket (`url`), son nom (`label`), la commande qui le lit
//              (`lookup`), les outils dont le résultat nomme un ticket que la session prend (`fromTools`, lu par
//              l'étiqueteur : tagger.ts).
// - quota    : relevé du quota par compte Claude — `{ "source": "usage-probe" }` : la sonde intégrée
//              (usage-probe.ts, écran /usage de Claude Code, sans jeton) ; ou `{ "file": … }` : le relevé d'un
//              collecteur extérieur.
// - automations : scripts planifiés du poste (automations.ts). Chacun tient un historique JSONL dont chaque ligne
//   porte une clé `pass` au format commun ; `runs` = dossier de ses passes (fichiers servis, passe en cours) ;
//   `cli` + `orders` = « Lancer maintenant ». Un automate mal décrit est ignoré, sans éteindre les autres.
//
//   `health` (facultatif) : l'automate SURVEILLE quelque chose et sa passe dit comment ça va —
//   { "field": "level", "ok": ["calme"], "warn": ["degrade"], "error": ["incident"] } : `field` nomme une clé de la
//   ligne d'historique (hors `pass`), les listes rangent ses valeurs. La page en fait une case de sa ligne de signaux.
//
//   `run` (facultatif) : l'automate est un PROMPT que le serveur lance lui-même (automation-run.ts), sans tâche
//   planifiée ni script — { "promptFile": "C:\\outils\\couts.md", "cwd": "C:\\depot", "at": ["08:30"], "days": [1, 4],
//   "model": "sonnet", "args": ["--allowedTools", "Read,Grep"], "timeoutMinutes": 30 }. `at` : heures locales des
//   passes (aucune : seulement « Lancer maintenant ») ; `days` : 1 = lundi … 7 = dimanche (aucun : tous les jours) ;
//   `monthDays` : jours du mois, 1 à 31 (aucun : tous) — avec `days`, un créneau satisfait les deux (1..7 et [1] : le
//   premier lundi du mois) ; un jour absent du mois (31 en avril) ne donne aucune passe ce mois-là ;
//   `args` : options passées telles quelles à `claude -p` (outils permis, mode de permission). Demande `runs`.
//
// - headless : tâches SANS terminal lancées à la demande (headless.ts) — une consigne saisie dans la page, jouée en
//   `claude -p` sous les droits d'un TYPE. `{ "root": "C:\\taches", "kinds": [{ "id": "ticket", "label": "Créer un ticket",
//   "icon": "🎫", "promptFile": "C:\\outils\\ticket.md", "cwd": "C:\\depot", "cwdChoice": false, "model": "sonnet",
//   "args": ["--tools", "Read", "--permission-prompts", "none"], "timeoutMinutes": 10, "can": "lire et créer des tickets" }] }`.
//   `root` : dossier des tâches (absent : sous le dossier d'état du serveur). Deux types intégrés sont toujours là :
//   `session` (« Comme une session » : les options d'une session ouverte depuis la page, `claudeArgs`, plus un mode
//   de permission — `sessionPermissionMode`, `auto` par défaut) et `read` (« Libre, lecture seule »). Un type
//   déclaré a les droits d'une session lui aussi, sauf ce que ses `args` retirent (`--restricted`, `--tools`,
//   `--strict-mcp-config`) ; sans option de permission, il reçoit le mode du type `session`. Restent refusés
//   (`headlessArgsRefusal`) : sauter les permissions, et les options que le serveur pose ; la raison se lit
//   (`refused`, avertissement de configuration).
//
// - deployments : `{ "file": … }` — relevé de déploiement d'une application, tenu par un collecteur du poste
//   (deployments.ts) : composants en production, commits en attente, arrivées en production.
//
// - gestures : `{ "file": … }` — journal des gestes engageants des sessions (merger, déployer, envoyer…), tenu par
//   un outil du poste (gestures.ts) : ce qu'une session a fait d'elle-même, ce qui lui a été refusé.
//
// - workflows : `{ "repos": ["moi/appli"] }` — exécutions GitHub Actions de ces dépôts, lues par `gh` (workflows.ts) :
//   une case par dépôt dans la ligne de signaux. Avec `"command": ["node", "C:\\outils\\ci.mjs"]`, une commande du
//   poste les lit à la place de `gh` (autre forge, autre outil) et imprime ce que la page montre.
//
// - team : `{ "members": [{ "name": "Alex", "login": "alex@example.com", "machine": "alex-pc" }] }` — collègues qui font
//   tourner ce serveur sur leur poste, sur le même tailnet : un sujet peut leur être transféré, et eux seuls peuvent en
//   déposer un ici (team.ts).
//
// - events : `[{ "label": "Téléphone", "on": ["waiting", "done"], "command": ["node", "C:\outils\prevenir.mjs"] }]` —
//   commandes du poste lancées quand le serveur notifie (events.ts), pour prévenir ailleurs que sur le bureau.
// - push : `{}` ou `{ "on": ["waiting", "done"], "contact": "mailto:…" }` — les mêmes notifications poussées vers les
//   navigateurs qui s'y sont abonnés depuis la page, page fermée (push.ts) ; le message est chiffré pour l'appareil.
// - search : `{ "url": "http://127.0.0.1:8108", "keyFile": "~\.claude\sessions-desk\typesense.key" }` — la recherche dans les
//   conversations passe par un serveur Typesense (search-remote.ts) : fautes de frappe tolérées, classement par
//   pertinence. Le serveur principal y pousse son index ; injoignable, la recherche locale répond. Rechargé à chaud.
// - environments : `{ "command": ["node", "C:\outils\environnements.mjs"], "everyMinutes": 5 }` — environnements de test
//   montés par branche, lus sur la sortie d'une commande du poste (environments.ts) : la fiche d'une session montre celui
//   de sa branche (emplacement, adresses, expiration).
//
// - aidlc : `{ "enabled": true }` — où en est une session qui travaille sous AI-DLC (aidlc.ts) : son étape sur sa
//   ligne, son plan et ses livrables dans sa fiche. Rien n'est lancé ni écrit ; rechargé à chaud. Un plan qui avance
//   (travail commencé, phase terminée, plan terminé) est un événement `aidlc` du module « events ».
//   `{ "command": ["node", "C:\outils\plan.mjs"], "everySeconds": 60 }` à la place : une commande du poste lit le plan
//   (autre cadre de travail, cadre maison) et imprime ce que la page montre.
//
// - flags : `{ "command": ["python", "C:\outils\flags.py"], "everyMinutes": 5 }` — l'état des feature flags que les
//   sessions concernent, lu sur la sortie d'une commande du poste (flags.ts) : la fiche d'une session les montre par
//   environnement, sa ligne signale un flag absent de l'outil. Lecture seule ; rechargé à chaud.
//
// - risk : `{ "line": "^Risque\s*:\s*(.+)$", "levels": { "low": ["faible"], "medium": ["moyen"], "high": ["élevé"] } }` —
//   le niveau de risque qu'une session a écrit dans la description de sa pull request (risk.ts) : une jauge sur sa
//   ligne, dans sa fiche et sur le tableau, PR ouverte ou mergée. Lecture seule ; rechargé à chaud.
//
// - tracking : `{ "command": ["python", "C:\outils\suivi.py"], "everyMinutes": 10 }` — les tableaux de suivi de ce que
//   les sessions ont livré (indicateurs, lien), lus sur la sortie d'une commande du poste (tracking.ts) : la fiche d'une
//   session les montre, sa ligne porte une pastille. Lecture seule ; rechargé à chaud.
//
// - connections : `[{ "id": "nuage", "label": "Nuage", "check": ["nuage", "account", "show"], "login": "nuage login" }]` —
//   les outils en ligne de commande du poste sont-ils connectés (connections.ts) : une case chacun dans la ligne de signaux.
//   `"account": "<expression régulière>"` lit le compte connecté dans la sortie de `check` et l'écrit dans la case ;
//   `"expectAccount": "<compte>"` met la case à l'orange quand c'en est un autre.
//   `{ "id": "chrome", "probe": "chrome" }` à la place de `check` : un Chrome du poste fait-il tourner l'extension.
//
// - prompts : `{}` ou `{ "model": "haiku", "recipes": [{ "id": "reformuler", "label": "Reformuler", "output": "text",
//   "instruction": "Reformule ce texte…" }] }` — la boîte « ⚡ Prompt rapide » de la page (prompts.ts) : une demande dictée
//   ou tapée, rédigée par un petit modèle sans ouvrir de session, puis relue ; la recette intégrée écrit un message Teams
//   1:1 (module « teams »). Rechargé à chaud.
//
// - datadog : `{ "site": "datadoghq.eu", "apiKeyFile": "~\\.datadog\\api-key", "dashboard": { "url": "…", "embedUrl": "…",
//   "credentialFile": "…" } }` — les mesures de ce poste envoyées à Datadog, et un tableau de bord Datadog à la place de
//   la liste dans la vue « Postes » (datadog.ts). Rechargé à chaud.
//
// - presence : `{ "people": ["camille.martin@example.com", "alex.durand@example.com"], "everySeconds": 60 }` — le bandeau
//   des interlocuteurs en haut de la colonne des sessions : la photo de chacun, sa disponibilité Teams, et l'appel d'un
//   clic (presence.ts). Lue par le veilleur du module « teams » (`modules.teams.presence`, sur le poste qui lit Teams).
//   Rechargé à chaud.
//
// Fichier absent, illisible ou module mal décrit ⇒ module éteint : jamais une erreur au démarrage.
import { readFileSync } from 'node:fs';
import { PEER_NAME, parsePeers } from './peers.ts';
import { isAbsolute, join } from 'node:path';
import { parseMcpHidden } from './mcp.ts';
import { parseShortcuts, parseStarters, type Shortcut, type Starter } from './commands.ts';
import { describe, validate } from './schema.ts';
import { parseAutoLaunch, type AutoLaunch } from './auto-launch.ts';
import { parseAutoClose, type AutoClose } from './auto-close.ts';
import { parseAutoRestart, type AutoRestart } from './auto-restart.ts';
import { parseAutoReopen, type AutoReopen } from './auto-reopen.ts';
import { DEFAULT_CONTEXT, parseContextLevels, type ContextLevels } from './handoff.ts';
import { parseWorkflows, type WorkflowsModule } from './workflows.ts';
import { parseTeam, type TeamModule } from './team.ts';
import { parseEnvironments, type EnvironmentsModule } from './environments.ts';
import { parseAidlc, type AidlcModule } from './aidlc.ts';
import { parseFlags, type FlagsModule } from './flags.ts';
import { parseRisk, type RiskModule } from './risk.ts';
import { parseTracking, type TrackingModule } from './tracking.ts';
import { parseEvents, type EventEntry } from './events.ts';
import { parsePush, type PushModule } from './push.ts';
import { parseSearch, type SearchModule } from './search-remote.ts';
import { parseConnections, type ConnectionDef } from './connections.ts';
import { parseTickets, type TicketsModule } from './tickets.ts';
import { parsePrompts, type PromptsModule } from './prompts.ts';
import { parseDatadog, type DatadogModule } from './datadog.ts';
import { parsePresence, type PresenceModule } from './presence.ts';

export interface LauncherModule { root: string; cli: string; python: string; cardsApi: string; abandonReasons: string[]; takeoverNote: string; hiddenRequesters: string[] }
/** Motifs d'abandon : textes non vides, sans doublon, 500 caractères et 20 motifs au plus. */
export function parseAbandonReasons(raw: unknown, max = 20, length = 500): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const r of raw) {
    const t = typeof r === 'string' ? r.trim().slice(0, length) : '';
    if (t && !out.includes(t)) out.push(t);
    if (out.length >= max) break;
  }
  return out;
}
/** Ce que la page affiche et qui dépend du poste : préfixe de chemin à ne pas répéter, adresses des PR et des tickets. */
export interface UiConfig { pathPrefix: string; prUrl: string; language: '' | 'en' | 'fr'; models: ModelCost[]; quota: QuotaLevels;
  /** Seuils des signes vitaux du poste, en Go libres (vitals.ts) : orange, puis rouge. */
  vitals: VitalsLevels;
  /** Seuils du contexte d'une session, en tokens (handoff.ts) : orange, puis rouge + passation proposée. */
  context: ContextLevels;
  /** Boutons qui envoient une commande « / » toute faite. null : ceux par défaut (commands.ts) ; [] : aucun. */
  shortcuts: Shortcut[] | null;
  /** Motifs des serveurs MCP à ne pas montrer ni signaler (mcp.ts). */
  mcpHidden: string[];
  /** Logo de chaque serveur MCP, par motif de nom (parseMcpLogos). */
  mcpLogos: McpLogo[];
  /** Récapitulatif « Submit answers » validé seul après la dernière réponse donnée depuis la page. */
  autoSubmitAnswers: boolean;
  /** Nom court et couleur de chaque compte Claude (parseUiAccounts). */
  accounts: AccountLook[] }
/** Seuils du quota hebdomadaire (en %) : `warn` = orange, `alert` = rouge + alerte du lanceur. */
export interface QuotaLevels { warn: number; alert: number }
export const DEFAULT_QUOTA: QuotaLevels = Object.freeze({ warn: 75, alert: 90 });
/** Seuils des signes vitaux, en Go LIBRES : orange sous `…WarnGb`, rouge sous `…AlertGb` (mémoire engageable, disque). */
export interface VitalsLevels { commitWarnGb: number; commitAlertGb: number; diskWarnGb: number; diskAlertGb: number }
export const DEFAULT_VITALS: VitalsLevels = Object.freeze({ commitWarnGb: 12, commitAlertGb: 8, diskWarnGb: 20, diskAlertGb: 15 });
/** Coût relatif d'un modèle : `cost` = multiplicateur par rapport au modèle de référence (cost 1). `offer` : proposé
 *  dans le formulaire « Nouvelle session » (`match` est alors passé tel quel à `claude --model`). */
export interface ModelCost { match: string; label: string; cost: number; note: string; offer: boolean }
/** Table par défaut : tarifs publics de l'API Anthropic (entrée / sortie, par million de tokens), relatifs à Opus.
 *  Sur un abonnement, le même rapport vaut pour la vitesse à laquelle le quota s'épuise. */
export const DEFAULT_MODELS: readonly ModelCost[] = Object.freeze([
  { match: 'opus', label: 'Opus', cost: 1, note: '4 $ / 20 $', offer: true },
  { match: 'sonnet', label: 'Sonnet', cost: 0.5, note: '2 $ / 10 $', offer: true },
  { match: 'haiku', label: 'Haiku', cost: 0.025, note: '0,10 $ / 0,50 $', offer: true },
  { match: 'fable', label: 'Fable', cost: 2, note: '8 $ / 40 $', offer: true },
  { match: 'mythos', label: 'Mythos', cost: 2, note: '8 $ / 40 $', offer: false },
]);
export const NO_UI: UiConfig = { pathPrefix: '', prUrl: '', language: '', models: [...DEFAULT_MODELS], quota: { ...DEFAULT_QUOTA }, vitals: { ...DEFAULT_VITALS }, context: { ...DEFAULT_CONTEXT }, shortcuts: null, mcpHidden: [], mcpLogos: [], autoSubmitAnswers: false, accounts: [] };
/** Ordre « Lancer maintenant » d'un automate : `python <cli> <args…>`, ou, avec `session`, une session Claude
 *  INTERACTIVE ouverte dans `cwd` avec `prompt` pour premier message (un travail qu'on suit en direct). `confirm` non
 *  vide ⇒ la page demande avant. */
export interface AutomationOrder { id: string; label: string; args: string[]; session: { cwd: string; prompt: string } | null; confirm: string }
/** Ce qu'un automate dit de ce qu'il surveille : `field` = clé de la ligne d'historique, les listes = ses valeurs. */
export interface AutomationHealth { field: string; ok: string[]; warn: string[]; error: string[] }
export interface AutomationDef {
  id: string; label: string; icon: string;
  history: string;              // historique JSONL (une ligne par passe, clé `pass`)
  runs: string;                 // dossier des passes ('' : ni fichiers servis, ni passe en cours repérée)
  cli: string; python: string;  // commande des ordres ('' : pas d'ordre)
  everyMinutes: number | null;  // période de la tâche planifiée : « prochaine passe » sur la carte
  orders: AutomationOrder[];
  health: AutomationHealth | null;
  run: AutomationRun | null;    // prompt lancé par le serveur (automation-run.ts) ; null : un script du poste écrit l'historique
  deliveries?: AutomationDeliveries;   // livraisons de l'équipe, relevées par le serveur (deliveries.ts) ; jamais avec `run`
  sessionCwd: string;           // dossier de la session d'un geste proposé par une passe ('' : celui du prompt, sinon le dépôt du script — proposalCwd)
}
/** Quand un automate que le serveur joue lui-même doit passer (heure locale du poste). */
export interface AutomationSlots {
  at: number[];                 // minutes du jour, triées ; vide : seulement à la demande
  days: number[];               // 1 = lundi … 7 = dimanche ; vide : tous les jours
  monthDays: number[];          // jours du mois, 1 à 31, triés ; vide : tous ; avec `days`, les deux à la fois
}
/** Une personne suivie : le nom affiché, et ce qui la désigne comme auteur d'un commit (compte GitHub ou adresse). */
export interface DeliveryPerson { name: string; authors: string[] }
/** Un dépôt GitHub suivi : sa branche ('' : celle par défaut) et l'environnement GitHub qui dit « déployé » ('' : être
 *  sur la branche suffit). */
export interface DeliveryRepo { repo: string; branch: string; environment: string }
/** Un automate « livraisons de l'équipe » (deliveries.ts). `lookbackDays` : âge au plus d'un commit pas encore déployé. */
export interface AutomationDeliveries extends AutomationSlots { people: DeliveryPerson[]; repos: DeliveryRepo[]; lookbackDays: number }
/** Un automate qui est un prompt : son fichier, où et quand `claude -p` le joue, avec quelles options. */
export interface AutomationRun extends AutomationSlots {
  promptFile: string; cwd: string;
  model: string;                // '' : celui du poste
  args: string[];               // options de `claude -p`, telles quelles
  timeoutMinutes: number;
}
/** Un type de tâche sans terminal : ce qu'une consigne lancée sous ce type a le droit de faire. `promptFile` : le
 *  cadre du type ('' : aucun) ; `cwd` : son dossier ('' : au choix du lanceur, `cwdChoice` alors vrai) ; `args` : les
 *  options de `claude -p`, contrôlées (`headlessArgsRefusal`) — sans restriction, celles d'une session ; `can` : ce que le type peut faire, écrit par qui le déclare. */
export interface HeadlessKind { id: string; label: string; icon: string; promptFile: string; cwd: string; cwdChoice: boolean; model: string; args: string[]; timeoutMinutes: number; can: string; builtin: boolean }
/** `root` '' : sous le dossier d'état du serveur. `refused` : les types écartés à la lecture, et pourquoi.
 *  `sessionMode` : le mode de permission du type « Comme une session » et des types déclarés qui n'en posent aucun
 *  (absent : `auto`) ; `sessionModeWhy` : pourquoi la valeur du réglage n'a pas été prise. */
export interface HeadlessModule { root: string; kinds: HeadlessKind[]; refused: { id: string; why: string }[]; sessionMode?: string; sessionModeWhy?: string }
export interface Modules {
  launcher: LauncherModule | null;
  /** Poste du même propriétaire qui fait tourner le lanceur, quand ce n'est pas celui-ci (`modules.launcher.host`). */
  launcherHost: string | null;
  teams: boolean;
  /** Un nouveau sujet arrivé dans un fil où une session attend une réponse : elle lui ouvre seule une session neuve
   *  (`modules.teams.detachNewSubject`, `sd detach`, handoff.ts). Éteint par défaut. */
  teamsDetach: boolean;
  /** Tâches qui viennent de pages Notion, lues par notion-watcher.ts (notion-http.ts). */
  notion: boolean;
  /** Logo de chaque connecteur de discussion, devant ses liens dans la page (`modules.<connecteur>.logo`, chatLogo).
   *  Une clé par connecteur allumé qui en a un : `teams`, `notion`. */
  logos: Record<string, string>;
  /** Connecteur vers l'outil de tickets du poste (tickets.ts). */
  tickets: TicketsModule | null;
  quota: { file: string; probe?: boolean } | null;
  automations: AutomationDef[];
  deployments: { file: string } | null;
  /** Journal des gestes engageants des sessions, tenu par un outil du poste (gestures.ts). */
  gestures: { file: string } | null;
  workflows: WorkflowsModule | null;
  /** Collègues à qui transférer un sujet, et qui peuvent en déposer un ici (team.ts). */
  team: TeamModule | null;
  /** Environnements de test par branche, lus sur la sortie d'une commande du poste (environments.ts). */
  environments: EnvironmentsModule | null;
  /** Étape, plan et livrables des sessions qui travaillent sous AI-DLC (aidlc.ts). */
  aidlc: AidlcModule | null;
  /** État des feature flags que les sessions concernent, lu sur la sortie d'une commande du poste (flags.ts). */
  flags: FlagsModule | null;
  /** Niveau de risque écrit dans la description des pull requests des sessions (risk.ts). */
  risk: RiskModule | null;
  /** Tableaux de suivi de ce que les sessions ont livré, lus sur la sortie d'une commande du poste (tracking.ts). */
  tracking: TrackingModule | null;
  /** Commandes du poste lancées quand le serveur notifie (events.ts) ; liste vide : module éteint. */
  events: EventEntry[];
  /** Notifications poussées vers les navigateurs abonnés, page fermée (push.ts) ; null : module éteint. */
  push: PushModule | null;
  /** Recherche par un serveur Typesense (search-remote.ts) ; null : la recherche locale seule. */
  search: SearchModule | null;
  /** Outils en ligne de commande dont la connexion est vérifiée (connections.ts) ; liste vide : module éteint. */
  connections: ConnectionDef[];
  /** Demandes courtes rédigées par un modèle, sans session (prompts.ts) ; null : module éteint. */
  prompts: PromptsModule | null;
  /** Mesures du poste envoyées à Datadog, et tableau de bord de la vue « Postes » (datadog.ts) ; null : module éteint. */
  datadog: DatadogModule | null;
  /** Bandeau des interlocuteurs : leur disponibilité Teams, leur photo, l'appel d'un clic (presence.ts) ; null : module éteint. */
  presence: PresenceModule | null;
  /** Tâches sans terminal lancées à la demande (headless.ts) ; null : module éteint. */
  headless: HeadlessModule | null;
}
export const NO_MODULES: Modules = { launcher: null, launcherHost: null, teams: false, teamsDetach: false, notion: false, logos: {}, tickets: null, quota: null, automations: [], deployments: null, gestures: null, workflows: null, team: null, environments: null, aidlc: null, flags: null, risk: null, tracking: null, events: [], push: null, connections: [], search: null, prompts: null, datadog: null, presence: null, headless: null };

/** Ce que la page reçoit (`/api/state.modules`) : allumé ou non, jamais un chemin. `launcher` : ici, ou sur le poste
 *  que `launcherHost` nomme (l'état le dit à part : `launcherHost`). */
export const modulesView = (m: Modules): Record<string, boolean> =>
  ({ launcher: !!m.launcher || !!m.launcherHost, teams: m.teams, notion: m.notion, tickets: !!m.tickets, quota: !!m.quota, automations: m.automations.length > 0, deployments: !!m.deployments, gestures: !!m.gestures, workflows: !!m.workflows, team: !!m.team, environments: !!m.environments, aidlc: !!m.aidlc, flags: !!m.flags, risk: !!m.risk, tracking: !!m.tracking, events: m.events.length > 0, push: !!m.push, connections: m.connections.length > 0, search: !!m.search, prompts: !!m.prompts, datadog: !!m.datadog, presence: !!m.presence, headless: !!m.headless });

export interface PathEnv { home: string; localAppData: string; temp: string }

/** `~`, %USERPROFILE%, %LOCALAPPDATA% et %TEMP% en tête ou dans un chemin ; rien d'autre n'est développé. */
export function expandPath(p: string, env: PathEnv): string {
  let s = p.replace(/%USERPROFILE%/gi, env.home).replace(/%LOCALAPPDATA%/gi, env.localAppData).replace(/%TEMP%/gi, env.temp);
  if (s === '~') s = env.home; else if (/^~[\\/]/.test(s)) s = join(env.home, s.slice(2));
  return s;
}

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null);
const absPath = (v: unknown, env: PathEnv): string => { if (typeof v !== 'string' || !v.trim()) return ''; const p = expandPath(v.trim(), env); return isAbsolute(p) ? p : ''; };

export { ticketPattern } from './tickets.ts';

const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[\r\n]+/g, ' ').trim().slice(0, max) : '');
/** Arguments d'un ordre : 20 chaînes au plus, sans saut de ligne ni guillemet (ils iraient tels quels à `python`). */
function orderArgs(v: unknown): string[] | null {
  if (!Array.isArray(v) || v.length > 20) return null;
  return v.every((a) => typeof a === 'string' && a.length > 0 && a.length <= 200 && !/[\r\n"]/.test(a)) ? v as string[] : null;
}
/** `session` d'un ordre : un dossier absolu et un premier message (4000 caractères, sauts de ligne gardés) ; sinon null. */
function orderSession(v: unknown, env: PathEnv): { cwd: string; prompt: string } | null {
  const o = obj(v); if (!o) return null;
  const cwd = absPath(o.cwd, env); const prompt = typeof o.prompt === 'string' ? o.prompt.trim() : '';
  return cwd && prompt && prompt.length <= 4000 ? { cwd, prompt } : null;
}
/** Les heures et les jours d'un automate joué par le serveur. Une heure mal écrite, un jour hors 1-7 ou un jour du mois
 *  hors 1-31 sont ignorés ; 12 heures par jour au plus. */
function parseSlots(r: Record<string, unknown>): AutomationSlots {
  const at = new Set<number>();
  if (Array.isArray(r.at)) for (const x of r.at.slice(0, 12)) {
    const m = typeof x === 'string' ? /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(x.trim()) : null;
    if (m) at.add(Number(m[1]) * 60 + Number(m[2]));
  }
  const days = new Set<number>();
  if (Array.isArray(r.days)) for (const x of r.days) if (typeof x === 'number' && Number.isInteger(x) && x >= 1 && x <= 7) days.add(x);
  const monthDays = new Set<number>();
  if (Array.isArray(r.monthDays)) for (const x of r.monthDays) if (typeof x === 'number' && Number.isInteger(x) && x >= 1 && x <= 31) monthDays.add(x);
  const sorted = (s: Set<number>): number[] => [...s].sort((a, b) => a - b);
  return { at: sorted(at), days: sorted(days), monthDays: sorted(monthDays) };
}
/** `deliveries` d'un automate : au moins une personne et un dépôt bien décrits, sinon null. 10 personnes, 10 dépôts,
 *  5 comptes ou adresses par personne au plus ; un nom ou un dépôt déjà vu est ignoré. */
export function parseDeliveries(v: unknown): AutomationDeliveries | null {
  const d = obj(v); if (!d) return null;
  const people: DeliveryPerson[] = []; const repos: DeliveryRepo[] = [];
  if (Array.isArray(d.people)) for (const x of d.people.slice(0, 10)) {
    const p = obj(x); const name = text(p?.name, 40);
    const authors = Array.isArray(p?.authors) ? p.authors.slice(0, 5).map((a) => text(a, 120).toLowerCase()).filter((a) => /^[^\s"]+$/.test(a)) : [];
    if (name && authors.length && !people.some((y) => y.name === name)) people.push({ name, authors });
  }
  if (Array.isArray(d.repos)) for (const x of d.repos.slice(0, 10)) {
    const r = obj(x); const repo = text(r?.repo, 140);
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || repos.some((y) => y.repo.toLowerCase() === repo.toLowerCase())) continue;
    const branch = text(r?.branch, 120);
    repos.push({ repo, branch: /^[\w./-]*$/.test(branch) ? branch : '', environment: text(r?.environment, 120) });
  }
  if (!people.length || !repos.length) return null;
  const n = typeof d.lookbackDays === 'number' && Number.isFinite(d.lookbackDays) ? Math.min(Math.max(Math.round(d.lookbackDays), 1), 60) : 14;
  return { people, repos, ...parseSlots(d), lookbackDays: n };
}
/** `run` d'un automate : un fichier de prompt et un dossier en chemins absolus, sinon null (l'automate reste lu, sans
 *  être lancé). Une heure mal écrite, un jour hors 1-7 ou un jour du mois hors 1-31 sont ignorés ; 12 heures par jour, 40 options au plus. */
export function parseRun(v: unknown, env: PathEnv): AutomationRun | null {
  const r = obj(v); if (!r) return null;
  const promptFile = absPath(r.promptFile, env); const cwd = absPath(r.cwd, env);
  if (!promptFile || !cwd) return null;
  const args = Array.isArray(r.args) && r.args.length <= 40 && r.args.every((a) => typeof a === 'string' && a.length > 0 && a.length <= 400 && !/[\r\n\0]/.test(a)) ? r.args as string[] : [];
  const t = typeof r.timeoutMinutes === 'number' && Number.isFinite(r.timeoutMinutes) ? Math.min(Math.max(Math.round(r.timeoutMinutes), 1), 240) : 30;
  return { promptFile, cwd, ...parseSlots(r),
    model: typeof r.model === 'string' && /^[\w.[\]-]{1,60}$/.test(r.model.trim()) ? r.model.trim() : '', args, timeoutMinutes: t };
}
/** `health` d'un automate : une clé simple et au moins une valeur rangée (10 par liste, 40 caractères) ; sinon null. */
export function parseHealth(v: unknown): AutomationHealth | null {
  const h = obj(v); if (!h || typeof h.field !== 'string' || !/^[A-Za-z_][\w-]{0,39}$/.test(h.field) || h.field === 'pass') return null;
  const list = (x: unknown): string[] => (Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string' && s.length > 0 && s.length <= 40).slice(0, 10) : []);
  const out = { field: h.field, ok: list(h.ok), warn: list(h.warn), error: list(h.error) };
  return out.ok.length + out.warn.length + out.error.length ? out : null;
}
/** Un automate n'est gardé que bien décrit (id, libellé, historique en chemin absolu) ; ses ordres, que s'il a une commande. */
export function parseAutomations(v: unknown, env: PathEnv): AutomationDef[] {
  if (!Array.isArray(v)) return [];
  const out: AutomationDef[] = []; const seen = new Set<string>();
  for (const x of v.slice(0, 20)) {
    const a = obj(x); if (!a) continue;
    const id = typeof a.id === 'string' ? a.id : ''; const label = text(a.label, 60); const history = absPath(a.history, env);
    if (!ID.test(id) || seen.has(id) || !label || !history) continue;
    seen.add(id);
    const cli = absPath(a.cli, env);
    const runs = absPath(a.runs, env); const run = runs ? parseRun(a.run, env) : null;
    const deliveries = runs && !run ? parseDeliveries(a.deliveries) : null;
    const orders: AutomationOrder[] = []; const oseen = new Set<string>();
    if (Array.isArray(a.orders)) {
      for (const y of a.orders.slice(0, 6)) {
        const o = obj(y); const oid = typeof o?.id === 'string' ? o.id : ''; const ol = text(o?.label, 40);
        const session = orderSession(o?.session, env); const args = session ? [] : cli ? orderArgs(o?.args) : null;
        if (!o || !ID.test(oid) || oseen.has(oid) || !ol || !args || ((run || deliveries) && oid === 'run')) continue;   // « run » : l'ordre que le serveur ajoute lui-même
        oseen.add(oid); orders.push({ id: oid, label: ol, args, session, confirm: typeof o.confirm === 'string' ? o.confirm.trim().slice(0, 400) : '' });   // texte de confirm() : sauts de ligne gardés
      }
    }
    const every = typeof a.everyMinutes === 'number' && Number.isFinite(a.everyMinutes) && a.everyMinutes >= 1 && a.everyMinutes <= 7 * 24 * 60 ? a.everyMinutes : null;
    out.push({ id, label, icon: text(a.icon, 8), history, runs, cli, run, ...(deliveries ? { deliveries } : {}), sessionCwd: absPath(a.sessionCwd, env),
      python: typeof a.python === 'string' && a.python.trim() ? a.python.trim() : 'python', everyMinutes: every, orders, health: parseHealth(a.health) });
  }
  return out;
}

/** Valeurs d'une option dans des `args` de `claude` : `--opt v`, `--opt=v`, et les valeurs qui suivent tant qu'elles ne
 *  sont pas une autre option (`--tools Read Grep`). null : l'option n'y est pas ; [] : elle y est, sans valeur. PURE. */
export function argValues(args: string[], ...names: string[]): string[] | null {
  let out: string[] | null = null;
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!; const eq = a.startsWith('--') ? a.indexOf('=') : -1; const name = eq > 0 ? a.slice(0, eq) : a;
    if (!names.includes(name)) continue;
    out ??= [];
    if (eq > 0) { out.push(a.slice(eq + 1)); continue; }
    while (i + 1 < args.length && !args[i + 1]!.startsWith('-')) out.push(args[++i]!);
  }
  return out;
}
/** Options que le serveur pose lui-même au lancement d'une tâche (headless.ts, `taskArgs`) : un type ne les redit pas. */
export const HEADLESS_OWN = ['-p', '--print', '--output-format', '--session-id', '--json-schema', '--resume', '-r', '--continue', '-c', '--model'];
/** Options qui sautent les permissions : jamais dans une tâche. */
const HEADLESS_SKIP = ['--dangerously-skip-permissions', '--allow-dangerously-skip-permissions'];
const bypassMode = (m: string): boolean => m.trim().toLowerCase() === 'bypasspermissions';
/** Modes de permission qu'une tâche peut recevoir d'office (`sessionPermissionMode`) : ceux de la CLI (perm-mode.ts),
 *  sauf celui qui saute les permissions. */
export const HEADLESS_MODES = ['auto', 'default', 'acceptEdits', 'plan', 'dontAsk'] as const;
/** Une ligne d'options (`claudeArgs`) découpée comme un terminal le ferait : aux blancs, les guillemets simples ou
 *  doubles gardant un argument entier. PURE. */
export function splitArgs(line: string): string[] {
  const out: string[] = [];
  for (const m of line.matchAll(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g)) out.push(m[0].replace(/"([^"]*)"|'([^']*)'/g, (_x, a: string | undefined, b: string | undefined) => a ?? b ?? ''));
  return out;
}
/** `args` sans les options `names` ni leurs valeurs (lues comme `argValues` les lit). PURE. */
export function dropArgs(args: string[], names: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!; const eq = a.startsWith('--') ? a.indexOf('=') : -1;
    if (!names.includes(eq > 0 ? a.slice(0, eq) : a)) { out.push(a); continue; }
    if (eq < 0) while (i + 1 < args.length && !args[i + 1]!.startsWith('-')) i++;
  }
  return out;
}
/** `args` avec un mode de permission : les siens s'ils en posent un (`--permission-mode`, `--permission-prompts`),
 *  sinon `--permission-mode <mode>` à la suite — sans mode, personne ne répondrait à une demande d'accord et chaque
 *  appel qui en demande un serait refusé. PURE. */
export function withPermissionMode(args: string[], mode: string): string[] {
  return argValues(args, '--permission-mode', '--permission-prompts') !== null ? args : [...args, '--permission-mode', mode];
}
/** Options du type « Comme une session » : celles d'une session ouverte depuis la page (`claudeArgs`, la ligne du
 *  réglage du poste), plus le mode de permission `mode` si la ligne n'en pose pas. En sont retirées les options que
 *  le serveur pose lui-même (`--model` seulement quand la demande en choisit un : sinon celui de la ligne vaut) et
 *  celles qui sautent les permissions — une tâche ne les saute jamais, le mode `mode` prend alors leur place. PURE. */
export function headlessSessionArgs(claudeArgs: string, mode: string, model = ''): string[] {
  let a = dropArgs(splitArgs(claudeArgs), [...HEADLESS_OWN.filter((o) => o !== '--model' || !!model), ...HEADLESS_SKIP]);
  const pm = argValues(a, '--permission-mode');
  if (pm && (!pm.some((m) => m.trim()) || pm.some(bypassMode))) a = dropArgs(a, ['--permission-mode']);
  return withPermissionMode(a, mode);
}
/** Pourquoi les `args` d'un type de tâche sont refusés, null s'ils passent. Une tâche a les droits d'une session
 *  ouverte depuis la page (révision du 22/12/2026) : un type n'a plus à nommer ses outils ni à fermer la liste des
 *  serveurs MCP — il peut toujours le faire (`--restricted`, `--tools`, `--strict-mcp-config`). Restent refusées :
 *  les permissions sautées, qu'une session ouverte depuis la page ne saute pas non plus, et les options que le
 *  serveur pose lui-même. PURE. */
export function headlessArgsRefusal(args: string[]): string | null {
  const has = (...n: string[]): boolean => argValues(args, ...n) !== null;
  for (const o of HEADLESS_SKIP) if (has(o)) return `${o} : une tâche ne saute jamais les permissions`;
  const mode = argValues(args, '--permission-mode');
  if (mode?.some(bypassMode)) return '--permission-mode bypassPermissions : une tâche ne saute jamais les permissions';
  for (const o of HEADLESS_OWN) if (has(o)) return `${o} : cette option est posée par le serveur${o === '--model' ? ' (réglage `model` du type)' : ''}`;
  if (mode !== null && !mode.some((m) => m.trim())) return '--permission-mode sans valeur';
  return null;
}
/** Le premier type intégré, « Comme une session » : les réglages, les outils et les connecteurs du poste, dans un
 *  dossier au choix. Ses options se calculent au lancement (`headlessSessionArgs` : `claudeArgs` est relu à chaud) ;
 *  `args` n'en garde que le mode de permission. */
export const HEADLESS_SESSION: HeadlessKind = { id: 'session', label: 'Comme une session', icon: '🧑‍💻', promptFile: '', cwd: '', cwdChoice: true, model: '',
  args: ['--permission-mode', 'auto'], timeoutMinutes: 60, can: 'agit sans qu’on la voie : elle écrit, lance des commandes et appelle les connecteurs du poste', builtin: true };
/** Le second type intégré : des fichiers à lire dans un dossier au choix, rien d'autre — ni écriture, ni commande, ni
 *  serveur MCP, ni réglage du poste. */
export const HEADLESS_READ: HeadlessKind = { id: 'read', label: 'Libre, lecture seule', icon: '🔎', promptFile: '', cwd: '', cwdChoice: true, model: '',
  args: ['--restricted', '--tools', 'Read,Grep,Glob', '--strict-mcp-config', '--permission-prompts', 'none'], timeoutMinutes: 15, can: 'lire les fichiers du dossier choisi, rien d’autre', builtin: true };
/** Module « headless » : null s'il n'est pas déclaré. Un type mal décrit ou dont les options ne passent pas le
 *  contrôle est écarté, avec sa raison, sans éteindre les autres ; 20 types au plus. Un type déclaré sans option de
 *  permission reçoit le mode du type « Comme une session » (`sessionPermissionMode`). PURE. */
export function parseHeadless(v: unknown, env: PathEnv): HeadlessModule | null {
  const h = obj(v); if (!h) return null;
  const asked = h.sessionPermissionMode; const sessionMode = HEADLESS_MODES.find((m) => typeof asked === 'string' && m.toLowerCase() === asked.trim().toLowerCase()) ?? 'auto';
  const sessionModeWhy = asked === undefined || (typeof asked === 'string' && sessionMode.toLowerCase() === asked.trim().toLowerCase()) ? '' : `un mode parmi ${HEADLESS_MODES.join(', ')} (jamais celui qui saute les permissions) : \`auto\` est gardé`;
  const kinds: HeadlessKind[] = [{ ...HEADLESS_SESSION, args: ['--permission-mode', sessionMode] }, { ...HEADLESS_READ, args: [...HEADLESS_READ.args] }]; const refused: { id: string; why: string }[] = []; const seen = new Set<string>(['session', 'read']);
  const list = Array.isArray(h.kinds) ? h.kinds.slice(0, 20) : [];
  list.forEach((x, n) => {
    const k = obj(x); const id = typeof k?.id === 'string' ? k.id : ''; const name = ID.test(id) ? id : `kinds[${n}]`;
    const no = (why: string): void => { refused.push({ id: name, why }); };
    if (!k || !ID.test(id)) return no('`id` : minuscules, chiffres et « - », 40 caractères au plus');
    if (seen.has(id)) return no(id === 'read' || id === 'session' ? `\`${id}\` est un type intégré` : 'identifiant déjà pris');
    seen.add(id);
    const label = text(k.label, 60); if (!label) return no('`label` manquant');
    const cwd = absPath(k.cwd, env); const cwdChoice = k.cwdChoice === true;
    if (k.cwd !== undefined && !cwd) return no('`cwd` : un chemin absolu');
    if (!cwd && !cwdChoice) return no('ni `cwd` ni `cwdChoice` : le type n’a pas de dossier');
    const promptFile = absPath(k.promptFile, env); if (k.promptFile !== undefined && !promptFile) return no('`promptFile` : un chemin absolu');
    if (!Array.isArray(k.args) || k.args.length > 40 || !k.args.every((a) => typeof a === 'string' && a.length > 0 && a.length <= 400 && !/[\r\n\0]/.test(a))) return no('`args` : une liste de 40 options au plus, sans saut de ligne');
    const why = headlessArgsRefusal(k.args as string[]); if (why) return no(why);
    if (k.model !== undefined && !(typeof k.model === 'string' && /^[\w.[\]-]{1,60}$/.test(k.model.trim()))) return no('`model` invalide');
    const t = typeof k.timeoutMinutes === 'number' && Number.isFinite(k.timeoutMinutes) ? Math.min(Math.max(Math.round(k.timeoutMinutes), 1), 240) : 30;
    kinds.push({ id, label, icon: text(k.icon, 8), promptFile, cwd, cwdChoice, model: typeof k.model === 'string' ? k.model.trim() : '', args: withPermissionMode(k.args as string[], sessionMode), timeoutMinutes: t, can: text(k.can, 200), builtin: false });
  });
  return { root: absPath(h.root, env), kinds, refused, sessionMode, ...(sessionModeWhy ? { sessionModeWhy } : {}) };
}

/** Logo d'un connecteur de discussion : une image (adresse https:, ou data:image/… de 64 Ko au plus) ou un texte
 *  court (un emoji, 8 caractères). '' : pas de logo, ou une valeur qui n'est ni l'un ni l'autre. PURE. */
export function chatLogo(v: unknown): string {
  if (typeof v !== 'string') return '';
  const s = v.trim();
  if (/^https:\/\//i.test(s)) { try { return s.length <= 2000 && !/\s/.test(s) ? new URL(s).href : ''; } catch { return ''; } }
  if (/^data:image\//i.test(s)) return /^data:image\/(png|gif|jpeg|webp|svg\+xml|x-icon|vnd\.microsoft\.icon)(;[^,\s]*)?,[^\s"'<>]+$/i.test(s) && s.length <= 65536 ? s : '';
  if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return '';   // une autre adresse (http:, javascript:…) : rien
  return text(s, 8);
}

export function parseModules(raw: unknown, env: PathEnv): Modules {
  const m = obj(obj(raw)?.modules); if (!m) return { ...NO_MODULES };
  const out: Modules = { ...NO_MODULES };
  out.automations = parseAutomations(m.automations, env);
  const l = obj(m.launcher); const root = l ? absPath(l.root, env) : '';
  if (l && root) out.launcher = { root, cli: absPath(l.cli, env), python: typeof l.python === 'string' && l.python.trim() ? l.python.trim() : 'python', cardsApi: absPath(l.cardsApi, env), abandonReasons: parseAbandonReasons(l.abandonReasons), takeoverNote: typeof l.takeoverNote === 'string' ? l.takeoverNote.trim().slice(0, 2000) : '', hiddenRequesters: parseAbandonReasons(l.hiddenRequesters, 50, 120) };
  else if (l) { const h = typeof l.host === 'string' ? l.host.trim().toLowerCase() : ''; if (PEER_NAME.test(h)) out.launcherHost = h; }
  out.teams = obj(m.teams)?.enabled === true;
  out.teamsDetach = out.teams && obj(m.teams)?.detachNewSubject === true;
  out.logos = {}; const tl = out.teams ? chatLogo(obj(m.teams)?.logo) : ''; if (tl) out.logos.teams = tl;
  out.notion = obj(m.notion)?.enabled === true;
  const nl = out.notion ? chatLogo(obj(m.notion)?.logo) : ''; if (nl) out.logos.notion = nl;
  out.tickets = parseTickets(m.tickets);
  // quota : { "source": "usage-probe" } = la sonde intégrée (usage-probe.ts) écrit et lit son propre relevé ;
  // sinon { "file": … } = relevé d'un collecteur extérieur (forme historique, toujours lue).
  const q = obj(m.quota);
  if (q && q.source === 'usage-probe') out.quota = { file: join(env.localAppData, 'sessions-desk', 'usage-probe.json'), probe: true };
  else { const file = q ? absPath(q.file, env) : ''; if (file) out.quota = { file }; }
  const dep = absPath(obj(m.deployments)?.file, env); if (dep) out.deployments = { file: dep };
  const ges = absPath(obj(m.gestures)?.file, env); if (ges) out.gestures = { file: ges };
  out.workflows = parseWorkflows(m.workflows);
  out.team = parseTeam(m.team);
  out.environments = parseEnvironments(m.environments);
  out.aidlc = parseAidlc(m.aidlc);
  out.flags = parseFlags(m.flags);
  out.risk = parseRisk(m.risk);
  out.tracking = parseTracking(m.tracking);
  out.events = parseEvents(m.events);
  out.push = parsePush(m.push);
  out.connections = parseConnections(m.connections);
  out.search = parseSearch(m.search, absPath(obj(m.search)?.keyFile, env));
  out.prompts = parsePrompts(m.prompts);
  out.datadog = parseDatadog(m.datadog, (v) => absPath(v, env));
  out.presence = out.teams ? parsePresence(m.presence) : null;
  out.headless = parseHeadless(m.headless, env);
  return out;
}

const httpUrl = (v: unknown): string => (typeof v === 'string' && /^https?:\/\/[^\s"'<>]+$/i.test(v.trim()) ? v.trim() : '');
export function parseUi(raw: unknown, env: PathEnv): UiConfig {
  const u = obj(obj(raw)?.ui); if (!u) return { ...NO_UI };
  // language : langue de la page sur ce poste ('en' ou 'fr') ; vide = celle du navigateur. Un choix fait dans la page l'emporte.
  const language = u.language === 'en' || u.language === 'fr' ? u.language : '';
  return { pathPrefix: absPath(u.pathPrefix, env), prUrl: httpUrl(u.prUrl), language, models: parseModels(u.models), quota: parseQuotaLevels(u.quota), vitals: parseVitalsLevels(u.vitals), context: parseContextLevels(u.context), shortcuts: parseShortcuts(u.shortcuts), mcpHidden: parseMcpHidden(u.mcpHidden), mcpLogos: parseMcpLogos(u.mcpLogos), autoSubmitAnswers: u.autoSubmitAnswers === true, accounts: parseUiAccounts(u.accounts) };
}

/** Clé `ui.mcpLogos` : le logo posé devant chaque serveur MCP dans la page — `{ "notion": "https://…/favicon.ico",
 *  "crm-*": "📇" }`. La clé est un motif du nom affiché, comme ceux de `ui.mcpHidden` (sans égard à la casse, `*` pour
 *  n'importe quelle suite de caractères ; « claude.ai » peut être omis) ; le premier motif qui correspond l'emporte. Le
 *  logo est validé comme celui d'un connecteur (chatLogo : https:, data:image/ ou texte court). 50 entrées au plus ;
 *  une entrée invalide ou en double est ignorée sans éteindre les autres. Affichage seulement. */
export interface McpLogo { match: string; logo: string }
export function parseMcpLogos(v: unknown): McpLogo[] {
  const o = obj(v); if (!o) return [];
  const out: McpLogo[] = [];
  for (const [k, x] of Object.entries(o)) {
    if (out.length >= 50) break;
    const match = k.replace(/[\u0000-\u001f\u007f]/g, '').trim(), logo = chatLogo(x);
    if (!match || match.length > 100 || !logo || out.some((e) => e.match.toLowerCase() === match.toLowerCase())) continue;
    out.push({ match, logo });
  }
  return out;
}

/** Clé `ui.accounts` : le nom court et la couleur sous lesquels la page montre un compte Claude —
 *  `[{ "account": "moi@example.com", "name": "pro", "color": "#2563eb" }]`. `account` : l'adresse du compte, rendue en
 *  minuscules ; `name` : 20 caractères au plus ; `color` : `#rgb` ou `#rrggbb`. L'un des deux suffit. 20 comptes au
 *  plus ; une entrée invalide ou en double est ignorée sans éteindre les autres. Affichage seulement. */
export interface AccountLook { account: string; name: string; color: string }
export function parseUiAccounts(v: unknown): AccountLook[] {
  if (!Array.isArray(v)) return [];
  const out: AccountLook[] = [];
  for (const x of v.slice(0, 20)) {
    const o = obj(x), account = typeof o?.account === 'string' ? o.account.trim().toLowerCase() : '';
    if (!o || account.length > 254 || !/^[^\s@'"`;]+@[^\s@'"`;]+$/.test(account) || out.some((e) => e.account === account)) continue;
    const name = typeof o.name === 'string' ? o.name.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 20) : '';
    const color = typeof o.color === 'string' && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(o.color.trim()) ? o.color.trim().toLowerCase() : '';
    if (name || color) out.push({ account, name, color });
  }
  return out;
}

/** `ui.models` : 30 entrées au plus ; une entrée sans `match` ou sans coût positif est ignorée. Liste absente,
 *  vide ou entièrement fausse ⇒ la table par défaut (jamais une page sans repère de coût). */
export function parseModels(v: unknown): ModelCost[] {
  if (!Array.isArray(v)) return [...DEFAULT_MODELS];
  const txt = (x: unknown, n: number): string => (typeof x === 'string' ? x.trim().slice(0, n) : '');
  const out: ModelCost[] = [];
  for (const e of v.slice(0, 30)) {
    const o = obj(e); if (!o) continue;
    const match = txt(o.match, 60).toLowerCase(), cost = Number(o.cost);
    if (!match || !Number.isFinite(cost) || cost <= 0 || cost > 1000) continue;
    out.push({ match, label: txt(o.label, 30) || match, cost, note: txt(o.note, 120), offer: o.offer !== false });
  }
  return out.length ? out : [...DEFAULT_MODELS];
}

/** `ui.quota` : { "warn": 75, "alert": 90 } — entiers de 1 à 100, `warn` < `alert` ; sinon les valeurs par défaut. */
export function parseQuotaLevels(v: unknown): QuotaLevels {
  const o = obj(v); const pct = (x: unknown, d: number): number => (typeof x === 'number' && Number.isInteger(x) && x >= 1 && x <= 100 ? x : d);
  const warn = pct(o?.warn, DEFAULT_QUOTA.warn), alert = pct(o?.alert, DEFAULT_QUOTA.alert);
  return warn < alert ? { warn, alert } : { ...DEFAULT_QUOTA };
}

/** `ui.vitals` : Go libres, de 1 à 4096 ; pour chaque paire, alerte < avertissement, sinon la paire par défaut. */
export function parseVitalsLevels(v: unknown): VitalsLevels {
  const o = obj(v); const gb = (x: unknown, d: number): number => (typeof x === 'number' && Number.isFinite(x) && x >= 1 && x <= 4096 ? x : d);
  const pair = (warn: unknown, alert: unknown, dw: number, da: number): [number, number] => { const w = gb(warn, dw), a = gb(alert, da); return a < w ? [w, a] : [dw, da]; };
  const [commitWarnGb, commitAlertGb] = pair(o?.commitWarnGb, o?.commitAlertGb, DEFAULT_VITALS.commitWarnGb, DEFAULT_VITALS.commitAlertGb);
  const [diskWarnGb, diskAlertGb] = pair(o?.diskWarnGb, o?.diskAlertGb, DEFAULT_VITALS.diskWarnGb, DEFAULT_VITALS.diskAlertGb);
  return { commitWarnGb, commitAlertGb, diskWarnGb, diskAlertGb };
}

/** Délais du serveur (clé `delays`) : chacun facultatif ; l'option de même rôle en ligne de commande passe avant. */
export interface Delays { notifyAfterSeconds?: number; notifyDoneAfterMinutes?: number; notifyOwedAfterMinutes?: number; closedDays?: number }
export function parseDelays(raw: unknown): Delays {
  const o = obj(obj(raw)?.delays); if (!o) return {};
  const n = (x: unknown, max: number): number | undefined => (typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= max ? x : undefined);
  const out: Delays = {};
  const a = n(o.notifyAfterSeconds, 3600), b = n(o.notifyDoneAfterMinutes, 24 * 60), c = n(o.closedDays, 365);
  if (a !== undefined) out.notifyAfterSeconds = a;
  if (b !== undefined) out.notifyDoneAfterMinutes = b;
  if (c !== undefined) out.closedDays = c;
  // Rappel d'une réponse attendue (owed-remind.ts) : 0 ou absent, jamais.
  const d = n(o.notifyOwedAfterMinutes, 7 * 24 * 60);
  if (d !== undefined) out.notifyOwedAfterMinutes = d;
  return out;
}
/** Clé `tailscaleExe` : chemin absolu de tailscale.exe, ou "" pour couper l'accès distant. Absente ou invalide ⇒ undefined. */
export function parseTailscale(raw: unknown, env: PathEnv): string | undefined {
  const v = obj(raw)?.tailscaleExe; if (v === '') return ''; if (typeof v !== 'string') return undefined;
  return absPath(v, env) || undefined;
}
/** Clé `editor` : le programme qui ouvre un fichier depuis sa fenêtre — `["<chemin absolu>", "<argument>"…]`, 12 chaînes
 *  de 400 caractères au plus, sans caractère de contrôle. `{path}` dans un argument est remplacé par le chemin du
 *  fichier ; sans lui, le chemin est ajouté à la fin (files.ts : editorArgs). Absente ou invalide ⇒ null : pas de bouton. */
export function parseEditor(raw: unknown, env: PathEnv): string[] | null {
  const v: unknown = obj(raw)?.editor;
  if (!Array.isArray(v) || !v.length || v.length > 12) return null;
  const parts = v.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 400 && ![...x].some((c) => c.charCodeAt(0) < 32));
  if (parts.length !== v.length) return null;
  const exe = absPath(parts[0], env);
  return exe ? [exe, ...parts.slice(1)] : null;
}

/** Clé `newSession.folders` : dossiers déclarés du formulaire « Nouvelle session ». Chemins absolus seulement (`~`,
 *  %USERPROFILE%… développés), sans « ; » ni « " » (ils couperaient la ligne de commande de Windows Terminal),
 *  50 au plus, doublons retirés (casse ignorée) ; une entrée invalide est ignorée sans éteindre les autres. */
export function parseNewSessionFolders(raw: unknown, env: PathEnv): string[] {
  const v = obj(obj(raw)?.newSession)?.folders; if (!Array.isArray(v)) return [];
  const out: string[] = [], seen = new Set<string>();
  for (const x of v.slice(0, 50)) {
    let p = absPath(x, env); if (!p || /[;"\r\n]/.test(p)) continue;
    if (p.length > 3) p = p.replace(/[\\/]+$/, '');
    const k = p.toLowerCase(); if (!seen.has(k)) { seen.add(k); out.push(p); }
  }
  return out;
}

/** Clé `newSession.accounts` : le compte Claude ATTENDU dans un dossier —
 *  `[{ "account": "moi@example.com", "folders": ["C:\\code\\mon-depot"] }]`. Un dossier vaut pour tout ce qu'il
 *  contient. Rien n'est empêché : le formulaire « Nouvelle session » prévient avant de lancer sous un autre compte
 *  (usage.ts, expectedAccount). 20 comptes et 50 dossiers par compte au plus ; une entrée invalide est ignorée sans
 *  éteindre les autres. Rendu à plat : une règle par dossier. */
export interface AccountRule { account: string; folder: string }
export function parseNewSessionAccounts(raw: unknown, env: PathEnv): AccountRule[] {
  const v = obj(obj(raw)?.newSession)?.accounts; if (!Array.isArray(v)) return [];
  const out: AccountRule[] = [], seen = new Set<string>();
  for (const x of v.slice(0, 20)) {
    const o = obj(x), account = typeof o?.account === 'string' ? o.account.trim() : '';
    if (!o || account.length > 254 || !/^[^\s@'"`;]+@[^\s@'"`;]+$/.test(account) || !Array.isArray(o.folders)) continue;
    for (const f of o.folders.slice(0, 50)) {
      let p = absPath(f, env); if (!p) continue;
      if (p.length > 3) p = p.replace(/[\\/]+$/, '');
      const k = p.toLowerCase(); if (!seen.has(k)) { seen.add(k); out.push({ account, folder: p }); }
    }
  }
  return out;
}

/** Options passées à `claude` au lancement d'une session : une ligne de 200 caractères au plus, sans « ; » (qui
 *  couperait la ligne de commande de Windows Terminal). Autre chose ⇒ null. */
export function claudeArgsOk(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > 200 || /[\r\n;]/.test(v)) return null;
  return v.trim();
}
/** Clé de premier niveau `claudeArgs` : absente ou refusée ⇒ aucune option (défaut de la version publique). */
export const parseClaudeArgs = (raw: unknown): string => claudeArgsOk(obj(raw)?.claudeArgs) ?? '';

/** Fichier de configuration du poste, lu une fois : `modules`, `ui` et `claudeArgs`. */
/** Vocabulaire des axes fermés des tags (domaines, outils, thèmes) : section `tagger` (domains, tools[].v, themes — un
 *  nom ou { v }). « Autre » n'en est pas. */
export interface TagVocab { domaines: string[]; outils: string[]; themes: string[] }
export function parseTagVocab(raw: unknown): TagVocab {
  const t = obj(obj(raw)?.tagger); if (!t) return { domaines: [], outils: [], themes: [] };
  const domaines = Array.isArray(t.domains) ? t.domains.filter((x): x is string => typeof x === 'string' && x !== 'Autre') : [];
  const outils = Array.isArray(t.tools) ? t.tools.map((r) => obj(r)?.v).filter((x): x is string => typeof x === 'string') : [];
  const themes = Array.isArray(t.themes) ? t.themes.map((r) => (typeof r === 'string' ? r : obj(r)?.v)).filter((x): x is string => typeof x === 'string' && x.trim().length > 0 && x.length <= 60).map((x) => x.replace(/\s+/g, ' ').trim()) : [];
  return { domaines, outils, themes };
}

export interface Settings { modules: Modules; ui: UiConfig; claudeArgs: string; delays: Delays; tailscaleExe?: string; editor: string[] | null; tagVocab: TagVocab;
  /** Propositions de prompt lancées sans clic (auto-launch.ts). */
  autoLaunch: AutoLaunch;
  /** Sessions qui peuvent se fermer, fermées sans clic (auto-close.ts). */
  autoClose: AutoClose;
  autoReopen: AutoReopen;
  /** Sessions en retard d'une version de Claude Code, relancées sans clic (auto-restart.ts). */
  autoRestart: AutoRestart;
  /** Dossiers déclarés du formulaire « Nouvelle session » (parseNewSessionFolders). */
  newFolders: string[];
  /** Compte Claude attendu par dossier (parseNewSessionAccounts). */
  newAccounts: AccountRule[];
  /** Amorces du formulaire « Nouvelle session ». null : celle par défaut (commands.ts) ; [] : aucune. */
  newStarters: Starter[] | null;
  /** Autres postes du même propriétaire dont les sessions s'affichent ici (peers.ts). */
  peers: string[];
  /** Découverte des autres postes du propriétaire sur le tailnet (relay.ts, `parseMachines`). */
  peerDiscovery: boolean;
  /** Le dialogue de reprise sous un autre compte validé par le serveur (account-copy.ts). */
  autoAccountCopy: boolean;
  /** Fichier présent mais illisible (JSON invalide) : le message, avec la position. null : lu, ou absent. */
  error: string | null;
  /** Lu, mais pas conforme au schéma (config.schema.json) : une ligne par réglage ignoré ou refusé. */
  warnings: string[] }
export function loadSettings(file: string, env: PathEnv): Settings {
  const none = (error: string | null): Settings => ({ modules: { ...NO_MODULES }, ui: { ...NO_UI }, claudeArgs: '', editor: null, delays: {}, tagVocab: { domaines: [], outils: [], themes: [] }, autoLaunch: parseAutoLaunch(null), autoClose: parseAutoClose(null), autoReopen: parseAutoReopen(null), autoRestart: parseAutoRestart(null), newFolders: [], newAccounts: [], newStarters: null, peers: [], peerDiscovery: false, autoAccountCopy: false, error, warnings: [] });
  let text: string;
  try { text = readFileSync(file, 'utf8'); } catch { return none(null); }   // absent : rien d'allumé, ce n'est pas une erreur
  let raw: unknown;
  // Illisible : tout reste éteint, mais on le DIT (un seul fichier porte tous les modules : une virgule de trop les éteint tous).
  try { raw = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text); } catch (e) { return none(`${file} : ${(e as Error).message}`); }
  const ts = parseTailscale(raw, env);
  const modules = parseModules(raw, env), peers = parsePeers(raw), peerDiscovery = obj(raw)?.peerDiscovery === true;
  return { modules, ui: parseUi(raw, env), claudeArgs: parseClaudeArgs(raw), editor: parseEditor(raw, env), delays: parseDelays(raw), tagVocab: parseTagVocab(raw), autoLaunch: parseAutoLaunch(raw), autoClose: parseAutoClose(raw), autoReopen: parseAutoReopen(raw), autoRestart: parseAutoRestart(raw), newFolders: parseNewSessionFolders(raw, env), newAccounts: parseNewSessionAccounts(raw, env), newStarters: parseStarters(obj(obj(raw)?.newSession)?.starters), peers, peerDiscovery, autoAccountCopy: obj(raw)?.autoAccountCopy === true, error: null, warnings: [...configWarnings(raw), ...moduleWarnings(modules, { peers, peerDiscovery })], ...(ts !== undefined ? { tailscaleExe: ts } : {}) };
}
/** Modules allumés qui en attendent un autre pour bien faire. `net` : les autres postes que ce poste lit. PURE. */
export function moduleWarnings(m: Modules, net: { peers: string[]; peerDiscovery: boolean } = { peers: [], peerDiscovery: true }): string[] {
  const out: string[] = [];
  // Le lanceur écrit ses demandes par le module « tickets » : sans lui, une demande n'est qu'un numéro, sans lien.
  if (m.launcher && !m.tickets) out.push('modules.launcher : sans modules.tickets, les demandes du lanceur sont écrites par leur seul numéro et ne mènent à aucun ticket (renseigner modules.tickets.pattern, ref et url)');
  // Le lanceur d'un autre poste se lit par le relais : il faut que ce poste-là soit un de ceux qu'on lit.
  // Un type de tâche sans terminal refusé n'est pas proposé : on dit lequel, et pourquoi.
  if (m.headless?.sessionModeWhy) out.push(`modules.headless.sessionPermissionMode : ${m.headless.sessionModeWhy}`);
  for (const r of m.headless?.refused ?? []) out.push(`modules.headless.kinds, type « ${r.id} » refusé : ${r.why}`);
  if (m.launcherHost && !net.peerDiscovery && !net.peers.includes(m.launcherHost)) out.push(`modules.launcher.host : le poste « ${m.launcherHost} » n'est pas dans peers et peerDiscovery est éteint — le lanceur de ce poste ne sera pas lu`);
  return out;
}
/** Écarts au schéma, 20 au plus (au-delà : « … et N autres »). Le schéma illisible ne doit jamais empêcher de lire la config. */
export function configWarnings(raw: unknown): string[] {
  let lines: string[];
  try { lines = describe(validate(raw)); } catch (e) { return [`config.schema.json : ${(e as Error).message}`]; }
  return lines.length > 20 ? [...lines.slice(0, 20), `… et ${lines.length - 20} autres`] : lines;
}
export const loadModules = (file: string, env: PathEnv): Modules => loadSettings(file, env).modules;
