// RÉGLAGES DE CLAUDE CODE VUS ET MODIFIÉS DEPUIS LA PAGE — le fichier `settings.json` de l'utilisateur (~/.claude).
//
// Liste FERMÉE (CATALOG) : seulement des réglages documentés de Claude Code qui pèsent sur ce que la page montre — combien
// de temps une conversation fermée reste lisible, quand le contexte est compacté, les délais des commandes, la mise à
// jour. Chacun est une valeur simple (entier borné, oui/non, choix dans une liste) : rien ici ne fait exécuter un
// programme ni n'élargit un accès — permissions, hooks, serveurs MCP et le reste du fichier ne sont ni montrés ni
// touchés. Types, bornes et valeurs par défaut viennent de la documentation de Claude Code (référence des réglages et
// des variables d'environnement) ; un défaut qu'elle ne donne pas est rendu `null`, jamais deviné.
//
// Deux emplacements : une clé de premier niveau (valeur JSON typée) ou une entrée du bloc `env` (toujours une chaîne ;
// « 1 » pour un interrupteur). Lecture tolérante : une valeur présente mais pas du type attendu est montrée telle
// quelle (`invalid`), pas masquée. Écriture : UNE clé à la fois, le fichier relu juste avant, le reste gardé ; `null`
// retire la clé (retour au défaut). Un fichier illisible n'est jamais réécrit. Sauvegarde comme l'éditeur de
// config.json (`settings.json.bak-page-<date>`).
import { readFileSync } from 'node:fs';
import { writeConfig } from './config-edit.ts';
import { T } from './i18n.ts';

type Kind = 'int' | 'bool' | 'flag' | 'enum';
type Unit = 'days' | 'ms' | 'pct' | 'tokens';
type Scalar = number | boolean | string;
interface Def {
  /** Clé de premier niveau, ou `env.NOM` pour une entrée du bloc `env`. */
  key: string;
  kind: Kind; min?: number; max?: number; values?: readonly string[]; unit?: Unit;
  /** Valeur par défaut documentée ; null : la documentation n'en donne pas (ou elle dépend du modèle, du compte). */
  def: Scalar | null;
  group: () => string; label: () => string; help: () => string;
}

const MAX_MS = 2_147_483_647;
const G_KEEP = (): string => T('Conversations gardées', 'Conversations kept');
const G_CTX = (): string => T('Contexte et compaction', 'Context and compaction');
const G_LIMITS = (): string => T('Limites et délais', 'Limits and timeouts');
const G_UPDATE = (): string => T('Mémoire et mise à jour', 'Memory and updates');

