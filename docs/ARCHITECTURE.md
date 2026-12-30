# Architecture

For anyone changing the code — people and coding agents alike. The README says what the tool does and how to run
it; this file says how the code is laid out, how the parts talk, and where the traps are. Read `CLAUDE.md` first for
the publication rules.

## The three parts

```
 browser page (page/)  ──HTTP──▶  Node server (server/src/)  ──JSON lines on stdin/stdout──▶  driver (driver/, .NET)
   polls /api/state every 2 s        reads ~/.claude, serves the API                          attaches to consoles,
                                     ▲                                                         Windows Terminal, toasts
  Claude Code Stop, Interrupt hooks ─┘ POST /api/hook
```

- **Server** — Node.js 22.18+, TypeScript run directly (type stripping, no build), **no runtime dependency**. Keep it
  that way: `package.json` has dev dependencies only (typescript, vitest).
- **Driver** — a resident .NET 10 process started by the server. Everything that needs the Win32 console API or
  Windows Terminal lives there, and nothing else. Outside Windows the server uses the tmux driver instead
  (`server/src/driver-tmux.ts`, see "The driver").
- **Page** — `page/index.html`, `app.js`, `app.css`. Plain JavaScript, no framework, no build step, no module system:
  one script whose functions are globals. Beside them, the icons (`favicon.svg`, `icon-192.png`, `icon-512.png`,
  `apple-touch-icon.png`, drawn from the SVG), `manifest.webmanifest` and `sw.js` (the service worker of the `push`
  module, registered only when a device turns notifications on); every page file is listed in `PAGE`
  (`server/src/http.ts`), which also makes it readable through the relay. One third-party library is kept as files
  under `page/vendor/monaco`: the Monaco editor, loaded by the configuration editor only (see "Settings").

## Server modules (`server/src/`)

Every file starts with a comment that states its role; read it before changing the file.

