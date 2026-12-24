// The stored costs and limit shares (BTN-2150, step 29, `docs/tally/cost.md`, "The stored shares"). Triggers queue what
// changed (`stale_messages`, `stale_sessions`, `stale_shares`); a refresh takes the queue, recomputes the prices of the
// responses named through `message_costs_of`, then the shares of the intervals those responses and the queued moments
// fall in. A changed `model_prices` or moved task recomputes everything. Reads go on over the previous rows meanwhile.

export interface Queryable {
  query<R extends Record<string, unknown> = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: R[] }>
}

/** The writers of one database take turns: a collector run, a machine's post, the service's refresh of the shares. */
const LOCK = `select pg_advisory_xact_lock(hashtext('tally stored'))`

const MARK = 'stored_prices'

const MARKS = `select price_marks() as now, (select value from tally_meta where name = '${MARK}') as stored`

const SET_MARK = `insert into tally_meta (name, value) values ('${MARK}', $1) on conflict (name) do update set value = excluded.value`

// $1 — the responses to price, null for every one; $2 — their sessions; $3 — the responses whose shares go stale even
// when their price stays (a queued response may have moved in time). The rows of responses gone are deleted, the
// changed ones rewritten; each response written, gone or named in $3 marks the moments its shares lie at: where it is
// now, and the ends of the intervals its stored shares are in.
const PRICES = `
with fresh as materialized (
  select message_id, task, price_model, cost, price_source from message_costs_of($1::text[], $2::text[])
), gone as (
  delete from message_prices p
  where ($1::text[] is null or p.message_id = any($1::text[])) and not exists (select 1 from fresh f where f.message_id = p.message_id)
  returning p.message_id
), put as (
  insert into message_prices (message_id, task, price_model, cost, price_source)
  select message_id, task, price_model, cost, price_source from fresh
  on conflict (message_id) do update set
    task = excluded.task, price_model = excluded.price_model, cost = excluded.cost, price_source = excluded.price_source
  where (message_prices.task, message_prices.price_model, message_prices.cost, message_prices.price_source)
    is distinct from (excluded.task, excluded.price_model, excluded.cost, excluded.price_source)
  returning message_id
), changed as (
  select message_id from gone union select message_id from put union select unnest($3::text[])
), moments as (
  insert into stale_shares (account, span, at, onward)
  select m.account, null, m.at, false from messages m join changed c on c.message_id = m.message_id
  union
  select s.account, s.span, s.till, false from limit_shares_stored s join changed c on c.message_id = s.message_id
  returning 1
)
select (select count(*) from gone) + (select count(*) from put) as changed, (select count(*) from moments) as moments`

// Every interval of every account from the start: after a full repricing.
const EVERYWHERE = `
insert into stale_shares (account, span, at, onward)
select account, null, '-infinity', true from (
  select account from messages union select account from warm_pings union select account from limit_snapshots
) a`

const SESSION_MESSAGES = `select message_id from messages where session_id = any($1::text[])`

export interface PricesSynced {
  /** Every response repriced: the prices or a task move changed. */
  full: boolean
  /** Stored rows written or deleted. */
  changed: number
}

/**
 * The prices of the responses queued since the last sync, or of all of them when the prices changed. Inside a
 * transaction holding `LOCK`.
 */
async function pricesIn(db: Queryable): Promise<PricesSynced> {
  const marks = (await db.query<{ now: string; stored: string | null }>(MARKS)).rows[0]!
  if (marks.now !== marks.stored) {
    await db.query('delete from stale_messages')
    await db.query('delete from stale_sessions')
    const { rows } = await db.query<{ changed: string }>(PRICES, [null, null, []])
    await db.query(EVERYWHERE)
    await db.query(SET_MARK, [marks.now])
    return { full: true, changed: Number(rows[0]?.changed ?? 0) }
  }
  const messages = (await db.query<{ message_id: string }>('delete from stale_messages returning message_id')).rows.map((row) => row.message_id)
  const sessions = (await db.query<{ session_id: string }>('delete from stale_sessions returning session_id')).rows.map((row) => row.session_id)
  if (messages.length === 0 && sessions.length === 0) return { full: false, changed: 0 }
  // A session's task may follow from any of its responses: all of them are priced again, compared and kept if equal.
  const all = new Set(messages)
  if (sessions.length > 0) for (const row of (await db.query<{ message_id: string }>(SESSION_MESSAGES, [sessions])).rows) all.add(row.message_id)
  const { rows } = await db.query<{ changed: string }>(PRICES, [[...all], sessions, messages])
  return { full: false, changed: Number(rows[0]?.changed ?? 0) }
}

async function transaction<T>(db: Queryable, body: () => Promise<T>): Promise<T> {
  await db.query('begin')
  try {
    await db.query(LOCK)
    const result = await body()
    await db.query('commit')
    return result
  } catch (error) {
    await db.query('rollback').catch(() => {})
    throw error
  }
}

/** The stored prices brought up to date; cheap when only new rows came. */
export function syncPrices(db: Queryable): Promise<PricesSynced> {
  return transaction(db, () => pricesIn(db))
}

