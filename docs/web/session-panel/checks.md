# The session's checks

BTN-1304: which checks a session ran, how long each took and how it ended, beside the chat. The panel that holds them is the chat's task panel ([`panel.md`](panel.md#the-chats-task-panel)); the per-call time and the usual time come from BTN-1303 ([`media.md`](media.md)).

## What counts as a check

`checkOf` in `src/sessions/checks.ts`, a pure module without `node:*`: the transcript readers, the service and the page share it. Three layers, from sure to guessed:

1. **The project's check commands** (`commands.check`, `docs/settings.md`): a command equal to one of them is a check. Its kinds come from the layers below; none found — the plain kind `check`, shown by its command.
2. **The table of runners** (`RUNNERS` in `src/sessions/check-runners.ts`): one row a tool — the command's pattern, the kind (`test`, `types`, `lint`, `build`, `e2e`) and the summary lines of a failed and a passed run. Node, .NET, Rust, Go, Python and Java to begin with; a missing tool is one more row. A test runner whose command names an e2e suite counts as `e2e`.
3. **Wrappers**: `npm run <name>`, `npm test`, `pnpm|yarn|bun [run] <name>`, `make <target>`, `just <recipe>`. A package script's body is read from the `package.json` of the project's main checkout on the hub (`commandChecks` in `src/sessions/check-scripts.ts`) and parsed by the table, three levels deep: `verify` = `tsc --noEmit && vitest run` is both "Types" and "Tests". A body that runs nothing the table knows, a make target and a just recipe are told by their name (`NAMED`: `test*`, `e2e`, `lint`, `typecheck`/`types`, `build`, `check`/`verify`/`ci`). A script named for types or a lint is of that kind whatever its body runs: a `tsc` without `--noEmit` in `typecheck` is no "Build". With `--prefix <folder>` (`-C`, `--dir`, `--cwd`) the body is read from that folder's `package.json`, only inside the checkout; a script of another workspace package goes by its name. A project only on a machine has no body on the hub, so only the name counts.

A command is first taken apart by `shellSteps` (`src/sessions/shell-steps.ts`, BTN-2418): chains, pipes, subshells and groups, a single `&`, loops, `if`, `out=$(…)`. Quoted text, comments and a heredoc's body are not cut, and a command inside `ssh` or `bash -lc '…'` is not read. Each step loses its env assignments, `timeout`/`time`/`nice` and launchers (`npx`, `npm exec`, `pnpm exec`, `uv run`, `python -m`, `node_modules/.bin/`). A command that matches nothing is no check and is not shown: better to miss one than to call `npm run storage` a check.

## A call's end

A shell call's tool line in a whole transcript carries `ended: { failed, tail?, found?, codes?, sites? }` (`FeedLine.ended`, `callEnd`): failed by the agent's word, the last five addresses of local sites in its output for [the offer of the browser](composer.md#banners-over-the-field), and the last 40 lines (at most 4 KB, colour codes taken off) of its output only where the command may be a check (`mayBeCheck`: a runner of the table or a wrapper of any name — the scripts are not known while the transcript is read). Beside the tail go `found`, what the **whole** output says of each runner the command may be of (`findingsOf`), and `codes`, the exit codes the command printed itself (`printedCodes`). The tail is only shown; an end without `found`, from a machine of an older version, is judged by it. A late end comes in `Feed.ended` by call id with the same rule as `Feed.took` (`feedFrom`, `withEnded` on the page).

| Agent | Failed when | Output |
| --- | --- | --- |
| Claude | the result's `is_error` | the result's text |
| Codex | `status: 'failed'` or a non-zero `exit_code` | the rollout's output |
| Copilot | `success: false` or a non-zero `shellExecution.exitCode` — a run that exits with 1 still has `success: true`; in the background, the notice's `exitCode` | the result; in the background, what a later `read_bash` or `stop_bash` printed |
| OpenCode | `status: 'error'` or a non-zero `metadata.exit` — a `completed` part can exit with 2 | `state.outputTail` |

OpenCode's read of `opencode.db` strips each part's output; a `bash` part keeps its last 4,000 characters as `state.outputTail` and `metadata.exit` as `state.exitCode` (`PART_DATA` in `src/opencode/db.ts`). Copilot's and OpenCode's fields were matched against the server's real transcripts on 2026-12-08. An output of which a reader has only the end (OpenCode's tail, a long file of a background command) begins with `CUT_MARK`, so that the silence of a compiler in it proves nothing.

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

`checkOutcome`, on the page: a call with no end is `running`; one the model stopped or somebody killed is `stopped`. Otherwise each kind of the command is judged on its own (BTN-2418), by its parts (`CheckPart`, one a run of a runner): one failed part fails the kind, all passed pass it. A part is told, in this order, by:

