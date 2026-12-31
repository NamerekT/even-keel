import { BASE, familyOf } from './base-sql.js'
import {
  CHARS_PER_TOKEN,
  type BigModelLeak,
  type HeavyLeak,
  type HookLeak,
  POSTPONE_DAYS,
  type LeakChoice,
  type LeakNorms,
  type LoadKind,
  type UnusedLeak,
  type LeaksQuery,
  type LoopsLeak,
  type OverEstimateLeak,
  type RampLeak,
  type RereadLeak,
  type StartLeak,
  type StatsLeaks,
  type TallyLeakId,
  type WaitCommand,
} from './leaks.js'
import type { StatsFilter } from './model.js'
import { notice, type Notice } from '../notice/notice.js'

export type Row = Record<string, unknown>

export interface LeaksDb {
  base(sql: string, filter: StatsFilter, extra: unknown[]): Promise<Row[]>
}

/** The most rows a finding names; its figures count them all. The page shows them a portion at a time. */
export const TOP_ROWS = 50
export const EDITS = `('Edit', 'Write', 'MultiEdit', 'NotebookEdit')`
/** A shell call that changed files is an edit too; a refused one ran nothing. */
export const shellEdit = (alias: string) => `(${alias}.changed_files is not null and coalesce(${alias}.error_kind, '') not in ('denied', 'hook'))`
/** The top model of each provider: Claude's Fable and Opus, OpenAI's Sol. */
const TOP_FAMILIES = `('fable', 'opus', 'sol')`
const HIGH_EFFORTS = `('high', 'xhigh', 'max')`

/**
 * Folders a run of `claude` past Even Keel is started from: a checkout's `.temp`, the temp folder of another session's
 * job, the CLI check's. Such a run takes the person's own settings, so it says nothing of the project's sessions.
 */
const PROBE_DIRS = `'/(\\.temp|jobs/[0-9a-f]{8}/tmp|state/cli-check)(/|$)'`

// $8 first day, $9 last day, both local and inclusive; $10 the project's key; $11 the finding's norm, where it has one.
// `own` is every message of the project but its chats and probe runs, `scoped` — those of the period. A session Even
// Keel started is never a probe, wherever its folder is.
export const SCOPED = `${BASE}, bounds as (
  select ($8::date)::timestamp at time zone $3::text as lo,
    ($9::date + 1)::timestamp at time zone $3::text as hi
), own as (
  select b.* from base b
  where b.project = $10::text and not exists (select 1 from chat_sessions cs where cs.session_id = b.session_id)
    and (b.launch_reason is not null or coalesce(lower(replace(b.session_dir, '\\', '/')), '') !~ ${PROBE_DIRS})
), scoped as (
  select o.* from own o cross join bounds where o.at >= bounds.lo and o.at < bounds.hi
)`

export const ctx = (alias: string) => `(${alias}.input + ${alias}.cache_write_5m + ${alias}.cache_write_1h + ${alias}.cache_read)`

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

// A stretch is one agent of one session between its compactions; an edit of the file, by any agent of the session,
// between two reads makes the second one new. Each is a window over one stream, never a lookup per read: the planner
// takes the project's messages for one row and loops (BTN-2037). Only the read just before needs a look: an edit
// between an earlier one and this lies between that one and this too. A compaction or an edit at the very moment of
// a read sorts after it: neither counts for it.
/** `only` narrows the reads, as `and …`; `marked` tells which of them are repeats. */
export const rereads = (only = '') => `reads as (
  select tc.tool_use_id, tc.session_id, b.agent_id, tc.at, tc.input_hash, substr(tc.brief, 6) as path
  from tool_calls tc join scoped b on b.message_id = tc.message_id
  where tc.name = 'Read'${only}
), cuts as (
  select c.session_id, coalesce(c.agent_id, '') as agent_id, c.at
  from compactions c where c.session_id in (select session_id from reads)
), edits as (
  select tc.session_id, tc.at, substr(tc.brief, strpos(tc.brief, ' ') + 1) as path
  from tool_calls tc where tc.name in ${EDITS} and tc.session_id in (select session_id from reads)
  union all
  select tc.session_id, tc.at, file.path
  from tool_calls tc cross join lateral unnest(tc.changed_files) as file(path)
  where ${shellEdit('tc')} and tc.session_id in (select session_id from reads)
), staged as (
  select s.*, sum(s.cut) over (partition by s.session_id, s.agent_id order by s.at, s.cut, s.tool_use_id rows unbounded preceding) as stretch
  from (
    select tool_use_id, session_id, agent_id, at, input_hash, path, 0 as cut from reads
    union all
    select null, session_id, agent_id, at, null, null, 1 from cuts
  ) s
), edited as (
  select e.*, max(e.edit_at) over (partition by e.session_id, e.path order by e.at, e.edit rows unbounded preceding) as last_edit
  from (
    select tool_use_id, session_id, agent_id, at, input_hash, path, stretch, 0 as edit, null::timestamptz as edit_at from staged where cut = 0
    union all
    select null, session_id, null, at, null, path, null, 1, at from edits where path is not null
  ) e
), ordered as (
  select d.tool_use_id, d.session_id, d.path, d.input_hash, d.at, d.last_edit, lag(d.at) over w as prev_at
  from edited d where d.edit = 0
  window w as (partition by d.session_id, d.agent_id, d.stretch, d.input_hash order by d.at, d.tool_use_id)
), marked as (
  select o.tool_use_id, o.session_id, o.path, o.input_hash, o.at, o.input_hash is not null and o.prev_at is not null and o.at is not null
    and (o.last_edit is null or o.last_edit <= o.prev_at) as again
  from ordered o
)`

