import { BASE } from './base-sql.js'
import type { ProjectSpent, SpentRow } from './model.js'
import { maybe, number, text, type Row } from './reader-maps.js'

/** What each kind of the tokens of `m` weighs in its price by the prices `p`: a long context has prices of its own. */
const weights = (m: string) => `select
    coalesce(${m}.cache_write_5m * case when t.long then p.long_cache_write_5m else p.cache_write_5m end
      + ${m}.cache_write_1h * case when t.long then p.long_cache_write_1h else p.cache_write_1h end, 0) as w_write,
    coalesce(${m}.cache_read * case when t.long then p.long_cache_read else p.cache_read end, 0) as w_read,
    coalesce(${m}.output * case when t.long then p.long_output else p.output end, 0) as w_output,
    coalesce(${m}.input * case when t.long then p.long_input else p.input end, 0) as w_input
  from (select coalesce(${m}.input + ${m}.cache_read + ${m}.cache_write_5m + ${m}.cache_write_1h > p.long_over, false) as long) t`

const tokens = (m: string) => `${m}.input + ${m}.cache_write_5m + ${m}.cache_write_1h + ${m}.cache_read + ${m}.output`

/** A row's money of one kind: its cost shared by the weights, so that a real spend on a key splits as its estimate. */
const ofKind = (kind: string) => `coalesce(sum(s.cost * s.${kind} / nullif(s.w_write + s.w_read + s.w_output + s.w_input, 0)), 0) as ${kind}`

// $8 the project's key, $9 and $10 the ends of a stretch of time; $3, which it has no use for, is named for its type.
// The owner of a response is its task, with no task its chat (BTN-2791), with neither ''.
export const PROJECT_SPENT = `${BASE}, paid as (
  select p.message_id, p.paid from message_paid_stored p where p.session_id in (select session_id from key_spends where not shared)
), answers as materialized (
  -- Every answer of the project up to the end: a row's total over all time is summed of these.
  select coalesce(b.task, cs.chat, '') as owner, b.task is null and cs.chat is not null as chat, b.message_id, b.session_id,
    b.at, b.at >= $9::timestamptz as cur, coalesce(pd.paid, b.cost, 0) as cost
  from base b
  left join chat_sessions cs on cs.session_id = b.session_id
  left join paid pd on pd.message_id = b.message_id
  where b.project = $8::text and b.at < $10::timestamptz and $3::text is not null
), priced as materialized (
  select a.owner, a.chat, a.session_id, a.message_id, a.at, a.cost, ${tokens('m')} as tokens, w.*
  from answers a
  join message_costs_stored m on m.message_id = a.message_id
  left join model_prices p on p.source = m.price_source and p.model = m.price_model
  cross join lateral (${weights('m')}) w
  where a.cur
), pings as materialized (
  -- The keep-warm pings (BTN-1413) of the sessions above: of the stretch those of the sessions that answered in it.
  select coalesce(cs.chat, m.task) as owner, m.ping_id, m.session_id, coalesce(m.cost, 0) as cost, ${tokens('m')} as tokens,
    m.at >= $9::timestamptz and m.session_id in (select session_id from priced) as cur, w.*
  from warm_ping_costs m
  left join chat_sessions cs on cs.session_id = m.session_id
  left join lateral (select * from model_prices x where x.model = m.price_model order by price_rank(x.source) limit 1) p on true
  cross join lateral (${weights('m')}) w
  where m.at < $10::timestamptz and m.session_id in (select session_id from answers)
), spend as materialized (
  select owner, session_id, message_id, cost, tokens, w_write, w_read, w_output, w_input from priced
  union all
  select owner, session_id, ping_id, cost, tokens, w_write, w_read, w_output, w_input from pings
  where cur and owner in (select owner from priced)
), limits as (
  select message_id, sum(share) filter (where span = '7d') as week, sum(share) filter (where span = '5h') as five
  from limit_shares_stored
  where message_id in (select message_id from spend)
  group by message_id
), summed as (
  select s.owner, sum(s.cost) as usd, sum(s.tokens) as tokens, ${ofKind('w_write')}, ${ofKind('w_read')}, ${ofKind('w_output')},
    ${ofKind('w_input')}, sum(l.week) as limit_share, sum(l.five) as five_share, count(distinct s.session_id) as sessions
  from spend s
  left join limits l on l.message_id = s.message_id
  group by s.owner
), whole as (
  select a.owner, bool_or(a.chat) as chat, bool_or(not a.cur) as earlier, sum(a.cost) as usd
  from (
    select owner, chat, cur, cost from answers
    union all
    select owner, false, cur, cost from pings
  ) a
  group by a.owner
)
select s.*, w.chat, case when w.earlier and s.owner <> '' then w.usd end as all_usd, t.title, t.done, (
    -- A chat's title here is its latest named session's, for one Even Keel keeps no record of.
    select coalesce(x.custom_title, x.ai_title, nullif(x.prompt, ''))
    from priced r
    join sessions x on x.session_id = r.session_id
    where w.chat and r.owner = s.owner and coalesce(x.custom_title, x.ai_title, nullif(x.prompt, '')) is not null
    order by r.at desc
    limit 1
  ) as session_title
from summed s
join whole w on w.owner = s.owner
left join tasks t on t.task = s.owner
order by s.usd desc, s.owner`

function spentRow(row: Row): SpentRow {
  const id = String(row.owner)
  const what = id === '' ? 'other' : row.chat === true ? 'chat' : 'task'
  return {
    what,
    id,
    title: what === 'chat' ? text(row.session_title) : text(row.title),
    project: null,
    done: typeof row.done === 'boolean' ? row.done : null,
    usd: number(row.usd),
    kinds: [number(row.w_write), number(row.w_read), number(row.w_output), number(row.w_input)],
    limit: maybe(row.limit_share),
    limit5h: maybe(row.five_share),
    sessions: number(row.sessions),
    all: maybe(row.all_usd),
  }
}

export function mapSpent(rows: Row[]): ProjectSpent {
  return {
    usd: rows.reduce((sum, row) => sum + number(row.usd), 0),
    tokens: rows.reduce((sum, row) => sum + number(row.tokens), 0),
    rows: rows.map(spentRow),
  }
}
