import pg from 'pg'
import type { AccountSpend, AccountTokens, PeriodQuery, ProjectFolder, ReaderSettings, StatsAnswer, StatsFilter, StatsHistory, StatsPeriod, StatsTaskDetail, TrackedFolder } from './model.js'
import { BASE, attributed, excludingProjects, familyOf, onMachine } from './base-sql.js'
import { ATTRIBUTION_MARK, Attribution, attributionKey, type AttributionInputs } from './attribution.js'
import { mapCalibration, type Calibration } from './calibration.js'
import { SharesRefresh, type SharesRefreshOptions } from './shares-refresh.js'
import { checkpointThreshold, type CheckpointMeasure, type CheckpointThreshold } from './checkpoint.js'
import { folderGroups, placeKey, repoTail } from './model.js'
import { iso, mapHistory, mapPeriod, mapTask, maybe, number, text, type Row } from './reader-maps.js'
import type { ArchivedRow } from '../logbook/archive.js'
import { readCompare, readRuleDiff, readRules, type RulesDb } from './rules-reader.js'
import { readSteps, readTasksActive, readTaskSteps } from './steps-reader.js'
import { readFileReads, readLeaks, type FileReads } from './leaks-reader.js'
import type { LeakChoice, LeakNorms, LeaksQuery, StatsLeaks } from './leaks.js'
import { builtTallyVersion, TALLY_SCHEMA_VERSION, tallyVersion } from './tally-schema.js'
import type { StatsSteps } from './steps.js'
import { readUsual, usualOf } from './usual-reader.js'
export { mapHistory, mapPeriod, mapTask, type PeriodRows } from './reader-maps.js'
import type { StatsConfig } from '../state.js'
import type { CompareQuery, CompareSettings, RuleDiffFile, RulesQuery, StatsCompare, StatsRules } from './rules.js'

const CACHE_MS = 60_000
/** How long the stored attribution's mark is trusted before it is read again (BTN-2039). */
const MARK_MS = 10_000
/** How long the hook's checkpoint waits for Tally before it answers with the last measures read (BTN-1634). */
export const CHECKPOINT_WAIT_MS = 300
/** An error is kept only this long: a queue that overflowed once must not show the page a refusal for a minute. */
const ERROR_CACHE_MS = 5_000
const TOP_STUCK = 20
/** The time to open one connection to Tally. */
export const CONNECT_MS = 5_000
const STATEMENT_MS = 20_000
/** The time a query waits for a free client of the pool: a burst of `period` queues behind slow statements. */
const QUEUE_MS = 30_000
const POOL_SIZE = 8

/**
 * The reader's pool. `pg-pool` applies its `connectionTimeoutMillis` both to opening a connection and to waiting in its
 * queue, so the pool gets the queue wait and each client its own connect timeout. The local Tally's socket server runs
 * the queries of all its connections one by one, so a bigger pool only moves the wait from this queue to that one.
 */
export function readerPool(settings: ReaderSettings, Base: typeof pg.Client = pg.Client): pg.Pool {
  class Client extends Base {
    constructor(config: pg.ClientConfig) {
      super({ ...config, password: config.password, connectionTimeoutMillis: CONNECT_MS })
    }
  }
  // @types/pg types the option as a constructor without arguments, while pg-pool passes it the pool's options.
  return new pg.Pool({ ...settings, Client: Client as unknown as new () => pg.ClientBase, max: POOL_SIZE, connectionTimeoutMillis: QUEUE_MS, statement_timeout: STATEMENT_MS, idleTimeoutMillis: 60_000 })
}

const HISTORY = `${BASE}, local as (
  select b.*, (b.at at time zone $3::text)::date as day from base b
), firsts as (
  select day, project, count(*) as sessions
  from (select distinct on (session_id, project) session_id, project, day from local order by session_id, project, at) f
  group by day, project
)
select to_char(l.day, 'YYYY-MM-DD') as day, l.project, coalesce(sum(l.cost), 0) as cost, sum(sv.share) as limit_share,
  coalesce(max(f.sessions), 0) as sessions
from local l
left join seven sv on sv.message_id = l.message_id
left join firsts f on f.day = l.day and f.project = l.project
group by l.day, l.project
order by l.day, l.project`

const ACCOUNTS = `select distinct account from messages order by account`

