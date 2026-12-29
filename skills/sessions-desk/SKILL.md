---
name: sessions-desk
description: Work with the other Claude Code sessions open on this machine, or on the user's other machines, through Sessions Desk — list them, read what one last answered, send one a message, wait for one to finish, ask one a question and get its reply, or start new ones on a task. Use when the user asks to check on, coordinate with, hand something to or get an answer from another session ("ask the session that works on X", "what did the other session conclude?", "tell session Y to rebase", "wait until Z is done", "start a session in that folder to do W"). Start a new session only when the user asked for one — several only when they asked for several — and never answer a permission dialog in another session. Also use it when you finish a piece of work with something the user must know before acting on it, or after you settled an open question by yourself: declare it as a caveat.
---

# Sessions Desk: talk to the other sessions

The other sessions are ordinary Claude Code sessions in their own terminal tabs. One command reaches them, through
the Sessions Desk server running on this machine:

```
node "$HOME/.claude/skills/sessions-desk/sd.ts" <command>
```

| Command | What it does |
|---|---|
| `list` | Open sessions: id, state, title, folder. Add `--json` for a script. |
| `read <session>` | The last reply of a session, in full. `--screen` shows its terminal screen instead. |
| `send <session> <message…> [--reopen]` | Types a message into a session and returns at once. |
| `wait <session> [<session>…] [--all] [--until idle\|blocked\|any] [--timeout <s>]` | Waits until the session stops working; prints its state. With several sessions: returns once one of them is done (all of them with `--all`) and prints one line per session. |
| `ask <session> <message…> [--timeout <s>] [--reopen]` | Sends, waits for the session's turn to end, prints its reply. |
| `new <folder> <message…> [--name <title>] [--branch <name>] [--model <model>] [--report] [--delegated] [--plan]` | Starts a new session in a folder, on that first message; prints its id once it is listed. `--report`: its reply is typed into your session when its turn ends. `--delegated`: started on your own initiative, under your delegation mandate (implies `--report`). `--plan`: it starts in plan mode — it proposes a plan, then waits in its dialog for the user's approval, which only the user gives. Use it only when the user asks for a plan first. |
| `close <session>` | Closes an idle session of this machine, the way the page does. Refuses a working or blocked one. |
| `delegation` | Your delegation mandate: how many child sessions you may still start on your own. |
| `detach <subject> <brief…> --chat <chatId>` | A new subject a colleague opened in a thread you hold goes to a fresh, empty session started on your brief. Only when a message handed to you says so. |

`<session>` is the start of its id (as `list` prints it), its pid, or a piece of its title when only one session
matches. Sessions of the user's other machines are listed with `@machine`: write to them the same way, or name the
machine to be sure (`3f2a91c0@laptop`); a pid alone is always a session of this machine. States: `working`, `blocked` (a dialog is waiting for the person), `idle` (ready for a message).

Exit codes: `0` done · `1` refused or error · `2` bad command · `3` timed out · `4` the session is blocked.

## Rules

- **Find the session first** with `list`; never guess an id. If several sessions could be meant, ask the user.
- **Your message arrives marked** with this session's title, so the other session and the user know who wrote it.
  Write it as a complete request: the other session has none of your context. Say what you need back.
- **You cannot answer a dialog for the user.** A `blocked` session waits on a permission prompt or a question that
  only the person can answer: tell the user which session is blocked and stop. Nothing here sends keys.
- **On another machine**, paths and branches are that machine's: say so in your message when it matters. A machine that
  does not answer is named by `list`; its sessions cannot be reached until it is back. `new`, closed sessions and
  `--reopen` work on this machine only. A message you receive signed `(id@machine)` is answered with `send id@machine`.
- **Close a session only when the user named it and asked for it.** Read its last reply first (`read`) and tell the
  user what it was doing: a session that looks unused may hold work. `close` only closes an idle session of this
  machine, never your own, and never forces: when it refuses (the session works, waits on a dialog, or would lose a
  scheduled task), say why and stop — closing it anyway is the user's gesture, on the page. Its conversation stays
  readable and can be reopened.
