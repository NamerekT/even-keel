import type { LimitCoverage, PeriodQuery, StatsCell, StatsHistory, StatsPeriod, StatsSpend, StatsStuck, StatsTaskDetail, StatsTotals } from './model.js'
import type { StatsTaskStep } from './steps.js'

/** A row of a Tally query as `pg` gives it. */
export type Row = Record<string, unknown>

export const number = (value: unknown): number => Number(value ?? 0)
export const maybe = (value: unknown): number | null => (value === null || value === undefined ? null : Number(value))
export const text = (value: unknown): string | null => (value === null || value === undefined ? null : String(value))
export const iso = (value: unknown): string => (value instanceof Date ? value.toISOString() : String(value))
const round = (value: number, digits: number): number => Number(value.toFixed(digits))

function coverage(rows: Row[]): LimitCoverage | null {
  const row = rows[0]
  if (row?.from_day == null || row.to_day == null) return null
  return { from: String(row.from_day), to: String(row.to_day) }
}

export function mapHistory(rows: Row[], accounts: Row[], limits: Row[], tracked: string[], at: Date): StatsHistory {
  const days: string[] = []
  const totals = new Map<string, number>()
  for (const row of rows) {
    if (days.at(-1) !== row.day) days.push(String(row.day))
    const project = String(row.project)
    totals.set(project, (totals.get(project) ?? 0) + number(row.cost))
  }
  const projects = [...totals].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([project]) => project)
  const dayIndex = new Map(days.map((day, index) => [day, index]))
  const projectIndex = new Map(projects.map((project, index) => [project, index]))
  const cells: StatsCell[] = rows.map((row) => [
    dayIndex.get(String(row.day))!,
    projectIndex.get(String(row.project))!,
    round(number(row.cost), 4),
    number(row.sessions),
    row.limit_share == null ? null : round(number(row.limit_share), 3),
  ])
  return { at: at.toISOString(), accounts: accounts.map((row) => String(row.account)), tracked, projects, days, cells, limits: coverage(limits) }
}

function totals(row: Row | undefined): StatsTotals {
  return {
    cost: number(row?.cost),
    messages: number(row?.messages),
    sessions: number(row?.sessions),
    tasks: number(row?.tasks),
    unpriced: number(row?.unpriced),
    limit: maybe(row?.limit_share),
    stuckCost: number(row?.stuck_cost),
    ownCost: number(row?.own_cost),
    fixes: number(row?.fixes),
    carries: number(row?.carries),
  }
}

function stuck(row: Row): StatsStuck {
  return {
    id: String(row.id),
    task: text(row.task),
    project: text(row.project),
    sessionId: String(row.session_id),
    fromAt: iso(row.from_at),
    toAt: iso(row.to_at),
    kinds: (row.kinds as string[] | null) ?? [],
    reason: text(row.reason),
    note: text(row.note),
  }
}

export interface PeriodRows {
  totals: Row[]
  coverage: Row[]
  windows: Row[]
  models: Row[]
  entrypoints: Row[]
  tasks: Row[]
  /** Absent — not asked, as in older tests: no chats. */
  chats?: Row[]
  weeks: Row[]
  stuck: Row[]
}

/** The figures a task's row and a chat's share. */
function spend(row: Row): StatsSpend {
  return {
    cost: number(row.cost),
    priceEstimate: maybe(row.price_estimate),
    warmCost: maybe(row.warm_cost),
    warmPings: number(row.warm_pings),
    agentMisses: number(row.agent_misses),
    agentMissCost: maybe(row.agent_miss_cost),
    limit: maybe(row.limit_share),
    limit5h: maybe(row.five_share),
    sessions: number(row.sessions),
    compactsAuto: number(row.compacts_auto),
    compactsManual: number(row.compacts_manual),
  }
}

export function mapPeriod(query: PeriodQuery, rows: PeriodRows, at: Date): StatsPeriod {
  const share = (row: Row) => ({ key: String(row.key), cost: number(row.cost) })
  return {
    query,
    at: at.toISOString(),
    current: totals(rows.totals.find((row) => row.cur === true)),
    previous: totals(rows.totals.find((row) => row.cur === false)),
    limits: coverage(rows.coverage),
    windows: rows.windows.map((row) => ({ account: String(row.account), resetsAt: iso(row.resets_at), peak: number(row.peak), open: row.open === true })),
    models: rows.models.map(share),
    entrypoints: rows.entrypoints.map(share),
    tasks: rows.tasks.map((row) => ({
      ...spend(row),
      task: String(row.task),
      project: String(row.project),
      title: text(row.title),
      status: text(row.status),
      url: text(row.url),
      relays: number(row.relays),
      checkpoints: number(row.checkpoints),
      restarts: number(row.restarts),
      spans: number(row.spans),
      estimateH: maybe(row.estimate_h),
      activeS: maybe(row.active_s),
      waitS: maybe(row.wait_s),
      totalS: maybe(row.total_s),
      done: typeof row.done === 'boolean' ? row.done : null,
      component: text(row.component),
      model: text(row.model),
    })),
    chats: (rows.chats ?? []).map((row) => ({
      ...spend(row),
      chat: String(row.chat),
      project: String(row.project),
      lastAt: iso(row.last_at),
      projectId: null,
      title: text(row.title),
    })),
    weeks: rows.weeks.map((row) => ({ week: String(row.week), reason: text(row.reason), spans: number(row.spans) })),
    stuck: rows.stuck.map(stuck),
  }
}

export function mapTask(task: string, sessions: Row[], spans: Row[], steps: StatsTaskStep[] = [], compactions: Row[] = []): StatsTaskDetail {
  return {
    task,
    sessions: sessions.map((row) => ({
      sessionId: String(row.session_id),
      title: text(row.title),
      reason: text(row.launch_reason),
      model: text(row.model),
      firstAt: iso(row.first_at),
      lastAt: iso(row.last_at),
      cost: number(row.cost),
      priceEstimate: maybe(row.price_estimate),
      warmCost: maybe(row.warm_cost),
      warmPings: number(row.warm_pings),
      agentMisses: number(row.agent_misses),
      agentMissCost: maybe(row.agent_miss_cost),
      account: text(row.account),
    })),
    spans: spans.map(stuck),
    steps,
    compactions: compactions.map((row) => ({
      sessionId: String(row.session_id),
      at: iso(row.at),
      trigger: text(row.trigger),
      preTokens: maybe(row.pre_tokens),
      postTokens: maybe(row.post_tokens),
    })),
  }
}
