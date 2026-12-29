// `sd` — LA COMMANDE DES SESSIONS : ce qu'une session Claude Code lance pour travailler avec une autre session du
// poste, par le serveur déjà en service (aucune dépendance : ce fichier se copie tel quel dans la skill, voir
// scripts/install-skill.ts).
//
//   sd list                              les sessions ouvertes : identifiant, état, titre, dossier
//   sd read <session> [--screen]         sa dernière réponse en entier (ou l'écran de son terminal)
//   sd send <session> <message…> [--reopen]   lui taper un message
//   sd wait <session> [<session>…] [--all] [--until idle|blocked|any] [--timeout <s>]
//   sd ask  <session> <message…> [--timeout <s>] [--reopen]   envoyer, attendre la fin de son tour, afficher sa réponse
//   sd new  <dossier> <message…> [--name <titre>] [--branch <nom>] [--model <m>] [--report] [--plan]   ouvrir une session neuve sur ce premier message
//       --report : sa réponse est tapée dans la session qui l'a lancée à la fin de son tour (report-back.ts)
//       --delegated : lancée de son propre chef, sous le mandat de délégation posé depuis la page (delegation.ts) ;
//       implique --report
//       --plan : la session démarre en mode plan — le premier message part derrière « /plan », comme la case du
//       formulaire Nouvelle session. Elle propose un plan puis attend, dans son dialogue, l'accord de la personne.
//   sd delegation                        le mandat de délégation de CETTE session : places prises et restantes
//   sd detach <sujet> <exposé…> --chat <chatId>   un NOUVEAU sujet arrivé dans un fil que CETTE session tient part dans
//       une session neuve, vide, ouverte sur l'exposé (POST /api/new-subject, handoff.ts). Seule commande par laquelle
//       une session en ouvre une autre sans mandat ni demande : le poste doit l'avoir allumée
//       (`modules.teams.detachNewSubject`), et le serveur la plafonne.
//   sd caveat <texte…> [--default] [--ticket <réf>]   déclarer un point d'attention de CETTE session
//   sd caveat --drop <id>                retirer un point qu'elle a déclaré
//   sd caveats                           ses points déclarés
//
// POINT D'ATTENTION (points.ts, POST /api/point) : ce que la personne doit avoir vu avant d'agir sur le travail
// livré — une limite ou un coût connu, ou (`--default`) une décision que la session a prise seule faute de réponse. La
// page le garde sous les yeux jusqu'à « Vu ». Un point par appel, pour la session qui lance la commande
// (CLAUDE_CODE_SESSION_ID) : une session n'en déclare pas pour une autre.
//
// SESSION NEUVE : `new` poste /api/new, la route du formulaire « Nouvelle session » — mêmes refus (dossier non
// proposé, dossier non approuvé par Claude Code, branche déjà prise). Le premier message porte la marque et le nom de
// la session qui lance : la page le montre comme tel. Elle est NOMMÉE (`--name`, sinon taskName : le début de la
// tâche) : sans nom, Claude Code tirerait son titre du premier message, donc du titre de la session qui lance. La commande rend la main dès que la session est listée, sans
// attendre sa réponse (`sd wait`, puis `sd read`).
//
// PLUSIEURS SESSIONS : `wait` en prend plusieurs — pour celle qui en a lancé d'autres (`new`) et attend leur retour. Il
// rend la main dès que l'UNE d'elles a fini, ou quand TOUTES ont fini avec `--all`, et écrit une ligne par session.
// Une session fermée pendant l'attente compte comme finie (état `closed`).
//
// AUTRES POSTES (clé `peers`) : leurs sessions ouvertes sont dans la liste, marquées du poste (« @poste »), et se lisent,
// s'attendent et reçoivent un message comme celles d'ici, par le relais du serveur (/api/peer/<poste>/…). « <ref>@<poste> »
// ne cherche que sur ce poste ; un pid seul désigne toujours une session d'ici. `new` et les sessions fermées restent
// à ce poste-ci. Un poste qui ne répond plus pendant une attente n'est pas une session fermée : on continue d'attendre.
//
// SESSION FERMÉE : quand aucune session ouverte ne correspond, la cible est cherchée parmi les sessions fermées
// (/api/closed). `read` la lit telle quelle. `send` et `ask` la nomment et s'arrêtent ; avec `--reopen` ils la
// rouvrent d'abord dans un nouvel onglet (/api/reopen, comme le bouton de la page), attendent qu'elle soit prête, puis
// envoient. La réouverture n'est jamais implicite : un titre approximatif ne relance pas un process.
//
// <session> : son pid, le début de son identifiant (4 caractères au moins) ou un morceau de son titre (un seul
// résultat). États : working (au travail), blocked (un dialogue attend la personne), idle (prête).
//
// GARDE-FOUS :
//  - tout message est précédé de la marque SESSION_MARK et du nom de la session qui l'envoie : celle qui le reçoit,
//    et la personne qui relit, savent qu'il ne vient pas d'elle. Il ne commence donc jamais par « / » : aucune
//    commande n'est lancée chez l'autre ;
//  - la commande ne sait PAS répondre à un dialogue (permission, question) : `send` et `ask` sont refusés par le
//    serveur quand la session n'est pas prête, et aucune touche ne s'envoie. Un dialogue reste à la personne ;
//  - une session ne s'écrit pas à elle-même (CLAUDE_CODE_SESSION_ID).
// Un délai dépassé ne prouve pas que rien n'est parti : relire (`sd read`) avant de renvoyer.
// Codes de sortie : 0 fait · 1 refusé ou erreur · 2 commande mal écrite · 3 délai dépassé · 4 la session est bloquée.
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Début de tout message envoyé par une session à une autre. Même texte dans quiet.ts (un tel message ne marque pas
 *  « vue » la réponse que la personne n'a pas encore lue). */
export const SESSION_MARK = '📨 Session ';

export interface Sess { pid: number; sessionId: string; title?: string | null; name?: string | null; status?: string | null; cwd?: string | null; headless?: boolean; statusSince?: number | null; /** Session fermée (/api/closed) : dernière activité. */ lastActivity?: number | null; /** Autre poste qui la porte ; absent : ce poste-ci. */ machine?: string }
/** Un autre poste, tel que l'état le donne. */
export interface PeerState { name: string; ok: boolean; error?: string | null; sessions?: Sess[] }
export type State = 'working' | 'blocked' | 'idle';
export interface Args { cmd: 'list' | 'read' | 'send' | 'wait' | 'ask' | 'new' | 'close' | 'caveat' | 'caveats' | 'delegation' | 'detach' | 'help'; /** `detach` : le fil d'où vient le nouveau sujet. */ chat: string; /** `caveat` : décision prise par défaut. */ byDefault: boolean; /** `caveat` : ticket concerné. */ ticket: string; /** `caveat` : identifiant du point à retirer. */ drop: string; /** La session visée ; pour `new`, le dossier. */ target: string; /** `wait` : toutes les sessions visées (la première est `target`). */ targets: string[]; /** `wait` : attendre toutes les sessions, pas la première. */ all: boolean; text: string; branch: string; model: string; /** `new` : nom de la session lancée. */ name: string; screen: boolean; json: boolean; reopen: boolean; /** `new` : la réponse de la session lancée est tapée dans celle-ci à la fin de son tour. */ report: boolean; /** `new` : lancée sous le mandat de délégation (implique `report`). */ delegated: boolean; /** `new` : la session lancée démarre en mode plan (`/plan` devant le premier message). */ plan: boolean; until: 'idle' | 'blocked' | 'any'; timeout: number; port: number }

export const USAGE = `sd — work with the other Claude Code sessions of this machine (through Sessions Desk)

  sd list                               open sessions: id, state, title, folder
  sd read <session> [--screen]          its last reply in full (or its terminal screen)
  sd send <session> <message…> [--reopen]   type a message into it
  sd wait <session> [<session>…] [--all] [--until idle|blocked|any] [--timeout <seconds>]
  sd ask  <session> <message…> [--timeout <seconds>] [--reopen]   send, wait for its turn to end, print its reply
  sd new  <folder> <message…> [--name <title>] [--branch <name>] [--model <model>] [--report] [--delegated] [--plan]   start a new session on that first message; --report: its reply is typed into this session when its turn ends; --delegated: started on your own initiative, under this session's delegation mandate (implies --report); --plan: it starts in plan mode, proposes a plan and waits in its dialog for the person's approval
  sd close <session>                    close an idle session of this machine, the way the page does (never a working or blocked one)
  sd delegation                         this session's delegation mandate: child sessions started and left
  sd detach <subject> <brief…> --chat <chatId>   a NEW subject a colleague opened in a thread of THIS session goes to a fresh, empty session started on your brief
  sd caveat <text…> [--default] [--ticket <ref>]   declare a caveat of THIS session; --drop <id> removes one
  sd caveats                            the caveats this session declared

<session>: its pid, the start of its id (4 characters or more), or a piece of its title (one match only). Sessions of
your other machines ("peers") are listed too, marked @machine; <session>@<machine> looks there only (a pid alone is
always a session of this machine). Closed sessions and new: this machine only.
States: working, blocked (a dialog waits for the person), idle (ready).
A closed session: read works as is; send and ask name it and stop, unless --reopen is given — it is then reopened
in a new tab first.
new: <folder> is one Sessions Desk offers for a new session ("." is the current one); --branch starts it in a fresh
worktree on that new branch; --name gives its title (default: the start of the message). It returns once the session is listed, without waiting for its reply (sd wait, sd read).
wait with several sessions returns once ONE of them is done, or once ALL are with --all, and prints one line per
session (id, state, title); a session closed meanwhile counts as done (state: closed).
detach: only when a message you were handed says so (a colleague opened an unrelated subject in a thread you hold),
and only for real work — a one-line answer needs no session. <subject>: a few words, it names the session; <brief>:
who asks, their messages quoted as they are, the useful context — the fresh session knows nothing else. The machine
must allow it, and the server caps it; a refusal says why: tell the user, do not start the session another way.
caveat: one thing the user must have seen before acting on what you delivered — a known limit or cost, or, with
--default, a decision you took yourself because nobody answered. One per call, one or two plain sentences. The page
keeps it in front of the user until they mark it seen; it is not a message and starts nothing.
Options: --json (list, read, caveats), --port <n> (default: SD_PORT, else 8765). Default timeout: 600 s.
Exit codes: 0 done · 1 refused or error · 2 bad command · 3 timed out · 4 the session is blocked.`;

/** `sd close` : ce que dit la commande d'après la session visée et, si la fermeture a été demandée, la réponse de
 *  /api/close. Seule une session AU REPOS de ce poste se ferme : jamais une session qui travaille ou qui attend la
 *  personne, jamais en forçant — la page reste le lieu de ces gestes. `r` absent : avant la demande (null : demander).
 *  Pure. */
export function closeVerdict(t: Pick<Sess, 'status' | 'machine'>, what: string, closed: boolean, r?: { error?: unknown; forced?: unknown; needForce?: unknown }): { code: number; text: string } | null {
  if (closed) return { code: 0, text: `${what} is already closed` };
  if (t.machine) return { code: 1, text: `not closed — ${what} is a session of ${t.machine}: close works on this machine only` };
  const st = stateOf(t);
  if (st !== 'idle') return { code: st === 'blocked' ? 4 : 1, text: `not closed — ${what} is ${st}${st === 'blocked' ? ': a dialog waits for the person' : ''}. Only an idle session is closed from here; the user can close it from the page` };
  if (!r) return null;
  if (r.error) return { code: 1, text: `not closed — ${String(r.error)}${r.needForce ? '. Closing it anyway is the user\'s decision, from the page' : ''}` };
  return { code: 0, text: `closed ${what}${r.forced ? ' (/exit could not be typed: its process was stopped)' : ''} — its conversation can still be read (sd read) and reopened` };
}

/** `sd close` : la fermeture de fond n° `id` telle que l'état la publie (`closes`, gardée une minute après sa fin) —
 *  son résultat une fois finie, null tant qu'elle tourne, 'gone' quand l'état ne la liste pas (serveur redémarré). Pure. */
export function closeResult(st: { closes?: unknown } | null | undefined, id: unknown): { error?: unknown; forced?: unknown; needForce?: unknown } | 'gone' | null {
  const job = (Array.isArray(st?.closes) ? st.closes as { id?: unknown; running?: unknown; result?: unknown }[] : []).find((c) => c && c.id === id);
  if (!job) return 'gone';
  return job.running || !job.result || typeof job.result !== 'object' ? null : job.result;
}

/** `sd detach` : ce que dit la commande d'après la réponse de /api/new-subject. Pure. */
export function detachVerdict(subject: string, r: { error?: unknown; sessionId?: unknown }): { code: number; text: string } {
  if (r.error || typeof r.sessionId !== 'string') return { code: 1, text: `not detached — ${String(r.error ?? 'refused')}. The subject stays here: say so first in your reply to the user, and do not start a session for it another way` };
  const id = r.sessionId.slice(0, 8);
  return { code: 0, text: `session ${id} is opening on "${subject}", from your brief only. Do not work on that subject here. Say first in your reply to the user that it is a new subject and that session ${id} carries it. The thread stays yours: if a later message there is about that subject, pass it on as it is (sd send ${id} <the message, and from whom>) instead of handling it` };
}

/** `sd delegation` : le mandat de la session, tel que l'état le donne ({ max, used }). Pure. */
export function delegationLine(d: unknown): string {
  const o = d && typeof d === 'object' ? d as Record<string, unknown> : null;
  if (!o || typeof o.max !== 'number' || typeof o.used !== 'number') return 'No delegation mandate on this session: start a session only when the user asks for one.';
  const left = Math.max(0, o.max - o.used);
  return left ? `Delegation mandate: ${o.used} of ${o.max} child sessions started, ${left} left — sd new <folder> "<whole task>" --name "<title>" --delegated`
    : `Delegation mandate used up: ${o.used} of ${o.max} child sessions started. Start another one only when the user asks for one.`;
}

/** Ligne de commande → demande ; une erreur d'écriture est un texte. */
export function parseArgs(argv: string[], env: Record<string, string | undefined> = {}): Args | string {
  const a: Args = { cmd: 'help', chat: '', byDefault: false, ticket: '', drop: '', target: '', targets: [], all: false, text: '', branch: '', model: '', name: '', screen: false, json: false, reopen: false, report: false, delegated: false, plan: false, until: 'any', timeout: 600, port: Number(env.SD_PORT) || 8765 };
  const rest: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i]!;
    if (x === '--screen') a.screen = true;
    else if (x === '--json') a.json = true;
    else if (x === '--reopen') a.reopen = true;
    else if (x === '--report') a.report = true;
    else if (x === '--delegated') { a.delegated = true; a.report = true; }
    else if (x === '--plan') a.plan = true;
    else if (x === '--all') a.all = true;
    else if (x === '--default') a.byDefault = true;
    else if (x === '--help' || x === '-h') return { ...a, cmd: 'help' };
    else if (x === '--until' || x === '--timeout' || x === '--port' || x === '--branch' || x === '--model' || x === '--name' || x === '--ticket' || x === '--drop' || x === '--chat') {
      const v = argv[++i];
      if (v === undefined) return `${x}: a value is expected`;
      if (x === '--branch') a.branch = v; else if (x === '--model') a.model = v; else if (x === '--name') a.name = v; else if (x === '--ticket') a.ticket = v; else if (x === '--drop') a.drop = v; else if (x === '--chat') a.chat = v;
      else if (x === '--until') { if (v !== 'idle' && v !== 'blocked' && v !== 'any') return '--until: idle, blocked or any'; a.until = v; }
      else { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > (x === '--port' ? 65535 : 3600)) return `${x}: ${x === '--port' ? 'a port number' : 'between 1 and 3600 seconds'}`; if (x === '--port') a.port = n; else a.timeout = n; }
    }
    else if (x === '--') { rest.push(...argv.slice(i + 1)); break; }
    else if (x.startsWith('--') && rest.length < 2) return `unknown option ${x}`;   // après la cible, tout est le message
    else rest.push(x);
  }
  const cmd = rest.shift();
  if (cmd === undefined || cmd === 'help') return a;
  if (cmd !== 'list' && cmd !== 'read' && cmd !== 'send' && cmd !== 'wait' && cmd !== 'ask' && cmd !== 'new' && cmd !== 'close' && cmd !== 'caveat' && cmd !== 'caveats' && cmd !== 'delegation' && cmd !== 'detach') return `unknown command ${cmd}`;
  a.cmd = cmd;
  if (a.reopen && cmd !== 'send' && cmd !== 'ask') return '--reopen: with send or ask only';
  if (a.report && cmd !== 'new') return `${a.delegated ? '--delegated' : '--report'}: with new only`;
  if (a.plan && cmd !== 'new') return '--plan: with new only';
  if ((a.branch || a.model || a.name) && cmd !== 'new') return `${a.branch ? '--branch' : a.model ? '--model' : '--name'}: with new only`;
  if (a.all && cmd !== 'wait') return '--all: with wait only';
  if (a.chat && cmd !== 'detach') return '--chat: with detach only';
  if ((a.byDefault || a.ticket || a.drop) && cmd !== 'caveat') return `${a.byDefault ? '--default' : a.ticket ? '--ticket' : '--drop'}: with caveat only`;
  if (cmd === 'list' || cmd === 'caveats' || cmd === 'delegation') return rest.length ? `${cmd} takes no argument` : a;
  if (cmd === 'caveat') {
    a.text = rest.join(' ').trim();
    if (a.drop) return a.text || a.byDefault || a.ticket ? 'caveat --drop <id>: nothing else is expected' : /^[A-Za-z0-9-]{1,16}$/.test(a.drop) ? a : '--drop: the id of the caveat (sd caveats)';
    return a.text ? a : 'caveat: a text is expected';
  }
  a.target = rest.shift() ?? '';
  if (!a.target) return cmd === 'new' ? 'new: which folder?' : cmd === 'detach' ? 'detach: which subject?' : `${cmd}: which session?`;
  if (cmd === 'wait') { a.targets = [a.target, ...rest]; return a; }
  a.text = rest.join(' ').trim();
  if ((cmd === 'send' || cmd === 'ask' || cmd === 'new') && !a.text) return `${cmd}: a message is expected`;
  if (cmd === 'detach' && !a.text) return 'detach: a brief for the fresh session is expected (who asks, their messages, the useful context)';
  if (cmd === 'detach' && !a.chat) return 'detach: --chat <chatId> is expected (the thread the new subject arrived in)';
  if ((cmd === 'read' || cmd === 'close') && a.text) return `${cmd}: unexpected "${a.text}"`;
  return a;
}

