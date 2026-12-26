# The Leaks page (BTN-2029, `web/src/leaks/`)

`/leaks` shows where one project's sessions spend tokens and time they need not: each finding is a number against a
norm, and a finding over its norm opens advice on what to change. It reads Tally like `/stats` ([stats](../stats.md));
the frame, layout and texts of the whole feature are in BTN-2026, whose subtasks add more findings to the same page.

## The page

- **The header.** "Leaks" comes after "Statistics" in the header and the mobile menu (`LeaksLink.tsx`): a plain link,
  with no count, and the header reads no leaks. The page opens on the project it last showed (`localStorage`
  `even-keel.leaks.project`; none yet — the first shown project, `pickProject`).
- **Filters.** The period (the `/stats` `PeriodPicker` and its URL parameters, `web/src/stats/search.ts`), "Test
  projects" (the same stored switch `statsShowTests` as `/stats`, `view/tests`), one project (`?project=<id>`, a
  pick is stored for the next visit) and the machine when there is more than one. The gear right of them opens the
  Norms.
- **Sections.** "Session start", "While working" and "Tasks" (`LEAK_SECTIONS` in `src/stats/leaks.ts`), each a card of
  the findings over their norms (`LeakRow.tsx`); a section with none says everything is within the norm. The "Within
  the norm" card at the bottom lists the rest behind Show/Hide. "Postponed" (`PostponedCard.tsx`), above it, lists
  the postponed items of [Connected but barely used](#connected-but-barely-used-btn-2032) with their day of recount.
- **Advice.** A row's button opens `AdviceModal.tsx`, one modal for every finding: what was found, what to do, the
  worst rows, and a small "Change the norm" link that opens the Norms on that finding's line.
- **A task or a session of the advice** (`TaskCell.tsx`, BTN-2517). The tables of the long ramp, the loops, the
  estimate and the big model begin with the task: its key (`TaskLink`) opens the card over the window through
  `cardAddress`, Ctrl+click and the middle button a new tab; its title is cut under it. The key in a finding's own line
  works the same (`Part` `{ task }`). The chat button opens the transcript only to read (`SessionChat.tsx`): the row's
  `sessionId` where it has one, else the task's only session or the list of several (`taskSessions`, asked through
  `history/task` when the state has none). The chat and the list are dialogs beside the advice, not in it, so Escape
  closes only the top one. A row without a task has no link, a name like `ABC-FIX` neither; a session whose file is gone
  opens the window that says so.
