# Even Keel

Formerly called Baton (Батон): that is how it is recorded in old commits, tasks and memory; the task key `BTN` and the `btn-*` branches stayed.

A dispatcher of Claude Code session chains. It takes a project's open tasks from the tracker, builds the order from `blocks` relations, starts a session on the first task and, when the task goes to Done, starts the next one. A web page shows the chain and, for each session, the stage, the current action and how full the context is.

The global rules from `~/.claude/CLAUDE.md` apply in full. Below is only what is specific to this project.

## Documentation

This file holds only the rules and traps every session needs. How things are built is in `docs/`; read your area's document first and, where it is a folder's index, the whole file of your subtopic:

| Document | Area |
| --- | --- |
| `docs/chain.md` | the chain: order, worktrees and slots, cleanup after Done, invariant 1's exceptions, unattended mode, state files |
| `docs/storage.md` | the state database `state/even-keel/` (PGlite): owner, tables, schema steps, imports, backup, readers outside the service |
| `docs/trackers.md` | the `src/tracker/` layer, the Huly, GitHub and Linear adapters, Claude Code plugins |
| `docs/ci.md` | the `src/ci/` layer, the Forgejo and GitHub Actions adapters, polling |
| `docs/machines.md` | the hub/machine seam (`MachinePort`, `src/machine/`); the link (`src/link/`) |
| `docs/sessions.md` | the agent CLIs, transcripts, the model by label, prompt assembly, limits |
| `docs/packages.md` | plugins and MCP servers of a project's set, keys, the MCP gateway, launch flags |
| `docs/browser.md` | the sessions' headless browser: engine, tools, profile, passwords |
| `docs/accounts.md` | account folders, sign-in and switching, the apps panel |
| `docs/web.md` | the interface, translation and message codes, live config, `dev:fake` |
| `docs/design.md` | how the page looks: tokens, shared blocks, the check of a screen |
| `docs/desktop.md` | the desktop app `desktop/`: bridge, installer |
| `docs/settings.md` | every setting and its levels |
| `docs/stats.md` | the `/stats` page |
| `docs/badge.md` | the README badge and its Worker |
| `docs/notify.md` | outside notifications: events, quiet hours, actions |
| `docs/reports.md` | reports of a project's day and week |
| `docs/tally.md` | the Tally collector and its database: sources, schema, views |
| `docs/service.md` | the service on Windows, Linux and macOS |
| `docs/releases.md` | branches, trackers, GitHub issues, releases and the CLI check |
| `docs/tests.md` | how to write a test, the unit suite's speed |
| `docs/guide/` | the public user guide |
| `docs/unverified.md`, `docs/verified.md` | behaviour never checked live; the log of every live check |
| `docs/posts/` | posts of Tally numbers with their `.sql`; drafts and author's notes stay out of the repo |

Behaviour without a way to check it live gets an entry in `docs/unverified/<area>.md` and a row in the index's "What to check first" table. Every live check — of such an entry, a "Проверка" task, a live run inside a task — gets a row in `docs/verified/<area>.md`; a checked entry moves there, never just deleted (the indexes' heads say how).

The public documentation is `README.md`, `docs/guide/` and `LICENSE` (MIT). A change of installation, a config key, an environment variable or behaviour described there edits the guide too; the README stays short and changes only when its short version stops being true. The guide says what a person does and sees, not how it is built, and has no task IDs: a detail goes into `docs/<area>.md`, linked. A page over 30 KB, a document over 40 KB (a test) is cut into subtopics, not squeezed.

**Where to write new things.** Here goes only a rule or a trap without which a session will go wrong in any task, in a line or two. How a feature is built, its routes, parameters and measurements go into the area's document (none fits — a new one and a row above) or into JSDoc. The hook and a test hold this file to 13,000 bytes; only the user may raise the ceiling. Documentation in the repository is in English.

## Stack

