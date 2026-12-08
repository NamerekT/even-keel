import { BASE, familyOf } from './base-sql.js'
import {
  CHARS_PER_TOKEN,
  type BigModelLeak,
  type HeavyLeak,
  type HookLeak,
  type LeakNorms,
  type LeaksQuery,
  type LoopsLeak,
  type OverEstimateLeak,
  type RampLeak,
  type RereadLeak,
  type StartLeak,
  type StatsLeaks,
} from './leaks.js'
import type { StatsFilter } from './model.js'

type Row = Record<string, unknown>

export interface LeaksDb {
  base(sql: string, filter: StatsFilter, extra: unknown[]): Promise<Row[]>
}

const TOP_ROWS = 5
const EDITS = `('Edit', 'Write', 'MultiEdit', 'NotebookEdit')`
/** The top model of each provider: Claude's Fable and Opus, OpenAI's Sol. */
const TOP_FAMILIES = `('fable', 'opus', 'sol')`
const HIGH_EFFORTS = `('high', 'xhigh', 'max')`

// $8 first day, $9 last day, both local and inclusive; $10 the project's key; $11 the finding's norm, where it has one.
// `own` is every message of the project but its chats, `scoped` — those of the period.
const SCOPED = `${BASE}, bounds as (
  select ($8::date)::timestamp at time zone $3::text as lo,
    ($9::date + 1)::timestamp at time zone $3::text as hi
), own as (
  select b.* from base b
  where b.project = $10::text and not exists (select 1 from chat_sessions cs where cs.session_id = b.session_id)
), scoped as (
  select o.* from own o cross join bounds where o.at >= bounds.lo and o.at < bounds.hi
)`

const ctx = (alias: string) => `(${alias}.input + ${alias}.cache_write_5m + ${alias}.cache_write_1h + ${alias}.cache_read)`

// A session counts in the period its first request falls in.
const START = `${SCOPED}, firsts as (
  select distinct on (o.session_id) o.session_id, o.at, ${ctx('m')} as ctx
  from own o join messages m on m.message_id = o.message_id
  where o.agent_id = ''
  order by o.session_id, o.at, o.message_id
)
select count(*) as sessions, percentile_cont(0.5) within group (order by f.ctx) as median
from firsts f cross join bounds
where f.at >= bounds.lo and f.at < bounds.hi`

// A stretch is one agent of one session between its compactions; an edit of the file between two reads makes the
// second one new. The compactions are read once: per read the view would be built again.
const REREAD = `${SCOPED}, reads as (
  select tc.tool_use_id, tc.session_id, b.agent_id, tc.at, tc.input_hash, substr(tc.brief, 6) as path
  from tool_calls tc join scoped b on b.message_id = tc.message_id
  where tc.name = 'Read'
), cuts as materialized (
  select c.session_id, coalesce(c.agent_id, '') as agent_id, c.at
  from compactions c where c.session_id in (select session_id from reads)
), edits as materialized (
  select tc.session_id, tc.at, substr(tc.brief, strpos(tc.brief, ' ') + 1) as path
  from tool_calls tc where tc.name in ${EDITS} and tc.session_id in (select session_id from reads)
), staged as (
  select r.*, (select count(*) from cuts c where c.session_id = r.session_id and c.agent_id = r.agent_id and c.at < r.at) as stretch
  from reads r
), marked as (
  select s.path, exists (
    select 1 from staged p
    where p.session_id = s.session_id and p.agent_id = s.agent_id and p.stretch = s.stretch and p.input_hash = s.input_hash
      and (p.at, p.tool_use_id) < (s.at, s.tool_use_id)
      and not exists (select 1 from edits e where e.session_id = s.session_id and e.path = s.path and e.at > p.at and e.at < s.at)
  ) as again
  from staged s
), files as (
  select path, count(*) as reads, count(*) filter (where again) as repeats from marked group by path
)
select path, repeats, sum(reads) over () as all_reads, sum(repeats) over () as all_repeats
from files
order by repeats desc, path
limit ${TOP_ROWS}`