- **Without Tally.** Stats off or unchosen, the answer's `state: 'off'` gives one note with a button: Tally never
  chosen — the setup step `stats`; else Settings → Even Keel → Statistics. Below it the page still shows the
  findings Even Keel counts itself ([below](#findings-without-tally-btn-2031)) in the same sections.
- **Machines that did not answer.** A machine of the project's pool off the link, failing or late is named in a band
  above the sections ("No answer from …"): its files are not counted.
- **The read.** `leaksKey` in `useLeaks.ts` holds the query, the norms the project ends up with and the project's
  choices, so a saved norm reads again at once; the server's stats cache is keyed by them too (`StatsReader.leaks`).

## Norms (`src/stats/leaks.ts`)

A finding shows only above its norm. The norms are settings `stats.leaks.<name>` at the levels Even Keel → project, as
`stats.checkpointShares.*` ([inventory](../settings/inventory.md)): live, in `config-export`/`config-import`.

| Key | Default | Range | Finding |
| --- | --- | --- | --- |
| `startTokens` | 40,000 | 1,000–1,000,000 | session start |
| `rampTokens` | 80,000 | 1,000–1,000,000 | long ramp |
| `rereadShare` | 10 (%) | 1–100 | rereads |
| `loopRepeats` | 3 | 2–100 | loops |
| `overEstimate` | 3 (times) | 1.5–100 | far over the estimate |
| `smallTaskMinutes` | 10 | 1–600 | a big model on a small task |
| `hookTokens` | 500 | 10–100,000 | hook on every message (BTN-2030) |
| `heavyTokens` | 20,000 | 1,000–1,000,000 | heavy tool answers (BTN-2030) |
| `instructionBytes` | 13,000 | 1,000–1,000,000 | CLAUDE.md and memory (BTN-2031) |
| `fileLines` | 800 | 100–100,000 | big files (BTN-2031) |
| `unusedShare` | 5 (%) | 1–100 | connected but barely used (BTN-2032) |

All are whole numbers but `overEstimate` (`isLeakNorm`, `LEAK_NORM_LIMITS`). The Norms modal (`NormsModal.tsx`,
`norms.ts`) shows the chosen project's norms, each with the "shared / own" chip: a changed line saves the project's
own value, a line put back to shared drops it. Settings → Statistics has no copy, only a row with a button to `/leaks`.

## Findings (`src/stats/leaks-reader.ts`)

Every session of the project counts, the chain's and hand ones (`scope` is always `all`): the rules, packages and
reading habits that leak are the same. Project chats do not count. Each finding is one SQL query over the period's
messages of the project (`SCOPED`) and a `map*` function that judges it against the norm.

- **Session start** (`mapStart`) — the median context of the first request of each session's main thread.
- **Rereads** (`mapReread`) — a `Read` with the same `input_hash` as one before it in the same stretch: session,
  agent and compaction number. The hash includes `offset`/`limit`, so reading a file in parts is no repeat; a read
  after an `Edit`/`Write`/`MultiEdit` of the same path is none either — the file changed. The figure is the share of
  repeats among all reads; the advice names the most reread files.
- **Loops** (`mapLoops`) — one agent's calls in a row with the same tool name and `input_hash`, each an `error` (not
  `denied` or `hook`) with the same `error_text`; a series of the norm's length or longer counts.
- **Long ramp** (`mapRamp`) — the context of the main thread's request that made the session's first edit
  (`Edit`/`Write`/`MultiEdit`/`NotebookEdit`); sessions without an edit do not count. The figure is how many
  sessions are over the norm; the row names the worst.
- **Far over the estimate** (`mapOverEstimate`) — closed tasks with an estimate whose work is at the norm's times of it
  or over, a task belonging to the period by its first answer. The work is the task's active time without
  [the wait for commands](#work-and-the-wait-for-commands-btn-2518). "Splitting was offered" marks a task one of
  whose sessions loaded `tasks:split` through `Skill` (Tally keeps no task history, so nothing else counts).
- **A big model on a small task** (`mapBigModel`) — tasks whose own estimate is at most the norm's minutes, whose main
  thread ran on the provider's top family (`fable`, `opus`, `sol`) with effort `high` or above. "Small" is by the
  estimate, never by the time spent. The figure is the money, API credits included; the share of the weekly limit is
  in the hint.
- **Hook on every message** (`mapHooks`, "Session start") — the period's rows of `hook_texts` in the project's
  sessions, grouped by event and the text's first 40 characters with digits masked, so "Context is now ~151k tokens"
  and "~152k" are one hook. The figure is the heaviest group's average per firing; it is over when that is above the
  norm. A group's machines are named only when the period's sessions ran on more machines than the hook fired on
  ("only Workstation"): a hook lives in one machine's settings. The hub's own sessions carry no machine and are named
  by the service's machine (`ownMachine`, `StatsReader`); the page shows a machine's name, as the filter does.
- **Heavy tool answers** (`mapHeavy`, "While working") — calls whose `result_chars` is above the norm, grouped by
  tool and `command` (a leading `cd <folder> &&` or `;` dropped, so one command from two folders is one row) or, for a
  tool without a command, its `brief`. The figure is how many calls of those with a known size went over, with their
  tokens in all; the rows are the heaviest groups.

Both count tokens from characters at four a token (`CHARS_PER_TOKEN`): Tally keeps no tokenizer, and the page writes
those numbers with "≈". Only Claude transcripts have `tool_calls` and `hook_texts`, so Codex, OpenCode and Copilot
sessions add nothing to these two.

### Work and the wait for commands (BTN-2518)

An estimate is minutes of the agent's own work, while Tally's active time holds the commands a session waits for. "Far
over the estimate" (`OVER_ESTIMATE`) therefore splits the active time of each task:

- **The wait** is the main thread's shell commands (`tool_calls.command` is set) that ran longer than a minute from
  the call to its answer, each cut at the end of its turn, as the active time is. The stretches are joined, not
  summed: commands side by side are one wait. It is never more than the active time.
- **The work** is the rest: shorter commands, every other tool, however long, and a subagent with its commands. `×N`
  and the norm are the work against the estimate.
- **The commands** of a task (`OverEstimateRow.commands`, three at most) are its waits grouped by command, a leading
  `cd <folder> &&` dropped, with the times, the minutes and the session and call of the longest run. The transcript
  times commands sent together till the last of them ends, so a `cat` beside a test run looks as long as the run: the
  common time goes to the command begun first, and the minutes of the commands add up to the wait. A short command
  begun before a long one beside it takes the long one's time.
- **Over only by the wait** (`OverEstimateLeak.waited`) — tasks whose work is under the norm but whose whole active
  time is at it or over: their count, the minutes they waited and the longest waits. They keep the finding on the page
  by themselves; the row then shows their count "by waiting". In the window they end the table, and each cause has its
  advice: more work — split before the start; more waiting — run only the change's tests and look at the longest
  commands.

`task_estimates.fact_ratio` stays the whole active time against the estimate: the rules' comparison
(`src/stats/rules-reader.ts`) and older numbers count by it.

### How they are read

`readLeaks` runs them for one project's key over the period and returns `StatsLeaks`. The nine queries go at once, and one that fails does not blank the page (BTN-2037): its finding reads as
empty and `StatsLeaks.failed[id]` holds the notice `leaks.unread` (`timeout: true` for Postgres's `57014`, the
reader's `statement_timeout`; otherwise the error's text in `detail`). The page shows such a finding as "no data" with
the notice's text for its line. Only when every query fails is the whole answer an error, as any read.

**Query shapes.** The project filter over `BASE`'s attribution is estimated at one row while it holds tens of
thousands (as in BTN-1357), so the planner loops over anything joined to `scoped` by a computed value. The queries
therefore join the period's messages only by a key and do the rest with windows and grouping:

- Rereads: the stretch is `sum(cut)` over one stream of reads and compactions per session and agent; the last edit is
  a running `max` over one stream of reads and edits per session and path; a repeat is `lag` over session, agent,
  stretch and `input_hash`. A compaction or an edit in the same second as a read sorts after it. Only the previous
  read needs a look: an edit between an earlier read and this one lies between the previous and this one too.
- A big model: the picked main-thread messages (materialized) each look up their own 7-day shares through the
  `limit_shares_stored_key` index, are summed by task, and only then joined to `tasks`.

`src/stats/leaks-equal.test.ts` holds the bodies before BTN-2037 and checks both shapes return the same rows on one
fixture. On the live BTN month (about 30 days) all nine took under 9 s together on four cores, against 197 s for
the big model alone before ([verified](../verified/sessions.md)).

## Findings without Tally (BTN-2031)

Some findings need no transcripts: Even Keel reads them from each machine's disk, so an edit shows at once and the page
has them with stats off too. Every machine of the project's pool, the hub's own and those on the link, answers the
service command `leaks.here(project, fileLines)` (`readLeaksHere`, `src/leaks/here.ts`) with its `LeaksHere`; the hub
asks them all at once and waits `HISTORY_ASK_MS` (5 s), as `history.task` does (`leaksInventory`,
`src/service/leaks-inventory.ts`). One off the link, failing or late goes into `missing` and the page's band; one
without the project's folder is left out. `mergeInventory` (`src/leaks/merge.ts`) joins the answers into
`LeaksInventory`; a row found on only some of the machines that answered carries their ids (`OnlyOn`), and the page
says "only Workstation".

- **CLAUDE.md and memory** (`instructions`, "Session start") — the user's `<globalDir>/CLAUDE.md` (account folders
  get a copy of it, [share](../accounts/share.md)), the project's instruction files Claude reads, taken from its branch
  (`git show`, `instructionsFor`), and `MEMORY.md` of `sharedMemory`. Sizes are UTF-8 bytes, each file with its
  sections by `#`/`##` headings (`sectionsOf`). The figure is the biggest file; the advice lists the files with their
  biggest sections and the machine to edit a file found only there.
- **Big files** (`bigFiles`, "While working") — `git grep -I -z -c '' <branch>` gives each file's lines (a project
  without git: its folder's files). Only code files count, by extension (`isCodeFile`, `src/leaks/files.ts`), outside
  library and build folders and without `.min.*` and `.d.ts`; a file marked `linguist-generated`,
  `linguist-vendored` or `linguist-documentation` in `.gitattributes` is the project's own exception. With Tally only
  the files the period's sessions read count, with their reads and ≈ tokens (`StatsReader.fileReads`, `Read` calls by
  `brief` and `result_chars`); without it every such file. The advice names the ten heaviest.
