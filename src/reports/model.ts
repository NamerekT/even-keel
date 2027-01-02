/**
 * Reports of a project's day and week (BTN-2430, `docs/reports.md`): the settings, what a report holds and what the page
 * asks for. Only types and data here: the page imports it.
 */
import type { TaskLines } from '../git/types.js'
import type { SpentRow } from '../stats/model.js'

export const REPORT_KINDS = ['day', 'week'] as const
export type ReportKind = (typeof REPORT_KINDS)[number]

export const isReportKind = (value: unknown): value is ReportKind => (REPORT_KINDS as readonly unknown[]).includes(value)

/** The blocks a person may leave out, in the settings' order; the tiles are always there. */
export const REPORT_BLOCKS = ['waits', 'done', 'limits', 'code', 'red', 'cost'] as const
export type ReportBlock = (typeof REPORT_BLOCKS)[number]

export interface DaySchedule {
  on: boolean
  /** When it comes, `HH:MM` by `ReportSettings.zone`. */
  at: string
  /** What it covers, the last such stretch that is over when it comes; the same time on both ends — 24 hours. */
  from: string
  to: string
}

export interface WeekSchedule {
  on: boolean
  /** 1 — Monday … 7 — Sunday. It covers the seven days before it comes. */
  day: number
  at: string
}

export interface ReportSettings {
  on: boolean
  /** An IANA zone, of the browser the reports were set in; `null` — none yet, and none come until the page sets one. */
  zone: string | null
  day: DaySchedule
  week: WeekSchedule
  blocks: Record<ReportBlock, boolean>
}

export const DEFAULT_REPORTS: Readonly<ReportSettings> = Object.freeze({
  on: false,
  zone: null,
  day: Object.freeze({ on: true, at: '08:00', from: '08:00', to: '08:00' }),
  week: Object.freeze({ on: false, day: 1, at: '08:00' }),
  blocks: Object.freeze({ waits: true, done: true, limits: true, code: true, red: false, cost: false }),
})

/** A task closed in the period. */
export interface ReportTask {
  task: string
  title: string
  closedAt: string
  /** How long its sessions worked, over its whole life; `null` — nothing was seen of it. */
  workedMs: number | null
  /** `null` — not counted: no git, no branch of its own, or its machine has not answered. */
  lines: TaskLines | null
}

/** Why a task waits: a question of its session, a skip of unattended mode, a question kept in the tracker. */
export type ReportWaitWhy = 'asks' | 'skipped' | 'question'

export interface ReportWait {
  task: string
  title: string
  why: ReportWaitWhy
  /** The question as asked, cut; `null` — none known. */
  text: string | null
  /** The session waits for an answer in its chat. */
  chat: boolean
}

/** What of one window an account spent over the period. */
export interface WindowSpent {
  /** Percent summed over the windows of the period: 280 is 2.8 windows. */
  spent: number
  /** Percent used at the end of the period. */
  now: number
}

/** A month counted in requests, credits or money. */
export interface MonthSpent {
  spent: number
  limit: number | null
  /** The ISO 4217 currency of `spent` and `limit`; `null` — a count. */
  currency: string | null
}

export interface ReportAccount {
  id: string
  name: string
  agent: string
  /** The plan as the provider names it; `null` — not known. */
  plan: string | null
  fiveHour: WindowSpent | null
  week: WindowSpent | null
  /** The models' own weeks. */
  models: (WindowSpent & { model: string })[]
  /** A month in percent, or in what it counts. */
  month: WindowSpent | MonthSpent | null
  /** How many times the chains waited for its limit, in every project, and for how long. */
  ranOut: number
  waitedMs: number
}

/**
 * A red main. `end` — `fixed` at `endedAt`; `open` — its fix was still going at the end of the period; `unknown` — no
 * fix of the chain ended it, so when it went green is not known.
 */
export interface ReportRed {
  at: string
  commit: string | null
  end: 'fixed' | 'open' | 'unknown'
  endedAt: string | null
}

/** A row of "Cost": a task, a chat, or the sessions of neither. */
export interface ReportSpend extends Omit<SpentRow, 'done'> {
  /** A task not done when the report was made. */
  open: boolean
}

export interface ReportCost {
  usd: number
  tokens: number
  /** Absent in a report kept before BTN-2793: the page shows the sum alone. */
  rows?: ReportSpend[]
}

/** Whose numbers the report lacks: a machine off the link, or the stats that did not answer. */
export type ReportGap = { kind: 'machine'; id: string; name: string } | { kind: 'stats' }

export interface ReportData {
  done: ReportTask[]
  /** `null` — the report was made long after its period, and who waited then is not known. */
  waits: ReportWait[] | null
  workedMs: number
  /** This project's own waits for a limit; the accounts are whole ones, all projects. */
  ranOut: { times: number; waitedMs: number }
  accounts: ReportAccount[]
  red: ReportRed[]
  /** `null` — the stats are off, or see `missing`. */
  cost: ReportCost | null
  missing: ReportGap[]
}

export interface Report {
  id: string
  project: string
  kind: ReportKind
  from: string
  to: string
  /** The zone its dates are shown in. */
  zone: string
  madeAt: string
  data: ReportData
}

/** A row of the table: what the list shows without the whole report. */
export interface ReportRow {
  id: string
  kind: ReportKind
  from: string
  to: string
  zone: string
  done: number
  waits: number | null
  workedMs: number
  ranOut: number
}

export interface ReportList {
  rows: ReportRow[]
  /** All the reports of the project, not only `rows`. */
  total: number
}

export interface ReportPage {
  rows: ReportRow[]
  /** What the next page is asked with; `null` — the last one. */
  next: string | null
}

export interface ReportPageQuery {
  project: string
  /** A date as a person writes it, or a task's key. */
  find?: string
  kind?: ReportKind | null
  after?: string | null
}

/** The rows of the project page's table. */
export const REPORT_ROWS = 7

/** The page's parameter that opens reports over a project: their ids by commas, one a project. */
export const REPORT_PARAM = 'report'

/** A report's id names its project: one notification opens the reports of several, and its address holds only their ids. */
export const reportId = (project: string, unique: string): string => `${project}.${unique}`
export const projectOfReport = (id: string): string => id.slice(0, Math.max(0, id.lastIndexOf('.')))