export function stateOf(s: Pick<Sess, 'status'>): State {
  const st = String(s.status ?? '').toLowerCase();
  return st === 'busy' ? 'working' : st === 'idle' || st === 'shell' ? 'idle' : 'blocked';
}
export const titleOf = (s: Sess): string => String(s.title || s.name || '').replace(/\s+/g, ' ').trim() || '(untitled)';

/** Début du refus de `pick` quand aucune session ouverte ne correspond : la cible est alors cherchée parmi les fermées. */
export const NO_OPEN = 'no open session matches';
/** La session FERMÉE que `ref` désigne (début de l'identifiant, ou morceau du titre) ; null : aucune ; un texte :
 *  plusieurs. Jamais par pid : une session fermée n'en a plus. */
export function pickClosed(closed: Sess[], ref: string): Sess | string | null {
  const r = ref.trim().toLowerCase();
  let hit: Sess[] = /^[0-9a-f-]{4,36}$/.test(r) ? closed.filter((s) => s.sessionId.toLowerCase().startsWith(r)) : [];
  if (!hit.length) hit = closed.filter((s) => titleOf(s).toLowerCase().includes(r));
  if (!hit.length) return null;
  if (hit.length > 1) return `no open session matches "${ref}", and it matches ${hit.length} closed sessions: ${hit.slice(0, 6).map((s) => `${s.sessionId.slice(0, 8)} "${titleOf(s)}"`).join(', ')} — use the id`;
  return { ...hit[0]!, pid: 0, status: 'closed' };
}
/** Les sessions ouvertes d'ici et des autres postes qui répondent ; une session vue des deux côtés est celle d'ici. */
export function allSessions(local: Sess[], peers: PeerState[]): Sess[] {
  const ids = new Set(local.map((s) => s.sessionId));
  return [...local, ...peers.flatMap((p) => (p.ok ? (p.sessions ?? []).filter((s) => !ids.has(s.sessionId)).map((s) => ({ ...s, machine: p.name })) : []))];
}
/** Un autre poste n'est pas encore lu : le serveur ne les lit que tant qu'on le lui demande, et le premier état ne
 *  porte que ce qu'il savait. */
