// SONDE « chrome » (registre : probes.ts) — `{ "id": "chrome", "label": "Chrome", "icon": "🌐", "probe": "chrome" }`, à la place de
// `check` : un Chrome de CE poste fait-il tourner l'extension par laquelle les sessions pilotent le navigateur ? Aucune
// commande ne le dit ; l'hôte de messagerie native que Chrome lance tient un tube nommé
// `claude-mcp-browser-bridge-<utilisateur>` (Windows), dont on lit la PRÉSENCE sans jamais s'y connecter. Vert : il
// existe. Orange « fermé » : il n'existe pas — un état normal (Chrome se ferme tous les soirs), donc jamais de
// notification. Ailleurs que sous Windows : « non pris en charge ». La case ne dit PAS que l'extension est connectée au
// compte : seule une session le sait. Le nom du navigateur auquel Claude Code du poste s'est apparié (`.claude.json`)
// est montré au survol. Vérifiée une fois par minute (`everyMinutes` : 1 par défaut pour cette sonde).
import { readdir } from 'node:fs/promises';
import { userInfo } from 'node:os';
import type { ProbeContext, ProbeResult } from './probes.ts';

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : null);
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[\r\n]+/g, ' ').trim().slice(0, max) : '');

/** Ce que la sonde « chrome » a vu. `running` : null quand le système n'est pas pris en charge. */
export interface ChromeSeen { running: boolean | null; name: string }
export type ChromeProbe = () => Promise<ChromeSeen>;
const BRIDGE = 'claude-mcp-browser-bridge-';
/** Pur : le tube de l'extension est-il parmi `pipes` (noms des tubes du poste) pour l'utilisateur `user` ? */
export const bridgeUp = (pipes: readonly string[], user: string): boolean => { const want = (BRIDGE + user).toLowerCase(); return !!user && pipes.some((p) => p.toLowerCase() === want); };
/** Pur : le nom du navigateur apparié, lu dans le contenu de `.claude.json` ; '' s'il n'y en a pas. */
export const pairedBrowser = (claudeJson: unknown): string => text(obj(obj(claudeJson)?.chromeExtension)?.pairedDeviceName, 60);
/** Pur : l'état que donne la sonde « chrome ». */
export const readChrome = (r: ChromeSeen): ProbeResult =>
  ({ state: r.running === null ? 'unsupported' : r.running ? 'ok' : 'off', detail: r.running === null ? '' : r.name });
/** La sonde réelle. `claudeJson` : le contenu de `.claude.json`, déjà lu ailleurs (trust.ts). */
export const chromeProbe = (claudeJson: () => unknown = () => undefined): ChromeProbe => async () => {
  if (process.platform !== 'win32') return { running: null, name: '' };
  let user = ''; try { user = userInfo().username; } catch { /* compte illisible : aucun tube ne conviendra */ }
  return { running: bridgeUp(await readdir('\\\\.\\pipe\\'), user), name: pairedBrowser(claudeJson()) };
};
/** La sonde telle que le registre la donne : ce qu'elle voit, lu en état. */
export const chrome = (ctx: ProbeContext) => { const see = chromeProbe(ctx.claudeJson); return async (): Promise<ProbeResult> => readChrome(await see()); };