export const CATALOG: readonly Def[] = [
  { key: 'cleanupPeriodDays', kind: 'int', min: 1, max: 36500, unit: 'days', def: 30, group: G_KEEP,
    label: () => T('Durée de garde des conversations', 'How long conversations are kept'),
    help: () => T('Passé ce délai, Claude Code supprime les conversations fermées (avec leurs sous-agents, sorties d’outils et points de restauration) : elles disparaissent des sessions fermées et de la recherche.', 'Past this period, Claude Code deletes closed conversations (with their subagents, tool outputs and checkpoints): they leave the closed sessions and the search.') },
  { key: 'env.CLAUDE_CODE_SKIP_PROMPT_HISTORY', kind: 'flag', def: false, group: G_KEEP,
    label: () => T('Ne pas écrire les conversations', 'Do not write conversations'),
    help: () => T('Les sessions n’écrivent plus ni conversation ni historique de prompts : la page ne peut plus rien en lire, et elles ne se reprennent pas.', 'Sessions no longer write a conversation or a prompt history: the page can read nothing of them, and they cannot be resumed.') },
  { key: 'autoCompactEnabled', kind: 'bool', def: true, group: G_CTX,
    label: () => T('Compaction automatique', 'Automatic compaction'),
    help: () => T('Résume la conversation quand le contexte approche de sa limite.', 'Summarises the conversation when the context nears its limit.') },
  { key: 'autoCompactWindow', kind: 'int', min: 100000, max: 10_000_000, unit: 'tokens', def: null, group: G_CTX,
    label: () => T('Fenêtre de compaction', 'Compaction window'),
    help: () => T('Taille de contexte à laquelle la compaction se déclenche, plafonnée à la fenêtre du modèle. Sans réglage : choisie par modèle.', 'Context size at which compaction triggers, capped at the model’s window. Unset: chosen per model.') },
  { key: 'env.CLAUDE_AUTOCOMPACT_PCT_OVERRIDE', kind: 'int', min: 1, max: 100, unit: 'pct', def: null, group: G_CTX,
    label: () => T('Seuil de compaction', 'Compaction threshold'),
    help: () => T('Part de la fenêtre de compaction à laquelle elle se déclenche, sessions et sous-agents.', 'Share of the compaction window at which it triggers, sessions and subagents.') },
  { key: 'idleCompaction', kind: 'bool', def: true, group: G_CTX,
    label: () => T('Compaction au repos', 'Idle compaction'),
    help: () => T('Compacte une grosse conversation restée au repos, avant que son cache n’expire.', 'Compacts a large conversation left idle, before its cache expires.') },
  { key: 'promptCacheTtl', kind: 'enum', values: ['5m', '1h'], def: null, group: G_CTX,
    label: () => T('Durée du cache de prompt', 'Prompt cache lifetime'),
    help: () => T('Au-delà, une session au repos repaie tout son contexte au tour suivant. Sans réglage : 1 h sous abonnement, 5 min sinon.', 'Past it, an idle session pays its whole context again at the next turn. Unset: 1 h on a subscription, 5 min otherwise.') },
  { key: 'subagentPromptCacheTtl', kind: 'enum', values: ['5m', '1h'], def: null, group: G_CTX,
    label: () => T('Durée du cache des sous-agents', 'Subagent cache lifetime'),
    help: () => T('Sans réglage : 5 min.', 'Unset: 5 min.') },
  { key: 'autoContinueAtUsageLimit', kind: 'bool', def: true, group: G_LIMITS,
    label: () => T('Reprise après la limite d’usage', 'Continue after the usage limit'),
    help: () => T('Une session arrêtée par la limite d’usage reprend seule quand la limite est levée.', 'A session stopped by the usage limit continues by itself once the limit resets.') },
  { key: 'env.BASH_DEFAULT_TIMEOUT_MS', kind: 'int', min: 1000, max: MAX_MS, unit: 'ms', def: 120000, group: G_LIMITS,
    label: () => T('Délai d’une commande', 'Command timeout'),
    help: () => T('Délai par défaut d’une commande au premier plan.', 'Default timeout of a foreground command.') },
  { key: 'env.BASH_MAX_TIMEOUT_MS', kind: 'int', min: 1000, max: MAX_MS, unit: 'ms', def: 600000, group: G_LIMITS,
    label: () => T('Délai maximal d’une commande', 'Maximum command timeout'),
    help: () => T('Plafond que le modèle peut demander pour une commande.', 'Ceiling the model can ask for a command.') },
  { key: 'env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS', kind: 'int', min: 0, max: MAX_MS, unit: 'ms', def: 600000, group: G_LIMITS,
    label: () => T('Attente de fin d’un automate', 'End-of-run wait of an automation'),
    help: () => T('Une session sans terminal (claude -p) attend ses tâches de fond jusqu’à ce délai avant de se fermer ; 0 : sans limite.', 'A session with no terminal (claude -p) waits for its background tasks up to this delay before it exits; 0: no limit.') },
  { key: 'env.MCP_TIMEOUT', kind: 'int', min: 1000, max: MAX_MS, unit: 'ms', def: 30000, group: G_LIMITS,
    label: () => T('Délai de démarrage d’un serveur MCP', 'MCP server startup timeout'),
    help: () => T('Passé ce délai au lancement d’une session, le serveur est déclaré en échec.', 'Past this delay when a session starts, the server is reported as failed.') },
  { key: 'env.CLAUDE_CODE_WEBFETCH_SILENCE_MS', kind: 'int', min: 0, max: 60000, unit: 'ms', def: 30000, group: G_LIMITS,
    label: () => T('Silence toléré d’une page web', 'Silence allowed from a web page'),
    help: () => T('Une lecture de page (WebFetch) échoue quand aucune donnée n’arrive pendant ce délai ; 0 : la limite devient 60 s. Claude Code 2.1.333 ou plus récent.', 'A page read (WebFetch) fails when no data arrives for this long; 0: the limit becomes 60 s. Claude Code 2.1.333 or later.') },
  { key: 'autoMemoryEnabled', kind: 'bool', def: true, group: G_UPDATE,
    label: () => T('Mémoire automatique', 'Automatic memory'),
    help: () => T('Les sessions tiennent leur mémoire de projet.', 'Sessions keep their project memory.') },
  { key: 'autoUpdatesChannel', kind: 'enum', values: ['latest', 'stable'], def: 'latest', group: G_UPDATE,
    label: () => T('Canal de mise à jour', 'Update channel'),
    help: () => T('Version que Claude Code installe de lui-même.', 'Version Claude Code installs by itself.') },
  { key: 'env.DISABLE_AUTOUPDATER', kind: 'flag', def: false, group: G_UPDATE,
    label: () => T('Couper la mise à jour automatique', 'Turn off automatic updates'),
    help: () => T('Claude Code ne se met plus à jour en fond ; la mise à jour à la main reste possible.', 'Claude Code no longer updates in the background; a manual update is still possible.') },
];

