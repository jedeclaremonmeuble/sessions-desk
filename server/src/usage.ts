// Quota des comptes Claude (Get-ClaudeUsage) et conversions de dates du lanceur (ConvertTo-LaunchMs).
import type { Config } from './config.ts';
import { mtimeMs, psString, readJson, readText, stripBom } from './util.ts';
import { dirname, join } from 'node:path';

/**
 * ConvertTo-LaunchMs. Côté PowerShell, ConvertFrom-Json a déjà converti les chaînes ISO en DateTime ; ici elles
 * arrivent en texte : Date.parse les lit de la même façon (Z ou décalage ⇒ instant exact, sans décalage ⇒ heure
 * locale, comme un DateTime « Unspecified » passé par ToUniversalTime). Nombre ou texte illisible ⇒ 0.
 */
export function launchMs(v: unknown): number {
  if (typeof v !== 'string') return 0;
  const t = Date.parse(v.trim());
  return Number.isFinite(t) ? t : 0;
}
const msOrNull = (v: unknown): number | null => {
  if (v === null || v === undefined || psString(v) === '') return null;
  const x = launchMs(v);
  return x ? x : null;
};

/** Arrondi .NET par défaut (Math.Round, [int]/[long] d'un double) : au pair le plus proche. */
export function roundHalfEven(x: number, digits = 0): number {
  const f = 10 ** digits; const y = x * f;
  const r = Math.round(y);
  const half = Math.abs(y - Math.trunc(y)) === 0.5;
  return (half ? (r % 2 === 0 ? r : r - 1) : r) / f;
}

let cache: { stamp: number; value: unknown[] } = { stamp: -1, value: [] };

/** Get-ClaudeUsage : relevé d'un collecteur externe (module « quota »), relu seulement quand le fichier change. */
export function readClaudeUsage(cfg: Config): unknown[] {
  const f = usageFile(cfg);
  if (!f) return [];
  const stamp = mtimeMs(f);
  if (stamp === cache.stamp) return cache.value;
  let value: unknown[] = [];
  try {
    const j = JSON.parse(stripBom(readText(f) ?? '')) as Record<string, Record<string, unknown>>;
    value = Object.entries(j).map(([uuid, a]) => {
      let limits: unknown[] = [];
      try {
        if (a.limitsJson) {
          const parsed = JSON.parse(String(a.limitsJson)) as unknown;
          limits = (Array.isArray(parsed) ? parsed : [parsed]).map((x) => {
            const l = (x ?? {}) as Record<string, unknown>;
            const scope = l.scope as { model?: { display_name?: unknown } } | undefined;
            return { kind: psString(l.kind), pct: l.percent ?? null, model: scope?.model?.display_name ?? null, resetsAt: msOrNull(l.resets_at), active: Boolean(l.is_active), severity: psString(l.severity) };
          });
        }
      } catch { limits = []; }
      return {
        uuid, alias: a.alias ?? null, plan: a.plan ?? null, status: psString(a.status),
        weeklyPct: a.weeklyPct ?? null, weeklyResetsAt: msOrNull(a.weeklyResetsAt), weeklyProjectedPct: a.weeklyProjectedPct ?? null, weeklyFullAt: msOrNull(a.weeklyFullAt),
        fiveHourPct: a.fiveHourPct ?? null, fiveHourResetsAt: msOrNull(a.fiveHourResetsAt), measuredAt: msOrNull(a.measuredAt), limits,
      };
    });
  } catch { value = []; }
  cache = { stamp, value };
  return value;
}
/**
 * Compte Claude CONNECTÉ : `oauthAccount.accountUuid` de la configuration globale de Claude Code — `.claude.json` du
 * dossier de configuration quand CLAUDE_CONFIG_DIR le déplace, sinon celui du dossier personnel (à côté de ~/.claude).
 * Plusieurs comptes partagent le même profil (bascule par /login) : c'est celui-là que consomment les sessions.
 * Relu seulement quand le fichier change ; null si illisible ou déconnecté.
 */