1. **An exit code of its own**: the command's, where nothing hides it (a pipe, `||`, a later command), or the one the command prints right after it — `npm test > log 2>&1; echo "exit $?"`, `${PIPESTATUS[0]}`, `$LASTEXITCODE`. A code of 0 passes. Another fails only where no other kind and no other command could have caused it: `npm run typecheck && npm test` that failed with no line of the types leaves them `unknown`. Codes printed with the same words from the background tell only when all are 0 or none is.
2. **Its runner's summary lines** in the whole output: vitest `Tests 1 failed` or this repository's `vitest: FAILED — …`, cargo `test result: FAILED`, pytest `3 failed`, dotnet `Failed!`, go `FAIL`. Several runs of one runner need as many passed summaries. A vitest failure named only by a `FAIL` line or behind other words, as `grep -n` prints an old log, fails a run without a passed summary and leaves one with it `unknown`.
3. **Its silence**, for a tool that says nothing when all is well (`tsc`, `eslint`): passed when it surely ran and its output came whole or through one `tail`, `head` or `cut`. Not after a file, a `grep`, two cuts, a time limit, a step that may have stopped the chain, or a line of a tool that never started (`not found`).

Nothing of this — `unknown`, never `passed`. Not read on purpose, as rare in real commands: `set -e`, `pipefail`, `rc=$?`, a shell function, `tsc && echo OK`. A known gap: vitest's `Tests N passed` alone passes, so a test file that failed to load is not seen where the command cut off both its `FAIL` and the `Test Files` line.

On the page (`checkRuns` in `web/src/pages/checkRuns.ts`) a call with no end is `running` while it is among `Feed.commands`: a foreground one while the turn goes on, a background one while the session lives, after the turn's end too (`runningNow` in `commandStops.ts`). A feed without `commands` (Codex, OpenCode) has only the turn's current call running. Otherwise the end never came, and the outcome is `unknown`. A run the user stopped with "Stop the command" (its `stopped` line in the feed) is `stopped`. A line read before calls carried their end takes it from its `failed` line, or passes on its time alone. A command of two kinds is a run of each, with an outcome of its own.

## `/api/project/checks`

`POST /api/project/checks` with `{project: <id>, commands}` answers `{[command]: {kinds, parts}}` (`Check`) for the commands that are checks, read against the project's check commands and its checkout's scripts (`checks` in `wireServer`). The chat asks it for its feed's shell commands as their set grows (`useFeedChecks`); a session outside a project asks nothing. `dev:fake` reads the fake feed by the same rules; `?checks=mixed` adds a passed lint, types and build and failing tests at the feed's end, `?checks=script` a long script with the checks inside it, `?checks=none` makes no command a check.

## The panel's tab

`ChecksList` in `web/src/pages/ChatChecks.tsx`, styles in `chatChecks.css`. A block a kind the session ran (`checkBlocks`): the failed first, then the running, then by first run.

- **The head**: the lamp, the kind, the outcome in a word and when it ended ("3 min ago"), or "since 14:02" while it runs.
- **The command** in mono: only the runs of this kind, not the script around them (BTN-2506). `checkOf` puts each run's text into `CheckPart.text`: the step as written, without its redirects and pipe (`runText` in `shell-steps.ts`), and for a package script the call's own `npm run typecheck`, not the body. `checkRuns` makes of them `CheckRun.shown`, a line a run and repeats once; a part with no text (a project's command of no known tool, an older service) shows the whole command. A run is cut with an ellipsis after two lines, after three in a dot's tip, and past four runs the rest are a count, so a tip fits the screen. The whole call is in the feed; the usual time is still kept by the whole command (`CheckRun.command`). Then **the bar** of its time against the usual one (`elapsed / usual`, as `CiChip`), yellow past it; a run with no usual time shows only its time, and one that never got its end neither a time nor a bar. While a run goes, the bar grows to the usual mark and a line below gives the previous run.
- **Output**: the tail of the last run, folded; a failed block opens with it open. **To the call** sits on its line, or on the runs' line when the run left no output.
- **Runs**: a dot each, the colour of its outcome; the tip names the runs as the card does, when, how long against the usual time and the outcome. A dot and **To the call** scroll the feed to the call (`useFeedJump` in `feedJump.ts`, `CallFocus` in `ToolCalls.tsx`): its group opens with the command shown, and the row is brought to the middle and marked for a moment.
- **Empty**: "The agent has run no checks yet…", and the tab has no dot. A failed last run of some kind puts a red dot on the tab.

## The chip

`CheckChip`: the session's last run — its lamp, kind and time — after the branch and edits in the line under the field (`ChatStatus`'s `check`). A press opens the panel on **Checks**. A session that ran none has no chip.

A chat with no card (an own-named block such as `ABC-FIX`, a project chat) has the panel's switch on a desktop too, named "Show the checks": its panel has no tabs, only the checks.

On a phone there is no line under the field (BTN-1948), and the head has no room for a chip (the user turned one down there, 2026-12-08): the last check is a "Checks" row of the ring's Usage sheet (`CheckSheetRow`, `ChatUsageButton`'s `check`), after the context — its lamp, kind, outcome and time. A press closes the sheet and opens the checks as a screen over the chat (`chat-task--screen`), whose back arrow returns to the chat with the draft in place. A session that ran no check has no such row.
