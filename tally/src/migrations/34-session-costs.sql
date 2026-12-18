-- v33 → v34 (BTN-2169). The CLI's own totals of each session (`cost-state`, a service row without a uuid, written as
-- the process exits): its cost, API time with and without retries, tool time, wall time and lines changed, and each
-- model's tokens and cost. Running totals that a resumed process carries on, so a session keeps its largest row. No
-- foreign keys: a machine's rows and the backfill come in any order.
create table if not exists session_costs (
  session_id text primary key,
  started timestamptz,
  cost_usd double precision not null,
  api_ms bigint not null default 0,
  api_ms_without_retries bigint not null default 0,
  tool_ms bigint not null default 0,
  duration_ms bigint not null default 0,
  lines_added integer not null default 0,
  lines_removed integer not null default 0,
  unknown_model_cost boolean not null default false
);

create table if not exists session_cost_models (
  session_id text not null,
  model text not null,
  input bigint not null default 0,
  output bigint not null default 0,
  thinking bigint not null default 0,
  cache_read bigint not null default 0,
  cache_write bigint not null default 0,
  cache_write_5m bigint not null default 0,
  cache_write_1h bigint not null default 0,
  web_searches integer not null default 0,
  cost_usd double precision not null default 0,
  primary key (session_id, model)
);

-- Each session's CLI totals beside Tally's price of its responses, subagents included as the CLI counts them. The task
-- is the session's, as the stored prices keep it. `cost_gap` is the CLI's cost less Tally's: the CLI also pays for
-- calls the transcript has no response of (titles, summaries, side questions).
create or replace view session_cli_costs as
select c.session_id, t.task, c.started,
  c.cost_usd as cli_cost, t.cost as tally_cost, c.cost_usd - coalesce(t.cost, 0) as cost_gap,
  coalesce(t.responses, 0) as responses, coalesce(t.unpriced, 0) as unpriced, c.unknown_model_cost,
  c.api_ms, c.api_ms_without_retries, c.api_ms - c.api_ms_without_retries as retry_ms, c.tool_ms, c.duration_ms,
  c.lines_added, c.lines_removed
from session_costs c
left join lateral (
  select min(m.task) as task, sum(m.cost)::double precision as cost, count(*) as responses, count(*) filter (where m.cost is null) as unpriced
  from message_costs_stored m
  where m.session_id = c.session_id
) t on true;

-- The same by model: the CLI's tokens and cost of a model against Tally's responses of it.
create or replace view session_cli_model_costs as
select c.session_id, c.model,
  c.input as cli_input, c.output as cli_output, c.thinking as cli_thinking, c.cache_read as cli_cache_read,
  c.cache_write as cli_cache_write, c.cache_write_5m as cli_cache_write_5m, c.cache_write_1h as cli_cache_write_1h,
  c.web_searches as cli_web_searches, c.cost_usd as cli_cost,
  coalesce(t.responses, 0) as responses, t.input, t.output, t.cache_read, t.cache_write_5m, t.cache_write_1h,
  t.cost as tally_cost, c.cost_usd - coalesce(t.cost, 0) as cost_gap
from session_cost_models c
left join lateral (
  select count(*) as responses, sum(m.input) as input, sum(m.output) as output, sum(m.cache_read) as cache_read,
    sum(m.cache_write_5m) as cache_write_5m, sum(m.cache_write_1h) as cache_write_1h, sum(m.cost)::double precision as cost
  from message_costs_stored m
  where m.session_id = c.session_id and m.model = c.model
) t on true;

-- Per task, over its sessions that wrote totals (a process killed before it exited wrote none).
create or replace view task_cli_costs as
select task, count(*) as sessions,
  sum(lines_added) as lines_added, sum(lines_removed) as lines_removed,
  sum(cli_cost) as cli_cost, sum(tally_cost) as tally_cost, sum(cost_gap) as cost_gap,
  sum(api_ms) as api_ms, sum(retry_ms) as retry_ms, sum(tool_ms) as tool_ms, sum(duration_ms) as duration_ms,
  bool_or(unknown_model_cost) as unknown_model_cost
from session_cli_costs
where task is not null
group by task;
