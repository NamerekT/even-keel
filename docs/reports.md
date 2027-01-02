# Reports of a project's day and week

BTN-2430. A project's report says what its chain did over a day or a week: the tasks done, who waits for the person, how long the sessions worked, what the accounts' limits lost, the lines written, the red branch, the cost. It comes by a schedule, is kept, and is told of by one notification. Off by default and marked "preview"; each project has settings of its own.

The code is `src/reports/`, wired by `src/service/reports.ts` (`wireReports`); the page is `web/src/pages/Report*.tsx` with `reports.css`. What the page imports from `src/reports/` is only types and data: `model.ts`, `label.ts`, `find.ts`, `schedule.ts`.

## The schedule

`ReportSettings` (`model.ts`) is the project's key `reports`, checked by `reportSettingsOf`:

- **A day** comes at `at` and covers `from`…`to`, the last such stretch that is over by then (`coveredDays`). One time on both ends is 24 hours. On the page a new start sets the same end, always; a new end leaves the start alone (`withSchedule`).
- **A week** comes on `day` (1 — Monday) at `at` and covers the seven days before.
- **`zone`** is the zone of the browser that last set a time. `null` — none was set yet, and nothing comes.
- **`blocks`** only hides on the page. Every report keeps the data of all the blocks, so a block turned on later shows in the old reports too.

`arrivals` lists the moments due since the mark of the project and kind (`report_marks`). A kind that is turned on gets its mark at that moment, so nothing comes for the time before; one turned off loses it.

Turning the reports on (`reportsControl.save`) also adds the event `report` to every notification channel.

## The look

`Reporter.tick` runs once a minute (`REPORT_TICK_MS`) and does, in this order:

1. **Records.** Which chain sessions work now (`work_spans`), which chains stand on a limit (`limit_waits`), and each account's windows when they changed (`limit_samples`). `reports.alive` keeps when the hub last looked and when it was off.
2. **Makes the reports due.** Not in the first two minutes after a start (`SETTLE_MS`): the machines come back to the link and the sessions are read first.
3. **Fills in** the reports that lack somebody's numbers.
4. **Tells** of the new ones.
5. Once a day drops samples and waits older than 45 days. The reports and the records of closed tasks stay.

A task's own record (`report_tasks`) is written when the chain closes it: `recordClosed` of the cleanup, before the branch goes.

## At most two notifications

However long the hub was off, a person gets at most one notification about a day and one about a week:

- `Reporter.tell` takes all the untold reports, marks every one as told (`reports.notified_at`), and only then tells of the newest of each kind and project. The marks go first, so a hub that stops right after does not repeat it.
- The older ones lie in the table without a word.
- A period with no closed task and no work is skipped when the hub was off for at least half of it. A quiet day of a hub that was on is a report that says so.
- The reports of several projects made in one look are one notification; the window has a tab for each.
- In the quiet hours nothing is told and nothing is marked: the look after their end does it.
- A report made more than 12 hours after its moment does not say who waited (`waits` is `null`): they wait now, not then.

The entry of the event log is `eventLog.report` with the place `{ view: 'report', project, reports }`. The page shows no toast for it. How the message reads is in `src/notify/report-text.ts`; its glue key is the kind alone, so on a phone a new day's report takes the place of the last one nobody opened.

## Where the numbers come from

| Number | Source |
| --- | --- |
| Done | `report_tasks`: the tasks the chain closed. One closed by hand in the tracker is not there |
| Lines, tests apart | `taskLines` (`src/git/task-lines.ts`): the machine that holds the project counts them at the cleanup, before the branch is deleted, and gives them to the hub with the outcome. No folder of the project is needed on the hub. After a merge a branch has no diff against main, so the branch's own commits are summed by its reflog; a line written and then rewritten counts twice. `isTestFile` knows a test by the usual names |
| Worked | the union of `work_spans`, seen by the look: two sessions at once count once. A task's own time is over its whole life |
| Limit ran out | `limit_waits`: a chain of this project stood on a limit. Two waits less than 15 minutes apart are one |
| Limits spent | `limit_samples`, by `spentOver`: the growth inside one window, the whole of a new one. Whole accounts, every project |
| Waits for you | `reportWaits`: the chains' sessions with a question, the tasks unattended mode skipped, the tracker's questions, as they stood when the report was made |
| Red branch | the fixes of main among the launches, and the commits the event log called red that got no fix |
| Cost, tokens | the stats (`spent` of `src/stats/reader.ts`, BTN-2793): all sessions of the project, the hand ones too, by the rule of the `/stats` rows — the real spend of a key where Even Keel read one, the estimate by price elsewhere, with the keep-warm pings. Rows: a task, a chat (the rule of [`stats.md`](stats.md)), and one row of the sessions of neither; `costOf` (`cost.ts`) adds the title and whether a task is done |

