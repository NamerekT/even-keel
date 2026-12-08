# The Leaks page (BTN-2029, `web/src/leaks/`)

`/leaks` shows where one project's sessions spend tokens and time they need not: each finding is a number against a
norm, and a finding over its norm opens advice on what to change. It reads Tally like `/stats` ([stats](../stats.md));
the frame, layout and texts of the whole feature are in BTN-2026, whose subtasks add more findings to the same page.

## The page

- **The header.** "Leaks" comes after "Statistics" in the header and the mobile menu (`LeaksLink.tsx`), with the
  number of findings over their norms in the amber `log-count` badge, as the Log has. The count is of the project the
  page last showed (`localStorage` `even-keel.leaks.project`; none yet — the first shown project, `pickProject`) over
  the last 30 days.
- **Filters.** The period (the `/stats` `PeriodPicker` and its URL parameters, `web/src/stats/search.ts`), "Test
  projects" (the same stored switch `statsShowTests` as `/stats`, `view/tests`), one project (`?project=<id>`, a
  pick is stored for the header too) and the machine when there is more than one. The gear right of them opens the
  Norms.
- **Sections.** "Session start", "While working" and "Tasks" (`LEAK_SECTIONS` in `src/stats/leaks.ts`), each a card of
  the findings over their norms (`LeakRow.tsx`); a section with none says everything is within the norm. The "Within
  the norm" card at the bottom lists the rest behind Show/Hide. "Postponed" is not drawn yet: BTN-2032 fills it.
- **Advice.** A row's button opens `AdviceModal.tsx`, one modal for every finding: what was found, what to do, the
  worst rows, and a small "Change the norm" link that opens the Norms on that finding's line.
- **Without Tally.** Stats off or unchosen, the answer's `state: 'off'` gives one note with a button: Tally never
  chosen — the setup step `stats`; else Settings → Even Keel → Statistics.
- **One read for two.** The page and the header's count ask the same query and share one answer for 60 s
  (`sharedLeaks`, `leaksKey` in `useLeaks.ts`). The key holds the norms the project ends up with, so a saved norm
  reads again at once; the server's stats cache is keyed by them too (`StatsReader.leaks`).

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
- **Far over the estimate** (`mapOverEstimate`) — closed tasks with an estimate whose `task_estimates.fact_ratio` is
  at the norm or over, a task belonging to the period by its first answer. "Splitting was offered" marks a task one of
  whose sessions loaded `tasks:split` through `Skill` (Tally keeps no task history, so nothing else counts).
- **A big model on a small task** (`mapBigModel`) — tasks whose own estimate is at most the norm's minutes, whose main
  thread ran on the provider's top family (`fable`, `opus`, `sol`) with effort `high` or above. "Small" is by the
  estimate, never by the time spent. The figure is the money, API credits included; the share of the weekly limit is
  in the hint.

`readLeaks` runs them for one project's key over the period and returns `StatsLeaks`; `overCount` is the header's
number.

## Server

- `GET /api/stats/leaks?from=&to=&project=&tz=&machine=&includeTests=` (`parseLeaksQuery`) — `from`/`to` are local
  days, `project` the project's id; the service finds its key and norms (`wireStats`). Answers like the other stats
  routes: `StatsAnswer` with `state: 'off'` while stats are off.
- Command `leaks/norms` `{ project, values: { <key>: number | null } }` — writes the project's own norms, `null`
  drops one back to the shared value (`SettingsControl.leakNorms`). No settings form writes them.

Not checked on a live Tally database: [unverified](../unverified/sessions.md#leaks-findings-on-a-live-tally-database-btn-2029).