export const REREAD = `${SCOPED}, ${rereads()}, files as (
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
  select session_id, min(task) as task, min(brief) as brief, min(error_text) as error, count(*) as times, min(at) as at,
    (array_agg(tool_use_id order by at, tool_use_id))[1] as call_id
  from grouped where k is not null
  group by session_id, agent_id, series
  having count(*) >= $11::int
)
select s.*, t.title, count(*) over () as total
from series s left join tasks t on t.task = s.task
order by s.times desc, s.at limit ${TOP_ROWS}`

// The request that made the main thread's first edit; a session counts in the period that edit falls in.
const RAMP = `${SCOPED}, firsts as (
  select distinct on (tc.session_id) tc.session_id, o.task, tc.at, ${ctx('m')} as ctx
  from tool_calls tc join own o on o.message_id = tc.message_id join messages m on m.message_id = tc.message_id
  where o.agent_id = '' and (tc.name in ${EDITS} or ${shellEdit('tc')})
  order by tc.session_id, tc.at, tc.tool_use_id
), ranged as (
  select f.* from firsts f cross join bounds where f.at >= bounds.lo and f.at < bounds.hi
), totals as (
  select count(*) as sessions, count(*) filter (where ctx > $11::numeric) as over,
    percentile_cont(0.5) within group (order by ctx) as median
  from ranged
)
select t.sessions, t.over, t.median, r.session_id, r.task, r.ctx, tasks.title
from totals t left join lateral (
  select * from ranged where ctx > $11::numeric order by ctx desc, session_id limit ${TOP_ROWS}
) r on true left join tasks on tasks.task = r.task
order by r.ctx desc nulls last, r.session_id`

/** A call's command; the same one run from another folder is one command. */
export const COMMAND = `regexp_replace(tc.command, '^cd\\s+("[^"]*"|''[^'']*''|\\S+)\\s*(&&|;)\\s*', '')`