// The queued moments, taken off the queue: each under its own account and, when that spends another's limit, under the
// other's too. The time as Postgres writes it: `-infinity` has no Date.
const MOMENTS = `
with gone as (delete from stale_shares returning account, span, at, onward)
select account, span, at::text as at, onward from gone
union
select l.limit_account, g.span, g.at::text, g.onward from gone g join limit_accounts l on l.account = g.account`

// $1 — the accounts of the queued moments; $2 — the moments. The intervals they touch: the one holding a moment, or
// every one of the span from an `onward` moment on.
const KEYS = `
create temp table stored_keys on commit drop as
with q as (select * from jsonb_to_recordset($2::jsonb) as x(account text, span text, at timestamptz, onward boolean)),
iv as materialized (
  select account, span, since, till, delta from limit_intervals where account = any($1::text[])
)
select distinct i.account, i.span, i.since, i.till, i.delta
from iv i
join q on q.account = i.account and (q.span is null or q.span = i.span)
where (q.onward and i.till >= q.at) or (not q.onward and i.since < q.at and q.at <= i.till)`

// The accounts that spend each account's limit: itself, unless its own limit is another's (`limit_accounts`), and those
// linked to it. A table of its own for its statistics, as `stored_keys`.
const SPENDERS = `
create temp table stored_spenders on commit drop as
select k.account, k.account as spender from (select distinct account from stored_keys) k
where not exists (select 1 from limit_accounts l where l.account = k.account)
union
select l.limit_account, l.account from limit_accounts l where l.limit_account in (select account from stored_keys)`

// The stored rows of those intervals, and of every interval an `onward` moment reaches: a new or gone snapshot moves
// the ends of the intervals after it. Two joins, not one `exists … or exists`: the `or` checked every stored row (1.2 s
// on 313 thousand), each join walks `limit_shares_stored_interval`.
const DROP_KEYS = `
delete from limit_shares_stored s using stored_keys k
where k.account = s.account and k.span = s.span and k.till = s.till`

const DROP_ONWARD = `
delete from limit_shares_stored s
using jsonb_to_recordset($1::jsonb) as q(account text, span text, at timestamptz, onward boolean)
where q.onward and q.account = s.account and (q.span is null or q.span = s.span) and s.till >= q.at`

// limit_shares of those intervals: each one's increase shared by its responses and pings in proportion to their cost.
const PUT = `
with hit as (
  select k.account, k.span, k.since, k.till, k.delta, c.message_id, c.session_id, c.task, c.cost
  from stored_keys k
  join stored_spenders s on s.account = k.account
  join message_costs_stored c on c.account = s.spender and c.at > k.since and c.at <= k.till
  union all
  select k.account, k.span, k.since, k.till, k.delta, w.ping_id, w.session_id, w.task, w.cost
  from stored_keys k
  join stored_spenders s on s.account = k.account
  join warm_ping_costs w on w.account = s.spender and w.at > k.since and w.at <= k.till
)
insert into limit_shares_stored (account, span, since, till, message_id, session_id, task, share)
select account, span, since, till, message_id, session_id, task,
  delta * cost / nullif(sum(cost) over (partition by account, span, till), 0)
from hit`

interface Moment {
  account: string
  span: string | null
  at: string
  onward: boolean
}

export interface StoredRefresh {
  prices: PricesSynced
  /** Intervals whose shares were recomputed. */
  intervals: number
}

/** The prices, then the limit shares of the intervals that changed since the last refresh. */
export function refreshStored(db: Queryable): Promise<StoredRefresh> {
  return transaction(db, async () => {
    const prices = await pricesIn(db)
    const moments = (await db.query<{ account: string; span: string | null; at: string; onward: boolean }>(MOMENTS)).rows satisfies Moment[]
    if (moments.length === 0) return { prices, intervals: 0 }
    const accounts = [...new Set(moments.map((moment) => moment.account))]
    const json = JSON.stringify(moments)
    await db.query(KEYS, [accounts, json])
    const { rows } = await db.query<{ count: string }>('select count(*) as count from stored_keys')
    // A temp table has no statistics: without them the planner guesses hundreds of intervals and scans every response.
    await db.query('analyze stored_keys')
    await db.query(SPENDERS)
    await db.query('analyze stored_spenders')
    await db.query(DROP_KEYS)
    if (moments.some((moment) => moment.onward)) await db.query(DROP_ONWARD, [json])
    await db.query(PUT)
    await db.query('drop table stored_keys, stored_spenders')
    return { prices, intervals: Number(rows[0]?.count ?? 0) }
  })
}

/** The words of a price sync for a log line. */
export function pricesWords(prices: PricesSynced): string {
  return prices.full ? `all prices again (${prices.changed} rows)` : `${prices.changed} prices`
}

/** The words of a refresh for a log line. */
export function refreshWords(refresh: StoredRefresh, seconds: number): string {
  return `${pricesWords(refresh.prices)}, limit shares of ${refresh.intervals} intervals in ${seconds.toFixed(1)} s`
}
