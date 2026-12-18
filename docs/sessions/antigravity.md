# Sessions: Antigravity CLI

## Antigravity CLI (research)

Even Keel has no adapter for Google's Antigravity CLI (`agy`). This is the research before one: what the CLI gives against the `Agent` contract, checked live ([verified](../verified/accounts.md)).

### Account folders (BTN-2175)

Checked on 2026-12-18 with agy 1.6.0 on Linux (Ubuntu, and a Debian container), two Google accounts on the free plan, scratch folders only, file access read from `strace`.

**The answer: accounts can live in separate folders, apart from the user's own `agy` and the Antigravity IDE.** A launch needs both:

```
AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1 agy --gemini_dir=<folder> <subcommand or -p …>
```

- **`--gemini_dir=<folder>`** replaces `~/.gemini` as a whole. It is a hidden flag: `--help` does not list it, so a new CLI version may drop it without a word, and the check of a CLI version has to cover it. It goes before the subcommand; after `login` it is refused.
- **`AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1`** keeps the key in a file of that folder. Without it the CLI asks the OS keyring first, one entry for the whole machine, and neither the flag nor another `HOME` changes that: with a clean environment and a scratch `HOME` it still found the user's Secret Service through the default bus address.
- **What does not work:** `GEMINI_HOME`, `ANTIGRAVITY_APP_DATA_DIR`, `ANTIGRAVITY_CLI_CONFIG_DIR`, `XDG_CONFIG_HOME` and `XDG_DATA_HOME` changed no path. The hidden `--app_data_dir=<folder>` moves the key, the settings and the conversations but leaves `~/.gemini/config` shared with the IDE. Another `HOME` moves everything, but git, ssh and every tool of the session lose their configuration with it.

**What is in the folder:**

| Path | What |
| --- | --- |
| `antigravity-cli/antigravity-oauth-token-unified` | the key, plain JSON, mode 0600: `token` (access and refresh tokens, `expiry`), `auth_method`, `id_token_email`, `tier_display_name`; next to it an empty `…-unified-session`. Before a sign-in the CLI looks for `antigravity-oauth-token` |
| `antigravity-cli/` | `settings.json`, `brain/<id>/` with the transcripts, `conversations/<id>.db`, `conversation_summaries.db`, `presence/`, `log/`, `cli.log`, `cache/`, `installation_id`, the built-in skills and plugins, `daemon/cli-server.json` of the shared server |
| `config/` | `config.json`, `mcp_config.json`, `plugins/`, `projects/`: what the IDE shares when the folder is `~/.gemini`. `mcp add` and `plugin install` with the flag wrote only here |

**What stays outside it:**

- `~/.config/antigravity/credential-user-scope`, written by `agy server start`: 17 characters, the same for one account in any folder and any `HOME`, different for the other account, absent without a sign-in. Two folders share the file and the last server started wins. With the other account's value in it, a turn and `usage --json` still ran on the folder's own account.
- `/etc/antigravity/admin_settings.json`, read by every command, and reads of `~/.gemini/antigravity/daemon` and `~/.cache/antigravity/`, neither of which existed here.
- The binary's own folder: even with `AGY_CLI_DISABLE_AUTO_UPDATE=1` a run creates and deletes a `.update_test…` file there.
- A session's shell gets `ANTIGRAVITY_APP_DATA_DIR` but nothing that repeats the flag: a plain `agy` a session runs itself goes to `~/.gemini`.

**Two accounts at once.** With two folders signed in to two accounts, `login --status` and `usage --json` answered with each folder's own account and its own weekly quota. Two turns ran at the same time; `conversations list` showed only the folder's own conversations, and `--conversation <id>` of the other folder ended with `conversation "<id>" not found`. The shared servers ran side by side, each with its own port.

**The sign-in.** `agy login --no-browser` works without a terminal: it prints the link and takes the code from stdin, then prints `Signed in as <email> (<plan>)`. It gives up 5 minutes after the link (`login timed out after 5m0s`), and a code works only for the process that printed its link, so the page has to show that deadline and offer a new link. An expired access token was renewed and written back to the file. `agy logout` removes the folder's key but does not revoke it: a copy of the key in another folder went on working and renewing.

