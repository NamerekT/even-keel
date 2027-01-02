import type { StatsTaskStep } from './steps.js'

export type StatsScope = 'all' | 'chain'

export interface StatsFilter {
  includeTests?: boolean
  scope: StatsScope
  account: string | null
  tz: string
  /** One machine's sessions (BTN-1280); absent — every machine's. */
  machine?: string
}

export interface PeriodQuery extends StatsFilter {
  from: string
  to: string
  projects: string[] | null
}

/** `limit` is the share of a weekly limit; `null` — not known. */
export type StatsCell = [day: number, project: number, cost: number, sessions: number, limit: number | null]

// Local days, inclusive, from the first to the last snapshot of the weekly limit.
export interface LimitCoverage {
  from: string
  to: string
}

export interface StatsLimitWindow {
  account: string
  resetsAt: string
  peak: number
  open: boolean
}

export interface StatsHistory {
  at: string
  accounts: string[]
  tracked: string[]
  projects: string[]
  days: string[]
  cells: StatsCell[]
  limits: LimitCoverage | null
}

export interface StatsTotals {
  cost: number
  messages: number
  sessions: number
  tasks: number
  unpriced: number
  limit: number | null
  stuckCost: number
  /** Spent by the chain's own sessions: fixes of a red main branch and carries (`-FIX`/`-CARRY`, BTN-1955). */
  ownCost: number
  fixes: number
  carries: number
}

export interface StatsShare {
  key: string
  cost: number
}

/** What the sessions of one row spent in a period: a task's or a chat's. */
export interface StatsSpend {
  /**
   * As paid: a session's real spend on its key where Even Keel read one (BTN-860), the estimate by price elsewhere;
   * with the keep-warm pings of the period (BTN-1413) at their price.
   */
  cost: number
  /** The estimate by price when some of `cost` is real spend; `null` — `cost` is the estimate itself. */
  priceEstimate: number | null
  /** The part of `cost` the keep-warm pings took; `null` — no priced ping. */
  warmCost: number | null
  warmPings: number
  /** The agents' requests of the period that wrote their context again after their cache's lifetime (`agentMisses`). */
  agentMisses: number
  /** What those requests cost, part of `cost`; `null` — none priced. */
  agentMissCost: number | null
  /** The share of a weekly limit, the pings' with it. */
  limit: number | null
  /** The 5-hour windows it took, in percent of one: 233 is two windows and a third; `null` — not known. */
  limit5h: number | null
  sessions: number
  /** Context compactions of the main threads in the period, by the CLI itself and by `/compact`. */
  compactsAuto: number
  compactsManual: number
}

export interface StatsTaskRow extends StatsSpend {
  task: string
  project: string
  title: string | null
  status: string | null
  /** The task's link as the launch log recorded it (BTN-66); `null` — the page builds it from the tracker's template. */
  url: string | null
  relays: number
  checkpoints: number
  restarts: number
  spans: number
  // Times of the whole task (BTN-55), not only of the period; null when the task has no turns yet.
  estimateH: number | null
  activeS: number | null
  waitS: number | null
  totalS: number | null
  done: boolean | null
  component: string | null
  model: string | null
}

export interface StatsStuck {
  id: string
  task: string | null
  project: string | null
  sessionId: string
  fromAt: string
  toAt: string
  kinds: string[]
  reason: string | null
  note: string | null
}

export interface StatsWeekReason {
  week: string
  reason: string | null
  spans: number
}

export interface StatsPeriod {
  query: PeriodQuery
  at: string
  current: StatsTotals
  previous: StatsTotals
  limits: LimitCoverage | null
  windows: StatsLimitWindow[]
  models: StatsShare[]
  entrypoints: StatsShare[]
  tasks: StatsTaskRow[]
  /** The project chats with spend in the period, one row a chat (BTN-1233, BTN-2791). */
  chats: StatsChatRow[]
  weeks: StatsWeekReason[]
  stuck: StatsStuck[]
  /** The machines with sessions in the period, whatever `query.machine` picks (BTN-2047), sorted; absent — an older service. */
  machines?: string[]
}

/** What Even Keel's own record of a chat adds to its row: where it opens and how it is called. */
export interface StatsChatFace {
  projectId: string | null
  title: string | null
}

/**
 * A project chat (BTN-1229) in a period: its sessions have no task, so their money is in no task's row. `projectId` is
 * `null` for a chat Even Keel keeps no record of: it opens nowhere, and `title` is its latest session's.
 */
export interface StatsChatRow extends StatsSpend, StatsChatFace {
  chat: string
  project: string
  /** The chat's last answer in the period. */
  lastAt: string
}

/** The money of a row by the kinds of its tokens: cache writes, cache reads, output, input. */
export type TokenKindCosts = [write: number, read: number, output: number, input: number]

/**
 * What one task, one chat or the sessions of neither spent of a project between two moments (BTN-2793), by the rule of
 * the `/stats` rows: as paid, with the keep-warm pings.
 */
