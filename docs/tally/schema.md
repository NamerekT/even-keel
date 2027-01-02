# The schema

`src/schema.sql` is version 1; every later change is a migration step, listed in [`migrations.md`](migrations.md). "Migration step N" here is Tally's; "state step N" is one of Even Keel's own database (`docs/storage/steps.md`).

## Tables

- `lines` — rows with a `uuid`: session, agent, type, time. Service rows without a `uuid` (`ai-title`, `custom-title`, `queue-operation`, `file-history-*` …) are not stored; only session titles, experiment ids (`atis-latch`), prompt shapes (`api-request-shape`), request parameters (`api-request`) and the CLI's session totals (`cost-state`) are taken from them.
- `session_experiments` (migration step 31) — the CLI's A/B experiment id of each session, one row a value ([below](#experiment-ids-btn-2166)).
- `prompt_blocks`, `prompt_shapes`, `session_shapes` (migration step 32) — the system prompt and tool definitions each request sent, every block kept once ([below](#prompt-shapes-btn-2167)).
- `api_requests`, `request_betas` (migration step 33) — the parameters of each request and the view `request_messages` of the response each one got ([below](#request-parameters-btn-2168)).
- `session_costs`, `session_cost_models` (migration step 34) — the CLI's own totals of each session: cost, API and tool time, lines changed, each model's tokens; the views `session_cli_costs`, `session_cli_model_costs`, `task_cli_costs` set them beside Tally's prices ([below](#the-clis-session-totals-btn-2169)).
- `line_raws` — the compressed raw row `raw jsonb` of each `lines` row, by its `uuid` (migration step 22; how it is compressed: [`collector.md`](collector.md#compressing-raw-rows-srccompactts)). It is apart so that a read of the narrow columns does not pull the JSON into the cache, and Postgres does with 512 MB of `shared_buffers` (`tally/deploy/README.md`). Only reparsing reads it: the one-time backfills (`MESSAGE_EFFORTS`, the `session_activity` projection, `backfillLeakInputs`, `IDLE_NOTICE_STARTS`) and the audit's deeper queries, joined by `uuid`. A batch writes both tables in one statement, the raw only for a row `lines` took; a machine's batch keeps `raw` in `LineRow`, and the hub splits it.
- `session_activity` (migration step 21) — the ordered inputs of Claude's signs, turns, steps and classifier excerpts: prompt candidates, short text (marked `note: true` when it is a handoff note), tool commands, result outcomes, background job ids. A batch writes them only for newly inserted `uuid`s, in the transaction that writes `lines`. `compaction_nodes`, filled by an insert trigger on `line_raws`, keeps boundary counters, summary lengths and attachment parents, so a summary and its boundary may come in different batches or out of order.
- `messages` — one API response (`message.id`). The CLI writes a response as several `assistant` rows, one block per row with a repeated `usage`, and the final `output_tokens` is in the last; merging takes the larger value of each kind of token and the earlier time. Columns:
  - session, agent, account (the file's account folder), project and its folder (`cwd` without the `.claude/worktrees/…` tail), task, branch, `entrypoint`, model, `speed`, `provider`, `machine`;
  - tokens `input`, `cache_write_5m`, `cache_write_1h`, `cache_read`, `output`; a cache write without a `cache_creation` breakdown counts as 5-minute;
  - `effort` — the row's top-level `effort` (`low` … `max`), the level the request went with; `perTurnEffort` is `null` in about a fifth of rows and is not taken. Rows loaded before `effort` was parsed got it once from their raw rows (`MESSAGE_EFFORTS` in `src/db-backfills.ts`, the mark `efforts` in `tally_meta`); transcripts older than the CLI's recording of it have none.
  - `<synthetic>` and `isApiErrorMessage` responses are no API responses and are not stored.
- `tool_calls` — a call (`tool_use`: name, the SHA-1 of the input for finding repeats, a short description as in Even Keel's feed) and its result (`tool_result`: time, `is_error`, error kind, the first 500 characters of the text). Kinds: `denied` — a permission refusal (the user or the auto-mode classifier), `hook` — `PreToolUse:…`/`PostToolUse:… hook error`, `error` — everything else. The call and the result write different columns of one row, so the load order does not matter. Calls of Codex, OpenCode and Copilot are rows of the same shape under Claude's names where they have one ([`collector.md`](collector.md#tool-calls-of-codex-opencode-and-copilot-btn-2671)). Since migration step 26 (BTN-2030):
  - `result_chars` — the characters of text the answer gave the model: a string, or the text blocks of a list, images left out; a string `compact` cut counts whole by its `…[+N]` tail (`full_length`). The Leaks page turns it into tokens at four characters a token ([leaks](../stats/leaks.md)).
  - `command` — the first line of the call's string input `command` (`Bash`, `PowerShell`), up to 300 characters (`command_line`); null for a tool without one.
  - An upsert keeps a known value (`coalesce`); rows loaded before the step get both from `line_raws` (`backfillLeakInputs`, [`migrations.md`](migrations.md)).
  - `web_searches` (step 35, BTN-2173) — the searches of a WebSearch call, its result's `toolUseResult.searchCount`; null for any other call. `compact` drops `toolUseResult` from `line_raws`, so it is read as a service row (`src/web-searches.ts`, `MachineRows.webSearches`) and older transcripts gave it through the service rows backfill, version 5. A trigger queues the call's response for the stored prices ([`cost.md`](cost.md#the-price)).
  - `changed_files` (step 39, BTN-2593) — the files a `Bash`/`PowerShell` call changed, named as a file call's `brief` names one, `.temp/` left out: the CLI's `bashEditDiff` where the result has it (some models only), else what the command's text plainly writes inside its folder (`src/shell-edits.ts`, a service row, backfill version 6). Null — none, or it cannot be told. A call with it, not `denied` or `hook`, is an edit: it ends a `repeat`, makes the next read of a file new and may be the session's first edit.
- `hook_texts` (migration step 26) — the text a hook added to a message (the CLI's `hook_additional_context` attachment): the row's `uuid`, session, agent, time, `event` (`UserPromptSubmit`, `PostToolUse`…), `hook`, `tool_use_id`, `chars` (the whole text, before `compact`) and the first 2000 characters of the text. An insert trigger on `line_raws` (`record_hook_texts`) fills it, so a hub's batch and a machine's batch write it the same way.
- `session_loads` (migration step 27) — what a session had loaded, one row an item: `session_id`, `kind` (`mcp` or `skill`) and `name`. An MCP server is the `<server>` of a tool `mcp__<server>__*` listed by a prompt snapshot or a deferred tools delta; a skill is a name of the skill listing. Sizes are not kept: the raw rows hold listings cut short. The insert trigger `record_loads` on `line_raws` fills it; the Leaks finding "Connected but barely used" reads it (`docs/stats/leaks.md`).
- `message_projects` (migration step 28) — the `/stats` project and task of each response (`message_id`), the same attribution `BASE` computes (`docs/stats.md`, "How sessions are laid out by project"). Not the collector's: the hub's service rewrites it from Even Keel's projects, `stats.moves` and `stats.otherBelow` after each collector run and each machine's post with responses, in one transaction (changed rows upserted, gone ones deleted, then `analyze`), and marks the config it used as `tally_meta.attribution` (a hash). Reads take it only while that mark is their own config's. While the mark stays, a refresh goes only over the responses queued since the last one (step 30): `stale_project_messages` — a response written or gone, or whose stored task in `message_prices` changed (a new price alone queues nothing); `stale_project_sessions` — a session whose responses or row were written, `whole` when its row was, so its responses' folder may have changed. A queued session also brings the responses run in its temp folder (`<config>/jobs/<first 8 of its id>/tmp`), which take its folder and first task. Another mark, or none (step 30 deletes it), empties both queues and goes over every response.
- `message_prices`, `limit_shares_stored` (migration step 29) — each response's price and task, and the limit shares, kept so reads do not compute them over the whole history; `stale_messages`, `stale_sessions`, `stale_shares` — the queues of what changed since, filled by statement triggers, emptied by a refresh; `tally_meta.stored_prices` — the mark of the prices the rows were computed with ([`cost.md`](cost.md#the-stored-shares)).
- `sessions` — one row a session:
  - account, project, `machine`, the titles `custom_title` (set by the user) and `ai_title`, the task and reason from Even Keel's launch log, the first and last row;
  - `project_dir` — the folder of the first response; each run fills in the empty ones (`SESSION_FOLDERS` in `src/db-backfills.ts`);
  - `prompt` — the first human prompt of the main thread, up to 2000 characters, without slash commands and IDE context blocks (`src/prompt.ts`). An empty one is filled from the earliest candidate in `session_activity` by time and `uuid`, and is `''` when a session has none a day after its last row.
- `handoffs` — what each handoff gave the new session (`session_id`): `previous`, task, reason, the whole prompt, the note's path and text.
  - Even Keel saves a snapshot at every handoff (the `handoffs` table of its database, `src/chain/snapshots.ts`), and each run loads the new ones (`source = 'even-keel'`).
  - The snapshot's `note` is the note the prompt holds, or the text of the note file it points at. A snapshot kept without it (2026-11-17 to BTN-2549) takes the task's kept note whose text the prompt holds (`readNotedSnapshots`), and a loaded row without a note takes it on the next run.
  - A handoff of the launch log without a snapshot is rebuilt from transcripts while they last (the CLI deletes them after 30 days): the prompt from the new session's first prompt, the note from the old session's last `Write` of the note's path and the `Edit`s after it (`source = 'transcript'`, `src/handoffs.ts`; a note that was only edited stays empty). A snapshot replaces a rebuilt row.
- `limit_snapshots` — snapshots of the `5h`/`7d` windows per account: percentage, reset, source, snapshot time ([`cost.md`](cost.md#limit-share)).
- `limit_accounts` (migration step 38) — by an account, the hub's account whose limit it spends: a machine's account, or a second folder of the hub on one subscription; written by the hub's service, not the collector ([`cost.md`](cost.md#one-subscription-on-several-machines)).
- `model_prices` — prices, rewritten on every run; `source` is `config` (the user's `prices` in `tally.config.json`), `fixed` or `shipped` (`tally/prices.json`), where `model` is a key of one model or, with a star, of a family, or `catalogue` for one exact `<provider>/<model>` of models.dev, `/<model>` without a provider (step 36); `long_*` — the long prompt rates, empty for a model without them; `web_search` — USD a web search, 0 without one (step 35) ([`cost.md`](cost.md#the-price)).
- `key_spends` — Even Keel's real spends of sessions on their keys, copied whole at each run ([`cost.md`](cost.md#real-spend-on-a-key-btn-860)).
- `warm_pings` — Even Keel's keep-warm pings: session, time, machine, account, task, project, model and the tokens by kind ([`cost.md`](cost.md#keep-warm-pings)).
- `chat_sessions` — a project chat's session (`session_id`) and its chat's id, upserted from Even Keel's `chats` at each run (`chatSessions` in `src/chat-sessions.ts`). A chat keeps only its latest session there, so a link Tally holds is never dropped.
- `task_moves` — an old task id and the new one of a project moved to another tracker ([`cost.md`](cost.md#a-project-moved-to-another-tracker-btn-1076-srctask-movests)).
- `tasks` — the trackers' tasks ([`cost.md`](cost.md#tasks-from-the-trackers)).
- `files` — the incremental loading state ([`collector.md`](collector.md#what-is-read)).
- `signs`, `spans`, `sign_sessions` — signs, spans, and with which rules and up to which row a session was computed; `span_reasons` — a span's reason from the classifier ([`cost.md`](cost.md#signs-srcsignsts), [`time.md`](time.md#the-classifier-srcclassifyts)).
- `turns`, `turn_sessions` — turns of the main session, and with which key and up to which row a session was computed ([`time.md`](time.md#task-time-btn-55-srcturnsts)).
- `step_runs`, `step_sessions` — runs of long commands, and with which key a session was computed ([`time.md`](time.md#long-commands-btn-56)).
- The rule tables (`rule_*`) — [`rules.md`](rules.md).

## Views

The `audit_*` columns never change: the audit skill's queries rely on them, and `create or replace view` does not take a new column in the middle, so new things go into a view of their own.

- **Tasks.** `session_tasks` — a session's task ("A response's task" below). `message_costs` — a response's price and its session's task; both views read the functions `session_tasks_of` and `message_costs_of`, which a refresh of the stored rows runs for a few responses, and `message_costs_stored`/`message_paid_stored` are the same columns over the stored prices. `task_costs`, `milestone_costs`, `warm_ping_costs`, `message_paid` — [`cost.md`](cost.md). `task_followups` — a task's follow-ups ([`cost.md`](cost.md#follow-ups-btn-362)).
- **Spans.** `stuck_spans` — spans with a task and a reason. `task_repeats` — per task: sessions, handoffs by kind (`relay`, `checkpoint`, `restart`), spans, title, status, labels, related tasks.
- **The audit** ([`rules.md`](rules.md#session-audit-btn-53)): `audit_sessions` (a session: folder, task, launch reason, active minutes, request context and its peak, the share over 150k, cost, stuck spans and call errors), `audit_tasks` (the same sums per task, counted in the period of its first response; its `rework` — the label `Переделка` or `Rework` of older tasks — is only for audit skills installed before BTN-2278), `audit_rules` (rule changes with a place and `undone`, a false pair of changes within a day).
- **Time.** `session_times` (per session: turns, active time, waiting), `task_times` (per task: sessions, turns, active, waiting, total), `task_estimates` (`audit_tasks` with time, estimate, `fact_ratio` — actual / estimate, priority, component, `done`, the recorded report and `model_family`, the most frequent model family by `familyOf`). `session_efforts` — a session's effort level, the most frequent of its main thread or `mixed` when it changed midway; join it to `audit_sessions` to compare levels.
- **Steps.** `step_runs_x`, `step_weeks`, `step_growth` ([`time.md`](time.md#long-commands-btn-56)).
- **Handoffs and compactions.** `handoff_notes` adds a handoff's sizes and the note's Markdown headings. `compactions` — one row per context compaction, to compare with a handoff:
  - session, agent, the boundary's `uuid` and time, from its `compactMetadata` the `trigger` (`auto`/`manual`), `pre_tokens`, `post_tokens`, `duration_ms`;
  - `summary_chars` — the summary's length, whole (the `…[+N]` cut added back);
  - `seq` — the n-th compaction of the stream, `next_at` — the next one's time or empty, so a session splits into segments and the one after a boundary is a virtual successor.
  - A compaction keeps the session and the file: the CLI writes a `system` row `compact_boundary`, then a `user` row with `isCompactSummary`, the boundary's child or, since about 2026-10, below the attachments written after the boundary with an earlier timestamp (the summary is prepared in the background, `duration_ms` drops to tens of ms). The summarizing call is not in the transcript: a compaction has no response, tokens or price here.

## A response's task

`messages.task` is the response's own task; `message_costs.task` is its session's (`session_tasks`, BTN-79). `/stats`, `task_costs`, the limit shares and the audit all count by the session's, so the start of a manual session before its branch is not lost and a session over two tasks goes wholly to the first; `message_costs` keeps a response's own task only for a session Tally does not know.

A response's own task comes from its branch `<key>-<number>/…`, else from its folder `.claude/worktrees/<key>-<number>`. A session's task (`session_tasks`) is decided in this order:

1. **A project chat's session** (`chat_sessions`) has no task at all, whatever the rest names.
2. **The launch** in Even Keel's log (`launches` of its database, except `postpone`/`skip` and the outcome of a fix of main, `landed`/`dropped`) wins over everything below, for older sessions too (`sessions.launch_task`). A fix's or a carry's session gets its episode (`ABC-FIX.2`, numbered by `fixEpisodes` as the chain numbers it, BTN-1955); since `syncLaunches` rewrites every session's launch task on each run, it also moves the `messages`, `tool_calls`, `warm_pings` and `handoffs` rows of such a session from the bare name to the episode (`FIX_EPISODE_ROWS`), so the history before the change is split without a schema step.
3. **Its responses' tasks.** A task counts when a response's branch named it, when it is the task of the session's first response, or when more than half of the responses have it (migration step 23); the earliest such task is the session's. So a folder alone gives its task only to a session that started there or spent most of its responses there: a manual session in the main checkout that ran a few commands in a task's worktree gets no task from it, and its responses there count for no task either.
4. **A task named in the titles** replaces that one when the session's custom title, generated title or `prompt` (looked at in that order) names tasks of the same project but not that task: the first one named wins. A manual session in a checkout left on a task branch often works on another task (CBL-157 had 23 sessions of ten other tasks, $406, on its branch).
5. **A moved task**: an old id of `task_moves` gives the new one.

## Experiment ids (BTN-2166)

The Claude CLI writes `{"type":"atis-latch","atis":"<16 hex>","sessionId":…}` before every prompt: the A/B experiment the session is in, `''` outside any. The line has neither `uuid` nor time, so `session_experiments` keeps one row a value of a session (`session_id`, `agent_id` — `''` for the main thread, `atis`) with `first_seen`, the earliest moment it was seen: the time of the next row of the same read chunk, else of the row before the latch, else null.

- `''` is a session outside any experiment; no row at all is a session of a CLI too old to write the line.
- A value that changes mid-session is a new row; a return to an earlier value keeps the earlier `first_seen`, so the latest row by `first_seen` is a response's value except after such a return.
- Machines send the rows with the rest (`MachineRows.experiments`); a machine of older code sends none, and the hub takes its posts as before.

Opus 5.5 by experiment over the last 30 days, each response under the latest value its session had seen by then:

```sql
select coalesce(nullif(e.atis, ''), '(none)') as atis, count(*) as responses, count(distinct m.session_id) as sessions,
       round(avg(m.output)) as output_per_response
from messages m
join lateral (
  select x.atis from session_experiments x
  where x.session_id = m.session_id and (x.first_seen is null or x.first_seen <= m.at)
  order by x.first_seen desc nulls last limit 1
) e on true
where m.model like 'claude-opus-5-5%' and m.at >= now() - interval '30 days'
group by 1 order by responses desc;
```

A session without a row drops out of the `join`; a `left join lateral … on true` keeps it under null.

## Prompt shapes (BTN-2167)

The Claude CLI writes `{"type":"api-request-shape","sessionId":…,"shapeHash":…,"version":…,"timestamp":…,"shape":{"system":[{type,text}…],"tools":[{name,description,input_schema…}…]}}` when what it sends the API changes: the whole system prompt and every tool definition, about 50 KB a line. Whole shapes barely repeat, as each carries its own environment block (470 unique of 478 on the PC, 16.12), so the parts are kept apart (`tally/src/shapes.ts`):

- `prompt_blocks` — every system text and every tool definition once, by the SHA-256 of its kind and text (`hash`): `kind` (`system`, `tool`), `name` (the tool's), `deferred` (a tool sent with `defer_loading`: the model sees it only after a tool search), `chars`, `text` (a system block's text, a tool's definition as JSON). 1.6 MB for 200 sessions instead of 23 MB.
- `prompt_shapes` — the CLI's `shape_hash` → `blocks`, the ordered `text[]` of block hashes, with `version` (the CLI's) and `first_seen`.
- `session_shapes` — which shapes a session (`session_id`, `agent_id`) sent, with `first_seen` and `last_seen`.

The views estimate tokens as Leaks does, 4 characters a token (`CHARS_PER_TOKEN`), and leave deferred tools out of the tokens:

- `prompt_shape_parts` — every block of a shape in its `position`, with `mcp_server` (`mcp__<server>__<tool>`, null for a built-in tool) and `tokens`.
- `prompt_shape_weights` — a shape's `system_tokens`, `tool_tokens`, `mcp_tokens`, `system_blocks`, `tools` and `deferred_tools`.
- `session_prompt_weights` — the same for each shape of a session, with its moments; `session_mcp_weights` — a session's shape by MCP server: `tools`, `deferred_tools`, `tokens`.

Machines send the rows with the rest (`MachineRows.promptBlocks`, `promptShapes`, `sessionShapes`), a shape's blocks before the shape in a post. The blocks only one of two groups of an experiment sent (each session's environment block shows up too):

```sql
select min(e.atis) as only_in, b.kind, b.name, b.chars, left(b.text, 80) as starts
from session_experiments e
join session_shapes s using (session_id, agent_id)
join prompt_shape_parts p using (shape_hash)
join prompt_blocks b using (hash)
where e.atis in ('<group a>', '<group b>')
group by b.hash, b.kind, b.name, b.chars, b.text
having count(distinct e.atis) = 1
order by only_in, b.kind, b.chars desc;
```

## Request parameters (BTN-2168)

Before each request the Claude CLI writes `{"type":"api-request","sessionId":…,"id":…,"timestamp":…,"version":…,"querySource":…,"shapeHash":…,"params":{model,betas,max_tokens,thinking,context_management,output_config},"thread":{type,previous_message_id},"base":…,"cacheControl":[{path,value}…],…}` (`tally/src/requests.ts`). Only the main thread writes it (`querySource` `repl_main_thread` in every row of 30 days on the Linux machine, none in subagents' files), so a subagent's responses have no request.

- `api_requests` — one row a request by its `id`: `session_id`, `agent_id`, `at`, `version`, `query_source`, `shape_hash` (a shape of `prompt_shapes`, [above](#prompt-shapes-btn-2167)), `model`, `max_tokens`, `thinking` and `thinking_display` (`thinking.type`, `.display`), `effort` (`output_config.effort`), `betas_hash`, `context_edits` (the types of `context_management.edits`), `cache_places` (each cache mark as path:ttl, with :scope where it has one, such as `system.1:1h:global` or `messages.4.content.0:5m`, a mark without a ttl as `5m`; `cardinality(cache_places)` is the number of marks), and the thread: `thread` (`create`, `continue`), `base` (the request this one follows) and `previous_message_id` (that request's response). `keep`, `tail`, `requestDigest`, `account` and the raw row are not kept.
- `request_betas` — each betas list once by `hash`, the SHA-256 of the list in the order sent; 4 lists over 11 thousand requests.
- `request_messages` — the response of each request: `request_id`, `session_id`, `agent_id`, `at`, `message_id`, `linked_by`. `thread` where the next request of the thread names it (its `base` is this request, its `previous_message_id` the response): exact, 95 % of requests over 10 days on the Linux machine. Otherwise `time`: the session's first response at or after the request and before the session's next request — the session's last request and one before a new thread (`thread.type` `create`). Over 30 days time agreed with the thread in 20,211 of 20,212 requests that had both; the order of rows in the file did not, since a response's rows are sometimes written after the next request. A request with no response before the next one (a failed one) gets `null`. Every main-thread response of those 10 days got a request. The view links at read time, as a response and the next request come in different chunks and the backfill has no responses: 0.4 s for 11 thousand requests on PGlite.

Machines send the rows with the rest (`MachineRows.requestBetas`, `apiRequests`). The thinking mode, effort and betas each response went with:

```sql
select r.thinking, r.effort, b.betas, count(*) as responses, sum(m.output) as output
from request_messages rm
join api_requests r on r.id = rm.request_id
join messages m using (message_id)
left join request_betas b on b.hash = r.betas_hash
group by 1, 2, 3 order by responses desc;
```

## The CLI's session totals (BTN-2169)

As its process exits, the Claude CLI writes `{"type":"cost-state","sessionId":…,"totalCostUSD":…,"totalAPIDuration":…,"totalAPIDurationWithoutRetries":…,"totalToolDuration":…,"totalDuration":…,"totalLinesAdded":…,"totalLinesRemoved":…,"startTime":…,"modelUsage":{<model>:{inputTokens,outputTokens,thinkingTokens,cacheReadInputTokens,cacheCreationInputTokens,cacheCreationEphemeral5mInputTokens,cacheCreationEphemeral1hInputTokens,webSearchRequests,costUSD}},"hasUnknownModelCost":…}` (`tally/src/cost-state.ts`), usually twice a few rows apart; it has no timestamp. What the transcripts of the Linux machine showed (480 sessions, 2026-12-18):

- **Running totals of the whole session.** A resumed process starts from the last row: `startTime` stays, every counter grows, and `totalDuration` leaves out the time the session lay stopped. No session's counters ever went down, 19 resumed ones included, so a session keeps its largest row: by cost, then wall time (`noteCostState` and the upsert keep the same order). Only the main file has the row, never a subagent's, and only a process that exits writes it: of the 229 transcripts of 10 days, the one without it was a session still running. A killed process leaves the totals of its previous exit.
- **More than the transcript.** Subagents count in, and so do calls with no response in any file: titles, side questions on Haiku (17 sessions had a Haiku model no transcript names). Against the responses of the session's files, subagents' included, the CLI's output tokens were never lower: equal in the median, 9 % higher at the 90th percentile.
- **The price.** The CLI's tokens priced by `tally.config.json` matched its own cost to the cent for `claude-opus-5-5` ($1,147.78). It priced `claude-sonnet-5-5` cache reads at $0.10 a million against the config's $0.20, and a Haiku web search at $0.01 that Tally did not price until BTN-2173. The search runs in a Haiku call of its own that no transcript has: `usage.server_tool_use.web_search_requests` was 0 in all of 56 thousand responses, while the WebSearch results' `searchCount` summed to the CLI's `webSearchRequests` in both sessions that searched. Tally now prices the searches but still not that call's tokens.

Tables:

- `session_costs` — one row a session: `started` (`startTime`), `cost_usd`, `api_ms`, `api_ms_without_retries`, `tool_ms`, `duration_ms`, `lines_added`, `lines_removed`, `unknown_model_cost`.
- `session_cost_models` — one row a session and model: `input`, `output`, `thinking`, `cache_read`, `cache_write` and its `cache_write_5m`/`cache_write_1h`, `web_searches`, `cost_usd`; each keeps its own largest.

Views, Tally's side from `message_costs_stored` (subagents included, as the CLI counts them):

- `session_cli_costs` — per session: `task` (the session's, as the stored prices keep it; none for a session without responses), `started`, `cli_cost`, `tally_cost`, `cost_gap` (CLI less Tally), `responses`, `unpriced`, `unknown_model_cost`, `api_ms`, `api_ms_without_retries`, `retry_ms` (their difference), `tool_ms`, `duration_ms`, `lines_added`, `lines_removed`.
- `session_cli_model_costs` — per session and model: the CLI's tokens and cost (`cli_*`) against Tally's `responses`, tokens and `tally_cost` of that model, and `cost_gap`. A model only the CLI has gets `responses` 0.
- `task_cli_costs` — per task over its sessions with totals: `sessions`, `lines_added`, `lines_removed` (the CLI's count of its own edits, not git's net diff), `cli_cost`, `tally_cost`, `cost_gap`, `api_ms`, `retry_ms`, `tool_ms`, `duration_ms`, `unknown_model_cost`. Compare `sessions` with `task_costs` to see how many sessions wrote none.

Machines send the rows with the rest (`MachineRows.sessionCosts`, `sessionCostModels`). Where Tally's price and the CLI's part:

```sql
select model, count(*) as sessions, sum(cli_cost) as cli, sum(tally_cost) as tally, sum(cost_gap) as gap
from session_cli_model_costs
where responses > 0
group by model order by abs(sum(cost_gap)) desc;
```
