// NAVIGATEUR QU'UNE SESSION PILOTE — par l'extension Chrome (outils `mcp__claude-in-chrome__*`). Claude Code ne publie
// nulle part quel navigateur une session a pris, ni qu'elle attend qu'on en choisisse un ; on le reconstitue depuis le
// transcript, pendant la lecture partagée de mcp.ts (LineTap) :
//  - une ligne `assistant` qui appelle un de ces outils : on retient l'identifiant de l'appel (`tool_use.id`), l'outil,
//    l'heure, et pour `select_browser` l'identifiant du navigateur demandé (`input.deviceId`) ;
//  - la ligne de résultat qui porte cet identifiant (`tool_use_id`) dit ce qui s'est passé. Elle pèse parfois plusieurs
//    Mo (capture d'écran) : on n'en lit que le DÉBUT (4 Ko), où se trouvent toujours l'identifiant et le début du texte
//    — mesuré sur 17 761 résultats : identifiant à 1 792 octets au plus. Seule la liste des navigateurs
//    (`list_connected_browsers`, 4 Ko au plus) est lue en entier.
// Quatre états, celui du DERNIER appel : `driving` (un navigateur a répondu), `choose` (plusieurs navigateurs connectés au
// compte, aucun choisi pour la session), `absent` (extension non connectée, ou aucun navigateur dans la liste),
// `timeout` (choix demandé dans Chrome, personne n'a répondu). Les trois derniers arrêtent la session : `blocked`, tant
// que l'utilisateur n'a pas repris la main par un prompt (il a alors vu le refus ; un nouvel essai redira l'état).
// Le nom vient de la réponse d'un choix (« Selected browser "…" ») ou de la liste (`inUse`) ; l'identifiant, de
// `select_browser` ou de la liste. Un choix fait depuis Chrome (`switch_browser`) ne donne que le nom.
// Textes non documentés, réunis ici : un texte non reconnu vaut « un navigateur a répondu », jamais une erreur.
//
// SUR QUEL POSTE EST UN NAVIGATEUR — rien de ce que reçoit une session ne le dit (les navigateurs s'appellent
// « Browser 1 », « Browser 2 », et `isLocal` ne compare que le système). Le seul repère d'un poste est le navigateur
// auquel SON Claude Code s'est apparié (`chromeExtension` de `.claude.json` : le dernier choisi, celui qu'une session
// prend d'office). Chaque poste le publie dans son état (`pairedBrowser`) ; la page rapproche les postes (`browserPlace`
// dans page/app.js). Ce n'est pas une preuve d'emplacement : deux postes appariés au même navigateur se voient, et
// l'un des deux pilote alors le Chrome de l'autre.
import type { LineTap } from './scheduled.ts';

export type BrowserState = 'driving' | 'choose' | 'absent' | 'timeout';
/** Ce que l'état d'une session porte (`browser`) ; absent tant qu'elle n'a rien demandé au navigateur. */
export interface BrowserView { state: BrowserState; name: string; deviceId: string | null; at: number | null; blocked: boolean }

interface Call { tool: string; deviceId: string | null; at: number | null }
export interface BrowserFold {
  /** Appels dont le résultat n'est pas encore lu : identifiant → ce qui a été demandé. */
  calls: Map<string, Call>;
  state: BrowserState | null; name: string; deviceId: string | null; at: number | null;
  /** L'utilisateur a envoyé un prompt depuis le dernier résultat. */
  answered: boolean;
}
/** Le navigateur auquel Claude Code d'un poste est apparié. */
export interface PairedBrowser { deviceId: string; name: string }
/** Lu dans le contenu de `.claude.json` ; null s'il n'y en a pas. PURE. */
export function pairedOf(claudeJson: unknown): PairedBrowser | null {
  const c = isObj(claudeJson) && isObj(claudeJson.chromeExtension) ? claudeJson.chromeExtension : null;
  return c ? readPaired({ deviceId: c.pairedDeviceId, name: c.pairedDeviceName }) : null;
}
/** Le même, reçu de l'état d'un autre poste : rien n'y est cru sur parole. PURE. */
export function readPaired(v: unknown): PairedBrowser | null {
  if (!isObj(v) || typeof v.deviceId !== 'string' || !DEVICE.test(v.deviceId)) return null;
  return { deviceId: v.deviceId, name: typeof v.name === 'string' ? clean(v.name) : '' };
}

