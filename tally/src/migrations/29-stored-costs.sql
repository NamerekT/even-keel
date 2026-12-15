-- v28 → v29 (BTN-2150). Each response's cost stored, and the stored limit shares recomputed only where they can change.
-- Every /stats query built message_costs over the whole history (1–1.4 s on the live database), and the collector and
-- each machine's post refreshed limit_shares_stored whole (11.5 s on average, up to 33 s) for about a hundred new rows.
--
-- The bodies of session_tasks and message_costs move into functions of the rows wanted (null — all of them), and the
-- views read the functions: a refresh of a few rows runs the very SQL that a read of the whole history runs, so the
-- stored rows cannot drift from their source. A later step that changes either view changes its function.

-- session_tasks as step 23 defines it, of the sessions named.
create or replace function session_tasks_of(only_sessions text[]) returns table (session_id text, task text)
language sql stable as $$
select b.session_id, case when cs.session_id is null then coalesce(mv.task, b.task) end as task
from (
  select s.session_id, coalesce(s.launch_task, n.task, f.task) as task
  from sessions s
  left join (
    with b as materialized (
      select session_id, task, branch, count(*) as n, min(at) as at, min(message_id) as first_id
      from messages
      where only_sessions is null or session_id = any(only_sessions)
      group by session_id, task, branch
    )
    select distinct on (g.session_id) g.session_id, g.task
    from (
      select session_id, task, sum(n) as own, min(at) as first_at, min(first_id) as first_id,
        coalesce(bool_or(starts_with(lower(branch), lower(task) || '/')), false) as by_branch
      from b
      where task is not null
      group by session_id, task
    ) g
    join (select session_id, sum(n) as responses, min(at) as first_at from b group by session_id) a
      on a.session_id = g.session_id
    where g.by_branch or g.first_at = a.first_at or g.own * 2 > a.responses
    order by g.session_id, g.first_at, g.first_id
  ) f on f.session_id = s.session_id
  left join lateral (
    select upper(x.m[1]) as task
    from (values (1, s.custom_title), (2, s.ai_title), (3, s.prompt)) t(rank, txt)
    cross join lateral regexp_matches(
      t.txt, '(?<![A-Za-z0-9])(' || split_part(f.task, '-', 1) || '-[0-9]+)(?![0-9])', 'gi'
    ) with ordinality x(m, pos)
    where s.launch_task is null and f.task is not null and t.txt is not null
    order by upper(x.m[1]) = f.task desc, t.rank, x.pos
    limit 1
  ) n on true
  where only_sessions is null or s.session_id = any(only_sessions)
) b
left join task_moves mv on mv.old_task = b.task
left join chat_sessions cs on cs.session_id = b.session_id
$$;

create or replace view session_tasks as
select session_id, task from session_tasks_of(null);

-- message_costs as step 25 defines it, of the responses named; `only_sessions` must hold the sessions of those
-- responses, or they lose their session's task.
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
    + m.cache_read * r.cache_read + m.output * r.output) / 1000000 as cost,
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
where only_messages is null or m.message_id = any(only_messages)
$$;

create or replace view message_costs as
select * from message_costs_of(null, null);

-- The stored part of message_costs: what is not a column of messages. No foreign key: a refresh deletes the rows of
-- responses gone.
create table if not exists message_prices (
  message_id text primary key,
  task text,
  price_model text,
  cost numeric,
  price_source text
);

-- message_costs over the stored rows, the same columns: what /stats reads.
create or replace view message_costs_stored as
select
  m.message_id, m.session_id, m.agent_id, m.account, m.project, m.project_dir, p.task,
  m.branch, m.entrypoint, m.model, m.speed, m.at,
  m.input, m.cache_write_5m, m.cache_write_1h, m.cache_read, m.output,
  p.price_model, p.cost, p.price_source
from messages m
join message_prices p on p.message_id = m.message_id;

-- message_paid as step 12 defines it, over the stored rows.
create or replace view message_paid_stored as
select
  c.*,
  case
    when s.session_id is null then c.cost
    when s.estimate > 0 then coalesce(c.cost, 0) * s.usd / s.estimate
    else s.usd / s.messages
  end as paid
from message_costs_stored c
left join (
  select k.session_id, k.usd, sum(m.cost) as estimate, count(*) as messages
  from key_spends k
  join message_costs_stored m on m.session_id = k.session_id
  where not k.shared
  group by k.session_id, k.usd
) s on s.session_id = c.session_id;

-- The prices the stored rows were computed with: the whole content of model_prices, which the collector rewrites at
-- every run, so a write alone tells nothing.
create or replace function price_marks() returns text
language sql stable as $$
select md5(coalesce(string_agg(p::text, '|' order by p.source, p.model), '')) from model_prices p
$$;