export interface SpentRow {
  what: 'task' | 'chat' | 'other'
  /** A task's key or a chat's id; `''` for `other`. */
  id: string
  /** `null` — none known, and for `other`. */
  title: string | null
  /** The project of a chat Even Keel keeps a record of: where it opens. */
  project: string | null
  /** As the tracker told Tally; `null` — it told nothing, and for a chat. */
  done: boolean | null
  usd: number
  kinds: TokenKindCosts
  /** The share of a weekly limit; `null` — not known. */
  limit: number | null
  /** The 5-hour windows, in percent of one; `null` — not known. */
  limit5h: number | null
  sessions: number
  /** What the task or chat took up to the end of the stretch, when it began before it; `null` — it did not. */
  all: number | null
}

export interface ProjectSpent {
  usd: number
  tokens: number
  /** The dearest first. */
  rows: SpentRow[]
}

export interface StatsTaskSession {
  sessionId: string
  title: string | null
  reason: string | null
  model: string | null
  firstAt: string
  lastAt: string
  /** As paid, like `StatsTaskRow.cost`, with the session's keep-warm pings of all time. */
  cost: number
  /** The estimate by price when `cost` is the session's real spend on its key; `null` otherwise. */
  priceEstimate: number | null
  /** The part of `cost` the keep-warm pings took; `null` — no priced ping. */
  warmCost: number | null
  warmPings: number
  /** The session's agents' cold requests of all time, as `StatsTaskRow.agentMisses`. */
  agentMisses: number
  agentMissCost: number | null
  /** The account folder key the session's messages came from. */
  account: string | null
}

export interface StatsCompaction {
  sessionId: string
  at: string
  trigger: string | null
  preTokens: number | null
  postTokens: number | null
}

export interface StatsTaskDetail {
  task: string
  sessions: StatsTaskSession[]
  spans: StatsStuck[]
  steps: StatsTaskStep[]
  compactions: StatsCompaction[]
}

/** The tokens of an account folder's messages, cache included: since local midnight and over the last 30 days. */
export interface AccountTokens {
  day: number
  month: number
}

/** The dollars an account folder's messages cost, over the same two periods as `AccountTokens`. */
export type AccountSpend = AccountTokens

// newer — the database is at a schema version this code does not know (BTN-133); restart — the build on disk knows it,
// the service was not restarted after an update (BTN-1208), otherwise it was rolled back. The reason of off is `disabled`,
// `unchosen` (`src/stats/mode.ts`) or the `.env` variables the user's own Postgres lacks. timeout — the database answers, but
// the read ran out of the reader's time (BTN-2675).
export type StatsAnswer<T> =
  | { state: 'ok'; data: T }
  | { state: 'off'; reason: string }
  | { state: 'error'; error: string }
  | { state: 'timeout' }
  | { state: 'newer'; version: number; known: number; restart: boolean }

export interface ReaderSettings {
  host: string
  port: number
  database: string
  user: string
  password: string
  options?: string
  /** The embedded database (PGlite): it applies no `statement_timeout`, so the reader limits the wait itself. */
  embedded?: boolean
}

const DAY = /^\d{4}-\d{2}-\d{2}$/
const ZONE = /^[A-Za-z][A-Za-z0-9_+\-/]{0,63}$/
const TASK = /^[A-Z][A-Z0-9_]*-\d+$/

export function parseStatsFilter(params: URLSearchParams): StatsFilter {
  const scope = params.get('scope') ?? 'all'
  if (scope !== 'all' && scope !== 'chain') throw new Error('scope must be all or chain')
  const account = params.get('account') || null
  const tz = params.get('tz') || 'UTC'
  if (!ZONE.test(tz)) throw new Error('tz must be a time zone name')
  const machine = params.get('machine') || undefined
  return { scope, account, tz, ...(params.get('tests') === '1' ? { includeTests: true } : {}), ...(machine === undefined ? {} : { machine }) }
}

export function parsePeriodQuery(params: URLSearchParams): PeriodQuery {
  const from = params.get('from') ?? ''
  const to = params.get('to') ?? ''
  if (!isDay(from) || !isDay(to)) throw new Error('from and to must be dates YYYY-MM-DD')
  if (from > to) throw new Error('from must not be after to')
  const listed = params.get('projects')
  const projects = listed === null ? null : listed.split(',').filter((each) => each !== '')
  return { ...parseStatsFilter(params), from, to, projects }
}

export function isTaskId(task: string): boolean {
  return TASK.test(task)
}

