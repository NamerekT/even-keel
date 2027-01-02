import pg from 'pg'
import type { AccountSpend, AccountTokens, PeriodQuery, ProjectFolder, ReaderSettings, StatsAnswer, StatsChatFace, StatsFilter, StatsHistory, StatsPeriod, StatsTaskDetail, TrackedFolder } from './model.js'
import { isChatName } from '../chats/model.js'
import { BASE, attributed, excludingProjects, familyOf, onMachine } from './base-sql.js'
import { ATTRIBUTION_MARK, Attribution, attributionKey, type AttributionInputs } from './attribution.js'
import { mapCalibration, type Calibration } from './calibration.js'
import { SharesRefresh, type SharesRefreshOptions } from './shares-refresh.js'
import { checkpointThreshold, type CheckpointThreshold } from './checkpoint.js'
import { AGENT_MISS, PERIOD_PARTS, agentRequests, type PeriodParts } from './period-sql.js'
import { folderGroups, placeKey, repoTail } from './model.js'
import { iso, mapHistory, mapPeriod, mapTask, maybe, number, text, type Row } from './reader-maps.js'
import type { ArchivedRow } from '../logbook/archive.js'
import { readCompare, readRuleDiff, readRules, type RulesDb } from './rules-reader.js'
import { readSteps, readTasksActive, readTaskSteps } from './steps-reader.js'
import { isTimeout, readFileReads, readLeaks, type FileReads } from './leaks-reader.js'
import { readLeakInside } from './leaks-inside-reader.js'
import type { LeakChoice, LeakInside, LeakInsideQuery, LeakNorms, LeaksQuery, StatsLeaks } from './leaks.js'
import { builtTallyVersion, TALLY_SCHEMA_VERSION, tallyVersion } from './tally-schema.js'
import type { StatsSteps } from './steps.js'
import { readUsual, usualOf } from './usual-reader.js'
export { mapHistory, mapPeriod, mapTask, type PeriodRows } from './reader-maps.js'
import type { StatsConfig } from '../state.js'
import type { CompareQuery, CompareSettings, RuleDiffFile, RulesQuery, StatsCompare, StatsRules } from './rules.js'

const CACHE_MS = 60_000
/** How long the stored attribution's mark is trusted before it is read again (BTN-2039). */
const MARK_MS = 10_000
/** An error is kept only this long: a queue that overflowed once must not show the page a refusal for a minute. */
const ERROR_CACHE_MS = 5_000
/** The time to open one connection to Tally. */
export const CONNECT_MS = 5_000
const STATEMENT_MS = 20_000
/**
 * How long a read of the embedded database is waited for. It covers the whole read, not one statement: the statements
 * of all reads run one by one there, so the wait behind the others counts too.
 */
export const EMBEDDED_READ_MS = 30_000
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

// Summed per session and day first: a session counts on its first day in the project, and finding that day among the
// responses themselves sorted all of them (BTN-2432).
const HISTORY = `${BASE}, sums as materialized (
  select (b.at at time zone $3::text)::date as day, b.project, b.session_id, sum(b.cost) as cost, sum(sv.share) as share
  from base b
  left join seven sv on sv.message_id = b.message_id
  group by 1, 2, 3
), firsts as (
  select day, project, count(*) as sessions
  from (select min(day) as day, project from sums group by session_id, project) f
  group by day, project
)
select to_char(s.day, 'YYYY-MM-DD') as day, s.project, coalesce(sum(s.cost), 0) as cost, sum(s.share) as limit_share,
  coalesce(max(f.sessions), 0) as sessions
from sums s
left join firsts f on f.day = s.day and f.project = s.project
group by s.day, s.project
order by s.day, s.project`

const ACCOUNTS = `select distinct account from messages order by account`

// $1 time zone, $2…$3 local days, inclusive: the machines that answered in them, the hub's own as ''.
const MACHINES = `select distinct coalesce(machine, '') as machine from messages
where at >= ($2::date::timestamp at time zone $1::text) and at < (($3::date + 1)::timestamp at time zone $1::text)`

// $8 the project's key, $9 and $10 the ends of a stretch of time; $3, which it has no use for, is named for its type.
const SPENT = `${BASE}
select coalesce(sum(b.cost), 0) as usd,
  coalesce(sum(m.input + m.cache_write_5m + m.cache_write_1h + m.cache_read + m.output), 0) as tokens
from base b
join messages m on m.message_id = b.message_id
where b.project = $8::text and b.at >= $9::timestamptz and b.at < $10::timestamptz and $3::text is not null`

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