export interface Account { uuid: string; email: string; org: string }
let acctCache: { file: string; stamp: number; value: Account | null } = { file: '', stamp: -1, value: null };
/** La configuration globale de Claude Code, où qu'elle soit (voir plus haut). */
export function claudeConfigFile(cfg: Config): string {
  const inDir = join(cfg.claude, '.claude.json');
  return mtimeMs(inDir) ? inDir : join(dirname(cfg.claude), '.claude.json');
}
export function activeAccount(cfg: Config): Account | null {
  const f = claudeConfigFile(cfg);
  const stamp = mtimeMs(f);
  if (f === acctCache.file && stamp === acctCache.stamp) return acctCache.value;
  let value: Account | null = null;
  try {
    const j = JSON.parse(stripBom(readText(f) ?? '')) as { oauthAccount?: { accountUuid?: unknown; emailAddress?: unknown; organizationUuid?: unknown } };
    const uuid = psString(j.oauthAccount?.accountUuid);
    value = uuid ? { uuid, email: psString(j.oauthAccount?.emailAddress), org: psString(j.oauthAccount?.organizationUuid) } : null;
  } catch { /* illisible : inconnu */ }
  acctCache = { file: f, stamp, value };
  return value;
}
export const activeAccountUuid = (cfg: Config): string | null => activeAccount(cfg)?.uuid ?? null;

/**
 * DEPUIS QUAND ce compte est le compte connecté. `.claude.json` ne le dit pas : le serveur note l'heure à laquelle il
 * VOIT le compte changer (`since`), et la garde d'un démarrage à l'autre (state.ts). `since` vaut 0 tant qu'il n'a vu
 * aucune bascule (premier relevé) : rien n'est alors dit des sessions. Déconnecté ou illisible (`uuid` null) : le
 * relevé d'avant est gardé — une reconnexion au même compte n'est pas une bascule. Pure.
 */
export interface AccountSince { uuid: string; since: number }
export function accountSince(prev: AccountSince | null, uuid: string | null, now: number): AccountSince | null {
  if (!uuid) return prev;
  if (!prev) return { uuid, since: 0 };
  return prev.uuid === uuid ? prev : { uuid, since: now };
}
/** Relevé gardé sur disque : rien d'autre qu'un identifiant et une heure. Pure. */
export function readAccountSince(v: unknown): AccountSince | null {
  const o = v && typeof v === 'object' ? v as Record<string, unknown> : null;
  return o && typeof o.uuid === 'string' && o.uuid && typeof o.since === 'number' && Number.isFinite(o.since) && o.since >= 0 ? { uuid: o.uuid, since: o.since } : null;
}
/**
 * Cette session tourne-t-elle encore sous le compte D'AVANT la bascule ? Oui quand son process a démarré avant
 * (`startedAt` < `since`) et que son transcript ne porte, depuis, aucune ligne `credential_org` au nom de
 * l'organisation du compte connecté (`org`, `orgAt` : mcp.ts). Claude Code écrit cette ligne au début d'un tour quand
 * le compte a changé : une session qui a retravaillé sous le nouveau compte n'est donc plus signalée, une session au
 * repos depuis la bascule le reste jusqu'à sa relance. Deux comptes de la même organisation ne se distinguent pas par
 * cette ligne : la session reste signalée jusqu'à sa relance. Aucune bascule vue (`since` 0) : non. Pure.
 */
export function onFormerAccount(s: { startedAt: number; org: string | null; orgAt: number | null }, acct: { org: string } | null, since: number): boolean {
  if (!acct || !since || !s.startedAt || s.startedAt >= since) return false;
  return !(s.org !== null && s.org === acct.org && s.orgAt !== null && s.orgAt >= since);
}
/**
 * Marque `active` le relevé du compte connecté (pure). Compte connecté inconnu ⇒ aucun n'est marqué.
 * Compte connecté connu SANS relevé (bascule par /login, avant la prochaine mesure) : une ligne « en attente » à son nom
 * (status `pending`, aucun chiffre) — sinon la page prendrait le relevé d'un autre compte pour celui des sessions.
 */