// $1 time zone, $2…$3 local days, inclusive: the machines that answered in them, the hub's own as ''.
const MACHINES = `select distinct coalesce(machine, '') as machine from messages
where at >= ($2::date::timestamp at time zone $1::text) and at < (($3::date + 1)::timestamp at time zone $1::text)`

// $1 time zone: the spend since local midnight and over the last 30 days, per account folder key; a session's real
// spend on its key where Even Keel read one (BTN-860), the estimate by price otherwise.
const SPEND = `
select account,
  coalesce(sum(paid) filter (where at >= (now() at time zone $1::text)::date::timestamp at time zone $1::text), 0) as day,
  coalesce(sum(paid), 0) as month
from message_paid_stored
where at >= now() - interval '30 days'
group by account`

// $1 time zone: the tokens since local midnight and over the last 30 days, per account folder key.
const TOKENS = `
select account,
  coalesce(sum(input + cache_write_5m + cache_write_1h + cache_read + output)
    filter (where at >= (now() at time zone $1::text)::date::timestamp at time zone $1::text), 0) as day,
  coalesce(sum(input + cache_write_5m + cache_write_1h + cache_read + output), 0) as month
from messages
where at >= now() - interval '30 days'
group by account`

// $1 time zone, $2 account or null.
const COVERAGE = `
select to_char(min(observed_at) at time zone $1::text, 'YYYY-MM-DD') as from_day,
  to_char(max(observed_at) at time zone $1::text, 'YYYY-MM-DD') as to_day
from limit_snapshots
where span = '7d' and ($2::text is null or account = $2::text)`

// $1 time zone, $2 account or null, $3 first and $4 last local day of the period.
const WINDOWS = `
select account, resets_at, peak, resets_at > now() as open
from limit_windows
where span = '7d' and ($2::text is null or account = $2::text)
  and starts_at < ($4::date + 1)::timestamp at time zone $1::text
  and resets_at > ($3::date)::timestamp at time zone $1::text
order by account, resets_at`

// Summed per raw folder first: normalizing every message's folder cost ~1.3 s (BTN-2038).
const FOLDERS = `
select machine, lower(regexp_replace(replace(project_dir, '\\', '/'), '^[a-zA-Z]:', '')) as dir, min(project_dir) as raw,
  coalesce(sum(cost), 0) as cost
from (
  select coalesce(s.machine, '') as machine, c.project_dir, sum(c.cost) as cost
  from message_costs_stored c
  left join sessions s on s.session_id = c.session_id
  where c.project_dir is not null
  group by 1, 2
) f
group by 1, 2`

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
function agentRequests(from: string, row: string, keep: string): string {
  const agent = `partition by ${row}.session_id, ${row}.agent_id`
  return `select ${keep}, ${row}.cost, m.cache_read, m.cache_write_5m + m.cache_write_1h as written,
    ${row}.at - lag(${row}.at) over (${agent} order by ${row}.at, ${row}.message_id) as pause,
    bool_or(m.cache_write_1h > 0) over (${agent}) as hour
  from ${from}`
}

/** A cold agent: keep-warm warms only the session's cache, and after its lifetime the agent wrote more than it read. */
const AGENT_MISS = `pause > case when hour then interval '1 hour' else interval '5 minutes' end and written > cache_read`

const TOTALS = `${PERIOD}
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

const MODELS = `${PERIOD}
select coalesce(${familyOf('r.model')}, 'other') as key, coalesce(sum(r.cost), 0) as cost
from ranged r
where r.cur
group by 1
order by cost desc`

const ENTRYPOINTS = `${PERIOD}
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