- Node.js 24 + TypeScript, tests — vitest. The interface is React + Vite in `web/`, built into `dist/web`; the client takes state types from `src/state.ts` — only types there, no `node:*`.
- The tracker is reached only through the `src/tracker/` layer, the agent only through `src/agent/` (`Agent`, `AGENTS`): the chain, the rules and the page know the neutral model, not Huly or Claude.
- Claude sessions are the `claude --bg` CLI or, per account folder, the same CLI through the Agent SDK, with a configuration folder per account (`CLAUDE_CONFIG_DIR`).
- Stats are Tally (`tally/`), run inside the service.
- The settings and projects are in the state database; a hand edit is `npm run storage -- config-export`/`config-import`. The service applies them and `.env` live, and a new setting must apply live too; a restart is only for a new version and a few start-only variables (`docs/service.md`). The address is `EVEN_KEEL_HOST`/`EVEN_KEEL_PORT`.
- A project's main branch is its `branch` key (`main` by default): never write a literal `main` into git calls or session prompts.

## Traps

- `claude agents --json` gives neither `pid` nor `status`, and `state` stays even for dead sessions. A live session is only a `sessions/<pid>.json` entry with a live `pid`.
- A Claude session of kind `sdk` is no daemon job and the `--bg` traps do not apply to it: route a session by `SdkSessions.knows`, never by the account's current transport.
- A Codex session between turns has no process: check liveness through `isLive`, never `pid` alone.
- `claude stop`/`claude agents` from a terminal do not reach the service's daemon (Windows session 0): `stop` prints "stopped" while the process lives on. Stop chain sessions through Even Keel or by killing the pid.
- The CLI keeps several keys for one folder in `.claude.json` (`d:/…`, `D:/…`, `D:\…`): compare paths only through `src/paths.ts`.
- A session inherits its daemon's environment, frozen at the daemon's start, with the `settings.json` `env` on top: a removed key stays until the daemon restarts (`docs/accounts.md`).
- Do not poll `/usage` more often than once per 5 minutes: 429 (`docs/sessions/limits.md`).
- Chain sessions get plugins and MCP only as packages (`docs/packages.md`): `.mcp.json` and plugins enabled in settings do not reach them, and keys stay behind the gateway, never in a session's environment.
- A plugin change comes with a new `version` in its `plugin.json`, otherwise `claude plugin update` picks up nothing.
- The Claude desktop app rewrites the profile in `~/.claude`: keep the same account there as in the app.
- A second Even Keel instance from a Claude Code session — without its `CLAUDE*` variables: an inherited `CLAUDE_CONFIG_DIR` makes `global` the session's account folder.
- A session in a worktree does not read the main checkout's `.claude/settings.local.json`: what chain sessions need from it goes through `--settings` (`src/tools/panel.ts`).
- A session prompt is assembled through `fill`: an empty value is an error and a chain pause, not a blank space.
- A server message for the page is a code, not text: a new code goes into `src/notice/en.ts` and `web/src/i18n/notices-ru.ts`. Nothing from the log reaches the page; the log is in English.
- A message a person reads names a setting as the page labels it, says what to do and gives a button where the page has one (`noticeFixOf`); a config path only in the log and `config-import` (`docs/web.md`).
- A project key is not its id and not unique: the service, the database and the URLs name a project by its GUID (`projects[].id`). A text a person reads names a project through `projectLabel`/`withLabels`.
- A file format change in the config or `state/` is a new `SCHEMA_VERSION`, a step in `src/storage/migrations.ts` and a new sample in `test/fixtures/`; a state database change is a new step in `STEPS` (`src/storage/database.ts`) and a new `test/fixtures/database-v<N>/`. Never edit a merged step or sample.
- The chain state, questions, launch log and handoff snapshots are in `state/even-keel/` (`docs/storage.md`), not in the `*.imported` files. One process owns the folder; anything else reads it through `readStateDatabase`, never by opening `pgdata/`.
- The service serves the built `dist/web`: after a code change — `npm run build` and a service restart, otherwise the page is stale or 503.

## Hosting

