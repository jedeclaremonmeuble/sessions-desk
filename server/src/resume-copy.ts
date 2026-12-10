// SESSION COPIÉE À SA REPRISE — ce qui tenait à l'ancienne conversation suit sa copie.
//
// Une conversation commencée sous un compte et reprise sous un autre (`--resume` après un changement de compte) ouvre
// le dialogue d'account-copy.ts. Qu'il soit validé par le serveur ou à la main, « Copy to … and continue » ne reprend
// pas la conversation : Claude Code en écrit une COPIE, sous un nouvel identifiant (son titre finit par « (Branch) »),
// et le process continue dans la copie. L'ancienne reste fermée.
//
// Tout ce que le poste range par identifiant de session restait alors à l'ancienne : une réponse Teams attendue par
// elle la rouvrait (une copie de plus, jamais listée sous l'identifiant cherché), puis une seconde fois, puis plus rien —
// la réponse n'était remise à personne, alors que la copie était ouverte et au repos.
//
// Le relevé : un process vu d'abord sous une session A, qui n'y a jamais travaillé (il attendait au dialogue), est
// ensuite listé sous une session B. C'est une copie quand le transcript de B nomme A comme origine (ligne
// `derived-from`, `branch` ou `fork` : session-context.ts) et que A n'est ouverte nulle part. Le serveur fait alors
// suivre B comme pour une passation (Server.#handoffFollow). Un `/clear`, ou une branche créée à la main dans une
// session qui a déjà travaillé, ne sont pas relevés : l'ancienne conversation garde ce qui lui tient.
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { newContext, scanContext } from './session-context.ts';
import { T } from './i18n.ts';
import { GUID, ieq, psString } from './util.ts';

/** Le transcript de la copie est attendu ce temps-là ; au-delà, le changement de session est oublié. */
export const CONFIRM_MS = 2 * 60_000;
/** Délai minimal entre deux lectures du transcript d'une même copie. */
export const CONFIRM_EVERY_MS = 10_000;
/** Origines qui disent une copie (`via` de la ligne `derived-from`). */
const COPY_VIA = new Set(['branch', 'fork']);
const CHUNK = 4 * 1024 * 1024;

/** Une session de l'état, ce que le relevé en lit. */
export interface CopySeen { pid: number; sessionId: string; status?: unknown; headless?: boolean }
export interface ResumeCopy { from: string; to: string; pid: number }

interface Track { sid: string; worked: boolean }
interface Pending extends ResumeCopy { until: number; readAt: number }

const works = (s: CopySeen): boolean => ['idle', 'busy', 'shell'].some((x) => ieq(psString(s.status), x));

/** Les sessions dont le transcript `path` se dit issu : identifiant (minuscules) → comment. Vide : illisible, ou rien. */
export function derivedFrom(path: string): Map<string, string> {
  const acc = newContext();
  let fd: number | null = null;
  try {
    fd = openSync(path, 'r');
    const size = fstatSync(fd).size, buf = Buffer.allocUnsafe(Math.min(CHUNK, Math.max(1, size)));
    for (let off = 0; off < size;) {
      const n = readSync(fd, buf, 0, buf.length, off);
      if (n <= 0) break;
      const next = scanContext(buf.subarray(0, n), off, acc, off + n >= size);
      off = next > off ? next : off + n;   // une ligne plus longue que la tranche : on avance quand même
    }
  } catch { /* transcript absent ou en cours d'écriture : relu plus tard */ } finally { if (fd !== null) try { closeSync(fd); } catch { /* idem */ } }
  return acc.from;
}

/** Rattachement demandé à la main (POST /api/copy-follow) pour une copie faite avant que le serveur ne sache la relever,
 *  ou pendant qu'il était arrêté : pourquoi le refuser, ou null. Mêmes preuves que le relevé — le transcript de `to`
 *  nomme `from` comme origine d'une copie, et `from` n'est pas ouverte. `open` : les sessions ouvertes. PURE. */
export function copyFollowRefused(from: string, to: string, open: ReadonlySet<string>, derived: ReadonlyMap<string, string>): string | null {
  if (!GUID.test(from.toLowerCase()) || !GUID.test(to.toLowerCase()) || from.toLowerCase() === to.toLowerCase()) return T('identifiant de session invalide', 'invalid session id');
  if ([...open].some((id) => id.toLowerCase() === from.toLowerCase())) return T('la session d’origine est ouverte : elle garde ce qui lui tient', 'the original session is open: it keeps what it holds');
  const via = derived.get(from.toLowerCase());
  if (via === undefined || !COPY_VIA.has(via)) return T('cette session n’est pas une copie de l’autre, d’après son transcript', 'this session is not a copy of the other one, according to its transcript');
  return null;
}

/** Le relevé, tenu par le serveur principal : `tick` à chaque passe de veille rend les copies constatées, une fois chacune. */
export class ResumeCopies {
  #byPid = new Map<number, Track>();
  #pending: Pending[] = [];
  readonly #derived: (to: string) => ReadonlyMap<string, string>;
  /** `derived(to)` : les origines que nomme le transcript de la session `to` (derivedFrom). */
  constructor(derived: (to: string) => ReadonlyMap<string, string>) { this.#derived = derived; }

  tick(sessions: readonly CopySeen[], now: number): ResumeCopy[] {
    const live = sessions.filter((s) => !s.headless && s.pid > 0 && !!s.sessionId);
    const pids = new Set(live.map((s) => s.pid)), open = new Set(live.map((s) => s.sessionId));
    for (const pid of [...this.#byPid.keys()]) if (!pids.has(pid)) this.#byPid.delete(pid);
    for (const s of live) {
      const t = this.#byPid.get(s.pid);
      if (t && t.sid === s.sessionId) { if (works(s)) t.worked = true; continue; }
      // Le process a changé de session sans avoir travaillé dans la première : une copie, si son transcript le confirme.
      if (t && !t.worked && !this.#pending.some((p) => p.pid === s.pid && p.to === s.sessionId)) {
        this.#pending = this.#pending.filter((p) => p.pid !== s.pid);
        this.#pending.push({ from: t.sid, to: s.sessionId, pid: s.pid, until: now + CONFIRM_MS, readAt: 0 });
      }
      this.#byPid.set(s.pid, { sid: s.sessionId, worked: works(s) });
    }
    const out: ResumeCopy[] = [], keep: Pending[] = [];
    for (const p of this.#pending) {
      // L'ancienne est ouverte ailleurs, la copie est partie, ou son transcript n'a rien dit à temps : rien ne suit.
      if (now > p.until || open.has(p.from) || this.#byPid.get(p.pid)?.sid !== p.to) continue;
      if (now - p.readAt < CONFIRM_EVERY_MS) { keep.push(p); continue; }
      p.readAt = now;
      let via: string | undefined;
      try { via = this.#derived(p.to).get(p.from.toLowerCase()); } catch { /* relu plus tard */ }
      if (via !== undefined && COPY_VIA.has(via)) out.push({ from: p.from, to: p.to, pid: p.pid }); else keep.push(p);
    }
    this.#pending = keep;
    return out;
  }
}
