import type { Language } from '../../../src/language.js'

/** How many days ahead the time of a stop block may be picked (BTN-980): today and the week after. */
export const STOP_DAYS = 8

/** A time of a stop as the person picks it: days from today and the clock, `HH:MM`. */
export interface StopWhen {
  day: number
  time: string
}

export interface StopLeft {
  days: number
  hours: number
  minutes: number
}

const DAY_MS = 86_400_000

/** The first pick of a new timed stop: tomorrow, 09:00. */
export const FIRST_WHEN: StopWhen = { day: 1, time: '09:00' }

/** The moment of `when` in this browser's time zone; `null` — the clock is not `HH:MM`. */
export function untilOf(when: StopWhen, now: Date): Date | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(when.time)
  if (match === null) return null
  const moment = new Date(now)
  moment.setDate(moment.getDate() + when.day)
  moment.setHours(Number(match[1]), Number(match[2]), 0, 0)
  return moment
}

/** The pick a stop's time shows when edited: its day counted from today, never before it. */
export function whenOf(until: string, now: Date): StopWhen {
  const moment = new Date(until)
  return { day: Math.min(STOP_DAYS - 1, Math.max(0, daysBetween(now, moment))), time: clock(moment) }
}

/** What the clock field holds after a keystroke: the digits, with the colon after the hours. */
export function typedClock(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 4)
  return digits.length > 2 ? `${digits.slice(0, 2)}:${digits.slice(2)}` : digits
}

/** `HH:MM` of a moment in this browser's time zone. */
export function clock(moment: Date): string {
  return `${String(moment.getHours()).padStart(2, '0')}:${String(moment.getMinutes()).padStart(2, '0')}`
}

/** A day as the picker names it beside "today" and "tomorrow": the weekday, the date and the month, short. */
export function shortDate(moment: Date, language: Language): string {
  return new Intl.DateTimeFormat(language, { weekday: 'short', day: 'numeric', month: 'short' }).format(moment).replace(/\.$/, '')
}

/** Whole calendar days from `from` to `to` in this browser's time zone. */
export function daysBetween(from: Date, to: Date): number {
  const start = new Date(from.getFullYear(), from.getMonth(), from.getDate())
  const end = new Date(to.getFullYear(), to.getMonth(), to.getDate())
  return Math.round((end.getTime() - start.getTime()) / DAY_MS)
}

/** How long is left till `until`, rounded up to a minute; nothing below zero. */
export function leftOf(until: string, now: Date): StopLeft {
  const minutes = Math.max(0, Math.ceil((Date.parse(until) - now.getTime()) / 60_000))
  return { days: Math.floor(minutes / 1440), hours: Math.floor((minutes % 1440) / 60), minutes: minutes % 60 }
}
