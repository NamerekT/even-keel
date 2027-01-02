import { BASE, familyOf } from './base-sql.js'
import type { Row } from './reader-maps.js'

const TOP_STUCK = 20

// $8 first day, $9 last day, both local and inclusive; $10 project labels or null for all.
// The previous period is as long and ends the day before $8.
const LO = `(($8::date)::timestamp at time zone $3::text)`
const HI = `(($9::date + 1)::timestamp at time zone $3::text)`
const PREV = `(($8::date - ($9::date - $8::date + 1))::timestamp at time zone $3::text)`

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

const rowsOf = (part: string, order: string, cte = part) =>
  `(select coalesce(jsonb_agg(to_jsonb(x) order by ${order}), '[]'::jsonb) from ${cte} x) as ${part}`

/** The columns of `PERIOD_PARTS`'s only row, each an array of rows; their times are JSON strings. */
export type PeriodParts = Record<'totals' | 'models' | 'entrypoints' | 'tasks' | 'chats' | 'weeks' | 'stuck', Row[]>

/**
 * Every part of a period in one statement (BTN-2432): the responses of both periods are gathered once (`ranged`) and
 * summed once per session, task and model (`sums`), and the parts are sums of those few thousand rows. A query per part
 * gathered the same 200 thousand responses seven times, side by side on one server.
 */