- **A closed session is not reopened for you.** `list` shows open sessions only. When the session you name is
  closed, `read` still prints its last reply, and `send` or `ask` stop and name it. Add `--reopen` only when it
  is the session the user pointed at: it opens a new terminal tab on that conversation, waits until it is ready
  (up to two minutes), then sends. Tell the user you reopened it.
- **Start a session only when the user asked for one, and as many as they asked for.** `new` opens a terminal tab
  the user will see, and a session costs what a session costs: never start one on your own initiative, and never
  from a session that was itself started by another session. Start several only when the user's request says so: a
  number ("three sessions"), or one per item of a list they gave ("one session per pull request"). Splitting a task
  into several sessions is their decision, not yours: when they asked for "a session", start one. Above five, tell
  them how many you are about to start and wait for their answer. Say afterwards which sessions you started.
- **A new subject in a thread you hold: `detach`, only when you are told to.** A reply handed to you (a Teams answer,
  a follow-up) may say that a message which opens an unrelated subject goes to a session of its own, and give the
  command with its `--chat`. Then, and only then: `detach "<subject in a few words>" --chat <chatId> <brief>`. The
  fresh session starts empty: the brief is all it knows, so write who asks, their messages quoted as they are, and
  the context that matters. Do it for real work only (a diagnosis, a fix, a piece of work); a one-line answer needs no
  session. Do not work on that subject yourself, and say first in your reply that it is a new subject and which
  session carries it. If the command refuses (the machine does not allow it, the thread is not yours, the cap is
  reached, another session was just opened for that thread), say why and leave the subject to the user: never start
  the session another way.
- **Under a delegation mandate, you may start child sessions on your own.** The user sets it on one session from the
  page, and a message `[Sessions Desk] Delegation mandate set…` tells that session; `delegation` prints what is left
  (3 at most). Use it when part of your work is independent of the rest and gains from running alongside — a review,
  a separate fix, a check in another folder — not to split a task you can do in one go: each child costs a whole
  session. Start it with `--delegated` (it always reports back to you), write the whole task in the message, and say
  in your reply which sessions you started and why. Without the mandate, or once it is used up, Sessions Desk refuses
  `--delegated`: start a session only when the user asks. Never set or extend the mandate yourself, by any route: it
  is the user's decision. A session started by another one has no mandate unless the user gives it one.
  Give it `--name`: a short title of its task, in the user's language ("PR 12 review"); without it, the title is
  the start of your message. `<folder>` must be one Sessions Desk offers for a new
  session (`.` is your current folder); a refusal lists them. `--branch <name>` starts it in a fresh worktree on
  that new branch. The first message carries your title like any other: write the whole task in it. `new` returns
  when the session is listed, not when it has answered (the page lists it under yours): `wait` on the id it prints, then `read` (several sessions the
  user asked for: one `wait <id> <id> --all`, then `read` each). If it says the
  session is not listed, the tab probably waits on a question only the person can answer: tell them, do not retry.
- **Need its result back? Start it with `--report` and end your turn.** Sessions Desk then types the new session's
  reply into your session when its first turn ends, as a message signed by it and marked `[automatic report]` (a
  long reply is cut: `read` it). It also tells you once if that session gets blocked on a dialog — tell the user,
  only they can answer — or closes without a reply. So do not `wait`, do not poll and do not keep your turn open:
  say what you started and stop; the report wakes you. One report per session started: after it, talk to that
  session with `send` or `ask` as usual. Without `--report`, nothing comes back by itself.
- **A message to a working session is queued** by Claude Code and read when its turn allows. Prefer `wait` first
  when your message depends on what it is doing.
- **A timeout does not prove nothing was sent.** After exit code `3`, `read` the session before sending again, or
  `wait` again; do not resend the same message blindly.
- **One exchange, then report.** Do not start a back-and-forth between sessions on your own. Summarise for the user
  what you asked and what came back.
- **You may write to a session the user did not point at** when your task needs something only it can give: a check
  on its machine, a fact it holds. Pick the open session whose title or folder fits best, write one complete request
  that says why you write to it, and name that session to the user in your report. Ask the user only when no session
  fits, or when several fit equally.
