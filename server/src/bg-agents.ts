// SOUS-AGENTS D'ARRIÈRE-PLAN ENCORE AU TRAVAIL — une session qui confie un travail à un sous-agent d'arrière-plan finit
// son tour tout de suite : Claude Code la déclare « idle » alors que le sous-agent travaille dans son process. La fermer
// ou la relancer à ce moment-là l'interrompt, et son travail est perdu (« didn't finish before the previous session
// ended » à la reprise). Tout ce qui ferme sans clic (fermeture automatique, relance à la fin du tour, passation)
// lisait ce repos comme un feu vert.
//
// Claude Code écrit, par sous-agent, `<transcript sans .jsonl>/subagents/agent-<id>.jsonl` et `agent-<id>.meta.json`
// (`requestShape: "background"`, puis `finished: true` à sa fin). Format non documenté : un fichier illisible ne
// retient rien. Un sous-agent interrompu ne reçoit jamais `finished` ; on le tient donc pour au travail seulement si
// son transcript a été écrit par le process actuel de la session, et depuis moins de AGENT_QUIET_MS.
//
// Le relevé rejoint les tâches programmées de la session (`scheduled`, kind 'agent', non durable) : les mêmes gardes
// le lisent (Actions.pendingJobs, closable, idleOutsideWorktree, cannotStart) et la page le montre au même endroit.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Scheduled } from './scheduled.ts';
import { fileStamp, readJson } from './util.ts';

/** Silence au-delà duquel un sous-agent jamais noté fini est tenu pour interrompu (un appel d'outil dure 10 min au plus). */
export const AGENT_QUIET_MS = 30 * 60_000;
/** Durée de vie d'un relevé tant que le statut de la session ne change pas. */
const KEEP_MS = 5000;
const DESC_MAX = 200;

/** Ce sous-agent travaille-t-il encore ? `meta` : son .meta.json ; `lastWrite` : dernière écriture de son transcript ;
 *  `startedAt` : démarrage du process de la session (0 : inconnu). Pure. */
export function agentRunning(meta: unknown, lastWrite: number, startedAt: number, now: number): boolean {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return false;
  const m = meta as Record<string, unknown>;
  if (m.requestShape !== 'background' || m.finished === true) return false;
  return lastWrite > 0 && lastWrite >= startedAt && now - lastWrite < AGENT_QUIET_MS;
}

/** Relevé des sous-agents d'arrière-plan au travail, par transcript de session. Refait à chaque changement de statut
 *  (la fin du tour est le moment où la question se pose), sinon gardé KEEP_MS ; un sous-agent fini n'est plus relu. */
export class AgentScan {
  readonly #c = new Map<string, { key: string; at: number; out: Scheduled[] }>();
  readonly #done = new Set<string>();

  /** `turn` : ce qui change quand le statut de la session change (statut et son heure). */
  running(transcript: string, startedAt: number, now: number, turn: string): Scheduled[] {
    const c = this.#c.get(transcript);
    if (c && c.key === turn && now - c.at < KEEP_MS && now >= c.at) return c.out;
    const out = this.#read(transcript.replace(/\.jsonl$/i, ''), startedAt, now);
    this.#c.delete(transcript); this.#c.set(transcript, { key: turn, at: now, out });
    for (const k of [...this.#c.keys()].slice(0, Math.max(0, this.#c.size - 500))) this.#c.delete(k);
    return out;
  }

  #read(dir: string, startedAt: number, now: number): Scheduled[] {
    const sub = join(dir, 'subagents');
    let names: string[];
    try { names = readdirSync(sub); } catch { return []; }
    const out: Scheduled[] = [];
    for (const n of names) {
      const m = /^agent-([A-Za-z0-9]+)\.meta\.json$/.exec(n);
      if (!m) continue;
      const metaFile = join(sub, n);
      if (this.#done.has(metaFile)) continue;
      const last = fileStamp(join(sub, `agent-${m[1]}.jsonl`))?.mtimeMs ?? 0;
      if (!(last >= startedAt && now - last < AGENT_QUIET_MS)) continue;   // muet ou d'un process précédent : sans lire son .meta.json
      const meta = readJson(metaFile) as Record<string, unknown> | undefined;
      if (meta && typeof meta === 'object' && meta.finished === true) { this.#done.add(metaFile); continue; }
      if (!agentRunning(meta, last, startedAt, now)) continue;
      const d = typeof meta!.description === 'string' ? meta!.description.trim().slice(0, DESC_MAX) : '';
      out.push({ id: `agent-${m[1]}`, kind: 'agent', at: null, cron: null, recurring: false, durable: false, prompt: d, since: fileStamp(metaFile)?.mtimeMs ?? 0 });
    }
    if (this.#done.size > 20_000) this.#done.clear();
    return out.sort((a, b) => a.since - b.since || a.id.localeCompare(b.id));
  }
}

/** Les sous-agents d'arrière-plan parmi ce qui retient une session. */
export const agentsOf = (jobs: readonly Scheduled[]): Scheduled[] => jobs.filter((j) => j.kind === 'agent');
