# The session's checks

BTN-1304: which checks a session ran, how long each took and how it ended, beside the chat. The panel that holds them is the chat's task panel ([`panel.md`](panel.md#the-chats-task-panel)); the per-call time and the usual time come from BTN-1303 ([`media.md`](media.md)).

## What counts as a check

`checkOf` in `src/sessions/checks.ts`, a pure module without `node:*`: the transcript readers, the service and the page share it. Three layers, from sure to guessed:

1. **The project's check commands** (`commands.check`, `docs/settings.md`): a command equal to one of them is a check. Its kinds come from the layers below; none found — the plain kind `check`, shown by its command.
2. **The table of runners** (`RUNNERS`): one row a tool — the command's pattern, the kind (`test`, `types`, `lint`, `build`, `e2e`) and the summary lines of a failed and a passed run. Node, .NET, Rust, Go, Python and Java to begin with; a missing tool is one more row. A test runner whose command names an e2e suite counts as `e2e`.
3. **Wrappers**: `npm run <name>`, `npm test`, `pnpm|yarn|bun [run] <name>`, `make <target>`, `just <recipe>`. A package script's body is read from the `package.json` of the project's main checkout on the hub (`commandChecks` in `src/sessions/check-scripts.ts`) and parsed by the table, three levels deep: `verify` = `tsc --noEmit && vitest run` is both "Types" and "Tests". A body that runs nothing the table knows, a make target and a just recipe are told by their name (`NAMED`: `test*`, `e2e`, `lint`, `typecheck`/`types`, `build`, `check`/`verify`/`ci`). A project only on a machine has no body on the hub, so only the name counts.

A command is first cut at `&&`, `||`, `;`, `|` and new lines; each piece loses its env assignments and launchers (`npx`, `pnpm exec`, `uv run`, `python -m`, `node_modules/.bin/`). A command that matches nothing is no check and is not shown: better to miss one than to call `npm run storage` a check.

## A call's end

