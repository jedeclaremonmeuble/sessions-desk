// Le tableau de bord du module « datadog » : le montrer, le pousser, créer son partage intégrable.
//
//   npm run datadog -- print     la définition qui serait poussée
//   npm run datadog -- push      crée le tableau, ou REMPLACE celui que nomme modules.datadog.dashboard.url
//   npm run datadog -- embed     crée un partage « secure embed » et range son secret dans dashboard.credentialFile
//
// Réglages lus dans la configuration du poste (`modules.datadog`) ; `--config <fichier>` en nomme une autre. La
// configuration n'est jamais modifiée : la commande imprime les lignes à y mettre. Aucune clé n'est imprimée.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from '../src/config.ts';
import { readKey, type DatadogModule } from '../src/datadog.ts';
import { stripBom } from '../src/util.ts';

const USAGE = 'usage : npm run datadog -- print|push|embed [--config <fichier>]';
/** Sous src/ : le déploiement ne copie du serveur que src/, scripts/ et quelques fichiers nommés. */
export const DEFAULT_DEFINITION = fileURLToPath(new URL('../src/datadog-dashboard.json', import.meta.url));

/** La définition du tableau : celle de la configuration (objet ou fichier), sinon celle livrée. `__PREFIX__` y vaut le
 *  préfixe des mesures. */
export function definition(mod: DatadogModule): Record<string, unknown> {
  const d = mod.dashboard?.definition ?? DEFAULT_DEFINITION;
  const text = typeof d === 'string' ? stripBom(readFileSync(d, 'utf8')) : JSON.stringify(d);
  const out = JSON.parse(text.replaceAll('__PREFIX__', mod.prefix)) as unknown;
  if (!out || typeof out !== 'object' || !Array.isArray((out as { widgets?: unknown }).widgets)) throw new Error('définition du tableau : un objet avec « title », « layout_type » et « widgets » est attendu');
  return out as Record<string, unknown>;
}
/** Identifiant du tableau dans son adresse (`/dashboard/abc-def-ghi/…`) ; '' : absent. PURE. */
export const dashboardId = (url: string): string => /\/dashboard\/([a-z0-9]{3}-[a-z0-9]{3}-[a-z0-9]{3})(?:[/?#]|$)/.exec(url)?.[1] ?? '';
/** Hôte de l'application web d'un site : `app.` devant les sites sans région dans leur nom. PURE. */
export const appHost = (site: string): string => (/^(?:datadoghq|ddog-gov)\./.test(site) ? 'app.' : '') + site;

export async function main(argv: string[], fetchFn: (url: string, init: RequestInit) => Promise<Response> = fetch): Promise<number> {
  const [verb, ...rest] = argv;
  if (verb !== 'print' && verb !== 'push' && verb !== 'embed') { console.error(USAGE); return 2; }
  let cfg; try { cfg = parseArgs(['--port', '8765', ...rest]); } catch (e) { console.error(`${(e as Error).message}\n${USAGE}`); return 2; }
  const mod = cfg.modules.datadog;
  if (!mod) { console.error('module « datadog » éteint (README, « Machines on a Datadog dashboard »)'); return 1; }
  try {
    const def = definition(mod);
    if (verb === 'print') { console.log(JSON.stringify(def, null, 2)); return 0; }
    const api = await readKey(mod.apiKeyFile), app = await readKey(mod.appKeyFile);
    if (!api || !app) { console.error(`clé absente ou illisible : modules.datadog.${api ? 'appKeyFile' : 'apiKeyFile'}`); return 1; }
    const call = async (method: string, path: string, body: unknown): Promise<Record<string, unknown>> => {
      const r = await fetchFn(`https://api.${mod.site}${path}`, { method, headers: { 'DD-API-KEY': api, 'DD-APPLICATION-KEY': app, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000), redirect: 'error' });
      const text = await r.text();
      if (!r.ok) throw new Error(`Datadog répond ${r.status} : ${text.slice(0, 500)}`);
      return JSON.parse(text) as Record<string, unknown>;
    };
    const url = mod.dashboard?.url ?? '', id = dashboardId(url);
    // Une adresse dont l'identifiant ne se lit pas : ne pas créer un second tableau à côté de celui qu'elle nomme.
    if (url && !id) { console.error('modules.datadog.dashboard.url : identifiant du tableau introuvable (…/dashboard/abc-def-ghi attendu)'); return 1; }
    if (verb === 'push') {
      const r = await call(id ? 'PUT' : 'POST', `/api/v1/dashboard${id ? `/${id}` : ''}`, def);
      if (id) console.log(`tableau ${id} remplacé`);
      else console.log(`tableau créé. À mettre dans modules.datadog.dashboard :\n  "url": "https://${appHost(mod.site)}/dashboard/${String(r.id)}"`);
      return 0;
    }
    // Le secret n'est donné qu'une fois : sans endroit où le ranger, ou s'il y en a déjà un, rien n'est créé.
    const file = mod.dashboard?.credentialFile ?? '';
    if (!id) { console.error('modules.datadog.dashboard.url : adresse du tableau absente (npm run datadog -- push la donne)'); return 1; }
    if (!file) { console.error('modules.datadog.dashboard.credentialFile : chemin absolu du fichier où ranger le secret'); return 1; }
    if (existsSync(file)) { console.error(`${file} existe déjà : retire-le (et l'ancien partage, dans Datadog) pour en créer un autre`); return 1; }
    writeFileSync(file, '', { mode: 0o600, flag: 'wx' });   // l'endroit s'écrit : vérifié AVANT de créer le partage
    let kept = false;
    try {
      const vars = Array.isArray(def.template_variables) ? def.template_variables as { name?: unknown; prefix?: unknown }[] : [];
      const r = await call('POST', `/api/v2/dashboard/${id}/shared/secure-embed`, { data: { type: 'secure_embed_request', attributes: {
        title: typeof def.title === 'string' ? def.title : 'Sessions Desk', status: 'active', global_time: { live_span: '1d' }, global_time_selectable: true,
        selectable_template_vars: vars.map((v) => ({ name: String(v.name), prefix: String(v.prefix ?? v.name), default_values: ['*'], visible_tags: [] })),
        viewing_preferences: { high_density: false, theme: 'system' } } } });
      const a = (r.data as { attributes?: Record<string, unknown> } | undefined)?.attributes ?? {};
      if (typeof a.credential !== 'string' || typeof a.url !== 'string') throw new Error('réponse de Datadog sans secret ni adresse : regarder les partages du tableau dans Datadog');
      writeFileSync(file, a.credential + '\n'); kept = true;
      console.log(`partage créé, secret rangé dans ${file}. À mettre dans modules.datadog.dashboard :\n  "embedUrl": "${a.url}"`);
    } finally { if (!kept) rmSync(file, { force: true }); }
    return 0;
  } catch (e) { console.error((e as Error).message); return 1; }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