export const peersPending = (peers: PeerState[]): boolean => peers.some((p) => !p.ok && !p.error);
/** « <ref>@<poste> » : la référence et le poste, quand ce poste est connu (sinon le « @ » fait partie du titre cherché). */
export function splitRef(ref: string, machines: string[]): { ref: string; machine: string | null } {
  const m = /^(.+)@([A-Za-z0-9-]+)$/.exec(ref.trim()), name = m?.[2]!.toLowerCase();
  return m && machines.some((x) => x.toLowerCase() === name) ? { ref: m[1]!.trim(), machine: name! } : { ref: ref.trim(), machine: null };
}
/** Le poste dans une ligne : « @poste » ; rien pour ce poste-ci. */
const at = (s: Pick<Sess, 'machine'>): string => (s.machine ? `@${s.machine}` : '');
/** La route d'une session : celle d'ici, ou le relais vers son poste. */
export const routeOf = (s: Pick<Sess, 'machine'>, path: string): string => (s.machine ? `/api/peer/${encodeURIComponent(s.machine)}${path.slice(4)}` : path);
/** La session que `ref` désigne parmi les sessions ouvertes (jamais une session sans terminal, jamais soi-même).
 *  `machines` : les autres postes ; `me` : le nom de celui-ci (« <ref>@<ce poste> » ne cherche qu'ici). */
