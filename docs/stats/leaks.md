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
- **The window of a finding.** A row's button opens it: [below](#the-window-of-a-finding-btn-2522).
- **Without Tally.** Stats off or unchosen, the answer's `state: 'off'` gives one note with a button: Tally never
  chosen — the setup step `stats`; else Settings → Even Keel → Statistics. Below it the page still shows the
  findings Even Keel counts itself ([below](#findings-without-tally-btn-2031)) in the same sections.
- **Machines that did not answer.** A machine of the project's pool off the link, failing or late is named in a band
  above the sections ("No answer from …"): its files are not counted.
- **The read.** `leaksKey` in `useLeaks.ts` holds the query, the norms the project ends up with and the project's
  choices, so a saved norm reads again at once; the server's stats cache is keyed by them too (`StatsReader.leaks`).

## The window of a finding (BTN-2522)

One frame for all eleven findings, `FindingWindow.tsx`: the figure against its norm under the title, the rows at the
left, what is inside the picked one at the right (`FindingInside.tsx`), the buttons at the bottom. `FindingModal.tsx`
fills it for ten findings, `UnusedModal.tsx` for "Connected but barely used" with its choices and "Apply".

- **The rows** come from `itemsOf` (`items.ts`), the one place that knows what each finding shows: an `Item` is a line
  of the list, up to four cells of facts, blocks (`Block`: bars, a text, the work and wait strip, a note, the way to the
  barely used ones or to a file) and its line of the prompt. A new block is a kind there and a case in `BlockView`. `totalOf` is how
  many the finding counted; the server lists fifty at most (`TOP_ROWS`, `BIG_FILE_ROWS`), and the end of the list says
  how many more there are.
- **Nothing moves when another row is picked.** The height is constant, both sides keep the room of a scrollbar, every
  row and the head are one height, long names are cut with the whole in the tip. Lists open under the list foot
  ([`design/lists.md`](../design/lists.md)).
- **On a phone** one side shows at a time, the arrow leads back; both stay laid out, so the list keeps its scroll.
- **Why and what to do** (`adviceOf`, `advice.ts`) opens over the buttons and takes its room from the body. "Change the
  norm" opens the Norms on the finding's line.
- **A task or a session** (`TaskLink.tsx`, BTN-2517). "Task" opens the card over the window through `cardAddress`,
  Ctrl+click and the middle button a new tab; for a costly model the card is where the launch is chosen. The key in a
  finding's own line on the page works the same (`Part` `{ task }`). "Session" opens the transcript only to read
  (`SessionChat.tsx`): the row's `sessionId` where it has one, else the task's only session or the list of several
  (`taskSessions`, asked through `history/task` when the state has none). A row that is about one call opens the chat
  [at that call](#what-is-read-as-a-row-is-opened-btn-2524).
  The chat and the list are dialogs beside the window, not in it, so Escape closes only the top one. A row without a
  task has no "Task", a name like `ABC-FIX` neither; a session whose file is gone opens the window that says so.
- **"Copy the prompt and go to the project"** copies `promptOf` (`prompt.ts`), closes the window, opens the project's
  page and shows a toast there (`promptCopied.ts`, `PromptCopiedToast.tsx`): the person starts the chat. The prompt, in
  the page's language, names the project, the finding, the figure and the norm, one portion of rows with their paths,
  keys and numbers and "and N more", and asks to find out why and change nothing before the person agrees. Hooks that
  are set up but added no text stay out of it. Without a clipboard (plain HTTP, a refusal) the window stays and shows
  the text selected, to be copied by hand.

`/leaks?stats=many` of `dev:fake` fills every list with thirty rows and long names; `?inside=` gives the states of the
details below.

### What is read as a row is opened (BTN-2524)

The page's own read holds no details of a session, so the page is as fast as before. A row that has more names it in
`Item.inside`, and the window asks for it when the row is opened (`useLeakInside`, `keptRead.ts`):

| Finding | What it shows | How it is read (`src/stats/leaks-inside-reader.ts`) |
| --- | --- | --- |
| Long ramp | what filled the context by the first edit, the biggest first: the session's start, files with the lines read, commands, searches, the rest; how many files and commands | the main thread's `tool_calls` before the request of the first edit, after the last compaction only (`compacted`: the start is what the compaction left). The start's tokens are real, a call's come from the length of its answer (≈), `rest` is what they do not explain |
| Heavy answers | the heaviest calls of the command with their session, time and tokens, how many sessions, and how the heaviest answer begins | the finding's own query for one command, fifty at most (`TOP_ROWS`) |
| Rereads | the sessions that read the file again, which lines and how many times; a row leads to the last of those reads | the finding's own query (`rereads`) for one path |

- **The lines of a read** are only in its raw row (`line_raws`), found by the call's own time, never by a scan of the
  session.
- **What Tally does not keep comes from the transcript**, through the route of a call in the chat
  (`/api/sessions/<id>/calls/<call>`), so secrets are masked by the same code: the start of the heaviest answer
  (`?start=1`: the first 32,000 characters of a long one, `outputStart` in the answer) and the whole command and error of a loop. A
  machine of an older build ignores `start` and gives the end; then the whole answer is asked for (`useCallStart`).
- **The room is kept while it is read**: grey lines as high as the rows to come, "…" in the facts, a box of one height
  for the answer. A loop shows the texts Tally cut until the whole ones come, and keeps them, with the reason, when
  the transcript is gone or its machine does not answer. A failed read is told in place with "Retry".
- **A read is kept until the window closes** (`KeptReads`): a row opened again shows at once. A failed one is not kept.
- **The chat at a call.** A row of a call, and "Session" of a loop, opens the chat scrolled to it, the call open and
  marked for a moment; the start of a session opens it at its top (`ChatOf.at` →
  [`openAt`](../web/session-panel/panel.md#a-chat-opened-at-a-call-btn-2524)). A subagent's call or a cut transcript
  has no such line: the chat says so over the feed and stands at its end.

### A file inside the window (BTN-2523)

A big file, an instruction file, the settings of a hook and an instruction file of the session's start show the file
itself: what it is made of, which tasks made it grow and its text, only to be read. Rereads do not: they are not over
the norm, so the boundary below would refuse them.

- **On the page** (`FileInside.tsx`, `useLeakFile.ts`). `Item.file` says what to ask; the file and its growth are two
  reads that begin when the row opens, so a slow `git log` does not hold the text. The first six pieces show, the rest
  behind "Show N smaller"; a press on one lights its lines and scrolls the text to them (`SourceView`'s `spot`, for a
  laid out Markdown a run of its own). The room of six pieces and three tasks is always kept, so the text begins at one
  height in every row; a phone keeps none for pieces that are not there.
- **A file from a file.** A record of `MEMORY.md`, a file of the start and "Open the settings file" open in the row's
  place with a way back. What a file covers stays mounted and hidden (`.finding__level`), so it comes back as it was.
- **Who answers.** `GET /api/leaks/file` and `/api/leaks/growth` ask the machine the finding names, else each of the
  project's in turn until one has the file (`leaksFile`, `src/service/leaks-file.ts`), by the service commands
  `leaks.file` and `leaks.growth`. A file of the project is read from its branch, never the working copy; the user's
  `CLAUDE.md`, the memory and the user's settings from the machine's disk.
- **The boundary** (`placeOf`, `src/leaks/look.ts`). The page names a finding's file by its kind (`LeakFileAsk`), never
  a path of the disk: a code file over the norm, the instruction files Claude reads, the two settings files, a memory
  file the index links to, an instruction file the newest sessions began with (`startedFiles`). Anything else, a path
  with `..` or a drive and a link out of the folder are refused. Settings go through `shownSettings`: without Even
  Keel's guard, and `env`, `headers` and values named as a token, secret, password or API key are `***`.
- **What it is made of** (`src/leaks/pieces.ts`), by the left edge of the lines, with no parser: the top-level
  declarations of a code file, the methods of a class that holds most of it; the sections of Markdown by `#` and `##`;
  the records of `MEMORY.md`. A language it does not know has no pieces, and the window says so over the whole file.
- **Long and odd files.** One answer carries 256 K characters (`TEXT_CHARS`): a longer text goes by the lines around the
  piece, with "Next lines" under it. Over 8 MB a file is not read; a binary one, a file gone and a link that leads out
  are told in words.
- **Why it grew** (`src/leaks/growth.ts`) — the branch over the last 30 days: the size now against the size then, and
  the three tasks that added most, by the key in the commit's message (`prefixes`: the project's own and its former
  ones), their titles from the tracker or else the commit's subject. A commit without a task shows as itself. A rename
  is followed; a file split off another counts whole to the commit that made it. A file outside git says so: its growth
  is not known, not zero.

In `dev:fake` `?stats=many` has every way a read may end among its big files, and `?stats=silent` fails every read.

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

Probe runs of `claude` do not count either (BTN-2725): a session Even Keel did not start (no `launch_reason`) whose
folder is under a `.temp`, a `jobs/<id>/tmp` or `state/cli-check` (`PROBE_DIRS`). It goes past Even Keel with the
person's own settings, so it would list MCP servers, skills and hooks the project's sessions never had, and nothing in
the project could turn them off. `/stats` keeps their spend: it is real.

- **Session start** (`mapStart`) — the median context of the first request of each session's main thread.
- **Rereads** (`mapReread`) — a `Read` with the same `input_hash` as one before it in the same stretch: session,
  agent and compaction number. The hash includes `offset`/`limit`, so reading a file in parts is no repeat; a read
  after an `Edit`/`Write`/`MultiEdit` of the same path, or a shell call that changed it
  (`tool_calls.changed_files`), is none either — the file changed. The figure is the share of repeats among all reads; the window lists the most reread files.
- **Loops** (`mapLoops`) — one agent's calls in a row with the same tool name and `input_hash`, each an `error` (not
  `denied` or `hook`) with the same `error_text`; a series of the norm's length or longer counts.
- **Long ramp** (`mapRamp`) — the context of the main thread's request that made the session's first edit
  (`Edit`/`Write`/`MultiEdit`/`NotebookEdit` or a shell call that changed files); sessions without an edit do not count. The figure is how many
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
- **The commands** of a task (`OverEstimateRow.commands`, five at most) are its waits grouped by command, a leading
  `cd <folder> &&` dropped, with the times, the minutes and the session and call of the longest run. The transcript
  times commands sent together till the last of them ends, so a `cat` beside a test run looks as long as the run: the
  common time goes to the command begun first, and the minutes of the commands add up to the wait. A short command
  begun before a long one beside it takes the long one's time.
- **Over only by the wait** (`OverEstimateLeak.waited`) — tasks whose work is under the norm but whose whole active
  time is at it or over: their count, the minutes they waited and the longest waits. They keep the finding on the page
  by themselves; the row then shows their count "by waiting". In the window they are a group of their own after the others, and each cause
  has its advice: more work — split before the start; more waiting — run only the change's tests and look at the longest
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
  sections by `#`/`##` headings (`sectionsOf`). The figure is the biggest file; the window lists the files with their
  biggest sections and the machine to edit a file found only there.
- **Big files** (`bigFiles`, "While working") — `git grep -I -z -c '' <branch>` gives each file's lines (a project
  without git: its folder's files). Only code files count, by extension (`isCodeFile`, `src/leaks/files.ts`), outside
  library and build folders and without `.min.*` and `.d.ts`; a file marked `linguist-generated`,
  `linguist-vendored` or `linguist-documentation` in `.gitattributes` is the project's own exception. With Tally only
  the files the period's sessions read count, with their reads and ≈ tokens (`StatsReader.fileReads`, `Read` calls by
  `brief` and `result_chars`); without it every such file. The window lists the fifty heaviest.
- **Hooks** — the `hooks` of `<globalDir>/settings.json` (after `stripSettingsGuard`, level "user") and of the
  branch's `.claude/settings.json` (level "project"): event, matcher, command. In the window of `hooks` a hook that
  added text shows the commands set up on its event with their level and tools (none — it may be a plugin's), and those
  on events no text came from are a group of their own. Without Tally the hooks row counts those on every message or tool call
  (`EVERY_MESSAGE_EVENTS`) and is never over its norm: how much they add needs `hook_texts`.
- **What the start is made of** — the head of the project's newest transcript on each machine (of the eight last
  touched, `projectTranscripts`, a run from a task worktree's `.temp` left out); the hub takes the newest of all. Its tokens are the first assistant answer's
  `usage`; its parts are `prompt_snapshot.systemPrompt`, the snapshot's built-in tools, MCP (the `mcp__*` schemas and
  `deferred_tools_delta.addedLines`) by server, `skill_listing.content` by skill and `instructions.files` by file, at
  four characters a token; "other" is the rest. The project's packages show here, as MCP servers and plugin skills,
  not as a finding of their own. With Tally the `start` figure stays Tally's median and the window lists this
  breakdown, its servers and skills leading to the first of them that is barely used; without it the figure is this session's start.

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
- **The window** (`UnusedModal.tsx`, the common frame) — inside a row its size, where it is loaded and called, and the
  choice: "Turn off" (a skill: "Hide"), "Postpone", "Keep"; the choice shows on the row's line of the list too. "Turn
  off" is blocked for an MCP server of no package or of the project's tracker (`leakServers`). Under it "What Even Keel
  will do" is rebuilt from the choices of all rows; "Apply", the window's primary button, sends `leaks/apply`.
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
- `GET /api/stats/leaks/inside` with the same query and the row — `finding=ramp&session=`, `finding=reread&path=` or
  `finding=heavy&name=&what=` (`parseLeakInsideQuery`) → `LeakInside`
  ([above](#what-is-read-as-a-row-is-opened-btn-2524)); another finding or a missing name is 400.
- `GET /api/leaks/inventory` with the same query → `LeaksInventory` ([above](#findings-without-tally-btn-2031));
  answers with stats off too, an unknown project is `chain.unknownProject`.
- `GET /api/leaks/file?project=&machine=&kind=…&line=` → `LeakFile` and `GET /api/leaks/growth?project=&machine=&kind=…`
  → `LeakGrowth` ([above](#a-file-inside-the-window-btn-2523)); the rest of the query is the `LeakFileAsk`. A query that
  names no file is `leaks.badFile`, a machine that did not answer `leaks.fileSilent`.
- Command `leaks/norms` `{ project, values: { <key>: number | null } }` — writes the project's own norms, `null`
  drops one back to the shared value (`SettingsControl.leakNorms`). No settings form writes them.
- Command `leaks/apply` `{ project, items: [{ kind: 'mcp' | 'skill', name, action: 'off' | 'postpone' | 'keep' }] }`
  and `leaks/return` `{ project, kind, name }` ([above](#connected-but-barely-used-btn-2032)).

Not checked on a live Tally database: [unverified](../unverified/sessions.md#leaks-findings-on-a-live-tally-database-btn-2029),
for the two findings of BTN-2030 and their backfill [this entry](../unverified/sessions.md#answer-sizes-and-hook-texts-on-a-live-tally-database-btn-2030), for the details of
a row [this one](../unverified/sessions.md#what-is-inside-a-leak-on-a-live-tally-database-btn-2524).