// A series is a run of one agent's calls in a row with the same tool, input and error; a call that failed otherwise
// (refused, a hook) or did not fail ends it.
const LOOPS = `${SCOPED}, calls as (
  select tc.tool_use_id, tc.session_id, b.agent_id, b.task, tc.at, tc.brief, tc.error_text,
    case when tc.is_error and coalesce(tc.error_kind, 'error') = 'error'
      then tc.name || '|' || coalesce(tc.input_hash, '') || '|' || coalesce(tc.error_text, '') end as k
  from tool_calls tc join scoped b on b.message_id = tc.message_id
), keyed as (
  select c.*, lag(c.k) over w as prev_k from calls c
  window w as (partition by c.session_id, c.agent_id order by c.at, c.tool_use_id)
), grouped as (
  select k.*, sum(case when k.k is not null and k.k = k.prev_k then 0 else 1 end)
    over (partition by k.session_id, k.agent_id order by k.at, k.tool_use_id) as series
  from keyed k
), series as (
  select session_id, min(task) as task, min(brief) as brief, min(error_text) as error, count(*) as times, min(at) as at
  from grouped where k is not null
  group by session_id, agent_id, series
  having count(*) >= $11::int
)
select s.*, count(*) over () as total from series s order by times desc, at limit ${TOP_ROWS}`

// The request that made the main thread's first edit; a session counts in the period that edit falls in.
const RAMP = `${SCOPED}, firsts as (
  select distinct on (tc.session_id) tc.session_id, o.task, tc.at, ${ctx('m')} as ctx
  from tool_calls tc join own o on o.message_id = tc.message_id join messages m on m.message_id = tc.message_id
  where o.agent_id = '' and tc.name in ${EDITS}
  order by tc.session_id, tc.at, tc.tool_use_id
), ranged as (
  select f.* from firsts f cross join bounds where f.at >= bounds.lo and f.at < bounds.hi
), totals as (
  select count(*) as sessions, count(*) filter (where ctx > $11::numeric) as over,
    percentile_cont(0.5) within group (order by ctx) as median
  from ranged
)
select t.sessions, t.over, t.median, r.session_id, r.task, r.ctx
from totals t left join lateral (
  select * from ranged where ctx > $11::numeric order by ctx desc, session_id limit ${TOP_ROWS}
) r on true
order by r.ctx desc nulls last, r.session_id`

// A task of the period by its first answer; `tasks:split` loaded in any of its sessions is the agent's offer to split.
const OVER_ESTIMATE = `${SCOPED}, mine as (
  select distinct task from own where task is not null
), closed as (
  select te.task, te.title, te.estimate_h, te.active_min, te.fact_ratio
  from task_estimates te join mine on mine.task = te.task cross join bounds
  where te.done and te.estimate_h > 0 and te.active_min is not null
    and te.first_at >= bounds.lo and te.first_at < bounds.hi
)
select c.*, count(*) over () as closed,
  exists (
    select 1 from tool_calls tc join session_tasks st on st.session_id = tc.session_id
    where st.task = c.task and tc.name = 'Skill' and tc.brief like 'Skill tasks:split%'
  ) as split
from closed c
order by c.fact_ratio >= $11::numeric desc, c.fact_ratio desc, c.task`

// "Small" goes by the task's own estimate, never by its time: an underestimated task is no small one.
const BIG_MODEL = `${SCOPED}
select b.task, t.title, t.estimate_h, sum(b.cost) as cost, sum(sv.share) as limit_share,
  mode() within group (order by b.model) as model, mode() within group (order by m.effort) as effort
from scoped b
join messages m on m.message_id = b.message_id
join tasks t on t.task = b.task
left join seven sv on sv.message_id = b.message_id
where b.agent_id = '' and t.estimate_h > 0 and t.estimate_h * 60 <= $11::numeric
  and m.effort in ${HIGH_EFFORTS} and ${familyOf('b.model')} in ${TOP_FAMILIES}
group by b.task, t.title, t.estimate_h
order by cost desc nulls last, b.task`

// A call of the period whose answer is over $11 tokens. The same command run from another folder is one command.
const HEAVY = `${SCOPED}, calls as (
  select tc.name, coalesce(regexp_replace(tc.command, '^cd\\s+("[^"]*"|''[^'']*''|\\S+)\\s*(&&|;)\\s*', ''), tc.brief) as what,
    tc.result_chars as chars
  from tool_calls tc join scoped b on b.message_id = tc.message_id
  where tc.result_chars is not null
), heavy as (
  select * from calls where chars > $11::numeric * ${CHARS_PER_TOKEN}
), totals as (
  select (select count(*) from calls) as known, count(*) as count, coalesce(sum(chars), 0) as chars from heavy
)
select t.known, t.count, t.chars as all_chars, r.*
from totals t left join lateral (
  select name, what, count(*) as calls, avg(chars) as avg_chars, max(chars) as max_chars, sum(chars) as chars
  from heavy group by name, what order by sum(chars) desc, what limit ${TOP_ROWS}
) r on true
order by r.chars desc nulls last, r.what`