export function pick(sessions: Sess[], ref: string, self: string | null, machines: string[] = [], me: string | null = null): Sess | string {
  const t = splitRef(ref, me ? [...machines, me] : machines), here = !!t.machine && !!me && t.machine === me.toLowerCase();
  const open = sessions.filter((s) => !s.headless && (t.machine ? (here ? !s.machine : s.machine?.toLowerCase() === t.machine) : true)), r = t.ref.toLowerCase();
  // Dans l'ordre : le pid exact, puis le début de l'identifiant (qui peut n'être fait que de chiffres), puis le titre.
  // Un pid ne vaut que sur son poste : sans poste nommé, celui d'ici.
  let hit: Sess[] = /^\d+$/.test(r) ? open.filter((s) => String(s.pid) === r && (t.machine || !s.machine)) : [];
  if (!hit.length && /^[0-9a-f-]{4,36}$/.test(r)) hit = open.filter((s) => s.sessionId.toLowerCase().startsWith(r));
  if (!hit.length) hit = open.filter((s) => titleOf(s).toLowerCase().includes(r));
  if (!hit.length) return `${NO_OPEN} "${ref}" (sd list)`;
  if (hit.length > 1) return `"${ref}" matches ${hit.length} sessions: ${hit.slice(0, 6).map((s) => `${s.sessionId.slice(0, 8)}${at(s)} "${titleOf(s)}"`).join(', ')} — use the id`;
  if (self && hit[0]!.sessionId.toLowerCase() === self.toLowerCase()) return 'that is this very session';
  return hit[0]!;
}

/** Nom d'une session lancée par `new` sans `--name` : le début de la tâche, sur une ligne, sans guillemet double,
 *  coupé à un mot vers 60 caractères ; sa première phrase seulement quand elle suffit. Pure. */
