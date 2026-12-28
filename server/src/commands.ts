// COMMANDES « / » — ce que la page propose quand on tape « / » dans la zone de réponse, et la garde qui va avec.
//
// Une commande part comme n'importe quel message : la page tape la ligne dans la console, puis Entrée. Trois choses
// manquaient pour s'en servir sans le terminal :
//   - la LISTE : Claude Code ne publie nulle part les commandes d'une session interactive. On la reconstitue : les
//     commandes intégrées (table ci-dessous, à relire à chaque montée de version) + ce qui se lit sur le disque
//     (skills et commandes de l'utilisateur, du dossier de la session et de ses parents, des plugins activés) ;
//   - la GARDE : dans Claude Code, Entrée exécute la suggestion surlignée dès que les lettres tapées ressemblent à
//     un nom — « /mod » lance /model. Une commande absente de la liste est donc refusée, sauf demande explicite
//     (`force`) : la liste peut être en retard sur la session ;
//   - les AVERTISSEMENTS : ce qui ouvre un menu dans le terminal (`dialog`), ce qui ne se rattrape pas (`risky`),
//     ce qui change aussi le réglage par défaut des prochaines sessions (`persist`), ce qui s'exécute tout de
//     suite même pendant un tour (`immediate` ; le reste attend la fin du tour, en file).
import { open, readdir, readFile, stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { T } from './i18n.ts';
import { own, stripBom } from './util.ts';

/** `dialog` : 'always' = ouvre toujours un menu ; 'bare' = seulement sans argument (« /mcp » oui, « /mcp reconnect all » non). */
export interface SlashCommand {
  name: string; desc: string; args: string; source: 'builtin' | 'user' | 'project' | 'plugin';
  dialog: '' | 'bare' | 'always'; risky: boolean; persist: boolean; immediate: boolean;
  /** Formes prêtes à l'emploi, sans menu (« /mcp reconnect all »). */
  forms: string[];
  /** Premiers arguments que la commande reconnaît tels quels (« on », « off ») ; absent : aucun n'est connu ici.
   *  `closed` : elle n'en accepte pas d'autre — la page signale alors un premier argument qui n'en est pas. */
  choices?: string[]; closed?: boolean;
}
interface Builtin { n: string; fr: string; en: string; a?: string; d?: 'bare' | 'always'; r?: true; p?: true; i?: true; f?: string[]; al?: string[]; c?: string[]; cx?: true }

// Relevé sur Claude Code 2.1.358, d'après la page « Commands » de sa documentation : toutes les commandes du terminal,
// leurs autres noms (`al` : « /quit » pour /exit) et les skills livrés avec Claude Code (/ship, /simplify, /loop… :
// aucun fichier sur le disque). N'y sont pas : les commandes retirées et celles de l'application de bureau seule.
// `c` : les premiers arguments écrits tels quels dans `a` (pas les mots qui en décrivent un : « modèle », « nom ») ;
// `cx` : `a` n'est fait que d'eux, la commande n'en accepte pas d'autre.
// Une commande de la table peut manquer dans une session (offre, système, réglage) : Claude Code répond alors
// lui-même qu'il ne la connaît pas. Une commande qui manque ici n'est pas interdite : la page propose « Envoyer
// quand même ».
const BUILTINS: readonly Builtin[] = [
  { n: '/access', fr: 'Programmes de vérification auxquels ton compte participe', en: 'Verification programs your account is in', d: 'always' },
  { n: '/add-dir', fr: 'Ajouter un dossier de travail', en: 'Add a working directory', a: '<chemin>' },
  { n: '/advisor', fr: 'Modèle conseiller, consulté aux moments clés', en: 'Advisor model, consulted at key moments', a: '[modèle|off]', d: 'bare', c: ['off'] },
  { n: '/agents', fr: 'Sous-agents disponibles', en: 'Available subagents' },
  { n: '/artifact-capabilities', fr: 'Référence : ce qu’un artefact publié peut faire', en: 'Reference: what a published artifact can do' },
  { n: '/artifact-diagramming', fr: 'Conseils pour les schémas d’un artefact', en: 'Guidance for diagrams in an artifact' },
  { n: '/artifacts', fr: 'Artefacts : en rattacher un, l’ouvrir, copier son lien', en: 'Artifacts: attach one, open it, copy its link', d: 'always' },
  { n: '/auto-mode-setup', fr: 'Préparer les réglages du mode auto', en: 'Draft the auto mode settings' },
  { n: '/autocompact', fr: 'Seuil du compactage automatique', en: 'Auto-compact threshold', a: '[auto|<jetons>]', d: 'bare', c: ['auto'] },
  { n: '/autofix-pr', fr: 'Session cloud qui corrige la pull request de la branche', en: 'Cloud session that fixes the branch pull request', a: '[consigne]' },
  { n: '/background', fr: 'Détacher la session du terminal : elle continue en arrière-plan', en: 'Detach the session from the terminal: it goes on in the background', a: '[consigne]', r: true, al: ['/bg'] },
  { n: '/batch', fr: 'Grand changement découpé en lots menés en parallèle', en: 'Large change split into units run in parallel', a: '<consigne>' },
  { n: '/big-bets', fr: 'Session cloud qui cherche où gagner ou économiser le plus', en: 'Cloud session that looks for the biggest wins in money saved or made', a: '[domaine ou idée]' },
  { n: '/branch', fr: 'Bifurquer la conversation à ce point', en: 'Branch the conversation at this point', a: '[nom]' },
  { n: '/btw', fr: 'Question en aparté, sans interrompre le tour', en: 'Side question, without interrupting the turn', a: '[question]', i: true },
  { n: '/buddy', fr: 'Compagnon virtuel à côté de la zone de saisie', en: 'Virtual pet beside the message box' },
  { n: '/bug', fr: 'Signaler un bug ou partager la conversation', en: 'Report a bug or share the conversation', a: '[rapport]', d: 'always', al: ['/share'] },
  { n: '/cd', fr: 'Déplacer la session dans un autre dossier', en: 'Move the session to another directory', a: '<chemin>' },
  { n: '/changelog', fr: 'Notes de version, par version', en: 'Release notes, version by version', d: 'always', al: ['/release-notes'] },
  { n: '/chrome', fr: 'Réglages de Claude dans Chrome', en: 'Claude in Chrome settings', d: 'always' },
  { n: '/claude-api', fr: 'Référence de l’API Claude et du SDK Anthropic', en: 'Claude API and Anthropic SDK reference', a: '[question]' },
  { n: '/claude-approvals', fr: 'Règles d’approbation des pull requests', en: 'Pull request approval policy', a: '[demande]' },
  { n: '/claude-in-chrome', fr: 'Confier une tâche à Claude dans le navigateur', en: 'Have Claude do a task in the browser', a: '[tâche]' },
  { n: '/clear', fr: 'Effacer la conversation et repartir de zéro', en: 'Clear the conversation and start over', a: '[nom]', r: true, al: ['/reset', '/new'] },
  { n: '/code-review', fr: 'Chercher les bugs du code modifié', en: 'Look for bugs in the changed code', a: '[niveau] [PR|branche]', al: ['/ship:review'] },
  { n: '/color', fr: 'Couleur de la barre de saisie', en: 'Prompt bar colour', a: '[couleur|default]', c: ['default'] },
  { n: '/compact', fr: 'Résumer la conversation pour libérer du contexte', en: 'Summarise the conversation to free context', a: '[consignes]' },
  { n: '/config', fr: 'Réglages de Claude Code', en: 'Claude Code settings', a: '[clé=valeur]', d: 'bare', p: true, al: ['/settings'] },
  { n: '/context', fr: 'Occupation du contexte', en: 'Context usage', a: '[all]', c: ['all'] },
  { n: '/copy', fr: 'Copier la dernière réponse', en: 'Copy the last answer', a: '[N]', d: 'always' },
  { n: '/dataviz', fr: 'Conseils pour les graphiques et tableaux de bord', en: 'Guidance for charts and dashboards', a: '[demande]' },
  { n: '/debug', fr: 'Journal de débogage de la session', en: 'Session debug log', a: '[description]' },
  { n: '/deep-research', fr: 'Recherche web approfondie, rapport sourcé', en: 'Deep web research, cited report', a: '<question>' },
  { n: '/design', fr: 'Maquettes d’interface publiées en artefact', en: 'Interface mockups published as an artifact', a: '[brief]' },
  { n: '/design-sync', fr: 'Envoyer le système de design du dépôt', en: 'Upload the repository design system', a: '[indication]' },
  { n: '/desktop', fr: 'Continuer la session dans l’application de bureau', en: 'Continue the session in the desktop app', r: true, al: ['/app'] },
  { n: '/diff', fr: 'Voir les changements du dossier de travail', en: 'See the working tree changes', d: 'always' },
  { n: '/doctor', fr: 'Diagnostic de l’installation', en: 'Installation check', a: '[prompt-audit [chemin]]', d: 'always', al: ['/checkup'] },
  { n: '/effort', fr: 'Niveau d’effort de réflexion', en: 'Reasoning effort level', a: '[low|medium|high|xhigh|max|auto|status|ultracode [on|off]]', d: 'bare', p: true, i: true, c: ['low', 'medium', 'high', 'xhigh', 'max', 'auto', 'status', 'ultracode'], cx: true },
  { n: '/eval-builder', fr: 'Tester /code-review sur les bugs passés du dépôt', en: 'Test /code-review on the repository’s past bugs', a: '[question]' },
  { n: '/exit', fr: 'Quitter la session', en: 'Quit the session', r: true, al: ['/quit'] },
  { n: '/export', fr: 'Exporter la conversation', en: 'Export the conversation', a: '[fichier]', d: 'bare' },
  { n: '/fast', fr: 'Mode rapide', en: 'Fast mode', a: '[on|off]', i: true, c: ['on', 'off'], cx: true },
  { n: '/feedback', fr: 'Envoyer un retour sur Claude Code', en: 'Send feedback about Claude Code', a: '[rapport]', d: 'always' },
  { n: '/fewer-permission-prompts', fr: 'Autoriser d’office les appels sans risque déjà vus', en: 'Allow the safe calls already seen' },
  { n: '/focus', fr: 'Vue épurée : dernière demande et réponse finale', en: 'Focus view: last prompt and final answer' },
  { n: '/fork', fr: 'Copier la conversation dans une session d’arrière-plan', en: 'Copy the conversation into a background session', a: '[consigne]' },
  { n: '/goal', fr: 'Objectif à tenir d’un tour à l’autre', en: 'Goal to keep working towards across turns', a: '[condition|clear]', c: ['clear'] },
  { n: '/heapdump', fr: 'Écrire un instantané de la mémoire', en: 'Write a memory snapshot' },
  { n: '/help', fr: 'Aide et commandes disponibles', en: 'Help and available commands', d: 'always' },
  { n: '/hooks', fr: 'Hooks configurés', en: 'Configured hooks', d: 'always' },
  { n: '/ide', fr: 'Intégrations aux éditeurs', en: 'IDE integrations', d: 'always' },
  { n: '/import', fr: 'Reprendre la configuration d’un autre assistant', en: 'Bring in the configuration of another assistant', a: '[codex|gemini|cursor] [--dry-run] [--yes]', d: 'bare', c: ['codex', 'gemini', 'cursor'] },
  { n: '/init', fr: 'Écrire le CLAUDE.md du projet', en: 'Write the project CLAUDE.md' },
  { n: '/insights', fr: 'Rapport sur tes sessions récentes', en: 'Report on your recent sessions' },
  { n: '/install-github-app', fr: 'Installer l’application GitHub de Claude', en: 'Install the Claude GitHub App', d: 'always' },
  { n: '/install-slack-app', fr: 'Installer l’application Slack de Claude', en: 'Install the Claude Slack app' },
  { n: '/keybindings', fr: 'Ouvrir le fichier des raccourcis clavier', en: 'Open the keyboard shortcuts file' },
  { n: '/list-agents', fr: 'Agents et sessions joignables par message', en: 'Agents and sessions that can be messaged', al: ['/peers'] },
  { n: '/login', fr: 'Changer de compte', en: 'Switch account', d: 'always', r: true },
  { n: '/logout', fr: 'Se déconnecter', en: 'Sign out', r: true },
  { n: '/loop', fr: 'Répéter une consigne à intervalle régulier', en: 'Repeat a prompt on an interval', a: '[intervalle] [consigne]', al: ['/proactive'] },
  { n: '/mcp', fr: 'Serveurs MCP : état, reconnexion, authentification', en: 'MCP servers: status, reconnect, sign-in', a: '[reconnect|enable|disable <serveur|all>]', d: 'bare', f: ['/mcp reconnect all'], c: ['reconnect', 'enable', 'disable'] },
  { n: '/memory', fr: 'Fichiers de mémoire', en: 'Memory files', d: 'always' },
  { n: '/mobile', fr: 'QR code de l’application mobile', en: 'QR code of the mobile app', d: 'always', al: ['/ios', '/android'] },
  { n: '/model', fr: 'Changer de modèle', en: 'Switch model', a: '[nom]', d: 'bare', p: true, i: true },
  { n: '/notifications', fr: 'Notifications de la session', en: 'Session notifications' },
  { n: '/output-style', fr: 'Style des réponses', en: 'Output style', a: '[style]', d: 'bare' },
  { n: '/passes', fr: 'Offrir une semaine de Claude Code', en: 'Share a free week of Claude Code' },
  { n: '/permissions', fr: 'Règles d’autorisation des outils', en: 'Tool permission rules', d: 'always', al: ['/allowed-tools'] },
  { n: '/plan', fr: 'Passer en mode plan', en: 'Enter plan mode', a: '[open|description]' },
  { n: '/plugin', fr: 'Plugins', en: 'Plugins', a: '[list|install|enable|disable]', d: 'bare', c: ['list', 'install', 'enable', 'disable'] },
  { n: '/plugin-authoring', fr: 'Référence pour écrire un mod', en: 'Reference for writing a mod' },
  { n: '/powerup', fr: 'Découvrir Claude Code par de courtes leçons', en: 'Discover Claude Code through short lessons', d: 'always' },
  { n: '/privacy-settings', fr: 'Réglages de confidentialité', en: 'Privacy settings', d: 'always' },
  { n: '/project', fr: 'Projet claude.ai des rapports d’usage de la session', en: 'claude.ai Project for the session usage reports', a: '[id|adresse|clear] [--save]', c: ['clear'] },
  { n: '/radio', fr: 'Ouvrir la radio Claude FM', en: 'Open Claude FM radio' },
  { n: '/rate-limit-options', fr: 'Que faire quand le quota est atteint', en: 'What to do when the usage limit is reached', d: 'always' },
  { n: '/recap', fr: 'Résumer la session en une ou deux phrases', en: 'Sum up the session in a sentence or two' },
  { n: '/reload-plugins', fr: 'Recharger les plugins sans redémarrer', en: 'Reload the plugins without restarting', a: '[--force]' },
  { n: '/reload-skills', fr: 'Relire les skills et commandes du disque', en: 'Re-read the skills and commands on disk' },
  { n: '/remote-control', fr: 'Piloter cette session depuis claude.ai', en: 'Drive this session from claude.ai', al: ['/rc'] },
  { n: '/remote-env', fr: 'Environnement cloud par défaut', en: 'Default cloud environment', d: 'always' },
  { n: '/rename', fr: 'Renommer la session', en: 'Rename the session', a: '[nom]' },
  { n: '/restart', fr: 'Redémarrer Claude Code et reprendre la session', en: 'Restart Claude Code and resume the session', al: ['/update'] },
  { n: '/resume', fr: 'Reprendre une autre conversation', en: 'Resume another conversation', a: '[nom|id]', d: 'bare', r: true, al: ['/continue'] },
  { n: '/review', fr: 'Relire le code modifié', en: 'Review the changed code', a: '[niveau] [PR|branche]' },
  { n: '/rewind', fr: 'Revenir à un point antérieur', en: 'Rewind to an earlier point', d: 'always', r: true, al: ['/checkpoint', '/undo'] },
  { n: '/run', fr: 'Lancer l’application pour voir un changement', en: 'Run the app to see a change' },
  { n: '/run-skill-generator', fr: 'Apprendre à /run et /verify à lancer ce projet', en: 'Teach /run and /verify how to launch this project' },
  { n: '/sandbox', fr: 'Mode bac à sable', en: 'Sandbox mode', d: 'always' },
  { n: '/schedule', fr: 'Agents planifiés dans le cloud', en: 'Scheduled cloud agents', a: '[consigne]', al: ['/routines'] },
  { n: '/scroll-speed', fr: 'Vitesse de défilement à la molette', en: 'Mouse wheel scroll speed', d: 'always' },
  { n: '/security-review', fr: 'Revue de sécurité de la branche', en: 'Security review of the branch' },
  { n: '/setup-bedrock', fr: 'Configurer Amazon Bedrock', en: 'Configure Amazon Bedrock', d: 'always' },
  { n: '/setup-vertex', fr: 'Configurer Google Cloud', en: 'Configure Google Cloud', d: 'always' },
  { n: '/ship', fr: 'Commit, push, pull request, relecture et suivi jusqu’au merge', en: 'Commit, push, pull request, review and follow-up until merged', a: '[niveau] [PR] [+bot]' },
  { n: '/simplify', fr: 'Simplifier le code modifié', en: 'Simplify the changed code', a: '[cible]' },
  { n: '/skill-doctor', fr: 'Coût et usage de chaque skill', en: 'Cost and use of each skill' },
  { n: '/skills', fr: 'Skills disponibles', en: 'Available skills', d: 'always' },
  { n: '/slides', fr: 'Présentation publiée en artefact', en: 'Presentation published as an artifact', a: '[brief]' },
  { n: '/status', fr: 'État de la session et du compte', en: 'Session and account status', d: 'always', i: true },
  { n: '/statusline', fr: 'Configurer la barre de statut', en: 'Configure the status line' },
  { n: '/steward', fr: 'Suivre la pull request de la branche jusqu’au merge', en: 'Follow the branch pull request until merged', a: '[PR] [+bot]', al: ['/ship:steward'] },
  { n: '/stickers', fr: 'Autocollants Claude Code', en: 'Claude Code stickers' },
  { n: '/stop', fr: 'Arrêter la session d’arrière-plan', en: 'Stop the background session', r: true },
  { n: '/subtask', fr: 'Confier une tâche à un sous-agent qui hérite de la conversation', en: 'Hand a task to a subagent that inherits the conversation', a: '<tâche>' },
  { n: '/tags', fr: 'Étiquettes de l’admin pour les rapports d’usage', en: 'Admin tags for the usage reports', a: '[étiquette=valeur ...|clear]', d: 'bare', c: ['clear'] },
  { n: '/tasks', fr: 'Tâches de fond', en: 'Background tasks', d: 'always', i: true, al: ['/bashes'] },
  { n: '/team-onboarding', fr: 'Guide d’accueil d’équipe tiré de ton usage', en: 'Team onboarding guide drawn from your usage' },
  { n: '/teleport', fr: 'Ramener une session cloud dans ce terminal', en: 'Pull a cloud session into this terminal', d: 'always', r: true, al: ['/tp'] },
  { n: '/terminal-setup', fr: 'Régler le terminal (Maj+Entrée…)', en: 'Set up the terminal (Shift+Enter…)' },
  { n: '/theme', fr: 'Thème de couleurs', en: 'Colour theme', d: 'always', p: true },
  { n: '/tui', fr: 'Moteur d’affichage du terminal, puis relance', en: 'Terminal renderer, then relaunch', a: '[classic|fullscreen]', d: 'bare', p: true, c: ['classic', 'fullscreen'], cx: true },
  { n: '/ultrareview', fr: 'Relecture approfondie dans le cloud (facturée)', en: 'Deep review in the cloud (billed)', a: '[PR|branche]', d: 'always' },
  { n: '/update-config', fr: 'Changer un réglage de settings.json', en: 'Change a settings.json setting', a: '[demande]' },
  { n: '/upgrade', fr: 'Passer à une offre supérieure', en: 'Upgrade to a higher plan' },
  { n: '/usage', fr: 'Quota et consommation', en: 'Quota and usage', d: 'always', i: true, al: ['/cost', '/stats'] },
  { n: '/usage-credits', fr: 'Crédits d’usage supplémentaires', en: 'Extra usage credits' },
  { n: '/verify', fr: 'Vérifier un changement en lançant l’application', en: 'Verify a change by running the app' },
  { n: '/voice', fr: 'Dictée vocale', en: 'Voice dictation', a: '[hold|tap|off]', c: ['hold', 'tap', 'off'], cx: true },
  { n: '/web-setup', fr: 'Relier GitHub aux sessions cloud', en: 'Connect GitHub to cloud sessions' },
  { n: '/whiteboard', fr: 'Tableau blanc publié en artefact', en: 'Whiteboard published as an artifact', a: '[brief]' },
  { n: '/workflow-authoring', fr: 'Référence pour écrire un workflow', en: 'Reference for writing a workflow' },
  { n: '/workflows', fr: 'Suivi des workflows', en: 'Workflow progress', d: 'always' },
];

/** Une ligne de la liste pour une intégrée, sous son nom ou sous un autre de ses noms (mêmes avertissements). */
const builtin = (b: Builtin, name: string, desc: string): SlashCommand =>
  ({ name, desc, args: b.a ?? '', source: 'builtin', dialog: b.d ?? '', risky: !!b.r, persist: !!b.p, immediate: !!b.i, forms: name === b.n ? b.f ?? [] : [], ...(b.c ? { choices: b.c, closed: !!b.cx } : {}) });

const NAME = /^\/[A-Za-z][A-Za-z0-9_.:-]{0,79}$/;
/** La commande d'une ligne : son premier mot s'il a la forme « /nom » (minuscules), sinon null. Un chemin
 *  (« /api/send est cassé ») ou une barre seule n'est pas une commande : le message part comme avant. */
export function commandOf(line: string): string | null {
  const first = line.trimStart().split(/\s/, 1)[0] ?? '';
  return NAME.test(first) ? first.toLowerCase() : null;
}
/** La ligne a-t-elle des arguments après le nom ? (« /mcp » : non ; « /mcp reconnect all » : oui) */
export const hasArgs = (line: string): boolean => /^\s*\S+\s+\S/.test(line);
/** Cette ligne ouvrirait-elle un menu dans le terminal ? */
export const opensDialog = (c: SlashCommand, line: string): boolean => c.dialog === 'always' || (c.dialog === 'bare' && !hasArgs(line));

// ── Lecture du disque ──
/** En-tête YAML d'un fichier Markdown : les clés simples `clé: valeur` (guillemets retirés). Rien d'autre n'est lu. */
export function frontmatter(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(stripBom(text));
  if (!m) return out;
  for (const l of m[1]!.split(/\r?\n/)) {
    const kv = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(l);
    if (kv) out[kv[1]!.toLowerCase()] = kv[2]!.trim().replace(/^(["'])(.*)\1$/, '$2');
  }
  return out;
}
// Tout ce qui suit lit le disque SANS bloquer : sur un disque saturé, une lecture synchrone gelait tout le serveur
// (page, ping) le temps qu'elle revienne. Les lectures d'un même dossier partent ensemble ; l'ordre du résultat reste
// celui du dossier.
/** En-tête d'un fichier Markdown ; null s'il ne se lit pas (absent, dossier). Seul le début du fichier est lu. */
const head = async (file: string): Promise<Record<string, string> | null> => {
  let fh;
  try { fh = await open(file, 'r'); } catch { return null; }
  try {
    const b = Buffer.allocUnsafe(32_768), { bytesRead } = await fh.read(b, 0, b.length, 0);
    const h = frontmatter(b.toString('utf8', 0, bytesRead).slice(0, 8192));
    for (const k of Object.keys(h)) h[k] = own(h[k]!);   // gardées 30 s et plus : sans le texte lu derrière elles
    return h;
  } catch { return null; } finally { await fh.close().catch(() => undefined); }
};
const short = (s: string | undefined): string => { const t = (s ?? '').replace(/\s+/g, ' ').trim(); return t.length > 160 ? t.slice(0, 159) + '…' : t; };
const ls = async (dir: string): Promise<string[]> => { try { return await readdir(dir); } catch { return []; } };
const isDir = async (p: string): Promise<boolean> => { try { return (await stat(p)).isDirectory(); } catch { return false; } };
const readJson = async (file: string): Promise<unknown> => { try { return JSON.parse(stripBom(await readFile(file, 'utf8'))); } catch { return undefined; } };
const slug = (s: string): string => s.trim().toLowerCase().replace(/[^a-z0-9_.-]+/g, '-').replace(/^-+|-+$/g, '');

/** Skills (`skills/<nom>/SKILL.md`, et ceux qu'un plugin déclare) et commandes (`commands/*.md`, un niveau de sous-dossier) d'un dossier `.claude`
 *  ou d'un plugin. `prefix` : nom du plugin (« hookify » ⇒ /hookify:list). */
export async function scanDir(root: string, source: SlashCommand['source'], prefix = ''): Promise<SlashCommand[]> {
  const out: SlashCommand[] = [];
  const add = (raw: string, h: Record<string, string>): void => {
    const n = slug(raw); if (!n || h['user-invocable'] === 'false') return;
    const name = '/' + (prefix ? prefix + ':' : '') + n;
    if (NAME.test(name)) out.push({ name, desc: short(h.description), args: short(h['argument-hint']).slice(0, 80), source, dialog: '', risky: false, persist: false, immediate: false, forms: [] });
  };
  type Found = [raw: string, h: Record<string, string>];
  const skill = async (dir: string): Promise<Found | null> => { const h = await head(join(dir, 'SKILL.md')); return h ? [h.name || basename(dir), h] : null; };
  const skills = async (dir: string): Promise<(Found | null)[]> => Promise.all((await ls(dir)).map((d) => skill(join(dir, d))));
  // Un plugin peut ranger ses skills ailleurs et les déclarer (`skills` de `.claude-plugin/plugin.json`) : chaque
  // chemin est un skill, ou un dossier de skills. Rien n'est lu hors du dossier du plugin.
  const declared = async (): Promise<(Found | null)[]> => {
    if (source !== 'plugin') return [];
    const decl = (await readJson(join(root, '.claude-plugin', 'plugin.json')) as { skills?: unknown } | null)?.skills;
    const dirs = (Array.isArray(decl) ? decl : [decl]).filter((x): x is string => typeof x === 'string').map((p) => resolve(root, p))
      .filter((dir) => { const rel = relative(root, dir); return !!rel && !rel.startsWith('..') && !isAbsolute(rel); });
    return (await Promise.all(dirs.map(async (dir) => { const one = await skill(dir); return one ? [one] : skills(dir); }))).flat();
  };
  const commands = async (): Promise<(Found | null)[]> => {
    const cmds = join(root, 'commands'), md = (e: string): boolean => e.toLowerCase().endsWith('.md');
    const file = async (dir: string, e: string): Promise<Found> => [e.slice(0, -3), await head(join(dir, e)) ?? {}];
    return (await Promise.all((await ls(cmds)).map(async (e): Promise<Found[]> => {
      if (md(e)) return [await file(cmds, e)];
      const sub = join(cmds, e);
      return Promise.all((await ls(sub)).filter(md).map((f) => file(sub, f)));
    }))).flat();
  };
  for (const part of await Promise.all([skills(join(root, 'skills')), declared(), commands()])) for (const f of part) if (f) add(f[0], f[1]);
  return out;
}

/** Plugins activés (`enabledPlugins` des réglages utilisateur et du projet) → dossier d'installation. */
async function pluginDirs(claude: string, projectDirs: string[]): Promise<{ name: string; dir: string }[]> {
  const on = new Set<string>();
  const files = [join(claude, 'settings.json'), ...projectDirs.flatMap((d) => [join(d, 'settings.json'), join(d, 'settings.local.json')])];
  const [inst0, ...settings] = await Promise.all([readJson(join(claude, 'plugins', 'installed_plugins.json')), ...files.map(readJson)]);
  for (const j of settings) {
    const e = (j as { enabledPlugins?: unknown } | null)?.enabledPlugins;
    if (e && typeof e === 'object') for (const [k, v] of Object.entries(e)) { if (v === true) on.add(k); else if (v === false) on.delete(k); }
  }
  const inst = (inst0 as { plugins?: Record<string, unknown> } | null)?.plugins ?? {};
  const found = await Promise.all([...on].map(async (key) => {
    const list = inst[key]; const first = Array.isArray(list) ? list.find((x) => x && typeof x === 'object' && typeof (x as { installPath?: unknown }).installPath === 'string') : null;
    const dir = first ? (first as { installPath: string }).installPath : '';
    return dir && await isDir(dir) ? { name: slug(key.split('@')[0] ?? ''), dir } : null;
  }));
  return found.filter((x): x is { name: string; dir: string } => x !== null);
}

/** Les dossiers `.claude` du dossier de la session et de ses parents (le plus proche d'abord), hors celui de
 *  l'utilisateur. `top` : dossier au-dessus duquel on ne remonte pas (tests : rien du poste n'est lu). */
export async function projectClaudeDirs(cwd: string, claude: string, top = ''): Promise<string[]> {
  const cand: string[] = []; let d = cwd;
  for (let i = 0; d && i < 12; i++) {
    const c = join(d, '.claude');
    if (c.toLowerCase() !== claude.toLowerCase()) cand.push(c);
    const up = dirname(d); if (up === d || d.toLowerCase() === top.toLowerCase()) break; d = up;
  }
  const ok = await Promise.all(cand.map(isDir));
  return cand.filter((_, i) => ok[i]);
}

export class Commands {
  readonly claude: string;
  ttlMs = 30_000;
  /** Dossier au-dessus duquel la recherche des `.claude` de projet ne remonte pas ('' : jusqu'à la racine). */
  top = '';
  /** Au-delà, une relecture en cours n'est plus attendue quand une liste plus ancienne existe : celle-ci est servie,
   *  la relecture finit derrière. Une requête de la file ne reste pas suspendue à un disque saturé. */
  waitMs = 1000;
  #cache = new Map<string, { at: number; list: SlashCommand[] }>();
  #reading = new Map<string, Promise<SlashCommand[]>>();
  constructor(claude: string, top = '') { this.claude = claude; this.top = top; }

  async #scan(cwd: string): Promise<SlashCommand[]> {
    const proj = cwd && await isDir(cwd) ? await projectClaudeDirs(cwd, this.claude, this.top) : [];
    const user = async (): Promise<SlashCommand[][]> => this.claude
      ? Promise.all([scanDir(this.claude, 'user'), ...(await pluginDirs(this.claude, proj)).map((p) => scanDir(p.dir, 'plugin', p.name))]) : [];
    const [p, u] = await Promise.all([Promise.all(proj.map((d) => scanDir(d, 'project'))), user()]);
    return [...p.flat(), ...u.flat()];
  }
  /** Ce que le disque dit pour `cwd`, relu au plus toutes les `ttlMs` ; une seule lecture à la fois par dossier. */
  async #disk(cwd: string): Promise<SlashCommand[]> {
    const key = cwd.toLowerCase(), hit = this.#cache.get(key);
    if (hit && Date.now() - hit.at < this.ttlMs) return hit.list;
    let p = this.#reading.get(key);
    if (!p) {
      p = this.#scan(cwd).then((list) => {
        this.#cache.delete(key); this.#cache.set(key, { at: Date.now(), list });
        if (this.#cache.size > 200) this.#cache.delete(this.#cache.keys().next().value!);
        return list;
      }).finally(() => { this.#reading.delete(key); });
      this.#reading.set(key, p);
      p.catch(() => undefined);
    }
    if (!hit) return p;
    if (this.waitMs <= 0) return hit.list;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<SlashCommand[]>((ok) => { timer = setTimeout(() => ok(hit.list), this.waitMs); });
    try { return await Promise.race([p.catch(() => hit.list), late]); } finally { clearTimeout(timer); }
  }

  /** La liste pour une session lancée dans `cwd` : intégrées, puis projet, utilisateur, plugins ; un nom déjà pris
   *  n'est pas repris (l'intégrée, puis le plus proche du dossier, l'emporte). Relue au plus toutes les 30 s. */
  async list(cwd: string): Promise<SlashCommand[]> {
    const disk = await this.#disk(cwd);
    // Les descriptions des intégrées dépendent de la langue de la requête : seul le disque est gardé en cache.
    const all: SlashCommand[] = [
      ...BUILTINS.map((b) => builtin(b, b.n, T(b.fr, b.en))),
      // Les autres noms d'une commande, après tous les noms principaux : le menu propose ceux-ci d'abord.
      ...BUILTINS.flatMap((b) => (b.al ?? []).map((n) => builtin(b, n, T(`Comme ${b.n}`, `Same as ${b.n}`)))),
      ...disk,
    ];
    const seen = new Set<string>();
    return all.filter((c) => (seen.has(c.name) ? false : (seen.add(c.name), true)));
  }

  /** Garde d'un envoi fait depuis la page. null : rien à redire (message ordinaire ou commande admise).
   *  `many` : message groupé — ni commande à risque, ni menu (N sessions bloquées sur un dialogue). */
  async check(line: string, cwd: string, force: boolean, many: boolean): Promise<{ error: string; unknownCommand?: string } | null> {
    const name = commandOf(line); if (!name) return null;
    const c = (await this.list(cwd)).find((x) => x.name === name);
    if (!c) return force ? null : { error: T(`commande inconnue : ${name}`, `unknown command: ${name}`), unknownCommand: name };
    if (many && c.risky) return { error: T(`${name} : refusée en message groupé`, `${name}: refused in a grouped message`) };
    if (many && opensDialog(c, line)) return { error: T(`${name} ouvre un menu dans le terminal : refusée en message groupé`, `${name} opens a menu in the terminal: refused in a grouped message`) };
    return null;
  }
}

// ── Raccourcis ──
/** Bouton de la page qui envoie une commande toute faite, ou un message (clé `text` du réglage). `command` : ce qui est
 *  envoyé, dans les deux cas. `confirm` non vide ⇒ la page demande avant. */
export interface Shortcut { label: string; command: string; confirm: string }
export const defaultShortcuts = (): Shortcut[] => [
  { label: T('Reconnecter les MCP', 'Reconnect MCP servers'), command: '/mcp reconnect all', confirm: '' },
  { label: T('Compacter', 'Compact'), command: '/compact', confirm: '' },
];
/** `ui.shortcuts` de config.json : 8 boutons au plus, chacun une ligne de commande « /… » de 200 caractères au plus
 *  (`command`), ou un message d'une ligne de 400 caractères au plus (`text`). Un message ne commence ni par « / », ni par
 *  « ! » (Claude Code en ferait une commande du système), ni par « # ». Les deux clés à la fois : ignoré.
 *  Clé absente ⇒ null (les raccourcis par défaut) ; liste vide ⇒ aucun bouton. */
export function parseShortcuts(v: unknown): Shortcut[] | null {
  if (!Array.isArray(v)) return null;
  const out: Shortcut[] = [];
  for (const e of v.slice(0, 8)) {
    if (!e || typeof e !== 'object') continue;
    const o = e as Record<string, unknown>; const txt = (x: unknown, n: number): string => (typeof x === 'string' ? x.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, n) : '');
    const command = txt(o.command, 200), text = txt(o.text, 400), label = txt(o.label, 40);
    const sent = command ? (!text && commandOf(command) ? command : '') : /^[/!#]/.test(text) ? '' : text;
    if (label && sent) out.push({ label, command: sent, confirm: txt(o.confirm, 200) });
  }
  return out;
}

// ── Amorces du formulaire « Nouvelle session » ──
/** Bouton qui pose une commande (un skill, le plus souvent) en tête du premier message. `command` : « /nom » (aussi
 *  trouvé sous « /plugin:nom ») ou « /plugin:nom » exact. La page ne montre le bouton que si la commande existe sur
 *  le poste. `hint` : précision de l'infobulle. `newBranch` : la commande vient du DÉPÔT et la session doit partir d'une
 *  branche neuve — le bouton n'est montré que si la branche de base du dépôt choisi la contient (branch-commands.ts),
 *  et le lancement exige un nom de branche. `args` : arguments posés d'office après la commande (des options par
 *  défaut du flux de travail), que la personne peut retoucher avant de lancer. `options` : réglages à choisir d'un
 *  clic, un groupe de boutons par option ; le morceau de texte de la valeur choisie est posé après `args`. */
export interface Starter { label: string; command: string; hint: string; newBranch?: true; args?: string; options?: StarterOption[] }
/** Option d'une amorce. Une valeur est un MORCEAU DE TEXTE posé tel quel (« --depth minimal », « mode=rapide »), pas
 *  un drapeau : aucune syntaxe n'est supposée. Texte vide : rien n'est posé (le flux décide). `default` : libellé de
 *  la valeur de départ ; absent : la première. */
export interface StarterOption { label: string; choices: { label: string; text: string }[]; default?: string }
/** `options` d'une amorce : 6 au plus, 8 valeurs chacune ; une valeur sans libellé, ou dont le libellé ou le texte
 *  double une autre, est ignorée (deux textes égaux ne se distingueraient pas à la relecture du message) ; une option
 *  sans libellé ou sans valeur aussi. */
export function parseStarterOptions(v: unknown): StarterOption[] {
  if (!Array.isArray(v)) return [];
  const txt = (x: unknown, n: number): string => (typeof x === 'string' ? x.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, n) : '');
  const out: StarterOption[] = [];
  for (const e of v) {
    if (out.length === 6) break;
    if (!e || typeof e !== 'object') continue;
    const o = e as Record<string, unknown>; const label = txt(o.label, 40); const choices: StarterOption['choices'] = [];
    for (const c of Array.isArray(o.choices) ? o.choices : []) {
      if (choices.length === 8) break;
      if (!c || typeof c !== 'object') continue;
      const k = c as Record<string, unknown>; const cl = txt(k.label, 40), text = txt(k.text, 80).replace(/ {2,}/g, ' ');
      if (cl && !choices.some((x) => x.label === cl || x.text === text)) choices.push({ label: cl, text });
    }
    if (!label || !choices.length) continue;
    const def = txt(o.default, 40);
    out.push({ label, choices, ...(choices.some((c) => c.label === def) ? { default: def } : {}) });
  }
  return out;
}
export const defaultStarters = (): Starter[] => [
  { label: T('📐 Cadrage', '📐 Scoping'), command: '/grill-with-docs',
    hint: T('la session mène un entretien pour préciser le sujet et écrit les décisions (ADR, glossaire) au fil de l’eau', 'the session runs an interview to sharpen the subject and writes the decisions (ADRs, glossary) as it goes') },
];
/** `newSession.starters` de config.json : 8 boutons au plus, chacun un nom de commande « /… » sans espace, de 80
 *  caractères au plus. Clé absente ⇒ null (l'amorce par défaut) ; liste vide ⇒ aucun bouton. */
export function parseStarters(v: unknown): Starter[] | null {
  if (!Array.isArray(v)) return null;
  const out: Starter[] = [];
  for (const e of v.slice(0, 8)) {
    if (!e || typeof e !== 'object') continue;
    const o = e as Record<string, unknown>; const txt = (x: unknown, n: number): string => (typeof x === 'string' ? x.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, n) : '');
    const command = txt(o.command, 80), label = txt(o.label, 40);
    if (label && /^\/[^\s/]+$/.test(command) && !out.some((s) => s.command === command)) { const args = txt(o.args, 200).replace(/ {2,}/g, ' '), options = parseStarterOptions(o.options); out.push({ label, command, hint: txt(o.hint, 300), ...(o.newBranch === true ? { newBranch: true as const } : {}), ...(args ? { args } : {}), ...(options.length ? { options } : {}) }); }
  }
  return out;
}