// A task of the period by its first answer; `tasks:split` loaded in any of its sessions is the agent's offer to split.
// The wait is the main thread's shell commands longer than a minute, each within its turn, as the active time is. Of
// commands side by side the transcript times each till the end of all: the common time goes to the one begun first,
// so the seconds of the commands add up to the wait.
export const OVER_ESTIMATE = `${SCOPED}, mine as (
  select distinct task from own where task is not null
), closed as materialized (
  select te.task, te.title, te.estimate_h, te.active_min
  from task_estimates te join mine on mine.task = te.task cross join bounds
  where te.done and te.estimate_h > 0 and te.active_min is not null
    and te.first_at >= bounds.lo and te.first_at < bounds.hi
), ran as materialized (
  select st.task, st.session_id from session_tasks st where st.task in (select task from closed)
), long as (
  select ran.task, tc.session_id, tc.tool_use_id, ${COMMAND} as command, tc.at, least(tc.result_at, tu.ended_at) as till
  from ran join tool_calls tc on tc.session_id = ran.session_id
  join turns tu on tu.session_id = tc.session_id and tc.at >= tu.started_at and tc.at < tu.ended_at
  left join messages m on m.message_id = tc.message_id
  where tc.command is not null and tc.result_at > tc.at + interval '1 minute' and coalesce(m.agent_id, '') = ''
), waits as (
  select l.*, extract(epoch from l.till - least(l.till, greatest(l.at, max(l.till) over (
    partition by l.session_id order by l.at, l.till desc, l.tool_use_id rows between unbounded preceding and 1 preceding
  )))) as seconds
  from long l
), by_command as (
  select w.task, w.command, count(*) as times, sum(w.seconds) as seconds,
    (array_agg(w.session_id order by w.seconds desc, w.at))[1] as session_id,
    (array_agg(w.tool_use_id order by w.seconds desc, w.at))[1] as call_id
  from waits w group by w.task, w.command
), by_task as (
  select b.task, sum(b.seconds) as seconds, jsonb_agg(to_jsonb(b) order by b.seconds desc, b.command) as commands
  from by_command b group by b.task
), splits as (
  select distinct ran.task from ran join tool_calls tc on tc.session_id = ran.session_id
  where tc.name = 'Skill' and tc.brief like 'Skill tasks:split%'
)
select c.*, count(*) over () as closed, coalesce(bt.seconds, 0) / 60 as wait_min, bt.commands, s.task is not null as split
from closed c left join by_task bt on bt.task = c.task left join splits s on s.task = c.task
order by c.task`

// "Small" goes by the task's own estimate, never by its time: an underestimated task is no small one. The planner
// takes the project's messages for one row (BTN-2037), so nothing is joined to them but by a key: each message
// looks its own shares up in the index, the messages are summed by task, and only then the tasks are joined.
// A shares join of its own, grouped by message, ran once per message over all of them — minutes.
export const BIG_MODEL = `${SCOPED}, picked as materialized (
  select b.task, b.cost, b.model, m.effort,
    (select sum(l.share) from limit_shares_stored l where l.message_id = b.message_id and l.span = '7d') as share
  from scoped b join messages m on m.message_id = b.message_id
  where b.agent_id = '' and b.task is not null
    and m.effort in ${HIGH_EFFORTS} and ${familyOf('b.model')} in ${TOP_FAMILIES}
), by_task as (
  select p.task, sum(p.cost) as cost, sum(p.share) as limit_share,
    mode() within group (order by p.model) as model, mode() within group (order by p.effort) as effort
  from picked p
  group by p.task
)
select bt.task, t.title, t.estimate_h, bt.cost, bt.limit_share, bt.model, bt.effort
from by_task bt join tasks t on t.task = bt.task
where t.estimate_h > 0 and t.estimate_h * 60 <= $11::numeric
order by bt.cost desc nulls last, bt.task`

// A call of the period whose answer is over $11 tokens.
const HEAVY = `${SCOPED}, calls as (
  select tc.name, coalesce(${COMMAND}, tc.brief) as what,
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
select f.event, min(f.text) as text, count(*) as firings, count(distinct f.session_id) as sessions,
  avg(f.chars) as avg_chars, array_agg(distinct f.machine) as machines, (select machines from everywhere) as all_machines
from fired f
group by f.event, f.signature
order by avg(f.chars) desc, f.event, f.signature
limit ${TOP_ROWS}`

// What the period's sessions loaded (BTN-2032) and in how many each was called: an MCP server by its tools' prefix, a
// skill by the `Skill` call's brief `Skill <name>`, a subagent's call included. $11 is the postponements run out,
// `[{kind, name, since}]`: such an item counts only by the sessions that started from the local day after `since`.
const UNUSED = `${SCOPED}, mine as (
  select o.session_id, min(o.at) as at from own o where o.session_id in (select session_id from scoped) group by o.session_id
), cuts as (
  select c->>'kind' as kind, c->>'name' as name,
    (date_trunc('day', (c->>'since')::timestamptz at time zone $3::text) + interval '1 day') at time zone $3::text as lo
  from jsonb_array_elements($11::jsonb) c
), loaded as (
  select sl.kind, sl.name, sl.session_id, cuts.lo
  from session_loads sl join mine on mine.session_id = sl.session_id
  left join cuts on cuts.kind = sl.kind and cuts.name = sl.name
  where cuts.lo is null or mine.at >= cuts.lo
), called as (
  select tc.session_id, 'mcp' as kind, substring(tc.name from '^mcp__(.+?)__') as name
  from tool_calls tc join mine on mine.session_id = tc.session_id
  where tc.name like 'mcp%'
  union
  select tc.session_id, 'skill', split_part(tc.brief, ' ', 2)
  from tool_calls tc join mine on mine.session_id = tc.session_id
  where tc.name = 'Skill'
)
select l.kind, l.name, count(*) as sessions, count(c.session_id) as called, min(l.lo) as recount_from,
  (select count(*) from mine) as all_sessions
from loaded l left join called c on c.session_id = l.session_id and c.kind = l.kind and c.name = l.name
group by l.kind, l.name
order by l.kind, l.name`

