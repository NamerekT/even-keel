# The tables of `/stats`

The "Tasks" and "Chats" blocks of the page. The page as a whole is in [`docs/stats.md`](../stats.md); the table block both are drawn by is in [`design/table.md`](../design/table.md).

## Common to both

- **One block** (`useDataTable`, BTN-2790): sort by any column, held widths, pages and search past 16 rows, rows that glide to their places.
- **Columns they share** are in `spendColumns.tsx`: cost (with its tip), the limit and compactions. A row unfolds into its sessions on a time axis (`SessionsDetail.tsx`); a chat's are read by its id from the same route as a task's (`reader.task('chat-…')`, `/api/stats/task/<chat id>`).
- **Project** is a column only when the rows come from several.
- **The limit** (BTN-2791) is the share of the 5-hour windows a row took, in percent of one: 233 is two windows and a third. Its figure is followed by `LimitCells` (`web/src/ui/`), a cell a window, three at most (`limitFill`). The weekly share is in the figure's tip.
  - Each table picks its own column (`limitMode`): 5-hour windows as soon as one row has them; else the week, as a figure without cells, under its own name (a plan with no 5-hour window); else no column.
  - A dash stands where a row has no figure, with why in its tip: no 5-hour window beside a known week, or no limit at all (an API key, or Tally saw no percentages). It sorts last either way.
  - It is an estimate: windows of accounts on different plans are not equal, and the head's tip says so. The shares are Tally's `limit_shares_stored`, spans `5h` and `7d` (`docs/tally/cost.md`).
  - The cost has no share drawn behind it: two scales beside each other argued.
- **On a narrow screen** (`useNarrow`, BTN-2272) each table is a list (`TaskLine`, `ChatLine`, `taskList.css`): the name; under it the project, the limit's figure without cells and the cost at the right edge, a task's status and time between them. The other columns, the notes of the cost's tip and the weekly share open with the row, above its sessions.

## Tasks

- Beyond the cost and the limit it has "Estimate", "Time" (active, over the whole task rather than the period; the full one is in the tooltip), "Waiting" (from the `task_times` view) and "Compactions" — the main threads' context compactions in the period (the `compactions` view; automatic and `/compact` apart in the tooltip), also marked as ticks on the sessions' time axis of an expanded row.
- A column no task has a value for is hidden (`taskColumns.ts`). The search looks through id, title, project and status.
- A task's id links to the `url` the launch log recorded for it (`tasks.url`, BTN-66: a task of a feed lives in another tracker than its project), else to the tracker's template.

## Keep-warm pings

Tally's `warm_ping_costs` (BTN-1413, `docs/tally/migrations.md` step 20) count in the cost and the limit shares of a task's or a chat's row, by the period.

- The query (`src/stats/period-sql.ts`) adds the pings of the period's sessions to their row; the cost's tip says how much of it the pings took and how many there were (`warmCost`, `warmPings`), under the OpenRouter estimate when both apply. A session of an expanded row shows its pings of all time the same way. The period's totals, the chart and the breakdowns stay on the responses.
- Under the pings the tip counts the agents gone cold (BTN-1530, `agentMisses`, `agentMissCost`): an agent's request after a pause longer than its cache's lifetime that wrote more than it read, which keep-warm cannot prevent (`docs/sessions/cache.md`, "A turn ended on a background job"). Its cost is already part of the row's; the pause before the period's first request of an agent is taken from the earlier period's messages.

## Chats

Project chats (BTN-1233, a row each since BTN-2791, `ChatTable.tsx`) are the block under "Tasks": name, project, cost, limit, sessions, compactions and the last answer of the period. The icon beside a name opens the chat, an archived one too.

- **Which money is whose.** A session in Tally's `chat_sessions` has no task, whatever its title names (`session_tasks`), and the chain runs no chats: a chat that filed or did a task stays a chat. The query takes `coalesce(task, chat)` as the owner of a response, so nothing is counted in both tables, and the medians and the task strip never count a chat (`docs/tally/migrations.md`, step 18).
- **The name and the project** come from Even Keel's own record of the chat (`chatFaces` of `src/chats/store.ts`, through `reader.chatFaces`). A chat without one keeps its latest named session's title, has no link, and its `projectId` is `null`.
- The page's filters (projects, accounts, tests) apply as to the tasks.