export function taskName(text: string): string {
  const t = text.replace(/[\u0000-\u001f\u007f"]+/g, ' ').replace(/\s+/g, ' ').trim();
  const first = /^(.{12,}?[.!?])(\s|$)/.exec(t)?.[1] ?? t;
  if (first.length <= 60) return first.replace(/[.!?]$/, '');
  const cut = first.slice(0, 60), sp = cut.lastIndexOf(' ');
  return (sp > 30 ? cut.slice(0, sp) : cut).replace(/[\s,;:]+$/, '') + '…';
}

/** Un texte sur la ligne unique d'un message : chaque retour à la ligne devient « ⏎ » (une ligne vide : deux), que la
 *  page redessine (sesMsg). Même règle dans report-back.ts. Pure. */
export const oneLine = (text: string): string =>
  text.replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').trim().replace(/\n{3,}/g, '\n\n').replace(/\n/g, ' ⏎ ').replace(/⏎ {2}⏎/g, '⏎ ⏎');

/** Le message tel qu'il est tapé : marqué, signé de la session qui l'envoie, sur une ligne. `machine` : le poste d'où il
 *  part, quand il va sur un autre (« id@poste » : de quoi lui répondre). */
export function wrap(from: Sess | null, text: string, machine: string | null = null): string {
  const who = from ? `« ${titleOf(from).replace(/[«»]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80)} » (${from.sessionId.slice(0, 8)}${machine ? `@${machine}` : ''})` : '(unknown)';
  return `${SESSION_MARK}${who} : ${oneLine(text)}`;
}

/** Premier message d'une session lancée par `new`. `plan` : derrière « /plan », DEVANT la marque — une commande ne
 *  compte qu'en tête du message — ; la session démarre en mode plan, la marque et la tâche en sont la description. Pure. */
export const firstPrompt = (from: Sess | null, text: string, plan: boolean): string => (plan ? '/plan ' : '') + wrap(from, text);

export interface Item { r?: string; t?: string; n?: string }
/** Dernière réponse de la session : les textes de l'assistant depuis le dernier message reçu. `strict` : rien si elle
 *  n'a encore rien écrit depuis (sinon on remonte à la réponse du tour d'avant — pour `read` pendant un tour). */
export function lastReply(items: Item[], strict = true): string {
  const out: string[] = [];
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i]!;
    if (it.r === 'user') { if (out.length || strict) break; continue; }
    if (it.r === 'assistant' && !it.n && String(it.t ?? '').trim()) out.unshift(String(it.t).trim());
  }
  return out.join('\n\n');
}

export function row(s: Sess): string {
  return `${s.sessionId.slice(0, 8)}  ${stateOf(s).padEnd(7)}  ${titleOf(s)}${s.machine ? `  ${at(s)}` : ''}${s.cwd ? `  —  ${s.cwd}` : ''}`;
}

/** Un point d'une session, tel que l'état le porte (`points`) : `kind` absent pour un point resté ouvert, `state` pour
 *  un point déclaré déjà vu ou confirmé. */
export interface CaveatRow { id: string; kind?: string; text: string; ticket?: string | null; state?: string }
/** Les points que la session a déclarés, parmi ses points. Pure. */
export function caveatsOf(points: unknown): CaveatRow[] {
  return (Array.isArray(points) ? points as CaveatRow[] : []).filter((p) => p && typeof p.id === 'string' && typeof p.text === 'string' && (p.kind === 'note' || p.kind === 'default'));
}
/** Un point déclaré, sur une ligne. Pure. */
export function caveatRow(p: CaveatRow): string {
  return `${p.id}  ${p.kind === 'default' ? 'default' : 'note   '}  ${p.state === 'confirmed' ? 'confirmed' : p.state === 'seen' ? 'seen     ' : 'unseen   '}  ${p.text}${p.ticket ? `  [${p.ticket}]` : ''}`;
}

export type WaitEnd = { end: 'ok'; state: State } | { end: 'timeout'; state: State | null } | { end: 'gone' } | { end: 'stalled' };
/** Attend que la session soit dans l'état voulu. `started` : on vient de lui écrire — on exige d'abord de la voir au
 *  travail ou bloquée (sinon « stalled » après `startMs`), pour qu'un état d'avant l'envoi ne termine pas l'attente. */
export async function waitFor(get: () => Promise<Sess | null>, opt: { until: 'idle' | 'blocked' | 'any'; timeoutMs: number; started?: boolean; since?: number | null; startMs?: number; everyMs?: number },
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)), now: () => number = Date.now): Promise<WaitEnd> {
  const t0 = now(), every = opt.everyMs ?? 1500, startMs = opt.startMs ?? 20_000;
  let moved = !opt.started, last: State | null = null, since: number | null | undefined = opt.since;   // `since` : le statusSince relevé AVANT l'envoi
  for (;;) {
    const s = await get();
    if (!s) return { end: 'gone' };
    last = stateOf(s);
    if (!moved) { if (since === undefined) since = s.statusSince ?? null; if (last !== 'idle' || (s.statusSince ?? null) !== since) moved = true; }
    if (moved && last !== 'working' && (opt.until === 'any' || opt.until === last)) return { end: 'ok', state: last };
    if (moved && opt.until === 'idle' && last === 'blocked' && opt.started) return { end: 'ok', state: last };   // ask : un dialogue met fin à l'attente
    if (!moved && now() - t0 >= startMs) return { end: 'stalled' };
    if (now() - t0 >= opt.timeoutMs) return { end: 'timeout', state: last };
    await sleep(every);
  }
}

export type ManyState = State | 'closed';
export interface ManyEnd { end: 'ok' | 'timeout'; /** État de chaque session, par identifiant : celui où elle a fini, sinon le dernier lu. */ states: Map<string, ManyState>; /** Celles qui ont fini. */ done: Set<string> }
/** Attend plusieurs sessions : la première qui a fini, ou toutes (`all`). « Fini » comme pour une seule : plus au
 *  travail, dans l'état voulu ; une session qui n'est plus listée est finie (`closed`). Une session qui a fini le
 *  reste, même si quelqu'un la relance pendant qu'on attend les autres. Une lecture de l'état par passage. */
