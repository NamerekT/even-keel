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
- `agent-bridge`: `PreToolUse`, `PostToolUse`, `SessionStart` and `Stop` hooks with the tool names translated; `PermissionRequest`, `PostToolUseFailure` and the `compact|clear` start are skipped with a warning. The commands become `node "./hooks/…"`, so `node` must be in the session's `PATH`. The scripts themselves still speak Claude Code's dialect (BTN-2177).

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
