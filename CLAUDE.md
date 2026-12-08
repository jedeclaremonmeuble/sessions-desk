# sessions-desk — working rules

This repository is private on GitHub: only people invited to it can read or clone it. It is written to be
published, so the rules below still hold: write everything here — files, pull-request titles and descriptions,
commit messages, comments — as if anyone could read it.

- **No internal references.** No name of a colleague or customer, no real ticket number, no company or internal
  tool name, no path from someone's machine, no internal document. The `garde` CI job checks files and the
  pull-request title (`node server/scripts/guard.mjs`); descriptions and comments are the author's responsibility.
  The rules of the session tagger live in the machine's configuration (`tagger` section), not in the repository.
- **No credentials, ever**: no token, password or key, in any file. `gitleaks` reads every file.
- **Nothing machine-specific in the code.** A path, an address, a team or a person's name comes from the machine's
  configuration (`~/.claude/sessions-desk/config.json`, `server/src/modules.ts`), never from a default value. An
  integration only one team has is an optional module, off by default.
- **No release announcement.** This tool has no business users to notify: do not write or suggest an announcement
  post (chat, email) after a fix or a feature. The merged pull request is the release note.
- **Test data is fictional**: ticket numbers like `HD-111111`, addresses at `example.com`.
- Source comments, test names and the interface are in French; the README and this file are in English.
- Tests never touch a real session: they open their own test consoles. Never start a test server on the
  production ports (8765 to 8768).

## Notion pages

A Notion page created from a session in this repository, with no destination named by the user, goes at the root of
the **General** teamspace (`notion-create-pages` with a `teamspace_id` parent; find the id with `notion-get-teams`),
so that the people working on the other machines can open it. Do not create it as a private draft.

Two exceptions keep the page private (`creation_mode: "draft"`), and the answer says so:

- the user asked for a private page;
- the page or its attachments hold personal data of clients (names, tax numbers, income, addresses...): the whole
  workspace sees General.

## Before changing code

Read `docs/ARCHITECTURE.md`: module map, where a session's status comes from, the HTTP route sets, the driver
protocol, tests, and the traps below in more detail.

- **Ports.** 8765 is the main server of a real machine (write allowed), 8766 its relay, 8767/8768 the read-only
  instance. Tests take a free block of four ports from 8831 up, in steps of 10 (`parity/harness.ts`; several runs
  can share a machine, each in its own worktree), the demo 8851. Anything else you start: another free port, with
  `--no-background` and a throw-away profile (`buildFixture()`).
- **Tests run one file at a time** (`fileParallelism: false`): the driver attaches to one console at a time. Do not
  turn parallelism on. `npm run typecheck` and `npm test` in `server/` before every pull request.
- **Page tests cut functions out of the page scripts** (`page/app.js` and one script per page module) by regular
  expression. A module's page code lives in a script of its own (`page/launcher.js`, `page/teams.js`,
  `page/deployments.js`, `page/automations.js`), served only when the module is on; a new call to it from the core
  needs its empty stand-in in the matching `page/<module>-off.js` (`page-syntax.test.ts` says which). The page scripts of optional
  modules are listed in `server/src/page-modules.ts`. Keep tested page functions pure and keep
  their signature line when you edit them.
- **A new route** goes in the route sets at the top of `server/src/http.ts` (actions, remote, never remote, module)
  and in `server/test/security.test.ts`. A slow handler blocks the queue that serves every action.
- **A new setting** goes in `server/src/modules.ts`, `config.schema.json`, `config.example.json` and the README; in
  `PROTECTED` (`config-edit.ts`) if it runs a program or widens access; in `restartKeys` (`config.ts`) if it cannot
  apply without a restart.
- **`legacy/` is not in this repository.** Comments naming PowerShell functions (`Get-BusyFix`, `Invoke-Send`…) and
  the PowerShell-like quirks in `util.ts` come from the port of an earlier server; the parity tests pin that
  behaviour. Do not look for those files, and keep the `legacy/` fallbacks in the code.
- **Merging is releasing.** A machine with `Auto-Update.ps1` installed deploys `main` by itself once its checks are
  green.

## Shipping without asking

The owner of this repository gives a standing go-ahead for the whole chain below. Do not ask for confirmation at
each step, and do not stop after opening the pull request: a finished change is a merged, deployed, checked on the
running page and cleaned-up change. This go-ahead covers this repository only.

It covers every kind of change to the files of this repository: code, tests, README, documentation, demo assets.
None of them needs a go-ahead of its own; the pull request is the record.

**An approved plan runs to its end.** When the user approved a plan, a list or a series of lots, carry out every
item, each one through the chain below, without asking between items. Stop on an item only if it raises a question
the plan left open; say which, and go on with the items that do not depend on it.

1. **Pull request.** Work in a worktree of your own, one per piece of work, never in the main checkout. When the
   change is done and `npm run typecheck` and `npm test` pass in `server/`: commit, push, open the pull request.
2. **Merge when the checks are green.** Wait for every check of the head commit (`gh pr checks <n> --watch`), then
   squash-merge. Nothing on GitHub refuses a red merge here, so the check is yours: `tests` and `garde` both
   green on the commit you merge, no conflict, no unanswered review comment. A red check is yours to fix and push
   again, without asking.
3. **Follow the release.** After the merge, watch the `tests` run of `main` until its `green` job has moved
   `deploy/green` to your commit (`git fetch`, then `git merge-base --is-ancestor <commit> origin/deploy/green`).
   If `main` turns red because of your change, fix it or revert it straight away, by the same chain.
4. **See it work on this machine.** A machine with `Auto-Update.ps1` installed deploys the commit by itself a few
   minutes after `deploy/green` moved (last decision in `%LOCALAPPDATA%\sessions-desk\auto-update.txt`). If it is
   not installed, or did not take the commit, run `server/watchdog/Deploy.ps1` yourself as the README describes.
   Then check the change where it shows: the running page, or the route it touches. Look, do not act on a real
   session to test. A change with nothing to see on a running server skips this step.
5. **Clean up.** Once `deploy/green` holds the commit, remove the worktree and the branch (local and remote) of
   that pull request, without asking. Only what this session created, and only with proof: the pull request is
   `MERGED` and its head commit is the tip of the worktree, the working tree is clean, no process runs inside.
   `git worktree remove` without `--force`. The merge is a squash, so `git branch -d` refuses: `git branch -D`
   is fine once that proof holds.

**The machine's configuration.** When the work needs it or the user asked for it, edit
`~/.claude/sessions-desk/config.json` without asking: copy the file next to itself first (`config.json.bak-<date>`),
then validate it (`server/scripts/check-config.ts`) and restart only if a `restartKeys` setting changed. A
`PROTECTED` setting (it runs a program or widens access) still needs the user's go-ahead.

Stop and ask instead when:

- going green would mean skipping, weakening or deleting a test, or a check fails for a reason outside the change;
- the change loosens a check (`.github/workflows`, `guard.mjs`, the secret scan) or edits this section;
- the user said in this session to wait, or the pull request is not one this session opened;
- a worktree or a branch is not provably yours and merged: leave it and report it;
- the step writes to a person (chat, email) or changes the repository itself on GitHub: settings, visibility,
  name, releases.
