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