**Linux without a keyring.** When the keyring cannot be reached, the CLI falls back to the file by itself, with a warning on stderr on the host and silently in the container. A key file made elsewhere worked in the container at once, a turn included, without the variable. Set the variable anyway: a keyring that appears later would take the key out of the folder.

**The account's identity.** No command prints an id other than the email: it is in `login --status` and in `id_token_email` of the key file. `credential-user-scope` behaves like an id without the email, but it is undocumented, lies outside the folder and appears only after a server start. An adapter takes the email from the key file and hashes it where an email must not go.

**Not checked:** Windows and macOS with `--gemini_dir` (the variable alone was seen on Windows on 2026-12-18: the CLI stopped seeing the keyring's sign-in); a machine where the IDE runs at the same time; a sign-in, not only a read of the key, without the variable on a machine with no keyring; a paid plan.

### The project's set in one session (BTN-2176)

Checked on 2026-12-18 with agy 1.6.1 on Linux, without an account: the real CLI in `-p` mode against a local stub of the Gemini API that logged every prompt and tool list, and a local MCP server that logged every request with its headers ("The bench" below).

**The answer: one session can get its own MCP servers, plugins, rules and skills, and nothing of the account's `config/` or the IDE's.** There is no flag for it as in Claude Code; the way is a generated `--gemini_dir` per session whose `antigravity-cli` is a link to the account's:

```
<session folder>/
  antigravity-cli -> <account folder>/antigravity-cli   the key, settings, conversations
  config/
    .migrated          empty; must exist before the first start (below)
    mcp_config.json    {"mcpServers": {"<name>": {"serverUrl": "…", "headers": {"Authorization": "Bearer …"}}}}
    plugins.json       {"entries": [{"path": "<absolute path of a converted plugin>"}]}
    skills.json        {"entries": [{"path": "<worktree>/.claude/skills"}]}
    AGENTS.md          @[CLAUDE.md](<worktree>/CLAUDE.md), only when the repository has no AGENTS.md
```

```
AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1 agy --gemini_dir=<session folder> -p … --no-server
```

- **MCP.** The gateway's HTTP server connected with the session's own `Authorization` header and its tool answered. Two sessions of one account at the same time, with the same server name and different tokens, each called with its own. The account's `mcp_config.json` and plugins did not load.
- **Tools are lazy by default:** the prompt lists only their names, the schemas go to files in `antigravity-cli/mcp/<server>/`, and the model calls `call_mcp_tool`. These files are shared by the sessions of an account, so two projects with one server name and different tools would write over each other. `"tools": {"<tool>": {"eager": true}}` puts a tool into the request itself as `mcp_<server>_<tool>`.
- **Resume.** `--conversation <id>` went on from another session folder of the same account, also after the first folder was gone, and took the servers and rules of the new one. The folder can be made anew for each turn.
- **The `.migrated` trap.** On the first start in a folder without `config/.migrated` the CLI moves `antigravity-cli/skills` into that folder's `config/skills` and leaves a link in its place. Through the shared `antigravity-cli` this takes the account's skills into one session's folder, and the next session moves the link on. With an empty `config/.migrated` made beforehand nothing moved.
- **`antigravity-cli/skills` of the account still loads**, as the folder is shared. Even Keel's own account folder has none unless somebody puts them there.

**What a repository brings itself stays on.** Its `.agents/mcp_config.json`, `.agents/plugins/` and `.agents/hooks.json` loaded in `-p` with no question of trust. This is weaker than Claude's `--strict-mcp-config`:

- a plugin is switched off by its folder name in `config/config.json`: `{"plugins": {"<name>": {"enabled": false}}}`;
- an MCP server is not: the same name with `"disabled": true` in the session's `mcp_config.json` left the repository's server running. An enabled server of the same name does replace it;
- no way was found to switch off `.agents/hooks.json`: the settings schema has no key for it.

**Plugins.** A folder named in `plugins.json` loads with no install: its skills, rules, MCP servers and hooks (`SessionStart`, `PreToolUse` and `Stop` ran). It has to be in agy's format: `plugin.json` and `hooks.json` at the root. `agy --gemini_dir=<scratch folder> plugin install <path>` makes that copy from a Claude Code plugin without a sign-in, in the scratch folder only. Seen on two of this repository's:

- `linear`: the skill and the MCP server. The copy's `mcp_config.json` points at the upstream server, so Even Keel has to drop it: servers go through the gateway.
- `agent-bridge`: `PreToolUse`, `PostToolUse`, `SessionStart` and `Stop` hooks with the tool names translated; `PermissionRequest`, `PostToolUseFailure` and the `compact|clear` start are skipped with a warning. The commands become `node "./hooks/…"`, so `node` must be in the session's `PATH`. The scripts themselves still speak Claude Code's dialect, and the copy has no `PreInvocation` hooks, which the chat's messages and the handoff need: what each script becomes is in "Hooks" below.

**Rules.** `AGENTS.md` of the repository is read, `CLAUDE.md` is not. The include in the session's `config/AGENTS.md` brings `CLAUDE.md` in as a global rule.

- All files are added together, so the include goes only where the repository has no `AGENTS.md`, or the same text may come twice.
- Over 24,000 bytes the rest of the file is cut, with `<truncated N bytes>` in its place; 23 KB came whole.
- Includes are not followed inside an included file: neither Claude Code's `@docs/x.md` nor `@[x](docs/x.md)` in `CLAUDE.md` was expanded. Even Keel would have to expand them itself or leave them to the model to open.

**Skills.** `.agents/skills` is read by itself. `.claude/skills` and any other folder come through `skills.json`; a skill with the same name in both is listed once. A plugin's skills come with the plugin. The user's `~/.agents/skills` loaded without `--gemini_dir` and did not load with it, so the user's own skills also need an entry in `skills.json`.

**The row for `READS`** (`src/agent/projectRules.ts`):

```ts
{ own: 'AGENTS.md', fallbackPassed: true, skills: ['.agents/skills'], passed: ['.claude/skills'], plugins: 'all' }
```

`pluginReach` is `all` only once the hooks answer in agy's dialect; until then `skills`.

**Other ways, and why not:**

| Way | Result |
| --- | --- |
| `--settings` with `mcpServers` | refused: `unknown setting "mcpServers"`; the published schema has no key for plugins either |
| `--add-dir <folder>` with `.agents/` in it | the servers, plugins and rules loaded, but the folder becomes a second active workspace in the prompt, and the account's `config/` still loads |
| `agy acp`, `mcpServers` of `session/new` | the server connected with its header; only MCP, and it is another protocol than `-p`. A fallback if `--gemini_dir` goes away |
| a generated `.agents/` in the worktree | not tried: it clashes with a repository that has its own |

**Permissions.** Without `--dangerously-skip-permissions` a `-p` turn refuses MCP calls and reads outside the workspace, a package's skill among them; the CLI's message names `permissions.allow` with `mcp(…)` and `read_file(…)`.

**The bench.** `"modelProvider": "gemini"` in `settings.json`, a fake `GEMINI_API_KEY` and `GOOGLE_GEMINI_BASE_URL=http://127.0.0.1:<port>` send the model's requests to a local server, so prompts, tools and hooks are checked with no account and no quota. The model is a `customModelsConfig` entry with `modelName: "gemini-api://127.0.0.1:<port>/models/stub"`.

**Not checked:** a signed-in account, so the key's renewal through the link and a real model choosing these tools and skills; a running shared server, which does not start without a sign-in: its description is in the shared `antigravity-cli`, so a session might attach to one started with another `config/`, hence `--no-server`; Windows, where the link would be a junction, and macOS.

### Hooks, protection, the process (BTN-2177)

Checked on 2026-12-19 with agy 1.6.1 on Linux on the same bench: the real CLI in `-p --no-server` against the stub, so what the CLI does is seen and how a real model reacts is not. What comes from agy's documentation alone is marked so.

**The answer: nothing here stops an adapter.** Every hook of `agent-bridge` has a place in agy except `PermissionRequest`, which is not needed; deny rules hold with `--dangerously-skip-permissions`; a live session is told by a file lock; a session killed mid-turn goes on with `--conversation`. The open points are the size of the context window, which has to be a table of ours, and Windows.

#### Hooks

What a hook's answer does, in agy's own `hooks.json` format:

| Event | Answer | Seen |
| --- | --- | --- |
| `PreToolUse` | `{"decision":"deny","reason":"…"}` | the call does not run, the model reads `tool call denied by pre-tool hook: <reason>`, no `PostToolUse` follows |
| `PreInvocation` | `{"injectSteps":[{"userMessage":"…"}]}` | reaches the next model request mid-turn as a message of the user; in the transcript `USER_INPUT` with `source: SYSTEM_SDK` (a typed prompt has `USER_EXPLICIT`), and `num_turns` grows |
| `PreInvocation` | `{"injectSteps":[{"systemMessage":{"systemMessage":"…"}}]}` | glued to the tool's result as `<SYSTEM_MESSAGE>`; in the transcript `SYSTEM_MESSAGE` |
| `Stop` | `{"decision":"continue","reason":"…"}` | the turn goes on, the model reads `Stop hook blocked termination: <reason>`; the next `Stop` has `continuationActive: true`. After 10 in a row the CLI ends the turn itself |
| `SessionStart` | `injectSteps` | reaches the model; runs at the start of a conversation only, not on `--conversation` |
| `PostToolUse` | none needed | its input has `result` and `error`. A command that exits 3 has `error: ""` and the code in the text of `result`; `error` is filled when the tool itself failed. This is the replacement of `PostToolUseFailure` |

- **A hook fails open.** Exit code 2, output that is not JSON, an empty `{}`, a timeout and an unknown key all let the call through. An unknown key drops the whole answer, and only `antigravity-cli/cli.log` says so (`failed to unmarshal … unknown field`). A block is the JSON answer and nothing else; Claude's exit 2 does not work.
- **A long hook works:** `PreToolUse` with `timeout: 1800` held a call for 150 s, so the merge check fits.
- **A subagent runs every hook too**, `SessionStart` and `Stop` among them, with its own `conversationId` beside `rootConversationId`. The chat's messages, the checkpoint and `Stop` must act only where the two are equal.
- **The environment** of the `agy` process reaches hooks and commands. A command also sees `ANTIGRAVITY_CONVERSATION_ID` and `ANTIGRAVITY_ROOT_CONVERSATION_ID`.
- **`Stop` does not carry the agent's last message:** it is read from `transcriptPath`.

What each script of `plugins/agent-bridge/hooks/` becomes:

| Script | On agy |
| --- | --- |
| `mailbox` | `PreInvocation` with `userMessage`; on `Stop`, `continue` |
| `context-checkpoint` | `PreInvocation` with `systemMessage`, the fill read from the transcript ("The context" below) |
| `git-ban`, with the ban on Even Keel's address | `PreToolUse` on `run_command`: the command is `toolCall.args.CommandLine` |
| `merge-check` | the same, with `timeout: 1800` |
| `standard-gate`, `memory-conflicts` | `PreToolUse` deny on the tools that write (`args.Path`); the text after a read comes with the next `PreInvocation`. `SessionStart` on `compact` is missing: the marks are reset by the transcript's `CHECKPOINT` line |
| `checkpoint-mark`, the guard of `CHECKPOINT:` | `Stop` of the root conversation, with `continuationActive` against a loop |
| `schema-hint` | `PostToolUse` with `error`, the hint with the next `PreInvocation`. A built-in tool called with wrong arguments is refused with no hook at all; a failed MCP call was not tried |
| `permission` | not needed: with `--dangerously-skip-permissions` nothing asks, without it a call that needs approval ends the turn |
| `inbox` | `SessionStart`; on a resumed conversation the first `PreInvocation` (`invocationNum` 0) |

**The portable format is not enough.** Agent Plugins 1.1.0 hooks (`$schema` in `plugin.json` and `hooks.json`) also run in `-p`, with an input close to Claude's (`session_id`, `tool_name`, `tool_input`), and `additional_context` of `PostToolUse` reached the model. By the documentation they have a fixed 30 s timeout, no matchers and no `transcript_path`, so the merge check and the checkpoint cannot live there.

#### Protection

`permissions.deny` in `settings.json`, or in `--settings` for one session, holds with and without `--dangerously-skip-permissions`. The model reads `Permission denied for command(…). Matches user-configured deny rule…`.

| Rule | Refused | Passed |
| --- | --- | --- |
| `command(git push)` | `git push origin main`; the same after `&&`, `;`, a pipe, `env A=1` or `A=1`; `git 'push'` | `bash -c "git push"`, `echo $(git push)`, `git -C . push`, `/usr/bin/git push`, `sudo git push`; rightly `git pushx` and `echo git push` |
| `regex:` | each token is exactly one word: `git push .* --force.*` refused `git push origin --force` | the same rule on `git push --force` and `git push origin main --force`; `git( .*)? pull` matched nothing |
| `read_file(<path>)`, `write_file(<path>)` | the file tools | `cat <path>` in a command |

A rule with a broken regular expression or an unknown action is skipped in silence while the others work.

So the adapter lists literal prefixes as Codex and Copilot get them (`protectionRules` in `src/sessions/protection.ts`), and what a prefix cannot see (`bash -c`, a full path, Even Keel's address) is the `git-ban` hook's, as on the other agents.

#### The process and liveness

- **One process a turn.** With `--no-server` a turn is one `agy` process; every command is its child in a session of its own (`setsid`).
- **The sign of life is the lock, not the file.** A live process holds `presence/<id>.lock` through `flock`, seen in `/proc/locks` with the pid. After an exit or a SIGKILL the file stays and the lock is gone.
- **SIGINT or SIGTERM mid-command:** the process ends in about 250 ms with exit code 1, the command dies with it, `stream-json` ends with `result` of `status: ERROR`, `error: interrupted`, and the step in the transcript is `CANCELED`. What a command started with `setsid nohup` lives on.
- **SIGKILL** leaves the command an orphan and writes no `result`. The adapter stops with SIGTERM and looks for orphans by `TASK_MARK`, as for OpenCode and Copilot.
- **Going on after a kill works:** `--conversation` shows the model the cut call as `Tool execution was canceled` and says that subagents and background tasks were stopped.
- **Trap: two processes on one conversation are not refused.** A second `--conversation <id>` beside a live first one started and both ended with `SUCCESS`. A resume has to wait for the first process to be gone.
- **Trap: a background command holds the process.** When a command outlives its wait (`WaitMsBeforeAsync`), the model's turn ends, but the process stays and `result` does not come until the command ends (`root agent idle; waiting for 1 background task(s) to finish` on stderr). A dev server would hold it for ever. The end of a turn is the transcript's or the `Stop` hook's, then SIGTERM.

#### The context

- **The fill:** `input_tokens` leaves the cache out. A prompt of 60,000 tokens with 40,000 cached gave `input_tokens: 20000`, `cache_read_tokens: 40000`, so the fill is their sum plus `output_tokens`, on the last `PLANNER_RESPONSE` of the transcript. `usage` of `result` adds up over the whole conversation, `--conversation` included, and is no fill.
- **The window is told nowhere in `-p`:** not in `agy models`, a hook's input, `stream-json`, the transcript or `conversations/<id>.db`. By the documentation only the terminal's status line (`context_window_size`) and `agy acp` have it. The adapter needs a table by model with a setting over it; the models page names up to 512K for two models.
- **Auto-compaction** takes its threshold from `AGY_CLI_AUTO_COMPACT_OVERRIDE` (a number, `800K` or `80%`) and works in `-p` too. Its trace is a `checkpoint` step in `stream-json` and a line with `type: CHECKPOINT`, `source: SYSTEM` in the transcript. The step's own `usage` is spend, not fill.

#### The limits of a paid plan

From the documentation and the changelog only; no answer of a Pro account was found.

- The models fall into two groups (Gemini; Claude and GPT), and each group shares a five-hour and a weekly limit. The free plan has the week alone.
- `remaining_fraction`, `remaining_amount` and `reset_time` may each be missing from a bucket: that is "unknown", not zero. A Workspace Team account gets groups with no buckets.
- The refusal's text is `5-hour usage limit reached`.
- With an API key `agy usage` answers with an error (seen live), so such an account shows its spend, not a limit.

**Not checked:** Windows (the process tree, what stands for `flock`, the stop, orphans) and macOS; a signed-in account and a real model; the shared server, which does not start without a sign-in; a paid plan; hooks on a failed MCP call; `fullyIdle` of `Stop` while a background command runs.

### What agy gives against the `Agent` contract

By the methods of `src/agent/contract.ts`:

| Method | On agy | State |
| --- | --- | --- |
| `env` | `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1`, `AGY_CLI_DISABLE_AUTO_UPDATE=1`, `TASK_MARK`; the folder is the flag `--gemini_dir`, not a variable | ready |
| `launch` | `-p --output-format stream-json --no-server --dangerously-skip-permissions` with the session's folder; the id is in the `init` event | ready |
| `resume` | the same with `--conversation <id>`, after the old process is gone | ready |
| `reply`, `typeIn` | none for a turn that ended: there is no process, so the next message is a `resume`. Mid-turn the `mailbox` hook delivers | as on Codex |
| `stop`, `unstop` | SIGTERM; "stopped" is a mark in our own record, so `unstop` takes it back | ready; Windows open |
| `sessions` | our own registry of turns, live by the process and the lock on `presence/<id>.lock` | ready; Windows open |
| `tail`, `record`, `feed`, `feedFile`, `transcripts` | `brain/<id>/.system_generated/logs/transcript_full.jsonl`, a line a step | ready; the format is undocumented |
| `authStatus`, `login`, `logout` | `login --status`; `login --no-browser` with a link and a code, 5 minutes; `logout` | ready |
| `usage` | `agy usage --json`, spends no quota | the free plan seen, a paid one not |
| `contextWindow` | nothing to ask | a table and a setting of ours |
| `models` | `agy models`; `--model`, `--effort` | ready |
| `version`, `pinned`, `latest` | Google's manifest with a sha512; a copy of our own with the updates off | ready; a new version must be checked for `--gemini_dir` |
| `write` | `-p` in a scratch folder with no MCP servers; read-only through `permissions` | not tried |
| `image` | not looked at | open |
| `warm`, `remote` | no fork that leaves no transcript was found; no Remote Control bridge | left out, both are optional |
| `SessionStart.mcp`, `.plugins`, skills, `CLAUDE.md` | the session's own `config/` (BTN-2176) | ready |
| `SessionStart.protection` | `permissions.deny` through `--settings`, plus the `git-ban` hook | ready |

### The adapter's plan

Nothing of it is filed: whether to build the adapter is the maintainer's decision. The estimate is 20 to 31 tasks.

**The preview, 4 to 6 tasks:** a chain can run on agy and the page shows it.

1. The turn: the session's folder, launch, resume, stop, liveness, the registry of turns. Windows is checked here first, as the rest stands on it.
2. The transcript: the feed, the summary, the context fill, the table of windows.
3. Accounts: folders, the sign-in from the page, the status.
4. Limits, models and effort.
5. Tally: the new source, Gemini's prices, quota in fractions.
6. The CLI's own copy, the pinned version and the version check, `--gemini_dir` in it.

**Parity, 15 to 25 tasks,** in this order:

1. The project's set: the gateway's MCP servers, converted plugins, rules, skills.
2. `agent-bridge` in agy's dialect: the chat's messages and the handoff first, then the bans and the merge check, then standards, memory conflicts and the schema hint.
3. Protection.
4. Questions (`ask_user`), project chats, turns of their own, pictures, the logbook, secrets, orphans after Done.
5. Machines: the account's identity, installing on a machine.
6. Docker, Linux without a keyring, macOS.
7. The page, notifications, the guide, and a live check of each area.

The handoff stands on parity step 2, so a preview without it suits only tasks that fit one context.
