-- The queries behind the cache lifetime trial (BTN-1412, BTN-1414), see cache-ttl-limits.md.
-- Run against Tally: node <main checkout>/tally/bin/sql.mjs -n 0 --csv -f docs/posts/cache-ttl-limits.sql
-- The trial ran 2026-11-24 02:14 UTC .. 2026-12-26 23:40 UTC. Arm = the task number mod 4: 0, 1 five minutes; 2, 3 an hour.
-- Costs are API prices, not a subscription bill. The fits themselves are least squares over query 1, outside SQL.
-- `account@<machine id>` is a session on another machine: the same subscription, so the suffix is cut before the join.
-- The account `global` is left out: a desktop app spends from it outside any transcript.

-- 1. Spend of each five-hour window by model and arm, keep-warm pings included.
--    up5: what the five-minute writes would cost more at the hour's price; down1: what the hour's would cost less.
with w as materialized (
  select account, starts_at, last_at, peak from limit_windows
  where span = '5h' and starts_at >= '2026-11-24 02:14+00' and starts_at < '2026-12-26 23:40+00'
    and account <> 'global' and peak < 100
),
s as materialized (select session_id, launch_task as task from sessions),
pr as materialized (select model, source, cache_write_5m as p5, cache_write_1h as p1 from model_prices),
spend as materialized (
  select split_part(c.account, '@', 1) as account, c.at, c.model, s.task, c.cost::float8 as usd,
    (c.cache_write_5m * (p.p1 - p.p5) / 1e6)::float8 as up5, (c.cache_write_1h * (p.p1 - p.p5) / 1e6)::float8 as down1
  from message_costs c left join s using (session_id)
    left join pr p on p.model = c.price_model and p.source = c.price_source
  where c.at >= '2026-11-24' and c.model like 'claude%'
  union all
  select split_part(g.account, '@', 1), g.at, g.model, g.task,
    (g.input * m.input + g.cache_write_5m * m.cache_write_5m + g.cache_write_1h * m.cache_write_1h
      + g.cache_read * m.cache_read + g.output * m.output)::float8 / 1e6,
    (g.cache_write_5m * (m.cache_write_1h - m.cache_write_5m) / 1e6)::float8,
    (g.cache_write_1h * (m.cache_write_1h - m.cache_write_5m) / 1e6)::float8
  from warm_pings g join model_prices m on m.model = g.model and m.source = 'shipped'
  where g.at >= '2026-11-24'
),
armed as (
  select *, case when task ~ '-\d+$' then
    case when (substring(task from '-(\d+)$'))::int % 4 < 2 then '5m' else '1h' end else 'rest' end as arm
  from spend
)
select dense_rank() over (order by w.account) as account_no, w.starts_at, w.peak, a.model, a.arm,
  sum(a.usd) as usd, sum(a.up5) as up5, sum(a.down1) as down1
from w join armed a on a.account = w.account and a.at >= w.starts_at and a.at <= w.last_at
group by w.account, w.starts_at, w.peak, a.model, a.arm
order by 1, 2, 4, 5;

-- 2. Every Opus response of a numbered task: the per-task costs, the pauses and the cold rebuilds are counted from it.
--    A task run on both models is left out; a rebuild is a main-thread request 5-55 min after the previous one
--    that wrote more of its prompt than it read.
select c.session_id, s.launch_task as task, (c.agent_id is not null)::int as subagent, extract(epoch from c.at) as at,
  c.model, c.cost, c.input, c.cache_write_5m, c.cache_write_1h, c.cache_read, c.output
from message_costs c join sessions s using (session_id)
where c.at >= '2026-11-24 02:14+00' and c.at < '2026-12-26 23:40+00'
  and c.model in ('claude-opus-5-5', 'claude-opus-5-6') and s.launch_task ~ '-\d+$';

-- 3. The pings of the same tasks.
select task, session_id, extract(epoch from at) as at, model, input, cache_write_5m, cache_write_1h, cache_read, output
from warm_pings
where at >= '2026-11-24 02:14+00' and at < '2026-12-26 23:40+00' and task ~ '-\d+$' and model like 'claude%';
