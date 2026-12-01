-- v24 → v25 (BTN-1977). Copilot and OpenCode on github-copilot name a Claude model with a dot (`claude-sonnet-5.5`),
-- the config keys with a hyphen (`claude-sonnet-5-5`): the longest config prefix of a dotted name was a shorter key of
-- another model (`claude-sonnet-5`) or none (`claude-haiku-4.5`). `price_key` is the name a config key is matched
-- against: a Claude name with its dots made hyphens, any other name as it is (`gpt-6.1` is a key with a dot).
-- message_costs and warm_ping_costs match through it; the stored limit shares are refreshed with the new costs.
create or replace function price_key(model text) returns text
language sql immutable parallel safe
as $$ select case when starts_with(model, 'claude-') then replace(model, '.', '-') else model end $$;

-- message_costs as step 23 defines it, the config prefix matched against price_key.
create or replace view message_costs as
select
  m.message_id, m.session_id, m.agent_id, m.account, m.project, m.project_dir,
  case when cs.session_id is null then case when st.session_id is null then m.task else st.task end end as task,
  m.branch, m.entrypoint, m.model, m.speed, m.at,
  m.input, m.cache_write_5m, m.cache_write_1h, m.cache_read, m.output,
  p.model as price_model,
  (m.input * r.input + m.cache_write_5m * r.cache_write_5m + m.cache_write_1h * r.cache_write_1h
    + m.cache_read * r.cache_read + m.output * r.output) / 1000000 as cost,
  p.source as price_source
from messages m
left join session_tasks st on st.session_id = m.session_id
left join chat_sessions cs on cs.session_id = m.session_id
-- The price once per model and provider, not per message: per message it cost PGlite 0.6 s on every read. The longest
-- config prefix of the model, else the catalogue row of exactly `<provider>/<model>`. No provider is '' so the join
-- stays an equality.
left join (
  select distinct on (used.model, used.provider) used.model as message_model, used.provider as message_provider, p.*
  from (select distinct model, coalesce(provider, '') as provider from messages) used
  join model_prices p
    on (p.source = 'config' and starts_with(price_key(used.model), p.model))
    or (p.source = 'catalogue' and used.provider <> '' and p.model = used.provider || '/' || used.model)
  order by used.model, used.provider, p.source = 'config' desc, length(p.model) desc
) p on p.message_model = m.model and p.message_provider = coalesce(m.provider, '')
-- A prompt over long_over tokens pays the long prompt rates on all of its tokens.
left join lateral (
  select
    case when long then p.long_input else p.input end as input,
    case when long then p.long_output else p.output end as output,
    case when long then p.long_cache_read else p.cache_read end as cache_read,
    case when long then p.long_cache_write_5m else p.cache_write_5m end as cache_write_5m,
    case when long then p.long_cache_write_1h else p.cache_write_1h end as cache_write_1h
  from (select coalesce(m.input + m.cache_read + m.cache_write_5m + m.cache_write_1h > p.long_over, false) as long) t
) r on true;

-- warm_ping_costs as step 20 defines it, the config prefix matched against price_key.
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
  join model_prices p on p.source = 'config' and starts_with(price_key(used.model), p.model)
  order by used.model, length(p.model) desc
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

refresh materialized view limit_shares_stored;
