# The feed of a Claude session

What the page shows of a Claude transcript: the lines of the feed, the whole transcript, and the history of a session that goes on as a copy. How one file is folded once for all its readers (`FoldCache`) is in [`agents.md`](agents.md), "Agent adapters"; the window that shows it, in [`panel.md`](../web/session-panel/panel.md).

## The lines

The progress feed on the page is the last 30 lines of the fold (`TranscriptFold`): texts and tool calls, API errors and the person's prompts (`kind: 'prompt'`). Requests do not go into the handoff on a limit.

- **A prompt line is shown for** a `user` record that has no `isMeta`, is no tool result and whose `origin.kind` is `human` or absent; client context blocks in it (`<ide_selection>`, `<pasted_content>`) stay in the text.
- **A slash command** typed into the CLI is a `user` line of `<command-message>`, `<command-name>` and `<command-args>` tags; the skill it runs follows as an `isMeta` line. The feed shows it as typed, `/<name> <args>` (`src/sessions/cliCommand.ts`), so the page's echo of the send lands on it. A built-in command's `<local-command-stdout>` (a `user` line or a `system` line of subtype `local_command`) and its `isMeta` `<local-command-caveat>` are not shown; the output ends the turn the command's line started, unless the model answered in it (BTN-2005). The same tags pasted into the page's field stay text ([messages.md](messages.md#the-reply-replyprompt-btn-182), BTN-2384). Tally's first prompt still skips command lines by their raw tags.
- **A message that came mid-turn** from Remote Control or the terminal has no `user` line: the CLI writes it as an `attachment` of type `queued_command` (the prompt in `prompt`, `origin.kind: "human"`) next to a `queue-operation` `remove` with `absorbed_mid_turn`. The feed shows it as a prompt without starting a turn.
- **Not shown** (BTN-1504): the session's own task notifications (another `origin.kind`) and the notice the CLI queues after a resume about the last process's background command (no `origin`, only `commandMode: "task-notification"`); their `enqueue` is no waiting message.

## Narration and thinking (BTN-2596)

What the model says between tool calls is often not a `text` block in the transcript but a `thinking` one, and the feed shows it as the agent's text: in the chat, as the card's last word and as the session's last message. **The model's thinking itself is never read out of transcripts.**

The sign is the line's `thinkingDisplay`, how the CLI asked the API to show the thinking:

- **`updates`:** the thinking is written as a `thinking` block with an empty text and a signature; a `thinking` block with text is narration. It may follow the empty one in the same message, or stand alone when the response did no thinking.
- **Any other value, or none:** no `thinking` block is shown. There a block with text may be the model's summarized thinking, which the line does not tell apart from narration.

Seen on 611 transcripts of CLI 2.1.219–2.1.358 (2026-12-27): under `updates` not one block with text was long, while records without the field (the desktop app up to 2.1.295) hold summaries of up to 16,000 characters. Narration written without the field stays hidden.

## What counts as an edit (BTN-2593)

- **File tools:** `Edit`, `Write`, `MultiEdit`, `NotebookEdit`, with their lines counted from the call.
- **A shell call that changed files** (`src/sessions/shell-edit.ts`): the line keeps the command and names the files with the lines added and removed (`FeedLine.edit`); the stage is `edit` and the README badge's action `Edit`, unless the command is a test, a commit or a merge. `.temp/` does not count.
  - The files are those of the result's `toolUseResult.bashEditDiff`. The CLI sends it for some models only (seen with Opus, not with Sonnet or Haiku) and for files in git.
  - Without it, a command that did not fail counts what its text plainly writes inside its folder (`writtenFiles`, [protection](protection.md#project-standards-btn-359)), with no lines told. A script names nothing this way.
  - A result that comes after its line was given is sent again in `Feed.edits`.
- **Codex, OpenCode and Copilot:** only their own edit tools.

## The whole transcript

"Whole transcript" is `GET /api/sessions/<id>/transcript`: the same fold without truncation (`whole`), with the full command in `detail` for Bash and PowerShell. For a live session the window reads on with `?after=<how many lines it already has>`: lines are only appended, so a line, once given, keeps its place.

**Cut by the compactions** (BTN-1920, `src/sessions/feed-cut.ts`). The chat opens a long transcript at its last compaction. The cut is made where the file is (the hub or the session's machine), so the old part neither travels the link nor reaches the DOM.

- **Parameters.** `tail=1` — from the last compaction on; `before=<line>` — the segment before that line; with it `call=<id>` or `at=<moment>` — down to the segment that has it; `all=1` — everything before. A segment begins with its compaction line.
- **Answer.** `from` is the index of the first line given. `older` holds, of the lines before it, those the whole chat is read from: prompts and answers, pictures, checks, shared files, questions.
- **No cut.** A service or a machine of an older build answers the whole feed with no `from`, and the page takes it. So does the page for the agents whose transcripts have no `compact` line (only Claude's do).

## The history of a copy (EKR-243, `src/sessions/lineage.ts`)

A resume may go on in a copy under a new session id ([`agents.md`](agents.md), "Resuming"). What the CLI puts into the copy's file depends on compactions (seen on 2.1.346, 2.1.353 and 2.1.354):

- **No compaction before:** the whole history.
- **After a compaction:** only the last `compact_boundary`, the messages it kept and what came after it. The rest stays in the old session's file alone.

An entry both files have carries the same `uuid`. A `derived-from` entry at the start of the copy names the sessions it came from, for a copy of a copy all of them, the oldest first: `{"type":"derived-from","sessions":[{"type":"claude_code_session","id":"…","via":"fork"}]}`. An item with `via: "compact"` is not a session to read before this one.

The page's read (`FeedExtras.earlier`) joins the files through that entry, so nothing is kept in the database and copies made before EKR-243 show whole too:

- **Order.** The lines of the earlier sessions come first, the oldest on top, then the copy's own. An entry several files have is shown once, from the oldest of them. An earlier session is cut after the last entry a later one shares: what it did past that point is not the copy's past.
- **A missing or unreadable earlier file** is passed over: the feed starts with what there is.
- **The count for `?after=`** covers the earlier lines. They are kept with the copy's fold, so an earlier file that grows or goes away does not shift an open window.
- **`FeedLine.earlier`** is the id of the earlier session on its lines, whose `entry` counts in that session's file. The logbook leaves these lines out ([`logbook.md`](logbook.md), "The numbers").
- **Pictures, files and opened calls** of the earlier lines are found under the copy's id.
- **Everything else is the copy's own file:** the context, the tokens, the number of compactions, the turn, the commands that run, the working folder, the handoff note.
- **On another machine** the machine that has the files joins them, so an older version there still answers with the copy alone.
