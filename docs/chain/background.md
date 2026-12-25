# Chain: a turn that ended on a background command

The CLI writes the status `shell` into `sessions/<pid>.json` when the turn is over but a command the session started in the background (`run_in_background`) still runs; when the command ends, the session gets a notification and goes on.

## For the chain such a session is mid-turn

`turnStatus` (`src/sessions/agents.ts`) makes `busy` of `shell`, so a long run of 15–20 minutes is neither skipped nor cleaned up, and a slot with such a session is occupied. The exceptions:

- **Hung.** An hour without a new line in the transcript: the command counts as hung, the session as idle.
- **A limit.** A turn that ended on a limit is idle at once and goes by the limit rule (the lamp is `limit`): otherwise a command that never ends, a dev server, would hold the chain for good.
- **A mark the chain answers.** A turn whose last line is `CHECKPOINT:` or `PULL REQUEST:` is idle at once (BTN-959): the chain hands the task over or opens the pull request, and nobody needs the command's output. Before it, a session that left a hung stub in the background and ended on `CHECKPOINT:` was handed over an hour later.
- **A turn that ended on the user.** The CLI's summary marks the job `state: blocked` (`jobs/<id>/state.json`); with `shell` under it the session waits (status and lamp `waiting`). Before it, a session that ended its turn with "waiting for you to press Start" and a `Monitor` on the service log showed as working for half an hour.

## The end of the work does not wait for it (BTN-202)

A task in Done (`closing` and released tasks) and a fix session whose branch is in `main` do not wait for a session in `shell`: the status says the turn is over, and the merge or the Done says the work is. `DispatcherDeps.shell` tells the raw status apart from the `busy` `turnStatus` makes of it; `Cleanups.working` (`src/chain/cleanup.ts`) and `MainFix.follow` use it, and the cleanup's `stopTaskSessions` takes `shell` as idle.

A `NO CHANGES:` mark ([`cleanup.md`](cleanup.md), "Nothing to merge") says the work is over too (BTN-637): `Unchanged.follow` does not wait for `shell` and checks the folder. A clean one moves the task to Done; commits or uncommitted changes wait for the session as before — the mark is not remembered, and the session is told once its command ends or counts as hung. Without a merge, a Done or a mark, `shell` holds for the hour.

## A stop and the background commands

`claude stop` ends the session's process but not its background commands: on Windows (CLI 2.1.302) the `bash.exe` of a `run_in_background` command outlived it and held the worktree. So `ClaudeCli.stop` takes the session's process tree (`descendantsOf`, `src/claude/tree.ts`) and kills what is still alive once the session is gone (`killLeftovers`).

- **The listing.** `ps` before the stop, since an orphan there no longer leads back to its dead parent; on Windows `Get-CimInstance Win32_Process` alongside the stop, since it takes 1–2 s and Windows keeps an orphan's `ParentProcessId`.
- **The kill** takes only live pids, all at once: a `taskkill` costs ~0.5 s even on a dead one, and most exit with the session.
- **A listing that fails** or outruns its 15 s limit logs `sessions: listing the processes under pid … timed out|failed after … ms` (BTN-924: an empty tree in silence once left the folder held after Done). On Windows a failed first listing is taken again once the session's process has exited (`leftoversAfterStop`: orphans still name the dead parent, a creation-time filter keeps a reused pid's processes out); when that fails too, `sessions: <session> stopped, but its process tree could not be listed` says what may still hold the folder. The stop goes on either way. The 15 s stays: the listing takes 0.4 s idle and up to 1.8 s during a full `npm test`.
- **What it misses on Windows** (BTN-2457): a script started from Git Bash, `npm` too, comes through a process that exits at once, so its parent is not in the listing and the walk down the tree never reaches it. An `npm run` with its output in a file of its own outlives the stop and holds the folder.
- **Orphans** of a session that died before the cleanup are found by their environment: [`cleanup.md`](cleanup.md), "Orphaned processes".

## Stopping one command

BTN-2129. "Stop the command" in a chat ([the button](../web/session-panel/turn.md#stop-the-command)) ends one Bash or PowerShell command of a Claude session, foreground or background; the session lives and goes on with what the command printed. Only the user's press does it, never the dispatcher ([`exceptions.md`](exceptions.md), "Writes without a stop").

- **By the process, for `--bg` and SDK sessions alike** (`stopCommand`, `src/claude/command-stop.ts`). The daemon's control socket has no such request (CLI 2.1.346: `stop_task` is only in the Agent SDK and Remote Control). The session's machine does it: `session/command/stop` goes to `MachineChat.stopCommand`.
- **What runs** is read from the transcript (`Feed.commands`): a call without a result, or one whose result named a background id and that had no notice of its end yet. A feed without `commands` (Codex, OpenCode) offers no button, and neither does a command with `noStop`: Copilot's feed names its commands only for [the session's checks](../web/session-panel/checks.md#a-command-in-the-background-btn-2417).
- **Whose process it is** (`commandProcesses`, `src/claude/command-processes.ts`). The CLI starts shells ahead and hands them the command over stdin, so neither the command line nor the start time names the call. The mark is the output file the CLI gives every command, foreground ones too: `tasks/<id>.output` in the session's temp folder, held open by the shell and all it started. Windows names the holders through Restart Manager, Linux through `/proc/*/fd`, macOS through `lsof`. A background command is found by its id; a foreground one by its text in the shell's command line, and a shell without the text is taken only when no other can be it. Not sure — nothing is killed and the page gets `command.unclear`. The refusal of [a second full test run](../sessions/protection.md#one-full-test-run-at-a-time-btn-2423) reads the same processes through `backgroundLines` and kills nothing.
- **Orphans.** Git Bash forks through a process that exits, so the parent of a loop's `sleep` or of a test run's `node` is gone from the table. Such an orphan holds the command's output file and is killed with it. A second look after the kill (`sweep`) takes what was started in between.
- **What the CLI does next.** A foreground call returns at once with "Exit code 1" and the printed output; a background one sends its notice with the status `failed`.
- **The session is told** it was the user (`stoppedNote`), or it would take the exit code for a failure and run the command again. The note goes into the mailbox before the stop, so the `PostToolUse` or `PostToolUseFailure` hook of `agent-bridge` hands it over with the stopped call's result, and is withdrawn when nothing was stopped. A session whose hooks take no mail gets it after the stop, the way a chat message goes mid-turn. The note is also the feed's mark: it names the call, the reader turns it into a `stopped` line and shows no message.
- **The answer comes once the command's shell is gone** (BTN-2146), since the CLI goes on from there. What does not hold it: the end of the shell's children and the second look (`CommandStop.swept`), the machine's facts (`RESULT_FIRST`, `src/machine/runner.ts`: the result goes before them), the words to a session without hooks. Before the stop the page's command does not catch the hub's mirror up (`catchUpOf`).
- **Where the time went** is in the log (`Steps`, `src/diagnostics/steps.ts`). The hub writes the press at once, then the outcome with `the note`, `the machine` (the link there and back included) and `the note back`. The machine writes its own outcome with `the transcript`, `the processes` (the listing) and `the shell's end`, and after it `the kill`, `the end of the rest` and `the second look`. The hub's `the machine` less the sum of the machine's first line is the link and a busy hub.
- **Ended by itself** before the stop: not an error, nothing is said. A machine with an older Even Keel answers `command.oldMachine`.