const TASKS = `${PERIOD}, cur as (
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
const CHATS = `${PERIOD}, paid as (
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

const WEEKS = `${PICKED}
select to_char(date_trunc('week', p.to_at at time zone $3::text), 'YYYY-MM-DD') as week, p.reason, count(*) as spans
from picked p
group by 1, 2
order by 1, 2`

const STUCK = `${PICKED}
select p.id, p.task, p.project, p.session_id, p.from_at, p.to_at, p.kinds, p.reason, p.note
from picked p
order by p.to_at desc
limit ${TOP_STUCK}`

const TASK_SESSIONS = `
select c.session_id, coalesce(s.custom_title, s.ai_title) as title, s.launch_reason, mode() within group (order by c.model) as model,
  min(c.at) as first_at, max(c.at) as last_at, coalesce(sum(c.paid), 0) + coalesce(max(w.cost), 0) as cost,
  case when max(k.session_id) is not null then coalesce(sum(c.cost), 0) + coalesce(max(w.cost), 0) end as price_estimate,
  max(w.cost) as warm_cost, coalesce(max(w.pings), 0) as warm_pings,
  max(am.cost) as agent_miss_cost, coalesce(max(am.misses), 0) as agent_misses,
  mode() within group (order by c.account) as account
from message_paid_stored c
left join sessions s on s.session_id = c.session_id
left join key_spends k on k.session_id = c.session_id and not k.shared
-- The session's keep-warm pings (BTN-1413), of all time as its responses are.
left join (
  select session_id, count(*) as pings, sum(cost) as cost from warm_ping_costs where task = $1::text group by session_id
) w on w.session_id = c.session_id
left join (
  select session_id, count(*) as misses, sum(cost) as cost
  from (${agentRequests(`message_costs_stored m where m.task = $1::text and m.agent_id is not null`, 'm', 'm.session_id')}) a
  where ${AGENT_MISS}
  group by session_id
) am on am.session_id = c.session_id
where c.task = $1::text
group by c.session_id, s.custom_title, s.ai_title, s.launch_reason
order by first_at`

const TASK_SPANS = `
select sp.id, sp.task, null as project, sp.session_id, sp.from_at, sp.to_at, sp.kinds, sp.reason, sp.note
from stuck_spans sp
where sp.session_id in (select session_id from message_costs_stored where task = $1::text)
order by sp.from_at`

const TASK_COMPACTIONS = `
select k.session_id, k.at, k.trigger, k.pre_tokens, k.post_tokens
from compactions k
where k.agent_id is null and k.session_id in (select session_id from message_costs_stored where task = $1::text)
order by k.at`

const CALIBRATION = `
select task, title, component, estimate_h, active_min
from task_estimates
where key = $1::text and done and active_min is not null
order by last_at desc`

const TASK_COMPONENT = `select component from tasks where task = $1::text`

const ARCHIVED = `select l.at, r.raw from lines l join line_raws r on r.uuid = l.uuid where l.session_id = $1::text order by l.at`

// $1 project keys. Requests are those of the main thread, numbered within the session; a successor is a
// session started from a checkpoint note. The note is whatever a session spent from writing it to its end,
// the recovery is what a successor spent before its first edit. A note is a write of the note file or a call of the
// tasks server's handoff_write under any agent name of it (BTN-1240), as `isKept` in src/sessions/note.ts, or a text
// that is a note (BTN-2124): `note` of its block in `session_activity`, set by the collector through `messageNoteOf`, or,
// in a row kept before it did (BTN-2180), the head at the start of the text, which is flattened to one line there.
const CHECKPOINT = `
with own as (
  select s.session_id, coalesce(s.launch_reason = 'checkpoint', false) as handed, split_part(st.task, '-', 1) as key
  from sessions s
  join session_tasks st on st.session_id = s.session_id
  where split_part(st.task, '-', 1) = any($1::text[])
), reqs as (
  select c.session_id, c.message_id, c.cost, c.price_model,
    c.input + c.cache_write_5m + c.cache_write_1h + c.cache_read as ctx,
    row_number() over (partition by c.session_id order by c.at, c.message_id) as n
  from message_costs_stored c
  join own o on o.session_id = c.session_id
  where c.agent_id is null and c.entrypoint is distinct from 'tally-classify'
), marks as (
  select r.session_id,
    min(r.n) filter (where not t.kept and t.brief not like '%.temp/handoff%.md') as edit_n,
    min(r.n) filter (where t.kept or t.brief like '%.temp/handoff%.md') as note_n
  from (
    select message_id, name, brief, name ~'(^|[_.])handoff_write$' as kept from tool_calls
  ) t
  join reqs r on r.message_id = t.message_id
  where t.kept or t.name in ('Edit', 'Write', 'MultiEdit', 'NotebookEdit')
  group by r.session_id
), said as (
  select r.session_id, min(r.n) as note_n
  from session_activity a
  join reqs r on r.session_id = a.session_id and r.message_id = a.event->'message'->>'id'
  where a.event->>'type' = 'assistant' and jsonb_typeof(a.event->'message'->'content') = 'array'
    and exists (
      select 1 from jsonb_array_elements(a.event->'message'->'content') b
      where b->>'type' = 'text'
        and (b->>'note' = 'true' or b->>'text' ~* '^(status:.*?)?(#{1,6} ?|[*_]{1,3})Handoff note([^a-z]|$)')
    )
  group by r.session_id
), per as (
  select o.session_id, o.key, o.handed,
    max(r.ctx) as peak,
    max(r.ctx) filter (where r.n = 15) as ctx15,
    sum(r.cost) filter (where r.n < m.edit_n) as recovery,
    sum(r.cost) filter (where r.n >= least(m.note_n, s.note_n)) as note,
    (array_agg(r.price_model order by r.n))[1] as price_model
  from own o
  join reqs r on r.session_id = o.session_id
  left join marks m on m.session_id = o.session_id
  left join said s on s.session_id = o.session_id
  group by o.session_id, o.key, o.handed
), total as (
  select key,
    count(*) filter (where handed) as handoffs,
    count(*) filter (where peak > 150000) as sessions,
    percentile_cont(0.5) within group (order by ctx15) filter (where handed) as base,
    percentile_cont(0.5) within group (order by recovery) filter (where handed) as recovery,
    percentile_cont(0.5) within group (order by note) as note,
    mode() within group (order by price_model) filter (where handed) as price_model
  from per
  group by key
)
-- The row the model was priced by. One key may be in two sources, the order is Tally's price_rank (BTN-2228); inline,
-- so a database before step 36 reads too.
select t.key, t.handoffs, t.sessions, t.base, t.recovery, t.note, (
  select p.cache_read from model_prices p
  where p.model = t.price_model
  order by case p.source when 'config' then 1 when 'fixed' then 2 when 'catalogue' then 3 else 4 end limit 1
) as cache_read
from total t`

interface Folders {
  dirs: string[]
  labels: string[]
}

export function rulesKey(query: RulesQuery, settings: CompareSettings): string {
  return `rules|${JSON.stringify(query)}|${settings.minSessions}`
}

export class StatsReader {
  // A string is why the stats are off (`TALLY_DISABLED`, `TALLY_UNCHOSEN` or the missing variables); the local database
  // comes as a promise that settles once it is open.
  private pool!: Promise<pg.Pool | string>
  private readonly cache = new Map<string, { until: number; answer: StatsAnswer<unknown> }>()
  /** Reads in flight by key: the badge and the page asking the same `period` share one burst of queries. */
  private readonly flying = new Map<string, Promise<StatsAnswer<unknown>>>()
  private folders: { at: number; key: string; groups: Promise<Folders> } | null = null
  private readonly attribution: Attribution | null
  private readonly shares: SharesRefresh | null
  /** The stored attribution's mark as last read; `null` value — none stored. */
  private mark: { at: number; value: Promise<string | null> } | null = null
  /** The checkpoint measures of the last read that came, for the hook while the next one is slow. */
  private lastCheckpoint: Record<string, CheckpointMeasure> | undefined

  constructor(
    settings: ReaderSettings | string | Promise<ReaderSettings>,
    private readonly projects: () => Record<string, string>,
    private readonly statsConfig: () => StatsConfig,
    /** The project's pinned checkpoint threshold, its own over the shared one; `null` — calibrated. */
    private readonly pinnedOf: (project: string) => number | null = () => statsConfig().checkpointTokens,
    private readonly testProjects: () => string[] = () => [],
    /** The schema version of the build on disk: a database newer than this service but not than it asks for a restart. */
    private readonly built: () => number = builtTallyVersion,
    /** The hub's own machine: its rows carry no machine (BTN-1280). Asked only for a filter by machine. */
    private readonly ownMachine: () => string = () => '',
    /**
     * The Leaks page's project by its id: its key, the norms it ends up with and its choices of postponed and kept
     * items (BTN-2032); `null` — no such project.
     */
    private readonly leakTarget: (project: string) => { key: string; norms: LeakNorms; choices?: LeakChoice[] } | null = () => null,
    /**
     * Who refreshes the stored attribution (BTN-2039) and limit shares (BTN-2150): the hub's writer; absent — this
     * reader only reads them.
     */
    writer?: Pick<SharesRefreshOptions, 'writer' | 'log' | 'accounts'>,
    /** The projects' folders on the machines elsewhere, those off the link too (EKR-260). */
    private readonly elsewhere: () => ProjectFolder[] = () => [],
  ) {
    this.attribution = writer === undefined ? null : new Attribution({
      ...writer,
      inputs: async () => {
        const pool = await this.pool
        return typeof pool === 'string' ? null : this.attributionInputs(pool)
      },
      done: (key) => (this.mark = { at: Date.now(), value: Promise.resolve(key) }),
    })
    this.shares = writer === undefined ? null : new SharesRefresh(writer)
    this.setReader(settings)
  }

  /** Rows came (a machine's post): the stored attribution is refreshed. */
  attributeSoon(): void {
    this.attribution?.soon()
  }

  /** Rows came (a run or a machine's post): the stored limit shares are refreshed, one refresh per pause (BTN-2150). */
  sharesSoon(): void {
    this.shares?.soon()
  }

  /** A collector run ended: new folders may make new groups, which the refresh takes, and the reads after it with it. */
  attributeAfterRun(): void {
    this.folders = null
    this.attributeSoon()
  }

  /** Resolves once the refreshes asked for so far are over (tests). */
  attributed(): Promise<void> {
    return this.attribution?.settled() ?? Promise.resolve()
  }

  /** The database moved (`TALLY_*` or the mode changed): the old pool ends, the answers read from it go. */
  setReader(settings: ReaderSettings | string | Promise<ReaderSettings>): void {
    const before = this.pool
    this.pool = Promise.resolve(settings).then((each) => {
      if (typeof each === 'string') return each
      const pool = readerPool(each)
      pool.on('error', () => {})
      return pool
    })
    this.pool.catch(() => {})
    this.cache.clear()
    this.flying.clear()
    this.folders = null
    this.mark = null
    this.lastCheckpoint = undefined
    void before?.then((pool) => (typeof pool === 'string' ? undefined : pool.end())).catch(() => {})
  }

  private get keys(): string[] {
    return Object.keys(this.projects())
  }

  /** The projects' folders on every machine, the hub's own first. */
  private get tracked(): Required<TrackedFolder>[] {
    return [
      ...Object.entries(this.projects()).map(([key, folder]) => ({ key, machine: '', dir: repoTail(folder) })),
      ...this.elsewhere().map(({ key, machine, folder }) => ({ key, machine, dir: repoTail(folder) })),
    ]
  }

  history(filter: StatsFilter): Promise<StatsAnswer<StatsHistory>> {
    return this.cached(`history|${JSON.stringify(filter)}`, async (pool) => {
      const [rows, accounts, limits] = await Promise.all([
        this.query(pool, HISTORY, filter),
        pool.query<Row>(ACCOUNTS).then((result) => result.rows),
        pool.query<Row>(COVERAGE, [filter.tz, filter.account]).then((result) => result.rows),
      ])
      return mapHistory(rows, accounts, limits, this.keys.filter(key => filter.includeTests || !this.testProjects().includes(key)), new Date())
    })
  }

  period(query: PeriodQuery): Promise<StatsAnswer<StatsPeriod>> {
    const key = `period|${JSON.stringify(query)}`
    return this.cached(key, async (pool) => {
      const extra = [query.from, query.to, query.projects]
      const plain = (sql: string, params: unknown[]) => pool.query<Row>(sql, params).then((result) => result.rows)
      const [[totals, models, entrypoints, tasks, chats, weeks, stuck], coverage, windows, machines] = await Promise.all([
        Promise.all([TOTALS, MODELS, ENTRYPOINTS, TASKS, CHATS, WEEKS, STUCK].map((sql) => this.query(pool, sql, query, extra))),
        plain(COVERAGE, [query.tz, query.account]),
        plain(WINDOWS, [query.tz, query.account, query.from, query.to]),
        this.machinesIn(pool, query),
      ])
      const rows = { totals: totals!, coverage, windows, models: models!, entrypoints: entrypoints!, tasks: tasks!, chats: chats!, weeks: weeks!, stuck: stuck! }
      return { ...mapPeriod(query, rows, new Date()), machines }
    })
  }

  task(task: string): Promise<StatsAnswer<StatsTaskDetail>> {
    return this.cached(`task|${task}`, async (pool) => {
      const [[sessions, spans, compactions], steps] = await Promise.all([
        Promise.all([TASK_SESSIONS, TASK_SPANS, TASK_COMPACTIONS].map((sql) => pool.query<Row>(sql, [task]).then((result) => result.rows))),
        readTaskSteps(this.db(pool), task),
      ])
      return mapTask(task, sessions!, spans!, steps, compactions)
    })
  }

  /** The agent's active seconds by task; a task Tally has no session of is left out. */
  activeTimes(tasks: string[]): Promise<StatsAnswer<Record<string, number>>> {
    return this.cached(`active|${tasks.join(',')}`, (pool) => readTasksActive(this.db(pool), tasks))
  }

  /** Any project key Tally has seen, not only the tracked ones: the huly plugin runs in projects outside the chain. */
  calibration(project: string, task: string | null): Promise<StatsAnswer<Calibration>> {
    return this.cached(`calibration|${project}|${task ?? ''}`, async (pool) => {
      const [rows, owner] = await Promise.all([
        pool.query<Row>(CALIBRATION, [project]).then((result) => result.rows),
        task === null ? [] : pool.query<Row>(TASK_COMPONENT, [task]).then((result) => result.rows),
      ])
      const closed = rows.map((row) => ({
        task: String(row.task),
        title: text(row.title),
        component: text(row.component),
        estimateH: maybe(row.estimate_h),
        activeMin: number(row.active_min),
      }))
      return mapCalibration(project, text(owner[0]?.component), closed, this.statsConfig().compare.minTasks)
    })
  }

  /** The checkpoint threshold of every tracked project, for the page. */
  async checkpoints(): Promise<StatsAnswer<CheckpointThreshold[]>> {
    const answer = await this.checkpointMeasures()
    if (answer.state !== 'ok') return answer
    return { state: 'ok', data: this.keys.map((key) => checkpointThreshold(key, answer.data[key] ?? null, this.pinnedOf(key))) }
  }

  /**
   * For the hook, so it never fails: without statistics the project runs on the default or the pinned number. `project`
   * is its key, as Tally knows it; `pinned` — the session's own project's, where projects share the key. A read slower
   * than `CHECKPOINT_WAIT_MS` (the cache expired, Tally far away) is not waited for: the hook gives up on Even Keel in
   * 2 s, a machine's over the link sooner (BTN-1634), so the answer is the last measures read, and the read goes on into
   * the cache.
   */
  async checkpoint(project: string, pinned: number | null = this.pinnedOf(project)): Promise<CheckpointThreshold> {
    const pool = this.pool
    const reading = this.checkpointMeasures().then((answer) => {
      if (answer.state === 'ok' && this.pool === pool) this.lastCheckpoint = answer.data
      return answer
    })
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<undefined>((resolve) => (timer = setTimeout(() => resolve(undefined), CHECKPOINT_WAIT_MS)))
    const answer = await Promise.race([reading, late]).finally(() => clearTimeout(timer))
    const data = answer === undefined ? this.lastCheckpoint : answer.state === 'ok' ? answer.data : undefined
    return checkpointThreshold(project, data?.[project] ?? null, pinned)
  }

  private checkpointMeasures(): Promise<StatsAnswer<Record<string, CheckpointMeasure>>> {
    return this.cached('checkpoint', async (pool) => {
      const { rows } = await pool.query<Row>(CHECKPOINT, [this.keys])
      return Object.fromEntries(
        rows.map((row): [string, CheckpointMeasure] => [
          String(row.key),
          {
            handoffs: number(row.handoffs),
            sessions: number(row.sessions),
            base: maybe(row.base),
            note: maybe(row.note),
            recovery: maybe(row.recovery),
            cacheRead: maybe(row.cache_read),
          },
        ]),
      )
    })
  }

  /** The spend in dollars of today and of 30 days by account folder key, for the accounts panel; an API account pays it from its key. */
  spend(tz: string): Promise<StatsAnswer<Record<string, AccountSpend>>> {
    return this.cached(`spend|${tz}`, async (pool) => {
      const { rows } = await pool.query<Row>(SPEND, [tz])
      return Object.fromEntries(rows.map((row) => [String(row.account), { day: number(row.day), month: number(row.month) }]))
    })
  }

  /** The tokens by account folder key of today and of 30 days, for the accounts whose limit nothing tells (BTN-342). */
  tokens(tz: string): Promise<StatsAnswer<Record<string, AccountTokens>>> {
    return this.cached(`tokens|${tz}`, async (pool) => {
      const { rows } = await pool.query<Row>(TOKENS, [tz])
      return Object.fromEntries(rows.map((row) => [String(row.account), { day: number(row.day), month: number(row.month) }]))
    })
  }

  steps(query: PeriodQuery): Promise<StatsAnswer<StatsSteps>> {
    const key = `steps|${JSON.stringify(query)}`
    return this.cached(key, (pool) => readSteps(this.db(pool), query))
  }

  /**
   * The usual seconds of each of `commands` in project `project` (its key), the session's own runs left out (BTN-1303).
   * One read a session serves every command its feed shows, so a new command asks the cache, not Tally.
   */
  async usual(project: string, sessionId: string, commands: string[]): Promise<StatsAnswer<Record<string, number>>> {
    const answer = await this.cached(`usual|${project}|${sessionId}`, (pool) => readUsual(this.db(pool), project, sessionId))
    return answer.state === 'ok' ? { state: 'ok', data: usualOf(answer.data, commands) } : answer
  }

  /** The norms are part of the key: a norm changed on the page reads again at once. */
  leaks(query: LeaksQuery): Promise<StatsAnswer<StatsLeaks>> {
    const target = this.leakTarget(query.project)
    return this.cached(`leaks|${JSON.stringify(query)}|${JSON.stringify(target)}`, async (pool) => {
      if (target === null) throw new Error(`no project ${query.project}`)
      const [leaks, machines] = await Promise.all([
        readLeaks(this.db(pool), query, target.key, target.norms, this.ownMachine(), target.choices),
        this.machinesIn(pool, query),
      ])
      return { ...leaks, machines }
    })
  }

  /** The machines with sessions in a period of local days (BTN-2047): the stats filters list a revoked one only then. */
  private async machinesIn(pool: pg.Pool, period: { tz: string; from: string; to: string }): Promise<string[]> {
    const { rows } = await pool.query<Row>(MACHINES, [period.tz, period.from, period.to])
    return rows.map((row) => (row.machine === '' ? this.ownMachine() : String(row.machine))).filter((id) => id !== '').sort()
  }

  /** The period's reads of the big files the machines named (BTN-2031). */
  fileReads(query: LeaksQuery, paths: string[]): Promise<StatsAnswer<FileReads[]>> {
    const target = this.leakTarget(query.project)
    return this.cached(`fileReads|${JSON.stringify(query)}|${target?.key}|${paths.join('\n')}`, (pool) => {
      if (target === null) throw new Error(`no project ${query.project}`)
      return readFileReads(this.db(pool), query, target.key, paths)
    })
  }

  rules(query: RulesQuery): Promise<StatsAnswer<StatsRules>> {
    const settings = this.statsConfig().compare
    return this.cached(rulesKey(query, settings), (pool) => readRules(this.db(pool), query, settings, query.includeTests ? [] : this.testProjects()))
  }

  ruleDiff(ids: string[]): Promise<StatsAnswer<RuleDiffFile[]>> {
    return this.cached(`diff|${ids.join(',')}`, (pool) => readRuleDiff(this.db(pool), ids))
  }

  /** The session's records Tally keeps, for the logbook while their machine is off the link (BTN-1782); unordered within a time. */
  archived(sessionId: string): Promise<StatsAnswer<ArchivedRow[]>> {
    return this.cached(`archived|${sessionId}`, async (pool) => {
      const { rows } = await pool.query<Row>(ARCHIVED, [sessionId])
      return rows.map((row) => ({ at: row.at === null ? null : iso(row.at), raw: row.raw as Record<string, unknown> }))
    })
  }

  compare(query: CompareQuery): Promise<StatsAnswer<StatsCompare>> {
    const settings = this.statsConfig().compare
    const key = `compare|${JSON.stringify(query)}|${JSON.stringify(settings)}`
    return this.cached(key, (pool) => readCompare(this.db(pool), query, settings))
  }

  private db(pool: pg.Pool): RulesDb {
    return {
      base: (sql, filter, extra) => this.query(pool, sql, filter, extra),
      plain: (sql, params) => pool.query<Row>(sql, params).then((result) => result.rows),
      places: async () => {
        const { keys, dirs, folders, labels } = await this.attributionInputs(pool)
        return {
          tracked: keys.map((key, index) => ({ key, dir: dirs[index]! })),
          folders: folders.map((dir, index) => ({ dir, label: labels[index]! })),
        }
      },
    }
  }

  private async query(pool: pg.Pool, sql: string, filter: StatsFilter, extra: unknown[] = []): Promise<Row[]> {
    const inputs = await this.attributionInputs(pool)
    const params = [inputs.keys, inputs.dirs, filter.tz, filter.scope, filter.account, inputs.folders, inputs.labels, ...extra]
    const machine = filter.machine === undefined ? null : filter.machine === this.ownMachine() ? '' : filter.machine
    const based = (await this.storedFits(pool, inputs)) ? attributed(sql) : sql
    const bound = onMachine(excludingProjects(based, params.length + 1), params.length + 2)
    const result = await pool.query<Row>(bound, [...params, filter.includeTests ? [] : this.testProjects(), machine])
    return result.rows
  }

  private async attributionInputs(pool: pg.Pool): Promise<AttributionInputs> {
    const tracked = this.tracked
    const { dirs, labels } = await this.groups(pool, tracked)
    return { keys: tracked.map(({ key }) => key), dirs: tracked.map(({ machine, dir }) => placeKey(machine, dir)), folders: dirs, labels }
  }

  /**
   * Whether the stored attribution was made by these inputs (BTN-2039). Not — the reads compute the project themselves
   * and the writer, when this reader has one, is asked to refresh it: the config or the folder groups changed.
   */
  private async storedFits(pool: pg.Pool, inputs: AttributionInputs): Promise<boolean> {
    if (this.mark === null || Date.now() - this.mark.at >= MARK_MS) {
      const value = pool
        .query<{ value: string }>('select value from tally_meta where name = $1', [ATTRIBUTION_MARK])
        .then((result) => result.rows[0]?.value ?? null, () => null)
      this.mark = { at: Date.now(), value }
      void value.then((stored) => {
        if (stored !== attributionKey(inputs)) this.attribution?.unlessRunning()
      })
    }
    return (await this.mark.value) === attributionKey(inputs)
  }

  private groups(pool: pg.Pool, tracked: TrackedFolder[]): Promise<Folders> {
    const { moves, otherBelow } = this.statsConfig()
    const key = JSON.stringify([tracked, moves, otherBelow])
    if (this.folders !== null && this.folders.key === key && Date.now() - this.folders.at < CACHE_MS) return this.folders.groups
    const groups = pool.query<{ machine: string; dir: string; raw: string; cost: string | number }>(FOLDERS).then((result) => {
      const folders = result.rows.map((row) => ({ machine: row.machine, dir: row.dir, raw: row.raw, cost: Number(row.cost) }))
      const found = folderGroups(folders, tracked, moves, otherBelow)
      return { dirs: [...found.keys()], labels: [...found.values()] }
    })
    this.folders = { at: Date.now(), key, groups }
    groups.catch(() => (this.folders = null))
    return groups
  }

  private cached<T>(key: string, read: (pool: pg.Pool) => Promise<T>): Promise<StatsAnswer<T>> {
    key = `${JSON.stringify([this.projects(), this.elsewhere(), this.statsConfig(), this.testProjects()])}|${key}`
    const now = Date.now()
    for (const [each, entry] of this.cache) if (now >= entry.until) this.cache.delete(each)
    const hit = this.cache.get(key)
    if (hit !== undefined) return Promise.resolve(hit.answer as StatsAnswer<T>)
    const flying = this.flying.get(key)
    if (flying !== undefined) return flying as Promise<StatsAnswer<T>>
    const answer = this.answer(read)
    this.flying.set(key, answer)
    void answer.then((done) => {
      // A reader moved meanwhile (`setReader`) dropped this read: its answer is of the old database.
      if (this.flying.get(key) !== answer) return
      this.flying.delete(key)
      if (done.state !== 'off') this.cache.set(key, { until: Date.now() + (done.state === 'error' ? ERROR_CACHE_MS : CACHE_MS), answer: done })
    })
    return answer
  }

  private async answer<T>(read: (pool: pg.Pool) => Promise<T>): Promise<StatsAnswer<T>> {
    try {
      const pool = await this.pool
      if (typeof pool === 'string') return { state: 'off', reason: pool }
      const version = await tallyVersion(pool)
      if (version > TALLY_SCHEMA_VERSION) return { state: 'newer', version, known: TALLY_SCHEMA_VERSION, restart: version <= this.built() }
      return { state: 'ok', data: await read(pool) }
    } catch (error) {
      return { state: 'error', error: error instanceof Error ? error.message : String(error) }
    }
  }
}