export function markActiveAccount(quota: unknown[], acct: { uuid: string; email?: string } | string | null): unknown[] {
  const a = typeof acct === 'string' ? { uuid: acct, email: '' } : acct;
  const out: Record<string, unknown>[] = quota.map((q) => ({ ...(q as Record<string, unknown>), active: !!a && (q as { uuid?: unknown }).uuid === a.uuid }));
  if (a && !out.some((q) => q.active)) {
    out.push({ uuid: a.uuid, alias: a.email || a.uuid.slice(0, 8), plan: null, status: 'pending', weeklyPct: null, weeklyResetsAt: null, weeklyProjectedPct: null, weeklyFullAt: null,
      fiveHourPct: null, fiveHourResetsAt: null, measuredAt: null, limits: [], active: true });
  }
  return out;
}

/**
 * Compte ATTENDU dans un dossier (`newSession.accounts` de config.json) : celui de la règle dont le dossier est `path`
 * ou le contient, la plus précise l'emportant. `root` : la racine du dépôt quand `path` est un worktree rangé
 * ailleurs — essayée quand `path` ne tombe sous aucune règle. Casse et sens des barres ignorés. Aucune règle : null. Pure.
 */
export function expectedAccount(rules: readonly { account: string; folder: string }[], path: string, root: string | null = null): string | null {
  const norm = (p: string): string => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  const hit = (p: string): string | null => {
    const n = norm(p); let best: { account: string; len: number } | null = null;
    for (const r of rules) { const f = norm(r.folder); if ((n === f || n.startsWith(f + '/')) && (!best || f.length > best.len)) best = { account: r.account, len: f.length }; }
    return best ? best.account : null;
  };
  return !rules.length || !path ? null : hit(path) ?? (root ? hit(root) : null);
}

/** Fichier du relevé : celui du module « quota », '' s'il est éteint. */
export const usageFile = (cfg: Config): string => cfg.modules.quota?.file ?? '';
export const readUsageRaw = (cfg: Config): unknown => { const f = usageFile(cfg); return f ? readJson(f) : undefined; };

/**
 * Proposition de prompt FORCÉE malgré le quota ? Claude Code (2.1.329) cesse d'en générer dès que le quota n'est plus
 * « allowed » (alerte) et après 8 tours sans personne, SAUF si `CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION` vaut vrai — dans
 * l'environnement ou dans le bloc `env` de ~/.claude/settings.json (relu quand il change). La page s'en sert pour dire
 * si le mode dégradé coupe les propositions. Lue au démarrage de chaque session : une session plus ancienne que le
 * réglage n'en profite pas (`since` = date du fichier, approximation).
 */
let sugCache: { stamp: number; value: { forced: boolean; since: number | null } } = { stamp: -1, value: { forced: false, since: null } };
const truthy = (v: unknown): boolean => /^(1|true|yes|on)$/i.test(String(v ?? '').trim());
export function promptSuggestionSetting(cfg: Config, env: NodeJS.ProcessEnv = process.env): { forced: boolean; since: number | null } {
  if (truthy(env.CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION)) return { forced: true, since: null };
  const f = join(cfg.claude, 'settings.json'); const stamp = mtimeMs(f);
  if (stamp === sugCache.stamp) return sugCache.value;
  let forced = false;
  try { const j = JSON.parse(stripBom(readText(f) ?? '')) as { env?: Record<string, unknown> }; forced = truthy(j.env?.CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION); } catch { /* illisible : non forcé */ }
  sugCache = { stamp, value: { forced, since: forced && stamp ? Math.trunc(stamp) : null } };
  return sugCache.value;
}