export interface ClaudeSettingItem {
  id: string; key: string; group: string; label: string; help: string;
  kind: Kind; min: number | null; max: number | null; values: readonly string[] | null; unit: Unit | null;
  def: Scalar | null;
  /** La clé est dans le fichier. */
  set: boolean;
  /** Présente, mais pas du type attendu : `raw` dit ce que le fichier contient. */
  invalid: boolean;
  value: Scalar | null; raw: string | null;
}
export interface ClaudeSettingsView { file: string; exists: boolean; error: string | null; items: ClaudeSettingItem[] }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const parse = (t: string): unknown => JSON.parse(t.charCodeAt(0) === 0xfeff ? t.slice(1) : t);
const envName = (d: Def): string | null => (d.key.startsWith('env.') ? d.key.slice(4) : null);
const ON = /^(1|true|yes|on)$/i, OFF = /^(0|false|no|off)$/i;

function inRange(d: Def, n: number): boolean { return Number.isInteger(n) && n >= (d.min ?? 0) && n <= (d.max ?? Number.MAX_SAFE_INTEGER); }
/** Valeur du fichier → valeur typée du réglage, `undefined` si elle n'est pas du type attendu. */
function typed(d: Def, raw: unknown): Scalar | undefined {
  const env = envName(d) !== null;
  if (d.kind === 'int') {
    const n = env ? (typeof raw === 'string' && /^\d{1,15}$/.test(raw.trim()) ? Number(raw.trim()) : NaN) : typeof raw === 'number' ? raw : NaN;
    return inRange(d, n) ? n : undefined;
  }
  if (d.kind === 'enum') return typeof raw === 'string' && (d.values ?? []).includes(raw) ? raw : undefined;
  if (env) return typeof raw !== 'string' ? undefined : ON.test(raw.trim()) ? true : OFF.test(raw.trim()) ? false : undefined;
  return typeof raw === 'boolean' ? raw : undefined;
}
function rawOf(d: Def, root: Record<string, unknown>): unknown {
  const n = envName(d);
  if (n === null) return Object.hasOwn(root, d.key) ? root[d.key] : undefined;
  return isObj(root.env) && Object.hasOwn(root.env, n) ? root.env[n] : undefined;
}

