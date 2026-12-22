-- v35 → v36 (BTN-2228). A price key is one model, not a prefix: a new model no longer takes an older one's price unseen.
-- Prices have four sources, the first that covers a model wins: `config` — the user's edits, `fixed` — the shipped
-- prices that differ from the public ones on purpose, `catalogue` — models.dev's price of exactly this provider and
-- model, `shipped` — the rest of the shipped list.
alter table model_prices drop constraint if exists model_prices_source_check;
alter table model_prices add constraint model_prices_source_check check (source in ('config', 'fixed', 'catalogue', 'shipped'));

-- The model of a dated or versioned name, as priceName of price-names.ts: `:free` stays, it is another price.
create or replace function price_name(model text) returns text
language sql immutable parallel safe
as $$ select regexp_replace(regexp_replace(price_key(model), '\[1m\]$', ''), '(-latest|@.*|-\d{8}|-\d{4}-\d{2}-\d{2})$', '') $$;

-- Whether a key prices the model: the model itself or its dated names, a whole family when the key ends with `*`.
create or replace function price_covers(key text, model text) returns boolean
language sql immutable parallel safe
as $$
select case
  when right(key, 1) = '*' then starts_with(price_key(model), price_key(left(key, -1)))
  else price_key(key) in (price_key(model), price_name(model))
end
$$;

create or replace function price_rank(source text) returns integer
language sql immutable parallel safe
as $$ select case source when 'config' then 1 when 'fixed' then 2 when 'catalogue' then 3 else 4 end $$;

-- message_costs as step 35 defines it, the price by the sources above. A catalogue row is `<provider>/<model>` with
-- the model as the response names it; a response with no provider has the row `/<model>`.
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
    on (p.source <> 'catalogue' and price_covers(p.model, used.model))
    or (p.source = 'catalogue' and p.model = used.provider || '/' || used.model)
  order by used.model, used.provider, price_rank(p.source), right(p.model, 1) = '*', length(p.model) desc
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

-- warm_ping_costs as step 25 defines it, the price by the same sources; a ping names no provider.
create or replace view warm_ping_costs as
select
  'warm:' || w.session_id || ':' || (extract(epoch from w.at) * 1000)::bigint as ping_id,
  w.session_id, w.at, w.machine, w.account, coalesce(mv.task, w.task) as task, w.project_id, w.model,
  w.input, w.cache_write_5m, w.cache_write_1h, w.cache_read, w.output,
  p.model as price_model,
  (w.input * r.input + w.cache_write_5m * r.cache_write_5m + w.cache_write_1h * r.cache_write_1h
    + w.cache_read * r.cache_read + w.output * r.output) / 1000000 as cost
from warm_pings w
left join task_moves mv on mv.old_task = w.task
left join (
  select distinct on (used.model) used.model as ping_model, p.*
  from (select distinct model from warm_pings where model is not null) used
  join model_prices p
    on (p.source <> 'catalogue' and price_covers(p.model, used.model))
    or (p.source = 'catalogue' and p.model = '/' || used.model)
  order by used.model, price_rank(p.source), right(p.model, 1) = '*', length(p.model) desc
) p on p.ping_model = w.model
left join lateral (
  select
    case when long then p.long_input else p.input end as input,
    case when long then p.long_output else p.output end as output,
    case when long then p.long_cache_read else p.cache_read end as cache_read,
    case when long then p.long_cache_write_5m else p.cache_write_5m end as cache_write_5m,
    case when long then p.long_cache_write_1h else p.cache_write_1h end as cache_write_1h
  from (select coalesce(w.input + w.cache_read + w.cache_write_5m + w.cache_write_1h > p.long_over, false) as long) t
) r on true;

-- The rule changed though no price row did: the next sync prices every response again.
delete from tally_meta where name = 'stored_prices';