- A slash command cannot be launched in another session: every message starts with the mark.

## Tasks without a terminal

Sessions Desk can also run **tasks without a terminal**: one instruction, started by the user from the page, run
with `claude -p` under a kind. The default kind, "Like a session", has the tools and the rights of a session
opened from the page, in `auto` permission mode; the others are restricted by whoever declared them. They are not
sessions you can work with from here:

- `list` does not show them, and `send`, `ask` or `close` on one are refused: nobody can type into it. What a
  task answered is on the page, on the screen "Without a terminal". Point the user there. A task that is stuck on
  a question is answered there too, by the user: you never answer one.
- This command does not start tasks, and you never start one by another way: a task is the user's gesture, from
  the form of the page. The same holds for several tasks at once (one per line) and for a task scheduled for
  later: the user sets them from the form, and cancels a scheduled one from the screen. If the user wants
  something done at a given time, point them to the "When" field of that form; do not wait or loop to do it.
- **If you are such a task** — your prompt starts with "Task WITHOUT a terminal, started on request from Sessions
  Desk" — nobody will answer you and nobody watches you work: do not use this command, wait for no approval, take
  a refused tool call as final (do not look for another way to do the same thing), and end by returning the object
  the prompt asks for. What you created goes in `created`, what is worth opening in `links`, a text meant to be
  pasted elsewhere in `draft` (you send it nowhere yourself), and what stops you in `question`: one question,
  clear on its own — the user reads it alone on a row of the page, maybe on a phone, and their answer restarts you
  in the same conversation, still without a terminal ("Answer to your question, typed from Sessions Desk"). Then
  carry on with the task, and end the same way.

## Caveats: what the user must see before acting

When you deliver work and your last message carries a warning the user must have read before acting on it — a known
limit, a cost, a case that is not covered — or a decision you took by yourself because a question got no answer,
declare each one, in addition to writing it in your message. Your message leaves the screen at the next turn; a
declared caveat stays on the user's page until they mark it seen.

```
node "$HOME/.claude/skills/sessions-desk/sd.ts" caveat "<one or two plain sentences>" [--ticket <ref>]
node "$HOME/.claude/skills/sessions-desk/sd.ts" caveat --default "<the choice you applied, and the question it settles>"
node "$HOME/.claude/skills/sessions-desk/sd.ts" caveats
node "$HOME/.claude/skills/sessions-desk/sd.ts" caveat --drop <id>
```

- **One caveat per call**, written for someone who has not followed the work: what is true, and what it costs or
  risks. No heading, no emoji, no list.
- **`--default`** is for a decision you took in place of the user or of a colleague: an unanswered question, an
  option applied "for now". Say which option the work applies.
- **Only what changes what the user does next.** A remark, a summary of the work or a next step is not a caveat.
- **Drop a caveat that no longer holds** (the question was answered, the limit was fixed): `caveats` lists yours
  with their id.
- A caveat belongs to the session that declares it: you cannot declare one for another session.

## Examples

```
node "$HOME/.claude/skills/sessions-desk/sd.ts" list
node "$HOME/.claude/skills/sessions-desk/sd.ts" read 3f2a91c0
node "$HOME/.claude/skills/sessions-desk/sd.ts" ask 3f2a91c0 "Which endpoint did you rename, and is it merged? Reply in two lines." --timeout 300
node "$HOME/.claude/skills/sessions-desk/sd.ts" wait 3f2a91c0 --until idle --timeout 900
node "$HOME/.claude/skills/sessions-desk/sd.ts" wait 3f2a91c0 9b1e44d2 --all --timeout 1800
node "$HOME/.claude/skills/sessions-desk/sd.ts" new . "Review pull request 12 of this repository and list what blocks the merge." --name "PR 12 review"
```

If the command says Sessions Desk does not answer, the server is not running on this machine (or on another port:
`--port <n>`, or the `SD_PORT` environment variable). Tell the user; do not try to start it.