export const num = (value: unknown): number => Number(value ?? 0)
export const tokensOf = (chars: unknown): number => Math.round(num(chars) / CHARS_PER_TOKEN)
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : [])
const maybe = (value: unknown): number | null => (value === null || value === undefined ? null : Number(value))
export const text = (value: unknown): string | null => (value === null || value === undefined ? null : String(value))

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
    rows: rows.map((row) => ({ sessionId: String(row.session_id), task: text(row.task), title: text(row.title), brief: String(row.brief ?? ''), error: String(row.error ?? ''), times: num(row.times), callId: String(row.call_id) })),
  }
}

export function mapRamp(rows: Row[]): RampLeak {
  const count = num(rows[0]?.over)
  return {
    over: count > 0,
    sessions: num(rows[0]?.sessions),
    count,
    median: maybe(rows[0]?.median),
    rows: rows.filter((row) => row.session_id !== null && row.session_id !== undefined).map((row) => ({ sessionId: String(row.session_id), task: text(row.task), title: text(row.title), tokens: num(row.ctx) })),
  }
}

const TOP_COMMANDS = 5

/** The commands a task waited for longest; one that ran beside a longer one all along took no minute of its own. */
const commandsOf = (value: unknown): WaitCommand[] =>
  (Array.isArray(value) ? (value as Row[]) : [])
    .filter((row) => num(row.seconds) >= 60)
    .slice(0, TOP_COMMANDS)
    .map((row) => ({ command: String(row.command), times: num(row.times), minutes: Math.round(num(row.seconds) / 60), sessionId: String(row.session_id), callId: String(row.call_id) }))

