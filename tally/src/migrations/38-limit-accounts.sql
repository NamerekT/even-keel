-- v37 → v38 (BTN-2415). A machine elsewhere spends the hub's subscription, and its account `<key>@<machine>` has no
-- limit snapshots: its responses got no share, and the hub's took the whole growth. limit_accounts names by such an
-- account the hub's one whose snapshots tell its limit; the hub writes it by the links of the account folders, never by
-- the key alone. An account not in it is its own.
create table if not exists limit_accounts (
  account text primary key,
  limit_account text not null
);

-- limit_shares as step 20 defines it, each response and ping under the account whose limit it spends. `account` of a row
-- stays the interval's.
create or replace view limit_shares as
with iv as (select account, span, since, till, delta from limit_intervals),
ev as (
  select account, span, till as t, 0 as kind, null::text as message_id, null::text as session_id, null::text as task, null::numeric as cost
  from iv
  union all
  select coalesce(l.limit_account, c.account), s.span, c.at, 1, c.message_id, c.session_id, c.task, c.cost
  from message_costs c
  left join limit_accounts l on l.account = c.account
  cross join (values ('5h'), ('7d')) s(span)
  union all
  select coalesce(l.limit_account, w.account), s.span, w.at, 1, w.ping_id, w.session_id, w.task, w.cost
  from warm_ping_costs w
  left join limit_accounts l on l.account = w.account
  cross join (values ('5h'), ('7d')) s(span)
),
nx as (
  select ev.*, min(t) filter (where kind = 0) over (partition by account, span order by t desc, kind rows unbounded preceding) as next_till
  from ev
),
hit as (
  select i.account, i.span, i.since, i.till, n.message_id, n.session_id, n.task, n.cost, i.delta
  from nx n
  join iv i on i.account = n.account and i.span = n.span and i.till = n.next_till
  where n.kind = 1 and n.t > i.since
)
select
  account, span, since, till, message_id, session_id, task,
  delta * cost / nullif(sum(cost) over (partition by account, span, till), 0) as share
from hit;

-- A link changed: every interval of the accounts it named and names is recomputed.
create or replace function stale_limit_accounts_mark() returns trigger language plpgsql as $$
begin
  insert into stale_shares (account, span, at, onward)
  select account, null::text, '-infinity'::timestamptz, true from changed
  union
  select limit_account, null::text, '-infinity'::timestamptz, true from changed;
  return null;
end $$;

create trigger limit_accounts_stale_insert after insert on limit_accounts referencing new table as changed
for each statement execute function stale_limit_accounts_mark();
create trigger limit_accounts_stale_update_new after update on limit_accounts referencing new table as changed
for each statement execute function stale_limit_accounts_mark();
create trigger limit_accounts_stale_update_old after update on limit_accounts referencing old table as changed
for each statement execute function stale_limit_accounts_mark();
create trigger limit_accounts_stale_delete after delete on limit_accounts referencing old table as changed
for each statement execute function stale_limit_accounts_mark();
