# Uninstall

`even-keel uninstall` removes the service and the hook Even Keel added to the `settings.json` of its Claude account folders; nothing else:

```sh
even-keel uninstall
```

From a clone, on Windows:

```sh
node dist/src/cli.js uninstall
```

On Linux and macOS:

```sh
service/uninstall.sh
```

On Windows it removes the start at sign-in with its host. If the host's program is gone from its folder while Even Keel still runs, it stops and says so: quit Even Keel from its tray icon and run it again. A Windows service `EvenKeel`, if there is one, is removed too, which needs PowerShell 7 as administrator (a clone: `service\uninstall.ps1`).

Sessions it started keep running: they belong to the CLI's daemon, so finish or stop them first (`claude agents` lists them). The rest stays where it is, for you to remove by hand.

## The installation

**Installed with npm:** remove the package, then the [data folder](service.md#installed-with-npm), which holds everything listed for a clone's folder below.

```sh
npm uninstall --global even-keel
```

**A clone:** delete its folder. It holds the code, `.env` with the tracker credentials, the config, `logs/` (Windows and macOS; on Linux the log is the journal), and `state/` (`EVEN_KEEL_STATE_DIR`) with:

- the state database, `state/even-keel/`: the chain, the launch log, closed tasks. With `EVEN_KEEL_DB_HOST` set, the database is on [your own Postgres](postgres.md): drop it there;
- the installed packages, `state/packages`;
- the embedded statistics database, `state/tally/pgdata`. On your own Postgres the statistics stay in that database.

## In each project's repository

- the worktrees of unfinished tasks in `.claude/worktrees/` with their branches `<key>-<number>/task` (`git worktree list`, then `git worktree remove` and `git branch -d`), and the slots of a project with `slot`;
- the lines `.claude/worktrees/`, `.temp/` and `/.codex/rules/even-keel.generated.rules` Even Keel added to `.git/info/exclude`, and that rules file itself;
- only where an old version, from before sessions got plugins as packages, installed a tracker plugin into the project: `claude plugin uninstall huly@even-keel --scope project` (or `github@…`, `linear@…`, `gitlab@…`, `jira@…`, `forgejo@…`), then commit `.claude/settings.json`.

## In your Claude Code config

And the other agents':

- the plugin credentials in the `env` of `~/.claude/settings.json`, and the marketplace (`claude plugin marketplace remove even-keel`);
- the extra Claude account folders in `~/.claude-accounts` (`EVEN_KEEL_ACCOUNTS_DIR`), each still signed in until you run `claude auth logout` with its `CLAUDE_CONFIG_DIR`;
- the Codex ones in `~/.codex-accounts` (`EVEN_KEEL_CODEX_ACCOUNTS_DIR`) the same, with `codex logout` and its `CODEX_HOME`;
- the OpenCode ones in `~/.opencode-accounts` (`EVEN_KEEL_OPENCODE_ACCOUNTS_DIR`), whose credentials are in `data/opencode/auth.json` and, since OpenCode 2, in `data/opencode/opencode.db`: deleting a folder signs it out;
- the GitHub Copilot ones in `~/.copilot-accounts` (`EVEN_KEEL_COPILOT_ACCOUNTS_DIR`), each a `COPILOT_HOME` of its own;
- project memory, moved to `~/.claude-memory/<project>` with `~/.claude/projects/<project>/memory` linking to it: Claude Code keeps using it through the link, so leave it unless you want the memory gone too.

Your Claude Code configuration was moved into `~/.claude-config` the same way, each item leaving a link behind:

- skills from `~/.claude/skills` to `~/.claude-config/skills/<name>`, with one more link in `~/.agents/skills/<name>` for the other agents;
- `~/.claude/agents`, `commands`, `hooks`, `output-styles` and `rules` to `~/.claude-config/agents` and the like.

Leave them, or move the folders back in place of the links. `~/.claude-config` is a git repository too, with copies of your `CLAUDE.md` and `settings.json`; its `.git` folder can go. An older version kept these folders in `~/.claude-skills`, `~/.claude-agents` and the like, which now link to `~/.claude-config`: delete those links only after moving the folders back.
