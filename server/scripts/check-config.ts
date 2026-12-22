// Vérifie un fichier de configuration avec config.schema.json : `npm run check-config [-- <fichier>]`.
// Sans argument : --config absent ⇒ SD_CONFIG, puis ~/.claude/sessions-desk/config.json (comme le serveur).
// Dit aussi les types de tâche sans terminal (`modules.headless.kinds`) refusés par le contrôle de leurs options.
// Code de sortie : 0 conforme, 1 écarts au schéma ou type refusé, 2 fichier absent ou JSON invalide.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseHeadless } from '../src/modules.ts';
import { describe, validate } from '../src/schema.ts';

const file = resolve(process.argv[2] ?? process.env.SD_CONFIG ?? join(process.env.USERPROFILE ?? homedir(), '.claude', 'sessions-desk', 'config.json'));
if (!existsSync(file)) { console.error(`${file} : absent`); process.exit(2); }
let raw: unknown;
try { const t = readFileSync(file, 'utf8'); raw = JSON.parse(t.charCodeAt(0) === 0xfeff ? t.slice(1) : t); } catch (e) { console.error(`${file} : JSON invalide (${(e as Error).message})`); process.exit(2); }
const lines = describe(validate(raw));
// Un type de tâche peut être conforme au schéma et refusé quand même : ses options ne disent pas tout ce qu'il charge.
const home = process.env.USERPROFILE ?? homedir();
const modules = (raw as { modules?: { headless?: unknown } } | null)?.modules;
const refused = parseHeadless(modules?.headless, { home, localAppData: process.env.LOCALAPPDATA ?? home, temp: process.env.TEMP ?? home })?.refused ?? [];
if (!lines.length && !refused.length) { console.log(`${file} : conforme`); process.exit(0); }
if (lines.length) console.log(`${file} : ${lines.length} écart(s) au schéma`);
for (const l of lines) console.log(`  ${l}`);
if (refused.length) console.log(`${file} : ${refused.length} type(s) de tâche sans terminal refusé(s)`);
for (const r of refused) console.log(`  modules.headless.kinds, type « ${r.id} » : ${r.why}`);
process.exit(1);
