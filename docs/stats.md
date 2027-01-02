# Tally stats on the page

The `/stats` page, its server and rule changes. The collector and the database themselves are in `docs/tally.md`.

## Tally mode (BTN-247)

- Tally is optional. The global setting `tally` (`off` | `local` | `server`, `src/stats/mode.ts`) picks where it
  writes; its default is `null`, not chosen, and until the user chooses the service starts no collector and creates no
  database.
- An install that had no `tally` yet gets one inferred at startup and saved as the setting (`inferredTallyMode`):
  `TALLY_DB_HOST` set → `server`, `state/tally/pgdata` exists → `local`, otherwise it stays `null`. So an install where
  Tally already ran never sees the setup screen.
- **The setup step.** While `tally` is `null` (and the config parses), `/` sends the page to the stats step of the
  setup, `/setup?step=stats` (`StatsStep` in `StatsSetup.tsx`; the whole setup on the first run, BTN-310,
  `docs/web/setup.md`), before the project wizard. It shows:
  - a picture of `/stats` (`web/public/stats-preview.png`, shot from `dev:fake`);
  - what is collected, where and the room it takes;
  - the three modes as the account wizard's cards (`TallyChoice.tsx`): `off` and `local` apply at once; `server` is a
    second part with the connection fields (`&db=server`).
- **Settings → Stats** has the same cards (`TallySettings`) above the stats fields: the mode in force is tagged "now",
  another one applies with a button, `server` through its fields. Everything applies live: the service restarts the
  collector and the reader on the new mode (`applyTally` in `src/service.ts`) on a config change and on a `.env`
  change of `TALLY_DB_*`/`TALLY_READER_*`/`TALLY_WRITER_*`.
- `POST /api/stats/tally` `{ mode, server? }` (`TallyControl`): `server` takes
  `{ host, port, name, readerPassword, writerPassword }` — a blank password keeps the one in `.env`, a blank port is
  5432 (`serverValues` in `src/stats/connect.ts`); without `server`, the `.env` values. The service signs in as the
  reader and as the writer first (`checkServer`, `tally.unreachable`), writes the changed variables to `.env` in one
  write (`Secrets.update`), then saves the setting.
- Turning stats off deletes nothing: the embedded folder and the `TALLY_*` lines stay, and switching back starts Tally
  on them without the setup.
- **Off**, the `/stats` answers are `{ state: 'off', reason }`: `disabled` (turned off — a plain note with a link to
  Settings → Stats), `unchosen` (a link to the setup), or the comma-separated `.env` variables the `server` mode is
  missing (a warning, on the project page's strip too, that names them by the labels of the connection form:
  `missingFields` in `web/src/stats/connectionFields.ts`). The database not answering or the embedded one failed
  to open is an error on the page and the strip; the rest of Even Keel works.

## Database and collector (BTN-70)

- `local` is the embedded PGlite in `state/tally/pgdata`, owned by a service thread; the service runs the collector
  itself, so no server or scheduler is needed. Its port, `owner.json`, the run every 5 minutes and why `npm run tally`
  refuses while the service lives are in [`docs/tally/collector.md`](tally/collector.md).
- `server` is an external Postgres from `TALLY_DB_HOST`, `TALLY_DB_PORT`, `TALLY_DB_NAME`, `TALLY_READER_PASSWORD`
  (and `TALLY_WRITER_PASSWORD` for the collector); Even Keel reads it with the `tally_reader` role. The variables alone
  no longer pick it: the mode does.
- The session audit is a skill of the `plugins/tally` plugin ([`docs/tally/rules.md`](tally/rules.md),
  "Session audit").

## The `/stats` page (BTN-44, BTN-49, `web/src/stats/`)

- **What is on it.** A link in the header, across all Tally projects: a project column (filter and legend), a period,
  tiles, the spend chart, "Where the spend goes", the task table (a row expands into sessions on a time axis and
  stuck spans) and stuck spans.