export function mapOverEstimate(rows: Row[], norms: LeakNorms): OverEstimateLeak {
  const tasks = rows.map((row) => {
    const estimate = num(row.estimate_h) * 60
    const active = num(row.active_min)
    // The active time may leave out a permission prompt the command's own time has.
    const wait = Math.min(num(row.wait_min), active)
    return { row, estimate, active, wait, ratio: (active - wait) / estimate }
  })
  const over = tasks.filter((each) => each.ratio >= norms.overEstimate).sort((a, b) => b.ratio - a.ratio)
  const waited = tasks.filter((each) => each.ratio < norms.overEstimate && each.active / each.estimate >= norms.overEstimate).sort((a, b) => b.wait - a.wait)
  const rowsOf = (list: typeof tasks) =>
    list.slice(0, TOP_ROWS).map(({ row, estimate, active, wait, ratio }) => ({
      task: String(row.task),
      title: text(row.title),
      estimateMin: Math.round(estimate),
      workMin: Math.round(active - wait),
      waitMin: Math.round(wait),
      ratio,
      splitOffered: row.split === true,
      commands: commandsOf(row.commands),
    }))
  return {
    over: over.length + waited.length > 0,
    closed: num(rows[0]?.closed),
    count: over.length,
    rows: rowsOf(over),
    waited: { count: waited.length, minutes: Math.round(waited.reduce((sum, each) => sum + each.wait, 0)), rows: rowsOf(waited) },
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

const DAY_MS = 24 * 60 * 60 * 1000
const untilOf = (choice: LeakChoice): string => new Date(Date.parse(choice.at) + POSTPONE_DAYS * DAY_MS).toISOString()
const sameItem = (choice: LeakChoice, kind: unknown, name: unknown) => choice.kind === kind && choice.name === name
export const isoOf = (value: unknown): string | null => (value === null || value === undefined ? null : new Date(value instanceof Date ? value : String(value)).toISOString())

/** The postponements run out by `now` and the items turned off: the reader counts them only by the sessions after their day. */
export function cutsOf(choices: readonly LeakChoice[], now: number): Array<{ kind: LoadKind; name: string; since: string }> {
  return choices
    .filter((each) => each.choice === 'off' || (each.choice === 'postpone' && Date.parse(untilOf(each)) <= now))
    .map((each) => ({ kind: each.kind, name: each.name, since: each.at }))
}

export function mapUnused(rows: Row[], norms: LeakNorms, choices: readonly LeakChoice[], now: number): UnusedLeak {
  const waiting = choices.filter((each) => each.choice === 'postpone' && Date.parse(untilOf(each)) > now)
  const kept = choices.filter((each) => each.choice === 'keep')
  const found = rows
    .filter((row) => ![...waiting, ...kept].some((each) => sameItem(each, row.kind, row.name)))
    .filter((row) => num(row.sessions) > 0 && (num(row.called) * 100) / num(row.sessions) < norms.unusedShare)
    .map((row) => ({ kind: row.kind as LoadKind, name: String(row.name), sessions: num(row.sessions), called: num(row.called), recountFrom: isoOf(row.recount_from) }))
    .sort((a, b) => a.called / a.sessions - b.called / b.sessions || b.sessions - a.sessions || a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name))
  return {
    over: found.length > 0,
    sessions: num(rows[0]?.all_sessions),
    count: found.length,
    rows: found,
    postponed: waiting.map((each) => ({ kind: each.kind, name: each.name, at: each.at, until: untilOf(each) })),
    kept: kept.map((each) => ({ kind: each.kind, name: each.name, at: each.at })),
  }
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

/** Postgres's `query_canceled`: the reader pool's `statement_timeout` ran out. */
export const isTimeout = (error: unknown): boolean => (error as { code?: unknown })?.code === '57014' || /statement timeout/.test(String((error as Error)?.message ?? error))

/**
 * Every finding of the period. A finding whose query failed reads as an empty one and is named in `failed`: one slow
 * query must not blank the page (BTN-2037). Nothing read at all — the first error, as any read.
 */
export async function readLeaks(db: LeaksDb, query: LeaksQuery, key: string, norms: LeakNorms, ownMachine = '', choices: readonly LeakChoice[] = [], now = Date.now()): Promise<StatsLeaks> {
  const extra = (norm?: number) => [query.from, query.to, key, ...(norm === undefined ? [] : [norm])]
  const reads: Record<TallyLeakId, Promise<Row[]>> = {
    start: db.base(START, query, extra()),
    reread: db.base(REREAD, query, extra()),
    loops: db.base(LOOPS, query, extra(norms.loopRepeats)),
    ramp: db.base(RAMP, query, extra(norms.rampTokens)),
    overEstimate: db.base(OVER_ESTIMATE, query, extra()),
    bigModel: db.base(BIG_MODEL, query, extra(norms.smallTaskMinutes)),
    hooks: db.base(HOOKS, query, extra()),
    heavy: db.base(HEAVY, query, extra(norms.heavyTokens)),
    unused: db.base(UNUSED, query, [query.from, query.to, key, JSON.stringify(cutsOf(choices, now))]),
  }
  const ids = Object.keys(reads) as TallyLeakId[]
  const settled = await Promise.allSettled(ids.map((id) => reads[id]))
  const rejected = settled.filter((each) => each.status === 'rejected')
  if (rejected.length === settled.length) throw rejected[0]!.reason
  const rows = {} as Record<TallyLeakId, Row[]>
  const failed: Partial<Record<TallyLeakId, Notice>> = {}
  settled.forEach((each, index) => {
    const id = ids[index]!
    rows[id] = each.status === 'fulfilled' ? each.value : []
    if (each.status === 'rejected') {
      failed[id] = isTimeout(each.reason) ? notice('leaks.unread', { timeout: true }) : notice('leaks.unread', {}, { detail: String((each.reason as Error)?.message ?? each.reason) })
    }
  })
  const { start, reread, loops, ramp, overEstimate, bigModel, hooks, heavy, unused } = rows
  return {
    at: new Date().toISOString(),
    key,
    norms,
    failed,
    start: mapStart(start, norms),
    reread: mapReread(reread, norms),
    loops: mapLoops(loops),
    ramp: mapRamp(ramp),
    overEstimate: mapOverEstimate(overEstimate, norms),
    bigModel: mapBigModel(bigModel),
    hooks: mapHooks(hooks, norms, ownMachine),
    heavy: mapHeavy(heavy),
    unused: mapUnused(unused, norms, choices, now),
  }
}
