# Sessions, models, prompts, limits

Reference for sessions: how Even Keel launches the agents (Claude Code, Codex, OpenCode, Copilot) and watches their sessions.

## Subtopics

The area is split by subtopic, a file each in `docs/sessions/`: read this table, then the whole file of your subtopic. A new section goes into the file of its subtopic; a new subtopic is a new file and a row here. Aim to keep a file under 30 KB, so that it is read whole; one that grows past 40 KB (the docs size test refuses it) is cut by subtopic rather than squeezed.

| File | What is in it |
| --- | --- |
| [`agents.md`](sessions/agents.md) | The agent adapters and their contract; Claude folder trust; stopping a turn; the Claude CLI and transcripts: the daemon and the binary, live sessions, a silent turn, temporary model errors, questions, resuming |
| [`feed.md`](sessions/feed.md) | The feed of a Claude session: which records become lines, the whole transcript, the history of a session that goes on as a copy |
| [`messages.md`](sessions/messages.md) | What a session is sent: the reply prompt and chat commands, pictures per agent and what each Claude way of delivery attaches (`@` mentions, image blocks), a prompt too long for the command line in parts |
| [`codex.md`](sessions/codex.md) | Codex: a turn, a project without git, the registry, the transcript, tool pictures, no Remote Control, limits, flags, the sandbox under the Windows service, its question tools turned off |
| [`opencode.md`](sessions/opencode.md) | OpenCode: turns, the account and config, the transcript, a silent turn, the `agent-bridge` plugin, OpenCode on Copilot; what is left of the research |
| [`copilot.md`](sessions/copilot.md) | GitHub Copilot: the binary, a turn, paths, the transcript, MCP, hooks and folder trust, the monthly allowance, early CLI refusals; GitHub Copilot CLI (research) |
| [`antigravity.md`](sessions/antigravity.md) | Antigravity CLI (research, no adapter): account folders, the key file, what stays outside the folder, the sign-in; the project's MCP servers, plugins, rules and skills for one session; hooks, deny rules, liveness and the stop, the context; what it gives against the `Agent` contract and the adapter's plan |
| [`protection.md`](sessions/protection.md) | Protection per agent; project rules for every agent; the merge check on Codex; project standards |
| [`test-runs.md`](sessions/test-runs.md) | A second full test run beside a session's first one is refused |
| [`models.md`](sessions/models.md) | Run profiles, their editing and the run of a task; the model's prompt; model lists; the model a session shows; the context window and the auto-compaction window |
| [`prompts.md`](sessions/prompts.md) | The launch and handoff prompts: how one is assembled and what goes into it, in what order |
| [`tools.md`](sessions/tools.md) | Session settings (`--settings`) and the "What sessions get" page |
| [`checkpoint.md`](sessions/checkpoint.md) | The checkpoint threshold: the note and the mark, the tokens spent and the thresholds of the context; the note kept with Even Keel (`handoff_write`) |
| [`memory.md`](sessions/memory.md) | The project memory: its repository, the hub's repositories, the mirror, the machines' copies, the `memory` MCP server; the global configuration shared into account folders (`~/.claude`) |
| [`logbook.md`](sessions/logbook.md) | The `logbook` package: `session_find`, `session_read` and `sessions_list` over a past session's feed, its line numbers, where it answers, the handover's and the renewal's line instead of a transcript's path |
| [`secrets.md`](sessions/secrets.md) | The `secrets` package: `secret_request`, the card over the chat's field, the feed line, the notification, the kept secrets' lifetime and where a value never goes |
| [`questions.md`](sessions/questions.md) | A question with options on every agent: `ask_user` of the tasks server for Codex, OpenCode and Copilot, why not their own tools (research) |
| [`chat.md`](sessions/chat.md) | The chat mailbox; the inbox socket; a reply to a cold session; permission dialogs |
| [`mail-frames.md`](sessions/mail-frames.md) | What Claude Code puts around a hook's words on each way of chat mail, and how a model then takes the message; why auto mode refuses an approval by mail |
| [`one-off-turns.md`](sessions/one-off-turns.md) | One-off turns (`Agent.write`): Claude's and Codex's one turn with no session; the changelog of a milestone |
| [`project-chats.md`](sessions/project-chats.md) | Project chats: a session without a task from the page, its machine and launch, its state for the page, going on in a new session, an idle session, the archive |
| [`limits.md`](sessions/limits.md) | Limits: Claude, ChatGPT (Codex and OpenCode), other agents, answers of plans we have no account for |
| [`resets.md`](sessions/resets.md) | Limit resets a person presses on the provider's site: where they are read, the page, the reminders |
| [`cache.md`](sessions/cache.md) | Prompt cache lifetime; the cache trial; every agent's cache (research); keep-warm |
| [`sdk.md`](sessions/sdk.md) | The Agent SDK transport; Agent SDK and API keys (research); Agent SDK against `--bg` (research); Agent SDK against `--bg`, measured |
| [`cli-versions.md`](sessions/cli-versions.md) | Pinning the CLI versions (research); the checked CLI; the newest release (`cli: latest`) |