/** Les réglages du catalogue tels que le texte du fichier les donne (PUR). `text` null : fichier absent, tout au défaut. */
export function claudeSettingsOf(text: string | null, file: string): ClaudeSettingsView {
  let root: Record<string, unknown> = {}, error: string | null = null;
  if (text !== null) {
    try { const j = parse(text); if (isObj(j)) root = j; else error = T('settings.json : un objet { … } est attendu', 'settings.json: an object { … } is expected'); }
    catch (e) { error = T('settings.json illisible : ', 'settings.json unreadable: ') + (e as Error).message; }
  }
  const items = CATALOG.map((d): ClaudeSettingItem => {
    const raw = rawOf(d, root), set = raw !== undefined, v = set ? typed(d, raw) : undefined;
    return {
      id: d.key, key: d.key, group: d.group(), label: d.label(), help: d.help(),
      kind: d.kind, min: d.min ?? null, max: d.max ?? null, values: d.values ?? null, unit: d.unit ?? null, def: d.def,
      set, invalid: set && v === undefined, value: v ?? null, raw: set && v === undefined ? (JSON.stringify(raw) ?? '').slice(0, 80) : null,
    };
  });
  return { file, exists: text !== null, error, items };
}

const read = (file: string): string | null => { try { return readFileSync(file, 'utf8'); } catch { return null; } };
export const readClaudeSettings = (file: string): ClaudeSettingsView => claudeSettingsOf(read(file), file);

/** Ce qui s'écrit dans le fichier pour `value`, ou le refus (`error`). `null` et un interrupteur à « non » : retrait. */
function toWrite(d: Def, value: unknown): { write: unknown } | { remove: true } | { error: string } {
  if (value === null || (d.kind === 'flag' && value === false)) return { remove: true };
  const env = envName(d) !== null;
  if (d.kind === 'int') {
    if (typeof value !== 'number' || !Number.isInteger(value)) return { error: T('nombre entier attendu', 'whole number expected') };
    if (!inRange(d, value)) return { error: T(`valeur attendue entre ${d.min ?? 0} et ${d.max}`, `value expected between ${d.min ?? 0} and ${d.max}`) };
    return { write: env ? String(value) : value };
  }
  if (d.kind === 'enum') return typeof value === 'string' && (d.values ?? []).includes(value) ? { write: value } : { error: T('valeur attendue : ', 'expected value: ') + (d.values ?? []).join(', ') };
  if (typeof value !== 'boolean') return { error: T('oui ou non attendu', 'yes or no expected') };
  return { write: env ? (value ? '1' : '0') : value };
}

export interface ClaudeSettingSave { saved: boolean; error: string | null; backup: string | null; view: ClaudeSettingsView }
/** Règle (`value`) ou retire (`null`) UN réglage du catalogue dans le fichier, le reste gardé. Refusé sans rien écrire :
 *  réglage hors catalogue, valeur hors type ou hors bornes, fichier illisible, rien à changer. */
export function setClaudeSetting(file: string, id: unknown, value: unknown, now = new Date()): ClaudeSettingSave {
  const current = read(file);
  const fail = (error: string): ClaudeSettingSave => ({ saved: false, error, backup: null, view: claudeSettingsOf(current, file) });
  const d = CATALOG.find((x) => x.key === id);
  if (!d) return fail(T('réglage inconnu', 'unknown setting'));
  let root: unknown = {};
  if (current !== null) { try { root = parse(current); } catch (e) { return fail(T('settings.json illisible, non modifié : ', 'settings.json unreadable, left untouched: ') + (e as Error).message); } }
  if (!isObj(root)) return fail(T('settings.json : un objet { … } est attendu', 'settings.json: an object { … } is expected'));
  const w = toWrite(d, value);
  if ('error' in w) return fail(w.error);
  const n = envName(d);
  if (n !== null && root.env !== undefined && !isObj(root.env)) return fail(T('settings.json : le bloc env n’est pas un objet', 'settings.json: the env block is not an object'));
  const before = JSON.stringify(rawOf(d, root));
  if ('remove' in w) {
    if (n === null) delete root[d.key]; else if (isObj(root.env)) delete root.env[n];
  } else if (n === null) root[d.key] = w.write;
  else root.env = { ...(isObj(root.env) ? root.env : {}), [n]: w.write };
  if (JSON.stringify(rawOf(d, root)) === before) return fail(T('rien à changer', 'nothing to change'));
  const indent = current === null ? '  ' : /\n([ \t]+)"/.exec(current)?.[1] ?? '  ';
  const text = JSON.stringify(root, null, indent) + '\n';
  const backup = writeConfig(file, current, text, now);
  return { saved: true, error: null, backup, view: claudeSettingsOf(text, file) };
}