A shell call's tool line in a whole transcript carries `ended: { failed, tail?, sites? }` (`FeedLine.ended`, `callEnd`): failed by the agent's word, the last five addresses of local sites in its output for [the offer of the browser](composer.md#banners-over-the-field), and the last 40 lines (at most 4 KB, colour codes taken off) of its output only where the command may be a check (`mayBeCheck`: a runner of the table or a wrapper of any name — the scripts are not known while the transcript is read). A late end comes in `Feed.ended` by call id with the same rule as `Feed.took` (`feedFrom`, `withEnded` on the page).

| Agent | Failed when | Output |
| --- | --- | --- |
| Claude | the result's `is_error` | the result's text |
| Codex | `status: 'failed'` or a non-zero `exit_code` | the rollout's output |
| Copilot | `success: false` or a non-zero `shellExecution.exitCode` — a run that exits with 1 still has `success: true`; in the background, the notice's `exitCode` | the result; in the background, what a later `read_bash` or `stop_bash` printed |
| OpenCode | `status: 'error'` or a non-zero `metadata.exit` — a `completed` part can exit with 2 | `state.outputTail` |

OpenCode's read of `opencode.db` strips each part's output; a `bash` part keeps its last 4,000 characters as `state.outputTail` and `metadata.exit` as `state.exitCode` (`PART_DATA` in `src/opencode/db.ts`). Copilot's and OpenCode's fields were matched against the server's real transcripts on 2026-12-08.

### A command in the background (BTN-2417)

The first result of such a call only says that the command went there, whether the model asked for it or the CLI moved it on its timeout: it sets neither `ended` nor `took`, and the call stays in `Feed.commands`.

- **Claude** (`RunningCommands`, `src/sessions/running-commands.ts`): the result has `toolUseResult.backgroundTaskId`.
  - The end is the CLI's `<task-notification>` with the call's id. Its time is the record's own, that of the `queue-operation` when the notice came mid-turn; the exit code is in its summary. `completed (exit code 1: No matches found)`, a code with its meaning, is no failure for the CLI; a code of `-1` or none is not known: `ended.unsure`, and only the output tells the outcome.
  - The output is the last 64 KB of the command's file `tasks/<id>.output`, read where the transcript is folded, on the session's machine (`readCommandOutput`). Only a path of that very name is read, since a notice is text. The file is in the system's temp folder: after a reboot it is gone, a feed read anew has no tail, and a chain such as `npm test > log; tail log` turns `unknown`.
  - A `TaskStop` or `KillShell` of the model seldom gets a notice: the call itself is the end, `ended.stopped`, as is a notice with the status `killed` or `stopped`.
  - After a resume the CLI may say that a command "didn't finish before the previous session ended": it leaves `commands` with no end, so the check is `unknown`.
- **Copilot** (`RunningShells`, `src/copilot/running-shells.ts`): [the shell tool's words and events](../../sessions/copilot.md).
- **Codex and OpenCode** have no such rule. Codex's rollout writes a call once it has finished. Our reader of OpenCode has met no background mode; OpenCode itself was not searched for one.

## The outcome

`checkOutcome`, on the page: a call with no end is `running`; one the model stopped or somebody killed is `stopped`; a command whose exit is the check's own (no pipe, `||`, `;` or new line) is judged by it; otherwise a failed exit still fails, and the rest is read from the runners' summary lines in the tail (vitest `Tests 1 failed`, cargo `test result: FAILED`, pytest `3 failed`, dotnet `Failed!`, go `FAIL`). Neither — `unknown`, never `passed`: `npm test 2>&1 | tail -30` exits with `tail`'s code.

On the page (`checkRuns` in `web/src/pages/checkRuns.ts`) a call with no end is `running` while it is among `Feed.commands`: a foreground one while the turn goes on, a background one while the session lives, after the turn's end too (`runningNow` in `commandStops.ts`). A feed without `commands` (Codex, OpenCode) has only the turn's current call running. Otherwise the end never came, and the outcome is `unknown`. A run the user stopped with "Stop the command" (its `stopped` line in the feed) is `stopped`. A line read before calls carried their end takes it from its `failed` line, or passes on its time alone. A command of two kinds is a run of each.

## `/api/project/checks`

`POST /api/project/checks` with `{project: <id>, commands}` answers `{[command]: {kinds, runners}}` for the commands that are checks, read against the project's check commands and its checkout's scripts (`checks` in `wireServer`). The chat asks it for its feed's shell commands as their set grows (`useFeedChecks`); a session outside a project asks nothing. `dev:fake` reads the fake feed by the same rules; `?checks=mixed` adds a passed lint, types and build and failing tests at the feed's end, `?checks=none` makes no command a check.

## The panel's tab

`ChecksList` in `web/src/pages/ChatChecks.tsx`, styles in `chatChecks.css`. A block a kind the session ran (`checkBlocks`): the failed first, then the running, then by first run.

- **The head**: the lamp, the kind, the outcome in a word and when it ended ("3 min ago"), or "since 14:02" while it runs.
- **The command** in mono, then **the bar** of its time against the usual one (`elapsed / usual`, as `CiChip`), yellow past it; a run with no usual time shows only its time, and one that never got its end neither a time nor a bar. While a run goes, the bar grows to the usual mark and a line below gives the previous run.
- **Output**: the tail of the last run, folded; a failed block opens with it open. **To the call** sits on its line, or on the runs' line when the run left no output.
- **Runs**: a dot each, the colour of its outcome; the tip names the command, when, how long against the usual time and the outcome. A dot and **To the call** scroll the feed to the call (`CallFocus` in `ToolCalls.tsx`): its group opens with the command shown, and the row is brought to the middle and marked for a moment.
- **Empty**: "The agent has run no checks yet…", and the tab has no dot. A failed last run of some kind puts a red dot on the tab.

## The chip

`CheckChip`: the session's last run — its lamp, kind and time — after the branch and edits in the line under the field (`ChatStatus`'s `check`). A press opens the panel on **Checks**. A session that ran none has no chip.

A chat with no card (an own-named block such as `ABC-FIX`, a project chat) has the panel's switch on a desktop too, named "Show the checks": its panel has no tabs, only the checks.

On a phone there is no line under the field (BTN-1948), and the head has no room for a chip (the user turned one down there, 2026-12-08): the last check is a "Checks" row of the ring's Usage sheet (`CheckSheetRow`, `ChatUsageButton`'s `check`), after the context — its lamp, kind, outcome and time. A press closes the sheet and opens the checks as a screen over the chat (`chat-task--screen`), whose back arrow returns to the chat with the draft in place. A session that ran no check has no such row.
