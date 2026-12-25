import { wallDate, wallToUtc } from '../limits/reset.js'
import type { DaySchedule, ReportKind, ReportSettings } from './model.js'

const DAY_MS = 24 * 60 * 60_000
/** The furthest back missed reports are looked for: past it the hub was off for so long that nobody asks. */
const MOST_DAYS = 400

/** A report's moment and the stretch it covers, ms. */
export interface Arrival {
  at: number
  from: number
  to: number
}

const clock = (time: string): [hour: number, minute: number] => [Number(time.slice(0, 2)), Number(time.slice(3, 5))]

/** How many days before the one it comes on a day's report begins and ends: the last such stretch that is over by then. */
export function coveredDays({ at, from, to }: DaySchedule): { from: number; to: number } {
  const end = to > at ? 1 : 0
  return { from: end + (from < to ? 0 : 1), to: end }
}

/** The reports of a kind due after `after` up to `now`, oldest first. */
export function arrivals(settings: ReportSettings, kind: ReportKind, after: number, now: number): Arrival[] {
  const { zone, day, week } = settings
  if (!settings.on || zone === null || !settings[kind].on || now <= after) return []
  const since = Math.max(after, now - MOST_DAYS * DAY_MS)
  const start = wallDate(since, zone)
  const found: Arrival[] = []
  for (let n = 0; ; n++) {
    const moment = (back: number, time: string) => wallToUtc(start.year, start.month, start.day + n - back, ...clock(time), zone)
    if (moment(0, '00:00') > now) return found
    if (kind === 'week') {
      const at = moment(0, week.at)
      if (weekday(start, n) === week.day && at > since && at <= now) found.push({ at, from: moment(7, week.at), to: at })
      continue
    }
    const at = moment(0, day.at)
    const back = coveredDays(day)
    if (at > since && at <= now) found.push({ at, from: moment(back.from, day.from), to: moment(back.to, day.to) })
  }
}

/** The first report to come after `now`; `null` — none is on. */
export function nextArrival(settings: ReportSettings, now: number): number | null {
  const next = [...arrivals(settings, 'day', now, now + 2 * DAY_MS), ...arrivals(settings, 'week', now, now + 8 * DAY_MS)].map(({ at }) => at)
  return next.length === 0 ? null : Math.min(...next)
}

/** 1 — Monday … 7 — Sunday. */
function weekday(start: { year: number; month: number; day: number }, n: number): number {
  return new Date(Date.UTC(start.year, start.month, start.day + n)).getUTCDay() || 7
}