| Area | Files | Role |
|---|---|---|
| Entry, settings | `main.ts`, `config.ts`, `modules.ts`, `schema.ts` + `config.schema.json`, `config-edit.ts` | Command line, `config.json` (load, hot reload, schema, edit from the page) |
| Claude Code settings | `claude-settings.ts` | Core, no module. A closed list (`CATALOG`) of documented Claude Code settings shown and edited from the configuration screen: top-level keys and `env` entries of the user's `~/.claude/settings.json`, plain values only (bounded integer, yes/no, choice). `claudeSettingsOf` (pure) reads them, a value of the wrong type is shown as it is; `setClaudeSetting` writes one key, the file re-read just before and the rest kept, with the backup of `config-edit.ts` (`writeConfig`). Routes `/api/config/claude` (read) and `/api/config/claude/set`, in `CONFIG_ROUTES`: same access rule as the editor. Adding a setting: one line of `CATALOG`, with the type, bounds and default the Claude Code documentation gives — never a key that runs a program or widens access. || HTTP | `http.ts` | Routing, access rules, the request queue (see below) |
| Session state | `state.ts` (`Dashboard`), `meta-store.ts` | The session list: reads `~/.claude`, computes the status of each session, favourites, hidden, seen. What `Dashboard.meta` knows of each conversation is kept on disk between two starts (`sessions-dashboard-meta-cache.json`, written every 5 minutes when it changed and at a clean stop): a start then reads only the transcripts whose size changed, instead of the end of several hundred. The file carries a fingerprint of the files that compute a `Meta` (`META_SOURCES`): when one of them changes, the older cache is ignored. **A file added to that computation goes in `META_SOURCES`.** |
| Background loop | `watch.ts` | Every 2 s, page open or not: notifications, "seen" from the foreground tab, git and PR refresh, module alerts. A toast's click (`toastLaunch`, pure) opens the page, or the session's tab through `cc-focus://<pid>/<session id>` (`scripts/focus-session.ps1`, registered with the page's address): when the tab cannot be shown — the session closed since — the script opens the page on that session |
| Actions | `actions.ts`, `commands.ts`, `branch-commands.ts`, `prompt.ts`, `queued.ts`, `parked.ts`, `drafts.ts`, `btw.ts` | Send, keys, interrupt (Esc, only while the screen shows the turn), focus, close, relaunch, new session; the `/` menu and its guard; what sits in a session's prompt; the `/btw` frame, closed or scrolled even over a running turn. Closing a session also closes the Windows Terminal tab the server opened for it (`OWN_TAB`, `tabShells`: `exit` typed at its shell once the session is out, unless another session runs there); a terminal the user opened stays. **Closing one session never holds the action queue** (`Actions.startClose`, `/api/close?async=1`, used by the page and by `sd close`): the request answers once the session alone has been checked (`#closeRefusal`: not found, scheduled task or background subagent to confirm, working), then the tab reading, the typing of `/exit` and the wait for the process run detached, and the result is published in the state (`closes`). A prompt that is not empty is only known at the typing: that refusal comes through the result (`needForce`), where the page asks its question (`closeRefused`, `closeQuestion`, pure) and `sd close` reads it (`closeResult`, pure). The awaited form (`Actions.close`, `/api/close` without `async`) stays for the callers already detached from the loop (automatic close, handoff, group close) |
| Automatic close | `auto-close.ts` | Setting `autoClose`: a session that can be closed (`Actions.closable`, the rule of the page's tag; never while `workLeft` finds a step of its task list not completed, an open point or another open pull request — a merged pull request does not mean the work is over) and has been idle for `afterMinutes` — counted again from its "seen" mark, so that reading a session does not close it — is closed by the main server (`Watch`, after the automatic launches; `Actions.close`, never forced, detached from the loop, one at a time). `autoClosePlan` (pure) decides for each one: close at a given time, or leave open with a reason (a last message that asks something — unread, or read and unanswered unless the page's "nothing to answer" dismissed it: `owedDismissed`, `owed-off.ts`, reads the page memory and keeps a copy of the page's `owedSig` —, pending Teams reply or one not handed over yet — `teamsHolding` —, close refused during this turn); the git state must have been read after the turn ended. With `outsideWorktreeAfterMinutes`, a session in no worktree (`git.worktree` false: the git state follows the worktree it works in) and with no open pull request or scheduled task (`idleOutsideWorktree`, pure) is planned the same way with that longer delay (`outside` in the plan; the page's `outsideCloseLabel`, pure, shows it in the git block). Carried by the state (`autoClose`, per session id), which the page shows beside "can be closed" (`closableLabel`, pure) |
| Automatic reopen | `auto-reopen.ts` | Setting `autoReopen`: after a restart of the machine, the sessions the page offers for reopening (`Dashboard.rebootInfo`) are reopened by the main server (`Watch`, `Actions.reopenMany`, detached from the loop). Only the server start that noticed the restart does it (`Dashboard.rebootFresh`, set by `initReboot`, cleared by `Watch` once it has decided), `afterSeconds` after it started; `autoReopenPick` (pure) keeps the `max` most recent ones and none when the machine has been up for more than 30 minutes. What was not reopened stays offered |
| Session pull requests | `session-prs.ts` | Every pull request a transcript links (`pr-link` lines), oldest to latest, kept in the session cache (`Meta.prs`). `meta` only rereads the end of a transcript: a longer one is read once in full, off the status loop (`scanPrLinks`). The state gives the page the others than the current one (`prs`), shown on the session card header (`otherPrLinks`) |
| Current topic | `topic.ts` | A title drawn from a watcher's message (`isWatcherText`: Teams, Notion) is ignored, even as a `custom-title` (`/branch` writes one from the first message): `stopgapTitle` names the session instead. Claude Code writes a session's title (`ai-title`) at its first message and copies it unchanged afterwards, so a session that moved on keeps the title of its first subject. Nothing is written into the session: the state carries `topic` (`currentTopic`, pure) and the page shows it after an arrow next to the title (`topicText`, `driftTag`). In order: the title of the current pull request when it is open and the session linked another one before it (`gh pr view … title`, kept in the pull-request state; a merged or closed one is asked once more for it, `prRefreshDue`); the title of the last ticket typed in its prompts when the title does not name it (`topicHd`; the title comes from the tagger's ticket cache, otherwise the main server reads it once through the machine's `lookup` command, with the tickets a point waits for: `PointTickets.maybeRun(…, titles)`, open sessions only); the current pull request once merged or closed; failing those, the first sentence of the last summary Claude Code wrote (`Meta.recap`, read by `recapOfLine` from the end of the transcript `meta` rereads: an older summary describes an older subject) — when one of those signs exists without a known title, or when the session has `TOPIC_LONG` typed prompts or more. A topic that repeats the title is not shown. A pull request only counts when its title moves away from the session's — no meaningful word in common (`sameSubject`): the next lot of the same work is not a change of subject — and when it is the session's own: one that `PR_SHARED` sessions or more carry at once comes from the branch of the folder they run in, not from their work. A session Claude Code never titled (it does not always write an `ai-title`) gets a stopgap title instead (`stopgapTitle`, `untitledTitle`): its pull request, its ticket, the first sentence of its last summary, the start of its first typed prompt. The name Claude Code gives a session while it waits for a title (`nameSource: "derived"`: the folder and two characters, « backend-0a ») is never shown. |
| Context handoff | `handoff.ts` | Context thresholds (`ui.context`); a session too large writes a handoff note (the `handoff` skill, found in the session's command list from `commands.ts`; refused when it is not installed), a fresh session opens on it, the old one closes. Advanced by the main server's loop after `watch.tick`, never in a request; the `/exit` wait is detached. A new session has a new id: whatever is stored under a session id must follow it. Tags are copied at launch (`copyTags`); once the fresh session is listed, `follow` (`Server.#handoffFollow` in `http.ts`) moves the favourite mark, the pull request and the work worktree (`Dashboard.inheritPr`: kept in `sessions-dashboard-pr-inherit.json` as the defaults of a session whose transcript has no `pr-link` line and no work in a worktree of its own; an inherited worktree whose folder is gone is ignored; `pr-inherit.ts`), the declared test environment and, with the `teams` module, the entrusted threads, waits, incoming request and validations (`moveSession` in `teams-watcher.ts`, which journals the move in `_moved.json` and replays it at the start of the watcher's passes for 10 minutes, since a pass in flight writes back what it read). The page follows the chain for a launcher request taken over in a session (`handoffHeir`, pure). **A new per-session store needs its line in `#handoffFollow`.** **Instructions the tool itself types** into a session (handoff and detach lines here, the handover lines of `team.ts`, and the page's own: mandate, diff review, pull-request feedback) reach the transcript as ordinary typed prompts. The page recognises them by their opening words, in French and in English (`deskMsg` in `page/app.js`, pure, `conv-origin.test.ts`, which builds its samples from the server functions): the conversation draws a "Sessions Desk" card — what it is, the subject, the note and the sessions named, the full instruction folded — and the session list, the outline and the recent prompts say it in one line (`deskBrief`). **A new instruction of that kind, or a reworded one, needs its line in `deskMsg`.** **Detaching a subject** is the same job with a `subject` (`POST /api/detach?pid=` `{ subject }`, an action; `detachSubject`, pure, bounds the line): the note covers that subject only (`detachPrompt`), the fresh session takes the subject as its name, and at the end the source is told in one line (`detachedLine`, step `tell`) instead of being closed — no `copyTags`, no `follow`, never automatic. `GET /api/detach-options?id=` (a read, remote allowed) lists the threads the session holds (`sessionChats` in `teams-watcher.ts`; none without the `teams` module); the ticked ones travel in the job (`chats`: id and label, checked against that list by the route) and move at the `tell` step, before the line is typed (`followPart` → `moveSession(…, chats)`: links, waits, room, incoming request, and the validations anchored to those threads — `moveValidationsOf`; the move is journalled with its `chats`, and a journal entry whose `chats` does not read is skipped, never replayed as a whole-session move). **A new per-session store that is tied to a thread needs its line in `moveOnce`, under `hit`.** Also, and such a job does not count as the session's handoff (`autoDue`, the page's `handoffOf` which lists them as `parts`, `handoffHeir`). **A new subject in a thread** is the same job with `fresh` and a `thread`, and the only detach a session starts by itself: `sd detach` posts `/api/new-subject` `{ id, subject, brief, chat }` (an action, never remote, in `NEW_SESSION_ROUTES`), refused unless `modules.teams.detachNewSubject` is on (`Modules.teamsDetach`, read on each call; a protected setting) and unless `chat` is one of the caller's `sessionChats`. `startNew` opens the session at once, empty, on `newSubjectPrompt` (the brief is data from a colleague; read-only until the user has seen it); the job starts at `starting` and `nextStep` ends it with `done` when the session shows up, without a `tell` line (the caller ran the command) and without moving any thread. Caps are read from the kept jobs (`newSubjectRefusal`, pure: `NEW_SUBJECT_MAX` a day per session, one per thread every `NEW_SUBJECT_CHAT_MS`, failed ones not counted). The sentence that tells a session to run the command is the watcher's (`newSubject(chatId)` in `teams-watcher.ts`, switched by `setAutoDetach` from the same setting; without a chat id it falls back to the suggestion). **Merging two sessions** is the same job with `merge` (`POST /api/merge?pid=` `{ to }`, an action, relayed to a peer; `cannotMerge`, pure): `to` is a session already open on the same machine. The note is written (`mergePrompt`), then the stage `delivering` types `mergeLine` into the kept session (queued when it works; waits on a dialog, retried every `RETRY_MS` on a draft — `retry`, `sendLater` in `actions.ts` — for `WRITE_MS` at most; nothing has moved until the line left), then `absorb` (`#handoffFollow` with `merge`) and the close. With `merge`, a store that holds one value per session keeps the kept session's, a list adds up: **a new line in `#handoffFollow` must say which**. On the page: `mergeChoices`, `sameWork`, `mergeKeep` (pure); `twinBlock` (banner "same subject", `twinsOf`, pure; pairs dismissed by hand in `cc.twinsOff` of the browser) and `ticketHolders` (pure: the new-session form names the open sessions on a cited ticket) rest on the same `sameWork` and `sessionTicket`; `handoffOf` lists the sessions absorbed by one as `merged`, never as its origin `in`. **On two machines of the same owner** (`merge-far.ts`: package, bounds, reading of the answer, pure) there are two jobs, one per server, under one `id`. `/api/merge` with `machine` calls `mergeFar`: the kept session is checked over there first (`check`), then git is read on the spot in the session's worktree (`unpushed`; `force` overrides; the state shown by the page can be 3 minutes old). The absorbed side (`far`) goes `writing` → `sending`, which posts the same package to `/api/merge-note` every `RETRY_MS`, off the loop, until the answer says `delivered` or `failed`: sending and following are one replayable call. The kept side (`farFrom`, `receiveFar`) goes `delivering` → `done` and never closes nor moves anything. Delays: the sender waits longer (`FAR_MS`, `FAR_ACK_MS`) than the receiver tries (`WRITE_MS`). Then the absorbed session closes, or stays open and is told (`mergeFarTold`) when `#heldBy` in `http.ts` names something. **A new store that would lose an answer once its session is closed needs its line in `#heldBy`.** `/api/merge-note` is an action that requires the peer header and is in `PEER_LOCAL`: a server calls it, a page cannot have it relayed. |
| Reading | `transcript.ts`, `indicators.ts`, `mcp.ts`, `browser.ts`, `search.ts`, `image.ts`, `files.ts`, `upload.ts`, `quiet.ts`, `asks-judge.ts`, `explain.ts`, `steps.ts`, `tasks.ts` | Conversation view, a session's indicators (time worked, subagents, files written and pull requests created, MCP servers), full-text index, image preview, files a message names (open or download, from the session's folder, scratchpads and the page's attachments, plus the absolute paths the session itself wrote or named), attachments, "nothing new" turns, the "waits for the user?" judge, where a session's status comes from ("Why this status?"), the steps of a numbered list a prompt cites |
| Git | `gitpr.ts`, `worktrees.ts`, `review.ts` | Branch, dirty files, pull-request state (`gh`), cached outside requests; every worktree of the machine's repositories (found from the folders of `newSession.folders` and of sessions), read in a detached pass started by the main loop after `watch.tick`, classified by `worktreeState` (pure), removed by `/api/worktree-remove` after the server checks everything again (`REMOTE_NEVER`). A session's working worktree comes from its transcript (`workCiteParts` and `pickWorkWt` in `state.ts`): files it writes, a `cd` or a `git -C` that changes the repository; its current folder, written on every line, only decides when no tool cites a worktree; a worktree it only names, reads or removes does not count. Its git folder (`Dashboard.gitDir`: git block of the detail, sessions of the Worktrees screen) follows its pull request: the worktree whose branch carries it while it is open (`Worktrees.prPlace`), then the working worktree, then the launch folder. A worktree a session was started in stays busy and is never removed while it is open, wherever it works (`sessionUses`) The work worktree of a session (`pickWorkWt` in `state.ts`) is a folder under `.claude/worktrees` or any linked worktree `worktrees.ts` has listed (`linkedContaining`, never a main checkout): a session started in a main checkout that writes in a sibling worktree is tied to it. Its recent work folders are kept with the transcript cache (`workCites`) and the work worktree is worked out again when that list changes (`generation`), since an idle session writes nothing that would trigger a new read. |
| Pull-request feedback | `pr-feedback.ts` | Core, no module. `GET /api/pr-feedback?id=<session>` (a read, remote allowed, answered outside the action queue: three to six `gh` calls) reads what GitHub says of the session's pull request — the address the server holds for that session (`Meta.prUrl`), never one the page gives. `failedChecks` (pure) keeps the failed checks of `gh pr checks --json` and counts the pending ones; `jobOfLink` (pure) says which GitHub Actions job a check's link names, and `logTail` (pure) keeps the end of `gh run view --log-failed` for the first `MAX_LOGS` of them; `readReviews` (pure) keeps the unresolved threads and the reviews to read from one GraphQL query. Everything is bounded there (count, length); a failed read is a word in `errors` and the rest is still returned. Never read by the state loop, which only keeps the review decision beside the CI colour (`review` in `refreshPrs`, `gitpr.ts`). Read-only: nothing is written on GitHub. Page side: `prFeedbackSummary` and `prFeedbackMarkdown` (pure, `pr-feedback-page.test.ts`) give what the confirmation box announces and the file; `sendPrFeedback` uploads it and types one line into the session, the path of the diff review's comments (`rvSend`). The file presents the quoted comments and logs as remarks to judge, since other people wrote them |
| Team handover | `team.ts` | Module `team`: hand a subject over to a colleague's machine. Sending (`Transfers`) follows the handoff: the session writes a note with the `handoff` skill, then the package (note, title, tags, repository, branch, commit) is posted server to server, detached from the loop; when the sender attaches the conversation, the transcript follows gzipped in a second request (`/api/team/history`), and a failure there leaves the transfer `sent` with a reserve. Receiving (`Inbox`): `POST /api/team/offer` is **the only route open to someone other than the owner** — handled in `#handle` before the owner rule, allowed by `offerAccess` (pure: module on, server-to-server call, Tailscale login of a declared member, a server allowed to write). It stores a file and runs nothing; `/api/team/history` has the same rule plus "a transfer this member dropped, which announced a conversation", and streams its body to disk under two caps (compressed, decompressed). Accepting (`REMOTE_NEVER`) files an attached conversation under `~/.claude/projects/<folder>/` (`installHistory`, never over an existing one), then opens a fresh session on the note, or the whole conversation with `--resume … --fork-session`, in an offered folder. Carried by the state (`team`) |
| Driver client | `driver.ts`, `driver-tmux.ts` | `Driver`: what the server asks of a driver. `DriverClient` starts, times out, kills and restarts the .NET driver (Windows); `TmuxDriver` does the same operations with `tmux` and `ps` (macOS, Linux). `main.ts` picks one from the platform |
| Remote | `relay.ts`, `peers.ts` | `tailscale serve` relay health and identity; other machines of the same owner — those of `peers`, plus, with `peerDiscovery`, those `tailscale status` lists for the same user and online (`parseMachines`, re-read once a minute with the identity; `Peers.setDiscovered`; a discovered machine shows only once it has answered). From a peer's `/api/state` the server keeps its sessions (`peerSessions`) and a closed list of what explains them (`peerHost`, carried as `peers[].host`): quota of the account signed in there, vitals and their thresholds, server version, and the per-session tables (Teams waits and validations, automatic close, handoffs) cut down to the sessions kept. The page reads a session's tables through `hostOf(it, data)` — the local state, or its machine's `host` — and never the local tables for a session of another machine; `hostRows` (pure) draws the 🖧 line of the detail. The state is read-only; what acts goes through the relay (`/api/peer/<machine>/<route>`), which forwards whatever `peerRelayed` (`http.ts`) says that machine accepts from its owner remotely, so a session of another machine gets the gestures of a local one (`sx(it, path)` in the page; background close and restart jobs are followed through `host.closes` / `host.relaunches`, `hostJobs`) — reply, interrupt, close, restart, hand over, change the model of a session (`model`: that session only, its `/model` menu is replayed by its own machine), and start a new session there (`new`; the "New session" form reads the folders and starters of the chosen machine through `folders` and `commands`, `newHosts` and `newBody` are pure; a fork, a child session or a PR review asked from a session of another machine opens the form with that machine fixed — `fork.machine` — and `newBody` then lets `forkFrom`, `parent` and `reportTo` through, since the source lives there; `sessionsOn` and `lineageAll` read that machine's sessions and its mother-child links, kept in `host.lineage`; a draft keeps the machine it aimed at in `host`). `/api/peer/<machine>/attach` is the one peer route handled here instead of relayed: `attachToPeer` copies files already uploaded on this machine (`uploadedName`: nothing outside the upload folder) to the peer's `/api/upload`, and the page rewrites the paths of the first message (`farRefs`, pure). The message to several sessions reaches a peer's sessions through `send` (`bcPlan`, pure: a pid of another machine never joins the local `send-many`; `bcFar`), and so does `sd` (`routeOf`, `allSessions`: the peers' sessions of the state, marked `machine`). A peer that does not answer is said by `peers[].error` and `since` (first failure of the current streak, only while it is being polled); a reading that is no longer fresh (older than 10 s, or followed by a failed read) is held for 60 s after the last successful read (`HOLD_MS`): the peer stays `ok` with `stale: true`, its sessions and `host` still served, `error` saying the failure — one missed poll, a slow loop turn or a page left in the background no longer empties the list; never read means nothing to hold; `signalsView` turns each peer into a cell of the signals line, whose click opens the Machines screen. Of a peer's last successful read the server keeps `last` (`lastHost`, a closed list again: quota, vitals and their thresholds, server version, plus the number of sessions — nothing per session), carried by `peers[].last` only while that peer does not answer, written to `sessions-dashboard-peers-last.json` at the first failure of a streak and at most every 10 minutes while it answers (`PeerStore`, read again at start for the configured peers). The **Machines screen** (`?view=hosts`, `renderHosts`) is page-only: `hostsNow` gives one entry per machine — the local state, a peer's `host`, or its `last` — and `hostsView` (pure, `hosts-page.test.ts`) the lines and the totals, counted over what is read live; quota comes from `hostRows`, vitals from `vitalsView`. It adds no route and commands nothing. **A new per-session table of the state that the detail shows needs its line in `peerHost`.** **Routes of two segments** are not relayed, except the closed list `PEER_DEEP` (`peers.ts`): the launcher of another machine (`launcher/file`, `hd`, `cards`, `delivery-diff`, `order`, `answer`, `standing`, `abandon-reason`), to which `peerRelayed` then applies the common rule; `launcher/mode` is not in it. `peerHost` also keeps that machine's `launcherVersion`. |
| Machine vitals | `vitals.ts` | Free commit memory, disk, RAM, CPU and the heaviest processes, shown under the quota (`ui.vitals` thresholds); light reading every 15 s, system reading (Windows) by a detached PowerShell every 60 s, never awaited by the state loop |
| The server's own consumption | `self.ts` | Memory (resident, JavaScript heap, buffers, and reserved memory from the system reading of `vitals.ts`), CPU of the process, worst event-loop delay over 5 minutes (`takeLoopLag` in `stall.ts`, from the beat the stall watch already writes), what the read guard keeps (`guardStats` in `slowfs.ts`), growth per hour. Sampled with the light reading of the vitals, carried by `vitals.self`, drawn as the `self` cell of `vitalsView`; one `serveur : …` line in the performance trace every 5 minutes (`perfNote`), which is what remains after a restart |
| Claude Code on the machine | `claude-code.ts` | Core, no module. `ClaudeCodeProbe` reads the installed version (`claude --version`, run without a shell, at most every 10 minutes) and the last automatic update (`.last-update-result.json` under `~/.claude`, looked at every minute; a change of that file runs the command again), and the sign-in (`claude auth status --json`, run with the version: `parseAuthStatus`, pure, keeps `loggedIn`, `authMethod` and `loginExpiresAt` only — never the address or the organization; the page's `loginState`, pure, turns it into a level: signed out, expired, under 7 days, fine, drawn in the ✳ cell and beside the account card's button), in a detached pass never awaited by the state loop; not started with `--no-background`. `parseClaudeVersion` and `parseUpdateResult` are pure; the update file is undocumented, so what does not read is absent, and only an error code or a result that says so counts as a failure. Carried by the state (`claudeCode`: `version`, `at`, `update`), kept by `peerHost` and `lastHost` (`readClaudeCode`, a closed list). Each session already carries the version of its own process (`version`): the page compares the two (`verCmp`, `versionLag`, pure) — a session keeps its version until it is restarted. `signalsView` draws a Claude Code cell (orange when the last update failed; sessions on an older version are counted, not an alert), the session's details name the installed version beside its own, the overview's restart panel offers to restart only those sessions (`lateItems`), and the Machines screen shows each machine's version |
| Claude Code news | `claude-changelog.ts` | Core, no module. `ClaudeNews` announces a newly installed version once (event `claude`, last version kept in `sessions-dashboard-claude-news.json`), when its notes are on disk and hold at least one lead (`newsBetween`, pure). `ChangelogReader` reads the release notes Claude Code keeps under `~/.claude/cache/changelog.md` (undocumented format: `## <version>` then `- ` items; what does not read is skipped), again only when its date or size changed. `GET /api/claude-changelog?from=&to=&n=` (a read, remote allowed, answered outside the action queue) serves the versions of `]from, to]`, newest first, at most `MAX_VERSIONS` (`more`: those left out), each item with `theme` (`sdTheme`, pure): the Sessions Desk theme a new or changed feature touches (hooks, transcript, resume, background tasks, plugins, quota, update, permissions, Remote Control, status line, `claude -p`, Windows), null for a fix or anything else; no file: `missing`. Page side: `ccNewsRange` (pure) asks from the oldest version an open session of this machine runs to the installed one (`claudeCode.version`), or the last `CC_RECENT` versions; `ccNewsSummary` (pure) lists the leads; `ccNewsPanel` draws the overview block, fetched once per range (`ccNewsSig` in the overview signature) |
| Memories of the machine | `memories.ts` | Core, no module, no setting. `Memories` reads the memory files Claude Code keeps per project folder (`~/.claude/projects/<folder>/memory/*.md`, top level only, regular files only — a link is neither listed nor read): `GET /api/memories` (a read, remote allowed, answered outside the action queue) gives, per project that has some, its files with what their head says — `memoryHead` (pure): `name`, `description`, `type` at the top level of the `---` block or under `metadata`; without a block, the first heading and the first line of text; an unknown kind stays empty, `index` is `MEMORY.md` — their size and date, and `listed`: cited by the project's `MEMORY.md` (`indexLinks`, pure, whose hook also stands in for a missing description). A project's working folder (`cwd`) is read once from the start of its most recent transcript (`cwdOfTranscript`, pure): the folder name loses the separators. With no transcript left, `cwdFromDisk` (pure but for its `list` argument) walks the disk from the root for the existing folder whose encoded name (`encodePath`) is the project's, at most `MAX_WALK` folders read, never a guessed path. One pass at a time, kept `FRESH_MS`; a file is read again only when its date or size changed, and only its first `MAX_HEAD` bytes. `GET /api/memory-file?project=&file=` gives the text of one file, cut at `MAX_TEXT`: both names are single segments (`projectIdOk`, `memoryFileOk`) and the file must be listed by the folder. Read-only. Both routes are single-segment reads of `REMOTE_OK`, so `peerRelayed` forwards them: the page reads this machine and each reachable peer (`loadMem`, `/api/peer/<machine>/memories`) and builds one table — `memRows` (pure, `memories-page.test.ts`: rows by date, filters, facets counted without their own filter, the same folder on two machines is two projects), `memBody` (the text without its head) and `memLinks` (pure: a link to another memory of the project becomes a marker — a code span holding a private-use character and a rank — that `memTextNode` turns into a link after `mdRender`). Two layouts (`memQ.view`): `memCards` draws `memGroups` (pure: one block per git repository across machines — `repo` of each project, read by the server: `repoOfDir` walks up from the working folder to the first `.git`, follows a linked worktree to its common directory, and `repoOfRemote` (pure) turns the `origin` address into `host/owner/name` with no protocol and no credentials; git is never run, a network share is not followed, the answer is kept 10 minutes —, a project with no known repository grouped by its folder name, a `…--claude-worktrees-<name>` folder filed with its repository, `flight` = the memories of kind `project`, `rest` = the others but the index), and the table by date. The view also gives `dir` (the machine's projects folder: a row's `path` is `<dir>/<project>/memory/<file>`) and, per project, `start`: the working folder if it still exists, else the folder holding the `.git` found walking up (`gitOfDir`), else empty. A block of the by-project layout keeps every working folder of its rows (`cwds`); `memSessionRepos` (pure) turns them into the repository names the sessions table files sessions under (`histRepo`: the folder name, not the git origin — a git repository opened from several folders gives several); the block's "Sessions" button opens the All sessions screen with all of them as its `repo` filter (`a,b`) and the others reset. Under an open memory, "Pick up in a session" calls `openNew(null, memResume(row), row.start, row.machine)` — `memResume` (pure) writes the prefilled first message, which names the file by its path; nothing is launched from the screen — and "Copy the path" copies `path`. A peer that is down, or that answers 403 or 404 (an older version), is named above the table. Nothing in the state, nothing polled by the server: the page reads at opening and once a minute while the screen is open. Tests: `memories.test.ts` (a throw-away folder), `memories-page.test.ts`. |
| Workflow runs | `workflows.ts` | **Two sources, one view.** With `modules.workflows.command`, a command of the machine reads the runs in place of `gh` (another forge, another CI tool): run without a shell once per pass, it prints the view itself as one JSON object (contract at the top of `workflows.ts`; README, "A command of your own for workflow runs"), which `readWorkflows` (pure) bounds; a repository read that way carries `source: "command"`, and the page's `investigateRun` then names neither GitHub Actions nor a `gh` command (`custom` on the failure). Without it — Module `workflows`: the GitHub Actions runs of the repositories of `modules.workflows.repos`, read with `gh` (default branch once, then two `gh run list` per repository) in a detached pass every minute, never awaited by the state loop; `repoView` (pure) says what a repository shows. A failed run of the main branch is read once more (`gh run view --json jobs`, `parseBroken`, pure) for the job and step that broke (`broken` on its line), kept while that run is the one shown and read again at the next pass when `gh` failed. Carried by the state (`workflows`), no route of its own; each repository also carries `dir`, the main folder of the scanned repository whose `origin` is that `owner/name` (`Worktrees.mainOf`, from `remoteSlug`, pure), where the page offers to investigate a failure |
| Commands on events | `events.ts` | Module `events`: commands of the machine run by `Watch.notify` for each notification whose kind an entry of `modules.events` asks for (`matching`, pure). No shell; the event goes on standard input (JSON) and in `SD_EVENT_*` variables, never in arguments. Detached, 30 s each, four at a time, a burst beyond that is dropped. A failure becomes one line in the page's notifications (`Watch.note`, kind `event`, which runs no command). `Watch.signal` sends an event with no toast and with fields of its own (kind `aidlc`). Read hot from `cfg.modules.events`; no route of its own |
| Search through Typesense | `search-remote.ts` | Module `search`, off by default (`parseSearch`, pure; read hot; protected: it sends the text of conversations to an address). The local index of `search.ts` stays the source. `RemoteSearch.maybePush` — main server only, after the indexing pass, detached, one at a time, 30 s apart, bounded to 90 s — pushes the `<id>.txt` files to the collection `COLLECTION` of a Typesense server, one document per line (`docsOf`, pure: id `<machine>.<session>.<line>`, text through `redact`, the filter of common token shapes, and `plain`). Only the sessions whose signature in the local manifest moved are opened (`Search.indexedSigs`), and only from the byte already pushed; the ledger `remote.json` beside the index keeps, per session, that byte, the line count and the last bytes pushed, so a rewritten `.txt` (new `INDEX_FORMAT`) is detected, its documents deleted and pushed again, and a collection created anew (lost volume) empties the ledger. A second collection, `SESSIONS`, holds one card per session (`sessionDoc`, pure: title, last summary, folder, repository — `repoOf` in `search.ts`, pure —, pull requests, tags), built from `Search.cards` — what the state loop already knows of a session, or its transcript read here for at most 25 unknown sessions per pass — and sent again when its fingerprint changes; a session's messages wait for its card, since they carry its `repo`. `RemoteSearch.find` answers `/api/find` when the module is on: `findFilters` (pure) takes the date, repository and role filters out of the query (`FIND_TOKEN` in `search.ts`; `dateOf`, pure; an unreadable one is returned in `badFilters` and not applied; the local search drops them and says so in `ignored`), `searchBody` (pure) builds the two searches of one `/multi_search` call — this machine's messages grouped by session, relevance in buckets then date, no typo tolerance on numbers, highlight marks as control characters that `marksOf` (pure) turns into ranges; and the cards, every word required —, `readGroups` and `readCards` (pure) read the answers, `mergeHits` (pure) puts the sessions found by their card first (`matched`: the field and its passage), then those found by their messages, then those only their folder matched, and `Search.heads` adds what the local search says of a session (title, folder, `autoTitle`, `worksOn`). A role filter asks the messages only; cards that fail leave the messages to answer alone. The search is not limited to this machine: several machines push to one server, each under its `machine` name. A session of another machine (`machine` on the hit) is named by its card — `readInfos` (pure) reads the cards of those found by their messages only, one more request — and never read here; the page offers to reopen it through `/api/peer/<machine>/reopen` when that name is one of `data.peers` (`findReopenPath`, pure). A session whose transcript is gone from its machine (`Search.gone`: the manifest's path no longer exists, looked at once an hour per session) keeps its documents; its card says `purged`, the hit too, and the page offers no reopening (`findPurgedNote`, pure). `search-backup.ts` (`scripts/search-backup.ts`, `npm run search-backup`) exports both collections to `.jsonl` files and imports them back with `action=create`: nothing present is replaced (`search-backup.test.ts`, against a fake server). The answer has the shape of `Search.find` plus `engine`; any failure (no key, 401, no collection, timeout of 2.5 s) and any query with a tag filter go to `Search.find`, with `fallback` saying why. The key is read from `keyFile` or `SD_SEARCH_KEY`, never from `config.json`. `/api/sessions-table` reads the cards too (`session-table.ts`, below). No dependency (`fetch`). Page side: `markParts`, `findEngine`, `findCount`, `matchedLabel` and `findFiltersNote` (pure, `search-engine-page.test.ts`); `isFindToken` keeps those filters out of the session list's own filter. A collection of a former schema is listed in `RETIRED` and deleted from the server. Tests run against a fake HTTP server (`search-remote.test.ts`); no Typesense is started by a test. **A change of `SCHEMA` needs a new `COLLECTION` name**, except an added optional field: `#ensureOne` adds it to the existing collection by `PATCH` (`missingFields`, pure), and only the cards whose fingerprint moved are pushed again (`first`, the creation date, came that way). |
| All sessions in a table | `session-table.ts` | `GET /api/sessions-table` (a read, remote allowed): `tableQuery` (pure) reads the address — words, sort (`last`, `first`, `seen`: the last view on this machine, from `recent.ts`, given to Typesense as one rank per session — `seenSort`, pure —, `match` with words only, `tokens`, `usd`, `msgs`, `worked`, `span`), direction, state, period in days, repository (one name, or several separated by commas: any of them — `repoList`, pure), machine, tag, model, active time (`active`: `lt5`, or at least 5, 30, 120 or 480 minutes, a filter on `worked`), page, and `open`, the open sessions the page knows here and on the other machines (the server keeps no list of its own) —, `tableSearch` (pure) builds one search of the `SESSIONS` collection (every word required, filters, `facet_by` repository, machine, tags and model, 50 per page; state "open" with no open session asks nothing), `RemoteSearch.searchOne` sends it through `/multi_search` (a long filter does not fit in an address) and `readTable` (pure) reads rows, total and facet counts, this machine's name turned into `''`, and each row's `stats` (null until counted). Those come from `session-stats.ts` (pure: `applyAssistant` counts a reply's tokens once per message id and its tool calls, `applyCost` keeps the last `cost-state`, `applyLine` adds the gap with the previous dated line to the active time when it is under 5 minutes (`ACTIVE_GAP_MS`; `turn_duration` lines only count turns: their duration includes waiting for the answer to a question asked mid-turn, and a long turn overlaps the next ones), `readStats`, `mergeStats`, `mainModel`), folded by `Search.index` as it reads each transcript and kept per transcript in the index manifest (`st`, reset with the offset; `INDEX_FORMAT` 4, then 6 for the active time, made every machine read its transcripts again once); `Search.cards` hands them to `sessionDoc`, which writes them as optional fields of the card (`tokens`, `tin`, `tcw`, `tcr`, `tout`, `model`, `msgs`, `tools`, `compacts`, `usd`, `added`, `removed`, `apims`, `worked`, `turns`, and `span`: from the creation to the last dated line `lt`, which is also the card's `last` once the transcript was read in the current format, since a new read rewrites the index files whose time `last` took before). Page side, `histNum`, `histModel`, `histSpan` and `histShare` (pure) format them, `histStatCells` draws the six cells. Without the module, or when Typesense fails, the answer is `{ engine: 'local', fallback }` with no rows: the page builds the table itself (`histLocal`). Tests: `session-table.test.ts` (against a fake server), `sessions-table-page.test.ts`. |
| Task class | `task-class.ts` | Core. `POST /api/task-class` `{ text }`, out of the action queue like the quick-prompt draft (it waits for `claude -p`): a small model (`SD_CLASS_MODEL`, else `SD_ASK_MODEL`, else Haiku) reads the first message of the new-session form and answers one word (`classPrompt`, `parseClass`, pure); the page applies it as a click on the **Task** choice. Two requests at most at once, nothing kept |
| Quick prompts | `prompts.ts`, `page/prompts.js`, `teams-http.ts` (`direct`, `people`), `teams-watcher.ts` (`sendDirect`, `directoryCatalog`) | Module `prompts`, off by default (`parsePrompts`, pure: an object, `{}` for the built-in "Teams message" recipe; read hot; not protected — it runs `claude` only, with a model name checked against a pattern). A recipe is a drafting instruction and a destination (`output`: `teams` or `text`). `GET /api/prompts` (a read, remote allowed) gives the recipes without their instruction (`promptsView`). `POST /api/prompts-draft` `{ id, input, to }` is answered **outside the action queue** (it waits for the model): a POST from the page on a server that writes, like the Teams reads. `Prompts.draft` builds the text for the model (`draftPrompt`, pure), asks it through `claudeAskAsync` (`asks-judge.ts`: one tool-less `claude -p`, no session kept — the reason there is neither a resident session nor a new one per message), cleans the answer (`cleanDraft`, pure) and allows `PROMPT_CONCURRENT` drafts at once. Nothing is sent there. **Sending** is the `teams` module's: to a known 1:1 chat, the existing `/api/teams-reply`; to a sign-in address, `POST /api/teams-direct` `{ to, text }` (in `TEAMS_ROUTES`, outside the queue too) → `TeamsHttp.direct` (one send at a time per recipient) → the watcher's `direct` command → `sendDirect`: `POST /chats` with `directBody` (Graph returns the existing 1:1), then the message; it asks for `conversations.reply` and `rooms.enabled` (the settings that grant `ChatMessage.Send` and `Chat.Create`), and refuses on a machine that reads Teams through another (`hub`) — the page posts both routes through `teamsApi`, so they reach the machine that reads Teams. **The organization's directory** (setting `modules.teams.directory`, off by default, protected with `directoryScope`: `loginScope` then asks `User.ReadBasic.All`): `POST /api/teams-people` (in `TEAMS_ROUTES`, outside the queue, a POST from the page like `teams-direct`, so relayed to the machine that reads Teams) → `TeamsHttp.people`: `off` without the setting, nothing started; else what the watcher keeps in `_directory.json`, read again by its `people` command when older than `DIRECTORY_FRESH_MS` (one read at a time; after a failure the older list is returned with the error and nothing is retried for `PEOPLE_RETRY_MS`). `directoryCatalog` follows the pages of `/users` (id, name, sign-in address only; `DIRECTORY_PAGES`, `DIRECTORY_MAX`), `directoryPeople` (pure) drops the user, guests and unnamed accounts. Page side: `openPrompts` (the box, a `formDialog`), `promptPeople`, `promptDirectory` (the 1:1 chats first, then the directory people not already there by name, as `{ to: <Entra id>, label, upn }`), `promptTarget`, `promptToHint` and `promptCallLink` (pure, `prompts-page.test.ts`; the 📞 button opens the `msteams:` call link it builds — the server takes no part); the core only shows the ⚡ button, the `q` key and the palette entry. **The answer is announced by a toast.** The box posts `follow: <recipient's name>` with both sends: `followReply` (watcher) notes the chat and the time of the message in `_prompt-follow.json` — written by the watcher's `direct` command, which knows the chat it opened, and by `TeamsHttp.handle` after a successful `/api/teams-reply` (a reply from the Conversations screen carries no `follow`). The main server's loop calls `TeamsHttp.replies` after `kick`: one `stat` when nothing is followed, and both files read again only when one changed; `repliesDue` (pure) gives the followed chats whose last message in `_conversations.json` is another member's and later than the message sent — announced once through `Watch.notify` with the kind `reply` (in `KINDS`; `toastLaunch` opens `?view=chats`), dropped after `REPLY_FOLLOW_MS`. Nothing else follows a sent message. Tests: `prompts-reply-toast.test.ts`. Tests: `prompts.test.ts`, `prompts-http.test.ts`, `teams-direct.test.ts`, `teams-directory.test.ts`. |
| Push notifications | `push.ts`, `page/sw.js` | Module `push`, off by default (`parsePush`, pure: an object, `{}` or `{ on, contact }`; read hot; protected). `Watch.#emit` hands every notification to `Push.emit`, which sends it — detached, never awaited by the state loop — to each subscribed browser when its kind is in `on`. A subscription is what the browser's `pushManager.subscribe` returns; `readSub` and `endpointOk` (pure) accept only the https address of a known notification service (`PUSH_HOSTS`), since the server will call that address. `encrypt` is RFC 8291 (`aes128gcm`, one record; `push.test.ts` replays the standard's worked example byte for byte), `vapidHeader` RFC 8292 (ES256 token signed with the server's key pair), both with `node:crypto` only. Keys and subscriptions (`MAX_SUBS`) live in `sessions-dashboard-push.json`; 404 or 410 from the service drops the subscription, another failure is one line of the notifications per series (`Watch.note`). Routes (`PUSH_ROUTES`, 404 when off): `GET /api/push` gives the public key, `POST /api/push/subscribe`, `/unsubscribe` and `/test` are actions the owner may also post remotely — the phone is the device that subscribes. The message carries a relative link (`q`): `page/sw.js` — a service worker that only shows the notification and opens the page on click, caches nothing and intercepts no request — resolves it against the origin the device subscribed from. Page side: `pushView` and `deviceLabel` (pure, `push-page.test.ts`) give the line of the Display panel; `pushSync` hands the browser's existing subscription back to the server at each page load, so a lost file rebuilds itself |
| Switching the Claude account | `actions.ts` (`accountLoginScript`, pure; `Actions.accountLogin`), `usage.ts` (`activeAccount`) | Core, no module. `POST /api/account/login?email=` (an action in `REMOTE_NEVER`) opens a terminal tab on `claude auth login [--email …]` in the home folder (`Actions.openCommand`): the sign-in is Claude Code's own, in the browser, and no token is read or written here. The address goes into a command line: anything that is not a plain address is refused (`ACCOUNT_EMAIL`, the same expression as the page's `ACCOUNT_RX`). The state carries the signed-in account (`account`: `uuid`, `email`, from `.claude.json`, whether the `quota` module is on or not). Page side, `accountTick` compares it at each state received (`accountSwitch`, pure): a change is announced, and the window that asked for the switch less than 15 minutes ago offers "Restart sessions" (`restartMany`). **Sessions left on the former account**: `Dashboard.accountNow` notes when it sees the account change (`accountSince`, pure; kept in `sessions-dashboard-account.json`, `since` 0 until a first switch is seen) and each session of the state carries `formerAccount` when its process started before that and its transcript has no `credential_org` line of the signed-in organization since (`onFormerAccount`, pure; `org` and `orgAt` of the MCP fold). The page draws it with `accountTag` (pure) Through the relay, `account-login.ts` (`AccountLogin`, one at a time, stopped after 10 min) runs `claude auth login` itself, without a window: `POST /api/account/remote-login?email=` starts it and its output yields the sign-in link (`loginUrl`, claude.ai / anthropic.com only), `GET /api/account/remote-state` (in `REMOTE_OK`) gives the page its step, `POST /api/account/remote-code` types the pasted code to the command's input (`loginCode`: one line of safe characters; never logged, kept or returned), `POST /api/account/remote-cancel` stops it. These three actions are allowed remotely, to the owner only, like every remote write; the page draws the box from the step (`loginStep`, pure). **Readings from other machines** (page only): `quotaWithPeers` (pure) replaces the reading of an account that is not signed in here by a newer one taken on a peer (`peers[].host`, else `last`), named by `from` in its card; the signed-in account is never replaced and no account seen only elsewhere is added. **All accounts** (page only): `quotaPlan` (pure) turns those readings into a room per day, a pace (accounts read less than an hour ago) and a one-week simulation drawing on the earliest reset first, once per model limit (the most constraining wins); `planChip` (pure) makes it a chip of the status line and a line of the usage banner, `quotaSection` an "all accounts" card. **Suggested switch** (page only): `switchHint` (pure) reads the usage views — signed-in account in alert, another measured account with room — and `renderStatus` / `renderQuota` draw it as a chip and a banner line that post the same `/api/account/login`. **Expected account per folder**: setting `newSession.accounts` (`parseNewSessionAccounts`, flat rules in `cfg.newAccounts`, hot); `Dashboard.expects` gives each folder of `/api/folders` its `expects` (`expectedAccount`, pure; the repository root is read from disk only for a path under no rule), and the answer carries `account`, the address signed in on that machine — so the form compares the right pair for a peer too (`accountMismatch`, pure). Nothing is refused server side: `/api/new` does not know the rule |
| MCP servers of the machine, without a session | `mcp-host.ts` (`parseMcpList`, `mcpLoginScript`, pure; `McpHost`) | Core, no module, no setting. `GET /api/mcp-host` (read, remote allowed) gives the last reading; `POST /api/mcp-host/refresh` (action) starts `claude mcp list` in the home folder, in the background and never in the action queue (the command contacts every server: tens of seconds; one run at a time, stopped after 3 minutes), and answers at once with the reading it has. Only the name, the state and a cleaned failure message are kept from each line (`cleanError`): a server's address stays on the machine. The state is read in plain words, not from the sign in front of it, which a console may garble. `ui.mcpHidden` applies (`mcpIsHidden`). `POST /api/mcp-host/login?name=` (an action in `REMOTE_NEVER`) opens a terminal tab on `claude mcp login '<name>'` (`Actions.openCommand`): the command refuses to run without a terminal, and the sign-in is Claude Code's own, in the browser; no token is read or written here. The name goes into a command line: anything outside `MCP_HOST_NAME` is refused. Page side, `openMcpHost` (the box, opened from the account line of the overview and from a session's MCP block) polls the reading every 2 s while open, re-reads after a sign-in until the server leaves *needs sign-in* (8 times at most, 20 s apart), and sends `/mcp reconnect <name>` to the open sessions of this machine that flagged the server (`mcpDown`): the credentials are the machine's, but a session already open keeps its old connection. `mcpHostRows` (pure) makes the rows. Tests: `mcp-host.test.ts`. |
| Usage per account | `consumption.ts` | `GET /api/consumption` (read, remote allowed). `applyUseLine` (pure) folds a transcript line: `credential_org` sets the current organization, an assistant line adds its `usage` to the cell "organization, hour, model" — a reply written over several lines (same `message.id`) counts once, and so does a reply copied into another file by a resumed or forked session (`Consumption` keeps which file owns each id). `Consumption.scan` reads the transcripts modified within a week, and the `<session>/subagents` files of those (the agents of its workflows too, one folder per run: `subagents/workflows/wf_<id>/agent-<id>.jsonl`), incrementally and with asynchronous reads only (4 MB at a time, only lines carrying `"usage":{` or `"credential_org"` are decoded); nothing is read until the route is asked, the route answers with what is already read plus the progress, and `kick` starts at most one scan per 30 s in the background. Memory only: read again from the start after a restart. `consumptionView` (pure) sums, per organization, the cells inside its week (`weekWindow`: the 7 days ending at the reset of the reading, the next week when that reset passed, the last 7 days with no reading) with the weights `RATE` × `modelRate` (`ui.models`), and keeps the 12 heaviest sessions. An organization is named from `Dashboard.accountsSeen` (`sessions-dashboard-accounts-seen.json`: organization → account, written when `accountNow` sees a new signed-in account; two accounts of one organization: the last seen wins). It is an estimate that ranks sessions, not the quota count. **Hooks of the machine**: the same scan folds the hook lines of every transcript it reads, subagents included, per hour (`applyHookHour` in `session-hooks.ts`, a third needle of `foldChunk`); the answer carries `hooks` (`machineHooksView`, pure: the last 7 days and, apart, the last 24 hours — count, total and longest time per event and command, the costliest eight, the errors with their session), null when none ran. Nothing is deduplicated: a forked session that copied its history counts its hooks twice. The page draws it as one more card of the block (`hooksCard`, pure). The page draws it with `useView` (pure) in a folded block of the overview, polled every 2 s while a scan runs. **Short names and colours**: setting `ui.accounts` (`parseUiAccounts`, hot, display only) reaches the page with `ui`; `accountLook` (pure) gives the name and the colour wherever the page names an account |
| Background subagents | `bg-agents.ts` | A session that hands work to a background subagent ends its turn at once: it reads `idle` while the subagent works inside its process, and closing or restarting it loses that work. `AgentScan` reads `<transcript>/subagents/agent-<id>.meta.json` (background, not `finished`) and the last write of the subagent's transcript (by the current process, less than 30 minutes ago), again at every change of status. A running one joins the session's `scheduled` list (`kind: 'agent'`, not durable), so the guards of scheduled tasks hold it: `Actions.pendingJobs`, `closable`, automatic close, restart, handoff; a close asked by the user is still confirmed, never refused |
| A session put off until later | `snooze.ts`, `watch.ts` (`#snoozeWake`) | `POST /api/snooze` `{ id, until }` (an action; no `until`: cancel) puts an open idle session off until a time 14 days ahead at most (`Snoozes`, kept in `sessions-dashboard-snooze.json`) and marks it seen. The main server's loop asks `snoozePass` (pure): at the time, the "seen" mark is removed (`setUnseen`) and a toast says so; a session that closed or moved since (`statusSince` no longer the one of the gesture) drops its entry silently. Meanwhile the automatic close leaves it open. Carried by the state (`snoozed`, per session id; a line in `peerHost`); the page shows it as `later` in its own group (`laterHeld`, `laterUntil`, pure) and offers the gesture in the actions of an idle session |
| A suggestion about to start by itself | `auto-launch.ts`, `watch.ts` (`autoLaunchNow`) | `autoLaunch` in `/api/state` (`autoLaunchView`, pure): per session, the suggestion and the time it starts, or `held`. `POST /api/auto-launch/hold` `{ id, on }` (an action) holds it for this turn (`AutoLaunchHolds`, kept in `sessions-dashboard-auto-holds.json`; the key carries the turn). |
| Reminder of a reply still awaited | `owed-remind.ts`, `watch.ts` (`#owedRemind`) | Setting `delays.notifyOwedAfterMinutes` (0 or absent: never; read hot). `owedReminders` (pure) gives the sessions to notify at this pass: idle, already seen, verdict "asks the user", not dismissed in the page (`owedDismissed`) nor put off (`Snoozes`), whose deadline — end of the turn or last "seen" mark, plus the delay — was crossed since the previous pass. Nothing is kept on disk: a restart does not replay a reminder, and the first pass sends none. Goes through `Watch.notify` (kind `waiting`) |
| A session that cannot be reached | `reach.ts`, `state.ts` (`openSessions`, `sendFails`), `actions.ts` (`send`), `watch.ts` | Two cases nothing used to say. **Two processes for one session** (a conversation resumed by hand in another terminal while its first tab stays open): two files of `~/.claude/sessions` carry the same id, and whatever looks the session up by id reaches one of them, not always the one the person writes in. `twinPids` (pure) gives each such session its `twins` (the other pids); nothing is chosen for the person. **Sends refused in a row**: `Actions.send` keeps, per pid and in memory, the run of sends the driver refused as unreachable (`noteSend`, pure; any other code ends the run), and from `UNREACHABLE_AFTER` (3) the session carries `unreachable` (`n`, `since`). `reachAlerts` (pure) makes the main server notify (kind `waiting`) once per set of twin processes and once per run. The page draws both with `reachTag` (pure) next to the account tag; a session of another machine brings its own. **A reply received, never delivered** (module `teams`, `teams-waits.ts`): whatever the reason the watcher keeps in `lastError` — unreachable console, a dialog open in the terminal, a prompt that is not empty, a session that does not reopen — `teamsUndeliveredDue` (pure) notifies when a wait has been `replied` for `UNDELIVERED_AFTER_MS` (15 min) without reaching its session, then every `UNDELIVERED_AGAIN_MS` (2 h); a due time is notified when it is crossed between two passes (`undeliveredCrossed`), so nothing is kept and a restart replays nothing. Not for a session at work (the reply is delivered at the end of its turn). The same rule covers a thread handed to a session whose delivery keeps failing (`teamsLinksUndeliveredDue`, on `errorSince`, which the watcher sets in `_links.json` at the first failure and clears at the next delivery). Such an alert is `solo`: `waitAlertsGrouped` never folds it into "N waits left unanswered". The same rule covers two more deliveries, each from the time its failure began (`errorSince`, written by the watcher): **a colleague's incoming message** outside a handed thread (`teamsInboundUndeliveredDue`, on `_inbound.json`; a refusal not renewed for `INBOUND_STALE_MS` no longer counts, and with no session opened the notification names none), and **a Notion page handed to a session** (module `notion`, `notionUndeliveredDue` in `notion-http.ts`, on the watcher's links). The due-time rule itself (`undeliveredCrossed`) lives in `waits.ts`. |
| Moving between accounts without the dialog | `account-moves.ts` | The "don't ask again" answers of Claude Code (`approvedAccountMoves` in its global configuration, one key per direction: `login:<account>:<organization>>login:…`), written for every pair of the accounts ticked in the page. `GET /api/account/moves` (`moveAccounts`, `movesView`, pure) and `POST /api/account/moves/save` (`saveMoves`): this machine only (neither in `REMOTE_OK`, the write in `REMOTE_NEVER`), and only between accounts the server itself offered — from that file, `accountsSeen`, the peers' states (`accounts`, kept by `peerHost`). Never written without that gesture: it answers a privacy question ahead of time. The write takes Claude Code's lock (`<file>.lock`, never removed by force), reads again, changes that key alone and replaces the file at once; keys of an unknown shape: nothing is written |
| Continue under another account | `account-copy.ts` | Setting `autoAccountCopy` (off by default, protected). Claude Code asks before a conversation continues under another account than the one it started on (every `--resume` after an account switch), on two screens: the choice ("Started as", then "Continue this session as …" or, same option under another wording, "Copy to … and continue", "Change login"…) and the confirmation ("Copy this session to …?", Continue / Go Back). `accountCopyStep` (pure) reads the last lines of the screen, footer required, and gives the one key to type: ↑/↓ towards the one option that copies under the current account, or "Continue", then Enter; anything else is null and left to the page. `AccountCopy.tick`, in the main server's watch loop (writable server only), reads the sessions started in the last 15 min and the waiting ones (`copyCandidates`), each at most every 3 s, 20 reads a pass, the least recently read first (in list order, the sessions already through, still "fresh" for 15 min, took every slot and the next ones stayed at the dialog), and types one key per session per pass (15 s of rest after the last one, while the copy is written) through the driver, logged in the sent log (`accountCopy`, `account`). Another exception to "nothing is typed into a dialog", next to the usage limit one below |
| What a conversation held follows its copy | `resume-copy.ts` (`ResumeCopies.tick`, `derivedFrom`) | Continuing under another account does not resume the conversation: Claude Code writes a **copy** under a new session id (title ending in "(Branch)") and the process goes on there, whoever answered the dialog. Everything the machine files by session id stayed with the old one: a Teams reply it awaited reopened it — one more copy, never listed under the id looked for — twice, then gave up, with the copy open and idle. The main server notes it at each watch pass: a process first seen under session A, which never worked there (it sat at the dialog), is now listed under B, B's transcript names A in a `derived-from` line (`branch` or `fork`), and A is open nowhere. B then inherits as after a handoff (`Server.#copyFollow` → `#handoffFollow`, tags included: Teams waits and threads, Notion, points, favourite, pull request, lineage…), with a line in the notifications. A `/clear`, or a branch made by hand in a session that already worked, is not one. The transcript is read at most every 10 s, for 2 min. A copy made before this existed, or while the server was down, is attached by hand: `POST /api/copy-follow` (`{ from, to }`, an action, main server), admitted on the same proof (`copyFollowRefused`, pure). `resume-copy.test.ts`. |
| Restart planned | `reboot-planned.ts`, `http.ts` (`#process`, `#peer`), `watch.ts` (`held`), `peers.ts` (`forward`) | `POST /api/reboot-planned` `{ on }` (an action) sets or removes the mode (`RebootPlan`, kept in `sessions-dashboard-reboot-planned<suffix>.json` with the machine's boot time: merging restarts the server). Set, `#process` refuses with a 409 `{ error, rebootPlanned: true }` what `rebootGate` (pure) names: the routes that create a session (`NEW_SESSION_ROUTES`) for everyone, and `/api/send`, `/api/send-many` unless `byHandOf` (pure) says the request comes from the page — `Sec-Fetch-Site: same-origin`, which a browser always sets and Node, curl, the watcher and `sd` never do, or `x-sd-hand: 1` on a request relayed by a peer (`#peer` sets it on what its own page posted). The loop holds its own triggers: `Watch.held` skips `#autoLaunch`, `#autoReopen`, `#relaunchLater` and `#reportBack`; `http.ts` skips the automations' `runTick` and `handoffs.tick`. Lifted at construction when the boot time moved by more than `BOOT_SLACK_MS` (2 min, as `State.initReboot`), with a line in the notifications. Carried by the state (`rebootPlanned`: `at`, `working` from `drainOf`, `timers` from `timersOf`, `ready`), only while set. Page side: `rebootPlanPanel` (overview, top), `rebootPlanOffer` (overview, right column), a banner at the top of the list, the outlined send button and `rebootSentNote` after a send by hand |
| Automatic restart on a new version | `auto-restart.ts`, `watch.ts` (`#autoRestart`) | Setting `autoRestart`: `autoRestartDue` (pure) lists the sessions behind the installed version (`ClaudeCodeProbe`, given to the loop as `Watch.installed`) that are idle and unread for `idleMinutes`, whose process is at least `everyDays` old, within `hours`. One at a time, through `Actions.relaunchMany`, sharing the flag of `#relaunchLater`; not while a group restart or close runs (`Watch.busy`), nor while a restart of the machine is planned. `everyDays` is there because a restart resets `statusSince`, from which `auto-close.ts` and `idle-cleanup.ts` count. A refusal is kept per session and turn. `relaunchMany` marks `lost` a session skipped after its `/exit`: that stops the series for the installed version (kept in memory: a restart of the server tries again), with a toast. One line of notification per series |
| Restart at the end of the turn | `relaunch-later.ts`, `watch.ts` (`#relaunchLater`) | `POST /api/relaunch-later` `{ ids, on }` (an action) files or removes a request per session id (`RelaunchLater`, kept in `sessions-dashboard-relaunch-later.json`: merging restarts the server). The main server's loop asks `laterStep` (pure) for each one: wait (working, waiting on a question, background command, background subagent still working, refused at this turn), restart now (idle for 3 s), or drop (closed, process already restarted since the request, headless, 12 h). A session missing from the list is called closed only after `LATER_GONE_MS` (2 min) without it: one pass proves nothing (the list is empty when the driver did not answer, and a session being restarted leaves it for a moment). One restart at a time, detached from the loop, through `Actions.relaunchMany` — the page's button, never forced. One exception to "nothing is typed into a dialog": a requested session that waits on Claude Code's usage limit dialog (`quotaBlocked`: waiting, last turn ended on `rate_limit`) would never be idle again, so the loop closes that dialog itself (`Watch.closeQuota` → `Actions.closeQuotaDialog`: the screen is read first and must show it, `quotaDialog` in `blocked.ts`; one Esc, "stop and wait"), once per turn, and the restart follows at the next pass; a refusal is kept per `laterKey` (session and turn) and tried again at the next turn. Each outcome is a line of the notifications (kind `auto`). Carried by the state (`relaunchLater`: `at`, `why`), kept by `peerHost`; a handoff drops the request (`#handoffFollow`). Page side: `laterPlan` (pure) lists what can be asked, `restartMany({ lead, only, later })` asks one question for the idle sessions and the others |
| Report to the session that started | `report-back.ts`, `watch.ts` (`#reportBack`) | `sd new … --report` posts `/api/new` with `reportTo` (the id of the session that runs it); once the session is started, `Reports` keeps "started session → session to report to" (`sessions-dashboard-reports.json`: merging restarts the server). The main server's loop asks `reportStep` (pure) for each one: wait (not listed yet for `REPORT_APPEAR_MS`, working, background subagent, turn just ended, nothing written yet), send — `reply` when its first turn ended (then the request is dropped: one report), `blocked` once per dialog it waits on, `closed` or `never` when it is gone — or drop (the starting session is closed, 24 h). `reportText` (pure) writes the message: marked like any message of a session (`FROM_SESSION_MARK`), signed by the started session, the reply cut at `REPORT_REPLY_MAX`. One send at a time, detached from the loop, through `Actions.send` with the queueing of a working session — never into a dialog or over a filled prompt; a refusal is tried again 15 s later at the earliest. Each outcome is a line of the notifications (kind `auto`). A handoff moves the request on either side (`#handoffFollow`, `move`). Nothing in the state or the page |
| Parent and child sessions | `lineage.ts`, `http.ts` (`/api/new`), page `nestChildren`, `kinOf`, `kinTags`, `newSource` | `/api/new` with `parent` (or, failing that, `reportTo`) records "child → parent" (`sessions-lineage.json`, 30 days, 400 links). `sd new` always sends it; the page sends it from **⑂** and **↘ Delegate** (the form's source box: whole conversation or not — `forkFrom` — and report back — `reportTo`, only to an open session). The state carries `lineage` (child → parent); the list puts a child right after its parent when both are in the same group (`nestChildren`, pure), else tags it `↳ parent`. A handoff moves the link on either side (`#handoffFollow`). Drafts keep `forkNote` / `forkReport`, and `plan` — the form's "Start in plan mode" box: no route and no launch option of its own, the page sends the first message behind `/plan` (`planLine`, pure, `perm-mode.test.ts`; null for a message that already starts with a command), as the reply box's **📋 Plan** button does through `sendReply(force, plan)`. **Leaving plan mode** (`togglePlan` in the page: Shift+P in the list, a click on the mode tag) is the server's: `POST /api/plan-leave?pid=` (an action, relayed to a peer like `/api/mode`) → `Actions.leavePlan` reads the foot of the screen (`screenMode`); not in plan mode, it types nothing and answers `notPlan`, and the page sends `/plan` instead; in plan mode on an idle session, it types Shift+Tab until the screen shows `Meta.permBase` — the last mode other than `plan` the transcript told, `default` without one — and stops when the cycle comes back to `plan` (a mode this session does not offer) or after `LEAVE_PLAN_MAX` presses |
| Folders of sessions | `folders.ts`, `http.ts` (`/api/session-folder`, `/api/new`, `#handoffFollow`), `handoff.ts` (`copyFolder`), page `folderPath`, `folderTree`, `folderNames`, `folderHead`, `folderDialog` | `POST /api/session-folder` `{ id, path }` (an action) files a session in a folder: a path of three segments at most (`folderPath`, pure; the page holds a copy, `folders.test.ts` keeps both equal), `''` takes it out. `Folders` keeps session → `{ path, at }` in `sessions-folders.json`, pruned at 30 days (`foldersKept`, pure); `view` refreshes the date of the open sessions, so an open session never loses its folder. A child launched with `parent` gets its parent's folder (`copy`), and so does the fresh session of a handoff or a detached subject (`copyFolder`, `#handoffFollow`). The state carries `folders` (session → path). The list cuts each state group but `todo`, `auto` and the automation groups into nested headings (`folderTree`, pure: sessions in no folder first, then folders alphabetically, case ignored), `nestChildren` running inside each folder; a heading folds per group (`folderFolded`, key `<group>/<path>` in `cc.collapsed`). `todo` stays flat with a 📁 tag. Filing several at once (`folderManyDialog`, from the dialog or the ＋ of a heading): `folderCandidates` and `folderChanges` (pure) give the rows to tick and the changes, sent one by one by `folderSend` (no bulk route). **Other machines**: `session-folder` is relayed (`peerRelayed`), `peerHost` keeps the peer's `folders` of its sessions, and the page reads a session's folder where its machine keeps it (`folderOf`, through `hostOf`). **Renaming** (✎ of a heading, `folderRenameDialog`): `folderRename` (pure) moves the folder and its subfolders, refused as a whole when a path would grow past three levels. **Search**: `dossier:<slug>` / `folder:<slug>` (`isFolderToken`, `folderHit`: the folder or a subfolder, each level slugged by `tagSlug`) filters the list only, never sent to `/api/find`; `searchSuggest` offers the folders and their parents |
| Delegation mandate | `delegation.ts`, `http.ts` (`/api/delegation`, `/api/new`), `sd.ts` (`--delegated`, `delegation`), page `toggleDelegation`, `actionsFor` | Set or removed from the page (`/api/delegation?id&on`, an action; setting it wants `Sec-Fetch-Site: same-origin`, which a command does not send — a guard against a slip, not a proof). Kept in `sessions-delegations.json` (`DELEGATION_MAX` = 3 places, 7 days), moved at a handoff. Setting it types `delegationNotice` into the session (`Actions.send`, queued if busy). `/api/new` with `delegated: true` needs `parent` = `reportTo` and a free place (`delegationRefusal`, pure), else it answers an error and starts nothing; a child started takes a place (`use`). The state carries `delegations` (session → `{ max, used }`); `sd delegation` prints it (`delegationLine`, pure) |
| Sign-in of command-line tools | `connections.ts`, `probes.ts`, `probe-chrome.ts` | Module `connections`: for each entry of `modules.connections`, a `check` command of the machine run without a shell (30 s), whose exit code says signed in or not; `readCheck` (pure) turns a result into a state; with an `account` expression, `readAccount` (pure) reads the signed-in account in the output of a successful check (view field `account`, shown in the cell); `expectAccount` is passed to the view as is, and the page turns the cell orange when the account read is another one or none. An entry with `"probe": "<name>"` runs no command: the name is a **named probe** of the registry (`PROBES` in `probes.ts`), a function that returns a state and what it says of it; `connections.ts` knows none of them and runs them by name (a name with no function in this server reads `unsupported`). A new probe is a `probe-<name>.ts` file, a line in `PROBES` and its name in the schema's `probe` list (`probes.test.ts` keeps the two lists equal). The one probe today is `chrome` (`probe-chrome.ts`): `chromeProbe` lists the machine's named pipes and looks for the one the extension's native messaging host holds (`bridgeUp`, pure; Windows only, `unsupported` elsewhere), never connecting to it, and reads the paired browser's name from the shared `.claude.json` reader (`pairedBrowser`, pure); its states are `ok` and `off`, which is never notified (view field `kind`). One check per `everyMinutes` while signed in under the expected account, one per minute otherwise, the due ones one after the other in a detached pass, never awaited by the state loop. The list is read hot from `cfg.modules.connections` at each call (state kept per id, reset when its command changes). A tool that was signed in and no longer is goes through `Watch.notify` (kind `connection`, which the `events` module knows); `login` is never run unasked: a click on the cell posts `/api/connections/login?id=` (an action in `REMOTE_NEVER`, 404 when the list is empty), which opens a terminal tab on it in the home folder (`Actions.openCommand`, the same tab opening as a new session); remotely the page copies it instead. Carried by the state (`connections`), drawn as cells of the signals line |
| Test environments | `environments.ts` | Module `environments`: the test environments set up per branch, read from the JSON a command of the machine prints (`modules.environments.command`, run without a shell in a detached pass every `everyMinutes`, never awaited by the state loop); `readEnvironments` (pure) bounds it. Carried by the state (`environments`), no route of its own. The page shows, in the sheet of an open session, the ones whose `branch` is the session's and the one the session declares (`envsOf`, `envUse`, `envExpiry`, pure, `environments-page.test.ts`). A declaration is a file `<session id>.json` in the `environments` folder beside the configuration file (`slot` or `environment`, and a `note`), written by `npm run use-environment` and read again every 10 s (`readUses`, state `environments.uses`) **Slots and screen**: the output may say `slots` (`readSlots`, pure), carried by the view; `usedSlots` (pure) counts the distinct slots held, never more than `slots`; an entry may carry `pr`, the pull request of its branch (`readPr`, pure), which the screen uses when no session of the machine carries one; each reading whose count changed adds a point to a trace kept 14 days (`addSample`, `occupancy`, pure; `sessions-dashboard-environments.json`), from which the view carries `week` (time spent full, peak) and `justFull` (pure) tells the reading that took the last slot — notified once through `Watch.notify` (kind `environment`, whose toast opens `?view=envs`), never at a restart since the trace is read back. **Release**: `modules.environments.release` is a command run for one environment of the last reading (`EnvironmentsProbe.release`: detached, one per environment, 10 min, the environment on standard input and in `SD_ENV_*`, never in arguments; `lastLine`, pure, keeps what a failure shows), followed in `view.releases`; `POST /api/environments/release?name=` (an action in `REMOTE_NEVER`) and `POST /api/environments/refresh` (an action), both 404 when the module is off (`ENVIRONMENT_ROUTES`). Page side, `page/environments.js`: `envSlots` (pure) makes the lines of the screen — one per slot, free ones included, with the open sessions on it and the hints that it could be released —, `envSignal` (pure) the cell of the signals line, `envWeekText` (pure) the occupancy sentence (`environments-screen.test.ts`) |
| Feature flags of a session | `flags.ts` | Module `flags`: the state of the feature flags each open session concerns, read from the JSON a command of the machine prints (`modules.flags.command`, run without a shell in a detached pass every `everyMinutes`, the open sessions on its input — `flagsSessions` in `http.ts`, pure: folder, work worktree, branch, pull request, ticket; never awaited by the state loop, not started with `--no-background`). `readFlags` (pure) bounds it; a failed pass keeps the last reading and marks it `error`. The command also gets `tickets`, the open requests of the last launcher list served (`Launcher.shownRequests`, 30 at most); what it says of them is joined to the request's view (`view.flags`, through `Launcher.flagsOf`), and the banner names the flags of the diagnosis (`fixFlags`, `flagsNamed` in `page/launcher.js`). The server never calls the flag tool and writes nothing. Carried by the session itself (`flags` on a session of the state, through `Dashboard.flagsOf`: `at`, `error`, `list`), so a peer's sessions bring theirs and nothing is kept per session id; read hot from `cfg.modules.flags`, no route. Page side, `flagEnvView`, `flagWhy`, `flagTag` and `flagRows` (pure, `flags-page.test.ts`) give the tag of the line — a declared flag the tool does not know, or a created flag still off in the last environment once the pull request is merged; a flag only `touched` is never flagged — and the lines of the block of the sheet (`flagBlock`, under the test environment). An unknown state is never read as off |
| Risk level of a pull request | `risk.ts` | Module `risk`: the risk level a session wrote in the description of its pull request. No probe and no route of its own: while the module is on, `refreshPrs` (`gitpr.ts`) also asks `gh` for the `body`, `riskOf` (pure) finds the first line matching `modules.risk.line` (Markdown set aside) and ranks the first word of its group with `levels` (highest level first), with the other lines of its section as criteria (`criteriaAround`, each with the last level word it contains, `levelIn`), and only `{ level, text, criteria }` is kept, as `risk` in the PR's record (`PrInfo`, so it reaches the page and the peers with `prInfo`). `prRefreshDue` reads once more a merged or closed PR that has no `risk` yet, or one without `criteria`. Page side, `page/risk.js` (`riskGauge`, pure, `risk-page.test.ts`; `riskTagEl` on the line, the header and the board), `risk-off.js` when off. Read hot from `cfg.modules.risk` |
| Tracking boards of a session | `tracking.ts` | Module `tracking`: the tracking boards (dashboards) of what each open session delivered — the indicators that tell whether the feature works, and the link to the board that follows them — read from the JSON a command of the machine prints (`modules.tracking.command`). Same pattern as `flags`, on purpose: same sessions on its input (`flagsSessions`) but a list of requests of its own — `Launcher.shownAllRequests`, every request of the last launcher list served, those in production and the closed ones included, 60 at most (`MAX_TICKETS` of `tracking.ts`), where `flags` gets `shownRequests` —, a detached pass every `everyMinutes` (10 by default) never awaited by the state loop and not started with `--no-background`, `readTracking` (pure) bounds the output (200 boards, 12 indicators each, 8 boards per session or request; a `url` that is not http(s) is dropped), a failed pass keeps the last reading and marks it `error`. The server never calls the board tool and writes nothing. Carried by the session itself (`tracking` on a session of the state, through `Dashboard.trackingOf`: `at`, `error`, `list`), so a peer's sessions bring theirs, and joined to a launcher request's view (`view.tracking`, through `Launcher.trackingOf`); read hot from `cfg.modules.tracking`, no route. Page side, in `page/app.js`: `trackStateView`, `trackRows` and `trackTag` (pure, `tracking-page.test.ts`) give the lines of the block (`trackBlock`, under the feature flags in the sheet of a session and in the detail of a launcher request) and the tag of the line (`trackTagEl` for a session, `runTrackTagEl` for a launcher request — list row through `todoPill`, inbox row, tile —, both drawn by `trackPill`): a link to the board when exactly one is `live` with a `url`, greyed while none is `live`. The page checks the `url` again (a peer's reading is not this server's) and sets every text through `textContent` |
| Call when available | `teams-call-waits.ts`, `teams-http.ts` (`callWaits`, `callTick`), `page/prompts.js` | Part of the `teams` module, asked from the quick prompt box. `POST /api/teams-call-wait` `{ action: 'add', who, label, until }` or `{ action: 'cancel', id }` is an action of the queue (one file write), allowed remotely, never relayed between machines (`PEER_LOCAL`: the call opens on the screen of the server that holds the wait). Held only by the main server that writes, with background tasks, on Windows (`calls` of `TeamsHttpDeps`); elsewhere the state carries no `callWaits` and the page hides the button. The loop calls `TeamsHttp.callTick`, which never waits: `CallWaits.tick` ends the waits past their limit, then reads through `TeamsHttp.presence` every `CALL_POLL_MS` the people waited for and the user (`_me.json`). `callStep` (pure) counts distinct readings: `CALL_GREEN` "Available" in a row and the user free (`callFree`) open the call, two calls at least `CALL_GAP_MS` apart. The wait is removed from `_call-waits.json` before `openCall` starts the `msteams:` link (`rundll32`, no shell); Teams asks to confirm. Notifications have the kind `call`. Tests: `teams-call-waits.test.ts`, `prompts-page.test.ts`. |
| Contacts strip | `presence.ts`, `page/presence.js`, `teams-http.ts` (`presence`), `teams-watcher.ts` (`readPresence`) | Module `presence`, off by default, read hot, needs `teams`. `parsePresence` (pure) reads `modules.presence` (people, rhythm); the state carries them (`presence: { people, every }`). The reading belongs to the `teams` module: `POST /api/teams-presence` `{ people }` (out of the action queue, relayed to the machine that reads Teams, like `teams-people`) runs the watcher's `presence` command when `modules.teams.presence` is true there (protected: it adds `Presence.Read.All` and `User.ReadBasic.All` to `login`), one reading at a time per list, kept `PRESENCE_FRESH_MS`; after a failure the last reading is served with the error and nothing is retried for `PRESENCE_RETRY_MS`. `readPresence` (Graph calls injected, tested with fakes) keeps id, name and photo in `_presence.json` and reads only the availability each time (`getPresencesByUserId`). Nothing is written to Teams: the call and the chat are `msteams:` links built by the page (`presenceLink`, pure) |
| Machines on Datadog | `datadog.ts`, `page/datadog.js`, `scripts/datadog.ts`, `datadog-dashboard.json` | Module `datadog`, read hot. `points` (pure) turns the state into a closed list of gauges (`METRICS`); `countedState` (pure) names the state of a session, `ask` by the page's own rule (`asksText` in `asks-judge.ts`, kept identical to `asks()` by a test); `seriesBody` (pure) tags them with the machine — a `machine` tag, not a `host` resource, which would create a host in Datadog; `Datadog.maybeSend` posts them, called by the state loop after the vitals, main server only, never awaited. Each machine sends for itself: nothing is read from `peers`, which is only polled while a page is open. `GET /api/datadog/embed` (a read, remote allowed, two segments so never relayed) answers the iframe address, signed by `signedEmbed` (pure) when a credential is declared: single use, 30 minutes, so the page asks again every 25. The server never writes to a dashboard: `npm run datadog -- push` and `embed` do |
| Sessions under AI-DLC | `aidlc.ts` | Module `aidlc`: for each open session with a terminal, the work its conversation selected in the `aidlc/` folder of its project (`<session id>.binding.json`, never the folder's shared cursor), read from disk in a detached pass every 15 s (`AidlcProbe`, started by the state loop after each state, read-only server included; never awaited). `candidates` (pure) says where the folder is looked for — the launch folder and its parents, then the work worktree —, `parseAidlcState` (pure) reads the work's state file (fields, stages with their box and whether the plan plays them), `fileOf` (pure) says which Markdown file of the record is a deliverable and of which stage. Carried by the session itself (`aidlc` on a session of the state, through `Dashboard.aidlcOf`), so a peer's sessions bring theirs; read hot from `cfg.modules.aidlc`. With `command` in the setting, a command of the machine reads the plan instead (another framework): one run per period for all sessions, their list on its input, `readWorks` bounds what it prints, and it does not run when background tasks are off. No route: a deliverable is an absolute path under the session's folders, served by `/api/file`. Page side, `aidlcProgress`, `aidlcTag` and `aidlcRows` (pure, `aidlc-page.test.ts`) give the tag of the line, the tile and the header, and the lines of the "AI-DLC plan" section of the context column (`aidlcDraw`, a foldable block of the header when the column is not beside the history). The record's layout is the framework's, not a contract: a state file that no longer reads shows nothing. **Milestones**: after each pass the probe hands its works to `AidlcMilestones` (`onPass`, set on the main server with background tasks only); `milestone` (pure) compares a work with what was already announced for "session, work" — `start` at first sight, `phase` when every played stage of a phase is passed (`phasesDone`, pure), `end` when the whole plan is, one at most per reading — and the store (`sessions-dashboard-aidlc-milestones.json`, written before announcing, 400 entries) keeps it across restarts; a missing file makes the first pass a silent baseline. A milestone goes through `Watch.signal` (kind `aidlc`: a line of the page's notifications and the `events` commands, no toast), the event carrying `aidlc` and the subject's `ticket` (`ticketIn`, pure) |
| Follow-up document of a session | `followup.ts` | Core file, served only with the `notion` module. What a follow-up page shows of a session to people who are not at this machine: the questions asked to the business and still expected, the decisions given (the validation journal of the `teams` module, `teams.validations` of the state), the AI-DLC plan and the content of its questionnaires, the points the session declared, its task list. The server **composes and writes nowhere**: `GET /api/followup?id=<session>` (a read, remote allowed, answered outside the action queue since it reads the questionnaires on disk; 404 when the module is off) builds the document from the last state published, and the watcher of the `notion` module, the only one that holds the token, is the one meant to copy it into a page. The document is neutral — headings, paragraphs, bullets, checkboxes, quotes (`FBlock`) — and cut into sections of items, each item with a stable `key` and a `sig` of its content: whoever writes the page touches only the items whose `sig` moved, since rewriting a whole page would take away the comments left on its blocks. Nothing in it depends on the time of the reading. `followupKey` (pure) names the page: the AI-DLC work the session selected (several sessions of one work feed one page), else the session. `followupDoc` (pure) builds the sections in order — in short, pending questions, decisions, plan (one item per played phase), questionnaires (one item per file), caveats and open points, steps —, drops the empty ones, and gives the properties of the line (`props`: ticket, phase, progress, pending questions, state `running` / `waiting` / `done`). `mdBlocks` (pure) turns a questionnaire's Markdown into blocks, tables and code staying text line by line; `readQuestionnaires` reads the files the plan marks `questions`, under the folder of the work only, bounded in number and size. Tests: `followup.test.ts` |
| Modules | `launcher.ts`, `launcher-versions.ts` (the versions the launcher publishes), `abandon-suggest.ts` (the drop note — and the go-ahead instruction, `kind: 'go'` — a small model drafts from the request's last diagnosis report, `result.md` of its latest plain or `-suite` run: computed when the drop form opens, cached per report, `SD_ABANDON_MODEL` / `SD_ABANDON_SUGGEST=0`), `launcher-view.ts` (what a launcher request shows and offers, from its stage: the page displays `run.view` — orders, "your turn" pill, row colour, delivery band, "drop the subject" — and no longer reads the stage for them; the `waiting` list is filtered by the same table), `cards.ts`, `run-live.ts`, `teams-watcher.ts`, `teams-kick.ts`, `usage.ts`, `usage-probe.ts`, `usage-parse.ts`, `automations.ts` (the automations of the owner's other machines are read by the page through the relay — `host.automations` in a peer's state says it has some, `/api/peer/<machine>/automations` and the three reads of `PEER_DEEP` give them, `farAutomations` in `page/automations.js` ranges them with the local ones under the id `<id>@<machine>`; orders are never relayed, and the page script is served as soon as the machine has peers), `deployments.ts` (the deployment state of an application, from a file a collector writes; the server keeps what reached production from one reading to the next, `advance`; `alerts` notifies the open session that carries the pull request, otherwise the last closed one that did, `Dashboard.closedWithPr`) | Optional modules, off unless `config.json` names them, `gestures.ts` (the journal of the sessions' engaging gestures, read from a file a tool of the machine writes: `/api/gestures`, shown on the session's card) |
| Tickets | `tickets.ts` | Module `tickets`: the connector to the machine's ticket tool. How a reference is written (`pattern`, whose first group is the id; `ref`, a template with `{id}`), where a ticket lives (`url`) and the read-only command that prints one as JSON (`lookup`, protected). **That JSON is a contract**, written at the top of `tickets.ts` (`TicketDoc`; README, "Reading a ticket") and named after no tool: `ticketDoc` hands every reader the same fields, `hdSummary` (`launcher.ts`) keeps what the detail shows, the tagger reads `title` and `domain`. A machine whose tool answers otherwise puts an adapter script of its own behind `lookup`. `core-scope.test.ts` lists, for each tool-specific name, the files allowed to carry it: none for a field of a ticket tool's answer. No ticket format is written in the code: the page reads `tickets` of the state (`ticketsView`, without the command) through `tkRef`, `tkUrl`, `tkIds`, `sessionTicket` (pure, `tickets-page.test.ts`); the launcher reads a request with `lookupArgs`; the tagger, standalone, carries a copy of the few rules it needs (`taggerTickets`), and gives a session the ticket a tool of `fromTools` names in its result (`ticketFromResult`: a ticket the session created, not only the ones its first message cites). |
| Waiting on someone else | `waits.ts`, `teams-waits.ts`, `teams-http.ts` | **The contract between the core and a module that makes a session wait for a person** (a chat message, an email, a note on a ticket). `WaitsSource` (`waits.ts`) is all the core knows: the sessions held (`holding`, read by the automatic close), what to notify once (`alerts`, `digests`, read by `Watch`; their texts are the module's), and the summary published as is in the state (`summary`, field `teams`, which the module's page code reads). The core imports no module: the server that assembles everything (`http.ts`) sets the source on the board (`Dashboard.waits`). `teams-waits.ts` is the `teams` module's source — the only file that reads the fields of the watcher's `_summary.json` for the core, and it reads nothing while the module is off. **What the server does for the module** is in `teams-http.ts` (`TeamsHttp`): its routes (`TEAMS_ROUTES`, handed over by `http.ts` once it has checked access and that the module is on), the launches of the watcher (a pass when a session a reply waits for becomes free, `kick`; a command that writes in the user's name) and what follows a session through a handoff (`follow`). `http.ts` gives it the watcher's state folder and a few facts of the configuration, and imports nothing else of the module: `core-scope.test.ts` refuses the summary's file name elsewhere, an import of a `teams-*` file from anything but `http.ts`, and from `http.ts` anything but these two doors |
| Tasks from Notion pages | `notion-watcher.ts`, `notion-http.ts`, `page/notion.js` | Module `notion`, off by default. **The server never calls Notion**: `notion-watcher.ts` does — a standalone file (no local import) copied by `Deploy.ps1` to `~/.claude/scripts/notion-watcher` and run by a scheduled task every 5 minutes — with the token of an internal integration of the workspace (`login` reads it on standard input and keeps it encrypted by DPAPI; `SD_NOTION_TOKEN` outside Windows; `SD_NOTION_API` points the tests at a fake Notion). State folder `~/.claude/state/notion-tasks` (`SD_NOTION_DIR`): `_tasks.json` (databases read and the rows kept — title, status, people, dates, never the content of a page), `_links.json` (page → session), `_seen.json`, and `_board.json`, the only file the state reads. Pure: `parseNotionConfig`, `notionId`, `rowOf` (a page of the API → a row; `todo` when one of the `person`/`people` properties names `me`, the status is one of `todo` and, with `tag`/`tags` on the base, its select or multi-select property `tag` carries one of `tags`), `taskRank` (`held` by a session, `todo`, `seen` until the next edit, `off`), `tasksRows`, `boardOf`, `pagePrompt` (the page is named, its content is not copied and is presented as data). A pass (`runPass`, behind a lock file): `readBases` reads each database due (`everyMinutes`; one query, the hundred most recently edited rows, filtered by person at Notion, an `or` over several people properties), keeps the previous rows of one that fails, and rereads by id the pages a session holds that no database returned; `deliverLinks` opens the session of a `fresh` link (`/api/new`, folder of the link or of the database) or sends the page in one line to an idle session (`/api/send`) — once (`deliveredAt`); a busy, closed or headless session leaves the reason on the link. A link with `once` drops at delivery. `tellEdits` then follows the pages held: `editStep` (pure) compares the page's last edit with what the session knows (`editSeen`, set at delivery) — `tell` an idle session in one line (`editPrompt`), `own` when the edit is first seen while the session works (taken to be its own: a session writes to Notion under the user's name), `wait` for a closed or headless one; a deleted page is told once (`goneTold`). A page is handed over by its address as well (`notionId` reads the id at the end of the path; the page's `notionPickBox(null)`, `notionPageRef` pure): one no database returned is read by its id. With `comments.enabled`, `readPageComments` reads `GET /comments?block_id=` for the known pages (rows, links, `pages`; `MAX_COMMENT_PAGES`) into `_comments.json`, authors' names kept in `_users.json` (five lookups a pass); `replyDue` (pure) gives the time of the last comment that waits for the user, which `taskRank` turns into the `reply` rank until a later "seen"; `tellComments` delivers other people's new comments to the idle session that holds the page (`commentsFor`, `commentPrompt`, `commentSeen` on the link). A 403 stops the reading for the pass and is shown on the screen. Waits: the `record` command is a `PostToolUse` hook (`HOOK_MATCHER`, installed by `install-hook`, `withHook` pure) — `waitFromHook` (pure) keeps a comment that asks a question as a `Wait` in `_waits.json`, one per session and page; `settleWaits` marks it `replied` on the first later comment by someone else (`waitReply`), delivers it to the idle session (`waitPrompt`) and drops it; a page the integration cannot see (`isUnreadable`, collected by `readBases`) drops the wait too, told to its session when idle (`waitLostPrompt`). The same hook notes the pages a session creates (`notion-create-pages`; `createdFromHook`, pure, reads id, address and title from the tool's response, whatever its shape) in `_created/<session>.json` — never `_links.json`, which a pass rewrites whole — and starts a detached pass; `takeCreated`, after `readBases`, files them as links already delivered (`createdLink`: `deliveredAt`, `created`, no `editSeen` — the first read of the page sets it, `firstRead`, so what the session wrote after creating it is not reported to it), so edits by others and comments come back as for a handed-over page; `createdStep` (pure) leaves a page already linked alone, sends a feature record to its holders instead (`holdCreated`, pure: the creator holds it whatever its ticket, already told, `Holder.created`; `holdStep` keeps that place's name and last view; `moveLinks` gives it to the session that takes over, already told, the old one kept in the history), and keeps one created in a database until the feature databases were read since (a day at most). A created page the integration cannot see is flagged `unreadable` on its link and read again once a day only, without an error; the board and the page say it. `moveLinks` also moves the pages not filed yet. The board carries `waiting` on the session's page; `NotionHttp.holding()`/`alerts()` (`notionHolding`, `notionAlertsDue`, pure) feed the core through `joinWaits` (`waits.ts`), which adds them to the main source of waits. Sessions opened by themselves: `autoOpen` runs before the delivery — `autoPick` (pure) keeps, for a base with `open` and a `cwd`, the rows to do created after `since` (the time the setting was first seen on, kept in `_auto.json`), never seen, linked or already opened, oldest first, `openMax` per 24 hours; with `comments.open` a pending `replyAt` opens one too. It only writes a `fresh` link marked `auto`; `deliverLinks` opens the session as for a click. **Server side** (`notion-http.ts`, `NotionHttp`, the one door `http.ts` imports — `core-scope.test.ts`): `NOTION_ROUTES` (404 when off) — `GET /api/notion-tasks` (read, remote allowed: `tasksView`, computed on demand), `POST /api/notion-seen` and `/api/notion-link` (actions: `attach` to `new` or to a session id, `detach`; a new session needs a folder among those `/api/new` offers or the `cwd` of the page's database; an attach starts a detached pass at once). `summary()` is published as is in the state under `notion` (`Dashboard.moduleState`, the hook by which a module adds a key to the state without the core reading it): `enabled`, `connected`, `todo`, and per session the pages it holds — kept by `peerHost`. A handoff moves the links (`moveLinks`, step `Notion` of `#handoffFollow`). **Page** (`page/notion.js`, empty stand-in `page/notion-off.js`): the 📄 screen (`?view=notion`, `renderNotion`; `notionGroups`, `notionFacts`, `notionUrl` pure, `notion-page.test.ts`), and the page of a session where its Teams thread shows — `notionChip` on its line, `notionHead` in the header of the detail, `notionBlock` in its sheet (`notionPagesOf`, `notionHeadText` pure), read through `hostOf` for a session of another machine. Settings `modules.notion`; `bases` and `serverUrl` are `PROTECTED`. The only write to Notion is the row status: with `started`/`done` on a base, `followStatus` reads the page again (`GET /pages/{id}`), asks `statusStep` (pure: `started` from a `todo` value once per link, `done` from `started` when the session's `prInfo.state` is `MERGED` or after `askDone`, the page's "Done" button → `action: 'done'` of `/api/notion-link`), then `PATCH`es the property found by `statusProp`; its own write moves `editSeen` so it is not reported as an edit, and a 401/403 sets `statusDenied` on the link. **Feature records**: a base with `feature` holds one page per feature, not tasks — `readBases` reads it without filter into `features` of `_tasks.json` (`featureOf`, pure; `ticket` names the property read by `propText`), never into `tasks`, and `parseNotionConfig` turns `open` off for it. `trackFeatures` then matches each open session to the record of its ticket: `sessionTicketId` (pure; the page's `sessionTicket` rule copied here, the file is standalone, with `modules.tickets.pattern` given to `parseNotionConfig` as `ticketPattern`), `featureFor` (the one record whose property cites the id whole, `citesTicket`; two records for a ticket match neither; a message another session sent, "📨 Session …", is not read for the ticket, as in the page and in the tagger, `fromSession`), `holdStep` (keeps per record the sessions that held it, closed ones included, `MAX_HOLDERS`; rewrites `_features.json` on a new session, a new name, or once an hour). `featureRows` joins both for the board (`features`, kept for a peer by `peerHost` with that peer's sessions only) and for `tasksView`. Then the handover, in the same `trackFeatures`: `handoverDue` (pure) keeps the holders without `toldAt` whose session is open, idle and not headless — a record the session already holds by a delivered link is marked without sending (`silent`) — and `featurePrompt` (pure, one line, the record presented as data) is sent by `/api/send`; a refused send is tried again at the next pass, a dry run sends nothing. After the handover, `featureStep` (pure) compares dates for each holder that received its record: an edit newer than `editSeen` is `tell` when it came while the session was idle (`statusSince`, one minute of margin): it wakes nobody, `noteNews` keeps `featureEditPrompt` in `_news/<session>.json` and the `UserPromptSubmit` hook (`news`, `takeNews`) joins it once to the next message of the session; `own` otherwise; `remind` when `tasksChangedAt` (the tasks of that ticket only: title or `ticket` link citing it) is newer than the record's last edit by `REMIND_AFTER_MS` (at least two passes) and differs from `remindedFor` (`featureRemindPrompt`); one message at most per session and pass, never at the pass of the handover. `stillHolds` (pure) leaves out of the handover and of the follow-up a holder whose ticket no longer names the record (its creator excepted, a closed session kept): its place stays in the history. **Resume**: the `resume` action of `/api/notion-link` (`askResume`) files a request in `_feature-resume.json`; `openResumes`, first step of `trackFeatures`, opens the session by `/api/new` with `featureResumePrompt` (pure), adds it to the holders as already told, and keeps the error of a refused opening on the request without retrying; `featureRows` shows the request (`resume`). Page: `notionFeatureSync`, `notionFeatureOrder`, `notionHolderMarks` (pure; sessions of one record with the same name get the start of their id), `notionResumeBox`. Nothing is ever written to the record. Page: `notionFeatureOf`, `notionOtherHolders`, `notionOwnHolder`, `notionSharedCount`, `notionFeatureFacts` (pure), the 🧵 chip and head when the session holds no other page, `notionFeatureLine` in its sheet, the "Features" group of the screen. Tests: `notion-watcher.test.ts` (a fake Notion, never the real one), `notion-http.test.ts`, `notion-features.test.ts` **Follow-up pages** (`followup` of the module, a database of their own; protected): the second write to Notion. `syncFollowups`, last step of `runPass`, reads the document the server composes for each followed session (`PassDeps.followup` → `GET /api/followup`, `followup.ts`; `readDoc`, pure, checks it) — the sessions asked for from the page (`wantFollowup`, route `POST /api/notion-followup` `{ action: 'on' | 'off', sessionId }`, an action of `NOTION_ROUTES`, which starts a pass at once) and, with `auto`, those that carry an AI-DLC work (`followedSessions`, pure, `MAX_FOLLOWED` a pass, the most recent first; one document per page key, so the most recent session of a work writes its page). A page is a row created in the database (`followupProps`, pure: only the properties the database has, written by their type) whose blocks are written **item by item**: `followupPlan` (pure) compares the document with what `_followups.json` keeps of the page (`FollowPage`: the heading block of each section, the block ids, shape and signature of each item) and gives the gestures in order — `head`, `add` after the previous item, `patch` in place for an item of the same shape, `replace`, `drop` — and `applyFollowup` runs them, updating the page record as it goes so that a failure halfway keeps what was really written (`error` on the page, tried again at the next pass). An item whose signature did not move is never touched: deleting a block would take its comments away. `followupBoard` (pure) puts the pages in the summary (`notion.followup`: `on`, and per session its page or `pending`), which the page draws as the "Follow-up page" line of a session's Notion block (`followupView`, pure, `followupLine`). **The session holds its follow-up page**: `holdFollowup` files it in `_links.json` as a link already delivered, flagged `followup` — nothing is sent for the page itself, `editStep` and `statusStep` ignore it (its edits are the watcher's own), `boardOf` leaves it out of the session's Notion pages — so its comments reach the session by the existing path (`readPageComments` reads those pages even with `comments` off, `tellComments(…, followupOnly)`, `commentPrompt(…, followup)`); the most recent session of a work takes the link over, and "Stop following" removes it. **Handoff**: `moveLinks` also calls `moveFollowups` — the page's sessions, what the page asked for (`wanted`), and for a page named after a session an `alias` from the fresh session's document key to the page's key, so the fresh session writes the same page. `peerHost` keeps `notion.followup` of a peer's sessions. **In the feature record** (`followup.records`): `syncRecords` creates no page and writes no property — it finds the record of the session's ticket (`sessionTicketId`, `featureFor`, from the features `readBases` read), puts a callout at the end of the record (`ensureBox`, recognised by `BOX_MARK`; stale copies are removed first) and applies the same plan inside it (`FollowPage.box`). A block that no longer exists (record rewritten) resets the frame, put back at the next pass. `recordEditedAt` gives `trackFeatures` the last edit of the record that is not the watcher's own (`FollowPage.before`), so its writes are neither reported as a change nor hide a reminder; a `followup` link does not count as the record already handed over. Tests: `notion-followup.test.ts`, against a fake Notion that keeps the blocks of a page. |
| Points of a session | `points.ts` | Core, no module. **One store, one route, one field of the state, three kinds of point.** `todo` (no `kind` written): what a session puts off at the end of a message — it lived only in its text, and the judge files such a message under "nobody"; **read** by a small model. `note`: a caveat the session **declares** when it delivers, a known limit or cost the user must have seen before acting. `default`: a decision it took by itself because nobody answered, declared the same way. `Points` (on the board, `Dashboard.points`, kept in `sessions-dashboard-points.json`) holds each session's points, each with where it comes from (`from`: `model` or `session`) and its state (`open`; `done` or `dropped`; `seen` or `confirmed` for a declared one). **Reading.** The state loop calls `note` for an idle session with a terminal: once per transcript size, it reads the last assistant message (`lastMessageOf`, pure, 256 KB of tail, six reads per pass at most) and, when that message was not read yet (`pointsKey`), asks a small model in the background (`claudeAskAsync`, two at a time, `SD_POINTS_MODEL`, else the judge's) with the `todo` points already open, numbered (`pointsPrompt`, `todosOf`): the model never sees, numbers or closes a declared point. The answer (`parsePointsAnswer`, pure) gives the new points and the numbers the message says are done; `notAPoint` (pure) drops what the prompt excludes and the model lets through — a decision to take, an action hanging on someone's go-ahead or reply, which the judge and the waits already follow; `foldPoints` (pure) applies it. A point the message does not mention stays open. Only the main writable server calls the model (not with `--no-background`, nor with `SD_OPEN_POINTS=0`); any other server reads the file again every 15 s. **Declaring.** `sd caveat` (`sd.ts`) posts `/api/point` `{ op: add, id, kind, text, ticket }` (`declarePoint`, pure: the same text still open is not declared twice, twelve open declared points per session, the thirteenth refused); it works without the model. Nothing is guessed from a reply: a caveat that was not declared does not exist. **Acting.** `POST /api/point` `{ id, point, state }` (an action, relayed to a peer — `peerRelayed`) closes an open point; `closes` (pure) says which gesture each kind takes — `done` or `dropped` for a `todo`, `seen` or `dropped` for a `note`, plus `confirmed` for a `default` — and anything else answers 404. `by: session` marks a point its own session takes back (`sd caveat --drop`). **Carried by the session itself** (`points`, from `viewPoints`, pure: the open ones, and the declared ones seen or confirmed less than a week ago, with their `state`), so a peer's sessions bring theirs and no table is kept per session id. The automatic close leaves a session with a point still to handle open (`autoClosePlan`: the points without `state`), and a handoff moves the points to the fresh session (`#handoffFollow`, `move`). **Before the merge** there were two stores (`sessions-dashboard-open-points.json`, `sessions-dashboard-attention.json`): `migrateLegacy` (pure) reads them once, when the single file does not exist yet; they are left in place. Page side: `pointsOf` (the `todo` points) and `caveatsOf` (the declared ones) split `it.points`; `pointLine`, `pointPick` and `pointsPill` (pure, `points-page.test.ts`) give the pill of the line, of the tile and of the header — all the points to handle counted together, ⚠ instead of 📌 while a declared one is unseen — and what "Resume" writes into the reply box; `attentionRows` (pure, `attention-page.test.ts`) gives the declared points' lines; `pointsBlock` draws one list in the waits of the detail (declared points to read, points to resume, declared points already seen), every button also for a session of another machine (`sx`); a point is drawn by the same row there and on the "Points to handle" screen (`pointRowEl`, through `todoRowEl` and `caveatRowEl`: a dot for its nature — `pointTone`, pure: ready once what it waited for has arrived, waiting, or to resume —, the text with what it waits for under it, its age — `pointAge`, pure — and its gestures on the right, under the text when the block is narrow); the screen sorts by what can be handled now — tabs with their counts (`pointsTabs`: to handle now = to read + ready, to read, ready, not waiting, waiting, closed sessions, all), what a session shows under a tab and what its card keeps folded (`pointsShown`, `pointsMore`), a text filter (`pointsMatch`) and an order (by session, or flat by age or by what is awaited: `pointsFlat`), all pure and tested; the block of the detail says what it holds in its summary (`pointsMix`), reads ready points first (`pointsOrder`) and folds its waiting points when there are more than two; a gesture that closes a point can be undone — the bottom message offers "Undo" (`pointUndoOffer`), which posts `state: open` to `/api/point`: `Points.reopen` (`reopenPoint`, pure) reopens only a point the person closed, not one the model said done or the session removed; on the screen, `j`/`k` move a cursor (`pointsStep`, pure), `r` does the main gesture of the row, `f` done, `x` drop, `z` undo (`pointsKey`), and a card offers "All done" for the points to resume it shows (`pointSetMany`, undone in one go); the points of a session that say the same thing (same text up to case, punctuation and a final parenthesis — the small model sometimes notes one twice) make one row (`pointsMerge`, pure: the most advanced speaks for the group, `same` holds the ids of the others, and a gesture on the row closes them together), in the pill, the block and the screen alike; the same point noted with other words is brought together by the small model: on each beat of the main server `Points.dedupe` takes one session whose list of open points (two at least) has changed since it was last read (`dedupKey`, kept as `dkey`), asks which points are the same (`dedupPrompt`, `parseDedupAnswer`) and marks the repeats with `dup`, the id of the point they repeat (`foldDups`) — nothing is closed, so a wrong match loses nothing; `pointsMerge` groups by `dup` as well as by text, and a point the model says done closes its repeats (`foldPoints`); `waitCount` counts what is left to handle; "Ask a colleague" on a default choice calls `businessAskPoint` (`page/teams.js`, empty in `teams-off.js`), which fills the reply box through `businessAsk`. **Sessions closed since**: `others` gives the points still to handle of the sessions that are no longer open (the 60 touched last, with the title the transcript cache knows), carried by the state as `pointsClosed`, absent when there is none; the page's "Points to handle" screen (`?view=points`, `pointsBoard`, pure) lists them after the open sessions of this machine and of the others, with the same gestures. |
| Idle session cleanup | `idle-cleanup.ts` | An automation shipped with the server, run by a scheduled task (`Deploy.ps1` registers it only when `modules.automations` has an entry whose `cli` is this file — `cleanupDef`). Runs from the server's own copy, since it imports its pure functions. `cleanupPlan` (pure) says what is closed and why the rest stays; the closing itself is `/api/close-many`, rule `idle`, which checks the state again |
| Tasks without a terminal | `headless.ts`, `detached-run.ts`, `modules.ts` (`parseHeadless`, `headlessArgsRefusal`), `http.ts` (`HEADLESS_ROUTES`) | Module `headless`, off by default (`modules.headless`, protected, read at start). An instruction typed in the page runs with `claude -p` under a **kind**: the built-in `session` ("Like a session", `HEADLESS_SESSION`, first and chosen by default), the built-in `read` (`HEADLESS_READ`: `--restricted --tools Read,Grep,Glob --strict-mcp-config --permission-prompts none`, folder picked) or a declared one. **A task has the rights of a session opened from the page** (decision of 22/12/2026, which lifted the closed kinds): the options of `session` are computed at each start by `Tasks.argsOf` → `headlessSessionArgs` (pure, `modules.ts`) — the `claudeArgs` line of the machine (`TasksOpts.claudeArgs`, read hot; `splitArgs`), minus the options the server sets (`HEADLESS_OWN`; `--model` only when the request picks one) and those that skip permissions (`dropArgs`), plus `--permission-mode <sessionPermissionMode>` (`HeadlessModule.sessionMode`, `auto`; one of `HEADLESS_MODES`, never the skipping one) unless the line sets a permission option; `HEADLESS_SESSION.args` only holds that mode, so anything that launches or resumes a task must go through `argsOf`, not `kind.args`. A declared kind without `--permission-mode` or `--permission-prompts` gets the same mode when the setting is read (`withPermissionMode` in `parseHeadless`); one that sets its own, or restricts itself (`--restricted`, `--tools`, `--strict-mcp-config`), keeps its `args` as written. `headlessArgsRefusal` (pure, applied when the setting is read) only refuses `args` that skip permissions, repeat an option the server sets, or give `--permission-mode` no value; the reason goes to `HeadlessModule.refused`, to `moduleWarnings` (the page's ignored settings) and to `check-config`. `kindTools` (pure) reads from the `args` what the form shows next to `can`: "like a session opened from the page" and the mode for `args` that restrict nothing, tools and servers otherwise; the view never carries `args` nor `claudeArgs`. **A task is a folder** `<root>/<session id>/` (the id is set here with `--session-id`): `task.json` written BEFORE the spawn and at each change (`readTask`, pure — a kind removed from the setting stops nothing), the service files of `detached-run.ts`, `stderr.txt`, `report.md`. `taskPrompt` (pure): a fixed first line (`taskHead`, which `launchKind` in `tagger.ts` turns into the origin tag `demande`), the frame of the kind, the instruction, the closing rules. `taskArgs` (pure) adds `--json-schema` with `TASK_SCHEMA`; `readEnd` (pure) reads the end: `structured_output`, else the last line `TASK <state> \| <summary>`, else `unread` — never `failed` without an error; links through `safeLinks` (http and https only). **What a task hands back**: `report` goes whole to `report.md` (the list never carries it: the page reads it through `file`, 5 MiB at most, under the 8 MiB a relayed answer may weigh); `draft`, an optional text to paste elsewhere (`MAX_DRAFT`), goes to `draft.txt` and nowhere else; a link is an address or `file`, a bare name (`fileName`: no path, no hidden file, an extension of `KEPT`) that `keptLinks` (pure) drops at the end unless the file is in the task's folder — `taskPrompt` names that folder (`dir`), and only the `args` of a kind decide whether the session can write there. **Cost**: the final answer gives it; an end without one (`stopped`, `timeout`, `interrupted`, unreadable output) asks `TasksOpts.cost`, wired in `http.ts` to `transcriptCost` (`session-totals.ts`: the last `cost-state` record, read from the tail of the transcript), and marks it `costFrom: 'transcript'`. Claude Code writes that record when a session ends, so a killed process usually has none: `costUsd` stays null and the page says "cost unknown". `taskState` (pure): `running`, `done`, `blocked`, `unread`, `failed`, `nostart`, `stopped`, `interrupted`, `timeout`, `resumed`. Class `Tasks`: `start` (no limit on simultaneous tasks; `peak` keeps the highest count), `stop` (answers at once: `owns` then `killTree`, the end is seen when the process is gone), `seen`, `resumable`/`resumed`, `file`, `view`, `answer` (below), `recover` (called at construction: follows what still lives, reports what ended from `.pass-out`, marks the rest `interrupted`), `sweep` (30 days; at start, then daily through `tick` from the main loop). **A kept pid is the task's only if the session file of that pid names it** (`pidGuard` over `Dashboard.sessionIdOfPid`): `alive` tolerates a missing file for a minute after the start, `owns` — needed to stop, at the timeout too — never does. **Answering a stuck task** (`Tasks.answer(id, text, by)`, synchronous: nothing waits for the turn): only for a task whose state is `blocked` with a `question`, not resumed in a terminal, on the server that holds the tasks, with fewer than `MAX_TURNS` (30) messages and a kind still declared and accepted — `#answerRefusal` gives the reason otherwise, to the route (409) and to the list (`answer: { can, why }` on each such task, which is what the page shows instead of a field). The same session is restarted by `#launch`, shared with `start`: `taskArgs(kind, id, model, true)` puts `--resume <id>` where `--session-id <id>` was (never both) and passes the `args` of the kind AGAIN, read at that moment — a resumed `claude -p` has the rights of the options of the command that resumes it, nothing is inherited from the first run; folder and model are those of the task. `answerPrompt` (pure): the answer, then the closing rules of `taskPrompt` (`taskRules`). The task keeps its id, folder and instruction; `turns` (`TaskTurn`: question, answer, times, `by` set by the server like `launchedBy`) accumulates, `turnAt` is the start of the running turn — the timeout of the kind, the grace minute of `pidGuard` and `recover` all count from `turnStart` — and `workedMs` the time worked in the turns before (the list's `seconds` never counts the wait). Before the spawn, `report.md` and `draft.txt` are renamed `report-<n>.md`, `draft-<n>.txt`; at the end `mergeLinks` (pure) keeps what earlier turns created or linked, and denials add up. **Cost of a resumed session**: `total_cost_usd` (and `modelUsage`) of a resumed `-p` session cover the whole session, so the figure replaces the previous one and is never added; it never goes below what was known, and a turn that ends with no readable cost keeps the earlier figure with `costFrom: 'turns'`. A second `blocked` notifies again. **Carrying on with a finished task**: the same `answer` method and route take a message for any task `canFollow` (pure) accepts — an end is written, it did start, it asks no question —; the list then says `follow: { can, why }` instead of `answer`, the prompt is `followPrompt`, the turn has an empty `question` and `after` (the summary the turn before ended on), the journal says `follow`. A task whose process vanished but whose end is not written yet is refused: `#finish` of the old turn would land on the new one. The list's window counts from `turnStart`, so an old task carried on comes back in it. One server holds the tasks: the main one, with write allowed, outside `--no-background` (`noRun` is the reason elsewhere: `new`, `stop`, `seen`, `resume`, `answer` answer 409 — `answer` says 404 first for an unknown task —, the list is still read from the folders, re-read at most every 5 s). Routes: `GET /api/headless[?hours=]` and `GET /api/headless/file?id=&name=` (reads, in `REMOTE_OK`), `POST /api/headless/new`, `/stop`, `/seen`, `/resume`, `/answer` `{ id, text }` (actions; `new`, `resume` and `answer` are in `NEW_SESSION_ROUTES`: each starts a process; `resume` goes through `Actions.reopen`). The origin of a start (`launchedBy`, pure: `peer`, `remote`, `page`, `local`) is set by the server from the request, never read in the body, and written with each start and end in the journal of actions (`sessions-dashboard-sent.jsonl`). An end that needs a look notifies with the kind `headless` (`events.ts`, `KINDS`). **Other machines**: every route of the module is relayed to a peer — the list as a single-segment read, `headless/file`, `headless/new`, `headless/stop`, `headless/seen`, `headless/resume`, `headless/answer` through `PEER_DEEP` (`peers.ts`, whose header says why the rule "an automation's orders stay on its machine" does not apply: a task is a session the owner starts, like `/api/new`). The machine that RECEIVES applies everything: its kinds (the request names a kind, never options), its folders, the restart guard (`rebootGate`), remote access (owner only, the peer's own origin on a write) and the origin `peer`. A peer's state says only that it has the module (`peerHost`: `host.headless`); kinds and tasks are read through `/api/peer/<machine>/headless`, never the `args`. `resume` opens the terminal tab on the task's machine, as the relayed `/api/reopen` does. Tests: `headless.test.ts` (fake `claude`), `headless-http.test.ts`, `peers.test.ts` (relay of each route, fake peer), `security.test.ts`. |
| The ticket a point waits for | `point-tickets.ts` | What an open point depends on (`wait`) often names a ticket ("once ABC-1234 is done"). `awaitedTicket` (pure) takes the first one the `tickets` module recognises there; `PointTickets` (`Dashboard.pointTickets`, kept in `sessions-dashboard-point-tickets.json`: last readings, and what was announced) reads those tickets with `modules.tickets.lookup`, run without a shell, one after the other, 25 a pass at most, in a detached pass every 10 minutes (`maybeRun`, called by the main writable server's loop with `Points.awaiting()`, never awaited; a ticket never read starts a pass at once, one a minute at most). `readTicket` (pure) keeps `status` and `title`; a failed read keeps the previous reading. **"Finished" is the machine's word**: `modules.tickets.done` lists the status labels that mean it (`isDone`, pure, no case), read hot; without it nothing is ever finished. `Points.awaitOf`, set by the board, joins `awaits` (`awaitView`, pure: `ref`, `status`, `done`, `at`) to each open point of the state, in `points` and in `pointsClosed`. `alerts`, called by `Watch` on the main server, returns once per "session, point, ticket" the points whose ticket is finished — also across a restart — and `Watch.notify` sends them as kind `point` (in `KINDS`: the `events` module knows it), whose toast opens the screen (`toastLaunch`). Page side: `pointAwait` (pure) writes the reference and its status on the point's line, in the detail's block and on the screen, and `pointsBoard` counts the ready ones (`ready`) and moves their session up. No route, and nothing is written to the ticket tool. **A pull request instead of a ticket** (`point-prs.ts`, nothing is read there): `awaitedPr` (pure) finds the pull request a `wait` names — its address, a number after the word ("PR #42"), or a bare "#43" only when it follows one in an enumeration ("PR #42 and #43"; `LINK` says what may stand between two of them) — alone it too often names something else; `awaitedPrUrl` places a number in the session's repository (`Dashboard.prRepoOf`: the one of its own pull request, else `Worktrees.slugOf` of its work folder through `Dashboard.repoSlug`; unknown: no awaited pull request). `Dashboard.awaitedPrs` adds those addresses to the ones `Watch` refreshes with `gh` every 5 minutes (`refreshPrs`, GitHub only), and `prAwaitView` (pure) gives the same `awaits` from `Dashboard.prState` — `done` when merged **after the point was noted** (`prStatus` compares `mergedAt`, which `refreshPrs` now keeps, with the point's `since`: merged earlier, or merge date not read yet, is shown and never `done`; `prRefreshDue`, pure, asks once more for an awaited pull request already merged whose date is missing), a ticket named in the same wait coming first. `prAlerts` (pure) lists the merged ones with their key and `PointTickets.once` announces each once, with the memory of the tickets. **A release instead of a merge** (`point-prod.ts`, pure, nothing is read there): when the wait speaks of production or of a deployment (`speaksOfProd`), `prodPrUrl` takes the pull request it names — else the session's own when the wait speaks of a release as an event (`speaksOfRelease`: "after the deployment", "once it is in prod" — not "run the script again in prod", where "prod" only says where something else happens), unless the wait carries a bare "#n" that follows no pull request (`looseNumber`): it then aims at something precise that is not counted, and nothing is followed rather than the wrong pull request. `Deployments.stageOf` (through `Dashboard.prodOf`, set by `http.ts`) says where that pull request stands in the last reading: `pending`, `rolling`, `deployed` with the time the server saw it arrive, `absent` (in neither list; `sure` false when a component's state is unknown), or null for another repository than the reading's, a reading in error, or the module off. `prodStatus` puts it in words and decides `done`: arrived after the point was noted; or absent, merged after the point and before a sure reading — it reached production without the server seeing it. Arrived or merged before the point: shown with "is it the right PR?", never `done`. Production not followed: the merge state, said as such, never `done`. In `Points.awaitOf` the order is ticket, release, merge, so "release of PR #42" is not ready at the merge; `prodAlerts` feeds the same `PointTickets.once` with keys of its own. **Several pull requests for one point**: `awaitedPrList` and `awaitedPrUrls` (pure) take every pull request the wait names, in order, without duplicates, `MAX_PRS` at most — `prodPrUrls` likewise, falling back on the session's own; `joinAwaits` (pure) keeps the single view as it was and, for several, adds `parts` (each with `ref`, `status`, `done`) under a summary that is `done` when all are. The alert key then carries all the addresses, so the point is announced once, when the last one gets there. Page side, `pointAwaitParts` (pure) writes one mark per part |
| Standalone programs | `tagger.ts`, `teams-watcher.ts` | Also run as scheduled tasks (`node server/src/tagger.ts`), outside the server process |
| Teams on several machines | `teams-watcher.ts` ("plusieurs postes"), `teams-http.ts` (`graph`), `peers.ts` | Setting `modules.teams.hub`: the machine that reads Teams for this one. Every machine keeps, judges and delivers **its own** waits; the network only carries reads, so a lost answer never loses nor repeats a delivery. On a machine with a hub, `runPass` reads Graph through `hubReader` → its own server → `POST /api/peer/<hub>/teams-graph` → the hub's server, which runs the installed watcher (`graph`, outside the request queue: it waits for Microsoft); `graphKind` is the closed list of admitted reads, `serveGraph` gives each result or error in its place. The pass first loads the messages of every waiting chat in one call. What the sessions of other machines wrote is a `Share` (`shareWaits`, `GET /api/teams-share`: ids sent, Teams waits without reply text, threads to mark read), kept as `_peer-<machine>.json` (`foreignShares`, `foreignWaits`): the hub pulls it from each peer at the start of a pass (`pullShares`) and returns everyone's with its reads. It joins `sessionSent`, the waits of a chat (quotes, shared replies), the chats incoming requests leave alone, and the conversations view. `judge` answers `hold` for an unknown message of the owner younger than `HOLD_MS` (`HOLD_AWAY_MS` when a known machine is away): nothing is delivered, reminded or closed on it. `_hub.json` keeps the hub's last read and its error, carried by the summary (`hub`) and shown on the waiting session. A thread handed to a session of another machine is a link with `machine`, kept by the hub (`linkConversation` refuses a machine whose share names no `hub`); the hub returns these links and their threads with its reads, the machine copies them (`syncHubLinks`, its own delivery state kept while the link is the same one, `at`), delivers (`runLinks` with `far`) and reports in its share (`links`), which the hub merges (`mergeLinkReports`); a single delivery stays in the copy until the hub has dropped the link. Page side, `teamsBoard` and `teamsApi` read and drive the hub's conversations view through the relay, `chatMachines` and `linkMachine` (pure) say which sessions can be handed a thread and under which machine name. `teams-hub.test.ts`, `conversations-page.test.ts` |
| The pictures and attachments of a message | `teams-watcher.ts` ("pièces jointes": `attTarget`, `teamsAttachments`, `mailAttachments`, `serveAttachment`, `saveAttachments`), `teams-http.ts` (`attachment`) | Setting `modules.teams.files` for attached files only. A session is handed the names of what a message carries; `node teams-watcher.ts attachment --chat <chatId> --message <id>…` (or `--mail <id>…`) writes the content into a folder of the temporary directory (`attDir`, one per session and message) and prints the paths. Read today: the pictures pasted into a Teams message (`hostedContents`, with the token that reads the thread — a chat, or a channel conversation by its key) and the attachments of an email (`mailScope`). A file attached to a Teams message lives in OneDrive or SharePoint: read only with `modules.teams.files` (protected, off by default; `fileScope`, `Files.Read.All`, asked at `login`), listed with a `skip` reason otherwise. `filePaths` (pure) turns its web address into Graph addresses, tried in turn on a refusal from Graph: the sharing token (`sharePath`), then the file by its path in the sender's OneDrive, the team's drive or the site; the answer names the one that served and the ones refused before it (`fileVia`, `AttFile.via`), printed by the command. `attTarget` (pure) is the only gate on what enters a Graph address, and the address of a picture is rebuilt from the message asked for (`pastedIds` keeps the id only): what is downloaded is what the message read by the watcher points to, never an address from the caller. One request is the list of a message or one item of it (`n`), so `serveAttachment` reads the message each time. On a machine with a `hub`, `POST /api/peer/<hub>/teams-attachment` → the hub's `/api/teams-attachment`, served outside the request queue like `teams-graph`, which runs the installed watcher (`attachment --stdin`): one file per answer, in base64, at most `ATT_RELAY_MAX` (the answer of a machine is capped at 8 MiB); read on the spot, `ATT_MAX`. The texts handed to a session name the command for the messages that carry something (`attHint`; `Reply.images`, `ConvMsg.att`). The card of such a text in the conversation reads that command back (`relayPieces`, app.js, pure) and shows what is written (`relayPiecesBox`, teams.js): `GET /api/teams-pieces?session=&ids=` lists the folder of each message (`listPieces`, in the queue, relayed to the machine of the session), `POST /api/teams-pieces-read` runs `attachment … --session <id>` for the button (outside the queue, like `teams-attachment`). The folder of a session's pieces is one of its file roots (`/api/file`). |
| A thread per session | `teams-watcher.ts` (a system event — a rename — as a chat's last item hides the message written just before it: `runConversations` reads the thread again once per event (`sysFor`) and takes the last real message from it, and `lastSaidAt` (pure) keeps events out of the three days of silence; "fil dédié": `roomAsk`, `openRoom`, `roomByHub`), `teams-http.ts` (`room`) | Setting `modules.teams.rooms`, off by default. In a shared one-to-one chat only a quoted reply names its session (`judge`); a session therefore opens a chat of its own before asking: `node teams-watcher.ts room <person>… --title "…"` creates a named **group** chat (the only kind that carries a name; two members are enough) through Graph in the user's name (`roomScope`, `Chat.Create`, asked at `login` when on) and prints its id. Nothing is sent: the session then posts with its usual tool, and the wait is recorded by the hook as in any chat — with a single session in the chat, `judge` has no other wait to share a reply with. `_rooms.json` keeps session + people → chat (`roomKey`), so the same ask returns the same chat, and `moveSession` carries it to the session that takes over. `roomAsk` (pure) is the only gate on what enters the Graph address: a directory id or a sign-in address. On a machine with a `hub`, the chat is created by the hub (`POST /api/peer/<hub>/teams-room` → the hub's `/api/teams-room`, served outside the request queue like `teams-graph`, which runs the installed watcher with `room --stdin`) and kept on the machine of the session; the hub keeps its own record, so an ask sent twice creates one chat. **One-to-one first**: unless `rooms.always`, `openRoom` receives the waits this machine knows (its own and those of the machines reading through it) and, for a single person, asks Graph for the one-to-one chat (`directBody`: Graph returns the existing one) and gives it back when `directBusy` says no OTHER session holds it — a live wait there, a link to another session, or the chat given to another session less than `ROOM_HOLD_MS` ago (kept in `_rooms.json` with `direct`). A `direct` record is re-judged at every ask and replaced by a group chat the day the one-to-one is taken; a group record is final. Through a hub, the hub judges, then the asking machine checks its own waits and asks again with `group` if they say taken. A one-to-one chat is not followed. The account matters: `login` refuses another account than the one in `_me.json` without `--switch` (`loginRefusal`), and `openRoom` ignores what another account left (`roomMine`: a one-to-one chat id holds both ids, a group chat record keeps its `owner`) — under another account the pass reads none of the sessions' chats, and a chat given by `room` is not one the sessions can write in. A group chat given because the one-to-one was taken keeps that chat's id (`from`, in the answer and in `_rooms.json` of the session's machine); `record` then treats the session's first message in the group chat as a move: its wait still `open` in `from` is superseded (reminder chain carried, no `since`: the replies of one chat are not read in another), while a `replied` wait stays, its reply being still owed. **Reuse** (`rooms.reuse`): the machine where the session lives lists the group chats its closed sessions left with the same people (`reusableRooms`: not in `/api/state`, no live wait) and sends them with the ask (`reuse`, ids checked by `roomAsk`); the machine that reads Teams takes one over in `openRoom` only if it is a group chat in its own `_rooms.json` for these people, with no live wait and a last message older than `ROOM_QUIET_MS` (one Graph read), renames it (`PATCH /chats/<id>`, `readScope`), moves the record to the new session (`saveRoom` drops the former owner) and the follow link with it (`followRoom` with `take`). Any doubt — time unknown, rename refused — creates a new chat. **Rename** (`room … --rename`): the session's machine sends the id of its own group chat (`rename`); `openRoom` on the machine that reads Teams renames it when it is a group chat of its record for these people, with the same `rename` call (so only with `rooms.reuse`), and an error is returned rather than a chat created. **Add** (`room <people> --add <person>`): the ask names the thread the session has (`members`) and who joins it (`add`, checked by `roomAsk`; `roomFull`, pure, is the ask once done). In `openRoom`, a group chat of the record takes each person in (`opts.add`: `POST /chats/<id>/members` with `roomAddBody`, whole history visible, `readScope` — given only with `rooms.reuse` or `markRead`) and its record moves to the key of everyone; a one-to-one chat or no record gives a new group chat with everyone, `from` the one-to-one chat; an ask sent again finds the record of everyone and adds nobody. The answer to such an ask always carries `added`, so a hub from before the option, which would return the thread untouched, is told apart (`roomByHub`). **Emoji** (`rooms.icon`): the machine of the session picks one (`roomIcon`, pure, from the closed list `ROOM_ICONS`: the one a group chat of the session already carries in its record, else the first no chat of another session carries, from a rank drawn from the session id) and sends it with the ask (`icon`, checked against the list by `roomAsk`). Wherever `openRoom` writes a name — creation, takeover, rename — it tries `roomTitles` in order through `withTitle`: the title with the emoji, then the plain one when Graph answers 400, and the record keeps the title that was taken. **In the page**: `TeamsWaits.summary` (`teams-waits.ts`) adds the threads of each session to the summary it publishes (`rooms`: `roomsBySession`, pure, read from `_rooms.json` — so a thread shows as soon as `room` wrote it, without waiting for a pass — plus, each chat once per session under its strongest tie: the one-to-one chat `room` gave it (`kind: direct`), the threads it follows in `_links.json` (`linked`), the Teams chats of its waits (`wait`), named from `_conversations.json`; only group chats carry the emoji and can be renamed. `roomHead` puts the most recent one in the session's header, `roomsBlock` lists them all in its sheet; `peerHost` keeps those of a peer's sessions). `page/teams.js` draws the emoji after the session's name (`roomChip`, a link to the chat in Teams: `roomUrl`, pure) and the "Teams thread" block of its sheet (`roomsBlock`), whose picker posts `/api/teams-room-icon` (an action, also through a peer): `TeamsHttp` checks the emoji against `ROOM_ICONS` — the page holds a copy of the list, a test keeps both equal — and runs the installed watcher in the background, one run per session at a time (`room-icon <session> <emoji>` → `setRoomIcon`: one ask with `rename` per group chat of the session, title kept through `plainTitle`, by the same path as `--rename`, here or through the hub); a refusal comes back as a notification. **Hidden once the session is closed** (`rooms.hide`): at the end of `runPass`, on the machine where the session lives, `runRoomHide` reads the open sessions (`/api/state`; unreachable: nothing) and applies `roomsToHide` (pure) to `_rooms.json`: a group chat whose session is open gets `seen` (written every `ROOM_SEEN_EVERY_MS` at most); one whose session was seen here and has been gone for `ROOM_GONE_MS`, with no live wait in the chat and not hidden since, is hidden for the user (`POST /chats/<id>/hideForUser`, `readScope`, the token's tenant) and gets `hidden`. A record never `seen` is never hidden: that is how a hub leaves alone the chats it keeps for the sessions of other machines, and why turning the setting on hides nothing retroactively. A machine with a hub has the hub do it: `POST /api/peer/<hub>/teams-room` with `{ hide: [...] }` (or `{ show: [...] }`), told apart from a thread ask by `roomVisAsk` (pure) in `room --stdin`, which only touches group chats of its own record (`roomsOwned`). `room` on the session's machine shows again (`unhideForUser`) the chat it returns when its record says `hidden` — session reopened, or chat taken over. `saveRoom` keeps both marks for the same session and chat; `roomsBySession` carries `hidden` to the page. The chat is **followed** from its creation (`followRoom`): `room` writes the same link as `follow` on the machine that reads Teams (`linkConversation` with `unlisted`, since the conversations pass has not seen the new chat yet; the asking machine's name travels with the ask, so the hub holds the link for it), only when `conversations` is on there, and the answer says so (`followed`). `runLinks` leaves the chat alone while a wait is open in it and starts after the replies that wait delivered, so nothing is handed twice. |
| Followed channels | `teams-watcher.ts` ("canaux suivis": `runChannels`; `normChannels`, `threadRef`, `chanThreadFrom`, `channelRows`, `channelSeenTargets`, pure) | Setting `modules.teams.channels` (`enabled`, `list` of `{ team, channel, level }`, `everyMinutes`, `days`), off by default, only with `conversations` and never on a machine with a `hub`. A channel is a list of **conversations** (a post and its replies) and Graph keeps no read state for it: the unit everywhere is the conversation, under the key `canal:<team>:<channel>:<post>` — `threadRef` is the only place that reads such a key, and a chat keeps its id. In `runPass`, after `runConversations`, with a token of its own (`channelScope`: `Team.ReadBasic.All`, `Channel.ReadBasic.All`, `ChannelMessage.Read.All`, asked at `login` when the setting is on; a refusal is an error of the pass, chats go on): one read per due channel (`channelMessagesPath`: the 20 conversations last active, replies expanded), kept in `_channels.json` (`channels`: names, level, `since` of the first read, last read and its error; `threads`: the post then the latest replies as `ConvMsg`, plus `wide`, the messages that name the whole channel or team). A channel's error stays its own and its known conversations are kept; a channel taken out of the list leaves the state. `channelRows` turns the conversations into `ConvRow` lines (`type: channel`, `place`): "to look at" by level (`all`: any colleague's message since the pointer; `mine`: a mention, a `wide` message, or a message after the user's first one in that conversation), "your turn" when a colleague addresses the user since their last message. `conversationsView`, `conversationThread`, the counts of the summary and `markConversationSeen` (a conversation, a channel's key, `canal:*`, and `*` for everything) take them in; pointers live in `_conv-seen.json` with the chats'. Command `channels` lists the user's teams and channels with their ids. Page (`page/teams.js`): `chatTabs` gives the two tabs of the view ("Chats", "Channels") and what is left to handle in each, `channelGroup` then `channelSections` the "Channels" tab, one section per channel, and `chatMatches` the filter (all pure, with `channelOf`, `conversations-page.test.ts`) — `chatGroups` keeps a channel conversation only when it is the user's turn —, up-to-date conversations folded; a channel key is refused by `sendChatReply`, which only knows chats. **Reply from the page** (`channels.reply`, off by default, in `PROTECTED`: a reply in a channel is public): the same route and command as a chat (`/api/teams-reply` → `send`), which hands a channel key to `sendChannelReply` — a conversation the pass has read and nothing else, posted under its post (`channelRepliesPath`), never a new post, with a token of its own scope (`channelSendScope`: `ChannelMessage.Send`, asked at `login` when the setting is on) and never on a machine with a `hub`. The message sent is added to the conversation in `_channels.json` and the conversation is marked seen, without waiting for the pass. The pass writes `reply` in the state, which the view gives the page as `channelReply`: that is what offers the button. **A channel that opens sessions** (`channels.open`: `{ team, channel, cwd, model }`, and `channels.openMax`, both in `PROTECTED` — they run a program): in `runChannels`, a post nobody knew, by a colleague (`rootUid`), newer than the channel's last successful read (`okAt`), is marked `auto: new` on its conversation; it is then decided once, after the state is written (`ChannelOpenDeps`): author found among the channel's members (`channelMembersPath`, a token of its own scope `channelOpenScope`: `ChannelMember.Read.All`, asked at `login` when `open` is not empty) with an address in `inbound.domains`, else `skipped`; cap reached (`opens` in the state: the instants of the last 24 hours per channel), `capped` — the conversation then concerns the user whatever the level and its line carries `auto: capped`; otherwise `linkConversation` with a session to open (`opened`), which `runLinks` opens in the same pass by the hand-over path. Members that cannot be read or no folder: the error is the pass's and the post waits as `new`. **A session that writes in a channel** (`CHANNEL_TOOLS`, named in `HOOK_MATCHER`): the `record` hook reads the conversation from the tool call (`channelPostFromHook`: the post replied to, or the new post's own id) and hands it over to the session from now on (`followChannelPost` → `linkConversation` with `fromNow`, which for a channel also takes a conversation the pass has not read yet, as long as its channel is followed; through `followByHub` on a machine with a `hub`). It is a hand-over, not a wait: no reminder, no digest, and a conversation already handed to another session stays with it. The session reads the outcome in the tool's result (`channelFollowNote`). **Choosing the channels from the page**: the route `/api/config/channels` (in `CONFIG_ROUTES`, so the owner's page only, and in `REMOTE_OK` for its read) gives the list of the setting (`channelEntries`) and the user's teams and channels as the watcher wrote them (`_channel-list.json`: `channelCatalog`, by the command `channels --save`, started detached by `TeamsHttp.listChannels` on `op: refresh`); `op: set` and `op: remove` go to `editChannelList` (`config-edit.ts`), which rewrites `modules.teams.channels.list` alone (`withChannelList`), one channel at a time, 15 at most, through the same checks and backup as the configuration editor — a protected setting never moves. Page: `channelChoices` (pure, `conversations-page.test.ts`), shown only on the machine that reads Teams. **Handed over like a chat**: `linkConversation` takes the key of a conversation the pass has read (never a whole channel), and `_links.json`, `moveSession`, `sessionChats` and the reports between machines carry it unchanged. `channelChats` gives the conversations the shape of a chat (name: channel then subject; the thread is always the one of the last message) for `runLinks` — and for `serveGraph`, which hands them to the machine that holds the session. First delivery without a picked message: `channelFirstBurst` (the post, even an application's, and its last eleven replies); then `linkBurst` as for a chat. The texts are `channelLinkPrompt` and `channelLinkFollowUp`: where the conversation is (team, channel, post), that a reply there is public and goes under the post, and never the mandate rule — nothing is sent alone to a channel. Nothing is marked read (Graph keeps no read state for a channel) and nobody is listed to mention. In `channelRows`, a link makes the conversation concern the user whatever the level, and what a colleague writes there is the session's (`ball: session`). Not in the list of a session's threads (`roomsBySession` only knows chats). `teams-channels.test.ts` |
| A reply sent according to the evidence | `teams-watcher.ts` (`replySend`, `flushReplies`, `holdReply`, `loadReplies`; `replyThreshold`, `replyRoute`, `replyFoot`, pure), `teams-http.ts` | `inbound.replyMin`, `inbound.replyDelayMs` (protected). The session opened for an incoming request hands its reply to `reply send` with a level (`constate`, `lu`, `deduit`) and the evidence; `replyThreshold` gives the lowest level this colleague gets without reading (`lu` when listed in `replyTo`, `replyMin` otherwise, `jamais` for `replyExcept`), `replyRoute` what happens (sent now, delayed, draft). Kept in `_reply-queue.json` (pending, and sent, held or failed for 48 h), carried per session as `replies` in the summary. The pass sends what is due (`flushReplies`); `POST /api/teams-reply-queue` `{ id, action }` (an action) holds one or makes it due, then runs `reply flush`. Only the chat whose inbound entry names the session is accepted; with a hub everything stays a draft. Page (`app.js`, core): `teamsRepliesOf`, `replyLine` (pure), `replyQueueAct`. |
| A message that leaves after a delay | `teams-watcher.ts` (`outSend`; `delayedTo`, pure; same queue and `flushReplies` as the replies, items of `kind: "out"`, whose sending records the session's wait as the hook would) | `modules.teams.outbound` (protected). Command `say send`. A draft unless the session already wrote in the chat and every other member is listed. |
| A mandate on a ticket | `teams-watcher.ts` (`setMandate`, `mandateOf`, `mandateViews`, `mandateCommand`; `mandateTerms`, pure), `teams-http.ts` | No setting. A second kind is given to a session itself, for the one that names no ticket (`setOwnMandate`, `ownMandateOf`, `ownMandateViews`; `ownMandateTerms`, pure): same route with `{ sessionId, on }`, kept in `_session-mandates.json` by session id, its gestures journalled under `session:<id>` (`OWN_MANDATE_ACTS`: merge, deploy, stop), carried as `ownMandates` in the summary; it covers only the merge of the pull request of the session's branch. Page: `ownMandateOf`, `ownMandateRow`, `setOwnMandate`, `ownMandateWake` (pure), and `mandateTag(tickets, own)`. The rest of this row is the ticket mandate. The user says in advance, for one ticket, that a business validation there is their go. `POST /api/teams-mandate` `{ hd, on }` (an action; the reference is checked against `export.ticketPattern` like a decision's ticket) is the only way to set or withdraw one: `mandateCommand` gives a session `status` and `act` and nothing that grants. Kept in `_mandates.json` under a key without case or accents (`mandateKey`, the page has the same function), in force for `MANDATE_KEEP_MS`; every gesture — set, withdrawn, and what a session did under it (`MANDATE_ACTS`, `stop` when it hands back) — is appended to `_mandate-acts.jsonl`, and `act` is refused without a mandate in force. Per ticket, not per session: nothing to move at a handoff. `writeSummary` carries the mandates in force with their last gestures since they were set (`mandates`, absent when there is none; kept by `peerHost` for reading). Page side (`app.js`, core): `mandateTickets` (pure) lists the tickets of a session — those its questions name, its own ticket, those it already served —, `mandateHead` (pure) words the header of the validations block, `mandateRows` draws the lines, the button (never for a session of another machine) and the journal (`mandateActLine`, pure). What the session is told: `mandatedIn` gives the tickets under mandate among the open questions of a thread, and the delivered reply then carries `mandateNote` (`injectionText`, `ticketInjectionText`, `mailInjectionText`) — the reply stays data, the note only says to record first; `validationCommand` ends a `record` on such a ticket with `mandateOutcome` (pure): `mandateTerms` after an approval, the instruction to hand back after a refusal, a request to clarify or a question whose answers diverge. The "New session" form offers it for the first ticket its first message names (`newMandateTicket`, pure; `newMandateHint` keeps the box in step with the message and unticks it when the ticket changes), posted by `launchNew` after a launch that succeeded, on this machine only. The mandates log reads that journal back on demand: `mandatePeriods` (pure) turns it into one period per mandate given — in force, withdrawn or ended by age —, each with the gestures written under it and the current decisions sessions recorded on its ticket (`mandateDecisions` unfolds only the validation journals that cite one of those tickets; a decision recorded before the mandate goes to the next one of the same ticket, marked `before`); `mandateJournal` serves it at `GET /api/teams-mandates` (a read, allowed remotely, never in the summary), and the page draws it in a dialog opened from the `⋯` menu (`teams.js`: `openMandates`; `mandateLogCounts`, `mandateLogLines`, `mandateLogState`, `mandateDecisionLine`, pure). The mandate is a statement to the session; it locks nothing. |
| A reaction as a signal | `teams-watcher.ts` (`reactionSignals`, `reactionText`, `thumbValidates`, all pure) | No setting. `reactionsSeen` reads who reacted to the message of a wait ("seen by"). In `runPass`, a wait with no reply whose reactions hold a 👍 or a ❤️ (`REACTION_SIGNALS`, skin tone and presentation selector ignored) from a person the question was asked to (`openFor`; none declared: from anyone else) gets `reactionText` delivered to its session by the same `deliver` as a reply — once per person (`reactTold` on the wait), before any reminder, which waits for the next pass. The wait stays `open`: the session closes it (`act dismiss`) if it judges the reaction answers its question. Declared business question: when the question's message carries "a 👍 counts as approval" (`thumbValidates`, on the message body Graph returns), the reaction is saved as evidence (`saveEvidence`, id `<message>-r<n>`, text `reactionEvidence`) so that `validation record --channel teams --message <id> --quote "…"` passes `buildValEvent`'s checks; without the sentence the text tells the session to ask for a written line. The sentence is written by the session, told to by `businessAsk` (`page/teams.js`) when every question is settled by a plain yes. |
| Reminders and the end of a wait | `teams-watcher.ts` (`nextStep`, `lastCall`, `askedReminder`, `reminderFoot`, `digestOverdue`, pure; `record`, `supersedeMail`, `applyAction`), `page/app.js` (`stallTiles`, `waitChoices`, pure) | Waking the session only sets `remindAskedAt` / `remindAsks`; `reminders` grows when the message leaves (`record` for a chat, `supersedeMail` for an email draft), recognised by its time or by its "relance n" footer. Nothing expires: `nextStep` ends on `stall`, the pass sets `stalledAt`, and the wait stays `open` and read. The page turns it into a tile of kind `stall`. `teamsHolding` ignores it, so it does not keep a session open. The status `expired` is only found in older files |
| Grouped digest | `teams-watcher.ts` (`planDigest`, `syncDigest`, `sendDigest`), `teams-waits.ts` (`teamsDigestsDue`) | Setting `modules.teams.digest`, off by default. A thread where at least `min` waits can be grouped (`digestable`: open, Teams chat, neither postponed nor reminded by hand) holds their reminders (`digestChat` in `runPass`); once one is due, the pass files a proposed digest in `_digests.json` (`open`, one per thread; `planDigest` is pure), one numbered point per wait, its line summed up by a small model (`claudeSummarizer`: `claude -p`, no tool, `SD_DIGEST_MODEL`; the excerpt when it fails, tried again for 30 minutes). The summary carries it (`digests`, and `digest` on each wait), the page draws it at the top of the 💬 view (`digestBox`; `digestForm`, pure, says what leaves) and the main server notifies it once. `POST /api/teams-digest` `{ chatId, action: send or dismiss, items, intro, outro }` (an action, 404 with the module off) runs the installed watcher (`digest send`, the request on standard input): `sendDigest` posts one message in the user's name, counts a reminder on each point kept (`reminders`, `lastRemindAt`, `digest` on the wait), postpones the unticked ones and moves the digest to `sent` (kept 30 days). A sent digest's message id counts as sent by a session (`digestMessageIds`), so `judge` does not read it as the user taking the thread over. "Remind now" on one wait keeps the reminder by its session. **Answers to a sent digest are split** before they are handed over (`routeDigestReplies`, in `runPass` ahead of the thread's waits): a colleague's messages written after the digest that quote no session's own message are taken as one block once the burst has settled, and filed under the digest as `routes` (per message id, decided once): by number when a line starts with a point's number (`splitByNumber`, pure; `replyLines` restores the numbers of a Teams ordered list), else by the small model (`claudeRouter`, `routePrompt`, `parseRoute`), else `all`. `digestKeeps` (pure) then filters the messages `judge` sees for each wait: a reply routed to points 1 and 3 reaches those two sessions only, the others are not woken and their point goes into the next digest. `digestNote` adds the session's point and its share of the answer to what is typed, in place of the "shared thread" warning. A wait a session replaced by writing again in the thread keeps its point (`record`) |
| Shared | `util.ts`, `i18n.ts`, `stall.ts`, `loop-watch.ts`, `slowfs.ts` | Helpers, server-side French/English, performance trace, reads that do not freeze the server. `stall.ts` sees a frozen event loop; `loop-watch.ts` sees the other failure, the state loop waiting on a promise while the rest of the server runs: `Server.loop` names each step before awaiting it, and past 15 s without a beat the trace says which one (`boucle d'état en attente depuis … : requête POST /api/…`), then when it resumed. `/api/ping` returns the step with its 503. **A read must not undo an action.** A value read in the background can come back after the user acted, with the state from before: a reading started before an action never replaces what the action wrote (`withoutDropped` in `cards.ts`, `hdForgot` in `launcher.ts`, `newerGit` in `gitpr.ts`, `keepNewerChats` in `teams-watcher.ts`, `heirOf` in `points.ts`). A file this process writes becomes the kept value of the read guard (`wrote` in `slowfs.ts`, called by `setContent`, `setContentAtomic` and `addContent`), so a store that reads, changes and writes back never reads its content from before its own write. After an action, `/api/state` waits for the next computed state, 2 s at most (`#stateOld` in `http.ts`), so the page that reads it at once does not see its action undone |

`server/scripts/`: `demo.ts` (demo profile), `check-config.ts`, `init-config.ts` (`npm run init-config`: puts
`config.json` in place, minimal or copied with `--from`), `vendor-monaco.mjs` (copies the Monaco editor's files into `page/vendor/monaco`), `use-environment.ts` (`npm run use-environment`: a session declares the test environment it uses, module `environments`), `install-hook.ts` (`npm run install-hook`: adds the "turn
done" `Stop` hook to `~/.claude/settings.json`), `build-driver.ts` (`npm run build:driver`: installs the
.NET SDK the driver targets with winget when it is missing, then builds), `doctor.ts` (`npm run doctor`: read-only review of what the server
depends on outside the repository — tools, config, server, driver, hook, skill, state folder, deployed copy and
scheduled tasks, what the modules name; its decisions are pure functions fed by `collect`, and they call the code
that does the work — `addHooks`, the skill's `FILES`, `parseArgs`, `parseDeployed` — rather than restating it:
**a new thing installed outside the repository gets its check there**), `guard.mjs` (CI guard), `focus-session.ps1`,
`restart-idle-sessions.ps1`. `server/watchdog/`: install, deploy and auto-update scripts (PowerShell), with their own
tests (`deploy-plan-tests.ps1`, `watchdog-tests.ps1`).

## The sessions' command (`server/src/sd.ts`, `skills/sessions-desk/`)

`sd` is a client of the HTTP API, run by a session to reach another one (list, read, send, wait, ask) or to start one (new). It adds no
route. The file imports nothing from the repository: `npm run install-skill` copies it as is, with `SKILL.md`, to
`~/.claude/skills/sessions-desk`. What it types starts with a mark and the sender's title (`wrap`); the server knows
the same mark (`FROM_SESSION_MARK` in `quiet.ts`) and does not mark the receiver's unread reply as seen for it
(`Actions.send`). The page knows it too (`sesMsg` in `page/app.js`, pure): in the conversation such a message is a
card of its own, headed by the sending session (a link to it when the page lists it), not "You". `ask` waits on `/api/state`: it first requires the session to have moved since the send (status,
or `statusSince`), so that a state from before the message cannot end the wait, then returns when it is idle — or
blocked, which it reports instead of answering. It never calls `/api/keys`. `wait` with several sessions (`waitMany`) reads `/api/state` once per pass for all of them and
returns once one is done, or all with `--all`; a session that is done stays so, and one no longer listed counts as done (`closed`). When no open session matches, the target is looked for among the closed
ones (`/api/closed`, `pickClosed`): `read` prints its last reply; `send` and `ask` name it and stop, unless `--reopen`
is given — they then post `/api/reopen` (the page's button), wait until the session is listed and has stayed idle for
8 s (`waitOpen`: it shows up before it has finished loading its conversation), and send. `new` posts `/api/new`
with a session id it chose, `parent` (its own session id, for `lineage.ts`; with `--report`, also `reportTo` — see `report-back.ts`; with `--plan`, the prompt is sent behind `/plan`, in front of the mark, as the form's "Start in plan mode" box does), a name (`--name`, else `taskName`: the start of the task — without one, Claude Code would title
the session from the mark, that is from the title of the session that started it) and a first message wrapped like any other (so `Actions.newSession` applies the form's
refusals, and the page shows the conversation as started by that session), then returns once that id is listed
(`waitListed`, 90 s); on a refusal it prints the folders of `/api/folders` when the one asked is not among them.

## Where a session's status comes from

**Request copies.** Since Claude Code 2.1.300 a transcript also holds a copy of each request sent to the API:
`api-request`, `api-request-blob` (one message, `"role":"assistant"` without `"type":"assistant"`) and
`api-request-shape` (system prompt and tools, about 100 KB each), a quarter of a long session's file. They repeat
what the transcript already says, so every reader skips them by their first bytes (`isRequestCopy`, `requestCopyAt`
in `util.ts`): `readTail`, the shared read (`ScheduleScan`, before its taps), the cited files, the consumption and
the search index. A new reader of transcripts does the same.

1. **Open sessions** are the files `~/.claude/sessions/<pid>.json` that Claude Code writes, kept only if a `claude`
   process with that pid is alive (driver op `procs`). The file gives `sessionId`, `cwd`, `status`
   (`busy`, `idle`, `shell`…), `statusUpdatedAt`, `waitingFor`.
2. **Metadata** (title, model, tokens, PR, last reply) is read from the transcript under `~/.claude/projects/`. The
   model is the one of the last answer, or the one a later `/model` chose (`model-switch.ts`). The same read keeps
   the permission mode (`permModeOf`: the last `permission-mode` line, which Claude Code writes at each turn) and the
   effort level of the last answer (`effortOf`), carried by a session of the state as `permMode` and `effort` when
   the transcript says them; the page draws them on the state line of the detail (`permTag`, `effortLabel`, pure —
   the default mode shows nothing, a mode the page does not know is shown as written).
   The conversation of a launcher run has no title in its transcript: reopened in a tab, it takes the title of its
   run (`Dashboard.runTitle`, set by the `launcher` module from the session ids its view has read).
3. **Stale "busy" fix** (`Dashboard.busyFix`): Claude Code sometimes leaves `busy` after a turn ended. If the Stop
   hook arrived after the last status change, or the status is older than 30 s, the server reads the screen; no
   `esc to interrupt` / spinner line on it ⇒ the session is shown idle. Before those 30 s the screen is still read
   every 3 s, but only for the spinner and the `/btw` frame: a calm screen that early fixes nothing. Each fix is logged in
   `~/.claude/state/sessions-dashboard-stale.jsonl`.
   The hooks (`hook-events.ts`, pure: `readHookEvent`; installed by `scripts/install-hook.ts`, `addHooks`) say more
   than the turn end: a main-session `Stop` carries `background_tasks` (documented; finished ones dropped, kept in
   `Dashboard.bgTasks`), an `Interrupt` (Claude Code 2.1.335+, not yet in the hooks reference: its values come from
   Claude Code's own description of the event) carries `source` (user, session, system), `reason` and `via`, kept in
   `Dashboard.interrupts`. A value outside those closed lists is null; a subagent's hook is ignored. A session of the
   state carries `bgTasks` and `interrupt` only while it rests and they belong to its last turn of the current
   process (`bgTasksNow`, `interruptionNow`); the page draws them in the detail (`bgTasksTag`, `interruptTag`, pure).
   In memory only: a restart forgets them.
4. **Spinner** (`screenSpin`) — the verb and token count of the turn, read from the same screen read.
5. **Done / unread** — idle, and the last turn that counts (`quiet.ts` skips turns with nothing new) is newer than
   the "seen" mark. A process that has just started (restart after an account switch, reopening, manual resume)
   writes `idle` at its start time, which is not the end of a turn: while it has not replied — the last reply of the
   transcript (`Meta.replyAt`, `lastReplyAt`) is older than its start — that reply is the turn end (`turnEndOf`, pure),
   so a session already seen does not come back as unread. `statusSince` is not changed. The mark can be taken
   back: `POST /api/ack?id=&unseen=1` (`Dashboard.setUnseen`) removes it, and the turn is unread again — the page's
   "Mark as unread" action (`actionsFor`, id `unread`, offered for an idle session already seen).
6. **Waits for the user?** — `asks-judge.ts` asks a small model (Haiku by default, `SD_ASK_MODEL`) whether the last
   message asks something of the user. Writable server only, at most 2 calls at a time, cached on disk; the page
   falls back to its own heuristic `asks()` until the verdict is there. When the answer is yes and the likely reply
   is obvious, the same call returns it (`askVerdict.reply`): the page shows it as a fallback suggestion (💭,
   `suggestionOf`) only when Claude Code shows none on screen — it generates none when its terminal is unfocused at
   the end of the turn. Before it comes the kept suggestion (`keptSuggestion`, `kept-suggestion.ts`): a local command
   (`/model`, `/recap`…) clears Claude Code's suggestion from the screen though the conversation did not move, so the
   server keeps the last one read, in memory, until the transcript holds a new turn (local commands are not turns) or
   a message is sent. Sent as typed text (`kept`); never typed when it was cut off. `suggestion` itself stays what
   the screen shows: automatic launches and the grouped panel ignore a kept one.
   **Suggestion history**: Claude Code does not write its suggestion in the transcript, so the server also keeps, per
   session, the one read on screen at the end of each turn (`SuggestionHistory`, `sessions-suggestions.json`, keyed by
   the turn's line uuid, 300 per session, 30 days) — failing that, the likely reply of the turn (💭, `guessed`), which
   Claude Code's own replaces, never the reverse. `/api/transcript` returns them as `sugs` (turn → `{ t, g? }`, `g` for a
   likely reply; an older peer sends the text alone) and gives
   each reply of Claude the uuid of its line (`id`); the full conversation draws the suggestion under that reply
   (`convSugLine`) with its fate (`convSugFates`, pure): followed when the next message is that text (its start when
   it was cut off), not followed when another one went, nothing while none did; a local command does not count.
   The fallback is sent as typed text (`guessed`), refused if the verdict changed meanwhile. A message whose last
   sentence is an offer ("Je peux … si tu veux") waits for the user whatever the model says (`endsWithOffer`, and
   `offers()` in the page, same rule). Reading is not answering: once seen, a session whose message carries a firm request
   (`asksFirm`, server and page, same rule: the verdict without `offer`, else the wording without a final offer) stays
   `ask`, with `owed` on the item (`owesYou`, pure, applied in `allItems` before the Teams, draft and scheduled groups);
   `askedAt` (the time of the last reply) dates the wait, since `statusSince` restarts with the process. Only an answer,
   "nothing to answer" or "later" takes it out. A mere offer lets it go idle:
   the page marks it (`owed` on the item, `owedIdle`, pure, `owed-page.test.ts`) — first in the "Idle" group with a
   "reply awaited" pill, counted in the group's title, and alone in the list under the `state:owed` filter
   (`stateHit`), where the firm ones show too. The pill's cross (`owedOffBtn`) says "nothing to
   answer" without sending anything: the page keeps the session's key with a fingerprint of that last message
   (`owedSig`, `owedOffSet`, pure) in the page memory (`cc.owedOff`, shared between devices), and the item carries
   `owedOff` instead of `owed` (`owedOffHas`) until the session writes another message; the detail then shows
   "nothing to answer", a link that puts the pill back. The verdict and the fallback suggestion ignore it; the automatic
   close reads it (`owed-off.ts`): a reply still awaited keeps the session open, a dismissed one does not.
   For a session of another machine the choice is also told to that machine (`owedOffTell` → `POST /api/owed-off`
   `{ id, sig, on }` through the relay, `owedOffMark`, pure): it is refused when the session has written since.
   **Blocked** — when the last reply of the transcript is an API error Claude Code wrote in the agent's place (an
   `assistant` line marked `isApiErrorMessage`; `apiErrorOf`, pure, `blocked.ts`), the session carries `apiError`
   (`rate_limit`, `authentication_failed`, `server_error`…), kept with the metadata (`meta-store.ts`). A context too
   long is told from the text of that line, which starts with "Prompt is too long": `prompt_too_long`, or
   `compaction_failed` when it goes on to say that automatic compaction gave up (Claude Code 2.1.336). The page
   shows an idle one as `blocked` (`blockedOf`, `blockedLabel`, pure, `blocked.test.ts`), in its own group, whatever
   the verdict says of that text; it leaves the group once it works again or a real reply follows.
7. **Dialogs and menus** — read from the screen by the driver (`read`, `suggestion`) and parsed in the page.
   The screen shortens a long question (lines cut with `…`, top of the dialog out of the window): `/api/screen`
   also returns `asked`, the unanswered `AskUserQuestion` read in the transcript (`parked.ts`), and the page shows
   its full text when its options are the ones on the screen (`dialogFull`). When several questions of the call
   share those options ("A / B / C" on every tab), the statement on the screen decides, then the options'
   descriptions; still undecided, the screen's own text is shown. `asked.continuesAt` is the earliest time Claude Code
   may close the question by itself (`askUserQuestionTimeout`): a key press restarts its delay and the focus of the
   terminal stops it, which the server does not see.
8. **Indicators** (`indicators.ts`, `/api/indicators?id=`) — not in the state: the page asks for them for the session
   open in the detail (every 5 s while it works, 30 s otherwise). Time worked is the sum of the `turn_duration` lines
   of the transcript (one per finished turn), counted from the byte already read. Subagents are the files
   `<transcript without .jsonl>/subagents/agent-<id>.jsonl` and their `.meta.json` (type, description, finished), read
   again only when they change; one whose end is not recorded also carries its last tool call (`doing`, `lastTool`,
   pure). In the conversation, a short message of Claude followed by more work in the same turn is drawn as a small line, or hidden (`convSteps`, pure). With tools hidden, the tool calls between two drawn messages fold into one line (`convToolsItem`; `toolsFold`, pure). While the session works, the tools of the last group of calls whose results are not all written are listed under the conversation (`convLiveDraw`; `convPending`, pure: the transcript does not say which of several parallel calls ended, so the whole group is shown with the number already done). Under the conversation, the page lists the subagents at work (`convAgentsDraw`; `agentsRunning`, pure: those
   still running, minus a foreground one once the session's turn is over), and reads the indicators every 5 s while
   one of them runs. The end of a subagent or of a background command reaches the conversation as a
   `<task-notification>` message (`o: 'task'`): `taskNote` (pure) reads its kind, status, answer and usage,
   `taskLine` the folded line, `taskDraw` the unfolded card. The same answer lists what the session produced: the files its tools (and its
   subagents' tools) wrote and the pull requests it created, read from the result Claude Code records for each tool
   (`toolUseResult`: `filePath` of a successful Write or Edit, `gitOperation.pr`). A file written by a shell command
   is not there: the transcript does not say so. It also lists the files Claude names between backticks in its
   messages (`scanCited`, same rule as `fileRef` in the page), kept only when they exist in the session's folders
   (`resolveFile`, the roots of `/api/files`) and were not written by the session. The absolute paths a session
   wrote or named (`IndicatorReader.known`) are served wherever they are — another worktree, an export left
   elsewhere; a request for an absolute path reads the transcript first (`knownNow`, only what was appended since
   the last read), so the link is there even when the page asks before it read the indicators; the refusals of `files.ts` (secrets, `.git`, network shares,
   20 MB) still apply. A relative name is still looked for in the session's folders only.
   The session's hooks (`session-hooks.ts`, `hooks` of the answer, absent when it ran none): Claude Code writes an
   `attachment` line per hook run (`hook_success`, with the command and its duration), per hook that failed without
   blocking (`hook_non_blocking_error`, and any other `hook_…error` type) and per hook interrupted
   (`hook_cancelled`). `scanHooks` folds them from the byte already read — count, total and longest time per event
   and command, the last errors — and `hooksView` keeps the costliest eight; a command loses the credentials and
   the query string of an address (`hookCommand`). The hooks of subagents, written in their own transcripts, are not
   counted. Page side, `hookRows` (pure) gives the lines of the unfolded block, errors first, then a total with its share
   of the time worked when several hooks ran.
   **The summary line is kept short** (`indicSummary`, pure): time worked, subagents, then only what needs a look —
   hooks that weigh (10 % of the time worked or more) or failed, refused tools, errors reported, instructions changed
   since they were loaded. The rest (hooks in detail, instruction files, compactions, cost) is in the unfolded block,
   which stays there with a plain title when the line has nothing to say (`indicDraw`).
   Language-server diagnostics (`session-diagnostics.ts`, `diagnostics` of the answer, absent without a report):
   Claude Code writes a `diagnostics` line when the language server reports errors or warnings in a file the session
   touches. `scanDiagnostics` keeps the last report of each file (counts, its first three messages, errors first;
   hints are left out). A fixed file is not reported again, so nothing ever says "clean": `diagnosticsView` (pure)
   marks `stale` a file the session or one of its subagents wrote after its report (the write times of the outputs
   scan), and counts only the others. Page side, `indicSummary` adds the errors still standing and `diagRows`
   (pure) one line per file, a stale one said "maybe fixed".
   Loaded instructions and where the session comes from (`session-context.ts`, `context` of the answer, absent when
   the transcript says neither): Claude Code writes the instruction files it loads — at start and after a compaction
   (`instructions`), and those it finds on entering a folder (`nested_memory`). `scanContext` keeps each file's path,
   kind and the time of its last loading, never its content (the path and kind stand before the content in the line,
   which is not decoded); a `derived-from` line names the session this one comes from and how, kept only when it is
   another session. `IndicatorReader` reads the date on disk of the files shown, at most every 30 s: `contextView`
   (pure) flags a file changed since it was loaded, or gone — a session working with an earlier version of its
   instructions. Page side, `indicSummary` adds the files changed since, `contextRows` (pure) the lines of the
   unfolded block; a session id written there becomes a link (`sesRefNodes`).
   Refused tools (`session-denials.ts`, `denials` of the answer, absent when nothing was refused): the result of a
   refused tool is a `user` line carrying `permissionDecision` with `decision: reject`. `denialOf` keeps the tool,
   where the refusal came from (`denialWhy`: a permission rule, the permission mode, a hook, the auto-mode classifier,
   a safety check, the person — `other` for what the file does not know, with the code as written) and the text given
   to the model, without the general instruction that follows it; all are counted, the last eight kept. Refusals met
   by a subagent are in its own transcript and are not counted. Page side, `indicSummary` adds the count and
   `denialRows` (pure) the lines of the unfolded block.
   Workflows (`session-workflows.ts`, `flows` of the answer, absent when the session started none; unrelated to the
   `workflows` module, which follows CI runs): a workflow of Claude Code is a script that runs subagents in phases, in
   the background. Per run `wf_<id>`, beside the transcript: `workflows/scripts/<name>-wf_<id>.js` at launch (its
   `meta` literal is read by pattern, never executed: `scriptMeta`), `subagents/workflows/wf_<id>/journal.jsonl`
   while it runs (a `started` line per agent with its label and phase, a `result` line per finished agent:
   `readJournal`) with the agents' transcripts next to it, and `workflows/wf_<id>.json` only at the end (status,
   duration, totals: `readFinal`). `flowRun` (pure) merges the three; `FlowReader` reads a file again only when it
   changed. `IndicatorReader` reads the agents of each run like any subagent and marks them `flow` (`run`, `phase`,
   `ended`); their `.meta.json` never says `finished`, so the end of an agent comes from the journal, on a copy of
   the cached run. `/api/transcript?agent=` finds such an agent in the folder of its run (`flowAgentFile`). Page
   side: `flowState`, `flowLine`, `flowPhases` (the columns) and `flowShare`, all pure; `flowEl` draws the block,
   `indicSummary` counts workflows apart from the session's own subagents, and `agentsRunning` keeps a workflow's
   agent between two turns. A run with no end file is running or was interrupted with its session: the page decides
   from its last write, as for a subagent.
   Compactions and cost (`session-totals.ts`, `compactions` and `cost` of the answer, each absent when the
   transcript has none): a `compact_boundary` line is a compaction (`compactionOf`: trigger, context size before
   and, when noted, after), counted, the last six kept; a `cost-state` line is the running total Claude Code writes
   now and then (`costOf`: cost at API price, time in the API and in tools, lines added and removed, the four
   costliest models) — only the last one counts, dated by the last timestamped line written before it since the line has no time
   (`startTime + totalDuration` would not do: the duration leaves out the time between a stop and a resume).
   It is not a live counter, and the page says so. Page side, `totalRows` (pure) gives the lines
   of the unfolded block; neither is on the summary line.
   Last, the session's summaries (`scanRecaps`): what Claude Code writes when it sums the session up in a sentence
   or two. Two shapes: an `away_summary` line when it does so by itself, as the user comes back after an absence, and
   the output of a local command (`local_command` line whose `commandRun` is `recap`) on `/recap`. The last 20, newest
   first; the hint Claude Code appends to its first ones ("turn off recaps in /config") is dropped.
9. **MCP servers** (`mcp.ts`) — replayed from the whole transcript, incrementally, during the same read as the
   scheduled tasks (`McpScan` taps `ScheduleScan`: one read per transcript; a transcript the loop stops reading for
   10 minutes is forgotten by both). Lines read: `deferred_tools_delta` (tools `mcp__<server>__<tool>` added and
   removed, plus the current lists of servers pending, needing sign-in and failed), `mcp_instructions_delta`,
   `credential_org` (the signed-in organization, at start and at each account switch) and `compact_boundary`, after
   which the next delta replaces the tool list and keeps the server lists (that re-announcement never carries them).
   A server's key is its name as in its tool names (for a claude.ai connector, repeated `_` collapsed and trimmed, as
   Claude Code does); a key containing `__` is matched against the server names already seen.
   A server whose tools were all removed is *lost*. Only a server connected earlier in the session that no longer is
   (lost, failed, needing sign-in again) is flagged (`alert`, and `mcpDown` in the state for the board): a plugin that
   fails at every start would otherwise flag every session. Not flagged either: a server disabled in the config
   (`/mcp disable`), and one removed on purpose (status *removed*, with `why`): tools in `removedByBlock`
   (`blocked`), a `retractedTools` cause `not_configured`, or declared nowhere any more once `.claude.json` was
   actually parsed (`config`; the `.mcp.json` of the folder and its parents and `managed-mcp.json` count as declared),
   or lost under another organization than the one it connected under (`account`: an account switch takes the old
   account's connectors and plugins away, often a few turns later).
   Groups come from `.claude.json` (user, and local under `projects[<root>]`, where `<root>` is the repository root —
   the main checkout's for a worktree — as Claude Code keys it, or the folder itself outside git; parsed once for
   this and the trusted folders, `ClaudeJson` in `trust.ts`, at most every 30 s for MCP) and the `.mcp.json` files
   (project), names only; the board and the detail use the same folder, the one the watch loop gave; error messages
   lose URL credentials and query strings. The detail gets the grouped list through `/api/indicators` (`mcp`), only
   for a session the watch loop already folded (an open one): the route never reads a transcript for it. It offers
   `/mcp reconnect all` for a lost or failed server, and, for one needing sign-in (a reconnect does not sign in), opens the machine's box (`openMcpHost`, `mcp-host.ts`) on the local
   page, or tells to run `/mcp` in the session elsewhere. Servers matching `ui.mcpHidden` (displayed name, case-insensitive, `*` wildcard)
   are dropped from both the list and `mcpDown`; the view only counts them (`hidden`). Claude Code writes these lines only at the start of a turn, and only when they
   change: the state is the one of the last turn start where it changed.
   **The browser a session drives** (`browser.ts`, `browser` on a session of the state) is read during that same
   read: `BrowserScan` is a subscriber like `StepsScan`. An assistant line calling a `mcp__claude-in-chrome__*` tool
   registers its `tool_use` id (and the `deviceId` asked of `select_browser`); the result line carrying that id
   tells the outcome. A result can weigh megabytes (a screenshot): only its first 4 KB are decoded, where the id
   and the start of the text always are; the browser list alone is parsed whole. States, as of the last call:
   `driving`, `choose` (several browsers connected, none selected), `absent`, `timeout`; the last three are
   `blocked` until a user prompt follows. The recognised texts are undocumented and kept in that one file: an
   unknown text counts as "a browser answered". Page side, `browserLine` and `browserTag` (pure,
   `browser.test.ts`) say it in the sheet and as a tag; `browserTag` also flags a session that drove a browser
   after the machine's Chrome cell (`probe-chrome.ts`, probe `chrome`) turned `off`. `signalsView` receives these
   sessions with the MCP ones and tells them in the Chrome cell, or in a cell of their own without the probe.
   **Where a browser is**: the state carries `pairedBrowser`, the browser this machine's Claude Code is paired with
   (`pairedOf`, from the shared `.claude.json` reader), and `peerHost` keeps a peer's (`readPaired`). Page side,
   `browserPlace` (pure) matches the browser a session drives — the `deviceId` it selected, else its machine's
   pairing — against the machines' pairings: its own, another machine's (red, through `browserTag`), two machines
   on one browser (`browserClash`, told by the Chrome cell), or unknown. `browserOptionNote` names the machine on a
   dialog option quoting a browser identifier. A pairing is not a location: nothing local gives the identifier of a
   machine's own Chrome.
10. **Steps** (`steps.ts`, `steps` on a session of the state) — when Claude wrote a numbered list ("1. … 2. …",
   "Lot 1 — …") and a prompt answers "start with 1", the text of item 2 is far behind by the time "continue with 2"
   comes. `StepsScan` is a second subscriber of the whole-transcript read (`McpScan` forwards each line and the
   forgetting of a transcript), because the list is often written megabytes before the end of the file. It keeps, per
   transcript, the last numbered list of a Claude message (`stepList`, pure: the last run of at least two consecutive
   numbers, outside code blocks and nested lists), the *engaged* list — the last one a typed prompt cited a number of
   (`stepRefs`, pure: "la 2", "option 2", "lots 2 et 3", "the second one", "2"; a number followed by a noun or a unit
   cites nothing) — and the numbers already launched, each with the time of its prompt. A reference goes to the last
   list written, or to the engaged one when it alone has the number, or when the text says to go on ("continue",
   "next") and that number is not launched yet. A split lot keeps its letter: a list may carry "Lot 2a", "Lot 2b"
   (`sub` on an item), and "lot 2a" then "lot 2b" cited on a list that only has a "2" show as two lines, each with
   the time of its prompt (`stepRefsOf`; `stepRefs` gives the numbers alone). Only the sentences that ask for
   something launch an entry: a question about one ("what about point 5?") launches nothing, unless it carries a verb
   that asks for it ("can you start lot 3?"). The engaged list is dropped after six prompts that cite nothing; having
   launched everything does not drop it, the last lot launched is still being worked on. `stepsView` gives the state the list the shown suggestion
   points to (Claude Code's, else the likely reply) with `cur` and `for` (the suggestion text it was computed for), or
   the engaged list; nothing otherwise, so a numbered list nobody cites shows nothing. Open sessions with a terminal
   only.
   This list is guessed from the conversation: it cannot follow a plan that lives in a file, or that changed in
   prose. **The task list** (`tasks.ts`, `tasks` on a session of the state) is the declared one, and the page shows
   it instead when a session keeps one: Claude Code's own task tools (`TaskCreate`, `TaskUpdate`; `TodoWrite` when
   that one is in service), read from the same whole-transcript read (`TasksScan`, a third subscriber). A call counts
   at its result only: the result gives a created task its identifier, a refused update changes nothing, and
   `deleted` removes the task. `tasksView` gives the tasks in creation order, each with its state (to do, in
   progress, completed) and the time of its last change; a completed list stays. Subagents' calls do not count.
   A task also carries its detail when the session wrote one, from the same calls: `desc` (the description, with its
   lines, capped, dropped when it only repeats the subject), `links` (four keys of the task's metadata and no other:
   `pr`, `ticket`, `doc`, `commit`; an update merges them, `null` removes one) and `after` (the tasks it waits
   for, from `addBlockedBy` and the other side's `addBlocks`; a deleted task is not waited for).
   Sessions-desk only reads: whether a session has these tools, and keeps the list in step with its plan, is a
   matter of Claude Code's settings and instructions on the machine (the task tools are off by default on some
   models; `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` turns them on).
11. **Why this status?** (`explain.ts`, `/api/explain?pid=`) — not in the state: asked by the page for the open
   session whose "Why this status?" block is unfolded (at most every 3 s while it stays open). `explainStatus` (pure) arranges
   what the server already holds: the session file, the last Stop hook, the last screen read `busyFix` made for that
   session (`screenChk`, which keeps whether the screen was readable and the line that showed the turn running,
   `busyProof`), the "seen" mark and `quiet`, and the judge's verdict if it is there (`AskJudge.peek`, which never
   calls the model). It reads no screen and no transcript, and uses the thresholds of `busyFix` (exported by
   `explain.ts`): what was not observed is returned as absent, never guessed. The page adds what only it computes
   — its `asks()` heuristic and the dialog it reads on the screen — and turns the whole into lines (`whyLines`, pure).

12. **Waiting on someone else, or a draft to send** (module `teams`, page only) — a session at rest (done, idle or
   closed) with an open wait is listed under "Waiting on Teams" (`teamsHeld`, pure), its state shown as `teams`. A
   prepared email that is still a draft (`pendingSend` on the wait) is not a wait: nobody received anything. Such a
   session is listed under "Drafts to send" instead (`draftOwed`, pure; state `draft`, which wins when it has both),
   and its line reads "draft to send" (`teamsWaitLine`). The reminder times of the summary follow the machine's
   calendar: the watcher's pass writes it into `_summary.json` (`calendar`) and the writes that do not read the
   configuration — the page's buttons, the hook — keep it (`keptCalendar`).
   **A reply that leaves by itself** (module `teams`, page only) — a session done-to-review whose last turn handed a
   reply to the watcher (`reply send` / `say send`, `replies` of the summary) has nothing left to review: sending was
   the expected act. While a reply waits for its time it is listed under "Leaving by themselves" (state `leaving`,
   the reply can still be held); once everything left, it is `idle`. Only replies handed over since the last prompt
   count; a held or refused reply, an open wait or a colleague's reply keep the session where it is
   (`replyHandled`, pure). The "Send the proposed reply" button of an inbound request disappears once a reply to
   that chat is pending or sent (`inboundAnswered`, pure): it would post it a second time.
   **Will resume by itself** (core, page only) — an open session at rest (done or idle) that carries `scheduled`
   entries of the state (a wake-up, a scheduled task, a background subagent still working, or a workflow still running: `AgentScan` gives one `agent` entry marked `flow` per run that has no end file and was written by the current process in the last 30 minutes, so every guard that holds a session for a background subagent holds it for a workflow) is listed under "Will
   resume by themselves" (`schedHeld`, pure), its state shown as `sched`. Not when its last message still awaits a
   reply (`owed`): it stays first in "Idle". A Teams wait or a draft wins over it.
   **From a dialog to a wait**: under the card of the questions set aside, `renderDialog` calls `businessAskBox`
   (`page/teams.js`, empty in `teams-off.js`), which writes into the reply box the instruction `businessAsk` (pure,
   `business-ask-page.test.ts`) builds from the ticked questions, the person named and the session's AI-DLC work
   (`it.aidlc`): ask on Teams, declare each question, end the turn, then record the reply, report it in the stage's
   questionnaire and resume. The page sends nothing and adds no route: the session writes, and the wait opens the
   usual way. The dialog still open carries the same form (`businessAskLive`, when the dialog is the transcript's
   question, or a question with a preview, and `asideKeys` finds "Chat about this": a numbered option, or the line
   under the last option of a preview, reached with the arrows): its button picks that line, keeps the
   instruction (`baskPending`, two minutes) and drops it into the reply box when the card of the same call shows.
   The recipient comes from a list (`baskPeople`): the people the session's ticket concerns — `people` of the
   read contract, which the tagger writes in the session's tag file and `sessionPeople` (`state.ts`) puts on the
   session as `it.people` — the requester first, then the requester and assignee tags; a free field otherwise.
   While questions declared by a session under AI-DLC are still expected (`validations[…].expected`, `aidlcBiz`),
   `aidlcTag(a, biz)` adds "waits for a colleague" to its tag (level `biz`) and the plan block says how many.

All of this relies on undocumented Claude Code behaviour (file layout, transcript format, screen text). When a
Claude Code update breaks the list, look here first.

**A message is not always a `user` line.** A message queued while the session works and taken in the middle of the
turn is written as an `attachment` line of type `queued_command` (its text or blocks in `prompt`, who wrote it in
`origin.kind`), never as a `user` line. Anything that reads what the person wrote must read both: `absorbedOf`
(`queued.ts`) returns it, and `transcript.ts`, `search.ts`, `steps.ts` and `parked.ts` use it (`tagger.ts`, a
standalone file, has its own copy of the test). The ends of background tasks delivered the same way are shown in the
conversation only.

## Where a launcher request's state comes from

Only with the `launcher` module on. **sessions-desk does not own this state machine**: the launcher, an outside
program, moves a request from stage to stage and writes the result to its own files. The server reads them, the page
displays. An order given from the page is a command typed to the launcher, which runs its own guards.

**The launcher runs on one machine.** On another machine of the same owner, `modules.launcher` is `{ "host":
"<machine>" }` and nothing below runs there: `cfg.modules.launcher` stays null (no `Launcher`, no alert, no standing
order, every `/api/launcher*` route answers 404) and `cfg.modules.launcherHost` holds the name (`parseModules`; `root`
set: the launcher is local and `host` is ignored; `moduleWarnings` says when that machine is neither in `peers` nor
discoverable). The state then carries `modules.launcher: true` and `launcherHost`, and `page/launcher.js` is served
(`page-modules.ts`): the page reads and commands that machine's launcher through the relay (`PEER_DEEP`, "Remote" in
the module table). The chaining modes (`/api/launcher/mode`) are changed on the launcher's machine only.

Page side (`page/launcher.js`): `launcherHost(d)` (pure) reads the name from the state and
`launcherApi(path)` gives the path to call — the local one, or the relay (`sx`), as `teamsApi` does for the Teams hub.
**Every call to the launcher goes through `launcherApi`**, the mode route excepted (`launcher-host-page.test.ts` pins
it). When the launcher is elsewhere: the sessions it is matched with are that machine's (`sessionsOn`, `hostOf` for
its handoffs; `sessionRequest` takes the machine as its fourth argument), a run item carries `machine`, so what the
page reads of it through a session route is relayed too, a session opened from a request (takeover, scoping,
delegated action) is started there (`openNew(…, host)`), the chaining buttons are not offered, and the 🤖 version cell
reads that machine's `launcherVersion`. A failed read keeps the last view, and `launcherFarNote` (pure) says where
the launcher runs and whether it answers. A headless session is never listed for another machine (`peerSessions`),
so a running run shows from the launcher's own view only.

**A request is a ticket.** Its id is numeric (the launcher's protocol); how it is written — in a title, a notification,
the name of its runs folder — comes from the `tickets` module (`ticketRef`; `refOf` and `citedIds` in the page). No
reference format is written in the launcher's code, server or page; the page warns when the launcher is on without
the `tickets` module (`moduleWarnings`). Page tests load a fictional module (`test/page-tickets.ts`).

What is read, per request (`Launcher.view` in `launcher.ts`):

| Source | Fields | Gives |
|---|---|---|
| `stages.json` → `sent[<request>]` (a JSON string) | `stage`, `waitingOn`, `detail`, `prNumber`, `prUrl`, `since`, `deliverRefusedKind`, `prHead`, `conclusion`, `fixKinds`, `fixFlags`, `flagsOff`, `flagsOn`, `ask`, `sameAs` | The request's stage, and the line of `waiting` when the launcher waits for something. `flagsOff` / `flagsOn` (optional, read at `in-production` only) name the feature flags of the delivery that are off or on in production: with a flag off the code is deployed but the feature is not active, so the banner reads "in production, inactive" (band look `dark`), the stage tag says "flag off" and the request is not "done"; with flags on, the banner names them; without these fields nothing is said about flags. `conclusion` (`fix`, `manual`, `none`; optional) says what a posted diagnosis concludes: with `none` the request reads "nothing to fix, to close" and offers "Close the request" (the launcher's `abandon --no-fix`) ahead of the go-ahead; with `manual`, "manual action needed"; without it, a go-ahead is awaited as before. `fixKinds` are the words behind it, shown in the banner. `waitingOn: recap` means nobody is awaited any more (subject dropped, or request handled in the ticket tool outside the launcher): the view then carries no "yours" (`todo`), whatever the stage, the last run of a dead development no longer colours the line (not even with its own failed or dropped result), and where the launcher delivered nothing itself the band reads "handled outside the launcher" (`handled`) instead of "nothing in production". `ask` (`{ referent, subject, channel }`; optional) says the posted diagnosis put a question to a colleague: with `channel: card` the question is already on the request, so the view carries no "yours" and the detail reads "waiting for <referent>"; with `channel: teams` it is written but not sent, and "question to send" is what the request awaits. The go-ahead stays offered in both cases. `sameAs` (optional) lists the other requests the diagnosis recognised as the same failure: see "Requests of the same failure" below |
| `go/<action>-<request>.json` (`merge`, `review`, `recette-skip`, `recette`, `rework`, `resolve`) | `at` (else the file's date) | An order filed and not yet taken: the launcher's command files it, its next pass takes and deletes it, and only then writes the new stage. Until then the request reads, from the order, the stage the launcher will give it (`withDroppedOrders`, `dropped: <action>` on its `waiting` line, no orders offered): `delivering` for a delivery unless the stage is already a delivery one, `pr-review` for the others, only from a PR waiting for the user. Two orders for one request: the delivery wins. The launcher deletes the file when it takes the order but publishes its stages later in its pass: an order whose file is gone stays read (`heldOrders`, `taken` on the line) while the published stage is exactly the one from before, five minutes at most; an order given from the page is remembered even if no view saw its file (`Launcher.noteOrder`) |
| `state.json` → any object with a `runDir` | `outcome` / `sessionOutcome` / `status`, `verdict`, `detail` / `sessionDetail` / `reason`, `repair`, `status` (as `ended`), `minutes`, `costUsd`, `sessionId` | What the launcher recorded about each run |
| `runs/<reference>/<timestamp>[-<phase>]/` (the request's reference as `modules.tickets` writes it; without that module, the digits at the end of the folder name) | folder name, files, `transcript.jsonl` | The runs, their phase, what a running one is doing; the launch folder of a finished run (`cwd` of the first lines), checked at each view: `cwdGone` greys "Resume in a tab" once the folder is removed |
| `claude` processes (driver op `procs`) | command line, start time | Whether a run is running; a process whose command line cannot be read counts for a run the launcher records as `running` (`declaredRunning`) |

Each run also carries `stageDetail`, the `detail` of its request's stage: a stage with no published wait
(`dev-abandoned`) has no line in `waiting`, and the launcher's reason for dropping the development would otherwise
show nowhere. The detail's head reads it through `launcherSaid` (`page/launcher.js`).

A run's own reason is its `detail` (`runSaid`, `server/src/launcher.ts`): the launcher's `detail`, else the last
line of the run's session (`sessionDetail`, without the capital-letter marker that opens it), else its `reason`. A
development its own session gave up records only `sessionDetail`. The timeline shows that reason under the row of
every finished run that is not a success, and under a run whose checks failed afterwards, the repair that was
abandoned (`repair`: outcome, what triggered it, what it concluded), through `runWhy` (`page/launcher.js`). A run
whose session finished but whose record the launcher then closed as abandoned or failed (`ended`, the record's
`status`) still reads "done": the same line says nothing was delivered, and why. A run that gave up reads
"abandoned", not "failed": it stopped with a reason, it did not break.

Beside the requests, the launcher may publish `versions.json`: its own version (a number and a commit) and the
version of each component it follows in production, each with the number of commits of the main branch it does not
carry yet (`pending`, `null` when unknown) and the date of the oldest one. `readVersions` (`launcher-versions.ts`)
bounds it and converts its times to milliseconds; `versionsView` (`page/app.js`) draws two tiles and turns one orange
when a commit has been pending for more than 30 minutes. Without the file, the tiles are not shown.

**Follow-up questions to a finished diagnosis.** A run folder named `<stamp>-question` is not a run of the request:
it is a question asked to a finished diagnosis, which the launcher answers on a copy of that run's conversation,
without a terminal. The view lists those folders apart (`asks`, built by `askOf` from the folder's `question.json`),
so they never count as the request's latest run, in its timeline or in its cost. The request's detail shows them
under "Questions about the diagnosis", right below the orders (`fillAsk`, `page/launcher.js`; `askTarget`, `askRows` and `askLine` are pure),
with the answer. The field itself is folded behind one line, "Ask the diagnosis a question"; it stays open for the
request once opened (`askOpen`), while a question is being typed (`askDraft`) or after a send. Each question shows
its answer (`answer.md`, read through `/api/launcher/file`). Asking is `POST /api/launcher/ask`, an action that
only types the launcher's `question` command (`askArgs`), relayed to the launcher's machine like an order. The field
is offered only when the launcher publishes `"abilities": ["question"]` in `versions.json`: an older launcher does
not know the command. A question its folder still calls running, with no process, after 15 minutes reads as lost.
An answered question carries an "Add to the request" button, offered when the launcher publishes `question-note`:
the same route, with `note` (the question's folder) instead of a question, types the launcher's `question-note`
command, which posts the question and its answer as an internal note, once (`noted` in the view). The proposed
go-ahead instruction (`abandon-suggest.ts`, kind `go`) also reads the answers given after the diagnosis report
(`answersSince`: the last three, bounded); the word to the requester does not.

The launcher's own version also goes into the state (`launcherVersion`, `LauncherVersion` in `launcher-versions.ts`,
re-read only when the file changes) for the 🤖 cell of the signals line (`versionCells`, pure, `page/app.js`):
number, commits pending, and since when that version runs — `launcher.deployedAt` when the launcher publishes it,
else the time of the reading in which this server saw the version change (`seenStep`, kept in the state folder;
"at least" for a version already there at the first reading).

**One table decides what is shown** — `STAGE_SPEC` in `launcher-view.ts`. `requestView` resolves once the stage that
counts and the state of the run (`running`; `unsettled`: recorded as running by the launcher, no process, no result
published yet; `settled`), and everything else follows. Each run of `/api/launcher` carries the result in `view`:

| Field | Meaning |
|---|---|
| `stage`, `known` | The stage as the launcher writes it; `known: false` for a stage this version has no line for |
| `run`, `held` | The state of the run; `held`: nothing to control from its detail (running, or unsettled for less than an hour) |
| `orders` | The orders offered in the control block |
| `abandon` | "Drop the subject" is offered |
| `todo` | What the request expects from the user (the "your turn" pill), question cards aside |
| `look` | The colour of the row |
| `band` | The delivery band: its colour and which case it states. `merged-outside` (with `pr`): a pull request linked to the request in the ticket tool (`prs` of the ticket) is merged while the launcher delivered nothing itself — `outside-prs.ts` reads the ticket and asks `gh`, in the background, for the requests whose band reads nothing shipped. A diagnosis posted AFTER that merge (`since` of the stage later than `mergedAt`: the requester reopened a delivered request and the launcher put it back to `diagnosis-held`) is not closed by it: the stage speaks again, with its to-do. Under it, the page adds what only it knows: question cards still waiting while the band says a pull request is open, shipping or shipped (`look` `onway` or `prod`) mean the development decided in their place — `openAtDelivery` (pure, `page-delivering.test.ts`) says so in the detail and on the mosaic tile; the cards asked after a delivery (`flag`) and the go-ahead do not count |
| `ball` | Who has the ball: `user` (the view carries a `todo`), `launcher` (run running or unsettled, order filed, or a stage where the launcher names itself as awaited), `other`, `done` (in production, or closed), `none` |
| `closed` | The request is closed: `dropped` (the user dropped the subject or closed it without a fix: `abandoned` of the request in `state.json`, known before the stage file says so), `handled` (`waitingOn: recap` where the launcher delivered nothing itself, or a linked pull request merged outside it), or `null` (open, or delivered) |

**A closed request is decided once, in the view.** `orders`, `abandon`, `todo`, `standing` and `ball` all follow
`closed`: a dropped subject offers nothing at all; a request handled outside the launcher offers neither a go-ahead
nor "drop the subject", only "resume in a session" (where the stage has it) and the verdict of a diagnosis. The
launcher forgets "handled" when the request is reopened, and the orders come back. The page reads `closed` through
one function (`closedOf`); the list `abandoned` of `/api/launcher` is only there for the note and the date of the
drop. The control block is redrawn when `closed`, a recorded drop or a refused drop changes, not only when the stage
or the orders do.

The view is the **request's**: an older run picked in the run strip gets the same orders and the same band as the
latest one. Only `look` differs: "waits for the user" colours the latest run only.

**Requests of the same failure.** A diagnosis may recognise the failure of another request. The launcher then
publishes `sameAs` with the stage: a list whose entries are a request number (same failure) or
`{ hd, kind }` with `kind` `same` or `related`. `same` is symmetric and transitive: a link published by one request
makes a group every member reads (`sameGroups`, `launcher-view.ts`), twelve requests at most. `related` is a plain
link, for a request the failure covers only in part: shown both ways, never part of the group. Each run's `view`
carries `same`: the other members with a state (`sameState`) and the related requests.

| State | Meaning | A go-ahead given on another member |
|---|---|---|
| `open` | Nothing under way: diagnosis posted or failed, dead development, closed pull request | closes it |
| `engaged` | A run is running, a development is queued or running, or a pull request is open | leaves it, to settle there |
| `shipped` | Delivery requested, running or done | leaves it |
| `closed` | Dropped, handled outside the launcher, or a linked pull request merged | nothing to do |
| `unknown` | No stage this version knows | not promised |

**The launcher closes, the page announces.** The go-ahead typed from the page is the same `go <request>`: closing the
`open` members, with a word to each requester naming the request that carries the fix, is the launcher's part of the
`go` command, so that a go-ahead given from a card or a terminal does the same. The page writes it on the button
(`sameGoLabel`) and in the go-ahead form (`sameCascade`) before the click, and shows each member's state in the
control block (`renderSame`), with the last refused closing of a member still open. "Not the same failure" types
`unlink <request>`: the launcher takes the request out of its group. A launcher that publishes no `sameAs` shows
none of this.

**Unknown stage**: shown as written, no order, no "drop the subject", a neutral band; the server logs it once.

**Whole requests.** `/api/launcher?requests=1` (what the page's list reads, `hours=24`) returns every run of each
request it keeps, older than the window included, and keeps the requests that wait for the user (`waitingOn: actor`,
stage entered less than `WAIT_KEEP_MS` ago, 7 days) even when their last run left the window. Without the parameter
(the runs list of the 🤖 screen) the answer holds the runs of the window only. Each form has its own 15 s cache entry.
For a minute after an accepted order or card answer (`Launcher.expectChange`) an entry is kept 2 s only: the launcher
writes what follows (the `go` run, the new stage) a few seconds after its command has answered. Meanwhile the page
holds a go-ahead it just gave (`goHeld`): no "your turn", no go-ahead button, until a new run of the request shows.

**Chaining settings.** The launcher has four settings that decide what runs by itself between two stages (`triage`,
`devMode`, `recetteMode`, `reworkMode` of its `state.json`, returned as such by the view). The 🤖 screen draws the
stages of a request from them (`chainOf`, pure: for each stage, by itself, under conditions, waits for the user, or
off) and can change one: `POST /api/launcher/mode` `{ key, value }` types the launcher's own command (`dev relu`,
`recette on`…) from a closed list (`LAUNCHER_MODES`, `modeArgs`). The route is an action and is in `REMOTE_NEVER`: it
changes what ships without the user, for every request. Merging without a review (`dev merge`) is shown when it is
the current value but cannot be chosen from the page.

**Standing delivery order, per request.** The one place where sessions-desk acts on the launcher by itself. The user
sets "ship it unattended once reviewed ✅" on one request (`POST /api/launcher/standing` `{ hd, on }`, an action like
an order; kept in `sessions-dashboard-launcher-standing.json`). The main server's loop (`Launcher.standingTick`, after
the alerts in `watch.tick`, every 20 s at most) asks `standingStep` (`launcher-view.ts`, pure) what to do for each
armed order: **fire** only when the request waits for the user on a pull request, no delivery was ever refused, no run
is running, and — since the last run that changed the code (`dev`, `reprise`, `conflit`) — the latest review run has
verdict `ok` and so has the latest testing run when there is one; otherwise **wait** (with the reason, shown in the
page) or **drop** the order (delivery refused, another pull request, dead development, already shipped, closed, older
than 14 days). It reads the runs' structured verdicts, not the launcher's free-text detail. Firing types the same
`merge` command as the page's button; the launcher keeps all its own guards. The order is written `firing` before the
command runs and never retried: one command per order, one per pass, even across a server restart. The result is
notified, journaled in `given` with `auto: true`, and shown in the request's detail. The view offers the order
(`view.standing`) only while a fix can still reach a pull request to approve.

**What the user gave.** Every order the launcher accepted and every card answered from the page is appended to
`sessions-dashboard-launcher-given.jsonl` (`Launcher.noteGiven`, bounded by `givenEntry`); the view returns the last
7 days as `given`. Orders given elsewhere (the ticket's card, the code host) are not in it: the page reads them from
the `go`, `merge` and `abandon` runs (`givenRows`).

**What stays in the page**: every label, in both languages (`STAGE_FR`, `ORDER_FR`, the words of the band); the
question cards and the go-ahead filters that depend on them or on what was just clicked (`goHeldFor`); the open form;
the "delivery running for N min" note, which the page dates itself; "taken over in a session" (`carried`), which
replaces a "your turn" with no order to give the launcher (manual action, next step to decide) once the conversation
of one of the request's runs is reopened in a tab, or once a fresh session took the subject over (`takeoverSession`,
pure: an open session that carries one of the `fonction` tags the prefilled takeover forms set, `TAKEN_FN`, and cites
the request) — only the page knows the open sessions. The page does not test a stage name to decide
what to show — `server/test/launcher-stage-literals.test.ts` counts the stage names written outside the table and
lists the few exceptions with their reason. The launcher's alerts (`launcher.ts`) still read the stage on their own.

## The HTTP server (`http.ts`)

- **Two paths.** The *front* answers at once from snapshots: the page files, `/api/ping`, `/api/state` and
  `/api/closed` (recomputed every second / 15 s), `/api/screen`, `/api/explain`, `/api/review`, `/api/review/file`, `/api/review/places`, `/api/pr-feedback`, `/api/transcript`, `/api/indicators`, `/api/sessions-table` (`session-table.ts`: every session in a table, through Typesense), `/api/memories` and `/api/memory-file` (`memories.ts`: the memory files of the machine), `/api/find` (the index holds the text of the messages and, as lines of role `tool`, the commands run and the files written — `toolLines` in `search.ts`, pure; never a tool result; with the `search` module, asked to a Typesense server first — `search-remote.ts` — and to the local search when it fails; full-text search: asynchronous reads only, index kept in memory, no `stat` per file per query; tag filters alone list the sessions that carry them, from the tag files kept in memory and reviewed only when their folder changes; a word naming a ticket of a session (`hd` tag, whole or its number alone: `worksOn`) puts the sessions that worked on it first; an untitled session gets `autoTitle`, the role its `auto-…` worktree names and its tickets), `/api/image`, `/api/upload`,
  `/api/hook`, and the launcher's reads that run an external command (`/api/launcher/hd`, `/api/launcher/cards`,
  `/api/launcher/delivery-diff`: up to 20 to 60 s). **Everything else goes through a queue handled one request at a time**, between two state computations,
  never during one. A slow handler there delays every action: keep it short or detach it.
- **Route sets at the top of the file** decide access. When you add a route, decide for each set:
  - `ACTIONS` — writes; refused unless the server runs with write allowed (port 8765, `--primary` or `--allow-write`).
  - `REMOTE_OK` — read routes allowed through the tailnet relay. Anything not listed is refused remotely, except
    POSTs from the owner's own remote origin.
  - `REMOTE_NEVER` — never through the relay, even for the owner (stop, hook, worktree removal…).
  - `HEADLESS_REFUSED` — actions that make no sense on a `claude -p` run with no terminal.
  - `LAUNCHER_ROUTES`, `TEAMS_ROUTES`, `AUTOMATION_ROUTES`, `HEADLESS_ROUTES`, `DEPLOYMENT_ROUTES`, `TEAM_ROUTES`, `CONNECTION_ROUTES`, `PUSH_ROUTES` — 404 when the module is off.
  - `TEAM_OFFER` (`/api/team/offer`) and `TEAM_HISTORY` (`/api/team/history`) — in none of the sets: a colleague's
    server calls them, not a page. Their own access rule is `offerAccess` (`team.ts`); with the module off it falls under the owner rule like any unknown route.
  - `peerRelayed(method, op)` — what `/api/peer/<machine>/<op>` forwards to another machine of the owner. No list of
    its own: a read of `REMOTE_OK`, a write outside `REMOTE_NEVER`, minus `PEER_LOCAL` (state, push, upload, focus, a
    relay of a relay) and `CONFIG_ROUTES`; one path segment only, so team, account and configuration routes
    are never relayed. A new single-segment route is therefore relayed as soon as it is allowed remotely: put it in
    `REMOTE_NEVER` or `PEER_LOCAL` if it must not be. A route of two segments is relayed only when `PEER_DEEP`
    (`peers.ts`, checked by `peerRoute`) names it: today the launcher routes a page of another machine needs (never
    `launcher/mode`), the reads of another machine's automations and the session of a gesture one of their passes
    proposes, and the tasks without a terminal of another machine (`headless/file`, `/new`, `/stop`, `/seen`,
    `/resume`, `/answer`).
- Every action checks the `Origin`; `Sec-Fetch-Site: cross-site|same-site` is refused. `server/test/security.test.ts`
  covers the access matrix: extend it with the route.
- The page sends its language in `X-SD-Lang`; server messages use `T('fr', 'en')` from `i18n.ts`.

## The driver (`driver/`)

- Protocol: one JSON request per line on stdin `{"id":1,"op":"read","args":{"pid":1234}}`, one answer per line on
  stdout `{"id":1,"ok":true,"result":…}` or `{"id":1,"ok":false,"error":"…"}`, **in the order they finish**.
- Operations (`driver/src/Ops.cs`, typed in `DriverOps` of `driver.ts`): `ping`, `title`, `foregroundTitle`,
  `idleSeconds`, `read`, `suggestion`, `send`, `sendKeys`, `focus`, `wt`, `toast`, `procs`. `test.*` operations
  exist only when the driver runs in test mode.
- A process can attach to **one console at a time**: every console operation takes `ConScreen.Gate`. That is why the
  tests run one file at a time (`fileParallelism: false`).
- Each operation has a timeout in `DEFAULT_TIMEOUTS`. Past it the driver is considered frozen (a dead Windows
  session can freeze user32), killed, and restarted at the next request: the server never hangs on it.
- stdin closed ⇒ the driver exits. Adding an operation means: `Ops.cs`, `DriverOps`, a timeout, a test in
  `driver-protocol.test.ts` or `driver-console.test.ts`.
- `--fake-console` turns the driver into a **test console**: a fake session the tests type into and read from. It
  ends by itself after `--ttl` seconds, and as soon as the process named by `--parent` is gone: the demo names
  itself, so that it leaves no console behind however it is stopped. For the same reason the demo starts
  `scripts/demo-watch.ts`, detached: once the demo is gone it stops the demo's server and removes its folder.

### The tmux driver (macOS, Linux)

`TmuxDriver` (`driver-tmux.ts`) answers the same `call(op, args)` as `DriverClient`, in the server process: each
operation runs `tmux` or `ps` without a shell (`Exec`, replaced by a fake in `tmux-driver.test.ts`).

- **Which pane.** The pane of a session is the one whose terminal (`#{pane_tty}`) is the terminal of the `claude`
  process (`ps -o tty=`). No pane — a session started outside tmux, tmux not running — reads as an unreadable
  console: `read` and `suggestion` give `null`, `send` and `sendKeys` give 2, as for a closed console on Windows.
- **Same contract as `ConScreen`.** Same return codes, same "empty prompt" rule (cursor right after `❯`,
  `promptEmpty`), same suggestion reading (`suggestionOf`), same pauses between two writes, kept per pane. The
  cursor and the screen come from one `tmux` command, so that they describe the same instant. Writes to one pane are
  queued (`#locked`); reads are not.
- **Traps.** `tmux -u` always: started at logon, the server has no locale and tmux would print `_` for every
  non-ASCII character. `ps` runs with `LC_ALL=C` (its dates are parsed) and with one `-o` per column (BSD `ps`
  reads `-o pid=,ppid=` as one header). An argument that ends with `;` is a command separator for tmux:
  `literalArg` escapes it. A process is `claude` by its executable name or by the first word of its command line:
  the executable of a native install is a version file.
- **Opening a tab.** `Actions.posix` (`actions.ts`, from the platform) picks between the two ways: on Windows the
  `wt` operation and a PowerShell command, elsewhere the `tabs` operation (tmux driver only) and an `sh` script.
  `#posixTab` writes the script to a file under the state folder (`new-session-prompts/<id>.sh`, which deletes
  itself when it starts) and asks for a window that runs `<user's shell> -lic "sh <file>; exec <shell> -l"`: the
  login shell gives the user's `PATH` even when the server started with a bare one, and stays open afterwards, as
  `pwsh -NoExit` does. `tabs` passes the program and its arguments to `tmux new-window` as they are, with no shell
  in between; with no tmux server it creates a detached session named `sessions-desk`. A folder containing `;` is
  refused on Windows only. `wt` refuses on tmux.
- **Not done yet.** `toast`, `foregroundTitle` and `idleSeconds` answer without doing anything; `focus` selects the
  window and the pane in tmux but does not bring the terminal to the front.
- **Elsewhere outside Windows.** `dataDir` (`config.ts`) gives the data folder (`~/Library/Application Support`,
  or XDG); `%LOCALAPPDATA%` in the config file expands to it. `registerFocusProtocol` (registry) is skipped;
  `SIGTERM` stops the server cleanly. The launch folder of a conversation is read from its transcript whether the
  path is a Windows or a POSIX one (`CWD_RX`, `splitPathParent`). The scripts of `server/watchdog` and `server/scripts/*.ps1` have no
  counterpart yet.

## Ports and instances

| Port | Role |
|---|---|
| 8765 | Main server: write allowed, notifications, background tasks, state files without suffix |
| 8766 | Its relay for `tailscale serve` (always main port + 1) |
| 8767 | Default when `--port` is omitted: read-only, no notification, state files suffixed `-8767` |
| 8768 | Relay of 8767 |
| 8831–8834, then 8841, 8861… | Integration tests, `parity/harness.ts`: each run reserves the first free block of four (a lock file in TEMP), so runs from several worktrees can share a machine; `SD_PARITY_PORT` forces the base |
| 8851 | `npm run demo` |

Never start anything on 8765–8768 from a test or an experiment: those ports are a real machine's sessions.
The read-only 8767 role is a leftover of the migration from the historical server (see below) and stays useful as
a safe first look.

## Files written outside the repository

- `~/.claude/state/` — server state: `sessions-dashboard-seen.json`, `-favs.json`, `-hidden.json`, `-recent.json` (the last 1000 sessions viewed in the page, shared by every page of the machine; the state sends the first 30), `-page-memory.json` (short values the page finds again on another device: notifications read, last folder and model of the forms, requests set aside — `page-memory.ts`, `sharedSet` in the page), `-page-docs.json` (longer texts shared the same way — review comments being written, reply drafts, forgotten 90 days after their last write; the state carries their dates only and the page asks for a text whose date moved: `page-docs.ts`, `docPut` / `adoptDocs` in the page), `-notifs.jsonl`,
  `-status*.jsonl`, `-stale.jsonl`, `-deployments.json`, `-launcher-given.jsonl` (orders and card answers given from
  the page), `-launcher-standing.json` (standing delivery orders, per request), `-meta-cache.json` (what the server knows of each conversation, kept between two starts), `-pr-inherit.json` (pull request and worktree a session inherited at a handoff), `-account.json` (the signed-in account and when the server saw it change), `-relaunch-later.json` (sessions to restart at the end of their turn), `-snooze.json` (sessions put off until later), `-points.json` (the points of each session: left open, or declared by it), `-point-tickets.json` (the status of the tickets those points wait for, and what was announced), `sessions-new-drafts.json`, `sessions-lineage.json` (which session started which, `lineage.ts`), `sessions-delegations.json` (delegation mandates, `delegation.ts`), `sessions-ask-verdicts.json`,
  `sessions-dashboard-peers-last.json` (last successful reading of each other machine), `sessions-dashboard-team-out.json` with `team-out/` (transfers sent and their notes), `team-inbox/` (transfers received), and
  `session-tags/` (written by the tagger). Suffixed `-<port>` off 8765.
- `~/.claude/sessions-desk/config.json` — the machine's settings (read, watched, edited from the page with backups).
- `%TEMP%\sessions-desk-node-<port>.perf.log`, `%TEMP%\sessions-desk-node-watchdog.log` — performance and deploy logs.
- `%TEMP%\sessions-desk-node-<port>.alive.json` — vitality, rewritten every 5 s by the stall worker of `stall.ts` (a
  thread of its own, so it keeps writing while the event loop is frozen): pid, how long the loop has been frozen, and
  whether it is computing. Before stopping a server that does not answer `/api/ping`, the watchdog reads it
  (`Get-SpareReason`) and spares a server whose worker wrote less than 30 s ago for that pid, when its loop is frozen
  and *waiting* (disk, antivirus) or when its port is not open yet (still starting), for up to `-SlowGraceMinutes`
  (15) counted from the first time it spared it (`.spared`). A silent worker, another pid, a loop computing for more
  than 5 minutes, a server that answers 503 (loop alive, port open: its state is no longer computed) or one found
  during a deployment is stopped as before. Without this, a saturated disk made the watchdog stop a server that was
  still starting, and the next one started over on the same disk, again and again.
- `%LOCALAPPDATA%\sessions-desk\` — deployed copy `node-<port>` (previous one in `.previous`), usage probe folder,
  auto-update decision.

## Settings (`config.json`)

- Loaded by `loadSettings` (`modules.ts`); a missing or malformed entry is ignored, never fatal. The file is checked
  against `config.schema.json` (`schema.ts`) and every mismatch is listed in the page (`configWarnings`): a key missing
  from the schema shows up as a warning on every machine that sets it.
- `config-schema.test.ts` checks the schema itself and that `server/config.example.json` passes it.
- Hot reload: `watchConfig` / `reloadConfig` in `config.ts`. Keys listed by `restartKeys` need a restart and the page
  says so; the rest applies within a second. Command-line options keep precedence.
- `PROTECTED` in `config-edit.ts`: keys that run a program or widen access. The page editor refuses to change them.
  A new key that runs a program or names a folder to launch in belongs there. The editor opens remotely for the owner
  (`/api/config` and `/config.schema.json` in `REMOTE_OK`, the Monaco files through `vendorFile`, the writes outside
  `REMOTE_NEVER`). `newSession.folders` has its own route, `/api/config/folders` (`editFolders`): one folder that
  exists on the machine added, or one removed, at a time; only the list is rewritten in the text (`withFolders`,
  `jsonValueSpan`, pure) and every other protected key is still compared.
- Also update `server/config.example.json` and the README table.
- **The configuration is a screen** (`?view=config[&tab=folders|claude]`, `openCfg` / `renderCfg` in `page/app.js`),
  three tabs: the file, the "New session" folders, the Claude Code settings. Its node (`#cfgpage`, written in
  `index.html`) is kept from one opening to the next and only put back into `<main>`, so leaving the screen loses
  neither the text being typed nor the editor; out of the screen it is no longer in the document, so its elements are
  read through `C()`, never `$()`. A text changed and not saved (`cfgDirty`) is not read again from the file when the
  screen reopens, and holds back the reload of a hot page swap (`typing`). Switching tabs replaces the history entry.
  A folder added or removed writes `sd.cfg.folders` in `localStorage`: a "New session" form open in another browser
  tab reads its list again (`storage` event).
- **The page editor is Monaco** (`cfgMount` in `page/app.js`), loaded at the first opening from `page/vendor/monaco`;
  the textarea it replaces stays the fallback. It gets the schema from `/config.schema.json` (`cfgSchemas`, pure), so
  a key added to the schema is completed and checked there with nothing else to do. Its files are served by
  `vendorFile` (`http.ts`): scripts and style sheets under `vs/` only, never through the relay, and outside `PAGE`
  — they are not in the fingerprint that makes open pages reload. The folder holds a subset of the npm package
  (core, JSON mode, two workers, French labels) computed by `server/scripts/vendor-monaco.mjs`: to move to another
  version, run it on the unpacked package and commit the result; never edit those files by hand. The French labels
  are read as a plain script before the editor: asked through the loader's `vs/nls` setting, that file never
  declares itself and the editor waits for it for ever.

## Adding a…

- **Setting** — `modules.ts` (load + warning), `config.schema.json`, restart or hot (`restartKeys`), `PROTECTED` if it
  runs something, `config.example.json`, README.
- **Optional module** — off by default; its routes in a `*_ROUTES` set (404 when off); its view in `modulesView`
  (`modules.ts`) so the page knows it is on; nothing about it in the core when it is off. A team-specific integration
  is always a module, never core code. What is specific is the tool and how to reach it; the notion behind it (a
  ticket, a conversation) belongs to the core, with the tool described in the machine's settings — see `tickets.ts`.
  A module with a large page part gets its own page script, as the launcher does (below).
- **Route** — the route sets above, a handler on the right path (front or queue), a test in `security.test.ts` for
  access, both languages for every message.
- **Page text** — always `T('texte français', 'English text')`.
- **Launcher stage** — its name in `STAGES` and its line in `STAGE_SPEC` (`launcher-view.ts`; the compiler refuses
  one without the other), its cases in `server/test/launcher-view.test.ts`, its label in `STAGE_FR` (`page/launcher.js`).
  No rule on its name anywhere else.

## Tests (`server/test/`)

- `npm test` builds the driver once (`global-setup.ts`; `SD_DRIVER_EXE` uses a prebuilt one), then runs vitest,
  **one file at a time**. Windows only; CI runs on `windows-latest`.
- `npm run test:tmux` runs the `tmux-*.test.ts` files, the only ones meant to pass outside Windows so far; the
  `tmux` job of CI runs them on `macos-latest` and `ubuntu-latest`. `tmux-tabs.test.ts` covers what opening a tab asks of the driver. `tmux-live.test.ts` needs a real tmux and is
  skipped without one (Windows): its test consoles are `test/fake-console.mjs` run under the name `claude` in a tmux
  server of their own (`TmuxBench`, `tmux-helpers.ts`, socket `sd-test-…`), never the user's. It also starts the
  whole server on a throw-away profile and that tmux.
- **No test touches a real session or the real `~/.claude`.** Tests that need sessions open test consoles
  (`TestConsole` in `helpers.ts`, the driver in `--fake-console`). Tests that need a server use
  `parity/harness.ts`: `buildFixture()` makes a throw-away profile and `startServer()` runs the real server on it
  with `USERPROFILE` / `LOCALAPPDATA` pointed there, on a test port, `--no-background`.
- `parity/` is the main integration suite. It was written to compare the historical PowerShell server with the Node
  one; without `legacy/` (this repository) it runs against Node only (`KINDS`).
- **Page tests** (`*-page.test.ts`) do not run a browser: they cut a function out of the page scripts (`pageSource()`,
  `test/page-source.ts`: `app.js`, the script of each page module and `start.js` end to end) with a regular
  expression and run it with `new Function`. `setup-page-globals.ts` provides `T` (French) and `LOCALE`. So a page
  function under test must stay **pure** and findable by its signature; renaming or wrapping it breaks the test's
  extraction, not only its assertions.
- `guard.test.ts` covers the CI guard itself.

## The page (`page/app.js`, one script per page module, `page/start.js`)

Classic scripts, loaded in this order by `index.html` and sharing one global scope: the core, one script per page
module, the start.

**Page modules are a table** — `PAGE_MODULES` in `server/src/page-modules.ts`: for each optional module that has page
code, its name, its script, its empty stand-in and what turns it on. The address of the script, its reading through
the relay (`PAGE`, `REMOTE_OK`), the page fingerprint, `pageSource()` and `page-syntax.test.ts` all follow the table.
The server sends a module's script only when the module is on (`pageFile`, `http.ts`); otherwise the same address
serves the stand-in, which defines, empty, the few names the rest of the page calls from the module — so the page
tests nothing. `page-syntax.test.ts` keeps each pair in step: every name of the script that the rest of the page
cites must be in the stand-in, and nothing else; the scripts must compile together with every module on or off, with
no name declared twice; and `index.html` must load exactly the table's scripts, in its order. **Giving a module page
code of its own** is a line in the table, a `<script>` tag in `index.html` and a stand-in file.

**Tabs** (display setting `tabs`, on by default; `#tabs` in `index.html`, between the phone bar and `<main>`). A tab
is an address of the page (`routeUrl`: a session, a screen, a search, `''` for the overview); the state is
`{ list, active, pins }` (the first `pins` tabs are pinned), never empty, kept per window in `sessionStorage` (`sd.tabs`). `syncRoute` is the only place that
writes the active tab (`tabsFollow`): the tab that already holds the address of the screen shown becomes the active
one; otherwise a new tab opens to the right of the active one. The active tab takes the address in place when it has
nothing to keep (overview, the "new session" and "message to several sessions" forms), when the address is one of
those forms, when it is the same screen (a refined search), or when the bar is full. Walking the list with the arrow
keys sets `tabStay`, so the current tab scrolls in place — unless another tab holds the session. A tab whose session
was seen live in this page (`tabLive`) and is now closed closes too; a tab opened on a session already closed stays. `tabGo`, `tabClose` and `tabNew` change the state, then call `applyRoute(route, true)`, which
pushes a history entry instead of replacing one. `rowOpens` gives a row of the list its clicks: plain click `select`,
`Ctrl`+click or middle click `tabOpen` (a background tab). `renderTabs`, called by `renderDetail`, drops the tabs of
sessions that are gone (`tabsPrune`, same rule as the address of a vanished session: `keyGone`, below) and redraws the bar only when
its signature changes — never while a tab is being dragged. The bar exists on wide screens only (`body.tabs`, CSS),
not in the mosaic and not in a file window. The keyboard (`Alt+1`…`9`, `Alt+PageDown` / `PageUp`: `tabsStep`; `Alt+W`,
`Alt+T`) is read at the top of the page's `keydown` handler, before the per-field rules, so it works while typing.
**A session missing from one reading is awaited, not gone.** `renderDetail` and the predicate `renderTabs` gives
`tabsPrune` ask `keyGone(key)` before dropping a selection, its `?sel=` address or a tab. `missVerdict` (pure,
`detail-keep-page.test.ts`) answers `wait` or `gone` from: the first miss (`missSince`), the last successful read of
`/api/closed` (`closedAt`), the machine the item was on when last seen (`seenHome`: `''` this machine, unknown
after a reload), whether this page asked to close it (`closing`), and `data.peers`. A session whose machine does not
answer waits without limit; a key never seen waits while a machine is not read yet (server just restarted), 60 s
while one is failing; anything else waits 30 s (`MISS_GRACE_MS`) *and* until the closed list was read again after
the miss, so a session that ended shows as closed instead of vanishing; a session of another machine this page
closed is gone at once. While waiting, `renderMissing` leaves a detail already drawn untouched under a notice
(`missNote`, with an "Overview" button), or draws a waiting screen (`detailKey` `__miss__`), and reads
`/api/closed` again every 5 s at most. Triggers this covers: a failed read of a peer, a peer not read yet, a session
that ends or restarts without this page asking (the closed list is rebuilt every 15 s), a failed `procs` call.
Server side, two holds make those holes rarer: `Peers.view` keeps a peer's sessions for 60 s after its last
successful read (`stale`), and `Dashboard.alivePids` reuses the last good process list for 30 s when the driver
call fails.
Every close by hand goes through `tabsApply`, which records the tabs that
go (`tabsShut`, per window, `sd.tabs.shut`) and shows the active tab's screen if it changed; `tabReopen`
(`Alt+Shift+T`, or the menu) puts the last one back at its rank. A right click on a tab opens `tabMenu`, a
fixed-position menu that names its tab by address, since the bar may redraw under it.
`tabsSet` is where a tab is left: `tabKeep` stores its state in `tabState` (memory only) — the `conv` object as
loaded, the scroll of `#convlist` and of `<main>` (followed by a scroll listener, because `select` resets it before
the route is synced) — and `loadConv` takes it back through `tabConvBack` instead of reading the transcript again.
`tabSeen` holds, per tab session, the `state:since` seen while the tab was shown (or when it entered the bar);
`tabFresh` marks a background tab whose session reached a to-handle state since.
Each tab has its own history (`tabHist`, address → `{ b, f }`, per window in `sd.tabs.hist`): `tabsSet` sees that the
active tab changed address in place (`tabsInPlace`) and pushes the screen left (`tabsHistPush`, same rules as
`navStep`: a refined search replaces, a return to the screen just before steps back). Where the bar shows
(`tabsHistOn`), the ← → buttons call `tabHistGo`, and so does `popstate` for one step of the browser's Back / Forward:
the tab changes screen in place and the address of the browser entry reached is rewritten; with nothing to walk, the
browser step is undone (`navBounce`). The browser history is then only a support; on a narrow screen and in the
mosaic it keeps its former meaning. A closed tab keeps its history in `tabsShut` and takes it back when reopened.
Pinned tabs (`tabsPin`, from the menu) are the leftmost ones: `tabsFollow` never replaces their screen but for a form
or the same screen, `tabsKeep` and `tabsShutAll` leave them, `tabsMove` keeps them among themselves, and their
addresses are also written to `localStorage` (`sd.tabs.pins`), from which a new window starts (`tabsStart`).
Every window also writes its tabs and their history to `localStorage` (`sd.tabs.last`, on each change and on
`pagehide`) and a sign of life every 20 s (`sd.tabs.alive`, removed on `pagehide`): a window with no `sessionStorage`
state takes `sd.tabs.last` back when no other window is alive (`tabsAlone`, 90 s), and shows the screen of its
active tab if it was opened without an address (`pendingRoute`). An element that opens a session on click, outside
the list, carries its key in `data-opens`; capture listeners on the document turn `Ctrl`+click and middle click on
it into `tabOpen` (`tabBgKey`; a control inside a card keeps its own click). A new such element needs the attribute.
`tabsRead`, `tabsStart`, `tabsFollow`, `tabsClose`, `tabsKeep`, `tabsShutAll`, `tabsPin`, `tabsReopen`, `tabsMove`,
The tab search is the `Ctrl+K` palette in another mode (`openPalette('tabs')`, `palTabs`): its entries are the
open tabs then the recently closed ones (`tabsSeek`), ranked by `palRank`. Tabs shrink by CSS alone (each `.tab` is
a size container: `@container` rules drop its `×`, then its name); the bar scrolls on the wheel past that.
A right click or a long press on ← → opens the history of the shown tab (`navMenu`, entries from `tabsHistList`;
`tabHistGo(way, steps)` jumps several steps at once). Hovering a tab shows a preview card under it (`tabTipShow`,
`#tabtip`), built when it appears and removed on leave, click, drag or redraw.
The selection of several tabs is `tabSel` (addresses, in memory, besides the shown tab; `tabSelUrls` reads it and
it falls when another tab is shown). Tab groups live beside the tab state, not in it: `tabGroups` is
`{ defs: [{ id, name, color, shut }], of: { address: group id } }`, kept per window (`sd.tabs.groups`) and with the
tabs a new window takes back. `tabsSet` is the one place that keeps them right: a tab that changes screen in place
keeps its group, a tab opened against the one it comes from joins its group (`tabsGroupAt`), then `tabsGroupFix`
drops what is pinned, gone or cut off from the start of its group, and the group of the shown tab is expanded. A
move or a grouping that decides memberships itself goes through `tabGroupsPut` (`tabGroupsNext`). `tabsCloseMany`,
`tabsMoveMany`, `tabsGroupFix`, `tabsGroupAt` and `tabsGroupsRead` are pure too.
`tabsStep`, `tabsPrune`, `tabsInPlace`, `tabsHistPush`, `tabsHistGo`, `tabsHistList`, `tabsHistRead`, `tabsAlone`, `tabsSeek` and `tabFresh` are
pure (`tabs-page.test.ts`). `screenName` names a screen from its `view`, for the tabs and for the window title.

**Pending suggestions** (`suggestPanel`) launch in one go: every row has a checkbox, "Launch the selection" in the
section header takes all checked sessions across groups, and the confirmation (`askSuggestions`) is one editable
line per session. `suggestSends` (pure) turns those lines into sends: a text left as is goes as the suggestion, which
the server checks again on screen; an edited text is typed as a message, and only if the session is still idle with
the same suggestion. A row of "Can be closed" shows the session's suggestion too (`sugLine`): closing loses it.
A wait made only of notes on a ticket is named as such, not as a chat wait: `Hold` `note` on the server
(`teamsHolding`), `waitsOnTicket` and `stateText` in the page.

**The overview** (`renderOverview`, nothing selected) is a grid of three zones: `ovmain`, what gets handled (pending
suggestions, sessions that can be closed, restarts, idle sessions, recent notifications); `ovside`, what gets read
(quota, account, automations), beside it when the zone is wide enough (`.ov.two`, a container query); `ovfoot`, what
is rarely opened, folded (`ovFold`: state kept per browser under `sd.ov.<key>`, content built only when open — the
Claude Code news are fetched only then). A section is a card (`ovSec`: title, count, actions on the right) whose rows
(`ovRow`) hold on one line: session title, a greyed detail cut by an ellipsis and whole in the tooltip, age. The
overview is redrawn only when its signature changes (`nsig`): **anything a panel shows or folds goes in that
signature.**

- `app.js` — the core: everything that does not depend on an optional module's tool.
- `launcher.js` — the page part of the `launcher` module (its screen, its requests in the list and the mosaic, a
  request's detail, its cards, orders and takeover forms). Its stand-in is `launcher-off.js` (`runGroup`, `loadRuns`,
  `openLauncher`, `mosaicRunTile`, `sessionRequestOf`…): a new call from the core into the launcher means a stand-in
  there.
- `teams.js` — the page part of the `teams` module: the per-conversation view (💬: the list, a thread, the reply box,
  handing a thread over to a session) and the grouped digest. Its stand-in is `teams-off.js` (`chatsOff`, `openChats`,
  `renderChats`, `chatsBadge`…): the 💬 button stays hidden and the mosaic gets no conversation tile. What the core
  shows of a session's waits (`teamsWaitsOf`, the "Waiting on Teams" group) reads the state and stays in `app.js`.
- `deployments.js` — the page part of the `deployments` module: the 🚀 screen, the deployment tag of a session and
  the "Deployment" section of its sheet (`deployPlan`, pure: where the session's pull request stands on its way to
  production — not merged, awaiting deployment, rolling out, in production, or absent from the reading; `deployDraw`
  fills the section the core lays out, a foldable block of the header when the column is not beside the history).
  Stand-in: `deployments-off.js`.
- `prompts.js` — the page part of the `prompts` module: the "Quick prompt" box (`openPrompts`) and its pure
  helpers. Stand-in: `prompts-off.js` (`promptsOff`, `openPrompts`): the ⚡ button stays hidden.
- `presence.js` — the page part of the `presence` module: the contacts strip in `#presence` (side header). The core
  calls nothing in it: it runs on its own timer (`presenceTick`, every 5 s; a reading when `presenceDue` says so, never
  with the tab hidden) and redraws only when what it shows changed, so the card open under the pointer does not
  jump. Pure helpers: `presenceLabel`, `presenceInitials`, `presenceLink`, `presenceDue`, `presenceNote`, `presenceCount`. Stand-in:
  `presence-off.js`, which defines nothing.
- `datadog.js` — the page part of the `datadog` module: the dashboard in place of the list in the Machines view
  (`renderDatadog`, called by `renderHosts` when the browser chose it) and the List / Dashboard row (`datadogBar`). The
  iframe is created once, not at each 2 s redraw. Stand-in: `datadog-off.js`.
- `environments.js` — the page part of the `environments` module: the 🧪 screen of the slots (`renderEnvs`, drawn
  from the state alone, no route read), its cell of the signals line and the "Release" button. The block of a
  session's sheet (`envBlock`) stays in the core. Stand-in: `environments-off.js`.
- **Team deliveries** (`deliveries` in the setting of an automation, `parseDeliveries` in `modules.ts`; `deliveries.ts`):
  what the people named there put in production. The main server plays the pass itself, in its own process:
  `Automations.deliveries` (`DeliveriesRunner`) is set under the same conditions as `runner`, started by the same
  `runTick` and the same order `run`, never awaited. Three GraphQL reads per repository through `gh`: the commits of the
  branch with their parents, and the deployments to `environment`, newest first, until a version fully deployed before
  the previous pass; then the pull requests of the commits kept only (asked on the whole branch, they make each page
  four times slower). Pure: `shippedAt` (a version counts when none of its deployments is pending or failed without a
  successful re-run, and nothing moved for `SETTLE_MS`), `firstShipped` (ancestry, not dates), `sortCommits`,
  `refGroups` (the tickets, read with `modules.tickets`, and the pull requests of the commits, one group per subject),
  `deliveryPass` (history line and `report.md`). The history line holds a key `deliveries` beside `pass`: per
  repository `until` and `head`, and the commits announced (`readKnown`) — it is the only memory, so a pass lost to a
  restart writes nothing and is played again. Tests: `deliveries.test.ts`, with a fake GitHub.
- **An automation that is a prompt** (`run` in its setting, `parseRun` in `modules.ts`; `automation-run.ts`): no
  script and no scheduled task, the main server plays a prompt file with `claude -p`. `Automations.runTick` — called
  by the main loop after `watch.tick`, at most every 30 s, only when `Automations.runner` is set (main server, write
  allowed, background tasks on) — asks `dueSlot` (pure: the latest slot of `at` / `days` / `monthDays` — both day
  lists must match when both are given —, local time, later than the last pass known and less than `CATCHUP_MS` old)
  and starts one pass, never while one runs (`PromptRunner.busy`, and `running()` for a pass a former server
  started). `PromptRunner.start` makes the folder `runs/<date-time>`, builds
  the prompt (`runPrompt`, pure: the file, the previous report as data, the closing rule) and spawns `claude`
  without a shell (`runArgs`, pure: `--add-dir <folder>` is what makes `runningPasses` see it), detached from the
  loop. The detached launch itself — input and output in files of the folder, whether a pid is still alive,
  stopping it, reading what `claude` printed — lives in `detached-run.ts`, which knows nothing of automations. At the end `passLine` (pure) turns the output (`readClaudeOut`, `readVerdict`: the last `PASS <value> |
  <summary>` line) into the history line of the contract above, the answer is written as `report.md`, the line is
  appended; no verdict, an error or the timeout is a `failed` pass. A ```` ```pass-json ```` block of the answer
  (`readPassJson`, pure) is taken out of the report and written as `result.json`; its `details` and `proposals`
  (`proposalsOf`, pure, `automations.ts`) go into the line. `GET /api/automations/details` gives the proposals
  without their prompt; `POST /api/automations/propose {id, run, n}` (`Automations.propose`) opens a session
  on the prompt of proposal `n` — for any automation: a script of the machine writes `proposals` in its own history
  line and gets the same button. The folder is `proposalCwd` (pure but for the `.git` test): the setting
  `sessionCwd`, else `run.cwd`, else the git repository that holds `cli`, else the folder of `cli`; none is a 409. It is opened by `newSession(…, declared = true)`: a folder named by the
  configuration (`modules.automations` is `PROTECTED`) is accepted outside the offered list when it exists — the
  folder of a prompt run without a terminal never enters that list — and the trust check still applies
  (page: `passProposalsBox`, `proposalLines` pure; for an automation of another
  machine, `proposalAsk`, pure, gives the relayed route — `automations/propose` is in `PEER_DEEP` — and the session opens on the machine of the pass). The order `run` of such an automation
  (`automationView` adds it, `Automations.order`) starts a pass on request. `healthAlerts` (pure) adds to `alerts()`
  the passes whose watched state is `error`, or a new `warn` — for these automations only: a script's own health
  never notifies. **A pass outlives the server**: `claude` is spawned detached, its input and output are files of the
  pass folder (`.pass-in`, `.pass-out` — a child on pipes dies with the server), and `.pass.json` (automation, start,
  pid, timeout) marks a pass not reported yet. `PromptRunner.recover`, called once when the runner is set, takes each
  marker: a pass that ended meanwhile is reported at once from `.pass-out` (its exit code is unknown: a readable
  answer stands), one still alive keeps `busy` and is polled until it ends or passes its timeout (killed only if the
  pid is still a `claude` or `node` process), one gone without an answer is a `failed` pass said interrupted. The
  marker goes when the history line is written. The page is unchanged. Tests: `automation-run.test.ts`, with a fake `claude`.
  `detached-run.ts` is shared with the tasks without a terminal (`headless.ts`): `spawnDetached` (with `errFile`, the
  error output kept in a file of the folder — the passes give none), `readOut`, `pidAlive`, the service file names,
  and `killTree` (the whole process tree, no check of its own: the caller proves the pid is its own). `killClaude`,
  the marker, `busy`, the slots and `passLine` stay with the passes.
- `headless.js` — the page part of the `headless` module (stand-in: `headless-off.js`). Its names start with `ht`
  (`hl*` and `task*` belong to the core). It reads `GET /api/headless` by itself (`loadHeadless`: every 5 s
  while a task runs or the screen is open, every 30 s otherwise) — `/api/state` carries nothing about tasks.
  **One session, one place**: `htGroupOf` (pure) turns the tasks into items of kind `task`, key `task:<id>`, state
  `htask` (in no group of the list, so they only show on their screen, in the tabs and in "recently viewed"), and
  gives `allItems` the session ids to drop: `absorbed` (the open headless session of a task) and `ids` (every task
  the server keeps, the `ids` of the view, whatever the window read — none shows among the closed sessions). An
  interactive session with a task's id — the task resumed in a terminal — stays in the list.
  **The screen** (`htMode`, `?view=headless`, `renderHeadless`): `htSections` (pure) sorts into yours / running /
  ended, `htCounts` gives the figures, `htView` the text of a row, `htCost` and `htSpan` the cost and the duration,
  `htLinks` the links (http and https only, with the host; or a file of the task's `files`), `htActs` the gestures
  a state allows, `htAgain` what "Run again" puts in the form and what the previous attempt created. **The task**
  is a selected item (`renderTaskDetail`, from `renderDetail`): facts, `report.md` and the files through
  `/api/headless/file`, and the core's conversation pane on the task's session id (`convFollows` follows a running
  task). **What a task hands back** (all pure, in `headless-page.test.ts`): `htLinkKind` says what a link is — a
  file of the task, a pull request (repository and number, from the usual address shapes of the forges), a ticket
  (`citedIds`, so only with the `tickets` module), a page, or a plain link with its host — and `htLinkEls` draws
  it; `htLeft` sorts the files into the report, the text to copy (`draft.txt`, shown by `htPasteBox` with its Copy
  button; nothing is sent) and the others; `htShowFile` opens the detail on a file from a row. `htCost` marks a
  cost read in the transcript ("≈") and says "cost unknown" for an ended task without one. `htPill` counts a
  section like the figures do: rows of a machine that no longer answers apart. `htTicketAt` gives where the ticket
  a task created (first) or cited stands at the launcher, from `htRuns()` — every run row `htRunRows` builds from
  `runGroup()`, the window of the screen not applied —; `htExtraEls` draws it and a click calls `openRunAt`.
  Launcher off (`launcherOff`, no run) or ticket unknown to it: nothing is added.
  **Answering a stuck task**: `htAnswer` (pure) gives the question of a `blocked` task and whether the page can
  answer — what the task's server says (`answer: { can, why }` in its list), after what only the page knows: a
  machine that no longer answers, a read-only page, a list without `answer` (a machine of an earlier version).
  `htAnswerBox` draws it on the row and in the detail: the question in full, then a field and "Answer"
  (Ctrl+Enter), or the reason. `htSendAnswer` posts `/api/headless/answer` to the task's machine and re-reads the
  list: the row is running. A text being typed is kept in `htDrafts` across redraws; the screen and the detail do
  not redraw by themselves under a field that has the focus (`htTyping` — a phone would lose its keyboard), and a
  forced redraw gives the focus back (`htFocusKept`, `htFocusBack`). `htTurns` (pure) is the history the detail
  lists; `htFarTasks` brings the dates of the turns to this machine's clock; `htView` counts a running turn from
  `turnAt` plus `worked`, never the wait.
  **Carrying on with a finished task**: `htFollow` (pure) is the same for `follow: { can, why }`, with an empty
  `question`; null when the list has no `follow` (a machine of an earlier version). The detail draws it with
  `htAnswerBox`; the row only has a button, "Carry on" (`follow` in `htActs`, `htFollowOpen`), that opens the detail.
  **Starting from a copy of a conversation** ("Carry on without a terminal" on a finished run): `from` (a session id)
  and `fromTitle` in `/api/headless/new`. The first turn runs `--resume <from> --fork-session --session-id <task>`
  (`taskArgs`), so the id of the task is still the id of its session and the original is untouched; later turns
  resume the task alone. It runs in the launch folder of the source (`TasksOpts.source`: cwd, trusted, still open) —
  the only one where `claude --resume` finds it —, so a kind with a fixed folder is refused, and so are `texts` and
  `at`. The cost a copy returns includes its source: the source's cost, read at the start (`Task.from.costUsd`), is
  subtracted in `#finish`. The view says `copy: true`; the page refuses a machine without it, which would ignore `from`
  and start a blank task. Page: the action `carry` (`actionsFor`, when `htCopyOn` says the launcher's machine offers
  tasks), `htCopyForm` (pure), and `htForm.from`, which hides the machine, the folder, "One task per line", "When" and
  the draft button.
  **Several at once, and later** (server: `Tasks.start` with `texts` and `at`, `batchTexts`, `atRefusal`, `dueOf`,
  all pure; `#create`, `#fire`, `#drop`, `cancel`, `launchNow`, `tick`). One request may carry up to `MAX_BATCH`
  instructions: every check (kind, folder, model, frame, the list, the time) passes before any task is created;
  after that each task has its own folder and start, and one whose folder cannot be written is returned in
  `failed` with its rank. A scheduled task is written with `at` (the planned time) and `pending: true`; its state
  is `scheduled` (`taskState`), nothing is spawned, `recover` does not follow it and `sweep` never removes it.
  `Tasks.tick(now, hold)` — called by the loop of the server that holds the tasks, with `hold` = a planned
  restart is set — starts the due ones: `#fire` reads the kind again (removed, refused, frame unreadable →
  `#drop` as `nostart` with the reason, which notifies), writes `pending: false` and the new `startedAt` **before**
  spawning, and spawns only if that write succeeded. That order is what forbids two starts: a server stopped
  between the write and the spawn finds, at its next start, a task with no `pending`, no pid and no output, and
  `recover` reports it `interrupted`. `dueOf` is the catch-up rule: late by `LATE_MS` (six hours) at most → start,
  beyond → `nostart` "time missed". `cancel` ends it as `cancelled` (never under "Yours", no notice);
  `launchNow` is `#fire` now. The view carries `at` on each task and `later` (`maxTasks`, `maxMs`, `lateMs`):
  the page offers "One task per line" and "When" only for a machine whose view has it, since an older machine
  would ignore `at` and start the task at once. Page: `htLines`, `htWhenRead`, `htWhenValue`, `htWhen`,
  `htGoLabel`, `htStarted`, `htFormPlan` (pure); `htSection` returns `scheduled`, `htSections` and `htCounts`
  have a `scheduled` entry (a cancelled task is not "finished today"), `htCell` ignores them but for a line of
  its tooltip, `htActs` gives `cancel` and `now` (the row shows only Cancel), `htGroupOf` gives no session to a
  task that never started. Routes `/api/headless/cancel` and `/api/headless/launch` are actions, allowed
  remotely and relayed (`PEER_DEEP`); `launch` is in `NEW_SESSION_ROUTES`, `cancel` is not. A draft keeps the
  box (`lines`, `drafts.ts`), not the time.
  **The form**: `openNew` calls `htNewInit`, which decides the mode (`newFormMode`, pure: never for a source
  session; a draft keeps its own; otherwise the last one chosen, `cc.newmode`); `renderNew`, `launchNew` and
  `saveDraft` hand over to `htRenderNew`, `htLaunch`, `htSaveDraft` when it is on, and the core's form gets the
  mode bar (`htModeBar`). A draft carries `headless`, `kind`, `notify` (`htDraft`, pure; `cleanDraft` in
  `drafts.ts` keeps them).
  **Other machines.** The script is served as soon as the machine has peers (`on:` in `page-modules.ts`), module
  off here included: `headlessOff` is false when this machine has the module (`htHere`) or a peer says so
  (`htHosts`, from `host.headless`). `loadHeadless` reads each machine apart (`htRead`, 15 s at most) and shows
  each answer as it comes (`htAdopt`), so a slow peer delays nothing: `htOwn` is this machine's view, `htFar` the
  others' (`{ view, at, down, shift }`), `htAll` their merge. Pure: `htFarTasks` marks a task with its `machine`
  and brings its dates to this machine's clock (`htShift` keeps the clock offset of a machine from one reading to the
  next, so those dates do not move by a few milliseconds each time and redraw the detail of a task), `htMerge` gives `{ tasks, ids, hosts }`, `htShown` applies the
  machine filter of the screen (`htPick`, shown with more than one machine), `htLive` drops the tasks of a machine
  that stopped answering — kept on screen from its last reading, marked, with no gesture — before any count
  (`htCounts`, the ⚙ badge, `headlessCell`), and `htSpread` writes the per-machine lines of the tooltips. **Every
  call takes the task's machine** (`htHostOf` → `htApi`, the relay): gestures, files, report; a task item of
  another machine carries `machine`, so its conversation is read through the relayed `/api/transcript` like a
  peer session's. In the form, `htHostChoices` (pure) lists this machine and every peer that answers, `offered`
  or not (no module, older version, or a 404 on its list: `htNo`); kinds, refused kinds, `canRun` and folders are
  those of the chosen machine (`htViewOf`, `htLoadDirs`), `htFormSig` redraws the form when they change, and the
  draft keeps the host. `htData` stays the name the core tests for "tasks read": set once the first round of
  reads is over. A `headless` notification is raised by the machine that ran the task and reaches that machine's
  page only; `?task=<id>` opens a task of any machine once it is read.
  **The single screen**: automation passes and launcher runs become rows of the same shape,
  built on the page from what the other modules already loaded — `htPassRows` (pure, from `autoData.automations`,
  peers included) and `htRunRows` (pure, from `runGroup().items`; scripted runs left out). An origin row carries
  `origin` (`auto` or `run`), `mine` and `bad`, decided from the other screen's own state (`seenAt` of the
  automation, `todo` of the request): `htSection`, `htCounts` and `htActs` read those instead of the task state,
  and there is no "seen" for them. A launcher run never goes to "yours": what its requests wait for is handled on the launcher screen and would drown the on-demand tasks here; its row keeps its "waits for you" mark, under "done". `htOtherRows` memoizes them (5 s); `htReadWide` reads
  `GET /api/automations?since=` through `automationsSince` (`automations.js`) while the screen is open, for the
  passes before midnight (`htWider`, pure). `htByOrigin`, `htOrigins`, `htOriginSpread`, `htHostsOf` and
  `htRecent` (all pure) give the origin filter, its visibility, the tooltip lines and the machines of the filter.
  `htOpenRow` opens a row where it lives: `openPass`, `openRunAt` (`launcher.js`) or the task. `htBadge` is called
  by `renderList`, so the ⚙ badge follows the other modules' reads. The core and the other modules reach these
  through stand-ins: `htBadge` (`headless-off.js`), `automationsSince` (`automations-off.js`), `openRunAt`
  (`launcher-off.js`).
  **Stopping a pass**: `POST /api/automations/stop {id}` (an action, in `AUTOMATION_ROUTES`, not in `REMOTE_OK`
  nor `PEER_DEEP`) → `Automations.stop`: the running pass is read afresh (`running()`: a headless session whose
  command line cites a folder under `runs`), `PromptRunner.stop` requires the `.pass.json` mark of that folder to
  name the automation and writes `stopped: true` into it, then `killTree(pid)` (injectable: `Automations.kill`).
  `#finish` — or `recover` after a restart — then writes a `stopped` pass (`passLine`, level `ok`) instead of a
  `failed` one; a verdict already printed wins. A server started with `--no-background` holds no pass: 409.
  **Signals**: `headlessCell` (`htCell`, pure) is appended by `signalsNow`.
  **Notifications**: `pageQuery` (pure, `watch.ts`) gives a `headless` notification the address `?task=<id>`,
  `notifClick` answers `task`, and both end in `openTask`. `headlessBanner` (pure, core) and `headlessRefusal`
  (`http.ts`, with `Tasks.has`) say that an on-demand task is driven from this screen, an automation from its
  launcher.
- `automations.js` — the page part of the `automations` module: the passes in the list (one group per automation),
  their row in the overview, their detail and their orders. Stand-in: `automations-off.js` (`autoGroup` gives no
  group, `groupList` the core's own groups). The list and the rows come from `/api/automations` (the day's passes
  that acted, read again every 30 s). **The overview** holds one row per automation (`automationRow`, pure: colour,
  rank, why it needs a look; `automationRows`, pure: failures first, then what needs a look, then the configuration's
  order): a strip of the last 7 days (`days` of the view — `weekDays`, pure, in `automations.ts`: the worst state
  of each day and the pass to open; a machine whose server does not give it shows none), the orders in a menu
  (`automationMenu`: those asking for a confirmation apart), and the figures of `automationCard` under an unfolded
  row. The unfolded row and the open menu are redrawn in place (`autoRowsDraw`), outside the overview's signature.
  **Seen.** `POST /api/automations/seen {id}` (an action, never remote; `Automations.seen`) writes the time into
  `automations-seen.json` of the state folder, read again at each view (the read-only server reads what the main one
  writes); the view carries `seenAt` and `week.failuresUnseen`, and `automationRow` no longer counts what is older —
  the week's failures, the last pass's warning, the watched state (`health.at`) — until a newer pass says it again
  (`ack`: there is something to mark; a late automation and one of another machine have nothing). Nothing is erased.
  **The detail of a pass opens on the sheet of its automation** (`autoFicheBox`, redrawn in place at each reading by
  `autoFicheDraw`): state, key figures (`automationFiche`, pure), the strip, the last failure, and the orders as
  tiles saying what each does (`automationOrderTiles`); then the history, with one filter per kind of pass
  (`passHistoryChips`, pure; `kind=` of the history route and its `counts` — `passKind`, pure, in `automations.ts`,
  the same kinds as the strip; a machine whose server gives no counts shows no filter); then the pass itself; the **pass history** of a pass's detail comes from
  `GET /api/automations/history?id=&n=&before=` (a read, remote allowed; `historyPage`, pure, in `automations.ts`:
  the passes the server keeps in memory — 8 days, quiet ones included — newest first, by pages; `run=` asks for one
  pass). It is asked when a pass of that automation is opened and again when a newer pass arrived, and redrawn in
  place (`passHistDraw`) so the conversation below does not move; `passHistoryRows` (pure) gives the lines. A pass
  opened from the history is not among the day's passes: `histPick` holds it and `withPick` (pure) adds it to its
  automation before `automationGroups`, so it is an item of the list like any other; `openPass` falls back on the
  history (`findOlderPass`) for a link to a pass the list does not hold. What the list shares with other items (`todoPill`, `dur`, `hhmm`,
  `noteFrame`, `autoTitle`) stays in `app.js`.
- `start.js` — the start of the page (first state read, timers): it runs once the core and the module are defined.

**All sessions** (`📚`, `?view=sessions`, key `a`, `renderHist`) is in the core: the table works without the `search`
module. `histParams` (pure) builds the request, with `histOpenIds` (pure: the open sessions of `allItems`, here and on
the peers); when the answer has no rows (`engine: 'local'`), `histLocal` (pure) builds them from `allItems` with the
same filters, sort, pages and facet counts, so both engines draw the same table. `histSorts` (pure) lists the choices of
the sort menu, the same sorts as the column headers. `histRepo` and `histTagLabel` are
pure too (`sessions-table-page.test.ts`). The filters are kept in `sd.hist`; the search box keeps the focus while the
screen is redrawn around it.

Sections are marked by `// ── Title ──` comments. Search for those to find your way; the main ones, in order:
language and globals · quota banner · model advice (`quotaRoom`, `roomZone`, `accountRooms`, `hostRooms`, `modelLadder`, `modelAdvice`, `adviceHost`, `adviceText`, `roomChips`, all pure: the room of each limit, the model and the machine advised for a class of task; shown as chips by `hostRows` and applied by the **Task** choice of the new-session form) · machine vitals · signals line · peers · machines screen · tags · git changes of a session · bulk close and relaunch · board · mosaic (and its queue layout) ·
Teams conversations · launcher and its runs · deployments · worktrees · all sessions · automations · reboot recovery · relay health · navigation (the address
says which screen is open) · config editor · attachments · reply drafts · line editing · `/` commands · per-session
model · prompt suggestion · action buttons (`actionsFor`, pure; `sessionRef`, pure: the text that names a session, copied by the `ref` action; `followUp`, pure: the prefilled form of a session that follows another and cites it; `summaryAsk`, `summaryReply`, `withSummary`, pure: the summary that form asks the original session for; `freshReview`, pure: the prefilled form that has a pull request reviewed by a fresh session; `runTakeover`, pure: the one that takes a launcher request over in a fresh session) · search · go-to palette (`palRank`, pure) · new session and drafts · multi-send (`bcRows`, pure: the lines of its session picker, ranked by `palRank`; opened from a session by the `write` action or by `Tab` in the palette, `bcFrom` brings back to it) ·
dialogs, menus and parked questions · full conversation and its Markdown · link with the server (disconnects,
restarts, reload after a hot page swap) · copy on select.

The quota banner, the vitals and the signals line are folded into one **status line** (`#statusline`, `renderStatus`):
the quota of the signed-in account; a click unfolds the three (kept in the browser, `sd.status`). Under it, the
**alerts line** (`#alertline`, `renderAlerts`) names in colour whatever crossed a threshold; it folds on its own into a
count per colour (`alertSummary`, pure; `sd.alerts`) and hides while the details are unfolded, which show it all.
Only its arrow folds it: a click on an alert unfolds the details. `statusChips` (pure, `status-page.test.ts`) decides what both lines say. The contacts strip folds the same way
(`presenceCount`, pure; `sd.presence`). The toolbar
keeps the daily buttons; the other screens and settings, the language, the relay when it is up and the version are
rows of its `⋯` menu (`#more`), where each row carries its name.

The **signals line** (`#signals`, under the vitals) is drawn by `renderSignals` from six sources the page already
holds: `health` of each automation (`/api/automations`: the value of the history-line key an automation declares
with `health`, sorted by its lists — `healthOf` in `automations.ts`), the deployment reading (`/api/deployments`,
through `versionsView`), `workflows`, `connections` and `claudeCode` of the state (the last one with the sessions started on an older version, `claudeNow`), and `mcpDown` of the live sessions (one 🔌 cell for all of them, grouped by server: which sessions lost a server only sessions tell; the machine-wide state and the sign-in are `mcp-host.ts`). `signalsView` (pure, `signals-page.test.ts`) turns them into
cells; a new signal is a new source there, not a new line in the header. The cell of a repository whose main branch
is red opens a menu instead of a link (write allowed only): the failed job on GitHub, or "Investigate", which opens the
new-session form prefilled by `investigateRun` (pure, `investigate-page.test.ts`) in the repository's folder (`dir`).
Nothing is launched from there. In the folded status line, the chip of such a repository unfolds the line and opens
that menu (`menu` on the chip).

**A row of the list has two shapes** (`renderList`, display setting `list`, kept in the browser): `simple`, the
default, puts every signal of the row (Teams waits, points, disconnected MCP servers, validations…) on one line,
each cut down to its pictogram and count by `sigShort` (pure, `page-pure.test.ts`) with the full text in its
tooltip, followed by "Close" and the suggestion — a Teams reply that has arrived is the exception and keeps its
full text on a line of its own; the tags are left out, and the model and context size show only
when costly or past a threshold. `full` draws one line per signal. A new signal of the row goes through `sig()` in
`renderList`, never `r.append`, and its text starts with its pictogram.

A click on a line of the recent notifications (`notifClick`, pure, `notif-click-page.test.ts`) shows the session; one closed
since is reopened first (`/api/reopen`), except for a line about what the server did by itself (kind `auto`) and on a
read-only page.

**A session reopened from the page is shown by itself** (`reopen` in `page/app.js`): at once when the list holds it
(closed), otherwise — a search result outside the list, a hidden session, a notification — once the state lists it
(`reopenStep`, pure, `reopen-follow-page.test.ts`; `followReopen` at each state), unless the screen changed meanwhile
(the address of the screen is compared) or 90 s passed.

The page polls `/api/state` every 2 s; the state carries the server's boot id and a fingerprint of the page files,
so the page reloads itself after a restart or a hot page swap by `Deploy.ps1`.

Windows of the same origin talk over a `BroadcastChannel` (`sd.windows`), never through the server: the mosaic
asks which usual page takes a tile it was clicked on (`ask` / `offer` / `go`), and each usual page says which
session it shows (`sel`). A window that gets no answer within 150 ms acts alone — unless a usual page said it is
there: every visible usual page says so on each tick (`page`), and the mosaic then waits for its first offer, up to
2 s (`mosaicStep`, pure), because a page busy rendering answers late. Reply drafts travel on the same
channel (`draft`): typed in a mosaic tile or in the detail, a draft is stored by every open window under the
session's key, and a window that opens asks the others for theirs (`hello`). What a window does to a launcher request travels
there too (`runs`): each window reads `/api/launcher` on its own 30 s timer, so the detail and a mosaic on another
screen disagreed until the other one's turn. A window that gave an order, answered a card or set a standing order
says so, with what only the page knows (the go-ahead just given, `goHeld`; the card just answered), and the others
read again at once and follow the request closely like the window that acted; a read whose answer changed is
announced the same way (`runsTell`, `runsHeard`; `runsNews`, pure, bounds the message). An order on its way is
said too: `sending` while it is posted, then `at` and `pre` (its time, and the request's wait before it) once
accepted, so every window holds the same `orderWatched` and a mosaic tile shows the line of the detail's control
block — sending, waiting for the launcher with its seconds, not taken yet (`tileOrder`, `orderPending`; `tilePending`
updates it in place). A `sending` nothing follows is forgotten after 30 s.

A mosaic also says it is open (`mosaic`, every tick, and when it stops). While one is open in another window, a usual
page folds its list column into a narrow rail (`applyRail`, `body.rail`): unfold, new session, search, the mosaic, the
launcher's requests (when the module is on, with the badge of the full column) and one counter per state. Those two
buttons only relay the click to `#mosbtn` and `#launchbtn`. The `«` / `»` button overrides this by hand until the
situation changes (a mosaic opens or closes), then
the automatic rule takes over again. From the rail, the search, a counter or `/` bring the whole column back over the
detail (`body.peek`) until a session or a screen is opened. In that column, "To handle" then sits under "Idle"
(`listGroups`, pure) and is folded, its counter kept; a click on its title unfolds it until the mosaic closes, without
touching the folded groups stored in the browser. Never on a narrow screen. `railWanted` and `railCounts`
are pure (`rail-page.test.ts`).

The mosaic's counters, its filter by kind and its sort live in the top bar (`#mflt` in `#mbar`, outside the scrolling
`main`), built once per opening and updated in place (`mosaicBar`). `mosaicTiles` still gives every tile in the
default order; `mosaicArrange` (pure) keeps the picked kinds and applies the sort, `mosaicKindsToggle` (pure) is the
click on a counter. The choice is kept in the browser (`sd.mosaicView`, read by `mosaicViewOf`, pure). What a tile keeps between two renderings
(unfolded message, open reply box) is cleaned against every tile, not the filtered ones.

**Chaining** (`⏭` in the detail's reply box, `sd.chain` in the browser) is page-only and uses that sort: after a
reply or a launched suggestion sent from the detail (`sendReply`, `launchSuggestion`), `chainGo` selects the next
waiting session. Opening a session marks it read, so it is no longer a tile when the reply leaves: `chainNote`
(called by `select` before the acknowledgement, and at each state received) keeps the tile of the session shown in
`chainCur`, and `chainNext` (pure, `mosaic-page.test.ts`) puts it back at its place among the session tiles to
find the one that follows, wrapping at the end. A session just answered is skipped while the state still shows it
unchanged (`chainSent`, the rule of `mosaicLeft`). A `storage` listener applies a sort or a toggle changed in another
window. **The page moves on before the send** (`chainAhead`): the next session is selected at the click and the
request (`chainPost`) runs behind, one after the other on the mosaic's queue (`mosaicQueued`), without the `sending`
flag — the next reply box stays usable. Until the request returns, the session is hidden from the order by a pending
mark in `chainSent`; refused, the mark goes, the text returns as the session's draft (`chainDraftBack`) and the
refusal is kept in `chainFails`. With no other session waiting, `chainAhead` does nothing and the ordinary send runs.
The band above the reply box (`#chainbar`, `chainBar`, redrawn with the detail) shows that chaining is on, the
session that follows and how many wait (`chainView`, pure), and the refusals of `chainFails`. Its "Seen, next"
button (`chainSkip`, key `s`) acknowledges the session shown and selects the next one, nothing sent. An answer to a single
dialog given from the detail (`answerKeys`) chains as soon as `/api/keys` accepted it. A series of questions (tabs)
and the "all recommended" run go through `chainAfterDialog`: the screen is read again until it shows no dialog twice
in a row (`chainDialogStep`, pure), and another question on screen, or another key sent to the session, stops it.
Nothing chains from a queued message, a key of the key pad or a tile of the mosaic.

The state carries only the end of a session's last reply (900 characters). "Whole message" on a tile reads
`/api/transcript` once and keeps the last text that ends like the part shown (`mosaicWhole`).

A launcher tile adds one read to what the state carries: the request (`/api/launcher/hd`, the detail's 5 min cache,
`hdWant`). `mosaicRunReads` starts one at a time; every answer redraws the mosaic, which asks for the next. A tile is
rebuilt only when `mosaicRunSig` changes. The note of the run is not on the tile (it filled it): it is read in the
detail.

A file name in a `code` span of a message (`fileRef`) becomes a link once `/api/files` says the session has it: in
its working folder, its scratchpad, or the scratchpad of a session the message names by the first 8 characters of its
id (`sessionHints`). The page asks in one grouped request after drawing and swaps the link in place (`resolveFiles`),
without redrawing. `/api/file` serves it as plain text, a checked image or a PDF, under `Content-Security-Policy:
sandbox`; never a secrets file, nothing under `.git`, nothing outside those folders once links are resolved.
A click on that link opens the **file window** (`openFileView`): the page itself at
`?view=file&id=<session>&name=<name>[&hints=…][&machine=…]`, in a browser window per file. `FILE_WIN`
(`fileViewParse`, read once when `app.js` loads) makes `start.js` call `fileViewStart` instead of reading the state:
that window draws no list and no session, polls nothing, keeps its address (`syncRoute` leaves it alone) and ignores
the page's keyboard shortcuts. It reads `/api/files` (the resolved path) and `/api/file` (the content) — nothing new
on the server, the same refusals. A Markdown file goes through `mdRender`, with an outline built from its headings and
a "Source" toggle; its relative links (`mdRelLinks`, resolved against the document's folder by `fileRelPath`, both
pure) are replaced before the analysis by a `code` span carrying a rank, which `mdInlineNodes` turns into the link of
that file (`mdLinks`): the message parser itself is unchanged and still links `http(s)` only. `fileViewKind` (pure)
picks the view from the extension, each formatted view with the same "Source" toggle: a CSV or TSV file is a table
(`csvSep`, `csvRows`, pure; 2,000 lines), a JSON or JSONL file a tree of `details` whose children are drawn when
opened, 200 at a time (`jsonDoc`, `jsonBrief`, pure; `jsonNode`), an HTML file a preview in an `iframe` filled by
`srcdoc` with an empty `sandbox` attribute — no script, no access to the server's origin, relative resources not
loaded. An image or a PDF is an `img` or an `iframe` on `/api/file`, which checks the content. Any other text is
shown as source with line numbers; text is cut at 2 million characters. An unreadable JSON falls back to the source.
Names the window has no view for (archive, office document) keep the plain link to `/api/file`.
On the machine itself (not remotely, not for another machine's file), 📂 posts `/api/reveal`, an action in
`REMOTE_NEVER`: the same resolution, then `explorer.exe /select,"<path>"`, not waited for. ✎, in the file window,
posts `/api/edit`, under the same rules: the file is opened by the program of the `editor` setting (`openInEditor`,
`files.ts`), started without a shell — the path is an argument, never a piece of a command line — and not waited
for. The window shows the button only when `/api/files` answers `editor: true` (a program is declared and exists).
With that answer, a click on the link of a code file (`fileIsCode`, pure: by extension, not the types the window has
a view for) posts `/api/edit` straight away (`editFile`) instead of opening the window, which 👁 next to the link
still opens; if the editor does not start, the window opens.

A session id in a message Claude wrote — its first 8 characters, or the whole id, in plain text or in a `code`
span — becomes a link that shows that session when the page lists it: open, closed recently, or on another machine
(`sesRefParts`, pure, `session-files.test.ts`; `sesIndex` keeps the listed sessions by id prefix and is rebuilt when
the state changes). Nothing is reopened from there, and the session being read does not link to itself.

A message sent from the page carries its attachments by path only (`Texte collé (40 lignes) : "C:\…\x.txt"`, see
`withAttachments`). In a typed message, that path becomes the same link (`attachParts`): `/api/file` also serves an
absolute path under `~/.claude/uploads<suffix>/<day>/<file>`, and nothing else under `~/.claude`.

Beside the terminal screen or the conversation, the detail of a session has a **context column** (`ctxSection`,
folded with the `◧` button). What the session waits for (queued messages, scheduled wake-ups, Teams requests and
expected answers, business validations, the caveats it declared) and its sheet (time worked, subagents, git) are drawn there when the column
sits beside the history (`ctxSide`), in the header otherwise (column folded, narrow window, session without a
terminal); the same blocks are built once, only their host changes.
The column shows **one tab at a time** (`ctxTabBar`, `CTX_TABS`), so it has a single scroll: "to handle" (waits,
steps, AI-DLC plan), "session" (summary, sheet, deployment), "files" and "prompts". Each section names its tab
(`ctxSection(name, title, content, tab, solo)`). A tab of several sections scrolls as one block under the tab bar,
its sections foldable; a section alone in its tab (`solo`: files, prompts) has no title and scrolls itself. No
section has a bounded height or a scrollbar of its own inside a tab that scrolls. `ctxSync` hides a section with
nothing to show, a tab whose sections are all hidden, and the bar when a single tab is left (column under the
history); it writes the counts on the tabs (`ctxTab.todo` from `waitCount`, the files count). `ctxTabPick` (pure,
`prompt-outline-page.test.ts`) says which tab shows: a session opened with something to handle opens on "to
handle", else on the tab chosen by hand last (`cc.ctxtab`); afterwards the tab never changes by itself, unless it
has nothing left to show. A section's buttons go in the slot on its title line (`#ctxa-<name>`), so long content
never hides them.
Its "summary" section (`recapDraw`) shows the last summary Claude Code wrote for the session, from the indicators,
cut to a few lines with "read all" when it is long (`recapClamp`), with the earlier ones folded; "Sum up" on the
title line ("Sum up now" in the header) sends `/recap` like a shortcut button, then the indicators are read every
2 s until one more summary is there (`recapWaiting`, 2 minutes at most). Nothing is stored by the server: the
transcript is the history, so a closed session keeps its summaries.
On a narrow screen (820 px and less, the `@media` block of `app.css`) the detail is built for reading the answer and
replying: the context column starts folded (`cc.prompts` unset), so the history fills the height between the header
and the reply box and is the only thing that scrolls; the sheet is folded with "details" (`#head:not(.more)`), what
the session waits for stays visible; the reply box is hidden while the session is blocked on a dialog
(`#compose.dlgwait`), which is answered in the panel above. Labels too long for a phone end with a `.wl` span, hidden
there.

**`@` file mentions** (`mention.ts`; page `atAttach`, in the reply box and the mosaic box). `GET
/api/mention-files?id=<session>&q=<typed>` (a read, remote allowed, relayed to a peer; answered outside the action
queue) lists the folder the server holds for that session (`Meta.cwd`), never a path the page gives. `MentionIndex`
keeps, per folder and for 30 s, what `git ls-files --cached --others --exclude-standard` says there (run without a
shell, 8 s at most; `parseLsFiles`, pure) or, outside a repository, a bounded walk; names only, never a secrets file
(`secretPath`). A stale list is answered as it is while the next one is read. `withDirs` (pure) adds the folders,
`mentionRank` (pure) ranks for what is typed: exact name, start of the name, name containing, path containing,
letters in order. Page side, `atState` (pure) finds the mention being typed before the caret and `atPick` (pure)
what replaces it (quotes around a path with a space). The menu's key listener is registered in capture, so it comes
before the prompt recall (↑ ↓), the commands menu and the send (Enter); with nothing to offer it takes no key.

**Colours in a prompt box** (`hlAttach`, called by `slashAttach` — the reply box and the grouped message —, by
`mosaicReplyBox` and by the "New session" form, which hands it the commands of the chosen folder). The box
stays a `textarea`; at its first draw once in the page it is wrapped in `.pwrap`, its text turns transparent and a
layer behind it (`.phl`) draws the same text in colour. `promptMarks` (pure, `prompt-hl-page.test.ts`) gives the
passages — command of the list, name being typed, unknown name, `!` line, `@` mention, address, backticks,
keyword — and `promptParts` (pure) the pieces to draw. `promptGhost` (pure) gives the grey text drawn after the
end, only while the caret is there: the end of the command name Tab will complete (the highlighted line of the
commands menu, where the box has one: `menu` in the context) and the arguments the command expects. A built-in
command may carry `choices` — the first arguments written as they are in its hint (`c` in `BUILTINS`,
`commands.ts`) — and `closed` when it accepts no other (`cx`): `argState` (pure) reads the first argument against
them, for the colour (known, or refused by a closed list), the ghost text and Tab. **A command whose hint changes
needs its `c` updated**; a wrong `cx` would flag a valid argument. `promptMarks` takes `refs` — the tickets
connector (`data.tickets`) and the GitHub repository of the session's pull request (`prBase`, pure) — to mark a
ticket reference and `#123`; `markUrl` (pure) gives the address a passage opens. The layer takes no pointer event:
the box's own Ctrl+click reads the caret it just placed to find the passage. `sendNote` (pure) mirrors `submitLine`
(`actions.ts`) to say, in the corner of the box (`.pnote`), the length of the line the server will type and the
line breaks it flattens; a context gives `sent` when attachments add to the text, `max: 0` for a box that is not
typed into a session. **A change to `submitLine` or to the 4,000 limit of `send` needs `sendNote` / `SEND_MAX`
updated**; a test compares the two lengths. Font and padding are copied from the box (`fit`), so **no
rule of `.phl` may change the width of a letter** (no bold, no padding on a span), or the caret drifts from the
text. The layer follows `box.value = …` itself (a `value` property on the element), since many places write the
box without an event. The wrapper takes the box's place in its row: flex rules of the box go on `.pwrap`, and
`slashBox` puts the menu after the wrapper.
Its "files and deliverables" section (`outsDraw`) lists the files the session wrote and the pull requests it
created, from the indicators; a file that `/api/files` finds (in the session's folders, or anywhere for an absolute path the session wrote
or named) is a link, the others stay plain names. In the column a file takes two lines (`outParts`, pure): its
name alone with the time, then its folder, cut from the left so that its last segments stay readable; the header
block keeps one line per file (`outName`). In the column the list is drawn again only when it changes, so that it keeps its scroll position.
Its "steps" section (`stepsDraw`, above the prompts; a foldable block of the header when the column is not beside
the history) draws the session's own task list when it has one (`it.tasks`, `taskRows`, pure: ✓ completed, ▶ in
progress, no number, no link to a message; a task with a detail opens on a click on its description, its pills —
`taskLinks`, pure, a link only for an http(s) value — and the unfinished tasks it waits for; the one in progress is
open unless folded by hand), else `it.steps`: one line per item, ✓ on those a prompt launched, ▶ on the one the current suggestion
points to (`planRows`, pure), and a button that scrolls the conversation to the message holding the list when it is
loaded (`stepsMsg`). The title of the step also follows the suggestion wherever it is shown — detail, list row,
mosaic tile — only when `steps.for` is the text shown (`stepHint`, pure), and the outline entry of the prompt that
launched it (`stepsLaunched`, pure, by the prompt's time). The page parses neither lists nor references: the server
does (`steps.ts`).
Its prompt list follows the view: the last prompts of `history.jsonl` beside the screen; beside the conversation, an
outline of the loaded conversation (`promptOutline`), each entry scrolling the history to its message (`data-ci`,
the rank of the message in `conv.items`).

The 🤖 screen opens on the **requests** (`inboxSection`), sorted by who has the ball (`inboxOf`, pure): what waits for
the user, grouped by the expected action, oldest wait first, each row with its action one click away (it opens the
detail on the order's form, `openRunWith`; nothing is sent from the row); what the launcher works on; what the user
answered (`givenRows`) with where the request stands now; then the rest, folded. It is built from the items of the
list (`runGroup`), so the screen and the list cannot disagree. Each row says who made the request and how long ago (`originText`, pure): `requester` and `askedAt` of the run, which `request-origins.ts` reads from the ticket (`modules.tickets.lookup`) once per open request, one at a time in the background, on the main server only — the view never waits for it. Under them, the chaining panel (`chainSection`): the
stages of a request with who triggers each, a sentence saying where a request waits for the user with the current
settings (`chainSummary`), and a switch per setting, confirmed with what the choice changes (`MODE_FR`). The detail's
header uses the same settings to say what follows the user's action without them (`chainAfter`). The list keeps a request that waits for the user past
midnight (`shownRuns`), with all its runs; so does a request the launcher has in hand (`view.ball`) and the one open
in the detail, which therefore always shows the view the server just sent. "Set aside" (`mosaicDismiss`, the same browser-side store as the mosaic)
takes a request out of the list and the mosaic until something changes; the 🤖 screen keeps it, folded, with "Put
back" (`runGroup().aside`). The launcher's own status (health, errors, runs) comes below.

The detail of a launcher request (`renderRunDetail`) reads from the most useful to the most detailed. Its header,
redrawn on every tick, is about the request, not the run shown: its stage, its pull request, then one sentence saying
who has the ball and what to do (`guideOf`, pure: the words for the view's `todo` and `ball`, plus what only the page
knows — cards, a subject taken over in a session), and the delivery band. The state is said once: the delivery band
is left out when the "your turn" sentence already says it (`bandEcho`, pure — an open pull request under "approve
the PR" or a refused delivery, "no fix ready" under an awaited go-ahead, answer or scoping, "nothing to fix" or
"manual action" under the matching order when the band names no kind the sentence does not), and "The launcher
says" is left out when its words are already on screen (`saidEcho`, pure: every word of four letters or more, or all
but one when at least four match). A band that says something else stays: delivery requested, under way, failed or
done, flags, settings to set, a request carried by a session, cards left open at delivery. The header (`#head`)
stays on screen while the area scrolls (`fitRunStick`, run by a `ResizeObserver` and on scroll; `runStick`, pure:
a header taller than 40 % of the area does not stick). The orders (`#orders`) do not stick, and are not moved into
the header either, which is redrawn on every tick and would wipe an instruction being typed. Stuck under the header
they took 118 px more, which left 317 px to the conversation in a 720 px window. Instead, once they have scrolled
under the header (`ordaway`, set by `fitRunStick`), the line of the "your turn" sentence shows a **shortcut**
(`.gacts`): the expected order — or the one whose form is open — and a button counting the others (`orderProxy`,
pure, fed with the buttons of the orders' main row, `.actions.omain`, read by `orderBtns`). A click (`ordersGo`)
scrolls the orders back under the header and clicks the real button there: the form is the one of `#orders`, never a
copy. The shortcut's room is reserved at all times (`visibility`), so showing it does not change the header's height
and nothing jumps. Nothing sticks in the phone layout, which has no shortcut. One function says how
much is stuck at the top, `rdStuck`: the bottom of the sticky block (`#head` and `#rdtabs`, each
counted only when its computed position is sticky), in the unit of a sticky `top`, that is from the inner edge
of `main`, under its top padding. The runs column (`railStick`) and the conversation (`runStuck`, which adds
the top padding since the box is measured from the edge of `main`) both read it, and `fitRunStick` places them
again as soon as it changes; something else that sticks is added to `RD_STUCK` and nowhere else. `--rdtop` on
`main` is the `top` at which header and orders end, for a style rule that makes a block stick right under them.
`watchRunStick` runs at the end of the body rebuild and measures nothing there (see the trap below). The flag and tracking blocks, redrawn
with the header, sit under it in `#headx` and scroll away. All of it is tested in `page-head.test.ts`. The body,
rebuilt only when the run shown changes, follows: the orders (the one the request waits for stands out), then **four
tabs** (below): what to read before deciding, the **timeline**, the request itself (`fillRequest`), and the run
shown — its cost, its banner, "Resume in a tab", its files and its conversation. "Resume in a tab" opens a session that is another item of the list than the request (its key is the
session id, not `hd:<n>`): the page shows it by itself once the state lists it (`runOpenStep`, pure), unless the user
went elsewhere meanwhile or 90 s passed. Beside it, "Take over in a fresh session" (any finished run of a request)
resumes nothing: it opens the new-session form prefilled by `runTakeover` (pure, `run-takeover-page.test.ts`) — the
request and its title on the first line, then the folder of the run shown — so that the starters of that form apply
to the subject; a starter put in front keeps that first line as its subject and the proposed branch name comes from
it. Nothing is launched from there and the launcher is not told: the request keeps its stage. The machine's
`modules.launcher.takeoverNote`, carried by `/api/launcher`, is added to that message and to the other prefilled
takeover messages (dropped or failed development, delegated action, proposed setting, refused delivery) by `withTakeoverNote` (pure):
what the session must report, and how, is the machine's business, not the page's. The form sets the tag
`fonction: reprise-demande`: while a session that carries it and cites the request is open, the request reads "taken
over in a session" instead of "your turn" and links to it (`takeoverSession`), as for a reopened conversation.
When the diagnosis concludes to a manual action of kind `config` (`view.fixKinds`), the "Control" block offers
"Apply the configuration update as proposed" first: the same prefilled form, with `configApplyPrompt` (pure) — the
click is the go-ahead for that one change, the session dry-runs it, applies it, checks it, and stops whenever the
proposal, the current state and the dry run do not agree. A new version of a form's script counts as a setting: when
its tool has no dry run, reading the version in force and publishing with it as the lease stand in for one, and the
way back is to publish the previous version again. The session sends no message. It closes the request itself, without an
announcement, once it has seen the setting take effect (not merely read its value back); it leaves it open when another
question on it still awaits an answer (tag `fonction: reglage-applique`, one of `TAKEN_FN`). The launcher is not told.
The session's sheet shows the way back (`sessionRequest`, pure; `ticketLink`): on the line of its tags, the request's
reference as a link to the ticket (module `tickets`) and its stage with the launcher, which opens the request in the page.
The link itself is core: without the launcher, `ticketLink` shows the ticket the session cites (`sessionTicket`: its current topic, `topicHd`, which ignores
messages typed by another session and broadcasts, the same text typed in several sessions within minutes; then title, name, tags, last prompts; failing all that, the ticket of its latest
business validation); the
launcher only puts its own request first and adds the stage.

**One wheel for the conversation of the run shown.** The conversation pane (`convPane`, shared with a session's
detail) keeps its own scroll: "↓ end", staying on the last message of a live run, "load older" and the position kept
per tab all read the scroll of `.convlist`. Left at its default height (`--paneh`, tuned for a session's detail) at the
bottom of a page that already scrolls, it made two scrolls to fight with. In this detail `runConvFit` (called on every
draw and on a window resize) gives the box at most the visible height of the page — `runConvRoom`, pure: the height
of `main`, minus what stays stuck at its top (`runStuck`: the sticky block as `rdStuck` measures it), minus
its bottom padding (`#conv.fillv`, `--convh`); a short conversation stays short, and under 240 px the default height
is kept. So once the page is scrolled to its end the box fills the window. The wheel is routed by a capture listener
on `main` (before the core's relay for panes at an edge, `PANES`): downwards over the conversation, the page scrolls
first until the box sits under the header (`runConvWheel`, pure), what is left of the notch goes to the list; upwards,
the list scrolls to its start, then the core's relay scrolls the page. The same listener passes the wheel on to the
page when the file shown (`pre.lview`) is at one of its ends. "Conversation ↓" in the run's head brings the box
there (`runConvGo`), "↑ request" in the conversation's bar goes back to the top of the page. Tests:
`run-conv-page.test.ts`.

The sticky header of a session's detail (`#dstick`) holds the name, the state line (state, folder, model, context) and
the actions on one line when the area is wide. When they do not fit — a long title — `fitStick` moves the state line
to a second line (class `two`, the layout of narrower areas) instead of letting it be clipped; `stickTwo` (pure) decides,
with some slack so that the line does not flip at each tick.

**The header stays two lines high.** Outside the phone layout the row of tags, pull request, ticket and "details"
(`.hrow`) lives in the sticky header too (class `hin`), on one line: the second line when the header is on one, after
the state on the second line otherwise (`.sl2` holds both). `fitTags` hides the tags that do not fit behind "+N"
(`tagsKept`, pure, says how many stay); when the state itself no longer fits beside the row, the row takes a third
line (class `wrap2`). "details" (`cc.headmore`) unfolds everything: every tag, the other pull requests (counted on
the link while folded), the full line saying where the session comes from — folded, a pill says it (`originPill`) —
and the path, pid and id. On the phone the row stays in `#head`, which scrolls. The options of the conversation
(`.convbar`) sit on the line of the view tabs, and the verb and timer of a working turn go to the title of the
"Running" block under the conversation (`#clivebusy`) when it shows, instead of a line of their own above the reply
box (`#cbusy`).

**The header folds to one line.** Where the conversation fills the room between the header and the reply box, scrolling
up in it folds the header to one line — name, state, actions (`#dstick.hfold`; `headFoldScroll`, and `headFoldStep`,
pure, with two thresholds so that it does not flip) — and coming back to the end unfolds it; the list keeps on screen
what it showed (`headFoldSet` moves its scroll by the height gained or lost). A click on the name unfolds at once and
holds it until the end is reached again. Reading mode (`z`, the "reading" button of the view tabs, `cc.reading`)
keeps that fold whatever the scroll and hides the context column (`.rdg`). Neither applies to the phone layout, nor
the automatic fold when the page itself scrolls.

**An answered card no run followed.** The stage alone would keep saying "your turn — decide what comes next" after
the user has decided on a card. `decisionTodo` (pure) reads the latest answered card and what followed it
(`afterDecision`): under an hour with no run, the launcher has not read it yet (`pending` — no "your turn", in the
list as in the header); past that, the answer went `unapplied`. `decidedHolds` says when this replaces the stage's
"your turn": always for "next step to decide", and for a go-ahead, a closing or a manual action only when the card
states what its options expect (`effect` on an option: `close`, `go`, `none`; `hd` when it bears on another request —
see `cards.ts`). A card of `kind: flag` is not in the ticket: the launcher holds it itself once a delivered pull
request leaves its feature flag off in production. The page only names it (`CARD_FR`, `DECIDED_FR`, the "your turn"
pill of `runTodo`, the `flag` phase of the run the launcher writes for it) and the notification says a flag is left to
turn on; the server turns nothing on and knows no flag tool. A card of `kind: script` follows the same path, for a
delivered script whose new version still waits to be published. **Each answer has its own follow-up.** A
request often carries several of these step cards at once, answered seconds apart. `decisionRuns` (pure) keeps, for
an answer, the runs of its own card (phase `flag`, `kpi…`, `script…`; every other run for the other cards), so
`afterDecision` no longer takes the first run started as the follow-up of all of them. The banner shows the earlier
answers of the same episode in full under the latest one (`decisionsShown`, pure: less than a day before it, three
at most), each with what followed it (`decisionSuite`, pure); a run that ended `failed` says so, for the latest
answer too. Before that only the latest answer said what had become of it: a refused flag went unseen as soon as
the tracking-board card was answered after it. A stage with no "your turn" at all (a request in production that an answer reactivates) is held too
while the answer is `pending`: the header says the launcher has it instead of "done", and the requests screen lists it
with what the launcher works on (`answered`). The header then recalls the decision, the order it expected stands out, and its text is offered in
the form (note to the requester, instruction of the go-ahead, first message of the session). Requests the answer
cites (`decisionRefs`: an option's `hd`, or a ticket reference in the text, `citedIds`) are followed too: their first run since the answer
shows under the decision (`decisionElsewhere`).

The timeline (`renderTimeline`) is one vertical thread, newest first: the request's runs (a click shows that run,
in its tab), what the user answered from the page (`given`), and the request's exchanges (`hdExchangeRows`), with the time
that passed between two rows when it exceeds 30 minutes. `requestTimeline` (pure) merges the three; a `go` run that
follows a go-ahead given from the page is the same action and is not repeated. Filters keep one kind; the choice is
remembered by the browser. It is redrawn only when its content changes, so an unfolded exchange stays open.

**The path of a request, in a column.** The body of the detail is `#body > #rdcols > #rdmain + #rdrail`
(`railWrap`): `#rdmain` holds everything the body held, in the same order, and `#rdrail` the request's runs and
what the user gave from the page, newest first, with the long waits between two rows and the total (runs, cost,
time) as its title. `railRows` (pure, `page-rail.test.ts`) turns the rows of `requestTimeline` — called without
the exchanges — into plain rows and folds the older ones (`RAIL_SHOWN`), never the run shown. A click on a run
selects it as the timeline does, then `railReveal` scrolls `main` so that the "Run shown" block sits at the top
of the visible area; it does so again for three seconds, because the run's note, read when the run opens, rebuilds
the body, and it stops at the first wheel, click or key. The column is sticky in the scroll of `main`, under the
sticky block (header, and tab bar when it sticks): `railStick` reads it from `rdStuck`, `railPlace` sets the column's `top` and `max-height`,
nothing assumes a height. It is redrawn only when its signature changes (`renderRail`, called on every tick),
keeps its own scroll, and is left alone while text is selected in it. The style sheet shows it only when `main`
is at least 780 px wide inside (a container query, so the phone layout and a small window with the list open never
get it), and `renderRail` removes it (`#rdcols.norail`) for a request with a single row. `railOn` says whether it
is on screen without measuring anything: it runs while the body is being rebuilt, when `main` holds only its first
elements, and a forced layout there would drop the scroll of `main` to zero (a click on a run file sent the user
back to the top). The width comes from `--rdwide`, set by the container query and read after the build by
`railPlace` (`rdWide`); for the same reason `renderRail` reads neither its scroll nor the selection while the
column is empty. The timeline follows: with the column, no "shown" tag, and the filter defaults to the exchanges (`tlPick`, pure) — a filter the browser remembers always
wins, and "All" stays the default when there is no exchange or no column. The rules the style sheet wrote for the
direct children of `#body` (file buttons, file view, actions) are repeated for those of `#rdmain` and of its panes
(`.rdpane`).

**The tabs of the detail.** `renderRunDetail` still builds the main column as one column; `rdPanes` then moves
everything that follows the orders (`#orders`) into one of four panes (`.rdpane`, `data-pane`) under a tab bar
(`#rdtabs`), all inside `#rdmain`: `RD_PANE_OF` maps a block's id to its pane, and anything it does not name
belongs to the run shown. The orders, and what precedes them, stay visible on every tab. A pane that is not shown is
only `hidden`: each block keeps its id and its own redraw (`fill…`, each behind a signature), so a typed question,
an unfolded exchange and the conversation stay as they were; a note loaded in a hidden pane gets its height when its
tab shows, and the conversation is fitted again (`rdApplyTab`). `rdPanes` runs inside the body rebuild and measures
nothing (the trap above). The panes: "To decide" (`#rddec`, then the question to the diagnosis and the two full
texts, `#askx`, `#diagx`, `#devx`), "Exchanges" (`#hdx`, `#tl`; the tab carries the number of exchanges), "The
request" (`#hdr`), "Run and conversation". `rdTabOf` (pure) picks the tab when a request **opens** (`rdOpen`:
another screen or another request was shown): "To decide" when the view's `ball` is `user` and a run wrote something
to read, the run while one is running, otherwise the tab last chosen for that request in this window (`rdChosen`,
kept in `sessionStorage`), and failing that "To decide" if there is something to read. While the request stays on
screen the tab changes only by a choice (`rdShowTab`): a click, ← → on the focused tab bar, or picking a run — a row
of the column or of the timeline, `openRunAt`, the run of a decision or of a delivery, a card's link (`rdOpenRun`) —
which shows "Run and conversation" **before** `railReveal` scrolls to it: a hidden pane has nothing to measure, and
`railReveal` does nothing while the run's pane is hidden. The `h` shortcut shows that tab, then brings the
conversation under the sticky block as "Conversation ↓" does (`rdConvShow`). The address carries the request, not
the tab. The tab bar sticks under the header and the orders (`.rdstick`, `top: var(--rdtop)`, counted by
`rdStuck`) only while the whole sticky block stays under 45 % of the area (`rdTabsStick`, pure, applied by
`fitRunStick`): in a low window it scrolls away with the content. A tab chosen while the bar is stuck brings the
top of the new pane right under it.

**"To decide"** (`fillDecide`) holds up to four cards, each only when its source exists: the last finished review
(`reviewRecapOf`, pure: its verdict by `runVerdict`, and the start of `review.md`, else of its note), what the pull
request changes (the description `devRecapOf` picks, plus the files and lines of a diff — `devDiffOf`, pure: the
`pr.diff` a later review received, else the development run's own `diff.patch`; `diffCounts`, pure), the diagnosis
(`diagRecapOf`, here even when its run is the one shown) and the latest exchange. The three run cards come newest
first, so that after a rework the description precedes the review that came before it. Nothing is summarised: a card
shows the **beginning of a file a run wrote**. `mdStart` (pure) splits the text into sections at its headings (`#`,
a line that is bold from end to end, a rule), takes the first section with substance (120 characters: a pull-request
title or a greeting is not one) without its heading, and caps it at 6 non-empty lines and 1,000 characters — cut
between two lines, or at the end of a sentence when the first line alone is too long; with no section long enough it
takes the whole text without its headings. A launcher note is HTML: `htmlMd` (pure) turns it into plain markdown
first. The "last exchange" card is left out when it only repeats the diagnosis card (`echoOf`, pure: a 60-character
passage of the exchange, letters and digits only, found in the note) — the note of a diagnosis posted to the ticket
is its last exchange, and the same text showed twice. Each card links to the whole text: it unfolds `#devx` or `#diagx` below and brings it under the sticky block,
or opens the file in its run. The texts are read once through `/api/launcher/file`, in the caches `fillDevRecap` and
`fillDiagRecap` already use (`devTexts`, `diagTexts`; `decTexts` for the review and the diff, of which only the
three numbers are kept).

In "To decide", under the cards and whatever run is displayed, the detail shows what was developed
(`fillDevRecap`), folded like the diagnosis recap next to it and kept open for a request once unfolded (`devxOpen`): the pull-request description the last finished development run wrote (`pr.md`, else the copy a
review run received, `pr-body.md`) and, folded, that session's last message (`result.md`). `devRecapOf` (pure) picks
the run from the file names the state already carries; the texts are read once through `/api/launcher/file`.

In the conversation of an automation pass, each first-level entry of a list Claude wrote carries a « ＋ »
(`topicButton`, drawn only while `mdTopicSrc` is set by `convItem`): it opens the new-session form prefilled by
`passTopic` (pure) with the entry, its sub-entries and where it comes from (pass folder name, file names, session
id). Nothing is launched from there, and the page knows nothing about what an automation reports.

A tile leaves at the click: "Seen", "Launch" and a reply written in the tile take a few seconds (the action queue,
the typing into the terminal), so `mosaicLeave` hides the tile at once and makes the request behind, one send after
the other (`mosaicQueued`). Refused or failed, the tile comes back and the bar says why, naming the session; done, it
stays hidden until the state received no longer carries it — 15 s at most — and a tile that changed since the click
always shows (`mosaicLeft`, pure). Kept in that window only. A dialog option, Esc and "All recommended" leave the
same way (`mosaicAnswerGo`): the tile comes back as soon as the screen read shows another dialog with options — the
next question — (`mosaicLeftAsks`, pure), or when nothing was sent because the dialog had changed.

**A gesture shows at the click** (`ahead` in `page/app.js`). A gesture whose effect is known beforehand used to wait
for the action queue before anything moved on screen. `ahead(key, apply, send)` applies it at once to the state the
page holds, makes the request behind, and applies it again to every state received (`aheadStep`, called by `tick`
right after the state is adopted) until the server shows it by itself: 15 s at most after its answer, 90 s without
one. Refused or failed, the mark is dropped, the bottom line says why and the state read again puts the screen back.
A mark is `{ apply(state) → true when it had to change it, at, done }`; two gestures on the same thing share a key
and the last one wins. The appliers are pure and tested (`ahead-page.test.ts`): `aheadSeen` (seen / unread, guarded
by the `statusSince` of the click so that a new turn is never hidden), `aheadSnooze`, `aheadHold`, `aheadPoint`,
`aheadWait`, `aheadTag`, `aheadEntry` (an entry of a table of the state: `delegations`, `relaunchLater`). They look
for the session on its own machine (`aheadSession`, `aheadHost`: the state, or a peer's `sessions` and `host`).
Covered: opening a session, which marks it read (`select`: after `chainNote`, which keeps the tile as it waited,
and inside the rendering `select` does itself, hence `AHEAD_OPEN`, a feed that draws nothing), "Seen" and "Mark unread" of the detail, "all seen" of the list, put off and its cancelling, holding a
suggestion about to start by itself, the gestures on points, closing a Teams wait, tags, the delegation mandate, the
restart at the end of the turn, a dismissed launch alert, the restart plan removed, the pre-restart list dismissed.
Not covered, on purpose: what types into a terminal or opens something (send, keys, mode, close, restart, handoff),
whose outcome only the server knows. A new gesture of that kind goes through `ahead` with its own applier, never
through `await post(...)` followed by `tick()`.

A module screen has a read of its own, so it gives `ahead` its feed as last argument: `{ marks, state(), draw(),
load() }`, and calls `aheadStep` itself on each read it receives. Four of them do, for their "Seen": the Teams
conversations (`chatsAhead`, `aheadChat` in `page/teams.js`: one conversation, a channel, every channel or
everything, as the server's `channelSeenTargets`; a message newer than what was shown stays to look at), the
automations (`autoAhead`, `aheadAutoSeen`), the Notion tasks (`notionAhead`, `aheadNotionSeen`) and the tasks
without a terminal (`htAhead`, `aheadTaskSeen`: stepped on each machine's read in `htRead`, a mark waiting for the
read that carries its task).

A session tile carries actions of the detail (`mosaicActButtons`): the list is `actionsFor`'s, so the rules, the
greyed-out reasons and the gestures (`ACTION_RUN`, with their confirmations) are the detail's. `mosaicActions` (pure)
picks which ones and where: `✕` (close) in view, the others in a `⋯` menu, "Later" first. Those that open a form of
the detail (new session, message to another session, transfer) are not offered. "Later" leaves by `mosaicLeave`; a
session being closed (`closingOf`) has no tile, and gets it back if the close fails.

The mosaic reads `/api/screen` for the sessions blocked on a question only, one after the other, on the 2 s tick,
to show their dialog in the tile. A click on an option reads the screen once more and sends the key only if the
dialog is still the one shown (`mosaicSameDialog`); the server then checks the option's text again (`expect`).
An option's text alone does not name a dialog ("1. A", "1. Yes" read the same on the next question): every answer
sent from the page, detail or tile, also carries the lines of the question it showed (`also`, `dialogAlso`), and
`/api/keys` types nothing unless each of them is still on the screen. A line holding a countdown (a permission
request that Claude Code will block by itself "in 1:14") changes every second: `parseDialog` reads it apart (`tick`),
out of the question, of `also` and of the dialog's signature, and the panel updates it in place.
A menu is one panel as long as its footer holds (`menuSig`): its body is updated in place. And the panel is never
rebuilt while a press is under way inside it (`pressHolds`): a button replaced between press and release gets no click.

**Side question (`/btw`).** Claude Code writes neither the question nor its answer into the transcript: they live
in a frame at the bottom of the terminal until Esc (layout in `server/src/btw.ts`). `parseBtw` (pure, page) reads the
current question, the answer without its indent, `pending` while "Answering…" shows, and the scroll arrows;
`renderDialog` shows it before any dialog or menu, so the detail re-reads the screen every 500 ms while it is open.
While the frame is open the session reads `waiting`; opened over a running turn it may read `busy`, and `/api/keys`
then accepts Esc, Up and Down with the expected text `Esc to close` only when `btwOpen` (pure, server) sees the whole
frame at the bottom of the screen: the words alone can sit in a conversation, and an Esc there would stop the turn.
The mosaic reads it the same way: `mosaicScreen` returns `{ btw, sig }` before any dialog with options, and
`mosaicBtwBox` draws the tile (Copy; Close goes through `mosaicAnswerGo`, so the tile leaves and the screen is read
again before the key). Its ↑/↓ go through `mosaicBtwScroll`: the tile stays, the screen is read before the keys (the
frame still open) and after them (the part of the answer now shown). Waiting sessions are read there, as for dialogs,
and busy ones that carry `btw`: the screen read of `busyFix` (every 3 s for the whole turn) also notes
`btwOpen`, and the state carries `btw: true` while it holds for the current status (`btwOf`). A waiting session's
file only says `waitingFor: "dialog open"`: `waitBtw` reads its screen 1 s after the status changed, once more 3 s
later if the frame was not drawn yet, and every 3 s while the frame is seen: a question the turn asks while the frame
is open stays hidden under it (`waitingFor: "input needed"`), and closing the frame then leaves the status as it is.
Without a frame it reads no more (opening one changes the status; typing `/btw` into an open dialog does nothing). It
sets the same `btw`; `btwOverDialog` (page, pure) tells a question waiting under the frame. The page's `stateText` then says "/btw side question open" in the list, the mosaic and the detail.

After several questions, Claude Code shows a recap ("Submit answers" / "Cancel"). With `ui.autoSubmitAnswers`, an answer clicked in the page (detail or tile, never a key of the pad) is followed by
`submitAfterAnswer`: it reads the screen until the recap shows and sends its first option by the ordinary path.
`reviewSubmit` (pure) recognises that recap only, with every question answered; any other key sent to the same
session meanwhile stops it.

"★ All recommended" (detail and tile) answers several questions with the option marked "(Recommended)": `recommendedPlan`
says which, `answerRecommended` reads the screen before each key and stops on anything but the next unanswered question
of the same call (`asked.id`). The question on screen is matched to the transcript's by its options; its rank gives
its tab, and a tab already answered is left alone (`recommendedStep`, pure).

The terminal screen of the open session (`/api/screen`) is read on the same 2 s tick, every 500 ms while a dialog or
menu is open in the detail, and right after a key is sent, at short intervals until the screen changes
(`settleScreen`). Keys clicked while a send is in flight are queued and sent as one call if they only move the cursor
(`navKey`); Enter and Esc are never queued, so that they cannot answer a dialog nobody has seen yet. The pause between
two keystrokes lives in the driver (`Gap` in `ConScreen.cs`), taken before a write, not after the last one.

The diff review (`?view=review&dir=…`, `renderReview`) is the only view with a target in its address: the root of a
worktree or of a session's repository. `review.ts` answers two front routes, outside the action queue: the list of
changed files for a scope (`branch`: `git diff <merge-base> HEAD` against `origin/master`, else `origin/main`;
`uncommitted`: `git diff HEAD` plus untracked files; `commits`: `git diff <c1>^ <c2>`, both taken from the branch's
own commits, never a revision typed by the caller), kept 3 s, then the unified diff of one file, which must be in
that list. The `last-turn` scope does not ask git (`review-turn.ts`): it reads the end of the session's transcript,
in growing chunks, back to the last `user` line that is not a tool result, then every `toolUseResult` after it that
carries a `structuredPatch` (Edit) or the `content` of a created file (Write), subagents included, and writes them
as a unified diff per file — one edit after the other, since the original file is no longer recorded for an edit.
Files written outside the reviewed folder are attributed to the worktree that holds them (`Worktrees.containing`,
`turn.elsewhere`): the page links to a review of that worktree and keeps the session it came from (`rvFrom`) as the
one whose transcript is read and who receives the comments, even though its own git folder is elsewhere.
Opened from a session (link, `v`, palette), the view first asks for that session's *places* (`/api/review/places`,
`review-places.ts`, pure): the scanned worktrees holding files it wrote over its whole life (`IndicatorReader.written`,
not capped like the list the page shows), the worktree whose branch carries its pull request (`Worktrees.ofPr`), and
its own git folder, last. It opens in the pull request's worktree if known, else where it wrote last, else in its git
folder (`rvPlacePick`, pure; a place picked by hand is kept for the session in the tab), and a row of places switches
between them. A session started in a shared worktree or in the main checkout usually works in a worktree it creates
next to it: its git folder alone showed an empty diff, or another session's branch. When a written file has no known
worktree, the worktree lists are read again once (`Worktrees.freshen`), since the background pass only lists every
five minutes. A session whose git state is not read yet still opens the review, on its places alone
(`openReviewFor` in the page). A pull request whose branch no worktree carries any more (merged and cleaned up) is still a place,
`gone`: `/api/review?dir=<main folder of its repository>&pr=<number>` reads it from the repository's git objects,
`branch` and `commits` scopes only. Its head and base commits are the ones the pull-request scan recorded
(`Worktrees.prOf`, from `gh pr list`), never a commit given by the caller; the start is the merge base with the
recorded base commit, else with the main branch — a pull request merged with a merge commit has its head *inside* the
main branch, which no longer says where it started. No network: when the head commit is not in the local repository
the view says so. Git runs with `--no-optional-locks`, `--no-ext-diff` and `--no-textconv`: nothing is locked and a
repository's configuration cannot make the server start a program. The folder is accepted only if the worktree scan
knows it (`Worktrees.known`) or if it is the top folder of a session's git state (`gitState`). The page parses the
diff itself (`rvParse`, pure) and does not poll: the reader keeps their place, "Refresh" reads again.
Review comments need no route of their own: they live in `localStorage` (`sd.rv.<folder>`), each with the lines it
quotes (`rvAnchor`), found again in a re-read diff by line numbers and text (`rvLocate`; otherwise *stale*). Sending
builds a Markdown file (`rvMarkdown`), posts it to `/api/upload`, then sends one line through `/api/send`, whose
safeguards apply; the comments are dropped only once that send is accepted.

## History you will meet in the code

The Node server is a port of an earlier PowerShell server (`legacy/sessions-dashboard.ps1`), which is **not in this
repository**. Some comments still name the PowerShell function a piece of code was ported from (`Get-BusyFix`,
`Invoke-Send`…); `util.ts` reproduces some PowerShell and .NET quirks on purpose, and the parity tests pin that
behaviour. Do not "fix" such a quirk without checking the tests and the page. The code still falls back to a
`legacy/` folder when one exists (`config.ts`, `test/helpers.ts`, `guard.mjs`); leave those fallbacks alone.

## Shipping

- Branch, pull request, CI (`tests` on Windows, `tmux` on macOS and Linux, `garde` = guard + gitleaks). The guard also checks the pull-request
  title; the description and commits are the author's responsibility.
- Deployment to a machine is `server/watchdog/Deploy.ps1` from a clean, pushed clone (README, "Running it at
  logon"). **A machine with `Auto-Update.ps1` installed deploys `main` by itself once its checks are green**: a merge is
  a release to that machine, a few minutes later. The `green` job of the `tests` workflow moves `deploy/green` to each
  green commit of `main`; machines follow that branch by `git fetch` every 5 minutes (README, "Keeping machines up to
  date"). Do not push to `deploy/green` by hand: what it points to is deployed.
- An agent merges its own pull request once the checks are green, follows the release and removes its worktree
  and branch, without asking: the conditions and the cases where it stops are in `CLAUDE.md`, "Shipping without
  asking".
- After a change to `server/watchdog/`, run its PowerShell tests (`deploy-plan-tests.ps1`, `watchdog-tests.ps1`).