// The period's reads of the big files a machine named (BTN-2031): $11 the paths from the repository's root, as a
// `Read`'s brief gives them from the session's folder.
const FILE_READS = `${SCOPED}, reads as (
  select replace(substr(tc.brief, 6), '\\', '/') as path, tc.result_chars
  from tool_calls tc join scoped b on b.message_id = tc.message_id
  where tc.name = 'Read'
)
select path, count(*) as reads, coalesce(sum(result_chars), 0) as chars
from reads where path = any($11::text[])
group by path order by path`

// A hook's texts are one group when they differ only by numbers ("Context is now ~151k tokens"). Its machines are
// named only when the period's sessions ran on more: a hook lives in one machine's settings.
const HOOKS = `${SCOPED}, mine as (
  select distinct session_id from scoped
), fired as (
  select h.event, h.session_id, h.chars, h.text, coalesce(s.machine, '') as machine,
    left(regexp_replace(h.text, '\\d+(\\.\\d+)?', '#', 'g'), 40) as signature
  from hook_texts h join mine on mine.session_id = h.session_id
  left join sessions s on s.session_id = h.session_id
  cross join bounds
  where h.at >= bounds.lo and h.at < bounds.hi
), everywhere as (
  select array_agg(distinct coalesce(s.machine, '')) as machines from mine left join sessions s on s.session_id = mine.session_id
)
select f.event, left(min(f.text), 200) as text, count(*) as firings, count(distinct f.session_id) as sessions,
  avg(f.chars) as avg_chars, array_agg(distinct f.machine) as machines, (select machines from everywhere) as all_machines
from fired f
group by f.event, f.signature
order by avg(f.chars) desc, f.event, f.signature
limit ${TOP_ROWS}`

const num = (value: unknown): number => Number(value ?? 0)
const tokensOf = (chars: unknown): number => Math.round(num(chars) / CHARS_PER_TOKEN)
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : [])
const maybe = (value: unknown): number | null => (value === null || value === undefined ? null : Number(value))
const text = (value: unknown): string | null => (value === null || value === undefined ? null : String(value))

export function mapStart(rows: Row[], norms: LeakNorms): StartLeak {
  const median = maybe(rows[0]?.median)
  return { over: median !== null && median > norms.startTokens, sessions: num(rows[0]?.sessions), median }
}

export function mapReread(rows: Row[], norms: LeakNorms): RereadLeak {
  const reads = num(rows[0]?.all_reads)
  const repeats = num(rows[0]?.all_repeats)
  const share = reads === 0 ? null : (repeats / reads) * 100
  return {
    over: share !== null && share > norms.rereadShare,
    reads,
    repeats,
    share,
    files: rows.filter((row) => num(row.repeats) > 0).map((row) => ({ path: String(row.path), repeats: num(row.repeats) })),
  }
}

export function mapLoops(rows: Row[]): LoopsLeak {
  const count = num(rows[0]?.total)
  return {
    over: count > 0,
    count,
    rows: rows.map((row) => ({ sessionId: String(row.session_id), task: text(row.task), brief: String(row.brief ?? ''), error: String(row.error ?? ''), times: num(row.times) })),
  }
}

export function mapRamp(rows: Row[]): RampLeak {
  const count = num(rows[0]?.over)
  return {
    over: count > 0,
    sessions: num(rows[0]?.sessions),
    count,
    median: maybe(rows[0]?.median),
    rows: rows.filter((row) => row.session_id !== null && row.session_id !== undefined).map((row) => ({ sessionId: String(row.session_id), task: text(row.task), tokens: num(row.ctx) })),
  }
}

export function mapOverEstimate(rows: Row[], norms: LeakNorms): OverEstimateLeak {
  const over = rows.filter((row) => num(row.fact_ratio) >= norms.overEstimate)
  return {
    over: over.length > 0,
    closed: num(rows[0]?.closed),
    count: over.length,
    rows: over.slice(0, TOP_ROWS).map((row) => ({
      task: String(row.task),
      title: text(row.title),
      estimateMin: Math.round(num(row.estimate_h) * 60),
      activeMin: Math.round(num(row.active_min)),
      ratio: num(row.fact_ratio),
      splitOffered: row.split === true,
    })),
  }
}