export const PERIOD_PARTS = `${BASE}, paid as (
  -- The real spend on the key where Even Keel read one (BTN-860): only those sessions, so the view prices no other.
  select p.message_id, p.paid from message_paid_stored p where p.session_id in (select session_id from key_spends where not shared)
), limits as materialized (
  -- Both shares of each response in one pass over the stored rows: of a week and of 5-hour windows (BTN-2791).
  select message_id, sum(share) filter (where span = '7d') as week, sum(share) filter (where span = '5h') as five
  from limit_shares_stored
  group by message_id
), ranged as materialized (
  select b.*, b.at >= ${LO} as cur, sv.week as share, sv.five, pd.paid
  from base b
  left join limits sv on sv.message_id = b.message_id
  left join paid pd on pd.message_id = b.message_id
  where b.at >= ${PREV} and b.at < ${HI} and ($10::text[] is null or b.project = any($10::text[]))
), sums as materialized (
  select cur, session_id, task, project, model, entrypoint, launch_reason, count(*) as messages,
    count(*) filter (where cost is null) as unpriced, sum(cost) as cost, sum(coalesce(paid, cost)) as paid,
    count(paid) as paid_messages, sum(share) as share, count(share) as shares, sum(five) as five, count(five) as fives,
    max(at) as last_at
  from ranged
  group by cur, session_id, task, project, model, entrypoint, launch_reason
), stuck_costs as (
  select s.cur, sum(s.cost) as cost
  from (
    select distinct r.cur, r.message_id, r.cost
    from spans sp
    left join span_reasons sr on sr.span_id = sp.id
    join ranged r on r.session_id = sp.session_id and r.agent_id = sp.agent_id and r.at between sp.from_at and sp.to_at
    where sr.reason is distinct from 'normal'
  ) s
  group by s.cur
), totals as (
  select s.cur, coalesce(sum(s.cost), 0) as cost, sum(s.messages) as messages, count(distinct s.session_id) as sessions,
    count(distinct s.task) as tasks, sum(s.unpriced) as unpriced, sum(s.share) as limit_share,
    coalesce((select c.cost from stuck_costs c where c.cur = s.cur), 0) as stuck_cost,
    coalesce(sum(s.cost) filter (where s.task ~ '-(FIX|CARRY)(\\.[0-9]+)?$'), 0) as own_cost,
    count(distinct s.task) filter (where s.task ~ '-FIX(\\.[0-9]+)?$') as fixes,
    count(distinct s.task) filter (where s.task ~ '-CARRY(\\.[0-9]+)?$') as carries
  from sums s
  group by s.cur
), models as (
  select coalesce(${familyOf('s.model')}, 'other') as key, coalesce(sum(s.cost), 0) as cost
  from sums s
  where s.cur
  group by 1
), entrypoints as (
  select case
      when s.launch_reason is not null then 'chain'
      when s.entrypoint = 'claude-vscode' then 'vscode'
      when s.entrypoint = 'claude-desktop' then 'desktop'
      when s.entrypoint in ('cli', 'sdk-cli') then 'cli'
      else coalesce(s.entrypoint, 'other')
    end as key,
    coalesce(sum(s.cost), 0) as cost
  from sums s
  where s.cur
  group by 1
), cur as (
  select * from sums where cur and task is not null
), owned as materialized (
  -- Whose row a response of the period counts in: its task's, and with no task its chat's (BTN-2791), so that no money
  -- is in both tables. A chat's session has no task (session_tasks).
  select coalesce(s.task, cs.chat) as owner, s.*
  from sums s
  left join chat_sessions cs on cs.session_id = s.session_id
  where s.cur and coalesce(s.task, cs.chat) is not null
), owner_sessions as materialized (
  select distinct session_id, owner from owned
), spanned as (
  select t.owner, count(distinct sp.id) as spans
  from spans sp
  left join span_reasons sr on sr.span_id = sp.id
  join owner_sessions t on t.session_id = sp.session_id
  where sp.to_at >= ${LO} and sp.from_at < ${HI} and sr.reason is distinct from 'normal'
  group by t.owner
), compacted as (
  select t.owner,
    count(*) filter (where k.trigger = 'auto') as compacts_auto,
    count(*) filter (where k.trigger is distinct from 'auto') as compacts_manual
  from compactions k
  join owner_sessions t on t.session_id = k.session_id
  where k.agent_id is null and k.at >= ${LO} and k.at < ${HI}
  group by t.owner
), warm as (
  -- The keep-warm pings of the period (BTN-1413) of the sessions the period's filters left, with their shares.
  select coalesce(cs.chat, w.task) as owner, count(*) as pings, sum(w.cost) as cost, sum(ws.week) as share, sum(ws.five) as five
  from warm_ping_costs w
  left join chat_sessions cs on cs.session_id = w.session_id
  left join limits ws on ws.message_id = w.ping_id
  where w.at >= ${LO} and w.at < ${HI} and w.session_id in (select session_id from owner_sessions)
  group by 1
), agent_requests as (
  -- The earlier period's requests too: the pause before the period's first one of an agent.
  ${agentRequests(`ranged r join messages m on m.message_id = r.message_id left join chat_sessions cs on cs.session_id = r.session_id where r.agent_id <> '' and coalesce(r.task, cs.chat) is not null`, 'r', 'coalesce(r.task, cs.chat) as owner, r.cur')}
), agent_misses as (
  select owner, count(*) as misses, sum(cost) as cost from agent_requests where cur and ${AGENT_MISS} group by owner
), task_models as (
  select distinct on (f.task) f.task, f.model
  from (select task, ${familyOf('model')} as model, sum(messages) as messages from cur group by 1, 2) f
  where f.model is not null
  order by f.task, f.messages desc, f.model
), per_owner as materialized (
  select c.owner, min(c.task) as task, min(c.project) as project, sum(c.paid) as cost, sum(c.cost) as list_cost,
    sum(c.paid_messages) as paid_messages, sum(c.share) as share, sum(c.shares) as shares,
    sum(c.five) as five, sum(c.fives) as fives, max(c.last_at) as last_at,
    count(distinct c.session_id) as sessions,
    count(distinct c.session_id) filter (where c.launch_reason = 'relay') as relays,
    count(distinct c.session_id) filter (where c.launch_reason = 'checkpoint') as checkpoints,
    count(distinct c.session_id) filter (where c.launch_reason = 'restart') as restarts
  from owned c
  group by c.owner
), spend_rows as materialized (
  select p.owner, p.task, p.project, p.last_at,
    coalesce(p.cost, 0) + coalesce(w.cost, 0) as cost,
    case when p.paid_messages > 0 then coalesce(p.list_cost, 0) + coalesce(w.cost, 0) end as price_estimate,
    case when p.shares > 0 or w.share is not null then coalesce(p.share, 0) + coalesce(w.share, 0) end as limit_share,
    case when p.fives > 0 or w.five is not null then coalesce(p.five, 0) + coalesce(w.five, 0) end as five_share,
    w.cost as warm_cost, coalesce(w.pings, 0) as warm_pings,
    am.cost as agent_miss_cost, coalesce(am.misses, 0) as agent_misses,
    p.sessions, p.relays, p.checkpoints, p.restarts,
    coalesce(st.spans, 0) as spans,
    coalesce(cp.compacts_auto, 0) as compacts_auto,
    coalesce(cp.compacts_manual, 0) as compacts_manual
  from per_owner p
  left join spanned st on st.owner = p.owner
  left join compacted cp on cp.owner = p.owner
  left join warm w on w.owner = p.owner
  left join agent_misses am on am.owner = p.owner
), task_rows as (
  select r.*, t.title, t.status, t.url, t.estimate_h, tt.active_s, tt.wait_s, tt.total_s, t.done, t.component, tm.model
  from spend_rows r
  left join tasks t on t.task = r.task
  left join task_times tt on tt.task = r.task
  left join task_models tm on tm.task = r.task
  where r.task is not null
), chat_rows as (
  -- A row a project chat. Its title here is its latest named session's, for a chat Even Keel keeps no record of.
  select r.*, r.owner as chat, (
    select coalesce(s.custom_title, s.ai_title, nullif(s.prompt, ''))
    from owned o
    join sessions s on s.session_id = o.session_id
    where o.owner = r.owner and coalesce(s.custom_title, s.ai_title, nullif(s.prompt, '')) is not null
    order by o.last_at desc
    limit 1
  ) as title
  from spend_rows r
  where r.task is null
), picked as (
  select sp.id, sp.session_id, sp.from_at, sp.to_at, sp.kinds, sr.reason, sr.note, s.project
  from spans sp
  left join span_reasons sr on sr.span_id = sp.id
  join (select session_id, min(project) as project from sums where cur group by session_id) s on s.session_id = sp.session_id
  where sp.to_at >= ${LO} and sp.to_at < ${HI}
), weeks as (
  select to_char(date_trunc('week', p.to_at at time zone $3::text), 'YYYY-MM-DD') as week, p.reason, count(*) as spans
  from picked p
  group by 1, 2
), last_stuck as materialized (
  select * from picked order by to_at desc, id limit ${TOP_STUCK}
), stuck as (
  select p.id, st.task, p.project, p.session_id, p.from_at, p.to_at, p.kinds, p.reason, p.note
  from last_stuck p
  left join session_tasks_of(array(select session_id from last_stuck)) st on st.session_id = p.session_id
)
select ${[
  rowsOf('totals', 'x.cur'),
  rowsOf('models', 'x.cost desc, x.key'),
  rowsOf('entrypoints', 'x.cost desc, x.key'),
  rowsOf('tasks', 'x.cost desc, x.task', 'task_rows'),
  rowsOf('chats', 'x.cost desc, x.chat', 'chat_rows'),
  rowsOf('weeks', 'x.week, x.reason'),
  rowsOf('stuck', 'x.to_at desc, x.id'),
].join(',\n  ')}`