One remote — `origin`, `github.com/NamerekT/even-keel` (public); the self-hosted Forgejo copy is its read-only pull mirror. `main`, `dev` and `release/*` are pushed only by `git sync`, never `git push origin <branch>`. Even Keel pushes task branches; a session pushes its own (no force) only to run CI on it before the merge.

Branches (`docs/releases.md`): `main` is the latest release and gets no commits of its own; the next version is built on `dev` (this checkout, `BTN`), fixes of the released one on `release/v<x.y>` (the clone `even-keel-github`, `EKR`), carried into `dev` by Even Keel. Both folders share one auto-memory: a memory that holds only for one branch or folder names it.

## Tasks

Work is tracked as tasks: `BTN` for the next version, `EKR` for fixes of the released one. Tasks go through the `tasks` plugin: read `tasks:task`.

- A session started by hand talks things through and files tasks; the chain codes them. A talk that ends in "do it" becomes a task in `BTN` (Backlog) and the session stops: no worktree, no code. Code by hand only when the user says to do it here (this overrides the global "without a task — commit at once"); such work is a commit to the checkout's branch, `dev` or `release/v<x.y>`, never `main`.
- A bug of the released version goes to `EKR` instead, in its version's milestone, Todo, unless the user says it can wait.
- Branch: `btn-<number>/short-description`. Commit: `[BTN-<number>] Message`.
- A session merges its task branch itself (`git merge --no-edit` in the main working copy) and reports what was done. A chain session then leaves the worktree, the branch and the push to Even Keel; a hand session cleans up per `tasks:task` and pushes through `git sync`.
- GitHub issues are taken into `EKR` or `BTN` as `docs/releases.md` ("Trackers") says; decisions come only from our task.

Even Keel prepares a task's worktree itself (`.claude/worktrees/<key>-<number>` or a slot) and removes it after Done; sessions never create one (`docs/chain.md`).

## Invariants

1. **The dispatcher does not touch a session that has stopped** — neither stops it nor writes to it. A question, an error: nothing happens; the user answers from the page's chat, a tracker comment or Remote Control. The exceptions are a closed list in `docs/chain/exceptions.md`, some of them mid-turn: each is the agent's stop, never deletion, besides the writes without a stop and the keep-warm fork that only reads. Read it before a change that stops, resumes or writes to a session; a new way to touch one is a new entry there. Not waiting for a session any more (skip, postpone, unattended idle) is not a touch.
2. **The tracker is the source of truth for statuses**, the built-in one too: its statuses are tracker data, moved only by the actions any tracker gets. The dispatcher keeps only its own state, listed in `docs/chain/state.md`.
3. **There are no secrets in the repository.** Addresses and credentials come from the environment or a local store outside git; the repository has only `.env.example` with fakes.
4. **The dispatcher does not accept or store the Windows password.** The user enters the service account themselves.

## Service

Without the service: `npm install`, `npm run build`, `npm start`. On Windows — the sign-in start with a tray icon (`even-keel install`) or the service `EvenKeel` (`service/install.ps1`), one per machine; on Linux and macOS — `service/install.sh`. The log is `logs/even-keel.log`.

## Tests

TDD for logic: chain order, status transitions, parsing transcripts and tracker answers. Before writing a test read `docs/tests.md`. Before a merge: `npm run typecheck`, `npm run test:changed` (`npm test` into `release/*`) and the area's e2e files (`docs/chain/e2e.md`); CI runs the rest. Start a large run in the background: it may wait up to 10 min for another one. Failures are in the output's last lines and `.temp/vitest-last.json`: never rerun for a name. Process handling, network and layout are checked live, with screenshots in `.temp/`. The user works only in the dark theme: screenshot it first, the light one only must not break. Look through `npm run shot` (`docs/web/screenshots.md`), not the Playwright MCP: each step of it puts the page's whole tree into the context.

Live checks run only on the benches of `stands/README.md` in `even-keel-backstage`, the maintainer's private repo: read its "Left changed" first, put back every setting a check changes.
