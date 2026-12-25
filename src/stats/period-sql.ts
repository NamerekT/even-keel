import { BASE, familyOf } from './base-sql.js'

const TOP_STUCK = 20

// $8 first day, $9 last day, both local and inclusive; $10 project labels or null for all.
// The previous period is as long and ends the day before $8.
const PERIOD = `${BASE}, bounds as (
  select ($8::date)::timestamp at time zone $3::text as lo,
    ($9::date + 1)::timestamp at time zone $3::text as hi,
    ($8::date - ($9::date - $8::date + 1))::timestamp at time zone $3::text as prev
), ranged as (
  select b.*, b.at >= bounds.lo as cur
  from base b, bounds
  where b.at >= bounds.prev and b.at < bounds.hi and ($10::text[] is null or b.project = any($10::text[]))
)`

/**
 * Each request of an agent with the pause before it (BTN-1530): `from` gives the rows as `row` (`session_id`,
 * `agent_id`, `at`, `message_id`, `cost`) with their tokens as `m`, `keep` the columns kept. An agent's lifetime is an
 * hour when it ever wrote an hour's cache, five minutes otherwise.
 */
export function agentRequests(from: string, row: string, keep: string): string {
  const agent = `partition by ${row}.session_id, ${row}.agent_id`
  return `select ${keep}, ${row}.cost, m.cache_read, m.cache_write_5m + m.cache_write_1h as written,
    ${row}.at - lag(${row}.at) over (${agent} order by ${row}.at, ${row}.message_id) as pause,
    bool_or(m.cache_write_1h > 0) over (${agent}) as hour
  from ${from}`
}

/** A cold agent: keep-warm warms only the session's cache, and after its lifetime the agent wrote more than it read. */
export const AGENT_MISS = `pause > case when hour then interval '1 hour' else interval '5 minutes' end and written > cache_read`

export const TOTALS = `${PERIOD}
select r.cur, coalesce(sum(r.cost), 0) as cost, count(*) as messages, count(distinct r.session_id) as sessions,
  count(distinct r.task) as tasks, count(*) filter (where r.cost is null) as unpriced, sum(sv.share) as limit_share,
  coalesce(sum(r.cost) filter (where exists (
    select 1 from spans sp
    left join span_reasons sr on sr.span_id = sp.id
    where sp.session_id = r.session_id and sp.agent_id = r.agent_id and r.at between sp.from_at and sp.to_at
      and sr.reason is distinct from 'normal'
  )), 0) as stuck_cost,
  coalesce(sum(r.cost) filter (where r.task ~ '-(FIX|CARRY)(\\.[0-9]+)?$'), 0) as own_cost,
  count(distinct r.task) filter (where r.task ~ '-FIX(\\.[0-9]+)?$') as fixes,
  count(distinct r.task) filter (where r.task ~ '-CARRY(\\.[0-9]+)?$') as carries
from ranged r
left join seven sv on sv.message_id = r.message_id
group by r.cur`

export const MODELS = `${PERIOD}
select coalesce(${familyOf('r.model')}, 'other') as key, coalesce(sum(r.cost), 0) as cost
from ranged r
where r.cur
group by 1
order by cost desc`

export const ENTRYPOINTS = `${PERIOD}
select case
    when r.launch_reason is not null then 'chain'
    when r.entrypoint = 'claude-vscode' then 'vscode'
    when r.entrypoint = 'claude-desktop' then 'desktop'
    when r.entrypoint in ('cli', 'sdk-cli') then 'cli'
    else coalesce(r.entrypoint, 'other')
  end as key,
  coalesce(sum(r.cost), 0) as cost
from ranged r
where r.cur
group by 1
order by cost desc`