- **Fixes and carries** (BTN-1955). Each fix of a red main branch and each carry is a row of its own, by its episode
  (`ABC-FIX.2`, `REL-CARRY.1`, Tally's launch task). The row has no tracker task: its title ("Fix of red `<branch>` at
  `<red>`", "Carry of `<release>` into `<branch>` at `<head>`", the branch the project's `branch` key), its status
  (fixed, nothing to fix, dropped, carried, running) and the facts its expanded row shows above the timeline (the red
  commit, the fix commit or the commits carried; the outcome is the status) come from the live `state.fixes`
  (`web/src/stats/ownRows.ts`); an old bare `ABC-FIX` or an episode the state no longer holds keeps a plain title. Their
  sum is the tile "Fixes and carries" beside "Spent stuck" — its share of the period, the count of each in the note
  (`ownCost`, `fixes`, `carries` of the period totals).
- **Another period or filter** (BTN-2237). The old numbers stay, dimmed, until the answer comes, and each block names
  the days of the answer it shows, never the page's range (`rangeOf`, `Summary.tsx`). What then moves, glides:
  - The chart's columns are keyed by place, not by day, so a column takes its new height instead of a new column
    standing up. The height is the variable `--column`; not `--fill`: `ui/blockMetrics.css` registers that one as a
    `<percentage>`, a bare number is dropped and the columns go flat.
  - The tiles, the calendar and an opened task go through `useHeightGlide`: a note of two lines, the years of the
    calendar and a task's sessions push nothing in one frame. The calendar keeps six weeks for every month.
  - The rows of the projects column and of the task table glide to their new places (`OrderGlide`, BTN-2274,
    `docs/design/blocks.md`), on a sort of the table too. A search of either and a turned page are no new order.
  - On a touch screen a finger moved up or down over the chart scrolls the page and one moved sideways picks days
    (`touch-action: pan-y`). The finger stays captured by its first column, so the end is counted from its place
    (`columnAt`, `chartGeometry.ts`). `ChartTip` moves a tip that would leave the window.
  - The way back from picked days is a button beside the chart's title that names the period it brings back, and a
    double click on the chart (BTN-2273). A zoom inside a zoom goes back a step at a time. The way back is looked up
    by the period shown (`zoomedFrom`, `zoom.ts`), so the browser's Back leaves no button to the period already on the
    page; a period picked in the picker clears it.
  - An opened task stays as wide as the screen while its table scrolls sideways: `sticky` and `100cqi` stand on the
    `FoldBody` (`.data-table__fold`), since inside `.ui-fold__clip` nothing sticks to the scrolling box.
  - Up to 900 px, where the projects column is folded, the chart has a legend of its own.
- **Tiles.** The cost tile has the answers without a price on a line of its own under its change. The "Within ×1.5" tile lists
  captioned rows under its number — within ×2, compared, skipped (the count; no estimate and not closed apart in its
  tip) — and the baseline tile its within ×2 the same way.
- **Groups.** Overview (tiles, chart, sources, "Limits by account"), "Rule changes", time and quality ("Time and
  estimates", "Checkpoint threshold"), then lists ("Tasks", "Stuck", "Steps"), with a larger gap between groups:
  48 px, 24 px up to 640 px wide, against 16 px inside a group.
  A group none of whose sections has anything to show takes no place (`.stats-page__group:empty`).
  - "Rule changes" starts open; the other foldable sections start closed (`folds.ts`). The saved browser choice
    (`localStorage`, `even-keel.stats.open`) wins, an empty saved list too; picking a chart mark opens "Rule changes".
  - Every disclosure is the shared `Fold`, which animates closing as well as opening. Long header explanations live in
    `HelpTip`; counts and handwritten remarks stay visible folded. An open section's head stays under the page's header
    while the section is on the screen (BTN-2322), folded ones too: sticky only while open, it would leave the pointer.
  - A section's head (`Section`, `common.tsx`) is title, count, "?", remark, centred on one line. Folded it is always one
    line: the remark is cut with an ellipsis and hidden where less than 120 px is left for it; open, a phone gives it a
    line of its own. The highlight fills the head to the card's edges, only where there is hover.
- Model shares below 1% are grouped into "others" with a breakdown tip (each one's name and sum) and disclosure.
  Components in "Time and estimates" show the top 10 by task count, with the rest behind "Show all".
- **No facts glued with `·`** (BTN-1384, the rule in `docs/design.md`). For example, "Spent stuck" shows its share as
  a muted second figure in the value's row; the legends of "Where the spend goes" are columns — name, sum, share — of
  fixed widths, so the folded tail lines up under the major keys; in a task's timeline a session's model is a tag
  beside its cost and the steps stand apart by the gap. An account of a machine elsewhere shows the machine's name as
  a tag beside the key in the Account filter. The foot reads "Read from Tally at …".
- **The task table** has "Estimate", "Time" (active, over the whole task rather than the period; the full one is in the
  tooltip), "Waiting" (from the `task_times` view) and "Compactions" — the main threads' context compactions in the
  period (the `compactions` view; automatic and `/compact` apart in the tooltip), also marked as ticks on the sessions'
  time axis of an expanded row.
  - A column no task has a value for is hidden, "Project" shows only with several projects (`taskColumns.ts`). The
    table itself — sort, widths, search by id, title, project and status, pages — is the shared block
    ([`design/table.md`](design/table.md), BTN-2790).
  - A task's id links to the `url` the launch log recorded for it (`tasks.url`, BTN-66: a task of a feed lives in
    another tracker than its project), else to the tracker's template.
  - On a narrow screen (`useNarrow`, BTN-2272) the table is a list, `TaskLine` in `TaskTable.tsx` and `taskList.css`:
    the id and the title, under them the project, status and time with the cost at the right edge. The rest of the
    row's columns (`detailColumns`) and the notes of the cost's tip open with the row, above its sessions.
- **Keep-warm pings** (BTN-1413, Tally's `warm_ping_costs`, `docs/tally/migrations.md` step 20) count in a task's cost
  and weekly-limit share of the period.
  - `TASKS` in `reader.ts` adds the pings of the period's sessions by their task; the cost's tip says how much of it
    the pings took and how many there were (`warmCost`, `warmPings`), under the OpenRouter estimate when both apply. A
    session of an expanded row shows its pings of all time the same way (`TASK_SESSIONS`). The period's totals, the
    chart and the breakdowns stay on the responses.
  - Under the pings the tip counts the agents gone cold (BTN-1530, `agentMisses`, `agentMissCost`): an agent's request
    after a pause longer than its cache's lifetime that wrote more than it read, which keep-warm cannot prevent
    (`docs/sessions/cache.md`, "A turn ended on a background job"). Its cost is already part of the task's; the pause
    before the period's first request of an agent is taken from the earlier period's messages.
- **Project chats** (BTN-1233, `ChatSpend.tsx`) are a line under the task table, inside the "Tasks" fold, shown only
  when the period has any: per project the number of chats and their spend as paid, the sessions and the weekly-limit
  share in the tip, the project's key only with several projects. The server's `period.chats` (`CHATS` in
  `reader.ts`) groups the period's responses of sessions in Tally's `chat_sessions` by project; those sessions are no
  task's, so the table, the medians and the task strip never count them (`docs/tally/migrations.md`, step 18). The
  page's filters (projects, accounts, tests) apply as to the tasks.
- **"Time and estimates"** (BTN-55, `EstimateSection.tsx`, `accuracy.ts`) — the median active time of closed tasks,
  the share within ×1.5 and ×2 of the estimate and the median "actual / estimate" by project, component and model;
  only closed tasks with an estimate are compared, those without an estimate and open ones go into a counter. The
  baseline (BTN-81, "Const.") is the same shares if every compared task were estimated at the median active time of
  closed tasks of its project in the page's selection: an estimate that does not beat it tells nothing.
- **"Steps"** (BTN-56, `StepsSection.tsx`, the server is `src/stats/steps.ts` and `steps-reader.ts`) — the agent's long
  commands from Tally's `step_runs` over the period: per step the runs, p50, p90, max, the share longer than
  `slowSeconds`, distribution over buckets, cold and warm runs, failed ones, the share of tasks' active time (over
  whole tasks; the base is the task's active time plus the time of runs outside turns) and p90 by week. At the top are
  the steps that grew over the week (the same rule as the `step_growth` view), at the bottom the collapsed commands
  without a rule, longest in total. An expanded task has a "Steps:" line with each step's share.
- **Colours.** A project's colour is its `color` setting (BTN-207, `docs/settings.md`), a palette slot or an own
  `#rrggbb`, the same as in the rail (`projectSlot`/`seriesStyle`); the chart shows the first six selected and "others". Model and
  entrypoint shares take the slate ramp `--tone-1`…`--tone-6` (`toneStyle`).
- **Entrypoints.** Codex sessions come as "Codex CLI" (`codex-exec`) and `codex-desktop`; OpenCode as "OpenCode",
  Copilot as "GitHub Copilot" (`copilot`), priced at API prices.
- **Model families.** Model shares, task models and comparisons use the common `familyOf` (`src/stats/base-sql.ts`):
  Claude's tiers, OpenAI's families with versions combined (an untiered OpenAI model as "GPT") and the other
  providers' by name, provider prefixes included; an unrecognised model is "other" in shares. Tally's
  `task_estimates.model_family` uses the same expression (schema v14, BTN-967; MiniMax since v16, BTN-1204).
- **Jokes without typing** (`web/src/stats/remarks.ts`):
  - one stamp over the tiles — dead calm with no spend, over budget at ×2 the previous period, aground at 25 % of the
    money stuck, suspicious savings at half, an even keel from 5 tasks and under 5 % stuck — slapped once per period
    (in the flow under the tiles below 640 px);
  - graphite handwritten remarks on section heads (not red: red means an error or a limit), visible folded too: one
    model with 90 % of "Where the spend goes", the project median beating the estimates (from 5 compared tasks), a
    task with 30 % of the money among 3+ or with 5+ sessions, the top stuck reason from 3 spans.
- **A project page's strip** (`web/src/pages/StatsStrip.tsx`): three figures over 30 days, a small chart, the median
  finished task (its cost and active time, each a median of its own), the three costliest tasks, each key opening the
  task card (BTN-615, `stripTasks` in `web/src/pages/stripTasks.ts`). A fix or a carry stays in the three when it is
  that costly; its key opens no card, the tip gives its title and facts.
  - The whole strip opens `/stats?projects=<id>&tests=1` (BTN-2025; no "More →" link), as a row
    of the rail does ([Pressable blocks](design/blocks.md#pressable-blocks)). A task's key stays a button opening its card.
  - The tasks come from `period` with the same test-inclusive query as that link, so the two share one cached answer.
  - Moving to another project, the strip counts tasks only from the current project's answer (`keptTasks`); a project
    opened again shows its last tasks and history at once while they are read anew.
  - Up to 760 px the strip keeps only the spend. While the stats are read it shimmers in the same shape
    (`StripSkeleton`), and its fixed line heights keep it, a one-line notice and the figures at one height, so what is
    under it does not jump (BTN-367).
- **"In weekly limits"** (BTN-51) — the tile and the strip's figure are the spend of all accounts in units of one
  weekly limit, not the header's `Week`, which is the current account's usage from `/usage`.
  - It counts only days with limit snapshots: `history` and `period` return `limits` — the first and last local day
    of 7d window snapshots (`limit_snapshots` start on 2026-10-03).
  - The tile holds one number and "since <day>": up to 7 covered days the sum of shares, more — the weekly average; no
    snapshots — "no data", not 0 (`weeklyLimit` in `web/src/stats/format.ts`).
  - A share that is not known is `null` all the way from the query, never 0: spend with no known share (all of it on a
    machine elsewhere) is "no data" in the tile and the strip, a dash in the tip of the "% of limit" chart, an empty
    cell in the task table. A sum with some shares known counts those alone; 0 % is only a period without spend.
  - For a period longer than 7 days, the folded "Limits by account" section lists weekly window peaks, with full
    wrapping account names and separate closed/ongoing columns (`period.windows`, `limitAccounts`).

### Test projects (BTN-206)

**Test project** in a project's Repository settings (`testProject`) applies live and retrospectively.

- **What it hides.** The start screen's lines do not tell about a flagged project while the rail's Test line is folded
  ([`home.md`](web/home.md#the-lines)). Stats leave out their resolved
  project keys after task/folder attribution, before aggregation; if projects share a key, one flagged project hides
  the whole key. History, totals, tasks, steps, comparisons, rule marks and checkpoint recommendations follow it.
- **What it does not touch.** It changes only what the page reads: Tally still collects the projects, and the
  hooks' estimate calibration, the accounts' usage windows ("Limits by account") and their spend still count them.
  Removing the flag brings their history back. A page the filter leaves empty shows the usual empty state.
- **Show test projects** brings them back on the page. The switch is Even Keel's setting `statsShowTests` (BTN-1364,
  `state.showTests.stats`, written by `view/tests`), so it outlives a reload, a new tab, a bare `/stats` link and a
  restart of the service. The URL parameter `tests=1` (BTN-809) turns them on for that visit only, the stored switch
  left as it is; a press on the switch writes the setting and drops the parameter (`testsShown` in
  `web/src/stats/search.ts`). Picking a test project in the column alone does not include it.
- The project's own strip includes tests, and its link carries `tests=1`. The reader's cache is keyed by the
  flagged keys and the switch too, so a change shows at once.

## Server (`src/stats/`)

- `GET /api/stats/history?scope=all|chain&account=&tz=` — spend by day and project over the whole history: for the
  column, the calendar heat map and the chart.
- `GET /api/stats/period?from=&to=&projects=&scope=&account=&tz=` — tiles, sources, tasks, stuck spans.
- `GET /api/stats/steps?from=&to=&projects=&scope=&account=&tz=` — the "Steps" section.
- `GET /api/stats/leaks?from=&to=&project=&tz=&machine=&includeTests=` — one project's findings on the Leaks page
  ([leaks](stats/leaks.md)).
- `GET /api/stats/task/<ID>` — the task's sessions, stuck spans and steps.
- The task card's "Time" (BTN-1097): `GET /api/tasks/<ID>` adds `activeS`, the task's `task_times.active_s`
  (`readTasksActive`, the query of the task table's "Time"; `StatsReader.activeTimes`, one query for a list of tasks,
  cached like the rest). The page never asks Tally for it; stats off, a failed read or one over 1.5 s give `null` and
  the card goes without the time.
- A parent's time and estimate with its subtasks (BTN-1438): a card whose tracker gives `descendants` (the built-in
  one, [`trackers/builtin.md`](trackers/builtin.md)) gets `subtree: {estimate, activeS}` — the sums over the task and
  every subtask at any depth, closed and canceled ones too; a task without an estimate or a session adds nothing, none
  at all gives `null` (`cardSubtree` in `src/tracker/card.ts`). The subtasks' times are a second Tally read after the
  card, under the same 1.5 s; `descendants` itself never reaches the page. Nothing is stored: moving a subtask changes
  the sums at the next read. The card shows them as a second row of facts, "Estimate with subtasks" and "Time with
  subtasks", the time amber past 1.5 of the summed estimates. Huly, GitHub and Linear give only direct subtasks and
  get no such row.
- The usual time of a command (BTN-1303): `POST /api/project/usual` with `{project: <id>, session, commands}` gives
  `{<command>: <seconds>}` for the session chat's calls ([how long a call ran](web/session-panel/media.md#how-long-a-call-ran-btn-1303)).
  It is the median `seconds` of `step_runs_x` by the command's first 300 characters (as Tally keeps it), only
  `foreground` runs and background ones the CLI's notice ended (`end_by = 'notification'`, BTN-2417), none `killed`, the asking session's own left out, the project by the same attribution as `/stats`
  (`BASE`, the project's key, test projects included), at least 3 runs (`src/stats/usual-reader.ts`). One read per
  session serves every command (`StatsReader.usual`, cached by project and session); stats off, an unknown project or a
  failed read give `{}`. Only Claude's transcripts write `step_runs`, so the usual time comes from Claude sessions and
  is shown for any agent. A query of the service like the project's others (`QUERIES`), not a
  `/api/projects/<id>/…` route.
- **Stuck spend** (period totals and before/after comparisons) and task span counts leave out the spans whose reason
  (`span_reasons.reason`) is `normal` at the time of the read. Missing reasons and `other` count. Span lists and weekly
  breakdowns keep all reasons; a reclassified span moves once the cached answer expires.
- `GET /api/projects/<key>/calibration?task=<ID>` — estimate calibration (BTN-82, `src/stats/calibration.ts`) for the
  hook of the `huly` and `tasks` plugins (`plugins/<plugin>/hooks/show-calibration.mjs`): per step 5/10/20/40/80 min —
  closed tasks, the median and 25–75% of active time; 8 recent closed tasks of the task's component (the component is
  from Tally's `tasks`), or of the whole project without it. A step is an estimate equal to the step to the minute;
  the old scale does not fall into a step. "Too little data" — fewer than `stats.compare.minTasks`. The key is any
  that Tally has seen, not only from `projects`.
- `GET /api/stats/spend?tz=` — the spend in dollars since local midnight and over the last 30 days, by account folder
  key (Tally's `account`), from `message_paid` (BTN-99): a session's real spend on an OpenRouter key where Even Keel
  read one (BTN-860), the estimate by price otherwise, so a model Tally has no price for still counts on a metered key.
  The accounts panel shows it for API accounts instead of limits (`docs/accounts.md`); the page fetches it only while
  some account is on a key, every 5 minutes.
- `GET /api/stats/tokens?tz=` — the tokens of `messages` (input, output and both cache writes and reads) since local
  midnight (`day`) and over the last 30 days (`month`), by account folder key (BTN-342): the accounts whose limit
  nothing tells show them instead of limits (`docs/accounts.md`); fetched only while such an account is shown, every
  5 minutes.
- `GET /api/stats/checkpoints` — what each configured project's sessions are first asked for a handoff at: `source: "spent"` with
  the tokens read (8M), or `"config"` with the pinned context size. It comes from the settings alone, without a read of
  Tally (BTN-2436). The folded "Checkpoint threshold" section follows estimates: the projects by the tokens read share
  one line, their names in its tip, and each pinned one has a row. The rule, its settings (`stats.checkpointTokens`,
  `stats.checkpointShares`, `contextHandoffs`) and the hook are in `docs/sessions/checkpoint.md`, "Checkpoint
  threshold"; their levels in `docs/settings.md`.
- `machine=<id>` on `history`, `period`, `steps`, `rules` and `compare` (BTN-1280) keeps one machine's sessions: a
  machine elsewhere's by `sessions.machine`, the hub's own id those without one. Its accounts are `<key>@<machine id>`
  (`docs/tally/collector.md`, "Machines elsewhere").

### Speed and the cache

- **One pass a read** (BTN-2432). Reads that gather the same responses belong in one statement: side by side they share
  one server, and each pays for all of it. `period` is one statement, `PERIOD_PARTS` (`src/stats/period-sql.ts`): the
  responses once, their sums per session, task and model once, every part from those sums. `history` sums per session
  and day before it looks for a session's first day.
- **The order on the page.** `/stats` reads `history` and `period` first; the steps, the rule marks and the checkpoint
  thresholds are asked for once those two have answered. Another period or filter asks the steps after its `period`.
- Measured on the live database (333 thousand responses, 30 days, the server at a load of ~6 on 4 cores, 2026-12-25), all
  the reads of the page: `history` 8.3 s → 1.7 s, `period` 8.4 s → 2.7 s, the last section 16.2 s → 9.4 s. One at a
  time: `history` 2.2 s → 1.2 s, `period` 5.0 s → 2.3 s. The last section's time was mostly the query of the checkpoint
  thresholds (6.3 s alone), gone since BTN-2436.
- **The cache.** A response is cached for 60 s, an error for 5 s; the page refreshes it every 5 minutes. A second call
  with the same key while the first is read waits for its answer instead of sending its own queries, so the badge and
  the page share one `period` (BTN-1178).
- **A read that ran out of time** (BTN-2675) answers `{ state: 'timeout' }`, without Postgres's text (`isTimeout` of
  `leaks-reader.ts`: `57014`); anything else stays `error` with the link to the connection. The page says there is too
  much data, in place of the part that was not read:
  - the period — in place of the tiles, with "Last 7 days" when the chosen period is longer;
  - the history — in place of the chart, without the button: a period does not shorten it. The rest of the page stands
    on `period`: the project list has the names of its tasks and chats and of the chosen filter, without amounts (the
    period does not hold all of a project's spend), and the accounts are those of its limit windows;
  - both, or "All time" without its history (the history's first day) — one notice on the page, with the button.
  A failure of the previous period or filter is not shown for the new one: the place reads as loading
  (`useStatsAnswer`).
- **On the embedded database the reader stops waiting** (BTN-2680). PGlite runs a statement with no timers of its own
  and its socket ignores a cancel request, so nothing cuts a statement off: a read not answered in 30 s
  (`EMBEDDED_READ_MS`) answers `timeout` while it runs on. The settings say which database it is (`embedded`, set by
  `localSettings`).
  - The 30 s are of the whole read, not of one statement, and count the wait behind other reads and the collector's
    transactions; the database's opening does not count.
  - Until the database is done the same key sends no second copy and answers `timeout` at once; the data that came
    late is cached as any answer.
  - Other reads queue behind the abandoned one in PGlite, so they may run out of time with it.
- **A tab in the background does not read** (BTN-2151). `useStatsAnswer` reads again every 5 minutes only while the
  tab is in view, on a computer too (the title's question count and the rest of the polls go on as they were): a read
  due in the background runs at once on the return when 5 minutes have passed since the last one, otherwise in its own
  time, and the old numbers stay up until the answer. A tab opened in the background makes its first read when first
  shown. A window another window covers may count as visible to the browser; that is left as it is.
- **The reader's pool** (`readerPool` in `src/stats/reader.ts`, BTN-1178): 8 clients, 5 s to open a connection, 20 s
  `statement_timeout`, 30 s for a query to wait for a free client. The embedded Tally (PGlite) does not apply
  `statement_timeout`: its limit is the reader's own wait, above.
  - `pg-pool` has one `connectionTimeoutMillis` for both the connect and the queue wait, so the pool's value is the
    queue wait and each client gets its own connect timeout; with one 5 s for both, a burst of `period` (then ten queries
    of ~2 s each) beside `history` failed the queue's tail with "timeout exceeded when trying to connect" while Tally
    was alive.
  - The client wrapper copies `password` explicitly: `pg-pool` makes it non-enumerable, so a spread alone drops it and
    server authentication fails (BTN-1184).
  - The local Tally's socket server allows 16 connections and runs their queries one by one.
- **What already ate time:** the server's JIT (the planner re-estimates `limit_shares` 60 times and compiles the query
  — 2.4 s of 3.3; the reader runs with `jit=off`), `limit_shares` itself in every query of a read (since BTN-1658 the
  reads take the stored rows, `limit_shares_stored`, `docs/tally/migrations.md`, step 24), `message_costs` over the
  whole history in every query (1–1.4 s each; since BTN-2150 the reads take `message_costs_stored`, the price of each
  response kept by step 29, and the shares are recomputed only in the intervals new rows touched,
  `docs/tally/cost.md`, "The stored shares": a `period` read on a copy of the live database 10.3 s → 1.6 s) and
  parsing the folder for every message (`places` in `base-sql.ts` parses each folder once). Each step of `places` is
  a materialized CTE holding the normalized folder as a column: inlined, Postgres parsed the folder again for every
  `sessions` row of the temp-folder lookup and every folder group it was compared with, ~1.4 s of every read query
  on ~300k messages (BTN-2038; the attribution of the whole project with it is ~0.6 s, the floor of a read). The
  folder groups' query (`FOLDERS` in `reader.ts`) sums per raw folder before normalizing it, 2 s → 0.9 s. Indexes do
  not help: the queries read almost the whole table, a full pass over `messages` is ~7 ms.
- **The stored attribution** (BTN-2039, `src/stats/attribution.ts`): a filter by the computed project was estimated
  at one row, which gave nested loops (BTN-1357, BTN-2037). Reads take `message_projects` (`ATTRIBUTED_BASE`) while
  `tally_meta.attribution` matches their config (re-read every 10 s); otherwise live `BASE` and a refresh. It lags
  until the end of the run or post that brought the rows: a new response is missing from the reads until then, so the
  refresh does not wait out the limit shares' 5-minute pause; calls during a refresh ask for one more after it. Under
  the same mark a refresh takes only the responses Tally's triggers queued since the last one (BTN-2152, step 30,
  `docs/tally/schema.md`); another mark goes over all of them. On a copy of the live database (313 thousand responses,
  Postgres 18 on the server) the whole refresh is 4.6–5.5 s, one after ~100 new responses 0.45 s, half of it the
  `analyze` of the table, and its rows equal live `BASE`'s.

### How sessions are laid out by project

- "Chain" (`scope=chain`) is sessions from the launch log (`sessions.launch_reason`), not the entry point; `scope=all`
  takes hand sessions too.
- **Even Keel projects** go under their key: sessions by task key, without a task — by the project folder of Even
  Keel's settings (without drive letter and case, with subfolders), as a "No task" row.
- **On a machine elsewhere** (EKR-260) a session without a task goes by the project's folder on that machine, never by
  the hub's: one path on two machines may be two projects. The folders are the machine's rows in `project_machines`
  (`MachineNetwork.projectFolders`: the row's own folder, else the hub's folder name inside the machine's folder of
  projects), kept in the hub's database, so a machine off the link, turned off in the project or revoked keeps its past
  sessions under the key; one taken out of the project's list does not. In the queries and in `folderGroups` a path
  begins with the machine's id, none for the hub's own (`placeKey`).
- **The rest** go by folder group (`folderGroups`): a folder goes under the outermost folder from the data that
  contains it (not a sibling and not one containing an Even Keel project), the group is named by the last segment of
  its path; the desktop app's scratch folders are a single "App scratch" row.
- **A session's folder** is the folder of its first response (`sessions.project_dir`): a session that did `cd` stays
  entirely where it began. A session in `<config>/jobs/<first 8 characters of the id>/tmp/…` is a test run by another
  session: it takes the task and folder of its parent (`places` in `base-sql.ts`).
- `stats.moves` (`{ "old folder": "new" }`) — folders that moved: the old one and its subfolders count under the new
  one, as do neighbouring worktrees like `<folder>-btn-7`; the new folder is the root of a group even if it is not in
  the data. Inside an Even Keel project, what moved goes under its key; the new place of a machine's folder may be the
  project's folder there or the hub's.
- `stats.otherBelow` — folder groups (not Even Keel projects) cheaper than the threshold over all time are merged into
  "Other". 0 by default — off.
- `stats.moves`, `stats.otherBelow` and the projects' folders on every machine apply on the fly, to all the history.

## URL (`web/src/stats/search.ts`)

`range=7d|month|last-month|3m|year|all` (a ready-made period, rolling; 30 days — no parameter) or `from=&to=`,
`projects=` (absent — all, empty — none), `tests=1` (test projects included for this visit, over the stored switch),
`scope=chain`, `account=`, `machine=` (the select "Machine", shown with more than one machine), `step=d|w|m` (chart
step; absent — automatic: up to ~2 months by day, up to a year by week, beyond by month), `kinds=`, `purposes=`,
`places=shared|project`. Days are in local time (`tz`). The model selections of the rule comparison are under
"Rule changes".

## Rule changes (BTN-50)

Collecting the versions — "Rule versions" in `docs/tally/rules.md`.

- **Marks.** The spend chart has change marks (`SpendChart`, `web/src/stats/marks.ts`) — a notch at the X axis; the
  line rises over the plot only under the pointer and for a selected mark.
- **The section** under the chart is `RulesSection.tsx`:
  - the "Files" (kinds) and "Goal" filters, and the place legend filter — shared `~/.claude` files an empty ring,
    project files a dot in the project's colour; the same dot on each kind in the mark's row;
  - period marks;
  - the change sets of the selected mark: session, task, goal and reason from the log, the "±hour"/"±day" precision,
    divergence from the transcript;
  - the file diff and "Before and after" (`RuleCompare.tsx`).
- A mark is a session's changes (`s:<session>`), unattributed changes with gaps up to 30 min (`m:…`) or a log set
  without its own session (`i:<id>`). Neighbouring marks with fewer than `minSessions` sessions started between them
  are merged. Selected marks are not written to the URL.
- Memory changes give no marks (`filterSets`): sessions write it constantly, there were so many points that there was
  nothing to compare; Tally collects them, there is no "memory" filter.
- A click is a mark, Shift/Ctrl-click a second one: [start of the first − N days, start) is compared against [end of
  the second, + N days). Without a mark, "Side by side" compares two sides of the same period: the page's period
  (local midnight through the day after `to`, converted to UTC). It starts folded unless the URL has an explicit model
  selection.
- The selected mark shows "Before and after" and "By model" first, then "What changed", folded by default with dates
  and line totals visible; "What changed" puts the time span, the file count and the lines into cells of their own. A
  rule mark's tasks are key tags (no link: the row is a button; the opened "What changed" links them), its reasons,
  kinds and authors stand apart by the gap.
- **Models of each side.** Each side has its own family multiselect, all by default:
  `beforeModels=sol,terra&afterModels=sonnet` in the URL; a missing parameter means all families, an empty value none.
  These selections survive other filter changes. A session is selected by its predominant main-thread family; a task
  by its predominant family across `audit_sessions`. All metrics retain the full cost of the selected session/task,
  rather than only messages of that model. Side periods may overlap.
- **Side metrics:** the median task cost, sessions per task, mean request context, share of requests > 150k, $ per
  request, share of stuck spans, errors and refusals, the median input context and the model shares by main-thread
  requests. The sample is in every row; fewer than `minTasks` tasks or `minSessions` sessions on either side — "too
  little data", no figures.
- **The model-mix warning.** The model shares of the sides differing by more than 20 % (half the sum of share
  differences, `MODEL_SHIFT`) put a warning above the table. When both sides explicitly pick the same families there is
  none: a shift between models of those families, such as a new version, is what the comparison is about.
- **"By model"** (`FamilyCompare.tsx`, `SIDE_FAMILIES`) uses the shared `familyOf`, including separate GPT tiers and
  DeepSeek.
  - For each side: tasks, closed, total cost, medians of closed-task cost/time and actual/estimate. The final "Change"
    column gives closed-task cost/time deltas.
  - Families with fewer than `minTasks` closed tasks on either side keep their figures, are muted and sorted last, with
    no delta.
  - Tasks use `task_estimates`, with the first session assigning the period and full task spend retained; page filters
    require a matching message. Families come from one pass over `audit_sessions`, not the view's per-task
    `model_family` subquery. Method explanations are tips beside the comparison headings.
- Tally classifier answers (`entrypoint` `tally-classify`, each a "session" of one answer of ~1k) are in neither the
  sides nor the session count for merging marks (BTN-52).
- **Routes:** `GET /api/stats/rules?scope=&account=&tz=&projects=&kinds=&purposes=&places=` (marks),
  `GET /api/stats/rules/diff?changes=<id>,…` (diff),
  `GET /api/stats/rules/compare?before=&after=&days=&projects=&scope=&account=&tz=&beforeModels=&afterModels=`.
  Optional paired `from`/`to` are half-open UTC timestamps overriding both side periods; unlike page URL dates, `to` is
  exclusive. The comparison cache key includes all query fields.
- Settings — `stats.compare` (`minTasks` 5, `minSessions` 10, `days` 7), applied on the fly.
