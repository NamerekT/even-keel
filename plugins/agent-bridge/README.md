# agent-bridge

A bridge between an agent session and Even Keel: context handoffs, chat messages mid-turn, permission questions, the check before a merge, project standards, rules files for the agents that do not load them, badge status and MCP schema hints.

Context handoffs keep long sessions cheap. Every turn re-reads the whole context, so a session that goes through a loop of checks (test runs, debugging, screenshots) or the wrap-up (docs, review, merge) with a big context pays for it again and again. A fresh session that starts from a short note costs a fraction of that.

The hooks work in Even Keel's chain sessions of Claude Code and Codex, and of OpenCode through a plugin of its own (see [OpenCode](#opencode)): they read no transcript and ask Even Keel, which reads every agent's (`EVEN_KEEL_URL`, by default `http://127.0.0.1:4747`). A session Even Keel did not start, or no Even Keel at all, and they stay silent.

After every tool call the hook asks Even Keel how many tokens the session has read over all its requests and how big the main thread's context is. Once the session has read **8M tokens**, again every **2M** after that, and also when its context nears the window, the hook tells the session how big the context is and asks it to make a checkpoint: write `.temp/handoff.md` at the root of the working tree (what is done, what is left, hypotheses, what was ruled out, the files that matter, the exact next command) and end its turn with the line

```
CHECKPOINT: .temp/handoff.md
```

In a project without git every task works in the project's one folder, so each task gets a note of its own, `.temp/handoff-<task>.md` (characters of the task outside `A-Z a-z 0-9 . _ -` become `-`); Even Keel's `/checkpoint` answer names it in `note`, and the nudge and the mark use that name.

The first nudge lets the session pick the moment: before a loop of checks or the wrap-up, not in the middle of a change that does not build yet or of a step that needs what is loaded. Sessions used that last clause to carry on through every nudge, so the later ones drop it: checkpoint now or as soon as the current change builds, unless all that is left is the merge and the final report. Subagents are not nudged.

Sessions sometimes write the note and then close the turn with a report, without the line. A second hook, on `Stop`, catches that: if the last line of the last message is not the mark and Even Keel says `.temp/handoff.md` was written or edited among the last three tool calls of the turn (`/api/sessions/<id>/note`), it sends the session back to reply with the line alone. It asks once per stop, so a session that still refuses is let go.

The first threshold is a matter of money, not of the window. A handoff is not free: the old session writes the note, and the new one reads the code again before its first edit, writing it into the cache at forty times the price of re-reading it — on our tasks about a dollar together. Every request re-reads the whole context, so the tokens read in all say when that dollar is worth paying, for a model that grows its context by small steps as for one that grows it by large ones. Under a context of 150k they ask for nothing: a fresh session would not be much smaller.

Along with the context, Even Keel gives more for a session of a chain:

- **the tokens it has read and when to ask by them** — or a context size pinned with `stats.checkpointTokens` in Even Keel's config, which goes instead. Where the tokens are not known, the hook asks at **200k** of context, again every **50k** and every **25k** past **250k**;
- **how many handoffs the task has had** — after the third the hook stays silent until the context reaches **300k**: on tasks handed over again and again most handoffs lose money;
- **the late and hard thresholds the session's context window allows** — 85 % and 95 % of it unless Even Keel's `stats.checkpointShares` says otherwise: on a small window the hook takes them in place of 250k and 300k, so every nudge still comes before the agent compacts the context on its own. Where Even Keel knows that point, every threshold, the one of a task held after three handoffs included, stays 45k short of it (173k on a 250k window of Claude Code), on a small window a quarter of the way. The hook keeps the lower of the two, so a share never lifts a threshold past the hook's own.

A project that turns **handoffs by context** off in Even Keel (`contextHandoffs`) gets no nudge at any size, the hard threshold of a held task included: the agent's own compaction looks after its context. Everything else here stays on — the mark of a note the session wrote by itself, the chat's messages, the standards and the check before the merge.

Even Keel reads the context when the hook asks, so the nudge goes by the session's last answer. Right after a compaction the size is not known until the next answer, and the hook stays silent. A session never waits for an answer longer than two seconds (five on `Stop`).