export const newBrowser = (): BrowserFold => ({ calls: new Map(), state: null, name: '', deviceId: null, at: null, answered: false });

const PREFIX = 'mcp__claude-in-chrome__', MAX_CALLS = 200;
const DEVICE = /^[A-Za-z0-9-]{8,64}$/;
const clean = (s: string): string => s.replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, 60);
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/** Applique une ligne `assistant` (texte JSON) : retient les appels aux outils du navigateur. PURE (modifie `f`). */
export function applyBrowserUse(f: BrowserFold, line: string): void {
  let o: unknown; try { o = JSON.parse(line); } catch { return; }
  if (!isObj(o) || o.isSidechain === true || !isObj(o.message) || !Array.isArray(o.message.content)) return;
  const t = typeof o.timestamp === 'string' ? Date.parse(o.timestamp) : NaN;
  for (const b of o.message.content) {
    if (!isObj(b) || b.type !== 'tool_use' || typeof b.id !== 'string' || typeof b.name !== 'string' || !b.name.startsWith(PREFIX)) continue;
    const tool = b.name.slice(PREFIX.length), d = isObj(b.input) ? b.input.deviceId : null;
    f.calls.set(b.id, { tool, deviceId: tool === 'select_browser' && typeof d === 'string' && DEVICE.test(d) ? d : null, at: Number.isFinite(t) ? t : null });
    if (f.calls.size > MAX_CALLS) f.calls.delete(f.calls.keys().next().value!);   // résultat jamais écrit (session coupée)
  }
}