export async function waitMany(getAll: () => Promise<Sess[]>, ids: readonly string[], opt: { until: 'idle' | 'blocked' | 'any'; all: boolean; timeoutMs: number; everyMs?: number },
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)), now: () => number = Date.now): Promise<ManyEnd> {
  const t0 = now(), states = new Map<string, ManyState>(), done = new Set<string>();
  for (;;) {
    const open = new Map((await getAll()).map((s) => [s.sessionId, s]));
    for (const id of ids) {
      if (done.has(id)) continue;
      const s = open.get(id), st: ManyState = s ? stateOf(s) : 'closed';
      states.set(id, st);
      if (st === 'closed' || (st !== 'working' && (opt.until === 'any' || opt.until === st))) done.add(id);
    }
    if (opt.all ? done.size === ids.length : done.size > 0) return { end: 'ok', states, done };
    if (now() - t0 >= opt.timeoutMs) return { end: 'timeout', states, done };
    await sleep(opt.everyMs ?? 1500);
  }
}

export type OpenEnd = { end: 'ready'; session: Sess } | { end: 'timeout'; state: State | null };
/** Attend qu'une session qu'on vient de rouvrir soit PRÊTE : listée, et au repos sans interruption depuis `settleMs`
 *  (elle apparaît avant d'avoir fini de recharger sa conversation ; un message tapé trop tôt se perdrait). */
export async function waitOpen(get: () => Promise<Sess | null>, opt: { timeoutMs: number; settleMs?: number; everyMs?: number },
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)), now: () => number = Date.now): Promise<OpenEnd> {
  const t0 = now(), every = opt.everyMs ?? 1500, settle = opt.settleMs ?? 8000;
  let idleAt: number | null = null, last: State | null = null;
  for (;;) {
    const s = await get();
    last = s ? stateOf(s) : null;
    if (s && last === 'idle') { idleAt ??= now(); if (now() - idleAt >= settle) return { end: 'ready', session: s }; } else idleAt = null;
    if (now() - t0 >= opt.timeoutMs) return { end: 'timeout', state: last };
    await sleep(every);
  }
}

/** Attend qu'une session qu'on vient de lancer soit listée ; null : toujours absente au bout du délai. */
export async function waitListed(get: () => Promise<Sess | null>, opt: { timeoutMs: number; everyMs?: number },
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)), now: () => number = Date.now): Promise<Sess | null> {
  const t0 = now();
  for (;;) {
    const s = await get();
    if (s) return s;
    if (now() - t0 >= opt.timeoutMs) return null;
    await sleep(opt.everyMs ?? 1500);
  }
}