-- The stored limit shares become a table of the same columns, its rows replaced interval by interval.
drop materialized view if exists limit_shares_stored;
create table limit_shares_stored as select * from limit_shares with no data;
create unique index limit_shares_stored_key on limit_shares_stored (message_id, span, till);
create index limit_shares_stored_interval on limit_shares_stored (account, span, till);

insert into message_prices (message_id, task, price_model, cost, price_source)
select message_id, task, price_model, cost, price_source from message_costs;
insert into limit_shares_stored select * from limit_shares;
insert into tally_meta (name, value) values ('stored_prices', price_marks())
on conflict (name) do update set value = excluded.value;

-- What changed since the last refresh, written by triggers whoever writes: the collector, a machine's post, a backfill.
-- A response, with its session; a session, whose responses may take another task; a moment of an account whose
-- interval's shares are recomputed, or (`onward`) every interval of an account's span from it on. A null span is both.
create table if not exists stale_messages (message_id text primary key);
create table if not exists stale_sessions (session_id text primary key);
create table if not exists stale_shares (account text not null, span text, at timestamptz not null, onward boolean not null);

create or replace function stale_messages_mark() returns trigger language plpgsql as $$
begin
  insert into stale_messages (message_id) select distinct message_id from changed on conflict do nothing;
  insert into stale_sessions (session_id) select distinct session_id from changed where session_id is not null on conflict do nothing;
  return null;
end $$;

create trigger messages_stale_insert after insert on messages referencing new table as changed
for each statement execute function stale_messages_mark();
create trigger messages_stale_update after update on messages referencing new table as changed
for each statement execute function stale_messages_mark();
create trigger messages_stale_delete after delete on messages referencing old table as changed
for each statement execute function stale_messages_mark();

create or replace function stale_sessions_mark() returns trigger language plpgsql as $$
begin
  insert into stale_sessions (session_id) select distinct session_id from changed on conflict do nothing;
  return null;
end $$;

create trigger sessions_stale_insert after insert on sessions referencing new table as changed
for each statement execute function stale_sessions_mark();
create trigger sessions_stale_update after update on sessions referencing new table as changed
for each statement execute function stale_sessions_mark();
create trigger chat_sessions_stale_insert after insert on chat_sessions referencing new table as changed
for each statement execute function stale_sessions_mark();
create trigger chat_sessions_stale_update after update on chat_sessions referencing new table as changed
for each statement execute function stale_sessions_mark();
create trigger chat_sessions_stale_delete after delete on chat_sessions referencing old table as changed
for each statement execute function stale_sessions_mark();

create or replace function stale_pings_mark() returns trigger language plpgsql as $$
begin
  insert into stale_shares (account, span, at, onward) select distinct account, null::text, at, false from changed;
  return null;
end $$;

create trigger warm_pings_stale_insert after insert on warm_pings referencing new table as changed
for each statement execute function stale_pings_mark();
create trigger warm_pings_stale_update_new after update on warm_pings referencing new table as changed
for each statement execute function stale_pings_mark();
create trigger warm_pings_stale_update_old after update on warm_pings referencing old table as changed
for each statement execute function stale_pings_mark();
create trigger warm_pings_stale_delete after delete on warm_pings referencing old table as changed
for each statement execute function stale_pings_mark();

create or replace function stale_snapshots_mark() returns trigger language plpgsql as $$
begin
  insert into stale_shares (account, span, at, onward) select account, span, min(observed_at), true from changed group by account, span;
  return null;
end $$;

create trigger limit_snapshots_stale_insert after insert on limit_snapshots referencing new table as changed
for each statement execute function stale_snapshots_mark();
create trigger limit_snapshots_stale_update_new after update on limit_snapshots referencing new table as changed
for each statement execute function stale_snapshots_mark();
create trigger limit_snapshots_stale_update_old after update on limit_snapshots referencing old table as changed
for each statement execute function stale_snapshots_mark();
create trigger limit_snapshots_stale_delete after delete on limit_snapshots referencing old table as changed
for each statement execute function stale_snapshots_mark();

-- A moved task changes the task of sessions and pings alike: the mark goes, and the next refresh recomputes everything.
create or replace function stale_moves_mark() returns trigger language plpgsql as $$
begin
  if exists (select 1 from changed) then
    delete from tally_meta where name = 'stored_prices';
  end if;
  return null;
end $$;

create trigger task_moves_stale_insert after insert on task_moves referencing new table as changed
for each statement execute function stale_moves_mark();
create trigger task_moves_stale_update after update on task_moves referencing new table as changed
for each statement execute function stale_moves_mark();
create trigger task_moves_stale_delete after delete on task_moves referencing old table as changed
for each statement execute function stale_moves_mark();