- **Hooks** — the `hooks` of `<globalDir>/settings.json` (after `stripSettingsGuard`, level "user") and of the
  branch's `.claude/settings.json` (level "project"): event, matcher, command. The `hooks` advice gets their table with
  the level and the machines. Without Tally the hooks row counts those on every message or tool call
  (`EVERY_MESSAGE_EVENTS`) and is never over its norm: how much they add needs `hook_texts`.
- **What the start is made of** — the head of the project's newest transcript on each machine (of the eight last
  touched, `projectTranscripts`); the hub takes the newest of all. Its tokens are the first assistant answer's
  `usage`; its parts are `prompt_snapshot.systemPrompt`, the snapshot's built-in tools, MCP (the `mcp__*` schemas and
  `deferred_tools_delta.addedLines`) by server, `skill_listing.content` by skill and `instructions.files` by file, at
  four characters a token; "other" is the rest. The project's packages show here, as MCP servers and plugin skills,
  not as a finding of their own. With Tally the `start` figure stays Tally's median and the advice adds this
  breakdown; without it the figure is this session's start.

## Connected but barely used (BTN-2032)

`unused` ("Session start", `mapUnused`) — MCP servers and skills loaded into the project's sessions but called in a
share of them below the norm `unusedShare`.

- **Loaded.** Tally's `session_loads` (step 27, [schema](../tally/schema.md)): per session, the MCP servers whose tools
  the CLI listed (`mcp__<server>__*` of `prompt_snapshot.tools` and `deferred_tools_delta.addedLines`) and the skills
  of `skill_listing.names`. "Hidden skills" keep a skill out of the listing only with "Trim the tools" on; off, the
  CLI lists every skill, and a hidden one goes on showing as loaded.
