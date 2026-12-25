import type { Language } from '../language.js'
import type { ReportKind } from './model.js'

const DAY_MS = 24 * 60 * 60_000

/** What a report is called: the day it ends on, or the days of its week. Only data here: the page imports it. */
export function reportLabel({ kind, from, to, zone }: { kind: ReportKind; from: string; to: string; zone: string }, language: Language): string {
  const format = new Intl.DateTimeFormat(language, { day: 'numeric', month: 'short', timeZone: zone })
  const [start, end] = [Date.parse(from), Date.parse(to)]
  // One that ends at midnight is of the day before it; a week that ends on a Monday morning is up to its Sunday.
  if (kind === 'day') return format.format(end - 1)
  const last = Math.max(start, end - DAY_MS)
  const year = (at: number) => new Intl.DateTimeFormat('en', { year: 'numeric', timeZone: zone }).format(at)
  // Over the turn of a year `formatRange` would add both years, though nothing else names one.
  return year(start) === year(last) ? format.formatRange(start, last) : `${format.format(start)} – ${format.format(last)}`
}