/**
 * The three queries of an opened row over the sessions `of` picks: a task's, or a chat's (BTN-2791); `$1` — the task or
 * the chat id.
 */
const detailQueries = (of: (row: string) => string) => [`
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
  select session_id, count(*) as pings, sum(cost) as cost from warm_ping_costs x where ${of('x')} group by session_id
) w on w.session_id = c.session_id
left join (
  select session_id, count(*) as misses, sum(cost) as cost
  from (${agentRequests(`message_costs_stored m where ${of('m')} and m.agent_id is not null`, 'm', 'm.session_id')}) a
  where ${AGENT_MISS}
  group by session_id
) am on am.session_id = c.session_id
where ${of('c')}
group by c.session_id, s.custom_title, s.ai_title, s.launch_reason
order by first_at`, `
select sp.id, sp.task, null as project, sp.session_id, sp.from_at, sp.to_at, sp.kinds, sp.reason, sp.note
from stuck_spans sp
where sp.session_id in (select session_id from message_costs_stored m where ${of('m')})
order by sp.from_at`, `
select k.session_id, k.at, k.trigger, k.pre_tokens, k.post_tokens
from compactions k
where k.agent_id is null and k.session_id in (select session_id from message_costs_stored m where ${of('m')})
order by k.at`]

const TASK_DETAIL = detailQueries((row) => `${row}.task = $1::text`)
const CHAT_DETAIL = detailQueries((row) => `${row}.session_id in (select session_id from chat_sessions where chat = $1::text)`)

const CALIBRATION = `
select task, title, component, estimate_h, active_min
from task_estimates
where key = $1::text and done and active_min is not null
order by last_at desc`

const TASK_COMPONENT = `select component from tasks where task = $1::text`

