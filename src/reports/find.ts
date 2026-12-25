import type { ReportRow } from './model.js'

const DAY_MS = 24 * 60 * 60_000
const TASK = /^[a-z][a-z0-9]*-\d+$/i

/** Whether the words are a task's key, not a date. */
export const isTaskKey = (find: string): boolean => TASK.test(find.trim())

/** The day a moment falls on in the zone. */
const dayOf = (at: number, zone: string) =>
  Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(at).map(({ type, value }) => [type, value])) as Record<'year' | 'month' | 'day', string>

const MONTHS = (['en', 'ru'] as const).map((language) =>
  Array.from({ length: 12 }, (_, month) => new Intl.DateTimeFormat(language, { day: 'numeric', month: 'long', timeZone: 'UTC' }).formatToParts(Date.UTC(2026, month, 1)).find(({ type }) => type === 'month')!.value.toLowerCase()),
)

/**
 * Whether a report covers a date written as people write it, in either language of the page: `24 dec`, `Dec 2026`,
 * `24 декабря`, `24.12`, `2026-12-24`. A month's name may be cut, a number may not: `2` is not the 24th.
 */
export function coversDate(row: Pick<ReportRow, 'from' | 'to' | 'zone'>, find: string): boolean {
  const words = find.trim().toLowerCase().split(/[\s,–—]+/).filter((word) => word !== '')
  if (words.length === 0) return true
  const last = Date.parse(row.to) - 1
  for (let at = last; ; at -= DAY_MS) {
    const { year, month, day } = dayOf(Math.max(at, Date.parse(row.from)), row.zone)
    const [m, d] = [Number(month), Number(day)]
    const names = MONTHS.map((list) => list[m - 1]!)
    const numbers = [String(d), day, year, `${d}.${m}`, `${day}.${month}`, `${day}.${month}.${year}`, `${d}.${m}.${year}`, `${year}-${month}`, `${month}-${day}`, `${year}-${month}-${day}`]
    if (words.every((word) => numbers.includes(word) || (/^\p{L}{2,}\.?$/u.test(word) && names.some((name) => name.startsWith(word.replace('.', '')))))) return true
    if (at <= Date.parse(row.from)) return false
  }
}