// ── exécution ──
async function main(argv: string[]): Promise<number> {
  const a = parseArgs(argv, process.env);
  const say = (s: string): void => { process.stdout.write(s + '\n'); }, err = (s: string): void => { process.stderr.write(s + '\n'); };
  if (typeof a === 'string') { err(`sd: ${a}\n\n${USAGE}`); return 2; }
  if (a.cmd === 'help') { say(USAGE); return 0; }
  const base = `http://localhost:${a.port}`, self = process.env.CLAUDE_CODE_SESSION_ID ?? null;
  const api = async (path: string, body?: unknown): Promise<any> => {
    const r = await fetch(base + path, body === undefined ? { headers: { 'X-SD-Lang': 'en' } }
      : { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base, 'X-SD-Lang': 'en' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok && !j.error) throw new Error(`${path.split('?')[0]}: HTTP ${r.status}`);
    return j;
  };
  if (a.cmd === 'delegation') {
    if (!self) { err('sd: this is not a Claude Code session (CLAUDE_CODE_SESSION_ID is not set)'); return 1; }
    try { say(delegationLine(((await api('/api/state')).delegations ?? {})[self.toLowerCase()])); return 0; }
    catch (e) { err(`sd: Sessions Desk does not answer on ${base} (${(e as Error).message})`); return 1; }
  }
  if (a.cmd === 'caveat' || a.cmd === 'caveats') {
    if (!self) { err('sd: this is not a Claude Code session (CLAUDE_CODE_SESSION_ID is not set): a caveat belongs to the session that declares it'); return 1; }
    try {
      if (a.cmd === 'caveats') {
        const me = ((((await api('/api/state')).sessions ?? []) as (Sess & { points?: CaveatRow[] })[]).find((s) => s.sessionId === self));
        const mine = caveatsOf(me?.points);
        if (a.json) say(JSON.stringify(mine)); else if (!mine.length) say('(no caveat declared)'); else for (const p of mine) say(caveatRow(p));
        return 0;
      }
      const r = await api('/api/point', a.drop ? { id: self, point: a.drop, state: 'dropped', by: 'session' } : { op: 'add', id: self, kind: a.byDefault ? 'default' : 'note', text: a.text, ...(a.ticket ? { ticket: a.ticket } : {}) });
      if (a.drop) { if (!r.ok) { err(`sd: no unseen caveat ${a.drop} (sd caveats)`); return 1; } say(`caveat ${a.drop} removed`); return 0; }
      if (r.error || !r.ok) { err(`sd: not declared — ${r.error ?? 'refused'}`); return 1; }
      say(`caveat ${r.point?.id} declared${a.byDefault ? ' (decision taken by default)' : ''} — the page shows it until the user marks it seen`);
      return 0;
    } catch (e) { err(`sd: Sessions Desk does not answer on ${base} (${(e as Error).message})`); return 1; }
  }
  if (a.cmd === 'detach') {
    if (!self) { err('sd: this is not a Claude Code session (CLAUDE_CODE_SESSION_ID is not set): only a session detaches a subject that reached it'); return 1; }
    try {
      const r = await api('/api/new-subject', { id: self, subject: a.target, brief: a.text, chat: a.chat });
      const v = detachVerdict(a.target, r);
      if (v.code) err(`sd: ${v.text}`); else say(v.text);
      return v.code;
    } catch (e) { err(`sd: Sessions Desk does not answer on ${base} (${(e as Error).message})`); return 1; }
  }
  let sessions: Sess[] = [], peers: PeerState[] = [], here: string | null = null;
  // Dernier état lu de chaque session d'un autre poste : son poste peut cesser de répondre sans qu'elle soit fermée.
  const seenFar = new Map<string, Sess>();
  const read = async (): Promise<Sess[]> => {
    const st = await api('/api/state');
    peers = (st.peers ?? []) as PeerState[];
    here = /^https:\/\/([^./]+)\./.exec(String(st.server?.relay?.url ?? ''))?.[1]?.toLowerCase() ?? null;
    const all = allSessions((st.sessions ?? []) as Sess[], peers), ids = new Set(all.map((s) => s.sessionId));
    for (const s of all) if (s.machine) seenFar.set(s.sessionId, s);
    for (const s of seenFar.values()) if (!ids.has(s.sessionId) && peers.some((p) => p.name === s.machine && !p.ok)) all.push(s);
    return all;
  };
  try {
    sessions = await read();
    for (let i = 0; i < 12 && peersPending(peers); i++) { await new Promise((r) => setTimeout(r, 500)); sessions = await read(); }
  }
  catch (e) { err(`sd: Sessions Desk does not answer on ${base} (${(e as Error).message})`); return 1; }
  if (a.cmd === 'list') {
    const open = sessions.filter((s) => !s.headless);
    if (a.json) say(JSON.stringify(open.map((s) => ({ id: s.sessionId, pid: s.pid, state: stateOf(s), title: titleOf(s), cwd: s.cwd ?? null, machine: s.machine ?? null, self: !!self && s.sessionId === self }))));
    else for (const s of open) say(row(s) + (self && s.sessionId === self ? '  (this session)' : ''));
    for (const p of peers) if (!p.ok) err(`sd: machine ${p.name} does not answer${p.error ? ` (${p.error})` : ''}: its sessions are not listed`);
    return 0;
  }
  if (a.cmd === 'new') {
    const cwd = resolve(a.target), id = randomUUID(), me = self ? sessions.find((s) => s.sessionId === self) ?? null : null;
    // Le compte rendu est tapé dans CETTE session : il faut que le serveur la connaisse, ouverte, sur ce poste.
    if (a.report && !me) { err('sd: --report needs this session to be listed by Sessions Desk (sd list shows no "this session"): start it without --report, then sd wait'); return 1; }
    const r = await api('/api/new', { cwd, prompt: firstPrompt(me, a.text, a.plan), sessionId: id, name: a.name.trim() || taskName(a.text), ...(a.branch ? { branch: a.branch } : {}), ...(a.model ? { model: a.model } : {}), ...(me ? { parent: me.sessionId } : {}), ...(a.report && me ? { reportTo: me.sessionId } : {}), ...(a.delegated ? { delegated: true } : {}) });
    if (r.error) {
      // Dossier refusé : dire lesquels sont proposés, plutôt que de laisser deviner.
      const offered = ((((await api('/api/folders').catch(() => ({}))).folders ?? []) as { path?: string }[]).map((f) => String(f.path ?? '')).filter(Boolean));
      const known = offered.some((f) => f.toLowerCase() === cwd.toLowerCase());
      err(`sd: not started — ${r.error}${known || !offered.length ? '' : `
Folders offered: ${offered.slice(0, 15).join(' · ')}${offered.length > 15 ? ' …' : ''}`}`);
      return 1;
    }
    const seen = await waitListed(async () => (((await api('/api/state')).sessions ?? []) as Sess[]).find((s) => s.sessionId === id) ?? null, { timeoutMs: 90_000 });
    if (!seen) { err(`sd: a tab was opened for ${id.slice(0, 8)} but the session is not listed after 90 s — it may wait on a question in its tab (folder trust), which only the person can answer. Tell them; do not start it again (sd list)`); return 3; }
    // Mode plan : elle s'arrêtera sur le dialogue d'approbation du plan, auquel seule la personne répond.
    const planned = a.plan ? ' It starts in plan mode: it will propose a plan, then wait in its dialog for the approval of the person — tell them, and never answer that dialog yourself.' : '';
    if (a.report) say(`started ${id.slice(0, 8)} in ${seen.cwd ?? cwd} — it works on your message. Its reply will be typed into this session, as a message from it, when its turn ends (also if it gets blocked or closes): end your turn now, do not wait for it or poll it.${planned}`);
    else say(`started ${id.slice(0, 8)} in ${seen.cwd ?? cwd} — it works on your message; its reply: sd wait ${id.slice(0, 8)}, then sd read ${id.slice(0, 8)}.${planned}`);
    return 0;
  }
  const names = peers.map((p) => p.name);
  if (a.cmd === 'wait' && a.targets.length > 1) {
    const picked = new Map<string, Sess>();
    for (const ref of a.targets) {
      const p = pick(sessions, ref, self, names, here);
      if (typeof p === 'string') { err(`sd: ${p.startsWith(NO_OPEN) ? `${p} — wait takes open sessions only` : p}`); return 1; }
      picked.set(p.sessionId, p);
    }
    const ids = [...picked.keys()];
    const w = await waitMany(read, ids, { until: a.until, all: a.all, timeoutMs: a.timeout * 1000 });
    for (const id of ids) say(`${id.slice(0, 8)}  ${String(w.states.get(id)).padEnd(7)}  ${titleOf(picked.get(id)!)}`);
    if (w.end === 'ok') return 0;
    err(`sd: timed out after ${a.timeout} s — ${w.done.size} of ${ids.length} done`); return 3;
  }
  const found = pick(sessions, a.target, a.cmd === 'read' ? null : self, names, here);
  let t: Sess, closed = false;
  if (typeof found !== 'string') t = found;
  else {
    // Aucune session ouverte : la cible est peut-être fermée.
    const was = found.startsWith(NO_OPEN) ? pickClosed((((await api('/api/closed').catch(() => ({}))).closed ?? []) as Sess[]), a.target) : null;
    if (was === null) { const down = peers.filter((p) => !p.ok).map((p) => p.name); err(`sd: ${found}${down.length ? ` — not answering, so not searched: ${down.join(', ')}` : ''}`); return 1; }
    if (typeof was === 'string') { err(`sd: ${was}`); return 1; }
    t = was; closed = true;
  }
  const fresh = async (): Promise<Sess | null> => (await read()).find((s) => s.sessionId === t.sessionId) ?? null;
  const stateNow = (): string => (closed ? 'closed' : stateOf(t));
  if (closed && a.cmd === 'wait') { err(`sd: the session is closed (${t.sessionId.slice(0, 8)} "${titleOf(t)}")`); return 1; }
  if (closed && a.cmd === 'read' && a.screen) { err(`sd: ${t.sessionId.slice(0, 8)} "${titleOf(t)}" is closed: it has no screen (sd read without --screen prints its last reply)`); return 1; }
  if (closed && (a.cmd === 'send' || a.cmd === 'ask')) {
    const what = `${t.sessionId.slice(0, 8)} "${titleOf(t)}"`;
    if (!a.reopen) { err(`sd: not sent — ${what} is closed${t.lastActivity ? ` (last active ${new Date(t.lastActivity).toISOString().slice(0, 16).replace('T', ' ')} UTC)` : ''}. Add --reopen to reopen it in a new tab and send; do it only if this is the session the user pointed at`); return 1; }
    const r = await api('/api/reopen?id=' + t.sessionId, {});
    if (r.error) { err(`sd: not reopened — ${r.error}`); return 1; }
    const o = await waitOpen(fresh, { timeoutMs: 120_000 });
    if (o.end === 'timeout') { err(`sd: ${what} was reopened but is not ready after 120 s (state: ${o.state ?? 'not listed yet'}) — nothing was sent; send again once it is idle (sd list)`); return o.state === 'blocked' ? 4 : 3; }
    t = o.session; closed = false;
  }
  if (a.cmd === 'close') {
    const what = `${t.sessionId.slice(0, 8)} "${titleOf(t)}"`;
    let v = closeVerdict(t, what, closed);
    if (!v) {
      // Fermeture de fond, comme la page : la file des actions du serveur n'attend pas la sortie du process (jusqu'à
      // 15 s) ; le résultat est lu dans l'état.
      let r = await api('/api/close?async=1&pid=' + t.pid, {});
      if (r.started) {
        const id = r.id as unknown, until = Date.now() + 45_000;
        r = { error: 'the close was started but its result did not come within 45 s — sd list says whether the session is still open' };
        while (Date.now() < until) {
          await new Promise((ok) => setTimeout(ok, 500));
          const c = closeResult(await api('/api/state').catch(() => ({ closes: [{ id, running: true }] })), id);
          if (c === 'gone') { r = { error: 'the close was started but the server no longer reports it — sd list says whether the session is still open' }; break; }
          if (c) { r = c; break; }
        }
      }
      v = closeVerdict(t, what, false, r)!;
    }
    if (v.code) err(`sd: ${v.text}`); else say(v.text);
    return v.code;
  }
  const transcript = async (): Promise<Item[]> => {
    const j = await api(routeOf(t, '/api/transcript?id=' + t.sessionId));
    if (t.machine && j.error) throw new Error(String(j.error));   // poste injoignable : jamais « pas de réponse »
    return (j.items ?? []) as Item[];
  };
  const reply = async (): Promise<string> => lastReply(await transcript());
  if (a.cmd === 'read') {
    if (a.screen) { const s = await api(routeOf(t, '/api/screen?pid=' + t.pid)); say(a.json ? JSON.stringify({ id: t.sessionId, state: stateOf(t), screen: s.text ?? null }) : String(s.text ?? '(screen unreadable)')); return 0; }
    const items = await transcript();
    const now = lastReply(items), text = now || lastReply(items, false), old = !now && !!text;   // en plein tour : la réponse du tour d'avant, dite comme telle
    say(a.json ? JSON.stringify({ id: t.sessionId, state: stateNow(), title: titleOf(t), reply: text, previousTurn: old })
      : `[${t.sessionId.slice(0, 8)}${at(t)} "${titleOf(t)}" — ${stateNow()}${old ? ' — nothing written since its last message yet: this is the reply of the previous turn' : ''}]\n${text || '(no reply yet)'}`);
    return 0;
  }
  if (a.cmd === 'wait') {
    const w = await waitFor(fresh, { until: a.until, timeoutMs: a.timeout * 1000 });
    if (w.end === 'ok') { say(w.state); return 0; }
    if (w.end === 'gone') { err('sd: the session is closed'); return 1; }
    err(`sd: timed out after ${a.timeout} s (state: ${w.end === 'timeout' ? w.state : 'unknown'})`); return 3;
  }
  // send, ask
  const me = self ? sessions.find((s) => s.sessionId === self) ?? null : null;
  const r = await api(routeOf(t, '/api/send?pid=' + t.pid), { text: wrap(me, a.text, t.machine ? here : null) });
  if (r.error) { err(`sd: not sent — ${r.error}`); return stateOf((await fresh()) ?? t) === 'blocked' ? 4 : 1; }
  if (a.cmd === 'send') { say(`sent to ${t.sessionId.slice(0, 8)}${at(t)} "${titleOf(t)}"${stateOf(t) === 'working' ? ' (queued: it is working)' : ''}`); return 0; }
  const w = await waitFor(fresh, { until: 'idle', timeoutMs: a.timeout * 1000, started: true, since: t.statusSince ?? null });
  if (w.end === 'gone') { err('sd: the session closed before answering'); return 1; }
  if (w.end === 'stalled') { err('sd: sent, but the session did not start working — read it (sd read) before sending again'); return 3; }
  if (w.end === 'timeout') { err(`sd: sent, still ${w.state} after ${a.timeout} s — wait again with: sd wait ${t.sessionId.slice(0, 8)}`); return 3; }
  if (w.state === 'blocked') { err('sd: the session is blocked on a dialog that only the person can answer — tell them; its last reply follows'); say(await reply()); return 4; }
  say(await reply() || '(no reply)');
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then((c) => { process.exitCode = c; }, (e) => { process.stderr.write(`sd: ${(e as Error).message}\n`); process.exitCode = 1; });
}
