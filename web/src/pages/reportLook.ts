import { DEFAULT_REPORTS, type DaySchedule, type ReportSettings, type ReportTask } from '../../../src/reports/model.js'
import { coveredDays } from '../../../src/reports/schedule.js'
import type { EvenKeelState } from '../../../src/state.js'

export const reportSettings = (state: EvenKeelState, project: string): ReportSettings => state.config.projects[project]?.reports ?? DEFAULT_REPORTS

export const sameSettings = (a: ReportSettings, b: ReportSettings): boolean => JSON.stringify(a) === JSON.stringify(b)

/** A new time goes with the zone of the browser it was typed in; another change keeps the zone the times were set by. */
export function withSchedule(settings: ReportSettings, patch: Partial<Pick<ReportSettings, 'on'>> & { day?: Partial<DaySchedule>; week?: Partial<ReportSettings['week']> }, zone: string): ReportSettings {
  const { day, week, ...rest } = patch
  // Most often both ends are one time, so a new start brings the same end, even one changed before.
  const ends = day?.from === undefined ? {} : { to: day.from }
  return { ...settings, ...rest, zone, day: { ...settings.day, ...ends, ...day }, week: { ...settings.week, ...week } }
}

/** The stretch a day's report covers, its ends as days back from the day it comes; `null` — the last 24 hours. */
export function dayCovers(day: DaySchedule): { from: [back: number, time: string]; to: [back: number, time: string] } | null {
  if (day.from === day.to && day.to === day.at) return null
  const back = coveredDays(day)
  return { from: [back.from, day.from], to: [back.to, day.to] }
}

export interface CodeSum {
  added: number
  removed: number
  tests: number
  /** Of how many tasks the lines are known. */
  counted: number
  /** The largest changes, no more than three; none for a single task: it would only repeat the sum. */
  largest: (ReportTask & { lines: NonNullable<ReportTask['lines']> })[]
}

/** The lines of the period's tasks; `null` — of none are they known. */
export function codeOf(done: readonly ReportTask[]): CodeSum | null {
  const known = done.filter((task): task is CodeSum['largest'][number] => task.lines !== null)
  if (known.length === 0) return null
  const sum = (of: (task: CodeSum['largest'][number]) => number) => known.reduce((total, task) => total + of(task), 0)
  return {
    added: sum(({ lines }) => lines.added),
    removed: sum(({ lines }) => lines.removed),
    tests: sum(({ lines }) => lines.testAdded),
    counted: known.length,
    largest: known.length === 1 ? [] : [...known].sort((a, b) => b.lines.added + b.lines.removed - a.lines.added - a.lines.removed).slice(0, 3),
  }
}