const CHOOSE = /Multiple Chrome browsers are connected/, ABSENT = /Browser extension is not connected/, TIMEOUT = /No browser responded within the timeout/;
// Dans la ligne, le texte du résultat est du JSON dans du JSON : les guillemets du nom y sont échappés.
const SELECTED = /Selected browser \\?"((?:[^"\\]|\\[^"])*?)\\?"\./;
const unescape = (s: string): string => { try { return String(JSON.parse('"' + s + '"')); } catch { return s; } };

/** La liste rendue par `list_connected_browsers`, tirée du texte du résultat ; null si elle est illisible. PURE. */
export function browserList(text: string): { deviceId: string; name: string; inUse: boolean }[] | null {
  let l: unknown; try { l = JSON.parse(text); } catch { return null; }
  if (!Array.isArray(l)) return null;
  return l.flatMap((x) => isObj(x) && typeof x.deviceId === 'string' && DEVICE.test(x.deviceId)
    ? [{ deviceId: x.deviceId, name: typeof x.name === 'string' ? clean(x.name) : '', inUse: x.inUse === true }] : []);
}

/** Applique le résultat de l'appel `id`. `head` : le début de la ligne (assez pour le début du texte) ; `list` : le
 *  texte entier du résultat quand l'outil est la liste des navigateurs. PURE (modifie `f`). */
export function applyBrowserResult(f: BrowserFold, id: string, head: string, list?: string | null): void {
  const c = f.calls.get(id); if (!c) return;
  f.calls.delete(id);
  const set = (state: BrowserState): void => { f.state = state; f.at = c.at; f.answered = false; };
  if (CHOOSE.test(head)) return set('choose');
  if (ABSENT.test(head)) return set('absent');
  if (TIMEOUT.test(head)) return set('timeout');
  if (c.tool === 'list_connected_browsers') {
    const l = list == null ? null : browserList(list); if (!l) return;
    if (!l.length) { f.name = ''; f.deviceId = null; return set('absent'); }   // aucun navigateur connecté au compte
    const used = l.find((x) => x.inUse);
    if (used) { f.name = used.name; f.deviceId = used.deviceId; }                // lister n'est pas piloter : l'état ne change pas
    return;
  }
  if (c.tool === 'select_browser' || c.tool === 'switch_browser') {
    const m = SELECTED.exec(head); if (!m) return;
    f.name = clean(unescape(m[1]!)); f.deviceId = c.deviceId;                    // choisi depuis Chrome : identifiant inconnu
    return set('driving');
  }
  set('driving');                                                                 // un navigateur a répondu, même par un refus
}

/** Un prompt de l'utilisateur : il a vu ce que la session a dit du navigateur. PURE (modifie `f`). */
export function applyBrowserPrompt(f: BrowserFold): void { if (f.state) f.answered = true; }

/** Ce que l'état de la session porte ; null tant qu'elle n'a rien demandé au navigateur. PURE. */
export function browserView(f: BrowserFold | null): BrowserView | null {
  if (!f || !f.state) return null;
  return { state: f.state, name: f.name, deviceId: f.deviceId, at: f.at, blocked: f.state !== 'driving' && !f.answered };
}

const HEAD = 4096, USE_MAX = 256 * 1024, LIST_MAX = 64 * 1024, PROMPT_MAX = 64 * 1024;
const RESULT_ID = /"tool_use_id":"([A-Za-z0-9_-]{1,80})"/g;

/** Le texte du premier bloc du résultat d'outil d'une ligne `user`, ou null. PURE. */
export function resultText(line: string): string | null {
  let o: unknown; try { o = JSON.parse(line); } catch { return null; }
  const c = isObj(o) && isObj(o.message) ? o.message.content : null; if (!Array.isArray(c)) return null;
  for (const b of c) {
    if (!isObj(b) || b.type !== 'tool_result') continue;
    if (typeof b.content === 'string') return b.content;
    if (Array.isArray(b.content)) for (const x of b.content) if (isObj(x) && x.type === 'text' && typeof x.text === 'string') return x.text;
  }
  return null;
}

/** État replié de chaque transcript lu par la boucle (sessions ouvertes), tenu au fil de la lecture partagée. */
export class BrowserScan implements LineTap {
  readonly #c = new Map<string, BrowserFold>();
  reset(path: string): void { this.#c.set(path, newBrowser()); }
  forget(path: string): void { this.#c.delete(path); }
  line(path: string, buf: Buffer, from: number, to: number): void {
    const f = this.#c.get(path); if (!f) return;
    const n = to - from, head = buf.toString('utf8', from, Math.min(to, from + HEAD));
    if (head.includes('"isSidechain":true')) return;
    // Le rôle est au début de la ligne (`message.role`) ; la clé `type` de la ligne, elle, vient parfois après le message.
    if (head.includes('"role":"assistant"')) {
      // Filtre sur les octets avant tout décodage : la plupart des réponses n'appellent pas le navigateur.
      if (n <= USE_MAX && buf.subarray(from, to).includes('"name":"' + PREFIX)) applyBrowserUse(f, buf.toString('utf8', from, to));
      return;
    }
    if (!head.includes('"role":"user"')) return;
    const ids = [...head.matchAll(RESULT_ID)];
    if (!ids.length) { if (f.state && !f.answered && n <= PROMPT_MAX && !head.includes('"isMeta":true') && !head.includes('"tool_result"')) applyBrowserPrompt(f); return; }
    // Une ligne porte parfois plusieurs résultats (appels en parallèle). Le texte d'un résultat est juste après son
    // identifiant, ou juste avant quand c'est un refus : on lit entre l'identifiant d'avant et celui d'après.
    ids.forEach((m, i) => {
      const c = f.calls.get(m[1]!); if (!c) return;
      const part = head.slice(i ? ids[i - 1]!.index + ids[i - 1]![0].length : 0, ids[i + 1]?.index ?? head.length);
      applyBrowserResult(f, m[1]!, part, c.tool === 'list_connected_browsers' && n <= LIST_MAX ? resultText(buf.toString('utf8', from, to)) : null);
    });
  }
  /** L'état déjà replié de `path`, sans rien lire ; null s'il n'a jamais été lu. */
  peek(path: string): BrowserFold | null { return this.#c.get(path) ?? null; }
}
