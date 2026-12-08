import type { QuietHours } from './model.js'

const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))

/** `HH:MM` of the moment in the zone; the page shows it next to the zone, the notifier checks quiet hours by it. */
export function localTime(zone: string, now: Date): string {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now)
  const part = (type: 'hour' | 'minute') => parts.find((each) => each.type === type)?.value ?? '00'
  return `${part('hour')}:${part('minute')}`
}

/**
 * Whether the moment falls in the quiet hours, `from` in, `to` out; `to` before `from` runs past midnight, the same
 * time on both ends is no quiet hours at all. Without a zone they are off: the server's own is never taken.
 */
export function isQuiet(quiet: QuietHours, now: Date): boolean {
  if (!quiet.on || quiet.zone === null || quiet.from === quiet.to) return false
  const at = minutesOf(localTime(quiet.zone, now))
  const from = minutesOf(quiet.from)
  const to = minutesOf(quiet.to)
  return from < to ? at >= from && at < to : at >= from || at < to
}
