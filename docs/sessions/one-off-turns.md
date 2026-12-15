# Sessions: one-off turns (BTN-142, `Agent.write`)

`wireChangelogs` in `src/service/chain-prompts.ts` connects `ChangelogDrafts` to the service's tracker, account and repository operations; `src/service/chain.ts` re-exports the entry point.

The optional `Agent.write(home, turn)` (`OneTurn`: `cwd`, `prompt`, `model`, `timeoutMs`) runs one turn that keeps no session and answers with its text; `runWithInput` (`src/agent/oneturn.ts`) feeds the prompt on stdin, so a long one never meets the Windows command-line limit, and kills the process tree on the timeout. Only reading tools, no MCP, nothing to approve:

- Claude: `claude -p --output-format json --no-session-persistence --strict-mcp-config --disable-slash-commands --tools Read,Glob,Grep [--model <m>]` (`writeArgs` in `src/claude/cli.ts`); `parseWriteAnswer` takes `result` and throws with the CLI's own words when `is_error` is set or there is no result. The cost is `total_cost_usd`, the tokens the sum of `modelUsage` (every call of the turn by model; the top `usage` counts only the last call), the model the costliest key of `modelUsage`.
- Codex: `codex exec --json --sandbox read-only --ephemeral --color never [-m <m>] -` (`writeArgs` in `src/codex/cli.ts`): the answer is the last `agent_message` item, the tokens are the `usage` of `turn.completed` (`input_tokens` holds `cached_input_tokens`), a `turn.failed` throws its message. Codex counts no cost and its events name no model: the cost is null and the model the one asked for. Without a model Codex takes the one of its own config, which a ChatGPT account may refuse.

Both were checked live on 2026-10-18; Codex's turn only in its form without `--json`, so reading the answer and the tokens from its events is not checked live (`docs/unverified.md`).

`Agent.write` returns the text with the turn's `TurnSpend`; the changelog keeps it with the version under the account folder it ran on (`ChangelogSpend`), and the dialog shows it (`docs/web.md`). A turn with `--no-session-persistence` or `--ephemeral` leaves no transcript or rollout, so Tally and `/stats` never count it. The turn cannot ask: neither tool list holds `AskUserQuestion`, `Edit`, `Write` or `Bash` (a test of `writeArgs` keeps it so), and the prompt says no one will answer a question.

## The changelog of a milestone

The one user of `Agent.write` is the changelog of a milestone (`src/changelog/`, BTN-142, BTN-209).

- **Where it runs.** `ChangelogDrafts` (`drafts.ts`) takes the account and model a new chain session of the project would get (`choiceFor` in `src/service.ts`) and runs in the project's main checkout with a 10-minute timeout; one operation per milestone at a time, a second ask gets the running one's result.
- **The source** is the changelog file in the main checkout (the project's `changelog` setting, `CHANGELOG.md` by default), read anew on every turn so the user's own edits there are kept. `changelogPlan` (`file.ts`) finds the milestone's section: a milestone named by a version (`v0.1`) owns `[0.1.0]`, its patches and, until its first tag, `Unreleased`; a tagged section is frozen and new tasks go into the next patch's section, which Even Keel heads itself (`docs/releases.md`).
- **The prompt** (`changelogPrompt`, `draft.ts`) has three modes:
  - `fresh` — the section from the milestone's `Won` tasks with their last comments (`milestoneTasks`, `docs/trackers.md`, each comment cut to `MAX_COMMENT_CHARS`);
  - `update` — the file's section with only the tasks it lacks, worked into it without rewriting the rest, a task the user already described is not repeated;
  - `edit` — the section and the user's words, no tasks.

  Every mode gets the tags and the frozen sections as "already released, do not repeat", and asks for Keep a Changelog groups in the language of the changelog file, else of `README.md`. It also gets the sections of the version line before the milestone's (`changelogPlan`'s `previous`: `0.1.x` for `v0.2`, for a milestone that is not a version the newest line of the file) as what the reader upgrades from: a fix, change or removal of something the section adds is folded into that entry or left out, and Changed, Removed and Fixed hold only what that release already had. Without the rule the v0.2 draft listed fixes of things new in v0.2 under Fixed.
- **The answer** is cut to its section (`answerSection`) and kept as a version in the database (`changelog_versions`, `docs/storage.md`) with the tasks it accounts for and the text its changes are shown against.
- **"Write"** puts the newest version into the file — the milestone's section replaced, or a new one put above the older versions — and commits only that file to the project's main branch of the main checkout without a task id (`commitChangelog`, `src/git/changelog.ts`): refused when the checkout is on another branch or the file has uncommitted changes, the CRLF line ends of the file kept; the next `git sync` pushes it.
- **The size**: on BTN `v0.1`, 172 tasks made a 183 000-character prompt (~200 000 tokens with the reads), 29 s and $0.42 on Sonnet.
- **The routes** are `POST /api/changelog/open|draft|again|add|edit|write` `{ project, milestone, instruction? }` (`docs/web.md`); `open` runs no turn — without a version it gives the task counts and the file's section (`ChangelogView.start`), and only `draft` writes the first one (BTN-747).