function isDay(text: string): boolean {
  if (!DAY.test(text)) return false
  const date = new Date(`${text}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text)
}

export function repoTail(repo: string): string {
  return repo
    .replaceAll('\\', '/')
    .replace(/^[a-z]:/i, '')
    .replace(/\/+$/, '')
    .toLowerCase()
}

/** A project's folder on a machine elsewhere (EKR-260). */
export interface ProjectFolder {
  key: string
  machine: string
  folder: string
}

/** A folder with its machine, as the stats queries compare them: one path on two machines is two places; the hub's own machine is the empty one. */
export const placeKey = (machine: string, dir: string) => `${machine}${dir}`

export const SCRATCH_GROUP = 'App scratch'
export const OTHER_GROUP = 'Other'

const SCRATCH = '/claude/scratch-workspaces/'
// The tail of an old sibling worktree after the folder name: Example-ex12, Example-ex-7.
const SIBLING = /^-[a-z]+-?\d+((?:\/.*)?)$/

const holds = (outer: string, inner: string) => inner.startsWith(`${outer}/`)

// What is left of dir below folder — '' for the folder itself; an old sibling worktree counts as the folder.
function restUnder(folder: string, dir: string): string | null {
  if (!dir.startsWith(folder)) return null
  const tail = dir.slice(folder.length)
  if (tail === '' || tail.startsWith('/')) return tail
  return SIBLING.exec(tail)?.[1] ?? null
}

interface Folder {
  dir: string
  raw: string
  /** The machine elsewhere the folder is on; absent or empty — the hub's own. */
  machine?: string
}

/** A project's folder by its `repoTail`, on the hub's own machine without `machine`. */
export interface TrackedFolder {
  key: string
  dir: string
  machine?: string
}

// Labels every folder of the messages: the key of the Even Keel project holding it (sibling worktrees too), else
// the outermost folder seen in the data or named as a move target that holds it, unless that one is a single
// level deep or holds an Even Keel project folder. A moved folder is read at its new place. Groups costing less
// than otherBelow in all go to Other. A folder is held by the projects of its own machine; a move target may also name
// the hub's folder of a project. The answer goes by placeKey.
export function folderGroups(
  folders: (Folder & { cost: number })[],
  tracked: TrackedFolder[],
  moves: Record<string, string> = {},
  otherBelow = 0,
): Map<string, string> {
  const moved = Object.entries(moves)
    .map(([from, to]) => ({ from: repoTail(from), to: { dir: repoTail(to), raw: to } }))
    .sort((a, b) => b.from.length - a.from.length)
  const placeOf = (folder: Folder): Folder => {
    for (const { from, to } of moved) {
      const rest = restUnder(from, folder.dir)
      if (rest !== null) return { ...folder, dir: `${to.dir}${rest}`, raw: `${to.raw}${rest}` }
    }
    return folder
  }
  const keyOf = (dir: string, machine: string) =>
    tracked
      .filter((repo) => (repo.machine ?? '') === machine && restUnder(repo.dir, dir) !== null)
      .sort((a, b) => b.dir.length - a.dir.length)[0]?.key
  const places = folders.map(placeOf)
  const deep = places.filter(({ dir }) => !dir.includes(SCRATCH) && dir.split('/').filter(Boolean).length >= 2)
  const candidates = [...deep, ...moved.map(({ to }) => to)]
  const rootsOn = (machine: string) => {
    const repos = tracked.filter((repo) => !repo.machine || repo.machine === machine)
    return candidates.filter(({ dir }) => !repos.some((repo) => holds(dir, repo.dir)))
  }
  const roots = new Map([...new Set(folders.map((folder) => folder.machine ?? ''))].map((machine) => [machine, rootsOn(machine)]))

  const labels = places.map((place, index) => {
    const machine = place.machine ?? ''
    const key = keyOf(place.dir, machine) ?? (place === folders[index] ? undefined : keyOf(place.dir, ''))
    if (key !== undefined) return { label: key, tracked: true }
    if (place.dir.includes(SCRATCH)) return { label: SCRATCH_GROUP, tracked: false }
    const root = roots
      .get(machine)!
      .filter(({ dir }) => dir === place.dir || holds(dir, place.dir))
      .reduce((best, each) => (each.dir.length < best.dir.length ? each : best), place)
    return { label: root.raw.split(/[\\/]/).filter(Boolean).at(-1) ?? root.raw, tracked: false }
  })
  const costs = new Map<string, number>()
  labels.forEach(({ label }, index) => costs.set(label, (costs.get(label) ?? 0) + folders[index]!.cost))
  return new Map(
    folders.map((folder, index) => {
      const { label, tracked } = labels[index]!
      return [placeKey(folder.machine ?? '', folder.dir), !tracked && costs.get(label)! < otherBelow ? OTHER_GROUP : label]
    }),
  )
}

/** The reader role of the user's own Postgres; a string names the variables `.env` lacks for it. */
export function readerSettings(env: Record<string, string | undefined>): ReaderSettings | string {
  const missing = ['TALLY_DB_HOST', 'TALLY_DB_NAME', 'TALLY_READER_PASSWORD'].filter((name) => !env[name])
  if (missing.length > 0) return missing.join(', ')
  return {
    host: env.TALLY_DB_HOST!,
    port: Number(env.TALLY_DB_PORT || 5432),
    database: env.TALLY_DB_NAME!,
    user: env.TALLY_READER_USER || 'tally_reader',
    password: env.TALLY_READER_PASSWORD!,
    // The planner overestimates the limit_shares join and compiles the stats queries: 2.4 s of a 3.3 s read.
    options: '-c jit=off',
  }
}