export const TASKS = `${PERIOD}, cur as (
  select * from ranged where cur and task is not null
), stuck as (
  select t.task, count(distinct sp.id) as spans
  from stuck_spans sp
  join (select distinct session_id, task from cur) t on t.session_id = sp.session_id
  cross join bounds
  where sp.to_at >= bounds.lo and sp.from_at < bounds.hi and sp.reason is distinct from 'normal'
  group by t.task
), compacted as (
  select t.task,
    count(*) filter (where k.trigger = 'auto') as compacts_auto,
    count(*) filter (where k.trigger is distinct from 'auto') as compacts_manual
  from compactions k
  join (select distinct session_id, task from cur) t on t.session_id = k.session_id
  cross join bounds
  where k.agent_id is null and k.at >= bounds.lo and k.at < bounds.hi
  group by t.task
), paid as (
  -- The real spend on the key where Even Keel read one (BTN-860): only those sessions, so the view prices no other.
  select p.message_id, p.paid from message_paid_stored p where p.session_id in (select session_id from key_spends where not shared)
  order by p.message_id
), warm as (
  -- The keep-warm pings of the period (BTN-1413) of the sessions the period's filters left, with their weekly share.
  select w.task, count(*) as pings, sum(w.cost) as cost, sum(ws.share) as share
  from warm_ping_costs w
  cross join bounds
  left join seven ws on ws.message_id = w.ping_id
  where w.at >= bounds.lo and w.at < bounds.hi and w.session_id in (select session_id from cur)
  group by w.task
), agent_requests as (
  -- The earlier period's requests too: the pause before the period's first one of an agent.
  ${agentRequests(`ranged r join messages m on m.message_id = r.message_id where r.agent_id <> '' and r.task is not null`, 'r', 'r.task, r.cur')}
), agent_misses as (
  select task, count(*) as misses, sum(cost) as cost from agent_requests where cur and ${AGENT_MISS} group by task
), per_task as materialized (
  -- The messages are summed per task before the task-level joins: joined per message, task_times and warm were
  -- nested loops over every message of the period (40 s and more for BTN's week after Tally's step 23).
  select c.task, min(c.project) as project,
    sum(coalesce(pd.paid, c.cost)) as cost, sum(c.cost) as list_cost, count(pd.message_id) as paid_messages,
    sum(sv.share) as share, count(sv.share) as shares,
    count(distinct c.session_id) as sessions,
    count(distinct c.session_id) filter (where c.launch_reason = 'relay') as relays,
    count(distinct c.session_id) filter (where c.launch_reason = 'checkpoint') as checkpoints,
    count(distinct c.session_id) filter (where c.launch_reason = 'restart') as restarts,
    mode() within group (order by ${familyOf('c.model')}) as model
  -- Supply ordered inputs for both message_id joins. For a single project Postgres can estimate only a few
  -- messages and weekly shares, then rescan the shares for every message in the project.
  from (select * from cur order by message_id) c
  left join seven sv on sv.message_id = c.message_id
  left join paid pd on pd.message_id = c.message_id
  group by c.task
)
select p.task, p.project, t.title, t.status, t.url,
  coalesce(p.cost, 0) + coalesce(w.cost, 0) as cost,
  case when p.paid_messages > 0 then coalesce(p.list_cost, 0) + coalesce(w.cost, 0) end as price_estimate,
  case when p.shares > 0 or w.share is not null then coalesce(p.share, 0) + coalesce(w.share, 0) end as limit_share,
  w.cost as warm_cost, coalesce(w.pings, 0) as warm_pings,
  am.cost as agent_miss_cost, coalesce(am.misses, 0) as agent_misses,
  p.sessions, p.relays, p.checkpoints, p.restarts,
  coalesce(st.spans, 0) as spans,
  coalesce(cp.compacts_auto, 0) as compacts_auto,
  coalesce(cp.compacts_manual, 0) as compacts_manual,
  t.estimate_h, tt.active_s, tt.wait_s, tt.total_s, t.done, t.component, p.model
from per_task p
left join tasks t on t.task = p.task
left join task_times tt on tt.task = p.task
left join stuck st on st.task = p.task
left join compacted cp on cp.task = p.task
left join warm w on w.task = p.task
left join agent_misses am on am.task = p.task
order by cost desc, p.task`

// Project chats (BTN-1233): sessions without a task, counted per project of their folder next to the tasks.
export const CHATS = `${PERIOD}, paid as (
  select p.message_id, p.paid from message_paid_stored p where p.session_id in (select session_id from key_spends where not shared)
)
select c.project, count(distinct cs.chat) as chats, count(distinct c.session_id) as sessions,
  coalesce(sum(coalesce(pd.paid, c.cost)), 0) as cost, sum(sv.share) as limit_share
from ranged c
join chat_sessions cs on cs.session_id = c.session_id
left join seven sv on sv.message_id = c.message_id
left join paid pd on pd.message_id = c.message_id
where c.cur
group by c.project
order by cost desc, c.project`

const PICKED = `${PERIOD}, sess as (
  select session_id, min(project) as project from ranged where cur group by session_id
), picked as (
  select sp.*, sess.project
  from stuck_spans sp
  join sess on sess.session_id = sp.session_id
  cross join bounds
  where sp.to_at >= bounds.lo and sp.to_at < bounds.hi
)`

export const WEEKS = `${PICKED}
select to_char(date_trunc('week', p.to_at at time zone $3::text), 'YYYY-MM-DD') as week, p.reason, count(*) as spans
from picked p
group by 1, 2
order by 1, 2`

export const STUCK = `${PICKED}
select p.id, p.task, p.project, p.session_id, p.from_at, p.to_at, p.kinds, p.reason, p.note
from picked p
order by p.to_at desc
limit ${TOP_STUCK}`