- **Called.** A tool call `mcp__<server>__*` counts for its server, a `Skill` call for the skill its `brief` names. A
  skill run as a slash command is no tool call and does not count; subagents leave no trace of their loading in the
  transcript and are left out.
- **The figure** is the number of items under the norm; the rows, worst share first, give sessions loaded and called.
  Sizes are not Tally's: the page takes each item's tokens from the start breakdown above (`loadTokens`,
  `web/src/leaks/findings.ts`), so an item missing from the newest transcript has none, and the caption sums the known.
- **The window** (`UnusedModal.tsx`, not `AdviceModal`) — a table of what, size and called, and a choice per row:
  "Turn off" (a skill: "Hide"), "Postpone", "Keep". "Turn off" is blocked for an MCP server of no package or of the
  project's tracker (`leakServers`). Below it "What Even Keel will do" is rebuilt from the choices; "Apply" sends
  `leaks/apply`.
- **Apply** (`applyLeaks`, `src/leaks/apply.ts`) changes only Even Keel's settings: a server off turns its package off
  in the project's set, a skill off goes into "Hidden skills" (shared by every project). A person's files stay. Every
  item's choice, `off` too, is written to the state table `leak_choices` (step 92, [steps](../storage/steps.md)) with
  its moment (`LeakChoices`, `src/leaks/choices.ts`) and comes to the page in `state.leakChoices`.
- **Counting after a choice** (`cutsOf`). A kept item never shows. A postponed one is hidden for `POSTPONE_DAYS` (7)
  and listed in "Postponed"; then it is counted again only by sessions started from the local day after it was
  postponed. A turned-off item is counted that way at once, so it leaves the finding and comes back only if new
  sessions load it again.
- **Return.** Project settings → Sessions lists the postponed and kept items (`LeakChoices.tsx`); "Return" sends
  `leaks/return` and drops the choice. A turned-off item comes back by turning the package on or unhiding the skill.

## Server

- `GET /api/stats/leaks?from=&to=&project=&tz=&machine=&includeTests=` (`parseLeaksQuery`) — `from`/`to` are local
  days, `project` the project's id; the service finds its key and norms (`wireStats`). Answers like the other stats
  routes: `StatsAnswer` with `state: 'off'` while stats are off.
- `GET /api/leaks/inventory` with the same query → `LeaksInventory` ([above](#findings-without-tally-btn-2031));
  answers with stats off too, an unknown project is `chain.unknownProject`.
- Command `leaks/norms` `{ project, values: { <key>: number | null } }` — writes the project's own norms, `null`
  drops one back to the shared value (`SettingsControl.leakNorms`). No settings form writes them.
- Command `leaks/apply` `{ project, items: [{ kind: 'mcp' | 'skill', name, action: 'off' | 'postpone' | 'keep' }] }`
  and `leaks/return` `{ project, kind, name }` ([above](#connected-but-barely-used-btn-2032)).

Not checked on a live Tally database: [unverified](../unverified/sessions.md#leaks-findings-on-a-live-tally-database-btn-2029),
for the two findings of BTN-2030 and their backfill [this entry](../unverified/sessions.md#answer-sizes-and-hook-texts-on-a-live-tally-database-btn-2030).