const ARCHIVED = `select l.at, r.raw from lines l join line_raws r on r.uuid = l.uuid where l.session_id = $1::text order by l.at`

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
  private readonly embedded = new WeakSet<pg.Pool>()
  private readonly cache = new Map<string, { until: number; answer: StatsAnswer<unknown> }>()
  /** Reads in flight by key: the badge and the page asking the same `period` share one burst of queries. */
  private readonly flying = new Map<string, Promise<StatsAnswer<unknown>>>()
  private folders: { at: number; key: string; groups: Promise<Folders> } | null = null
  private readonly attribution: Attribution | null
  private readonly shares: SharesRefresh | null
  /** The stored attribution's mark as last read; `null` value — none stored. */
  private mark: { at: number; value: Promise<string | null> } | null = null
  /** What Even Keel's own records add to the chats of a period, by chat id; the service sets it. */
  chatFaces: (chats: string[]) => Promise<Record<string, StatsChatFace>> = async () => ({})

  constructor(
    settings: ReaderSettings | string | Promise<ReaderSettings>,
    private readonly projects: () => Record<string, string>,
    private readonly statsConfig: () => StatsConfig,
    /** The project's pinned checkpoint threshold, its own over the shared one; `null` — by the tokens spent. */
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
      if (each.embedded) this.embedded.add(pool)
      return pool
    })
    this.pool.catch(() => {})
    this.cache.clear()
    this.flying.clear()
    this.folders = null
    this.mark = null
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
      const [[parts], coverage, windows, machines] = await Promise.all([
        this.query(pool, PERIOD_PARTS, query, extra) as Promise<unknown> as Promise<PeriodParts[]>,
        plain(COVERAGE, [query.tz, query.account]),
        plain(WINDOWS, [query.tz, query.account, query.from, query.to]),
        this.machinesIn(pool, query),
      ])
      const stuck = parts!.stuck.map((row) => ({ ...row, from_at: new Date(String(row.from_at)), to_at: new Date(String(row.to_at)) }))
      const answered = parts!.chats.map((row) => ({ ...row, last_at: new Date(String(row.last_at)) }))
      const period = mapPeriod(query, { ...parts!, chats: answered, stuck, coverage, windows }, new Date())
      const faces = await this.chatFaces(period.chats.map((row) => row.chat))
      const chats = period.chats.map((row) => {
        const face = faces[row.chat]
        return face === undefined ? row : { ...row, projectId: face.projectId, title: face.title ?? row.title }
      })
      return { ...period, chats, machines }
    })
  }

  /** A task's sessions, or a project chat's by its id (`chat-<hex>`): a chat has no steps of its own. */
  task(task: string): Promise<StatsAnswer<StatsTaskDetail>> {
    return this.cached(`task|${task}`, async (pool) => {
      const chat = isChatName(task)
      const [[sessions, spans, compactions], steps] = await Promise.all([
        Promise.all((chat ? CHAT_DETAIL : TASK_DETAIL).map((sql) => pool.query<Row>(sql, [task]).then((result) => result.rows))),
        chat ? [] : readTaskSteps(this.db(pool), task),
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

  /** The checkpoint threshold of every tracked project, for the page: from the settings alone, no read of Tally. */
  async checkpoints(): Promise<StatsAnswer<CheckpointThreshold[]>> {
    return { state: 'ok', data: this.keys.map((key) => checkpointThreshold(key, this.pinnedOf(key))) }
  }

  /** The spend in dollars of today and of 30 days by account folder key, for the accounts panel; an API account pays it from its key. */
  spend(tz: string): Promise<StatsAnswer<Record<string, AccountSpend>>> {
    return this.cached(`spend|${tz}`, async (pool) => {
      const { rows } = await pool.query<Row>(SPEND, [tz])
      return Object.fromEntries(rows.map((row) => [String(row.account), { day: number(row.day), month: number(row.month) }]))
    })
  }

  /** What the project's sessions spent between two moments (ms), the tokens of the cache too: its report's (BTN-2430). */
  spent(project: string, from: number, to: number): Promise<StatsAnswer<{ usd: number; tokens: number }>> {
    return this.cached(`spent|${project}|${from}|${to}`, async (pool) => {
      const [row] = await this.query(pool, SPENT, { scope: 'all', account: null, tz: 'UTC', includeTests: true }, [project, new Date(from).toISOString(), new Date(to).toISOString()])
      return { usd: number(row!.usd), tokens: number(row!.tokens) }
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

  /** What is inside one row of a finding, asked when a person opens it (BTN-2524). */
  leakInside(query: LeakInsideQuery): Promise<StatsAnswer<LeakInside>> {
    const target = this.leakTarget(query.project)
    return this.cached(`leakInside|${JSON.stringify(query)}|${target?.key}|${target?.norms.heavyTokens}`, (pool) => {
      if (target === null) throw new Error(`no project ${query.project}`)
      return readLeakInside(this.db(pool), query, target.key, target.norms)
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
    const waited = this.waited(answer)
    this.flying.set(key, waited)
    // The read itself, not the wait for it: until the database is done with it, the same key sends no second copy.
    void answer.then((done) => {
      // A reader moved meanwhile (`setReader`) dropped this read: its answer is of the old database.
      if (this.flying.get(key) !== waited) return
      this.flying.delete(key)
      if (done.state !== 'off') this.cache.set(key, { until: Date.now() + (done.state === 'error' || done.state === 'timeout' ? ERROR_CACHE_MS : CACHE_MS), answer: done })
    })
    return waited
  }

  /**
   * `answer` as the callers get it. PGlite runs a statement with no timers of its own and nothing can cancel it, so
   * on the embedded database a read that takes too long is answered as timed out while it runs on (BTN-2680).
   */
  private async waited<T>(answer: Promise<StatsAnswer<T>>): Promise<StatsAnswer<T>> {
    // The opening of the database is not the read's time.
    const pool = await this.pool.catch(() => null)
    if (pool === null || typeof pool === 'string' || !this.embedded.has(pool)) return answer
    let timer: NodeJS.Timeout | undefined
    const late = new Promise<StatsAnswer<T>>((done) => (timer = setTimeout(() => done({ state: 'timeout' }), EMBEDDED_READ_MS)))
    try {
      return await Promise.race([answer, late])
    } finally {
      clearTimeout(timer)
    }
  }

  private async answer<T>(read: (pool: pg.Pool) => Promise<T>): Promise<StatsAnswer<T>> {
    try {
      const pool = await this.pool
      if (typeof pool === 'string') return { state: 'off', reason: pool }
      const version = await tallyVersion(pool)
      if (version > TALLY_SCHEMA_VERSION) return { state: 'newer', version, known: TALLY_SCHEMA_VERSION, restart: version <= this.built() }
      return { state: 'ok', data: await read(pool) }
    } catch (error) {
      if (isTimeout(error)) return { state: 'timeout' }
      return { state: 'error', error: error instanceof Error ? error.message : String(error) }
    }
  }
}