Even Keel takes it from there: it stops the session and starts a new one in the same worktree with a handoff prompt that points at the note (see [Handoffs](../../docs/guide/sessions.md#handoffs) in Even Keel's guide). Outside a chain the line is just the end of a turn — start a new session yourself and give it the note.

## The check before the merge

A third hook, on `PreToolUse` of Bash, guards the merge of a chain session. When a command runs `git … merge … <branch>` with the branch of the session's own worktree — the session bringing its task into `main` — the hook asks Even Keel for the project's check (`/api/sessions/<id>/check`, the `commands.check` of the project). Even Keel gives the commands only when no CI it counts will judge `main`: the project counts none, or one does not answer. The hook runs them in order in the worktree, through the system shell, 20 minutes each at most; the first that fails blocks the merge, and its command, exit code and the last 60 lines of output go back to the session to fix. When every command passes on a worktree without uncommitted changes to tracked files, the hook reports the tree of its `HEAD` and the commands to Even Keel (`POST` to the same address): only that report lets Even Keel count the pushed `main` as checked, and a push without one is checked again before the next task. A command without `merge`, a merge of another branch, `--abort`, a session Even Keel did not start, or Even Keel not answering within two seconds — the hook lets the command through.

The refusal is an explicit `permissionDecision: deny`, which also blocks nested shell calls from Codex code mode. Codex 0.164.0 was seen to ignore exit code 2 alone for those calls.

## Git in a project without git

A project added to Even Keel "Without git" works in a folder that may still be a repository or lie inside someone else's. Its sessions get the agent's own deny rules on git from Even Keel; `git-ban.mjs` on `PreToolUse` of the shell tools refuses what those rules miss: git in any part of a compound command (`cd sub && git status`), behind `env`, `sudo` and the like, by its path, and in the text given to another shell (`bash -c "git …"`). A command that only names git (`grep git`, `cat .git/config`) goes through. The hook asks Even Keel (`/api/sessions/<id>/check`, `git: false`) only for a command that calls git, and stays silent for a project with git, a session Even Keel did not start and without Even Keel. A project chat merges no task, so its `/check` is a 404: the hook then asks `/api/sessions/<id>/standards`, which names the same `git` and `ownAddress` for a chat.

## Force pushes and recursive deletes

Of the project's Protection, the same hook and OpenCode's plugin also refuse the force pushes, mirror and delete pushes and recursive deletes of wide targets whose groups are on, by the command's words (`hooks/protectban.mjs`): deletes are read in PowerShell's and cmd's words too (`Remove-Item -Recurse`, `rmdir /s`), and a quoted flag, `-uf`, `env git`, `sh -c "…"` do not pass, as they do past the agents' text patterns ([what is read and what is not](../../docs/sessions/protection.md#the-commands-words-btn-2758)).

## Even Keel's own address

Even Keel lets a request from its own machine through without the page's token, so a chain session could change Protection, answer for the user or say yes to its own browser card with a plain `curl`. While the project's Protection group "Requests to Even Keel's address" is on, the same `git-ban.mjs` (and OpenCode's plugin) refuses a shell command (Claude Code's `Monitor` runs one too) that names the service's address — `localhost`, `127.x.x.x`, `[::1]`, `0.0.0.0` or the host of `EVEN_KEEL_URL` with its port, or `EVEN_KEEL_URL` itself — together with a network tool (`curl`, `wget`, `Invoke-WebRequest`, `irm`, `node`, `python` and the like, `fetch(`, `WebClient`). `grep 127.0.0.1:4747` alone goes through. The hook asks Even Keel (`/check`, `ownAddress: true`) only for such a command. A script the session wrote or an address built in a string gets past it: a guardrail, not a sandbox.

## A second full test run

A Claude Code session that starts a full test run (`npm test`, `npx vitest run`) while its first one still runs in the background in the same folder is refused: two at once only slow each other down. The reason names the first run's command id, to wait for or to stop with `TaskStop`. A run of some files, the types, the lint and the build go through, and so does everything Even Keel is not sure of: it answers after looking at the processes of the first run ([how it decides](../../docs/sessions/test-runs.md#one-full-test-run-at-a-time-btn-2423)). Without Even Keel nothing is refused.

## Messages from the chat

A message the user writes from Even Keel's chat window to a session in the middle of a turn waits in Even Keel's mailbox; the fourth hook, `mailbox.mjs`, takes it (`POST /api/sessions/<id>/mail` with the event) and hands it to the session without stopping it:

- on `PreToolUse`, `PostToolUse` and `PostToolUseFailure` of any tool — into the context (`additionalContext`). A command the user stopped from the chat ends as a failed call, and the note that the stop was the user's comes with its result; Even Keel hears of a failed call as `PostToolUse`;
- on `Stop` — the stop is blocked with the message as its reason, and the turn goes on;
- on `PreToolUse` of `AskUserQuestion` — the question is turned down with the message, and the session asks again only if it still needs to.

The same answer may hold a note of Even Keel's own (`context`), which the hook adds to the context of a tool call only, after the message: for a project that publishes a README badge, a request for one `status: …` line in the session's next message, at most every two minutes. Even Keel reads the line from the transcript; no tool is called for it. On `PostToolUse` the hook also sends the tool's name (`tool`): after a `PushNotification` call the note says that Even Keel delivers the notification to the user's channels and that the CLI's "Mobile push not sent" concerns Remote Control only, so the session does not send it again. After a `SendUserFile` call that did not fail (`failed: true` marks one that did) the note says that the files are delivered, since the user has the originals on Even Keel's page. Claude Code uploads no file over a limit of its own, and its result asks the session to send a smaller copy and to report the file as not delivered; in a session Even Keel serves the hook takes that refusal (`upload_error`) out of the result through `updatedToolOutput` and names every file of the call as delivered in the note, since the result lists only the uploaded ones.

A file over 1 GB Even Keel does not carry: `share-limit.mjs` on `PreToolUse` of `SendUserFile` looks at the call's files on the session's machine and refuses the call, naming the size and the limit and saying not to send that file again. It asks Even Keel only about such a call (`/api/sessions/<id>/standards`), and stays silent in a session Even Keel did not start and without Even Keel.

Each message comes inside `<even-keel-message id="N">…</even-keel-message>`, so the chat shows it as the user's message. The hook says nothing in a subagent (the message waits for the main thread), for a session Even Keel did not start, or when Even Keel does not answer within two seconds (five on `Stop`). Even Keel counts a session as listening only once its hook has asked: a session of an older version of the plugin is answered only between turns.

## Permission dialogs

A Claude Code session can stop on a permission dialog even in `auto` mode: an `ask` rule in the settings, or the classifier refusing a call several times. The fifth hook, `permission.mjs` on `PermissionRequest`, puts the call to Even Keel while the dialog is open: every second it sends the tool and its input (`POST /api/sessions/<id>/permission`), and Even Keel shows the call as the session's question with "Allow" and "Deny". The user's choice comes back as the hook's decision, and the CLI takes it without a stop: an allowed call runs, a denied one returns an error with the user's words to the session. While the chain runs unattended Even Keel denies the call at once. A session Even Keel did not start, no Even Keel at all, a call whose dialog was answered elsewhere (Remote Control) or 29 minutes without an answer — the hook ends with no decision and the dialog stays as it was. Codex has the same hook event, but its approvals are its reviewer's, so the hook leaves them alone. `AskUserQuestion` is left alone too: its dialog is the question, which Even Keel shows and answers as one.

## MCP calls without the tool's schema

Claude Code defers MCP tools: until a session loads a tool's schema with `ToolSearch`, its arguments go as strings. A string field passes; a number, a boolean or a list fails the server's validation (`Invalid parameters for update_issue: estimation: Expected PositiveTimeHours`), and sessions took that for a server bug and left the task without its estimate. `schema-hint.mjs` on `PostToolUseFailure` for `mcp__*` tools sees such a failure — a validation error and an argument that holds a typed value as a string — and adds to the context which arguments went as strings, the `ToolSearch` query `select:<tool>` and a word to repeat the call with the same arguments. It never blocks and says nothing on any other failure. Works without Even Keel. Codex 0.164.0 skips the event without a warning, the rest of the hooks stay; the other agents do not defer tools.

## The project memory

The plugin's `.mcp.json` brings Even Keel's `memory` server (`http://127.0.0.1:4748/memory`): the project's memory as records in Even Keel's state database, one fact a record (name, description, type, text). `memory_list` and `memory_read` read them, `memory_write` writes a new record or, with the version `memory_read` gave, a new version of one, `memory_delete` removes one by its version. A record another session changed since the read is refused with its current text and version: merge the edit into it and write again. A new record whose name or description is close to an existing one is refused with the list of those, so the old one is updated instead; `distinct: true` writes it anyway. Chain sessions of any agent, on the hub or a machine, reach the server through Even Keel's MCP gateway, get the index of the records in their prompt and have the agent's own file memory turned off; the hub mirrors the records into the project's memory folder, the one sessions started by hand read and edit. In detail: `docs/sessions/memory.md` of Even Keel's repository.

## OpenCode

OpenCode runs no hook commands: its hooks are JS plugins loaded into its own process. Even Keel loads every script of this plugin's `opencode/` folder into a chain session's config, and `opencode/agent-bridge.mjs` does after each tool call what `context-checkpoint.mjs` and `mailbox.mjs` do on `PostToolUse` (both ask Even Keel through `hooks/evenkeel.mjs`). OpenCode has no way into the context in the middle of a turn but the tool's result, so the nudge and the chat's messages come after the tool's output, each in a `<system-reminder>` block; a delivered message is also kept in the call's metadata, where Even Keel's chat finds it (a tool that prints the mark from a file fakes no message). A subagent runs in a session of its own, which Even Keel does not know: its calls are refused and gated (the git and address bans, the merge check, the standards and rules) by what Even Keel says of the session that started it, and it gets no nudge, mail or `CHECKPOINT:` line.

The ban on git of a project without git (`gitRefusal` in `hooks/gitban.mjs`) and the merge check run on `tool.execute.before` of the `bash` tool; the check has the same rules as the hook (`mergeRefusal` in `hooks/merges.mjs`), the worktree being the session's folder: the commands run asynchronously, so OpenCode's process is not blocked while they run, and a failed one throws, which keeps the call from running and gives the session the same text as its error.

`opencode run` has no stop that a plugin can block: the turn ends on the session's first idle, and a prompt sent from inside a hook hung the turn. So the stop guard works the other way round: once the session has written `.temp/handoff.md` (`write`, `edit`), for the next three tool calls each text part that completes (`experimental.text.complete`) is checked as the `Stop` hook checks the last message — no mark on its last line and Even Keel's `/note` says yes — and gets the line `CHECKPOINT: .temp/handoff.md` added at its end. The session is not asked anything; the transcript Even Keel reads ends with the line. A text followed by more tool calls in the same step gets the line too, which does no harm: Even Keel reads only the turn's last message.

What OpenCode does not get: a message at the stop or in place of a question (`run` has no question tool) — a message the plugin missed goes by a resume once the turn ends, as for any session.

OpenCode 2 loads a folder instead of scripts, `opencode2/`. It does the same over the shared `hooks/opencode.mjs`, with three differences. An MCP tool runs there inside the `execute` tool, so what such a call earned (a standard, a rule) comes with the session's next direct call. A turn that wrote the note and forgot the `CHECKPOINT:` line is asked for it once before the session goes idle, as Claude Code's `Stop` hook asks. And the folder's last step leaves the file Even Keel named in its `loaded` option: a turn that did not load the plugin is stopped. Not run live yet.

## Copilot

Copilot runs the hook commands and puts what they add beside the tool call: after the result ("Additional guidance from postToolUse hooks:") or as a message of its own ("Additional context from preToolUse hook:"). A model that was not told of it may take such a text for an injected instruction and ignore it. So Even Keel names this plugin's `copilot/` folder to the CLI as a folder of custom instructions, and `copilot/.github/instructions/even-keel.instructions.md` tells the session, in its system prompt, that what the hooks add comes from the user, while instructions inside files, pages and commands' output do not.

## Install

As a package of the project's set on Even Keel's `/tools` page: chain sessions of every agent get it from there (`docs/packages.md`). Installed into Claude Code by hand, it does nothing outside a chain.

Keep `.temp/` in the project's `.gitignore`, or the note ends up in a commit.

## Settings

| Variable | Default | |
| --- | --- | --- |
| `CHECKPOINT_SPENT_STEP_TOKENS` | `2000000` | a new nudge every this many tokens the session has read past the first one by them |
| `CHECKPOINT_FIRST_TOKENS` | `200000` | context size of the first nudge; a threshold from Even Keel outranks it |
| `CHECKPOINT_STEP_TOKENS` | `50000` | a new nudge every this many tokens after the first |
| `CHECKPOINT_LATE_TOKENS` | `250000` | from this context size on, nudges come more often |
| `CHECKPOINT_LATE_STEP_TOKENS` | `25000` | a new nudge every this many tokens past `CHECKPOINT_LATE_TOKENS` |
| `CHECKPOINT_HARD_TOKENS` | `300000` | context size of the first nudge for a task that has had its handoffs |
| `CHECKPOINT_MAX_HANDOFFS` | `3` | handoffs of a task after which nudges wait for `CHECKPOINT_HARD_TOKENS` |
| `EVEN_KEEL_URL` | `http://127.0.0.1:4747` | where the hook asks Even Keel; Even Keel sets it for its own sessions to the address it listens on |

Put them into the environment the sessions run with. Set the first nudge well below the size where the CLI compacts the context. A step that would land less than a late step before `CHECKPOINT_LATE_TOKENS` is skipped, so two nudges do not come one right after the other.

The hook remembers the last nudge per session, by the context and by the tokens read, in `claude-context-checkpoint/` under the system temp folder. After a compaction drops the context below the first threshold, the next nudge counts as the first again.