**The account of a limit** is named by `accountIdOf`: one id on every machine it is signed in on, one for two folders of one subscription. Percentages before the first sample are not counted, so the first report after the turn-on may be short of them.

**A person without the right `hub.accounts`** gets a report with an empty list of accounts.

## A machine off the link

- A machine that cannot be asked stands in the report's `missing`, and so do stats that do not answer. The report says whose numbers it lacks.
- A task that went to Done while its machine was away has a record with `pending`: the lines come with the cleanup the machine does once it is back. Its time of closing stays the first one.
- `fillReport` measures the period again once the machine is on the link and owes nothing, and puts the numbers in without a second notification. The stats are asked again every 10 minutes. Nothing else in a kept report ever changes.
- **The limits of a machine away** are not read, and nobody keeps them for later: what its accounts spent meanwhile shows as growth in the first sample after its return, so it counts in the period of the return. The same goes for the hours the hub itself was off.
- A session on a machine away goes on unseen; found at work after the return, it counts as having worked all along.

## The page

- **The card** (`ReportsCard`) stands under the strip of stats and is read apart from it. The last seven reports (`REPORT_ROWS`), then "Show all".
- **The card never gets lower while it reads** (BTN-2474). That reports are off is known from the page's state: that line stands from the first frame, above the table, with no loader. Otherwise a one-line loader (`fit="line"`) is as high as a one-line answer, and a longer one grows under it in a `Glide`. The last answer of each project is kept for the page's life (`REPORTS_MEMORY`), so a project opened again shows it at once.
- **The windows** (`ReportWindows`, a chunk of its own): the archive, a report, the settings, in the order they lie. The address holds each: `report=<id>[,<id>…]`, `reports=<project>` for the archive, `report-settings=<project>` (`reportAddress.ts`). Each opens as a step of the history, so Escape, a press outside and "back" close the top one alone; `ReportWindows.test.ts` holds it.
- **A report's id** is `<project's id>.<uuid>` (`reportId`): a notification's address holds only ids, and the page learns from each which project to ask.
- **The settings** are held by `useOptimistic` in `ReportWindows`, above both windows, so the report under them changes at the press and keeps its scroll.
- **"Open chat"** in a row shows only while the session still waits in its chat: what the report says is of its hour.
- **The tables** of "Limits spent", "Done" and "Cost" are the shared [table of figures](design/table.md): they sort by any column, and past 16 rows are searched and paged. "Waits for you", "Red branch" and "The biggest changes" are plain lines.
- **"Cost"** (`ReportCost.tsx`): the sum, a bar of the money by kind of token (a kind under 1 % is not drawn), and what it went to, the dearest first. A task's card and a chat open over the report, and `?report=` stays in the address. A chat Even Keel keeps no record of opens nowhere. A report kept before BTN-2793 has no `rows` and shows the sum and the tokens alone.
- The service sends the event `reports` when some changed; `useReportRead` reads again and keeps the old answer until the new one comes.
- **The archive** loads 40 rows at a time as it scrolls. Its search takes a task's key or a date as people write it (`coversDate`).

The states to look at are `?reportsState=…` ([`stats-cards-updates.md`](web/fake-states/stats-cards-updates.md)).

## Commands

| Command | Right |
| --- | --- |
| `reports/list`, `reports/page`, `reports/get` | `project.view` |
| `reports/settings` — the settings whole | `project.settings` |

## Tests

`src/reports/*.test.ts`: `reporter.test.ts` holds the two months of downtime, the restart right after the notification and the machine that comes back. `src/e2e/reports.test.ts` runs the assembled service: a task closed by the chain, its lines, the report at its hour, one notification through a restart.
