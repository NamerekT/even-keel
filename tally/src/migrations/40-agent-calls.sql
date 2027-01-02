-- v39 → v40 (BTN-2671). The tool calls of Codex, OpenCode and Copilot are recorded now, but not those of sessions
-- whose files are gone: such a session has no tool counts, which is unknown rather than zero.

create or replace view audit_sessions as
with tools as (
  select session_id, count(*) as calls,
    count(*) filter (where is_error and coalesce(error_kind, '') not in ('denied', 'hook')) as errors,
    count(*) filter (where error_kind in ('denied', 'hook')) as denied
  from tool_calls
  group by session_id
)
select
  c.session_id,
  min(c.account) as account,
  (array_agg(x.dir order by c.at) filter (where c.agent_id is null))[1] as dir,
  st.task,
  split_part(st.task, '-', 1) as key,
  s.launch_reason,
  min(c.at) as first_at,
  max(c.at) as last_at,
  coalesce(max(tm.active_s), 0) / 60 as active_min,
  (array_agg(c.model order by c.at) filter (where c.agent_id is null))[1] as model,
  count(*) filter (where c.agent_id is null) as requests,
  coalesce(sum(x.ctx) filter (where c.agent_id is null), 0) as ctx_sum,
  max(x.ctx) filter (where c.agent_id is null) as ctx_peak,
  count(*) filter (where c.agent_id is null and x.ctx > 150000) as over150,
  (array_agg(x.ctx order by c.at) filter (where c.agent_id is null))[1] as entry_ctx,
  sum(c.cost) as cost,
  coalesce(sum(c.cost) filter (where c.agent_id is null), 0) as main_cost,
  count(*) filter (where c.cost is null) as unpriced,
  coalesce(sum(c.cost) filter (where exists (
    select 1 from spans sp
    left join span_reasons sr on sr.span_id = sp.id
    where sp.session_id = c.session_id and sp.agent_id = coalesce(c.agent_id, '') and c.at between sp.from_at and sp.to_at
      and sr.reason is distinct from 'normal'
  )), 0) as stuck_cost,
  case when count(t.session_id) > 0 or not bool_or(x.other) then coalesce(max(t.calls), 0) end as tool_calls,
  case when count(t.session_id) > 0 or not bool_or(x.other) then coalesce(max(t.errors), 0) end as tool_errors,
  case when count(t.session_id) > 0 or not bool_or(x.other) then coalesce(max(t.denied), 0) end as tool_denied,
  coalesce(s.custom_title, s.ai_title) as title
from message_costs c
join sessions s on s.session_id = c.session_id
left join session_tasks st on st.session_id = c.session_id
left join tools t on t.session_id = c.session_id
left join session_times tm on tm.session_id = c.session_id
cross join lateral (
  select c.input + c.cache_write_5m + c.cache_write_1h + c.cache_read as ctx,
    lower(regexp_replace(replace(coalesce(c.project_dir, ''), '\', '/'), '^[a-zA-Z]:', '')) as dir,
    coalesce(c.entrypoint like 'codex%' or c.entrypoint in ('opencode', 'copilot'), false) as other
) x
where c.entrypoint is distinct from 'tally-classify'
group by c.session_id, st.task, s.launch_reason, s.custom_title, s.ai_title;