export function mapBigModel(rows: Row[]): BigModelLeak {
  const limits = rows.map((row) => maybe(row.limit_share)).filter((each) => each !== null)
  return {
    over: rows.length > 0,
    count: rows.length,
    cost: rows.reduce((sum, row) => sum + num(row.cost), 0),
    limit: limits.length === 0 ? null : limits.reduce((sum, each) => sum + each, 0),
    rows: rows.slice(0, TOP_ROWS).map((row) => ({
      task: String(row.task),
      title: text(row.title),
      estimateMin: Math.round(num(row.estimate_h) * 60),
      model: String(row.model ?? ''),
      effort: String(row.effort ?? ''),
      cost: num(row.cost),
      limit: maybe(row.limit_share),
    })),
  }
}

export function mapHeavy(rows: Row[]): HeavyLeak {
  const count = num(rows[0]?.count)
  return {
    over: count > 0,
    calls: num(rows[0]?.known),
    count,
    tokens: tokensOf(rows[0]?.all_chars),
    rows: rows.filter((row) => row.name !== null && row.name !== undefined).map((row) => ({
      name: String(row.name),
      what: String(row.what ?? ''),
      calls: num(row.calls),
      avgTokens: tokensOf(row.avg_chars),
      maxTokens: tokensOf(row.max_chars),
      tokens: tokensOf(row.chars),
    })),
  }
}

/** `ownMachine` is the hub's id: its sessions carry no machine. */
export function mapHooks(rows: Row[], norms: LeakNorms, ownMachine: string): HookLeak {
  const named = (machine: string) => (machine === '' ? ownMachine : machine)
  const found = rows.map((row) => {
    const machines = strings(row.machines)
    const everywhere = strings(row.all_machines)
    return {
      event: String(row.event ?? ''),
      text: String(row.text ?? ''),
      firings: num(row.firings),
      sessions: num(row.sessions),
      tokens: tokensOf(row.avg_chars),
      machines: machines.length < everywhere.length ? machines.map(named).sort() : null,
    }
  })
  const worst = found[0]?.tokens ?? null
  return { over: worst !== null && worst > norms.hookTokens, tokens: worst, rows: found }
}

export interface FileReads {
  path: string
  reads: number
  chars: number
}

/** How often the period's sessions read each of `paths` and how big the answers were; a file never read is left out. */
export async function readFileReads(db: LeaksDb, query: LeaksQuery, key: string, paths: string[]): Promise<FileReads[]> {
  if (paths.length === 0) return []
  const rows = await db.base(FILE_READS, query, [query.from, query.to, key, paths])
  return rows.map((row) => ({ path: String(row.path), reads: num(row.reads), chars: num(row.chars) }))
}

export async function readLeaks(db: LeaksDb, query: LeaksQuery, key: string, norms: LeakNorms, ownMachine = ''): Promise<StatsLeaks> {
  const extra = (norm?: number) => [query.from, query.to, key, ...(norm === undefined ? [] : [norm])]
  const [start, reread, loops, ramp, overEstimate, bigModel, hooks, heavy] = await Promise.all([
    db.base(START, query, extra()),
    db.base(REREAD, query, extra()),
    db.base(LOOPS, query, extra(norms.loopRepeats)),
    db.base(RAMP, query, extra(norms.rampTokens)),
    db.base(OVER_ESTIMATE, query, extra(norms.overEstimate)),
    db.base(BIG_MODEL, query, extra(norms.smallTaskMinutes)),
    db.base(HOOKS, query, extra()),
    db.base(HEAVY, query, extra(norms.heavyTokens)),
  ])
  return {
    at: new Date().toISOString(),
    key,
    norms,
    start: mapStart(start!, norms),
    reread: mapReread(reread!, norms),
    loops: mapLoops(loops!),
    ramp: mapRamp(ramp!),
    overEstimate: mapOverEstimate(overEstimate!, norms),
    bigModel: mapBigModel(bigModel!),
    hooks: mapHooks(hooks!, norms, ownMachine),
    heavy: mapHeavy(heavy!),
  }
}
