-- v34 → v35 (BTN-2173). The web searches of the CLI's WebSearch tool are priced. A search runs in a side call to a small
-- model that the transcript has no response of, so its count comes from the tool's result (`toolUseResult.searchCount`)
-- and is priced on the response that called the tool, at `web_search` USD a search of that response's price.
alter table tool_calls add column if not exists web_searches integer;
create index if not exists tool_calls_web_searches on tool_calls (message_id) where web_searches > 0;

-- A new column changes every row's text, so `price_marks` changes too: the next sync reprices every response.
alter table model_prices add column if not exists web_search numeric not null default 0;

-- message_costs as step 29 defines it, with the searches of each response's tool calls added to its cost.
create or replace function message_costs_of(only_messages text[], only_sessions text[]) returns table (
  message_id text, session_id text, agent_id text, account text, project text, project_dir text, task text,
  branch text, entrypoint text, model text, speed text, at timestamptz,
  input bigint, cache_write_5m bigint, cache_write_1h bigint, cache_read bigint, output bigint,
  price_model text, cost numeric, price_source text
)
language sql stable as $$
select
  m.message_id, m.session_id, m.agent_id, m.account, m.project, m.project_dir,
  case when cs.session_id is null then case when st.session_id is null then m.task else st.task end end as task,
  m.branch, m.entrypoint, m.model, m.speed, m.at,
  m.input, m.cache_write_5m, m.cache_write_1h, m.cache_read, m.output,
  p.model as price_model,
  (m.input * r.input + m.cache_write_5m * r.cache_write_5m + m.cache_write_1h * r.cache_write_1h
    + m.cache_read * r.cache_read + m.output * r.output) / 1000000 + coalesce(ws.searches, 0) * p.web_search as cost,
  p.source as price_source
from messages m
left join session_tasks_of(only_sessions) st on st.session_id = m.session_id
left join chat_sessions cs on cs.session_id = m.session_id
left join (
  select distinct on (used.model, used.provider) used.model as message_model, used.provider as message_provider, p.*
  from (
    select distinct u.model, coalesce(u.provider, '') as provider from messages u
    where only_messages is null or u.message_id = any(only_messages)
  ) used
  join model_prices p
    on (p.source = 'config' and starts_with(price_key(used.model), p.model))
    or (p.source = 'catalogue' and used.provider <> '' and p.model = used.provider || '/' || used.model)
  order by used.model, used.provider, p.source = 'config' desc, length(p.model) desc
) p on p.message_model = m.model and p.message_provider = coalesce(m.provider, '')
left join lateral (
  select
    case when long then p.long_input else p.input end as input,
    case when long then p.long_output else p.output end as output,
    case when long then p.long_cache_read else p.cache_read end as cache_read,
    case when long then p.long_cache_write_5m else p.cache_write_5m end as cache_write_5m,
    case when long then p.long_cache_write_1h else p.cache_write_1h end as cache_write_1h
  from (select coalesce(m.input + m.cache_read + m.cache_write_5m + m.cache_write_1h > p.long_over, false) as long) t
) r on true
left join (
  select c.message_id, sum(c.web_searches) as searches
  from tool_calls c
  where c.web_searches > 0 and (only_messages is null or c.message_id = any(only_messages))
  group by c.message_id
) ws on ws.message_id = m.message_id
where only_messages is null or m.message_id = any(only_messages)
$$;

-- A tool call's searches, or the call row that ties them to a response, come in any order and batch: whichever comes
-- second queues the response for step 29's refresh, with its session, whose task the refresh needs.
create or replace function stale_searches_mark() returns trigger language plpgsql as $$
begin
  insert into stale_messages (message_id)
  select distinct message_id from changed where web_searches > 0 and message_id is not null on conflict do nothing;
  insert into stale_sessions (session_id)
  select distinct session_id from changed where web_searches > 0 and session_id is not null on conflict do nothing;
  return null;
end $$;

create trigger tool_calls_stale_insert after insert on tool_calls referencing new table as changed
for each statement execute function stale_searches_mark();
create trigger tool_calls_stale_update after update on tool_calls referencing new table as changed
for each statement execute function stale_searches_mark();
